// =============================================================================
// activacion-logica.ts — «Primeros pasos» (H4, 2026-12-04)
//
// A diferencia de `steps-config.ts` (que mide CONFIGURACIÓN: datos fiscales,
// series, categorías…), esta lista mide USO REAL: si la empresa ya ha hecho de
// verdad cada cosa dentro del CRM y cuándo fue la primera vez. Lógica pura
// (sin Supabase) para poder probarla con vitest; las consultas viven en
// `activacion-datos.ts`.
// =============================================================================

export type ClavePasoActivacion =
  | "primer_lead"
  | "primera_prueba"
  | "primera_propuesta"
  | "primer_contrato"
  | "primera_instalacion"
  | "primer_mantenimiento_parte"
  | "primer_cobro"
  | "tecnico_con_avisos";

export interface PasoActivacion {
  clave: ClavePasoActivacion;
  etiqueta: string;
  /** Qué cuenta como hecho, en una frase. */
  descripcion: string;
  /** Dónde se hace (ruta del panel de la empresa). */
  href: string;
  /** Texto del enlace cuando aún no está hecho. */
  accion: string;
}

/** Orden = orden natural del negocio (de captar a cobrar). */
/**
 * Roles que cuentan como «técnico» para el paso de los avisos: instaladores y
 * director técnico (Mario 2026-12-04).
 */
export const ROLES_TECNICO_ACTIVACION: readonly string[] = ["installer", "technical_director"];

export const PASOS_ACTIVACION: readonly PasoActivacion[] = [
  {
    clave: "primer_lead",
    etiqueta: "Primer lead",
    descripcion: "Un contacto potencial dado de alta en el CRM.",
    href: "/leads",
    accion: "Crear un lead",
  },
  {
    clave: "primera_prueba",
    etiqueta: "Primera prueba gratuita",
    descripcion: "Un equipo dejado en prueba a un cliente.",
    href: "/pruebas-gratuitas",
    accion: "Registrar una prueba",
  },
  {
    clave: "primera_propuesta",
    etiqueta: "Primera propuesta",
    descripcion: "Una propuesta comercial hecha desde el CRM.",
    href: "/propuestas/nueva",
    accion: "Hacer una propuesta",
  },
  {
    clave: "primer_contrato",
    etiqueta: "Primer contrato firmado",
    descripcion: "Un contrato con fecha de firma.",
    href: "/contratos",
    accion: "Ver contratos",
  },
  {
    clave: "primera_instalacion",
    etiqueta: "Primera instalación cerrada",
    descripcion: "Una instalación terminada por el técnico.",
    href: "/instalaciones",
    accion: "Ver instalaciones",
  },
  {
    clave: "primer_mantenimiento_parte",
    etiqueta: "Primer mantenimiento cerrado con el parte",
    descripcion: "Un mantenimiento que el técnico empezó y cerró desde el parte (móvil).",
    href: "/mantenimientos",
    accion: "Ver mantenimientos",
  },
  {
    clave: "primer_cobro",
    etiqueta: "Primer cobro registrado",
    descripcion: "Un cobro apuntado en la wallet con su fecha de cobro.",
    href: "/wallet",
    accion: "Ver cobros",
  },
  {
    clave: "tecnico_con_avisos",
    etiqueta: "Un técnico con la app y los avisos",
    descripcion: "Al menos un instalador o director técnico con los avisos activados (app o navegador).",
    href: "/configuracion/notificaciones",
    accion: "Ver avisos del equipo",
  },
] as const;

/** Fecha del primero de cada paso (null = no hecho). `undefined` = no se pudo leer. */
export type FechasActivacion = Partial<Record<ClavePasoActivacion, string | null | undefined>>;

export interface PasoActivacionEstado extends PasoActivacion {
  hecho: boolean;
  /** ISO de la primera vez, si está hecho. */
  fecha: string | null;
  /** true si la consulta falló (se muestra como «sin datos», no como no hecho). */
  sinDatos: boolean;
}

export interface ResumenActivacion {
  pasos: PasoActivacionEstado[];
  hechos: number;
  total: number;
  completa: boolean;
  /** Primer paso pendiente (el que se sugiere hacer ahora), o null. */
  siguiente: PasoActivacionEstado | null;
}

export function resumirActivacion(fechas: FechasActivacion): ResumenActivacion {
  const pasos: PasoActivacionEstado[] = PASOS_ACTIVACION.map((p) => {
    const v = fechas[p.clave];
    const sinDatos = v === undefined;
    const fecha = typeof v === "string" && v ? v : null;
    return { ...p, hecho: fecha !== null, fecha, sinDatos };
  });
  const hechos = pasos.filter((p) => p.hecho).length;
  return {
    pasos,
    hechos,
    total: pasos.length,
    completa: hechos === pasos.length,
    siguiente: pasos.find((p) => !p.hecho && !p.sinDatos) ?? null,
  };
}

/** De varias fechas candidatas (p. ej. push nativo y web), la más antigua. */
export function fechaMasAntigua(...fechas: Array<string | null | undefined>): string | null {
  let min: string | null = null;
  let minMs = Infinity;
  for (const f of fechas) {
    if (!f) continue;
    const ms = Date.parse(f);
    if (Number.isNaN(ms)) continue;
    if (ms < minMs) {
      minMs = ms;
      min = f;
    }
  }
  return min;
}

/**
 * Si TODAS las fuentes fallaron → undefined (sin datos); si alguna respondió,
 * la más antigua de las que respondieron (o null si ninguna tiene fila).
 */
export function combinarFuentes(...fuentes: Array<string | null | undefined>): string | null | undefined {
  if (fuentes.length > 0 && fuentes.every((f) => f === undefined)) return undefined;
  return fechaMasAntigua(...fuentes);
}

/** Clave en `company_onboarding_steps` con la que el admin oculta la lista ya completa. */
export const CLAVE_ACTIVACION_OCULTA = "activacion_oculta";

/** La tarjeta del admin solo se puede ocultar (y solo se oculta) cuando está completa. */
export function mostrarTarjetaActivacion(resumen: ResumenActivacion, ocultada: boolean): boolean {
  if (!resumen.completa) return true;
  return !ocultada;
}

/** «12 nov 2026» en hora de Madrid. */
export function fechaCorta(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Madrid",
  });
}
