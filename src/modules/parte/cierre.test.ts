import { describe, expect, it } from "vitest";
import { gruposCobro, verboEntrada, type PagoParte } from "./estado";
import { BORRADOR_VACIO, CADUCIDAD_BORRADOR_MS, claveBorrador, escribirBorrador, leerBorrador } from "./borrador";
import { errorMantenimiento, fraseConformidad } from "./cierre";

const pago = (p: Partial<PagoParte>): PagoParte => ({
  id: "x",
  concept: "Fianza",
  amount_cents: 7900,
  method: "cash",
  moment: "on_signature",
  status: "pending",
  ...p,
});

describe("gruposCobro (paso 4, Regla del Total)", () => {
  it("reparte en a cobrar hoy, domiciliado, oficina y ya cobrado", () => {
    const g = gruposCobro([
      pago({ id: "a" }),
      pago({ id: "b", method: "direct_debit", amount_cents: 2990 }),
      pago({ id: "c", cobrar_en_oficina: true, amount_cents: 1000 }),
      pago({ id: "d", status: "collected" }),
      pago({ id: "e", status: "validated" }),
      pago({ id: "f", moment: "on_installation", amount_cents: 5000 }),
    ]);
    expect(g.hoy.map((p) => p.id)).toEqual(["a", "f"]);
    expect(g.domiciliado.map((p) => p.id)).toEqual(["b"]);
    expect(g.oficina.map((p) => p.id)).toEqual(["c"]);
    expect(g.cobrado.map((p) => p.id)).toEqual(["d", "e"]);
    expect(g.totalHoyCents).toBe(12900);
  });

  it("un domiciliado ya cobrado en mano va a «Ya cobrado»", () => {
    const g = gruposCobro([pago({ method: "direct_debit", status: "collected" })]);
    expect(g.cobrado).toHaveLength(1);
    expect(g.domiciliado).toHaveLength(0);
    expect(g.totalHoyCents).toBe(0);
  });

  it("la cuota periódica no suma al total de hoy", () => {
    const g = gruposCobro([pago({ id: "a" }), pago({ id: "p", moment: "periodic", amount_cents: 2990 })]);
    expect(g.hoy.map((p) => p.id)).toEqual(["a"]);
    expect(g.periodicas.map((p) => p.id)).toEqual(["p"]);
    expect(g.totalHoyCents).toBe(7900);
  });

  it("anulado y rechazado no salen como cobrados", () => {
    const g = gruposCobro([pago({ id: "c", status: "cancelled" }), pago({ id: "r", status: "rejected" })]);
    expect(g.cobrado).toHaveLength(0);
    expect(g.anulados.map((p) => p.id)).toEqual(["c", "r"]);
    expect(g.totalHoyCents).toBe(0);
  });

  it("sin pagos, total cero", () => {
    expect(gruposCobro([]).totalHoyCents).toBe(0);
  });
});

describe("verboEntrada (Regla del Verbo)", () => {
  it("programada → Empezar; pausada → Reanudar", () => {
    expect(verboEntrada("scheduled", null)).toBe("Empezar");
    expect(verboEntrada("paused", 3)).toBe("Reanudar");
  });
  it("en curso → Seguir con el paso y su nombre", () => {
    expect(verboEntrada("in_progress", 4)).toBe("Seguir · paso 4 Cobro");
    expect(verboEntrada("in_progress", null)).toBe("Seguir");
  });
  it("cerrada, cancelada o parada → sin entrada", () => {
    expect(verboEntrada("completed", 6)).toBeNull();
    expect(verboEntrada("cancelled", null)).toBeNull();
    expect(verboEntrada("incident_pending", null)).toBeNull();
  });
});

describe("borrador local (Nada se pierde, 24 h)", () => {
  const ahora = 1_800_000_000_000;
  it("la clave separa empresa, usuario e instalación", () => {
    expect(claveBorrador("e", "u", "i")).toBe("parte-borrador:e:u:i");
  });
  it("lo escrito se vuelve a leer", () => {
    const b = { valoracion: 4, comentario: "Muy limpio", notas: "Toma en la cocina", alcance: "todo" as const };
    expect(leerBorrador(escribirBorrador(b, ahora), ahora + 1000)).toEqual(b);
  });
  it("caducado, roto o vacío → vacío", () => {
    const b = { ...BORRADOR_VACIO, valoracion: 5 };
    expect(leerBorrador(escribirBorrador(b, ahora), ahora + CADUCIDAD_BORRADOR_MS)).toEqual(BORRADOR_VACIO);
    expect(leerBorrador("{no es json", ahora)).toEqual(BORRADOR_VACIO);
    expect(leerBorrador(null, ahora)).toEqual(BORRADOR_VACIO);
  });
  it("una valoración fuera de 1 a 5 no cuenta", () => {
    expect(leerBorrador(JSON.stringify({ valoracion: 9, guardadoEn: ahora }), ahora).valoracion).toBeNull();
  });
});

describe("cierre: mantenimiento de siempre y frase de la firma", () => {
  it("valida los meses como la acción", () => {
    expect(errorMantenimiento({ periodicidad: 6, meses: "24" })).toBeNull();
    expect(errorMantenimiento({ periodicidad: 6, meses: "" })).not.toBeNull();
    expect(errorMantenimiento({ periodicidad: 6, meses: "300" })).not.toBeNull();
    // 600 = «indefinido» (alquiler): no puede frenar el cierre del técnico.
    expect(errorMantenimiento({ periodicidad: 6, meses: "600" })).toBeNull();
    expect(errorMantenimiento({ periodicidad: 12, meses: "6" })).not.toBeNull();
  });
  it("frase de conformidad", () => {
    expect(fraseConformidad(2, "Calle Mayor 4")).toBe("Conforme con la instalación de 2 equipos en Calle Mayor 4.");
    expect(fraseConformidad(1, null)).toBe("Conforme con la instalación de 1 equipo.");
    expect(fraseConformidad(0, null)).toBe("Conforme con la instalación.");
  });
});
