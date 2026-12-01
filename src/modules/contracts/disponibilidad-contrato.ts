// Disponibilidad del cliente para instalar lo vendido (contracts.disponibilidad),
// misma forma que la de las pruebas gratuitas (ver
// src/modules/free-trials/disponibilidad.ts). Es una preferencia: ayuda a
// quien agenda, no impide ninguna fecha (sección 17.1 del asistente de venta).
//
// Archivo SIN "use server": lógica pura que usan la acción, la ficha y el asistente.

/** Estados en los que el contrato aún no está firmado (los mismos que CONTRATO_FIRMABLE). */
const SIN_FIRMAR = new Set(["draft", "pending_data", "pending_signature"]);

/** Roles que pueden cambiarla también con el contrato ya firmado (quien agenda o manda). */
const ROLES_DESPUES_DE_FIRMAR = ["company_admin", "commercial_director", "technical_director"];

/**
 * ¿Puede esta persona cambiar la disponibilidad del contrato? Sin firmar,
 * quien ve el contrato (como la preferencia de instalación en lo clásico);
 * firmado o más adelante, solo administración, dirección comercial o técnica.
 */
export function puedeEditarDisponibilidadContrato(d: {
  status: string;
  roles: string[] | null | undefined;
  is_superadmin?: boolean | null;
}): boolean {
  if (d.status === "cancelled") return false;
  if (SIN_FIRMAR.has(d.status)) return true;
  if (d.is_superadmin) return true;
  return (d.roles ?? []).some((r) => ROLES_DESPUES_DE_FIRMAR.includes(r));
}

/**
 * El error de PostgREST/Postgres es el de «esa columna no existe» (migración
 * sin aplicar por un despliegue no atómico). Se trata aparte para avisar sin
 * romper el resto.
 */
export function esColumnaQueFalta(mensaje: string | null | undefined): boolean {
  if (!mensaje) return false;
  return /column .*disponibilidad.* does not exist|could not find the 'disponibilidad' column|disponibilidad.*schema cache/i.test(
    mensaje,
  );
}

export const AVISO_COLUMNA_QUE_FALTA =
  "La disponibilidad no se pudo guardar todavía (falta aplicar una actualización de la base de datos). El resto se ha guardado bien.";
