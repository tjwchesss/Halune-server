/**
 * Add any missing columns to an existing table.
 * `columns` maps a column name to its SQL type and default.
 */
function ensureColumns(db, table, columns) {
  const existing = new Set();
  for (const row of db.prepare(`PRAGMA table_info(${table})`).all()) {
    existing.add(row.name);
  }
  for (const [name, definition] of Object.entries(columns)) {
    if (existing.has(name)) continue;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    } catch (err) {
      console.warn(`[halune] Could not add column ${table}.${name}:`, err.message);
    }
  }
}

/**
 * Create the Halune tables and add newer columns on any SQLite-style database.
 * Works with better-sqlite3 on Node and with the Durable Object SQLite adapter.
 */
export function initDatabase(db) {
  try {
    db.pragma('foreign_keys = ON');
  } catch {
    // Some SQLite builds cannot change this pragma.
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_type TEXT NOT NULL DEFAULT 'color',
      avatar_value TEXT NOT NULL DEFAULT '#e5484d',
      accent_color TEXT NOT NULL DEFAULT '#ef4444',
      banner_color TEXT NOT NULL DEFAULT '#3b1b1f',
      banner_color2 TEXT NOT NULL DEFAULT '',
      banner_style TEXT NOT NULL DEFAULT 'gradient',
      banner_image TEXT NOT NULL DEFAULT '',
      bg_color TEXT NOT NULL DEFAULT '',
      bg_style TEXT NOT NULL DEFAULT 'solid',
      holiday_bg TEXT NOT NULL DEFAULT '',
      veil_color TEXT NOT NULL DEFAULT '',
      font_family TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'online',
      custom_status TEXT NOT NULL DEFAULT '',
      theme TEXT NOT NULL DEFAULT 'dark',
      compact INTEGER NOT NULL DEFAULT 0,
      sounds INTEGER NOT NULL DEFAULT 1,
      mute_friend_notifications INTEGER NOT NULL DEFAULT 0,
      banned INTEGER NOT NULL DEFAULT 0,
      ban_reason TEXT NOT NULL DEFAULT '',
      banned_at TEXT,
      banned_until TEXT,
      username_changed_at TEXT,
      tag_server_id INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS servers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      icon_color TEXT NOT NULL DEFAULT '#e5484d',
      icon_value TEXT NOT NULL DEFAULT '',
      invite_code TEXT NOT NULL UNIQUE,
      autorole_id INTEGER,
      description TEXT NOT NULL DEFAULT '',
      welcome_channel_id INTEGER,
      tag_enabled INTEGER NOT NULL DEFAULT 0,
      tag_text TEXT NOT NULL DEFAULT '',
      tag_emoji_start TEXT NOT NULL DEFAULT '',
      tag_emoji_end TEXT NOT NULL DEFAULT '',
      tag_color TEXT NOT NULL DEFAULT '#5865f2',
      tag_color2 TEXT NOT NULL DEFAULT '',
      tag_font TEXT NOT NULL DEFAULT 'default',
      tag_bold INTEGER NOT NULL DEFAULT 1,
      tag_italic INTEGER NOT NULL DEFAULT 0,
      tag_upper INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_members (
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL,
      name_role_id INTEGER,
      nickname TEXT NOT NULL DEFAULT '',
      notification_mode TEXT NOT NULL DEFAULT 'all',
      tag_claimed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (server_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('text', 'voice')),
      category TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT '',
      slowmode_seconds INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user1_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user2_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE (user1_id, user2_id)
    );

    CREATE TABLE IF NOT EXISTS muted_conversations (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, conversation_id)
    );

    CREATE TABLE IF NOT EXISTS group_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      icon_color TEXT NOT NULL DEFAULT '#e5484d',
      icon_value TEXT NOT NULL DEFAULT '',
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_chat_members (
      chat_id INTEGER NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (chat_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,
      dm_id INTEGER REFERENCES dms(id) ON DELETE CASCADE,
      group_chat_id INTEGER REFERENCES group_chats(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      attachment_url TEXT,
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_size INTEGER NOT NULL DEFAULT 0,
      bot_key TEXT NOT NULL DEFAULT '',
      reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      edited_at TEXT
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#5865f2',
      permissions TEXT NOT NULL DEFAULT '[]',
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_roles (
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS server_bots (
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      bot_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (server_id, bot_key)
    );

    CREATE TABLE IF NOT EXISTS reaction_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reactions (
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS friendships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
      created_at TEXT NOT NULL,
      UNIQUE (requester_id, addressee_id)
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
      resolution TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS bans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'ai',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_bans (
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '',
      banned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (server_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#e5484d',
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_group_members (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES server_groups(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, server_id)
    );

    CREATE TABLE IF NOT EXISTS holiday_unlocks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      holiday TEXT NOT NULL CHECK (holiday IN ('christmas', 'halloween')),
      year INTEGER NOT NULL,
      unlocked_at TEXT NOT NULL,
      PRIMARY KEY (user_id, holiday, year)
    );

    CREATE TABLE IF NOT EXISTS member_nicknames (
      server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      nickname TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (server_id, owner_id, target_id)
    );

    CREATE TABLE IF NOT EXISTS push_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, id);
    CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(dm_id, id);
    CREATE INDEX IF NOT EXISTS idx_group_chat_members_user ON group_chat_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_channels_server ON channels(server_id, position);
    CREATE INDEX IF NOT EXISTS idx_members_user ON server_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_dms_user1 ON dms(user1_id);
    CREATE INDEX IF NOT EXISTS idx_dms_user2 ON dms(user2_id);
    CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_server ON audit_logs(server_id, id);
    CREATE INDEX IF NOT EXISTS idx_member_nicknames_owner ON member_nicknames(server_id, owner_id);
    CREATE INDEX IF NOT EXISTS idx_server_groups_user ON server_groups(user_id, position);
    CREATE INDEX IF NOT EXISTS idx_server_group_members_group ON server_group_members(group_id);
  `);

  // Older databases miss the newer personalisation and moderation columns.
  ensureColumns(db, 'users', {
    banner_color2: "TEXT NOT NULL DEFAULT ''",
    banner_style: "TEXT NOT NULL DEFAULT 'gradient'",
    banner_image: "TEXT NOT NULL DEFAULT ''",
    bg_color: "TEXT NOT NULL DEFAULT ''",
    bg_style: "TEXT NOT NULL DEFAULT 'solid'",
    holiday_bg: "TEXT NOT NULL DEFAULT ''",
    veil_color: "TEXT NOT NULL DEFAULT ''",
    font_family: "TEXT NOT NULL DEFAULT ''",
    banned: 'INTEGER NOT NULL DEFAULT 0',
    ban_reason: "TEXT NOT NULL DEFAULT ''",
    banned_at: 'TEXT',
    banned_until: 'TEXT',
    username_changed_at: 'TEXT',
    tag_server_id: 'INTEGER',
    mute_friend_notifications: 'INTEGER NOT NULL DEFAULT 0',
  });
  ensureColumns(db, 'messages', {
    attachment_name: "TEXT NOT NULL DEFAULT ''",
    attachment_size: 'INTEGER NOT NULL DEFAULT 0',
    bot_key: "TEXT NOT NULL DEFAULT ''",
    group_chat_id: 'INTEGER',
  });
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_messages_group_chat ON messages(group_chat_id, id)');
  } catch (err) {
    console.warn('[halune] Could not add the group chat message index:', err.message);
  }
  ensureColumns(db, 'group_chats', {
    icon_value: "TEXT NOT NULL DEFAULT ''",
  });
  ensureColumns(db, 'servers', {
    autorole_id: 'INTEGER',
    description: "TEXT NOT NULL DEFAULT ''",
    welcome_channel_id: 'INTEGER',
    tag_enabled: 'INTEGER NOT NULL DEFAULT 0',
    tag_text: "TEXT NOT NULL DEFAULT ''",
    tag_emoji_start: "TEXT NOT NULL DEFAULT ''",
    tag_emoji_end: "TEXT NOT NULL DEFAULT ''",
    tag_color: "TEXT NOT NULL DEFAULT '#5865f2'",
    tag_color2: "TEXT NOT NULL DEFAULT ''",
    tag_font: "TEXT NOT NULL DEFAULT 'default'",
    tag_bold: 'INTEGER NOT NULL DEFAULT 1',
    tag_italic: 'INTEGER NOT NULL DEFAULT 0',
    tag_upper: 'INTEGER NOT NULL DEFAULT 1',
  });
  ensureColumns(db, 'channels', {
    topic: "TEXT NOT NULL DEFAULT ''",
    slowmode_seconds: 'INTEGER NOT NULL DEFAULT 0',
  });
  ensureColumns(db, 'server_members', {
    name_role_id: 'INTEGER',
    nickname: "TEXT NOT NULL DEFAULT ''",
    notification_mode: "TEXT NOT NULL DEFAULT 'all'",
    tag_claimed: 'INTEGER NOT NULL DEFAULT 0',
  });

  // Usernames must be unique without caring about capitals, even on older databases.
  try {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_nocase ON users(username COLLATE NOCASE)');
  } catch (err) {
    console.warn('[halune] Could not add the case-insensitive username index:', err.message);
  }

  return db;
}
