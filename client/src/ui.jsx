import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Maximize2, Minimize2, ScreenShare, ScreenShareOff, Volume2, Monitor } from 'lucide-react';
import { absoluteUrl } from './api.js';
import { logoForSeason } from './holidays.js';

/** Video element bound to a MediaStream. Used for screen-sharing previews. */
export function StreamVideo({ stream, muted = false, className = '', label, mirrored = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream || null;
    if (stream) el.play().catch(() => {});
  }, [stream]);
  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);
  return <video ref={ref} className={`${className}${mirrored ? ' mirror-video' : ''}`} autoPlay playsInline muted={muted} aria-label={label} />;
}

/** Screen share button with a small menu: share the screen, or share it with system audio. */
export function ShareScreenButton({ sharing, onToggleShare, className = 'call-btn small', labeled = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  useEffect(() => {
    if (sharing) setOpen(false);
  }, [sharing]);

  const choose = (withAudio) => {
    setOpen(false);
    onToggleShare?.(withAudio);
  };

  return (
    <div className="share-screen-control" ref={wrapRef}>
      <button
        type="button"
        className={`${className} ${sharing ? 'is-active' : ''}`}
        onClick={() => (sharing ? choose(false) : setOpen((v) => !v))}
        title={sharing ? 'Stop sharing your screen' : 'Share your screen'}
        aria-label={sharing ? 'Stop sharing your screen' : 'Share your screen'}
        aria-pressed={!!sharing}
        aria-haspopup={sharing ? undefined : 'menu'}
        aria-expanded={sharing ? undefined : open}
      >
        {sharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}
        {labeled && <span>{sharing ? 'Stop sharing' : 'Share screen'}</span>}
      </button>
      {open && !sharing && (
        <div className="share-screen-menu" role="menu" aria-label="Screen share options">
          <button type="button" role="menuitem" onClick={() => choose(true)}>
            <Volume2 size={16} />
            <span>
              <strong>Share screen + system audio</strong>
              <small>Share your screen and the PC sound.</small>
            </span>
          </button>
          <button type="button" role="menuitem" onClick={() => choose(false)}>
            <Monitor size={16} />
            <span>
              <strong>Share screen only</strong>
              <small>No sound from your PC.</small>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Button that toggles fullscreen for a screen-share box. */
export function ScreenFullscreenButton({ targetRef, label = 'screen', className = 'screen-fullscreen-btn' }) {
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const onChange = () => {
      const full = document.fullscreenElement || document.webkitFullscreenElement;
      setIsFull(!!targetRef.current && full === targetRef.current);
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    onChange();
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [targetRef]);
  const toggle = (e) => {
    e.stopPropagation();
    e.preventDefault();
    const el = targetRef.current;
    if (!el) return;
    const full = document.fullscreenElement || document.webkitFullscreenElement;
    if (full === el) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        const res = exit?.call(document);
        if (res && res.catch) res.catch(() => {});
      } catch {
        // Ignore.
      }
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
    }
  };
  return (
    <button
      type="button"
      className={className}
      onClick={toggle}
      title={isFull ? 'Exit fullscreen' : 'Fullscreen'}
      aria-label={isFull ? `Exit fullscreen for ${label}` : `View ${label} in fullscreen`}
    >
      {isFull ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  );
}

export const STATUS_META = {
  online: { label: 'Online', color: '#3ecf8e' },
  idle: { label: 'Idle', color: '#f2b84b' },
  dnd: { label: 'Do Not Disturb', color: '#f05252' },
  offline: { label: 'Offline', color: '#85767c' },
};

export const STATUSES = ['online', 'idle', 'dnd', 'offline'];

export const AVATAR_COLORS = ['#e5484d', '#f97316', '#f59e0b', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#a855f7', '#64748b'];
export const ACCENT_COLORS = ['#ef4444', '#f97316', '#f59e0b', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#e5484d', '#fb7185'];
export const BANNER_COLORS = ['#3b1b1f', '#7f1d1d', '#9a3412', '#713f12', '#14532d', '#134e4a', '#1e3a8a', '#4c1d95', '#831843', '#27272a'];
export const BG_COLORS = ['#0a0a0a', '#10131a', '#0d1412', '#14101c', '#1e1610', '#2a1418', '#121a22', '#1c1024', '#eef2f7', '#fdf2e9', '#f7eef0', '#eaf4ff', '#f0fdf4', '#fff7d6'];
export const VEIL_COLORS = ['#fdf6e3', '#fff3b0', '#d8f3dc', '#dbeafe', '#fde2e4', '#ede9fe', '#e5e7eb'];
export const FONT_OPTIONS = [
  { id: 'default', label: 'System default', value: '' },
  { id: 'segoe', label: 'Segoe UI', value: '"Segoe UI", "Segoe UI Variable Text", system-ui, sans-serif' },
  { id: 'arial', label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { id: 'verdana', label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { id: 'georgia', label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { id: 'times', label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { id: 'trebuchet', label: 'Trebuchet MS', value: '"Trebuchet MS", Helvetica, sans-serif' },
  { id: 'courier', label: 'Courier New', value: '"Courier New", Courier, monospace' },
];
export const SERVER_TAG_FONTS = [
  { id: 'default', label: 'Default', value: '' },
  { id: 'segoe', label: 'Segoe UI', value: '"Segoe UI", system-ui, sans-serif' },
  { id: 'arial', label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { id: 'verdana', label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { id: 'georgia', label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { id: 'times', label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { id: 'trebuchet', label: 'Trebuchet MS', value: '"Trebuchet MS", Helvetica, sans-serif' },
  { id: 'courier', label: 'Courier New', value: '"Courier New", Courier, monospace' },
  { id: 'comic', label: 'Comic Sans MS', value: '"Comic Sans MS", "Comic Neue", cursive' },
  { id: 'impact', label: 'Impact', value: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif' },
  { id: 'cursive', label: 'Cursive', value: '"Brush Script MT", "Segoe Script", cursive' },
  { id: 'mono', label: 'Monospace', value: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
];

/** Inline style for a server tag: colours, gradient, font and style. */
export function serverTagStyle(tag) {
  if (!tag) return undefined;
  const color = tag.color || '#5865f2';
  const font = SERVER_TAG_FONTS.find((f) => f.id === (tag.font || 'default'))?.value || '';
  return {
    background: tag.color2 ? `linear-gradient(135deg, ${color}, ${tag.color2})` : color,
    fontFamily: font || undefined,
    fontWeight: tag.bold ? 800 : 600,
    fontStyle: tag.italic ? 'italic' : 'normal',
    textTransform: tag.upper ? 'uppercase' : 'none',
  };
}

export function ServerTagBadge({ tag, className = '' }) {
  if (!tag || !tag.text) return null;
  return (
    <span className={`server-tag ${className}`} style={serverTagStyle(tag)} title={`Server tag: ${tag.text}`}>
      {tag.emojiStart ? <span className="server-tag-emoji">{tag.emojiStart}</span> : null}
      <span className="server-tag-text">{tag.text}</span>
      {tag.emojiEnd ? <span className="server-tag-emoji">{tag.emojiEnd}</span> : null}
    </span>
  );
}

export const MAX_FILE_MB = 250;
export const BANNER_STYLES = [
  { id: 'gradient', label: 'Gradient' },
  { id: 'glow', label: 'Glow' },
  { id: 'clouds', label: 'Clouds' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'solid', label: 'Solid' },
];

/** CSS background for a user or server banner (colours, pattern and optional image). */
export function bannerBackground(user) {
  const c1 = user?.bannerColor || '#3b1b1f';
  const c2 = user?.bannerColor2 || shadeColor(c1, -0.45);
  const style = user?.bannerStyle || 'gradient';
  if (user?.bannerImage) {
    const url = absoluteUrl(user.bannerImage).replace(/"/g, '%22');
    return `linear-gradient(rgba(10, 6, 12, 0.1), rgba(10, 6, 12, 0.38)), url("${url}") center / cover no-repeat, ${c1}`;
  }
  if (style === 'solid') return c1;
  if (style === 'glow') {
    return `radial-gradient(circle at 22% 28%, ${c2} 0%, transparent 58%), radial-gradient(circle at 82% 78%, ${shadeColor(c1, 0.32)} 0%, transparent 55%), ${c1}`;
  }
  if (style === 'clouds') {
    return `radial-gradient(ellipse at 18% 92%, rgba(255,255,255,0.22) 0%, transparent 44%), radial-gradient(ellipse at 80% 14%, rgba(255,255,255,0.18) 0%, transparent 42%), radial-gradient(ellipse at 55% 72%, ${c2} 0%, transparent 58%), linear-gradient(120deg, ${c1}, ${shadeColor(c1, -0.35)})`;
  }
  if (style === 'stripes') {
    return `repeating-linear-gradient(135deg, ${c1} 0px, ${c1} 16px, ${c2} 16px, ${c2} 32px)`;
  }
  return `linear-gradient(135deg, ${c1}, ${c2})`;
}

const BG_VARS = [
  '--bg-app', '--bg-rail', '--bg-sidebar', '--bg-main', '--bg-elevated', '--bg-panel', '--bg-input',
  '--bg-user', '--bg-hover', '--bg-active', '--msg-hover', '--row-hover', '--inset',
  '--text', '--text-strong', '--text-muted', '--text-faint', '--border', '--border-strong',
  '--scroll-thumb', '--accent-text', '--danger-text',
];

/** Apply a custom app background colour, or clear the overrides when bgColor is empty. */
export function applyAppBackground(root, bgColor, bgStyle, accent) {
  if (!bgColor || !/^#[0-9a-fA-F]{6}$/.test(bgColor)) {
    for (const v of BG_VARS) root.style.removeProperty(v);
    delete root.dataset.bgTone;
    return;
  }
  const [r, g, b] = hexToRgb(bgColor);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const light = lum > 0.55;
  root.dataset.bgTone = light ? 'light' : 'dark';
  const accentRgb = hexToRgb(accent).join(', ');
  const appBg = bgStyle === 'gradient'
    ? `radial-gradient(circle at 12% 0%, rgba(${accentRgb}, ${light ? '0.18' : '0.3'}), transparent 55%), linear-gradient(135deg, ${bgColor} 0%, ${shadeColor(bgColor, light ? -0.22 : -0.5)} 100%)`
    : bgColor;
  const vars = {
    '--bg-app': appBg,
    '--bg-rail': shadeColor(bgColor, light ? -0.14 : -0.3),
    '--bg-sidebar': shadeColor(bgColor, light ? 0.1 : 0.035),
    '--bg-main': shadeColor(bgColor, light ? 0.45 : 0.07),
    '--bg-elevated': shadeColor(bgColor, light ? 0.62 : 0.12),
    '--bg-panel': shadeColor(bgColor, light ? 0.3 : 0.15),
    '--bg-input': shadeColor(bgColor, light ? -0.04 : -0.3),
    '--bg-user': light ? 'rgba(255, 255, 255, 0.55)' : 'rgba(0, 0, 0, 0.24)',
    '--bg-hover': light ? 'rgba(20, 10, 30, 0.06)' : 'rgba(255, 255, 255, 0.06)',
    '--bg-active': light ? `rgba(${accentRgb}, 0.14)` : 'rgba(255, 255, 255, 0.1)',
    '--msg-hover': light ? 'rgba(20, 10, 30, 0.03)' : 'rgba(255, 255, 255, 0.03)',
    '--row-hover': light ? 'rgba(20, 10, 30, 0.035)' : 'rgba(255, 255, 255, 0.04)',
    '--inset': light ? 'rgba(20, 10, 30, 0.05)' : 'rgba(0, 0, 0, 0.16)',
    '--text': light ? '#2b2233' : '#f4eef0',
    '--text-strong': light ? '#170f1f' : '#fcf8f9',
    '--text-muted': light ? '#62586b' : '#a8979e',
    '--text-faint': light ? '#8d8396' : '#7e6e75',
    '--border': light ? 'rgba(20, 10, 30, 0.12)' : 'rgba(255, 255, 255, 0.075)',
    '--border-strong': light ? 'rgba(20, 10, 30, 0.22)' : 'rgba(255, 255, 255, 0.14)',
    '--scroll-thumb': light ? 'rgba(20, 10, 30, 0.25)' : 'rgba(255, 255, 255, 0.14)',
    '--accent-text': light ? shadeColor(accent, -0.22) : shadeColor(accent, 0.35),
    '--danger-text': light ? '#b42323' : '#ff9b9b',
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

export const EMOJIS = [
  '😀', '😄', '😂', '🤣', '😊', '😍', '🥰', '😎', '🤩', '🥳', '😜', '🤗', '🤔', '🙃', '😴', '🥺',
  '😢', '😭', '😡', '🤯', '😱', '🤢', '🤠', '🥹', '🫶', '👍', '👎', '👏', '🙌', '🙏', '👌', '🤝',
  '💪', '👀', '🫡', '🤙', '✌️', '👋', '🔥', '✨', '🎉', '🎈', '💯', '❤️', '🧡', '💛', '💚', '💙',
  '💜', '🖤', '💖', '💔', '☁️', '⛅', '🌈', '⚡', '🌟', '🚀', '🎮', '🎧', '🎵', '🎬', '📚', '💻',
  '☕', '🍕', '🍜', '🍩', '🧋', '🌙', '☀️', '🌸', '🌊', '🏔️', '🏆', '✅', '❌', '💀', '👻', '🤖',
  '🦊', '🐱', '🐶', '🐼', '🦉', '🐙', '🦄', '🐝', '🌱', '🍀', '🎁', '🧠', '👾', '🪐', '🛰️', '🩷',
];

export function hexToRgb(hex) {
  let h = String(hex || '#e5484d').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) h = 'e5484d';
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** amt > 0 lightens, amt < 0 darkens. */
export function shadeColor(hex, amt) {
  const [r, g, b] = hexToRgb(hex);
  const mix = (v) => {
    const target = amt < 0 ? 0 : 255;
    const k = Math.min(1, Math.abs(amt));
    return Math.round(v + (target - v) * k);
  };
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

export function getPresence(user, presence, presenceReady) {
  if (!user) return 'offline';
  if (presence && Object.prototype.hasOwnProperty.call(presence, user.id)) return presence[user.id] || 'offline';
  if (!presenceReady) return user.status === 'offline' ? 'offline' : user.status || 'offline';
  return 'offline';
}

export function Avatar({ user, size = 40, presence, presenceReady, showStatus = false, onClick, className = '', title }) {
  const status = showStatus ? getPresence(user, presence, presenceReady) : null;
  const name = user?.displayName || user?.username || '?';
  const type = user?.avatarType || 'color';
  const value = user?.avatarValue || '#64748b';
  const style = { width: size, height: size, '--avatar-size': `${size}px` };
  let inner;
  if (type === 'bot') {
    inner = <img src={absoluteUrl('/frankbot.svg')} alt={name} draggable="false" />;
  } else if (type === 'image' && value) {
    inner = <img src={absoluteUrl(value)} alt={name} draggable="false" />;
  } else if (type === 'emoji') {
    inner = (
      <span className="avatar-emoji" style={{ background: `linear-gradient(145deg, ${shadeColor(user?.accentColor || '#e5484d', 0.05)}, ${shadeColor(user?.bannerColor || '#3b1b1f', -0.1)})` }}>
        {value}
      </span>
    );
  } else {
    inner = (
      <span className="avatar-initial" style={{ background: `linear-gradient(145deg, ${shadeColor(value, 0.16)}, ${shadeColor(value, -0.36)})` }}>
        {name.trim().charAt(0).toUpperCase() || '?'}
      </span>
    );
  }
  const cls = `avatar ${onClick ? 'avatar-clickable' : ''} ${className}`;
  return (
    <span className={cls} style={style} onClick={onClick} title={title || name} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick(e)) : undefined}>
      {inner}
      {status && <span className={`status-dot status-${status}`} aria-label={STATUS_META[status]?.label} />}
    </span>
  );
}

export function ServerIcon({ server, size = 48, className = '' }) {
  const name = server?.name || 'Server';
  const color = server?.iconColor || '#e5484d';
  const style = { width: size, height: size };
  if (server?.iconValue) {
    return (
      <span className={`server-icon ${className}`} style={style}>
        <img src={absoluteUrl(server.iconValue)} alt={name} draggable="false" />
      </span>
    );
  }
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join('')
    .toUpperCase() || 'R';
  return (
    <span className={`server-icon has-color ${className}`} style={{ ...style, background: `linear-gradient(145deg, ${shadeColor(color, 0.2)}, ${shadeColor(color, -0.34)})` }}>
      {initials}
    </span>
  );
}

export function Logo({ size = 30, withText = false, className = '' }) {
  const logo = logoForSeason();
  return (
    <span className={`logo ${className}`}>
      <img
        src={logo.src}
        alt="Halune"
        width={size}
        height={size}
        draggable="false"
        className={logo.seasonal ? 'seasonal' : undefined}
      />
      {withText && <span className="logo-text">Halune</span>}
    </span>
  );
}

export function Switch({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="switch-thumb" />
    </button>
  );
}

export function Modal({ children, onClose, width = 520, className = '', labelledBy }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className={`modal ${className}`} style={{ width: `min(${width}px, calc(100vw - 28px))` }} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ state, onClose }) {
  if (!state) return null;
  const { title = 'Are you sure?', message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm } = state;
  return (
    <Modal onClose={onClose} width={420} className="confirm-modal">
      <div className="modal-pad">
        <h3 className="modal-title">{title}</h3>
        {message && <p className="modal-text">{message}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            autoFocus
            onClick={() => {
              onClose?.();
              onConfirm?.();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Renders through a portal and flips to stay inside the viewport. */
export function EmojiPicker({ anchorEl, onPick, onClose, above = false }) {
  const popRef = useRef(null);
  const [pos, setPos] = useState({ top: 0, left: 0, ready: false });
  const W = 292;
  const H = 252;

  useLayoutEffect(() => {
    const place = () => {
      const a = anchorEl?.getBoundingClientRect?.();
      if (!a) return;
      let top = above ? a.top - H - 10 : a.bottom + 10;
      if (top < 8) top = a.bottom + 10;
      if (top + H > window.innerHeight - 8) top = Math.max(8, window.innerHeight - H - 8);
      let left = a.right - W;
      left = Math.max(8, Math.min(left, window.innerWidth - W - 8));
      setPos({ top, left, ready: true });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorEl, above]);

  useEffect(() => {
    const onDown = (e) => {
      if (popRef.current && !popRef.current.contains(e.target) && !anchorEl?.contains?.(e.target)) onClose?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchorEl, onClose]);

  if (!pos.ready) return null;
  return createPortal(
    <div className="emoji-pop" ref={popRef} style={{ top: pos.top, left: pos.left, width: W, height: H }} role="dialog" aria-label="Choose an emoji">
      <div className="emoji-grid">
        {EMOJIS.map((emoji, i) => (
          <button key={`${emoji}-${i}`} type="button" className="emoji-btn" onClick={() => onPick(emoji)} title={emoji}>
            {emoji}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export function Spinner({ size = 18, className = '' }) {
  return <span className={`spinner ${className}`} style={{ width: size, height: size }} aria-label="Loading" />;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fullFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const monthYearFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

const toDate = (iso) => (iso instanceof Date ? iso : new Date(iso));

export function formatTime(iso) {
  try {
    return timeFmt.format(toDate(iso));
  } catch {
    return '';
  }
}

export function formatFullTime(iso) {
  try {
    return fullFmt.format(toDate(iso));
  } catch {
    return '';
  }
}

export function dayKey(iso) {
  const d = toDate(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function formatDayLabel(iso) {
  const d = toDate(iso);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - target) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return dayFmt.format(d);
}

export function formatMemberSince(iso) {
  try {
    return monthYearFmt.format(toDate(iso));
  } catch {
    return '';
  }
}

export function formatShortDate(iso) {
  try {
    return shortFmt.format(toDate(iso));
  } catch {
    return '';
  }
}

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function CloseButton({ onClick, label = 'Close' }) {
  return (
    <button type="button" className="icon-btn modal-close" onClick={onClick} aria-label={label} title={label}>
      <X size={18} />
    </button>
  );
}

export function SwitchRow({ title, description, checked, onChange }) {
  return (
    <div className="switch-row">
      <div>
        <div className="switch-row-title">{title}</div>
        {description && <div className="switch-row-desc">{description}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}
