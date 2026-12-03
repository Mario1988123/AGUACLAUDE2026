import { describe, expect, it } from "vitest";
import { validateIBAN } from "@/shared/lib/validations/spanish";
import { isPendingIban } from "@/shared/lib/validations/iban-partial";
import {
  avisoIban,
  entradaCuenta,
  estadoInicialPago,
  ibanAgrupado,
  ibanObligatorio,
  ibanVisible,
  queFaltaPaso3,
  titularPorDefecto,
  vaAGuardar,
  validarPago,
  type CuentaPago,
  type EstadoPago,
} from "./paso-pago";

const IBAN_OK = "ES9121000418450200051332";
const IBAN_MAL_DC = "ES0021000418450200051332";

const cuenta: CuentaPago = { id: "b1", iban: "ES91****************1332", titular: "Ana Pérez", banco: null, pendiente: false };
const nueva = (over: Partial<EstadoPago> = {}): EstadoPago => ({
  uso: "nueva",
  iban: "",
  titular: "Ana Pérez",
  banco: "",
  ...over,
});

describe("ibanObligatorio", () => {
  it("como el modal de firma: con cuotas sí, al contado no; financiada y sin plan, sí (conservador)", () => {
    expect(ibanObligatorio("rental")).toBe(true);
    expect(ibanObligatorio("renting")).toBe(true);
    expect(ibanObligatorio("cash")).toBe(false);
    expect(ibanObligatorio("financing")).toBe(true);
    expect(ibanObligatorio(null)).toBe(true);
    expect(ibanObligatorio(undefined)).toBe(true);
  });
});

describe("validarPago", () => {
  it("con cuotas y sin IBAN, falta el IBAN", () => {
    expect(validarPago(nueva(), null, true)).toEqual([{ campo: "iban", texto: "IBAN" }]);
  });

  it("IBAN con el dígito de control mal → «IBAN válido»; correcto o ES00 → nada", () => {
    expect(validarPago(nueva({ iban: IBAN_MAL_DC }), null, true)).toEqual([{ campo: "iban", texto: "IBAN válido" }]);
    expect(validarPago(nueva({ iban: "ES91 2100 0418 4502 0005 1332" }), null, true)).toEqual([]);
    expect(validarPago(nueva({ iban: "ES00" }), null, true)).toEqual([]);
  });

  it("acepta lo mismo que la acción clásica (validateIBAN o ES00 pendiente)", () => {
    for (const v of [IBAN_OK, "ES00", IBAN_MAL_DC, "ES91 2100", "XX"]) {
      const asistente = validarPago(nueva({ iban: v }), null, true).length === 0;
      const limpio = v.replace(/\s/g, "");
      const clasico = validateIBAN(limpio) || isPendingIban(limpio);
      if (asistente) expect(clasico).toBe(true);
    }
  });

  it("el titular es obligatorio al guardar una cuenta y puede ser otra persona", () => {
    expect(validarPago(nueva({ iban: IBAN_OK, titular: "  " }), null, true)).toEqual([
      { campo: "titular", texto: "Titular de la cuenta" },
    ]);
    expect(validarPago(nueva({ iban: IBAN_OK, titular: "Juan García" }), null, true)).toEqual([]);
  });

  it("al contado sin nada escrito se sigue sin IBAN; si se escribe, se valida", () => {
    expect(validarPago(nueva(), null, false)).toEqual([]);
    expect(vaAGuardar(nueva(), null, false)).toBe(false);
    expect(validarPago(nueva({ iban: IBAN_MAL_DC }), null, false)).toHaveLength(1);
    expect(vaAGuardar(nueva({ iban: IBAN_OK }), null, false)).toBe(true);
  });

  it("con la cuenta de siempre elegida no se valida ni se guarda nada", () => {
    const e = estadoInicialPago(cuenta, "Ana Pérez");
    expect(e.uso).toBe("existente");
    expect(validarPago(e, cuenta, true)).toEqual([]);
    expect(vaAGuardar(e, cuenta, true)).toBe(false);
    expect(vaAGuardar({ ...e, uso: "nueva" }, cuenta, true)).toBe(true);
  });
});

describe("queFaltaPaso3", () => {
  it("sale de validarPago", () => {
    expect(queFaltaPaso3(nueva(), null, true)).toEqual([
      { clave: "iban", texto: "IBAN", hecho: false },
      { clave: "titular", texto: "Titular de la cuenta", hecho: true },
    ]);
    expect(queFaltaPaso3(nueva({ iban: IBAN_OK }), null, true).every((i) => i.hecho)).toBe(true);
    expect(queFaltaPaso3(estadoInicialPago(cuenta, ""), cuenta, true)).toEqual([
      { clave: "iban", texto: "Cuenta bancaria", hecho: true },
    ]);
    expect(queFaltaPaso3(nueva(), null, false)).toEqual([]);
  });
});

describe("formato y entrada", () => {
  it("agrupa, enmascara y avisa", () => {
    expect(ibanAgrupado("es9121000418450200051332")).toBe("ES91 2100 0418 4502 0005 1332");
    expect(ibanVisible(IBAN_OK, false)).toBe("ES91 •••• •••• •••• 1332");
    expect(ibanVisible("ES000000000000000000000000", false)).toBe("ES00 · pendiente");
    expect(avisoIban(IBAN_MAL_DC)).toMatch(/debería ser ES91/);
    expect(avisoIban("ES00")).toMatch(/pendiente/);
    expect(avisoIban(IBAN_OK)).toBeNull();
  });

  it("titular por defecto: el cliente (razón social si es empresa)", () => {
    const b = { legal_name: null, trade_name: null, first_name: null, last_name: null };
    expect(titularPorDefecto({ ...b, party_kind: "individual", first_name: "Ana", last_name: "Pérez" })).toBe("Ana Pérez");
    expect(
      titularPorDefecto({ ...b, party_kind: "company", legal_name: "Aguas SL", trade_name: "Aguas" }),
    ).toBe("Aguas SL");
  });

  it("entradaCuenta: IBAN limpio y cuenta principal, como «Añadir IBAN» de la ficha", () => {
    expect(entradaCuenta(nueva({ iban: "es91 2100 0418 4502 0005 1332", banco: " BBVA " }), "c1")).toEqual({
      customer_id: "c1",
      iban: IBAN_OK,
      account_holder_name: "Ana Pérez",
      bank_name: "BBVA",
      is_primary: true,
    });
  });
});

describe("ibanEnmascarado (M4)", () => {
  it("deja solo los 4 primeros y los 4 últimos", async () => {
    const { ibanEnmascarado, ibanVisible } = await import("./paso-pago");
    const m = ibanEnmascarado("ES91 2100 0418 4502 0005 1332");
    expect(m).toBe("ES91****************1332");
    expect(m).not.toContain("0418");
    expect(ibanVisible(m, false)).toBe("ES91 •••• •••• •••• 1332");
  });
  it("el pendiente ES00 sigue viéndose como pendiente", async () => {
    const { ibanEnmascarado, ibanVisible } = await import("./paso-pago");
    expect(ibanVisible(ibanEnmascarado("ES00"), true)).toBe("ES00 · pendiente");
  });
});
