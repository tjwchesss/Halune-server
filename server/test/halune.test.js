import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../index.js';
import { evaluateText } from '../moderation.js';

function loginMessage(res) {
  return res?.data?.error || '';
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'halune-test-'));
}

async function api(base, method, route, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}${route}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function register(base, username, password = 'secret123', displayName = username) {
  const r = await api(base, 'POST', '/api/auth/register', { body: { username, password, displayName } });
  assert.equal(r.status, 201, `register ${username}: ${JSON.stringify(r.data)}`);
  return r.data;
}

test('moderation classifier flags TOS breaks and leaves normal chat alone', () => {
  assert.equal(evaluateText('Hello everyone, nice to be here!').violated, false);
  assert.equal(evaluateText('you are a clown').violated, false);
  assert.equal(evaluateText('Check out this cool cloud photo').violated, false);
  assert.equal(evaluateText('I will kill you').violated, true);
  assert.equal(evaluateText('k y s').violated, true);
  assert.equal(evaluateText('k1ll y0urself').violated, true);
  assert.equal(evaluateText('free nitro giveaway, claim now').violated, true);
  assert.equal(evaluateText('https://a.com https://b.com https://c.com https://d.com https://e.com').violated, true);
});

test('personalisation: background colour and banner customisation persist', async () => {
  const dataDir = tmpDir();
  let server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  let base = `http://127.0.0.1:${server.port}`;

  const health = await api(base, 'GET', '/api/health');
  assert.equal(health.data.name, 'Halune');
  assert.equal(health.data.version, '2.2.34');

  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');

  // Upload a banner image.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f00050001ffa4a44a640000000049454e44ae426082', 'hex');
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'banner.png');
  const up = await api(base, 'POST', '/api/upload', { token: alice.token, form });
  assert.equal(up.status, 201, JSON.stringify(up.data));

  const patched = await api(base, 'PATCH', '/api/users/me', {
    token: alice.token,
    body: {
      bgColor: '#101820',
      bgStyle: 'gradient',
      bannerColor: '#7f1d1d',
      bannerColor2: '#1e3a8a',
      bannerStyle: 'clouds',
      bannerImage: up.data.url,
    },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.user.bgColor, '#101820');
  assert.equal(patched.data.user.bgStyle, 'gradient');
  assert.equal(patched.data.user.bannerColor2, '#1e3a8a');
  assert.equal(patched.data.user.bannerStyle, 'clouds');
  assert.equal(patched.data.user.bannerImage, up.data.url);

  // Other people see the banner, but not the private background setting.
  const pub = await api(base, 'GET', `/api/users/${alice.user.id}`, { token: bob.token });
  assert.equal(pub.data.user.bannerColor2, '#1e3a8a');
  assert.equal(pub.data.user.bannerStyle, 'clouds');
  assert.equal(pub.data.user.bannerImage, up.data.url);
  assert.equal(pub.data.user.bgColor, undefined);

  // Clearing the background returns to the theme default.
  const cleared = await api(base, 'PATCH', '/api/users/me', {
    token: alice.token,
    body: { bgColor: '', bgStyle: 'solid', bannerStyle: 'glow', bannerImage: '' },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.user.bgColor, '');
  assert.equal(cleared.data.user.bgStyle, 'solid');
  assert.equal(cleared.data.user.bannerStyle, 'glow');
  assert.equal(cleared.data.user.bannerImage, '');

  // Bad values are rejected.
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { bgColor: 'blue' } })).status, 400);
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { bgStyle: 'dots' } })).status, 400);
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { bannerStyle: 'polka' } })).status, 400);
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { bannerImage: 'http://evil.example/x.png' } })).status, 400);

  // Values survive a server restart.
  await server.close();
  server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  base = `http://127.0.0.1:${server.port}`;
  const me = await api(base, 'GET', '/api/auth/me', { token: alice.token });
  assert.equal(me.data.user.bannerColor2, '#1e3a8a');
  assert.equal(me.data.user.bannerStyle, 'glow');
  assert.equal(me.data.user.bgColor, '');
  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server owners and members with Manage members can kick and ban; usernames ignore capitals', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const funny = await register(base, 'funny', 'secret123', 'Funny');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');
  const dave = await register(base, 'dave', 'secret123', 'Dave');

  // Usernames are unique no matter the capitals.
  assert.equal((await api(base, 'POST', '/api/auth/register', { body: { username: 'Funny', password: 'secret123' } })).status, 409);
  assert.equal((await api(base, 'POST', '/api/auth/register', { body: { username: 'FUNNY', password: 'secret123' } })).status, 409);
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: bob.token, body: { username: 'FuNnY' } })).status, 409);
  assert.equal((await api(base, 'POST', '/api/auth/login', { body: { username: 'FuNnY', password: 'secret123' } })).status, 200);
  const friendReq = await api(base, 'POST', '/api/friends/requests', { token: bob.token, body: { username: 'FUNNY' } });
  assert.equal(friendReq.status, 201, JSON.stringify(friendReq.data));

  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Mod Place' } });
  assert.equal(created.status, 201);
  const srv = created.data;
  for (const u of [bob, carol, dave]) {
    assert.equal((await api(base, 'POST', '/api/servers/join', { token: u.token, body: { code: srv.inviteCode } })).status, 201);
  }

  // A normal member cannot kick or ban anyone.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${dave.user.id}`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: carol.token, body: { userId: dave.user.id } })).status, 403);

  // Give Bob a role with Manage members.
  const roleRes = await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Moderator', color: '#22c55e', permissions: ['manageMembers'] } });
  assert.equal(roleRes.status, 201, JSON.stringify(roleRes.data));
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [roleRes.data.roleId] } })).status, 200);

  // Bob can kick Dave. Dave can join again with the invite.
  const kick = await api(base, 'DELETE', `/api/servers/${srv.id}/members/${dave.user.id}`, { token: bob.token });
  assert.equal(kick.status, 200, JSON.stringify(kick.data));
  assert.equal(kick.data.server.members.some((m) => m.id === dave.user.id), false);
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } })).status, 201);

  // Bob can ban Dave. Dave cannot join again until someone unbans him.
  const ban = await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: bob.token, body: { userId: dave.user.id } });
  assert.equal(ban.status, 200, JSON.stringify(ban.data));
  assert.equal(ban.data.server.bans.some((b) => b.userId === dave.user.id), true);
  const rejoin = await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } });
  assert.equal(rejoin.status, 403);
  assert.equal(rejoin.data.code, 'SERVER_BANNED');
  // Dave still has his account and other servers.
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: dave.token })).status, 200);

  // Nobody can kick or ban the server owner, and Bob cannot remove Alice's other moderators.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${alice.user.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: bob.token, body: { userId: alice.user.id } })).status, 403);

  // Unban lets Dave join again.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/bans/${dave.user.id}`, { token: bob.token })).status, 200);
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } })).status, 201);

  // The owner can kick too, and the data stays after a restart.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${carol.user.id}`, { token: alice.token })).status, 200);
  await server.close();
  const server2 = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base2 = `http://127.0.0.1:${server2.port}`;
  const again = await api(base2, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.equal(again.status, 200);
  assert.equal(again.data.members.some((m) => m.id === carol.user.id), false);
  await server2.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('the automatic filter blocks TOS text and only the app owner can ban accounts', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');
  const dave = await register(base, 'dave', 'secret123', 'Dave');

  // A rude display name is refused at sign-up.
  const badName = await api(base, 'POST', '/api/auth/register', {
    body: { username: 'evil', password: 'secret123', displayName: 'kys' },
  });
  assert.equal(badName.status, 400);

  // Report validation.
  assert.equal((await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: alice.user.id, category: 'spam' } })).status, 400);
  assert.equal((await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: bob.user.id, category: 'nonsense' } })).status, 400);
  assert.equal((await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: 99999, category: 'spam' } })).status, 404);

  // A report on a clean account is queued for review.
  const queued = await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: bob.user.id, category: 'other', details: 'I do not like him' } });
  assert.equal(queued.status, 201, JSON.stringify(queued.data));
  assert.equal(queued.data.action, 'queued');
  // The same person cannot spam the same report.
  assert.equal((await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: bob.user.id, category: 'other' } })).status, 409);

  // Set up a server with a text channel.
  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Test Place' } });
  assert.equal(created.status, 201);
  const channelId = created.data.channels.find((c) => c.type === 'text').id;
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: created.data.inviteCode } })).status, 201);

  // Normal chat works. One mild insult alone is not a ban.
  assert.equal((await api(base, 'POST', `/api/channels/${channelId}/messages`, { token: bob.token, body: { content: 'Hello everyone, nice to be here!' } })).status, 201);
  assert.equal((await api(base, 'POST', `/api/channels/${channelId}/messages`, { token: bob.token, body: { content: 'you are a clown' } })).status, 201);

  // A threat is refused, but the automatic filter does not ban the account.
  const threat = await api(base, 'POST', `/api/channels/${channelId}/messages`, { token: bob.token, body: { content: 'I will kill you' } });
  assert.equal(threat.status, 400);
  assert.equal(threat.data.code, 'TOS');
  const msgs = await api(base, 'GET', `/api/channels/${channelId}/messages`, { token: alice.token });
  assert.equal(msgs.data.messages.some((m) => /kill/i.test(m.content)), false);
  assert.equal((await api(base, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })).status, 200);

  // Old content that slipped past the live check is flagged when the account is reported.
  server.db
    .prepare('INSERT INTO messages (channel_id, user_id, content, created_at) VALUES (?, ?, ?, ?)')
    .run(channelId, carol.user.id, 'send me free nitro now', new Date().toISOString());
  const report = await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: carol.user.id, category: 'spam', details: 'Scam message' } });
  assert.equal(report.status, 201, JSON.stringify(report.data));
  assert.equal(report.data.action, 'queued');
  assert.equal((await api(base, 'GET', '/api/servers', { token: carol.token })).status, 200);
  const stored = server.db.prepare('SELECT status, resolution FROM reports WHERE id = ?').get(report.data.reportId);
  assert.equal(stored.status, 'open');
  assert.match(stored.resolution, /flagged/i);

  // Profile text is checked too, but the account is not banned.
  const bio = await api(base, 'PATCH', '/api/users/me', { token: dave.token, body: { bio: 'kys loser' } });
  assert.equal(bio.status, 400);
  assert.equal(bio.data.code, 'TOS');
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: dave.token })).status, 200);

  // Only the app owner (the account named Halune by default) can ban accounts from the app.
  const owner = await register(base, 'Halune', 'secret123', 'Owner');
  const notOwner = await api(base, 'POST', '/api/app/bans', { token: alice.token, body: { userId: bob.user.id } });
  assert.equal(notOwner.status, 403);
  assert.equal((await api(base, 'GET', '/api/app/users?q=bob', { token: alice.token })).status, 403);
  const found = await api(base, 'GET', '/api/app/users?q=bob', { token: owner.token });
  assert.equal(found.status, 200);
  assert.equal(found.data.users.some((u) => u.username === 'bob'), true);
  assert.equal((await api(base, 'POST', '/api/app/bans', { token: owner.token, body: { userId: bob.user.id } })).status, 400);
  const appBan = await api(base, 'POST', '/api/app/bans', { token: owner.token, body: { userId: bob.user.id, reason: 'Test ban' } });
  assert.equal(appBan.status, 200, JSON.stringify(appBan.data));
  assert.match(loginMessage(await api(base, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })), /You have been banned for Test ban\. Ban enforced by Halune\./);
  const login = await api(base, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } });
  assert.equal(login.status, 403);
  assert.equal(login.data.code, 'BANNED');
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).status, 403);
  await assert.rejects(
    new Promise((resolve, reject) => {
      const s = ioClient(base, { auth: { token: bob.token }, transports: ['websocket'], forceNew: true, reconnection: false });
      s.once('connect', () => {
        s.close();
        resolve();
      });
      s.once('connect_error', reject);
    }),
  );
  // Banned accounts stay banned after a restart.
  await server.close();
  const server2 = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base2 = `http://127.0.0.1:${server2.port}`;
  assert.equal((await api(base2, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })).status, 403);
  // The app owner can unban the account again.
  const unban = await api(base2, 'DELETE', `/api/app/bans/${bob.user.id}`, { token: owner.token });
  assert.equal(unban.status, 200);
  assert.equal((await api(base2, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })).status, 200);
  // Temp bans work and end on their own.
  const temp = await api(base2, 'POST', '/api/app/bans', { token: owner.token, body: { userId: bob.user.id, reason: 'Spam', durationHours: 1 } });
  assert.equal(temp.status, 200, JSON.stringify(temp.data));
  assert.ok(temp.data.bannedUntil);
  assert.equal((await api(base2, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })).status, 403);
  server2.db.prepare('UPDATE users SET banned_until = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), bob.user.id);
  assert.equal((await api(base2, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } })).status, 200);
  const bannedList = await api(base2, 'GET', '/api/app/users', { token: owner.token });
  assert.equal(bannedList.status, 200);
  await server2.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server groups: name, colour, assign servers and keep them private to each user', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const s1 = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Group One' } })).data;
  const s2 = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Group Two' } })).data;
  await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: s1.inviteCode } });

  const created = await api(base, 'POST', '/api/server-groups', { token: alice.token, body: { name: 'Friends', color: '#10b981' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const group = created.data.group;
  assert.equal(group.name, 'Friends');
  assert.equal(group.color, '#10b981');

  const moved = await api(base, 'PUT', `/api/servers/${s1.id}/group`, { token: alice.token, body: { groupId: group.id } });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.data.groups[0].serverIds, [s1.id]);
  // Another member cannot put a server in someone else's group.
  assert.equal((await api(base, 'PUT', `/api/servers/${s1.id}/group`, { token: bob.token, body: { groupId: group.id } })).status, 404);
  // Groups are private to the user who made them.
  const bobList = await api(base, 'GET', '/api/servers', { token: bob.token });
  assert.deepEqual(bobList.data.groups, []);
  assert.equal(bobList.data.servers.find((s) => s.id === s1.id).groupId, null);
  const aliceList = await api(base, 'GET', '/api/servers', { token: alice.token });
  assert.equal(aliceList.data.groups.length, 1);
  assert.equal(aliceList.data.servers.find((s) => s.id === s1.id).groupId, group.id);
  assert.equal(aliceList.data.servers.find((s) => s.id === s2.id).groupId, null);

  const renamed = await api(base, 'PATCH', `/api/server-groups/${group.id}`, { token: alice.token, body: { name: 'Besties', color: '#8b5cf6' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.group.name, 'Besties');
  assert.equal(renamed.data.group.color, '#8b5cf6');
  assert.equal((await api(base, 'PATCH', `/api/server-groups/${group.id}`, { token: bob.token, body: { name: 'Mine' } })).status, 404);

  const ungrouped = await api(base, 'PUT', `/api/servers/${s1.id}/group`, { token: alice.token, body: { groupId: null } });
  assert.deepEqual(ungrouped.data.groups[0].serverIds, []);
  await api(base, 'PUT', `/api/servers/${s1.id}/group`, { token: alice.token, body: { groupId: group.id } });
  const removed = await api(base, 'DELETE', `/api/server-groups/${group.id}`, { token: alice.token });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.data.groups, []);
  const after = await api(base, 'GET', '/api/servers', { token: alice.token });
  assert.equal(after.data.servers.find((s) => s.id === s1.id).groupId, null);
  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server roles, permissions, invite links and Frankbot', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');

  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Role Place' } });
  assert.equal(created.status, 201);
  const srv = created.data;
  assert.match(srv.inviteCode, /^[A-Z0-9]{10}$/);
  assert.deepEqual([...srv.myPermissions].sort(), ['administrator', 'manageBots', 'manageChannels', 'manageInvites', 'manageMembers', 'manageMessages', 'manageRoles', 'manageServer', 'viewAuditLog']);

  // Invite links work the same as plain codes.
  const joined = await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: `halune://invite/${srv.inviteCode}` } });
  assert.equal(joined.status, 201);
  assert.deepEqual(joined.data.myPermissions, []);

  // Members without permissions cannot manage roles or channels.
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: bob.token, body: { name: 'Mod' } })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: bob.token, body: { name: 'x', type: 'text' } })).status, 403);

  // Create a role with permissions and give it to Bob.
  const roleRes = await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Moderator', color: '#22c55e', permissions: ['manageChannels', 'manageMessages'] } });
  assert.equal(roleRes.status, 201, JSON.stringify(roleRes.data));
  const roleId = roleRes.data.roleId;
  assert.equal(roleRes.data.server.roles.length, 1);
  const assigned = await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [roleId] } });
  assert.equal(assigned.status, 200);
  assert.deepEqual(assigned.data.server.members.find((m) => m.id === bob.user.id).roleIds, [roleId]);

  // Bob can now create a channel because the role has Manage channels.
  const modChan = await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: bob.token, body: { name: 'mod-chat', type: 'text' } });
  assert.equal(modChan.status, 201);
  const bobServers = await api(base, 'GET', '/api/servers', { token: bob.token });
  assert.deepEqual([...bobServers.data.servers[0].myPermissions].sort(), ['manageChannels', 'manageMessages']);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Bad', permissions: ['root'] } })).status, 400);

  // Frankbot: add through the App Directory.
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bots`, { token: bob.token, body: { botKey: 'frankbot' } })).status, 403);
  const botAdd = await api(base, 'POST', `/api/servers/${srv.id}/bots`, { token: alice.token, body: { botKey: 'frankbot' } });
  assert.equal(botAdd.status, 201, JSON.stringify(botAdd.data));
  assert.ok(botAdd.data.server.bots.some((b) => b.key === 'frankbot'));

  const general = srv.channels.find((c) => c.type === 'text');
  const msgs = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: alice.token });
  assert.equal(msgs.data.messages[0].author.displayName, 'Frankbot');
  assert.equal(msgs.data.messages[0].author.avatarType, 'bot');

  // /autorole makes new members get the role when they join.
  const auto = await api(base, 'POST', `/api/servers/${srv.id}/bot/command`, { token: alice.token, body: { channelId: general.id, content: '/autorole Moderator' } });
  assert.equal(auto.status, 201, JSON.stringify(auto.data));
  assert.equal(auto.data.message.author.displayName, 'Frankbot');
  const carolJoin = await api(base, 'POST', '/api/servers/join', { token: carol.token, body: { code: srv.inviteCode } });
  assert.equal(carolJoin.status, 201);
  assert.deepEqual(carolJoin.data.members.find((m) => m.id === carol.user.id).roleIds, [roleId]);

  // /reactionrole gives a role when a user adds the emoji.
  const artistRole = await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Artist', color: '#ec4899', permissions: [] } });
  assert.equal(artistRole.status, 201);
  const artistId = artistRole.data.roleId;
  const target = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: alice.token, body: { content: 'Pick a role here' } });
  const cmd = await api(base, 'POST', `/api/servers/${srv.id}/bot/command`, { token: alice.token, body: { channelId: general.id, content: `/reactionrole #general ${target.data.id} 🔥 Artist` } });
  assert.equal(cmd.status, 201, JSON.stringify(cmd.data));
  assert.match(cmd.data.message.content, /Reaction role ready/);
  const react = await api(base, 'POST', `/api/messages/${target.data.id}/reactions`, { token: carol.token, body: { emoji: '🔥' } });
  assert.equal(react.status, 200);
  const after = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  const carolMember = after.data.members.find((m) => m.id === carol.user.id);
  assert.ok(carolMember.roleIds.includes(artistId));
  assert.equal(after.data.reactionRoles.length, 1);
  // Removing the reaction takes the role away again.
  await api(base, 'POST', `/api/messages/${target.data.id}/reactions`, { token: carol.token, body: { emoji: '🔥' } });
  const afterOff = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.equal(afterOff.data.members.find((m) => m.id === carol.user.id).roleIds.includes(artistId), false);

  // New form: /reactionrole <#channel> <emoji> <role> makes Frankbot post its own message.
  const helperRole = await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Helper', color: '#3b82f6', permissions: [] } });
  assert.equal(helperRole.status, 201, JSON.stringify(helperRole.data));
  const helperId = helperRole.data.roleId;
  const panelCmd = await api(base, 'POST', `/api/servers/${srv.id}/bot/command`, { token: alice.token, body: { channelId: general.id, content: '/reactionrole #general ✅ Helper' } });
  assert.equal(panelCmd.status, 201, JSON.stringify(panelCmd.data));
  assert.match(panelCmd.data.panelMessage.content, /React with ✅ on this message/);
  assert.equal(panelCmd.data.panelMessage.author.avatarType, 'bot');
  const panelId = panelCmd.data.panelMessage.id;
  assert.ok(server.db.prepare('SELECT 1 FROM reaction_roles WHERE message_id = ? AND emoji = ?').get(panelId, '✅'));
  const reactPanel = await api(base, 'POST', `/api/messages/${panelId}/reactions`, { token: carol.token, body: { emoji: '✅' } });
  assert.equal(reactPanel.status, 200);
  const afterPanel = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.ok(afterPanel.data.members.find((m) => m.id === carol.user.id).roleIds.includes(helperId));

  // Removing Frankbot clears its auto role and reaction roles.
  const removed = await api(base, 'DELETE', `/api/servers/${srv.id}/bots/frankbot`, { token: alice.token });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.server.bots.length, 0);
  assert.equal(removed.data.server.reactionRoles.length, 0);
  assert.equal(removed.data.server.autoroleId, null);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bot/command`, { token: alice.token, body: { channelId: general.id, content: '/help' } })).status, 400);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server owners and members with Manage members can kick and ban; usernames ignore capitals', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const funny = await register(base, 'funny', 'secret123', 'Funny');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');
  const dave = await register(base, 'dave', 'secret123', 'Dave');

  // Usernames are unique no matter the capitals.
  assert.equal((await api(base, 'POST', '/api/auth/register', { body: { username: 'Funny', password: 'secret123' } })).status, 409);
  assert.equal((await api(base, 'POST', '/api/auth/register', { body: { username: 'FUNNY', password: 'secret123' } })).status, 409);
  assert.equal((await api(base, 'PATCH', '/api/users/me', { token: bob.token, body: { username: 'FuNnY' } })).status, 409);
  assert.equal((await api(base, 'POST', '/api/auth/login', { body: { username: 'FuNnY', password: 'secret123' } })).status, 200);
  const friendReq = await api(base, 'POST', '/api/friends/requests', { token: bob.token, body: { username: 'FUNNY' } });
  assert.equal(friendReq.status, 201, JSON.stringify(friendReq.data));

  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Mod Place' } });
  assert.equal(created.status, 201);
  const srv = created.data;
  for (const u of [bob, carol, dave]) {
    assert.equal((await api(base, 'POST', '/api/servers/join', { token: u.token, body: { code: srv.inviteCode } })).status, 201);
  }

  // A normal member cannot kick or ban anyone.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${dave.user.id}`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: carol.token, body: { userId: dave.user.id } })).status, 403);

  // Give Bob a role with Manage members.
  const roleRes = await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Moderator', color: '#22c55e', permissions: ['manageMembers'] } });
  assert.equal(roleRes.status, 201, JSON.stringify(roleRes.data));
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [roleRes.data.roleId] } })).status, 200);

  // Bob can kick Dave. Dave can join again with the invite.
  const kick = await api(base, 'DELETE', `/api/servers/${srv.id}/members/${dave.user.id}`, { token: bob.token });
  assert.equal(kick.status, 200, JSON.stringify(kick.data));
  assert.equal(kick.data.server.members.some((m) => m.id === dave.user.id), false);
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } })).status, 201);

  // Bob can ban Dave. Dave cannot join again until someone unbans him.
  const ban = await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: bob.token, body: { userId: dave.user.id } });
  assert.equal(ban.status, 200, JSON.stringify(ban.data));
  assert.equal(ban.data.server.bans.some((b) => b.userId === dave.user.id), true);
  const rejoin = await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } });
  assert.equal(rejoin.status, 403);
  assert.equal(rejoin.data.code, 'SERVER_BANNED');
  // Dave still has his account and other servers.
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: dave.token })).status, 200);

  // Nobody can kick or ban the server owner, and Bob cannot remove Alice's other moderators.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${alice.user.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/bans`, { token: bob.token, body: { userId: alice.user.id } })).status, 403);

  // Unban lets Dave join again.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/bans/${dave.user.id}`, { token: bob.token })).status, 200);
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } })).status, 201);

  // The owner can kick too, and the data stays after a restart.
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}/members/${carol.user.id}`, { token: alice.token })).status, 200);
  await server.close();
  const server2 = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base2 = `http://127.0.0.1:${server2.port}`;
  const again = await api(base2, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.equal(again.status, 200);
  assert.equal(again.data.members.some((m) => m.id === carol.user.id), false);
  await server2.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('colour roles: members pick one of their own roles per server for their name colour', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');

  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Colour Place' } });
  assert.equal(created.status, 201);
  const srv = created.data;
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } })).status, 201);
  const channel = srv.channels.find((c) => c.type === 'text');

  const red = (await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Red', color: '#ff0000', permissions: [] } })).data.roleId;
  const blue = (await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Blue', color: '#0000ff', permissions: [] } })).data.roleId;
  // Bob has Red only.
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [red] } })).status, 200);

  // Bob cannot pick a role he does not have.
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/name-role`, { token: bob.token, body: { roleId: blue } })).status, 403);
  // Bob picks Red.
  const picked = await api(base, 'PUT', `/api/servers/${srv.id}/name-role`, { token: bob.token, body: { roleId: red } });
  assert.equal(picked.status, 200, JSON.stringify(picked.data));
  assert.equal(picked.data.nameRoles[srv.id], red);
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.nameRoles[srv.id], red);

  // Bob's name shows red in this server, in the member list and in messages.
  const list = await api(base, 'GET', '/api/servers', { token: alice.token });
  const full = list.data.servers.find((s) => s.id === srv.id);
  const bobMember = full.members.find((m) => m.id === bob.user.id);
  assert.equal(bobMember.nameColor, '#ff0000');
  assert.equal(bobMember.nameRoleId, red);
  assert.equal(full.members.find((m) => m.id === alice.user.id).nameColor, '');

  const msg = await api(base, 'POST', `/api/channels/${channel.id}/messages`, { token: bob.token, body: { content: 'Hi' } });
  assert.equal(msg.status, 201);
  assert.equal(msg.data.author.nameColor, '#ff0000');
  const page = await api(base, 'GET', `/api/channels/${channel.id}/messages`, { token: alice.token });
  assert.equal(page.data.messages[0].author.nameColor, '#ff0000');
  // Alice has no colour chosen.
  const aliceMsg = await api(base, 'POST', `/api/channels/${channel.id}/messages`, { token: alice.token, body: { content: 'Hello' } });
  assert.equal(aliceMsg.data.author.nameColor, undefined);

  // A second server can use a different role (Green) at the same time.
  const srv2 = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Other Place' } })).data;
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv2.inviteCode } })).status, 201);
  const green = (await api(base, 'POST', `/api/servers/${srv2.id}/roles`, { token: alice.token, body: { name: 'Green', color: '#00ff00', permissions: [] } })).data.roleId;
  assert.equal((await api(base, 'PUT', `/api/servers/${srv2.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [green] } })).status, 200);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv2.id}/name-role`, { token: bob.token, body: { roleId: green } })).status, 200);
  const bobRoles = (await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.nameRoles;
  assert.equal(bobRoles[srv.id], red);
  assert.equal(bobRoles[srv2.id], green);
  const ch2 = srv2.channels.find((c) => c.type === 'text');
  const msg2 = await api(base, 'POST', `/api/channels/${ch2.id}/messages`, { token: bob.token, body: { content: 'Hi there' } });
  assert.equal(msg2.data.author.nameColor, '#00ff00');
  const page1 = await api(base, 'GET', `/api/channels/${channel.id}/messages`, { token: alice.token });
  assert.equal(page1.data.messages.find((m) => m.id === msg.data.id).author.nameColor, '#ff0000');

  // Losing the role removes the colour and clears the pick.
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [] } })).status, 200);
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.nameRoles[srv.id], undefined);
  const pageAfter = await api(base, 'GET', `/api/channels/${channel.id}/messages`, { token: alice.token });
  assert.equal(pageAfter.data.messages.find((m) => m.id === msg.data.id).author.nameColor, undefined);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/name-role`, { token: bob.token, body: { roleId: red } })).status, 403);

  // Picking No colour turns it off.
  assert.equal((await api(base, 'PUT', `/api/servers/${srv2.id}/name-role`, { token: bob.token, body: { roleId: null } })).status, 200);
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.nameRoles[srv2.id], undefined);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server notifications: each member picks all, mentions, mentions and calls, or muted per server', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');

  const srv = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Quiet Place' } })).data;
  assert.equal(srv.notificationMode, 'all');
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } })).status, 201);

  // Bob mutes the server for himself only.
  const muted = await api(base, 'PUT', `/api/servers/${srv.id}/notifications`, { token: bob.token, body: { mode: 'none' } });
  assert.equal(muted.status, 200, JSON.stringify(muted.data));
  assert.equal(muted.data.mode, 'none');
  assert.equal(muted.data.server.notificationMode, 'none');
  assert.equal((await api(base, 'GET', '/api/servers', { token: bob.token })).data.servers.find((s) => s.id === srv.id).notificationMode, 'none');
  assert.equal((await api(base, 'GET', '/api/servers', { token: alice.token })).data.servers.find((s) => s.id === srv.id).notificationMode, 'all');

  for (const mode of ['mentions', 'mentions_calls', 'all']) {
    const r = await api(base, 'PUT', `/api/servers/${srv.id}/notifications`, { token: bob.token, body: { mode } });
    assert.equal(r.status, 200, `${mode}: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.server.notificationMode, mode);
  }
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/notifications`, { token: bob.token, body: { mode: 'bogus' } })).status, 400);

  // A non-member cannot change it.
  const carol = await register(base, 'carol', 'secret123', 'Carol');
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/notifications`, { token: carol.token, body: { mode: 'none' } })).status, 403);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server extras: description, welcome channel, channel topic and slow mode, nicknames, administrator and audit log', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');

  const srv = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Feature Place' } })).data;
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } })).status, 201);
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: carol.token, body: { code: srv.inviteCode } })).status, 201);
  const general = srv.channels.find((c) => c.type === 'text');

  // Server description and welcome channel.
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}`, { token: bob.token, body: { description: 'Nope' } })).status, 403);
  const patched = await api(base, 'PATCH', `/api/servers/${srv.id}`, {
    token: alice.token,
    body: { description: 'A cozy test server.', welcomeChannelId: general.id },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.description, 'A cozy test server.');
  assert.equal(patched.data.welcomeChannelId, general.id);
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}`, { token: alice.token, body: { welcomeChannelId: 99999 } })).status, 400);

  // A new member gets a system welcome message in that channel.
  const dave = await register(base, 'dave', 'secret123', 'Dave');
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: dave.token, body: { code: srv.inviteCode } })).status, 201);
  const page = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: alice.token });
  const welcome = page.data.messages.find((m) => m.content.includes('Dave joined the server.'));
  assert.ok(welcome, 'welcome message should exist');
  assert.equal(welcome.author.displayName, 'System');

  // Channel topic and slow mode.
  const created = await api(base, 'POST', `/api/servers/${srv.id}/channels`, {
    token: alice.token,
    body: { name: 'slow', type: 'text', topic: 'Talk slowly', slowmodeSeconds: 60 },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.topic, 'Talk slowly');
  assert.equal(created.data.slowmodeSeconds, 60);
  const slowCh = created.data;
  const upd = await api(base, 'PATCH', `/api/channels/${slowCh.id}`, { token: alice.token, body: { topic: 'New topic', slowmodeSeconds: 30 } });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.topic, 'New topic');
  assert.equal(upd.data.slowmodeSeconds, 30);
  assert.equal((await api(base, 'PATCH', `/api/channels/${slowCh.id}`, { token: alice.token, body: { slowmodeSeconds: 7 } })).status, 400);
  assert.equal((await api(base, 'POST', `/api/channels/${slowCh.id}/messages`, { token: bob.token, body: { content: 'One' } })).status, 201);
  assert.equal((await api(base, 'POST', `/api/channels/${slowCh.id}/messages`, { token: bob.token, body: { content: 'Two' } })).status, 429);

  // Private nicknames: any member can set one for any member. Only the viewer who set it sees it.
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}/members/${carol.user.id}/nickname`, { token: bob.token, body: { nickname: 'Caz' } })).status, 200);
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}/members/${bob.user.id}/nickname`, { token: bob.token, body: { nickname: 'Bobby' } })).status, 200);
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}/members/99999/nickname`, { token: bob.token, body: { nickname: 'Ghost' } })).status, 404);
  const listForBob = (await api(base, 'GET', '/api/servers', { token: bob.token })).data.servers.find((s) => s.id === srv.id);
  assert.equal(listForBob.members.find((m) => m.id === carol.user.id).displayName, 'Caz');
  assert.equal(listForBob.members.find((m) => m.id === carol.user.id).nickname, 'Caz');
  assert.equal(listForBob.members.find((m) => m.id === bob.user.id).displayName, 'Bobby');
  const listForAlice = (await api(base, 'GET', '/api/servers', { token: alice.token })).data.servers.find((s) => s.id === srv.id);
  assert.equal(listForAlice.members.find((m) => m.id === bob.user.id).displayName, 'Bob');
  assert.equal(listForAlice.members.find((m) => m.id === carol.user.id).displayName, 'Carol');
  assert.equal(listForAlice.members.find((m) => m.id === carol.user.id).nickname, '');
  const bobMsg = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: bob.token, body: { content: 'Hi' } });
  assert.equal(bobMsg.data.author.displayName, 'Bobby');
  const msgsForAlice = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: alice.token });
  assert.equal(msgsForAlice.data.messages.find((m) => m.content === 'Hi').author.displayName, 'Bob');
  const msgsForBob = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: bob.token });
  assert.equal(msgsForBob.data.messages.find((m) => m.content === 'Hi').author.displayName, 'Bobby');
  // Clearing the nickname brings back the normal name for that viewer.
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}/members/${bob.user.id}/nickname`, { token: bob.token, body: { nickname: '' } })).status, 200);
  const listForBobAfter = (await api(base, 'GET', '/api/servers', { token: bob.token })).data.servers.find((s) => s.id === srv.id);
  assert.equal(listForBobAfter.members.find((m) => m.id === bob.user.id).displayName, 'Bob');
  const nickRole = (await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Helper', permissions: ['viewAuditLog'] } })).data.roleId;
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${bob.user.id}/roles`, { token: alice.token, body: { roleIds: [nickRole] } })).status, 200);

  // Audit log: needs View audit log. Bob has it now; Carol does not.
  assert.equal((await api(base, 'GET', `/api/servers/${srv.id}/audit-log`, { token: carol.token })).status, 403);
  const audit = await api(base, 'GET', `/api/servers/${srv.id}/audit-log`, { token: bob.token });
  assert.equal(audit.status, 200, JSON.stringify(audit.data));
  const actions = audit.data.entries.map((e) => e.action);
  assert.ok(actions.includes('server.update'));
  assert.ok(actions.includes('channel.create'));
  assert.ok(!actions.includes('member.nickname'));
  assert.ok(audit.data.entries.some((e) => e.actor?.username === 'alice'));

  // Administrator gives every permission.
  const adminRole = (await api(base, 'POST', `/api/servers/${srv.id}/roles`, { token: alice.token, body: { name: 'Admin', permissions: ['administrator'] } })).data.roleId;
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/members/${carol.user.id}/roles`, { token: alice.token, body: { roleIds: [adminRole] } })).status, 200);
  const carolPerms = (await api(base, 'GET', '/api/servers', { token: carol.token })).data.servers.find((s) => s.id === srv.id).myPermissions;
  assert.ok(carolPerms.includes('manageServer'));
  assert.ok(carolPerms.includes('viewAuditLog'));
  assert.ok(carolPerms.includes('manageMembers'));
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}`, { token: carol.token, body: { name: 'Renamed Place' } })).status, 200);
  assert.equal((await api(base, 'GET', `/api/servers/${srv.id}/audit-log`, { token: carol.token })).status, 200);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('server tags: 100 member server, owner styling, members claim and show tag', async () => {
  const dataDir = tmpDir();
  const server = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');

  const srv = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Big Place' } })).data;
  assert.equal((await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } })).status, 201);
  const general = srv.channels.find((c) => c.type === 'text');

  // Tag setup needs the owner and 100 or more members.
  const tagBody = { enabled: true, text: 'HAL', emojiStart: '🔥', emojiEnd: '✨', color: '#ff0000', color2: '#0000ff', font: 'georgia', bold: true, italic: true, upper: true };
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: bob.token, body: tagBody })).status, 403);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: tagBody })).status, 400);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag/claim`, { token: bob.token, body: { claimed: true } })).status, 400);

  // Add members until the server has 100.
  const now = new Date().toISOString();
  const insUser = server.db.prepare('INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)');
  const insMember = server.db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)');
  for (let i = 0; i < 98; i += 1) {
    const info = insUser.run(`filler${i}`, `Filler ${i}`, 'x', now);
    insMember.run(srv.id, info.lastInsertRowid, now);
  }
  const big = (await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token })).data;
  assert.equal(big.memberCount, 100);
  assert.equal(big.serverTag.unlocked, true);
  assert.equal(big.serverTag.minMembers, 100);

  // Bad designs are rejected.
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: { ...tagBody, text: 'ABCDE' } })).status, 400);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: { ...tagBody, text: 'A B' } })).status, 400);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: { ...tagBody, color: 'red' } })).status, 400);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: { ...tagBody, font: 'comic-sans' } })).status, 400);

  // Owner picks the tag design.
  const saved = await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: tagBody });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.server.serverTag.enabled, true);
  assert.equal(saved.data.server.serverTag.text, 'HAL');
  assert.equal(saved.data.server.serverTag.emojiStart, '🔥');
  assert.equal(saved.data.server.serverTag.emojiEnd, '✨');
  assert.equal(saved.data.server.serverTag.color, '#ff0000');
  assert.equal(saved.data.server.serverTag.color2, '#0000ff');
  assert.equal(saved.data.server.serverTag.font, 'georgia');
  assert.equal(saved.data.server.serverTag.italic, true);

  // A member claims the tag and it shows on their messages, member entry and profile.
  const claimed = await api(base, 'PUT', `/api/servers/${srv.id}/server-tag/claim`, { token: bob.token, body: { claimed: true } });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.data));
  assert.equal(claimed.data.serverTag.text, 'HAL');
  assert.equal(claimed.data.server.myTagClaimed, true);
  assert.equal(claimed.data.server.myTagServerId, srv.id);
  const listForBob = (await api(base, 'GET', '/api/servers', { token: bob.token })).data.servers.find((s) => s.id === srv.id);
  assert.equal(listForBob.members.find((m) => m.id === bob.user.id).serverTag.text, 'HAL');
  assert.equal(listForBob.members.find((m) => m.id === alice.user.id).serverTag, null);
  const msg = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: bob.token, body: { content: 'Tag test' } });
  assert.equal(msg.data.author.serverTag.text, 'HAL');
  assert.equal(msg.data.author.serverTag.color, '#ff0000');
  assert.equal(msg.data.author.serverTag.color2, '#0000ff');
  assert.equal(msg.data.author.serverTag.font, 'georgia');
  assert.equal(msg.data.author.serverTag.italic, true);
  const page = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: bob.token });
  assert.equal(page.data.messages.find((m) => m.content === 'Tag test').author.serverTag.text, 'HAL');
  const profile = await api(base, 'GET', `/api/users/${bob.user.id}`, { token: carol.token });
  assert.equal(profile.data.user.serverTag.text, 'HAL');
  const me = await api(base, 'GET', '/api/auth/me', { token: bob.token });
  assert.equal(me.data.user.serverTag.text, 'HAL');

  // The owner did not claim it, so their message has no tag.
  const aliceMsg = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: alice.token, body: { content: 'No tag' } });
  assert.equal(aliceMsg.data.author.serverTag, null);

  // Unclaim removes the tag. Turning the tag off hides it for everyone.
  const unclaimed = await api(base, 'PUT', `/api/servers/${srv.id}/server-tag/claim`, { token: bob.token, body: { claimed: false } });
  assert.equal(unclaimed.status, 200);
  assert.equal(unclaimed.data.serverTag, null);
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.serverTag, null);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag/claim`, { token: bob.token, body: { claimed: true } })).status, 200);
  assert.equal((await api(base, 'PUT', `/api/servers/${srv.id}/server-tag`, { token: alice.token, body: { ...tagBody, enabled: false } })).status, 200);
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: bob.token })).data.user.serverTag, null);
  const afterOff = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: bob.token, body: { content: 'Tag off' } });
  assert.equal(afterOff.data.author.serverTag, null);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
