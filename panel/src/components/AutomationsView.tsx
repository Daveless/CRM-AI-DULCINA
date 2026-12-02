import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { FUNNEL_STAGES, STAGE_LABELS, type Automation, type AutomationRun, type FunnelStage } from "../lib/types";
import {
  Badge,
  Button,
  DataTable,
  Field,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  callFunction,
  dateTime,
  type Column,
  type Tone,
} from "../ui/kit";
import { TemplateEditorModal, TemplateStatus, WhatsAppPreview, countVars, bodyText, useTemplates } from "./TemplatesView";

export const VARIABLE_OPTIONS = [
  { value: "nombre", label: "Nombre del cliente", sample: "María" },
  { value: "codigo_pedido", label: "Código de pedido", sample: "PED-20261124-001" },
  { value: "total", label: "Total del pedido", sample: "45.00" },
  { value: "abono", label: "Abono (50%)", sample: "22.50" },
  { value: "saldo", label: "Saldo pendiente", sample: "22.50" },
  { value: "fecha_entrega", label: "Fecha de entrega", sample: "2026-11-28" },
  { value: "telefono", label: "Teléfono", sample: "593999999999" },
  { value: "texto", label: "Texto fijo…", sample: "" },
];

const RUN_STATUS: Record<AutomationRun["status"], { label: string; tone: Tone }> = {
  pendiente: { label: "Programado", tone: "accent" },
  procesando: { label: "Procesando", tone: "warn" },
  enviado: { label: "Enviado", tone: "good" },
  omitido: { label: "Omitido", tone: "neutral" },
  error: { label: "Error", tone: "bad" },
};

const SKIP_LABELS: Record<string, string> = {
  ya_no_esta_en_la_etapa: "Ya avanzó de etapa",
  plantilla_no_aprobada: "Plantilla no aprobada",
  automatizacion_desactivada: "Automatización desactivada",
  opt_out_marketing: "Cliente no acepta marketing",
  cliente_eliminado: "Cliente eliminado",
  datos_no_encontrados: "Datos no encontrados",
};

export function StageProgress({ stage }: { stage: FunnelStage }) {
  const order = FUNNEL_STAGES.filter((s) => s !== "perdido");
  const idx = stage === "perdido" ? -1 : order.indexOf(stage);
  return (
    <div>
      <span style={{ fontWeight: 500 }}>{STAGE_LABELS[stage]}</span>
      <div className="progress" style={{ maxWidth: 120 }}>
        {order.map((s, i) => (
          <span key={s} className={i <= idx ? "on" : undefined} />
        ))}
      </div>
    </div>
  );
}

function formatDelay(min: number) {
  if (min === 0) return "Inmediato";
  if (min % 1440 === 0) return `${min / 1440} d`;
  if (min % 60 === 0) return `${min / 60} h`;
  return `${min} min`;
}

