alter table public.clubs
  add column if not exists monthly_pass_price_cents integer;

update public.clubs c
set monthly_pass_price_cents = coalesce(
  (
    select mp.amount_cents
    from public.club_monthly_passes mp
    where mp.club_id=c.id
      and mp.payment_status='paid'
    group by mp.amount_cents
    order by count(*) desc, max(mp.paid_at) desc nulls last
    limit 1
  ),
  5000
)
where c.monthly_pass_price_cents is null;

alter table public.clubs
  alter column monthly_pass_price_cents set default 5000,
  alter column monthly_pass_price_cents set not null;

alter table public.clubs
  drop constraint if exists clubs_monthly_pass_price_cents_check;

alter table public.clubs
  add constraint clubs_monthly_pass_price_cents_check
  check (monthly_pass_price_cents between 100 and 1000000);

create or replace function public.apply_club_monthly_pass_price()
returns trigger
language plpgsql
security invoker
set search_path='public','pg_temp'
as $$
declare
  v_price integer;
begin
  if new.payment_provider='manual' then
    select c.monthly_pass_price_cents
      into v_price
    from public.clubs c
    where c.id=new.club_id;

    if v_price is null then
      raise exception 'MONTHLY_PASS_PRICE_NOT_SET';
    end if;

    new.amount_cents := v_price;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_apply_club_monthly_pass_price on public.club_monthly_passes;
create trigger trg_apply_club_monthly_pass_price
before insert on public.club_monthly_passes
for each row
execute function public.apply_club_monthly_pass_price();
