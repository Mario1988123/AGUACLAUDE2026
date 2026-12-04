import { describe, expect, it } from "vitest";
import {
  PUNTOS_RIESGO,
  agruparCambios,
  enTramos,
  entraEnRiesgo,
  evaluarRiesgo,
  nombreDeCliente,
  senalesVacias,
} from "./riesgo";

describe("clientes en riesgo", () => {
  it("sin señales no hay riesgo", () => {
    const ev = evaluarRiesgo(senalesVacias());
    expect(ev).toEqual({ puntos: 0, nivel: "ninguno", motivos: [] });
  });

  it("cada señal suma sus puntos y da un motivo legible", () => {
    const ev = evaluarRiesgo({ ...senalesVacias(), mantVencidos: 2 });
    expect(ev.puntos).toBe(PUNTOS_RIESGO.mantenimiento);
    expect(ev.nivel).toBe("medio");
    expect(ev.motivos).toEqual(["2 mantenimientos vencidos sin hacer"]);

    const q = evaluarRiesgo({ ...senalesVacias(), quejasAbiertas: 1, incidenciasAbiertas: 1 });
    expect(q.puntos).toBe(PUNTOS_RIESGO.queja + PUNTOS_RIESGO.incidencia);
    expect(q.motivos).toEqual(["Una queja abierta", "Una incidencia abierta"]);
  });

  it("retirada + impago = riesgo alto; tope 100", () => {
    const ev = evaluarRiesgo({ ...senalesVacias(), retiradasPedidas: 1, impagosEnMano: 1 });
    expect(ev.puntos).toBe(70);
    expect(ev.nivel).toBe("alto");
    const todo = evaluarRiesgo({
      mantVencidos: 1,
      quejasAbiertas: 1,
      incidenciasAbiertas: 1,
      retiradasPedidas: 1,
      impagosEnMano: 2,
      diasFinPermanencia: 10,
    });
    expect(todo.puntos).toBe(100);
    expect(todo.motivos).toHaveLength(6);
  });

  it("fin de permanencia solo cuenta a 60 días o menos y sin haber pasado", () => {
    expect(evaluarRiesgo({ ...senalesVacias(), diasFinPermanencia: 60 }).motivos).toEqual([
      "La permanencia termina en 60 días",
    ]);
    expect(evaluarRiesgo({ ...senalesVacias(), diasFinPermanencia: 0 }).motivos).toEqual([
      "La permanencia termina hoy",
    ]);
    expect(evaluarRiesgo({ ...senalesVacias(), diasFinPermanencia: 61 }).puntos).toBe(0);
    expect(evaluarRiesgo({ ...senalesVacias(), diasFinPermanencia: -1 }).puntos).toBe(0);
  });

  it("entra en riesgo solo al cruzar el umbral", () => {
    expect(entraEnRiesgo(null, 25)).toBe(true);
    expect(entraEnRiesgo(0, 25)).toBe(true);
    expect(entraEnRiesgo(30, 70)).toBe(false); // ya estaba
    expect(entraEnRiesgo(0, 0)).toBe(false);
  });

  it("agrupa solo los que cambian", () => {
    const p = new Map([["a", 25], ["b", 0], ["c", 25]]);
    const g = agruparCambios(
      [
        { id: "a", churn_score: 0 },
        { id: "b", churn_score: 0 },
        { id: "c", churn_score: 30 },
        { id: "d", churn_score: 15 },
      ],
      (id) => p.get(id) ?? 0,
    );
    expect(g.get(25)).toEqual(["a", "c"]);
    expect(g.get(0)).toEqual(["d"]);
    expect(g.has(30)).toBe(false);
    expect(enTramos([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });

  it("nombre visible de persona y de empresa", () => {
    expect(nombreDeCliente({ party_kind: "individual", first_name: "Ana", last_name: "Ruiz" })).toBe("Ana Ruiz");
    expect(nombreDeCliente({ party_kind: "company", legal_name: "Bar S.L.", trade_name: "Bar Pepe" })).toBe("Bar Pepe");
    expect(nombreDeCliente(null)).toBe("Cliente");
  });
});
