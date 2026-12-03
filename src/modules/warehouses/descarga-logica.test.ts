import { describe, expect, it } from "vitest";
import {
  agruparLineasDescarga,
  ajustesConfirmarLinea,
  destinoAlConfirmar,
  estadoDeLinea,
  planDevolucionRetirada,
  textoPlanDevolucion,
} from "./descarga-logica";

const PRINCIPAL = "11111111-1111-4111-8111-111111111111";
const USADOS = "22222222-2222-4222-8222-222222222222";
const FURGO = "33333333-3333-4333-8333-333333333333";
const OTRA_FURGO = "44444444-4444-4444-8444-444444444444";
const ALMACENES = [
  { id: PRINCIPAL, esFurgoneta: false },
  { id: USADOS, esFurgoneta: false },
  { id: FURGO, esFurgoneta: true },
  { id: OTRA_FURGO, esFurgoneta: true },
];

describe("planDevolucionRetirada", () => {
  it("con furgoneta y almacén fijo: descarga pendiente (el stock va en la furgoneta)", () => {
    expect(
      planDevolucionRetirada({ destinoOrden: PRINCIPAL, almacenElegido: USADOS, furgonetaId: FURGO, almacenes: ALMACENES }),
    ).toEqual({ modo: "descarga", furgonetaId: FURGO, almacenId: USADOS });
  });

  it("sin elegir, manda el de la orden", () => {
    expect(
      planDevolucionRetirada({ destinoOrden: PRINCIPAL, almacenElegido: null, furgonetaId: FURGO, almacenes: ALMACENES }),
    ).toEqual({ modo: "descarga", furgonetaId: FURGO, almacenId: PRINCIPAL });
  });

  it("un elegido que no es de la empresa no vale: el de la orden", () => {
    expect(
      planDevolucionRetirada({
        destinoOrden: PRINCIPAL,
        almacenElegido: "99999999-9999-4999-8999-999999999999",
        furgonetaId: null,
        almacenes: ALMACENES,
      }),
    ).toEqual({ modo: "directo", almacenId: PRINCIPAL });
  });

  it("sin furgoneta: directo al elegido (como antes)", () => {
    expect(
      planDevolucionRetirada({ destinoOrden: PRINCIPAL, almacenElegido: USADOS, furgonetaId: null, almacenes: ALMACENES }),
    ).toEqual({ modo: "directo", almacenId: USADOS });
  });

  it("si descarga en su furgoneta, se queda en ella sin nada que confirmar", () => {
    expect(
      planDevolucionRetirada({ destinoOrden: PRINCIPAL, almacenElegido: FURGO, furgonetaId: FURGO, almacenes: ALMACENES }),
    ).toEqual({ modo: "directo", almacenId: FURGO });
  });

  it("destino otra furgoneta: directo (no se mezcla con las cargas de esa furgoneta)", () => {
    expect(
      planDevolucionRetirada({ destinoOrden: PRINCIPAL, almacenElegido: OTRA_FURGO, furgonetaId: FURGO, almacenes: ALMACENES }),
    ).toEqual({ modo: "directo", almacenId: OTRA_FURGO });
  });

  it("orden sin almacén y nada elegido: ninguno", () => {
    expect(planDevolucionRetirada({ destinoOrden: null, almacenElegido: null, furgonetaId: FURGO, almacenes: ALMACENES })).toEqual({
      modo: "ninguno",
    });
  });

  it("mayúsculas en los ids no cambian el resultado", () => {
    expect(
      planDevolucionRetirada({
        destinoOrden: PRINCIPAL,
        almacenElegido: FURGO.toUpperCase(),
        furgonetaId: FURGO,
        almacenes: ALMACENES,
      }).modo,
    ).toBe("directo");
  });
});

describe("textoPlanDevolucion", () => {
  const nombre = (id: string) => (id === USADOS ? "Usados" : null);
  it("descarga y directo", () => {
    expect(textoPlanDevolucion({ modo: "descarga", furgonetaId: FURGO, almacenId: USADOS }, nombre)).toBe(
      "El equipo va en tu furgoneta hasta que la oficina confirme la descarga en «Usados».",
    );
    expect(textoPlanDevolucion({ modo: "directo", almacenId: PRINCIPAL }, nombre)).toBe(
      "El equipo entra directamente en el almacén elegido.",
    );
    expect(textoPlanDevolucion({ modo: "ninguno" }, nombre)).toBeNull();
  });
});

describe("agruparLineasDescarga y estadoDeLinea", () => {
  it("suma por producto y estado, descarta cantidades no válidas", () => {
    expect(
      agruparLineasDescarga([
        { product_id: "p1", quantity: 1, state: "used" },
        { product_id: "p1", quantity: 2, state: "used" },
        { product_id: "p1", quantity: 1, state: "damaged" },
        { product_id: "p2", quantity: 0, state: "used" },
      ]),
    ).toEqual([
      { product_id: "p1", quantity: 3, state: "used" },
      { product_id: "p1", quantity: 1, state: "damaged" },
    ]);
  });
  it("sin estado o desconocido = nuevo (cargas de siempre)", () => {
    expect(estadoDeLinea(null)).toBe("new");
    expect(estadoDeLinea(undefined)).toBe("new");
    expect(estadoDeLinea("raro")).toBe("new");
    expect(estadoDeLinea("used")).toBe("used");
    expect(estadoDeLinea("damaged")).toBe("damaged");
  });
});

describe("destinoAlConfirmar", () => {
  it("sin elegir, el del técnico", () => {
    expect(destinoAlConfirmar({ origen: FURGO, actual: USADOS, elegido: null })).toEqual({
      ok: true,
      destino: USADOS,
      cambiado: false,
    });
  });
  it("otro almacén: cambiado", () => {
    expect(destinoAlConfirmar({ origen: FURGO, actual: USADOS, elegido: PRINCIPAL })).toEqual({
      ok: true,
      destino: PRINCIPAL,
      cambiado: true,
    });
  });
  it("la misma furgoneta no vale", () => {
    expect(destinoAlConfirmar({ origen: FURGO, actual: USADOS, elegido: FURGO }).ok).toBe(false);
  });
});

describe("ajustesConfirmarLinea", () => {
  it("sale de la furgoneta y entra en el destino, con su estado y la orden", () => {
    const a = ajustesConfirmarLinea({
      origen: FURGO,
      destino: USADOS,
      ordenId: "orden",
      referencia: "I-2026-0007",
      linea: { product_id: "p1", quantity: 2, state: "used" },
    });
    expect(a).toHaveLength(2);
    expect(a[0]).toMatchObject({
      warehouse_id: FURGO,
      product_id: "p1",
      state: "used",
      location_id: null,
      delta: -2,
      movement_type: "transfer_out",
      destination_warehouse_id: USADOS,
      loading_request_id: "orden",
    });
    expect(a[1]).toMatchObject({
      warehouse_id: USADOS,
      state: "used",
      delta: 2,
      movement_type: "transfer_in",
      loading_request_id: "orden",
      notes: "Descarga I-2026-0007",
    });
    expect(a[0]).not.toHaveProperty("allow_partial");
  });
});
