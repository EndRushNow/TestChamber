// Небольшой слой API с fallback на localStorage.
// На GitHub Pages нет backend `/api`, поэтому запросы не должны ломать запуск/вход.
// Используем относительный base (`./api`), чтобы проект работал из подпапки /TestChamber/.
const API_BASE = './api';

function canUseApi() {
  // На статическом хостинге (GitHub Pages) и при file:// backend отсутствует.
  if (typeof location === 'undefined') return false;
  if (location.protocol === 'file:') return false;
  const host = location.hostname || '';
  if (host.endsWith('github.io')) return false;
  return true;
}

function lsGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Локальный fallback для типовых auth/workspace запросов.
function localFallback(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  let body = options.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { /* оставляем как есть */ }
  }

  // Health/check — считаем, что "сервера нет", но локальный режим доступен.
  if (path === '/health' || path === '/ping') {
    return { ok: true, source: 'local', data: { ok: true, mode: 'localStorage' } };
  }

  // Workspace fallback: /workspace/:id
  const ws = path.match(/^\/workspace\/([^/]+)$/);
  if (ws) {
    const key = `roboarena3d.api.workspace.${ws[1]}`;
    if (method === 'GET') return { ok: true, source: 'local', data: lsGet(key, null) };
    if (method === 'PUT' || method === 'POST') {
      lsSet(key, { ...(body && typeof body === 'object' ? body : { value: body }), savedAt: Date.now() });
      return { ok: true, source: 'local', data: lsGet(key, null) };
    }
  }

  // Auth/session fallback-заглушки (основная auth-логика уже локальная в accounts.js).
  if (path === '/session' && method === 'GET') {
    return { ok: true, source: 'local', data: { user: lsGet('roboarena3d.session', null) } };
  }

  return { ok: false, source: 'local', error: 'API_UNAVAILABLE', data: null };
}

export async function apiRequest(path, options = {}) {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (!canUseApi()) return localFallback(normalized, options);

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = setTimeout(() => controller && controller.abort(), 1500);
  try {
    const res = await fetch(`${API_BASE}${normalized}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
      signal: controller ? controller.signal : undefined,
    });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { ok: true, source: 'api', data };
  } catch (err) {
    clearTimeout(timeout);
    // Сервер /api недоступен (типично для GitHub Pages) — fallback на localStorage.
    return localFallback(normalized, options);
  }
}

// Удобный helper: никогда не бросает исключение.
export async function safeApiRequest(path, options) {
  try {
    return await apiRequest(path, options);
  } catch (e) {
    return { ok: false, source: 'local', error: String(e && e.message || e), data: null };
  }
}
