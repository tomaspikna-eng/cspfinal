-- A station could be deleted (or removed from operation) while a game was
-- still running on it. The live session then kept running without a station
-- and the reservation calendar showed the club as occupied for weeks.
-- Now removing such a station is refused until its game is stopped.

create or replace function private.guard_station_running_session()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if tg_op='UPDATE' and not (old.is_active and not new.is_active) then
    return new;
  end if;

  if exists(
    select 1 from public.club_manager_live_sessions l
    where l.station_id=old.id and l.status in ('running','paused')
  ) then
    raise exception 'STATION_HAS_RUNNING_SESSION'
      using hint='Najprv ukonči hru na tejto stanici v Live prevádzke.';
  end if;

  return case when tg_op='DELETE' then old else new end;
end;
$function$;

revoke all on function private.guard_station_running_session() from public, anon, authenticated;

drop trigger if exists stations_guard_running_session_delete on public.stations;
create trigger stations_guard_running_session_delete
  before delete on public.stations
  for each row execute function private.guard_station_running_session();

drop trigger if exists stations_guard_running_session_deactivate on public.stations;
create trigger stations_guard_running_session_deactivate
  before update of is_active on public.stations
  for each row execute function private.guard_station_running_session();
