/**
 * Estado del recorrido del asistente AS (fase 2, sección 18 del diseño).
 *
 * El paso NO se guarda en ninguna tabla: se calcula de las filas de siempre
 * (cliente, propuestas, contratos, pagos, cuenta bancaria). Así se retoma en
 * cualquier dispositivo y apagar el asistente no deja nada huérfano.
 *
 * Función pura: la lectura está en `recorrido-datos.ts`.
 */

import { ibanObligatorio } from "./paso-pago";

export type PropuestaRecorrido = {
  id: string;
  status: string;
  lineas: number;
  /** Ya tiene contrato (no cancelado) colgando de ella. */
  conContrato: boolean;
  updated_at: string;
  /** `chosen_plan_type`. Sin él se trata como «con cuotas» (IBAN obligatorio). */
  plan?: string | null;
};

export type ContratoRecorrido = {
  id: string;
  status: string;
  signed_at: string | null;
  /** Pagos iniciales «a la firma» todavía pendientes de cobrar. */
  pagosALaFirmaPendientes: number;
  created_at: string;
};

export type DatosRecorrido = {
  /** null = todavía es un lead sin convertir. */
  cliente: { id: string; datosCompletos: boolean } | null;
  propuestas: PropuestaRecorrido[];
  contratos: ContratoRecorrido[];
  tieneCuentaBancaria: boolean;
};

export type PasoRecorrido =
  | { paso: "lead" }
  | { paso: 1 }
  | { paso: 2; propuestaId: string | null; soloLectura: boolean; motivo?: "esperando_aprobacion" }
  | { paso: 3; propuestaId: string }
  | { paso: 4; propuestaId: string | null; contratoId: string | null }
  | { paso: 5; contratoId: string }
  | { paso: "fin"; contratoId: string };

/**
 * «Venta nueva» (Superauditoría 2026-12-03, M2): al entrar desde «Nuevo
 * contrato» (lead corto → «Pasar a cliente») el recorrido NO recoge lo que el
 * cliente ya tenía (borradores viejos, contratos firmados por instalar…):
 * solo cuenta lo creado o tocado desde que empezó esta venta (`desde`, ISO,
 * lo pone el servidor). Desde la ficha del cliente no se filtra nada.
 */
export function filtrarVentaNueva(d: DatosRecorrido, desde: string | null | undefined): DatosRecorrido {
  const t = desde ? Date.parse(desde) : NaN;
  if (!Number.isFinite(t)) return d;
  const despues = (f: string) => Date.parse(f) >= t;
  return {
    ...d,
    propuestas: d.propuestas.filter((p) => despues(p.updated_at)),
    contratos: d.contratos.filter((c) => despues(c.created_at)),
  };
}

/** El `nueva` de la URL como fecha ISO válida, o null (también con `nueva=1`). */
export function desdeVentaNueva(v: string | null | undefined): string | null {
  if (!v || v === "1") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Contratos que siguen «en curso» para el recorrido. */
const CONTRATO_EN_CURSO = new Set(["draft", "pending_data", "pending_signature", "signed"]);
/** Propuestas que todavía se pueden llevar a contrato. */
const PROPUESTA_VIVA = new Set(["draft", "pending_approval", "active", "sent", "accepted"]);

function masReciente<T>(lista: T[], fecha: (x: T) => string): T | undefined {
  return [...lista].sort((a, b) => fecha(b).localeCompare(fecha(a)))[0];
}

export function pasoDeRecorrido(d: DatosRecorrido): PasoRecorrido {
  if (!d.cliente) return { paso: "lead" };

  // 1) Un contrato en curso manda: firma (4) o pago inicial (5).
  const contrato = masReciente(
    d.contratos.filter((c) => CONTRATO_EN_CURSO.has(c.status)),
    (c) => c.created_at,
  );
  if (contrato) {
    if (!contrato.signed_at) {
      const propuesta = masReciente(
        d.propuestas.filter((p) => p.status === "accepted"),
        (p) => p.updated_at,
      );
      return { paso: 4, propuestaId: propuesta?.id ?? null, contratoId: contrato.id };
    }
    if (contrato.pagosALaFirmaPendientes > 0) return { paso: 5, contratoId: contrato.id };
    return { paso: "fin", contratoId: contrato.id };
  }

  // 2) Sin contrato en curso: la propuesta viva más reciente sin contrato.
  const propuesta = masReciente(
    d.propuestas.filter((p) => PROPUESTA_VIVA.has(p.status) && !p.conContrato),
    (p) => p.updated_at,
  );
  if (propuesta) {
    if (propuesta.status === "accepted") {
      return { paso: 4, propuestaId: propuesta.id, contratoId: null };
    }
    if (propuesta.status === "pending_approval") {
      return { paso: 2, propuestaId: propuesta.id, soloLectura: true, motivo: "esperando_aprobacion" };
    }
    if (propuesta.lineas === 0) {
      return { paso: 2, propuestaId: propuesta.id, soloLectura: false };
    }
    // Datos de pago: sin cuenta y con cuotas. Al contado el IBAN es opcional
    // (como en el modal de firma clásico) y se sigue a la firma.
    if (!d.tieneCuentaBancaria && ibanObligatorio(propuesta.plan)) {
      return { paso: 3, propuestaId: propuesta.id };
    }
    return { paso: 4, propuestaId: propuesta.id, contratoId: null };
  }

  // 3) Sin propuesta: datos del cliente, y si están, tarifas.
  if (!d.cliente.datosCompletos) return { paso: 1 };
  return { paso: 2, propuestaId: null, soloLectura: false };
}

/** Número de paso para la barra (lead → 1, fin → 5). */
export function numeroDePaso(p: PasoRecorrido): number {
  if (p.paso === "lead") return 1;
  if (p.paso === "fin") return 5;
  return p.paso;
}
