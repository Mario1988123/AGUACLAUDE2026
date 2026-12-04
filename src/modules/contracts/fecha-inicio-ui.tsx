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
import {
  diasDelMesCuota,
  mesDeFecha,
  mesSiguienteDe,
  primeraCuotaMesSiguienteAGuardar,
  prorrateoMesInicio,
  puedeElegirMesPrimeraCuota,
} from "@/modules/invoices/primera-cuota";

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

const MESES_UI = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** «diciembre» o «enero de 2027» si cambia de año respecto a la fecha de inicio. */
function nombreMesCuota(mes: string, anyoReferencia: string): string {
  const nombre = MESES_UI[Number(mes.slice(5, 7)) - 1] ?? mes;
  return mes.slice(0, 4) === anyoReferencia ? nombre : `${nombre} de ${mes.slice(0, 4)}`;
}

/** «1 de enero» o «1 de enero de 2027» si cambia de año respecto a `anyoReferencia`. */
function dia1MesCuota(mes: string, anyoReferencia: string): string {
  return `1 de ${nombreMesCuota(mes, anyoReferencia)}`;
}

/** Textos de las dos opciones (los mismos en la elección y en la ficha). */
export function textosPrimeraCuota(fecha: string): { esteMes: string; mesSiguiente: string } | null {
  if (!puedeElegirMesPrimeraCuota(fecha)) return null;
  const mesInicio = mesDeFecha(fecha)!;
  const anyo = mesInicio.slice(0, 4);
  const mesSig = mesSiguienteDe(mesInicio);
  const nInicio = nombreMesCuota(mesInicio, anyo);
  // Desde diciembre de 2026 el mes de inicio se cobra en parte proporcional.
  const p = prorrateoMesInicio(fecha, false, 1);
  return {
    esteMes: p
      ? `Se cobra la parte proporcional de ${nInicio} (del ${p.diaDesde} al ${p.diaHasta}); desde ${nombreMesCuota(mesSig, anyo)}, la cuota entera.`
      : `La primera cuota paga ${nInicio}; la siguiente, ${nombreMesCuota(mesSig, anyo)}.`,
    mesSiguiente: `Los días hasta el ${diasDelMesCuota(mesInicio)} de ${nInicio} son de cortesía; la primera cuota entera es la de ${nombreMesCuota(mesSig, anyo)} y el contrato empieza el ${dia1MesCuota(mesSig, anyo)}.`,
  };
}

/**
 * Elección de la 1ª cuota (Mario 2026-12-04): se pinta siempre que el
 * contrato NO empiece el día 1. Por defecto «este mes».
 */
