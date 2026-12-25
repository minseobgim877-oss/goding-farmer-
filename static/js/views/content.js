/* views/content.js — 작물 도감 / 스마트팜 / 농기계 정보 */
import { api } from '../api.js';
import { escapeHtml, toast } from '../ui.js';

async function loadFavMap() {
  try {
    const data = await api.get('/api/favorites');
    const map = new Map();
    for (const f of data.items) map.set(`${f.itemType}:${f.itemId}`, f);
    return map;
  } catch (_e) {
    return new Map();
  }
}

function bindFavoriteButtons(root, ctx) {
  root.querySelectorAll('[data-fav-type]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const type = btn.dataset.favType;
      const id = btn.dataset.favId;
      const title = btn.dataset.favTitle || '';
      btn.disabled = true;
      try {
        if (btn.dataset.favAction === 'remove') {
          await api.del(`/api/favorites/${btn.dataset.favRowId}`);
          btn.dataset.favAction = 'add';
          btn.classList.remove('active');
          btn.innerHTML = '☆ 즐겨찾기 추가';
          delete btn.dataset.favRowId;
          toast('즐겨찾기에서 뺐어요.');
        } else {
          const res = await api.post('/api/favorites', { itemType: type, itemId: id, title });
          btn.dataset.favAction = 'remove';
          btn.dataset.favRowId = res.favorite.id;
          btn.classList.add('active');
          btn.innerHTML = '★ 즐겨찾기됨';
          toast('즐겨찾기에 추가했어요.');
        }
      } catch (err) {
        toast(err.message || '즐겨찾기 처리에 실패했어요.', 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function applyFavState(root, favMap, type, id) {
  const btn = root.querySelector(`[data-fav-type="${type}"][data-fav-id="${id}"]`);
  if (!btn) return;
  const fav = favMap.get(`${type}:${id}`);
  if (fav) {
    btn.dataset.favAction = 'remove';
    btn.dataset.favRowId = fav.id;
    btn.classList.add('active');
    btn.innerHTML = '★ 즐겨찾기됨';
  } else {
    btn.dataset.favAction = 'add';
    btn.innerHTML = '☆ 즐겨찾기 추가';
  }
}

function askButtonHtml(ctx) {
  return `<button type="button" class="btn small ghost" data-ask-ai>🤖 AI에게 질문하기</button>`;
}

async function bindAsk(root, ctx, question) {
  root.querySelectorAll('[data-ask-ai]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.askText || question || '';
      ctx.openChatWith(q);
    });
  });
}

/* ------------------------------ 작물 도감 ------------------------------ */
export async function renderCrops(root, ctx) {
  const data = await api.get('/api/content/crops');
  const favMap = await loadFavMap();
  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>🌾 작물 도감</h2>
        <p>국내에서 많이 재배하는 작물 ${data.count}종의 재배 환경·생육 단계·물과 양분 관리·병충해·수확과 저장을 정리했어요.</p>
      </div>
    </div>
    <div class="card-grid">
      ${data.items.map((c) => `
        <button type="button" class="item-card" data-crop="${c.id}">
          <span class="ic-emoji" aria-hidden="true">${c.emoji}</span>
          <span class="ic-name">${escapeHtml(c.name)}</span>
          <span class="ic-sub">${escapeHtml(c.category)} · ${escapeHtml(c.season)}</span>
          <span class="ic-sum">${escapeHtml(c.summary)}</span>
          <span class="ic-fav">${favMap.has(`crop:${c.id}`) ? '★ 즐겨찾기' : ''}</span>
        </button>`).join('')}
    </div>
    <div class="notice" style="margin-top:18px">📌 ${escapeHtml(data.disclaimer)}</div>
  `;
  root.querySelectorAll('[data-crop]').forEach((el) => {
    el.addEventListener('click', () => { location.hash = `#/crops/${el.dataset.crop}`; });
  });
}

