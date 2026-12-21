import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Hash,
  Users,
  UserPlus,
  Phone,
  PhoneOff,
  Bell,
  BellOff,
  Send,
  ImagePlus,
  Clapperboard,
  Paperclip,
  SmilePlus,
  Reply,
  Pencil,
  Trash2,
  X,
  Loader2,
  MessageSquare,
} from 'lucide-react';
import { api, absoluteUrl } from './api.js';
import { playSendSound } from './sound.js';
import {
  Avatar,
  EmojiPicker,
  ServerIcon,
  Spinner,
  STATUS_META,
  dayKey,
  formatDayLabel,
  formatFullTime,
  formatTime,
  getPresence,
  ServerTagBadge,
} from './ui.jsx';

const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const GIF_RULES = [
  'Safe for work only. No nudity or sexual content.',
  'No violence, gore, threats or hate.',
  'No drugs, weapons or illegal content.',
  'No personal info, spam, ads or scam links.',
  'Only real GIF files, up to 8 MB, 1024 x 1024 pixels and 300 frames.',
  'Break these rules and your account can be banned.',
];

function isImageUrl(url) {
  return /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(String(url || ''));
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSlowmode(seconds) {
  const n = Number(seconds) || 0;
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.round(n / 60)}m`;
  return `${Math.round(n / 3600)}h`;
}

function renderContent(content) {
  const parts = String(content || '').split(/(https?:\/\/[^\s<]+)/g);
  return parts.map((part, i) =>
    /^https?:\/\//i.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer noopener">
        {part}
      </a>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

export default function ChatView({
  socket,
  user,
  mode,
  target,
  server,
  presence,
  presenceReady,
  memberList = null,
  showMembers,
  onToggleMembers,
  onOpenProfile,
  onOpenInvite,
  onStartCall,
  onStartGroupCall,
  onOpenGroupInfo,
  groupMuted = false,
  onToggleGroupMute,
  callBusy = false,
  notify,
  confirmAction,
  onOpenImage,
  onBack,
}) {
  const isDM = mode === 'dm';
  const id = target.id;
  const key = `${mode}:${id}`;
  const isGroup = isDM && !!target.isGroup;
  const peer = isDM && !isGroup ? target.other : null;
  const chatName = isGroup ? target.name : peer?.displayName || '';

  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typingUsers, setTypingUsers] = useState([]);
  const [text, setText] = useState('');
  const [reply, setReply] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [emojiPicker, setEmojiPicker] = useState(null);
  const [showJump, setShowJump] = useState(false);
  const [gifPanel, setGifPanel] = useState(false);
  const [gifAck, setGifAck] = useState(false);

  const scrollRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const gifInputRef = useRef(null);
  const docInputRef = useRef(null);
  const composerEmojiRef = useRef(null);
  const atBottomRef = useRef(true);
  const typingTimeoutsRef = useRef(new Map());
  const lastTypingRef = useRef(0);
  const targetKeyRef = useRef(key);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const userIdRef = useRef(user.id);
  userIdRef.current = user.id;
  // Private nicknames this viewer set, for message authors and replies.
  const nickMapRef = useRef(new Map());
  nickMapRef.current = new Map(
    (!isDM ? server?.members || [] : []).filter((m) => m.nickname).map((m) => [m.id, m.nickname]),
  );

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    if (smooth && el.scrollTo) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setShowJump(false);
  }, []);

  // Load, subscribe and listen for live updates for this conversation.
  useEffect(() => {
    targetKeyRef.current = `${mode}:${id}`;
    let cancelled = false;
    atBottomRef.current = true;
    setMessages([]);
    setHasMore(false);
    setLoadingInitial(true);
    setLoadingOlder(false);
    setTypingUsers([]);
    setReply(null);
    setEditingId(null);
    setEditText('');
    setPendingAttachment(null);
    setUploading(false);
    setEmojiPicker(null);
    setShowJump(false);
    setGifPanel(false);
    setGifAck(false);
    setText('');
    lastTypingRef.current = 0;
    for (const timer of typingTimeoutsRef.current.values()) clearTimeout(timer);
    typingTimeoutsRef.current.clear();

    const matches = (m) => (mode === 'channel' ? m.channelId === id : m.dmId === id);

    if (socket) {
      if (mode === 'channel') socket.emit('channel:subscribe', { channelId: id });
      else socket.emit('dm:subscribe', { dmId: id });
    }

    const fetchPage = async () => {
      try {
        const data = await api.get(`/api/${mode === 'channel' ? 'channels' : 'dms'}/${id}/messages?limit=50`);
        if (cancelled) return;
        setMessages((prev) => {
          const list = data.messages;
          const lastId = list.length ? list[list.length - 1].id : 0;
          const map = new Map(list.map((m) => [m.id, m]));
          // Keep messages that arrived over the socket while this request was in flight.
          for (const m of prev) {
            if (matches(m) && m.id > lastId) map.set(m.id, m);
          }
          return [...map.values()].sort((a, b) => a.id - b.id);
        });
        setHasMore(!!data.hasMore);
        atBottomRef.current = true;
        requestAnimationFrame(() => scrollToBottom());
      } catch (err) {
        if (!cancelled) notifyRef.current?.(err.message || 'Could not load messages.', 'error');
      } finally {
        if (!cancelled) setLoadingInitial(false);
      }
    };
    fetchPage();

    const onNew = (m) => {
      if (!matches(m)) return;
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      setTypingUsers((prev) => prev.filter((u) => u.id !== m.author.id));
      if (m.author.id === userIdRef.current || atBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom());
      } else {
        setShowJump(true);
      }
    };
    const onUpdate = (m) => {
      if (!matches(m)) return;
      setMessages((prev) => prev.map((x) => (x.id === m.id ? m : x)));
    };
    const onDelete = (d) => {
      setMessages((prev) => prev.filter((x) => x.id !== d.id));
    };
    const onTyping = (d) => {
      const roomId = d.channelId !== undefined ? d.channelId : d.dmId;
      if (roomId !== id || !d.user || d.user.id === userIdRef.current) return;
      const typingName = nickMapRef.current.get(d.user.id) || d.user.displayName;
      setTypingUsers((prev) => (prev.some((u) => u.id === d.user.id) ? prev : [...prev, { id: d.user.id, name: typingName }]));
      const timers = typingTimeoutsRef.current;
      if (timers.has(d.user.id)) clearTimeout(timers.get(d.user.id));
      timers.set(
        d.user.id,
        setTimeout(() => {
          setTypingUsers((prev) => prev.filter((u) => u.id !== d.user.id));
          timers.delete(d.user.id);
        }, 4500),
      );
    };

    if (socket) {
      socket.on('message:new', onNew);
      socket.on('message:update', onUpdate);
      socket.on('message:delete', onDelete);
      if (mode === 'channel') socket.on('typing:start', onTyping);
      else socket.on('dm:typing', onTyping);
    }

    return () => {
      cancelled = true;
      if (socket) {
        socket.off('message:new', onNew);
        socket.off('message:update', onUpdate);
        socket.off('message:delete', onDelete);
        socket.off('typing:start', onTyping);
        socket.off('dm:typing', onTyping);
        // Stay in the channel room so new messages still trigger notifications.
      }
      for (const timer of typingTimeoutsRef.current.values()) clearTimeout(timer);
      typingTimeoutsRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, mode, id, scrollToBottom]);

  // Auto-grow the composer.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 168)}px`;
  }, [text]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    atBottomRef.current = nearBottom;
    if (nearBottom) setShowJump(false);
  };

  async function loadOlder() {
    if (loadingOlder || !hasMore) return;
    const first = messagesRef.current[0];
    if (!first) return;
    const requestKey = key;
    const el = scrollRef.current;
    const prevHeight = el?.scrollHeight || 0;
    const prevTop = el?.scrollTop || 0;
    setLoadingOlder(true);
    try {
      const data = await api.get(`/api/${mode === 'channel' ? 'channels' : 'dms'}/${id}/messages?limit=50&before=${first.id}`);
      if (targetKeyRef.current !== requestKey) return;
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        return [...data.messages.filter((m) => !existing.has(m.id)), ...prev];
      });
      setHasMore(!!data.hasMore);
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight - prevHeight + prevTop;
      });
    } catch (err) {
      notifyRef.current?.(err.message || 'Could not load older messages.', 'error');
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleTextChange(e) {
    const value = e.target.value;
    setText(value);
    if (value.trim() && socket) {
      const now = Date.now();
      if (now - lastTypingRef.current > 2200) {
        lastTypingRef.current = now;
        if (mode === 'channel') socket.emit('typing', { channelId: id });
        else socket.emit('dm:typing', { dmId: id });
      }
    }
  }

  async function pickFile(e) {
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
      setPendingAttachment({ url: res.url, name: file.name || 'Image', size: file.size, image: true });
    } catch (err) {
      notify?.(err.message || 'Image upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function pickAnyFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      notify?.('File is too large. The limit is 250 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const smallImage = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) && file.size <= 8 * 1024 * 1024;
      if (smallImage) {
        const res = await api.upload(file);
        setPendingAttachment({ url: res.url, name: file.name || 'Image', size: file.size, image: true });
      } else {
        const res = await api.uploadFile(file);
        setPendingAttachment({ url: res.url, name: res.name || file.name || 'file', size: res.size || file.size, image: false });
      }
    } catch (err) {
      notify?.(err.message || 'File upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function pickGif(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'image/gif' && !/\.gif$/i.test(file.name || '')) {
      notify?.('Choose a GIF file (.gif).', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      notify?.('GIF is too large. The limit is 8 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const res = await api.uploadGif(file);
      setPendingAttachment({ url: res.url, name: file.name || 'GIF', size: file.size, image: true, gif: true });
      setGifAck(false);
      setGifPanel(false);
    } catch (err) {
      notify?.(err.message || 'GIF upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function sendMessage() {
    const content = text.trim();
    if (sending || uploading || (!content && !pendingAttachment)) return;
    if (pendingAttachment?.gif && !gifAck) {
      notify?.('Confirm that the GIF follows the GIF rules before sending.', 'error');
      return;
    }
    // Slash commands go to Frankbot when Frankbot is installed in this server.
    if (!isDM && !pendingAttachment && content.startsWith('/') && server?.id) {
      setSending(true);
      try {
        const res = await api.post(`/api/servers/${server.id}/bot/command`, { channelId: id, content });
        const created = res.message;
        if (created && targetKeyRef.current === key) {
          setMessages((prev) => (prev.some((x) => x.id === created.id) ? prev : [...prev, created]));
          atBottomRef.current = true;
          requestAnimationFrame(() => scrollToBottom());
        }
        setText('');
        setReply(null);
        setEmojiPicker(null);
        lastTypingRef.current = 0;
        requestAnimationFrame(() => textareaRef.current?.focus());
      } catch (err) {
        notify?.(err.message || 'The command failed.', 'error');
      } finally {
        setSending(false);
      }
      return;
    }
    const requestKey = key;
    setSending(true);
    const replyTo = reply?.id || null;
    const attachmentUrl = pendingAttachment?.url || undefined;
    try {
      const created = await api.post(`/api/${mode === 'channel' ? 'channels' : 'dms'}/${id}/messages`, {
        content,
        attachmentUrl,
        attachmentName: pendingAttachment?.name || undefined,
        attachmentSize: pendingAttachment?.size || undefined,
        gifConfirmed: pendingAttachment?.gif ? true : undefined,
        replyTo: replyTo || undefined,
      });
      if (targetKeyRef.current === requestKey) {
        setMessages((prev) => (prev.some((x) => x.id === created.id) ? prev : [...prev, created]));
        atBottomRef.current = true;
        requestAnimationFrame(() => scrollToBottom());
      }
      setText('');
      setPendingAttachment(null);
      setGifAck(false);
      setReply(null);
      setEmojiPicker(null);
      lastTypingRef.current = 0;
      playSendSound();
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err) {
      notify?.(err.message || 'Message was not sent.', 'error');
    } finally {
      setSending(false);
    }
  }

  function handleComposerKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  }

  async function saveEdit(m) {
    const content = editText.trim();
    if (!content) {
      notify?.('A message cannot be empty.', 'error');
      return;
    }
    try {
      const updated = await api.patch(`/api/messages/${m.id}`, { content });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? updated : x)));
      setEditingId(null);
    } catch (err) {
      notify?.(err.message || 'Could not edit the message.', 'error');
    }
  }

  function deleteMessage(m) {
    confirmAction?.({
      title: 'Delete message',
      message: 'This message will be removed for everyone in this conversation. This cannot be undone.',
      confirmLabel: 'Delete message',
      danger: true,
      onConfirm: async () => {
        try {
          await api.del(`/api/messages/${m.id}`);
          setMessages((prev) => prev.filter((x) => x.id !== m.id));
        } catch (err) {
          notifyRef.current?.(err.message || 'Could not delete the message.', 'error');
        }
      },
    });
  }

  async function toggleReaction(m, emoji) {
    setEmojiPicker(null);
    try {
      const updated = await api.post(`/api/messages/${m.id}/reactions`, { emoji });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? updated : x)));
    } catch (err) {
      notifyRef.current?.(err.message || 'Could not add the reaction.', 'error');
    }
  }

  function openReactionPicker(m, e) {
    const keyName = `m${m.id}`;
    setEmojiPicker((cur) => (cur?.key === keyName ? null : { key: keyName, anchorEl: e.currentTarget, above: true }));
  }

  function startReply(m) {
    setReply({
      id: m.id,
      authorName: m.author.displayName,
      preview: m.content || (m.attachmentUrl ? (isImageUrl(m.attachmentUrl) ? 'an image' : m.attachmentName || 'a file') : ''),
    });
    setEditingId(null);
    setEmojiPicker(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function startEdit(m) {
    setEditingId(m.id);
    setEditText(m.content);
    setReply(null);
    setEmojiPicker(null);
  }

  // ---- Derived display data ----
  const canManageMessages = !isDM && (server?.ownerId === user.id || (server?.myPermissions || []).includes('manageMessages'));
  const status = isDM && !isGroup ? getPresence(peer, presence, presenceReady) : null;
  const statusLabel = status ? STATUS_META[status]?.label : '';
  const senderName = user.displayName || user.username;
  const typingLabel =
    typingUsers.length === 0
      ? ''
      : typingUsers.length === 1
        ? `${typingUsers[0].name} is typing`
        : typingUsers.length === 2
          ? `${typingUsers[0].name} and ${typingUsers[1].name} are typing`
          : 'Several people are typing';

  let prevMessage = null;
  const rendered = messages.map((m) => {
    const sameDay = prevMessage && dayKey(prevMessage.createdAt) === dayKey(m.createdAt);
    const newDay = !sameDay;
    const grouped =
      !!prevMessage &&
      sameDay &&
      prevMessage.author.id === m.author.id &&
      !m.replyTo &&
      !prevMessage.replyTo &&
      new Date(m.createdAt).getTime() - new Date(prevMessage.createdAt).getTime() < 5 * 60 * 1000;
    // Apply the viewer's private nicknames to the author and the replied-to author.
    const authorNick = !isDM && m.author?.id > 0 ? nickMapRef.current.get(m.author.id) : '';
    const replyNick = !isDM && m.replyTo?.author?.id > 0 ? nickMapRef.current.get(m.replyTo.author.id) : '';
    const viewMessage =
      authorNick || replyNick
        ? {
            ...m,
            author: authorNick ? { ...m.author, displayName: authorNick } : m.author,
            replyTo: m.replyTo && replyNick ? { ...m.replyTo, author: { ...m.replyTo.author, displayName: replyNick } } : m.replyTo,
          }
        : m;
    const node = (
      <MessageRow
        key={m.id}
        message={viewMessage}
        grouped={grouped}
        newDay={newDay}
        user={user}
        canManageMessages={canManageMessages}
        editing={editingId === m.id}
        editText={editText}
        setEditText={setEditText}
        onSaveEdit={() => saveEdit(m)}
        onCancelEdit={() => setEditingId(null)}
        onStartEdit={() => startEdit(m)}
        onReply={() => startReply(viewMessage)}
        onDelete={() => deleteMessage(m)}
        onReact={(emoji) => toggleReaction(m, emoji)}
        onOpenPicker={(e) => openReactionPicker(m, e)}
        pickerOpen={emojiPicker?.key === `m${m.id}`}
        onOpenProfile={onOpenProfile}
        presence={presence}
        presenceReady={presenceReady}
        onOpenImage={onOpenImage}
      />
    );
    prevMessage = m;
    return node;
  });

  return (
    <div className="chat-shell">
      <div className="chat-main">
        <header className="chat-header">
          {onBack && (
            <button type="button" className="icon-btn mobile-back-btn" onClick={onBack} aria-label="Back to the list" title="Back">
              <ArrowLeft size={20} />
            </button>
          )}
          {isGroup ? (
            <button type="button" className="chat-header-dm" onClick={() => onOpenGroupInfo?.(target)} title="Group chat info">
              <ServerIcon server={{ name: target.name, iconColor: target.iconColor, iconValue: target.iconValue }} size={34} />
              <span className="chat-header-titles">
                <span className="chat-header-name">{target.name}</span>
                <span className="chat-header-sub">
                  {target.members?.length || 0} members
                  {target.members?.length ? ` · ${target.members.slice(0, 3).map((m) => (m.id === user.id ? 'You' : m.displayName)).join(', ')}${target.members.length > 3 ? '…' : ''}` : ''}
                </span>
              </span>
            </button>
          ) : isDM ? (
            <button type="button" className="chat-header-dm" onClick={() => onOpenProfile?.(peer.id)} title="View profile">
              <Avatar user={peer} size={34} showStatus presence={presence} presenceReady={presenceReady} />
              <span className="chat-header-titles">
                <span className="chat-header-name">{peer.displayName}</span>
                <span className="chat-header-sub">
                  {statusLabel}
                  {peer.customStatus ? ` · ${peer.customStatus}` : ''}
                </span>
              </span>
            </button>
          ) : (
            <div className="chat-header-main">
              <span className="chat-header-icon">
                <Hash size={22} />
              </span>
              <h2 className="chat-header-name">{target.name}</h2>
              {target.topic && (
                <span className="chat-header-topic" title={target.topic}>
                  {target.topic}
                </span>
              )}
              <span className="chat-header-tag">
                {target.slowmodeSeconds > 0 ? `Slow mode ${formatSlowmode(target.slowmodeSeconds)}` : 'Text channel'}
              </span>
            </div>
          )}

          <div className="chat-header-actions">
            {isGroup ? (
              <>
                <button
                  type="button"
                  className={`icon-btn header-action ${groupMuted ? 'is-active' : ''}`}
                  onClick={() => onToggleGroupMute?.()}
                  title={groupMuted ? 'Unmute group chat' : 'Mute group chat'}
                  aria-label={groupMuted ? 'Unmute group chat' : 'Mute group chat'}
                  aria-pressed={groupMuted}
                >
                  {groupMuted ? <BellOff size={19} /> : <Bell size={19} />}
                </button>
                <button
                  type="button"
                  className={`icon-btn header-action ${callBusy ? 'is-disabled' : ''}`}
                  onClick={() => !callBusy && onStartGroupCall?.(target)}
                  title={callBusy ? 'You are already in a call' : `Start a call in ${target.name}`}
                  aria-label={`Start a call in ${target.name}`}
                  disabled={callBusy}
                >
                  {callBusy ? <PhoneOff size={19} /> : <Phone size={19} />}
                </button>
                <button type="button" className="icon-btn header-action" onClick={() => onOpenGroupInfo?.(target)} title="Group chat info and members" aria-label="Group chat info and members">
                  <Users size={19} />
                </button>
              </>
            ) : isDM ? (
              <button
                type="button"
                className={`icon-btn header-action ${callBusy ? 'is-disabled' : ''}`}
                onClick={() => !callBusy && onStartCall?.(peer)}
                title={callBusy ? 'You are already in a call' : `Call ${peer.displayName}`}
                aria-label={`Call ${peer.displayName}`}
                disabled={callBusy}
              >
                {callBusy ? <PhoneOff size={19} /> : <Phone size={19} />}
              </button>
            ) : (
              <>
                <button type="button" className="icon-btn header-action" onClick={onOpenInvite} title="Invite people" aria-label="Invite people">
                  <UserPlus size={19} />
                </button>
                <button
                  type="button"
                  className={`btn btn-soft btn-sm members-toggle ${showMembers ? 'active' : ''}`}
                  onClick={onToggleMembers}
                  title={showMembers ? 'Hide member list' : 'Show member list'}
                >
                  <Users size={17} />
                  <span>{server?.memberCount ?? ''}</span>
                </button>
              </>
            )}
          </div>
        </header>

        <div className="messages-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="messages-inner">
            {loadingInitial ? (
              <div className="chat-loading">
                <Spinner size={26} />
              </div>
            ) : (
              <>
                <div className="channel-intro">
                  <div className="channel-intro-icon">
                    {isGroup ? (
                      <ServerIcon server={{ name: target.name, iconColor: target.iconColor, iconValue: target.iconValue }} size={68} />
                    ) : isDM ? (
                      <Avatar user={peer} size={68} />
                    ) : (
                      <Hash size={34} />
                    )}
                  </div>
                  <h2>{isGroup ? target.name : isDM ? peer.displayName : `Welcome to #${target.name}`}</h2>
                  <p>
                    {isGroup
                      ? `This is the start of the group chat with ${(target.members || []).filter((m) => m.id !== user.id).map((m) => m.displayName).join(', ') || 'your friends'}. Only the members can see these messages.`
                      : isDM
                        ? `This is the start of your conversation with ${peer.displayName}. Messages are only visible to the two of you.`
                        : target.topic || `This is the start of the #${target.name} channel. Say hi, share a plan or drop an image.`}
                  </p>
                </div>

                {hasMore && (
                  <div className="load-older-wrap">
                    <button type="button" className="btn btn-soft btn-sm" onClick={loadOlder} disabled={loadingOlder}>
                      {loadingOlder ? <Spinner size={14} /> : null}
                      {loadingOlder ? 'Loading…' : 'Load older messages'}
                    </button>
                  </div>
                )}

                {!hasMore && messages.length > 0 && (
                  <div className="history-start">
                    <span>This is the start of the conversation.</span>
                  </div>
                )}

                {messages.length === 0 && (
                  <div className="chat-empty">
                    <MessageSquare size={28} />
                    <p>No messages yet. Be the first to say hi!</p>
                  </div>
                )}

                {rendered}
              </>
            )}
          </div>
        </div>

        {showJump && !loadingInitial && (
          <button type="button" className="jump-bottom" onClick={() => scrollToBottom(true)}>
            Jump to newest
          </button>
        )}

        <div className="composer-area">
          {!!typingUsers.length && (
            <div className="typing-bar" aria-live="polite">
              <span className="typing-avatar-stack">
                {typingUsers.slice(0, 3).map((u) => (
                  <Avatar key={u.id} user={{ displayName: u.name }} size={16} />
                ))}
              </span>
              <span>{typingLabel}</span>
              <span className="typing-dots">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}

          <div className="composer">
            {reply && (
              <div className="composer-reply">
                <Reply size={14} />
                <span>
                  Replying to <strong>{reply.authorName}</strong>
                </span>
                <span className="composer-reply-preview">{reply.preview}</span>
                <button type="button" className="icon-btn tiny" onClick={() => setReply(null)} aria-label="Cancel reply" title="Cancel reply">
                  <X size={14} />
                </button>
              </div>
            )}

            {(pendingAttachment || uploading) && (
              <div className="composer-attachment">
                {uploading ? (
                  <div className="attachment-uploading">
                    <Loader2 size={16} className="spin" /> Uploading file…
                  </div>
                ) : (
                  <>
                    {pendingAttachment.image ? (
                      <img src={absoluteUrl(pendingAttachment.url)} alt="Attachment preview" />
                    ) : (
                      <span className="attachment-file-icon">
                        <Paperclip size={20} />
                      </span>
                    )}
                    <div className="attachment-meta">
                      <span>
                        {pendingAttachment.gif
                          ? 'GIF ready to send'
                          : pendingAttachment.image
                            ? 'Image ready to send'
                            : `${pendingAttachment.name} · ${formatBytes(pendingAttachment.size)}`}
                      </span>
                      {pendingAttachment.gif && (
                        <label className="gif-ack">
                          <input type="checkbox" checked={gifAck} onChange={(e) => setGifAck(e.target.checked)} />
                          <span>I confirm this GIF follows the GIF rules.</span>
                        </label>
                      )}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setPendingAttachment(null);
                          setGifAck(false);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {!isDM && text.trim().startsWith('/') && <div className="bot-command-hint">Bot commands: /help · /roles · /autorole · /reactionrole — add Frankbot from the App Directory if commands do not work yet.</div>}

            {gifPanel && (
              <div className="gif-panel">
                <div className="gif-panel-head">
                  <strong>Send a GIF</strong>
                  <button type="button" className="icon-btn tiny" onClick={() => setGifPanel(false)} aria-label="Close GIF panel" title="Close">
                    <X size={14} />
                  </button>
                </div>
                <div className="gif-rules-title">GIF rules. Follow all of them:</div>
                <ul className="gif-rules">
                  {GIF_RULES.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => gifInputRef.current?.click()} disabled={uploading}>
                  {uploading ? 'Uploading…' : 'Choose a GIF file'}
                </button>
              </div>
            )}

            <div className="composer-row">
              <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={pickFile} />
              <input ref={gifInputRef} type="file" accept="image/gif,.gif" hidden onChange={pickGif} />
              <input ref={docInputRef} type="file" hidden onChange={pickAnyFile} />
              <button type="button" className={`icon-btn composer-icon ${gifPanel ? 'active' : ''}`} onClick={() => setGifPanel((v) => !v)} disabled={uploading} title="Send a GIF" aria-label="Send a GIF">
                <Clapperboard size={20} />
              </button>
              <button type="button" className="icon-btn composer-icon" onClick={() => fileInputRef.current?.click()} disabled={uploading} title="Attach an image (up to 8 MB)" aria-label="Attach an image">
                <ImagePlus size={20} />
              </button>
              <button type="button" className="icon-btn composer-icon" onClick={() => docInputRef.current?.click()} disabled={uploading} title="Attach a file (up to 250 MB)" aria-label="Attach a file">
                <Paperclip size={19} />
              </button>
              <button
                type="button"
                ref={composerEmojiRef}
                className={`icon-btn composer-icon ${emojiPicker?.key === 'composer' ? 'active' : ''}`}
                onClick={() => {
                  const el = composerEmojiRef.current;
                  setEmojiPicker((cur) => (cur?.key === 'composer' ? null : { key: 'composer', anchorEl: el, above: true }));
                }}
                title="Add an emoji"
                aria-label="Add an emoji"
              >
                <SmilePlus size={20} />
              </button>
              <textarea
                ref={textareaRef}
                className="composer-input"
                rows={1}
                value={text}
                onChange={handleTextChange}
                onKeyDown={handleComposerKeyDown}
                placeholder={isDM ? `Message ${isGroup ? chatName : `@${peer.displayName}`}` : `Message #${target.name}`}
                maxLength={2000}
                aria-label={isDM ? `Message ${isGroup ? chatName : peer.displayName}` : `Message #${target.name}`}
              />
              <button
                type="button"
                className={`composer-send ${(text.trim() || pendingAttachment) && !(pendingAttachment?.gif && !gifAck) ? 'ready' : ''}`}
                onClick={sendMessage}
                disabled={sending || uploading || (!text.trim() && !pendingAttachment) || (pendingAttachment?.gif && !gifAck)}
                title="Send message"
                aria-label="Send message"
              >
                {sending ? <Spinner size={17} /> : <Send size={18} />}
              </button>
            </div>
            <div className="composer-hint">
              <span>
                <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
              </span>
              <span className={text.length > 1800 ? 'near-limit' : ''}>{text.length > 1800 ? `${text.length}/2000` : ''}</span>
            </div>
          </div>
        </div>

        {emojiPicker && (
          <EmojiPicker
            anchorEl={emojiPicker.anchorEl}
            above={emojiPicker.above}
            onClose={() => setEmojiPicker(null)}
            onPick={(emoji) => {
              if (emojiPicker.key === 'composer') {
                setText((t) => `${t}${emoji}`);
                setEmojiPicker(null);
                requestAnimationFrame(() => textareaRef.current?.focus());
              } else {
                const targetId = Number(emojiPicker.key.slice(1));
                const found = messagesRef.current.find((x) => x.id === targetId);
                if (found) toggleReaction(found, emoji);
                else setEmojiPicker(null);
              }
            }}
          />
        )}
      </div>

      {memberList}
    </div>
  );
}

function MessageRow({
  message: m,
  grouped,
  newDay,
  user,
  canManageMessages,
  editing,
  editText,
  setEditText,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  onReply,
  onDelete,
  onReact,
  onOpenPicker,
  pickerOpen,
  onOpenProfile,
  presence,
  presenceReady,
  onOpenImage,
}) {
  const mine = m.author.id === user.id && !m.bot;
  const canDelete = mine || canManageMessages;
  const previewText = m.replyTo
    ? m.replyTo.content || (m.replyTo.attachmentUrl ? (isImageUrl(m.replyTo.attachmentUrl) ? 'an image' : m.replyTo.attachmentName || 'a file') : 'a message')
    : '';

  return (
    <>
      {newDay && (
        <div className="day-divider">
          <span>{formatDayLabel(m.createdAt)}</span>
        </div>
      )}
      <div className={`message ${grouped ? 'grouped' : ''} ${mine ? 'mine' : ''}`} id={`msg-${m.id}`}>
        <div className="message-gutter">
          {!grouped ? (
            <Avatar user={m.author} size={40} showStatus onClick={() => onOpenProfile?.(m.author.id)} presence={presence} presenceReady={presenceReady} />
          ) : (
            <span className="gutter-time">{formatTime(m.createdAt)}</span>
          )}
        </div>

        <div className="message-body">
          {m.replyTo && (
            <button
              type="button"
              className="reply-preview"
              onClick={() => {
                const el = document.getElementById(`msg-${m.replyTo.id}`);
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              title="Jump to replied message"
            >
              <Reply size={12} />
              <strong style={m.replyTo.author.nameColor ? { color: m.replyTo.author.nameColor } : undefined}>{m.replyTo.author.displayName}</strong>
              {m.replyTo.author.serverTag && <ServerTagBadge tag={m.replyTo.author.serverTag} />}
              <span>{previewText}</span>
            </button>
          )}

          {!grouped && (
            <div className="message-meta">
              <button
                type="button"
                className="message-author"
                style={m.author?.nameColor ? { color: m.author.nameColor } : undefined}
                onClick={() => onOpenProfile?.(m.author.id)}
              >
                {m.author.displayName}
              </button>
              {m.author?.serverTag && <ServerTagBadge tag={m.author.serverTag} />}
              {m.author?.bot && <span className="bot-tag">BOT</span>}
              <time dateTime={m.createdAt} title={formatFullTime(m.createdAt)}>
                {formatTime(m.createdAt)}
              </time>
              {m.editedAt && <span className="edited-tag" title={`Edited ${formatFullTime(m.editedAt)}`}>(edited)</span>}
            </div>
          )}

          {editing ? (
            <div className="edit-box">
              <textarea
                className="edit-input"
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onCancelEdit();
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    onSaveEdit();
                  }
                }}
                rows={2}
                maxLength={2000}
                autoFocus
              />
              <div className="edit-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelEdit}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={onSaveEdit}>
                  Save changes
                </button>
              </div>
            </div>
          ) : (
            m.content && <div className="message-content">{renderContent(m.content)}</div>
          )}

          {m.attachmentUrl && isImageUrl(m.attachmentUrl) && (
            <button type="button" className="message-image-btn" onClick={() => onOpenImage?.(absoluteUrl(m.attachmentUrl))} title="Open image">
              <img className="message-image" src={absoluteUrl(m.attachmentUrl)} alt="Shared attachment" loading="lazy" draggable="false" />
            </button>
          )}

          {m.attachmentUrl && !isImageUrl(m.attachmentUrl) && (
            <a
              className="message-file"
              href={absoluteUrl(m.attachmentUrl)}
              download={m.attachmentName || ''}
              target="_blank"
              rel="noreferrer noopener"
              title={`Download ${m.attachmentName || 'file'}`}
            >
              <span className="message-file-icon">
                <Paperclip size={18} />
              </span>
              <span className="message-file-info">
                <span className="message-file-name">{m.attachmentName || 'File'}</span>
                <span className="message-file-size">{m.attachmentSize ? formatBytes(m.attachmentSize) : 'Click to download'}</span>
              </span>
            </a>
          )}

          {m.reactions?.length > 0 && (
            <div className="reactions">
              {m.reactions.map((r) => (
                <button key={r.emoji} type="button" className={`reaction-chip ${r.me ? 'me' : ''}`} onClick={() => onReact(r.emoji)} title={`${r.count} reaction${r.count === 1 ? '' : 's'} · click to toggle`}>
                  <span className="reaction-emoji">{r.emoji}</span>
                  <span className="reaction-count">{r.count}</span>
                </button>
              ))}
              <button type="button" className={`reaction-chip reaction-add ${pickerOpen ? 'active' : ''}`} onClick={onOpenPicker} title="Add a reaction" aria-label="Add a reaction">
                <SmilePlus size={15} />
              </button>
            </div>
          )}
        </div>

        {!editing && (
          <div className="message-toolbar" role="toolbar" aria-label="Message actions">
            <button type="button" onClick={onOpenPicker} title="Add reaction" aria-label="Add reaction" className={pickerOpen ? 'active' : ''}>
              <SmilePlus size={16} />
            </button>
            <button type="button" onClick={onReply} title="Reply" aria-label="Reply">
              <Reply size={16} />
            </button>
            {mine && (
              <button type="button" onClick={onStartEdit} title="Edit message" aria-label="Edit message">
                <Pencil size={15} />
              </button>
            )}
            {canDelete && (
              <button type="button" onClick={onDelete} title="Delete message" aria-label="Delete message" className="toolbar-danger">
                <Trash2 size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
