
create table private.card_friendly_games(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(length(btrim(name)) between 1 and 80),
 state jsonb not null,
 revision integer not null default 1,
 status text not null default 'active' check(status in ('active','completed')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table private.card_friendly_games enable row level security;
revoke all on private.card_friendly_games from public,anon,authenticated;
create index card_friendly_games_owner_updated_idx on private.card_friendly_games(owner_id,updated_at desc);

create or replace function public.save_card_friendly_game(p_id uuid,p_revision integer,p_name text,p_state jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare
 uid uuid:=auth.uid(); g private.card_friendly_games%rowtype;
 players jsonb:=p_state->'players'; rules jsonb:=p_state->'rules'; scores jsonb:=p_state->'scores';
 party uuid:=nullif(p_state->>'partyId','')::uuid; series uuid:=nullif(p_state->>'seriesId','')::uuid;
 lim integer:=(p_state->>'limit')::int; mn integer:=(rules->>'min_points')::int;
 scorer text:=nullif(p_state->>'scorer',''); referee boolean:=coalesce((p_state->>'referee')::boolean,false);
 player_count int; result_rows jsonb; canonical jsonb; finished boolean; party_game uuid;
 start_at timestamptz; finish_at timestamptz; state_series_name text;
begin
 if uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 if p_id is null or p_revision is null or p_revision<0 or jsonb_typeof(p_state) is distinct from 'object' then raise exception 'INVALID_FRIENDLY_GAME'; end if;
 if pg_column_size(p_state)>2000000 or jsonb_typeof(players) is distinct from 'array' or jsonb_typeof(scores) is distinct from 'array' or jsonb_typeof(rules) is distinct from 'object' then raise exception 'INVALID_FRIENDLY_GAME'; end if;
 player_count:=jsonb_array_length(players);
 if player_count not between 2 and 5 or lim is null or lim not between 1 and 1000000 or mn is null or mn not between 0 and 10000 or coalesce(rules->>'game','') not in ('zoliky','gin_rummy','marias','custom') or jsonb_array_length(scores)>10000 then raise exception 'INVALID_FRIENDLY_GAME'; end if;
 if exists(select 1 from jsonb_array_elements(players) x where coalesce(x->>'id','') !~ '^[a-zA-Z0-9_-]{1,80}$' or length(btrim(coalesce(x->>'name',''))) not between 1 and 40) or
 (select count(distinct x->>'id') from jsonb_array_elements(players) x)<>player_count or
 (select count(distinct lower(btrim(x->>'name'))) from jsonb_array_elements(players) x)<>player_count then raise exception 'INVALID_FRIENDLY_PLAYERS'; end if;
 if (scorer is not null and not exists(select 1 from jsonb_array_elements(players) x where x->>'id'=scorer)) or (scorer is not null and referee) then raise exception 'INVALID_SCORER'; end if;
 if jsonb_array_length(scores)>0 and scorer is null and not referee then raise exception 'SCORER_REQUIRED'; end if;
 select * into g from private.card_friendly_games where id=p_id for update;
 if found then
   if g.owner_id<>uid then raise exception 'FRIENDLY_NOT_FOUND'; end if;
   if g.status='completed' then return jsonb_build_object('id',g.id,'name',g.name,'revision',g.revision,'status',g.status,'state',g.state); end if;
   if g.revision<>p_revision then raise exception 'FRIENDLY_VERSION_CONFLICT'; end if;
   if g.state->'players' is distinct from players or g.state->'rules' is distinct from rules or (g.state->>'limit')::int<>lim or nullif(g.state->>'partyId','')::uuid is distinct from party or nullif(g.state->>'seriesId','')::uuid is distinct from series then raise exception 'FRIENDLY_SETTINGS_LOCKED'; end if;
 else
   if p_revision<>0 or jsonb_array_length(scores)<>0 then raise exception 'FRIENDLY_NOT_FOUND'; end if;
   if length(btrim(coalesce(p_name,''))) not between 1 and 80 then raise exception 'FRIENDLY_NAME_REQUIRED'; end if;
 end if;
 if party is not null then
   perform 1 from public.card_parties where id=party and owner_id=uid for update;
   if not found then raise exception 'PARTY_NOT_FOUND_OR_FORBIDDEN'; end if;
   if (select count(*) from jsonb_array_elements(players) x join public.card_party_members m on m.id::text=x->>'id' and m.party_id=party)<>player_count then raise exception 'INVALID_PARTY_PLAYERS'; end if;
   if series is not null then
     select s.name into state_series_name from private.card_party_series s where s.id=series and s.party_id=party and s.closed_at is null;
     if not found then raise exception 'SERIES_NOT_ACTIVE'; end if;
   elsif g.id is null and exists(select 1 from private.card_party_series s where s.party_id=party and s.closed_at is null) then raise exception 'SERIES_CHANGED';
   end if;
 elsif series is not null then raise exception 'INVALID_SERIES'; end if;
 if exists(select 1 from jsonb_array_elements(scores) r where jsonb_typeof(r) is distinct from 'object') then raise exception 'INVALID_SCORE_ROW'; end if;
 if exists(select 1 from jsonb_array_elements(scores) r where
   (select count(*) from jsonb_object_keys(r))<>player_count or
   exists(select 1 from jsonb_array_elements(players) x where not (r ? (x->>'id'))) or
   exists(select 1 from jsonb_each(r) e where jsonb_typeof(e.value)<>'number' or (e.value::text !~ '^-?[0-9]{1,7}$') or (e.value::text::numeric>=0 and e.value::text::numeric<mn)) or
   (select count(*) from jsonb_each(r) e where case when jsonb_typeof(e.value)='number' then e.value::text::numeric<0 else false end)>1
 ) then raise exception 'INVALID_SCORE_ROW'; end if;
 with stats as(
   select x->>'id' as id,x->>'name' as name,ord,
    coalesce((select sum((r->>(x->>'id'))::bigint) from jsonb_array_elements(scores) r),0) as total,
    (select count(*) from jsonb_array_elements(scores) r where (r->>(x->>'id'))::int=(select min(e.value::text::int) from jsonb_each(r) e)) as wins,
    coalesce((scores->(jsonb_array_length(scores)-1)->>(x->>'id'))::int,0) as last
   from jsonb_array_elements(players) with ordinality a(x,ord)
 )
 select jsonb_agg(jsonb_build_object('member_id',id,'name',name,'total',total,'wins',wins,'last',last) order by total,wins desc,last,ord),coalesce(max(total)>=lim,false)
 into result_rows,finished from stats;
 start_at:=case when scorer is not null or referee then coalesce(nullif(g.state->>'started_at','')::timestamptz,now()) else null end;
 finish_at:=case when finished then now() end;
 if finished and party is not null then
   party_game:=public.save_card_party_game(party,jsonb_build_object('game_id',p_id,'series_id',series,'limit',lim,'rules',rules,'rows',scores,'players',result_rows,'started_at',start_at,'finished_at',finish_at));
 end if;
 canonical:=jsonb_build_object('phase',case when finished then 'over' else 'play' end,'players',players,'limit',lim,'rules',rules,'scores',scores,'scorer',scorer,'referee',referee,
 'started_at',start_at,'finished_at',finish_at,'partyId',party,'seriesId',series,'seriesName',state_series_name,'gameId',p_id,'savedGameId',party_game,'newParty',false,'friendlyId',p_id,'results',result_rows);
 if g.id is null then
  insert into private.card_friendly_games(id,owner_id,name,state,status) values(p_id,uid,btrim(p_name),canonical,case when finished then 'completed' else 'active' end) returning * into g;
 else
  update private.card_friendly_games set state=canonical,status=case when finished then 'completed' else 'active' end,revision=revision+1,updated_at=now() where id=p_id returning * into g;
 end if;
 return jsonb_build_object('id',g.id,'name',g.name,'revision',g.revision,'status',g.status,'state',g.state);
end $f$;
revoke all on function public.save_card_friendly_game(uuid,integer,text,jsonb) from public,anon;
grant execute on function public.save_card_friendly_game(uuid,integer,text,jsonb) to authenticated;

create or replace function public.get_card_friendly_game(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('id',id,'name',name,'revision',revision,'status',status,'state',state)
 from private.card_friendly_games where id=p_id and owner_id=auth.uid()
$f$;
revoke all on function public.get_card_friendly_game(uuid) from public,anon;
grant execute on function public.get_card_friendly_game(uuid) to authenticated;
create or replace function public.list_card_friendly_games()
returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'created_at',created_at,'updated_at',updated_at,
 'discipline',state->'rules'->>'game','limit',state->'limit','players',state->'players','results',state->'results','hands',jsonb_array_length(state->'scores'),'series_name',state->>'seriesName')
 order by updated_at desc),'[]'::jsonb) from private.card_friendly_games where owner_id=auth.uid()
$f$;
revoke all on function public.list_card_friendly_games() from public,anon;
grant execute on function public.list_card_friendly_games() to authenticated;
