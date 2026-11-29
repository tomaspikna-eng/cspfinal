begin;

-- Create a new tournament series independently from any existing tournament.
-- Dates can be assigned later per round.
create or replace function public.create_blank_event_series(
  p_title text,
  p_sport text,
  p_discipline text,
  p_round_count integer,
  p_visibility text default 'public'
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_series_id uuid;
  v_event_id uuid;
  v_event_ids jsonb := '[]'::jsonb;
  v_title text := nullif(btrim(p_title),'');
  v_sport text := nullif(btrim(p_sport),'');
  v_discipline text := nullif(btrim(p_discipline),'');
  v_i integer;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if v_title is null then raise exception 'SERIES_TITLE_REQUIRED'; end if;
  if v_sport is null then raise exception 'SERIES_SPORT_REQUIRED'; end if;
  if v_discipline is null then raise exception 'SERIES_DISCIPLINE_REQUIRED'; end if;
  if p_round_count is null or p_round_count<2 or p_round_count>52 then
    raise exception 'SERIES_ROUND_COUNT_MUST_BE_2_TO_52';
  end if;
  if p_visibility not in ('public','unlisted','private') then
    raise exception 'INVALID_VISIBILITY';
  end if;

  insert into public.event_series(
    owner_id,title,event_type,sport,discipline,total_rounds,status,visibility
  )
  values(
    v_user,v_title,'Turnaj',v_sport,v_discipline,p_round_count,'published',p_visibility
  )
  returning id into v_series_id;

  for v_i in 1..p_round_count loop
    insert into public.events(
      owner_id,title,event_type,sport,discipline,starts_at,
      visibility,status,registration_enabled,series_id,series_round_number
    )
    values(
      v_user,
      format('%s · %s. kolo',v_title,v_i),
      'Turnaj',
      v_sport,
      v_discipline,
      null,
      p_visibility,
      'published',
      false,
      v_series_id,
      v_i
    )
    returning id into v_event_id;

    v_event_ids:=v_event_ids||jsonb_build_array(v_event_id);
  end loop;

  return jsonb_build_object(
    'series_id',v_series_id,
    'round_count',p_round_count,
    'event_ids',v_event_ids
  );
end;
$$;

revoke all on function public.create_blank_event_series(text,text,text,integer,text)
from public,anon;
grant execute on function public.create_blank_event_series(text,text,text,integer,text)
to authenticated,service_role;

create or replace function public.get_event_series_roster(
  p_series_id uuid
)
returns table(
  player_identity_id uuid,
  display_name text,
  user_id uuid,
  seed_order integer,
  active boolean
)
language sql
stable
security definer
set search_path=''
as $$
  select r.player_identity_id,r.display_name,r.user_id,r.seed_order,r.active
  from public.event_series_roster r
  join public.event_series s on s.id=r.series_id
  where r.series_id=p_series_id
    and (
      s.owner_id=auth.uid()
      or coalesce(public.is_admin(auth.uid()),false)
    )
  order by r.active desc,r.seed_order,r.display_name;
$$;

revoke all on function public.get_event_series_roster(uuid) from public,anon;
grant execute on function public.get_event_series_roster(uuid)
to authenticated,service_role;

create or replace function public.add_event_series_roster_player(
  p_series_id uuid,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := nullif(btrim(p_name),'');
  v_identity public.player_identities%rowtype;
  v_order integer;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if v_name is null then raise exception 'PLAYER_NAME_REQUIRED'; end if;

  if not exists(
    select 1
    from public.event_series s
    where s.id=p_series_id
      and (s.owner_id=v_user or coalesce(public.is_admin(v_user),false))
  ) then
    raise exception 'SERIES_NOT_FOUND_OR_FORBIDDEN';
  end if;

  v_identity := public.resolve_or_create_player_identity(
    v_name,null,'series_roster'
  );

  select coalesce(max(r.seed_order),0)+1
  into v_order
  from public.event_series_roster r
  where r.series_id=p_series_id;

  insert into public.event_series_roster(
    series_id,player_identity_id,display_name,user_id,seed_order,active
  )
  values(
    p_series_id,v_identity.id,v_identity.display_name,
    v_identity.claimed_profile_id,v_order,true
  )
  on conflict(series_id,player_identity_id) do update
  set display_name=excluded.display_name,
      user_id=coalesce(excluded.user_id,public.event_series_roster.user_id),
      active=true,
      updated_at=now();

  return jsonb_build_object(
    'player_identity_id',v_identity.id,
    'display_name',v_identity.display_name
  );
end;
$$;

revoke all on function public.add_event_series_roster_player(uuid,text)
from public,anon;
grant execute on function public.add_event_series_roster_player(uuid,text)
to authenticated,service_role;

create or replace function public.set_event_series_roster_active(
  p_series_id uuid,
  p_player_identity_id uuid,
  p_active boolean
)
returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  if not exists(
    select 1
    from public.event_series s
    where s.id=p_series_id
      and (s.owner_id=v_user or coalesce(public.is_admin(v_user),false))
  ) then
    raise exception 'SERIES_NOT_FOUND_OR_FORBIDDEN';
  end if;

  update public.event_series_roster
  set active=coalesce(p_active,false),updated_at=now()
  where series_id=p_series_id
    and player_identity_id=p_player_identity_id;

  return found;
end;
$$;

revoke all on function public.set_event_series_roster_active(uuid,uuid,boolean)
from public,anon;
grant execute on function public.set_event_series_roster_active(uuid,uuid,boolean)
to authenticated,service_role;

create or replace function public.set_event_series_round_date(
  p_event_id uuid,
  p_date date
)
returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  update public.events e
  set starts_at=case
        when p_date is null then null
        else ((p_date::timestamp + time '10:00')
              at time zone 'Europe/Bratislava')
      end,
      updated_at=now()
  where e.id=p_event_id
    and e.series_id is not null
    and (
      e.owner_id=v_user
      or coalesce(public.is_admin(v_user),false)
    );

  return found;
end;
$$;

revoke all on function public.set_event_series_round_date(uuid,date)
from public,anon;
grant execute on function public.set_event_series_round_date(uuid,date)
to authenticated,service_role;

commit;

notify pgrst, 'reload schema';
