/* =========================================================
   Trang Quản trị
   ========================================================= */
const posName = id => (App.meta.positions.find(p => p.id === id) || {}).name || '';
const dowKey = dateStr => ((parseDate(dateStr).getDay() + 6) % 7) + 1; // 1 = T2 … 7 = CN

/* mở trang CTV dưới tên 1 người (chỉ xem) trong tab mới */
async function viewAsCTV(uid) {
  const w = window.open('about:blank', '_blank');   // mở ngay khi bấm để trình duyệt không chặn popup
  try {
    const r = await api(`/admin/view-as/${uid}`, { method: 'POST' });
    store.set('ctv_view_' + uid, r.token);
    if (w) w.location = `/ctv?view=${uid}`; else location.href = `/ctv?view=${uid}`;
  } catch (e) { if (w) w.close(); toast(e.message, 'error'); }
}

async function refreshSwapCount() {
  const [list, pip] = await Promise.all([api('/admin/swaps').catch(() => []), api('/admin/pip/unread').catch(() => ({}))]);
  App.setCount('swaps', list.filter(s => s.status === 'pending').length);
  qcCount('pip', pip.unread || 0); qcCount('qc', pip.qc_unread || 0);
}

/* =========================================================
   1. Tổng quan
   ========================================================= */
async function aDashboard(v) {
  let day = todayStr();
  v.innerHTML = pageHead('Tổng quan', 'Tình hình ca trực trong ngày.') + `
    <div class="filters"><input type="date" class="input" id="day" value="${day}"></div><div id="body">${loading()}</div>`;
  const load = async () => {
    const d = await api('/admin/dashboard', { query: { day } });
    App.setCount('swaps', d.pending_swaps); App.setCount('timesheet', d.pending_days);
    $('#body').innerHTML = `<div class="stats">
        <div class="stat"><div class="label">Ca trong ngày</div><div class="value">${d.total}</div></div>
        <div class="stat"><div class="label">Đang trong ca</div><div class="value">${d.working}</div></div>
        <div class="stat"><div class="label">Đã xong</div><div class="value">${d.done}</div></div>
        <div class="stat"><div class="label">Ngày chờ duyệt chấm công</div><div class="value ${d.pending_days ? 'accent' : ''}">${d.pending_days}</div></div>
        <div class="stat"><div class="label">Phiếu đổi ca chờ duyệt</div><div class="value">${d.pending_swaps}</div></div>
        <div class="stat"><div class="label">Đăng ký ${d.reg_key.length === 7 ? fmtYM(d.reg_key).toLowerCase() : 'tuần ' + fmtDM(d.reg_week)}</div><div class="value">${d.availability_submitted}<span class="muted" style="font-size:16px"> / ${d.active_ctv}</span></div></div>
      </div>
      <div class="card"><div class="card-head"><h2>Ca trực ${fmtDate(d.day)}</h2><a class="btn btn-sm" href="#schedule">Xếp lịch</a></div><div id="tbl"></div></div>`;
    dataTable($('#tbl'), d.schedule, [
      { label: 'Ca', render: s => `<b>${s.start}–${s.end}</b>` },
      { label: 'CTV', render: s => `${esc(s.username)}<br><span class="small muted">${esc(s.name)}</span>` },
      { label: 'Vị trí', render: s => `${esc(s.position || '')}<br><span class="small muted">${esc(s.team || '')}</span>` },
      { label: 'Trạng thái', render: attStatus },
    ], { pageSize: 50, empty: 'Không có ca nào trong ngày' });
  };
  $('#day').onchange = e => { day = e.target.value || todayStr(); load(); };
  load();
}

/* =========================================================
   2. Xếp lịch
   ========================================================= */
/* Duyệt lịch tuần (CTV mới thấy lịch) + đẩy lên tab "Lịch trực" của Google Sheet */
async function weekSyncDialog(start, after) {
  const end = ymd(addDays(parseDate(start), 6));
  modal({
    title: `Duyệt lịch tuần ${fmtDM(start)} – ${fmtDM(end)}`, wide: true,
    body: `<div id="ws">${loading()}</div>`,
    footer: `<span id="ws-st" class="small muted" style="margin-right:auto"></span><button class="btn" id="ws-un" hidden>Bỏ duyệt</button><button class="btn" id="ws-push" hidden>Chỉ đẩy lại lên Sheet</button><button class="btn" data-close>Đóng</button><button class="btn btn-primary" id="ws-ok" disabled>Duyệt lịch tuần</button>`,
    async onOpen(el, close) {
      el.querySelector('.modal').classList.add('modal-xl');
      let cfg, pv, wk;
      const setup = () => `<div class="notice" style="border-color:var(--border);background:var(--surface-2)">
          <b>Cài đặt 1 lần để portal tự ghi lịch vào sheet</b> <span class="muted small">(không bắt buộc — vẫn duyệt được, chỉ là chưa ghi sheet)</span>
          <ol class="small" style="margin:8px 0 8px 18px;line-height:1.7">
            <li>Mở <a href="${esc(pv ? pv.sheet_url : '#')}" target="_blank" rel="noopener">Google Sheet</a> → <b>Tiện ích mở rộng → Apps Script</b>.</li>
            <li>Xoá code mẫu, dán đoạn code bên dưới → bấm 💾 Lưu.</li>
            <li><b>Triển khai → Tùy chọn triển khai mới</b> → loại <b>Ứng dụng web</b>; Thực thi với tư cách: <b>Tôi</b>; Người có quyền truy cập: <b>Bất kỳ ai</b> → Triển khai → cho phép quyền.</li>
            <li>Sao chép <b>URL ứng dụng web</b> (dạng https://script.google.com/macros/s/…/exec) dán vào ô dưới → Lưu.</li>
          </ol>
          <div style="position:relative"><textarea class="input mono" id="ws-code" rows="7" readonly style="font-size:11.5px">${esc(cfg.script)}</textarea>
            <button class="btn btn-sm" id="ws-copy" style="position:absolute;right:8px;top:8px">${icon('copy')} Sao chép</button></div>
          <div class="form-row" style="margin-top:10px"><div class="field"><label>URL ứng dụng web (Apps Script)</label><input class="input" id="ws-url" value="${esc(cfg.url)}" placeholder="https://script.google.com/macros/s/…/exec"></div>
            <div class="field"><label>Link Google Sheet có tab “Lịch trực”</label><input class="input" id="ws-sheet" value="${esc(cfg.sheet)}"></div></div>
          <button class="btn" id="ws-save">Lưu cài đặt</button>
          <p class="small muted" style="margin-top:6px">Mã bảo mật trong code là riêng của portal này — không chia sẻ code ra ngoài.</p></div>`;
      const shiftLabel = g => ({ sang: 'Sáng', chieu: 'Chiều', toi: 'Tối' }[g] || g);
      const paint = () => {
        const ok = !!cfg.url;
        const warn = [...pv.missing.map(d => `Sheet chưa có cột ngày ${fmtDM(d)} — ngày này sẽ bỏ qua`), ...pv.unplaced.map(x => `Không có ô phù hợp: ${esc(x)}`),
          ...pv.days.flatMap(d => d.overflow).map(x => `Nhiều người hơn số ô (${esc(x)}) — gộp vào ô cuối bằng dấu /`)];
        const changed = pv.days.reduce((a, d) => a + d.values.filter((v, i) => v.trim() !== (d.current[i] || '').trim()).length, 0);
        $('#ws', el).innerHTML = `
          ${wk.approved_at ? `<div class="notice" style="border-color:var(--green);background:var(--green-soft)">Tuần này đã duyệt lúc ${hm(wk.approved_at)} ${fmtDate(wk.approved_at.slice(0, 10))} bởi ${esc(wk.approved_by)}${pv.approved ? ` · đã ghi sheet lúc ${hm(pv.approved.at)} ${fmtDate(pv.approved.at.slice(0, 10))}` : ''}.</div>` : ''}
          ${ok ? '' : setup()}
          <p class="small muted" style="margin:6px 0 10px">Xem trước nội dung sẽ ghi vào tab <b>${esc(pv.tab)}</b>, hàng ${pv.slots[0].row}–${pv.slots[pv.slots.length - 1].row}. Ô viền vàng là ô sẽ thay đổi (di chuột để xem giá trị đang có). Người đã có trong sheet được giữ nguyên ô.</p>
          ${warn.length ? `<div class="notice">${warn.map(w => `<div>• ${w}</div>`).join('')}</div>` : ''}
          <div class="table-wrap"><table class="table ws"><thead><tr><th>Hàng</th><th>Ca · vị trí</th>${pv.days.map(d => `<th>${dowOf(d.date)} ${fmtDM(d.date)}<span class="muted small"> · cột ${d.col}</span></th>`).join('')}</tr></thead><tbody>
            ${pv.slots.map((s, i) => `<tr class="${i && pv.slots[i - 1].shift !== s.shift ? 'sep' : ''}"><td class="muted mono">${s.row}</td><td class="nowrap"><b>${shiftLabel(s.shift)}</b> <span class="muted small">${s.kind === 'monitor' ? 'Monitor' : 'Page + Hotline'}</span></td>
              ${pv.days.map(d => { const v = d.values[i], c = (d.current[i] || '').trim(); const diff = v.trim() !== c;
                return `<td class="${diff ? 'diff' : ''}" ${diff ? `title="Đang là: ${esc(c || '(trống)')}"` : ''}>${esc(v) || '<span class="muted">—</span>'}</td>`; }).join('')}</tr>`).join('')}
          </tbody></table></div>`;
        $('#ws-st', el).textContent = changed ? `${changed} ô sẽ thay đổi` : 'Sheet đã khớp với lịch hiện tại';
        btns();
        $('#ws-copy', el)?.addEventListener('click', () => { navigator.clipboard.writeText(cfg.script).then(() => toast('Đã sao chép code')); });
        $('#ws-save', el)?.addEventListener('click', e => run(e.currentTarget, async () => {
          await api('/admin/sheet-sync/config', { method: 'PUT', body: { url: $('#ws-url', el).value, sheet: $('#ws-sheet', el).value } });
          toast('Đã lưu cài đặt'); await load();
        }));
      };
      const btns = () => {
        const ok = !!(cfg && cfg.url);
        $('#ws-ok', el).disabled = false;
        $('#ws-ok', el).textContent = wk.approved_at ? (ok ? 'Duyệt lại & đẩy lên Sheet' : 'Duyệt lại') : ok ? 'Duyệt & đẩy lên Sheet' : 'Duyệt lịch tuần';
        $('#ws-un', el).hidden = !wk.approved_at;
        $('#ws-push', el).hidden = !(wk.approved_at && ok);
      };
      const load = async () => {
        wk = await api('/admin/week', { query: { start } });
        try {
          [cfg, pv] = await Promise.all([api('/admin/sheet-sync/config'), api('/admin/sheet-sync/preview', { query: { start } })]);
          paint();
        } catch (e) {
          $('#ws', el).innerHTML = `<div class="notice">Không xem trước được Google Sheet: ${esc(e.message)}<br>Bạn vẫn có thể duyệt lịch trên portal.</div>`;
          btns();
        }
      };
      $('#ws-un', el).onclick = e => run(e.currentTarget, async () => {
        await api('/admin/week/unapprove', { method: 'POST', body: { start } }); toast('Đã bỏ duyệt — CTV tạm không thấy lịch tuần này'); close(); after && after();
      });
      $('#ws-push', el).onclick = e => run(e.currentTarget, async () => {
        const r = await api('/admin/sheet-sync/push', { method: 'POST', body: { start } }); toast(`Đã ghi ${r.days} ngày lên Google Sheet`); close(); after && after();
      });
      $('#ws-ok', el).onclick = async e => {
        const btn = e.currentTarget;
        const push = !!(cfg && cfg.url && pv);
        if (!(await confirmDialog(`Duyệt lịch tuần ${fmtDM(start)} – ${fmtDM(end)}?`, `CTV sẽ thấy lịch tuần này trên Cổng CTV (không gửi thông báo).${push ? ` Hàng ${pv.slots[0].row}–${pv.slots[pv.slots.length - 1].row} tab “${pv.tab}” trên Google Sheet sẽ được ghi theo lịch này.` : ''}`, 'Duyệt'))) return;
        run(btn, async () => {
          const r = await api('/admin/week/approve', { method: 'POST', body: { start, push } });
          if (r.push_error) toast(`Đã duyệt, nhưng chưa ghi được sheet: ${r.push_error}`, 'error');
          else toast(r.pushed ? 'Đã duyệt & ghi lên Google Sheet' : 'Đã duyệt lịch tuần');
          close(); after && after();
        });
      };
      load();
    },
  });
}

let boardStart = mondayOf(new Date()), boardMonth = null;
/* tháng (theo quy tắc đăng ký theo tháng: tuần thuộc tháng của ngày thứ 5) */
const monthOfWeek = d => ymOf(addDays(mondayOf(d), 3));
const shiftYM = (ym, n) => ymOf(new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1));
/* mặc định: từ ngày 20 xem tháng sau (đang chuẩn bị chia ca), trước đó xem tháng hiện tại */
const defaultMonth = () => { const n = new Date(); return n.getDate() >= 20 ? shiftYM(ymOf(n), 1) : monthOfWeek(n); };
async function aSchedule(v) {
  const shifts = App.meta.shifts;
  const avCache = {};
  let list = [], users = [], mon = null, curWeek = null;
  const monthMode = App.meta.reg_mode === 'month';   // CTV đăng ký theo tháng → có thêm tab Chia ca theo tháng
  let view = monthMode && store.get('sched_view') !== 'week' ? 'month' : 'week';
  if (!boardMonth) boardMonth = defaultMonth();
  v.innerHTML = pageHead('Xếp lịch', 'Bấm “+ Thêm” để xếp CTV vào ca, bấm vào tên CTV để sửa giờ vào / ra, ca hoặc vị trí.',
    `<button class="btn" id="copy">${icon('copy')} Sao chép tuần trước</button><button class="btn" id="auto">${icon('refresh')} Tự xếp ca</button><button class="btn btn-primary" id="sync">${icon('check')} Duyệt lịch tuần</button>`) + `
    <div class="filters">
      ${monthMode ? '<div class="seg" id="sview"><button data-v="month">Chia ca theo tháng</button><button data-v="week">Theo tuần</button></div>' : ''}
      <button class="btn btn-icon" id="prev" aria-label="Lùi">${icon('chevL')}</button>
      <button class="btn" id="this">Tuần này</button>
      <button class="btn btn-icon" id="next" aria-label="Tới">${icon('chevR')}</button>
      <strong id="range" style="margin-left:8px"></strong><span style="flex:1"></span>
    </div>
    <div id="wk-st"></div>
    <div class="card"><div class="table-wrap" id="board">${loading()}</div></div>
    <p class="small muted" style="margin-top:8px">Đây là lịch dự kiến. Thay đổi thực tế (PIC, vị trí, giờ vào muộn…) sửa ở mục <a href="#timesheet">Chấm công</a> rồi duyệt — lương tính theo bản đã duyệt.</p>`;

  const availability = async ym => avCache[ym] || (avCache[ym] = await api('/admin/availability', { query: { ym } })
    .then(a => { a.users.forEach(u => { u.slots = foldGay(u.slots); }); return a; }));

  const paintMode = () => {
    $$('#sview button').forEach(b => b.classList.toggle('active', b.dataset.v === view));
    const m = view === 'month';
    $('#copy').hidden = m;
    $('#auto').innerHTML = `${icon('refresh')} ${m ? 'Tự xếp ca cả tháng' : 'Tự xếp ca'}`;
    $('#sync').innerHTML = `${icon('check')} ${m ? 'Duyệt tuần kế tiếp' : 'Duyệt lịch tuần'}`;
    $('#this').textContent = m ? 'Tháng đang chia' : 'Tuần này';
  };
  const load = async () => {
    paintMode();
    if (view === 'month') return loadMonth();
    const end = addDays(boardStart, 6);
    $('#range').textContent = `${fmtDate(ymd(boardStart))} – ${fmtDate(ymd(end))}`;
    let wk;
    [list, users, wk] = await Promise.all([api('/admin/schedules', { query: { start: ymd(boardStart), end: ymd(end) } }), users.length ? users : api('/admin/users'),
      api('/admin/week', { query: { start: ymd(boardStart) } })]);
    curWeek = wk; paintWeek(wk);
    $('#board').innerHTML = boardHTML(Array.from({ length: 7 }, (_, i) => ymd(addDays(boardStart, i))));
  };
  /* chia ca theo tháng: các tuần của tháng xếp chồng, mỗi tuần 1 bảng như chế độ tuần */
  const WST = w => w.approved_at ? '<span class="badge green">Đã duyệt · CTV đã thấy</span>' : w.generated_at ? '<span class="badge amber">Chưa duyệt — CTV chưa thấy</span>'
    : w.auto_rows ? '<span class="badge amber">Có ca tự xếp</span>' : '<span class="badge">Chưa tự xếp</span>';
  const loadMonth = async () => {
    [mon, users] = await Promise.all([api('/admin/month', { query: { ym: boardMonth } }), users.length ? users : api('/admin/users')]);
    $('#range').innerHTML = `${fmtYM(boardMonth)} <span class="muted small" style="font-weight:400">(${fmtDM(mon.start)} – ${fmtDM(mon.end)})</span>`;
    list = await api('/admin/schedules', { query: { start: mon.start, end: mon.end } });
    const G = { sang: 'Sáng', chieu: 'Chiều', toi: 'Tối' };
    const short = mon.weeks.filter(w => !w.approved_at).flatMap(w => (w.report || {}).short || []);
    const nApproved = mon.weeks.filter(w => w.approved_at).length;
    const dl = mon.deadline.slice(11, 16) + ' ' + fmtDM(mon.deadline.slice(0, 10)), gt = mon.gen_time.slice(11, 16) + ' ' + fmtDM(mon.gen_time.slice(0, 10));
    $('#wk-st').innerHTML = `<div class="wk-st card card-pad">
      <div>${nApproved === mon.weeks.length ? '<span class="badge green">Đã duyệt cả tháng</span>' : nApproved ? `<span class="badge amber">Đã duyệt ${nApproved}/${mon.weeks.length} tuần — CTV chỉ thấy các tuần đã duyệt</span>` : mon.weeks.some(w => w.generated_at) ? '<span class="badge amber">Bản nháp tự xếp — chờ duyệt</span>' : mon.reg_open ? '<span class="badge blue">Đang nhận đăng ký</span>' : '<span class="badge">Chưa tự xếp</span>'}
        <span class="small muted">Tháng gồm các tuần có ngày thứ 5 thuộc ${fmtYM(boardMonth).toLowerCase()} (giống cách CTV đăng ký theo tháng). Xếp cả tháng một lần, nhưng <b>duyệt từng tuần</b>: CTV chỉ thấy tuần đã duyệt. Hạn đăng ký ${dl} · hệ thống tự xếp cả tháng lúc ${gt}, hoặc bấm “Tự xếp ca cả tháng”.</span></div>
      <div class="small muted" style="margin-top:6px">${mon.registered}/${mon.active_ctv} CTV đã đăng ký lịch rảnh ${fmtYM(boardMonth).toLowerCase()} · <a href="#availability" id="go-av">xem đăng ký</a></div>
      ${short.length ? `<div class="low-list" style="margin-top:8px">${short.map(x => `<span class="chip-low">${dowOf(x.date)} ${fmtDM(x.date)} · ${G[x.group] || x.group}: ${x.have}/${x.need} <b>thiếu ${x.need - x.have}</b>${x.registered <= x.have ? ' (hết người đăng ký)' : ''}</span>`).join('')}</div>` : ''}
    </div>`;
    $('#go-av').onclick = () => { avWeek = boardMonth; };
    $('#board').innerHTML = mon.weeks.map(w => {
      const d0 = parseDate(w.week);
      return `<div class="mweek"><div class="mweek-h"><b>Tuần ${fmtDM(w.week)} – ${fmtDM(ymd(addDays(d0, 6)))}</b> ${WST(w)}
        <span style="flex:1"></span><button class="btn btn-sm" data-wk="${w.week}">Xem tuần này</button><button class="btn btn-sm ${w.approved_at ? '' : 'btn-primary'}" data-wap="${w.week}">${w.approved_at ? 'Duyệt lại / bỏ duyệt' : 'Duyệt tuần này'}</button></div>
        ${boardHTML(Array.from({ length: 7 }, (_, i) => ymd(addDays(d0, i))))}</div>`;
    }).join('');
  };
  const boardHTML = days => {
    const shown = list;
    return `<div class="board"><div class="bh"></div>${days.map(d => `<div class="bh ${d === todayStr() ? 'today' : ''}">${dowOf(d)}<b>${fmtDM(d)}</b></div>`).join('')}
      ${mainShifts().map(sh => `<div class="br">${esc(sh.name)}<span>${sh.start}–${sh.end}</span></div>${days.map(d => {
        const items = shown.filter(s => s.date === d && shiftGroup(s.shift_code) === sh.code)  // ca gãy tối nằm chung dòng Tối
          .sort((a, b) => a.start.localeCompare(b.start) || a.username.localeCompare(b.username));
        const ni = needInfo(items.length, sh);
        return `<div class="cell">${ni.target ? `<div class="need ${ni.cls}">${ni.text}${ni.missing ? ` · thiếu ${ni.missing}` : ''}</div>` : ''}${items.map(s => `<div class="pill ${s.approved_at ? 'in' : ''} ${s.source === 'auto' ? 'auto' : ''}" data-edit-s="${s.id}" role="button" tabindex="0" title="Bấm để sửa giờ / ca · ${esc(s.name)} · ${s.start}–${s.end} · ${esc(s.position || '')}${s.source === 'auto' ? ' · hệ thống tự xếp' : ''}${s.approved_at ? ' · đã chấm công' : ''}">
          <span>${esc(s.username)} <span class="muted">${esc(s.position || '')}</span>${s.shift_code !== sh.code ? ` <span class="tag-mon">${esc(shortShift(s.shift_code))}</span>` : ''}${s.start !== sh.start || s.end !== sh.end ? `<br><span class="pill-time">${s.start}–${s.end}</span>` : ''}</span>
          ${s.approved_at ? '' : `<button class="rm" data-rm="${s.id}" aria-label="Xoá">×</button>`}</div>`).join('')}
          <button class="add-chip" data-add="${d}|${sh.code}">+ Thêm</button></div>`;
      }).join('')}`).join('')}</div>`;
  };

  $('#board').onclick = async e => {
    const wap = e.target.closest('[data-wap]');
    if (wap) return weekSyncDialog(wap.dataset.wap, load);
    const wkb = e.target.closest('[data-wk]');
    if (wkb) { boardStart = parseDate(wkb.dataset.wk); view = 'week'; store.set('sched_view', 'week'); return load(); }
    const rm = e.target.closest('[data-rm]'), add = e.target.closest('[data-add]'), pill = !rm && e.target.closest('[data-edit-s]');
    if (pill) editDialog(list.find(x => x.id === +pill.dataset.editS));
    if (rm) {
      const s = list.find(x => x.id === +rm.dataset.rm);
      if (!(await confirmDialog('Xoá ca này?', `${s.username} · ${fmtDate(s.date)} ${s.start}–${s.end}`, 'Xoá', true))) return;
      run(null, async () => { await api(`/admin/schedules/${s.id}`, { method: 'DELETE' }); toast('Đã xoá ca'); load(); });
    }
    if (add) {
      const [d, code] = add.dataset.add.split('|');
      assignDialog(d, shifts.find(s => s.code === code), await availability(ymd(mondayOf(parseDate(d)))));  // đăng ký theo tuần (+ lịch tháng nếu chưa đăng ký tuần)
    }
  };

  const sheetToast = (msg, r) => r && r.sheet_error ? toast(`${msg} — nhưng chưa ghi được sheet Lịch trực: ${r.sheet_error}`, 'error')
    : toast(r && r.sheet === 'updated' ? `${msg} · đã cập nhật sheet Lịch trực` : msg);
  /* sửa 1 ca đã xếp: người trực, ca, giờ vào / ra, vị trí, ghi chú */
  function editDialog(s) {
    modal({
      title: `Sửa ca · ${esc(s.username)} · ${dowOf(s.date)} ${fmtDate(s.date)}`,
      body: `${s.approved_at ? '<div class="notice" style="margin-top:0">Ca này đã chấm công — sửa / xoá ở đây thì Bảng lương CTV tự cập nhật theo.</div>' : ''}<div class="field"><label>CTV trực (PIC)</label><select class="input" id="es-user">${users.filter(u => u.active || u.id === s.user_id).sort((a, b) => a.username.localeCompare(b.username)).map(u => `<option value="${u.id}" ${u.id === s.user_id ? 'selected' : ''}>${esc(u.username)} · ${esc(u.name)}</option>`).join('')}</select>
          <span class="hint">Đổi ca ngoài web thì chọn người làm thay — hệ thống ghi “Đổi ca: A → B” vào chấm công.</span></div>
        <div class="field"><label>Ca</label><select class="input" id="es-shift">${shifts.map(x => `<option value="${x.code}" ${x.code === s.shift_code ? 'selected' : ''}>${esc(x.name)} (${x.start}–${x.end})</option>`).join('')}</select></div>
        <div class="form-row"><div class="field"><label>Giờ vào</label><input type="time" class="input" id="es-start" value="${s.start}" step="300"></div>
          <div class="field"><label>Giờ ra</label><input type="time" class="input" id="es-end" value="${s.end}" step="300"></div></div>
        <div class="field"><label>Vị trí</label><select class="input" id="es-pos">${App.meta.positions.map(p => `<option value="${p.id}" ${p.id === s.position_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Ghi chú</label><input class="input" id="es-note" value="${esc(s.note || '')}" placeholder="VD: vào muộn 30p, kèm CTV…"></div>`,
      footer: `<button class="btn btn-danger" id="es-del" style="margin-right:auto">Xoá ca</button><button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="es-ok">Lưu</button>`,
      onOpen(el, close) {
        searchSelect($('#es-user', el));
        $('#es-shift', el).onchange = e => { const x = shifts.find(y => y.code === e.target.value); $('#es-start', el).value = x.start; $('#es-end', el).value = x.end; };
        $('#es-ok', el).onclick = ev => run(ev.currentTarget, async () => {
          if (!$('#es-user', el).value) throw new Error('Vui lòng chọn CTV trực trong danh sách gợi ý');
          const r = await api(`/admin/schedules/${s.id}`, { method: 'PUT', body: { user_id: +$('#es-user', el).value, shift_code: $('#es-shift', el).value, start: $('#es-start', el).value, end: $('#es-end', el).value,
            position_id: +$('#es-pos', el).value, note: $('#es-note', el).value } });
          close(); sheetToast('Đã sửa ca', r); load();
        });
        $('#es-del', el).onclick = async ev => {
          if (!(await confirmDialog('Xoá ca này?', `${s.username} · ${fmtDate(s.date)} ${s.start}–${s.end}${s.approved_at ? ' — ca đã chấm công, lương của ca này sẽ bị trừ khỏi Bảng lương' : ''}`, 'Xoá', true))) return;
          run(ev.currentTarget, async () => { const r = await api(`/admin/schedules/${s.id}`, { method: 'DELETE' }); close(); sheetToast('Đã xoá ca', r); load(); });
        };
      },
    });
  }

  function assignDialog(d, sh, av) {
    const taken = new Set(list.filter(s => s.date === d && t2m(s.start) < t2m(sh.end) && t2m(s.end) > t2m(sh.start)).map(s => s.user_id));
    const main = shifts.find(x => x.code === shiftGroup(sh.code)) || sh;
    const grp = shiftVariants(main).length ? shiftVariants(main) : [sh];
    const multi = grp.length > 1;   // Tối: Ca full / Ca gãy → admin chọn ca cho từng CTV
    const key = `${dowKey(d)}-${sh.code}`, gkey = `${dowKey(d)}-${shiftGroup(sh.code)}`;  // ca gãy tối → xem đăng ký ca Tối
    const ctvs = users.filter(u => u.role === 'ctv' && u.active && !taken.has(u.id)).map(u => {
      const a = av.users.find(x => x.id === u.id);
      if (multi) {
        const regs = grp.filter(x => a && a.slots[`${dowKey(d)}-${x.code}`]);
        const code = (regs.find(x => x.code === sh.code) || regs[0] || sh).code;
        return { ...u, regs, code, fit: regs.length ? 2 : 0, a };
      }
      const slot = a && (a.slots[key] || a.slots[gkey]);
      const fit = !slot ? 0 : (t2m(slot.start) <= t2m(sh.start) && t2m(slot.end) >= t2m(sh.end)) ? 2 : 1;
      return { ...u, slot, fit };
    }).sort((a, b) => b.fit - a.fit || a.username.localeCompare(b.username));
    const fitBadge = c => multi
      ? (c.regs.length ? c.regs.map(x => { const z = c.a.slots[`${dowKey(d)}-${x.code}`]; return `<span class="badge green" title="Đã đăng ký ${isGay(x) ? 'ca gãy — chọn khung giờ bên cạnh' : z.start + '–' + z.end}">ĐK ${esc(variantLabel(x))}</span>`; }).join(' ') : '<span class="badge">Chưa đăng ký</span>')
      : c.fit === 2 ? `<span class="badge green">Rảnh ${c.slot.start}–${c.slot.end}</span>` : c.fit === 1 ? `<span class="badge amber">Rảnh một phần ${c.slot.start}–${c.slot.end}</span>` : '<span class="badge">Chưa đăng ký</span>';
    const pickShift = c => multi ? `<select class="input as-ca" data-ca="${c.id}" style="width:auto;height:30px;padding:0 6px;font-size:13px" title="Ca xếp cho ${esc(c.username)}">${grp.map(x => `<option value="${x.code}" ${x.code === c.code ? 'selected' : ''}>${esc(variantLabel(x))} ${x.start}–${x.end}</option>`).join('')}</select>` : '';
    modal({
      title: `Xếp ca · ${esc(main.name)} ${dowOf(d)} ${fmtDate(d)}`, wide: true,
      body: `<div class="form-row">
          <div class="field"><label>Vị trí</label><select class="input" id="as-pos">${App.meta.positions.map(p => `<option value="${p.id}">${esc(p.name)} · ${esc((App.meta.teams.find(t => t.id === p.team_id) || {}).name || '')}</option>`).join('')}</select></div>
          ${multi ? '' : `<div class="field"><label>Giờ làm</label><div style="display:flex;gap:8px;align-items:center"><input type="time" class="input" id="as-start" value="${sh.start}" step="900"> – <input type="time" class="input" id="as-end" value="${sh.end}" step="900"></div></div>`}
        </div>
        ${multi ? `<p class="small muted" style="margin:-4px 0 10px">Chọn <b>Ca full</b> hoặc <b>Ca gãy</b> cho từng CTV (mặc định theo ca bạn ấy đăng ký). Giờ làm theo ca đã chọn — cần giờ khác thì bấm vào tên sau khi xếp để sửa.</p>` : ''}
        <div class="field"><label>Chọn CTV (có thể chọn nhiều)</label>
          <div class="search" style="margin-bottom:8px">${icon('search')}<input class="input full" id="as-q" placeholder="Tìm CTV"></div>
          <div id="as-list" style="max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px">
          ${ctvs.length ? ctvs.map(c => `<label data-name="${esc((c.username + ' ' + c.name).toLowerCase())}" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid var(--border);cursor:pointer;flex-wrap:wrap">
            <input type="checkbox" value="${c.id}"><span style="flex:1;min-width:140px"><b>${esc(c.username)}</b> <span class="muted">${esc(c.name)}</span></span>${fitBadge(c)}${pickShift(c)}</label>`).join('') : emptyState('Tất cả CTV đều đã có ca trùng giờ')}
          </div></div>`,
      footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="as-ok">Xếp ca</button>`,
      onOpen(el, close) {
        $('#as-q', el).oninput = e => { const q = foldVi(e.target.value.trim()); $$('#as-list label', el).forEach(l => { l.hidden = !foldVi(l.dataset.name).includes(q); }); };
        // chọn ca cho 1 CTV thì tự tích chọn bạn ấy
        $$('.as-ca', el).forEach(x => { x.onchange = () => { x.closest('label').querySelector('input[type=checkbox]').checked = true; }; });
        $('#as-ok', el).onclick = ev => run(ev.currentTarget, async () => {
          const ids = $$('#as-list input:checked', el).map(i => +i.value);
          if (!ids.length) throw new Error('Chưa chọn CTV nào');
          const pos = +$('#as-pos', el).value, errors = [];
          for (const id of ids) {
            let body;
            if (multi) { const x = grp.find(y => y.code === $(`[data-ca="${id}"]`, el).value); body = { shift_code: x.code, start: x.start, end: x.end }; }
            else body = { shift_code: sh.code, start: $('#as-start', el).value, end: $('#as-end', el).value };
            await api('/admin/schedules', { method: 'POST', body: { ...body, date: d, position_id: pos, user_id: id } }).catch(e => errors.push(e.message));
          }
          close(); load();
          errors.length ? toast(`Xếp được ${ids.length - errors.length}/${ids.length}. ${errors[0]}`, 'error') : toast(`Đã xếp ${ids.length} CTV`);
        });
      },
    });
  }

  $('#sync').onclick = () => {
    if (view !== 'month') return weekSyncDialog(ymd(boardStart), load);
    // theo tháng: duyệt từng tuần — mở tuần sớm nhất chưa duyệt (có ca)
    const w = mon.weeks.find(x => !x.approved_at && (x.generated_at || x.auto_rows));
    if (!w) return toast('Các tuần có lịch của tháng này đều đã duyệt', 'info');
    weekSyncDialog(w.week, load);
  };
  $('#auto').onclick = async e => {
    const btn = e.currentTarget;
    if (view === 'month') {
      if (!(await confirmDialog(`Tự xếp ca ${fmtYM(boardMonth).toLowerCase()}?`, `Hệ thống xếp cả tháng (${fmtDM(mon.start)} – ${fmtDM(mon.end)}) theo đăng ký lịch rảnh tháng và chỉ tiêu từng ca, chia đều giờ giữa các CTV. Ca bạn đã xếp tay được giữ nguyên; tuần đã duyệt không bị đụng tới.`, 'Tự xếp'))) return;
      return run(btn, async () => {
        const r = await api('/admin/month/auto', { method: 'POST', body: { ym: boardMonth } });
        const skip = r.weeks.filter(w => w.skipped).length;
        toast(`Đã tự xếp ${r.added} ca${r.short.length ? ` · ${r.short.length} ô còn thiếu người` : ''}${skip ? ` · bỏ qua ${skip} tuần đã duyệt` : ''}`); load();
      });
    }
    const wasApproved = curWeek && curWeek.approved_at;
    if (!(await confirmDialog(`Tự xếp ca tuần ${fmtDM(ymd(boardStart))}?`, 'Hệ thống xếp theo đăng ký lịch rảnh và chỉ tiêu từng ca. Ca bạn đã xếp tay được giữ nguyên; các ca tự xếp trước đó (chưa chấm công) sẽ được xếp lại. Ngày đã chốt công được giữ nguyên, không xếp thêm.'
      + (wasApproved ? ' Tuần này đang ở trạng thái đã duyệt — xếp xong sẽ thành bản nháp, bạn kiểm tra rồi bấm “Duyệt lịch tuần” lại để CTV thấy.' : ''), 'Tự xếp'))) return;
    run(btn, async () => {
      const r = await api('/admin/week/auto', { method: 'POST', body: { start: ymd(boardStart) } });
      const lk = r.locked_days || [];
      toast(`Đã tự xếp ${r.added} ca${r.short.length ? ` · ${r.short.length} ô còn thiếu người` : ''}${lk.length ? ` · giữ nguyên ngày đã chốt công: ${lk.map(fmtDM).join(', ')}` : ''}`); load();
    });
  };
  function paintWeek(wk) {
    const G = { sang: 'Sáng', chieu: 'Chiều', toi: 'Tối' };
    const dl = wk.deadline.slice(11, 16) + ' ' + fmtDM(wk.deadline.slice(0, 10)), gt = wk.gen_time.slice(11, 16) + ' ' + fmtDM(wk.gen_time.slice(0, 10));
    const byMonth = wk.reg_mode === 'month', regLbl = byMonth ? 'theo tháng (' + fmtYM(wk.reg_key).toLowerCase() + ')' : 'theo tuần';
    const rep_ = wk.report || {};
    const status = wk.approved_at ? `<span class="badge green">Đã duyệt</span> <span class="small muted">${esc(wk.approved_by || '')} · ${hm(wk.approved_at)} ${fmtDate(wk.approved_at.slice(0, 10))} — CTV đã thấy lịch. Vẫn sửa được (bấm vào tên để đổi người / giờ); thay đổi hiện ngay cho CTV${wk.sync ? ' và tự cập nhật sheet' : ''}.</span>`
      : wk.generated_at ? `<span class="badge amber">Bản nháp tự xếp — chờ duyệt</span> <span class="small muted">${esc(wk.generated_by || '')} xếp lúc ${hm(wk.generated_at)} ${fmtDate(wk.generated_at.slice(0, 10))}. CTV chưa thấy lịch tuần này cho tới khi bạn bấm “Duyệt lịch tuần”.</span>`
      : byMonth && wk.registered_week ? `<span class="badge">Chưa tự xếp</span> <span class="small muted">CTV đăng ký ${regLbl}${wk.reg_open ? ' — vẫn đang nhận đăng ký' : ''} · hệ thống tự xếp lúc ${gt}, hoặc bấm “Tự xếp ca” để xếp ngay.</span>`
      : !byMonth && wk.reg_open ? `<span class="badge blue">Đang nhận đăng ký</span> <span class="small muted">Hạn chót ${dl} · tự xếp ca lúc ${gt}</span>`
      : wk.registered_week ? `<span class="badge">Chưa tự xếp</span> <span class="small muted">Hạn đăng ký đã qua (${dl}). Bấm “Tự xếp ca” để xếp ngay.</span>`
      : `<span class="badge">Lịch xếp tay</span> <span class="small muted">Tuần này không có CTV đăng ký ${regLbl} — lịch do admin xếp, CTV đang thấy bình thường.</span>`;
    $('#wk-st').innerHTML = `<div class="wk-st card card-pad">
      <div style="display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap"><div style="flex:1;min-width:240px">${status}</div>
        ${wk.approved_at ? '<button class="btn btn-sm" id="wk-un" title="CTV tạm không thấy lịch tuần này cho tới khi duyệt lại">Bỏ duyệt lịch tuần</button>' : ''}</div>
      <div class="small muted" style="margin-top:6px">${wk.registered_week}/${wk.active_ctv} CTV đã đăng ký ${regLbl}${wk.registered > wk.registered_week ? ` (+${wk.registered - wk.registered_week} bạn dùng lịch rảnh ${byMonth ? 'tuần' : 'tháng'})` : ''} · <a href="#availability" id="go-av">xem đăng ký</a>${wk.sync ? ` · đã ghi sheet lúc ${hm(wk.sync.at)} ${fmtDate(wk.sync.at.slice(0, 10))}` : ''}</div>
      ${!wk.approved_at && rep_.short && rep_.short.length ? `<div class="low-list" style="margin-top:8px">${rep_.short.map(x => `<span class="chip-low">${dowOf(x.date)} ${fmtDM(x.date)} · ${G[x.group] || x.group}: ${x.have}/${x.need} <b>thiếu ${x.need - x.have}</b>${x.registered <= x.have ? ' (hết người đăng ký)' : ''}</span>`).join('')}</div>` : ''}
      ${!wk.approved_at && rep_.no_monitor && rep_.no_monitor.length ? `<p class="small" style="margin-top:6px;color:var(--amber)">Ca tối chưa có Monitor: ${rep_.no_monitor.map(fmtDM).join(', ')}</p>` : ''}
    </div>`;
    $('#go-av').onclick = () => { avWeek = byMonth ? wk.reg_key : ymd(boardStart); };
    const un = $('#wk-un');
    if (un) un.onclick = async () => {
      if (!(await confirmDialog(`Bỏ duyệt lịch tuần ${fmtDM(ymd(boardStart))}?`, 'CTV tạm không thấy lịch tuần này cho tới khi bạn duyệt lại. Ca đã chốt công không bị ảnh hưởng.', 'Bỏ duyệt'))) return;
      run(un, async () => { await api('/admin/week/unapprove', { method: 'POST', body: { start: ymd(boardStart) } }); toast('Đã bỏ duyệt lịch tuần'); load(); });
    };
  }
  $('#prev').onclick = () => { if (view === 'month') boardMonth = shiftYM(boardMonth, -1); else boardStart = addDays(boardStart, -7); load(); };
  $('#next').onclick = () => { if (view === 'month') boardMonth = shiftYM(boardMonth, 1); else boardStart = addDays(boardStart, 7); load(); };
  $('#this').onclick = () => { if (view === 'month') boardMonth = defaultMonth(); else boardStart = mondayOf(new Date()); load(); };
  if ($('#sview')) $('#sview').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; view = b.dataset.v; store.set('sched_view', view);
    if (view === 'month') boardMonth = monthOfWeek(boardStart); else if (mon) boardStart = parseDate(mon.weeks[0].week); load(); };
  $('#copy').onclick = async e => {
    if (!(await confirmDialog('Sao chép tuần trước?', `Toàn bộ ca của tuần ${fmtDate(ymd(addDays(boardStart, -7)))} sẽ được chép sang tuần đang xem. Ca bị trùng giờ sẽ được bỏ qua.`, 'Sao chép'))) return;
    run(e.currentTarget, async () => {
      const r = await api('/admin/schedules/copy-week', { method: 'POST', body: { from: ymd(addDays(boardStart, -7)), to: ymd(boardStart) } });
      toast(`Đã thêm ${r.added} ca`); load();
    });
  };
  load();
}

