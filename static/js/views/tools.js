/* views/tools.js — 농업 도구 8종 (면적, 평↔㎡, 파종량, 재식거리, 예상 수확량, 단위 변환, 영농 일정표, 용어 사전) */
import { api } from '../api.js';
import { escapeHtml, toast, modalConfirm, formatDateOnly, formatNumber, debounce } from '../ui.js';

const TOOL_TABS = [
  { id: 'area', icon: '📐', label: '면적 계산기' },
  { id: 'pyeong', icon: '↔️', label: '평↔㎡ 변환' },
  { id: 'seeding', icon: '🌱', label: '파종량 계산기' },
  { id: 'spacing', icon: '📏', label: '재식거리 계산기' },
  { id: 'yield', icon: '🧺', label: '예상 수확량' },
  { id: 'unit', icon: '🔁', label: '단위 변환기' },
  { id: 'schedule', icon: '🗓️', label: '영농 일정표' },
  { id: 'glossary', icon: '📖', label: '용어 사전' },
];

const UNIT_OPTIONS = {
  area: [['m2', '제곱미터(㎡)'], ['pyeong', '평'], ['a', '아르(a)'], ['ha', '헥타르(ha)'], ['mjigi', '마지기(200평 기준)']],
  weight: [['g', '그램(g)'], ['kg', '킬로그램(kg)'], ['t', '톤(t)'], ['geun', '근(600g)'], ['don', '돈(3.75g)']],
  volume: [['ml', '밀리리터(mL)'], ['l', '리터(L)'], ['doe', '되(1.8L)'], ['mal', '말(18L)'], ['m3', '세제곱미터(m³)']],
};

