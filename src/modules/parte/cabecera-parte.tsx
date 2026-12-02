"use client";

import { useEffect, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { AlertTriangle, Pause } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { Spinner } from "@/shared/ui/spinner";
import { cn } from "@/shared/lib/utils";
import { madridLocalToUtcISO } from "@/shared/lib/format-date";
import { CLASE_CAMPO } from "@/modules/asistente/campos";
import { pauseInstallationAction, reportInstallationIncidentAction } from "@/modules/installations/wizard-actions";

export const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";

// ---------------------------------------------------------------------------
// Cronómetro (no se anima: cambia la cifra y ya)
// ---------------------------------------------------------------------------

export function formatoCrono(segundos: number): string {
  const h = Math.floor(segundos / 3600);
  const m = Math.floor((segundos % 3600) / 60);
  const s = segundos % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function Cronometro({ desde }: { desde: string }) {
  const [ahora, setAhora] = useState<number | null>(null);
  useEffect(() => {
    setAhora(Date.now());
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seg = ahora == null ? 0 : Math.max(0, Math.floor((ahora - new Date(desde).getTime()) / 1000));
  return (
    <span className="font-medium tabular-nums text-foreground" aria-label={`Tiempo en curso ${formatoCrono(seg)}`}>
      {ahora == null ? "--:--:--" : formatoCrono(seg)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Hoja inferior en móvil, lateral en tablet (sección 5.10)
// ---------------------------------------------------------------------------

function suscribir(cb: () => void) {
  const mq = window.matchMedia("(min-width: 768px)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

function useEsTablet(): boolean {
  return useSyncExternalStore(
    suscribir,
    () => window.matchMedia("(min-width: 768px)").matches,
    () => false,
  );
}

function HojaParte({
  abierta,
  onAbierta,
  titulo,
  descripcion,
  children,
}: {
  abierta: boolean;
  onAbierta: (v: boolean) => void;
  titulo: string;
  descripcion: string;
  children: ReactNode;
}) {
  const tablet = useEsTablet();
  return (
    <Sheet open={abierta} onOpenChange={onAbierta}>
      <SheetContent
        side={tablet ? "right" : "bottom"}
        className={cn(
          "gap-0 data-[state=closed]:duration-200 data-[state=open]:duration-[250ms] motion-reduce:animate-none",
          tablet
            ? "w-full sm:max-w-md"
            : "max-h-[90dvh] rounded-t-2xl pb-[var(--safe-bottom)]",
        )}
      >
        <div className="border-b border-border px-4 pt-4 pb-3 pr-14">
          <SheetTitle className="text-lg">{titulo}</SheetTitle>
          <SheetDescription>{descripcion}</SheetDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

function Opcion({
  marcada,
  onClick,
  children,
}: {
  marcada: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcada}
      onClick={onClick}
      className={cn(
        "flex min-h-14 w-full items-center rounded-xl border px-4 text-left text-base font-medium",
        PULSACION,
        marcada ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "border-border bg-card text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function BotonHoja({
  onClick,
  pendiente,
  peligro,
  children,
}: {
  onClick: () => void;
  pendiente: boolean;
  peligro?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pendiente}
      aria-busy={pendiente || undefined}
      className={cn(
        "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:opacity-80",
        PULSACION,
        peligro ? "bg-destructive text-white" : "bg-primary text-primary-foreground",
      )}
    >
      {pendiente && <Spinner aria-label="Guardando" className="h-5 w-5" />}
      {children}
    </button>
  );
}

// Mismos valores que el parte clásico (installation-wizard.tsx, PAUSE_REASONS
// e INCIDENT_KINDS): las acciones son las mismas.
const MOTIVOS_PAUSA = [
  { valor: "lunch", texto: "Almuerzo" },
  { valor: "to_warehouse", texto: "Al almacén" },
  { valor: "to_buy", texto: "A comprar" },
  { valor: "end_of_day", texto: "Fin de jornada" },
  { valor: "other", texto: "Otro" },
] as const;
type MotivoPausa = (typeof MOTIVOS_PAUSA)[number]["valor"];

const TIPOS_INCIDENCIA = [
  { valor: "stock_shortage", texto: "No hay equipo (stock insuficiente)" },
  { valor: "missing_material", texto: "Falta material auxiliar" },
  { valor: "wrong_equipment", texto: "Equipo equivocado" },
  { valor: "broken_equipment", texto: "Equipo roto o defectuoso" },
  { valor: "customer_issue", texto: "Problema con el cliente" },
  { valor: "other", texto: "Otro" },
] as const;
type TipoIncidencia = (typeof TIPOS_INCIDENCIA)[number]["valor"];

/**
 * Pausa e Incidencia en la segunda fila de la cabecera (48 px). Llaman a las
 * mismas acciones que el parte clásico.
 */
export function AccionesCabecera({
  installationId,
  status,
  onHecho,
}: {
  installationId: string;
  status: string;
  /** Tras guardar: el padre relee del servidor. */
  onHecho: (aviso: string) => void;
}) {
  const [pausaAbierta, setPausaAbierta] = useState(false);
  const [incidenciaAbierta, setIncidenciaAbierta] = useState(false);
  const enCurso = status === "in_progress";
  const puedeIncidencia = status !== "completed" && status !== "incident_pending" && status !== "cancelled";

  const boton =
    "flex min-h-12 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted";

  return (
    <div className="flex shrink-0 items-center gap-2">
      {enCurso && (
        <button type="button" onClick={() => setPausaAbierta(true)} className={cn(boton, PULSACION)}>
          <Pause aria-hidden className="h-4 w-4" />
          Pausa
        </button>
      )}
      {puedeIncidencia && (
        <button type="button" onClick={() => setIncidenciaAbierta(true)} className={cn(boton, PULSACION)}>
          <AlertTriangle aria-hidden className="h-4 w-4 text-amber-600" />
          Incidencia
        </button>
      )}
      <HojaPausa
        abierta={pausaAbierta}
        onAbierta={setPausaAbierta}
        installationId={installationId}
        onHecho={onHecho}
      />
      <HojaIncidencia
        abierta={incidenciaAbierta}
        onAbierta={setIncidenciaAbierta}
        installationId={installationId}
        onHecho={onHecho}
      />
    </div>
  );
}

function HojaPausa({
  abierta,
  onAbierta,
  installationId,
  onHecho,
}: {
  abierta: boolean;
  onAbierta: (v: boolean) => void;
  installationId: string;
  onHecho: (aviso: string) => void;
}) {
  const [motivo, setMotivo] = useState<MotivoPausa>("lunch");
  const [notas, setNotas] = useState("");
  const [vuelta, setVuelta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  function guardar() {
    setError(null);
    empezar(async () => {
      const r = await pauseInstallationAction({
        installation_id: installationId,
        reason: motivo,
        reason_notes: notas.trim() || undefined,
        scheduled_resume_at: motivo === "end_of_day" && vuelta ? madridLocalToUtcISO(vuelta) : null,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onAbierta(false);
      setNotas("");
      setVuelta("");
      onHecho("Parte en pausa");
    });
  }

  return (
    <HojaParte abierta={abierta} onAbierta={onAbierta} titulo="Pausar el parte" descripcion="El cronómetro se para hasta que pulses «Reanudar».">
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Motivo de la pausa" className="grid gap-2">
          {MOTIVOS_PAUSA.map((m) => (
            <Opcion key={m.valor} marcada={motivo === m.valor} onClick={() => setMotivo(m.valor)}>
              {m.texto}
            </Opcion>
          ))}
        </div>
        {motivo === "end_of_day" && (
          <div className="space-y-1.5">
            <label htmlFor="pausa-vuelta" className="block text-sm font-medium">
              Cuándo vuelves <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <input
              id="pausa-vuelta"
              type="datetime-local"
              value={vuelta}
              onChange={(e) => setVuelta(e.target.value)}
              className={CLASE_CAMPO}
            />
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="pausa-notas" className="block text-sm font-medium">
            Nota <span className="font-normal text-muted-foreground">(opcional)</span>
          </label>
          <input id="pausa-notas" value={notas} onChange={(e) => setNotas(e.target.value)} className={CLASE_CAMPO} />
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            No se ha guardado: {error}
          </p>
        )}
        <BotonHoja onClick={guardar} pendiente={pendiente}>
          Pausar
        </BotonHoja>
      </div>
    </HojaParte>
  );
}

function HojaIncidencia({
  abierta,
  onAbierta,
  installationId,
  onHecho,
}: {
  abierta: boolean;
  onAbierta: (v: boolean) => void;
  installationId: string;
  onHecho: (aviso: string) => void;
}) {
  const [tipo, setTipo] = useState<TipoIncidencia>("stock_shortage");
  const [descripcion, setDescripcion] = useState("");
  const [parar, setParar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  function guardar() {
    setError(null);
    empezar(async () => {
      const r = await reportInstallationIncidentAction({
        installation_id: installationId,
        kind: tipo,
        description: descripcion.trim() || undefined,
        pause_and_unschedule: parar,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onAbierta(false);
      setDescripcion("");
      setParar(false);
      onHecho(parar ? "Incidencia enviada. La instalación queda para reagendar." : "Incidencia enviada a la oficina.");
    });
  }

  return (
    <HojaParte abierta={abierta} onAbierta={onAbierta} titulo="Notificar incidencia" descripcion="Le llega a la oficina y al director técnico.">
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Qué pasa" className="grid gap-2">
          {TIPOS_INCIDENCIA.map((t) => (
            <Opcion key={t.valor} marcada={tipo === t.valor} onClick={() => setTipo(t.valor)}>
              {t.texto}
            </Opcion>
          ))}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="incidencia-desc" className="block text-sm font-medium">
            Qué ha pasado <span className="font-normal text-muted-foreground">(opcional)</span>
          </label>
          <textarea
            id="incidencia-desc"
            rows={3}
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            className={cn(CLASE_CAMPO, "h-auto min-h-24 py-3")}
          />
        </div>
        <div role="radiogroup" aria-label="Qué se hace con la instalación" className="grid gap-2">
          <Opcion marcada={!parar} onClick={() => setParar(false)}>
            Sigo con la instalación
          </Opcion>
          <Opcion marcada={parar} onClick={() => setParar(true)}>
            Parar la instalación y reagendar
          </Opcion>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            No se ha enviado: {error}
          </p>
        )}
        <BotonHoja onClick={guardar} pendiente={pendiente} peligro={parar}>
          {parar ? "Parar y avisar" : "Enviar incidencia"}
        </BotonHoja>
      </div>
    </HojaParte>
  );
}
