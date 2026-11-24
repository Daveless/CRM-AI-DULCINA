import type { Conversation } from "./types";

// Vistas predefinidas del embudo (submenú lateral). Cada una es un filtro
// sobre las conversaciones; el sidebar muestra su conteo y monto.
export type FunnelView = "todos" | "abiertos" | "estancados" | "sin_actividad" | "cerrados";

const DAY = 86_400_000;
const isClosed = (c: Conversation) => c.funnel_stage === "ganado" || c.funnel_stage === "perdido";

export const FUNNEL_VIEWS: { key: FunnelView; label: string; description: string; filter: (c: Conversation) => boolean }[] = [
  { key: "todos", label: "Todos", description: "Todas las conversaciones del embudo.", filter: () => true },
  {
    key: "abiertos",
    label: "Abiertos",
    description: "Tratos que no llegaron a Ganado ni Perdido.",
    filter: (c) => !isClosed(c),
  },
  {
    key: "estancados",
    label: "Estancados",
    description: "Abiertos con más de 3 días sin cambiar de etapa.",
    filter: (c) => !isClosed(c) && Date.now() - new Date(c.funnel_stage_changed_at).getTime() > 3 * DAY,
  },
  {
    key: "sin_actividad",
    label: "Sin actividad",
    description: "Abiertos sin mensajes del cliente en los últimos 7 días.",
    filter: (c) => !isClosed(c) && (!c.last_inbound_at || Date.now() - new Date(c.last_inbound_at).getTime() > 7 * DAY),
  },
  { key: "cerrados", label: "Cerrados", description: "Ganados y perdidos.", filter: isClosed },
];
