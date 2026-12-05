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
const ROLE = { staff: 'موظف', manager: 'مدير', owner: 'المالك' };
const SH = { m: 'الصباحي (8ص–4م)', e: 'المسائي (4م–1ص)' };
const SHS = { m: 'الصباحي', e: 'المسائي' };
const UNITS = { g: 'جرام', ml: 'مل', pc: 'قطعة' };
const EXPCATS = ['تكاليف خامات', 'مصاريف مدفوعة', 'مرتبات', 'فواتير (كهرباء/مياه/غاز/نت)', 'نثريات', 'إيجار', 'صيانة', 'أخرى'];
const ACT = { login: 'دخول', logout: 'خروج', setup: 'تجهيز النظام', staff_add: 'إضافة موظف', staff_edit: 'تعديل موظف', discount: 'خصم', void: 'إلغاء فاتورة',
  approve_fail: 'موافقة مدير غلط', shift_open: 'فتح شيفت', shift_close: 'تقفيل شيفت', day_close: 'تقفيل يوم', exp: 'مصروف', wd: 'سحب نقدي', in: 'إيداع فلوس حي',
  ing_add: 'إضافة خامة', ing_edit: 'تعديل خامة', batch: 'استلام خامات', waste: 'هالك', adj: 'تسوية جرد', product_add: 'صنف جديد', product_edit: 'تعديل صنف',
  settings: 'تعديل الإعدادات', mail_key: 'مفتاح الإيميل', reprint: 'إعادة طباعة', drawer: 'فتح الدرج' };

const S = { me: null, settings: {}, shift: null, biz: null, dayClosed: false, mailReady: false, products: [], view: 'pos',
  cart: [], cat: '', q: '', disc: { t: 'amt', v: 0, appr: null }, pay: 'cash', rcv: '', lastAct: Date.now(), busy: false };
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
    const st = await rpc('setup_status');
    if (!st.ready) renderSetup(); else renderLogin();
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

function heroSlides() {
  const photos = (CFG.photos && CFG.photos.length ? CFG.photos : [{ src: 'assets/katf-logo.jpg', fit: 'contain' }]);
  const imgs = photos.map((p, i) => el('img', { class: 'slide ' + (p.fit || 'cover') + (i === 0 ? ' on' : ''), src: p.src, alt: i === 0 ? 'كتف كافيه' : '' }));
  if (imgs.length > 1) { let k = 0; clearInterval(S.slideT); S.slideT = setInterval(() => { imgs[k].classList.remove('on'); k = (k + 1) % imgs.length; imgs[k].classList.add('on'); }, 6000); }
  return el('section', { class: 'hero' }, imgs,
    el('div', { class: 'cap' }, el('div', null, el('h1', null, 'كتف · Specialty Café'), el('p', null, 'نظام الكاشير والإدارة: المبيعات والشيفتات والخزنة والمخزون والتقارير في مكان واحد.')),
      el('div', { class: 'feats' }, el('span', null, 'دخول بحساب لكل موظف'), el('span', null, 'تقارير للمالك على الإيميل'), el('span', null, 'تقفيل تلقائي 1:30'))));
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
    wm(), el('div', { class: 'sep' }, 'CAFÉ'),
    el('p', { class: 'sub' }, 'أهلًا بيك. سجّل دخولك بحسابك عشان تبدأ الشيفت'),
    el('label', { class: 'fld' }, 'اسم المستخدم', u), pwField('lp', 'الباسورد'),
    btn, msgEl,
    el('div', { class: 'foot' }, el('div', { class: 'lock' }, '🔒 اتصال آمن · كل موظف بحسابه وصلاحياته'), el('div', null, 'نسيت الباسورد؟ المالك يقدر يغيّره من شاشة الموظفين')));
  $('#app').replaceChildren(el('div', { class: 'auth' }, heroSlides(), el('section', { class: 'panel' }, form)));
  setTimeout(() => u.focus(), 50);
}
function renderSetup() {
  const msgEl = el('div', { class: 'lmsg', role: 'alert' });
  const inp = (id, v, extra) => el('input', Object.assign({ id, value: v || '', required: true }, extra || {}));
  const btn = el('button', { class: 'btn big', type: 'submit' }, 'تجهيز النظام');
  const form = el('form', { class: 'form setup', onsubmit: async e => {
    e.preventDefault(); msgEl.textContent = '';
    const g = id => $('#' + id).value.trim();
    if ($('#op').value !== $('#op2').value) { msgEl.textContent = 'باسورد المالك مش متطابق'; return; }
    btn.disabled = true; btn.textContent = 'جارِ التجهيز...';
    try {
      await rpc('bootstrap', { o_user: g('ou').toLowerCase(), o_name: g('on'), o_pw: $('#op').value, m_user: g('mu').toLowerCase(), m_name: g('mn'), m_pw: $('#mp').value });
      toast('النظام اتجهز. سجّل دخولك بحساب المالك');
      renderLogin();
    } catch (er) { msgEl.textContent = errMsg(er); btn.disabled = false; btn.textContent = 'تجهيز النظام'; }
  } },
    wm(), el('p', { class: 'sub' }, 'أول تشغيل: اعمل حساب المالك وحساب المدير. الخطوة دي بتحصل مرة واحدة بس'),
    el('div', { class: 'grp' }, el('h3', null, 'حساب المالك (صلاحيات كاملة)'),
      el('label', { class: 'fld' }, 'الاسم', inp('on', 'عمر')),
      el('label', { class: 'fld' }, 'اسم المستخدم (إنجليزي صغير)', inp('ou', 'omar', { dir: 'ltr', autocapitalize: 'off', pattern: '[a-z0-9_.]{3,20}' })),
      pwField('op', 'الباسورد (6 على الأقل)', 'new-password'), pwField('op2', 'تأكيد الباسورد', 'new-password')),
    el('div', { class: 'grp' }, el('h3', null, 'حساب المدير'),
      el('label', { class: 'fld' }, 'الاسم', inp('mn', 'زياد')),
      el('label', { class: 'fld' }, 'اسم المستخدم', inp('mu', 'ziad', { dir: 'ltr', autocapitalize: 'off', pattern: '[a-z0-9_.]{3,20}' })),
      pwField('mp', 'باسورد زياد (6 على الأقل)', 'new-password')),
    btn, msgEl);
  $('#app').replaceChildren(el('div', { class: 'auth' }, heroSlides(), el('section', { class: 'panel' }, form)));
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
  ['pos', 'الكاشير', 'staff'], ['orders', 'الطلبات', 'staff'], ['shift', 'الشيفت', 'manager'], ['cash', 'الخزنة والمصروفات', 'manager'],
  ['inv', 'المخزون', 'manager'], ['menu', 'المنيو والريسبي', 'manager'], ['dash', 'لوحة المالك', 'owner'], ['reports', 'التقارير', 'owner'],
  ['staff', 'الموظفين', 'owner'], ['audit', 'سجل الرقابة', 'owner'], ['settings', 'الإعدادات', 'owner']];
