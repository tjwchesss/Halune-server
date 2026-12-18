export const COLORS = {
  accent: '#ef4444',
  avatar: '#e5484d',
  banner: '#3b1b1f',
  server: '#e5484d',
};

import { BOTS, PERMISSION_KEYS, getMemberPermissions, isAppOwner, parsePermissions } from './roles.js';

export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const UPLOAD_RE = /^\/uploads\/[A-Za-z0-9._-]+$/;

function botAuthor(key) {
  const bot = BOTS[key];
  if (!bot) return null;
  return {
    id: -1,
    username: bot.key,
    displayName: bot.name,
    bio: bot.description,
    avatarType: 'bot',
    avatarValue: bot.key,
    accentColor: '#2563eb',
    bannerColor: '#1e3a8a',
    status: 'online',
    customStatus: '',
    bot: true,
    createdAt: null,
  };
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    bio: u.bio,
    avatarType: u.avatar_type,
    avatarValue: u.avatar_value,
    accentColor: u.accent_color,
    bannerColor: u.banner_color,
    bannerColor2: u.banner_color2 || '',
    bannerStyle: u.banner_style || 'gradient',
    bannerImage: u.banner_image || '',
    status: u.status,
    customStatus: u.custom_status,
    createdAt: u.created_at,
  };
}

