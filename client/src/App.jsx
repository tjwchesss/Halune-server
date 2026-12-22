import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { io } from './socket.js';
import { Check, AlertTriangle, Info, X, ShieldAlert } from 'lucide-react';
import { api, getToken, setToken, socketBase } from './api.js';
import { playMessageSound, startRingSound, stopRingSound, unlockAudio } from './sound.js';
import { syncPush, disablePush, showSystemNotification } from './push.js';
import { keepCallAudioAlive } from './devices.js';
import { hexToRgb, Spinner, ConfirmDialog, applyAppBackground, Logo } from './ui.jsx';
import { applyHolidayTheme, applySeasonalFont, dateKey, holidayBgName, logoForSeason } from './holidays.js';
import HolidayScene from './HolidayScene.jsx';
import AuthScreen from './AuthScreen.jsx';
import { ServerRail, HomeSidebar, ServerSidebar } from './Sidebar.jsx';
import ChatView from './Chat.jsx';
import VoiceView from './VoiceView.jsx';
import FriendsView from './Friends.jsx';
import MemberList from './Members.jsx';
import CallDock from './CallDock.jsx';
import GroupCallDock from './GroupCallDock.jsx';
import { useCall } from './useCall.js';
import { useGroupCall } from './useGroupCall.js';
import { useVoice } from './useVoice.js';
import {
  SettingsModal,
  ServerModal,
  InviteModal,
  ChannelModal,
  ProfileModal,
  AppOwnerBanPanel,
  NewGroupChatModal,
  GroupChatInfoModal,
  ImageLightbox,
} from './Modals.jsx';
import { ServerSettingsModal, AppDirectoryModal } from './ServerAdmin.jsx';
import { subscribeOutage, OUTAGE_MESSAGE } from './outage.js';

let toastCounter = 0;

/** Friendly notice at the top of the screen when the Halune servers are down. */
function OutageBanner() {
  const [down, setDown] = useState(false);
  useEffect(() => subscribeOutage((detail) => setDown(!!detail?.down)), []);
  if (!down) return null;
  return (
    <div className="outage-banner" role="status" aria-live="polite">
      <AlertTriangle size={15} />
      <span>{OUTAGE_MESSAGE}</span>
    </div>
  );
}

