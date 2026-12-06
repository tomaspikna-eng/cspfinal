create index if not exists club_customers_created_by_idx
  on public.club_customers(created_by)
  where created_by is not null;
create index if not exists club_monthly_passes_created_by_idx
  on public.club_monthly_passes(created_by)
  where created_by is not null;
create index if not exists club_customer_visits_created_by_idx
  on public.club_customer_visits(created_by)
  where created_by is not null;

drop policy if exists club_customers_owner_all on public.club_customers;
create policy club_customers_owner_all
on public.club_customers
for all to authenticated
using (
  exists (
    select 1 from public.clubs c
    where c.id = club_customers.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
)
with check (
  exists (
    select 1 from public.clubs c
    where c.id = club_customers.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
);

drop policy if exists club_monthly_passes_owner_all on public.club_monthly_passes;
create policy club_monthly_passes_owner_all
on public.club_monthly_passes
for all to authenticated
using (
  exists (
    select 1 from public.clubs c
    where c.id = club_monthly_passes.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
)
with check (
  exists (
    select 1 from public.clubs c
    where c.id = club_monthly_passes.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
);

drop policy if exists club_customer_visits_owner_all on public.club_customer_visits;
create policy club_customer_visits_owner_all
on public.club_customer_visits
for all to authenticated
using (
  exists (
    select 1 from public.clubs c
    where c.id = club_customer_visits.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
)
with check (
  exists (
    select 1 from public.clubs c
    where c.id = club_customer_visits.club_id
      and (c.owner_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
);
