-- Traspaso a una persona y ciclo de vida de las escalaciones.
--
-- Antes, escalar() hacía un upsert con ignoreDuplicates sobre el índice único
-- (conversation_id, reason): una vez creada la escalación de un motivo, la
-- segunda vez no se registraba y la red de palabras clave no volvía a pausar
-- el chat (el mensaje seguía a Gemini). Además ningún flujo marcaba una
-- escalación como 'resuelta'.
--
-- Ahora:
--   * open_escalation() crea la escalación o la reabre (si estaba resuelta),
--     sube la prioridad si llega una mayor y pasa el chat a modo humano, todo
--     en una transacción. La usan las Edge Functions (service role).
--   * resume_bot() marca resueltas las escalaciones del chat y devuelve el
--     chat al bot. La usa el botón "Reanudar bot" del panel.
--   * is_operator_hours() dice si ahora (o en p_ts) hay operadores según
--     business_hours, en hora de Guayaquil.

create or replace function open_escalation(
  p_conversation_id uuid,
  p_reason escalation_reason,
  p_priority escalation_priority,
  p_summary text default null,
  p_customer_text text default null,
  p_confidence numeric default null,
  p_order_id uuid default null,
  p_detected_by text default 'llm'
)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_prev_status escalation_status;
begin
  select status into v_prev_status
  from escalations
  where conversation_id = p_conversation_id and reason = p_reason;

  insert into escalations (
    conversation_id, order_id, reason, priority, status,
    customer_text, summary, detected_by, confidence
  ) values (
    p_conversation_id, p_order_id, p_reason, p_priority, 'abierta',
    p_customer_text, p_summary, p_detected_by, p_confidence
  )
  on conflict (conversation_id, reason) do update
  set status = 'abierta',
      -- El enum escalation_priority está declarado de mayor a menor
      -- (CRITICA, ALTA, MEDIA, NORMAL): least() se queda con la más alta.
      -- Si la escalación anterior ya estaba resuelta, empieza de cero.
      priority = case
        when escalations.status = 'resuelta' then excluded.priority
        else least(escalations.priority, excluded.priority)
      end,
      customer_text = excluded.customer_text,
      summary = excluded.summary,
      detected_by = excluded.detected_by,
      confidence = excluded.confidence,
      order_id = coalesce(excluded.order_id, escalations.order_id),
      created_at = case
        when escalations.status = 'resuelta' then now()
        else escalations.created_at
      end;

  update conversations
  set mode = 'humano',
      paused_at = now(),
      pause_reason = p_reason::text
  where id = p_conversation_id;

  -- true si es una escalación nueva o reabierta (no estaba abierta antes).
  return v_prev_status is null or v_prev_status = 'resuelta';
end;
$$;

create or replace function resume_bot(p_conversation_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  update escalations
  set status = 'resuelta'
  where conversation_id = p_conversation_id
    and status <> 'resuelta';

  update conversations
  set mode = 'bot',
      paused_at = null,
      pause_reason = null
  where id = p_conversation_id;
end;
$$;

create or replace function is_operator_hours(p_ts timestamptz default now())
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from business_hours bh
    cross join lateral (select p_ts at time zone 'America/Guayaquil' as local_ts) l
    where bh.kind = 'operadores'
      and bh.is_active
      and bh.weekday = extract(dow from l.local_ts)::int
      and l.local_ts::time >= bh.opens_at
      and l.local_ts::time < bh.closes_at
  );
$$;

-- Permisos explícitos (la migración de RLS quitó los privilegios por defecto
-- de anon y public sobre funciones nuevas).
revoke execute on function open_escalation(uuid, escalation_reason, escalation_priority, text, text, numeric, uuid, text)
  from public, anon, authenticated;
grant execute on function open_escalation(uuid, escalation_reason, escalation_priority, text, text, numeric, uuid, text)
  to service_role;

revoke execute on function resume_bot(uuid) from public, anon;
grant execute on function resume_bot(uuid) to authenticated, service_role;

revoke execute on function is_operator_hours(timestamptz) from public, anon;
grant execute on function is_operator_hours(timestamptz) to authenticated, service_role;
