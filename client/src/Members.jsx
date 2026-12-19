import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crown } from 'lucide-react';
import { Avatar, getPresence, ServerTagBadge } from './ui.jsx';

export default function MemberList({ serverId, members, ownerId, roles = [], presence, presenceReady, onOpenProfile, onSaveNickname, notify }) {
  const [editor, setEditor] = useState(null);
  const [saving, setSaving] = useState(false);
  const editorRef = useRef(null);
  const clickTimerRef = useRef(null);

  useEffect(() => () => clearTimeout(clickTimerRef.current), []);

  useEffect(() => {
    if (!editor) return undefined;
    const onDown = (e) => {
      if (editorRef.current && !editorRef.current.contains(e.target)) setEditor(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setEditor(null);
    };
    const close = () => setEditor(null);
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [editor]);

  function openEditor(member, x, y) {
    clearTimeout(clickTimerRef.current);
    const width = 280;
    const height = 190;
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    setEditor({ member, value: member.nickname || '', x: left, y: top });
  }

  async function saveNickname(valueOverride) {
    if (!editor || saving) return;
    const nickname = (valueOverride ?? editor.value).trim();
    setSaving(true);
    try {
      await onSaveNickname?.(serverId, editor.member.id, nickname);
      notify?.(
        nickname ? `Nickname saved for ${editor.member.username}. Only you can see it.` : `Nickname cleared for ${editor.member.username}.`,
        'success',
      );
      setEditor(null);
    } catch (err) {
      notify?.(err.message || 'Could not save that nickname.', 'error');
    } finally {
      setSaving(false);
    }
  }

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
      <button
        type="button"
        key={m.id}
        className={`member-row ${m._status === 'offline' ? 'is-offline' : ''}`}
        onClick={() => {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = setTimeout(() => onOpenProfile?.(m.id), 220);
        }}
        onDoubleClick={(e) => openEditor(m, e.clientX, e.clientY)}
        onContextMenu={(e) => {
          e.preventDefault();
          openEditor(m, e.clientX, e.clientY);
        }}
        title={`View ${m.displayName}'s profile. Right-click or double-click to set a nickname.`}
      >
        <Avatar user={m} size={32} showStatus presence={presence} presenceReady={presenceReady} />
        <span className="member-meta">
          <span className="member-name" style={color ? { color } : undefined}>
            {m.displayName}
            {m.serverTag && <ServerTagBadge tag={m.serverTag} />}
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
      {editor &&
        createPortal(
          <div
            className="nick-editor"
            ref={editorRef}
            style={{ left: editor.x, top: editor.y }}
            role="dialog"
            aria-label={`Nickname for ${editor.member.username}`}
          >
            <div className="nick-editor-title">Nickname for {editor.member.username}</div>
            <p className="nick-editor-hint">Only you can see this nickname.</p>
            <input
              type="text"
              className="text-input"
              value={editor.value}
              onChange={(e) => setEditor((cur) => (cur ? { ...cur, value: e.target.value } : cur))}
              maxLength={32}
              placeholder={editor.member.displayName || editor.member.username}
              aria-label={`Nickname for ${editor.member.username}`}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveNickname();
                }
              }}
            />
            <div className="nick-editor-actions">
              {editor.member.nickname && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveNickname('')} disabled={saving}>
                  Clear
                </button>
              )}
              <span className="flex-spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditor(null)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => saveNickname()} disabled={saving}>
                Save
              </button>
            </div>
          </div>,
          document.body,
        )}
    </aside>
  );
}
