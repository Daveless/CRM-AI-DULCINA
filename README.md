# Dulcina Bot — prototipo (Fases A-D + ciclo de vida del pedido)

Implementación del manual operativo "Dulcina Bot v2.1": bienvenida,
catálogo/sugerencias, hora + sector (regla de 3 horas), abono del 50% y
registro del pedido; matriz de escalamiento (plantillas fijas, red de
seguridad por palabras clave, TERCERO, RETRASO vs. consulta de estado); y el
ciclo de vida completo del pedido operado desde el panel (confirmar,
rechazar, marcar en ruta/entregado, verificar pagos). **No incluye** la
recolección conversacional de la Fase F (receptor/dirección/tarjeta vía
WhatsApp — en este prototipo esos datos se completan manualmente desde el
panel si hace falta), plantillas de WhatsApp aprobadas por Meta, ni
autenticación en el panel (a propósito, mientras se sigue desarrollando).

## Stack

- **Supabase** (Postgres + Storage + Edge Functions). Esquema en
  `supabase/migrations/`, datos de ejemplo en `supabase/seed.sql`.
- **Edge Function `whatsapp-webhook`** (Deno/TS, `supabase/functions/`):
  recibe los webhooks de la Cloud API de Meta, persiste mensajes, llama al
  orquestador LLM y responde por WhatsApp.
- **Orquestador** (`supabase/functions/_shared/orchestrator.ts`): llama a la
  API de Gemini (function calling) vía `GEMINI_API_KEY`; el modelo redacta,
  el código decide (fechas, zonas, montos, IDs). Portado desde un diseño
  original para Anthropic — ver notas de Gemini más abajo antes de tocar
  este archivo.
- **WhatsAppGateway** (`supabase/functions/_shared/whatsapp-gateway.ts`):
  única implementación contra la Graph API de Meta (envío, descarga de
  medios, verificación de firma y del handshake del webhook).
- **Embudo de ventas / Kanban** (`supabase/migrations/20261121000010_funnel_kanban.sql`):
  cada conversación lleva una `funnel_stage` (`nuevo_contacto` →
  `cotizando` → `esperando_pago` → `pago_en_revision` → `confirmado` →
  `en_preparacion_entrega` → `ganado`/`perdido`). Un trigger en Postgres
  bloquea mover una tarjeta a una etapa anterior y bloquea cualquier
  movimiento una vez que llega a un estado final; cada transición válida se
  registra en `funnel_events`, que junto con `conversations`, `orders` y
  `escalations` está publicado en Supabase Realtime para que un futuro
  tablero Kanban reciba los cambios en vivo sin tener que hacer polling.
  Las etapas `confirmado` y `en_preparacion_entrega` existen en el esquema
  pero todavía no las dispara ningún código (dependen de las Fases E-G,
  no implementadas). El único "retroceso" permitido es
  `reset_funnel_for_new_deal()`, para reabrir el embudo con un cliente que
  vuelve a comprar después de cerrar un pedido anterior — es una función
  explícita, no algo que el bot o un UPDATE cualquiera puedan disparar solos.
- **Panel de operador** (`panel/`, Vite + React + TS), 4 pestañas:
  - **Embudo**: Kanban por `funnel_stage` con drag-and-drop (la base de
    datos rechaza los retrocesos y el panel muestra el error).
  - **Chats**: lista + hilo + composer, switch "Tomar control" / "Reanudar
    bot". El envío real pasa por la Edge Function `operator-send`, nunca
    por el navegador directamente.
  - **Pedidos**: Kanban por `orders.status` (agrupación de solo lectura;
    los cambios de estado pasan por botones de acción, no por arrastrar,
    porque confirmar exige pago verificado). Incluye "Crear pedido" manual
    y, por pedido, verificar/registrar pagos, confirmar, rechazar, marcar
    arreglo elaborado, en ruta y entregado. Todo pasa por la Edge Function
    `order-actions` (`supabase/functions/order-actions/`), que además
    envía la notificación real por WhatsApp con plantillas fijas.
  - **Configuración**: datos operativos editables (cuenta bancaria del
    abono/saldo, reglas de negocio clave) y el manual de atención como
    referencia de solo lectura (`panel/src/data/manual.md`).
