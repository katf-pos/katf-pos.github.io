'use strict';
/* =====================================================================
   كتف · نظام الكاشير والإدارة
   الواجهة دي بتتكلم مع Supabase بس. كل عملية حساسة بتتنفذ على السيرفر
   وبتتأكد من صلاحية المستخدم هناك، فالصفحة نفسها مش مصدر ثقة.
   ===================================================================== */
const CFG = window.KATF_CONFIG;
const sb = window.supabase.createClient(CFG.url, CFG.anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'katf-pos-auth' } });
const $ = s => document.querySelector(s);
// append/replaceChildren بيتجاهلوا القيم الفاضية (null/false) عشان الشروط جوه الواجهة
for (const fn of ['append', 'replaceChildren']) { const o = Element.prototype[fn]; Element.prototype[fn] = function (...k) { return o.apply(this, k.flat(9).filter(x => x != null && x !== false)); }; }

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k]; if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else if (k === 'value') e.value = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) { if (c == null || c === false) continue; e.append(c instanceof Node ? c : String(c)); }
  return e;
}
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
function addDays(s, n) { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); }
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function fmt(n) { n = Math.round((+n || 0) * 100) / 100; return n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج.م'; }
function num(n, d = 2) { return (Math.round((+n || 0) * 10 ** d) / 10 ** d).toLocaleString('en-US', { maximumFractionDigits: d }); }
function tm(ts) { if (!ts) return '—'; const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function dt(ts) { if (!ts) return '—'; const d = new Date(ts); return ymd(d) + ' ' + tm(ts); }
const PAY = { cash: 'كاش', instapay: 'إنستاباي', visa: 'فيزا', wallet: 'محفظة إلكترونية' };
const PAYN = Object.assign({ split: 'كاش + فيزا' }, PAY);
const PAYB = Object.assign({}, PAY, { split: 'كاش + فيزا' });
const vinDef = () => S.settings.vat_incl !== false;
const vinGet = () => { if (!S.me) return vinDef(); let v = null; try { v = localStorage.getItem('katf_vin'); } catch (e) { } return v == null ? vinDef() : v === '1'; };
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || !window._posVin) return;
  if (e.code === 'KeyD' || e.key === 'd' || e.key === 'D') { e.preventDefault(); window._posVin(true); }
  else if ((e.code === 'KeyR' || e.key === 'r' || e.key === 'R')) { e.preventDefault(); window._posVin(false); }
});
const ROLE = { staff: 'موظف', manager: 'مدير', owner: 'المالك' };
const roleName = p => p && p.is_admin ? 'المطور' : ROLE[p && p.role] || '';
const SH = { m: 'الصباحي (8ص–4م)', e: 'المسائي (4م–1ص)' };
const SHS = { m: 'الصباحي', e: 'المسائي' };
const UNITS = { g: 'جرام', ml: 'مل', pc: 'قطعة' };
const TAKEAWAY_CAT = 'عروض التيك اواي'; // بتظهر في تبويبها بس، مش في «الكل» ولا في البحث
const EXPCATS = ['تكاليف خامات', 'مصاريف مدفوعة', 'مرتبات', 'فواتير (كهرباء/مياه/غاز/نت)', 'نثريات', 'إيجار', 'صيانة', 'أخرى'];
const ACT = { login: 'دخول', logout: 'خروج', setup: 'تجهيز النظام', staff_add: 'إضافة موظف', staff_edit: 'تعديل موظف', discount: 'خصم', void: 'إلغاء فاتورة',
  approve_fail: 'موافقة مدير غلط', shift_open: 'فتح شيفت', shift_close: 'تقفيل شيفت', day_close: 'تقفيل يوم', exp: 'مصروف', wd: 'سحب نقدي', in: 'إيداع فلوس حي',
  ing_add: 'إضافة خامة', ing_edit: 'تعديل خامة', batch: 'استلام خامات', waste: 'هالك', adj: 'تسوية جرد', product_add: 'صنف جديد', product_edit: 'تعديل صنف',
  settings: 'تعديل الإعدادات', mail_key: 'مفتاح الإيميل', reprint: 'إعادة طباعة', drawer: 'فتح الدرج', tab_remove: 'شيل صنف من حساب مفتوح', tab_merge: 'تجميع حسابات' };

const S = { me: null, settings: {}, shift: null, biz: null, dayClosed: false, mailReady: false, products: [], view: 'pos',
  cart: [], cat: '', q: '', disc: { t: 'amt', v: 0, appr: null }, pay: 'cash', rcv: '', split: '', cust: '', vin: null, tab: null, tabs: [], lastAct: Date.now(), busy: false };
const can = r => S.me && (r === 'staff' || (r === 'manager' && ['manager', 'owner'].includes(S.me.role)) || (r === 'owner' && S.me.role === 'owner'));

