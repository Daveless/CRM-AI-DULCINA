-- Espejo local de las plantillas de mensajes de WhatsApp (la fuente de
-- verdad es Meta). Se llena con la Edge Function `templates` (acción sync) y
-- se actualiza en vivo con el webhook `message_template_status_update`.
create table whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  meta_id text unique,
  name text not null,
  language text not null default 'es',
  category text not null check (category in ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status text not null default 'PENDING',
  components jsonb not null default '[]',
  quality_score text,
  rejected_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name, language)
);

create trigger whatsapp_templates_set_updated_at
  before update on whatsapp_templates
  for each row execute function set_updated_at();

alter publication supabase_realtime add table whatsapp_templates;