const defaultView = () => S.me.role === 'owner' ? 'dash' : 'pos';
function topBar() {
  const sh = S.shift;
  return el('header', { class: 'top', id: 'top' }, wm(),
    el('nav', { class: 'nav', 'aria-label': 'الأقسام' }, VIEWS.filter(v => can(v[2])).map(([k, t]) =>
      el('button', { 'aria-current': S.view === k ? 'page' : null, onclick: () => { S.view = k; renderApp(); } }, t))),
    el('div', { class: 'who' },
      sh ? el('span', { class: 'pill on' }, 'شيفت ' + SHS[sh.type] + ' مفتوح') : el('span', { class: 'pill off' }, 'مفيش شيفت مفتوح'),
      S.dayClosed ? el('span', { class: 'pill w' }, 'اليوم متقفل') : null,
      el('span', null, el('b', null, S.me.name), ' · ', ROLE[S.me.role]),
      el('button', { class: 'btn ghost sm', onclick: () => logout() }, 'خروج')));
}
function rerenderTop() { const t = $('#top'); if (t) t.replaceWith(topBar()); }
const VIEWFN = {};
async function renderApp() {
  if (!S.me) return renderLogin();
  if (!VIEWS.find(v => v[0] === S.view && can(v[2]))) S.view = defaultView();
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
  if (S.settings.vat_incl !== false) { total = sub - disc; vat = Math.round(total * vr / (100 + vr) * 100) / 100; } else { vat = Math.round((sub - disc) * vr) / 100; total = sub - disc + vat; }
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
      !sh ? el('div', { class: 'notice bad', style: 'margin-bottom:12px' }, 'مفيش شيفت مفتوح. ', can('manager') ? el('button', { class: 'btn sm', onclick: () => openShiftDlg() }, 'افتح شيفت') : 'اطلب من المدير يفتح الشيفت') : null,
      el('div', { class: 'row', style: 'margin-bottom:10px' }, el('input', { class: 'i', style: 'flex:1', placeholder: 'ابحث عن صنف...', value: S.q, oninput: e => { S.q = e.target.value; drawList(); } })),
      el('div', { class: 'cats' }, el('button', { 'aria-pressed': String(!S.cat), onclick: () => { S.cat = ''; draw(); } }, 'الكل'),
        cats.map(c => el('button', { 'aria-pressed': String(S.cat === c), onclick: () => { S.cat = c; draw(); } }, c))),
      prodsEl);
    function drawList() {
      const l2 = act.filter(p => (!S.cat || p.cat === S.cat) && (!S.q || p.name.includes(S.q)));
      prodsEl.replaceChildren(...(l2.length ? l2.map(p => el('button', { class: 'prod', disabled: !sh, onclick: () => addToCart(p) }, el('span', { class: 'n' }, p.name), el('span', { class: 'p' }, fmt(p.price)))) : [el('div', { class: 'empty' }, 'مفيش أصناف')]));
    }
    drawList(); cart();
  };
  const addToCart = p => { const l = S.cart.find(x => x.pid === p.id && !x.note); if (l) l.qty++; else S.cart.push({ pid: p.id, name: p.name, price: +p.price, qty: 1, note: '' }); cart(); };
  const cart = () => {
    const t = cartTotals(); const sh = S.shift;
    const rcvN = +S.rcv || 0;
    right.replaceChildren(el('div', { class: 'card' },
      el('div', { class: 'head' }, el('h3', { style: 'margin:0' }, 'الطلب الحالي'), S.cart.length ? el('button', { class: 'btn o sm', onclick: () => { S.cart = []; S.disc = { t: 'amt', v: 0, appr: null }; S.rcv = ''; cart(); } }, 'مسح') : null),
      S.cart.length ? S.cart.map((l, i) => el('div', { class: 'line' },
        el('div', null, el('div', { class: 'b' }, l.name), el('div', { class: 'small muted' }, fmt(l.price), l.note ? ' · ' + l.note : ''),
          el('button', { class: 'small', style: 'border:0;background:none;color:var(--olive);cursor:pointer;padding:0', onclick: () => { const n = prompt('ملاحظة على الصنف (مثلاً: بدون سكر)', l.note); if (n != null) { l.note = n.slice(0, 120); cart(); } } }, l.note ? 'تعديل الملاحظة' : '+ ملاحظة')),
        el('div', { class: 'qty' }, el('button', { 'aria-label': 'نقص', onclick: () => { l.qty--; if (l.qty < 1) S.cart.splice(i, 1); cart(); } }, '−'), el('span', { class: 'b' }, l.qty), el('button', { 'aria-label': 'زود', onclick: () => { if (l.qty < 99) l.qty++; cart(); } }, '+')),
        el('div', { class: 'b' }, num(l.price * l.qty)))) : el('div', { class: 'empty' }, 'اختار أصناف من المنيو'),
      el('div', { style: 'margin-top:8px' },
        el('div', { class: 'tot' }, el('span', null, 'المجموع'), el('span', null, fmt(t.sub))),
        el('div', { class: 'tot' }, el('span', null, 'الخصم ', el('button', { class: 'btn o sm', disabled: !S.cart.length, onclick: discDlg }, S.disc.v ? 'تعديل' : 'إضافة خصم')), el('span', { class: t.disc ? 'red' : '' }, t.disc ? '−' + fmt(t.disc) : '—')),
        el('div', { class: 'tot muted small' }, el('span', null, 'ضريبة ق.م ' + (S.settings.vat || 0) + '%' + (S.settings.vat_incl !== false ? ' (شاملة)' : '')), el('span', null, fmt(t.vat))),
        el('div', { class: 'tot big' }, el('span', null, 'الإجمالي'), el('span', null, fmt(t.total)))),
      el('div', { class: 'pays', style: 'margin-top:10px' }, Object.entries(PAY).map(([k, v]) => el('button', { 'aria-pressed': String(S.pay === k), onclick: () => { S.pay = k; cart(); } }, v))),
      S.pay === 'cash' ? el('div', { style: 'margin-top:10px' },
        el('label', { class: 'f' }, 'المدفوع من العميل', el('input', { class: 'i', inputmode: 'decimal', value: S.rcv, placeholder: num(t.total), oninput: e => { S.rcv = e.target.value.replace(/[^\d.]/g, ''); const c = $('#chg'); if (c) c.textContent = (+S.rcv || 0) >= t.total ? 'الباقي للعميل: ' + fmt((+S.rcv || 0) - t.total) : ''; } })),
        el('div', { class: 'quick', style: 'margin-top:6px' }, [...new Set([t.total, Math.ceil(t.total / 50) * 50, Math.ceil(t.total / 100) * 100, Math.ceil(t.total / 200) * 200])].filter(v => v > 0).map(v => el('button', { onclick: () => { S.rcv = String(v); cart(); } }, num(v)))),
        el('div', { id: 'chg', class: 'b green', style: 'margin-top:6px' }, rcvN >= t.total && S.cart.length ? 'الباقي للعميل: ' + fmt(rcvN - t.total) : '')) : null,
      el('button', { class: 'btn g big', style: 'margin-top:12px', disabled: !S.cart.length || !sh, onclick: e => checkout(e.currentTarget) }, 'تأكيد الطلب وطباعة'),
      can('manager') ? null : el('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'الخصم والإلغاء محتاجين موافقة مدير')));
  };
  const discDlg = () => {
    const tSel = el('select', { class: 'i' }, el('option', { value: 'amt', selected: S.disc.t === 'amt' }, 'مبلغ (ج.م)'), el('option', { value: 'pct', selected: S.disc.t === 'pct' }, 'نسبة %'));
    const v = el('input', { class: 'i', inputmode: 'decimal', value: S.disc.v || '' });
    const ov = modal([el('h3', null, 'خصم على الطلب'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'النوع', tSel), el('label', { class: 'f' }, 'القيمة', v)),
      el('p', { class: 'small muted' }, can('manager') ? 'هيتسجل الخصم باسمك.' : 'هيطلب موافقة المدير وقت تأكيد الطلب.'),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: async () => {
        const val = Math.max(0, +v.value || 0); let appr = null;
        if (val > 0 && !can('manager')) { appr = await approveDlg('الخصم محتاج موافقة مدير. هيتسجل في سجل الرقابة ويتبعت للمالك.'); if (!appr) return; }
        S.disc = { t: tSel.value, v: val, appr }; ov.remove(); cart();
      } }, 'تطبيق'), S.disc.v ? el('button', { class: 'btn o', onclick: () => { S.disc = { t: 'amt', v: 0, appr: null }; ov.remove(); cart(); } }, 'إلغاء الخصم') : null,
        el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
  };
  const checkout = btn => act(btn, async () => {
    const t = cartTotals();
    if (S.pay === 'cash' && S.rcv && +S.rcv < t.total) throw new Error('المبلغ المدفوع أقل من الإجمالي');
    const o = await rpc('create_order', { p: { items: S.cart.map(l => ({ pid: l.pid, qty: l.qty, note: l.note })), method: S.pay,
      received: S.pay === 'cash' ? (+S.rcv || t.total) : null, disc_type: S.disc.t, disc_value: S.disc.v || 0,
      approver_user: S.disc.appr && S.disc.appr.user, approver_pw: S.disc.appr && S.disc.appr.pw } });
    S.cart = []; S.disc = { t: 'amt', v: 0, appr: null }; S.rcv = ''; S.pay = 'cash'; cart();
    printOrder(o);
    const ov = modal([el('h3', null, 'تم الطلب ' + o.no), el('div', { class: 'kpis' }, kpi('الإجمالي', fmt(o.total), true), o.method === 'cash' ? kpi('الباقي للعميل', fmt(o.change_amt)) : kpi('طريقة الدفع', PAY[o.method])),
      el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: () => ov.remove() }, 'طلب جديد'), el('button', { class: 'btn o', onclick: () => printOrder(o, true) }, 'إعادة الطباعة'))]);
    setTimeout(() => { if (ov.isConnected) ov.remove(); }, 8000);
  });
  draw();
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
  kv('رقم الفاتورة', o.no); kv('التاريخ', dt(o.created_at)); kv('الكاشير', o.cashier || ''); kv('الشيفت', SHS[o.shift_type] || '');
  const dash = () => { y += 4; x.setLineDash([6, 5]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.lineWidth = 2; x.stroke(); x.setLineDash([]); y += 14; };
  dash();
  t('الصنف', '700 22px Cairo', 'right', R, y + 22); t('الكمية', '700 22px Cairo', 'center', W / 2 - 40, y + 22); x.direction = 'ltr'; t('القيمة', '700 22px Cairo', 'left', L, y + 22); x.direction = 'rtl'; y += 34;
  for (const it of o.items) {
    x.font = '400 23px Cairo'; let name = it.name; const maxW = W / 2 - 30; while (x.measureText(name).width > maxW && name.length > 4) name = name.slice(0, -1); if (name !== it.name) name += '…';
    t(name, '400 23px Cairo', 'right', R, y + 24); t('×' + it.qty, '400 23px Cairo', 'center', W / 2 - 40, y + 24); x.direction = 'ltr'; t(num(it.price * it.qty), '400 23px Cairo', 'left', L, y + 24); x.direction = 'rtl'; y += 32;
    if (it.note) { t('↳ ' + it.note, '400 18px Cairo', 'right', R - 10, y + 18); y += 26; }
  }
  dash();
  kv('المجموع', num(o.sub)); if (+o.disc) kv('الخصم', '-' + num(o.disc)); kv('ضريبة ق.م ' + (c.vat || 0) + '%' + (c.vat_incl !== false ? ' (شاملة)' : ''), num(o.vat));
  y += 4; x.fillRect(L, y, W - 48, 3); y += 10; t('الإجمالي', '700 32px Cairo', 'right', R, y + 34); x.direction = 'ltr'; t(num(o.total) + ' EGP', '700 32px Cairo', 'left', L, y + 34); x.direction = 'rtl'; y += 50;
  kv('طريقة الدفع', PAY[o.method]); if (o.method === 'cash') { kv('المدفوع', num(o.received)); kv('الباقي', num(o.change_amt)); }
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
async function printOrder(o, reprint) {
  try {
    const n = Math.max(1, +S.settings.copies || 2); const cvs = [await drawReceipt(o, 'نسخة العميل')]; if (n > 1) cvs.push(await drawReceipt(o, 'نسخة المحل'));
    await printCanvases(cvs);
    if (reprint) rpc('log_event', { p_action: 'reprint', p_details: { no: o.no } }).catch(() => {});
  } catch (e) { toast('الطباعة ما اشتغلتش: ' + errMsg(e), true); }
}

/* ============================ orders ============================ */
VIEWFN.orders = async () => {
  const box = el('div', { class: 'grid' });
  let day = S.biz;
  const load = async () => {
    let qq = sb.from('orders').select('id,no,created_at,total,method,status,disc,created_by,void_reason').eq('biz', day).order('created_at', { ascending: false });
    if (!can('manager')) qq = qq.eq('created_by', S.me.id);
    const [rows, staff] = await Promise.all([q(qq), q(sb.from('staff').select('id,name'))]);
    const nm = Object.fromEntries(staff.map(s => [s.id, s.name]));
    const paid = rows.filter(r => r.status === 'paid');
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, can('manager') ? 'طلبات اليوم' : 'طلباتي'),
        el('div', { class: 'row' }, can('manager') ? el('input', { class: 'i', type: 'date', value: day, onchange: e => { day = e.target.value; load(); } }) : null, el('button', { class: 'btn o sm', onclick: load }, 'تحديث'))),
      el('div', { class: 'kpis' }, kpi('عدد الطلبات', paid.length), kpi('إجمالي المبيعات', fmt(paid.reduce((s, r) => s + +r.total, 0)), true),
        kpi('ملغاة', rows.length - paid.length)),
      el('div', { class: 'card' }, table(['الرقم', 'الوقت', 'الكاشير', 'الدفع', 'الإجمالي', 'الحالة', ''], rows.map(r => el('tr', null,
        el('td', { class: 'b' }, el('span', { class: 'ltr' }, r.no)), el('td', null, tm(r.created_at)), el('td', null, nm[r.created_by] || '—'), el('td', null, PAY[r.method]),
        el('td', { class: 'b' }, fmt(r.total), +r.disc ? el('div', { class: 'small red' }, 'خصم ' + fmt(r.disc)) : null),
        el('td', null, r.status === 'paid' ? el('span', { class: 'pill on' }, 'مدفوعة') : el('span', { class: 'pill off', title: r.void_reason || '' }, 'ملغاة')),
        el('td', null, el('div', { class: 'row' },
          el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, async () => printOrder(await rpc('order_detail', { p_id: r.id }), true)) }, 'طباعة'),
          r.status === 'paid' ? el('button', { class: 'btn r sm', onclick: () => voidDlg(r, load) }, 'إلغاء') : null)))))));
  };
  await load(); return box;
};
function voidDlg(o, after) {
  const reason = el('input', { class: 'i', placeholder: 'مثلاً: العميل غيّر الطلب' }); const rs = el('input', { type: 'checkbox', checked: true });
  const ov = modal([el('h3', null, 'إلغاء الفاتورة ' + o.no), el('p', { class: 'notice warn' }, 'القيمة: ' + fmt(o.total) + '. الإلغاء هيتسجل ويتبعت للمالك.'),
    el('label', { class: 'f' }, 'سبب الإلغاء', reason), el('label', { class: 'c', style: 'margin-top:10px' }, rs, 'رجّع الخامات للمخزون (الطلب ما اتعملش)'),
    el('div', { class: 'acts' }, el('button', { class: 'btn r', onclick: async e => {
      if (!reason.value.trim()) return toast('اكتب سبب الإلغاء', true);
      let ap = {}; if (!can('manager')) { const a = await approveDlg('إلغاء الفاتورة محتاج موافقة مدير.'); if (!a) return; ap = { p_user: a.user, p_pw: a.pw }; }
      await act(e.currentTarget, async () => { await rpc('void_order', Object.assign({ p_id: o.id, p_reason: reason.value.trim(), p_restock: rs.checked }, ap)); ov.remove(); toast('اتلغت الفاتورة'); after && after(); });
    } }, 'تأكيد الإلغاء'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ shift & day ============================ */
function openShiftDlg() {
  const h = new Date().getHours(); const tp = el('select', { class: 'i' }, el('option', { value: 'm', selected: h >= 6 && h < 15 }, SH.m), el('option', { value: 'e', selected: !(h >= 6 && h < 15) }, SH.e));
  const cash = el('input', { class: 'i', inputmode: 'decimal', value: '0' });
  const ov = modal([el('h3', null, 'فتح شيفت'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'الشيفت', tp), el('label', { class: 'f' }, 'رصيد الدرج عند الفتح', cash)),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('open_shift', { p_type: tp.value, p_cash: +cash.value || 0 }); ov.remove(); await refreshMe(); toast('اتفتح الشيفت'); renderApp();
    }) }, 'فتح الشيفت'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}
VIEWFN.shift = async () => {
  await refreshMe();
  const live = await rpc('shift_live');
  const box = el('div', { class: 'grid' });
  if (!live) {
    box.append(el('div', { class: 'card' }, el('h2', null, 'مفيش شيفت مفتوح'),
      el('p', { class: 'muted' }, 'يوم العمل: ' + S.biz + (S.dayClosed ? ' (متقفل)' : '') + '. الشيفت الصباحي 8ص–4م والمسائي 4م–1ص، والتقفيل التلقائي لليوم 1:30 بالليل.'),
      el('div', { class: 'row' }, S.dayClosed ? null : el('button', { class: 'btn', onclick: openShiftDlg }, 'فتح شيفت'),
        S.dayClosed ? null : el('button', { class: 'btn o', onclick: closeDayDlg }, 'تقفيل حساب اليوم'))));
    return box;
  }
  const r = live.report, sh = live.shift;
  box.append(
    el('div', { class: 'head' }, el('h2', null, 'الشيفت ' + SH[sh.type] + ' · ' + sh.biz),
      el('div', { class: 'row' }, el('button', { class: 'btn o sm', onclick: renderApp }, 'تحديث'), el('button', { class: 'btn', onclick: () => closeShiftDlg(live) }, 'تقفيل الشيفت'), el('button', { class: 'btn o', onclick: closeDayDlg }, 'تقفيل حساب اليوم'))),
    el('div', { class: 'kpis' }, kpi('المبيعات', fmt(r.gross), true), kpi('عدد الطلبات', r.n), kpi('المتوقع في الدرج', fmt(live.expected)), kpi('مبيعات كاش', fmt(r.pay.cash.amt)),
      kpi('إلكتروني', fmt(r.pay.instapay.amt + r.pay.visa.amt + r.pay.wallet.amt)), kpi('مصروفات وسحب من الدرج', fmt(r.exp_cash + r.wd))),
    el('div', { class: 'g2' },
      el('div', { class: 'card' }, el('h3', null, 'الموجودين في الشيفت'), el('p', { class: 'small muted' }, 'فتحه ' + live.opened_by + ' الساعة ' + tm(sh.opened_at) + ' · رصيد الفتح ' + fmt(sh.open_cash)),
        table(['الاسم', 'الدور', 'من الساعة'], live.people.map(p => el('tr', null, el('td', { class: 'b' }, p.name), el('td', null, ROLE[p.role]), el('td', null, tm(p.in)))))),
      el('div', { class: 'card' }, el('h3', null, 'أداء الموظفين'),
        table(['الموظف', 'طلبات', 'مبيعات', 'خصومات', 'إلغاء'], r.staff.map(s => el('tr', null, el('td', { class: 'b' }, s.name), el('td', null, s.n), el('td', null, fmt(s.sales)), el('td', null, fmt(s.disc)), el('td', null, s.voids)))))));
  return box;
};
async function closeShiftDlg(live) {
  const inv = await rpc('inventory') || [];
  const counted = el('input', { class: 'i', inputmode: 'decimal', placeholder: num(live.expected) });
  const note = el('textarea', { class: 'i', rows: 2 });
  const counts = {};
  const diff = el('div', { class: 'b' });
  counted.oninput = () => { const v = +counted.value; diff.textContent = counted.value === '' ? '' : (v - live.expected < 0 ? 'عجز ' + fmt(live.expected - v) : v - live.expected > 0 ? 'زيادة ' + fmt(v - live.expected) : 'الدرج مظبوط ✓'); diff.className = 'b ' + (v - live.expected < 0 ? 'red' : 'green'); };
  const ov = modal([el('h3', null, 'تقفيل الشيفت ' + SHS[live.shift.type]),
    el('div', { class: 'kpis' }, kpi('المتوقع في الدرج', fmt(live.expected), true), kpi('المبيعات', fmt(live.report.gross))),
    el('div', { class: 'row', style: 'margin-top:12px' }, el('label', { class: 'f', style: 'flex:1' }, 'الكاش المعدود فعلًا في الدرج', counted)), diff,
    inv.length ? el('details', { style: 'margin-top:12px' }, el('summary', { class: 'b', style: 'cursor:pointer' }, 'جرد الخامات (اختياري): اكتب الكمية الفعلية للي عديته بس'),
      table(['الخامة', 'رصيد السيستم', 'الفعلي'], inv.map(i => el('tr', null, el('td', null, i.name), el('td', null, num(i.stock) + ' ' + UNITS[i.unit]),
        el('td', null, el('input', { class: 'i', style: 'width:110px', inputmode: 'decimal', oninput: e => { if (e.target.value === '') delete counts[i.id]; else counts[i.id] = +e.target.value; } })))))) : null,
    el('label', { class: 'f', style: 'margin-top:10px' }, 'ملاحظات', note),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => {
      if (counted.value === '') return toast('اكتب الكاش المعدود', true);
      act(e.currentTarget, async () => { await rpc('close_shift', { p_shift: live.shift.id, p_counted: +counted.value, p_counts: counts, p_note: note.value }); ov.remove(); await refreshMe(); toast('اتقفل الشيفت واتبعت التقرير للمالك'); renderApp(); });
    } }, 'تقفيل وإرسال التقرير'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))], true);
}
function closeDayDlg() {
  const ov = modal([el('h3', null, 'تقفيل حساب اليوم ' + S.biz), el('p', { class: 'notice warn' }, 'أي شيفت مفتوح هيتقفل تلقائيًا من غير عدّ للدرج، وتقرير اليوم هيتبعت للمالك. بعد التقفيل مش هينفع تفتح شيفت لنفس اليوم.'),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => { await rpc('close_day'); ov.remove(); await refreshMe(); toast('اتقفل حساب اليوم واتبعت التقرير'); renderApp(); }) }, 'تقفيل اليوم'),
      el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ cash ============================ */
