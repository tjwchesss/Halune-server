import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Settings,
  UserRound,
  Smile,
  Palette,
  Bell,
  LogOut,
  Upload,
  Loader2,
  Check,
  Copy,
  RefreshCw,
  Trash2,
  AlertTriangle,
  Hash,
  Volume2,
  Mic,
  Video,
  UserPlus,
  UserMinus,
  MessageSquare,
  Server,
  Shield,
  Sparkles,
  Clock,
  Globe,
  RotateCcw,
  Play,
  X,
  Crown,
  KeyRound,
  Flag,
  Bot,
  PaintBucket,
  Eye,
  EyeOff,
  Lock,
} from 'lucide-react';
import { api, API_BASE, absoluteUrl, getServerOverride, setServerOverride, setToken, setSavedLogin } from './api.js';
import {
  HOLIDAY_LABEL,
  SEASONAL_FONTS,
  applyHolidayTheme,
  applySeasonalFont,
  holidayBgName,
  holidayLook,
  parseHolidayBg,
  seasonNow,
} from './holidays.js';
import { playMessageSound, playRingPreview, playCallRingPreview } from './sound.js';
import { getPushStatus, enablePush, disablePush, sendTestPush } from './push.js';
import { getDeviceChoice, setDeviceChoice, listDevices } from './devices.js';
import {
  Avatar,
  Modal,
  CloseButton,
  SwitchRow,
  ServerIcon,
  Spinner,
  AVATAR_COLORS,
  ACCENT_COLORS,
  BANNER_COLORS,
  BG_COLORS,
  VEIL_COLORS,
  FONT_OPTIONS,
  BANNER_STYLES,
  bannerBackground,
  applyAppBackground,
  hexToRgb,
  STATUSES,
  STATUS_META,
  dayKey,
  formatMemberSince,
  shadeColor,
  getPresence,
  ServerTagBadge,
} from './ui.jsx';

// ---------------------------------------------------------------- shared bits

