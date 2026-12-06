import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENTO_INSTALACION_ANTICIPADA,
  evaluarInstalacionAnticipada,
  finPlazoDesistimiento,
  mensajeInstalacionAnticipada,
  puedeConfirmarInstalacionAnticipada,
} from "./instalacion-anticipada";

/**
 * Regla «no instalar antes de 14 días» de los contratos firmados a distancia
 * sin solicitud expresa (Mario 2026-12-05).
 */

// Firmado el 1 de diciembre a las 18:00 en Madrid.
const FIRMA = "2026-12-01T17:00:00Z";
const sinSolicitud = { firmadoAt: FIRMA, solicitada: false, confirmada: false };

describe("finPlazoDesistimiento", () => {
  it("14 días naturales desde el día siguiente a la firma (hora de Madrid)", () => {
    expect(finPlazoDesistimiento(FIRMA)).toBe("2026-12-15");
    // 23:30 UTC del 31-dic ya es 1-ene en Madrid: cuenta el día de Madrid.
    expect(finPlazoDesistimiento("2026-12-31T23:30:00Z")).toBe("2027-01-15");
    expect(finPlazoDesistimiento("2026-12-31T22:30:00Z")).toBe("2027-01-14");
  });
});

describe("evaluarInstalacionAnticipada", () => {
  it("bloquea programar o cerrar dentro del plazo sin solicitud expresa", () => {
    expect(evaluarInstalacionAnticipada(sinSolicitud, "2026-12-05T09:00:00Z")).toEqual({
      bloquea: true,
      firmadoAt: FIRMA,
      finPlazo: "2026-12-15",
    });
    // El último día del plazo todavía está dentro.
    expect(evaluarInstalacionAnticipada(sinSolicitud, "2026-12-15T16:00:00Z").bloquea).toBe(true);
  });
  it("deja pasar desde el día siguiente al fin del plazo", () => {
    expect(evaluarInstalacionAnticipada(sinSolicitud, "2026-12-16T08:00:00Z").bloquea).toBe(false);
  });
  it("deja pasar si el cliente lo pidió al firmar o la oficina lo confirmó", () => {
    expect(evaluarInstalacionAnticipada({ ...sinSolicitud, solicitada: true }, "2026-12-03T09:00:00Z").bloquea).toBe(false);
    expect(evaluarInstalacionAnticipada({ ...sinSolicitud, confirmada: true }, "2026-12-03T09:00:00Z").bloquea).toBe(false);
  });
  it("no cambia nada para contratos que no vienen de la firma a distancia o sin fecha", () => {
    expect(evaluarInstalacionAnticipada({ firmadoAt: null, solicitada: false, confirmada: false }, "2026-12-03T09:00:00Z").bloquea).toBe(false);
    expect(evaluarInstalacionAnticipada(sinSolicitud, null).bloquea).toBe(false);
  });
});

describe("permisos y mensaje", () => {
  it("confirman admin y directores; técnico y comercial no", () => {
    expect(puedeConfirmarInstalacionAnticipada({ roles: ["company_admin"], is_superadmin: false })).toBe(true);
    expect(puedeConfirmarInstalacionAnticipada({ roles: ["commercial_director"], is_superadmin: false })).toBe(true);
    expect(puedeConfirmarInstalacionAnticipada({ roles: ["technical_director"], is_superadmin: false })).toBe(true);
    expect(puedeConfirmarInstalacionAnticipada({ roles: ["installer"], is_superadmin: false })).toBe(false);
    expect(puedeConfirmarInstalacionAnticipada({ roles: ["sales_rep"], is_superadmin: false })).toBe(false);
  });
  it("el mensaje dice hasta cuándo y quién puede confirmarlo", () => {
    const r = { firmadoAt: FIRMA, finPlazo: "2026-12-15" };
    expect(mensajeInstalacionAnticipada(r, false)).toContain("Solo un admin o director");
    expect(mensajeInstalacionAnticipada(r, true)).toContain("confírmalo en la ficha del contrato");
    expect(mensajeInstalacionAnticipada(r, true)).toContain("15 de diciembre");
    expect(mensajeInstalacionAnticipada(r, true)).toContain("plazo de desistimiento");
  });
});

// --- Servidor: exigirInstalacionFueraDePlazo con una BD de mentira ----------

type Op = { metodo: string; args: unknown[] };
type Consulta = { tabla: string; ops: Op[] };
let consultas: Consulta[] = [];
let resolver: (c: Consulta) => unknown = () => ({ data: null, error: null });

function fakeDb() {
  return {
    from(tabla: string) {
      const c: Consulta = { tabla, ops: [] };
      consultas.push(c);
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "insert", "update", "eq", "is", "in", "not", "or", "order", "limit"]) {
        cadena[m] = (...args: unknown[]) => {
          c.ops.push({ metodo: m, args });
          return cadena;
        };
      }
      cadena.maybeSingle = () => Promise.resolve(resolver(c));
      cadena.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(resolver(c)).then(ok, ko);
      return cadena;
    },
  };
}