VIEWFN.cash = async () => {
  const box = el('div', { class: 'grid' }); let day = S.biz;
  const load = async () => {
    const [rows, staff] = await Promise.all([q(sb.from('cash_moves').select('*').eq('biz', day).order('created_at', { ascending: false })), q(sb.from('staff').select('id,name'))]);
    const nm = Object.fromEntries(staff.map(s => [s.id, s.name]));
    const sum = k => rows.filter(r => r.kind === k).reduce((s, r) => s + +r.amount, 0);
    const live = S.shift ? await rpc('shift_live') : null;
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, 'الخزنة والمصروفات'), el('div', { class: 'row' }, el('input', { class: 'i', type: 'date', value: day, onchange: e => { day = e.target.value; load(); } }),
        el('button', { class: 'btn', onclick: () => cashDlg('exp', load) }, 'تسجيل مصروف'), el('button', { class: 'btn r', onclick: () => cashDlg('wd', load) }, 'سحب نقدي / طوارئ'), el('button', { class: 'btn o', onclick: () => cashDlg('in', load) }, 'إيداع فلوس حي'))),
      el('div', { class: 'kpis' }, live ? kpi('الكاش المتوقع في الدرج الآن', fmt(live.expected), true) : kpi('الدرج', 'مفيش شيفت مفتوح', true),
        kpi('المصروفات', fmt(sum('exp'))), kpi('المسحوبات', fmt(sum('wd'))), kpi('الإيداعات', fmt(sum('in')))),
      el('div', { class: 'card' }, table(['الوقت', 'النوع', 'البند', 'البيان', 'المبلغ', 'من الدرج', 'بواسطة'], rows.map(r => el('tr', null, el('td', null, tm(r.created_at)),
        el('td', null, el('span', { class: 'pill ' + (r.kind === 'wd' ? 'off' : r.kind === 'in' ? 'on' : 'n') }, r.kind === 'exp' ? 'مصروف' : r.kind === 'wd' ? 'سحب' : 'إيداع')),
        el('td', null, r.category), el('td', null, r.note), el('td', { class: 'b' }, fmt(r.amount)), el('td', null, r.from_drawer ? 'نعم' : 'لا'), el('td', null, nm[r.created_by] || '—'))))));
  };
  await load(); return box;
};
function cashDlg(kind, after) {
  const cat = el('select', { class: 'i' }, EXPCATS.map(c => el('option', null, c))); const amt = el('input', { class: 'i', inputmode: 'decimal' }); const note = el('input', { class: 'i' });
  const fd = el('input', { type: 'checkbox', checked: true });
  const ttl = { exp: 'تسجيل مصروف', wd: 'سحب نقدي / مسحوبات طوارئ', in: 'إيداع فلوس حي في الدرج' }[kind];
  const ov = modal([el('h3', null, ttl), kind === 'wd' ? el('p', { class: 'notice warn' }, 'السحب هيتخصم من الدرج ويتبعت للمالك فورًا.') : null,
    el('div', { class: 'grid' }, kind === 'exp' ? el('label', { class: 'f' }, 'البند', cat) : null, el('label', { class: 'f' }, 'المبلغ', amt), el('label', { class: 'f' }, 'البيان (إيه ولمين)', note),
      kind === 'exp' ? el('label', { class: 'c' }, fd, 'اتدفع من درج الكاشير') : null,
      kind === 'exp' ? el('p', { class: 'small muted', style: 'margin:0' }, 'مشتريات الخامات الأفضل تتسجل من "المخزون ← استلام" عشان تدخل المخزون وتتحسب في تكلفة الأصناف.') : null),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('cash_add', { p_kind: kind, p_category: cat.value, p_amount: +amt.value, p_from_drawer: fd.checked, p_note: note.value }); ov.remove(); toast('اتسجل'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))]);
}

