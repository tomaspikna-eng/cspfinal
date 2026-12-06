create or replace function public.search_club_manager_profiles(
  p_query text,
  p_limit integer default 10
)
returns table (
  id uuid,
  full_name text,
  role text,
  plan text,
  avatar_url text,
  city text
)
language sql
stable
security definer
set search_path = ''
as $$
  with input as (
    select
      replace(replace(btrim(coalesce(p_query,'')), '%', ''), '_', '') as term,
      least(greatest(coalesce(p_limit,10),1),20) as lim,
      auth.uid() as uid
  )
  select
    p.id,
    p.full_name,
    p.role::text,
    public.current_plan(p.id)::text,
    p.avatar_url,
    p.city
  from public.profiles p
  cross join input i
  where i.uid is not null
    and public.has_club_manager_access(i.uid)
    and length(i.term) >= 2
    and (
      p.full_name ilike '%' || i.term || '%'
      or (
        position('@' in i.term) > 1
        and lower(coalesce(p.email,'')) = lower(i.term)
      )
    )
  order by
    case when p.id=i.uid then 0 else 1 end,
    case when p.role::text='player' then 0 else 1 end,
    p.full_name asc
  limit (select lim from input);
$$;

revoke all on function public.search_club_manager_profiles(text,integer) from public;
grant execute on function public.search_club_manager_profiles(text,integer) to authenticated, service_role;

create unique index if not exists club_customers_profile_per_club_uidx
  on public.club_customers(club_id,csp_profile_id)
  where csp_profile_id is not null;
