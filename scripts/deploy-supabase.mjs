// Despliega el backend (migraciones, secretos, funciones y config de Auth) a un
// proyecto de Supabase en la nube y verifica que la llave anon quede bloqueada.
//
// Uso (desde la raíz del repo):
//   node scripts/deploy-supabase.mjs           # solo muestra lo que haría (no cambia nada)
//   node scripts/deploy-supabase.mjs --apply   # lo aplica
//
// Lee de .env (nunca imprime valores secretos):
//   SUPABASE_ACCESS_TOKEN  token personal de la cuenta dueña del proyecto
//   SUPABASE_PROJECT_REF   p. ej. zdpfvdajsfozvmwwhzis
//   SUPABASE_DB_PASSWORD   contraseña de la base de datos del proyecto
//   PANEL_URL              (opcional) URL pública del panel; por defecto https://crm.dulcinachocolates.com
// El resto de variables con valor se suben como secretos de las Edge Functions,
// excepto SUPABASE_*, PANEL_DEMO_*, PANEL_URL y VITE_*.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const APPLY = process.argv.includes("--apply");
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const API = "https://api.supabase.com/v1";

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

// --- .env
const envPath = join(ROOT, ".env");
if (!existsSync(envPath)) fail("No existe .env en la raíz del repo.");
const env = {};
for (const raw of readFileSync(envPath, "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || !line.includes("=")) continue;
  const i = line.indexOf("=");
  env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
}
const missing = ["SUPABASE_ACCESS_TOKEN", "SUPABASE_PROJECT_REF", "SUPABASE_DB_PASSWORD"].filter((k) => !env[k]);
if (missing.length) fail(`Faltan en .env: ${missing.join(", ")} (ver README → "Activar autenticación en producción").`);

const REF = env.SUPABASE_PROJECT_REF;
const PANEL_URL = (env.PANEL_URL || "https://crm.dulcinachocolates.com").replace(/\/$/, "");
const PROJECT_URL = `https://${REF}.supabase.co`;
const cliEnv = { ...process.env, SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD: env.SUPABASE_DB_PASSWORD };
const mgmt = (path, init = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });

