import { describe, expect, it } from "vitest";
import { MODULES } from "@/shared/lib/modules";
import { modulosVisibles } from "@/shared/lib/modulos-visibles";
import { usaMenuComercial } from "@/modules/asistente/menu-comercial";
import {
  ENTRADAS_MENU_TECNICO,
  entradasMenuTecnico,
  menuCompletoTecnico,
  menuTactilDe,
  usaMenuTecnico,
} from "./menu-tecnico";

const TODAS = MODULES.map((m) => m.key);
const TECNICO = { roles: ["installer"], modulosActivos: TODAS, overrides: {} };

describe("entradas del menú del técnico", () => {
  it("cada entrada existe en el catálogo con la misma ruta", () => {
    for (const e of ENTRADAS_MENU_TECNICO) {
      const m = MODULES.find((x) => x.key === e.modulo);
      expect(m, e.modulo).toBeTruthy();
      expect(m!.href).toBe(e.href);
    }
  });

  it("el técnico con todo encendido ve las 8, en orden", () => {
    expect(entradasMenuTecnico(TECNICO).map((e) => e.href)).toEqual([
      "/mi-dia",
      "/agenda",
      "/instalaciones",
      "/mantenimientos",
      "/mi-furgoneta",
      "/clientes",
      "/fichajes",
      "/chat",
    ]);
  });

  it("el módulo apagado en la empresa quita la entrada (los de bloques siempre activos no)", () => {
    const sinNada = entradasMenuTecnico({ ...TECNICO, modulosActivos: [] }).map((e) => e.modulo);
    // my_day y my_van van en «main», time_tracking y chat en «personal»: siempre activos.
    expect(sinNada).toEqual(
      ENTRADAS_MENU_TECNICO.map((e) => e.modulo).filter((k) => {
        const m = MODULES.find((x) => x.key === k)!;
        return m.group === "main" || m.group === "personal";
      }),
    );
    const sinMant = entradasMenuTecnico({ ...TECNICO, modulosActivos: TODAS.filter((k) => k !== "maintenance") });
    expect(sinMant.map((e) => e.modulo)).not.toContain("maintenance");
  });

  it("el override del usuario manda: false la quita aunque esté activo", () => {
    const r = entradasMenuTecnico({ ...TECNICO, overrides: { chat: false, my_van: false } }).map((e) => e.modulo);
    expect(r).not.toContain("chat");
    expect(r).not.toContain("my_van");
    expect(r).toHaveLength(6);
  });

  it("respeta los roles como el sidebar: cada entrada sale solo si el sidebar la enseña", () => {
    for (const ctx of [
      TECNICO,
      { roles: ["installer"], modulosActivos: ["installations"], overrides: { customers: false } },
      { roles: ["sales_rep"], modulosActivos: TODAS, overrides: {} },
    ]) {
      const sidebar = new Set(modulosVisibles(MODULES, ctx).map((m) => m.key));
      for (const e of entradasMenuTecnico(ctx)) expect(sidebar.has(e.modulo), e.modulo).toBe(true);
    }
    // my_van es solo de installer: un comercial no la vería.
    expect(entradasMenuTecnico({ roles: ["sales_rep"], modulosActivos: TODAS, overrides: {} }).map((e) => e.modulo)).not.toContain("my_van");
  });

  it("el guard del técnico puro de (tenant)/layout.tsx no bloquea ninguna entrada", () => {
    // Misma búsqueda que el guard: primer módulo cuya ruta casa con el pathname.
    for (const e of ENTRADAS_MENU_TECNICO) {
      const matched = MODULES.find(
        (m) => m.href !== "/" && (e.href === m.href || e.href.startsWith(`${m.href}/`)),
      );
      const roles = matched?.rolesAllowed ?? [];
      expect(roles.length === 0 || roles.includes("installer"), e.href).toBe(true);
    }
  });

  it("«Más» son exactamente los módulos del sidebar", () => {
    expect(menuCompletoTecnico(TECNICO)).toEqual(modulosVisibles(MODULES, TECNICO));
  });
});

describe("a quién se le pone", () => {
  const casos: Array<[string[], boolean]> = [
    [["installer"], true],
    [["installer", "installer"], true],
    [["installer", "sales_rep"], false],
    [["installer", "company_admin"], false],
    [["installer", "technical_director"], false],
    [["sales_rep"], false],
    [["company_admin"], false],
    [[], false],
  ];
  for (const [roles, esperado] of casos) {
    it(`${JSON.stringify(roles)} → ${esperado}`, () => {
      expect(usaMenuTecnico(roles)).toBe(esperado);
      // Nunca los dos menús.
      if (usaMenuTecnico(roles)) expect(usaMenuComercial(roles)).toBe(false);
    });
  }
});

describe("menuTactilDe: qué menú se monta", () => {
  it("sin «Visión apps» no hay menú táctil para nadie (marco de siempre)", () => {
    for (const roles of [["installer"], ["sales_rep"], ["company_admin", "installer"]]) {
      for (const parteTecnico of [false, true]) {
        expect(menuTactilDe({ asistente: false, parteTecnico, roles })).toBeNull();
      }
    }
  });

  it("el técnico puro necesita también parte_tecnico", () => {
    expect(menuTactilDe({ asistente: true, parteTecnico: false, roles: ["installer"] })).toBeNull();
    expect(menuTactilDe({ asistente: true, parteTecnico: true, roles: ["installer"] })).toBe("tecnico");
  });

  it("el resto sigue con el del comercial, con o sin parte_tecnico", () => {
    for (const parteTecnico of [false, true]) {
      expect(menuTactilDe({ asistente: true, parteTecnico, roles: ["sales_rep"] })).toBe("comercial");
      expect(menuTactilDe({ asistente: true, parteTecnico, roles: ["installer", "company_admin"] })).toBe("comercial");
    }
  });
});
