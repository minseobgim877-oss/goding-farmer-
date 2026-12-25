/* app.js — 《고딩 농부》 프론트엔드 진입점 (로그인 화면 · 라우터 · 음성 독 · 공통 컨텍스트) */
import { api, setCsrfToken, ApiError } from './api.js';
import { escapeHtml, toast, modalConfirm, modalInfo } from './ui.js';
import { VoiceController, ttsSupported } from './voice.js';
import { createFarmer as createFarmer3D } from './farmer3d.js';
import { renderHome } from './views/home.js';
import {
  renderCrops, renderCropDetail, renderSmartfarm, renderSmartfarmDetail, renderMachinery, renderMachineryDetail,
} from './views/content.js';
import { renderChat } from './views/chat.js';
import { renderPhoto } from './views/photo.js';
import { renderTools } from './views/tools.js';
import { renderMypage } from './views/mypage.js';

const boot = JSON.parse(document.getElementById('bootstrap').textContent || '{}');
setCsrfToken(boot.csrfToken || '');

const loginView = document.getElementById('login-view');
const appView = document.getElementById('app-view');
const viewRoot = document.getElementById('view-root');
const navEl = document.getElementById('main-nav');
const navToggle = document.getElementById('nav-toggle');
const voiceDock = document.getElementById('voice-dock');
const voiceCaption = document.getElementById('voice-caption');
const voicePlayBtn = document.getElementById('voice-play');
const voiceReplayBtn = document.getElementById('voice-replay');
const voiceMuteBtn = document.getElementById('voice-mute');
const voiceVolume = document.getElementById('voice-volume');
const voiceRate = document.getElementById('voice-rate');
const voiceRateLabel = document.getElementById('voice-rate-label');
const voiceClose = document.getElementById('voice-close');
const aiChip = document.getElementById('ai-status-chip');

/* ==========================================================================
   로그인 화면
   ========================================================================== */
function showLoginView() {
  loginView.classList.remove('hidden');
  appView.classList.add('hidden');
  document.title = '로그인 · 고딩 농부';

  const msgEl = document.getElementById('auth-message');
  if (boot.authMessage) {
    msgEl.textContent = boot.authMessage;
    msgEl.classList.remove('hidden');
  }

  const stage = document.getElementById('login-farmer');
  let farmer = null;
  createFarmer3D(stage).then((f) => {
    farmer = f;
    if (!f) return;
    f.play('greet', { duration: 3.4 });
    // 로그인 버튼을 누르면 손을 흔들며 OAuth 페이지로 이동한다.
    const googleBtn = document.getElementById('btn-google');
    const naverBtn = document.getElementById('btn-naver');
    [googleBtn, naverBtn].forEach((btn) => {
      btn.addEventListener('click', () => {
        try { f.play('wave', { duration: 3 }); } catch (_e) { /* ignore */ }
      });
    });
    // 9초마다 인사 동작을 살짝 넣어 캐릭터가 살아 있게 보이도록
    setInterval(() => {
      if (document.hidden) return;
      if (f.currentAction === 'idle') f.play('wave', { duration: 2.4 });
    }, 9000);
  });

  // OAuth 설정 상태 안내 (버튼은 항상 2개만 유지)
  const oauth = (boot.config && boot.config.oauth) || {};
  if (!oauth.google?.configured || !oauth.naver?.configured) {
    const missing = [];
    if (!oauth.google?.configured) missing.push('Google');
    if (!oauth.naver?.configured) missing.push('네이버');
    const hint = document.createElement('p');
    hint.className = 'login-foot';
    hint.style.marginTop = '10px';
    hint.textContent = `※ ${missing.join('·')} 로그인은 서버에 Client ID/Secret을 설정하면 바로 사용할 수 있어요. 자세한 방법은 GODING_FARMER_SETUP_GUIDE.md를 확인하세요.`;
    loginView.querySelector('.login-card').appendChild(hint);
  }
}

/* ==========================================================================
   로그인 후 앱
   ========================================================================== */
