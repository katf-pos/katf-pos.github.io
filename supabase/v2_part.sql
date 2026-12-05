-- =====================================================================
-- كتف · الإصدار 2: طرق دفع المصروف، تقفيل الحسابات، تقارير الشيفتات التلقائية، إيميل احترافي
-- =====================================================================

-- طريقة دفع المصروف: من الخزنة (الدرج) / إنستاباي / فودافون كاش / كاش من بره الخزنة
alter table public.cash_moves add column if not exists pay_method text not null default 'drawer';
update public.cash_moves set pay_method = 'outside' where not from_drawer and pay_method = 'drawer';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cash_moves_pay_method_chk') then
    alter table public.cash_moves add constraint cash_moves_pay_method_chk check (pay_method in ('drawer','instapay','vodafone','outside'));
  end if;
end $$;

drop function if exists public.cash_add(text, text, numeric, boolean, text);
create or replace function public.cash_add(p_kind text, p_category text, p_amount numeric, p_from_drawer boolean default true, p_note text default '', p_pay text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); sh public.shifts := private.open_shift_row(); b date := coalesce(sh.biz, public.biz_date()); cat text; pm text;
begin
  if p_kind not in ('exp','wd','in') then raise exception 'نوع غير صحيح'; end if;
  if coalesce(p_amount,0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if coalesce(trim(p_note),'') = '' then raise exception 'اكتب البيان'; end if;
  pm := case when p_kind <> 'exp' then 'drawer'
             when p_pay in ('drawer','instapay','vodafone','outside') then p_pay
             when coalesce(p_from_drawer, true) then 'drawer' else 'outside' end;
  cat := case p_kind when 'exp' then coalesce(nullif(trim(p_category),''),'أخرى') when 'wd' then 'مسحوبات طوارئ' else 'فلوس حي' end;
  insert into public.cash_moves(biz, shift_id, kind, category, amount, from_drawer, pay_method, note, created_by)
  values (b, sh.id, p_kind, cat, p_amount, pm = 'drawer', pm, trim(p_note), me);
  perform private.audit(p_kind, jsonb_build_object('amount', p_amount, 'category', cat, 'note', p_note, 'pay', pm));
  if (select mail_cash from public.settings where id = 1) and p_kind in ('exp','wd') then
    perform private.send_mail(case when p_kind = 'wd' then '⚠ سحب نقدي · ' else 'مصروف · ' end || private.money(p_amount) || ' · ' || private.staff_name(me),
      private.mail_wrap(case when p_kind = 'wd' then 'سحب نقدي / مسحوبات طوارئ' else 'تسجيل مصروف' end, 'بواسطة ' || private.staff_name(me),
        private.m_table(private.m_row('المبلغ', private.money(p_amount), true) || private.m_row('البند', cat) || private.m_row('البيان', p_note) ||
          private.m_row('طريقة الدفع', private.pay_name(pm)) ||
          private.m_row('الشيفت', case sh.type when 'm' then 'الصباحي' when 'e' then 'المسائي' else 'خارج الشيفت' end))));
  end if;
end $$;
grant execute on function public.cash_add(text, text, numeric, boolean, text, text) to authenticated;

create or replace function private.pay_name(p text) returns text language sql immutable as $$
  select case p when 'drawer' then 'من الخزنة (درج الكاشير)' when 'instapay' then 'إنستاباي' when 'vodafone' then 'فودافون كاش'
    when 'outside' then 'كاش من بره الخزنة' when 'cash' then 'كاش' when 'visa' then 'فيزا' when 'wallet' then 'محفظة إلكترونية' else coalesce(p,'') end
$$;

-- استلام الخامات: طريقة الدفع بقت نفس طرق دفع المصروف
create or replace function public.batch_receive(p_ing uuid, p_qty numeric, p_cost numeric, p_prod date, p_exp date, p_supplier text, p_pay text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := private.need('manager'); i public.ingredients; bid uuid; base numeric; pm text;
begin
  select * into i from public.ingredients where id = p_ing for update;
  if i.id is null then raise exception 'الخامة مش موجودة'; end if;
  if coalesce(p_qty,0) <= 0 then raise exception 'الكمية لازم أكبر من صفر'; end if;
  if p_exp is not null and p_prod is not null and p_exp < p_prod then raise exception 'تاريخ الانتهاء قبل الإنتاج'; end if;
  insert into public.batches(ingredient_id, qty, remaining, cost, prod_date, exp_date, supplier, created_by)
  values (p_ing, p_qty, p_qty, coalesce(p_cost,0), p_prod, p_exp, coalesce(p_supplier,''), me) returning id into bid;
  insert into public.stock_moves(ingredient_id, batch_id, qty, kind, note, created_by) values (p_ing, bid, p_qty, 'receive', coalesce(p_supplier,''), me);
  base := greatest(i.stock, 0);
  update public.ingredients set stock = stock + p_qty,
    unit_cost = case when coalesce(p_cost,0) > 0 then round((base * i.unit_cost + p_cost) / (base + p_qty), 6) else unit_cost end
  where id = p_ing;
  perform private.audit('batch', jsonb_build_object('name', i.name, 'qty', p_qty, 'cost', p_cost, 'exp', p_exp));
  pm := case p_pay when 'cash' then 'drawer' when 'bank' then 'outside' else p_pay end;
  if coalesce(p_cost,0) > 0 and pm in ('drawer','instapay','vodafone','outside') then
    perform public.cash_add('exp', 'تكاليف خامات', p_cost, pm = 'drawer',
      'استلام ' || i.name || ' ' || p_qty || case when coalesce(p_supplier,'') <> '' then ' من ' || p_supplier else '' end, pm);
  end if;
end $$;

-- ---------------------------------------------------------------- تصميم الإيميل
create or replace function private.mail_wrap(p_title text, p_sub text, p_body text)
returns text language sql stable as $$
  select '<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;padding:0;background:#ECE5D6">'
  || '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#ECE5D6;padding:26px 12px;color:#2B2F26">'
  || '<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;margin:auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #DDD3BF">'
  || '<tr><td style="background:#4B5442;padding:26px 28px 22px;border-bottom:4px solid #D6C29A">'
  ||   '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
  ||   '<td style="vertical-align:middle"><div style="font-size:11px;letter-spacing:4px;color:#B89B6A;font-family:Arial,sans-serif">KATF · SPECIALTY CAFÉ</div>'
  ||   '<div style="font-size:22px;font-weight:bold;color:#F3EADA;margin-top:6px">'||private.esc(p_title)||'</div>'
  ||   '<div style="font-size:13px;color:#D6C29A;margin-top:4px">'||private.esc(p_sub)||'</div></td>'
  ||   '<td width="74" style="vertical-align:middle;text-align:left"><img src="https://katf-pos.github.io/assets/katf-logo.jpg" width="66" height="66" alt="كتف" style="display:block;border-radius:50%;border:2px solid #D6C29A"></td>'
  ||   '</tr></table></td></tr>'
  || '<tr><td style="padding:22px 26px 8px">'||coalesce(p_body,'')||'</td></tr>'
  || '<tr><td style="background:#F6F1E7;border-top:1px solid #E6DCC8;padding:14px 26px;font-size:11px;color:#6B7260;line-height:1.8">'
  ||   'تقرير آلي من نظام كتف · اتبعت '||to_char(now() at time zone 'Africa/Cairo','YYYY-MM-DD · HH24:MI')||' بتوقيت القاهرة'
  ||   '<br>الأرقام دي من السيستم مباشرة. ضريبة الدخل تقديرية للمتابعة، والإقرار الرسمي مع المحاسب.</td></tr>'
  || '</table></div></body></html>'
$$;

create or replace function private.m_h(t text) returns text language sql immutable as $$
  select '<div style="margin:22px 0 10px;font-size:15px;font-weight:bold;color:#3A4134">'
    || '<span style="display:inline-block;width:4px;height:16px;background:#D6C29A;border-radius:2px;vertical-align:-3px;margin-left:8px"></span>'||private.esc(t)||'</div>'
$$;
create or replace function private.m_table(rows text) returns text language sql immutable as $$
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin-bottom:6px;border:1px solid #EDE4D3;border-radius:10px">'||coalesce(rows,'')||'</table>'
$$;
create or replace function private.m_row(a text, b text, bold boolean default false)
returns text language sql immutable as $$
  select '<tr><td style="padding:9px 12px;border-bottom:1px solid #F0E9DB;color:'||case when bold then '#2B2F26;font-weight:bold' else '#5E6650' end||'">'||private.esc(a)
   ||'</td><td style="padding:9px 12px;border-bottom:1px solid #F0E9DB;text-align:left;white-space:nowrap;'
   ||case when bold then 'font-weight:bold;color:#3A4134' else 'color:#2B2F26' end||'">'||private.esc(b)||'</td></tr>'
$$;
-- سطر إجمالي مميز (صافي الربح)
create or replace function private.m_total(a text, b text) returns text language sql immutable as $$
  select '<tr><td style="padding:11px 12px;background:#4B5442;color:#F3EADA;font-weight:bold">'||private.esc(a)
   ||'</td><td style="padding:11px 12px;background:#4B5442;color:#D6C29A;font-weight:bold;text-align:left;white-space:nowrap;font-size:16px">'||private.esc(b)||'</td></tr>'
$$;
-- مربعات الأرقام الرئيسية
create or replace function private.m_tiles(items jsonb) returns text language sql immutable as $$
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="6" style="margin:0 -6px 4px"><tr>'
   || string_agg('<td width="25%" style="vertical-align:top;background:'||case when (x->>'dark')::boolean then '#4B5442' else '#F6F1E7' end
        ||';border-radius:12px;padding:12px 12px 13px;border:1px solid '||case when (x->>'dark')::boolean then '#4B5442' else '#E6DCC8' end||'">'
        ||'<div style="font-size:11px;color:'||case when (x->>'dark')::boolean then '#D6C29A' else '#6B7260' end||'">'||private.esc(x->>'l')||'</div>'
        ||'<div style="font-size:17px;font-weight:bold;margin-top:5px;white-space:nowrap;color:'||case when (x->>'dark')::boolean then '#FFFFFF' else '#3A4134' end||'">'||private.esc(x->>'v')||'</div>'
        ||coalesce('<div style="font-size:11px;margin-top:3px;color:'||case when (x->>'dark')::boolean then '#E6D7B8' else '#8A9A6E' end||'">'||private.esc(x->>'s')||'</div>','')
        ||'</td>', '')
   || '</tr></table>'
  from jsonb_array_elements(items) x
$$;
-- أعمدة أفقية (طرق الدفع / الأصناف / المصروفات)
create or replace function private.m_bars(items jsonb) returns text language sql immutable as $$
  with t as (select x->>'k' k, coalesce((x->>'v')::numeric,0) v, x->>'s' s, coalesce(x->>'c','#B89B6A') c from jsonb_array_elements(items) x),
       mx as (select greatest(max(v), 0.01) m from t)
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;margin-bottom:6px">'
   || coalesce(string_agg('<tr><td width="30%" style="padding:6px 0 6px 10px;color:#3A4134">'||private.esc(k)||coalesce('<span style="color:#8C927F;font-size:11px"> · '||private.esc(s)||'</span>','')||'</td>'
        ||'<td style="padding:6px 0"><div style="background:#F3EDE1;border-radius:6px;height:12px;width:100%"><div style="background:'||c||';border-radius:6px;height:12px;width:'
        ||greatest(round(v / mx.m * 100), case when v > 0 then 2 else 0 end)||'%"></div></div></td>'
        ||'<td width="24%" style="padding:6px 10px 6px 0;text-align:left;white-space:nowrap;font-weight:bold;color:#2B2F26">'||private.money(v)||'</td></tr>', '' order by v desc),'')
   || '</table>'
  from t, mx
$$;

create or replace function private.report_html(r jsonb, extra text default '')
returns text language sql stable as $$
  select
    private.m_tiles(jsonb_build_array(
      jsonb_build_object('l','إجمالي المبيعات','v',private.money((r->>'gross')::numeric),'s',(r->>'n')||' طلب','dark',true),
      jsonb_build_object('l','متوسط الفاتورة','v',private.money((r->>'avg')::numeric)),
      jsonb_build_object('l','مجمل الربح','v',private.money((r->>'gp')::numeric),
        's', case when (r->>'net')::numeric > 0 then 'هامش '||round((r->>'gp')::numeric/(r->>'net')::numeric*100,1)||'%' else null end),
      jsonb_build_object('l','صافي الربح','v',private.money((r->>'np')::numeric),'dark',true,
        's', case when (r->>'net')::numeric > 0 then 'هامش '||round((r->>'np')::numeric/(r->>'net')::numeric*100,1)||'%' else null end))) ||
    private.m_h('طرق الدفع') || private.m_bars(jsonb_build_array(
      jsonb_build_object('k','كاش','v',r->'pay'->'cash'->'amt','s',(r->'pay'->'cash'->>'n')||' طلب','c','#4B5442'),
      jsonb_build_object('k','إنستاباي','v',r->'pay'->'instapay'->'amt','s',(r->'pay'->'instapay'->>'n')||' طلب','c','#B89B6A'),
      jsonb_build_object('k','فيزا','v',r->'pay'->'visa'->'amt','s',(r->'pay'->'visa'->>'n')||' طلب','c','#8A9A6E'),
      jsonb_build_object('k','محفظة إلكترونية','v',r->'pay'->'wallet'->'amt','s',(r->'pay'->'wallet'->>'n')||' طلب','c','#D6C29A'))) ||
    private.m_h('قائمة الدخل') || private.m_table(
      private.m_row('إجمالي المبيعات', private.money((r->>'gross')::numeric)) ||
      private.m_row('(−) ضريبة القيمة المضافة ' || (r->>'vat_rate') || '%', private.money((r->>'vat')::numeric)) ||
      private.m_row('صافي المبيعات', private.money((r->>'net')::numeric), true) ||
      private.m_row('(−) تكلفة البضاعة المباعة', private.money((r->>'cost')::numeric)) ||
      private.m_row('مجمل الربح', private.money((r->>'gp')::numeric), true) ||
      coalesce((select string_agg(private.m_row('(−) ' || k, private.money(v::numeric)), '') from jsonb_each_text(r->'exp') e(k, v)), '') ||
      private.m_row('(−) هالك وعجز جرد', private.money((r->>'shrink')::numeric)) ||
      private.m_row('ربح التشغيل', private.money((r->>'op')::numeric), true) ||
      private.m_row('(−) ضريبة الدخل التقديرية ' || (r->>'inc_tax_rate') || '%', private.money((r->>'inc_tax')::numeric)) ||
      private.m_total('صافي الربح بعد الضرائب', private.money((r->>'np')::numeric))) ||
    private.m_h('الخزنة') || private.m_table(
      private.m_row('مبيعات كاش دخلت الدرج', private.money((r->'pay'->'cash'->>'amt')::numeric)) ||
      private.m_row('مصروفات اتدفعت من الدرج', private.money((r->>'exp_cash')::numeric)) ||
      private.m_row('مسحوبات طوارئ / سحب نقدي', private.money((r->>'wd')::numeric)) ||
      private.m_row('إيداعات فلوس حي', private.money((r->>'cin')::numeric)) ||
      private.m_row('خصومات', private.money((r->>'disc')::numeric)) ||
      private.m_row('فواتير ملغاة', (r->>'void_n') || ' · ' || private.money((r->>'void_amt')::numeric))) ||
    case when coalesce((r->>'exp_all')::numeric,0) > 0 then private.m_h('المصروفات حسب طريقة الدفع') || private.m_bars(jsonb_build_array(
      jsonb_build_object('k','من الخزنة','v',r->'exp_pay'->'drawer','c','#4B5442'),
      jsonb_build_object('k','إنستاباي','v',r->'exp_pay'->'instapay','c','#B89B6A'),
      jsonb_build_object('k','فودافون كاش','v',r->'exp_pay'->'vodafone','c','#9B3B2E'),
      jsonb_build_object('k','من بره الخزنة','v',r->'exp_pay'->'outside','c','#8A9A6E'))) else '' end ||
    case when jsonb_array_length(r->'shifts') > 0 then private.m_h('الشيفتات') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #EDE4D3"><tr style="background:#F6F1E7;color:#5E6650">'
      || '<th style="padding:8px 10px;text-align:right">الشيفت</th><th style="padding:8px;text-align:right">الموجودين</th><th style="padding:8px;text-align:left">المبيعات</th><th style="padding:8px 10px;text-align:left">الدرج</th></tr>' ||
      (select string_agg('<tr><td style="padding:9px 10px;border-top:1px solid #F0E9DB;font-weight:bold;white-space:nowrap">'
         || case x->>'type' when 'm' then 'الصباحي' else 'المسائي' end || '<div style="font-weight:normal;font-size:11px;color:#8C927F">' || (x->>'biz') || '</div></td>'
         || '<td style="padding:9px 8px;border-top:1px solid #F0E9DB;color:#5E6650">' || private.esc(coalesce((select string_agg(p, '، ') from jsonb_array_elements_text(x->'people') p), '—')) || '</td>'
         || '<td style="padding:9px 8px;border-top:1px solid #F0E9DB;text-align:left;white-space:nowrap;font-weight:bold">' || private.money((x->>'gross')::numeric) || '</td>'
         || '<td style="padding:9px 10px;border-top:1px solid #F0E9DB;text-align:left;white-space:nowrap;color:'
         || case when (x->>'variance')::numeric < 0 then '#9B3B2E' when (x->>'variance')::numeric > 0 then '#9A6416' else '#3F6B3A' end || '">'
         || case when x->>'variance' is null then (case when x->>'status' = 'open' then 'مفتوح' else 'لم يُعد الدرج' end)
             when (x->>'variance')::numeric < 0 then 'عجز ' || private.money(abs((x->>'variance')::numeric))
             when (x->>'variance')::numeric > 0 then 'زيادة ' || private.money((x->>'variance')::numeric)
             else 'مظبوط ✓' end || '</td></tr>', '' order by x->>'biz', x->>'type' desc)
       from jsonb_array_elements(r->'shifts') x) || '</table>'
    else '' end ||
    case when jsonb_array_length(r->'items') > 0 then private.m_h('الأكثر مبيعًا') || private.m_bars((
      select jsonb_agg(jsonb_build_object('k', x->>'name', 'v', x->'amt', 's', '× ' || (x->>'q'))) from (select x from jsonb_array_elements(r->'items') x limit 8) t)) else '' end ||
    case when jsonb_array_length(r->'staff') > 0 then private.m_h('أداء الموظفين') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;border:1px solid #EDE4D3"><tr style="background:#F6F1E7;color:#5E6650">'
      || '<th style="padding:8px 10px;text-align:right">الموظف</th><th style="padding:8px">طلبات</th><th style="padding:8px">مبيعات</th><th style="padding:8px">خصومات</th><th style="padding:8px">إلغاء</th><th style="padding:8px">سحب</th></tr>' ||
      (select string_agg('<tr><td style="padding:8px 10px;border-top:1px solid #F0E9DB;font-weight:bold">' || private.esc(x->>'name') || '<div style="font-weight:normal;font-size:11px;color:#8C927F">' ||
         case x->>'role' when 'owner' then 'المالك' when 'manager' then 'مدير' else 'موظف' end || '</div></td><td style="text-align:center;border-top:1px solid #F0E9DB">' || (x->>'n') ||
         '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'sales')::numeric) || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'disc')::numeric) ||
         '</td><td style="text-align:center;border-top:1px solid #F0E9DB">' || (x->>'voids') || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || private.money((x->>'wd')::numeric) || '</td></tr>', '')
       from jsonb_array_elements(r->'staff') x) || '</table>'
    else '' end ||
    coalesce(extra, '')
$$;

create or replace function private.stock_alerts_html() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(private.m_h('تنبيهات المخزون') ||
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #F1DAD5;background:#FFFBFA">' ||
    string_agg('<tr><td style="padding:8px 10px;border-bottom:1px solid #F6E5E1;font-weight:bold">' || private.esc(i.name) || '</td>'
      || '<td style="padding:8px;border-bottom:1px solid #F6E5E1;color:#5E6650">' || to_char(i.stock,'FM999,999,990.##') || ' ' || case i.unit when 'g' then 'جرام' when 'ml' then 'مل' else 'قطعة' end
      || coalesce(' · ينتهي ' || (select min(b.exp_date)::text from public.batches b where b.ingredient_id = i.id and b.remaining > 0), '') || '</td>'
      || '<td style="padding:8px 10px;border-bottom:1px solid #F6E5E1;text-align:left"><span style="display:inline-block;padding:2px 10px;border-radius:99px;font-size:11px;font-weight:bold;'
      || case when i.stock <= 0 then 'background:#9B3B2E;color:#fff">نفد' when i.stock <= i.min_qty then 'background:#F1DAD5;color:#9B3B2E">قرب يخلص' else 'background:#F3E3C6;color:#9A6416">ينتهي قريب' end
      || '</span></td></tr>', '') || '</table>', '')
  from public.ingredients i
  where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches b where b.ingredient_id = i.id and b.remaining > 0 and b.exp_date <= public.biz_date() + 7))
