-- v7: قائمة الفواتير اللي عليها خصم في التقارير والإيميلات + منع حذف الفواتير نهائيًا
create or replace function private.no_delete() returns trigger language plpgsql as $$
begin raise exception 'الفواتير مينفعش تتحذف. استخدم الإلغاء وهيفضل متسجل.'; end $$;
drop trigger if exists orders_no_delete on public.orders;
create trigger orders_no_delete before delete on public.orders for each row execute function private.no_delete();
drop trigger if exists order_items_no_delete on public.order_items;
create trigger order_items_no_delete before delete on public.order_items for each row execute function private.no_delete();
drop trigger if exists orders_no_truncate on public.orders;
create trigger orders_no_truncate before truncate on public.orders for each statement execute function private.no_delete();

do $do$
declare d text := pg_get_functiondef('private.report'::regproc); d0 text;
begin
  d0 := d;
  d := replace(d, $a$'disc', (select coalesce(sum(disc),0) from _o where status = 'paid'),$a$,
    $b$'disc', (select coalesce(sum(disc),0) from _o where status = 'paid'),
    'discounts', (select coalesce(jsonb_agg(x order by x.created_at), '[]') from (
       select o.no, o.created_at, o.biz, to_char(o.created_at at time zone 'Africa/Cairo', 'MM-DD HH24:MI') t, o.sub, o.disc, o.total, o.status, o.customer,
              private.staff_name(o.created_by) cashier, private.staff_name(o.disc_by) approved,
              case when o.sub > 0 then round(o.disc * 100 / o.sub, 1) else 0 end pct
       from public.orders o join _o on _o.id = o.id where o.disc > 0) x),$b$);
  if d = d0 then raise exception 'report patch did not match'; end if;
  execute d;

  d := pg_get_functiondef('private.report_html'::regproc); d0 := d;
  d := replace(d, $a$    case when jsonb_array_length(r->'items') > 0 then$a$,
    $b$    case when coalesce(jsonb_array_length(r->'discounts'), 0) > 0 then private.m_h('فواتير عليها خصم (' || jsonb_array_length(r->'discounts') || ')') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;border:1px solid #EDE4D3"><tr style="background:#F6F1E7;color:#5E6650">'
      || '<th style="padding:8px 10px;text-align:right">الفاتورة</th><th style="padding:8px;text-align:right">الكاشير / الموافقة</th><th style="padding:8px">قبل الخصم</th><th style="padding:8px">الخصم</th><th style="padding:8px">بعد الخصم</th></tr>' ||
      (select string_agg('<tr><td style="padding:8px 10px;border-top:1px solid #F0E9DB;font-weight:bold;white-space:nowrap">' || private.esc(x->>'no')
         || '<div style="font-weight:normal;font-size:11px;color:#8C927F">' || private.esc(x->>'t') || coalesce(' · ' || nullif(private.esc(x->>'customer'), ''), '')
         || case when x->>'status' = 'void' then ' · <b style="color:#9B3B2E">ملغاة</b>' else '' end || '</div></td>'
         || '<td style="padding:8px;border-top:1px solid #F0E9DB;color:#5E6650">' || private.esc(coalesce(x->>'cashier', '—')) || '<div style="font-size:11px;color:#8C927F">موافقة: ' || private.esc(coalesce(x->>'approved', '—')) || '</div></td>'
         || '<td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'sub')::numeric) || '</td>'
         || '<td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap;color:#9B3B2E;font-weight:bold">' || private.money((x->>'disc')::numeric) || '<div style="font-weight:normal;font-size:11px">' || (x->>'pct') || '%</div></td>'
         || '<td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'total')::numeric) || '</td></tr>', '')
       from jsonb_array_elements(r->'discounts') x)
      || '<tr style="background:#F6F1E7;font-weight:bold"><td colspan="3" style="padding:8px 10px">إجمالي الخصومات</td><td style="text-align:center;white-space:nowrap;color:#9B3B2E">'
      || private.money((select coalesce(sum((x->>'disc')::numeric), 0) from jsonb_array_elements(r->'discounts') x)) || '</td><td></td></tr></table>'
    else '' end ||
    case when jsonb_array_length(r->'items') > 0 then$b$);
  if d = d0 then raise exception 'report_html patch did not match'; end if;
  execute d;
end $do$;
