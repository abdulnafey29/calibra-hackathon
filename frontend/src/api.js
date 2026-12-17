// Centralised API client for Calibra. Follows docs/API_CONTRACT.md (v1).
// No mock data lives here: every function talks to the FastAPI backend.

export const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

const DEFAULT_TIMEOUT_MS = 25000;

export class ApiError extends Error {
  constructor({ kind, status = null, message, detail = null, fieldErrors = [] }) {
    super(message);
    this.name = 'ApiError';
    // kind: 'offline' | 'timeout' | 'unavailable' | 'http' | 'validation' | 'parse' | 'aborted'
    this.kind = kind;
    this.status = status;
    this.detail = detail;
    this.fieldErrors = fieldErrors;
  }
}

export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function describeHttp(status, body) {
  const d = body?.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map((e) => `${(e.loc || []).filter((x) => x !== 'body').join('.')}: ${e.msg}`).join('; ');
  return `Request failed with status ${status}`;
}

export async function request(method, path, { body, signal, idempotencyKey, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let res;
  try {
    res = await fetch(`${API_ORIGIN}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
    if (timedOut) throw new ApiError({ kind: 'timeout', message: 'The API did not respond in time.' });
    if (signal?.aborted) throw new ApiError({ kind: 'aborted', message: 'Request cancelled.' });
    throw new ApiError({ kind: 'offline', message: `Cannot reach the Calibra API at ${API_ORIGIN}.` });
  }
  clearTimeout(timer);
  signal?.removeEventListener?.('abort', onAbort);

  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch {
      if (!res.ok) throw new ApiError({ kind: 'http', status: res.status, message: `Server returned ${res.status} with a non-JSON body.` });
      throw new ApiError({ kind: 'parse', status: res.status, message: 'The API returned a response that is not valid JSON.' });
    }
  }

  if (!res.ok) {
    // A route that does not exist yet answers with FastAPI's generic 404/405.
    if ((res.status === 404 && data?.detail === 'Not Found') || res.status === 405) {
      throw new ApiError({ kind: 'unavailable', status: res.status, message: `${method} ${path.split('?')[0]} is not available on the backend yet.` });
    }
    const fieldErrors = Array.isArray(data?.detail) ? data.detail : [];
    throw new ApiError({
      kind: res.status === 422 ? 'validation' : 'http',
      status: res.status,
      detail: data?.detail ?? null,
      fieldErrors,
      message: describeHttp(res.status, data),
    });
  }
  if (data === null) throw new ApiError({ kind: 'parse', status: res.status, message: 'The API returned an empty response.' });
  return data;
}

const q = (s) => encodeURIComponent(s);

export const api = {
  health: (o) => request('GET', '/api/health', o),
  dashboard: (o) => request('GET', '/api/dashboard', o),
  calibration: (o) => request('GET', '/api/calibration', o),
  integrations: (o) => request('GET', '/api/integrations', o),
  memory: (o) => request('GET', '/api/memory', o),
  recall: (query, o) => request('GET', `/api/memory/recall${query ? `?q=${q(query)}` : ''}`, o),
  reflect: (query, o) => request('GET', `/api/memory/reflect${query ? `?q=${q(query)}` : ''}`, o),
  replay: (sprintId, o) => request('GET', `/api/replay/${q(sprintId)}`, o),

  plan: (tasks, memoryEnabled, o) => request('POST', '/api/plan', { ...o, body: { tasks, memory_enabled: memoryEnabled } }),
  compare: (tasks, o) => request('POST', '/api/plan/compare', { ...o, body: { tasks } }),
  rescue: (body, o) => request('POST', '/api/rescue', { ...o, body }),

  // Mutations: callers pass idempotencyKey via useMutation.
  createSprint: (body, o) => request('POST', '/api/sprints', { ...o, body }),
  createTask: (body, o) => request('POST', '/api/tasks', { ...o, body }),
  closeTask: (taskId, body, o) => request('POST', `/api/tasks/${q(taskId)}/close`, { ...o, body }),
  completeSprint: (sprintId, o) => request('POST', `/api/sprints/${q(sprintId)}/complete`, { ...o, body: {} }),
  retrospective: (body, o) => request('POST', '/api/retrospective', { ...o, body }),
  syncMemory: (o) => request('POST', '/api/memory/sync', { ...o, body: {} }),
};

// Normalise draft rows to the contract's Input shape.
export function toInput(row) {
  return {
    title: String(row.title ?? '').trim(),
    owner: row.owner,
    task_type: String(row.task_type ?? '').trim(),
    estimate_days: Number(row.estimate_days),
  };
}

// Client-side validation mirrors the contract so users get early feedback.
// The backend remains authoritative.
export function validateInput(row, ownerNames) {
  const errs = {};
  const t = String(row.title ?? '').trim();
  if (t.length < 2 || t.length > 160) errs.title = 'Title must be 2–160 characters.';
  if (!row.owner) errs.owner = 'Choose an owner.';
  else if (ownerNames && ownerNames.length && !ownerNames.includes(row.owner)) errs.owner = 'Unknown team member.';
  const c = String(row.task_type ?? '').trim();
  if (c.length < 1 || c.length > 40) errs.task_type = 'Category must be 1–40 characters.';
  const e = Number(row.estimate_days);
  if (row.estimate_days === '' || !Number.isFinite(e) || e <= 0 || e > 90) errs.estimate_days = 'Estimate must be above 0 and at most 90 days.';
  return errs;
}
