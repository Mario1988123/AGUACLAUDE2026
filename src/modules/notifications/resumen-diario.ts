/**
 * Resumen diario por rol (investigación 2026-12-03, D1/A3). Lógica pura.
 *
 * A las 8:00 de Madrid, una notificación (con push) por usuario activo con lo
 * SUYO de hoy. Solo si hay algo que decir: con todo a cero no se manda nada.
 *
 *   · técnico   → visitas e instalaciones de hoy;
 *   · comercial → llamadas de hoy, leads sin tocar, pruebas que terminan,
 *                 propuestas en aprobación resueltas, clientes en riesgo nuevos;
 *   · oficina   → visitas sin técnico (próximos 14 días), visitas vencidas,
 *                 cobros en mano vencidos, cobros por validar, propuestas por
 *                 aprobar, pruebas atascadas.
 *
 * Un usuario con varios roles recibe un solo resumen con todas sus líneas.
 */

export const HORA_RESUMEN_DIARIO = 8;
export const KIND_RESUMEN_DIARIO = "daily.summary";

export type PerfilResumen = "tecnico" | "comercial" | "oficina" | "direccion_tecnica";

const ROLES_TECNICO = ["installer"];
const ROLES_COMERCIAL = ["sales_rep", "telemarketer", "commercial_director", "telemarketing_director"];

export function perfilesDeRoles(roles: string[]): PerfilResumen[] {
  const out = new Set<PerfilResumen>();
  if (roles.some((r) => ROLES_TECNICO.includes(r))) out.add("tecnico");
  if (roles.some((r) => ROLES_COMERCIAL.includes(r))) out.add("comercial");
  if (roles.includes("company_admin")) out.add("oficina");
  if (roles.includes("technical_director") && !out.has("oficina")) out.add("direccion_tecnica");
  return Array.from(out);
}

export interface DatosResumen {
  // Técnico
  visitasHoy?: number;
  instalacionesHoy?: number;
  // Comercial
  llamadasHoy?: number;
  leadsSinTocar?: number;
  pruebasQueTerminan?: number;
  propuestasResueltas?: number;
  clientesRiesgoNuevos?: number;
  // Oficina / dirección técnica
  visitasSinTecnico?: number;
  visitasVencidas?: number;
  cobrosEnManoVencidos?: number;
  cuotasImpagadas?: number;
  cobrosPorValidar?: number;
  propuestasPorAprobar?: number;
  pruebasAtascadas?: number;
}

type Clave = keyof DatosResumen;

/** Orden y texto de cada línea («1 visita» / «3 visitas»). */
const LINEAS: Array<{ clave: Clave; uno: string; varios: (n: number) => string; url: string }> = [
  { clave: "visitasHoy", uno: "1 visita de mantenimiento hoy", varios: (n) => `${n} visitas de mantenimiento hoy`, url: "/mi-dia" },
  { clave: "instalacionesHoy", uno: "1 instalación hoy", varios: (n) => `${n} instalaciones hoy`, url: "/mi-dia" },
  { clave: "llamadasHoy", uno: "1 llamada en la agenda de hoy", varios: (n) => `${n} llamadas en la agenda de hoy`, url: "/agenda" },
  { clave: "leadsSinTocar", uno: "1 lead sin tocar", varios: (n) => `${n} leads sin tocar`, url: "/leads" },
  { clave: "pruebasQueTerminan", uno: "1 prueba gratuita termina en 2 días o menos", varios: (n) => `${n} pruebas gratuitas terminan en 2 días o menos`, url: "/pruebas-gratuitas" },
  { clave: "propuestasResueltas", uno: "1 propuesta tuya aprobada o rechazada", varios: (n) => `${n} propuestas tuyas aprobadas o rechazadas`, url: "/propuestas" },
  { clave: "clientesRiesgoNuevos", uno: "1 cliente tuyo ha entrado en riesgo", varios: (n) => `${n} clientes tuyos han entrado en riesgo`, url: "/clientes/riesgo" },
  { clave: "visitasSinTecnico", uno: "1 visita sin técnico en los próximos 14 días", varios: (n) => `${n} visitas sin técnico en los próximos 14 días`, url: "/mantenimientos" },
  { clave: "visitasVencidas", uno: "1 visita vencida sin cerrar", varios: (n) => `${n} visitas vencidas sin cerrar`, url: "/mantenimientos" },
  { clave: "cobrosEnManoVencidos", uno: "1 cobro en mano vencido", varios: (n) => `${n} cobros en mano vencidos`, url: "/contratos" },
  { clave: "cuotasImpagadas", uno: "1 cuota impagada sin cobrar", varios: (n) => `${n} cuotas impagadas sin cobrar`, url: "/contratos/impagos" },
  { clave: "cobrosPorValidar", uno: "1 cobro por validar", varios: (n) => `${n} cobros por validar`, url: "/wallet" },
  { clave: "propuestasPorAprobar", uno: "1 propuesta por aprobar", varios: (n) => `${n} propuestas por aprobar`, url: "/propuestas" },
  { clave: "pruebasAtascadas", uno: "1 prueba gratuita atascada", varios: (n) => `${n} pruebas gratuitas atascadas`, url: "/pruebas-gratuitas" },
];

export interface ResumenCompuesto {
  title: string;
  body: string;
  action_url: string;
  lineas: string[];
}

/** Compone el resumen; null si no hay nada que decir. */
export function componerResumen(datos: DatosResumen): ResumenCompuesto | null {
  const lineas: string[] = [];
  let url: string | null = null;
  for (const l of LINEAS) {
    const n = datos[l.clave] ?? 0;
    if (!Number.isFinite(n) || n <= 0) continue;
    lineas.push(n === 1 ? l.uno : l.varios(n));
    url ??= l.url;
  }
  if (lineas.length === 0) return null;
  return {
    title: lineas.length === 1 ? `Tu día: ${lineas[0]}` : `Tu día: ${lineas.length} cosas pendientes`,
    body: lineas.join(" · "),
    action_url: url ?? "/dashboard",
    lineas,
  };
}
