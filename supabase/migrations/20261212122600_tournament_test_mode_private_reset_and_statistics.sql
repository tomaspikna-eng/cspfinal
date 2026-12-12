
-- Test mode is opt-in. Existing tournament records retain their current visibility.
alter table public.tournaments add column if not exists test_mode boolean not null default false;
alter table public.tournaments add constraint tournaments_test_mode_private_check check (not test_mode or visibility='private');

create table private.tournament_test_draws (
 tournament_id uuid primary key references public.tournaments(id) on delete cascade,
 state jsonb not null,
 captured_at timestamptz not null default now()
);
alter table private.tournament_test_draws enable row level security;
revoke all on private.tournament_test_draws from public, anon, authenticated;

create or replace function private.tournament_has_played_matches(p_id uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from public.matches m where m.tournament_id=p_id and (
   m.started_at is not null or m.completed_at is not null or m.winner_id is not null
   or coalesce(m.score1,0)<>0 or coalesce(m.score2,0)<>0
   or m.status in ('live','in_progress','completed','forfeited','disputed')
   or exists(select 1 from public.score_events se where se.match_id=m.id)
 )) or exists(select 1 from public.tournament_results r where r.tournament_id=p_id)
 or exists(select 1 from public.tournament_phases ph where ph.tournament_id=p_id and ph.phase_number>1);
$f$;
revoke all on function private.tournament_has_played_matches(uuid) from public,anon,authenticated;

create or replace function private.guard_tournament_test_mode()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if new.test_mode then
  if new.format='karty' then raise exception 'TEST_MODE_CARD_TOURNAMENT_NOT_SUPPORTED'; end if;
  if new.visibility<>'private' then raise exception 'TEST_MODE_MUST_BE_PRIVATE'; end if;
  if new.status in ('completed','archived') then raise exception 'TEST_MODE_CANNOT_COMPLETE'; end if;
  if tg_op='UPDATE' and not old.test_mode and (old.status in ('completed','archived') or private.tournament_has_played_matches(old.id)) then
   raise exception 'TEST_MODE_REAL_RESULTS_EXIST';
  end if;
 end if;
 if tg_op='UPDATE' and old.test_mode and not new.test_mode then
  if new.visibility<>'public' or new.status not in ('draft','ready') or private.tournament_has_played_matches(old.id) then
   raise exception 'TEST_MODE_RESET_REQUIRED';
  end if;
 end if;
 return new;
end;
$f$;
revoke all on function private.guard_tournament_test_mode() from public,anon,authenticated;
create trigger tournaments_guard_test_mode before insert or update on public.tournaments
 for each row execute function private.guard_tournament_test_mode();

create or replace function private.capture_tournament_test_draw()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if exists(select 1 from public.tournaments t where t.id=new.tournament_id and t.test_mode)
    and not private.tournament_has_played_matches(new.tournament_id) then
  insert into private.tournament_test_draws(tournament_id,state,captured_at)
   values(new.tournament_id,new.state,now())
   on conflict(tournament_id) do update set state=excluded.state,captured_at=excluded.captured_at;
 end if;
 return new;
end;
$f$;
revoke all on function private.capture_tournament_test_draw() from public,anon,authenticated;
create trigger capture_test_draw after insert or update of state on public.tournament_bracket_states
 for each row execute function private.capture_tournament_test_draw();

-- Only the tournament owner may change the mode. Reset and publication are one transaction.
create or replace function public.set_tournament_test_mode(p_tournament_id uuid,p_test_mode boolean)
returns public.tournaments language plpgsql security definer set search_path='' as $f$
declare
 t public.tournaments;
 v_state jsonb;
 v_has_progress boolean;
 v_phase uuid;
 v_player_count int;
 v_clean_count int;
begin
 if auth.uid() is null or p_test_mode is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 select * into t from public.tournaments where id=p_tournament_id and owner_id=auth.uid() for update;
 if t.id is null then raise exception 'TOURNAMENT_ACCESS_DENIED'; end if;
 if t.test_mode=p_test_mode then return t; end if;
 if t.format='karty' then raise exception 'TEST_MODE_CARD_TOURNAMENT_NOT_SUPPORTED'; end if;
 if t.status in ('completed','archived') then raise exception 'TOURNAMENT_ALREADY_CLOSED'; end if;
 perform 1 from public.matches m where m.tournament_id=t.id for update;
 v_has_progress:=private.tournament_has_played_matches(t.id);
 if p_test_mode then
  if v_has_progress then raise exception 'TEST_MODE_REAL_RESULTS_EXIST'; end if;
  delete from private.tournament_test_draws where tournament_id=t.id;
  insert into private.tournament_test_draws(tournament_id,state)
   select tournament_id,state from public.tournament_bracket_states where tournament_id=t.id;
  update public.tournaments set test_mode=true,visibility='private' where id=t.id returning * into t;
  return t;
 end if;

 select state into v_state from private.tournament_test_draws where tournament_id=t.id for update;
 if v_has_progress and (v_state is null or v_state='{}'::jsonb) then raise exception 'TEST_MODE_INITIAL_DRAW_MISSING'; end if;
 select id into v_phase from public.tournament_phases where tournament_id=t.id and phase_number=1;
 select count(*) into v_player_count from public.tournament_players where tournament_id=t.id;

 if v_has_progress then
   -- Keep existing match IDs for every initial match in the saved draw.
   -- New matches created by test progression are not part of the initial draw.
   create temporary table if not exists csp_test_clean_pairs(match_number integer primary key,p1 uuid,p2 uuid) on commit drop;
   truncate pg_temp.csp_test_clean_pairs;
   insert into pg_temp.csp_test_clean_pairs(match_number,p1,p2)
   select distinct (obj->>'number')::int,a.id,b.id
   from jsonb_path_query(v_state,'$.** ? (@.type() == "object" && exists(@.number) && exists(@.p1.id) && exists(@.p2.id))') obj
   join public.tournament_players a on a.tournament_id=t.id and a.id::text=obj->'p1'->>'id'
   join public.tournament_players b on b.tournament_id=t.id and b.id::text=obj->'p2'->>'id'
   where (obj->>'number') ~ '^[1-9][0-9]*$' and a.id<>b.id;
   select count(*) into v_clean_count from pg_temp.csp_test_clean_pairs;
   if v_clean_count=0 or v_phase is null then raise exception 'TEST_MODE_INITIAL_DRAW_MISSING'; end if;

   -- Clear simulated statistics, timings, availability and score event history before making it public.
   delete from public.score_events se using public.matches m where se.match_id=m.id and m.tournament_id=t.id;
   delete from public.tournament_resource_assignments where tournament_id=t.id;
   delete from public.tournament_results where tournament_id=t.id;
   delete from public.phase_qualifiers pq using public.tournament_phases ph where pq.phase_id=ph.id and ph.tournament_id=t.id;
   delete from public.matches m where m.tournament_id=t.id and not exists(
     select 1 from pg_temp.csp_test_clean_pairs c where c.match_number=m.match_number
   );
   update public.matches m set
     player1_id=c.p1,player2_id=c.p2,phase_id=v_phase,
     score1=null,score2=null,winner_id=null,status='pending',
     player1_reported_score=null,player2_reported_score=null,player1_reported_at=null,player2_reported_at=null,
     station_id=null,station_label=null,tournament_resource_id=null,tournament_resource_label=null,
     called_at=null,arrival_deadline_at=null,penalty_1_at=null,penalty_2_at=null,penalty_3_at=null,
     forfeit_at=null,late_player_id=null,penalty_score_awarded=0,forfeit_reason=null,match_call_status='not_called',
     player1_ready_at=null,player2_ready_at=null,started_at=null,completed_at=null,
     extensions_used_player1=0,extensions_used_player2=0,shot_clock_operator_id=null,
     shot_clock_started_at=null,shot_clock_paused_at=null,shot_clock_remaining_seconds=null,shot_clock_current_player_id=null,
     match_clock_elapsed_seconds=0,match_clock_started_at=null,match_clock_paused_at=null,match_clock_stopped_at=null,
     result_source=null,result_submitted_at=null,player1_timeout_active=false,player2_timeout_active=false,
     player1_timeout_at=null,player2_timeout_at=null,live_detail=null,set_scores=null,public_token=gen_random_uuid()
   from pg_temp.csp_test_clean_pairs c where m.tournament_id=t.id and m.match_number=c.match_number;
   update public.tournaments set current_phase_id=v_phase where id=t.id;
   delete from public.tournament_phases where tournament_id=t.id and phase_number>1;
   update public.tournament_phases set status='draft',started_at=null,completed_at=null where tournament_id=t.id and phase_number=1;
   update public.tournament_bracket_states set state=v_state,updated_at=now(),updated_by=auth.uid() where tournament_id=t.id;
 end if;
 -- Preserve configured resources, group mappings, display and broadcast settings; release active matches.
 update public.tournament_resources set current_match_id=null,status='available',updated_at=now() where tournament_id=t.id and is_active;
 update public.tournaments set test_mode=false,visibility='public',
   status=case when v_player_count>=2 then 'ready' else 'draft' end,
   started_at=null,completed_at=null,archived_at=null,
   config=coalesce(config,'{}'::jsonb)||jsonb_build_object('test_mode_published_at',now())
 where id=t.id returning * into t;
 delete from private.tournament_test_draws where tournament_id=t.id;
 return t;
