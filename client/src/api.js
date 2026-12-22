import { reportServerDown, reportServerOk, OUTAGE_SHORT } from './outage.js';

export const TOKEN_KEY = 'rovlo_token';
export const SERVER_KEY = 'rovlo_server_url';
export const SAVED_LOGIN_KEY = 'rovlo_saved_login';

function readServerOverride() {
  try {
    return (localStorage.getItem(SERVER_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Empty string means "same origin as the page". */
export const API_BASE = readServerOverride();

export function absoluteUrl(path) {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  if (path.startsWith('/') && API_BASE) return `${API_BASE}${path}`;
  return path;
}

export function setServerOverride(url) {
  const clean = (url || '').trim().replace(/\/+$/, '');
  if (clean) localStorage.setItem(SERVER_KEY, clean);
  else localStorage.removeItem(SERVER_KEY);
}

export function getServerOverride() {
  return readServerOverride();
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be unavailable in private modes; the app still works for this tab.
  }
}

export function socketBase() {
  return API_BASE || undefined;
}

/** Account details saved on this device to make the next log in quick. */
export function getSavedLogin() {
  try {
    const raw = localStorage.getItem(SAVED_LOGIN_KEY);
    if (!raw) return { username: '', password: '' };
    const data = JSON.parse(raw);
    return {
      username: typeof data?.username === 'string' ? data.username : '',
      password: typeof data?.password === 'string' ? data.password : '',
    };
  } catch {
    return { username: '', password: '' };
  }
}

export function setSavedLogin(username, password) {
  try {
    if (!username && !password) localStorage.removeItem(SAVED_LOGIN_KEY);
    else localStorage.setItem(SAVED_LOGIN_KEY, JSON.stringify({ username: username || '', password: password || '' }));
  } catch {
    // Storage can be unavailable in private modes; logging in still works.
  }
}

async function request(method, path, body, { auth = true, form = false } = {}) {
  const headers = {};
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let payload;
  if (form) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: payload });
  } catch {
    reportServerDown();
    throw new Error(OUTAGE_SHORT);
  }
  if (res.status === 429 || res.status >= 500) {
    // Server limit, maintenance or a crashed server. Show the friendly notice.
    reportServerDown();
    throw new Error(OUTAGE_SHORT);
  }
  reportServerOk();
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401 && auth) {
      window.dispatchEvent(new CustomEvent('rovlo:logout'));
    }
    if (res.status === 403 && data && data.code === 'BANNED') {
      // The AI moderator banned this account: show the ban screen everywhere in the app.
      window.dispatchEvent(new CustomEvent('rovlo:banned', { detail: { reason: data.error || '' } }));
    }
    const error = new Error((data && data.error) || `Request failed (${res.status}).`);
    error.status = res.status;
    error.code = data && data.code;
    error.data = data;
    throw error;
  }
  return data;
}

export const api = {
  get: (path, opts) => request('GET', path, undefined, opts),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  patch: (path, body, opts) => request('PATCH', path, body ?? {}, opts),
  put: (path, body, opts) => request('PUT', path, body ?? {}, opts),
  del: (path, opts) => request('DELETE', path, undefined, opts),
  upload: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('POST', '/api/upload', form, { form: true });
  },
  uploadFile: (file) => {
    const form = new FormData();
    form.append('file', file);
    form.append('name', file.name || 'file');
    return request('POST', '/api/upload/file', form, { form: true });
  },
  uploadGif: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('POST', '/api/upload/gif', form, { form: true });
  },
};
