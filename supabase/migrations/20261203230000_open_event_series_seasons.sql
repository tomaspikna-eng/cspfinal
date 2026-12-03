-- Open-ended seasons for event series (weekly club tournaments).
--
-- * total_rounds may now be NULL: an open season with no fixed number of
--   rounds. Rounds are added one at a time with start_next_series_round().
-- * create_event_series_from_tournament(): p_round_count NULL creates an open
--   season and only the current round (no empty placeholder rounds).
-- * finish_event_series(): ends a season at any time and removes rounds that
--   were planned but never played.
-- Existing series with a fixed number of rounds keep working unchanged.

begin;

alter table public.event_series
  alter column total_rounds drop not null;

-- ---------------------------------------------------------------------------
-- Create a series from a tournament. p_round_count NULL = open season.
-- ---------------------------------------------------------------------------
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
set search_path to ''
as $function$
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
  v_first integer;
  v_last integer;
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
  if p_round_count is not null and (p_round_count<2 or p_round_count>52) then
    raise exception 'SERIES_ROUND_COUNT_MUST_BE_2_TO_52';
  end if;
  if p_current_round is null or p_current_round<1
     or p_current_round>coalesce(p_round_count,52) then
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
      insert into public.event_series_roster(series_id,player_identity_id,display_name,user_id,seed_order,active)
      select
        v_source.series_id,tp.player_identity_id,btrim(tp.name),tp.user_id,coalesce(tp.seed,0),true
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

  -- Fixed series: create every round up front (previous behaviour).
  -- Open season: create only the current round.
  if p_round_count is null then
    v_first := p_current_round;
    v_last := p_current_round;
  else
    v_first := 1;
    v_last := p_round_count;
  end if;

  for v_i in v_first..v_last loop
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
    v_series_id,tp.player_identity_id,btrim(tp.name),tp.user_id,coalesce(tp.seed,0),true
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
$function$;

