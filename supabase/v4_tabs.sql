-- ===================== v4 · open tabs (pay later) =====================
create table if not exists public.tabs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('table','takeaway')),
  table_no int check (table_no between 1 and 20),
  name text not null default '',
  status text not null default 'open' check (status in ('open','closed','cancelled')),
  opened_by uuid references public.staff(id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists tabs_one_open_per_table on public.tabs(table_no) where status = 'open' and kind = 'table';
create table if not exists public.tab_items (
  id bigserial primary key,
  tab_id uuid not null references public.tabs(id) on delete cascade,
  product_id uuid not null references public.products(id),
  name text not null, price numeric not null, qty int not null check (qty >= 0),
  note text not null default '',
  added_by uuid references public.staff(id), added_at timestamptz not null default now()
);
create index if not exists tab_items_tab on public.tab_items(tab_id);
alter table public.orders add column if not exists tab_label text;

alter table public.tabs enable row level security;
alter table public.tab_items enable row level security;
drop policy if exists katf_tabs on public.tabs;
create policy katf_tabs on public.tabs for select to authenticated using (private.has_role('staff'));
drop policy if exists katf_tab_items on public.tab_items;
create policy katf_tab_items on public.tab_items for select to authenticated using (private.has_role('staff'));
grant select on public.tabs, public.tab_items to authenticated;

create or replace function private.tab_label(t public.tabs) returns text language sql immutable as $$
  select case when t.kind = 'table' then 'طربيزة ' || t.table_no || case when t.name <> '' then ' · ' || t.name else '' end
              else 'تيك أواي' || case when t.name <> '' then ' · ' || t.name else '' end end $$;

create or replace function private.tab_add_items(p_tab uuid, p_items jsonb, me uuid) returns void
language plpgsql security definer set search_path = public as $$
declare it jsonb; pr public.products; q int;
begin
  if jsonb_array_length(coalesce(p_items,'[]')) = 0 then raise exception 'الطلب فاضي'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into pr from public.products where id = (it->>'pid')::uuid and active;
    if pr.id is null then raise exception 'صنف غير متاح'; end if;
    q := (it->>'qty')::int;
    if q is null or q < 1 or q > 99 then raise exception 'كمية غير صحيحة'; end if;
    insert into public.tab_items(tab_id, product_id, name, price, qty, note, added_by)
    values (p_tab, pr.id, pr.name, pr.price, q, left(coalesce(it->>'note',''),120), me);
  end loop;
end $$;

create or replace function public.tab_open(p_kind text, p_table int, p_name text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); t public.tabs;
begin
  if (private.open_shift_row()).id is null then raise exception 'مفيش شيفت مفتوح'; end if;
  if p_kind not in ('table','takeaway') then raise exception 'نوع الطلب غير صحيح'; end if;
  if p_kind = 'table' and (p_table is null or p_table not between 1 and 20) then raise exception 'اختار رقم الطربيزة'; end if;
  if p_kind = 'table' and exists (select 1 from public.tabs where status = 'open' and kind = 'table' and table_no = p_table) then
    raise exception 'الطربيزة دي عليها حساب مفتوح، زوّد عليه'; end if;
  insert into public.tabs(kind, table_no, name, opened_by) values (p_kind, case when p_kind = 'table' then p_table end, left(coalesce(trim(p_name),''),40), me) returning * into t;
  perform private.tab_add_items(t.id, p_items, me);
  return jsonb_build_object('id', t.id, 'label', private.tab_label(t));
end $$;

create or replace function public.tab_add(p_tab uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); t public.tabs;
begin
  select * into t from public.tabs where id = p_tab for update;
  if t.id is null or t.status <> 'open' then raise exception 'الحساب ده مش مفتوح'; end if;
  perform private.tab_add_items(t.id, p_items, me);
  return jsonb_build_object('id', t.id, 'label', private.tab_label(t));
end $$;

create or replace function public.tab_remove_item(p_item bigint, p_qty int, p_user text default null, p_pw text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); who uuid; ti public.tab_items; t public.tabs;
begin
  if private.has_role('manager') then who := me; else who := private.verify_manager(p_user, p_pw); end if;
  if who is null then return jsonb_build_object('error', 'شيل صنف من الحساب محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
  select * into ti from public.tab_items where id = p_item for update;
  select * into t from public.tabs where id = ti.tab_id;
  if ti.id is null or t.status <> 'open' then raise exception 'الصنف مش موجود'; end if;
  if p_qty is null or p_qty < 1 or p_qty > ti.qty then raise exception 'كمية غير صحيحة'; end if;
  update public.tab_items set qty = qty - p_qty where id = p_item;
  perform private.audit('tab_remove', jsonb_build_object('tab', private.tab_label(t), 'name', ti.name, 'qty', p_qty, 'amount', ti.price * p_qty, 'approved_by', private.staff_name(who)));
  if not exists (select 1 from public.tab_items where tab_id = t.id and qty > 0) then
    update public.tabs set status = 'cancelled', closed_at = now() where id = t.id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.tab_move(p_tab uuid, p_kind text, p_table int, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); t public.tabs;
begin
  select * into t from public.tabs where id = p_tab for update;
  if t.id is null or t.status <> 'open' then raise exception 'الحساب ده مش مفتوح'; end if;
  if p_kind = 'table' and (p_table is null or p_table not between 1 and 20) then raise exception 'اختار رقم الطربيزة'; end if;
  if p_kind = 'table' and exists (select 1 from public.tabs where status = 'open' and kind = 'table' and table_no = p_table and id <> t.id) then
    raise exception 'الطربيزة دي عليها حساب مفتوح'; end if;
  update public.tabs set kind = p_kind, table_no = case when p_kind = 'table' then p_table end, name = left(coalesce(trim(p_name),''),40) where id = t.id returning * into t;
  return jsonb_build_object('id', t.id, 'label', private.tab_label(t));
end $$;

create or replace function public.tab_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need('staff');
  return coalesce((select jsonb_agg(x order by x->>'opened_at') from (
    select jsonb_build_object('id', t.id, 'kind', t.kind, 'table_no', t.table_no, 'name', t.name, 'label', private.tab_label(t),
      'opened_at', t.opened_at, 'opened_by', private.staff_name(t.opened_by),
      'total', coalesce((select sum(price * qty) from public.tab_items where tab_id = t.id), 0),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'pid', product_id, 'name', name, 'price', price, 'qty', qty, 'note', note) order by id)
                         from public.tab_items where tab_id = t.id and qty > 0), '[]')) x
    from public.tabs t where t.status = 'open') s), '[]');