end;
$f$;
revoke all on function public.set_tournament_test_mode(uuid,boolean) from public,anon;
grant execute on function public.set_tournament_test_mode(uuid,boolean) to authenticated;

-- Prevent retained test scoreboard links from writing results before the real start.
create or replace function private.guard_reset_tournament_match()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if exists(select 1 from public.tournaments t where t.id=new.tournament_id
   and not t.test_mode and t.status in ('draft','ready') and t.config ? 'test_mode_published_at')
   and (new.started_at is not null or new.completed_at is not null or new.winner_id is not null
     or coalesce(new.score1,0)<>0 or coalesce(new.score2,0)<>0
     or new.status in ('live','in_progress','completed','forfeited','disputed')) then
  raise exception 'TOURNAMENT_NOT_STARTED';
 end if;
 return new;
end;
$f$;
revoke all on function private.guard_reset_tournament_match() from public,anon,authenticated;
create trigger matches_guard_after_test_reset before insert or update on public.matches
 for each row execute function private.guard_reset_tournament_match();

-- Score events linked to a test match must not appear in players' public histories.
create or replace function private.can_read_non_test_score_event(p_match_id uuid)
returns boolean language sql stable security definer set search_path='' as $f$
 select not exists(select 1 from public.matches m join public.tournaments t on t.id=m.tournament_id
  where m.id=p_match_id and t.test_mode and t.owner_id is distinct from auth.uid());
$f$;
revoke all on function private.can_read_non_test_score_event(uuid) from public;
grant execute on function private.can_read_non_test_score_event(uuid) to anon,authenticated;
create policy score_events_hide_test_matches on public.score_events as restrictive for select
 to anon,authenticated using(private.can_read_non_test_score_event(match_id));

-- Drafts should not notify profile followers before the organizer publishes.

