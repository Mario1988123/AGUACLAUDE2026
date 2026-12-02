import { describe, expect, it } from "vitest";
import {
  NOTA_POSPUESTO,
  TEXTO_DOMICILIADO,
  aplicarDecision,
  esDomiciliado,
  estaPendiente,
  quiereDomiciliar,
  decisionInicial,
  decisionesIniciales,
  entradaCobro,
  pagosIniciales,
  porDecidir,
  queFaltaPaso5,
  textoDecision,
  textoEstadoPago,
  totalesCobro,
  validarCobro,
  ventaTerminada,
  type PagoInicial,
} from "./paso-cobro";
import { pasoDeRecorrido, type DatosRecorrido } from "./recorrido";

const pago = (over: Partial<PagoInicial> = {}): PagoInicial => ({
  id: "p1",
  concept: "Fianza · Osmosis",
  amount_cents: 7900,
  method: "transfer",
  moment: "on_signature",
  status: "pending",
  ...over,
});

describe("pagosIniciales", () => {
  it("se queda con lo de la firma y lo de la instalación, sin cancelados ni periódicos", () => {
    const lista = [
      pago({ id: "a" }),
      pago({ id: "b", moment: "on_installation", method: "cash" }),
      pago({ id: "c", moment: "periodic", method: "direct_debit" }),
      pago({ id: "d", moment: "intermediate" }),
      pago({ id: "e", status: "cancelled" }),
      pago({ id: "f", status: "rejected" }),
      pago({ id: "g", status: "validated" }),
    ];
    expect(pagosIniciales(lista).map((p) => p.id)).toEqual(["a", "b", "g"]);
  });
});

describe("porDecidir y ventaTerminada (mismo criterio que el recorrido)", () => {
  it("solo lo pendiente «a la firma» obliga a pasar por el paso 5", () => {
    expect(porDecidir(pago())).toBe(true);
    expect(porDecidir(pago({ moment: "on_installation" }))).toBe(false);
    expect(porDecidir(pago({ status: "collected_pending_validation" }))).toBe(false);
  });

  it("terminada cuando no queda nada a la firma, aunque quede la instalación", () => {
    expect(ventaTerminada([pago()])).toBe(false);
    expect(ventaTerminada([pago({ status: "collected_pending_validation" }), pago({ id: "i", moment: "on_installation" })])).toBe(true);
    expect(ventaTerminada([])).toBe(true);
  });

  it("paridad con pasoDeRecorrido: 5 mientras haya pendientes, fin cuando no", () => {
    const base = (n: number): DatosRecorrido => ({
      cliente: { id: "c", datosCompletos: true },
      propuestas: [],
      contratos: [{ id: "k", status: "signed", signed_at: "2026-12-01", pagosALaFirmaPendientes: n, created_at: "2026-12-01" }],
      tieneCuentaBancaria: true,
    });
    const pendientes = [pago(), pago({ id: "p2", moment: "on_installation" })];
    expect(pendientes.filter(porDecidir).length).toBe(1);
    expect(pasoDeRecorrido(base(pendientes.filter(porDecidir).length)).paso).toBe(5);
    const hechos = [pago({ moment: "on_installation" }), pago({ id: "p2", moment: "on_installation" })];
    expect(ventaTerminada(hechos)).toBe(true);
    expect(pasoDeRecorrido(base(hechos.filter(porDecidir).length)).paso).toBe("fin");
  });
});

describe("decisionInicial", () => {
  it("a la firma: sin elegir (la forma de la fila es la de por defecto del contrato)", () => {
    expect(decisionInicial(pago())).toEqual({ cuando: null, metodo: null });
  });
  it("ya al instalar: se queda así con su forma de pago", () => {
    expect(decisionInicial(pago({ moment: "on_installation", method: "cash" }))).toEqual({
      cuando: "on_installation",
      metodo: "cash",
    });
    expect(decisionInicial(pago({ moment: "on_installation", method: "direct_debit" }))).toEqual({
      cuando: "on_installation",
      metodo: null,
    });
  });
  it("solo para los pendientes", () => {
    const d = decisionesIniciales([pago(), pago({ id: "x", status: "validated" })]);
    expect(Object.keys(d)).toEqual(["p1"]);
  });
});

