/* views/chat.js — AI 농업 채팅 (실제 AI API, 기록 저장, 음성, 사진 첨부) */
import { api, uploadImage } from '../api.js';
import { escapeHtml, toast, modalConfirm, formatDateTime } from '../ui.js';
import { SpeechInput, ttsSupported, sttSupported } from '../voice.js';

export const CHAT_TOPICS = [
  '농업 기초 지식', '작물 재배', '파종 및 수확', '토양 관리', '비료 및 양분', '병충해 정보',
  '스마트팜', '수경재배', '농업 자동화', '농기계', '농업 기술', '농업 창업', '시설원예',
];

function renderRichText(text) {
  // HTML 이스케이프 후 **굵게**만 허용
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

export async function renderChat(root, ctx, convIdParam) {
  let conversations = [];
  let currentId = convIdParam ? Number(convIdParam) : null;
  let messages = [];
  let pendingUpload = null;
  let selectedTopic = '';
  let sending = false;
  let typing = false;
  let uiError = null; // {title, message, items:[]}
  let farmer = null;
  let destroyed = false;

  const aiCfg = ctx.config.ai || {};
  const aiConfigured = !!aiCfg.configured;

  root.innerHTML = `
    <div class="chat-layout">
      <aside class="card chat-side" aria-label="대화 기록">
        <button type="button" class="btn block" id="new-chat">＋ 새 대화</button>
        <h3>대화 기록</h3>
        <div class="conv-list" id="conv-list"><div class="empty">불러오는 중…</div></div>
      </aside>

      <section class="card chat-main" aria-label="AI 채팅">
        <div class="chat-top">
          <div class="chat-title" id="chat-title">새 대화</div>
          <span class="chip ${aiConfigured ? 'lime' : ''}" id="ai-chip">${aiConfigured ? `🤖 ${escapeHtml(aiCfg.providerLabel || 'AI')} · ${escapeHtml(aiCfg.model || '')}` : '⚠️ AI API 키 연결 필요'}</span>
        </div>
        ${aiConfigured ? '' : `<div class="notice" style="margin:12px 14px 0">⚠️ <b>AI API 키 연결 필요</b> — 서버 환경변수에 <b>GEMINI_API_KEY</b> 또는 <b>OPENAI_API_KEY</b>를 설정하면 AI 답변이 활성화돼요. 지금 질문을 보내면 가짜 답변 대신 이 안내가 표시되고, 질문은 기록에 저장돼요.</div>`}
        <div class="chat-farmer" style="display:flex;justify-content:center;padding:6px 10px 0">
          <div id="chat-farmer" class="farmer-stage" style="height:150px;width:200px" role="img" aria-label="고딩 농부 캐릭터"></div>
        </div>
        <div class="topic-tags" id="topic-tags" aria-label="질문 분야 선택">
          ${CHAT_TOPICS.map((t) => `<button type="button" class="chip topic" data-topic="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
        </div>
        <div class="chat-messages" id="chat-messages" aria-live="polite"></div>
        <div class="chat-composer">
          <div id="attach-preview" class="attach-preview hidden"></div>
          <form id="chat-form" class="composer-row" autocomplete="off">
            <button type="button" class="icon-btn" id="attach-btn" title="사진 첨부" aria-label="사진 첨부">📎</button>
            <input type="file" id="file-input" accept="image/jpeg,image/png,image/webp" class="hidden">
            <button type="button" class="icon-btn" id="mic-btn" title="마이크로 질문하기" aria-label="음성으로 질문하기">🎤</button>
            <textarea id="chat-input" rows="1" placeholder="농업에 대해 궁금한 것을 물어보세요! (예: 고추 탄저병은 어떻게 예방해?)" maxlength="4000"></textarea>
            <button type="submit" class="icon-btn active" id="send-btn" title="보내기" aria-label="보내기">➤</button>
          </form>
          <div class="composer-hint" id="composer-hint"></div>
        </div>
      </section>
    </div>
  `;

  const $ = (sel) => root.querySelector(sel);
  const convListEl = $('#conv-list');
  const titleEl = $('#chat-title');
  const messagesEl = $('#chat-messages');
  const formEl = $('#chat-form');
  const inputEl = $('#chat-input');
  const sendBtn = $('#send-btn');
  const micBtn = $('#mic-btn');
  const attachBtn = $('#attach-btn');
  const fileInput = $('#file-input');
  const previewEl = $('#attach-preview');
  const hintEl = $('#composer-hint');

  // ---- 로컬 농부 캐릭터 (음성 립싱크용) ----
  ctx.createFarmer($('#chat-farmer')).then((f) => {
    if (destroyed || !f) return;
    farmer = f;
    farmer.play('idle');
    ctx.setActiveFarmer(farmer);
  });

  if (!ttsSupported || !sttSupported) {
    const notes = [];
    if (!sttSupported) notes.push('이 브라우저는 음성 인식(마이크)을 지원하지 않아 텍스트 입력만 가능해요.');
    if (!ttsSupported) notes.push('이 브라우저는 음성 합성(TTS)을 지원하지 않아 답변을 글자로만 볼 수 있어요.');
    hintEl.innerHTML = `<span class="warn-text">${escapeHtml(notes.join(' '))}</span>`;
  } else {
    hintEl.textContent = 'Enter: 보내기 · Shift+Enter: 줄바꿈 · 마이크는 HTTPS에서만 동작해요.';
  }

  // ---- 음성 인식 ----
  const stt = new SpeechInput({
    onStart: () => {
      micBtn.classList.add('listening');
      micBtn.textContent = '⏹';
      hintEl.textContent = '듣고 있어요… 말씀을 마치면 자동으로 입력돼요.';
    },
    onInterim: (text) => {
      inputEl.value = text;
      autoGrow();
    },
    onResult: (text) => {
      inputEl.value = text;
      autoGrow();
      inputEl.focus();
    },
    onError: (msg) => {
      toast(msg, 'error');
      hintEl.innerHTML = `<span class="warn-text">${escapeHtml(msg)}</span>`;
    },
    onEnd: () => {
      micBtn.classList.remove('listening');
      micBtn.textContent = '🎤';
    },
  });
  micBtn.addEventListener('click', () => {
    if (stt.listening) { stt.stop(); return; }
    stt.start();
  });

  function autoGrow() {
    inputEl.style.height = 'auto';
    inputEl.style.height = `${Math.min(140, inputEl.scrollHeight)}px`;
  }
  inputEl.addEventListener('input', autoGrow);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      formEl.requestSubmit();
    }
  });

  // ---- 분야 태그 ----
  root.querySelectorAll('#topic-tags [data-topic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.topic;
      if (selectedTopic === t) {
        selectedTopic = '';
        btn.classList.remove('active');
      } else {
        selectedTopic = t;
        root.querySelectorAll('#topic-tags .chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      }
    });
  });

  // ---- 사진 첨부 ----
  attachBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    const mb = ctx.config.maxUploadMB || 8;
    if (file.size > mb * 1024 * 1024) { toast(`이미지는 ${mb}MB 이하만 올릴 수 있어요.`, 'error'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast('JPG·PNG·WEBP 이미지만 올릴 수 있어요.', 'error'); return; }
    attachBtn.disabled = true;
    try {
      const up = await uploadImage(file, 'chat');
      pendingUpload = up;
      renderPreview();
      toast('사진을 올렸어요. 질문과 함께 보내 보세요!');
    } catch (err) {
      toast(err.message || '사진 업로드에 실패했어요.', 'error');
    } finally {
      attachBtn.disabled = false;
    }
  });

  function renderPreview() {
    if (!pendingUpload) {
      previewEl.classList.add('hidden');
      previewEl.innerHTML = '';
      return;
    }
    previewEl.classList.remove('hidden');
    previewEl.innerHTML = `
      <img src="${escapeHtml(pendingUpload.url)}" alt="첨부한 사진 미리보기">
      <span class="ap-name">${escapeHtml(pendingUpload.originalName || '사진')} · ${Math.round((pendingUpload.size || 0) / 1024)}KB</span>
      <button type="button" class="icon-btn" id="remove-attach" title="첨부 삭제" aria-label="첨부 삭제">✕</button>
    `;
    previewEl.querySelector('#remove-attach').addEventListener('click', async () => {
      const target = pendingUpload;
      pendingUpload = null;
      renderPreview();
      try { await api.del(`/api/uploads/${target.id}`); } catch (_e) { /* 이미 지워졌을 수 있음 */ }
    });
  }

  // ---- 대화 목록 ----
  async function refreshConversations() {
    try {
      const data = await api.get('/api/chat/conversations');
      conversations = data.items;
      renderConvList();
    } catch (err) {
      convListEl.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderConvList() {
    if (!conversations.length) {
      convListEl.innerHTML = '<div class="empty">아직 저장된 대화가 없어요.<br>첫 질문을 보내 보세요!</div>';
      return;
    }
    convListEl.innerHTML = conversations.map((c) => `
      <div class="conv-item ${c.id === currentId ? 'active' : ''}" data-conv="${c.id}">
        <button type="button" class="conv-open" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</button>
        <button type="button" class="conv-del" title="대화 삭제" aria-label="대화 삭제" data-del-conv="${c.id}">🗑</button>
      </div>`).join('');
    convListEl.querySelectorAll('.conv-open').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.closest('[data-conv]').dataset.conv);
        openConversation(id);
      });
    });
    convListEl.querySelectorAll('[data-del-conv]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.delConv);
        const conv = conversations.find((c) => c.id === id);
        const ok = await modalConfirm({
          title: '대화를 삭제할까요?',
          message: `"${escapeHtml(conv ? conv.title : '대화')}"의 모든 메시지가 삭제되고 되돌릴 수 없어요.`,
          confirmText: '삭제', danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/chat/conversations/${id}`);
          if (currentId === id) resetToNewConversation();
          await refreshConversations();
          toast('대화를 삭제했어요.');
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  async function openConversation(id) {
    try {
      const data = await api.get(`/api/chat/conversations/${id}`);
      currentId = data.conversation.id;
      messages = data.conversation.messages;
      uiError = null;
      titleEl.textContent = data.conversation.title;
      if (location.hash !== `#/chat/${id}`) history.replaceState(null, '', `#/chat/${id}`);
      renderMessages();
      renderConvList();
    } catch (err) {
      toast(err.message || '대화를 불러오지 못했어요.', 'error');
      resetToNewConversation();
    }
  }

  function resetToNewConversation() {
    currentId = null;
    messages = [];
    uiError = null;
    titleEl.textContent = '새 대화';
    if (location.hash.startsWith('#/chat/')) history.replaceState(null, '', '#/chat');
    renderMessages();
    renderConvList();
  }

  $('#new-chat').addEventListener('click', () => {
    resetToNewConversation();
    inputEl.focus();
  });

  // ---- 메시지 렌더 ----
  function renderMessages() {
    const parts = [];
    for (const m of messages) {
      if (m.role === 'user') {
        parts.push(`
          <div class="msg user" data-msg-id="${m.id}">
            <div class="avatar" aria-hidden="true">나</div>
            <div class="bubble">
              ${m.imageUrl ? `<img class="msg-image" src="${escapeHtml(m.imageUrl)}" alt="첨부 사진" loading="lazy">` : ''}
              <div class="msg-text">${escapeHtml(m.content)}</div>
            </div>
          </div>`);
      } else {
        parts.push(`
          <div class="msg assistant" data-msg-id="${m.id}">
            <div class="avatar" aria-hidden="true">🌱</div>
            <div class="bubble">
              <div class="msg-text">${renderRichText(m.content)}</div>
              <div class="msg-actions">
                <button type="button" data-msg-act="speak">🔊 듣기</button>
                <button type="button" data-msg-act="copy">📋 복사</button>
                <button type="button" data-msg-act="regen">↺ 다시 생성</button>
              </div>
              <div class="msg-meta">${m.model ? `AI 모델: ${escapeHtml(m.model)} · ` : ''}${escapeHtml(formatDateTime(m.createdAt))}</div>
            </div>
          </div>`);
      }
    }
    if (typing) {
      parts.push(`
        <div class="msg assistant" id="typing-bubble">
          <div class="avatar" aria-hidden="true">🌱</div>
          <div class="bubble"><span class="typing" aria-label="답변을 만드는 중"><i></i><i></i><i></i></span> <span class="muted">고딩 농부가 답변을 생각하고 있어요…</span></div>
        </div>`);
    }
    if (uiError) {
      parts.push(`
        <div class="ai-error-card" role="alert">
          <b>${escapeHtml(uiError.title)}</b>
          <div>${escapeHtml(uiError.message)}</div>
          ${uiError.items && uiError.items.length ? `<ul>${uiError.items.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}
        </div>`);
    }
    if (!parts.length) {
      parts.push(`
        <div class="empty" style="margin:auto">
          <div style="font-size:2.2rem">🌱</div>
          <p><b>무엇이든 물어보세요!</b><br>고추 탄저병 예방법, 벼 이삭거름 시기, 스마트팜 온도 관리, 농업용 드론 자격…<br>위의 <b>분야 태그</b>를 골라 질문하면 더 잘 답해 드려요.</p>
        </div>`);
    }
    messagesEl.innerHTML = parts.join('');
    messagesEl.scrollTop = messagesEl.scrollHeight;

    messagesEl.querySelectorAll('[data-msg-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const msgEl = btn.closest('[data-msg-id]');
        const msgId = Number(msgEl.dataset.msgId);
        const msg = messages.find((m) => m.id === msgId);
        if (!msg) return;
        const act = btn.dataset.msgAct;
        if (act === 'speak') {
          ctx.speak(msg.content);
        } else if (act === 'copy') {
          await copyText(msg.content);
        } else if (act === 'regen') {
          await regenerate();
        }
      });
    });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('답변을 클립보드에 복사했어요.');
    } catch (_e) {
      toast('복사하지 못했어요. 직접 선택해서 복사해 주세요.', 'error');
    }
  }

  // ---- 보내기 ----
  async function ensureConversation() {
    if (currentId) return currentId;
    const data = await api.post('/api/chat/conversations', { title: '새 대화' });
    currentId = data.conversation.id;
    history.replaceState(null, '', `#/chat/${currentId}`);
    return currentId;
  }

  async function regenerate() {
    if (sending || !currentId) return;
    sending = true;
    uiError = null;
    typing = true;
    renderMessages();
    try {
      const res = await api.post(`/api/chat/conversations/${currentId}/regenerate`, {});
      // 다시 불러와 정확한 순서로 표시
      const data = await api.get(`/api/chat/conversations/${currentId}`);
      messages = data.conversation.messages;
      typing = false;
      renderMessages();
      await refreshConversations();
      if (res && res.assistantMessage) ctx.speak(res.assistantMessage.content);
    } catch (err) {
      typing = false;
      renderMessages();
      showError(err);
      // 서버에 마지막 assistant 메시지가 지워졌을 수 있으니 동기화
      try {
        const data = await api.get(`/api/chat/conversations/${currentId}`);
        messages = data.conversation.messages;
        renderMessages();
      } catch (_e) { /* ignore */ }
    } finally {
      sending = false;
    }
  }

  function showError(err) {
    const data = err.data || {};
    if (err.status === 503) {
      uiError = {
        title: 'AI API 키 연결 필요',
        message: err.message || '서버에 AI API 키가 설정되지 않아 답변을 만들 수 없어요.',
        items: [
          '질문은 대화 기록에 저장됐어요. AI 키를 연결한 뒤 "↺ 다시 생성"을 누르면 이어서 답변을 받을 수 있어요.',
          '배포 환경(Render·Railway·Fly.io)의 Environment Variables에 GEMINI_API_KEY 또는 OPENAI_API_KEY를 등록해 주세요.',
          '키를 등록한 뒤 서버를 다시 시작하면 바로 AI 답변이 활성화돼요.',
        ],
      };
    } else if (err.status === 502) {
      uiError = {
        title: 'AI 서버 오류',
        message: err.message || 'AI 서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.',
        items: ['질문은 저장돼 있어요. 잠시 후 "↺ 다시 생성"을 눌러 다시 시도해 보세요.'],
      };
    } else {
      uiError = { title: '요청을 처리하지 못했어요', message: err.message || '잠시 후 다시 시도해 주세요.', items: [] };
    }
    renderMessages();
  }

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    const raw = inputEl.value.trim();
    if (!raw && !pendingUpload) {
      toast('질문을 입력하거나 사진을 첨부해 주세요.', 'error');
      return;
    }
    let content = raw;
    if (selectedTopic && content && !content.startsWith('[')) content = `[${selectedTopic}] ${content}`;

    sending = true;
    uiError = null;
    sendBtn.disabled = true;
    typing = true;

    // 낙관적 표시 (서버 응답 전에 내 질문을 먼저 보여 준다)
    const tempId = -Date.now();
    const uploadForThis = pendingUpload;
    messages.push({
      id: tempId, role: 'user', content: content || (uploadForThis ? '(사진 첨부)' : ''),
      imageUrl: uploadForThis ? uploadForThis.url : null, createdAt: new Date().toISOString(),
    });
    inputEl.value = '';
    autoGrow();
    pendingUpload = null;
    renderPreview();
    renderMessages();

    try {
      const convId = await ensureConversation();
      const payload = { content };
      if (uploadForThis) payload.upload_id = uploadForThis.id;
      const res = await api.post(`/api/chat/conversations/${convId}/messages`, payload);
      // temp 메시지를 실제 저장된 메시지로 교체
      const idx = messages.findIndex((m) => m.id === tempId);
      if (idx >= 0) messages[idx] = res.userMessage;
      messages.push(res.assistantMessage);
      typing = false;
      titleEl.textContent = res.conversation.title;
      renderMessages();
      refreshConversations();
      ctx.speak(res.assistantMessage.content);
    } catch (err) {
      typing = false;
      const data = err.data || {};
      const idx = messages.findIndex((m) => m.id === tempId);
      if (data.userMessage && idx >= 0) messages[idx] = data.userMessage;
      if (err.status === 503 || err.status === 502) {
        showError(err);
      } else {
        if (idx >= 0 && !data.userMessage) messages.splice(idx, 1); // 저장되지 않은 질문은 되돌린다
        showError(err);
      }
      if (currentId) {
        try {
          await refreshConversations();
          const cur = conversations.find((c) => c.id === currentId);
          if (cur) titleEl.textContent = cur.title;
        } catch (_e) { /* ignore */ }
      }
    } finally {
      sending = false;
      sendBtn.disabled = false;
      inputEl.focus();
    }
  });

  // ---- 초기 로드 ----
  renderMessages();
  await refreshConversations();
  if (currentId) {
    await openConversation(currentId);
  }

  // 다른 탭(작물 도감 등)에서 "AI에게 질문하기"로 넘어온 질문 채우기
  function applyPendingQuestion() {
    const q = ctx.pendingChatQuestion;
    if (q) {
      ctx.pendingChatQuestion = '';
      inputEl.value = q;
      autoGrow();
      inputEl.focus();
    }
  }
  function onPrefill() { applyPendingQuestion(); }
  window.addEventListener('chat:prefill', onPrefill);
  applyPendingQuestion();

  // 정리 함수 (라우트 변경 시 호출)
  return () => {
    destroyed = true;
    window.removeEventListener('chat:prefill', onPrefill);
    stt.abort();
  };
}
