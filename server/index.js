import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { createHub, attachRealtime, createSocketServer } from './realtime.js';
import { getBackupConfig, restoreBackup, startBackupLoop } from './backup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Read a HALUNE_* environment variable, falling back to the older ROVLO_* name. */
function env(name) {
  return process.env[`HALUNE_${name}`] ?? process.env[`ROVLO_${name}`];
}

function loadJwtSecret(dataDir) {
  if (env('JWT_SECRET')) return env('JWT_SECRET');
  const secretPath = path.join(dataDir, 'jwt-secret.key');
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // Generate a new secret below.
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  return secret;
}

/**
 * Start a complete Halune server (REST API + Socket.IO + static web client).
 * Used by `npm start`, the Electron wrapper and the automated tests.
 */
export async function startServer(options = {}) {
  let dataDir = options.dataDir || env('DATA_DIR') || path.join(__dirname, 'data');
  const quiet = !!options.quiet;
  // Some hosts (for example Render's free plan) block writes to the configured
  // folder. Fall back to a local folder inside the project when that happens.
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') && !options.dataDir) {
      const fallback = path.join(__dirname, 'data');
      console.warn(`Cannot write to data folder "${dataDir}" (${err.code}). Using "${fallback}" instead.`);
      dataDir = fallback;
      fs.mkdirSync(dataDir, { recursive: true });
    } else {
      throw err;
    }
  }
  const uploadsDir = path.join(dataDir, 'uploads');
  const updatesDir = options.updatesDir || env('UPDATES_DIR') || path.join(dataDir, 'updates');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(updatesDir, { recursive: true });

  // Optional off-site backup/restore (for hosts with ephemeral disks).
  const backupCfg = options.dataDir ? null : getBackupConfig(env);
  let backup = null;
  if (backupCfg) {
    try {
      await restoreBackup(backupCfg, dataDir);
    } catch (err) {
      console.warn(`Halune backup restore failed: ${err.message}`);
    }
  }

  const db = openDatabase(dataDir);
  const jwtSecret = options.jwtSecret || loadJwtSecret(dataDir);
  const hub = createHub();
  hub.db = db;

  const app = createApp({
    db,
    dataDir,
    uploadsDir,
    updatesDir,
    jwtSecret,
    hub,
    clientDist: options.clientDist || path.resolve(__dirname, '..', 'client', 'dist'),
    quiet,
  });

  const httpServer = http.createServer(app);
  const io = createSocketServer(httpServer);
  hub.io = io;
  const realtime = attachRealtime(io, db, jwtSecret, hub, { quiet });
  if (backupCfg) backup = startBackupLoop(backupCfg, dataDir, db);

  const host = options.host || env('HOST') || '0.0.0.0';
  const wantedPort = options.port ?? (process.env.PORT ? Number(process.env.PORT) : (env('PORT') ? Number(env('PORT')) : 4780));

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      httpServer.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(wantedPort, host);
  });

  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : wantedPort;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    hub.voiceChannels.clear();
    realtime.calls.clear();
    await new Promise((resolve) => io.close(() => resolve()));
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    io.removeAllListeners();
    hub.io = null;
    if (backup) {
      try {
        await backup.stop();
      } catch {
        // Ignore backup errors during shutdown.
      }
      backup = null;
    }
    try {
      db.close();
    } catch {
      // Already closed.
    }
  }

  return { app, httpServer, io, db, hub, realtime, port, host, dataDir, uploadsDir, updatesDir, close };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  startServer()
    .then((server) => {
      const shownHost = server.host === '0.0.0.0' ? 'localhost' : server.host;
      console.log('');
      console.log('  Halune server is ready');
      console.log(`  Local:    http://${shownHost}:${server.port}`);
      console.log(`  Data:     ${server.dataDir}`);
      console.log('  Press Ctrl+C to stop.');
      console.log('');
      const shutdown = async () => {
        await server.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      if (err?.code === 'EADDRINUSE') {
        console.error(`Port is already in use. Start Halune with another port, for example: HALUNE_PORT=4781 npm start`);
      } else {
        console.error('Halune server failed to start:', err);
        console.error('If better-sqlite3 failed to load, run "npm rebuild better-sqlite3" and try again.');
      }
      process.exit(1);
    });
}