function startApp() {
  loginView.classList.add('hidden');
  appView.classList.remove('hidden');

  const cfg = boot.config || {};
  const aiConfigured = !!(cfg.ai && cfg.ai.configured);
  if (aiChip) {
    aiChip.textContent = aiConfigured ? `🤖 AI 연결됨 · ${cfg.ai.providerLabel || ''}` : '⚠️ AI 키 연결 필요';
    aiChip.classList.toggle('warn', !aiConfigured);
    aiChip.title = aiConfigured
      ? 'AI가 연결되어 실제 답변을 만들어요.'
      : '서버에 GEMINI_API_KEY 또는 OPENAI_API_KEY를 설정하면 AI 채팅·사진 분석이 활성화돼요.';
  }

  let farmerRegistry = [];
  let activeFarmer = null;
  let routeToken = 0;
  let currentCleanup = null;

  /* ---------------- 음성 컨트롤러 ---------------- */
  const voice = new VoiceController({
    onStart: () => {
      voiceDock.classList.remove('hidden');
    },
    onChunk: (text) => {
      voiceCaption.textContent = text;
      if (activeFarmer) activeFarmer.pulseMouth(0.75);
    },
    onBoundary: () => {
      if (activeFarmer) activeFarmer.pulseMouth(0.95);
    },
    onState: (state) => {
      voicePlayBtn.textContent = state === 'speaking' ? '⏸ 일시정지' : '▶ 재생';
      if (activeFarmer) activeFarmer.setSpeaking(state === 'speaking');
    },
    onEnd: () => {
      voicePlayBtn.textContent = '▶ 재생';
      if (activeFarmer) activeFarmer.setSpeaking(false);
    },
    onError: (msg) => {
      if (msg) toast(msg, 'error');
    },
  });
  voiceVolume.addEventListener('input', () => voice.setVolume(voiceVolume.value));
  voiceRate.addEventListener('input', () => {
    voice.setRate(voiceRate.value);
    voiceRateLabel.textContent = `${Number(voiceRate.value).toFixed(1)}×`;
  });
  voiceMuteBtn.addEventListener('click', () => {
    const muted = !voice.muted;
    voice.setMuted(muted);
    voiceMuteBtn.textContent = muted ? '🔇' : '🔊';
    voiceMuteBtn.setAttribute('aria-label', muted ? '음소거 해제' : '음소거');
  });
  voicePlayBtn.addEventListener('click', () => voice.toggle());
  voiceReplayBtn.addEventListener('click', () => voice.replay());
  voiceClose.addEventListener('click', () => {
    voice.stop();
    voiceDock.classList.add('hidden');
    voiceCaption.textContent = '';
  });

  /* ---------------- 공통 컨텍스트 ---------------- */
  const ctx = {
    user: boot.user,
    config: cfg,
    disclaimer: boot.disclaimer || '',
    pendingChatQuestion: '',
    get activeFarmer() { return activeFarmer; },
    setActiveFarmer(f) { activeFarmer = f; },
    createFarmer(container) {
      return new Promise((resolve) => {
        createFarmer3D(container).then((f) => {
          farmerRegistry.push(f);
          resolve(f);
        }).catch((err) => {
          console.warn('캐릭터를 만들지 못했어요.', err);
          resolve(null);
        });
      });
    },
    speak(text) {
      if (!text) return;
      voiceDock.classList.remove('hidden');
      voiceCaption.textContent = '';
      if (!ttsSupported) {
        toast('이 브라우저·기기에서는 음성 재생(TTS)을 지원하지 않아요. 텍스트 답변은 그대로 볼 수 있어요.', 'error');
        return;
      }
      voice.speak(text);
    },
    openChatWith(question) {
      ctx.pendingChatQuestion = question || '';
      if (location.hash.startsWith('#/chat')) {
        window.dispatchEvent(new CustomEvent('chat:prefill'));
      } else {
        location.hash = '#/chat';
      }
    },
    toast,
    modalConfirm,
    modalInfo,
  };

  /* ---------------- 라우터 ---------------- */
  const routes = [
    { name: 'home', re: /^\/home\/?$/, render: () => renderHome(viewRoot, ctx) },
    { name: 'chat', re: /^\/chat(?:\/(\d+))?\/?$/, render: (m) => renderChat(viewRoot, ctx, m[1] || null) },
    {
      name: 'crops', re: /^\/crops(?:\/([\w-]+))?\/?$/,
      render: (m) => (m[1] ? renderCropDetail(viewRoot, ctx, m[1]) : renderCrops(viewRoot, ctx)),
    },
    {
      name: 'smartfarm', re: /^\/smartfarm(?:\/([\w-]+))?\/?$/,
      render: (m) => (m[1] ? renderSmartfarmDetail(viewRoot, ctx, m[1]) : renderSmartfarm(viewRoot, ctx)),
    },
    {
      name: 'machinery', re: /^\/machinery(?:\/([\w-]+))?\/?$/,
      render: (m) => (m[1] ? renderMachineryDetail(viewRoot, ctx, m[1]) : renderMachinery(viewRoot, ctx)),
    },
    { name: 'photo', re: /^\/photo\/?$/, render: () => renderPhoto(viewRoot, ctx) },
    { name: 'tools', re: /^\/tools(?:\/([\w-]+))?\/?$/, render: (m) => renderTools(viewRoot, ctx, m[1] || null) },
    { name: 'mypage', re: /^\/mypage\/?$/, render: () => renderMypage(viewRoot, ctx) },
  ];

  const TITLES = {
    home: '홈', chat: 'AI 채팅', crops: '작물 도감', smartfarm: '스마트팜', machinery: '농기계 정보',
    photo: '사진 분석', tools: '농업 도구', mypage: '마이페이지',
  };

  function cleanupView() {
    if (typeof currentCleanup === 'function') {
      try { currentCleanup(); } catch (_e) { /* ignore */ }
    }
    currentCleanup = null;
    farmerRegistry.forEach((f) => { try { f.dispose(); } catch (_e) { /* ignore */ } });
    farmerRegistry = [];
    activeFarmer = null;
    try { voice.stop(); } catch (_e) { /* ignore */ }
    voiceCaption.textContent = '';
  }

  function parsePath() {
    let raw = (location.hash || '').replace(/^#/, '');
    if (!raw || raw === '/') raw = '/home';
    if (!raw.startsWith('/')) raw = '/' + raw;
    return raw;
  }

  function setActiveNav(name) {
    navEl.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
  }

  async function handleRoute() {
    const token = ++routeToken;
    const path = parsePath();
    let matched = routes.find((r) => r.re.test(path));
    if (!matched) {
      history.replaceState(null, '', '#/home');
      matched = routes[0];
      return handleRoute();
    }
    const groups = path.match(matched.re);
    cleanupView();
    setActiveNav(matched.name);
    document.title = `${TITLES[matched.name] || '고딩 농부'} · 고딩 농부`;
    navEl.classList.remove('open');
    navToggle.setAttribute('aria-expanded', 'false');
    window.scrollTo({ top: 0, behavior: 'auto' });
    viewRoot.innerHTML = '<div class="empty">불러오는 중…</div>';
    try {
      const cleanup = await matched.render(groups || []);
      if (token !== routeToken) {
        if (typeof cleanup === 'function') { try { cleanup(); } catch (_e) { /* ignore */ } }
        return;
      }
      currentCleanup = typeof cleanup === 'function' ? cleanup : null;
    } catch (err) {
      if (token !== routeToken) return;
      if (err instanceof ApiError && err.status === 401) return; // auth:expired 이벤트가 처리
      console.error(err);
      viewRoot.innerHTML = `
        <div class="card" style="padding:24px;text-align:center">
          <div style="font-size:2rem">😥</div>
          <h2 style="margin:6px 0;color:#1f5f3a">화면을 불러오지 못했어요</h2>
          <p class="muted">${escapeHtml(err.message || '잠시 후 다시 시도해 주세요.')}</p>
          <button type="button" class="btn small" id="route-retry">다시 시도</button>
        </div>`;
      const retry = viewRoot.querySelector('#route-retry');
      if (retry) retry.addEventListener('click', () => handleRoute());
    }
  }

  window.addEventListener('hashchange', handleRoute);

  navToggle.addEventListener('click', () => {
    const open = navEl.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.textContent = open ? '✕' : '☰';
  });
  navEl.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => {
      navEl.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
      navToggle.textContent = '☰';
    });
  });

  window.addEventListener('auth:expired', () => {
    toast('로그인 세션이 만료됐어요. 다시 로그인해 주세요.', 'error');
    setTimeout(() => { location.hash = ''; location.reload(); }, 900);
  });

  // 시작
  handleRoute();
}

if (boot.user) startApp();
else showLoginView();
