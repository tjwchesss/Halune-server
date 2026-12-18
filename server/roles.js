// Server roles, permissions and bot catalog shared by the API and serializers.

export const PERMISSIONS = [
  { key: 'administrator', label: 'Administrator', hint: 'Has every permission. Only give this to people you trust.' },
  { key: 'manageServer', label: 'Manage server', hint: 'Rename the server, change its description, icon and server settings.' },
  { key: 'manageChannels', label: 'Manage channels', hint: 'Create, edit, reorder and delete channels, topics and slow mode.' },
  { key: 'manageRoles', label: 'Manage roles', hint: 'Create and edit roles, and give roles to members.' },
  { key: 'manageMembers', label: 'Manage members', hint: 'Kick and ban members from the server.' },
  { key: 'manageNicknames', label: 'Manage nicknames', hint: 'Change the server nickname of other members.' },
  { key: 'manageBots', label: 'Manage bots', hint: 'Add and remove bots, and change bot settings.' },
  { key: 'manageMessages', label: 'Manage messages', hint: 'Delete messages from other members.' },
  { key: 'manageInvites', label: 'Manage invites', hint: 'Make a new invite code for the server.' },
  { key: 'viewAuditLog', label: 'View audit log', hint: 'See a record of server changes and moderation actions.' },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

export const BOTS = {
  frankbot: {
    key: 'frankbot',
    name: 'Frankbot',
    description: 'A friendly server helper. It handles reaction roles, auto roles and simple commands.',
    commands: ['/help', '/roles', '/autorole <role>', '/reactionrole <#channel> <emoji> <role>', '/reactionrole remove <message id> <emoji>'],
  },
};

export function parsePermissions(raw) {
  if (Array.isArray(raw)) return raw.filter((p) => PERMISSION_KEYS.includes(p));
  try {
    const list = JSON.parse(raw || '[]');
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((p) => PERMISSION_KEYS.includes(p)))];
  } catch {
    return [];
  }
}

/** All permission keys a member has in a server. The owner always has every permission. */
export function getMemberPermissions(db, server, userId) {
  if (server.owner_id === userId) return [...PERMISSION_KEYS];
  const rows = db
    .prepare(
      `SELECT r.permissions FROM member_roles mr
       JOIN roles r ON r.id = mr.role_id
       WHERE r.server_id = ? AND mr.user_id = ?`,
    )
    .all(server.id, userId);
  const set = new Set();
  for (const row of rows) {
    for (const p of parsePermissions(row.permissions)) set.add(p);
  }
  // Administrator gives every permission, like in Discord.
  if (set.has('administrator')) return [...PERMISSION_KEYS];
  return [...set];
}

export function hasPermission(db, server, userId, permission) {
  if (!server || !permission) return false;
  if (server.owner_id === userId) return true;
  return getMemberPermissions(db, server, userId).includes(permission);
}

/**
 * The Halune app owner can ban accounts from the whole app. Set HALUNE_OWNER_USERNAMES
 * (or HALUNE_OWNER_IDS) to change who that is. The default name is Halune.
 */
export function isAppOwner(user) {
  if (!user) return false;
  const ids = String(process.env.HALUNE_OWNER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.includes(String(user.id))) return true;
  const names = String(process.env.HALUNE_OWNER_USERNAMES || 'Halune')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return names.includes(String(user.username || '').toLowerCase());
}
