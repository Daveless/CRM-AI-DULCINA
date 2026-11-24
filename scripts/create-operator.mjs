// Crea (o actualiza la contraseña de) un operador del panel.
// El registro público está desactivado, así que esta es la forma de dar acceso
// (alternativa: Supabase Studio → Authentication → Add user).
//
// Uso:
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/create-operator.mjs operador@dulcina.com 'ContraseñaSegura123'
//
// En PowerShell:
//   $env:SUPABASE_URL="..."; $env:SUPABASE_SERVICE_ROLE_KEY="..."; node scripts/create-operator.mjs correo clave
// Local: los valores salen de `npx supabase status -o env` (API_URL y SERVICE_ROLE_KEY).
const [email, password] = process.argv.slice(2);
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!email || !password || !url || !key) {
  console.error("Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-operator.mjs <correo> <contraseña>");
  process.exit(1);
}
if (password.length < 8) {
  console.error("La contraseña debe tener al menos 8 caracteres.");
  process.exit(1);
}

const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

const res = await fetch(`${url}/auth/v1/admin/users`, {
  method: "POST",
  headers,
  body: JSON.stringify({ email, password, email_confirm: true }),
});
const json = await res.json();

if (res.ok) {
  console.log(`Operador creado: ${json.email} (${json.id})`);
} else if (res.status === 422 || /already|registered|exists/i.test(json.msg ?? json.message ?? "")) {
  // Ya existe: actualizar la contraseña.
  const list = await (await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers })).json();
  const user = (list.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) throw new Error("El usuario existe pero no se encontró en la lista.");
  const upd = await fetch(`${url}/auth/v1/admin/users/${user.id}`, { method: "PUT", headers, body: JSON.stringify({ password }) });
  if (!upd.ok) throw new Error(`No se pudo actualizar: ${await upd.text()}`);
  console.log(`El operador ya existía; contraseña actualizada: ${email}`);
} else {
  console.error(`Error ${res.status}: ${JSON.stringify(json)}`);
  process.exit(1);
}
