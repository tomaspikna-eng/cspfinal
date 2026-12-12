CREATE OR REPLACE FUNCTION public.sync_tournament_to_calendar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'DELETE' then
    delete from public.tournament_calendar where tournament_id = old.id;
    return old;
  end if;

  insert into public.tournament_calendar (
    tournament_id, owner_id, name, sport, discipline, format, event_date,
    venue, city, country, organizer_name, visibility,
    registration_enabled, registration_deadline, max_participants,
    external_url, public_slug, status, updated_at
  ) values (
    new.id, new.owner_id, new.name, new.sport, new.discipline, new.format, new.date,
    new.venue, new.city, new.country, new.organizer_name, new.visibility,
    new.registration_enabled, new.registration_deadline, new.max_participants,
    new.external_url, new.public_slug, case when new.status='ready' then 'published' else new.status end, now()
  )
  on conflict (tournament_id) do update set
    owner_id = excluded.owner_id,
    name = excluded.name,
    sport = excluded.sport,
    discipline = excluded.discipline,
    format = excluded.format,
    event_date = excluded.event_date,
    venue = excluded.venue,
    city = excluded.city,
    country = excluded.country,
    organizer_name = excluded.organizer_name,
    visibility = excluded.visibility,
    registration_enabled = excluded.registration_enabled,
    registration_deadline = excluded.registration_deadline,
    max_participants = excluded.max_participants,
    external_url = excluded.external_url,
    public_slug = excluded.public_slug,
    status = excluded.status,
    updated_at = now();

  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.set_tournament_test_mode(p_tournament_id uuid, p_test_mode boolean)
 RETURNS tournaments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 t public.tournaments;
 v_state jsonb;
 v_has_progress boolean;
 v_phase uuid;
 v_player_count int;
 v_clean_count int;
 v_clean_pairs jsonb;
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
   select coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) into v_clean_pairs from (
   select distinct (obj->>'number')::int as match_number,a.id as p1,b.id as p2
   from jsonb_path_query(v_state,'$.** ? (@.type() == "object" && exists(@.number) && exists(@.p1.id) && exists(@.p2.id))') obj
   join public.tournament_players a on a.tournament_id=t.id and a.id::text=obj->'p1'->>'id'
   join public.tournament_players b on b.tournament_id=t.id and b.id::text=obj->'p2'->>'id'
   where (obj->>'number') ~ '^[1-9][0-9]*$' and a.id<>b.id
   ) c;
   v_clean_count:=jsonb_array_length(v_clean_pairs);
   if v_clean_count<>(select count(distinct c.match_number) from jsonb_to_recordset(v_clean_pairs) as c(match_number int,p1 uuid,p2 uuid)) then raise exception 'TEST_MODE_INITIAL_DRAW_AMBIGUOUS'; end if;
   if v_clean_count=0 or v_phase is null then raise exception 'TEST_MODE_INITIAL_DRAW_MISSING'; end if;

   -- Clear simulated statistics, timings, availability and score event history before making it public.
   delete from public.score_events se using public.matches m where se.match_id=m.id and m.tournament_id=t.id;
   delete from public.tournament_resource_assignments where tournament_id=t.id;
   delete from public.tournament_results where tournament_id=t.id;
   delete from public.phase_qualifiers pq using public.tournament_phases ph where pq.phase_id=ph.id and ph.tournament_id=t.id;
   delete from public.matches m where m.tournament_id=t.id and not exists(
     select 1 from jsonb_to_recordset(v_clean_pairs) as c(match_number int,p1 uuid,p2 uuid) where c.match_number=m.match_number
   );
   update public.matches m set player1_id=c.p1,player2_id=c.p2,phase_id=v_phase
   from jsonb_to_recordset(v_clean_pairs) as c(match_number int,p1 uuid,p2 uuid) where m.tournament_id=t.id and m.match_number=c.match_number;
   update public.tournaments set current_phase_id=v_phase where id=t.id;
   delete from public.tournament_phases where tournament_id=t.id and phase_number>1;
   update public.tournament_phases set status='draft',started_at=null,completed_at=null where tournament_id=t.id and phase_number=1;

 end if;
 -- Also reset a rehearsal that only reached player readiness or table assignment.
 delete from public.tournament_resource_assignments where tournament_id=t.id;
 update public.matches m set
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
 where m.tournament_id=t.id;
 if v_has_progress then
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
$function$;