- **Matriz de escalamiento** (`supabase/functions/_shared/tools.ts` +
  `orchestrator.ts`): mensajes de escalamiento siempre por **plantilla
  fija** (nunca texto libre del modelo), red de seguridad por palabras
  clave que solo puede subir la prioridad nunca bajarla, `TERCERO`
  detectado en código antes de invocar al LLM, y `consultar_estado_pedido`
  que decide en código si es `RETRASO` o una simple consulta de estado.
- **Ciclo de vida del pedido** (`supabase/migrations/20261123000004_order_lifecycle.sql`
  + `order-actions`): mismo truco que el embudo — el orden de declaración
  del enum `order_status` bloquea retrocesos, y un trigger exige
  `payment_status` en `abonado_50`/`pagado_100` antes de permitir
  `confirmado`. Otro trigger recalcula `payment_status` automáticamente
  cuando se verifica un pago, y cierra el pedido (`closed_at`) al llegar a
  `pagado_100` con el pedido ya entregado.

## Requisitos

- Docker Desktop (para `supabase start` local).
- Cuenta de Meta for Developers con una app, un WABA y un **número de
  prueba** (sección 8.7 del manual). De ahí salen `WHATSAPP_ACCESS_TOKEN`,
  `WHATSAPP_PHONE_NUMBER_ID`, `META_APP_SECRET` y el `WHATSAPP_VERIFY_TOKEN`
  (este último lo define usted mismo al configurar el webhook en Meta).
- Una API key de Gemini (`GEMINI_API_KEY`, console de Google AI Studio).
  Modelo configurable por `GEMINI_MODEL` (default `gemini-3.6-flash`).
- Claves de la API REST de WooCommerce del sitio real
  (`WOOCOMMERCE_SITE_URL`, `WOOCOMERCE_CONSUMIDOR`, `WOOCOMERCE_SECRET`) —
  WooCommerce → Ajustes → Avanzado → REST API → Add key, con permisos de
  **lectura**.

## Desarrollo local

```bash
npx supabase start          # levanta Postgres/Storage/Studio locales
npx supabase db reset       # aplica migraciones + seed desde cero

cp .env.example .env.functions.local   # completar con credenciales reales
npx supabase functions serve --env-file .env.functions.local --no-verify-jwt
# (sirve whatsapp-webhook y operator-send juntas)

cd panel && npm install && npm run dev   # panel de operador, http://localhost:5173
```

Para exponer el webhook local a Meta (solo durante pruebas) use un túnel
(`cloudflared tunnel --url http://localhost:54321` o `ngrok http 54321`) y
registre `https://<túnel>/functions/v1/whatsapp-webhook` como callback URL en
la app de Meta, con el mismo `WHATSAPP_VERIFY_TOKEN`.

## Validado hasta ahora

- Migraciones y seed corren limpio (`supabase db reset`).
- `min_delivery_at()`: los 4 casos de la tabla de la sección 1.4 (hoy 10:00,
  hoy 16:30, hoy 05:00, hoy 08:30) devuelven la hora correcta.
- `is_within_zone()`: reconoce Cumbayá, Los Chillos/Rumiñahui; rechaza
  Cayambe.
- `register_order()`: crea el pedido + ítems + pago de abono y pasa la
  conversación a `pedido_registrado`, con `order_code` único vía
  `next_order_code()`.
- Webhook: handshake GET, verificación de firma HMAC, persistencia de
  cliente/conversación/mensaje, y el camino de **fallo seguro** (si el LLM
  falla, pausa el chat, registra la escalación `DUDA_NO_RESUELTA` y no
  revienta aunque el envío de WhatsApp también falle).
