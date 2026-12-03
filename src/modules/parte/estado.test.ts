import { describe, expect, it } from "vitest";
import {
  bloqueosInicio,
  cuantasFaltan,
  lineaOrigen,
  pasosHechos,
  pasoDeParte,
  queFaltaParte,
  textoGps,
  type DatosEstadoParte,
} from "./estado";

const BASE: DatosEstadoParte = {
  status: "scheduled",
  has_previous_damage: null,
  needs_countertop_drilling: null,
  firmas: [],
  fotos: [],
  pagos: [],
};

const con = (p: Partial<DatosEstadoParte>): DatosEstadoParte => ({ ...BASE, ...p });
const FINAL = { signer_role: "customer", context: "final" };
const INICIAL = { signer_role: "customer", context: "initial_state" };
const FOTOS = [{ category: "equipment" }, { category: "connection" }];
const PENDIENTE = { id: "p", concept: "Fianza", amount_cents: 7900, method: "cash", moment: "on_signature", status: "pending" };

describe("pasoDeParte (el paso se calcula del servidor)", () => {
  it("sin empezar → Llegada", () => {
    expect(pasoDeParte(BASE)).toEqual({ paso: 1, alcanzable: 1 });
  });

  it("empezado y sitio sin contestar → Estado del sitio (B7)", () => {
    expect(pasoDeParte(con({ status: "in_progress" }))).toEqual({ paso: 2, alcanzable: 2 });
  });

  it("sitio con desperfecto sin firma → sigue en el 2", () => {
    expect(pasoDeParte(con({ status: "in_progress", has_previous_damage: true, needs_countertop_drilling: false })).paso).toBe(2);
    expect(
      pasoDeParte(con({ status: "in_progress", has_previous_damage: true, needs_countertop_drilling: false, firmas: [INICIAL] })).paso,
    ).toBe(3);
  });

  it("sin las dos fotos → Equipos y fotos", () => {
    const d = con({ status: "paused", has_previous_damage: false, needs_countertop_drilling: false, fotos: [{ category: "equipment" }] });
    expect(pasoDeParte(d)).toEqual({ paso: 3, alcanzable: 3 });
  });

  it("cobro pendiente → paso 4, pero no frena la firma (respuesta 1)", () => {
    const d = con({ status: "in_progress", has_previous_damage: false, needs_countertop_drilling: false, fotos: FOTOS, pagos: [PENDIENTE] });
    expect(pasoDeParte(d)).toEqual({ paso: 4, alcanzable: 5 });
  });

  it("todo menos la firma → 5; con firma → 6", () => {
    const d = con({ status: "in_progress", has_previous_damage: false, needs_countertop_drilling: false, fotos: FOTOS });
    expect(pasoDeParte(d)).toEqual({ paso: 5, alcanzable: 5 });
    expect(pasoDeParte({ ...d, firmas: [FINAL] })).toEqual({ paso: 6, alcanzable: 6 });
  });
});

describe("queFaltaParte", () => {
  it("lista en el orden de los pasos y cuenta lo que falta", () => {
    const items = queFaltaParte(BASE);
    expect(items.map((i) => i.clave)).toEqual(["llegada", "sitio", "foto_equipo", "foto_conexion", "cobro", "firma"]);
    expect(cuantasFaltan(items)).toBe(5);
  });

  it("la firma del sitio solo aparece si se marcó algo", () => {
    const sin = queFaltaParte(con({ status: "in_progress", has_previous_damage: false, needs_countertop_drilling: false }));
    expect(sin.some((i) => i.clave === "sitio_firma")).toBe(false);
    const conAgujero = queFaltaParte(con({ status: "in_progress", has_previous_damage: false, needs_countertop_drilling: true }));
    expect(conAgujero.find((i) => i.clave === "sitio_firma")?.hecho).toBe(false);
  });

  it("un cobro pendiente sale con concepto e importe", () => {
    const items = queFaltaParte(con({ pagos: [PENDIENTE] }));
    expect(items.find((i) => i.clave === "cobro_p")?.texto).toBe("Cobrar Fianza · 79,00 €");
  });

  it("un pago «al instalar» pendiente sale aunque cuente como gestionado (el cierre lo pide)", () => {
    const items = queFaltaParte(con({ pagos: [{ ...PENDIENTE, moment: "on_installation" }] }));
    expect(items.some((i) => i.clave === "cobro_p" && !i.hecho)).toBe(true);
  });

  it("domiciliado o dejado para la oficina no sale", () => {
    for (const p of [{ ...PENDIENTE, method: "direct_debit" }, { ...PENDIENTE, cobrar_en_oficina: true }]) {
      const items = queFaltaParte(con({ pagos: [p] }));
      expect(items.find((i) => i.clave === "cobro")?.hecho).toBe(true);
    }
  });
});

