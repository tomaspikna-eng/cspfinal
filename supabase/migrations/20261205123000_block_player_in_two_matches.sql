-- A player cannot be at two tables at once. Assigning a match to a table or
-- starting it is refused while either player has another match that is
-- assigned to a table or running.

create or replace function public.tournament_match_player_conflict(p_match_id uuid)
returns text
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select format('%s práve hrá %s', p.name,
                coalesce('za ' || nullif(o.tournament_resource_label, ''), 'iný zápas'))
    from public.matches m
    join public.matches o
      on o.tournament_id = m.tournament_id and o.id <> m.id
     and o.completed_at is null
     and coalesce(o.status, '') not in ('completed', 'forfeited', 'cancelled')
     and (o.tournament_resource_id is not null or o.status in ('in_progress', 'live'))
    join public.tournament_players p
      on p.id in (m.player1_id, m.player2_id) and p.id in (o.player1_id, o.player2_id)
   where m.id = p_match_id
   limit 1;
$$;
revoke all on function public.tournament_match_player_conflict(uuid) from public, anon;
grant execute on function public.tournament_match_player_conflict(uuid) to authenticated, service_role;

create or replace function private.guard_player_in_two_matches()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_conflict text;
begin
  -- only when the match is being put on a table or started
  if (new.tournament_resource_id is not null and new.tournament_resource_id is distinct from old.tournament_resource_id)
     or (new.status in ('in_progress', 'live') and coalesce(old.status, '') not in ('in_progress', 'live')) then
    select format('%s práve hrá %s', p.name,
                  coalesce('za ' || nullif(o.tournament_resource_label, ''), 'iný zápas'))
      into v_conflict
      from public.matches o
      join public.tournament_players p
        on p.id in (new.player1_id, new.player2_id) and p.id in (o.player1_id, o.player2_id)
     where o.tournament_id = new.tournament_id and o.id <> new.id
       and o.completed_at is null
       and coalesce(o.status, '') not in ('completed', 'forfeited', 'cancelled')
       and (o.tournament_resource_id is not null or o.status in ('in_progress', 'live'))
     limit 1;
    if v_conflict is not null then
      raise exception '%. Tento zápas sa zatiaľ nedá dať na stôl ani spustiť.', v_conflict using errcode = 'P0001', hint = 'PLAYER_BUSY';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists matches_guard_player_in_two_matches on public.matches;
create trigger matches_guard_player_in_two_matches
  before update of tournament_resource_id, status on public.matches
  for each row execute function private.guard_player_in_two_matches();

-- SMART and suggestions skip matches whose players are busy elsewhere.
create or replace function public.assign_next_tournament_match(p_resource_id uuid)
returns public.matches
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_tid uuid; v_mid uuid; v_match public.matches;
begin
  select r.tournament_id into v_tid from public.tournament_resources r join public.tournaments t on t.id=r.tournament_id
   where r.id=p_resource_id and r.is_active and r.status='available' and r.current_match_id is null
     and (t.owner_id=auth.uid() or public.is_admin(auth.uid())) for update of r;
  if v_tid is null then raise exception 'Resource is not available or access denied'; end if;
  select m.id into v_mid from public.matches m
   where m.tournament_id=v_tid and m.player1_id is not null and m.player2_id is not null
     and m.status in ('pending','waiting_for_table','ready','called','player_arriving') and m.tournament_resource_id is null
     and public.tournament_match_player_conflict(m.id) is null
   order by coalesce(m.round_number,999999),coalesce(m.match_number,999999),m.created_at limit 1 for update skip locked;
  if v_mid is null then raise exception 'No eligible match is waiting'; end if;
  v_match:=public.assign_tournament_match(p_resource_id,v_mid);
  return v_match;
end $$;

create or replace function public.suggest_next_tournament_matches(p_tournament_id uuid, p_limit integer default 20)
returns table(match_id uuid, round_key text, round_number integer, match_number integer, player1_id uuid, player1_name text, player2_id uuid, player2_name text, priority integer)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select m.id,m.round_key,m.round_number,m.match_number,m.player1_id,p1.name,m.player2_id,p2.name,
         row_number() over(order by coalesce(m.round_number,999999),coalesce(m.match_number,999999),m.created_at)::integer
  from public.matches m join public.tournaments t on t.id=m.tournament_id
  left join public.tournament_players p1 on p1.id=m.player1_id left join public.tournament_players p2 on p2.id=m.player2_id
  where m.tournament_id=p_tournament_id and (t.owner_id=auth.uid() or public.is_admin(auth.uid()))
    and m.player1_id is not null and m.player2_id is not null
    and m.status in ('pending','waiting_for_table','ready','called','player_arriving') and m.tournament_resource_id is null
    and public.tournament_match_player_conflict(m.id) is null
  order by coalesce(m.round_number,999999),coalesce(m.match_number,999999),m.created_at
  limit greatest(1,least(coalesce(p_limit,20),200));
$$;
