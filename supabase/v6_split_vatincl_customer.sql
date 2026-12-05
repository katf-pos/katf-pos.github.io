-- v6: السعر شامل الضريبة لكل طلب + دفع مقسوم كاش/فيزا + اسم العميل + أحمد مدير
alter table public.orders add column if not exists vat_incl boolean not null default false;
alter table public.orders add column if not exists customer text;
alter table public.orders add column if not exists pay_cash numeric not null default 0;
alter table public.orders add column if not exists pay_card numeric not null default 0;
alter table public.orders drop constraint if exists orders_method_check;
alter table public.orders add constraint orders_method_check check (method = any (array['cash','instapay','visa','wallet','split']));

update public.orders set pay_cash = total where method = 'cash' and pay_cash = 0;
update public.orders set pay_card = total where method = 'visa' and pay_card = 0;
update public.orders o set vat_incl = coalesce((select vat_incl from public.settings where id = 1), false);

update public.staff set role = 'manager' where username = 'ahmed';

CREATE OR REPLACE FUNCTION public.create_order(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := private.need('staff'); s public.settings; sh public.shifts;
  it jsonb; pr public.products; q int; sub numeric := 0; disc numeric := 0; vat numeric; total numeric;
  appr uuid; oid uuid := gen_random_uuid(); seq int; ono text; cost numeric := 0; pcost numeric; citems jsonb := '[]';
  use jsonb := '{}'; r record; rcv numeric; m text := p->>'method';
  incl boolean; cust text := nullif(btrim(left(coalesce(p->>'customer',''),60)),''); pc numeric := 0; pk numeric := 0; chg numeric := 0;
begin
  select * into s from public.settings where id = 1;
  sh := private.open_shift_row();
  if sh.id is null then raise exception 'مفيش شيفت مفتوح'; end if;
  if m not in ('cash','instapay','visa','wallet','split') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'الطلب فاضي'; end if;
  incl := coalesce((p->>'vat_incl')::boolean, s.vat_incl);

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
      if appr is null then return jsonb_build_object('error', 'الخصم محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
    end if;
    disc := case when p->>'disc_type' = 'pct' then round(sub * least((p->>'disc_value')::numeric,100) / 100, 2) else least((p->>'disc_value')::numeric, sub) end;
  end if;

  if incl then total := sub - disc; vat := round(total * s.vat / (100 + s.vat), 2);
  else vat := round((sub - disc) * s.vat / 100, 2); total := sub - disc + vat; end if;

  if m = 'cash' then
    pc := total; rcv := greatest(coalesce((p->>'received')::numeric, total), total); chg := rcv - total;
  elsif m = 'split' then
    pc := round(coalesce((p->>'pay_cash')::numeric, 0), 2);
    if pc <= 0 or pc >= total then raise exception 'مبلغ الكاش لازم يكون أكبر من صفر وأقل من إجمالي الفاتورة'; end if;
    pk := total - pc;
    rcv := greatest(coalesce((p->>'received')::numeric, pc), pc); chg := rcv - pc;
  else
    if m = 'visa' then pk := total; end if;
    rcv := total;
  end if;

  perform pg_advisory_xact_lock(hashtext('katf-order-' || sh.biz::text));
  select count(*) + 1 into seq from public.orders where biz = sh.biz;
  ono := to_char(sh.biz, 'YYMMDD') || '-' || lpad(seq::text, 3, '0');

  insert into public.orders(id, no, biz, shift_id, created_by, sub, disc, disc_by, vat, total, method, received, change_amt, vat_incl, customer, pay_cash, pay_card)
  values (oid, ono, sh.biz, sh.id, me, sub, disc, appr, vat, total, m, rcv, chg, incl, cust, pc, pk);
  insert into public.order_items(order_id, product_id, name, price, qty, note) select oid, pid, name, price, qty, note from _it;
  insert into public.order_costs(order_id, cost, items) values (oid, round(cost, 2), citems);
  insert into public.shift_staff(shift_id, staff_id) values (sh.id, me) on conflict do nothing;

  for r in select ri.ingredient_id ing, sum(ri.qty * _it.qty) q from _it join public.recipe_items ri on ri.product_id = _it.pid group by ri.ingredient_id loop
    perform private.consume(r.ing, r.q, 'sale', oid);
  end loop;

  if disc > 0 then perform private.audit('discount', jsonb_build_object('no', ono, 'amount', disc, 'approved_by', private.staff_name(appr))); end if;
  if incl and not s.vat_incl then perform private.audit('vat_incl', jsonb_build_object('no', ono, 'total', total, 'vat', vat)); end if;

  if s.mail_sale then
    perform private.send_mail('بيع ' || ono || ' · ' || private.money(total) || ' · ' ||
      case m when 'cash' then 'كاش' when 'instapay' then 'إنستاباي' when 'visa' then 'فيزا' when 'split' then 'كاش + فيزا' else 'محفظة إلكترونية' end,
      private.mail_wrap('عملية بيع جديدة', 'فاتورة ' || ono || ' · الكاشير: ' || private.staff_name(me) || coalesce(' · العميل: ' || cust, ''),
        private.m_table((select string_agg(private.m_row(name || ' × ' || qty || case when note <> '' then ' (' || note || ')' else '' end, private.money(price * qty)), '') from _it) ||
          private.m_row('الخصم', private.money(disc) || coalesce(' · موافقة ' || private.staff_name(appr), '')) ||
          private.m_row('ضريبة القيمة المضافة', private.money(vat) || case when incl then ' (شاملة في السعر)' else '' end) ||
          case when m = 'split' then private.m_row('كاش', private.money(pc)) || private.m_row('فيزا', private.money(pk)) else '' end ||
          private.m_row('الإجمالي', private.money(total), true) ||
          private.m_row('تكلفة الطلب', private.money(cost)))));
  end if;

  return public.order_detail(oid);
end $function$;

CREATE OR REPLACE FUNCTION private.shift_expected(p_shift uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select sh.open_cash
    + coalesce((select sum(pay_cash) from public.orders where shift_id = sh.id and status = 'paid' and method in ('cash','split')),0)
    - coalesce((select sum(amount) from public.cash_moves where shift_id = sh.id and from_drawer and kind in ('exp','wd')),0)
    + coalesce((select sum(amount) from public.cash_moves where shift_id = sh.id and kind = 'in'),0)
  from public.shifts sh where sh.id = p_shift
$function$;

-- التقرير: الكاش والفيزا بياخدوا نصيبهم من الفواتير المقسومة
do $do$
declare d text := pg_get_functiondef('private.report'::regproc); d0 text;
  a text[] := array[
    'created_at timestamptz, shift_id uuid) on commit drop',
    'o.created_at, o.shift_id from public.orders o',
    '(select sum(total) from _o where method = m and status=''paid'') a',
    '(select count(*) from _o where method = m and status=''paid'') n'];
  b text[] := array[
    'created_at timestamptz, shift_id uuid, pay_cash numeric, pay_card numeric) on commit drop',
    'o.created_at, o.shift_id, o.pay_cash, o.pay_card from public.orders o',
    '(select sum(case when method = ''split'' then case when m = ''cash'' then pay_cash else pay_card end else total end) from _o where (method = m or (method = ''split'' and m in (''cash'',''visa''))) and status=''paid'') a',
    '(select count(*) from _o where (method = m or (method = ''split'' and m in (''cash'',''visa''))) and status=''paid'') n'];
begin
  for i in 1..4 loop
    d0 := d; d := replace(d, a[i], b[i]);
    if d = d0 then raise exception 'report patch % did not match', i; end if;
  end loop;
  execute d;
end $do$;