- **Credenciales reales de Meta probadas**: `WhatsAppGateway.sendTemplate`
  envió un `hello_world` real al número de prueba y devolvió un `wamid`
  válido. El token temporal (`USER`, scopes
  `whatsapp_business_messaging`/`whatsapp_business_management`) dura ~24h —
  verificado con `debug_token`; conviene cambiar a un token de Usuario del
  Sistema para no regenerarlo cada día.
- `operator-send`: envío de texto libre desde el panel confirmado con un
  `wamid` real, mensaje persistido con `sender_type=operador`, y la
  conversación pasó a `mode=humano` automáticamente (sección 4.4).
- **Flujo 1 completo probado de punta a punta con credenciales reales**:
  mensaje real de WhatsApp → firma HMAC verificada (`META_APP_SECRET` real)
  → Gemini llamó a `buscar_productos`, reconoció el producto y el precio
  correctos, avanzó el embudo a `cotizando`, y preguntó fecha/hora/sector →
  la respuesta llegó por WhatsApp real al número de prueba. Latencia
  observada: 13s-2min según la corrida (modelo "thinking", ver nota abajo).
- **`catalog-sync` probado contra el sitio real** (`dulcinachocolates.com`,
  activo en producción — no el backup local sin restaurar): 16 productos
  reales sincronizados, `occasions` poblado desde las categorías reales de
  WooCommerce (no existe la convención `ocasion-X` que asumía el manual;
  se usan las categorías tal cual, slugificadas). Los 4 productos del seed
  manual quedaron desactivados (`is_active=false`) para no mezclarse con
  el catálogo real.
- **Notas de la integración con Gemini** (para quien toque `orchestrator.ts`):
  - Las respuestas de función (`functionResponse`) van con `role: "user"`,
    **no** `"function"` — esta versión de la API (`v1beta`,
    `generateContent`) rechaza `"function"` con 400.
  - Los `functionCall` que devuelve el modelo traen un campo
    `thoughtSignature` que hay que reenviar tal cual en el siguiente turno
    (reusar el `parts` crudo de la respuesta, nunca reconstruirlo a mano) —
    si falta, la API devuelve 400 "missing thought_signature".
  - `gemini-3.6-flash` es un modelo "thinking": genera tokens de
    razonamiento ocultos antes de responder, lo que puede hacer que una
    sola llamada tarde bastante más que un modelo no-thinking. Si la
    latencia es un problema, evaluar `gemini-3.1-flash-lite`.
  - Varios nombres de modelo "antiguos" (`gemini-2.5-flash`,
    `gemini-2.0-flash`, `gemini-1.5-flash`) devuelven 404 para esta cuenta;
    usar `GET /v1beta/models?key=...` para ver qué está realmente
    disponible antes de fijar `GEMINI_MODEL`.
- `funnel_stage`: probado directamente en SQL — avance normal con registro en
  `funnel_events`, bloqueo de un `UPDATE` que intenta retroceder, bloqueo
  total tras llegar a `ganado`/`perdido`, y el escape `reset_funnel_for_new_deal`
  funcionando (queda marcado `reset=true` en la bitácora). La publicación
  `supabase_realtime` incluye `conversations`, `funnel_events`, `orders` y
  `escalations`.
- `messages` faltaba en la publicación `supabase_realtime` (se agregó en
  `20261122000001_realtime_messages.sql`) — sin esto el chat del panel no
  recibía mensajes nuevos en vivo.

## Limitaciones conocidas de este prototipo

- El panel (`panel/`) usa la `anon key` directo desde el navegador **sin
  autenticación ni RLS** — cualquiera con la URL puede leer/escribir todo.
  Aceptable solo para pruebas locales; antes de un piloto real hace falta
  Supabase Auth + políticas RLS por rol (operador/admin), como describe la
  sección 7.8 del manual.
- `escalations` usa un índice único **no parcial** en
  `(conversation_id, reason)`. Las escalaciones se abren con la función SQL
  `open_escalation()` (migración `20261210000002`), que crea la fila o la
  reabre si ya estaba resuelta (y solo sube la prioridad, nunca la baja).
  "Reanudar bot" llama a `resume_bot()`, que las marca `resuelta`.
