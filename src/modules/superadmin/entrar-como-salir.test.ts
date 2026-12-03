import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("@/shared/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { planCierreAlSalir } from "./entrar-como";

const ENTRADA = "44444444-4444-4444-8444-444444444444";
const SUPER = "55555555-5555-4555-8555-555555555555";
const DESTINO = "66666666-6666-4666-8666-666666666666";
const OTRO = "77777777-7777-4777-8777-777777777777";

const fila = { destino_user_id: DESTINO, superadmin_user_id: SUPER, cerrada_at: null };

describe("planCierreAlSalir (I5)", () => {
  it("sin cookies de «Entrar como» no hace nada", () => {
    expect(planCierreAlSalir(undefined, false, DESTINO, null)).toEqual({ borrarCookies: false, cerrarFila: false });
  });

  it("el destino que sale cierra la entrada y se borran las cookies", () => {
    expect(planCierreAlSalir(ENTRADA, true, DESTINO, fila)).toEqual({ borrarCookies: true, cerrarFila: true });
  });

  it("también la cierra el propio superadmin", () => {
    expect(planCierreAlSalir(ENTRADA, true, SUPER, fila).cerrarFila).toBe(true);
  });

  it("otro usuario no cierra la fila, pero las cookies se borran igual", () => {
    expect(planCierreAlSalir(ENTRADA, true, OTRO, fila)).toEqual({ borrarCookies: true, cerrarFila: false });
  });

  it("sin sesión (caducada) solo se borran las cookies", () => {
    expect(planCierreAlSalir(ENTRADA, true, undefined, fila)).toEqual({ borrarCookies: true, cerrarFila: false });
  });

  it("queda solo la cookie de origen: se borra", () => {
    expect(planCierreAlSalir(undefined, true, DESTINO, null)).toEqual({ borrarCookies: true, cerrarFila: false });
  });

  it("una entrada ya cerrada o un id que no es uuid no se tocan", () => {
    expect(planCierreAlSalir(ENTRADA, true, DESTINO, { ...fila, cerrada_at: "2026-12-03T10:00:00Z" }).cerrarFila).toBe(
      false,
    );
    expect(planCierreAlSalir("basura", true, DESTINO, fila)).toEqual({ borrarCookies: true, cerrarFila: false });
  });
});
