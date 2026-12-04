import { describe, expect, it } from "vitest";
import {
  activoEnDias,
  contarPorSemana,
  estadoCron,
  lunesDe,
  masReciente,
  resumirActivos,
  ultimasSemanas,
} from "./logica";
import { debeRegistrarAcceso } from "@/modules/auth/acceso-logica";

const AHORA = new Date("2026-12-04T10:00:00.000Z"); // jueves

describe("activos", () => {
  it("masReciente elige la fecha más nueva e ignora nulos", () => {
    expect(masReciente(null, "2026-12-01T00:00:00Z", "2026-11-01T00:00:00Z")).toBe("2026-12-01T00:00:00.000Z");
    expect(masReciente(null, undefined, "no-fecha")).toBeNull();
  });

  it("activoEnDias", () => {
    expect(activoEnDias("2026-11-28T10:00:00Z", AHORA, 7)).toBe(true);
    expect(activoEnDias("2026-11-20T10:00:00Z", AHORA, 7)).toBe(false);
    expect(activoEnDias(null, AHORA, 30)).toBe(false);
  });

  it("resume por empresa y por rol", () => {
    const r = resumirActivos(
      [
        { user_id: "a", company_id: "inf", roles: ["company_admin"], ultimo_acceso: "2026-12-03T10:00:00Z" },
        { user_id: "b", company_id: "inf", roles: ["sales_rep"], ultimo_acceso: "2026-11-15T10:00:00Z" },
        { user_id: "c", company_id: "inf", roles: ["sales_rep", "installer"], ultimo_acceso: null },
        { user_id: "d", company_id: "aqr", roles: [], ultimo_acceso: "2026-12-04T09:00:00Z" },
      ],
      AHORA,
    );
    expect(r.get("inf")).toMatchObject({ total: 3, activos7: 1, activos30: 2 });
    expect(r.get("inf")!.porRol.sales_rep).toEqual({ total: 2, activos7: 0, activos30: 1 });
    expect(r.get("inf")!.porRol.installer).toEqual({ total: 1, activos7: 0, activos30: 0 });
    expect(r.get("aqr")!.porRol.sin_rol).toEqual({ total: 1, activos7: 1, activos30: 1 });
  });
});

describe("semanas", () => {
  it("lunesDe devuelve el lunes de la semana", () => {
    expect(lunesDe(AHORA)).toBe("2026-11-30");
    expect(lunesDe(new Date("2026-11-30T00:00:00Z"))).toBe("2026-11-30");
    expect(lunesDe(new Date("2026-12-06T23:00:00Z"))).toBe("2026-11-30");
  });

  it("ultimasSemanas va de la más antigua a la actual", () => {
    expect(ultimasSemanas(AHORA, 3)).toEqual(["2026-11-16", "2026-11-23", "2026-11-30"]);
  });

  it("contarPorSemana agrupa por empresa, tipo y semana e ignora lo de fuera", () => {
    const semanas = ultimasSemanas(AHORA, 2);
    const r = contarPorSemana(
      [
        { company_id: "inf", tipo: "leads", fecha: "2026-11-24T10:00:00Z" },
        { company_id: "inf", tipo: "leads", fecha: "2026-12-02T10:00:00Z" },
        { company_id: "inf", tipo: "leads", fecha: "2026-12-03T10:00:00Z" },
        { company_id: "inf", tipo: "contratos", fecha: "2026-12-01T10:00:00Z" },
        { company_id: "inf", tipo: "leads", fecha: "2026-10-01T10:00:00Z" },
      ],
      semanas,
    );
    expect(r.get("inf")!.leads).toEqual([1, 2]);
    expect(r.get("inf")!.contratos).toEqual([0, 1]);
    expect(r.get("inf")!.pruebas).toEqual([0, 0]);
  });
});

describe("estadoCron", () => {
  const ok = { ended_at: "x", ok: true, errors_count: 0 };
  it("lo más grave manda", () => {
    expect(estadoCron(ok, [])).toBe("ok");
    expect(estadoCron(ok, ["fallo"])).toBe("con_errores");
    expect(estadoCron({ ...ok, errors_count: 2 }, [])).toBe("con_errores");
    expect(estadoCron(ok, ["fallo", "sin_fin"])).toBe("sin_terminar");
    expect(estadoCron(ok, ["sin_ejecutar", "fallo"])).toBe("no_ejecutado");
    expect(estadoCron(null, [])).toBe("sin_datos");
  });
});

describe("debeRegistrarAcceso (last_login_at)", () => {
  it("escribe si nunca se escribió o pasó una hora", () => {
    expect(debeRegistrarAcceso(null, AHORA)).toBe(true);
    expect(debeRegistrarAcceso("2026-12-04T09:30:00Z", AHORA)).toBe(false);
    expect(debeRegistrarAcceso("2026-12-04T08:59:00Z", AHORA)).toBe(true);
    expect(debeRegistrarAcceso("basura", AHORA)).toBe(true);
  });
});
