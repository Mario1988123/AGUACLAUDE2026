import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EntradaDoble } from "./entradas-ui";

// El enlace clásico de siempre (como en /leads o el Header).
const clasico = createElement("a", { href: "/leads/nuevo", className: "hidden sm:inline-flex" }, "Lead");
const asistente = createElement("a", { href: "/asistente/lead" }, "Lead");

describe("EntradaDoble (regla de oro, sección 10)", () => {
  it("con «Por defecto» el HTML es EXACTAMENTE el del clásico", () => {
    const html = renderToStaticMarkup(EntradaDoble({ activo: false, asistente, children: clasico }));
    expect(html).toBe(renderToStaticMarkup(clasico));
    expect(html).not.toContain("/asistente");
  });

  it("con AS pinta los dos y el CSS decide (clásico fuera de táctil, asistente en táctil)", () => {
    const html = renderToStaticMarkup(EntradaDoble({ activo: true, asistente, children: clasico }));
    expect(html).toBe(
      '<span class="contents tactil:hidden"><a href="/leads/nuevo" class="hidden sm:inline-flex">Lead</a></span>' +
        '<span class="hidden tactil:contents"><a href="/asistente/lead">Lead</a></span>',
    );
  });
});
