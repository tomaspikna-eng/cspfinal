
create table private.card_party_series (
 id uuid primary key default gen_random_uuid(),
 party_id uuid not null references public.card_parties(id) on delete cascade,
 name text not null check(length(btrim(name)) between 1 and 80),
 total_rounds integer check(total_rounds between 1 and 10000),
 best_results_count integer check(best_results_count between 1 and 10000),
 final_round_multiplier integer not null default 1 check(final_round_multiplier between 1 and 3),
 ranking_config jsonb not null,
 visibility text not null check(visibility in ('public','private')),
 created_at timestamptz not null default now(),
 closed_at timestamptz,
 unique(id,party_id)
);
alter table private.card_party_series enable row level security;
revoke all on private.card_party_series from public,anon,authenticated;
create unique index card_party_one_active_series on private.card_party_series(party_id) where closed_at is null;
alter table public.card_party_games add column series_id uuid;
alter table public.card_party_games add constraint card_party_games_series_party_fk foreign key(series_id,party_id) references private.card_party_series(id,party_id);
create index card_party_games_series_idx on public.card_party_games(series_id,created_at,id);

create or replace function public.save_card_party_series(p_party_id uuid,p_series_id uuid,p_settings jsonb)
returns uuid language plpgsql security definer set search_path='' as $f$
declare
 p public.card_parties%rowtype;
 s private.card_party_series%rowtype;
 nm text:=btrim(coalesce(p_settings->>'name',''));
 n integer:=nullif(p_settings->>'total_rounds','')::int;
 k integer:=nullif(p_settings->>'best_results_count','')::int;
 mult integer:=coalesce((p_settings->>'final_round_multiplier')::int,1);
 vis text:=p_settings->>'visibility';
 cfg jsonb:=p_settings->'ranking_config';
 cnt integer;
 result_id uuid;
begin
 select * into p from public.card_parties where id=p_party_id and owner_id=auth.uid() for update;
 if p.id is null then raise exception 'PARTY_NOT_FOUND_OR_FORBIDDEN'; end if;
 if nm='' or length(nm)>80 or vis not in ('public','private') or vis is null or mult not between 1 and 3 or n not between 1 and 10000 or k not between 1 and 10000 or (n is not null and k>n) then raise exception 'INVALID_SERIES_SETTINGS'; end if;
 if jsonb_typeof(cfg->'points') is distinct from 'array' or jsonb_array_length(cfg->'points')<>5 then raise exception 'INVALID_SERIES_POINTS'; end if;
 if exists(select 1 from jsonb_array_elements(cfg->'points') with ordinality as x(r,i)
 where (r->>'min_position')::int is distinct from i::int
 or (r->>'max_position')::int is distinct from (case when i=5 then null else i::int end)
 or (r->>'points')::int is null or (r->>'points')::int not between 0 and 100000) then raise exception 'INVALID_SERIES_POINTS'; end if;
 if p_series_id is null then
  if exists(select 1 from private.card_party_series where party_id=p.id and closed_at is null) then raise exception 'ACTIVE_SERIES_EXISTS'; end if;
  insert into private.card_party_series(party_id,name,total_rounds,best_results_count,final_round_multiplier,ranking_config,visibility)
  values(p.id,nm,n,k,mult,cfg,vis) returning id into result_id;
 else
  select * into s from private.card_party_series where id=p_series_id and party_id=p.id and closed_at is null for update;
  if s.id is null then raise exception 'SERIES_NOT_ACTIVE'; end if;
  select count(*) into cnt from public.card_party_games where series_id=s.id;
  if n is not null and n<cnt then raise exception 'ROUND_COUNT_BELOW_PLAYED'; end if;
  update private.card_party_series set name=nm,total_rounds=n,best_results_count=k,final_round_multiplier=mult,ranking_config=cfg,visibility=vis where id=s.id;
  result_id:=s.id;
 end if;
 return result_id;
