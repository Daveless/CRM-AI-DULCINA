import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { Button, Modal } from "../ui/kit";

// Al entrar a una pantalla, prueba si se pueden leer sus tablas. Si no (falta
// sesión de operador, faltan migraciones o configuración), muestra un aviso con
// la información necesaria para ver esos datos.

export type Section = "funnel" | "chats" | "orders" | "ads" | "automations" | "templates" | "events" | "usage" | "config";

interface Requirement {
  title: string;
  tables: string[];
  needs: string[];
}

const DB = "Base de datos de producción con las migraciones aplicadas";

const REQUIREMENTS: Record<Section, Requirement> = {
  funnel: {
    title: "Embudo",
    tables: ["conversations"],
    needs: [`${DB} (embudo y conversaciones).`],
  },
  chats: {
    title: "Chats",
    tables: ["conversations", "messages", "lead_attributions"],
    needs: [
      `${DB}, incluida la de atribución de anuncios (20261124000001).`,
      "Webhook de WhatsApp conectado al proyecto para recibir mensajes.",
    ],
  },
  orders: {
    title: "Pedidos",
    tables: ["orders", "payments"],
    needs: [`${DB} (pedidos y pagos).`],
  },
  ads: {
    title: "Anuncios",
    tables: ["lead_attributions", "ads", "ad_insights_daily"],
    needs: [
      `${DB}: atribución (20261124000001) y rendimiento de anuncios (20261124000006).`,
      "Secreto META_AD_ACCOUNT_ID (o un token con permiso ads_read para descubrir la cuenta publicitaria).",
      "Token de Meta con ads_read para traer el gasto (botón «Sincronizar gasto con Meta»).",
    ],
  },
  automations: {
    title: "Automatizaciones",
    tables: ["automations", "automation_runs", "whatsapp_templates"],
    needs: [
      `${DB}: plantillas (20261124000003) y automatizaciones (20261124000004).`,
      "Secreto WABA_ID y al menos una plantilla aprobada por Meta.",
      "Tarea pg_cron que llame a automation-runner cada minuto.",
    ],
  },
  templates: {
    title: "Plantillas",
    tables: ["whatsapp_templates"],
    needs: [
      `${DB}: plantillas (20261124000003).`,
      "Secreto WABA_ID y token con whatsapp_business_management.",
    ],
  },
  events: {
    title: "Eventos de conversión",
    tables: ["stage_event_rules", "meta_events"],
    needs: [
      `${DB}: eventos (20261124000005).`,
      "Secreto META_DATASET_ID (o token con whatsapp_business_manage_events para crearlo).",
    ],
  },
  usage: {
    title: "Límites de uso",
    tables: ["api_usage_snapshots"],
    needs: [
      `${DB}: rendimiento y límites (20261124000006).`,
      "Secretos WHATSAPP_PHONE_NUMBER_ID y WHATSAPP_ACCESS_TOKEN vigentes.",
    ],
  },
  config: {
    title: "Configuración",
    tables: ["app_settings"],
    needs: [`${DB} (configuración general).`],
  },
};

async function probe(tables: string[]): Promise<string | null> {
  for (const table of tables) {
    const { error } = await supabase.from(table).select("*").limit(1);
    if (error) return `${table}: ${error.message || error.code || "sin acceso"}`;
  }
  return null;
}

export default function RequirementsNotice({ section, preview }: { section: Section; preview: boolean }) {
  const [problem, setProblem] = useState<{ section: Section; detail: string } | null>(null);
  const [dismissed, setDismissed] = useState<Set<Section>>(() => new Set());

  useEffect(() => {
    let alive = true;
    probe(REQUIREMENTS[section].tables).then((detail) => {
      if (alive) setProblem(detail ? { section, detail } : null);
    });
    return () => {
      alive = false;
    };
  }, [section]);

  if (!problem || problem.section !== section || dismissed.has(section)) return null;
  const req = REQUIREMENTS[section];
  const close = () => setDismissed((d) => new Set(d).add(section));

  return (
    <Modal
      title={`Faltan datos para ver «${req.title}»`}
      subtitle="Esta pantalla no puede cargar su información todavía."
      onClose={close}
      footer={<Button variant="primary" onClick={close}>Entendido</Button>}
    >
      <p style={{ marginTop: 0 }}>Para ver estos datos se necesita:</p>
      <ul style={{ paddingLeft: 18, lineHeight: 1.6 }}>
        {preview && (
          <li>
            <strong>Iniciar sesión con un operador real.</strong> La cuenta de vista previa no tiene permisos sobre los
            datos cuando la seguridad está activada.
          </li>
        )}
        {req.needs.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
        Para el administrador: <code>node scripts/deploy-supabase.mjs --apply</code> (README → «Activar autenticación en
        producción»). Detalle técnico: {problem.detail}
      </p>
    </Modal>
  );
}
