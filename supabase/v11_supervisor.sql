-- KATF v11: Ziad & Ahmed become staff + supervisor (add/receive stock, record expenses, close shift/day).
-- Voiding and removing ordered items: owner only.
alter table public.staff add column if not exists supervisor boolean not null default false;

create or replace function private.need_super() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not (private.has_role('manager') or exists (select 1 from public.staff where id = auth.uid() and active and supervisor)) then
    raise exception 'غير مصرح: العملية دي محتاجة صلاحية المشرف' using errcode = '42501';
  end if;
  return auth.uid();
end $$;
revoke all on function private.need_super() from public, anon, authenticated;

create or replace function private.is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select private.has_role('manager') or exists (select 1 from public.staff where id = auth.uid() and active and supervisor)
$$;
grant execute on function private.is_super() to authenticated;
drop policy if exists cash_moves_super on public.cash_moves;
create policy cash_moves_super on public.cash_moves for select to authenticated using (private.is_super());

create or replace function private.cash_add_core(me uuid, p_kind text, p_category text, p_amount numeric, p_from_drawer boolean, p_note text, p_pay text)
returns void language plpgsql security definer set search_path = public as $$
declare sh public.shifts := private.open_shift_row(); b date := coalesce(sh.biz, public.biz_date()); cat text; pm text;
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
revoke all on function private.cash_add_core(uuid,text,text,numeric,boolean,text,text) from public, anon, authenticated;

create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean default true, p_note text default '', p_pay text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind <> 'exp' then perform private.need('manager'); end if;  -- السحب والإيداع مش للمشرف
  perform private.cash_add_core(private.need_super(), p_kind, p_category, p_amount, p_from_drawer, p_note, p_pay);
end $$;

create or replace function public.batch_receive(p_ing uuid, p_qty numeric, p_cost numeric, p_prod date, p_exp date, p_supplier text, p_pay text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need_super(); i public.ingredients; bid uuid; base numeric; pm text;
begin
  select * into i from public.ingredients where id = p_ing for update;
  if i.id is null then raise exception 'الخامة مش موجودة'; end if;
  if coalesce(p_qty,0) <= 0 then raise exception 'الكمية لازم أكبر من صفر'; end if;
  if coalesce(p_cost,0) < 0 then raise exception 'التكلفة مينفعش تبقى بالسالب'; end if;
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
    perform private.cash_add_core(me, 'exp', 'تكاليف خامات', p_cost, pm = 'drawer',
      'استلام ' || i.name || ' ' || p_qty || case when coalesce(p_supplier,'') <> '' then ' من ' || p_supplier else '' end, pm);
  end if;
end $$;

create or replace function public.ing_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := nullif(p->>'id','')::uuid;
begin
  perform private.need_super();
  if v is not null then perform private.need('manager'); end if;  -- التعديل (والإخفاء) للمدير بس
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

create or replace function public.inventory() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not (private.has_role('manager') or exists (select 1 from public.staff where id = auth.uid() and active and supervisor))
    then null else coalesce(jsonb_agg(x order by x.name), '[]') end from (
    select i.*,
      (select min(exp_date) from public.batches b where b.ingredient_id = i.id and b.remaining > 0) next_exp,
      (select coalesce(-sum(qty),0) from public.stock_moves m where m.ingredient_id = i.id and m.kind = 'sale' and m.created_at > now() - interval '7 days') used7,
      (select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]') from (select * from public.batches b where b.ingredient_id = i.id order by created_at desc limit 30) b) batches
    from public.ingredients i where i.active) x
$$;

update public.staff set role = 'staff', supervisor = true where username in ('ziad','ahmed');

-- closing & voiding: patch the live definitions in place; stops if any expected text is missing
do $p$
declare f record; src text; new text;
begin
  for f in select * from (values
    ('public.shift_live()', $a$perform private.need('manager');$a$, $b$perform private.need_super();$b$),
    ('public.close_shift(uuid,numeric,jsonb,text)', $a$perform private.need('manager');$a$, $b$perform private.need_super();$b$),
    ('public.close_day()', $a$perform private.need('manager');$a$, $b$perform private.need_super();
  if not private.has_role('owner') and exists (select 1 from public.shifts where biz = public.biz_date() and status = 'open') then
    raise exception 'اقفل الشيفت الأول واكتب المبلغ اللي في الدرج';
  end if;$b$),
    ('public.void_order(uuid,text,boolean,text,text)', $a$if o.id is null then raise exception 'الفاتورة مش موجودة'; end if;$a$, $b$if o.id is null then raise exception 'الفاتورة مش موجودة'; end if;
  perform private.need('owner');  -- الإلغاء للمالك بس$b$),
    ('public.tab_remove_item(bigint,integer,text,text)', $a$if who is null then return$a$, $b$perform private.need('owner');  -- شيل صنف اتطلب للمالك بس
  if who is null then return$b$),
    ('private.day_mail_html(date,jsonb)', $a$(6, 'خصومات', private.money((sm->>'disc')::numeric), private.money((se->>'disc')::numeric), private.money((r->>'disc')::numeric))$a$,
      $b$(6, 'خصومات', private.money((sm->>'disc')::numeric), private.money((se->>'disc')::numeric), private.money((r->>'disc')::numeric)),
            (7, 'المفروض في الدرج (السيستم)',
               (select coalesce(private.money(max(expected)), '—') from public.shifts where biz = p_biz and type = 'm'),
               (select coalesce(private.money(max(expected)), '—') from public.shifts where biz = p_biz and type = 'e'), '—'),
            (8, 'المعدود (الموظف)',
               (select case when count(*) = 0 then '—' else coalesce(private.money(max(counted)), 'لم يتم العد') end from public.shifts where biz = p_biz and type = 'm'),
               (select case when count(*) = 0 then '—' else coalesce(private.money(max(counted)), 'لم يتم العد') end from public.shifts where biz = p_biz and type = 'e'), '—'),
            (9, 'العجز / الزيادة',
               (select coalesce(private.money(max(variance)), '—') from public.shifts where biz = p_biz and type = 'm'),
               (select coalesce(private.money(max(variance)), '—') from public.shifts where biz = p_biz and type = 'e'),
               (select coalesce(private.money(sum(variance)), '—') from public.shifts where biz = p_biz))$b$)
  ) v(fn, old_txt, new_txt) loop
    src := pg_get_functiondef(f.fn::regprocedure);
    new := replace(src, f.old_txt, f.new_txt);
    if new = src then raise exception 'patch failed: %', f.fn; end if;
    execute new;
  end loop;
end $p$;
