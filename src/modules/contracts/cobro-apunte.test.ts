import { describe, expect, it } from "vitest";
import { camposApunteAlCobrar, camposPagoAlCobrar } from "./cobro-apunte";

const ahora = "2026-12-03T10:00:00.000Z";

describe("camposPagoAlCobrar", () => {
  it("primer cobro: pendiente de validar, con quién y cuándo", () => {
    expect(
      camposPagoAlCobrar({ estadoPago: "pending", metodo: "cash", momento: null, usuarioId: "u1", ahora }),
    ).toEqual({
      status: "collected_pending_validation",
      method: "cash",
      moment: "on_signature",
      collected_at: ahora,
      collected_by_user_id: "u1",
    });
  });
  it("editar un validado: sigue validado y no cambia quién cobró", () => {
    const c = camposPagoAlCobrar({ estadoPago: "validated", metodo: "card", momento: "on_installation", usuarioId: "admin", ahora });
    expect(c).toEqual({ status: "validated", method: "card", moment: "on_installation" });
  });
});

describe("camposApunteAlCobrar", () => {
  it("primer cobro sin apunte: apunte completo", () => {
    expect(
      camposApunteAlCobrar({ estadoPago: "pending", estadoApunte: null, metodo: "bizum", usuarioId: "u1", ahora }),
    ).toEqual({ method: "bizum", status: "collected", collected_by_user_id: "u1", collected_at: ahora });
  });
  it("editar con apunte validado: solo el método", () => {
    expect(
      camposApunteAlCobrar({ estadoPago: "validated", estadoApunte: "validated", metodo: "cash", usuarioId: "admin", ahora }),
    ).toEqual({ method: "cash" });
  });
  it("editar con apunte liquidado: no retrocede", () => {
    expect(
      camposApunteAlCobrar({ estadoPago: "collected_pending_validation", estadoApunte: "settled", metodo: "card", usuarioId: "admin", ahora }),
    ).toEqual({ method: "card" });
  });
  it("editar con apunte por liquidar: recalcula el estado por método, conserva el cobrador", () => {
    expect(
      camposApunteAlCobrar({ estadoPago: "collected_pending_validation", estadoApunte: "pending_settlement", metodo: "card", usuarioId: "admin", ahora }),
    ).toEqual({ method: "card", status: "collected" });
  });
  it("apunte cancelado que se reutiliza: se trata como cobro nuevo", () => {
    expect(
      camposApunteAlCobrar({ estadoPago: "validated", estadoApunte: "cancelled", metodo: "cash", usuarioId: "admin", ahora }),
    ).toEqual({ method: "cash", status: "pending_settlement", collected_by_user_id: "admin", collected_at: ahora });
  });
});
