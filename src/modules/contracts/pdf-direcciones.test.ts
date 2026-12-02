import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./actions", () => ({}));
vi.mock("@/shared/lib/supabase/server", () => ({}));
vi.mock("@/shared/lib/supabase/admin", () => ({}));
vi.mock("@/shared/lib/auth/session", () => ({}));

import { direccionesInstalacionPdf } from "./pdf-generator";

type Fila = Record<string, unknown>;

function bd(tablas: Record<string, Fila[]>) {
  const lecturas: string[] = [];
  function from(tabla: string) {
    lecturas.push(tabla);
    const filtros: Array<(f: Fila) => boolean> = [];
    const q = {
      select: () => q,
      eq(c: string, v: unknown) {
        filtros.push((f) => f[c] === v);
        return q;
      },
      in(c: string, v: unknown[]) {
        filtros.push((f) => v.includes(f[c]));
        return q;
      },
      then(ok: (r: unknown) => unknown) {
        return Promise.resolve({ data: (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f))), error: null }).then(ok);
      },
    };
    return q;
  }
  return { db: { from }, lecturas };
}

describe("PDF del contrato: «Se instala en» por equipo", () => {
  it("sin direcciones por línea: mapa vacío (tarjetas idénticas a las de siempre)", async () => {
    const b = bd({
      contract_items: [
        { id: "l1", contract_id: "c1", company_id: "co", installation_address_id: null },
        { id: "l2", contract_id: "c1", company_id: "co", installation_address_id: null },
      ],
    });
    const m = await direccionesInstalacionPdf(b.db, "co", "c1");
    expect(m.size).toBe(0);
    expect(b.lecturas).toEqual(["contract_items"]);
  });

  it("solo las líneas con dirección llevan su texto", async () => {
    const b = bd({
      contract_items: [
        { id: "l1", contract_id: "c1", company_id: "co", installation_address_id: null },
        { id: "l2", contract_id: "c1", company_id: "co", installation_address_id: "d2" },
      ],
      addresses: [
        { id: "d2", company_id: "co", label: "Local", street_type: "Calle", street: "Mayor", street_number: "3", postal_code: "28001", city: "Madrid", province: null },
      ],
    });
    const m = await direccionesInstalacionPdf(b.db, "co", "c1");
    expect(Array.from(m.entries())).toEqual([["l2", "Local · Calle Mayor 3, 28001 Madrid"]]);
  });

  it("ante error de lectura: mapa vacío", async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: null, error: { message: "x" } }) }) }) }) };
    expect((await direccionesInstalacionPdf(db, "co", "c1")).size).toBe(0);
  });
});