function messageMentionsUser(content, user) {
  if (!content || !user) return false;
  const text = String(content);
  for (const m of text.matchAll(/<@!?([^>]+)>/g)) {
    const tag = m[1].trim();
    if (tag === String(user.id)) return true;
    if (user.username && tag.toLowerCase() === String(user.username).toLowerCase()) return true;
  }
  if (user.username) {
    const escaped = String(user.username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^A-Za-z0-9._-])@${escaped}(?![A-Za-z0-9._-])`, 'i').test(text)) return true;
  }
  return false;
}

function serverModeForChannel(channelId, servers) {
  for (const sv of servers || []) {
    if ((sv.channels || []).some((c) => c.id === channelId)) return sv.notificationMode || 'all';
  }
  return 'all';
}

function serverModeById(serverId, servers) {
  const sv = (servers || []).find((s) => s.id === serverId);
  return sv?.notificationMode || 'all';
}

export default function App() {
  const [token, setTokenState] = useState(() => getToken());
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => !!getToken());
  const [socket, setSocket] = useState(null);

  const [servers, setServers] = useState([]);
  const [serverGroups, setServerGroups] = useState([]);
  const [unreadByServer, setUnreadByServer] = useState({});
  const [messagePopups, setMessagePopups] = useState([]);
  const [friendsData, setFriendsData] = useState({ friends: [], incoming: [], outgoing: [] });
  const [dms, setDms] = useState([]);
  const [presence, setPresence] = useState({});
  const [presenceReady, setPresenceReady] = useState(false);

  const [currentServerId, setCurrentServerId] = useState(null);
  const [selectedChannelId, setSelectedChannelId] = useState(null);
  const [selectedDmId, setSelectedDmId] = useState(null);
  // Phone layout: one screen at a time, like a phone app. Desktop ignores this.
  const [mobilePane, setMobilePane] = useState('list'); // list | friends | chat | voice
  const [showMembers, setShowMembers] = useState(() => {
    try {
      return localStorage.getItem('rovlo_show_members') !== '0';
    } catch {
      return true;
    }
  });

  const [settings, setSettings] = useState(null);
  const [initialJoinCode, setInitialJoinCode] = useState('');
  const [serverModal, setServerModal] = useState(null);
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false);
  const [appDirOpen, setAppDirOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [channelModal, setChannelModal] = useState(null);
  const [profileTarget, setProfileTarget] = useState(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [confirmState, setConfirmState] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [banned, setBanned] = useState(null);
  const [ownerBanOpen, setOwnerBanOpen] = useState(false);
  const [voiceRings, setVoiceRings] = useState({}); // channelId -> { until }
  const [holidayUnlocks, setHolidayUnlocks] = useState([]);
  const claimedHolidayForRef = useRef(null);

  // ---- Refs used inside long-lived socket listeners ----
  const userRef = useRef(user);
  userRef.current = user;
  const currentServerIdRef = useRef(currentServerId);
  currentServerIdRef.current = currentServerId;
  const selectedChannelIdRef = useRef(selectedChannelId);
  selectedChannelIdRef.current = selectedChannelId;
  const selectedDmIdRef = useRef(selectedDmId);
  selectedDmIdRef.current = selectedDmId;
  const dmsRef = useRef(dms);
  dmsRef.current = dms;
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const socketRef = useRef(null);
  const groupRingRef = useRef(false);
  const soundsRef = useRef(true);
  soundsRef.current = user?.sounds ?? true;

  // ---- Toasts ----
  const notify = useCallback((message, kind = 'info') => {
    const id = ++toastCounter;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), kind === 'error' ? 5500 : 3800);
  }, []);
  const dismissToast = (id) => setToasts((prev) => prev.filter((t) => t.id !== id));
  const confirmAction = useCallback((state) => setConfirmState(state), []);
  const showMessagePopup = useCallback((popup) => {
    const id = popup.key || `${Date.now()}-${Math.random()}`;
    setMessagePopups((prev) => [...prev.slice(-2), { ...popup, id }]);
    setTimeout(() => setMessagePopups((prev) => prev.filter((p) => p.id !== id)), 6500);
  }, []);
  // New message alert. The desktop app uses a Windows notification at the bottom-right of the screen
  // (where Discord notifications show). Phones and browsers use a real system notification at the
  // top of the screen when alerts are allowed. The in-app popup is only the fallback.
  const showMessageAlert = useCallback(
    (alert) => {
      const popup = {
        key: alert.key,
        title: alert.title,
        body: alert.body,
        serverId: alert.serverId,
        channelId: alert.channelId,
        dmId: alert.dmId,
      };
      const fallback = () => showMessagePopup(popup);
      if (window.rovlo?.notify) {
        Promise.resolve(
          window.rovlo.notify({
            title: alert.title,
            body: alert.body,
            serverId: alert.serverId,
            channelId: alert.channelId,
            dmId: alert.dmId,
          }),
        )
          .then((ok) => {
            if (ok === false) fallback();
          })
          .catch(fallback);
        return;
      }
      const url = alert.channelId
        ? `/app?channel=${alert.channelId}${alert.serverId ? `&server=${alert.serverId}` : ''}`
        : alert.dmId
          ? `/app?dm=${alert.dmId}`
          : '/app';
      showSystemNotification({
        title: alert.title,
        body: alert.body,
        // Same tag as server phone pushes, so the phone shows one alert, not two.
        tag: alert.tag || (alert.channelId ? `ch-${alert.channelId}` : alert.dmId ? `dm-${alert.dmId}` : alert.key ? `halune-${alert.key}` : undefined),
        url,
        channelId: alert.channelId,
        serverId: alert.serverId,
        dmId: alert.dmId,
      })
        .then((shown) => {
          if (!shown) fallback();
        })
        .catch(fallback);
    },
    [showMessagePopup],
  );

  // ---- Data loaders ----
  const refreshServers = useCallback(async () => {
    try {
      const data = await api.get('/api/servers');
      const list = data.servers || [];
      setServers(list);
      setServerGroups(data.groups || []);
      const cur = currentServerIdRef.current;
      if (cur && !list.some((s) => s.id === cur)) {
        setCurrentServerId(null);
        setSelectedChannelId(null);
      }
    } catch {
      // Auth errors are handled globally; background refreshes stay quiet.
    }
  }, []);

  const refreshFriends = useCallback(async () => {
    try {
      const data = await api.get('/api/friends');
      setFriendsData({ friends: data.friends || [], incoming: data.incoming || [], outgoing: data.outgoing || [] });
    } catch {
      // Quiet.
    }
  }, []);

  const refreshDms = useCallback(async () => {
    try {
      const data = await api.get('/api/dms');
      const list = data.dms || [];
      setDms(list);
      const cur = selectedDmIdRef.current;
      if (cur && !list.some((d) => d.id === cur)) {
        setSelectedDmId(null);
        setGroupInfoOpen(false);
      }
    } catch {
      // Quiet.
    }
  }, []);

  // ---- Session restore ----
  useEffect(() => {
    const saved = getToken();
    if (!saved) {
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    api
      .get('/api/auth/me')
      .then((data) => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        if (!cancelled) {
          setToken('');
          setTokenState('');
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The window menu bar is only for the app owner.
  useEffect(() => {
    window.rovlo?.setOwnerMenu?.(!!user?.isAppOwner);
  }, [user?.isAppOwner]);

  const logout = useCallback(() => {
    void disablePush();
    setToken('');
    setTokenState('');
    setUser(null);
    setServers([]);
    setServerGroups([]);
    setUnreadByServer({});
    setMessagePopups([]);
    setFriendsData({ friends: [], incoming: [], outgoing: [] });
    setDms([]);
    setPresence({});
    setPresenceReady(false);
    setCurrentServerId(null);
    setSelectedChannelId(null);
    setSelectedDmId(null);
    setMobilePane('list');
    setSettings(null);
    setServerModal(null);
    setServerSettingsOpen(false);
    setAppDirOpen(false);
    setInviteOpen(false);
    setHolidayUnlocks([]);
    claimedHolidayForRef.current = null;
    setChannelModal(null);
    setProfileTarget(null);
    setNewGroupOpen(false);
    setGroupInfoOpen(false);
    setConfirmState(null);
    setLightbox(null);
  }, []);

  useEffect(() => {
    const onLogout = () => logout();
    const onBanned = (e) => {
      const reason = e.detail?.reason || '';
      const until = e.detail?.until || null;
      logout();
      setBanned({ reason, until });
    };
    window.addEventListener('rovlo:logout', onLogout);
    window.addEventListener('rovlo:banned', onBanned);
    return () => {
      window.removeEventListener('rovlo:logout', onLogout);
      window.removeEventListener('rovlo:banned', onBanned);
    };
  }, [logout]);

  // On phones, the back gesture returns from a chat or friends screen to the list.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia('(max-width: 760px)').matches) return undefined;
    if (mobilePane === 'list') return undefined;
    window.history.pushState({ halunePane: mobilePane }, '');
    const onPop = () => setMobilePane('list');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [mobilePane]);

  // Electron menu: Rovlo > Settings (Ctrl+,)
  useEffect(() => {
    if (!window.rovlo?.onOpenSettings) return undefined;
    return window.rovlo.onOpenSettings(() => {
      if (userRef.current) setSettings({ tab: 'profile' });
    });
  }, []);

  // Clicking a notification (desktop or phone) opens the server channel or direct message.
  const openNotificationTarget = useCallback((payload) => {
    if (!payload) return;
    const channelId = payload.channelId ? Number(payload.channelId) : null;
    const dmId = payload.dmId ? Number(payload.dmId) : null;
    const sv = channelId ? serversRef.current.find((x) => (x.channels || []).some((c) => c.id === channelId)) : null;
    if (sv) {
      setCurrentServerId(sv.id);
      setSelectedChannelId(channelId);
      setSelectedDmId(null);
      clearServerUnread(sv.id);
      setMobilePane('chat');
    } else if (dmId) {
      setCurrentServerId(null);
      setSelectedChannelId(null);
      setSelectedDmId(dmId);
      setMobilePane('chat');
    }
  }, []);

  useEffect(() => {
    if (!window.rovlo?.onOpenChannel) return undefined;
    return window.rovlo.onOpenChannel((payload) => openNotificationTarget(payload));
  }, [openNotificationTarget]);

  // Phone push notification clicks arrive as a message from the service worker.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMessage = (e) => {
      if (e.data?.type === 'halune-open') openNotificationTarget(e.data.payload);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [openNotificationTarget]);

  // A phone notification that opened a fresh app window carries the target in the URL.
  const openedFromUrlRef = useRef(false);
  useEffect(() => {
    if (openedFromUrlRef.current || !user?.id) return;
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch {
      return;
    }
    const channel = Number(params.get('channel'));
    const dm = Number(params.get('dm'));
    if (!channel && !dm) {
      openedFromUrlRef.current = true;
      return;
    }
    if (channel && !servers.length) return;
    if (dm && !dms.length) return;
    openedFromUrlRef.current = true;
    openNotificationTarget({ channelId: channel || null, dmId: dm || null });
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignore.
    }
  }, [user?.id, servers, dms, openNotificationTarget]);

  // If phone alerts were already allowed on this device, connect them to this account again.
  useEffect(() => {
    if (!user?.id) return;
    void syncPush();
  }, [user?.id]);

  function handleAuth(data) {
    unlockAudio();
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    setPresenceReady(false);
  }

  // ---- Apply theme, accent, background colour, holiday background and font ----
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = user?.theme === 'light' ? 'light' : 'dark';
    const accent = user?.accentColor || '#ef4444';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-rgb', hexToRgb(accent).join(', '));
    applyAppBackground(root, user?.bgColor || '', user?.bgStyle || 'solid', accent);
    applyHolidayTheme(root, user?.holidayBg || '', accent);
    applySeasonalFont(root, user?.fontFamily || '', new Date());
  }, [user?.theme, user?.accentColor, user?.bgColor, user?.bgStyle, user?.fontFamily, user?.holidayBg]);

  // ---- Opening the app in December or October unlocks that year's holiday background ----
  useEffect(() => {
    if (!user?.id) return undefined;
    if (claimedHolidayForRef.current === user.id) return undefined;
    claimedHolidayForRef.current = user.id;
    let cancelled = false;
    api
      .post('/api/holidays/claim', { localDate: dateKey() })
      .then((res) => {
        if (cancelled) return;
        setHolidayUnlocks(res.unlocks || []);
        if (res.isNew && res.claimed) {
          notify(
            `You unlocked the ${holidayBgName(`${res.claimed.holiday}-${res.claimed.year}`)} background! Find it in Settings → Appearance.`,
            'success',
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id, notify]);

  useEffect(() => {
    try {
      localStorage.setItem('rovlo_show_members', showMembers ? '1' : '0');
    } catch {
      // Ignore storage errors.
    }
  }, [showMembers]);

  // ---- Initial data load after login ----
  useEffect(() => {
    if (!token || !user) return;
    setPresence({});
    setPresenceReady(false);
    refreshServers();
    refreshFriends();
    refreshDms();
    try {
      const pending = localStorage.getItem('rovlo_pending_invite');
      if (pending) {
        localStorage.removeItem('rovlo_pending_invite');
        setInitialJoinCode(pending);
        setServerModal({ mode: 'join' });
      }
    } catch {}
  }, [token, user?.id, refreshServers, refreshFriends, refreshDms]);

  // ---- Derived navigation state ----
  const currentServer = servers.find((s) => s.id === currentServerId) || null;
  const currentChannel = currentServer?.channels.find((c) => c.id === selectedChannelId) || null;
  const currentDm = dms.find((d) => d.id === selectedDmId) || null;

  // Keep channel selection valid when a server is selected or channels change.
  useEffect(() => {
    if (!currentServer) {
      if (selectedChannelId) setSelectedChannelId(null);
      return;
    }
    // On a phone, stay on the channel list until the user taps a channel.
    if (mobilePane === 'list' && typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches) return;
    if (!selectedChannelId || !currentServer.channels.some((c) => c.id === selectedChannelId)) {
      const sorted = [...currentServer.channels].sort((a, b) => a.position - b.position || a.id - b.id);
      const preferred = sorted.find((c) => c.type === 'text') || sorted[0];
      setSelectedChannelId(preferred ? preferred.id : null);
    }
  }, [currentServer, selectedChannelId, mobilePane]);

  const active = (() => {
    if (currentServer && currentChannel) {
      return { type: currentChannel.type === 'voice' ? 'voice' : 'channel', id: currentChannel.id, key: `c:${currentChannel.id}` };
    }
    if (!currentServerId && selectedDmId && currentDm) {
      return { type: 'dm', id: selectedDmId, key: `d:${selectedDmId}` };
    }
    return { type: currentServerId ? 'loading' : 'friends', id: null, key: 'home' };
  })();
  const activeRef = useRef(active);
  activeRef.current = active;

  // ---- Socket.IO connection + app-wide live events ----
  useEffect(() => {
    if (!token || !user) {
      setSocket(null);
      return undefined;
    }
    const s = io(socketBase(), {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
    });
    socketRef.current = s;
    setPresenceReady(false);

    const mergeUser = (u) => {
      if (!u) return;
      setServers((prev) =>
        prev.map((sv) => ({
          ...sv,
          members: sv.members.map((m) => (m.id === u.id ? { ...m, ...u } : m)),
        })),
      );
      const patchList = (list) => (list || []).map((item) => (item.user?.id === u.id ? { ...item, user: { ...item.user, ...u } } : item));
      setFriendsData((prev) => ({ friends: patchList(prev.friends), incoming: patchList(prev.incoming), outgoing: patchList(prev.outgoing) }));
      setDms((prev) =>
        prev.map((d) => {
          if (d.isGroup) {
            return { ...d, members: (d.members || []).map((m) => (m.id === u.id ? { ...m, ...u } : m)) };
          }
          return d.other?.id === u.id ? { ...d, other: { ...d.other, ...u } } : d;
        }),
      );
      setProfileTarget((prev) => (prev && prev.user?.id === u.id ? { ...prev, user: { ...prev.user, ...u } } : prev));
      if (u.id === userRef.current?.id) setUser((prev) => (prev ? { ...prev, ...u } : prev));
    };

    const onConnect = () => {
      setSocket(s);
      refreshServers();
      refreshFriends();
      refreshDms();
    };
    const onDisconnect = () => {
      setSocket((prev) => (prev === s ? null : prev));
    };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', () => {
      // AUTH failures surface through REST; transient errors reconnect automatically.
    });

    s.on('presence:sync', ({ statuses }) => {
      setPresence(statuses || {});
      setPresenceReady(true);
    });
    s.on('presence:update', ({ userId, status }) => {
      setPresence((prev) => {
        const next = { ...prev };
        if (!status || status === 'offline') delete next[userId];
        else next[userId] = status;
        return next;
      });
    });
    s.on('profile:updated', ({ user: u }) => mergeUser(u));
    s.on('user:updated', ({ user: u }) => {
      if (u) setUser((prev) => (prev ? { ...prev, ...u } : prev));
    });
    s.on('user:banned', ({ reason, bannedUntil } = {}) => {
      window.dispatchEvent(new CustomEvent('rovlo:banned', { detail: { reason: reason || '', until: bannedUntil || null } }));
    });

    s.on('server:updated', () => refreshServers());
    s.on('server:joined', () => refreshServers());
    s.on('server:member:joined', () => refreshServers());
    s.on('server:removed', ({ serverId, reason } = {}) => {
      refreshServers();
      notify(reason === 'banned' ? 'You were banned from that server.' : 'You were removed from that server.', 'info');
      if (currentServerIdRef.current === serverId) {
        setCurrentServerId(null);
        setSelectedChannelId(null);
        setServerSettingsOpen(false);
        setInviteOpen(false);
      }
    });
    s.on('server:left', ({ serverId }) => {
      refreshServers();
      if (currentServerIdRef.current === serverId) {
        setCurrentServerId(null);
        setSelectedChannelId(null);
        setServerSettingsOpen(false);
        setInviteOpen(false);
      }
    });
    s.on('server:deleted', ({ serverId }) => {
      refreshServers();
      if (currentServerIdRef.current === serverId) {
        setCurrentServerId(null);
        setSelectedChannelId(null);
        setServerSettingsOpen(false);
        setInviteOpen(false);
      }
    });

    s.on('friends:changed', () => refreshFriends());
    s.on('friend:request', ({ from }) => {
      refreshFriends();
      if (from) notify(`${from.displayName} sent you a friend request.`, 'info');
    });
    s.on('dm:new', () => refreshDms());
    s.on('message:new', (m) => {
      if (!m) return;
      if (m.dmId) refreshDms();
      if (m.author?.id === userRef.current?.id) return;
      const authorName = m.author?.displayName || m.author?.username || 'Someone';
      const preview = m.content ? String(m.content).slice(0, 140) : m.attachmentName ? `Sent ${m.attachmentName}` : 'Sent a message';
      if (m.channelId) {
        const sv = serversRef.current.find((x) => (x.channels || []).some((c) => c.id === m.channelId));
        const sid = sv?.id;
        const mode = sv?.notificationMode || 'all';
        if (mode === 'none') return;
        const mentioned = messageMentionsUser(m.content, userRef.current);
        if ((mode === 'mentions' || mode === 'mentions_calls') && !mentioned) return;
        const channel = (sv?.channels || []).find((c) => c.id === m.channelId);
        const viewing = currentServerIdRef.current === sid && selectedChannelIdRef.current === m.channelId;
        if (sid && !viewing) {
          setUnreadByServer((prev) => ({ ...prev, [sid]: (prev[sid] || 0) + 1 }));
          const title = `${authorName} · #${channel?.name || 'channel'}${sv ? ` · ${sv.name}` : ''}`;
          showMessageAlert({ key: `${m.id || Date.now()}`, title, body: preview, serverId: sid, channelId: m.channelId });
        }
        if (soundsRef.current) playMessageSound();
      } else if (m.dmId) {
        const chat = dmsRef.current.find((d) => d.id === m.dmId);
        // Muted group chats and muted friend messages stay quiet.
        if (chat?.muted) return;
        if (!chat?.isGroup && userRef.current?.muteFriendNotifications) return;
        const title = chat?.isGroup ? `${authorName} · ${chat.name}` : `${authorName} · Direct message`;
        showMessageAlert({ key: `${m.id || Date.now()}`, title, body: preview, dmId: m.dmId });
        if (soundsRef.current) playMessageSound();
      }
    });

    // Group calls: a voice channel starts ringing when someone joins it alone.
    s.on('voice:ring', ({ channelId, serverId }) => {
      if (!channelId) return;
      const sid = serverId || serversRef.current.find((sv) => (sv.channels || []).some((c) => c.id === channelId))?.id;
      const mode = serverModeById(sid, serversRef.current);
      setVoiceRings((prev) => ({ ...prev, [channelId]: { until: Date.now() + 45000, serverId: sid } }));
      if (soundsRef.current && (mode === 'all' || mode === 'mentions_calls')) playGroupRingSound();
    });
    const dropVoiceRing = (channelId) => {
      setVoiceRings((prev) => {
        if (!(channelId in prev)) return prev;
        const next = { ...prev };
        delete next[channelId];
        if (Object.keys(next).length === 0 && groupRingRef.current) {
          stopRingSound();
          groupRingRef.current = false;
        }
        return next;
      });
    };
    s.on('voice:ring:stop', ({ channelId }) => dropVoiceRing(channelId));
    s.on('voice:closed', ({ channelId }) => dropVoiceRing(channelId));

    return () => {
      s.removeAllListeners();
      s.disconnect();
      if (socketRef.current === s) socketRef.current = null;
      setSocket((prev) => (prev === s ? null : prev));
    };
  }, [token, user?.id, refreshServers, refreshFriends, refreshDms, notify, showMessagePopup, showMessageAlert]);

  // ---- Calls ----
  const callApi = useCall(socket, { notify, sounds: !!user?.sounds });
  const groupCallApi = useGroupCall(socket, { notify, sounds: !!user?.sounds, user });
  const voiceApi = useVoice(socket, { notify, sounds: !!user?.sounds });

  // Phones pause background tabs. Keep call audio in the page and resume it when needed.
  useEffect(() => keepCallAudioAlive(), []);
  const inAnyCall = !!(callApi.call || groupCallApi.call || voiceApi.voice);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = inAnyCall ? 'playing' : 'none';
    } catch {
      // Ignore browsers that do not allow this.
    }
  }, [inAnyCall]);

  // Show a notification when someone calls, even if the call panel is out of view.
  const incomingCallId = callApi.incoming?.callId || null;
  useEffect(() => {
    if (!incomingCallId) return;
    const fromUser = callApi.incoming?.fromUser;
    const name = fromUser?.displayName || fromUser?.username || 'Someone';
    showMessageAlert({ key: `call-${incomingCallId}`, tag: `call-${incomingCallId}`, title: `${name} is calling you`, body: 'Incoming voice call on Halune.' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingCallId, showMessageAlert]);
  const incomingGroupCallId = groupCallApi.incoming?.callId || null;
  useEffect(() => {
    if (!incomingGroupCallId) return;
    const inc = groupCallApi.incoming;
    const name = inc?.fromUser?.displayName || inc?.fromUser?.username || 'Someone';
    showMessageAlert({
      key: `call-${incomingGroupCallId}`,
      tag: `call-${incomingGroupCallId}`,
      title: `${name} started a group call`,
      body: inc?.chatName || 'Group chat',
      dmId: inc?.dmId,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingGroupCallId, showMessageAlert]);

  // A private call and a group call cannot run at the same time.
  useEffect(() => {
    if (groupCallApi.call && callApi.incoming) callApi.declineCall();
    if (callApi.call && groupCallApi.incoming) groupCallApi.declineGroupCall();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupCallApi.call, callApi.call, callApi.incoming, groupCallApi.incoming]);

  // ---- Group call ring loop ----
  const ringsRef = useRef(voiceRings);
  ringsRef.current = voiceRings;
  const voiceLiveRef = useRef({ voice: null, voiceStates: {} });
  voiceLiveRef.current = { voice: voiceApi.voice, voiceStates: voiceApi.voiceStates };
  const soundsOnNow = !!user?.sounds;
  useEffect(() => {
    if (!user?.id) return undefined;
    const tick = () => {
      const now = Date.now();
      const rings = ringsRef.current;
      const ids = Object.keys(rings);
      if (!ids.length) return;
      const expired = ids.filter((cid) => rings[cid].until <= now);
      if (expired.length) {
        setVoiceRings((prev) => {
          const next = { ...prev };
          for (const cid of expired) delete next[cid];
          return next;
        });
      }
      if (!soundsOnNow) return;
      const { voice, voiceStates } = voiceLiveRef.current;
      let shouldRing = false;
      for (const cid of ids) {
        if (rings[cid].until <= now) continue;
        const mode = serverModeById(rings[cid].serverId, serversRef.current);
        if (mode !== 'all' && mode !== 'mentions_calls') continue;
        const parts = voiceStates?.[cid] || [];
        if (!parts.length) continue;
        if (voice?.channelId === cid) {
          // In the call: ring only while you are alone. It stops when someone joins.
          if (parts.length <= 1) shouldRing = true;
        } else {
          // Still being called. Other people keep ringing until they join or the call ends.
          shouldRing = true;
        }
      }
      if (shouldRing) {
        startRingSound('group');
        groupRingRef.current = true;
      } else if (groupRingRef.current) {
        stopRingSound();
        groupRingRef.current = false;
      }
    };
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
      if (groupRingRef.current) {
        stopRingSound();
        groupRingRef.current = false;
      }
    };
  }, [user?.id, soundsOnNow]);

  // ---- Navigation handlers ----
  function clearServerUnread(serverId) {
    if (serverId == null) return;
    setUnreadByServer((prev) => {
      if (!prev[serverId]) return prev;
      const next = { ...prev };
      delete next[serverId];
      return next;
    });
  }
  function openMessageTarget(target) {
    if (!target) return;
    if (target.channelId) {
      const sv = serversRef.current.find((x) => (x.channels || []).some((c) => c.id === target.channelId));
      if (sv) {
        const ch = (sv.channels || []).find((c) => c.id === target.channelId);
        setCurrentServerId(sv.id);
        setSelectedChannelId(target.channelId);
        setSelectedDmId(null);
        setProfileTarget(null);
        setMobilePane(ch?.type === 'voice' ? 'voice' : 'chat');
        clearServerUnread(sv.id);
      }
    } else if (target.dmId) {
      setCurrentServerId(null);
      setSelectedChannelId(null);
      setSelectedDmId(target.dmId);
      setMobilePane('chat');
    }
    setMessagePopups([]);
  }
  function selectServer(id) {
    setCurrentServerId(id);
    setSelectedChannelId(null);
    setSelectedDmId(null);
    setProfileTarget(null);
    setMobilePane('list');
    clearServerUnread(id);
  }
  function goHome() {
    setCurrentServerId(null);
    setSelectedChannelId(null);
    setMobilePane('list');
  }
  function selectChannel(channel) {
    setSelectedChannelId(channel.id);
    setMobilePane(channel.type === 'voice' ? 'voice' : 'chat');
    clearServerUnread(currentServerIdRef.current);
  }
  function selectDm(id) {
    setCurrentServerId(null);
    setSelectedChannelId(null);
    setSelectedDmId(id);
    setMobilePane('chat');
  }
  function openFriends() {
    setSelectedDmId(null);
    setMobilePane('friends');
  }
  function openProfile(userId) {
    if (!userId || userId < 0) return;
    api
      .get(`/api/users/${userId}`)
      .then((data) => setProfileTarget(data))
      .catch((err) => notify(err.message || 'Could not open that profile.', 'error'));
  }
  function openSettings(tab = 'profile') {
    setProfileTarget(null);
    setSettings({ tab });
  }
  async function saveMemberNickname(serverId, targetId, nickname) {
    const res = await api.patch(`/api/servers/${serverId}/members/${targetId}/nickname`, { nickname });
    if (res.server) setServers((prev) => prev.map((sv) => (sv.id === serverId ? res.server : sv)));
    return res;
  }
  async function createServerGroup(name, color) {
    try {
      const res = await api.post('/api/server-groups', { name, color });
      if (res.groups) setServerGroups(res.groups);
      notify(`Group "${name}" made.`, 'success');
      return res.group || null;
    } catch (err) {
      notify(err.message || 'Could not make the group.', 'error');
      return null;
    }
  }
  async function updateServerGroup(groupId, patch) {
    try {
      const res = await api.patch(`/api/server-groups/${groupId}`, patch);
      if (res.groups) setServerGroups(res.groups);
      notify('Group saved.', 'success');
      return true;
    } catch (err) {
      notify(err.message || 'Could not save the group.', 'error');
      return false;
    }
  }
  async function deleteServerGroup(groupId) {
    try {
      const res = await api.del(`/api/server-groups/${groupId}`);
      if (res.groups) setServerGroups(res.groups);
      notify('Group deleted.', 'info');
      return true;
    } catch (err) {
      notify(err.message || 'Could not delete the group.', 'error');
      return false;
    }
  }
  async function setServerGroup(serverId, groupId) {
    try {
      const res = await api.put(`/api/servers/${serverId}/group`, { groupId });
      if (res.groups) setServerGroups(res.groups);
      return true;
    } catch (err) {
      notify(err.message || 'Could not move the server.', 'error');
      return false;
    }
  }
  async function toggleConversationMute(dmId, muted) {
    const chatName = dmsRef.current.find((d) => d.id === dmId)?.name || 'Group chat';
    try {
      await api.put(`/api/conversations/${dmId}/notifications`, { muted });
      setDms((prev) => prev.map((d) => (d.id === dmId ? { ...d, muted } : d)));
      notify(muted ? `${chatName} is muted.` : `${chatName} is unmuted.`, 'success');
    } catch (err) {
      notify(err.message || 'Could not save the notification setting.', 'error');
    }
  }

  async function toggleFriendNotifications() {
    const next = !userRef.current?.muteFriendNotifications;
    try {
      const res = await api.patch('/api/users/me', { muteFriendNotifications: next });
      setUser((prev) => ({ ...prev, ...(res.user || {}), muteFriendNotifications: next }));
      notify(next ? 'Friend message notifications are muted.' : 'Friend message notifications are on.', 'success');
    } catch (err) {
      notify(err.message || 'Could not save the notification setting.', 'error');
    }
  }

  async function setServerNotification(serverId, mode) {
    const serverName = serversRef.current.find((sv) => sv.id === serverId)?.name || 'Server';
    try {
      const res = await api.put(`/api/servers/${serverId}/notifications`, { mode });
      setServers((prev) =>
        prev.map((sv) => (sv.id === serverId ? { ...sv, ...(res.server || {}), notificationMode: res.server?.notificationMode || mode } : sv)),
      );
      notify(`Notification setting saved for ${serverName}.`, 'success');
      return true;
    } catch (err) {
      notify(err.message || 'Could not save the notification setting.', 'error');
      return false;
    }
  }

  function handleGroupCreated(group) {
    if (!group) return;
    setDms((prev) => [group, ...prev.filter((d) => d.id !== group.id)]);
    setProfileTarget(null);
    setCurrentServerId(null);
    setSelectedChannelId(null);
    setSelectedDmId(group.id);
    setMobilePane('chat');
  }

  async function handleMessageUser(targetUser) {
    try {
      const dm = await api.post('/api/dms', { userId: targetUser.id });
      setDms((prev) => [dm, ...prev.filter((d) => d.id !== dm.id)]);
      setProfileTarget(null);
      setCurrentServerId(null);
      setSelectedChannelId(null);
      setSelectedDmId(dm.id);
      setMobilePane('chat');
    } catch (err) {
      notify(err.message || 'Could not open a direct message.', 'error');
    }
  }

  function startPrivateCall(peer) {
    if (voiceApi.voice) {
      notify('Leave the voice channel before starting a private call.', 'info');
      return;
    }
    if (groupCallApi.busy) {
      notify('You are already in a call.', 'info');
      return;
    }
    if (callApi.incoming) return;
    callApi.startCall(peer);
  }

  function acceptIncomingCall() {
    // A private call and a voice channel both use the microphone; leave voice first.
    if (voiceApi.voice) voiceApi.leaveVoice();
    callApi.acceptCall();
  }

  function startGroupChatCall(chat) {
    if (!chat) return;
    if (voiceApi.voice) {
      notify('Leave the voice channel before starting a group call.', 'info');
      return;
    }
    if (callApi.busy) {
      notify('You are already in a call.', 'info');
      return;
    }
    if (groupCallApi.incoming) return;
    groupCallApi.startGroupCall({ id: chat.id, name: chat.name });
  }

  function acceptIncomingGroupCall() {
    if (voiceApi.voice) voiceApi.leaveVoice();
    groupCallApi.acceptGroupCall();
  }

  // ---- Server / channel actions ----
  async function handleServerDone(server, action) {
    setServerModal(null);
    const sorted = [...(server.channels || [])].sort((a, b) => a.position - b.position || a.id - b.id);
    const first = sorted.find((c) => c.type === 'text') || sorted[0];
    await refreshServers();
    setSelectedDmId(null);
    setSelectedChannelId(first ? first.id : null);
    setCurrentServerId(server.id);
    notify(action === 'created' ? `"${server.name}" is ready. Invite your friends!` : `You joined "${server.name}".`, 'success');
  }

  async function reorderChannels(channelIds) {
    const serverId = currentServerIdRef.current;
    if (!serverId) return;
    // Show the new order immediately, then save it and refresh from the server.
    setServers((prev) =>
      prev.map((sv) =>
        sv.id === serverId
          ? { ...sv, channels: sv.channels.map((c) => ({ ...c, position: channelIds.indexOf(c.id) })) }
          : sv,
      ),
    );
    try {
      await api.post(`/api/servers/${serverId}/channels/reorder`, { channelIds });
      await refreshServers();
    } catch (err) {
      notify(err.message || 'Could not reorder channels.', 'error');
      refreshServers();
    }
  }

  async function handleChannelDone(channel, action) {
    setChannelModal(null);
    await refreshServers();
    if (action === 'deleted') {
      if (selectedChannelIdRef.current === channel.id) {
        setSelectedChannelId(null);
        setMobilePane('list');
      }
    } else {
      setSelectedChannelId(channel.id);
      setMobilePane(channel.type === 'voice' ? 'voice' : 'chat');
    }
  }

  function requestLeaveServer(server) {
    if (!server) return;
    if (server.isOwner) {
      notify('Owners cannot leave. Delete the server in Server Settings instead.', 'info');
      return;
    }
    confirmAction({
      title: `Leave ${server.name}?`,
      message: 'You will lose access to its channels and messages until someone invites you again.',
      confirmLabel: 'Leave server',
      danger: true,
      onConfirm: async () => {
        try {
          await api.post(`/api/servers/${server.id}/leave`);
          notify(`You left ${server.name}.`, 'info');
          setCurrentServerId(null);
          setSelectedChannelId(null);
          setMobilePane('list');
          setServerSettingsOpen(false);
          setAppDirOpen(false);
          refreshServers();
        } catch (err) {
          notify(err.message || 'Could not leave the server.', 'error');
        }
      },
    });
  }

  function handleServerRemoved(serverId) {
    setServerSettingsOpen(false);
    setAppDirOpen(false);
    setInviteOpen(false);
    if (currentServerIdRef.current === serverId) {
      setCurrentServerId(null);
      setSelectedChannelId(null);
      setMobilePane('list');
    }
    refreshServers();
  }

  // ---- Derived voice info for the user panel ----
  let voiceInfo = null;
  if (voiceApi.voice) {
    for (const sv of servers) {
      const ch = sv.channels.find((c) => c.id === voiceApi.voice.channelId);
      if (ch) {
        voiceInfo = { channelName: ch.name, serverName: sv.name };
        break;
      }
    }
  }

  // ---- Early screens ----
  if (banned) {
    return (
      <div className="banned-screen">
        <div className="banned-card" role="alert">
          <Logo size={64} />
          <div className="banned-icon"><ShieldAlert size={26} /></div>
          <h1>This account is banned</h1>
          <p className="banned-lead">
            {banned.reason
              ? /^you have been banned/i.test(banned.reason)
                ? banned.reason
                : `You have been banned for ${banned.reason}. Ban enforced by Halune.`
              : 'You have been banned for breaking the Terms of Service. Ban enforced by Halune.'}
          </p>
          {banned.until && <div className="banned-reason"><strong>Ban ends:</strong> {new Date(banned.until).toLocaleString()}</div>}
          <p className="banned-note">Banned accounts cannot log in, send messages or join servers. Think this is a mistake? Contact the app owner to ask for an unban.</p>
          <button type="button" className="btn btn-primary" onClick={() => setBanned(null)}>
            Back to log in
          </button>
        </div>
      </div>
    );
  }
  if (authLoading) {
    return (
      <div className="splash">
        <OutageBanner />
        <img
          src={logoForSeason().src}
          alt="Halune"
          width="88"
          height="88"
          className={logoForSeason().seasonal ? 'seasonal' : undefined}
        />
        <Spinner size={22} />
      </div>
    );
  }
  if (!token || !user) {
    return (
      <>
        <OutageBanner />
        <AuthScreen onAuth={handleAuth} />
      </>
    );
  }

  const memberList =
    showMembers && currentServer ? (
      <MemberList
        serverId={currentServer.id}
        members={currentServer.members}
        roles={currentServer.roles || []}
        ownerId={currentServer.ownerId}
        presence={presence}
        presenceReady={presenceReady}
        onOpenProfile={openProfile}
        onSaveNickname={saveMemberNickname}
        notify={notify}
      />
    ) : null;

  const sharedVoiceProps = {
    voice: voiceApi.voice,
    voiceInfo,
    voiceStates: voiceApi.voiceStates,
    onToggleMute: voiceApi.toggleMute,
    onToggleDeafen: voiceApi.toggleDeafen,
    onLeaveVoice: voiceApi.leaveVoice,
  };

  return (
    <div className={`app-shell mobile-pane-${mobilePane} ${user.compact ? 'compact' : ''} ${user.holidayBg ? 'has-holiday' : ''}`}>
      <OutageBanner />
      {user.holidayBg && <HolidayScene id={user.holidayBg} />}
      <ServerRail
        servers={servers}
        groups={serverGroups}
        currentServerId={currentServerId}
        onSelectServer={selectServer}
        onGoHome={goHome}
        onCreateServer={() => setServerModal({ mode: 'create' })}
        onJoinServer={() => setServerModal({ mode: 'join' })}
        pendingCount={friendsData.incoming.length}
        onSetNotification={setServerNotification}
        unreadByServer={unreadByServer}
        onCreateGroup={createServerGroup}
        onUpdateGroup={updateServerGroup}
        onDeleteGroup={deleteServerGroup}
        onSetServerGroup={setServerGroup}
      />

      {currentServer ? (
        <ServerSidebar
          server={currentServer}
          user={user}
          presence={presence}
          presenceReady={presenceReady}
          selectedChannelId={selectedChannelId}
          onSelectChannel={selectChannel}
          onOpenChannelModal={(channel, opts = {}) => setChannelModal({ channel, defaultType: opts.defaultType || 'text', defaultCategory: opts.defaultCategory || '', categoryMode: !!opts.categoryMode })}
          onOpenServerSettings={() => setServerSettingsOpen(true)}
          onOpenInvite={() => setInviteOpen(true)}
          onOpenAppDirectory={() => setAppDirOpen(true)}
          onLeaveServer={() => requestLeaveServer(currentServer)}
          onReorderChannels={reorderChannels}
          onOpenSettings={openSettings}
          onOpenProfile={openProfile}
          {...sharedVoiceProps}
        />
      ) : (
        <HomeSidebar
          user={user}
          presence={presence}
          presenceReady={presenceReady}
          friendsData={friendsData}
          dms={dms}
          selectedDmId={selectedDmId}
          onOpenFriends={openFriends}
          onSelectDm={selectDm}
          onNewGroup={() => setNewGroupOpen(true)}
          onOpenSettings={openSettings}
          onOpenProfile={openProfile}
          {...sharedVoiceProps}
        />
      )}

      <main className="main-area">
        {currentServer && currentChannel ? (
          currentChannel.type === 'voice' ? (
            <VoiceView
              key={`voice-${currentChannel.id}`}
              channel={currentChannel}
              server={currentServer}
              user={user}
              voice={voiceApi.voice}
              voiceStates={voiceApi.voiceStates}
              remoteScreens={voiceApi.remoteScreens}
              localScreenStream={voiceApi.localScreenStream}
              remoteCameras={voiceApi.remoteCameras}
              localCameraStream={voiceApi.localCameraStream}
              presence={presence}
              presenceReady={presenceReady}
              onJoin={voiceApi.joinVoice}
              onLeave={voiceApi.leaveVoice}
              onToggleMute={voiceApi.toggleMute}
              onToggleDeafen={voiceApi.toggleDeafen}
              onToggleShare={(withAudio = true) => (voiceApi.voice?.sharing ? voiceApi.stopScreenShare() : voiceApi.startScreenShare(withAudio))}
              onToggleCamera={() => (voiceApi.voice?.camera ? voiceApi.stopCamera() : voiceApi.startCamera())}
              onSetPeerVolume={voiceApi.setPeerVolume}
              onOpenProfile={openProfile}
              memberList={memberList}
              showMembers={showMembers}
              onToggleMembers={() => setShowMembers((v) => !v)}
              onBack={() => setMobilePane('list')}
            />
          ) : (
            <ChatView
              key={`channel-${currentChannel.id}`}
              socket={socket}
              user={user}
              mode="channel"
              target={currentChannel}
              server={currentServer}
              presence={presence}
              presenceReady={presenceReady}
              memberList={memberList}
              showMembers={showMembers}
              onToggleMembers={() => setShowMembers((v) => !v)}
              onOpenProfile={openProfile}
              onOpenInvite={() => setInviteOpen(true)}
              notify={notify}
              confirmAction={confirmAction}
              onOpenImage={setLightbox}
              onBack={() => setMobilePane('list')}
            />
          )
        ) : currentServer && !currentChannel ? (
          <div className="main-loading">
            <Spinner size={26} />
          </div>
        ) : selectedDmId && currentDm ? (
          <ChatView
            key={`dm-${currentDm.id}`}
            socket={socket}
            user={user}
            mode="dm"
            target={{
              id: currentDm.id,
              other: currentDm.other,
              isGroup: !!currentDm.isGroup,
              name: currentDm.name,
              iconColor: currentDm.iconColor,
              iconValue: currentDm.iconValue,
              ownerId: currentDm.ownerId,
              members: currentDm.members,
            }}
            presence={presence}
            presenceReady={presenceReady}
            onOpenProfile={openProfile}
            onOpenGroupInfo={() => setGroupInfoOpen(true)}
            onStartCall={startPrivateCall}
            callBusy={callApi.busy || groupCallApi.busy}
            onStartGroupCall={startGroupChatCall}
            groupMuted={!!currentDm.muted}
            onToggleGroupMute={() => toggleConversationMute(currentDm.id, !currentDm.muted)}
            notify={notify}
            confirmAction={confirmAction}
            onOpenImage={setLightbox}
            onBack={() => setMobilePane('list')}
          />
        ) : (
          <FriendsView
            user={user}
            friendsData={friendsData}
            presence={presence}
            presenceReady={presenceReady}
            onOpenProfile={openProfile}
            onMessage={handleMessageUser}
            onRefresh={refreshFriends}
            onToggleMuteFriends={toggleFriendNotifications}
            confirmAction={confirmAction}
            notify={notify}
            onBack={() => setMobilePane('list')}
          />
        )}
      </main>

      <CallDock
        call={callApi.call}
        incoming={callApi.incoming}
        remoteStream={callApi.remoteStream}
        localScreenStream={callApi.localScreenStream}
        remoteScreenStream={callApi.remoteScreenStream}
        localCameraStream={callApi.localCameraStream}
        remoteCameraStream={callApi.remoteCameraStream}
        soundsOn={!!user.sounds}
        onAccept={acceptIncomingCall}
        onDecline={callApi.declineCall}
        onHangup={callApi.hangup}
        onToggleMute={callApi.toggleMute}
        onToggleDeafen={callApi.toggleDeafen}
        onToggleShare={(withAudio = true) => (callApi.call?.sharing ? callApi.stopScreenShare() : callApi.startScreenShare(withAudio))}
        onToggleCamera={() => (callApi.call?.camera ? callApi.stopCamera() : callApi.startCamera())}
        onSetPeerVolume={callApi.setPeerVolume}
      />

      <GroupCallDock
        call={groupCallApi.call}
        incoming={groupCallApi.incoming}
        participants={groupCallApi.participants}
        remoteScreens={groupCallApi.remoteScreens}
        localScreenStream={groupCallApi.localScreenStream}
        remoteCameras={groupCallApi.remoteCameras}
        localCameraStream={groupCallApi.localCameraStream}
        soundsOn={!!user.sounds}
        onAccept={acceptIncomingGroupCall}
        onDecline={groupCallApi.declineGroupCall}
        onHangup={groupCallApi.hangup}
        onToggleMute={groupCallApi.toggleMute}
        onToggleDeafen={groupCallApi.toggleDeafen}
        onToggleShare={(withAudio = true) => (groupCallApi.call?.sharing ? groupCallApi.stopScreenShare() : groupCallApi.startScreenShare(withAudio))}
        onToggleCamera={() => (groupCallApi.call?.camera ? groupCallApi.stopCamera() : groupCallApi.startCamera())}
        onSetPeerVolume={groupCallApi.setPeerVolume}
      />

      {settings && (
        <SettingsModal
          user={user}
          servers={servers}
          holidayUnlocks={holidayUnlocks}
          initialTab={settings.tab}
          onClose={() => setSettings(null)}
          onSave={(updated) => setUser((prev) => ({ ...prev, ...updated }))}
          onServersChanged={refreshServers}
          onLogout={() => {
            setSettings(null);
            logout();
          }}
          notify={notify}
        />
      )}

      {serverModal && <ServerModal initialMode={serverModal.mode} initialCode={initialJoinCode} onClose={() => { setServerModal(null); setInitialJoinCode(''); }} onDone={handleServerDone} notify={notify} />}

      {inviteOpen && currentServer && <InviteModal server={currentServer} onClose={() => setInviteOpen(false)} notify={notify} confirmAction={confirmAction} />}

      {serverSettingsOpen && currentServer && (
        <ServerSettingsModal
          server={currentServer}
          currentUserId={user.id}
          onClose={() => setServerSettingsOpen(false)}
          onUpdated={() => refreshServers()}
          onLeft={handleServerRemoved}
          onDeleted={handleServerRemoved}
          notify={notify}
          confirmAction={confirmAction}
        />
      )}

      {channelModal && currentServer && (
        <ChannelModal
          server={currentServer}
          channel={channelModal.channel}
          defaultType={channelModal.defaultType}
          defaultCategory={channelModal.defaultCategory}
          categoryMode={!!channelModal.categoryMode}
          onClose={() => setChannelModal(null)}
          onDone={handleChannelDone}
          notify={notify}
          confirmAction={confirmAction}
        />
      )}

      {appDirOpen && currentServer && (
        <AppDirectoryModal
          server={currentServer}
          onClose={() => setAppDirOpen(false)}
          onUpdated={() => refreshServers()}
          notify={notify}
        />
      )}

      {profileTarget && (
        <ProfileModal
          profile={profileTarget}
          viewerId={user.id}
          viewerIsAppOwner={!!user.isAppOwner}
          presence={presence}
          presenceReady={presenceReady}
          onClose={() => setProfileTarget(null)}
          onOpenSettings={openSettings}
          onMessage={handleMessageUser}
          onRefreshFriends={refreshFriends}
          notify={notify}
          confirmAction={confirmAction}
        />
      )}

      {user.isAppOwner && (
        <button
          type="button"
          className="owner-ban-fab"
          onClick={() => setOwnerBanOpen(true)}
          title="Ban or temp ban accounts (app owner only)"
        >
          <ShieldAlert size={17} /> Owner bans
        </button>
      )}
      {ownerBanOpen && user.isAppOwner && <AppOwnerBanPanel notify={notify} onClose={() => setOwnerBanOpen(false)} />}

      {newGroupOpen && (
        <NewGroupChatModal
          friends={friendsData.friends || []}
          onClose={() => setNewGroupOpen(false)}
          onDone={handleGroupCreated}
          notify={notify}
        />
      )}

      {groupInfoOpen && currentDm?.isGroup && (
        <GroupChatInfoModal
          group={currentDm}
          user={user}
          friends={friendsData.friends || []}
          onClose={() => setGroupInfoOpen(false)}
          onUpdated={refreshDms}
          onLeft={() => {
            setGroupInfoOpen(false);
            setSelectedDmId(null);
            refreshDms();
          }}
          notify={notify}
          confirmAction={confirmAction}
        />
      )}

      <ImageLightbox url={lightbox} onClose={() => setLightbox(null)} />

      {confirmState && <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />}

      {user.veilColor && !settings &&
        createPortal(<div className="colour-veil" style={{ background: user.veilColor }} aria-hidden="true" />, document.body)}

      {messagePopups.length > 0 && (
        <div className="msg-popup-stack" aria-live="polite">
          {messagePopups.map((p) => (
            <div
              key={p.id}
              className="msg-popup"
              role="button"
              tabIndex={0}
              onClick={() => openMessageTarget(p)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') openMessageTarget(p);
              }}
            >
              <div className="msg-popup-title">{p.title}</div>
              <div className="msg-popup-body">{p.body}</div>
              <button
                type="button"
                className="msg-popup-close"
                onClick={(e) => {
                  e.stopPropagation();
                  setMessagePopups((prev) => prev.filter((x) => x.id !== p.id));
                }}
                aria-label="Dismiss message popup"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role="status">
            <span className="toast-icon">
              {t.kind === 'success' ? <Check size={16} /> : t.kind === 'error' ? <AlertTriangle size={16} /> : <Info size={16} />}
            </span>
            <span className="toast-text">{t.message}</span>
            <button type="button" className="toast-close" onClick={() => dismissToast(t.id)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
