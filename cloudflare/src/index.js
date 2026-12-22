import { DurableObject } from 'cloudflare:workers';
import { createServer } from 'node:http';
import { handleAsNodeRequest } from 'cloudflare:node';
import { createApp } from '../../server/app.js';
import { createHub, attachRealtime } from '../../server/realtime.js';
import { createMiniIo } from '../../server/mini-io.js';
import { initDatabase } from '../../server/db-schema.js';
import { createSqliteShim } from '../../server/sql-shim.js';
import pkg from '../../package.json';

/**
 * One Durable Object holds the whole Halune server for the hosted app:
 * the SQLite database, the Express API, the live WebSocket hub and R2 file links.
 * The Worker entry forwards every API and real-time request to this object.
 */
// Tables in an order that keeps every foreign key valid during import.
const IMPORT_TABLES = [
  'users',
  'servers',
  'server_members',
  'channels',
  'dms',
  'muted_conversations',
  'group_chats',
  'group_chat_members',
  'messages',
  'roles',
  'member_roles',
  'server_bots',
  'reaction_roles',
  'reactions',
  'friendships',
  'reports',
  'bans',
  'server_bans',
  'audit_logs',
  'server_groups',
  'server_group_members',
  'holiday_unlocks',
  'member_nicknames',
  'push_config',
  'push_subscriptions',
];

const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
const FILE_CHUNK_BYTES = 1024 * 1024;
const FILES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS stored_files (
    key TEXT NOT NULL,
    part INTEGER NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    data BLOB NOT NULL,
    PRIMARY KEY (key, part)
  );
  CREATE TABLE IF NOT EXISTS stored_file_meta (
    key TEXT PRIMARY KEY,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size INTEGER NOT NULL DEFAULT 0,
    parts INTEGER NOT NULL DEFAULT 0,
    etag TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rt_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL
  );