/* =========================================================
   3. Lịch rảnh CTV
   ========================================================= */
let avWeek = null;
async function aAvailability(v) {
  const thisMon = mondayOf(new Date()), now = new Date();
  const mode = App.meta.reg_mode === 'month' ? 'month' : 'week';
  const opts = mode === 'month'
    ? [-1, 0, 1, 2].map(i => ymOf(new Date(now.getFullYear(), now.getMonth() + i, 1)))
    : [-1, 0, 1, 2].map(i => ymd(addDays(thisMon, 7 * i)));
  let ym = avWeek && (avWeek.length === 7) === (mode === 'month') ? avWeek : opts[2];
  avWeek = null;
  const wl = w => `${fmtDM(w)} – ${fmtDM(ymd(addDays(parseDate(w), 6)))}`;
  const optLabel = mode === 'month'
    ? w => w === opts[1] ? 'Tháng này' : fmtYM(w)
    : w => w === ymd(thisMon) ? 'Tuần này' : w < ymd(thisMon) ? 'Tuần trước' : 'Tuần ' + wl(w);
  const shifts = regShifts();   // các ca gãy gộp thành 1 dòng "Ca gãy"
  // ca chính có ca phụ (Tối = Ca full + Ca gãy): CTV đăng ký ca nào trong nhóm cũng tính là rảnh ca Tối
  const isMainMulti = s => s.code === shiftGroup(s.code) && shiftVariants(s).length > 1;
  const regd = (u, k, s) => isMainMulti(s) ? shiftVariants(s).some(x => u.slots[`${k}-${x.code}`]) : !!u.slots[`${k}-${s.code}`];
  const regNote = (u, k, s) => { const n = (isMainMulti(s) ? shiftVariants(s) : [s]).map(x => (u.slots[`${k}-${x.code}`] || {}).note).find(Boolean);
    return n ? `<div class="small" style="margin-top:4px">📝 ${esc(n)}</div>` : ''; };
  const regText = (u, k, s) => (isMainMulti(s) ? shiftVariants(s) : [s]).filter(x => u.slots[`${k}-${x.code}`])
    .map(x => { const z = u.slots[`${k}-${x.code}`]; return `<span class="badge accent">${isMainMulti(s) ? esc(variantLabel(x)) + ' ' : ''}${z.start}–${z.end}</span>`; }).join(' ') + regNote(u, k, s);
  v.innerHTML = pageHead('Lịch rảnh CTV', mode === 'month'
      ? 'CTV đăng ký 1 lần cho cả tháng (những ca rảnh hằng tuần), tự chốt 19:00 ngày 29 của tháng trước. 20:00 Chủ nhật hệ thống tự xếp ca tuần tới theo lịch tháng để bạn duyệt ở mục Xếp lịch.'
      : 'CTV đăng ký theo tuần, tự chốt 19:00 Chủ nhật; 20:00 hệ thống tự xếp ca để bạn duyệt ở mục Xếp lịch.') + `
    <div class="filters" style="margin-bottom:8px"><span class="small muted">Mở đăng ký theo</span>
      <div class="seg" id="mode"><button data-m="week" class="${mode === 'week' ? 'active' : ''}">Tuần</button><button data-m="month" class="${mode === 'month' ? 'active' : ''}">Tháng</button></div></div>
    <div class="filters"><div class="seg" id="wk">${opts.map(w => `<button data-w="${w}">${optLabel(w)}</button>`).join('')}</div>
      <span style="flex:1"></span><span id="toggle"></span><button class="btn" id="to-board">${icon('calendar')} ${mode === 'month' ? 'Xếp lịch' : 'Xếp lịch tuần này'}</button></div>
    <div id="body">${loading()}</div>`;
  const load = async () => {
    const d = await api('/admin/availability', { query: { ym } });
    d.users.forEach(u => { u.slots = foldGay(u.slots); });   // CTV đăng ký 1 ô "Ca gãy" chung
    $$('#wk button').forEach(b => b.classList.toggle('active', b.dataset.w === ym));
    $('#toggle').innerHTML = `<span class="badge ${d.open ? 'green' : ''}" style="margin-right:8px">${!d.open ? 'Đã chốt đăng ký' : mode === 'month' ? 'Đang mở · hạn 19:00 ngày ' + fmtDM(d.deadline.slice(0, 10)) : 'Đang mở · hạn 19:00 CN ' + fmtDM(ymd(addDays(parseDate(ym), -1)))}</span>
      <button class="btn" id="tg">${d.open ? (mode === 'month' ? 'Đóng đăng ký' : 'Đóng sớm') : (mode === 'month' ? 'Mở đăng ký' : 'Mở lại đăng ký')}</button>`;
    $('#tg').onclick = e => run(e.currentTarget, async () => { await api('/admin/reg-month', { method: 'PUT', body: { ym, open: !d.open } }); toast('Đã cập nhật'); load(); });
    const c = { submitted: 0, draft: 0, empty: 0 }; d.users.forEach(u => c[u.status || 'empty']++); d.users.forEach(u => { u.status = u.status || 'empty'; });
    const max = Math.max(1, d.users.length);
    const fromMonth = d.users.filter(u => u.source === 'month').length;
    $('#body').innerHTML = `${fromMonth ? `<div class="notice">${fromMonth} CTV chưa đăng ký theo tuần — đang hiển thị <b>lịch rảnh đăng ký theo tháng</b> của các bạn (nhãn “theo tháng”). Hệ thống cũng dùng lịch này khi tự xếp ca nếu bạn ấy không đăng ký tuần.</div>` : ''}<div class="stats">
        <div class="stat"><div class="label">Đã gửi đăng ký</div><div class="value">${c.submitted}</div></div>
        <div class="stat"><div class="label">Chưa gửi (nháp)</div><div class="value">${c.draft}</div></div>
        <div class="stat"><div class="label">Chưa nộp</div><div class="value ${c.empty ? 'accent' : ''}">${c.empty}</div></div></div>
      ${(() => { const low = []; shifts.forEach(s => [1, 2, 3, 4, 5, 6, 7].forEach(k => { const ni = needInfo(d.users.filter(u => regd(u, k, s)).length, s, true); if (ni.missing) low.push(`<button class="chip-low" data-slot="${k}-${s.code}">${k === 7 ? 'CN' : 'T' + (k + 1)} · ${esc(regName(s).replace(/^ca\s+/i, ''))}: ${ni.text} <b>thiếu ${ni.missing}</b></button>`); }));
        return `<div class="card card-pad"><h2 style="font-size:15px;margin-bottom:10px">Ca còn thiếu CTV ${low.length ? `<span class="badge red">${low.length}</span>` : ''}</h2>${low.length ? `<div class="low-list">${low.join('')}</div>` : '<p class="muted">✓ Tất cả các ca đã đủ CTV đăng ký</p>'}</div>`; })()}
      <div class="card card-pad"><h2 style="font-size:15px;margin-bottom:4px">Số CTV rảnh theo khung (đã chốt + nháp)</h2><p class="small muted" style="margin-bottom:12px">Đỏ: thiếu so với chỉ tiêu · xanh: đủ. Bấm vào ô để xem CTV nào đã đăng ký.</p>
        <div class="table-wrap"><div class="heat" style="min-width:560px"><div></div>${[1, 2, 3, 4, 5, 6, 7].map(k => `<div class="h">${k === 7 ? 'CN' : 'T' + (k + 1)}</div>`).join('')}
        ${shifts.map(s => `<div class="r">${esc(isMainMulti(s) ? s.name + ' (tổng)' : regName(s))}</div>${[1, 2, 3, 4, 5, 6, 7].map(k => {
          const n = d.users.filter(u => regd(u, k, s)).length; const ni = needInfo(n, s, true);
          return ni.target ? `<button class="c need-c ${ni.cls}" data-slot="${k}-${s.code}">${ni.text}${ni.missing ? `<small>thiếu ${ni.missing}</small>` : ''}</button>`
            : `<button class="c" data-slot="${k}-${s.code}" style="background:color-mix(in srgb, var(--accent) ${Math.round(n / max * 70)}%, var(--surface-2));color:${n / max > .45 ? '#fff' : 'var(--text)'}">${n}</button>`;
        }).join('')}`).join('')}</div></div></div>
      <div class="card"><div class="card-head"><h2>Danh sách CTV</h2>
        <button class="btn btn-sm" id="exp">${icon('download')} Xuất Excel</button></div><div id="tbl"></div></div>`;
    const ST = { submitted: ['Đã gửi', 'green'], draft: ['Nháp', 'amber'], empty: ['Chưa đăng ký', ''] };
    // lead sửa / đăng ký hộ (CTV báo đổi lịch) — lưu là "Đã gửi", sửa được cả khi đã chốt
    const saveFor = (u, slots) => api('/admin/availability', { method: 'PUT', body: { user_id: u.id, ym, slots } });
    const editDialog = u => {
      const slots = JSON.parse(JSON.stringify(u.slots));
      const cells = () => `<div class="table-wrap"><table class="table av-edit"><thead><tr><th></th>${[1, 2, 3, 4, 5, 6, 7].map(k => `<th>${k === 7 ? 'CN' : 'T' + (k + 1)}</th>`).join('')}</tr></thead>
        <tbody>${shifts.map(s => `<tr><td><b>${esc(regName(s))}</b><br><span class="small muted">${s.start}–${s.end}</span></td>${[1, 2, 3, 4, 5, 6, 7].map(k => { const key = `${k}-${s.code}`, x = slots[key];
          return `<td><button type="button" class="slot ${x ? 'on' : ''}" data-k="${key}" aria-pressed="${!!x}">${x ? '✓ Rảnh' : '+'}</button>${x && x.note ? `<div class="small" title="${esc(x.note)}">📝 ${esc(x.note)}</div>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
      modal({ title: `Sửa lịch rảnh · ${esc(u.username)} — ${esc(u.name)}`, wide: true,
        body: `<p class="small muted" style="margin-bottom:10px">Bấm ô để bật / tắt ca rảnh theo lịch CTV báo. ${ym.length === 7 ? 'Lịch tháng ' + fmtYM(ym) + ' (áp dụng hằng tuần)' : 'Tuần ' + wl(ym)}. Lưu xong tính là <b>Đã gửi</b> và dùng khi chia ca (kể cả đã chốt đăng ký).${u.source === 'month' ? ' Đang hiện lịch theo tháng — lưu sẽ thành lịch riêng của tuần này.' : ''}</p><div id="ed-grid">${cells()}</div>`,
        footer: `<span class="small muted" id="ed-n" style="margin-right:auto"></span><button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="ed-ok">Lưu lịch rảnh</button>`,
        onOpen(el, close) {
          const cnt = () => { $('#ed-n', el).textContent = `${Object.keys(slots).length} ca rảnh / tuần`; };
          cnt();
          $('#ed-grid', el).onclick = ev => {
            const b = ev.target.closest('[data-k]'); if (!b) return;
            const key = b.dataset.k, s = shifts.find(x => x.code === key.slice(key.indexOf('-') + 1));
            if (slots[key]) delete slots[key]; else slots[key] = { start: s.start, end: s.end };
            $('#ed-grid', el).innerHTML = cells(); cnt();
          };
          $('#ed-ok', el).onclick = ev => run(ev.currentTarget, async () => { await saveFor(u, slots); toast(`Đã lưu lịch rảnh ${u.username}`); close(); load(); });
        } });
    };
    $('#body').onclick = e => {
      const c = e.target.closest('[data-slot]'); if (!c) return;
      const key = c.dataset.slot, [k, code] = [+key.split('-')[0], key.slice(key.indexOf('-') + 1)];
      const s = shifts.find(x => x.code === code), who = d.users.filter(u => regd(u, k, s));
      const ni = needInfo(who.length, s, true);
      modal({ title: `${k === 7 ? 'Chủ nhật' : 'Thứ ' + (k + 1)} · ${esc(isMainMulti(s) ? s.name : regName(s))} (${s.start}–${s.end})`,
        body: `<p style="margin-bottom:10px">${ni.target ? `Đã đăng ký <b>${who.length}</b> / cần <b>${ni.target}</b> CTV${ni.missing ? ` — <span class="accent">thiếu ${ni.missing}</span>` : ' — đủ'}` : `<b>${who.length}</b> CTV đăng ký`}</p>
          ${who.length ? `<table class="table"><tbody>${who.map(u => `<tr><td><b>${esc(u.username)}</b><br><span class="small muted">${esc(u.name)}</span></td><td>${regText(u, k, s)}</td><td><span class="badge ${ST[u.status][1]}">${ST[u.status][0]}</span></td><td class="right"><button class="btn btn-sm" data-rm="${u.id}" title="CTV báo không rảnh khung này nữa">Bỏ</button></td></tr>`).join('')}</tbody></table>` : emptyState('Chưa có CTV nào đăng ký khung này')}
          <div class="filters" style="margin-top:12px"><span class="small muted">CTV báo rảnh thêm:</span>
            <select class="input" id="add-u" style="flex:1;min-width:160px"><option value="">— Chọn CTV —</option>${d.users.filter(u => !who.includes(u)).map(u => `<option value="${u.id}">${esc(u.username)} · ${esc(u.name)}</option>`).join('')}</select>
            ${isMainMulti(s) ? `<select class="input" id="add-v" style="width:auto">${regVariants(s).map(x => `<option value="${x.code}">${esc(variantLabel(x))}</option>`).join('')}</select>` : ''}
            <button class="btn btn-primary" id="add-ok">Thêm</button></div>`,
        onOpen(el, close) {
          el.addEventListener('click', ev => {
            const rm = ev.target.closest('[data-rm]'); if (!rm) return;
            const u = d.users.find(x => x.id === +rm.dataset.rm), slots = { ...u.slots };
            (isMainMulti(s) ? shiftVariants(s) : [s]).forEach(x => delete slots[`${k}-${x.code}`]);
            run(rm, async () => { await saveFor(u, slots); toast(`Đã bỏ ${u.username} khỏi khung này`); close(); load(); });
          });
          $('#add-ok', el).onclick = ev => {
            const u = d.users.find(x => x.id === +$('#add-u', el).value); if (!u) return toast('Chọn CTV', 'error');
            const x = shifts.concat(App.meta.shifts).find(z => z.code === ($('#add-v', el) ? $('#add-v', el).value : s.code));
            run(ev.currentTarget, async () => { await saveFor(u, { ...u.slots, [`${k}-${x.code}`]: { start: x.start, end: x.end } }); toast(`Đã thêm ${u.username}`); close(); load(); });
          };
        } });
       };
    dataTable($('#tbl'), d.users, [
      { label: 'CTV', render: u => `<b>${esc(u.username)}</b><br><span class="small muted">${esc(u.name)}</span>` },
      { label: 'Team', render: u => esc(u.team || '—') },
      { label: 'Trạng thái', render: u => `<span class="badge ${ST[u.status][1]}">${ST[u.status][0]}</span>${u.source === 'month' ? ' <span class="badge" title="Chưa đăng ký theo tuần — đang dùng lịch rảnh đăng ký theo tháng">theo tháng</span>' : ''}` },
      { label: 'Số ca rảnh', render: u => `${Object.keys(u.slots).length || '—'}${Object.values(u.slots).some(x => x.note) ? ' <span class="badge amber" title="Có ghi chú vào muộn / ra sớm">📝 có ghi chú</span>' : ''}` },
      { label: 'Cập nhật', render: u => u.updated_at ? `<span class="small muted">${fmtDate(u.updated_at.slice(0, 10))} ${u.updated_at.slice(11, 16)}</span>` : '—' },
      { label: '', cls: 'right', render: u => `<div class="actions">${Object.keys(u.slots).length ? `<button class="btn btn-sm" data-view="${u.id}">Xem</button>` : ''}<button class="btn btn-sm" data-edit="${u.id}" title="CTV báo đổi lịch rảnh: lead sửa / đăng ký hộ trước khi chia ca">${Object.keys(u.slots).length ? 'Sửa' : 'Đăng ký hộ'}</button>${u.status === 'submitted' && ym.length === 7 ? `<button class="btn btn-sm" data-unlock="${u.id}">Mở khoá</button>` : ''}</div>` },
    ], { pageSize: 50 });
    $('#tbl').addEventListener('click', async e => {
      const vb = e.target.closest('[data-view]'), ub = e.target.closest('[data-unlock]'), eb = e.target.closest('[data-edit]');
      if (eb) editDialog(d.users.find(x => x.id === +eb.dataset.edit));
      if (vb) {
        const u = d.users.find(x => x.id === +vb.dataset.view);
        modal({ title: `Lịch rảnh · ${esc(u.username)}`, wide: true, body: `<div class="table-wrap"><table class="table"><thead><tr><th></th>${[1, 2, 3, 4, 5, 6, 7].map(k => `<th>${k === 7 ? 'CN' : 'T' + (k + 1)}</th>`).join('')}</tr></thead>
          <tbody>${shifts.map(s => `<tr><td><b>${esc(regName(s))}</b></td>${[1, 2, 3, 4, 5, 6, 7].map(k => { const x = u.slots[`${k}-${s.code}`]; return `<td>${x ? `<span class="badge accent">${x.start}–${x.end}</span>${x.note ? `<div class="small" style="margin-top:4px;max-width:150px">📝 ${esc(x.note)}</div>` : ''}` : '<span class="muted">—</span>'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` });
      }
      if (ub) {
        if (!(await confirmDialog('Mở khoá lịch rảnh?', 'CTV sẽ có thể sửa và chốt lại lịch rảnh tháng này.', 'Mở khoá'))) return;
        run(ub, async () => { await api('/admin/availability/unlock', { method: 'POST', body: { user_id: +ub.dataset.unlock, ym } }); toast('Đã mở khoá'); load(); });
      }
    });
    $('#exp').onclick = () => downloadCSV(`lich-ranh-${ym}.csv`, ['Username', 'Họ tên', 'Trạng thái', ...shifts.flatMap(s => [1, 2, 3, 4, 5, 6, 7].map(k => `${k === 7 ? 'CN' : 'T' + (k + 1)} ${regName(s)}`))],
      d.users.map(u => [u.username, u.name, ST[u.status][0], ...shifts.flatMap(s => [1, 2, 3, 4, 5, 6, 7].map(k => { const x = u.slots[`${k}-${s.code}`]; return x ? `${x.start}-${x.end}${x.note ? ` (${x.note})` : ''}` : ''; }))]));
  };
  $('#wk').onclick = e => { const b = e.target.closest('[data-w]'); if (b) { ym = b.dataset.w; load(); } };
  $('#mode').onclick = async e => {
    const b = e.target.closest('[data-m]'); if (!b || b.dataset.m === mode) return;
    const m = b.dataset.m;
    if (!(await confirmDialog(`Chuyển sang đăng ký theo ${m === 'month' ? 'tháng' : 'tuần'}?`, m === 'month'
      ? 'CTV sẽ đăng ký 1 lần cho cả tháng (những ca rảnh hằng tuần). Đăng ký tháng sau tự chốt 19:00 ngày 29 tháng này (bạn vẫn đóng sớm / mở lại được). Hệ thống vẫn tự xếp ca mỗi tuần dựa trên lịch tháng.'
      : 'CTV sẽ đăng ký từng tuần, tự chốt 19:00 Chủ nhật. CTV nào chưa đăng ký tuần thì hệ thống tạm dùng lịch rảnh tháng của bạn ấy.', 'Chuyển'))) return;
    run(b, async () => {
      await api('/admin/reg-mode', { method: 'PUT', body: { mode: m } });
      App.meta.reg_mode = m; toast(`Đã chuyển sang đăng ký theo ${m === 'month' ? 'tháng' : 'tuần'}`); aAvailability(v);
    });
  };
  $('#to-board').onclick = () => { boardStart = ym.length === 7 ? (ym === opts[1] ? thisMon : mondayOf(addDays(parseDate(ym + '-01'), 3))) : parseDate(ym); location.hash = '#schedule'; };
  load();
}

/* =========================================================
   4. Chấm công — bản raw theo lịch xếp, admin sửa rồi duyệt
   ========================================================= */
let tsDay = null;
async function aTimesheet(v) {
  let day = tsDay || todayStr(), data = null, list = [], users = [], dirty = false;
  tsDay = null;
  v.innerHTML = pageHead('Chấm công', 'Mỗi ngày hệ thống tạo bản raw từ lịch đã xếp. Kiểm tra, sửa PIC / vị trí / giờ thực tế rồi bấm Duyệt — lương tính theo bản đã duyệt.',
    `<button class="btn" id="exp">${icon('download')} Xuất Excel tháng</button>`) + `
    <div class="filters ts-head">
      <button class="btn btn-icon" id="prev" aria-label="Ngày trước">${icon('chevL')}</button>
      <input type="date" class="input" id="day">
      <button class="btn btn-icon" id="next" aria-label="Ngày sau">${icon('chevR')}</button>
      <button class="btn" id="today">Hôm nay</button>
      <span id="st" style="margin-left:8px"></span><span style="flex:1"></span><span id="acts" class="actions"></span>
    </div>
    <div class="ts-pending" id="pend"></div>
    <div class="card" id="body">${loading()}</div>`;

  const shiftLabel = code => esc(((App.meta.shifts.find(s => s.code === code) || {}).name || code).replace(/^ca\s+/i, ''));
  const userName = id => (users.find(u => u.id === id) || {}).username || '';
  const isChanged = (r, k) => r.orig && r.orig[k] !== r[k];

  const paint = () => {
    const locked = data.approved, future = day > todayStr();
    $('#day').value = day;
    $('#st').innerHTML = !data.rows.length ? '<span class="badge">Không có ca</span>'
      : locked ? `<span class="badge green">Đã duyệt</span> <span class="small muted">${esc(data.approved_by || '')} · ${hm(data.approved_at)} ${fmtDate((data.approved_at || '').slice(0, 10))}</span>`
      : future ? '<span class="badge">Chưa đến ngày</span>' : '<span class="badge amber">Chờ duyệt</span>';
    $('#acts').innerHTML = locked ? `<button class="btn" id="unap">Bỏ duyệt để sửa</button>`
      : `<button class="btn" id="add">${icon('plus')} Thêm dòng</button><button class="btn" id="save" ${dirty ? '' : 'disabled'}>Lưu</button>
         <button class="btn btn-primary" id="approve" ${future || !list.some(r => !r.delete) ? 'disabled' : ''}>Duyệt chấm công</button>`;
    const pend = data.pending_days.filter(d => d !== day || !locked);
    $('#pend').innerHTML = pend.length ? `<span class="muted">Ngày chưa duyệt:</span>${pend.slice(-14).map(d => `<button data-go="${d}" class="${d === day ? 'active' : ''}">${dowOf(d)} ${fmtDM(d)}</button>`).join('')}${pend.length > 14 ? `<span class="muted">+${pend.length - 14} ngày cũ hơn</span>` : ''}`
      : '<span class="muted">✓ Tất cả các ngày đã duyệt chấm công</span>';

    if (!list.length) { $('#body').innerHTML = emptyState('Không có ca nào trong ngày này' + (locked ? '' : ' — bấm “Thêm dòng” nếu có người trực')); return; }
    const userOpts = sel => users.filter(u => u.active || u.id === sel).map(u => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.username)} · ${esc(u.name)}</option>`).join('');
    const posOpts = sel => App.meta.positions.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    const total = list.filter(r => !r.delete).reduce((a, r) => a + Math.max(0, hoursOf(r)), 0);
    $('#body').innerHTML = `<div class="table-wrap"><table class="table ts-table"><thead><tr>
        <th>Ca</th><th>PIC</th><th>Vị trí</th><th>Vào</th><th>Ra</th><th class="right">Giờ</th><th>Ghi chú</th><th></th></tr></thead><tbody>
      ${list.map((r, i) => locked ? `<tr>
          <td><b>${shiftLabel(r.shift_code)}</b></td>
          <td>${esc(userName(r.user_id))}${isChanged(r, 'user_id') ? `<div class="ts-orig">Lịch: ${esc(userName(r.orig.user_id))}</div>` : ''}</td>
          <td>${esc(posName(r.position_id))}</td>
          <td class="mono">${r.start}</td><td class="mono">${r.end}</td>
          <td class="right mono">${hoursOf(r)}</td>
          <td class="small">${planDiff(r.src) ? `<div>${planDiff(r.src)}</div>` : ''}<span class="muted">${esc(r.note || '')}</span></td><td></td></tr>`
        : `<tr class="${r.delete ? 'removed' : ''}" data-i="${i}">
          <td>${r.id ? `<b>${shiftLabel(r.shift_code)}</b>` : `<select class="input" data-k="shift_code">${App.meta.shifts.map(s => `<option value="${s.code}" ${s.code === r.shift_code ? 'selected' : ''}>${shiftLabel(s.code)}</option>`).join('')}</select>`}</td>
          <td><select class="input ${isChanged(r, 'user_id') ? 'changed' : ''}" data-k="user_id"><option value="">— Chọn PIC —</option>${userOpts(r.user_id)}</select>
            ${isChanged(r, 'user_id') ? `<div class="ts-orig">Lịch: ${esc(userName(r.orig.user_id))}</div>` : ''}</td>
          <td><select class="input ${isChanged(r, 'position_id') ? 'changed' : ''}" data-k="position_id">${posOpts(r.position_id)}</select></td>
          <td><input type="time" class="input ${isChanged(r, 'start') ? 'changed' : ''}" data-k="start" value="${r.start}">${isChanged(r, 'start') ? `<div class="ts-orig">Lịch: ${r.orig.start}</div>` : ''}</td>
          <td><input type="time" class="input ${isChanged(r, 'end') ? 'changed' : ''}" data-k="end" value="${r.end}">${isChanged(r, 'end') ? `<div class="ts-orig">Lịch: ${r.orig.end}</div>` : ''}</td>
          <td class="right mono" data-h>${hoursOf(r)}</td>
          <td><input class="input" data-k="note" value="${esc(r.note || '')}" placeholder="VD: vào muộn 30p"></td>
          <td class="right"><button class="btn btn-sm ${r.delete ? '' : 'btn-danger'}" data-del="${i}">${r.delete ? 'Hoàn tác' : 'Xoá'}</button></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="5" class="right muted">Tổng giờ trong ngày</td><td class="right mono"><b id="tot">${total}</b></td><td colspan="2"></td></tr></tfoot></table></div>
      ${locked ? '' : '<p class="small muted card-pad">Ô viền vàng: khác với lịch xếp ban đầu. Xoá dòng nếu CTV nghỉ ca đó. Sau khi duyệt, CTV xem được ở mục Chấm công và ca được tính lương.</p>'}`;
  };

  const load = async () => {
    if (!users.length) users = (await api('/admin/users')).sort((a, b) => a.username.localeCompare(b.username));
    data = await api('/admin/timesheet', { query: { day } });
    list = data.rows.map(s => {
      let plan = null; try { plan = s.plan ? JSON.parse(s.plan) : null; } catch { }
      const base = plan && !plan.added ? plan : s;
      return { id: s.id, user_id: s.user_id, position_id: s.position_id, shift_code: s.shift_code, start: s.start, end: s.end, note: s.note || '',
        src: s, orig: { user_id: base.user_id, position_id: base.position_id, start: base.start, end: base.end } };
    });
    dirty = false;
    App.setCount('timesheet', data.pending_days.length);
    paint();
  };
  const go = async d => {
    if (dirty && !(await confirmDialog('Bỏ thay đổi chưa lưu?', 'Các chỉnh sửa của ngày này sẽ mất.', 'Bỏ thay đổi', true))) { $('#day').value = day; return; }
    day = d; $('#body').innerHTML = loading(); load();
  };
  const save = (btn, approve) => run(btn, async () => {
    const bad = list.find(r => !r.delete && !r.user_id);
    if (bad) throw new Error('Mỗi dòng cần chọn PIC');
    const r = await api('/admin/timesheet', { method: 'PUT', body: { day, approve,
      rows: list.map(x => ({ id: x.id, delete: x.delete, user_id: x.user_id, position_id: x.position_id, shift_code: x.shift_code, start: x.start, end: x.end, note: x.note })) } });
    toast(approve ? `Đã duyệt chấm công ${fmtDate(day)}` : `Đã lưu${r.changed ? ` ${r.changed} thay đổi` : ''}`);
    dirty = false;
    if (approve) { const nxt = data.pending_days.find(d => d !== day); if (nxt) { day = nxt; } }
    load();
  });

  $('#prev').onclick = () => go(ymd(addDays(parseDate(day), -1)));
  $('#next').onclick = () => go(ymd(addDays(parseDate(day), 1)));
  $('#today').onclick = () => go(todayStr());
  $('#day').onchange = e => e.target.value && go(e.target.value);
  $('#pend').onclick = e => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); };
  $('#acts').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'add') {
      const sh = App.meta.shifts[0];
      list.push({ id: null, user_id: null, position_id: App.meta.positions[0]?.id, shift_code: sh.code, start: sh.start, end: sh.end, note: '', orig: null });
      dirty = true; paint();
    }
    if (b.id === 'save') save(b, false);
    if (b.id === 'approve') {
      const n = list.filter(r => !r.delete).length;
      if (await confirmDialog(`Duyệt chấm công ${dowOf(day)} ${fmtDate(day)}?`, `${n} ca sẽ được tính lương và CTV xem được kết quả.`, 'Duyệt')) save(b, true);
    }
    if (b.id === 'unap') run(b, async () => { await api('/admin/timesheet/unapprove', { method: 'POST', body: { day } }); toast('Đã bỏ duyệt, có thể sửa lại'); load(); });
  };
  $('#body').addEventListener('change', e => {
    const k = e.target.dataset.k; const tr = e.target.closest('[data-i]'); if (!k || !tr) return;
    const r = list[+tr.dataset.i];
    let val = e.target.value;
    if (k === 'user_id' || k === 'position_id') val = val ? +val : null;
    r[k] = val;
    dirty = true;
    if (k === 'shift_code') { const sh = App.meta.shifts.find(s => s.code === val); r.start = sh.start; r.end = sh.end; paint(); return; }
    // cập nhật tại chỗ (không vẽ lại cả bảng để không mất cú bấm nút ngay sau khi rời ô)
    if (k !== 'note') e.target.classList.toggle('changed', isChanged(r, k));
    $('[data-h]', tr).textContent = hoursOf(r);
    $('#tot').textContent = list.filter(x => !x.delete).reduce((a, x) => a + Math.max(0, hoursOf(x)), 0);
    if ($('#save')) $('#save').disabled = false;
  });
  $('#body').addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    const i = +b.dataset.del;
    if (!list[i].id) list.splice(i, 1); else list[i].delete = !list[i].delete;
    dirty = true; paint();
  });
  $('#exp').onclick = async () => {
    const { start, end } = monthBounds(day.slice(0, 7));
    const all = await api('/admin/schedules', { query: { start, end } });
    downloadCSV(`cham-cong-${day.slice(0, 7)}.csv`, ['Ngày', 'Ca', 'PIC', 'Họ tên', 'Vị trí', 'Vào', 'Ra', 'Số giờ', 'Trạng thái', 'Ghi chú'],
      all.map(s => [fmtDate(s.date), s.shift_name, s.username, s.name, s.position, s.start, s.end, hoursOf(s), s.approved_at ? 'Đã duyệt' : 'Chờ duyệt', s.note]));
  };
  App.onLeave(() => { if (dirty) toast('Thay đổi chấm công chưa được lưu', 'info'); });
  load();
}

/* =========================================================
   5. Duyệt đổi ca
   ========================================================= */
async function aSwaps(v) {
  let rows = [], status = 'pending';
  const ST = { pending: ['Chờ duyệt', 'amber'], approved: ['Đã duyệt', 'green'], rejected: ['Từ chối', 'red'] };
  v.innerHTML = pageHead('Duyệt đổi ca', 'Khi duyệt, ca tự chuyển sang người làm thay: PIC trong Chấm công, lương và lịch của 2 bạn đều cập nhật; nếu tuần đã đẩy lên sheet Lịch trực thì sheet cũng được ghi lại.') + `<div class="filters"><div class="seg" id="seg"></div></div><div class="card" id="body">${loading()}</div>`;
  const paint = () => {
    const c = { all: rows.length, pending: 0, approved: 0, rejected: 0 }; rows.forEach(r => c[r.status]++);
    App.setCount('swaps', c.pending);
    $('#seg').innerHTML = [['pending', 'Chờ duyệt'], ['approved', 'Đã duyệt'], ['rejected', 'Từ chối'], ['all', 'Tất cả']]
      .map(([k, l]) => `<button class="${status === k ? 'active' : ''}" data-s="${k}">${l} <span class="n">${c[k]}</span></button>`).join('');
    dataTable($('#body'), rows.filter(r => status === 'all' || r.status === status), [
      { label: 'Ca', render: r => `<b>${dowOf(r.date)} ${fmtDate(r.date)}</b><br><span class="small muted">${r.start}–${r.end} · ${esc(r.position || '')}</span>` },
      { label: 'Người xin đổi → làm thay', render: r => `${esc(r.from_username)} → <b>${esc(r.to_username)}</b>${r.swap_schedule_id ? `<br><span class="small muted">🔁 Đổi chéo: ${esc(r.from_username)} nhận ca ${r.swap_start || '?'}–${r.swap_end || '?'}${r.swap_position ? ' · ' + esc(r.swap_position) : ''} của ${esc(r.to_username)}</span>` : ''}` },
      { label: 'Lý do', render: r => `<span class="muted">${esc(r.reason || '—')}</span>` },
      { label: 'Gửi lúc', render: r => `<span class="small muted nowrap">${fmtDate(r.created_at.slice(0, 10))} ${r.created_at.slice(11, 16)}</span>` },
      { label: 'Trạng thái', render: r => `<span class="badge ${ST[r.status][1]}">${ST[r.status][0]}</span>${r.handled_by ? `<br><span class="small muted">${esc(r.handled_by)}</span>` : ''}` },
      { label: '', cls: 'right', render: r => r.status === 'pending' ? `<div class="actions"><button class="btn btn-sm btn-danger" data-act="reject" data-id="${r.id}">Từ chối</button><button class="btn btn-sm btn-primary" data-act="approve" data-id="${r.id}">Duyệt</button></div>` : '' },
    ], { empty: 'Không có phiếu nào' });
  };
  const load = async () => { rows = await api('/admin/swaps'); paint(); };
  $('#seg').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { status = b.dataset.s; paint(); } };
  $('#body').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    run(b, async () => {
      const r = await api(`/admin/swaps/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' });
      if (b.dataset.act !== 'approve') toast('Đã từ chối phiếu');
      else if (r.sheet_error) toast(`Đã duyệt — PIC & chấm công đã cập nhật, nhưng chưa ghi được sheet: ${r.sheet_error}`, 'error');
      else toast(r.sheet === 'updated' ? 'Đã duyệt — đã cập nhật PIC, chấm công và sheet Lịch trực' : 'Đã duyệt — đã cập nhật PIC và chấm công');
      load();
    });
  });
  load();
}

/* =========================================================
   6. Bảng lương
   ========================================================= */
/* Điều chỉnh lương: bảng công cả tháng của 1 nhân sự — chọn ngày nào làm ca nào, giờ vào / ra */
async function monthSheetDialog(ym, userId, after) {
  const s = await api('/admin/salary/user', { query: { ym, user_id: userId } }).catch(e => { toast(e.message, 'error'); return null; });
  if (!s) return;
  const shifts = App.meta.shifts, positions = App.meta.positions;
  const { start: mStart, end: mEnd } = monthBounds(ym);
  const days = []; for (let d = parseDate(mStart); ymd(d) <= mEnd; d = addDays(d, 1)) days.push(ymd(d));
  let list = [...s.rows, ...s.pending_rows].map(r => ({ id: r.id, date: r.date, shift_code: r.shift_code, start: r.start, end: r.end, position_id: r.position_id, note: r.note || '', approved: !!r.approved_at }));
  const rate = id => s.user.hourly_rate || (positions.find(p => p.id === id) || {}).hourly_rate || 0;  // mức lương riêng của nhân sự, không có thì theo vị trí
  const posShort = p => p.name.replace('Page Hotline Monitor', 'PHM').replace('Page Hotline', 'PH');
  const normT = v => { const m = String(v).trim().replace(/[h.]/, ':').match(/^(\d{1,2})(?::?(\d{2}))?$/); return m && +m[1] < 24 && +(m[2] || 0) < 60 ? `${m[1].padStart(2, '0')}:${m[2] || '00'}` : null; };

  /* chỉ 3 cột Sáng / Chiều / Tối; ca phụ (VD Tối gãy) hiện trong cột ca chính, giữ giờ riêng */
  const GROUP_NAMES = { sang: 'Sáng', chieu: 'Chiều', toi: 'Tối' };
  const cols = ['sang', 'chieu', 'toi'].map(g => ({ g, name: GROUP_NAMES[g],
    main: shifts.find(x => x.code === g) || shifts.find(x => shiftGroup(x.code) === g) })).filter(c => c.main);
  const colOf = code => { const g = shiftGroup(code); return cols.find(c => c.g === g) || cols[cols.length - 1]; };
  const cell = (d, col) => {
    const sh = col.main;
    const items = list.map((e, i) => ({ e, i })).filter(x => x.e.date === d && colOf(x.e.shift_code) === col);
    return items.map(({ e, i }) => `<div class="ms-entry ${e.approved ? '' : 'pending'}" data-i="${i}">
        <input class="input ms-t" data-k="start" value="${e.start}" maxlength="5" inputmode="numeric" placeholder="hh:mm"><span>–</span><input class="input ms-t" data-k="end" value="${e.end}" maxlength="5" inputmode="numeric" placeholder="hh:mm">
        <select class="input" data-k="position_id" title="Vị trí">${positions.map(p => `<option value="${p.id}" ${p.id === e.position_id ? 'selected' : ''}>${esc(posShort(p))}</option>`).join('')}</select>
        <button type="button" class="ms-x" data-rm="${i}" aria-label="Bỏ ca">×</button>
        ${e.note ? `<input class="input ms-note" data-k="note" value="${esc(e.note)}" title="Ghi chú">` : ''}</div>`).join('')
      + (items.length ? `<button type="button" class="ms-kem" data-add="${d}|${items.length ? items[items.length - 1].e.shift_code : sh.code}|kem" title="Thêm 1 ca trùng giờ (VD làm kèm CTV)">+ kèm</button>` : '')
      || `<button type="button" class="ms-add" data-add="${d}|${sh.code}">+</button>`;
  };
  const totals = () => {
    const ok = list.filter(e => e.date < todayStr() || e.approved);
    const h = ok.reduce((a, e) => a + Math.max(0, hoursOf(e)), 0);
    const money_ = ok.reduce((a, e) => a + Math.round(Math.max(0, hoursOf(e)) * rate(e.position_id)), 0);
    return { h: Math.round(h * 100) / 100, money: money_ };
  };
  const paintTotals = el => {
    const t = totals();
    const bonus = +$('#ms-b', el).value || 0, ded = +$('#ms-d', el).value || 0;
    $('#ms-sum', el).innerHTML = `<b>${t.h}</b> giờ · lương giờ <b>${money(t.money)}</b> − phạt QC ${money(s.qc_fine)} + thưởng ${money(bonus)} − khấu trừ ${money(ded)} = <b class="accent">${money(t.money - s.qc_fine + bonus - ded)}</b>`;
    days.forEach(d => { const c = $(`[data-dh="${d}"]`, el); if (c) c.textContent = list.filter(e => e.date === d).reduce((a, e) => a + Math.max(0, hoursOf(e)), 0) || ''; });
  };
  const table = () => `<table class="table ms"><thead><tr><th>Ngày</th>${cols.map(c => `<th>${c.name} <span class="muted small">${c.main.start}–${c.main.end}</span></th>`).join('')}<th class="right">Giờ</th></tr></thead><tbody>
    ${days.map(d => { const w = parseDate(d).getDay(); return `<tr class="${w === 0 || w === 6 ? 'we' : ''} ${d > todayStr() ? 'future' : ''}">
      <td class="nowrap"><b>${dowOf(d)}</b> ${fmtDM(d)}</td>${cols.map(c => `<td>${cell(d, c)}</td>`).join('')}<td class="right mono" data-dh="${d}"></td></tr>`; }).join('')}
    </tbody></table>`;

  modal({
    title: `Bảng công ${fmtYM(ym).toLowerCase()} · ${esc(s.user.username)} — ${esc(s.user.name)}`, wide: true,
    body: `<div class="ms-wrap">
      <p class="small muted" style="margin-bottom:10px">Bấm <b>+</b> để thêm ca, <b>×</b> để bỏ ca, gõ giờ vào / ra dạng 24h (VD <b>18:30</b>). Vị trí: PH = Page Hotline, PHM = Page Hotline Monitor. <b>+ kèm</b>: thêm 1 ca trùng giờ được chấm công (VD làm kèm CTV). Ca của ngày đã qua sẽ được lưu là <b>đã chấm công</b>; ngày chưa tới là lịch dự kiến. Viền vàng: ca chưa duyệt.</p>
      <div class="table-wrap" id="ms-tbl">${table()}</div>
      <div class="form-row" style="margin-top:14px">
        <div class="field"><label>Lương CTV gọi / thưởng (đ)</label><input type="number" class="input" id="ms-b" value="${s.bonus}" min="0" step="10000"></div>
        <div class="field"><label>Khấu trừ khác (đ)</label><input type="number" class="input" id="ms-d" value="${s.deduction}" min="0" step="10000"></div></div>
      <div class="field"><label>Ghi chú (CTV xem được)</label><input class="input" id="ms-n" value="${esc(s.note || '')}" placeholder="VD: Thưởng chuyên cần"></div>
      <div class="ms-sum" id="ms-sum"></div></div>`,
    footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="ms-ok">Lưu bảng công</button>`,
    onOpen(el, close) {
      el.querySelector('.modal').classList.add('modal-xl');
      const repaint = () => { $('#ms-tbl', el).innerHTML = table(); paintTotals(el); };
      paintTotals(el);
      $('#ms-tbl', el).addEventListener('click', e => {
        const add = e.target.closest('[data-add]'), rm = e.target.closest('[data-rm]');
        if (add) {
          const [d, code, kem] = add.dataset.add.split('|'); const sh = shifts.find(x => x.code === code);
          const prev = list.find(x => x.shift_code === code);
          const same = kem && list.find(x => x.date === d && x.shift_code === code);
          list.push({ id: null, date: d, shift_code: code, start: same ? same.start : sh.start, end: same ? same.end : sh.end,
            position_id: (prev || {}).position_id || positions[0].id, note: kem ? 'Kèm CTV' : '', approved: false });
          repaint();
        }
        if (rm) { list.splice(+rm.dataset.rm, 1); repaint(); }
      });
      $('#ms-tbl', el).addEventListener('change', e => {
        const k = e.target.dataset.k, box = e.target.closest('[data-i]'); if (!k || !box) return;
        let val = e.target.value;
        if (k === 'start' || k === 'end') { const t = normT(val); e.target.classList.toggle('bad', !t); if (!t) return; e.target.value = val = t; }
        list[+box.dataset.i][k] = k === 'position_id' ? +val : val;
        paintTotals(el);
      });
      ['#ms-b', '#ms-d'].forEach(id => $(id, el).addEventListener('input', () => paintTotals(el)));
      $('#ms-ok', el).onclick = ev => run(ev.currentTarget, async () => {
        if ($('.ms-t.bad', el)) throw new Error('Có ô giờ chưa đúng dạng hh:mm');
        const bad = list.find(x => !x.start || !x.end || t2m(x.end) <= t2m(x.start));
        if (bad) throw new Error(`Giờ vào / ra ngày ${fmtDM(bad.date)} không hợp lệ`);
        const r = await api('/admin/salary/month-sheet', { method: 'PUT', body: { ym, user_id: userId,
          rows: list.map(x => ({ id: x.id, date: x.date, shift_code: x.shift_code, start: x.start, end: x.end, position_id: x.position_id, note: x.note })),
          bonus: +$('#ms-b', el).value || 0, deduction: +$('#ms-d', el).value || 0, note: $('#ms-n', el).value } });
        close(); toast(`Đã lưu bảng công${r.changed ? ` (${r.changed} ca thay đổi)` : ''}`); after && after();
      });
    },
  });
}

/* Xếp lịch: 3 tab Xếp lịch | Lịch rảnh CTV | Lịch trực chuyên viên — mỗi tab là 1 route (#schedule / #availability / #duty)
   để quyền sub admin theo từng tab (Lịch trực chuyên viên: sub admin sửa được) và các link #availability cũ vẫn chạy */
function schedTabs(v, t) {
  const T = [['schedule', 'Xếp lịch', aSchedule], ['availability', 'Lịch rảnh CTV', aAvailability], ['duty', 'Lịch trực chuyên viên', aDuty]];
  v.innerHTML = `<div class="doc-tabs" role="tablist" style="margin-bottom:12px">${T.map(([id, l]) => `<button role="tab" class="${id === t ? 'active' : ''}" aria-selected="${id === t}" data-go="${id}">${l}</button>`).join('')}</div><div id="st-body"></div>`;
  tabGo(v);
  T.find(x => x[0] === t)[2]($('#st-body', v));
}

// tab = route: bấm nút → đổi #hash (giữ màu / bo khung của .doc-tabs > button như Tra cứu Admin ICL)
const tabGo = v => { $('.doc-tabs', v).onclick = e => { const b = e.target.closest('[data-go]'); if (b && !b.classList.contains('active')) location.hash = '#' + b.dataset.go; }; };

/* QC CTV: 2 tab QC CTV (nhận xét theo ca) | Lỗi QC — mỗi tab 1 route (#qcctv / #qc); số chưa đọc cộng chung trên menu */
const QCN = { pip: 0, qc: 0 };
function qcCount(k, n) {
  QCN[k] = n; App.setCount('qcctv', QCN.pip + QCN.qc);
  const b = $(`[data-qctab="${k}"]`); if (b) { b.hidden = !n; b.textContent = n; }
}
function qcTabs(v, t) {
  const T = [['qcctv', 'QC CTV', aPIP, 'pip'], ['qc', 'Lỗi QC', aQC, 'qc']];
  v.innerHTML = `<div class="doc-tabs" role="tablist" style="margin-bottom:12px">${T.map(([id, l, , k]) => `<button role="tab" class="${id === t ? 'active' : ''}" aria-selected="${id === t}" data-go="${id}">${l} <span class="count" data-qctab="${k}" ${QCN[k] ? '' : 'hidden'}>${QCN[k]}</span></button>`).join('')}</div><div id="qt-body"></div>`;
  tabGo(v);
  T.find(x => x[0] === t)[2]($('#qt-body', v));
}

/* Bảng lương: tab Lương CTV | Lương CV (chuyên viên) */
function aSalary(v) {
  let t = store.get('salary_tab') === 'cv' ? 'cv' : 'ctv';
  v.innerHTML = `<div class="doc-tabs" id="sal-tabs" role="tablist" style="margin-bottom:12px"><button role="tab" data-t="ctv">Lương CTV</button><button role="tab" data-t="cv">Lương CV</button></div><div id="sal-body"></div>`;
  const show = () => {
    $$('#sal-tabs button', v).forEach(b => { const on = b.dataset.t === t; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    const box = $('#sal-body', v); box.innerHTML = '';
    (t === 'cv' ? aDutyPay : aSalaryCTV)(box);
  };
  $('#sal-tabs', v).onclick = e => { const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === t) return; t = b.dataset.t; store.set('salary_tab', t); show(); };
  show();
}
async function aSalaryCTV(v) {
  const now = new Date();
  let ym = ymOf(now), data = null, view = 'month', personId = null, users = [];
  v.innerHTML = pageHead('Bảng lương', 'Lương tính theo bảng chấm công đã duyệt (theo PIC): giờ × đơn giá − phạt lỗi QC + lương CTV gọi.') + `
    <div class="steps">
      <a href="#timesheet"><b>1</b> Duyệt chấm công từng ngày</a><span>→</span>
      <span><b>2</b> Kiểm tra bảng lương theo tháng / ngày / nhân sự, điều chỉnh nếu cần</span><span>→</span>
      <span><b>3</b> Bấm <b>Duyệt &amp; công bố</b> để CTV xem được lương</span>
    </div>
    <div class="filters"><select class="input" id="ym">${monthOptions(ym, -12, 2)}</select>
      <div class="seg" id="view"><button data-v="month" class="active">Tổng hợp tháng</button><button data-v="day">Theo ngày</button><button data-v="person">Theo nhân sự</button><button data-v="est">EST lương</button></div>
      <select class="input" id="person" hidden></select>
      <span style="flex:1"></span><span id="pub"></span>
      <button class="btn" id="exp">${icon('download')} Xuất Excel</button></div>
    <div id="body">${loading()}</div>`;

  const notice = pend => pend.length ? `<div class="notice">Còn ${pend.length} ngày chưa duyệt chấm công trong tháng — các ca này chưa được tính lương:
      ${pend.map(d => `<a href="#timesheet" data-day="${d}">${fmtDM(d)}</a>`).join(', ')}</div>` : '';
  const wireNotice = () => $$('#body [data-day]').forEach(a => a.addEventListener('click', () => { tsDay = a.dataset.day; }));
  /* ---- tổng hợp tháng ---- */
  const viewMonth = () => {
    const total = data.rows.reduce((a, r) => a + r.total, 0), hours = data.rows.reduce((a, r) => a + r.hours, 0);
    $('#body').innerHTML = `${notice(data.pending_days)}<div class="stats">
        <div class="stat"><div class="label">Số nhân sự có công</div><div class="value">${data.rows.length}</div></div>
        <div class="stat"><div class="label">Tổng giờ</div><div class="value">${Math.round(hours * 10) / 10}</div></div>
        <div class="stat"><div class="label">Tổng chi</div><div class="value accent">${money(total)}</div></div></div>
      <div class="card" id="tbl"></div>`;
    wireNotice();
    dataTable($('#tbl'), data.rows, [
      { label: 'Nhân sự', render: r => `<a href="javascript:void 0" data-person="${r.id}"><b>${esc(r.username)}</b></a><br><span class="small muted">${esc(r.name)}</span>` },
      { label: 'Ca / Giờ', cls: 'mono', render: r => `${r.shifts} / ${r.hours}` },
      { label: 'Lương giờ', cls: 'right mono', render: r => money(r.base) },
      { label: 'Phạt QC', cls: 'right mono', render: r => r.qc_fine ? `<span class="minus">−${money(r.qc_fine)}</span><br><span class="small muted">${r.qc_count} lỗi</span>` : '—' },
      { label: 'Lương CTV gọi', cls: 'right mono', render: r => r.bonus ? `<span class="plus">+${money(r.bonus)}</span>` : '—' },
      { label: 'Khấu trừ', cls: 'right mono', render: r => r.deduction ? `<span class="minus">−${money(r.deduction)}</span>` : '—' },
      { label: 'Thực nhận', cls: 'right mono', render: r => `<b>${money(r.total)}</b>` },
      { label: '', cls: 'right', render: r => `<div class="actions"><button class="btn btn-sm" data-adj="${r.id}">Điều chỉnh công</button><button class="btn btn-sm" data-person="${r.id}">Chi tiết</button></div>` },
    ], { pageSize: 50, empty: 'Chưa có ca nào được duyệt chấm công trong tháng này' });
    $('#tbl').onclick = e => {
      const p = e.target.closest('[data-person]'), b = e.target.closest('[data-adj]');
      if (p) { personId = +p.dataset.person; setView('person'); }
      if (b) monthSheetDialog(ym, +b.dataset.adj, load);
    };
  };

  /* ---- theo ngày ---- */
  let daily = [];
  const viewDay = async () => {
    daily = await api('/admin/salary/daily', { query: { ym } });
    const ok = daily.filter(d => !d.pending);
    $('#body').innerHTML = `${notice(data.pending_days)}<div class="stats">
        <div class="stat"><div class="label">Ngày đã duyệt</div><div class="value">${ok.length}<span class="muted" style="font-size:16px"> / ${daily.length}</span></div></div>
        <div class="stat"><div class="label">Tổng giờ đã duyệt</div><div class="value">${Math.round(daily.reduce((a, d) => a + d.hours, 0) * 10) / 10}</div></div>
        <div class="stat"><div class="label">Lương giờ đã duyệt</div><div class="value accent">${money(daily.reduce((a, d) => a + d.amount, 0))}</div></div></div>
      <div class="card" id="tbl"></div>`;
    wireNotice();
    dataTable($('#tbl'), daily, [
      { label: 'Ngày', render: d => `<span class="nowrap"><b>${dowOf(d.date)}</b> ${fmtDate(d.date)}</span>` },
      { label: 'Số ca', cls: 'mono', render: d => d.shifts },
      { label: 'Số người', cls: 'mono', render: d => d.people },
      { label: 'Giờ', cls: 'right mono', render: d => d.hours },
      { label: 'Lương giờ', cls: 'right mono', render: d => money(d.amount) },
      { label: 'Trạng thái', render: d => d.date > todayStr() ? '<span class="badge">Chưa đến ngày</span>' : d.pending ? `<span class="badge amber">Chờ duyệt ${d.pending} ca</span>` : '<span class="badge green">Đã duyệt</span>' },
      { label: '', cls: 'right', render: d => `<a class="btn btn-sm" href="#timesheet" data-day="${d.date}">Xem chấm công</a>` },
    ], { pageSize: 31, empty: 'Không có ca nào trong tháng này' });
    wireNotice();
  };

  /* ---- EST lương: dự kiến theo mọi ca đã chia trong tháng ---- */
  let est = null;
  const viewEst = async () => {
    est = await api('/admin/salary/estimate', { query: { ym } });
    const R = est.rows, sum = k => R.reduce((a, r) => a + r[k], 0), hrs = k => Math.round(sum(k) * 10) / 10;
    const sub = (m, h) => `<div class="small muted" style="margin-top:2px">${h} giờ · ${money(m)}</div>`;
    $('#body').innerHTML = `<p class="small muted" style="margin:0 0 12px">Tính trên <b>tất cả ca đã chia</b> trong ${fmtYM(ym).toLowerCase()} (kể cả ca chưa duyệt chấm công và ca chưa tới ngày) × đơn giá giờ, rồi trừ phạt QC / khấu trừ và cộng thưởng đã ghi. Chỉ là số dự kiến — lương thật vẫn theo tab <b>Tổng hợp tháng</b> sau khi duyệt chấm công.</p>
      ${est.missing_days.length ? `<div class="notice">Đã chia ca ${est.days - est.missing_days.length} / ${est.days} ngày. Chưa có ca nào: ${est.missing_days.map(d => `<b>${dowOf(d)} ${fmtDM(d)}</b>`).join(', ')} — EST chưa tính các ngày này (chia ca xong sẽ tự cộng vào).</div>`
        : `<p class="small" style="margin:0 0 12px">✓ Đã chia ca đủ ${est.days} / ${est.days} ngày của tháng.</p>`}
      <div class="stats">
        <div class="stat"><div class="label">EST tổng chi</div><div class="value accent">${money(sum('total'))}</div><div class="small muted">${R.length} người · ${hrs('hours')} giờ</div></div>
        <div class="stat"><div class="label">Đã duyệt chấm công</div><div class="value">${money(sum('done'))}</div>${sub(sum('done'), hrs('done_h'))}</div>
        <div class="stat"><div class="label">Đã qua, chờ duyệt</div><div class="value">${money(sum('wait'))}</div>${sub(sum('wait'), hrs('wait_h'))}</div>
        <div class="stat"><div class="label">Chưa tới ngày</div><div class="value">${money(sum('next'))}</div>${sub(sum('next'), hrs('next_h'))}</div></div>
      <div class="card" id="tbl"></div>`;
    const part = (m, h) => m || h ? `<span class="nowrap">${money(m)}</span><br><span class="small muted">${h} giờ</span>` : '<span class="muted">—</span>';
    dataTable($('#tbl'), R, [
      { label: 'Nhân sự', render: r => `<a href="javascript:void 0" data-person="${r.id}"><b>${esc(r.username)}</b></a><br><span class="small muted">${esc(r.name)}</span>` },
      { label: 'Ca / Giờ', cls: 'mono', render: r => `<span class="nowrap">${r.shifts} / ${r.hours}</span>` },
      { label: 'Đã duyệt', cls: 'right mono', render: r => part(r.done, r.done_h) },
      { label: 'Chờ duyệt', cls: 'right mono', render: r => part(r.wait, r.wait_h) },
      { label: 'Chưa tới ngày', cls: 'right mono', render: r => part(r.next, r.next_h) },
      { label: 'Lương giờ dự kiến', cls: 'right mono', render: r => `<span class="nowrap">${money(r.amount)}</span>` },
      { label: 'Thưởng / phạt', cls: 'right mono', render: r => [r.bonus ? `<span class="plus">+${money(r.bonus)}</span>` : '',
          r.qc_fine ? `<span class="minus">−${money(r.qc_fine)}</span> <span class="small muted">QC</span>` : '',
          r.deduction ? `<span class="minus">−${money(r.deduction)}</span> <span class="small muted">KT</span>` : ''].filter(Boolean).join('<br>') || '—' },
      { label: 'EST thực nhận', cls: 'right mono', render: r => `<b class="nowrap">${money(r.total)}</b>` },
      { label: '', cls: 'right', render: r => `<div class="actions"><button class="btn btn-sm" data-adj="${r.id}">Xem / sửa công</button></div>` },
    ], { pageSize: 50, empty: 'Tháng này chưa chia ca nào' });
    $('#tbl').onclick = e => {
      const p = e.target.closest('[data-person]'), b = e.target.closest('[data-adj]');
      if (p) { personId = +p.dataset.person; setView('person'); }
      if (b) monthSheetDialog(ym, +b.dataset.adj, load);
    };
  };

  /* ---- theo nhân sự ---- */
  let person = null;
  const viewPerson = async () => {
    const withData = new Set(data.rows.map(r => r.id));
    const opts = [...users].sort((a, b) => (withData.has(b.id) - withData.has(a.id)) || a.username.localeCompare(b.username));
    if (!personId) personId = (data.rows[0] || opts[0] || {}).id;
    $('#person').innerHTML = opts.filter(u => u.active || withData.has(u.id)).map(u => `<option value="${u.id}" ${u.id === personId ? 'selected' : ''}>${esc(u.username)} · ${esc(u.name)}${withData.has(u.id) ? '' : ' (chưa có công)'}</option>`).join('');
    if (!personId) { $('#body').innerHTML = emptyState('Chưa có nhân sự'); return; }
    person = await api('/admin/salary/user', { query: { ym, user_id: personId } });
    const s = person;
    const all = [...s.rows.map(r => ({ ...r, ok: true })), ...s.pending_rows.map(r => ({ ...r, ok: false }))].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
    $('#body').innerHTML = `
      <div class="card card-pad salary-hero"><div><div class="muted">${esc(s.user.username)} · ${esc(s.user.name)} — thực nhận ${fmtYM(ym).toLowerCase()}</div><div class="amount">${money(s.total)}</div>
        <div class="muted">${s.shifts} ca · ${s.hours} giờ đã duyệt${s.pending_rows.length ? ` · <span class="accent">${s.pending_rows.length} ca chờ duyệt chưa tính</span>` : ''}</div></div>
        <div><button class="btn btn-primary" id="p-adj">Điều chỉnh bảng công</button></div></div>
      <div class="card card-pad" style="margin-top:16px"><table class="lines">
        <tr><td>Lương theo giờ (${s.hours} giờ)</td><td>${money(s.base)}</td></tr>
        <tr><td>Lương CTV gọi / thưởng</td><td class="plus">+ ${money(s.bonus)}</td></tr>
        <tr><td>Phạt lỗi QC (${s.qc_count} lỗi)</td><td class="minus">− ${money(s.qc_fine)}</td></tr>
        <tr><td>Khấu trừ khác</td><td class="minus">− ${money(s.deduction)}</td></tr>
        <tr class="total"><td>Thực nhận</td><td>${money(s.total)}</td></tr></table>
        ${s.note ? `<p class="muted small" style="margin-top:8px">Ghi chú: ${esc(s.note)}</p>` : ''}</div>
      <div class="card"><div class="card-head"><h2>Chi tiết theo ngày</h2></div><div id="days"></div></div>
      ${s.qc.length ? `<div class="card"><div class="card-head"><h2>Lỗi QC trong kỳ</h2><span class="badge red">− ${money(s.qc_fine)}</span></div><div id="qc"></div></div>` : ''}`;
    dataTable($('#days'), all, [
      { label: 'Ngày', render: r => `<span class="nowrap"><b>${dowOf(r.date)}</b> ${fmtDate(r.date)}</span>` },
      { label: 'Ca', render: r => `${esc((r.shift_name || '').replace(/^ca\s+/i, ''))} <span class="muted small">${r.start}–${r.end}</span>` },
      { label: 'Vị trí', render: r => esc(r.position || '') },
      { label: 'Giờ', cls: 'right mono', render: r => hoursOf(r) },
      { label: 'Thành tiền', cls: 'right mono', render: r => r.ok ? money(Math.round(hoursOf(r) * (r.hourly_rate || 0))) : '<span class="muted">—</span>' },
      { label: 'Trạng thái', render: r => r.ok ? '<span class="badge green">Đã duyệt</span>' : `<a href="#timesheet" data-day="${r.date}" class="badge amber">Chờ duyệt</a>` },
      { label: 'Điều chỉnh / ghi chú', render: r => `${planDiff(r) ? `<div class="small">${planDiff(r)}</div>` : ''}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}` },
    ], { pageSize: 62, empty: 'Không có ca nào trong tháng này' });
    if (s.qc.length) dataTable($('#qc'), s.qc, [
      { label: 'Ngày', render: r => `<span class="nowrap">${fmtDate(r.date)}</span>` },
      { label: 'Lỗi', render: r => `<div style="white-space:pre-wrap;max-width:520px">${esc(r.error || '—')}</div>` },
      { label: 'Hình thức', render: r => esc(r.penalty || '') },
      { label: 'Tiền phạt', cls: 'right mono', render: r => r.amount ? `<span class="minus">−${money(r.amount)}</span>` : '<span class="muted">Nhắc nhở</span>' },
    ], { pageSize: 20 });
    wireNotice();
    $('#p-adj').onclick = () => monthSheetDialog(ym, personId, () => { load(); });
  };

  const setView = nv => {
    view = nv;
    $$('#view button').forEach(b => b.classList.toggle('active', b.dataset.v === view));
    $('#person').hidden = view !== 'person';
    $('#body').innerHTML = loading();
    (view === 'month' ? viewMonth : view === 'day' ? viewDay : view === 'est' ? viewEst : viewPerson)();
  };
  const load = async () => {
    [data, users] = await Promise.all([api('/admin/salary', { query: { ym } }), users.length ? users : api('/admin/users')]);
    $('#pub').innerHTML = `<span class="badge ${data.published ? 'green' : ''}" style="margin-right:8px">${data.published ? 'Đã duyệt & công bố cho CTV' : 'Chưa công bố'}</span>
      <button class="btn ${data.published ? '' : 'btn-primary'}" id="pb">${data.published ? 'Thu hồi' : 'Duyệt & công bố'}</button>`;
    $('#pb').onclick = async e => {
      if (!data.published) {
        const warn = data.pending_days.length ? ` Lưu ý: còn ${data.pending_days.length} ngày chưa duyệt chấm công.` : '';
        if (!(await confirmDialog('Duyệt & công bố bảng lương?', `CTV sẽ xem được lương ${fmtYM(ym).toLowerCase()} và nhận thông báo.${warn}`, 'Công bố'))) return;
      }
      run(e.currentTarget, async () => { await api('/admin/salary/publish', { method: 'POST', body: { ym, published: !data.published } }); toast('Đã cập nhật'); load(); });
    };
    setView(view);
  };
  $('#ym').onchange = e => { ym = e.target.value; load(); };
  $('#view').onclick = e => { const b = e.target.closest('[data-v]'); if (b) setView(b.dataset.v); };
  $('#person').onchange = e => { personId = +e.target.value; viewPerson(); };
  $('#exp').onclick = () => {
    /* Tổng hợp tháng / EST: xuất đủ cột như bảng trên portal, kèm thưởng / phạt (thù lao = thực nhận) */
    const info = id => users.find(x => x.id === id) || {};
    const who = r => { const x = info(r.id); return [x.code || '', r.username || x.username || '', r.name, x.cccd ? `="${x.cccd}"` : '']; };
    const pay = (file, list) => downloadCSV(file,
      ['Mã CTV', 'Username', 'Họ tên', 'CCCD', 'Số ca', 'Tổng giờ', 'Lương giờ', 'Lương CTV gọi / thưởng', 'Phạt QC', 'Số lỗi QC', 'Khấu trừ', 'Thù lao'],
      list.map(r => [...who(r), r.shifts, r.hours, r.base, r.bonus || 0, r.qc_fine || 0, r.qc_count || 0, r.deduction || 0, r.total]));
    if (view === 'est' && est) return downloadCSV(`est-luong-${ym}.csv`,
      ['Mã CTV', 'Username', 'Họ tên', 'CCCD', 'Số ca', 'Tổng giờ', 'Đã duyệt (giờ)', 'Đã duyệt (tiền)', 'Chờ duyệt (giờ)', 'Chờ duyệt (tiền)',
       'Chưa tới ngày (giờ)', 'Chưa tới ngày (tiền)', 'Lương giờ dự kiến', 'Lương CTV gọi / thưởng', 'Phạt QC', 'Khấu trừ', 'EST thực nhận'],
      est.rows.map(r => [...who(r), r.shifts, r.hours, r.done_h, r.done, r.wait_h, r.wait, r.next_h, r.next, r.amount, r.bonus || 0, r.qc_fine || 0, r.deduction || 0, r.total]));
    if (view === 'day') return downloadCSV(`luong-theo-ngay-${ym}.csv`, ['Ngày', 'Thứ', 'Số ca', 'Số người', 'Giờ đã duyệt', 'Lương giờ', 'Ca chờ duyệt'],
      daily.map(d => [fmtDate(d.date), dowOf(d.date), d.shifts, d.people, d.hours, d.amount, d.pending]));
    if (view === 'person' && person) return downloadCSV(`luong-${person.user.username}-${ym}.csv`, ['Ngày', 'Ca', 'Giờ', 'Vị trí', 'Số giờ', 'Thành tiền', 'Trạng thái', 'Ghi chú'],
      [...person.rows.map(r => [fmtDate(r.date), r.shift_name, `${r.start}-${r.end}`, r.position, hoursOf(r), Math.round(hoursOf(r) * (r.hourly_rate || 0)), 'Đã duyệt', r.note]),
       ...person.pending_rows.map(r => [fmtDate(r.date), r.shift_name, `${r.start}-${r.end}`, r.position, hoursOf(r), 0, 'Chờ duyệt', r.note]),
       [], ['TỔNG HỢP'],
       [`Lương theo giờ (${person.hours} giờ)`, '', '', '', '', person.base],
       ['Lương CTV gọi / thưởng', '', '', '', '', person.bonus || 0],
       [`Phạt lỗi QC (${person.qc_count} lỗi)`, '', '', '', '', -(person.qc_fine || 0)],
       ['Khấu trừ khác', '', '', '', '', -(person.deduction || 0)],
       ['Thực nhận', '', '', '', '', person.total, '', person.note || ''],
       ...(person.qc.length ? [[], ['LỖI QC TRONG KỲ'], ['Ngày', 'Lỗi', 'Hình thức', '', '', 'Tiền phạt'],
         ...person.qc.map(q => [fmtDate(q.date), q.error || '', q.penalty || '', '', '', q.amount ? -q.amount : 'Nhắc nhở'])] : [])]);
    data && pay(`bang-luong-${ym}.csv`, data.rows);
  };
  load();
}

/* =========================================================
   Lỗi QC
   ========================================================= */
const QC_PRESETS = [
  { label: 'Nhắc nhở', amount: 0, category: 'Nhắc nhở' },
  { label: '1/2h làm', amount: 12500, category: 'Lỗi nhân sự' },
  { label: '1h làm', amount: 25000, category: 'Lỗi nhân sự' },
  { label: '50% buổi học', amount: '', category: 'GVVN' },
];
const QC_CATEGORIES = ['Lỗi nhân sự', 'GVVN', 'GVNN', 'Nhắc nhở'];

async function aQC(v) {
  const now = new Date();
  let ym = ymOf(now), rows = [], users = [];
  v.innerHTML = pageHead('Lỗi QC', 'Ghi lỗi và tiền phạt của CTV / nhân sự. Tiền phạt được trừ vào lương của tháng tính lương tương ứng.',
    `<button class="btn" id="exp">${icon('download')} Xuất Excel</button><button class="btn btn-primary" id="add">${icon('plus')} Ghi lỗi</button>`) + `
    <div class="filters"><select class="input" id="ym">${monthOptions(ym, -12, 1)}</select>
      <div class="search">${icon('search')}<input class="input" id="q" placeholder="Tìm CTV, lỗi, ticket"></div></div>
    <div class="stats" id="stats"></div><div class="card" id="body">${loading()}</div>`;
  const paint = () => {
    const q = $('#q').value.trim().toLowerCase();
    const list = rows.filter(r => !q || `${r.username} ${r.name} ${r.error} ${r.note} ${r.ticket}`.toLowerCase().includes(q));
    const total = rows.reduce((a, r) => a + r.amount, 0);
    $('#stats').innerHTML = `<div class="stat"><div class="label">Số lỗi</div><div class="value">${rows.length}</div></div>
      <div class="stat"><div class="label">CTV bị ghi lỗi</div><div class="value">${new Set(rows.map(r => r.user_id)).size}</div></div>
      <div class="stat"><div class="label">Tổng tiền phạt</div><div class="value accent">${money(total)}</div></div>`;
    dataTable($('#body'), list, [
      { label: 'Ngày / Ca', render: r => `<span class="nowrap">${fmtDate(r.date)}</span>${qcShiftsCell(r)}` },
      { label: 'CTV', render: r => `<b>${esc(r.username)}</b><br><span class="small muted">${esc(r.name)}</span>` },
      { label: 'Lỗi', render: r => `<div style="white-space:pre-wrap;max-width:460px">${esc(r.error || '—')}</div>${r.note ? `<div class="small muted" style="white-space:pre-wrap;margin-top:4px">${esc(r.note)}</div>` : ''}${qcImgs(r)}` },
      { label: 'Hình thức', render: r => `${esc(r.penalty || '')}${r.category ? `<br><span class="badge">${esc(r.category)}</span>` : ''}` },
      { label: 'Ticket', render: r => /^https?:/.test(r.ticket || '') ? `<a href="${esc(r.ticket)}" target="_blank" rel="noopener">Mở</a>` : esc(r.ticket || '—') },
      { label: 'Tiền phạt', cls: 'right mono', render: r => r.amount ? `<span class="minus">−${money(r.amount)}</span>` : '<span class="muted">0</span>' },
      { label: 'Phản hồi CTV', cls: 'nowrap', render: qcReplyCell },
      { label: '', cls: 'right', render: r => `<div class="actions"><button class="btn btn-sm btn-danger" data-del="${r.id}">Xoá</button><button class="btn btn-sm" data-edit="${r.id}">Sửa</button></div>` },
    ], { pageSize: 30, empty: 'Chưa có lỗi nào trong tháng này' });
  };
  const load = async () => {
    [rows, users] = await Promise.all([api('/admin/qc', { query: { ym } }), users.length ? users : api('/admin/users')]);
    paint();
  };
  const form = r => modal({
    title: r ? 'Sửa lỗi QC' : 'Ghi lỗi QC', wide: true,
    body: `<form id="qf">
      <div class="form-row"><div class="field"><label>Nhân sự</label><select class="input" name="user_id" required><option value="">— Chọn nhân sự —</option>
          ${users.slice().sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0)).map(u => `<option value="${u.id}" ${r && r.user_id === u.id ? 'selected' : ''}>${esc(u.username)} · ${esc(u.name)}${u.role === 'admin' ? ' (quản trị)' : ''}${u.active ? '' : ' (không hoạt động)'}</option>`).join('')}</select></div>
        <div class="form-row"><div class="field"><label>Ngày ghi lỗi</label><input class="input" type="date" name="date" value="${(r && r.date) || todayStr()}" required></div>
          <div class="field"><label>Tính vào lương tháng</label><input class="input" type="month" name="ym" value="${(r && r.ym) || ym}" required></div></div></div>
      <div class="field"><label>Ca CTV làm <span class="muted small">(chọn 1 hoặc nhiều ca bị lỗi; bỏ trống nếu không gắn ca)</span></label>
        <div id="qf-shifts"><div class="small muted">Chọn nhân sự để hiện danh sách ca.</div></div></div>
      <div class="field"><label>Lỗi</label><textarea class="input" name="error" rows="3" required placeholder="Mô tả lỗi… (dán ảnh chụp màn hình bằng Ctrl+V)">${esc((r && r.error) || '')}</textarea>
        <div id="qf-img"></div></div>
      <div class="field"><label>Ghi chú</label><textarea class="input" name="note" rows="2">${esc((r && r.note) || '')}</textarea></div>
      <div class="field"><label>Link ticket</label><input class="input" name="ticket" value="${esc((r && r.ticket) || '')}" placeholder="https://crm…"></div>
      <div class="field"><label>Hình thức phạt (chọn nhanh)</label><div class="seg" id="qf-presets">${QC_PRESETS.map((p, i) => `<button type="button" data-p="${i}">${p.label}</button>`).join('')}</div></div>
      <div class="form-row"><div class="field"><label>Mô tả hình thức</label><input class="input" name="penalty" value="${esc((r && r.penalty) || '')}" placeholder="VD: 1/2h làm"></div>
        <div class="form-row"><div class="field"><label>Số tiền phạt (đ)</label><input class="input" type="number" name="amount" min="0" step="500" value="${r ? r.amount : 0}"></div>
          <div class="field"><label>Phân loại</label><select class="input" name="category"><option value="">—</option>${QC_CATEGORIES.map(c => `<option ${r && r.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div></div>
      <button class="btn btn-primary btn-block">Lưu</button></form>`,
    onOpen(el, close) {
      const f = $('#qf', el);
      $('#qf-presets', el).onclick = e => {
        const b = e.target.closest('[data-p]'); if (!b) return;
        const p = QC_PRESETS[+b.dataset.p];
        f.penalty.value = p.label;
        if (p.amount !== '') f.amount.value = p.amount; else f.amount.focus();
        f.category.value = p.category;
        $$('#qf-presets button', el).forEach(x => x.classList.toggle('active', x === b));
      };
      searchSelect(f.user_id, { placeholder: 'Gõ tên / username để tìm, chưa có thì gõ để thêm…', allowNew: true });
      const pb = imagePaste($('#qf-img', el), f.error, r ? r.images || [] : []);
      /* chọn ca: tải ca của nhân sự quanh ngày ghi lỗi, giữ các ca đã tick khi đổi ngày */
      const box = $('#qf-shifts', el);
      let sel = new Set(r ? r.schedule_ids || [] : []), seq = 0, loadedKey = '';
      box.onchange = e => {
        const c = e.target.closest('input[name=sid]'); if (!c) return;
        c.checked ? sel.add(+c.value) : sel.delete(+c.value);
        if (c.checked && c.dataset.date) f.date.value = c.dataset.date;  // ngày ghi lỗi = ngày của ca vừa chọn
      };
      const loadShifts = async () => {
        const uid = +f.user_id.value, day = f.date.value;
        if (!uid || !day) { box.innerHTML = `<div class="small muted">${f.user_id.value === '__new__' ? 'Nhân sự mới chưa có ca nào.' : 'Chọn nhân sự để hiện danh sách ca.'}</div>`; loadedKey = ''; return; }
        const key = `${uid}|${day}`; if (key === loadedKey) return;
        const my = ++seq; box.innerHTML = loading(1);
        try {
          const list = await api('/admin/qc/shifts', { query: { user_id: uid, day } });
          if (my !== seq) return;
          loadedKey = key;
          const ids = new Set(list.map(x => x.id));
          sel = new Set([...sel].filter(x => ids.has(x)));
          box.innerHTML = list.length ? `<div class="pip-shift-list">${list.map(x => `<label><input type="checkbox" name="sid" value="${x.id}" data-date="${x.date}" ${sel.has(x.id) ? 'checked' : ''}>
              <span>${esc(x.label)}</span>${x.position ? `<span class="small muted">${esc(x.position)}</span>` : ''}</label>`).join('')}</div>`
            : '<div class="small muted">Không có ca nào trong 35 ngày trước ngày ghi lỗi.</div>';
        } catch (e) { if (my === seq) box.innerHTML = `<div class="small muted">${esc(e.message)}</div>`; }
      };
      f.user_id.addEventListener('change', () => { sel = new Set(); loadShifts(); });
      let dt; f.date.addEventListener('change', () => { clearTimeout(dt); dt = setTimeout(() => {
        // chỉ tải lại khi ngày mới nằm ngoài khoảng đang hiện
        const shown = $$('input[name=sid]', box).map(x => x.dataset.date);
        if (!shown.includes(f.date.value)) loadShifts();
      }, 250); });
      loadShifts();
      f.onsubmit = e => {
        e.preventDefault();
        run(e.submitter, async () => {
          if (!f.user_id.value) throw new Error('Vui lòng chọn nhân sự trong danh sách gợi ý (hoặc gõ tên rồi chọn “Thêm mới”)');
          const isNew = f.user_id.value === '__new__';
          await api('/admin/qc', { method: 'POST', body: { id: r && r.id, user_id: isNew ? null : +f.user_id.value, new_name: isNew ? f.user_id.dataset.newName : '', date: f.date.value, ym: f.ym.value,
            error: f.error.value, note: f.note.value, ticket: f.ticket.value, penalty: f.penalty.value, amount: +f.amount.value, category: f.category.value,
            schedule_ids: [...sel], images: pb.images(), keep_images: pb.keep() } });
          close(); toast(isNew ? 'Đã lưu lỗi QC và thêm nhân sự mới' : 'Đã lưu lỗi QC'); if (isNew) users = []; load();
        });
      };
    },
  });
  $('#ym').onchange = e => { ym = e.target.value; load(); };
  $('#q').oninput = paint;
  $('#add').onclick = () => form(null);
  $('#body').addEventListener('click', async e => {
    const th = e.target.closest('[data-thread]'); if (th) return qcThreadModal(+th.dataset.thread, () => { load(); refreshSwapCount(); });
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) form(rows.find(r => r.id === +ed.dataset.edit));
    if (del) {
      if (!(await confirmDialog('Xoá lỗi QC này?', 'Tiền phạt sẽ không còn bị trừ vào lương.', 'Xoá', true))) return;
      run(del, async () => { await api(`/admin/qc/${del.dataset.del}`, { method: 'DELETE' }); toast('Đã xoá'); load(); });
    }
  });
  $('#exp').onclick = () => downloadCSV(`loi-qc-${ym}.csv`, ['Tháng', 'Ngày ghi phạt', 'CTV', 'Ticket', 'Lỗi', 'Note', 'Phạt', 'Tính tiền', 'Phân loại', 'Số phản hồi'],
    rows.map(r => [r.ym, fmtDate(r.date), r.username, r.ticket, r.error, r.note, r.penalty, r.amount, r.category, r.replies || 0]));
  load();
}

/* =========================================================
   7. Nhân sự
   ========================================================= */
async function aUsers(v) {
  let rows = [], tab = 'active';   // active = đang làm việc · left = đã nghỉ việc (tài khoản đã khoá)
  v.innerHTML = pageHead('Nhân sự', 'Quản lý tài khoản CTV và quản trị viên.', `<button class="btn btn-primary" id="add">${icon('plus')} Thêm tài khoản</button>`) + `
    <div class="filters"><div class="seg" id="tab"></div><div class="search">${icon('search')}<input class="input" id="q" placeholder="Tìm theo tên, username, CCCD"></div>
      <select class="input" id="role"><option value="">Tất cả vai trò</option><option value="ctv">CTV</option><option value="subadmin">Sub admin</option><option value="admin">Quản trị</option></select></div>
    <div class="card" id="body">${loading()}</div>`;
  const paint = () => {
    const q = foldVi($('#q').value.trim()), role = $('#role').value;
    const n = { active: rows.filter(u => u.active).length, left: rows.filter(u => !u.active).length };
    $('#tab').innerHTML = [['active', 'Nhân sự'], ['left', 'Nhân sự đã nghỉ việc']].map(([k, l]) => `<button class="${tab === k ? 'active' : ''}" data-t="${k}">${l} <span class="n">${n[k]}</span></button>`).join('');
    dataTable($('#body'), rows.filter(u => (tab === 'left' ? !u.active : !!u.active) && (!role || u.role === role) && (!q || foldVi(`${u.username} ${u.name} ${u.phone} ${u.code} ${u.email} ${u.cccd || ''}`).includes(q))), [
      { label: 'Tài khoản', render: u => `<div style="display:flex;gap:10px;align-items:center"><div class="avatar">${initials(u.name)}</div><div><b>${esc(u.username)}</b>${u.role === 'admin' ? ' <span class="badge blue">Quản trị</span>' : u.role === 'subadmin' ? ' <span class="badge amber">Sub admin</span>' : ''}${u.active ? '' : ' <span class="badge red">Đã nghỉ</span>'}<br><span class="small muted">${esc(u.name)}</span></div></div>` },
      { label: 'Mã CTV · Team', cls: 'nowrap', render: u => `${esc(u.code || '—')}<br><span class="small muted">${esc(u.team || '')}</span>` },
      { label: 'CCCD', cls: 'mono nowrap', render: u => u.cccd ? esc(u.cccd) : '<span class="muted">—</span>' },
      { label: 'Email', render: u => `<span class="small">${esc(u.email || '—')}</span>` },
      ...(App.user.role === 'subadmin' ? [] : [{ label: 'Mức lương', cls: 'right nowrap', render: u => u.hourly_rate ? `<b>${money(u.hourly_rate)}</b><span class="small muted"> /giờ</span>` : `<span class="small muted" title="Chưa đặt mức lương riêng — tính theo đơn giá vị trí">Theo vị trí</span>` }]),
      { label: '', cls: 'right nowrap', render: u => `<div class="actions"><button class="btn btn-sm" data-edit="${u.id}">Sửa</button><button class="btn btn-sm" data-reset="${u.id}" title="Đặt lại mật khẩu">Đặt lại MK</button>${u.active && u.role === 'ctv' ? `<button class="btn btn-sm" data-viewas="${u.id}" title="Mở trang CTV dưới tên người này (chỉ xem)">Xem như CTV</button>` : ''}</div>` },
    ], { pageSize: 30, empty: tab === 'left' ? 'Chưa có nhân sự nào nghỉ việc' : 'Không có nhân sự nào' });
  };
  const load = async () => { rows = await api('/admin/users'); paint(); };
  const form = u => modal({
    title: u ? `Sửa · ${esc(u.username)}` : 'Thêm tài khoản',
    body: `<form id="uf">
      <div class="form-row"><div class="field"><label>Tên đăng nhập</label><input class="input" name="username" value="${esc(u?.username || '')}" required autocomplete="off" placeholder="VD: ctv.namcode hoặc namcode">
          <span class="hint">Đăng nhập gõ <b>namcode</b> hay <b>ctv.namcode</b> đều được.</span></div>
        <div class="field"><label>Họ tên</label><input class="input" name="name" value="${esc(u?.name || '')}" required></div></div>
      <div class="form-row"><div class="field"><label>Vai trò</label><select class="input" name="role"><option value="ctv">CTV</option><option value="subadmin" ${u?.role === 'subadmin' ? 'selected' : ''}>Sub admin (xem, ghi QC)</option><option value="admin" ${u?.role === 'admin' ? 'selected' : ''}>Quản trị</option></select></div>
        <div class="field"><label>Team</label><select class="input" name="team_id"><option value="">—</option>${App.meta.teams.map(t => `<option value="${t.id}" ${u?.team_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div></div>
      <div class="form-row"><div class="field"><label>Mã CTV</label><input class="input" name="code" value="${esc(u?.code || '')}" placeholder="VD: CTV.4161"></div>
        <div class="field"><label>Email</label><input class="input" name="email" type="email" value="${esc(u?.email || '')}"></div></div>
      <div class="field"><label>Mức lương (đ / giờ)</label><input class="input" name="hourly_rate" type="number" min="0" step="1000" value="${u?.hourly_rate || ''}" placeholder="Để trống = theo đơn giá vị trí (Danh mục)">
        <span class="hint">Bảng công = Mức lương × số giờ làm đã duyệt.</span></div>
      <div class="form-row"><div class="field"><label>Số CCCD</label><input class="input" name="cccd" value="${esc(u?.cccd || '')}" inputmode="numeric" maxlength="14" placeholder="12 chữ số"></div>
        <div class="field"><label>Điện thoại</label><input class="input" name="phone" value="${esc(u?.phone || '')}"></div></div>
      <div class="form-row">
        ${u ? `<div class="field"><label>Trạng thái</label><select class="input" name="active"><option value="1">Hoạt động</option><option value="0" ${u.active ? '' : 'selected'}>Đã nghỉ việc (khoá)</option></select></div>`
          : `<div class="field"><label>Mật khẩu ban đầu</label><input class="input" name="password" placeholder="Mặc định: 123456"></div>`}</div>
      <button class="btn btn-primary btn-block">Lưu</button></form>`,
    onOpen(el, close) {
      $('#uf', el).onsubmit = e => {
        e.preventDefault(); const f = e.target;
        run(e.submitter, async () => {
          await api('/admin/users', { method: 'POST', body: {
            id: u?.id, username: f.username.value.trim(), name: f.name.value, role: f.role.value,
            team_id: f.team_id.value ? +f.team_id.value : null, phone: f.phone.value, code: f.code.value, email: f.email.value,
            active: u ? f.active.value === '1' : true, password: f.password?.value, hourly_rate: +f.hourly_rate.value || 0, cccd: f.cccd.value,
          } });
          close(); toast('Đã lưu tài khoản'); load();
        });
      };
    },
  });
  $('#add').onclick = () => form(null);
  $('#q').oninput = paint; $('#role').onchange = paint;
  $('#tab').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; paint(); } };
  $('#body').addEventListener('click', e => {
    const va = e.target.closest('[data-viewas]'); if (va) return viewAsCTV(+va.dataset.viewas);
    const ed = e.target.closest('[data-edit]'), rs = e.target.closest('[data-reset]');
    if (ed) form(rows.find(u => u.id === +ed.dataset.edit));
    if (rs) {
      const u = rows.find(x => x.id === +rs.dataset.reset);
      modal({
        title: `Đặt lại mật khẩu · ${esc(u.username)}`,
        body: `<div class="field"><label>Mật khẩu mới</label><input class="input" id="np" placeholder="Mặc định: 123456"><span class="hint">Tài khoản sẽ bị đăng xuất khỏi mọi thiết bị.</span></div>
          <label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" id="np-force" ${u.role === 'ctv' ? 'checked' : ''}> Bắt đổi mật khẩu ở lần đăng nhập tới</label>`,
        footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="np-ok">Đặt lại</button>`,
        onOpen(el, close) {
          $('#np-ok', el).onclick = ev => run(ev.currentTarget, async () => {
            const r = await api(`/admin/users/${u.id}/reset-password`, { method: 'POST', body: { password: $('#np', el).value, force_change: $('#np-force', el).checked } });
            close(); toast(`Đã đặt lại mật khẩu: ${r.password}`, 'info');
          });
        },
      });
    }
  });
  load();
}

/* =========================================================
   8. Danh mục (team, vị trí, khung ca, môn học)
   ========================================================= */
const CATALOGS = {
  teams: { label: 'Team', key: 'id', fields: [{ k: 'name', label: 'Tên team' }] },
  positions: { label: 'Vị trí', key: 'id', fields: [
    { k: 'name', label: 'Tên vị trí' },
    { k: 'team_id', label: 'Team', type: 'team' },
    { k: 'hourly_rate', label: 'Đơn giá / giờ (đ)', type: 'number', fmt: money }] },
  shifts: { label: 'Khung ca', key: 'code', fields: [
    { k: 'code', label: 'Mã (không dấu)' }, { k: 'name', label: 'Tên ca' },
    { k: 'start', label: 'Giờ bắt đầu', type: 'time' }, { k: 'end', label: 'Giờ kết thúc', type: 'time' },
    { k: 'reg_min', label: 'Đăng ký rảnh từ', type: 'time' }, { k: 'reg_max', label: 'Đăng ký rảnh đến', type: 'time' },
    { k: 'sort', label: 'Thứ tự', type: 'number' },
    { k: 'need_min', label: 'Cần tối thiểu (CTV)', type: 'number' }, { k: 'need_max', label: 'Tối đa (CTV)', type: 'number' }] },
};

async function aCatalog(v) {
  let kind = 'positions', rows = [];
  v.innerHTML = pageHead('Danh mục', 'Cấu hình team, vị trí & đơn giá và khung ca.', `<button class="btn btn-primary" id="add">${icon('plus')} Thêm</button>`) + `
    <div class="filters"><div class="seg" id="seg">${Object.entries(CATALOGS).map(([k, c]) => `<button data-k="${k}">${c.label}</button>`).join('')}</div></div>
    <div class="card" id="body">${loading()}</div>`;
  const teamName = id => (App.meta.teams.find(t => t.id === id) || {}).name || '—';
  const load = async () => {
    $$('#seg button').forEach(b => b.classList.toggle('active', b.dataset.k === kind));
    const c = CATALOGS[kind];
    rows = await api(`/admin/catalog/${kind}`);
    dataTable($('#body'), rows, [
      ...c.fields.map(f => ({ label: f.label, render: r => f.type === 'team' ? esc(teamName(r[f.k])) : f.fmt ? f.fmt(r[f.k]) : esc(r[f.k] ?? '—') })),
      { label: '', cls: 'right', render: r => `<div class="actions"><button class="btn btn-sm btn-danger" data-del="${esc(r[c.key])}">Xoá</button><button class="btn btn-sm" data-edit="${esc(r[c.key])}">Sửa</button></div>` },
    ], { pageSize: 50 });
  };
  const reloadMeta = async () => { App.meta = await api('/meta'); };
  const form = r => {
    const c = CATALOGS[kind];
    modal({
      title: `${r ? 'Sửa' : 'Thêm'} ${c.label.toLowerCase()}`,
      body: `<form id="cf">${c.fields.map(f => `<div class="field"><label>${f.label}</label>${f.type === 'team'
        ? `<select class="input" name="${f.k}">${App.meta.teams.map(t => `<option value="${t.id}" ${r?.[f.k] === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`
        : `<input class="input" name="${f.k}" type="${f.type || 'text'}" value="${esc(r?.[f.k] ?? '')}" ${f.optional ? '' : 'required'}>`}</div>`).join('')}
        <button class="btn btn-primary btn-block">Lưu</button></form>`,
      onOpen(el, close) {
        $('#cf', el).onsubmit = e => {
          e.preventDefault();
          const body = { _key: r ? r[c.key] : null };
          c.fields.forEach(f => { const val = e.target[f.k].value; body[f.k] = ['number', 'team'].includes(f.type) ? +val : val; });
          run(e.submitter, async () => { await api(`/admin/catalog/${kind}`, { method: 'POST', body }); close(); toast('Đã lưu'); await reloadMeta(); load(); });
        };
      },
    });
  };
  $('#seg').onclick = e => { const b = e.target.closest('[data-k]'); if (b) { kind = b.dataset.k; load(); } };
  $('#add').onclick = () => form(null);
  $('#body').addEventListener('click', async e => {
    const c = CATALOGS[kind];
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) form(rows.find(r => String(r[c.key]) === ed.dataset.edit));
    if (del) {
      if (!(await confirmDialog('Xoá mục này?', 'Không thể xoá nếu mục đang được sử dụng.', 'Xoá', true))) return;
      run(del, async () => { await api(`/admin/catalog/${kind}/${encodeURIComponent(del.dataset.del)}`, { method: 'DELETE' }); toast('Đã xoá'); await reloadMeta(); load(); });
    }
  });
  load();
}

/* =========================================================
   Cẩm nang (cấu hình nguồn Google Sheet)
   ========================================================= */
async function aHandbook(v) {
  const desc = 'Trang Cẩm nang của CTV đọc trực tiếp từ Google Sheet và tự cập nhật mỗi 5 phút.';
  v.innerHTML = loading();
  const d = await api('/admin/handbook');
  v.innerHTML = docHead(desc, `<button type="button" class="btn btn-sm" id="hb-open">${icon('edit')} Xem / sửa nội dung</button>`) + `
    <form class="card card-pad" id="hb-form">
      <div class="field"><label for="hb-sheet">Link Google Sheet</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" style="flex:1;min-width:260px" id="hb-sheet" value="${esc(d.sheet_url)}">
          <a class="btn" href="${esc(d.sheet_url)}" target="_blank" rel="noopener">Mở sheet</a></div>
        <span class="hint">Sheet chia sẻ “Bất kỳ ai có đường liên kết”, hoặc cài Apps Script bên dưới (cho sheet chỉ chia sẻ trong công ty). Đổi link rồi bấm Lưu để tải danh sách tab mới.</span></div>
      ${d.error ? `<p style="margin-bottom:14px"><span class="badge red">${esc(d.error)}</span></p>` : ''}
      <details style="margin-bottom:16px" ${d.push.data_at ? '' : 'open'}><summary style="cursor:pointer"><b>Sheet chỉ chia sẻ trong công ty? Cài Apps Script để tự gửi sang portal</b> ${d.push.data_at ? '<span class="badge green">Đã cài</span>' : '<span class="muted small">(cài 1 lần)</span>'}</summary>
        ${d.push.data_at ? `<p class="small" style="margin:8px 0">Dữ liệu sheet nhận lúc <b>${hm(d.push.data_at)} ${fmtDate(d.push.data_at.slice(0, 10))}</b>${d.push.seen_at ? ` · Apps Script gửi kiểm tra gần nhất lúc ${hm(d.push.seen_at)} ${fmtDate(d.push.seen_at.slice(0, 10))}` : ''}. Sửa sheet là portal cập nhật gần như ngay (chậm nhất ~1 phút). Bản cài trước ngày 25/11 kiểm tra 10 phút/lần — sao chép lại code, dán đè, chạy lại setup để nhanh hơn.</p>` : ''}
        ${d.push.data_at && !d.push.edit_seen ? '<p style="margin:8px 0"><span class="badge amber">Để sửa Cẩm nang trên web và tự ghi vào sheet: sao chép lại code bên dưới, dán đè, chạy lại setup (tài khoản chạy script cần quyền <b>chỉnh sửa</b> sheet)</span></p>' : ''}
        ${d.push.other_sheet ? '<p style="margin:8px 0"><span class="badge amber">Apps Script đang gửi một sheet khác link ở trên — sao chép lại code bên dưới, dán đè rồi chạy lại setup</span></p>' : ''}
        <ol class="small" style="margin:8px 0 8px 18px;line-height:1.7">
          <li>Đăng nhập Google bằng tài khoản <b>công ty xem được sheet Cẩm nang</b> → mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → Dự án mới</a>.</li>
          <li>Xoá code mẫu, dán đoạn code bên dưới → bấm 💾 <b>Lưu</b>.</li>
          <li>Trên thanh công cụ, ô chọn hàm chọn <b>setup</b> → bấm <b>▶ Chạy</b> → <b>Xem xét quyền</b> → chọn tài khoản → <b>Cho phép</b>.</li>
          <li>Nhật ký hiện “Đã gửi … tab sang portal” là xong → tải lại trang này. <b>Không cần</b> bấm Triển khai.</li>
        </ol>
        <div style="position:relative;display:block;width:100%"><textarea class="input mono" rows="6" readonly style="font-size:11.5px;display:block;width:100%;box-sizing:border-box">${esc(d.gas_script)}</textarea>
          <button type="button" class="btn btn-sm" id="hb-copy" style="position:absolute;right:8px;top:8px">${icon('copy')} Sao chép</button></div>
        <span class="hint">Đổi link sheet ở trên thì bấm Lưu, sao chép lại code và chạy lại setup. Mã bảo mật trong code là riêng của portal — không chia sẻ ra ngoài. Tài khoản chạy script mất quyền xem sheet thì Cẩm nang giữ bản cũ, không cập nhật nữa.</span></details>
      <div class="field"><label>Cách hiển thị từng mục khi CTV tìm kiếm</label>
        <span class="hint" style="margin-bottom:6px">Hiện sẵn: hiện ngay các dòng khớp (VD Script, Template, Kho ticket) · Gợi ý: danh sách gọn, bấm để xem chi tiết (VD Tra cứu nghiệp vụ) · Khác: thu gọn cuối trang · Ẩn: CTV không thấy mục này.</span>
        ${d.tabs.length ? `<div style="border:1px solid var(--border);border-radius:8px">${d.tabs.map(t => `<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid var(--border)">
          <span>${esc(t.name)}</span><select class="input" data-gid="${t.gid}" style="height:32px">
          ${[['show', 'Hiện sẵn'], ['suggest', 'Gợi ý'], ['other', 'Khác'], ['hidden', 'Ẩn']].map(([v, l]) => `<option value="${v}" ${t.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</div>` : '<span class="muted">Chưa đọc được tab nào.</span>'}
        ${d.fetched_at ? `<span class="hint">Đã đọc lúc ${d.fetched_at.slice(11, 16)} ${fmtDate(d.fetched_at.slice(0, 10))}</span>` : ''}</div>
      <button class="btn btn-primary">Lưu</button>
    </form>`;
  $('#hb-form').onsubmit = e => {
    e.preventDefault();
    const modes = Object.fromEntries($$('#hb-form select[data-gid]').map(sel => [sel.dataset.gid, sel.value]));
    run(e.submitter, async () => { await api('/admin/handbook', { method: 'PUT', body: { sheet: $('#hb-sheet').value, modes } }); toast('Đã lưu'); aHandbook(v); });
  };
  $('#hb-copy').onclick = () => navigator.clipboard.writeText(d.gas_script).then(() => toast('Đã sao chép code'));
  $('#hb-open').onclick = () => { store.set('ctv_token_ctv', store.get(TOKEN_KEY)); window.open('/ctv#handbook', '_blank', 'noopener'); };
}

/* Thao tác ở CRM: dán link Drive (thư mục hoặc từng video) → CTV xem video ngay trên web */
async function aCRM(v) {
  const desc = 'Dán link Google Drive của thư mục hoặc từng video. CTV xem trực tiếp ở mục Tra cứu → Thao tác ở CRM.';
  v.innerHTML = loading();
  const [d, ph] = await Promise.all([api('/admin/crm-videos'), api('/admin/ph-videos')]);
  let src = d.sources.length ? d.sources : [{ title: '', url: '' }];
  v.innerHTML = docHead(desc, `<a class="btn btn-sm" href="/ctv#crm" target="_blank" rel="noopener">${icon('external')} Xem như CTV</a>`) + `
    <form class="card card-pad" id="cv-form">
      <div class="field"><label>Link Google Drive</label>
        <span class="hint" style="margin-bottom:8px">Thư mục / video phải chia sẻ “Bất kỳ ai có đường liên kết — Người xem”. Dán link thư mục thì mọi video trong thư mục (và thư mục con) tự hiện; thêm video vào thư mục Drive là web tự cập nhật sau tối đa 5 phút.</span>
        <div id="cv-rows"></div>
        <button type="button" class="btn btn-sm" id="cv-add" style="margin-top:8px">${icon('plus')} Thêm link</button></div>
      <button class="btn btn-primary">Lưu</button>
    </form>
    <form class="card card-pad" id="ph-form">
      <div class="field"><label>Kênh YouTube — Video hướng dẫn PH</label>
        <span class="hint" style="margin-bottom:8px">CTV xem ở mục Tra cứu → Video hướng dẫn PH (xem trước + sao chép link gửi PH). Video mới đăng lên kênh tự hiện sau tối đa 10 phút.</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" name="channel" value="${esc(ph.channel)}" placeholder="https://www.youtube.com/@TenKenh" style="flex:1;min-width:260px">
          <button class="btn btn-primary">Lưu kênh</button><a class="btn" href="/ctv#ph-videos" target="_blank" rel="noopener">Xem như CTV</a></div></div>
    </form>
    <div class="card"><div class="card-head"><h2>CTV đang thấy</h2><span class="badge">${d.groups.reduce((a, g) => a + g.items.length, 0)} video / tệp</span></div>
      <div class="card-pad">${d.groups.length ? d.groups.map(g => `<div style="margin-bottom:12px"><b>${esc(g.title)}</b> <span class="small muted">${g.items.length} mục</span>
        ${g.error ? `<div><span class="badge red">${esc(g.error)}</span></div>` : ''}
        <div class="small muted" style="margin-top:4px">${g.items.map(it => esc(it.title)).join(' · ') || '—'}</div></div>`).join('') : '<p class="muted">Chưa có link nào.</p>'}</div></div>`;
  const rowsEl = $('#cv-rows');
  const paint = () => {
    rowsEl.innerHTML = src.map((s, i) => `<div class="form-row" style="align-items:center;margin-bottom:8px" data-i="${i}">
      <input class="input" data-k="title" value="${esc(s.title)}" placeholder="Tên nhóm (tuỳ chọn, VD: Đặt lịch học)" style="max-width:260px">
      <div style="display:flex;gap:8px;flex:1;min-width:260px"><input class="input" data-k="url" value="${esc(s.url)}" placeholder="https://drive.google.com/drive/folders/…" style="flex:1">
        <button type="button" class="btn btn-icon" data-rm="${i}" aria-label="Xoá link">${icon('x')}</button></div></div>`).join('');
  };
  const collect = () => { src = $$('#cv-rows [data-i]').map(r => ({ title: $('[data-k="title"]', r).value, url: $('[data-k="url"]', r).value })); };
  paint();
  $('#cv-add').onclick = () => { collect(); src.push({ title: '', url: '' }); paint(); $$('#cv-rows [data-k="url"]').pop().focus(); };
  rowsEl.onclick = e => { const b = e.target.closest('[data-rm]'); if (!b) return; collect(); src.splice(+b.dataset.rm, 1); if (!src.length) src.push({ title: '', url: '' }); paint(); };
  $('#cv-form').onsubmit = e => {
    e.preventDefault(); collect();
    run(e.submitter, async () => { await api('/admin/crm-videos', { method: 'PUT', body: { sources: src.filter(s => s.url.trim()) } }); toast('Đã lưu'); aCRM(v); });
  };
  $('#ph-form').onsubmit = e => {
    e.preventDefault();
    run(e.submitter, async () => { const r = await api('/admin/ph-videos', { method: 'PUT', body: { channel: e.target.channel.value } }); toast(`Đã lưu kênh · ${r.count} video`); aCRM(v); });
  };
}

/* =========================================================
   Document: gom Cẩm nang + Video thao tác CRM + các tab tài liệu admin tự thêm
   ========================================================= */
const docHead = (desc, actions = '') => `<div class="doc-sub"><p class="muted">${desc}</p>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
const DOC_DESC = 'Tài liệu cho CTV: Cẩm nang, video thao tác CRM và các tab tài liệu tự thêm (link YouTube / Google Drive).';
const DOC_BUILTIN = [
  { id: 'handbook', name: 'Cẩm nang', render: aHandbook },
  { id: 'crm', name: 'Video thao tác CRM', render: aCRM },
  { id: 'milo', name: 'TK Milo', render: aMilo },
];
/* tab TK Milo: 3 file nguồn (chỉ chia sẻ trong công ty) → Apps Script gửi các dòng Milo sang portal */
async function aMilo(body) {
  body.innerHTML = loading();
  const d = await api('/admin/milo');
  const L = { s1: ['File ICC_Bàn giao học viên (tab Format)', 'https://docs.google.com/spreadsheets/d/…'], s2: ['File data_handover (tab ICC_15052024)', 'https://docs.google.com/spreadsheets/d/…'], vh: ['File làm việc Milo của VH (tab File làm việc Milo)', 'https://docs.google.com/spreadsheets/d/…'] };
  const c = d.count, m = d.mail || {};
  body.innerHTML = `<div class="card"><div class="card-pad">
    <p class="small muted" style="margin-bottom:12px">CTV vào <b>Document → TK Milo</b>, tìm học viên theo tên / email / SĐT để xem: đã bàn giao ở 2 file nguồn chưa, đã có trong file VH chưa, username / password được tạo và tình trạng cấp tài khoản. Khớp học viên giữa các file theo email hoặc SĐT.</p>
    ${d.data_at ? `<p class="small" style="margin-bottom:12px"><span class="badge green">Đang nhận dữ liệu</span> Cập nhật lúc <b>${hm(d.data_at)} ${fmtDate(d.data_at.slice(0, 10))}</b>${c ? ` · nguồn 1: ${c.s1} dòng Milo · nguồn 2: ${c.s2} · file VH: ${c.vh}` : ''}${d.seen_at ? ` · Apps Script kiểm tra gần nhất ${hm(d.seen_at)}` : ''}</p>` : '<p class="small" style="margin-bottom:12px"><span class="badge amber">Chưa nhận dữ liệu</span> Dán link 3 file → Lưu → cài Apps Script bên dưới.</p>'}
    <form id="milo-form">${Object.entries(L).map(([k, [lb, ph]]) => `<div class="field"><label>${lb}</label><input class="input" name="${k}" required value="${esc(d.sources[k])}" placeholder="${ph}"></div>`).join('')}
      <button class="btn btn-primary">Lưu</button></form>
    ${d.gas_script ? `<details style="margin-top:16px" ${d.data_at ? '' : 'open'}><summary style="cursor:pointer"><b>Cài Apps Script để tự gửi dữ liệu sang portal</b> ${d.data_at ? '<span class="badge green">Đã cài</span>' : '<span class="muted small">(cài 1 lần)</span>'}</summary>
      <ol class="small" style="margin:8px 0 8px 18px;line-height:1.7">
        <li>Đăng nhập Google bằng tài khoản <b>công ty xem được cả 3 file</b> → mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → Dự án mới</a>.</li>
        <li>Xoá code mẫu, dán đoạn code bên dưới → bấm 💾 <b>Lưu</b>.</li>
        <li>Ô chọn hàm chọn <b>miloSetup</b> → <b>▶ Chạy</b> → <b>Xem xét quyền</b> → chọn tài khoản → <b>Cho phép</b>.</li>
        <li>Nhật ký hiện “Đã gửi sang portal …” là xong → tải lại trang này. Lần đầu đọc toàn bộ lịch sử (có thể cần vài lượt, mỗi lượt cách vài phút). Sau đó file VH sửa là gửi gần như ngay, 2 file bàn giao kiểm tra 2 phút/lần trong giờ làm (7h–23h), 15 phút/lần ban đêm (chỉ đọc ~200 dòng cuối mỗi file).</li>
      </ol>
      <div style="position:relative;display:block;width:100%"><textarea class="input mono" rows="6" readonly style="font-size:11.5px;display:block;width:100%;box-sizing:border-box">${esc(d.gas_script)}</textarea>
        <button type="button" class="btn btn-sm" id="milo-copy" style="position:absolute;right:8px;top:8px">${icon('copy')} Sao chép</button></div>
      <span class="hint">Đổi link file, hoặc sửa dòng cũ trong sheet, thì bấm Lưu → sao chép lại code → dán đè → chạy lại miloSetup (gửi lại toàn bộ lịch sử). Mã bảo mật trong code là riêng của portal — không chia sẻ ra ngoài.</span></details>` : ''}
  </div></div>
  <div class="card" style="margin-top:14px"><div class="card-pad">
    <h3 style="margin:0 0 6px">Mail đã gửi cho học viên (hộp mail chung)</h3>
    <p class="small muted" style="margin-bottom:12px">CTV tìm học viên ở tab TK Milo sẽ thấy các mail hộp mail chung đã gửi tới email học viên, bấm xem và <b>Sao chép ảnh</b> chụp mail để gửi cho học viên.</p>
    ${m.count ? `<p class="small" style="margin-bottom:12px"><span class="badge green">Đang nhận mail</span> Đã lưu <b>${m.count}</b> mail${m.oldest ? ` (cũ nhất gửi ngày <b>${fmtDate(m.oldest.slice(0, 10))}</b> — lịch sử gửi từ mới về cũ, ngày này còn lùi tức là chưa gửi xong)` : ''}${m.data_at ? ` · mail mới nhất về lúc ${hm(m.data_at)} ${fmtDate(m.data_at.slice(0, 10))}` : ''}${m.seen_at ? ` · Apps Script kiểm tra gần nhất ${hm(m.seen_at)}` : ''}</p>` : `<p class="small" style="margin-bottom:12px"><span class="badge amber">Chưa nhận mail</span>${m.seen_at ? ` Apps Script kiểm tra gần nhất ${hm(m.seen_at)}` : ' Cài Apps Script bên dưới bằng tài khoản mail chung.'}</p>`}
    <details ${m.count ? '' : 'open'}><summary style="cursor:pointer"><b>Cài Apps Script bằng tài khoản mail chung</b> <span class="muted small">(cài 1 lần — project riêng, không dán chung với script 3 file ở trên)</span></summary>
      <ol class="small" style="margin:8px 0 8px 18px;line-height:1.7">
        <li>Đăng nhập Google bằng <b>tài khoản mail chung</b> (hộp mail gửi tài khoản Milo cho học viên) → mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → Dự án mới</a>.</li>
        <li>Xoá code mẫu, dán đoạn code bên dưới → bấm 💾 <b>Lưu</b>.</li>
        <li>Ô chọn hàm chọn <b>miloMailSetup</b> → <b>▶ Chạy</b> → <b>Xem xét quyền</b> → chọn tài khoản mail chung → <b>Cho phép</b> (quyền đọc Gmail để lấy thư mục Đã gửi).</li>
        <li>Nhật ký hiện “Đã gửi … mail” là xong. Lịch sử cũ gửi dần qua các lần chạy (mỗi lượt tối đa ~4 phút); mail mới kiểm tra 2 phút/lần giờ làm (7h–23h), 15 phút/lần ban đêm.</li>
      </ol>
      <div style="position:relative;display:block;width:100%"><textarea class="input mono" rows="6" readonly style="font-size:11.5px;display:block;width:100%;box-sizing:border-box">${esc(m.gas_script)}</textarea>
        <button type="button" class="btn btn-sm" id="milo-mail-copy" style="position:absolute;right:8px;top:8px">${icon('copy')} Sao chép</button></div>
      <span class="hint">Chỉ lấy mail có tiêu đề chứa <b>[Speakwell - MILO]</b> (portal cũng bỏ qua mail khác); chỉ lấy lịch sử từ một ngày: sửa <span class="mono">MM_SINCE</span>. Sửa xong chạy lại miloMailSetup (xoá mail đã lưu và gửi lại). Muốn quét lại lịch sử mà không xoá mail đã lưu: chạy <b>miloMailHistory</b>. CTV báo có mail mà portal không thấy: điền email vào <span class="mono">MM_CHECK_EMAIL</span> → chạy hàm <b>miloMailCheck</b> (xem nguyên nhân trong nhật ký + gửi luôn mail đó).</span></details>
  </div></div>`;
  const mcb = $('#milo-mail-copy', body); if (mcb) mcb.onclick = () => navigator.clipboard.writeText(m.gas_script).then(() => toast('Đã sao chép code'));
  $('#milo-form', body).onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    run(e.submitter, async () => { await api('/admin/milo', { method: 'PUT', body: Object.fromEntries(f) }); toast('Đã lưu'); aMilo(body); });
  };
  const cb = $('#milo-copy', body); if (cb) cb.onclick = () => navigator.clipboard.writeText(d.gas_script).then(() => toast('Đã sao chép code'));
}
const DOC_KIND = url => {
  const u = (url || '').trim();
  if (/docs\.google\.com\/spreadsheets\/.*[#&?]gid=\d+/.test(u)) return 'Tab Google Sheet (tab của file Cẩm nang sẽ hiện thành bảng tra cứu)';
  if (/docs\.google\.com\/(document|spreadsheets|presentation|forms)\//.test(u)) return 'Google Docs';
  if (/drive\.google\.com\/.*\/folders\//.test(u)) return 'Thư mục Drive';
  if (/drive\.google\.com/.test(u)) return 'Tệp Drive';
  if (/(youtube\.com|youtu\.be)/.test(u)) return /[?&]v=|youtu\.be\/|\/shorts\//.test(u) ? 'Video YouTube' : /[?&]list=/.test(u) ? 'Playlist YouTube' : 'Kênh YouTube';
  return '';
};

async function aDocs(v) {
  v.innerHTML = pageHead('Document', DOC_DESC) + loading();
  let tabs = await api('/admin/docs');
  let cur = store.get('admin_doc_tab') || 'handbook';
  const all = () => [...DOC_BUILTIN, ...tabs];
  const save = async next => { tabs = await api('/admin/docs', { method: 'PUT', body: { tabs: next } }); };

  const paint = () => {
    if (!all().some(t => t.id === cur)) cur = 'handbook';
    v.innerHTML = pageHead('Document', DOC_DESC) + `
      <div class="doc-tabs" role="tablist">${all().map(t => `<button role="tab" data-tab="${t.id}" class="${t.id === cur ? 'active' : ''}">${esc(t.name)}</button>`).join('')}
        <button class="doc-add" id="doc-add">${icon('plus')} Thêm tab</button></div>
      <div id="doc-body"></div>`;
    $$('.doc-tabs [data-tab]').forEach(b => b.onclick = () => { cur = b.dataset.tab; store.set('admin_doc_tab', cur); paint(); });
    $('#doc-add').onclick = () => editTab();
    const b = DOC_BUILTIN.find(t => t.id === cur), body = $('#doc-body');
    Promise.resolve(b ? b.render(body) : customTab(body, tabs.find(t => t.id === cur)))
      .catch(e => { body.innerHTML = `<div class="card">${emptyState(e.message)}</div>`; });
  };

  const editTab = t => {
    const m = modal({ title: t ? 'Sửa tab' : 'Thêm tab tài liệu', body: `<form id="dt-form">
        <div class="field"><label for="dt-name">Tên tab</label><input class="input" id="dt-name" required maxlength="60" value="${esc(t ? t.name : '')}" placeholder="VD: Quy trình xử lý ticket"></div>
        <div class="field"><label for="dt-url">Link tài liệu</label><input class="input" id="dt-url" required value="${esc(t ? t.url : '')}" placeholder="https://youtube.com/… hoặc https://drive.google.com/…">
          <span class="hint">Hỗ trợ: video / playlist / kênh YouTube · tệp hoặc thư mục Google Drive · Google Docs, Sheets, Slides. Link Drive phải chia sẻ “Bất kỳ ai có đường liên kết — Người xem”.</span>
          <span class="hint" id="dt-kind"></span></div>
        <div class="field"><label for="dt-hb">Hoặc chọn 1 tab trong file Cẩm nang</label><select class="input" id="dt-hb"><option value="">Đang tải danh sách tab…</option></select>
          <span class="hint">CTV xem tab đó dạng bảng có ô tìm kiếm ngay trên portal (VD tra thông tin GV), không cần quyền mở sheet. Dữ liệu cập nhật theo Cẩm nang.</span></div>
        <button class="btn btn-primary">${t ? 'Lưu' : 'Thêm tab'}</button></form>` });
    api('/admin/handbook').then(h => {
      const sel = $('#dt-hb'); if (!sel) return;
      const base = h.sheet_url.replace(/\/+$/, '');
      sel.innerHTML = `<option value="">— Chọn tab —</option>` + h.tabs.map(x => `<option value="${esc(x.gid)}" data-name="${esc(x.name)}" ${t && t.url === `${base}/edit#gid=${x.gid}` ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
      sel.onchange = () => {
        const o = sel.selectedOptions[0]; if (!sel.value) return;
        $('#dt-url').value = `${base}/edit#gid=${sel.value}`;
        if (!$('#dt-name').value.trim()) $('#dt-name').value = o.dataset.name;
        kind();
      };
    }).catch(() => { const sel = $('#dt-hb'); if (sel) sel.innerHTML = '<option value="">Chưa đọc được Cẩm nang</option>'; });
    const kind = () => { const k = DOC_KIND($('#dt-url').value); $('#dt-kind').textContent = k ? `Nhận dạng: ${k}` : ''; };
    $('#dt-url').oninput = kind; kind();
    $('#dt-name').focus();
    $('#dt-form').onsubmit = e => {
      e.preventDefault();
      const item = { id: t ? t.id : '', name: $('#dt-name').value, url: $('#dt-url').value };
      run(e.submitter, async () => {
        const before = tabs.map(x => x.id);
        await save(t ? tabs.map(x => x.id === t.id ? item : x) : [...tabs, item]);
        if (!t) cur = (tabs.find(x => !before.includes(x.id)) || {}).id || cur;
        store.set('admin_doc_tab', cur); m.close(); toast(t ? 'Đã lưu tab' : 'Đã thêm tab'); paint();
      });
    };
  };

  async function customTab(body, t) {
    const i = tabs.indexOf(t);
    body.innerHTML = docHead(`${esc(DOC_KIND(t.url) || 'Link')} · <a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url)}</a>`, `
      <button class="btn btn-sm" data-act="left" ${i === 0 ? 'disabled' : ''} title="Chuyển tab sang trái" aria-label="Chuyển tab sang trái">←</button>
      <button class="btn btn-sm" data-act="right" ${i === tabs.length - 1 ? 'disabled' : ''} title="Chuyển tab sang phải" aria-label="Chuyển tab sang phải">→</button>
      <button class="btn btn-sm" data-act="edit">Sửa</button>
      <button class="btn btn-sm" data-act="del">${icon('x')} Xoá tab</button>
      <a class="btn btn-sm" href="/ctv#docs" target="_blank" rel="noopener">${icon('external')} Xem như CTV</a>`) + `<div id="dv">${loading()}</div>`;
    $('.doc-sub', body).onclick = async e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'edit') return editTab(t);
      if (a.dataset.act === 'del') {
        if (!(await confirmDialog(`Xoá tab “${esc(t.name)}”?`, 'CTV sẽ không còn thấy tab này. Tài liệu gốc trên YouTube / Drive không bị ảnh hưởng.', 'Xoá', true))) return;
        return run(a, async () => { await save(tabs.filter(x => x.id !== t.id)); toast('Đã xoá tab'); paint(); });
      }
      const j = a.dataset.act === 'left' ? i - 1 : i + 1, next = tabs.slice();
      [next[i], next[j]] = [next[j], next[i]];
      run(a, async () => { await save(next); paint(); });
    };
    const d = await api(`/docs/${t.id}`, { query: { refresh: 1 } });
    if (d.table) {
      const bl = d.table.blocks || [];
      $('#dv', body).innerHTML = `<div class="card"><div class="card-head"><h2>CTV đang thấy</h2><span class="badge">${bl.length} bảng</span></div><div class="card-pad">
        ${d.warning ? `<p><span class="badge red">${esc(d.warning)}</span></p>` : ''}
        <p class="small muted">Lấy từ file Cẩm nang, CTV xem dạng bảng có ô tìm kiếm (tìm theo mọi cột, VD tên hoặc mã). Cập nhật lúc ${d.table.fetched_at.slice(11, 16)}.</p>
        ${d.ican ? `<div class="notice" style="margin:8px 0">Cột <b>Link teacher site</b> lấy theo tên GV từ <a href="https://www.icanconnect.vn/giao-vien" target="_blank" rel="noopener">icanconnect.vn/giao-vien</a>: khớp <b>${d.ican.matched}</b> GV${d.ican.missing.length ? ` · <b>${d.ican.missing.length}</b> GV không thấy trên web (giữ link trong sheet): <span class="small">${d.ican.missing.map(esc).join(', ')}</span>` : ''} · cột Link profile giữ nguyên theo sheet${d.ican.error ? `<br><span class="badge red">${esc(d.ican.error)}</span>` : ''}</div>` : ''}
        ${bl.map(b => `<div style="margin-top:8px"><b>${esc(b.title || 'Bảng')}</b> <span class="small muted">${b.rows.length} dòng · cột: ${b.header.filter(Boolean).map(esc).join(', ')}</span></div>`).join('') || '<span class="muted">Chưa có nội dung</span>'}</div></div>`;
      return;
    }
    const n = d.groups.reduce((a, g) => a + g.items.length, 0);
    $('#dv', body).innerHTML = `<div class="card"><div class="card-head"><h2>CTV đang thấy</h2><span class="badge">${n} mục</span></div><div class="card-pad">
      ${d.error ? `<p><span class="badge red">${esc(d.error)}</span></p>` : ''}${d.warning ? `<p><span class="badge red">${esc(d.warning)}</span></p>` : ''}
      ${d.single ? `<div class="crm-frame" style="border-radius:8px;overflow:hidden;max-width:720px"><iframe src="${esc(d.groups[0].items[0].embed)}" allow="autoplay; encrypted-media; fullscreen" allowfullscreen title="${esc(t.name)}"></iframe></div>`
        : d.groups.map(g => `<div style="margin-bottom:12px">${g.title ? `<b>${esc(g.title)}</b> ` : ''}<span class="small muted">${g.items.length} mục</span>
          <div class="small muted" style="margin-top:4px">${g.items.map(it => esc(it.title)).join(' · ') || '—'}</div></div>`).join('')}</div></div>`;
  }
  paint();
}

/* =========================================================
   9. Thông báo · 10. Nhật ký
   ========================================================= */
async function aNotifications(v) {
  v.innerHTML = pageHead('Thông báo', 'Gửi thông báo tới toàn bộ CTV. CTV thấy ở mục Thông báo và đầu trang Tổng quan.') + `
    <div class="grid-2"><form class="card card-pad" id="nf">
      <div class="field"><label>Tiêu đề</label><input class="input" name="title" required placeholder="VD: Mở đăng ký lịch rảnh tháng 12"></div>
      <div class="field"><label>Nội dung</label><textarea class="input" name="body" rows="5"></textarea></div>
      <button class="btn btn-primary">${icon('megaphone')} Gửi thông báo</button></form>
    <div class="card"><div class="card-head"><h2>Đã gửi</h2></div><div id="list">${loading()}</div></div></div>`;
  const load = async () => {
    const list = await api('/notifications');
    $('#list').innerHTML = list.length ? list.map(n => `<div style="padding:12px 20px;border-bottom:1px solid var(--border);display:flex;gap:12px;justify-content:space-between">
      <div><b>${esc(n.title)}</b>${n.body ? `<div class="muted small">${esc(n.body)}</div>` : ''}<div class="small muted">${fmtDate(n.created_at.slice(0, 10))} ${n.created_at.slice(11, 16)}</div></div>
      <button class="btn btn-sm btn-ghost" data-del="${n.id}" aria-label="Xoá">${icon('x')}</button></div>`).join('') : emptyState('Chưa có thông báo');
  };
  $('#nf').onsubmit = e => {
    e.preventDefault(); const f = e.target;
    run(e.submitter, async () => { await api('/admin/notifications', { method: 'POST', body: { title: f.title.value, body: f.body.value } }); f.reset(); toast('Đã gửi thông báo'); load(); });
  };
  $('#list').onclick = async e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    if (!(await confirmDialog('Xoá thông báo?', 'CTV sẽ không còn thấy thông báo này.', 'Xoá', true))) return;
    run(b, async () => { await api(`/admin/notifications/${b.dataset.del}`, { method: 'DELETE' }); load(); });
  };
  load();
}

/* ai đang mở web (trang gửi tín hiệu 1 phút/lần) — tự làm mới 30 giây/lần khi đang ở trang Nhật ký */
const agoText = s => s < 60 ? 'vừa xong' : s < 3600 ? `${Math.floor(s / 60)} phút trước` : `${Math.floor(s / 3600)} giờ ${Math.floor(s % 3600 / 60)} phút trước`;
const durText = s => s < 60 ? 'dưới 1 phút' : s < 3600 ? `${Math.floor(s / 60)} phút` : `${Math.floor(s / 3600)} giờ ${Math.floor(s % 3600 / 60)} phút`;
async function paintOnline(box) {
  const d = await api('/admin/online').catch(() => null);
  if (!d || !box.isConnected) return;
  const who = u => `<b>${esc(u.name)}</b> <span class="muted small">${esc(u.username)}${u.role === 'admin' ? ' · admin' : ''}</span>`;
  box.innerHTML = `<div class="card-head"><h2>Đang mở web <span class="badge ${d.online.length ? 'green' : ''}">${d.online.length}</span></h2>
      <span class="small muted">Tự cập nhật 30 giây/lần · rời quá ~2 phút coi như đã thoát</span></div>
    <div class="card-pad">${d.online.length ? `<div class="online-list">${d.online.map(u => `<div class="online-row">
        <span class="dot ${u.visible ? 'on' : 'idle'}" title="${u.visible ? 'Đang xem trang' : 'Đang mở nhưng ở tab khác / thu nhỏ'}"></span>
        <div>${who(u)}<div class="small muted">${u.portal === 'admin' ? 'Trang Quản trị' : 'Trang CTV'} · ${esc(u.page || '—')}${u.visible ? '' : ' · <i>tab nền</i>'}${u.tabs > 1 ? ` · ${u.tabs} tab` : ''} · đã mở ${durText(u.since)}</div></div></div>`).join('')}</div>`
      : '<p class="small muted">Hiện không có ai mở web.</p>'}
    ${d.left.length ? `<details style="margin-top:10px"><summary class="small" style="cursor:pointer">Đã rời trong 24 giờ qua (${d.left.length})</summary>
      <div class="online-list" style="margin-top:8px">${d.left.map(u => `<div class="online-row"><span class="dot off"></span><div>${who(u)}<div class="small muted">Rời ${agoText(u.ago)}</div></div></div>`).join('')}</div></details>` : ''}</div>`;
}

async function aLogs(v) {
  v.innerHTML = pageHead('Nhật ký hệ thống', 'Mọi thao tác của CTV và quản trị viên.') + `
    <div class="card" id="online" style="margin-bottom:16px">${loading()}</div>
    <div class="filters"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Tìm người thực hiện, hành động"></div></div><div class="card" id="body">${loading()}</div>`;
  const ob = $('#online');
  paintOnline(ob);
  const timer = setInterval(() => paintOnline(ob), 30000);
  App.cleanup.push(() => clearInterval(timer));
  const rows = await api('/admin/logs');
  const paint = () => {
    const q = $('#q').value.trim().toLowerCase();
    dataTable($('#body'), rows.filter(r => !q || `${r.actor} ${r.action}`.toLowerCase().includes(q)), [
      { label: 'Thời gian', render: r => `<span class="nowrap muted">${fmtDate(r.created_at.slice(0, 10))} ${r.created_at.slice(11, 19)}</span>` },
      { label: 'Người thực hiện', render: r => esc(r.actor) },
      { label: 'Hành động', render: r => esc(r.action) },
    ], { pageSize: 30 });
  };
  $('#q').oninput = paint; paint();
}

/* =========================================================
   Theo dõi CTV (PIP)
   ========================================================= */
async function aPIP(v) {
  let tab = 'active', plans = [], users = [];
  const daysLeft = p => Math.round((parseDate(p.end_date) - parseDate(todayStr())) / 864e5);
  const pct = p => { const all = (parseDate(p.end_date) - parseDate(p.start_date)) / 864e5 + 1, gone = (parseDate(todayStr()) - parseDate(p.start_date)) / 864e5 + 1;
    return Math.max(0, Math.min(100, Math.round(gone / all * 100))); };

  /* ----- form kế hoạch (thêm / sửa) */
  const planForm = (p, after) => modal({
    title: p ? `Sửa đợt QC · ${esc(p.username)}` : 'Thêm CTV vào QC CTV', wide: true,
    body: `<form id="pf">
      ${p ? '' : `<div class="field"><label>CTV</label><select class="input" name="user_id" required><option value="">— Chọn CTV —</option>
        ${users.filter(u => u.active && u.role === 'ctv').map(u => `<option value="${u.id}">${esc(u.username)} · ${esc(u.name)}</option>`).join('')}</select></div>`}
      <div class="form-row"><div class="field"><label>Từ ngày</label><input class="input" type="date" name="start_date" value="${p ? p.start_date : todayStr()}" required></div>
        <div class="field"><label>Đến ngày</label><input class="input" type="date" name="end_date" value="${p ? p.end_date : ymd(addDays(new Date(), 13))}" required>
          <div class="seg" id="pf-len" style="margin-top:6px"><button type="button" data-d="7">1 tuần</button><button type="button" data-d="14">2 tuần</button><button type="button" data-d="30">1 tháng</button></div></div></div>
      <div class="field"><label>Lý do / bối cảnh</label><textarea class="input" name="reason" rows="3" placeholder="VD: 3 lỗi QC trong tuần, chậm phản hồi khách…">${esc(p ? p.reason : '')}</textarea></div>
      <div class="field"><label>Mục tiêu cần đạt <span class="muted small">(mỗi dòng 1 mục tiêu)</span></label><textarea class="input" name="goals" rows="4" placeholder="Không có lỗi QC nặng trong 2 tuần&#10;Phản hồi khách trong 5 phút&#10;Đúng giờ vào ca">${esc(p ? p.goals : '')}</textarea></div>
      <div class="field"><label>Người phụ trách</label><input class="input" name="owner" value="${esc(p ? p.owner : App.user.name)}"></div>
      <p class="small muted">CTV sẽ thấy mục <b>Nhận xét QC</b> trên trang của mình: xem mục tiêu, các nhận xét theo ca và gửi phản hồi.</p>
      <button class="btn btn-primary btn-block">${p ? 'Lưu' : 'Bắt đầu QC'}</button></form>`,
    onOpen(el, close) {
      const f = $('#pf', el);
      if (!p) searchSelect(f.user_id, { placeholder: 'Gõ tên / username CTV…' });
      $('#pf-len', el).onclick = e => { const b = e.target.closest('[data-d]'); if (b) f.end_date.value = ymd(addDays(parseDate(f.start_date.value || todayStr()), +b.dataset.d - 1)); };
      f.onsubmit = e => {
        e.preventDefault();
        run(e.submitter, async () => {
          if (!p && !f.user_id.value) throw new Error('Vui lòng chọn CTV trong danh sách gợi ý');
          const r = await api('/admin/pip', { method: 'POST', body: { id: p && p.id, user_id: p ? undefined : +f.user_id.value,
            start_date: f.start_date.value, end_date: f.end_date.value, reason: f.reason.value, goals: f.goals.value, owner: f.owner.value } });
          close(); toast(p ? 'Đã lưu' : 'Đã thêm vào QC CTV'); after(r.id);
        });
      };
    },
  });

  /* ----- danh sách */
  const showList = async () => {
    v.innerHTML = pageHead('QC CTV', 'Nhận xét chất lượng CTV sau mỗi ca hoặc vài ca. CTV xem được và phản hồi lại nếu thấy chưa đúng.',
      `<button class="btn btn-primary" id="add">${icon('plus')} Thêm CTV cần QC</button>`) + `
      <div class="filters"><div class="seg" id="tabs"></div><div class="search">${icon('search')}<input class="input" id="q" placeholder="Tìm CTV"></div></div>
      <div class="card" id="body">${loading()}</div>`;
    [plans, users] = await Promise.all([api('/admin/pip'), users.length ? users : api('/admin/users')]);
    qcCount('pip', plans.reduce((a, p) => a + p.unread, 0));
    const paint = () => {
      const n = { active: plans.filter(p => p.status === 'active').length };
      n.closed = plans.length - n.active;
      $('#tabs').innerHTML = [['active', 'Đang QC'], ['closed', 'Đã kết thúc'], ['all', 'Tất cả']]
        .map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'active' : ''}">${l} <span class="n">${k === 'all' ? plans.length : n[k]}</span></button>`).join('');
      const q = foldVi($('#q').value.trim());
      const list = plans.filter(p => (tab === 'all' || (tab === 'active') === (p.status === 'active')) && (!q || foldVi(`${p.username} ${p.name}`).includes(q)));
      dataTable($('#body'), list, [
        { label: 'CTV', render: p => `<b>${esc(p.username)}</b><br><span class="small muted">${esc(p.name)}</span>` },
        { label: 'Trạng thái', render: p => pipStatusBadge(p.status) },
        { label: 'Thời gian', render: p => `<span class="nowrap">${fmtDM(p.start_date)} → ${fmtDM(p.end_date)}</span>${p.status === 'active'
            ? `<div class="small ${daysLeft(p) < 0 ? 'minus' : 'muted'}">${daysLeft(p) < 0 ? `quá hạn ${-daysLeft(p)} ngày` : `còn ${daysLeft(p)} ngày`}</div><div class="pip-progress"><i style="width:${pct(p)}%"></i></div>` : ''}` },
        { label: 'Ca đã làm', render: p => `${p.shifts} ca${p.pending ? `<br><span class="badge amber">${p.pending} ca chưa nhận xét</span>` : ''}` },
        { label: 'Nhận xét', render: p => `${p.reviews}${p.last_review ? `<div class="small muted">gần nhất ${fmtDate(p.last_review.slice(0, 10))}</div>` : ''}` },
        { label: 'Phản hồi CTV', render: p => p.unread ? `<span class="badge red">${p.unread} mới</span>` : '<span class="muted">—</span>' },
        { label: '', cls: 'right', render: p => `<button class="btn btn-sm" data-open="${p.id}">Mở</button>` },
      ], { pageSize: 30, empty: tab === 'active' ? 'Chưa có CTV nào đang QC' : 'Không có dữ liệu' });
    };
    $('#tabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; paint(); } };
    $('#q').oninput = paint;
    $('#add').onclick = () => planForm(null, id => showDetail(id));
    $('#body').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) showDetail(+b.dataset.open); });
    paint();
  };

  /* ----- form nhận xét: chọn 1 / nhiều ca, đánh giá, nội dung + ảnh */
  const reviewForm = (d, r, preselect, after) => {
    const today = todayStr();
    const own = new Set(r ? r.schedule_ids : []);
    const shifts = d.shifts.filter(s => s.date <= today || own.has(s.id));
    const sel = new Set(r ? r.schedule_ids : preselect);
    modal({
      title: `${r ? 'Sửa nhận xét' : 'Nhận xét'} · ${esc(d.plan.username)}`, wide: true,
      body: `<form id="rf">
        <div class="field"><label>Ca được nhận xét <span class="muted small">(chọn 1 hoặc nhiều ca; bỏ trống = nhận xét chung)</span></label>
          ${shifts.length ? `<div class="pip-shift-list">${shifts.map(s => `<label><input type="checkbox" name="sid" value="${s.id}" ${sel.has(s.id) ? 'checked' : ''}>
            <span>${esc(s.label)}</span>${s.reviewed && !own.has(s.id) ? '<span class="badge green">đã nhận xét</span>' : ''}</label>`).join('')}</div>`
            : '<div class="small muted">CTV chưa có ca nào trong đợt QC này.</div>'}</div>
        <div class="field"><label>Đánh giá</label><div class="seg" id="rf-rate">${Object.keys(PIP_RATING).map(k => `<button type="button" data-r="${k}" class="${r && r.rating === k ? 'active' : ''}">${k}</button>`).join('')}</div></div>
        <div class="field"><label>Nhận xét</label><textarea class="input" name="content" rows="6" placeholder="Điểm làm tốt, điểm cần cải thiện, ví dụ cụ thể… (dán ảnh chụp màn hình bằng Ctrl+V)">${esc(r ? r.content : '')}</textarea>
          <div id="rf-img"></div></div>
        <button class="btn btn-primary btn-block">${r ? 'Lưu' : 'Gửi nhận xét'}</button></form>`,
      onOpen(el, close) {
        const f = $('#rf', el);
        let rating = r ? r.rating : '';
        const pb = imagePaste($('#rf-img', el), f.content, r ? r.images : []);
        $('#rf-rate', el).onclick = e => {
          const b = e.target.closest('[data-r]'); if (!b) return;
          rating = rating === b.dataset.r ? '' : b.dataset.r;
          $$('#rf-rate button', el).forEach(x => x.classList.toggle('active', x.dataset.r === rating));
        };
        f.onsubmit = e => {
          e.preventDefault();
          run(e.submitter, async () => {
            if (!f.content.value.trim() && !pb.count()) throw new Error('Vui lòng nhập nhận xét');
            await api(`/admin/pip/${d.plan.id}/reviews`, { method: 'POST', body: { id: r && r.id, rating, content: f.content.value,
              schedule_ids: $$('input[name=sid]:checked', el).map(x => +x.value), images: pb.images(), keep_images: pb.keep() } });
            close(); toast(r ? 'Đã lưu nhận xét' : 'Đã gửi nhận xét — CTV sẽ thấy trên trang của mình'); after();
          });
        };
      },
    });
  };

  /* ----- kết thúc PIP */
  const closeForm = (d, after) => modal({
    title: `Kết thúc đợt QC · ${esc(d.plan.username)}`,
    body: `<form id="cf"><div class="field"><label>Kết quả</label><div class="seg" id="cf-st">
        <button type="button" data-s="passed">Đạt</button><button type="button" data-s="extended">Gia hạn</button><button type="button" data-s="failed">Không đạt</button></div></div>
      <div class="field"><label>Kết luận</label><textarea class="input" name="conclusion" rows="4" placeholder="Nhận xét tổng kết — CTV sẽ xem được">${esc(d.plan.conclusion || '')}</textarea></div>
      <p class="small muted">Chọn <b>Gia hạn</b> rồi tạo đợt mới nếu muốn QC tiếp.</p>
      <button class="btn btn-primary btn-block">Lưu kết quả</button></form>`,
    onOpen(el, close) {
      const f = $('#cf', el); let st = '';
      $('#cf-st', el).onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; st = b.dataset.s; $$('#cf-st button', el).forEach(x => x.classList.toggle('active', x === b)); };
      f.onsubmit = e => {
        e.preventDefault();
        run(e.submitter, async () => {
          if (!st) throw new Error('Vui lòng chọn kết quả');
          await api(`/admin/pip/${d.plan.id}/close`, { method: 'POST', body: { status: st, conclusion: f.conclusion.value } });
          close(); toast('Đã lưu kết quả'); after();
        });
      };
    },
  });

  /* ----- chi tiết 1 kế hoạch */
  const showDetail = async id => {
    v.innerHTML = loading();
    window.scrollTo(0, 0);
    const d = await api(`/admin/pip/${id}`), p = d.plan, today = todayStr();
    refreshSwapCount();
    const pending = d.shifts.filter(s => !s.reviewed && s.date <= today);
    const reload = () => showDetail(id);
    v.innerHTML = `<button class="btn btn-ghost btn-sm" id="back" style="margin-bottom:8px">${icon('chevL')} Danh sách QC CTV</button>` +
      pageHead(`${esc(p.name)} <span class="muted" style="font-weight:500;font-size:16px">${esc(p.username)}</span>`, '',
        `${pipStatusBadge(p.status)}<button class="btn" id="view-as">${icon('external')} Xem như CTV</button><button class="btn" id="edit-plan">Sửa thông tin</button>
         ${p.status === 'active' ? '<button class="btn" id="close-plan">Kết thúc đợt QC</button>' : '<button class="btn" id="reopen">Mở lại</button>'}
         <button class="btn btn-danger" id="del-plan">Xoá</button>`) + `
      <div class="pip-grid"><div>
        <div class="card card-pad" style="margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <h2 style="font-size:15px">Ca chưa nhận xét <span class="badge ${pending.length ? 'amber' : 'green'}">${pending.length}</span></h2>
            <div class="actions"><button class="btn btn-sm" id="rev-general">Nhận xét chung</button><button class="btn btn-sm btn-primary" id="rev-sel" ${pending.length ? '' : 'disabled'}>${icon('plus')} Nhận xét ca đã chọn</button></div></div>
          ${pending.length ? `<div class="pip-shift-list" id="pend">${pending.map(s => `<label><input type="checkbox" value="${s.id}"><span>${esc(s.label)}</span></label>`).join('')}</div>
            <div class="small muted" style="margin-top:6px">Tick 1 ca hoặc gộp 3–4 ca rồi nhận xét một lần.</div>`
            : `<div class="small muted">${d.shifts.length ? 'Đã nhận xét hết các ca đã làm.' : 'CTV chưa có ca nào trong đợt QC này.'}</div>`}
        </div>
        <h2 style="font-size:15px;margin:4px 0 10px">Nhận xét &amp; phản hồi (${d.reviews.length})</h2>
        <div id="reviews">${d.reviews.length ? d.reviews.map(r => pipReviewCard({ ...r, unread: !!(r.last_ctv_at && (!r.admin_seen_at || r.last_ctv_at > r.admin_seen_at)) }, { admin: true, me: App.user.id })).join('')
          : `<div class="card">${emptyState('Chưa có nhận xét nào')}</div>`}</div>
      </div>
      <div class="pip-side">
        <div class="card card-pad"><h2 style="font-size:15px;margin-bottom:10px">Thông tin đợt QC</h2><dl class="pip-dl">
          <dt>Thời gian</dt><dd>${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}${p.status === 'active' ? `<div class="pip-progress"><i style="width:${pct(p)}%"></i></div>` : ''}</dd>
          <dt>Phụ trách</dt><dd>${esc(p.owner || '—')}</dd>
          <dt>Lý do</dt><dd>${esc(p.reason || '—')}</dd>
          <dt>Mục tiêu</dt><dd style="white-space:normal">${pipGoals(p.goals)}</dd>
          ${p.status !== 'active' ? `<dt>Kết luận</dt><dd>${esc(p.conclusion || '—')}</dd>` : ''}</dl></div>
        <div class="card card-pad"><h2 style="font-size:15px;margin-bottom:10px">Lỗi QC trong kỳ <span class="badge ${d.qc.length ? 'red' : ''}">${d.qc.length}</span></h2>
          ${d.qc.length ? d.qc.map(q => `<div style="padding:6px 0;border-bottom:1px solid var(--border)"><div class="small muted">${fmtDate(q.date)}${q.amount ? ` · <span class="minus">−${money(q.amount)}</span>` : ''}</div><div class="pip-text" style="margin:2px 0">${esc(q.error || '—')}</div></div>`).join('')
            : '<div class="small muted">Không có lỗi QC trong thời gian này.</div>'}</div>
        ${d.history.length ? `<div class="card card-pad"><h2 style="font-size:15px;margin-bottom:10px">Các đợt QC khác</h2>
          ${d.history.map(h => `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0"><a href="#qcctv" data-hist="${h.id}">${fmtDate(h.start_date)} → ${fmtDate(h.end_date)}</a>${pipStatusBadge(h.status)}</div>`).join('')}</div>` : ''}
      </div></div>`;
    $('#back').onclick = showList;
    $('#edit-plan').onclick = () => planForm(p, reload);
    $('#view-as').onclick = () => viewAsCTV(p.user_id);
    $('#close-plan') && ($('#close-plan').onclick = () => closeForm(d, reload));
    $('#reopen') && ($('#reopen').onclick = () => run($('#reopen'), async () => { await api(`/admin/pip/${id}/close`, { method: 'POST', body: { status: 'active' } }); reload(); }));
    $('#del-plan').onclick = async () => {
      if (!(await confirmDialog('Xoá đợt QC này?', 'Toàn bộ nhận xét, phản hồi và ảnh của đợt này sẽ bị xoá.', 'Xoá', true))) return;
      run(null, async () => { await api(`/admin/pip/${id}`, { method: 'DELETE' }); toast('Đã xoá'); showList(); });
    };
    $('#rev-sel').onclick = () => {
      const ids = $$('#pend input:checked').map(x => +x.value);
      if (!ids.length) return toast('Tick chọn ít nhất 1 ca', 'error');
      reviewForm(d, null, ids, reload);
    };
    $('#rev-general').onclick = () => reviewForm(d, null, [], reload);
    $$('[data-hist]').forEach(a => a.onclick = e => { e.preventDefault(); showDetail(+a.dataset.hist); });
    const rv = $('#reviews');
    $$('[data-edit-r]', rv).forEach(b => b.onclick = () => reviewForm(d, d.reviews.find(r => r.id === +b.dataset.editR), [], reload));
    $$('[data-del-r]', rv).forEach(b => b.onclick = async () => {
      if (!(await confirmDialog('Xoá nhận xét này?', 'Phản hồi của CTV và ảnh kèm theo cũng bị xoá.', 'Xoá', true))) return;
      run(null, async () => { await api(`/admin/pip/reviews/${b.dataset.delR}`, { method: 'DELETE' }); reload(); });
    });
    bindPipThreads(rv, reload);
  };

  showList();
}

