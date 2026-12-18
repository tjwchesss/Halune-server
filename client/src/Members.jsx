import { Crown } from 'lucide-react';
import { Avatar, getPresence } from './ui.jsx';

export default function MemberList({ members, ownerId, roles = [], presence, presenceReady, onOpenProfile }) {
  const online = [];
  const offline = [];
  for (const m of members || []) {
    const status = getPresence(m, presence, presenceReady);
    const item = { ...m, _status: status };
    if (status === 'offline') offline.push(item);
    else online.push(item);
  }
  const sorter = (a, b) => {
    const ao = a.id === ownerId ? 0 : 1;
    const bo = b.id === ownerId ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return (a.displayName || a.username).localeCompare(b.displayName || b.username);
  };
  online.sort(sorter);
  offline.sort(sorter);

  // The role with the highest position sets the member's name color.
  const topRole = (member) => {
    const ids = member.roleIds || [];
    let best = null;
    for (const role of roles || []) {
      if (!ids.includes(role.id)) continue;
      if (!best || (role.position ?? 0) >= (best.position ?? 0)) best = role;
    }
    return best;
  };

  const renderRow = (m) => {
    const role = topRole(m);
    const color = m.nameColor || role?.color || undefined;
    return (
      <button type="button" key={m.id} className={`member-row ${m._status === 'offline' ? 'is-offline' : ''}`} onClick={() => onOpenProfile?.(m.id)} title={`View ${m.displayName}'s profile`}>
        <Avatar user={m} size={32} showStatus presence={presence} presenceReady={presenceReady} />
        <span className="member-meta">
          <span className="member-name" style={color ? { color } : undefined}>
            {m.displayName}
            {m.id === ownerId && <Crown size={12} className="owner-crown" aria-label="Server owner" />}
          </span>
          {role && <span className="member-role-tag">{role.name}</span>}
          {m.customStatus && <span className="member-sub">{m.customStatus}</span>}
        </span>
      </button>
    );
  };

  return (
    <aside className="member-list" aria-label="Members">
      <div className="member-scroll">
        {online.length > 0 && (
          <div className="member-group">
            <div className="member-heading">Online — {online.length}</div>
            {online.map(renderRow)}
          </div>
        )}
        {offline.length > 0 && (
          <div className="member-group">
            <div className="member-heading">Offline — {offline.length}</div>
            {offline.map(renderRow)}
          </div>
        )}
      </div>
    </aside>
  );
}
