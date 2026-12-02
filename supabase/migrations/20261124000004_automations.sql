-- Automatizaciones: "cuando una conversación entra a la etapa X, esperar N
-- minutos y enviar la plantilla Y". También permiten un envío masivo a
-- todas las conversaciones que están hoy en la etapa X.
--
-- Flujo: trigger en funnel_events -> automation_runs (pendiente, con
-- scheduled_at) -> Edge Function automation-runner (pg_cron en producción,
-- botón "Procesar ahora" en local) reclama las vencidas, vuelve a validar y
-- envía.
alter table customers add column marketing_opt_out boolean not null default false;

create table automations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  enabled boolean not null default true,
  trigger_stage funnel_stage not null,
  delay_minutes int not null default 0 check (delay_minutes >= 0),
  template_id uuid not null references whatsapp_templates (id) on delete restrict,
  -- Una entrada por variable {{n}} del cuerpo, en orden. Valores: 'nombre',
  -- 'telefono', 'codigo_pedido', 'total', 'abono', 'saldo', 'fecha_entrega',
  -- o 'texto:<literal>'.
  variable_map jsonb not null default '[]',
  -- Si sigue en la etapa al momento de enviar (evita mandar "recuerde su
  -- pago" a alguien que ya pagó).
  only_if_still_in_stage boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger automations_set_updated_at
  before update on automations
  for each row execute function set_updated_at();

create table automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references automations (id) on delete cascade,
  conversation_id uuid not null references conversations (id),
  funnel_event_id uuid references funnel_events (id),
  origin text not null default 'etapa' check (origin in ('etapa', 'masivo')),
  scheduled_at timestamptz not null default now(),
  status text not null default 'pendiente'
    check (status in ('pendiente', 'procesando', 'enviado', 'omitido', 'error')),
  skip_reason text,
  message_id uuid references messages (id),
  error text,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index automation_runs_event_uniq on automation_runs (automation_id, funnel_event_id)
  where funnel_event_id is not null;
create index automation_runs_due_idx on automation_runs (status, scheduled_at);
create index automation_runs_conversation_idx on automation_runs (conversation_id, created_at);

create or replace function enqueue_stage_automations()
returns trigger
language plpgsql
as $$
begin
  insert into automation_runs (automation_id, conversation_id, funnel_event_id, origin, scheduled_at)
  select a.id, new.conversation_id, new.id, 'etapa', now() + make_interval(mins => a.delay_minutes)
  from automations a
  where a.enabled and a.trigger_stage = new.to_stage
  on conflict do nothing;
  return new;
end;
$$;

create trigger funnel_events_enqueue_automations
  after insert on funnel_events
  for each row execute function enqueue_stage_automations();

-- Envío masivo: una corrida inmediata por cada conversación que hoy está en
-- la etapa de la automatización. Devuelve cuántas se encolaron.
create or replace function enqueue_bulk_automation(p_automation_id uuid)
returns int
language plpgsql
as $$
declare
  v_count int;
begin
  insert into automation_runs (automation_id, conversation_id, origin, scheduled_at)
  select a.id, c.id, 'masivo', now()
  from automations a
  join conversations c on c.funnel_stage = a.trigger_stage
  where a.id = p_automation_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Reclama corridas vencidas de forma segura ante ejecuciones concurrentes.
create or replace function claim_due_automation_runs(p_limit int default 50)
returns setof automation_runs
language sql
as $$
  update automation_runs
  set status = 'procesando'
  where id in (
    select id from automation_runs
    where status = 'pendiente' and scheduled_at <= now()
    order by scheduled_at
    limit p_limit
    for update skip locked
  )
  returning *;
$$;

alter publication supabase_realtime add table automation_runs;
