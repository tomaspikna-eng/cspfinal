begin;

-- Series rounds can exist before their dates are known.
alter table public.events
  alter column starts_at drop not null;

create table if not exists public.event_series_roster (
  series_id uuid not null references public.event_series(id) on delete cascade,
  player_identity_id uuid not null references public.player_identities(id) on delete restrict,
  display_name text not null,
  user_id uuid references public.profiles(id) on delete set null,
  seed_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (series_id, player_identity_id),
  constraint event_series_roster_display_name_check
    check (length(btrim(display_name)) between 1 and 160),
  constraint event_series_roster_seed_order_check check (seed_order >= 0)
);

create index if not exists event_series_roster_series_order_idx
  on public.event_series_roster(series_id, active desc, seed_order, display_name);

alter table public.event_series_roster enable row level security;

drop policy if exists event_series_roster_owner_all on public.event_series_roster;
create policy event_series_roster_owner_all
on public.event_series_roster
for all
to authenticated
using (
  exists (
    select 1
    from public.event_series s
    where s.id=event_series_roster.series_id
      and (
        s.owner_id=(select auth.uid())
        or coalesce(public.is_admin((select auth.uid())),false)
      )
  )
)
with check (
  exists (
    select 1
    from public.event_series s
    where s.id=event_series_roster.series_id
      and (
        s.owner_id=(select auth.uid())
        or coalesce(public.is_admin((select auth.uid())),false)
      )
  )
);

revoke all on public.event_series_roster from anon;
grant select,insert,update,delete on public.event_series_roster to authenticated;
grant all on public.event_series_roster to service_role;

drop trigger if exists event_series_roster_set_updated_at on public.event_series_roster;
create trigger event_series_roster_set_updated_at
before update on public.event_series_roster
for each row execute function public.set_updated_at();

create or replace function private.sync_series_roster_from_tournament_player()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_series_id uuid;
begin
  if new.player_identity_id is null then
    return new;
  end if;

  select e.series_id
    into v_series_id
  from public.tournaments t
  join public.events e on e.id=t.source_event_id
  where t.id=new.tournament_id;

  if v_series_id is null then
    return new;
  end if;

  insert into public.event_series_roster(
    series_id,player_identity_id,display_name,user_id,seed_order,active
  )
  values(
    v_series_id,new.player_identity_id,btrim(new.name),new.user_id,
    coalesce(new.seed,0),true
  )
  on conflict(series_id,player_identity_id) do update
  set display_name=excluded.display_name,
      user_id=coalesce(excluded.user_id,public.event_series_roster.user_id),
      seed_order=case
        when public.event_series_roster.seed_order=0 then excluded.seed_order
        else public.event_series_roster.seed_order
      end,
      active=true,
      updated_at=now();

  return new;
end;
$$;

revoke all on function private.sync_series_roster_from_tournament_player()
  from public,anon,authenticated;

drop trigger if exists tournament_players_sync_series_roster on public.tournament_players;
create trigger tournament_players_sync_series_roster
after insert or update of name,user_id,player_identity_id,seed
on public.tournament_players
for each row execute function private.sync_series_roster_from_tournament_player();

