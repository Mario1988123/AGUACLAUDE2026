import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { COBRO_INICIAL, type ConfigCobroCierre } from "@/modules/mant-incluido/bloque-cobro";
import { BotonParteMiDia } from "./entradas-ui";
import { textosEntradaMant } from "./entradas";
import { mantSeAbre, type ConfigCierreMant } from "./mantenimiento";
import { pasoDeMant, pasosHechosMant, queFaltaMant, type EstadoMant, type FormMant } from "./mantenimiento-cierre";
import { MANT_VACIO, escribirBorrador, leerBorrador } from "./borrador";

const SIN_NADA: ConfigCierreMant = { identificacionPendiente: false, pedirAlcance: false, cobro: null, decisionCobro: null };
const COBRAR: ConfigCobroCierre = {
  modo: "cobrar",
  precios: { solo_filtros: 3000, filtros_membrana: 5500 },
  iva: 21,
  pagadoTarifa: null,
  pagadoCents: null,
};
const VACIO: FormMant = { items: [], notas: "", alcance: null, alcanceMotivo: "", decision: null, estadoCobro: COBRO_INICIAL };

function estado(p: Partial<EstadoMant>): EstadoMant {
  return { status: "in_progress", cfg: SIN_NADA, form: VACIO, vistoTrabajo: false, vistoCobro: false, ...p };
}

describe("parte de mantenimiento: estados que se abren y entradas", () => {
  it("solo los estados en que la ficha clásica deja trabajar", () => {
    expect(mantSeAbre("scheduled")).toBe(true);
    expect(mantSeAbre("in_progress")).toBe(true);
    for (const s of ["preprogrammed", "needs_callback", "completed", "cancelled", "paused"]) expect(mantSeAbre(s)).toBe(false);
  });

  it("verbo real: «Empezar mantenimiento» o «Seguir el mantenimiento»", () => {
    expect(textosEntradaMant("scheduled")?.verbo).toBe("Empezar mantenimiento");
    expect(textosEntradaMant("in_progress")?.verbo).toBe("Seguir el mantenimiento");
    expect(textosEntradaMant("completed")).toBeNull();
    expect(textosEntradaMant("preprogrammed")).toBeNull();
  });

  it("Mi día con la subllave apagada: EXACTAMENTE el botón «Abrir» de siempre", () => {
    const abrir = createElement(
      "a",
      { href: "/mantenimientos/1", className: "flex h-12 flex-1", "aria-label": "Abrir mantenimiento" },
      "Abrir",
    );
    for (const entrada of [null, undefined]) {
      const html = renderToStaticMarkup(BotonParteMiDia({ entrada, children: abrir }));
      expect(html).toBe(renderToStaticMarkup(abrir));
      expect(html).not.toContain("/asistente");
    }
    const con = renderToStaticMarkup(
      BotonParteMiDia({ entrada: { href: "/asistente/mantenimiento/1", verbo: "Empezar mantenimiento" }, children: abrir }),
    );
    expect(con).toContain(renderToStaticMarkup(abrir));
    expect(con).toContain('href="/asistente/mantenimiento/1"');
    expect(con).toContain("Empezar mantenimiento");
  });
});

describe("parte de mantenimiento: pasos", () => {
  it("sin empezar, solo Llegada", () => {
    expect(pasoDeMant(estado({ status: "scheduled" }))).toEqual({ paso: 1, alcanzable: 1 });
  });

  it("nada se da por hecho sin pasar por el paso", () => {
    expect(pasoDeMant(estado({})).paso).toBe(2);
    expect(pasoDeMant(estado({ vistoTrabajo: true })).paso).toBe(3);
    expect(pasoDeMant(estado({ vistoTrabajo: true, vistoCobro: true })).paso).toBe(4);
    expect([...pasosHechosMant(estado({ vistoTrabajo: true, vistoCobro: true }))]).toEqual([1, 2, 3]);
  });

  it("equipo sin identificar o alcance sin elegir: se queda en Trabajo", () => {
    expect(pasoDeMant(estado({ vistoTrabajo: true, cfg: { ...SIN_NADA, identificacionPendiente: true } })).paso).toBe(2);
    expect(pasoDeMant(estado({ vistoTrabajo: true, cfg: { ...SIN_NADA, pedirAlcance: true } })).paso).toBe(2);
    expect(
      pasoDeMant(
        estado({ vistoTrabajo: true, cfg: { ...SIN_NADA, pedirAlcance: true }, form: { ...VACIO, alcance: "solo_filtros" } }),
      ).paso,
    ).toBe(3);
  });

  it("cobro sin contestar o visita extra sin decidir: se queda en Cobro", () => {
    const cobrar = { ...SIN_NADA, cobro: COBRAR };
    expect(pasoDeMant(estado({ vistoTrabajo: true, vistoCobro: true, cfg: cobrar })).paso).toBe(3);
    const cobrado = { ...VACIO, alcance: "solo_filtros" as const, estadoCobro: { cobrado: true, metodo: "cash" as const, importe: "36,30", motivo: "" } };
    expect(pasoDeMant(estado({ vistoTrabajo: true, vistoCobro: true, cfg: cobrar, form: cobrado })).paso).toBe(4);
    const extra = { ...SIN_NADA, decisionCobro: { siSeCobra: COBRAR, siGarantia: null } };
    expect(pasoDeMant(estado({ vistoTrabajo: true, vistoCobro: true, cfg: extra })).paso).toBe(3);
    expect(pasoDeMant(estado({ vistoTrabajo: true, vistoCobro: true, cfg: extra, form: { ...VACIO, decision: "garantia" } })).paso).toBe(4);
  });

  it("«Qué falta» nombra solo lo que aplica", () => {
    expect(queFaltaMant(estado({})).map((i) => i.clave)).toEqual(["empezar"]);
    const extra = { ...SIN_NADA, pedirAlcance: true, decisionCobro: { siSeCobra: COBRAR, siGarantia: null } };
    expect(queFaltaMant(estado({ cfg: extra, form: { ...VACIO, decision: "cobrar" } })).map((i) => i.clave)).toEqual([
      "empezar",
      "alcance",
      "decision",
      "cobro",
    ]);
  });
});

describe("borrador del mantenimiento", () => {
  it("se guarda y se lee igual; lo roto se descarta", () => {
    const ahora = Date.UTC(2026, 11, 3, 9);
    const mant = {
      ...MANT_VACIO,
      items: [
        { product_id: "p1", quantity: 2 },
        { product_id: "", quantity: 1 },
        { product_id: "p2", quantity: 0 },
      ],
      alcance: "filtros_membrana" as const,
      decision: "garantia" as const,
      cobro: { cobrado: true, metodo: "card" as const, importe: "10", motivo: "" },
      vistoTrabajo: true,
    };
    const leido = leerBorrador(escribirBorrador({ valoracion: null, comentario: "", notas: "Hecho", alcance: "esta", mant }, ahora), ahora + 1000);
    expect(leido.notas).toBe("Hecho");
    expect(leido.mant).toEqual({ ...mant, items: [{ product_id: "p1", quantity: 2 }] });
    expect(leerBorrador(JSON.stringify({ guardadoEn: ahora, mant: { alcance: "x", decision: 3, cobro: null } }), ahora).mant).toEqual(MANT_VACIO);
  });
});
