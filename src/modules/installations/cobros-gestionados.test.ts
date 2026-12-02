import { describe, expect, it } from "vitest";
import { cobroGestionado } from "./cobros-gestionados";

describe("guarda 7 · paso 3 de la instalación", () => {
  it("igual que antes: cobrado o al instalar pasa; pendiente a la firma no", () => {
    expect(cobroGestionado({ status: "validated", moment: "on_signature", method: "cash" })).toBe(true);
    expect(cobroGestionado({ status: "pending", moment: "on_installation", method: "cash" })).toBe(true);
    expect(cobroGestionado({ status: "pending", moment: "on_signature", method: "transfer" })).toBe(false);
  });
  it("domiciliado no bloquea al técnico", () => {
    expect(cobroGestionado({ status: "pending", moment: "on_signature", method: "direct_debit" })).toBe(true);
  });
});
