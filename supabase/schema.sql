create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
-- =====================================================================
--  كتف · KATF Café — نظام الكاشير
--  قاعدة البيانات الكاملة (Supabase / PostgreSQL)
--  شغّل الملف ده مرة واحدة في Supabase → SQL Editor → Run
--  الصلاحيات كلها متطبقة على السيرفر: الموظف مش هيقدر يقرأ أو يعدّل
--  أي حاجة غير المسموح له بيها، حتى لو أخد الرابط أو فتح أدوات المطوّر.
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- tables
create table if not exists public.settings(
  id int primary key default 1 check (id = 1),
  owner_email text not null default 'ownerkatf@gmail.com',
  mail_sale boolean not null default true,
  mail_cash boolean not null default true,
  mail_shift boolean not null default true,
  vat numeric not null default 14,
  vat_incl boolean not null default true,
  inc_tax numeric not null default 22.5,
  addr text not null default '',
  phone text not null default '',
  tax_no text not null default '',
  footer text not null default 'شكرًا لزيارتكم · مستنيينكم تاني',
  copies int not null default 2,
  idle_min int not null default 10,
  updated_at timestamptz not null default now()
);
insert into public.settings default values on conflict do nothing;

create table if not exists private.secrets(
  id int primary key default 1 check (id = 1),
  resend_key text,
  mail_from text not null default 'KATF POS <onboarding@resend.dev>'
);
insert into private.secrets default values on conflict do nothing;

create table if not exists private.approve_fail(
  id bigserial primary key, username text, at timestamptz not null default now()
);