/* ============================ inventory ============================ */
VIEWFN.inv = async () => {
  const box = el('div', { class: 'grid' });
  const load = async () => {
    const inv = await rpc('inventory') || []; const today = S.biz;
    const st = i => i.stock <= 0 ? ['off', 'نفد'] : i.stock <= i.min_qty ? ['w', 'قرب يخلص'] : (i.max_qty > 0 && i.stock > i.max_qty) ? ['n', 'فائض'] : ['on', 'تمام'];
    const value = inv.reduce((s, i) => s + Math.max(0, i.stock) * i.unit_cost, 0);
    box.replaceChildren(
      el('div', { class: 'head' }, el('h2', null, 'المخزون'), el('div', { class: 'row' }, el('button', { class: 'btn', onclick: () => ingDlg(null, load) }, 'خامة جديدة'),
        el('button', { class: 'btn o', onclick: () => download('katf-inventory-' + today + '.csv', csv([['الخامة', 'الوحدة', 'الرصيد', 'الحد الأدنى', 'الحد الأقصى', 'تكلفة الوحدة', 'القيمة', 'أقرب انتهاء'], ...inv.map(i => [i.name, UNITS[i.unit], i.stock, i.min_qty, i.max_qty, i.unit_cost, Math.max(0, i.stock) * i.unit_cost, i.next_exp || ''])])) }, 'تصدير CSV'))),
      el('div', { class: 'kpis' }, kpi('قيمة المخزون بالتكلفة', fmt(value), true), kpi('خامات قربت تخلص', inv.filter(i => i.stock <= i.min_qty).length),
        kpi('تنتهي خلال 7 أيام', inv.filter(i => i.next_exp && i.next_exp <= addDays(today, 7)).length), kpi('عدد الخامات', inv.length)),
      inv.length ? null : el('p', { class: 'notice' }, 'ابدأ بإضافة الخامات (بن، لبن، سكر، أكواب...) وبعدين "استلام" كمية لكل خامة. بعدها اربط كل صنف بالريسبي من شاشة المنيو عشان الخصم من المخزون يبقى أوتوماتيك.'),
      el('div', { class: 'card' }, table(['الخامة', 'الرصيد', 'أدنى / أقصى', 'تكلفة الوحدة', 'استهلاك 7 أيام', 'أقرب انتهاء', 'الحالة', ''], inv.map(i => {
        const [c, t] = st(i); const exSoon = i.next_exp && i.next_exp <= addDays(today, 7);
        return el('tr', null, el('td', { class: 'b' }, i.name), el('td', null, num(i.stock) + ' ' + UNITS[i.unit]), el('td', { class: 'small' }, 'أدنى ' + num(i.min_qty) + ' · أقصى ' + num(i.max_qty)),
          el('td', null, num(i.unit_cost, 4)), el('td', null, num(i.used7)), el('td', { class: exSoon ? 'red b' : '' }, i.next_exp || '—'), el('td', null, el('span', { class: 'pill ' + c }, t)),
          el('td', null, el('div', { class: 'row' }, el('button', { class: 'btn sm', onclick: () => batchDlg(i, load) }, 'استلام'), el('button', { class: 'btn o sm', onclick: () => adjDlg(i, load) }, 'هالك / جرد'),
            el('button', { class: 'btn o sm', onclick: () => batchesDlg(i) }, 'الدفعات'), el('button', { class: 'btn o sm', onclick: () => ingDlg(i, load) }, 'تعديل'))));
      }))));
  };
  await load(); return box;
};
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
  const qy = el('input', { class: 'i', inputmode: 'decimal' }), cost = el('input', { class: 'i', inputmode: 'decimal' }), pr = el('input', { class: 'i', type: 'date' }), ex = el('input', { class: 'i', type: 'date' }), sup = el('input', { class: 'i' });
  const pay = el('select', { class: 'i' }, el('option', { value: 'cash' }, 'كاش من الدرج'), el('option', { value: 'bank' }, 'تحويل / من خارج الدرج'), el('option', { value: 'none' }, 'آجل / متسجل قبل كده'));
  const ov = modal([el('h3', null, 'استلام ' + i.name), el('div', { class: 'grid' },
    el('div', { class: 'row' }, el('label', { class: 'f' }, 'الكمية (' + UNITS[i.unit] + ')', qy), el('label', { class: 'f' }, 'إجمالي التكلفة (ج.م)', cost)),
    el('div', { class: 'row' }, el('label', { class: 'f' }, 'تاريخ الإنتاج', pr), el('label', { class: 'f' }, 'تاريخ الانتهاء', ex)),
    el('label', { class: 'f' }, 'المورد', sup), el('label', { class: 'f' }, 'الدفع', pay)),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('batch_receive', { p_ing: i.id, p_qty: +qy.value, p_cost: +cost.value || 0, p_prod: pr.value || null, p_exp: ex.value || null, p_supplier: sup.value, p_pay: pay.value }); ov.remove(); toast('اتسجل الاستلام'); after();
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
  p = p || { active: true }; const recipe = ((cost && cost.recipe) || []).map(r => ({ ing: r.ing, qty: r.qty }));
  const n = el('input', { class: 'i', value: p.name || '' }), c = el('input', { class: 'i', value: p.cat || '', list: 'katfcats' }), pr = el('input', { class: 'i', inputmode: 'decimal', value: p.price ?? '' });
  const ac = el('input', { type: 'checkbox', checked: p.active !== false });
  const cats = el('datalist', { id: 'katfcats' }, [...new Set(S.products.map(x => x.cat))].map(x => el('option', { value: x })));
  const rbox = el('div'); const im = Object.fromEntries(inv.map(i => [i.id, i]));
  const drawR = () => {
    const total = recipe.reduce((s, r) => s + (im[r.ing] ? im[r.ing].unit_cost * r.qty : 0), 0);
    rbox.replaceChildren(table(['الخامة', 'الكمية', 'التكلفة', ''], recipe.map((r, k) => el('tr', null,
      el('td', null, el('select', { class: 'i', onchange: e => { r.ing = e.target.value; drawR(); } }, el('option', { value: '' }, 'اختار...'), inv.map(i => el('option', { value: i.id, selected: r.ing === i.id }, i.name + ' (' + UNITS[i.unit] + ')')))),
      el('td', null, el('input', { class: 'i', style: 'width:100px', inputmode: 'decimal', value: r.qty, onchange: e => { r.qty = +e.target.value || 0; drawR(); } })),
      el('td', null, im[r.ing] ? fmt(im[r.ing].unit_cost * r.qty) : '—'), el('td', null, el('button', { class: 'btn o sm', onclick: () => { recipe.splice(k, 1); drawR(); } }, 'حذف')))),
      el('tr', { class: 'tot' }, el('td', null, 'تكلفة الصنف'), el('td'), el('td', null, fmt(total)), el('td'))),
      el('button', { class: 'btn o sm', style: 'margin-top:8px', disabled: !inv.length, onclick: () => { recipe.push({ ing: '', qty: 0 }); drawR(); } }, '+ خامة'),
      inv.length ? null : el('p', { class: 'small muted' }, 'ضيف الخامات الأول من شاشة المخزون.'));
  };
  drawR();
  const ov = modal([el('h3', null, p.id ? 'تعديل ' + p.name : 'صنف جديد'), cats,
    el('div', { class: 'row' }, el('label', { class: 'f', style: 'flex:2' }, 'الاسم', n), el('label', { class: 'f', style: 'flex:1' }, 'القسم', c), el('label', { class: 'f', style: 'flex:1' }, 'السعر (شامل الضريبة)', pr)),
    el('label', { class: 'c', style: 'margin:10px 0' }, ac, 'متاح للبيع'),
    el('h3', { style: 'margin-top:12px' }, 'الريسبي (بيتخصم من المخزون مع كل بيع)'), rbox,
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
      await rpc('product_save', { p: { id: p.id || null, name: n.value, cat: c.value, price: +pr.value, active: ac.checked, recipe: recipe.filter(r => r.ing && r.qty > 0) } }); ov.remove(); toast('اتحفظ'); after();
    }) }, 'حفظ'), el('button', { class: 'btn o', onclick: () => ov.remove() }, 'رجوع'))], true);
}