function toast(msg, bad) { const d = el('div', { class: bad ? 'bad' : '' }, msg); $('#toast').append(d); setTimeout(() => d.remove(), bad ? 7000 : 3500); }
function modal(content, wide) {
  const ov = el('div', { class: 'ov', role: 'dialog', 'aria-modal': 'true' }); const box = el('div', { class: 'dlg' + (wide ? ' wide' : '') }, content); ov.append(box);
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') ov.remove(); }); $('#ovRoot').append(ov);
  const f = box.querySelector('input,select,textarea,button'); f && f.focus(); return ov;
}
function closeModals() { $('#ovRoot').innerHTML = ''; }
function errMsg(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'اسم المستخدم أو الباسورد غلط';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'مفيش اتصال بالإنترنت. اتأكد من النت وحاول تاني';
  if (/JWT|token/i.test(m)) return 'الجلسة انتهت، سجّل دخول تاني';
  if (/rate limit|too many/i.test(m)) return 'محاولات كتير. استنى دقيقة وحاول تاني';
  return m;
}
async function rpc(fn, args) { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw error; if (data && typeof data === 'object' && !Array.isArray(data) && data.error) throw new Error(data.error); return data; }
async function q(promise) { const { data, error } = await promise; if (error) throw error; return data; }
async function act(btn, fn) {
  if (S.busy) return; S.busy = true; const old = btn && btn.textContent; if (btn) { btn.disabled = true; btn.textContent = '...'; }
  try { return await fn(); } catch (e) { console.error(e); toast(errMsg(e), true); if (/الجلسة انتهت/.test(errMsg(e))) logout(true); }
  finally { S.busy = false; if (btn) { btn.disabled = false; btn.textContent = old; } }
}
function download(name, text, type) {
  const b = new Blob([text], { type: type || 'text/plain;charset=utf-8' }); const a = el('a', { href: URL.createObjectURL(b), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function csv(rows) { return '﻿' + rows.map(r => r.map(v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'); }
const wm = (cls) => el('div', { class: 'wm ' + (cls || '') }, el('span', { class: 'ar' }, 'كتف'), el('span', { class: 'en' }, 'KATF'));

/* ============================ boot / auth ============================ */
function renderLoading() { $('#app').replaceChildren(el('div', { class: 'loading' }, wm())); }

async function boot() {
  renderLoading();
  try {
    const { data } = await sb.auth.getSession();
    if (data.session && await loadMe()) { renderApp(); return; }
    renderLogin();
  } catch (e) {
    $('#app').replaceChildren(el('div', { class: 'loading' }, el('div', { style: 'text-align:center;color:var(--gold-l)' }, wm(),
      el('p', null, 'تعذّر الاتصال بالسيرفر: ' + errMsg(e)), el('button', { class: 'btn g', onclick: boot }, 'حاول تاني'))));
  }
}
async function loadMe() {
  const w = await rpc('whoami');
  if (!w || !w.me) { await sb.auth.signOut(); return false; }
  S.me = w.me; S.settings = w.settings || {}; S.shift = w.shift || null; S.biz = w.biz; S.dayClosed = w.day_closed; S.mailReady = w.mail_ready;
  return true;
}
async function refreshMe() { try { if (!(await loadMe())) return logout(true); } catch (e) { console.warn(e); } }

function loginBg() {
  const all = (CFG.photos || []).filter(p => (p.fit || 'cover') === 'cover');
  const photos = all.length ? all : [{ src: 'assets/katf-logo.jpg' }];
  const imgs = photos.map((p, i) => el('div', { class: 'ph' + (i === 0 ? ' on' : ''), style: `background-image:url('${p.src}')` }));
  const dots = photos.map((_, i) => el('i', { class: i === 0 ? 'on' : '' }));
  clearInterval(S.slideT);
  if (imgs.length > 1) { let k = 0; S.slideT = setInterval(() => {
    if (!document.body.contains(imgs[0])) return clearInterval(S.slideT);
    imgs[k].classList.remove('on'); dots[k].classList.remove('on'); k = (k + 1) % imgs.length;
    imgs[k].classList.add('on'); dots[k].classList.remove('on'); void dots[k].offsetWidth; dots[k].classList.add('on'); }, 7000); }
  return { bg: el('div', { class: 'lbg', 'aria-hidden': 'true' }, imgs), dots: el('div', { class: 'ldots', 'aria-hidden': 'true' }, dots) };
}
function pwField(id, label, ac) {
  const inp = el('input', { id, type: 'password', autocomplete: ac || 'current-password', required: true, minlength: 6 });
  const tg = el('button', { type: 'button', 'aria-label': 'إظهار الباسورد', onclick: () => { inp.type = inp.type === 'password' ? 'text' : 'password'; tg.textContent = inp.type === 'password' ? 'إظهار' : 'إخفاء'; } }, 'إظهار');
  return el('label', { class: 'fld' }, label, el('div', { class: 'pw' }, inp, tg));
}
function renderLogin(msg) {
  S.me = null;
  const msgEl = el('div', { class: 'lmsg', role: 'alert' }, msg || '');
  const u = el('input', { id: 'lu', autocomplete: 'username', required: true, autocapitalize: 'off', spellcheck: 'false', dir: 'ltr', style: 'text-align:right' });
  const btn = el('button', { class: 'btn big', type: 'submit' }, 'تسجيل الدخول');
  const form = el('form', { class: 'form', onsubmit: async e => {
    e.preventDefault(); msgEl.textContent = '';
    const user = u.value.trim().toLowerCase(), pw = $('#lp').value;
    if (!user || !pw) { msgEl.textContent = 'اكتب اسم المستخدم والباسورد'; return; }
    btn.disabled = true; btn.textContent = 'جارِ الدخول...';
    try {
      const { error } = await sb.auth.signInWithPassword({ email: user + '@katf.local', password: pw });
      if (error) throw error;
      if (!(await loadMe())) throw new Error('الحساب ده موقوف أو مش موجود. كلّم المالك');
      rpc('log_event', { p_action: 'login', p_details: {} }).catch(() => {});
      S.view = defaultView(); renderApp();
    } catch (er) { msgEl.textContent = errMsg(er); btn.disabled = false; btn.textContent = 'تسجيل الدخول'; }
  } },
    el('div', { class: 'lmark' }, wm(), el('div', { class: 'sep' }, 'CAFÉ')),
    el('div', { class: 'lhead' }, el('h1', null, 'تسجيل الدخول'), el('p', null, 'نظام الكاشير والإدارة')),
    el('label', { class: 'fld' }, 'اسم المستخدم', u), pwField('lp', 'الباسورد'),
    btn, msgEl);
  const { bg, dots } = loginBg();
  $('#app').replaceChildren(el('div', { class: 'login' }, bg, el('div', { class: 'lshade', 'aria-hidden': 'true' }),
    el('header', { class: 'ltop' }, el('span', { class: 'k' }, 'KATF'), el('span', { class: 'd' }), el('span', { class: 'c' }, 'SPECIALTY CAFÉ')),
    el('section', { class: 'lcenter' }, el('div', { class: 'glass' }, form)),
    el('footer', { class: 'lfoot' }, el('div', { class: 'lock' }, lockIcon(), 'اتصال آمن'), dots, el('span', { class: 'yr' }, '© ' + new Date().getFullYear() + ' KATF'))));
  setTimeout(() => u.focus(), 50);
}
function lockIcon() {
  return svg('svg', { viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': 'true' },
    svg('rect', { x: 5, y: 10.5, width: 14, height: 10, rx: 2.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }),
    svg('path', { d: 'M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
}
async function logout(expired) {
  try { if (S.me && !expired) await rpc('log_event', { p_action: 'logout', p_details: {} }); } catch (e) { }
  await sb.auth.signOut().catch(() => {});
  S.me = null; S.cart = []; closeModals(); renderLogin(expired ? 'الجلسة انتهت، سجّل دخول تاني' : '');
}
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { S.lastAct = Date.now(); }, true));
setInterval(() => { if (S.me && Date.now() - S.lastAct > (+S.settings.idle_min || 10) * 60000) { toast('تم تسجيل الخروج بسبب عدم النشاط'); logout(); } }, 30000);
setInterval(() => { if (S.me && !document.hidden) refreshMe().then(() => { if (S.view === 'pos' || S.view === 'shift') rerenderTop(); }); }, 60000);

/* ============================ shell ============================ */
const VIEWS = [
  ['pos', 'الكاشير', 'staff'], ['orders', 'الطلبات', 'staff'], ['disc', 'الخصومات', 'manager'], ['shift', 'الشيفت', 'staff'], ['cash', 'الخزنة والمصروفات', 'staff'],
  ['inv', 'المخزون', 'owner'], ['menu', 'المنيو والريسبي', 'manager'], ['dash', 'الداشبورد', 'owner'], ['closing', 'تقفيل الحسابات', 'owner'],
  ['staff', 'الموظفين', 'admin'], ['audit', 'سجل الرقابة', 'owner'], ['settings', 'الإعدادات', 'admin']];
// المشرف: موظف عادي + إضافة خامات واستلامها، تسجيل المصروفات، تقفيل الشيفت واليوم
const isSuper = () => !!(can('manager') || (S.me && S.me.supervisor));
const canView = v => v[2] === 'admin' ? !!(S.me && S.me.is_admin) : v[2] === 'super' ? isSuper() : can(v[2]);
const defaultView = () => S.me.role === 'owner' ? 'dash' : 'pos';
function topBar() {
  const sh = S.shift;
  return el('header', { class: 'top', id: 'top' }, wm(),
    el('nav', { class: 'nav', 'aria-label': 'الأقسام' }, VIEWS.filter(canView).map(([k, t]) =>
      el('button', { 'aria-current': S.view === k ? 'page' : null, onclick: () => { S.view = k; renderApp(); } }, t))),
    el('div', { class: 'who' },
      sh ? el('span', { class: 'pill on' }, 'شيفت ' + SHS[sh.type] + ' مفتوح') : el('span', { class: 'pill off' }, 'مفيش شيفت مفتوح'),
      S.dayClosed ? el('span', { class: 'pill w' }, 'اليوم متقفل') : null,
      can('owner') ? el('button', { class: 'xlbtn', title: 'تصدير السيستم كله Excel', 'aria-label': 'تصدير Excel', onclick: excelDlg }, xlIcon(), el('span', null, 'Excel')) : null,
      el('span', null, el('b', null, S.me.name), ' · ', roleName(S.me)),
      el('button', { class: 'btn ghost sm', onclick: () => logout() }, 'خروج')));
}
function xlIcon() {
  return svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' },
    svg('rect', { x: 3, y: 3, width: 18, height: 18, rx: 4, fill: '#D6C29A' }),
    svg('path', { d: 'M8 7.5l8 9M16 7.5l-8 9', stroke: '#3A4134', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
}
function rerenderTop() { const t = $('#top'); if (t) t.replaceWith(topBar()); }
const VIEWFN = {};
async function renderApp() {
  if (!S.me) return renderLogin();
  if (!VIEWS.find(v => v[0] === S.view && canView(v))) S.view = defaultView();
  const main = el('main', null, el('div', { class: 'empty' }, 'جارِ التحميل...'));
  $('#app').replaceChildren(topBar(), main);
  try { const v = await VIEWFN[S.view](); main.replaceChildren(v); }
  catch (e) { console.error(e); main.replaceChildren(el('div', { class: 'notice bad' }, 'حصلت مشكلة: ' + errMsg(e), ' ', el('button', { class: 'btn sm', onclick: renderApp }, 'إعادة المحاولة'))); }
}
function kpi(l, v, dark) { return el('div', { class: 'kpi' + (dark ? ' dark' : '') }, el('div', { class: 'l' }, l), el('div', { class: 'v' }, v)); }
function table(head, rows, foot) {
  return el('div', { class: 'tw' }, el('table', { class: 't' }, el('thead', null, el('tr', null, head.map(h => el('th', null, h)))),
    el('tbody', null, rows.length ? rows : el('tr', null, el('td', { colspan: head.length, class: 'empty' }, 'لا يوجد بيانات')), foot || null)));
}

/* ============================ approval ============================ */
function approveDlg(reason) {
  return new Promise(res => {
    const u = el('input', { class: 'i', dir: 'ltr', autocapitalize: 'off', autocomplete: 'off' }), p = el('input', { class: 'i', type: 'password', autocomplete: 'off' });
    const done = v => { ov.remove(); res(v); };
    const ov = modal(el('form', { onsubmit: e => { e.preventDefault(); if (!u.value || !p.value) return; done({ user: u.value.trim().toLowerCase(), pw: p.value }); } },
      el('h3', null, 'موافقة مدير'), el('p', { class: 'notice warn' }, reason),
      el('div', { class: 'grid' }, el('label', { class: 'f' }, 'اسم مستخدم المدير', u), el('label', { class: 'f' }, 'باسورد المدير', p)),
      el('div', { class: 'acts' }, el('button', { class: 'btn', type: 'submit' }, 'موافقة'), el('button', { class: 'btn o', type: 'button', onclick: () => done(null) }, 'إلغاء'))));
  });
}

/* ============================ POS ============================ */
async function loadProducts() { S.products = await q(sb.from('products').select('id,name,cat,price,active,sort').order('sort')); }
function cartTotals() {
  const sub = S.cart.reduce((s, l) => s + l.price * l.qty, 0);
  let disc = 0; if (S.disc.v > 0) disc = S.disc.t === 'pct' ? Math.round(sub * Math.min(S.disc.v, 100)) / 100 : Math.min(S.disc.v, sub);
  const vr = +S.settings.vat || 0; let vat, total;
  S.vin = vinGet();
  if (S.vin) { total = sub - disc; vat = Math.round(total * vr / (100 + vr) * 100) / 100; } else { vat = Math.round((sub - disc) * vr) / 100; total = sub - disc + vat; }
  return { sub, disc, vat, total };
}
VIEWFN.pos = async () => {
  await loadProducts();
  const wrap = el('div', { class: 'pos' }); const left = el('div'), right = el('div', { class: 'cart' });
  wrap.append(left, right);
  const draw = () => {
    const act = S.products.filter(p => p.active);
    const cats = [...new Set(act.map(p => p.cat))];
    const sh = S.shift; const prodsEl = el('div', { class: 'prods' });
    left.replaceChildren(
      !sh ? el('div', { class: 'notice bad', style: 'margin-bottom:12px' }, 'مفيش شيفت مفتوح. ', S.dayClosed ? 'اليوم اتقفل' : el('button', { class: 'btn sm', onclick: () => openShiftDlg() }, 'افتح شيفت')) : null,
      el('div', { class: 'row', style: 'margin-bottom:10px' }, el('input', { class: 'i', style: 'flex:1', placeholder: 'ابحث عن صنف...', value: S.q, oninput: e => { S.q = e.target.value; drawList(); } }),
        sh ? el('button', { class: 'btn o', onclick: () => cashDlg('exp', () => { }) }, 'تسجيل مصروف') : null,
        can('manager') ? el('button', { class: 'btn o', onclick: async e => window.act(e.currentTarget, async () => { const [costs, inv] = await Promise.all([rpc('menu_costs'), rpc('inventory')]); prodDlg(null, null, inv || [], async () => { await loadProducts(); draw(); }); }) }, '+ صنف جديد بالريسبي') : null),
      tabsStrip(),
      el('div', { class: 'cats' }, el('button', { 'aria-pressed': String(!S.cat), onclick: () => { S.cat = ''; draw(); } }, 'الكل'),
        cats.map(c => el('button', { 'aria-pressed': String(S.cat === c), onclick: () => { S.cat = c; draw(); } }, c))),
      prodsEl);
    function drawList() {
      const l2 = act.filter(p => (S.cat ? p.cat === S.cat : p.cat !== TAKEAWAY_CAT) && (!S.q || p.name.includes(S.q)));
      prodsEl.replaceChildren(...(l2.length ? l2.map(p => el('button', { class: 'prod', disabled: !sh, onclick: () => addToCart(p) }, el('span', { class: 'n' }, p.name), el('span', { class: 'p' }, fmt(p.price)))) : [el('div', { class: 'empty' }, 'مفيش أصناف')]));
    }
    drawList(); cart();
  };
  let tabRedraw = null;
  window._posVin = on => { if (!wrap.isConnected) { window._posVin = null; return; }
    try { localStorage.setItem('katf_vin', on ? '1' : '0'); } catch (e) { } S.vin = vinGet(); if (!(tabRedraw && tabRedraw())) cart(); };
  const payBtns = (cur, set) => el('div', { class: 'pays', style: 'margin-top:10px' }, Object.entries(PAYB).map(([k, v]) => el('button', { 'aria-pressed': String(cur === k), onclick: () => set(k) }, v)));
  const splitBox = (total, val, set) => { const c = +val || 0, ok = c > 0 && c < total; return el('div', { style: 'margin-top:10px' },
    el('div', { class: 'row' }, el('label', { class: 'f', style: 'flex:1' }, 'المبلغ الكاش', el('input', { class: 'i', inputmode: 'decimal', value: val, placeholder: '0', onchange: e => set(e.target.value.replace(/[^\d.]/g, '')) })),
      el('label', { class: 'f', style: 'flex:1' }, 'المبلغ على الفيزا', el('input', { class: 'i b', readonly: true, tabindex: -1, style: 'background:#f6f4ee', value: ok ? num(Math.round((total - c) * 100) / 100) : '—' }))),
    el('div', { class: 'small ' + (ok || !val ? 'muted' : 'red'), style: 'margin-top:4px' }, ok || !val ? 'اكتب الكاش والباقي بيتحسب فيزا تلقائي' : 'الكاش لازم يكون أكبر من صفر وأقل من ' + fmt(total))); };
  const addToCart = p => { const l = S.cart.find(x => x.pid === p.id && !x.note); if (l) l.qty++; else S.cart.push({ pid: p.id, name: p.name, price: +p.price, qty: 1, note: '' }); cart(); };
  const cart = () => {
    const t = cartTotals(); const sh = S.shift;
    const rcvN = +S.rcv || 0;
    right.replaceChildren(el('div', { class: 'card' },
      el('div', { class: 'head' }, el('h3', { style: 'margin:0' }, S.tab ? 'إضافة على ' + S.tab.label : 'الطلب الحالي'), (S.cart.length || S.tab) ? el('button', { class: 'btn o sm', onclick: () => { S.cart = []; S.tab = null; S.disc = { t: 'amt', v: 0, appr: null }; S.rcv = ''; S.split = ''; S.cust = ''; S.vin = null; cart(); } }, S.tab ? 'رجوع' : 'مسح') : null),
      S.tab ? el('p', { class: 'notice', style: 'margin:0' }, 'اختار الأصناف الجديدة من المنيو ودوس "إضافة على الحساب". الدفع بيكون من الحساب نفسه.') : null,
      S.cart.length ? S.cart.map((l, i) => el('div', { class: 'line' },
        el('div', null, el('div', { class: 'b' }, l.name), el('div', { class: 'small muted' }, fmt(l.price), l.note ? ' · ' + l.note : ''),
          el('button', { class: 'small', style: 'border:0;background:none;color:var(--olive);cursor:pointer;padding:0', onclick: () => { const n = prompt('ملاحظة على الصنف (مثلاً: بدون سكر)', l.note); if (n != null) { l.note = n.slice(0, 120); cart(); } } }, l.note ? 'تعديل الملاحظة' : '+ ملاحظة')),
        el('div', { class: 'qty' }, el('button', { 'aria-label': 'نقص', onclick: () => { l.qty--; if (l.qty < 1) S.cart.splice(i, 1); cart(); } }, '−'), el('span', { class: 'b' }, l.qty), el('button', { 'aria-label': 'زود', onclick: () => { if (l.qty < 99) l.qty++; cart(); } }, '+')),
        el('div', { class: 'b' }, num(l.price * l.qty)))) : el('div', { class: 'empty' }, 'اختار أصناف من المنيو'),
      el('div', { style: 'margin-top:8px' },
        el('div', { class: 'tot' }, el('span', null, 'المجموع'), el('span', null, fmt(t.sub))),
        el('div', { class: 'tot' }, el('span', null, 'الخصم ', can('manager') ? el('button', { class: 'btn o sm', disabled: !S.cart.length, onclick: discDlg }, S.disc.v ? 'تعديل' : 'إضافة خصم') : null), el('span', { class: t.disc ? 'red' : '' }, t.disc ? '−' + fmt(t.disc) : '—')),
        el('div', { class: 'tot muted small' }, el('span', null, 'ضريبة القيمة المضافة ' + (S.settings.vat || 0) + '%' + (S.vin ? ' (شاملة)' : '')), el('span', null, fmt(t.vat))),
        el('div', { class: 'tot big' }, el('span', null, S.vin ? 'الإجمالي' : 'الإجمالي شامل الضريبة'), el('span', null, fmt(t.total)))),
      S.tab ? null : el('label', { class: 'f', style: 'margin-top:10px' }, 'اسم العميل (اختياري)', el('input', { class: 'i', value: S.cust, maxlength: 60, placeholder: 'مثلاً: أستاذ محمد', oninput: e => { S.cust = e.target.value; } })),
      S.tab ? el('button', { class: 'btn g big', style: 'margin-top:12px', disabled: !S.cart.length || !sh, onclick: e => addToTab(e.currentTarget) }, 'إضافة على الحساب') : null,
      S.tab ? null : payBtns(S.pay, k => { S.pay = k; cart(); }),
      !S.tab && S.pay === 'split' ? splitBox(t.total, S.split, v => { S.split = v; cart(); }) : null,
      !S.tab && S.pay === 'cash' ? el('div', { style: 'margin-top:10px' },
        el('label', { class: 'f' }, 'المدفوع من العميل', el('input', { class: 'i', inputmode: 'decimal', value: S.rcv, placeholder: num(t.total), oninput: e => { S.rcv = e.target.value.replace(/[^\d.]/g, ''); const c = $('#chg'); if (c) c.textContent = (+S.rcv || 0) >= t.total ? 'الباقي للعميل: ' + fmt((+S.rcv || 0) - t.total) : ''; } })),
        el('div', { class: 'quick', style: 'margin-top:6px' }, [...new Set([t.total, Math.ceil(t.total / 50) * 50, Math.ceil(t.total / 100) * 100, Math.ceil(t.total / 200) * 200])].filter(v => v > 0).map(v => el('button', { onclick: () => { S.rcv = String(v); cart(); } }, num(v)))),
        el('div', { id: 'chg', class: 'b green', style: 'margin-top:6px' }, rcvN >= t.total && S.cart.length ? 'الباقي للعميل: ' + fmt(rcvN - t.total) : '')) : null,
      S.tab ? null : el('button', { class: 'btn g big', style: 'margin-top:12px', disabled: !S.cart.length || !sh, onclick: e => checkout(e.currentTarget) }, 'ادفع دلوقتي واطبع'),
      S.tab ? null : el('button', { class: 'btn o big', style: 'margin-top:8px', disabled: !S.cart.length || !sh || S.disc.v > 0, title: S.disc.v > 0 ? 'الخصم بيتعمل وقت الدفع' : '', onclick: () => openTabDlg() }, 'حساب مفتوح · يدفع بعدين'),
      can('owner') ? null : el('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'إلغاء الفاتورة للمالك بس')));
  };
  const resetCart = () => { S.cart = []; S.tab = null; S.disc = { t: 'amt', v: 0, appr: null }; S.rcv = ''; S.pay = 'cash'; S.split = ''; S.cust = ''; S.vin = null; };
  const items = () => S.cart.map(l => ({ pid: l.pid, qty: l.qty, note: l.note }));
  const withVat = sub => { const vr = +S.settings.vat || 0; return S.settings.vat_incl !== false ? +sub : Math.round(sub * (100 + vr)) / 100; };
  const reloadTabs = async () => { try { S.tabs = await rpc('tab_list') || []; } catch (e) { console.warn(e); } const st = $('#tabsStrip'); if (st) st.replaceWith(tabsStrip()); };
  function tabsStrip() {
    const mins = t => Math.max(0, Math.round((Date.now() - new Date(t.opened_at)) / 60000));
    return el('div', { id: 'tabsStrip', class: 'tabs-strip' },
      el('div', { class: 'tabs-h' }, el('b', null, 'الحسابات المفتوحة'), el('span', { class: 'pill n' }, S.tabs.length), el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, reloadTabs) }, 'تحديث')),
      S.tabs.length ? el('div', { class: 'tabs-l' }, S.tabs.map(t => el('button', { class: 'tabc' + (S.tab && S.tab.id === t.id ? ' on' : ''), onclick: () => tabDlg(t) },
        el('span', { class: 'b' }, t.label), el('span', { class: 'v' }, fmt(withVat(t.total))), el('span', { class: 'small muted' }, 'من ' + mins(t) + ' دقيقة · ' + t.opened_by))))
        : el('div', { class: 'small muted' }, 'مفيش حسابات مفتوحة. اعمل الطلب ودوس "حساب مفتوح" لو العميل هيدفع بعدين.'));
  }
  const addToTab = btn => act(btn, async () => {
    const lines = S.cart.map(l => ({ name: l.name, qty: l.qty, note: l.note }));
    const r = await rpc('tab_add', { p_tab: S.tab.id, p_items: items() }); printTicket({ tab_label: r.label, items: lines, extra: true }); resetCart(); cart(); await reloadTabs(); toast('اتضاف على ' + r.label);
  });
  function openTabDlg() {
    let kind = 'table', no = null;
    const busy = {}; S.tabs.filter(t => t.kind === 'table').forEach(t => { busy[t.table_no] = (busy[t.table_no] || 0) + 1; });
    const name = el('input', { class: 'i', placeholder: 'اختياري: اسم العميل' });
    const grid = el('div', { class: 'tbl-grid' }), kb = el('div', { class: 'pays', style: 'grid-template-columns:1fr 1fr' });
    const draw = () => {
      kb.replaceChildren(el('button', { 'aria-pressed': String(kind === 'table'), onclick: () => { kind = 'table'; draw(); } }, 'صالة (طربيزة)'), el('button', { 'aria-pressed': String(kind === 'takeaway'), onclick: () => { kind = 'takeaway'; no = null; draw(); } }, 'تيك أواي'));
      grid.style.display = kind === 'table' ? '' : 'none';
      grid.replaceChildren(...Array.from({ length: 20 }, (_, i) => i + 1).map(n => el('button', { 'aria-pressed': String(no === n), title: busy[n] ? 'عليها ' + busy[n] + ' حساب مفتوح' : '', onclick: () => { no = n; draw(); } }, n, busy[n] ? el('small', { class: 'pill w', style: 'margin-inline-start:4px' }, busy[n]) : null)));
    };
    draw();
    const ov = modal([el('h3', null, 'حساب مفتوح · العميل يدفع بعدين'), el('div', { class: 'kpis' }, kpi('قيمة الطلب', fmt(cartTotals().total), true)),
      el('div', { style: 'margin-top:10px' }, kb), grid, el('label', { class: 'f', style: 'margin-top:10px' }, 'اسم العميل', name),
      el('p', { class: 'small muted' }, 'الطربيزة ممكن يبقى عليها أكتر من حساب (كل عميل لوحده). الرقم الصغير جنب الطربيزة هو عدد الحسابات المفتوحة عليها. لو سبت الاسم فاضي هيتسمى "زبون 2" وهكذا.'),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
        if (kind === 'table' && !no) throw new Error('اختار رقم الطربيزة');
        if (kind === 'takeaway' && !name.value.trim()) throw new Error('اكتب اسم العميل عشان تعرفه وقت الحساب');
        const lines = S.cart.map(l => ({ name: l.name, qty: l.qty, note: l.note }));
        const r = await rpc('tab_open', { p_kind: kind, p_table: no, p_name: name.value.trim(), p_items: items() });
        printTicket({ tab_label: r.label, items: lines }); resetCart(); ov.remove(); cart(); await reloadTabs(); toast('اتفتح حساب ' + r.label);
      }) }, 'فتح الحساب'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  }
  function tabDlg(t) {
    const pick = Object.fromEntries(t.items.map(i => [i.id, i.qty]));
    let pay = 'cash', rcv = '', split = '', disc = { t: 'amt', v: 0, appr: null }; S.vin = vinGet();
    const body = el('div');
    const calc = () => {
      S.vin = vinGet();
      const sub = t.items.reduce((s, i) => s + i.price * (pick[i.id] || 0), 0);
      let d = 0; if (disc.v > 0) d = disc.t === 'pct' ? Math.round(sub * Math.min(disc.v, 100)) / 100 : Math.min(disc.v, sub);
      const vr = +S.settings.vat || 0; let vat, total;
      if (S.vin) { total = sub - d; vat = Math.round(total * vr / (100 + vr) * 100) / 100; } else { vat = Math.round((sub - d) * vr) / 100; total = sub - d + vat; }
      return { sub, d, vat, total };
    };
    const draw = () => {
      const c = calc(); const all = t.items.every(i => pick[i.id] === i.qty);
      body.replaceChildren(
        el('div', { class: 'row', style: 'justify-content:space-between' }, el('span', { class: 'small muted' }, 'اختار الكمية اللي هتتدفع من كل صنف. عشان تقسّم الحساب، قلّل الكميات.'),
          el('button', { class: 'btn o sm', onclick: () => { t.items.forEach(i => pick[i.id] = all ? 0 : i.qty); draw(); } }, all ? 'إلغاء الاختيار' : 'اختار الكل')),
        table(['الصنف', 'السعر', 'على الحساب', 'هيتدفع دلوقتي'], t.items.map(i => el('tr', null,
          el('td', { class: 'b' }, i.name, i.note ? el('div', { class: 'small muted' }, i.note) : null), el('td', null, num(i.price)), el('td', null, i.qty),
          el('td', null, el('div', { class: 'qty' }, el('button', { onclick: () => { pick[i.id] = Math.max(0, (pick[i.id] || 0) - 1); draw(); } }, '−'), el('span', { class: 'b' }, pick[i.id] || 0), el('button', { onclick: () => { pick[i.id] = Math.min(i.qty, (pick[i.id] || 0) + 1); draw(); } }, '+')))))),
        el('div', { style: 'margin-top:8px' },
          el('div', { class: 'tot' }, el('span', null, 'المجموع'), el('span', null, fmt(c.sub))),
          el('div', { class: 'tot' }, el('span', null, 'الخصم ', !can('manager') ? null : el('button', { class: 'btn o sm', disabled: !c.sub, onclick: async () => { const r = await tabDisc(disc); if (r) { disc = r; draw(); } } }, disc.v ? 'تعديل' : 'إضافة خصم')), el('span', { class: c.d ? 'red' : '' }, c.d ? '−' + fmt(c.d) : '—')),
          el('div', { class: 'tot muted small' }, el('span', null, 'ضريبة القيمة المضافة ' + (S.settings.vat || 0) + '%' + (S.vin ? ' (شاملة)' : '')), el('span', null, fmt(c.vat))),
          el('div', { class: 'tot big' }, el('span', null, all ? 'إجمالي الحساب' : 'المطلوب دلوقتي'), el('span', null, fmt(c.total)))),
        payBtns(pay, k => { pay = k; draw(); }),
        pay === 'split' ? splitBox(c.total, split, v => { split = v; draw(); }) : null,
        pay === 'cash' ? el('div', { style: 'margin-top:8px' }, el('label', { class: 'f' }, 'المدفوع من العميل', el('input', { class: 'i', inputmode: 'decimal', value: rcv, placeholder: num(c.total), onchange: e => { rcv = e.target.value.replace(/[^\d.]/g, ''); draw(); } })),
          (+rcv || 0) >= c.total && c.total ? el('div', { class: 'b green', style: 'margin-top:6px' }, 'الباقي للعميل: ' + fmt((+rcv || 0) - c.total)) : null) : null,
        el('div', { class: 'acts' },
          el('button', { class: 'btn g', disabled: !c.sub || !S.shift, onclick: e => act(e.currentTarget, async () => {
            if (pay === 'cash' && rcv && +rcv < c.total) throw new Error('المبلغ المدفوع أقل من المطلوب');
            if (pay === 'split' && !(+split > 0 && +split < c.total)) throw new Error('اكتب المبلغ الكاش (أقل من الإجمالي) والباقي هيبقى فيزا');
            const lines = t.items.filter(i => pick[i.id] > 0).map(i => ({ id: i.id, qty: pick[i.id] }));
            const o = await rpc('tab_pay', { p_tab: t.id, p: { method: pay, received: pay === 'cash' ? (+rcv || c.total) : null, pay_cash: pay === 'split' ? +split : null, vat_incl: !!S.vin, customer: t.name || null, disc_type: disc.t, disc_value: disc.v || 0,
              approver_user: disc.appr && disc.appr.user, approver_pw: disc.appr && disc.appr.pw, lines: all ? null : lines } });
            ov.remove(); tabRedraw = null; S.vin = null; printOrder(o, false, { barista: false }); await reloadTabs();
            toast(o.tab_closed ? 'اتقفل حساب ' + o.tab_label : 'اتدفع جزء من ' + o.tab_label + '، والباقي لسه مفتوح');
            if (!o.tab_closed) { const nt = S.tabs.find(x => x.id === t.id); if (nt) tabDlg(nt); }
          }) }, all ? 'ادفع الحساب كله واطبع' : 'ادفع المختار واطبع'),
          el('button', { class: 'btn', onclick: () => { S.tab = { id: t.id, label: t.label }; S.cart = []; ov.remove(); cart(); const st = $('#tabsStrip'); if (st) st.replaceWith(tabsStrip()); } }, '+ زوّد أصناف'),
          el('button', { class: 'btn o', onclick: () => moveDlg(t, () => { ov.remove(); }) }, 'نقل / تغيير الاسم'),
          S.tabs.some(x => x.id !== t.id && x.kind === t.kind && (t.kind === 'table' ? x.table_no === t.table_no : false)) ? el('button', { class: 'btn o', onclick: () => mergeDlg(t, () => ov.remove()) }, 'تجميع حسابات الطربيزة') : null,
          el('button', { class: 'btn o', onclick: () => printTabBill(t) }, 'طباعة الحساب'),
          el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع')));
    };
    const ov = modal([el('h3', null, t.label + ' · ' + fmt(withVat(t.total)) + (S.settings.vat_incl !== false ? '' : ' شامل الضريبة')), body], true); draw();
    tabRedraw = () => { if (!ov.isConnected) { tabRedraw = null; S.vin = null; return false; } draw(); return true; };
  }
  async function tabDisc(cur) {
    return new Promise(res => {
      const tSel = el('select', { class: 'i' }, el('option', { value: 'amt', selected: cur.t === 'amt' }, 'مبلغ (ج.م)'), el('option', { value: 'pct', selected: cur.t === 'pct' }, 'نسبة %'));
      const v = el('input', { class: 'i', inputmode: 'decimal', value: cur.v || '' });
      const ov = modal([el('h3', null, 'خصم على الحساب'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'النوع', tSel), el('label', { class: 'f' }, 'القيمة', v)),
        el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: async () => {
          const val = Math.max(0, +v.value || 0); let appr = null;
          if (val > 0 && !can('manager')) { appr = await approveDlg('الخصم محتاج موافقة مدير.'); if (!appr) return; }
          ov.remove(); res({ t: tSel.value, v: val, appr });
        } }, 'تطبيق'), el('button', { class: 'btn o', onclick: () => { ov.remove(); res(null); } }, 'رجوع'))]);
    });
  }
  async function removeItem(t, i) {
    const qn = el('input', { class: 'i', inputmode: 'numeric', value: '1' });
    const ov = modal([el('h3', null, 'شيل ' + i.name + ' من ' + t.label), el('p', { class: 'notice warn' }, 'الصنف ده اتطلب. شيله بس لو العميل ما أخدهوش.'),
      el('label', { class: 'f' }, 'الكمية (من ' + i.qty + ')', qn),
      el('div', { class: 'acts' }, el('button', { class: 'btn r', onclick: async e => {
        const n = Math.round(+qn.value || 0); if (n < 1 || n > i.qty) return toast('كمية غير صحيحة', true);
                await act(e.currentTarget, async () => { await rpc('tab_remove_item', { p_item: i.id, p_qty: n }); closeModals(); await reloadTabs(); toast('اتشال من الحساب'); const nt = S.tabs.find(x => x.id === t.id); if (nt) tabDlg(nt); });
      } }, 'شيل'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  }
  function mergeDlg(t, after) {
    const others = S.tabs.filter(x => x.id !== t.id && x.kind === 'table' && x.table_no === t.table_no);
    const chosen = Object.fromEntries(others.map(x => [x.id, true]));
    const list = el('div');
    const draw = () => {
      const ids = others.filter(x => chosen[x.id]);
      list.replaceChildren(
        ...others.map(x => el('label', { class: 'row', style: 'gap:8px;align-items:center;margin:6px 0' },
          el('input', { type: 'checkbox', checked: !!chosen[x.id], onchange: e => { chosen[x.id] = e.target.checked; draw(); } }),
          el('span', { class: 'b' }, x.label), el('span', { class: 'muted small' }, fmt(withVat(x.total))))),
        el('div', { class: 'tot big', style: 'margin-top:8px' }, el('span', null, 'الإجمالي بعد التجميع'), el('span', null, fmt(withVat(t.total + ids.reduce((s, x) => s + x.total, 0))))));
    };
    draw();
    const ov = modal([el('h3', null, 'تجميع حسابات طربيزة ' + t.table_no + ' في شيك واحد'),
      el('p', { class: 'small muted' }, 'كل أصناف الحسابات المختارة هتتنقل على ' + t.label + ' وتتدفع مرة واحدة. العملية دي مش بترجع.'),
      list,
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
        const ids = others.filter(x => chosen[x.id]).map(x => x.id);
        if (!ids.length) throw new Error('اختار حساب واحد على الأقل');
        const r = await rpc('tab_merge', { p_target: t.id, p_sources: ids });
        ov.remove(); after && after(); await reloadTabs(); toast('اتجمعوا في ' + r.label);
        const nt = S.tabs.find(x => x.id === t.id); if (nt) tabDlg(nt);
      }) }, 'تجميع'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  }
  function moveDlg(t, after) {
    let kind = t.kind, no = t.table_no;
    const busy = {}; S.tabs.filter(x => x.kind === 'table' && x.id !== t.id).forEach(x => { busy[x.table_no] = (busy[x.table_no] || 0) + 1; });
    const name = el('input', { class: 'i', value: t.name || '' });
    const kb = el('div', { class: 'pays', style: 'grid-template-columns:1fr 1fr' }), grid = el('div', { class: 'tbl-grid' });
    const draw = () => {
      kb.replaceChildren(el('button', { 'aria-pressed': String(kind === 'table'), onclick: () => { kind = 'table'; draw(); } }, 'صالة (طربيزة)'), el('button', { 'aria-pressed': String(kind === 'takeaway'), onclick: () => { kind = 'takeaway'; draw(); } }, 'تيك أواي'));
      grid.style.display = kind === 'table' ? '' : 'none';
      grid.replaceChildren(...Array.from({ length: 20 }, (_, i) => i + 1).map(n => el('button', { 'aria-pressed': String(no === n), title: busy[n] ? 'عليها ' + busy[n] + ' حساب مفتوح' : '', onclick: () => { no = n; draw(); } }, n, busy[n] ? el('small', { class: 'pill w', style: 'margin-inline-start:4px' }, busy[n]) : null)));
    };
    draw();
    const ov = modal([el('h3', null, 'نقل ' + t.label), kb, grid, el('label', { class: 'f', style: 'margin-top:10px' }, 'اسم العميل', name),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
        const same = kind === 'table' && no && no !== t.table_no ? S.tabs.filter(x => x.id !== t.id && x.kind === 'table' && x.table_no === no) : [];
        if (same.length) {
          const pickTarget = await new Promise(res => {
            const o2 = modal([el('h3', null, 'طربيزة ' + no + ' عليها حساب مفتوح'), el('p', { class: 'small muted' }, 'تجمع ' + t.label + ' معاه في شيك واحد ولا يفضل حساب لوحده؟'),
              ...same.map(x => el('button', { class: 'btn', style: 'display:block;width:100%;margin:6px 0', onclick: () => { o2.remove(); res(x); } }, 'ضمّه على ' + x.label + ' (شيك واحد)')),
              el('button', { class: 'btn o', style: 'display:block;width:100%;margin:6px 0', onclick: () => { o2.remove(); res(false); } }, 'حساب منفصل على نفس الطربيزة'),
              el('button', { class: 'btn o', style: 'display:block;width:100%;margin:6px 0', onclick: () => { o2.remove(); res(null); } }, 'رجوع')]);
          });
          if (pickTarget === null) return;
          if (pickTarget) {
            const r = await rpc('tab_merge', { p_target: pickTarget.id, p_sources: [t.id] });
            ov.remove(); after && after(); await reloadTabs(); toast('اتجمع في ' + r.label);
            const nt = S.tabs.find(x => x.id === pickTarget.id); if (nt) tabDlg(nt); return;
          }
        }
        const r = await rpc('tab_move', { p_tab: t.id, p_kind: kind, p_table: kind === 'table' ? no : null, p_name: name.value.trim() });
        ov.remove(); after && after(); await reloadTabs(); toast('اتنقل إلى ' + r.label);
      }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  }
  async function printTabBill(t) {
    const sub = t.items.reduce((s, i) => s + i.price * i.qty, 0); const vr = +S.settings.vat || 0;
    let vat, total; if (S.settings.vat_incl !== false) { total = sub; vat = Math.round(total * vr / (100 + vr) * 100) / 100; } else { vat = Math.round(sub * vr) / 100; total = sub + vat; }
    const cv = await drawReceipt({ no: '—', created_at: new Date().toISOString(), cashier: S.me.name, shift_type: S.shift && S.shift.type, tab_label: t.label,
      items: t.items, sub, disc: 0, vat, total, method: null, bill: true }, 'حساب · لسه متدفعش');
    printCanvases([cv]);
  }
  const discDlg = () => {
    const tSel = el('select', { class: 'i' }, el('option', { value: 'amt', selected: S.disc.t === 'amt' }, 'مبلغ (ج.م)'), el('option', { value: 'pct', selected: S.disc.t === 'pct' }, 'نسبة %'));
    const v = el('input', { class: 'i', inputmode: 'decimal', value: S.disc.v || '' });
    const ov = modal([el('h3', null, 'خصم على الطلب'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'النوع', tSel), el('label', { class: 'f' }, 'القيمة', v)),
      el('p', { class: 'small muted' }, can('manager') ? 'هيتسجل الخصم باسمك.' : 'هيطلب موافقة المدير وقت تأكيد الطلب.'),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: async () => {
        const val = Math.max(0, +v.value || 0); let appr = null;
        if (val > 0 && !can('manager')) { appr = await approveDlg('الخصم محتاج موافقة مدير.'); if (!appr) return; }
        S.disc = { t: tSel.value, v: val, appr }; ov.remove(); cart();
      } }, 'تطبيق'), S.disc.v ? el('button', { class: 'btn o', onclick: () => { S.disc = { t: 'amt', v: 0, appr: null }; ov.remove(); cart(); } }, 'إلغاء الخصم') : null,
        el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  };
  const checkout = btn => act(btn, async () => {
    const t = cartTotals();
    if (S.pay === 'cash' && S.rcv && +S.rcv < t.total) throw new Error('المبلغ المدفوع أقل من الإجمالي');
    if (S.pay === 'split' && !(+S.split > 0 && +S.split < t.total)) throw new Error('اكتب المبلغ الكاش (أقل من الإجمالي) والباقي هيبقى فيزا');
    const o = await rpc('create_order', { p: { items: S.cart.map(l => ({ pid: l.pid, qty: l.qty, note: l.note })), method: S.pay,
      received: S.pay === 'cash' ? (+S.rcv || t.total) : null, pay_cash: S.pay === 'split' ? +S.split : null, vat_incl: !!S.vin, customer: S.cust.trim() || null, disc_type: S.disc.t, disc_value: S.disc.v || 0,
      approver_user: S.disc.appr && S.disc.appr.user, approver_pw: S.disc.appr && S.disc.appr.pw } });
    resetCart(); cart();
    printOrder(o);
    const ov = modal([el('h3', null, 'تم الطلب ' + o.no), el('div', { class: 'kpis' }, kpi('الإجمالي', fmt(o.total), true), o.method === 'cash' ? kpi('الباقي للعميل', fmt(o.change_amt)) : o.method === 'split' ? kpi('كاش + فيزا', fmt(o.pay_cash) + ' + ' + fmt(o.pay_card)) : kpi('طريقة الدفع', PAYN[o.method])),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: () => ov.remove() }, 'طلب جديد'), el('button', { class: 'btn o', onclick: () => printOrder(o, true) }, 'إعادة الطباعة'))]);
    setTimeout(() => { if (ov.isConnected) ov.remove(); }, 8000);
  });
  await reloadTabs(); draw();
  const tick = setInterval(() => { if (!wrap.isConnected) return clearInterval(tick); if (!$('#ovRoot').children.length) reloadTabs(); }, 30000);
  return wrap;
};

/* ============================ receipt & print ============================ */
async function fontsReady() { try { await Promise.all(['700 60px "Aref Ruqaa"', '500 20px Cinzel', '400 22px Cairo', '700 22px Cairo', '500 14px Montserrat'].map(f => document.fonts.load(f))); } catch (e) { } }
async function drawReceipt(o, copy) {
  await fontsReady(); const W = 576, cv = document.createElement('canvas'); cv.width = W; cv.height = 3000; const x = cv.getContext('2d'); const c = S.settings;
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, 3000); x.fillStyle = '#000'; x.direction = 'rtl'; let y = 20; const R = W - 24, L = 24;
  const t = (s, f, al, xx, yy) => { x.font = f; x.textAlign = al; x.fillText(s, xx, yy); };
  t('كتف', '700 92px "Aref Ruqaa"', 'center', W / 2, y + 90); y += 112;
  x.direction = 'ltr'; x.letterSpacing = '12px'; t('KATF', '500 30px Cinzel', 'center', W / 2 + 6, y + 18); x.letterSpacing = '0px';
  x.fillRect(W / 2 - 150, y + 6, 60, 2); x.fillRect(W / 2 + 90, y + 6, 60, 2); y += 34; x.letterSpacing = '9px'; t('CAFÉ', '500 14px Montserrat', 'center', W / 2 + 4, y + 10); x.letterSpacing = '0px'; x.direction = 'rtl'; y += 26;
  if (c.addr) { t(c.addr, '400 20px Cairo', 'center', W / 2, y + 18); y += 28; }
  if (c.phone) { t('ت: ' + c.phone, '400 20px Cairo', 'center', W / 2, y + 18); y += 28; }
  if (c.tax_no) { t('رقم التسجيل الضريبي: ' + c.tax_no, '400 18px Cairo', 'center', W / 2, y + 18); y += 26; }
  y += 6; x.fillRect(L, y, W - 48, 3); y += 14;
  t(copy, '700 26px Cairo', 'center', W / 2, y + 24); y += 40;
  const kv = (k, v) => { t(k, '400 22px Cairo', 'right', R, y + 22); x.direction = 'ltr'; t(v, '400 22px Cairo', 'left', L, y + 22); x.direction = 'rtl'; y += 32; };
  if (o.tab_label) { t(o.tab_label, '700 30px Cairo', 'center', W / 2, y + 30); y += 46; }
  if (!o.bill) kv('رقم الفاتورة', o.no); if (o.customer) kv('العميل', o.customer); kv('التاريخ', dt(o.created_at)); kv('الكاشير', o.cashier || ''); kv('الشيفت', SHS[o.shift_type] || '');
  const dash = () => { y += 4; x.setLineDash([6, 5]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.lineWidth = 2; x.stroke(); x.setLineDash([]); y += 14; };
  dash();
  t('الصنف', '700 22px Cairo', 'right', R, y + 22); t('الكمية', '700 22px Cairo', 'center', W / 2 - 40, y + 22); x.direction = 'ltr'; t('القيمة', '700 22px Cairo', 'left', L, y + 22); x.direction = 'rtl'; y += 34;
  for (const it of o.items) {
    x.font = '400 23px Cairo'; let name = it.name; const maxW = W / 2 - 30; while (x.measureText(name).width > maxW && name.length > 4) name = name.slice(0, -1); if (name !== it.name) name += '…';
    t(name, '400 23px Cairo', 'right', R, y + 24); t('×' + it.qty, '400 23px Cairo', 'center', W / 2 - 40, y + 24); x.direction = 'ltr'; t(num(it.price * it.qty), '400 23px Cairo', 'left', L, y + 24); x.direction = 'rtl'; y += 32;
    if (it.note) { t('↳ ' + it.note, '400 18px Cairo', 'right', R - 10, y + 18); y += 26; }
  }
  dash();
  const inc = o.vat_incl != null ? !!o.vat_incl : c.vat_incl !== false;
  kv('المجموع', num(o.sub)); if (+o.disc) kv('الخصم', '-' + num(o.disc)); kv('ضريبة القيمة المضافة ' + (c.vat || 0) + '%' + (inc ? ' (شاملة)' : ''), num(o.vat));
  y += 4; x.fillRect(L, y, W - 48, 3); y += 10; t(inc ? 'الإجمالي شامل الضريبة' : 'الإجمالي بالضريبة', '700 32px Cairo', 'right', R, y + 34); x.direction = 'ltr'; t(num(o.total) + ' EGP', '700 32px Cairo', 'left', L, y + 34); x.direction = 'rtl'; y += 50;
  if (!o.bill) kv('طريقة الدفع', PAYN[o.method]); if (o.method === 'cash') { kv('المدفوع', num(o.received)); kv('الباقي', num(o.change_amt)); }
  if (o.method === 'split') { kv('مدفوع كاش', num(o.pay_cash)); kv('مدفوع فيزا', num(o.pay_card)); if (+o.change_amt) kv('الباقي', num(o.change_amt)); }
  if (o.status === 'void') { y += 6; t('*** فاتورة ملغاة ***', '700 26px Cairo', 'center', W / 2, y + 24); y += 36; }
  y += 8; x.fillRect(L, y, W - 48, 1); y += 16; t(c.footer || '', '400 21px Cairo', 'center', W / 2, y + 22); y += 34;
  x.direction = 'ltr'; x.letterSpacing = '6px'; t('KATF · SPECIALTY CAFÉ', '500 13px Montserrat', 'center', W / 2, y + 14); x.letterSpacing = '0px'; y += 40;
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y / 8) * 8; out.getContext('2d').drawImage(cv, 0, 0); return out;
}
async function printCanvases(cvs) {
  const pa = $('#printArea'); pa.replaceChildren(...cvs.map(cv => el('img', { src: cv.toDataURL('image/png'), alt: 'فاتورة' })));
  await Promise.all([...pa.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
  window.print();
}
async function drawTicket(o) {
  await fontsReady(); const W = 576, cv = document.createElement('canvas'); cv.width = W; cv.height = 3000; const x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, 3000); x.fillStyle = '#000'; x.direction = 'rtl'; let y = 16; const R = W - 24, L = 24;
  const t = (s, f, al, xx, yy) => { x.font = f; x.textAlign = al; x.fillText(s, xx, yy); };
  t(o.extra ? 'طلب إضافي · للباريستا' : 'طلب للباريستا', '700 34px Cairo', 'center', W / 2, y + 36); y += 54;
  x.fillRect(L, y, W - 48, 3); y += 12;
  t(o.tab_label || ('طلب ' + (o.no || '')), '700 40px Cairo', 'center', W / 2, y + 42); y += 58;
  if (o.customer && !o.tab_label) { t(o.customer, '700 28px Cairo', 'center', W / 2, y + 28); y += 40; }
  t(tm(o.created_at || new Date().toISOString()) + ' · ' + (o.cashier || (S.me && S.me.name) || ''), '400 22px Cairo', 'center', W / 2, y + 22); y += 38;
  x.setLineDash([6, 5]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.lineWidth = 2; x.stroke(); x.setLineDash([]); y += 14;
  for (const it of o.items) {
    t(it.qty + ' ×', '700 34px Cairo', 'left', L, y + 36); x.direction = 'rtl';
    x.font = '700 32px Cairo'; let name = it.name; while (x.measureText(name).width > W - 150 && name.length > 4) name = name.slice(0, -1);
    t(name, '700 32px Cairo', 'right', R, y + 36); y += 48;
    if (it.note) { t('↳ ' + it.note, '700 24px Cairo', 'right', R - 12, y + 24); y += 34; }
  }
  y += 6; x.fillRect(L, y, W - 48, 3); y += 30;
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y / 8) * 8; out.getContext('2d').drawImage(cv, 0, 0); return out;
}
async function printTicket(o) { try { await printCanvases([await drawTicket(o)]); } catch (e) { toast('الطباعة ما اشتغلتش: ' + errMsg(e), true); } }
async function printOrder(o, reprint, opt) {
  try {
    const cvs = [await drawReceipt(o, 'نسخة العميل')];
    if (o.method === 'visa' || o.method === 'split') cvs.push(await drawReceipt(o, 'نسخة المحل'));
    if (!reprint && !(opt && opt.barista === false)) cvs.push(await drawTicket(o));
    await printCanvases(cvs);
    if (reprint) rpc('log_event', { p_action: 'reprint', p_details: { no: o.no } }).catch(() => {});
  } catch (e) { toast('الطباعة ما اشتغلتش: ' + errMsg(e), true); }
}

/* ============================ orders ============================ */
VIEWFN.orders = async () => {
  const box = el('div', { class: 'grid' });
  let day = S.biz;
  const load = async () => {
    let qq = sb.from('orders').select('id,no,created_at,total,method,status,disc,created_by,void_reason,tab_label').eq('biz', day).order('created_at', { ascending: false });
    if (!can('manager')) qq = qq.eq('created_by', S.me.id);
    const [rows, staff] = await Promise.all([q(qq), q(sb.from('staff').select('id,name'))]);
    const nm = Object.fromEntries(staff.map(s => [s.id, s.name]));
    const paid = rows.filter(r => r.status === 'paid');
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, can('manager') ? 'طلبات اليوم' : 'طلباتي'),
        el('div', { class: 'row' }, can('manager') ? el('input', { class: 'i', type: 'date', value: day, onchange: e => { day = e.target.value; load(); } }) : null, el('button', { class: 'btn o sm', onclick: load }, 'تحديث'))),
      el('div', { class: 'kpis' }, kpi('عدد الطلبات', paid.length), can('owner') ? kpi('إجمالي المبيعات', fmt(paid.reduce((s, r) => s + +r.total, 0)), true) : null,
        kpi('ملغاة', rows.length - paid.length)),
      el('div', { class: 'card' }, table(['الرقم', 'الوقت', 'الكاشير', 'الدفع', 'الإجمالي', 'الحالة', ''], rows.map(r => el('tr', null,
        el('td', { class: 'b' }, el('span', { class: 'ltr' }, r.no), r.tab_label ? el('div', { class: 'small muted' }, r.tab_label) : null), el('td', null, tm(r.created_at)), el('td', null, nm[r.created_by] || '—'), el('td', null, PAYN[r.method]),
        el('td', { class: 'b' }, fmt(r.total), +r.disc ? el('div', { class: 'small red' }, 'خصم ' + fmt(r.disc)) : null),
        el('td', null, r.status === 'paid' ? el('span', { class: 'pill on' }, 'مدفوعة') : el('span', { class: 'pill off', title: r.void_reason || '' }, 'ملغاة')),
        el('td', null, el('div', { class: 'row' },
          el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, async () => printOrder(await rpc('order_detail', { p_id: r.id }), true)) }, 'طباعة'),
          r.status === 'paid' && can('owner') ? el('button', { class: 'btn r sm', onclick: () => voidDlg(r, load) }, 'إلغاء') : null)))))));
  };
  await load(); return box;
};
VIEWFN.disc = async () => {
  const box = el('div', { class: 'grid' });
  let mode = S.shift ? 'shift' : 'day', day = S.biz;
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return ymd(x); };
  const load = async () => {
    let qq = sb.from('orders').select('id,no,created_at,biz,shift_id,sub,disc,disc_by,total,status,created_by,customer,void_reason').gt('disc', 0).order('created_at', { ascending: false });
    let title;
    if (mode === 'shift' && S.shift) { qq = qq.eq('shift_id', S.shift.id); title = 'الشيفت الحالي'; }
    else if (mode === 'week') { qq = qq.gte('biz', addDays(S.biz, -6)).lte('biz', S.biz); title = 'آخر 7 أيام (' + addDays(S.biz, -6) + ' → ' + S.biz + ')'; }
    else { qq = qq.eq('biz', day); title = 'يوم ' + day; }
    const [rows, staff] = await Promise.all([q(qq), q(sb.from('staff').select('id,name'))]);
    const nm = Object.fromEntries(staff.map(x => [x.id, x.name]));
    const paid = rows.filter(r => r.status === 'paid'), dsum = paid.reduce((a, r) => a + +r.disc, 0), ssum = paid.reduce((a, r) => a + +r.sub, 0);
    const modes = [['shift', 'الشيفت الحالي'], ['day', 'يوم'], ['week', 'آخر 7 أيام']];
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, 'الفواتير اللي عليها خصم'),
        el('div', { class: 'row' }, el('div', { class: 'cats', style: 'margin:0' }, modes.map(([k, v]) => el('button', { 'aria-pressed': String(mode === k), disabled: k === 'shift' && !S.shift, onclick: () => { mode = k; load(); } }, v))),
          mode === 'day' ? el('input', { class: 'i', type: 'date', value: day, onchange: e => { day = e.target.value; load(); } }) : null,
          el('button', { class: 'btn o sm', onclick: load }, 'تحديث'))),
      el('p', { class: 'small muted', style: 'margin:0' }, title + ' · الفواتير دي متسجلة ومينفعش تتحذف، ولو فاتورة اتلغت بتفضل ظاهرة هنا بعلامة "ملغاة". القائمة دي بتتبعت كمان في تقارير الإيميل.'),
      el('div', { class: 'kpis' }, kpi('عدد الفواتير بخصم', paid.length), kpi('إجمالي الخصومات', fmt(dsum), true),
        kpi('نسبة الخصم من المبيعات قبل الخصم', ssum ? (Math.round(dsum / ssum * 1000) / 10) + '%' : '—'), kpi('ملغاة من دول', rows.length - paid.length)),
      el('div', { class: 'card' }, rows.length ? table(['الفاتورة', 'الوقت', 'الكاشير', 'وافق على الخصم', 'قبل الخصم', 'الخصم', 'بعد الخصم', 'الحالة', ''], rows.map(r => el('tr', null,
        el('td', { class: 'b' }, el('span', { class: 'ltr' }, r.no), r.customer ? el('div', { class: 'small muted' }, r.customer) : null),
        el('td', null, mode === 'day' ? tm(r.created_at) : dt(r.created_at)), el('td', null, nm[r.created_by] || '—'), el('td', null, nm[r.disc_by] || '—'),
        el('td', null, fmt(r.sub)), el('td', { class: 'b red' }, fmt(r.disc), el('div', { class: 'small' }, (+r.sub ? Math.round(r.disc / r.sub * 1000) / 10 : 0) + '%')), el('td', { class: 'b' }, fmt(r.total)),
        el('td', null, r.status === 'paid' ? el('span', { class: 'pill on' }, 'مدفوعة') : el('span', { class: 'pill off', title: r.void_reason || '' }, 'ملغاة')),
        el('td', null, el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, async () => printOrder(await rpc('order_detail', { p_id: r.id }), true)) }, 'طباعة'))))) : el('div', { class: 'empty' }, 'مفيش فواتير عليها خصم في الفترة دي')));
  };
  await load(); return box;
};
function voidDlg(o, after) {
  const reason = el('input', { class: 'i', placeholder: 'مثلاً: العميل غيّر الطلب' }); const rs = el('input', { type: 'checkbox', checked: true });
  const ov = modal([el('h3', null, 'إلغاء الفاتورة ' + o.no), el('p', { class: 'notice warn' }, 'القيمة: ' + fmt(o.total) + '.' + (+o.disc > 0 ? ' الفاتورة دي عليها خصم ' + fmt(o.disc) + '، وإلغاؤها للمالك بس.' : '')),
    el('label', { class: 'f' }, 'سبب الإلغاء', reason), el('label', { class: 'c', style: 'margin-top:10px' }, rs, 'رجّع الخامات للمخزون (الطلب ما اتعملش)'),
    el('div', { class: 'acts' }, el('button', { class: 'btn r', onclick: async e => {
      if (!reason.value.trim()) return toast('اكتب سبب الإلغاء', true);
      await act(e.currentTarget, async () => { await rpc('void_order', { p_id: o.id, p_reason: reason.value.trim(), p_restock: rs.checked }); ov.remove(); toast('اتلغت الفاتورة'); after && after(); });
    } }, 'تأكيد الإلغاء'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ shift & day ============================ */
function openShiftDlg() {
  const h = new Date().getHours(); const tp = el('select', { class: 'i' }, el('option', { value: 'm', selected: h >= 6 && h < 15 }, SH.m), el('option', { value: 'e', selected: !(h >= 6 && h < 15) }, SH.e));
  const cash = el('input', { class: 'i', inputmode: 'decimal', placeholder: 'اكتب المبلغ (0 لو الدرج فاضي)' });
  const ov = modal([el('h3', null, 'فتح شيفت'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'الشيفت', tp), el('label', { class: 'f' }, 'المبلغ الافتتاحي في الدرج (إجباري)', cash)),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => {
      // الأرقام العربية بتتحول لإنجليزية، والخانة الفاضية أو الغلط مرفوضة
      const raw = cash.value.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.');
      if (!/^(\d+(\.\d*)?|\.\d+)$/.test(raw)) { cash.focus(); return toast('اكتب المبلغ الافتتاحي الأول', true); }
      act(e.currentTarget, async () => {
      await rpc('open_shift', { p_type: tp.value, p_cash: +raw }); ov.remove(); await refreshMe(); toast('اتفتح الشيفت'); renderApp();
      });
    } }, 'فتح الشيفت'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}
VIEWFN.shift = async () => {
  await refreshMe();
  const live = await rpc('shift_live');
  const box = el('div', { class: 'grid' });
  if (!live) {
    box.append(el('div', { class: 'card' }, el('h2', null, 'مفيش شيفت مفتوح'),
      el('p', { class: 'muted' }, 'يوم العمل: ' + S.biz + (S.dayClosed ? ' (متقفل)' : '') + '. الشيفت الصباحي 8ص–4م والمسائي 4م–1ص، والتقفيل التلقائي لليوم 1:30 بالليل.'),
      el('div', { class: 'row' }, S.dayClosed ? null : el('button', { class: 'btn', onclick: openShiftDlg }, 'فتح شيفت'),
        S.dayClosed || !isSuper() ? null : el('button', { class: 'btn o', onclick: closeDayDlg }, 'تقفيل حساب اليوم'), el('button', { class: 'btn o', onclick: e => act(e.currentTarget, () => printClose()) }, 'طباعة آخر تقفيلة'))));
    return box;
  }
  const r = live.report, sh = live.shift;
  box.append(
    el('div', { class: 'head' }, el('h2', null, 'الشيفت ' + SH[sh.type] + ' · ' + sh.biz),
      el('div', { class: 'row' }, el('button', { class: 'btn o sm', onclick: renderApp }, 'تحديث'), el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, () => printClose()) }, 'طباعة آخر تقفيلة'), el('button', { class: 'btn', onclick: () => closeShiftDlg(live) }, 'تقفيل الشيفت'), ...(isSuper() ? [el('button', { class: 'btn o', onclick: closeDayDlg }, 'تقفيل حساب اليوم')] : []))),
    el('div', { class: 'kpis' }, kpiX('المبلغ الافتتاحي', sh.open_cash, { sub: 'فتح الشيفت ' + tm(sh.opened_at) }), kpiX('المبيعات', r.gross, { dark: true, sub: r.n + ' طلب' }), can('owner') ? kpiX('المتوقع في الدرج', live.expected) : null,
      ...[['cash', 'أوردرات كاش'], ['visa', 'أوردرات فيزا'], ['instapay', 'أوردرات انستا'], ['wallet', 'أوردرات محفظة']].map(([k, t]) => kpiX(t, r.pay[k].amt, { sub: r.pay[k].n + ' طلب' })),
      kpiX('كاش In (إيداع)', r.cin), kpiX('كاش Out (مصروفات وسحب)', +r.exp_cash + +r.wd)),
    el('div', { class: 'g2' },
      el('div', { class: 'card' }, el('h3', null, 'الموجودين في الشيفت'), el('p', { class: 'small muted' }, 'فتحه ' + live.opened_by + ' الساعة ' + tm(sh.opened_at) + ' · رصيد الفتح ' + fmt(sh.open_cash)),
        table(['الاسم', 'الدور', 'من الساعة'], live.people.map(p => el('tr', null, el('td', { class: 'b' }, p.name), el('td', null, ROLE[p.role]), el('td', null, tm(p.in)))))),
      el('div', { class: 'card' }, el('h3', null, 'أداء الموظفين'),
        can('owner') ? table(['الموظف', 'طلبات', 'مبيعات', 'خصومات', 'إلغاء'], r.staff.map(s => el('tr', null, el('td', { class: 'b' }, s.name), el('td', null, s.n), el('td', null, fmt(s.sales)), el('td', null, fmt(s.disc)), el('td', null, s.voids)))) : table(['الموظف', 'طلبات'], r.staff.map(s => el('tr', null, el('td', { class: 'b' }, s.name), el('td', null, s.n)))))));
  return box;
};
/* إيصال تقفيلة الشيفت 80مم. المتوقع والمبيعات بييجوا من السيرفر للمالك بس */
async function drawClose(d) {
  await fontsReady(); const W = 576, cv = document.createElement('canvas'); cv.width = W; cv.height = 4000; const x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, 4000); x.fillStyle = '#000'; x.direction = 'rtl'; let y = 16; const R = W - 24, L = 24;
  const t = (s, f, al, xx, yy) => { x.font = f; x.textAlign = al; x.fillText(s, xx, yy); };
  const line = () => { y += 6; x.fillRect(L, y, W - 48, 2); y += 10; };
  const kv = (k, v, big) => { const f = (big ? '700 30px' : '400 23px') + ' Cairo'; const h = big ? 46 : 34; t(k, f, 'right', R, y + h - 10); x.direction = 'ltr'; t(String(v), f, 'left', L, y + h - 10); x.direction = 'rtl'; y += h; };
  t('تقفيلة الشيفت ' + SHS[d.type], '700 38px Cairo', 'center', W / 2, y + 40); y += 60;
  kv('يوم العمل', d.biz); kv('فتحه', d.opened_by || ''); kv('قفله', d.closed_by || 'تلقائي'); kv('وقت الفتح', tm(d.opened_at)); kv('وقت التقفيل', tm(d.closed_at)); line();
  kv('المبلغ الافتتاحي', num(d.open_cash)); kv('عدد الطلبات', d.n);
  kv('المعدود في الدرج', d.counted == null ? 'لم يتم العد' : num(d.counted), true);
  if (d.expected != null) {
    line(); kv('إجمالي المبيعات', num(d.gross)); kv('مبيعات كاش', num(d.cash)); kv('مبيعات إلكتروني', num(d.gross - d.cash));
    kv('المفروض في الدرج', num(d.expected), true);
    if (d.variance != null) kv(+d.variance < 0 ? 'العجز' : 'الزيادة', num(Math.abs(d.variance)), true);
  }
  line(); t('المصروفات من الدرج', '700 26px Cairo', 'right', R, y + 26); y += 38;
  (d.expenses || []).forEach(e => { kv(e.category, num(e.amount)); const nt = String(e.note || '').slice(0, 48); if (nt) { t(nt, '400 19px Cairo', 'right', R, y + 18); y += 28; } });
  kv('إجمالي المصروفات من الدرج', num(d.exp_total), true); line();
  if (d.note) { t(('ملاحظات: ' + d.note).slice(0, 52), '400 21px Cairo', 'right', R, y + 22); y += 34; }
  y += 30; t('توقيع المسلِّم: ....................', '400 23px Cairo', 'right', R, y); y += 56; t('توقيع المستلِم: ....................', '400 23px Cairo', 'right', R, y); y += 30;
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y / 8) * 8; out.getContext('2d').drawImage(cv, 0, 0); return out;
}
async function printClose(id) {
  try { const d = await rpc('shift_slip', { p_shift: id || null }); if (!d) return toast('مفيش شيفت مقفول لسه', true); await printCanvases([await drawClose(d)]); }
  catch (e) { toast('الطباعة ما اشتغلتش: ' + errMsg(e), true); }
}
async function closeShiftDlg(live) {
  const inv = isSuper() ? await rpc('inventory') || [] : [];
  const counted = el('input', { class: 'i', inputmode: 'decimal', placeholder: can('owner') ? num(live.expected) : 'عدّ الدرج واكتب المبلغ' });
  const note = el('textarea', { class: 'i', rows: 2 });
  const counts = {};
  const diff = el('div', { class: 'b' });
  counted.oninput = () => { if (!can('owner')) return; const v = +counted.value; diff.textContent = counted.value === '' ? '' : (v - live.expected < 0 ? 'عجز ' + fmt(live.expected - v) : v - live.expected > 0 ? 'زيادة ' + fmt(v - live.expected) : 'الدرج مظبوط ✓'); diff.className = 'b ' + (v - live.expected < 0 ? 'red' : 'green'); };
  let openTabs = []; try { openTabs = await rpc('tab_list') || []; } catch (e) { }
  const ov = modal([el('h3', null, 'تقفيل الشيفت ' + SHS[live.shift.type]),
    openTabs.length ? el('p', { class: 'notice warn' }, 'فيه ' + openTabs.length + ' حساب مفتوح لسه متدفعش (' + fmt(openTabs.reduce((a, t) => a + +t.total, 0) * (S.settings.vat_incl !== false ? 1 : 1 + (+S.settings.vat || 0) / 100)) + '): ' + openTabs.map(t => t.label).join('، ') + '. الحسابات دي هتفضل مفتوحة وتتدفع في الشيفت الجاي، ومش داخلة في الدرج دلوقتي.') : null,
    can('owner') ? el('div', { class: 'kpis' }, kpi('المتوقع في الدرج', fmt(live.expected), true), kpi('المبيعات', fmt(live.report.gross))) : el('p', { class: 'notice' }, 'عدّ الفلوس اللي في الدرج واكتبها زي ما هي.'),
    el('div', { class: 'row', style: 'margin-top:12px' }, el('label', { class: 'f', style: 'flex:1' }, 'الكاش المعدود فعلًا في الدرج', counted)), diff,
    inv.length ? el('details', { style: 'margin-top:12px' }, el('summary', { class: 'b', style: 'cursor:pointer' }, 'جرد الخامات (اختياري): اكتب الكمية الفعلية للي عديته بس'),
      table(['الخامة', 'رصيد السيستم', 'الفعلي'], inv.map(i => el('tr', null, el('td', null, i.name), el('td', null, num(i.stock) + ' ' + UNITS[i.unit]),
        el('td', null, el('input', { class: 'i', style: 'width:110px', inputmode: 'decimal', oninput: e => { if (e.target.value === '') delete counts[i.id]; else counts[i.id] = +e.target.value; } })))))) : null,
    el('label', { class: 'f', style: 'margin-top:10px' }, 'ملاحظات', note),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => {
      if (counted.value === '') return toast('اكتب الكاش المعدود', true);
      act(e.currentTarget, async () => { await rpc('close_shift', { p_shift: live.shift.id, p_counted: +counted.value, p_counts: counts, p_note: note.value }); ov.remove(); await refreshMe(); toast('اتقفل الشيفت'); renderApp(); await printClose(live.shift.id); });
    } }, 'تقفيل وإرسال التقرير'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))], true);
}
function closeDayDlg() {
  const ov = modal([el('h3', null, 'تقفيل حساب اليوم ' + S.biz), el('p', { class: 'notice warn' }, 'أي شيفت مفتوح هيتقفل تلقائيًا من غير عدّ للدرج، بعد التقفيل مش هينفع تفتح شيفت لنفس اليوم.'),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => { await rpc('close_day'); ov.remove(); await refreshMe(); toast('اتقفل حساب اليوم واتبعت التقرير'); renderApp(); }) }, 'تقفيل اليوم'),
      el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ cash ============================ */
