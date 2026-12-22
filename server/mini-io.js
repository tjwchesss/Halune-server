/**
 * A small Socket.IO-like server for Cloudflare Durable Objects.
 * It supports the parts of the Socket.IO API that server/realtime.js uses:
 * rooms, events, acknowledgements, io.use middleware and disconnects.
 * One connection is one WebSocket with JSON packets:
 *   client -> server: { t: 'auth', token } and { t: 'e', id?, ev, d }
 *   server -> client: { t: 'connected', id? }, { t: 'connect_error', message },
 *                     { t: 'e', ev, d } and { t: 'a', id, d }
 */
export function createMiniIo() {
  const sockets = new Map();
  const rooms = new Map();
  const middlewares = [];
  const connectionHandlers = [];
  let nextSocketId = 1;

  const addToRoom = (room, id) => {
    let set = rooms.get(room);
    if (!set) {
      set = new Set();
      rooms.set(room, set);
    }
    set.add(id);
  };

  const removeFromRoom = (room, id) => {
    const set = rooms.get(room);
    if (!set) return;
    set.delete(id);
    if (!set.size) rooms.delete(room);
  };

  function recipients(room) {
    if (room === null || room === undefined) return [...sockets.values()];
    const set = rooms.get(String(room));
    if (!set) return [];
    const list = [];
    for (const id of set) {
      const sock = sockets.get(id);
      if (sock) list.push(sock);
    }
    return list;
  }

  function broadcast(room, event, payload, exceptId) {
    for (const sock of recipients(room)) {
      if (exceptId && sock.id === exceptId) continue;
      sock._sendEvent(event, payload);
    }
  }

  class MiniSocket {
    constructor(id) {
      this.id = id;
      this.data = {};
      this.handshake = {};
      this.disconnected = false;
      this._handlers = new Map();
      this._send = null;
    }

    _sendEvent(event, payload) {
      if (this._send) this._send({ t: 'e', ev: event, d: payload });
    }

    _sendAck(ackId, payload) {
      if (this._send) this._send({ t: 'a', id: ackId, d: payload });
    }

    emit(event, payload) {
      this._sendEvent(event, payload);
      return this;
    }

    on(event, handler) {
      let list = this._handlers.get(event);
      if (!list) {
        list = [];
        this._handlers.set(event, list);
      }
      list.push(handler);
      return this;
    }

    join(room) {
      addToRoom(String(room), this.id);
      return this;
    }

    leave(room) {
      removeFromRoom(String(room), this.id);
      return this;
    }

    to(room) {
      return {
        emit: (event, payload) => broadcast(String(room), event, payload, this.id),
      };
    }
  }

  const io = {
    use(middleware) {
      middlewares.push(middleware);
    },

    on(event, handler) {
      if (event === 'connection') connectionHandlers.push(handler);
    },

    emit(event, payload) {
      broadcast(null, event, payload, null);
    },

    to(room) {
      return {
        emit: (event, payload) => broadcast(String(room), event, payload, null),
        socketsJoin: (target) => {
          for (const sock of recipients(String(room))) sock.join(String(target));
        },
        socketsLeave: (target) => {
          for (const sock of recipients(String(room))) sock.leave(String(target));
        },
      };
    },

    in(room) {
      return io.to(room);
    },

    /** Get a live socket by id, or null. */
    socket(id) {
      return sockets.get(String(id)) || null;
    },

    /**
     * Rebuild a saved socket after the server woke from sleep.
     * The connection handlers run with `{ restore: true }`, so they set up the
     * event listeners and rooms again without sending old events to the client.
     */
    restore({ id, send, close, data }) {
      const socket = new MiniSocket(String(id));
      socket._send = send;
      socket._close = close;
      socket.data = { ...(data || {}) };
      sockets.set(socket.id, socket);
      addToRoom(socket.id, socket.id);
      for (const handler of connectionHandlers) {
        try {
          handler(socket, { restore: true });
        } catch (error) {
          console.error('[halune] socket restore handler error:', error);
        }
      }
      return socket;
    },

    /** Connect one WebSocket. `send` gets packet objects, `close` shuts the socket. */
    connect({ send, close, token }) {
      let id;
      do {
        id = `s${Date.now().toString(36)}${(nextSocketId++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      } while (sockets.has(id));
      const socket = new MiniSocket(id);
      socket._send = send;
      socket._close = close;
      socket.handshake = { auth: { token } };
      sockets.set(socket.id, socket);
      addToRoom(socket.id, socket.id);

      let index = 0;
      const next = (err) => {
        if (err) {
          send({ t: 'connect_error', message: err.message || 'Unauthorized' });
          sockets.delete(socket.id);
          removeFromRoom(socket.id, socket.id);
          try {
            close();
          } catch {
            // Already closed.
          }
          return;
        }
        const middleware = middlewares[index++];
        if (middleware) {
          try {
            middleware(socket, next);
          } catch (error) {
            next(error);
          }
          return;
        }
        socket._sendAck; // keep the shape stable for bundlers
        send({ t: 'connected', id: socket.id });
        for (const handler of connectionHandlers) handler(socket);
      };
      next();
      return socket;
    },

    /** Handle one event packet from the client. */
    receive(socket, packet) {
      if (!socket || !packet || packet.t !== 'e') return;
      const list = socket._handlers.get(packet.ev);
      if (!list || !list.length) {
        if (packet.id !== undefined) socket._sendAck(packet.id, { ok: false, error: 'Unknown event.' });
        return;
      }
      const ack =
        packet.id === undefined
          ? undefined
          : (result) => socket._sendAck(packet.id, result === undefined ? {} : result);
      for (const handler of [...list]) {
        try {
          handler(packet.d, ack);
        } catch (error) {
          console.error('[halune] socket handler error:', error);
        }
      }
    },

    /** Close one socket and run its disconnect handlers. */
    disconnect(socket) {
      if (!socket || socket.disconnected) return;
      socket.disconnected = true;
      socket._send = null;
      for (const room of [...rooms.keys()]) removeFromRoom(room, socket.id);
      sockets.delete(socket.id);
      const handlers = socket._handlers.get('disconnect') || [];
      socket._handlers.clear();
      for (const handler of handlers) {
        try {
          handler('transport close');
        } catch (error) {
          console.error('[halune] socket disconnect handler error:', error);
        }
      }
    },
  };

  return io;
}