export async function renderTools(root, ctx, tabParam) {
  let active = TOOL_TABS.some((t) => t.id === tabParam) ? tabParam : 'area';

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>🧮 농업 도구</h2>
        <p>모든 계산은 입력한 값을 서버에서 실제로 계산해요. 결과는 참고용이며 실제 농사에는 지역·품종 기준을 함께 확인해 주세요.</p>
      </div>
    </div>
    <div class="tool-tabs" id="tool-tabs" role="tablist">
      ${TOOL_TABS.map((t) => `<button type="button" role="tab" data-tool="${t.id}" class="${t.id === active ? 'active' : ''}">${t.icon} ${escapeHtml(t.label)}</button>`).join('')}
    </div>
    <section class="card tool-panel" id="tool-panel" role="tabpanel"></section>
  `;

  const tabsEl = root.querySelector('#tool-tabs');
  const panel = root.querySelector('#tool-panel');

  tabsEl.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      active = btn.dataset.tool;
      tabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      history.replaceState(null, '', `#/tools/${active}`);
      renderActive();
    });
  });

  // ---------------- 공용: 계산 결과 표시 ----------------
  function resultHtml(res) {
    const r = res.result;
    return `
      <div class="result-values">
        ${r.values.map((v) => `
          <div class="result-value">
            <span class="rv-label">${escapeHtml(v.label)}</span>
            <span class="rv-num">${escapeHtml(typeof v.value === 'number' ? formatNumber(v.value, 6) : v.value)}</span><span class="rv-unit">${escapeHtml(v.unit || '')}</span>
          </div>`).join('')}
      </div>
      ${r.formula ? `<div class="result-formula">계산식: ${escapeHtml(r.formula)}</div>` : ''}
      ${r.notes && r.notes.length ? `<ul class="result-notes">${r.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
    `;
  }

  function bindCalcForm(kind, buildPayload) {
    const form = panel.querySelector('#calc-form');
    const resultEl = panel.querySelector('#calc-result');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = { kind, ...buildPayload() };
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const res = await api.post('/api/tools/calc', payload);
        resultEl.classList.remove('hidden', 'error');
        resultEl.innerHTML = resultHtml(res);
      } catch (err) {
        resultEl.classList.remove('hidden');
        resultEl.classList.add('error');
        resultEl.innerHTML = `<b>계산할 수 없어요</b><div>${escapeHtml(err.message || '입력값을 확인해 주세요.')}</div>`;
      } finally {
        btn.disabled = false;
      }
    });
  }

  const val = (id) => {
    const el = panel.querySelector(`#${id}`);
    return el ? el.value.trim() : '';
  };

  // ---------------- 1. 면적 계산기 ----------------
  function renderArea() {
    panel.innerHTML = `
      <h3>📐 농지 면적 계산기</h3>
      <p class="tp-desc">직사각형·사다리꼴·원 모양의 땅 면적을 ㎡, 평, a, ha로 한 번에 계산해요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field">
            <label for="shape">땅 모양</label>
            <select id="shape">
              <option value="rectangle">직사각형</option>
              <option value="trapezoid">사다리꼴</option>
              <option value="circle">원</option>
            </select>
          </div>
          <div class="field" data-shape="rectangle"><label for="width">가로 길이 (m)</label><input id="width" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 50"></div>
          <div class="field" data-shape="rectangle"><label for="height">세로 길이 (m)</label><input id="height" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 30"></div>
          <div class="field" data-shape="trapezoid" style="display:none"><label for="top">윗변 (m)</label><input id="top" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 20"></div>
          <div class="field" data-shape="trapezoid" style="display:none"><label for="bottom">아랫변 (m)</label><input id="bottom" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 40"></div>
          <div class="field" data-shape="trapezoid" style="display:none"><label for="trap-height">높이 (m)</label><input id="trap-height" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 30"></div>
          <div class="field" data-shape="circle" style="display:none"><label for="diameter">지름 (m)</label><input id="diameter" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 20"></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">계산하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    const shapeSel = panel.querySelector('#shape');
    shapeSel.addEventListener('change', () => {
      panel.querySelectorAll('[data-shape]').forEach((el) => { el.style.display = el.dataset.shape === shapeSel.value ? '' : 'none'; });
    });
    bindCalcForm('area', () => {
      const shape = val('shape');
      if (shape === 'rectangle') return { shape, width: val('width'), height: val('height') };
      if (shape === 'trapezoid') return { shape, top: val('top'), bottom: val('bottom'), height: val('trap-height') };
      return { shape, diameter: val('diameter') };
    });
  }

  // ---------------- 2. 평 ↔ ㎡ ----------------
  function renderPyeong() {
    panel.innerHTML = `
      <h3>↔️ 평수 · 제곱미터 변환기</h3>
      <p class="tp-desc">1평 = 3.305785㎡ 기준으로 평과 ㎡를 서로 변환해요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field">
            <label for="direction">변환 방향</label>
            <select id="direction">
              <option value="m2_to_pyeong">㎡ → 평</option>
              <option value="pyeong_to_m2">평 → ㎡</option>
            </select>
          </div>
          <div class="field"><label for="value">변환할 값</label><input id="value" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 100"></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">변환하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    bindCalcForm('pyeong', () => ({ direction: val('direction'), value: val('value') }));
  }

  // ---------------- 3. 파종량 ----------------
  function renderSeeding() {
    panel.innerHTML = `
      <h3>🌱 파종량 계산기</h3>
      <p class="tp-desc">면적과 재식 간격(또는 ㎡당 파종량)으로 필요한 씨앗 양을 계산해요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field">
            <label for="seeding-mode">계산 방식</label>
            <select id="seeding-mode">
              <option value="spacing">재식 간격·천립중으로 계산</option>
              <option value="rate">㎡당 파종량으로 계산</option>
            </select>
          </div>
          <div class="field"><label for="area">면적 (㎡)</label><input id="area" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 1000"></div>
        </div>
        <div class="form-grid" data-mode="spacing" style="margin-top:12px">
          <div class="field"><label for="row">줄 간격 (m)</label><input id="row" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 0.6"></div>
          <div class="field"><label for="plant">포기 간격 (m)</label><input id="plant" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 0.25"></div>
          <div class="field"><label for="germ">발아율 (%)</label><input id="germ" type="number" step="any" min="0" max="100" inputmode="decimal" value="85"></div>
          <div class="field"><label for="tgw">천립중 (g / 1,000립)</label><input id="tgw" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 25"><span class="hint">종자 포장지에 표시된 1,000립 무게</span></div>
          <div class="field"><label for="extra">여유분 (%)</label><input id="extra" type="number" step="any" min="0" inputmode="decimal" value="10"><span class="hint">솎아내기·결주 대비</span></div>
        </div>
        <div class="form-grid" data-mode="rate" style="margin-top:12px;display:none">
          <div class="field"><label for="rate">㎡당 파종량 (g/㎡)</label><input id="rate" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 5"></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">계산하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    const modeSel = panel.querySelector('#seeding-mode');
    modeSel.addEventListener('change', () => {
      panel.querySelectorAll('[data-mode]').forEach((el) => { el.style.display = el.dataset.mode === modeSel.value ? '' : 'none'; });
    });
    bindCalcForm('seeding', () => {
      const mode = val('seeding-mode');
      if (mode === 'rate') return { mode, area_m2: val('area'), rate_g_per_m2: val('rate') };
      return {
        mode, area_m2: val('area'), row_spacing_m: val('row'), plant_spacing_m: val('plant'),
        germination_rate: val('germ'), thousand_grain_weight: val('tgw'), extra_rate: val('extra'),
      };
    });
  }

  // ---------------- 4. 재식거리 ----------------
  function renderSpacing() {
    panel.innerHTML = `
      <h3>📏 재식거리 계산기</h3>
      <p class="tp-desc">면적과 줄 간격·포기 간격으로 심을 수 있는 총 주수를 계산해요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field"><label for="area">면적 (㎡)</label><input id="area" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 1000"></div>
          <div class="field"><label for="row">줄 간격 (m)</label><input id="row" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 0.6"></div>
          <div class="field"><label for="plant">포기 간격 (m)</label><input id="plant" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 0.25"></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">계산하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    bindCalcForm('spacing', () => ({ area_m2: val('area'), row_spacing_m: val('row'), plant_spacing_m: val('plant') }));
  }

  // ---------------- 5. 예상 수확량 ----------------
  function renderYield() {
    panel.innerHTML = `
      <h3>🧺 예상 수확량 계산기</h3>
      <p class="tp-desc">면적과 단수(kg/10a), 예상 손실률로 수확량을 계산해요. 가격을 넣으면 예상 조수입도 알려줘요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field"><label for="area">면적 (㎡)</label><input id="area" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 1000"></div>
          <div class="field"><label for="y10a">단수 (kg/10a)</label><input id="y10a" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 500"><span class="hint">10a = 1,000㎡</span></div>
          <div class="field"><label for="loss">예상 손실률 (%)</label><input id="loss" type="number" step="any" min="0" max="100" inputmode="decimal" value="5"></div>
          <div class="field"><label for="price">가격 (원/kg, 선택)</label><input id="price" type="number" step="any" min="0" inputmode="numeric" placeholder="예: 3000"></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">계산하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    bindCalcForm('yield', () => ({
      area_m2: val('area'), yield_per_10a: val('y10a'), loss_rate: val('loss'), price_per_kg: val('price'),
    }));
  }

  // ---------------- 6. 단위 변환 ----------------
  function renderUnit() {
    panel.innerHTML = `
      <h3>🔁 농업 단위 변환기</h3>
      <p class="tp-desc">면적(㎡·평·a·ha·마지기), 무게(g·kg·t·근·돈), 부피(mL·L·되·말·m³)를 변환해요.</p>
      <form id="calc-form">
        <div class="form-grid">
          <div class="field">
            <label for="category">종류</label>
            <select id="category">
              <option value="area">면적</option>
              <option value="weight">무게</option>
              <option value="volume">부피</option>
            </select>
          </div>
          <div class="field"><label for="value">변환할 값</label><input id="value" type="number" step="any" min="0" inputmode="decimal" placeholder="예: 1"></div>
          <div class="field"><label for="from-unit">변환 전 단위</label><select id="from-unit"></select></div>
          <div class="field"><label for="to-unit">변환 후 단위</label><select id="to-unit"></select></div>
        </div>
        <div class="tool-actions"><button type="submit" class="btn">변환하기</button></div>
      </form>
      <div id="calc-result" class="result-box hidden"></div>
    `;
    const catSel = panel.querySelector('#category');
    const fromSel = panel.querySelector('#from-unit');
    const toSel = panel.querySelector('#to-unit');
    function fillUnits() {
      const opts = UNIT_OPTIONS[catSel.value];
      const html = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      fromSel.innerHTML = html;
      toSel.innerHTML = html;
      fromSel.selectedIndex = 0;
      toSel.selectedIndex = Math.min(1, opts.length - 1);
    }
    catSel.addEventListener('change', fillUnits);
    fillUnits();
    bindCalcForm('unit', () => ({
      category: val('category'), value: val('value'), from_unit: val('from-unit'), to_unit: val('to-unit'),
    }));
  }

  // ---------------- 7. 영농 일정표 ----------------
  async function renderSchedule() {
    panel.innerHTML = `
      <h3>🗓️ 영농 일정표</h3>
      <p class="tp-desc">파종·비료·방제·수확 일정을 날짜와 함께 저장하고 완료 여부를 체크해요. 내 계정에만 저장돼요.</p>
      <form id="schedule-form" class="schedule-form">
        <div class="field"><label for="s-title">일정 제목 *</label><input id="s-title" type="text" maxlength="200" placeholder="예: 고추 웃거름 주기" required></div>
        <div class="field"><label for="s-date">날짜 *</label><input id="s-date" type="date" required></div>
        <div class="field"><label for="s-crop">작물 (선택)</label><input id="s-crop" type="text" maxlength="80" placeholder="예: 고추"></div>
        <div class="field"><label for="s-region">지역 (선택)</label><input id="s-region" type="text" maxlength="80" placeholder="예: 경북 안동"></div>
        <div class="field" style="grid-column:1/-1"><label for="s-memo">메모 (선택)</label><input id="s-memo" type="text" maxlength="1000" placeholder="예: 비 오기 전날 예방 살포, 제품 표시사항 확인"></div>
        <div class="field" style="justify-content:flex-end"><button type="submit" class="btn">＋ 일정 추가</button></div>
      </form>
      <div id="schedule-list" class="schedule-list"><div class="empty">불러오는 중…</div></div>
    `;
    const form = panel.querySelector('#schedule-form');
    const listEl = panel.querySelector('#schedule-list');
    const dateInput = panel.querySelector('#s-date');
    const today = new Date();
    dateInput.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    let items = [];

    async function load() {
      try {
        const data = await api.get('/api/schedules');
        items = data.items;
      } catch (err) {
        listEl.innerHTML = `<div class="empty">${escapeHtml(err.message || '일정을 불러오지 못했어요.')}</div>`;
        return;
      }
      renderList();
    }

    function renderList() {
      if (!items.length) {
        listEl.innerHTML = '<div class="empty">아직 저장한 영농 일정이 없어요. 위에서 첫 일정을 추가해 보세요!</div>';
        return;
      }
      listEl.innerHTML = items.map((s) => `
        <div class="schedule-item ${s.done ? 'done' : ''}" data-sched="${s.id}">
          <input type="checkbox" ${s.done ? 'checked' : ''} aria-label="완료 체크" data-toggle="${s.id}">
          <div class="si-body">
            <div class="si-title">${escapeHtml(s.title)}</div>
            <div class="si-meta">${[s.crop, s.region, s.memo].filter(Boolean).map(escapeHtml).join(' · ') || '메모 없음'}</div>
          </div>
          <div class="si-date">${escapeHtml(formatDateOnly(s.date))}</div>
          <button type="button" class="btn ghost small" data-del="${s.id}">삭제</button>
        </div>`).join('');

      listEl.querySelectorAll('[data-toggle]').forEach((cb) => {
        cb.addEventListener('change', async () => {
          const id = Number(cb.dataset.toggle);
          try {
            const res = await api.put(`/api/schedules/${id}`, { done: cb.checked });
            const item = items.find((x) => x.id === id);
            if (item) item.done = res.schedule.done;
            cb.closest('.schedule-item').classList.toggle('done', res.schedule.done);
          } catch (err) {
            cb.checked = !cb.checked;
            toast(err.message, 'error');
          }
        });
      });
      listEl.querySelectorAll('[data-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = Number(btn.dataset.del);
          const ok = await modalConfirm({ title: '일정을 삭제할까요?', message: '이 영농 일정이 삭제되고 되돌릴 수 없어요.', confirmText: '삭제', danger: true });
          if (!ok) return;
          try {
            await api.del(`/api/schedules/${id}`);
            items = items.filter((x) => x.id !== id);
            renderList();
            toast('일정을 삭제했어요.');
          } catch (err) { toast(err.message, 'error'); }
        });
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        title: panel.querySelector('#s-title').value.trim(),
        date: panel.querySelector('#s-date').value,
        crop: panel.querySelector('#s-crop').value.trim(),
        region: panel.querySelector('#s-region').value.trim(),
        memo: panel.querySelector('#s-memo').value.trim(),
      };
      if (!payload.title) { toast('일정 제목을 입력해 주세요.', 'error'); return; }
      if (!payload.date) { toast('날짜를 선택해 주세요.', 'error'); return; }
      try {
        const res = await api.post('/api/schedules', payload);
        items.push(res.schedule);
        items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
        panel.querySelector('#s-title').value = '';
        panel.querySelector('#s-memo').value = '';
        renderList();
        toast('영농 일정을 추가했어요.');
      } catch (err) {
        toast(err.message || '일정을 추가하지 못했어요.', 'error');
      }
    });

    await load();
  }

  // ---------------- 8. 용어 사전 ----------------
  async function renderGlossary() {
    panel.innerHTML = `
      <h3>📖 농업 용어 사전</h3>
      <p class="tp-desc">농사할 때 자주 만나는 용어를 쉽게 풀어 썼어요. 검색어로 찾아보세요.</p>
      <input type="search" id="glossary-q" class="glossary-search" placeholder="🔍 용어 검색 (예: 윤작, EC, 적과)" aria-label="용어 검색">
      <div id="glossary-meta" class="muted" style="margin-bottom:8px"></div>
      <div id="glossary-grid" class="glossary-grid"><div class="empty">불러오는 중…</div></div>
    `;
    const grid = panel.querySelector('#glossary-grid');
    const meta = panel.querySelector('#glossary-meta');
    let all = [];
    try {
      const data = await api.get('/api/content/glossary');
      all = data.items;
    } catch (err) {
      grid.innerHTML = `<div class="empty">${escapeHtml(err.message || '용어 사전을 불러오지 못했어요.')}</div>`;
      return;
    }
    function draw(filter) {
      const q = (filter || '').trim().toLowerCase();
      const list = q ? all.filter((g) => (g.term + ' ' + g.desc + ' ' + g.category).toLowerCase().includes(q)) : all;
      meta.textContent = q ? `"${filter}" 검색 결과 ${list.length}개` : `전체 ${list.length}개 용어`;
      grid.innerHTML = list.length
        ? list.map((g) => `<div class="glossary-item"><b>${escapeHtml(g.term)}</b><span class="gi-cat">${escapeHtml(g.category)}</span><p>${escapeHtml(g.desc)}</p></div>`).join('')
        : '<div class="empty">검색 결과가 없어요. 다른 단어로 검색해 보세요.</div>';
    }
    const search = panel.querySelector('#glossary-q');
    search.addEventListener('input', debounce(() => draw(search.value), 120));
    draw('');
  }

  async function renderActive() {
    panel.innerHTML = '<div class="empty">불러오는 중…</div>';
    if (active === 'area') renderArea();
    else if (active === 'pyeong') renderPyeong();
    else if (active === 'seeding') renderSeeding();
    else if (active === 'spacing') renderSpacing();
    else if (active === 'yield') renderYield();
    else if (active === 'unit') renderUnit();
    else if (active === 'schedule') await renderSchedule();
    else if (active === 'glossary') await renderGlossary();
  }

  await renderActive();
}
