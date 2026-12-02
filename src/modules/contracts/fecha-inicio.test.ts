import { describe, expect, it } from "vitest";
import {
  esColumnaFechaInicioQueFalta,
  fechaInicioAGuardar,
  fechaInicioLarga,
  leerFechaInicio,
  puedeEditarFechaInicioContrato,
  sugerenciaFechaInicio,
} from "./fecha-inicio";

describe("sugerenciaFechaInicio", () => {
  it("día 3 de diciembre: proporcional de 29 días", () => {
    const s = sugerenciaFechaInicio("2026-12-03")!;
    expect(s.modo).toBe("proporcional");
    expect(s.diasCobrados).toBe(29);
    expect(s.diasDelMes).toBe(31);
    expect(s.texto).toBe("Empieza el 3: se recomienda cobrar la parte proporcional de diciembre (29 días).");
  });

  it("el 15 aún es proporcional (corte incluido)", () => {
    const s = sugerenciaFechaInicio("2026-11-15")!;
    expect(s.modo).toBe("proporcional");
    expect(s.diasCobrados).toBe(16);
    expect(s.mesCuota).toBe(11);
  });

  it("el 16 ya pasa al mes siguiente", () => {
    const s = sugerenciaFechaInicio("2026-11-16")!;
    expect(s.modo).toBe("mes_siguiente");
    expect(s.diasCobrados).toBe(0);
    expect(s.texto).toBe("Empieza el 16: se recomienda empezar la cuota en diciembre.");
  });

  it("el 20 de diciembre: la cuota empieza en enero del año siguiente", () => {
    const s = sugerenciaFechaInicio("2026-12-20")!;
    expect(s.mesCuota).toBe(1);
    expect(s.anyoCuota).toBe(2027);
    expect(s.texto).toBe("Empieza el 20: se recomienda empezar la cuota en enero de 2027.");
  });

  it("día 1: mes completo", () => {
    const s = sugerenciaFechaInicio("2027-02-01")!;
    expect(s.modo).toBe("mes_completo");
    expect(s.diasCobrados).toBe(28);
    expect(s.texto).toBe("Empieza el 1: se recomienda cobrar febrero completo.");
  });

  it("febrero bisiesto cuenta 29 días", () => {
    const s = sugerenciaFechaInicio("2028-02-10")!;
    expect(s.diasDelMes).toBe(29);
    expect(s.diasCobrados).toBe(20);
  });

  it("fecha inválida o vacía → null", () => {
    expect(sugerenciaFechaInicio(null)).toBeNull();
    expect(sugerenciaFechaInicio("")).toBeNull();
    expect(sugerenciaFechaInicio("2026-02-30")).toBeNull();
    expect(sugerenciaFechaInicio("03/12/2026")).toBeNull();
  });
});

describe("leerFechaInicio y fechaInicioLarga", () => {
  it("acepta AAAA-MM-DD y recorta un timestamp", () => {
    expect(leerFechaInicio("2026-12-03")).toBe("2026-12-03");
    expect(leerFechaInicio("2026-12-03T10:00:00Z")).toBe("2026-12-03");
    expect(leerFechaInicio(20261203)).toBeNull();
  });
  it("texto largo sin desfase de huso", () => {
    expect(fechaInicioLarga("2026-12-01")).toBe("1 de diciembre de 2026");
    expect(fechaInicioLarga(null)).toBe("—");
  });
});

describe("fechaInicioAGuardar", () => {
  it("solo escribe si es válida y cambió", () => {
    expect(fechaInicioAGuardar("2026-12-03", null)).toBe("2026-12-03");
    expect(fechaInicioAGuardar("2026-12-03", "2026-12-03")).toBeNull();
    expect(fechaInicioAGuardar("", null)).toBeNull();
    expect(fechaInicioAGuardar("2026-12-04", "2026-12-03")).toBe("2026-12-04");
  });
});

describe("permisos y columna que falta", () => {
  it("sin firmar cualquiera; firmado solo admin/directores; cancelado nadie", () => {
    expect(puedeEditarFechaInicioContrato({ status: "pending_signature", roles: ["commercial"] })).toBe(true);
    expect(puedeEditarFechaInicioContrato({ status: "signed", roles: ["commercial"] })).toBe(false);
    expect(puedeEditarFechaInicioContrato({ status: "active", roles: ["company_admin"] })).toBe(true);
    expect(puedeEditarFechaInicioContrato({ status: "cancelled", roles: ["company_admin"] })).toBe(false);
  });
  it("reconoce el error de columna inexistente", () => {
    expect(esColumnaFechaInicioQueFalta('column contracts.fecha_inicio_acordada does not exist')).toBe(true);
    expect(
      esColumnaFechaInicioQueFalta("Could not find the 'fecha_inicio_acordada' column of 'contracts' in the schema cache"),
    ).toBe(true);
    expect(esColumnaFechaInicioQueFalta("otro error")).toBe(false);
  });
});
