-- Panel de anuncios: metadatos y gasto diario (Edge Function ads-sync, con
-- ads_read) + rendimiento por anuncio cruzado con pedidos atribuidos.
create table ads (
  ad_id text primary key,
  name text,
  adset_name text,
  campaign_id text,
  campaign_name text,
  thumbnail_url text,
  status text,
  synced_at timestamptz not null default now()
);

create table ad_insights_daily (
  ad_id text not null,
  date date not null,
  spend numeric(12,2) not null default 0,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  currency text,
  synced_at timestamptz not null default now(),
  primary key (ad_id, date)
);

-- Instantáneas de límites de uso (Marketing API y número de WhatsApp).
create table api_usage_snapshots (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('marketing_api', 'whatsapp_number')),
  data jsonb not null,
  captured_at timestamptz not null default now()
);

create index api_usage_snapshots_idx on api_usage_snapshots (source, captured_at desc);

-- Rendimiento por anuncio en un rango de fechas (zona Ecuador).
--   leads     = conversaciones que llegaron (o volvieron) desde el anuncio en el rango
--   pedidos   = pedidos atribuidos al anuncio creados en el rango
--   ganados / monto_ganado = de esos, los entregados (total del pedido)
--   cobrado   = monto verificado de pagos de esos pedidos (no rechazados/cancelados)
--   gasto     = gasto de Meta en el rango
-- La fila con ad_id = 'organico' agrupa lo que no vino de un anuncio.
create or replace function ad_performance(p_from date, p_to date)
returns table (
  ad_id text,
  ad_name text,
  campaign_name text,
  headline text,
  thumbnail_url text,
  leads bigint,
  orders_count bigint,
  won_count bigint,
  revenue numeric,
  collected numeric,
  spend numeric,
  roas numeric,
  cost_per_lead numeric,
  conversion_rate numeric
)
language sql
stable
as $$
  with bounds as (
    select (p_from::timestamp at time zone 'America/Guayaquil') as t0,
           ((p_to + 1)::timestamp at time zone 'America/Guayaquil') as t1
  ),
  lead_rows as (
    select coalesce(la.source_id, 'organico') as ad_id, count(distinct la.conversation_id) as leads,
           max(la.headline) as headline
    from lead_attributions la, bounds b
    where la.created_at >= b.t0 and la.created_at < b.t1
    group by 1
    union all
    select 'organico', count(*), null
    from conversations c, bounds b
    where c.created_at >= b.t0 and c.created_at < b.t1
      and not exists (select 1 from lead_attributions la where la.conversation_id = c.id)
  ),
  leads_agg as (
    select ad_id, sum(leads) as leads, max(headline) as headline from lead_rows group by ad_id
  ),
  order_rows as (
    select coalesce(la.source_id, 'organico') as ad_id,
           count(*) as orders_count,
           count(*) filter (where o.status = 'entregado') as won_count,
           coalesce(sum(o.total) filter (where o.status = 'entregado'), 0) as revenue,
           coalesce(sum(o.amount_verified) filter (where o.status not in ('rechazado', 'cancelado')), 0) as collected
    from orders o
    left join lead_attributions la on la.id = o.attribution_id
    cross join bounds b
    where o.created_at >= b.t0 and o.created_at < b.t1
    group by 1
  ),
  spend_rows as (
    select i.ad_id, sum(i.spend) as spend
    from ad_insights_daily i
    where i.date between p_from and p_to
    group by 1
  ),
  keys as (
    select ad_id from leads_agg
    union select ad_id from order_rows
    union select ad_id from spend_rows
  )
  select
    k.ad_id,
    case when k.ad_id = 'organico' then 'Orgánico' else coalesce(a.name, l.headline, 'Anuncio ' || k.ad_id) end,
    a.campaign_name,
    l.headline,
    a.thumbnail_url,
    coalesce(l.leads, 0)::bigint,
    coalesce(o.orders_count, 0)::bigint,
    coalesce(o.won_count, 0)::bigint,
    coalesce(o.revenue, 0),
    coalesce(o.collected, 0),
    coalesce(s.spend, 0),
    case when coalesce(s.spend, 0) > 0 then round(coalesce(o.revenue, 0) / s.spend, 2) end,
    case when coalesce(s.spend, 0) > 0 and coalesce(l.leads, 0) > 0 then round(s.spend / l.leads, 2) end,
    case when coalesce(l.leads, 0) > 0 then round(coalesce(o.won_count, 0)::numeric / l.leads * 100, 1) end
  from keys k
  left join leads_agg l on l.ad_id = k.ad_id
  left join order_rows o on o.ad_id = k.ad_id
  left join spend_rows s on s.ad_id = k.ad_id
  left join ads a on a.ad_id = k.ad_id
  order by coalesce(o.revenue, 0) desc, coalesce(l.leads, 0) desc;
$$;
