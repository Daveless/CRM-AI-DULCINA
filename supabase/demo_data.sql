-- Datos de demostración para validar el panel. SOLO para proyectos de prueba: NUNCA correr en producción.
-- Genera 16 contactos repartidos en todas las etapas del embudo, 3 anuncios con gasto diario,
-- plantillas, automatizaciones, eventos de conversión y escalamientos. Usa las funciones reales
-- (advance_funnel_stage, register_order) para que los triggers creen corridas y eventos.
-- Todos los teléfonos son ficticios (prefijo 59399000xxxx).

-- Catálogo mínimo (catalog-sync lo reemplaza con el real)
insert into products (name, price, occasions, is_active) values
  ('Caja de rosas y chocolates', 40, '{amor,aniversario}', true),
  ('Desayuno sorpresa', 35, '{cumpleanos}', true),
  ('Caja de 12 trufas artesanales', 22, '{agradecimiento}', true),
  ('Arreglo premium con globo', 65, '{cumpleanos,amor}', true)
on conflict do nothing;

-- Anuncios (lo que traería ads-sync) y gasto diario de los últimos 30 días
insert into ads (ad_id, name, adset_name, campaign_id, campaign_name, status) values
  ('120000000000001', 'Rosas + chocolates · Video', 'Quito 25-45 parejas', '120000000000101', 'Amor y amistad', 'ACTIVE'),
  ('120000000000002', 'Desayuno sorpresa · Carrusel', 'Quito cumpleaños', '120000000000102', 'Cumpleaños', 'ACTIVE'),
  ('120000000000003', 'Trufas artesanales · Imagen', 'Quito intereses gourmet', '120000000000103', 'Regalos corporativos', 'PAUSED')
on conflict (ad_id) do nothing;

insert into ad_insights_daily (ad_id, date, spend, impressions, clicks, currency)
select a.ad_id, d::date,
       round((a.base + random() * a.base * 0.6)::numeric, 2),
       (800 + random() * 900)::int, (20 + random() * 40)::int, 'USD'
from (values ('120000000000001', 4.0), ('120000000000002', 3.0), ('120000000000003', 2.0)) a(ad_id, base),
     generate_series(current_date - 29, current_date, interval '1 day') d
on conflict (ad_id, date) do nothing;

-- Plantillas (estados variados; "Sincronizar" trae las reales de Meta)
insert into whatsapp_templates (name, language, category, status, components, quality_score, rejected_reason) values
  ('recordatorio_abono', 'es', 'UTILITY', 'APPROVED',
   '[{"type":"BODY","text":"Hola {{1}}, te recordamos que el abono de tu pedido es de ${{2}}. ¡Gracias por elegir Dulcina!","example":{"body_text":[["Ana","20.00"]]}}]', 'GREEN', null),
  ('seguimiento_cotizacion', 'es', 'MARKETING', 'APPROVED',
   '[{"type":"BODY","text":"Hola {{1}} 👋 ¿Pudiste elegir tu detalle? Seguimos disponibles para ayudarte.","example":{"body_text":[["Ana"]]}},{"type":"FOOTER","text":"Responde STOP para no recibir promociones"}]', 'GREEN', null),
  ('gracias_compra', 'es', 'MARKETING', 'PENDING',
   '[{"type":"BODY","text":"¡Gracias por tu compra, {{1}}! Esperamos que tu pedido {{2}} haya sido un éxito.","example":{"body_text":[["Ana","DUL-0001"]]}}]', null, null),
  ('promo_navidad', 'es', 'MARKETING', 'REJECTED',
   '[{"type":"BODY","text":"¡GANA GRATIS una caja! Escríbenos YA"}]', null, 'INVALID_FORMAT')
on conflict (name, language) do nothing;

-- Automatizaciones y regla de evento Purchase en "ganado"
-- Se crean pausadas: con el token real, "Procesar ahora" enviaría a los números ficticios.
insert into automations (name, trigger_stage, delay_minutes, template_id, variable_map, only_if_still_in_stage, enabled)
select 'Recordatorio de abono', 'esperando_pago'::funnel_stage, 120, id, '["nombre","abono"]'::jsonb, true, false from whatsapp_templates where name = 'recordatorio_abono'
union all
select 'Seguimiento de cotización', 'cotizando'::funnel_stage, 1440, id, '["nombre"]', true, false from whatsapp_templates where name = 'seguimiento_cotizacion'
union all
select 'Agradecimiento post-entrega', 'ganado'::funnel_stage, 60, id, '["nombre","codigo_pedido"]', false, false from whatsapp_templates where name = 'gracias_compra';

insert into stage_event_rules (stage, event_name, enabled) values
  ('ganado', 'Purchase', true),
  ('pago_en_revision', 'InitiateCheckout', true)