-- ---------------------------------------------------------------------------
-- Start the next round of a series: reuses the first planned round that has
-- no tournament yet, otherwise adds a new round. The new round copies venue,
-- sport and tournament format from the previous round and returns a draft
-- tournament whose player list is the series roster.
-- ---------------------------------------------------------------------------
create or replace function public.start_next_series_round(
  p_series_id uuid,
  p_starts_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user uuid := auth.uid();
  v_s public.event_series%rowtype;
  v_last public.events%rowtype;
  v_last_t public.tournaments%rowtype;
  v_next public.events%rowtype;
  v_round integer;
  v_format text;
  v_starts timestamptz;
  v_sport text;
  v_discipline text;
  v_export jsonb;
  v_carry jsonb := '{}'::jsonb;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  select * into v_s
  from public.event_series
  where id=p_series_id
    and (owner_id=v_user or coalesce(public.is_admin(v_user),false))
  for update;
  if v_s.id is null then raise exception 'SERIES_NOT_FOUND_OR_FORBIDDEN'; end if;
  if v_s.status in ('completed','cancelled') then raise exception 'SERIES_FINISHED'; end if;

  -- A round that was started but not played yet is resumed instead of
  -- creating another one (protects against double clicks).
  select e.* into v_next
  from public.events e
  join public.tournaments t on t.source_event_id=e.id
  where e.series_id=v_s.id
    and e.status<>'cancelled'
    and t.status='draft'
  order by e.series_round_number desc
  limit 1;

  if v_next.id is not null then
    if p_starts_at is not null then
      update public.events set starts_at=p_starts_at where id=v_next.id;
      update public.tournaments
      set date=(p_starts_at at time zone 'Europe/Bratislava')::date, updated_at=now()
      where source_event_id=v_next.id and status='draft';
    end if;
    return jsonb_build_object(
      'tournament_id',(select t.id from public.tournaments t where t.source_event_id=v_next.id order by t.created_at desc limit 1),
      'source_event_id',v_next.id,
      'series_id',v_s.id,
      'event_id',v_next.id,
      'round',v_next.series_round_number,
      'resumed',true
    );
  end if;

  -- Most recent round that already has a tournament: used as the template.
  select e.* into v_last
  from public.events e
  where e.series_id=v_s.id
    and exists(select 1 from public.tournaments t where t.source_event_id=e.id)
  order by e.series_round_number desc
  limit 1;

  if v_last.id is not null then
    select t.* into v_last_t
    from public.tournaments t
    where t.source_event_id=v_last.id
    order by t.created_at desc
    limit 1;
  end if;

  v_sport := coalesce(nullif(v_last.sport,''),nullif(v_last_t.sport,''),nullif(v_s.sport,''));
  v_discipline := coalesce(nullif(v_last.discipline,''),nullif(v_last_t.discipline,''),nullif(v_s.discipline,''));
  if v_sport is null or v_discipline is null then
    raise exception 'SERIES_SPORT_AND_DISCIPLINE_REQUIRED';
  end if;

  -- Same time of day as the previous round, on the requested day (default today).
  v_starts := coalesce(
    p_starts_at,
    case when v_last.starts_at is not null then
      ((current_date + (v_last.starts_at at time zone 'Europe/Bratislava')::time)
        at time zone 'Europe/Bratislava')
    else now() end
  );

  -- A planned round without a tournament (fixed series) is used first.
  select e.* into v_next
  from public.events e
  where e.series_id=v_s.id
    and e.status<>'cancelled'
    and not exists(select 1 from public.tournaments t where t.source_event_id=e.id)
  order by e.series_round_number
  limit 1
  for update;

  if v_next.id is null then
    select coalesce(max(e.series_round_number),0)+1 into v_round
    from public.events e
    where e.series_id=v_s.id;
    if v_round>52 then raise exception 'SERIES_ROUND_LIMIT_52'; end if;

    insert into public.events(
      owner_id,club_id,title,event_type,sport,discipline,location_text,city,
      starts_at,visibility,status,registration_enabled,series_id,series_round_number
    )
    values(
      v_s.owner_id,v_s.club_id,format('%s · %s. kolo',v_s.title,v_round),
      coalesce(nullif(v_s.event_type,''),'Turnaj'),v_sport,v_discipline,
      v_last.location_text,v_last.city,v_starts,v_s.visibility,'published',false,
      v_s.id,v_round
    )
    returning * into v_next;

    if v_s.total_rounds is not null and v_round>v_s.total_rounds then
      update public.event_series set total_rounds=v_round where id=v_s.id;
    end if;
  else
    update public.events
    set starts_at=coalesce(p_starts_at,starts_at,v_starts),
        sport=coalesce(nullif(sport,''),v_sport),
        discipline=coalesce(nullif(discipline,''),v_discipline),
        location_text=coalesce(location_text,v_last.location_text),
        city=coalesce(city,v_last.city),
        status='published'
    where id=v_next.id
    returning * into v_next;
  end if;

  v_format := coalesce(nullif(v_last_t.format,''),'rr');
  if v_format not in ('rr','sko','dko','rr_sko','rr_dko','karty') then
    v_format := 'rr';
  end if;

  v_export := public.export_event_to_tournament(
    v_next.id,v_format,v_last_t.groups_count,v_last_t.advance_count
  );

  -- Carry the previous round's match settings over to the new draft.
  if v_last_t.config ? 'race_to' then
    v_carry := v_carry || jsonb_build_object('race_to',v_last_t.config->'race_to');
  end if;
  if v_last_t.config ? 'third_place_playoff' then
    v_carry := v_carry || jsonb_build_object('third_place_playoff',v_last_t.config->'third_place_playoff');
  end if;
  v_carry := v_carry || jsonb_build_object('source_series_id',v_s.id,'series_round_number',v_next.series_round_number);

  update public.tournaments
  set config=coalesce(config,'{}'::jsonb) || v_carry,
      updated_at=now()
  where id=(v_export->>'tournament_id')::uuid
    and status='draft';

  return v_export || jsonb_build_object(
    'series_id',v_s.id,
    'event_id',v_next.id,
    'round',v_next.series_round_number
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- End a season at any time. Planned rounds that were never played are
-- removed (or cancelled if someone already pre-registered for them).
-- ---------------------------------------------------------------------------
create or replace function public.finish_event_series(p_series_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user uuid := auth.uid();
  v_s public.event_series%rowtype;
  v_removed integer := 0;
  v_cancelled integer := 0;
  v_played integer := 0;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  select * into v_s
  from public.event_series
  where id=p_series_id
    and (owner_id=v_user or coalesce(public.is_admin(v_user),false))
  for update;
  if v_s.id is null then raise exception 'SERIES_NOT_FOUND_OR_FORBIDDEN'; end if;
  if v_s.status='completed' then
    return jsonb_build_object('series_id',v_s.id,'status','completed','already_finished',true);
  end if;

  if exists(
    select 1 from public.events e
    join public.tournaments t on t.source_event_id=e.id
    where e.series_id=v_s.id and t.status not in ('completed','archived','draft')
  ) then
    raise exception 'SERIES_HAS_RUNNING_ROUND';
  end if;

  update public.events e
  set status='cancelled'
  where e.series_id=v_s.id
    and e.status<>'cancelled'
    and not exists(select 1 from public.tournaments t where t.source_event_id=e.id)
    and exists(select 1 from public.event_preregistrations r where r.event_id=e.id);
  get diagnostics v_cancelled = row_count;

  delete from public.events e
  where e.series_id=v_s.id
    and not exists(select 1 from public.tournaments t where t.source_event_id=e.id)
    and not exists(select 1 from public.event_preregistrations r where r.event_id=e.id);
  get diagnostics v_removed = row_count;

  select count(*) into v_played
  from public.events e
  where e.series_id=v_s.id
    and exists(select 1 from public.tournaments t where t.source_event_id=e.id);

  update public.event_series
  set status='completed',
      total_rounds=null
  where id=v_s.id;

  return jsonb_build_object(
    'series_id',v_s.id,
    'status','completed',
    'played_rounds',v_played,
    'removed_rounds',v_removed,
    'cancelled_rounds',v_cancelled
  );
end;
$function$;

revoke all on function public.start_next_series_round(uuid,timestamptz) from public,anon;
grant execute on function public.start_next_series_round(uuid,timestamptz) to authenticated,service_role;
revoke all on function public.finish_event_series(uuid) from public,anon;
grant execute on function public.finish_event_series(uuid) to authenticated,service_role;

commit;
