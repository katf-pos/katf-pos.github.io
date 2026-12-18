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

-- close_shift / shift_slip for every staff member (stock counts only honoured for supervisors)
create or replace function public.close_shift(p_shift uuid, p_counted numeric, p_counts jsonb default '{}'::jsonb, p_note text default ''::text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.need('staff');
  if p_counted is null then raise exception 'لازم تعدّ الدرج'; end if;
  perform private.close_shift_core(p_shift, p_counted, case when private.is_super() then p_counts else '{}'::jsonb end, p_note, false);
end $$;
-- shift_slip: need_super() replaced by need('staff') (applied via replace on live definition)

-- v18 (same file): staff receive stock + expenses screen
-- batch_receive: need_super() -> need('staff') ; new RPCs inventory_basic() and cash_day(date) (applied live, see app.js)