describe("bloqueosInicio (copia del paso 1 del clásico)", () => {
  const ahora = Date.parse("2026-12-02T10:00:00Z");
  const base = {
    status: "scheduled",
    contratoId: "c1",
    contratoEstado: "signed",
    incidenciaAbierta: false,
    scheduledAt: "2026-12-02T09:00:00Z",
    ahora,
  };

  it("hoy, contrato firmado y sin incidencias → nada", () => {
    expect(bloqueosInicio(base)).toEqual([]);
  });

  it("contrato sin firmar → con acción para abrirlo", () => {
    const b = bloqueosInicio({ ...base, contratoEstado: "pending_signature" });
    expect(b.map((x) => x.clave)).toEqual(["contrato"]);
    expect(b[0]?.accion?.href).toBe("/contratos/c1");
  });

  it("pending_data firmado (IBAN por validar) no bloquea; sin firma sí (I6)", () => {
    expect(bloqueosInicio({ ...base, contratoEstado: "pending_data", contratoFirmadoEn: "2026-12-01T10:00:00Z" })).toEqual([]);
    expect(bloqueosInicio({ ...base, contratoEstado: "pending_data" }).map((x) => x.clave)).toEqual(["contrato"]);
    expect(bloqueosInicio({ ...base, contratoEstado: "draft", contratoFirmadoEn: null }).map((x) => x.clave)).toEqual(["contrato"]);
  });

  it("sin estado de contrato (sin contrato) no bloquea", () => {
    expect(bloqueosInicio({ ...base, contratoEstado: null })).toEqual([]);
  });

  it("incidencia, sin fecha, ventana ±24 h", () => {
    expect(bloqueosInicio({ ...base, incidenciaAbierta: true }).map((x) => x.clave)).toEqual(["incidencia"]);
    expect(bloqueosInicio({ ...base, scheduledAt: null }).map((x) => x.clave)).toEqual(["sin_fecha"]);
    expect(bloqueosInicio({ ...base, scheduledAt: "2026-12-04T10:00:00Z" })[0]).toMatchObject({ clave: "pronto", texto: "Faltan unas 48 h" });
    expect(bloqueosInicio({ ...base, scheduledAt: "2026-11-30T10:00:00Z" }).map((x) => x.clave)).toEqual(["pasada"]);
  });

  it("ya empezado: solo cuenta el contrato", () => {
    expect(bloqueosInicio({ ...base, status: "in_progress", incidenciaAbierta: true, scheduledAt: null })).toEqual([]);
  });
});

describe("textoGps (escrito y persistente)", () => {
  it("cuatro casos", () => {
    expect(textoGps({ lat: null, lng: null, metros: null, lejos: null }).texto).toBe("Sin GPS del dispositivo");
    expect(textoGps({ lat: 39, lng: 2, metros: null, lejos: null }).texto).toBe("Sin dirección para comparar");
    expect(textoGps({ lat: 39, lng: 2, metros: 40, lejos: false })).toEqual({ texto: "A 40 m de la dirección", tono: "bien" });
    expect(textoGps({ lat: 39, lng: 2, metros: 900, lejos: true }).tono).toBe("aviso");
  });
});

describe("lineaOrigen (Regla de lo que Sale)", () => {
  const mia = { nombre: "Furgoneta Sandro", esFurgoneta: true, esLaMia: true };
  it("con stock de sobra en tu furgoneta", () => {
    expect(lineaOrigen({ principal: mia, hay: 2, necesita: 1 })).toEqual({ texto: "Sale de tu furgoneta · quedan 2", falta: false });
  });
  it("furgoneta ajena o almacén puesto a mano: por su nombre", () => {
    expect(lineaOrigen({ principal: { ...mia, esLaMia: false }, hay: 1, necesita: 1 }).texto).toBe("Sale de Furgoneta Sandro · quedan 1");
  });
  it("sin unidades suficientes avisa del «¿De dónde lo has cogido?»", () => {
    const r = lineaOrigen({ principal: mia, hay: 0, necesita: 1 });
    expect(r.falta).toBe(true);
    expect(r.texto).toContain("no queda ninguno");
  });
  it("sin furgoneta", () => {
    expect(lineaOrigen({ principal: null, hay: 0, necesita: 1 }).falta).toBe(true);
  });
});

describe("pasosHechos (barra)", () => {
  it("un pago «al instalar» pendiente no marca el cobro como hecho", () => {
    const d = con({ status: "in_progress", has_previous_damage: false, needs_countertop_drilling: false, pagos: [{ ...PENDIENTE, moment: "on_installation" }] });
    expect([...pasosHechos(d)].sort()).toEqual([1, 2]);
    expect([...pasosHechos({ ...d, pagos: [] })].sort()).toEqual([1, 2, 4]);
  });
});
