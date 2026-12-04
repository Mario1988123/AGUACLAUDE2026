import { describe, expect, it } from "vitest";
import {
  DIAS_BORRADOR_VIEJO,
  diasAtascada,
  motivoAtasco,
  puedeLimpiarPruebas,
  sePuedeReagendar,
  textoMotivoCierre,
  type PruebaParaAtasco,
} from "./atascadas-logica";

const ahora = new Date("2026-12-04T10:00:00Z");
const hace = (dias: number) => new Date(ahora.getTime() - dias * 86_400_000).toISOString();
const base: PruebaParaAtasco = {
  status: "draft",
  created_at: hace(1),
  scheduled_at: null,
  expires_at: null,
  decided_outcome: null,
};

describe("pruebas atascadas: motivo", () => {
  it("agendada con la fecha pasada hace más de un día = sin instalar", () => {
    expect(motivoAtasco({ ...base, status: "scheduled", scheduled_at: hace(3) }, ahora)).toBe("sin_instalar");
    expect(motivoAtasco({ ...base, status: "scheduled", scheduled_at: hace(0.5) }, ahora)).toBeNull();
    expect(motivoAtasco({ ...base, status: "scheduled", scheduled_at: hace(-2) }, ahora)).toBeNull();
  });

  it("instalada con los días vencidos o caducada = sin decisión", () => {
    expect(motivoAtasco({ ...base, status: "installed", expires_at: hace(1) }, ahora)).toBe("sin_decision");
    expect(motivoAtasco({ ...base, status: "installed", expires_at: hace(-5) }, ahora)).toBeNull();
    expect(motivoAtasco({ ...base, status: "expired" }, ahora)).toBe("sin_decision");
  });

  it("borrador viejo a partir de dos semanas", () => {
    expect(motivoAtasco({ ...base, created_at: hace(DIAS_BORRADOR_VIEJO + 1) }, ahora)).toBe("borrador_viejo");
    expect(motivoAtasco({ ...base, created_at: hace(3) }, ahora)).toBeNull();
  });

  it("con decisión o en estados finales nunca está atascada", () => {
    expect(motivoAtasco({ ...base, status: "expired", decided_outcome: "rejected" }, ahora)).toBeNull();
    for (const status of ["accepted", "rejected", "removed"]) {
      expect(motivoAtasco({ ...base, status, created_at: hace(100) }, ahora)).toBeNull();
    }
  });

  it("días atascada según el motivo", () => {
    expect(diasAtascada({ ...base, status: "scheduled", scheduled_at: hace(10) }, "sin_instalar", ahora)).toBe(10);
    expect(diasAtascada({ ...base, status: "installed", expires_at: hace(4) }, "sin_decision", ahora)).toBe(4);
    expect(diasAtascada({ ...base, status: "expired" }, "sin_decision", ahora)).toBe(0);
  });
});

describe("pruebas atascadas: acciones", () => {
  it("solo la oficina limpia", () => {
    const s = (roles: string[]) => ({ roles, is_superadmin: false });
    expect(puedeLimpiarPruebas(s(["company_admin"]))).toBe(true);
    expect(puedeLimpiarPruebas(s(["technical_director"]))).toBe(true);
    expect(puedeLimpiarPruebas(s(["commercial_director"]))).toBe(true);
    expect(puedeLimpiarPruebas(s(["sales_rep"]))).toBe(false);
    expect(puedeLimpiarPruebas(s(["installer"]))).toBe(false);
  });

  it("solo se devuelve a por agendar lo agendado, nunca lo instalado", () => {
    expect(sePuedeReagendar("scheduled")).toBe(true);
    expect(sePuedeReagendar("installed")).toBe(false);
    expect(sePuedeReagendar("expired")).toBe(false);
  });

  it("el motivo archivado se distingue y se recorta", () => {
    expect(textoMotivoCierre("  gestionada fuera  ", true)).toBe("Archivada: gestionada fuera");
    expect(textoMotivoCierre("no le gusta", false)).toBe("no le gusta");
    expect(textoMotivoCierre("x".repeat(400), false)).toHaveLength(300);
  });
});
