import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../index.js';
import { evaluateText } from '../moderation.js';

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
  assert.equal(health.data.version, '2.2.7');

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

test('reports and the AI moderator ban TOS breakers automatically', async () => {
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

  // A threat bans Bob straight away and the message is not posted.
  const threat = await api(base, 'POST', `/api/channels/${channelId}/messages`, { token: bob.token, body: { content: 'I will kill you' } });
  assert.equal(threat.status, 403);
  assert.equal(threat.data.code, 'BANNED');
  const msgs = await api(base, 'GET', `/api/channels/${channelId}/messages`, { token: alice.token });
  assert.equal(msgs.data.messages.some((m) => /kill/i.test(m.content)), false);

  // A banned account cannot log in, call the API or open a live socket.
  const login = await api(base, 'POST', '/api/auth/login', { body: { username: 'bob', password: 'secret123' } });
  assert.equal(login.status, 403);
  assert.equal(login.data.code, 'BANNED');
  const me = await api(base, 'GET', '/api/auth/me', { token: bob.token });
  assert.equal(me.status, 403);
  assert.equal(me.data.code, 'BANNED');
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

  // Old content that slipped past the live check gets caught when the account is reported.
  server.db
    .prepare('INSERT INTO messages (channel_id, user_id, content, created_at) VALUES (?, ?, ?, ?)')
    .run(channelId, carol.user.id, 'send me free nitro now', new Date().toISOString());
  const report = await api(base, 'POST', '/api/reports', { token: alice.token, body: { userId: carol.user.id, category: 'spam', details: 'Scam message' } });
  assert.equal(report.status, 201, JSON.stringify(report.data));
  assert.equal(report.data.action, 'banned');
  assert.equal((await api(base, 'GET', '/api/servers', { token: carol.token })).status, 403);
  const stored = server.db.prepare('SELECT status, resolution FROM reports WHERE id = ?').get(report.data.reportId);
  assert.equal(stored.status, 'actioned');
  assert.ok(stored.resolution.length > 0);

  // Profile text is checked too.
  const bio = await api(base, 'PATCH', '/api/users/me', { token: dave.token, body: { bio: 'kys loser' } });
  assert.equal(bio.status, 403);
  assert.equal(bio.data.code, 'BANNED');
  assert.equal((await api(base, 'GET', '/api/auth/me', { token: dave.token })).status, 403);

  // Banned users stay banned after a restart.
  await server.close();
  const server2 = await startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
  const base2 = `http://127.0.0.1:${server2.port}`;
  assert.equal((await api(base2, 'POST', '/api/auth/login', { body: { username: 'dave', password: 'secret123' } })).status, 403);
  await server2.close();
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
  assert.deepEqual([...srv.myPermissions].sort(), ['manageBots', 'manageChannels', 'manageInvites', 'manageMessages', 'manageRoles', 'manageServer']);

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
