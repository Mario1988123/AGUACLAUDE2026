/**
 * Lead BLOQUEADO (Mario 2026-12-05): cuando la oficina rechaza un alta a
 * distancia, su lead mínimo queda bloqueado — no se trabaja ni se envía nada
 * desde él — hasta que admin o director lo desbloquee (vuelve a estar
 * disponible para el comercial) o lo borre. Lógica pura (se prueba con vitest).
 */

export const MENSAJE_LEAD_BLOQUEADO =
  "Este lead está bloqueado porque la oficina rechazó su alta a distancia. Pide a administración o a dirección comercial que lo desbloquee.";

export function leadEstaBloqueado(l: { bloqueado_at?: string | null } | null | undefined): boolean {
  return !!l?.bloqueado_at;
}

/** Desbloquean y borran un lead bloqueado: admin y director comercial (como confirmar altas). */
export function puedeGestionarLeadBloqueado(s: { roles: readonly string[]; is_superadmin: boolean }): boolean {
  return s.is_superadmin || s.roles.includes("company_admin") || s.roles.includes("commercial_director");
}

export const CAMBIOS_DESBLOQUEAR = { bloqueado_at: null, bloqueado_motivo: null, bloqueado_por: null } as const;
