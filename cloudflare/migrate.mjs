#!/usr/bin/env bun
/**
 * Copy the Render Halune data (database, JWT secret, uploaded files) to Cloudflare.
 *
 * Run from the project root with Bun:
 *   bun cloudflare/migrate.mjs --url https://halune-cf.<name>.workers.dev --token <MIGRATE_TOKEN> [--force]
 *
 * Data source, pick one:
 *   1. Local files:        --db path/to/halune.db --uploads path/to/uploads [--jwt path/to/jwt-secret.key]
 *   2. GitHub backup repo: set BACKUP_REPO=owner/repo and BACKUP_TOKEN=... (same values as Render).
 *      The script downloads halune.db, jwt-secret.key and uploads/ from the latest backup.
 *
 * On Cloudflare, set the Worker secret MIGRATE_TOKEN (and JWT_SECRET, same as Render) before running.
 * Use --force to overwrite data that is already on Cloudflare.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Database } from 'bun:sqlite';

const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? '') : fallback;
}
const flag = (name) => args.includes(`--${name}`);

const url = arg('url').replace(/\/$/, '');
const token = arg('token');
if (!url || !token) {
  console.error('Usage: bun cloudflare/migrate.mjs --url <worker-url> --token <MIGRATE_TOKEN> [--db file] [--uploads dir] [--jwt file] [--force]');
  process.exit(1);
}
const force = flag('force');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.txt': 'text/plain',
  '.json': 'application/json', '.zip': 'application/zip',
};

async function downloadBackup(tmp) {
  const repo = process.env.BACKUP_REPO || process.env.HALUNE_BACKUP_REPO || '';
  const ghToken = process.env.BACKUP_TOKEN || process.env.HALUNE_BACKUP_TOKEN || '';
  const branch = process.env.BACKUP_BRANCH || process.env.HALUNE_BACKUP_BRANCH || 'main';
  if (!repo || !ghToken) throw new Error('Set BACKUP_REPO and BACKUP_TOKEN, or pass --db and --uploads.');
  const [owner, name] = repo.split('/');
  const headers = { Authorization: `Bearer ${ghToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'halune-migrate' };
  const api = async (route) => {
    const res = await fetch(`https://api.github.com${route}`, { headers });
    if (!res.ok) throw new Error(`GitHub ${route} failed: ${res.status}`);
    return res.json();
  };
  const ref = await api(`/repos/${owner}/${name}/git/ref/heads/${branch}`);
  const commit = await api(`/repos/${owner}/${name}/git/commits/${ref.object.sha}`);
  const tree = await api(`/repos/${owner}/${name}/git/trees/${commit.tree.sha}?recursive=1`);
  const out = { db: '', uploads: '', jwt: '' };
  fs.mkdirSync(path.join(tmp, 'uploads'), { recursive: true });
  for (const entry of tree.tree || []) {
    if (entry.type !== 'blob') continue;
    const p = entry.path;
    if (p !== 'halune.db' && p !== 'jwt-secret.key' && !p.startsWith('uploads/')) continue;
    const res = await fetch(`https://api.github.com/repos/${owner}/${name}/git/blobs/${entry.sha}`, {
      headers: { ...headers, Accept: 'application/vnd.github.raw' },
    });
    if (!res.ok) throw new Error(`GitHub blob ${p} failed: ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (p === 'halune.db') {
      out.db = path.join(tmp, 'halune.db');
      await fsp.writeFile(out.db, buf);
    } else if (p === 'jwt-secret.key') {
      out.jwt = path.join(tmp, 'jwt-secret.key');
      await fsp.writeFile(out.jwt, buf);
    } else {
      const fileName = p.slice('uploads/'.length);
      if (!fileName || fileName.includes('/') || fileName.includes('\\')) continue;
      await fsp.writeFile(path.join(tmp, 'uploads', fileName), buf);
    }
  }
  out.uploads = path.join(tmp, 'uploads');
  return out;
}

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'halune-migrate-'));
try {
  let dbPath = arg('db');
  let uploadsDir = arg('uploads');
  let jwtPath = arg('jwt');
  if (!dbPath || !uploadsDir) {
    console.log('Downloading the latest backup from GitHub...');
    const dl = await downloadBackup(tmp);
    dbPath = dbPath || dl.db;
    uploadsDir = uploadsDir || dl.uploads;
    jwtPath = jwtPath || dl.jwt;
  }
  if (!dbPath || !fs.existsSync(dbPath)) throw new Error('Database file not found.');

  let jwtSecret = '';
  if (jwtPath && fs.existsSync(jwtPath)) {
    jwtSecret = fs.readFileSync(jwtPath, 'utf8').trim();
  }

  const db = new Database(dbPath, { readonly: true });
  const names = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name);
  const tables = {};
  let total = 0;
  for (const name of names) {
    const rows = db.query(`SELECT * FROM "${name.replace(/"/g, '""')}"`).all();
    const clean = rows.map((row) => {
      const out = {};
      for (const [k, v] of Object.entries(row)) {
        out[k] = v instanceof Uint8Array ? { __base64: Buffer.from(v).toString('base64') } : v;
      }
      return out;
    });
    if (clean.length > 0) tables[name] = clean;
    total += clean.length;
    console.log(`  ${name}: ${clean.length} row(s)`);
  }
  db.close();

  console.log(`Sending ${total} row(s) to ${url} ...`);
  const body = JSON.stringify({ tables, jwtSecret: jwtSecret || undefined });
  const res = await fetch(`${url}/api/admin/import${force ? '?force=1' : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-migrate-token': token },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Import failed (${res.status}): ${text.slice(0, 300)}`);
  console.log('Database copied:', text.slice(0, 300));

  if (uploadsDir && fs.existsSync(uploadsDir)) {
    const files = (await fsp.readdir(uploadsDir, { withFileTypes: true })).filter((e) => e.isFile());
    let ok = 0;
    for (const f of files) {
      const filePath = path.join(uploadsDir, f.name);
      const type = MIME[path.extname(f.name).toLowerCase()] || 'application/octet-stream';
      const up = await fetch(`${url}/api/admin/import-file?name=${encodeURIComponent(f.name)}`, {
        method: 'PUT',
        headers: { 'Content-Type': type, 'x-migrate-token': token },
        body: fs.readFileSync(filePath),
      });
      if (!up.ok) throw new Error(`Upload ${f.name} failed (${up.status}): ${(await up.text()).slice(0, 200)}`);
      ok++;
    }
    console.log(`Uploaded ${ok} file(s).`);
  }
  console.log('Done. Check the site, then switch the desktop app URL to the new host.');
} finally {
  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
}