// ---------- Editor ----------
function AutomationEditor({ initial, onClose }: { initial: Automation | null; onClose: () => void }) {
  const templates = useTemplates();
  const [name, setName] = useState(initial?.name ?? "");
  const [stage, setStage] = useState<FunnelStage>(initial?.trigger_stage ?? "esperando_pago");
  const initialDelay = initial?.delay_minutes ?? 60;
  const [delayUnit, setDelayUnit] = useState<"min" | "h" | "d">(
    initialDelay % 1440 === 0 && initialDelay > 0 ? "d" : initialDelay % 60 === 0 && initialDelay > 0 ? "h" : "min",
  );
  const [delayValue, setDelayValue] = useState(
    String(delayUnit === "d" ? initialDelay / 1440 : delayUnit === "h" ? initialDelay / 60 : initialDelay),
  );
  const [templateId, setTemplateId] = useState(initial?.template_id ?? "");
  const [vars, setVars] = useState<string[]>(initial?.variable_map ?? []);
  const [onlyIfStill, setOnlyIfStill] = useState(initial?.only_if_still_in_stage ?? true);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const template = templates.find((t) => t.id === templateId);
  const headerHasVar = !!template?.components.some((c) => c.type === "HEADER" && /\{\{1\}\}/.test(c.text ?? ""));
  const varCount = template ? countVars(bodyText(template)) + (headerHasVar ? 1 : 0) : 0;

  useEffect(() => {
    setVars((v) => Array.from({ length: varCount }, (_, i) => v[i] ?? "nombre"));
  }, [varCount]);

  const sampleValues = vars.map((v) =>
    v.startsWith("texto:") ? v.slice(6) : VARIABLE_OPTIONS.find((o) => o.value === v)?.sample ?? "",
  );

  const minutes = Math.max(0, Math.round(Number(delayValue || 0) * (delayUnit === "d" ? 1440 : delayUnit === "h" ? 60 : 1)));

  async function save() {
    setSaving(true);
    setError(null);
    const row = {
      name: name.trim(),
      trigger_stage: stage,
      delay_minutes: minutes,
      template_id: templateId,
      variable_map: vars,
      only_if_still_in_stage: onlyIfStill,
      enabled,
    };
    const { error } = initial
      ? await supabase.from("automations").update(row).eq("id", initial.id)
      : await supabase.from("automations").insert(row);
    setSaving(false);
    if (error) setError(error.message);
    else onClose();
  }

  async function remove() {
    if (!initial) return;
    const { error } = await supabase.from("automations").delete().eq("id", initial.id);
    if (error) setError(error.message);
    else onClose();
  }

  return (
    <>
      <Modal
        title={initial ? "Editar automatización" : "Nueva automatización"}
        onClose={onClose}
        wide
        footer={
          <>
            {initial && (
              <Button variant="danger" icon="trash" onClick={remove}>
                Eliminar
              </Button>
            )}
            <div style={{ flex: 1 }} />
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="primary" disabled={saving || !name.trim() || !templateId} onClick={save}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </>
        }
      >
        {error && <div className="alert alert--bad">{error}</div>}
        <div className="grid-2">
          <div>
            <Field label="Nombre">
              <input className="input" value={name} placeholder="Recordatorio de abono" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Cuando el contacto entra a la etapa">
              <Select value={stage} onChange={setStage} options={FUNNEL_STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] }))} />
            </Field>
            <Field label="Esperar" hint="0 = enviar apenas entra a la etapa.">
              <div className="row">
                <input
                  className="input"
                  type="number"
                  min={0}
                  style={{ width: 90 }}
                  value={delayValue}
                  onChange={(e) => setDelayValue(e.target.value)}
                />
                <Select
                  value={delayUnit}
                  onChange={setDelayUnit}
                  options={[
                    { value: "min", label: "minutos" },
                    { value: "h", label: "horas" },
                    { value: "d", label: "días" },
                  ]}
                />
              </div>
            </Field>
            <Field label="Enviar la plantilla">
              <div className="row">
                <select className="select" style={{ flex: 1 }} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  <option value="">Selecciona una plantilla…</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.language}){t.status !== "APPROVED" ? ` — ${t.status}` : ""}
                    </option>
                  ))}
                </select>
                <Button size="sm" icon="plus" onClick={() => setCreatingTemplate(true)}>
                  Crear
                </Button>
              </div>
            </Field>
            {template && template.status !== "APPROVED" && (
              <div className="alert alert--warn">
                Esta plantilla aún no está aprobada (<TemplateStatus status={template.status} />). Las corridas se omitirán
                hasta que Meta la apruebe.
              </div>
            )}
            {template?.category === "MARKETING" && (
              <div className="alert">Plantilla de marketing: no se envía a contactos que pidieron no recibir promociones.</div>
            )}

            {varCount > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div className="field__label" style={{ marginBottom: 6 }}>
                  Variables
                </div>
                {vars.map((v, i) => {
                  const isText = v.startsWith("texto:");
                  const label = headerHasVar && i === 0 ? "Encabezado {{1}}" : `{{${headerHasVar ? i : i + 1}}}`;
                  return (
                    <div key={i} className="row" style={{ marginBottom: 6 }}>
                      <span className="muted" style={{ width: 110, flexShrink: 0 }}>
                        {label}
                      </span>
                      <select
                        className="select"
                        value={isText ? "texto" : v}
                        onChange={(e) => {
                          const next = [...vars];
                          next[i] = e.target.value === "texto" ? "texto:" : e.target.value;
                          setVars(next);
                        }}
                      >
                        {VARIABLE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {isText && (
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={v.slice(6)}
                          onChange={(e) => {
                            const next = [...vars];
                            next[i] = `texto:${e.target.value}`;
                            setVars(next);
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="stack" style={{ gap: 6 }}>
              <label className="check">
                <input type="checkbox" checked={onlyIfStill} onChange={(e) => setOnlyIfStill(e.target.checked)} />
                Enviar solo si sigue en la etapa al momento del envío
              </label>
              <label className="check">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                Automatización activa
              </label>
            </div>
          </div>
          <div>
            <div className="field__label" style={{ marginBottom: 6 }}>
              Vista previa
            </div>
            {template ? (
              <WhatsAppPreview components={template.components} values={headerHasVar ? sampleValues.slice(1) : sampleValues} />
            ) : (
              <div className="empty card">Selecciona una plantilla para ver el mensaje.</div>
            )}
            <p className="muted" style={{ marginTop: 10 }}>
              Resumen: cuando un contacto entra a <strong>{STAGE_LABELS[stage]}</strong>, esperar{" "}
              <strong>{formatDelay(minutes)}</strong> y enviar <strong>{template?.name ?? "—"}</strong>.
            </p>
          </div>
        </div>
      </Modal>
      {creatingTemplate && <TemplateEditorModal onClose={() => setCreatingTemplate(false)} />}
    </>
  );
}

// ---------- Pantalla ----------
export default function AutomationsView() {
  const templates = useTemplates();
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [runs, setRuns] = useState<(AutomationRun & { wa_id?: string })[]>([]);
  const [stageFilter, setStageFilter] = useState<FunnelStage | "all">("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Automation | null | "new">(null);
  const [bulkTarget, setBulkTarget] = useState<Automation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  async function load() {
    const [{ data: autos }, { data: runRows }] = await Promise.all([
      supabase.from("automations").select("*").order("created_at", { ascending: false }),
      supabase
        .from("automation_runs")
        .select("*, conversation:conversations(wa_id)")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);
    setAutomations((autos as Automation[]) ?? []);
    setRuns(((runRows as any[]) ?? []).map((r) => ({ ...r, wa_id: r.conversation?.wa_id })));
  }

  useEffect(() => {
    load();
    const channel = supabase
      .channel("automations-view")
      .on("postgres_changes", { event: "*", schema: "public", table: "automation_runs" }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  async function toggle(a: Automation) {
    await supabase.from("automations").update({ enabled: !a.enabled }).eq("id", a.id);
    load();
  }

  async function processNow() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await callFunction<{ enviado: number; omitido: number; error: number }>("automation-runner", {});
      setMessage({ tone: "good", text: `Procesado: ${r.enviado} enviados, ${r.omitido} omitidos, ${r.error} con error.` });
      load();
    } catch (err) {
      setMessage({ tone: "bad", text: String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function runBulk(a: Automation) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await callFunction<{ queued: number; enviado: number; omitido: number; error: number }>(
        "automation-runner",
        { action: "bulk", automationId: a.id },
      );
      setMessage({
        tone: "good",
        text: `Envío masivo: ${r.queued} contactos en ${STAGE_LABELS[a.trigger_stage]} → ${r.enviado} enviados, ${r.omitido} omitidos, ${r.error} con error.`,
      });
      setBulkTarget(null);
      load();
    } catch (err) {
      setMessage({ tone: "bad", text: String(err) });
    } finally {
      setBusy(false);
    }
  }

  const tplById = Object.fromEntries(templates.map((t) => [t.id, t]));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const recent = runs.filter((r) => new Date(r.created_at).getTime() > weekAgo);
  const sentBy = (id: string) => runs.filter((r) => r.automation_id === id && r.status === "enviado").length;
  const pendingBy = (id: string) => runs.filter((r) => r.automation_id === id && r.status === "pendiente").length;

  const rows = automations.filter((a) => stageFilter === "all" || a.trigger_stage === stageFilter);

  const columns: Column<Automation>[] = [
    {
      key: "name",
      header: "Automatización",
      sortValue: (a) => a.name,
      render: (a) => (
        <>
          <button className="link" onClick={() => setEditing(a)}>
            {a.name}
          </button>
          <span className="sub">{a.only_if_still_in_stage ? "Solo si sigue en la etapa" : "Siempre"}</span>
        </>
      ),
    },
    {
      key: "stage",
      header: "Disparador (etapa)",
      sortValue: (a) => FUNNEL_STAGES.indexOf(a.trigger_stage),
      render: (a) => <StageProgress stage={a.trigger_stage} />,
    },
    { key: "delay", header: "Espera", sortValue: (a) => a.delay_minutes, render: (a) => formatDelay(a.delay_minutes) },
    {
      key: "template",
      header: "Plantilla",
      sortValue: (a) => tplById[a.template_id]?.name ?? "",
      render: (a) => {
        const t = tplById[a.template_id];
        return t ? (
          <>
            {t.name}
            <span className="sub">
              <TemplateStatus status={t.status} />
            </span>
          </>
        ) : (
          <span className="muted">—</span>
        );
      },
    },
    {
      key: "activity",
      header: "Próxima actividad",
      sortValue: (a) => pendingBy(a.id),
      render: (a) => {
        const next = runs
          .filter((r) => r.automation_id === a.id && r.status === "pendiente")
          .sort((x, y) => x.scheduled_at.localeCompare(y.scheduled_at))[0];
        return next ? (
          <>
            {pendingBy(a.id)} programados
            <span className="sub">Próximo: {dateTime(next.scheduled_at)}</span>
          </>
        ) : (
          <span className="muted">Nada programado</span>
        );
      },
    },
    { key: "sent", header: "Enviados", numeric: true, sortValue: (a) => sentBy(a.id), render: (a) => sentBy(a.id) },
    {
      key: "enabled",
      header: "Estado",
      sortValue: (a) => (a.enabled ? 1 : 0),
      render: (a) => (
        <button className="badge" style={{ border: "none", cursor: "pointer" }} onClick={() => toggle(a)} title="Activar/pausar">
          <Badge tone={a.enabled ? "good" : "neutral"}>{a.enabled ? "Activa" : "Pausada"}</Badge>
        </button>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (a) => (
        <Button size="sm" icon="send" onClick={() => setBulkTarget(a)}>
          Envío masivo
        </Button>
      ),
    },
  ];

  const runColumns: Column<AutomationRun & { wa_id?: string }>[] = [
    { key: "when", header: "Fecha", sortValue: (r) => r.created_at, render: (r) => dateTime(r.processed_at ?? r.scheduled_at) },
    {
      key: "automation",
      header: "Automatización",
      render: (r) => automations.find((a) => a.id === r.automation_id)?.name ?? "—",
    },
    { key: "contact", header: "Contacto", render: (r) => r.wa_id ?? "—" },
    { key: "origin", header: "Origen", render: (r) => (r.origin === "masivo" ? "Masivo" : "Etapa") },
    {
      key: "status",
      header: "Resultado",
      render: (r) => (
        <>
          <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge>
          {(r.skip_reason || r.error) && (
            <span className="sub" title={r.error ?? undefined}>
              {r.skip_reason ? SKIP_LABELS[r.skip_reason] ?? r.skip_reason : r.error?.slice(0, 80)}
            </span>
          )}
        </>
      ),
    },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Automatizaciones"
        description="Envían una plantilla a los contactos que entran a una etapa del embudo, después de la espera configurada."
        metrics={[
          { label: "Activas", value: automations.filter((a) => a.enabled).length },
          { label: "Enviados (7 días)", value: recent.filter((r) => r.status === "enviado").length, tone: "good" },
          { label: "Programados", value: runs.filter((r) => r.status === "pendiente").length },
          { label: "Errores (7 días)", value: recent.filter((r) => r.status === "error").length, tone: "bad" },
        ]}
      />

      <div className="toolbar">
        <Select
          value={stageFilter}
          onChange={setStageFilter}
          options={[{ value: "all", label: "Todas las etapas" }, ...FUNNEL_STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] }))]}
        />
        <div className="toolbar__spacer" />
        <Button icon="play" onClick={processNow} disabled={busy}>
          Procesar ahora
        </Button>
        <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
          Nueva automatización
        </Button>
      </div>

      {message && <div className={`alert alert--${message.tone}`}>{message.text}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card__header">
          <SearchInput value={search} onChange={setSearch} />
          <span className="muted">{rows.length} automatizaciones</span>
        </div>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(a) => a.id}
          search={search}
          searchText={(a) => `${a.name} ${tplById[a.template_id]?.name ?? ""} ${STAGE_LABELS[a.trigger_stage]}`}
          emptyText="Aún no hay automatizaciones. Crea la primera con el botón de arriba."
        />
      </div>

      <div className="card">
        <div className="card__header">
          <span className="card__title">Registro de envíos</span>
          <span className="muted">Últimos 200</span>
        </div>
        <DataTable
          rows={runs}
          columns={runColumns}
          rowKey={(r) => r.id}
          defaultSort={{ key: "when", dir: "desc" }}
          emptyText="Todavía no hay envíos."
        />
      </div>

      {editing && <AutomationEditor initial={editing === "new" ? null : editing} onClose={() => { setEditing(null); load(); }} />}

      {bulkTarget && (
        <Modal
          title="Envío masivo"
          subtitle={bulkTarget.name}
          onClose={() => setBulkTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setBulkTarget(null)}>
                Cancelar
              </Button>
              <Button variant="primary" icon="send" disabled={busy} onClick={() => runBulk(bulkTarget)}>
                {busy ? "Enviando…" : "Enviar ahora"}
              </Button>
            </>
          }
        >
          <p>
            Se enviará la plantilla <strong>{tplById[bulkTarget.template_id]?.name}</strong> ahora mismo a{" "}
            <strong>todos los contactos que hoy están en {STAGE_LABELS[bulkTarget.trigger_stage]}</strong>, sin esperar.
          </p>
          <p className="muted">Cada envío de plantilla tiene costo en Meta. Esta acción no se puede deshacer.</p>
        </Modal>
      )}
    </div>
  );
}
