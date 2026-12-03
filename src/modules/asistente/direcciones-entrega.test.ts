import { describe, expect, it } from "vitest";
import {
  REPARTO_POR_DEFECTO,
  cambiarDireccionLinea,
  direccionesEntrega,
  direccionesUsadas,
  eligeDireccion,
  gruposPorDireccion,
  lineasParaGuardar,
  pideReparto,
  repartoDesdeContrato,
  valorDireccion,
  valorRepartoContrato,
  type FilaDireccionEntrega,
} from "./direcciones-entrega";

const fila = (o: Partial<FilaDireccionEntrega>): FilaDireccionEntrega => ({
  id: "x",
  kind: "home",
  label: null,
  is_primary: false,
  street: "Mayor",
  street_number: "1",
  city: "Palma",
  ...o,
});

// De más reciente a más antigua, como la consulta.
const FILAS = [
  fila({ id: "fis", kind: "fiscal", street: "Fiscal" }),
  fila({ id: "seg", kind: "other", label: "Segunda residencia", street: "Mar", street_number: "7", city: "Alcúdia" }),
  fila({ id: "pri", is_primary: true }),
];
const DIRS = direccionesEntrega(FILAS);

describe("direcciones de entrega", () => {
  it("principal primero, sin la fiscal aparte, con etiqueta o tipo", () => {
    expect(DIRS.map((d) => d.id)).toEqual(["pri", "seg"]);
    expect(DIRS[0]).toMatchObject({ principal: true, texto: "Particular — Mayor, 1 · Palma" });
    expect(DIRS[1]!.texto).toBe("Segunda residencia — Mar, 7 · Alcúdia");
  });

  it("sin principal marcada, la más antigua (regla única, M4); sin filas, vacía", () => {
    const d = direccionesEntrega([fila({ id: "a" }), fila({ id: "b" })]);
    expect(d[0]).toMatchObject({ id: "b", principal: true });
    expect(direccionesEntrega([])).toEqual([]);
  });

  it("solo se elige con el interruptor y dos o más direcciones", () => {
    expect(eligeDireccion(false, DIRS)).toBe(false);
    expect(eligeDireccion(true, DIRS.slice(0, 1))).toBe(false);
    expect(eligeDireccion(true, DIRS)).toBe(true);
  });

  it("la principal se guarda como null", () => {
    expect(valorDireccion("pri", DIRS)).toBeNull();
    expect(valorDireccion(null, DIRS)).toBeNull();
    expect(valorDireccion("otra", DIRS)).toBeNull();
    expect(valorDireccion("seg", DIRS)).toBe("seg");
  });
});

describe("líneas", () => {
  const lineas: Array<{ nombre: string; quantity: number; parent_index: number | null; installation_address_id?: string | null }> = [
    { nombre: "Ósmosis", quantity: 1, parent_index: null },
    { nombre: "Grifo", quantity: 1, parent_index: 0 },
    { nombre: "Fuente", quantity: 2, parent_index: null },
  ];

  it("cambiar la dirección arrastra a los extras del pack", () => {
    const r = cambiarDireccionLinea(lineas, 0, "seg", DIRS);
    expect(r.map((l) => l.installation_address_id ?? null)).toEqual(["seg", "seg", null]);
    const vuelta = cambiarDireccionLinea(r, 0, "pri", DIRS);
    expect(vuelta.map((l) => l.installation_address_id ?? null)).toEqual([null, null, null]);
  });

  it("para guardar: quita la clave si es null o con el interruptor apagado", () => {
    const r = cambiarDireccionLinea(lineas, 2, "seg", DIRS);
    const on = lineasParaGuardar(r, true);
    expect(on[0]).not.toHaveProperty("installation_address_id");
    expect(on[2]).toHaveProperty("installation_address_id", "seg");
    for (const l of lineasParaGuardar(r, false)) expect(l).not.toHaveProperty("installation_address_id");
    // Sin la clave, la misma línea.
    expect(lineasParaGuardar(lineas, true)[0]).toBe(lineas[0]);
  });

  it("direcciones usadas, grupos y cuándo se pregunta 17.2", () => {
    expect(direccionesUsadas(lineas, DIRS)).toBe(1);
    expect(pideReparto(true, lineas, DIRS)).toBe(false);
    const r = cambiarDireccionLinea(lineas, 2, "seg", DIRS);
    expect(direccionesUsadas(r, DIRS)).toBe(2);
    expect(pideReparto(true, r, DIRS)).toBe(true);
    expect(pideReparto(false, r, DIRS)).toBe(false);
    const g = gruposPorDireccion(r, DIRS);
    expect(g.map((x) => x.direccion?.id)).toEqual(["pri", "seg"]);
    expect(g[0]!.lineas.map((x) => x.indice)).toEqual([0, 1]);
    expect(g[1]!.lineas.map((x) => x.indice)).toEqual([2]);
  });

  it("reparto: por defecto una sola instalación; ida y vuelta con contracts.reparto_instalacion", () => {
    expect(REPARTO_POR_DEFECTO).toEqual({ modo: "una_sola" });
    expect(valorRepartoContrato(REPARTO_POR_DEFECTO)).toBe("una");
    expect(valorRepartoContrato({ modo: "por_direccion" })).toBe("por_direccion");
    expect(repartoDesdeContrato("por_direccion")).toEqual({ modo: "por_direccion" });
    expect(repartoDesdeContrato(null)).toEqual(REPARTO_POR_DEFECTO);
    expect(repartoDesdeContrato("una")).toEqual(REPARTO_POR_DEFECTO);
    expect(repartoDesdeContrato("raro")).toEqual(REPARTO_POR_DEFECTO);
  });
});
