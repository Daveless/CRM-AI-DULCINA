-- Motivo de escalación para cuando el cliente pide hablar con una persona.
-- Va en su propia migración: Postgres no permite usar un valor de enum nuevo
-- en la misma transacción en la que se crea.
alter type escalation_reason add value if not exists 'SOLICITA_HUMANO';
