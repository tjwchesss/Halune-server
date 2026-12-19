import { useEffect, useState } from 'react';
import {
  Settings,
  Shield,
  Bot,
  Plus,
  Trash2,
  Check,
  Copy,
  RefreshCw,
  LogOut,
  AlertTriangle,
  Sparkles,
  Crown,
  Users,
  Ban,
  UserMinus,
  History,
  Tag,
} from 'lucide-react';
import { api, absoluteUrl, API_BASE } from './api.js';
import { Avatar, Modal, CloseButton, Spinner, ServerIcon, ServerTagBadge, SERVER_TAG_FONTS } from './ui.jsx';
import { ServerIconEditor } from './Modals.jsx';

const PERMISSIONS = [
  { key: 'administrator', label: 'Administrator', hint: 'Has every permission. Only give this to people you trust.' },
  { key: 'manageServer', label: 'Manage server', hint: 'Rename the server, change its description, icon and server settings.' },
  { key: 'manageChannels', label: 'Manage channels', hint: 'Create, edit, reorder and delete channels, topics and slow mode.' },
  { key: 'manageRoles', label: 'Manage roles', hint: 'Create and edit roles, and give roles to members.' },
  { key: 'manageMembers', label: 'Manage members', hint: 'Kick and ban members from the server.' },
  { key: 'manageBots', label: 'Manage bots', hint: 'Add and remove bots, and change bot settings.' },
  { key: 'manageMessages', label: 'Manage messages', hint: 'Delete messages from other members.' },
  { key: 'manageInvites', label: 'Manage invites', hint: 'Make a new invite code for the server.' },
  { key: 'viewAuditLog', label: 'View audit log', hint: 'See a record of server changes and moderation actions.' },
];

