-- Eventos de conversión por etapa del embudo (Conversions API para
-- Business Messaging, permiso whatsapp_business_manage_events). Cuando una
-- conversación entra a una etapa con regla activa, se crea un evento
-- "pendiente_datos"; el operador llena valor/moneda/contenido a mano en el
-- panel y recién ahí se envía a Meta (Edge Function meta-events).
create table stage_event_rules (
  id uuid primary key default gen_random_uuid(),
  stage funnel_stage not null,
  event_name text not null,  -- Purchase, Lead, InitiateCheckout, AddToCart, ViewContent, ...
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (stage, event_name)
);

create table meta_events (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations (id),
  order_id uuid references orders (id),
  rule_id uuid references stage_event_rules (id) on delete set null,
  funnel_event_id uuid references funnel_events (id),
  attribution_id uuid references lead_attributions (id),
  event_name text not null,
  status text not null default 'pendiente_datos'
    check (status in ('pendiente_datos', 'enviado', 'descartado', 'error')),
  suggested_value numeric(12,2),   -- solo sugerencia (total del pedido); el operador decide
  value numeric(12,2),
  currency text,
  custom_data jsonb not null default '{}',
  ctwa_clid text,
  sent_at timestamptz,
  sent_by text,
  response jsonb,
  error text,
  created_at timestamptz not null default now()
);

create unique index meta_events_rule_event_uniq on meta_events (rule_id, funnel_event_id)
  where funnel_event_id is not null;
create index meta_events_status_idx on meta_events (status, created_at);
create index meta_events_conversation_idx on meta_events (conversation_id, created_at);

create or replace function enqueue_stage_meta_events()
returns trigger
language plpgsql
as $$
declare
  v_attribution_id uuid;
  v_ctwa_clid text;
  v_order orders;
begin
  if not exists (select 1 from stage_event_rules where enabled and stage = new.to_stage) then
    return new;
  end if;

  if new.order_id is not null then
    select * into v_order from orders where id = new.order_id;
  end if;

  -- Atribución: la del pedido si existe; si no, la vigente de la conversación.
  v_attribution_id := coalesce(
    v_order.attribution_id,
    (select current_attribution_id from conversations where id = new.conversation_id)
  );
  select ctwa_clid into v_ctwa_clid from lead_attributions where id = v_attribution_id;

  insert into meta_events (
    conversation_id, order_id, rule_id, funnel_event_id, attribution_id,
    event_name, suggested_value, ctwa_clid
  )
  select new.conversation_id, new.order_id, r.id, new.id, v_attribution_id,
         r.event_name, v_order.total, v_ctwa_clid
  from stage_event_rules r
  where r.enabled and r.stage = new.to_stage
  on conflict do nothing;

  return new;
end;
$$;

create trigger funnel_events_enqueue_meta_events
  after insert on funnel_events
  for each row execute function enqueue_stage_meta_events();

alter publication supabase_realtime add table meta_events;
