/* views/photo.js — 작물 사진 AI 분석 (업로드·미리보기·삭제·분석 기록) */
import { api, uploadImage } from '../api.js';
import { escapeHtml, toast, modalConfirm, modalInfo, formatDateTime } from '../ui.js';

export async function renderPhoto(root, ctx) {
  let upload = null;
  let localPreview = '';
  let analyzing = false;
  let result = null; // { text, meta, createdAt }
  let errorCard = null; // { title, message, items }
  let history = [];

  const aiCfg = ctx.config.ai || {};
  const aiConfigured = !!aiCfg.configured;

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>📷 작물 사진 AI 분석</h2>
        <p>작물 사진을 올리면 AI가 작물 추정·관찰 증상·의심되는 문제·추가 확인 사항을 정리해요. 사진만으로 병충해를 확정 진단하지 않아요.</p>
      </div>
    </div>
    ${aiConfigured
      ? `<div class="notice green" style="margin-bottom:14px">🤖 AI 연결됨 · ${escapeHtml(aiCfg.providerLabel || '')} (${escapeHtml(aiCfg.visionModel || aiCfg.model || '')}) — 사진을 올리고 분석을 누르면 실제 AI가 사진을 살펴봐요.</div>`
      : `<div class="notice" style="margin-bottom:14px">⚠️ <b>AI API 키 연결 필요</b> — 서버에 GEMINI_API_KEY 또는 OPENAI_API_KEY가 설정되면 사진 AI 분석을 사용할 수 있어요. 지금도 사진 업로드·미리보기·삭제는 정상 동작하며, 분석을 누르면 가짜 결과 없이 연결이 필요하다는 안내가 표시돼요.</div>`}

    <div class="photo-layout">
      <section class="card photo-drop" id="photo-drop">
        <div class="pd-icon" aria-hidden="true">🌿📸</div>
        <p style="margin:6px 0 10px;font-weight:700;color:#1f5f3a">사진을 여기로 끌어다 놓거나 아래 버튼으로 선택하세요</p>
        <p class="muted" style="margin:0 0 12px">JPG · PNG · WEBP / 최대 ${escapeHtml(String(ctx.config.maxUploadMB || 8))}MB</p>
        <button type="button" class="btn" id="pick-btn">📁 사진 선택</button>
        <input type="file" id="photo-input" accept="image/jpeg,image/png,image/webp" class="hidden">

        <div id="photo-preview-wrap" class="photo-preview-wrap hidden"></div>

        <div style="margin-top:16px;text-align:left" id="photo-fields">
          <div class="field" style="margin-bottom:10px">
            <label for="crop-hint">어떤 작물인가요? (선택)</label>
            <input type="text" id="crop-hint" maxlength="60" placeholder="예: 고추, 토마토, 상추">
          </div>
          <div class="field">
            <label for="photo-question">추가로 알려줄 내용이나 질문 (선택)</label>
            <textarea id="photo-question" rows="2" maxlength="500" placeholder="예: 일주일 전부터 잎에 노란 점이 생겼어요. 물은 2~3일에 한 번 줍니다."></textarea>
          </div>
        </div>
        <div class="photo-preview-actions" id="photo-actions"></div>
      </section>

      <section class="card photo-result" id="photo-result-card" aria-live="polite">
        <div class="empty" id="photo-result-empty">
          <div style="font-size:2.2rem">🔍</div>
          <p><b>아직 분석 결과가 없어요.</b><br>왼쪽에서 사진을 올리고 <b>AI 분석하기</b>를 눌러 주세요.</p>
          <p class="muted">사진은 회원별로 분리 저장되며, 다른 회원은 볼 수 없어요.</p>
        </div>
        <div id="photo-result-body" class="hidden"></div>
      </section>
    </div>

    <h3 class="section-title">🗂 내 사진 분석 기록</h3>
    <div class="photo-history" id="photo-history"><div class="empty">불러오는 중…</div></div>

    <div class="notice" style="margin-top:18px">📌 ${escapeHtml(ctx.disclaimer)}</div>
  `;

  const $ = (sel) => root.querySelector(sel);
  const dropEl = $('#photo-drop');
  const fileInput = $('#photo-input');
  const wrap = $('#photo-preview-wrap');
  const actionsEl = $('#photo-actions');
  const resultEmpty = $('#photo-result-empty');
  const resultBody = $('#photo-result-body');
  const historyEl = $('#photo-history');

  function drawPreview() {
    if (!localPreview && !upload) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
    } else {
      wrap.classList.remove('hidden');
      wrap.innerHTML = `<img src="${escapeHtml(localPreview || upload.url)}" alt="업로드한 작물 사진 미리보기">`;
    }
    const btns = [];
    if (upload) btns.push('<button type="button" class="btn ghost small" id="remove-btn">🗑 사진 삭제</button>');
    if (upload && !analyzing) btns.push(`<button type="button" class="btn lime" id="analyze-btn">🤖 AI 분석하기</button>`);
    if (analyzing) btns.push('<button type="button" class="btn" disabled>🤖 분석 중…</button>');
    if (!upload && localPreview) btns.push('<span class="chip">업로드 중…</span>');
    actionsEl.innerHTML = btns.join('');
    const rm = $('#remove-btn');
    if (rm) rm.addEventListener('click', removePhoto);
    const an = $('#analyze-btn');
    if (an) an.addEventListener('click', analyze);
  }

  function drawResult() {
    if (errorCard) {
      resultEmpty.classList.add('hidden');
      resultBody.classList.remove('hidden');
      resultBody.innerHTML = `
        <div class="ai-error-card" role="alert">
          <b>${escapeHtml(errorCard.title)}</b>
          <div>${escapeHtml(errorCard.message)}</div>
          ${errorCard.items && errorCard.items.length ? `<ul>${errorCard.items.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}
        </div>`;
      return;
    }
    if (!result) {
      resultEmpty.classList.remove('hidden');
      resultBody.classList.add('hidden');
      resultBody.innerHTML = '';
      return;
    }
    resultEmpty.classList.add('hidden');
    resultBody.classList.remove('hidden');
    resultBody.innerHTML = `
      <h3 style="margin:0 0 4px;color:#1f5f3a">🔍 AI 사진 분석 결과</h3>
      <p class="muted" style="margin:0 0 10px">${escapeHtml(result.meta || '')}</p>
      <div class="pr-text" id="pr-text">${escapeHtml(result.text)}</div>
      <div class="notice" style="margin-top:12px">⚠️ 사진 한 장만으로 병충해를 확정할 수 없어요. 증상이 번지거나 넓은 면적이 피해를 입으면 농업기술센터·식물병원 등 전문가와 상담해 주세요. 농약은 공식 표시사항과 농약안전사용기준(PLS)을 확인해 주세요.</div>
      <div class="photo-preview-actions" style="justify-content:flex-start">
        <button type="button" class="btn ghost small" id="res-copy">📋 복사</button>
        <button type="button" class="btn ghost small" id="res-speak">🔊 듣기</button>
      </div>`;
    const copyBtn = resultBody.querySelector('#res-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(result.text);
          toast('분석 결과를 복사했어요.');
        } catch (_e) { toast('복사하지 못했어요. 직접 선택해 주세요.', 'error'); }
      });
    }
    const speakBtn = resultBody.querySelector('#res-speak');
    if (speakBtn) speakBtn.addEventListener('click', () => ctx.speak(result.text));
  }

  async function handleFile(file) {
    if (!file) return;
    const mb = ctx.config.maxUploadMB || 8;
    if (file.size > mb * 1024 * 1024) { toast(`이미지는 ${mb}MB 이하만 올릴 수 있어요.`, 'error'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast('JPG·PNG·WEBP 이미지만 올릴 수 있어요.', 'error'); return; }
    if (upload) { await deleteUpload(upload); upload = null; }
    if (localPreview) { URL.revokeObjectURL(localPreview); }
    localPreview = URL.createObjectURL(file);
    errorCard = null;
    result = null;
    drawPreview();
    drawResult();
    try {
      upload = await uploadImage(file, 'photo');
      toast('사진을 올렸어요. 이제 AI 분석하기를 눌러 보세요!');
    } catch (err) {
      URL.revokeObjectURL(localPreview);
      localPreview = '';
      toast(err.message || '사진 업로드에 실패했어요.', 'error');
    }
    drawPreview();
  }

  async function deleteUpload(up) {
    try { await api.del(`/api/uploads/${up.id}`); } catch (_e) { /* 무시 */ }
  }

  async function removePhoto() {
    if (analyzing) return;
    const ok = await modalConfirm({
      title: '사진을 삭제할까요?',
      message: '올린 사진 미리보기와 서버에 저장된 사진 파일이 삭제돼요. 이미 만든 분석 기록은 아래 기록에서 따로 삭제할 수 있어요.',
      confirmText: '삭제', danger: true,
    });
    if (!ok) return;
    if (localPreview) { URL.revokeObjectURL(localPreview); localPreview = ''; }
    if (upload) { await deleteUpload(upload); upload = null; }
    errorCard = null;
    result = null;
    drawPreview();
    drawResult();
    toast('사진을 삭제했어요.');
  }

  async function analyze() {
    if (!upload || analyzing) { toast('먼저 사진을 올려 주세요.', 'error'); return; }
    analyzing = true;
    errorCard = null;
    drawPreview();
    const fd = new FormData();
    fd.append('upload_id', String(upload.id));
    fd.append('question', $('#photo-question').value.trim());
    fd.append('crop_hint', $('#crop-hint').value.trim());
    try {
      const data = await api.upload('/api/photo/analyze', fd);
      const a = data.analysis;
      result = {
        text: a.result,
        meta: `분석 시각 ${formatDateTime(a.createdAt)} · ${a.model || a.provider || 'AI'}`,
      };
      toast('사진 분석을 완료했어요!');
      await loadHistory();
    } catch (err) {
      const data = err.data || {};
      if (err.status === 503) {
        errorCard = {
          title: 'AI API 키 연결 필요',
          message: err.message || '서버에 AI API 키가 설정되지 않아 사진을 분석할 수 없어요.',
          items: data.checklist || [
            '사진은 정상적으로 업로드·저장됐어요. AI 키를 연결하면 자동 분석을 받을 수 있어요.',
            '서버 환경변수에 GEMINI_API_KEY 또는 OPENAI_API_KEY를 등록해 주세요.',
          ],
        };
      } else if (err.status === 502) {
        errorCard = {
          title: 'AI 서버 오류',
          message: err.message || 'AI 서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.',
          items: ['사진은 저장돼 있으니 잠시 후 다시 AI 분석하기를 눌러 주세요.'],
        };
      } else {
        errorCard = { title: '분석하지 못했어요', message: err.message || '다시 시도해 주세요.', items: [] };
      }
    } finally {
      analyzing = false;
      drawPreview();
      drawResult();
    }
  }

  async function loadHistory() {
    try {
      const data = await api.get('/api/photo/history');
      history = data.items;
    } catch (_e) {
      history = [];
    }
    renderHistory();
  }

  function renderHistory() {
    if (!history.length) {
      historyEl.innerHTML = '<div class="empty">아직 저장된 사진 분석 기록이 없어요.</div>';
      return;
    }
    historyEl.innerHTML = history.map((h) => `
      <div class="card photo-history-item" data-history="${h.id}">
        ${h.imageUrl ? `<img src="${escapeHtml(h.imageUrl)}" alt="분석한 사진" loading="lazy">` : '<div style="width:72px;height:72px;border-radius:10px;background:#eef4ea;display:flex;align-items:center;justify-content:center">🌿</div>'}
        <div class="phi-body">
          <div class="phi-meta">${escapeHtml(formatDateTime(h.createdAt))}${h.question ? ` · 질문: ${escapeHtml(h.question.slice(0, 40))}` : ''}</div>
          <div class="phi-text">${escapeHtml(h.result)}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <button type="button" class="btn ghost small" data-view-history="${h.id}">전체 보기</button>
          <button type="button" class="btn ghost small" data-del-history="${h.id}">삭제</button>
        </div>
      </div>`).join('');

    historyEl.querySelectorAll('[data-view-history]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = history.find((h) => h.id === Number(btn.dataset.viewHistory));
        if (!item) return;
        await modalInfo({
          title: '사진 분석 결과',
          html: `
            ${item.imageUrl ? `<img src="${escapeHtml(item.imageUrl)}" alt="분석한 사진" style="max-height:200px;margin:0 auto 10px;border-radius:12px">` : ''}
            <p class="muted" style="font-size:0.78rem">${escapeHtml(formatDateTime(item.createdAt))} · ${escapeHtml(item.model || '')}</p>
            <div style="white-space:pre-wrap;font-size:0.9rem;max-height:46vh;overflow-y:auto">${escapeHtml(item.result)}</div>
            <div class="notice" style="margin-top:10px">사진만으로 병충해를 확정 진단하지 않아요. 전문가 상담을 권해요.</div>`,
        });
      });
    });

    historyEl.querySelectorAll('[data-del-history]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await modalConfirm({ title: '분석 기록을 삭제할까요?', message: '이 분석 기록이 삭제되고 되돌릴 수 없어요. (사진 파일은 별도로 삭제해야 해요)', confirmText: '삭제', danger: true });
        if (!ok) return;
        try {
          await api.del(`/api/photo/${btn.dataset.delHistory}`);
          await loadHistory();
          toast('분석 기록을 삭제했어요.');
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  // ---- 이벤트 ----
  $('#pick-btn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    handleFile(f);
  });
  ['dragenter', 'dragover'].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.remove('dragover'); }));
  dropEl.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFile(f);
  });

  drawPreview();
  await loadHistory();

  return () => {
    if (localPreview) URL.revokeObjectURL(localPreview);
  };
}