create table if not exists public.staff(
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  name text not null,
  role text not null check (role in ('staff','manager','owner')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.products(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  cat text not null default 'أخرى',
  price numeric(10,2) not null check (price >= 0),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.ingredients(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null check (unit in ('g','ml','pc')),
  min_qty numeric not null default 0,
  max_qty numeric not null default 0,
  unit_cost numeric not null default 0,
  stock numeric not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.recipe_items(
  product_id uuid not null references public.products(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  qty numeric not null check (qty > 0),
  primary key (product_id, ingredient_id)
);

create table if not exists public.batches(
  id uuid primary key default gen_random_uuid(),
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  qty numeric not null,
  remaining numeric not null,
  cost numeric not null default 0,
  prod_date date,
  exp_date date,
  supplier text not null default '',
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now()
);

create table if not exists public.shifts(
  id uuid primary key default gen_random_uuid(),
  biz date not null,
  type text not null check (type in ('m','e')),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  opened_by uuid references public.staff(id),
  open_cash numeric not null default 0,
  closed_at timestamptz,
  closed_by uuid references public.staff(id),
  auto_closed boolean not null default false,
  counted numeric,
  expected numeric,
  variance numeric,
  note text not null default '',
  unique (biz, type)
);
create unique index if not exists one_open_shift on public.shifts((true)) where status = 'open';

create table if not exists public.shift_staff(
  shift_id uuid not null references public.shifts(id) on delete cascade,
  staff_id uuid not null references public.staff(id),
  joined_at timestamptz not null default now(),
  primary key (shift_id, staff_id)
);

create table if not exists public.orders(
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  biz date not null,
  shift_id uuid not null references public.shifts(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  sub numeric(10,2) not null,
  disc numeric(10,2) not null default 0,
  disc_by uuid references public.staff(id),
  vat numeric(10,2) not null default 0,
  total numeric(10,2) not null,
  method text not null check (method in ('cash','instapay','visa','wallet')),
  received numeric(10,2) not null default 0,
  change_amt numeric(10,2) not null default 0,
  status text not null default 'paid' check (status in ('paid','void')),
  void_by uuid references public.staff(id),
  void_at timestamptz,
  void_reason text,
  restock boolean
);
create index if not exists orders_biz on public.orders(biz);
create index if not exists orders_shift on public.orders(shift_id);

create table if not exists public.order_items(
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id),
  name text not null,
  price numeric(10,2) not null,
  qty int not null check (qty > 0),
  note text not null default ''
);
create index if not exists order_items_order on public.order_items(order_id);

-- التكلفة في جدول منفصل عشان الموظف ما يشوفهاش
create table if not exists public.order_costs(
  order_id uuid primary key references public.orders(id) on delete cascade,
  cost numeric not null default 0,
  items jsonb not null default '[]'
);

create table if not exists public.stock_moves(
  id bigserial primary key,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  batch_id uuid references public.batches(id) on delete set null,
  qty numeric not null,
  kind text not null check (kind in ('sale','void','receive','adj','waste')),
  order_id uuid references public.orders(id) on delete set null,
  note text not null default '',
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now()
);
create index if not exists stock_moves_ing on public.stock_moves(ingredient_id, created_at);

create table if not exists public.cash_moves(
  id bigserial primary key,
  biz date not null,
  shift_id uuid references public.shifts(id),
  kind text not null check (kind in ('exp','wd','in')),
  category text not null,
  amount numeric(10,2) not null check (amount > 0),
  from_drawer boolean not null default true,
  note text not null default '',
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now()
);
create index if not exists cash_moves_biz on public.cash_moves(biz);

create table if not exists public.days(
  biz date primary key,
  closed_at timestamptz not null default now(),
  closed_by uuid references public.staff(id),
  auto boolean not null default false,
  summary jsonb not null default '{}',
  emailed boolean not null default false
);

create table if not exists public.report_flags(
  key text primary key, sent_at timestamptz not null default now()
);

create table if not exists public.audit_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  by uuid references public.staff(id),
  action text not null,
  details jsonb not null default '{}'
);
create index if not exists audit_at on public.audit_log(at desc);

create table if not exists public.mail_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  subject text not null,
  status text not null,
  request_id bigint
);

-- ---------------------------------------------------------------- helpers
create or replace function public.biz_date(ts timestamptz default now())
returns date language sql stable as $$
  select ((ts at time zone 'Africa/Cairo') - interval '6 hours')::date
$$;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.staff where id = auth.uid() and active
$$;

create or replace function private.has_role(r text) returns boolean
language sql stable security definer set search_path = public as $$
  select case r
    when 'staff' then private.my_role() is not null
    when 'manager' then private.my_role() in ('manager','owner')
    when 'owner' then private.my_role() = 'owner'
    else false end
$$;

create or replace function private.need(r text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.has_role(r) then
    raise exception 'غير مصرح: العملية دي محتاجة صلاحية %',
      case r when 'owner' then 'المالك' when 'manager' then 'مدير' else 'موظف' end
      using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create or replace function private.audit(p_action text, p_details jsonb default '{}', p_by uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log(by, action, details) values (coalesce(p_by, auth.uid()), p_action, coalesce(p_details,'{}'))
$$;

create or replace function private.esc(t text) returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t,''),'&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;')
$$;

create or replace function private.money(n numeric) returns text language sql immutable as $$
  select to_char(round(coalesce(n,0),2),'FM999,999,990.00') || ' ج.م'
$$;

create or replace function private.open_shift_row() returns public.shifts
language sql stable security definer set search_path = public as $$
  select * from public.shifts where status = 'open' limit 1
$$;

create or replace function private.staff_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from public.staff where id = p), 'النظام')
$$;

create or replace function private.verify_manager(p_user text, p_pw text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid; fails int;
begin
  if p_user is null or p_pw is null then return null; end if;
  select count(*) into fails from private.approve_fail where username = lower(p_user) and at > now() - interval '10 minutes';
  if fails >= 5 then raise exception 'موافقة المدير متقفلة 10 دقايق بسبب محاولات غلط كتير'; end if;
  select s.id into v from public.staff s join auth.users a on a.id = s.id
   where s.username = lower(p_user) and s.active and s.role in ('manager','owner')
     and a.encrypted_password = extensions.crypt(p_pw, a.encrypted_password);
  if v is null then
    insert into private.approve_fail(username) values (lower(p_user));
    perform private.audit('approve_fail', jsonb_build_object('username', lower(p_user)));
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- email
create or replace function private.send_mail(p_subject text, p_html text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare k text; f text; t text; rid bigint;
begin
  select resend_key, mail_from into k, f from private.secrets where id = 1;
  select owner_email into t from public.settings where id = 1;
  if k is null or k = '' or t is null or t = '' then
    insert into public.mail_log(subject, status) values (p_subject, 'لم يتم إعداد مفتاح الإيميل');
    return;
  end if;
  begin
    select net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization','Bearer '||k,'Content-Type','application/json'),
      body := jsonb_build_object('from', f, 'to', jsonb_build_array(t), 'subject', p_subject, 'html', p_html)
    ) into rid;
    insert into public.mail_log(subject, status, request_id) values (p_subject, 'queued', rid);
  exception when others then
    insert into public.mail_log(subject, status) values (p_subject, 'error: '||sqlerrm);
  end;
end $$;

create or replace function private.mail_wrap(p_title text, p_sub text, p_body text)
returns text language sql immutable as $$
  select '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#F6F1E7;padding:18px;color:#2B2F26">'
  || '<div style="max-width:680px;margin:auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #DDD3BF">'
  || '<div style="background:#4B5442;color:#D6C29A;padding:18px 22px;text-align:center"><div style="font-size:34px;font-weight:bold">كتف</div><div style="letter-spacing:6px;font-size:12px">KATF CAFÉ</div></div>'
  || '<div style="padding:20px 22px"><h2 style="margin:0 0 4px;color:#3A4134;font-size:20px">'||private.esc(p_title)||'</h2>'
  || '<div style="color:#5E6650;font-size:13px;margin-bottom:14px">'||private.esc(p_sub)||'</div>'||p_body||'</div>'
  || '<div style="background:#EDE4D3;color:#5E6650;font-size:11px;padding:10px 22px">تقرير آلي من نظام كاشير كتف · '
  || to_char(now() at time zone 'Africa/Cairo','YYYY-MM-DD HH24:MI')||'</div></div></div>'
$$;

create or replace function private.m_row(a text, b text, bold boolean default false)
returns text language sql immutable as $$
  select '<tr><td style="padding:7px 4px;border-bottom:1px solid #EDE4D3;color:#5E6650">'||private.esc(a)
   ||'</td><td style="padding:7px 4px;border-bottom:1px solid #EDE4D3;text-align:left;'
   ||case when bold then 'font-weight:bold;color:#3A4134' else '' end||'">'||private.esc(b)||'</td></tr>'
$$;
create or replace function private.m_h(t text) returns text language sql immutable as $$
  select '<h3 style="color:#4B5442;font-size:15px;margin:16px 0 6px;border-bottom:2px solid #D6C29A;padding-bottom:4px">'||private.esc(t)||'</h3>'
$$;
create or replace function private.m_table(rows text) returns text language sql immutable as $$
  select '<table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px">'||coalesce(rows,'')||'</table>'
$$;

-- ---------------------------------------------------------------- reports
create or replace function private.report(p_from date, p_to date, p_shift uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  s public.settings; r jsonb; gross numeric; vat numeric; cost numeric; expt numeric; net numeric; gp numeric; op numeric; it numeric; shrink numeric; purch numeric;
begin
  select * into s from public.settings where id = 1;
  create temp table if not exists _o(id uuid, total numeric, disc numeric, vat numeric, method text, created_by uuid, status text, void_by uuid, biz date) on commit drop;
  truncate _o;
  insert into _o select o.id, o.total, o.disc, o.vat, o.method, o.created_by, o.status, o.void_by, o.biz from public.orders o
   where (p_shift is not null and o.shift_id = p_shift) or (p_shift is null and o.biz between p_from and p_to);
  create temp table if not exists _c(kind text, category text, amount numeric, from_drawer boolean, created_by uuid) on commit drop;
  truncate _c;
  insert into _c select c.kind, c.category, c.amount, c.from_drawer, c.created_by from public.cash_moves c
   where (p_shift is not null and c.shift_id = p_shift) or (p_shift is null and c.biz between p_from and p_to);

  select coalesce(sum(total),0), coalesce(sum(vat),0) into gross, vat from _o where status = 'paid';
  select coalesce(sum(oc.cost),0) into cost from _o join public.order_costs oc on oc.order_id = _o.id where _o.status = 'paid';
  -- مشتريات الخامات بتدخل المخزون، وتكلفتها بتظهر في تكلفة البضاعة المباعة لما تتباع (مش مصروف مرتين)
  select coalesce(sum(amount),0) into expt from _c where kind = 'exp' and category <> 'تكاليف خامات';
  select coalesce(sum(amount),0) into purch from _c where kind = 'exp' and category = 'تكاليف خامات';
  -- الهالك وعجز الجرد بقيمة التكلفة
  select coalesce(sum(-m.qty * i.unit_cost),0) into shrink from public.stock_moves m join public.ingredients i on i.id = m.ingredient_id
   where m.kind in ('waste','adj') and m.qty < 0 and p_shift is null and public.biz_date(m.created_at) between p_from and p_to;
  net := gross - vat; gp := net - cost; op := round(gp - expt - shrink, 2);
  it := case when op > 0 then round(op * s.inc_tax / 100, 2) else 0 end;

  r := jsonb_build_object(
    'from', p_from, 'to', p_to, 'shift', p_shift,
    'n', (select count(*) from _o where status = 'paid'),
    'gross', gross, 'vat', vat, 'net', net, 'cost', cost, 'gp', gp,
    'disc', (select coalesce(sum(disc),0) from _o where status = 'paid'),
    'exp_total', expt, 'purchases', purch, 'shrink', round(shrink,2), 'op', op, 'inc_tax_rate', s.inc_tax, 'vat_rate', s.vat, 'inc_tax', it, 'np', op - it,
    'avg', case when (select count(*) from _o where status='paid') > 0 then round(gross / (select count(*) from _o where status='paid'), 2) else 0 end,
    'void_n', (select count(*) from _o where status = 'void'),
    'void_amt', (select coalesce(sum(total),0) from _o where status = 'void'),
    'pay', (select jsonb_object_agg(m, jsonb_build_object('amt', coalesce(a,0), 'n', coalesce(n,0)))
            from (select m, (select sum(total) from _o where method = m and status='paid') a,
                            (select count(*) from _o where method = m and status='paid') n
                  from unnest(array['cash','instapay','visa','wallet']) m) x),
    'exp', (select coalesce(jsonb_object_agg(category, amt), '{}') from (select category, sum(amount) amt from _c where kind = 'exp' and category <> 'تكاليف خامات' group by category) x),
    'exp_cash', (select coalesce(sum(amount),0) from _c where kind = 'exp' and from_drawer),
    'wd', (select coalesce(sum(amount),0) from _c where kind = 'wd'),
    'cin', (select coalesce(sum(amount),0) from _c where kind = 'in'),
    'items', (select coalesce(jsonb_agg(x order by x.amt desc), '[]') from (
               select oi.name, sum(oi.qty) q, sum(oi.qty * oi.price) amt,
                      coalesce(sum(oi.qty * (select (e->>'cost')::numeric from jsonb_array_elements(oc.items) e where e->>'pid' = oi.product_id::text limit 1)),0) cost
               from public.order_items oi join _o on _o.id = oi.order_id and _o.status = 'paid'
               left join public.order_costs oc on oc.order_id = oi.order_id
               group by oi.name) x),
    'staff', (select coalesce(jsonb_agg(x order by x.sales desc), '[]') from (
               select st.id, st.name, st.role,
                 (select count(*) from _o where created_by = st.id and status = 'paid') n,
                 (select coalesce(sum(total),0) from _o where created_by = st.id and status = 'paid') sales,
                 (select coalesce(sum(disc),0) from _o where created_by = st.id and status = 'paid') disc,
                 (select count(*) from _o where void_by = st.id) voids,
                 (select coalesce(sum(amount),0) from _c where created_by = st.id and kind = 'wd') wd,
                 (select coalesce(sum(amount),0) from _c where created_by = st.id and kind = 'exp') exp
               from public.staff st
               where exists (select 1 from _o where created_by = st.id or void_by = st.id)
                  or exists (select 1 from _c where created_by = st.id)
                  or exists (select 1 from public.shift_staff ss join public.shifts sh on sh.id = ss.shift_id
                             where ss.staff_id = st.id and ((p_shift is not null and sh.id = p_shift) or (p_shift is null and sh.biz between p_from and p_to)))) x),
    'shifts', (select coalesce(jsonb_agg(x order by x.biz, x.type), '[]') from (
               select sh.id, sh.biz, sh.type, sh.status, sh.open_cash, sh.counted, sh.expected, sh.variance, sh.auto_closed,
                      sh.opened_at, sh.closed_at, private.staff_name(sh.opened_by) opened_by,
                      (select coalesce(jsonb_agg(private.staff_name(ss.staff_id)), '[]') from public.shift_staff ss where ss.shift_id = sh.id) people,
                      (select coalesce(sum(total),0) from public.orders o where o.shift_id = sh.id and o.status = 'paid') gross
               from public.shifts sh where (p_shift is not null and sh.id = p_shift) or (p_shift is null and sh.biz between p_from and p_to)) x),
    'by_day', (select coalesce(jsonb_agg(x order by x.biz), '[]') from (select biz, sum(total) amt, count(*) n from _o where status = 'paid' group by biz) x)
  );
  return r;
end $$;

create or replace function private.report_html(r jsonb, extra text default '')
returns text language sql stable as $$
  select
    private.m_h('المبيعات') || private.m_table(
      private.m_row('عدد الطلبات', (r->>'n')) ||
      private.m_row('إجمالي المبيعات', private.money((r->>'gross')::numeric), true) ||
      private.m_row('الخصومات', private.money((r->>'disc')::numeric)) ||
      private.m_row('متوسط الفاتورة', private.money((r->>'avg')::numeric)) ||
      private.m_row('فواتير ملغاة', (r->>'void_n') || ' بقيمة ' || private.money((r->>'void_amt')::numeric))) ||
    private.m_h('طرق الدفع') || private.m_table(
      private.m_row('كاش', private.money((r->'pay'->'cash'->>'amt')::numeric) || ' · ' || (r->'pay'->'cash'->>'n') || ' طلب') ||
      private.m_row('إنستاباي', private.money((r->'pay'->'instapay'->>'amt')::numeric) || ' · ' || (r->'pay'->'instapay'->>'n') || ' طلب') ||
      private.m_row('فيزا', private.money((r->'pay'->'visa'->>'amt')::numeric) || ' · ' || (r->'pay'->'visa'->>'n') || ' طلب') ||
      private.m_row('محفظة إلكترونية', private.money((r->'pay'->'wallet'->>'amt')::numeric) || ' · ' || (r->'pay'->'wallet'->>'n') || ' طلب')) ||
    private.m_h('قائمة الدخل') || private.m_table(
      private.m_row('إجمالي المبيعات', private.money((r->>'gross')::numeric)) ||
      private.m_row('(−) ضريبة القيمة المضافة ' || (r->>'vat_rate') || '%', private.money((r->>'vat')::numeric)) ||
      private.m_row('= صافي المبيعات', private.money((r->>'net')::numeric), true) ||
      private.m_row('(−) تكلفة البضاعة المباعة', private.money((r->>'cost')::numeric)) ||
      private.m_row('= مجمل الربح', private.money((r->>'gp')::numeric), true) ||
      coalesce((select string_agg(private.m_row('(−) ' || k, private.money(v::numeric)), '') from jsonb_each_text(r->'exp') e(k, v)), '') ||
      private.m_row('(−) هالك وعجز جرد', private.money((r->>'shrink')::numeric)) ||
      private.m_row('= ربح التشغيل', private.money((r->>'op')::numeric), true) ||
      private.m_row('(−) ضريبة الدخل التقديرية ' || (r->>'inc_tax_rate') || '%', private.money((r->>'inc_tax')::numeric)) ||
      private.m_row('= صافي الربح بعد الضرائب', private.money((r->>'np')::numeric), true)) ||
    private.m_h('الخزنة') || private.m_table(
      private.m_row('مبيعات كاش', private.money((r->'pay'->'cash'->>'amt')::numeric)) ||
      private.m_row('مصروفات ومشتريات من الدرج', private.money((r->>'exp_cash')::numeric)) ||
      private.m_row('مشتريات خامات (دخلت المخزون)', private.money((r->>'purchases')::numeric)) ||
      private.m_row('مسحوبات طوارئ / سحب نقدي', private.money((r->>'wd')::numeric)) ||
      private.m_row('إيداعات فلوس حي', private.money((r->>'cin')::numeric))) ||
    case when jsonb_array_length(r->'shifts') > 0 then private.m_h('الشيفتات') || private.m_table((
      select string_agg(private.m_row(
        (x->>'biz') || ' · ' || case x->>'type' when 'm' then 'الصباحي' else 'المسائي' end || ' · ' ||
        coalesce((select string_agg(p, '، ') from jsonb_array_elements_text(x->'people') p), ''),
        private.money((x->>'gross')::numeric) || ' · ' ||
        case when x->>'variance' is null then (case when x->>'status' = 'open' then 'مفتوح' else 'لم يُعد الدرج' end)
             when (x->>'variance')::numeric < 0 then 'عجز ' || private.money(abs((x->>'variance')::numeric))
             when (x->>'variance')::numeric > 0 then 'زيادة ' || private.money((x->>'variance')::numeric)
             else 'الدرج مظبوط' end), '')
      from jsonb_array_elements(r->'shifts') x)) else '' end ||
    case when jsonb_array_length(r->'staff') > 0 then private.m_h('الموظفين وعملوا إيه') ||
      '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px"><tr style="background:#EDE4D3"><th style="padding:6px;text-align:right">الموظف</th><th>طلبات</th><th>مبيعات</th><th>خصومات</th><th>إلغاء</th><th>سحب</th><th>مصروف</th></tr>' ||
      (select string_agg('<tr><td style="padding:6px;border-bottom:1px solid #EDE4D3">' || private.esc(x->>'name') || ' · ' ||
         case x->>'role' when 'owner' then 'المالك' when 'manager' then 'مدير' else 'موظف' end || '</td><td style="text-align:center">' || (x->>'n') ||
         '</td><td style="text-align:center">' || private.money((x->>'sales')::numeric) || '</td><td style="text-align:center">' || private.money((x->>'disc')::numeric) ||
         '</td><td style="text-align:center">' || (x->>'voids') || '</td><td style="text-align:center">' || private.money((x->>'wd')::numeric) ||
         '</td><td style="text-align:center">' || private.money((x->>'exp')::numeric) || '</td></tr>', '') from jsonb_array_elements(r->'staff') x) || '</table>'
    else '' end ||
    case when jsonb_array_length(r->'items') > 0 then private.m_h('الأكثر مبيعًا') || private.m_table((
      select string_agg(private.m_row((x->>'name') || ' × ' || (x->>'q'), private.money((x->>'amt')::numeric)), '')
      from (select x from jsonb_array_elements(r->'items') x limit 10) t)) else '' end ||
    coalesce(extra, '')
$$;

create or replace function private.stock_alerts_html() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(private.m_h('تنبيهات المخزون') || private.m_table(string_agg(private.m_row(i.name,
     to_char(i.stock,'FM999,999,990.##') || ' ' || case i.unit when 'g' then 'جرام' when 'ml' then 'مل' else 'قطعة' end || ' · ' ||
     case when i.stock <= 0 then 'نفد' when i.stock <= i.min_qty then 'قرب يخلص' else 'ينتهي قريب' end ||
     coalesce(' · أقرب انتهاء ' || (select min(b.exp_date)::text from public.batches b where b.ingredient_id = i.id and b.remaining > 0), '')), '')), '')
  from public.ingredients i
  where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches b where b.ingredient_id = i.id and b.remaining > 0 and b.exp_date <= public.biz_date() + 7))
$$;

-- ---------------------------------------------------------------- users
create or replace function private.create_user(p_username text, p_name text, p_role text, p_pw text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := gen_random_uuid(); em text;
begin
  p_username := lower(trim(p_username));
  if p_username !~ '^[a-z0-9_.]{3,20}$' then raise exception 'اسم المستخدم لازم يكون من 3 لـ 20 حرف إنجليزي صغير أو أرقام'; end if;
  if length(coalesce(p_pw,'')) < 6 then raise exception 'الباسورد لازم 6 حروف أو أرقام على الأقل'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception 'اكتب الاسم'; end if;
  if exists (select 1 from public.staff where username = p_username) then raise exception 'اسم المستخدم ده موجود'; end if;
  em := p_username || '@katf.local';
  perform set_config('katf.allow_user', '1', true);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', em,
    extensions.crypt(p_pw, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', jsonb_build_object('name', p_name), now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v, jsonb_build_object('sub', v::text, 'email', em, 'email_verified', true), 'email', v::text, now(), now(), now());
  insert into public.staff(id, username, name, role) values (v, p_username, trim(p_name), p_role);
  return v;
end $$;

create or replace function public.setup_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ready', exists (select 1 from public.staff where role = 'owner'))
$$;

create or replace function public.bootstrap(o_user text, o_name text, o_pw text, m_user text, m_name text, m_pw text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o uuid; m uuid;
begin
  perform pg_advisory_xact_lock(7001);
  if exists (select 1 from public.staff) then raise exception 'النظام متجهز بالفعل'; end if;
  o := private.create_user(o_user, o_name, 'owner', o_pw);
  if coalesce(m_user,'') <> '' then m := private.create_user(m_user, m_name, 'manager', m_pw); end if;
  perform private.audit('setup', jsonb_build_object('owner', o_user, 'manager', m_user), o);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.staff_save(p_id uuid, p_username text, p_name text, p_role text, p_password text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare me uuid := private.need('owner'); v uuid := p_id;
begin
  if p_role not in ('staff','manager','owner') then raise exception 'دور غير صحيح'; end if;
  if v is null then
    v := private.create_user(p_username, p_name, p_role, p_password);
    perform private.audit('staff_add', jsonb_build_object('name', p_name, 'role', p_role));
  else
    if v = me and (p_role <> 'owner' or not p_active) and not exists (select 1 from public.staff where role = 'owner' and active and id <> me) then
      raise exception 'لازم يفضل مالك واحد نشط على الأقل';
    end if;
    update public.staff set name = trim(p_name), role = p_role, active = p_active where id = v;
    if coalesce(p_password,'') <> '' then
      if length(p_password) < 6 then raise exception 'الباسورد لازم 6 على الأقل'; end if;
      update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = v;
    end if;
    perform private.audit('staff_edit', jsonb_build_object('name', p_name, 'role', p_role, 'active', p_active, 'pw_changed', coalesce(p_password,'') <> ''));
  end if;
  return v;
end $$;

create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('me', to_jsonb(s), 'settings', (select to_jsonb(x) from public.settings x where id = 1),
    'mail_ready', (select coalesce(resend_key,'') <> '' from private.secrets where id = 1) and private.has_role('owner'),
    'shift', (select to_jsonb(sh) || jsonb_build_object('people', (select coalesce(jsonb_agg(private.staff_name(ss.staff_id)),'[]') from public.shift_staff ss where ss.shift_id = sh.id)) from public.shifts sh where status = 'open'),
    'biz', public.biz_date(),
    'day_closed', exists (select 1 from public.days where biz = public.biz_date()))
  from public.staff s where s.id = auth.uid() and s.active
$$;

create or replace function public.log_event(p_action text, p_details jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.need('staff');
  if p_action not in ('login','logout','reprint','drawer') then raise exception 'حدث غير معروف'; end if;
  perform private.audit(p_action, p_details);
  if p_action = 'login' then
    insert into public.shift_staff(shift_id, staff_id) select id, auth.uid() from public.shifts where status = 'open' on conflict do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------- stock
create or replace function private.consume(p_ing uuid, p_qty numeric, p_kind text, p_order uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare need numeric := p_qty; b record; t numeric;
begin
  if p_qty <= 0 then return; end if;
  for b in select id, remaining from public.batches where ingredient_id = p_ing and remaining > 0
           order by exp_date nulls last, created_at for update loop
    t := least(b.remaining, need);
    update public.batches set remaining = remaining - t where id = b.id;
    insert into public.stock_moves(ingredient_id, batch_id, qty, kind, order_id, note, created_by) values (p_ing, b.id, -t, p_kind, p_order, p_note, auth.uid());
    need := need - t;
    exit when need <= 0;
  end loop;
  if need > 0 then
    insert into public.stock_moves(ingredient_id, batch_id, qty, kind, order_id, note, created_by) values (p_ing, null, -need, p_kind, p_order, p_note, auth.uid());
  end if;
  update public.ingredients set stock = stock - p_qty where id = p_ing;
end $$;

-- ---------------------------------------------------------------- orders
create or replace function public.create_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := private.need('staff'); s public.settings; sh public.shifts;
  it jsonb; pr public.products; q int; sub numeric := 0; disc numeric := 0; vat numeric; total numeric;
  appr uuid; oid uuid := gen_random_uuid(); seq int; ono text; cost numeric := 0; pcost numeric; citems jsonb := '[]';
  use jsonb := '{}'; r record; rcv numeric; m text := p->>'method';
begin
  select * into s from public.settings where id = 1;
  sh := private.open_shift_row();
  if sh.id is null then raise exception 'مفيش شيفت مفتوح'; end if;
  if m not in ('cash','instapay','visa','wallet') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'الطلب فاضي'; end if;

  -- الأسعار والتكلفة بتتحسب على السيرفر، مش من الصفحة
  create temp table if not exists _it(pid uuid, name text, price numeric, qty int, note text, ucost numeric) on commit drop;
  truncate _it;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into pr from public.products where id = (it->>'pid')::uuid and active;
    if pr.id is null then raise exception 'صنف غير متاح'; end if;
    q := (it->>'qty')::int;
    if q is null or q < 1 or q > 99 then raise exception 'كمية غير صحيحة'; end if;
    select coalesce(sum(ri.qty * i.unit_cost),0) into pcost from public.recipe_items ri join public.ingredients i on i.id = ri.ingredient_id where ri.product_id = pr.id;
    insert into _it values (pr.id, pr.name, pr.price, q, left(coalesce(it->>'note',''),120), pcost);
    sub := sub + pr.price * q; cost := cost + pcost * q;
    citems := citems || jsonb_build_object('pid', pr.id, 'name', pr.name, 'qty', q, 'cost', round(pcost,4));
  end loop;

  if coalesce((p->>'disc_value')::numeric,0) > 0 then
    if private.has_role('manager') then appr := me;
    else
      appr := private.verify_manager(p->>'approver_user', p->>'approver_pw');
      -- بنرجّع الخطأ بدل raise عشان محاولة الموافقة الغلط تتسجل وتتحسب في القفل
      if appr is null then return jsonb_build_object('error', 'الخصم محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
    end if;
    disc := case when p->>'disc_type' = 'pct' then round(sub * least((p->>'disc_value')::numeric,100) / 100, 2) else least((p->>'disc_value')::numeric, sub) end;
  end if;

  if s.vat_incl then total := sub - disc; vat := round(total * s.vat / (100 + s.vat), 2);
  else vat := round((sub - disc) * s.vat / 100, 2); total := sub - disc + vat; end if;
  rcv := case when m = 'cash' then greatest(coalesce((p->>'received')::numeric, total), total) else total end;

  perform pg_advisory_xact_lock(hashtext('katf-order-' || sh.biz::text));
  select count(*) + 1 into seq from public.orders where biz = sh.biz;
  ono := to_char(sh.biz, 'YYMMDD') || '-' || lpad(seq::text, 3, '0');

  insert into public.orders(id, no, biz, shift_id, created_by, sub, disc, disc_by, vat, total, method, received, change_amt)
  values (oid, ono, sh.biz, sh.id, me, sub, disc, appr, vat, total, m, rcv, rcv - total);
  insert into public.order_items(order_id, product_id, name, price, qty, note) select oid, pid, name, price, qty, note from _it;
  insert into public.order_costs(order_id, cost, items) values (oid, round(cost, 2), citems);
  insert into public.shift_staff(shift_id, staff_id) values (sh.id, me) on conflict do nothing;

  for r in select ri.ingredient_id ing, sum(ri.qty * _it.qty) q from _it join public.recipe_items ri on ri.product_id = _it.pid group by ri.ingredient_id loop
    perform private.consume(r.ing, r.q, 'sale', oid);
  end loop;

  if disc > 0 then perform private.audit('discount', jsonb_build_object('no', ono, 'amount', disc, 'approved_by', private.staff_name(appr))); end if;

  if s.mail_sale then
    perform private.send_mail('بيع ' || ono || ' · ' || private.money(total) || ' · ' ||
      case m when 'cash' then 'كاش' when 'instapay' then 'إنستاباي' when 'visa' then 'فيزا' else 'محفظة إلكترونية' end,
      private.mail_wrap('عملية بيع جديدة', 'فاتورة ' || ono || ' · الكاشير: ' || private.staff_name(me),
        private.m_table((select string_agg(private.m_row(name || ' × ' || qty || case when note <> '' then ' (' || note || ')' else '' end, private.money(price * qty)), '') from _it) ||
          private.m_row('الخصم', private.money(disc) || coalesce(' · موافقة ' || private.staff_name(appr), '')) ||
          private.m_row('ضريبة القيمة المضافة', private.money(vat)) ||
          private.m_row('الإجمالي', private.money(total), true) ||
          private.m_row('تكلفة الطلب', private.money(cost)))));
  end if;

  return public.order_detail(oid);
end $$;

create or replace function public.order_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.orders; begin
  perform private.need('staff');
  select * into o from public.orders where id = p_id;
  if o.id is null or (o.created_by <> auth.uid() and not private.has_role('manager')) then raise exception 'الفاتورة مش موجودة'; end if;
  return to_jsonb(o) || jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('name', name, 'price', price, 'qty', qty, 'note', note) order by id) from public.order_items where order_id = o.id),
    'cashier', private.staff_name(o.created_by),
    'shift_type', (select type from public.shifts where id = o.shift_id));
end $$;

drop function if exists public.void_order(uuid,text,boolean,text,text);
create or replace function public.void_order(p_id uuid, p_reason text, p_restock boolean, p_user text default null, p_pw text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); who uuid; o public.orders; mv record;
begin
  if private.has_role('manager') then who := me; else who := private.verify_manager(p_user, p_pw); end if;
  if who is null then return jsonb_build_object('error', 'إلغاء الفاتورة محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into o from public.orders where id = p_id for update;
  if o.id is null then raise exception 'الفاتورة مش موجودة'; end if;
  if o.status = 'void' then raise exception 'الفاتورة ملغية بالفعل'; end if;
  update public.orders set status = 'void', void_by = who, void_at = now(), void_reason = trim(p_reason), restock = p_restock where id = p_id;
  if p_restock then
    for mv in select * from public.stock_moves where order_id = p_id and kind = 'sale' loop
      if mv.batch_id is not null then update public.batches set remaining = remaining - mv.qty where id = mv.batch_id; end if;
      update public.ingredients set stock = stock - mv.qty where id = mv.ingredient_id;
      insert into public.stock_moves(ingredient_id, batch_id, qty, kind, order_id, note, created_by) values (mv.ingredient_id, mv.batch_id, -mv.qty, 'void', p_id, 'إلغاء ' || o.no, who);
    end loop;
  end if;
  perform private.audit('void', jsonb_build_object('no', o.no, 'amount', o.total, 'reason', p_reason, 'restock', p_restock, 'approved_by', private.staff_name(who)));
  if (select mail_cash from public.settings where id = 1) then
    perform private.send_mail('⚠ إلغاء فاتورة ' || o.no || ' · ' || private.money(o.total),
      private.mail_wrap('تم إلغاء فاتورة', 'بواسطة ' || private.staff_name(who), private.m_table(
        private.m_row('رقم الفاتورة', o.no) || private.m_row('القيمة', private.money(o.total), true) ||
        private.m_row('الكاشير الأصلي', private.staff_name(o.created_by)) || private.m_row('السبب', p_reason) ||
        private.m_row('رجوع الخامات للمخزون', case when p_restock then 'نعم' else 'لا' end))));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- shifts & days
create or replace function public.open_shift(p_type text, p_cash numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); b date := public.biz_date(); v uuid;
begin
  if p_type not in ('m','e') then raise exception 'شيفت غير صحيح'; end if;
  if exists (select 1 from public.shifts where status = 'open') then raise exception 'في شيفت مفتوح بالفعل'; end if;
  if exists (select 1 from public.days where biz = b) then raise exception 'يوم % اتقفل بالفعل', b; end if;
  if exists (select 1 from public.shifts where biz = b and type = p_type) then raise exception 'الشيفت ده اتفتح قبل كده النهارده'; end if;
  insert into public.shifts(biz, type, opened_by, open_cash) values (b, p_type, me, coalesce(p_cash,0)) returning id into v;
  insert into public.shift_staff(shift_id, staff_id) values (v, me);
  perform private.audit('shift_open', jsonb_build_object('type', p_type, 'cash', p_cash));
  return jsonb_build_object('id', v);
end $$;

create or replace function private.shift_expected(p_shift uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select sh.open_cash
    + coalesce((select sum(total) from public.orders where shift_id = sh.id and status = 'paid' and method = 'cash'),0)
    - coalesce((select sum(amount) from public.cash_moves where shift_id = sh.id and from_drawer and kind in ('exp','wd')),0)
    + coalesce((select sum(amount) from public.cash_moves where shift_id = sh.id and kind = 'in'),0)
  from public.shifts sh where sh.id = p_shift
$$;

create or replace function public.shift_live() returns jsonb
language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  perform private.need('manager');
  sh := private.open_shift_row();
  if sh.id is null then return null; end if;
  return jsonb_build_object('shift', to_jsonb(sh), 'expected', private.shift_expected(sh.id), 'report', private.report(null, null, sh.id),
    'opened_by', private.staff_name(sh.opened_by),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', st.name, 'role', st.role, 'in', ss.joined_at)), '[]') from public.shift_staff ss join public.staff st on st.id = ss.staff_id where ss.shift_id = sh.id));
end $$;

create or replace function private.close_shift_core(p_shift uuid, p_counted numeric, p_counts jsonb, p_note text, p_auto boolean)
returns void language plpgsql security definer set search_path = public as $$
declare sh public.shifts; exp numeric; var numeric; k text; v text; d numeric; adj text := ''; r jsonb; i public.ingredients;
begin
  select * into sh from public.shifts where id = p_shift for update;
  if sh.id is null or sh.status <> 'open' then raise exception 'الشيفت مش مفتوح'; end if;
  for k, v in select * from jsonb_each_text(coalesce(p_counts,'{}')) loop
    select * into i from public.ingredients where id = k::uuid;
    d := v::numeric - i.stock;
    if abs(d) > 0.0001 then
      if d < 0 then perform private.consume(i.id, -d, 'adj', null, 'جرد تقفيل شيفت');
      else
        update public.ingredients set stock = stock + d where id = i.id;
        insert into public.stock_moves(ingredient_id, qty, kind, note, created_by) values (i.id, d, 'adj', 'جرد تقفيل شيفت', auth.uid());
      end if;
      adj := adj || private.m_row(i.name, 'السيستم ' || round(i.stock,2) || ' · الفعلي ' || v || ' · فرق ' || round(d,2));
    end if;
  end loop;
  exp := private.shift_expected(sh.id);
  var := case when p_counted is null then null else p_counted - exp end;
  update public.shifts set status = 'closed', closed_at = now(), closed_by = case when p_auto then null else auth.uid() end,
    auto_closed = p_auto, counted = p_counted, expected = exp, variance = var, note = coalesce(p_note,'') where id = sh.id;
  perform private.audit('shift_close', jsonb_build_object('type', sh.type, 'biz', sh.biz, 'variance', var, 'auto', p_auto));
  if (select mail_shift from public.settings where id = 1) then
    r := private.report(null, null, sh.id);
    perform private.send_mail(
      'تقفيل الشيفت ' || case sh.type when 'm' then 'الصباحي' else 'المسائي' end || ' · ' || sh.biz || ' · ' || private.money((r->>'gross')::numeric),
      private.mail_wrap('تقفيل الشيفت ' || case sh.type when 'm' then 'الصباحي (8ص–4م)' else 'المسائي (4م–1ص)' end,
        sh.biz || ' · فتحه ' || private.staff_name(sh.opened_by) || ' · قفله ' || case when p_auto then 'النظام تلقائيًا' else private.staff_name(auth.uid()) end,
        private.m_h('عدّ الدرج') || private.m_table(
          private.m_row('رصيد الفتح', private.money(sh.open_cash)) ||
          private.m_row('المتوقع في الدرج', private.money(exp), true) ||
          private.m_row('المعدود فعلًا', coalesce(private.money(p_counted), 'لم يتم العد (تقفيل تلقائي)'), true) ||
          private.m_row('العجز / الزيادة', coalesce(private.money(var), '—'), true)) ||
        private.report_html(r, case when adj <> '' then private.m_h('فروقات الجرد') || private.m_table(adj) else '' end ||
          case when coalesce(p_note,'') <> '' then private.m_h('ملاحظات') || '<p>' || private.esc(p_note) || '</p>' else '' end ||
          private.stock_alerts_html())));
  end if;
end $$;

create or replace function public.close_shift(p_shift uuid, p_counted numeric, p_counts jsonb default '{}', p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.need('manager');
  if p_counted is null then raise exception 'لازم تعدّ الدرج'; end if;
  perform private.close_shift_core(p_shift, p_counted, p_counts, p_note, false);
end $$;

create or replace function private.period_mail(p_kind text, p_from date, p_to date)
returns void language plpgsql security definer set search_path = public as $$
declare r jsonb; t text; key text := p_kind || '_' || p_to;
begin
  if exists (select 1 from public.report_flags where report_flags.key = period_mail.key) then return; end if;
  r := private.report(p_from, p_to);
  t := case p_kind when 'week' then 'التقرير الأسبوعي' else 'التقرير الشهري' end;
  perform private.send_mail(t || ' · ' || p_from || ' → ' || p_to || ' · مبيعات ' || private.money((r->>'gross')::numeric) || ' · صافي ' || private.money((r->>'np')::numeric),
    private.mail_wrap(t, p_from || ' → ' || p_to,
      private.m_h('المبيعات يوم بيوم') || private.m_table((select string_agg(private.m_row(x->>'biz', private.money((x->>'amt')::numeric) || ' · ' || (x->>'n') || ' طلب'), '') from jsonb_array_elements(r->'by_day') x)) ||
      private.report_html(r)));
  insert into public.report_flags(key) values (key);
end $$;

create or replace function private.close_day_core(p_biz date, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; r jsonb; dn text;
begin
  perform pg_advisory_xact_lock(hashtext('katf-day-' || p_biz::text));
  if exists (select 1 from public.days where biz = p_biz) then return jsonb_build_object('already', true); end if;
  for sh in select id from public.shifts where biz = p_biz and status = 'open' loop
    perform private.close_shift_core(sh.id, null, '{}', '', true);
  end loop;
  r := private.report(p_biz, p_biz);
  insert into public.days(biz, closed_by, auto, summary, emailed) values (p_biz, case when p_auto then null else auth.uid() end, p_auto, r, true);
  perform private.audit('day_close', jsonb_build_object('biz', p_biz, 'auto', p_auto));
  dn := (array['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'])[extract(dow from p_biz)::int + 1];
  perform private.send_mail('تقفيل يوم ' || p_biz || ' (' || dn || ') · مبيعات ' || private.money((r->>'gross')::numeric) || ' · صافي ' || private.money((r->>'np')::numeric),
    private.mail_wrap('تقفيل حساب اليوم', dn || ' ' || p_biz || case when p_auto then ' · تقفيل تلقائي 1:30' else '' end, private.report_html(r, private.stock_alerts_html())));
  if extract(dow from p_biz) = 5 then perform private.period_mail('week', p_biz - 6, p_biz); end if;
  if extract(day from p_biz + 1) = 1 then perform private.period_mail('month', date_trunc('month', p_biz)::date, p_biz); end if;
  return jsonb_build_object('ok', true, 'report', r);
end $$;

create or replace function public.close_day() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform private.need('manager');
  return private.close_day_core(public.biz_date(), false);
end $$;

-- بيشتغل كل 10 دقايق من pg_cron، وبيقفل اليوم بعد 1:30 بتوقيت القاهرة
create or replace function public.cron_tick() returns void
language plpgsql security definer set search_path = public as $$
declare loc timestamp := now() at time zone 'Africa/Cairo'; b date := public.biz_date();
begin
  if (extract(hour from loc) = 1 and extract(minute from loc) >= 30) or extract(hour from loc) between 2 and 5 then
    if not exists (select 1 from public.days where biz = b)
       and (exists (select 1 from public.orders where biz = b) or exists (select 1 from public.shifts where biz = b)) then
      perform private.close_day_core(b, true);
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- cash
create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); sh public.shifts := private.open_shift_row(); b date := coalesce(sh.biz, public.biz_date()); cat text;
begin
  if p_kind not in ('exp','wd','in') then raise exception 'نوع غير صحيح'; end if;
  if coalesce(p_amount,0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if coalesce(trim(p_note),'') = '' then raise exception 'اكتب البيان'; end if;
  cat := case p_kind when 'exp' then coalesce(nullif(trim(p_category),''),'أخرى') when 'wd' then 'مسحوبات طوارئ' else 'فلوس حي' end;
  insert into public.cash_moves(biz, shift_id, kind, category, amount, from_drawer, note, created_by)
  values (b, sh.id, p_kind, cat, p_amount, case when p_kind = 'exp' then p_from_drawer else true end, trim(p_note), me);
  perform private.audit(p_kind, jsonb_build_object('amount', p_amount, 'category', cat, 'note', p_note));
  if (select mail_cash from public.settings where id = 1) and p_kind in ('exp','wd') then
    perform private.send_mail(case when p_kind = 'wd' then '⚠ سحب نقدي · ' else 'مصروف · ' end || private.money(p_amount) || ' · ' || private.staff_name(me),
      private.mail_wrap(case when p_kind = 'wd' then 'سحب نقدي / مسحوبات طوارئ' else 'تسجيل مصروف' end, 'بواسطة ' || private.staff_name(me),
        private.m_table(private.m_row('المبلغ', private.money(p_amount), true) || private.m_row('البند', cat) || private.m_row('البيان', p_note) ||
          private.m_row('من الدرج', case when p_kind = 'wd' or p_from_drawer then 'نعم' else 'لا' end) ||
          private.m_row('الشيفت', case sh.type when 'm' then 'الصباحي' when 'e' then 'المسائي' else 'خارج الشيفت' end))));
  end if;
end $$;

-- ---------------------------------------------------------------- inventory & menu
create or replace function public.ing_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := nullif(p->>'id','')::uuid;
begin
  perform private.need('manager');
  if coalesce(trim(p->>'name'),'') = '' then raise exception 'اكتب اسم الخامة'; end if;
  if v is null then
    insert into public.ingredients(name, unit, min_qty, max_qty, unit_cost) values (trim(p->>'name'), p->>'unit', coalesce((p->>'min_qty')::numeric,0), coalesce((p->>'max_qty')::numeric,0), coalesce((p->>'unit_cost')::numeric,0)) returning id into v;
    perform private.audit('ing_add', jsonb_build_object('name', p->>'name'));
  else
    update public.ingredients set name = trim(p->>'name'), unit = p->>'unit', min_qty = coalesce((p->>'min_qty')::numeric,0), max_qty = coalesce((p->>'max_qty')::numeric,0),
      unit_cost = coalesce((p->>'unit_cost')::numeric, unit_cost), active = coalesce((p->>'active')::boolean, true) where id = v;
    perform private.audit('ing_edit', jsonb_build_object('name', p->>'name', 'unit_cost', p->>'unit_cost'));
  end if;
  return v;
end $$;

create or replace function public.batch_receive(p_ing uuid, p_qty numeric, p_cost numeric, p_prod date, p_exp date, p_supplier text, p_pay text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); i public.ingredients; bid uuid; base numeric;
begin
  select * into i from public.ingredients where id = p_ing for update;
  if i.id is null then raise exception 'الخامة مش موجودة'; end if;
  if coalesce(p_qty,0) <= 0 then raise exception 'الكمية لازم أكبر من صفر'; end if;
  if p_exp is not null and p_prod is not null and p_exp < p_prod then raise exception 'تاريخ الانتهاء قبل الإنتاج'; end if;
  insert into public.batches(ingredient_id, qty, remaining, cost, prod_date, exp_date, supplier, created_by)
  values (p_ing, p_qty, p_qty, coalesce(p_cost,0), p_prod, p_exp, coalesce(p_supplier,''), me) returning id into bid;
  insert into public.stock_moves(ingredient_id, batch_id, qty, kind, note, created_by) values (p_ing, bid, p_qty, 'receive', coalesce(p_supplier,''), me);
  base := greatest(i.stock, 0);
  update public.ingredients set stock = stock + p_qty,
    unit_cost = case when coalesce(p_cost,0) > 0 then round((base * i.unit_cost + p_cost) / (base + p_qty), 6) else unit_cost end
  where id = p_ing;
  perform private.audit('batch', jsonb_build_object('name', i.name, 'qty', p_qty, 'cost', p_cost, 'exp', p_exp));
  if coalesce(p_cost,0) > 0 and p_pay in ('cash','bank') then
    perform public.cash_add('exp', 'تكاليف خامات', p_cost, p_pay = 'cash', 'استلام ' || i.name || ' ' || p_qty || case when coalesce(p_supplier,'') <> '' then ' من ' || p_supplier else '' end);
  end if;
end $$;

create or replace function public.stock_adjust(p_ing uuid, p_mode text, p_qty numeric, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); i public.ingredients; d numeric;
begin
  if coalesce(trim(p_reason),'') = '' then raise exception 'اكتب السبب'; end if;
  select * into i from public.ingredients where id = p_ing for update;
  d := case when p_mode = 'waste' then -abs(p_qty) else p_qty - i.stock end;
  if d < 0 then perform private.consume(p_ing, -d, case when p_mode = 'waste' then 'waste' else 'adj' end, null, p_reason);
  elsif d > 0 then
    update public.ingredients set stock = stock + d where id = p_ing;
    insert into public.stock_moves(ingredient_id, qty, kind, note, created_by) values (p_ing, d, 'adj', p_reason, me);
  end if;
  perform private.audit(case when p_mode = 'waste' then 'waste' else 'adj' end, jsonb_build_object('name', i.name, 'diff', d, 'reason', p_reason, 'value', round(abs(d) * i.unit_cost, 2)));
end $$;

create or replace function public.inventory() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not private.has_role('manager') then null else coalesce(jsonb_agg(x order by x.name), '[]') end from (
    select i.*,
      (select min(exp_date) from public.batches b where b.ingredient_id = i.id and b.remaining > 0) next_exp,
      (select coalesce(-sum(qty),0) from public.stock_moves m where m.ingredient_id = i.id and m.kind = 'sale' and m.created_at > now() - interval '7 days') used7,
      (select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]') from (select * from public.batches b where b.ingredient_id = i.id order by created_at desc limit 30) b) batches
    from public.ingredients i where i.active) x
$$;

create or replace function public.product_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := nullif(p->>'id','')::uuid; old numeric; r jsonb;
begin
  perform private.need('manager');
  if coalesce(trim(p->>'name'),'') = '' then raise exception 'اكتب اسم الصنف'; end if;
  if coalesce((p->>'price')::numeric, -1) < 0 then raise exception 'السعر غير صحيح'; end if;
  if v is null then
    insert into public.products(name, cat, price, active, sort) values (trim(p->>'name'), coalesce(nullif(trim(p->>'cat'),''),'أخرى'), (p->>'price')::numeric, coalesce((p->>'active')::boolean, true),
      coalesce((p->>'sort')::int, (select coalesce(max(sort),0) + 1 from public.products))) returning id into v;
    perform private.audit('product_add', jsonb_build_object('name', p->>'name', 'price', p->>'price'));
  else
    select price into old from public.products where id = v;
    update public.products set name = trim(p->>'name'), cat = coalesce(nullif(trim(p->>'cat'),''),'أخرى'), price = (p->>'price')::numeric, active = coalesce((p->>'active')::boolean, true) where id = v;
    perform private.audit('product_edit', jsonb_build_object('name', p->>'name', 'old_price', old, 'price', p->>'price'));
  end if;
  if p ? 'recipe' then
    delete from public.recipe_items where product_id = v;
    for r in select * from jsonb_array_elements(p->'recipe') loop
      if coalesce((r->>'qty')::numeric,0) > 0 then
        insert into public.recipe_items(product_id, ingredient_id, qty) values (v, (r->>'ing')::uuid, (r->>'qty')::numeric)
        on conflict (product_id, ingredient_id) do update set qty = recipe_items.qty + excluded.qty;
      end if;
    end loop;
  end if;
  return v;
end $$;

create or replace function public.menu_costs() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not private.has_role('manager') then null else coalesce(jsonb_object_agg(p.id, jsonb_build_object(
    'cost', (select coalesce(sum(ri.qty * i.unit_cost),0) from public.recipe_items ri join public.ingredients i on i.id = ri.ingredient_id where ri.product_id = p.id),
    'recipe', (select coalesce(jsonb_agg(jsonb_build_object('ing', ri.ingredient_id, 'qty', ri.qty)), '[]') from public.recipe_items ri where ri.product_id = p.id))), '{}') end
  from public.products p
$$;

-- ---------------------------------------------------------------- owner
create or replace function public.report(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin perform private.need('owner'); return private.report(p_from, p_to); end $$;

create or replace function public.report_email(p_from date, p_to date) returns void
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform private.need('owner');
  r := private.report(p_from, p_to);
  perform private.send_mail('تقرير ' || p_from || ' → ' || p_to || ' · مبيعات ' || private.money((r->>'gross')::numeric) || ' · صافي ' || private.money((r->>'np')::numeric),
    private.mail_wrap('تقرير الفترة', p_from || ' → ' || p_to, private.report_html(r)));
end $$;

create or replace function public.settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need('owner');
  update public.settings set
    owner_email = coalesce(nullif(trim(p->>'owner_email'),''), owner_email),
    mail_sale = coalesce((p->>'mail_sale')::boolean, mail_sale), mail_cash = coalesce((p->>'mail_cash')::boolean, mail_cash), mail_shift = coalesce((p->>'mail_shift')::boolean, mail_shift),
    vat = coalesce((p->>'vat')::numeric, vat), vat_incl = coalesce((p->>'vat_incl')::boolean, vat_incl), inc_tax = coalesce((p->>'inc_tax')::numeric, inc_tax),
    addr = coalesce(p->>'addr', addr), phone = coalesce(p->>'phone', phone), tax_no = coalesce(p->>'tax_no', tax_no), footer = coalesce(p->>'footer', footer),
    copies = coalesce((p->>'copies')::int, copies), idle_min = coalesce((p->>'idle_min')::int, idle_min), updated_at = now()
  where id = 1;
  perform private.audit('settings', p);
end $$;

create or replace function public.set_mail_key(p_key text, p_from text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need('owner');
  update private.secrets set resend_key = nullif(trim(p_key),''), mail_from = coalesce(nullif(trim(p_from),''), mail_from) where id = 1;
  perform private.audit('mail_key', '{}');
end $$;

create or replace function public.mail_test() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need('owner');
  perform private.send_mail('رسالة تجريبية من نظام كاشير كتف', private.mail_wrap('الإيميل شغال ✓', 'لو الرسالة دي وصلتك، يبقى التقارير هتوصلك أوتوماتيك.', ''));
end $$;

create or replace function public.dashboard() returns jsonb
language plpgsql security definer set search_path = public as $$
declare b date := public.biz_date();
begin
  perform private.need('owner');
  return jsonb_build_object('biz', b, 'report', private.report(b, b), 'live', public.shift_live(),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'stock', i.stock, 'min', i.min_qty,
                'exp', (select min(exp_date) from public.batches x where x.ingredient_id = i.id and x.remaining > 0))), '[]')
               from public.ingredients i where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches x where x.ingredient_id = i.id and x.remaining > 0 and x.exp_date <= b + 7))),
    'recent', (select coalesce(jsonb_agg(x), '[]') from (select a.at, a.action, a.details, private.staff_name(a.by) who from public.audit_log a
               where a.action in ('void','wd','exp','discount','approve_fail','waste','adj','product_edit','drawer','staff_edit') order by a.at desc limit 15) x),
    'mail', (select coalesce(jsonb_agg(x), '[]') from (select at, subject, status from public.mail_log order by at desc limit 5) x));
end $$;

-- ---------------------------------------------------------------- security
alter table public.settings enable row level security;
alter table public.staff enable row level security;
alter table public.products enable row level security;
alter table public.ingredients enable row level security;
alter table public.recipe_items enable row level security;
alter table public.batches enable row level security;
alter table public.shifts enable row level security;
alter table public.shift_staff enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_costs enable row level security;
alter table public.stock_moves enable row level security;
alter table public.cash_moves enable row level security;
alter table public.days enable row level security;
alter table public.report_flags enable row level security;
alter table public.audit_log enable row level security;
alter table public.mail_log enable row level security;

do $$ declare t text; p record; begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' and policyname like 'katf_%' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- القراءة فقط بالأدوار؛ مفيش أي سياسة كتابة: كل الكتابة من خلال الدوال اللي بتتحقق من الصلاحية
create policy katf_settings on public.settings for select to authenticated using (private.has_role('staff'));
create policy katf_staff on public.staff for select to authenticated using (private.has_role('staff'));
create policy katf_products on public.products for select to authenticated using (private.has_role('staff'));
create policy katf_shifts on public.shifts for select to authenticated using (private.has_role('staff'));
create policy katf_shift_staff on public.shift_staff for select to authenticated using (private.has_role('staff'));
create policy katf_orders on public.orders for select to authenticated using (created_by = auth.uid() or private.has_role('manager'));
create policy katf_order_items on public.order_items for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and (o.created_by = auth.uid() or private.has_role('manager'))));
create policy katf_ingredients on public.ingredients for select to authenticated using (private.has_role('manager'));
create policy katf_recipe on public.recipe_items for select to authenticated using (private.has_role('manager'));
create policy katf_batches on public.batches for select to authenticated using (private.has_role('manager'));
create policy katf_stock_moves on public.stock_moves for select to authenticated using (private.has_role('manager'));
create policy katf_cash on public.cash_moves for select to authenticated using (private.has_role('manager'));
create policy katf_order_costs on public.order_costs for select to authenticated using (private.has_role('owner'));
create policy katf_days on public.days for select to authenticated using (private.has_role('owner'));
create policy katf_audit on public.audit_log for select to authenticated using (private.has_role('owner'));
create policy katf_mail on public.mail_log for select to authenticated using (private.has_role('owner'));

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.has_role(text), private.my_role() to authenticated;
grant execute on function public.setup_status(), public.bootstrap(text,text,text,text,text,text) to anon, authenticated;
grant execute on function public.biz_date(timestamptz), public.whoami(), public.log_event(text,jsonb), public.create_order(jsonb), public.order_detail(uuid),
  public.void_order(uuid,text,boolean,text,text), public.open_shift(text,numeric), public.shift_live(), public.close_shift(uuid,numeric,jsonb,text),
  public.close_day(), public.cash_add(text,text,numeric,boolean,text), public.ing_save(jsonb), public.batch_receive(uuid,numeric,numeric,date,date,text,text),
  public.stock_adjust(uuid,text,numeric,text), public.inventory(), public.product_save(jsonb), public.menu_costs(), public.report(date,date),
  public.report_email(date,date), public.settings_save(jsonb), public.set_mail_key(text,text), public.mail_test(), public.dashboard(),
  public.staff_save(uuid,text,text,text,text,boolean) to authenticated;
-- cron_tick مش متاحة لأي مستخدم، بس لـ pg_cron

-- ---------------------------------------------------------------- menu (katf.coffee)
insert into public.products(name,cat,price,active,sort) select * from (values
('قهوة تركي سنجل','قهوة تركي',60,true,1),
('قهوة تركي دبل','قهوة تركي',80,true,2),
('قهوة تركي بالحبهان سنجل','قهوة تركي',65,true,3),
('قهوة تركي بالحبهان دبل','قهوة تركي',85,true,4),
('قهوة فرنسي','قهوة تركي',90,true,5),
('قهوة بالبندق','قهوة تركي',100,true,6),
('قهوة نوتيلا','قهوة تركي',110,true,7),
('نسكافيه','قهوة تركي',100,true,8),
('موكا داكنة بالبندق مثلجة','قهوة مثلجة',160,true,9),
('آيس لاتيه','قهوة مثلجة',110,true,10),
('موكا بيضاء باللوز مثلجة','قهوة مثلجة',160,true,11),
('آيس أمريكانو','قهوة مثلجة',100,true,12),
('آيس كراميل ماكياتو','قهوة مثلجة',165,true,13),
('لاتيه كتف كريمي كلاود','قهوة مثلجة',160,true,14),
('لاتيه مثلج بالعسل والقرفة','قهوة مثلجة',150,true,15),
('آيس شيكن كريمي كراميل','قهوة مثلجة',160,true,16),
('آيس سبانيش لاتيه','قهوة مثلجة',150,true,17),
('فرابيه لاتيه','فرابيه',120,false,18),
('فرابيه سبانيش لاتيه','فرابيه',150,false,19),
('فرابيه كراميل مملح','فرابيه',150,false,20),
('فرابيه لاتيه موكا بالبندق','فرابيه',150,false,21),
('فرابيه لاتيه موكا باللوز','فرابيه',150,false,22),
('بيكولو','قهوة ساخنة',90,true,23),
('إسبريسو دبل','قهوة ساخنة',85,true,24),
('ماكياتو','قهوة ساخنة',90,true,25),
('كورتادو','قهوة ساخنة',100,true,26),
('كابتشينو','قهوة ساخنة',110,true,27),
('فلات وايت','قهوة ساخنة',120,true,28),
('لاتيه','قهوة ساخنة',100,true,29),
('أمريكانو','قهوة ساخنة',100,true,30),
('ماتشا استوائية بالفاكهة والصودا','ماتشا مثلجة',200,true,31),
('ماتشا لاتيه مثلجة','ماتشا مثلجة',140,true,32),
('ماتشا لاتيه بالعسل مثلجة','ماتشا مثلجة',150,true,33),
('ماتشا لاتيه بالفراولة','ماتشا مثلجة',175,true,34),
('بلو سبانيش ماتشا','ماتشا مثلجة',175,true,35),
('موهيتو كلاسيك','موهيتو',100,true,36),
('موهيتو فراولة','موهيتو',135,true,37),
('موهيتو باشن فروت','موهيتو',135,true,38),
('موهيتو بطيخ','موهيتو',135,true,39),
('موهيتو توت أزرق','موهيتو',135,true,40),
('موهيتو بيناكولادا','موهيتو',150,true,41),
('هوت شوكليت','مشروبات ساخنة مميزة',110,true,42),
('لاتيه كراميل مملح','مشروبات ساخنة مميزة',150,true,43),
('لاتيه موكا داكنة بالبندق','مشروبات ساخنة مميزة',155,true,44),
('لاتيه موكا بيضاء باللوز','مشروبات ساخنة مميزة',155,true,45),
('كراميل ماكياتو','مشروبات ساخنة مميزة',165,true,46),
('لاتيه بالعسل والقرفة','مشروبات ساخنة مميزة',150,true,47),
('ماروكينو','مشروبات ساخنة مميزة',100,true,48),
('سبانيش لاتيه','مشروبات ساخنة مميزة',145,true,49),
('إسبريسو أفوكادو','مشروبات ساخنة مميزة',110,true,50),
('آيس تي خوخ','آيس تي',110,true,51),
('آيس تي فراولة','آيس تي',135,true,52),
('سمر رش آيس تي','آيس تي',135,true,53),
('عصير مانجو','عصائر فريش',100,true,54),
('عصير بطيخ','عصائر فريش',100,true,55),
('عصير فراولة','عصائر فريش',100,true,56),
('عصير جوافة','عصائر فريش',100,true,57),
('ليمون بالنعناع','عصائر فريش',100,true,58),
('شاي','مشروبات ساخنة وأعشاب',50,true,59),
('شاي فليفر','مشروبات ساخنة وأعشاب',60,true,60),
('سايدر تفاح ساخن','مشروبات ساخنة وأعشاب',90,true,61),
('سايدر أناناس ساخن','مشروبات ساخنة وأعشاب',95,true,62),
('ميلك شيك شوكولاتة','ميلك شيك',150,false,63),
('ميلك شيك فراولة','ميلك شيك',165,false,64),
('ميلك شيك مانجو','ميلك شيك',165,false,65),
('ميلك شيك توت أزرق','ميلك شيك',165,false,66),
('ميلك شيك فانيليا','ميلك شيك',150,false,67),
('ميلك شيك أوريو','ميلك شيك',175,false,68),
('ماتشا لاتيه ساخنة','ماتشا ساخنة',135,true,69),
('ماتشا لاتيه بالعسل ساخنة','ماتشا ساخنة',145,true,70),
('سبانيش ماتشا لاتيه','ماتشا ساخنة',170,true,71),
('بن يمني','قهوة مختصة',380,true,72),
('V60 إثيوبي هامبيلا','قهوة مختصة',275,true,73),
('V60 كولومبي','قهوة مختصة',200,true,74),
('ريد بول','مشروبات غازية ومياه',95,true,75),
('مياه','مشروبات غازية ومياه',25,true,76),
('شوت إسبريسو إضافي سنجل','إضافات',40,true,77),
('شوت إسبريسو إضافي دبل','إضافات',45,true,78),
('حليب إضافي','إضافات',40,true,79),
('صوص / توبينج','إضافات',50,true,80),
('سيرب','إضافات',50,true,81),
('كريمة مخفوقة','إضافات',35,true,82),
('آيس كريم','إضافات',35,true,83),
('كوكيز أمريكان','حلويات',120,true,84),
('سينابون رول','حلويات',145,true,85),
('براونيز بريميوم','حلويات',135,true,86),
('مولتن كيك','حلويات',150,true,87),
('سان سيباستيان تشيز كيك','حلويات',150,true,88),
('تيراميسو','حلويات',120,true,89),
('كرواسون بصوص من اختيارك','حلويات',100,true,90),
('بان سويس','حلويات',120,true,91),
('كرواسون سادة','مخبوزات وساندوتشات',80,true,92),
('كرواسون تركي بالجبنة','مخبوزات وساندوتشات',135,true,93),
('سندوتش تريبل تشيز','مخبوزات وساندوتشات',150,true,94),
('سندوتش دجاج بالمشروم','مخبوزات وساندوتشات',150,true,95),
('سندوتش دجاج مشوي حار','مخبوزات وساندوتشات',150,true,96),
('سندوتش روست بيف مدخن','مخبوزات وساندوتشات',150,true,97),
('سندوتش تشكن تندوري','مخبوزات وساندوتشات',150,true,98)) v(name,cat,price,active,sort) where not exists (select 1 from public.products);

-- ---------------------------------------------------------------- auto close every 10 minutes
do $$ begin
  if exists (select 1 from cron.job where jobname = 'katf-auto-close') then perform cron.unschedule('katf-auto-close'); end if;
end $$;
select cron.schedule('katf-auto-close', '*/10 * * * *', 'select public.cron_tick()');

-- ---------------------------------------------------------------- hardening
alter function public.biz_date(timestamptz) set search_path = public;
alter function private.esc(text) set search_path = public;
alter function private.money(numeric) set search_path = public;
alter function private.mail_wrap(text,text,text) set search_path = public;
alter function private.m_row(text,text,boolean) set search_path = public;
alter function private.m_h(text) set search_path = public;
alter function private.m_table(text) set search_path = public;
alter function private.report_html(jsonb,text) set search_path = public;
drop policy if exists katf_flags on public.report_flags;
create policy katf_flags on public.report_flags for select to authenticated using (private.has_role('owner'));

-- قفل التسجيل العام: أي حساب جديد لازم يتعمل من جوه النظام (المالك) بس
create or replace function private.block_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('katf.allow_user', true), '') <> '1' then
    raise exception 'التسجيل مقفول. الحسابات بتتعمل من جوه نظام كتف بس';
  end if;
  return new;
end $$;
drop trigger if exists katf_block_signup on auth.users;
create trigger katf_block_signup before insert on auth.users for each row execute function private.block_signup();
revoke execute on function private.block_signup() from public, anon, authenticated;
create or replace function private.report(p_from date, p_to date, p_shift uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  s public.settings; r jsonb; gross numeric; vat numeric; cost numeric; expt numeric; net numeric; gp numeric; op numeric; it numeric; shrink numeric; purch numeric;
begin
  select * into s from public.settings where id = 1;
  drop table if exists _o;
  create temp table _o(id uuid, total numeric, disc numeric, vat numeric, method text, created_by uuid, status text, void_by uuid, biz date, created_at timestamptz, shift_id uuid) on commit drop;
  insert into _o select o.id, o.total, o.disc, o.vat, o.method, o.created_by, o.status, o.void_by, o.biz, o.created_at, o.shift_id from public.orders o
   where (p_shift is not null and o.shift_id = p_shift) or (p_shift is null and o.biz between p_from and p_to);
  drop table if exists _c;
  create temp table _c(kind text, category text, amount numeric, from_drawer boolean, created_by uuid, pay_method text) on commit drop;
  insert into _c select c.kind, c.category, c.amount, c.from_drawer, c.created_by, c.pay_method from public.cash_moves c
   where (p_shift is not null and c.shift_id = p_shift) or (p_shift is null and c.biz between p_from and p_to);

  select coalesce(sum(total),0), coalesce(sum(vat),0) into gross, vat from _o where status = 'paid';
  select coalesce(sum(oc.cost),0) into cost from _o join public.order_costs oc on oc.order_id = _o.id where _o.status = 'paid';
  -- مشتريات الخامات بتدخل المخزون، وتكلفتها بتظهر في تكلفة البضاعة المباعة لما تتباع (مش مصروف مرتين)
  select coalesce(sum(amount),0) into expt from _c where kind = 'exp' and category <> 'تكاليف خامات';
  select coalesce(sum(amount),0) into purch from _c where kind = 'exp' and category = 'تكاليف خامات';
  -- الهالك وعجز الجرد بقيمة التكلفة
  select coalesce(sum(-m.qty * i.unit_cost),0) into shrink from public.stock_moves m join public.ingredients i on i.id = m.ingredient_id
   where m.kind in ('waste','adj') and m.qty < 0 and p_shift is null and public.biz_date(m.created_at) between p_from and p_to;
  net := gross - vat; gp := net - cost; op := round(gp - expt - shrink, 2);
  it := case when op > 0 then round(op * s.inc_tax / 100, 2) else 0 end;

  r := jsonb_build_object(
    'from', p_from, 'to', p_to, 'shift', p_shift,
    'n', (select count(*) from _o where status = 'paid'),
    'gross', gross, 'vat', vat, 'net', net, 'cost', cost, 'gp', gp,
    'disc', (select coalesce(sum(disc),0) from _o where status = 'paid'),
    'exp_total', expt, 'purchases', purch, 'shrink', round(shrink,2), 'op', op, 'inc_tax_rate', s.inc_tax, 'vat_rate', s.vat, 'inc_tax', it, 'np', op - it,
    'avg', case when (select count(*) from _o where status='paid') > 0 then round(gross / (select count(*) from _o where status='paid'), 2) else 0 end,
    'void_n', (select count(*) from _o where status = 'void'),
    'void_amt', (select coalesce(sum(total),0) from _o where status = 'void'),
    'pay', (select jsonb_object_agg(m, jsonb_build_object('amt', coalesce(a,0), 'n', coalesce(n,0)))
            from (select m, (select sum(total) from _o where method = m and status='paid') a,
                            (select count(*) from _o where method = m and status='paid') n
                  from unnest(array['cash','instapay','visa','wallet']) m) x),
    'exp', (select coalesce(jsonb_object_agg(category, amt), '{}') from (select category, sum(amount) amt from _c where kind = 'exp' and category <> 'تكاليف خامات' group by category) x),
    'exp_cash', (select coalesce(sum(amount),0) from _c where kind = 'exp' and from_drawer),
    'wd', (select coalesce(sum(amount),0) from _c where kind = 'wd'),
    'cin', (select coalesce(sum(amount),0) from _c where kind = 'in'),
    'items', (select coalesce(jsonb_agg(x order by x.amt desc), '[]') from (
               select oi.name, sum(oi.qty) q, sum(oi.qty * oi.price) amt,
                      coalesce(sum(oi.qty * (select (e->>'cost')::numeric from jsonb_array_elements(oc.items) e where e->>'pid' = oi.product_id::text limit 1)),0) cost
               from public.order_items oi join _o on _o.id = oi.order_id and _o.status = 'paid'
               left join public.order_costs oc on oc.order_id = oi.order_id
               group by oi.name) x),
    'staff', (select coalesce(jsonb_agg(x order by x.sales desc), '[]') from (
               select st.id, st.name, st.role,
                 (select count(*) from _o where created_by = st.id and status = 'paid') n,
                 (select coalesce(sum(total),0) from _o where created_by = st.id and status = 'paid') sales,
                 (select coalesce(sum(disc),0) from _o where created_by = st.id and status = 'paid') disc,
                 (select count(*) from _o where void_by = st.id) voids,
                 (select coalesce(sum(amount),0) from _c where created_by = st.id and kind = 'wd') wd,
                 (select coalesce(sum(amount),0) from _c where created_by = st.id and kind = 'exp') exp
               from public.staff st
               where exists (select 1 from _o where created_by = st.id or void_by = st.id)
                  or exists (select 1 from _c where created_by = st.id)
                  or exists (select 1 from public.shift_staff ss join public.shifts sh on sh.id = ss.shift_id
                             where ss.staff_id = st.id and ((p_shift is not null and sh.id = p_shift) or (p_shift is null and sh.biz between p_from and p_to)))) x),
    'shifts', (select coalesce(jsonb_agg(x order by x.biz, x.type), '[]') from (
               select sh.id, sh.biz, sh.type, sh.status, sh.open_cash, sh.counted, sh.expected, sh.variance, sh.auto_closed,
                      sh.opened_at, sh.closed_at, private.staff_name(sh.opened_by) opened_by,
                      (select coalesce(jsonb_agg(private.staff_name(ss.staff_id)), '[]') from public.shift_staff ss where ss.shift_id = sh.id) people,
                      (select coalesce(sum(total),0) from public.orders o where o.shift_id = sh.id and o.status = 'paid') gross
               from public.shifts sh where (p_shift is not null and sh.id = p_shift) or (p_shift is null and sh.biz between p_from and p_to)) x),
    'by_day', (select coalesce(jsonb_agg(x order by x.biz), '[]') from (select biz, sum(total) amt, count(*) n from _o where status = 'paid' group by biz) x),
    'by_hour', (select coalesce(jsonb_agg(x order by x.h), '[]') from (select extract(hour from created_at at time zone 'Africa/Cairo')::int h, sum(total) amt, count(*) n from _o where status = 'paid' group by 1) x),
    'exp_all', (select coalesce(sum(amount),0) from _c where kind = 'exp'),
    'exp_pay', (select jsonb_object_agg(m, coalesce((select sum(amount) from _c where kind = 'exp' and pay_method = m),0)) from unnest(array['drawer','instapay','vodafone','outside']) m),
    'exp_cat_all', (select coalesce(jsonb_object_agg(category, amt), '{}') from (select category, sum(amount) amt from _c where kind = 'exp' group by category) x)
  );
  return r;
end $$;

-- =====================================================================
-- كتف · الإصدار 2: طرق دفع المصروف، تقفيل الحسابات، تقارير الشيفتات التلقائية، إيميل احترافي
-- =====================================================================

-- طريقة دفع المصروف: من الخزنة (الدرج) / إنستاباي / فودافون كاش / كاش من بره الخزنة
alter table public.cash_moves add column if not exists pay_method text not null default 'drawer';
update public.cash_moves set pay_method = 'outside' where not from_drawer and pay_method = 'drawer';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cash_moves_pay_method_chk') then
    alter table public.cash_moves add constraint cash_moves_pay_method_chk check (pay_method in ('drawer','instapay','vodafone','outside'));
  end if;
end $$;

drop function if exists public.cash_add(text, text, numeric, boolean, text);
create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean default true, p_note text default '', p_pay text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); sh public.shifts := private.open_shift_row(); b date := coalesce(sh.biz, public.biz_date()); cat text; pm text;
begin
  if p_kind not in ('exp','wd','in') then raise exception 'نوع غير صحيح'; end if;
  if coalesce(p_amount,0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if coalesce(trim(p_note),'') = '' then raise exception 'اكتب البيان'; end if;
  pm := case when p_kind <> 'exp' then 'drawer'
             when p_pay in ('drawer','instapay','vodafone','outside') then p_pay
             when coalesce(p_from_drawer, true) then 'drawer' else 'outside' end;
  cat := case p_kind when 'exp' then coalesce(nullif(trim(p_category),''),'أخرى') when 'wd' then 'مسحوبات طوارئ' else 'فلوس حي' end;
  insert into public.cash_moves(biz, shift_id, kind, category, amount, from_drawer, pay_method, note, created_by)
  values (b, sh.id, p_kind, cat, p_amount, pm = 'drawer', pm, trim(p_note), me);
  perform private.audit(p_kind, jsonb_build_object('amount', p_amount, 'category', cat, 'note', p_note, 'pay', pm));
  if (select mail_cash from public.settings where id = 1) and p_kind in ('exp','wd') then
    perform private.send_mail(case when p_kind = 'wd' then '⚠ سحب نقدي · ' else 'مصروف · ' end || private.money(p_amount) || ' · ' || private.staff_name(me),
      private.mail_wrap(case when p_kind = 'wd' then 'سحب نقدي / مسحوبات طوارئ' else 'تسجيل مصروف' end, 'بواسطة ' || private.staff_name(me),
        private.m_table(private.m_row('المبلغ', private.money(p_amount), true) || private.m_row('البند', cat) || private.m_row('البيان', p_note) ||
          private.m_row('طريقة الدفع', private.pay_name(pm)) ||
          private.m_row('الشيفت', case sh.type when 'm' then 'الصباحي' when 'e' then 'المسائي' else 'خارج الشيفت' end))));
  end if;
end $$;
grant execute on function public.cash_add(text, text, numeric, boolean, text, text) to authenticated;

create or replace function private.pay_name(p text) returns text language sql immutable as $$
  select case p when 'drawer' then 'من الخزنة (درج الكاشير)' when 'instapay' then 'إنستاباي' when 'vodafone' then 'فودافون كاش'
    when 'outside' then 'كاش من بره الخزنة' when 'cash' then 'كاش' when 'visa' then 'فيزا' when 'wallet' then 'محفظة إلكترونية' else coalesce(p,'') end
$$;

-- استلام الخامات: طريقة الدفع بقت نفس طرق دفع المصروف
create or replace function public.batch_receive(p_ing uuid, p_qty numeric, p_cost numeric, p_prod date, p_exp date, p_supplier text, p_pay text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); i public.ingredients; bid uuid; base numeric; pm text;
begin
  select * into i from public.ingredients where id = p_ing for update;
  if i.id is null then raise exception 'الخامة مش موجودة'; end if;
  if coalesce(p_qty,0) <= 0 then raise exception 'الكمية لازم أكبر من صفر'; end if;
  if p_exp is not null and p_prod is not null and p_exp < p_prod then raise exception 'تاريخ الانتهاء قبل الإنتاج'; end if;
  insert into public.batches(ingredient_id, qty, remaining, cost, prod_date, exp_date, supplier, created_by)
  values (p_ing, p_qty, p_qty, coalesce(p_cost,0), p_prod, p_exp, coalesce(p_supplier,''), me) returning id into bid;
  insert into public.stock_moves(ingredient_id, batch_id, qty, kind, note, created_by) values (p_ing, bid, p_qty, 'receive', coalesce(p_supplier,''), me);
  base := greatest(i.stock, 0);
  update public.ingredients set stock = stock + p_qty,
    unit_cost = case when coalesce(p_cost,0) > 0 then round((base * i.unit_cost + p_cost) / (base + p_qty), 6) else unit_cost end
  where id = p_ing;
  perform private.audit('batch', jsonb_build_object('name', i.name, 'qty', p_qty, 'cost', p_cost, 'exp', p_exp));
  pm := case p_pay when 'cash' then 'drawer' when 'bank' then 'outside' else p_pay end;
  if coalesce(p_cost,0) > 0 and pm in ('drawer','instapay','vodafone','outside') then
    perform public.cash_add('exp', 'تكاليف خامات', p_cost, pm = 'drawer',
      'استلام ' || i.name || ' ' || p_qty || case when coalesce(p_supplier,'') <> '' then ' من ' || p_supplier else '' end, pm);
  end if;
end $$;

-- ---------------------------------------------------------------- تصميم الإيميل
create or replace function private.mail_wrap(p_title text, p_sub text, p_body text)
returns text language sql stable as $$
  select '<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;padding:0;background:#ECE5D6">'
  || '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#ECE5D6;padding:26px 12px;color:#2B2F26">'
  || '<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;margin:auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #DDD3BF">'
  || '<tr><td style="background:#4B5442;padding:26px 28px 22px;border-bottom:4px solid #D6C29A">'
  ||   '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
  ||   '<td style="vertical-align:middle"><div style="font-size:11px;letter-spacing:4px;color:#B89B6A;font-family:Arial,sans-serif">KATF · SPECIALTY CAFÉ</div>'
  ||   '<div style="font-size:22px;font-weight:bold;color:#F3EADA;margin-top:6px">'||private.esc(p_title)||'</div>'
  ||   '<div style="font-size:13px;color:#D6C29A;margin-top:4px">'||private.esc(p_sub)||'</div></td>'
  ||   '<td width="74" style="vertical-align:middle;text-align:left"><img src="https://katf-pos.github.io/assets/katf-logo.jpg" width="66" height="66" alt="كتف" style="display:block;border-radius:50%;border:2px solid #D6C29A"></td>'
  ||   '</tr></table></td></tr>'
  || '<tr><td style="padding:22px 26px 8px">'||coalesce(p_body,'')||'</td></tr>'
  || '<tr><td style="background:#F6F1E7;border-top:1px solid #E6DCC8;padding:14px 26px;font-size:11px;color:#6B7260;line-height:1.8">'
  ||   'تقرير آلي من نظام كتف · اتبعت '||to_char(now() at time zone 'Africa/Cairo','YYYY-MM-DD · HH24:MI')||' بتوقيت القاهرة'
  ||   '<br>الأرقام دي من السيستم مباشرة. ضريبة الدخل تقديرية للمتابعة، والإقرار الرسمي مع المحاسب.</td></tr>'
  || '</table></div></body></html>'
$$;

create or replace function private.m_h(t text) returns text language sql immutable as $$
  select '<div style="margin:22px 0 10px;font-size:15px;font-weight:bold;color:#3A4134">'
    || '<span style="display:inline-block;width:4px;height:16px;background:#D6C29A;border-radius:2px;vertical-align:-3px;margin-left:8px"></span>'||private.esc(t)||'</div>'
$$;
create or replace function private.m_table(rows text) returns text language sql immutable as $$
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin-bottom:6px;border:1px solid #EDE4D3;border-radius:10px">'||coalesce(rows,'')||'</table>'
$$;
create or replace function private.m_row(a text, b text, bold boolean default false)
returns text language sql immutable as $$
  select '<tr><td style="padding:9px 12px;border-bottom:1px solid #F0E9DB;color:'||case when bold then '#2B2F26;font-weight:bold' else '#5E6650' end||'">'||private.esc(a)
   ||'</td><td style="padding:9px 12px;border-bottom:1px solid #F0E9DB;text-align:left;white-space:nowrap;'
   ||case when bold then 'font-weight:bold;color:#3A4134' else 'color:#2B2F26' end||'">'||private.esc(b)||'</td></tr>'
$$;
-- سطر إجمالي مميز (صافي الربح)
create or replace function private.m_total(a text, b text) returns text language sql immutable as $$
  select '<tr><td style="padding:11px 12px;background:#4B5442;color:#F3EADA;font-weight:bold">'||private.esc(a)
   ||'</td><td style="padding:11px 12px;background:#4B5442;color:#D6C29A;font-weight:bold;text-align:left;white-space:nowrap;font-size:16px">'||private.esc(b)||'</td></tr>'
$$;
-- مربعات الأرقام الرئيسية
create or replace function private.m_tiles(items jsonb) returns text language sql immutable as $$
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="6" style="margin:0 -6px 4px"><tr>'
   || string_agg('<td width="25%" style="vertical-align:top;background:'||case when (x->>'dark')::boolean then '#4B5442' else '#F6F1E7' end
        ||';border-radius:12px;padding:12px 12px 13px;border:1px solid '||case when (x->>'dark')::boolean then '#4B5442' else '#E6DCC8' end||'">'
        ||'<div style="font-size:11px;color:'||case when (x->>'dark')::boolean then '#D6C29A' else '#6B7260' end||'">'||private.esc(x->>'l')||'</div>'
        ||'<div style="font-size:17px;font-weight:bold;margin-top:5px;white-space:nowrap;color:'||case when (x->>'dark')::boolean then '#FFFFFF' else '#3A4134' end||'">'||private.esc(x->>'v')||'</div>'
        ||coalesce('<div style="font-size:11px;margin-top:3px;color:'||case when (x->>'dark')::boolean then '#E6D7B8' else '#8A9A6E' end||'">'||private.esc(x->>'s')||'</div>','')
        ||'</td>', '')
   || '</tr></table>'
  from jsonb_array_elements(items) x
$$;
-- أعمدة أفقية (طرق الدفع / الأصناف / المصروفات)
create or replace function private.m_bars(items jsonb) returns text language sql immutable as $$
  with t as (select x->>'k' k, coalesce((x->>'v')::numeric,0) v, x->>'s' s, coalesce(x->>'c','#B89B6A') c from jsonb_array_elements(items) x),
       mx as (select greatest(max(v), 0.01) m from t)
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;margin-bottom:6px">'
   || coalesce(string_agg('<tr><td width="30%" style="padding:6px 0 6px 10px;color:#3A4134">'||private.esc(k)||coalesce('<span style="color:#8C927F;font-size:11px"> · '||private.esc(s)||'</span>','')||'</td>'
        ||'<td style="padding:6px 0"><div style="background:#F3EDE1;border-radius:6px;height:12px;width:100%"><div style="background:'||c||';border-radius:6px;height:12px;width:'
        ||greatest(round(v / mx.m * 100), case when v > 0 then 2 else 0 end)||'%"></div></div></td>'
        ||'<td width="24%" style="padding:6px 10px 6px 0;text-align:left;white-space:nowrap;font-weight:bold;color:#2B2F26">'||private.money(v)||'</td></tr>', '' order by v desc),'')
   || '</table>'
  from t, mx
$$;

create or replace function private.report_html(r jsonb, extra text default '')
returns text language sql stable as $$
  select
    private.m_tiles(jsonb_build_array(
      jsonb_build_object('l','إجمالي المبيعات','v',private.money((r->>'gross')::numeric),'s',(r->>'n')||' طلب','dark',true),
      jsonb_build_object('l','متوسط الفاتورة','v',private.money((r->>'avg')::numeric)),
      jsonb_build_object('l','مجمل الربح','v',private.money((r->>'gp')::numeric),
        's', case when (r->>'net')::numeric > 0 then 'هامش '||round((r->>'gp')::numeric/(r->>'net')::numeric*100,1)||'%' else null end),
      jsonb_build_object('l','صافي الربح','v',private.money((r->>'np')::numeric),'dark',true,
        's', case when (r->>'net')::numeric > 0 then 'هامش '||round((r->>'np')::numeric/(r->>'net')::numeric*100,1)||'%' else null end))) ||
    private.m_h('طرق الدفع') || private.m_bars(jsonb_build_array(
      jsonb_build_object('k','كاش','v',r->'pay'->'cash'->'amt','s',(r->'pay'->'cash'->>'n')||' طلب','c','#4B5442'),
      jsonb_build_object('k','إنستاباي','v',r->'pay'->'instapay'->'amt','s',(r->'pay'->'instapay'->>'n')||' طلب','c','#B89B6A'),
      jsonb_build_object('k','فيزا','v',r->'pay'->'visa'->'amt','s',(r->'pay'->'visa'->>'n')||' طلب','c','#8A9A6E'),
      jsonb_build_object('k','محفظة إلكترونية','v',r->'pay'->'wallet'->'amt','s',(r->'pay'->'wallet'->>'n')||' طلب','c','#D6C29A'))) ||
    private.m_h('قائمة الدخل') || private.m_table(
      private.m_row('إجمالي المبيعات', private.money((r->>'gross')::numeric)) ||
      private.m_row('(−) ضريبة القيمة المضافة ' || (r->>'vat_rate') || '%', private.money((r->>'vat')::numeric)) ||
      private.m_row('صافي المبيعات', private.money((r->>'net')::numeric), true) ||
      private.m_row('(−) تكلفة البضاعة المباعة', private.money((r->>'cost')::numeric)) ||
      private.m_row('مجمل الربح', private.money((r->>'gp')::numeric), true) ||
      coalesce((select string_agg(private.m_row('(−) ' || k, private.money(v::numeric)), '') from jsonb_each_text(r->'exp') e(k, v)), '') ||
      private.m_row('(−) هالك وعجز جرد', private.money((r->>'shrink')::numeric)) ||
      private.m_row('ربح التشغيل', private.money((r->>'op')::numeric), true) ||
      private.m_row('(−) ضريبة الدخل التقديرية ' || (r->>'inc_tax_rate') || '%', private.money((r->>'inc_tax')::numeric)) ||
      private.m_total('صافي الربح بعد الضرائب', private.money((r->>'np')::numeric))) ||
    private.m_h('الخزنة') || private.m_table(
      private.m_row('مبيعات كاش دخلت الدرج', private.money((r->'pay'->'cash'->>'amt')::numeric)) ||
      private.m_row('مصروفات اتدفعت من الدرج', private.money((r->>'exp_cash')::numeric)) ||
      private.m_row('مسحوبات طوارئ / سحب نقدي', private.money((r->>'wd')::numeric)) ||
      private.m_row('إيداعات فلوس حي', private.money((r->>'cin')::numeric)) ||
      private.m_row('خصومات', private.money((r->>'disc')::numeric)) ||
      private.m_row('فواتير ملغاة', (r->>'void_n') || ' · ' || private.money((r->>'void_amt')::numeric))) ||
    case when coalesce((r->>'exp_all')::numeric,0) > 0 then private.m_h('المصروفات حسب طريقة الدفع') || private.m_bars(jsonb_build_array(
      jsonb_build_object('k','من الخزنة','v',r->'exp_pay'->'drawer','c','#4B5442'),
      jsonb_build_object('k','إنستاباي','v',r->'exp_pay'->'instapay','c','#B89B6A'),
      jsonb_build_object('k','فودافون كاش','v',r->'exp_pay'->'vodafone','c','#9B3B2E'),
      jsonb_build_object('k','من بره الخزنة','v',r->'exp_pay'->'outside','c','#8A9A6E'))) else '' end ||
    case when jsonb_array_length(r->'shifts') > 0 then private.m_h('الشيفتات') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #EDE4D3"><tr style="background:#F6F1E7;color:#5E6650">'
      || '<th style="padding:8px 10px;text-align:right">الشيفت</th><th style="padding:8px;text-align:right">الموجودين</th><th style="padding:8px;text-align:left">المبيعات</th><th style="padding:8px 10px;text-align:left">الدرج</th></tr>' ||
      (select string_agg('<tr><td style="padding:9px 10px;border-top:1px solid #F0E9DB;font-weight:bold;white-space:nowrap">'
         || case x->>'type' when 'm' then 'الصباحي' else 'المسائي' end || '<div style="font-weight:normal;font-size:11px;color:#8C927F">' || (x->>'biz') || '</div></td>'
         || '<td style="padding:9px 8px;border-top:1px solid #F0E9DB;color:#5E6650">' || private.esc(coalesce((select string_agg(p, '، ') from jsonb_array_elements_text(x->'people') p), '—')) || '</td>'
         || '<td style="padding:9px 8px;border-top:1px solid #F0E9DB;text-align:left;white-space:nowrap;font-weight:bold">' || private.money((x->>'gross')::numeric) || '</td>'
         || '<td style="padding:9px 10px;border-top:1px solid #F0E9DB;text-align:left;white-space:nowrap;color:'
         || case when (x->>'variance')::numeric < 0 then '#9B3B2E' when (x->>'variance')::numeric > 0 then '#9A6416' else '#3F6B3A' end || '">'
         || case when x->>'variance' is null then (case when x->>'status' = 'open' then 'مفتوح' else 'لم يُعد الدرج' end)
             when (x->>'variance')::numeric < 0 then 'عجز ' || private.money(abs((x->>'variance')::numeric))
             when (x->>'variance')::numeric > 0 then 'زيادة ' || private.money((x->>'variance')::numeric)
             else 'مظبوط ✓' end || '</td></tr>', '' order by x->>'biz', x->>'type' desc)
       from jsonb_array_elements(r->'shifts') x) || '</table>'
    else '' end ||
    case when jsonb_array_length(r->'items') > 0 then private.m_h('الأكثر مبيعًا') || private.m_bars((
      select jsonb_agg(jsonb_build_object('k', x->>'name', 'v', x->'amt', 's', '× ' || (x->>'q'))) from (select x from jsonb_array_elements(r->'items') x limit 8) t)) else '' end ||
    case when jsonb_array_length(r->'staff') > 0 then private.m_h('أداء الموظفين') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;border:1px solid #EDE4D3"><tr style="background:#F6F1E7;color:#5E6650">'
      || '<th style="padding:8px 10px;text-align:right">الموظف</th><th style="padding:8px">طلبات</th><th style="padding:8px">مبيعات</th><th style="padding:8px">خصومات</th><th style="padding:8px">إلغاء</th><th style="padding:8px">سحب</th></tr>' ||
      (select string_agg('<tr><td style="padding:8px 10px;border-top:1px solid #F0E9DB;font-weight:bold">' || private.esc(x->>'name') || '<div style="font-weight:normal;font-size:11px;color:#8C927F">' ||
         case x->>'role' when 'owner' then 'المالك' when 'manager' then 'مدير' else 'موظف' end || '</div></td><td style="text-align:center;border-top:1px solid #F0E9DB">' || (x->>'n') ||
         '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'sales')::numeric) || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'disc')::numeric) ||
         '</td><td style="text-align:center;border-top:1px solid #F0E9DB">' || (x->>'voids') || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'wd')::numeric) || '</td></tr>', '')
       from jsonb_array_elements(r->'staff') x) || '</table>'
    else '' end ||
    coalesce(extra, '')
$$;

create or replace function private.stock_alerts_html() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(private.m_h('تنبيهات المخزون') ||
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #F1DAD5;background:#FFFBFA">' ||
    string_agg('<tr><td style="padding:8px 10px;border-bottom:1px solid #F6E5E1;font-weight:bold">' || private.esc(i.name) || '</td>'
      || '<td style="padding:8px;border-bottom:1px solid #F6E5E1;color:#5E6650">' || to_char(i.stock,'FM999,999,990.##') || ' ' || case i.unit when 'g' then 'جرام' when 'ml' then 'مل' else 'قطعة' end
      || coalesce(' · ينتهي ' || (select min(b.exp_date)::text from public.batches b where b.ingredient_id = i.id and b.remaining > 0), '') || '</td>'
      || '<td style="padding:8px 10px;border-bottom:1px solid #F6E5E1;text-align:left"><span style="display:inline-block;padding:2px 10px;border-radius:99px;font-size:11px;font-weight:bold;'
      || case when i.stock <= 0 then 'background:#9B3B2E;color:#fff">نفد' when i.stock <= i.min_qty then 'background:#F1DAD5;color:#9B3B2E">قرب يخلص' else 'background:#F3E3C6;color:#9A6416">ينتهي قريب' end
      || '</span></td></tr>', '') || '</table>', '')
  from public.ingredients i
  where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches b where b.ingredient_id = i.id and b.remaining > 0 and b.exp_date <= public.biz_date() + 7))
