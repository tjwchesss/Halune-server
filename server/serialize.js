export const COLORS = {
  accent: '#ef4444',
  avatar: '#e5484d',
  banner: '#3b1b1f',
  server: '#e5484d',
};

import { BOTS, PERMISSION_KEYS, getMemberPermissions, isAppOwner, parsePermissions } from './roles.js';

export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const UPLOAD_RE = /^\/uploads\/[A-Za-z0-9._-]+$/;

// Server tags (like Discord server tags): a server with 100 or more members can
// make a tag that its members can show next to their name.
export const TAG_MIN_MEMBERS = 100;
export const TAG_FONTS = [
  { id: 'default', label: 'Default', stack: '' },
  { id: 'segoe', label: 'Segoe UI', stack: '"Segoe UI", system-ui, sans-serif' },
  { id: 'arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
  { id: 'verdana', label: 'Verdana', stack: 'Verdana, Geneva, sans-serif' },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
  { id: 'times', label: 'Times New Roman', stack: '"Times New Roman", Times, serif' },
  { id: 'trebuchet', label: 'Trebuchet MS', stack: '"Trebuchet MS", Helvetica, sans-serif' },
  { id: 'courier', label: 'Courier New', stack: '"Courier New", Courier, monospace' },
  { id: 'comic', label: 'Comic Sans MS', stack: '"Comic Sans MS", "Comic Neue", cursive' },
  { id: 'impact', label: 'Impact', stack: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif' },
  { id: 'cursive', label: 'Cursive', stack: '"Brush Script MT", "Segoe Script", cursive' },
  { id: 'mono', label: 'Monospace', stack: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
];
export const TAG_FONT_IDS = TAG_FONTS.map((f) => f.id);

function tagFromRow(row) {
  return {
    serverId: row.tag_server_id,
    text: row.tag_text,
    emojiStart: row.tag_emoji_start || '',
    emojiEnd: row.tag_emoji_end || '',
    color: row.tag_color || '#5865f2',
    color2: row.tag_color2 || '',
    font: TAG_FONT_IDS.includes(row.tag_font) ? row.tag_font : 'default',
    bold: !!row.tag_bold,
    italic: !!row.tag_italic,
    upper: !!row.tag_upper,
  };
}

/** The claimed server tag a user shows next to their name, or null. */
export function serverTagForUser(db, userId) {
  if (!userId) return null;
  const row = db
    .prepare(
      `SELECT s.id AS tag_server_id, s.tag_text, s.tag_emoji_start, s.tag_emoji_end, s.tag_color,
              s.tag_color2, s.tag_font, s.tag_bold, s.tag_italic, s.tag_upper
       FROM users u
       JOIN servers s ON s.id = u.tag_server_id
       JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = u.id AND sm.tag_claimed = 1
       WHERE u.id = ? AND s.tag_enabled = 1 AND s.tag_text != ''
         AND (SELECT COUNT(*) FROM server_members c WHERE c.server_id = s.id) >= ?`,
    )
    .get(userId, TAG_MIN_MEMBERS);
  return row ? tagFromRow(row) : null;
}

/** Claimed server tags for a list of users, as a Map of userId -> tag. */
export function serverTagsForUsers(db, userIds) {
  const ids = [...new Set((userIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const map = new Map();
  if (!ids.length) return map;
  const rows = db
    .prepare(
      `SELECT u.id AS uid, s.id AS tag_server_id, s.tag_text, s.tag_emoji_start, s.tag_emoji_end, s.tag_color,
              s.tag_color2, s.tag_font, s.tag_bold, s.tag_italic, s.tag_upper
       FROM users u
       JOIN servers s ON s.id = u.tag_server_id
       JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = u.id AND sm.tag_claimed = 1
       WHERE u.id IN (${ids.map(() => '?').join(',')}) AND s.tag_enabled = 1 AND s.tag_text != ''
         AND (SELECT COUNT(*) FROM server_members c WHERE c.server_id = s.id) >= ?`,
    )
    .all(...ids, TAG_MIN_MEMBERS);
  for (const row of rows) map.set(row.uid, tagFromRow(row));
  return map;
}

function botAuthor(key) {
  if (key === '__system') {
    return {
      id: -1,
      username: 'system',
      displayName: 'System',
      bio: '',
      avatarType: 'color',
      avatarValue: '#64748b',
      accentColor: '#64748b',
      bannerColor: '#3b1b2a',
      status: 'online',
      customStatus: '',
      bot: true,
      createdAt: null,
    };
  }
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

export function publicUser(u, serverTag = null) {
  if (!u) return null;
  return {
    serverTag: serverTag || null,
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
    holidayBg: u.holiday_bg || '',
    veilColor: u.veil_color || '',
    fontFamily: u.font_family || '',
    theme: u.theme,
    compact: !!u.compact,
    sounds: !!u.sounds,
    muteFriendNotifications: !!u.mute_friend_notifications,
  };
}

/** The role colour a member picked for their name in one server, if they still have that role. */
export function nameColorForServer(db, serverId, userId) {
  const row = db
    .prepare(
      `SELECT r.color FROM server_members sm
       JOIN roles r ON r.id = sm.name_role_id AND r.server_id = sm.server_id
       JOIN member_roles mr ON mr.server_id = sm.server_id AND mr.user_id = sm.user_id AND mr.role_id = r.id
       WHERE sm.server_id = ? AND sm.user_id = ?`,
    )
    .get(serverId, userId);
  return row ? row.color : '';
}

/** Every server where a user picked a name colour role, as { serverId: roleId }. */
export function getNameRoles(db, userId) {
  const rows = db
    .prepare(
      `SELECT sm.server_id, sm.name_role_id FROM server_members sm
       JOIN roles r ON r.id = sm.name_role_id AND r.server_id = sm.server_id
       JOIN member_roles mr ON mr.server_id = sm.server_id AND mr.user_id = sm.user_id AND mr.role_id = r.id
       WHERE sm.user_id = ? AND sm.name_role_id IS NOT NULL`,
    )
    .all(userId);
  const map = {};
  for (const row of rows) map[row.server_id] = row.name_role_id;
  return map;
}

export function serializeMessage(db, row, viewerId, userCache = new Map()) {
  const getUser = (id) => {
    if (!userCache.has(id)) userCache.set(id, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    return userCache.get(id);
  };
  const channelServerId = (channelId) => {
    if (!channelId) return null;
    const key = `ch:${channelId}`;
    if (!userCache.has(key)) {
      const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(channelId);
      userCache.set(key, ch ? ch.server_id : null);
    }
    return userCache.get(key);
  };
  const serverId = row.channel_id ? channelServerId(row.channel_id) : null;
  // Nicknames are private: each viewer only sees the names they set themselves.
  const serverNickname = (sid, uid) => {
    if (!sid || !uid || !viewerId) return '';
    const k = `nick:${sid}:${viewerId}:${uid}`;
    if (!userCache.has(k)) {
      const m = db
        .prepare('SELECT nickname FROM member_nicknames WHERE server_id = ? AND owner_id = ? AND target_id = ?')
        .get(sid, viewerId, uid);
      userCache.set(k, m?.nickname || '');
    }
    return userCache.get(k);
  };
  const tagFor = (uid) => {
    if (!uid) return null;
    const k = `tag:${uid}`;
    if (!userCache.has(k)) userCache.set(k, serverTagForUser(db, uid));
    return userCache.get(k);
  };
  const author = (row.bot_key && botAuthor(row.bot_key)) || publicUser(getUser(row.user_id), tagFor(row.user_id));
  if (!row.bot_key && author && serverId) {
    const nick = serverNickname(serverId, row.user_id);
    if (nick) author.displayName = nick;
    const color = nameColorForServer(db, serverId, row.user_id);
    if (color) author.nameColor = color;
  }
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
            ? { id: ru.id, displayName: ru.display_name, avatarType: ru.avatar_type, avatarValue: ru.avatar_value, serverTag: tagFor(ru.id) }
            : { id: 0, displayName: 'Deleted user', avatarType: 'color', avatarValue: '#555', serverTag: null },
      };
      if (ru && !bot && serverId) {
        const nick = serverNickname(serverId, ru.id);
        if (nick) replyTo.author.displayName = nick;
        const color = nameColorForServer(db, serverId, ru.id);
        if (color) replyTo.author.nameColor = color;
      }
    }
  }
  return {
    id: row.id,
    channelId: row.channel_id,
    dmId: row.dm_id ?? (row.group_chat_id ? -row.group_chat_id : null),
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
      topic: c.topic || '',
      slowmodeSeconds: c.slowmode_seconds || 0,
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
  const nameColors = new Map();
  for (const row of db
    .prepare(
      `SELECT sm.user_id, r.color FROM server_members sm
       JOIN roles r ON r.id = sm.name_role_id AND r.server_id = sm.server_id
       JOIN member_roles mr ON mr.server_id = sm.server_id AND mr.user_id = sm.user_id AND mr.role_id = r.id
       WHERE sm.server_id = ?`,
    )
    .all(serverId)) {
    nameColors.set(row.user_id, row.color);
  }
  const memberRows = db
    .prepare(
      `SELECT u.*, sm.joined_at AS joined_at, sm.name_role_id AS name_role_id, mn.nickname AS nickname
       FROM server_members sm
       JOIN users u ON u.id = sm.user_id
       LEFT JOIN member_nicknames mn ON mn.server_id = sm.server_id AND mn.target_id = sm.user_id AND mn.owner_id = ?
       WHERE sm.server_id = ?
       ORDER BY (u.id = ?) DESC, sm.joined_at ASC`,
    )
    .all(userId, serverId, server.owner_id);
  const memberTags = serverTagsForUsers(db, memberRows.map((u) => u.id));
  const members = memberRows
    .map((u) => ({
      ...publicUser(u, memberTags.get(u.id) || null),
      displayName: u.nickname || u.display_name,
      nickname: u.nickname || '',
      role: u.id === server.owner_id ? 'owner' : 'member',
      joinedAt: u.joined_at,
      roleIds: rolesByUser.get(u.id) || [],
      nameRoleId: u.name_role_id || null,
      nameColor: nameColors.get(u.id) || '',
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
  const memberPrefs = db
    .prepare('SELECT notification_mode, tag_claimed FROM server_members WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  const myTagServerId = db.prepare('SELECT tag_server_id FROM users WHERE id = ?').get(userId)?.tag_server_id || null;
  const serverTag = {
    enabled: !!server.tag_enabled,
    text: server.tag_text || '',
    emojiStart: server.tag_emoji_start || '',
    emojiEnd: server.tag_emoji_end || '',
    color: server.tag_color || '#5865f2',
    color2: server.tag_color2 || '',
    font: TAG_FONT_IDS.includes(server.tag_font) ? server.tag_font : 'default',
    bold: !!server.tag_bold,
    italic: !!server.tag_italic,
    upper: !!server.tag_upper,
    unlocked: members.length >= TAG_MIN_MEMBERS,
    minMembers: TAG_MIN_MEMBERS,
  };
  return {
    id: server.id,
    name: server.name,
    ownerId: server.owner_id,
    notificationMode: memberPrefs?.notification_mode || 'all',
    serverTag,
    myTagClaimed: !!memberPrefs?.tag_claimed,
    myTagServerId,
    description: server.description || '',
    welcomeChannelId: server.welcome_channel_id || null,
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