export async function renderCropDetail(root, ctx, cropId) {
  let data;
  try {
    data = await api.get(`/api/content/crops/${encodeURIComponent(cropId)}`);
  } catch (_err) {
    root.innerHTML = `<div class="card" style="padding:20px"><p>작물을 찾을 수 없어요.</p><a class="btn small" href="#/crops">← 작물 도감으로</a></div>`;
    return;
  }
  const c = data.item;
  const favMap = await loadFavMap();
  root.innerHTML = `
    <a class="btn small ghost back-btn" href="#/crops">← 작물 도감으로</a>
    <article class="detail-panel">
      <div class="detail-head">
        <span class="dh-emoji" aria-hidden="true">${c.emoji}</span>
        <div>
          <h2>${escapeHtml(c.name)}</h2>
          <p class="dh-sub">${escapeHtml(c.category)} · ${escapeHtml(c.season)}</p>
        </div>
        <div class="detail-actions">
          <button type="button" class="btn small ghost" data-fav-type="crop" data-fav-id="${c.id}" data-fav-title="${escapeHtml(c.name)}">☆ 즐겨찾기 추가</button>
          ${askButtonHtml(ctx)}
        </div>
      </div>

      <div class="detail-section"><h3>📖 작물 소개</h3><p>${escapeHtml(c.overview)}</p></div>

      <div class="detail-section">
        <h3>🌤️ 재배 환경</h3>
        <div class="kv-grid">
          <div class="kv"><b>기후</b><span>${escapeHtml(c.environment.climate)}</span></div>
          <div class="kv"><b>토양</b><span>${escapeHtml(c.environment.soil)}</span></div>
          <div class="kv"><b>재배 장소</b><span>${escapeHtml(c.environment.site)}</span></div>
        </div>
      </div>

      <div class="detail-section">
        <h3>🌱 생육 단계</h3>
        <div class="stage-list">
          ${c.growth_stages.map((s) => `
            <div class="stage-item">
              <div><b>${escapeHtml(s.stage)}</b><div class="st-period">${escapeHtml(s.period)}</div></div>
              <p>${escapeHtml(s.desc)}</p>
            </div>`).join('')}
        </div>
      </div>

      <div class="detail-section"><h3>💧 물 관리</h3><p>${escapeHtml(c.water)}</p></div>
      <div class="detail-section"><h3>🧪 양분 관리</h3><p>${escapeHtml(c.nutrients)}</p></div>

      <div class="detail-section">
        <h3>🐛 병충해 정보</h3>
        <div class="pest-list">
          ${c.pests.map((p) => `
            <div class="pest-item">
              <b>${escapeHtml(p.name)}</b>
              <p><strong>증상:</strong> ${escapeHtml(p.symptom)}</p>
              <p><strong>관리:</strong> ${escapeHtml(p.care)}</p>
            </div>`).join('')}
        </div>
      </div>

      <div class="detail-section"><h3>🧺 수확 및 저장</h3><p><strong>수확:</strong> ${escapeHtml(c.harvest)}</p><p style="margin-top:4px"><strong>저장:</strong> ${escapeHtml(c.storage)}</p></div>

      <div class="detail-section">
        <h3>💡 재배 팁</h3>
        <div class="tip-list">${c.tips.map((t) => `<div class="tip-item">✔ ${escapeHtml(t)}</div>`).join('')}</div>
      </div>

      <div class="detail-section">
        <h3>🤖 AI에게 질문하기</h3>
        <div class="ask-chips">
          ${c.askExamples.map((q) => `<button type="button" class="chip topic" data-ask-ai data-ask-text="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}
        </div>
      </div>
    </article>
    <div class="notice">📌 ${escapeHtml(data.disclaimer)}</div>
  `;
  applyFavState(root, favMap, 'crop', c.id);
  bindFavoriteButtons(root, ctx);
  await bindAsk(root, ctx, `${c.name} 재배에 대해 알려줘`);
}

/* ------------------------------ 스마트팜 ------------------------------ */
export async function renderSmartfarm(root, ctx) {
  const data = await api.get('/api/content/smartfarm');
  const favMap = await loadFavMap();
  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>🏠 스마트팜 정보</h2>
        <p>스마트팜의 ${data.count}개 영역을 알아봐요. 실제 센서를 연결하지 않았기 때문에 실시간 측정값은 표시하지 않아요.</p>
      </div>
    </div>
    <div class="notice" style="margin-bottom:14px">📡 ${escapeHtml(data.notice)}</div>
    <div class="card-grid">
      ${data.items.map((t) => `
        <button type="button" class="topic-card" data-topic="${t.id}">
          <span class="tc-icon" aria-hidden="true">${t.icon}</span>
          <span style="min-width:0">
            <h3>${escapeHtml(t.title)}${favMap.has(`smartfarm:${t.id}`) ? ' <span style="color:#e0a800">★</span>' : ''}</h3>
            <p>${escapeHtml(t.summary)}</p>
          </span>
        </button>`).join('')}
    </div>
  `;
  root.querySelectorAll('[data-topic]').forEach((el) => {
    el.addEventListener('click', () => { location.hash = `#/smartfarm/${el.dataset.topic}`; });
  });
}

