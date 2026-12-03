/**
 * Parte de MANTENIMIENTO en el armazón del parte nuevo (fase 10 de
 * docs/DISENO_INSTALACIONES_MOVIL.md, sección 5.12): Llegada · Trabajo ·
 * Cobro · Cierre, con un único `completeMaintenanceSafeAction` al final.
 *
 * Este fichero es la parte que usa el servidor (sin React ni BD): de qué
 * cobro va la visita y con qué props se abriría el formulario clásico. Es
 * COPIA de `mantenimientos/[id]/page.tsx` (bloque `preciosVisita` …
 * `cobroCierre`, bloque `decisionPendiente` … `cobroSiGarantia` y las props
 * de `<MaintenanceCompleteForm>`). `mantenimiento-paridad.test.ts` ejecuta
 * esas líneas del clásico TAL CUAL y falla si dejan de dar lo mismo.
 */

import type { ConfigCobroCierre } from "@/modules/mant-incluido/bloque-cobro";
import type { MantVisita } from "@/modules/mant-incluido/datos";
import { pagoEfectivo, type PagoEstado } from "@/modules/mant-incluido/logica";
import type { DecisionCobro } from "@/modules/mant-por-maquina/logica";
import type { PasoAsistente } from "@/modules/asistente/tipos";

export const PASOS_MANT: PasoAsistente[] = [
  { id: 1, etiqueta: "Llegada" },
  { id: 2, etiqueta: "Trabajo" },
  { id: 3, etiqueta: "Cobro" },
  { id: 4, etiqueta: "Cierre" },
];

/** Lo que el clásico pasa a `MaintenanceCompleteForm` (sin productos ni planes). */
export type ConfigCierreMant = {
  identificacionPendiente: boolean;
  pedirAlcance: boolean;
  cobro: ConfigCobroCierre | null;
  decisionCobro: { siSeCobra: ConfigCobroCierre | null; siGarantia: ConfigCobroCierre | null } | null;
};

export type VisitaCobroMant = Pick<MantVisita, "resumen" | "pagoGuardado" | "pagoEfectivo" | "pagadoOficina">;

/**
 * Configuración del cobro de la visita, como la calcula la ficha clásica:
 * solo con la visita en curso; «pendiente» → se cobra; «pagado en oficina»
 * con precio de membrana → diferencia; si no, nada. Para una visita extra
 * «pendiente de decidir», las dos (si se cobra / si es garantía).
 */
export function cobroDeLaVisita(e: {
  mantVisita: VisitaCobroMant | null;
  status: string;
  decisionVisita: DecisionCobro | null;
}): {
  cobroCierre: ConfigCobroCierre | null;
  decisionPendiente: boolean;
  cobroSiSeCobra: ConfigCobroCierre | null;
  cobroSiGarantia: ConfigCobroCierre | null;
} {
  const { mantVisita, decisionVisita } = e;
  const preciosVisita = {
    solo_filtros: mantVisita?.resumen?.aplicado.solo_filtros.cents ?? null,
    filtros_membrana: mantVisita?.resumen?.aplicado.filtros_membrana.cents ?? null,
  };
  const configCobro = (efectivo: PagoEstado | null): ConfigCobroCierre | null =>
    mantVisita && e.status === "in_progress"
      ? efectivo === "pendiente"
        ? {
            modo: "cobrar",
            precios: preciosVisita,
            iva: mantVisita.resumen?.iva ?? 21,
            pagadoTarifa: null,
            pagadoCents: null,
          }
        : efectivo === "pagado_oficina" && preciosVisita.filtros_membrana != null
          ? {
              modo: "oficina",
              precios: preciosVisita,
              iva: mantVisita.resumen?.iva ?? 21,
              pagadoTarifa: mantVisita.pagadoOficina?.tarifa ?? null,
              pagadoCents: mantVisita.pagadoOficina?.cents ?? null,
            }
          : null
      : null;
  const cobroCierre = configCobro(mantVisita?.pagoEfectivo ?? null);
  const decisionPendiente = decisionVisita === "pendiente_decidir";
  const cobroSiSeCobra = mantVisita ? configCobro(pagoEfectivo(mantVisita.pagoGuardado, true, false)) : null;
  const cobroSiGarantia = mantVisita ? configCobro(pagoEfectivo(mantVisita.pagoGuardado, false, false)) : null;
  return { cobroCierre, decisionPendiente, cobroSiSeCobra, cobroSiGarantia };
}

/** Las props de `<MaintenanceCompleteForm>` en la ficha clásica. */
export function configCierreMant(e: {
  hayModelo: boolean;
  identificacionPendiente: boolean;
  tipoEquipo: "fuente" | "osmosis" | "horeca" | null;
  cobroCierre: ConfigCobroCierre | null;
  decisionPendiente: boolean;
  cobroSiSeCobra: ConfigCobroCierre | null;
  cobroSiGarantia: ConfigCobroCierre | null;
}): ConfigCierreMant {
  const { hayModelo, identificacionPendiente, tipoEquipo, decisionPendiente, cobroSiSeCobra, cobroSiGarantia } = e;
  return {
    identificacionPendiente: hayModelo && identificacionPendiente,
    pedirAlcance: hayModelo && !identificacionPendiente && tipoEquipo === "osmosis",
    cobro: e.cobroCierre,
    decisionCobro: decisionPendiente ? { siSeCobra: cobroSiSeCobra, siGarantia: cobroSiGarantia } : null,
  };
}

/** Estados en los que el clásico deja trabajar: «Iniciar» (scheduled) y el cierre (in_progress). */
export const ESTADOS_MANT_ABIERTOS = ["scheduled", "in_progress"] as const;

export function mantSeAbre(status: string): boolean {
  return (ESTADOS_MANT_ABIERTOS as readonly string[]).includes(status);
}