- Sin debounce (3-5s) ni cola de trabajo separada (sección 7.2): cada
  webhook se procesa en línea dentro de la misma función. Aceptable para el
  volumen de prueba, no para producción.
- Sin `ad_prices`, `llm_runs`, plantillas aprobadas, ni Storage bucket de
  fotos de entrega — quedan para cuando se aborden las Fases E-G.
- `catalog-sync` se invoca manualmente (curl/Studio); no está wireado a
  pg_cron (sección 7.6 pide 05:00 Ecuador / 10:00 UTC diario). En local no
  se wireó porque el contenedor de Postgres no tiene una ruta de red limpia
  hacia el edge-runtime local; en un proyecto desplegado sí se puede
  programar con `cron.schedule` + `pg_net` llamando a la URL pública de la
  función.
- Las `occasions` de los productos vienen de las **categorías reales** de
  WooCommerce (slugificadas), no de una convención de tags `ocasion-X` —
  esa convención del manual no existe en el sitio real.
- La Fase F (receptor, dirección, tarjeta, facturación) no se recolecta
  por conversación con el bot — el orquestador sigue restringido a
  Fases A-D. Un pedido manual creado desde el panel, o uno que el bot
  registró, se completa y avanza con los botones de "Pedidos"; los datos
  de receptor/dirección quedarían pendientes de agregar a mano si se
  necesitan (no hay formulario para editarlos todavía).
- Probado en vivo (Edge Functions reales, no solo SQL): el trigger de
  confirmación bloqueado sin pago, `verify_payment` → `abonado_50` →
  `confirm` (avanza embudo a `confirmado`, notifica por WhatsApp real) →
  `mark_entregado` (avanza a `ganado`) → `register_payment` del saldo →
  cierre automático en `pagado_100`. También `create_manual` (pedido
  tomado por teléfono) con cómputo correcto de totales y validación de
  zona.

## Pasos para levantar la infraestructura real (producción)

Hoy todo corre en Docker local + un túnel de `cloudflared` que muere si
cierras la terminal. Para que esto sobreviva sin tu laptop prendida:

1. **Crear el proyecto real en Supabase**
   - supabase.com/dashboard → "New Project". Elige una región (idealmente
     cercana a Ecuador, ej. `us-east-1`).
   - Guarda la contraseña de la base de datos que te pida generar.

2. **Vincular este repo al proyecto**
   ```bash
   npx supabase login
   npx supabase link --project-ref <tu-project-ref>
   ```

3. **Subir el esquema**
   ```bash
   npx supabase db push
   ```
   Esto aplica todas las migraciones de `supabase/migrations/` al proyecto
   real, en orden. Revisa que termine sin errores antes de seguir.

4. **Configurar los secretos de las Edge Functions** (nunca van en el
   repo, van directo al proyecto)
   ```bash
   npx supabase secrets set \
     WHATSAPP_VERIFY_TOKEN=... \
     WHATSAPP_ACCESS_TOKEN=... \
     WHATSAPP_PHONE_NUMBER_ID=... \
     META_APP_SECRET=... \
     GEMINI_API_KEY=... \
     GEMINI_MODEL=gemini-3.6-flash \
     WOOCOMMERCE_SITE_URL=https://dulcinachocolates.com \
     WOOCOMERCE_CONSUMIDOR=... \
     WOOCOMERCE_SECRET=...
   ```

5. **Token de Meta permanente** (no el de 24h que hemos regenerado varias
   veces en esta sesión): Business Settings → Usuarios → Usuarios del
   sistema → crear uno → Generar token con `whatsapp_business_messaging` +
   `whatsapp_business_management`, asignado a la app. Úsalo en el secreto
   `WHATSAPP_ACCESS_TOKEN` del paso 4.

