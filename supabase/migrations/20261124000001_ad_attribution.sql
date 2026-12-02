-- Tracking de anuncios (Click-to-WhatsApp). Cuando un cliente escribe desde
-- un anuncio, Meta adjunta un objeto `referral` al mensaje entrante con el
-- ID del anuncio y el ctwa_clid. Cada referral es un "toque"; la
-- conversación apunta al último toque del ciclo de venta actual, y el pedido
-- copia esa atribución al registrarse (así el monto ganado se puede sumar por
-- anuncio aunque después el cliente vuelva desde otro anuncio).
create table lead_attributions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations (id),
  customer_id uuid references customers (id),
  message_id uuid references messages (id),
  source_type text,          -- 'ad' | 'post' | ...
  source_id text,            -- ID del anuncio (ad_id) cuando source_type = 'ad'
  source_url text,
  headline text,
  body text,
  media_type text,
  ctwa_clid text,            -- necesario para enviar eventos de conversión atribuibles
  raw jsonb,
  created_at timestamptz not null default now()
);

create index lead_attributions_conversation_idx on lead_attributions (conversation_id, created_at);
create index lead_attributions_source_idx on lead_attributions (source_id);

alter table conversations
  add column current_attribution_id uuid references lead_attributions (id);

alter table orders
  add column attribution_id uuid references lead_attributions (id);

create index orders_attribution_idx on orders (attribution_id);

-- register_order: misma lógica que en 20261121000010, más la copia de la
-- atribución vigente de la conversación al pedido.
create or replace function register_order(p_conversation_id uuid)
returns text
language plpgsql
as $$
declare
  v_conv conversations;
  v_draft jsonb;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_code text;
  v_item jsonb;
  v_receipt_message_id uuid;
begin
  select * into v_conv from conversations where id = p_conversation_id for update;
  if v_conv is null then
    raise exception 'conversation_not_found';
  end if;

  v_draft := v_conv.state_data;
  v_customer_id := v_conv.customer_id;

  if v_customer_id is null then
    raise exception 'missing_customer';
  end if;
  if v_draft -> 'items' is null or jsonb_array_length(v_draft -> 'items') = 0 then
    raise exception 'missing_items';
  end if;
  if (v_draft ->> 'requested_at') is null or (v_draft ->> 'delivery_deadline') is null then
    raise exception 'missing_delivery_time';
  end if;
  if (v_draft ->> 'zone_id') is null then
    raise exception 'missing_zone';
  end if;
  if (v_draft ->> 'receipt_message_id') is null then
    raise exception 'missing_receipt';
  end if;

  v_receipt_message_id := (v_draft ->> 'receipt_message_id')::uuid;
  v_order_code := next_order_code();

  insert into orders (
    order_code, customer_id, conversation_id, status, payment_status,
    requested_at, delivery_date, delivery_deadline, min_delivery_allowed,
    declared_sector, zone_id, attribution_id
  ) values (
    v_order_code, v_customer_id, p_conversation_id, 'pendiente_confirmacion', 'comprobante_en_revision',
    (v_draft ->> 'requested_at')::timestamptz,
    (v_draft ->> 'delivery_date')::date,
    (v_draft ->> 'delivery_deadline')::timestamptz,
    (v_draft ->> 'min_delivery_allowed')::timestamptz,
    v_draft ->> 'declared_sector',
    (v_draft ->> 'zone_id')::uuid,
    v_conv.current_attribution_id
  )
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(v_draft -> 'items')
  loop
    insert into order_items (order_id, product_id, product_name, unit_price, price_source, quantity)
    values (
      v_order_id,
      (v_item ->> 'product_id')::uuid,
      v_item ->> 'product_name',
      (v_item ->> 'unit_price')::numeric,
      coalesce(v_item ->> 'price_source', 'catalogo'),
      (v_item ->> 'quantity')::int
    );
  end loop;

  insert into payments (order_id, kind, receipt_message_id, status)
  values (v_order_id, 'abono', v_receipt_message_id, 'en_revision');

  update conversations
  set state = 'pedido_registrado',
      draft_order_id = v_order_id,
      state_data = '{}'::jsonb,
      funnel_stage = 'pago_en_revision'
  where id = p_conversation_id;

  return v_order_code;
end;
$$;

-- Un ciclo de venta nuevo se atribuye a su propio anuncio (o queda orgánico).
create or replace function reset_funnel_for_new_deal(p_conversation_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('app.allow_funnel_reset', 'true', true);
  update conversations
  set funnel_stage = 'nuevo_contacto',
      current_attribution_id = null
  where id = p_conversation_id;
  perform set_config('app.allow_funnel_reset', 'false', true);
end;
$$;
