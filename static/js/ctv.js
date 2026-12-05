/* =========================================================
   Trang CTV
   ========================================================= */

const fmtSecs = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return `${h ? h + 'g ' : ''}${m}p ${pad(x)}s`; };

const cdText = st => `${st.key === 'wait' ? 'Bắt đầu sau ' : 'Còn '}${fmtSecs(st.secs)}${st.key === 'working' ? ' là hết ca' : ''}`;
function todayCard(s) {
  const st = shiftState(s);
  return `<div class="today-card">
    <div style="display:flex;justify-content:space-between;align-items:center"><span class="time"><small class="muted" style="font-size:12px;font-weight:500">Vào</small> ${s.start} – <small class="muted" style="font-size:12px;font-weight:500">Ra</small> ${s.end}</span><span class="badge ${st.badge}">${st.label}</span></div>
    <div class="meta">${esc(s.shift_name || '')} · ${esc(s.team || '')} · ${esc(s.position || '')}</div>
    ${st.secs != null ? `<div class="count" data-cd="${s.id}">${cdText(st)}</div>` : ''}</div>`;
}

/* đếm ngược cho vùng chứa thẻ ca hôm nay; bấm thẻ để xem chi tiết */
function wireToday(container, shifts, reload) {
  container.onclick = e => { const c = e.target.closest('[data-cd]'); if (c) shiftDialog(shifts.find(s => s.id === +c.dataset.cd), reload); };
  let prev = shifts.map(s => shiftState(s).key).join();
  const timer = setInterval(() => {
    const keys = shifts.map(s => shiftState(s).key).join();
    if (keys !== prev) { prev = keys; container.innerHTML = shifts.map(todayCard).join(''); return; }
    shifts.forEach(s => {
      const el = container.querySelector(`[data-cd="${s.id}"]`); const st = shiftState(s);
      if (el && st.secs != null) el.textContent = cdText(st);
    });
  }, 1000);
  App.onLeave(() => clearInterval(timer));
}

/* chi tiết 1 ca: giờ, vị trí, đổi ca */
function shiftDialog(s, reload) {
  const st = shiftState(s);
  const canSwap = s.date >= todayStr() && st.key !== 'done';
  modal({
    title: `${s.shift_name || 'Ca'} · ${dowOf(s.date)} ${fmtDate(s.date)}`,
    body: `<dl class="kv">
        <dt>Giờ vào – ra</dt><dd><b>${s.start}</b> – <b>${s.end}</b> (${hoursOf(s)} giờ)</dd>
        <dt>Team</dt><dd>${esc(s.team || '—')}</dd>
        <dt>Vị trí</dt><dd>${esc(s.position || '—')}</dd>
        <dt>Trạng thái</dt><dd><span class="badge ${st.badge}">${st.label}</span></dd>
        ${planDiff(s) ? `<dt>Điều chỉnh</dt><dd>${planDiff(s)}</dd>` : ''}
        ${s.note ? `<dt>Ghi chú</dt><dd>${esc(s.note)}</dd>` : ''}
      </dl>`,
    footer: `${canSwap ? `<button class="btn" id="sd-swap">${icon('swap')} Xin đổi ca</button>` : ''}
      <button class="btn" data-close>Đóng</button>`,
    onOpen(el, close) {
      $('#sd-swap', el)?.addEventListener('click', () => { close(); swapDialog(s, reload); });
    },
  });
}

async function swapDialog(s, reload) {
  const cands = await api('/ctv/swap-candidates', { query: { schedule_id: s.id } }).catch(e => { toast(e.message, 'error'); return null; });
  if (!cands) return;
  modal({
    title: 'Xin đổi ca',
    body: `<p class="muted" style="margin-bottom:14px">${dowOf(s.date)} ${fmtDate(s.date)} · ${s.start}–${s.end} · ${esc(s.position || '')}</p>
      <div class="field"><label>Người làm thay / đổi ca với</label>
        <select class="input" id="sw-to">${cands.length ? '<option value="">— Chọn người —</option>' + cands.map((c, i) => `<option value="${i}">${esc(c.username)} · ${esc(c.name)}${c.swap_schedule_id ? ` — đổi lấy ca ${c.start}–${c.end}${c.position ? ' · ' + esc(c.position) : ''}` : ' — làm thay'}</option>`).join('') : '<option value="">Không có ai làm thay hoặc đổi ca được</option>'}</select>
        <span class="hint">Gõ vài ký tự tên / username để tìm · <b>làm thay</b>: người đó nhận ca của bạn · <b>đổi lấy ca …</b>: hai bạn đổi ca cho nhau (VD ca full ↔ ca gãy)</span></div>
      <p class="small" id="sw-info" style="margin-top:-6px"></p>
      <div class="field"><label>Lý do</label><textarea class="input" rows="3" id="sw-reason" placeholder="VD: Trùng lịch thi"></textarea></div>`,
    footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="sw-ok">Gửi phiếu</button>`,
    onOpen(el, close) {
      const pick = () => cands[$('#sw-to', el).value];
      $('#sw-to', el).addEventListener('change', () => {
        const c = pick();
        $('#sw-info', el).innerHTML = !c ? '' : c.swap_schedule_id
          ? `Sau khi duyệt: <b>${esc(c.username)}</b> làm ca ${s.start}–${s.end} của bạn, <b>bạn</b> làm ca ${c.start}–${c.end} của ${esc(c.username)}.`
          : `Sau khi duyệt: <b>${esc(c.username)}</b> làm ca ${s.start}–${s.end} thay bạn.`;
      });
      if (cands.length) searchSelect($('#sw-to', el), { placeholder: 'Tìm người (VD: ha, ctv.dung…)' });
      $('#sw-ok', el).onclick = e => run(e.currentTarget, async () => {
        const c = pick();
        if (!c) throw new Error('Vui lòng chọn người làm thay / đổi ca');
        await api('/ctv/swaps', { method: 'POST', body: { schedule_id: s.id, to_user: c.id, swap_schedule_id: c.swap_schedule_id, reason: $('#sw-reason', el).value } });
        close(); toast('Đã gửi phiếu, chờ quản lý duyệt'); reload && reload();
      });
    },
  });
}

/* =========================================================
   1. Tổng quan
   ========================================================= */
async function pageDashboard(v) {
  v.innerHTML = pageHead(`Xin chào, ${esc(App.user.name.split(' ').pop())}`, 'Tổng quan ca trực và giờ làm của bạn trong tháng này.') + loading();
  const [d, today, notifs] = await Promise.all([api('/ctv/dashboard'), api('/ctv/schedule', { query: { start: todayStr(), end: todayStr() } }), api('/notifications').catch(() => [])]);
  const unread = notifs.filter(n => n.unread);
  const reload = () => App.route();
  v.innerHTML = pageHead(`Xin chào, ${esc(App.user.name.split(' ').pop())}`, 'Tổng quan ca trực và giờ làm của bạn trong tháng này.') + `
    ${unread.length ? `<div class="card card-pad notif-box"><div class="card-head" style="padding:0 0 6px;border:0"><h2>${icon('bell')} ${unread.length} thông báo mới</h2><a class="btn btn-sm" href="#notifications">Xem tất cả</a></div>
      ${unread.slice(0, 3).map(notifItem).join('')}</div>` : ''}
    <div class="stats">
      <div class="stat"><div class="label">Giờ đã chấm công</div><div class="value">${d.hours}</div></div>
      <div class="stat"><div class="label">Ca đã chấm công / được xếp</div><div class="value">${d.done}<span class="muted" style="font-size:16px"> / ${d.shifts}</span></div>${d.waiting ? `<div class="small muted">${d.waiting} ca chờ admin duyệt</div>` : ''}</div>
      <div class="stat"><div class="label">Giờ theo lịch cả tháng</div><div class="value">${d.planned_hours}</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>Ca hôm nay</h2><a class="btn btn-sm" href="#schedule">Xem lịch</a></div>
      <div class="card-pad">${today.length ? `<div class="today-list" id="today">${today.map(todayCard).join('')}</div>` : '<p class="muted">Hôm nay bạn không có ca nào.</p>'}</div></div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Giờ làm theo tuần</h2></div><div class="card-pad">${barChart(d.weeks.map(w => ({ label: w.label, value: w.hours })))}</div></div>
    <div class="card"><div class="card-head"><h2>Ca sắp tới</h2></div>
      ${d.upcoming.length ? `<div class="table-wrap"><table class="table"><tbody>${d.upcoming.map(s => `<tr>
        <td class="nowrap"><b>${dowOf(s.date)}</b> ${fmtDate(s.date)}</td><td>${s.start}–${s.end}</td><td class="muted">${esc(s.position || '')}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('Chưa có ca sắp tới')}</div>`;
  if (today.length) wireToday($('#today'), today, reload);
}

/* =========================================================
   2. Lịch làm việc
   ========================================================= */
let weekStart = mondayOf(new Date());
/* Lịch làm việc: 2 tab Lịch làm của tôi | Lịch team (mỗi tab 1 route #schedule / #team) */
function schedTabsCTV(v, t) {
  const T = [['schedule', 'Lịch làm của tôi', pageSchedule], ['team', 'Lịch team', pageTeam]];
  v.innerHTML = `<div class="doc-tabs" role="tablist" style="margin-bottom:12px">${T.map(([id, l]) => `<button role="tab" class="${id === t ? 'active' : ''}" aria-selected="${id === t}" data-go="${id}">${l}</button>`).join('')}</div><div id="sc-body"></div>`;
  $('.doc-tabs', v).onclick = e => { const b = e.target.closest('[data-go]'); if (b && !b.classList.contains('active')) location.hash = '#' + b.dataset.go; };
  T.find(x => x[0] === t)[2]($('#sc-body', v));
}
/* ca chuyên viên của chính tài khoản (khớp tên trong Lịch trực chuyên viên với username, bỏ "ctv.") */
const myDutyKey = () => String(App.user.username || '').replace(/^ctv\./i, '').toLowerCase();
async function myDuty(start, n) {
  const r = await api('/duty-spec', { query: { start, days: n } }).catch(() => ({ days: {} })), me = myDutyKey(), out = [];
  Object.keys(r.days).sort().forEach(d => DUTY_SHIFTS.forEach(sh => (dutyCell(r.days, d, sh) || []).forEach(x =>
    dutyEntries(x).filter(e => e.name.toLowerCase() === me).forEach(e => out.push({ date: d, shift: sh, h: e.h, note: e.note === 'mặc định' ? '' : e.note })))));
  return out;
}
const dutySlot = (sh, mine) => mine.filter(x => foldVi(sh.name).includes(foldVi(x.shift)));
const dutyChipMine = x => `<div class="chip cv-chip"><b>${dutyChip(x.shift)} Chuyên viên trực</b>${x.note ? esc(x.note) : `${x.h}h`}</div>`;
async function pageSchedule(v) {
  v.innerHTML = pageHead('Lịch làm việc', 'Bấm vào một ca để xem chi tiết hoặc xin đổi ca.',
    `<button class="btn" id="exp">${icon('download')} Xuất Excel tháng</button>`) + `
    <div id="today-wrap"></div>
    <div class="filters" style="margin-top:16px">
      <button class="btn btn-icon" id="prev" aria-label="Tuần trước">${icon('chevL')}</button>
      <button class="btn" id="this">Tuần này</button>
      <button class="btn btn-icon" id="next" aria-label="Tuần sau">${icon('chevR')}</button>
      <strong id="range" style="margin-left:8px"></strong>
    </div>
    <div class="card" id="week">${loading()}</div>`;

  const today = await api('/ctv/schedule', { query: { start: todayStr(), end: todayStr() } });
  if (today.length) {
    $('#today-wrap').innerHTML = `<div class="card"><div class="card-head"><h2>Hôm nay · ${today.length} ca</h2></div><div class="card-pad"><div class="today-list" id="today">${today.map(todayCard).join('')}</div></div></div>`;
    wireToday($('#today'), today, () => App.route());
  }

  const load = async () => {
    const end = addDays(weekStart, 6);
    $('#range').textContent = `${fmtDate(ymd(weekStart))} – ${fmtDate(ymd(end))}`;
    const [list, duty] = await Promise.all([api('/ctv/schedule', { query: { start: ymd(weekStart), end: ymd(end) } }), myDuty(ymd(weekStart), 7)]);
    $('#week').innerHTML = `<div class="week">${Array.from({ length: 7 }, (_, i) => {
      const d = ymd(addDays(weekStart, i)); const items = list.filter(s => s.date === d), mine = duty.filter(x => x.date === d);
      return `<div class="day ${d === todayStr() ? 'today' : ''} ${items.length || mine.length ? '' : 'empty-day'}">
        <div class="day-h"><span>${DOW_FULL[parseDate(d).getDay()]}</span><b>${fmtDM(d)}</b></div>
        <div class="day-body">${mainShifts().map(sh => {
          const label = esc(sh.name.replace(/^ca\s+/i, ''));
          const inSlot = items.filter(s => shiftGroup(s.shift_code) === sh.code);  // ca tối gãy nằm trong ô Tối
          const cv = dutySlot(sh, mine).map(dutyChipMine).join('');
          if (!inSlot.length) return `<div class="slot-row"><span class="slot-name">${label}</span>${cv || '<div class="slot-empty">Trống</div>'}</div>`;
          return `<div class="slot-row"><span class="slot-name">${label}</span>${cv}${inSlot.map(s => {
            const st = shiftState(s);
            return `<button class="chip ${st.key === 'done' ? 'done' : st.key === 'missed' ? 'missed' : ''}" data-id="${s.id}">
              ${s.shift_code !== sh.code ? `<span class="badge" style="margin-bottom:3px">${esc(shortShift(s.shift_code))}</span>` : ''}<b>Vào ${s.start} · Ra ${s.end}</b>${esc(s.position || '')}<br><span class="who">${st.label}</span></button>`;
          }).join('')}</div>`;
        }).join('')}</div></div>`;
    }).join('')}</div>${list.length || duty.length ? '' : '<div class="empty">Tuần này bạn không có ca nào.</div>'}`;
    $('#week').onclick = e => { const c = e.target.closest('[data-id]'); if (c) shiftDialog(list.find(s => s.id === +c.dataset.id), load); };
  };
  $('#prev').onclick = () => { weekStart = addDays(weekStart, -7); load(); };
  $('#next').onclick = () => { weekStart = addDays(weekStart, 7); load(); };
  $('#this').onclick = () => { weekStart = mondayOf(new Date()); load(); };
  $('#exp').onclick = async () => {
    const ym = ymOf(addDays(weekStart, 3)); const { start, end } = monthBounds(ym);
    const [rows, duty] = await Promise.all([api('/ctv/schedule', { query: { start, end } }), myDuty(start, 31)]);
    downloadCSV(`lich-lam-${ym}.csv`, ['Ngày', 'Thứ', 'Ca', 'Giờ', 'Team', 'Vị trí'],
      [...rows.map(s => [s.date, fmtDate(s.date), dowOf(s.date), s.shift_name, `${s.start}-${s.end}`, s.team, s.position]),
       ...duty.filter(x => x.date <= end).map(x => [x.date, fmtDate(x.date), dowOf(x.date), 'Ca ' + x.shift.toLowerCase(), x.note || `${x.h}h`, '', 'Chuyên viên trực'])]
        .sort((a, b) => a[0].localeCompare(b[0])).map(r => r.slice(1)));
  };
  load();
}

/* =========================================================
   3. Đăng ký lịch rảnh
   ========================================================= */
const WEEK_KEYS = [1, 2, 3, 4, 5, 6, 7]; // 1 = Thứ 2 … 7 = Chủ nhật
const WEEK_LABEL = { 1: 'Thứ 2', 2: 'Thứ 3', 3: 'Thứ 4', 4: 'Thứ 5', 5: 'Thứ 6', 6: 'Thứ 7', 7: 'Chủ nhật' };

/* tuần đăng ký: khoá = ngày thứ 2 (YYYY-MM-DD); hạn chót 19:00 CN trước tuần */
const regDeadline = ws => { const d = addDays(parseDate(ws), -1); d.setHours(19, 0, 0, 0); return d; };
const weekLabel = ws => `${fmtDM(ws)} – ${fmtDM(ymd(addDays(parseDate(ws), 6)))}`;
const fmtLeft = ms => { const m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d} ngày ${h} giờ` : h ? `${h} giờ ${m % 60} phút` : `${m % 60} phút`; };

async function pageAvailability(v) {
  const shifts = App.meta.shifts;
  const thisMon = mondayOf(new Date()), now = new Date();
  const byMonth = App.meta.reg_mode === 'month';   // admin chọn mở đăng ký theo tháng hay theo tuần
  const monthOf = i => ymOf(new Date(now.getFullYear(), now.getMonth() + i, 1));
  const weeks = [0, 1, 2].map(i => ymd(addDays(thisMon, 7 * (i + 1))));
  const opts = byMonth ? [0, 1, 2].map(monthOf) : [ymd(thisMon), ...weeks];
  // theo tháng: hạn chót 19:00 ngày 29 của tháng trước (tháng 2 → ngày cuối tháng)
  const monthDeadline = ym => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return new Date(y, m - 2, Math.min(29, new Date(y, m - 1, 0).getDate()), 19, 0); };
  const deadlineOf = k => byMonth ? monthDeadline(k) : regDeadline(k);
  let ws = byMonth ? (new Date() < monthDeadline(opts[1]) ? opts[1] : opts[2]) : (weeks.find(w => regDeadline(w) > new Date()) || weeks[0]);
  let state = null;
  const periodName = k => byMonth ? fmtYM(k).toLowerCase() : 'tuần ' + weekLabel(k);

  v.innerHTML = pageHead('Đăng ký lịch rảnh', byMonth
      ? 'Đăng ký theo tháng: chọn những ca bạn có thể làm hằng tuần trong tháng rồi bấm “Gửi đăng ký”. Hạn chót 19:00 ngày 29 của tháng trước; mỗi tuần hệ thống tự chia ca theo lịch này và quản lý duyệt.'
      : 'Đăng ký theo tuần: chọn những ca bạn có thể làm rồi bấm “Gửi đăng ký”. Hạn chót 19:00 Chủ nhật, 20:00 hệ thống tự chia ca và quản lý duyệt.') + `
    <div class="filters">
      <div class="seg" id="wk">${opts.map(w => `<button data-w="${w}">${byMonth ? (w === opts[0] ? 'Tháng này' : fmtYM(w)) : w === ymd(thisMon) ? 'Tuần này' : 'Tuần ' + weekLabel(w)}</button>`).join('')}</div>
      <span id="status"></span><span style="flex:1"></span>
      <button class="btn" id="copy">${icon('copy')} Dùng lịch ${byMonth ? 'tháng' : 'tuần'} trước</button>
    </div>
    <div id="dl"></div>
    <div class="card"><div class="table-wrap" id="grid">${loading()}</div>
      <div class="card-pad" style="border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div class="legend"><span id="summary"></span></div>
        <div class="actions"><button class="btn btn-primary" id="submit">Gửi đăng ký</button></div>
      </div></div>`;

  // theo tháng: đã gửi là chốt (muốn sửa nhờ quản lý mở khoá); theo tuần: sửa được tới hạn chót
  const locked = () => !state.open || (byMonth && state.status === 'submitted');
  const dayOf = k => ymd(addDays(parseDate(ws), k - 1));
  /* ghi chú ca tối (VD xin vào muộn / ra sớm): lưu trong từng slot đã chọn của ngày đó */
  const noteKeys = (k, m) => [m, ...regVariants(m)].filter((s, i, a) => a.findIndex(x => x.code === s.code) === i)
    .map(s => `${k}-${s.code}`).filter(x => state.slots[x]);
  const noteOf = (k, m) => (noteKeys(k, m).map(x => state.slots[x].note).find(Boolean) || '');
  const noteBtn = (k, m, L) => {
    if (shiftGroup(m.code) !== 'toi' || !noteKeys(k, m).length) return '';
    const n = noteOf(k, m);
    if (L) return n ? `<div class="av-note has" title="${esc(n)}">📝 ${esc(n)}</div>` : '';
    return `<button type="button" class="av-note ${n ? 'has' : ''}" data-note="${k}|${m.code}" title="${n ? esc(n) : 'Ghi chú nếu muốn vào muộn / ra sớm'}">${n ? '📝 ' + esc(n) : '+ Ghi chú in/out sớm'}</button>`;
  };

  function paint() {
    $$('#wk button').forEach(b => b.classList.toggle('active', b.dataset.w === ws));
    const dl = regDeadline(ws), open = state.open;
    $('#status').innerHTML = !open ? `<span class="badge">${byMonth && state.status !== 'submitted' ? 'Chưa mở / đã đóng đăng ký' : 'Đã chốt đăng ký'}</span>`
      : state.status === 'submitted' ? `<span class="badge green">${byMonth ? 'Đã gửi — đã chốt' : 'Đã gửi — vẫn sửa được tới hạn chót'}</span>`
      : state.status === 'draft' ? '<span class="badge amber">Chưa gửi</span>' : '<span class="badge blue">Đang mở đăng ký</span>';
    $('#dl').innerHTML = byMonth
      ? (open && state.status !== 'submitted'
        ? `<div class="notice" style="border-color:var(--accent);background:color-mix(in srgb,var(--accent) 6%,var(--surface))">⏰ Đăng ký <b>${periodName(ws)}</b> — hạn chót <b>19:00 ngày ${fmtDM(ymd(monthDeadline(ws)))}</b>, còn <b id="left">${fmtLeft(monthDeadline(ws) - new Date())}</b>. Chọn những ca bạn rảnh <b>hằng tuần</b> trong tháng. Sau khi gửi, lịch được chốt — muốn sửa thì liên hệ quản lý.</div>`
        : `<div class="notice" style="border-color:var(--border);background:var(--surface-2)">${state.status === 'submitted' ? `Bạn đã gửi đăng ký ${periodName(ws)}. Muốn sửa thì liên hệ quản lý để mở khoá.` : `Quản lý chưa mở (hoặc đã đóng) đăng ký ${periodName(ws)}.`} Lịch làm sẽ hiện ở mục <a href="#schedule">Lịch làm việc</a> sau khi quản lý duyệt.</div>`)
      : open
      ? `<div class="notice" style="border-color:var(--accent);background:color-mix(in srgb,var(--accent) 6%,var(--surface))">⏰ Hạn chót <b>19:00 Chủ nhật ${fmtDM(ymd(dl))}</b> — còn <b id="left">${fmtLeft(dl - new Date())}</b>. Sau đó hệ thống tự chia ca lúc 20:00.</div>`
      : `<div class="notice" style="border-color:var(--border);background:var(--surface-2)">Tuần ${weekLabel(ws)} đã chốt đăng ký. Lịch làm sẽ hiện ở mục <a href="#schedule">Lịch làm việc</a> sau khi quản lý duyệt.</div>`;
    ['#copy', '#submit'].forEach(s => { $(s).disabled = locked(); });
    $('#submit').textContent = state.status === 'submitted' ? 'Cập nhật đăng ký' : 'Gửi đăng ký';
    const L = locked();
    $('#grid').innerHTML = `<div class="av-grid"><div></div>${WEEK_KEYS.map(k => `<div class="h">${WEEK_LABEL[k]}${byMonth ? '' : `<br><span class="muted small">${fmtDM(dayOf(k))}</span>`}</div>`).join('')}
      ${mainShifts().map(m => {
        const vars = regVariants(m);   // Tối: chỉ Ca full + 1 ô Ca gãy (gãy mấy giờ do admin xếp)
        if (vars.length < 2) {   // ca thường: 1 ô / ngày
          return `<div class="rowh">${esc(m.name)}<span>${m.start}–${m.end}</span></div>${WEEK_KEYS.map(k => {
            const key = `${k}-${m.code}`; const on = !!state.slots[key];
            const ni = needInfo((state.counts[key] || 0) + (on ? 1 : 0), m, true);
            const cnt = `<span class="need ${ni.cls}" title="Số CTV đã đăng ký${ni.target ? ' / cần ' + ni.target : ''}">${ni.text} CTV${ni.missing ? ` · thiếu ${ni.missing}` : ''}</span>`;
            const attrs = L ? '' : `data-toggle="${key}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(m.name)} ${WEEK_LABEL[k]}"`;
            return on ? `<div class="slot-split"><div class="slot on ${L ? 'locked' : ''}" ${attrs}><b>✓ Rảnh</b>${cnt}</div>${noteBtn(k, m, L)}</div>`
              : `<div class="slot ${L ? 'locked' : ''}" ${attrs}>${L ? '—' : '+ Rảnh'}${cnt}</div>`;
          }).join('')}`;
        }
        // ca có nhiều lựa chọn (Tối: Ca full / Ca gãy): CTV chọn 1 hoặc cả 2, admin sẽ chọn ca khi chia lịch
        return `<div class="rowh">${esc(m.name)}${vars.map(s => `<span>${esc(variantLabel(s))}</span>`).join('')}</div>${WEEK_KEYS.map(k => {
          const mine = vars.some(s => state.slots[`${k}-${s.code}`]);
          const ni = needInfo((state.counts[`g:${k}-${m.code}`] || 0) + (mine ? 1 : 0), m, true);
          return `<div class="slot-split">${vars.map(s => {
            const key = `${k}-${s.code}`, on = !!state.slots[key];
            const attrs = L ? '' : `data-toggle="${key}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(m.name)} ${esc(variantLabel(s))} ${WEEK_LABEL[k]}"`;
            return `<div class="slot ${on ? 'on' : ''} ${L ? 'locked' : ''}" ${attrs} title="${esc(variantLabel(s))}"><b>${on ? '✓ ' : L ? '' : '+ '}${esc(variantLabel(s).replace(/^Ca\s+/i, ''))}</b></div>`;
          }).join('')}<span class="need ${ni.cls}" title="Số CTV đã đăng ký ca ${esc(m.name)}${ni.target ? ' / cần ' + ni.target : ''}">${ni.text} CTV${ni.missing ? ` · thiếu ${ni.missing}` : ''}</span>${noteBtn(k, m, L)}</div>`;
        }).join('')}`;
      }).join('')}</div>`;
    // 1 ngày đăng ký cả Full lẫn Gãy vẫn tính là 1 ca, lấy giờ dài nhất
    const perCell = {};
    Object.entries(state.slots).forEach(([key, x]) => {
      const k = key.slice(0, key.indexOf('-')), g = shiftGroup(key.slice(key.indexOf('-') + 1));
      const h = (t2m(x.end) - t2m(x.start)) / 60; perCell[`${k}-${g}`] = Math.max(perCell[`${k}-${g}`] || 0, h);
    });
    const n = Object.keys(perCell).length;
    const hrs = Object.values(perCell).reduce((a, h) => a + h, 0);
    $('#summary').textContent = n ? `${n} ca rảnh · khoảng ${hrs} giờ` + (state.updated_at ? ` · cập nhật ${fmtDate(state.updated_at.slice(0, 10))} ${state.updated_at.slice(11, 16)}` : '') : 'Chưa chọn ca nào';
  }

  async function load() {
    $('#grid').innerHTML = loading();
    state = await api('/ctv/availability', { query: { ym: ws } });
    state.slots = foldGay(state.slots);
    state.counts = state.counts || {};
    paint();
  }

  const timer = setInterval(() => { const el = $('#left'); if (el) el.textContent = fmtLeft(deadlineOf(ws) - new Date()); }, 30000);
  App.onLeave(() => clearInterval(timer));
  $('#wk').onclick = e => { const b = e.target.closest('[data-w]'); if (b) { ws = b.dataset.w; load(); } };
  $('#grid').addEventListener('click', e => {
    if (locked()) return;
    const nb = e.target.closest('[data-note]');
    if (nb) return noteDialog(...nb.dataset.note.split('|'));
    const t = e.target.closest('[data-toggle]'); if (!t) return;
    const key = t.dataset.toggle;
    if (state.slots[key]) delete state.slots[key];
    else {
      const s = shifts.find(x => x.code === key.slice(key.indexOf('-') + 1)), k = key.slice(0, key.indexOf('-'));
      // chọn thêm Full / Gãy cùng ngày: giữ ghi chú đã viết
      const sib = Object.entries(state.slots).find(([x, v]) => v.note && x.startsWith(k + '-') && shiftGroup(x.slice(x.indexOf('-') + 1)) === shiftGroup(s.code));
      state.slots[key] = { start: s.start, end: s.end, ...(sib ? { note: sib[1].note } : {}) };
    }
    if (state.status === 'empty') state.status = 'draft';
    paint();
    const again = $(`[data-toggle="${key}"]`); again && again.focus();
  });
  function noteDialog(k, code) {
    const m = shifts.find(x => x.code === code);
    modal({ title: `Ghi chú ca ${esc(m.name)} · ${WEEK_LABEL[k]}${byMonth ? ' hằng tuần' : ' ' + fmtDM(dayOf(+k))}`,
      body: `<div class="field"><label>Muốn vào muộn / ra sớm? Ghi rõ giờ để quản lý xếp ca</label>
          <input class="input" id="nt" maxlength="120" value="${esc(noteOf(k, m))}" placeholder="VD: Xin ra sớm lúc 21:00"></div>
        <div class="actions">${['Xin vào muộn 18:30', 'Xin ra sớm 21:00', 'Xin ra sớm 21:30'].map(t => `<button type="button" class="btn btn-sm" data-q="${t}">${t}</button>`).join('')}</div>`,
      footer: `<button class="btn" id="nt-clear">Xoá ghi chú</button><button class="btn btn-primary" id="nt-ok">Lưu ghi chú</button>`,
      onOpen(el, close) {
        const inp = $('#nt', el); inp.focus();
        el.addEventListener('click', ev => { const q = ev.target.closest('[data-q]'); if (q) { inp.value = q.dataset.q; inp.focus(); } });
        const save = val => {
          noteKeys(k, m).forEach(x => { if (val) state.slots[x].note = val; else delete state.slots[x].note; });
          if (state.status === 'empty') state.status = 'draft';
          close(); paint();
          toast(state.status === 'submitted' ? 'Nhớ bấm “Cập nhật đăng ký” để gửi ghi chú' : 'Nhớ bấm “Gửi đăng ký”', 'info');
        };
        $('#nt-ok', el).onclick = () => save(inp.value.trim().replace(/\s+/g, ' ').slice(0, 120));
        $('#nt-clear', el).onclick = () => save('');
        inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#nt-ok', el).click(); } });
      } });
  }
  $('#grid').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.toggle) { e.preventDefault(); e.target.click(); } });
  $('#submit').onclick = e => {
    if (!Object.keys(state.slots).length) return toast('Bạn chưa chọn ca rảnh nào', 'error');
    run(e.currentTarget, async () => {
      await api('/ctv/availability', { method: 'PUT', body: { ym: ws, slots: state.slots, submit: true } });
      toast(`Đã gửi đăng ký ${periodName(ws)}`); load();
    });
  };
  $('#copy').onclick = async () => {
    const prevWs = byMonth ? ymOf(new Date(+ws.slice(0, 4), +ws.slice(5, 7) - 2, 1)) : ymd(addDays(parseDate(ws), -7));
    let prev = await api('/ctv/availability', { query: { ym: prevWs } });
    if (!byMonth && !Object.keys(prev.slots).length) prev = await api('/ctv/availability', { query: { ym: prevWs.slice(0, 7) } }); // lịch theo tháng cũ
    if (!Object.keys(prev.slots).length) return toast(`${byMonth ? 'Tháng' : 'Tuần'} trước bạn chưa đăng ký lịch`, 'info');
    state.slots = foldGay(prev.slots); if (state.status === 'empty') state.status = 'draft';
    paint(); toast('Đã sao chép. Nhớ bấm “Gửi đăng ký”.', 'info');
  };
  load();
}

