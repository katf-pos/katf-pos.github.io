'use strict';
/* =====================================================================
   كتف · رسوم بيانية متحركة + تصدير Excel احترافي
   الملف ده بيتحمل قبل app.js، ودواله بتتنده بعد ما الصفحة تشتغل
   ===================================================================== */

/* ---------------------------- رسوم بيانية ---------------------------- */
const CH = { olive: '#4B5442', oliveD: '#3A4134', gold: '#D6C29A', goldD: '#B89B6A', leaf: '#8A9A6E', red: '#9B3B2E', amber: '#C98A2B', cream: '#EDE4D3', muted: '#5E6650' };
const CH_SERIES = [CH.olive, CH.goldD, CH.leaf, CH.gold, CH.red, '#6E7A5E', '#A88A5C', '#C9B98F'];
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...kids) { const n = document.createElementNS(SVGNS, tag); for (const k in attrs || {}) if (attrs[k] != null) n.setAttribute(k, attrs[k]); kids.flat(9).forEach(c => c != null && n.append(c)); return n; }
function short(n) { n = +n || 0; const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : a >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n)); }

// أعمدة أفقية: [{k, v, s?, c?, warn?}]
function barsH(items, opt) {
  opt = opt || {}; const max = Math.max(...items.map(i => +i.v || 0), 0.0001);
  if (!items.length || items.every(i => !+i.v)) return el('div', { class: 'ch-empty' }, opt.empty || 'مفيش بيانات لسه');
  return el('div', { class: 'barsH' }, items.map((i, k) => el('div', { class: 'br' + (i.warn ? ' ' + i.warn : '') },
    el('div', { class: 'bl' }, el('span', { class: 'bk' }, i.k), i.s ? el('span', { class: 'bs' }, i.s) : null),
    el('div', { class: 'bt' }, el('i', { style: `width:${Math.max(+i.v > 0 ? 2 : 0, (+i.v || 0) / max * 100)}%;background:${i.c || CH_SERIES[k % CH_SERIES.length]};animation-delay:${k * 60}ms` })),
    el('div', { class: 'bv' }, opt.fmt ? opt.fmt(i.v) : fmt(i.v)))));
}