end $f$;
revoke all on function public.save_card_party_series(uuid,uuid,jsonb) from public,anon;
grant execute on function public.save_card_party_series(uuid,uuid,jsonb) to authenticated;

create or replace function public.close_card_party_series(p_party_id uuid,p_series_id uuid)
returns void language plpgsql security definer set search_path='' as $f$
begin
 perform 1 from public.card_parties where id=p_party_id and owner_id=auth.uid() for update;
 if not found then raise exception 'PARTY_NOT_FOUND_OR_FORBIDDEN'; end if;
 update private.card_party_series set closed_at=now() where id=p_series_id and party_id=p_party_id and closed_at is null;
 if not found then raise exception 'SERIES_NOT_ACTIVE'; end if;
end $f$;
revoke all on function public.close_card_party_series(uuid,uuid) from public,anon;
grant execute on function public.close_card_party_series(uuid,uuid) to authenticated;

create or replace function public.get_card_party_series(p_party_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare
 p public.card_parties%rowtype;
 own boolean;
begin
 select * into p from public.card_parties where id=p_party_id;
 if p.id is null then return null; end if;
 own:=coalesce(p.owner_id=auth.uid(),false) or coalesce(public.is_admin(auth.uid()),false);
 if not own and p.visibility<>'public' then return null; end if;
 return coalesce((
 select jsonb_agg(to_jsonb(s) || jsonb_build_object(
 'rounds_played', (select count(*) from public.card_party_games g where g.series_id=s.id),
 'standings',coalesce((
  with rounds as (
   select g.id,row_number() over(order by g.created_at,g.id) as round_no,count(*) over() as n
   from public.card_party_games g where g.series_id=s.id
  ), scored as (
   select r.*,rd.round_no,
    public.event_series_points_for_position(s.ranking_config,r.position) *
     case when rd.round_no=coalesce(s.total_rounds,case when s.closed_at is not null then rd.n end)
       then s.final_round_multiplier else 1 end as points
   from rounds rd join public.card_party_game_results r on r.game_id=rd.id
  ), ranked as (
    select *,row_number() over(partition by member_id order by points desc,position asc,round_no asc) as best_rank
    from scored
  )
  select jsonb_agg(to_jsonb(x) order by x.points desc,x.victories desc,x.avg_position,x.name)
  from (
   select m.id member_id,m.display_name name,
     coalesce(sum(r.points) filter(where s.best_results_count is null or r.best_rank<=s.best_results_count),0)::bigint points,
     count(*)::int games,count(*) filter(where r.position=1)::int victories,
     count(*) filter(where r.position=2)::int seconds,
     round(avg(r.position)::numeric,2) avg_position,
     coalesce(sum(r.wins),0)::int game_wins,
     count(*) filter(where s.best_results_count is null or r.best_rank<=s.best_results_count)::int counted_games
   from ranked r join public.card_party_members m on m.id=r.member_id
   group by m.id,m.display_name
  ) x
 ),'[]'::jsonb),
 'games',coalesce((
  with rounds as (
   select g.*,row_number() over(order by g.created_at,g.id) as round_no,count(*) over() as n
   from public.card_party_games g where g.series_id=s.id
  )
  select jsonb_agg(jsonb_build_object('id',g.id,'round_no',g.round_no,'played_at',g.played_at,
   'results',(select jsonb_agg(jsonb_build_object('name',m.display_name,'position',r.position,'total',r.total,
    'points',public.event_series_points_for_position(s.ranking_config,r.position)*
      case when g.round_no=coalesce(s.total_rounds,case when s.closed_at is not null then g.n end) then s.final_round_multiplier else 1 end
   ) order by r.position) from public.card_party_game_results r join public.card_party_members m on m.id=r.member_id where r.game_id=g.id)
  ) order by g.round_no desc) from rounds g
 ),'[]'::jsonb)
 ) order by s.closed_at nulls first,s.created_at desc)
 from private.card_party_series s where s.party_id=p.id and (own or s.visibility='public')
 ),'[]'::jsonb);
end $f$;
revoke all on function public.get_card_party_series(uuid) from public;
grant execute on function public.get_card_party_series(uuid) to anon,authenticated;

CREATE OR REPLACE FUNCTION public.delete_card_party_game(p_game_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.card_parties p join public.card_party_games g on g.party_id=p.id where g.id=p_game_id and (p.owner_id=auth.uid() or public.is_admin(auth.uid())) for update of p;
  if not found then raise exception 'GAME_NOT_FOUND_OR_FORBIDDEN'; end if;
  if exists(select 1 from public.card_party_games g join private.card_party_series s on s.id=g.series_id where g.id=p_game_id and s.closed_at is not null) then raise exception 'SERIES_ALREADY_CLOSED'; end if;
  delete from public.card_party_games g using public.card_parties p
   where g.id=p_game_id and p.id=g.party_id and (p.owner_id=(select auth.uid()) or public.is_admin((select auth.uid())));
  if not found then raise exception 'GAME_NOT_FOUND_OR_FORBIDDEN'; end if;
end $function$;
CREATE OR REPLACE FUNCTION public.get_card_party(p_party_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_p public.card_parties%rowtype; v_owner boolean;
begin
  select * into v_p from public.card_parties where id=p_party_id;
  if v_p.id is null then return null; end if;
  v_owner := coalesce(v_p.owner_id=(select auth.uid()),false) or coalesce(public.is_admin((select auth.uid())),false);
  if not v_owner and v_p.visibility<>'public' then return null; end if;
  return jsonb_build_object(
    'party',jsonb_build_object('id',v_p.id,'name',v_p.name,'game',v_p.game,'limit_points',v_p.limit_points,'rules',v_p.rules,'ranking_config',v_p.ranking_config,'visibility',v_p.visibility,'created_at',v_p.created_at,
      'owner_name',(select full_name from public.profiles where id=v_p.owner_id)),
    'is_owner',v_owner,
    'standings',coalesce((select jsonb_agg(row_to_json(s)::jsonb order by s.points desc, s.victories desc, s.avg_position asc, s.name) from (
        select m.id member_id, m.display_name name,
          coalesce(sum(public.card_party_points(v_p.ranking_config,r.position)),0)::int points,
          count(r.game_id)::int games,
          count(*) filter (where r.position=1)::int victories,
          count(*) filter (where r.position=2)::int seconds,
          round(avg(r.position)::numeric,2) avg_position,
          min(r.position) best_position,
          coalesce(sum(r.wins),0)::int game_wins
        from public.card_party_members m
        left join public.card_party_game_results r on r.member_id=m.id and (v_owner or not exists(
          select 1 from public.card_party_games g join private.card_party_series s on s.id=g.series_id where g.id=r.game_id and s.visibility='private'
        ))
        where m.party_id=v_p.id
        group by m.id, m.display_name
        having count(r.game_id)>0 or bool_or(m.active)
      ) s),'[]'::jsonb),
    'games',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'series_id',g.series_id,'series_closed',(select s.closed_at is not null from private.card_party_series s where s.id=g.series_id),'played_at',g.played_at,'started_at',g.started_at,'finished_at',g.finished_at,'limit_points',g.limit_points,'rounds',jsonb_array_length(g.rows),
        'results',(select jsonb_agg(jsonb_build_object('name',m.display_name,'position',r.position,'total',r.total,'points',public.card_party_points(v_p.ranking_config,r.position)) order by r.position)
                   from public.card_party_game_results r join public.card_party_members m on m.id=r.member_id where r.game_id=g.id)
      ) order by g.played_at desc) from (select * from public.card_party_games where party_id=v_p.id and (v_owner or not exists(select 1 from private.card_party_series s where s.id=card_party_games.series_id and s.visibility='private')) order by played_at desc limit 50) g),'[]'::jsonb),
    'members',case when v_owner then coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.display_name,'active',m.active) order by m.display_name) from public.card_party_members m where m.party_id=v_p.id),'[]'::jsonb) end
  );
