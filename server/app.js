import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import {
  COLORS,
  COLOR_RE,
  UPLOAD_RE,
  publicUser,
  selfUser,
  serializeMessage,
  serializeMessages,
  getServerForUser,
  getNameRoles,
  relationshipFor,
  friendshipBetween,
  serverTagForUser,
  TAG_FONTS,
  TAG_FONT_IDS,
  TAG_MIN_MEMBERS,
} from './serialize.js';
import { REPORT_CATEGORIES, USERNAME_CHANGE_DAYS, activeBan, banUser, evaluateText, moderateMessage, moderateProfileText, reviewReportedAccount, usernameViolation } from './moderation.js';
import { BOTS, PERMISSION_KEYS, hasPermission, isAppOwner, parsePermissions } from './roles.js';
import { createPushService } from './push.js';

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const wrap = (fn) => (req, res, next) => {
  try {
    const result = fn(req, res, next);
    if (result && typeof result.catch === 'function') result.catch(next);
  } catch (err) {
    next(err);
  }
};

const USERNAME_RE = /^[a-zA-Z0-9_.]{3,20}$/;
const STATUSES = ['online', 'idle', 'dnd', 'offline'];
const THEMES = ['dark', 'light'];
const BG_STYLES = ['solid', 'gradient'];
// Holiday events: a seasonal font every year and one new background per year.
const HOLIDAY_MONTHS = { halloween: 10, christmas: 12 };
const HOLIDAY_FIRST_YEAR = 2026;
const HOLIDAY_BG_RE = /^(christmas|halloween)-(\d{4})$/;

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Holiday for a local date string (YYYY-MM-DD), or null when no event is on. */
function holidaySeasonFor(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < HOLIDAY_FIRST_YEAR || day < 1 || day > 31) return null;
  if (month === 12) return { holiday: 'christmas', year };
  if (month === 10) return { holiday: 'halloween', year };
  return null;
}

