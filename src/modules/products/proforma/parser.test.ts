import { describe, expect, it } from "vitest";
import {
  agruparEnLineas,
  casarLineasConProductos,
  parsearLinea,
  parsearLineasProforma,
  parsearNumeroEs,
  type ProductoCasable,
} from "./parser";

describe("parsearNumeroEs", () => {
  it("lee formato español e inglés", () => {
    expect(parsearNumeroEs("1.234,56")).toBe(1234.56);
    expect(parsearNumeroEs("1234,56")).toBe(1234.56);
    expect(parsearNumeroEs("12,5")).toBe(12.5);
    expect(parsearNumeroEs("1,234.56")).toBe(1234.56);
    expect(parsearNumeroEs("185.00")).toBe(185);
    expect(parsearNumeroEs("1.234")).toBe(1234);
    expect(parsearNumeroEs("185,00€")).toBe(185);
    expect(parsearNumeroEs("-3,50")).toBe(-3.5);
    expect(parsearNumeroEs("abc")).toBeNull();
    expect(parsearNumeroEs("1.2.3")).toBeNull();
  });
});

describe("parsearLinea", () => {
  it("cantidad × precio = importe (confianza alta)", () => {
    const l = parsearLinea("HO1125 Equipo ósmosis COMPACT 5 etapas 2 185,00 370,00", 0)!;
    expect(l.referencia).toBe("HO1125");
    expect(l.descripcion).toBe("Equipo ósmosis COMPACT 5 etapas");
    expect(l.cantidad).toBe(2);
    expect(l.precioUnitarioCents).toBe(18500);
    expect(l.confianza).toBe("alta");
  });

  it("aplica el descuento: el coste es el importe / cantidad", () => {
    const l = parsearLinea("OSM-200 Grifo Durban 10 20,00 10% 180,00", 0)!;
    expect(l.cantidad).toBe(10);
    expect(l.precioUnitarioCents).toBe(1800);
    expect(l.confianza).toBe("alta");
  });

  it("importes con miles y símbolo de euro", () => {
    const l = parsearLinea("ALKA FLOW 1 1.250,00 € 1.250,00 €", 0)!;
    expect(l.referencia).toBeNull();
    expect(l.descripcion).toBe("ALKA FLOW");
    expect(l.precioUnitarioCents).toBe(125000);
  });

  it("un solo importe: confianza baja", () => {
    const l = parsearLinea("Enfriador de agua 95,40", 0)!;
    expect(l.precioUnitarioCents).toBe(9540);
    expect(l.confianza).toBe("baja");
  });

  it("descarta totales, IVA y líneas sin importe", () => {
    expect(parsearLinea("Base imponible 1.250,00", 0)).toBeNull();
    expect(parsearLinea("IVA 21% 262,50", 0)).toBeNull();
    expect(parsearLinea("TOTAL 1.512,50", 0)).toBeNull();
    expect(parsearLinea("Proforma nº 2026-118 Fecha 30/11/2026", 0)).toBeNull();
    expect(parsearLinea("Referencia Descripción Cantidad Precio Importe", 0)).toBeNull();
  });

  it("parsearLineasProforma numera solo las válidas", () => {
    const r = parsearLineasProforma([
      "PROFORMA",
      "HO1125 COMPACT 2 185,00 370,00",
      "TOTAL 370,00",
      "PROTECTA 3 99,90 299,70",
    ]);
    expect(r.map((x) => x.idx)).toEqual([0, 1]);
    expect(r[1]!.precioUnitarioCents).toBe(9990);
  });
});

describe("casarLineasConProductos", () => {
  const productos: ProductoCasable[] = [
    { id: "a", name: "COMPACT", internal_reference: "HO-1125", supplier_reference: null, manufacturer_model: null, cost_cents: null },
    { id: "b", name: "Grifo Durban", internal_reference: null, supplier_reference: "OSM200", manufacturer_model: null, cost_cents: 1500 },
    { id: "c", name: "Enfriador de Agua", internal_reference: null, supplier_reference: null, manufacturer_model: null, cost_cents: null },
    { id: "d", name: "ALKA FLOW", internal_reference: null, supplier_reference: null, manufacturer_model: null, cost_cents: null },
  ];

  it("casa por referencia, nombre y parecido", () => {
    const r = casarLineasConProductos(
      [
        { referencia: "HO1125", descripcion: "Equipo ósmosis", texto: "HO1125 Equipo ósmosis 1 185,00" },
        { referencia: "OSM-200", descripcion: "Grifo", texto: "OSM-200 Grifo 1 20,00" },
        { referencia: null, descripcion: "Equipo ALKA FLOW alcalino", texto: "Equipo ALKA FLOW alcalino 1 100,00" },
        { referencia: null, descripcion: "Enfriador agua", texto: "Enfriador agua 95,40" },
        { referencia: null, descripcion: "Otra cosa", texto: "Otra cosa 1,00" },
      ],
      productos,
    );
    expect(r.map((x) => x.productoId)).toEqual(["a", "b", "d", "c", null]);
    expect(r[0]!.motivo).toBe("referencia");
    expect(r[2]!.motivo).toBe("nombre");
    expect(r[3]!.motivo).toBe("parecido");
  });
});

describe("agruparEnLineas", () => {
  it("junta trozos de la misma altura y ordena por x", () => {
    const lineas = agruparEnLineas([
      { texto: "185,00", x: 300, y: 500 },
      { texto: "HO1125", x: 20, y: 501 },
      { texto: "COMPACT", x: 80, y: 500 },
      { texto: "TOTAL", x: 20, y: 400 },
    ]);
    expect(lineas).toEqual(["HO1125 COMPACT 185,00", "TOTAL"]);
  });
});