$$;

-- تقرير اليوم: الشيفتين + مجموعهم
create or replace function private.day_mail_html(p_biz date, r jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare sm jsonb; se jsonb; cmp text := '';
begin
  select private.report(null, null, id) into sm from public.shifts where biz = p_biz and type = 'm';
  select private.report(null, null, id) into se from public.shifts where biz = p_biz and type = 'e';
  if sm is not null or se is not null then
    cmp := private.m_h('الصباحي + المسائي = اليوم') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #EDE4D3">'
      || '<tr style="background:#F6F1E7;color:#5E6650"><th style="padding:8px 10px;text-align:right">البند</th><th style="padding:8px">الصباحي</th><th style="padding:8px">المسائي</th><th style="padding:8px;background:#4B5442;color:#D6C29A">إجمالي اليوم</th></tr>'
      || (select string_agg('<tr><td style="padding:8px 10px;border-top:1px solid #F0E9DB;color:#5E6650">' || l || '</td>'
           || '<td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || a || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || b || '</td>'
           || '<td style="text-align:center;border-top:1px solid #F0E9DB;font-weight:bold;background:#FBF8F2;white-space:nowrap">' || c || '</td></tr>', '' order by o)
          from (values
            (1, 'المبيعات', private.money((sm->>'gross')::numeric), private.money((se->>'gross')::numeric), private.money((r->>'gross')::numeric)),
            (2, 'عدد الطلبات', coalesce(sm->>'n','0'), coalesce(se->>'n','0'), r->>'n'),
            (3, 'كاش', private.money((sm->'pay'->'cash'->>'amt')::numeric), private.money((se->'pay'->'cash'->>'amt')::numeric), private.money((r->'pay'->'cash'->>'amt')::numeric)),
            (4, 'إلكتروني (إنستاباي/فيزا/محفظة)',
               private.money(coalesce((sm->>'gross')::numeric,0) - coalesce((sm->'pay'->'cash'->>'amt')::numeric,0)),
               private.money(coalesce((se->>'gross')::numeric,0) - coalesce((se->'pay'->'cash'->>'amt')::numeric,0)),
               private.money((r->>'gross')::numeric - (r->'pay'->'cash'->>'amt')::numeric)),
            (5, 'مصروفات', private.money((sm->>'exp_all')::numeric), private.money((se->>'exp_all')::numeric), private.money((r->>'exp_all')::numeric)),
            (6, 'خصومات', private.money((sm->>'disc')::numeric), private.money((se->>'disc')::numeric), private.money((r->>'disc')::numeric))
          ) v(o, l, a, b, c)) || '</table>';
  end if;
  return cmp;
end $$;

create or replace function private.close_day_core(p_biz date, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; r jsonb; dn text; cmp text;
begin
  perform pg_advisory_xact_lock(hashtext('katf-day-' || p_biz::text));
  if exists (select 1 from public.days where biz = p_biz) then return jsonb_build_object('already', true); end if;
  for sh in select id from public.shifts where biz = p_biz and status = 'open' loop
    perform private.close_shift_core(sh.id, null, '{}', '', true);
  end loop;
  r := private.report(p_biz, p_biz);
  cmp := private.day_mail_html(p_biz, r);
  insert into public.days(biz, closed_by, auto, summary, emailed) values (p_biz, case when p_auto then null else auth.uid() end, p_auto, r, true);
  perform private.audit('day_close', jsonb_build_object('biz', p_biz, 'auto', p_auto));
  dn := (array['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'])[extract(dow from p_biz)::int + 1];
  perform private.send_mail('تقفيل يوم ' || p_biz || ' (' || dn || ') · مبيعات ' || private.money((r->>'gross')::numeric) || ' · صافي ' || private.money((r->>'np')::numeric),
    private.mail_wrap('تقفيل حساب اليوم', dn || ' ' || p_biz || ' · الشيفتين مع بعض' || case when p_auto then ' · تقفيل تلقائي 1:30' else '' end,
      cmp || private.report_html(r, private.stock_alerts_html())));
  if extract(dow from p_biz) = 5 then perform private.period_mail('week', p_biz - 6, p_biz); end if;
  if extract(day from p_biz + 1) = 1 then perform private.period_mail('month', date_trunc('month', p_biz)::date, p_biz); end if;
  return jsonb_build_object('ok', true, 'report', r);
end $$;

-- الشيفت الصباحي بيتقفل لوحده بعد 4:30 العصر لو حد نسي يقفله، وتقريره بيتبعت على الإيميل
create or replace function public.cron_tick() returns void
language plpgsql security definer set search_path = public as $$
declare loc timestamp := now() at time zone 'Africa/Cairo'; b date := public.biz_date(); sh public.shifts;
begin
  if extract(hour from loc) >= 17 or (extract(hour from loc) = 16 and extract(minute from loc) >= 30) then
    select * into sh from public.shifts where biz = b and type = 'm' and status = 'open';
    if sh.id is not null then
      perform private.close_shift_core(sh.id, null, '{}', 'تقفيل تلقائي بعد نهاية الشيفت الصباحي', true);
    end if;
  end if;
  if (extract(hour from loc) = 1 and extract(minute from loc) >= 30) or extract(hour from loc) between 2 and 5 then
    if not exists (select 1 from public.days where biz = b)
       and (exists (select 1 from public.orders where biz = b) or exists (select 1 from public.shifts where biz = b)) then
      perform private.close_day_core(b, true);
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- تقفيل الحسابات (يومي / أسبوعي / شهري)
-- الأسبوع من السبت للجمعة، والشهر ميلادي
create or replace function private.period_bounds(p_kind text, p_ref date, out p_from date, out p_to date)
language sql immutable as $$
  select case p_kind when 'week' then p_ref - ((extract(dow from p_ref)::int + 1) % 7) when 'month' then date_trunc('month', p_ref)::date else p_ref end,
         case p_kind when 'week' then p_ref - ((extract(dow from p_ref)::int + 1) % 7) + 6 when 'month' then (date_trunc('month', p_ref) + interval '1 month - 1 day')::date else p_ref end
$$;

create or replace function public.closing(p_kind text, p_ref date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f date; t date; pf date; pt date; r jsonb; pr jsonb; today date := public.biz_date(); open_days int; total_days int;
begin
  perform private.need('owner');
  if p_kind not in ('day','week','month') then raise exception 'نوع تقفيل غير صحيح'; end if;
  select * into f, t from private.period_bounds(p_kind, p_ref);
  select * into pf, pt from private.period_bounds(p_kind, f - 1);
  pr := private.report(pf, pt);
  r := private.report(f, t);
  select count(*) filter (where d.biz is null and (exists (select 1 from public.orders o where o.biz = g::date) or exists (select 1 from public.shifts s where s.biz = g::date))),
         count(*)
    into open_days, total_days
    from generate_series(f, least(t, today), interval '1 day') g left join public.days d on d.biz = g::date;
  return jsonb_build_object('kind', p_kind, 'from', f, 'to', t, 'report', r,
    'prev', jsonb_build_object('from', pf, 'to', pt, 'gross', pr->'gross', 'np', pr->'np', 'n', pr->'n', 'net', pr->'net', 'cost', pr->'cost', 'exp_total', pr->'exp_total', 'avg', pr->'avg'),
    'status', case when t >= today then 'running' when open_days > 0 then 'pending' else 'closed' end,
    'open_days', open_days,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('biz', g::date, 'closed', d.biz is not null, 'auto', d.auto, 'closed_at', d.closed_at,
                'gross', coalesce((select sum(total) from public.orders o where o.biz = g::date and o.status = 'paid'),0),
                'n', (select count(*) from public.orders o where o.biz = g::date and o.status = 'paid'),
                'exp', coalesce((select sum(amount) from public.cash_moves c where c.biz = g::date and c.kind = 'exp'),0)) order by g), '[]')
             from generate_series(f, least(t, today), interval '1 day') g left join public.days d on d.biz = g::date));
