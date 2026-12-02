// Acceso de VISTA PREVIA validado solo en el navegador.
//
// Permite entrar al panel sin una sesión de Supabase (p. ej. mientras el
// backend de producción aún no tiene operadores creados). NO es una medida de
// seguridad: no da permisos sobre los datos. Lo que se ve depende de lo que la
// llave anon pueda leer; con la migración de RLS (20261124000007) aplicada, la
// vista previa no ve datos y cada pantalla explica qué hace falta.
//
// Solo se guarda el hash SHA-256 de "correo:contraseña", no la contraseña.
// Para cambiarla: node -e "console.log(require('crypto').createHash('sha256').update('correo:clave').digest('hex'))"
// Para desactivar este acceso: dejar PREVIEW_HASH en "".
export const PREVIEW_EMAIL = "demo@dulcinachocolates.com";
const PREVIEW_HASH = "6cb7708642cf42aac5f738c66aa8574fdf0d8b137b214c24978d1c02910514a5";
const STORAGE_KEY = "dulcina-preview";

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isPreviewLogin(email: string, password: string): Promise<boolean> {
  if (!PREVIEW_HASH || email.trim().toLowerCase() !== PREVIEW_EMAIL) return false;
  return (await sha256(`${PREVIEW_EMAIL}:${password}`)) === PREVIEW_HASH;
}

export function readPreview(): boolean {
  try {
    return !!PREVIEW_HASH && sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writePreview(on: boolean) {
  try {
    if (on) sessionStorage.setItem(STORAGE_KEY, "1");
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // sin almacenamiento: la vista previa dura hasta recargar la página
  }
}
