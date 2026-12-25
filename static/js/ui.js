/* ui.js — 공통 UI 유틸 (이스케이프, 토스트, 모달, 날짜) */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
export function toast(message, type = 'ok') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden', 'error');
  if (type === 'error') el.classList.add('error');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

export function modalConfirm({ title, message, confirmText = '확인', cancelText = '취소', danger = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modal-box" role="document">
        <h3>${escapeHtml(title)}</h3>
        <p>${message}</p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-act="cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="btn ${danger ? 'danger' : ''}" data-act="ok">${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    root.classList.remove('hidden');
    const close = (val) => {
      root.classList.add('hidden');
      root.innerHTML = '';
      resolve(val);
    };
    root.querySelector('[data-act="cancel"]').addEventListener('click', () => close(false));
    root.querySelector('[data-act="ok"]').addEventListener('click', () => close(true));
    root.addEventListener('click', (e) => { if (e.target === root) close(false); }, { once: true });
    root.querySelector('[data-act="ok"]').focus();
  });
}

export function modalInfo({ title, html, closeText = '닫기' }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modal-box" role="document">
        <h3>${escapeHtml(title)}</h3>
        <div>${html}</div>
        <div class="modal-actions" style="margin-top:14px">
          <button type="button" class="btn" data-act="ok">${escapeHtml(closeText)}</button>
        </div>
      </div>`;
    root.classList.remove('hidden');
    const close = () => {
      root.classList.add('hidden');
      root.innerHTML = '';
      resolve(true);
    };
    root.querySelector('[data-act="ok"]').addEventListener('click', close);
    root.addEventListener('click', (e) => { if (e.target === root) close(); }, { once: true });
  });
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateOnly(iso) {
  if (!iso) return '';
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} (${days[d.getDay()]})`;
}

export function debounce(fn, ms = 200) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function formatNumber(n, digits = 2) {
  if (typeof n !== 'number' || Number.isNaN(n)) return String(n ?? '');
  return n.toLocaleString('ko-KR', { maximumFractionDigits: digits });
}
