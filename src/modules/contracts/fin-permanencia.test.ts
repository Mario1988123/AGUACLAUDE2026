import { describe, expect, it } from "vitest";
import {
  diasHastaFinPermanencia,
  finPermanencia,
  inicioServicio,
  tocaAvisoFinPermanencia,
  type ContratoPermanencia,
} from "./fin-permanencia";

const base: ContratoPermanencia = {
  status: "active",
  permanence_months: 24,
  service_start_date: "2025-01-15",
  fecha_inicio_acordada: null,
};

describe("fin de permanencia", () => {
  it("inicio = service_start_date y, si falta, la fecha acordada", () => {
    expect(inicioServicio(base)).toBe("2025-01-15");
    expect(inicioServicio({ ...base, service_start_date: null, fecha_inicio_acordada: "2025-03-01" })).toBe("2025-03-01");
    expect(inicioServicio({ ...base, service_start_date: null })).toBeNull();
  });

  it("fin = inicio + meses de permanencia, sin desbordar el mes", () => {
    expect(finPermanencia(base)).toBe("2027-01-15");
    expect(finPermanencia({ ...base, service_start_date: "2025-01-31", permanence_months: 1 })).toBe("2025-02-28");
  });

  it("sin permanencia o sin inicio no hay fin", () => {
    expect(finPermanencia({ ...base, permanence_months: 0 })).toBeNull();
    expect(finPermanencia({ ...base, permanence_months: null })).toBeNull();
    expect(finPermanencia({ ...base, service_start_date: null })).toBeNull();
  });

  it("días hasta el fin solo para contratos activos", () => {
    expect(diasHastaFinPermanencia(base, "2026-12-16")).toBe(30);
    expect(diasHastaFinPermanencia({ ...base, status: "signed" }, "2026-12-16")).toBeNull();
  });

  it("avisa entre 30 y 0 días antes; ni antes ni después", () => {
    expect(tocaAvisoFinPermanencia(base, "2026-12-15")).toBe(false); // 31 días
    expect(tocaAvisoFinPermanencia(base, "2026-12-16")).toBe(true); // 30
    expect(tocaAvisoFinPermanencia(base, "2027-01-15")).toBe(true); // hoy
    expect(tocaAvisoFinPermanencia(base, "2027-01-16")).toBe(false); // ya pasó
    expect(tocaAvisoFinPermanencia({ ...base, status: "cancelled" }, "2026-12-20")).toBe(false);
  });
});
