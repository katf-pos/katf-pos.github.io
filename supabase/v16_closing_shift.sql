-- KATF v16: closing accounts for a single shift (owner only)
create or replace function public.closing_shift(p_ref date, p_type text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sh public.shifts; pv public.shifts; r jsonb; pr jsonb;
begin
  perform private.need('owner');
  if p_type not in ('m','e') then raise exception 'شيفت غير صحيح'; end if;
  select * into sh from public.shifts where biz = p_ref and type = p_type;
  if sh.id is null then return jsonb_build_object('kind','shift','none',true,'from',p_ref,'to',p_ref,'type',p_type); end if;
  select * into pv from public.shifts where opened_at < sh.opened_at order by opened_at desc limit 1;
  r := private.report(null, null, sh.id);
  pr := case when pv.id is null then private.report(null, null, null) else private.report(null, null, pv.id) end;
  return jsonb_build_object('kind','shift','from',sh.biz,'to',sh.biz,'type',sh.type,'report',r,
    'prev', jsonb_build_object('gross', pr->'gross', 'np', pr->'np', 'n', pr->'n', 'net', pr->'net', 'cost', pr->'cost', 'exp_total', pr->'exp_total', 'avg', pr->'avg'),
    'status', case when sh.status = 'open' then 'running' else 'closed' end, 'open_days', 0, 'days', '[]'::jsonb);
end $$;
revoke all on function public.closing_shift(date,text) from public, anon;
grant execute on function public.closing_shift(date,text) to authenticated;