$$;

-- تقرير اليوم: الشيفتين + مجموعهم
create or replace function private.day_mail_html(p_biz date, r jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare sm jsonb; se jsonb; cmp text := '';
begin
  select private.report(null, null, id) into sm from public.shifts where biz = p_biz and type = 'm';
  select private.report(null, null, id) into se from public.shifts where biz = p_biz and type = 'e';
  if sm is not null or se is not null then
    cmp := private.m_h('الصباحي + المسائي = اليوم') ||
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #EDE4D3">'
      || '<tr style="background:#F6F1E7;color:#5E6650"><th style="padding:8px 10px;text-align:right">البند</th><th style="padding:8px">الصباحي</th><th style="padding:8px">المسائي</th><th style="padding:8px;background:#4B5442;color:#D6C29A">إجمالي اليوم</th></tr>'
      || (select string_agg('<tr><td style="padding:8px 10px;border-top:1px solid #F0E9DB;color:#5E6650">' || l || '</td>'
           || '<td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || a || '</td><td style="text-align:center;border-top:1px solid #F0E9DB;white-space:nowrap">' || b || '</td>'
           || '<td style="text-align:center;border-top:1px solid #F0E9DB;font-weight:bold;background:#FBF8F2;white-space:nowrap">' || c || '</td></tr>', '' order by o)
          from (values
            (1, 'المبيعات', private.money((sm->>'gross')::numeric), private.money((se->>'gross')::numeric), private.money((r->>'gross')::numeric)),
            (2, 'عدد الطلبات', coalesce(sm->>'n','0'), coalesce(se->>'n','0'), r->>'n'),
            (3, 'كاش', private.money((sm->'pay'->'cash'->>'amt')::numeric), private.money((se->'pay'->'cash'->>'amt')::numeric), private.money((r->'pay'->'cash'->>'amt')::numeric)),
            (4, 'إلكتروني (إنستاباي/فيزا/محفظة)',
               private.money(coalesce((sm->>'gross')::numeric,0) - coalesce((sm->'pay'->'cash'->>'amt')::numeric,0)),
               private.money(coalesce((se->>'gross')::numeric,0) - coalesce((se->'pay'->'cash'->>'amt')::numeric,0)),
               private.money((r->>'gross')::numeric - (r->'pay'->'cash'->>'amt')::numeric)),
            (5, 'مصروفات', private.money((sm->>'exp_all')::numeric), private.money((se->>'exp_all')::numeric), private.money((r->>'exp_all')::numeric)),
            (6, 'خصومات', private.money((sm->>'disc')::numeric), private.money((se->>'disc')::numeric), private.money((r->>'disc')::numeric))
          ) v(o, l, a, b, c)) || '</table>';
  end if;
  return cmp;
end $$;

create or replace function private.close_day_core(p_biz date, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; r jsonb; dn text; cmp text;
begin
  perform pg_advisory_xact_lock(hashtext('katf-day-' || p_biz::text));
  if exists (select 1 from public.days where biz = p_biz) then return jsonb_build_object('already', true); end if;
  for sh in select id from public.shifts where biz = p_biz and status = 'open' loop
    perform private.close_shift_core(sh.id, null, '{}', '', true);
  end loop;
  r := private.report(p_biz, p_biz);
  cmp := private.day_mail_html(p_biz, r);
  insert into public.days(biz, closed_by, auto, summary, emailed) values (p_biz, case when p_auto then null else auth.uid() end, p_auto, r, true);
  perform private.audit('day_close', jsonb_build_object('biz', p_biz, 'auto', p_auto));
  dn := (array['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'])[extract(dow from p_biz)::int + 1];
  perform private.send_mail('تقفيل يوم ' || p_biz || ' (' || dn || ') · مبيعات ' || private.money((r->>'gross')::numeric) || ' · صافي ' || private.money((r->>'np')::numeric),
    private.mail_wrap('تقفيل حساب اليوم', dn || ' ' || p_biz || ' · الشيفتين مع بعض' || case when p_auto then ' · تقفيل تلقائي 1:30' else '' end,
      cmp || private.report_html(r, private.stock_alerts_html())));
  if extract(dow from p_biz) = 5 then perform private.period_mail('week', p_biz - 6, p_biz); end if;
  if extract(day from p_biz + 1) = 1 then perform private.period_mail('month', date_trunc('month', p_biz)::date, p_biz); end if;
  return jsonb_build_object('ok', true, 'report', r);
end $$;

-- الشيفت الصباحي بيتقفل لوحده بعد 4:30 العصر لو حد نسي يقفله، وتقريره بيتبعت على الإيميل
create or replace function public.cron_tick() returns void
language plpgsql security definer set search_path = public as $$
declare loc timestamp := now() at time zone 'Africa/Cairo'; b date := public.biz_date(); sh public.shifts;
begin
  if extract(hour from loc) >= 17 or (extract(hour from loc) = 16 and extract(minute from loc) >= 30) then
    select * into sh from public.shifts where biz = b and type = 'm' and status = 'open';
    if sh.id is not null then
      perform private.close_shift_core(sh.id, null, '{}', 'تقفيل تلقائي بعد نهاية الشيفت الصباحي', true);
    end if;
  end if;
  if (extract(hour from loc) = 1 and extract(minute from loc) >= 30) or extract(hour from loc) between 2 and 5 then
    if not exists (select 1 from public.days where biz = b)
       and (exists (select 1 from public.orders where biz = b) or exists (select 1 from public.shifts where biz = b)) then
      perform private.close_day_core(b, true);
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- تقفيل الحسابات (يومي / أسبوعي / شهري)
-- الأسبوع من السبت للجمعة، والشهر ميلادي
create or replace function private.period_bounds(p_kind text, p_ref date, out p_from date, out p_to date)
language sql immutable as $$
  select case p_kind when 'week' then p_ref - ((extract(dow from p_ref)::int + 1) % 7) when 'month' then date_trunc('month', p_ref)::date else p_ref end,
         case p_kind when 'week' then p_ref - ((extract(dow from p_ref)::int + 1) % 7) + 6 when 'month' then (date_trunc('month', p_ref) + interval '1 month - 1 day')::date else p_ref end
$$;

create or replace function public.closing(p_kind text, p_ref date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f date; t date; pf date; pt date; r jsonb; pr jsonb; today date := public.biz_date(); open_days int; total_days int;
begin
  perform private.need('owner');
  if p_kind not in ('day','week','month') then raise exception 'نوع تقفيل غير صحيح'; end if;
  select * into f, t from private.period_bounds(p_kind, p_ref);
  select * into pf, pt from private.period_bounds(p_kind, f - 1);
  pr := private.report(pf, pt);
  r := private.report(f, t);
  select count(*) filter (where d.biz is null and (exists (select 1 from public.orders o where o.biz = g::date) or exists (select 1 from public.shifts s where s.biz = g::date))),
         count(*)
    into open_days, total_days
    from generate_series(f, least(t, today), interval '1 day') g left join public.days d on d.biz = g::date;
  return jsonb_build_object('kind', p_kind, 'from', f, 'to', t, 'report', r,
    'prev', jsonb_build_object('from', pf, 'to', pt, 'gross', pr->'gross', 'np', pr->'np', 'n', pr->'n', 'net', pr->'net', 'cost', pr->'cost', 'exp_total', pr->'exp_total', 'avg', pr->'avg'),
    'status', case when t >= today then 'running' when open_days > 0 then 'pending' else 'closed' end,
    'open_days', open_days,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('biz', g::date, 'closed', d.biz is not null, 'auto', d.auto, 'closed_at', d.closed_at,
                'gross', coalesce((select sum(total) from public.orders o where o.biz = g::date and o.status = 'paid'),0),
                'n', (select count(*) from public.orders o where o.biz = g::date and o.status = 'paid'),
                'exp', coalesce((select sum(amount) from public.cash_moves c where c.biz = g::date and c.kind = 'exp'),0)) order by g), '[]')
             from generate_series(f, least(t, today), interval '1 day') g left join public.days d on d.biz = g::date));