CREATE OR REPLACE FUNCTION public.get_match_arrival_status(p_match_id uuid)
 RETURNS TABLE(match_id uuid, seconds_remaining integer, penalty_level integer, penalty_score integer, forfeit_available boolean, call_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select m.id,
 case when m.called_at is null then null else greatest(extract(epoch from(coalesce(m.forfeit_at,now())-now()))::int,0) end,
 case when m.called_at is null then 0 when now()>=m.forfeit_at then 4 when now()>=m.penalty_3_at then 3 when now()>=m.penalty_2_at then 2 when now()>=m.penalty_1_at then 1 else 0 end,
 case when m.called_at is null then 0 when now()>=m.penalty_3_at then 3 when now()>=m.penalty_2_at then 2 when now()>=m.penalty_1_at then 1 else 0 end,
 (m.forfeit_at is not null and now()>=m.forfeit_at),
 case when m.called_at is null then 'not_called' when now()>=m.forfeit_at then 'forfeit_available' when now()>=m.penalty_3_at then 'penalty_3' when now()>=m.penalty_2_at then 'penalty_2' when now()>=m.penalty_1_at then 'penalty_1' when now()>=m.arrival_deadline_at then 'arrival_window' else 'called' end
 from public.matches m join public.tournaments t on t.id=m.tournament_id
 where m.id=p_match_id and (not t.test_mode or t.owner_id=auth.uid() or public.is_admin(auth.uid())) and (t.owner_id=auth.uid() or t.status<>'draft' or exists(select 1 from public.tournament_players tp where tp.user_id=auth.uid() and tp.id in(m.player1_id,m.player2_id)));
$function$;

CREATE OR REPLACE FUNCTION public.get_my_player_profile_dashboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (
    select
      p.id,
      p.full_name,
      p.role::text as role,
      public.current_plan(p.id) as plan,
      p.avatar_url,
      p.cover_url,
      p.bio,
      p.created_at
    from public.profiles p
    where p.id = (select auth.uid())
  ),
  range_start as (
    select now() - interval '30 days' as at
  ),
  recent_training as (
    select
      ts.*,
      coalesce(
        nullif(ts.duration_seconds,0),
        nullif(ts.elapsed_seconds,0),
        case
          when ts.started_at is not null and ts.archived_at is not null
            then greatest(extract(epoch from (ts.archived_at-ts.started_at))::bigint,0)
          else 0
        end
      ) as effective_duration_seconds,
      coalesce(ts.completed_at, ts.archived_at, ts.played_at, ts.updated_at, ts.created_at) as occurred_at,
      coalesce((
        select tsp.player_slot
        from public.training_session_participants tsp
        where tsp.training_session_id = ts.id
          and tsp.player_id = (select id from me)
        order by tsp.player_slot
        limit 1
      ),1)::integer as my_slot,
      coalesce(
        ts.winner_name,
        case
          when coalesce(ts.live_scores[1],0) > coalesce(ts.live_scores[2],0) then ts.player_names[1]
          when coalesce(ts.live_scores[2],0) > coalesce(ts.live_scores[1],0) then ts.player_names[2]
          else null
        end
      ) as effective_winner_name
    from public.training_sessions ts, range_start r
    where ts.owner_id = (select id from me)
      and ts.status = 'completed'
      and coalesce(ts.completed_at, ts.archived_at, ts.played_at, ts.updated_at, ts.created_at) >= r.at
  ),
  my_tournament_players as (
    select tp.id, tp.tournament_id
    from public.tournament_players tp
    where tp.user_id = (select id from me)
  ),
  recent_tournament_matches as (
    select
      m.id,
      'tournament'::text as source_type,
      m.tournament_id,
      null::uuid as league_id,
      t.name as tournament_name,
      t.sport,
      t.discipline,
      mine.id as my_player_id,
      opponent.name as opponent_name,
      case when m.player1_id = mine.id then m.score1 else m.score2 end as my_score,
      case when m.player1_id = mine.id then m.score2 else m.score1 end as opponent_score,
      case
        when m.winner_id = mine.id then 'win'
        when m.winner_id is null then 'unknown'
        else 'loss'
      end as result,
      m.match_clock_elapsed_seconds as duration_seconds,
      coalesce(m.completed_at, m.started_at, m.scheduled_at, m.created_at) as occurred_at
    from my_tournament_players mine
    join public.matches m
      on m.player1_id = mine.id or m.player2_id = mine.id
    join public.tournaments t on t.id = m.tournament_id
    left join public.tournament_players opponent
      on opponent.id = case when m.player1_id = mine.id then m.player2_id else m.player1_id end
    cross join range_start r
    where not t.test_mode and m.status in ('completed', 'forfeited')
      and coalesce(m.completed_at, m.started_at, m.scheduled_at, m.created_at) >= r.at
  ),
  my_league_players as (
    select lp.id, lp.league_id
    from public.league_players lp
    where lp.user_id = (select id from me)
  ),
  recent_league_matches as (
    select
      lm.id,
      'league'::text as source_type,
      null::uuid as tournament_id,
      lm.league_id,
      l.name as tournament_name,
      l.sport,
      l.discipline,
      mine.id as my_player_id,
      opponent.display_name as opponent_name,
      case when lm.player1_id = mine.id then lm.score1 else lm.score2 end as my_score,
      case when lm.player1_id = mine.id then lm.score2 else lm.score1 end as opponent_score,
      case
        when lm.winner_id = mine.id then 'win'
        when lm.winner_id is null then 'unknown'
        else 'loss'
      end as result,
      0::integer as duration_seconds,
      coalesce(lm.completed_at, lm.scheduled_at, lm.created_at) as occurred_at
    from my_league_players mine
    join public.league_matches lm
      on lm.player1_id = mine.id or lm.player2_id = mine.id
    join public.leagues l on l.id = lm.league_id
    left join public.league_players opponent
      on opponent.id = case when lm.player1_id = mine.id then lm.player2_id else lm.player1_id end
    cross join range_start r
    where lm.status in ('completed', 'forfeited')
      and coalesce(lm.completed_at, lm.scheduled_at, lm.created_at) >= r.at
  ),
  recent_matches as (
    select * from recent_tournament_matches
    union all
    select * from recent_league_matches
  ),
  training_summary as (
    select
      count(*)::integer as completed_count,
      coalesce(sum(effective_duration_seconds), 0)::bigint as duration_seconds,
      count(*) filter (
        where effective_winner_name is not null
          and player_names[my_slot] is not null
          and lower(effective_winner_name) = lower(player_names[my_slot])
      )::integer as wins,
      count(*) filter (
        where effective_winner_name is not null
          and player_names[my_slot] is not null
          and lower(effective_winner_name) <> lower(player_names[my_slot])
      )::integer as losses
    from recent_training
  ),
  official_summary as (
    select
      count(*)::integer as completed_count,
      count(*) filter (where result = 'win')::integer as wins,
      count(*) filter (where result = 'loss')::integer as losses,
      coalesce(sum(duration_seconds), 0)::bigint as duration_seconds
    from recent_matches
  ),
  tournament_summary as (
    select
      count(*) filter (where result = 'win')::integer as wins,
      count(*) filter (where result = 'loss')::integer as losses
    from recent_tournament_matches
  ),
  league_summary as (
    select
      count(*) filter (where result = 'win')::integer as wins,
      count(*) filter (where result = 'loss')::integer as losses
    from recent_league_matches
  ),
  plan_summary as (
    select
      count(*) filter (where status = 'planned')::integer as planned_count,
      count(*) filter (where status = 'missed')::integer as missed_count
    from public.training_plans tp, range_start r
    where tp.player_id = (select id from me)
      and tp.scheduled_for >= r.at
  )
  select jsonb_build_object(
    'profile', coalesce((select to_jsonb(me) from me), '{}'::jsonb),
    'disciplines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pd.id,
        'sport', pd.sport,
        'discipline', pd.discipline,
        'is_primary', pd.is_primary
      ) order by pd.is_primary desc, pd.sport, pd.discipline)
      from public.player_disciplines pd
      where pd.player_id = (select id from me)
    ), '[]'::jsonb),
    'summary', (
      select jsonb_build_object(
        'period_days', 30,
        'time_in_game_seconds', ts.duration_seconds + os.duration_seconds,
        'trainings_completed', ts.completed_count,
        'trainings_planned', ps.planned_count,
        'trainings_missed', ps.missed_count,
        'matches_completed', os.completed_count,
        'training_wins', ts.wins,
        'training_losses', ts.losses,
        'match_wins', os.wins,
        'match_losses', os.losses,
        'tournament_wins', tos.wins,
        'tournament_losses', tos.losses,
        'league_wins', ls.wins,
        'league_losses', ls.losses,
        'wins', os.wins,
        'losses', os.losses,
        'win_rate', case
          when os.wins + os.losses = 0 then 0
          else round(os.wins::numeric * 100 / (os.wins + os.losses), 1)
        end,
        'analytics_unlocked', public.has_feature_access((select id from me), 'profile_analytics'),
        'training_planner_unlocked', public.has_feature_access((select id from me), 'training_planner')
      )
      from training_summary ts
      cross join official_summary os
      cross join tournament_summary tos
      cross join league_summary ls
      cross join plan_summary ps
    ),
    'upcoming_trainings', coalesce((
      select jsonb_agg(to_jsonb(upcoming) order by upcoming.scheduled_for)
      from (
        select id, title, sport, discipline, scheduled_for,
               target_duration_minutes, venue, status
        from public.training_plans
        where player_id = (select id from me)
          and status = 'planned'
          and scheduled_for >= now()
        order by scheduled_for
        limit 10
      ) upcoming
    ), '[]'::jsonb),
    'recent_trainings', coalesce((
      select jsonb_agg(to_jsonb(history) order by history.occurred_at desc)
      from (
        select
          id, sport, discipline, player_names, session_summary,
          case
            when final_score is not null and final_score <> '{}'::jsonb then final_score
            else jsonb_build_object(
              'mode','frame',
              'players',jsonb_build_array(
                jsonb_build_object('name',coalesce(player_names[1],'Hráč 1'),'score',coalesce(live_scores[1],0)),
                jsonb_build_object('name',coalesce(player_names[2],'Hráč 2'),'score',coalesce(live_scores[2],0))
              )
            )
          end as final_score,
          effective_winner_name as winner_name,
          effective_duration_seconds as duration_seconds,
          occurred_at,
          'completed'::text as status,
          status as source_status
        from recent_training
        order by occurred_at desc
        limit 20
      ) history
    ), '[]'::jsonb),
    'recent_matches', coalesce((
      select jsonb_agg(to_jsonb(history) order by history.occurred_at desc)
      from (
        select id, source_type, tournament_id, league_id, tournament_name,
               sport, discipline, opponent_name, my_score, opponent_score,
               result, duration_seconds, occurred_at
        from recent_matches
        order by occurred_at desc
        limit 20
      ) history
    ), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_tournament_tv_payload(p_tournament_id uuid, p_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  t public.tournaments;
  v_state jsonb;
  v_matches jsonb;
  v_tokens boolean;
begin
  select * into t from public.tournaments where id = p_tournament_id;
  if t.id is null or not coalesce((
       (t.status <> 'draft' and t.visibility in ('public','unlisted'))
       or t.owner_id = auth.uid()
       or public.is_admin(auth.uid())
       or (t.test_mode and p_key is not null and (exists(select 1 from public.tournament_display_keys k where k.tournament_id=t.id and k.key=p_key) or exists(select 1 from public.club_screen_keys k join public.clubs c on c.id=k.club_id where c.owner_id=t.owner_id and k.key=p_key)))
     ),false) then
    raise exception 'TOURNAMENT_NOT_AVAILABLE';
  end if;

  v_tokens := t.owner_id = auth.uid() or public.is_admin(auth.uid())
    or (p_key is not null and (
          exists (select 1 from public.tournament_display_keys k where k.tournament_id = t.id and k.key = p_key)
       or exists (select 1 from public.club_screen_keys k join public.clubs c on c.id = k.club_id
                   where c.owner_id = t.owner_id and k.key = p_key)));

  select s.state into v_state from public.tournament_bracket_states s where s.tournament_id = t.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id,
           'status', m.status,
           'round_key', m.round_key,
           'round_number', m.round_number,
           'match_number', m.match_number,
           'group_index', m.group_index,
           'player1_name', p1.name,
           'player2_name', p2.name,
           'score1', coalesce(m.score1, 0),
           'score2', coalesce(m.score2, 0),
           'winner_name', case when m.winner_id = m.player1_id then p1.name when m.winner_id = m.player2_id then p2.name end,
           'race_to', m.race_to,
           'table_label', coalesce(m.tournament_resource_label, m.station_label, r.label),
           'called_at', m.called_at,
           'started_at', m.started_at,
           'completed_at', m.completed_at,
           'clock_elapsed', coalesce(m.match_clock_elapsed_seconds, 0),
           'clock_started_at', m.match_clock_started_at,
           'clock_paused_at', m.match_clock_paused_at,
           'token', case when v_tokens and m.completed_at is null
                          and coalesce(m.status,'') not in ('completed','forfeited','cancelled')
                          and m.player1_id is not null and m.player2_id is not null
                         then m.public_token end
         ) order by m.updated_at desc), '[]'::jsonb)
    into v_matches
    from public.matches m
    left join public.tournament_players p1 on p1.id = m.player1_id
    left join public.tournament_players p2 on p2.id = m.player2_id
    left join public.tournament_resources r on r.id = m.tournament_resource_id
   where m.tournament_id = t.id;

  return jsonb_build_object(
    'tournament', jsonb_build_object(
      'id', t.id, 'name', t.name, 'sport', t.sport, 'discipline', t.discipline,
      'format', t.format, 'status', t.status, 'venue', t.venue, 'date', t.date,
      'race_to', t.config->'race_to', 'series_round_number', t.config->'series_round_number',
      'organizer_name', t.organizer_name,
      'groups_only', coalesce((t.config->>'rr_groups_only')::boolean, false)
    ),
    'state', coalesce(v_state, '{}'::jsonb),
    'matches', v_matches,
    'qr', v_tokens,
    'server_now', now()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_followers_match_completed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_tournament_name text;
  v_actor uuid;
  v_actor_name text;
  v_opp_name text;
  v_score text;
  rec record;
begin
  if exists(select 1 from public.tournaments t where t.id=new.tournament_id and t.test_mode) then return new; end if;

  if new.status in ('completed','forfeited') and old.status is distinct from new.status then
    select name into v_tournament_name from public.tournaments where id=new.tournament_id;
    v_score := coalesce(new.score1,0)::text||':'||coalesce(new.score2,0)::text;
    for rec in
      select tp.user_id as actor_id,tp.name as actor_name,opp.name as opp_name
      from (values (new.player1_id,new.player2_id),(new.player2_id,new.player1_id)) x(actor_tp,opp_tp)
      join public.tournament_players tp on tp.id=x.actor_tp
      left join public.tournament_players opp on opp.id=x.opp_tp
      where tp.user_id is not null
    loop
      if exists(select 1 from public.profiles p where p.id=rec.actor_id and p.role::text='player') then
        perform public.notify_followers_of_profile(
          rec.actor_id,'followed_player_match','match',new.id,
          rec.actor_name||' odohral zápas',
          coalesce(v_tournament_name,'Turnaj')||' · '||coalesce(rec.actor_name,'Hráč')||' vs '||coalesce(rec.opp_name,'súper')||' · '||v_score,
          '/turnament/?id='||new.tournament_id::text
        );
      end if;
    end loop;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_match_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_p1_user uuid;
  v_p2_user uuid;
  v_p1_name text;
  v_p2_name text;
  v_tournament_name text;
  v_place text;
  v_type text;
  v_title text;
  v_url text;
begin
  if exists(select 1 from public.tournaments t where t.id=new.tournament_id and t.test_mode) then return new; end if;

  if new.tournament_resource_id is null
     and nullif(new.station_label,'') is null
     and nullif(new.tournament_resource_label,'') is null then
    return new;
  end if;

  if old.tournament_resource_id is not distinct from new.tournament_resource_id
     and old.station_label is not distinct from new.station_label
     and old.tournament_resource_label is not distinct from new.tournament_resource_label then
    return new;
  end if;

  select user_id,name into v_p1_user,v_p1_name from public.tournament_players where id=new.player1_id;
  select user_id,name into v_p2_user,v_p2_name from public.tournament_players where id=new.player2_id;
  select name into v_tournament_name from public.tournaments where id=new.tournament_id;

  v_place:=coalesce(nullif(new.tournament_resource_label,''),nullif(new.station_label,''),'Hracia pozícia');
  v_type:=case when old.tournament_resource_id is not null
                    or nullif(old.station_label,'') is not null
                    or nullif(old.tournament_resource_label,'') is not null
               then 'match_moved' else 'match_ready' end;
  v_title:=case when v_type='match_moved' then 'ZÁPAS BOL PRESUNUTÝ' else 'ZÁPAS JE PRIPRAVENÝ' end;
  v_url:='/scoreboard/?match_id='||new.id::text||'&match_token='||new.public_token::text;

  if v_p1_user is not null then
    insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url)
    values(
      v_p1_user,v_type,'match',new.id,v_title,
      coalesce(v_tournament_name,'Turnaj')||' · '||coalesce(v_p1_name,'Hráč')||' vs '||coalesce(v_p2_name,'súper')||' · '||v_place||
      case when new.race_to is not null then ' · Race to '||new.race_to::text else '' end,
      v_url
    );
  end if;

  if v_p2_user is not null then
    insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url)
    values(
      v_p2_user,v_type,'match',new.id,v_title,
      coalesce(v_tournament_name,'Turnaj')||' · '||coalesce(v_p2_name,'Hráč')||' vs '||coalesce(v_p1_name,'súper')||' · '||v_place||
      case when new.race_to is not null then ' · Race to '||new.race_to::text else '' end,
      v_url
    );
  end if;

  return new;