-- Creates a series from any existing tournament. The tournament may be any
-- round in the series; all other rounds are created without dates.
create or replace function public.create_event_series_from_tournament(
  p_tournament_id uuid,
  p_title text,
  p_round_count integer,
  p_current_round integer default 1,
  p_visibility text default 'public'
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_t public.tournaments%rowtype;
  v_source public.events%rowtype;
  v_series_id uuid;
  v_event_id uuid;
  v_current_event_id uuid;
  v_event_ids jsonb := '[]'::jsonb;
  v_title text := nullif(btrim(p_title),'');
  v_i integer;
  v_current_starts_at timestamptz;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  select * into v_t
  from public.tournaments
  where id=p_tournament_id
    and (owner_id=v_user or coalesce(public.is_admin(v_user),false))
  for update;

  if v_t.id is null then raise exception 'TOURNAMENT_NOT_FOUND_OR_FORBIDDEN'; end if;
  if v_title is null then raise exception 'SERIES_TITLE_REQUIRED'; end if;
  if p_round_count is null or p_round_count<2 or p_round_count>52 then
    raise exception 'SERIES_ROUND_COUNT_MUST_BE_2_TO_52';
  end if;
  if p_current_round is null or p_current_round<1 or p_current_round>p_round_count then
    raise exception 'SERIES_CURRENT_ROUND_OUT_OF_RANGE';
  end if;
  if p_visibility not in ('public','unlisted','private') then
    raise exception 'INVALID_VISIBILITY';
  end if;

  if v_t.source_event_id is not null then
    select * into v_source
    from public.events
    where id=v_t.source_event_id
    for update;

    if v_source.series_id is not null then
      insert into public.event_series_roster(
        series_id,player_identity_id,display_name,user_id,seed_order,active
      )
      select
        v_source.series_id,tp.player_identity_id,btrim(tp.name),tp.user_id,
        coalesce(tp.seed,0),true
      from public.tournament_players tp
      where tp.tournament_id=v_t.id
        and tp.player_identity_id is not null
      on conflict(series_id,player_identity_id) do update
      set display_name=excluded.display_name,
          user_id=coalesce(excluded.user_id,public.event_series_roster.user_id),
          active=true,
          updated_at=now();

      return jsonb_build_object(
        'series_id',v_source.series_id,
        'current_event_id',v_source.id,
        'current_round',v_source.series_round_number,
        'created',false
      );
    end if;
  end if;

  v_current_starts_at :=
    coalesce(
      v_source.starts_at,
      case
        when v_t.date is not null then
          ((v_t.date::timestamp + time '09:00') at time zone 'Europe/Bratislava')
        else null
      end
    );

  insert into public.event_series(
    owner_id,club_id,title,event_type,sport,discipline,total_rounds,status,visibility
  )
  values(
    v_t.owner_id,v_source.club_id,v_title,'Turnaj',v_t.sport,v_t.discipline,
    p_round_count,'published',p_visibility
  )
  returning id into v_series_id;

  for v_i in 1..p_round_count loop
    if v_i=p_current_round and v_source.id is not null then
      update public.events
      set title=format('%s · %s. kolo',v_title,v_i),
          event_type='Turnaj',
          sport=v_t.sport,
          discipline=v_t.discipline,
          location_text=coalesce(v_t.venue,location_text),
          city=coalesce(v_t.city,city),
          starts_at=v_current_starts_at,
          visibility=p_visibility,
          status='published',
          series_id=v_series_id,
          series_round_number=v_i
      where id=v_source.id
      returning id into v_event_id;
    else
      insert into public.events(
        owner_id,club_id,title,event_type,sport,discipline,location_text,city,
        starts_at,visibility,status,registration_enabled,registration_deadline,
        max_participants,series_id,series_round_number
      )
      values(
        v_t.owner_id,
        v_source.club_id,
        format('%s · %s. kolo',v_title,v_i),
        'Turnaj',
        v_t.sport,
        v_t.discipline,
        case when v_i=p_current_round then v_t.venue else null end,
        case when v_i=p_current_round then v_t.city else null end,
        case when v_i=p_current_round then v_current_starts_at else null end,
        p_visibility,
        'published',
        case when v_i=p_current_round then v_t.registration_enabled else false end,
        case when v_i=p_current_round then v_t.registration_deadline else null end,
        case when v_i=p_current_round then v_t.max_participants else null end,
        v_series_id,
        v_i
      )
      returning id into v_event_id;
    end if;

    if v_i=p_current_round then
      v_current_event_id:=v_event_id;
    end if;
    v_event_ids:=v_event_ids||jsonb_build_array(v_event_id);
  end loop;

  update public.tournaments
  set source_event_id=v_current_event_id,
      config=coalesce(config,'{}'::jsonb)
        || jsonb_build_object(
          'source_event_id',v_current_event_id,
          'source_series_id',v_series_id,
          'series_round_number',p_current_round
        ),
      updated_at=now()
  where id=v_t.id;

  insert into public.event_series_roster(
    series_id,player_identity_id,display_name,user_id,seed_order,active
  )
  select
    v_series_id,tp.player_identity_id,btrim(tp.name),tp.user_id,
    coalesce(tp.seed,0),true
  from public.tournament_players tp
  where tp.tournament_id=v_t.id
    and tp.player_identity_id is not null
  on conflict(series_id,player_identity_id) do update
  set display_name=excluded.display_name,
      user_id=coalesce(excluded.user_id,public.event_series_roster.user_id),
      seed_order=excluded.seed_order,
      active=true,
      updated_at=now();

  return jsonb_build_object(
    'series_id',v_series_id,
    'current_event_id',v_current_event_id,
    'current_round',p_current_round,
    'round_count',p_round_count,
    'event_ids',v_event_ids,
    'created',true
  );
end;
$$;

revoke all on function public.create_event_series_from_tournament(
  uuid,text,integer,integer,text
) from public,anon;
grant execute on function public.create_event_series_from_tournament(
  uuid,text,integer,integer,text
) to authenticated,service_role;

-- Preserve a roster identity when the tournament wizard syncs a draft.
create or replace function public.sync_draft_tournament_players(
  p_tournament_id uuid,
  p_players jsonb
)
returns setof public.tournament_players
language plpgsql
security definer
set search_path='public','pg_temp'
as $$
declare
  v_status text;
  item jsonb;
  n integer:=0;
  v_user_id uuid;
  v_player_identity_id uuid;
begin
  select status into v_status
  from public.tournaments t
  where t.id=p_tournament_id
    and (t.owner_id=auth.uid() or public.is_admin(auth.uid()))
  for update;

  if v_status is null then
    raise exception 'Tournament not found or access denied';
  end if;

  if v_status not in ('draft','ready','active')
     or exists(select 1 from public.matches m where m.tournament_id=p_tournament_id) then
    raise exception 'Player list is locked after matches are created';
  end if;

  delete from public.tournament_groups where tournament_id=p_tournament_id;
  delete from public.tournament_players where tournament_id=p_tournament_id;

  for item in
    select * from jsonb_array_elements(coalesce(p_players,'[]'::jsonb))
  loop
    n:=n+1;
    v_user_id:=nullif(item->>'user_id','')::uuid;
    v_player_identity_id:=nullif(item->>'player_identity_id','')::uuid;

    insert into public.tournament_players(
      tournament_id,name,user_id,player_identity_id,seed
    )
    values(
      p_tournament_id,
      nullif(trim(item->>'name'),''),
      v_user_id,
      v_player_identity_id,
      coalesce((item->>'seed')::integer,n)
    );
  end loop;

  return query
    select * from public.tournament_players
    where tournament_id=p_tournament_id
    order by seed;
end;
$$;

revoke all on function public.sync_draft_tournament_players(uuid,jsonb)
  from public,anon;
grant execute on function public.sync_draft_tournament_players(uuid,jsonb)
  to authenticated,service_role;

-- Backfill persistent rosters for existing series.
insert into public.event_series_roster(
  series_id,player_identity_id,display_name,user_id,seed_order,active
)
select distinct on (e.series_id,tp.player_identity_id)
  e.series_id,
  tp.player_identity_id,
  btrim(tp.name),
  tp.user_id,
  coalesce(tp.seed,0),
  true
from public.events e
join public.tournaments t on t.source_event_id=e.id
join public.tournament_players tp on tp.tournament_id=t.id
where e.series_id is not null
  and tp.player_identity_id is not null
order by
  e.series_id,tp.player_identity_id,
  e.series_round_number desc nulls last,tp.created_at desc
on conflict(series_id,player_identity_id) do update
set display_name=excluded.display_name,
    user_id=coalesce(excluded.user_id,public.event_series_roster.user_id),
    active=true,
    updated_at=now();

-- Generic optional multiplier for a configured final series round.
create or replace view public.event_series_round_scores
with (security_invoker = true)
as
select
  s.id as series_id,
  s.title as series_title,
  s.total_rounds,
  nullif(s.ranking_config ->> 'best_results_count','')::integer as best_results_count,
  e.id as event_id,
  e.title as event_title,
  e.series_round_number,
  e.starts_at as event_starts_at,
  t.id as tournament_id,
  t.completed_at as tournament_completed_at,
  tr.id as tournament_result_id,
  tp.id as tournament_player_id,
  tp.player_identity_id,
  coalesce(tr.user_id,tp.user_id) as profile_id,
  tp.name as player_name,
  tr.final_position,
  public.event_series_points_for_position(s.ranking_config,tr.final_position)
    * case
        when e.series_round_number=s.total_rounds
          then greatest(
            1,
            coalesce(
              nullif(s.ranking_config->>'final_round_multiplier','')::integer,
              1
            )
          )
        else 1
      end as points,
  tr.matches_played,
  tr.wins,
  tr.losses,
  tr.score_for,
  tr.score_against
from public.event_series s
join public.events e on e.series_id=s.id
join public.tournaments t on t.source_event_id=e.id
join public.tournament_results tr on tr.tournament_id=t.id
join public.tournament_players tp
  on tp.id=tr.tournament_player_id
 and tp.tournament_id=t.id
where s.visibility='public'
  and s.status in ('published','completed')
  and t.status in ('completed','archived')
  and tr.final_position is not null
  and tp.player_identity_id is not null;

comment on view public.event_series_round_scores is
  'One public score row per player and completed series round. Optional final_round_multiplier applies only to the last configured series round.';

commit;