/* sub admin: xem Document đúng như CTV thấy — nhúng trang Document của CTV (ẩn menu bên đó) */
/* Lương chuyên viên (mục riêng, tổng hợp cuối tháng): giờ Sáng / Chiều / Tối tự tính từ Lịch trực chuyên viên
   (giờ trong ngoặc nếu có, không thì 2h/ca) — admin sửa được từng ô rồi lưu; Thành tiền = tổng giờ × 25.000đ */
async function aDutyPay(v) {
  let ym = ymOf(new Date()), rows = [], saved = {};
  const canEdit = App.user.role === 'admin';
  v.innerHTML = pageHead('Lương CV (chuyên viên)', `Tổng hợp cuối tháng từ Lịch trực chuyên viên · đơn giá ${money(DUTY_RATE)}/giờ.`,
    `<button class="btn" id="dp-csv">${icon('download') || ''} Xuất CSV</button>${canEdit ? '<button class="btn btn-primary" id="dp-save">Lưu bảng lương</button>' : ''}`) + `
    <div class="filters"><select class="input" id="dp-ym" style="width:auto">${monthOptions(ym, -12, 2)}</select><span class="small muted" id="dp-meta"></span></div>
    <div id="dp-body">${loading()}</div>
    <p class="small muted" style="margin-top:8px">Giờ tự tính: khung giờ ghi trong ngoặc ("18-20h" = 2h, "3 tiếng" = 3h), không ghi thì ${DUTY_HOURS}h/ca; ca Tối trống tính cho ${DUTY_DEFAULT_TOI}. Ô sửa tay có nền vàng — bấm "Lưu bảng lương" để giữ; "↺" trả về số tự tính. Sửa ca ở Lịch trực chuyên viên thì bảng lương tự cập nhật (ô sửa tay của ca đó cũng theo lịch mới).</p>`;
  const f1 = x => Math.round(x * 100) / 100;
  // số sửa tay: {v, base}; base khác số tự tính hiện tại (lịch trực đã đổi) → bỏ, theo lịch
  const ov = (p, sh) => { const x = saved[p.key] && saved[p.key][sh]; if (x == null) return null;
    return typeof x === 'object' ? (x.base == null || x.base === f1(p[sh]) ? x.v : null) : x; };
  const val = (p, sh) => { const o = ov(p, sh); return o != null ? o : f1(p[sh]); };
  const hasOv = p => DUTY_SHIFTS.some(sh => ov(p, sh) != null && +ov(p, sh) !== f1(p[sh]));
  const tot = p => f1(DUTY_SHIFTS.reduce((a, sh) => a + (+val(p, sh) || 0), 0));
  const paint = () => {
    const body = $('#dp-body', v);
    if (!rows.length) { body.innerHTML = `<div class="card">${emptyState('Tháng này chưa có lịch trực chuyên viên — dán lịch ở mục Lịch trực chuyên viên')}</div>`; return; }
    const sumH = rows.reduce((a, p) => a + tot(p), 0);
    body.innerHTML = `<div class="card"><div class="table-wrap"><table class="table rtable dp-tbl"><thead><tr><th>Nhân sự</th>${DUTY_SHIFTS.map(sh => `<th>${sh}</th>`).join('')}<th>Tổng giờ</th><th>Thành tiền (VNĐ)</th><th>Chi tiết</th></tr></thead><tbody>
      ${rows.map(p => `<tr data-k="${esc(p.key)}"><td data-l="Nhân sự"><b>${esc(p.name)}</b></td>
        ${DUTY_SHIFTS.map(sh => { const ed = ov(p, sh) != null && +ov(p, sh) !== f1(p[sh]);
          return `<td data-l="${sh}">${canEdit ? `<input class="input dp-h ${ed ? 'dp-ed' : ''}" type="number" step="0.25" min="0" data-sh="${sh}" value="${val(p, sh)}" title="Tự tính: ${f1(p[sh])}h">` : val(p, sh)}</td>`; }).join('')}
        <td data-l="Tổng giờ"><b class="dp-t">${tot(p)}</b></td><td data-l="Thành tiền"><b class="c-red dp-m">${money(tot(p) * DUTY_RATE)}</b></td>
        <td data-l="Chi tiết"><details><summary class="small">${p.ca} ca</summary><div class="small muted">${p.list.map(esc).join('<br>')}</div></details>${canEdit && hasOv(p) ? ' <button class="btn btn-sm btn-ghost" data-reset title="Trả về số tự tính">↺</button>' : ''}</td></tr>`).join('')}
      </tbody><tfoot><tr><th>Tổng</th><th></th><th></th><th></th><th id="dp-th">${f1(sumH)}</th><th id="dp-tm">${money(sumH * DUTY_RATE)}</th><th></th></tr></tfoot></table></div></div>`;
  };
  const load = async () => {
    $('#dp-body', v).innerHTML = loading();
    const [y, m] = ym.split('-').map(Number), n = new Date(y, m, 0).getDate();
    const [r, s] = await Promise.all([api('/duty-spec', { query: { start: ym + '-01', days: n } }), api('/admin/duty-pay', { query: { ym } })]);
    saved = s.data || {};
    rows = dutyMonthSummary(r.days, ym);
    Object.keys(saved).forEach(k => { if (!rows.some(p => p.key === k)) rows.push({ key: k, name: saved[k].name || k, 'Sáng': 0, 'Chiều': 0, 'Tối': 0, ca: 0, list: ['(thêm tay)'] }); });
    rows = rows.filter(p => p.ca || DUTY_SHIFTS.some(sh => +val(p, sh)));   // người đã bỏ khỏi lịch + số sửa tay đã cũ → ẩn
    $('#dp-meta', v).textContent = s.updated_at ? `Đã lưu ${fmtDate(s.updated_at.slice(0, 10))} ${s.updated_at.slice(11, 16)}${s.updated_by ? ' · ' + s.updated_by : ''}` : 'Chưa lưu — đang hiện số tự tính';
    paint();
  };
  $('#dp-ym', v).onchange = e => { ym = e.target.value; load(); };
  $('#dp-body', v).addEventListener('input', e => {
    const inp = e.target.closest('.dp-h'); if (!inp) return;
    const tr = inp.closest('tr'), p = rows.find(x => x.key === tr.dataset.k);
    const sh = inp.dataset.sh, nv = inp.value === '' ? 0 : +inp.value, row = (saved[p.key] ||= { name: p.name });
    if (nv === f1(p[sh])) delete row[sh]; else row[sh] = { v: nv, base: f1(p[sh]) };
    inp.classList.toggle('dp-ed', +inp.value !== f1(p[inp.dataset.sh]));
    $('.dp-t', tr).textContent = tot(p); $('.dp-m', tr).textContent = money(tot(p) * DUTY_RATE);
    const sumH = rows.reduce((a, q) => a + tot(q), 0);
    $('#dp-th', v).textContent = f1(sumH); $('#dp-tm', v).textContent = money(sumH * DUTY_RATE);
  });
  $('#dp-body', v).addEventListener('click', e => {
    if (!e.target.closest('[data-reset]')) return;
    delete saved[e.target.closest('tr').dataset.k]; paint();
  });
  $('#dp-save', v) && ($('#dp-save', v).onclick = e => run(e.currentTarget, async () => {
    const data = {};
    // chỉ lưu ô sửa tay (khác số tự tính) — còn lại luôn tính theo Lịch trực
    rows.forEach(p => DUTY_SHIFTS.forEach(sh => { const o = ov(p, sh); if (o != null && +o !== f1(p[sh])) (data[p.key] ||= { name: p.name })[sh] = { v: +o, base: f1(p[sh]) }; }));
    await api('/admin/duty-pay', { method: 'POST', body: { ym, data } });
    toast(`Đã lưu lương chuyên viên ${fmtYM(ym)}`); load();
  }));
  $('#dp-csv', v).onclick = () => downloadCSV(`luong-chuyen-vien-${ym}.csv`, ['Nhân sự', 'Sáng', 'Chiều', 'Tối', 'Tổng giờ', 'Thành tiền (VNĐ)'],
    rows.map(p => [p.name, ...DUTY_SHIFTS.map(sh => val(p, sh)), tot(p), tot(p) * DUTY_RATE]));
  load().catch(e => { $('#dp-body', v).innerHTML = `<div class="card">${emptyState(e.message)}</div>`; });
}