`;

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export class HaluneCore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(() => this.setup());
  }

  async setup() {
    const sql = this.ctx.storage.sql;
    const db = createSqliteShim(sql, this.ctx.storage);
    initDatabase(db);
    sql.exec(FILES_SCHEMA);

    let jwtSecret = this.env.JWT_SECRET;
    if (!jwtSecret) {
      jwtSecret = await this.ctx.storage.get('jwt_secret');
      if (!jwtSecret) {
        const bytes = crypto.getRandomValues(new Uint8Array(48));
        jwtSecret = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
        await this.ctx.storage.put('jwt_secret', jwtSecret);
      }
    }

    const hub = createHub();
    hub.db = db;
    hub.realtimeMode = 'ws';

    const app = createApp({
      db,
      dataDir: '/data',
      uploadsDir: '/data/uploads',
      updatesDir: '/data/updates',
      jwtSecret,
      hub,
      version: pkg.version,
      quiet: false,
      files: {
        saveUpload: async (filename, buffer, contentType) => {
          this.saveStoredFile(`uploads/${filename}`, buffer, contentType);
        },
      },
    });

    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 4780;

    const io = createMiniIo();
    const rt = attachRealtime(io, db, jwtSecret, hub);

    this.db = db;
    this.hub = hub;
    this.io = io;
    this.rt = rt;
    this.server = server;
    this.port = port;
    this.wsBySid = new Map();
    this.lastAttach = new Map();
    this.lastRuntime = null;

    // The Durable Object can sleep (hibernate) while nobody is active. Before
    // it sleeps, the call, voice and group-call state is saved in rt_state and
    // each open socket saves its user id and channel in its attachment. When
    // the object wakes, put that state back so calls keep working.
    this.loadRuntime();
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attachmentOf(ws);
      if (!att || !att.sid) continue;
      const socket = io.restore({
        id: att.sid,
        send: this.senderFor(ws),
        close: () => {
          try {
            ws.close(1008, 'Unauthorized');
          } catch {
            // Already closed.
          }
        },
        data: att.data,
      });
      this.wsBySid.set(socket.id, ws);
      this.lastAttach.set(socket.id, JSON.stringify(att));
    }
  }

  attachmentOf(ws) {
    try {
      return ws.deserializeAttachment() || null;
    } catch {
      return null;
    }
  }

  senderFor(ws) {
    return (packet) => {
      try {
        ws.send(JSON.stringify(packet));
      } catch {
        // The socket is already closed.
      }
    };
  }

  loadRuntime() {
    let row = null;
    try {
      row = this.ctx.storage.sql.exec('SELECT data FROM rt_state WHERE id = 1').toArray()[0];
    } catch {
      return;
    }
    if (!row || !row.data) return;
    this.lastRuntime = row.data;
    let saved;
    try {
      saved = JSON.parse(row.data);
    } catch {
      return;
    }
    for (const [callId, call] of saved.calls || []) this.rt.calls.set(callId, call);
    for (const [callId, call] of saved.groupCalls || []) {
      this.rt.groupCalls.set(callId, { ...call, participants: new Map(call.participants || []) });
    }
    for (const [channelId, list] of saved.voice || []) {
      this.hub.voiceChannels.set(Number(channelId), new Map(list));
    }
  }

  saveRuntime() {
    try {
      const data = JSON.stringify({
        calls: [...this.rt.calls.entries()],
        groupCalls: [...this.rt.groupCalls.entries()].map(([callId, call]) => [
          callId,
          { ...call, participants: [...call.participants.entries()] },
        ]),
        voice: [...this.hub.voiceChannels.entries()].map(([channelId, map]) => [channelId, [...map.entries()]]),
      });
      if (data !== this.lastRuntime) {
        this.lastRuntime = data;
        this.ctx.storage.sql.exec(
          'INSERT INTO rt_state (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data',
          data,
        );
      }
      for (const [sid, ws] of this.wsBySid) {
        const socket = this.io.socket(sid);
        if (!socket) continue;
        const att = { sid, data: socket.data };
        const json = JSON.stringify(att);
        if (this.lastAttach.get(sid) !== json) {
          ws.serializeAttachment(att);
          this.lastAttach.set(sid, json);
        }
      }
    } catch (error) {
      console.error('[halune] saveRuntime error:', error);
    }
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/admin/')) return this.handleAdmin(request, url);
    if (url.pathname === '/ws') return this.handleWebSocket(request);
    if (url.pathname === '/logo.png') return this.serveLogo(request);
    if (request.method === 'GET' && url.pathname.startsWith('/uploads/')) {
      return this.serveFile(`uploads/${decodeURIComponent(url.pathname.slice('/uploads/'.length))}`);
    }
    if (request.method === 'GET' && url.pathname.startsWith('/updates/')) {
      return this.serveFile(`updates/${decodeURIComponent(url.pathname.slice('/updates/'.length))}`);
    }
    const response = await handleAsNodeRequest(this.port, request);
    this.saveRuntime();
    return response;
  }

  async handleAdmin(request, url) {
    const expected = this.env.MIGRATE_TOKEN;
    if (!expected || request.headers.get('x-migrate-token') !== expected) {
      return new Response('Not found.', { status: 404 });
    }
    if (url.pathname === '/api/admin/import' && request.method === 'POST') {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return new Response('Bad JSON.', { status: 400 });
      }
      try {
        const result = await this.importData(payload, url.searchParams.get('force') === '1');
        return Response.json(result);
      } catch (err) {
        return Response.json({ error: String(err?.message || err) }, { status: 500 });
      }
    }
    if (url.pathname === '/api/admin/stats' && request.method === 'GET') {
      const sql = this.ctx.storage.sql;
      const counts = {};
      for (const table of [...IMPORT_TABLES, 'stored_file_meta']) {
        try {
          counts[table] = sql.exec(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`).toArray()[0]?.c || 0;
        } catch {
          counts[table] = -1;
        }
      }
      return Response.json({ counts });
    }
    if (url.pathname === '/api/admin/import-file' && request.method === 'PUT') {
      const name = url.searchParams.get('name') || '';
      if (!FILE_NAME_RE.test(name)) return new Response('Bad file name.', { status: 400 });
      const bytes = new Uint8Array(await request.arrayBuffer());
      const contentType = request.headers.get('content-type') || 'application/octet-stream';
      this.saveStoredFile(`uploads/${name}`, bytes, contentType);
      return Response.json({ ok: true, name, size: bytes.length });
    }
    return new Response('Not found.', { status: 404 });
  }

  async importData(payload, force) {
    const sql = this.ctx.storage.sql;
    const tables = payload && typeof payload === 'object' ? payload.tables || {} : {};
    const count = () => sql.exec('SELECT COUNT(*) AS c FROM users').toArray()[0]?.c || 0;
    if (count() > 0 && !force) {
      throw new Error('The database is not empty. Run again with --force to replace its data.');
    }
    const inserted = {};
    this.ctx.storage.transactionSync(() => {
      if (force) {
        for (const table of [...IMPORT_TABLES].reverse()) {
          try {
            sql.exec(`DELETE FROM ${quoteIdent(table)}`);
          } catch {
            // The table may be missing on an older database.
          }
        }
        sql.exec('DELETE FROM rt_state');
      }
      for (const table of IMPORT_TABLES) {
        const rows = Array.isArray(tables[table]) ? tables[table] : [];
        if (rows.length === 0) continue;
        const known = new Set(sql.exec(`PRAGMA table_info(${quoteIdent(table)})`).toArray().map((c) => c.name));
        let n = 0;
        for (const row of rows) {
          const cols = Object.keys(row).filter((c) => known.has(c));
          if (cols.length === 0) continue;
          const values = cols.map((c) => {
            const v = row[c];
            if (v && typeof v === 'object' && typeof v.__base64 === 'string') {
              const bin = atob(v.__base64);
              const out = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
              return out;
            }
            return v === undefined ? null : v;
          });
          sql.exec(
            `INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
            ...values,
          );
          n++;
        }
        inserted[table] = n;
        // Keep AUTOINCREMENT counters ahead of the copied ids.
        const hasId = known.has('id');
        if (hasId) {
          try {
            const maxRow = sql.exec(`SELECT COALESCE(MAX(id), 0) AS m FROM ${quoteIdent(table)}`).toArray()[0];
            const maxId = maxRow?.m || 0;
            const seq = sql.exec('SELECT seq FROM sqlite_sequence WHERE name = ?', table).toArray()[0];
            if (seq) {
              if (maxId > (seq.seq || 0)) sql.exec('UPDATE sqlite_sequence SET seq = ? WHERE name = ?', maxId, table);
            } else if (maxId > 0) {
              sql.exec('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', table, maxId);
            }
          } catch {
            // Not an AUTOINCREMENT table.
          }
        }
      }
    });
    if (typeof payload?.jwtSecret === 'string' && payload.jwtSecret.length >= 32 && !this.env.JWT_SECRET) {
      await this.ctx.storage.put('jwt_secret', payload.jwtSecret);
      this.jwtSecretChanged = true;
    }
    return { ok: true, inserted, jwtSecret: !!this.jwtSecretChanged };
  }

  saveStoredFile(key, buffer, contentType) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const parts = Math.max(1, Math.ceil(bytes.length / FILE_CHUNK_BYTES));
    let hash = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) {
      hash ^= bytes[i];
      hash = Math.imul(hash, 0x01000193);
    }
    const etag = `"${(hash >>> 0).toString(16)}-${bytes.length}"`;
    const type = contentType || 'application/octet-stream';
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec('DELETE FROM stored_files WHERE key = ?', key);
      for (let part = 0; part < parts; part++) {
        const chunk = bytes.subarray(part * FILE_CHUNK_BYTES, Math.min(bytes.length, (part + 1) * FILE_CHUNK_BYTES));
        sql.exec('INSERT INTO stored_files (key, part, content_type, data) VALUES (?, ?, ?, ?)', key, part, type, chunk);
      }
      sql.exec(
        `INSERT INTO stored_file_meta (key, content_type, size, parts, etag, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET content_type = excluded.content_type, size = excluded.size,
           parts = excluded.parts, etag = excluded.etag, created_at = excluded.created_at`,
        key,
        type,
        bytes.length,
        parts,
        etag,
        new Date().toISOString(),
      );
    });
  }

  readStoredFile(key) {
    const sql = this.ctx.storage.sql;
    const meta = sql.exec('SELECT content_type, size, parts, etag FROM stored_file_meta WHERE key = ?', key).toArray()[0];
    if (!meta) return null;
    const rows = sql.exec('SELECT data FROM stored_files WHERE key = ? ORDER BY part', key).toArray();
    const out = new Uint8Array(meta.size);
    let offset = 0;
    for (const row of rows) {
      const chunk = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return { meta, bytes: out };
  }

  async serveFile(key) {
    const file = this.readStoredFile(key);
    if (!file) return new Response('File not found.', { status: 404 });
    const headers = new Headers();
    headers.set('content-type', file.meta.content_type || 'application/octet-stream');
    headers.set('content-length', String(file.meta.size));
    headers.set('etag', file.meta.etag);
    headers.set('cache-control', key.startsWith('uploads/') ? 'public, max-age=604800' : 'no-store');
    return new Response(file.bytes, { headers });
  }

  async serveLogo(request) {
    const month = new Date().getMonth() + 1;
    const seasonal = month === 12 ? '/logo-christmas.png' : month === 10 ? '/logo-halloween.png' : '';
    let res = seasonal ? await this.env.ASSETS.fetch(new Request(new URL(seasonal, request.url))) : null;
    if (!res || !res.ok) res = await this.env.ASSETS.fetch(new Request(new URL('/logo.png', request.url)));
    if (!res || !res.ok) return new Response('Not found', { status: 404 });
    const headers = new Headers(res.headers);
    headers.set('content-type', 'image/png');
    headers.set('cache-control', 'public, max-age=3600');
    return new Response(res.body, { headers });
  }

  handleWebSocket(request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket connection.', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Hibernation API: the object can sleep while nobody is active. Most events
    // only arrive through HTTP, so the saved call state in this object's
    // storage keeps A/V calls and voice channels alive across sleep.
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    await this.ready;
    if (typeof message !== 'string') return;
    let packet;
    try {
      packet = JSON.parse(message);
    } catch {
      return;
    }
    const att = this.attachmentOf(ws);
    const socket = att && att.sid ? this.io.socket(att.sid) : null;
    if (!socket) {
      // A new socket must send its login token first.
      if (!packet || packet.t !== 'auth') {
        try {
          ws.close(1008, 'Unauthorized');
        } catch {
          // Already closed.
        }
        return;
      }
      const created = this.io.connect({
        token: typeof packet.token === 'string' ? packet.token : '',
        send: this.senderFor(ws),
        close: () => {
          try {
            ws.close(1008, 'Unauthorized');
          } catch {
            // Already closed.
          }
        },
      });
      const live = this.io.socket(created.id);
      if (!live) return;
      this.wsBySid.set(live.id, ws);
      this.lastAttach.delete(live.id);
      this.saveRuntime();
      return;
    }
    this.io.receive(socket, packet);
    this.saveRuntime();
  }

  async webSocketClose(ws, code, reason) {
    await this.ready;
    const att = this.attachmentOf(ws);
    const socket = att && att.sid ? this.io.socket(att.sid) : null;
    if (socket) {
      this.wsBySid.delete(socket.id);
      this.lastAttach.delete(socket.id);
      this.io.disconnect(socket);
    }
    try {
      ws.close(code || 1000, reason || '');
    } catch {
      // Already closed.
    }
    this.saveRuntime();
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011, 'error');
  }
}

export default {
  async fetch(request, env) {
    const id = env.CORE.idFromName('main');
    return env.CORE.get(id).fetch(request);
  },
};
