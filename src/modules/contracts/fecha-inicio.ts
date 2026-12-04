// Fecha de inicio acordada del contrato (contracts.fecha_inicio_acordada).
//
// La pone el comercial al firmar: por defecto el día de la firma, pero puede
// cambiarla (p. ej. firma el 28 y, como gesto comercial, pone el día 1).
// La facturación se hace fuera del CRM y aquí no se generan cobros. Desde la
// fase 0 de instalaciones (respuesta 1 de Mario, 2026-12-02) SÍ manda en la
// activación: al cerrar la instalación, service_start_date = esta fecha
// (aunque sea anterior al día de instalación; si es futura, el contrato se
// queda firmado y lo activa el cron ese día). Ver `fechaInicioServicioAlInstalar`.
// billing_starts_at (frena el cron de cuotas) sigue sin leerla.
//
// Archivo SIN "use server": lógica pura que usan la acción, la ficha, el
// asistente y el asistente clásico.

import { puedeEditarDisponibilidadContrato } from "./disponibilidad-contrato";

/**
 * Mismos permisos que la disponibilidad: sin firmar, quien ve el contrato;
 * firmado, solo administración o dirección comercial/técnica; cancelado, nadie.
 */
export const puedeEditarFechaInicioContrato = puedeEditarDisponibilidadContrato;

const MESES = [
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

/** Último día del mes que aún cuenta como «primera quincena» (regla recomendada). */
export const DIA_CORTE_PRORRATA = 15;

const RE_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** «AAAA-MM-DD» de un día que existe en el calendario; si no, null. */
export function leerFechaInicio(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const m = RE_FECHA.exec(valor.slice(0, 10));
  if (!m) return null;
  const anyo = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (anyo < 2000 || anyo > 2100 || mes < 1 || mes > 12) return null;
  if (dia < 1 || dia > diasDelMes(anyo, mes)) return null;
  return valor.slice(0, 10);
}

function diasDelMes(anyo: number, mes: number): number {
  // Día 0 del mes siguiente = último día de este (en UTC, sin husos).
  return new Date(Date.UTC(anyo, mes, 0)).getUTCDate();
}

export type ModoSugerencia = "mes_completo" | "proporcional" | "mes_siguiente";

export type SugerenciaFechaInicio = {
  modo: ModoSugerencia;
  /** Día del mes en que empieza (1–31). */
  dia: number;
  /** Días que se cobrarían del primer mes (del día de inicio al último, ambos incluidos); 0 si empieza el mes siguiente. */
  diasCobrados: number;
  /** Días que tiene el mes de inicio. */
  diasDelMes: number;
  /** Mes (1–12) y año desde el que se recomienda la primera cuota. */
  mesCuota: number;
  anyoCuota: number;
  /** Frase lista para enseñar: «Empieza el 3: se recomienda…». */
  texto: string;
};

function nombreMes(mes: number, anyo: number, anyoReferencia: number): string {
  const nombre = MESES[mes - 1]!;
  return anyo === anyoReferencia ? nombre : `${nombre} de ${anyo}`;
}

/**
 * Sugerencia (NO se impone ni genera cobros) para la primera cuota según la
 * fecha de inicio:
 *  - día 1: el mes se cobra completo;
 *  - del 2 al 15: parte proporcional del mes (días del inicio a fin de mes);
 *  - después del 15: la cuota empieza el mes siguiente.
 * Devuelve null si la fecha no es válida.
 */
export function sugerenciaFechaInicio(fecha: string | null | undefined): SugerenciaFechaInicio | null {
  const f = leerFechaInicio(fecha);
  if (!f) return null;
  const anyo = Number(f.slice(0, 4));
  const mes = Number(f.slice(5, 7));
  const dia = Number(f.slice(8, 10));
  const total = diasDelMes(anyo, mes);

  if (dia === 1) {
    return {
      modo: "mes_completo",
      dia,
      diasCobrados: total,
      diasDelMes: total,
      mesCuota: mes,
      anyoCuota: anyo,
      texto: `Empieza el 1: se recomienda cobrar ${MESES[mes - 1]} completo.`,
    };
  }
  if (dia <= DIA_CORTE_PRORRATA) {
    const dias = total - dia + 1;
    return {
      modo: "proporcional",
      dia,
      diasCobrados: dias,
      diasDelMes: total,
      mesCuota: mes,
      anyoCuota: anyo,
      texto: `Empieza el ${dia}: se recomienda cobrar la parte proporcional de ${MESES[mes - 1]} (${dias} ${dias === 1 ? "día" : "días"}).`,
    };
  }
  const mesSig = mes === 12 ? 1 : mes + 1;
  const anyoSig = mes === 12 ? anyo + 1 : anyo;
  return {
    modo: "mes_siguiente",
    dia,
    diasCobrados: 0,
    diasDelMes: total,
    mesCuota: mesSig,
    anyoCuota: anyoSig,
    texto: `Empieza el ${dia}: se recomienda empezar la cuota en ${nombreMes(mesSig, anyoSig, anyo)}.`,
  };
}

/** «3 de diciembre de 2026» (sin husos: la fecha es un día, no un instante). */
export function fechaInicioLarga(fecha: string | null | undefined): string {
  const f = leerFechaInicio(fecha);
  if (!f) return "—";
  return `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]} de ${f.slice(0, 4)}`;
}

/**
 * Valor a guardar al firmar en el asistente: la fecha elegida si es válida y
 * distinta de la que ya tiene el contrato; null si no hay nada que escribir.
 */
export function fechaInicioAGuardar(elegida: string | null, guardada: string | null): string | null {
  const f = leerFechaInicio(elegida);
  if (!f) return null;
  return f === leerFechaInicio(guardada) ? null : f;
}

/** Error de PostgREST/Postgres de «la columna fecha_inicio_acordada no existe» (migración sin aplicar). */
export function esColumnaFechaInicioQueFalta(mensaje: string | null | undefined): boolean {
  if (!mensaje) return false;
  return /column .*fecha_inicio_acordada.* does not exist|could not find the 'fecha_inicio_acordada' column|fecha_inicio_acordada.*schema cache/i.test(
    mensaje,
  );
}

export const AVISO_PRIMERA_CUOTA_SIN_COLUMNA =
  "La elección del mes de la primera cuota no se pudo guardar (falta aplicar una actualización de la base de datos).";

export const AVISO_FECHA_INICIO_SIN_COLUMNA =
  "La fecha de inicio no se pudo guardar todavía (falta aplicar una actualización de la base de datos). El resto se ha guardado bien.";

/**
 * Fecha de inicio del servicio al cerrar la instalación (respuesta 1 de Mario,
 * 2026-12-02): la fecha acordada por el comercial MANDA, también sobre la que
 * se pase al cerrar; sin acordada, la indicada o el día de hoy (lo de antes).
 * `activarYa` = false si la fecha es futura: el contrato se queda firmado y
 * lo activa el cron diario al llegar el día.
 */
export function fechaInicioServicioAlInstalar(p: {
  acordada: string | null | undefined;
  indicada: string | null | undefined;
  hoy: string;
}): { fecha: string; activarYa: boolean; origen: "acordada" | "indicada" | "hoy" } {
  const acordada = leerFechaInicio(p.acordada);
  const indicada = leerFechaInicio(p.indicada);
  const fecha = acordada ?? indicada ?? p.hoy;
  return {
    fecha,
    activarYa: fecha <= p.hoy,
    origen: acordada ? "acordada" : indicada ? "indicada" : "hoy",
  };
}
