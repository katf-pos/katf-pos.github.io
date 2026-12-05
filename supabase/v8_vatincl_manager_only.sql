-- v8: السعر شامل الضريبة للمدير والمالك بس
do $do$
declare d text := pg_get_functiondef('public.create_order'::regproc); d0 text := d;
begin
  d := replace(d, $a$incl := coalesce((p->>'vat_incl')::boolean, s.vat_incl);$a$,
    $b$incl := case when private.has_role('manager') then coalesce((p->>'vat_incl')::boolean, s.vat_incl) else s.vat_incl end;$b$);
  if d = d0 then if position('private.has_role(''manager'') then coalesce((p->>''vat_incl'')' in d) > 0 then return; end if; raise exception 'create_order patch did not match'; end if;
  execute d;
end $do$;

-- الفاتورة اللي عليها خصم: إلغاؤها للمالك بس (أو بموافقة المالك)
do $do$
declare d text := pg_get_functiondef('public.void_order'::regproc); d0 text := d;
begin
  d := replace(d, $a$  if private.has_role('manager') then who := me; else who := private.verify_manager(p_user, p_pw); end if;
  if who is null then return jsonb_build_object('error', 'إلغاء الفاتورة محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into o from public.orders where id = p_id for update;
  if o.id is null then raise exception 'الفاتورة مش موجودة'; end if;$a$,
  $b$  select * into o from public.orders where id = p_id for update;
  if o.id is null then raise exception 'الفاتورة مش موجودة'; end if;
  if coalesce(o.disc, 0) > 0 then
    if private.has_role('owner') then who := me; else who := private.verify_manager(p_user, p_pw); end if;
    if who is null or (select role from public.staff where id = who) <> 'owner' then
      return jsonb_build_object('error', 'الفاتورة دي عليها خصم، وإلغاؤها محتاج موافقة المالك');
    end if;
  else
    if private.has_role('manager') then who := me; else who := private.verify_manager(p_user, p_pw); end if;
    if who is null then return jsonb_build_object('error', 'إلغاء الفاتورة محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
  end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'اكتب سبب الإلغاء'; end if;$b$);
  if d = d0 then if position('موافقة المالك' in d) > 0 then return; end if; raise exception 'void_order patch did not match'; end if;
  execute d;
end $do$;