/** Use the player's own date when it is within one day of the server date, else the server date. */
function resolveHolidayDate(localDate) {
  const now = new Date();
  const serverKey = dateKey(now);
  if (typeof localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    const parsed = new Date(`${localDate}T12:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && Math.abs(parsed.getTime() - Date.parse(`${serverKey}T12:00:00Z`)) <= 36 * 60 * 60 * 1000) {
      return localDate;
    }
  }
  return serverKey;
}
const BANNER_STYLES = ['solid', 'gradient', 'glow', 'clouds', 'stripes'];
const REPORT_CATEGORY_IDS = REPORT_CATEGORIES.map((c) => c.id);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 250 * 1024 * 1024;
let appVersion = process.env.HALUNE_APP_VERSION || process.env.ROVLO_APP_VERSION || '0.0.0';
if (appVersion === '0.0.0') {
  try {
    const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    const candidates = [
      path.resolve(here, '..', 'package.json'),
      path.join(process.resourcesPath || '', 'app.asar', 'package.json'),
      path.join(process.resourcesPath || '', 'app', 'package.json'),
    ];
    for (const pkgPath of candidates) {
      if (!fs.existsSync(pkgPath)) continue;
      appVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || appVersion;
      if (appVersion !== '0.0.0') break;
    }
  } catch {
    // Fall back to a neutral version string.
  }
}

const bannedError = (reason, until) => {
  const why = reason || 'breaking the Terms of Service';
  const end = until ? ` This ban ends on ${new Date(until).toUTCString()}.` : '';
  return new HttpError(403, `You have been banned for ${why}. Ban enforced by Halune.${end}`, 'BANNED');
};

// Content that breaks the rules is refused, but the account is not banned by the automatic filter.
const tosError = (reason) =>
  new HttpError(400, `This breaks the Terms of Service${reason ? ` (${reason})` : ''}. It was not saved.`, 'TOS');

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value, { min = 0, max = 2000, name = 'Text' } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, `${name} is required.`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw new HttpError(400, `${name} must be at least ${min} character${min === 1 ? '' : 's'}.`);
  if (trimmed.length > max) throw new HttpError(400, `${name} must be at most ${max} characters.`);
  return trimmed;
}

function cleanColor(value, name = 'Color') {
  if (typeof value !== 'string' || !COLOR_RE.test(value)) throw new HttpError(400, `${name} must be a hex color like #ef4444.`);
  return value.toLowerCase();
}

export function createApp({ db, dataDir, uploadsDir, updatesDir, jwtSecret, hub, clientDist, quiet = false, files = null, version = '' }) {
  if (version) appVersion = version;
  const updatesFolder = updatesDir || path.join(dataDir, 'updates');
  // On Cloudflare Workers there is no writable disk. Uploads go to R2 through `files`.
  for (const dir of [dataDir, uploadsDir, updatesFolder]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // Ignore: this host has no local disk.
    }
  }

  const selfWithNameRoles = (u) => ({ ...selfUser(u), nameRoles: getNameRoles(db, u.id), serverTag: serverTagForUser(db, u.id) });

  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: true, allowedHeaders: ['Content-Type', 'Authorization'], methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/uploads', express.static(uploadsDir, { maxAge: '7d', fallthrough: false }));
  // Desktop app updates: latest.yml, the setup .exe and its blockmap live in this folder.
  app.use(
    '/updates',
    express.static(updatesFolder, {
      fallthrough: false,
      cacheControl: false,
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
    }),
  );

  // ---------- Uploads ----------
  const extFor = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
  const fileExtFor = (originalname) => {
    let ext = path.extname(path.basename(originalname || '')).toLowerCase();
    if (!/^\.[a-z0-9]{1,12}$/.test(ext)) ext = '';
    return ext;
  };
  // Cloud hosts keep uploads in object storage, so the file stays in memory until it is saved.
  const memoryUploads = files ? multer.memoryStorage() : null;
  const storage =
    memoryUploads ||
    multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadsDir),
      filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${extFor[file.mimetype] || '.png'}`),
    });
  const upload = multer({
    storage,
    limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!extFor[file.mimetype]) return cb(new HttpError(400, 'Only PNG, JPG, GIF and WebP images are allowed.'));
      cb(null, true);
    },
  });
  // Any file type up to 250 MB for messages (100 MB on Cloudflare, which is its request limit).
  const maxFileBytes = files ? 100 * 1024 * 1024 : MAX_FILE_BYTES;
  const fileStorage =
    memoryUploads ||
    multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadsDir),
      filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${fileExtFor(file.originalname)}`),
    });
  const uploadFile = multer({ storage: fileStorage, limits: { fileSize: maxFileBytes, files: 1 } });
  // GIFs get strict checks, so they are kept in memory until they pass.
  const uploadGif = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });

  // ---------- Auth helpers ----------
  const getUserById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

  const requireAuth = (req, _res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return next(new HttpError(401, 'Please log in to continue.'));
    try {
      const payload = jwt.verify(token, jwtSecret);
      const user = getUserById(payload.sub);
      if (!user) return next(new HttpError(401, 'This account no longer exists.'));
      const ban = activeBan(user);
      if (ban) return next(bannedError(ban.reason, ban.until));
      req.user = user;
      next();
    } catch {
      next(new HttpError(401, 'Your session has expired. Please log in again.'));
    }
  };

  const signToken = (user) => jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: '30d' });

  // Phone push notifications (Web Push). The server sends them when a user has no open connection.
  const push = createPushService({ db, hub, quiet });
  hub.push = push;

  // ---------- Domain helpers ----------
  function requireServerMember(serverId, userId) {
    const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
    if (!server) throw new HttpError(404, 'Server not found.');
    const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, userId);
    if (!member) throw new HttpError(403, 'You are not a member of this server.');
    return server;
  }

  function requireOwner(serverId, userId) {
    const server = requireServerMember(serverId, userId);
    if (server.owner_id !== userId) throw new HttpError(403, 'Only the server owner can do that.');
    return server;
  }

  function requireChannel(channelId, userId) {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
    if (!channel) throw new HttpError(404, 'Channel not found.');
    const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(channel.server_id, userId);
    if (!member) throw new HttpError(403, 'You are not a member of this server.');
    return channel;
  }

  // Direct messages use positive ids; group chats use negative ids (-chatId).
  function requireDm(dmId, userId) {
    if (dmId < 0) {
      const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(-dmId);
      if (!chat) throw new HttpError(404, 'Conversation not found.');
      const member = db.prepare('SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, userId);
      if (!member) throw new HttpError(403, 'You cannot open this conversation.');
      return { ...chat, group: true, room: `dm:${-chat.id}` };
    }
    const dm = db.prepare('SELECT * FROM dms WHERE id = ?').get(dmId);
    if (!dm) throw new HttpError(404, 'Conversation not found.');
    if (dm.user1_id !== userId && dm.user2_id !== userId) throw new HttpError(403, 'You cannot open this conversation.');
    return { ...dm, group: false, room: `dm:${dm.id}` };
  }

  function requireMessage(messageId, userId) {
    const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
    if (!message) throw new HttpError(404, 'Message not found.');
    if (message.channel_id) {
      const channel = requireChannel(message.channel_id, userId);
      return { message, room: `channel:${channel.id}`, channel, dm: null };
    }
    if (message.group_chat_id) {
      const chat = requireDm(-message.group_chat_id, userId);
      return { message, room: chat.room, channel: null, dm: chat };
    }
    const dm = requireDm(message.dm_id, userId);
    return { message, room: dm.room, channel: null, dm };
  }

  const serializeFor = (row, viewerId) => serializeMessage(db, row, viewerId);

  const dmSummary = (dm, viewerId) => {
    const otherId = dm.user1_id === viewerId ? dm.user2_id : dm.user1_id;
    const other = publicUser(getUserById(otherId));
    const last = db.prepare('SELECT * FROM messages WHERE dm_id = ? ORDER BY id DESC LIMIT 1').get(dm.id);
    const muted = !!db.prepare('SELECT 1 FROM muted_conversations WHERE user_id = ? AND conversation_id = ?').get(viewerId, dm.id);
    return {
      id: dm.id,
      other,
      muted,
      createdAt: dm.created_at,
      lastMessage: last
        ? {
            content: last.content,
            attachmentUrl: last.attachment_url,
            userId: last.user_id,
            createdAt: last.created_at,
          }
        : null,
    };
  };

  const groupChatMemberIds = (chatId) =>
    db.prepare('SELECT user_id FROM group_chat_members WHERE chat_id = ?').all(chatId).map((r) => r.user_id);

  const groupChatSummary = (chat, viewerId = null) => {
    const muted = viewerId != null && !!db.prepare('SELECT 1 FROM muted_conversations WHERE user_id = ? AND conversation_id = ?').get(viewerId, -chat.id);
    const members = db
      .prepare('SELECT u.* FROM group_chat_members m JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? ORDER BY m.joined_at, u.id')
      .all(chat.id)
      .map(publicUser);
    const last = db.prepare('SELECT * FROM messages WHERE group_chat_id = ? ORDER BY id DESC LIMIT 1').get(chat.id);
    return {
      id: -chat.id,
      isGroup: true,
      muted,
      name: chat.name,
      iconColor: chat.icon_color || '#e5484d',
      iconValue: chat.icon_value || '',
      ownerId: chat.owner_id,
      members,
      createdAt: chat.created_at,
      lastMessage: last
        ? {
            content: last.content,
            attachmentUrl: last.attachment_url,
            userId: last.user_id,
            createdAt: last.created_at,
          }
        : null,
    };
  };

  function emitGroupChatChanged(chatId, userIds) {
    const room = `dm:${-chatId}`;
    for (const id of new Set(userIds)) {
      hub.joinUser(id, room);
      hub.toUser(id, 'dm:new', { dmId: -chatId });
    }
  }

  // Keep a connected user in every channel room of a server they belong to.
  function joinServerChannels(userId, serverId) {
    for (const row of db.prepare('SELECT id FROM channels WHERE server_id = ?').all(serverId)) {
      hub.joinUser(userId, `channel:${row.id}`);
    }
  }

  function randomInviteCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      let code = '';
      const bytes = crypto.randomBytes(10);
      for (let i = 0; i < 10; i += 1) code += alphabet[bytes[i] % alphabet.length];
      if (!db.prepare('SELECT 1 FROM servers WHERE invite_code = ?').get(code)) return code;
    }
    return crypto.randomBytes(8).toString('hex').toUpperCase();
  }

  // Accept a plain invite code, halune://invite/CODE, or a link that ends in the code.
  function parseInviteCode(raw) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return '';
    const match = value.match(/invite\/([A-Za-z0-9]+)/i) || value.match(/code[:\s]+([A-Za-z0-9]+)/i);
    return (match ? match[1] : value).toUpperCase();
  }

  function requirePermission(serverId, userId, permission) {
    const server = requireServerMember(serverId, userId);
    if (!hasPermission(db, server, userId, permission)) {
      throw new HttpError(403, 'You do not have permission to do that in this server.');
    }
    return server;
  }

  function findRoleByNameOrId(serverId, raw) {
    if (raw === undefined || raw === null) return null;
    const text = String(raw).trim();
    if (!text) return null;
    if (/^\d+$/.test(text)) {
      const byId = db.prepare('SELECT * FROM roles WHERE id = ? AND server_id = ?').get(Number(text), serverId);
      if (byId) return byId;
    }
    return db.prepare('SELECT * FROM roles WHERE server_id = ? AND lower(name) = lower(?) ORDER BY position ASC LIMIT 1').get(serverId, text.replace(/^@/, '')) || null;
  }

  function postBotMessage(channel, userId, content, botKey = 'frankbot') {
    const info = db
      .prepare('INSERT INTO messages (channel_id, user_id, content, attachment_url, bot_key, created_at) VALUES (?, ?, ?, NULL, ?, ?)')
      .run(channel.id, userId, content, botKey, nowIso());
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    const message = serializeFor(row, userId);
    hub.toRoom(`channel:${channel.id}`, 'message:new', message);
    return message;
  }

  function emitServerUpdate(serverId) {
    hub.toRoom(`server:${serverId}`, 'server:updated', { serverId });
  }

  function logAudit(serverId, actorId, action, detail = '') {
    db.prepare('INSERT INTO audit_logs (server_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(
      serverId,
      actorId,
      action,
      detail,
      nowIso(),
    );
  }

  const SLOWMODE_OPTIONS = [0, 5, 10, 30, 60, 300, 600, 3600];
  function parseTopic(value) {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'string') throw new HttpError(400, 'Topic must be text.');
    const topic = value.trim();
    if (topic.length > 200) throw new HttpError(400, 'Topic must be at most 200 characters.');
    if (topic && evaluateText(topic).violated) throw new HttpError(400, 'That topic breaks the Terms of Service. Pick another one.');
    return topic;
  }
  function parseSlowmode(value) {
    if (value === null || value === undefined || value === '' || value === 0 || value === '0') return 0;
    const n = Number(value);
    if (!SLOWMODE_OPTIONS.includes(n)) throw new HttpError(400, 'Pick a valid slow mode time.');
    return n;
  }

  function addFriendshipIfMutual(me, other) {
    // If the other person already sent me a pending request, accept it right away.
    const reverse = db
      .prepare("SELECT * FROM friendships WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'")
      .get(other.id, me.id);
    if (reverse) {
      db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(reverse.id);
      hub.friendsChanged([me.id, other.id]);
      return 'accepted';
    }
    const insert = db
      .prepare("INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)")
      .run(me.id, other.id, nowIso());
    hub.friendsChanged([me.id, other.id]);
    hub.toUser(other.id, 'friend:request', { from: publicUser(me), friendshipId: insert.lastInsertRowid });
    return 'pending';
  }

  // ---------- Health ----------
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: 'Halune', version: appVersion, time: nowIso(), realtime: hub?.realtimeMode || 'socket.io' });
  });

  // ---------- Auth ----------
  app.post(
    '/api/auth/register',
    wrap((req, res) => {
      const username = cleanText(req.body?.username, { min: 3, max: 20, name: 'Username' });
      if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Username must be 3-20 characters using letters, numbers, dots or underscores.');
      const badUsername = usernameViolation(username);
      if (badUsername) throw new HttpError(400, badUsername);
      const password = req.body?.password;
      if (typeof password !== 'string' || password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
      if (password.length > 100) throw new HttpError(400, 'Password must be at most 100 characters.');
      const displayName = cleanText(req.body?.displayName ?? username, { min: 1, max: 32, name: 'Display name' });
      if (evaluateText(displayName).violated) {
        throw new HttpError(400, 'That display name breaks the Terms of Service. Pick another one.');
      }
      if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
        throw new HttpError(409, 'That username is already taken.');
      }
      const hash = bcrypt.hashSync(password, 10);
      let info;
      try {
        info = db
          .prepare(
            `INSERT INTO users (username, display_name, password_hash, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .run(username, displayName, hash, nowIso());
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'That username is already taken.');
        throw err;
      }
      const user = getUserById(info.lastInsertRowid);
      res.status(201).json({ token: signToken(user), user: selfWithNameRoles(user) });
    }),
  );

  app.post(
    '/api/auth/login',
    wrap((req, res) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const user = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
      if (!user || !bcrypt.compareSync(password, user.password_hash)) {
        throw new HttpError(401, 'Incorrect username or password.');
      }
      const ban = activeBan(user);
      if (ban) throw bannedError(ban.reason, ban.until);
      res.json({ token: signToken(user), user: selfWithNameRoles(user) });
    }),
  );

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: selfWithNameRoles(req.user) });
  });

  app.post(
    '/api/auth/change-password',
    requireAuth,
    wrap((req, res) => {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!bcrypt.compareSync(currentPassword, req.user.password_hash)) {
        throw new HttpError(400, 'Your current password is not correct.');
      }
      if (newPassword.length < 6) throw new HttpError(400, 'New password must be at least 6 characters.');
      if (newPassword.length > 100) throw new HttpError(400, 'New password must be at most 100 characters.');
      if (newPassword === currentPassword) throw new HttpError(400, 'Pick a new password that is different from your current one.');
      const hash = bcrypt.hashSync(newPassword, 10);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
      const user = getUserById(req.user.id);
      res.json({ ok: true, token: signToken(user), user: selfWithNameRoles(user) });
    }),
  );

  // ---------- Holiday events (Christmas: December, Halloween: October) ----------
  const listHolidayUnlocks = (userId) =>
    db
      .prepare('SELECT holiday, year, unlocked_at FROM holiday_unlocks WHERE user_id = ? ORDER BY year DESC, holiday ASC')
      .all(userId)
      .map((r) => ({ holiday: r.holiday, year: r.year, unlockedAt: r.unlocked_at }));

  app.get(
    '/api/holidays',
    requireAuth,
    wrap((req, res) => {
      const today = resolveHolidayDate('');
      res.json({ unlocks: listHolidayUnlocks(req.user.id), season: holidaySeasonFor(today), today });
    }),
  );

  // Opening the app during a holiday month unlocks that year's background for good.
  app.post(
    '/api/holidays/claim',
    requireAuth,
    wrap((req, res) => {
      const today = resolveHolidayDate(req.body?.localDate);
      const season = holidaySeasonFor(today);
      let isNew = false;
      if (season) {
        const info = db
          .prepare('INSERT OR IGNORE INTO holiday_unlocks (user_id, holiday, year, unlocked_at) VALUES (?, ?, ?, ?)')
          .run(req.user.id, season.holiday, season.year, nowIso());
        isNew = info.changes > 0;
      }
      res.json({ unlocks: listHolidayUnlocks(req.user.id), season, today, claimed: season, isNew });
    }),
  );

  // ---------- Users / profile ----------
  app.get(
    '/api/users/:id',
    requireAuth,
    wrap((req, res) => {
      const user = getUserById(Number(req.params.id));
      if (!user) throw new HttpError(404, 'User not found.');
      const mutual = db
        .prepare(
          `SELECT s.id, s.name, s.icon_color, s.icon_value FROM servers s
           JOIN server_members a ON a.server_id = s.id AND a.user_id = ?
           JOIN server_members b ON b.server_id = s.id AND b.user_id = ?
           ORDER BY s.id ASC`,
        )
        .all(req.user.id, user.id)
        .map((s) => ({ id: s.id, name: s.name, iconColor: s.icon_color, iconValue: s.icon_value }));
      res.json({
        user: publicUser(user, serverTagForUser(db, user.id)),
        relationship: relationshipFor(db, req.user.id, user.id),
        mutualServers: mutual,
        // Only the app owner can ban accounts from the whole app.
        ...(isAppOwner(req.user)
          ? (() => {
              const ban = activeBan(user);
              return { banned: !!ban, banReason: ban?.reason || '', bannedUntil: ban?.until || null, isAppOwnerViewer: true };
            })()
          : {}),
      });
    }),
  );

  app.patch(
    '/api/users/me',
    requireAuth,
    wrap((req, res) => {
      const body = req.body || {};
      const sets = [];
      const values = [];
      const add = (col, val) => {
        sets.push(`${col} = ?`);
        values.push(val);
      };

      let nextDisplayName;
      let nextBio;
      let nextCustomStatus;
      if (body.username !== undefined) {
        const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
        if (!rawUsername) throw new HttpError(400, 'Username is required.');
        if (rawUsername !== req.user.username) {
          if (!USERNAME_RE.test(rawUsername)) throw new HttpError(400, 'Username must be 3-20 characters using letters, numbers, dots or underscores.');
          const badUsername = usernameViolation(rawUsername);
          if (badUsername) throw new HttpError(400, badUsername);
          if (req.user.username_changed_at) {
            const nextAllowed = new Date(req.user.username_changed_at).getTime() + USERNAME_CHANGE_DAYS * 24 * 60 * 60 * 1000;
            if (Date.now() < nextAllowed) {
              const daysLeft = Math.ceil((nextAllowed - Date.now()) / (24 * 60 * 60 * 1000));
              throw new HttpError(429, `You can change your username once every ${USERNAME_CHANGE_DAYS} days. Try again in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`, 'USERNAME_COOLDOWN');
            }
          }
          const taken = db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id != ?').get(rawUsername, req.user.id);
          if (taken) throw new HttpError(409, 'That username is already taken.');
          add('username', rawUsername);
          add('username_changed_at', nowIso());
        }
      }
      if (body.displayName !== undefined) {
        nextDisplayName = cleanText(body.displayName, { min: 1, max: 32, name: 'Display name' });
        add('display_name', nextDisplayName);
      }
      if (body.bio !== undefined) {
        if (typeof body.bio !== 'string') throw new HttpError(400, 'Bio must be text.');
        if (body.bio.length > 280) throw new HttpError(400, 'Bio must be at most 280 characters.');
        nextBio = body.bio.trim();
        add('bio', nextBio);
      }
      if (body.avatarType !== undefined) {
        if (!['color', 'emoji', 'image'].includes(body.avatarType)) throw new HttpError(400, 'Avatar type must be color, emoji or image.');
        const value = body.avatarValue;
        if (body.avatarType === 'color') add('avatar_value', cleanColor(value, 'Avatar color'));
        else if (body.avatarType === 'emoji') {
          if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > 8) throw new HttpError(400, 'Pick a short emoji for your avatar.');
          add('avatar_value', value.trim());
        } else {
          if (typeof value !== 'string' || !UPLOAD_RE.test(value)) throw new HttpError(400, 'Upload an image before using it as your avatar.');
          add('avatar_value', value);
        }
        add('avatar_type', body.avatarType);
      } else if (body.avatarValue !== undefined) {
        // Allow changing only the value of the current avatar type.
        const t = req.user.avatar_type;
        if (t === 'color') add('avatar_value', cleanColor(body.avatarValue, 'Avatar color'));
        else if (t === 'emoji') {
          if (typeof body.avatarValue !== 'string' || !body.avatarValue.trim() || Array.from(body.avatarValue.trim()).length > 8) throw new HttpError(400, 'Pick a short emoji for your avatar.');
          add('avatar_value', body.avatarValue.trim());
        } else {
          if (typeof body.avatarValue !== 'string' || !UPLOAD_RE.test(body.avatarValue)) throw new HttpError(400, 'Upload an image before using it as your avatar.');
          add('avatar_value', body.avatarValue);
        }
      }
      if (body.accentColor !== undefined) add('accent_color', cleanColor(body.accentColor, 'Accent color'));
      if (body.bannerColor !== undefined) add('banner_color', cleanColor(body.bannerColor, 'Banner color'));
      if (body.bannerColor2 !== undefined) {
        add('banner_color2', body.bannerColor2 === '' || body.bannerColor2 === null ? '' : cleanColor(body.bannerColor2, 'Second banner color'));
      }
      if (body.bannerStyle !== undefined) {
        if (!BANNER_STYLES.includes(body.bannerStyle)) throw new HttpError(400, 'Banner style must be solid, gradient, glow, clouds or stripes.');
        add('banner_style', body.bannerStyle);
      }
      if (body.bannerImage !== undefined) {
        if (body.bannerImage === '' || body.bannerImage === null) add('banner_image', '');
        else if (typeof body.bannerImage === 'string' && UPLOAD_RE.test(body.bannerImage)) add('banner_image', body.bannerImage);
        else throw new HttpError(400, 'Upload an image before using it as your banner.');
      }
      if (body.bgColor !== undefined) {
        add('bg_color', body.bgColor === '' || body.bgColor === null ? '' : cleanColor(body.bgColor, 'Background color'));
      }
      if (body.bgStyle !== undefined) {
        if (!BG_STYLES.includes(body.bgStyle)) throw new HttpError(400, 'Background style must be solid or gradient.');
        add('bg_style', body.bgStyle);
      }
      if (body.holidayBg !== undefined) {
        if (body.holidayBg === '' || body.holidayBg === null) {
          add('holiday_bg', '');
        } else {
          const m = typeof body.holidayBg === 'string' ? HOLIDAY_BG_RE.exec(body.holidayBg) : null;
          const year = m ? Number(m[2]) : 0;
          if (!m || year < HOLIDAY_FIRST_YEAR || year > 2100) throw new HttpError(400, 'That holiday background does not exist.');
          const unlocked = db
            .prepare('SELECT 1 FROM holiday_unlocks WHERE user_id = ? AND holiday = ? AND year = ?')
            .get(req.user.id, m[1], year);
          if (!unlocked) {
            throw new HttpError(403, 'You have not unlocked that background. Open Halune during its month to unlock it.');
          }
          add('holiday_bg', body.holidayBg);
        }
      }
      if (body.veilColor !== undefined) {
        add('veil_color', body.veilColor === '' || body.veilColor === null ? '' : cleanColor(body.veilColor, 'Colour veil'));
      }
      if (body.fontFamily !== undefined) {
        if (typeof body.fontFamily !== 'string') throw new HttpError(400, 'Font must be text.');
        if (body.fontFamily.length > 120) throw new HttpError(400, 'Font name is too long.');
        add('font_family', body.fontFamily.trim());
      }
      if (body.status !== undefined) {
        if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Status must be online, idle, dnd or offline.');
        add('status', body.status);
      }
      if (body.customStatus !== undefined) {
        if (typeof body.customStatus !== 'string') throw new HttpError(400, 'Custom status must be text.');
        if (body.customStatus.length > 80) throw new HttpError(400, 'Custom status must be at most 80 characters.');
        nextCustomStatus = body.customStatus.trim();
        add('custom_status', nextCustomStatus);
      }
      // The AI moderator also checks new names, bios and status lines.
      const moderated = moderateProfileText({
        db,
        hub,
        user: req.user,
        texts: [nextDisplayName, nextBio, nextCustomStatus],
      });
      if (moderated) throw tosError(moderated);
      if (body.theme !== undefined) {
        if (!THEMES.includes(body.theme)) throw new HttpError(400, 'Theme must be dark or light.');
        add('theme', body.theme);
      }
      if (body.compact !== undefined) add('compact', body.compact ? 1 : 0);
      if (body.sounds !== undefined) add('sounds', body.sounds ? 1 : 0);
      if (body.muteFriendNotifications !== undefined) add('mute_friend_notifications', body.muteFriendNotifications ? 1 : 0);

      if (!sets.length) throw new HttpError(400, 'Nothing to update.');
      values.push(req.user.id);
      try {
        db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'That username is already taken.');
        throw err;
      }
      const updated = getUserById(req.user.id);
      const self = selfWithNameRoles(updated);
      const pub = publicUser(updated, serverTagForUser(db, updated.id));
      hub.toAll('profile:updated', { user: pub });
      hub.toUser(updated.id, 'user:updated', { user: self });
      if (body.status !== undefined) hub.refreshPresence(updated.id);
      res.json({ user: self });
    }),
  );

  // ---------- Uploads ----------
  app.post(
    '/api/upload',
    requireAuth,
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new HttpError(400, 'Choose an image to upload.');
      const filename = req.file.filename || `${crypto.randomUUID()}${extFor[req.file.mimetype] || '.png'}`;
      if (files) await files.saveUpload(filename, req.file.buffer, req.file.mimetype || 'application/octet-stream');
      res.status(201).json({ url: `/uploads/${filename}`, size: req.file.size });
    }),
  );

  app.post(
    '/api/upload/file',
    requireAuth,
    uploadFile.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
      const rawName = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : req.file.originalname || 'file';
      const name = rawName.slice(0, 200);
      const filename = req.file.filename || `${crypto.randomUUID()}${fileExtFor(req.file.originalname)}`;
      if (files) await files.saveUpload(filename, req.file.buffer, req.file.mimetype || 'application/octet-stream');
      res.status(201).json({ url: `/uploads/${filename}`, size: req.file.size, name });
    }),
  );

  // GIF uploads follow strict GIF rules: real GIF file, at most 8 MB, at most 1024x1024 and 300 frames.
  app.post(
    '/api/upload/gif',
    requireAuth,
    uploadGif.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new HttpError(400, 'Choose a GIF to upload.');
      const buf = req.file.buffer;
      if (buf.length < 13) throw new HttpError(400, 'That file is not a real GIF.');
      const sig = buf.subarray(0, 6).toString('ascii');
      if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new HttpError(400, 'That file is not a real GIF.');
      const width = buf.readUInt16LE(6);
      const height = buf.readUInt16LE(8);
      if (width < 1 || height < 1 || width > 1024 || height > 1024) {
        throw new HttpError(400, 'GIFs can be at most 1024 x 1024 pixels.');
      }
      let frames = 0;
      for (let i = 0; i < buf.length - 2; i += 1) {
        if (buf[i] === 0x21 && buf[i + 1] === 0xf9 && buf[i + 2] === 0x04) frames += 1;
      }
      if (frames > 300) throw new HttpError(400, 'GIFs can have at most 300 frames.');
      const filename = `${crypto.randomUUID()}.gif`;
      if (files) await files.saveUpload(filename, buf, 'image/gif');
      else fs.writeFileSync(path.join(uploadsDir, filename), buf);
      res.status(201).json({ url: `/uploads/${filename}`, size: buf.length });
    }),
  );

  // ---------- Server groups (per user folders with a name and color) ----------
  function serverGroupsForUser(userId) {
    const groups = db
      .prepare('SELECT id, name, color, position FROM server_groups WHERE user_id = ? ORDER BY position ASC, id ASC')
      .all(userId);
    const list = groups.map((g) => ({ id: g.id, name: g.name, color: g.color, position: g.position, serverIds: [] }));
    const byId = new Map(list.map((g) => [g.id, g]));
    for (const item of db.prepare('SELECT server_id, group_id FROM server_group_members WHERE user_id = ?').all(userId)) {
      const g = byId.get(item.group_id);
      if (g) g.serverIds.push(item.server_id);
    }
    return list;
  }

  function serverGroupOfUser(userId, groupId) {
    return db.prepare('SELECT * FROM server_groups WHERE id = ? AND user_id = ?').get(groupId, userId);
  }

  // ---------- Servers ----------
  app.get(
    '/api/servers',
    requireAuth,
    wrap((req, res) => {
      const ids = db.prepare('SELECT server_id FROM server_members WHERE user_id = ? ORDER BY joined_at ASC').all(req.user.id);
      const groups = serverGroupsForUser(req.user.id);
      const groupByServer = new Map();
      for (const g of groups) for (const sid of g.serverIds) groupByServer.set(sid, g.id);
      const servers = ids
        .map((r) => getServerForUser(db, r.server_id, req.user.id))
        .filter(Boolean)
        .map((s) => ({ ...s, groupId: groupByServer.get(s.id) || null }));
      res.json({ servers, groups });
    }),
  );

  app.post(
    '/api/servers',
    requireAuth,
    wrap((req, res) => {
      const name = cleanText(req.body?.name, { min: 2, max: 48, name: 'Server name' });
      const iconColor = req.body?.iconColor === undefined ? COLORS.server : cleanColor(req.body.iconColor, 'Icon color');
      let iconValue = '';
      if (req.body?.iconValue) {
        if (typeof req.body.iconValue !== 'string' || !UPLOAD_RE.test(req.body.iconValue)) throw new HttpError(400, 'Invalid server icon image.');
        iconValue = req.body.iconValue;
      }
      const inviteCode = randomInviteCode();
      const now = nowIso();
      const create = db.transaction(() => {
        const info = db
          .prepare('INSERT INTO servers (name, owner_id, icon_color, icon_value, invite_code, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(name, req.user.id, iconColor, iconValue, inviteCode, now);
        const serverId = info.lastInsertRowid;
        db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)').run(serverId, req.user.id, now);
        const addChannel = db.prepare('INSERT INTO channels (server_id, name, type, category, position, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        addChannel.run(serverId, 'general', 'text', '', 0, now);
        addChannel.run(serverId, 'Lounge', 'voice', '', 1, now);
        return serverId;
      });
      const serverId = create();
      hub.joinUser(req.user.id, `server:${serverId}`);
      joinServerChannels(req.user.id, serverId);
      const full = getServerForUser(db, serverId, req.user.id);
      hub.toUser(req.user.id, 'server:joined', full);
      res.status(201).json(full);
    }),
  );

  app.post(
    '/api/servers/join',
    requireAuth,
    wrap((req, res) => {
      const code = parseInviteCode(req.body?.code);
      if (!code) throw new HttpError(400, 'Enter an invite code or link.');
      const server = db.prepare('SELECT * FROM servers WHERE invite_code = ?').get(code);
      if (!server) throw new HttpError(404, 'That invite code is not valid.');
      const serverBan = db.prepare('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?').get(server.id, req.user.id);
      if (serverBan) throw new HttpError(403, `You are banned from ${server.name}.`, 'SERVER_BANNED');
      const already = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(server.id, req.user.id);
      if (!already) {
        db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)').run(server.id, req.user.id, nowIso());
        // Frankbot's auto role: give new members this role when they join.
        if (server.autorole_id) {
          const role = db.prepare('SELECT id FROM roles WHERE id = ? AND server_id = ?').get(server.autorole_id, server.id);
          if (role) db.prepare('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)').run(server.id, req.user.id, role.id);
        }
        hub.joinUser(req.user.id, `server:${server.id}`);
        joinServerChannels(req.user.id, server.id);
        const fresh = getServerForUser(db, server.id, req.user.id);
        hub.toUser(req.user.id, 'server:joined', fresh);
        hub.toRoom(`server:${server.id}`, 'server:member:joined', { serverId: server.id, user: publicUser(req.user), server: fresh });
        // Welcome message in the system messages channel, if the server set one.
        if (server.welcome_channel_id) {
          const welcome = db
            .prepare("SELECT * FROM channels WHERE id = ? AND server_id = ? AND type = 'text'")
            .get(server.welcome_channel_id, server.id);
          if (welcome) postBotMessage(welcome, req.user.id, `${req.user.display_name} joined the server.`, '__system');
        }
        res.status(201).json(fresh);
        return;
      }
      res.json(getServerForUser(db, server.id, req.user.id));
    }),
  );

  app.get(
    '/api/servers/:id',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireServerMember(serverId, req.user.id);
      res.json(getServerForUser(db, serverId, req.user.id));
    }),
  );

  app.patch(
    '/api/servers/:id',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageServer');
      const body = req.body || {};
      const sets = [];
      const values = [];
      const changed = [];
      if (body.name !== undefined) {
        sets.push('name = ?');
        values.push(cleanText(body.name, { min: 2, max: 48, name: 'Server name' }));
        changed.push('name');
      }
      if (body.iconColor !== undefined) {
        sets.push('icon_color = ?');
        values.push(cleanColor(body.iconColor, 'Icon color'));
        changed.push('icon');
      }
      if (body.iconValue !== undefined) {
        if (body.iconValue === '' || body.iconValue === null) {
          sets.push('icon_value = ?');
          values.push('');
        } else if (typeof body.iconValue === 'string' && UPLOAD_RE.test(body.iconValue)) {
          sets.push('icon_value = ?');
          values.push(body.iconValue);
        } else throw new HttpError(400, 'Invalid server icon image.');
        changed.push('icon');
      }
      if (body.description !== undefined) {
        if (body.description !== null && typeof body.description !== 'string') throw new HttpError(400, 'Description must be text.');
        const description = String(body.description || '').trim();
        if (description.length > 300) throw new HttpError(400, 'Description must be at most 300 characters.');
        if (description && evaluateText(description).violated) throw new HttpError(400, 'That description breaks the Terms of Service. Pick another one.');
        sets.push('description = ?');
        values.push(description);
        changed.push('description');
      }
      if (body.welcomeChannelId !== undefined) {
        if (body.welcomeChannelId === null || body.welcomeChannelId === '' || body.welcomeChannelId === 0) {
          sets.push('welcome_channel_id = ?');
          values.push(null);
        } else {
          const welcome = db
            .prepare("SELECT id FROM channels WHERE id = ? AND server_id = ? AND type = 'text'")
            .get(Number(body.welcomeChannelId), serverId);
          if (!welcome) throw new HttpError(400, 'Pick a text channel in this server.');
          sets.push('welcome_channel_id = ?');
          values.push(welcome.id);
        }
        changed.push('welcome channel');
      }
      if (!sets.length) throw new HttpError(400, 'Nothing to update.');
      values.push(serverId);
      db.prepare(`UPDATE servers SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      logAudit(serverId, req.user.id, 'server.update', `Updated server settings: ${[...new Set(changed)].join(', ')}`);
      emitServerUpdate(serverId);
      res.json(getServerForUser(db, serverId, req.user.id));
    }),
  );

  app.post(
    '/api/servers/:id/invite/regenerate',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageInvites');
      db.prepare('UPDATE servers SET invite_code = ? WHERE id = ?').run(randomInviteCode(), serverId);
      logAudit(serverId, req.user.id, 'invite.regenerate', 'Created a new invite code');
      emitServerUpdate(serverId);
      res.json(getServerForUser(db, serverId, req.user.id));
    }),
  );

  // ---------- Roles and permissions ----------
  app.post(
    '/api/servers/:id/roles',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageRoles');
      const name = cleanText(req.body?.name, { min: 1, max: 32, name: 'Role name' });
      const color = req.body?.color === undefined ? '#5865f2' : cleanColor(req.body.color, 'Role color');
      let permissions = [];
      if (req.body?.permissions !== undefined) {
        if (!Array.isArray(req.body.permissions) || req.body.permissions.some((p) => !PERMISSION_KEYS.includes(p))) {
          throw new HttpError(400, 'Invalid permissions.');
        }
        permissions = [...new Set(req.body.permissions)];
      }
      const max = db.prepare('SELECT COALESCE(MAX(position), -1) AS m FROM roles WHERE server_id = ?').get(serverId).m;
      const info = db
        .prepare('INSERT INTO roles (server_id, name, color, permissions, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(serverId, name, color, JSON.stringify(permissions), max + 1, nowIso());
      logAudit(serverId, req.user.id, 'role.create', `Created role @${name}`);
      emitServerUpdate(serverId);
      res.status(201).json({ ok: true, roleId: info.lastInsertRowid, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.patch(
    '/api/servers/:id/roles/:roleId',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageRoles');
      const role = db.prepare('SELECT * FROM roles WHERE id = ? AND server_id = ?').get(Number(req.params.roleId), serverId);
      if (!role) throw new HttpError(404, 'Role not found.');
      const sets = [];
      const values = [];
      if (req.body?.name !== undefined) {
        sets.push('name = ?');
        values.push(cleanText(req.body.name, { min: 1, max: 32, name: 'Role name' }));
      }
      if (req.body?.color !== undefined) {
        sets.push('color = ?');
        values.push(cleanColor(req.body.color, 'Role color'));
      }
      if (req.body?.permissions !== undefined) {
        if (!Array.isArray(req.body.permissions) || req.body.permissions.some((p) => !PERMISSION_KEYS.includes(p))) {
          throw new HttpError(400, 'Invalid permissions.');
        }
        sets.push('permissions = ?');
        values.push(JSON.stringify([...new Set(req.body.permissions)]));
      }
      if (!sets.length) throw new HttpError(400, 'Nothing to update.');
      values.push(role.id);
      db.prepare(`UPDATE roles SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      logAudit(serverId, req.user.id, 'role.update', `Updated role @${req.body?.name !== undefined ? String(req.body.name).trim() : role.name}`);
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.delete(
    '/api/servers/:id/roles/:roleId',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageRoles');
      const role = db.prepare('SELECT * FROM roles WHERE id = ? AND server_id = ?').get(Number(req.params.roleId), serverId);
      if (!role) throw new HttpError(404, 'Role not found.');
      db.transaction(() => {
        db.prepare('DELETE FROM member_roles WHERE role_id = ?').run(role.id);
        db.prepare('DELETE FROM reaction_roles WHERE role_id = ?').run(role.id);
        db.prepare('UPDATE servers SET autorole_id = NULL WHERE id = ? AND autorole_id = ?').run(serverId, role.id);
        db.prepare('UPDATE server_members SET name_role_id = NULL WHERE server_id = ? AND name_role_id = ?').run(serverId, role.id);
        db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
      })();
      logAudit(serverId, req.user.id, 'role.delete', `Deleted role @${role.name}`);
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.put(
    '/api/servers/:id/members/:userId/roles',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageRoles');
      const targetId = Number(req.params.userId);
      const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, targetId);
      if (!member) throw new HttpError(404, 'That person is not in this server.');
      if (!Array.isArray(req.body?.roleIds)) throw new HttpError(400, 'roleIds must be a list of role ids.');
      const roleRows = db.prepare('SELECT id, name FROM roles WHERE server_id = ?').all(serverId);
      const valid = new Set(roleRows.map((r) => r.id));
      const roleIds = [...new Set(req.body.roleIds.map(Number))];
      if (roleIds.some((id) => !Number.isInteger(id) || !valid.has(id))) throw new HttpError(400, 'One of those roles is not in this server.');
      db.transaction(() => {
        db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?').run(serverId, targetId);
        const insert = db.prepare('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)');
        for (const id of roleIds) insert.run(serverId, targetId, id);
        // If the member lost the role they used for their name colour, clear that choice.
        db.prepare(
          `UPDATE server_members SET name_role_id = NULL
           WHERE server_id = ? AND user_id = ? AND name_role_id IS NOT NULL
             AND name_role_id NOT IN (SELECT role_id FROM member_roles WHERE server_id = ? AND user_id = ?)`,
        ).run(serverId, targetId, serverId, targetId);
      })();
      const targetUser = getUserById(targetId);
      const roleNames = roleIds.map((id) => roleRows.find((r) => r.id === id)?.name).filter(Boolean);
      logAudit(
        serverId,
        req.user.id,
        'member.roles',
        `Set roles for ${targetUser?.username || `user ${targetId}`}: ${roleNames.length ? roleNames.map((n) => `@${n}`).join(', ') : 'none'}`,
      );
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  // Pick a role you have in a server to set your name colour there only.
  app.put(
    '/api/servers/:id/name-role',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireServerMember(serverId, req.user.id);
      const raw = req.body?.roleId;
      if (raw === null || raw === undefined || raw === '' || raw === 0) {
        db.prepare('UPDATE server_members SET name_role_id = NULL WHERE server_id = ? AND user_id = ?').run(serverId, req.user.id);
      } else {
        const roleId = Number(raw);
        const owned = db
          .prepare('SELECT 1 FROM member_roles WHERE server_id = ? AND user_id = ? AND role_id = ?')
          .get(serverId, req.user.id, roleId);
        if (!owned) throw new HttpError(403, 'You can only pick a role you have in this server.');
        db.prepare('UPDATE server_members SET name_role_id = ? WHERE server_id = ? AND user_id = ?').run(roleId, serverId, req.user.id);
      }
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id), nameRoles: getNameRoles(db, req.user.id) });
    }),
  );

  // ---------- Server tag (like Discord server tags) ----------
  // A server with 100 or more members can make a tag. The owner picks the text,
  // colours, font, emojis and style. Any member can claim it to show it next
  // to their name. A member can show one server tag at a time.
  app.put(
    '/api/servers/:id/server-tag',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireOwner(serverId, req.user.id);
      const body = req.body || {};
      const memberCount = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(serverId).c;
      if (memberCount < TAG_MIN_MEMBERS) {
        throw new HttpError(400, `Server tags unlock when the server has ${TAG_MIN_MEMBERS} members. This server has ${memberCount}.`);
      }
      const current = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
      const enabled = body.enabled === undefined ? !!current.tag_enabled : !!body.enabled;
      let text = typeof body.text === 'string' ? body.text.trim() : current.tag_text || '';
      if (text) {
        if (/\s/.test(text)) throw new HttpError(400, 'Server tag text cannot have spaces.');
        if (Array.from(text).length > 4) throw new HttpError(400, 'Server tag text can have at most 4 characters.');
        if (evaluateText(text).violated) throw new HttpError(400, 'That server tag breaks the Terms of Service. Pick another one.');
      }
      if (enabled && !text) throw new HttpError(400, 'Type the server tag text first, for example HAL.');
      const cleanEmoji = (value, fallback, name) => {
        if (value === undefined) return fallback;
        if (value === null) return '';
        if (typeof value !== 'string') throw new HttpError(400, `${name} must be text.`);
        const trimmed = value.trim();
        if (trimmed.length > 32) throw new HttpError(400, `${name} can have at most 4 emojis.`);
        return trimmed;
      };
      const emojiStart = cleanEmoji(body.emojiStart, current.tag_emoji_start || '', 'Emoji before the tag');
      const emojiEnd = cleanEmoji(body.emojiEnd, current.tag_emoji_end || '', 'Emoji after the tag');
      const color = body.color === undefined ? current.tag_color : cleanColor(body.color, 'Tag colour');
      let color2 = current.tag_color2 || '';
      if (body.color2 !== undefined) color2 = body.color2 === '' || body.color2 === null ? '' : cleanColor(body.color2, 'Second tag colour');
      let font = current.tag_font || 'default';
      if (body.font !== undefined) {
        if (typeof body.font !== 'string' || !TAG_FONT_IDS.includes(body.font)) throw new HttpError(400, 'Pick a valid tag font.');
        font = body.font;
      }
      const flag = (value, fallback) => (value === undefined ? (fallback ? 1 : 0) : value ? 1 : 0);
      const bold = flag(body.bold, current.tag_bold);
      const italic = flag(body.italic, current.tag_italic);
      const upper = flag(body.upper === undefined ? current.tag_upper : body.upper, true);
      db.prepare(
        `UPDATE servers SET tag_enabled = ?, tag_text = ?, tag_emoji_start = ?, tag_emoji_end = ?, tag_color = ?, tag_color2 = ?, tag_font = ?, tag_bold = ?, tag_italic = ?, tag_upper = ? WHERE id = ?`,
      ).run(enabled ? 1 : 0, text, emojiStart, emojiEnd, color, color2, font, bold, italic, upper, serverId);
      logAudit(serverId, req.user.id, 'server.tag', enabled ? `Updated server tag ${text}` : 'Turned off the server tag');
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id), fonts: TAG_FONTS });
    }),
  );

  app.put(
    '/api/servers/:id/server-tag/claim',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      const server = requireServerMember(serverId, req.user.id);
      const claimed = req.body?.claimed !== false;
      if (claimed) {
        const memberCount = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(serverId).c;
        if (memberCount < TAG_MIN_MEMBERS || !server.tag_enabled || !server.tag_text) {
          throw new HttpError(400, 'This server does not have a server tag yet.');
        }
        db.prepare('UPDATE server_members SET tag_claimed = 1 WHERE server_id = ? AND user_id = ?').run(serverId, req.user.id);
        db.prepare('UPDATE users SET tag_server_id = ? WHERE id = ?').run(serverId, req.user.id);
      } else {
        db.prepare('UPDATE server_members SET tag_claimed = 0 WHERE server_id = ? AND user_id = ?').run(serverId, req.user.id);
        db.prepare('UPDATE users SET tag_server_id = NULL WHERE id = ? AND tag_server_id = ?').run(req.user.id, serverId);
      }
      const updated = getUserById(req.user.id);
      hub.toAll('profile:updated', { user: publicUser(updated, serverTagForUser(db, updated.id)) });
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id), serverTag: serverTagForUser(db, req.user.id) });
    }),
  );

  // Private nicknames: each member can set a nickname for any member. Only the
  // member who set it sees it, in the member list and on messages.
  app.patch(
    '/api/servers/:id/members/:userId/nickname',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireServerMember(serverId, req.user.id);
      const targetId = Number(req.params.userId);
      if (!Number.isInteger(targetId) || targetId <= 0) throw new HttpError(400, 'Pick a member first.');
      const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, targetId);
      if (!member) throw new HttpError(404, 'That person is not in this server.');
      if (req.body?.nickname !== undefined && typeof req.body.nickname !== 'string') throw new HttpError(400, 'Nickname must be text.');
      const nickname = String(req.body?.nickname ?? '').trim().slice(0, 32);
      if (nickname && evaluateText(nickname).violated) throw new HttpError(400, 'That nickname breaks the Terms of Service. Pick another one.');
      if (nickname) {
        db.prepare(
          `INSERT INTO member_nicknames (server_id, owner_id, target_id, nickname) VALUES (?, ?, ?, ?)
           ON CONFLICT(server_id, owner_id, target_id) DO UPDATE SET nickname = excluded.nickname`,
        ).run(serverId, req.user.id, targetId, nickname);
      } else {
        db.prepare('DELETE FROM member_nicknames WHERE server_id = ? AND owner_id = ? AND target_id = ?').run(serverId, req.user.id, targetId);
      }
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  // Audit log: recent server changes and moderation actions.
  app.get(
    '/api/servers/:id/audit-log',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'viewAuditLog');
      const rows = db
        .prepare(
          `SELECT a.*, u.username, u.display_name, u.avatar_type, u.avatar_value, u.accent_color, u.banner_color
           FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
           WHERE a.server_id = ? ORDER BY a.id DESC LIMIT 100`,
        )
        .all(serverId);
      const entries = rows.map((r) => ({
        id: r.id,
        action: r.action,
        detail: r.detail,
        createdAt: r.created_at,
        actor: r.username
          ? {
              id: r.actor_id,
              username: r.username,
              displayName: r.display_name,
              avatarType: r.avatar_type,
              avatarValue: r.avatar_value,
              accentColor: r.accent_color,
              bannerColor: r.banner_color,
            }
          : null,
      }));
      res.json({ entries });
    }),
  );

  // Pick how this server notifies you: all messages, only mentions, mentions and calls, or muted.
  const NOTIFICATION_MODES = ['all', 'mentions', 'mentions_calls', 'none'];
  app.put(
    '/api/servers/:id/notifications',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireServerMember(serverId, req.user.id);
      const mode = req.body?.mode;
      if (!NOTIFICATION_MODES.includes(mode)) throw new HttpError(400, 'Pick a valid notification option.');
      db.prepare('UPDATE server_members SET notification_mode = ? WHERE server_id = ? AND user_id = ?').run(mode, serverId, req.user.id);
      res.json({ ok: true, mode, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  // Mute or unmute one direct or group conversation for yourself only.
  app.put(
    '/api/conversations/:id/notifications',
    requireAuth,
    wrap((req, res) => {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId === 0) throw new HttpError(400, 'Conversation not found.');
      requireDm(conversationId, req.user.id);
      const muted = !!req.body?.muted;
      if (muted) {
        db.prepare('INSERT OR IGNORE INTO muted_conversations (user_id, conversation_id, created_at) VALUES (?, ?, ?)').run(
          req.user.id,
          conversationId,
          nowIso(),
        );
      } else {
        db.prepare('DELETE FROM muted_conversations WHERE user_id = ? AND conversation_id = ?').run(req.user.id, conversationId);
      }
      res.json({ ok: true, muted });
    }),
  );

  // ---------- Phone push notifications ----------
  app.get(
    '/api/push/public-key',
    requireAuth,
    wrap((req, res) => {
      res.json({ publicKey: push.publicKey });
    }),
  );

  app.post(
    '/api/push/subscribe',
    requireAuth,
    wrap((req, res) => {
      try {
        push.subscribe(req.user.id, req.body?.subscription);
      } catch (err) {
        throw new HttpError(err.status || 400, err.message || 'Could not save the phone notification.');
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/push/unsubscribe',
    requireAuth,
    wrap((req, res) => {
      push.unsubscribe(req.user.id, req.body?.endpoint);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/push/test',
    requireAuth,
    wrap(async (req, res) => {
      const sent = await push.sendTest(req.user.id);
      res.json({ ok: true, sent });
    }),
  );

  // ---------- Server groups: create, rename, colour, delete and assign servers ----------
  app.get(
    '/api/server-groups',
    requireAuth,
    wrap((req, res) => {
      res.json({ groups: serverGroupsForUser(req.user.id) });
    }),
  );

  app.post(
    '/api/server-groups',
    requireAuth,
    wrap((req, res) => {
      const name = cleanText(req.body?.name, { min: 1, max: 24, name: 'Group name' });
      const color = req.body?.color === undefined ? COLORS.accent : cleanColor(req.body.color, 'Group color');
      const count = db.prepare('SELECT COUNT(*) AS n FROM server_groups WHERE user_id = ?').get(req.user.id).n;
      if (count >= 20) throw new HttpError(400, 'You can make up to 20 server groups.');
      const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM server_groups WHERE user_id = ?').get(req.user.id).p;
      const info = db
        .prepare('INSERT INTO server_groups (user_id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(req.user.id, name, color, maxPos + 1, nowIso());
      const groups = serverGroupsForUser(req.user.id);
      res.status(201).json({ ok: true, group: groups.find((g) => g.id === info.lastInsertRowid), groups });
    }),
  );

  app.patch(
    '/api/server-groups/:id',
    requireAuth,
    wrap((req, res) => {
      const group = serverGroupOfUser(req.user.id, Number(req.params.id));
      if (!group) throw new HttpError(404, 'Server group not found.');
      if (req.body?.name !== undefined) {
        const name = cleanText(req.body.name, { min: 1, max: 24, name: 'Group name' });
        db.prepare('UPDATE server_groups SET name = ? WHERE id = ?').run(name, group.id);
      }
      if (req.body?.color !== undefined) {
        const color = cleanColor(req.body.color, 'Group color');
        db.prepare('UPDATE server_groups SET color = ? WHERE id = ?').run(color, group.id);
      }
      const groups = serverGroupsForUser(req.user.id);
      res.json({ ok: true, group: groups.find((g) => g.id === group.id), groups });
    }),
  );

  app.delete(
    '/api/server-groups/:id',
    requireAuth,
    wrap((req, res) => {
      const group = serverGroupOfUser(req.user.id, Number(req.params.id));
      if (!group) throw new HttpError(404, 'Server group not found.');
      db.prepare('DELETE FROM server_groups WHERE id = ?').run(group.id);
      res.json({ ok: true, groups: serverGroupsForUser(req.user.id) });
    }),
  );

  app.put(
    '/api/servers/:id/group',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireServerMember(serverId, req.user.id);
      const raw = req.body?.groupId;
      if (raw === null || raw === undefined || raw === '') {
        db.prepare('DELETE FROM server_group_members WHERE user_id = ? AND server_id = ?').run(req.user.id, serverId);
      } else {
        const group = serverGroupOfUser(req.user.id, Number(raw));
        if (!group) throw new HttpError(404, 'Server group not found.');
        db.prepare(
          `INSERT INTO server_group_members (user_id, server_id, group_id) VALUES (?, ?, ?)
           ON CONFLICT(user_id, server_id) DO UPDATE SET group_id = excluded.group_id`,
        ).run(req.user.id, serverId, group.id);
      }
      res.json({ ok: true, groups: serverGroupsForUser(req.user.id) });
    }),
  );

  // ---------- Server members: kick + ban (owner or Manage members permission) ----------
  function checkMemberTarget(server, actorId, targetId) {
    if (!Number.isInteger(targetId) || targetId <= 0) throw new HttpError(400, 'Pick a member first.');
    if (targetId === actorId) throw new HttpError(400, 'You cannot do that to yourself.');
    if (targetId === server.owner_id) throw new HttpError(403, 'You cannot kick or ban the server owner.');
    const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(server.id, targetId);
    if (!member) throw new HttpError(404, 'That person is not in this server.');
    if (server.owner_id !== actorId && hasPermission(db, server, targetId, 'manageMembers')) {
      throw new HttpError(403, 'Only the server owner can remove another moderator.');
    }
  }

  function removeMemberFromServer(server, targetId, reason) {
    db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
    db.prepare('UPDATE users SET tag_server_id = NULL WHERE id = ? AND tag_server_id = ?').run(targetId, server.id);
    for (const row of db.prepare('SELECT id FROM channels WHERE server_id = ?').all(server.id)) {
      hub.leaveUser(targetId, `channel:${row.id}`);
    }
    db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
    db.prepare('DELETE FROM member_nicknames WHERE server_id = ? AND (target_id = ? OR owner_id = ?)').run(server.id, targetId, targetId);
    // Take them out of any voice channel in this server.
    for (const [channelId, map] of [...hub.voiceChannels.entries()]) {
      if (!map.has(targetId)) continue;
      const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(channelId);
      if (!ch || ch.server_id !== server.id) continue;
      map.delete(targetId);
      hub.toUser(targetId, 'voice:kicked', { channelId });
      if (map.size === 0) {
        hub.voiceChannels.delete(channelId);
        hub.toRoom(`server:${server.id}`, 'voice:ring:stop', { channelId });
      }
      hub.toRoom(`server:${server.id}`, 'voice:state', { channelId, participants: [...map.values()] });
    }
    hub.leaveUser(targetId, `server:${server.id}`);
    hub.toUser(targetId, 'server:removed', { serverId: server.id, reason });
    emitServerUpdate(server.id);
  }

  app.delete(
    '/api/servers/:id/members/:userId',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      const server = requirePermission(serverId, req.user.id, 'manageMembers');
      const targetId = Number(req.params.userId);
      checkMemberTarget(server, req.user.id, targetId);
      const targetUser = getUserById(targetId);
      removeMemberFromServer(server, targetId, 'kicked');
      logAudit(serverId, req.user.id, 'member.kick', `Kicked ${targetUser?.username || `user ${targetId}`}`);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.post(
    '/api/servers/:id/bans',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      const server = requirePermission(serverId, req.user.id, 'manageMembers');
      const targetId = Number(req.body?.userId);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
      checkMemberTarget(server, req.user.id, targetId);
      db.prepare('INSERT OR REPLACE INTO server_bans (server_id, user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        serverId,
        targetId,
        reason,
        req.user.id,
        nowIso(),
      );
      const bannedUser = getUserById(targetId);
      removeMemberFromServer(server, targetId, 'banned');
      logAudit(
        serverId,
        req.user.id,
        'member.ban',
        `Banned ${bannedUser?.username || `user ${targetId}`}${reason ? `: ${reason}` : ''}`,
      );
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.delete(
    '/api/servers/:id/bans/:userId',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageMembers');
      db.prepare('DELETE FROM server_bans WHERE server_id = ? AND user_id = ?').run(serverId, Number(req.params.userId));
      const unbanned = getUserById(Number(req.params.userId));
      logAudit(serverId, req.user.id, 'member.unban', `Unbanned ${unbanned?.username || `user ${req.params.userId}`}`);
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  // ---------- Bots (App Directory) ----------
  app.post(
    '/api/servers/:id/bots',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageBots');
      const botKey = String(req.body?.botKey || '').toLowerCase();
      if (!BOTS[botKey]) throw new HttpError(400, 'That bot is not in the App Directory.');
      const existing = db.prepare('SELECT 1 FROM server_bots WHERE server_id = ? AND bot_key = ?').get(serverId, botKey);
      if (!existing) {
        db.prepare('INSERT INTO server_bots (server_id, bot_key, created_at) VALUES (?, ?, ?)').run(serverId, botKey, nowIso());
        logAudit(serverId, req.user.id, 'bot.add', `Added bot ${BOTS[botKey].name}`);
        emitServerUpdate(serverId);
        const channel = db.prepare("SELECT * FROM channels WHERE server_id = ? AND type = 'text' ORDER BY position ASC, id ASC LIMIT 1").get(serverId);
        if (channel && botKey === 'frankbot') {
          postBotMessage(channel, req.user.id, "Hi, I am Frankbot! I can help with roles. Type /help to see my commands.");
        }
      }
      res.status(201).json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.delete(
    '/api/servers/:id/bots/:botKey',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageBots');
      const botKey = String(req.params.botKey || '').toLowerCase();
      db.transaction(() => {
        db.prepare('DELETE FROM server_bots WHERE server_id = ? AND bot_key = ?').run(serverId, botKey);
        db.prepare('DELETE FROM reaction_roles WHERE server_id = ?').run(serverId);
        db.prepare('UPDATE servers SET autorole_id = NULL WHERE id = ?').run(serverId);
      })();
      logAudit(serverId, req.user.id, 'bot.remove', `Removed bot ${BOTS[botKey]?.name || botKey}`);
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.patch(
    '/api/servers/:id/bots/frankbot',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageBots');
      const bot = db.prepare("SELECT 1 FROM server_bots WHERE server_id = ? AND bot_key = 'frankbot'").get(serverId);
      if (!bot) throw new HttpError(400, 'Add Frankbot from the App Directory first.');
      let autoroleId = null;
      if (req.body?.autoroleId !== undefined && req.body.autoroleId !== null && req.body.autoroleId !== '') {
        const role = db.prepare('SELECT id FROM roles WHERE id = ? AND server_id = ?').get(Number(req.body.autoroleId), serverId);
        if (!role) throw new HttpError(400, 'That role is not in this server.');
        autoroleId = role.id;
      }
      db.prepare('UPDATE servers SET autorole_id = ? WHERE id = ?').run(autoroleId, serverId);
      logAudit(serverId, req.user.id, 'bot.autorole', autoroleId ? 'Turned on the Frankbot auto role' : 'Turned off the Frankbot auto role');
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  app.delete(
    '/api/servers/:id/reaction-roles/:bindingId',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageBots');
      db.prepare('DELETE FROM reaction_roles WHERE id = ? AND server_id = ?').run(Number(req.params.bindingId), serverId);
      emitServerUpdate(serverId);
      res.json({ ok: true, server: getServerForUser(db, serverId, req.user.id) });
    }),
  );

  // ---------- Frankbot slash commands ----------
  app.post(
    '/api/servers/:id/bot/command',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      const server = requireServerMember(serverId, req.user.id);
      const channel = db.prepare('SELECT * FROM channels WHERE id = ? AND server_id = ?').get(Number(req.body?.channelId), serverId);
      if (!channel || channel.type !== 'text') throw new HttpError(400, 'Bot commands only work in text channels.');
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      if (!content.startsWith('/')) throw new HttpError(400, 'That is not a bot command.');
      if (content.length > 2000) throw new HttpError(400, 'Command is too long.');
      const bot = db.prepare("SELECT 1 FROM server_bots WHERE server_id = ? AND bot_key = 'frankbot'").get(serverId);
      if (!bot) throw new HttpError(400, 'Frankbot is not in this server yet. Add Frankbot from the App Directory.');
      const parts = content.slice(1).split(/\s+/).filter(Boolean);
      const name = (parts.shift() || '').toLowerCase();
      const args = parts;
      const reply = (text) => {
        const message = postBotMessage(channel, req.user.id, text);
        res.status(201).json({ ok: true, message });
      };
      const needRolePerm = () => {
        if (!hasPermission(db, server, req.user.id, 'manageRoles')) throw new HttpError(403, 'You need the Manage roles permission to use that command.');
      };

      if (name === 'help') {
        reply(
          [
            '**Frankbot commands**',
            '/help — show this list',
            '/roles — list the roles in this server',
            '/autorole <role> — give a role to new members (use /autorole off to clear it)',
            '/reactionrole <#channel> <emoji> <role> — Frankbot posts a message to react to',
            '/reactionrole <#channel> <message id> <emoji> <role> — use a message that is already posted',
            '/reactionrole remove <message id> <emoji> — remove a reaction role',
          ].join('\n'),
        );
        return;
      }
      if (name === 'roles') {
        const roles = db.prepare('SELECT * FROM roles WHERE server_id = ? ORDER BY position ASC, id ASC').all(serverId);
        if (!roles.length) return reply('There are no roles yet. A manager can create roles in Server Settings → Roles.');
        reply(
          ['**Server roles**', ...roles.map((r) => `@${r.name} — ${parsePermissions(r.permissions).join(', ') || 'no special permissions'}`)].join('\n'),
        );
        return;
      }
      if (name === 'autorole') {
        needRolePerm();
        if (!args.length) {
          const current = server.autorole_id ? db.prepare('SELECT name FROM roles WHERE id = ? AND server_id = ?').get(server.autorole_id, serverId) : null;
          return reply(current ? `New members get the @${current.name} role when they join.` : 'Auto role is off. Use /autorole <role> to turn it on.');
        }
        if (['off', 'none', 'clear'].includes(args[0].toLowerCase())) {
          db.prepare('UPDATE servers SET autorole_id = NULL WHERE id = ?').run(serverId);
          emitServerUpdate(serverId);
          return reply('Auto role is now off.');
        }
        const role = findRoleByNameOrId(serverId, args.join(' '));
        if (!role) throw new HttpError(400, 'I could not find that role. Use /roles to list roles.');
        db.prepare('UPDATE servers SET autorole_id = ? WHERE id = ?').run(role.id, serverId);
        emitServerUpdate(serverId);
        return reply(`Done! New members will get the @${role.name} role when they join.`);
      }
      if (name === 'reactionrole') {
        needRolePerm();
        if (args[0] && args[0].toLowerCase() === 'remove') {
          const messageId = Number(args[1]);
          const emoji = args[2] || '';
          if (!Number.isInteger(messageId) || !emoji) throw new HttpError(400, 'Use /reactionrole remove <message id> <emoji>.');
          const info = db.prepare('DELETE FROM reaction_roles WHERE server_id = ? AND message_id = ? AND emoji = ?').run(serverId, messageId, emoji);
          emitServerUpdate(serverId);
          return reply(info.changes ? 'Reaction role removed.' : 'I could not find a reaction role for that message and emoji.');
        }
        let channelToken = args[0] || '';
        // New form: /reactionrole <#channel> <emoji> <role> — Frankbot posts its own message.
        // Old form: /reactionrole <#channel> <message id> <emoji> <role> — reuse a posted message.
        const usePostedMessage = /^\d+$/.test(args[1] || '') && args.length >= 4;
        const messageId = usePostedMessage ? Number(args[1]) : null;
        const emoji = usePostedMessage ? args[2] || '' : args[1] || '';
        const roleText = usePostedMessage ? args.slice(3).join(' ') : args.slice(2).join(' ');
        if (channelToken && /^<#\d+>$/.test(channelToken)) channelToken = channelToken.slice(2, -1);
        let targetChannel = null;
        if (/^\d+$/.test(channelToken)) targetChannel = db.prepare("SELECT * FROM channels WHERE id = ? AND server_id = ? AND type = 'text'").get(Number(channelToken), serverId);
        if (!targetChannel) targetChannel = db.prepare("SELECT * FROM channels WHERE server_id = ? AND type = 'text' AND lower(name) = lower(?)").get(serverId, channelToken.replace(/^#/, ''));
        if (!targetChannel) throw new HttpError(400, 'I could not find that channel. Example: /reactionrole #general 🔥 Member');
        if (!emoji || !roleText.trim()) {
          throw new HttpError(400, 'Use /reactionrole <#channel> <emoji> <role>. Example: /reactionrole #general 🔥 Member');
        }
        if (Array.from(emoji).length > 16) throw new HttpError(400, 'Pick a shorter emoji.');
        const role = findRoleByNameOrId(serverId, roleText);
        if (!role) throw new HttpError(400, 'I could not find that role. Use /roles to list roles.');
        if (usePostedMessage) {
          const targetMessage = db.prepare('SELECT id FROM messages WHERE id = ? AND channel_id = ?').get(messageId, targetChannel.id);
          if (!targetMessage) throw new HttpError(400, 'I could not find that message in that channel.');
          db.transaction(() => {
            db.prepare('DELETE FROM reaction_roles WHERE message_id = ? AND emoji = ?').run(messageId, emoji);
            db.prepare('INSERT INTO reaction_roles (server_id, channel_id, message_id, emoji, role_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(serverId, targetChannel.id, messageId, emoji, role.id, nowIso());
          })();
          emitServerUpdate(serverId);
          return reply(`Reaction role ready! React with ${emoji} on message ${messageId} in #${targetChannel.name} to get the @${role.name} role.`);
        }
        // Post a fresh message in the channel and attach the reaction role to it.
        const panelText = `**Reaction role**\nReact with ${emoji} on this message to get the @${role.name} role.`;
        const botMessage = postBotMessage(targetChannel, req.user.id, panelText);
        db.transaction(() => {
          db.prepare('DELETE FROM reaction_roles WHERE message_id = ? AND emoji = ?').run(botMessage.id, emoji);
          db.prepare('INSERT INTO reaction_roles (server_id, channel_id, message_id, emoji, role_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(serverId, targetChannel.id, botMessage.id, emoji, role.id, nowIso());
        })();
        emitServerUpdate(serverId);
        const sent = postBotMessage(channel, req.user.id, `Reaction role ready! I sent a message in #${targetChannel.name}. React with ${emoji} on that message to get the @${role.name} role.`);
        res.status(201).json({ ok: true, message: sent, panelMessage: botMessage });
        return;
      }
      reply('I do not know that command. Type /help to see what I can do.');
    }),
  );

  app.delete(
    '/api/servers/:id',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requireOwner(serverId, req.user.id);
      const members = db.prepare('SELECT user_id FROM server_members WHERE server_id = ?').all(serverId).map((m) => m.user_id);
      const channels = db.prepare('SELECT id FROM channels WHERE server_id = ? AND type = ?').all(serverId, 'voice');
      for (const c of channels) hub.clearVoiceChannel(c.id);
      hub.toRoom(`server:${serverId}`, 'server:deleted', { serverId });
      db.prepare('DELETE FROM servers WHERE id = ?').run(serverId);
      db.prepare('UPDATE users SET tag_server_id = NULL WHERE tag_server_id = ?').run(serverId);
      for (const memberId of members) {
        hub.leaveUser(memberId, `server:${serverId}`);
        hub.toUser(memberId, 'server:left', { serverId, deleted: true });
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/servers/:id/leave',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      const server = requireServerMember(serverId, req.user.id);
      if (server.owner_id === req.user.id) throw new HttpError(400, 'You own this server. Delete it instead of leaving.');
      db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(serverId, req.user.id);
      db.prepare('UPDATE users SET tag_server_id = NULL WHERE id = ? AND tag_server_id = ?').run(req.user.id, serverId);
      db.prepare('DELETE FROM member_nicknames WHERE server_id = ? AND owner_id = ?').run(serverId, req.user.id);
      hub.leaveUser(req.user.id, `server:${serverId}`);
      hub.toUser(req.user.id, 'server:left', { serverId });
      emitServerUpdate(serverId);
      res.json({ ok: true });
    }),
  );

  // ---------- Channels ----------
  app.post(
    '/api/servers/:id/channels',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageChannels');
      const name = cleanText(req.body?.name, { min: 1, max: 40, name: 'Channel name' });
      const type = req.body?.type === undefined ? 'text' : req.body.type;
      if (!['text', 'voice'].includes(type)) throw new HttpError(400, 'Channel type must be text or voice.');
      let category = '';
      if (req.body?.category !== undefined && req.body.category !== null) {
        if (typeof req.body.category !== 'string') throw new HttpError(400, 'Category must be text.');
        category = req.body.category.trim();
        if (category.length > 30) throw new HttpError(400, 'Category must be at most 30 characters.');
      }
      const topic = type === 'text' ? parseTopic(req.body?.topic) : '';
      const slowmodeSeconds = type === 'text' ? parseSlowmode(req.body?.slowmodeSeconds) : 0;
      const max = db.prepare('SELECT COALESCE(MAX(position), -1) AS m FROM channels WHERE server_id = ?').get(serverId).m;
      const info = db
        .prepare('INSERT INTO channels (server_id, name, type, category, topic, slowmode_seconds, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(serverId, name, type, category, topic, slowmodeSeconds, max + 1, nowIso());
      logAudit(serverId, req.user.id, 'channel.create', `Created channel #${name}`);
      for (const row of db.prepare('SELECT user_id FROM server_members WHERE server_id = ?').all(serverId)) {
        hub.joinUser(row.user_id, `channel:${info.lastInsertRowid}`);
      }
      emitServerUpdate(serverId);
      const c = db.prepare('SELECT * FROM channels WHERE id = ?').get(info.lastInsertRowid);
      res.status(201).json({
        id: c.id,
        serverId: c.server_id,
        name: c.name,
        type: c.type,
        category: c.category,
        topic: c.topic || '',
        slowmodeSeconds: c.slowmode_seconds || 0,
        position: c.position,
        createdAt: c.created_at,
      });
    }),
  );

  app.post(
    '/api/servers/:id/channels/reorder',
    requireAuth,
    wrap((req, res) => {
      const serverId = Number(req.params.id);
      requirePermission(serverId, req.user.id, 'manageChannels');
      const ids = req.body?.channelIds;
      if (!Array.isArray(ids) || ids.some((id) => !Number.isInteger(id))) throw new HttpError(400, 'channelIds must be a list of channel ids.');
      const existing = db.prepare('SELECT id FROM channels WHERE server_id = ?').all(serverId).map((c) => c.id);
      if (ids.length !== existing.length || !existing.every((id) => ids.includes(id))) {
        throw new HttpError(400, 'channelIds must contain every channel in this server exactly once.');
      }
      const update = db.prepare('UPDATE channels SET position = ? WHERE id = ? AND server_id = ?');
      db.transaction(() => ids.forEach((id, index) => update.run(index, id, serverId)))();
      emitServerUpdate(serverId);
      res.json({ ok: true });
    }),
  );

  app.patch(
    '/api/channels/:id',
    requireAuth,
    wrap((req, res) => {
      const channelId = Number(req.params.id);
      const channel = requireChannel(channelId, req.user.id);
      requirePermission(channel.server_id, req.user.id, 'manageChannels');
      const sets = [];
      const values = [];
      if (req.body?.name !== undefined) {
        sets.push('name = ?');
        values.push(cleanText(req.body.name, { min: 1, max: 40, name: 'Channel name' }));
      }
      if (req.body?.category !== undefined) {
        if (typeof req.body.category !== 'string') throw new HttpError(400, 'Category must be text.');
        const category = req.body.category.trim();
        if (category.length > 30) throw new HttpError(400, 'Category must be at most 30 characters.');
        sets.push('category = ?');
        values.push(category);
      }
      if (req.body?.topic !== undefined) {
        sets.push('topic = ?');
        values.push(parseTopic(req.body.topic));
      }
      if (req.body?.slowmodeSeconds !== undefined) {
        sets.push('slowmode_seconds = ?');
        values.push(parseSlowmode(req.body.slowmodeSeconds));
      }
      if (!sets.length) throw new HttpError(400, 'Nothing to update.');
      values.push(channelId);
      db.prepare(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      logAudit(channel.server_id, req.user.id, 'channel.update', `Updated channel #${req.body?.name !== undefined ? String(req.body.name).trim() : channel.name}`);
      emitServerUpdate(channel.server_id);
      const c = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
      res.json({
        id: c.id,
        serverId: c.server_id,
        name: c.name,
        type: c.type,
        category: c.category,
        topic: c.topic || '',
        slowmodeSeconds: c.slowmode_seconds || 0,
        position: c.position,
        createdAt: c.created_at,
      });
    }),
  );

  app.delete(
    '/api/channels/:id',
    requireAuth,
    wrap((req, res) => {
      const channelId = Number(req.params.id);
      const channel = requireChannel(channelId, req.user.id);
      requirePermission(channel.server_id, req.user.id, 'manageChannels');
      if (channel.type === 'voice') hub.clearVoiceChannel(channelId);
      db.prepare('UPDATE servers SET welcome_channel_id = NULL WHERE id = ? AND welcome_channel_id = ?').run(channel.server_id, channelId);
      db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
      logAudit(channel.server_id, req.user.id, 'channel.delete', `Deleted channel #${channel.name}`);
      emitServerUpdate(channel.server_id);
      res.json({ ok: true });
    }),
  );

  // ---------- Messages (shared by channels and DMs) ----------
  const kindColumn = (kind) => (kind === 'channel' ? 'channel_id' : kind === 'group' ? 'group_chat_id' : 'dm_id');

  function listMessages(target, room, kind, req, res) {
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 50;
    const before = Number(req.query.before);
    const col = kindColumn(kind);
    const rows = Number.isFinite(before) && before > 0
      ? db.prepare(`SELECT * FROM messages WHERE ${col} = ? AND id < ? ORDER BY id DESC LIMIT ?`).all(target.id, before, limit + 1)
      : db.prepare(`SELECT * FROM messages WHERE ${col} = ? ORDER BY id DESC LIMIT ?`).all(target.id, limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    res.json({ messages: serializeMessages(db, page, req.user.id), hasMore });
  }

  function postMessage(target, room, kind, req, res) {
    const col = kindColumn(kind);
    const rawContent = req.body?.content;
    if (rawContent !== undefined && rawContent !== null && typeof rawContent !== 'string') throw new HttpError(400, 'Message must be text.');
    const content = (rawContent || '').trim();
    if (content.length > 2000) throw new HttpError(400, 'Messages must be at most 2000 characters.');
    let attachmentUrl = null;
    let attachmentName = '';
    let attachmentSize = 0;
    if (req.body?.attachmentUrl !== undefined && req.body.attachmentUrl !== null && req.body.attachmentUrl !== '') {
      if (typeof req.body.attachmentUrl !== 'string' || !UPLOAD_RE.test(req.body.attachmentUrl)) throw new HttpError(400, 'Invalid attachment.');
      attachmentUrl = req.body.attachmentUrl;
      if (typeof req.body?.attachmentName === 'string') attachmentName = req.body.attachmentName.trim().slice(0, 200);
      const sizeNum = Number(req.body?.attachmentSize);
      if (Number.isFinite(sizeNum) && sizeNum > 0) attachmentSize = Math.min(Math.trunc(sizeNum), MAX_FILE_BYTES);
    }
    if (!content && !attachmentUrl) throw new HttpError(400, 'Write a message or attach a file.');
    // Slow mode: limit how often one member can post in a text channel.
    if (kind === 'channel' && target.slowmode_seconds > 0) {
      const last = db
        .prepare('SELECT created_at FROM messages WHERE channel_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1')
        .get(target.id, req.user.id);
      if (last) {
        const waitMs = target.slowmode_seconds * 1000 - (Date.now() - new Date(last.created_at).getTime());
        if (waitMs > 0) {
          throw new HttpError(429, `Slow mode is on. Wait ${Math.ceil(waitMs / 1000)} seconds before sending another message.`);
        }
      }
    }
    if (attachmentUrl && /\.gif$/i.test(attachmentUrl)) {
      if (req.body?.gifConfirmed !== true) {
        throw new HttpError(400, 'Confirm that the GIF follows the GIF rules before sending.');
      }
      if (attachmentSize > MAX_IMAGE_BYTES) throw new HttpError(400, 'GIFs must be at most 8 MB.');
      const gifName = attachmentName || 'gif';
      if (evaluateText(gifName).score > 0) {
        throw new HttpError(400, 'That GIF file name breaks the Halune rules. Rename the file and try again.');
      }
    }
    let replyTo = null;
    if (req.body?.replyTo !== undefined && req.body.replyTo !== null) {
      const rid = Number(req.body.replyTo);
      if (Number.isInteger(rid)) {
        const rt = db.prepare(`SELECT id FROM messages WHERE id = ? AND ${col} = ?`).get(rid, target.id);
        if (rt) replyTo = rt.id;
      }
    }
    const info = db
      .prepare(`INSERT INTO messages (${col}, user_id, content, attachment_url, attachment_name, attachment_size, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(target.id, req.user.id, content, attachmentUrl, attachmentName, attachmentSize, replyTo, nowIso());
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    const message = serializeFor(row, req.user.id);
    hub.toRoom(room, 'message:new', message);
    push.notifyNewMessage({ kind, targetId: target.id, message });
    res.status(201).json(message);
  }

  app.get(
    '/api/channels/:id/messages',
    requireAuth,
    wrap((req, res) => {
      const channel = requireChannel(Number(req.params.id), req.user.id);
      listMessages(channel, `channel:${channel.id}`, 'channel', req, res);
    }),
  );

  app.post(
    '/api/channels/:id/messages',
    requireAuth,
    wrap((req, res) => {
      const channel = requireChannel(Number(req.params.id), req.user.id);
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const blocked = moderateMessage({ content });
      if (blocked) throw tosError(blocked);
      postMessage(channel, `channel:${channel.id}`, 'channel', req, res);
    }),
  );

  app.patch(
    '/api/messages/:id',
    requireAuth,
    wrap((req, res) => {
      const { message, room } = requireMessage(Number(req.params.id), req.user.id);
      if (message.bot_key) throw new HttpError(403, 'Bot messages cannot be edited.');
      if (message.user_id !== req.user.id) throw new HttpError(403, 'You can only edit your own messages.');
      const content = cleanText(req.body?.content, { min: 1, max: 2000, name: 'Message' });
      const blocked = moderateMessage({ content });
      if (blocked) throw tosError(blocked);
      db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(content, nowIso(), message.id);
      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(message.id);
      const updated = serializeFor(row, req.user.id);
      hub.toRoom(room, 'message:update', updated);
      res.json(updated);
    }),
  );

  app.delete(
    '/api/messages/:id',
    requireAuth,
    wrap((req, res) => {
      const { message, room, channel } = requireMessage(Number(req.params.id), req.user.id);
      let allowed = !message.bot_key && message.user_id === req.user.id;
      if (!allowed && channel) {
        const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(channel.server_id);
        allowed = !!server && hasPermission(db, server, req.user.id, 'manageMessages');
      }
      if (!allowed) throw new HttpError(403, 'You can only delete your own messages.');
      db.prepare('DELETE FROM messages WHERE id = ?').run(message.id);
      if (channel && message.user_id !== req.user.id) {
        const author = getUserById(message.user_id);
        logAudit(
          channel.server_id,
          req.user.id,
          'message.delete',
          `Deleted a message from ${author?.username || 'a member'} in #${channel.name}`,
        );
      }
      hub.toRoom(room, 'message:delete', {
        id: message.id,
        channelId: message.channel_id,
        dmId: message.dm_id ?? (message.group_chat_id ? -message.group_chat_id : null),
      });
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/messages/:id/reactions',
    requireAuth,
    wrap((req, res) => {
      const { message, room } = requireMessage(Number(req.params.id), req.user.id);
      const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
      if (!emoji || Array.from(emoji).length > 16) throw new HttpError(400, 'Pick a valid emoji.');
      const existing = db.prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(message.id, req.user.id, emoji);
      if (existing) {
        db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(message.id, req.user.id, emoji);
      } else {
        db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(message.id, req.user.id, emoji, nowIso());
      }
      // Frankbot reaction roles: adding the reaction gives the role, removing it takes the role away.
      if (message.channel_id) {
        const channel = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(message.channel_id);
        if (channel) {
          const binding = db.prepare('SELECT * FROM reaction_roles WHERE message_id = ? AND emoji = ?').get(message.id, emoji);
          if (binding) {
            const member = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(channel.server_id, req.user.id);
            const role = db.prepare('SELECT id FROM roles WHERE id = ? AND server_id = ?').get(binding.role_id, channel.server_id);
            if (member && role) {
              if (existing) db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ? AND role_id = ?').run(channel.server_id, req.user.id, role.id);
              else db.prepare('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)').run(channel.server_id, req.user.id, role.id);
              emitServerUpdate(channel.server_id);
            }
          }
        }
      }
      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(message.id);
      const updated = serializeFor(row, req.user.id);
      hub.toRoom(room, 'message:update', updated);
      res.json(updated);
    }),
  );

  // ---------- Direct messages ----------
  app.post(
    '/api/dms',
    requireAuth,
    wrap((req, res) => {
      const otherId = Number(req.body?.userId);
      const other = getUserById(otherId);
      if (!other) throw new HttpError(404, 'User not found.');
      if (other.id === req.user.id) throw new HttpError(400, 'You cannot start a direct message with yourself.');
      const friendship = friendshipBetween(db, req.user.id, other.id);
      if (!friendship || friendship.status !== 'accepted') throw new HttpError(403, 'Become friends first to start a direct message.');
      const [a, b] = req.user.id < other.id ? [req.user.id, other.id] : [other.id, req.user.id];
      let dm = db.prepare('SELECT * FROM dms WHERE user1_id = ? AND user2_id = ?').get(a, b);
      if (!dm) {
        const info = db.prepare('INSERT INTO dms (user1_id, user2_id, created_at) VALUES (?, ?, ?)').run(a, b, nowIso());
        dm = db.prepare('SELECT * FROM dms WHERE id = ?').get(info.lastInsertRowid);
      }
      hub.joinUser(req.user.id, `dm:${dm.id}`);
      hub.joinUser(other.id, `dm:${dm.id}`);
      hub.toUser(req.user.id, 'dm:new', { dmId: dm.id });
      hub.toUser(other.id, 'dm:new', { dmId: dm.id });
      res.status(201).json(dmSummary(dm, req.user.id));
    }),
  );

  app.get(
    '/api/dms',
    requireAuth,
    wrap((req, res) => {
      const rows = db.prepare('SELECT * FROM dms WHERE user1_id = ? OR user2_id = ?').all(req.user.id, req.user.id);
      const direct = rows.map((dm) => dmSummary(dm, req.user.id));
      const groupChats = db
        .prepare('SELECT gc.* FROM group_chats gc JOIN group_chat_members m ON m.chat_id = gc.id WHERE m.user_id = ?')
        .all(req.user.id)
        .map(groupChatSummary);
      const dms = [...direct, ...groupChats];
      dms.sort((x, y) => {
        const tx = x.lastMessage?.createdAt || x.createdAt;
        const ty = y.lastMessage?.createdAt || y.createdAt;
        return ty.localeCompare(tx);
      });
      res.json({ dms });
    }),
  );

  app.get(
    '/api/dms/:id/messages',
    requireAuth,
    wrap((req, res) => {
      const dm = requireDm(Number(req.params.id), req.user.id);
      listMessages(dm, dm.room, dm.group ? 'group' : 'dm', req, res);
    }),
  );

  app.post(
    '/api/dms/:id/messages',
    requireAuth,
    wrap((req, res) => {
      const dm = requireDm(Number(req.params.id), req.user.id);
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const blocked = moderateMessage({ content });
      if (blocked) throw tosError(blocked);
      postMessage(dm, dm.room, dm.group ? 'group' : 'dm', req, res);
    }),
  );

  // ---------- Group chats (made with friends, no server needed) ----------
  const GROUP_NAME_MAX = 40;
  const GROUP_MEMBER_MAX = 20;

  function requireGroupChat(rawId, userId) {
    const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(Number(rawId));
    if (!chat) throw new HttpError(404, 'Group chat not found.');
    const member = db.prepare('SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, userId);
    if (!member) throw new HttpError(403, 'You are not in this group chat.');
    return chat;
  }

  function requireFriend(userId, targetId) {
    const target = getUserById(targetId);
    if (!target) throw new HttpError(404, 'User not found.');
    if (target.id === userId) throw new HttpError(400, 'You cannot add yourself.');
    const friendship = friendshipBetween(db, userId, target.id);
    if (!friendship || friendship.status !== 'accepted') throw new HttpError(403, 'You can only add friends to a group chat.');
    return target;
  }

  app.post(
    '/api/group-chats',
    requireAuth,
    wrap((req, res) => {
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const name = rawName || 'Group chat';
      if (name.length > GROUP_NAME_MAX) throw new HttpError(400, `Group chat names must be at most ${GROUP_NAME_MAX} characters.`);
      const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
      const ids = [...new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0 && n !== req.user.id))];
      if (ids.length === 0) throw new HttpError(400, 'Choose at least one friend for the group chat.');
      if (ids.length + 1 > GROUP_MEMBER_MAX) throw new HttpError(400, `A group chat can have at most ${GROUP_MEMBER_MAX} members.`);
      for (const id of ids) requireFriend(req.user.id, id);
      const created = nowIso();
      const info = db.prepare('INSERT INTO group_chats (name, owner_id, created_at) VALUES (?, ?, ?)').run(name, req.user.id, created);
      const chatId = Number(info.lastInsertRowid);
      const addMember = db.prepare('INSERT OR IGNORE INTO group_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
      addMember.run(chatId, req.user.id, created);
      for (const id of ids) addMember.run(chatId, id, created);
      const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(chatId);
      emitGroupChatChanged(chatId, groupChatMemberIds(chatId));
      res.status(201).json(groupChatSummary(chat, req.user.id));
    }),
  );

  app.patch(
    '/api/group-chats/:id',
    requireAuth,
    wrap((req, res) => {
      const chat = requireGroupChat(req.params.id, req.user.id);
      if (chat.owner_id !== req.user.id) throw new HttpError(403, 'Only the group chat owner can change its name or logo.');
      const sets = [];
      const values = [];
      if (req.body?.name !== undefined) {
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        if (!name) throw new HttpError(400, 'Give the group chat a name.');
        if (name.length > GROUP_NAME_MAX) throw new HttpError(400, `Group chat names must be at most ${GROUP_NAME_MAX} characters.`);
        sets.push('name = ?');
        values.push(name);
      }
      if (req.body?.iconColor !== undefined) {
        sets.push('icon_color = ?');
        values.push(cleanColor(req.body.iconColor, 'Logo color'));
      }
      if (req.body?.iconValue !== undefined) {
        const raw = req.body.iconValue;
        if (raw === '' || raw === null) {
          sets.push('icon_value = ?');
          values.push('');
        } else if (typeof raw === 'string' && UPLOAD_RE.test(raw)) {
          sets.push('icon_value = ?');
          values.push(raw);
        } else {
          throw new HttpError(400, 'Upload an image before using it as the group logo.');
        }
      }
      if (!sets.length) throw new HttpError(400, 'Nothing to update.');
      values.push(chat.id);
      db.prepare(`UPDATE group_chats SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      const updated = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(chat.id);
      emitGroupChatChanged(chat.id, groupChatMemberIds(chat.id));
      res.json(groupChatSummary(updated, req.user.id));
    }),
  );

  app.post(
    '/api/group-chats/:id/members',
    requireAuth,
    wrap((req, res) => {
      const chat = requireGroupChat(req.params.id, req.user.id);
      const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [req.body?.userId];
      const ids = [...new Set(userIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0 && n !== req.user.id))];
      if (ids.length === 0) throw new HttpError(400, 'Choose a friend to add.');
      const addMember = db.prepare('INSERT OR IGNORE INTO group_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
      const now = nowIso();
      let added = 0;
      for (const id of ids) {
        requireFriend(req.user.id, id);
        const already = db.prepare('SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, id);
        if (already) continue;
        addMember.run(chat.id, id, now);
        added += 1;
      }
      if (added > 0) emitGroupChatChanged(chat.id, groupChatMemberIds(chat.id));
      else emitGroupChatChanged(chat.id, [req.user.id]);
      res.json(groupChatSummary(chat, req.user.id));
    }),
  );

  app.delete(
    '/api/group-chats/:id/members/:userId',
    requireAuth,
    wrap((req, res) => {
      const chat = requireGroupChat(req.params.id, req.user.id);
      const targetId = Number(req.params.userId);
      const self = targetId === req.user.id;
      if (!self && chat.owner_id !== req.user.id) throw new HttpError(403, 'Only the group chat owner can remove other members.');
      const target = db.prepare('SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, targetId);
      if (!target) throw new HttpError(404, 'That person is not in this group chat.');
      const remaining = groupChatMemberIds(chat.id).filter((id) => id !== targetId);
      db.prepare('DELETE FROM group_chat_members WHERE chat_id = ? AND user_id = ?').run(chat.id, targetId);
      if (remaining.length === 0) {
        db.prepare('DELETE FROM messages WHERE group_chat_id = ?').run(chat.id);
        db.prepare('DELETE FROM group_chats WHERE id = ?').run(chat.id);
        hub.leaveUser(targetId, `dm:${-chat.id}`);
        hub.toUser(targetId, 'dm:new', { dmId: -chat.id });
        res.json({ ok: true, deleted: true });
        return;
      }
      // If the owner leaves, the longest-standing remaining member becomes the owner.
      if (chat.owner_id === targetId) {
        db.prepare('UPDATE group_chats SET owner_id = ? WHERE id = ?').run(remaining[0], chat.id);
      }
      hub.leaveUser(targetId, `dm:${-chat.id}`);
      hub.toUser(targetId, 'dm:new', { dmId: -chat.id });
      const updated = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(chat.id);
      emitGroupChatChanged(chat.id, remaining);
      res.json({ ok: true, group: groupChatSummary(updated, req.user.id) });
    }),
  );

  // ---------- Friends ----------
  app.get(
    '/api/friends',
    requireAuth,
    wrap((req, res) => {
      const me = req.user.id;
      const rows = db.prepare('SELECT * FROM friendships WHERE requester_id = ? OR addressee_id = ? ORDER BY created_at DESC').all(me, me);
      const friends = [];
      const incoming = [];
      const outgoing = [];
      for (const f of rows) {
        const otherId = f.requester_id === me ? f.addressee_id : f.requester_id;
        const other = getUserById(otherId);
        if (!other) continue;
        if (f.status === 'accepted') friends.push({ friendshipId: f.id, user: publicUser(other, serverTagForUser(db, other.id)), since: f.created_at });
        else if (f.addressee_id === me) incoming.push({ friendshipId: f.id, user: publicUser(other, serverTagForUser(db, other.id)), createdAt: f.created_at });
        else outgoing.push({ friendshipId: f.id, user: publicUser(other, serverTagForUser(db, other.id)), createdAt: f.created_at });
      }
      res.json({ friends, incoming, outgoing });
    }),
  );

  app.post(
    '/api/friends/requests',
    requireAuth,
    wrap((req, res) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      if (!username) throw new HttpError(400, 'Enter a username.');
      const other = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
      if (!other) throw new HttpError(404, 'No user found with that username.');
      if (other.id === req.user.id) throw new HttpError(400, 'You cannot add yourself.');
      const existing = friendshipBetween(db, req.user.id, other.id);
      if (existing?.status === 'accepted') throw new HttpError(409, 'You are already friends.');
      if (existing) {
        if (existing.requester_id === req.user.id) throw new HttpError(409, 'You already sent a friend request.');
        const status = addFriendshipIfMutual(req.user, other);
        res.json({ ok: true, status });
        return;
      }
      const status = addFriendshipIfMutual(req.user, other);
      res.status(201).json({ ok: true, status });
    }),
  );

  app.post(
    '/api/friends/requests/:id/accept',
    requireAuth,
    wrap((req, res) => {
      const f = db.prepare('SELECT * FROM friendships WHERE id = ?').get(Number(req.params.id));
      if (!f) throw new HttpError(404, 'Friend request not found.');
      if (f.addressee_id !== req.user.id || f.status !== 'pending') throw new HttpError(403, 'You cannot accept this request.');
      db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(f.id);
      hub.friendsChanged([f.requester_id, f.addressee_id]);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/friends/requests/:id/decline',
    requireAuth,
    wrap((req, res) => {
      const f = db.prepare('SELECT * FROM friendships WHERE id = ?').get(Number(req.params.id));
      if (!f) throw new HttpError(404, 'Friend request not found.');
      if (f.addressee_id !== req.user.id || f.status !== 'pending') throw new HttpError(403, 'You cannot decline this request.');
      db.prepare('DELETE FROM friendships WHERE id = ?').run(f.id);
      hub.friendsChanged([f.requester_id, f.addressee_id]);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/friends/:userId',
    requireAuth,
    wrap((req, res) => {
      const otherId = Number(req.params.userId);
      const f = friendshipBetween(db, req.user.id, otherId);
      if (!f) throw new HttpError(404, 'Friendship not found.');
      db.prepare('DELETE FROM friendships WHERE id = ?').run(f.id);
      hub.friendsChanged([req.user.id, otherId]);
      res.json({ ok: true });
    }),
  );

  // ---------- Reports + AI review ----------
  app.post(
    '/api/reports',
    requireAuth,
    wrap((req, res) => {
      const targetId = Number(req.body?.userId);
      const target = getUserById(targetId);
      if (!target) throw new HttpError(404, 'User not found.');
      if (target.id === req.user.id) throw new HttpError(400, 'You cannot report yourself.');
      const category = typeof req.body?.category === 'string' ? req.body.category : '';
      if (!REPORT_CATEGORY_IDS.includes(category)) throw new HttpError(400, 'Pick a report reason.');
      let details = '';
      if (req.body?.details !== undefined && req.body.details !== null) {
        if (typeof req.body.details !== 'string') throw new HttpError(400, 'Details must be text.');
        details = req.body.details.trim();
        if (details.length > 500) throw new HttpError(400, 'Details must be at most 500 characters.');
      }
      const recent = db
        .prepare("SELECT id FROM reports WHERE reporter_id = ? AND target_id = ? AND status = 'open' AND created_at > ?")
        .get(req.user.id, target.id, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      if (recent) throw new HttpError(409, 'You already reported this account. Your report is still open.');
      const now = nowIso();
      const info = db
        .prepare("INSERT INTO reports (reporter_id, target_id, category, details, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)")
        .run(req.user.id, target.id, category, details, now);
      const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(info.lastInsertRowid);
      // The automatic filter checks the account for the app owner. Only the app owner can ban accounts.
      const review = reviewReportedAccount({ db, target, report });
      const resolution = review.flagged
        ? `The automatic filter flagged this account: ${review.reason}. Waiting for the app owner.`
        : 'Queued for review by the app owner.';
      db.prepare('UPDATE reports SET resolution = ? WHERE id = ?').run(resolution, report.id);
      res.status(201).json({
        ok: true,
        reportId: report.id,
        action: 'queued',
        message: review.flagged
          ? 'Report sent. The filter flagged this account for the app owner.'
          : 'Report sent. The app owner will review this account.',
      });
    }),
  );

  // ---------- App owner: ban or unban accounts from the whole app ----------
  const requireAppOwner = (req, _res, next) => {
    if (!isAppOwner(req.user)) return next(new HttpError(403, 'Only the Halune app owner can ban accounts from the app.'));
    next();
  };

  app.get(
    '/api/app/users',
    requireAuth,
    requireAppOwner,
    wrap((req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const rows = q
        ? db
            .prepare(
              `SELECT * FROM users WHERE username LIKE ? ESCAPE '\\' COLLATE NOCASE OR display_name LIKE ? ESCAPE '\\' COLLATE NOCASE
               ORDER BY (username = ? COLLATE NOCASE) DESC, username COLLATE NOCASE ASC LIMIT 25`,
            )
            .all(`%${q.replace(/[\\%_]/g, '\\$&')}%`, `%${q.replace(/[\\%_]/g, '\\$&')}%`, q)
        : db
            .prepare('SELECT * FROM users ORDER BY (banned = 1) DESC, username COLLATE NOCASE ASC LIMIT 60')
            .all();
      res.json({
        users: rows.map((u) => {
          const ban = activeBan(u);
          return {
            id: u.id,
            username: u.username,
            displayName: u.display_name,
            avatarType: u.avatar_type,
            avatarValue: u.avatar_value,
            accentColor: u.accent_color,
            bannerColor: u.banner_color,
            createdAt: u.created_at,
            banned: !!ban,
            banReason: ban?.reason || '',
            bannedUntil: ban?.until || null,
            isAppOwner: isAppOwner(u),
          };
        }),
      });
    }),
  );

  app.post(
    '/api/app/bans',
    requireAuth,
    requireAppOwner,
    wrap((req, res) => {
      const target = getUserById(Number(req.body?.userId));
      if (!target) throw new HttpError(404, 'User not found.');
      if (target.id === req.user.id) throw new HttpError(400, 'You cannot ban yourself.');
      if (isAppOwner(target)) throw new HttpError(403, 'The app owner cannot be banned.');
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
      if (!reason) throw new HttpError(400, 'A ban reason is required.');
      let bannedUntil = null;
      const hours = req.body?.durationHours;
      if (hours !== undefined && hours !== null && hours !== '' && Number(hours) !== 0) {
        const h = Number(hours);
        if (!Number.isFinite(h) || h <= 0 || h > 24 * 365 * 10) {
          throw new HttpError(400, 'Ban duration must be between 1 hour and 10 years.');
        }
        bannedUntil = new Date(Date.now() + h * 60 * 60 * 1000).toISOString();
      }
      banUser(db, hub, target, reason, 'owner', bannedUntil);
      res.json({ ok: true, banned: true, bannedUntil });
    }),
  );

  app.delete(
    '/api/app/bans/:userId',
    requireAuth,
    requireAppOwner,
    wrap((req, res) => {
      const target = getUserById(Number(req.params.userId));
      if (!target) throw new HttpError(404, 'User not found.');
      db.prepare("UPDATE users SET banned = 0, ban_reason = '', banned_at = NULL, banned_until = NULL WHERE id = ?").run(target.id);
      hub.toUser(target.id, 'user:unbanned', {});
      res.json({ ok: true, banned: false });
    }),
  );

  // ---------- API 404 ----------
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'API route not found.')));

  // ---------- Download page (this server hosts the API; the desktop app is the client) ----------
  const logoDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
  app.get('/logo.png', (_req, res) => {
    const month = new Date().getMonth() + 1;
    const seasonal = month === 12 ? 'logo-christmas.png' : month === 10 ? 'logo-halloween.png' : '';
    const seasonalPath = seasonal ? path.join(logoDir, seasonal) : '';
    const logoPath = seasonalPath && fs.existsSync(seasonalPath) ? seasonalPath : path.join(logoDir, 'logo.png');
    if (!fs.existsSync(logoPath)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=3600');
    res.type('png').send(fs.readFileSync(logoPath));
  });
  app.get('/', (_req, res) => {
    const month = new Date().getMonth() + 1;
    const season = month === 12 ? 'christmas' : month === 10 ? 'halloween' : '';
    const logoUrl = season ? `/logo.png?s=${season}` : '/logo.png';
    const version = appVersion && appVersion !== '0.0.0' ? appVersion : '';
    const installerName = version ? `Halune-Setup-${version}.exe` : 'Halune-Setup.exe';
    const installerUrl = `https://github.com/tjwchesss/halune-updates/releases/latest/download/${installerName}`;
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#0b0c10" />
  <title>Halune - Download</title>
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="${logoUrl}" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Halune" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <style>
    :root { --red: #e5484d; --red2: #ff6b6b; --bg: #0b0c10; --card: rgba(255,255,255,.04); --text: #f2f3f5; --muted: #9aa0aa; }
    * { box-sizing: border-box; }
    html, body { min-height: 100%; }
    body { margin: 0; font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; background: var(--bg); color: var(--text); overflow-x: hidden; }
    body::before { content: ""; position: fixed; inset: 0; pointer-events: none; background:
      radial-gradient(620px 440px at 50% -5%, rgba(229,72,77,.35), transparent 70%),
      radial-gradient(520px 420px at 85% 105%, rgba(229,72,77,.14), transparent 70%),
      radial-gradient(520px 420px at 10% 95%, rgba(88,101,242,.10), transparent 70%); }
    .wrap { position: relative; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 48px 20px; text-align: center; }
    .logo { width: 148px; height: 148px; border-radius: 50%; display: block; box-shadow: 0 0 0 1px rgba(255,255,255,.08), 0 18px 50px rgba(0,0,0,.55), 0 0 90px rgba(229,72,77,.35); animation: float 6s ease-in-out infinite; }
    .logo.seasonal { width: 180px; height: 180px; border-radius: 50%; box-shadow: none; }
    @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
    h1 { margin: 26px 0 10px; font-size: clamp(40px, 7vw, 64px); letter-spacing: -.03em; font-weight: 800; }
    h1 span { color: var(--red2); }
    .tag { margin: 0; max-width: 520px; font-size: 18px; line-height: 1.55; color: var(--muted); }
    .btn { display: inline-flex; align-items: center; gap: 12px; margin-top: 34px; padding: 16px 34px; font-size: 18px; font-weight: 700; color: #fff; text-decoration: none; border-radius: 14px; background: linear-gradient(180deg, #f2555a, #d93f44); box-shadow: 0 10px 30px rgba(229,72,77,.35), inset 0 1px 0 rgba(255,255,255,.25); transition: transform .15s ease, box-shadow .15s ease, filter .15s ease; }
    .btn:hover { transform: translateY(-2px); filter: brightness(1.06); box-shadow: 0 14px 36px rgba(229,72,77,.45), inset 0 1px 0 rgba(255,255,255,.25); }
    .btn:active { transform: translateY(0); }
    .btn svg { width: 22px; height: 22px; flex: none; }
    .btn.alt { margin-top: 14px; background: linear-gradient(180deg, #2b2e36, #1c1e24); box-shadow: 0 10px 30px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.12); }
    .btn.alt:hover { box-shadow: 0 14px 36px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.12); }
    .meta { margin-top: 14px; font-size: 13px; color: #7b818c; }
    .meta + .meta { margin-top: 6px; }
    .features { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; width: 100%; max-width: 760px; margin-top: 54px; }
    .feature { background: var(--card); border: 1px solid rgba(255,255,255,.07); border-radius: 16px; padding: 20px 18px; text-align: left; }
    .feature h2 { margin: 0 0 6px; font-size: 15px; font-weight: 700; }
    .feature p { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--muted); }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--red); margin-right: 8px; box-shadow: 0 0 10px var(--red); }
    footer { margin-top: 44px; font-size: 12.5px; color: #6b7280; }
    @media (max-width: 640px) { .features { grid-template-columns: 1fr; max-width: 420px; } .logo { width: 120px; height: 120px; } .logo.seasonal { width: 150px; height: 150px; } }
  </style>
</head>
<body>
  <main class="wrap">
    <img class="logo${season ? ' seasonal' : ''}" src="${logoUrl}" alt="Halune logo" width="${season ? 180 : 148}" height="${season ? 180 : 148}" />
    <h1>Hal<span>une</span></h1>
    <p class="tag">Cozy real-time chat with servers, channels, DMs and voice calls. Invite your friends with a link and start talking.</p>
    <a class="btn" href="${installerUrl}">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.5 4.7 10.6 3.6v7.9H2.5V4.7Zm9.2-1.3L21.5 2v9.5h-9.8V3.4ZM2.5 12.6h8.1v7.9l-8.1-1.1v-6.8Zm9.2 0h9.8V22l-9.8-1.4v-8Z"/></svg>
      Download for Windows
    </a>
    <a class="btn alt" href="/app">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 1.5h10A2.5 2.5 0 0 1 19.5 4v16a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 20V4A2.5 2.5 0 0 1 7 1.5Zm0 2A.5.5 0 0 0 6.5 4v14h11V4a.5.5 0 0 0-.5-.5H7Zm4 15.5h2v1h-2v-1Z"/></svg>
      Download for mobile
    </a>
    <div class="meta">${version ? `Version ${version} &middot; ` : ''}Windows 10 &amp; 11 &middot; Android &amp; iPhone &middot; Free</div>
    <div class="meta">On a phone? Open the app in Safari, then choose &ldquo;Add to Home screen&rdquo;.</div>
    <section class="features">
      <div class="feature"><h2><span class="dot"></span>Servers &amp; DMs</h2><p>Make your own space. Chat in channels or talk one to one.</p></div>
      <div class="feature"><h2><span class="dot"></span>Voice calls</h2><p>Jump into a call with friends straight from a chat.</p></div>
      <div class="feature"><h2><span class="dot"></span>Invite links</h2><p>Send one link and your friend joins your server.</p></div>
    </section>
    <footer>Halune &middot; Built for Windows and mobile</footer>
  </main>
</body>
</html>`);
  });

  // ---------- Static web client (assets only) ----------
  const dist = clientDist || path.resolve(process.cwd(), 'client', 'dist');
  const clientIndex = path.join(dist, 'index.html');
  if (fs.existsSync(clientIndex)) {
    app.use(
      express.static(dist, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          // Phone app files: correct type for the manifest and no long cache for the service worker.
          if (filePath.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json');
          if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith('/sw.js')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
  }
  // The desktop app and browser chat load /app. The root path stays the download page.
  app.get(['/app', '/app/'], (_req, res, next) => {
    if (!fs.existsSync(clientIndex)) return next(new HttpError(404, 'App page not found.'));
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(fs.readFileSync(clientIndex, 'utf8'));
  });

  // ---------- Errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    if (err instanceof multer.MulterError) {
      const isGifRoute = req.path === '/api/upload/gif';
      const isImageRoute = isGifRoute || req.path === '/api/upload';
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? isGifRoute ? 'GIF is too large. The limit is 8 MB.' : isImageRoute ? 'Image is too large. The limit is 8 MB.' : `File is too large. The limit is ${files ? 100 : 250} MB.`
        : isGifRoute ? 'GIF upload failed.' : isImageRoute ? 'Image upload failed.' : 'File upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
    if (err?.status === 404) return res.status(404).json({ error: 'File not found.' });
    if (!quiet) console.error('[halune] Unhandled error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
