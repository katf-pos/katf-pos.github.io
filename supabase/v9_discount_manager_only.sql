-- v9: الخصم للمدير والمالك بس (الموظف مبيقدرش يعمل خصم حتى بموافقة)
do $do$
declare d text := pg_get_functiondef('public.create_order'::regproc); d0 text := d;
begin
  d := replace(d, $a$    if private.has_role('manager') then appr := me;
    else
      appr := private.verify_manager(p->>'approver_user', p->>'approver_pw');
      if appr is null then return jsonb_build_object('error', 'الخصم محتاج موافقة مدير (اسم المستخدم والباسورد غلط)'); end if;
    end if;$a$,
  $b$    if private.has_role('manager') then appr := me;
    else
      return jsonb_build_object('error', 'الخصم للمدير بس');
    end if;$b$);
  if d = d0 then if position('الخصم للمدير بس' in d) > 0 then return; end if; raise exception 'create_order patch did not match'; end if;
  execute d;
end $do$;
