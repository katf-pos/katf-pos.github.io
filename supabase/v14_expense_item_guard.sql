-- KATF v14: expense item is free text now; the "raw materials" item is reserved for stock receiving
create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean default true, p_note text default '', p_pay text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind <> 'exp' then perform private.need('manager'); end if;
  if p_kind = 'exp' and trim(coalesce(p_category,'')) = 'تكاليف خامات' then
    raise exception 'مشتريات الخامات بتتسجل من المخزون ← استلام';
  end if;
  perform private.cash_add_core(private.need_super(), p_kind, left(trim(p_category), 60), p_amount, p_from_drawer, p_note, p_pay);
end $$;
