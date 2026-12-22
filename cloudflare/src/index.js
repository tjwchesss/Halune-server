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
          const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
          await this.env.FILES.put(`uploads/${filename}`, bytes, {
            httpMetadata: { contentType: contentType || 'application/octet-stream' },
          });
        },
      },
    });

    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 4780;

    const io = createMiniIo();
    attachRealtime(io, db, jwtSecret, hub);

    this.db = db;
    this.hub = hub;
    this.io = io;
    this.server = server;
    this.port = port;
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
    return handleAsNodeRequest(this.port, request);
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
    if (url.pathname === '/api/admin/import-file' && request.method === 'PUT') {
      const name = url.searchParams.get('name') || '';
      if (!FILE_NAME_RE.test(name)) return new Response('Bad file name.', { status: 400 });
      const bytes = new Uint8Array(await request.arrayBuffer());
      const contentType = request.headers.get('content-type') || 'application/octet-stream';
      await this.env.FILES.put(`uploads/${name}`, bytes, { httpMetadata: { contentType } });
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

  async serveFile(key) {
    const object = await this.env.FILES.get(key);
    if (!object) return new Response('File not found.', { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    if (!headers.has('content-type')) headers.set('content-type', 'application/octet-stream');
    headers.set('etag', object.httpEtag);
    headers.set('cache-control', key.startsWith('uploads/') ? 'public, max-age=604800' : 'no-store');
    return new Response(object.body, { headers });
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
    server.accept();

    let socket = null;
    const send = (packet) => {
      try {
        server.send(JSON.stringify(packet));
      } catch {
        // The socket is already closed.
      }
    };

    server.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!socket) {
        if (!packet || packet.t !== 'auth') {
          try {
            server.close(1008, 'Unauthorized');
          } catch {
            // Already closed.
          }
          return;
        }
        socket = this.io.connect({
          token: typeof packet.token === 'string' ? packet.token : '',
          send,
          close: () => {
            try {
              server.close(1008, 'Unauthorized');
            } catch {
              // Already closed.
            }
          },
        });
        return;
      }
      this.io.receive(socket, packet);
    });

    const cleanup = () => {
      if (socket) {
        const current = socket;
        socket = null;
        this.io.disconnect(current);
      }
    };
    server.addEventListener('close', cleanup);
    server.addEventListener('error', cleanup);

    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const id = env.CORE.idFromName('main');
    return env.CORE.get(id).fetch(request);
  },
};