end $function$;
CREATE OR REPLACE FUNCTION public.get_my_card_parties()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'limit_points',p.limit_points,'rules',p.rules,
    'games',(select count(*) from public.card_party_games g where g.party_id=p.id),
    'active_series',(select jsonb_build_object('id',s.id,'name',s.name,'total_rounds',s.total_rounds,'rounds_played',(select count(*) from public.card_party_games g where g.series_id=s.id)) from private.card_party_series s where s.party_id=p.id and s.closed_at is null),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.display_name) order by m.display_name) from public.card_party_members m where m.party_id=p.id and m.active),'[]'::jsonb)
  ) order by p.updated_at desc),'[]'::jsonb)
  from public.card_parties p where p.owner_id=(select auth.uid())
$function$;
CREATE OR REPLACE FUNCTION public.save_card_party_game(p_party_id uuid, p_game jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_party public.card_parties%rowtype; v_gid uuid; v_cnt int; v_series uuid; v_limit int; v_game_id uuid;
begin
  select * into v_party from public.card_parties where id=p_party_id and (owner_id=(select auth.uid()) or public.is_admin((select auth.uid()))) for update;
  if v_party.id is null then raise exception 'PARTY_NOT_FOUND_OR_FORBIDDEN'; end if;
  v_game_id:=nullif(p_game->>'game_id','')::uuid;
  if v_game_id is not null and exists(select 1 from public.card_party_games where id=v_game_id and party_id=p_party_id) then return v_game_id; end if;
  if p_game ? 'series_id' then
    v_series:=nullif(p_game->>'series_id','')::uuid;
  else
    select id into v_series from private.card_party_series where party_id=p_party_id and closed_at is null;
  end if;
  if v_series is not null then
    select total_rounds into v_limit from private.card_party_series where id=v_series and party_id=p_party_id and closed_at is null;
    if not found then raise exception 'SERIES_NOT_ACTIVE'; end if;
    if v_limit is not null and (select count(*) from public.card_party_games where series_id=v_series)>=v_limit then raise exception 'SERIES_ROUND_LIMIT_REACHED'; end if;
  end if;
  if jsonb_typeof(p_game->'players')<>'array' then raise exception 'PLAYERS_REQUIRED'; end if;
  select count(distinct (e.value->>'member_id')) into v_cnt from jsonb_array_elements(p_game->'players') e
    where exists(select 1 from public.card_party_members m where m.id=(e.value->>'member_id')::uuid and m.party_id=p_party_id);
  if v_cnt<2 or v_cnt<>jsonb_array_length(p_game->'players') then raise exception 'INVALID_PARTY_PLAYERS'; end if;
  insert into public.card_party_games(id,party_id,series_id,played_at,started_at,finished_at,limit_points,rules,rows)
  values (coalesce(v_game_id,gen_random_uuid()),p_party_id,v_series, coalesce(nullif(p_game->>'finished_at','')::timestamptz, now()), nullif(p_game->>'started_at','')::timestamptz,
          nullif(p_game->>'finished_at','')::timestamptz, greatest(1,coalesce((p_game->>'limit')::int, v_party.limit_points)),
          coalesce(p_game->'rules','{}'::jsonb), coalesce(p_game->'rows','[]'::jsonb))
  returning id into v_gid;
  insert into public.card_party_game_results(game_id,member_id,position,total,wins)
  select v_gid, (e.value->>'member_id')::uuid,
    row_number() over (order by (e.value->>'total')::int asc, coalesce((e.value->>'wins')::int,0) desc, e.ord)::int,
    (e.value->>'total')::int, coalesce((e.value->>'wins')::int,0)
  from jsonb_array_elements(p_game->'players') with ordinality e(value,ord);
  update public.card_parties set updated_at=now() where id=p_party_id;
  return v_gid;
end $function$;