
create or replace function public.delete_card_friendly_game(p_id uuid,p_revision integer)
returns void
language plpgsql security definer set search_path=''
as $f$
declare
 uid uuid:=auth.uid();
 g private.card_friendly_games%rowtype;
 party uuid;
 saved uuid;
begin
 if uid is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 select * into g from private.card_friendly_games where id=p_id and owner_id=uid for update;
 if not found then raise exception 'FRIENDLY_NOT_FOUND'; end if;
 if g.revision is distinct from p_revision then raise exception 'FRIENDLY_VERSION_CONFLICT'; end if;
 party:=nullif(g.state->>'partyId','')::uuid;
 saved:=nullif(g.state->>'savedGameId','')::uuid;
 if g.status='completed' and saved is not null then
   if saved is distinct from g.id or party is null then raise exception 'FRIENDLY_RESULT_MISMATCH'; end if;
   -- Same lock order as save_card_friendly_game. The explicitly confirmed
   -- removal also removes a completed result from a closed series, while
   -- leaving the series closed. Rankings are derived from remaining results.
   perform 1 from public.card_parties where id=party and owner_id=uid for update;
   if found then
     if exists(select 1 from public.card_party_games where id=saved and party_id<>party) then raise exception 'FRIENDLY_RESULT_MISMATCH'; end if;
     delete from public.card_party_games where id=saved and party_id=party;
     update public.card_parties set updated_at=now() where id=party;
   elsif exists(select 1 from public.card_party_games where id=saved) then
     raise exception 'PARTY_NOT_FOUND_OR_FORBIDDEN';
   end if;
 end if;
 delete from private.card_friendly_games where id=g.id and owner_id=uid;
end
$f$;
revoke all on function public.delete_card_friendly_game(uuid,integer) from public,anon;
grant execute on function public.delete_card_friendly_game(uuid,integer) to authenticated;

create or replace function public.list_card_friendly_games()
returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'created_at',created_at,'updated_at',updated_at,
 'discipline',state->'rules'->>'game','limit',state->'limit','players',state->'players','results',state->'results','hands',jsonb_array_length(state->'scores'),'series_name',state->>'seriesName',
 'revision',revision,'has_party_result',status='completed' and nullif(state->>'savedGameId','') is not null,
 'has_series',nullif(state->>'seriesId','') is not null)
 order by updated_at desc),'[]'::jsonb) from private.card_friendly_games where owner_id=auth.uid()
$f$;
revoke all on function public.list_card_friendly_games() from public,anon;
grant execute on function public.list_card_friendly_games() to authenticated;
