import type { SessionClaims } from "@/shared/lib/auth/session";

/**
 * Quién agenda la instalación de una prueba gratuita y le asigna instalador
 * (Mario 2026-11-26): el admin y el director técnico, igual que en
 * /instalaciones (programar y editar). El comercial NO asigna instalador:
 * crea la prueba y al admin le llega el aviso para agendarla.
 */
export function puedeAgendarPrueba(
  session: Pick<SessionClaims, "is_superadmin" | "roles">,
): boolean {
  return (
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("technical_director")
  );
}

/** Roles que reciben el aviso «prueba creada, agéndala». */
export const ROLES_QUE_AGENDAN_PRUEBA = ["company_admin", "technical_director"];

/**
 * Quién firma e instala la prueba (Mario 2026-11-26): el instalador
 * asignado, el admin y el director técnico. El comercial ya no instala por
 * su cuenta: la prueba pasa antes por el agendado del admin.
 */
export function puedeInstalarPrueba(
  session: Pick<SessionClaims, "is_superadmin" | "roles" | "user_id">,
  instaladorAsignado: string | null,
): boolean {
  return puedeAgendarPrueba(session) || (!!instaladorAsignado && instaladorAsignado === session.user_id);
}

/**
 * Id de la prueba si la ruta es exactamente la ficha `/pruebas-gratuitas/<id>`
 * (D1, 2026-12-02). `nueva` y cualquier subruta no cuentan: al técnico puro
 * solo se le abre la ficha de una prueba suya.
 */
export function idPruebaDeRuta(pathname: string): string | null {
  const m = /^\/pruebas-gratuitas\/([0-9a-f-]{36})\/?$/i.exec(pathname);
  return m?.[1] ?? null;
}

/**
 * ¿La prueba es «suya» para el técnico? Asignado en la prueba o como
 * instalador de su orden de instalación (las dos fuentes que mantiene
 * instalacion-prueba.ts).
 */
export function pruebaAsignadaATecnico(
  userId: string,
  asignadoEnPrueba: string | null,
  instaladoresDeLaOrden: Array<string | null>,
): boolean {
  if (asignadoEnPrueba && asignadoEnPrueba === userId) return true;
  return instaladoresDeLaOrden.some((u) => !!u && u === userId);
}
