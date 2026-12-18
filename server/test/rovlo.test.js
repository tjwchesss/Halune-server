import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(prefix = 'rovlo-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function start(dataDir) {
  return startServer({ dataDir, port: 0, host: '127.0.0.1', quiet: true });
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

function connect(base, token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(base, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
    // The server emits presence:sync right after connecting, so listen before the connect event fires.
    const sync = waitFor(socket, 'presence:sync', () => true, 4000).catch(() => null);
    socket.once('connect', async () => {
      socket.presenceSync = await sync;
      resolve(socket);
    });
    socket.once('connect_error', reject);
  });
}

function waitFor(socket, event, predicate = () => true, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeout);
    function handler(data) {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('auth, profile settings and persistence across restart', async () => {
  const dataDir = tmpDir();
  let server = await start(dataDir);
  let base = `http://127.0.0.1:${server.port}`;

  const bad = await api(base, 'POST', '/api/auth/register', { body: { username: 'a', password: '123' } });
  assert.equal(bad.status, 400);
  const shortPw = await api(base, 'POST', '/api/auth/register', { body: { username: 'alice', password: '123' } });
  assert.equal(shortPw.status, 400);

  const alice = await register(base, 'alice', 'secret123', 'Alice A');
  assert.ok(alice.token);
  assert.equal(alice.user.displayName, 'Alice A');
  assert.equal(alice.user.password_hash, undefined);
  assert.equal(alice.user.passwordHash, undefined);

  const dup = await api(base, 'POST', '/api/auth/register', { body: { username: 'ALICE', password: 'secret123' } });
  assert.equal(dup.status, 409);

  const wrong = await api(base, 'POST', '/api/auth/login', { body: { username: 'alice', password: 'nope' } });
  assert.equal(wrong.status, 401);
  const login = await api(base, 'POST', '/api/auth/login', { body: { username: 'ALICE', password: 'secret123' } });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'alice');

  const noAuth = await api(base, 'GET', '/api/servers');
  assert.equal(noAuth.status, 401);
  const badToken = await api(base, 'GET', '/api/servers', { token: 'garbage' });
  assert.equal(badToken.status, 401);

  const patched = await api(base, 'PATCH', '/api/users/me', {
    token: alice.token,
    body: {
      displayName: 'Alice Wonder',
      bio: 'Coffee and code.',
      avatarType: 'emoji',
      avatarValue: '🦊',
      accentColor: '#22c55e',
      bannerColor: '#123456',
      status: 'idle',
      customStatus: 'Building Rovlo',
      theme: 'light',
      compact: true,
      sounds: false,
    },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.user.displayName, 'Alice Wonder');
  assert.equal(patched.data.user.theme, 'light');
  assert.equal(patched.data.user.compact, true);
  assert.equal(patched.data.user.sounds, false);
  assert.equal(patched.data.user.customStatus, 'Building Rovlo');

  const invalid = await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { accentColor: 'red' } });
  assert.equal(invalid.status, 400);
  const invalidStatus = await api(base, 'PATCH', '/api/users/me', { token: alice.token, body: { status: 'invisible' } });
  assert.equal(invalidStatus.status, 400);

  // Upload an avatar image and use it.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f00050001ffa4a44a640000000049454e44ae426082', 'hex');
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'avatar.png');
  const up = await api(base, 'POST', '/api/upload', { token: alice.token, form });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.match(up.data.url, /^\/uploads\/.+\.png$/);
  const img = await fetch(`${base}${up.data.url}`);
  assert.equal(img.status, 200);
  assert.equal((await img.arrayBuffer()).byteLength, png.length);
  const badUpload = new FormData();
  badUpload.append('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
  const badUp = await api(base, 'POST', '/api/upload', { token: alice.token, form: badUpload });
  assert.equal(badUp.status, 400);

  const withImage = await api(base, 'PATCH', '/api/users/me', {
    token: alice.token,
    body: { avatarType: 'image', avatarValue: up.data.url },
  });
  assert.equal(withImage.status, 200);
  assert.equal(withImage.data.user.avatarType, 'image');

  // Server + channel + message for the persistence check.
  const srv = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Persist Place', iconColor: '#aa2233' } });
  assert.equal(srv.status, 201);
  const general = srv.data.channels.find((c) => c.type === 'text');
  const msg = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: alice.token, body: { content: 'Survives restarts' } });
  assert.equal(msg.status, 201);

  await server.close();
  server = await start(dataDir);
  base = `http://127.0.0.1:${server.port}`;

  // Old token and secret survive the restart because the JWT key is stored with the data.
  const me = await api(base, 'GET', '/api/auth/me', { token: alice.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.displayName, 'Alice Wonder');
  assert.equal(me.data.user.theme, 'light');
  assert.equal(me.data.user.avatarValue, up.data.url);
  assert.equal(me.data.user.status, 'idle');
  const relog = await api(base, 'POST', '/api/auth/login', { body: { username: 'alice', password: 'secret123' } });
  assert.equal(relog.status, 200);
  assert.equal(relog.data.user.customStatus, 'Building Rovlo');

  const servers = await api(base, 'GET', '/api/servers', { token: alice.token });
  assert.equal(servers.data.servers.length, 1);
  assert.equal(servers.data.servers[0].name, 'Persist Place');
  const msgs = await api(base, 'GET', `/api/channels/${general.id}/messages`, { token: alice.token });
  assert.equal(msgs.data.messages.length, 1);
  assert.equal(msgs.data.messages[0].content, 'Survives restarts');
  const persistedImage = await fetch(`${base}${me.data.user.avatarValue}`);
  assert.equal(persistedImage.status, 200);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('servers, invite codes, channels, message lifecycle, reactions and pagination', async () => {
  const dataDir = tmpDir();
  const server = await start(dataDir);
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');

  const created = await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Red Cloud HQ', iconColor: '#e5484d' } });
  assert.equal(created.status, 201);
  const srv = created.data;
  assert.equal(srv.isOwner, true);
  assert.match(srv.inviteCode, /^[A-Z0-9]{10}$/);
  assert.deepEqual(srv.channels.map((c) => c.type), ['text', 'voice']);
  assert.equal(srv.memberCount, 1);

  // Non-members cannot peek.
  assert.equal((await api(base, 'GET', `/api/servers/${srv.id}`, { token: bob.token })).status, 403);
  const badCode = await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: 'NOPE1234' } });
  assert.equal(badCode.status, 404);

  const joined = await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode.toLowerCase() } });
  assert.equal(joined.status, 201);
  assert.equal(joined.data.memberCount, 2);
  assert.equal(joined.data.isOwner, false);
  // Joining twice is harmless.
  const again = await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } });
  assert.equal(again.status, 200);

  // Only the owner edits or deletes the server.
  assert.equal((await api(base, 'PATCH', `/api/servers/${srv.id}`, { token: bob.token, body: { name: 'Hijack' } })).status, 403);
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/leave`, { token: alice.token })).status, 400);
  const editedSrv = await api(base, 'PATCH', `/api/servers/${srv.id}`, { token: alice.token, body: { name: 'Red Cloud Central', iconColor: '#ff5500' } });
  assert.equal(editedSrv.status, 200);
  assert.equal(editedSrv.data.name, 'Red Cloud Central');
  assert.equal(editedSrv.data.iconColor, '#ff5500');

  // Channels: create, rename, reorder, delete.
  // Bob has no Manage channels permission yet.
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: bob.token, body: { name: 'design', type: 'text', category: 'Projects' } })).status, 403);
  const text2 = await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: alice.token, body: { name: 'design', type: 'text', category: 'Projects' } });
  assert.equal(text2.status, 201);
  assert.equal(text2.data.category, 'Projects');
  assert.equal(text2.data.position, 2);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: alice.token, body: { name: 'x', type: 'video' } })).status, 400);
  const voice2 = await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: alice.token, body: { name: 'Game Night', type: 'voice', category: 'Projects' } });
  assert.equal(voice2.status, 201);
  const renamed = await api(base, 'PATCH', `/api/channels/${text2.data.id}`, { token: alice.token, body: { name: 'design-lab' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.name, 'design-lab');

  const before = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  const ids = before.data.channels.map((c) => c.id);
  assert.equal(ids.length, 4);
  const reversed = [...ids].reverse();
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels/reorder`, { token: bob.token, body: { channelIds: reversed } })).status, 403);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels/reorder`, { token: alice.token, body: { channelIds: reversed } })).status, 200);
  const after = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.deepEqual(after.data.channels.map((c) => c.id), reversed);
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/channels/reorder`, { token: alice.token, body: { channelIds: [ids[0]] } })).status, 400);

  const general = ids[0];
  // Carol is not in the server.
  assert.equal((await api(base, 'GET', `/api/channels/${general}/messages`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/channels/${general}/messages`, { token: carol.token, body: { content: 'intrude' } })).status, 403);

  const m1 = await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { content: 'Hello Rovlo!' } });
  assert.equal(m1.status, 201);
  assert.equal(m1.data.author.username, 'alice');
  assert.equal((await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { content: '   ' } })).status, 400);
  assert.equal((await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { content: 'x'.repeat(2001) } })).status, 400);
  assert.equal((await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { attachmentUrl: 'http://evil.example/x.png' } })).status, 400);

  // Reply + reactions.
  const m2 = await api(base, 'POST', `/api/channels/${general}/messages`, { token: bob.token, body: { content: 'Hi Alice', replyTo: m1.data.id } });
  assert.equal(m2.status, 201);
  assert.equal(m2.data.replyTo.id, m1.data.id);
  assert.equal(m2.data.replyTo.author.displayName, 'Alice');
  // Reply from another channel is ignored.
  const mOther = await api(base, 'POST', `/api/channels/${text2.data.id}/messages`, { token: bob.token, body: { content: 'Elsewhere', replyTo: m1.data.id } });
  assert.equal(mOther.data.replyTo, null);

  const r1 = await api(base, 'POST', `/api/messages/${m1.data.id}/reactions`, { token: bob.token, body: { emoji: '🔥' } });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.reactions.length, 1);
  assert.equal(r1.data.reactions[0].count, 1);
  const r2 = await api(base, 'POST', `/api/messages/${m1.data.id}/reactions`, { token: alice.token, body: { emoji: '🔥' } });
  assert.equal(r2.data.reactions[0].count, 2);
  const r3 = await api(base, 'POST', `/api/messages/${m1.data.id}/reactions`, { token: bob.token, body: { emoji: '🔥' } });
  assert.equal(r3.data.reactions[0].count, 1);
  assert.equal(r3.data.reactions[0].me, false);
  assert.equal((await api(base, 'POST', `/api/messages/${m1.data.id}/reactions`, { token: bob.token, body: { emoji: '' } })).status, 400);

  // Edit: only the author.
  assert.equal((await api(base, 'PATCH', `/api/messages/${m1.data.id}`, { token: bob.token, body: { content: 'Hacked' } })).status, 403);
  const ed = await api(base, 'PATCH', `/api/messages/${m1.data.id}`, { token: alice.token, body: { content: 'Hello Rovlo, edited!' } });
  assert.equal(ed.status, 200);
  assert.equal(ed.data.content, 'Hello Rovlo, edited!');
  assert.ok(ed.data.editedAt);

  // Delete: author or server owner, not other members.
  const m3 = await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { content: 'delete me' } });
  assert.equal((await api(base, 'DELETE', `/api/messages/${m3.data.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'DELETE', `/api/messages/${m3.data.id}`, { token: alice.token })).status, 200);
  assert.equal((await api(base, 'DELETE', `/api/messages/${m2.data.id}`, { token: alice.token })).status, 200); // owner moderation

  // Pagination: 12 messages, page size 5.
  for (let i = 0; i < 12; i += 1) {
    const r = await api(base, 'POST', `/api/channels/${general}/messages`, { token: alice.token, body: { content: `page-${i}` } });
    assert.equal(r.status, 201);
  }
  const p1 = await api(base, 'GET', `/api/channels/${general}/messages?limit=5`, { token: bob.token });
  assert.equal(p1.data.messages.length, 5);
  assert.equal(p1.data.hasMore, true);
  assert.deepEqual(p1.data.messages.map((m) => m.content), ['page-7', 'page-8', 'page-9', 'page-10', 'page-11']);
  const p2 = await api(base, 'GET', `/api/channels/${general}/messages?limit=5&before=${p1.data.messages[0].id}`, { token: bob.token });
  assert.equal(p2.data.messages.length, 5);
  assert.equal(p2.data.hasMore, true);
  assert.deepEqual(p2.data.messages.map((m) => m.content), ['page-2', 'page-3', 'page-4', 'page-5', 'page-6']);
  const p3 = await api(base, 'GET', `/api/channels/${general}/messages?limit=5&before=${p2.data.messages[0].id}`, { token: bob.token });
  assert.equal(p3.data.messages.length, 3);
  assert.equal(p3.data.hasMore, false);
  assert.equal(p3.data.messages[0].content, 'Hello Rovlo, edited!');
  assert.equal(p3.data.messages[2].content, 'page-1');
  const pWide = await api(base, 'GET', `/api/channels/${general}/messages?limit=100`, { token: bob.token });
  assert.equal(pWide.data.messages.length, 13);
  assert.equal(pWide.data.hasMore, false);

  // Delete a channel removes it and its messages.
  assert.equal((await api(base, 'DELETE', `/api/channels/${text2.data.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'DELETE', `/api/channels/${text2.data.id}`, { token: alice.token })).status, 200);
  const afterDel = await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token });
  assert.equal(afterDel.data.channels.length, 3);

  // Bob leaves; Carol still blocked; Alice deletes and everyone loses access.
  assert.equal((await api(base, 'POST', `/api/servers/${srv.id}/leave`, { token: bob.token })).status, 200);
  assert.equal((await api(base, 'GET', `/api/servers/${srv.id}`, { token: bob.token })).status, 403);
  assert.equal((await api(base, 'DELETE', `/api/servers/${srv.id}`, { token: alice.token })).status, 200);
  assert.equal((await api(base, 'GET', `/api/servers/${srv.id}`, { token: alice.token })).status, 404);

  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('friends, direct messages, permissions and persistence', async () => {
  const dataDir = tmpDir();
  const server = await start(dataDir);
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');
  const carol = await register(base, 'carol', 'secret123', 'Carol');

  // Unknown user, self request.
  assert.equal((await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'ghost' } })).status, 404);
  assert.equal((await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'alice' } })).status, 400);

  const req1 = await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'BOB' } });
  assert.equal(req1.status, 201);
  assert.equal(req1.data.status, 'pending');
  assert.equal((await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'bob' } })).status, 409);

  // Cannot DM before friendship is accepted.
  assert.equal((await api(base, 'POST', '/api/dms', { token: alice.token, body: { userId: bob.user.id } })).status, 403);

  const bobFriends = await api(base, 'GET', '/api/friends', { token: bob.token });
  assert.equal(bobFriends.data.incoming.length, 1);
  assert.equal(bobFriends.data.incoming[0].user.username, 'alice');
  const fid = bobFriends.data.incoming[0].friendshipId;
  // Only the addressee can accept.
  assert.equal((await api(base, 'POST', `/api/friends/requests/${fid}/accept`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/friends/requests/${fid}/accept`, { token: bob.token })).status, 200);

  const aliceFriends = await api(base, 'GET', '/api/friends', { token: alice.token });
  assert.equal(aliceFriends.data.friends.length, 1);
  assert.equal(aliceFriends.data.friends[0].user.username, 'bob');
  assert.equal((await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'bob' } })).status, 409);

  // Reverse request auto-accepts.
  await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'carol' } });
  const reverse = await api(base, 'POST', '/api/friends/requests', { token: carol.token, body: { username: 'alice' } });
  assert.equal(reverse.status, 200);
  assert.equal(reverse.data.status, 'accepted');

  // Decline removes the request.
  await api(base, 'POST', '/api/friends/requests', { token: bob.token, body: { username: 'carol' } });
  const carolFriends = await api(base, 'GET', '/api/friends', { token: carol.token });
  const incomingId = carolFriends.data.incoming[0].friendshipId;
  assert.equal((await api(base, 'POST', `/api/friends/requests/${incomingId}/decline`, { token: carol.token })).status, 200);
  assert.equal((await api(base, 'GET', '/api/friends', { token: carol.token })).data.incoming.length, 0);

  // DM: same conversation is returned for both sides, in either direction.
  const dm1 = await api(base, 'POST', '/api/dms', { token: alice.token, body: { userId: bob.user.id } });
  assert.equal(dm1.status, 201);
  const dm1b = await api(base, 'POST', '/api/dms', { token: bob.token, body: { userId: alice.user.id } });
  assert.equal(dm1b.data.id, dm1.data.id);
  assert.equal(dm1.data.other.username, 'bob');
  assert.equal(dm1b.data.other.username, 'alice');

  const dmsg = await api(base, 'POST', `/api/dms/${dm1.data.id}/messages`, { token: alice.token, body: { content: 'Secret hello' } });
  assert.equal(dmsg.status, 201);
  assert.equal(dmsg.data.dmId, dm1.data.id);
  assert.equal(dmsg.data.channelId, null);
  const reply = await api(base, 'POST', `/api/dms/${dm1.data.id}/messages`, { token: bob.token, body: { content: 'Got it', replyTo: dmsg.data.id } });
  assert.equal(reply.data.replyTo.content, 'Secret hello');

  // Carol cannot read or write the conversation, and cannot edit/delete/reply to its messages.
  assert.equal((await api(base, 'GET', `/api/dms/${dm1.data.id}/messages`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/dms/${dm1.data.id}/messages`, { token: carol.token, body: { content: 'spy' } })).status, 403);
  assert.equal((await api(base, 'PATCH', `/api/messages/${dmsg.data.id}`, { token: carol.token, body: { content: 'spy' } })).status, 403);
  assert.equal((await api(base, 'DELETE', `/api/messages/${dmsg.data.id}`, { token: carol.token })).status, 403);
  assert.equal((await api(base, 'POST', `/api/messages/${dmsg.data.id}/reactions`, { token: bob.token, body: { emoji: '❤️' } })).status, 200);
  assert.equal((await api(base, 'PATCH', `/api/messages/${dmsg.data.id}`, { token: bob.token, body: { content: 'edited by bob' } })).status, 403);
  assert.equal((await api(base, 'PATCH', `/api/messages/${dmsg.data.id}`, { token: alice.token, body: { content: 'Secret hello (edited)' } })).status, 200);

  const dms = await api(base, 'GET', '/api/dms', { token: bob.token });
  assert.equal(dms.data.dms.length, 1);
  assert.equal(dms.data.dms[0].lastMessage.content, 'Got it');
  assert.equal(dms.data.dms[0].other.username, 'alice');

  // Remove friend.
  assert.equal((await api(base, 'DELETE', `/api/friends/${bob.user.id}`, { token: alice.token })).status, 200);
  assert.equal((await api(base, 'GET', '/api/friends', { token: alice.token })).data.friends.some((f) => f.user.username === 'bob'), false);

  await server.close();
  // DMs and friendships persist.
  const server2 = await start(dataDir);
  const base2 = `http://127.0.0.1:${server2.port}`;
  const dms2 = await api(base2, 'GET', '/api/dms', { token: bob.token });
  assert.equal(dms2.data.dms.length, 1);
  const msgs2 = await api(base2, 'GET', `/api/dms/${dm1.data.id}/messages`, { token: bob.token });
  assert.equal(msgs2.data.messages[1].content, 'Got it');
  assert.equal(msgs2.data.messages[0].reactions[0].emoji, '❤️');
  const friends2 = await api(base2, 'GET', '/api/friends', { token: alice.token });
  assert.ok(friends2.data.friends.some((f) => f.user.username === 'carol'));
  await server2.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('live sockets: messaging, typing, presence, friends, DMs, calls and voice', async () => {
  const dataDir = tmpDir();
  const server = await start(dataDir);
  const base = `http://127.0.0.1:${server.port}`;
  const alice = await register(base, 'alice', 'secret123', 'Alice');
  const bob = await register(base, 'bob', 'secret123', 'Bob');

  const sockA = await connect(base, alice.token);
  const sockB = await connect(base, bob.token);
  try {
    // Presence sync arrives right after connect.
    const syncA = sockA.presenceSync;
    assert.ok(syncA, 'presence:sync was received');
    assert.ok(syncA.statuses[alice.user.id]);
    // Bob connected after Alice, so his sync sees both users online.
    const syncB = sockB.presenceSync;
    assert.ok(syncB.statuses[alice.user.id]);
    assert.ok(syncB.statuses[bob.user.id]);

    // Unauthenticated sockets are rejected.
    await assert.rejects(connect(base, 'not-a-token'));

    // Server membership: Alice creates, Bob joins through the invite code.
    const srv = (await api(base, 'POST', '/api/servers', { token: alice.token, body: { name: 'Live Place' } })).data;
    const bobJoined = waitFor(sockB, 'server:joined');
    await api(base, 'POST', '/api/servers/join', { token: bob.token, body: { code: srv.inviteCode } });
    assert.equal((await bobJoined).id, srv.id);
    await sleep(50);
    const general = srv.channels.find((c) => c.type === 'text');
    const voice = srv.channels.find((c) => c.type === 'voice');

    // Rest routes broadcast live to subscribed sockets.
    const sA = await emitAck(sockA, 'channel:subscribe', { channelId: general.id });
    assert.equal(sA.ok, true);
    const sB = await emitAck(sockB, 'channel:subscribe', { channelId: general.id });
    assert.equal(sB.ok, true);

    // Typing indicator goes to the other user, not back to the sender.
    let selfGotTyping = false;
    const onSelfTyping = () => {
      selfGotTyping = true;
    };
    sockA.on('typing:start', onSelfTyping);
    const typingB = waitFor(sockB, 'typing:start', (d) => d.channelId === general.id);
    sockA.emit('typing', { channelId: general.id });
    const typing = await typingB;
    assert.equal(typing.user.username, 'alice');
    await sleep(60);
    assert.equal(selfGotTyping, false);
    sockA.off('typing:start', onSelfTyping);

    // Channel message live delivery.
    const newForB = waitFor(sockB, 'message:new', (m) => m.channelId === general.id);
    const posted = await api(base, 'POST', `/api/channels/${general.id}/messages`, { token: alice.token, body: { content: 'Live from Alice' } });
    const liveMsg = await newForB;
    assert.equal(liveMsg.id, posted.data.id);
    assert.equal(liveMsg.content, 'Live from Alice');
    assert.equal(liveMsg.author.displayName, 'Alice');

    // Edit, reaction and delete broadcasts.
    const updForB = waitFor(sockB, 'message:update', (m) => m.id === liveMsg.id && m.content === 'Live from Alice (edited)');
    await api(base, 'PATCH', `/api/messages/${liveMsg.id}`, { token: alice.token, body: { content: 'Live from Alice (edited)' } });
    await updForB;

    const reactForB = waitFor(sockB, 'message:update', (m) => m.id === liveMsg.id && m.reactions.length === 1);
    await api(base, 'POST', `/api/messages/${liveMsg.id}/reactions`, { token: bob.token, body: { emoji: '🎉' } });
    const reacted = await reactForB;
    assert.equal(reacted.reactions[0].emoji, '🎉');

    const delForB = waitFor(sockB, 'message:delete', (m) => m.id === liveMsg.id);
    await api(base, 'DELETE', `/api/messages/${liveMsg.id}`, { token: alice.token });
    await delForB;

    // Channel create/update/delete broadcasts cause the client to refresh the server.
    const chanUpdate = waitFor(sockB, 'server:updated', (d) => d.serverId === srv.id);
    const createdChan = await api(base, 'POST', `/api/servers/${srv.id}/channels`, { token: alice.token, body: { name: 'live-chat', type: 'text' } });
    await chanUpdate;
    assert.equal(createdChan.status, 201);

    // Presence updates.
    const presForB = waitFor(sockB, 'presence:update', (p) => p.userId === alice.user.id && p.status === 'dnd');
    const presAck = await emitAck(sockA, 'presence:update', { status: 'dnd' });
    assert.equal(presAck.ok, true);
    await presForB;

    // Friends: live notifications and accepted friendship.
    const friendReqForB = waitFor(sockB, 'friend:request', (d) => d.from.username === 'alice');
    const friendChangeA1 = waitFor(sockA, 'friends:changed');
    await api(base, 'POST', '/api/friends/requests', { token: alice.token, body: { username: 'bob' } });
    await friendReqForB;
    await friendChangeA1;
    const incoming = (await api(base, 'GET', '/api/friends', { token: bob.token })).data.incoming[0];
    const friendChangeA2 = waitFor(sockA, 'friends:changed');
    const friendChangeB = waitFor(sockB, 'friends:changed');
    await api(base, 'POST', `/api/friends/requests/${incoming.friendshipId}/accept`, { token: bob.token });
    await Promise.all([friendChangeA2, friendChangeB]);

    // DM creation + live messages + typing.
    const dmNewB = waitFor(sockB, 'dm:new');
    const dm = (await api(base, 'POST', '/api/dms', { token: alice.token, body: { userId: bob.user.id } })).data;
    await dmNewB;
    await emitAck(sockA, 'dm:subscribe', { dmId: dm.id });
    await emitAck(sockB, 'dm:subscribe', { dmId: dm.id });
    await sleep(50);

    const dmTypingB = waitFor(sockB, 'dm:typing', (d) => d.dmId === dm.id);
    sockA.emit('dm:typing', { dmId: dm.id });
    assert.equal((await dmTypingB).user.username, 'alice');

    const dmNewForB = waitFor(sockB, 'message:new', (m) => m.dmId === dm.id);
    const dmMsg = await api(base, 'POST', `/api/dms/${dm.id}/messages`, { token: alice.token, body: { content: 'DM live' } });
    assert.equal((await dmNewForB).id, dmMsg.data.id);

    // Private call signaling relay.
    const callId = 'test-call-1';
    const incomingCall = waitFor(sockB, 'call:incoming', (c) => c.callId === callId);
    let ack = await emitAck(sockA, 'call:invite', { toUserId: bob.user.id, callId });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    const ring = await incomingCall;
    assert.equal(ring.fromUser.username, 'alice');
    assert.equal(ring.callType, 'voice');

    const acceptedForA = waitFor(sockA, 'call:accepted', (c) => c.callId === callId);
    ack = await emitAck(sockB, 'call:accept', { callId, toUserId: alice.user.id });
    assert.equal(ack.ok, true);
    assert.equal((await acceptedForA).fromUserId, bob.user.id);

    const offerForB = waitFor(sockB, 'call:signal', (s) => s.callId === callId && s.data.type === 'offer');
    ack = await emitAck(sockA, 'call:signal', { callId, toUserId: bob.user.id, data: { type: 'offer', sdp: 'fake-offer' } });
    assert.equal(ack.ok, true);
    const offer = await offerForB;
    assert.equal(offer.fromUserId, alice.user.id);

    const answerForA = waitFor(sockA, 'call:signal', (s) => s.callId === callId && s.data.type === 'answer');
    ack = await emitAck(sockB, 'call:signal', { callId, toUserId: alice.user.id, data: { type: 'answer', sdp: 'fake-answer' } });
    assert.equal(ack.ok, true);
    assert.equal((await answerForA).data.sdp, 'fake-answer');

    const endedForB = waitFor(sockB, 'call:ended', (c) => c.callId === callId);
    ack = await emitAck(sockA, 'call:end', { callId, toUserId: bob.user.id });
    assert.equal(ack.ok, true);
    assert.equal((await endedForB).reason, 'ended');

    // Calls are limited to friends; Carol is not a friend of Alice.
    const carol = await register(base, 'carol', 'secret123', 'Carol');
    ack = await emitAck(sockA, 'call:invite', { toUserId: carol.user.id, callId: 'nope' });
    assert.equal(ack.ok, false);

    // Voice channel: join, participant lists, signaling, leave.
    const voiceJoinA = await emitAck(sockA, 'voice:join', { channelId: voice.id });
    assert.equal(voiceJoinA.ok, true, JSON.stringify(voiceJoinA));
    assert.deepEqual(voiceJoinA.participants, []);
    assert.equal(voiceJoinA.selfSocketId, sockA.id);

    const voiceStateForA = waitFor(sockA, 'voice:state', (v) => v.channelId === voice.id && v.participants.length === 2);
    await sleep(30);
    const voiceJoinB = await emitAck(sockB, 'voice:join', { channelId: voice.id });
    assert.equal(voiceJoinB.ok, true, JSON.stringify(voiceJoinB));
    assert.equal(voiceJoinB.participants.length, 1);
    assert.equal(voiceJoinB.participants[0].userId, alice.user.id);
    assert.equal(voiceJoinB.participants[0].socketId, sockA.id);
    const state2 = await voiceStateForA;
    assert.deepEqual(state2.participants.map((p) => p.user.username).sort(), ['alice', 'bob']);

    const vOfferForA = waitFor(sockA, 'voice:signal', (s) => s.channelId === voice.id && s.data.type === 'offer');
    ack = await emitAck(sockB, 'voice:signal', { channelId: voice.id, toSocketId: sockA.id, data: { type: 'offer', sdp: 'voice-offer' } });
    assert.equal(ack.ok, true);
    const vOffer = await vOfferForA;
    assert.equal(vOffer.fromSocketId, sockB.id);
    assert.equal(vOffer.fromUserId, bob.user.id);

    const muteStateForB = waitFor(sockB, 'voice:state', (v) => v.channelId === voice.id && v.participants.find((p) => p.userId === alice.user.id)?.muted === true);
    ack = await emitAck(sockA, 'voice:state:update', { muted: true, deafened: false });
    assert.equal(ack.ok, true);
    await muteStateForB;

    const stateAfterLeave = waitFor(sockA, 'voice:state', (v) => v.channelId === voice.id && v.participants.length === 1);
    ack = await emitAck(sockB, 'voice:leave', { channelId: voice.id });
    assert.equal(ack.ok, true);
    const leftState = await stateAfterLeave;
    assert.equal(leftState.participants[0].userId, alice.user.id);

    // Disconnecting the last voice participant clears the list.
    const stateAfterDisconnect = waitFor(sockB, 'voice:state', (v) => v.channelId === voice.id && v.participants.length === 0);
    const presOfflinePromise = waitFor(sockB, 'presence:update', (p) => p.userId === alice.user.id && p.status === 'offline');
    sockA.disconnect();
    await stateAfterDisconnect;
    assert.equal((await presOfflinePromise).status, 'offline');
  } finally {
    sockA.disconnect();
    sockB.disconnect();
    await server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