describe("validarCobro", () => {
  it("pide cuándo y, si es ahora, con qué", () => {
    expect(validarCobro([pago()], {}).map((e) => e.campo)).toEqual(["cuando"]);
    expect(validarCobro([pago()], { p1: { cuando: "now", metodo: null } }).map((e) => e.campo)).toEqual(["metodo"]);
    expect(validarCobro([pago()], { p1: { cuando: "now", metodo: "card" } })).toEqual([]);
  });
  it("al instalar no exige forma de pago", () => {
    expect(validarCobro([pago()], { p1: { cuando: "on_installation", metodo: null } })).toEqual([]);
  });
  it("la forma de pago va por concepto", () => {
    const lista = [pago(), pago({ id: "p2", concept: "1ª cuota" })];
    const errores = validarCobro(lista, {
      p1: { cuando: "now", metodo: "cash" },
      p2: { cuando: "now", metodo: null },
    });
    expect(errores).toEqual([{ pagoId: "p2", campo: "metodo", texto: "forma de pago de «1ª cuota»" }]);
  });
  it("ignora lo ya cobrado", () => {
    expect(validarCobro([pago({ status: "collected_pending_validation" })], {})).toEqual([]);
  });
  it("la domiciliación no pasa si la empresa no tiene GoCardless", () => {
    expect(validarCobro([pago()], { p1: { cuando: null, metodo: "direct_debit" } })[0]?.campo).toBe("metodo");
    expect(validarCobro([pago()], { p1: { cuando: null, metodo: "direct_debit" } }, false)[0]?.campo).toBe("metodo");
  });
  it("con GoCardless activo, domiciliar basta (sin «cuándo»)", () => {
    expect(validarCobro([pago()], { p1: { cuando: null, metodo: "direct_debit" } }, true)).toEqual([]);
  });
});

describe("queFaltaPaso5", () => {
  it("una línea por concepto pendiente, hecha cuando está decidido", () => {
    const lista = [pago(), pago({ id: "p2", concept: "1ª cuota" }), pago({ id: "p3", status: "validated" })];
    const items = queFaltaPaso5(lista, { p1: { cuando: "on_installation", metodo: null } });
    expect(items.map((i) => [i.clave, i.hecho])).toEqual([
      ["cobro-p1", true],
      ["cobro-p2", false],
    ]);
  });
});

describe("entradaCobro (misma entrada que CollectInline del clásico)", () => {
  it("ahora: when now + método, sin nota", () => {
    expect(entradaCobro(pago(), { cuando: "now", metodo: "bizum" })).toEqual({ when: "now", method: "bizum" });
  });
  it("al instalar: when on_installation con la nota del clásico", () => {
    expect(entradaCobro(pago(), { cuando: "on_installation", metodo: "cash" })).toEqual({
      when: "on_installation",
      method: "cash",
      notes: NOTA_POSPUESTO,
    });
    expect(entradaCobro(pago(), { cuando: "on_installation", metodo: null })).toEqual({
      when: "on_installation",
      notes: NOTA_POSPUESTO,
    });
  });
  it("la instalación que ya era al instalar y no cambia no se toca", () => {
    const inst = pago({ moment: "on_installation", method: "cash" });
    expect(entradaCobro(inst, { cuando: "on_installation", metodo: "cash" })).toBeNull();
    expect(entradaCobro(inst, { cuando: "on_installation", metodo: null })).toBeNull();
    expect(entradaCobro(inst, { cuando: "on_installation", metodo: "card" })?.method).toBe("card");
    expect(entradaCobro(inst, { cuando: "now", metodo: "cash" })).toEqual({ when: "now", method: "cash" });
  });
  it("nada para lo ya cobrado, lo sin decidir o la domiciliación", () => {
    expect(entradaCobro(pago({ status: "validated" }), { cuando: "now", metodo: "cash" })).toBeNull();
    expect(entradaCobro(pago(), { cuando: null, metodo: "cash" })).toBeNull();
    expect(entradaCobro(pago(), { cuando: "now", metodo: "direct_debit" })).toBeNull();
  });
});

