-- Performance: evaluate auth.uid() once per query instead of once per row
-- in RLS policies (Supabase advisor 0003 auth_rls_initplan). Semantics unchanged.
do $$
declare
  r record;
  v_qual text;
  v_check text;
  v_sql text;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        (qual ~ 'auth\.uid\(\)' and qual !~* 'select auth\.uid\(\)')
        or (with_check ~ 'auth\.uid\(\)' and with_check !~* 'select auth\.uid\(\)')
      )
  loop
    v_qual := replace(r.qual, 'auth.uid()', '(select auth.uid())');
    v_check := replace(r.with_check, 'auth.uid()', '(select auth.uid())');
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if v_qual is not null then
      v_sql := v_sql || ' using (' || v_qual || ')';
    end if;
    if v_check is not null then
      v_sql := v_sql || ' with check (' || v_check || ')';
    end if;
    execute v_sql;
  end loop;
end $$;

-- Two identical unique indexes on club_employees (club_id, employee_code): keep one.
drop index if exists public.club_employees_club_code_uq;
