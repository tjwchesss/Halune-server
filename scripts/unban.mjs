// Unban a Halune account from the command line.
// Usage: npm run unban -- <username>   (or: node scripts/unban.mjs <username> [dataDir])
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const username = process.argv[2];
const dataDir = process.argv[3] || process.env.HALUNE_DATA_DIR || process.env.ROVLO_DATA_DIR || path.join(__dirname, '..', 'server', 'data');

if (!username) {
  console.error('Usage: npm run unban -- <username>');
  process.exit(1);
}

const db = openDatabase(dataDir);
const user = db.prepare('SELECT id, username, banned, ban_reason FROM users WHERE username = ?').get(username);
if (!user) {
  console.error(`No Halune account named "${username}" in ${dataDir}.`);
  db.close();
  process.exit(1);
}
if (!user.banned) {
  console.log(`@${user.username} is not banned.`);
  db.close();
  process.exit(0);
}
db.prepare("UPDATE users SET banned = 0, ban_reason = '', banned_at = NULL, banned_until = NULL WHERE id = ?").run(user.id);
console.log(`@${user.username} is unbanned. They can log in again.`);
console.log(`Previous ban reason: ${user.ban_reason}`);
db.close();
