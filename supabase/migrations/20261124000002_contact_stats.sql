-- Métricas por contacto para la pantalla de detalle (se abre al hacer clic
-- en el número del chat). "Ingreso" = total de pedidos entregados; "cobrado"
-- = lo verificado en pagos de pedidos no rechazados/cancelados.
create or replace view contact_stats as
select
  c.id as customer_id,
  c.wa_id,
  c.full_name,
  c.email,
  c.created_at as first_contact_at,
  coalesce(o.orders_count, 0) as orders_count,
  coalesce(o.won_count, 0) as won_count,
  coalesce(o.lost_count, 0) as lost_count,
  coalesce(o.revenue, 0)::numeric(12,2) as revenue,
  coalesce(o.collected, 0)::numeric(12,2) as collected,
  case when coalesce(o.won_count, 0) > 0 then (o.revenue / o.won_count)::numeric(12,2) else 0 end as avg_ticket,
  o.last_order_at,
  coalesce(m.inbound_count, 0) as inbound_count,
  coalesce(m.outbound_count, 0) as outbound_count,
  coalesce(m.template_count, 0) as template_count,
  m.last_message_at,
  fa.headline as first_ad_headline,
  fa.source_id as first_ad_id
from customers c
left join lateral (
  select
    count(*) as orders_count,
    count(*) filter (where status = 'entregado') as won_count,
    count(*) filter (where status in ('rechazado', 'cancelado')) as lost_count,
    sum(total) filter (where status = 'entregado') as revenue,
    sum(amount_verified) filter (where status not in ('rechazado', 'cancelado')) as collected,
    max(created_at) as last_order_at
  from orders where customer_id = c.id
) o on true
left join lateral (
  select
    count(*) filter (where msg.direction = 'in') as inbound_count,
    count(*) filter (where msg.direction = 'out') as outbound_count,
    count(*) filter (where msg.template_name is not null) as template_count,
    max(msg.created_at) as last_message_at
  from messages msg
  join conversations conv on conv.id = msg.conversation_id
  where conv.customer_id = c.id
) m on true
left join lateral (
  select la.headline, la.source_id
  from lead_attributions la
  where la.customer_id = c.id
  order by la.created_at asc
  limit 1
) fa on true;
