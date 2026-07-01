const TOKEN_KEY = 'hotelpos_token';

let authToken = localStorage.getItem(TOKEN_KEY) || null;

export function getToken() {
  return authToken;
}

export function setToken(token) {
  authToken = token;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

const API = '/api';

export async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const res = await fetch(`${API}${path}`, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    setToken(null);
    window.dispatchEvent(new Event('auth:logout'));
  }
  if (!res.ok) {
    const message =
      data.error ||
      (res.status === 404 ? 'Server API not found — restart with: npm run dev' : null) ||
      (res.status === 0 ? 'Cannot reach server — is npm run dev running?' : null) ||
      `Request failed (${res.status})`;
    throw { status: res.status, error: message, ...data };
  }
  return data;
}

export async function login(username, password, role) {
  let data;
  try {
    data = await api('/auth/login', { method: 'POST', body: { username, password, role } });
  } catch (err) {
    if (err instanceof TypeError || err.message === 'Failed to fetch') {
      throw { error: 'Cannot reach server. Run npm run dev in the project folder.' };
    }
    throw err;
  }
  setToken(data.token);
  return data;
}

export async function logoutApi() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } finally {
    setToken(null);
  }
}

export async function fetchMe() {
  return api('/auth/me');
}

export async function bootstrap() {
  return api('/bootstrap');
}

/** Load StockRoom properties — server proxy first, then Vite /stockroom-api fallback. */
export async function fetchStockroomProperties() {
  try {
    const data = await api('/stockroom/properties');
    return {
      properties: data.properties || [],
      error: data.error || null,
      reachable: data.reachable === true,
    };
  } catch (err) {
    if (err.properties?.length) {
      return { properties: err.properties, error: err.error, reachable: false };
    }
  }

  try {
    const res = await fetch('/stockroom-api/properties');
    const data = await res.json().catch(() => []);
    if (res.ok && Array.isArray(data)) {
      return {
        properties: data,
        error: data.length ? null : 'No StockRoom properties yet — use “Create new” or start StockRoom',
        reachable: true,
        source: 'direct',
      };
    }
  } catch {
    /* fall through */
  }

  return {
    properties: [],
    error: 'Cannot reach StockRoom. From project root run: npm run dev (needs port 3002).',
    reachable: false,
  };
}

export function formatCurrency(n) {
  return `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatWait(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${s}s`;
}

export function itemStatusLabel(status) {
  const map = {
    pending: 'Not sent',
    sent: 'In kitchen',
    preparing: 'Preparing',
    ready: 'Ready',
    completed: 'Served',
    cancelled: 'Cancelled',
  };
  return map[status] || status;
}

export function tableStatusColor(status) {
  const map = {
    free: 'var(--status-free)',
    occupied: 'var(--status-occupied)',
    kitchen: 'var(--status-kitchen)',
    ready: 'var(--status-ready)',
  };
  return map[status] || 'var(--text-muted)';
}