end $$;

create or replace function public.closing_history(p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare today date := public.biz_date(); ref date; f date; t date; r jsonb; out jsonb := '[]'; i int;
begin
  perform private.need('owner');
  ref := today;
  for i in 1..(case p_kind when 'day' then 14 when 'week' then 8 else 12 end) loop
    select * into f, t from private.period_bounds(p_kind, ref);
    r := private.report(f, t);
    out := out || jsonb_build_array(jsonb_build_object('from', f, 'to', t, 'gross', r->'gross', 'n', r->'n', 'net', r->'net', 'cost', r->'cost', 'gp', r->'gp',
      'exp', r->'exp_total', 'np', r->'np', 'closed', t < today and not exists (
        select 1 from generate_series(f, t, interval '1 day') g where not exists (select 1 from public.days d where d.biz = g::date)
          and (exists (select 1 from public.orders o where o.biz = g::date) or exists (select 1 from public.shifts s where s.biz = g::date)))));
    ref := f - 1;
    exit when ref < coalesce((select min(biz) from public.orders), today) and i >= 3;
  end loop;
  return out;
end $$;

-- الداشبورد: اتجاه آخر 14 يوم + مبيعات بالساعة
create or replace function public.dashboard() returns jsonb
language plpgsql security definer set search_path = public as $$
declare b date := public.biz_date();
begin
  perform private.need('owner');
  return jsonb_build_object('biz', b, 'report', private.report(b, b), 'live', public.shift_live(),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('biz', g::date, 'amt', coalesce((select sum(total) from public.orders o where o.biz = g::date and o.status = 'paid'),0)) order by g), '[]')
              from generate_series(b - 13, b, interval '1 day') g),
    'month', private.report(date_trunc('month', b)::date, b),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'stock', i.stock, 'min', i.min_qty, 'max', i.max_qty,
                'exp', (select min(exp_date) from public.batches x where x.ingredient_id = i.id and x.remaining > 0))), '[]')
               from public.ingredients i where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches x where x.ingredient_id = i.id and x.remaining > 0 and x.exp_date <= b + 7))),
    'recent', (select coalesce(jsonb_agg(x), '[]') from (select a.at, a.action, a.details, private.staff_name(a.by) who from public.audit_log a
               where a.action in ('void','wd','exp','discount','approve_fail','waste','adj','product_edit','drawer','staff_edit') order by a.at desc limit 15) x),
    'mail', (select coalesce(jsonb_agg(x), '[]') from (select at, subject, status from public.mail_log order by at desc limit 5) x));