end $$;

create or replace function public.closing_history(p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare today date := public.biz_date(); ref date; f date; t date; r jsonb; out jsonb := '[]'; i int;
begin
  perform private.need('owner');
  ref := today;
  for i in 1..(case p_kind when 'day' then 14 when 'week' then 8 else 12 end) loop
    select * into f, t from private.period_bounds(p_kind, ref);
    r := private.report(f, t);
    out := out || jsonb_build_array(jsonb_build_object('from', f, 'to', t, 'gross', r->'gross', 'n', r->'n', 'net', r->'net', 'cost', r->'cost', 'gp', r->'gp',
      'exp', r->'exp_total', 'np', r->'np', 'closed', t < today and not exists (
        select 1 from generate_series(f, t, interval '1 day') g where not exists (select 1 from public.days d where d.biz = g::date)
          and (exists (select 1 from public.orders o where o.biz = g::date) or exists (select 1 from public.shifts s where s.biz = g::date)))));
    ref := f - 1;
    exit when ref < coalesce((select min(biz) from public.orders), today) and i >= 3;
  end loop;
  return out;
end $$;

-- الداشبورد: اتجاه آخر 14 يوم + مبيعات بالساعة
create or replace function public.dashboard() returns jsonb
language plpgsql security definer set search_path = public as $$
declare b date := public.biz_date();
begin
  perform private.need('owner');
  return jsonb_build_object('biz', b, 'report', private.report(b, b), 'live', public.shift_live(),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('biz', g::date, 'amt', coalesce((select sum(total) from public.orders o where o.biz = g::date and o.status = 'paid'),0)) order by g), '[]')
              from generate_series(b - 13, b, interval '1 day') g),
    'month', private.report(date_trunc('month', b)::date, b),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'stock', i.stock, 'min', i.min_qty, 'max', i.max_qty,
                'exp', (select min(exp_date) from public.batches x where x.ingredient_id = i.id and x.remaining > 0))), '[]')
               from public.ingredients i where i.active and (i.stock <= i.min_qty or exists (select 1 from public.batches x where x.ingredient_id = i.id and x.remaining > 0 and x.exp_date <= b + 7))),
    'recent', (select coalesce(jsonb_agg(x), '[]') from (select a.at, a.action, a.details, private.staff_name(a.by) who from public.audit_log a
               where a.action in ('void','wd','exp','discount','approve_fail','waste','adj','product_edit','drawer','staff_edit') order by a.at desc limit 15) x),
    'mail', (select coalesce(jsonb_agg(x), '[]') from (select at, subject, status from public.mail_log order by at desc limit 5) x));
