import { useState } from 'react';
import { ArrowLeft, Users, Inbox, UserPlus, Check, X, MessageSquare, UserMinus, Send, Loader2, WifiOff, Bell, BellOff } from 'lucide-react';
import { api } from './api.js';
import { Avatar, Spinner, getPresence, STATUS_META } from './ui.jsx';

export default function FriendsView({ user, friendsData, presence, presenceReady, onOpenProfile, onMessage, onRefresh, onToggleMuteFriends, confirmAction, notify, onBack }) {
  const [tab, setTab] = useState('online');
  const [username, setUsername] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addResult, setAddResult] = useState(null); // { kind: 'ok' | 'error', text }
  const [busyId, setBusyId] = useState(null);

  const friends = friendsData?.friends || [];
  const incoming = friendsData?.incoming || [];
  const outgoing = friendsData?.outgoing || [];
  const pendingCount = incoming.length + outgoing.length;

  const withStatus = friends.map((f) => ({ ...f, statusNow: getPresence(f.user, presence, presenceReady) }));
  const onlineFriends = withStatus.filter((f) => f.statusNow !== 'offline');

  async function addFriend(e) {
    e.preventDefault();
    const name = username.trim();
    if (!name || addBusy) return;
    setAddBusy(true);
    setAddResult(null);
    try {
      const res = await api.post('/api/friends/requests', { username: name });
      await onRefresh();
      setAddResult({
        kind: 'ok',
        text: res.status === 'accepted' ? `You and ${name} are now friends. Say hi!` : `Friend request sent to ${name}.`,
      });
      setUsername('');
    } catch (err) {
      setAddResult({ kind: 'error', text: err.message || 'Could not send the friend request.' });
    } finally {
      setAddBusy(false);
    }
  }

  async function act(id, fn, successText) {
    setBusyId(id);
    try {
      await fn();
      await onRefresh();
      if (successText) notify?.(successText, 'success');
    } catch (err) {
      notify?.(err.message || 'Something went wrong.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  function removeFriend(f) {
    confirmAction?.({
      title: `Remove ${f.user.displayName}?`,
      message: 'You will no longer be friends. Your direct message history stays, but new messages need a new friend request.',
      confirmLabel: 'Remove friend',
      danger: true,
      onConfirm: () => act(`rm-${f.user.id}`, () => api.del(`/api/friends/${f.user.id}`), `${f.user.displayName} was removed from your friends.`),
    });
  }

  function FriendRow({ f, showRemove = true }) {
    const status = f.statusNow;
    return (
      <div className="friend-row">
        <button type="button" className="friend-main" onClick={() => onOpenProfile?.(f.user.id)}>
          <Avatar user={f.user} size={42} showStatus presence={presence} presenceReady={presenceReady} />
          <span className="friend-text">
            <span className="friend-name">{f.user.displayName}</span>
            <span className="friend-sub">
              {f.user.customStatus || `@${f.user.username}`}
              {status && status !== 'offline' ? <span className="friend-status-inline"> · {STATUS_META[status]?.label}</span> : null}
            </span>
          </span>
        </button>
        <div className="friend-actions">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => onMessage?.(f.user)} title={`Message ${f.user.displayName}`}>
            <MessageSquare size={16} /> Message
          </button>
          {showRemove && (
            <button type="button" className="icon-btn friend-remove" onClick={() => removeFriend(f)} title="Remove friend" aria-label={`Remove ${f.user.displayName}`}>
              <UserMinus size={17} />
            </button>
          )}
        </div>
      </div>
    );
  }

  function Empty({ icon: Icon, title, text, action }) {
    return (
      <div className="friends-empty">
        <div className="friends-empty-icon">
          <Icon size={28} />
        </div>
        <h3>{title}</h3>
        <p>{text}</p>
        {action}
      </div>
    );
  }

  const tabs = [
    { key: 'online', label: 'Online', count: onlineFriends.length },
    { key: 'all', label: 'All', count: friends.length },
    { key: 'pending', label: 'Pending', count: pendingCount },
    { key: 'add', label: 'Add Friend', icon: UserPlus },
  ];

  return (
    <div className="friends-view">
      <header className="friends-header">
        <div className="friends-heading">
          {onBack && (
            <button type="button" className="icon-btn mobile-back-btn" onClick={onBack} aria-label="Back to the list" title="Back">
              <ArrowLeft size={20} />
            </button>
          )}
          <Users size={24} />
          <h2>Friends</h2>
        </div>
        <button
          type="button"
          className={`btn btn-soft btn-sm friends-mute-btn ${user?.muteFriendNotifications ? 'active' : ''}`}
          onClick={() => onToggleMuteFriends?.()}
          title={user?.muteFriendNotifications ? 'Turn friend message notifications back on' : 'Mute notifications for direct messages from friends'}
          aria-pressed={!!user?.muteFriendNotifications}
        >
          {user?.muteFriendNotifications ? <BellOff size={16} /> : <Bell size={16} />}
          <span>{user?.muteFriendNotifications ? 'Friend alerts off' : 'Mute friend alerts'}</span>
        </button>
        <div className="friends-tabs" role="tablist" aria-label="Friends sections">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`friends-tab ${tab === t.key ? 'active' : ''} ${t.key === 'add' ? 'friends-tab-add' : ''}`} onClick={() => setTab(t.key)}>
              {t.icon ? <t.icon size={16} /> : t.label}
              {t.icon ? <span className="friends-tab-icon-label">{t.label}</span> : null}
              {t.count !== undefined && t.count > 0 && <span className="friends-tab-count">{t.count}</span>}
            </button>
          ))}
        </div>
      </header>

      <div className="friends-body">
        <div className="friends-inner">
          {tab === 'online' && (
            <>
              <div className="friends-section-label">
                Online — {onlineFriends.length}
              </div>
              {onlineFriends.length === 0 ? (
                <Empty
                  icon={WifiOff}
                  title="No one is around right now"
                  text={friends.length === 0 ? 'Add a friend by username to start chatting and calling.' : 'Your friends are offline. Check the All tab to see everyone.'}
                  action={
                    <button type="button" className="btn btn-primary" onClick={() => setTab(friends.length === 0 ? 'add' : 'all')}>
                      {friends.length === 0 ? <UserPlus size={17} /> : <Users size={17} />}
                      {friends.length === 0 ? 'Add a friend' : 'View all friends'}
                    </button>
                  }
                />
              ) : (
                <div className="friend-list">{onlineFriends.map((f) => <FriendRow key={f.friendshipId} f={f} />)}</div>
              )}
            </>
          )}

          {tab === 'all' && (
            <>
              <div className="friends-section-label">All friends — {friends.length}</div>
              {friends.length === 0 ? (
                <Empty
                  icon={Users}
                  title="Your friends list is empty"
                  text="Find people you know by their Halune username. Once they accept, you can DM and call each other."
                  action={
                    <button type="button" className="btn btn-primary" onClick={() => setTab('add')}>
                      <UserPlus size={17} /> Add a friend
                    </button>
                  }
                />
              ) : (
                <div className="friend-list">{[...withStatus].sort((a, b) => (a.statusNow === 'offline' ? 1 : 0) - (b.statusNow === 'offline' ? 1 : 0) || a.user.displayName.localeCompare(b.user.displayName)).map((f) => <FriendRow key={f.friendshipId} f={f} />)}</div>
              )}
            </>
          )}

          {tab === 'pending' && (
            <>
              <div className="friends-section-label">Incoming requests — {incoming.length}</div>
              {incoming.length === 0 ? (
                <div className="pending-empty">No incoming friend requests.</div>
              ) : (
                <div className="friend-list">
                  {incoming.map((r) => (
                    <div className="friend-row" key={r.friendshipId}>
                      <button type="button" className="friend-main" onClick={() => onOpenProfile?.(r.user.id)}>
                        <Avatar user={r.user} size={42} showStatus presence={presence} presenceReady={presenceReady} />
                        <span className="friend-text">
                          <span className="friend-name">{r.user.displayName}</span>
                          <span className="friend-sub">@{r.user.username} · wants to be friends</span>
                        </span>
                      </button>
                      <div className="friend-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === `acc-${r.friendshipId}`}
                          onClick={() => act(`acc-${r.friendshipId}`, () => api.post(`/api/friends/requests/${r.friendshipId}/accept`), `You and ${r.user.displayName} are now friends.`)}
                        >
                          {busyId === `acc-${r.friendshipId}` ? <Spinner size={14} /> : <Check size={16} />} Accept
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Decline request"
                          aria-label={`Decline request from ${r.user.displayName}`}
                          disabled={busyId === `dec-${r.friendshipId}`}
                          onClick={() => act(`dec-${r.friendshipId}`, () => api.post(`/api/friends/requests/${r.friendshipId}/decline`))}
                        >
                          <X size={17} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="friends-section-label friends-section-gap">Outgoing requests — {outgoing.length}</div>
              {outgoing.length === 0 ? (
                <div className="pending-empty">No outgoing requests.</div>
              ) : (
                <div className="friend-list">
                  {outgoing.map((r) => (
                    <div className="friend-row" key={r.friendshipId}>
                      <button type="button" className="friend-main" onClick={() => onOpenProfile?.(r.user.id)}>
                        <Avatar user={r.user} size={42} showStatus presence={presence} presenceReady={presenceReady} />
                        <span className="friend-text">
                          <span className="friend-name">{r.user.displayName}</span>
                          <span className="friend-sub">@{r.user.username} · request sent</span>
                        </span>
                      </button>
                      <div className="friend-actions">
                        <span className="pending-badge">Pending</span>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Cancel request"
                          aria-label={`Cancel request to ${r.user.displayName}`}
                          disabled={busyId === `can-${r.friendshipId}`}
                          onClick={() => act(`can-${r.friendshipId}`, () => api.del(`/api/friends/${r.user.id}`), 'Friend request cancelled.')}
                        >
                          <X size={17} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'add' && (
            <div className="add-friend-card">
              <div className="add-friend-icon">
                <UserPlus size={26} />
              </div>
              <h3>Add a friend</h3>
              <p>
                You can add friends with their Halune username. Your username is <strong>@{user.username}</strong>.
              </p>
              <form className="add-friend-form" onSubmit={addFriend}>
                <div className="add-friend-input-wrap">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setAddResult(null);
                    }}
                    placeholder="Enter a username"
                    maxLength={20}
                    autoCapitalize="none"
                    spellCheck="false"
                    autoFocus
                    aria-label="Friend's username"
                  />
                  <button type="submit" className={`btn btn-primary add-friend-send ${username.trim() ? 'ready' : ''}`} disabled={!username.trim() || addBusy}>
                    {addBusy ? <Loader2 size={17} className="spin" /> : <Send size={16} />}
                    {addBusy ? 'Sending…' : 'Send friend request'}
                  </button>
                </div>
              </form>
              {addResult && (
                <div className={`add-friend-result ${addResult.kind === 'ok' ? 'ok' : 'error'}`} role="status">
                  {addResult.text}
                </div>
              )}
              <div className="add-friend-tip">
                <Inbox size={15} /> Ask your friend to share the exact username they log in with. Usernames are not case-sensitive.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
