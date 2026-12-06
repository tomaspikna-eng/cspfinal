create table if not exists public.club_customers (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  customer_code text not null default ('CSP-C-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8))),
  full_name text not null,
  email text,
  phone text,
  csp_profile_id uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (club_id, customer_code)
);

create index if not exists club_customers_club_name_idx on public.club_customers(club_id, full_name);
create index if not exists club_customers_csp_profile_idx on public.club_customers(csp_profile_id) where csp_profile_id is not null;

create table if not exists public.club_monthly_passes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  customer_id uuid not null references public.club_customers(id) on delete cascade,
  valid_from date not null,
  valid_until date not null,
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'EUR' check (currency = 'EUR'),
  payment_provider text not null default 'stripe',
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','failed','refunded')),
  stripe_checkout_session_id text unique,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until >= valid_from)
);

create index if not exists club_monthly_passes_customer_idx on public.club_monthly_passes(customer_id, valid_until desc);
create index if not exists club_monthly_passes_club_paid_idx on public.club_monthly_passes(club_id, payment_status, paid_at desc);

create table if not exists public.club_customer_visits (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  customer_id uuid not null references public.club_customers(id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  source text not null default 'manual',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists club_customer_visits_customer_idx on public.club_customer_visits(customer_id, checked_in_at desc);
create index if not exists club_customer_visits_club_idx on public.club_customer_visits(club_id, checked_in_at desc);

alter table public.club_customers enable row level security;
alter table public.club_monthly_passes enable row level security;
alter table public.club_customer_visits enable row level security;

drop policy if exists club_customers_owner_all on public.club_customers;
create policy club_customers_owner_all on public.club_customers
for all to authenticated
using (exists(select 1 from public.clubs c where c.id=club_customers.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))))
with check (exists(select 1 from public.clubs c where c.id=club_customers.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))));

drop policy if exists club_monthly_passes_owner_all on public.club_monthly_passes;
create policy club_monthly_passes_owner_all on public.club_monthly_passes
for all to authenticated
using (exists(select 1 from public.clubs c where c.id=club_monthly_passes.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))))
with check (exists(select 1 from public.clubs c where c.id=club_monthly_passes.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))));

drop policy if exists club_customer_visits_owner_all on public.club_customer_visits;
create policy club_customer_visits_owner_all on public.club_customer_visits
for all to authenticated
using (exists(select 1 from public.clubs c where c.id=club_customer_visits.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))))
with check (exists(select 1 from public.clubs c where c.id=club_customer_visits.club_id and (c.owner_id=auth.uid() or public.is_admin(auth.uid()))));

grant select, insert, update, delete on public.club_customers to authenticated;
grant select, insert, update, delete on public.club_monthly_passes to authenticated;
grant select, insert, update, delete on public.club_customer_visits to authenticated;
