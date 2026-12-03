import { describe, expect, it } from "vitest";
import { duracionAlquilerAlPrimerEquipo, permanenciaDeAlquiler } from "./linea-por-defecto";
import { anadirModeloAlEstado } from "@/modules/asistente/paso-tarifas";
import type { ProductForProposal } from "@/modules/products/actions";

const plan = (o: Partial<ProductForProposal["plans"][number]>): ProductForProposal["plans"][number] => ({
  plan_type: "rental",
  duration_months: null,
  permanence_months: null,
  monthly_price_cents: 3290,
  total_price_cents: 0,
  monthly_price_individual_cents: 3290,
  total_price_individual_cents: null,
  monthly_price_business_cents: null,
  total_price_business_cents: null,
  min_authorized_cents: null,
  absolute_min_cents: null,
  ...o,
});

const directBasic: ProductForProposal = {
  id: "db",
  name: "Infinity Direct basic",
  main_image_url: null,
  plans: [plan({ duration_months: 12, permanence_months: 12 })],
} as ProductForProposal;

describe("permanencia del alquiler según la tarifa (I5)", () => {
  it("lee permanence_months y, si no, duration_months", () => {
    expect(permanenciaDeAlquiler([plan({ permanence_months: 12 })])).toBe(12);
    expect(permanenciaDeAlquiler([plan({ duration_months: 24 })])).toBe(24);
    expect(permanenciaDeAlquiler([plan({})])).toBeNull();
    expect(permanenciaDeAlquiler([plan({ plan_type: "cash", permanence_months: 12 })])).toBeNull();
  });
  it("con la duración por defecto manda la tarifa; tocada a mano, se respeta", () => {
    expect(duracionAlquilerAlPrimerEquipo(48, directBasic.plans)).toBe(12);
    expect(duracionAlquilerAlPrimerEquipo(null, directBasic.plans)).toBe(12);
    expect(duracionAlquilerAlPrimerEquipo(36, directBasic.plans)).toBe(36);
    expect(duracionAlquilerAlPrimerEquipo(48, [plan({})])).toBe(48);
  });
  it("asistente: el primer equipo de alquiler pone 12 meses, no 48", () => {
    const e = anadirModeloAlEstado({ modalidad: "alquiler", duracion: 48, lineas: [] }, directBasic, "rental", null);
    expect(e.duracion).toBe(12);
    expect(e.lineas).toHaveLength(1);
    // El segundo equipo no cambia la duración.
    const e2 = anadirModeloAlEstado({ ...e, duracion: 48 }, directBasic, "rental", null);
    expect(e2.duracion).toBe(48);
  });
  it("contado y renting no tocan la duración", () => {
    expect(anadirModeloAlEstado({ modalidad: "renting", duracion: 24, lineas: [] }, directBasic, "renting", null).duracion).toBe(24);
  });
});
