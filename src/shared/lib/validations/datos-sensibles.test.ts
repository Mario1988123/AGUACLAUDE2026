import { describe, expect, it } from "vitest";
import {
  primerIbanValido,
  contieneIban,
  detectarDocumentosIdentidad,
  detectarIbans,
  enmascararIbans,
  notasSinIban,
} from "./datos-sensibles";

describe("detectarIbans", () => {
  it("encuentra un IBAN español seguido, con espacios o con guiones", () => {
    expect(detectarIbans("ES9121000418450200051332")).toHaveLength(1);
    expect(detectarIbans("cuenta ES91 2100 0418 4502 0005 1332 ok")).toHaveLength(1);
    expect(detectarIbans("ES91-2100-0418-45-0200051332")).toHaveLength(1);
    expect(detectarIbans("iban: es91 2100 0418 4502 0005 1332")).toHaveLength(1);
  });

  it("cuenta como IBAN un ES + 22 dígitos aunque tenga una errata", () => {
    expect(detectarIbans("ES9121000418450200051333")).toHaveLength(1);
  });

  it("encuentra IBAN europeos solo si el dígito de control cuadra", () => {
    expect(detectarIbans("DE89 3704 0044 0532 0130 00")).toHaveLength(1);
    expect(detectarIbans("FR14 2004 1010 0505 0001 3M02 606")).toHaveLength(1);
    expect(detectarIbans("DE89 3704 0044 0532 0130 01")).toHaveLength(0);
  });

  it("encuentra la cuenta española de 20 dígitos (CCC) con control válido", () => {
    const h = detectarIbans("CCC 2100 0418 45 0200051332");
    expect(h).toHaveLength(1);
    expect(h[0]!.tipo).toBe("ccc");
    expect(detectarIbans("2100 0418 46 0200051332")).toHaveLength(0);
  });

  it("no confunde teléfonos, importes ni referencias con una cuenta", () => {
    expect(contieneIban("Llamar al 600 123 456 o al 912 345 678")).toBe(false);
    expect(contieneIban("Pagó 1.250,00 € el 12-03-2026, contrato CT-2026-000123")).toBe(false);
    expect(contieneIban("ES un buen cliente, 3 equipos")).toBe(false);
    expect(contieneIban("")).toBe(false);
    expect(contieneIban(null)).toBe(false);
  });

  it("no detecta un número pegado a más dígitos", () => {
    expect(contieneIban("ES912100041845020005133299")).toBe(false);
  });
});

describe("enmascararIbans", () => {
  it("tapa el IBAN (4+4) y conserva el resto del texto", () => {
    const r = enmascararIbans("Domiciliar en ES91 2100 0418 4502 0005 1332. Llamar tarde.");
    expect(r.enmascarados).toBe(1);
    expect(r.texto).toBe("Domiciliar en ES91 **** 1332. Llamar tarde.");
  });

  it("tapa varios y es idempotente", () => {
    const original = "1) ES9121000418450200051332 2) DE89370400440532013000";
    const una = enmascararIbans(original);
    expect(una.enmascarados).toBe(2);
    expect(una.texto).toBe("1) ES91 **** 1332 2) DE89 **** 3000");
    expect(enmascararIbans(una.texto)).toEqual({ texto: una.texto, enmascarados: 0 });
  });

  it("deja igual un texto sin cuentas", () => {
    expect(enmascararIbans("Sin datos bancarios")).toEqual({
      texto: "Sin datos bancarios",
      enmascarados: 0,
    });
  });

  it("notasSinIban deja pasar vacíos", () => {
    expect(notasSinIban(null)).toBeNull();
    expect(notasSinIban(undefined)).toBeUndefined();
    expect(notasSinIban("")).toBe("");
    expect(notasSinIban("ES9121000418450200051332")).toBe("ES91 **** 1332");
  });
});

describe("detectarDocumentosIdentidad", () => {
  it("encuentra DNI y NIE con la letra correcta", () => {
    const h = detectarDocumentosIdentidad("DNI 12345678Z y NIE X-1234567-L");
    expect(h.map((x) => x.tipo)).toEqual(["dni", "nie"]);
  });

  it("descarta letras de control incorrectas y números pegados", () => {
    expect(detectarDocumentosIdentidad("12345678A")).toHaveLength(0);
    expect(detectarDocumentosIdentidad("REF912345678Z")).toHaveLength(0);
  });
});

describe("primerIbanValido", () => {
  it("rescata el primer IBAN válido de las notas", () => {
    expect(primerIbanValido("Pagará por banco: ES91 2100 0418 4502 0005 1332, llamar")).toBe(
      "ES9121000418450200051332",
    );
  });
  it("ignora el IBAN con errata y la CCC suelta", () => {
    expect(primerIbanValido("ES91 2100 0418 4502 0005 1333")).toBeNull();
    expect(primerIbanValido("sin cuenta")).toBeNull();
    expect(primerIbanValido(null)).toBeNull();
  });
});
