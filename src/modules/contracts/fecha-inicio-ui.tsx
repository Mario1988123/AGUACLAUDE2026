"use client";

// Fecha de inicio acordada del contrato: campo con la sugerencia de cobro
// debajo, bloque de la ficha (ver y cambiar) y bloque del asistente clásico.
// Solo registra la fecha; la sugerencia es una recomendación, no se impone.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Save } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import { fechaInicioLarga, leerFechaInicio, sugerenciaFechaInicio } from "./fecha-inicio";
import { guardarFechaInicioContratoSafeAction } from "./fecha-inicio-actions";

const CLASE_INPUT_FECHA =
  "h-12 w-full rounded-xl border border-border bg-card px-3 text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-xs";

/** La sugerencia de cobro para una fecha (nada si la fecha no es válida). */
export function SugerenciaFechaInicio({ fecha, className }: { fecha: string | null; className?: string }) {
  const s = sugerenciaFechaInicio(fecha);
  if (!s) return null;
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      {s.texto} <span className="text-xs">(Recomendación, no se aplica sola.)</span>
    </p>
  );
}

/** Input de fecha + sugerencia debajo. Controlado. */
export function CampoFechaInicio({
  id,
  valor,
  onChange,
  claseInput,
  disabled,
}: {
  id: string;
  valor: string;
  onChange: (v: string) => void;
  /** Para igualar el alto de los campos de cada pantalla (en el asistente, 56 px). */
  claseInput?: string;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <input
        id={id}
        type="date"
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-describedby={`${id}-sugerencia`}
        className={claseInput ?? CLASE_INPUT_FECHA}
      />
      <div id={`${id}-sugerencia`}>
        <SugerenciaFechaInicio fecha={valor} />
      </div>
    </div>
  );
}

/**
 * Bloque de la ficha del contrato. La página solo lo pinta si el contrato
 * tiene fecha de inicio guardada (si es null no se ve nada nuevo).
 */
export function FechaInicioContratoFicha({
  contractId,
  inicial,
  porDefecto,
  editable,
}: {
  contractId: string;
  /** Null = contrato sin fecha guardada (p. ej. hecho por el clásico). */
  inicial: string | null;
  /** Valor con el que se abre la edición si no hay fecha (la de firma u hoy). */
  porDefecto: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(inicial ?? porDefecto);
  const [pending, startTransition] = useTransition();

  function guardar() {
    if (!leerFechaInicio(valor)) {
      notify.warning("Elige una fecha de inicio válida.");
      return;
    }
    startTransition(async () => {
      const r = await guardarFechaInicioContratoSafeAction(contractId, valor);
      if (!r.ok) {
        notify.error("No se pudo guardar", r.error);
        return;
      }
      notify.success("Fecha de inicio guardada");
      setEditando(false);
      router.refresh();
    });
  }

  if (editando) {
    return (
      <div className="space-y-3 rounded-xl border p-3">
        <label htmlFor="ficha-fecha-inicio" className="block text-sm font-semibold">
          Fecha de inicio
        </label>
        <CampoFechaInicio id="ficha-fecha-inicio" valor={valor} onChange={setValor} />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setValor(inicial ?? porDefecto);
              setEditando(false);
            }}
          >
            Cancelar
          </Button>
          <Button type="button" size="sm" onClick={guardar} disabled={pending}>
            <Save className="h-4 w-4" /> {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </div>
    );
  }

  if (!inicial) {
    if (!editable) return null;
    return (
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <CalendarDays aria-hidden className="h-4 w-4 self-center text-muted-foreground" />
        <strong>Fecha de inicio:</strong>
        <span className="text-muted-foreground">sin indicar</span>
        <button
          type="button"
          onClick={() => {
            setValor(porDefecto);
            setEditando(true);
          }}
          className="text-xs font-semibold text-primary hover:underline"
        >
          Poner
        </button>
      </div>
    );
  }

  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <CalendarDays aria-hidden className="h-4 w-4 self-center text-muted-foreground" />
        <strong>Fecha de inicio:</strong>
        <span>{fechaInicioLarga(inicial)}</span>
        {editable && (
          <button
            type="button"
            onClick={() => {
              setValor(inicial);
              setEditando(true);
            }}
            className="text-xs font-semibold text-primary hover:underline"
          >
            Cambiar
          </button>
        )}
      </div>
      <SugerenciaFechaInicio fecha={inicial} className="mt-1" />
      <p className="mt-1 text-xs text-muted-foreground">
        La pactó el comercial con el cliente. Es informativa: el CRM no factura con ella.
      </p>
    </div>
  );
}

/**
 * Bloque del asistente clásico «Completar contrato». Opcional: si no se pulsa
 * «Guardar», no se escribe nada y vale la fecha de firma, como hasta ahora.
 */
export function FechaInicioClasico({
  contractId,
  inicial,
  porDefecto,
  editable,
}: {
  contractId: string;
  /** La guardada en el contrato (null si no tiene). */
  inicial: string | null;
  /** Lo que se propone si no hay guardada: hoy (día de la firma). */
  porDefecto: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [guardada, setGuardada] = useState<string | null>(inicial);
  const [valor, setValor] = useState(inicial ?? porDefecto);
  const [pending, startTransition] = useTransition();
  const cambiada = valor !== (guardada ?? "");

  function guardar() {
    if (!leerFechaInicio(valor)) {
      notify.warning("Elige una fecha de inicio válida.");
      return;
    }
    startTransition(async () => {
      const r = await guardarFechaInicioContratoSafeAction(contractId, valor);
      if (!r.ok) {
        notify.error("No se pudo guardar la fecha de inicio", r.error);
        return;
      }
      setGuardada(valor);
      notify.success("Fecha de inicio guardada");
      router.refresh();
    });
  }

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <label htmlFor="clasico-fecha-inicio" className="block text-sm font-semibold">
        Fecha de inicio <span className="font-normal text-muted-foreground">(opcional)</span>
      </label>
      <p className="text-xs text-muted-foreground">
        La que se pacta con el cliente. Si no la guardas, vale el día de la firma.
      </p>
      <CampoFechaInicio id="clasico-fecha-inicio" valor={valor} onChange={setValor} disabled={!editable} />
      {editable && (
        <div className="flex items-center justify-end gap-2">
          {guardada && !cambiada && <span className="text-xs text-muted-foreground">Guardada</span>}
          <Button type="button" size="sm" onClick={guardar} disabled={pending || !cambiada}>
            <Save className="h-4 w-4" /> {pending ? "Guardando…" : "Guardar fecha de inicio"}
          </Button>
        </div>
      )}
    </div>
  );
}