function ColorSwatches({ colors, value, onChange, custom = true, label = 'Color' }) {
  const current = (value || '').toLowerCase();
  return (
    <div className="swatches" role="group" aria-label={label}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={`swatch ${current === c.toLowerCase() ? 'active' : ''}`}
          style={{ background: c }}
          onClick={() => onChange(c)}
          title={c}
          aria-label={`${label} ${c}`}
          aria-pressed={current === c.toLowerCase()}
        >
          {current === c.toLowerCase() && <Check size={14} />}
        </button>
      ))}
      {custom && (
        <label className="swatch swatch-custom" title="Pick a custom color">
          <span className="swatch-custom-plus">+</span>
          <input type="color" value={value?.match(/^#[0-9a-fA-F]{6}$/) ? value : '#ef4444'} onChange={(e) => onChange(e.target.value)} aria-label={`Custom ${label.toLowerCase()}`} />
        </label>
      )}
    </div>
  );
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

function ErrorNote({ children }) {
  if (!children) return null;
  return (
    <div className="form-error" role="alert">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- avatar editor

function AvatarEditor({ displayName, type, value, accentColor, bannerColor, onChange, notify }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify?.('Choose an image file (PNG, JPG, GIF or WebP).', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      notify?.('Image is too large. The limit is 8 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const res = await api.upload(file);
      onChange('image', res.url);
    } catch (err) {
      notify?.(err.message || 'Image upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="avatar-editor">
      <div className="avatar-editor-preview">
        <Avatar user={{ displayName: displayName || 'You', avatarType: type, avatarValue: value, accentColor, bannerColor }} size={88} />
      </div>
      <div className="avatar-editor-controls">
        <div className="ae-row">
          <span className="ae-label">Image</span>
          <div className="ae-inline">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
              {uploading ? 'Uploading…' : type === 'image' ? 'Change image' : 'Upload image'}
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={upload} />
            {type === 'image' && (
              <button type="button" className="link-btn" onClick={() => onChange('color', AVATAR_COLORS[0])}>
                Remove image
              </button>
            )}
          </div>
        </div>
        <div className="ae-row">
          <span className="ae-label">Color</span>
          <div className="swatches">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch ${type === 'color' && value?.toLowerCase() === c ? 'active' : ''}`}
                style={{ background: `linear-gradient(145deg, ${shadeColor(c, 0.16)}, ${shadeColor(c, -0.34)})` }}
                onClick={() => onChange('color', c)}
                title={c}
                aria-label={`Avatar color ${c}`}
                aria-pressed={type === 'color' && value?.toLowerCase() === c}
              >
                {type === 'color' && value?.toLowerCase() === c && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
        <div className="ae-row">
          <span className="ae-label">Emoji</span>
          <div className="emoji-strip">
            {['🦊', '🐱', '🐶', '🐼', '🦉', '🐙', '🦄', '🐝', '🤖', '👾', '🎧', '🚀', '☁️', '🔥', '🌟', '🍕'].map((emoji) => (
              <button key={emoji} type="button" className={`emoji-choice ${type === 'emoji' && value === emoji ? 'active' : ''}`} onClick={() => onChange('emoji', emoji)} aria-label={`Emoji avatar ${emoji}`} aria-pressed={type === 'emoji' && value === emoji}>
                {emoji}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ServerIconEditor({ name, color, value, onColor, onValue, notify }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify?.('Choose an image file (PNG, JPG, GIF or WebP).', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      notify?.('Image is too large. The limit is 8 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const res = await api.upload(file);
      onValue(res.url);
    } catch (err) {
      notify?.(err.message || 'Image upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="server-icon-editor">
      <ServerIcon server={{ name: name || 'Server', iconColor: color, iconValue: value }} size={76} />
      <div className="server-icon-editor-controls">
        <div className="ae-inline">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
            {uploading ? 'Uploading…' : value ? 'Change image' : 'Upload image'}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={upload} />
          {value && (
            <button type="button" className="link-btn" onClick={() => onValue('')}>
              Remove image
            </button>
          )}
        </div>
        <ColorSwatches colors={AVATAR_COLORS} value={color} onChange={onColor} custom={false} label="Server icon" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- banner editor

function BannerEditor({ draft, username, set, notify }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const style = draft.bannerStyle || 'gradient';
  const usesSecond = style !== 'solid' && style !== 'glow';

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify?.('Choose an image file (PNG, JPG, GIF or WebP).', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      notify?.('Image is too large. The limit is 8 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const res = await api.upload(file);
      set('bannerImage', res.url);
    } catch (err) {
      notify?.(err.message || 'Image upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="banner-editor">
      <div className="banner-preview banner-preview-lg" style={{ background: bannerBackground(draft) }}>
        <Avatar user={{ ...draft }} size={46} />
        <div>
          <div className="banner-preview-name">{draft.displayName || 'Your name'}</div>
          <div className="banner-preview-sub">{draft.customStatus || `@${username}`}</div>
        </div>
      </div>

      <div className="ae-row">
        <span className="ae-label">Style</span>
        <div className="banner-style-grid" role="group" aria-label="Banner style">
          {BANNER_STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`banner-style-card ${style === s.id ? 'active' : ''}`}
              onClick={() => set('bannerStyle', s.id)}
              aria-pressed={style === s.id}
            >
              <span className="banner-style-swatch" style={{ background: bannerBackground({ ...draft, bannerImage: '', bannerStyle: s.id }) }} />
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="ae-row">
        <span className="ae-label">{usesSecond ? 'First color' : 'Color'}</span>
        <ColorSwatches colors={BANNER_COLORS} value={draft.bannerColor} onChange={(c) => set('bannerColor', c)} label="Banner color" />
      </div>

      {usesSecond && (
        <div className="ae-row">
          <span className="ae-label">Second color</span>
          <div className="ae-inline">
            <ColorSwatches colors={BANNER_COLORS} value={draft.bannerColor2 || draft.bannerColor} onChange={(c) => set('bannerColor2', c)} label="Second banner color" />
            {draft.bannerColor2 && (
              <button type="button" className="link-btn" onClick={() => set('bannerColor2', '')} title="Use an automatic shade of the first color">
                Auto shade
              </button>
            )}
          </div>
        </div>
      )}

      <div className="ae-row">
        <span className="ae-label">Image</span>
        <div className="ae-inline">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
            {uploading ? 'Uploading…' : draft.bannerImage ? 'Change banner image' : 'Upload banner image'}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={upload} />
          {draft.bannerImage && (
            <button type="button" className="link-btn" onClick={() => set('bannerImage', '')}>
              Remove image
            </button>
          )}
        </div>
      </div>
      {draft.bannerImage && <div className="settings-inline-message">Your banner image covers the colors and style.</div>}
    </div>
  );
}

// ---------------------------------------------------------------- settings

const SETTINGS_TABS = [
  { key: 'profile', label: 'Profile', icon: Smile, section: 'My Account' },
  { key: 'appearance', label: 'Appearance', icon: Palette, section: 'App Settings' },
  { key: 'voice', label: 'Voice & Video', icon: Video, section: 'App Settings' },
  { key: 'notifications', label: 'Notifications', icon: Bell, section: 'App Settings' },
  { key: 'account', label: 'Account & Server', icon: Server, section: 'Connections' },
];

export function SettingsModal({ user, servers = [], holidayUnlocks = [], initialTab = 'profile', onClose, onSave, onLogout, onServersChanged, notify }) {
  const [tab, setTab] = useState(initialTab);
  const [draft, setDraft] = useState(() => ({ ...user }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwShow, setPwShow] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwMessage, setPwMessage] = useState('');
  const [urlDraft, setUrlDraft] = useState(() => getServerOverride());
  const [urlMessage, setUrlMessage] = useState('');
  const usernameLocked = !!(user?.usernameNextChangeAt && new Date(user.usernameNextChangeAt).getTime() > Date.now());
  const [pushState, setPushState] = useState({ supported: false, enabled: false, permission: 'default' });
  const isIos = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [deviceList, setDeviceList] = useState({ mics: [], cameras: [], speakers: [] });
  const [deviceChoice, setDeviceChoiceState] = useState(() => ({
    mic: getDeviceChoice('mic'),
    camera: getDeviceChoice('camera'),
    speaker: getDeviceChoice('speaker'),
  }));
  const [deviceMessage, setDeviceMessage] = useState('');

  const refreshDevices = async (askPermission = false) => {
    if (askPermission) setDeviceMessage('');
    const list = await listDevices(askPermission);
    setDeviceList(list);
    if (askPermission) setDeviceMessage('Device names are ready. Pick the microphone, camera and speaker you want to use.');
  };
  const pickDevice = (kind, id) => {
    setDeviceChoice(kind, id);
    setDeviceChoiceState((prev) => ({ ...prev, [kind]: id }));
  };
  useEffect(() => {
    if (tab === 'voice') void refreshDevices(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const refreshPush = () => {
    getPushStatus()
      .then((s) => setPushState(s))
      .catch(() => {});
  };
  useEffect(() => {
    if (tab === 'notifications') refreshPush();
  }, [tab]);
  async function turnOnPush() {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMessage('');
    try {
      await enablePush();
      setPushMessage('Phone alerts are on. You will get notifications even when Halune is closed.');
      refreshPush();
    } catch (err) {
      setPushMessage(err.message || 'Could not turn on phone alerts.');
      refreshPush();
    } finally {
      setPushBusy(false);
    }
  }
  async function turnOffPush() {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMessage('');
    try {
      await disablePush();
      setPushMessage('Phone alerts are off for this device.');
      refreshPush();
    } finally {
      setPushBusy(false);
    }
  }
  async function testPush() {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMessage('');
    try {
      const sent = await sendTestPush();
      setPushMessage(sent > 0 ? 'Test sent. Check your phone or browser notifications.' : 'No device is subscribed yet. Turn on phone alerts first.');
    } catch (err) {
      setPushMessage(err.message || 'Could not send the test notification.');
    } finally {
      setPushBusy(false);
    }
  }

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const savedRef = useRef(false);

  // Preview appearance settings live while the modal is open.
  useEffect(() => {
    const root = document.documentElement;
    const shell = document.querySelector('.app-shell');
    root.dataset.theme = draft.theme === 'light' ? 'light' : 'dark';
    const accent = draft.accentColor || '#ef4444';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-rgb', hexToRgb(accent).join(', '));
    applyAppBackground(root, draft.bgColor || '', draft.bgStyle || 'solid', accent);
    applyHolidayTheme(root, draft.holidayBg || '', accent);
    applySeasonalFont(root, draft.fontFamily || '', new Date());
    if (shell) {
      if (draft.compact) shell.classList.add('compact');
      else shell.classList.remove('compact');
    }
  }, [draft.theme, draft.accentColor, draft.bgColor, draft.bgStyle, draft.holidayBg, draft.compact, draft.fontFamily]);

  // Restore the saved appearance only when closing without saving.
  useEffect(() => {
    return () => {
      if (savedRef.current) return;
      const root = document.documentElement;
      const shell = document.querySelector('.app-shell');
      root.dataset.theme = user?.theme === 'light' ? 'light' : 'dark';
      const savedAccent = user?.accentColor || '#ef4444';
      root.style.setProperty('--accent', savedAccent);
      root.style.setProperty('--accent-rgb', hexToRgb(savedAccent).join(', '));
      applyAppBackground(root, user?.bgColor || '', user?.bgStyle || 'solid', savedAccent);
      applyHolidayTheme(root, user?.holidayBg || '', savedAccent);
      applySeasonalFont(root, user?.fontFamily || '', new Date());
      if (shell) {
        if (user?.compact) shell.classList.add('compact');
        else shell.classList.remove('compact');
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (saving) return;
    setError('');
    if (!draft.displayName?.trim()) {
      setError('Display name cannot be empty.');
      setTab('profile');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        username: (draft.username || user.username || '').trim(),
        displayName: draft.displayName.trim(),
        bio: draft.bio || '',
        avatarType: draft.avatarType,
        avatarValue: draft.avatarValue,
        accentColor: draft.accentColor,
        bannerColor: draft.bannerColor,
        bannerColor2: draft.bannerColor2 || '',
        bannerStyle: draft.bannerStyle || 'gradient',
        bannerImage: draft.bannerImage || '',
        bgColor: draft.bgColor || '',
        bgStyle: draft.bgStyle || 'solid',
        holidayBg: draft.holidayBg || '',
        veilColor: draft.veilColor || '',
        fontFamily: draft.fontFamily || '',
        status: draft.status,
        customStatus: draft.customStatus || '',
        theme: draft.theme,
        compact: !!draft.compact,
        sounds: !!draft.sounds,
        muteFriendNotifications: !!draft.muteFriendNotifications,
      };
      const res = await api.patch('/api/users/me', payload);
      // Save the role picked for each server only when it changed.
      const savedRoles = user.nameRoles || {};
      const draftRoles = draft.nameRoles || {};
      const nextRoles = { ...savedRoles };
      for (const server of servers) {
        const before = savedRoles[server.id] || '';
        const after = draftRoles[server.id] || '';
        if (String(before) === String(after)) continue;
        const roleRes = await api.put(`/api/servers/${server.id}/name-role`, { roleId: after || null });
        if (after) nextRoles[server.id] = Number(after);
        else delete nextRoles[server.id];
        if (roleRes.nameRoles) {
          for (const key of Object.keys(nextRoles)) delete nextRoles[key];
          Object.assign(nextRoles, roleRes.nameRoles);
        }
      }
      savedRef.current = true;
      onSave({ ...res.user, nameRoles: nextRoles });
      onServersChanged?.();
      notify?.('Settings saved.', 'success');
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save your settings.');
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    if (pwBusy) return;
    setPwMessage('');
    setPwError('');
    if (!pwCurrent || !pwNew) {
      setPwError('Enter your current password and a new password.');
      return;
    }
    if (pwNew.length < 6) {
      setPwError('New password must be at least 6 characters.');
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwError('The new passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.post('/api/auth/change-password', { currentPassword: pwCurrent, newPassword: pwNew });
      if (res.token) setToken(res.token);
      // Keep the saved login on this device in step with the new password.
      setSavedLogin(user.username, pwNew);
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
      setPwMessage('Password changed. Use the new password next time you log in.');
      notify?.('Password changed.', 'success');
    } catch (err) {
      setPwError(err.message || 'Could not change your password.');
    } finally {
      setPwBusy(false);
    }
  }

  function applyServerUrl(reset = false) {
    const raw = reset ? '' : urlDraft.trim().replace(/\/+$/, '');
    if (raw && !/^https?:\/\//i.test(raw)) {
      setUrlMessage('Enter a full URL that starts with http:// or https://');
      return;
    }
    if (window.rovlo?.setServerUrl) {
      window.rovlo.setServerUrl(reset ? 'local' : raw);
      setUrlMessage(reset ? 'Saved. Halune is restarting and will use its local server…' : 'Saved. Halune is restarting and will connect to the new server…');
      return;
    }
    setServerOverride(raw);
    window.location.reload();
  }

  const isElectron = !!window.rovlo?.isElectron;
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const season = seasonNow();
  const seasonalFont = season ? SEASONAL_FONTS[season.holiday] : null;
  const fontOptions = seasonalFont ? [...FONT_OPTIONS, { id: 'seasonal', label: seasonalFont.label, value: seasonalFont.stack }] : FONT_OPTIONS;
  const unlockedHolidayBgs = (holidayUnlocks || [])
    .map((u) => {
      const id = `${u.holiday}-${u.year}`;
      const parsed = parseHolidayBg(id);
      return parsed ? { id, ...parsed, name: holidayBgName(id) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.year - a.year || a.holiday.localeCompare(b.holiday));

  return (
    <>
      {draft.veilColor && createPortal(<div className="colour-veil" style={{ background: draft.veilColor }} aria-hidden="true" />, document.body)}
      <Modal onClose={onClose} width={880} className="settings-modal" labelledBy="settings-title">
      <div className="settings-shell">
        <div className="settings-top">
          <h2 id="settings-title">Settings</h2>
          <CloseButton onClick={onClose} />
        </div>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings sections">
            <div className="settings-nav-user">
              <Avatar user={user} size={38} />
              <div>
                <div className="settings-nav-name">{user.displayName}</div>
                <div className="settings-nav-handle">@{user.username}</div>
              </div>
            </div>
            {SETTINGS_TABS.map((t, i) => (
              <div key={t.key}>
                {(i === 0 || SETTINGS_TABS[i - 1].section !== t.section) && <div className="settings-nav-section">{t.section}</div>}
                <button type="button" className={`settings-nav-item ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
                  <t.icon size={17} />
                  <span>{t.label}</span>
                </button>
              </div>
            ))}
            <button type="button" className="settings-nav-item settings-nav-logout" onClick={onLogout}>
              <LogOut size={17} />
              <span>Log out</span>
            </button>
          </nav>

          <div className="settings-content">
            {error && <ErrorNote>{error}</ErrorNote>}

            {tab === 'profile' && (
              <>
                <h3 className="settings-heading">Your profile</h3>
                <p className="settings-lead">This is how you show up in servers, direct messages and voice calls.</p>

                <div className="settings-block">
                  <div className="settings-block-title">Avatar</div>
                  <AvatarEditor
                    displayName={draft.displayName}
                    type={draft.avatarType}
                    value={draft.avatarValue}
                    accentColor={draft.accentColor}
                    bannerColor={draft.bannerColor}
                    notify={notify}
                    onChange={(type, value) => setDraft((d) => ({ ...d, avatarType: type, avatarValue: value }))}
                  />
                </div>

                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">Display name</span>
                    <span className="input-wrap">
                      <input type="text" value={draft.displayName} onChange={(e) => set('displayName', e.target.value)} maxLength={32} placeholder="Your name" />
                    </span>
                  </label>
                  <label className="field">
                    <span className="field-label">Username</span>
                    <span className={`input-wrap ${usernameLocked ? 'input-readonly' : ''}`}>
                      <input
                        type="text"
                        value={usernameLocked ? `@${user.username}` : draft.username || ''}
                        onChange={(e) => set('username', e.target.value)}
                        maxLength={20}
                        placeholder="your username"
                        readOnly={usernameLocked}
                        tabIndex={usernameLocked ? -1 : 0}
                      />
                    </span>
                  </label>
                </div>
                <p className="settings-inline-message">
                  {usernameLocked
                    ? `You can change your username again on ${new Date(user.usernameNextChangeAt).toLocaleDateString()}. Usernames can be changed once every 30 days.`
                    : 'Usernames use 3-20 letters, numbers, dots or underscores. You can change your username once every 30 days. Bad words are not allowed.'}
                </p>

                <label className="field">
                  <span className="field-label">
                    Bio <span className="field-optional">{draft.bio?.length || 0}/280</span>
                  </span>
                  <textarea className="input-area" value={draft.bio || ''} onChange={(e) => set('bio', e.target.value.slice(0, 280))} rows={3} maxLength={280} placeholder="Tell people a little about yourself." />
                </label>

                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">Custom status</span>
                    <span className="input-wrap">
                      <input type="text" value={draft.customStatus || ''} onChange={(e) => set('customStatus', e.target.value.slice(0, 80))} maxLength={80} placeholder="What are you up to?" />
                      {draft.customStatus ? (
                        <button type="button" className="input-action" onClick={() => set('customStatus', '')} aria-label="Clear custom status" title="Clear custom status">
                          <X size={15} />
                        </button>
                      ) : null}
                    </span>
                  </label>
                  <div className="field">
                    <span className="field-label">Presence</span>
                    <div className="status-picker" role="group" aria-label="Presence">
                      {STATUSES.map((s) => (
                        <button key={s} type="button" className={`status-option ${draft.status === s ? 'active' : ''}`} onClick={() => set('status', s)} title={STATUS_META[s].label} aria-pressed={draft.status === s}>
                          <span className={`status-dot-inline status-${s}`} />
                          {s === 'dnd' ? 'DND' : s.charAt(0).toUpperCase() + s.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Profile banner</div>
                  <p className="settings-block-desc">Choose a style, one or two colors and a pattern. You can also upload your own banner image.</p>
                  <BannerEditor draft={draft} username={user.username} set={set} notify={notify} />
                </div>
              </>
            )}

            {tab === 'appearance' && (
              <>
                <h3 className="settings-heading">Appearance</h3>
                <p className="settings-lead">Make Halune look the way you like. These choices are saved to your account.</p>

                <div className="settings-block">
                  <div className="settings-block-title">Theme</div>
                  <div className="theme-cards" role="group" aria-label="Theme">
                    <button type="button" className={`theme-card ${draft.theme === 'dark' ? 'active' : ''}`} onClick={() => set('theme', 'dark')} aria-pressed={draft.theme === 'dark'}>
                      <span className="theme-preview theme-preview-dark">
                        <span className="tp-rail" />
                        <span className="tp-side" />
                        <span className="tp-main">
                          <i />
                          <i />
                          <i />
                        </span>
                      </span>
                      <span className="theme-card-label">
                        Dark {draft.theme === 'dark' && <Check size={14} />}
                      </span>
                    </button>
                    <button type="button" className={`theme-card ${draft.theme === 'light' ? 'active' : ''}`} onClick={() => set('theme', 'light')} aria-pressed={draft.theme === 'light'}>
                      <span className="theme-preview theme-preview-light">
                        <span className="tp-rail" />
                        <span className="tp-side" />
                        <span className="tp-main">
                          <i />
                          <i />
                          <i />
                        </span>
                      </span>
                      <span className="theme-card-label">
                        Light {draft.theme === 'light' && <Check size={14} />}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Background color</div>
                  <p className="settings-block-desc">Change the color behind your chats and sidebars. Pick a preset or a custom color. Choose Theme default to turn it off.</p>
                  <div
                    className={`bg-preview ${draft.bgColor ? '' : 'is-default'}`}
                    style={{
                      background: draft.bgColor
                        ? draft.bgStyle === 'gradient'
                          ? `linear-gradient(135deg, ${draft.bgColor}, ${shadeColor(draft.bgColor, -0.4)})`
                          : draft.bgColor
                        : undefined,
                    }}
                  >
                    <span className="bg-preview-rail" style={draft.bgColor ? { background: shadeColor(draft.bgColor, -0.3) } : undefined} />
                    <span className="bg-preview-side" style={draft.bgColor ? { background: shadeColor(draft.bgColor, 0.08) } : undefined} />
                    <span className="bg-preview-main" style={draft.bgColor ? { background: shadeColor(draft.bgColor, 0.3) } : undefined}>
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                  <ColorSwatches colors={BG_COLORS} value={draft.bgColor || ''} onChange={(c) => set('bgColor', c)} label="Background color" />
                  <div className="bg-controls-row">
                    <button type="button" className={`chip-btn ${!draft.bgColor ? 'active' : ''}`} onClick={() => set('bgColor', '')} aria-pressed={!draft.bgColor}>
                      <PaintBucket size={14} /> Theme default
                    </button>
                    <div className="segmented" role="group" aria-label="Background style">
                      <button type="button" className={draft.bgStyle !== 'gradient' ? 'active' : ''} onClick={() => set('bgStyle', 'solid')} aria-pressed={draft.bgStyle !== 'gradient'}>
                        Solid
                      </button>
                      <button type="button" className={draft.bgStyle === 'gradient' ? 'active' : ''} onClick={() => set('bgStyle', 'gradient')} aria-pressed={draft.bgStyle === 'gradient'}>
                        Gradient
                      </button>
                    </div>
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Holiday backgrounds</div>
                  <p className="settings-block-desc">
                    Each year brings a new Christmas background in December and a new Halloween background in October. Open Halune during that month to unlock it for that year. Unlocked backgrounds stay yours to keep, every year.
                  </p>
                  <div className="holiday-bg-grid" role="group" aria-label="Holiday backgrounds">
                    <button
                      type="button"
                      className={`holiday-bg-card ${!draft.holidayBg ? 'active' : ''}`}
                      onClick={() => set('holidayBg', '')}
                      aria-pressed={!draft.holidayBg}
                    >
                      <span className="holiday-bg-swatch holiday-bg-swatch-none">
                        <PaintBucket size={20} />
                      </span>
                      <span className="holiday-bg-name">Off</span>
                    </button>
                    {unlockedHolidayBgs.map((b) => {
                      const look = holidayLook(b.holiday, b.year);
                      const active = draft.holidayBg === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          className={`holiday-bg-card ${active ? 'active' : ''}`}
                          onClick={() => set('holidayBg', b.id)}
                          aria-pressed={active}
                        >
                          <span
                            className={`holiday-bg-swatch holiday-bg-swatch-${b.holiday}`}
                            style={{ background: `linear-gradient(165deg, ${look.skyTop}, ${look.skyBottom})`, '--hb-accent': look.accent, '--hb-glow': look.glow, '--hb-moon': look.moon }}
                          >
                            <span className="holiday-bg-moon" />
                            <span className="holiday-bg-hill" style={{ background: look.hill2 }} />
                            <span className="holiday-bg-hill holiday-bg-hill2" style={{ background: look.hill }} />
                            <span className="holiday-bg-dot" />
                          </span>
                          <span className="holiday-bg-name">{b.name}</span>
                          {active && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                  {unlockedHolidayBgs.length === 0 && (
                    <p className="settings-inline-message">
                      No holiday backgrounds yet. Open Halune between Dec 1 and Dec 31 to unlock that year&apos;s Christmas background, or between Oct 1 and Oct 31 for Halloween.
                    </p>
                  )}
                  {season && !unlockedHolidayBgs.some((b) => b.holiday === season.holiday && b.year === season.year) && (
                    <p className="settings-inline-message">
                      The {HOLIDAY_LABEL[season.holiday]} {season.year} background is on now. Close and open Halune again to unlock it.
                    </p>
                  )}
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Colour veil (dyslexia friendly)</div>
                  <p className="settings-block-desc">Put a soft colour tint over the whole app. It lowers contrast and can make words easier to read. Choose Off to turn it off.</p>
                  <ColorSwatches colors={VEIL_COLORS} value={draft.veilColor || ''} onChange={(c) => set('veilColor', c)} label="Colour veil" />
                  <div className="bg-controls-row">
                    <button type="button" className={`chip-btn ${!draft.veilColor ? 'active' : ''}`} onClick={() => set('veilColor', '')} aria-pressed={!draft.veilColor}>
                      <PaintBucket size={14} /> Off
                    </button>
                    {draft.veilColor && <span className="settings-inline-message">Colour veil is on. The tint covers the whole window.</span>}
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Accent color</div>
                  <p className="settings-block-desc">Used for buttons, highlights and your name in chat.</p>
                  <ColorSwatches colors={ACCENT_COLORS} value={draft.accentColor} onChange={(c) => set('accentColor', c)} label="Accent color" />
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Name colour in servers</div>
                  <p className="settings-block-desc">Pick a role you have in a server to use its colour for your display name. The colour shows only in that server. Pick No colour to turn it off.</p>
                  {servers.length === 0 && <p className="settings-inline-message">Join a server to use a colour role.</p>}
                  <div className="name-role-list">
                    {servers.map((server) => {
                      const me = (server.members || []).find((m) => m.id === user.id);
                      const myRoles = (me?.roleIds || [])
                        .map((rid) => (server.roles || []).find((r) => r.id === rid))
                        .filter(Boolean);
                      const value = draft.nameRoles?.[server.id] || '';
                      const picked = myRoles.find((r) => String(r.id) === String(value));
                      return (
                        <div className="name-role-row" key={server.id}>
                          <span className="name-role-server">
                            <ServerIcon server={server} size={26} />
                            <span className="name-role-server-name">{server.name}</span>
                          </span>
                          {myRoles.length ? (
                            <span className="name-role-pick">
                              {picked && <span className="name-role-swatch" style={{ background: picked.color }} aria-hidden="true" />}
                              <select
                                className="text-input role-select"
                                aria-label={`Name colour in ${server.name}`}
                                value={value}
                                onChange={(e) =>
                                  setDraft((d) => ({
                                    ...d,
                                    nameRoles: { ...(d.nameRoles || {}), [server.id]: e.target.value ? Number(e.target.value) : '' },
                                  }))
                                }
                              >
                                <option value="">No colour</option>
                                {myRoles.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name}
                                  </option>
                                ))}
                              </select>
                            </span>
                          ) : (
                            <span className="settings-inline-message">You have no roles in this server.</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Font</div>
                  <p className="settings-block-desc">
                    Choose the font used across the app. In December the Christmas font is on for everyone, and in October the Halloween font is on, until you pick another font.
                  </p>
                  <div className="font-picker" role="group" aria-label="Font">
                    {fontOptions.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`chip-btn ${ (draft.fontFamily || '') === f.value ? 'active' : ''}`}
                        onClick={() => set('fontFamily', f.value)}
                        aria-pressed={(draft.fontFamily || '') === f.value}
                        style={{ fontFamily: f.value || undefined }}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Message spacing</div>
                  <div className="spacing-cards" role="group" aria-label="Message spacing">
                    <button type="button" className={`spacing-card ${!draft.compact ? 'active' : ''}`} onClick={() => set('compact', false)} aria-pressed={!draft.compact}>
                      <span className="spacing-preview cozy">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="spacing-card-text">
                        <strong>Cozy</strong>
                        <span>Roomier messages with clear author details.</span>
                      </span>
                      {!draft.compact && <Check size={16} />}
                    </button>
                    <button type="button" className={`spacing-card ${draft.compact ? 'active' : ''}`} onClick={() => set('compact', true)} aria-pressed={!!draft.compact}>
                      <span className="spacing-preview compact">
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="spacing-card-text">
                        <strong>Compact</strong>
                        <span>Fit more messages on the screen.</span>
                      </span>
                      {draft.compact && <Check size={16} />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {tab === 'voice' && (
              <>
                <h3 className="settings-heading">Voice &amp; Video</h3>
                <p className="settings-lead">Pick the microphone, camera and speaker Halune uses on this device. The choices are saved on this device and used on your next call.</p>
                <div className="settings-card">
                  <div className="device-field">
                    <label className="field-label" htmlFor="device-mic"><Mic size={15} /> Microphone</label>
                    <select id="device-mic" className="text-input role-select device-select" value={deviceChoice.mic} onChange={(e) => pickDevice('mic', e.target.value)}>
                      <option value="">Default microphone</option>
                      {deviceList.mics.map((d) => (
                        <option key={d.id} value={d.id}>{d.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="device-field">
                    <label className="field-label" htmlFor="device-camera"><Video size={15} /> Camera</label>
                    <select id="device-camera" className="text-input role-select device-select" value={deviceChoice.camera} onChange={(e) => pickDevice('camera', e.target.value)}>
                      <option value="">Default camera</option>
                      {deviceList.cameras.map((d) => (
                        <option key={d.id} value={d.id}>{d.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="device-field">
                    <label className="field-label" htmlFor="device-speaker"><Volume2 size={15} /> Speaker</label>
                    <select id="device-speaker" className="text-input role-select device-select" value={deviceChoice.speaker} onChange={(e) => pickDevice('speaker', e.target.value)}>
                      <option value="">Default speaker</option>
                      {deviceList.speakers.map((d) => (
                        <option key={d.id} value={d.id}>{d.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="settings-inline-row">
                    <div>
                      <div className="switch-row-title">Device names</div>
                      <div className="switch-row-desc">Allow microphone and camera access to show the real device names. On a computer, this also works with the Halune desktop app.</div>
                    </div>
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => refreshDevices(true)}>Show device names</button>
                  </div>
                  {deviceMessage && <p className="settings-inline-message">{deviceMessage}</p>}
                </div>
                <div className="settings-tip">
                  <Mic size={16} /> If your microphone is not found, check that it is plugged in and allowed in your system settings. In a call, the camera button turns your camera on and off.
                </div>
              </>
            )}

            {tab === 'notifications' && (
              <>
                <h3 className="settings-heading">Notifications</h3>
                <p className="settings-lead">Control the sounds Halune plays for messages and calls. To change notifications for one server, right-click or double-click its icon in the server list.</p>
                <div className="settings-card">
                  <SwitchRow
                    title="Friend message notifications"
                    description="Direct messages from friends can alert you. Turn this off to mute them. Group chats have their own mute button in the chat header."
                    checked={!draft.muteFriendNotifications}
                    onChange={(v) => set('muteFriendNotifications', !v)}
                  />
                  <div className="settings-divider" />
                  <SwitchRow
                    title="Notification sounds"
                    description="Play a soft chime when a new message arrives and a ring for incoming calls. In December the sounds are Christmas sounds. In October the sounds are Halloween sounds."
                    checked={!!draft.sounds}
                    onChange={(v) => set('sounds', v)}
                  />
                  <div className="settings-divider" />
                  <div className="settings-inline-row">
                    <div>
                      <div className="switch-row-title">Test your sounds</div>
                      <div className="switch-row-desc">Play the message chime, call ring or group call ring now.</div>
                    </div>
                    <div className="ae-inline">
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => playMessageSound()} title="Play the message sound for today">
                        <Play size={15} /> Message
                      </button>
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => playCallRingPreview()}>
                        <Play size={15} /> Call ring
                      </button>
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => playRingPreview()}>
                        <Play size={15} /> Group call ring
                      </button>
                    </div>
                  </div>
                </div>
                <div className="settings-card" style={{ marginTop: 12 }}>
                  <div className="settings-inline-row">
                    <div>
                      <div className="switch-row-title">Phone alerts when Halune is closed</div>
                      <div className="switch-row-desc">
                        {pushState.supported ? (
                          <>
                            Get a notification on this phone or browser even after you close the app. Add Halune to your Home screen for the best result.
                            {pushState.permission === 'denied' ? ' Notifications are blocked for Halune in this browser. Allow them in the browser or phone settings.' : ''}
                            {pushMessage ? ` ${pushMessage}` : ''}
                          </>
                        ) : isIos ? (
                          'On iPhone, alerts only work from the Home screen icon. Open Halune in Safari, tap Share, tap Add to Home Screen, then open the new Halune icon. Open Halune Settings, Notifications, and tap Turn on. iPhones need iOS 16.4 or later. A Safari tab cannot show Halune alerts.'
                        ) : (
                          'This browser cannot show Halune alerts when the app is closed. On Android, open Halune in Chrome and add it to your Home screen. On a computer, use the Halune desktop app or a browser that supports notifications.'
                        )}
                      </div>
                    </div>
                    {pushState.supported && (
                      <div className="ae-inline">
                        {pushState.enabled ? (
                          <>
                            <button type="button" className="btn btn-soft btn-sm" onClick={testPush} disabled={pushBusy}>
                              <Play size={15} /> Send test
                            </button>
                            <button type="button" className="btn btn-ghost btn-sm" onClick={turnOffPush} disabled={pushBusy}>
                              Turn off
                            </button>
                          </>
                        ) : (
                          <button type="button" className="btn btn-primary btn-sm" onClick={turnOnPush} disabled={pushBusy}>
                            <Bell size={15} /> Turn on
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="settings-tip">
                  <Bell size={16} /> Tip: Halune stays quiet for your own messages. On a computer, notifications still show when the window is minimised. On a phone, turn on phone alerts to get them when the app is closed.
                </div>
              </>
            )}

            {tab === 'account' && (
              <>
                <h3 className="settings-heading">Account &amp; server</h3>
                <p className="settings-lead">Your account details and the Halune server this app talks to.</p>

                <div className="settings-card">
                  <div className="account-row">
                    <span className="account-label">Username</span>
                    <span className="account-value">@{user.username}</span>
                  </div>
                  <div className="settings-divider" />
                  <div className="account-row">
                    <span className="account-label">Member since</span>
                    <span className="account-value">{formatMemberSince(user.createdAt)}</span>
                  </div>
                  <div className="settings-divider" />
                  <div className="account-row">
                    <span className="account-label">Signed in as</span>
                    <span className="account-value">{user.displayName}</span>
                  </div>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Change password</div>
                  <p className="settings-block-desc">Pick a new password with at least 6 characters. Use it the next time you log in on any device.</p>
                  <form className="auth-form" onSubmit={changePassword} noValidate>
                    <label className="field">
                      <span className="field-label">Current password</span>
                      <span className="input-wrap">
                        <Lock size={17} className="input-icon" />
                        <input
                          type={pwShow ? 'text' : 'password'}
                          value={pwCurrent}
                          onChange={(e) => setPwCurrent(e.target.value)}
                          placeholder="Your password now"
                          autoComplete="current-password"
                          maxLength={100}
                        />
                      </span>
                    </label>
                    <label className="field">
                      <span className="field-label">New password</span>
                      <span className="input-wrap">
                        <Lock size={17} className="input-icon" />
                        <input
                          type={pwShow ? 'text' : 'password'}
                          value={pwNew}
                          onChange={(e) => setPwNew(e.target.value)}
                          placeholder="At least 6 characters"
                          autoComplete="new-password"
                          maxLength={100}
                        />
                        <button
                          type="button"
                          className="input-action"
                          onClick={() => setPwShow((v) => !v)}
                          aria-label={pwShow ? 'Hide passwords' : 'Show passwords'}
                          title={pwShow ? 'Hide passwords' : 'Show passwords'}
                        >
                          {pwShow ? <EyeOff size={17} /> : <Eye size={17} />}
                        </button>
                      </span>
                    </label>
                    <label className="field">
                      <span className="field-label">Repeat new password</span>
                      <span className="input-wrap">
                        <Lock size={17} className="input-icon" />
                        <input
                          type={pwShow ? 'text' : 'password'}
                          value={pwConfirm}
                          onChange={(e) => setPwConfirm(e.target.value)}
                          placeholder="Type the new password again"
                          autoComplete="new-password"
                          maxLength={100}
                        />
                      </span>
                    </label>
                    {pwError && (
                      <div className="form-error" role="alert">
                        {pwError}
                      </div>
                    )}
                    {pwMessage && <div className="settings-inline-message">{pwMessage}</div>}
                    <div className="modal-actions">
                      <button type="submit" className="btn btn-primary btn-sm" disabled={pwBusy}>
                        {pwBusy ? <Spinner size={15} /> : <KeyRound size={15} />}
                        {pwBusy ? 'Saving…' : 'Change password'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="settings-block">
                  <div className="settings-block-title">Server connection</div>
                  <p className="settings-block-desc">
                    {isElectron
                      ? 'Halune Desktop uses the shared Halune server automatically, so your account and chats match your phone. To use another server, enter its URL here. Halune will restart and connect to it.'
                      : 'This browser tab uses the server that loaded the page by default. You can point it at another hosted Halune server here.'}
                  </p>
                  <div className="server-url-row">
                    <input
                      type="url"
                      className="text-input"
                      value={urlDraft}
                      onChange={(e) => {
                        setUrlDraft(e.target.value);
                        setUrlMessage('');
                      }}
                      placeholder={isElectron ? 'Local server (automatic)' : currentOrigin}
                      spellCheck="false"
                      autoCapitalize="none"
                      aria-label="Server URL"
                    />
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => applyServerUrl(false)} disabled={!urlDraft.trim()}>
                      Connect &amp; reload
                    </button>
                  </div>
                  <div className="server-url-meta">
                    <span>
                      <Globe size={14} /> Current: {API_BASE || currentOrigin}
                    </span>
                    <button type="button" className="link-btn" onClick={() => applyServerUrl(true)}>
                      <RotateCcw size={13} /> {isElectron ? 'Use built-in local server' : 'Reset to this page’s server'}
                    </button>
                  </div>
                  {urlMessage && <div className="settings-inline-message">{urlMessage}</div>}
                </div>

                <div className="settings-card danger-card">
                  <div>
                    <div className="switch-row-title">Log out</div>
                    <div className="switch-row-desc">You can log back in at any time. Your messages and settings stay saved.</div>
                  </div>
                  <button type="button" className="btn btn-danger-soft btn-sm" onClick={onLogout}>
                    <LogOut size={15} /> Log out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        <div className="settings-foot">
          <span className="settings-foot-hint">Changes apply to every device where you log in.</span>
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
              {saving ? <Spinner size={15} /> : <Check size={16} />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
    </>
  );
}

// ---------------------------------------------------------------- create / join server

export function ServerModal({ initialMode = 'create', onClose, onDone, notify, initialCode = '' }) {
  const [mode, setMode] = useState(initialMode === 'join' ? 'join' : 'create');
  const [name, setName] = useState('');
  const [color, setColor] = useState('#e5484d');
  const [iconValue, setIconValue] = useState('');
  const [code, setCode] = useState(initialCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialCode) setCode(initialCode);
  }, [initialCode]);

  async function create(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    const clean = name.trim();
    if (clean.length < 2) {
      setError('Give your server a name with at least 2 characters.');
      return;
    }
    setBusy(true);
    try {
      const server = await api.post('/api/servers', { name: clean, iconColor: color, iconValue: iconValue || undefined });
      onDone?.(server, 'created');
    } catch (err) {
      setError(err.message || 'Could not create the server.');
    } finally {
      setBusy(false);
    }
  }

  function extractServerUrl(text) {
    const m = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
    return m ? m[0].replace(/\/+$/, '') : null;
  }
  function extractCode(text) {
    let t = String(text || '').replace(/https?:\/\/[^\s"'<>]+/i, ' ');
    let m = t.match(/halune:\/\/invite\/([A-Za-z0-9]+)/i);
    if (m) return m[1];
    m = t.match(/invite\/([A-Za-z0-9]+)/i);
    if (m) return m[1];
    m = t.match(/code:\s*([A-Za-z0-9]+)/i);
    if (m) return m[1];
    const tokens = t.trim().split(/\s+/).filter(Boolean);
    const last = tokens[tokens.length - 1] || '';
    if (/^[A-Za-z0-9]{6,}$/.test(last)) return last;
    return t.trim();
  }

  async function join(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    const raw = code.trim();
    if (!raw) {
      setError('Enter an invite code or link.');
      return;
    }
    // If the pasted text names a different Halune server, switch to it first.
    const serverUrl = extractServerUrl(raw);
    if (serverUrl && serverUrl !== API_BASE) {
      const extracted = extractCode(raw);
      if (extracted) {
        try { localStorage.setItem('rovlo_pending_invite', extracted); } catch {}
      }
      if (window.rovlo?.setServerUrl) {
        window.rovlo.setServerUrl(serverUrl);
      } else {
        setServerOverride(serverUrl);
        window.location.reload();
      }
      return;
    }
    const clean = extractCode(raw);
    if (!clean) {
      setError('Enter an invite code or link.');
      return;
    }
    setBusy(true);
    try {
      const server = await api.post('/api/servers/join', { code: clean });
      onDone?.(server, 'joined');
    } catch (err) {
      setError(err.message || 'Could not join that server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} width={510} className="server-modal" labelledBy="server-modal-title">
      <CloseButton onClick={onClose} />
      <div className="modal-pad">
        <div className="modal-kicker">{mode === 'create' ? 'Start something new' : 'You have an invite'}</div>
        <h2 id="server-modal-title" className="modal-title">
          {mode === 'create' ? 'Create your own space' : 'Join a server'}
        </h2>
        <p className="modal-text">
          {mode === 'create'
            ? 'Your server starts with a #general text channel and a Lounge voice channel. Invite people once it is ready.'
            : 'Enter the invite code or invite link a server member shared with you.'}
        </p>

        <div className="segmented" role="tablist" aria-label="Create or join">
          <button type="button" role="tab" aria-selected={mode === 'create'} className={mode === 'create' ? 'active' : ''} onClick={() => { setMode('create'); setError(''); }}>
            Create a server
          </button>
          <button type="button" role="tab" aria-selected={mode === 'join'} className={mode === 'join' ? 'active' : ''} onClick={() => { setMode('join'); setError(''); }}>
            Join a server
          </button>
        </div>

        {mode === 'create' ? (
          <form className="modal-form" onSubmit={create}>
            <div className="settings-block">
              <div className="settings-block-title">Server icon</div>
              <ServerIconEditor name={name} color={color} value={iconValue} onColor={setColor} onValue={setIconValue} notify={notify} />
            </div>
            <label className="field">
              <span className="field-label">Server name</span>
              <span className="input-wrap">
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Red Cloud Crew" maxLength={48} autoFocus />
              </span>
            </label>
            <ErrorNote>{error}</ErrorNote>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? <Spinner size={15} /> : <Sparkles size={16} />}
                {busy ? 'Creating…' : 'Create server'}
              </button>
            </div>
          </form>
        ) : (
          <form className="modal-form" onSubmit={join}>
            <label className="field">
              <span className="field-label">Invite code or link</span>
              <span className="input-wrap input-code">
                <KeyRound size={17} className="input-icon" />
                <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD2345 or halune://invite/ABCD2345" maxLength={200} autoFocus spellCheck="false" />
              </span>
            </label>
            <ErrorNote>{error}</ErrorNote>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? <Spinner size={15} /> : <UserPlus size={16} />}
                {busy ? 'Joining…' : 'Join server'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- invite

export function InviteModal({ server, onClose, notify, confirmAction }) {
  const [busy, setBusy] = useState(false);
  const code = server.inviteCode;
  const serverBase = (API_BASE || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
  const inviteLink = `halune://invite/${code}`;
  const webLink = `${serverBase}/invite/${code}`;
  const canInvite = server.isOwner || (server.myPermissions || []).includes('manageInvites');
  const inviteText = `Join my server "${server.name}" on Halune!\nServer: ${serverBase}\nInvite code: ${code}\nOr open this link: ${webLink}`;

  async function copy(value, label) {
    const ok = await copyText(value);
    if (ok) notify?.(`${label} copied.`, 'success');
    else notify?.('Could not copy automatically. Select and copy the code manually.', 'error');
  }

  function regenerate() {
    confirmAction?.({
      title: 'Create a new invite code?',
      message: 'The old code will stop working immediately. People who already joined are not affected.',
      confirmLabel: 'Regenerate code',
      onConfirm: async () => {
        setBusy(true);
        try {
          await api.post(`/api/servers/${server.id}/invite/regenerate`);
          notify?.('A new invite code is ready.', 'success');
        } catch (err) {
          notify?.(err.message || 'Could not regenerate the invite code.', 'error');
        } finally {
          setBusy(false);
        }
      },
    });
  }

  return (
    <Modal onClose={onClose} width={480} className="invite-modal" labelledBy="invite-title">
      <CloseButton onClick={onClose} />
      <div className="modal-pad">
        <div className="invite-head">
          <ServerIcon server={server} size={52} />
          <div>
            <div className="modal-kicker">Invite people</div>
            <h2 id="invite-title" className="modal-title">
              {server.name}
            </h2>
          </div>
        </div>
        <p className="modal-text">Share this code with friends. They can enter it under Join a server to become a member.</p>

        <div className="invite-code-box">
          <span className="invite-code-label">Invite code</span>
          <span className="invite-code">{code}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => copy(code, 'Invite code')}>
            <Copy size={15} /> Copy code
          </button>
        </div>

        <div className="invite-code-box invite-link-box">
          <span className="invite-code-label">Invite link</span>
          <span className="invite-link">{inviteLink}</span>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => copy(inviteLink, 'Invite link')}>
            <Copy size={15} /> Copy link
          </button>
        </div>

        <div className="invite-actions-row">
          <button type="button" className="btn btn-soft" onClick={() => copy(inviteText, 'Invite message')}>
            <MessageSquare size={16} /> Copy invite message
          </button>
          {canInvite && (
            <button type="button" className="btn btn-ghost" onClick={regenerate} disabled={busy}>
              {busy ? <Spinner size={15} /> : <RefreshCw size={15} />} New code
            </button>
          )}
        </div>

        <div className="invite-note">
          <Shield size={15} /> Anyone with this code and a Halune account can join. You can create a fresh code at any time.
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- create / edit channel

export function ChannelModal({ server, channel = null, defaultType = 'text', defaultCategory = '', categoryMode = false, onClose, onDone, notify, confirmAction }) {
  const editing = !!channel;
  const [type, setType] = useState(channel?.type || defaultType);
  const [name, setName] = useState(channel?.name || '');
  const [category, setCategory] = useState(channel?.category || defaultCategory || '');
  const [topic, setTopic] = useState(channel?.topic || '');
  const [slowmodeSeconds, setSlowmodeSeconds] = useState(channel?.slowmodeSeconds || 0);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    const clean = name.trim();
    if (!clean) {
      setError('Give the channel a name.');
      return;
    }
    if (categoryMode && !category.trim()) {
      setError('Give the category a name.');
      return;
    }
    setBusy('save');
    try {
      let res;
      const textSettings = type === 'text' ? { topic: topic.trim(), slowmodeSeconds: Number(slowmodeSeconds) || 0 } : {};
      if (editing) {
        res = await api.patch(`/api/channels/${channel.id}`, { name: clean, category: category.trim(), ...textSettings });
      } else {
        res = await api.post(`/api/servers/${server.id}/channels`, { name: clean, type, category: category.trim(), ...textSettings });
      }
      onDone?.(res, editing ? 'updated' : 'created');
      notify?.(editing ? 'Channel updated.' : `${type === 'voice' ? 'Voice' : 'Text'} channel created.`, 'success');
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save the channel.');
    } finally {
      setBusy(null);
    }
  }

  function remove() {
    confirmAction?.({
      title: `Delete #${channel.name}?`,
      message:
        channel.type === 'voice'
          ? 'This removes the voice channel for everyone. Anyone currently connected will be disconnected.'
          : 'This removes the channel and all of its message history for everyone. This cannot be undone.',
      confirmLabel: 'Delete channel',
      danger: true,
      onConfirm: async () => {
        try {
          await api.del(`/api/channels/${channel.id}`);
          notify?.(`#${channel.name} was deleted.`, 'info');
          onDone?.(channel, 'deleted');
        } catch (err) {
          notify?.(err.message || 'Could not delete the channel.', 'error');
        }
      },
    });
  }

  return (
    <Modal onClose={onClose} width={470} className="channel-modal" labelledBy="channel-modal-title">
      <CloseButton onClick={onClose} />
      <form className="modal-pad" onSubmit={save}>
        <div className="modal-kicker">{editing ? 'Channel settings' : categoryMode ? 'New category' : server.name}</div>
        <h2 id="channel-modal-title" className="modal-title">
          {editing ? `Edit #${channel.name}` : categoryMode ? 'Create a category' : 'Create a channel'}
        </h2>
        {categoryMode && (
          <p className="modal-text">A category groups channels together in the sidebar. Pick a category name and a name for its first channel.</p>
        )}

        {!editing && !categoryMode && (
          <div className="channel-type-picker" role="group" aria-label="Channel type">
            <button type="button" className={`channel-type-card ${type === 'text' ? 'active' : ''}`} onClick={() => setType('text')} aria-pressed={type === 'text'}>
              <span className="channel-type-icon">
                <Hash size={20} />
              </span>
              <span>
                <strong>Text</strong>
                <small>Send messages, images and reactions</small>
              </span>
            </button>
            <button type="button" className={`channel-type-card ${type === 'voice' ? 'active' : ''}`} onClick={() => setType('voice')} aria-pressed={type === 'voice'}>
              <span className="channel-type-icon">
                <Volume2 size={20} />
              </span>
              <span>
                <strong>Voice</strong>
                <small>Hang out together with live audio</small>
              </span>
            </button>
          </div>
        )}

        <label className="field">
          <span className="field-label">Channel name</span>
          <span className="input-wrap">
            <span className="input-icon">{type === 'voice' ? <Volume2 size={17} /> : <Hash size={17} />}</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={type === 'voice' ? 'e.g. Game Night' : 'e.g. new-channel'} maxLength={40} autoFocus />
          </span>
        </label>

        <label className="field">
          <span className="field-label">
            Category <span className="field-optional">optional</span>
          </span>
          <span className="input-wrap">
            <input type="text" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Leave empty for the default group" maxLength={30} />
          </span>
          <span className="field-hint">Channels with the same category are grouped together in the sidebar. For example: Projects, Study, Gaming.</span>
        </label>

        {type === 'text' && (
          <>
            <label className="field">
              <span className="field-label">
                Topic <span className="field-optional">{topic.length}/200</span>
              </span>
              <span className="input-wrap">
                <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="What is this channel for?" maxLength={200} />
              </span>
              <span className="field-hint">The topic shows at the top of the channel.</span>
            </label>

            <label className="field">
              <span className="field-label">Slow mode</span>
              <span className="input-wrap">
                <select className="text-input role-select" value={slowmodeSeconds} onChange={(e) => setSlowmodeSeconds(Number(e.target.value))}>
                  <option value={0}>Off</option>
                  <option value={5}>5 seconds</option>
                  <option value={10}>10 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={60}>1 minute</option>
                  <option value={300}>5 minutes</option>
                  <option value={600}>10 minutes</option>
                  <option value={3600}>1 hour</option>
                </select>
              </span>
              <span className="field-hint">Limit how often each member can send a message in this channel.</span>
            </label>
          </>
        )}

        <ErrorNote>{error}</ErrorNote>

        <div className="modal-actions modal-actions-left">
          {editing ? (
            <button type="button" className="btn btn-danger-ghost" onClick={remove}>
              <Trash2 size={16} /> Delete channel
            </button>
          ) : null}
          <span className="flex-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!!busy}>
            {busy === 'save' ? <Spinner size={15} /> : null}
            {editing ? (busy === 'save' ? 'Saving…' : 'Save changes') : busy === 'save' ? 'Creating…' : 'Create channel'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- profile popup

const REPORT_REASONS = [
  { id: 'harassment', label: 'Harassment or bullying' },
  { id: 'hate', label: 'Hate speech' },
  { id: 'threats', label: 'Threats or violence' },
  { id: 'sexual_minors', label: 'Sexual content involving minors' },
  { id: 'spam', label: 'Spam or scam' },
  { id: 'other', label: 'Something else' },
];

function ReportModal({ target, onClose, notify, onDone }) {
  const [category, setCategory] = useState('harassment');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/api/reports', { userId: target.id, category, details });
      notify?.(res.message || 'Report sent.', 'success');
      onClose?.();
      onDone?.();
    } catch (err) {
      setError(err.message || 'Could not send the report.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} width={460} className="report-modal" labelledBy="report-title">
      <form className="modal-pad report-form" onSubmit={submit}>
        <h3 id="report-title" className="modal-title">
          Report {target.displayName}
        </h3>
        <p className="modal-text">
Tell us what this account did. Reports go to the app owner. Only the app owner can ban accounts from Halune.
        </p>
        <div className="report-categories" role="radiogroup" aria-label="Report reason">
          {REPORT_REASONS.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={category === r.id}
              className={`report-category ${category === r.id ? 'active' : ''}`}
              onClick={() => setCategory(r.id)}
            >
              <span className="report-radio" />
              {r.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field-label">
            Details <span className="field-optional">{details.length}/500</span>
          </span>
          <textarea
            className="input-area"
            rows={3}
            maxLength={500}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="What happened? Add messages, times or anything that helps."
          />
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="report-note">
          <Bot size={15} /> The automatic filter checks the account. The app owner decides if the account is banned.
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            {busy ? <Spinner size={15} /> : <Flag size={15} />}
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ProfileModal({ profile, viewerId, viewerIsAppOwner, presence, presenceReady, onClose, onOpenSettings, onMessage, onRefreshFriends, notify, confirmAction }) {
  const [data, setData] = useState(profile);
  const [busy, setBusy] = useState(null);
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    setData(profile);
  }, [profile]);

  const { user, relationship, mutualServers = [] } = data;
  const relType = relationship?.type || 'none';

  async function reload() {
    try {
      const res = await api.get(`/api/users/${user.id}`);
      setData(res);
    } catch {
      // Keep the current view if the refresh fails.
    }
  }

  async function run(kind, fn, successMessage) {
    if (busy) return;
    setBusy(kind);
    try {
      await fn();
      if (successMessage) notify?.(successMessage, 'success');
      await reload();
      onRefreshFriends?.();
    } catch (err) {
      notify?.(err.message || 'Something went wrong.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function addFriendWithMessage() {
    if (busy) return;
    setBusy('add');
    try {
      const res = await api.post('/api/friends/requests', { username: user.username });
      notify?.(res.status === 'accepted' ? `You and ${user.displayName} are now friends.` : `Friend request sent to ${user.displayName}.`, 'success');
      await reload();
      onRefreshFriends?.();
    } catch (err) {
      notify?.(err.message || 'Could not send the friend request.', 'error');
    } finally {
      setBusy(null);
    }
  }

  function removeFriend() {
    confirmAction?.({
      title: `Remove ${user.displayName}?`,
      message: 'You will no longer be friends. You can send a new friend request later.',
      confirmLabel: 'Remove friend',
      danger: true,
      onConfirm: () => run('remove', () => api.del(`/api/friends/${user.id}`), `${user.displayName} was removed from your friends.`),
    });
  }

  function unbanAccount() {
    confirmAction?.({
      title: `Unban ${user.displayName}?`,
      message: 'The person can log in and use Halune again.',
      confirmLabel: 'Unban account',
      danger: false,
      onConfirm: () => run('appunban', () => api.del(`/api/app/bans/${user.id}`), 'Account unbanned.'),
    });
  }

  const liveStatus = getPresence(user, presence, presenceReady);
  const statusMeta = STATUS_META[liveStatus] || STATUS_META.offline;

  return (
    <>
      <Modal onClose={onClose} width={440} className="profile-modal" labelledBy="profile-name">
      <div className="profile-banner" style={{ background: bannerBackground(user) }}>
        <CloseButton onClick={onClose} />
      </div>
      <div className="profile-body">
        <div className="profile-avatar-row">
          <div className="profile-avatar">
            <Avatar user={user} size={88} />
            <span className={`profile-status-dot status-${liveStatus}`} title={statusMeta.label} />
          </div>
          <div className="profile-actions">
            {relType === 'self' && (
              <button type="button" className="btn btn-soft btn-sm" onClick={() => { onClose?.(); onOpenSettings?.('profile'); }}>
                <Settings size={15} /> Edit profile
              </button>
            )}
            {relType === 'friends' && (
              <>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onMessage?.(user)}>
                  <MessageSquare size={16} /> Message
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={removeFriend} disabled={!!busy} title="Remove friend">
                  <UserMinus size={16} /> Remove
                </button>
              </>
            )}
            {relType === 'none' && (
              <button type="button" className="btn btn-primary btn-sm" onClick={addFriendWithMessage} disabled={!!busy}>
                {busy === 'add' ? <Spinner size={15} /> : <UserPlus size={16} />} Add friend
              </button>
            )}
            {relType === 'outgoing' && (
              <>
                <span className="pending-badge">Request sent</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!!busy}
                  onClick={() => run('cancel', () => api.del(`/api/friends/${user.id}`), 'Friend request cancelled.')}
                >
                  Cancel
                </button>
              </>
            )}
            {relType === 'incoming' && (
              <>
                <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run('accept', () => api.post(`/api/friends/requests/${relationship.friendshipId}/accept`), `You and ${user.displayName} are now friends.`)}>
                  {busy === 'accept' ? <Spinner size={15} /> : <Check size={16} />} Accept
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run('decline', () => api.post(`/api/friends/requests/${relationship.friendshipId}/decline`), 'Friend request declined.')}>
                  Decline
                </button>
              </>
            )}
            {relType !== 'self' && (
              <button type="button" className="btn btn-ghost btn-sm profile-report-btn" onClick={() => setReportOpen(true)} title="Report this account">
                <Flag size={15} /> Report
              </button>
            )}
            {viewerIsAppOwner && user.id !== viewerId && data.banned && (
              <button type="button" className="btn btn-soft btn-sm" onClick={unbanAccount} disabled={!!busy} title="Let this account use Halune again">
                {busy === 'appunban' ? <Spinner size={15} /> : <Check size={15} />} Unban account
              </button>
            )}
          </div>
        </div>

        <h2 id="profile-name" className="profile-name">
          {user.displayName}
          {user.serverTag && <ServerTagBadge tag={user.serverTag} />}
        </h2>
        <div className="profile-username">@{user.username}</div>

        <div className="profile-status-row">
          <span className={`status-chip status-chip-${liveStatus}`}>
            <span className={`status-dot-inline status-${liveStatus}`} /> {statusMeta.label}
          </span>
          {user.customStatus && <span className="profile-custom-status">{user.customStatus}</span>}
        </div>

        <div className="profile-section">
          <div className="profile-section-title">About me</div>
          <p className={`profile-bio ${user.bio ? '' : 'is-empty'}`}>{user.bio || 'No bio yet.'}</p>
        </div>

        <div className="profile-meta-grid">
          <div>
            <div className="profile-section-title">Member since</div>
            <div className="profile-meta-value">
              <Clock size={14} /> {formatMemberSince(user.createdAt)}
            </div>
          </div>
          {mutualServers.length > 0 && (
            <div>
              <div className="profile-section-title">Mutual servers</div>
              <div className="mutual-servers">
                {mutualServers.slice(0, 3).map((s) => (
                  <span className="mutual-chip" key={s.id} title={s.name}>
                    <ServerIcon server={s} size={22} /> {s.name}
                  </span>
                ))}
                {mutualServers.length > 3 && <span className="mutual-more">+{mutualServers.length - 3}</span>}
              </div>
            </div>
          )}
        </div>
      </div>
      </Modal>
      {reportOpen && <ReportModal target={user} onClose={() => setReportOpen(false)} notify={notify} onDone={reload} />}
    </>
  );
}

const OWNER_BAN_DURATIONS = [
  { value: 'perm', label: 'Permanent' },
  { value: '1', label: '1 hour' },
  { value: '24', label: '1 day' },
  { value: '168', label: '7 days' },
  { value: '720', label: '30 days' },
  { value: '2160', label: '90 days' },
];

/** App owner only: search usernames and ban or temp ban accounts from the whole app. */
export function AppOwnerBanPanel({ notify, onClose }) {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [target, setTarget] = useState(null);
  const [reason, setReason] = useState('');
  const [duration, setDuration] = useState('perm');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const query = q.trim();
        const res = await api.get(`/api/app/users${query ? `?q=${encodeURIComponent(query)}` : ''}`);
        if (!cancelled) setUsers(res.users || []);
      } catch (err) {
        if (!cancelled) notify?.(err.message || 'Could not load users.', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, tick, notify]);

  function pick(u, mode) {
    setTarget(u);
    setReason('');
    setDuration(mode === 'temp' ? '24' : 'perm');
  }

  async function submit(e) {
    e.preventDefault();
    if (!target || !reason.trim() || busy) return;
    setBusy('ban');
    try {
      const hours = duration === 'perm' ? null : Number(duration);
      await api.post('/api/app/bans', { userId: target.id, reason: reason.trim(), durationHours: hours });
      notify?.(hours ? `${target.displayName} is temp banned.` : `${target.displayName} is banned.`, 'success');
      setTarget(null);
      setReason('');
      setTick((t) => t + 1);
    } catch (err) {
      notify?.(err.message || 'Could not ban this account.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function unban(u) {
    if (busy) return;
    setBusy(`unban-${u.id}`);
    try {
      await api.del(`/api/app/bans/${u.id}`);
      notify?.(`${u.displayName} is unbanned.`, 'success');
      setTick((t) => t + 1);
    } catch (err) {
      notify?.(err.message || 'Could not unban this account.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal onClose={onClose} width={540} className="owner-ban-modal">
      <div className="modal-pad">
        <div className="modal-kicker">App owner only</div>
        <h3 className="modal-title">Ban accounts from Halune</h3>
        <p className="modal-text">Search a username to ban, temp ban or unban an account. Only you see this.</p>
        <div className="owner-ban-search">
          <Flag size={15} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search username..."
            aria-label="Search username"
            maxLength={40}
          />
        </div>

        {target && (
          <form className="owner-ban-form" onSubmit={submit}>
            <div className="owner-ban-target">
              <Avatar user={target} size={30} />
              <span>{target.displayName} <span className="owner-ban-user">@{target.username}</span></span>
            </div>
            <label className="field">
              <span className="field-label">Reason</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="breaking the Terms of Service"
                maxLength={200}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Duration</span>
              <select value={duration} onChange={(e) => setDuration(e.target.value)}>
                {OWNER_BAN_DURATIONS.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            </label>
            <div className="owner-ban-preview">
              <div>You have been banned for {reason.trim() || '_____'}</div>
              <div className="owner-ban-enforced">Ban enforced by Halune</div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-danger" disabled={!reason.trim() || !!busy}>
                {busy === 'ban' ? <Spinner size={15} /> : <Flag size={15} />} {duration === 'perm' ? 'Ban account' : 'Temp ban'}
              </button>
            </div>
          </form>
        )}

        <div className="owner-ban-list">
          {loading && users.length === 0 ? (
            <div className="owner-ban-empty"><Spinner size={16} /></div>
          ) : users.length === 0 ? (
            <div className="owner-ban-empty">No users found.</div>
          ) : (
            users.map((u) => (
              <div className="owner-ban-row" key={u.id}>
                <Avatar user={u} size={34} />
                <div className="owner-ban-info">
                  <div className="owner-ban-name">
                    {u.displayName} <span className="owner-ban-user">@{u.username}</span>
                    {u.isAppOwner && <span className="owner-ban-tag">Owner</span>}
                  </div>
                  {u.banned ? (
                    <div className="owner-ban-state is-banned">
                      Banned for: {u.banReason}
                      {u.bannedUntil ? ` · ends ${new Date(u.bannedUntil).toLocaleString()}` : ' · permanent'}
                    </div>
                  ) : (
                    <div className="owner-ban-state">Not banned</div>
                  )}
                </div>
                {u.banned ? (
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => unban(u)} disabled={!!busy}>
                    {busy === `unban-${u.id}` ? <Spinner size={14} /> : <Check size={14} />} Unban
                  </button>
                ) : u.isAppOwner ? null : (
                  <div className="owner-ban-actions">
                    <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => pick(u, 'ban')} disabled={!!busy}>Ban</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => pick(u, 'temp')} disabled={!!busy}>Temp ban</button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}

// Re-export the image lightbox here so App can import all overlays from one file if it wants.
// ---------------------------------------------------------------- group chats

export function NewGroupChatModal({ friends = [], onClose, onDone, notify }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function toggle(id) {
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function create(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!picked.length) {
      setError('Choose at least one friend for the group chat.');
      return;
    }
    setBusy(true);
    try {
      const group = await api.post('/api/group-chats', { name: name.trim(), userIds: picked });
      notify?.('Group chat made.', 'success');
      onDone?.(group);
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not make the group chat.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} width={470} className="channel-modal" labelledBy="new-group-title">
      <CloseButton onClick={onClose} />
      <form className="modal-pad" onSubmit={create}>
        <div className="modal-kicker">New conversation</div>
        <h2 id="new-group-title" className="modal-title">
          Make a group chat
        </h2>
        <p className="modal-text">Add your friends straight away. You do not need a server. Only the people in the group can see its messages.</p>

        <label className="field">
          <span className="field-label">
            Group name <span className="field-optional">optional</span>
          </span>
          <span className="input-wrap">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekend plans" maxLength={40} autoFocus />
          </span>
        </label>

        <div className="field-label group-field-top">
          Add friends
          {picked.length > 0 && <span className="field-optional"> {picked.length} chosen</span>}
        </div>
        {friends.length === 0 ? (
          <div className="pending-empty">You have no friends yet. Add friends first, then make a group chat.</div>
        ) : (
          <div className="group-friend-list">
            {friends.map((f) => {
              const on = picked.includes(f.user.id);
              return (
                <button
                  type="button"
                  key={f.friendshipId}
                  className={`group-friend-row ${on ? 'selected' : ''}`}
                  onClick={() => toggle(f.user.id)}
                  aria-pressed={on}
                >
                  <Avatar user={f.user} size={34} />
                  <span className="group-friend-text">
                    <span className="group-friend-name">{f.user.displayName}</span>
                    <span className="group-friend-sub">@{f.user.username}</span>
                  </span>
                  <span className="group-friend-check">{on && <Check size={16} />}</span>
                </button>
              );
            })}
          </div>
        )}

        <ErrorNote>{error}</ErrorNote>

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || picked.length === 0}>
            {busy ? <Spinner size={15} /> : <UserPlus size={16} />}
            {busy ? ' Making…' : ' Make group chat'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function GroupChatInfoModal({ group, user, friends = [], onClose, onUpdated, onLeft, notify, confirmAction }) {
  const chatId = -group.id;
  const [current, setCurrent] = useState(group);
  const [name, setName] = useState(group.name || '');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const isOwner = current.ownerId === user.id;
  const memberIds = new Set((current.members || []).map((m) => m.id));
  const friendChoices = friends.filter((f) => !memberIds.has(f.user.id));

  function apply(updated) {
    if (updated && updated.id) {
      setCurrent(updated);
      setName(updated.name || '');
    }
    onUpdated?.();
  }

  async function saveName(e) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) {
      setError('Give the group chat a name.');
      return;
    }
    if (busy) return;
    setError('');
    setBusy('name');
    try {
      const updated = await api.patch(`/api/group-chats/${chatId}`, { name: clean });
      apply(updated);
      notify?.('Group name saved.', 'success');
    } catch (err) {
      setError(err.message || 'Could not rename the group chat.');
    } finally {
      setBusy(null);
    }
  }

  async function saveLogo(patch) {
    if (busy) return;
    setError('');
    setBusy('logo');
    try {
      const updated = await api.patch(`/api/group-chats/${chatId}`, patch);
      apply(updated);
    } catch (err) {
      setError(err.message || 'Could not save the group logo.');
    } finally {
      setBusy(null);
    }
  }

  async function addFriend(f) {
    if (busy) return;
    setError('');
    setBusy(`add-${f.user.id}`);
    try {
      const updated = await api.post(`/api/group-chats/${chatId}/members`, { userId: f.user.id });
      apply(updated);
      notify?.(`${f.user.displayName} was added to the group chat.`, 'success');
    } catch (err) {
      setError(err.message || 'Could not add that friend.');
    } finally {
      setBusy(null);
    }
  }

  function removeMember(m) {
    if (busy) return;
    confirmAction?.({
      title: `Remove ${m.displayName}?`,
      message: `${m.displayName} will leave the group chat. They can still see old messages they already loaded, but they will not get new ones.`,
      confirmLabel: 'Remove member',
      danger: true,
      onConfirm: async () => {
        setError('');
        setBusy(`rm-${m.id}`);
        try {
          const res = await api.del(`/api/group-chats/${chatId}/members/${m.id}`);
          apply(res.group || null);
          notify?.(`${m.displayName} was removed from the group chat.`, 'info');
        } catch (err) {
          setError(err.message || 'Could not remove that member.');
        } finally {
          setBusy(null);
        }
      },
    });
  }

  function leaveGroup() {
    if (busy) return;
    const isLast = (current.members || []).length <= 1;
    confirmAction?.({
      title: 'Leave this group chat?',
      message: isLast ? 'You are the last member. The group chat and its messages will be deleted.' : 'You will stop getting new messages from this group chat. You can only come back if someone adds you again.',
      confirmLabel: 'Leave group chat',
      danger: true,
      onConfirm: async () => {
        setBusy('leave');
        try {
          await api.del(`/api/group-chats/${chatId}/members/${user.id}`);
          notify?.('You left the group chat.', 'info');
          onLeft?.();
          onClose?.();
        } catch (err) {
          setError(err.message || 'Could not leave the group chat.');
          notify?.(err.message || 'Could not leave the group chat.', 'error');
        } finally {
          setBusy(null);
        }
      },
    });
  }

  return (
    <Modal onClose={onClose} width={480} className="channel-modal" labelledBy="group-info-title">
      <CloseButton onClick={onClose} />
      <div className="modal-pad">
        <div className="modal-kicker">Group chat</div>
        <div className="group-info-head">
          <ServerIcon server={{ name: current.name, iconColor: current.iconColor, iconValue: current.iconValue }} size={52} />
          <div>
            <h2 id="group-info-title" className="modal-title group-info-title">
              {current.name}
            </h2>
            <p className="group-info-sub">
              {current.members?.length || 0} member{(current.members?.length || 0) === 1 ? '' : 's'} · {isOwner ? 'You own this group' : 'Made with friends'}
            </p>
          </div>
        </div>

        {isOwner && (
          <form className="group-rename-form" onSubmit={saveName}>
            <label className="field">
              <span className="field-label">Group name</span>
              <span className="input-wrap group-rename-wrap">
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Group name" />
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'name' || !name.trim() || name.trim() === current.name}>
                  {busy === 'name' ? <Spinner size={14} /> : <Check size={15} />} Save
                </button>
              </span>
            </label>
          </form>
        )}

        {isOwner && (
          <>
            <div className="field-label group-field-top">Group logo</div>
            <p className="group-logo-hint">Pick a colour or upload an image for this group chat. Only the owner can change it.</p>
            <ServerIconEditor
              name={current.name || 'Group'}
              color={current.iconColor || '#e5484d'}
              value={current.iconValue || ''}
              onColor={(c) => saveLogo({ iconColor: c })}
              onValue={(v) => saveLogo({ iconValue: v })}
              notify={notify}
            />
          </>
        )}

        <div className="field-label group-field-top">Members</div>
        <div className="group-member-list">
          {(current.members || []).map((m) => (
            <div className="group-member-row" key={m.id}>
              <Avatar user={m} size={34} />
              <span className="group-friend-text">
                <span className="group-friend-name">
                  {m.displayName}
                  {m.id === user.id ? ' (you)' : ''}
                </span>
                <span className="group-friend-sub">@{m.username}</span>
              </span>
              {m.id === current.ownerId && (
                <span className="group-owner-tag">
                  <Crown size={13} /> Owner
                </span>
              )}
              {isOwner && m.id !== user.id && (
                <button type="button" className="icon-btn" onClick={() => removeMember(m)} disabled={busy === `rm-${m.id}`} title={`Remove ${m.displayName}`} aria-label={`Remove ${m.displayName}`}>
                  <UserMinus size={16} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="field-label group-field-top">Add a friend</div>
        {friendChoices.length === 0 ? (
          <div className="pending-empty">All of your friends are already in this group chat.</div>
        ) : (
          <div className="group-friend-list">
            {friendChoices.map((f) => (
              <div className="group-member-row" key={f.friendshipId}>
                <Avatar user={f.user} size={34} />
                <span className="group-friend-text">
                  <span className="group-friend-name">{f.user.displayName}</span>
                  <span className="group-friend-sub">@{f.user.username}</span>
                </span>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => addFriend(f)} disabled={!!busy}>
                  {busy === `add-${f.user.id}` ? <Spinner size={14} /> : <UserPlus size={15} />} Add
                </button>
              </div>
            ))}
          </div>
        )}

        <ErrorNote>{error}</ErrorNote>

        <div className="modal-actions modal-actions-left">
          <button type="button" className="btn btn-danger-ghost" onClick={leaveGroup} disabled={busy === 'leave'}>
            <LogOut size={16} /> Leave group chat
          </button>
          <span className="flex-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ImageLightbox({ url, onClose }) {
  if (!url) return null;
  return (
    <div className="lightbox" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()} role="dialog" aria-label="Image preview">
      <button type="button" className="lightbox-close" onClick={onClose} aria-label="Close image preview">
        <X size={22} />
      </button>
      <img src={absoluteUrl(url)} alt="Shared image preview" />
      <a className="lightbox-open" href={absoluteUrl(url)} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>
        Open original
      </a>
    </div>
  );
}