/* Lịch trực chuyên viên: admin dán từ Google Sheet (sub admin chỉ xem) */
function aDuty(v) {
  v.innerHTML = pageHead('Lịch trực chuyên viên', 'Dán (Ctrl+V) lịch trực chuyên viên từ Google Sheet. CTV thấy ở Lịch team (hàng Chuyên viên đầu tiên, tô màu). Ca Tối trống = AnhTTM2. Lương tính ở Bảng lương → tab Lương CV.') + '<div id="duty"></div>';
  dutySpecView($('#duty', v), { canImport: ['admin', 'subadmin'].includes(App.user.role) });
}

/* Tra cứu Admin ICL: admin có thêm tab "Cấp quyền" — chọn tài khoản nào được dùng (đang thử nghiệm, chưa mở cho tất cả) */
async function aICL(v) {
  if (App.user.role !== 'admin') return aDocsAsCTV(v, 'hv');
  let t = store.get('icl_admin_tab') === 'perm' ? 'perm' : 'look';
  v.innerHTML = pageHead('Tra cứu Admin ICL', 'Tra cứu HV / GV trực tiếp từ Admin ICL. Chỉ admin và các tài khoản được cấp quyền mới thấy mục này.') + `
    <div class="doc-tabs" id="icl-at"><button data-t="look">Tra cứu</button><button data-t="perm">Cấp quyền</button></div><div id="icl-ab"></div>`;
  const body = $('#icl-ab', v);
  const show = () => {
    $$('#icl-at [data-t]', v).forEach(b => b.classList.toggle('active', b.dataset.t === t));
    v.classList.remove('content-embed');
    if (t === 'look') {
      store.set('ctv_token_ctv', store.get(TOKEN_KEY));
      body.innerHTML = `<iframe class="embed-ctv icl-embed" src="/ctv?embed=1#hv" title="Tra cứu Admin ICL"></iframe>`;
    } else perm();
  };
  const perm = async () => {
    body.innerHTML = `<div class="card">${loading(4)}</div>`;
    let list;
    try { list = await api('/admin/icl-access'); } catch (e) { body.innerHTML = `<div class="card">${emptyState(e.message)}</div>`; return; }
    const sel = new Set(list.filter(r => r.granted).map(r => r.id));
    let q = '', onlyOn = false;
    body.innerHTML = `<div class="card card-pad">
      <div class="icl-perm-h"><div class="search" style="flex:1">${icon('search')}<input class="input full" id="ip-q" placeholder="Tìm tên, tên đăng nhập, team…" autocomplete="off"></div>
        <label class="small"><input type="checkbox" id="ip-on"> Chỉ hiện người đã cấp</label>
        <span class="small muted" id="ip-n"></span><button class="btn btn-primary" id="ip-save">${icon('check')} Lưu quyền</button></div>
      <p class="small muted" style="margin:8px 0 12px">Tài khoản <b>admin</b> luôn có quyền. Người được cấp sẽ thấy mục <b>Tra cứu Admin ICL</b> ở trang CTV (sub admin thấy cả ở trang Quản trị) sau khi tải lại trang.</p>
      <div id="ip-list"></div></div>`;
    const fold = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const paint = () => {
      const ws = fold(q).split(/\s+/).filter(Boolean);
      const rows = list.filter(r => (!onlyOn || sel.has(r.id)) && ws.every(w => fold(`${r.name} ${r.username} ${r.team} ${r.role}`).includes(w)));
      $('#ip-n', body).textContent = `Đã chọn ${sel.size} tài khoản`;
      dataTable($('#ip-list', body), rows, [
        { label: '<input type="checkbox" id="ip-all" title="Chọn tất cả đang hiện">', render: r => `<input type="checkbox" data-id="${r.id}" ${sel.has(r.id) ? 'checked' : ''}>` },
        { label: 'Tài khoản', render: r => `<b>${esc(r.name)}</b><div class="small muted">${esc(r.username)}</div>` },
        { label: 'Vai trò', render: r => r.role === 'subadmin' ? '<span class="badge blue">Sub admin</span>' : '<span class="badge">CTV</span>' },
        { label: 'Team', render: r => esc(r.team || '—') },
        { label: 'Trạng thái', render: r => r.active ? '<span class="badge green">Đang hoạt động</span>' : '<span class="badge">Đã khoá</span>' },
      ], { pageSize: 50, empty: 'Không có tài khoản nào' });
      const all = $('#ip-all', body);
      if (all) {
        all.checked = rows.length && rows.every(r => sel.has(r.id));
        all.onchange = () => { rows.forEach(r => all.checked ? sel.add(r.id) : sel.delete(r.id)); paint(); };
      }
    };
    $('#ip-list', body).onchange = e => { const c = e.target.closest('[data-id]'); if (!c) return; c.checked ? sel.add(+c.dataset.id) : sel.delete(+c.dataset.id); $('#ip-n', body).textContent = `Đã chọn ${sel.size} tài khoản`; };
    $('#ip-q', body).oninput = e => { q = e.target.value; paint(); };
    $('#ip-on', body).onchange = e => { onlyOn = e.target.checked; paint(); };
    $('#ip-save', body).onclick = e => run(e.currentTarget, async () => {
      const r = await api('/admin/icl-access', { method: 'PUT', body: { ids: [...sel] } });
      list.forEach(x => { x.granted = sel.has(x.id); });
      toast(`Đã lưu: ${r.count} tài khoản được Tra cứu Admin ICL`);
    });
    paint();
  };
  $('#icl-at', v).onclick = e => { const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === t) return; t = b.dataset.t; store.set('icl_admin_tab', t); show(); };
  show();
}

