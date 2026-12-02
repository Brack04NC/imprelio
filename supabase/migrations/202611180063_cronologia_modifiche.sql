create table public.workspace_change_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  actor_label text,
  category text not null check (category in ('assignments', 'pricing', 'documents', 'directory')),
  entity text not null,
  record_id uuid not null,
  record_label text not null,
  action text not null check (action in ('insert', 'update', 'delete', 'trash', 'restore')),
  before_values jsonb not null,
  after_values jsonb not null
);

create index workspace_change_events_recent on public.workspace_change_events (organization_id, occurred_at desc, id desc);
create index workspace_change_events_category on public.workspace_change_events (organization_id, category, occurred_at desc, id desc);
alter table public.workspace_change_events enable row level security;
revoke all on public.workspace_change_events from public, anon, authenticated;
grant select on public.workspace_change_events to authenticated;
create policy workspace_change_events_admin_read on public.workspace_change_events for select to authenticated
  using (imprelio_private.has_access(organization_id, true));

create function imprelio_private.workspace_audit_fields(row_data jsonb, keys text[])
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(value.key, value.value), '{}'::jsonb)
    from jsonb_each(row_data) value where value.key = any(keys)
$$;

create function imprelio_private.workspace_audit_amounts(lines jsonb, price_key text)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'quantity', case when line.value->>'quantity' ~ '^[0-9]{1,12}([.][0-9]{1,3})?$' then line.value->>'quantity' end,
    'price', case when line.value->>price_key ~ '^[0-9]{1,12}([.][0-9]{1,3})?$' then line.value->>price_key end
  )) order by line.ordinality), '[]'::jsonb) from jsonb_array_elements(lines) with ordinality line(value, ordinality)
$$;

create function imprelio_private.audit_workspace_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  current_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  record_data jsonb := case when tg_op = 'DELETE' then previous else current_row end;
  organization uuid := (record_data->>'organization_id')::uuid;
  actor uuid := (select auth.uid());
  author text;
  entity_name text := tg_table_name;
  event_category text := tg_argv[0];
  event_action text := lower(tg_op);
  keys text[] := string_to_array(tg_argv[1], ',');
  old_values jsonb;
  new_values jsonb;
  changes_old jsonb;
  changes_new jsonb;
  label text;
  nested_keys text[];
