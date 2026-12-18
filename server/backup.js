import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.github.com';
// GitHub rejects files larger than 100 MB and blobs above that. Keep a safe margin.
const MAX_BACKUP_FILE_BYTES = 30 * 1024 * 1024;

/** Read backup settings from environment variables. Returns null when not configured. */
export function getBackupConfig(env) {
  const repo = env('BACKUP_REPO');
  const token = env('BACKUP_TOKEN');
  const branch = env('BACKUP_BRANCH') || 'main';
  if (!repo || !token) return null;
  const parts = String(repo).split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { owner: parts[0], repo: parts[1], token, branch };
}

async function gh(cfg, method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'halune-server',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`GitHub backup ${method} ${url} failed: ${res.status} ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function getHead(cfg) {
  try {
    const ref = await gh(cfg, 'GET', `/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/${cfg.branch}`);
    return { commitSha: ref.object.sha };
  } catch (err) {
    if (err.status === 404 || err.status === 409) return null;
    throw err;
  }
}

function listUploadFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
}

function signature(dataDir) {
  const items = [];
  const add = (p) => {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) items.push(`${p}:${st.size}:${st.mtimeMs}`);
    } catch {
      // Missing file: ignore.
    }
  };
  add(path.join(dataDir, 'halune.db'));
  add(path.join(dataDir, 'halune.db-wal'));
  add(path.join(dataDir, 'halune.db-shm'));
  add(path.join(dataDir, 'jwt-secret.key'));
  for (const name of listUploadFiles(path.join(dataDir, 'uploads')).sort()) {
    add(path.join(dataDir, 'uploads', name));
  }
  return items.join('|');
}

async function downloadBlob(cfg, sha) {
  const res = await fetch(`${API}/repos/${cfg.owner}/${cfg.repo}/git/blobs/${sha}`, {
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github.raw',
      'User-Agent': 'halune-server',
    },
  });
  if (!res.ok) throw new Error(`GitHub blob download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Restore the database, JWT secret and uploaded files from the backup repo.
 * Existing local files are kept. Only missing files are downloaded.
 */
export async function restoreBackup(cfg, dataDir, log = console) {
  const uploadsDir = path.join(dataDir, 'uploads');
  const head = await getHead(cfg);
  if (!head) return false;
  const commit = await gh(cfg, 'GET', `/repos/${cfg.owner}/${cfg.repo}/git/commits/${head.commitSha}`);
  const tree = await gh(cfg, 'GET', `/repos/${cfg.owner}/${cfg.repo}/git/trees/${commit.tree.sha}?recursive=1`);
  const entries = (tree.tree || []).filter((e) => e.type === 'blob');
  let restored = 0;
  for (const entry of entries) {
    const p = entry.path;
    if (p !== 'halune.db' && p !== 'jwt-secret.key' && !p.startsWith('uploads/')) continue;
    let dest;
    if (p === 'halune.db') {
      dest = path.join(dataDir, 'halune.db');
      if (fs.existsSync(dest)) continue;
    } else if (p === 'jwt-secret.key') {
      dest = path.join(dataDir, 'jwt-secret.key');
      if (fs.existsSync(dest)) continue;
    } else {
      const name = p.slice('uploads/'.length);
      if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') continue;
      dest = path.join(uploadsDir, name);
      if (fs.existsSync(dest)) continue;
    }
    try {
      const buf = await downloadBlob(cfg, entry.sha);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, dest.endsWith('jwt-secret.key') ? { mode: 0o600 } : undefined);
      restored++;
    } catch (err) {
      log.warn?.(`Halune backup: could not restore ${p}: ${err.message}`);
    }
  }
  if (restored > 0) log.log?.(`Halune backup: restored ${restored} file(s) from ${cfg.owner}/${cfg.repo}`);
  return restored > 0;
}

async function pushBackup(cfg, dataDir, db) {
  const uploadsDir = path.join(dataDir, 'uploads');
  const tmpDb = path.join(dataDir, `.halune-backup-${process.pid}.db`);
  await db.backup(tmpDb);
  try {
    const files = [{ path: 'halune.db', abs: tmpDb }];
    const jwtPath = path.join(dataDir, 'jwt-secret.key');
    if (fs.existsSync(jwtPath)) files.push({ path: 'jwt-secret.key', abs: jwtPath });
    let skipped = 0;
    for (const name of listUploadFiles(uploadsDir)) {
      const abs = path.join(uploadsDir, name);
      const st = fs.statSync(abs);
      if (st.size > MAX_BACKUP_FILE_BYTES) {
        skipped++;
        continue;
      }
      files.push({ path: `uploads/${name}`, abs });
    }

    const head = await getHead(cfg);
    const baseCommitSha = head?.commitSha || null;
    let baseTreeSha = null;
    if (baseCommitSha) {
      const baseCommit = await gh(cfg, 'GET', `/repos/${cfg.owner}/${cfg.repo}/git/commits/${baseCommitSha}`);
      baseTreeSha = baseCommit.tree.sha;
    }

    const tree = [];
    for (const f of files) {
      const data = await fsp.readFile(f.abs);
      const blob = await gh(cfg, 'POST', `/repos/${cfg.owner}/${cfg.repo}/git/blobs`, {
        content: data.toString('base64'),
        encoding: 'base64',
      });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    const treeBody = { tree };
    if (baseTreeSha) treeBody.base_tree = baseTreeSha;
    const newTree = await gh(cfg, 'POST', `/repos/${cfg.owner}/${cfg.repo}/git/trees`, treeBody);
    const newCommit = await gh(cfg, 'POST', `/repos/${cfg.owner}/${cfg.repo}/git/commits`, {
      message: 'Halune backup',
      tree: newTree.sha,
      parents: baseCommitSha ? [baseCommitSha] : [],
    });
    if (baseCommitSha) {
      await gh(cfg, 'PATCH', `/repos/${cfg.owner}/${cfg.repo}/git/refs/heads/${cfg.branch}`, {
        sha: newCommit.sha,
        force: true,
      });
    } else {
      await gh(cfg, 'POST', `/repos/${cfg.owner}/${cfg.repo}/git/refs`, {
        ref: `refs/heads/${cfg.branch}`,
        sha: newCommit.sha,
      });
    }
    return { files: files.length, skipped };
  } finally {
    try {
      fs.rmSync(tmpDb, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }
}

/**
 * Periodically push a backup when data changes. Call stop() before close to
 * send a final backup (for example when the host sends SIGTERM).
 */
export function startBackupLoop(cfg, dataDir, db, log = console, intervalMs = 30000) {
  let lastSig = signature(dataDir);
  let busy = false;
  let stopped = false;

  async function doBackup(force) {
    if (busy) return;
    const sig = signature(dataDir);
    if (!force && sig === lastSig) return;
    busy = true;
    try {
      const result = await pushBackup(cfg, dataDir, db);
      lastSig = signature(dataDir);
      if (result.skipped > 0) {
        log.warn?.(`Halune backup: skipped ${result.skipped} file(s) larger than 30 MB`);
      }
    } catch (err) {
      log.warn?.(`Halune backup failed: ${err.message}`);
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => {
    if (!stopped) doBackup(false).catch(() => {});
  }, intervalMs);
  timer.unref?.();

  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      for (let i = 0; i < 100 && busy; i++) await new Promise((r) => setTimeout(r, 100));
      await doBackup(true);
    },
  };
}
