-- KATF v17: live shift screen visible to all staff; non-owners see sales, payment split, cash in/out (not expected drawer)
create or replace function public.shift_live() returns jsonb
language plpgsql security definer set search_path = public as $$
declare sh public.shifts; r jsonb; own boolean := private.has_role('owner');
begin
  perform private.need('staff');
  sh := private.open_shift_row();
  if sh.id is null then return null; end if;
  r := private.report(null, null, sh.id);
  if not own then
    r := jsonb_build_object('n', r->'n', 'gross', r->'gross', 'pay', r->'pay', 'cin', r->'cin', 'wd', r->'wd', 'exp_cash', r->'exp_cash',
      'staff', (select coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'n', x->'n')), '[]') from jsonb_array_elements(r->'staff') x));
  end if;
  return jsonb_build_object('shift', to_jsonb(sh), 'expected', case when own then private.shift_expected(sh.id) end, 'report', r,
    'opened_by', private.staff_name(sh.opened_by),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', st.name, 'role', st.role, 'in', ss.joined_at)), '[]') from public.shift_staff ss join public.staff st on st.id = ss.staff_id where ss.shift_id = sh.id));
end $$;