end
$function$;

CREATE OR REPLACE FUNCTION public.notify_opponent_ready()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_p1_user uuid;
  v_p2_user uuid;
  v_p1_name text;
  v_p2_name text;
  v_place text;
  v_url text;
begin
  if exists(select 1 from public.tournaments t where t.id=new.tournament_id and t.test_mode) then return new; end if;

  if new.tournament_resource_id is null
     and nullif(new.station_label,'') is null
     and nullif(new.tournament_resource_label,'') is null then
    return new;
  end if;

  select user_id,name into v_p1_user,v_p1_name from public.tournament_players where id=new.player1_id;
  select user_id,name into v_p2_user,v_p2_name from public.tournament_players where id=new.player2_id;

  v_place:=coalesce(nullif(new.tournament_resource_label,''),nullif(new.station_label,''),'hracej pozícii');
  v_url:='/scoreboard/?match_id='||new.id::text||'&match_token='||new.public_token::text;

  if old.player1_ready_at is null and new.player1_ready_at is not null
     and v_p2_user is not null and new.player2_ready_at is null then
    insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url)
    values(v_p2_user,'opponent_ready','match',new.id,'SÚPER JE PRIPRAVENÝ',
      coalesce(v_p1_name,'Súper')||' je pri '||v_place||'. Čaká sa na teba.',v_url);
  end if;

  if old.player2_ready_at is null and new.player2_ready_at is not null
     and v_p1_user is not null and new.player1_ready_at is null then
    insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url)
    values(v_p1_user,'opponent_ready','match',new.id,'SÚPER JE PRIPRAVENÝ',
      coalesce(v_p2_name,'Súper')||' je pri '||v_place||'. Čaká sa na teba.',v_url);
  end if;

  return new;
end
$function$;

