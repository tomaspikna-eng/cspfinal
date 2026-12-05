-- QR codes on the TV open the scoreboard of the next matches. The QR carries
-- the match token, so the TV only receives tokens when it was opened with the
-- tournament's display key or the club's screen key (links from the owner).

create table if not exists public.tournament_display_keys (
  tournament_id uuid primary key references public.tournaments(id) on delete cascade,
  key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table if not exists public.club_screen_keys (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.tournament_display_keys enable row level security;
alter table public.club_screen_keys enable row level security;
revoke all on public.tournament_display_keys from anon, authenticated;
revoke all on public.club_screen_keys from anon, authenticated;

create or replace function public.get_my_tournament_display_key(p_tournament_id uuid)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v uuid;
begin
  if not exists (select 1 from public.tournaments t where t.id = p_tournament_id
                 and (t.owner_id = auth.uid() or public.is_admin(auth.uid()))) then
    raise exception 'TOURNAMENT_ACCESS_DENIED';
  end if;
  insert into public.tournament_display_keys(tournament_id) values (p_tournament_id) on conflict do nothing;
  select key into v from public.tournament_display_keys where tournament_id = p_tournament_id;
  return v;
end $$;

create or replace function public.get_my_club_screen_key(p_club_id uuid)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v uuid;
begin
  if not exists (select 1 from public.clubs c where c.id = p_club_id
                 and (c.owner_id = auth.uid() or public.is_admin(auth.uid()))) then
    raise exception 'CLUB_ACCESS_DENIED';
  end if;
  insert into public.club_screen_keys(club_id) values (p_club_id) on conflict do nothing;
  select key into v from public.club_screen_keys where club_id = p_club_id;
  return v;
end $$;

drop function if exists public.get_tournament_tv_payload(uuid);
create or replace function public.get_tournament_tv_payload(p_tournament_id uuid, p_key uuid default null)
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
  v_tokens boolean;
begin
  select * into t from public.tournaments where id = p_tournament_id;
  if t.id is null or not (
       (t.status <> 'draft' and t.visibility in ('public','unlisted'))
       or t.owner_id = auth.uid()
       or public.is_admin(auth.uid())
     ) then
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
      'organizer_name', t.organizer_name
    ),
    'state', coalesce(v_state, '{}'::jsonb),
    'matches', v_matches,
    'qr', v_tokens,
    'server_now', now()
  );
end;
$$;

revoke all on function public.get_tournament_tv_payload(uuid, uuid) from public;
revoke all on function public.get_my_tournament_display_key(uuid) from public;
revoke all on function public.get_my_club_screen_key(uuid) from public;
grant execute on function public.get_tournament_tv_payload(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.get_my_tournament_display_key(uuid) to authenticated, service_role;
grant execute on function public.get_my_club_screen_key(uuid) to authenticated, service_role;
