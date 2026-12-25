/* views/home.js — 로그인 후 홈 화면 */
import { escapeHtml } from '../ui.js';
import { FARMER_ACTIONS, ACTION_LABELS } from '../farmer3d.js';

const FEATURES = [
  { icon: '🤖', title: 'AI 농업 상담', desc: '13개 분야 농업 질문에 AI가 친절하게 답해요.', route: '#/chat', go: 'AI 채팅 시작하기 →' },
  { icon: '🏠', title: '스마트팜 정보', desc: '온도·습도·양액·관수·자동화까지 11개 영역을 알아봐요.', route: '#/smartfarm', go: '스마트팜 보기 →' },
  { icon: '🌾', title: '작물 재배 정보', desc: '벼·옥수수·고추·사과 등 13종 작물 도감.', route: '#/crops', go: '작물 도감 보기 →' },
  { icon: '🚜', title: '농기계 정보', desc: '트랙터·콤바인·농업용 드론 등 10종 농기계.', route: '#/machinery', go: '농기계 보기 →' },
  { icon: '📷', title: '작물 사진 분석', desc: '작물 사진을 올리면 AI가 관찰 내용을 정리해 줘요.', route: '#/photo', go: '사진 분석하기 →' },
  { icon: '🧮', title: '농업 계산기', desc: '면적·평수·파종량·재식거리·수확량 등 8가지 도구.', route: '#/tools', go: '농업 도구 열기 →' },
];

export function renderHome(root, ctx) {
  const user = ctx.user || {};
  const ai = ctx.config.ai || {};
  const aiNote = ai.configured
    ? `<div class="notice green">🤖 AI 연결됨 · ${escapeHtml(ai.providerLabel || '')} (${escapeHtml(ai.model || '')})</div>`
    : `<div class="notice">⚠️ AI API 키 연결 필요 — 지금은 작물 도감·농기계·계산기·스마트팜 정보는 사용할 수 있고, AI 채팅과 사진 분석은 서버에 <b>GEMINI_API_KEY</b> 또는 <b>OPENAI_API_KEY</b>를 설정하면 바로 사용할 수 있어요.</div>`;

  root.innerHTML = `
    <section class="home-hero">
      <div class="home-hero-text">
        <div class="home-greeting" id="home-greeting">안녕! 오늘은 어떤 농업 정보가 궁금해?<br>내가 쉽고 재미있게 알려줄게!</div>
        <p class="home-welcome-name">${escapeHtml(user.name || '농부 친구')}님, 반가워요! 🌱</p>
        <div class="action-row" id="action-row" aria-label="캐릭터 동작 체험">
          ${FARMER_ACTIONS.map((a) => `<button type="button" class="chip topic" data-action="${a}">${escapeHtml(ACTION_LABELS[a])}</button>`).join('')}
        </div>
        <div class="home-stats">
          <span class="chip lime">🌾 작물 13종</span>
          <span class="chip lime">🏠 스마트팜 11개 영역</span>
          <span class="chip lime">🚜 농기계 10종</span>
          <span class="chip lime">📖 농업 용어 40개</span>
        </div>
        <div style="margin-top:14px">${aiNote}</div>
      </div>
      <div class="home-hero-farmer">
        <div id="home-farmer" class="farmer-stage" role="img" aria-label="고딩 농부 3D 캐릭터"></div>
      </div>
    </section>

    <section aria-label="주요 기능">
      <h2 class="section-title">무엇을 도와줄까요?</h2>
      <div class="feature-grid">
        ${FEATURES.map((f) => `
          <button type="button" class="feature-card" data-route="${f.route}">
            <span class="fc-icon" aria-hidden="true">${f.icon}</span>
            <h3>${escapeHtml(f.title)}</h3>
            <p>${escapeHtml(f.desc)}</p>
            <span class="fc-go">${escapeHtml(f.go)}</span>
          </button>`).join('')}
      </div>
    </section>

    <section style="margin-top:20px">
      <div class="notice blue">🧑‍🌾 ${escapeHtml(ctx.disclaimer)}</div>
    </section>
  `;

  root.querySelectorAll('[data-route]').forEach((el) => {
    el.addEventListener('click', () => { location.hash = el.dataset.route; });
  });

  // 캐릭터 생성 (WebGL → 실패/미지원 시 2D 자동 폴백)
  const stage = root.querySelector('#home-farmer');
  ctx.createFarmer(stage).then((farmer) => {
    if (!farmer) return;
    ctx.setActiveFarmer(farmer);
    farmer.play('greet', { duration: 3.2 });

    root.querySelectorAll('#action-row [data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        root.querySelectorAll('#action-row .chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (action === 'explain') {
          farmer.play('explain', { duration: 3.5 });
        } else if (action === 'think') {
          farmer.play('think', { duration: 3.0 });
        } else if (action === 'idle') {
          farmer.play('idle');
        } else {
          farmer.play(action);
        }
      });
    });
  });
}
