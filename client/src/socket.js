import { io as ioClient } from 'socket.io-client';
import { reportServerDown, reportServerOk } from './outage.js';

/**
 * Live connection for Halune.
 * The Node server (desktop app and Render) speaks Socket.IO.
 * The Cloudflare server speaks a small WebSocket protocol. The server tells us
 * which one it uses in /api/health, and the matching transport is chosen here.
 */

const modeCache = new Map();

function detectMode(baseUrl) {
  const key = baseUrl || '';
  if (!modeCache.has(key)) {
    const url = baseUrl ? `${baseUrl}/api/health` : '/api/health';
    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) {
          if (res.status === 429 || res.status >= 500) reportServerDown();
          return null;
        }
        reportServerOk();
        return res.json();
      })
      .then((data) => (data && data.realtime === 'ws' ? 'ws' : 'socket.io'))
      .catch(() => {
        reportServerDown();
        return 'socket.io';
      });
    modeCache.set(key, promise);
  }
  return modeCache.get(key);
}

function toWsUrl(baseUrl) {
  const httpBase = baseUrl || window.location.origin;
  return `${httpBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/+$/, '')}/ws`;
}

class WsSocket {
  constructor(baseUrl, opts) {
    this.baseUrl = baseUrl || '';
    this.token = opts?.auth?.token || '';
    this.opts = opts || {};
    this.handlers = new Map();
    this.queue = [];
    this.acks = new Map();
    this.nextAck = 1;
    this.attempts = 0;
    this.connected = false;
    this.id = undefined;
    this.ws = null;
    this.closedByUser = false;
    this.reconnectTimer = null;
    this.open();
  }

  on(event, handler) {
    let list = this.handlers.get(event);
    if (!list) {
      list = [];
      this.handlers.set(event, list);
    }
    list.push(handler);
    return this;
  }

  off(event, handler) {
    const list = this.handlers.get(event);
    if (!list) return this;
    this.handlers.set(
      event,
      list.filter((fn) => fn !== handler),
    );
    return this;
  }

  _fire(event, ...args) {
    for (const handler of [...(this.handlers.get(event) || [])]) {
      try {
        handler(...args);
      } catch (error) {
        console.error('[halune] socket listener error:', error);
      }
    }
  }

  emit(event, data, ack) {
    const packet = { t: 'e', ev: event, d: data };
    if (typeof ack === 'function') {
      packet.id = this.nextAck++;
      this.acks.set(packet.id, ack);
    }
    if (this.connected && this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(packet));
    } else {
      this.queue.push(packet);
    }
    return this;
  }

  open() {
    if (this.closedByUser) return;
    let ws;
    try {
      ws = new WebSocket(toWsUrl(this.baseUrl));
    } catch {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;
    const token = this.token;

    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'auth', token }));
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.t === 'connected') {
        this.connected = true;
        this.id = msg.id;
        this.attempts = 0;
        reportServerOk();
        for (const packet of this.queue.splice(0)) {
          try {
            ws.send(JSON.stringify(packet));
          } catch {
            this.queue.unshift(packet);
            break;
          }
        }
        this._fire('connect');
      } else if (msg.t === 'connect_error') {
        reportServerDown();
        this._fire('connect_error', new Error(msg.message || 'Unauthorized'));
      } else if (msg.t === 'e') {
        this._fire(msg.ev, msg.d);
      } else if (msg.t === 'a') {
        const ack = this.acks.get(msg.id);
        this.acks.delete(msg.id);
        if (ack) {
          try {
            ack(msg.d);
          } catch (error) {
            console.error('[halune] socket ack error:', error);
          }
        }
      }
    };

    ws.onclose = () => {
      const wasConnected = this.connected;
      if (this.ws === ws) {
        this.connected = false;
        this.id = undefined;
      }
      if (wasConnected) this._fire('disconnect', 'transport close');
      if (this.closedByUser) return;
      reportServerDown();
      this._scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles reconnect and errors.
    };
  }

  _scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    const delay = Math.min(5000, 800 * 2 ** Math.min(this.attempts, 4));
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  disconnect() {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const wasConnected = this.connected;
    this.connected = false;
    this.id = undefined;
    try {
      this.ws?.close();
    } catch {
      // Already closed.
    }
    if (wasConnected) this._fire('disconnect', 'io client disconnect');
  }
}

class SocketIoBackend {
  constructor(baseUrl, opts) {
    this.socket = ioClient(baseUrl, opts);
    this.socket.on('connect', () => reportServerOk());
    this.socket.on('disconnect', () => reportServerDown());
  }
  on(event, handler) {
    this.socket.on(event, handler);
    return this;
  }
  off(event, handler) {
    this.socket.off(event, handler);
    return this;
  }
  emit(...args) {
    this.socket.emit(...args);
    return this;
  }
  disconnect() {
    this.socket.disconnect();
  }
  get connected() {
    return this.socket.connected;
  }
  get id() {
    return this.socket.id;
  }
}

class HaluneSocket {
  constructor(baseUrl, opts) {
    this.baseUrl = baseUrl;
    this.opts = opts;
    this.backend = null;
    this.registered = [];
    this.pending = [];
    this.stopped = false;
    detectMode(baseUrl).then((mode) => {
      const backend = mode === 'ws' ? new WsSocket(baseUrl, opts) : new SocketIoBackend(baseUrl, opts);
      this.backend = backend;
      for (const [event, handler] of this.registered) backend.on(event, handler);
      for (const args of this.pending.splice(0)) backend.emit(...args);
      if (this.stopped) backend.disconnect();
    });
  }

  on(event, handler) {
    this.registered.push([event, handler]);
    if (this.backend) this.backend.on(event, handler);
    return this;
  }

  off(event, handler) {
    this.registered = this.registered.filter(([ev, fn]) => !(ev === event && fn === handler));
    if (this.backend) this.backend.off(event, handler);
    return this;
  }

  emit(...args) {
    if (this.backend) this.backend.emit(...args);
    else this.pending.push(args);
    return this;
  }

  disconnect() {
    this.stopped = true;
    if (this.backend) this.backend.disconnect();
  }

  get connected() {
    return !!(this.backend && this.backend.connected);
  }

  get id() {
    return this.backend ? this.backend.id : undefined;
  }
}

export function io(baseUrl, opts) {
  return new HaluneSocket(baseUrl, opts);
}
