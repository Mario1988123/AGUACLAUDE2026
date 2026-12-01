import { describe, expect, it } from "vitest";
import { MODULES, type ModuleEntry } from "./modules";
import { moduloVisible, modulosVisibles } from "./modulos-visibles";

// ---------------------------------------------------------------------------
// Copias LITERALES de los dos filtros antiguos (antes de la fase 13), para la
// prueba de paridad. No tocar: son la referencia de «lo de siempre».
// ---------------------------------------------------------------------------

/** src/shared/components/sidebar.tsx (hasta 7160248). */
function filtroSidebarAntiguo(
  userRoles: string[],
  isSuperadmin: boolean,
  activeModuleKeys: string[],
  moduleOverrides: Record<string, boolean> | undefined,
): ModuleEntry[] {
  const ALWAYS_ON_GROUPS = new Set<ModuleEntry["group"]>(["main", "personal", "system"]);
  return MODULES.filter((m) => {
    const ov = moduleOverrides?.[m.key];
    if (ov === false) return false;
    if (ov === true) return true;
    if (!ALWAYS_ON_GROUPS.has(m.group) && !activeModuleKeys.includes(m.key)) return false;
    if (m.rolesAllowed && m.rolesAllowed.length > 0) {
      return isSuperadmin || m.rolesAllowed.some((r) => userRoles.includes(r));
    }
    return true;
  });
}

/** src/app/(tenant)/layout.tsx, pool del BottomNav (hasta 7160248). */
function filtroLayoutAntiguo(
  roles: string[],
  activeModuleKeys: string[],
  moduleOverrides: Record<string, boolean>,
) {
  const ALWAYS_ON_GROUPS = new Set<string>(["main", "personal", "system"]);
  return MODULES.filter((m) => {
    const ov = moduleOverrides?.[m.key];
    if (ov === false) return false;
    if (ov === true) return true;
    if (!ALWAYS_ON_GROUPS.has(m.group) && !activeModuleKeys.includes(m.key)) return false;
    if (m.rolesAllowed && m.rolesAllowed.length > 0) {
      return m.rolesAllowed.some((r) => roles.includes(r));
    }
    return true;
  }).map((m) => ({ key: m.key, label: m.label, icon: m.icon, href: m.href }));
}

// ---------------------------------------------------------------------------
// Casos: todas las combinaciones de roles × módulos activos × overrides.
// ---------------------------------------------------------------------------

const ROLES: string[][] = [
  [],
  ["company_admin"],
  ["technical_director"],
  ["commercial_director"],
  ["telemarketing_director"],
  ["sales_rep"],
  ["telemarketer"],
  ["installer"],
  ["installer", "sales_rep"],
  ["sales_rep", "telemarketer"],
  ["rol_inventado"],
];

const TODAS = MODULES.map((m) => m.key);
const ACTIVOS: string[][] = [
  [],
  TODAS,
  TODAS.filter((_, i) => i % 2 === 0),
  TODAS.filter((_, i) => i % 3 === 1),
  ["customers", "referrals", "wallet", "contracts"],
];

const OVERRIDES: Array<Record<string, boolean> | undefined> = [
  undefined,
  {},
  { customers: false, chat: false },
  { invoicing: true, settings: true, wallet: true },
  Object.fromEntries(TODAS.map((k, i) => [k, i % 2 === 0])),
  { inexistente: true },
];

const claves = (xs: Array<{ key: string }>) => xs.map((x) => x.key);

describe("modulosVisibles: paridad con los filtros antiguos", () => {
  it("idéntico al del sidebar en todas las combinaciones (también superadmin)", () => {
    let casos = 0;
    for (const roles of ROLES)
      for (const activos of ACTIVOS)
        for (const ov of OVERRIDES)
          for (const sa of [false, true]) {
            const antes = filtroSidebarAntiguo(roles, sa, activos, ov);
            const ahora = modulosVisibles(MODULES, {
              roles,
              esSuperadmin: sa,
              modulosActivos: activos,
              overrides: ov,
            });
            // Mismos objetos y mismo orden.
            expect(ahora).toEqual(antes);
            casos++;
          }
    expect(casos).toBe(ROLES.length * ACTIVOS.length * OVERRIDES.length * 2);
  });

  it("idéntico al pool del BottomNav del layout en todas las combinaciones", () => {
    for (const roles of ROLES)
      for (const activos of ACTIVOS)
        for (const ov of OVERRIDES) {
          const antes = filtroLayoutAntiguo(roles, activos, ov ?? {});
          const ahora = modulosVisibles(MODULES, {
            roles,
            modulosActivos: activos,
            overrides: ov ?? {},
          }).map((m) => ({ key: m.key, label: m.label, icon: m.icon, href: m.href }));
          expect(ahora).toEqual(antes);
        }
  });
});

describe("moduloVisible: reglas", () => {
  const wallet = MODULES.find((m) => m.key === "wallet")!;
  const chat = MODULES.find((m) => m.key === "chat")!;

  it("override false gana a todo; override true también", () => {
    expect(moduloVisible(wallet, { roles: ["company_admin"], modulosActivos: ["wallet"], overrides: { wallet: false } })).toBe(false);
    expect(moduloVisible(wallet, { roles: ["installer"], modulosActivos: [], overrides: { wallet: true } })).toBe(true);
  });

  it("módulo de un bloque no fijo apagado en la empresa → oculto", () => {
    expect(moduloVisible(wallet, { roles: ["sales_rep"], modulosActivos: [] })).toBe(false);
    expect(claves(modulosVisibles([wallet], { roles: ["sales_rep"], modulosActivos: ["wallet"] }))).toEqual(["wallet"]);
  });

  it("bloque Personal siempre activo (chat) aunque no esté en company_modules", () => {
    expect(moduloVisible(chat, { roles: ["installer"], modulosActivos: [] })).toBe(true);
  });

  it("rol no permitido → oculto, salvo superadmin", () => {
    expect(moduloVisible(wallet, { roles: ["installer"], modulosActivos: ["wallet"] })).toBe(false);
    expect(moduloVisible(wallet, { roles: [], esSuperadmin: true, modulosActivos: ["wallet"] })).toBe(true);
  });
});