VIEWFN.cash = async () => {
  const box = el('div', { class: 'grid' }); let day = S.biz;
  const load = async () => {
    const cd = await rpc('cash_day', { p_day: day }); const rows = cd.rows;
    const sum = k => rows.filter(r => r.kind === k).reduce((s, r) => s + +r.amount, 0);
    const live = S.shift ? await rpc('shift_live') : null;
    const exps = rows.filter(r => r.kind === 'exp'); const byCat = {}; exps.forEach(r => { byCat[r.category] = (byCat[r.category] || 0) + +r.amount; });
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, 'الخزنة والمصروفات'), el('div', { class: 'row' }, el('input', Object.assign({ class: 'i', type: 'date', value: day, max: S.biz, onchange: e => { if (e.target.value) { day = e.target.value; load(); } } }, can('manager') ? {} : { min: addDays(S.biz, -1) })),
        el('button', { class: 'btn', onclick: () => cashDlg('exp', load) }, 'تسجيل مصروف'), can('manager') ? el('button', { class: 'btn r', onclick: () => cashDlg('wd', load) }, 'سحب نقدي / طوارئ') : null, can('manager') ? el('button', { class: 'btn o', onclick: () => cashDlg('in', load) }, 'إيداع فلوس حي') : null)),
      el('div', { class: 'kpis' }, kpiX('Sales', cd.sales, { dark: true, sub: cd.n + ' طلب' }), kpiX('Cash In', cd.cin), kpiX('Cash Out', cd.cout), !live ? kpi('الدرج', 'مفيش شيفت مفتوح', true) : can('owner') ? kpiX('الكاش المتوقع في الدرج الآن', live.expected, { dark: true }) : null,
        kpiX('المصروفات', sum('exp'), { sub: exps.length + ' عملية' }), kpiX('المسحوبات', sum('wd'), { tone: sum('wd') ? 'warn' : '' }), kpiX('الإيداعات', sum('in'))),
      el('div', { class: 'g2' },
        chartCard('المصروفات حسب البند', barsH(Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, v })), { empty: 'مفيش مصروفات في اليوم ده' })),
        chartCard('المصروفات حسب طريقة الدفع', donut(Object.entries(EXPPAY).map(([k, v], i) => ({ k: v, v: exps.filter(r => payOf(r) === k).reduce((s, r) => s + +r.amount, 0), c: [CH.olive, CH.goldD, CH.red, CH.leaf][i] })), { empty: 'مفيش مصروفات في اليوم ده' }))),
      el('div', { class: 'card' }, table(['الوقت', 'النوع', 'البند', 'البيان', 'المبلغ', 'طريقة الدفع', 'بواسطة'], rows.map(r => el('tr', null, el('td', null, tm(r.created_at)),
        el('td', null, el('span', { class: 'pill ' + (r.kind === 'wd' ? 'off' : r.kind === 'in' ? 'on' : 'n') }, r.kind === 'exp' ? 'مصروف' : r.kind === 'wd' ? 'سحب' : 'إيداع')),
        el('td', null, r.category), el('td', null, r.note), el('td', { class: 'b' }, fmt(r.amount)), el('td', null, r.kind === 'exp' ? el('span', { class: 'pm ' + payOf(r) }, EXPPAY[payOf(r)]) : 'الخزنة'), el('td', null, r.by_name || '—'))))));
  };
  await load(); return box;
};
function cashDlg(kind, after) {
  const dl = el('datalist', { id: 'expItems' }, EXPCATS.filter(c => c !== 'تكاليف خامات').map(c => el('option', { value: c }))); const cat = el('input', { class: 'i', list: 'expItems', placeholder: 'اكتب البند، مثلًا: ثلج، مواصلات، نظافة' }); const amt = el('input', { class: 'i', inputmode: 'decimal' }); const note = el('input', { class: 'i', placeholder: 'اختياري' });
  const pm = el('select', { class: 'i' }, Object.entries(EXPPAY).map(([k, v]) => el('option', { value: k }, k === 'drawer' ? 'من الخزنة (درج الكاشير)' : v)));
  const ttl = { exp: 'تسجيل مصروف', wd: 'سحب نقدي / مسحوبات طوارئ', in: 'إيداع فلوس حي في الدرج' }[kind];
  const ov = modal([el('h3', null, ttl), kind === 'wd' ? el('p', { class: 'notice warn' }, 'السحب هيتخصم من الدرج.') : null,
    el('div', { class: 'grid' }, kind === 'exp' ? el('label', { class: 'f' }, 'البند', cat, dl) : null, el('label', { class: 'f' }, 'المبلغ', amt), el('label', { class: 'f' }, kind === 'exp' ? 'ملاحظة (اختياري)' : 'البيان (إيه ولمين)', note),
      kind === 'exp' ? el('label', { class: 'f' }, 'طريقة الدفع', pm) : null,
      kind === 'exp' ? el('p', { class: 'small muted', style: 'margin:0' }, 'مشتريات الخامات الأفضل تتسجل من "المخزون ← استلام" عشان تدخل المخزون وتتحسب في تكلفة الأصناف.') : null),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      const item = cat.value.trim(); const raw = amt.value.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.');
      if (kind === 'exp' && !item) { cat.focus(); throw new Error('اكتب البند'); }
      if (!/^(\d+(\.\d*)?|\.\d+)$/.test(raw) || !(+raw > 0)) { amt.focus(); throw new Error('اكتب المبلغ'); }
      await rpc('cash_add', { p_kind: kind, p_category: item, p_amount: +raw, p_from_drawer: pm.value === 'drawer', p_note: note.value.trim() || item, p_pay: kind === 'exp' ? pm.value : null }); ov.remove(); toast('اتسجل'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ inventory ============================ */
VIEWFN.inv = async () => {
  const box = el('div', { class: 'grid' });
  const load = async () => {
    if (!can('manager') && !isSuper()) {
      const bi = await rpc('inventory_basic') || [];
      box.replaceChildren(el('div', { class: 'head' }, el('h2', null, 'المخزون · استلام خامات')),
        el('div', { class: 'card' }, table(['الخامة', 'الرصيد', ''], bi.map(i => el('tr', null, el('td', { class: 'b' }, i.name), el('td', null, num(i.stock) + ' ' + UNITS[i.unit]),
          el('td', null, el('button', { class: 'btn sm', onclick: () => batchDlg(i, load) }, 'استلام')))))));
      return;
    }
    const inv = await rpc('inventory') || []; const today = S.biz;
    const st = i => i.stock <= 0 ? ['off', 'نفد'] : i.stock <= i.min_qty ? ['w', 'قرب يخلص'] : (i.max_qty > 0 && i.stock > i.max_qty) ? ['n', 'فائض'] : ['on', 'تمام'];
    const value = inv.reduce((s, i) => s + Math.max(0, i.stock) * i.unit_cost, 0); const low = inv.filter(i => i.stock <= i.min_qty);
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, 'المخزون'), el('div', { class: 'row' }, el('button', { class: 'btn', onclick: () => ingDlg(null, load) }, 'خامة جديدة'),
        can('manager') ? el('button', { class: 'btn g', onclick: e => act(e.currentTarget, () => exportInventory(inv)) }, xlIcon(), ' تصدير Excel') : null)),
      el('div', { class: 'kpis' }, kpiX('قيمة المخزون بالتكلفة', value, { dark: true }), kpiX('خامات قربت تخلص', low.length, { fmt: n => num(n, 0), tone: low.length ? 'bad' : '' }),
        kpiX('تنتهي خلال 7 أيام', inv.filter(i => i.next_exp && i.next_exp <= addDays(today, 7)).length, { fmt: n => num(n, 0) }), kpiX('عدد الخامات', inv.length, { fmt: n => num(n, 0) })),
      inv.length ? el('div', { class: 'g2' },
        chartCard('مستوى الخامات مقارنة بالحد الأقصى', stockBars(inv), el('span', { class: 'lgd' }, el('i', { class: 'r' }), 'نفد / قرب يخلص', el('i', { class: 'a' }), 'قريب من الحد', el('i', { class: 'g' }), 'تمام')),
        chartCard('أكتر خامات استهلاكًا (7 أيام) بالتكلفة', barsH(inv.map(i => ({ k: i.name, v: +i.used7 * +i.unit_cost, s: num(i.used7) + ' ' + UNITS[i.unit] })).filter(x => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 8), { empty: 'مفيش استهلاك مسجّل لسه' }))) : null,
      inv.length ? null : el('p', { class: 'notice' }, 'ابدأ بإضافة الخامات (بن، لبن، سكر، أكواب...) وبعدين "استلام" كمية لكل خامة. بعدها اربط كل صنف بالريسبي من شاشة المنيو عشان الخصم من المخزون يبقى أوتوماتيك.'),
      el('div', { class: 'card' }, table(['الخامة', 'الرصيد', 'أدنى / أقصى', 'تكلفة الوحدة', 'استهلاك 7 أيام', 'أقرب انتهاء', 'الحالة', ''], inv.map(i => {
        const [c, t] = st(i); const exSoon = i.next_exp && i.next_exp <= addDays(today, 7);
        return el('tr', null, el('td', { class: 'b' }, i.name), el('td', null, num(i.stock) + ' ' + UNITS[i.unit]), el('td', { class: 'small' }, 'أدنى ' + num(i.min_qty) + ' · أقصى ' + num(i.max_qty)),
          el('td', null, num(i.unit_cost, 4)), el('td', null, num(i.used7)), el('td', { class: exSoon ? 'red b' : '' }, i.next_exp || '—'), el('td', null, el('span', { class: 'pill ' + c }, t)),
          el('td', null, el('div', { class: 'row' }, el('button', { class: 'btn sm', onclick: () => batchDlg(i, load) }, 'استلام'), can('manager') ? el('button', { class: 'btn o sm', onclick: () => adjDlg(i, load) }, 'هالك / جرد') : null,
            el('button', { class: 'btn o sm', onclick: () => batchesDlg(i) }, 'الدفعات'), can('manager') ? el('button', { class: 'btn o sm', onclick: () => ingDlg(i, load) }, 'تعديل') : null)));
      }))));
  };
  await load(); return box;
};
function stockBars(inv) {
  const rows = inv.map(i => { const cap = +i.max_qty > 0 ? +i.max_qty : Math.max(+i.min_qty * 3, +i.stock, 1); const p = Math.max(0, Math.min(1, +i.stock / cap));
    const lvl = i.stock <= 0 || i.stock <= i.min_qty ? 'r' : i.stock <= i.min_qty * 1.5 ? 'a' : 'g'; return { i, p, lvl, minP: Math.min(1, +i.min_qty / cap) }; })
    .sort((a, b) => ({ r: 0, a: 1, g: 2 }[a.lvl] - { r: 0, a: 1, g: 2 }[b.lvl]) || a.p - b.p).slice(0, 12);
  return el('div', { class: 'stk' }, rows.map((x, k) => el('div', { class: 'sr ' + x.lvl },
    el('div', { class: 'sn' }, x.i.name), el('div', { class: 'st' }, el('i', { style: `width:${Math.max(x.p > 0 ? 2 : 0, x.p * 100)}%;animation-delay:${k * 50}ms` }), el('u', { style: `right:${x.minP * 100}%`, title: 'الحد الأدنى' })),
    el('div', { class: 'sv' }, num(x.i.stock) + ' ' + UNITS[x.i.unit]))));
}
function ingDlg(i, after) {
  i = i || {}; const n = el('input', { class: 'i', value: i.name || '' }); const u = el('select', { class: 'i' }, Object.entries(UNITS).map(([k, v]) => el('option', { value: k, selected: i.unit === k }, v)));
  const mn = el('input', { class: 'i', inputmode: 'decimal', value: i.min_qty ?? '' }), mx = el('input', { class: 'i', inputmode: 'decimal', value: i.max_qty ?? '' }), uc = el('input', { class: 'i', inputmode: 'decimal', value: i.unit_cost ?? '' });
  const ov = modal([el('h3', null, i.id ? 'تعديل خامة' : 'خامة جديدة'), el('div', { class: 'grid' }, el('label', { class: 'f' }, 'الاسم', n), el('label', { class: 'f' }, 'الوحدة', u),
    el('div', { class: 'row' }, el('label', { class: 'f' }, 'الحد الأدنى', mn), el('label', { class: 'f' }, 'الحد الأقصى', mx)), el('label', { class: 'f' }, 'تكلفة الوحدة (جرام/مل/قطعة)', uc),
    el('p', { class: 'small muted', style: 'margin:0' }, 'التكلفة بتتحدث تلقائيًا بالمتوسط المرجّح مع كل استلام بسعر.')),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('ing_save', { p: { id: i.id || null, name: n.value, unit: u.value, min_qty: +mn.value || 0, max_qty: +mx.value || 0, unit_cost: uc.value === '' ? null : +uc.value } }); ov.remove(); toast('اتحفظت'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}
function batchDlg(i, after) {
  const simple = !can('manager') && !isSuper();
  const qy = el('input', { class: 'i', inputmode: 'decimal' }), cost = el('input', { class: 'i', inputmode: 'decimal' }), pr = el('input', { class: 'i', type: 'date' }), ex = el('input', { class: 'i', type: 'date' }), sup = el('input', { class: 'i' });
  const pay = el('select', { class: 'i' }, Object.entries(EXPPAY).map(([k, v]) => el('option', { value: k }, k === 'drawer' ? 'من الخزنة (درج الكاشير)' : v)), el('option', { value: 'none' }, 'آجل / متسجل قبل كده'));
  const ov = modal([el('h3', null, 'استلام ' + i.name), el('div', { class: 'grid' },
    el('div', { class: 'row' }, el('label', { class: 'f' }, 'الكمية (' + UNITS[i.unit] + ')', qy), el('label', { class: 'f' }, (simple ? 'السعر الإجمالي (ج.م)' : 'إجمالي التكلفة (ج.م)'), cost)),
    ...(simple ? [el('label', { class: 'f' }, 'الدفع', pay), el('p', { class: 'notice warn', style: 'margin:0' }, 'راجع البند والكمية والسعر كويس، بعد الحفظ مش هينفع تتعدل.')]
      : [el('div', { class: 'row' }, el('label', { class: 'f' }, 'تاريخ الإنتاج', pr), el('label', { class: 'f' }, 'تاريخ الانتهاء', ex)), el('label', { class: 'f' }, 'المورد', sup), el('label', { class: 'f' }, 'الدفع', pay)])),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      const ar = v => v.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.');
      if (!(+ar(qy.value) > 0)) { qy.focus(); throw new Error('اكتب الكمية'); }
      if (simple && !(+ar(cost.value) > 0)) { cost.focus(); throw new Error('اكتب السعر'); }
      await rpc('batch_receive', { p_ing: i.id, p_qty: +ar(qy.value), p_cost: +ar(cost.value) || 0, p_prod: pr.value || null, p_exp: ex.value || null, p_supplier: sup.value, p_pay: pay.value }); ov.remove(); toast('اتسجل الاستلام'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}
function adjDlg(i, after) {
  const mode = el('select', { class: 'i' }, el('option', { value: 'waste' }, 'هالك (كمية اتخصمت)'), el('option', { value: 'set' }, 'جرد (الرصيد الفعلي)'));
  const qy = el('input', { class: 'i', inputmode: 'decimal' }), why = el('input', { class: 'i' });
  const ov = modal([el('h3', null, i.name + ' · الرصيد ' + num(i.stock) + ' ' + UNITS[i.unit]), el('div', { class: 'grid' }, el('label', { class: 'f' }, 'النوع', mode), el('label', { class: 'f' }, 'الكمية', qy), el('label', { class: 'f' }, 'السبب', why)),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('stock_adjust', { p_ing: i.id, p_mode: mode.value, p_qty: +qy.value, p_reason: why.value }); ov.remove(); toast('اتسجل'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}
function batchesDlg(i) {
  const ov = modal([el('h3', null, 'دفعات ' + i.name), table(['الاستلام', 'الكمية', 'المتبقي', 'التكلفة', 'إنتاج', 'انتهاء', 'المورد'], (i.batches || []).map(b => el('tr', null,
    el('td', null, dt(b.created_at)), el('td', null, num(b.qty)), el('td', { class: 'b' }, num(b.remaining)), el('td', null, fmt(b.cost)), el('td', null, b.prod_date || '—'),
    el('td', { class: b.exp_date && b.exp_date <= addDays(S.biz, 7) && b.remaining > 0 ? 'red b' : '' }, b.exp_date || '—'), el('td', null, b.supplier || '—')))),
    el('div', { class: 'acts' }, el('button', { class: 'btn o', onclick: () => ov.remove() }, 'إغلاق'))], true);
}

/* ============================ menu & recipes ============================ */
VIEWFN.menu = async () => {
  const box = el('div', { class: 'grid' }); let filter = '';
  const load = async () => {
    await loadProducts();
    const [costs, inv] = await Promise.all([rpc('menu_costs'), rpc('inventory')]);
    const vr = +S.settings.vat || 0, incl = S.settings.vat_incl !== false;
    const netP = p => incl ? p / (1 + vr / 100) : p;
    const draw = () => {
      const list = S.products.filter(p => !filter || p.name.includes(filter) || p.cat.includes(filter));
      tb.replaceChildren(...list.map(p => { const c = (costs[p.id] || {}).cost || 0; const np = netP(+p.price); const m = np > 0 ? (np - c) / np * 100 : 0; const hasR = ((costs[p.id] || {}).recipe || []).length;
        return el('tr', { style: p.active ? '' : 'opacity:.55' }, el('td', { class: 'b' }, p.name), el('td', null, p.cat), el('td', null, fmt(p.price)), el('td', null, hasR ? fmt(c) : el('span', { class: 'small amber' }, 'من غير ريسبي')),
          el('td', { class: hasR ? (m < 60 ? 'red b' : 'green b') : '' }, hasR ? num(m, 1) + '%' : '—'), el('td', null, p.active ? el('span', { class: 'pill on' }, 'متاح') : el('span', { class: 'pill n' }, 'موقوف')),
          el('td', null, el('button', { class: 'btn o sm', onclick: () => prodDlg(p, costs[p.id], inv, load) }, 'تعديل / ريسبي')));
      }));
    };
    const tb = el('tbody');
    box.replaceChildren(el('div', { class: 'head' }, el('h2', null, 'المنيو والريسبي'), el('div', { class: 'row' }, el('input', { class: 'i', placeholder: 'بحث...', oninput: e => { filter = e.target.value; draw(); } }),
      el('button', { class: 'btn', onclick: () => prodDlg(null, null, inv, load) }, 'صنف جديد'))),
      el('p', { class: 'notice' }, 'هامش الربح = (السعر بدون الضريبة − تكلفة الريسبي) ÷ السعر بدون الضريبة. الأحمر أقل من 60%، وده مؤشر إن الصنف محتاج مراجعة سعر أو ريسبي.'),
      el('div', { class: 'card tw' }, el('table', { class: 't' }, el('thead', null, el('tr', null, ['الصنف', 'القسم', 'السعر', 'التكلفة', 'الهامش', 'الحالة', ''].map(h => el('th', null, h)))), tb)));
    draw();
  };
  await load(); return box;
};
function prodDlg(p, cost, inv, after) {
  p = p || { active: true }; inv = inv.slice(); const recipe = ((cost && cost.recipe) || []).map(r => ({ ing: r.ing, qty: r.qty }));
  const n = el('input', { class: 'i', value: p.name || '', placeholder: 'مثلاً: لاتيه' }), c = el('input', { class: 'i', value: p.cat || '', list: 'katfcats', placeholder: 'مثلاً: قهوة ساخنة' }), pr = el('input', { class: 'i', inputmode: 'decimal', value: p.price ?? '' });
  const ac = el('input', { type: 'checkbox', checked: p.active !== false });
  const cats = el('datalist', { id: 'katfcats' }, [...new Set(S.products.map(x => x.cat))].map(x => el('option', { value: x })));
  const rbox = el('div'), sumBox = el('div', { class: 'kpis', style: 'margin-top:12px' });
  const im = () => Object.fromEntries(inv.map(i => [i.id, i]));
  const vr = +S.settings.vat || 0, incl = S.settings.vat_incl !== false;
  const drawSum = () => {
    const M = im(); const total = recipe.reduce((s, r) => s + (M[r.ing] ? M[r.ing].unit_cost * r.qty : 0), 0);
    const price = +pr.value || 0, net = incl ? price / (1 + vr / 100) : price, m = net > 0 ? (net - total) / net * 100 : 0;
    sumBox.replaceChildren(kpiX('تكلفة الكوباية', total, { still: true }), kpiX('السعر بدون ضريبة', net, { still: true }), kpiX('هامش الربح', m, { still: true, fmt: v => num(v, 1) + '%', tone: recipe.length && m < 60 ? 'bad' : '', dark: true, sub: recipe.length ? (m < 60 ? 'أقل من 60% · راجع السعر أو الكميات' : 'هامش كويس') : 'ضيف خامات الريسبي' }));
  };
  pr.addEventListener('input', drawSum);
  const newIng = r => {
    const nn = el('input', { class: 'i', placeholder: 'اسم الخامة' }), uu = el('select', { class: 'i' }, Object.entries(UNITS).map(([k, v]) => el('option', { value: k }, v)));
    const pk = el('input', { class: 'i', inputmode: 'decimal', placeholder: 'مثلاً 1000' }), pp = el('input', { class: 'i', inputmode: 'decimal', placeholder: 'مثلاً 850' });
    const ov = modal([el('h3', null, 'خامة جديدة'), el('p', { class: 'small muted' }, 'اكتب سعر العبوة وحجمها، والسيستم يحسب تكلفة الجرام أو المل لوحده. الخامة هتتضاف للمخزون برصيد صفر، وتزوّد رصيدها من "المخزون ← استلام".'),
      el('div', { class: 'grid' }, el('label', { class: 'f' }, 'الاسم', nn), el('label', { class: 'f' }, 'الوحدة', uu),
        el('div', { class: 'row' }, el('label', { class: 'f' }, 'حجم العبوة (بالوحدة)', pk), el('label', { class: 'f' }, 'سعر العبوة (ج.م)', pp))),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
        if (!nn.value.trim()) throw new Error('اكتب اسم الخامة');
        const uc = +pk.value > 0 ? Math.round((+pp.value || 0) / +pk.value * 1e6) / 1e6 : 0;
        const id = await rpc('ing_save', { p: { id: null, name: nn.value.trim(), unit: uu.value, min_qty: 0, max_qty: 0, unit_cost: uc } });
        inv.push({ id, name: nn.value.trim(), unit: uu.value, unit_cost: uc, stock: 0 }); r.ing = id; ov.remove(); toast('اتضافت الخامة'); drawR();
      }) }, 'إضافة'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  };
  const drawR = () => {
    const M = im();
    rbox.replaceChildren(table(['الخامة', 'الكمية في الكوباية', 'التكلفة', ''], recipe.map((r, k) => el('tr', null,
      el('td', null, el('select', { class: 'i', style: 'min-width:190px', onchange: e => { if (e.target.value === '__new') { e.target.value = r.ing || ''; return newIng(r); } r.ing = e.target.value; drawR(); } },
        el('option', { value: '' }, 'اختار خامة...'), inv.map(i => el('option', { value: i.id, selected: r.ing === i.id }, i.name + ' (' + UNITS[i.unit] + ')')), el('option', { value: '__new' }, '+ خامة جديدة مش موجودة...'))),
      el('td', null, el('div', { class: 'row', style: 'align-items:center;flex-wrap:nowrap' }, el('input', { class: 'i', style: 'width:100px', inputmode: 'decimal', value: r.qty || '', placeholder: '0', oninput: e => { r.qty = +e.target.value || 0; drawCost(); } }),
        el('span', { class: 'small muted' }, M[r.ing] ? UNITS[M[r.ing].unit] : ''))),
      el('td', { class: 'b', 'data-k': k }, M[r.ing] ? fmt(M[r.ing].unit_cost * r.qty) : '—'), el('td', null, el('button', { class: 'btn o sm', onclick: () => { recipe.splice(k, 1); drawR(); } }, 'حذف'))))),
      el('div', { class: 'row', style: 'margin-top:8px' }, el('button', { class: 'btn sm', onclick: () => { recipe.push({ ing: '', qty: 0 }); drawR(); } }, '+ خامة للريسبي'),
        el('button', { class: 'btn o sm', onclick: () => { const r = { ing: '', qty: 0 }; recipe.push(r); drawR(); newIng(r); } }, '+ خامة جديدة')));
    drawSum();
  };
  const drawCost = () => { const M = im(); rbox.querySelectorAll('td[data-k]').forEach(td => { const r = recipe[+td.dataset.k]; td.textContent = M[r.ing] ? fmt(M[r.ing].unit_cost * r.qty) : '—'; }); drawSum(); };
  drawR();
  const ov = modal([el('h3', null, p.id ? 'تعديل ' + p.name : 'صنف جديد في المنيو'), cats,
    el('div', { class: 'row' }, el('label', { class: 'f', style: 'flex:2' }, 'اسم الصنف', n), el('label', { class: 'f', style: 'flex:1' }, 'القسم', c), el('label', { class: 'f', style: 'flex:1' }, 'السعر (شامل الضريبة)', pr)),
    el('label', { class: 'c', style: 'margin:10px 0' }, ac, 'متاح للبيع في الكاشير'),
    el('div', { class: 'rhead' }, el('h3', { style: 'margin:0' }, 'الريسبي'), el('span', { class: 'small muted' }, 'الكميات دي بتتخصم من المخزون أوتوماتيك مع كل كوباية تتباع')),
    rbox, sumBox,
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      if (!n.value.trim()) throw new Error('اكتب اسم الصنف'); if (!(+pr.value > 0)) throw new Error('اكتب السعر');
      await rpc('product_save', { p: { id: p.id || null, name: n.value.trim(), cat: c.value.trim() || 'أخرى', price: +pr.value, active: ac.checked, recipe: recipe.filter(r => r.ing && r.qty > 0) } }); ov.remove(); toast('اتحفظ الصنف والريسبي'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))], true);
}

/* ============================ dashboard ============================ */
const PAYC = { cash: CH.olive, instapay: CH.goldD, visa: CH.leaf, wallet: CH.gold };
VIEWFN.dash = async () => {
  const d = await rpc('dashboard'); const r = d.report, m = d.month || r; await refreshMe(); rerenderTop();
  const trend = d.trend || []; const yest = trend.length > 1 ? +trend[trend.length - 2].amt : 0;
  const hours = Array.from({ length: 18 }, (_, k) => (k + 8) % 24); const bh = Object.fromEntries((r.by_hour || []).map(x => [x.h, +x.amt]));
  const pct = (a, b) => b ? num(a / b * 100, 1) + '%' : '—';
  return el('div', { class: 'grid' },
    el('div', { class: 'head' }, el('div', null, el('h2', { style: 'margin:0' }, 'الداشبورد'), el('div', { class: 'small muted' }, DAYS[new Date(d.biz + 'T12:00').getDay()] + ' ' + d.biz + ' · يوم العمل الحالي')),
      el('div', { class: 'row' }, el('button', { class: 'btn o sm', onclick: renderApp }, 'تحديث'), el('button', { class: 'btn g sm', onclick: excelDlg }, xlIcon(), ' تصدير Excel'))),
    S.mailReady ? null : el('p', { class: 'notice warn' }, 'إيميل التقارير لسه مش متفعّل.' + (S.me.is_admin ? ' روح "الإعدادات" وحط مفتاح Resend.' : ' كلّم عمر يفعّله من الإعدادات.')),
    el('div', { class: 'kpis' }, kpiX('مبيعات اليوم', r.gross, { dark: true, prev: yest, vs: 'عن امبارح' }), kpiX('عدد الطلبات', r.n, { fmt: n => num(n, 0) }), kpiX('متوسط الفاتورة', r.avg),
      kpiX('مجمل الربح', r.gp, { sub: 'هامش ' + pct(r.gp, r.net) }), kpiX('صافي الربح التقديري', r.np, { dark: true, sub: 'هامش ' + pct(r.np, r.net) }),
      kpiX('مصروفات اليوم', r.exp_all || 0, { tone: 'warn' }), kpiX('خصومات', r.disc), kpiX('ملغاة', r.void_amt, { sub: r.void_n + ' فاتورة', tone: r.void_n ? 'bad' : '' })),
    el('div', { class: 'g2' },
      chartCard('المبيعات آخر 14 يوم', columns(trend.map((x, k) => ({ k: x.biz.slice(8) + '/' + x.biz.slice(5, 7), v: +x.amt, hi: k === trend.length - 1 })), { label: 'المبيعات آخر 14 يوم' })),
      chartCard('طرق الدفع النهارده', donut(Object.entries(PAY).map(([k, v]) => ({ k: v, v: +r.pay[k].amt, c: PAYC[k] })), { empty: 'مفيش مبيعات لسه النهارده' }))),
    el('div', { class: 'g2' },
      chartCard('المبيعات بالساعة', (r.by_hour || []).length ? columns(hours.map(h => ({ k: (h % 12 || 12) + (h < 12 ? 'ص' : 'م'), v: bh[h] || 0 })), { h: 170, color: CH.goldD, label: 'المبيعات بالساعة' }) : el('div', { class: 'ch-empty' }, 'مفيش مبيعات لسه النهارده')),
      chartCard('الأكثر مبيعًا النهارده', barsH(r.items.slice(0, 7).map(i => ({ k: i.name, v: i.amt, s: '× ' + i.q })), { empty: 'مفيش مبيعات لسه النهارده' }))),
    el('div', { class: 'card ch' }, el('div', { class: 'chh' }, el('h3', null, 'الشهر لحد النهارده'), el('span', { class: 'small muted' }, m.from + ' ← ' + m.to)),
      el('div', { class: 'kpis' }, kpiX('مبيعات الشهر', m.gross, { dark: true }), kpiX('الطلبات', m.n, { fmt: n => num(n, 0) }), kpiX('تكلفة الخامات', m.cost, { sub: 'Food cost ' + pct(m.cost, m.net) }),
        kpiX('المصروفات', m.exp_all || 0), kpiX('صافي الربح', m.np, { dark: true, sub: 'هامش ' + pct(m.np, m.net) }))),
    el('div', { class: 'g2' },
      el('div', { class: 'card' }, el('h3', null, 'الشيفت الحالي'), d.live ? el('div', null,
        el('p', null, SH[d.live.shift.type], ' · فتحه ', el('b', null, d.live.opened_by), ' ', tm(d.live.shift.opened_at)),
        el('div', { class: 'kpis' }, kpiX('مبيعات الشيفت', d.live.report.gross), kpiX('المتوقع في الدرج', d.live.expected, { dark: true })),
        el('p', { class: 'small muted' }, 'الموجودين: ' + d.live.people.map(p => p.name).join('، '))) : el('p', { class: 'muted' }, 'مفيش شيفت مفتوح دلوقتي')),
      el('div', { class: 'card' }, el('h3', null, 'تنبيهات المخزون'), d.alerts.length ? stockBars(d.alerts.map(a => ({ name: a.name, unit: a.unit, stock: +a.stock, min_qty: +a.min, max_qty: +a.max || 0 }))) : el('div', { class: 'ch-empty' }, 'المخزون تمام ✓')),
      el('div', { class: 'card' }, el('h3', null, 'أحداث تحتاج انتباهك'), table(['الوقت', 'الحدث', 'مين', 'التفاصيل'], d.recent.map(a => el('tr', null, el('td', { class: 'small' }, dt(a.at)), el('td', { class: 'b' }, ACT[a.action] || a.action), el('td', null, a.who), el('td', { class: 'small' }, auditText(a.action, a.details)))))),
      el('div', { class: 'card' }, el('h3', null, 'آخر الإيميلات'), table(['الوقت', 'الموضوع', 'الحالة'], d.mail.map(x => el('tr', null, el('td', { class: 'small' }, dt(x.at)), el('td', { class: 'small' }, x.subject), el('td', { class: 'small ' + (x.status === 'queued' ? 'green' : 'red') }, x.status === 'queued' ? 'اتبعت' : x.status)))))));
};

/* ============================ closing ============================ */
VIEWFN.closing = async () => {
  const box = el('div', { class: 'grid' }); const st = S.closing || (S.closing = { kind: 'day', ref: S.biz }); if (!st.type) st.type = 'e';
  const KN = { day: 'يومي', shift: 'شيفت', week: 'أسبوعي', month: 'شهري' };
  const shift = n => { const [y, mo] = st.ref.split('-').map(Number);
    if (st.kind === 'shift') { const i = (n > 0 ? 1 : -1) + (st.type === 'e' ? 1 : 0); st.type = (i % 2 + 2) % 2 ? 'e' : 'm'; st.ref = addDays(st.ref, Math.floor(i / 2)); if (st.ref > S.biz) st.ref = S.biz; load(); return; }
    st.ref = st.kind === 'day' ? addDays(st.ref, n) : st.kind === 'week' ? addDays(st.ref, 7 * n) : ymd(new Date(y, mo - 1 + n, 1)); if (st.ref > S.biz) st.ref = S.biz; load(); };
  const load = async () => {
    box.replaceChildren(el('div', { class: 'empty' }, 'جارِ الحساب...'));
    const closingBar = (c, title, STAT) => el('div', { class: 'clbar card' },
        el('div', { class: 'seg' }, Object.entries(KN).map(([k, v]) => el('button', { 'aria-pressed': String(st.kind === k), onclick: () => { st.kind = k; st.ref = S.biz; if (k === 'shift') st.type = S.shift ? S.shift.type : 'e'; load(); } }, v))),
        el('div', { class: 'nav2' }, el('button', { class: 'btn o sm', 'aria-label': 'الفترة اللي قبل', onclick: () => shift(-1) }, '→'),
          el('div', { class: 'per' }, el('b', null, title), STAT ? el('span', { class: 'pill ' + STAT[0] }, STAT[1]) : null),
          el('button', { class: 'btn o sm', 'aria-label': 'الفترة اللي بعد', disabled: st.kind === 'shift' ? (st.ref >= S.biz && st.type === 'e') : c.to >= S.biz, onclick: () => shift(1) }, '←'),
          el('input', { class: 'i', type: 'date', value: st.ref, max: S.biz, onchange: e => { if (e.target.value) { st.ref = e.target.value; load(); } } })));
    const isSh = st.kind === 'shift';
    const [c, h] = await Promise.all([isSh ? rpc('closing_shift', { p_ref: st.ref, p_type: st.type }) : rpc('closing', { p_kind: st.kind, p_ref: st.ref }), isSh ? Promise.resolve([]) : rpc('closing_history', { p_kind: st.kind })]);
    if (isSh && c.none) { box.replaceChildren(closingBar(c), el('div', { class: 'card' }, el('p', { class: 'muted' }, 'مفيش شيفت ' + SH[st.type] + ' في اليوم ده.'))); return; }
    const r = c.report, p = c.prev; const pct = (a, b) => b ? num(a / b * 100, 1) + '%' : '—';
    const title = isSh ? 'الشيفت ' + SH[st.type] + ' · ' + c.from : st.kind === 'day' ? DAYS[new Date(c.from + 'T12:00').getDay()] + ' ' + c.from : st.kind === 'week' ? 'أسبوع ' + c.from + ' ← ' + c.to : c.from.slice(0, 7);
    const STAT = { closed: ['on', 'متقفل ✓'], running: ['w', 'الفترة لسه شغالة'], pending: ['off', c.open_days + ' يوم مستني تقفيل'] }[c.status];
    const vsl = { shift: 'عن الشيفت اللي قبله', day: 'عن اليوم اللي قبله', week: 'عن الأسبوع اللي فات', month: 'عن الشهر اللي فات' }[st.kind];
    const lines = [['إجمالي المبيعات', r.gross], ['(−) ضريبة القيمة المضافة ' + r.vat_rate + '%', r.vat], ['صافي المبيعات', r.net, 1], ['(−) تكلفة البضاعة المباعة', r.cost], ['مجمل الربح', r.gp, 1],
      ...Object.entries(r.exp).map(([k, v]) => ['(−) ' + k, v]), ['(−) هالك وعجز جرد', r.shrink], ['ربح التشغيل', r.op, 1], ['(−) ضريبة الدخل التقديرية ' + r.inc_tax_rate + '%', r.inc_tax], ['صافي الربح بعد الضرائب', r.np, 2]];
    box.replaceChildren(
      el('div', { class: 'head' }, el('div', null, el('h2', { style: 'margin:0' }, 'تقفيل الحسابات')),
        el('div', { class: 'row' },
          isSh ? null : el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, async () => { await rpc('report_email', { p_from: c.from, p_to: c.to }); toast(S.mailReady ? 'التقرير اتبعت على ' + (S.settings.owner_email || 'الإيميل') : 'اتسجل، بس مفتاح الإيميل مش متحط لسه فمش هيوصل'); }) }, 'ابعت التقرير على الإيميل'),
          isSh ? null : el('button', { class: 'btn g sm', onclick: e => act(e.currentTarget, async () => { await exportExcel(c.from, c.to, 'تقفيل ' + KN[st.kind]); toast('اتحمل ملف الإكسل'); }) }, xlIcon(), ' تصدير الفترة Excel'))),
      closingBar(c, title, STAT),
      el('div', { class: 'kpis' }, kpiX('إجمالي المبيعات', r.gross, { dark: true, prev: p.gross, vs: vsl }), kpiX('عدد الطلبات', r.n, { fmt: n => num(n, 0), prev: p.n, vs: vsl }),
        kpiX('متوسط الفاتورة', r.avg, { prev: p.avg, vs: vsl }), kpiX('تكلفة الخامات', r.cost, { prev: p.cost, inverse: true, vs: vsl, sub: 'Food cost ' + pct(r.cost, r.net) }),
        kpiX('المصروفات التشغيلية', r.exp_total, { prev: p.exp_total, inverse: true, vs: vsl }), kpiX('صافي الربح', r.np, { dark: true, prev: p.np, vs: vsl, sub: 'هامش ' + pct(r.np, r.net) })),
      el('div', { class: 'g2' },
        el('div', { class: 'card ch' }, el('div', { class: 'chh' }, el('h3', null, 'قائمة الدخل · ' + title)),
          el('table', { class: 't stmt' }, el('tbody', null, lines.map(l => el('tr', { class: l[2] === 2 ? 'net' : l[2] ? 'sub' : '' }, el('td', null, l[0]), el('td', { class: 'num' }, fmt(l[1]))))))),
        el('div', { class: 'grid' },
          st.kind === 'day' || isSh
            ? chartCard('الصباحي والمسائي', r.shifts.length ? barsH(r.shifts.map(s => ({ k: SHS[s.type], v: s.gross, s: s.variance == null ? (s.status === 'open' ? 'مفتوح' : 'تلقائي') : +s.variance < 0 ? 'عجز ' + num(-s.variance) : +s.variance > 0 ? 'زيادة ' + num(s.variance) : 'الدرج مظبوط', c: s.type === 'm' ? CH.goldD : CH.olive }))) : el('div', { class: 'ch-empty' }, 'مفيش شيفتات في اليوم ده'))
            : chartCard('المبيعات يوم بيوم', columns(c.days.map(x => ({ k: st.kind === 'week' ? DAYS[new Date(x.biz + 'T12:00').getDay()].replace('ال', '') : x.biz.slice(8), v: +x.gross })), { h: 180, label: 'المبيعات يوم بيوم' })),
          chartCard('طرق الدفع', donut(Object.entries(PAY).map(([k, v]) => ({ k: v, v: +r.pay[k].amt, c: PAYC[k] })))),
          chartCard('المصروفات حسب طريقة الدفع', donut(Object.entries(EXPPAY).map(([k, v], i) => ({ k: v, v: +(r.exp_pay || {})[k] || 0, c: [CH.olive, CH.goldD, CH.red, CH.leaf][i] })), { empty: 'مفيش مصروفات في الفترة دي' })))),
      st.kind !== 'day' && !isSh ? el('div', { class: 'card' }, el('h3', null, 'أيام الفترة'), table(['اليوم', 'الطلبات', 'المبيعات', 'المصروفات', 'الحالة'], c.days.map(x => el('tr', null,
        el('td', { class: 'b' }, DAYS[new Date(x.biz + 'T12:00').getDay()] + ' ' + x.biz), el('td', null, x.n), el('td', { class: 'b' }, fmt(x.gross)), el('td', null, fmt(x.exp)),
        el('td', null, x.closed ? el('span', { class: 'pill on' }, x.auto ? 'متقفل تلقائي' : 'متقفل') : x.biz === S.biz ? el('span', { class: 'pill w' }, 'شغال') : +x.gross || x.n ? el('span', { class: 'pill off' }, 'مش متقفل') : el('span', { class: 'pill n' }, 'مفيش حركة'))))))
        : el('div', { class: 'card' }, el('h3', null, 'الشيفتات'), table(['الشيفت', 'الموجودين', 'المبيعات', 'المتوقع', 'المعدود', 'الدرج'], r.shifts.map(s => el('tr', null, el('td', { class: 'b' }, SHS[s.type]), el('td', { class: 'small' }, s.people.join('، ')),
          el('td', { class: 'b' }, fmt(s.gross)), el('td', null, s.expected == null ? '—' : fmt(s.expected)), el('td', null, s.counted == null ? '—' : fmt(s.counted)),
          el('td', { class: +s.variance < 0 ? 'red b' : 'green' }, s.variance == null ? (s.status === 'open' ? 'مفتوح' : 'تلقائي') : +s.variance < 0 ? 'عجز ' + fmt(-s.variance) : +s.variance > 0 ? 'زيادة ' + fmt(s.variance) : 'مظبوط ✓'))))),
      isSh ? null : el('div', { class: 'card ch' }, el('div', { class: 'chh' }, el('h3', null, 'سجل التقفيلات (' + KN[st.kind] + ')')),
        columns(h.slice().reverse().map(x => ({ k: st.kind === 'month' ? x.from.slice(5, 7) + '/' + x.from.slice(2, 4) : x.from.slice(8) + '/' + x.from.slice(5, 7), v: +x.gross, hi: x.from === c.from })), { h: 160, label: 'سجل التقفيلات' }),
        table(['الفترة', 'الطلبات', 'المبيعات', 'تكلفة الخامات', 'المصروفات', 'صافي الربح', 'الهامش', 'الحالة'], h.map(x => el('tr', { class: x.from === c.from ? 'sel' : '', style: 'cursor:pointer', onclick: () => { st.ref = x.from; load(); } },
          el('td', { class: 'b' }, st.kind === 'day' ? DAYS[new Date(x.from + 'T12:00').getDay()] + ' ' + x.from : st.kind === 'month' ? x.from.slice(0, 7) : x.from + ' ← ' + x.to),
          el('td', null, x.n), el('td', { class: 'b' }, fmt(x.gross)), el('td', null, fmt(x.cost)), el('td', null, fmt(x.exp)), el('td', { class: +x.np < 0 ? 'red b' : 'b' }, fmt(x.np)), el('td', null, pct(x.np, x.net)),
          el('td', null, x.closed ? el('span', { class: 'pill on' }, 'متقفل') : x.to >= S.biz ? el('span', { class: 'pill w' }, 'شغال') : +x.n ? el('span', { class: 'pill off' }, 'ناقص تقفيل') : el('span', { class: 'pill n' }, '—')))))));
  };
  await load(); return box;
};
function auditText(a, d) {
  d = d || {};
  switch (a) {
    case 'void': return (d.no || '') + ' · ' + fmt(d.amount) + ' · ' + (d.reason || '') + (d.approved_by ? ' · موافقة ' + d.approved_by : '');
    case 'discount': return (d.no || '') + ' · ' + fmt(d.amount) + ' · موافقة ' + (d.approved_by || '');
    case 'exp': case 'wd': case 'in': return fmt(d.amount) + ' · ' + (d.category || '') + ' · ' + (d.note || '');
    case 'approve_fail': return 'محاولة باسم ' + (d.username || '');
    case 'waste': case 'adj': return (d.name || '') + ' · فرق ' + num(d.diff) + ' · قيمة ' + fmt(d.value) + ' · ' + (d.reason || '');
    case 'product_edit': return (d.name || '') + (d.old_price != null && +d.old_price !== +d.price ? ' · السعر ' + num(d.old_price) + ' ← ' + num(d.price) : '');
    case 'shift_open': return SHS[d.type] + ' · رصيد ' + fmt(d.cash);
    case 'shift_close': return SHS[d.type] + ' · ' + (d.variance == null ? 'تلقائي' : (+d.variance < 0 ? 'عجز ' + fmt(-d.variance) : +d.variance > 0 ? 'زيادة ' + fmt(d.variance) : 'مظبوط'));
    case 'batch': return (d.name || '') + ' · ' + num(d.qty) + ' · ' + fmt(d.cost) + (d.exp ? ' · ينتهي ' + d.exp : '');
    case 'staff_add': case 'staff_edit': return (d.name || '') + ' · ' + (ROLE[d.role] || '') + (d.pw_changed ? ' · تغيير باسورد' : '') + (d.active === false ? ' · موقوف' : '');
    case 'day_close': return d.biz + (d.auto ? ' · تلقائي' : '');
    case 'reprint': return d.no || '';
    case 'tab_merge': return (d.from || '') + ' ← ' + (d.into || '');
    case 'tab_remove': return (d.tab || '') + ' · ' + (d.name || '') + ' × ' + (d.qty || '') + ' · ' + fmt(d.amount) + ' · موافقة ' + (d.approved_by || '');
    default: { const s = JSON.stringify(d); return s === '{}' ? '' : s.slice(0, 120); }
  }
}

async function fetchAll(table, cols, filter) {
  const out = []; for (let from = 0; ; from += 1000) {
    let qq = sb.from(table).select(cols || '*').range(from, from + 999); if (filter) qq = filter(qq);
    const rows = await q(qq); out.push(...rows); if (rows.length < 1000) break;
  } return out;
}
/* ============================ staff ============================ */
VIEWFN.staff = async () => {
  const rows = await q(sb.from('staff').select('*').order('created_at'));
  const box = el('div', { class: 'grid' });
  box.append(el('div', { class: 'head' }, el('h2', null, 'الموظفين والصلاحيات'), el('button', { class: 'btn', onclick: () => staffDlg(null) }, 'موظف جديد')),
    el('div', { class: 'notice' }, el('b', null, 'الموظف: '), 'يفتح الشيفت ويعمل طلبات ويطبع ويشوف طلباته بس. ', el('b', null, 'المدير: '), 'الشيفتات والخزنة والمخزون والمنيو والخصم والإلغاء. ', el('b', null, 'المالك: '), 'تقفيل الحسابات والداشبورد والتكاليف والأرباح وسجل الرقابة. ', el('b', null, 'المطور: '), 'إعدادات النظام والموظفين والباسوردات.'),
    el('div', { class: 'card' }, table(['الاسم', 'اسم المستخدم', 'الدور', 'الحالة', ''], rows.map(s => el('tr', null, el('td', { class: 'b' }, s.name), el('td', null, el('span', { class: 'ltr' }, s.username)),
      el('td', null, roleName(s)), el('td', null, s.active ? el('span', { class: 'pill on' }, 'نشط') : el('span', { class: 'pill off' }, 'موقوف')),
      el('td', null, el('button', { class: 'btn o sm', onclick: () => staffDlg(s) }, 'تعديل')))))));
  return box;
};
function staffDlg(s) {
  s = s || { role: 'staff', active: true };
  const n = el('input', { class: 'i', value: s.name || '' }), u = el('input', { class: 'i', dir: 'ltr', value: s.username || '', disabled: !!s.id, autocapitalize: 'off' });
  const r = el('select', { class: 'i' }, Object.entries(ROLE).map(([k, v]) => el('option', { value: k, selected: s.role === k }, v)));
  const p = el('input', { class: 'i', type: 'text', autocomplete: 'off', placeholder: s.id ? 'سيبه فاضي لو مش هتغيّره' : '6 حروف أو أرقام على الأقل' });
  const a = el('input', { type: 'checkbox', checked: s.active });
  const ov = modal([el('h3', null, s.id ? 'تعديل ' + s.name : 'موظف جديد'), el('div', { class: 'grid' }, el('label', { class: 'f' }, 'الاسم', n), el('label', { class: 'f' }, 'اسم المستخدم (إنجليزي صغير)', u),
    el('label', { class: 'f' }, 'الدور', r), el('label', { class: 'f' }, s.id ? 'باسورد جديد' : 'الباسورد', p), el('label', { class: 'c' }, a, 'الحساب نشط (لو اتشال مش هيقدر يدخل)')),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('staff_save', { p_id: s.id || null, p_username: u.value.trim().toLowerCase(), p_name: n.value, p_role: r.value, p_password: p.value, p_active: a.checked });
      ov.remove(); toast('اتحفظ'); renderApp();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ audit ============================ */
VIEWFN.audit = async () => {
  const [rows, staff] = await Promise.all([q(sb.from('audit_log').select('*').order('at', { ascending: false }).limit(400)), q(sb.from('staff').select('id,name'))]);
  const nm = Object.fromEntries(staff.map(s => [s.id, s.name])); let f = '';
  const tb = el('tbody');
  const draw = () => tb.replaceChildren(...rows.filter(r => !f || r.action === f).map(r => el('tr', null, el('td', { class: 'small' }, dt(r.at)), el('td', { class: 'b' }, ACT[r.action] || r.action), el('td', null, nm[r.by] || 'النظام'), el('td', { class: 'small' }, auditText(r.action, r.details)))));
  draw();
  return el('div', { class: 'grid' }, el('div', { class: 'head' }, el('h2', null, 'سجل الرقابة'), el('select', { class: 'i', onchange: e => { f = e.target.value; draw(); } }, el('option', { value: '' }, 'كل الأحداث'), Object.entries(ACT).map(([k, v]) => el('option', { value: k }, v)))),
    el('p', { class: 'notice' }, 'كل عملية في السيستم بتتسجل هنا على السيرفر ومحدش يقدر يمسحها أو يعدّلها من الواجهة.'),
    el('div', { class: 'card tw' }, el('table', { class: 't' }, el('thead', null, el('tr', null, ['الوقت', 'الحدث', 'مين', 'التفاصيل'].map(h => el('th', null, h)))), tb)));
};

/* ============================ settings ============================ */
VIEWFN.settings = async () => {
  await refreshMe(); if (!S.me.is_admin) { S.view = defaultView(); return el('p', { class: 'notice bad' }, 'الإعدادات لعمر بس.'); } const c = S.settings;
  const inp = (k, extra) => el('input', Object.assign({ class: 'i', value: c[k] ?? '' }, extra || {}));
  const chk = k => el('input', { type: 'checkbox', checked: !!c[k] });
  const F = { owner_email: inp('owner_email', { dir: 'ltr', type: 'email', readonly: true, disabled: true }), mail_sale: chk('mail_sale'), mail_cash: chk('mail_cash'), mail_shift: chk('mail_shift'),
    vat: inp('vat', { inputmode: 'decimal' }), vat_incl: chk('vat_incl'), inc_tax: inp('inc_tax', { inputmode: 'decimal' }), addr: inp('addr'), phone: inp('phone', { dir: 'ltr' }),
    tax_no: inp('tax_no', { dir: 'ltr' }), footer: inp('footer'), copies: inp('copies', { type: 'number', min: 1, max: 3 }), idle_min: inp('idle_min', { type: 'number', min: 2, max: 120 }) };
  const key = el('input', { class: 'i', dir: 'ltr', type: 'password', placeholder: S.mailReady ? 'المفتاح متسجل ✓ (اكتب جديد لو عايز تغيّره)' : 're_...' });
  const from = el('input', { class: 'i', dir: 'ltr', placeholder: 'KATF POS <onboarding@resend.dev>' });
  const save = e => act(e.currentTarget, async () => {
    const p = {}; for (const k in F) p[k] = F[k].type === 'checkbox' ? F[k].checked : F[k].value;
    p.vat = +p.vat; p.inc_tax = +p.inc_tax; p.copies = +p.copies; p.idle_min = +p.idle_min;
    await rpc('settings_save', { p }); await refreshMe(); toast('اتحفظت الإعدادات');
  });
  return el('div', { class: 'grid' }, el('h2', null, 'الإعدادات'),
    el('div', { class: 'g2' },
      el('div', { class: 'card grid' }, el('h3', null, 'تقارير المالك على الإيميل'), el('label', { class: 'f' }, 'التقارير بتتبعت على الإيميل ده بس', F.owner_email),
        el('label', { class: 'c' }, F.mail_sale, 'إيميل مع كل عملية بيع'), el('label', { class: 'c' }, F.mail_cash, 'إيميل مع كل مصروف أو سحب أو إلغاء'), el('label', { class: 'c' }, F.mail_shift, 'إيميل تقفيل كل شيفت'),
        el('p', { class: 'small muted', style: 'margin:0' }, 'تقرير اليوم بيتبعت دايمًا، والأسبوعي مع تقفيل الجمعة، والشهري آخر يوم في الشهر.')),
      el('div', { class: 'card grid' }, el('h3', null, 'الضرائب'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'ضريبة القيمة المضافة %', F.vat), el('label', { class: 'f' }, 'ضريبة الدخل التقديرية %', F.inc_tax)),
        el('label', { class: 'c' }, F.vat_incl, 'أسعار المنيو شاملة الضريبة'), el('p', { class: 'small muted', style: 'margin:0' }, 'ضريبة الدخل بتتحسب تقديريًا على ربح التشغيل للمتابعة بس، والإقرار الرسمي مع المحاسب.')),
      el('div', { class: 'card grid' }, el('h3', null, 'الفاتورة والطباعة'), el('label', { class: 'f' }, 'العنوان', F.addr), el('div', { class: 'row' }, el('label', { class: 'f' }, 'التليفون', F.phone), el('label', { class: 'f' }, 'رقم التسجيل الضريبي', F.tax_no)),
        el('label', { class: 'f' }, 'جملة آخر الفاتورة', F.footer), el('div', { class: 'row' }, el('label', { class: 'f' }, 'الخروج التلقائي بعد (دقيقة)', F.idle_min)),
        el('button', { class: 'btn o sm', onclick: () => printOrder({ no: 'TEST-001', created_at: new Date().toISOString(), cashier: S.me.name, shift_type: 'm', items: [{ name: 'كابتشينو', price: 110, qty: 2, note: 'بدون سكر' }, { name: 'سان سيباستيان تشيز كيك', price: 150, qty: 1 }], sub: 370, disc: 0, vat: 51.8, total: 421.8, method: 'cash', received: 450, change_amt: 28.2 }) }, 'طباعة تجريبية'),
        el('p', { class: 'small muted', style: 'margin:0' }, 'عشان الفاتورة تطبع على طول من غير شاشة المعاينة: شغّل السيستم على جهاز الكاشير من اختصار Katf POS على سطح المكتب (فيه وضع الطباعة المباشرة)، واتأكد إن طابعة الفواتير هي الطابعة الافتراضية في ويندوز.')),
      el('div', { class: 'card grid' }, el('h3', null, 'مفتاح إرسال الإيميل (Resend)'),
        el('p', { class: 'small muted', style: 'margin:0' }, 'اعمل حساب مجاني على resend.com بنفس إيميل المالك، وخد API Key وحطه هنا. المفتاح بيتحفظ على السيرفر ومش بيظهر لأي حد.'),
        el('label', { class: 'f' }, 'API Key', key), el('label', { class: 'f' }, 'اسم المُرسل (اختياري)', from),
        el('div', { class: 'row' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => { if (!key.value.trim()) throw new Error('اكتب المفتاح'); await rpc('set_mail_key', { p_key: key.value.trim(), p_from: from.value.trim() || null }); key.value = ''; await refreshMe(); toast('اتحفظ المفتاح'); renderApp(); }) }, 'حفظ المفتاح'),
          el('button', { class: 'btn o', onclick: e => act(e.currentTarget, async () => { await rpc('mail_test'); toast('اتبعتت رسالة تجريبية. شوف الإيميل (والسبام)'); }) }, 'إرسال رسالة تجريبية')))),
    el('div', null, el('button', { class: 'btn g big', style: 'max-width:320px', onclick: save }, 'حفظ الإعدادات')));
};

boot();
