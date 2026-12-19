import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// web-push is a CommonJS package, so load it with require.
const webpush = require('web-push');

/**
 * Phone push notifications (Web Push).
 * The phone app subscribes in the browser, and the server sends a push when a
 * message arrives while that user has no open connection.
 * VAPID keys live in the database so they survive a server restart.
 */
export function createPushService({ db, hub, quiet = false }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id)');
  } catch {
    // Index already exists.
  }

  let config = db.prepare('SELECT * FROM push_config WHERE id = 1').get();
  if (!config) {
    const keys = webpush.generateVAPIDKeys();
    db.prepare('INSERT INTO push_config (id, public_key, private_key) VALUES (1, ?, ?)').run(keys.publicKey, keys.privateKey);
    config = db.prepare('SELECT * FROM push_config WHERE id = 1').get();
  }
  const publicKey = config.public_key;
  try {
    webpush.setVapidDetails('https://halune-server.onrender.com', config.public_key, config.private_key);
  } catch (err) {
    if (!quiet) console.warn('[halune] Web push is off:', err.message);
  }

  const cleanString = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

  function subscribe(userId, subscription) {
    const endpoint = cleanString(subscription?.endpoint, 1000);
    const p256dh = cleanString(subscription?.keys?.p256dh, 300);
    const auth = cleanString(subscription?.keys?.auth, 100);
    if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
      const err = new Error('That push subscription is not valid.');
      err.status = 400;
      throw err;
    }
    // One browser endpoint belongs to one account at a time.
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    db.prepare('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)').run(
      userId,
      endpoint,
      p256dh,
      auth,
      new Date().toISOString(),
    );
  }

  function unsubscribe(userId, endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, cleanString(endpoint, 1000));
  }

  async function sendToUser(userId, payload) {
    const rows = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
    if (!rows.length) return 0;
    const body = JSON.stringify(payload);
    let sent = 0;
    await Promise.all(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, body, {
            TTL: 60 * 60 * 24,
          });
          sent += 1;
        } catch (err) {
          const code = err?.statusCode;
          if (code === 404 || code === 410) {
            // The phone removed the subscription.
            try {
              db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
            } catch {
              // Ignore cleanup errors.
            }
          } else if (!quiet) {
            console.warn('[halune] Push failed:', code || err?.message || err);
          }
        }
      }),
    );
    return sent;
  }

  function mentionsUser(content, user) {
    const text = String(content || '');
    if (!text || !user) return false;
    if (text.includes(`<@${user.id}>`) || text.includes(`<@!${user.id}>`)) return true;
    if (!user.username) return false;
    const escaped = String(user.username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9._-])@${escaped}(?![A-Za-z0-9._-])`, 'i').test(text);
  }

  /** Send phone pushes for a new message to offline members (except the author). */
  function notifyNewMessage({ kind, targetId, message }) {
    try {
      const authorId = message?.author?.id;
      const authorName = message?.author?.displayName || message?.author?.username || 'Someone';
      const preview = message?.content
        ? String(message.content).slice(0, 140)
        : message?.attachmentName
          ? `Sent ${message.attachmentName}`
          : 'Sent a message';
      let title = 'Halune';
      let url = '/app';
      let recipients = [];
      if (kind === 'channel') {
        const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(targetId);
        if (!channel) return;
        const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(channel.server_id);
        title = `${authorName} · #${channel.name}${server ? ` · ${server.name}` : ''}`;
        url = `/app?server=${channel.server_id}&channel=${channel.id}`;
        recipients = db
          .prepare(
            `SELECT sm.user_id, sm.notification_mode, u.username
             FROM server_members sm JOIN users u ON u.id = sm.user_id
             WHERE sm.server_id = ? AND sm.user_id != ?`,
          )
          .all(channel.server_id, authorId);
        recipients = recipients.filter((r) => {
          const mode = r.notification_mode || 'all';
          if (mode === 'none') return false;
          if (mode === 'mentions' || mode === 'mentions_calls') return mentionsUser(message.content, r);
          return true;
        });
      } else if (kind === 'dm') {
        const dm = db.prepare('SELECT * FROM dms WHERE id = ?').get(targetId);
        if (!dm) return;
        title = `${authorName} · Direct message`;
        url = `/app?dm=${dm.id}`;
        const other = dm.user1_id === authorId ? dm.user2_id : dm.user1_id;
        recipients = [{ user_id: other }];
      } else if (kind === 'group') {
        const chat = db.prepare('SELECT * FROM group_chats WHERE id = ?').get(targetId);
        if (!chat) return;
        title = `${authorName} · ${chat.name}`;
        url = `/app?dm=${-chat.id}`;
        recipients = db
          .prepare('SELECT user_id FROM group_chat_members WHERE chat_id = ? AND user_id != ?')
          .all(chat.id, authorId)
          .map((r) => ({ user_id: r.user_id }));
      }
      for (const r of recipients) {
        // Send to every subscribed device, even if the account is online on another device
        // (for example the desktop app). A user with no phone subscription gets nothing here.
        void sendToUser(r.user_id, {
          title,
          body: preview,
          url,
          tag: kind === 'channel' ? `ch-${targetId}` : `dm-${targetId}`,
          icon: '/logo-192.png',
          badge: '/logo-64.png',
        });
      }
    } catch (err) {
      if (!quiet) console.warn('[halune] Push notify failed:', err?.message || err);
    }
  }

  return {
    publicKey,
    subscribe,
    unsubscribe,
    sendTest(userId) {
      return sendToUser(userId, {
        title: 'Halune',
        body: 'Phone notifications are on. You will get alerts when Halune is closed.',
        url: '/app',
        tag: 'halune-test',
        icon: '/logo-192.png',
        badge: '/logo-64.png',
      });
    },
    notifyNewMessage,
  };
}

