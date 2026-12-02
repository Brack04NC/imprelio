create function public.imprelio_programme_write_v5(org uuid, payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  items jsonb := payload->'equipment_items';
  item jsonb;
  first_saved jsonb;
  schedule jsonb;
  saved jsonb;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or payload - array['action', 'entries', 'equipment_items', 'vehicle'] <> '{}'::jsonb
    or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Controlla i dati delle attrezzature.' using errcode = '22023';
  end if;
  if jsonb_array_length(items) not between 1 and 20 then
    raise exception 'Inserisci da 1 a 20 attrezzature per salvataggio.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item - array['id','assignee_id','article_id','quantity'] <> '{}'::jsonb
      or jsonb_typeof(item->'id') is distinct from 'string' or jsonb_typeof(item->'assignee_id') is distinct from 'string'
      or jsonb_typeof(item->'article_id') is distinct from 'string' or jsonb_typeof(item->'quantity') is distinct from 'string' then
      raise exception 'Controlla attrezzatura, quantità e destinatario.' using errcode = '22023';
    end if;
  end loop;
  if exists (
    select from jsonb_array_elements(items) i(value) group by (i.value->>'id')::uuid having count(*) > 1
  ) or exists (
    select from jsonb_array_elements(items) i(value)
      group by (i.value->>'assignee_id')::uuid, (i.value->>'article_id')::uuid having count(*) > 1
  ) then
    raise exception 'Per la stessa persona o squadra somma le quantità in una sola riga per attrezzatura.' using errcode = '22023';
  end if;

  -- The existing bundle acquires the company lock, checks permissions, writes the
  -- staff only once and validates the optional vehicle and first equipment item.
  first_saved := public.imprelio_programme_write_v4(org,
    (payload - 'equipment_items') || jsonb_build_object('equipment', items->0));
  schedule := jsonb_build_object('action', 'equipment_save',
    'site_id', first_saved #> '{equipment,site_id}', 'work_date', first_saved #> '{equipment,work_date}',
    'start_time', first_saved #> '{equipment,start_time}', 'end_time', first_saved #> '{equipment,end_time}',
    'time_slots', first_saved #> '{equipment,time_slots}', 'expected_updated_at', null);
  if schedule->>'time_slots' is not null then schedule := schedule - 'start_time' - 'end_time'; end if;
  saved := jsonb_build_array(first_saved->'equipment');
  for item in select value from jsonb_array_elements(items) with ordinality i(value, position) where position > 1 order by position loop
    if not exists (select from jsonb_array_elements(payload->'entries') e(value)
      where (e.value->>'assignee_id')::uuid = (item->>'assignee_id')::uuid) then
      raise exception 'Assegna l’attrezzatura a una persona o squadra selezionata.' using errcode = '22023';
    end if;
    saved := saved || jsonb_build_array(public.imprelio_programme_write_v3(org, item || schedule));
  end loop;
  return jsonb_build_object('equipment_items', saved, 'vehicle', first_saved->'vehicle');
exception
  when invalid_text_representation then
    raise exception 'Identificativi del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_programme_write_v5(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_write_v5(uuid,jsonb) to authenticated;