export function EleccionPrimeraCuota({
  id,
  fecha,
  mesSiguiente,
  onChange,
  disabled,
}: {
  id: string;
  fecha: string | null;
  mesSiguiente: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const textos = fecha ? textosPrimeraCuota(fecha) : null;
  if (!fecha || !textos) return null;
  const mesInicio = mesDeFecha(fecha)!;
  const anyo = mesInicio.slice(0, 4);
  const opciones = [
    { valor: false, titulo: `Este mes (${nombreMesCuota(mesInicio, anyo)})`, detalle: textos.esteMes },
    {
      valor: true,
      titulo: `El mes siguiente (${nombreMesCuota(mesSiguienteDe(mesInicio), anyo)})`,
      detalle: textos.mesSiguiente,
    },
  ];
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-ayuda`}>
      <legend className="text-sm font-semibold">¿De qué mes es la primera cuota?</legend>
      <p id={`${id}-ayuda`} className="text-xs text-muted-foreground">
        No empieza el día 1: elige con el cliente si se cobra la parte proporcional de este mes o si la cuota
        empieza el mes siguiente.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {opciones.map((o) => {
          const activa = mesSiguiente === o.valor;
          return (
            <label
              key={String(o.valor)}
              className={cn(
                "flex min-h-11 cursor-pointer gap-3 rounded-xl border p-3 transition-colors",
                activa ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name={`${id}-primera-cuota`}
                checked={activa}
                disabled={disabled}
                onChange={() => onChange(o.valor)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{o.titulo}</span>
                <span className="block text-xs text-muted-foreground">{o.detalle}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Input de fecha + sugerencia debajo (+ elección de la 1ª cuota si se pasa). Controlado. */
export function CampoFechaInicio({
  id,
  valor,
  onChange,
  claseInput,
  disabled,
  primeraCuota,
}: {
  id: string;
  valor: string;
  onChange: (v: string) => void;
  /** Para igualar el alto de los campos de cada pantalla (en el asistente, 56 px). */
  claseInput?: string;
  disabled?: boolean;
  /** Elección «1ª cuota este mes / el siguiente» (solo se ve si no empieza el día 1). */
  primeraCuota?: { mesSiguiente: boolean; onChange: (v: boolean) => void };
}) {
  // Con la elección a la vista, la sugerencia sobra (diría lo mismo).
  const conEleccion = !!primeraCuota && puedeElegirMesPrimeraCuota(valor);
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
      <div id={`${id}-sugerencia`}>{!conEleccion && <SugerenciaFechaInicio fecha={valor} />}</div>
      {primeraCuota && (
        <EleccionPrimeraCuota
          id={id}
          fecha={valor}
          mesSiguiente={primeraCuota.mesSiguiente}
          onChange={primeraCuota.onChange}
          disabled={disabled}
        />
      )}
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
  primeraCuotaMesSiguiente,
}: {
  contractId: string;
  /** Null = contrato sin fecha guardada (p. ej. hecho por el clásico). */
  inicial: string | null;
  /** Valor con el que se abre la edición si no hay fecha (la de firma u hoy). */
  porDefecto: string;
  editable: boolean;
  /** Elección de la 1ª cuota hecha al firmar (solo lectura); undefined = no aplica. */
  primeraCuotaMesSiguiente?: boolean;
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

  const textosLectura =
    primeraCuotaMesSiguiente !== undefined && inicial ? textosPrimeraCuota(inicial) : null;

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
      {textosLectura ? (
        <p className="mt-1 text-sm">
          <strong>Primera cuota:</strong>{" "}
          {primeraCuotaMesSiguiente ? textosLectura.mesSiguiente : textosLectura.esteMes}{" "}
          <span className="text-xs text-muted-foreground">Elegido al firmar.</span>
        </p>
      ) : (
        <SugerenciaFechaInicio fecha={inicial} className="mt-1" />
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        La pactó el comercial con el cliente. Decide desde cuándo se cobra la cuota; la factura la emite Tadossi fuera del CRM.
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
  primeraCuotaMesSiguiente,
}: {
  contractId: string;
  /** La guardada en el contrato (null si no tiene). */
  inicial: string | null;
  /** Lo que se propone si no hay guardada: hoy (día de la firma). */
  porDefecto: string;
  editable: boolean;
  /** Elección guardada de la 1ª cuota; undefined = no se ofrece. */
  primeraCuotaMesSiguiente?: boolean;
}) {
  const router = useRouter();
  const [guardada, setGuardada] = useState<string | null>(inicial);
  const [valor, setValor] = useState(inicial ?? porDefecto);
  const ofrecePrimeraCuota = primeraCuotaMesSiguiente !== undefined;
  const [mesSigGuardado, setMesSigGuardado] = useState(primeraCuotaMesSiguiente === true);
  const [mesSiguiente, setMesSiguiente] = useState(primeraCuotaMesSiguiente === true);
  const [pending, startTransition] = useTransition();
  // Lo que se guardaría: la elección solo cuenta si no empieza el día 1.
  const mesSigEfectivo = primeraCuotaMesSiguienteAGuardar(valor, mesSiguiente);
  const cambiada =
    valor !== (guardada ?? "") ||
    (ofrecePrimeraCuota && mesSigEfectivo !== primeraCuotaMesSiguienteAGuardar(guardada, mesSigGuardado));

  function guardar() {
    if (!leerFechaInicio(valor)) {
      notify.warning("Elige una fecha de inicio válida.");
      return;
    }
    startTransition(async () => {
      const r = await guardarFechaInicioContratoSafeAction(
        contractId,
        valor,
        ofrecePrimeraCuota ? { primeraCuotaMesSiguiente: mesSiguiente } : undefined,
      );
      if (!r.ok) {
        notify.error("No se pudo guardar la fecha de inicio", r.error);
        return;
      }
      setGuardada(valor);
      if (r.primeraCuotaMesSiguiente !== undefined) {
        setMesSigGuardado(r.primeraCuotaMesSiguiente);
        setMesSiguiente(r.primeraCuotaMesSiguiente);
      }
      if (r.aviso) notify.warning(r.aviso);
      else notify.success("Fecha de inicio guardada");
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
      <CampoFechaInicio
        id="clasico-fecha-inicio"
        valor={valor}
        onChange={setValor}
        disabled={!editable}
        primeraCuota={ofrecePrimeraCuota ? { mesSiguiente, onChange: setMesSiguiente } : undefined}
      />
      {editable && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {guardada && !cambiada && <span className="text-xs text-muted-foreground">Guardada</span>}
          {cambiada && (guardada || mesSigEfectivo) && (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Sin guardar</span>
          )}
          <Button type="button" size="sm" onClick={guardar} disabled={pending || !cambiada}>
            <Save className="h-4 w-4" /> {pending ? "Guardando…" : "Guardar fecha de inicio"}
          </Button>
        </div>
      )}
    </div>
  );
}
