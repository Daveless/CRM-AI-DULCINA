import type { Conversation } from "./types";

// Chats pausados que esperan a una persona del equipo: los pausó una
// escalación (el cliente pidió una persona, un reclamo, un retraso...), no un
// operador. Dejan de estarlo cuando el operador responde (pause_reason pasa a
// "operador_tomo_control") o pulsa "Reanudar bot".
const PAUSED_BY_OPERATOR = new Set(["operador_manual", "operador_tomo_control", "PEDIDO_RECHAZADO"]);

const REASON_LABELS: Record<string, string> = {
  SOLICITA_HUMANO: "Pide una persona",
  RETRASO: "Retraso",
  ERROR_PEDIDO: "Error en el pedido",
  PROBLEMA_ENTREGA: "Problema de entrega",
  RECLAMO_CALIDAD: "Reclamo",
  REEMBOLSO_CANCELACION: "Cancelación o reembolso",
  TERCERO: "Escribe el receptor",
  PERSONALIZACION: "Personalización",
  DUDA_NO_RESUELTA: "Duda sin resolver",
  PRECIO_ANUNCIO: "Precio de anuncio",
  DATOS_INCOMPLETOS: "Datos incompletos",
  SALDO_PENDIENTE: "Saldo pendiente",
};

export function needsAttention(c: Conversation): boolean {
  return c.mode === "humano" && !!c.pause_reason && !PAUSED_BY_OPERATOR.has(c.pause_reason);
}

export function attentionLabel(c: Conversation): string {
  return c.pause_reason ? (REASON_LABELS[c.pause_reason] ?? c.pause_reason) : "";
}
