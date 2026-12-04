/**
 * Leads perdidos (Mario 2026-12-04): NO se borran nunca. El comercial deja de
 * verlos (ni en el listado ni abriendo la ficha) y el admin y los directores
 * los siguen viendo. No se desasignan: el embudo y las comisiones necesitan
 * saber quién lo llevaba. Lógica pura.
 */

export const ESTADOS_LEAD_PERDIDO = ["lost", "expired"] as const;

const ROLES_VEN_PERDIDOS = [
  "company_admin",
  "commercial_director",
  "technical_director",
  "telemarketing_director",
];

export function esLeadPerdido(status: string | null | undefined): boolean {
  return !!status && (ESTADOS_LEAD_PERDIDO as readonly string[]).includes(status);
}

export function veLeadsPerdidos(s: { is_superadmin: boolean; roles: string[] }): boolean {
  return s.is_superadmin || s.roles.some((r) => ROLES_VEN_PERDIDOS.includes(r));
}

/** ¿Hay que ocultarle este lead a este usuario? */
export function ocultarLeadPerdido(
  status: string | null | undefined,
  s: { is_superadmin: boolean; roles: string[] },
): boolean {
  return esLeadPerdido(status) && !veLeadsPerdidos(s);
}
