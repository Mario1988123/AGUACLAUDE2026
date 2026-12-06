/**
 * Aviso al cliente «confirma tu visita» y cambios de fecha (Mario 2026-12-05).
 *
 * - El aviso de 14 días sale también a las visitas «Por confirmar»
 *   (`preprogrammed`) con fecha y técnico: las rutas las dejan así hasta que
 *   confirma el cliente, y antes nunca recibía la petición.
 * - Si la visita cambia de DÍA después de avisar, se reinicia el aviso para
 *   que el cliente lo reciba con la fecha nueva cuando toque.
 * - La ventana del cron ya no es [13 d, 15 d]: una visita movida a menos de
 *   13 días también lo recibe en el próximo cron. No se duplica porque solo
 *   salen las que tienen `customer_reminder_sent_at` vacío.
 *
 * Lógica pura (se prueba con vitest).
 */
import {
  claveDiaMadrid,
  inicioDiaMadridUtc,
  sumarDiasClave,
} from "@/modules/scheduling/fechas-madrid";

/** Estados que reciben la petición de confirmación (la víspera sigue solo para `scheduled`). */
export const ESTADOS_AVISO_CONFIRMACION = ["scheduled", "preprogrammed"] as const;

/** Días antes de la visita en que empieza a salir la petición (como siempre). */
export const DIAS_AVISO_CONFIRMACION = 15;

/**
 * [decide] La petición no sale para visitas de hoy ni de mañana: mañana ya
 * tiene el aviso de la víspera (si está confirmada) y no da tiempo a elegir
 * otra fecha. Desde pasado mañana sí.
 */
export const DIAS_MINIMOS_AVISO_CONFIRMACION = 2;

/** Ventana [desde, hasta] (ISO) de visitas a las que se les pide confirmación. */
export function ventanaAvisoConfirmacion(ahora: Date): { desde: string; hasta: string } {
  const hoy = claveDiaMadrid(ahora);
  return {
    desde: inicioDiaMadridUtc(sumarDiasClave(hoy, DIAS_MINIMOS_AVISO_CONFIRMACION)),
    hasta: new Date(ahora.getTime() + DIAS_AVISO_CONFIRMACION * 86400_000).toISOString(),
  };
}

/** ¿Cambia el día (Madrid) de la visita? Una hora distinta el mismo día no cuenta. */
export function cambiaDiaVisita(antes: string | null | undefined, despues: string | null | undefined): boolean {
  if (!despues) return false;
  if (!antes) return true;
  const a = new Date(antes);
  const d = new Date(despues);
  if (isNaN(a.getTime()) || isNaN(d.getTime())) return false;
  return claveDiaMadrid(a) !== claveDiaMadrid(d);
}

/**
 * Campos que hay que vaciar al mover la visita de día: la petición de
 * confirmación y [decide] también el aviso de la víspera (era de la fecha vieja).
 */
export function reinicioAvisosCliente(
  antes: string | null | undefined,
  despues: string | null | undefined,
): { customer_reminder_sent_at?: null; customer_day_before_sent_at?: null } {
  return cambiaDiaVisita(antes, despues) ? { customer_reminder_sent_at: null, customer_day_before_sent_at: null } : {};
}
