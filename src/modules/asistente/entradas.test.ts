import { describe, expect, it } from "vitest";
import {
  hrefAsistenteCliente,
  hrefAsistenteLead,
  hrefAsistentePrueba,
  rutaClasicaAlta,
  rutaClasicaLead,
  rutaClasicaPruebaAsistente,
  textoSeguir,
} from "./entradas";

const C = "11111111-1111-4111-8111-111111111111";
const L = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const K = "44444444-4444-4444-8444-444444444444";

describe("hrefAsistenteCliente («Seguir donde lo dejé»)", () => {
  it("sin paso conocido no inventa: deja que el asistente lo calcule", () => {
    expect(hrefAsistenteCliente(C)).toBe(`/asistente/alta?customer_id=${C}`);
    expect(hrefAsistenteCliente(C, null)).toBe(`/asistente/alta?customer_id=${C}`);
    expect(hrefAsistenteCliente(C, { paso: "lead" })).toBe(`/asistente/alta?customer_id=${C}`);
  });

  it("lleva al paso calculado por el recorrido", () => {
    expect(hrefAsistenteCliente(C, { paso: 1 })).toBe(`/asistente/alta?customer_id=${C}&paso=1`);
    expect(hrefAsistenteCliente(C, { paso: 3, propuestaId: P })).toBe(`/asistente/alta?customer_id=${C}&paso=3`);
    expect(hrefAsistenteCliente(C, { paso: 4, propuestaId: P, contratoId: null })).toContain("&paso=4");
  });

  it("venta terminada → paso 5 (pantalla «Venta terminada»)", () => {
    expect(hrefAsistenteCliente(C, { paso: "fin", contratoId: K })).toBe(`/asistente/alta?customer_id=${C}&paso=5`);
  });
});

describe("hrefAsistenteLead", () => {
  it("lead sin convertir → lead corto con «Pasar a cliente»", () => {
    expect(hrefAsistenteLead({ id: L, status: "new" })).toBe(`/asistente/lead?lead_id=${L}`);
    expect(hrefAsistenteLead({ id: L })).toBe(`/asistente/lead?lead_id=${L}`);
  });

  it("lead convertido → recorrido de su cliente", () => {
    expect(hrefAsistenteLead({ id: L, status: "converted", converted_to_customer_id: C })).toBe(
      `/asistente/alta?customer_id=${C}`,
    );
  });

  it("convertido sin cliente (caso raro) → inicio del lead corto, sin inventar", () => {
    expect(hrefAsistenteLead({ id: L, status: "converted", converted_to_customer_id: null })).toBe("/asistente/lead");
  });
});

describe("hrefAsistentePrueba", () => {
  it("mismo lead o cliente que la ficha", () => {
    expect(hrefAsistentePrueba({ tipo: "customer", id: C })).toBe(`/asistente/prueba?customer_id=${C}`);
    expect(hrefAsistentePrueba({ tipo: "lead", id: L })).toBe(`/asistente/prueba?lead_id=${L}`);
  });
});

describe("textoSeguir", () => {
  it("nombra el paso con su etiqueta", () => {
    expect(textoSeguir({ paso: 3, propuestaId: P }).detalle).toBe("Paso 3 · Datos de pago");
    expect(textoSeguir({ paso: 1 }).titulo).toBe("Seguir donde lo dejé");
  });
  it("propuesta esperando aprobación y venta terminada", () => {
    expect(
      textoSeguir({ paso: 2, propuestaId: P, soloLectura: true, motivo: "esperando_aprobacion" }).detalle,
    ).toContain("esperando aprobación");
    expect(textoSeguir({ paso: "fin", contratoId: K }).titulo).toBe("Ver la venta en el asistente");
  });
  it("sin paso → texto neutro", () => {
    expect(textoSeguir(null).titulo).toBe("Abrir en el asistente");
  });
});

describe("rutaClasicaAlta («Abrir formulario clásico»)", () => {
  it("sin cliente: alta clásica (contrato) o prueba nueva", () => {
    expect(rutaClasicaAlta({ modo: "contrato", paso: 1, customerId: null })).toBe("/clientes/nuevo");
    expect(rutaClasicaAlta({ modo: "prueba", paso: 1, customerId: null })).toBe("/pruebas-gratuitas/nueva");
  });

  it("prueba con cliente → prueba clásica de ese cliente", () => {
    expect(rutaClasicaAlta({ modo: "prueba", paso: 2, customerId: C })).toBe(
      `/pruebas-gratuitas/nueva?customer_id=${C}`,
    );
  });

  it("pasos 1 y 3 → ficha del cliente", () => {
    expect(rutaClasicaAlta({ modo: "contrato", paso: 1, customerId: C })).toBe(`/clientes/${C}`);
    expect(rutaClasicaAlta({ modo: "contrato", paso: 3, customerId: C, propuestaId: P })).toBe(`/clientes/${C}`);
  });

  it("paso 2 → propuesta del recorrido o propuesta nueva del cliente", () => {
    expect(rutaClasicaAlta({ modo: "contrato", paso: 2, customerId: C, propuestaId: P })).toBe(`/propuestas/${P}`);
    expect(rutaClasicaAlta({ modo: "contrato", paso: 2, customerId: C })).toBe(
      `/propuestas/nueva?customer_id=${C}`,
    );
  });

  it("pasos 4 y 5 → contrato si existe; si no, propuesta o ficha", () => {
    expect(rutaClasicaAlta({ modo: "contrato", paso: 4, customerId: C, propuestaId: P, contratoId: K })).toBe(
      `/contratos/${K}`,
    );
    expect(rutaClasicaAlta({ modo: "contrato", paso: 4, customerId: C, propuestaId: P })).toBe(`/propuestas/${P}`);
    expect(rutaClasicaAlta({ modo: "contrato", paso: 4, customerId: C })).toBe(`/clientes/${C}`);
    expect(rutaClasicaAlta({ modo: "contrato", paso: 5, customerId: C, contratoId: K })).toBe(`/contratos/${K}`);
    expect(rutaClasicaAlta({ modo: "contrato", paso: 5, customerId: C })).toBe(`/clientes/${C}`);
  });
});

describe("rutas clásicas del lead corto y de la prueba", () => {
  it("lead corto", () => {
    expect(rutaClasicaLead(null)).toBe("/leads/nuevo");
    expect(rutaClasicaLead(L)).toBe(`/leads/${L}`);
  });
  it("prueba", () => {
    expect(rutaClasicaPruebaAsistente(null)).toBe("/pruebas-gratuitas/nueva");
    expect(rutaClasicaPruebaAsistente({ tipo: "lead", id: L })).toBe(`/pruebas-gratuitas/nueva?lead_id=${L}`);
    expect(rutaClasicaPruebaAsistente({ tipo: "customer", id: C }, K)).toBe(`/pruebas-gratuitas/${K}`);
  });
});
