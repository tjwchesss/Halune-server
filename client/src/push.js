import { api } from './api.js';

/** Phone/browser push notifications. Not used in the desktop app, which has its own notifications. */
export function pushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    !window.rovlo?.isElectron
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

async function sendSubscription(sub) {
  const data = sub.toJSON();
  if (!data?.endpoint || !data.keys?.p256dh || !data.keys?.auth) return false;
  await api.post('/api/push/subscribe', {
    subscription: { endpoint: data.endpoint, keys: { p256dh: data.keys.p256dh, auth: data.keys.auth } },
  });
  return true;
}

export async function getPushStatus() {
  if (!pushSupported()) return { supported: false, enabled: false, permission: 'unsupported' };
  const permission = Notification.permission;
  let subscribed = false;
  try {
    const reg = await getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    subscribed = !!sub;
  } catch {
    subscribed = false;
  }
  return { supported: true, enabled: subscribed && permission === 'granted', permission, subscribed };
}

/** Ask for permission and subscribe this phone/browser to push notifications. */
export async function enablePush() {
  if (!pushSupported()) {
    throw new Error('This browser cannot get phone notifications. On Android, open Halune in Chrome and add it to your Home screen. On iPhone, add Halune to your Home screen in Safari (iOS 16.4 or later), open it from the new icon, and try again.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notifications are blocked. Allow notifications for Halune in your browser or phone settings, then try again.');
  }
  const reg = await getRegistration();
  if (!reg) throw new Error('Halune is not ready yet. Reload the page and try again.');
  const { publicKey } = await api.get('/api/push/public-key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  }
  await sendSubscription(sub);
  return true;
}

/** Stop push notifications on this device. */
export async function disablePush() {
  if (!pushSupported()) return;
  try {
    const reg = await getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    const endpoint = sub.endpoint;
    try {
      await api.post('/api/push/unsubscribe', { endpoint });
    } catch {
      // The server cleans old subscriptions up when a push fails.
    }
    await sub.unsubscribe();
  } catch {
    // Ignore.
  }
}

/** Re-send this device's subscription after login, when permission was already given. */
export async function syncPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return false;
    await sendSubscription(sub);
    return true;
  } catch {
    return false;
  }
}

/**
 * Show a real system notification (phone notification bar at the top, or the computer's
 * notification corner) while Halune is open. Returns true when the notification was shown.
 * Falls back to false when permission is not granted, so the caller can show the in-app popup.
 */
export async function showSystemNotification({ title, body, tag, url, channelId, serverId, dmId }) {
  if (typeof window === 'undefined' || !pushSupported()) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const reg = await getRegistration();
    if (!reg) return false;
    const options = {
      body: typeof body === 'string' ? body : '',
      icon: '/logo-192.png',
      badge: '/logo-64.png',
      data: {
        url: typeof url === 'string' && url.startsWith('/') ? url : '/app',
        channelId: channelId || null,
        serverId: serverId || null,
        dmId: dmId || null,
      },
    };
    if (tag) {
      options.tag = tag;
      options.renotify = true;
    }
    await reg.showNotification(title || 'Halune', options);
    return true;
  } catch {
    return false;
  }
}

/** Send one test push to this account's subscribed devices. Returns how many were sent. */
export async function sendTestPush() {
  const res = await api.post('/api/push/test', {});
  return res?.sent || 0;
}
