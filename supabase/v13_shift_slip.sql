-- KATF v13: printable shift closing slip. Expected / sales figures are returned to the owner only.
create or replace function public.shift_slip(p_shift uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sh public.shifts; r jsonb;
begin
  perform private.need_super();
  select * into sh from public.shifts where status = 'closed' and (p_shift is null or id = p_shift) order by closed_at desc limit 1;
  if sh.id is null then return null; end if;
  r := jsonb_build_object('type', sh.type, 'biz', sh.biz, 'opened_by', private.staff_name(sh.opened_by), 'closed_by', private.staff_name(sh.closed_by),
    'opened_at', sh.opened_at, 'closed_at', sh.closed_at, 'open_cash', sh.open_cash, 'counted', sh.counted, 'note', sh.note,
    'n', (select count(*) from public.orders where shift_id = sh.id and status = 'paid'),
    'expenses', (select coalesce(jsonb_agg(jsonb_build_object('category', category, 'note', note, 'amount', amount) order by created_at), '[]') from public.cash_moves where shift_id = sh.id and kind = 'exp' and from_drawer),
    'exp_total', (select coalesce(sum(amount), 0) from public.cash_moves where shift_id = sh.id and kind = 'exp' and from_drawer));
  if private.has_role('owner') then
    r := r || jsonb_build_object('expected', sh.expected, 'variance', sh.variance,
      'gross', (select coalesce(sum(total), 0) from public.orders where shift_id = sh.id and status = 'paid'),
      'cash', (select coalesce(sum(pay_cash), 0) from public.orders where shift_id = sh.id and status = 'paid' and method in ('cash','split')));
  end if;
  return r;
end $$;
revoke all on function public.shift_slip(uuid) from public, anon;
grant execute on function public.shift_slip(uuid) to authenticated;
