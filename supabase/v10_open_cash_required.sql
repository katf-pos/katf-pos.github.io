-- KATF v10: opening cash is mandatory when opening a shift (0 is allowed if typed)
create or replace function public.open_shift(p_type text, p_cash numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('staff'); b date := public.biz_date(); v uuid;
begin
  if p_type not in ('m','e') then raise exception 'شيفت غير صحيح'; end if;
  if p_cash is null or p_cash < 0 then raise exception 'اكتب المبلغ الافتتاحي'; end if;
  if exists (select 1 from public.shifts where status = 'open') then raise exception 'في شيفت مفتوح بالفعل'; end if;
  if exists (select 1 from public.days where biz = b) then raise exception 'يوم % اتقفل بالفعل', b; end if;
  if exists (select 1 from public.shifts where biz = b and type = p_type) then raise exception 'الشيفت ده اتفتح قبل كده النهارده'; end if;
  insert into public.shifts(biz, type, opened_by, open_cash) values (b, p_type, me, p_cash) returning id into v;
  insert into public.shift_staff(shift_id, staff_id) values (v, me);
  perform private.audit('shift_open', jsonb_build_object('type', p_type, 'cash', p_cash));
  return jsonb_build_object('id', v);
end $$;