const ROLE_COLORS = ['#5865f2', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#64748b'];

const BOT_CATALOG = [
  {
    key: 'frankbot',
    name: 'Frankbot',
    description: 'A friendly server helper, like Carl-bot. It handles reaction roles and auto roles.',
    commands: [
      '/help — see every Frankbot command',
      '/roles — list the roles in this server',
      '/autorole <role> — give a role to new members',
      '/reactionrole <#channel> <emoji> <role> — Frankbot posts a message you react to',
      '/reactionrole remove <message id> <emoji> — remove a reaction role',
    ],
  },
];

function botInfo(key) {
  return BOT_CATALOG.find((b) => b.key === key) || { key, name: key, description: '', commands: [] };
}

export function FrankbotIcon({ size = 40 }) {
  return <img className="bot-icon" src={absoluteUrl('/frankbot.svg')} width={size} height={size} alt="Frankbot" draggable="false" />;
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function PermissionPicker({ value, onChange }) {
  return (
    <div className="perm-grid" role="group" aria-label="Role permissions">
      {PERMISSIONS.map((p) => {
        const on = value.includes(p.key);
        return (
          <button
            key={p.key}
            type="button"
            className={`perm-item ${on ? 'active' : ''}`}
            onClick={() => onChange(on ? value.filter((k) => k !== p.key) : [...value, p.key])}
            aria-pressed={on}
          >
            <span className="perm-check">{on && <Check size={13} />}</span>
            <span className="perm-text">
              <strong>{p.label}</strong>
              <small>{p.hint}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RolesPanel({ server, notify, onUpdated }) {
  const [editing, setEditing] = useState(null); // 'new' or role id
  const [name, setName] = useState('');
  const [color, setColor] = useState(ROLE_COLORS[0]);
  const [permissions, setPermissions] = useState([]);
  const [busy, setBusy] = useState(null);

  const roles = server.roles || [];
  const members = server.members || [];

  function startNew() {
    setEditing('new');
    setName('');
    setColor(ROLE_COLORS[0]);
    setPermissions([]);
  }

  function startEdit(role) {
    setEditing(role.id);
    setName(role.name);
    setColor(role.color || ROLE_COLORS[0]);
    setPermissions(role.permissions || []);
  }

  async function saveRole() {
    if (busy) return;
    const clean = name.trim();
    if (!clean) {
      notify?.('Give the role a name.', 'error');
      return;
    }
    setBusy('save');
    try {
      if (editing === 'new') {
        await api.post(`/api/servers/${server.id}/roles`, { name: clean, color, permissions });
        notify?.(`Role @${clean} created.`, 'success');
      } else {
        await api.patch(`/api/servers/${server.id}/roles/${editing}`, { name: clean, color, permissions });
        notify?.(`Role @${clean} saved.`, 'success');
      }
      onUpdated?.();
      setEditing(null);
    } catch (err) {
      notify?.(err.message || 'Could not save the role.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function deleteRole(role) {
    if (busy) return;
    setBusy(`del-${role.id}`);
    try {
      await api.del(`/api/servers/${server.id}/roles/${role.id}`);
      notify?.(`Role @${role.name} deleted.`, 'info');
      if (editing === role.id) setEditing(null);
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not delete the role.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function toggleMemberRole(member, roleId) {
    if (busy) return;
    const current = member.roleIds || [];
    const next = current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId];
    setBusy(`m-${member.id}`);
    try {
      await api.put(`/api/servers/${server.id}/members/${member.id}/roles`, { roleIds: next });
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not change roles for that member.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ss-panel">
      <div className="ss-panel-head">
        <div>
          <h3 className="settings-heading">Roles</h3>
          <p className="settings-lead">Make roles with special permissions, then give them to members.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={startNew} disabled={!!busy}>
          <Plus size={15} /> New role
        </button>
      </div>

      {editing !== null && (
        <div className="role-editor">
          <div className="settings-block-title">{editing === 'new' ? 'New role' : 'Edit role'}</div>
          <label className="field">
            <span className="field-label">Role name</span>
            <span className="input-wrap">
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="e.g. Moderator" autoFocus />
            </span>
          </label>
          <div className="field">
            <span className="field-label">Role color</span>
            <div className="swatches">
              {ROLE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch ${color.toLowerCase() === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  title={c}
                  aria-label={`Role color ${c}`}
                  aria-pressed={color.toLowerCase() === c}
                >
                  {color.toLowerCase() === c && <Check size={14} />}
                </button>
              ))}
              <label className="swatch swatch-custom" title="Pick a custom color">
                <span className="swatch-custom-plus">+</span>
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#5865f2'} onChange={(e) => setColor(e.target.value)} aria-label="Custom role color" />
              </label>
            </div>
          </div>
          <div className="field">
            <span className="field-label">Permissions</span>
            <PermissionPicker value={permissions} onChange={setPermissions} />
          </div>
          <div className="modal-actions modal-actions-left">
            <span className="flex-spacer" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)} disabled={!!busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveRole} disabled={!!busy}>
              {busy === 'save' ? <Spinner size={14} /> : <Check size={15} />}
              {busy === 'save' ? 'Saving…' : 'Save role'}
            </button>
          </div>
        </div>
      )}

      {roles.length === 0 ? (
        <div className="ss-empty">No roles yet. Choose New role to make the first one.</div>
      ) : (
        <div className="role-list">
          {roles.map((role) => (
            <div className="role-card" key={role.id}>
              <span className="role-dot" style={{ background: role.color }} />
              <div className="role-card-text">
                <div className="role-card-name">{role.name}</div>
                <div className="role-card-perms">
                  {(role.permissions || []).length
                    ? role.permissions.map((p) => PERMISSIONS.find((x) => x.key === p)?.label || p).join(' · ')
                    : 'No special permissions'}
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(role)} disabled={!!busy}>
                Edit
              </button>
              <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => deleteRole(role)} disabled={!!busy} title={`Delete ${role.name}`}>
                {busy === `del-${role.id}` ? <Spinner size={14} /> : <Trash2 size={15} />}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="settings-divider" />
      <div className="settings-block-title">Give roles to members</div>
      <p className="settings-block-desc">Click a role to give it to that member, or click again to take it away.</p>
      {roles.length === 0 ? (
        <div className="ss-empty">Make a role first.</div>
      ) : (
        <div className="member-role-list">
          {members.map((m) => {
            const mine = m.roleIds || [];
            return (
              <div className="member-role-row" key={m.id}>
                <div className="member-role-person">
                  <Avatar user={m} size={30} />
                  <span className="member-role-name">
                    {m.displayName}
                    {m.id === server.ownerId && <Crown size={12} className="owner-crown" aria-label="Server owner" />}
                  </span>
                </div>
                <div className="member-role-chips">
                  {roles.map((role) => {
                    const on = mine.includes(role.id);
                    return (
                      <button
                        key={role.id}
                        type="button"
                        className={`role-chip-btn ${on ? 'active' : ''}`}
                        style={on ? { borderColor: role.color, color: role.color } : undefined}
                        onClick={() => toggleMemberRole(m, role.id)}
                        disabled={!!busy}
                        aria-pressed={on}
                        title={on ? `Remove ${role.name}` : `Give ${role.name}`}
                      >
                        {on && <Check size={12} />} {role.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MembersPanel({ server, currentUserId, notify, onUpdated, confirmAction }) {
  const [busy, setBusy] = useState(null);
  const members = server.members || [];
  const bans = server.bans || [];
  const roles = server.roles || [];
  const isManager = (m) =>
    m.id === server.ownerId ||
    (m.roleIds || []).some((rid) => {
      const r = roles.find((x) => x.id === rid);
      return r && (r.permissions || []).includes('manageMembers');
    });

  function kick(m) {
    confirmAction?.({
      title: `Kick ${m.displayName}?`,
      message: 'They will be removed from this server. They can join again later with an invite.',
      confirmLabel: 'Kick from server',
      danger: true,
      onConfirm: async () => {
        setBusy(`kick-${m.id}`);
        try {
          await api.del(`/api/servers/${server.id}/members/${m.id}`);
          notify?.(`${m.displayName} was kicked from the server.`, 'success');
          onUpdated?.();
        } catch (err) {
          notify?.(err.message || 'Could not kick that member.', 'error');
        } finally {
          setBusy(null);
        }
      },
    });
  }

  function ban(m) {
    confirmAction?.({
      title: `Ban ${m.displayName}?`,
      message: 'They will be removed from this server and cannot join again until you unban them.',
      confirmLabel: 'Ban from server',
      danger: true,
      onConfirm: async () => {
        setBusy(`ban-${m.id}`);
        try {
          await api.post(`/api/servers/${server.id}/bans`, { userId: m.id });
          notify?.(`${m.displayName} was banned from the server.`, 'success');
          onUpdated?.();
        } catch (err) {
          notify?.(err.message || 'Could not ban that member.', 'error');
        } finally {
          setBusy(null);
        }
      },
    });
  }

  async function unban(b) {
    if (busy) return;
    setBusy(`unban-${b.userId}`);
    try {
      await api.del(`/api/servers/${server.id}/bans/${b.userId}`);
      notify?.(`${b.displayName} can join the server again.`, 'info');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not unban that account.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ss-panel">
      <h3 className="settings-heading">Members</h3>
      <p className="settings-lead">Kick someone out of this server, or ban them so they cannot join again.</p>
      <div className="member-role-list">
        {members.map((m) => {
          const protectedTarget = m.id === server.ownerId || m.id === currentUserId || (server.ownerId !== currentUserId && isManager(m));
          return (
            <div className="member-role-row ss-member-row" key={m.id}>
              <div className="member-role-person">
                <Avatar user={m} size={30} />
                <span className="member-role-name">
                  {m.displayName}
                  {m.id === server.ownerId && <Crown size={12} className="owner-crown" aria-label="Server owner" />}
                  <small className="ss-member-handle">@{m.username}</small>
                </span>
              </div>
              <div className="ss-member-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => kick(m)}
                  disabled={!!busy || protectedTarget}
                  title={protectedTarget ? 'You cannot kick this member' : `Kick ${m.displayName}`}
                >
                  {busy === `kick-${m.id}` ? <Spinner size={14} /> : <UserMinus size={15} />} Kick
                </button>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => ban(m)}
                  disabled={!!busy || protectedTarget}
                  title={protectedTarget ? 'You cannot ban this member' : `Ban ${m.displayName}`}
                >
                  {busy === `ban-${m.id}` ? <Spinner size={14} /> : <Ban size={15} />} Ban
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="settings-divider" />
      <div className="settings-block-title">Banned from this server</div>
      <p className="settings-block-desc">These accounts cannot join this server with an invite. Unban them to let them back in.</p>
      {bans.length === 0 ? (
        <div className="ss-empty">No one is banned from this server.</div>
      ) : (
        <div className="member-role-list">
          {bans.map((b) => (
            <div className="member-role-row ss-member-row" key={b.userId}>
              <div className="member-role-person">
                <Avatar user={b} size={30} />
                <span className="member-role-name">
                  {b.displayName}
                  <small className="ss-member-handle">@{b.username}</small>
                </span>
              </div>
              <div className="ss-member-actions">
                <button type="button" className="btn btn-soft btn-sm" onClick={() => unban(b)} disabled={!!busy}>
                  {busy === `unban-${b.userId}` ? <Spinner size={14} /> : <Check size={15} />} Unban
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BotsPanel({ server, notify, onUpdated }) {
  const [busy, setBusy] = useState(null);
  const installedKeys = (server.bots || []).map((b) => b.key);
  const roles = server.roles || [];
  const channels = server.channels || [];
  const reactionRoles = server.reactionRoles || [];

  async function install(botKey) {
    if (busy) return;
    setBusy(`in-${botKey}`);
    try {
      await api.post(`/api/servers/${server.id}/bots`, { botKey });
      notify?.(`${botInfo(botKey).name} was added to this server.`, 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not add the bot.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function remove(botKey) {
    if (busy) return;
    setBusy(`rm-${botKey}`);
    try {
      await api.del(`/api/servers/${server.id}/bots/${botKey}`);
      notify?.(`${botInfo(botKey).name} was removed.`, 'info');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not remove the bot.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function setAutorole(value) {
    if (busy) return;
    setBusy('autorole');
    try {
      await api.patch(`/api/servers/${server.id}/bots/frankbot`, { autoroleId: value || null });
      notify?.(value ? 'Auto role saved.' : 'Auto role is off.', 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not save the auto role.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function removeBinding(id) {
    if (busy) return;
    setBusy(`rr-${id}`);
    try {
      await api.del(`/api/servers/${server.id}/reaction-roles/${id}`);
      notify?.('Reaction role removed.', 'info');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not remove the reaction role.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ss-panel">
      <h3 className="settings-heading">Bots</h3>
      <p className="settings-lead">Bots add commands and role tools to your server.</p>
      {BOT_CATALOG.map((bot) => {
        const installed = installedKeys.includes(bot.key);
        return (
          <div className="bot-card" key={bot.key}>
            <div className="bot-card-head">
              <FrankbotIcon size={52} />
              <div className="bot-card-title">
                <div className="bot-card-name">
                  {bot.name} {installed && <span className="bot-badge">Added</span>}
                </div>
                <div className="bot-card-desc">{bot.description}</div>
              </div>
              {installed ? (
                <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => remove(bot.key)} disabled={!!busy}>
                  {busy === `rm-${bot.key}` ? <Spinner size={14} /> : <Trash2 size={15} />} Remove
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => install(bot.key)} disabled={!!busy}>
                  {busy === `in-${bot.key}` ? <Spinner size={14} /> : <Plus size={15} />} Add to server
                </button>
              )}
            </div>
            <div className="bot-commands">
              <div className="settings-block-title">Commands</div>
              <ul>
                {bot.commands.map((c) => (
                  <li key={c}>
                    <code>{c.split(' — ')[0]}</code> {c.split(' — ')[1] ? `— ${c.split(' — ')[1]}` : ''}
                  </li>
                ))}
              </ul>
              <p className="settings-block-desc">Use these commands in any text channel after you add {bot.name}.</p>
            </div>
          </div>
        );
      })}

      {installedKeys.includes('frankbot') && (
        <>
          <div className="settings-divider" />
          <div className="settings-block">
            <div className="settings-block-title">Frankbot auto role</div>
            <p className="settings-block-desc">New members get this role when they join the server. You can also set it with /autorole in chat.</p>
            <select className="text-input role-select" value={server.autoroleId || ''} onChange={(e) => setAutorole(e.target.value)} disabled={!!busy}>
              <option value="">Off — no auto role</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  @{r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-block">
            <div className="settings-block-title">Reaction roles</div>
            <p className="settings-block-desc">Add one in chat with <code>/reactionrole #channel messageId emoji Role</code>.</p>
            {reactionRoles.length === 0 ? (
              <div className="ss-empty">No reaction roles yet.</div>
            ) : (
              <div className="rr-list">
                {reactionRoles.map((rr) => {
                  const role = roles.find((r) => r.id === rr.roleId);
                  const channel = channels.find((c) => c.id === rr.channelId);
                  return (
                    <div className="rr-row" key={rr.id}>
                      <span className="rr-emoji">{rr.emoji}</span>
                      <span className="rr-text">
                        Message {rr.messageId} in #{channel?.name || 'deleted-channel'} gives <strong>@{role?.name || 'deleted role'}</strong>
                      </span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBinding(rr.id)} disabled={!!busy} title="Remove reaction role">
                        {busy === `rr-${rr.id}` ? <Spinner size={14} /> : <Trash2 size={15} />}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const TAG_COLORS = ['#5865f2', '#3b82f6', '#14b8a6', '#22c55e', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#8b5cf6', '#64748b', '#111827'];

function ServerTagPanel({ server, notify, onUpdated }) {
  const tagInfo = server.serverTag || {};
  const unlocked = !!tagInfo.unlocked;
  const minMembers = tagInfo.minMembers || 100;
  const [draft, setDraft] = useState(() => ({
    enabled: !!tagInfo.enabled,
    text: tagInfo.text || '',
    emojiStart: tagInfo.emojiStart || '',
    emojiEnd: tagInfo.emojiEnd || '',
    color: tagInfo.color || '#5865f2',
    color2: tagInfo.color2 || '',
    font: tagInfo.font || 'default',
    bold: tagInfo.bold !== false,
    italic: !!tagInfo.italic,
    upper: tagInfo.upper !== false,
  }));
  const [busy, setBusy] = useState(null);

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const claimedHere = !!server.myTagClaimed && server.myTagServerId === server.id;
  const tagLive = !!tagInfo.enabled && !!tagInfo.text && unlocked;
  const previewTag = {
    text: draft.text.trim() || 'TAG',
    emojiStart: draft.emojiStart.trim(),
    emojiEnd: draft.emojiEnd.trim(),
    color: draft.color,
    color2: draft.color2,
    font: draft.font,
    bold: draft.bold,
    italic: draft.italic,
    upper: draft.upper,
  };

  async function save() {
    if (busy) return;
    const text = draft.text.trim();
    if (draft.enabled && !text) {
      notify?.('Type the server tag text first, for example HAL.', 'error');
      return;
    }
    if (/\s/.test(text)) {
      notify?.('Server tag text cannot have spaces.', 'error');
      return;
    }
    setBusy('save');
    try {
      await api.put(`/api/servers/${server.id}/server-tag`, {
        enabled: draft.enabled,
        text,
        emojiStart: draft.emojiStart.trim(),
        emojiEnd: draft.emojiEnd.trim(),
        color: draft.color,
        color2: draft.color2 || '',
        font: draft.font,
        bold: draft.bold,
        italic: draft.italic,
        upper: draft.upper,
      });
      notify?.('Server tag saved.', 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not save the server tag.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function toggleClaim() {
    if (busy) return;
    setBusy('claim');
    try {
      await api.put(`/api/servers/${server.id}/server-tag/claim`, { claimed: !claimedHere });
      notify?.(claimedHere ? 'The server tag was removed from your name.' : `You now show the ${tagInfo.text} tag next to your name.`, 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not change your server tag.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ss-panel">
      <h3 className="settings-heading">Server Tag</h3>
      <p className="settings-lead">
        A server with {minMembers} or more members can make a tag, like a Discord server tag. The owner picks the look. Members can claim the tag to show it next to their name.
      </p>

      {!unlocked ? (
        <div className="ss-empty">
          Server tags unlock when the server has {minMembers} members. This server has {server.memberCount || 0}.
        </div>
      ) : server.isOwner ? (
        <>
          <div className="server-tag-preview">
            <span className="server-tag-preview-name">Your Name</span>
            <ServerTagBadge tag={previewTag} />
          </div>

          <div className="tag-toggle-row">
            <button type="button" className={`chip-btn ${draft.enabled ? 'active' : ''}`} onClick={() => set('enabled', !draft.enabled)} aria-pressed={draft.enabled}>
              {draft.enabled ? 'Server tag is on' : 'Server tag is off'}
            </button>
            <span className="settings-inline-message">{draft.enabled ? 'Members can claim this tag.' : 'Members cannot claim the tag while it is off.'}</span>
          </div>

          <label className="field">
            <span className="field-label">
              Tag text <span className="field-optional">{draft.text.length}/4</span>
            </span>
            <span className="input-wrap">
              <input type="text" value={draft.text} onChange={(e) => set('text', e.target.value.replace(/\s/g, '').slice(0, 4))} maxLength={4} placeholder="e.g. HAL" />
            </span>
            <span className="field-hint">Up to 4 characters. No spaces.</span>
          </label>

          <div className="tag-emoji-row">
            <label className="field">
              <span className="field-label">Emoji before</span>
              <span className="input-wrap">
                <input type="text" value={draft.emojiStart} onChange={(e) => set('emojiStart', e.target.value.slice(0, 32))} maxLength={32} placeholder="🔥" />
              </span>
            </label>
            <label className="field">
              <span className="field-label">Emoji after</span>
              <span className="input-wrap">
                <input type="text" value={draft.emojiEnd} onChange={(e) => set('emojiEnd', e.target.value.slice(0, 32))} maxLength={32} placeholder="✨" />
              </span>
            </label>
          </div>

          <div className="field">
            <span className="field-label">Tag colour</span>
            <div className="swatches">
              {TAG_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch ${draft.color.toLowerCase() === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => set('color', c)}
                  title={c}
                  aria-label={`Tag colour ${c}`}
                  aria-pressed={draft.color.toLowerCase() === c}
                >
                  {draft.color.toLowerCase() === c && <Check size={14} />}
                </button>
              ))}
              <label className="swatch swatch-custom" title="Pick a custom tag colour">
                <span className="swatch-custom-plus">+</span>
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(draft.color) ? draft.color : '#5865f2'} onChange={(e) => set('color', e.target.value)} aria-label="Custom tag colour" />
              </label>
            </div>
          </div>

          <div className="field">
            <span className="field-label">Second colour (gradient)</span>
            <div className="tag-toggle-row">
              <button type="button" className={`chip-btn ${!draft.color2 ? 'active' : ''}`} onClick={() => set('color2', '')} aria-pressed={!draft.color2}>
                Off
              </button>
              <button type="button" className={`chip-btn ${draft.color2 ? 'active' : ''}`} onClick={() => set('color2', draft.color2 || '#ec4899')} aria-pressed={!!draft.color2}>
                Gradient on
              </button>
            </div>
            {draft.color2 && (
              <div className="swatches">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch ${draft.color2.toLowerCase() === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => set('color2', c)}
                    title={c}
                    aria-label={`Second tag colour ${c}`}
                    aria-pressed={draft.color2.toLowerCase() === c}
                  >
                    {draft.color2.toLowerCase() === c && <Check size={14} />}
                  </button>
                ))}
                <label className="swatch swatch-custom" title="Pick a custom second colour">
                  <span className="swatch-custom-plus">+</span>
                  <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(draft.color2) ? draft.color2 : '#ec4899'} onChange={(e) => set('color2', e.target.value)} aria-label="Custom second tag colour" />
                </label>
              </div>
            )}
          </div>

          <div className="field">
            <span className="field-label">Font</span>
            <div className="font-picker" role="group" aria-label="Tag font">
              {SERVER_TAG_FONTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`chip-btn ${draft.font === f.id ? 'active' : ''}`}
                  onClick={() => set('font', f.id)}
                  aria-pressed={draft.font === f.id}
                  style={{ fontFamily: f.value || undefined }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field-label">Style</span>
            <div className="tag-toggle-row">
              <button type="button" className={`chip-btn ${draft.bold ? 'active' : ''}`} onClick={() => set('bold', !draft.bold)} aria-pressed={draft.bold} style={{ fontWeight: 800 }}>
                Bold
              </button>
              <button type="button" className={`chip-btn ${draft.italic ? 'active' : ''}`} onClick={() => set('italic', !draft.italic)} aria-pressed={draft.italic} style={{ fontStyle: 'italic' }}>
                Italic
              </button>
              <button type="button" className={`chip-btn ${draft.upper ? 'active' : ''}`} onClick={() => set('upper', !draft.upper)} aria-pressed={draft.upper} style={{ textTransform: 'uppercase' }}>
                UPPERCASE
              </button>
            </div>
          </div>

          <div className="modal-actions modal-actions-left">
            <span className="flex-spacer" />
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={!!busy}>
              {busy === 'save' ? <Spinner size={14} /> : <Check size={15} />}
              {busy === 'save' ? 'Saving…' : 'Save server tag'}
            </button>
          </div>
        </>
      ) : (
        <div className="server-tag-preview">
          <span className="server-tag-preview-name">Your Name</span>
          {tagLive ? <ServerTagBadge tag={tagInfo} /> : <span className="settings-inline-message">The owner has not turned on a server tag yet.</span>}
        </div>
      )}

      {unlocked && tagLive && (
        <div className="settings-block">
          <div className="settings-block-title">Your name</div>
          <p className="settings-block-desc">Claim this tag to show it next to your name. You can show one server tag at a time.</p>
          <div className="tag-toggle-row">
            <button type="button" className={`btn ${claimedHere ? 'btn-ghost' : 'btn-primary'} btn-sm`} onClick={toggleClaim} disabled={!!busy}>
              {busy === 'claim' ? <Spinner size={14} /> : claimedHere ? <Check size={15} /> : <Tag size={15} />}
              {claimedHere ? 'Remove tag from my name' : 'Show this tag next to my name'}
            </button>
            {claimedHere && <span className="settings-inline-message">Your tag is showing.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ServerSettingsModal({ server, currentUserId, onClose, onUpdated, onLeft, onDeleted, notify, confirmAction }) {
  const [tab, setTab] = useState('overview');
  const [name, setName] = useState(server.name);
  const [color, setColor] = useState(server.iconColor);
  const [iconValue, setIconValue] = useState(server.iconValue || '');
  const [description, setDescription] = useState(server.description || '');
  const [welcomeChannelId, setWelcomeChannelId] = useState(server.welcomeChannelId || '');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setName(server.name);
    setColor(server.iconColor);
    setIconValue(server.iconValue || '');
    setDescription(server.description || '');
    setWelcomeChannelId(server.welcomeChannelId || '');
    setError('');
  }, [server.id]);

  const perms = server.myPermissions || [];
  const can = (p) => !!server.isOwner || perms.includes(p);
  const canServer = can('manageServer');
  const canRoles = can('manageRoles');
  const canMembers = can('manageMembers');
  const canBots = can('manageBots');
  const canInvites = can('manageInvites');
  const canAudit = can('viewAuditLog');
  const textChannels = (server.channels || []).filter((c) => c.type === 'text');
  const serverBase = (API_BASE || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
  const inviteLink = `${serverBase}/invite/${server.inviteCode}`;

  const tabs = [
    { key: 'overview', label: 'Overview', icon: Settings },
    { key: 'tag', label: 'Server Tag', icon: Tag },
    ...(canMembers ? [{ key: 'members', label: 'Members', icon: Users }] : []),
    ...(canRoles ? [{ key: 'roles', label: 'Roles', icon: Shield }] : []),
    ...(canBots ? [{ key: 'bots', label: 'Bots', icon: Bot }] : []),
    ...(canAudit ? [{ key: 'audit', label: 'Audit Log', icon: History }] : []),
  ];

  async function save() {
    if (busy) return;
    setError('');
    const clean = name.trim();
    if (clean.length < 2) {
      setError('Server name must have at least 2 characters.');
      return;
    }
    setBusy('save');
    try {
      await api.patch(`/api/servers/${server.id}`, {
        name: clean,
        iconColor: color,
        iconValue: iconValue || '',
        description: description.trim(),
        welcomeChannelId: welcomeChannelId || null,
      });
      onUpdated?.();
      notify?.('Server settings saved.', 'success');
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not save the server settings.');
    } finally {
      setBusy(null);
    }
  }

  async function copy(value, label) {
    const ok = await copyText(value);
    notify?.(ok ? `${label} copied.` : `Could not copy the ${label.toLowerCase()}. Select it manually.`, ok ? 'success' : 'error');
  }

  async function regenerate() {
    if (busy) return;
    setBusy('invite');
    try {
      await api.post(`/api/servers/${server.id}/invite/regenerate`);
      notify?.('A new invite code is ready.', 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not regenerate the invite code.', 'error');
    } finally {
      setBusy(null);
    }
  }

  function leave() {
    confirmAction?.({
      title: `Leave ${server.name}?`,
      message: 'You will lose access to its channels and messages until someone invites you again.',
      confirmLabel: 'Leave server',
      danger: true,
      onConfirm: async () => {
        try {
          await api.post(`/api/servers/${server.id}/leave`);
          notify?.(`You left ${server.name}.`, 'info');
          onClose?.();
          onLeft?.(server.id);
        } catch (err) {
          notify?.(err.message || 'Could not leave the server.', 'error');
        }
      },
    });
  }

  function remove() {
    confirmAction?.({
      title: `Delete ${server.name}?`,
      message: 'This permanently removes the server, every channel and all message history for every member. This cannot be undone.',
      confirmLabel: 'Delete server forever',
      danger: true,
      onConfirm: async () => {
        try {
          await api.del(`/api/servers/${server.id}`);
          notify?.(`${server.name} was deleted.`, 'info');
          onClose?.();
          onDeleted?.(server.id);
        } catch (err) {
          notify?.(err.message || 'Could not delete the server.', 'error');
        }
      },
    });
  }

  return (
    <Modal onClose={onClose} width={680} className="server-settings-modal" labelledBy="server-settings-title">
      <div className="ss-top">
        <div className="ss-title-wrap">
          <ServerIcon server={server} size={40} />
          <div>
            <div className="modal-kicker">{server.isOwner ? 'Owner settings' : 'Server settings'}</div>
            <h2 id="server-settings-title" className="modal-title">
              {server.name}
            </h2>
          </div>
        </div>
        <CloseButton onClick={onClose} />
        <div className="ss-tabs" role="tablist" aria-label="Server settings sections">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`ss-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
              <t.icon size={16} /> {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ss-body">
        {tab === 'overview' && (
          <>
            {canServer ? (
              <>
                <div className="settings-block">
                  <div className="settings-block-title">Server icon</div>
                  <ServerIconEditor name={name} color={color} value={iconValue} onColor={setColor} onValue={setIconValue} notify={notify} />
                </div>
                <label className="field">
                  <span className="field-label">Server name</span>
                  <span className="input-wrap">
                    <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={48} placeholder="Server name" />
                  </span>
                </label>
                <label className="field">
                  <span className="field-label">
                    Server description <span className="field-optional">{description.length}/300</span>
                  </span>
                  <textarea
                    className="input-area"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value.slice(0, 300))}
                    maxLength={300}
                    placeholder="Tell new members what this server is about."
                  />
                </label>
                <label className="field">
                  <span className="field-label">System messages channel</span>
                  <span className="input-wrap">
                    <select className="text-input role-select" value={welcomeChannelId || ''} onChange={(e) => setWelcomeChannelId(e.target.value)}>
                      <option value="">Off — no join messages</option>
                      {textChannels.map((c) => (
                        <option key={c.id} value={c.id}>
                          #{c.name}
                        </option>
                      ))}
                    </select>
                  </span>
                  <span className="field-hint">When someone joins the server, a short welcome message is posted in this channel.</span>
                </label>
                {error && (
                  <div className="form-error" role="alert">
                    {error}
                  </div>
                )}
                <div className="modal-actions modal-actions-left">
                  {server.isOwner && (
                    <button type="button" className="btn btn-danger-ghost" onClick={remove}>
                      <Trash2 size={16} /> Delete server
                    </button>
                  )}
                  <span className="flex-spacer" />
                  <button type="button" className="btn btn-primary" onClick={save} disabled={busy === 'save'}>
                    {busy === 'save' ? <Spinner size={15} /> : <Check size={16} />}
                    {busy === 'save' ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="server-info-card">
                  <ServerIcon server={server} size={56} />
                  <div>
                    <div className="server-info-name">{server.name}</div>
                    <div className="server-info-meta">
                      {server.memberCount} member{server.memberCount === 1 ? '' : 's'} · {server.channels.length} channel{server.channels.length === 1 ? '' : 's'}
                    </div>
                    {server.description && <div className="server-info-desc">{server.description}</div>}
                    <div className="server-info-note">Only members with the Manage server permission can change the name, description and icon.</div>
                  </div>
                </div>
                {!server.isOwner && (
                  <div className="modal-actions">
                    <button type="button" className="btn btn-danger-ghost" onClick={leave}>
                      <LogOut size={16} /> Leave server
                    </button>
                    <span className="flex-spacer" />
                    <button type="button" className="btn btn-primary" onClick={onClose}>
                      Close
                    </button>
                  </div>
                )}
              </>
            )}

            <div className="settings-divider" />
            <div className="settings-block">
              <div className="settings-block-title">Invite people</div>
              <p className="settings-block-desc">Share the code or the invite link. Friends can paste either one under Join a server.</p>
              <div className="invite-code-box">
                <span className="invite-code-label">Invite code</span>
                <span className="invite-code">{server.inviteCode}</span>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => copy(server.inviteCode, 'Invite code')}>
                  <Copy size={15} /> Copy code
                </button>
              </div>
              <div className="invite-link-row">
                <span className="invite-link-text">{inviteLink}</span>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => copy(inviteLink, 'Invite link')}>
                  <Copy size={15} /> Copy link
                </button>
                {canInvites && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={regenerate} disabled={busy === 'invite'} title="Make a new invite code">
                    {busy === 'invite' ? <Spinner size={14} /> : <RefreshCw size={15} />} New code
                  </button>
                )}
              </div>
            </div>

            {server.isOwner && (
              <div className="server-owner-note">
                <AlertTriangle size={15} /> Deleting a server removes it for everyone. Leaving is not possible while you are the owner.
              </div>
            )}
          </>
        )}

        {tab === 'tag' && <ServerTagPanel server={server} notify={notify} onUpdated={onUpdated} />}
        {tab === 'members' && canMembers && (
          <MembersPanel server={server} currentUserId={currentUserId} notify={notify} onUpdated={onUpdated} confirmAction={confirmAction} />
        )}
        {tab === 'roles' && canRoles && <RolesPanel server={server} notify={notify} onUpdated={onUpdated} />}
        {tab === 'bots' && canBots && <BotsPanel server={server} notify={notify} onUpdated={onUpdated} />}
        {tab === 'audit' && canAudit && <AuditPanel server={server} notify={notify} />}
      </div>
    </Modal>
  );
}

function AuditPanel({ server, notify }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await api.get(`/api/servers/${server.id}/audit-log`);
      setEntries(res.entries || []);
    } catch (err) {
      notify?.(err.message || 'Could not load the audit log.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server.id]);

  return (
    <div className="ss-panel">
      <div className="ss-panel-head">
        <div>
          <h3 className="settings-heading">Audit log</h3>
          <p className="settings-lead">Recent server changes and moderation actions. Only members with View audit log can see this.</p>
        </div>
        <button type="button" className="btn btn-soft btn-sm" onClick={load} disabled={loading}>
          {loading ? <Spinner size={14} /> : <RefreshCw size={15} />} Refresh
        </button>
      </div>
      {loading ? (
        <div className="ss-empty">Loading…</div>
      ) : entries.length === 0 ? (
        <div className="ss-empty">No actions yet.</div>
      ) : (
        <div className="member-role-list">
          {entries.map((e) => (
            <div className="member-role-row" key={e.id}>
              <div className="member-role-person">
                {e.actor ? <Avatar user={e.actor} size={28} /> : null}
                <span className="member-role-name">
                  {e.detail || e.action}
                  <small className="ss-member-handle">
                    {e.actor ? `${e.actor.username} · ` : ''}
                    {new Date(e.createdAt).toLocaleString()}
                  </small>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AppDirectoryModal({ server, onClose, onUpdated, notify }) {
  const [busy, setBusy] = useState(null);
  const installedKeys = (server.bots || []).map((b) => b.key);
  const perms = server.myPermissions || [];
  const canBots = !!server.isOwner || perms.includes('manageBots');

  async function install(botKey) {
    if (busy) return;
    setBusy(`in-${botKey}`);
    try {
      await api.post(`/api/servers/${server.id}/bots`, { botKey });
      notify?.(`${botInfo(botKey).name} was added to ${server.name}.`, 'success');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not add the bot.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function remove(botKey) {
    if (busy) return;
    setBusy(`rm-${botKey}`);
    try {
      await api.del(`/api/servers/${server.id}/bots/${botKey}`);
      notify?.(`${botInfo(botKey).name} was removed.`, 'info');
      onUpdated?.();
    } catch (err) {
      notify?.(err.message || 'Could not remove the bot.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal onClose={onClose} width={560} className="app-directory-modal" labelledBy="app-directory-title">
      <div className="modal-pad">
        <div className="ad-head">
          <span className="ad-head-icon">
            <Sparkles size={22} />
          </span>
          <div>
            <div className="modal-kicker">{server.name}</div>
            <h2 id="app-directory-title" className="modal-title">
              App Directory
            </h2>
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <p className="modal-text">Add bots to this server. Bots help with roles and commands. Everything here is free.</p>
        {!canBots && <div className="ad-note">You need the Manage bots permission to add or remove bots.</div>}
        <div className="ad-list">
          {BOT_CATALOG.map((bot) => {
            const installed = installedKeys.includes(bot.key);
            return (
              <div className="ad-card" key={bot.key}>
                <div className="ad-card-head">
                  <FrankbotIcon size={56} />
                  <div className="ad-card-title">
                    <div className="ad-card-name">
                      {bot.name} {installed && <span className="bot-badge">Added</span>}
                    </div>
                    <div className="ad-card-desc">{bot.description}</div>
                  </div>
                </div>
                <ul className="ad-commands">
                  {bot.commands.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                <div className="ad-card-actions">
                  {installed ? (
                    <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => remove(bot.key)} disabled={!!busy || !canBots}>
                      {busy === `rm-${bot.key}` ? <Spinner size={14} /> : <Trash2 size={15} />} Remove from server
                    </button>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => install(bot.key)} disabled={!!busy || !canBots}>
                      {busy === `in-${bot.key}` ? <Spinner size={14} /> : <Plus size={15} />} Add to server
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