on conflict do nothing;

-- Generador de un "negocio" completo por contacto
create or replace function pg_temp.demo_deal(
  p_phone text, p_name text, p_ad text, p_headline text, p_product text, p_qty int,
  p_stage funnel_stage, p_days_ago int, p_first_msg text
) returns void language plpgsql as $$
declare
  v_cust uuid; v_conv uuid; v_msg uuid; v_attr uuid; v_receipt uuid; v_order uuid; v_prod products;
  v_shift interval := make_interval(days => p_days_ago);
  v_order_code text;
begin
  insert into customers (wa_id, phone_e164, full_name, consent_at, consent_version)
  values (p_phone, '+' || p_phone, p_name, now(), 'v1') returning id into v_cust;
  insert into conversations (wa_id, customer_id) values (p_phone, v_cust) returning id into v_conv;

  insert into messages (conversation_id, wa_message_id, direction, sender_type, msg_type, body, created_at)
  values (v_conv, 'wamid.demo.' || p_phone || '.1', 'in', 'cliente', 'text', p_first_msg, now()) returning id into v_msg;

  if p_ad is not null then
    insert into lead_attributions (conversation_id, customer_id, message_id, source_type, source_id, source_url, headline, body, media_type, ctwa_clid)
    values (v_conv, v_cust, v_msg, 'ad', p_ad, 'https://fb.me/demo' || right(p_ad, 3), p_headline,
            'Regalos que enamoran, entrega el mismo día en Quito', 'video', 'ARAkDEMO' || p_phone)
    returning id into v_attr;
    update conversations set current_attribution_id = v_attr where id = v_conv;
  end if;

  insert into messages (conversation_id, direction, sender_type, msg_type, body, created_at) values
    (v_conv, 'out', 'bot', 'text', '¡Hola ' || split_part(p_name, ' ', 1) || '! 🍫 Soy el asistente de Dulcina. ¿Para qué ocasión buscas el detalle?', now() + interval '1 minute');

  if p_stage = 'nuevo_contacto' then
    null;
  else
    perform advance_funnel_stage(v_conv, 'cotizando');
    insert into messages (conversation_id, wa_message_id, direction, sender_type, msg_type, body, created_at) values
      (v_conv, 'wamid.demo.' || p_phone || '.2', 'in', 'cliente', 'text', 'Me interesa ' || lower(p_product) || ', ¿lo entregan en Cumbayá?', now() + interval '3 minutes');
    insert into messages (conversation_id, direction, sender_type, msg_type, body, created_at) values
      (v_conv, 'out', 'bot', 'text', 'Sí, entregamos en Cumbayá 🙌. ¿Para qué fecha y hora lo necesitas?', now() + interval '4 minutes');
  end if;

  if p_stage = 'perdido' and p_qty = 0 then
    perform advance_funnel_stage(v_conv, 'perdido');
  elsif p_stage not in ('nuevo_contacto', 'cotizando') then
    perform advance_funnel_stage(v_conv, 'esperando_pago');
    if p_stage <> 'esperando_pago' then
      select * into v_prod from products where name = p_product;
      insert into messages (conversation_id, wa_message_id, direction, sender_type, msg_type, body, created_at)
      values (v_conv, 'wamid.demo.' || p_phone || '.3', 'in', 'cliente', 'image', 'Comprobante de transferencia', now() + interval '20 minutes')
      returning id into v_receipt;
      update conversations set state_data = jsonb_build_object(
        'items', jsonb_build_array(jsonb_build_object('product_id', v_prod.id, 'product_name', v_prod.name, 'unit_price', v_prod.price, 'quantity', p_qty)),
        'requested_at', now(), 'delivery_date', current_date + 1, 'delivery_deadline', now() + interval '1 day',
        'zone_id', (select id from coverage_zones where name = 'Cumbaya'), 'declared_sector', 'Cumbayá',
        'receipt_message_id', v_receipt)
      where id = v_conv;
      v_order_code := register_order(v_conv);
      select id into v_order from orders where order_code = v_order_code;
      perform advance_funnel_stage(v_conv, 'pago_en_revision');

      if p_stage in ('confirmado', 'ganado') then
        update payments set status = 'verificado', amount_verified = (select deposit_required from orders where id = v_order),
               amount_declared = (select deposit_required from orders where id = v_order), method = 'transferencia', verified_at = now()
        where order_id = v_order;
        update orders set status = 'confirmado', confirmed_at = now() where id = v_order;
        perform advance_funnel_stage(v_conv, 'confirmado');
      end if;
      if p_stage = 'ganado' then
        insert into payments (order_id, kind, amount_declared, amount_verified, method, status, verified_at)
        select v_order, 'saldo', total - deposit_required, total - deposit_required, 'transferencia', 'verificado', now() from orders where id = v_order;
        update orders set status = 'entregado', delivered_at = now() + interval '1 day' where id = v_order;
        perform advance_funnel_stage(v_conv, 'ganado');
        insert into messages (conversation_id, wa_message_id, direction, sender_type, msg_type, body, created_at) values
          (v_conv, 'wamid.demo.' || p_phone || '.4', 'in', 'cliente', 'text', '¡Llegó perfecto, muchas gracias! 😍', now() + interval '1 day 2 hours');
      end if;
      if p_stage = 'perdido' then
        update orders set status = 'cancelado', cancelled_reason = 'Cliente desistió: fecha no disponible', cancelled_at = now() where id = v_order;
        perform advance_funnel_stage(v_conv, 'perdido');
      end if;
    end if;
  end if;

  -- Distribuir en el tiempo: todo el negocio ocurrió hace p_days_ago días
  update messages set created_at = created_at - v_shift where conversation_id = v_conv;
  update lead_attributions set created_at = created_at - v_shift where conversation_id = v_conv;
  update funnel_events f set created_at = f.created_at - v_shift + (s.rn * interval '5 hours')
  from (select id, row_number() over (order by created_at, id) rn from funnel_events where conversation_id = v_conv) s
  where f.id = s.id;
  update orders set created_at = created_at - v_shift, requested_at = requested_at - v_shift,
         delivery_date = delivery_date - p_days_ago, confirmed_at = confirmed_at - v_shift,
         delivered_at = delivered_at - v_shift, cancelled_at = cancelled_at - v_shift
  where conversation_id = v_conv;
  update payments set created_at = created_at - v_shift, verified_at = verified_at - v_shift
  where order_id in (select id from orders where conversation_id = v_conv);
  update meta_events set created_at = created_at - v_shift where conversation_id = v_conv;
  update automation_runs set created_at = created_at - v_shift, scheduled_at = scheduled_at - v_shift where conversation_id = v_conv;
  update customers set created_at = created_at - v_shift where id = v_cust;
  update conversations set created_at = created_at - v_shift,
         funnel_stage_changed_at = coalesce((select max(created_at) from funnel_events where conversation_id = v_conv), created_at - v_shift),
         last_inbound_at = (select max(created_at) from messages where conversation_id = v_conv and direction = 'in'),
         last_outbound_at = (select max(created_at) from messages where conversation_id = v_conv and direction = 'out'),
         unread_count = case when p_stage in ('nuevo_contacto', 'cotizando', 'pago_en_revision') then 1 else 0 end
  where id = v_conv;