function aDocsAsCTV(v, page = 'docs') {
  store.set('ctv_token_ctv', store.get(TOKEN_KEY));   // dùng chung phiên như nút "Xem trang CTV"
  v.innerHTML = `<iframe class="embed-ctv" src="/ctv?embed=1#${page}" title="${page}"></iframe>`;
  v.classList.add('content-embed');
  App.cleanup.push(() => v.classList.remove('content-embed'));
}

/* =========================================================
   Bot Zalo OA — tự gửi tin đầu hội thoại (SLA tin đầu < 5 phút)
   ========================================================= */
const secText = x => x == null ? '—' : x < 60 ? `${x} giây` : `${Math.floor(x / 60)} phút${x % 60 ? ' ' + (x % 60) + ' giây' : ''}`;
const ZALO_STATUS = {
  bot_sent: ['green', 'Bot đã gửi'], agent_first: ['blue', 'TVV trả lời trước bot'], control: ['', 'Nhóm đối chứng'],
  pending: ['amber', 'Đang chờ'], checking: ['amber', 'Đang xem lịch sử'], continued: ['', 'Đang chat dở, bot bỏ qua'], sending: ['amber', 'Đang gửi'], error: ['red', 'Lỗi gửi'],
};
const ZALO_KIND = { ask: 'xin thông tin', ack: 'xác nhận', off: 'ngoài giờ' };