export async function renderSmartfarmDetail(root, ctx, topicId) {
  let data;
  try {
    data = await api.get(`/api/content/smartfarm/${encodeURIComponent(topicId)}`);
  } catch (_err) {
    root.innerHTML = `<div class="card" style="padding:20px"><p>주제를 찾을 수 없어요.</p><a class="btn small" href="#/smartfarm">← 스마트팜으로</a></div>`;
    return;
  }
  const t = data.item;
  const favMap = await loadFavMap();
  root.innerHTML = `
    <a class="btn small ghost back-btn" href="#/smartfarm">← 스마트팜으로</a>
    <article class="detail-panel">
      <div class="detail-head">
        <span class="dh-emoji" aria-hidden="true">${t.icon}</span>
        <div>
          <h2>${escapeHtml(t.title)}</h2>
          <p class="dh-sub">${escapeHtml(t.summary)}</p>
        </div>
        <div class="detail-actions">
          <button type="button" class="btn small ghost" data-fav-type="smartfarm" data-fav-id="${t.id}" data-fav-title="${escapeHtml(t.title)}">☆ 즐겨찾기 추가</button>
          ${askButtonHtml(ctx)}
        </div>
      </div>

      <div class="detail-section"><p>${escapeHtml(t.body)}</p></div>

      <div class="detail-section">
        <h3>✅ 핵심 포인트</h3>
        <ul class="bullet-list">${t.keyPoints.map((k) => `<li>${escapeHtml(k)}</li>`).join('')}</ul>
      </div>

      <div class="detail-section">
        <h3>📏 일반 참고 기준</h3>
        <div class="notice green">이 값은 <b>실시간 센서 측정값이 아닌</b> 일반 참고 범위예요. ${escapeHtml(t.reference)}</div>
      </div>

      <div class="detail-section">
        <h3>⚠️ 주의할 점</h3>
        <div class="notice">${escapeHtml(t.caution)}</div>
      </div>
    </article>
    <div class="notice">📌 ${escapeHtml(data.disclaimer)}</div>
  `;
  applyFavState(root, favMap, 'smartfarm', t.id);
  bindFavoriteButtons(root, ctx);
  await bindAsk(root, ctx, `${t.title}에 대해 알려줘`);
}

/* ------------------------------ 농기계 ------------------------------ */
export async function renderMachinery(root, ctx) {
  const data = await api.get('/api/content/machinery');
  const favMap = await loadFavMap();
  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>🚜 농기계 정보</h2>
        <p>${data.count}종 농기계의 소개·용도·작동 원리·관리 방법·안전 주의사항을 확인해요.</p>
      </div>
    </div>
    <div class="card-grid">
      ${data.items.map((m) => `
        <button type="button" class="topic-card" data-machine="${m.id}">
          <span class="tc-icon" aria-hidden="true">${m.icon}</span>
          <span style="min-width:0">
            <h3>${escapeHtml(m.name)}${favMap.has(`machinery:${m.id}`) ? ' <span style="color:#e0a800">★</span>' : ''}</h3>
            <p>${escapeHtml(m.summary)}</p>
          </span>
        </button>`).join('')}
    </div>
    <div class="notice" style="margin-top:18px">📌 농기계는 반드시 사용 설명서와 안전 수칙을 지키고, 자격·신고 등 관련 규정은 지역 농업기술센터나 공식 기관 안내를 확인해 주세요.</div>
  `;
  root.querySelectorAll('[data-machine]').forEach((el) => {
    el.addEventListener('click', () => { location.hash = `#/machinery/${el.dataset.machine}`; });
  });
}

export async function renderMachineryDetail(root, ctx, machineId) {
  let data;
  try {
    data = await api.get(`/api/content/machinery/${encodeURIComponent(machineId)}`);
  } catch (_err) {
    root.innerHTML = `<div class="card" style="padding:20px"><p>농기계를 찾을 수 없어요.</p><a class="btn small" href="#/machinery">← 농기계 정보로</a></div>`;
    return;
  }
  const m = data.item;
  const favMap = await loadFavMap();
  root.innerHTML = `
    <a class="btn small ghost back-btn" href="#/machinery">← 농기계 정보로</a>
    <article class="detail-panel">
      <div class="detail-head">
        <span class="dh-emoji" aria-hidden="true">${m.icon}</span>
        <div>
          <h2>${escapeHtml(m.name)}</h2>
          <p class="dh-sub">${escapeHtml(m.summary)}</p>
        </div>
        <div class="detail-actions">
          <button type="button" class="btn small ghost" data-fav-type="machinery" data-fav-id="${m.id}" data-fav-title="${escapeHtml(m.name)}">☆ 즐겨찾기 추가</button>
          ${askButtonHtml(ctx)}
        </div>
      </div>

      <div class="detail-section"><h3>📖 소개</h3><p>${escapeHtml(m.summary)}</p></div>
      <div class="detail-section"><h3>🎯 용도</h3><p>${escapeHtml(m.purpose)}</p></div>
      <div class="detail-section"><h3>⚙️ 기본 작동 원리</h3><p>${escapeHtml(m.principle)}</p></div>

      <div class="detail-section">
        <h3>🧰 관리 방법</h3>
        <ul class="bullet-list">${m.maintenance.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>

      <div class="detail-section">
        <h3>⚠️ 안전 주의사항</h3>
        <div class="tip-list">${m.safety.map((x) => `<div class="tip-item">⚠ ${escapeHtml(x)}</div>`).join('')}</div>
      </div>

      <div class="detail-section">
        <h3>📌 참고</h3>
        <div class="notice">${escapeHtml(m.note)}</div>
      </div>
    </article>
    <div class="notice">📌 ${escapeHtml(data.disclaimer)}</div>
  `;
  applyFavState(root, favMap, 'machinery', m.id);
  bindFavoriteButtons(root, ctx);
  await bindAsk(root, ctx, `${m.name} 사용법과 안전 주의사항에 대해 알려줘`);
}
