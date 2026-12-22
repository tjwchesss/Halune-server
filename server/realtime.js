import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { publicUser, friendshipBetween } from './serialize.js';
import { activeBan } from './moderation.js';

const STATUSES = ['online', 'idle', 'dnd', 'offline'];

/**
 * Hub shared between the REST routes and the Socket.IO layer.
 * The REST routes call hub methods to push live updates to clients.
 */
export function createHub() {
  const hub = {
    io: null,
    db: null,
    voiceChannels: new Map(),
    toAll(event, payload) {
      if (this.io) this.io.emit(event, payload);
    },
    toRoom(room, event, payload) {
      if (this.io) this.io.to(room).emit(event, payload);
    },
    toUser(userId, event, payload) {
      if (this.io) this.io.to(`user:${userId}`).emit(event, payload);
    },
    joinUser(userId, room) {
      if (this.io) this.io.in(`user:${userId}`).socketsJoin(room);
    },
    leaveUser(userId, room) {
      if (this.io) this.io.in(`user:${userId}`).socketsLeave(room);
    },
    friendsChanged(userIds) {
      for (const id of new Set(userIds)) this.toUser(id, 'friends:changed', {});
    },
  };
  return hub;
}

export function attachRealtime(io, db, jwtSecret, hub, { quiet = false } = {}) {
  hub.io = io;
  hub.db = db;

  /** userId -> Set of socket ids */
  const socketsByUser = new Map();
  /** callId -> { callerId, calleeId, callerSocketId, calleeSocketId } */
  const calls = new Map();
  /** callId -> { callId, dmId, chatId, callerId, participants: Map<socketId, { socketId, userId, user }> } */
  const groupCalls = new Map();

  const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const isMember = (serverId, userId) =>
    !!db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, userId);
  // Direct messages use positive ids; group chats use negative ids (-chatId).
  const canUseConversation = (dmId, userId) => {
    if (!Number.isFinite(dmId) || dmId === 0) return false;
    if (dmId < 0) {
      return !!db.prepare('SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?').get(-dmId, userId);
    }
    return !!db.prepare('SELECT 1 FROM dms WHERE id = ? AND (user1_id = ? OR user2_id = ?)').get(dmId, userId, userId);
  };

  function effectiveStatus(userId) {
    const set = socketsByUser.get(userId);
    if (!set || set.size === 0) return 'offline';
    const user = getUser(userId);
    if (!user) return 'offline';
    return user.status === 'offline' ? 'offline' : user.status;
  }

  hub.refreshPresence = (userId) => {
    io.emit('presence:update', { userId, status: effectiveStatus(userId) });
  };

  hub.userStatus = effectiveStatus;

  function broadcastVoice(channelId) {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
    if (!channel) return;
    const map = hub.voiceChannels.get(channelId);
    const participants = map ? [...map.values()] : [];
    io.to(`server:${channel.server_id}`).emit('voice:state', { channelId, participants });
  }

  function leaveVoice(socket, onlyChannelId) {
    const channelId = onlyChannelId ?? socket.data.voiceChannelId;
    if (!channelId) return;
    if (onlyChannelId && socket.data.voiceChannelId !== onlyChannelId) return;
    socket.leave(`voice:${channelId}`);
    socket.data.voiceChannelId = null;
    const map = hub.voiceChannels.get(channelId);
    if (!map) return;
    const entry = map.get(socket.data.userId);
    if (entry && entry.socketId === socket.id) {
      map.delete(socket.data.userId);
      if (map.size === 0) {
        hub.voiceChannels.delete(channelId);
        const channel = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(channelId);
        if (channel) io.to(`server:${channel.server_id}`).emit('voice:ring:stop', { channelId });
      }
      broadcastVoice(channelId);
    }
  }

  hub.clearVoiceChannel = (channelId) => {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
    hub.voiceChannels.delete(channelId);
    if (channel) {
      io.to(`server:${channel.server_id}`).emit('voice:state', { channelId, participants: [] });
      io.to(`server:${channel.server_id}`).emit('voice:closed', { channelId });
    }
    io.to(`voice:${channelId}`).socketsLeave(`voice:${channelId}`);
  };

  // ---------- Auth handshake ----------
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Unauthorized'));
      const payload = jwt.verify(token, jwtSecret);
      const user = getUser(payload.sub);
      if (!user) return next(new Error('Unauthorized'));
      if (activeBan(user)) return next(new Error('This account is banned.'));
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  // `meta.restore` is true when a sleeping server (Cloudflare Durable Object)
  // wakes and rebuilds its open sockets from saved data. In that case we set up
  // listeners and rooms again, but we do not send old events or presence data.
  io.on('connection', (socket, meta) => {
    const restoring = !!(meta && meta.restore);
    const userId = socket.data.userId;

    if (!socketsByUser.has(userId)) socketsByUser.set(userId, new Set());
    socketsByUser.get(userId).add(socket.id);
    socket.join(`user:${userId}`);

    // Join the rooms this user belongs to so broadcasts reach every tab they have open.
    for (const row of db.prepare('SELECT server_id FROM server_members WHERE user_id = ?').all(userId)) {
      socket.join(`server:${row.server_id}`);
    }
    // Join every text channel in those servers, so new messages reach this socket (and can alert)
    // even when the user is looking at another channel or server.
    for (const row of db
      .prepare(
        'SELECT c.id FROM channels c JOIN server_members sm ON sm.server_id = c.server_id WHERE sm.user_id = ?',
      )
      .all(userId)) {
      socket.join(`channel:${row.id}`);
    }
    for (const row of db.prepare('SELECT id FROM dms WHERE user1_id = ? OR user2_id = ?').all(userId, userId)) {
      socket.join(`dm:${row.id}`);
    }
    for (const row of db.prepare('SELECT chat_id FROM group_chat_members WHERE user_id = ?').all(userId)) {
      socket.join(`dm:${-row.chat_id}`);
    }

    if (!restoring) {
      // Replay calls that started while this user was away, so phone pushes can be answered.
      for (const [callId, call] of calls) {
        if (call.calleeId !== userId || call.calleeSocketId) continue;
        const caller = getUser(call.callerId);
        if (caller) socket.emit('call:incoming', { callId, fromUser: publicUser(caller), callType: 'voice' });
      }
      for (const call of groupCalls.values()) {
        if (!canUseConversation(call.dmId, userId)) continue;
        if ([...call.participants.values()].some((p) => p.userId === userId)) continue;
        const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(call.chatId);
        const caller = getUser(call.callerId);
        if (chat && caller) {
          socket.emit('groupcall:incoming', {
            callId: call.callId,
            dmId: call.dmId,
            chatName: chat.name,
            fromUser: publicUser(caller),
          });
        }
      }

      socket.emit('presence:sync', {
        statuses: Object.fromEntries(
          [...socketsByUser.keys()].map((id) => [id, effectiveStatus(id)]).filter(([, status]) => status !== 'offline'),
        ),
      });
      io.emit('presence:update', { userId, status: effectiveStatus(userId) });
    }

    const safe = (handler) => (payload, ack) => {
      try {
        const result = handler(payload || {});
        if (typeof ack === 'function') ack({ ok: true, ...(result || {}) });
      } catch (err) {
        if (!(err instanceof ClientError) && !quiet) console.error('[halune] socket handler error:', err);
        if (typeof ack === 'function') ack({ ok: false, error: err?.message || 'Something went wrong.' });
      }
    };

    // ---------- Channel subscriptions + typing ----------
    socket.on(
      'channel:subscribe',
      safe(({ channelId }) => {
        const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(Number(channelId));
        if (!channel) throw new ClientError('Channel not found.');
        if (!isMember(channel.server_id, userId)) throw new ClientError('Not a member of this server.');
        socket.join(`channel:${channel.id}`);
        return {};
      }),
    );

    socket.on('channel:unsubscribe', ({ channelId } = {}) => {
      socket.leave(`channel:${Number(channelId)}`);
    });

    socket.on(
      'dm:subscribe',
      safe(({ dmId }) => {
        const id = Number(dmId);
        if (!canUseConversation(id, userId)) throw new ClientError('Conversation not found.');
        socket.join(`dm:${id}`);
        return {};
      }),
    );

    socket.on('typing', ({ channelId } = {}) => {
      const id = Number(channelId);
      const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
      if (!channel || !isMember(channel.server_id, userId)) return;
      const user = getUser(userId);
      socket.to(`channel:${id}`).emit('typing:start', { channelId: id, user: publicUser(user) });
    });

    socket.on('dm:typing', ({ dmId } = {}) => {
      const id = Number(dmId);
      if (!canUseConversation(id, userId)) return;
      const user = getUser(userId);
      socket.to(`dm:${id}`).emit('dm:typing', { dmId: id, user: publicUser(user) });
    });

    // ---------- Presence ----------
    socket.on(
      'presence:update',
      safe(({ status }) => {
        if (!STATUSES.includes(status)) throw new ClientError('Invalid status.');
        db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, userId);
        const user = getUser(userId);
        hub.toAll('profile:updated', { user: publicUser(user) });
        hub.refreshPresence(userId);
        hub.toUser(userId, 'user:updated', { user: { ...publicUser(user) } });
        return { status: effectiveStatus(userId) };
      }),
    );

    // ---------- Voice channels (group calls) ----------
    socket.on(
      'voice:join',
      safe(({ channelId }) => {
        const id = Number(channelId);
        const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
        if (!channel) throw new ClientError('Voice channel not found.');
        if (channel.type !== 'voice') throw new ClientError('That is not a voice channel.');
        if (!isMember(channel.server_id, userId)) throw new ClientError('Not a member of this server.');

        if (socket.data.voiceChannelId && socket.data.voiceChannelId !== id) leaveVoice(socket);

        let map = hub.voiceChannels.get(id);
        const startedCall = !map || map.size === 0;
        if (!map) {
          map = new Map();
          hub.voiceChannels.set(id, map);
        }
        const user = getUser(userId);
        const existing = map.get(userId);
        if (existing && existing.socketId !== socket.id) {
          // The same user joined from another tab; the newest tab takes over.
          io.to(existing.socketId).emit('voice:kicked', { channelId: id });
        }
        const previous = map.get(userId);
        map.set(userId, {
          userId,
          socketId: socket.id,
          user: publicUser(user),
          muted: previous?.muted || false,
          deafened: previous?.deafened || false,
        });
        const peers = [...map.values()].filter((p) => p.socketId !== socket.id).map((p) => ({ ...p }));
        socket.data.voiceChannelId = id;
        socket.join(`voice:${id}`);
        broadcastVoice(id);
        // A new group call started: ring the other server members who are not in the channel yet.
        if (startedCall) {
          io.to(`server:${channel.server_id}`).emit('voice:ring', {
            channelId: id,
            serverId: channel.server_id,
            byUser: publicUser(user),
          });
        }
        return { channelId: id, selfSocketId: socket.id, participants: peers };
      }),
    );

    socket.on(
      'voice:leave',
      safe(({ channelId }) => {
        leaveVoice(socket, channelId === undefined ? undefined : Number(channelId));
        return {};
      }),
    );

    socket.on(
      'voice:state:update',
      safe(({ muted, deafened }) => {
        const id = socket.data.voiceChannelId;
        if (!id) return {};
        const map = hub.voiceChannels.get(id);
        const entry = map?.get(userId);
        if (entry && entry.socketId === socket.id) {
          if (typeof muted === 'boolean') entry.muted = muted;
          if (typeof deafened === 'boolean') entry.deafened = deafened;
          broadcastVoice(id);
        }
        return {};
      }),
    );

    socket.on(
      'voice:signal',
      safe(({ channelId, toSocketId, data }) => {
        const id = Number(channelId);
        if (socket.data.voiceChannelId !== id) throw new ClientError('You are not in that voice channel.');
        const map = hub.voiceChannels.get(id);
        const target = map ? [...map.values()].find((p) => p.socketId === toSocketId) : null;
        if (!target) throw new ClientError('That person is no longer in the voice channel.');
        io.to(toSocketId).emit('voice:signal', { channelId: id, fromSocketId: socket.id, fromUserId: userId, data });
        return {};
      }),
    );

    // ---------- Private 1:1 calls (WebRTC signaling relay) ----------
    const relayCallEvent = (event, { callId, toUserId, data }) => {
      if (!callId || typeof callId !== 'string' || callId.length > 100) throw new ClientError('Invalid call id.');
      const targetId = Number(toUserId);
      if (event === 'call:signal') {
        const call = calls.get(callId);
        if (!call) throw new ClientError('This call has ended.');
        if (!((call.callerId === userId && call.calleeId === targetId) || (call.calleeId === userId && call.callerId === targetId))) {
          throw new ClientError('You are not part of this call.');
        }
        if (!data || typeof data !== 'object') throw new ClientError('Invalid call signal.');
        io.to(`user:${targetId}`).emit('call:signal', { callId, fromUserId: userId, data });
        return {};
      }
      if (event === 'call:end' || event === 'call:cancel') {
        const call = calls.get(callId);
        if (call && (call.callerId === userId || call.calleeId === userId)) {
          const otherId = call.callerId === userId ? call.calleeId : call.callerId;
          calls.delete(callId);
          io.to(`user:${otherId}`).emit('call:ended', { callId, reason: event === 'call:cancel' ? 'cancelled' : 'ended', byUserId: userId });
        }
        return {};
      }
      return {};
    };

    socket.on(
      'call:invite',
      safe(({ toUserId, callId }) => {
        const targetId = Number(toUserId);
        if (!callId || typeof callId !== 'string' || callId.length > 100) throw new ClientError('Invalid call id.');
        if (targetId === userId) throw new ClientError('You cannot call yourself.');
        const target = getUser(targetId);
        if (!target) throw new ClientError('User not found.');
        const friendship = friendshipBetween(db, userId, targetId);
        if (!friendship || friendship.status !== 'accepted') throw new ClientError('You can only call friends.');
        calls.set(callId, { callerId: userId, calleeId: targetId, callerSocketId: socket.id, calleeSocketId: null });
        const fromUser = publicUser(getUser(userId));
        io.to(`user:${targetId}`).emit('call:incoming', {
          callId,
          fromUser,
          callType: 'voice',
        });
        hub.push?.notifyIncomingCall({ toUserId: targetId, fromUser, callId });
        return {};
      }),
    );

    socket.on(
      'call:accept',
      safe(({ callId, toUserId }) => {
        const call = calls.get(callId);
        if (!call || call.calleeId !== userId) throw new ClientError('This call is no longer available.');
        call.calleeSocketId = socket.id;
        const targetId = Number(toUserId) || call.callerId;
        io.to(`user:${call.callerId}`).emit('call:accepted', { callId, fromUserId: userId, fromUser: publicUser(getUser(userId)) });
        return { callerId: call.callerId, targetId };
      }),
    );

    socket.on(
      'call:decline',
      safe(({ callId }) => {
        const call = calls.get(callId);
        if (call && call.calleeId === userId) {
          calls.delete(callId);
          io.to(`user:${call.callerId}`).emit('call:declined', { callId, byUserId: userId });
        }
        return {};
      }),
    );

    socket.on('call:signal', safe((payload) => relayCallEvent('call:signal', payload)));
    socket.on('call:end', safe((payload) => relayCallEvent('call:end', payload)));
    socket.on('call:cancel', safe((payload) => relayCallEvent('call:cancel', payload)));

    // ---------- Group chat calls (mesh WebRTC signaling relay) ----------
    const groupCallMembers = (chatId) =>
      db
        .prepare('SELECT user_id FROM group_chat_members WHERE chat_id = ?')
        .all(chatId)
        .map((r) => r.user_id);

    function leaveGroupCall(sock, callId) {
      const call = groupCalls.get(callId);
      if (!call) return;
      const entry = call.participants.get(sock.id);
      if (!entry) return;
      call.participants.delete(sock.id);
      if (sock.data.groupCallId === callId) sock.data.groupCallId = null;
      for (const p of call.participants.values()) {
        io.to(p.socketId).emit('groupcall:left', { callId, socketId: sock.id, userId: entry.userId });
      }
      if (call.participants.size === 0) {
        groupCalls.delete(callId);
        for (const uid of groupCallMembers(call.chatId)) {
          io.to(`user:${uid}`).emit('groupcall:ended', { callId, dmId: call.dmId, reason: 'ended' });
        }
      }
    }

    socket.on(
      'groupcall:start',
      safe(({ dmId, callId }) => {
        if (!callId || typeof callId !== 'string' || callId.length > 100) throw new ClientError('Invalid call id.');
        const id = Number(dmId);
        if (!(id < 0) || !canUseConversation(id, userId)) throw new ClientError('Group chat not found.');
        const chatId = -id;
        const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(chatId);
        if (!chat) throw new ClientError('Group chat not found.');
        if (socket.data.groupCallId) leaveGroupCall(socket, socket.data.groupCallId);
        const user = getUser(userId);
        const call = {
          callId,
          dmId: id,
          chatId,
          callerId: userId,
          participants: new Map([[socket.id, { socketId: socket.id, userId, user: publicUser(user) }]]),
        };
        groupCalls.set(callId, call);
        socket.data.groupCallId = callId;
        const recipients = groupCallMembers(chatId).filter((uid) => uid !== userId);
        const fromUser = publicUser(user);
        for (const uid of recipients) {
          io.to(`user:${uid}`).emit('groupcall:incoming', {
            callId,
            dmId: id,
            chatName: chat.name,
            fromUser,
          });
        }
        hub.push?.notifyIncomingGroupCall({ userIds: recipients, fromUser, chat, callId, dmId: id });
        return { selfSocketId: socket.id, participants: [] };
      }),
    );

    socket.on(
      'groupcall:join',
      safe(({ callId }) => {
        const call = groupCalls.get(callId);
        if (!call) throw new ClientError('This call has ended.');
        if (!canUseConversation(call.dmId, userId)) throw new ClientError('You are not in this group chat.');
        if (socket.data.groupCallId && socket.data.groupCallId !== callId) leaveGroupCall(socket, socket.data.groupCallId);
        // The same user can only be in the call once; the newest socket wins.
        for (const [sid, p] of [...call.participants]) {
          if (p.userId === userId && sid !== socket.id) {
            call.participants.delete(sid);
            io.to(sid).emit('groupcall:kicked', { callId });
          }
        }
        const existing = [...call.participants.values()]
          .filter((p) => p.socketId !== socket.id)
          .map((p) => ({ ...p }));
        const user = getUser(userId);
        const participant = { socketId: socket.id, userId, user: publicUser(user) };
        call.participants.set(socket.id, participant);
        socket.data.groupCallId = callId;
        for (const p of call.participants.values()) {
          if (p.socketId !== socket.id) io.to(p.socketId).emit('groupcall:joined', { callId, participant: { ...participant } });
        }
        return { selfSocketId: socket.id, participants: existing };
      }),
    );

    socket.on(
      'groupcall:signal',
      safe(({ callId, toSocketId, data }) => {
        const call = groupCalls.get(callId);
        if (!call) throw new ClientError('This call has ended.');
        if (!call.participants.has(socket.id)) throw new ClientError('You are not in this call.');
        if (!call.participants.has(toSocketId)) throw new ClientError('That person is no longer in the call.');
        if (!data || typeof data !== 'object') throw new ClientError('Invalid call signal.');
        io.to(toSocketId).emit('groupcall:signal', { callId, fromSocketId: socket.id, fromUserId: userId, data });
        return {};
      }),
    );

    socket.on(
      'groupcall:leave',
      safe(({ callId }) => {
        if (groupCalls.has(callId)) leaveGroupCall(socket, callId);
        return {};
      }),
    );

    socket.on(
      'groupcall:decline',
      safe(({ callId }) => {
        const call = groupCalls.get(callId);
        if (!call || !canUseConversation(call.dmId, userId)) return {};
        for (const p of call.participants.values()) {
          io.to(p.socketId).emit('groupcall:declined', { callId, user: publicUser(getUser(userId)) });
        }
        return {};
      }),
    );

    socket.on('disconnect', () => {
      // Leave voice channels owned by this socket.
      if (socket.data.voiceChannelId) leaveVoice(socket);
      if (socket.data.groupCallId) leaveGroupCall(socket, socket.data.groupCallId);

      // End private calls that were tied to this socket.
      for (const [callId, call] of [...calls.entries()]) {
        if (call.callerSocketId === socket.id || call.calleeSocketId === socket.id) {
          calls.delete(callId);
          const otherId = call.callerId === userId ? call.calleeId : call.callerId;
          io.to(`user:${otherId}`).emit('call:ended', { callId, reason: 'disconnected', byUserId: userId });
        }
      }

      const set = socketsByUser.get(userId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          socketsByUser.delete(userId);
          io.emit('presence:update', { userId, status: 'offline' });
        }
      }
    });
  });

  return { socketsByUser, calls, groupCalls };
}

class ClientError extends Error {}

export function createSocketServer(httpServer) {
  return new Server(httpServer, {
    cors: { origin: true, methods: ['GET', 'POST'] },
    maxHttpBufferSize: 1024 * 1024,
  });
}
