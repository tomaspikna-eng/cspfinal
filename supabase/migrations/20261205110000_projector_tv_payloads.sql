-- ProjektorTV: one payload for the TV screen of a tournament, independent of
-- tournament stations, and a stable club screen that follows the club's
-- running tournament and otherwise shows the club's photo slideshow.

create or replace function public.get_tournament_tv_payload(p_tournament_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  t public.tournaments;
  v_state jsonb;
  v_matches jsonb;
begin
  select * into t from public.tournaments where id = p_tournament_id;
  if t.id is null or not (
       (t.status <> 'draft' and t.visibility in ('public','unlisted'))
       or t.owner_id = auth.uid()
       or public.is_admin(auth.uid())
     ) then
    raise exception 'TOURNAMENT_NOT_AVAILABLE';
  end if;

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
           'clock_paused_at', m.match_clock_paused_at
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
      'organizer_name', t.organizer_name
    ),
    'state', coalesce(v_state, '{}'::jsonb),
    'matches', v_matches,
    'server_now', now()
  );
end;
$$;

create or replace function public.get_club_screen_payload(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  c public.clubs;
  v_tournament uuid;
  v_photos jsonb;
begin
  select * into c from public.clubs where id = p_club_id;
  if c.id is null then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  -- The club's tournament that is being played now, else one finished in the
  -- last hour (so the final standings stay on screen for a while).
  select t.id into v_tournament
    from public.tournaments t
   where t.owner_id = c.owner_id
     and t.visibility in ('public','unlisted')
     and (
       (t.status = 'active' and t.started_at is not null
         and (t.date >= current_date - 1 or t.updated_at > now() - interval '6 hours'))
       or (t.status = 'completed' and t.completed_at > now() - interval '1 hour')
     )
   order by (t.status = 'active') desc, coalesce(t.started_at, t.updated_at) desc
   limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('path', gi.storage_path, 'caption', gi.caption)
           order by gi.sort_order, gi.created_at), '[]'::jsonb)
    into v_photos
    from public.gallery_collections g
    join public.gallery_images gi on gi.gallery_id = g.id
   where g.entity_type = 'club' and g.entity_id = c.id
     and g.visibility = 'public' and g.published_at is not null
     and gi.is_published;

  return jsonb_build_object(
    'club', jsonb_build_object('id', c.id, 'name', c.name),
    'tournament_id', v_tournament,
    'photos', v_photos,
    'server_now', now()
  );
end;
$$;

revoke all on function public.get_tournament_tv_payload(uuid) from public;
revoke all on function public.get_club_screen_payload(uuid) from public;
grant execute on function public.get_tournament_tv_payload(uuid) to anon, authenticated, service_role;
grant execute on function public.get_club_screen_payload(uuid) to anon, authenticated, service_role;
