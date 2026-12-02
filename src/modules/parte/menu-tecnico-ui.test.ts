import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/mi-dia" }));

import { MenuTecnico } from "./menu-tecnico-ui";
import { ENTRADAS_MENU_TECNICO, menuCompletoTecnico } from "./menu-tecnico";
import { MODULES } from "@/shared/lib/modules";

const ctx = { roles: ["installer"], modulosActivos: MODULES.map((m) => m.key), overrides: {} };

function pintar(props: Parameters<typeof MenuTecnico>[0]): string {
  return renderToStaticMarkup(createElement(MenuTecnico, props)).replace(/^<link[^>]*>/, "");
}

describe("MenuTecnico", () => {
  const html = pintar({ entradas: [...ENTRADAS_MENU_TECNICO], avisos: { chat: 3 }, modulos: menuCompletoTecnico(ctx) });

  it("solo en táctil y con su nombre", () => {
    expect(html).toMatch(/^<nav aria-label="Menú del técnico" class="hidden tactil:flex /);
  });

  it("entradas en orden, Mi día activa y aviso del chat", () => {
    const hrefs = [...html.matchAll(/<li[^>]*><a[^>]* href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(ENTRADAS_MENU_TECNICO.map((e) => e.href));
    expect(html).toMatch(/<a[^>]*href="\/mi-dia"[^>]*>/);
    const enlaceMiDia = html.match(/<a[^>]*href="\/mi-dia"[^>]*>/)![0];
    expect(enlaceMiDia).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Chat, 3 sin leer"');
  });

  it("«Más» con su propio panel; sin módulos no sale", () => {
    expect(html).toContain('aria-controls="menu-mas-tecnico"');
    expect(html).toContain('id="menu-mas-tecnico"');
    expect(html).not.toContain("menu-mas-comercial");
    expect(pintar({ entradas: [...ENTRADAS_MENU_TECNICO], modulos: [] })).not.toContain("menu-mas-tecnico");
  });

  it("ninguna entrada va en color fijo (no hay acción destacada)", () => {
    for (const href of ["/agenda", "/chat", "/clientes"]) {
      const a = html.match(new RegExp(`<a[^>]*href="${href}"[^>]*>`))![0];
      expect(a, href).not.toMatch(/ text-primary[ "]/);
    }
  });
});