describe("textos y totales", () => {
  it("explica el efecto en la caja como el servidor (efectivo a liquidar, resto a validar)", () => {
    expect(textoDecision(pago(), { cuando: "now", metodo: "cash" })).toMatch(/liquides/);
    expect(textoDecision(pago(), { cuando: "now", metodo: "card" })).toMatch(/valide/);
    expect(textoDecision(pago(), { cuando: "on_installation", metodo: null })).toMatch(/instalación/);
  });
  it("estado de lo ya gestionado", () => {
    expect(textoEstadoPago(pago({ status: "collected_pending_validation", method: "cash" }))).toBe(
      "Cobrado · Efectivo · pendiente de validar",
    );
    expect(textoEstadoPago(pago({ moment: "on_installation", method: "card" }))).toBe("Pendiente · al instalar · Tarjeta");
  });
  it("suma ahora, al instalar y ya cobrado", () => {
    const lista = [
      pago({ amount_cents: 1000 }),
      pago({ id: "p2", amount_cents: 2000 }),
      pago({ id: "p3", amount_cents: 500, status: "validated" }),
    ];
    expect(
      totalesCobro(lista, { p1: { cuando: "now", metodo: "cash" }, p2: { cuando: "on_installation", metodo: null } }),
    ).toEqual({ ahora: 1000, alInstalar: 2000, domiciliado: 0, yaCobrado: 500 });
  });
  it("lo domiciliado (registrado o elegido) suma aparte, no como cobrado", () => {
    const lista = [
      pago({ amount_cents: 1000, method: "direct_debit" }),
      pago({ id: "p2", amount_cents: 2000 }),
      pago({ id: "p3", amount_cents: 500, status: "validated", method: "direct_debit" }),
    ];
    expect(totalesCobro(lista, { p2: { cuando: null, metodo: "direct_debit" } })).toEqual({
      ahora: 0,
      alInstalar: 0,
      domiciliado: 3000,
      yaCobrado: 500,
    });
  });
});

describe("domiciliación del pago inicial", () => {
  const dom = pago({ method: "direct_debit" });
  it("un pago pendiente con direct_debit está domiciliado y ya gestionado", () => {
    expect(esDomiciliado(dom)).toBe(true);
    expect(estaPendiente(dom)).toBe(false);
    expect(porDecidir(dom)).toBe(false);
    expect(ventaTerminada([dom])).toBe(true);
    expect(esDomiciliado(pago({ method: "direct_debit", status: "validated" }))).toBe(false);
  });
  it("cobrado en mano deja de estar domiciliado", () => {
    expect(esDomiciliado(pago({ method: "cash", status: "collected_pending_validation" }))).toBe(false);
  });
  it("se enseña como «Domiciliado · lo cobra administración»", () => {
    expect(textoEstadoPago(dom)).toBe(TEXTO_DOMICILIADO);
  });
  it("quiereDomiciliar solo para lo pendiente sin gestionar", () => {
    expect(quiereDomiciliar(pago(), { cuando: null, metodo: "direct_debit" })).toBe(true);
    expect(quiereDomiciliar(dom, { cuando: null, metodo: "direct_debit" })).toBe(false);
    expect(quiereDomiciliar(pago(), { cuando: "now", metodo: "cash" })).toBe(false);
    expect(entradaCobro(pago(), { cuando: null, metodo: "direct_debit" })).toBeNull();
  });
  it("domiciliación y «cuándo» se excluyen", () => {
    expect(aplicarDecision({ cuando: "now", metodo: "cash" }, { metodo: "direct_debit" })).toEqual({
      cuando: null,
      metodo: "direct_debit",
    });
    expect(aplicarDecision({ cuando: null, metodo: "direct_debit" }, { cuando: "now" })).toEqual({ cuando: "now", metodo: null });
    expect(aplicarDecision({ cuando: "now", metodo: null }, { metodo: "card" })).toEqual({ cuando: "now", metodo: "card" });
    expect(aplicarDecision({ cuando: "now", metodo: "card" }, { cuando: "on_installation" })).toEqual({
      cuando: "on_installation",
      metodo: "card",
    });
  });
  it("texto de la confirmación", () => {
    expect(textoDecision(pago(), { cuando: null, metodo: "direct_debit" })).toMatch(/administración/);
  });
});
