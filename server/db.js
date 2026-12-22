import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase } from './db-schema.js';

/**
 * Open (or create) the Halune SQLite database inside dataDir.
 * All timestamps are ISO-8601 strings written by the server.
 */
export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'halune.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return initDatabase(db);
}
