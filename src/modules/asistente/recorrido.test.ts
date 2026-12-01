import { describe, expect, it } from "vitest";
import { numeroDePaso, pasoDeRecorrido, type DatosRecorrido } from "./recorrido";

const base = (over: Partial<DatosRecorrido> = {}): DatosRecorrido => ({
  cliente: { id: "c1", datosCompletos: true },
  propuestas: [],
  contratos: [],
  tieneCuentaBancaria: false,
  ...over,
});

const prop = (status: string, lineas = 1, extra: Partial<{ id: string; conContrato: boolean; updated_at: string }> = {}) => ({
  id: extra.id ?? `p-${status}`,
  status,
  lineas,
  conContrato: extra.conContrato ?? false,
  updated_at: extra.updated_at ?? "2026-11-01T00:00:00Z",
});

const contrato = (status: string, signed: boolean, pend = 0, created_at = "2026-11-02T00:00:00Z") => ({
  id: `k-${status}`,
  status,
  signed_at: signed ? "2026-11-03T00:00:00Z" : null,
  pagosALaFirmaPendientes: pend,
  created_at,
});

describe("pasoDeRecorrido", () => {
  it("sin cliente es un lead", () => {
    expect(pasoDeRecorrido(base({ cliente: null }))).toEqual({ paso: "lead" });
  });

  it("cliente sin datos → paso 1; con datos y sin propuesta → paso 2", () => {
    expect(pasoDeRecorrido(base({ cliente: { id: "c", datosCompletos: false } }))).toEqual({ paso: 1 });
    expect(pasoDeRecorrido(base())).toEqual({ paso: 2, propuestaId: null, soloLectura: false });
  });

  it("propuesta sin líneas → paso 2 editable", () => {
    expect(pasoDeRecorrido(base({ propuestas: [prop("draft", 0)] }))).toMatchObject({ paso: 2, soloLectura: false });
  });

  it("propuesta pendiente de aprobación → paso 2 en lectura", () => {
    expect(pasoDeRecorrido(base({ propuestas: [prop("pending_approval")] }))).toMatchObject({
      paso: 2,
      soloLectura: true,
      motivo: "esperando_aprobacion",
    });
  });

  it("propuesta con líneas: sin IBAN → 3, con IBAN → 4", () => {
    expect(pasoDeRecorrido(base({ propuestas: [prop("draft")] }))).toMatchObject({ paso: 3 });
    expect(pasoDeRecorrido(base({ propuestas: [prop("sent")], tieneCuentaBancaria: true }))).toMatchObject({
      paso: 4,
      contratoId: null,
    });
  });

  it("después de guardar la cuenta en el paso 3, el recorrido pasa al 4", () => {
    const antes = base({ propuestas: [prop("draft", 1, { id: "p1" })] });
    expect(pasoDeRecorrido(antes)).toEqual({ paso: 3, propuestaId: "p1" });
    expect(pasoDeRecorrido({ ...antes, tieneCuentaBancaria: true })).toEqual({
      paso: 4,
      propuestaId: "p1",
      contratoId: null,
    });
  });

  it("al contado sin IBAN se salta el paso 3 (como el modal de firma); con cuotas o sin plan, no", () => {
    const con = (plan: string | null | undefined) =>
      pasoDeRecorrido(base({ propuestas: [{ ...prop("draft"), plan }] }));
    expect(con("cash")).toMatchObject({ paso: 4, contratoId: null });
    expect(con("rental")).toMatchObject({ paso: 3 });
    expect(con("renting")).toMatchObject({ paso: 3 });
    expect(con("financing")).toMatchObject({ paso: 3 });
    expect(con(null)).toMatchObject({ paso: 3 });
    expect(con(undefined)).toMatchObject({ paso: 3 });
  });

  it("propuesta aceptada sin contrato → 4", () => {
    expect(pasoDeRecorrido(base({ propuestas: [prop("accepted")] }))).toMatchObject({ paso: 4, contratoId: null });
  });

  it("contrato sin firmar → 4; firmado con pago a la firma pendiente → 5; firmado sin pendientes → fin", () => {
    expect(pasoDeRecorrido(base({ contratos: [contrato("draft", false)] }))).toMatchObject({ paso: 4, contratoId: "k-draft" });
    expect(pasoDeRecorrido(base({ contratos: [contrato("pending_data", true, 1)] }))).toEqual({
      paso: 5,
      contratoId: "k-pending_data",
    });
    expect(pasoDeRecorrido(base({ contratos: [contrato("signed", true, 0)] }))).toEqual({
      paso: "fin",
      contratoId: "k-signed",
    });
  });

  it("ignora contratos cancelados, activos y completados y propuestas cerradas o ya contratadas", () => {
    const d = base({
      contratos: [contrato("cancelled", true), contrato("active", true), contrato("completed", true)],
      propuestas: [prop("rejected"), prop("expired"), prop("superseded"), prop("accepted", 1, { conContrato: true })],
    });
    expect(pasoDeRecorrido(d)).toEqual({ paso: 2, propuestaId: null, soloLectura: false });
  });

  it("con varias propuestas vivas coge la más reciente", () => {
    const d = base({
      propuestas: [
        prop("draft", 1, { id: "vieja", updated_at: "2026-10-01T00:00:00Z" }),
        prop("draft", 0, { id: "nueva", updated_at: "2026-11-20T00:00:00Z" }),
      ],
    });
    expect(pasoDeRecorrido(d)).toMatchObject({ paso: 2, propuestaId: "nueva" });
  });

  it("el contrato en curso manda sobre una propuesta viva", () => {
    const d = base({ propuestas: [prop("draft")], contratos: [contrato("pending_signature", false)] });
    expect(pasoDeRecorrido(d)).toMatchObject({ paso: 4 });
  });

  it("numeroDePaso", () => {
    expect(numeroDePaso({ paso: "lead" })).toBe(1);
    expect(numeroDePaso({ paso: 3, propuestaId: "p" })).toBe(3);
    expect(numeroDePaso({ paso: "fin", contratoId: "k" })).toBe(5);
  });
});