end $$;

-- pay all or some items of a tab: creates a normal paid order (same rules as the cashier)
create or replace function public.tab_pay(p_tab uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); t public.tabs; sel jsonb; it jsonb; ti public.tab_items; q int;
  items jsonb := '[]'; res jsonb; oid uuid;
begin
  select * into t from public.tabs where id = p_tab for update;
  if t.id is null or t.status <> 'open' then raise exception 'الحساب ده مش مفتوح'; end if;
  sel := coalesce(nullif(p->'lines', 'null'::jsonb), (select jsonb_agg(jsonb_build_object('id', id, 'qty', qty)) from public.tab_items where tab_id = t.id and qty > 0));
  if jsonb_array_length(coalesce(sel,'[]')) = 0 then raise exception 'اختار الأصناف اللي هتتدفع'; end if;
  for it in select * from jsonb_array_elements(sel) loop
    q := (it->>'qty')::int;
    if q is null or q < 1 then continue; end if;
    select * into ti from public.tab_items where id = (it->>'id')::bigint and tab_id = t.id for update;
    if ti.id is null or q > ti.qty then raise exception 'الكمية أكبر من اللي على الحساب'; end if;
    update public.tab_items set qty = qty - q where id = ti.id;
    items := items || jsonb_build_object('pid', ti.product_id, 'qty', q, 'note', ti.note);
  end loop;
  if jsonb_array_length(items) = 0 then raise exception 'اختار الأصناف اللي هتتدفع'; end if;
  res := public.create_order((p - 'lines') || jsonb_build_object('items', items));
  if res ? 'error' then raise exception '%', res->>'error'; end if;
  oid := (res->>'id')::uuid;
  update public.orders set tab_label = private.tab_label(t) where id = oid;
  if not exists (select 1 from public.tab_items where tab_id = t.id and qty > 0) then
    update public.tabs set status = 'closed', closed_at = now() where id = t.id;
  end if;
  return public.order_detail(oid) || jsonb_build_object('tab_closed', not exists (select 1 from public.tab_items where tab_id = t.id and qty > 0));
end $$;

grant execute on function public.tab_open(text,int,text,jsonb), public.tab_add(uuid,jsonb), public.tab_remove_item(bigint,int,text,text),
  public.tab_move(uuid,text,int,text), public.tab_list(), public.tab_pay(uuid,jsonb) to authenticated;