// أعمدة رأسية SVG: [{k, v, hi?}]
function columns(items, opt) {
  opt = opt || {}; const W = 640, H = opt.h || 200, pb = 26, pt = 18, n = items.length || 1;
  const max = Math.max(...items.map(i => +i.v || 0), 0.0001); const gw = W / n, bw = Math.min(42, gw * .62);
  const grid = [0, .25, .5, .75, 1].map(f => svg('line', { x1: 0, x2: W, y1: pt + (H - pb - pt) * (1 - f), y2: pt + (H - pb - pt) * (1 - f), class: 'gl' }));
  const bars = items.map((i, k) => {
    const h = Math.max((+i.v || 0) / max * (H - pb - pt), +i.v > 0 ? 2 : 0), x = k * gw + (gw - bw) / 2, y = H - pb - h;
    return svg('g', null,
      svg('rect', { x, y, width: bw, height: h, rx: 5, fill: i.hi ? CH.goldD : (opt.color || CH.olive), style: `animation-delay:${k * 35}ms` }, svg('title', null, i.k + ': ' + fmt(i.v))),
      +i.v > 0 && (n <= 16 || i.hi) ? svg('text', { x: x + bw / 2, y: y - 5, class: 'cv' }, short(i.v)) : null,
      svg('text', { x: x + bw / 2, y: H - 8, class: 'cx' }, i.k));
  });
  return el('div', { class: 'cols' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': opt.label || 'رسم بياني' }, grid, bars));
}

// دونات: [{k, v, c?}]
function donut(items, opt) {
  opt = opt || {}; const tot = items.reduce((s, i) => s + (+i.v || 0), 0);
  if (!tot) return el('div', { class: 'ch-empty' }, opt.empty || 'مفيش بيانات لسه');
  const R = 52, C = 2 * Math.PI * R; let off = 0;
  const arcs = items.filter(i => +i.v > 0).map((i, k) => {
    const len = (+i.v / tot) * C; const a = svg('circle', { cx: 70, cy: 70, r: R, fill: 'none', stroke: i.c || CH_SERIES[k % CH_SERIES.length], 'stroke-width': 20,
      'stroke-dasharray': `${len} ${C - len}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 70 70)', class: 'arc', style: `animation-delay:${k * 120}ms` }, svg('title', null, i.k + ': ' + fmt(i.v)));
    off += len; return a;
  });
  return el('div', { class: 'donut' },
    el('div', { class: 'dw' }, svg('svg', { viewBox: '0 0 140 140', role: 'img', 'aria-label': opt.label || 'توزيع' }, svg('circle', { cx: 70, cy: 70, r: R, fill: 'none', stroke: CH.cream, 'stroke-width': 20 }), arcs),
      el('div', { class: 'dc' }, el('b', null, short(tot)), el('span', null, opt.center || 'ج.م'))),
    el('ul', { class: 'lg' }, items.map((i, k) => el('li', null, el('i', { style: 'background:' + (i.c || CH_SERIES[k % CH_SERIES.length]) }), el('span', null, i.k),
      el('b', null, opt.fmt ? opt.fmt(i.v) : fmt(i.v)), el('em', null, tot ? Math.round(+i.v / tot * 100) + '%' : '')))));
}

// رقم بيعدّ لحد قيمته
function countUp(node, to, f) {
  to = +to || 0; f = f || fmt; if (matchMedia('(prefers-reduced-motion: reduce)').matches || !to) { node.textContent = f(to); return node; }
  const t0 = performance.now(), d = 900; const step = t => { const p = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - p, 3); node.textContent = f(to * e); if (p < 1) requestAnimationFrame(step); };
  node.textContent = f(0); requestAnimationFrame(step); return node;
}
// كارت رقم احترافي: مع مقارنة اختيارية بالفترة اللي فاتت
function kpiX(label, value, o) {
  o = o || {}; const v = el('div', { class: 'v' }); if (o.still) v.textContent = (o.fmt || fmt)(value); else countUp(v, value, o.fmt || fmt);
  let delta = null;
  if (o.prev != null) {
    const p = +o.prev || 0, c = +value || 0; const ch = p ? (c - p) / Math.abs(p) * 100 : (c ? 100 : 0);
    const good = o.inverse ? ch <= 0 : ch >= 0;
    delta = el('div', { class: 'dl ' + (Math.abs(ch) < 0.5 ? 'flat' : good ? 'up' : 'down') }, (ch > 0 ? '▲ ' : ch < 0 ? '▼ ' : '● ') + Math.abs(ch).toFixed(1) + '%', el('span', null, ' ' + (o.vs || 'عن الفترة اللي فاتت')));
  }
  return el('div', { class: 'kpi pro' + (o.dark ? ' dark' : '') + (o.tone ? ' ' + o.tone : '') }, el('div', { class: 'l' }, label), v, o.sub ? el('div', { class: 's' }, o.sub) : null, delta);
}
function chartCard(title, body, extra) { return el('div', { class: 'card ch' }, el('div', { class: 'chh' }, el('h3', null, title), extra || null), body); }

/* ---------------------------- Excel ---------------------------- */
const XL = { olive: 'FF4B5442', oliveD: 'FF3A4134', gold: 'FFD6C29A', goldD: 'FFB89B6A', cream: 'FFF6F1E7', cream2: 'FFEDE4D3', line: 'FFE2D8C4', ink: 'FF2B2F26', muted: 'FF6B7260', white: 'FFFFFFFF', red: 'FF9B3B2E', green: 'FF3F6B3A', zebra: 'FFFBF8F2' };
const XFONT = 'Arial';
const MONEY = '#,##0.00;[Red]-#,##0.00';
let _xlLib = null, _logo = null;
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('مقدرتش أحمّل مكتبة الإكسل. اتأكد من النت وجرب تاني')); document.head.append(s); }); }
async function xlLib() {
  if (window.ExcelJS) return window.ExcelJS;
  if (!_xlLib) _xlLib = loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
  await _xlLib; return window.ExcelJS;
}
// لوجو كتف للإكسل: بيترسم بخط الهوية (أرف رقعة + سينزل) بالدهبي على خلفية شفافة عشان يركب على الشريط الزيتوني
async function xlLogo(wb) {
  if (!_logo) {
    try { await Promise.all(['700 150px "Aref Ruqaa"', '500 40px Cinzel', '500 20px Montserrat'].map(f => document.fonts.load(f))); } catch (e) { }
    const W = 520, H = 330, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
    const gold = x.createLinearGradient(0, 20, 0, 230); gold.addColorStop(0, '#EAD9B3'); gold.addColorStop(1, '#C9AF7E');
    x.fillStyle = gold; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.direction = 'rtl';
    x.font = '700 190px "Aref Ruqaa", serif'; x.fillText('كتف', W / 2, 200);
    x.direction = 'ltr'; x.fillStyle = '#D6C29A';
    x.font = '500 44px Cinzel, serif'; if ('letterSpacing' in x) x.letterSpacing = '20px'; x.fillText('KATF', W / 2 + 10, 262);
    if ('letterSpacing' in x) x.letterSpacing = '12px'; x.font = '500 20px Montserrat, sans-serif'; x.fillStyle = '#B89B6A'; x.fillText('CAFÉ', W / 2 + 6, 312);
    x.fillRect(W / 2 - 150, 304, 80, 2); x.fillRect(W / 2 + 70, 304, 80, 2);
    _logo = cv.toDataURL('image/png');
  }
  return wb.addImage({ base64: _logo, extension: 'png' });
}
const thin = c => ({ style: 'thin', color: { argb: c || XL.line } });
const box = c => ({ top: thin(c), bottom: thin(c), left: thin(c), right: thin(c) });

// صفحة بهوية كتف: لوجو + عنوان + فترة + خط ذهبي
function xlSheet(wb, name, title, sub, cols, logoId) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, showGridLines: false, state: 'frozen', ySplit: 0 }],
    pageSetup: { paperSize: 9, orientation: cols.length > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: .4, right: .4, top: .5, bottom: .6, header: .2, footer: .25 } },
    headerFooter: { oddFooter: '&L&8&"Arial"صفحة &P من &N&R&8&"Arial"كتف · KATF Specialty Café' } });
  ws.properties.defaultRowHeight = 20;
  cols = cols.slice(); cols[cols.length - 1] = Math.max(cols[cols.length - 1], 20);
  ws.columns = cols.map(w => ({ width: w }));
  const last = cols.length;
  for (let r = 1; r <= 4; r++) { ws.getRow(r).height = r === 1 ? 10 : r === 2 ? 36 : r === 3 ? 28 : 12; for (let c = 1; c <= last; c++) ws.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.olive } }; }
  ws.mergeCells(2, 1, 2, last - 1); ws.mergeCells(3, 1, 3, last - 1);
  const t = ws.getCell(2, 1); t.value = title; t.font = { name: XFONT, size: 17, bold: true, color: { argb: XL.white } }; t.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
  const s = ws.getCell(3, 1); s.value = sub; s.font = { name: XFONT, size: 10, color: { argb: XL.gold } }; s.alignment = { vertical: 'top', horizontal: 'right', indent: 1 };
  for (let c = 1; c <= last; c++) ws.getCell(5, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.gold } };
  ws.getRow(5).height = 3;
  if (logoId != null) {
    const cw = (cols[last - 1] || 14) * 7.2, w = 132, h = 84;
    ws.addImage(logoId, { tl: { col: last - 1 + Math.max(0, (cw - w) / 2 / cw), row: 1.06 }, ext: { width: w, height: h }, editAs: 'oneCell' });
  }
  ws._r = 7; return ws;
}
function xlSection(ws, text, span) {
  const r = ws._r; ws.mergeCells(r, 1, r, span); const c = ws.getCell(r, 1);
  c.value = text; c.font = { name: XFONT, size: 12, bold: true, color: { argb: XL.oliveD } };
  c.border = { bottom: { style: 'medium', color: { argb: XL.goldD } } }; c.alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getRow(r).height = 24; ws._r = r + 1;
}
// جدول: head = [{t, f?: 'money'|'int'|'pct'|'text'|'date', w?}] ، rows = array of arrays ، total = {label, sums: [col indexes]}
function xlTable(ws, head, rows, opt) {
  opt = opt || {}; const r0 = ws._r;
  head.forEach((h, i) => { const c = ws.getCell(r0, i + 1); c.value = h.t; c.font = { name: XFONT, size: 10, bold: true, color: { argb: XL.gold } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.olive } }; c.alignment = { horizontal: i === 0 ? 'right' : 'center', vertical: 'middle', wrapText: true }; c.border = box(XL.olive); });
  ws.getRow(r0).height = 26;
  rows.forEach((row, k) => {
    const rr = r0 + 1 + k;
    row.forEach((v, i) => { const c = ws.getCell(rr, i + 1); const f = head[i].f;
      c.value = v == null || v === '' ? (f === 'money' || f === 'int' ? 0 : '') : v;
      c.font = { name: XFONT, size: 10, color: { argb: XL.ink }, bold: i === 0 && !!opt.boldFirst };
      c.border = box(); if (k % 2) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.zebra } };
      c.alignment = { horizontal: f === 'money' || f === 'int' || f === 'pct' ? 'center' : 'right', vertical: 'middle', wrapText: f === 'wrap' };
      if (f === 'money') c.numFmt = MONEY; if (f === 'int') c.numFmt = '#,##0'; if (f === 'pct') c.numFmt = '0.0%'; });
    if (opt.rowStyle) opt.rowStyle(ws.getRow(rr), row);
  });
  let end = r0 + rows.length;
  if (opt.total && rows.length) {
    end++; const tr = ws.getRow(end); tr.height = 24;
    head.forEach((h, i) => { const c = ws.getCell(end, i + 1); c.border = box(XL.goldD); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL.cream2 } };
      c.font = { name: XFONT, size: 10, bold: true, color: { argb: XL.oliveD } }; c.alignment = { horizontal: i === 0 ? 'right' : 'center', vertical: 'middle' };
      if (i === 0) c.value = opt.total.label || 'الإجمالي';
      else if (opt.total.sums.includes(i)) { const L = ws.getColumn(i + 1).letter; const res = rows.reduce((s, r) => s + (+r[i] || 0), 0);
        c.value = { formula: `SUM(${L}${r0 + 1}:${L}${r0 + rows.length})`, result: res }; c.numFmt = h.f === 'int' ? '#,##0' : MONEY; } });
  }
  if (!rows.length) { ws.mergeCells(r0 + 1, 1, r0 + 1, head.length); const c = ws.getCell(r0 + 1, 1); c.value = 'مفيش بيانات في الفترة دي'; c.font = { name: XFONT, size: 10, italic: true, color: { argb: XL.muted } }; c.alignment = { horizontal: 'center' }; end++; }
  ws._r = end + 2; return { r0, end };
}
// قائمة مالية: [label, value, kind] kind: '' | 'sub' (إجمالي فرعي) | 'net' (النهائي)
function xlStatement(ws, lines, span) {
  lines.forEach(([l, v, k]) => {
    const r = ws._r++; ws.mergeCells(r, 1, r, span - 1);
    const a = ws.getCell(r, 1), b = ws.getCell(r, span);
    a.value = l; b.value = +v || 0; b.numFmt = MONEY; ws.getRow(r).height = k === 'net' ? 26 : 21;
    const fill = k === 'net' ? XL.olive : k === 'sub' ? XL.cream2 : null;
    [a, b].forEach(c => { c.border = { bottom: thin(k ? XL.goldD : XL.line) }; c.alignment = { horizontal: c === a ? 'right' : 'center', vertical: 'middle', indent: c === a && !k ? 1 : 0 };
      c.font = { name: XFONT, size: k === 'net' ? 12 : 10, bold: !!k, color: { argb: k === 'net' ? (c === a ? XL.white : XL.gold) : k === 'sub' ? XL.oliveD : XL.ink } };
      if (fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } }; });
  });
  ws._r += 1;
}
// مربعات الأرقام الرئيسية في صفحة الملخص (2 عمود لكل مربع)
function xlTiles(ws, tiles, perRow) {
  perRow = perRow || 3;
  for (let i = 0; i < tiles.length; i += perRow) {
    const r = ws._r;
    tiles.slice(i, i + perRow).forEach((t, k) => {
      const c1 = k * 2 + 1; ws.mergeCells(r, c1, r, c1 + 1); ws.mergeCells(r + 1, c1, r + 1, c1 + 1);
      const L = ws.getCell(r, c1), V = ws.getCell(r + 1, c1); const dark = !!t.dark;
      L.value = t.l; V.value = t.v; if (typeof t.v === 'number') V.numFmt = t.f === 'int' ? '#,##0' : t.f === 'pct' ? '0.0%' : MONEY;
      [L, V].forEach(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: dark ? XL.olive : XL.cream } }; c.alignment = { horizontal: 'center', vertical: 'middle' }; });
      L.font = { name: XFONT, size: 9, color: { argb: dark ? XL.gold : XL.muted } }; V.font = { name: XFONT, size: 15, bold: true, color: { argb: dark ? XL.white : XL.oliveD } };
      for (const cc of [c1, c1 + 1]) { ws.getCell(r, cc).border = { top: thin(dark ? XL.olive : XL.goldD), left: cc === c1 + 1 ? thin(dark ? XL.olive : XL.goldD) : undefined, right: cc === c1 ? thin(dark ? XL.olive : XL.goldD) : undefined };
        ws.getCell(r + 1, cc).border = { bottom: thin(dark ? XL.olive : XL.goldD), left: cc === c1 + 1 ? thin(dark ? XL.olive : XL.goldD) : undefined, right: cc === c1 ? thin(dark ? XL.olive : XL.goldD) : undefined }; }
    });
    ws.getRow(r).height = 20; ws.getRow(r + 1).height = 32; ws._r = r + 3;
  }
}
function xlNote(ws, text, span) { const r = ws._r; ws.mergeCells(r, 1, r, span); const c = ws.getCell(r, 1); c.value = text; c.font = { name: XFONT, size: 9, italic: true, color: { argb: XL.muted } }; c.alignment = { horizontal: 'right', wrapText: true }; ws.getRow(r).height = 30; ws._r = r + 2; }
async function xlSave(wb, name) {
  wb.creator = 'KATF POS'; wb.company = 'كتف · KATF Specialty Café'; wb.created = new Date(); wb.title = name;
  const buf = await wb.xlsx.writeBuffer();
  const a = el('a', { href: URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), download: name + '.xlsx' });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
const EXPPAY = { drawer: 'من الخزنة', instapay: 'إنستاباي', vodafone: 'فودافون كاش', outside: 'كاش من بره الخزنة' };
const payOf = r => r.pay_method || (r.from_drawer ? 'drawer' : 'outside');
const dayName = d => DAYS[new Date(d + 'T12:00').getDay()];
const stamp = () => 'اتعمل ' + ymd(new Date()) + ' ' + tm(new Date()) + ' · بواسطة ' + (S.me ? S.me.name : '');

// الملف الكامل للفترة: ملخص، قائمة الدخل، المبيعات اليومية، الأصناف، المصروفات، الفواتير، الشيفتات، الموظفين، المخزون
async function exportExcel(a, b, label) {
  const ExcelJS = await xlLib();
  const [r, orders, items, staff, moves, inv] = await Promise.all([rpc('report', { p_from: a, p_to: b }),
    fetchAll('orders', '*', x => x.gte('biz', a).lte('biz', b).order('created_at')), fetchAll('order_items', 'order_id,name,qty,price'),
    q(sb.from('staff').select('id,name,role')), fetchAll('cash_moves', '*', x => x.gte('biz', a).lte('biz', b).order('created_at')), rpc('inventory')]);
  const nm = Object.fromEntries(staff.map(s => [s.id, s.name]));
  const wb = new ExcelJS.Workbook(); const logo = await xlLogo(wb);
  const period = a === b ? dayName(a) + ' ' + a : 'من ' + a + ' إلى ' + b;
  const sub = (label ? label + ' · ' : '') + period + ' · ' + stamp();
  const pct = (x, y) => y ? x / y : 0;

  // 1) الملخص
  let ws = xlSheet(wb, 'الملخص', 'كتف · الملخص المالي', sub, [26, 16, 16, 16, 16, 16], logo);
  xlTiles(ws, [{ l: 'إجمالي المبيعات', v: +r.gross, dark: true }, { l: 'عدد الطلبات', v: +r.n, f: 'int' }, { l: 'متوسط الفاتورة', v: +r.avg },
    { l: 'مجمل الربح', v: +r.gp }, { l: 'إجمالي المصروفات', v: +r.exp_all || 0 }, { l: 'صافي الربح بعد الضرائب', v: +r.np, dark: true },
    { l: 'هامش مجمل الربح', v: pct(+r.gp, +r.net), f: 'pct' }, { l: 'نسبة تكلفة الخامات', v: pct(+r.cost, +r.net), f: 'pct' }, { l: 'هامش صافي الربح', v: pct(+r.np, +r.net), f: 'pct' }]);
  xlSection(ws, 'المبيعات حسب طريقة الدفع', 6);
  xlTable(ws, [{ t: 'طريقة الدفع' }, { t: 'عدد الطلبات', f: 'int' }, { t: 'المبلغ', f: 'money' }, { t: 'النسبة', f: 'pct' }].concat([{ t: '' }, { t: '' }]).slice(0, 4),
    Object.entries(PAY).map(([k, v]) => [v, +r.pay[k].n, +r.pay[k].amt, pct(+r.pay[k].amt, +r.gross)]), { total: { sums: [1, 2] } });
  xlSection(ws, 'المصروفات حسب طريقة الدفع', 6);
  xlTable(ws, [{ t: 'طريقة الدفع' }, { t: 'المبلغ', f: 'money' }, { t: 'النسبة', f: 'pct' }],
    Object.entries(EXPPAY).map(([k, v]) => [v, +(r.exp_pay || {})[k] || 0, pct(+(r.exp_pay || {})[k] || 0, +r.exp_all || 0)]), { total: { sums: [1] } });
  xlSection(ws, 'حركة الخزنة', 6);
  xlTable(ws, [{ t: 'البند' }, { t: 'المبلغ', f: 'money' }], [['مبيعات كاش', +r.pay.cash.amt], ['مصروفات اتدفعت من الدرج', +r.exp_cash], ['مسحوبات طوارئ', +r.wd],
    ['إيداعات فلوس حي', +r.cin], ['خصومات', +r.disc], ['فواتير ملغاة (' + r.void_n + ')', +r.void_amt]]);
  xlNote(ws, 'الأرقام دي طالعة من نظام كتف مباشرة. ضريبة الدخل محسوبة تقديريًا بنسبة ' + r.inc_tax_rate + '% للمتابعة، والإقرار الرسمي بيتعمل مع المحاسب.', 6);

  // 2) قائمة الدخل
  ws = xlSheet(wb, 'قائمة الدخل', 'قائمة الدخل', sub, [34, 14, 14, 18], logo);
  xlSection(ws, 'قائمة الدخل عن ' + period, 4);
  xlStatement(ws, [['إجمالي المبيعات', r.gross], ['(−) ضريبة القيمة المضافة ' + r.vat_rate + '%', r.vat], ['صافي المبيعات', r.net, 'sub'],
    ['(−) تكلفة البضاعة المباعة (الخامات)', r.cost], ['مجمل الربح', r.gp, 'sub'],
    ...Object.entries(r.exp).map(([k, v]) => ['(−) ' + k, v]), ['(−) هالك وعجز جرد', r.shrink], ['ربح التشغيل', r.op, 'sub'],
    ['(−) ضريبة الدخل التقديرية ' + r.inc_tax_rate + '%', r.inc_tax], ['صافي الربح بعد الضرائب', r.np, 'net']], 4);
  xlSection(ws, 'مؤشرات', 4);
  xlTable(ws, [{ t: 'المؤشر' }, { t: 'القيمة', f: 'pct' }], [['هامش مجمل الربح', pct(+r.gp, +r.net)], ['نسبة تكلفة الخامات (Food Cost)', pct(+r.cost, +r.net)],
    ['هامش ربح التشغيل', pct(+r.op, +r.net)], ['هامش صافي الربح', pct(+r.np, +r.net)]]);
  xlNote(ws, 'مشتريات الخامات (' + num(r.purchases) + ' ج.م) دخلت المخزون، وتكلفتها بتظهر في "تكلفة البضاعة المباعة" لما الصنف يتباع، عشان متتحسبش مرتين.', 4);

  // 3) المبيعات اليومية
  ws = xlSheet(wb, 'المبيعات اليومية', 'المبيعات يوم بيوم', sub, [14, 14, 12, 16, 16], logo);
  xlTable(ws, [{ t: 'التاريخ' }, { t: 'اليوم' }, { t: 'الطلبات', f: 'int' }, { t: 'المبيعات', f: 'money' }, { t: 'متوسط الفاتورة', f: 'money' }],
    r.by_day.map(d => [d.biz, dayName(d.biz), +d.n, +d.amt, d.n ? +d.amt / +d.n : 0]), { total: { sums: [2, 3] } });

  // 4) الأصناف
  ws = xlSheet(wb, 'الأصناف', 'مبيعات وربحية الأصناف', sub, [30, 10, 15, 15, 15, 11], logo);
  xlTable(ws, [{ t: 'الصنف' }, { t: 'الكمية', f: 'int' }, { t: 'المبيعات', f: 'money' }, { t: 'تكلفة الخامات', f: 'money' }, { t: 'مجمل الربح', f: 'money' }, { t: 'الهامش', f: 'pct' }],
    r.items.map(i => [i.name, +i.q, +i.amt, +i.cost, +i.amt - +i.cost, +i.cost ? pct(+i.amt - +i.cost, +i.amt) : 0]), { total: { sums: [1, 2, 3, 4] }, boldFirst: true });

  // 5) المصروفات والخزنة
  ws = xlSheet(wb, 'المصروفات', 'المصروفات وحركة الخزنة', sub, [12, 8, 11, 22, 30, 16, 14, 14], logo);
  const KIND = { exp: 'مصروف', wd: 'سحب نقدي', in: 'إيداع' };
  xlTable(ws, [{ t: 'التاريخ' }, { t: 'الوقت' }, { t: 'النوع' }, { t: 'البند' }, { t: 'البيان', f: 'wrap' }, { t: 'طريقة الدفع' }, { t: 'المبلغ', f: 'money' }, { t: 'بواسطة' }],
    moves.map(m => [m.biz, tm(m.created_at), KIND[m.kind], m.category, m.note, m.kind === 'exp' ? EXPPAY[m.pay_method || (m.from_drawer ? 'drawer' : 'outside')] : 'الخزنة', +m.amount, nm[m.created_by] || '—']),
    { total: { sums: [6] } });
  xlSection(ws, 'المصروفات حسب البند', 8);
  xlTable(ws, [{ t: 'البند' }, { t: 'المبلغ', f: 'money' }], Object.entries(r.exp_cat_all || {}).sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, +v]), { total: { sums: [1] } });

  // 6) الفواتير
  ws = xlSheet(wb, 'الفواتير', 'سجل الفواتير', sub, [13, 12, 8, 14, 40, 12, 10, 10, 12, 13, 10], logo);
  const ids = new Set(orders.map(o => o.id)); const byO = {};
  items.filter(i => ids.has(i.order_id)).forEach(i => (byO[i.order_id] = byO[i.order_id] || []).push(i.name + ' ×' + i.qty));
  xlTable(ws, [{ t: 'رقم الفاتورة' }, { t: 'التاريخ' }, { t: 'الوقت' }, { t: 'الكاشير' }, { t: 'الأصناف', f: 'wrap' }, { t: 'المجموع', f: 'money' }, { t: 'الخصم', f: 'money' },
    { t: 'الضريبة', f: 'money' }, { t: 'الإجمالي', f: 'money' }, { t: 'الدفع' }, { t: 'الحالة' }],
    orders.map(o => [o.no, o.biz, tm(o.created_at), nm[o.created_by] || '—', (byO[o.id] || []).join(' + '), +o.sub, +o.disc, +o.vat, o.status === 'paid' ? +o.total : 0, PAY[o.method], o.status === 'paid' ? 'مدفوعة' : 'ملغاة']),
    { total: { sums: [5, 6, 7, 8] }, rowStyle: (row, v) => { if (v[10] === 'ملغاة') row.eachCell(c => { c.font = Object.assign({}, c.font, { color: { argb: XL.red }, strike: true }); }); } });

  // 7) الشيفتات
  ws = xlSheet(wb, 'الشيفتات', 'الشيفتات وعدّ الدرج', sub, [12, 10, 30, 15, 15, 15, 15], logo);
  xlTable(ws, [{ t: 'التاريخ' }, { t: 'الشيفت' }, { t: 'الموجودين', f: 'wrap' }, { t: 'المبيعات', f: 'money' }, { t: 'المتوقع في الدرج', f: 'money' }, { t: 'المعدود', f: 'money' }, { t: 'العجز / الزيادة', f: 'money' }],
    r.shifts.map(s => [s.biz, SHS[s.type], s.people.join('، '), +s.gross, s.expected == null ? '' : +s.expected, s.counted == null ? '' : +s.counted, s.variance == null ? '' : +s.variance]),
    { total: { sums: [3, 6] } });

  // 8) الموظفين
  ws = xlSheet(wb, 'الموظفين', 'أداء الموظفين', sub, [20, 10, 10, 15, 14, 10, 14, 14], logo);
  xlTable(ws, [{ t: 'الموظف' }, { t: 'الدور' }, { t: 'الطلبات', f: 'int' }, { t: 'المبيعات', f: 'money' }, { t: 'الخصومات', f: 'money' }, { t: 'إلغاءات', f: 'int' }, { t: 'سحب نقدي', f: 'money' }, { t: 'مصروفات', f: 'money' }],
    r.staff.map(s => [s.name, ROLE[s.role], +s.n, +s.sales, +s.disc, +s.voids, +s.wd, +s.exp]), { total: { sums: [2, 3, 4, 5, 6, 7] }, boldFirst: true });

  // 9) المخزون (لحظة التصدير)
  xlInventorySheet(wb, inv || [], logo, 'رصيد لحظة التصدير · ' + stamp());

  await xlSave(wb, 'KATF-' + (label ? label.replace(/\s+/g, '-') + '-' : '') + (a === b ? a : a + '_' + b));
}
function xlInventorySheet(wb, inv, logo, sub) {
  const ws = xlSheet(wb, 'المخزون', 'كتف · المخزون', sub, [24, 10, 12, 12, 12, 13, 15, 13, 12], logo);
  const st = i => i.stock <= 0 ? 'نفد' : i.stock <= i.min_qty ? 'قرب يخلص' : (i.max_qty > 0 && i.stock > i.max_qty) ? 'فائض' : 'تمام';
  xlTable(ws, [{ t: 'الخامة' }, { t: 'الوحدة' }, { t: 'الرصيد', f: 'int' }, { t: 'الحد الأدنى', f: 'int' }, { t: 'الحد الأقصى', f: 'int' }, { t: 'تكلفة الوحدة', f: 'money' }, { t: 'القيمة بالتكلفة', f: 'money' }, { t: 'أقرب انتهاء' }, { t: 'الحالة' }],
    inv.map(i => [i.name, UNITS[i.unit], +i.stock, +i.min_qty, +i.max_qty, +i.unit_cost, Math.max(0, +i.stock) * +i.unit_cost, i.next_exp || '—', st(i)]),
    { total: { sums: [6] }, boldFirst: true, rowStyle: (row, v) => { const c = row.getCell(9); if (v[8] === 'نفد' || v[8] === 'قرب يخلص') { c.font = { name: XFONT, size: 10, bold: true, color: { argb: XL.white } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: v[8] === 'نفد' ? XL.red : 'FFC98A2B' } }; } else c.font = { name: XFONT, size: 10, color: { argb: XL.green }, bold: true }; } });
  return ws;
}
async function exportInventory(inv) {
  const ExcelJS = await xlLib(); const wb = new ExcelJS.Workbook(); const logo = await xlLogo(wb);
  xlInventorySheet(wb, inv, logo, stamp()); await xlSave(wb, 'KATF-المخزون-' + ymd(new Date()));
}
// نافذة التصدير الكامل
function excelDlg() {
  const t = S.biz; const wk = addDays(t, -((new Date(t + 'T12:00').getDay() + 1) % 7)); const m0 = t.slice(0, 8) + '01';
  const f = el('input', { class: 'i', type: 'date', value: m0 }), to = el('input', { class: 'i', type: 'date', value: t });
  const go = (a, b, l) => e => act(e.currentTarget, async () => { await exportExcel(a, b, l); toast('اتحمل ملف الإكسل'); });
  const ov = modal([el('div', { class: 'xlh' }, el('div', { class: 'xli' }, 'X'), el('div', null, el('h3', { style: 'margin:0' }, 'تصدير Excel'),
    el('p', { class: 'small muted', style: 'margin:2px 0 0' }, 'ملف واحد منظم بهوية كتف: الملخص، قائمة الدخل، المبيعات، الأصناف، المصروفات، الفواتير، الشيفتات، الموظفين والمخزون.'))),
    el('div', { class: 'xlq' },
      el('button', { class: 'xlb', onclick: go(t, t, 'تقفيل يوم') }, el('b', null, 'اليوم'), el('span', null, t)),
      el('button', { class: 'xlb', onclick: go(wk, t, 'الأسبوع') }, el('b', null, 'الأسبوع ده'), el('span', null, wk + ' ← ' + t)),
      el('button', { class: 'xlb', onclick: go(m0, t, 'الشهر') }, el('b', null, 'الشهر ده'), el('span', null, m0 + ' ← ' + t))),
    el('div', { class: 'row', style: 'margin-top:14px' }, el('label', { class: 'f' }, 'من', f), el('label', { class: 'f' }, 'إلى', to),
      el('button', { class: 'btn', onclick: e => go(f.value, to.value, 'فترة')(e) }, 'تصدير الفترة')),
    el('div', { class: 'acts' }, el('button', { class: 'btn o', onclick: () => ov.remove() }, 'إغلاق'))]);
}