6. **Desplegar las Edge Functions**
   ```bash
   npx supabase functions deploy whatsapp-webhook --no-verify-jwt
   npx supabase functions deploy operator-send --no-verify-jwt
   npx supabase functions deploy order-actions --no-verify-jwt
   npx supabase functions deploy catalog-sync --no-verify-jwt
   ```
   `--no-verify-jwt` porque Meta no manda un JWT de Supabase, y el panel
   todavía no tiene autenticación (revisar esto cuando se agregue).

7. **Apuntar el webhook de Meta a la URL real**
   - Nueva URL: `https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook`
   - App Dashboard → WhatsApp → Configuración → Webhooks → Edit → pegar la
     URL + el mismo `WHATSAPP_VERIFY_TOKEN`.
   - Re-suscribir el campo `messages` (el mismo problema que ya depuramos
     hoy: la URL puede quedar verificada pero sin ningún campo suscrito).
     Lo más confiable es repetir la llamada que ya usamos:
     ```bash
     curl -X POST "https://graph.facebook.com/v25.0/<APP_ID>/subscriptions" \
       --data-urlencode "object=whatsapp_business_account" \
       --data-urlencode "callback_url=https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook" \
       --data-urlencode "verify_token=<WHATSAPP_VERIFY_TOKEN>" \
       --data-urlencode "fields=messages" \
       --data-urlencode "access_token=<APP_ID>|<META_APP_SECRET>"
     ```

8. **Programar `catalog-sync` con pg_cron** (en local no se pudo por la
   red de Docker; en el proyecto real sí hay ruta limpia):
   ```sql
   select cron.schedule(
     'catalog-sync-daily',
     '10 0 * * *', -- 05:00 Ecuador = 10:00 UTC
     $$
       select net.http_post(
         url := 'https://<project-ref>.supabase.co/functions/v1/catalog-sync',
         headers := jsonb_build_object('Authorization', 'Bearer ' || current_setting('app.service_role_key'))
       );
     $$
   );
   ```
   (Requiere las extensiones `pg_cron` y `pg_net`, activables desde
   Database → Extensions en el dashboard.)