const ZALO_TABS = [['inbox', 'Hộp thư'], ['stats', 'Thống kê'], ['quick', 'Chat nhanh'], ['tags', 'Thẻ'], ['settings', 'Cài đặt']];
/* Hộp thư Zalo: ghi âm phát ngay, video xem ngay, tệp có link tải (link Zalo, có thể hết hạn sau một thời gian) */
function ziMedia(m) {
  if (!m || m.k === 'image' || !/^https:\/\//.test(m.url || '')) return '';
  const u = esc0(m.url), dl = `<a class="small" href="${u}" target="_blank" rel="noopener noreferrer">${icon('download') || ''} Tải về</a>`;
  if (m.k === 'audio') return `<div class="zi-media"><span class="small muted">🎤 Ghi âm</span><audio controls preload="none" src="${u}"></audio>${dl}</div>`;
  if (m.k === 'video') return `<div class="zi-media"><video controls preload="none" src="${u}"${m.thumb ? ` poster="${esc0(m.thumb)}"` : ''}></video>${dl}</div>`;
  return `<div class="zi-media"><a href="${u}" target="_blank" rel="noopener noreferrer">📎 ${esc(m.name || 'Tệp đính kèm')}</a>${m.size ? ` <span class="small muted">${esc(m.size)}</span>` : ''}</div>`;
}

async function aZalo(v) {
  let days = 7, live = null, tab = store.get('zalo_tab') || 'inbox';
  /* tự cập nhật số liệu / tin mới / sự kiện mỗi 10 giây (không đụng form đang sửa); tab ẩn thì nghỉ */
  const timer = setInterval(() => { if (!document.hidden && live) live().catch(() => {}); }, 10000);
  App.cleanup.push(() => clearInterval(timer));
  v.innerHTML = pageHead('Bot Zalo OA', 'Tự gửi tin đầu tiên khi phụ huynh mở hội thoại mới, để giữ SLA tin đầu dưới 5 phút. Đo thời gian phản hồi trước/sau khi bật.') + `<div id="zb">${loading(6)}</div>`;
  const load = async () => {
    const d = await api('/admin/zalo', { query: { days } });
    const c = d.cfg;
    const isAdmin = App.user.role === 'admin';
    const pct = (a, b) => b ? Math.round(a * 100 / b) + '%' : '—';
    const sumCard = (title, s, note) => `<div class="card card-pad"><h2 style="margin:0 0 4px">${title}</h2><div class="small muted" style="margin-bottom:12px">${note}</div>
      <div class="stats" style="margin:0">
        <div class="stat"><div class="label">Hội thoại</div><div class="value">${s.n}</div></div>
        <div class="stat"><div class="label">Tin đầu (bot hoặc TVV) ≤ 5 phút</div><div class="value">${pct(s.first_in_sla, s.n)}</div><div class="small muted">trung vị ${secText(s.first_median_s)}</div></div>
        <div class="stat"><div class="label">TVV trả lời ≤ 5 phút</div><div class="value">${pct(s.agent_in_sla, s.n)}</div><div class="small muted">trung vị ${secText(s.agent_median_s)}</div></div>
        <div class="stat"><div class="label">Bot đã gửi</div><div class="value">${s.bot_sent}</div></div>
      </div></div>`;
    const modes = [['off', 'Tắt'], ['measure', 'Chỉ đo (bot không gửi): lấy số liệu nền'], ['ab', 'A/B: bot gửi cho 1/2 số phụ huynh để so sánh'], ['all', 'Bật (gửi tin)']];
    $('#zb').innerHTML = `
      <div class="filters"><div class="seg" id="ztab">${ZALO_TABS.map(([k, l]) => `<button type="button" data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div>
        <span class="small muted" id="zlive" style="margin-left:auto">Tự cập nhật 10 giây/lần</span></div>
      <section data-zt="inbox">
        <div class="zinbox card" id="zinbox">
          <aside class="zi-side">
            <div class="zi-tools">
              <div style="display:flex;gap:6px">
                <div class="search" style="flex:1;min-width:0">${icon('search')}<input class="input" id="zin-q" placeholder="Tìm tên, SĐT, nội dung…"></div>
                <select class="input" id="zin-oa" style="width:118px;flex-shrink:0"><option value="">Mọi OA</option>${d.oas.map(o => `<option value="${esc0(o.id)}">${esc(o.name)}</option>`).join('')}</select>
              </div>
              <select class="input" id="zin-tag"></select>
              <div class="seg zi-filter" id="zin-f"><button type="button" data-f="all" class="active">Tất cả</button><button type="button" data-f="wait">Chờ trả lời <span class="n" id="zin-nw"></span></button><button type="button" data-f="done">Đã trả lời</button></div>
            </div>
            <div class="zi-list" id="zin"></div>
          </aside>
          <div class="zi-main" id="zthread"></div>
        </div>
        <div class="small muted" style="margin-top:8px">Hộp thư giữ ${'1.500'} tin gần nhất (PH, bot và TVV trả lời trên CRM) nhận qua webhook, kể cả khi bot tắt. Mở 1 hội thoại → tải thêm tối đa 50 tin cũ từ Zalo.</div>
      </section>
      <section data-zt="stats">
      <div class="filters"><select class="input" id="zdays">${[1, 7, 14, 30, 90].map(n => `<option value="${n}" ${n === days ? 'selected' : ''}>${n} ngày gần nhất</option>`).join('')}</select>
        <button class="btn" id="zreload">${icon('refresh')} Làm mới</button></div>
      <div class="grid-2" id="zsum"></div>
      <div class="card"><div class="card-head"><h2>Hội thoại gần đây</h2></div><div id="zrec"></div></div>
      <div class="card"><div class="card-head"><h2>Sự kiện (từ lúc server khởi động)</h2></div><div id="zev"></div></div>
      </section>
      <section data-zt="quick">
      <div class="card"><div class="card-head"><h2>Chat nhanh &amp; từ khoá</h2><button class="btn btn-primary btn-sm" id="qadd">${icon('plus')} Thêm chat nhanh</button></div>
        <div class="card-pad small muted" style="padding-top:0">Tin PH khớp từ khoá → bot gửi nội dung chat nhanh đó. Khớp linh hoạt: không phân biệt dấu / hoa thường, hiểu viết tắt (k, ko, hong → không; dc → được; gv → giáo viên…), các chữ không cần liền nhau hay đúng thứ tự (cách nhau tối đa 3 chữ). Tin đầu khớp từ khoá thì gửi chat nhanh thay câu chào chung. Tin sau chỉ gửi khi TVV chưa vào trả lời; mỗi mẫu 1 lần/hội thoại, tối đa 3 tin tự động. Nhiều mẫu cùng khớp thì lấy mẫu đứng trên.</div>
        <div id="qlist"></div>
        <div class="card-pad" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid var(--border)">
          <input class="input" id="qtest" placeholder="Thử: gõ một tin PH hay nhắn, vd. “cho mình hỏi học phí khoá IELTS”" style="flex:1;min-width:220px">
          <button class="btn" id="qtestb">${icon('search')} Thử khớp</button>
          <div id="qtestr" class="small" style="flex-basis:100%"></div>
        </div></div>
      </section>
      <section data-zt="tags">
      <div class="card"><div class="card-head"><h2>Thẻ hội thoại &amp; từ khoá</h2><button class="btn btn-sm" id="tadd">${icon('plus')} Thêm thẻ</button><button class="btn btn-primary btn-sm" id="tsave">${icon('check')} Lưu thẻ</button></div>
        <div class="card-pad small muted" style="padding-top:0">Mỗi tin PH gửi đến được dò từ khoá (khớp linh hoạt như chat nhanh: không dấu, hiểu viết tắt) → hội thoại được gắn thẻ, hiện ở Hộp thư và lọc được. Chạy cả khi bot tắt. Tư vấn viên sửa thẻ tay được trong khung chat.</div>
        <div class="card-pad zt-opts">
          <label><input type="checkbox" id="t-on" ${c.tag_on !== false ? 'checked' : ''}> Tự gắn thẻ theo từ khoá</label>
          <label>Không khớp thẻ nào → gắn thẻ <input class="input" id="t-def" value="${esc0(c.tag_default ?? 'Khác')}" style="width:110px;display:inline-block;padding:4px 8px" placeholder="(không gắn)"></label>
          <label title="Gắn thẻ cùng tên lên Zalo OA (Quản lý OA → Khách hàng). CRM có hiện thẻ này hay không cần thử."><input type="checkbox" id="t-zalo" ${c.tag_zalo ? 'checked' : ''}> Gắn thẻ lên Zalo OA luôn <span class="badge amber">thử nghiệm</span></label>
        </div>
        <div id="tlist"></div>
        <div class="card-pad" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid var(--border)">
          <input class="input" id="ttest" placeholder="Thử: gõ một tin PH, vd. “con không vào được lớp zoom”" style="flex:1;min-width:220px">
          <button class="btn" id="ttestb">${icon('search')} Thử gắn thẻ</button>
          <div id="ttestr" class="small" style="flex-basis:100%"></div>
        </div></div>
      </section>
      <section data-zt="settings">
      <div class="grid-2">
        <form class="card card-pad" id="zcfg">
          <h2 style="margin-top:0">Cài đặt bot</h2>
          <div class="field"><label>Chế độ</label><select class="input" name="mode">
            ${modes.map(([k, l]) => `<option value="${k}" ${c.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <div class="small" id="zmode-hint" style="margin-top:6px"></div></div>
          <div class="field" style="padding:12px;border:1px solid var(--border);border-radius:10px">
            <label style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" name="test_only" ${c.test_only ? 'checked' : ''}> Chế độ thử: chỉ trả lời user trong danh sách dưới</label>
            <div id="ztu" style="margin-top:8px"></div>
            <div class="small muted" style="margin-top:6px">Thêm user: nhắn vào OA từ Zalo của bạn một câu dễ nhận (vd. “test bot 123”), rồi mở hội thoại đó ở tab <b>Hộp thư</b> và bấm “Thêm vào danh sách thử”.</div>
          </div>
          <div class="field"><label>Chờ trước khi gửi (giây)</label><input class="input" type="number" name="delay_s" min="0" max="240" value="${c.delay_s}"><div class="small muted">Gom các tin PH gửi liền nhau; nếu TVV trả lời trong lúc chờ thì bot không gửi.</div></div>
          <div class="field"><label>Tính là hội thoại mới khi PH im lặng quá (phút)</label><input class="input" type="number" name="gap_min" min="10" value="${c.gap_min}"></div>
          <div class="grid-2" style="gap:12px">
            <div class="field"><label>Xem lại tin PH trong (ngày)</label><input class="input" type="number" name="history_days" min="0" max="7" value="${c.history_days ?? 3}"><div class="small muted">Tin đầu chưa có SĐT / email / mã HV → bot xem tin PH đã nhắn trong chừng này ngày; đã gửi rồi thì dùng mẫu xác nhận, không hỏi lại. 0 = tắt.</div></div>
            <div class="field"><label>Mã học viên bắt đầu bằng</label><input class="input" name="code_prefixes" value="${esc0(c.code_prefixes || '')}" placeholder="VD: HV, SPW"><div class="small muted">Để nhận mã đứng một mình (vd. “HV12345”). Câu kiểu “mã HV 12345”, “mã học viên: ABC123” luôn được nhận.</div></div>
          </div>
          <div class="field"><label>Giờ làm việc</label><input class="input" name="hours" value="${esc(c.hours)}" placeholder="08:30-22:00"><div class="small muted">Ngoài giờ dùng mẫu “Ngoài giờ”. Để trống = cả ngày.</div></div>
          <div class="field"><label>Mẫu 1: PH chưa gửi SĐT / email (xin thông tin)</label><textarea class="input" name="tpl_ask" rows="6">${esc0(c.tpl_ask)}</textarea></div>
          <div class="field" style="padding:12px;border:1px solid var(--border);border-radius:10px">
            <label style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" name="kw_ask" ${c.kw_ask !== false ? 'checked' : ''}> Chat nhanh: PH chưa gửi SĐT / mã HV thì xin thông tin trước</label>
            <textarea class="input" name="tpl_kw_ask" rows="2" style="margin-top:8px">${esc0(c.tpl_kw_ask || '')}</textarea>
            <div class="small muted" style="margin-top:4px">Gửi chung 1 tin: câu này đứng đầu, nội dung chat nhanh ở dòng dưới. Chat nhanh nào đã tự xin SĐT / mã HV thì không ghép.</div>
          </div>
          <div class="field"><label>Mẫu 2: PH đã có SĐT / email (chỉ xác nhận)</label><textarea class="input" name="tpl_ack" rows="3">${esc0(c.tpl_ack)}</textarea></div>
          <div class="field"><label>Mẫu 3: Ngoài giờ ({hours} = giờ làm việc)</label><textarea class="input" name="tpl_off" rows="4">${esc0(c.tpl_off)}</textarea></div>
          <button class="btn btn-primary">${icon('check')} Lưu cài đặt</button>
        </form>
        <div>
          <div class="card card-pad"><h2 style="margin-top:0">OA đã kết nối</h2>
            ${d.oas.length ? d.oas.map(o => `<label style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
                <input type="checkbox" data-oa="${esc0(o.id)}" ${o.on ? 'checked' : ''}> <span style="flex:1"><b>${esc(o.name)}</b><br><span class="small muted">${esc(o.id)}</span></span>
                ${isAdmin ? `<button type="button" class="btn btn-sm btn-ghost" data-unlink="${esc0(o.id)}">Ngắt</button>` : ''}</label>`).join('') + '<div class="small muted" style="margin-top:8px">Tick OA nào thì bot chạy trên OA đó (rồi bấm Lưu cài đặt). Nên thử 1 OA trước.</div>'
              : emptyState('Chưa kết nối OA nào')}
            ${isAdmin ? `<button type="button" class="btn" id="zconnect" style="margin-top:12px">${icon('plus')} Kết nối OA</button>
            <div class="small muted" style="margin-top:6px">Đăng nhập Zalo của admin OA, chọn OA rồi bấm Cho phép. Làm lại cho từng OA.</div>` : '<div class="small muted" style="margin-top:8px">Kết nối / ngắt OA: chỉ tài khoản admin.</div>'}
          </div>
          <form class="card card-pad" id="zapp" ${isAdmin ? '' : 'hidden'}><h2 style="margin-top:0">App Zalo (developers.zalo.me)</h2>
            <div class="field"><label>App ID</label><input class="input" name="app_id" value="${esc0(d.app_id)}"></div>
            <div class="field"><label>Secret Key của app</label><input class="input" name="app_secret" type="password" autocomplete="off" placeholder="${d.has_secret ? '******** (đã lưu)' : ''}"></div>
            <div class="field"><label>OA Secret Key (mục Webhook, để kiểm chữ ký)</label><input class="input" name="webhook_secret" type="password" autocomplete="off" placeholder="${d.has_webhook_secret ? '******** (đã lưu)' : 'Chưa nhập: webhook không được kiểm chữ ký'}"></div>
            <div class="field"><label>Mã xác thực domain</label><input class="input" name="verify" value="${esc0(d.verify)}"><div class="small muted">Trang xác thực sẽ có ở ${esc(location.origin)}/zalo_verifier<b>MÃ</b>.html</div></div>
            <div class="small" style="margin-bottom:12px;word-break:break-all">Webhook URL: <code>${esc(d.webhook_url)}</code><br>Callback URL (OAuth): <code>${esc(d.callback_url)}</code></div>
            <button class="btn">${icon('check')} Lưu app</button>
          </form>
        </div>
      </div>
      </section>`;
    const showTab = t => {
      tab = t; store.set('zalo_tab', t);
      $$('#ztab button').forEach(b => b.classList.toggle('active', b.dataset.t === t));
      $$('#zb [data-zt]').forEach(x => { x.hidden = x.dataset.zt !== t; });
    };
    showTab(tab);
    $('#ztab').onclick = e => { const b = e.target.closest('[data-t]'); if (b) showTab(b.dataset.t); };
    const oaName = id => (d.oas.find(o => o.id === id) || {}).name || id || '';
    const hm = t => `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const paintSum = () => { $('#zsum').innerHTML = sumCard('Có bot', d.summary.bot, 'Hội thoại bot được phép gửi tin đầu') + sumCard('Không bot (đối chứng)', d.summary.control, 'Chế độ A/B hoặc Chỉ đo: bot không gửi, chỉ ghi thời gian TVV trả lời'); };
    const paintLive = () => {
    paintSum();
    dataTable($('#zrec'), d.recent, [
      { label: 'Lúc PH nhắn', render: r => { const t = new Date(r.start * 1000); return `${fmtDate(ymd(t))} ${hm(t)}`; } },
      { label: 'OA / PH', render: r => `${esc(oaName(r.oa))}<br><span class="small muted">${esc(r.user)}</span>` },
      { label: 'Tin đầu của PH', render: r => `<span class="small">${esc(r.msg || '(ảnh / sticker)')}</span>` },
      { label: 'Bot gửi sau', render: r => r.bot_s != null ? `${secText(r.bot_s)}<br><span class="small muted">${r.bot_kind === 'kw' ? '' : ZALO_KIND[r.bot_kind] || ''}${r.info === 'hist' ? ' · thấy TT trong lịch sử' : ''}</span>${(r.kw || []).map(t => ` <span class="badge accent">${esc(t)}</span>`).join('')}` : '—' },
      { label: 'TVV trả lời sau', render: r => r.agent_s != null ? (r.agent_s > 300 ? `<span class="badge red">${secText(r.agent_s)}</span>` : secText(r.agent_s)) : '—' },
      { label: 'Trạng thái', render: r => { const [b, l] = ZALO_STATUS[r.status] || ['', r.status]; return `<span class="badge ${b}">${l}</span>`; } },
    ], { pageSize: 20, empty: 'Chưa có hội thoại' });
    $('#zev').innerHTML = d.events.length ? `<div style="padding:8px 20px">${d.events.map(e => `<div class="small" style="padding:4px 0">${hm(new Date(e.at * 1000))} · <b>${esc(e.kind)}</b> ${esc(e.user)} <span class="muted">${esc(e.note)}</span></div>`).join('')}</div>` : emptyState('Chưa có sự kiện');
    };
    paintLive();

    /* ---- user thử + tin mới nhận ---- */
    let testUsers = (c.test_users || []).slice();
    const tuKey = (oa, uid) => testUsers.some(t => t.uid === uid && (!t.oa || t.oa === oa));
    const saveTU = (btn, msg) => run(btn, async () => {
      await api('/admin/zalo', { method: 'POST', body: { test_users: testUsers } }); c.test_users = testUsers.slice();
      toast(msg); paintTU(); paintInbox(); return true;
    });
    let paintTU = () => {
      $('#ztu').innerHTML = testUsers.length ? testUsers.map((t, i) => `<div style="display:flex;gap:8px;align-items:center;padding:4px 0">
          <span class="badge">${esc(oaName(t.oa) || 'Mọi OA')}</span><code class="small" style="word-break:break-all">${esc(t.uid)}</code>
          <input class="input" data-tunote="${i}" value="${esc0(t.note || '')}" placeholder="Ghi chú (vd. Zalo của mình)" style="flex:1;min-width:120px;padding:4px 8px">
          <button type="button" class="btn btn-sm btn-ghost" data-tudel="${i}" aria-label="Bỏ">${icon('x')}</button></div>`).join('')
        : '<div class="small muted">Chưa có user thử nào: bật chế độ thử thì bot sẽ không trả lời ai.</div>';
    };
    const fold0 = x => String(x || '').normalize('NFD').replace(/\p{Mn}/gu, '').replace(/đ/gi, 'd').toLowerCase().trim();
    /* ---- thẻ hội thoại ---- */
    const tagColor = n => ((d.tags || []).find(t => t.name === n) || {}).color || '#64748B';
    const tagsOf = c => (d.tagmap || {})[c.oa + ':' + c.uid] || [];
    const tagChips = c => tagsOf(c).map(n => `<span class="zi-tag" style="--tg:${esc0(tagColor(n))}">${esc(n)}</span>`).join('');
    const paintTagFilter = all => {
      const sel = $('#zin-tag'), names = [...new Set([...(d.tags || []).map(t => t.name), ...all.flatMap(tagsOf)])];
      const cnt = n => all.filter(c => tagsOf(c).includes(n)).length, none = all.filter(c => !tagsOf(c).length).length;
      const html = `<option value="">Mọi thẻ</option>${names.map(n => `<option value="${esc0(n)}">${esc(n)} (${cnt(n)})</option>`).join('')}${none ? `<option value="-">Chưa gắn thẻ (${none})</option>` : ''}`;
      if (sel.dataset.h !== html) { sel.innerHTML = html; sel.dataset.h = html; }
      sel.value = IB.tag || '';
    };
    const editConvTags = c => {
      const cur = tagsOf(c), names = [...new Set([...(d.tags || []).map(t => t.name), ...(c0 => c0 ? [c0] : [])(d.cfg.tag_default), ...cur])];
      modal({
        title: `Thẻ · ${esc(nameOf(c.oa, c.uid))}`,
        body: `<div class="zt-pick">${names.map(n => `<label class="zi-tag" style="--tg:${esc0(tagColor(n))}"><input type="checkbox" value="${esc0(n)}" ${cur.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div>
          <div class="field" style="margin-top:12px"><label>Thêm thẻ khác (cách nhau dấu phẩy)</label><input class="input" id="zt-new" placeholder="VD: Khiếu nại"></div>`,
        footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="zt-ok">Lưu</button>`,
        onOpen(el, close) {
          $('#zt-ok', el).onclick = e => run(e.currentTarget, async () => {
            const tags = [...$$('.zt-pick input', el).filter(x => x.checked).map(x => x.value), ...$('#zt-new', el).value.split(',').map(s => s.trim()).filter(Boolean)];
            const r = await api('/admin/zalo/tag', { method: 'POST', body: { oa: c.oa, uid: c.uid, tags } });
            d.tagmap = { ...(d.tagmap || {}), [c.oa + ':' + c.uid]: r.tags }; close(); paintInbox(); toast('Đã lưu thẻ');
          });
        },
      });
    };
    /* ---- hộp thư kiểu CRM: danh sách hội thoại (trái) + khung chat (phải) ---- */
    const IB = { f: 'all', oa: '', tag: '', sel: store.get('zalo_sel') || '', hist: {}, loading: {} };
    const seen = JSON.parse(store.get('zalo_seen') || '{}');
    const kOf = (oa, uid) => oa + '|' + uid;
    const prof = (oa, uid) => (d.profiles || {})[oa + ':' + uid] || {};
    const nameOf = (oa, uid) => prof(oa, uid).name || 'PH …' + String(uid).slice(-5);
    const AV_COLORS = ['#E03E3E', '#1D4ED8', '#15803D', '#B45309', '#7C3AED', '#0E7490', '#BE185D'];
    const avatar = (oa, uid, big) => {
      const p = prof(oa, uid), n = nameOf(oa, uid);
      const ini = p.name ? p.name.trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase() : 'PH';
      const col = AV_COLORS[[...String(uid)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AV_COLORS.length];
      return `<span class="zi-av${big ? ' big' : ''}" style="background:${col}">${p.avatar ? `<img src="${esc0(p.avatar)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ''}${esc(ini)}</span>`;
    };
    const ago = s => s < 60 ? 'vừa xong' : s < 3600 ? Math.floor(s / 60) + ' phút' : s < 86400 ? Math.floor(s / 3600) + ' giờ' : Math.floor(s / 86400) + ' ngày';
    const whenShort = at => { const t = new Date(at * 1000), now = new Date(); return ymd(t) === ymd(now) ? hm(t) : fmtDM(ymd(t)); };
    const convs = () => {
      const m = new Map();
      for (const x of d.inbox) {
        const k = kOf(x.oa, x.uid);
        let c = m.get(k);
        if (!c) m.set(k, c = { k, oa: x.oa, uid: x.uid, msgs: [] });
        c.msgs.push(x);
      }
      const now = Date.now() / 1000;
      return [...m.values()].map(c => {
        const last = c.msgs[c.msgs.length - 1];
        let i = c.msgs.length; while (i > 0 && c.msgs[i - 1].by === 'ph') i--;
        const waitFrom = i < c.msgs.length ? c.msgs[i].at : null;
        const unread = c.msgs.filter(x => x.by === 'ph' && x.at > (seen[c.k] || 0)).length;
        return { ...c, last, waitFrom, wait: waitFrom ? now - waitFrom : 0, unread,
                 hay: fold0(nameOf(c.oa, c.uid) + ' ' + c.uid + ' ' + c.msgs.map(x => x.text).join(' ')) };
      }).sort((a, b) => b.last.at - a.last.at);
    };
    const markSeen = c => {
      const t = c.msgs.reduce((a, x) => Math.max(a, x.at), 0);
      if ((seen[c.k] || 0) >= t) return;
      seen[c.k] = t;
      const keep = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 500);
      store.set('zalo_seen', JSON.stringify(Object.fromEntries(keep)));
    };
    const who = x => x.by === 'ph' ? '' : x.by === 'bot' ? 'Bot: ' : 'TVV: ';
    const paintInbox = () => {
      const all = convs(), q = fold0($('#zin-q').value);
      $('#zin-nw').textContent = all.filter(c => c.waitFrom).length || '';
      paintTagFilter(all);
      const list = all.filter(c => (!IB.oa || c.oa === IB.oa) && (!IB.tag || (IB.tag === '-' ? !tagsOf(c).length : tagsOf(c).includes(IB.tag)))
        && (IB.f === 'all' || (IB.f === 'wait') === !!c.waitFrom) && (!q || c.hay.includes(q)));
      $('#zin').innerHTML = list.length ? list.map(c => `<button type="button" class="zi-item${c.k === IB.sel ? ' active' : ''}${c.unread && c.k !== IB.sel ? ' unread' : ''}" data-k="${esc0(c.k)}">
          ${avatar(c.oa, c.uid)}
          <span class="zi-body">
            <span class="zi-row"><b class="zi-name">${esc(nameOf(c.oa, c.uid))}</b><span class="zi-time">${whenShort(c.last.at)}</span></span>
            <span class="zi-row"><span class="zi-prev">${esc(who(c.last) + (c.last.text || ''))}</span>${c.unread && c.k !== IB.sel ? `<span class="zi-dot">${c.unread}</span>` : ''}</span>
            <span class="zi-row zi-meta"><span class="zi-oa">${esc(oaName(c.oa))}</span>${tagChips(c)}${c.waitFrom ? `<span class="badge ${c.wait > 300 ? 'red' : 'amber'}">Chờ ${ago(c.wait)}</span>` : ''}${tuKey(c.oa, c.uid) ? '<span class="badge green">Thử</span>' : ''}</span>
          </span></button>`).join('')
        : emptyState(d.inbox.length ? 'Không có hội thoại khớp' : 'Chưa nhận tin nào (cần kết nối OA + cấu hình webhook)');
      paintThread(all.find(c => c.k === IB.sel));
    };
    const dayLabel = at => { const t = ymd(new Date(at * 1000)), now = new Date(); return t === ymd(now) ? 'Hôm nay' : t === ymd(new Date(now - 864e5)) ? 'Hôm qua' : fmtDate(t); };
    let paintedK = '', paintedHtml = '';
    const paintThread = c => {
      const box = $('#zthread');
      $('#zinbox').classList.toggle('show-thread', !!c);
      if (!c) { paintedK = paintedHtml = ''; box.innerHTML = `<div class="zi-empty">${icon('message')}<div>Chọn 1 hội thoại để xem tin nhắn</div></div>`; return; }
      markSeen(c);
      const h = IB.hist[c.k];
      let msgs = c.msgs;
      if (h && h.messages) {             // lịch sử từ Zalo + tin mới hơn trong bộ nhớ
        const top = h.messages.reduce((a, x) => Math.max(a, x.at), 0);
        msgs = h.messages.concat(c.msgs.filter(x => x.at > top || !h.messages.some(y => Math.abs(y.at - x.at) <= 2 && y.text === x.text && (y.by === 'ph') === (x.by === 'ph'))))
          .sort((a, b) => a.at - b.at);
      }
      let lastDay = '';
      const body = msgs.map(x => {
        const dl = dayLabel(x.at), sep = dl !== lastDay ? `<div class="zi-day"><span>${dl}</span></div>` : '';
        lastDay = dl;
        const out = x.by !== 'ph';
        return `${sep}<div class="zi-msg ${out ? 'out ' + x.by : 'in'}${x.img && x.text === '[Sticker]' ? ' sticker' : ''}"><div class="zi-bubble">
            ${out ? `<div class="zi-from">${x.by === 'bot' ? 'Bot' : 'Tư vấn viên'}</div>` : ''}
            ${x.img ? `<a href="${esc0(x.media && x.media.k === 'image' ? x.media.url : x.img)}" target="_blank" rel="noopener noreferrer"><img src="${esc0(x.img)}" alt="" referrerpolicy="no-referrer" loading="lazy"></a>` : ''}
            ${ziMedia(x.media)}
            ${x.text && !(x.img && /^\[(Ảnh|GIF|Sticker)\]$/.test(x.text)) && !(x.media && x.media.k !== 'image' && /^\[(Ghi âm|Video)\]$/.test(x.text)) ? `<div class="zi-text">${esc(x.text)}</div>` : ''}
            <div class="zi-at">${hm(new Date(x.at * 1000))}</div></div></div>`;
      }).join('');
      const html = `<div class="zi-head">
          <button type="button" class="btn btn-ghost btn-sm zi-back" aria-label="Quay lại">${icon('chevL')}</button>
          ${avatar(c.oa, c.uid, true)}
          <div style="flex:1;min-width:0"><div class="zi-hname">${esc(nameOf(c.oa, c.uid))}</div>
            <div class="small muted zi-hsub">${esc(oaName(c.oa))} · <code title="User id (theo OA)">${esc(c.uid)}</code>
              <button type="button" class="btn btn-ghost btn-sm" data-copy="${esc0(c.uid)}" title="Sao chép user id" style="padding:2px 4px">${icon('copy')}</button></div></div>
          <span class="zi-htags">${tagChips(c)}<button type="button" class="btn btn-sm btn-ghost" data-tagedit title="Sửa thẻ">${icon('edit')} Thẻ</button></span>
          ${c.waitFrom ? `<span class="badge ${c.wait > 300 ? 'red' : 'amber'}">PH chờ ${ago(c.wait)}</span>` : '<span class="badge green">Đã trả lời</span>'}
          ${tuKey(c.oa, c.uid) ? '<span class="badge green">Trong danh sách thử</span>' : `<button type="button" class="btn btn-sm" data-tuadd="${esc0(c.oa)}|${esc0(c.uid)}">${icon('plus')} Thêm vào danh sách thử</button>`}
        </div>
        <div class="zi-msgs">${h && h.messages ? '' : `<div class="zi-day"><span>${IB.loading[c.k] ? 'Đang tải lịch sử từ Zalo…' : d.geo_blocked ? 'Chỉ hiện tin nhận được từ lúc server chạy · Zalo chặn xem lịch sử cũ từ server ở nước ngoài' : h && h.error ? esc(h.error) + ' · <a href="#" data-hist>Thử lại</a>' : '<a href="#" data-hist>Tải tin cũ hơn từ Zalo</a>'}</span></div>`}${body}</div>`;
      if (html === paintedHtml && paintedK === c.k) return;      // không có gì mới → giữ nguyên (không nháy ảnh)
      const old = $('.zi-msgs', box), top = old ? old.scrollTop : 0;
      const atBottom = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 60;
      box.innerHTML = html;
      const mb = $('.zi-msgs', box);
      mb.scrollTop = atBottom || paintedK !== c.k ? mb.scrollHeight : top;
      paintedK = c.k; paintedHtml = html;
    };
    const loadHist = async c => {
      if (!c || IB.loading[c.k]) return;
      IB.loading[c.k] = true; paintThread(c);
      try {
        const r = await api('/admin/zalo/thread', { query: { oa: c.oa, uid: c.uid } });
        IB.hist[c.k] = r;
        if (r.profile && r.profile.name) { d.profiles = d.profiles || {}; d.profiles[c.oa + ':' + c.uid] = r.profile; }
      } catch (e) {
        const msg = e.message || 'Không tải được lịch sử';
        if (/IP Việt Nam/.test(msg)) d.geo_blocked = true;
        IB.hist[c.k] = { error: msg };
      }
      IB.loading[c.k] = false;
      paintInbox();
    };
    const openConv = k => {
      IB.sel = k; store.set('zalo_sel', k);
      paintInbox();
      const c = convs().find(x => x.k === k);
      if (c && !IB.hist[k] && !d.geo_blocked) loadHist(c);
    };
    /* nói rõ bot đang gửi cho ai (theo lựa chọn trên form, kể cả khi chưa bấm Lưu) */
    const paintModeHint = () => {
      const f = $('#zcfg'), m = f.mode.value, test = f.test_only.checked;
      const oas = $$('[data-oa]').filter(x => x.checked).length;
      let t, cls = 'var(--muted)';
      if (m === 'off') t = 'Bot không gửi tin nào.';
      else if (m === 'measure') t = 'Bot không gửi, chỉ ghi số liệu.';
      else if (!oas) { t = 'Chưa tick OA nào ở khung “OA đã kết nối” → bot chưa gửi.'; cls = 'var(--amber)'; }
      else if (test) { t = `Chế độ thử: bot CHỈ gửi cho ${testUsers.length} user trong danh sách thử, phụ huynh khác không nhận được gì.`; cls = 'var(--green)'; }
      else { t = m === 'ab' ? 'Bot gửi cho khoảng 1/2 số phụ huynh thật trên OA đã tick.' : 'Bot gửi cho MỌI phụ huynh trên OA đã tick.'; cls = 'var(--red)'; }
      $('#zmode-hint').innerHTML = `<span style="color:${cls};font-weight:600">${t}</span>${m !== 'off' && m !== 'measure' ? ' Nhớ bấm Lưu cài đặt.' : ''}`;
    };
    const _paintTU = paintTU;
    paintTU = () => { _paintTU(); paintModeHint(); };
    paintTU(); paintInbox();
    $('#zcfg').mode.onchange = paintModeHint;
    $('#zcfg').test_only.onchange = paintModeHint;
    $$('[data-oa]').forEach(x => x.onchange = paintModeHint);
    $('#zin-q').oninput = paintInbox;
    $('#zin-oa').onchange = e => { IB.oa = e.target.value; paintInbox(); };
    $('#zin-tag').onchange = e => { IB.tag = e.target.value; paintInbox(); };
    $('#zin-f').onclick = e => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      IB.f = b.dataset.f; $$('#zin-f button').forEach(x => x.classList.toggle('active', x === b)); paintInbox();
    };
    $('#zin').onclick = e => { const b = e.target.closest('[data-k]'); if (b) openConv(b.dataset.k); };
    $('#zthread').onclick = e => {
      const t = e.target;
      if (t.closest('.zi-back')) { IB.sel = ''; store.set('zalo_sel', ''); paintInbox(); return; }
      if (t.closest('[data-hist]')) { e.preventDefault(); loadHist(convs().find(x => x.k === IB.sel)); return; }
      const cp = t.closest('[data-copy]');
      if (cp) { navigator.clipboard.writeText(cp.dataset.copy).then(() => toast('Đã sao chép user id')); return; }
      if (t.closest('[data-tagedit]')) { const c = convs().find(x => x.k === IB.sel); if (c) editConvTags(c); return; }
      const b = t.closest('[data-tuadd]'); if (!b) return;
      const [oa, uid] = b.dataset.tuadd.split('|');
      testUsers.push({ oa, uid, note: '' }); saveTU(b, 'Đã thêm vào danh sách thử');
    };
    if (IB.sel && convs().some(x => x.k === IB.sel) && !IB.hist[IB.sel]) openConv(IB.sel);
    $('#ztu').onclick = e => {
      const b = e.target.closest('[data-tudel]'); if (!b) return;
      testUsers.splice(+b.dataset.tudel, 1); saveTU(b, 'Đã bỏ khỏi danh sách thử');
    };
    $('#ztu').onchange = e => {
      const x = e.target.closest('[data-tunote]'); if (!x) return;
      testUsers[+x.dataset.tunote].note = x.value.trim(); saveTU(null, 'Đã lưu ghi chú');
    };

    /* ---- tự cập nhật: chỉ vẽ lại khi dữ liệu đổi (giữ trang đang xem của bảng nếu không có gì mới) ---- */
    live = async () => {
      const n = await api('/admin/zalo', { query: { days, inbox_v: d.inbox_v } });
      if (!$('#zsum')) return;
      const sig = x => JSON.stringify([x.summary, x.recent, x.events]);
      if (sig(n) !== sig(d)) { Object.assign(d, { summary: n.summary, recent: n.recent, events: n.events }); paintLive(); }
      if (n.inbox) { d.inbox = n.inbox; d.profiles = { ...(d.profiles || {}), ...n.profiles }; }
      d.inbox_v = n.inbox_v; d.geo_blocked = n.geo_blocked; d.tagmap = n.tagmap || d.tagmap;
      paintInbox();                     /* vẽ lại mỗi lần để đồng hồ "Chờ x phút" chạy */
      $('#zlive').textContent = `Tự cập nhật 10 giây/lần · lần cuối ${new Date().toLocaleTimeString('vi-VN')}`;
    };

    /* ---- chat nhanh ---- */
    let quick = d.quick.slice();
    /* lưu cả danh sách; lỗi thì trả danh sách về như trước. Trả true nếu lưu được */
    const saveQuick = async (btn, msg, prev) => {
      const ok = await run(btn, async () => {
        const r = await api('/admin/zalo/quick', { method: 'POST', body: { items: quick } });
        quick = r.items; d.quick = r.items; toast(msg || 'Đã lưu chat nhanh'); return true;
      });
      if (!ok && prev) quick = prev;
      paintQuick();
      return !!ok;
    };
    const paintQuick = () => {
      $('#qlist').innerHTML = quick.length ? quick.map((q, i) => `<div style="display:flex;gap:12px;align-items:flex-start;padding:12px 20px;border-top:1px solid var(--border);${q.on ? '' : 'opacity:.55'}">
          <div style="display:flex;flex-direction:column;gap:2px">
            <button class="btn btn-sm btn-ghost btn-icon" data-qup="${i}" ${i ? '' : 'disabled'} aria-label="Lên">▲</button>
            <button class="btn btn-sm btn-ghost btn-icon" data-qdown="${i}" ${i < quick.length - 1 ? '' : 'disabled'} aria-label="Xuống">▼</button></div>
          <div style="flex:1;min-width:0">
            <div><b>${esc(q.title)}</b> ${q.on ? '' : '<span class="badge">Đang tắt</span>'} <span class="badge blue">${d.quick_hits[q.title] || 0} lần gửi</span>
              ${q.oa.length ? q.oa.map(id => `<span class="badge">${esc(oaName(id))}</span>`).join(' ') : '<span class="badge">Mọi OA</span>'}</div>
            <div style="margin:6px 0;display:flex;gap:4px;flex-wrap:wrap">${q.keywords.length ? q.keywords.map(k => `<span class="badge accent">${esc(k)}</span>`).join('') : '<span class="small muted">Chưa có từ khoá (chỉ lưu mẫu, bot không tự gửi)</span>'}</div>
            <div class="small muted" style="white-space:pre-wrap">${esc(q.text.length > 220 ? q.text.slice(0, 220) + '…' : q.text)}</div>
          </div>
          <div style="display:flex;gap:4px"><button class="btn btn-sm" data-qedit="${i}">${icon('edit')}</button>
            <button class="btn btn-sm" data-qcopy="${i}" aria-label="Sao chép nội dung">${icon('copy')}</button>
            <button class="btn btn-sm btn-ghost" data-qdel="${i}" aria-label="Xoá">${icon('x')}</button></div></div>`).join('')
        : emptyState('Chưa có chat nhanh nào. Bấm “Thêm chat nhanh”.');
    };
    const editQuick = idx => {
      const q = idx == null ? { title: '', text: '', keywords: [], oa: [], on: true } : quick[idx];
      modal({
        title: idx == null ? 'Thêm chat nhanh' : 'Sửa chat nhanh', wide: true,
        body: `<div class="field"><label>Tên (để nhận biết)</label><input class="input" id="q-title" value="${esc0(q.title)}" placeholder="VD: Học phí IELTS"></div>
          <div class="field"><label>Từ khoá (cách nhau dấu phẩy)</label><input class="input" id="q-kw" value="${esc0(q.keywords.join(', '))}" placeholder="học phí, bao nhiêu tiền, giá khoá học"><div class="small muted">Gõ có dấu hay không dấu đều được. Viết 1 dạng là đủ: “k thấy cô” khớp cả “ko thấy cô”, “không thấy cô đâu”, “cô vẫn hong thấy vào”.</div></div>
          <div class="field"><label>Nội dung bot gửi</label><textarea class="input" id="q-text" rows="8">${esc0(q.text)}</textarea></div>
          <div class="field"><label>Áp dụng cho OA</label>${d.oas.length ? d.oas.map(o => `<label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px"><input type="checkbox" class="q-oa" value="${esc0(o.id)}" ${q.oa.includes(o.id) ? 'checked' : ''}> ${esc(o.name)}</label>`).join('') + '<div class="small muted">Không tick OA nào = áp dụng cho mọi OA.</div>' : '<div class="small muted">Chưa kết nối OA: áp dụng cho mọi OA.</div>'}</div>
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="q-on" ${q.on ? 'checked' : ''}> Bật (bot tự gửi khi khớp từ khoá)</label>`,
        footer: `<button class="btn" data-close>Huỷ</button><button class="btn btn-primary" id="q-ok">Lưu</button>`,
        onOpen(el, close) {
          $('#q-ok', el).onclick = e => {
            const item = { ...q, title: $('#q-title', el).value.trim(), text: $('#q-text', el).value.trim(),
              keywords: $('#q-kw', el).value.split(',').map(s => s.trim()).filter(Boolean),
              oa: $$('.q-oa', el).filter(x => x.checked).map(x => x.value), on: $('#q-on', el).checked };
            if (!item.title || !item.text) return toast('Nhập tên và nội dung', 'error');
            const prev = quick.slice();
            if (idx == null) quick.push(item); else quick[idx] = item;
            saveQuick(e.currentTarget, idx == null ? 'Đã thêm chat nhanh' : 'Đã lưu', prev).then(ok => ok && close());
          };
        },
      });
    };
    paintQuick();
    $('#qadd').onclick = () => editQuick(null);
    $('#qlist').onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const ds = b.dataset;
      if (ds.qedit != null) return editQuick(+ds.qedit);
      if (ds.qcopy != null) { try { await navigator.clipboard.writeText(quick[+ds.qcopy].text); toast('Đã sao chép nội dung'); } catch (_) { toast('Không sao chép được', 'error'); } return; }
      if (ds.qdel != null) {
        if (!(await confirmDialog('Xoá chat nhanh?', `“${quick[+ds.qdel].title}” sẽ bị xoá.`, 'Xoá', true))) return;
        const prev = quick.slice();
        quick.splice(+ds.qdel, 1); return saveQuick(null, 'Đã xoá', prev);
      }
      const i = ds.qup != null ? +ds.qup : ds.qdown != null ? +ds.qdown : null;
      if (i == null) return;
      const j = ds.qup != null ? i - 1 : i + 1;
      const prev = quick.slice();
      [quick[i], quick[j]] = [quick[j], quick[i]];
      saveQuick(null, 'Đã đổi thứ tự', prev);
    };
    const testMatch = () => run($('#qtestb'), async () => {
      const r = await api('/admin/zalo/match', { method: 'POST', body: { text: $('#qtest').value } });
      $('#qtestr').innerHTML = r.match ? `Khớp <b>${esc(r.match.title)}</b> (từ khoá “${esc(r.match.keyword)}”). Bot sẽ gửi:<div class="muted" style="white-space:pre-wrap;margin-top:4px">${esc(r.match.text)}</div>`
        : '<span class="muted">Không khớp chat nhanh nào: bot dùng câu chào chung (với tin đầu) hoặc không gửi (với tin sau).</span>';
    });
    $('#qtestb').onclick = testMatch;
    $('#qtest').onkeydown = e => { if (e.key === 'Enter') testMatch(); };

    /* ---- thẻ: danh sách + từ khoá ---- */
    let tags = (d.tags || []).map(t => ({ ...t }));
    const TAG_COLORS = ['#E03E3E', '#1D4ED8', '#15803D', '#B45309', '#7C3AED', '#0E7490', '#BE185D', '#64748B'];
    const paintTags = () => {
      $('#tlist').innerHTML = tags.length ? tags.map((t, i) => `<div class="zt-row" data-ti="${i}" style="${t.on ? '' : 'opacity:.55'}">
          <input type="color" class="zt-color" data-k="color" value="${esc0(t.color)}" title="Màu thẻ">
          <input class="input zt-name" data-k="name" value="${esc0(t.name)}" placeholder="Tên thẻ (vd. HTKT)">
          <textarea class="input zt-kw" data-k="keywords" rows="2" placeholder="Từ khoá, cách nhau dấu phẩy">${esc0(t.keywords.join(', '))}</textarea>
          <label class="small" style="white-space:nowrap"><input type="checkbox" data-k="on" ${t.on ? 'checked' : ''}> Bật</label>
          <button type="button" class="btn btn-sm btn-ghost" data-tdel="${i}" aria-label="Xoá thẻ">${icon('x')}</button></div>`).join('')
        : emptyState('Chưa có thẻ nào. Bấm “Thêm thẻ”.');
    };
    const readTags = () => $$('#tlist .zt-row').forEach(r => {
      const t = tags[+r.dataset.ti];
      t.name = $('[data-k=name]', r).value.trim(); t.color = $('[data-k=color]', r).value; t.on = $('[data-k=on]', r).checked;
      t.keywords = $('[data-k=keywords]', r).value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    });
    paintTags();
    $('#tadd').onclick = () => { readTags(); tags.push({ name: '', color: TAG_COLORS[tags.length % TAG_COLORS.length], keywords: [], oa: [], on: true }); paintTags(); $$('#tlist .zt-name').pop().focus(); };
    $('#tlist').onclick = e => { const b = e.target.closest('[data-tdel]'); if (!b) return; readTags(); tags.splice(+b.dataset.tdel, 1); paintTags(); };
    $('#tsave').onclick = e => run(e.currentTarget, async () => {
      readTags();
      const r = await api('/admin/zalo/tags', { method: 'POST', body: { items: tags.filter(t => t.name || t.keywords.length) } });
      await api('/admin/zalo', { method: 'POST', body: { tag_on: $('#t-on').checked, tag_default: $('#t-def').value, tag_zalo: $('#t-zalo').checked } });
      Object.assign(d.cfg, { tag_on: $('#t-on').checked, tag_default: $('#t-def').value.trim(), tag_zalo: $('#t-zalo').checked });
      tags = r.items.map(t => ({ ...t })); d.tags = r.items; paintTags(); paintInbox(); toast('Đã lưu thẻ');
    });
    const testTags = () => run($('#ttestb'), async () => {
      const r = await api('/admin/zalo/match', { method: 'POST', body: { text: $('#ttest').value } });
      $('#ttestr').innerHTML = r.tags.length ? 'Gắn thẻ: ' + r.tags.map(t => `<span class="zi-tag" style="--tg:${esc0(tagColor(t.name))}">${esc(t.name)}</span> <span class="muted">(“${esc(t.keyword)}”)</span>`).join(' ')
        : `<span class="muted">Không khớp thẻ nào${d.cfg.tag_default ? ` → gắn “${esc(d.cfg.tag_default)}” (nếu hội thoại chưa có thẻ)` : ''}. Thẻ mới chỉ có hiệu lực sau khi bấm Lưu thẻ.</span>`;
    });
    $('#ttestb').onclick = testTags;
    $('#ttest').onkeydown = e => { if (e.key === 'Enter') testTags(); };

    $('#zdays').onchange = e => { days = +e.target.value; load(); };
    $('#zreload').onclick = () => load();
    $('#zcfg').onsubmit = e => {
      e.preventDefault(); const f = e.target;
      const body = { mode: f.mode.value, delay_s: +f.delay_s.value, gap_min: +f.gap_min.value, hours: f.hours.value,
        test_only: f.test_only.checked, history_days: +f.history_days.value, code_prefixes: f.code_prefixes.value,
        kw_ask: f.kw_ask.checked, tpl_kw_ask: f.tpl_kw_ask.value,
        tpl_ask: f.tpl_ask.value, tpl_ack: f.tpl_ack.value, tpl_off: f.tpl_off.value,
        oa_on: $$('[data-oa]').filter(x => x.checked).map(x => x.dataset.oa) };
      run(e.submitter, async () => { await api('/admin/zalo', { method: 'POST', body }); toast('Đã lưu cài đặt bot'); load(); });
    };
    $('#zapp').onsubmit = e => {
      e.preventDefault(); const f = e.target;
      const body = { app_id: f.app_id.value, verify: f.verify.value };
      if (f.app_secret.value) body.app_secret = f.app_secret.value;
      if (f.webhook_secret.value) body.webhook_secret = f.webhook_secret.value;
      run(e.submitter, async () => { await api('/admin/zalo', { method: 'POST', body }); toast('Đã lưu app Zalo'); load(); });
    };
    if (isAdmin) $('#zconnect').onclick = e => run(e.currentTarget, async () => { const r = await api('/admin/zalo/connect'); location.href = r.url; });
    $$('[data-unlink]').forEach(b => b.onclick = async ev => {
      ev.preventDefault();
      if (!(await confirmDialog('Ngắt kết nối OA?', 'Bot sẽ không gửi tin trên OA này nữa.', 'Ngắt', true))) return;
      run(b, async () => { await api(`/admin/zalo/oa/${encodeURIComponent(b.dataset.unlink)}`, { method: 'DELETE' }); load(); });
    });
  };
  load();
}

/* ---------- khởi động ---------- */
App.start({
  role: 'admin', brand: 'Cổng CTV', subtitle: 'Quản trị', loginHint: 'Khu vực dành cho quản lý.',
  nav: [
    { group: 'Vận hành', items: [
      { id: 'dashboard', roles: ['subadmin'], label: 'Tổng quan', icon: 'home', render: aDashboard },
      { id: 'schedule', roles: ['subadmin'], label: 'Xếp lịch', icon: 'calendar', render: v => schedTabs(v, 'schedule') },
      // 2 tab trong Xếp lịch (ẩn khỏi menu, mở bằng #availability / #duty)
      { id: 'availability', roles: ['subadmin'], hidden: true, navAs: 'schedule', label: 'Lịch rảnh CTV', icon: 'checkSquare', render: v => schedTabs(v, 'availability') },
      { id: 'duty', roles: ['subadmin'], write: ['subadmin'], hidden: true, navAs: 'schedule', label: 'Lịch trực chuyên viên', icon: 'calendar', render: v => schedTabs(v, 'duty') },
      { id: 'timesheet', label: 'Chấm công', icon: 'clock', render: aTimesheet },
      { id: 'swaps', label: 'Duyệt đổi ca', icon: 'swap', render: aSwaps },
      { id: 'qcctv', roles: ['subadmin'], write: ['subadmin'], label: 'QC CTV', icon: 'target', render: v => qcTabs(v, 'qcctv') },
      { id: 'qc', roles: ['subadmin'], write: ['subadmin'], hidden: true, navAs: 'qcctv', label: 'Lỗi QC', icon: 'alert', render: v => qcTabs(v, 'qc') },   // tab trong QC CTV
    ] },
    { group: 'Tài chính', items: [
      { id: 'salary', roles: ['subadmin'], label: 'Bảng lương', icon: 'wallet', render: aSalary },
    ] },
    { group: 'Hệ thống', items: [
      { id: 'users', roles: ['subadmin'], label: 'Nhân sự', icon: 'users', render: aUsers },
      { id: 'catalog', roles: ['subadmin'], label: 'Danh mục', icon: 'grid', render: aCatalog },
      { id: 'hv', roles: ['subadmin'], show: u => u.icl, label: 'Tra cứu Admin ICL', icon: 'search', render: aICL },
      { id: 'handbook', only: ['subadmin'], label: 'Cẩm nang', icon: 'book', render: v => aDocsAsCTV(v, 'handbook') },
      { id: 'crm', only: ['subadmin'], label: 'Thao tác ở CRM', icon: 'video', render: v => aDocsAsCTV(v, 'crm') },
      { id: 'docs', roles: ['subadmin'], label: 'Document', icon: 'file', render: v => App.user.role === 'subadmin' ? aDocsAsCTV(v) : aDocs(v) },
      { id: 'zalo', roles: ['subadmin'], write: ['subadmin'], label: 'Bot Zalo OA', icon: 'message', render: aZalo },
      { id: 'notifications', label: 'Thông báo', icon: 'bell', render: aNotifications },
      { id: 'logs', label: 'Nhật ký hệ thống', icon: 'list', render: aLogs },
    ] },
  ],
});
setTimeout(() => { if (App.user) refreshSwapCount(); }, 800);
