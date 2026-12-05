import { describe, expect, it } from "vitest";
import {
  DESISTIMIENTO_FORMULARIO_POR_DEFECTO,
  DESISTIMIENTO_INFO_POR_DEFECTO,
  domicilioEmpresa,
  rellenarDesistimiento,
  textoAGuardar,
  textoEfectivo,
  textosDesistimientoParaPdf,
} from "./desistimiento";

const EMPRESA = {
  empresa: "Aguas Ejemplo SL",
  cif: "B12345678",
  domicilio: "Calle Mayor 1, 28001 Madrid",
  email: "hola@ejemplo.es",
  telefono: "910000000",
};

describe("texto por defecto del desistimiento", () => {
  it("la información dice 14 días naturales, cómo desistir y el reembolso en 14 días", () => {
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).toContain("14 días naturales");
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).toContain("declaración inequívoca");
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).toContain("modelo de formulario de desistimiento");
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).toMatch(/a más tardar 14 días naturales/);
    // Art. 108.4: si pidió empezar antes, paga la parte prestada.
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).toContain("parte ya prestada");
    // Sin puerta fría por ahora: no se habla de 30 días.
    expect(DESISTIMIENTO_INFO_POR_DEFECTO).not.toContain("30 días");
  });

  it("el formulario sigue el modelo del anexo B", () => {
    for (const trozo of [
      "Modelo de formulario de desistimiento",
      "A la atención de {{empresa}}",
      "desisto de mi/desistimos de nuestro",
      "Pedido el/recibido el",
      "Nombre del consumidor",
      "Domicilio del consumidor",
      "Firma del consumidor",
      "Fecha",
      "Táchese lo que no proceda",
    ]) {
      expect(DESISTIMIENTO_FORMULARIO_POR_DEFECTO).toContain(trozo);
    }
  });

  it("rellenado con los datos de la empresa no deja ninguna variable", () => {
    const t = textosDesistimientoParaPdf(null, EMPRESA);
    expect(t.informacion).not.toContain("{{");
    expect(t.formulario).not.toContain("{{");
    expect(t.informacion).toContain("Aguas Ejemplo SL");
    expect(t.informacion).toContain("hola@ejemplo.es");
    expect(t.formulario).toContain("Calle Mayor 1, 28001 Madrid");
  });
});

describe("rellenarDesistimiento", () => {
  it("los datos que faltan se ven como hueco", () => {
    expect(rellenarDesistimiento("{{empresa}} · {{ telefono }}", { ...EMPRESA, telefono: null })).toBe(
      "Aguas Ejemplo SL · [sin indicar]",
    );
  });
  it("una variable desconocida se deja tal cual", () => {
    expect(rellenarDesistimiento("{{otra}}", EMPRESA)).toBe("{{otra}}");
  });
});

describe("texto guardado por la empresa", () => {
  it("vacío → por defecto; con texto → el suyo", () => {
    expect(textoEfectivo(null, "DEF")).toBe("DEF");
    expect(textoEfectivo("   ", "DEF")).toBe("DEF");
    expect(textoEfectivo(" Mío \r\n", "DEF")).toBe("Mío");
  });
  it("si es igual al de por defecto se guarda null", () => {
    expect(textoAGuardar(`${DESISTIMIENTO_INFO_POR_DEFECTO}\n`, DESISTIMIENTO_INFO_POR_DEFECTO)).toBeNull();
    expect(textoAGuardar("", DESISTIMIENTO_INFO_POR_DEFECTO)).toBeNull();
    expect(textoAGuardar("Otro texto", DESISTIMIENTO_INFO_POR_DEFECTO)).toBe("Otro texto");
  });
  it("textos propios de la empresa en el PDF", () => {
    const t = textosDesistimientoParaPdf({ informacion: "Info de {{empresa}}", formulario: null }, EMPRESA);
    expect(t.informacion).toBe("Info de Aguas Ejemplo SL");
    expect(t.formulario).toContain("Modelo de formulario de desistimiento");
  });
});

describe("domicilioEmpresa", () => {
  it("une dirección, CP y ciudad sin huecos", () => {
    expect(domicilioEmpresa({ fiscal_address: "Calle Mayor 1", fiscal_postal_code: "28001", fiscal_city: "Madrid" })).toBe(
      "Calle Mayor 1, 28001 Madrid",
    );
    expect(domicilioEmpresa({ fiscal_address: null, fiscal_postal_code: "", fiscal_city: "Madrid" })).toBe("Madrid");
    expect(domicilioEmpresa({})).toBeNull();
  });
});