vi.mock("server-only", () => ({}));

const tecnico = { user_id: "u-tec", roles: ["installer"], is_superadmin: false };
const admin = { user_id: "u-adm", roles: ["company_admin"], is_superadmin: false };

function escenario(eventos: Array<{ tipo: string; datos: Record<string, unknown> }>, kind = "normal") {
  resolver = (c) => {
    const esInsert = c.ops.some((o) => o.metodo === "insert");
    if (c.tabla === "installations") return { data: { kind, contract_id: "ct-1" }, error: null };
    if (c.tabla === "contracts") return { data: { firma_sobre_id: null }, error: null };
    if (c.tabla === "contract_remote_signatures") return { data: [{ id: "sobre-1", signed_at: FIRMA }], error: null };
    if (c.tabla === "firma_eventos" && esInsert) return { data: null, error: null };
    if (c.tabla === "firma_eventos" && c.ops.some((o) => o.metodo === "in")) return { data: eventos, error: null };
    if (c.tabla === "firma_eventos") return { data: null, error: null }; // último hash
    return { data: null, error: null };
  };
}

describe("exigirInstalacionFueraDePlazo (servidor)", () => {
  beforeEach(() => {
    consultas = [];
  });

  it("el técnico no puede cerrar dentro del plazo sin solicitud expresa (ni pidiendo confirmar)", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([{ tipo: "solicitud_expresa", datos: { solicitada: false } }]);
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), {
        companyId: "co-1",
        session: tecnico,
        installationId: "inst-1",
        fecha: "2026-12-04T10:00:00Z",
        confirmar: true,
      }),
    ).rejects.toThrow(/Solo un admin o director/);
    expect(consultas.some((c) => c.tabla === "firma_eventos" && c.ops.some((o) => o.metodo === "insert"))).toBe(false);
  });

  it("admin que marca «El cliente lo ha pedido expresamente» deja pasar y queda como evento", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([{ tipo: "solicitud_expresa", datos: { solicitada: false } }]);
    await exigirInstalacionFueraDePlazo(fakeDb(), {
      companyId: "co-1",
      session: admin,
      installationId: "inst-1",
      fecha: "2026-12-04T10:00:00Z",
      confirmar: true,
    });
    const insert = consultas.find((c) => c.tabla === "firma_eventos" && c.ops.some((o) => o.metodo === "insert"));
    const fila = insert?.ops.find((o) => o.metodo === "insert")?.args[0] as { tipo: string; actor: string; company_id: string };
    expect(fila.tipo).toBe(EVENTO_INSTALACION_ANTICIPADA);
    expect(fila.actor).toBe("empresa");
    expect(fila.company_id).toBe("co-1");
  });

  it("admin sin marcar la casilla también recibe el aviso", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([{ tipo: "solicitud_expresa", datos: { solicitada: false } }]);
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), { companyId: "co-1", session: admin, installationId: "inst-1", fecha: "2026-12-04T10:00:00Z" }),
    ).rejects.toThrow(/confírmalo en la ficha del contrato/);
  });

  it("con la confirmación ya registrada, el técnico cierra sin problema", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([
      { tipo: "solicitud_expresa", datos: { solicitada: false } },
      { tipo: EVENTO_INSTALACION_ANTICIPADA, datos: {} },
    ]);
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), { companyId: "co-1", session: tecnico, installationId: "inst-1", fecha: "2026-12-04T10:00:00Z" }),
    ).resolves.toBeUndefined();
  });

  it("si el cliente marcó la solicitud expresa al firmar, no hay bloqueo", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([{ tipo: "solicitud_expresa", datos: { solicitada: true } }]);
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), { companyId: "co-1", session: tecnico, installationId: "inst-1", fecha: "2026-12-04T10:00:00Z" }),
    ).resolves.toBeUndefined();
  });

  it("contrato sin firma a distancia o instalación que no es de contrato: nada cambia", async () => {
    const { exigirInstalacionFueraDePlazo } = await import("./instalacion-anticipada-servidor");
    escenario([]);
    const r0 = resolver;
    resolver = (c) => (c.tabla === "contract_remote_signatures" ? { data: [], error: null } : r0(c));
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), { companyId: "co-1", session: tecnico, installationId: "inst-1", fecha: "2026-12-04T10:00:00Z" }),
    ).resolves.toBeUndefined();
    escenario([{ tipo: "solicitud_expresa", datos: { solicitada: false } }], "free_trial");
    await expect(
      exigirInstalacionFueraDePlazo(fakeDb(), { companyId: "co-1", session: tecnico, installationId: "inst-1", fecha: "2026-12-04T10:00:00Z" }),
    ).resolves.toBeUndefined();
  });
});
