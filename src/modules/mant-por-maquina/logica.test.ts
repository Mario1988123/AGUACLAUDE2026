import { describe, expect, it } from "vitest";
import {
  caminoMantenimiento,
  columnasLineaContrato,
  condicionesDeMaquina,
  decisionAlCerrar,
  esMesesIndefinido,
  MESES_MANT_INDEFINIDO,
  mesesIncluidosDeLinea,
  planSerieMaquinas,
  seCobraConDecision,
  textoCondiciones,
  totalVisitasCobertura,
  type CondicionesMant,
  type MaquinaSerie,
} from "./logica";

// Día en hora de Madrid (la serie conserva la hora de pared de Madrid).
const dia = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const incl = (p: number, meses: number): CondicionesMant => ({
  incluido: true,
  periodicidadMeses: p,
  mesesIncluidos: meses,
  hasta: null,
  precioCents: null,
});

describe("totalVisitasCobertura", () => {
  it("48 meses cada 12 → 3 (la del 48 no se hace)", () => {
    expect(totalVisitasCobertura(48, 12)).toBe(3);
  });
  it("50 meses cada 12 → 4", () => {
    expect(totalVisitasCobertura(50, 12)).toBe(4);
  });
  it("12 cada 12 → 0; datos raros → 0", () => {
    expect(totalVisitasCobertura(12, 12)).toBe(0);
    expect(totalVisitasCobertura(0, 12)).toBe(0);
    expect(totalVisitasCobertura(24, 0)).toBe(0);
  });
});

describe("columnasLineaContrato", () => {
  const ahora = new Date("2026-12-02T10:00:00Z");
  it("incluido: periodicidad y meses desde «cubierto hasta»", () => {
    const c = columnasLineaContrato(
      {
        maintenance_included: true,
        maintenance_periodicity_months: 6,
        maintenance_until_date: "2030-12-02",
        maintenance_price_cents: 3000,
      },
      ahora,
      48,
    );
    expect(c.maintenance_included).toBe(true);
    expect(c.maintenance_periodicity_months).toBe(6);
    expect(c.maintenance_months_included).toBe(48);
    expect(c.maintenance_until_date).toBe("2030-12-02");
    // El precio solo cuenta cuando NO está incluido.
    expect(c.maintenance_price_cents).toBeNull();
  });
  it("incluido sin fecha ni periodicidad → duración del contrato y cada 12", () => {
    const c = columnasLineaContrato(
      {
        maintenance_included: true,
        maintenance_periodicity_months: null,
        maintenance_until_date: null,
        maintenance_price_cents: null,
      },
      ahora,
      36,
    );
    expect(c.maintenance_periodicity_months).toBe(12);
    expect(c.maintenance_months_included).toBe(36);
  });
  it("no incluido: guarda precio y periodicidad, sin meses", () => {
    const c = columnasLineaContrato(
      {
        maintenance_included: false,
        maintenance_periodicity_months: 12,
        maintenance_until_date: null,
        maintenance_price_cents: 4500,
      },
      ahora,
      48,
    );
    expect(c).toEqual({
      maintenance_included: false,
      maintenance_periodicity_months: 12,
      maintenance_months_included: null,
      maintenance_until_date: null,
      maintenance_price_cents: 4500,
    });
  });
  it("mesesIncluidosDeLinea sin datos → 12", () => {
    expect(mesesIncluidosDeLinea(null, ahora, null)).toBe(12);
  });
  it("indefinido (alquiler): 600 meses y sin fecha, aunque llegue una", () => {
    const c = columnasLineaContrato(
      {
        maintenance_included: true,
        maintenance_periodicity_months: 12,
        maintenance_until_date: "2030-12-02",
        maintenance_price_cents: null,
        maintenance_indefinido: true,
      },
      ahora,
      12,
    );
    expect(c.maintenance_months_included).toBe(MESES_MANT_INDEFINIDO);
    expect(c.maintenance_until_date).toBeNull();
    expect(esMesesIndefinido(c.maintenance_months_included)).toBe(true);
  });
  it("indefinido sin incluido no cuenta", () => {
    const c = columnasLineaContrato(
      {
        maintenance_included: false,
        maintenance_periodicity_months: 12,
        maintenance_until_date: null,
        maintenance_price_cents: 4500,
        maintenance_indefinido: true,
      },
      ahora,
      12,
    );
    expect(c.maintenance_months_included).toBeNull();
    expect(c.maintenance_price_cents).toBe(4500);
  });
});