end $$;

select pg_temp.demo_deal('593990000101', 'Ana Morales',      '120000000000001', 'Rosas + chocolates', 'Caja de rosas y chocolates', 1, 'ganado', 26, 'Hola, vi su anuncio de las rosas con chocolates');
select pg_temp.demo_deal('593990000102', 'Carlos Vega',      '120000000000001', 'Rosas + chocolates', 'Arreglo premium con globo', 1, 'ganado', 21, 'Buenas, quiero info del anuncio');
select pg_temp.demo_deal('593990000103', 'Lucía Paredes',    '120000000000002', 'Desayuno sorpresa a domicilio', 'Desayuno sorpresa', 2, 'ganado', 18, 'Hola! El desayuno sorpresa cuánto cuesta?');
select pg_temp.demo_deal('593990000104', 'Andrés Salazar',   '120000000000002', 'Desayuno sorpresa a domicilio', 'Desayuno sorpresa', 1, 'ganado', 12, 'Hola, quiero un desayuno para mañana');
select pg_temp.demo_deal('593990000105', 'Valeria Ortiz',    null, null, 'Caja de 12 trufas artesanales', 3, 'ganado', 9, 'Hola, me recomendó una amiga');
select pg_temp.demo_deal('593990000106', 'Diego Herrera',    '120000000000003', 'Caja de trufas artesanales', 'Caja de 12 trufas artesanales', 1, 'perdido', 15, 'Info de las trufas porfa');
select pg_temp.demo_deal('593990000107', 'Sofía Castillo',   '120000000000001', 'Rosas + chocolates', 'Caja de rosas y chocolates', 0, 'perdido', 8, 'Precio de las rosas?');
select pg_temp.demo_deal('593990000108', 'Martín Ríos',      '120000000000001', 'Rosas + chocolates', 'Arreglo premium con globo', 1, 'confirmado', 2, 'Hola, para un aniversario');
select pg_temp.demo_deal('593990000109', 'Camila Torres',    '120000000000002', 'Desayuno sorpresa a domicilio', 'Desayuno sorpresa', 1, 'pago_en_revision', 1, 'Quiero el desayuno sorpresa');
select pg_temp.demo_deal('593990000110', 'José Andrade',     null, null, 'Caja de rosas y chocolates', 1, 'pago_en_revision', 0, 'Buenas tardes, hacen entregas hoy?');
select pg_temp.demo_deal('593990000111', 'Paula Jaramillo',  '120000000000001', 'Rosas + chocolates', 'Caja de rosas y chocolates', 1, 'esperando_pago', 4, 'Hola, vi la publicidad');
select pg_temp.demo_deal('593990000112', 'Fernando Lema',    '120000000000003', 'Caja de trufas artesanales', 'Caja de 12 trufas artesanales', 5, 'esperando_pago', 1, 'Necesito 5 cajas para la oficina');
select pg_temp.demo_deal('593990000113', 'Gabriela Núñez',   '120000000000002', 'Desayuno sorpresa a domicilio', 'Desayuno sorpresa', 1, 'cotizando', 9, 'Hola, cuánto cuesta?');
select pg_temp.demo_deal('593990000114', 'Ricardo Mena',     null, null, 'Arreglo premium con globo', 1, 'cotizando', 0, 'Tienen arreglos con globo?');
select pg_temp.demo_deal('593990000115', 'Daniela Flores',   '120000000000001', 'Rosas + chocolates', 'Caja de rosas y chocolates', 1, 'nuevo_contacto', 0, 'Hola 👋');
select pg_temp.demo_deal('593990000116', 'Tomás Guerrero',   null, null, 'Desayuno sorpresa', 1, 'nuevo_contacto', 11, 'Información por favor');