/* =========================================================
   4. Lịch team theo ngày
   ========================================================= */
async function pageTeam(v) {
  let day = new Date(), mode = store.get('team_mode') === 'week' ? 'week' : 'day';
  const isMon = p => /monitor/i.test(p.position || '');
  const sortP = (a, b) => isMon(b) - isMon(a) || a.start.localeCompare(b.start) || a.username.localeCompare(b.username);
  const tags = (p, sh) => `${isMon(p) ? ' <span class="tag-mon">Monitor</span>' : ''}${p.shift_code !== sh.code ? ` <span class="tag-mon">${esc(shortShift(p.shift_code))}</span>` : ''}`;
  v.innerHTML = pageHead('Lịch team', 'Xem ai trực cùng ca theo ngày hoặc cả tuần để tiện phối hợp.') + `
    <div class="filters">
      <div class="seg" id="mode"><button data-m="day">Theo ngày</button><button data-m="week">Theo tuần</button></div>
      <button class="btn btn-icon" id="prev" aria-label="Lùi">${icon('chevL')}</button>
      <input type="date" class="input" id="day">
      <button class="btn btn-icon" id="next" aria-label="Tiến">${icon('chevR')}</button>
      <button class="btn" id="today">Hôm nay</button>
      <strong id="range" style="margin-left:4px"></strong>
    </div><div id="body">${loading()}</div>`;

  const loadDay = async () => {
    const [list, dv] = await Promise.all([api('/team-day', { query: { day: ymd(day) } }), api('/duty-spec', { query: { start: ymd(day), days: 1 } }).catch(() => ({ days: {} }))]);
    const spec = dv.days[ymd(day)] ? `<div class="card duty-card" style="margin-bottom:16px"><div class="card-head"><h2>Chuyên viên trực</h2></div>
      <div class="duty-cv">${DUTY_SHIFTS.filter(sh => dutyCell(dv.days, ymd(day), sh)).map(sh => `<div class="duty-cvi">${dutyChip(sh)}<div>${dutyWho(dutyCell(dv.days, ymd(day), sh))}</div></div>`).join('')}</div></div>` : '';
    if (!list.length) { $('#body').innerHTML = spec + `<div class="card">${emptyState('Không có ai được xếp ca trong ngày này')}</div>`; return; }
    // mỗi ca 1 hàng chung tất cả CTV; người trực Monitor có nhãn; ca tối gãy nằm chung ca Tối
    $('#body').innerHTML = spec + mainShifts().map(sh => {
      const inShift = list.filter(s => shiftGroup(s.shift_code) === sh.code).sort(sortP);
      if (!inShift.length) return '';
      return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>${esc(sh.name)} <span class="muted" style="font-weight:400">${sh.start}–${sh.end}</span></h2><span class="badge">${inShift.length} người</span></div>
        <div class="team-block"><div class="people">${inShift.map(p => `
          <div class="person ${p.user_id === App.user.id ? 'me' : ''}" title="${esc(p.name)} · ${esc(p.position || '')}${p.team ? ' · ' + esc(p.team) : ''}"><div class="avatar">${initials(p.name)}</div>
            <div>${esc(p.username)}${tags(p, sh)} <small>${p.start}–${p.end}</small></div></div>`).join('')}</div></div></div>`;
    }).join('');
  };

  const loadWeek = async () => {
    const ws = mondayOf(day), days = Array.from({ length: 7 }, (_, i) => ymd(addDays(ws, i)));
    $('#range').textContent = `${fmtDate(days[0])} – ${fmtDate(days[6])}`;
    const [list, dv] = await Promise.all([api('/team-week', { query: { start: days[0] } }), api('/duty-spec', { query: { start: days[0], days: 7 } }).catch(() => ({ days: {} }))]);
    const hasSpec = days.some(d => dv.days[d]);
    if (!list.length && !hasSpec) { $('#body').innerHTML = `<div class="card">${emptyState('Tuần này chưa có lịch trực')}</div>`; return; }
    const specRow = hasSpec ? `<tr class="duty-cvrow"><th class="tw-shift">Chuyên viên</th>${days.map(d => `<td class="${d === todayStr() ? 'tw-today' : ''}">${dv.days[d]
      ? DUTY_SHIFTS.map(sh => { const L = dutyCell(dv.days, d, sh); return L ? `<div class="duty-cvl">${dutyChip(sh)}<div>${dutyWho(L)}</div></div>` : ''; }).join('') : '<span class="muted small">—</span>'}</td>`).join('')}</tr>` : '';
    const cell = (d, sh) => {
      const ps = list.filter(s => s.date === d && shiftGroup(s.shift_code) === sh.code).sort(sortP);
      return ps.length ? ps.map(p => `<div class="tw-p ${p.user_id === App.user.id ? 'me' : ''}" title="${esc(p.name)} · ${esc(p.position || '')}">
          <span>${esc(p.username.replace(/^ctv\./, ''))}${tags(p, sh)}</span>${p.start !== sh.start || p.end !== sh.end ? `<small>${p.start}–${p.end}</small>` : ''}</div>`).join('')
        : '<span class="muted small">—</span>';
    };
    $('#body').innerHTML = `<div class="card"><div class="table-wrap"><table class="table tw">
      <thead><tr><th></th>${days.map(d => `<th class="${d === todayStr() ? 'tw-today' : ''}">${dowOf(d)}<br><b>${fmtDM(d)}</b></th>`).join('')}</tr></thead>
      <tbody>${specRow}${mainShifts().map(sh => `<tr><th class="tw-shift">${esc(sh.name.replace(/^ca\s+/i, ''))}<br><span class="muted small">${sh.start}–${sh.end}</span></th>
        ${days.map(d => `<td class="${d === todayStr() ? 'tw-today' : ''}">${cell(d, sh)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
      <p class="small muted" style="margin-top:8px">Tên của bạn được tô màu. Giờ nhỏ bên dưới tên là giờ làm khác giờ chuẩn của ca (ca gãy, vào muộn…).</p>`;
  };

  const load = async () => {
    $$('#mode button').forEach(b => b.classList.toggle('active', b.dataset.m === mode));
    $('#day').value = ymd(day);
    $('#day').hidden = mode === 'week'; $('#range').hidden = mode !== 'week';
    $('#body').innerHTML = loading();
    return mode === 'week' ? loadWeek() : loadDay();
  };
  $('#mode').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; store.set('team_mode', mode); load(); } };
  $('#prev').onclick = () => { day = addDays(day, mode === 'week' ? -7 : -1); load(); };
  $('#next').onclick = () => { day = addDays(day, mode === 'week' ? 7 : 1); load(); };
  $('#today').onclick = () => { day = new Date(); load(); };
  $('#day').onchange = e => { if (e.target.value) { day = parseDate(e.target.value); load(); } };
  load();
}

/* =========================================================
   5. Phiếu đổi ca
   ========================================================= */
const swapBack = r => r.swap_schedule_id ? `<br><span class="small muted">🔁 đổi lấy ca ${r.swap_start || '?'}–${r.swap_end || '?'}${r.swap_position ? ' · ' + esc(r.swap_position) : ''}</span>` : '';
const SWAP_STATUS = { pending: ['Chờ duyệt', 'amber'], approved: ['Đã duyệt', 'green'], rejected: ['Từ chối', 'red'] };
async function pageSwaps(v) {
  let status = 'all', dir = 'all', rows = [];
  v.innerHTML = pageHead('Phiếu đổi ca', 'Các ca bạn xin đổi và các ca bạn nhận làm thay.', `<button class="btn btn-primary" id="new">${icon('plus')} Xin đổi ca</button>`) + `
    <div class="filters"><div class="seg" id="st"></div>
      <select class="input" id="dir"><option value="all">Tất cả</option><option value="out">Tôi xin đổi</option><option value="in">Tôi làm thay</option></select></div>
    <div class="card" id="body">${loading()}</div>`;
  const paint = () => {
    const c = { all: rows.length, pending: 0, approved: 0, rejected: 0 }; rows.forEach(r => c[r.status]++);
    $('#st').innerHTML = [['all', 'Tất cả'], ['pending', 'Chờ duyệt'], ['approved', 'Đã duyệt'], ['rejected', 'Từ chối']]
      .map(([k, l]) => `<button class="${status === k ? 'active' : ''}" data-s="${k}">${l} <span class="n">${c[k]}</span></button>`).join('');
    const me = App.user.id;
    const list = rows.filter(r => (status === 'all' || r.status === status) && (dir === 'all' || (dir === 'out' ? r.from_user === me : r.to_user === me)));
    dataTable($('#body'), list, [
      { label: 'Ca', render: r => `<b>${fmtDate(r.date)}</b><br><span class="muted small">${r.start}–${r.end} · ${esc(r.position || '')}</span>` },
      { label: 'Người xin đổi', render: r => r.from_user === me ? '<b>Tôi</b>' : esc(r.from_username) },
      { label: 'Người làm thay', render: r => (r.to_user === me ? '<b>Tôi</b>' : esc(r.to_username)) + swapBack(r) },
      { label: 'Lý do', render: r => `<span class="muted">${esc(r.reason || '—')}</span>` },
      { label: 'Trạng thái', render: r => `<span class="badge ${SWAP_STATUS[r.status][1]}">${SWAP_STATUS[r.status][0]}</span>${r.handled_by ? `<br><span class="small muted">${esc(r.handled_by)}</span>` : ''}` },
      { label: '', cls: 'right', render: r => r.status === 'pending' && r.from_user === me ? `<button class="btn btn-sm btn-danger" data-cancel="${r.id}">Huỷ</button>` : '' },
    ], { empty: 'Không có phiếu nào' });
  };
  const load = async () => { rows = await api('/ctv/swaps'); paint(); };
  $('#st').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { status = b.dataset.s; paint(); } };
  $('#dir').onchange = e => { dir = e.target.value; paint(); };
  $('#body').addEventListener('click', async e => {
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    if (!(await confirmDialog('Huỷ phiếu đổi ca?', 'Phiếu sẽ bị xoá và ca vẫn thuộc về bạn.', 'Huỷ phiếu', true))) return;
    run(b, async () => { await api(`/ctv/swaps/${b.dataset.cancel}`, { method: 'DELETE' }); toast('Đã huỷ phiếu'); load(); });
  });
  $('#new').onclick = async () => {
    const end = ymd(addDays(new Date(), 45));
    const mine = (await api('/ctv/schedule', { query: { start: todayStr(), end } })).filter(s => shiftState(s).key !== 'done');
    if (!mine.length) return toast('Bạn không có ca sắp tới nào để đổi', 'info');
    modal({
      title: 'Chọn ca muốn đổi',
      body: `<div class="field"><select class="input" id="pick">${mine.map(s => `<option value="${s.id}">${dowOf(s.date)} ${fmtDate(s.date)} · ${s.start}–${s.end} · ${esc(s.position || '')}</option>`).join('')}</select></div>`,
      footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="go">Tiếp tục</button>`,
      onOpen(el, close) { $('#go', el).onclick = () => { const s = mine.find(x => x.id === +$('#pick', el).value); close(); swapDialog(s, load); }; },
    });
  };
  load();
}

/* =========================================================
   6. Cẩm nang (đồng bộ từ Google Sheet)
   ========================================================= */
/* chữ có link gắn trong sheet (⟦chữ|url⟧) + URL ghi thẳng → link bấm được */
const linkify = t => {
  const parts = [];
  const s = String(t ?? '').replace(LINK_RE, (m, label, url) => { parts.push([label, url]); return `\u0000${parts.length - 1}\u0000`; });
  return esc0(s).replace(/(https?:\/\/[^\s<\u0000]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
    .replace(/\u0000(\d+)\u0000/g, (m, k) => { const [label, url] = parts[+k]; return /^https?:\/\//.test(url) ? `<a href="${esc0(url)}" target="_blank" rel="noopener">${esc0(label)}</a>` : esc0(label); });
};
/* bỏ dấu tiếng Việt để tìm "doi lich" cũng ra "Đổi lịch" */
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const words = q => fold(q).split(/\s+/).filter(Boolean);
const matches = (text, ws) => { const t = fold(text); return ws.every(w => t.includes(w)); };
/* tô vàng từ khoá (không phân biệt dấu) trong HTML đã escape */
function mark(html, q) {
  const ws = words(q); if (!ws.length) return html;
  return html.replace(/(<[^>]+>)|([^<]+)/g, (m, tag, text) => {
    if (tag) return tag;
    const f = fold(text); const hits = [];
    ws.forEach(w => { let i = f.indexOf(w); while (i >= 0) { hits.push([i, i + w.length]); i = f.indexOf(w, i + 1); } });
    if (!hits.length) return text;
    hits.sort((a, b) => a[0] - b[0]);
    let out = '', pos = 0;
    hits.forEach(([s, e]) => { if (s < pos) return; out += text.slice(pos, s) + '<mark>' + text.slice(s, e) + '</mark>'; pos = e; });
    return out + text.slice(pos);
  });
}

/* Tách dòng tiêu đề / header / dữ liệu của một tab dạng tài liệu */
const isNum = s => /^\d+([.,]\d+)*\.?$/.test(String(s).trim());
function splitSheet(rows) {
  const filled = r => r.filter(Boolean).length;
  const h = rows.findIndex(r => filled(r) >= 2);
  if (h < 0) return { titles: rows.map(r => r.find(Boolean)), header: null, body: [] };
  const titles = rows.slice(0, h).map(r => r.find(Boolean));
  // dòng đầu tiên bắt đầu bằng số thứ tự là dữ liệu, không phải tiêu đề cột
  if (isNum(rows[h][0])) return { titles, header: rows[h].map(() => ''), body: rows.slice(h) };
  return { titles, header: rows[h], body: rows.slice(h + 1) };
}

/* Bảng giống file sheet: cột nội dung dài tự rộng hơn, giữ xuống dòng như trong sheet */
function sheetTableHtml(header, body, q = '', editable = false) {
  const n = header.length;
  // độ rộng theo chữ hiển thị (ô ⟦Link|url⟧ chỉ hiện chữ "Link", không tính độ dài URL)
  const shown = s => s.replace(LINK_RE, '$1');
  const avg = i => { const v = body.map(r => shown(r[i] || '')).filter(Boolean); return v.length ? v.reduce((a, s) => a + Math.min(s.length, 600), 0) / v.length : 0; };
  const widths = header.map((_, i) => { const a = avg(i); return a > 150 ? 'w-xl' : a > 60 ? 'w-lg' : a > 20 ? 'w-md' : 'w-sm'; });
  const cell = c => {
    if (!c) return '';
    const html = `<div class="hb-cell">${mark(linkify(c), q)}</div>`;
    return c.replace(LINK_RE, '$1').length > 80 ? html + `<button class="btn btn-sm btn-ghost hb-copy" data-copy>${icon('copy')} Sao chép</button>` : html;
  };
  return `<div class="table-wrap hb-wrap"><table class="table hb-table rtable">
    ${header.some(Boolean) ? `<thead><tr>${editable ? '<th class="hb-ed"></th>' : ''}${header.map((c, i) => `<th class="${widths[i]}">${esc(c)}</th>`).join('')}</tr></thead>` : ''}
    <tbody>${body.map((r, bi) => `<tr>${editable ? `<td class="hb-ed"><button class="btn btn-sm btn-ghost" data-hbedit="${bi}" title="Sửa dòng này" aria-label="Sửa dòng">${icon('edit')}</button></td>` : ''}${Array.from({ length: n }, (_, i) => `<td class="${widths[i]}" data-label="${esc(header[i] || '')}">${cell(r[i] || '')}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

async function pageHandbook(v) {
  const head = actions => pageHead('Cẩm nang', 'Quy trình, quy định, script và thông tin tra cứu — tự cập nhật theo Google Sheet.' + (STAFF_ROLES.includes(App.user.role) && !App.user.view_as ? ' Quản trị / sub admin bấm ✎ ở đầu dòng để sửa.' : ''), actions);
  v.innerHTML = head('') + loading();
  const idx = await api('/handbook');
  const tabName = g => (idx.tabs.find(t => t.gid === g) || {}).name || '';
  let gid = store.get('hb_tab');
  if (!idx.tabs.some(t => t.gid === gid)) gid = idx.tabs[0] && idx.tabs[0].gid;
  let parsed = null, limit = 200, q = '', searchSeq = 0, cur = null, off = 0;

  v.innerHTML = head(`<button class="btn" id="hb-toggle">${icon('menu')} <span>Ẩn danh sách mục</span></button>
      <button class="btn" id="hb-refresh">${icon('refresh')} Làm mới</button><a class="btn" href="${esc(idx.sheet_url)}" target="_blank" rel="noopener">Mở Google Sheet</a>`) + `
    <div class="search hb-search">${icon('search')}<input class="input full" id="hb-q" placeholder="Tìm trong cẩm nang (VD: đổi lịch, xin nghỉ…) hoặc nhập SĐT / email học viên" autocomplete="off">
      <button class="btn btn-ghost btn-sm hb-clear" id="hb-clear" hidden aria-label="Xoá tìm kiếm">${icon('x')}</button></div>
    <div class="hb ${store.get('hb_nav') === 'hide' ? 'nav-hidden' : ''}" id="hb">
      <nav class="card hb-nav" id="hb-nav" aria-label="Các mục cẩm nang">${idx.tabs.map(t => `<button data-gid="${t.gid}">${esc(t.name)}</button>`).join('')}</nav>
      <select class="input hb-select" id="hb-select" aria-label="Chọn mục">${idx.tabs.map(t => `<option value="${t.gid}">${esc(t.name)}</option>`).join('')}</select>
      <div class="hb-main">
        <div class="hb-bar"><h2 id="hb-heading"></h2><span class="hb-bar-r"><span class="small muted" id="hb-time"></span>
          <button class="btn btn-sm" id="hb-add" hidden>${icon('plus')} Thêm dòng</button></span></div>
        <div id="hb-note"></div>
        <div class="card" id="hb-body"></div>
      </div>
    </div>`;
  const syncToggle = () => { $('#hb-toggle span').textContent = $('#hb').classList.contains('nav-hidden') ? 'Hiện danh sách mục' : 'Ẩn danh sách mục'; };
  syncToggle();

  /* ----- xem 1 mục: dạng bảng như file ----- */
  const paintTab = () => {
    const { titles, header, body } = parsed;
    const t = titles.filter(Boolean).map(x => `<div class="hb-title">${esc(x)}</div>`).join('');
    if (!header) { $('#hb-body').innerHTML = t ? `<div class="card-pad">${t}</div>` : emptyState('Mục này chưa có nội dung'); return; }
    if (!body.length) { $('#hb-body').innerHTML = emptyState('Mục này chưa có nội dung'); return; }
    $('#hb-body').innerHTML = (t ? `<div class="hb-titles">${t}</div>` : '') + sheetTableHtml(header, body.slice(0, limit), '', !!(cur && cur.editable)) +
      (body.length > limit ? `<div class="hb-more"><span class="muted small">Đang hiện ${limit}/${body.length} dòng</span><button class="btn" data-more>Xem thêm</button></div>` : '');
  };
  const loadTab = async (refresh = false) => {
    $$('#hb-nav button').forEach(b => b.classList.toggle('active', b.dataset.gid === gid));
    $('#hb-select').value = gid; store.set('hb_tab', gid);
    $('#hb-heading').textContent = tabName(gid);
    $('#hb-add').hidden = true; $('#hb-note').innerHTML = ''; cur = null;
    $('#hb-body').innerHTML = '<div class="skel"></div><div class="skel w60"></div><div class="skel"></div>';
    try {
      const d = await api(`/handbook/tab/${gid}`, { query: { refresh: refresh ? 1 : '' } });
      cur = d; parsed = splitSheet(d.rows); limit = 200; off = d.rows.length - parsed.body.length;
      $('#hb-time').textContent = `Cập nhật lúc ${d.fetched_at.slice(11, 16)}` + (d.warning ? ' · đang dùng bản lưu tạm' : '');
      $('#hb-add').hidden = !d.editable;
      $('#hb-note').innerHTML = d.editable ? editNote(d) : '';
      paintTab();
    } catch (e) { $('#hb-body').innerHTML = emptyState(e.message); }
  };

  /* ----- quản trị / sub admin sửa trực tiếp: lưu vào hàng chờ, Apps Script ghi vào Google Sheet trong ~1 phút ----- */
  const editNote = d => [
    d.pending ? `<div class="hb-pending">${icon('clock')} ${d.pending} thay đổi đang chờ ghi vào Google Sheet (khoảng 1 phút)</div>` : '',
    d.script_old ? `<div class="hb-pending warn">${icon('alert')} Apps Script đang chạy là bản cũ nên chưa ghi được vào sheet. Quản trị vào <b>Document → Cẩm nang</b>, sao chép lại code Apps Script, dán đè và chạy lại <b>setup</b>.</div>` : '',
    ...(d.errors || []).map(x => `<div class="hb-pending warn">${icon('alert')} Không ghi được vào sheet (${esc(x.user_name || '')} · ${fmtDT(x.created_at)}): ${esc(x.msg || '')}</div>`),
  ].join('');
  const colLetter = c => { let s = ''; c += 1; while (c) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - m - 1) / 26; } return s; };
  const plain = c => (c || '').replace(LINK_RE, '$1');
  const editRow = (ri, op) => {      // ri: chỉ số trong cur.rows; op: update (sửa ri) | insert (thêm dưới ri)
    const d = cur, src = op === 'update' ? d.rows[ri] : [];
    const width = Math.max(parsed.header ? parsed.header.length : 0, ...d.rows.map(r => r.length));
    const label = j => (parsed.header && parsed.header[j]) || `Cột ${colLetter(d.cols[j] != null ? d.cols[j] : j)}`;
    const init = Array.from({ length: width }, (_, j) => plain(src[j]));
    const where = op === 'insert' && ri >= off ? `Chèn bên dưới dòng: <b>${esc((d.rows[ri].find(Boolean) || '').replace(LINK_RE, '$1').slice(0, 80))}</b>` : '';
    const m = modal({
      title: `${op === 'update' ? 'Sửa dòng' : 'Thêm dòng'} · ${esc(tabName(gid))}`, wide: true,
      body: `<form id="hbe-f">${where ? `<p class="small muted" style="margin-bottom:10px">${where}</p>` : ''}
        ${init.map((v, j) => `<div class="field"><label>${esc(label(j))}</label>
          <textarea class="input full" data-j="${j}" rows="${Math.min(12, Math.max(2, Math.ceil(v.length / 70) + (v.match(/\n/g) || []).length))}">${esc(v)}</textarea>
          ${op === 'update' && (src[j] || '').includes('⟦') ? '<span class="hint">Ô này có link: giữ nguyên chữ được gắn link thì link vẫn còn.</span>' : ''}</div>`).join('')}
        <p class="small muted" style="margin:4px 0 12px">Lưu xong Cẩm nang đổi ngay, Google Sheet tự cập nhật trong khoảng 1 phút.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary">${op === 'update' ? 'Lưu thay đổi' : 'Thêm dòng'}</button>
          ${op === 'update' ? `<button type="button" class="btn" id="hbe-below">${icon('plus')} Thêm dòng bên dưới</button>
            <button type="button" class="btn btn-danger" id="hbe-del" style="margin-left:auto">Xoá dòng</button>` : ''}</div></form>`,
    });
    const f = $('#hbe-f', m.el);
    const dirty = () => $$('textarea', f).some(ta => ta.value.trim() !== init[+ta.dataset.j].trim());
    m.el.addEventListener('click', e => { if (e.target === m.el && dirty()) { e.stopImmediatePropagation(); toast('Bấm Lưu để lưu, hoặc nút ✕ để huỷ', 'info'); } }, true);
    const guardEsc = e => { if (e.key === 'Escape' && dirty()) e.stopImmediatePropagation(); };
    document.addEventListener('keydown', guardEsc, true);
    new MutationObserver((_, o) => { if (!m.el.isConnected) { document.removeEventListener('keydown', guardEsc, true); o.disconnect(); } }).observe(document.body, { childList: true });
    const send = async (o, values) => {
      await api('/admin/handbook/edits', { method: 'POST', body: { gid, op: o, row: d.pos[ri], values } });
      m.close(); toast(o === 'delete' ? 'Đã xoá dòng' : 'Đã lưu · Google Sheet cập nhật trong khoảng 1 phút');
      loadTab();
    };
    f.onsubmit = e => {
      e.preventDefault();
      const values = {};
      $$('textarea', f).forEach(ta => { const j = +ta.dataset.j; if (op === 'insert' ? ta.value.trim() : ta.value.trim() !== init[j].trim()) values[d.cols[j]] = ta.value; });
      run(e.submitter, async () => {
        if (!Object.keys(values).length) { if (op === 'update') { m.close(); return; } throw new Error('Vui lòng nhập nội dung cho dòng mới'); }
        await send(op, values);
      });
    };
    const below = $('#hbe-below', m.el);
    if (below) below.onclick = () => { m.close(); editRow(ri, 'insert'); };
    const del = $('#hbe-del', m.el);
    if (del) del.onclick = async () => {
      if (!(await confirmDialog('Xoá dòng này?', 'Dòng sẽ bị xoá cả trong Google Sheet.', 'Xoá', true))) return;
      run(del, () => send('delete', {}));
    };
  };
  $('#hb-add').onclick = () => { if (!cur) return; if (!cur.rows.length) return toast('Mục trống: thêm nội dung trực tiếp trong Google Sheet', 'info'); editRow(cur.rows.length - 1, 'insert'); };

  /* ----- tìm trên tất cả mục: trình bày theo vai trò của từng mục -----
     show    → hiện sẵn (Script, Template, Kho ticket)
     suggest → gợi ý thu gọn, bấm để xem các bước (Tra cứu nghiệp vụ)
     other   → nội dung liên quan khác, thu gọn */
  const modeOf = g => (idx.tabs.find(t => t.gid === g) || {}).mode || 'other';
  const score = (text, title) => {
    const ws = words(q), ph = fold(q).replace(/\s+/g, ' ').trim(), t = fold(text), tt = fold(title);
    if (!ws.every(w => t.includes(w))) return 0;
    if (tt.includes(ph)) return 4;            // đúng cụm từ ở tiêu đề
    if (ws.every(w => tt.includes(w))) return 3;
    if (t.includes(ph)) return 2;              // đúng cụm từ ở nội dung
    return 1;                                  // chỉ có các từ rời rạc
  };
  // gom dòng nối tiếp (cột đầu trống) vào dòng phía trên — như ô gộp trong sheet
  const blocksOf = body => { const out = []; body.forEach(r => { if (r[0] || !out.length) out.push([]); out[out.length - 1].push(r); }); return out; };
  const avgLen = (body, i) => { const v = body.map(r => r[i]).filter(Boolean); return v.length ? v.reduce((a, s) => a + s.length, 0) / v.length : 0; };
  let state = {};
  const stepName = (tab, mode) => {
    const n = fold(tab);
    if (mode === 'suggest') return { title: 'Các bước xử lý', sub: `Gợi ý từ ${tab} — bấm vào từng tình huống để xem chi tiết` };
    if (n.includes('script')) return { title: 'Script trả lời', sub: tab };
    if (n.includes('template')) return { title: 'Lên ticket (nếu cần)', sub: `Template và kho nhận ticket theo sản phẩm · ${tab}` };
    if (n.includes('ticket')) return { title: 'Ticket', sub: `${tab} — nếu cần lên ticket` };
    return { title: tab, sub: '' };
  };

  function showSection(g) {
    const blocks = blocksOf(g.body).map(rows => ({ rows, s: score(rows.flat().join(' '), rows[0].slice(0, 2).join(' ')) }))
      .filter(b => b.s).sort((a, b) => b.s - a.s);
    if (!blocks.length) return null;
    const strong = blocks.filter(b => b.s >= 2);
    const main = strong.length ? strong : blocks, rest = strong.length ? blocks.filter(b => b.s < 2) : [];
    state[g.gid] = { header: g.header, main, rest, shown: Math.min(3, main.length) };
    return { count: main.length, html: `<div data-sec="${g.gid}">${showTable(g.gid)}</div>` };
  }
  const copyBtn = `<button class="btn btn-sm btn-ghost hb-copy" data-copy>${icon('copy')} Sao chép</button>`;
  const partHtml = (v, forceCopy) => `<div class="hb-part"><div class="hb-cell">${mark(linkify(v), q)}</div>${forceCopy || v.length > 60 ? copyBtn : ''}</div>`;

  /* 1 mục dạng thẻ: tiêu đề + các trường có nhãn (dùng cho Script và nội dung khác) */
  function entryHtml(rows, h) {
    const first = rows[0];
    const ti = isNum(first[0]) && first[1] ? 1 : 0;           // cột STT → lấy cột kế tiếp làm tiêu đề
    const title = first[ti] || '';
    const fields = [];
    rows.forEach((r, ri) => r.forEach((c, i) => { if (c && !(ri === 0 && i <= ti)) fields.push({ label: h[i] || '', v: c, note: /note|ghi chu|luu y/.test(fold(h[i])) }); }));
    return `<div class="hb-entry">
      ${title ? `<div class="hb-entry-title">${isNum(first[0]) && ti ? `<span class="hb-no">${esc(first[0])}</span>` : ''}<span>${mark(esc(title), q)}</span></div>` : ''}
      ${fields.map(f => `<div class="hb-entry-field ${f.note ? 'is-note' : ''}">${f.label ? `<div class="hb-label">${esc(f.label)}</div>` : ''}${partHtml(f.v)}</div>`).join('')}
    </div>`;
  }

  /* Template ticket: mỗi sản phẩm 1 khối — tiêu đề ticket, template theo size lớp, kho nhận ticket */
  function templateHtml(rows, h, khoCols) {
    const issue = rows[0][0] || '';
    const prodCols = h.map((_, i) => i).filter(i => i >= 2 && !khoCols.includes(i));
    const isTitleRow = r => /tieu de/.test(fold(r[1]));
    const prods = prodCols.map(i => {
      const kho = khoCols.includes(i + 1) ? i + 1 : -1;
      const titleRow = rows.find(isTitleRow);
      const sizes = rows.filter(r => !isTitleRow(r) && r[i]).map(r => ({ size: r[1], text: r[i], kho: kho >= 0 ? r[kho] : '' }));
      return { name: h[i], title: titleRow ? titleRow[i] : '', sizes };
    }).filter(p => p.title || p.sizes.length);
    if (!prods.length) return entryHtml(rows, h);
    const [main, ...sub] = issue.split('\n');
    return `<div class="hb-entry">
      <div class="hb-entry-title"><span>${mark(esc(main), q)}</span></div>
      ${sub.length ? `<div class="small muted" style="margin:-4px 0 10px">${esc(sub.join(' ').trim())}</div>` : ''}
      <div class="hb-tpl-grid">${prods.map(p => `<div class="hb-tpl-prod">
        <div class="hb-tpl-name">${esc(p.name)}</div>
        ${p.title ? `<div class="hb-label">Tiêu đề ticket</div>${partHtml(p.title, true)}` : ''}
        ${p.sizes.map(z => `<div class="hb-tpl-size"><div class="hb-label">${z.size ? `Lớp ${esc(z.size)}` : 'Nội dung'}${z.kho ? ` <span class="badge accent">Kho: ${esc(z.kho)}</span>` : ''}</div>${partHtml(z.text, true)}</div>`).join('')}
      </div>`).join('')}</div>
    </div>`;
  }

  function showTable(gid) {
    const st = state[gid];
    const list = st.main.slice(0, st.shown);
    const more = st.main.length - st.shown;
    const h = st.header;
    const khoCols = h.map((_, i) => i).filter(i => /kho ticket/.test(fold(h[i]).replace(/\s+/g, ' ')));
    const body = list.map(bk => khoCols.length ? templateHtml(bk.rows, h, khoCols) : entryHtml(bk.rows, h)).join('');
    return `<div class="hb-entries">${body}</div><div class="hb-group-more">
      ${more > 0 ? `<button class="btn btn-sm" data-showmore="${gid}">Xem thêm ${more} kết quả</button>` : ''}
      ${!more && st.rest.length ? `<button class="btn btn-sm btn-ghost" data-showrest="${gid}">+ ${st.rest.length} kết quả ít liên quan</button>` : ''}</div>`;
  }

  function suggestSection(g) {
    const { header } = g;
    // điền xuống các cột ngắn bị gộp ô (Thời điểm, Sản phẩm, Phân loại…)
    const shortCols = header.map((h, i) => i).filter(i => header[i] && avgLen(g.body, i) <= 25);
    const prev = {};
    const body = g.body.map(r => r.map((c, i) => { if (shortCols.includes(i)) { if (c) prev[i] = c; else c = prev[i] || ''; } return c; }));
    let ti = header.findIndex(h => /chi tiết phân loại|tình huống|vấn đề/i.test(h));
    if (ti < 0) ti = header.findIndex((h, i) => h && !shortCols.includes(i));
    const di = header.findIndex((h, i) => i !== ti && /mô tả/i.test(h));
    const rows = body.map(r => ({ r, s: score(r.join(' '), `${r[ti] || ''} ${di >= 0 ? r[di] || '' : ''}`) })).filter(x => x.s && (r => r[ti] || (di >= 0 && r[di]))(x.r))
      .sort((a, b) => b.s - a.s);
    if (!rows.length) return null;
    state[g.gid] = { rows, ti, di, shortCols, header, shown: Math.min(8, rows.length) };
    return { count: rows.length, html: `<div data-sec="${g.gid}">${suggestList(g.gid)}</div>` };
  }
  function suggestList(gid) {
    const st = state[gid];
    const item = ({ r }) => {
      const badges = st.shortCols.filter(i => i !== st.ti && r[i]).map(i => `<span class="badge" title="${esc(st.header[i])}">${esc(r[i])}</span>`).join('');
      const details = st.header.map((h, i) => ({ h, i, v: r[i] })).filter(x => x.v && x.i !== st.ti && x.i !== st.di && !st.shortCols.includes(x.i));
      return `<details class="hb-sug"><summary>
          <div class="hb-sug-title"><b>${mark(esc(r[st.ti] || r[st.di] || ''), q)}</b>${st.di >= 0 && r[st.di] && r[st.ti] ? `<span class="muted"> — ${mark(esc(r[st.di]), q)}</span>` : ''}</div>
          <div class="hb-sug-badges">${badges}</div></summary>
        <div class="hb-sug-body">${details.map(x => `<div class="hb-sug-field"><div class="hb-label">${esc(x.h || 'Ghi chú')}</div>
          <div class="hb-part"><div class="hb-cell">${mark(linkify(x.v), q)}</div>${x.v.length > 80 ? `<button class="btn btn-sm btn-ghost hb-copy" data-copy>${icon('copy')} Sao chép</button>` : ''}</div></div>`).join('') || '<span class="muted">Không có thêm thông tin</span>'}</div>
      </details>`;
    };
    const more = st.rows.length - st.shown;
    return `<div class="hb-sug-list">${st.rows.slice(0, st.shown).map(item).join('')}</div>
      ${more > 0 ? `<div class="hb-group-more"><button class="btn btn-sm" data-sugmore="${gid}">Xem thêm ${more} gợi ý</button></div>` : ''}`;
  }

  function otherSection(g) {
    const blocks = blocksOf(g.body).map(rows => ({ rows, s: score(rows.flat().join(' '), rows[0].slice(0, 2).join(' ')) })).filter(b => b.s).sort((a, b) => b.s - a.s);
    if (!blocks.length) return null;
    return { count: blocks.length, html: `<div class="hb-entries hb-other-body">${blocks.slice(0, 10).map(b => entryHtml(b.rows, g.header)).join('')}</div>` };
  }

  /* tra cứu học viên: ô tìm kiếm là SĐT / email → hiện thông tin học viên đó */
  const contactKind = s => /@/.test(s) ? 'email' : /^[+\d][\d\s.\-()]*$/.test(s) ? 'phone' : null;
  const normPhone = s => { let d = s.replace(/\D/g, ''); if (d.startsWith('84') && d.length >= 11) d = '0' + d.slice(2); if (d.length === 9) d = '0' + d; return d; };
  const contactReady = s => contactKind(s) === 'email' ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) : normPhone(s).length >= 10;
  const studentHtml = g => {
    const H = g.header.map(h => (h || '').trim());
    const val = (r, i) => ((r[i] || '') + '').trim();
    const cols = H.map((_, i) => i).filter(i => H[i] && g.rows.some(r => val(r, i)));
    const same = cols.filter(i => g.rows.every(r => val(r, i) === val(g.rows[0], i)));
    const seen = new Set(), fixed = same.filter(i => { const k = H[i] + '|' + val(g.rows[0], i); if (seen.has(k)) return false; seen.add(k); return true; });
    const vary = cols.filter(i => !same.includes(i));
    return `<section class="hb-step hb-student"><div class="hb-step-head"><span class="hb-step-no">${icon('users')}</span>
        <div><h3>Thông tin học viên</h3><div class="small muted">Sheet ${esc(g.tab)} · ${g.rows.length}${g.more ? '+' : ''} dòng khớp</div></div>
        <button class="btn btn-sm btn-ghost" data-open="${g.gid}">Mở sheet ${icon('chevR')}</button></div>
      <div class="hb-step-body"><dl class="kv">${fixed.map(i => `<dt>${esc(H[i])}</dt><dd>${linkify(val(g.rows[0], i))}</dd>`).join('')}</dl>
        ${vary.length ? `<div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr>${vary.map(i => `<th>${esc(H[i])}</th>`).join('')}</tr></thead>
          <tbody>${g.rows.map(r => `<tr>${vary.map(i => `<td>${linkify(val(r, i))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}</div></section>`;
  };
  const lookup = async () => {
    const seq = ++searchSeq;
    $$('#hb-nav button').forEach(b => b.classList.remove('active'));
    $('#hb-heading').textContent = `Tra cứu học viên: ${q}`; $('#hb-time').textContent = '';
    if (!contactReady(q)) { $('#hb-body').innerHTML = emptyState(contactKind(q) === 'email' ? 'Nhập đủ địa chỉ email để tra cứu học viên' : 'Nhập đủ số điện thoại để tra cứu học viên (có hoặc không có 0 / 84 / +84 đầu đều được)'); return; }
    $('#hb-body').innerHTML = '<div class="skel"></div><div class="skel w60"></div>';
    let res;
    try { res = await api('/handbook/lookup', { query: { q } }); } catch (e) { if (seq === searchSeq) $('#hb-body').innerHTML = emptyState(e.message); return; }
    if (seq !== searchSeq) return;
    $('#hb-body').innerHTML = res.results.length ? res.results.map(studentHtml).join('')
      : emptyState(`Không tìm thấy học viên có ${res.type === 'email' ? 'email' : 'số điện thoại'} này`);
  };

  const search = async () => {
    if (contactKind(q)) return lookup();
    const seq = ++searchSeq;
    $$('#hb-nav button').forEach(b => b.classList.remove('active'));
    $('#hb-heading').textContent = `Kết quả cho “${q}”`; $('#hb-time').textContent = '';
    $('#hb-body').innerHTML = '<div class="skel"></div><div class="skel w60"></div><div class="skel"></div>';
    let res;
    try { res = await api('/handbook/search', { query: { q } }); } catch (e) { if (seq === searchSeq) $('#hb-body').innerHTML = emptyState(e.message); return; }
    if (seq !== searchSeq) return; // đã có lượt tìm mới hơn
    state = {};
    const secs = { show: [], suggest: [], other: [] };
    res.forEach(g => {
      const sp = splitSheet(g.rows); if (!sp.header) return;
      const mode = modeOf(g.gid);
      const gg = { ...g, header: sp.header, body: sp.body };
      const out = mode === 'show' ? showSection(gg) : mode === 'suggest' ? suggestSection(gg) : otherSection(gg);
      if (out) secs[mode in secs ? mode : 'other'].push({ ...g, ...out });
    });
    const all = [...secs.show, ...secs.suggest, ...secs.other];
    if (!all.length) { $('#hb-body').innerHTML = emptyState(`Không tìm thấy nội dung nào cho “${q}”`); return; }
    $('#hb-time').textContent = '';
    const steps = [...secs.show.map(x => ({ ...x, mode: 'show' })), ...secs.suggest.map(x => ({ ...x, mode: 'suggest' }))];
    const stepHead = (x, i) => { const nm = stepName(x.tab, x.mode); return `<div class="hb-step-head"><span class="hb-step-no">${i + 1}</span>
      <div><h3>${esc(nm.title)} <span class="badge">${x.count}</span></h3>${nm.sub ? `<div class="small muted">${esc(nm.sub)}</div>` : ''}</div>
      <button class="btn btn-sm btn-ghost" data-open="${x.gid}">Mở sheet ${icon('chevR')}</button></div>`; };
    $('#hb-body').innerHTML = `
      ${steps.map((x, i) => `<section class="hb-step" id="sec-${x.gid}">${stepHead(x, i)}<div class="hb-step-body">${x.html}</div></section>`).join('')}
      ${secs.other.length ? `<section class="hb-step hb-step-other"><div class="hb-step-head"><span class="hb-step-no">+</span><div><h3>Nội dung liên quan khác</h3><div class="small muted">Bấm để mở</div></div></div>
        ${secs.other.map(s => `<details class="hb-other" id="sec-${s.gid}"><summary><b>${esc(s.tab)}</b> <span class="badge">${s.count}</span></summary>${s.html}</details>`).join('')}</section>` : ''}`;
  };

  let timer;
  $('#hb-q').oninput = e => {
    q = e.target.value.trim(); $('#hb-clear').hidden = !q;
    clearTimeout(timer);
    if (q.length >= 2) timer = setTimeout(search, 350);
    else if (!q) { searchSeq++; loadTab(); }
  };
  $('#hb-q').onkeydown = e => { if (e.key === 'Enter' && q.length >= 2) { clearTimeout(timer); search(); } if (e.key === 'Escape') $('#hb-clear').click(); };
  $('#hb-clear').onclick = () => { $('#hb-q').value = ''; q = ''; $('#hb-clear').hidden = true; searchSeq++; loadTab(); $('#hb-q').focus(); };
  const openTab = g => { $('#hb-q').value = ''; q = ''; $('#hb-clear').hidden = true; searchSeq++; gid = g; loadTab(); window.scrollTo(0, 0); };
  $('#hb-nav').onclick = e => { const b = e.target.closest('[data-gid]'); if (b) openTab(b.dataset.gid); };
  $('#hb-select').onchange = e => openTab(e.target.value);
  $('#hb-toggle').onclick = () => { const h = $('#hb').classList.toggle('nav-hidden'); store.set('hb_nav', h ? 'hide' : 'show'); syncToggle(); };
  $('#hb-refresh').onclick = e => run(e.currentTarget, () => (q.length >= 2 ? search() : loadTab(true)));
  $('#hb-body').onclick = e => {
    const t = e.target;
    const c = t.closest('[data-copy]'), o = t.closest('[data-open]'), m = t.closest('[data-more]'), j = t.closest('[data-jump]');
    const sm = t.closest('[data-showmore]'), sr = t.closest('[data-showrest]'), gm = t.closest('[data-sugmore]');
    if (c) { e.preventDefault(); navigator.clipboard.writeText(c.previousElementSibling.innerText).then(() => toast('Đã sao chép'), () => toast('Trình duyệt chặn sao chép', 'error')); }
    if (o) openTab(o.dataset.open);
    if (m) { limit += 200; paintTab(); }
    const ed = e.target.closest('[data-hbedit]');
    if (ed && cur && cur.editable) editRow(off + +ed.dataset.hbedit, 'update');
    if (j) { const el = $(`#sec-${j.dataset.jump}`); if (el) { if (el.tagName === 'DETAILS') el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }
    if (sm) { const st = state[sm.dataset.showmore]; st.shown = st.main.length; $(`[data-sec="${sm.dataset.showmore}"]`).innerHTML = showTable(sm.dataset.showmore); }
    if (sr) { const st = state[sr.dataset.showrest]; st.main = st.main.concat(st.rest); st.rest = []; st.shown = st.main.length; $(`[data-sec="${sr.dataset.showrest}"]`).innerHTML = showTable(sr.dataset.showrest); }
    if (gm) { const st = state[gm.dataset.sugmore]; st.shown = st.rows.length; $(`[data-sec="${gm.dataset.sugmore}"]`).innerHTML = suggestList(gm.dataset.sugmore); }
  };
  if (idx.warning) toast('Không kết nối được Google Sheet, đang hiển thị bản lưu tạm', 'info');
  if (gid) loadTab(); else $('#hb-body').innerHTML = emptyState('Chưa có mục nào');
}

/* =========================================================
   6b. Thao tác ở CRM — video hướng dẫn từ Google Drive
   ========================================================= */
async function pageCRM(v) {
  const desc = 'Video hướng dẫn thao tác trên CRM. Chọn một video để xem ngay tại đây.';
  const head = actions => pageHead('Thao tác ở CRM', desc, actions);
  v.innerHTML = head('') + loading();
  let d = await api('/crm-videos');
  let cur = store.get('crm_video'), q = '';
  const all = () => d.groups.flatMap(g => g.items.map(it => ({ ...it, group: g.title })));
  const kindIcon = k => icon(k === 'video' ? 'play' : 'file');

  v.innerHTML = head(`<button class="btn" id="crm-refresh">${icon('refresh')} Làm mới</button>`) + `
    <div class="crm">
      <div class="crm-side card">
        <div class="search crm-search">${icon('search')}<input class="input full" id="crm-q" placeholder="Tìm video (VD: đặt lịch, chứng chỉ…)" autocomplete="off"></div>
        <div id="crm-list" class="crm-list"></div>
      </div>
      <div class="crm-main"><div class="card" id="crm-player"></div></div>
    </div>`;

  const paintList = () => {
    const ws = words(q);
    const groups = d.groups.map(g => ({ ...g, items: g.items.filter(it => !ws.length || matches(`${it.title} ${g.title}`, ws)) }))
      .filter(g => g.items.length || (g.error && !ws.length));
    $('#crm-list').innerHTML = groups.length ? groups.map(g => `<div class="crm-group">
        ${d.groups.length > 1 || g.title !== 'Video hướng dẫn' ? `<div class="crm-group-h">${esc(g.title)} <span class="badge">${g.items.length}</span></div>` : ''}
        ${g.error ? `<div class="small" style="padding:6px 12px;color:var(--red)">${esc(g.error)}</div>` : ''}
        ${g.items.map(it => `<button class="crm-item ${it.id === cur ? 'active' : ''}" data-id="${it.id}">${kindIcon(it.kind)}<span>${mark(esc(it.title), q)}</span></button>`).join('')}
      </div>`).join('')
      : emptyState(d.groups.length ? `Không có video nào chứa “${q}”` : 'Quản lý chưa thêm video hướng dẫn nào');
  };
  const paintPlayer = () => {
    const it = all().find(x => x.id === cur);
    if (!it) { $('#crm-player').innerHTML = `<div class="crm-empty">${icon('video')}<p class="muted">${all().length ? 'Chọn một video bên trái để xem' : 'Chưa có video nào'}</p></div>`; return; }
    $('#crm-player').innerHTML = `<div class="crm-frame"><iframe src="https://drive.google.com/file/d/${encodeURIComponent(it.id)}/preview" allow="autoplay; fullscreen" allowfullscreen title="${esc(it.title)}"></iframe></div>
      <div class="crm-cap"><div><b>${esc(it.title)}</b>${it.group && it.group !== 'Video hướng dẫn' ? `<div class="small muted">${esc(it.group)}</div>` : ''}</div>
        <a class="btn btn-sm" href="https://drive.google.com/file/d/${encodeURIComponent(it.id)}/view" target="_blank" rel="noopener">${icon('external')} Mở trên Drive</a></div>`;
  };
  const select = id => {
    cur = id; store.set('crm_video', id);
    $$('#crm-list .crm-item').forEach(b => b.classList.toggle('active', b.dataset.id === id));
    paintPlayer();
    if (matchMedia('(max-width: 860px)').matches) $('#crm-player').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  if (!all().some(x => x.id === cur)) cur = (all().find(x => x.kind === 'video') || all()[0] || {}).id;
  paintList(); paintPlayer();
  $('#crm-list').onclick = e => { const b = e.target.closest('[data-id]'); if (b) select(b.dataset.id); };
  $('#crm-q').oninput = e => { q = e.target.value.trim(); paintList(); };
  $('#crm-refresh').onclick = e => run(e.currentTarget, async () => { d = await api('/crm-videos', { query: { refresh: 1 } }); paintList(); paintPlayer(); toast('Đã cập nhật danh sách video'); });
}

/* =========================================================
   6c. Video hướng dẫn PH thao tác — từ kênh YouTube, xem trước + sao chép link gửi PH
   ========================================================= */
async function pagePH(v) {
  const desc = 'Video hướng dẫn phụ huynh / học viên thao tác. Xem trước rồi bấm “Sao chép link” để gửi cho PH.';
  const head = actions => pageHead('Video hướng dẫn PH', desc, actions);
  v.innerHTML = head('') + loading();
  let d = await api('/ph-videos');
  let cur = store.get('ph_video'), q = '';
  const all = () => d.groups.flatMap(g => g.items.map(it => ({ ...it, group: g.title })));
  const copy = (text, msg) => navigator.clipboard.writeText(text).then(() => toast(msg), () => toast('Trình duyệt chặn sao chép', 'error'));

  v.innerHTML = head(`<button class="btn" id="ph-refresh">${icon('refresh')} Làm mới</button>`) + `
    <div class="crm">
      <div class="crm-side card">
        <div class="search crm-search">${icon('search')}<input class="input full" id="ph-q" placeholder="Tìm video (VD: xin nghỉ, đặt lịch…)" autocomplete="off"></div>
        <div id="ph-list" class="crm-list"></div>
      </div>
      <div class="crm-main"><div class="card" id="ph-player"></div></div>
    </div>`;

  const paintList = () => {
    const ws = words(q);
    const groups = d.groups.map(g => ({ ...g, items: g.items.filter(it => !ws.length || matches(`${it.title} ${g.title}`, ws)) })).filter(g => g.items.length);
    $('#ph-list').innerHTML = d.error ? emptyState(d.error)
      : groups.length ? groups.map(g => `<div class="crm-group">
        ${d.groups.length > 1 ? `<div class="crm-group-h">${esc(g.title)} <span class="badge">${g.items.length}</span></div>` : ''}
        ${g.items.map(it => `<div class="ph-row"><button class="crm-item ${it.id === cur ? 'active' : ''}" data-id="${it.id}" title="${esc(it.title)}">${icon('play')}<span>${mark(esc(it.short), q)}</span></button>
          <button class="btn btn-icon btn-ghost ph-copy" data-copy="${it.id}" title="Sao chép link" aria-label="Sao chép link ${esc(it.short)}">${icon('copy')}</button></div>`).join('')}
      </div>`).join('')
      : emptyState(d.groups.length ? `Không có video nào chứa “${q}”` : 'Kênh chưa có video nào');
  };
  const paintPlayer = () => {
    const it = all().find(x => x.id === cur);
    if (!it) { $('#ph-player').innerHTML = `<div class="crm-empty">${icon('video')}<p class="muted">${all().length ? 'Chọn một video bên trái để xem' : 'Chưa có video nào'}</p></div>`; return; }
    $('#ph-player').innerHTML = `<div class="crm-frame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(it.id)}?rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="${esc(it.title)}"></iframe></div>
      <div class="crm-cap"><div style="min-width:0"><b>${esc(it.short)}</b><div class="small muted">${esc(it.group)} · <a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.url)}</a></div></div>
        <div class="actions"><button class="btn btn-sm btn-primary" id="ph-c1">${icon('copy')} Sao chép link</button>
          <button class="btn btn-sm" id="ph-c2" title="Sao chép tiêu đề + link để dán vào tin nhắn">${icon('copy')} Kèm tiêu đề</button>
          <a class="btn btn-sm" href="${esc(it.url)}" target="_blank" rel="noopener">${icon('external')} YouTube</a></div></div>`;
    $('#ph-c1').onclick = () => copy(it.url, 'Đã sao chép link video');
    $('#ph-c2').onclick = () => copy(`${it.short}: ${it.url}`, 'Đã sao chép tiêu đề + link');
  };
  const select = id => {
    cur = id; store.set('ph_video', id);
    $$('#ph-list .crm-item').forEach(b => b.classList.toggle('active', b.dataset.id === id));
    paintPlayer();
    if (matchMedia('(max-width: 860px)').matches) $('#ph-player').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  if (!all().some(x => x.id === cur)) cur = (all()[0] || {}).id;
  paintList(); paintPlayer();
  if (d.warning) toast('Không kết nối được YouTube, đang hiển thị bản lưu tạm', 'info');
  $('#ph-list').onclick = e => {
    const c = e.target.closest('[data-copy]');
    if (c) { const it = all().find(x => x.id === c.dataset.copy); if (it) copy(it.url, `Đã sao chép link: ${it.short}`); return; }
    const b = e.target.closest('[data-id]'); if (b) select(b.dataset.id);
  };
  $('#ph-q').oninput = e => { q = e.target.value.trim(); paintList(); };
  $('#ph-refresh').onclick = e => run(e.currentTarget, async () => { d = await api('/ph-videos', { query: { refresh: 1 } }); paintList(); paintPlayer(); toast('Đã cập nhật danh sách video'); });
}

/* =========================================================
   6d. Tài liệu — các tab quản lý tự thêm (link YouTube / Google Drive / Docs)
   ========================================================= */
async function pageDocs(v) {
  const desc = 'Tài liệu, video hướng dẫn do quản lý chia sẻ. Chọn tab để xem ngay tại đây.';
  const head = actions => pageHead('Document', desc, actions);
  v.innerHTML = head('') + loading();
  const tabs = await api('/docs');
  if (!tabs.length) { v.innerHTML = head('') + `<div class="card">${emptyState('Quản lý chưa thêm tài liệu nào')}</div>`; return; }
  let tid = store.get('doc_tab'), d = null, cur = null, q = '';
  if (!tabs.some(t => t.id === tid)) tid = tabs[0].id;
  const copy = (text, msg) => navigator.clipboard.writeText(text).then(() => toast(msg), () => toast('Trình duyệt chặn sao chép', 'error'));
  const all = () => d.groups.flatMap(g => g.items.map(it => ({ ...it, group: g.title })));

  v.innerHTML = head(`<button class="btn" id="doc-refresh">${icon('refresh')} Làm mới</button>`) + `
    <div class="doc-tabs" role="tablist">${tabs.map(t => `<button role="tab" data-tab="${t.id}">${esc(t.name)}</button>`).join('')}</div>
    <div id="doc-body"></div>`;

  const player = it => !it ? `<div class="crm-empty">${icon('video')}<p class="muted">${all().length ? 'Chọn một mục bên trái để xem' : 'Chưa có nội dung'}</p></div>`
    : `<div class="crm-frame ${it.kind === 'doc' ? 'doc-frame' : ''}"><iframe src="${esc(it.embed)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="${esc(it.title)}"></iframe></div>
      <div class="crm-cap"><div style="min-width:0"><b>${esc(it.title)}</b>${it.group && it.group !== it.title ? `<div class="small muted">${esc(it.group)}</div>` : ''}</div>
        <div class="actions">${it.copy ? `<button class="btn btn-sm" data-copylink="${esc(it.open)}">${icon('copy')} Sao chép link</button>` : ''}
          <a class="btn btn-sm" href="${esc(it.open)}" target="_blank" rel="noopener">${icon('external')} Mở trong tab mới</a></div></div>`;
  const paintList = () => {
    const ws = words(q);
    const groups = d.groups.map(g => ({ ...g, items: g.items.filter(it => !ws.length || matches(`${it.title} ${g.title}`, ws)) })).filter(g => g.items.length);
    $('#doc-list').innerHTML = groups.length ? groups.map(g => `<div class="crm-group">
        ${g.title && d.groups.length > 1 ? `<div class="crm-group-h">${esc(g.title)} <span class="badge">${g.items.length}</span></div>` : ''}
        ${g.items.map(it => `<button class="crm-item ${it.id === cur ? 'active' : ''}" data-id="${esc(it.id)}">${icon(it.kind === 'video' ? 'play' : 'file')}<span>${mark(esc(it.title), q)}</span></button>`).join('')}
      </div>`).join('') : emptyState(q ? `Không có mục nào chứa “${q}”` : 'Chưa có nội dung');
  };
  /* tab trong file Cẩm nang: bảng + ô tìm (VD tra thông tin GV) */
  let tlimit = 200;
  // mỗi tab có thể gồm nhiều bảng đặt cạnh nhau (VD GV nước ngoài | GV Việt Nam) → hiện từng bảng, tìm trong từng dòng của bảng
  const paintRows = () => {
    const ws = words(q), blocks = d.table.blocks || [];
    const total = blocks.reduce((a, b) => a + b.rows.length, 0);
    const shown = blocks.map(b => ({ ...b, list: ws.length ? b.rows.filter(r => matches(r.join(' ').replace(LINK_RE, '$1'), ws)) : b.rows })).filter(b => b.list.length);
    const hits = shown.reduce((a, b) => a + b.list.length, 0);
    $('#doc-table').innerHTML = !total ? `<div class="card">${emptyState('Tab này chưa có nội dung')}</div>`
      : !hits ? `<div class="card">${emptyState(`Không có dòng nào chứa “${q}”`)}</div>`
      : shown.map(b => `<div class="card" style="margin-bottom:14px">
          ${b.title || shown.length > 1 ? `<div class="card-head"><h2>${esc(b.title || 'Bảng')}</h2><span class="badge">${ws.length ? `${b.list.length} khớp` : `${b.rows.length} dòng`}</span></div>` : ''}
          ${sheetTableHtml(b.header, b.list.slice(0, tlimit))}
          ${b.list.length > tlimit ? `<div class="hb-more"><span class="muted small">Đang hiện ${tlimit}/${b.list.length} dòng</span><button class="btn" data-tmore>Xem thêm</button></div>` : ''}</div>`).join('');
    $('#doc-count').textContent = ws.length ? `${hits} dòng khớp` : `${total} dòng · cập nhật lúc ${d.table.fetched_at.slice(11, 16)}`;
  };
  const paintTable = () => {
    tlimit = 200;
    $('#doc-body').innerHTML = `<div class="search hb-search">${icon('search')}<input class="input full" id="doc-tq" placeholder="Tìm theo tên, mã… (VD: Melanie, TC015145 — gõ không dấu cũng được)" autocomplete="off" value="${esc(q)}"><span class="search-meta" id="doc-count"></span></div>
      <div id="doc-table"></div>`;
    paintRows();
    let timer;
    $('#doc-tq').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); tlimit = 200; paintRows(); }, 150); };
  };
  /* tab TK Milo: tra học viên đã bàn giao chưa, đã vào file VH chưa, tài khoản được tạo là gì */
  const MILO_ST = { granted: 'green', created: 'blue', in_vh: 'amber', handed: 'amber', none: 'red' };
  const miloCard = s => {
    const yes = t => `<span class="badge green">✓</span> ${t}`, no = t => `<span class="muted">${t}</span>`;
    // mỗi lần bàn giao: tóm tắt (lúc nào, ai bàn giao, team…) + bấm xem đủ mọi cột có dữ liệu của dòng gốc
    const handover = list => list.length ? list.map(r => `<div style="margin-bottom:6px"><span class="badge green">✓</span> <b>dòng ${r.row}</b>
        ${(r.summary || []).map(([k, v]) => `<span class="small"> · ${esc(k)}: <b>${esc(v)}</b></span>`).join('')}
        ${(r.fields || []).length ? `<details style="margin-top:4px"><summary class="small" style="cursor:pointer">Xem đầy đủ ${r.fields.length} cột</summary>
          <div class="table-wrap" style="margin-top:6px"><table class="table"><tbody>${r.fields.map(([k, v]) => `<tr><td class="small muted nowrap" style="width:1%">${esc(k)}</td><td class="small" style="word-break:break-word">${esc(v)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}</div>`).join('') : no('Không thấy');
    const s1 = handover(s.s1), s2 = handover(s.s2);
    const cp = v => v ? `<b class="mono">${esc(v)}</b> <button class="btn btn-sm btn-ghost" data-copyval="${esc(v)}" title="Sao chép">${icon('copy')}</button>` : '<span class="muted">—</span>';
    const vh = s.vh.length ? s.vh.map(r => `<dl class="kv" style="margin-top:6px">
        <dt>Dòng</dt><dd>${r.row}${r.name ? ` · ${esc(r.name)}` : ''}${r.paid ? ` · TT ${esc(r.paid)}` : ''}</dd>
        <dt>Username</dt><dd>${cp(r.username)}</dd>
        <dt>Password</dt><dd>${cp(r.password)}</dd>
        <dt>Cấp tài khoản</dt><dd>${r.granted ? '<span class="badge green">Đã tích</span>' : '<span class="badge amber">Chưa tích</span>'}</dd>
        <dt>Mail</dt><dd>${r.mail ? esc(r.mail) : '<span class="muted">—</span>'}</dd></dl>`).join('<hr style="border:0;border-top:1px solid var(--border);margin:8px 0">') : no('Chưa có trong file VH');
    // mail hộp mail chung đã gửi tới học viên: bấm để xem, trong đó có nút sao chép ảnh chụp mail
    const mails = (s.mails || []).length ? s.mails.map(m => `<div class="mm-item"><button type="button" class="mm-row" data-mail="${esc(m.id)}">${icon('mail')}
        <span class="small muted nowrap">${m.at.slice(11, 16)} ${fmtDate(m.at.slice(0, 10))}</span> <b>${esc(m.subject || '(không tiêu đề)')}</b></button><div class="mm-view" hidden></div></div>`).join('')
      : no('Không thấy mail đã gửi tới email này');
    return `<div class="card" style="margin-bottom:12px">
      <div class="card-head"><h2>${esc(s.name || '(không tên)')}</h2><span class="badge ${MILO_ST[s.status]}">${esc(s.status_label)}</span></div>
      <div class="card-pad"><div class="small muted" style="margin-bottom:10px">${[...s.emails, ...s.phones].map(esc).join(' · ') || '—'}</div>
        <dl class="kv"><dt>Bàn giao (ICC – Format)</dt><dd>${s1}</dd><dt>Bàn giao (data_handover)</dt><dd>${s2}</dd><dt>File VH (tạo TK)</dt><dd>${vh}</dd>
          <dt>Mail đã gửi</dt><dd>${mails}</dd></dl></div></div>`;
  };
  /* xem mail đã gửi trong iframe (sandbox: không chạy script của mail) + chụp thành ảnh PNG để CTV dán vào Zalo / Messenger */
  const mailDoc = m => {
    const row = (k, v) => v ? `<div><span class="k">${k}:</span> ${esc(v)}</div>` : '';
    const imgs = m.atts.filter(a => a.data).map(a => `<img src="data:${esc(a.type)};base64,${a.data}" alt="${esc(a.name)}">`).join('');
    const files = m.atts.filter(a => !a.data).map(a => `<span class="f">📎 ${esc(a.name)}</span>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
      html,body{margin:0;background:#fff;color:#202124;font:14px/1.5 Arial,Helvetica,sans-serif}
      #mm-shot{background:#fff;display:flow-root}
      .mm-h{padding:16px 20px 12px;border-bottom:1px solid #e3e3e3}.mm-s{font-size:19px;margin:0 0 8px;font-weight:600}
      .mm-m{font-size:12.5px;color:#5f6368;line-height:1.6;word-break:break-word}.mm-m .k{color:#202124}
      .mm-b{padding:16px 20px;overflow-wrap:anywhere}.mm-b img{max-width:100%;height:auto}
      .mm-a{padding:0 20px 16px}.mm-a img{max-width:100%;display:block;margin:8px 0;border:1px solid #e3e3e3}
      .mm-a .f{display:inline-block;margin:4px 8px 0 0;padding:4px 8px;border:1px solid #e3e3e3;border-radius:6px;font-size:12.5px}
    </style></head><body><div id="mm-shot"><div class="mm-h"><div class="mm-s">${esc(m.subject || '(không tiêu đề)')}</div><div class="mm-m">
      ${row('Từ', m.from)}${row('Tới', m.to)}${row('Cc', m.cc)}${row('Lúc', `${m.at.slice(11, 16)} ${fmtDate(m.at.slice(0, 10))}`)}</div></div>
      <div class="mm-b">${m.html}</div>${imgs || files ? `<div class="mm-a">${imgs}${files}</div>` : ''}</div></body></html>`;
  };
  const fitFrame = f => { try { f.style.height = f.contentDocument.documentElement.scrollHeight + 'px'; } catch (e) { /* bỏ qua */ } };
  const loadShot = () => window.html2canvas ? Promise.resolve() : new Promise((ok, no) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
    sc.onload = ok; sc.onerror = () => no(new Error('Không tải được công cụ chụp ảnh, thử lại'));
    document.head.appendChild(sc);
  });
  const shotMail = async f => {
    await loadShot();
    const doc = f.contentDocument, el = doc.getElementById('mm-shot');
    const c = await window.html2canvas(el, { useCORS: true, backgroundColor: '#ffffff', scale: 2, logging: false,
      windowWidth: doc.documentElement.scrollWidth, windowHeight: doc.documentElement.scrollHeight });
    return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Không tạo được ảnh')), 'image/png'));
  };
  const saveBlob = (b, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const mailAction = async (btn, kind) => {
    const box = btn.closest('.mm-view'), f = $('iframe', box), m = box._mail;
    const name = `mail-${(m.to.match(/[\w.+'-]+@[\w.-]+/) || ['hoc-vien'])[0]}-${m.at.slice(0, 10)}.png`;
    btn.disabled = true;
    try {
      if (kind === 'copy') {
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('Trình duyệt không cho sao chép ảnh — dùng nút Tải ảnh');
        // truyền Promise vào ClipboardItem để Safari vẫn coi là thao tác của người dùng
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': shotMail(f) })]);
        toast('Đã sao chép ảnh mail — dán (Ctrl+V) vào Zalo / Messenger');
      } else {
        saveBlob(await shotMail(f), name);
        toast('Đã tải ảnh mail');
      }
    } catch (er) {
      toast(/NotAllowed|denied/i.test(`${er.name} ${er.message}`) ? 'Trình duyệt chặn sao chép ảnh — dùng nút Tải ảnh' : er.message || 'Không chụp được ảnh', 'error');
    } finally { btn.disabled = false; }
  };
  const openMail = async btn => {
    const box = btn.nextElementSibling;
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false;
    if (box._mail) return;
    box.innerHTML = loading();
    try {
      const m = box._mail = await api(`/milo/mail/${encodeURIComponent(btn.dataset.mail)}`);
      box.innerHTML = `<div class="mm-tools"><button type="button" class="btn btn-sm btn-primary" data-mailshot="copy">${icon('copy')} Sao chép ảnh</button>
        <button type="button" class="btn btn-sm" data-mailshot="save">${icon('download')} Tải ảnh</button></div>
        <iframe class="mm-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" title="Nội dung mail"></iframe>`;
      const f = $('iframe', box);
      f.onload = () => { fitFrame(f); setTimeout(() => fitFrame(f), 600); };
      f.srcdoc = mailDoc(m);
    } catch (er) { box._mail = null; box.innerHTML = `<div class="small muted">${esc(er.message)}</div>`; }
  };
  const paintMilo = () => {
    $('#doc-body').innerHTML = `<div class="search hb-search">${icon('search')}<input class="input full" id="milo-q" placeholder="Tìm học viên Milo theo tên, email hoặc SĐT (gõ không dấu cũng được, ít nhất 2 ký tự)" autocomplete="off" value="${esc(q)}"><span class="search-meta" id="milo-count">${d.ready ? `Cập nhật ${d.data_at.slice(11, 16)} ${fmtDate(d.data_at.slice(0, 10)).slice(0, 5)}${d.partial ? ' · đang tải lịch sử lần đầu' : ''}` : 'Đang chờ dữ liệu từ Google Sheet…'}</span></div>
      <div id="milo-res"></div>`;
    let timer, seq = 0;
    const go = async () => {
      const my = ++seq, text = q;
      if (text.length < 2) { $('#milo-res').innerHTML = ''; return; }
      $('#milo-res').innerHTML = loading();
      const r = await api('/milo/search', { query: { q: text } }).catch(e => ({ error: e.message }));
      if (my !== seq) return;
      if (r.error) { $('#milo-res').innerHTML = `<div class="card">${emptyState(r.error)}</div>`; return; }
      if (!r.ready) { $('#milo-res').innerHTML = `<div class="card">${emptyState('Portal chưa nhận được dữ liệu Milo, thử lại sau vài phút')}</div>`; return; }
      $('#milo-res').innerHTML = r.students.length
        ? r.students.map(miloCard).join('') + (r.more ? '<p class="small muted">Còn nữa — gõ cụ thể hơn để thu hẹp</p>' : '')
        : `<div class="card">${emptyState(r.partial ? `Chưa thấy “${text}” — portal đang tải lịch sử lần đầu, các dòng mới nhất chưa về. Thử lại sau vài phút.` : `Không thấy học viên nào khớp “${text}” trong 2 file bàn giao và file VH`)}</div>`;
    };
    $('#milo-q').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); go(); }, 300); };
    $('#milo-q').focus();
    go();
  };
  const paint = () => {
    const body = $('#doc-body');
    if (d.error) { body.innerHTML = `<div class="card">${emptyState(d.error)}</div>`; return; }
    if (d.milo) { paintMilo(); return; }
    if (d.table) { paintTable(); return; }
    if (d.single) { body.innerHTML = `<div class="card doc-single">${player(all()[0])}</div>`; return; }
    if (!all().some(x => x.id === cur)) cur = (all().find(x => x.kind === 'video') || all()[0] || {}).id;
    body.innerHTML = `<div class="crm">
      <div class="crm-side card"><div class="search crm-search">${icon('search')}<input class="input full" id="doc-q" placeholder="Tìm trong tab này" autocomplete="off" value="${esc(q)}"></div><div id="doc-list" class="crm-list"></div></div>
      <div class="crm-main"><div class="card" id="doc-player">${player(all().find(x => x.id === cur))}</div></div></div>`;
    paintList();
    $('#doc-q').oninput = e => { q = e.target.value.trim(); paintList(); };
    $('#doc-list').onclick = e => {
      const b = e.target.closest('[data-id]'); if (!b) return;
      cur = b.dataset.id; store.set(`doc_item_${tid}`, cur);
      $$('#doc-list .crm-item').forEach(x => x.classList.toggle('active', x.dataset.id === cur));
      $('#doc-player').innerHTML = player(all().find(x => x.id === cur));
      if (matchMedia('(max-width: 860px)').matches) $('#doc-player').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  };
  const load = async refresh => {
    $$('.doc-tabs [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tid));
    if (!refresh) $('#doc-body').innerHTML = loading();
    const want = tid, r = await api(`/docs/${tid}`, { query: { refresh: refresh ? 1 : '' } });
    if (want !== tid) return;  // đã chuyển tab khác trong lúc tải
    d = r; if (!refresh) { cur = store.get(`doc_item_${tid}`); q = ''; }
    paint();
    if (d.warning) toast('Không tải được bản mới nhất, đang hiển thị bản lưu tạm', 'info');
  };
  $('.doc-tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (!b || b.dataset.tab === tid) return; tid = b.dataset.tab; store.set('doc_tab', tid); load(false).catch(er => { $('#doc-body').innerHTML = `<div class="card">${emptyState(er.message)}</div>`; }); };
  $('#doc-body').addEventListener('click', e => {
    const c = e.target.closest('[data-copylink]'); if (c) copy(c.dataset.copylink, 'Đã sao chép link');
    const cv = e.target.closest('[data-copyval]'); if (cv) copy(cv.dataset.copyval, 'Đã sao chép');
    const ml = e.target.closest('[data-mail]'); if (ml) openMail(ml);
    const ms = e.target.closest('[data-mailshot]'); if (ms) mailAction(ms, ms.dataset.mailshot);
    const cc = e.target.closest('[data-copy]'); if (cc) { e.preventDefault(); copy(cc.previousElementSibling.innerText, 'Đã sao chép'); }
    if (e.target.closest('[data-tmore]')) { tlimit += 200; paintRows(); }
  });
  $('#doc-refresh').onclick = e => run(e.currentTarget, async () => { await load(true); toast('Đã cập nhật'); });
  await load(false);
}

/* =========================================================
   7. Tra cứu lương
   ========================================================= */
async function pageSalary(v) {
  const months = await api('/ctv/salary/months');
  v.innerHTML = pageHead('Tra cứu lương', 'Bảng lương được chốt vào ngày 02 hàng tháng. Thắc mắc vui lòng liên hệ quản lý team.') +
    (months.length ? `<div class="filters"><select class="input" id="ym">${months.map(m => `<option value="${m}">${fmtYM(m)}</option>`).join('')}</select></div><div id="body"></div>`
      : `<div class="card">${emptyState('Chưa có bảng lương nào được công bố')}<p class="small muted" style="text-align:center;padding:0 16px 20px">Lương hiện ở đây sau khi quản lý duyệt &amp; công bố bảng lương tháng.</p>${''}</div>`);
  if (!months.length) return;
  const load = async () => {
    $('#body').innerHTML = loading();
    const s = await api('/ctv/salary', { query: { ym: $('#ym').value } });
    const [y, m] = s.ym.split('-').map(Number);
    const first = (new Date(y, m - 1, 1).getDay() + 6) % 7, days = new Date(y, m, 0).getDate();
    const perDay = {}; s.rows.forEach(r => { perDay[r.date] = (perDay[r.date] || 0) + hoursOf(r); });
    let cal = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => `<div class="dh">${d}</div>`).join('') + '<div class="d blank"></div>'.repeat(first);
    for (let d = 1; d <= days; d++) { const k = `${s.ym}-${pad(d)}`; cal += `<div class="d ${perDay[k] ? 'w' : ''}"><b>${d}</b>${perDay[k] ? perDay[k] + 'h' : ''}</div>`; }
    $('#body').innerHTML = `
      <div class="card card-pad salary-hero"><div><div class="muted">Thực nhận ${fmtYM(s.ym).toLowerCase()}</div><div class="amount">${money(s.total)}</div>
        <div class="muted">${s.shifts} ca · ${s.hours} giờ</div></div></div>
      <div class="grid-2" style="margin-top:16px">
        <div class="card card-pad"><h2 style="font-size:15px;margin-bottom:8px">Chi tiết</h2><table class="lines">
          <tr><td>Lương theo giờ (${s.hours} giờ)</td><td>${money(s.base)}</td></tr>
          <tr><td>Lương CTV gọi / thưởng</td><td class="plus">+ ${money(s.bonus)}</td></tr>
          <tr><td>Phạt lỗi QC (${s.qc_count} lỗi)</td><td class="minus">− ${money(s.qc_fine)}</td></tr>
          <tr><td>Khấu trừ khác</td><td class="minus">− ${money(s.deduction)}</td></tr>
          <tr class="total"><td>Thực nhận</td><td>${money(s.total)}</td></tr></table>
          ${s.note ? `<p class="muted small" style="margin-top:8px">Ghi chú: ${esc(s.note)}</p>` : ''}</div>
        <div class="card card-pad"><h2 style="font-size:15px;margin-bottom:12px">Ngày công</h2><div class="cal">${cal}</div></div>
      </div>
      ${s.qc.length ? `<div class="card"><div class="card-head"><h2>Lỗi QC trong kỳ</h2><span class="badge red">− ${money(s.qc_fine)}</span></div><div id="qc"></div></div>` : ''}
      <div class="card"><div class="card-head"><h2>Ca đã làm</h2></div><div id="rows"></div></div>`;
    if (s.qc.length) dataTable($('#qc'), s.qc, QC_COLUMNS, { pageSize: 20 });
    dataTable($('#rows'), s.rows, [
      { label: 'Ngày', render: r => `${dowOf(r.date)} ${fmtDate(r.date)}` },
      { label: 'Ca', render: r => esc(shortShift(r.shift_code)) },
      { label: 'Giờ vào', cls: 'mono', render: r => r.start },
      { label: 'Giờ ra', cls: 'mono', render: r => r.end },
      { label: 'Vị trí', render: r => esc(r.position || '') },
      { label: 'Giờ', cls: 'right mono', render: r => hoursOf(r) },
    ], { pageSize: 15 });
  };
  $('#ym').onchange = load; load();
}

const QC_COLUMNS = [
  { label: 'Ngày / Ca', render: r => `<span class="nowrap">${fmtDate(r.date)}</span>${qcShiftsCell(r)}` },
  { label: 'Lỗi', render: r => `<div style="white-space:pre-wrap;max-width:520px">${esc(r.error || '—')}</div>${r.note ? `<div class="small muted" style="white-space:pre-wrap;margin-top:4px">${esc(r.note)}</div>` : ''}${qcImgs(r)}` },
  { label: 'Hình thức', render: r => `${esc(r.penalty || '')}${r.category ? `<br><span class="badge">${esc(r.category)}</span>` : ''}` },
  { label: 'Ticket', render: r => /^https?:/.test(r.ticket || '') ? `<a href="${esc(r.ticket)}" target="_blank" rel="noopener">Mở</a>` : esc(r.ticket || '—') },
  { label: 'Tiền phạt', cls: 'right mono', render: r => r.amount ? `<span class="minus">−${money(r.amount)}</span>` : '<span class="muted">Nhắc nhở</span>' },
];

/* =========================================================
   8. Lỗi QC của tôi · 9. Nhật ký
   ========================================================= */
async function pageQC(v) {
  const desc = 'Các lỗi QC quản lý ghi nhận cho tài khoản của bạn. Tiền phạt được trừ vào lương của tháng tương ứng.';
  v.innerHTML = pageHead('Lỗi QC', desc) + loading();
  const all = await api('/ctv/qc');
  const months = [...new Set(all.map(r => r.ym).filter(Boolean))].sort().reverse();
  const nowYm = ymOf(new Date());
  let ym = months.includes(nowYm) ? nowYm : 'all';
  v.innerHTML = pageHead('Lỗi QC', desc, all.length ? `<button class="btn" id="exp">${icon('download')} Xuất Excel</button>` : '') + (all.length ? `
    <div class="filters"><select class="input" id="ym"><option value="all">Tất cả các tháng</option>
      ${months.map(m => `<option value="${m}">${fmtYM(m)} (${all.filter(r => r.ym === m).length} lỗi)</option>`).join('')}</select></div>
    <div class="stats" id="stats"></div><div class="card" id="body"></div>`
    : `<div class="card">${emptyState('Bạn chưa có lỗi QC nào. Giữ vững phong độ nhé!')}</div>`);
  if (!all.length) return;
  $('#ym').value = ym;
  const QCR = [...QC_COLUMNS, { label: 'Phản hồi', cls: 'nowrap', render: qcReplyCell }];
  const cols = [{ label: 'Tháng lương', render: r => `<span class="nowrap">${r.ym ? fmtYM(r.ym) : '—'}</span>` }, ...QCR];
  const paint = () => {
    const rows = ym === 'all' ? all : all.filter(r => r.ym === ym);
    const fine = rows.reduce((a, r) => a + (r.amount || 0), 0), warn = rows.filter(r => !r.amount).length;
    $('#stats').innerHTML = `
      <div class="stat"><div class="label">Số lỗi${ym === 'all' ? '' : ' ' + fmtYM(ym).toLowerCase()}</div><div class="value ${rows.length ? 'accent' : ''}">${rows.length}</div></div>
      <div class="stat"><div class="label">Tiền phạt</div><div class="value">${money(fine)}</div></div>
      <div class="stat"><div class="label">Chỉ nhắc nhở</div><div class="value">${warn}</div></div>`;
    dataTable($('#body'), rows, ym === 'all' ? cols : QCR, { pageSize: 20, empty: 'Không có lỗi nào trong tháng này' });
  };
  $('#ym').onchange = e => { ym = e.target.value; paint(); };
  $('#body').addEventListener('click', e => {
    const th = e.target.closest('[data-thread]'); if (!th) return;
    qcThreadModal(+th.dataset.thread, async () => {
      const fresh = await api('/ctv/qc').catch(() => null);
      if (fresh) { all.splice(0, all.length, ...fresh); paint(); }
      refreshPipNav();
    });
  });
  $('#exp').onclick = () => {
    const rows = ym === 'all' ? all : all.filter(r => r.ym === ym);
    downloadCSV(`loi-qc-${ym}.csv`, ['Tháng lương', 'Ngày', 'Lỗi', 'Ghi chú', 'Hình thức', 'Phân loại', 'Ticket', 'Tiền phạt'],
      rows.map(r => [r.ym, fmtDate(r.date), r.error, r.note, r.penalty, r.category, r.ticket, r.amount || 0]));
  };
  paint();
}

async function pageLogs(v) {
  v.innerHTML = pageHead('Nhật ký hoạt động', 'Lịch sử thao tác của bạn trên hệ thống.') + `<div class="card" id="body">${loading()}</div>`;
  const rows = await api('/ctv/logs');
  dataTable($('#body'), rows, [
    { label: 'Thời gian', render: r => `<span class="nowrap muted">${fmtDate(r.created_at.slice(0, 10))} ${r.created_at.slice(11, 16)}</span>` },
    { label: 'Hành động', render: r => esc(r.action) },
  ]);
}

/* ---------- thông báo từ quản lý ---------- */
async function pageNotifications(v) {
  v.innerHTML = pageHead('Thông báo', 'Thông báo từ quản lý: lịch đã chốt, thay đổi ca, nhắc việc…') + loading();
  const list = await api('/notifications');
  v.innerHTML = pageHead('Thông báo', 'Thông báo từ quản lý: lịch đã chốt, thay đổi ca, nhắc việc…') +
    `<div class="card card-pad">${list.length ? list.map(notifItem).join('') : emptyState('Chưa có thông báo')}</div>`;
  if (list.some(n => n.unread)) { await api('/notifications/read', { method: 'POST' }).catch(() => {}); App.refreshNotifCount(); }
}

/* ---------- Theo dõi & nhận xét (PIP) ---------- */
async function pagePIP(v) {
  const desc = 'Nhận xét của quản lý sau các ca làm. Nếu thấy nhận xét chưa đúng, bạn có thể phản hồi ngay dưới nhận xét đó.';
  v.innerHTML = pageHead('Nhận xét QC', desc) + loading();
  const plans = await api('/ctv/pip');
  App.setCount('nhanxetqc', 0);
  if (!plans.length) { v.innerHTML = pageHead('Nhận xét QC', desc) + `<div class="card">${emptyState('Bạn chưa có nhận xét QC nào.')}</div>`; return; }
  v.innerHTML = pageHead('Nhận xét QC', desc) + plans.map(p => `
    <div class="card card-pad" style="margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
        <h2 style="font-size:15px">Đợt QC ${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}</h2>${pipStatusBadge(p.status)}</div>
      <dl class="pip-dl">
        <dt>Phụ trách</dt><dd>${esc(p.owner || '—')}</dd>
        ${p.reason ? `<dt>Lý do</dt><dd>${esc(p.reason)}</dd>` : ''}
        <dt>Mục tiêu</dt><dd style="white-space:normal">${pipGoals(p.goals)}</dd>
        ${p.status !== 'active' && p.conclusion ? `<dt>Kết luận</dt><dd>${esc(p.conclusion)}</dd>` : ''}</dl>
    </div>
    <h2 style="font-size:15px;margin:4px 0 10px">Nhận xét (${p.reviews.length})</h2>
    <div class="pip-plan-reviews" style="margin-bottom:24px">${p.reviews.length ? p.reviews.map(r => pipReviewCard(r, { me: App.user.id })).join('')
      : `<div class="card">${emptyState('Quản lý chưa có nhận xét nào.')}</div>`}</div>`).join('');
  bindPipThreads(v, () => pagePIP(v));
}

async function refreshPipNav() {
  const r = await api('/ctv/pip/unread').catch(() => null);
  const a = $('#nav a[data-id="nhanxetqc"]');
  if (a && r) a.hidden = !r.has;
  if (r) { App.setCount('nhanxetqc', r.unread); App.setCount('qc', r.qc_unread || 0); }
}

/* =========================================================
   Tra cứu học viên — dữ liệu trực tiếp từ Admin ICL (chỉ đọc)
   ========================================================= */
const hvStatusCls = t => ({ 'HV xin nghỉ': 'accent', 'Hoàn thành': 'green', 'Đã lên lịch': 'blue', 'Đã huỷ': 'red', 'Chưa lên lịch': 'amber', 'Ca học chưa đặt lịch': 'amber', 'Chờ giáo viên': 'amber', 'Không có buổi': 'red' })[t] || '';
const hvSt = s => s.gap ? 'Ca học chưa đặt lịch' : s.status_text;
const hvBadge = t => `<span class="badge ${hvStatusCls(t)}">${esc(t || '—')}</span>`;
const hvDT = s => s ? `${dowOf(s.slice(0, 10))} ${fmtDate(s)} <b>${s.slice(11, 16)}</b>` : '—';
const hvTime = s => s.start ? `${s.start.slice(11, 16)} – ${(s.end || '').slice(11, 16)}` : 'Chưa xếp giờ';
const hvGap = s => s.gap ? ' <span class="muted small">· không có buổi theo lịch cố định</span>' : '';
const hvWhat = s => (s.kind === '1-N' ? `${esc(s.title)}${s.sub ? ` <span class="muted">· ${esc(s.sub)}</span>` : ''}` : `${esc(s.subject || 'Buổi 1-1')}${s.trial ? ' <span class="badge amber">Trial</span>' : ''}`) + hvGap(s);
/* cảnh báo GV nghỉ / dừng hợp tác gắn trên từng buổi */
const hvLeaveDays = l => l.from === l.to ? fmtDate(l.from).slice(0, 5) : `${fmtDate(l.from).slice(0, 5)}–${fmtDate(l.to).slice(0, 5)}`;
const hvGV = s => `${esc(s.teacher || '—')}${s.leave ? ` <span class="c-red" title="${esc(s.leave.reason || '')}">- GV có đơn nghỉ từ ngày ${fmtDate(s.leave.from).slice(0, 5)} đến ngày ${fmtDate(s.leave.to).slice(0, 5)}${s.moved ? ' · buổi đã bị gỡ lịch' : ''}</span>` : ''}`;
const hvFlags = (s, inl) => (s.leave && !inl ? `<span class="badge red" title="${esc(s.leave.reason || '')}">${icon('alert')} ${esc(s.leave.label)} · ${esc(s.leave.teacher)} nghỉ ${hvLeaveDays(s.leave)}${s.moved ? ' · buổi đã bị gỡ lịch' : ''}</span>` : '')
  + (s.term ? `<span class="badge red">${icon('alert')} GV dừng hợp tác từ ${fmtDate(s.term.date)} (${esc(s.term.status_text)})</span>` : '')
  + (s.hv_leave ? `<span class="badge accent" title="${esc(s.hv_leave.comment || '')}">HV xin nghỉ · đơn #${s.hv_leave.request_id} tạo ${esc(znsTime(s.hv_leave.created))}${s.hv_leave.moved_to ? ` · buổi đã xếp lại vào ${esc(hvDT(s.hv_leave.moved_to).replace(/<[^>]+>/g, ''))}` : ''}</span>` : '');
const hvKind = s => `<span class="hv-kind ${s.kind === '1-N' ? 'n' : ''}">${s.kind}</span>`;

/* ZNS báo nghỉ (Zenify): kiểm tra theo SĐT HV trong NGÀY GV TẠO ĐƠN */
const znsTime = t => t ? `${t.slice(11, 16)} ${fmtDate(t.slice(0, 10))}` : '';
const znsIsLeave = z => !!z.leave;
const znsGV = z => (z.fields && (z.fields.gvname || z.fields.ten_gv)) || '';
const loadShotLib = () => window.html2canvas ? Promise.resolve() : new Promise((ok, no) => {
  const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
  sc.onload = ok; sc.onerror = () => no(new Error('Không tải được công cụ chụp ảnh, thử lại')); document.head.appendChild(sc);
});
async function znsShot(el) {
  await loadShotLib();
  // luôn chụp bố cục desktop (2 cột, rộng 1280px) — kể cả trên điện thoại: chụp bản sao đặt ngoài màn hình
  const box = document.createElement('div');
  box.className = 'zns-wide'; box.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;z-index:-1';
  box.appendChild(el.cloneNode(true)); document.body.appendChild(box);
  let c;
  try { c = await window.html2canvas(box.firstChild, { backgroundColor: '#ffffff', scale: 2, logging: false, windowWidth: 1400, width: 1280 }); }
  finally { box.remove(); }
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Không tạo được ảnh')), 'image/png'));
}
const znsDT = t => t ? `${fmtDate(t.slice(0, 10))} ${t.slice(11)}` : '—';
const znsCard = z => {
  const row = (k, v) => `<div class="zd-k">${k}</div><div class="zd-v">${v || '—'}</div>`;
  const F = z.fields || {}, keys = Object.keys(F);
  return `<div class="zns-card ${znsIsLeave(z) ? 'leave' : ''}"><div class="zns-shot">
    <div class="zd-title">${icon('eye') || ''} Chi tiết tin nhắn</div>
    <div class="zd-grid">
      <div><div class="zd-h">Thông tin chung</div><div class="zd-info">
        ${row('ID', esc(z.id || ''))}
        ${row('Trạng thái', `<span class="zd-st ${z.ok ? 'ok' : 'err'}">${esc(z.status_text || '')}</span>`)}
        ${row('Chiến dịch', esc(z.campaign || '-'))}
        ${row('OA', `${esc(z.oa || '')}${z.oa_id ? ` (${esc(z.oa_id)})` : ''}`)}
        ${row('SĐT người nhận', esc(z.phone || ''))}
        ${row('Template', `${esc(z.template_name || '')}${z.template_id ? ` (#${esc(z.template_id)})` : ''}`)}
        ${row('Nguồn', esc((z.source || '').toUpperCase()))}
        ${row('Loại', esc(z.type || ''))}
        ${row('Tracking ID', esc(z.tracking_id || ''))}
        ${row('Giá', z.price != null ? `${Number(z.price).toLocaleString('vi-VN')} ₫` : '')}
        ${row('Ghi chú', esc([z.note, z.error].filter(Boolean).join(' · ')))}
        ${row('Thời gian gửi', esc(znsDT(z.sent_full || z.sent_at)))}
        ${row('Cập nhật cuối', esc(znsDT(z.updated_full)))}
      </div></div>
      <div><div class="zd-h">Nội dung tin nhắn</div><div class="zd-box">
        <div class="zd-l">Nội dung đã điền giá trị</div>
        <div class="zd-txt">${z.content ? esc(z.content).replace(/\n/g, '<br>') : '<span class="muted">(không lấy được nội dung tin)</span>'}</div>
        ${z.template_content ? `<div class="zd-l">Nội dung template gốc</div><div class="zd-txt">${esc(z.template_content).replace(/\n/g, '<br>')}</div>` : ''}
        ${keys.length ? `<div class="zd-l">Dữ liệu thay thế</div><div class="zd-data">${keys.map(k => `<div class="zd-dk">${esc(k)}</div><div class="zd-dv">${esc(F[k] == null ? '' : String(F[k]))}</div>`).join('')}</div>` : ''}
      </div></div>
    </div>
  </div><div class="zns-a"><button class="btn btn-sm" data-zcopy>${icon('copy') || ''} Sao chép ảnh</button><button class="btn btn-sm" data-zsave>Tải ảnh</button></div></div>`;
};
function bindZns(box, uid) {
  box.onclick = async e => {
    const chk = e.target.closest('[data-zns]');
    if (chk) {
      const out = chk.closest('.zns-req').querySelector('.zns-out'), day = chk.dataset.zns;
      chk.disabled = true; out.innerHTML = '<p class="small muted">Đang tra Zenify…</p>';
      try {
        const r = await api('/ican/zns', { query: { uid, day } });
        const gv = chk.dataset.gv || '', leave = r.items.filter(znsIsLeave), match = leave.filter(z => !gv || znsGV(z) === gv);
        const other = match.filter(z => z.phone !== r.phone).map(z => z.phone).filter((x, i, A) => A.indexOf(x) === i);
        const head = match.length ? `<b class="c-green">${icon('check')} Đã gửi ZNS báo nghỉ cho PH</b>${other.length ? ` <span class="small">tới SĐT ${other.map(esc).join(', ')} — khác SĐT HV trên ICL (có thể là người giám hộ)</span>` : ''}`
          : leave.length ? `<b class="c-red">Có ZNS báo nghỉ nhưng không phải GV ${esc(gv)}</b>` : '<b class="c-red">Không thấy ZNS báo nghỉ</b>';
        out.innerHTML = !r.items.length ? `<div class="zns-none">${icon('alert')} Ngày ${fmtDate(day)} không thấy ZNS báo nghỉ nào có mã HV <b>${esc(r.code || '')}</b> (mọi SĐT), cũng không có ZNS nào gửi tới SĐT HV <b>${esc(r.phone || '—')}</b>.</div>`
          : `<p class="small" style="margin:6px 0">${head} · tìm theo mã HV <b>${esc(r.code || '')}</b> (mọi SĐT) + SĐT HV ${esc(r.phone || '—')} · ${r.items.length} ZNS ngày ${fmtDate(day)}</p>${(match.length ? [...match, ...r.items.filter(z => !match.includes(z))] : r.items).map(znsCard).join('')}`;
        out._items = r.items;
      } catch (err) { out.innerHTML = `<div class="zns-none">${esc(err.message)}</div>`; }
      chk.disabled = false; return;
    }
    const b = e.target.closest('[data-zcopy],[data-zsave]'); if (!b) return;
    const el = b.closest('.zns-card').querySelector('.zns-shot');
    b.disabled = true;
    try {
      if (b.hasAttribute('data-zcopy')) {
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('Trình duyệt không cho sao chép ảnh — dùng nút Tải ảnh');
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': znsShot(el) })]); toast('Đã sao chép ảnh ZNS');
      } else {
        const blob = await znsShot(el), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `zns-${Date.now()}.png`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } catch (err) { toast(err.message, 'error'); }
    b.disabled = false;
  };
}

async function pageHV(v) {
  v.innerHTML = `
    <div class="card card-pad hv-search">
      <form id="hv-form" class="hv-form">
        <div class="search">${icon('search')}<input class="input full" id="hv-q" placeholder="Tìm theo mã HV (SPW…), email, ID ICL hoặc SĐT — SĐT nhập kiểu nào cũng được (0…, +84…, có dấu cách)" autocomplete="off"></div>
        <button class="btn btn-primary" id="hv-go">Tìm</button>
      </form>
    </div>
    <div id="hv-out"></div>`;
  const out = $('#hv-out', v), hvOut = out;
  const isPhone = q => { const d = q.replace(/\D/g, ''); return !/[a-z@]/i.test(q) && d.length >= 9 && d.length <= 12; };
  const q0 = store.get('hv_q') || '';
  $('#hv-q', v).value = q0;

  const search = async q => {
    q = q.trim();
    if (!q) return;
    store.set('hv_q', q);
    out.innerHTML = loading(3);
    let list;
    try { list = await api('/ican/search', { query: { q } }); }
    catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    if (!list.length) { out.innerHTML = `<div class="card card-pad">${emptyState('Không tìm thấy học viên nào khớp "' + q + '"')}</div>`; return; }
    if (list.length === 1) return detail(list[0].user_id, list);
    if (isPhone(q) && list.length <= 8) return multi(list, q);
    out.innerHTML = `<div class="card card-pad"><h3 style="margin-bottom:10px">${list.length} kết quả — chọn một học viên</h3><div id="hv-list"></div></div>`;
    dataTable($('#hv-list', out), list, [
      { label: 'ID', render: r => `<b>${r.user_id}</b>` },
      { label: 'Mã HV / Tên', render: r => `<a href="#" data-uid="${r.user_id}"><b>${esc(r.name || '—')}</b></a><div class="small muted">${esc(r.username)}</div>` },
      { label: 'Email', render: r => esc(r.email) },
      { label: 'Nguồn', render: r => esc(r.source) },
      { label: 'Loại', render: r => r.is_teacher ? '<span class="badge">Giáo viên</span>' : r.is_parent ? '<span class="badge">Phụ huynh</span>' : '<span class="badge accent">Học viên</span>' },
      { label: 'Đăng ký', render: r => fmtDate(r.created) },
    ]);
    out.querySelectorAll('[data-uid]').forEach(a => a.onclick = e => { e.preventDefault(); detail(+a.dataset.uid, list); });
  };

  /* 1 SĐT có nhiều HV: mỗi HV 1 tab, cảnh báo đỏ HV có buổi học sắp tới gần nhất */
  const nextOf = d => [...d.sessions, ...d.gaps].filter(s => !s.gap && !s.synthetic && s.start && (s.end || s.start) >= d.now && ['Đã lên lịch', 'Chờ giáo viên'].includes(s.status_text))
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  const multi = async (list, q) => {
    out.innerHTML = `<div class="card card-pad">${loading(3)}<p class="small muted" style="margin:8px 0 0">SĐT ${esc(q)} có ${list.length} tài khoản — đang tải lịch học của từng HV…</p></div>`;
    const res = await Promise.allSettled(list.map(u => api(`/ican/student/${u.user_id}`)));
    const data = {}, nx = {};
    list.forEach((u, i) => { if (res[i].status === 'fulfilled') { data[u.user_id] = res[i].value; nx[u.user_id] = nextOf(res[i].value); } });
    const ranked = list.filter(u => nx[u.user_id]).sort((a, b) => nx[a.user_id].start.localeCompare(nx[b.user_id].start));
    const top = ranked[0], tops = top ? ranked.filter(u => nx[u.user_id].start === nx[top.user_id].start) : [];
    const isTop = u => tops.includes(u);
    const label = u => esc(u.name || u.username || '#' + u.user_id);
    const nxText = s => `${hvDT(s.start)} · ${hvKind(s)} ${esc(s.kind === '1-N' ? s.title : (s.subject || 'Buổi 1-1'))} · GV ${esc(s.teacher || '—')}`;
    out.innerHTML = `
      <div class="hv-alert hv-multi-alert">${icon('alert')}<div>
        ${top ? `<b>${tops.map(u => `${label(u)} (${esc(u.username)})`).join(', ')} có lớp đang diễn ra gần nhất:</b> ${nxText(nx[top.user_id])}${tops.length > 1 && tops.some(u => nx[u.user_id].id !== nx[top.user_id].id) ? ' <span class="small">(trùng giờ, khác buổi — xem từng tab)</span>' : ''}` : `<b>Không HV nào có buổi học sắp tới</b>`}
        <div class="small" style="margin-top:4px">SĐT ${esc(q)} có ${list.length} HV: ${list.map(u => `${label(u)} — ${nx[u.user_id] ? `${dowOf(nx[u.user_id].start.slice(0, 10))} ${fmtDate(nx[u.user_id].start).slice(0, 5)} ${nx[u.user_id].start.slice(11, 16)}` : data[u.user_id] ? 'không có buổi sắp tới' : 'lỗi tải dữ liệu'}`).join(' · ')}</div></div></div>
      <div class="doc-tabs hv-mtabs" id="hv-mtabs">${list.map(u => `<button data-u="${u.user_id}" class="${isTop(u) ? 'near' : ''}">${label(u)} <span class="small muted">${esc(u.username)}</span>${isTop(u) ? ' <span class="badge red">Lớp gần nhất</span>' : ''}</button>`).join('')}</div>
      <div id="hv-one"></div>`;
    const box = $('#hv-one', out);
    const pick = uid => { $$('#hv-mtabs [data-u]', out).forEach(b => b.classList.toggle('active', +b.dataset.u === uid)); detail(uid, null, box, data[uid]); };
    $('#hv-mtabs', out).onclick = e => { const b = e.target.closest('[data-u]'); if (b) pick(+b.dataset.u); };
    pick((top || list[0]).user_id);
  };

  const detail = async (uid, list, box, pre) => {
    const out = box || hvOut;
    out.innerHTML = loading(5);
    let d = pre;
    if (!d) {
      try { d = await api(`/ican/student/${uid}`); }
      catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    }
    const p = d.profile, S = d.sessions, now = d.now;
    const ALL = [...S, ...d.gaps].sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999'));   // buổi + ngày trống theo lịch cố định
    const upcoming = ALL.filter(s => s.start && (s.end || s.start) >= now && (['Đã lên lịch', 'Chờ giáo viên'].includes(s.status_text) || s.moved || (s.gap && (s.leave || s.term))));
    // "Buổi học gần diễn ra": chỉ trong tuần này (đến CN); nếu hôm nay là T7/CN thì lấy tới hết CN tuần sau
    const wd0 = new Date(now.slice(0, 10) + 'T00:00:00').getDay(), weekEnd = ymd(addDays(new Date(now.slice(0, 10) + 'T00:00:00'), (7 - wd0) % 7 + (wd0 === 6 || wd0 === 0 ? 7 : 0)));
    const soon = upcoming.filter(s => s.start.slice(0, 10) <= weekEnd);
    const flagged = ALL.filter(s => s.leave || s.term);
    const LL = d.learner_leaves || [];
    const reqs = Object.values(ALL.filter(s => s.leave).reduce((m, s) => { const k = s.leave.request_id || s.leave.teacher + s.leave.from; (m[k] ||= { ...s.leave, n: 0 }).n++; return m; }, {}));
    const next = upcoming[0];
    const n = (st, trial) => S.filter(s => s.status_text === st && (trial == null || !!s.trial === trial)).length;
    const back = list && list.length > 1 ? `<button class="btn btn-sm" id="hv-back">${icon('chevL')} Danh sách</button>` : '';
    const alerts = [
      ...d.terminations.filter(t => S.some(s => s.term && s.term.teacher_id === t.teacher_id)).map(t => `<div class="hv-alert">${icon('alert')}<div><b>GV ${esc(t.teacher)} dừng hợp tác từ ${fmtDate(t.date)}</b> · ${esc(t.status_text)}${t.products ? ` · ${esc(t.products)}` : ''}
        <div class="small">${S.filter(s => s.term && s.term.teacher_id === t.teacher_id).length} buổi của HV từ ngày đó bị ảnh hưởng</div></div></div>`),
      ...(() => { const l = ALL.filter(s => s.leave), fut = l.filter(s => s.start >= now.slice(0, 10)); return l.length ? [`<div class="hv-alert">${icon('alert')}<div><b>${fut.length ? fut.length + ' buổi sắp tới' : 'Gần đây có buổi'} trùng ngày GV có đơn nghỉ</b>${fut.length < l.length ? ` <span class="small">(+${l.length - fut.length} buổi trong 14 ngày qua)</span>` : ''}
        <div class="small">${l.slice(-4).map(s => `${hvDT(s.start)} · ${s.kind} ${esc(s.kind === '1-N' ? s.title : s.subject)} · ${esc(s.leave.teacher || s.teacher)} · ${esc(s.leave.label)}${s.gap ? ' · không có buổi' : s.moved ? ' · buổi đã bị gỡ lịch' : ''}`).join('<br>')}</div></div></div>`] : []; })(),
    ].join('');

    out.innerHTML = `
      <div class="card card-pad hv-headcard">
        <div class="hv-head"><div class="hv-who"><h3 style="margin:0">${esc(p.name || '—')} <span class="muted small">· ${esc(p.username)}</span></h3>
          <div class="small muted">${esc(p.phone || '')}${p.email ? ' · ' + esc(p.email) : ''} · ID ICL ${p.user_id}${p.source ? ' · ' + esc(p.source) : ''}${p.sale_code ? ' · Sale ' + esc(p.sale_code) : ''}</div></div>
          <div class="seg hv-ntabs" id="hv-tabs">
            <button data-t="ov" class="active">Tổng quan</button>
            <button data-t="all">Tất cả buổi <span class="n">${S.length}</span></button>
            <button data-t="hvl">Đơn nghỉ HV <span class="n">${LL.length}</span></button>
            <button data-t="zns">Đơn nghỉ GV và ZNS báo PH <span class="n">${reqs.length}</span></button>
            <button data-t="groups">Lớp 1-N <span class="n">${d.classes.length}</span></button>
            <button data-t="orders">Đơn hàng <span class="n">${d.orders.length}</span></button>
          </div>
          <div class="actions">${back}<span class="small muted">Cập nhật ${esc(d.fetched_at.slice(11, 16))}</span><button class="btn btn-sm" id="hv-reload">${icon('refresh')} Tải lại</button></div></div>
      </div>
      <div class="card card-pad" id="hv-tabwrap" hidden><div id="hv-tab"></div></div>
      <div class="hv-grid" id="hv-ov">
        <div class="hv-main">
          ${alerts ? `<div class="hv-alerts">${alerts}</div>` : ''}
          <div class="hv-hero ${next && (next.leave || next.term) ? 'warn' : ''}">
            <div class="hv-hero-l">${icon('bell')} Lớp học sắp diễn ra</div>
            ${next ? `<div class="hv-hero-t">${next.kind === '1-N' ? esc(next.title) : esc(next.subject || 'Buổi 1-1')}${next.trial ? ' · Trial' : ''}</div>
              <div class="hv-hero-s">Giáo viên: ${esc(next.teacher || '—')}${next.kind === '1-N' && next.sub ? ' · ' + esc(next.sub) : ''}${next.gap ? ' · <u>Theo lịch cố định có buổi, nhưng hệ thống không có buổi nào</u>' : ''}</div>
              <div class="hv-hero-c"><span>${icon('calendar')} ${dowOf(next.start.slice(0, 10))} ${fmtDate(next.start)}</span><span>${icon('clock')} ${hvTime(next)}</span>${hvKind(next)}</div>
              ${next.leave || next.term ? `<div class="hv-hero-w">${hvFlags(next)}</div>` : ''}`
              : `<div class="hv-hero-t">Chưa có buổi nào được lên lịch</div>`}
          </div>
          <div class="card card-pad hv-stats">
            <div class="big"><b>${S.filter(s => !s.synthetic).length}</b><span>Tổng số buổi</span></div>
            <div><b class="c-blue">${n('Hoàn thành', false)}</b><span>Buổi đã hoàn thành</span></div>
            <div><b class="c-red">${n('Đã lên lịch', false) + n('Chờ giáo viên', false)}</b><span>Buổi đã lên lịch</span></div>
            <div><b class="c-green">${n('Chưa lên lịch', false)}</b><span>Buổi chưa lên lịch</span></div>
            <div><b class="muted">${n('Đã huỷ', false)}</b><span>Buổi đã huỷ</span></div>
            <div><b class="c-blue">${n('Hoàn thành', true)}</b><span>Trial đã hoàn thành</span></div>
            <div><b class="c-red">${n('Đã lên lịch', true)}</b><span>Trial đã lên lịch</span></div>
            <div><b class="c-green">${n('Chưa lên lịch', true)}</b><span>Trial chưa lên lịch</span></div>
            <div><b class="muted">${n('Đã huỷ', true)}</b><span>Trial đã huỷ</span></div>
          </div>
          <div class="hv-two">
            <div class="card card-pad"><h3 class="hv-h">Lịch học hàng tuần</h3>
              ${d.weekly.length ? `<div class="hv-week">${d.weekly.map(w => `<div class="hv-wrow"><span class="hv-dow">${w.dow}</span><div><b>${w.start} – ${w.end}</b> ${hvKind(w)}<div class="small">${esc(w.title || '—')}${w.teachers ? ` · GV ${esc(w.teachers)}` : ''}</div></div></div>`).join('')}</div>
                <p class="small muted" style="margin-top:8px">Tính từ các buổi ${esc(d.weekly[0].based)}.</p>` : emptyState('Chưa có lịch cố định')}
            </div>
            <div class="card card-pad"><h3 class="hv-h">Buổi học gần diễn ra <span class="small muted" style="font-weight:400">· đến ${dowOf(weekEnd)} ${fmtDate(weekEnd).slice(0, 5)}</span></h3>
              ${soon.length ? `<div class="hv-up">${soon.map(s => `<div class="hv-urow ${s.leave || s.term ? 'warn' : ''}"><div class="hv-udate"><b>${fmtDate(s.start).slice(0, 5)}</b><span>${dowOf(s.start.slice(0, 10))}</span></div>
                <div><b>${hvTime(s)}</b> ${hvKind(s)} ${hvWhat(s)}<div class="small muted">GV ${hvGV(s)}</div>${hvFlags(s, 1) ? `<div class="hv-flags">${hvFlags(s, 1)}</div>` : ''}</div></div>`).join('')}</div>` : emptyState(upcoming.length ? `Tuần này không còn buổi — buổi tiếp theo ${fmtDate(upcoming[0].start)}` : 'Không có buổi sắp tới')}
            </div>
          </div>
        </div>
        <div class="hv-side"><div class="card card-pad"><h3 class="hv-h">Thời khoá biểu</h3><div id="hv-cal"></div><div id="hv-day"></div></div></div>
      </div>`;

    /* ---- lịch tháng ---- */
    const byDay = {};
    ALL.forEach(s => { if (s.start) (byDay[s.start.slice(0, 10)] ||= []).push(s); });
    let ym = (next ? next.start : now).slice(0, 7), sel = (next ? next.start : now).slice(0, 10);
    const paintDay = () => {
      const L = (byDay[sel] || []).slice().sort((a, b) => a.start.localeCompare(b.start));
      $('#hv-day', out).innerHTML = `<div class="hv-dayl"><b>Lịch học ngày ${fmtDate(sel)}</b>${L.length ? L.map(s => `<div class="hv-ditem ${s.leave || s.term ? 'warn' : ''}"><div><b>${hvTime(s)}</b> ${hvBadge(hvSt(s))}</div>
        <div>${hvKind(s)} ${hvWhat(s)}</div><div class="small muted">Giáo viên: ${hvGV(s)}</div>${hvFlags(s, 1) ? `<div class="hv-flags">${hvFlags(s, 1)}</div>` : ''}</div>`).join('') : '<p class="small muted" style="margin-top:8px">Không có buổi học</p>'}</div>`;
    };
    const paintCal = () => {
      const [y, m] = ym.split('-').map(Number), first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
      const lead = (first.getDay() + 6) % 7;
      let cells = Array(lead).fill('<span></span>');
      for (let i = 1; i <= days; i++) {
        const k = `${ym}-${pad(i)}`, L = byDay[k] || [];
        const real = L.filter(s => !s.gap);
        const cls = [k === sel ? 'sel' : '', k === now.slice(0, 10) ? 'today' : '', real.length ? 'has' : '', L.some(s => s.leave || s.term) ? 'warn' : '', !real.length && L.length ? 'gap' : '', L.some(s => s.hv_leave) ? 'hvl' : ''].join(' ');
        cells.push(`<button class="${cls}" data-d="${k}">${i}${L.length ? '<i></i>' : ''}</button>`);
      }
      $('#hv-cal', out).innerHTML = `<div class="hv-calh"><button class="btn btn-sm" data-m="-1">${icon('chevL')}</button><b>Tháng ${m} ${y}</b><button class="btn btn-sm" data-m="1">${icon('chevR')}</button></div>
        <div class="hv-calg">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(x => `<span class="dow">${x}</span>`).join('')}${cells.join('')}</div>`;
      paintDay();
    };
    $('#hv-cal', out).onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m) { const [y, m] = ym.split('-').map(Number), dt = new Date(y, m - 1 + +b.dataset.m, 1); ym = ymOf(dt); }
      else sel = b.dataset.d;
      paintCal();
    };
    paintCal();

    /* ---- tabs ---- */
    const tab = $('#hv-tab', out);
    const paintAll = (f = 'all') => {
      const rows = (f === 'up' || f === 'warn' ? ALL : S).filter(x => f === 'all' || (f === 'up' ? upcoming.includes(x) : f === 'warn' ? x.leave || x.term : f === 'hvl' ? x.hv_leave : x.status_text === f))
        .sort((a, b) => f === 'up' ? 0 : (b.start || '').localeCompare(a.start || ''));
      tab.innerHTML = `<div class="seg" id="hv-lf" style="margin-bottom:12px">
          ${[['all', 'Tất cả'], ['up', 'Sắp tới'], ['warn', `GV nghỉ / dừng (${flagged.length})`], ['hvl', `HV xin nghỉ (${S.filter(x => x.hv_leave).length})`], ['Hoàn thành', 'Đã học'], ['Đã huỷ', 'Đã huỷ'], ['Chưa lên lịch', 'Chưa lên lịch']].map(([k, l]) => `<button data-f="${k}" class="${k === f ? 'active' : ''}">${l}</button>`).join('')}
        </div><div id="hv-lt"></div>`;
      dataTable($('#hv-lt', tab), rows, [
        { label: 'Thời gian', render: r => r.start ? hvDT(r.start) + (r.end ? ` – ${r.end.slice(11, 16)}` : '') : '<span class="muted">Chưa xếp</span>' },
        { label: 'Loại', render: r => hvKind(r) },
        { label: 'Nội dung', render: r => hvWhat(r) + (hvFlags(r) ? `<div class="hv-flags">${hvFlags(r)}</div>` : '') },
        { label: 'Trạng thái', render: r => hvBadge(hvSt(r)) },
        { label: 'Giáo viên', render: r => esc(r.teacher || '—') },
        { label: 'Mã buổi', render: r => r.gap || r.synthetic ? '<span class="small muted">—</span>' : `<span class="small muted">${r.id}${r.order_id ? ' · đơn ' + r.order_id : ''}</span>` },
      ], { pageSize: 15, empty: 'Không có buổi nào' });
      $('#hv-lf', tab).onclick = e => { const b = e.target.closest('[data-f]'); if (b) paintAll(b.dataset.f); };
    };
    const paintGroups = () => dataTable(tab, d.classes, [
      { label: 'Lớp', render: r => `<b>${esc(r.title)}</b><div class="small muted">#${r.id} · ${esc(r.subject)}</div>` },
      { label: 'Thời gian', render: r => `${fmtDate(r.start)} → ${fmtDate(r.end)}` },
      { label: 'Trạng thái', render: r => hvBadge(r.status_text) },
      { label: 'GV', render: r => esc(r.teacher || '—') },
      { label: 'Sĩ số', render: r => r.students },
      { label: 'Buổi của HV', render: r => r.my_sessions },
    ], { empty: 'Học viên chưa tham gia lớp 1-N nào' });
    const paintOrders = () => dataTable(tab, d.orders, [
      { label: 'Đơn', render: r => `<b>#${r.id}</b><div class="small muted">${fmtDate(r.created)}</div>` },
      { label: 'Môn', render: r => esc(r.subjects || '—') },
      { label: 'Giáo viên', render: r => esc(r.teachers || '—') },
      { label: 'Buổi (xong / lịch / chưa xếp / huỷ)', render: r => `<b class="c-green">${r.completed}</b> / <span class="c-blue">${r.scheduled}</span> / ${r.unscheduled} / <span class="c-red">${r.cancelled}</span>` },
      { label: 'Buổi đầu tiên', render: r => r.first_lesson ? fmtDate(r.first_lesson) : '—' },
    ], { empty: 'Chưa có đơn hàng' });
    const paintZns = () => {
      tab.innerHTML = !reqs.length ? emptyState('Không có đơn nghỉ GV nào trùng lịch học của HV (14 ngày qua → 45 ngày tới)') : `<div id="hv-zns">
        <p class="small muted" style="margin:0 0 10px">ZNS báo nghỉ được gửi cho PH ngay <b>ngày GV tạo đơn</b> (không phụ thuộc ngày nghỉ). Bấm kiểm tra để tra Zenify theo <b>mã HV</b> (tìm được cả tin gửi tới SĐT người giám hộ) và SĐT của HV.</p>
        ${reqs.map(r => `<div class="zns-req"><div class="zns-rh"><div><b>${esc(r.teacher)}</b> nghỉ ${hvLeaveDays(r)} · ${esc(r.label)}
          <div class="small muted">Đơn #${r.request_id || '—'} · tạo lúc ${r.created ? `${r.created.slice(11, 16)} ${fmtDate(r.created)}` : '—'} · ${r.n} buổi của HV${r.reason ? ' · ' + esc(r.reason.slice(0, 80)) : ''}</div></div>
          ${r.created ? `<button class="btn btn-sm" data-zns="${r.created.slice(0, 10)}" data-gv="${esc(r.teacher || '')}">Kiểm tra ZNS ngày ${fmtDate(r.created).slice(0, 5)}</button>` : ''}</div><div class="zns-out"></div></div>`).join('')}</div>`;
      if (reqs.length) bindZns($('#hv-zns', tab), uid);
    };
    const paintHvl = () => dataTable(tab, LL, [
      { label: 'ID', render: r => `<b>${r.id}</b>` },
      { label: 'Ngày tạo', render: r => `<span style="white-space:nowrap">${esc(znsTime(r.created))}</span>` },
      { label: 'Buổi xin nghỉ', render: r => r.sessions.length ? r.sessions.map(x => `<div class="small">${hvKind(x)} ${hvDT(x.start)} · ${esc(x.title)}${x.ok ? '' : ` <span class="c-red">(lỗi: ${esc(x.error || 'không hợp lệ')})</span>`}</div>`).join('') : `<span class="small muted">${r.total} buổi</span>` },
      { label: 'Lý do', render: r => `<div class="small gv-reason">${esc(r.comment || '—')}</div>` },
      { label: 'Trạng thái', render: r => `<span class="badge ${r.status === 2 ? 'green' : r.status === 1 ? 'amber' : ''}">${esc(r.status_text)}</span>` },
    ], { pageSize: 15, empty: 'HV chưa tạo đơn xin nghỉ nào (90 ngày gần đây)' });
    // Tổng quan = dashboard HV; các tab khác hiện thay chỗ dashboard
    const paint = t => {
      $$('#hv-tabs button', out).forEach(b => b.classList.toggle('active', b.dataset.t === t));
      $('#hv-ov', out).hidden = t !== 'ov'; $('#hv-tabwrap', out).hidden = t === 'ov';
      if (t !== 'ov') ({ all: paintAll, groups: paintGroups, orders: paintOrders, zns: paintZns, hvl: paintHvl })[t]();
    };
    $('#hv-tabs', out).onclick = e => { const b = e.target.closest('[data-t]'); if (b) paint(b.dataset.t); };
    paint('ov');
    $('#hv-back', out)?.addEventListener('click', () => search($('#hv-q', v).value));
    $('#hv-reload', out).onclick = () => detail(uid, list, box);
  };

  $('#hv-form', v).onsubmit = e => { e.preventDefault(); search($('#hv-q', v).value); };
  if (q0) search(q0); else $('#hv-q', v).focus();
}

/* Tra cứu GV — tên (có/không dấu, gõ một phần), mã TC…, ID hoặc email → đơn dừng hợp tác + đơn nghỉ */
const gvStatusCls = s => ({ WORKING: 'green', PENDING: 'amber', OFF: '', BLACKLIST: 'red' })[s] ?? '';
const gvLeaveCls = s => ({ 1: 'amber', 2: 'green', 3: 'green', 4: 'red' })[s] || '';
const gvTermCls = t => !t.active ? '' : [4, 7].includes(t.status) ? 'red' : 'amber';
async function pageGV(v) {
  v.innerHTML = `
    <div class="card card-pad hv-search">
      <form id="gv-form" class="hv-form">
        <div class="search">${icon('search')}<input class="input full" id="gv-q" placeholder="Tìm theo tên GV (gõ không dấu, một phần tên cũng được), mã GV (TC…), ID ICL hoặc email" autocomplete="off"></div>
        <button class="btn btn-primary">Tìm</button>
      </form>
    </div>
    <div id="gv-out"></div>`;
  const out = $('#gv-out', v), q0 = store.get('gv_q') || '';
  $('#gv-q', v).value = q0;
  const search = async q => {
    q = q.trim(); if (!q) return;
    store.set('gv_q', q);
    out.innerHTML = loading(3);
    let list;
    try { list = await api('/ican/teachers', { query: { q } }); }
    catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    if (!list.length) { out.innerHTML = `<div class="card card-pad">${emptyState(`Không tìm thấy GV nào khớp "${q}"`)}</div>`; return; }
    if (list.length === 1) return detail(list[0].teacher_id, list);
    out.innerHTML = `<div class="card card-pad"><h3 style="margin-bottom:10px">${list.length} giáo viên — chọn một GV</h3><div id="gv-list"></div></div>`;
    dataTable($('#gv-list', out), list, [
      { label: 'ID', render: r => `<b>${r.teacher_id}</b>` },
      { label: 'Giáo viên', render: r => `<a href="#" data-tid="${r.teacher_id}"><b>${esc(r.name)}</b></a><div class="small muted">${esc(r.username)} · ${esc(r.email)}</div>` },
      { label: 'Trạng thái', render: r => `<span class="badge ${gvStatusCls(r.status)}">${esc(r.status_text)}</span>${r.off_date ? `<div class="small muted">Off ${fmtDate(r.off_date)}</div>` : ''}` },
      { label: 'Sản phẩm', render: r => `<span class="small">${esc(r.products)}</span>` },
      { label: 'Nhà cung cấp', render: r => esc(r.supplier) },
    ]);
    out.querySelectorAll('[data-tid]').forEach(a => a.onclick = e => { e.preventDefault(); detail(+a.dataset.tid, list); });
  };
  const detail = async (tid, list) => {
    out.innerHTML = loading(4);
    let d;
    try { d = await api(`/ican/teacher/${tid}`); }
    catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    const p = d.profile, L = d.leaves, T = d.terminations, today = d.now.slice(0, 10);
    const activeT = T.filter(t => t.active), curL = L.filter(l => l.when !== 'past' && l.status !== 4);
    const back = list && list.length > 1 ? `<button class="btn btn-sm" id="gv-back">${icon('chevL')} Danh sách</button>` : '';
    out.innerHTML = `
      <div class="card card-pad">
        <div class="hv-head"><div><h3 style="margin:0">${esc(p.name)} <span class="muted small">· ${esc(p.username || '')}</span> ${p.status_text ? `<span class="badge ${gvStatusCls(p.status)}">${esc(p.status_text)}</span>` : ''}</h3>
          <div class="small muted">ID ICL ${p.teacher_id}${p.email ? ' · ' + esc(p.email) : ''}${p.supplier ? ' · ' + esc(p.supplier) : ''}${p.onboard ? ' · Onboard ' + fmtDate(p.onboard) : ''}${p.off_date ? ' · <b class="c-red">Off ' + fmtDate(p.off_date) + '</b>' : ''}</div>
          ${p.products ? `<div class="small" style="margin-top:4px">${esc(p.products)}</div>` : ''}</div>
          <div class="actions">${back}<span class="small muted">Cập nhật ${esc(d.fetched_at.slice(11, 16))}</span><button class="btn btn-sm" id="gv-reload">${icon('refresh')} Tải lại</button></div></div>
      </div>
      ${activeT.length ? `<div class="hv-alerts">${activeT.map(t => `<div class="hv-alert">${icon('alert')}<div><b>Có đơn dừng hợp tác · ${esc(t.status_text)}</b>${t.blacklist ? ' · <b>Blacklist</b>' : ''} · áp dụng từ ${fmtDate(t.date)}${t.reason_type ? ' · ' + esc(t.reason_type) : ''}
        <div class="small">${t.sessions ?? 0} buổi bị ảnh hưởng · xử lý lớp ${t.resolved ?? 0}/${t.students ?? 0}${t.products ? ' · ' + esc(t.products) : ''}</div></div></div>`).join('')}</div>` : ''}
      ${curL.length ? `<div class="hv-alerts">${curL.map(l => `<div class="hv-alert">${icon('alert')}<div><b>${l.when === 'now' ? 'Đang nghỉ' : 'Sắp nghỉ'} ${fmtDate(l.from)}${l.to !== l.from ? ' → ' + fmtDate(l.to) : ''}</b> · ${esc(l.status_text)}<div class="small">${l.sessions ?? 0} buổi bị ảnh hưởng · ${esc((l.reason || '').slice(0, 120))}</div></div></div>`).join('')}</div>` : ''}
      <div class="card card-pad">
        <div class="seg" id="gv-tabs">
          <button data-t="leave" class="active">Đơn nghỉ <span class="n">${L.length}</span></button>
          <button data-t="term">Đơn dừng hợp tác <span class="n">${T.length}</span></button>
          <button data-t="sch">Ca dạy 7 ngày tới</button>
        </div>
        <div id="gv-tab" style="margin-top:14px"></div>
      </div>`;
    const tab = $('#gv-tab', out);
    // giống bảng "Quản lý đơn xin nghỉ phép" trên Admin ICL: đơn mới tạo lên đầu
    const LV_ADMIN = { 1: ['amber', 'Chờ duyệt'], 2: ['green', 'Tự động duyệt'], 3: ['green', 'Đã duyệt'], 4: ['red', 'Từ chối'] };
    const paintLeave = () => dataTable(tab, L.slice().sort((a, b) => b.id - a.id), [
      { label: 'ID', render: l => `<b>${l.id}</b>` },
      { label: 'Loại đơn nghỉ', render: l => esc(l.type || '—') },
      { label: 'Thời gian nghỉ', render: l => `${fmtDate(l.from)} - ${fmtDate(l.to)}${l.when === 'now' ? ' <span class="badge red">Đang nghỉ</span>' : l.when === 'future' && l.status !== 4 ? ' <span class="badge amber">Sắp nghỉ</span>' : ''}` },
      { label: 'Số ngày nghỉ', cls: 'num', render: l => l.days ?? '—' },
      { label: 'Số buổi bị ảnh hưởng', cls: 'num', render: l => l.sessions ?? 0 },
      { label: 'Ngày tạo', render: l => `<span style="white-space:nowrap">${esc(l.created || '—')}</span>` },
      { label: 'Trạng thái', render: l => { const [c, t] = LV_ADMIN[l.status] || ['', l.status_text]; return `<span class="badge ${c}">${t}</span>`; } },
      { label: 'Lý do', render: l => `<div class="small gv-reason">${esc(l.reason || '—')}${l.reason_type ? ` <span class="muted">(${esc(l.reason_type)})</span>` : ''}</div>` },
    ], { pageSize: 20, empty: 'GV chưa có đơn nghỉ nào' });
    const paintTerm = () => {
      tab.innerHTML = T.length ? T.map(t => `<div class="gv-lv ${t.active ? 'future' : 'past'}"><div class="gv-lv-d"><b>${fmtDate(t.date)}</b><span>Ngày áp dụng · #${t.id}</span></div>
        <div style="min-width:0"><div><span class="badge ${gvTermCls(t)}">${esc(t.status_text)}</span>${t.blacklist ? ' <span class="badge red">Blacklist</span>' : ''} <span class="small muted">${t.reason_type ? '· ' + esc(t.reason_type) + ' ' : ''}· ${t.sessions ?? 0} buổi bị ảnh hưởng · xử lý lớp ${t.resolved ?? 0}/${t.students ?? 0}${t.products ? ' · ' + esc(t.products) : ''}</span></div>
          <div class="small" style="margin-top:3px;white-space:pre-line">${esc(t.reason || '—')}</div>
          <div class="small muted" style="margin-top:2px">Ngày yêu cầu ${esc(t.created ? `${t.created.slice(11, 16)} ${fmtDate(t.created)}` : '—')}${t.violations.length ? ` · <span class="c-red">${esc(t.violations.join('; '))}</span>` : ''}</div></div></div>`).join('')
        : emptyState('GV không có đơn dừng hợp tác');
    };
    /* Ca dạy: Tên GV – Tên HV – ca học; bấm vào ca → chép tên GV + mở trang Giám sát lớp học của ClassIn để xem GV/HV đã vào lớp chưa */
    let sch = null;
    const paintSch = async () => {
      if (!sch) {
        tab.innerHTML = loading(4);
        try { sch = await api(`/ican/teacher/${tid}/schedule`); }
        catch (e) { tab.innerHTML = emptyState(e.message); return; }
      }
      if ($('#gv-tabs .active', out)?.dataset.t !== 'sch') return;
      const S = sch.sessions, now = sch.now;
      if (!S.length) { tab.innerHTML = emptyState('GV không có ca dạy nào từ hôm nay đến 7 ngày tới'); return; }
      const days = [...new Set(S.map(x => x.start.slice(0, 10)))];
      tab.innerHTML = `<p class="small muted" style="margin:0 0 10px">Bấm vào một ca (lớp học trên ClassIn) → tự <b>chép mã lớp ClassIn</b> (1-…) và mở <b>Giám sát lớp học</b>, dán (Ctrl+V) vào ô <b>Tên lớp</b> để xem GV / HV đã vào lớp chưa. Nút <b>Chép tên HV</b> để dán vào ô Tên học viên.</p>
        ${days.map(dd => `<div class="gv-sday"><h4>${dowOf(dd)} ${fmtDate(dd)}${dd === now.slice(0, 10) ? ' <span class="badge blue">Hôm nay</span>' : ''} <span class="small muted" style="font-weight:400">· ${S.filter(x => x.start.startsWith(dd)).length} ca</span></h4>
          ${S.filter(x => x.start.startsWith(dd)).map(x => {
            const live = x.start <= now && now < (x.end || x.start), past = (x.end || x.start) <= now;
            const hv = x.students.map(st => st.name || st.username).filter(Boolean);
            return `<div class="gv-srow ${live ? 'live' : past ? 'past' : ''}" data-ci="${x.kind}-${x.id}" title="Mở ClassIn giám sát">
              <div class="gv-stime"><b>${x.start.slice(11, 16)}</b><span>${x.end ? x.end.slice(11, 16) : ''}</span></div>
              <div style="min-width:0;flex:1"><div><b>${esc(p.name)}</b> <span class="muted">—</span> ${hv.length ? esc(hv.join(', ')) : '<span class="muted">chưa có HV</span>'}</div>
                <div class="small muted">${x.kind === '1-N' ? `1-N · ${esc(x.sub || x.title)}` : `1-1 · ${esc(x.title)}`}${x.trial ? ' · <b>Học thử</b>' : ''}${x.students.length ? ' · ' + x.students.map(st => esc(st.username)).filter(Boolean).join(', ') : ''}</div></div>
              <div class="gv-sact">${x.start.slice(0, 10) === now.slice(0, 10) ? joinBadges(x, now) : ''}${live ? '<span class="badge red">Đang diễn ra</span>' : past ? `<span class="badge">${esc(x.status_text)}</span>` : x.status_text === 'Chờ giáo viên' ? '<span class="badge amber">Chờ GV</span>' : ''}
                ${hv.length ? `<button class="btn btn-sm" data-hvname="${esc(hv[0])}">Chép tên HV</button>` : ''}
                <span class="btn btn-sm btn-primary">${icon('search')} ClassIn</span></div></div>`;
          }).join('')}</div>`).join('')}`;
    };
    tab.addEventListener('click', e => {
      const h = e.target.closest('[data-hvname]');
      if (h) { e.stopPropagation(); navigator.clipboard.writeText(h.dataset.hvname).then(() => toast(`Đã chép tên HV "${h.dataset.hvname}"`), () => toast('Trình duyệt chặn sao chép', 'error')); return; }
      const r = e.target.closest('[data-ci]');
      if (r) openClassin('1-' + r.dataset.ci.split('-').pop(), 'lớp');
    });
    $('#gv-tabs', out).onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; $$('#gv-tabs button', out).forEach(x => x.classList.toggle('active', x === b)); ({ sch: paintSch, leave: paintLeave, term: paintTerm })[b.dataset.t](); };
    paintLeave();
    $('#gv-back', out)?.addEventListener('click', () => search($('#gv-q', v).value));
    $('#gv-reload', out).onclick = () => detail(tid, list);
  };
  $('#gv-form', v).onsubmit = e => { e.preventDefault(); search($('#gv-q', v).value); };
  if (q0) search(q0); else $('#gv-q', v).focus();
}

/* Tra cứu lớp 1-N theo mã lớp: lịch cố định, từng buổi (GV, sĩ số, GV nghỉ, HV xin nghỉ), HV trong lớp, GV dạy */
const clsOff = s => s.hv_off && s.hv_off.length ? `<span class="badge accent" title="${esc(s.hv_off.map(o => `${o.name}: ${o.comment}`).join('\n'))}">HV xin nghỉ: ${esc(s.hv_off.map(o => o.name).join(', '))}</span>` : '';
async function pageClass(v) {
  v.innerHTML = `
    <div class="card card-pad hv-search">
      <form id="cl-form" class="hv-form">
        <div class="search">${icon('search')}<input class="input full" id="cl-q" placeholder="Tìm lớp 1-N theo mã lớp — gõ một phần mã cũng được (VD: FD9-1138, 000096)" autocomplete="off"></div>
        <button class="btn btn-primary">Tìm</button>
      </form>
    </div>
    <div id="cl-out"></div>`;
  const out = $('#cl-out', v), q0 = store.get('cl_q') || '';
  $('#cl-q', v).value = q0;
  const search = async q => {
    q = q.trim(); if (!q) return;
    store.set('cl_q', q);
    out.innerHTML = loading(3);
    let list;
    try { list = await api('/ican/classes', { query: { q } }); }
    catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    if (!list.length) { out.innerHTML = `<div class="card card-pad">${emptyState(`Không tìm thấy lớp nào khớp "${q}"`)}</div>`; return; }
    if (list.length === 1) return detail(list[0].id, list);
    out.innerHTML = `<div class="card card-pad"><h3 style="margin-bottom:10px">${list.length} lớp — chọn một lớp</h3><div id="cl-list"></div></div>`;
    dataTable($('#cl-list', out), list, [
      { label: 'ID', render: r => `<b>${r.id}</b>` },
      { label: 'Mã lớp', render: r => `<a href="#" data-cid="${r.id}"><b>${esc(r.title)}</b></a><div class="small muted">${esc(r.subject)}</div>` },
      { label: 'Trạng thái', render: r => hvBadge(r.status_text) },
      { label: 'Thời gian', render: r => `${fmtDate(r.start)} → ${fmtDate(r.end)}` },
      { label: 'Sĩ số', cls: 'num', render: r => `${r.students}/${r.seats}` },
      { label: 'Số buổi', cls: 'num', render: r => r.sessions },
    ]);
    out.querySelectorAll('[data-cid]').forEach(a => a.onclick = e => { e.preventDefault(); detail(+a.dataset.cid, list); });
  };
  const detail = async (cid, list) => {
    out.innerHTML = loading(5);
    let d;
    try { d = await api(`/ican/class/${cid}`); }
    catch (e) { out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; return; }
    const I = d.info, S = d.sessions, now = d.now;
    const upcoming = S.filter(s => s.start && (s.end || s.start) >= now && ['Đã lên lịch', 'Chờ giáo viên'].includes(s.status_text) || (s.moved && s.start >= now));
    const wd0 = new Date(now.slice(0, 10) + 'T00:00:00').getDay(), weekEnd = ymd(addDays(new Date(now.slice(0, 10) + 'T00:00:00'), (7 - wd0) % 7 + (wd0 === 6 || wd0 === 0 ? 7 : 0)));
    const soon = upcoming.filter(s => s.start.slice(0, 10) <= weekEnd);
    const warn = S.filter(s => s.leave || s.term);
    const back = list && list.length > 1 ? `<button class="btn btn-sm" id="cl-back">${icon('chevL')} Danh sách</button>` : '';
    const flags = s => [hvFlags(s), clsOff(s), s.moved ? '<span class="badge amber">Buổi đã bị gỡ lịch</span>' : '', s.delete_reason ? `<span class="badge">${esc(s.delete_reason)}</span>` : ''].join('');
    const alerts = [
      ...d.terminations.filter(t => S.some(s => s.term && s.term.teacher_id === t.teacher_id)).map(t => `<div class="hv-alert">${icon('alert')}<div><b>GV ${esc(t.teacher)} dừng hợp tác từ ${fmtDate(t.date)}</b> · ${esc(t.status_text)}
        <div class="small">${S.filter(s => s.term && s.term.teacher_id === t.teacher_id).length} buổi của lớp từ ngày đó bị ảnh hưởng</div></div></div>`),
      ...(() => { const l = S.filter(s => s.leave), fut = l.filter(s => s.start >= now.slice(0, 10)); return l.length ? [`<div class="hv-alert">${icon('alert')}<div><b>${fut.length ? fut.length + ' buổi sắp tới' : 'Gần đây có buổi'} trùng ngày GV có đơn nghỉ</b>
        <div class="small">${l.slice(-4).map(s => `${hvDT(s.start)} · ${esc(s.sub)} · ${esc(s.leave.teacher || s.teacher)} · ${esc(s.leave.label)}${s.moved ? ' · buổi đã bị gỡ lịch' : ''}`).join('<br>')}</div></div></div>`] : []; })(),
    ].join('');
    out.innerHTML = `
      <div class="card card-pad hv-headcard">
        <div class="hv-head"><div class="hv-who"><h3 style="margin:0">${esc(I.title)} <span class="muted small">· ${esc(I.subject)}</span> ${hvBadge(I.status_text)}</h3>
          <div class="small muted">ID ${I.id} · ${fmtDate(I.start)} → ${fmtDate(I.end)} · Sĩ số ${I.students}/${I.seats} · Đã học ${I.done}/${I.sessions} buổi${I.needs_cover ? ` · <b class="c-red">${I.needs_cover} buổi cần GV dạy thay</b>` : ''}</div></div>
          <div class="seg hv-ntabs" id="cl-tabs">
            <button data-t="ov" class="active">Tổng quan</button>
            <button data-t="sess">Lịch học <span class="n">${S.length}</span></button>
            <button data-t="stu">Học viên <span class="n">${d.students.length}</span></button>
            <button data-t="tea">Giáo viên <span class="n">${d.teachers.length}</span></button>
          </div>
          <div class="actions">${back}<span class="small muted">Cập nhật ${esc(d.fetched_at.slice(11, 16))}</span><button class="btn btn-sm" id="cl-reload">${icon('refresh')} Tải lại</button></div></div>
      </div>
      <div class="card card-pad" id="cl-tabwrap" hidden><div id="cl-tab"></div></div>
      <div id="cl-ov">
        ${alerts ? `<div class="hv-alerts">${alerts}</div>` : ''}
        <div class="hv-two cl-top">
          <div class="card card-pad"><h3 class="hv-h">Thông tin lịch học</h3>
            <div class="cl-facts">
              <div><span>Bắt đầu</span><b>${I.start ? `${dowOf(I.start.slice(0, 10))} ${fmtDate(I.start)}` : '—'}</b></div>
              <div><span>Kết thúc</span><b>${I.end ? `${dowOf(I.end.slice(0, 10))} ${fmtDate(I.end)}` : '—'}</b></div>
              <div><span>Buổi tiếp theo</span><b>${I.next ? hvDT(I.next) : '—'}</b></div>
              <div><span>Tổng số buổi</span><b>${I.sessions}</b></div>
              <div><span>Đã học</span><b class="c-blue">${I.done}</b></div>
              <div><span>Sắp tới</span><b class="c-green">${I.upcoming}</b></div>
              ${I.waiting ? `<div><span>Chờ gán GV</span><b class="c-red">${I.waiting}</b></div>` : ''}
              ${I.unscheduled ? `<div><span>Chưa lên lịch</span><b class="c-red">${I.unscheduled}</b></div>` : ''}
              ${I.cancelled ? `<div><span>Đã huỷ</span><b class="muted">${I.cancelled}</b></div>` : ''}
            </div>
            <h4 class="cl-sub">Lịch trong tuần${d.weekly.some(w => w.derived) ? ' <span class="small muted" style="font-weight:400">(theo các buổi đã xếp)</span>' : ''}</h4>
            ${d.weekly.length ? `<div class="hv-week">${d.weekly.map(w => `<div class="hv-wrow"><span class="hv-dow">${w.dow}</span><div><b>${w.start} – ${w.end}</b><div class="small">${w.teacher ? 'GV ' + esc(w.teacher) : w.teacher_id ? 'GV #' + w.teacher_id : '<span class="c-red">Chưa gán GV</span>'}</div></div></div>`).join('')}</div>` : emptyState('Lớp chưa có lịch')}
          </div>
          <div class="cl-side">
          <div class="card card-pad"><h3 class="hv-h">Học viên <span class="n-badge">${d.students.length}</span></h3>
            ${d.students.length ? `<div class="cl-list">${d.students.map(r => `<div class="cl-row"><div style="min-width:0"><a href="javascript:void 0" data-hv="${r.user_id}"><b>${esc(r.name || '—')}</b></a> <span class="small muted">· ${esc(r.username)} · ID ${r.user_id}</span></div>
              <div class="small muted" style="white-space:nowrap">Đã học ${r.done} · sắp tới ${r.upcoming}${r.off ? ` · <b class="c-red">xin nghỉ ${r.off}</b>` : ''}</div></div>`).join('')}</div>` : emptyState('Lớp chưa có HV')}
            ${d.unpaid.length ? `<p class="small" style="margin:10px 0 0"><b class="c-red">${d.unpaid.length} HV chưa thanh toán:</b> ${d.unpaid.map(u => `<a href="javascript:void 0" data-hv="${u.user_id}">${esc(u.name || u.username)}</a>`).join(', ')}</p>` : ''}
          </div>
          <div class="card card-pad"><h3 class="hv-h">Giáo viên <span class="n-badge">${d.teachers.length}</span></h3>
            ${d.teachers.length ? `<div class="cl-list">${d.teachers.map(r => `<div class="cl-row"><div style="min-width:0"><a href="javascript:void 0" data-gv="${r.teacher_id}"><b>${esc(r.name || '#' + r.teacher_id)}</b></a>
                ${r.in_schedule ? `<span class="badge green">${esc(d.weekly.filter(w => w.teacher_id === r.teacher_id).map(w => `${w.dow} ${w.start}`).join(', '))}</span>` : '<span class="badge">Dạy thay / trước đây</span>'}
                ${r.term ? `<span class="badge red">Dừng hợp tác từ ${fmtDate(r.term.date)}</span>` : ''}</div>
              <div class="small muted" style="white-space:nowrap">Đã dạy ${r.done} · sắp tới ${r.upcoming}${r.next ? ` · tiếp theo ${fmtDate(r.next).slice(0, 5)}` : ''}</div></div>`).join('')}</div>`
              : `<p class="small c-red" style="margin:0">Lớp chưa được gán giáo viên${I.waiting ? ` — ${I.waiting} buổi đang chờ GV` : ''}.</p>`}
          </div>
          </div>
        </div>
        <div style="margin-top:16px">
          <div class="card card-pad"><h3 class="hv-h">Buổi học gần diễn ra <span class="small muted" style="font-weight:400">· đến ${dowOf(weekEnd)} ${fmtDate(weekEnd).slice(0, 5)}</span></h3>
            ${soon.length ? `<div class="hv-up">${soon.map(s => `<div class="hv-urow ${s.leave || s.term ? 'warn' : ''}"><div class="hv-udate"><b>${fmtDate(s.start).slice(0, 5)}</b><span>${dowOf(s.start.slice(0, 10))}</span></div>
              <div><b>${hvTime(s)}</b> ${esc(s.sub)}<div class="small muted">GV ${esc(s.teacher || 'chưa gán')} · ${s.joined} HV</div>${flags(s) ? `<div class="hv-flags">${flags(s)}</div>` : ''}</div></div>`).join('')}</div>`
              : emptyState(upcoming.length ? `Tuần này không còn buổi — buổi tiếp theo ${dowOf(upcoming[0].start.slice(0, 10))} ${fmtDate(upcoming[0].start)} ${upcoming[0].start.slice(11, 16)}` : 'Không có buổi sắp tới')}
          </div>
        </div>
      </div>`;
    const tab = $('#cl-tab', out);
    const paintSess = (f = 'all') => {
      const rows = S.filter(x => f === 'all' || (f === 'up' ? upcoming.includes(x) : f === 'warn' ? x.leave || x.term : f === 'off' ? x.hv_off : x.status_text === f));
      tab.innerHTML = `<div class="seg" id="cl-lf" style="margin-bottom:12px">
          ${[['all', 'Tất cả'], ['up', 'Sắp tới'], ['warn', `GV nghỉ / dừng (${warn.length})`], ['off', `Có HV xin nghỉ (${S.filter(x => x.hv_off).length})`], ['Hoàn thành', 'Đã học'], ['Đã huỷ', 'Đã huỷ'], ['Chưa lên lịch', 'Chưa lên lịch']].map(([k, l]) => `<button data-f="${k}" class="${k === f ? 'active' : ''}">${l}</button>`).join('')}
        </div><div id="cl-lt"></div>`;
      dataTable($('#cl-lt', tab), rows, [
        { label: 'Buổi', render: r => `<b>${esc(r.sub || r.title)}</b>` },
        { label: 'Thời gian', render: r => r.start ? hvDT(r.start) + (r.end ? ` – ${r.end.slice(11, 16)}` : '') : '<span class="muted">Chưa xếp</span>' },
        { label: 'Trạng thái', render: r => hvBadge(r.status_text) },
        { label: 'Giáo viên', render: r => esc(r.teacher || '—') },
        { label: 'Sĩ số', cls: 'num', render: r => r.joined },
        { label: 'Ghi chú', render: r => flags(r) ? `<div class="hv-flags">${flags(r)}</div>` : '' },
        { label: 'Mã buổi', render: r => `<span class="small muted">${r.id}</span>` },
      ], { pageSize: 20, empty: 'Không có buổi nào' });
      $('#cl-lf', tab).onclick = e => { const b = e.target.closest('[data-f]'); if (b) paintSess(b.dataset.f); };
    };
    const paintStu = () => {
      tab.innerHTML = `<div id="cl-st"></div>${d.unpaid.length ? `<h3 class="hv-h" style="margin-top:18px">HV chưa thanh toán (${d.unpaid.length})</h3><div id="cl-up"></div>` : ''}`;
      dataTable($('#cl-st', tab), d.students, [
        { label: 'ID', render: r => `<b>${r.user_id}</b>` },
        { label: 'Học viên', render: r => `<a href="javascript:void 0" data-hv="${r.user_id}"><b>${esc(r.name || '—')}</b></a><div class="small muted">${esc(r.username)}</div>` },
        { label: 'Email', render: r => `<span class="small">${esc(r.email)}</span>` },
        { label: 'Buổi đã học', cls: 'num', render: r => r.done },
        { label: 'Buổi sắp tới', cls: 'num', render: r => r.upcoming },
        { label: 'Tổng buổi có tên', cls: 'num', render: r => r.total },
        { label: 'Đã xin nghỉ', cls: 'num', render: r => r.off ? `<b class="c-red">${r.off}</b>` : '0' },
      ], { pageSize: 50, empty: 'Lớp chưa có HV' });
      if (d.unpaid.length) dataTable($('#cl-up', tab), d.unpaid, [
        { label: 'ID', render: r => `<b>${r.user_id}</b>` },
        { label: 'Học viên', render: r => `<a href="javascript:void 0" data-hv="${r.user_id}"><b>${esc(r.name || '—')}</b></a><div class="small muted">${esc(r.username)}</div>` },
      ]);
    };
    const paintTea = () => dataTable(tab, d.teachers, [
      { label: 'Giáo viên', render: r => `<a href="javascript:void 0" data-gv="${r.teacher_id}"><b>${esc(r.name || '#' + r.teacher_id)}</b></a><div class="small muted">ID ${r.teacher_id}</div>` },
      { label: 'Lịch cố định', render: r => r.in_schedule ? `<span class="badge green">${esc(d.weekly.filter(w => w.teacher_id === r.teacher_id).map(w => `${w.dow} ${w.start}`).join(', '))}</span>` : '<span class="small muted">Dạy thay / trước đây</span>' },
      { label: 'Buổi đã dạy', cls: 'num', render: r => r.done },
      { label: 'Buổi sắp tới', cls: 'num', render: r => r.upcoming },
      { label: 'Buổi tiếp theo', render: r => r.next ? hvDT(r.next) : '—' },
      { label: 'Dạy từ → đến', render: r => r.first ? `${fmtDate(r.first)} → ${fmtDate(r.last)}` : '—' },
      { label: 'Dừng hợp tác', render: r => r.term ? `<span class="badge red">Từ ${fmtDate(r.term.date)} · ${esc(r.term.status_text)}</span>` : '' },
    ], { empty: 'Lớp chưa được gán giáo viên' });
    const paint = t => {
      $$('#cl-tabs button', out).forEach(b => b.classList.toggle('active', b.dataset.t === t));
      $('#cl-ov', out).hidden = t !== 'ov'; $('#cl-tabwrap', out).hidden = t === 'ov';
      if (t !== 'ov') ({ sess: paintSess, stu: paintStu, tea: paintTea })[t]();
    };
    $('#cl-tabs', out).onclick = e => { const b = e.target.closest('[data-t]'); if (b) paint(b.dataset.t); };
    // bấm tên HV / GV → mở sang tab Tra cứu HV / GV
    out.onclick = e => {
      const h = e.target.closest('[data-hv]'), g = e.target.closest('[data-gv]');
      if (h) { e.preventDefault(); store.set('hv_q', h.dataset.hv); window.iclGo?.('hv'); }
      if (g) { e.preventDefault(); store.set('gv_q', g.dataset.gv); window.iclGo?.('gv'); }
    };
    paint('ov');
    $('#cl-back', out)?.addEventListener('click', () => search($('#cl-q', v).value));
    $('#cl-reload', out).onclick = () => detail(cid, list);
  };
  $('#cl-form', v).onsubmit = e => { e.preventDefault(); search($('#cl-q', v).value); };
  if (q0) search(q0); else $('#cl-q', v).focus();
}

/* Tra cứu Admin ICL: 2 tab Tra cứu HV · Tra cứu GV (dữ liệu trực tiếp từ Admin ICL, chỉ đọc) */
/* Check monitor: gõ tên GV hoặc tên HV → các ca trong ngày (Tên GV – Tên HV – ca); bấm → chép tên + mở Giám sát lớp học ClassIn */
/* GV / HV đã vào lớp chưa (buổi 1-1: Admin ICL ghi giờ vào lớp; lớp 1-N chưa có → xem trên ClassIn) */
const joinBadges = (x, now) => {
  if (x.kind !== '1-1') return '<span class="badge" title="Admin ICL chưa ghi giờ vào lớp cho lớp 1-N">1-N: xem trên ClassIn</span>';
  const started = x.start <= now, late = t => { const m = Math.round((new Date(t.replace(' ', 'T')) - new Date(x.start.replace(' ', 'T') + ':00')) / 60000); return m; };
  const one = (t, who) => {
    if (t) { const m = late(t); return `<span class="badge ${m > 2 ? 'amber' : 'green'}" title="Vào lớp lúc ${t.slice(11)}">${who} vào ${t.slice(11, 16)}${m > 2 ? ` · trễ ${m}'` : ''}</span>`; }
    return started ? `<span class="badge red">${who} chưa vào</span>` : '';
  };
  return one(x.t_in, 'GV') + one(x.s_in, 'HV');
};
const CLASSIN_MONITOR = 'https://console.classin.com/saas/school/v/LessonMonitor';
const openClassin = (name, what) => {
  const w = window.open(CLASSIN_MONITOR, 'classin_monitor');
  const box = what === 'lớp' ? 'Tên lớp' : what === 'TK GV' ? 'Tên giáo viên/số điện thoại' : what === 'GV' ? 'Tên giáo viên' : 'Tên học viên';
  navigator.clipboard.writeText(name).then(() => toast(`Đã chép ${what === 'lớp' ? 'mã lớp' : what === 'TK GV' ? 'SĐT tài khoản ClassIn của GV' : 'tên ' + what} "${name}" — dán (Ctrl+V) vào ô ${box} trên ClassIn`), () => toast('Trình duyệt chặn sao chép', 'error'));
  if (!w) toast('Trình duyệt chặn mở tab mới — cho phép popup với trang này', 'error');
};
async function pageMonitor(v) {
  let day = '', fStat = 'now', fTool = 'all', limit = 150, data = null, timer = null, seq = 0;
  const vnToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const shift = n => { const d = new Date((day || vnToday()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  v.innerHTML = `
    <div class="card card-pad hv-search">
      <form id="mon-form" class="hv-form">
        <div class="search">${icon('search')}<input class="input full" id="mon-q" placeholder="Mã lớp, tên GV / HV, mã TC, mã lớp ClassIn… (trống: ca đang diễn ra)" autocomplete="off" enterkeyhint="search"><span class="search-btns"><button type="button" class="btn btn-sm" id="mon-paste" title="Dán từ bộ nhớ tạm">Dán</button><button type="button" class="btn btn-sm" id="mon-clear" title="Xoá" hidden>✕</button></span></div>
        <div class="mon-date"><button type="button" class="btn btn-sm" id="mon-prev" title="Ngày trước">${icon('chevL')}</button><input type="date" class="input" id="mon-day"><button type="button" class="btn btn-sm" id="mon-next" title="Ngày sau">${icon('chevR')}</button><button type="button" class="btn btn-sm" id="mon-today">Hôm nay</button></div>
        <button class="btn btn-primary">Tìm</button>
      </form>
      <div class="mon-bar">
        <div class="seg" id="mon-stat"><button data-s="now" class="active">Đang & sắp diễn ra</button><button data-s="all">Tất cả</button><button data-s="live">Đang diễn ra</button><button data-s="nogv">GV chưa vào</button><button data-s="up">Sắp tới</button><button data-s="end">Đã kết thúc</button></div>
        <div class="seg" id="mon-tool"><button data-t="all" class="active">Zoom + ClassIn</button><button data-t="ClassIn">ClassIn</button><button data-t="Zoom">Zoom</button></div>
        <label class="small mon-auto"><input type="checkbox" id="mon-auto" checked> Tự làm mới 60s</label>
      </div>
    </div>
    <div id="mon-out"></div>`;
  const out = $('#mon-out', v);
  $('#mon-q', v).value = store.get('mon_q') || '';
  const syncQ = () => { const has = !!$('#mon-q', v).value; $('#mon-clear', v).hidden = !has; $('#mon-paste', v).hidden = has; };
  syncQ();
  $('#mon-q', v).addEventListener('input', syncQ);
  $('#mon-clear', v).onclick = () => { $('#mon-q', v).value = ''; syncQ(); $('#mon-q', v).focus(); };
  $('#mon-paste', v).onclick = async () => {
    try { const t = (await navigator.clipboard.readText()).trim(); if (!t) return toast('Bộ nhớ tạm đang trống'); $('#mon-q', v).value = t; syncQ(); load(); }
    catch { $('#mon-q', v).focus(); toast('Trình duyệt chặn đọc bộ nhớ tạm — nhấn giữ vào ô tìm kiếm rồi chọn Dán'); }
  };
  const hm = t => t ? t.slice(11, 19) : '';
  const lateMin = (t, start) => Math.round((new Date(t.replace(' ', 'T')) - new Date(start.replace(' ', 'T') + ':00')) / 60000);
  const state = (x, now) => x.lesson_status === 'Đã huỷ' || x.lesson_status === 'Chưa lên lịch' ? 'off' : now < x.start ? 'up' : now < (x.end || x.start) ? 'live' : 'end';
  const tracked = x => x.tool === 'Zoom' || x.kind === '1-1';     // ClassIn 1-N: Admin ICL không ghi giờ vào lớp
  const person = (p, x, now, who) => {
    const st = state(x, now);
    let txt, cls;
    if (p.join) {
      const m = lateMin(p.join, x.start);
      cls = p.online || (!p.left && st === 'live') ? 'on' : 'done';
      txt = `vào ${hm(p.join)}${m > 2 ? ` <b class="c-amber">· trễ ${m}'</b>` : ''}${p.left ? ` · ra ${hm(p.left)}` : ''}`;
    } else if (!tracked(x)) { cls = 'na'; txt = '<span class="muted">xem trên ClassIn</span>'; }
    else if (st === 'live' || st === 'end') { cls = 'miss'; txt = `<b class="c-red">chưa vào lớp</b>`; }
    else { cls = 'na'; txt = '<span class="muted">chưa đến giờ</span>'; }
    return `<div class="mon-p"><span class="mon-dot ${cls}"></span><span class="mon-role">${who}</span><span class="mon-name">${esc(p.name || p.username || '—')}${who === 'HV' && p.username ? ` <span class="muted small">${esc(p.username)}</span>` : ''}</span><span class="small mon-t">${txt}</span></div>`;
  };
  const card = (x, now) => {
    const st = state(x, now), noGv = tracked(x) && (st === 'live' || st === 'end') && !x.host.join;
    const SB = { live: '<span class="badge red">Đang diễn ra</span>', up: '<span class="badge">Sắp tới</span>', end: '<span class="badge green">Đã kết thúc</span>', off: `<span class="badge">${esc(x.lesson_status)}</span>` }[st];
    return `<div class="mon-c ${st} ${noGv && st !== 'off' ? 'alarm' : ''}">
      <div class="mon-h"><span class="badge ${x.tool === 'Zoom' ? 'blue' : 'green'}">${x.tool}</span> <span class="badge">${x.kind}</span> ${SB}<span class="mon-time">${x.start.slice(11, 16)}–${(x.end || '').slice(11, 16)}</span></div>
      <div class="mon-title">${esc(x.title)}</div>
      ${x.classin_code ? `<div class="small muted">Lớp học ClassIn: <b>${esc(x.classin_code)}</b></div>` : ''}
      <div class="mon-ps">${person(x.host, x, now, 'GV')}${x.students.map(p => person(p, x, now, 'HV')).join('') || '<div class="small muted">Chưa có HV</div>'}</div>
      ${x.tool === 'ClassIn' ? `<div class="mon-act"><button class="btn btn-sm btn-primary" data-code="${esc(x.classin_code)}" title="Chép mã lớp → dán vào ô Tên lớp">${icon('search')} Mở ClassIn (mã lớp)</button></div>` : ''}
    </div>`;
  };
  const paint = () => {
    if (!data) return;
    const now = data.now;
    const S = data.sessions;
    const live = data.sessions.filter(x => state(x, now) === 'live').length;
    const nogv = data.sessions.filter(x => tracked(x) && ['live', 'end'].includes(state(x, now)) && !x.host.join).length;
    const SL = { now: "đang diễn ra / sắp bắt đầu trong 30'", all: 'cả ngày', live: 'đang diễn ra', nogv: 'GV chưa vào lớp', up: 'sắp tới', end: 'đã kết thúc' }[data.stat] || '';
    out.innerHTML = `<p class="small muted" style="margin:0 0 10px">${dowOf(data.day)} ${fmtDate(data.day)} · <b>${data.total} ca</b> ${data.q ? `khớp "${esc(data.q)}"` : ''} ${data.q && data.stat === 'now' ? '' : '· ' + SL}${data.all ? ` (danh sách ${data.live_list ? 'Live' : 'Past'} Meetings cả ngày ${data.all} ca)` : ''}${data.stat === 'now' ? ` · ${live} đang diễn ra${nogv ? ` · <b class="c-red">${nogv} ca GV chưa vào</b>` : ''}` : ''} · cập nhật ${now.slice(11, 16)}
</p>
      ${data.note ? `<p class="small c-red" style="margin:-4px 0 8px">${esc(data.note)}</p>` : ''}
      ${data.live_list ? '' : '<p class="small muted" style="margin:-4px 0 8px">Ngày khác hôm nay: Zoom lấy từ <b>Past Meetings</b> (chỉ ngày đã qua, có giờ vào/ra); ca ClassIn và ca ngày tới lấy theo lịch của GV / HV khớp tên trên Admin ICL.</p>'}
      <p class="small muted" style="margin:-4px 0 12px">Zoom: giờ vào/ra lấy từ Zoom monitor. ClassIn 1-1: giờ vào lớp do Admin ICL ghi lại. ClassIn 1-N (SpeakWell): Admin ICL không ghi giờ vào lớp → bấm <b>Mở ClassIn giám sát</b> → tự chép mã lớp, dán (Ctrl+V) vào ô <b>Tên lớp</b>.</p>
      ${S.length ? `<div class="mon-grid">${S.map(x => card(x, now)).join('')}</div>` : `<div class="card card-pad">${emptyState('Không có ca nào')}</div>`}
      ${data.total > S.length ? `<div style="text-align:center;margin:14px 0"><button class="btn" id="mon-more">Xem thêm (đang hiện ${S.length}/${data.total} ca)</button></div>` : ''}`;
    $('#mon-more', out)?.addEventListener('click', () => { limit += 150; load(true); });
  };
  const load = async (quiet) => {
    const q = $('#mon-q', v).value.trim(), my = ++seq;
    store.set('mon_q', q);
    if (!quiet) out.innerHTML = `<div class="card card-pad">${loading(3)}</div>`;
    const isToday = !day || day === vnToday();
    if (!q && !isToday) { out.innerHTML = `<div class="card card-pad">${emptyState('Xem ngày khác hôm nay: gõ tên GV, mã TC, tên hoặc mã HV, mã lớp rồi bấm Tìm')}</div>`; return; }
    if (!quiet && !isToday) out.innerHTML = `<div class="card card-pad">${loading(3)}<p class="small muted" style="margin:8px 0 0">Đang lấy lịch ngày ${fmtDate(day)} của GV / HV "${esc(q)}"…</p></div>`;
    try { const d = await api('/ican/monitor', { query: { q, day: day || '', stat: fStat, tool: fTool, limit } }); if (my === seq) { data = d; paint(); } }
    catch (e) { if (my === seq && !quiet) out.innerHTML = `<div class="card card-pad">${emptyState(e.message)}</div>`; }
  };
  const auto = () => { clearInterval(timer); timer = setInterval(() => { if (!document.body.contains(out)) return clearInterval(timer); if ($('#mon-auto', v).checked && (!day || day === vnToday()) && !document.hidden) load(true); }, 60000); };
  out.addEventListener('click', e => {
    const b = e.target.closest('[data-code]'); if (b) return openClassin(b.dataset.code, 'lớp');
  });
  $('#mon-stat', v).onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; fStat = b.dataset.s; limit = 150; $$('#mon-stat button', v).forEach(x => x.classList.toggle('active', x === b)); load(); };
  $('#mon-tool', v).onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; fTool = b.dataset.t; limit = 150; $$('#mon-tool button', v).forEach(x => x.classList.toggle('active', x === b)); load(); };
  const setDay = d => { day = d === vnToday() ? '' : d; $('#mon-day', v).value = d; load(); };
  $('#mon-day', v).value = vnToday();
  $('#mon-day', v).onchange = e => e.target.value && setDay(e.target.value);
  $('#mon-prev', v).onclick = () => setDay(shift(-1));
  $('#mon-next', v).onclick = () => setDay(shift(1));
  $('#mon-today', v).onclick = () => setDay(vnToday());
  $('#mon-form', v).onsubmit = e => { e.preventDefault(); limit = 150; load(); };
  load(); auto();
}

async function pageICL(v) {
  let t = ['gv', 'cl', 'mon'].includes(store.get('icl_tab')) ? store.get('icl_tab') : 'hv';
  v.innerHTML = pageHead('Tra cứu Admin ICL', 'Dữ liệu lấy trực tiếp từ Admin ICL (chỉ đọc).') + `
    <div class="doc-tabs" id="icl-tabs" role="tablist"><button role="tab" data-t="hv">Tra cứu HV</button><button role="tab" data-t="gv">Tra cứu GV</button><button role="tab" data-t="cl">Tra cứu lớp</button><button role="tab" data-t="mon">Check monitor</button></div>
    <div id="icl-body"></div>`;
  const show = () => {
    $$('#icl-tabs [data-t]', v).forEach(b => b.classList.toggle('active', b.dataset.t === t));
    ({ hv: pageHV, gv: pageGV, cl: pageClass, mon: pageMonitor })[t]($('#icl-body', v));
  };
  window.iclGo = tab => { t = tab; store.set('icl_tab', t); show(); };
  $('#icl-tabs', v).onclick = e => { const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === t) return; t = b.dataset.t; store.set('icl_tab', t); show(); };
  show();
}

/* ---------- khởi động ---------- */
App.start({
  onEnter: refreshPipNav,
  role: 'ctv', brand: 'Cổng CTV', subtitle: 'Cộng tác viên', loginHint: 'Tên đăng nhập dạng ctv.tenban (VD ctv.haott). Mật khẩu ban đầu do quản lý cấp.',
  nav: [
    { group: 'Tổng quan', items: [{ id: 'dashboard', label: 'Tổng quan', icon: 'home', render: pageDashboard },
      { id: 'notifications', label: 'Thông báo', icon: 'bell', render: pageNotifications }] },
    { group: 'Lịch làm', items: [
      { id: 'schedule', label: 'Lịch làm việc', icon: 'calendar', render: v => schedTabsCTV(v, 'schedule') },
      { id: 'availability', label: 'Đăng ký lịch rảnh', icon: 'checkSquare', render: pageAvailability },
      { id: 'team', hidden: true, navAs: 'schedule', label: 'Lịch team', icon: 'users', render: v => schedTabsCTV(v, 'team') },   // tab trong Lịch làm việc
      { id: 'swaps', label: 'Phiếu đổi ca', icon: 'swap', render: pageSwaps },
    ] },
    { group: 'Tra cứu', items: [
      { id: 'hv', label: 'Tra cứu Admin ICL', icon: 'search', render: pageICL, show: u => u.icl },
      { id: 'handbook', label: 'Cẩm nang', icon: 'book', write: ['subadmin'], render: pageHandbook },   // sub admin sửa được Cẩm nang
      { id: 'crm', label: 'Thao tác ở CRM', icon: 'video', render: pageCRM },
      { id: 'ph-videos', label: 'Video hướng dẫn PH', icon: 'play', render: pagePH },
      { id: 'docs', label: 'Document', icon: 'file', render: pageDocs },
    ] },
    { group: 'Cá nhân', items: [
      { id: 'salary', label: 'Tra cứu lương', icon: 'wallet', render: pageSalary },
      { id: 'qc', label: 'Lỗi QC', icon: 'alert', render: pageQC },
      { id: 'nhanxetqc', label: 'Nhận xét QC', icon: 'target', render: pagePIP },
      { id: 'logs', label: 'Nhật ký hoạt động', icon: 'list', render: pageLogs },
    ] },
  ],
});
