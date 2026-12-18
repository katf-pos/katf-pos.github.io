-- KATF v15: every staff member (incl. cashiers) can record an expense during an open shift
create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean default true, p_note text default '', p_pay text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid;
begin
  if p_kind <> 'exp' then perform private.need('manager'); end if;
  me := private.need('staff');
  if p_kind = 'exp' and trim(coalesce(p_category,'')) = 'تكاليف خامات' then
    raise exception 'مشتريات الخامات بتتسجل من المخزون ← استلام';
  end if;
  if p_kind = 'exp' and private.open_shift_row() is null then raise exception 'مفيش شيفت مفتوح'; end if;
  perform private.cash_add_core(me, p_kind, left(trim(p_category), 60), p_amount, p_from_drawer, p_note, p_pay);
end $$;