9. **Desplegar el panel** — automático: cada push a `master` que toque
   `panel/` corre `.github/workflows/deploy-crm.yml`, que compila con los
   secretos del repo `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` y publica
   en la rama `deploy-crm` (Hostinger la sirve en https://crm.dulcinachocolates.com).
   Ver "Activar autenticación en producción" para el orden correcto.

10. **Crear los operadores** (no hay registro público): Studio →
    Authentication → Add user (marcar "Auto confirm"), o
    `SUPABASE_URL=https://<project-ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-operator.mjs correo clave`.
    En Authentication → URL Configuration, poner la URL pública del panel
    como Site URL (los enlaces de "olvidé mi contraseña" vuelven ahí) y
    desactivar "Allow new users to sign up".

11. **Pendiente antes de un piloto con clientes reales**: las plantillas de
    WhatsApp aprobadas por Meta para mensajes fuera de la ventana de 24h
    (saldo, foto de entrega).

## Autenticación

- **Panel:** exige iniciar sesión (Supabase Auth, correo + contraseña, con
  "¿Olvidaste tu contraseña?"). Sin registro público (`enable_signup = false`).
- **Base de datos** (`20261124000007_auth_rls.sql`): RLS en todas las tablas
  con la política `operadores_todo` (cualquier usuario autenticado es
  operador con acceso completo). La llave anon no puede leer, escribir ni
  ejecutar RPCs; `contact_stats` corre con `security_invoker`. **Toda tabla
  nueva debe habilitar RLS y crear su política**, o el panel no podrá verla.
- **Edge Functions** (`_shared/auth.ts`, `withOperatorAuth`): las funciones
  del panel exigen la sesión del operador; aceptan también la service role
  key para pg_cron/scripts. `whatsapp-webhook` sigue público (protegido por
  la firma HMAC de Meta).
- **CORS:** `withOperatorAuth` usa `_shared/cors.ts`: solo responden CORS a
  los orígenes de `PANEL_ORIGINS` (por defecto `https://crm.dulcinachocolates.com`
  y `http://localhost:5173`). Si el panel se sirve desde otro dominio, agregarlo ahí.
- **Local:** crear un operador con
  `$env:SUPABASE_URL="http://127.0.0.1:54321"; $env:SUPABASE_SERVICE_ROLE_KEY="<SERVICE_ROLE_KEY de npx supabase status -o env>"; node scripts/create-operator.mjs operador@dulcina.test 'una-clave-larga'`.

### Activar autenticación en producción

El panel publicado se compila desde `master`. **No hacer merge a `master`
antes de desplegar el backend**: el panel nuevo pediría login sin usuarios
creados y consultaría tablas que aún no existen. Orden:

1. En `.env` (nunca se commitea): `SUPABASE_ACCESS_TOKEN` (de la cuenta dueña
   del proyecto; Account → Access Tokens), `SUPABASE_PROJECT_REF` y
   `SUPABASE_DB_PASSWORD`.
2. Revisar qué se aplicará y luego aplicarlo:
   ```bash
   node scripts/deploy-supabase.mjs           # solo muestra el plan
   node scripts/deploy-supabase.mjs --apply   # migraciones, secretos, funciones y Auth
   ```
   Aplica las migraciones pendientes (sin seed), sube como secretos las
   variables de `.env` (excepto `SUPABASE_*` y `PANEL_DEMO_*`), despliega las 8
   funciones, desactiva el registro público, pone
   `https://crm.dulcinachocolates.com` como Site URL y verifica que la llave
   anon ya no tenga acceso.
3. Crear los operadores con `scripts/create-operator.mjs` (service role key
   del proyecto: Project Settings → API Keys).
4. pg_cron: guardar la service role key en Vault como `service_role_key` y
   reprogramar `catalog-sync` (si usaba la llave anon ahora recibe 401) junto
   con `automation-runner` y `ads-sync` (ver sección Marketing).
5. Merge de la rama a `master` → el workflow publica el panel con login.
6. Meta: suscribir el webhook también a `message_template_status_update` y
   `message_template_quality_update`.

## Traspaso a una persona

El bot no se presenta como bot por iniciativa propia; si el cliente pregunta,
responde que es un asistente virtual. Si el cliente pide hablar con una
persona, el chat pasa a atención manual:

- **Detección**: solo Gemini, con la herramienta `escalar` y el motivo
  `SOLICITA_HUMANO` (instrucciones en el prompt de `orchestrator.ts`). No se
  usan palabras clave para esto, para evitar falsos positivos.
- **Qué pasa**: `open_escalation()` abre o reabre la escalación
  `SOLICITA_HUMANO` y pausa el chat; el cliente recibe un texto fijo según el
  horario de operadores (`is_operator_hours()`, tabla `business_hours`). Los
  textos están en `handoff.ts` y deben coincidir con ese horario.
- **Panel**: los chats que esperan a una persona aparecen primero y en rojo,
  el contador de "Chats" se pone rojo, el título de la pestaña cambia y suena
  un aviso (el navegador solo deja sonar audio después del primer clic en la
  página). Al responder el operador, la escalación queda `reconocida`;
  "Reanudar bot" la marca `resuelta`.
- **Carrera con Gemini**: antes de enviar la respuesta del modelo, el webhook
  vuelve a leer `mode`; si el chat pasó a humano mientras Gemini respondía,
  no la envía.
- **Límites del piloto**: no hay aviso fuera del panel (una persona tiene el
  panel abierto en horario de atención) y las notas de voz no se detectan.

## Marketing: anuncios, plantillas, automatizaciones y eventos

Migraciones `20261124000001`–`20261124000006`. Pantallas nuevas en el
panel (sidebar → Marketing / Sistema).

| Módulo | Qué hace | Piezas |
|---|---|---|
| Tracking de anuncios | Guarda el `referral` de cada mensaje que llega desde un anuncio Click-to-WhatsApp; la conversación apunta al último toque del ciclo de venta y el pedido lo hereda al registrarse | `lead_attributions`, `conversations.current_attribution_id`, `orders.attribution_id`, webhook |
| Anuncios | Monto ganado, cobrado, gasto, ROAS y costo por lead por anuncio (+ fila Orgánico) | `ad_performance(from, to)`, `ads`, `ad_insights_daily`, función `ads-sync` |
| Detalle de contacto | Clic en el número del chat: ventas, interacciones, origen, pedidos, historial del embudo, plantillas y eventos | vista `contact_stats` |
| Plantillas | Crear/sincronizar/eliminar plantillas; estado en vivo por webhook | `whatsapp_templates`, función `templates` |
| Automatizaciones | "Al entrar a la etapa X, esperar N y enviar la plantilla Y" + envío masivo | `automations`, `automation_runs`, función `automation-runner` |
| Eventos de conversión | Reglas por etapa; el operador completa valor/moneda y se envía a Meta (CAPI para Business Messaging) | `stage_event_rules`, `meta_events`, función `meta-events` |
| Límites de uso | Nivel y calidad del número, conversaciones iniciadas (24 h), cuota de la Marketing API | `api_usage_snapshots`, `ads-sync` acción `usage` |

**Secretos nuevos** (además de los del paso 4):
```bash
npx supabase secrets set WABA_ID=...
# Opcionales (si no se definen, se descubren con el token y se cachean en app_settings):
#   META_AD_ACCOUNT_ID=act_...   -> si no, todas las cuentas activas de GET /me/adaccounts
#   META_DATASET_ID=...          -> si no, GET/POST /{WABA_ID}/dataset
#   META_TEST_EVENT_CODE=TEST123 -> solo mientras se prueba en Events Manager
```
- `WABA_ID`: WhatsApp Manager → Configuración de la cuenta.
- La pantalla **Límites de uso → Conexión con Meta** verifica token, WABA,
  dataset, cuentas publicitarias y permisos.
- `scripts/meta-permission-tests.mjs` hace una llamada por permiso para la
  sección *Testing* del App Dashboard (cada prueba vale 30 días).
- El token del usuario del sistema (`WHATSAPP_ACCESS_TOKEN`) debe tener además
  `ads_read` y `whatsapp_business_manage_events`, y acceso a la cuenta publicitaria.

**Desplegar las funciones nuevas:** `node scripts/deploy-supabase.mjs --apply`
(ver "Activar autenticación en producción").

**Suscripciones del webhook:** además de `messages`, suscribir
`message_template_status_update` y `message_template_quality_update`
(misma llamada del paso 7 con `fields=messages,message_template_status_update,message_template_quality_update`).

**pg_cron (solo en el proyecto desplegado):**
```sql
-- Las funciones exigen autenticación: pg_cron usa la service role key,
-- guardada en Vault (Database → Vault) con el nombre service_role_key.
select cron.schedule('automation-runner', '* * * * *', $$
  select net.http_post(url := 'https://<project-ref>.supabase.co/functions/v1/automation-runner',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{}'::jsonb);
$$);
select cron.schedule('ads-sync-daily', '30 10 * * *', $$
  select net.http_post(url := 'https://<project-ref>.supabase.co/functions/v1/ads-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{"action":"sync","payload":{"days":3}}'::jsonb);
$$);
```
(El `catalog-sync` del paso 8 necesita el mismo encabezado `Authorization`.)
En local, usar los botones "Procesar ahora" (Automatizaciones) y
"Sincronizar gasto con Meta" (Anuncios).

**Probar el tracking sin gastar en anuncios:** enviar al webhook local un
payload firmado cuyo mensaje incluya
`"referral": {"source_type":"ad","source_id":"120000000000001","headline":"Prueba","ctwa_clid":"ARAkLk..."}`;
debe aparecer una fila en `lead_attributions`, el badge del anuncio en el
chat, y al entregar el pedido, el monto en la pantalla Anuncios.
