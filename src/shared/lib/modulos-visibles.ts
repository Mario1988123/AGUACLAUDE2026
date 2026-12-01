// =============================================================================
// modulos-visibles.ts
// Filtro puro «¿este usuario ve este módulo en el menú?». Antes estaba copiado
// a mano en sidebar.tsx y en (tenant)/layout.tsx (pool del BottomNav); ahora
// lo usan los dos y el menú del comercial del asistente (fase 13). La paridad
// con las dos copias antiguas está demostrada en modulos-visibles.test.ts.
// =============================================================================

import { SIDEBAR_GROUPS, type ModuleEntry, type SidebarGroupDef } from "./modules";

/**
 * Bloques siempre visibles para cualquier rol (sin depender de
 * company_modules activos): Inicio, Personal y Sistema. El control fino de
 * «módulo apagado» lo aplican los guards de página (assertModuleActive).
 */
export const GRUPOS_SIEMPRE_ACTIVOS: ReadonlySet<ModuleEntry["group"]> = new Set<
  ModuleEntry["group"]
>(["main", "personal", "system"]);

export interface ContextoModulos {
  /** Roles del usuario en la empresa. */
  roles: string[];
  /** Superadmin: pasa el filtro de roles (no el de módulos apagados). */
  esSuperadmin?: boolean;
  /** Claves de company_modules activas para la empresa. */
  modulosActivos: string[];
  /** Overrides del admin para este usuario: true fuerza acceso, false lo niega. */
  overrides?: Record<string, boolean> | null;
}

/** ¿Ve el usuario este módulo? Mismo orden de reglas que el sidebar de siempre. */
export function moduloVisible(
  m: Pick<ModuleEntry, "key" | "group" | "rolesAllowed">,
  ctx: ContextoModulos,
): boolean {
  // Override del admin para este usuario: precedencia absoluta.
  const ov = ctx.overrides?.[m.key];
  if (ov === false) return false;
  if (ov === true) return true;
  if (!GRUPOS_SIEMPRE_ACTIVOS.has(m.group) && !ctx.modulosActivos.includes(m.key)) return false;
  if (m.rolesAllowed && m.rolesAllowed.length > 0) {
    return Boolean(ctx.esSuperadmin) || m.rolesAllowed.some((r) => ctx.roles.includes(r));
  }
  return true;
}

/** Los módulos visibles, en el mismo orden en que llegan. */
export function modulosVisibles<T extends Pick<ModuleEntry, "key" | "group" | "rolesAllowed">>(
  modulos: readonly T[],
  ctx: ContextoModulos,
): T[] {
  return modulos.filter((m) => moduloVisible(m, ctx));
}

/**
 * Agrupa por bloque en el orden de SIDEBAR_GROUPS y quita los bloques vacíos
 * (lo mismo que hace el sidebar). Lo usa el «Más» del menú del comercial.
 */
export function agruparPorBloque<T extends Pick<ModuleEntry, "group">>(
  modulos: readonly T[],
  grupos: readonly SidebarGroupDef[] = SIDEBAR_GROUPS,
): Array<{ key: ModuleEntry["group"]; label: string; items: T[] }> {
  return grupos
    .map((g) => ({ key: g.key, label: g.label, items: modulos.filter((m) => m.group === g.key) }))
    .filter((g) => g.items.length > 0);
}