function supabase(args, { allowFail = false } = {}) {
  console.log(`  $ supabase ${args.join(" ")}`);
  const r = spawnSync("npx", ["supabase", ...args], { cwd: ROOT, env: cliEnv, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0 && !allowFail) fail(`Falló: supabase ${args[0]} ${args[1] ?? ""}`);
  return r.status === 0;
}

const step = (n, title) => console.log(`\n[${n}] ${title}`);

// --- 0. Acceso al proyecto
step(0, `Proyecto ${REF}`);
const proj = await mgmt(`/projects/${REF}`);
if (!proj.ok) fail(`El token no tiene acceso al proyecto ${REF} (HTTP ${proj.status}). ¿Es de la cuenta dueña del proyecto?`);
const projInfo = await proj.json();
console.log(`  ${projInfo.name} · ${projInfo.region} · estado ${projInfo.status}`);
if (projInfo.status !== "ACTIVE_HEALTHY") fail("El proyecto no está activo (¿pausado?). Reactívalo desde el dashboard.");
console.log(APPLY ? "  Modo: APLICAR cambios" : "  Modo: solo revisión (agrega --apply para aplicar)");

// --- 1. Vincular
step(1, "Vincular el repo al proyecto");
supabase(["link", "--project-ref", REF]);

// --- 2. Migraciones
step(2, "Migraciones pendientes (sin seed)");
supabase(["db", "push", "--remote", "--dry-run"]);
if (APPLY) supabase(["db", "push", "--remote", "--yes"]);

// --- 3. Secretos
const EXCLUDE = /^(SUPABASE_|PANEL_DEMO_|VITE_)|^PANEL_URL$/;
const secrets = Object.entries(env).filter(([k, v]) => v && !EXCLUDE.test(k));
step(3, `Secretos de las funciones (${secrets.length})`);
console.log(`  ${secrets.map(([k]) => k).join(", ")}`);
if (!env.WABA_ID) console.log("  ⚠ WABA_ID no está definido en .env: las plantillas no funcionarán hasta configurarlo.");
if (APPLY) {
  const dir = mkdtempSync(join(tmpdir(), "dulcina-secrets-"));
  const file = join(dir, "secrets.env");
  try {
    writeFileSync(file, secrets.map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
    supabase(["secrets", "set", "--env-file", file, "--yes"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- 4. Funciones
const functions = readdirSync(join(ROOT, "supabase", "functions"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name);
step(4, `Edge Functions (${functions.length})`);
console.log(`  ${functions.join(", ")}  (whatsapp-webhook con verify_jwt=false según config.toml)`);
if (APPLY) supabase(["functions", "deploy", "--use-api", "--yes"]);

// --- 5. Auth
const authConfig = {
  disable_signup: true,
  site_url: PANEL_URL,
  uri_allow_list: [PANEL_URL, "http://localhost:5173"].join(","),
};
step(5, "Configuración de Auth");
console.log(`  ${JSON.stringify(authConfig)}`);
if (APPLY) {
  const r = await mgmt(`/projects/${REF}/config/auth`, { method: "PATCH", body: JSON.stringify(authConfig) });
  if (!r.ok) fail(`No se pudo actualizar Auth (HTTP ${r.status}): ${(await r.text()).slice(0, 200)}`);
  console.log("  ✔ aplicado");
}

if (!APPLY) {
  console.log("\nRevisión terminada. Nada fue modificado. Para aplicar: node scripts/deploy-supabase.mjs --apply");
  process.exit(0);
}

// --- 6. Verificación
step(6, "Verificación");
const keys = await (await mgmt(`/projects/${REF}/api-keys`)).json();
const anon = keys.find((k) => k.name === "anon")?.api_key;
const serviceRole = keys.find((k) => k.name === "service_role")?.api_key;
let ok = 0, total = 0;
const check = (name, pass, detail = "") => { total++; if (pass) ok++; console.log(`  ${pass ? "✔" : "✖"} ${name}${detail ? ` (${detail})` : ""}`); };

const t = await fetch(`${PROJECT_URL}/rest/v1/conversations?select=id&limit=1`, { headers: { apikey: anon, Authorization: `Bearer ${anon}` } });
check("La llave anon no lee tablas", !t.ok, `HTTP ${t.status}`);
const f = await fetch(`${PROJECT_URL}/functions/v1/operator-send`, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" }, body: "{}" });
check("La llave anon no llama funciones del panel", f.status === 401, `HTTP ${f.status}`);
const pre = await fetch(`${PROJECT_URL}/functions/v1/templates`, { method: "OPTIONS", headers: { Origin: PANEL_URL, "Access-Control-Request-Method": "POST" } });
check("CORS permite el panel", pre.headers.get("access-control-allow-origin") === PANEL_URL, `HTTP ${pre.status}`);
const s = await fetch(`${PROJECT_URL}/auth/v1/signup`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: JSON.stringify({ email: "intruso@example.com", password: "Intruso-12345" }) });
check("Registro público desactivado", !s.ok, `HTTP ${s.status}`);
if (env.WHATSAPP_VERIFY_TOKEN) {
  const w = await fetch(`${PROJECT_URL}/functions/v1/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.WHATSAPP_VERIFY_TOKEN)}&hub.challenge=42`);
  check("Webhook de Meta responde el handshake", (await w.text()) === "42");
}
const users = await fetch(`${PROJECT_URL}/auth/v1/admin/users?per_page=1`, { headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` } });
const userCount = users.ok ? ((await users.json()).users ?? []).length : 0;
check("Hay al menos un operador", userCount > 0, userCount ? "" : "crear con scripts/create-operator.mjs");

console.log(`\n${ok}/${total} verificaciones OK`);
console.log(`
Siguientes pasos:
  1. Operadores:  SUPABASE_URL=${PROJECT_URL} SUPABASE_SERVICE_ROLE_KEY=<service role> node scripts/create-operator.mjs correo clave
  2. pg_cron con la service role desde Vault (README → Marketing → pg_cron).
  3. Merge de la rama a master → el workflow publica el panel con login.`);
if (ok !== total) process.exit(1);