/* ============================ owner dashboard ============================ */
VIEWFN.dash = async () => {
  const d = await rpc('dashboard'); const r = d.report; await refreshMe(); rerenderTop();
  const box = el('div', { class: 'grid' });
  box.append(el('div', { class: 'head' }, el('h2', null, 'لوحة المالك · ' + DAYS[new Date(d.biz + 'T12:00').getDay()] + ' ' + d.biz), el('button', { class: 'btn o sm', onclick: renderApp }, 'تحديث')),
    S.mailReady ? null : el('p', { class: 'notice warn' }, 'إيميل التقارير لسه مش متفعّل. روح "الإعدادات" وحط مفتاح Resend عشان توصلك كل التقارير على ' + (S.settings.owner_email || '') + '.'),
    el('div', { class: 'kpis' }, kpi('مبيعات اليوم', fmt(r.gross), true), kpi('عدد الطلبات', r.n), kpi('متوسط الفاتورة', fmt(r.avg)), kpi('مجمل الربح', fmt(r.gp)),
      kpi('صافي الربح التقديري', fmt(r.np), true), kpi('خصومات', fmt(r.disc)), kpi('ملغاة', r.void_n + ' · ' + fmt(r.void_amt)), kpi('مسحوبات', fmt(r.wd))),
    el('div', { class: 'g2' },
      el('div', { class: 'card' }, el('h3', null, 'الشيفت الحالي'), d.live ? el('div', null,
        el('p', null, SH[d.live.shift.type], ' · فتحه ', el('b', null, d.live.opened_by), ' ', tm(d.live.shift.opened_at)),
        el('div', { class: 'kpis' }, kpi('مبيعات الشيفت', fmt(d.live.report.gross)), kpi('المتوقع في الدرج', fmt(d.live.expected))),
        el('p', { class: 'small muted' }, 'الموجودين: ' + d.live.people.map(p => p.name).join('، '))) : el('p', { class: 'muted' }, 'مفيش شيفت مفتوح دلوقتي')),
      el('div', { class: 'card' }, el('h3', null, 'طرق الدفع'), table(['الطريقة', 'عدد', 'المبلغ'], Object.entries(PAY).map(([k, v]) => el('tr', null, el('td', null, v), el('td', null, r.pay[k].n), el('td', { class: 'b' }, fmt(r.pay[k].amt)))))),
      el('div', { class: 'card' }, el('h3', null, 'تنبيهات المخزون'), table(['الخامة', 'الرصيد', 'أقرب انتهاء'], d.alerts.map(a => el('tr', null, el('td', { class: 'b' }, a.name), el('td', { class: a.stock <= a.min ? 'red b' : '' }, num(a.stock) + ' ' + UNITS[a.unit]), el('td', null, a.exp || '—'))))),
      el('div', { class: 'card' }, el('h3', null, 'أحداث تحتاج انتباهك'), table(['الوقت', 'الحدث', 'مين', 'التفاصيل'], d.recent.map(a => el('tr', null, el('td', { class: 'small' }, dt(a.at)), el('td', { class: 'b' }, ACT[a.action] || a.action), el('td', null, a.who), el('td', { class: 'small' }, auditText(a.action, a.details)))))),
      el('div', { class: 'card' }, el('h3', null, 'الأكثر مبيعًا اليوم'), table(['الصنف', 'الكمية', 'المبيعات'], r.items.slice(0, 8).map(i => el('tr', null, el('td', null, i.name), el('td', null, i.q), el('td', { class: 'b' }, fmt(i.amt)))))),
      el('div', { class: 'card' }, el('h3', null, 'آخر الإيميلات'), table(['الوقت', 'الموضوع', 'الحالة'], d.mail.map(m => el('tr', null, el('td', { class: 'small' }, dt(m.at)), el('td', { class: 'small' }, m.subject), el('td', { class: 'small ' + (m.status === 'queued' ? 'green' : 'red') }, m.status === 'queued' ? 'اتبعت' : m.status)))))));
  return box;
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
    default: { const s = JSON.stringify(d); return s === '{}' ? '' : s.slice(0, 120); }
  }
}

