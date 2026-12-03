import { describe, expect, it } from "vitest";
import vercelConfig from "../../../../vercel.json";
import {
  huellaAvisoCron,
  jobDeRuta,
  parsearCron,
  problemasDeCron,
  ultimaEjecucionPrevista,
  type FilaCronRun,
} from "./vigilante-logica";

const fila = (started_at: string, extra: Partial<FilaCronRun> = {}): FilaCronRun => ({
  job: "x",
  started_at,
  ended_at: new Date(new Date(started_at).getTime() + 30_000).toISOString(),
  ok: true,
  errors_count: 0,
  ...extra,
});

describe("ultimaEjecucionPrevista (UTC)", () => {
  it("diario a las 22:00", () => {
    expect(ultimaEjecucionPrevista("0 22 * * *", new Date("2026-12-03T21:59:00Z"))?.toISOString()).toBe(
      "2026-12-02T22:00:00.000Z",
    );
    expect(ultimaEjecucionPrevista("0 22 * * *", new Date("2026-12-03T22:00:00Z"))?.toISOString()).toBe(
      "2026-12-03T22:00:00.000Z",
    );
  });
  it("cada hora al minuto 15", () => {
    expect(ultimaEjecucionPrevista("15 * * * *", new Date("2026-12-03T10:14:00Z"))?.toISOString()).toBe(
      "2026-12-03T09:15:00.000Z",
    );
  });
  it("mensual el día 1 a las 08:00", () => {
    expect(ultimaEjecucionPrevista("0 8 1 * *", new Date("2026-12-03T10:00:00Z"))?.toISOString()).toBe(
      "2026-12-01T08:00:00.000Z",
    );
  });
  it("cada 10 min de 6 a 19, de lunes a sábado (domingo → sábado 19:50)", () => {
    // 2026-12-06 es domingo
    expect(
      ultimaEjecucionPrevista("*/10 6-19 * * 1-6", new Date("2026-12-06T12:00:00Z"))?.toISOString(),
    ).toBe("2026-12-05T19:50:00.000Z");
  });
  it("días laborables", () => {
    // lunes 07-dic 07:00 → viernes 04-dic 19:05
    expect(ultimaEjecucionPrevista("5 8-19 * * 1-5", new Date("2026-12-07T07:00:00Z"))?.toISOString()).toBe(
      "2026-12-04T19:05:00.000Z",
    );
  });
  it("todas las expresiones de vercel.json se entienden", () => {
    for (const c of vercelConfig.crons) expect(() => parsearCron(c.schedule)).not.toThrow();
  });
  it("rechaza expresiones mal formadas", () => {
    expect(() => parsearCron("0 22 * *")).toThrow();
    expect(() => parsearCron("61 * * * *")).toThrow();
  });
});

describe("jobDeRuta", () => {
  it("último tramo de la ruta", () => {
    expect(jobDeRuta("/api/cron/maintenance-reminders")).toBe("maintenance-reminders");
  });
});

describe("problemasDeCron", () => {
  const ahora = new Date("2026-12-03T10:30:00Z");
  it("sin problemas si se ejecutó a su hora", () => {
    expect(
      problemasDeCron({
        job: "maintenance-reminders",
        horario: "0 9 * * *",
        ahora,
        ultimaFila: fila("2026-12-03T09:00:20Z"),
        recientes: [fila("2026-12-03T09:00:20Z")],
      }),
    ).toEqual([]);
  });
  it("no ejecutado en su ventana (pasada la gracia)", () => {
    const p = problemasDeCron({
      job: "maintenance-reminders",
      horario: "0 9 * * *",
      ahora,
      ultimaFila: fila("2026-12-02T09:00:20Z"),
      recientes: [],
    });
    expect(p.map((x) => x.tipo)).toEqual(["sin_ejecutar"]);
  });
  it("dentro de la gracia aún no se da por no ejecutado", () => {
    const p = problemasDeCron({
      job: "maintenance-reminders",
      horario: "0 9 * * *",
      ahora: new Date("2026-12-03T09:10:00Z"),
      ultimaFila: fila("2026-12-02T09:00:20Z"),
      recientes: [],
    });
    expect(p).toEqual([]);
  });
  it("un cron sin ninguna ejecución registrada nunca no salta (telemetría recién estrenada)", () => {
    expect(
      problemasDeCron({ job: "boe-check", horario: "0 8 1 * *", ahora, ultimaFila: null, recientes: [] }),
    ).toEqual([]);
  });
  it("ejecución sin terminar pasados 10 min", () => {
    const p = problemasDeCron({
      job: "hourly",
      horario: "15 * * * *",
      ahora,
      ultimaFila: fila("2026-12-03T10:15:00Z", { ended_at: null }),
      recientes: [fila("2026-12-03T10:15:00Z", { ended_at: null })],
    });
    expect(p.map((x) => x.tipo)).toEqual(["sin_fin"]);
  });
  it("la que está en marcha (menos de 10 min) no cuenta", () => {
    const p = problemasDeCron({
      job: "hourly",
      horario: "15 * * * *",
      ahora: new Date("2026-12-03T10:20:00Z"),
      ultimaFila: fila("2026-12-03T10:15:00Z", { ended_at: null }),
      recientes: [fila("2026-12-03T10:15:00Z", { ended_at: null })],
    });
    expect(p).toEqual([]);
  });
  it("terminada con ok=false o con errores", () => {
    const p = problemasDeCron({
      job: "daily",
      horario: "0 22 * * *",
      ahora: new Date("2026-12-03T23:00:00Z"),
      ultimaFila: fila("2026-12-03T22:00:00Z", { errors_count: 2 }),
      recientes: [fila("2026-12-03T22:00:00Z", { errors_count: 2 })],
    });
    expect(p.map((x) => x.tipo)).toEqual(["fallo"]);
  });
});

describe("huellaAvisoCron", () => {
  it("por cron y día", () => {
    expect(huellaAvisoCron("daily", "2026-12-03")).toBe("cron:daily:2026-12-03");
  });
});
