// Traspaso a una persona (T13): textos fijos que recibe el cliente cuando
// Gemini escala con SOLICITA_HUMANO. El pedido de persona lo detecta solo
// Gemini (decisión del 10 de diciembre de 2026), no palabras clave, para
// evitar falsos positivos.

// Textos fijos (nunca redactados por el modelo). No dicen que quien responde
// sea un bot ni prometen plazos. El horario debe coincidir con business_hours.
export const TEXTO_HUMANO_EN_HORARIO =
  "Claro, le comunico con una persona de nuestro equipo. Le responderá por este chat.";

export const TEXTO_HUMANO_FUERA_DE_HORARIO =
  "Claro, le comunico con una persona de nuestro equipo. Atendemos de 09:00 a 13:00 y de 14:00 a 18:00; le responderemos por este chat apenas estemos disponibles.";

export function respuestaTraspaso(enHorario: boolean): string {
  return enHorario ? TEXTO_HUMANO_EN_HORARIO : TEXTO_HUMANO_FUERA_DE_HORARIO;
}
