import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next/navigation", () => ({ usePathname: () => "/clientes/abc" }));

import { MenuComercial } from "./menu-comercial-ui";
import {
  ENTRADAS_MENU_COMERCIAL,
  menuCompletoComercial,
  type EntradaMenuComercial,
} from "./menu-comercial";
import { Sidebar } from "@/shared/components/sidebar";
import { MODULES, type ModuleEntry } from "@/shared/lib/modules";

// React 19 antepone un <link rel="preload"> por la imagen del logo: se quita.
function pintar(
  entradas: EntradaMenuComercial[],
  avisos?: Record<string, number>,
  modulos?: ModuleEntry[],
): string {
  return renderToStaticMarkup(createElement(MenuComercial, { entradas, avisos, modulos })).replace(
    /^<link[^>]*>/,
    "",
  );
}

describe("MenuComercial", () => {
  const html = pintar([...ENTRADAS_MENU_COMERCIAL], { chat: 12 });

  it("oculto fuera de táctil: solo lo enseña la variante CSS `tactil`", () => {
    expect(html).toMatch(/^<nav aria-label="Menú del comercial" class="hidden tactil:flex /);
  });

  it("pinta las entradas en orden, marca la activa y el aviso de mensajes", () => {
    const hrefs = [...html.matchAll(/<li[^>]*><a[^>]* href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(ENTRADAS_MENU_COMERCIAL.map((e) => e.href));
    expect(html).toMatch(/href="\/clientes"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/clientes"/);
    expect(html).toContain('aria-label="Mis mensajes, 12 sin leer"');
    expect(html).toContain(">9+<");
  });

  it("sin entradas no pinta enlaces de menú", () => {
    expect(pintar([])).not.toMatch(/<li[ >]/);
  });
});

/** hrefs de los enlaces dentro del bloque de HTML que empieza en `desde`. */
function hrefsDesde(html: string, desde: string, hasta: string): string[] {
  const i = html.indexOf(desde);
  expect(i, desde).toBeGreaterThanOrEqual(0);
  const j = html.indexOf(hasta, i);
  const trozo = html.slice(i, j < 0 ? undefined : j);
  return [...trozo.matchAll(/<a[^>]* href="([^"]+)"/g)].map((m) => m[1]!);
}

describe("«Más» = el menú completo del sidebar", () => {
  const TODAS = MODULES.map((m) => m.key);
  const contextos: Array<{ roles: string[]; modulosActivos: string[]; overrides: Record<string, boolean> }> = [
    { roles: ["sales_rep"], modulosActivos: TODAS, overrides: {} },
    { roles: ["sales_rep"], modulosActivos: [], overrides: {} },
    { roles: ["sales_rep", "installer"], modulosActivos: TODAS, overrides: { leads: false, invoicing: true } },
    { roles: ["sales_rep", "telemarketer"], modulosActivos: ["leads", "contracts"], overrides: { chat: false } },
  ];

  for (const ctx of contextos) {
    it(`mismos módulos y orden que el cajón del sidebar: ${JSON.stringify(ctx.roles)} ${ctx.modulosActivos.length} ${JSON.stringify(ctx.overrides)}`, () => {
      const sidebar = renderToStaticMarkup(
        createElement(Sidebar, {
          userRoles: ctx.roles,
          isSuperadmin: false,
          activeModuleKeys: ctx.modulosActivos,
          fullName: "Ana",
          moduleOverrides: ctx.overrides,
        }),
      );
      // El cajón del sidebar: su lista empieza en la clase cajon-lista.
      const delSidebar = hrefsDesde(sidebar, 'class="cajon-lista', "</nav>");
      const mas = pintar([...ENTRADAS_MENU_COMERCIAL], {}, menuCompletoComercial(ctx));
      const delMas = hrefsDesde(mas, 'id="menu-mas-comercial"', "</nav>");
      expect(delSidebar.length).toBeGreaterThan(0);
      expect(delMas).toEqual(delSidebar);
    });
  }

  it("la baldosa «Más» abre el panel (botón con aria-controls) y sin módulos no sale", () => {
    const con = pintar([...ENTRADAS_MENU_COMERCIAL], {}, menuCompletoComercial(contextos[0]!));
    expect(con).toMatch(/aria-controls="menu-mas-comercial"/);
    expect(con).toContain(">Más<");
    const sin = pintar([...ENTRADAS_MENU_COMERCIAL], {}, []);
    expect(sin).not.toContain("menu-mas-comercial");
  });
});

describe("paridad: MenuComercial sobre el MenuTactil genérico (fase 8 del parte)", () => {
  // HTML capturado con el componente de antes de generalizarlo (2026-12-03).
  const antes = JSON.parse(
    readFileSync(join(__dirname, "__fixtures__", "menu-comercial-html.json"), "utf-8"),
  ) as Record<string, string>;
  const TODAS = MODULES.map((m) => m.key);
  const casos: Record<string, Parameters<typeof MenuComercial>[0]> = {
    completo: {
      entradas: [...ENTRADAS_MENU_COMERCIAL],
      avisos: { chat: 12, notifications: 3 },
      modulos: menuCompletoComercial({ roles: ["sales_rep"], modulosActivos: TODAS, overrides: {} }),
    },
    sinMas: { entradas: [...ENTRADAS_MENU_COMERCIAL], avisos: { chat: 0 }, modulos: [] },
    vacio: { entradas: [], avisos: undefined, modulos: undefined },
    admin: {
      entradas: ENTRADAS_MENU_COMERCIAL.slice(2),
      avisos: { chat: 4 },
      modulos: menuCompletoComercial({ roles: ["company_admin"], modulosActivos: TODAS, overrides: { chat: false } }),
    },
  };
  for (const [nombre, props] of Object.entries(casos)) {
    it(`mismo HTML que antes: ${nombre}`, () => {
      expect(antes[nombre]).toBeTruthy();
      expect(renderToStaticMarkup(createElement(MenuComercial, props))).toBe(antes[nombre]);
    });
  }
});
