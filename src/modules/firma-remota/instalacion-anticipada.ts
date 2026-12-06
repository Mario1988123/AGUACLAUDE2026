/**
 * Instalar dentro del plazo de desistimiento (Mario 2026-12-05).
 *
 * Un contrato FIRMADO A DISTANCIA da al cliente 14 días naturales para
 * desistir. Si al firmar NO marcó la solicitud expresa de inicio (art. 98.8
 * TRLGDCU), no se instala (ni se programa ni se cierra la instalación) dentro
 * de ese plazo salvo que un admin o director confirme que el cliente lo ha
 * pedido expresamente; la confirmación queda como evento en la pista de la
 * firma. Los contratos que no vienen de la firma a distancia no cambian.
 *
 * Lógica pura (se prueba con vitest).
 */
import { madridDateKey } from "@/shared/lib/format-date";
import { sumarDiasClave } from "@/modules/scheduling/fechas-madrid";

export const DIAS_DESISTIMIENTO = 14;

/** Tipo del evento de firma que deja constancia de la confirmación. */
export const EVENTO_INSTALACION_ANTICIPADA = "instalacion_anticipada_confirmada";

/**
 * Último día del plazo (Madrid, AAAA-MM-DD). [decide] Se cuenta desde el día
 * siguiente a la firma: firmado el 1, el plazo acaba el 15 a medianoche, así
 * que instalar el 15 todavía está DENTRO.
 */
export function finPlazoDesistimiento(firmadoAt: string | Date): string {
  return sumarDiasClave(madridDateKey(firmadoAt), DIAS_DESISTIMIENTO);
}

export interface DatosInstalacionAnticipada {
  /** Fecha de la firma a distancia (null = el contrato no se firmó a distancia). */
  firmadoAt: string | null;
  /** Casilla de solicitud expresa marcada por el cliente al firmar. */
  solicitada: boolean;
  /** Ya hay un evento de confirmación de admin/director. */
  confirmada: boolean;
}

export type ResultadoInstalacionAnticipada =
  | { bloquea: false }
  | { bloquea: true; firmadoAt: string; finPlazo: string };

/** ¿Hay que parar (programar/cerrar) una instalación en `fecha`? */
export function evaluarInstalacionAnticipada(
  datos: DatosInstalacionAnticipada,
  fecha: string | Date | null,
): ResultadoInstalacionAnticipada {
  if (!datos.firmadoAt || !fecha) return { bloquea: false };
  if (datos.solicitada || datos.confirmada) return { bloquea: false };
  const fin = finPlazoDesistimiento(datos.firmadoAt);
  if (madridDateKey(fecha) > fin) return { bloquea: false };
  return { bloquea: true, firmadoAt: datos.firmadoAt, finPlazo: fin };
}

/** Confirman la instalación anticipada: admin, director comercial y director técnico. [decide] */
export function puedeConfirmarInstalacionAnticipada(s: { roles: readonly string[]; is_superadmin: boolean }): boolean {
  return (
    s.is_superadmin ||
    s.roles.includes("company_admin") ||
    s.roles.includes("commercial_director") ||
    s.roles.includes("technical_director")
  );
}

function fechaCorta(clave: string): string {
  const [a, m, d] = clave.split("-").map(Number);
  return new Date(Date.UTC(a!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("es-ES", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
  });
}

/** Mensaje claro para quien intenta programar o cerrar. */
export function mensajeInstalacionAnticipada(r: { firmadoAt: string; finPlazo: string }, puedeConfirmar: boolean): string {
  const base =
    `Este contrato se firmó a distancia el ${fechaCorta(madridDateKey(r.firmadoAt))} y el cliente NO pidió ` +
    `que se instalara durante el plazo de desistimiento (hasta el ${fechaCorta(r.finPlazo)} incluido).`;
  return puedeConfirmar
    ? `${base} Si el cliente lo ha pedido expresamente, confírmalo en la ficha del contrato (tarjeta «Firma a distancia») y vuelve a intentarlo, o elige una fecha posterior.`
    : `${base} Solo un admin o director puede confirmar que el cliente lo ha pedido expresamente; hasta entonces no se puede instalar en esa fecha.`;
}
