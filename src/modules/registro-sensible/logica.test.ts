import { describe, expect, it } from "vitest";
import {
  accionesVisibles,
  contarFilasCsv,
  describirDetalle,
  detalleSeguro,
  esAccionSensible,
  ipDeCabeceras,
} from "./logica";

describe("ipDeCabeceras", () => {
  it("toma la primera IP de x-forwarded-for", () => {
    expect(ipDeCabeceras("83.45.12.9, 76.76.21.21")).toBe("83.45.12.9");
  });
  it("quita el puerto de una IPv4 y los corchetes de una IPv6", () => {
    expect(ipDeCabeceras("83.45.12.9:51234")).toBe("83.45.12.9");
    expect(ipDeCabeceras("[2a02:9130::1]:443")).toBe("2a02:9130::1");
    expect(ipDeCabeceras("2a02:9130::1")).toBe("2a02:9130::1");
  });
  it("cae a x-real-ip si no hay x-forwarded-for", () => {
    expect(ipDeCabeceras(null, "10.0.0.1")).toBe("10.0.0.1");
  });
  it("no guarda texto que no sea una IP", () => {
    expect(ipDeCabeceras("<script>")).toBeNull();
    expect(ipDeCabeceras("999.1.1.1")).toBeNull();
    expect(ipDeCabeceras("")).toBeNull();
    expect(ipDeCabeceras(undefined)).toBeNull();
  });
});

describe("detalleSeguro", () => {
  it("solo claves sencillas y valores cortos; descarta objetos", () => {
    const d = detalleSeguro({
      entidad: "customers",
      filas: 12,
      "Clave Rara": "x",
      anidado: { iban: "ES00" },
      largo: "a".repeat(500),
    });
    expect(d).toEqual({ entidad: "customers", filas: 12, largo: "a".repeat(120) });
  });
});

describe("describirDetalle", () => {
  it("describe cada acción sin el dato sensible", () => {
    expect(describirDetalle("exportacion_csv", { entidad: "leads", filas: 30 })).toBe("Datos: leads · 30 filas");
    expect(describirDetalle("iban_revelado", { cliente: "abc", iban_final: "1234" })).toBe(
      "Cliente: abc · cuenta …1234",
    );
    expect(describirDetalle("entrar_como", { destino: "Lara" })).toBe("Como: Lara");
    expect(describirDetalle("iban_revelado", { lead: "l1", iban_final: "9876" })).toBe("Lead: l1 · cuenta …9876");
    expect(describirDetalle("desconocida", {})).toBe("");
  });
});

describe("accionesVisibles", () => {
  it("el admin de empresa no ve «Entrar como»; el superadmin sí", () => {
    expect(accionesVisibles(false)).not.toContain("entrar_como");
    expect(accionesVisibles(false)).toContain("iban_revelado");
    expect(accionesVisibles(true)).toContain("entrar_como");
  });
});

describe("esAccionSensible y contarFilasCsv", () => {
  it("valida acciones", () => {
    expect(esAccionSensible("iban_revelado")).toBe(true);
    expect(esAccionSensible("borrar_todo")).toBe(false);
  });
  it("cuenta filas sin la cabecera", () => {
    expect(contarFilasCsv("a;b\r\n1;2\r\n3;4\r\n")).toBe(2);
    expect(contarFilasCsv("a;b")).toBe(0);
  });
});
