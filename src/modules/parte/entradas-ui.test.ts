import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BotonParteMiDia, EnlaceParteTrabajo } from "./entradas-ui";

// El botón y el enlace de siempre (Mi día y «Trabajos contigo»).
const botonMiDia = createElement(
  "a",
  { href: "/instalaciones/1", className: "flex h-12 flex-1", "aria-label": "Abrir parte de instalación" },
  "Iniciar parte",
);
const enlaceFicha = createElement("a", { href: "/instalaciones/1" }, "Instalación · 03/12/2026 · programado");

describe("entradas al parte nuevo (fase 7: con la subllave apagada, HTML idéntico)", () => {
  it("Mi día sin entrada: EXACTAMENTE el botón de siempre", () => {
    for (const entrada of [null, undefined]) {
      const html = renderToStaticMarkup(BotonParteMiDia({ entrada, children: botonMiDia }));
      expect(html).toBe(renderToStaticMarkup(botonMiDia));
      expect(html).not.toContain("/asistente");
    }
  });

  it("ficha del técnico sin entrada: EXACTAMENTE el enlace de siempre", () => {
    const html = renderToStaticMarkup(EnlaceParteTrabajo({ entrada: null, detalle: "x", children: enlaceFicha }));
    expect(html).toBe(renderToStaticMarkup(enlaceFicha));
  });

  it("con entrada: el clásico fuera de táctil y el parte nuevo en táctil, con el verbo", () => {
    const html = renderToStaticMarkup(
      BotonParteMiDia({ entrada: { href: "/asistente/parte/1", verbo: "Seguir · paso 4 Cobro" }, children: botonMiDia }),
    );
    expect(html.startsWith('<span class="contents tactil:hidden">')).toBe(true);
    expect(html).toContain(renderToStaticMarkup(botonMiDia));
    expect(html).toContain('<span class="hidden tactil:contents">');
    expect(html).toContain('href="/asistente/parte/1"');
    expect(html).toContain("Seguir · paso 4 Cobro");
  });
});