begin
  if not exists (select from public.organizations where id = organization) then return null; end if;

  if tg_table_name = 'trashed_records' then
    entity_name := record_data->>'entity';
    case entity_name
      when 'operation' then
        event_category := case record_data#>>'{snapshot,kind}'
          when 'invoice' then 'documents' when 'order' then 'documents' when 'ddt' then 'documents'
          when 'estimate' then 'documents' else 'directory' end;
      when 'site' then event_category := 'directory';
      when 'client' then event_category := 'directory';
      when 'estimate_pdf' then event_category := 'documents';
      when 'document_import' then event_category := 'documents';
      else return null; -- Restored quotes and interventions also pass through their own table triggers.
    end case;
    event_action := case when tg_op = 'DELETE' then 'restore' else 'trash' end;
    old_values := jsonb_build_object('trashed', tg_op = 'DELETE');
    new_values := jsonb_build_object('trashed', tg_op <> 'DELETE');
    record_data := record_data->'snapshot' || jsonb_build_object('id', record_data->'id');
  else
    if tg_table_name in ('document_imports', 'estimate_pdf_files') then
      -- Upload reservations are temporary. Only finalized files belong in the register.
      if previous->>'uploaded_at' is null and current_row->>'uploaded_at' is null then return null; end if;
      if tg_op = 'UPDATE' and previous->>'uploaded_at' is null then
        event_action := 'insert';
        previous := '{}'::jsonb;
      end if;
    end if;
    old_values := imprelio_private.workspace_audit_fields(previous, keys);
    new_values := imprelio_private.workspace_audit_fields(current_row, keys);

    if tg_table_name = 'operation_records' then
      entity_name := record_data->>'kind';
      event_category := case when entity_name in ('invoice', 'order', 'ddt', 'estimate') then 'documents' else 'directory' end;
      case entity_name
        when 'employee' then nested_keys := array['code', 'role', 'phone', 'email'];
        when 'worker' then nested_keys := array['code', 'qualification', 'phone', 'email'];
        when 'crew' then nested_keys := array['team_type', 'company', 'specialty', 'contact', 'headcount', 'phone', 'email'];
        when 'article' then nested_keys := array['code', 'category', 'unit', 'stock_min', 'location', 'plate', 'serial_number', 'vehicle_category'];
        when 'invoice' then nested_keys := array['direction', 'party', 'due_date', 'paid_date', 'vat'];
        when 'order' then nested_keys := array['supplier', 'expected_date', 'destination', 'vat'];
        when 'ddt' then nested_keys := array['recipient', 'direction', 'sender', 'destination', 'carrier', 'packages'];
        when 'estimate' then nested_keys := array['revision'];
        else return null;
      end case;
      old_values := old_values || imprelio_private.workspace_audit_fields(previous->'fields', nested_keys);
      new_values := new_values || imprelio_private.workspace_audit_fields(current_row->'fields', nested_keys);
    end if;
    if entity_name in ('invoice', 'order', 'ddt', 'estimate', 'estimate_quotes') then
      if previous ? 'lines' then
        old_values := old_values || jsonb_build_object('amounts', imprelio_private.workspace_audit_amounts(previous->'lines',
          case when entity_name = 'estimate_quotes' then 'price' else 'unit_price' end));
      end if;
      if current_row ? 'lines' then
        new_values := new_values || jsonb_build_object('amounts', imprelio_private.workspace_audit_amounts(current_row->'lines',
          case when entity_name = 'estimate_quotes' then 'price' else 'unit_price' end));
      end if;
    end if;
  end if;

  if old_values = new_values then return null; end if;
  select coalesce(jsonb_object_agg(field.key, field.value), '{}'::jsonb) into changes_old
    from jsonb_each(old_values) field where field.value is distinct from new_values->field.key;
  select coalesce(jsonb_object_agg(field.key, field.value), '{}'::jsonb) into changes_new
    from jsonb_each(new_values) field where field.value is distinct from old_values->field.key;
  select coalesce(nullif(member.profile_alias, ''), member.email) into author
    from public.organization_members member where member.organization_id = organization and member.user_id = actor;
  label := coalesce(record_data->>'title', record_data->>'label', record_data->>'name', record_data->>'file_name',
    case when entity_name = 'interventions' then nullif(record_data->>'zone', '') end);
  if label is null and event_category = 'assignments' then
    select title into label from public.operation_records where organization_id = organization
      and id = coalesce(record_data->>'assignee_id', record_data->>'person_id', record_data->>'vehicle_id')::uuid;
  end if;
  insert into public.workspace_change_events (organization_id, actor_id, actor_label, category, entity, record_id,
    record_label, action, before_values, after_values)
  values (organization, actor, author, event_category, entity_name, (record_data->>'id')::uuid, coalesce(label, ''), event_action, changes_old, changes_new);
  return null;
end;
$$;

revoke all on function imprelio_private.workspace_audit_fields(jsonb, text[]), imprelio_private.workspace_audit_amounts(jsonb, text),
  imprelio_private.audit_workspace_change() from public, anon, authenticated;

create trigger workspace_audit after insert or update or delete on public.site_staff_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,periods');
create trigger workspace_audit after insert or update or delete on public.crew_memberships
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'crew_id,person_id,start_date,end_date');
create trigger workspace_audit after insert or update or delete on public.programme_equipment_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,article_id,work_date,start_time,end_time,time_slots,quantity');
create trigger workspace_audit after insert or update or delete on public.vehicle_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,vehicle_id,periods');
create trigger workspace_audit after insert or update or delete on public.interventions
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,kind,zone,due_date,time,end_time,status,assignee_ids');
create trigger workspace_audit after insert or update or delete on public.estimate_rates
  for each row execute function imprelio_private.audit_workspace_change('pricing', 'label,code,phrase,unit,kind,months,price');
create trigger workspace_audit after insert or update or delete on public.estimate_quotes
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,title,source_name');
create trigger workspace_audit after insert or update or delete on public.estimate_pdf_files
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,file_name,size_bytes,uploaded_at');
create trigger workspace_audit after insert or update or delete on public.document_imports
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,kind,file_name,mime_type,size_bytes,uploaded_at');
create trigger workspace_audit after insert or update or delete on public.clients
  for each row execute function imprelio_private.audit_workspace_change('directory', 'name,contact_name,email,phone,address');
create trigger workspace_audit after insert or update or delete on public.sites
  for each row execute function imprelio_private.audit_workspace_change('directory', 'name,address,city,manager,status,client_id,region_code');
create trigger workspace_audit after insert or update or delete on public.operation_records
  for each row execute function imprelio_private.audit_workspace_change('directory', 'site_id,title,status,record_date,archived');
create trigger workspace_audit after insert or delete on imprelio_private.trashed_records
  for each row execute function imprelio_private.audit_workspace_change('directory', '');