export function selfUser(u) {
  if (!u) return null;
  const changedAt = u.username_changed_at || null;
  const nextChangeAt = changedAt
    ? new Date(new Date(changedAt).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
    : null;
  return {
    ...publicUser(u),
    usernameChangedAt: changedAt,
    usernameNextChangeAt: nextChangeAt,
    isAppOwner: isAppOwner(u),
    bgColor: u.bg_color || '',
    bgStyle: u.bg_style || 'solid',
    veilColor: u.veil_color || '',
    fontFamily: u.font_family || '',
    theme: u.theme,
    compact: !!u.compact,
    sounds: !!u.sounds,
  };
}

export function serializeMessage(db, row, viewerId, userCache = new Map()) {
  const getUser = (id) => {
    if (!userCache.has(id)) userCache.set(id, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    return userCache.get(id);
  };
  const author = (row.bot_key && botAuthor(row.bot_key)) || publicUser(getUser(row.user_id));
  const reactionsMap = new Map();
  for (const r of db.prepare('SELECT user_id, emoji FROM reactions WHERE message_id = ? ORDER BY created_at, emoji').all(row.id)) {
    if (!reactionsMap.has(r.emoji)) reactionsMap.set(r.emoji, { emoji: r.emoji, count: 0, userIds: [], me: false });
    const item = reactionsMap.get(r.emoji);
    item.count += 1;
    item.userIds.push(r.user_id);
    if (r.user_id === viewerId) item.me = true;
  }
  let replyTo = null;
  if (row.reply_to) {
    const rt = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.reply_to);
    if (rt) {
      const ru = getUser(rt.user_id);
      const bot = rt.bot_key ? botAuthor(rt.bot_key) : null;
      replyTo = {
        id: rt.id,
        content: rt.content,
        attachmentUrl: rt.attachment_url,
        attachmentName: rt.attachment_name || '',
        author: bot
          ? { id: -1, displayName: bot.displayName, avatarType: 'bot', avatarValue: bot.avatarValue }
          : ru
            ? { id: ru.id, displayName: ru.display_name, avatarType: ru.avatar_type, avatarValue: ru.avatar_value }
            : { id: 0, displayName: 'Deleted user', avatarType: 'color', avatarValue: '#555' },
      };
    }
  }
  return {
    id: row.id,
    channelId: row.channel_id,
    dmId: row.dm_id,
    content: row.content,
    attachmentUrl: row.attachment_url,
    attachmentName: row.attachment_name || '',
    attachmentSize: row.attachment_size || 0,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    author,
    bot: !!row.bot_key,
    reactions: [...reactionsMap.values()],
    replyTo,
  };
}

export function serializeMessages(db, rows, viewerId) {
  const cache = new Map();
  return rows.map((r) => serializeMessage(db, r, viewerId, cache));
}

export function getServerForUser(db, serverId, userId) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return null;
  const channels = db
    .prepare('SELECT * FROM channels WHERE server_id = ? ORDER BY position ASC, id ASC')
    .all(serverId)
    .map((c) => ({
      id: c.id,
      serverId: c.server_id,
      name: c.name,
      type: c.type,
      category: c.category,
      position: c.position,
      createdAt: c.created_at,
    }));
  const roles = db
    .prepare('SELECT * FROM roles WHERE server_id = ? ORDER BY position ASC, id ASC')
    .all(serverId)
    .map((r) => ({
      id: r.id,
      serverId: r.server_id,
      name: r.name,
      color: r.color,
      permissions: parsePermissions(r.permissions),
      position: r.position,
      createdAt: r.created_at,
    }));
  const rolesByUser = new Map();
  for (const row of db
    .prepare('SELECT mr.user_id, mr.role_id FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE r.server_id = ?')
    .all(serverId)) {
    if (!rolesByUser.has(row.user_id)) rolesByUser.set(row.user_id, []);
    rolesByUser.get(row.user_id).push(row.role_id);
  }
  const members = db
    .prepare(
      `SELECT u.*, sm.joined_at AS joined_at FROM server_members sm
       JOIN users u ON u.id = sm.user_id
       WHERE sm.server_id = ?
       ORDER BY (u.id = ?) DESC, sm.joined_at ASC`,
    )
    .all(serverId, server.owner_id)
    .map((u) => ({
      ...publicUser(u),
      role: u.id === server.owner_id ? 'owner' : 'member',
      joinedAt: u.joined_at,
      roleIds: rolesByUser.get(u.id) || [],
    }));
  const bots = db
    .prepare('SELECT bot_key, created_at FROM server_bots WHERE server_id = ? ORDER BY created_at ASC')
    .all(serverId)
    .map((b) => ({ key: b.bot_key, addedAt: b.created_at }));
  const reactionRoles = db
    .prepare('SELECT id, channel_id, message_id, emoji, role_id FROM reaction_roles WHERE server_id = ? ORDER BY id ASC')
    .all(serverId)
    .map((r) => ({
      id: r.id,
      channelId: r.channel_id,
      messageId: r.message_id,
      emoji: r.emoji,
      roleId: r.role_id,
    }));
  const myPermissions = server.owner_id === userId ? [...PERMISSION_KEYS] : getMemberPermissions(db, server, userId);
  const canManageMembers = server.owner_id === userId || myPermissions.includes('manageMembers');
  const bans = canManageMembers
    ? db
        .prepare(
          `SELECT sb.user_id, sb.reason, sb.created_at, sb.banned_by, u.username, u.display_name,
                  u.avatar_type, u.avatar_value, u.accent_color, u.banner_color
           FROM server_bans sb JOIN users u ON u.id = sb.user_id
           WHERE sb.server_id = ? ORDER BY sb.created_at DESC`,
        )
        .all(serverId)
        .map((b) => ({
          userId: b.user_id,
          username: b.username,
          displayName: b.display_name,
          avatarType: b.avatar_type,
          avatarValue: b.avatar_value,
          accentColor: b.accent_color,
          bannerColor: b.banner_color,
          reason: b.reason || '',
          bannedBy: b.banned_by,
          createdAt: b.created_at,
        }))
    : [];
  return {
    id: server.id,
    name: server.name,
    ownerId: server.owner_id,
    iconColor: server.icon_color,
    iconValue: server.icon_value,
    inviteCode: server.invite_code,
    createdAt: server.created_at,
    isOwner: server.owner_id === userId,
    channels,
    members,
    memberCount: members.length,
    roles,
    myPermissions,
    bans,
    bots,
    autoroleId: server.autorole_id || null,
    reactionRoles,
  };
}

export function friendshipBetween(db, a, b) {
  return db
    .prepare(
      `SELECT * FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    )
    .get(a, b, b, a);
}

export function relationshipFor(db, viewerId, otherId) {
  if (viewerId === otherId) return { type: 'self' };
  const f = friendshipBetween(db, viewerId, otherId);
  if (!f) return { type: 'none' };
  if (f.status === 'accepted') return { type: 'friends', friendshipId: f.id };
  if (f.requester_id === viewerId) return { type: 'outgoing', friendshipId: f.id };
  return { type: 'incoming', friendshipId: f.id };
}
