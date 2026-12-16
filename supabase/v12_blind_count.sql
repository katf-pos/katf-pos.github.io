-- KATF v12: blind cash count - only the owner gets the expected drawer amount and sales figures
create or replace function public.shift_live() returns jsonb
language plpgsql security definer set search_path = public as $$
declare sh public.shifts; r jsonb; own boolean := private.has_role('owner');
begin
  perform private.need_super();
  sh := private.open_shift_row();
  if sh.id is null then return null; end if;
  r := private.report(null, null, sh.id);
  if not own then
    r := jsonb_build_object('n', r->'n', 'exp_cash', r->'exp_cash',
      'staff', (select coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'n', x->'n')), '[]') from jsonb_array_elements(r->'staff') x));
  end if;
  return jsonb_build_object('shift', to_jsonb(sh), 'expected', case when own then private.shift_expected(sh.id) end, 'report', r,
    'opened_by', private.staff_name(sh.opened_by),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', st.name, 'role', st.role, 'in', ss.joined_at)), '[]') from public.shift_staff ss join public.staff st on st.id = ss.staff_id where ss.shift_id = sh.id));
end $$;

create or replace function public.close_day() returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_super();
  if not private.has_role('owner') and exists (select 1 from public.shifts where biz = public.biz_date() and status = 'open') then
    raise exception 'اقفل الشيفت الأول واكتب المبلغ اللي في الدرج';
  end if;
  res := private.close_day_core(public.biz_date(), false);
  if not private.has_role('owner') then res := res - 'report'; end if;
  return res;
end $$;
