/* api.js — 서버 API 공통 래퍼 (CSRF 토큰·에러 처리) */

let csrfToken = '';

export function setCsrfToken(token) {
  if (token) csrfToken = token;
}

export function getCsrfToken() {
  return csrfToken;
}

export class ApiError extends Error {
  constructor(message, status = 0, code = 'error', data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data || {};
  }
}

async function request(path, { method = 'GET', body, isForm = false, signal } = {}) {
  const headers = {
    'X-CSRF-Token': csrfToken,
    'X-Requested-With': 'fetch',
  };
  let payload;
  if (isForm) {
    payload = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin', signal });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.', 0, 'network_error');
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch (_e) { data = { error: text.slice(0, 300) }; }
  }
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || `요청에 실패했어요. (오류 ${res.status})`;
    const err = new ApiError(message, res.status, (data && data.code) || 'error', data);
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('auth:expired', { detail: message }));
    }
    throw err;
  }
  return data;
}

export const api = {
  get: (path, opts = {}) => request(path, { ...opts, method: 'GET' }),
  post: (path, body, opts = {}) => request(path, { ...opts, method: 'POST', body }),
  put: (path, body, opts = {}) => request(path, { ...opts, method: 'PUT', body }),
  del: (path, body, opts = {}) => request(path, { ...opts, method: 'DELETE', body }),
  upload: (path, formData, opts = {}) => request(path, { ...opts, method: 'POST', body: formData, isForm: true }),
};

export async function uploadImage(file, purpose = 'chat') {
  const fd = new FormData();
  fd.append('image', file);
  fd.append('purpose', purpose);
  const data = await api.upload('/api/uploads', fd);
  return data.upload;
}
