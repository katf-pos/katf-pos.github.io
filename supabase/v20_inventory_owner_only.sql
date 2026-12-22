-- KATF v20: inventory list is visible to owners only.
create or replace function public.inventory_basic()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need('owner');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'stock', i.stock, 'min_qty', i.min_qty, 'max_qty', i.max_qty) order by i.name), '[]')
          from public.ingredients i where i.active);
end $$;
