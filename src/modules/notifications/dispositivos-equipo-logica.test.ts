import { describe, expect, it } from "vitest";
import { construirFilasEquipo, navegadorDe } from "./dispositivos-equipo-logica";

describe("construirFilasEquipo", () => {
  const perfiles = [
    { user_id: "a", full_name: "Ana", status: "active" },
    { user_id: "b", full_name: "Bruno", status: "active" },
    { user_id: "c", full_name: "Carla", status: "active" },
    { user_id: "d", full_name: "Dani", status: "suspended" },
  ];

  it("junta nativo y web, ordena por último registro y deja al final a quien no tiene", () => {
    const filas = construirFilasEquipo({
      perfiles,
      roles: [
        { user_id: "a", role_key: "installer" },
        { user_id: "a", role_key: "installer" },
        { user_id: "b", role_key: "sales_rep" },
      ],
      tokens: [
        { user_id: "a", platform: "ios", app_version: "1.1.0", last_seen_at: "2026-12-01T10:00:00Z", created_at: "2026-11-20T10:00:00Z" },
        { user_id: "b", platform: "android", app_version: null, last_seen_at: "2026-12-03T10:00:00Z", created_at: "2026-11-20T10:00:00Z" },
        { user_id: "d", platform: "android", app_version: null, last_seen_at: "2026-12-04T10:00:00Z", created_at: null },
      ],
      suscripciones: [
        { user_id: "a", user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537", last_used_at: null, created_at: "2026-12-02T10:00:00Z" },
      ],
    });
    expect(filas.map((f) => f.user_id)).toEqual(["b", "a", "c"]);
    const ana = filas.find((f) => f.user_id === "a")!;
    expect(ana.plataformas).toEqual(["ios", "web"]);
    expect(ana.roles).toEqual(["installer"]);
    expect(ana.ultimoRegistro).toBe("2026-12-02T10:00:00Z");
    expect(ana.dispositivos[0]!.detalle).toBe("Chrome · Windows");
    expect(filas.find((f) => f.user_id === "c")!.dispositivos).toEqual([]);
  });
});

describe("navegadorDe", () => {
  it("reconoce Safari en iPhone y devuelve null sin User-Agent", () => {
    expect(
      navegadorDe("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17.0 Mobile Safari/604.1"),
    ).toBe("Safari · iPhone/iPad");
    expect(navegadorDe(null)).toBeNull();
  });
});
