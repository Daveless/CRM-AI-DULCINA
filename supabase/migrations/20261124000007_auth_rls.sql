-- Autenticación de operadores: el panel deja de funcionar con la llave
-- pública (anon) y exige una sesión de Supabase Auth.
--
-- Modelo: todo usuario autenticado es un operador del CRM con acceso
-- completo (no hay registro público: enable_signup = false en config.toml;
-- los operadores los crea un administrador). Las Edge Functions usan la
-- service role y no se ven afectadas por RLS.
--
-- IMPORTANTE para migraciones futuras: toda tabla nueva en public debe
-- habilitar RLS y crear su política `operadores_todo`, o el panel no podrá
-- leerla.

-- 1) RLS + política de operadores en todas las tablas existentes.
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('drop policy if exists operadores_todo on public.%I', t.tablename);
    execute format(
      'create policy operadores_todo on public.%I for all to authenticated using (true) with check (true)',
      t.tablename
    );
  end loop;
end;
$$;

-- 2) La vista de estadísticas corre con los permisos de quien consulta
--    (si no, al ser del dueño, saltaría RLS).
alter view public.contact_stats set (security_invoker = true);

-- 3) Sin privilegios para anon en tablas, vistas, secuencias y funciones
--    (defensa en profundidad además de RLS: anon tampoco puede llamar RPCs
--    como ad_performance o enqueue_bulk_automation).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;

alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon, public;

-- authenticated y service_role conservan sus permisos (grants explícitos de
-- Supabase); se reafirman por si un entorno no los tuviera.
grant usage on schema public to authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
grant all on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
