import { describe, expect, it } from "vitest";
import { hayCambio, parcheEvento, parcheVisita } from "./sincronizar-cita-logica";

const visita = {
  status: "scheduled",
  scheduled_at: "2026-11-27T09:00:00+00:00",
  technician_user_id: "tec-a",
};
const evento = {
  status: "scheduled",
  starts_at: "2026-11-27T09:00:00.000Z",
  ends_at: "2026-11-27T10:30:00.000Z",
  assigned_user_id: "tec-a",
};

describe("hayCambio", () => {
  it("sin campos no hay cambio; null de técnico sí es cambio", () => {
    expect(hayCambio({})).toBe(false);
    expect(hayCambio({ technicianId: null })).toBe(true);
    expect(hayCambio({ scheduledAt: "2026-12-01T09:00:00Z" })).toBe(true);
  });
});

describe("parcheVisita", () => {
  it("mueve la fecha y cambia el técnico", () => {
    expect(
      parcheVisita(visita, { scheduledAt: "2026-11-30T10:30:00Z", technicianId: "tec-b" }),
    ).toEqual({
      scheduled_at: "2026-11-30T10:30:00.000Z",
      technician_user_id: "tec-b",
      customer_reminder_sent_at: null,
      customer_day_before_sent_at: null,
    });
  });
  it("mover la hora el mismo día no reinicia los avisos al cliente", () => {
    expect(parcheVisita(visita, { scheduledAt: "2026-11-27T15:00:00Z" })).toEqual({
      scheduled_at: "2026-11-27T15:00:00.000Z",
    });
  });
  it("no toca lo que ya coincide (mismo instante con otro formato)", () => {
    expect(
      parcheVisita(visita, { scheduledAt: "2026-11-27T10:00:00+01:00", technicianId: "tec-a" }),
    ).toBeNull();
  });
  it("no toca visitas cerradas o canceladas", () => {
    for (const status of ["completed", "cancelled"]) {
      expect(parcheVisita({ ...visita, status }, { technicianId: "tec-b" })).toBeNull();
    }
  });
  it("puede dejar la visita sin técnico", () => {
    expect(parcheVisita(visita, { technicianId: null })).toEqual({ technician_user_id: null });
  });
});

describe("parcheEvento", () => {
  it("al mover conserva la duración", () => {
    expect(parcheEvento(evento, { scheduledAt: "2026-11-30T10:30:00Z" })).toEqual({
      starts_at: "2026-11-30T10:30:00.000Z",
      ends_at: "2026-11-30T12:00:00.000Z",
    });
  });
  it("sin hora de fin solo mueve el inicio", () => {
    expect(
      parcheEvento({ ...evento, ends_at: null }, { scheduledAt: "2026-12-01T08:00:00Z" }),
    ).toEqual({ starts_at: "2026-12-01T08:00:00.000Z" });
  });
  it("reasigna el técnico", () => {
    expect(parcheEvento(evento, { technicianId: "tec-b" })).toEqual({ assigned_user_id: "tec-b" });
  });
  it("no toca eventos cerrados", () => {
    for (const status of ["completed", "cancelled", "no_show"]) {
      expect(parcheEvento({ ...evento, status }, { technicianId: "tec-b" })).toBeNull();
    }
  });
  it("fecha no válida: no mueve", () => {
    expect(parcheEvento(evento, { scheduledAt: "no-es-fecha" })).toBeNull();
  });
});