CREATE OR REPLACE FUNCTION public.notify_players_match_result()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ declare v_p1_user uuid; v_p2_user uuid; v_p1_name text; v_p2_name text; v_score text; v_url text; begin
  if exists(select 1 from public.tournaments t where t.id=new.tournament_id and t.test_mode) then return new; end if;
 if new.status not in ('completed','forfeited') or old.status is not distinct from new.status then return new; end if; select user_id,name into v_p1_user,v_p1_name from public.tournament_players where id=new.player1_id; select user_id,name into v_p2_user,v_p2_name from public.tournament_players where id=new.player2_id; v_score:=coalesce(new.score1,0)::text||':'||coalesce(new.score2,0)::text; v_url:='/turnament/?id='||new.tournament_id::text||'&match='||new.id::text; if v_p1_user is not null then insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url) values(v_p1_user,'match_result','match',new.id,'VÝSLEDOK POTVRDENÝ',coalesce(v_p1_name,'Hráč')||' vs '||coalesce(v_p2_name,'súper')||' · '||v_score,v_url); end if; if v_p2_user is not null then insert into public.notifications(recipient_id,notification_type,entity_type,entity_id,title,body,action_url) values(v_p2_user,'match_result','match',new.id,'VÝSLEDOK POTVRDENÝ',coalesce(v_p2_name,'Hráč')||' vs '||coalesce(v_p1_name,'súper')||' · '||v_score,v_url); end if; return new; end $function$;

