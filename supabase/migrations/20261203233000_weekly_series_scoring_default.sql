-- Smaller default scoring for new (non-card) series: suits weekly club
-- tournaments that can run for up to 52 rounds. Existing series keep the
-- scoring they already have (e.g. Kaniansky pohár stays on kanianka_200).
--   1st 10 · 2nd 8 · 3rd 6 · 4th 5 · 5th–6th 4 · 7th–8th 3 · 9th+ 2

alter table public.event_series
  alter column ranking_config set default
  '{"version":1,"preset":"weekly_10","method":"placement_points","best_results_count":null,"attendance_bonus":0,
    "points":[{"min_position":1,"max_position":1,"points":10},{"min_position":2,"max_position":2,"points":8},
              {"min_position":3,"max_position":3,"points":6},{"min_position":4,"max_position":4,"points":5},
              {"min_position":5,"max_position":6,"points":4},{"min_position":7,"max_position":8,"points":3},
              {"min_position":9,"max_position":null,"points":2}],
    "tie_breakers":["victories","runner_up_finishes","third_places","best_position"]}'::jsonb;

create or replace function private.apply_event_series_scoring_preset()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_is_cards boolean := lower(btrim(coalesce(new.sport,''))) in ('karty','cards','card');
  v_new_preset text := coalesce(new.ranking_config->>'preset','');
  v_best jsonb := coalesce(new.ranking_config->'best_results_count','null'::jsonb);
  v_cards jsonb := '{"version":1,"preset":"cards_80","method":"placement_points","best_results_count":null,"attendance_bonus":0,"points":[{"min_position":1,"max_position":1,"points":80},{"min_position":2,"max_position":2,"points":60},{"min_position":3,"max_position":3,"points":48},{"min_position":4,"max_position":4,"points":40},{"min_position":5,"max_position":6,"points":28},{"min_position":7,"max_position":8,"points":20},{"min_position":9,"max_position":null,"points":12}],"tie_breakers":["victories","runner_up_finishes","third_places","best_position"]}'::jsonb;
  v_sports jsonb := '{"version":1,"preset":"weekly_10","method":"placement_points","best_results_count":null,"attendance_bonus":0,"points":[{"min_position":1,"max_position":1,"points":10},{"min_position":2,"max_position":2,"points":8},{"min_position":3,"max_position":3,"points":6},{"min_position":4,"max_position":4,"points":5},{"min_position":5,"max_position":6,"points":4},{"min_position":7,"max_position":8,"points":3},{"min_position":9,"max_position":null,"points":2}],"tie_breakers":["victories","runner_up_finishes","third_places","best_position"]}'::jsonb;
begin
  if tg_op='INSERT' then
    if v_is_cards then new.ranking_config:=jsonb_set(v_cards,'{best_results_count}',v_best,true); end if;
  elsif new.sport is distinct from old.sport then
    if v_is_cards and v_new_preset in ('','kanianka_200','weekly_10') then
      new.ranking_config:=jsonb_set(v_cards,'{best_results_count}',v_best,true);
    elsif not v_is_cards and coalesce(old.ranking_config->>'preset','')='cards_80' then
      new.ranking_config:=jsonb_set(v_sports,'{best_results_count}',v_best,true);
    end if;
  end if;
  return new;
end;
$function$;