describe("caminoMantenimiento (contratos existentes no cambian)", () => {
  it("líneas sin condiciones (contrato de siempre) → por contrato", () => {
    expect(caminoMantenimiento([{}, { maintenance_included: null }])).toBe("por_contrato");
  });
  it("sin líneas o lectura fallida → por contrato", () => {
    expect(caminoMantenimiento([])).toBe("por_contrato");
    expect(caminoMantenimiento(null)).toBe("por_contrato");
  });
  it("alguna línea con condiciones (aunque sea «no incluido») → por máquina", () => {
    expect(caminoMantenimiento([{ maintenance_included: false }])).toBe("por_maquina");
    expect(caminoMantenimiento([{ maintenance_included: null }, { maintenance_included: true }])).toBe(
      "por_maquina",
    );
  });
});

describe("condicionesDeMaquina", () => {
  it("manda la máquina; si no tiene, su línea", () => {
    const linea = { maintenance_included: true, maintenance_periodicity_months: 6, maintenance_months_included: 24 };
    expect(condicionesDeMaquina({ mant_incluido_contrato: true, mant_periodicidad_meses: 12 }, linea)?.periodicidadMeses).toBe(12);
    expect(condicionesDeMaquina({}, linea)?.periodicidadMeses).toBe(6);
    expect(condicionesDeMaquina({}, null)).toBeNull();
  });
  it("texto para la ficha", () => {
    expect(textoCondiciones(incl(12, 48))).toBe("Mantenimiento incluido · cada 12 meses · 48 meses");
    expect(textoCondiciones(incl(12, MESES_MANT_INDEFINIDO))).toBe(
      "Mantenimiento incluido · cada 12 meses · indefinido",
    );
    expect(
      textoCondiciones({ incluido: false, periodicidadMeses: 12, mesesIncluidos: null, hasta: null, precioCents: 4500 }),
    ).toBe("Mantenimiento no incluido · cada 12 meses · 45,00 € por visita");
  });
});