-- Un cliente que pidió no recibir marketing
update customers set marketing_opt_out = true where wa_id = '593990000113';

-- Automatizaciones: corridas pasadas ya enviadas (con su mensaje de plantilla) y una omitida
with r as (
  select ar.id, ar.conversation_id, ar.scheduled_at, c.funnel_stage, t.name tpl
  from automation_runs ar join conversations c on c.id = ar.conversation_id
  join automations a on a.id = ar.automation_id join whatsapp_templates t on t.id = a.template_id
  where ar.scheduled_at < now() - interval '1 day'
), m as (
  insert into messages (conversation_id, direction, sender_type, msg_type, body, template_name, status, created_at)
  select conversation_id, 'out', 'sistema', 'template', 'Plantilla ' || tpl, tpl, 'read', scheduled_at
  from r where funnel_stage not in ('ganado', 'perdido') or tpl <> 'seguimiento_cotizacion'
  returning id, conversation_id, template_name
)
update automation_runs ar set
  status = case when m.id is null then 'omitido' else 'enviado' end,
  skip_reason = case when m.id is null then 'La conversación ya no está en la etapa' end,
  message_id = m.id, processed_at = ar.scheduled_at
from r left join m on m.conversation_id = r.conversation_id
where ar.id = r.id;

-- Eventos de conversión: los antiguos ya enviados, uno descartado, el resto pendiente de datos
update meta_events set status = 'enviado', value = coalesce(suggested_value, 0), currency = 'USD',
       custom_data = '{"content_name":"Pedido Dulcina"}', sent_at = created_at + interval '2 hours', sent_by = 'demo',
       response = '{"events_received":1,"demo":true}'
where created_at < now() - interval '15 days';
update meta_events set status = 'descartado'
where id = (select id from meta_events where status = 'pendiente_datos' and event_name = 'InitiateCheckout' order by created_at limit 1);

-- Escalamientos
insert into escalations (conversation_id, order_id, reason, priority, status, customer_text, summary, detected_by, confidence)
select c.id, o.id, 'PERSONALIZACION'::escalation_reason, 'MEDIA'::escalation_priority, 'abierta'::escalation_status, 'Quiero que la tarjeta diga un poema largo', 'Pide personalizar la tarjeta con texto extenso', 'llm', 0.82
from conversations c left join orders o on o.conversation_id = c.id where c.wa_id = '593990000108'
union all
select c.id, null, 'PRECIO_ANUNCIO', 'ALTA', 'abierta', 'En el anuncio decía otro precio', 'Reclama diferencia entre precio del anuncio y cotización', 'regla', null
from conversations c where c.wa_id = '593990000113';
update conversations set mode = 'humano', paused_at = now(), paused_by = 'escalamiento', pause_reason = 'PRECIO_ANUNCIO'
where wa_id = '593990000113';

-- Resumen
select (select count(*) from conversations) conversaciones, (select count(*) from orders) pedidos,
       (select count(*) from lead_attributions) atribuciones, (select count(*) from automation_runs) corridas,
       (select count(*) from meta_events) eventos,
       (select string_agg(funnel_stage || ':' || n, ' ') from (select funnel_stage, count(*) n from conversations group by 1 order by 1) s) por_etapa;