end $$;

grant execute on function public.closing(text, date), public.closing_history(text) to authenticated;
revoke execute on function public.closing(text, date), public.closing_history(text) from anon, public;
revoke execute on function private.pay_name(text), private.m_tiles(jsonb), private.m_bars(jsonb), private.m_total(text, text), private.day_mail_html(date, jsonb), private.period_bounds(text, date) from public, anon, authenticated;
revoke execute on function public.bootstrap(text,text,text,text,text,text) from anon, authenticated, public;

-- الإعدادات لعمر بس (حتى لو فيه مالك تاني)
alter table public.staff add column if not exists is_admin boolean not null default false;
update public.staff set is_admin = true where username = 'omar';
create or replace function private.need_admin() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare me uuid := private.need('owner');
begin
  if not exists (select 1 from public.staff where id = me and is_admin) then raise exception 'غير مصرح: الإعدادات لعمر بس'; end if;
  return me;
end $$;
revoke execute on function private.need_admin() from public, anon, authenticated;
create or replace function public.settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  update public.settings set
    owner_email = coalesce(nullif(trim(p->>'owner_email'),''), owner_email),
    mail_sale = coalesce((p->>'mail_sale')::boolean, mail_sale), mail_cash = coalesce((p->>'mail_cash')::boolean, mail_cash), mail_shift = coalesce((p->>'mail_shift')::boolean, mail_shift),
    vat = coalesce((p->>'vat')::numeric, vat), vat_incl = coalesce((p->>'vat_incl')::boolean, vat_incl), inc_tax = coalesce((p->>'inc_tax')::numeric, inc_tax),
    addr = coalesce(p->>'addr', addr), phone = coalesce(p->>'phone', phone), tax_no = coalesce(p->>'tax_no', tax_no), footer = coalesce(p->>'footer', footer),
    copies = coalesce((p->>'copies')::int, copies), idle_min = coalesce((p->>'idle_min')::int, idle_min), updated_at = now()
  where id = 1;
  perform private.audit('settings', p);
end $$;
create or replace function public.set_mail_key(p_key text, p_from text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  update private.secrets set resend_key = nullif(trim(p_key),''), mail_from = coalesce(nullif(trim(p_from),''), mail_from) where id = 1;
  perform private.audit('mail_key', '{}');
end $$;
create or replace function public.mail_test() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  perform private.send_mail('رسالة تجريبية من نظام كتف', private.mail_wrap('الإيميل شغال ✓', 'لو الرسالة دي وصلتك، يبقى التقارير هتوصلك أوتوماتيك.', ''));
end $$;