describe("planSerieMaquinas", () => {
  const ancla = new Date("2026-01-15");
  const base = {
    ancla,
    ahora: new Date("2026-01-16T09:00:00Z"),
    hasta: new Date("2027-01-31T00:00:00Z"),
    existentes: [],
    mesesPorDefecto: 12,
  };
  const maq = (id: string, c: CondicionesMant | null, installedAt = "2026-01-15", sin = false): MaquinaSerie => ({
    id,
    installedAt,
    condiciones: c,
    sinMantenimiento: sin,
  });

  it("cada máquina programa su serie anclada al inicio del contrato", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [maq("a", incl(12, 48)), maq("b", incl(6, 48))],
    });
    expect(r.filter((x) => x.equipoId === "a").map((x) => dia(x.fecha.toISOString()))).toEqual(["2027-01-15"]);
    expect(r.filter((x) => x.equipoId === "b").map((x) => dia(x.fecha.toISOString()))).toEqual([
      "2026-07-15",
      "2027-01-15",
    ]);
  });

  it("máquina instalada después: sigue el calendario del contrato y nada antes de instalarla", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [maq("tarde", incl(6, 48), "2026-08-01")],
    });
    // La de julio (antes de instalarla) no; la de enero, anclada al 15.
    expect(r.map((x) => dia(x.fecha.toISOString()))).toEqual(["2027-01-15"]);
  });

  it("no incluido, sin periodicidad, Horeca o extra → sin visitas", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [
        maq("no", { ...incl(12, 48), incluido: false }),
        maq("sinp", { ...incl(12, 48), periodicidadMeses: null }),
        maq("horeca", incl(12, 48), "2026-01-15", true),
        maq("nada", null),
      ],
    });
    expect(r).toEqual([]);
  });

  it("una visita puntual o de garantía a ±7 días no tapa la contratada (M6)", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [maq("b", incl(6, 48))],
      existentes: [
        { customer_equipment_id: "b", scheduled_at: "2026-07-17T08:00:00Z", original_scheduled_at: null, kind: "one_off" },
        { customer_equipment_id: "b", scheduled_at: "2027-01-14T08:00:00Z", original_scheduled_at: null, kind: "warranty" },
      ],
    });
    expect(r.map((x) => dia(x.fecha.toISOString()))).toEqual(["2026-07-15", "2027-01-15"]);
    const conContratada = planSerieMaquinas({
      ...base,
      maquinas: [maq("b", incl(6, 48))],
      existentes: [
        { customer_equipment_id: "b", scheduled_at: "2026-07-17T08:00:00Z", original_scheduled_at: null, kind: "contracted" },
      ],
    });
    expect(conContratada.map((x) => dia(x.fecha.toISOString()))).toEqual(["2027-01-15"]);
  });

  it("no duplica: misma fecha (±7 días) o visita movida (fecha original)", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [maq("b", incl(6, 48))],
      existentes: [
        { customer_equipment_id: "b", scheduled_at: "2026-07-19T08:00:00Z", original_scheduled_at: null },
        { customer_equipment_id: "b", scheduled_at: "2027-02-20T08:00:00Z", original_scheduled_at: "2027-01-15T00:00:00Z" },
      ],
    });
    expect(r).toEqual([]);
  });

  it("una visita de OTRA máquina no tapa la de esta", () => {
    const r = planSerieMaquinas({
      ...base,
      maquinas: [maq("a", incl(12, 48))],
      existentes: [{ customer_equipment_id: "otra", scheduled_at: "2027-01-15T00:00:00Z" }],
    });
    expect(r).toHaveLength(1);
  });

  it("idempotente: lo creado en una pasada no se vuelve a crear en la siguiente", () => {
    const maquinas = [maq("a", incl(6, 48)), maq("b", incl(12, 48))];
    const primera = planSerieMaquinas({ ...base, maquinas });
    const existentes = primera.map((x) => ({
      customer_equipment_id: x.equipoId,
      scheduled_at: x.fecha.toISOString(),
      original_scheduled_at: x.fecha.toISOString(),
    }));
    expect(planSerieMaquinas({ ...base, maquinas, existentes })).toEqual([]);
  });

  it("respeta la cobertura: 24 meses cada 12 → solo la del mes 12", () => {
    const r = planSerieMaquinas({
      ...base,
      hasta: new Date("2029-01-31T00:00:00Z"),
      maquinas: [maq("a", incl(12, 24))],
    });
    expect(r.map((x) => dia(x.fecha.toISOString()))).toEqual(["2027-01-15"]);
  });

  it("sin meses propios usa los del contrato", () => {
    const r = planSerieMaquinas({
      ...base,
      hasta: new Date("2029-01-31T00:00:00Z"),
      mesesPorDefecto: 36,
      maquinas: [maq("a", { ...incl(12, 0), mesesIncluidos: null })],
    });
    expect(r).toHaveLength(2);
  });
});

describe("decisión de cobro de la visita extra", () => {
  it("lo decidido manda sobre k > N", () => {
    expect(seCobraConDecision("cobrar", false)).toBe(true);
    expect(seCobraConDecision("garantia", true)).toBe(false);
    expect(seCobraConDecision("pendiente_decidir", true)).toBe(true);
    expect(seCobraConDecision(null, false)).toBe(false);
  });
  it("pendiente de decidir obliga a elegir al cerrar", () => {
    expect(() => decisionAlCerrar("pendiente_decidir", null)).toThrow(/cobra o entra en garantía/);
    expect(decisionAlCerrar("pendiente_decidir", "garantia")).toBe("garantia");
    expect(decisionAlCerrar("cobrar", null)).toBe("cobrar");
    expect(decisionAlCerrar("cobrar", "garantia", true)).toBe("garantia");
  });
  it("ya decidida: el técnico no la cambia al cerrar, la oficina sí", () => {
    expect(decisionAlCerrar("cobrar", "garantia")).toBe("cobrar");
    expect(decisionAlCerrar("garantia", "cobrar", false)).toBe("garantia");
    expect(decisionAlCerrar("garantia", "cobrar", true)).toBe("cobrar");
  });
  it("visita normal: se ignora lo enviado", () => {
    expect(decisionAlCerrar(null, "cobrar")).toBeNull();
    expect(decisionAlCerrar(null, null)).toBeNull();
  });
});
