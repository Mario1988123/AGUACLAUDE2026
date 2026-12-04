/**
 * Una sola confirmación por cliente, dirección y día (Mario, 2026-12-04):
 * si un cliente tiene varias máquinas el mismo día en la MISMA dirección,
 * recibe un único correo y su respuesta (confirmar, cambiar fecha, posponer)
 * vale para todas. En otra dirección se confirma aparte (puede ir otro
 * técnico).
 *
 * La dirección de una visita: la suya (`address_id`); si no tiene, la del
 * equipo; si tampoco, la principal del cliente (clave «principal»).
 *
 * Funciones puras aquí; la lectura en servidor en `grupo-confirmacion-servidor.ts`.
 */
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";

export type VisitaParaGrupo = {
  id: string;
  customer_id: string;
  scheduled_at: string;
  /** Dirección ya resuelta (visita → equipo); null = principal del cliente. */
  direccion_id: string | null;
};

export function claveGrupoConfirmacion(v: Omit<VisitaParaGrupo, "id">): string {
  return `${v.customer_id}|${v.direccion_id ?? "principal"}|${claveDiaMadrid(v.scheduled_at)}`;
}

/**
 * Agrupa las visitas por cliente + dirección + día. El representante es la
 * de hora más temprana (la que lleva el enlace); `ids` incluye todas.
 * Conserva el orden de llegada de los grupos.
 */
export function agruparParaConfirmacion<T extends VisitaParaGrupo>(
  visitas: T[],
): Array<{ representante: T; ids: string[] }> {
  const grupos = new Map<string, { representante: T; ids: string[] }>();
  for (const v of visitas) {
    const k = claveGrupoConfirmacion(v);
    const g = grupos.get(k);
    if (!g) {
      grupos.set(k, { representante: v, ids: [v.id] });
      continue;
    }
    g.ids.push(v.id);
    if (new Date(v.scheduled_at).getTime() < new Date(g.representante.scheduled_at).getTime()) {
      g.representante = v;
    }
  }
  return [...grupos.values()];
}