end $$;

grant execute on function public.closing(text, date), public.closing_history(text) to authenticated;
revoke execute on function public.closing(text, date), public.closing_history(text) from anon, public;
revoke execute on function private.pay_name(text), private.m_tiles(jsonb), private.m_bars(jsonb), private.m_total(text, text), private.day_mail_html(date, jsonb), private.period_bounds(text, date) from public, anon, authenticated;
revoke execute on function public.bootstrap(text,text,text,text,text,text) from anon, authenticated, public;

-- الإعدادات لعمر بس (حتى لو فيه مالك تاني)
alter table public.staff add column if not exists is_admin boolean not null default false;
update public.staff set is_admin = true where username = 'omar';
create or replace function private.need_admin() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare me uuid := private.need('owner');
begin
  if not exists (select 1 from public.staff where id = me and is_admin) then raise exception 'غير مصرح: الإعدادات لعمر بس'; end if;
  return me;
end $$;
revoke execute on function private.need_admin() from public, anon, authenticated;
create or replace function public.settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  update public.settings set
    owner_email = coalesce(nullif(trim(p->>'owner_email'),''), owner_email),
    mail_sale = coalesce((p->>'mail_sale')::boolean, mail_sale), mail_cash = coalesce((p->>'mail_cash')::boolean, mail_cash), mail_shift = coalesce((p->>'mail_shift')::boolean, mail_shift),
    vat = coalesce((p->>'vat')::numeric, vat), vat_incl = coalesce((p->>'vat_incl')::boolean, vat_incl), inc_tax = coalesce((p->>'inc_tax')::numeric, inc_tax),
    addr = coalesce(p->>'addr', addr), phone = coalesce(p->>'phone', phone), tax_no = coalesce(p->>'tax_no', tax_no), footer = coalesce(p->>'footer', footer),
    copies = coalesce((p->>'copies')::int, copies), idle_min = coalesce((p->>'idle_min')::int, idle_min), updated_at = now()
  where id = 1;
  perform private.audit('settings', p);
end $$;
create or replace function public.set_mail_key(p_key text, p_from text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  update private.secrets set resend_key = nullif(trim(p_key),''), mail_from = coalesce(nullif(trim(p_from),''), mail_from) where id = 1;
  perform private.audit('mail_key', '{}');
end $$;
create or replace function public.mail_test() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin();
  perform private.send_mail('رسالة تجريبية من نظام كتف', private.mail_wrap('الإيميل شغال ✓', 'لو الرسالة دي وصلتك، يبقى التقارير هتوصلك أوتوماتيك.', ''));
end $$;
