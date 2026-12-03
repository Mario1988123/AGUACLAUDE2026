import { describe, expect, it } from "vitest";
import { MODULES } from "@/shared/lib/modules";
import {
  ENTRADAS_MENU_COMERCIAL,
  entradaActiva,
  entradasMenuComercial,
  menuCompletoComercial,
  usaMenuComercial,
} from "./menu-comercial";

const TODAS = MODULES.map((m) => m.key);
const claves = (xs: Array<{ clave: string }>) => xs.map((x) => x.clave);

describe("ENTRADAS_MENU_COMERCIAL", () => {
  it("orden del prototipo, sin «Base de datos»", () => {
    expect(ENTRADAS_MENU_COMERCIAL.map((e) => e.etiqueta)).toEqual([
      "Nuevo contrato",
      "Mis datos",
      "Mis referidos",
      "Mi calendario",
      "Mis mensajes",
      "Mi caja",
      "Mi panel",
      "Ajustes",
    ]);
  });

  it("cada módulo existe en el catálogo y, salvo Nuevo contrato, lleva a su misma ruta", () => {
    for (const e of ENTRADAS_MENU_COMERCIAL) {
      if (e.modulo === null) continue;
      const m = MODULES.find((x) => x.key === e.modulo);
      expect(m, e.modulo).toBeDefined();
      if (e.clave !== "nuevo") expect(e.href).toBe(m!.href);
    }
    expect(ENTRADAS_MENU_COMERCIAL[0]!.href).toBe("/asistente/alta");
  });
});

describe("usaMenuComercial", () => {
  it("comercial, teleoperador, admin y directores sí (decisión 01-12)", () => {
    expect(usaMenuComercial(["sales_rep"])).toBe(true);
    expect(usaMenuComercial(["sales_rep", "installer"])).toBe(true);
    expect(usaMenuComercial(["telemarketer"])).toBe(true);
    expect(usaMenuComercial(["company_admin"])).toBe(true);
    expect(usaMenuComercial(["commercial_director", "sales_rep"])).toBe(true);
    expect(usaMenuComercial(["technical_director"])).toBe(true);
  });

  it("técnico puro y sin roles no", () => {
    expect(usaMenuComercial(["installer"])).toBe(false);
    expect(usaMenuComercial([])).toBe(false);
  });
});

describe("entradasMenuComercial", () => {
  const comercial = { roles: ["sales_rep"], modulosActivos: TODAS };

  it("comercial con todo activo ve las 8", () => {
    expect(claves(entradasMenuComercial(comercial))).toEqual([
      "nuevo",
      "datos",
      "referidos",
      "calendario",
      "mensajes",
      "caja",
      "panel",
      "ajustes",
    ]);
  });

  it("cada entrada desaparece con su módulo apagado en la empresa (las de bloques no fijos)", () => {
    for (const [modulo, clave] of [
      ["contracts", "nuevo"],
      ["customers", "datos"],
      ["referrals", "referidos"],
      ["wallet", "caja"],
    ] as const) {
      const r = claves(
        entradasMenuComercial({ ...comercial, modulosActivos: TODAS.filter((k) => k !== modulo) }),
      );
      expect(r).not.toContain(clave);
      expect(r).toHaveLength(7);
    }
  });

  it("cada entrada con módulo desaparece si el admin se lo quita al usuario", () => {
    for (const e of ENTRADAS_MENU_COMERCIAL) {
      if (e.modulo === null) continue;
      const r = claves(entradasMenuComercial({ ...comercial, overrides: { [e.modulo]: false } }));
      expect(r).not.toContain(e.clave);
      expect(r).toHaveLength(7);
    }
  });

  it("Inicio y Personal (agenda, chat, puntos) no dependen de company_modules, como en el sidebar", () => {
    expect(claves(entradasMenuComercial({ roles: ["sales_rep"], modulosActivos: [] }))).toEqual([
      "calendario",
      "mensajes",
      "panel",
      "ajustes",
    ]);
  });

  it("respeta los roles del menú actual (teleoperador no ve clientes, contratos ni caja)", () => {
    expect(claves(entradasMenuComercial({ roles: ["telemarketer"], modulosActivos: TODAS }))).toEqual([
      "calendario",
      "mensajes",
      "panel",
      "ajustes",
    ]);
  });

  it("override true da acceso aunque el módulo esté apagado", () => {
    const r = entradasMenuComercial({ roles: ["sales_rep"], modulosActivos: [], overrides: { wallet: true } });
    expect(claves(r)).toContain("caja");
  });
});

describe("entradaActiva", () => {
  it("ruta exacta o subruta; no por prefijo suelto", () => {
    expect(entradaActiva("/clientes", "/clientes")).toBe(true);
    expect(entradaActiva("/clientes", "/clientes/abc")).toBe(true);
    expect(entradaActiva("/chat", "/chatarra")).toBe(false);
  });
});

describe("menuCompletoComercial («Más»)", () => {
  // Copia literal del filtro que tenía el sidebar (hasta 7160248).
  function sidebarAntiguo(roles: string[], activos: string[], ov: Record<string, boolean>) {
    const ALWAYS_ON_GROUPS = new Set(["main", "personal", "system"]);
    return MODULES.filter((m) => {
      const o = ov?.[m.key];
      if (o === false) return false;
      if (o === true) return true;
      if (!ALWAYS_ON_GROUPS.has(m.group) && !activos.includes(m.key)) return false;
      if (m.rolesAllowed && m.rolesAllowed.length > 0) return m.rolesAllowed.some((r) => roles.includes(r));
      return true;
    });
  }

  it("exactamente los módulos del sidebar para el mismo contexto", () => {
    for (const roles of [["sales_rep"], ["sales_rep", "installer"], ["sales_rep", "telemarketer"]])
      for (const activos of [[], TODAS, TODAS.filter((_, i) => i % 2 === 0)])
        for (const ov of [{}, { leads: false, invoicing: true }, { contracts: false }] as Record<string, boolean>[]) {
          expect(menuCompletoComercial({ roles, modulosActivos: activos, overrides: ov })).toEqual(
            sidebarAntiguo(roles, activos, ov),
          );
        }
  });

  it("incluye Leads, Propuestas, Contratos y Pruebas para el comercial con todo activo", () => {
    const k = menuCompletoComercial({ roles: ["sales_rep"], modulosActivos: TODAS }).map((m) => m.key);
    for (const x of ["leads", "proposals", "contracts", "free_trials"]) expect(k).toContain(x);
  });
});

describe("quien además instala (M3)", () => {
  const admin = { roles: ["company_admin"], modulosActivos: TODAS };

  it("sin trabajos de campo, el menú de siempre", () => {
    expect(claves(entradasMenuComercial(admin))).not.toContain("midia");
  });

  it("con trabajos de campo: «Mi día» y «Mi furgoneta» tras «Nuevo contrato»", () => {
    const r = claves(entradasMenuComercial(admin, { instala: true }));
    expect(r.slice(0, 3)).toEqual(["nuevo", "midia", "furgoneta"]);
  });

  it("un override false del admin las sigue quitando", () => {
    const r = claves(entradasMenuComercial({ ...admin, overrides: { my_van: false } }, { instala: true }));
    expect(r).toContain("midia");
    expect(r).not.toContain("furgoneta");
  });
});
