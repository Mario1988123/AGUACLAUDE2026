import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/empresas/en-servicio", () => ({ empresaEstaEnServicio: vi.fn(async () => true) }));
const correos: Array<Record<string, unknown>> = [];
vi.mock("@/modules/mailing/envio-automatico", () => ({
  enviarCorreoAutomatico: vi.fn(async (i: Record<string, unknown>) => {
    correos.push(i);
    return { ok: true };
  }),
}));

import { TOKEN_VALORACION_RE, nuevoTokenValoracion, pedirValoracionTrasCierre } from "./servidor";

/**
 * Admin falso: cada tabla devuelve sus filas (ignorando filtros) y guarda lo
 * insertado/actualizado. `insertError` simula el índice único.
 */
function adminFalso(tablas: Record<string, unknown[]>, opts: { insertError?: { code: string; message: string } } = {}) {
  const escrito: Array<{ tabla: string; op: string; valor: unknown }> = [];
  return {
    escrito,
    from(tabla: string) {
      let op = "select";
      let valor: unknown = null;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq", "gt", "gte", "is", "order", "limit", "not"]) q[m] = () => q;
      q.insert = (v: unknown) => {
        op = "insert";
        valor = v;
        escrito.push({ tabla, op, valor });
        return q;
      };
      q.update = (v: unknown) => {
        op = "update";
        valor = v;
        escrito.push({ tabla, op, valor });
        return q;
      };
      const resultado = () => {
        if (op === "insert") {
          if (opts.insertError) return { data: null, error: opts.insertError };
          return { data: { id: "v1" }, error: null };
        }
        if (op === "update") return { data: [], error: null };
        return { data: tablas[tabla] ?? [], error: null };
      };
      q.single = async () => resultado();
      q.maybeSingle = async () => {
        const r = resultado();
        return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
      };
      q.then = (ok: (v: unknown) => unknown) => ok(resultado());
      return q;
    },
  };
}

const ajustes = { company_id: "e1", valoracion_activa: true, google_resenas_url: null };
const cliente = { id: "c1", email: "ana@example.com", party_kind: "individual", first_name: "Ana", last_name: "Ruiz" };
const pedir = { companyId: "e1", tipo: "installation" as const, trabajoId: "t1", customerId: "c1" };

beforeEach(() => {
  correos.length = 0;
});

describe("pedirValoracionTrasCierre", () => {
  it("crea la fila y manda el correo con el enlace", async () => {
    const admin = adminFalso({ company_settings: [ajustes], valoraciones: [], customers: [cliente], customer_consents: [] });
    expect(await pedirValoracionTrasCierre(admin, pedir)).toBe("enviada");
    expect(correos).toHaveLength(1);
    expect(correos[0]).toMatchObject({ templateKey: "service_rating_request", toEmail: "ana@example.com" });
    const url = String((correos[0]!.variables as Record<string, string>).valorar_url);
    expect(url).toMatch(/\/valorar\/[A-Za-z0-9_-]{32}$/);
    const fila = admin.escrito.find((e) => e.tabla === "valoraciones" && e.op === "insert")!.valor as Record<string, unknown>;
    expect(fila).toMatchObject({ company_id: "e1", customer_id: "c1", tipo_trabajo: "installation", trabajo_id: "t1" });
  });

  it("idempotente: si el trabajo ya tiene petición, no manda otro correo", async () => {
    const admin = adminFalso(
      { company_settings: [ajustes], valoraciones: [], customers: [cliente] },
      { insertError: { code: "23505", message: "duplicate key value violates unique constraint" } },
    );
    expect(await pedirValoracionTrasCierre(admin, pedir)).toBe("ya_existe");
    expect(correos).toHaveLength(0);
  });

  it("sin correo o con el tratamiento revocado no se envía (pero queda anotado)", async () => {
    const sinCorreo = adminFalso({ company_settings: [ajustes], valoraciones: [], customers: [{ ...cliente, email: null }] });
    expect(await pedirValoracionTrasCierre(sinCorreo, pedir)).toBe("sin_correo");
    const revocado = adminFalso({
      company_settings: [ajustes],
      valoraciones: [],
      customers: [cliente],
      customer_consents: [{ granted: false }],
    });
    expect(await pedirValoracionTrasCierre(revocado, pedir)).toBe("sin_consentimiento");
    expect(correos).toHaveLength(0);
  });

  it("por defecto se pide tras cada servicio aunque haya otra reciente (Mario 2026-12-04)", async () => {
    const admin = adminFalso({ company_settings: [ajustes], valoraciones: [{ id: "otra" }], customers: [cliente] });
    expect(await pedirValoracionTrasCierre(admin, pedir)).toBe("enviada");
    expect(correos).toHaveLength(1);
  });

  it("con un tope configurado, una petición reciente frena la siguiente", async () => {
    const admin = adminFalso({
      company_settings: [{ ...ajustes, valoracion_dias_entre_peticiones: 30 }],
      valoraciones: [{ id: "otra" }],
      customers: [cliente],
    });
    expect(await pedirValoracionTrasCierre(admin, pedir)).toBe("reciente");
    expect(correos).toHaveLength(0);
  });

  it("apagada por la empresa o sin migración, no hace nada", async () => {
    const apagada = adminFalso({ company_settings: [{ ...ajustes, valoracion_activa: false }] });
    expect(await pedirValoracionTrasCierre(apagada, pedir)).toBe("desactivada");
    const sinMigracion = adminFalso({ company_settings: [{ company_id: "e1" }] });
    expect(await pedirValoracionTrasCierre(sinMigracion, pedir)).toBe("no_disponible");
    expect(await pedirValoracionTrasCierre(apagada, { ...pedir, customerId: null })).toBe("sin_cliente");
  });

  it("el token tiene 192 bits y la forma que acepta la página", () => {
    const t = nuevoTokenValoracion();
    expect(t).toMatch(TOKEN_VALORACION_RE);
    expect(nuevoTokenValoracion()).not.toBe(t);
  });
});
