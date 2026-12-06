create or replace function public.sync_started_match_resource()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_resource_id uuid;
begin
  v_resource_id := coalesce(new.tournament_resource_id, old.tournament_resource_id);

  if new.status in ('in_progress','live')
     and coalesce(old.status,'') not in ('in_progress','live') then
    update public.tournament_resources
    set status='in_progress',
        current_match_id=new.id,
        tablet_last_seen_at=now(),
        updated_at=now()
    where id=v_resource_id
      and tournament_id=new.tournament_id
      and is_active=true;

    update public.tournament_resource_assignments
    set started_at=coalesce(started_at,now())
    where match_id=new.id
      and resource_id=v_resource_id
      and released_at is null;

  elsif old.status in ('in_progress','live')
        and coalesce(new.status,'') not in ('in_progress','live','completed','forfeited','cancelled') then
    update public.tournament_resources
    set status='assigned',
        current_match_id=new.id,
        updated_at=now()
    where id=v_resource_id
      and tournament_id=new.tournament_id
      and current_match_id=new.id
      and is_active=true;
  end if;

  return new;
end;
$$;
