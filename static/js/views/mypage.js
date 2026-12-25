/* views/mypage.js — 마이페이지 (프로필·대화기록·즐겨찾기·일정·사진분석·로그아웃·탈퇴) */
import { api } from '../api.js';
import { escapeHtml, toast, modalConfirm, modalInfo, formatDateTime, formatDateOnly } from '../ui.js';

export async function renderMypage(root, ctx) {
  root.innerHTML = '<div class="empty">마이페이지를 불러오는 중…</div>';

  let me, convs, favs, schedules, photos;
  try {
    const [meRes, convRes, favRes, schRes, phoRes] = await Promise.all([
      api.get('/api/me'),
      api.get('/api/chat/conversations'),
      api.get('/api/favorites'),
      api.get('/api/schedules'),
      api.get('/api/photo/history'),
    ]);
    me = meRes;
    convs = convRes.items;
    favs = favRes.items;
    schedules = schRes.items;
    photos = phoRes.items;
  } catch (err) {
    root.innerHTML = `<div class="card" style="padding:20px"><p>${escapeHtml(err.message || '마이페이지를 불러오지 못했어요.')}</p><button type="button" class="btn small" id="retry-mypage">다시 시도</button></div>`;
    const btn = root.querySelector('#retry-mypage');
    if (btn) btn.addEventListener('click', () => renderMypage(root, ctx));
    return;
  }

  const user = me.user;
  const stats = me.stats;
  const initial = (user.name || '농').slice(0, 1);

  function routeForFav(f) {
    if (f.itemType === 'crop') return `#/crops/${f.itemId}`;
    if (f.itemType === 'smartfarm') return `#/smartfarm/${f.itemId}`;
    if (f.itemType === 'machinery') return `#/machinery/${f.itemId}`;
    return '#/mypage';
  }

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>👤 마이페이지</h2>
        <p>내 프로필과 저장된 대화 기록·즐겨찾기·영농 일정·사진 분석 기록을 확인해요. 다른 회원의 데이터는 보이지 않아요.</p>
      </div>
    </div>

    <section class="card profile-card">
      <div class="profile-avatar" aria-hidden="true">
        ${user.profileImage ? `<img src="${escapeHtml(user.profileImage)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initial)}
      </div>
      <div class="profile-info">
        <h2>${escapeHtml(user.name || '농부 친구')}</h2>
        <p><b>로그인 계정:</b> ${escapeHtml(user.providerLabel)} 계정${user.email ? ` · ${escapeHtml(user.email)}` : ''}</p>
        <p>가입일: ${escapeHtml(formatDateTime(user.createdAt))}</p>
      </div>
      <div class="profile-actions">
        <button type="button" class="btn ghost" id="logout-btn">🚪 로그아웃</button>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-card"><div class="sc-num">${stats.conversations}</div><div class="sc-label">AI 대화</div></div>
      <div class="stat-card"><div class="sc-num">${stats.messages}</div><div class="sc-label">메시지</div></div>
      <div class="stat-card"><div class="sc-num">${stats.favorites}</div><div class="sc-label">즐겨찾기</div></div>
      <div class="stat-card"><div class="sc-num">${stats.schedules}</div><div class="sc-label">영농 일정</div></div>
      <div class="stat-card"><div class="sc-num">${stats.photoAnalyses}</div><div class="sc-label">사진 분석</div></div>
    </div>

    <div class="mypage-grid">
      <section class="card mypage-section">
        <h3>💬 AI 대화 기록 <span class="muted">(${convs.length})</span></h3>
        <div id="mp-convs">
          ${convs.length ? convs.map((c) => `
            <div class="list-row">
              <div class="lr-main">
                <div class="lr-title">${escapeHtml(c.title)}</div>
                <div class="lr-sub">${escapeHtml(formatDateTime(c.updatedAt))} · 메시지 ${c.messageCount ?? 0}개</div>
              </div>
              <button type="button" data-open-conv="${c.id}">열기</button>
              <button type="button" data-del-conv="${c.id}">삭제</button>
            </div>`).join('') : '<div class="empty">저장된 대화가 없어요.</div>'}
        </div>
      </section>

      <section class="card mypage-section">
        <h3>⭐ 즐겨찾기 <span class="muted">(${favs.length})</span></h3>
        <div id="mp-favs">
          ${favs.length ? favs.map((f) => `
            <div class="list-row">
              <div class="lr-main">
                <div class="lr-title">${escapeHtml(f.title)}</div>
                <div class="lr-sub">${f.itemType === 'crop' ? '작물' : f.itemType === 'smartfarm' ? '스마트팜' : '농기계'} · ${escapeHtml(formatDateTime(f.createdAt))}</div>
              </div>
              <button type="button" data-open-fav="${f.id}">보기</button>
              <button type="button" data-del-fav="${f.id}">삭제</button>
            </div>`).join('') : '<div class="empty">즐겨찾기한 항목이 없어요. 작물·스마트팜·농기계 화면에서 ☆를 눌러 추가해 보세요.</div>'}
        </div>
      </section>

      <section class="card mypage-section">
        <h3>🗓️ 영농 일정 <span class="muted">(${schedules.length})</span></h3>
        <div id="mp-schedules">
          ${schedules.length ? schedules.slice(0, 8).map((s) => `
            <div class="list-row">
              <div class="lr-main">
                <div class="lr-title">${s.done ? '✅ ' : ''}${escapeHtml(s.title)}</div>
                <div class="lr-sub">${escapeHtml(formatDateOnly(s.date))}${s.crop ? ` · ${escapeHtml(s.crop)}` : ''}${s.memo ? ` · ${escapeHtml(s.memo.slice(0, 40))}` : ''}</div>
              </div>
            </div>`).join('') : '<div class="empty">저장된 영농 일정이 없어요.</div>'}
        </div>
        <div style="margin-top:10px"><a class="btn small ghost" href="#/tools/schedule">영농 일정표로 이동 →</a></div>
      </section>

      <section class="card mypage-section">
        <h3>📷 사진 분석 기록 <span class="muted">(${photos.length})</span></h3>
        <div id="mp-photos">
          ${photos.length ? photos.slice(0, 6).map((p) => `
            <div class="list-row">
              <div class="lr-main">
                <div class="lr-title">${escapeHtml((p.question || '작물 사진 분석').slice(0, 40))}</div>
                <div class="lr-sub">${escapeHtml(formatDateTime(p.createdAt))}</div>
              </div>
              <button type="button" data-view-photo="${p.id}">보기</button>
              <button type="button" data-del-photo="${p.id}">삭제</button>
            </div>`).join('') : '<div class="empty">저장된 사진 분석 기록이 없어요.</div>'}
        </div>
        <div style="margin-top:10px"><a class="btn small ghost" href="#/photo">사진 분석으로 이동 →</a></div>
      </section>
    </div>

    <div class="danger-zone">
      <div>
        <h3>⚠️ 계정 탈퇴</h3>
        <p>탈퇴하면 대화 기록·메시지·즐겨찾기·영농 일정·사진 분석·업로드한 사진이 모두 삭제되며 되돌릴 수 없어요.</p>
      </div>
      <button type="button" class="btn danger" id="delete-account-btn">계정 탈퇴</button>
    </div>
  `;

  // ---- 로그아웃 ----
  root.querySelector('#logout-btn').addEventListener('click', async () => {
    try {
      await api.post('/api/logout', {});
      toast('로그아웃했어요.');
      location.hash = '';
      location.reload();
    } catch (err) {
      toast(err.message || '로그아웃하지 못했어요.', 'error');
    }
  });

  // ---- 대화 ----
  root.querySelectorAll('[data-open-conv]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/chat/${b.dataset.openConv}`; }));
  root.querySelectorAll('[data-del-conv]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await modalConfirm({ title: '대화를 삭제할까요?', message: '이 대화의 모든 메시지가 삭제되고 되돌릴 수 없어요.', confirmText: '삭제', danger: true });
    if (!ok) return;
    try {
      await api.del(`/api/chat/conversations/${b.dataset.delConv}`);
      toast('대화를 삭제했어요.');
      renderMypage(root, ctx);
    } catch (err) { toast(err.message, 'error'); }
  }));

  // ---- 즐겨찾기 ----
  root.querySelectorAll('[data-open-fav]').forEach((b) => b.addEventListener('click', () => {
    const f = favs.find((x) => x.id === Number(b.dataset.openFav));
    if (f) location.hash = routeForFav(f);
  }));
  root.querySelectorAll('[data-del-fav]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api.del(`/api/favorites/${b.dataset.delFav}`);
      toast('즐겨찾기에서 뺐어요.');
      renderMypage(root, ctx);
    } catch (err) { toast(err.message, 'error'); }
  }));

  // ---- 사진 분석 기록 ----
  root.querySelectorAll('[data-view-photo]').forEach((b) => b.addEventListener('click', async () => {
    const p = photos.find((x) => x.id === Number(b.dataset.viewPhoto));
    if (!p) return;
    await modalInfo({
      title: '사진 분석 결과',
      html: `
        ${p.imageUrl ? `<img src="${escapeHtml(p.imageUrl)}" alt="분석한 사진" style="max-height:180px;margin:0 auto 10px;border-radius:12px">` : ''}
        <p class="muted" style="font-size:0.78rem">${escapeHtml(formatDateTime(p.createdAt))}${p.model ? ` · ${escapeHtml(p.model)}` : ''}</p>
        <div style="white-space:pre-wrap;font-size:0.88rem;max-height:44vh;overflow-y:auto">${escapeHtml(p.result)}</div>`,
    });
  }));
  root.querySelectorAll('[data-del-photo]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await modalConfirm({ title: '분석 기록을 삭제할까요?', message: '사진 분석 기록이 삭제되고 되돌릴 수 없어요.', confirmText: '삭제', danger: true });
    if (!ok) return;
    try {
      await api.del(`/api/photo/${b.dataset.delPhoto}`);
      toast('분석 기록을 삭제했어요.');
      renderMypage(root, ctx);
    } catch (err) { toast(err.message, 'error'); }
  }));

  // ---- 계정 탈퇴 ----
  root.querySelector('#delete-account-btn').addEventListener('click', async () => {
    const ok = await modalConfirm({
      title: '정말 계정을 탈퇴할까요?',
      message: '<b>대화 기록, 즐겨찾기, 영농 일정, 사진 분석 기록, 업로드한 사진이 모두 영구 삭제</b>되고 되돌릴 수 없어요.<br><br>탈퇴하면 로그아웃되고, 같은 Google·네이버 계정으로 다시 로그인하면 새 계정으로 시작해요.',
      confirmText: '탈퇴하고 모두 삭제', cancelText: '취소', danger: true,
    });
    if (!ok) return;
    try {
      await api.del('/api/account');
      localStorage.removeItem('goding_farmer_autospeak');
      location.hash = '';
      location.reload();
    } catch (err) {
      toast(err.message || '계정을 탈퇴하지 못했어요.', 'error');
    }
  });
}
