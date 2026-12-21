import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Home,
  Plus,
  Compass,
  Hash,
  Volume2,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  PhoneOff,
  Settings,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  Pencil,
  UserPlus,
  Users,
  Shield,
  Signal,
  Bot,
  FolderPlus,
  Folder,
  ChevronRight,
  LogOut,
  BellOff,
} from 'lucide-react';
import { Avatar, Logo, ServerIcon } from './ui.jsx';
import { logoForSeason } from './holidays.js';

const SERVER_NOTIFY_OPTIONS = [
  { value: 'all', label: 'All messages' },
  { value: 'mentions', label: 'Only mentions' },
  { value: 'mentions_calls', label: 'Mute everything but mentions and calls' },
  { value: 'none', label: 'Muted' },
];

const GROUP_COLORS = ['#e5484d', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];

function clampPop(x, y, width, height) {
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

function loadCollapsedGroups() {
  try {
    const raw = JSON.parse(localStorage.getItem('rovlo_collapsed_groups') || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

export function ServerRail({
  servers,
  groups = [],
  currentServerId,
  onSelectServer,
  onGoHome,
  onCreateServer,
  onJoinServer,
  pendingCount = 0,
  onSetNotification,
  unreadByServer = {},
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onSetServerGroup,
}) {
  const homeLogo = logoForSeason();
  const [notifyMenu, setNotifyMenu] = useState(null);
  const [groupMenu, setGroupMenu] = useState(null);
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState(loadCollapsedGroups);
  const [dragServerId, setDragServerId] = useState(null);
  const [dropGroup, setDropGroup] = useState(null); // group id, 'none', or null
  const menuRef = useRef(null);
  const clickTimerRef = useRef(null);
  const dragJustEndedRef = useRef(false);
  const dragRef = useRef(null);

  useEffect(() => () => {
    clearTimeout(clickTimerRef.current);
    dragRef.current = null;
    window.removeEventListener('pointermove', onServerPointerMove);
    window.removeEventListener('pointerup', finishServerDrag);
    window.removeEventListener('pointercancel', cancelServerDrag);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notifyMenu && !groupMenu) return undefined;
    const onDown = (e) => {
      // A right-click that opened the menu must not close it again.
      if (e.button === 2) return;
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setNotifyMenu(null);
        setGroupMenu(null);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setNotifyMenu(null);
        setGroupMenu(null);
      }
    };
    const close = () => {
      setNotifyMenu(null);
      setGroupMenu(null);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [notifyMenu, groupMenu]);

  // Close a menu if its server or group disappears.
  useEffect(() => {
    if (notifyMenu && !servers.some((s) => s.id === notifyMenu.server.id)) setNotifyMenu(null);
    if (groupMenu?.group && !groups.some((g) => g.id === groupMenu.group.id)) setGroupMenu(null);
  }, [servers, groups, notifyMenu, groupMenu]);

  function openNotifyMenu(server, x, y) {
    clearTimeout(clickTimerRef.current);
    setGroupMenu(null);
    const pos = clampPop(x, y, 260, 450);
    setNotifyMenu({ server, ...pos });
  }

  function openGroupEdit(group, x, y) {
    setNotifyMenu(null);
    const pos = clampPop(x, y, 250, 230);
    setGroupMenu({ kind: 'edit', group, ...pos, name: group.name, color: group.color });
  }

  function openGroupCreate(x, y, serverId = null) {
    setNotifyMenu(null);
    const pos = clampPop(x, y, 250, 220);
    setGroupMenu({ kind: 'create', serverId, ...pos, name: '', color: GROUP_COLORS[0] });
  }

  async function pickMode(mode) {
    if (!notifyMenu || saving) return;
    setSaving(true);
    try {
      const ok = await onSetNotification?.(notifyMenu.server.id, mode);
      if (ok !== false) setNotifyMenu(null);
    } finally {
      setSaving(false);
    }
  }

  async function assignGroup(serverId, groupId) {
    if (saving) return;
    setSaving(true);
    try {
      const ok = await onSetServerGroup?.(serverId, groupId);
      if (ok !== false) setNotifyMenu(null);
    } finally {
      setSaving(false);
    }
  }

  async function saveGroup(e) {
    e.preventDefault();
    if (!groupMenu || saving || !groupMenu.name.trim()) return;
    setSaving(true);
    try {
      if (groupMenu.kind === 'create') {
        const group = await onCreateGroup?.(groupMenu.name.trim(), groupMenu.color);
        if (group && groupMenu.serverId) await onSetServerGroup?.(groupMenu.serverId, group.id);
      } else {
        await onUpdateGroup?.(groupMenu.group.id, { name: groupMenu.name.trim(), color: groupMenu.color });
      }
      setGroupMenu(null);
    } finally {
      setSaving(false);
    }
  }

  async function deleteGroup() {
    if (!groupMenu?.group || saving) return;
    setSaving(true);
    try {
      await onDeleteGroup?.(groupMenu.group.id);
      setGroupMenu(null);
    } finally {
      setSaving(false);
    }
  }

  function toggleGroup(id) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem('rovlo_collapsed_groups', JSON.stringify([...next]));
      } catch {}
      return next;
    });
  }

  const groupIds = new Set(groups.map((g) => g.id));
  const groupedServers = new Map();
  const ungrouped = [];
  for (const server of servers) {
    const gid = server.groupId || groups.find((g) => g.serverIds.includes(server.id))?.id;
    if (gid && groupIds.has(gid)) {
      if (!groupedServers.has(gid)) groupedServers.set(gid, []);
      groupedServers.get(gid).push(server);
    } else {
      ungrouped.push(server);
    }
  }

  // Drag a server icon with the mouse and drop it on a group, or outside all groups.
  // This uses pointer events, so it works even though the icon is a button.
  function dropTargetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !el.closest) return null;
    const grp = el.closest('.rail-group');
    if (grp && grp.dataset.groupId) {
      const groupId = Number(grp.dataset.groupId);
      return { groupId, key: groupId };
    }
    if (el.closest('.rail-ungrouped')) return { groupId: null, key: 'none' };
    return null;
  }

  function onServerPointerMove(e) {
    const start = dragRef.current;
    if (!start) return;
    if (!start.active) {
      if (Math.hypot(e.clientX - start.startX, e.clientY - start.startY) < 6) return;
      start.active = true;
      clearTimeout(clickTimerRef.current);
      dragJustEndedRef.current = true;
      setNotifyMenu(null);
      setGroupMenu(null);
      setDragServerId(start.serverId);
    }
    e.preventDefault();
    const target = dropTargetAt(e.clientX, e.clientY);
    const key = target ? target.key : null;
    setDropGroup((cur) => (cur === key ? cur : key));
  }

  async function finishServerDrag(e) {
    const start = dragRef.current;
    dragRef.current = null;
    window.removeEventListener('pointermove', onServerPointerMove);
    window.removeEventListener('pointerup', finishServerDrag);
    window.removeEventListener('pointercancel', cancelServerDrag);
    if (!start || !start.active) return;
    e.preventDefault();
    const target = dropTargetAt(e.clientX, e.clientY);
    setDragServerId(null);
    setDropGroup(null);
    setTimeout(() => {
      dragJustEndedRef.current = false;
    }, 150);
    if (!target) return;
    const currentGroupId =
      groups.find((g) => g.serverIds?.includes(start.serverId))?.id || servers.find((s) => s.id === start.serverId)?.groupId || null;
    if (currentGroupId === target.groupId) return;
    await onSetServerGroup?.(start.serverId, target.groupId);
  }

  function cancelServerDrag() {
    dragRef.current = null;
    window.removeEventListener('pointermove', onServerPointerMove);
    window.removeEventListener('pointerup', finishServerDrag);
    window.removeEventListener('pointercancel', cancelServerDrag);
    setDragServerId(null);
    setDropGroup(null);
    setTimeout(() => {
      dragJustEndedRef.current = false;
    }, 150);
  }

  function startServerDrag(e, server) {
    // Right-click opens the notification menu at once, without waiting for the context-menu event.
    if (e.pointerType === 'mouse' && e.button === 2) {
      e.preventDefault();
      openNotifyMenu(server, e.clientX, e.clientY);
      return;
    }
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    clearTimeout(clickTimerRef.current);
    dragRef.current = { serverId: server.id, startX: e.clientX, startY: e.clientY, active: false };
    window.addEventListener('pointermove', onServerPointerMove);
    window.addEventListener('pointerup', finishServerDrag);
    window.addEventListener('pointercancel', cancelServerDrag);
  }

  const renderServer = (server) => {
    const unread = unreadByServer[server.id] || 0;
    return (
      <div
        key={server.id}
        className={`rail-item ${currentServerId === server.id ? 'active' : ''} ${dragServerId === server.id ? 'dragging' : ''}`}
        onPointerDown={(e) => startServerDrag(e, server)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!notifyMenu || notifyMenu.server.id !== server.id) openNotifyMenu(server, e.clientX, e.clientY);
        }}
      >
        <span className="rail-pill" />
        <button
          type="button"
          className="rail-btn"
          onClick={() => {
            if (dragJustEndedRef.current) return;
            clearTimeout(clickTimerRef.current);
            clickTimerRef.current = setTimeout(() => onSelectServer(server.id), 200);
          }}
          onDoubleClick={(e) => openNotifyMenu(server, e.clientX, e.clientY)}
          title={`${server.name} · drag onto a group · right-click or double-click for notifications and groups`}
          aria-label={server.name}
          aria-current={currentServerId === server.id}
        >
          <ServerIcon server={server} size={48} />
          {unread > 0 && (
            <span className="rail-unread" aria-label={`${unread} unread messages`}>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </div>
    );
  };

  return (
    <nav className="server-rail" aria-label="Servers">
      <div className={`rail-item ${currentServerId == null ? 'active' : ''}`}>
        <span className="rail-pill" />
        <button
          type="button"
          className={`rail-btn rail-home ${homeLogo.seasonal ? 'seasonal' : ''}`}
          onClick={onGoHome}
          title="Home · Friends & Direct Messages"
          aria-label="Home"
        >
          <Logo size={homeLogo.seasonal ? 44 : 28} />
          {pendingCount > 0 && <span className="rail-badge">{pendingCount > 9 ? '9+' : pendingCount}</span>}
        </button>
      </div>
      <div className="rail-divider" />
      <div className="rail-scroll">
        {groups.map((group) => {
          const list = groupedServers.get(group.id) || [];
          const isCollapsed = collapsed.has(group.id);
          return (
            <div
              className={`rail-group ${dropGroup === group.id ? 'drag-over' : ''}`}
              key={group.id}
              data-group-id={group.id}
              style={{ '--group-color': group.color }}
            >
              <button
                type="button"
                className="rail-group-head"
                onClick={() => toggleGroup(group.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openGroupEdit(group, e.clientX, e.clientY);
                }}
                onDoubleClick={(e) => openGroupEdit(group, e.clientX, e.clientY)}
                title={`${group.name} · right-click or double-click to edit`}
                aria-expanded={!isCollapsed}
              >
                <span className="rail-group-dot" style={{ background: group.color }} />
                <span className="rail-group-name" style={{ color: group.color }}>{group.name}</span>
                <ChevronRight size={11} className={`rail-group-chevron ${isCollapsed ? '' : 'open'}`} />
              </button>
              {!isCollapsed && <div className="rail-group-servers">{list.map(renderServer)}</div>}
            </div>
          );
        })}
        <div className={`rail-ungrouped ${dropGroup === 'none' ? 'drag-over' : ''}`}>
          {ungrouped.map(renderServer)}
          {dragServerId && (
            <span className="rail-ungrouped-hint">{ungrouped.length === 0 ? 'Drop here for no group' : 'No group'}</span>
          )}
        </div>
        <div className="rail-item">
          <span className="rail-pill" />
          <button type="button" className="rail-btn rail-add" onClick={onCreateServer} title="Create a server" aria-label="Create a server">
            <Plus size={22} />
          </button>
        </div>
        <div className="rail-item">
          <span className="rail-pill" />
          <button type="button" className="rail-btn rail-add" onClick={onJoinServer} title="Join a server with an invite code" aria-label="Join a server">
            <Compass size={21} />
          </button>
        </div>
        <div className="rail-item">
          <span className="rail-pill" />
          <button
            type="button"
            className="rail-btn rail-add rail-add-group"
            onClick={(e) => openGroupCreate(e.clientX, e.clientY)}
            title="Make a server group"
            aria-label="Make a server group"
          >
            <FolderPlus size={21} />
          </button>
        </div>
      </div>

      {notifyMenu &&
        createPortal(
          <div
            className="server-notify-popover"
            ref={menuRef}
            style={{ left: notifyMenu.left, top: notifyMenu.top }}
            role="dialog"
            aria-label={`Settings for ${notifyMenu.server.name}`}
          >
            <div className="server-notify-head">{notifyMenu.server.name}</div>
            <div className="server-notify-sub">Notify me about</div>
            {SERVER_NOTIFY_OPTIONS.map((o) => {
              const active = (notifyMenu.server.notificationMode || 'all') === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  className={`server-notify-option ${active ? 'active' : ''}`}
                  onClick={() => pickMode(o.value)}
                  disabled={saving}
                  aria-pressed={active}
                >
                  {o.label}
                </button>
              );
            })}
            <div className="server-notify-divider" />
            <div className="server-notify-sub">Server group</div>
            <div className="server-group-picks">
              <button
                type="button"
                className={`server-notify-option ${!groups.some((g) => g.serverIds.includes(notifyMenu.server.id)) ? 'active' : ''}`}
                onClick={() => assignGroup(notifyMenu.server.id, null)}
                disabled={saving}
              >
                No group
              </button>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`server-notify-option ${g.serverIds.includes(notifyMenu.server.id) ? 'active' : ''}`}
                  onClick={() => assignGroup(notifyMenu.server.id, g.id)}
                  disabled={saving}
                >
                  <span className="group-color-dot" style={{ background: g.color }} /> {g.name}
                </button>
              ))}
              <button
                type="button"
                className="server-notify-option server-group-new"
                onClick={(e) => openGroupCreate(e.clientX, e.clientY, notifyMenu.server.id)}
                disabled={saving}
              >
                <FolderPlus size={14} /> New group…
              </button>
            </div>
            <div className="server-notify-hint">Drag a server icon onto a group to put it there. Only mentions means you get a sound when a message has &lt;@your name&gt; or @your username.</div>
          </div>,
          document.body,
        )}

      {groupMenu &&
        createPortal(
          <form
            className="server-notify-popover server-group-popover"
            ref={menuRef}
            style={{ left: groupMenu.left, top: groupMenu.top }}
            onSubmit={saveGroup}
            role="dialog"
            aria-label={groupMenu.kind === 'create' ? 'New server group' : 'Edit server group'}
          >
            <div className="server-notify-head">{groupMenu.kind === 'create' ? 'New group' : 'Edit group'}</div>
            <input
              className="group-input"
              autoFocus
              value={groupMenu.name}
              onChange={(e) => setGroupMenu((m) => ({ ...m, name: e.target.value }))}
              placeholder="Group name"
              maxLength={24}
              aria-label="Group name"
            />
            <div className="server-notify-sub">Colour</div>
            <div className="group-swatches">
              {GROUP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`group-swatch ${groupMenu.color === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setGroupMenu((m) => ({ ...m, color: c }))}
                  aria-label={`Use colour ${c}`}
                />
              ))}
            </div>
            <div className="group-popover-actions">
              {groupMenu.kind === 'edit' && (
                <button type="button" className="btn btn-danger-ghost btn-sm" onClick={deleteGroup} disabled={saving}>
                  Delete
                </button>
              )}
              <span className="group-popover-spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGroupMenu(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!groupMenu.name.trim() || saving}>
                {groupMenu.kind === 'create' ? 'Create' : 'Save'}
              </button>
            </div>
          </form>,
          document.body,
        )}
    </nav>
  );
}

function UserPanel({ user, presence, presenceReady, onOpenSettings, onOpenProfile, voice, voiceInfo, onToggleMute, onToggleDeafen, onLeaveVoice }) {
  const muted = !!(voice?.muted || voice?.deafened);
  return (
    <div className="user-panel">
      {voice && (
        <div className="voice-connect">
          <div className="voice-connect-info">
            <Signal size={16} className="voice-connect-signal" />
            <div className="voice-connect-text">
              <span className="voice-connect-title">Voice connected</span>
              <span className="voice-connect-sub">{voiceInfo ? `${voiceInfo.channelName} / ${voiceInfo.serverName}` : 'Voice channel'}</span>
            </div>
          </div>
          <div className="voice-connect-actions">
            <button type="button" className={`icon-btn voice-btn ${muted ? 'is-danger' : ''}`} onClick={onToggleMute} title={voice.muted ? 'Unmute microphone' : 'Mute microphone'} aria-label={voice.muted ? 'Unmute microphone' : 'Mute microphone'}>
              {muted ? <MicOff size={17} /> : <Mic size={17} />}
            </button>
            <button type="button" className={`icon-btn voice-btn ${voice.deafened ? 'is-danger' : ''}`} onClick={onToggleDeafen} title={voice.deafened ? 'Undeafen' : 'Deafen'} aria-label={voice.deafened ? 'Undeafen' : 'Deafen'}>
              {voice.deafened ? <HeadphoneOff size={17} /> : <Headphones size={17} />}
            </button>
            <button type="button" className="icon-btn voice-btn is-hangup" onClick={onLeaveVoice} title="Disconnect from voice" aria-label="Disconnect from voice">
              <PhoneOff size={17} />
            </button>
          </div>
        </div>
      )}
      <div className="user-row">
        <button type="button" className="user-id" onClick={() => onOpenProfile(user.id)} title="View your profile">
          <Avatar user={user} size={34} showStatus presence={presence} presenceReady={presenceReady} />
          <span className="user-meta">
            <span className="user-name">{user.displayName}</span>
            <span className="user-sub">{user.customStatus || `@${user.username}`}</span>
          </span>
        </button>
        <button type="button" className="icon-btn user-gear" onClick={() => onOpenSettings('profile')} title="Settings" aria-label="Settings">
          <Settings size={18} />
        </button>
      </div>
    </div>
  );
}

export function HomeSidebar({
  user,
  presence,
  presenceReady,
  friendsData,
  dms,
  selectedDmId,
  onOpenFriends,
  onSelectDm,
  onNewGroup,
  onOpenSettings,
  onOpenProfile,
  voice,
  voiceInfo,
  onToggleMute,
  onToggleDeafen,
  onLeaveVoice,
}) {
  const pending = friendsData?.incoming?.length || 0;
  const friendsActive = selectedDmId == null;
  return (
    <aside className="sidebar">
      <div className="sidebar-header home-header">
        <div className="home-title">
          <Logo size={25} />
          <span>Halune</span>
        </div>
      </div>

      <div className="sidebar-scroll">
        <button type="button" className={`home-nav ${friendsActive ? 'active' : ''}`} onClick={onOpenFriends}>
          <Users size={18} />
          <span>Friends</span>
          {pending > 0 && <span className="count-pill">{pending}</span>}
        </button>

        <div className="sidebar-section-title">
          <span>Direct Messages</span>
          <button type="button" className="dm-add-group" onClick={onNewGroup} title="New group chat" aria-label="New group chat">
            <Plus size={14} /> Group
          </button>
        </div>

        {dms.length === 0 && (
          <div className="sidebar-empty">
            No conversations yet.
            <br />
            Add a friend, then say hi or make a group chat.
          </div>
        )}

        <div className="dm-list">
          {dms.map((dm) => (
            <button
              type="button"
              key={dm.id}
              className={`dm-row ${dm.id === selectedDmId ? 'active' : ''}`}
              onClick={() => onSelectDm(dm.id)}
              title={dm.isGroup ? `${dm.name} · ${dm.members?.length || 0} members` : dm.other.displayName}
            >
              {dm.isGroup ? (
                <ServerIcon server={{ name: dm.name, iconColor: dm.iconColor, iconValue: dm.iconValue }} size={32} />
              ) : (
                <Avatar user={dm.other} size={32} showStatus presence={presence} presenceReady={presenceReady} />
              )}
              <span className="dm-row-text">
                <span className="dm-row-name">
                  {dm.isGroup ? dm.name : dm.other.displayName}
                  {dm.muted && <BellOff size={13} className="dm-muted-icon" aria-label="Muted" />}
                </span>
                <span className="dm-row-sub">
                  {dm.lastMessage
                    ? dm.lastMessage.content || 'Sent an image'
                    : dm.isGroup
                      ? `${dm.members?.length || 0} members`
                      : dm.other.customStatus || `@${dm.other.username}`}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <UserPanel
        user={user}
        presence={presence}
        presenceReady={presenceReady}
        onOpenSettings={onOpenSettings}
        onOpenProfile={onOpenProfile}
        voice={voice}
        voiceInfo={voiceInfo}
        onToggleMute={onToggleMute}
        onToggleDeafen={onToggleDeafen}
        onLeaveVoice={onLeaveVoice}
      />
    </aside>
  );
}

function groupChannels(channels) {
  const sorted = [...channels].sort((a, b) => a.position - b.position || a.id - b.id);
  const groups = new Map();
  const push = (label, ch) => {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(ch);
  };
  for (const ch of sorted) {
    if (!ch.category) push(ch.type === 'text' ? 'Text Channels' : 'Voice Channels', ch);
  }
  for (const ch of sorted) {
    if (ch.category) push(ch.category, ch);
  }
  return [...groups.entries()].map(([name, list]) => ({ name, channels: list }));
}

export function ServerSidebar({
  server,
  user,
  presence,
  presenceReady,
  selectedChannelId,
  onSelectChannel,
  onOpenChannelModal,
  onOpenServerSettings,
  onOpenInvite,
  onOpenAppDirectory,
  onLeaveServer,
  onReorderChannels,
  voiceStates,
  onOpenSettings,
  onOpenProfile,
  voice,
  voiceInfo,
  onToggleMute,
  onToggleDeafen,
  onLeaveVoice,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const sorted = [...server.channels].sort((a, b) => a.position - b.position || a.id - b.id);
  const groups = groupChannels(server.channels);
  const perms = server.myPermissions || [];
  const can = (p) => !!server.isOwner || perms.includes(p);
  const canChannels = can('manageChannels');

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Close the menu if the server changes.
  useEffect(() => setMenuOpen(false), [server.id]);

  const move = (channel, delta) => {
    const idx = sorted.findIndex((c) => c.id === channel.id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= sorted.length) return;
    const ids = sorted.map((c) => c.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    onReorderChannels(ids);
  };

  const addDefaults = (groupName) => {
    if (groupName === 'Text Channels') return { defaultType: 'text', defaultCategory: '' };
    if (groupName === 'Voice Channels') return { defaultType: 'voice', defaultCategory: '' };
    const group = groups.find((g) => g.name === groupName);
    return { defaultType: group?.channels[0]?.type || 'text', defaultCategory: groupName };
  };

  const closeMenu = () => setMenuOpen(false);

  return (
    <aside className="sidebar">
      <div className="sidebar-header server-header" ref={menuRef}>
        <button type="button" className="server-title" onClick={() => setMenuOpen((v) => !v)} title="Server menu" aria-haspopup="menu" aria-expanded={menuOpen}>
          <ServerIcon server={server} size={28} />
          <span className="server-title-name">{server.name}</span>
          <ChevronDown size={16} className={`server-title-chevron ${menuOpen ? 'open' : ''}`} />
        </button>
        <button type="button" className="icon-btn" onClick={onOpenInvite} title="Invite people" aria-label="Invite people">
          <UserPlus size={18} />
        </button>
        {menuOpen && (
          <div className="server-menu" role="menu" aria-label={`${server.name} menu`}>
            <div className="server-menu-head">{server.name}</div>
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onOpenInvite?.(); }}>
              <UserPlus size={17} /> Invite to Server
            </button>
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onOpenServerSettings?.(); }}>
              <Settings size={17} /> Server Settings
            </button>
            {canChannels && (
              <button type="button" role="menuitem" onClick={() => { closeMenu(); onOpenChannelModal(null, { defaultType: 'text', defaultCategory: '' }); }}>
                <Plus size={17} /> Create Channel
              </button>
            )}
            {canChannels && (
              <button type="button" role="menuitem" onClick={() => { closeMenu(); onOpenChannelModal(null, { defaultType: 'text', defaultCategory: '', categoryMode: true }); }}>
                <FolderPlus size={17} /> Create Category
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onOpenAppDirectory?.(); }}>
              <Bot size={17} /> App Directory
            </button>
            <div className="server-menu-divider" />
            {!server.isOwner && (
              <button type="button" role="menuitem" className="danger" onClick={() => { closeMenu(); onLeaveServer?.(); }}>
                <LogOut size={17} /> Leave Server
              </button>
            )}
          </div>
        )}
      </div>

      <div className="sidebar-scroll">
        {groups.map((group) => {
          const add = addDefaults(group.name);
          return (
            <div className="channel-group" key={group.name}>
              <div className="channel-group-head">
                <span>{group.name}</span>
                {canChannels && (
                  <button type="button" className="channel-group-add" onClick={() => onOpenChannelModal(null, add)} title={`Create a channel in ${group.name}`} aria-label={`Create a channel in ${group.name}`}>
                    <Plus size={15} />
                  </button>
                )}
              </div>
              {group.channels.map((channel) => {
                const idx = sorted.findIndex((c) => c.id === channel.id);
                const active = selectedChannelId === channel.id;
                const voicePeople = channel.type === 'voice' ? voiceStates?.[channel.id] || [] : [];
                return (
                  <div key={channel.id}>
                    <div className={`channel-row ${active ? 'active' : ''}`}>
                      <button type="button" className="channel-main" onClick={() => onSelectChannel(channel)} title={channel.name}>
                        <span className="channel-icon">{channel.type === 'voice' ? <Volume2 size={18} /> : <Hash size={18} />}</span>
                        <span className="channel-name">{channel.name}</span>
                      </button>
                      {canChannels && (
                        <div className="channel-actions">
                          <button type="button" onClick={() => move(channel, -1)} disabled={idx <= 0} title="Move channel up" aria-label="Move channel up">
                            <ArrowUp size={13} />
                          </button>
                          <button type="button" onClick={() => move(channel, 1)} disabled={idx >= sorted.length - 1} title="Move channel down" aria-label="Move channel down">
                            <ArrowDown size={13} />
                          </button>
                          <button type="button" onClick={() => onOpenChannelModal(channel)} title="Edit channel" aria-label="Edit channel">
                            <Pencil size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                    {voicePeople.length > 0 && (
                      <div className="voice-member-list">
                        {voicePeople.map((p) => (
                          <div className="voice-member" key={p.socketId || p.userId}>
                            <Avatar user={p.user} size={20} />
                            <span className="voice-member-name">{p.user.displayName}</span>
                            {(p.muted || p.deafened) && <MicOff size={12} className="voice-member-muted" />}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}

        {canChannels && (
          <button type="button" className="channel-add-link" onClick={() => onOpenChannelModal(null, { defaultType: 'text', defaultCategory: '' })}>
            <Plus size={15} /> Add a channel
          </button>
        )}

        <div className="server-meta">
          <Shield size={13} />
          <span>
            {server.memberCount} member{server.memberCount === 1 ? '' : 's'} · {server.isOwner ? 'You own this server' : 'Invite code: ' + server.inviteCode}
          </span>
        </div>
      </div>

      <UserPanel
        user={user}
        presence={presence}
        presenceReady={presenceReady}
        onOpenSettings={onOpenSettings}
        onOpenProfile={onOpenProfile}
        voice={voice}
        voiceInfo={voiceInfo}
        onToggleMute={onToggleMute}
        onToggleDeafen={onToggleDeafen}
        onLeaveVoice={onLeaveVoice}
      />
    </aside>
  );
}