/* ============================ reports ============================ */
VIEWFN.reports = async () => {
  const box = el('div', { class: 'grid' });
  const f = el('input', { class: 'i', type: 'date', value: addDays(S.biz, -6) }), t = el('input', { class: 'i', type: 'date', value: S.biz });
  const out = el('div', { class: 'grid' });
  const preset = (a, b) => { f.value = a; t.value = b; run(); };
  const run = async () => {
    out.replaceChildren(el('div', { class: 'empty' }, 'جارِ الحساب...'));
    try { const r = await rpc('report', { p_from: f.value, p_to: t.value }); out.replaceChildren(reportView(r)); } catch (e) { out.replaceChildren(el('p', { class: 'notice bad' }, errMsg(e))); }
  };
  const m0 = S.biz.slice(0, 8) + '01';
  box.append(el('div', { class: 'head' }, el('h2', null, 'التقارير المالية')),
    el('div', { class: 'card' }, el('div', { class: 'row' }, el('label', { class: 'f' }, 'من', f), el('label', { class: 'f' }, 'إلى', t), el('button', { class: 'btn', onclick: run }, 'عرض'),
      el('button', { class: 'btn o sm', onclick: () => preset(S.biz, S.biz) }, 'النهارده'), el('button', { class: 'btn o sm', onclick: () => preset(addDays(S.biz, -6), S.biz) }, 'آخر 7 أيام'),
      el('button', { class: 'btn o sm', onclick: () => preset(m0, S.biz) }, 'الشهر ده'),
      el('button', { class: 'btn o sm', onclick: e => act(e.currentTarget, async () => { await rpc('report_email', { p_from: f.value, p_to: t.value }); toast('اتبعت على الإيميل'); }) }, 'ابعته على الإيميل'),
      el('button', { class: 'btn g sm', onclick: e => act(e.currentTarget, () => exportOrders(f.value, t.value)) }, 'تصدير الفواتير CSV'),
      el('button', { class: 'btn g sm', onclick: e => act(e.currentTarget, backupAll) }, 'نسخة احتياطية كاملة'))), out);
  run(); return box;
};
function reportView(r) {
  const row = (k, v, b) => el('tr', { class: b ? 'tot' : '' }, el('td', null, k), el('td', { class: 'num' }, fmt(v)));
  const lines = [['إجمالي المبيعات', r.gross], ['(−) ضريبة القيمة المضافة ' + r.vat_rate + '%', r.vat], ['= صافي المبيعات', r.net, 1], ['(−) تكلفة البضاعة المباعة', r.cost], ['= مجمل الربح', r.gp, 1],
    ...Object.entries(r.exp).map(([k, v]) => ['(−) ' + k, v]), ['(−) هالك وعجز جرد', r.shrink], ['= ربح التشغيل', r.op, 1], ['(−) ضريبة الدخل التقديرية ' + r.inc_tax_rate + '%', r.inc_tax], ['= صافي الربح بعد الضرائب', r.np, 1]];
  const pct = (a, b) => b ? num(a / b * 100, 1) + '%' : '—';
  const csvRows = [['البند', 'القيمة'], ...lines.map(l => [l[0], l[1]]), [], ['طريقة الدفع', 'عدد', 'مبلغ'], ...Object.entries(PAY).map(([k, v]) => [v, r.pay[k].n, r.pay[k].amt]), [],
    ['الصنف', 'الكمية', 'المبيعات', 'التكلفة'], ...r.items.map(i => [i.name, i.q, i.amt, i.cost]), [], ['الموظف', 'طلبات', 'مبيعات', 'خصومات', 'إلغاء', 'سحب', 'مصروف'], ...r.staff.map(s => [s.name, s.n, s.sales, s.disc, s.voids, s.wd, s.exp])];
  return el('div', { class: 'grid' },
    el('div', { class: 'kpis' }, kpi('المبيعات', fmt(r.gross), true), kpi('الطلبات', r.n), kpi('متوسط الفاتورة', fmt(r.avg)), kpi('هامش مجمل الربح', pct(r.gp, r.net)),
      kpi('صافي الربح', fmt(r.np), true), kpi('هامش صافي الربح', pct(r.np, r.net)), kpi('نسبة التكلفة (Food cost)', pct(r.cost, r.net)), kpi('مشتريات خامات', fmt(r.purchases))),
    el('div', { class: 'g2' },
      el('div', { class: 'card' }, el('div', { class: 'head' }, el('h3', { style: 'margin:0' }, 'قائمة الدخل'), el('button', { class: 'btn o sm', onclick: () => download('katf-report-' + r.from + '_' + r.to + '.csv', csv(csvRows)) }, 'تصدير CSV')),
        el('table', { class: 't' }, el('tbody', null, lines.map(l => row(l[0], l[1], l[2]))))),
      el('div', { class: 'card' }, el('h3', null, 'الخزنة وطرق الدفع'), table(['البند', 'القيمة'], [
        ...Object.entries(PAY).map(([k, v]) => el('tr', null, el('td', null, v + ' (' + r.pay[k].n + ')'), el('td', { class: 'b' }, fmt(r.pay[k].amt)))),
        el('tr', null, el('td', null, 'مصروفات ومشتريات من الدرج'), el('td', null, fmt(r.exp_cash))), el('tr', null, el('td', null, 'مسحوبات طوارئ'), el('td', null, fmt(r.wd))),
        el('tr', null, el('td', null, 'إيداعات فلوس حي'), el('td', null, fmt(r.cin))), el('tr', null, el('td', null, 'خصومات'), el('td', null, fmt(r.disc))),
        el('tr', null, el('td', null, 'فواتير ملغاة'), el('td', null, r.void_n + ' · ' + fmt(r.void_amt)))])),
      el('div', { class: 'card' }, el('h3', null, 'المبيعات يوم بيوم'), table(['اليوم', 'طلبات', 'مبيعات'], r.by_day.map(d => el('tr', null, el('td', null, DAYS[new Date(d.biz + 'T12:00').getDay()] + ' ' + d.biz), el('td', null, d.n), el('td', { class: 'b' }, fmt(d.amt)))))),
      el('div', { class: 'card' }, el('h3', null, 'الأصناف'), table(['الصنف', 'الكمية', 'المبيعات', 'التكلفة', 'الهامش'], r.items.map(i => el('tr', null, el('td', null, i.name), el('td', null, i.q), el('td', { class: 'b' }, fmt(i.amt)), el('td', null, fmt(i.cost)), el('td', null, i.cost ? pct(i.amt - i.cost, i.amt) : '—'))))),
      el('div', { class: 'card' }, el('h3', null, 'الموظفين'), table(['الموظف', 'طلبات', 'مبيعات', 'خصومات', 'إلغاء', 'سحب', 'مصروف'], r.staff.map(s => el('tr', null, el('td', { class: 'b' }, s.name + ' · ' + ROLE[s.role]), el('td', null, s.n), el('td', null, fmt(s.sales)), el('td', null, fmt(s.disc)), el('td', null, s.voids), el('td', null, fmt(s.wd)), el('td', null, fmt(s.exp)))))),
      el('div', { class: 'card' }, el('h3', null, 'الشيفتات'), table(['اليوم', 'الشيفت', 'الموجودين', 'المبيعات', 'الدرج'], r.shifts.map(s => el('tr', null, el('td', null, s.biz), el('td', null, SHS[s.type]), el('td', { class: 'small' }, s.people.join('، ')), el('td', null, fmt(s.gross)),
        el('td', { class: s.variance < 0 ? 'red b' : '' }, s.variance == null ? (s.status === 'open' ? 'مفتوح' : 'تلقائي') : s.variance < 0 ? 'عجز ' + fmt(-s.variance) : s.variance > 0 ? 'زيادة ' + fmt(s.variance) : 'مظبوط')))))));
}
async function fetchAll(table, cols, filter) {
  const out = []; for (let from = 0; ; from += 1000) {
    let qq = sb.from(table).select(cols || '*').range(from, from + 999); if (filter) qq = filter(qq);
    const rows = await q(qq); out.push(...rows); if (rows.length < 1000) break;
  } return out;
}
async function exportOrders(a, b) {
  const [orders, items, staff] = await Promise.all([fetchAll('orders', '*', x => x.gte('biz', a).lte('biz', b).order('created_at')), fetchAll('order_items', 'order_id,name,qty,price,note'), q(sb.from('staff').select('id,name'))]);
  const nm = Object.fromEntries(staff.map(s => [s.id, s.name])); const ids = new Set(orders.map(o => o.id)); const byO = {};
  items.filter(i => ids.has(i.order_id)).forEach(i => (byO[i.order_id] = byO[i.order_id] || []).push(i.name + ' ×' + i.qty));
  download('katf-orders-' + a + '_' + b + '.csv', csv([['الرقم', 'يوم العمل', 'الوقت', 'الكاشير', 'الأصناف', 'المجموع', 'الخصم', 'الضريبة', 'الإجمالي', 'الدفع', 'الحالة', 'سبب الإلغاء'],
    ...orders.map(o => [o.no, o.biz, dt(o.created_at), nm[o.created_by], (byO[o.id] || []).join(' + '), o.sub, o.disc, o.vat, o.total, PAY[o.method], o.status === 'paid' ? 'مدفوعة' : 'ملغاة', o.void_reason || ''])]));
}
async function backupAll() {
  const tables = ['settings', 'staff', 'products', 'ingredients', 'recipe_items', 'batches', 'shifts', 'shift_staff', 'orders', 'order_items', 'order_costs', 'stock_moves', 'cash_moves', 'days', 'audit_log', 'mail_log'];
  const data = { app: 'KATF POS', exported_at: new Date().toISOString(), tables: {} };
  for (const t of tables) data.tables[t] = await fetchAll(t);
  download('katf-backup-' + ymd(new Date()) + '.json', JSON.stringify(data), 'application/json');
  toast('اتحملت النسخة الاحتياطية. احتفظ بيها على درايف أو فلاشة');
}