CREATE OR REPLACE FUNCTION public.notify_tournament_started()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.test_mode then return new; end if;
  if old.status is distinct from new.status
     and new.status='active'
     and coalesce(old.status,'')<>'active' then
    insert into public.notifications(
      recipient_id,notification_type,entity_type,entity_id,title,body,action_url
    )
    select distinct
      tp.user_id,
      'tournament_started',
      'tournament',
      new.id,
      'TURNAJ SA ZAČAL',
      coalesce(new.name,'Turnaj')||' sa práve začal.',
      '/turnament/?id='||new.id::text
    from public.tournament_players tp
    where tp.tournament_id=new.id
      and tp.user_id is not null
      and not exists (
        select 1
        from public.notifications n
        where n.recipient_id=tp.user_id
          and n.notification_type='tournament_started'
          and n.entity_type='tournament'
          and n.entity_id=new.id
      );
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rebuild_ihs_sport(p_sport text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_key text := public.normalize_ihs_sport(p_sport);
  rec record;
  v_r1 public.player_ihs_ratings;
  v_r2 public.player_ihs_ratings;
  v_before1 numeric(4,2);
  v_before2 numeric(4,2);
  v_after1 numeric(4,2);
  v_after2 numeric(4,2);
  v_expected1 numeric;
  v_score1 numeric;
  v_delta numeric;
  v_k numeric(4,2);
begin
  if v_key is null then
    return;
  end if;

  delete from public.ihs_rating_events
  where sport_key = v_key;

  update public.player_ihs_ratings r
  set rating = coalesce(ip.default_rating, 2.50),
      verified_matches = 0,
      wins = 0,
      losses = 0,
      last_match_at = null,
      updated_at = now()
  from public.player_ihs_profiles ip
  where r.player_id = ip.player_id
    and r.sport_key = v_key;

  for rec in
    select official.*
    from (
      select
        'tournament'::text as source_type,
        m.id as match_id,
        m.tournament_id,
        null::uuid as league_match_id,
        null::uuid as league_id,
        t.sport,
        coalesce(p1.user_id, pi1.claimed_profile_id) as player1_profile_id,
        coalesce(p2.user_id, pi2.claimed_profile_id) as player2_profile_id,
        case
          when m.winner_id = m.player1_id then coalesce(p1.user_id, pi1.claimed_profile_id)
          when m.winner_id = m.player2_id then coalesce(p2.user_id, pi2.claimed_profile_id)
          else null
        end as winner_profile_id,
        coalesce(m.completed_at, m.updated_at, m.created_at) as played_at,
        m.created_at as source_created_at
      from public.matches m
      join public.tournaments t on t.id = m.tournament_id
      join public.tournament_players p1 on p1.id = m.player1_id
      join public.tournament_players p2 on p2.id = m.player2_id
      left join public.player_identities pi1
        on pi1.id = p1.player_identity_id and pi1.status = 'claimed'
      left join public.player_identities pi2
        on pi2.id = p2.player_identity_id and pi2.status = 'claimed'
      where not t.test_mode and m.status = 'completed'
        and m.winner_id is not null
        and public.normalize_ihs_sport(t.sport) = v_key
        and coalesce(p1.user_id, pi1.claimed_profile_id) is not null
        and coalesce(p2.user_id, pi2.claimed_profile_id) is not null
        and coalesce(p1.user_id, pi1.claimed_profile_id)
          <> coalesce(p2.user_id, pi2.claimed_profile_id)

      union all

      select
        'league'::text as source_type,
        null::uuid as match_id,
        null::uuid as tournament_id,
        lm.id as league_match_id,
        lm.league_id,
        l.sport,
        lp1.user_id as player1_profile_id,
        lp2.user_id as player2_profile_id,
        case
          when lm.winner_id = lm.player1_id then lp1.user_id
          when lm.winner_id = lm.player2_id then lp2.user_id
          else null
        end as winner_profile_id,
        coalesce(lm.completed_at, lm.updated_at, lm.created_at) as played_at,
        lm.created_at as source_created_at
      from public.league_matches lm
      join public.leagues l on l.id = lm.league_id
      join public.league_players lp1 on lp1.id = lm.player1_id
      join public.league_players lp2 on lp2.id = lm.player2_id
      where lm.status = 'completed'
        and lm.winner_id is not null
        and public.normalize_ihs_sport(l.sport) = v_key
        and lp1.user_id is not null
        and lp2.user_id is not null
        and lp1.user_id <> lp2.user_id
    ) official
    order by official.played_at, official.source_created_at,
             official.source_type, coalesce(official.match_id, official.league_match_id)
  loop
    if rec.winner_profile_id is null then
      continue;
    end if;

    v_r1 := public.ensure_player_ihs_rating(rec.player1_profile_id, rec.sport);
    v_r2 := public.ensure_player_ihs_rating(rec.player2_profile_id, rec.sport);
    v_before1 := v_r1.rating;
    v_before2 := v_r2.rating;
    v_score1 := case when rec.winner_profile_id = rec.player1_profile_id then 1 else 0 end;
    v_k := case when least(v_r1.verified_matches, v_r2.verified_matches) < 10 then 0.60 else 0.35 end;
    v_expected1 := 1.0 / (1.0 + power(10.0, (v_before2 - v_before1) / 2.0));
    v_delta := v_k * (v_score1 - v_expected1);
    v_after1 := round(greatest(1.00, least(10.00, v_before1 + v_delta))::numeric, 2);
    v_after2 := round(greatest(1.00, least(10.00, v_before2 - v_delta))::numeric, 2);

    update public.player_ihs_ratings
    set rating = v_after1,
        verified_matches = verified_matches + 1,
        wins = wins + case when rec.winner_profile_id = rec.player1_profile_id then 1 else 0 end,
        losses = losses + case when rec.winner_profile_id = rec.player2_profile_id then 1 else 0 end,
        last_match_at = rec.played_at,
        updated_at = now()
    where player_id = rec.player1_profile_id
      and sport_key = v_key;

    update public.player_ihs_ratings
    set rating = v_after2,
        verified_matches = verified_matches + 1,
        wins = wins + case when rec.winner_profile_id = rec.player2_profile_id then 1 else 0 end,
        losses = losses + case when rec.winner_profile_id = rec.player1_profile_id then 1 else 0 end,
        last_match_at = rec.played_at,
        updated_at = now()
    where player_id = rec.player2_profile_id
      and sport_key = v_key;

    insert into public.ihs_rating_events(
      source_type, match_id, tournament_id, league_match_id, league_id,
      sport_key, player1_id, player2_id, winner_id,
      player1_rating_before, player1_rating_after,
      player2_rating_before, player2_rating_after, k_factor, created_at
    ) values (
      rec.source_type, rec.match_id, rec.tournament_id,
      rec.league_match_id, rec.league_id, v_key,
      rec.player1_profile_id, rec.player2_profile_id, rec.winner_profile_id,
      v_before1, v_after1, v_before2, v_after2, v_k, rec.played_at
    );
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_player_achievements(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile_complete integer := 0;
  v_matches integer := 0;
  v_wins integer := 0;
  v_training integer := 0;
  v_tournaments integer := 0;
  v_tournament_wins integer := 0;
  v_top8 integer := 0;
  v_semifinal integer := 0;
  v_final integer := 0;
  v_group_wins integer := 0;
  v_clean_tournament_wins integer := 0;
  v_longest_win_streak integer := 0;
  v_current_win_streak integer := 0;
  v_won boolean;
begin
  if p_user_id is null or not exists(select 1 from public.profiles p where p.id=p_user_id) then return; end if;

  select case when nullif(btrim(coalesce(p.full_name,'')),'') is not null
                    and nullif(btrim(coalesce(p.avatar_url,'')),'') is not null
                    and nullif(btrim(coalesce(p.bio,'')),'') is not null
                    and exists(select 1 from public.player_disciplines pd where pd.player_id=p.id)
              then 1 else 0 end
    into v_profile_complete
  from public.profiles p where p.id=p_user_id;

  with official as (
    select m.id,coalesce(m.completed_at,m.updated_at,m.created_at) as occurred_at,
           (m.winner_id=tp.id) as won
    from public.tournament_players tp
    join public.matches m on m.player1_id=tp.id or m.player2_id=tp.id
    where tp.user_id=p_user_id and not exists(select 1 from public.tournaments tt where tt.id=m.tournament_id and tt.test_mode) and m.status in ('completed','forfeited') and m.winner_id is not null
    union all
    select lm.id,coalesce(lm.completed_at,lm.updated_at,lm.created_at) as occurred_at,
           (lm.winner_id=lp.id) as won
    from public.league_players lp
    join public.league_matches lm on lm.player1_id=lp.id or lm.player2_id=lp.id
    where lp.user_id=p_user_id and lm.status in ('completed','forfeited') and lm.winner_id is not null
  )
  select count(*)::int,count(*) filter(where won)::int into v_matches,v_wins from official;

  for v_won in
    select x.won from (
      select m.id::text as id,coalesce(m.completed_at,m.updated_at,m.created_at) as occurred_at,(m.winner_id=tp.id) as won
      from public.tournament_players tp join public.matches m on m.player1_id=tp.id or m.player2_id=tp.id
      where tp.user_id=p_user_id and not exists(select 1 from public.tournaments tt where tt.id=m.tournament_id and tt.test_mode) and m.status in ('completed','forfeited') and m.winner_id is not null
      union all
      select lm.id::text,coalesce(lm.completed_at,lm.updated_at,lm.created_at),(lm.winner_id=lp.id)
      from public.league_players lp join public.league_matches lm on lm.player1_id=lp.id or lm.player2_id=lp.id
      where lp.user_id=p_user_id and lm.status in ('completed','forfeited') and lm.winner_id is not null
    ) x order by x.occurred_at,x.id
  loop
    if v_won then
      v_current_win_streak:=v_current_win_streak+1;
      v_longest_win_streak:=greatest(v_longest_win_streak,v_current_win_streak);
    else
      v_current_win_streak:=0;
    end if;
  end loop;

  select count(*)::int into v_training
  from public.training_sessions ts
  where ts.status in ('completed','archived')
    and (ts.owner_id=p_user_id or exists(
      select 1 from public.training_session_participants tsp
      where tsp.training_session_id=ts.id and tsp.player_id=p_user_id
    ));

  select count(*)::int into v_tournaments from (
    select distinct m.tournament_id
    from public.tournament_players tp join public.matches m on m.player1_id=tp.id or m.player2_id=tp.id
    where tp.user_id=p_user_id and not exists(select 1 from public.tournaments tt where tt.id=m.tournament_id and tt.test_mode) and m.status in ('completed','forfeited')
    union
    select distinct tr.tournament_id from public.tournament_results tr where tr.user_id=p_user_id and not exists(select 1 from public.tournaments tt where tt.id=tr.tournament_id and tt.test_mode)
  ) q;

  select count(*) filter(where tr.final_position=1)::int,
         count(*) filter(where tr.final_position between 1 and 8)::int,
         count(*) filter(where tr.final_position between 1 and 4)::int,
         count(*) filter(where tr.final_position between 1 and 2)::int
    into v_tournament_wins,v_top8,v_semifinal,v_final
  from public.tournament_results tr where tr.user_id=p_user_id and not exists(select 1 from public.tournaments tt where tt.id=tr.tournament_id and tt.test_mode);

  select count(distinct pq.phase_id)::int into v_group_wins
  from public.phase_qualifiers pq
  join public.tournament_players tp on tp.id=pq.tournament_player_id
  join public.tournament_phases ph on ph.id=pq.phase_id
  where tp.user_id=p_user_id
    and not exists(select 1 from public.tournaments tt where tt.id=ph.tournament_id and tt.test_mode)
    and ph.phase_type='RR'
    and nullif(pq.metadata->>'source_position','')::int=1
    and exists(
      select 1 from public.tournament_phases next_ph
      where next_ph.tournament_id=ph.tournament_id
        and next_ph.phase_number>ph.phase_number
        and next_ph.phase_type in ('SKO','DKO')
        and (next_ph.config->>'source_phase_id'=ph.id::text or next_ph.config->>'source_phase_id' is null)
    );

  select count(*)::int into v_clean_tournament_wins
  from public.tournament_results tr
  where tr.user_id=p_user_id and tr.final_position=1 and not exists(select 1 from public.tournaments tt where tt.id=tr.tournament_id and tt.test_mode)
    and exists(
      select 1
      from public.tournament_players tp
      join public.matches m on (m.player1_id=tp.id or m.player2_id=tp.id)
      where tp.user_id=p_user_id and tp.tournament_id=tr.tournament_id
        and m.tournament_id=tr.tournament_id
        and m.status in ('completed','forfeited')
        and m.winner_id=tp.id
    )
    and not exists(
      select 1
      from public.tournament_players tp
      join public.matches m on (m.player1_id=tp.id or m.player2_id=tp.id)
      where tp.user_id=p_user_id and tp.tournament_id=tr.tournament_id
        and m.tournament_id=tr.tournament_id
        and m.status in ('completed','forfeited')
        and m.winner_id is not null
        and m.winner_id<>tp.id
    );

  insert into public.player_achievement_progress(user_id,achievement_code,current_value,target_value,unlocked,updated_at)
  select p_user_id,d.code,
    case d.metric
      when 'profile_complete' then v_profile_complete
      when 'matches_played' then v_matches
      when 'wins' then v_wins
      when 'training_sessions' then v_training
      when 'tournaments_played' then v_tournaments
      when 'win_streak' then v_longest_win_streak
      when 'top8_finishes' then v_top8
      when 'semifinal_finishes' then v_semifinal
      when 'final_finishes' then v_final
      when 'tournament_wins' then v_tournament_wins
      when 'group_wins' then v_group_wins
      when 'clean_tournament_wins' then v_clean_tournament_wins
      else 0 end,
    d.target_value,
    (case d.metric
      when 'profile_complete' then v_profile_complete
      when 'matches_played' then v_matches
      when 'wins' then v_wins
      when 'training_sessions' then v_training
      when 'tournaments_played' then v_tournaments
      when 'win_streak' then v_longest_win_streak
      when 'top8_finishes' then v_top8
      when 'semifinal_finishes' then v_semifinal
      when 'final_finishes' then v_final
      when 'tournament_wins' then v_tournament_wins
      when 'group_wins' then v_group_wins
      when 'clean_tournament_wins' then v_clean_tournament_wins
      else 0 end)>=d.target_value,
    now()
  from public.achievement_definitions d where d.active and d.auto_award
  on conflict(user_id,achievement_code) do update set
    current_value=excluded.current_value,target_value=excluded.target_value,
    unlocked=public.player_achievement_progress.unlocked or excluded.unlocked,updated_at=now();

  insert into public.player_achievements(user_id,achievement_code,unlocked_at,source)
  select p.user_id,p.achievement_code,now(),'achievement_engine'
  from public.player_achievement_progress p
  join public.achievement_definitions d on d.code=p.achievement_code and d.active
  where p.user_id=p_user_id and p.unlocked
  on conflict(user_id,achievement_code) do nothing;

  -- Keep challenge progress in sync for FREE as well as paid accounts.
  perform public.refresh_player_challenges(p_user_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_player_challenges(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_from timestamptz;
  v_to timestamptz;
  v_activity_count integer;
  v_active_days integer;
  v_training_count integer;
  v_match_count integer;
  v_win_count integer;
  v_minutes integer;
  v_consecutive_days integer;
  v_active_weeks integer;
  v_value integer;
begin
  if p_user_id is null or not exists(select 1 from public.profiles p where p.id=p_user_id) then
    return;
  end if;

  -- Challenges are tracked for every account, including FREE.
  -- They stay hidden in the product until the plan gate allows the UI/RPC.
  -- joined_at is anchored to the challenge start so activity accumulated
  -- while FREE is not lost when the user upgrades later.
  insert into public.player_challenges(user_id,challenge_id,joined_at)
  select p_user_id,c.id,c.starts_at
  from public.challenges c
  join public.challenge_seasons s on s.id=c.season_id
  where c.active
    and s.active
    and now() >= c.starts_at
    and now() <= c.ends_at
  on conflict(user_id,challenge_id) do nothing;

  for r in
    select pc.challenge_id, pc.completed_at,
           c.metric_key, c.target_value, c.starts_at, c.ends_at
    from public.player_challenges pc
    join public.challenges c on c.id=pc.challenge_id and c.active
    join public.challenge_seasons s on s.id=c.season_id and s.active
    where pc.user_id=p_user_id
  loop
    v_from := r.starts_at;
    v_to := least(r.ends_at,now());

    with activity as (
      select 'training:'||ts.id::text as activity_key,
             coalesce(ts.completed_at,ts.archived_at,ts.played_at,ts.updated_at,ts.created_at) as occurred_at,
             greatest(coalesce(nullif(ts.duration_seconds,0),nullif(ts.elapsed_seconds,0),0),0)::bigint as duration_seconds,
             true as is_training,false as is_match,false as is_win
      from public.training_sessions ts
      where ts.owner_id=p_user_id
        and ts.status in ('completed','archived')
        and coalesce(ts.completed_at,ts.archived_at,ts.played_at,ts.updated_at,ts.created_at) between v_from and v_to

      union all

      select 'tournament:'||m.id::text,
             coalesce(m.completed_at,m.started_at,m.scheduled_at,m.updated_at,m.created_at),
             greatest(coalesce(m.match_clock_elapsed_seconds,0),0)::bigint,
             false,true,(m.winner_id=tp.id)
      from public.tournament_players tp
      join public.matches m on m.player1_id=tp.id or m.player2_id=tp.id
      where tp.user_id=p_user_id
        and not exists(select 1 from public.tournaments tt where tt.id=m.tournament_id and tt.test_mode)
        and m.status in ('completed','forfeited')
        and coalesce(m.completed_at,m.started_at,m.scheduled_at,m.updated_at,m.created_at) between v_from and v_to

      union all

      select 'league:'||lm.id::text,
             coalesce(lm.completed_at,lm.scheduled_at,lm.updated_at,lm.created_at),
             0::bigint,
             false,true,(lm.winner_id=lp.id)
      from public.league_players lp
      join public.league_matches lm on lm.player1_id=lp.id or lm.player2_id=lp.id
      where lp.user_id=p_user_id
        and lm.status in ('completed','forfeited')
        and coalesce(lm.completed_at,lm.scheduled_at,lm.updated_at,lm.created_at) between v_from and v_to
    ),
    activity_days as (
      select distinct (a.occurred_at at time zone 'Europe/Bratislava')::date as active_day
      from activity a
    ),
    streak_groups as (
      select active_day,
             active_day-row_number() over(order by active_day)::integer as streak_group
      from activity_days
    ),
    streaks as (
      select count(*)::integer as streak_length
      from streak_groups
      group by streak_group
    )
    select
      count(*)::integer,
      count(distinct (a.occurred_at at time zone 'Europe/Bratislava')::date)::integer,
      count(*) filter(where a.is_training)::integer,
      count(*) filter(where a.is_match)::integer,
      count(*) filter(where a.is_win)::integer,
      floor(coalesce(sum(a.duration_seconds),0)/60.0)::integer,
      coalesce((select max(streak_length) from streaks),0)::integer,
      count(distinct date_trunc('week',a.occurred_at at time zone 'Europe/Bratislava'))::integer
    into v_activity_count,v_active_days,v_training_count,v_match_count,
         v_win_count,v_minutes,v_consecutive_days,v_active_weeks
    from activity a;

    v_value := case r.metric_key
      when 'activity_count' then v_activity_count
      when 'active_days' then v_active_days
      when 'training_count' then v_training_count
      when 'match_count' then v_match_count
      when 'win_count' then v_win_count
      when 'minutes' then v_minutes
      when 'consecutive_days' then v_consecutive_days
      when 'active_weeks' then v_active_weeks
      else 0
    end;

    update public.player_challenges pc
    set progress_value=greatest(v_value,pc.progress_value),
        completed_at=case
          when pc.completed_at is not null then pc.completed_at
          when v_value>=r.target_value then least(now(),r.ends_at)
          else null
        end,
        badge_awarded_at=case
          when pc.badge_awarded_at is not null then pc.badge_awarded_at
          when v_value>=r.target_value then least(now(),r.ends_at)
          else null
        end,
        updated_at=now()
    where pc.user_id=p_user_id and pc.challenge_id=r.challenge_id;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_match_self_report(p_match_id uuid, p_score integer)
 RETURNS matches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_match public.matches;
  v_p1_user uuid;
  v_p2_user uuid;
begin
  if v_uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_score is null or p_score < 0 then raise exception 'INVALID_REPORTED_SCORE'; end if;

  select m.* into v_match from public.matches m where m.id = p_match_id for update;
  if v_match.id is null then raise exception 'MATCH_NOT_FOUND'; end if;
  if exists(select 1 from public.tournaments t where t.id=v_match.tournament_id and t.test_mode) then raise exception 'TEST_MODE_MATCH'; end if;
  if v_match.status in ('completed','forfeited','cancelled') then raise exception 'MATCH_IS_CLOSED'; end if;

  select tp.user_id into v_p1_user from public.tournament_players tp where tp.id = v_match.player1_id;
  select tp.user_id into v_p2_user from public.tournament_players tp where tp.id = v_match.player2_id;

  if v_p1_user = v_uid then
    update public.matches
    set player1_reported_score = p_score,
        player1_reported_at = now()
    where id = p_match_id
    returning * into v_match;
  elsif v_p2_user = v_uid then
    update public.matches
    set player2_reported_score = p_score,
        player2_reported_at = now()
    where id = p_match_id
    returning * into v_match;
  else
    raise exception 'PLAYER_NOT_ASSIGNED_TO_MATCH';
  end if;

  return v_match;
end;
$function$;
CREATE OR REPLACE FUNCTION private.notify_profile_followers_new_tournament()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.visibility <> 'public' or new.status='draft' or new.test_mode then return new; end if;

  insert into public.notifications(
    recipient_id, actor_id, notification_type, entity_type, entity_id,
    title, body, action_url
  )
  select
    f.follower_id,
    new.owner_id,
    'followed_account_new_tournament',
    'tournament',
    new.id,
    'Sledovaný účet pridal turnaj',
    new.name,
    '/turnament/?id=' || new.id::text
  from public.profile_follows f
  where f.following_profile_id = new.owner_id
    and f.follower_id <> new.owner_id;

  return new;
end
$function$;
create or replace view public.event_series_public_rounds with (security_invoker=true) as SELECT s.id AS series_id,
    s.title AS series_title,
    s.total_rounds,
    e.id AS event_id,
    e.series_round_number,
    e.title AS event_title,
    e.starts_at,
    e.registration_enabled,
    e.registration_deadline,
    e.max_participants,
    t.id AS tournament_id,
    t.status AS tournament_status,
        CASE
            WHEN (e.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (t.status = ANY (ARRAY['completed'::text, 'archived'::text])) THEN 'completed'::text
            WHEN (t.status = 'active'::text) THEN 'live'::text
            ELSE 'scheduled'::text
        END AS round_status,
    (count(tr.id) FILTER (WHERE (tr.final_position IS NOT NULL)))::integer AS result_count,
    (array_agg(tp.player_identity_id ORDER BY tp.name) FILTER (WHERE (tr.final_position = 1)))[1] AS winner_identity_id,
    (array_agg(tp.name ORDER BY tp.name) FILTER (WHERE (tr.final_position = 1)))[1] AS winner_name
   FROM ((((event_series s
     JOIN events e ON ((e.series_id = s.id)))
     LEFT JOIN tournaments t ON ((t.source_event_id = e.id) AND NOT t.test_mode))
     LEFT JOIN tournament_results tr ON ((tr.tournament_id = t.id)))
     LEFT JOIN tournament_players tp ON (((tp.id = tr.tournament_player_id) AND (tp.tournament_id = t.id))))
  WHERE ((s.visibility = 'public'::text) AND (s.status = ANY (ARRAY['published'::text, 'completed'::text])))
  GROUP BY s.id, s.title, s.total_rounds, e.id, e.series_round_number, e.title, e.starts_at, e.registration_enabled, e.registration_deadline, e.max_participants, e.status, t.id, t.status;

create or replace view public.event_series_round_scores with (security_invoker=true) as SELECT s.id AS series_id,
    s.title AS series_title,
    s.total_rounds,
    (NULLIF((s.ranking_config ->> 'best_results_count'::text), ''::text))::integer AS best_results_count,
    e.id AS event_id,
    e.title AS event_title,
    e.series_round_number,
    e.starts_at AS event_starts_at,
    t.id AS tournament_id,
    t.completed_at AS tournament_completed_at,
    tr.id AS tournament_result_id,
    tp.id AS tournament_player_id,
    tp.player_identity_id,
    COALESCE(tr.user_id, tp.user_id) AS profile_id,
    tp.name AS player_name,
    tr.final_position,
    (event_series_points_for_position(s.ranking_config, tr.final_position) *
        CASE
            WHEN (e.series_round_number = s.total_rounds) THEN GREATEST(1, COALESCE((NULLIF((s.ranking_config ->> 'final_round_multiplier'::text), ''::text))::integer, 1))
            ELSE 1
        END) AS points,
    tr.matches_played,
    tr.wins,
    tr.losses,
    tr.score_for,
    tr.score_against
   FROM ((((event_series s
     JOIN events e ON ((e.series_id = s.id)))
     JOIN tournaments t ON ((t.source_event_id = e.id)))
     JOIN tournament_results tr ON ((tr.tournament_id = t.id)))
     JOIN tournament_players tp ON (((tp.id = tr.tournament_player_id) AND (tp.tournament_id = t.id))))
  WHERE NOT t.test_mode AND ((s.visibility = 'public'::text) AND (s.status = ANY (ARRAY['published'::text, 'completed'::text])) AND (t.status = ANY (ARRAY['completed'::text, 'archived'::text])) AND (tr.final_position IS NOT NULL) AND (tp.player_identity_id IS NOT NULL));

create or replace view public.player_match_cards with (security_invoker=true) as SELECT m.id AS match_id,
    m.tournament_id,
    t.name AS tournament_name,
    t.discipline,
    t.format,
    m.round_key,
    m.round_number,
    m.match_number,
    m.status,
    m.station_id,
    s.name AS station_name,
    m.player1_id,
    p1.name AS player1_name,
    p1.user_id AS player1_user_id,
    m.player2_id,
    p2.name AS player2_name,
    p2.user_id AS player2_user_id,
    m.score1,
    m.score2,
    m.winner_id,
    m.called_at,
    m.arrival_deadline_at,
    m.penalty_1_at,
    m.penalty_2_at,
    m.penalty_3_at,
    m.forfeit_at,
    m.match_call_status,
    m.player1_ready_at,
    m.player2_ready_at,
    m.shot_clock_enabled,
    m.shot_clock_seconds,
    m.post_break_seconds,
    m.extensions_allowed,
    m.extensions_used_player1,
    m.extensions_used_player2,
    m.shot_clock_started_at,
    m.shot_clock_remaining_seconds,
    m.shot_clock_current_player_id,
        CASE
            WHEN (p1.user_id = ( SELECT auth.uid() AS uid)) THEN p2.name
            WHEN (p2.user_id = ( SELECT auth.uid() AS uid)) THEN p1.name
            ELSE NULL::text
        END AS opponent_name,
        CASE
            WHEN (p1.user_id = ( SELECT auth.uid() AS uid)) THEN m.player1_ready_at
            WHEN (p2.user_id = ( SELECT auth.uid() AS uid)) THEN m.player2_ready_at
            ELSE NULL::timestamp with time zone
        END AS my_ready_at
   FROM ((((matches m
     JOIN tournaments t ON ((t.id = m.tournament_id)))
     LEFT JOIN tournament_players p1 ON ((p1.id = m.player1_id)))
     LEFT JOIN tournament_players p2 ON ((p2.id = m.player2_id)))
     LEFT JOIN stations s ON ((s.id = m.station_id)))
 where not t.test_mode;

create or replace view public.user_sport_statistics with (security_invoker=true) as SELECT tr.user_id,
    t.sport,
    t.discipline,
    (count(*))::integer AS tournaments_played,
    (sum(tr.matches_played))::integer AS matches_played,
    (sum(tr.wins))::integer AS wins,
    (sum(tr.losses))::integer AS losses,
        CASE
            WHEN (sum(tr.matches_played) > 0) THEN round(((100.0 * (sum(tr.wins))::numeric) / (sum(tr.matches_played))::numeric), 2)
            ELSE (0)::numeric
        END AS win_rate,
    (count(*) FILTER (WHERE NOT t.test_mode AND (tr.final_position = 1)))::integer AS tournament_wins
   FROM (tournament_results tr
     JOIN tournaments t ON ((t.id = tr.tournament_id)))
  WHERE (tr.user_id IS NOT NULL)
  GROUP BY tr.user_id, t.sport, t.discipline;

create or replace view public.user_tournament_history with (security_invoker=true) as SELECT tr.user_id,
    tr.tournament_id,
    t.name,
    t.sport,
    t.discipline,
    t.format,
    t.date,
    t.venue,
    t.status,
    tr.final_position,
    tr.matches_played,
    tr.wins,
    tr.losses,
    tr.score_for,
    tr.score_against,
    t.completed_at,
    t.archived_at
   FROM (tournament_results tr
     JOIN tournaments t ON ((t.id = tr.tournament_id)))
  WHERE NOT t.test_mode AND (tr.user_id IS NOT NULL);