import { describe, expect, it } from "vitest";
import { agruparParaConfirmacion } from "./grupo-confirmacion";

const v = (id: string, customer_id: string, scheduled_at: string, direccion_id: string | null) => ({
  id,
  customer_id,
  scheduled_at,
  direccion_id,
});

describe("una confirmación por cliente, dirección y día", () => {
  it("junta las máquinas de la misma dirección el mismo día", () => {
    const g = agruparParaConfirmacion([
      v("b", "c1", "2026-12-10T11:00:00Z", "d1"),
      v("a", "c1", "2026-12-10T08:00:00Z", "d1"),
    ]);
    expect(g).toHaveLength(1);
    expect(g[0]!.representante.id).toBe("a");
    expect(g[0]!.ids.sort()).toEqual(["a", "b"]);
  });

  it("otra dirección se confirma aparte", () => {
    const g = agruparParaConfirmacion([
      v("a", "c1", "2026-12-10T08:00:00Z", "d1"),
      v("b", "c1", "2026-12-10T09:00:00Z", "d2"),
      v("c", "c1", "2026-12-10T10:00:00Z", null),
    ]);
    expect(g).toHaveLength(3);
  });

  it("otro día u otro cliente, aparte", () => {
    const g = agruparParaConfirmacion([
      v("a", "c1", "2026-12-10T08:00:00Z", "d1"),
      v("b", "c1", "2026-12-11T08:00:00Z", "d1"),
      v("c", "c2", "2026-12-10T08:00:00Z", "d1"),
    ]);
    expect(g).toHaveLength(3);
  });

  it("el día se cuenta en hora de Madrid", () => {
    // 23:30 UTC del 9 = 00:30 del 10 en Madrid
    const g = agruparParaConfirmacion([
      v("a", "c1", "2026-12-09T23:30:00Z", "d1"),
      v("b", "c1", "2026-12-10T10:00:00Z", "d1"),
    ]);
    expect(g).toHaveLength(1);
  });
});