/* ============================ staff ============================ */
VIEWFN.staff = async () => {
  const rows = await q(sb.from('staff').select('*').order('created_at'));
  const box = el('div', { class: 'grid' });
  box.append(el('div', { class: 'head' }, el('h2', null, 'الموظفين والصلاحيات'), el('button', { class: 'btn', onclick: () => staffDlg(null) }, 'موظف جديد')),
    el('div', { class: 'notice' }, el('b', null, 'الموظف: '), 'يعمل طلبات ويطبع ويشوف طلباته بس. ', el('b', null, 'المدير: '), 'الشيفتات والخزنة والمخزون والمنيو والخصم والإلغاء. ', el('b', null, 'المالك: '), 'كل حاجة + التقارير والتكاليف والأرباح والموظفين.'),
    el('div', { class: 'card' }, table(['الاسم', 'اسم المستخدم', 'الدور', 'الحالة', ''], rows.map(s => el('tr', null, el('td', { class: 'b' }, s.name), el('td', null, el('span', { class: 'ltr' }, s.username)),
      el('td', null, ROLE[s.role]), el('td', null, s.active ? el('span', { class: 'pill on' }, 'نشط') : el('span', { class: 'pill off' }, 'موقوف')),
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
  await refreshMe(); const c = S.settings;
  const inp = (k, extra) => el('input', Object.assign({ class: 'i', value: c[k] ?? '' }, extra || {}));
  const chk = k => el('input', { type: 'checkbox', checked: !!c[k] });
  const F = { owner_email: inp('owner_email', { dir: 'ltr', type: 'email' }), mail_sale: chk('mail_sale'), mail_cash: chk('mail_cash'), mail_shift: chk('mail_shift'),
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
      el('div', { class: 'card grid' }, el('h3', null, 'تقارير المالك على الإيميل'), el('label', { class: 'f' }, 'إيميل المالك', F.owner_email),
        el('label', { class: 'c' }, F.mail_sale, 'إيميل مع كل عملية بيع'), el('label', { class: 'c' }, F.mail_cash, 'إيميل مع كل مصروف أو سحب أو إلغاء'), el('label', { class: 'c' }, F.mail_shift, 'إيميل تقفيل كل شيفت'),
        el('p', { class: 'small muted', style: 'margin:0' }, 'تقرير اليوم بيتبعت دايمًا، والأسبوعي مع تقفيل الجمعة، والشهري آخر يوم في الشهر.')),
      el('div', { class: 'card grid' }, el('h3', null, 'الضرائب'), el('div', { class: 'row' }, el('label', { class: 'f' }, 'ضريبة القيمة المضافة %', F.vat), el('label', { class: 'f' }, 'ضريبة الدخل التقديرية %', F.inc_tax)),
        el('label', { class: 'c' }, F.vat_incl, 'أسعار المنيو شاملة الضريبة'), el('p', { class: 'small muted', style: 'margin:0' }, 'ضريبة الدخل بتتحسب تقديريًا على ربح التشغيل للمتابعة بس، والإقرار الرسمي مع المحاسب.')),
      el('div', { class: 'card grid' }, el('h3', null, 'الفاتورة والطباعة'), el('label', { class: 'f' }, 'العنوان', F.addr), el('div', { class: 'row' }, el('label', { class: 'f' }, 'التليفون', F.phone), el('label', { class: 'f' }, 'رقم التسجيل الضريبي', F.tax_no)),
        el('label', { class: 'f' }, 'جملة آخر الفاتورة', F.footer), el('div', { class: 'row' }, el('label', { class: 'f' }, 'عدد النسخ', F.copies), el('label', { class: 'f' }, 'خروج تلقائي بعد (دقيقة)', F.idle_min)),
        el('button', { class: 'btn o sm', onclick: () => printOrder({ no: 'TEST-001', created_at: new Date().toISOString(), cashier: S.me.name, shift_type: 'm', items: [{ name: 'كابتشينو', price: 110, qty: 2, note: 'بدون سكر' }, { name: 'سان سيباستيان تشيز كيك', price: 150, qty: 1 }], sub: 370, disc: 0, vat: 45.44, total: 370, method: 'cash', received: 400, change_amt: 30 }) }, 'طباعة تجريبية')),
      el('div', { class: 'card grid' }, el('h3', null, 'مفتاح إرسال الإيميل (Resend)'),
        el('p', { class: 'small muted', style: 'margin:0' }, 'اعمل حساب مجاني على resend.com بنفس إيميل المالك، وخد API Key وحطه هنا. المفتاح بيتحفظ على السيرفر ومش بيظهر لأي حد.'),
        el('label', { class: 'f' }, 'API Key', key), el('label', { class: 'f' }, 'اسم المُرسل (اختياري)', from),
        el('div', { class: 'row' }, el('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => { if (!key.value.trim()) throw new Error('اكتب المفتاح'); await rpc('set_mail_key', { p_key: key.value.trim(), p_from: from.value.trim() || null }); key.value = ''; await refreshMe(); toast('اتحفظ المفتاح'); renderApp(); }) }, 'حفظ المفتاح'),
          el('button', { class: 'btn o', onclick: e => act(e.currentTarget, async () => { await rpc('mail_test'); toast('اتبعتت رسالة تجريبية. شوف الإيميل (والسبام)'); }) }, 'إرسال رسالة تجريبية')))),
    el('div', null, el('button', { class: 'btn g big', style: 'max-width:320px', onclick: save }, 'حفظ الإعدادات')));
};

boot();
