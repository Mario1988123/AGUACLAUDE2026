import { describe, expect, it } from "vitest";
import {
  esColumnaFechaInicioQueFalta,
  fechaInicioAGuardar,
  fechaInicioServicioAlInstalar,
  fechaInicioLarga,
  leerFechaInicio,
  puedeEditarFechaInicioContrato,
  sugerenciaFechaInicio,
} from "./fecha-inicio";

describe("sugerenciaFechaInicio", () => {
  it("día 3 de diciembre: a elegir, proporcional de 29 días o enero", () => {
    const s = sugerenciaFechaInicio("2026-12-03")!;
    expect(s.modo).toBe("a_elegir");
    expect(s.diasCobrados).toBe(29);
    expect(s.diasDelMes).toBe(31);
    expect(s.texto).toBe(
      "Empieza el 3: se elige con el cliente cobrar la parte proporcional de diciembre (29 días) o empezar la cuota entera en enero de 2027.",
    );
  });

  it("sin umbral del 15: el 15 y el 16 se tratan igual", () => {
    const a = sugerenciaFechaInicio("2026-11-15")!;
    const b = sugerenciaFechaInicio("2026-11-16")!;
    expect(a.modo).toBe("a_elegir");
    expect(b.modo).toBe("a_elegir");
    expect(a.diasCobrados).toBe(16);
    expect(b.diasCobrados).toBe(15);
    expect(b.mesCuota).toBe(12);
    expect(b.texto).toBe(
      "Empieza el 16: se elige con el cliente cobrar la parte proporcional de noviembre (15 días) o empezar la cuota entera en diciembre.",
    );
  });

  it("el 31: un solo día", () => {
    const s = sugerenciaFechaInicio("2026-12-31")!;
    expect(s.diasCobrados).toBe(1);
    expect(s.mesCuota).toBe(1);
    expect(s.anyoCuota).toBe(2027);
    expect(s.texto).toContain("(1 día)");
  });

  it("día 1: mes entero, sin elección", () => {
    const s = sugerenciaFechaInicio("2027-02-01")!;
    expect(s.modo).toBe("mes_completo");
    expect(s.diasCobrados).toBe(28);
    expect(s.mesCuota).toBe(2);
    expect(s.texto).toBe("Empieza el 1: se cobra febrero entero.");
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

describe("la fecha de inicio acordada manda en la activación (respuesta 1)", () => {
  const hoy = "2026-01-10";
  it("acordada anterior a la instalación: cuenta desde esa fecha y activa ya", () => {
    expect(fechaInicioServicioAlInstalar({ acordada: "2026-01-01", indicada: null, hoy })).toEqual({
      fecha: "2026-01-01",
      activarYa: true,
      origen: "acordada",
    });
  });
  it("acordada futura: se queda firmado (lo activa el cron)", () => {
    expect(fechaInicioServicioAlInstalar({ acordada: "2026-02-01", indicada: null, hoy })).toEqual({
      fecha: "2026-02-01",
      activarYa: false,
      origen: "acordada",
    });
  });
  it("la acordada gana a la indicada al cerrar", () => {
    expect(fechaInicioServicioAlInstalar({ acordada: "2026-01-01", indicada: "2026-01-15", hoy }).fecha).toBe(
      "2026-01-01",
    );
  });
  it("sin acordada: lo de antes (indicada o hoy)", () => {
    expect(fechaInicioServicioAlInstalar({ acordada: null, indicada: "2026-01-15", hoy })).toEqual({
      fecha: "2026-01-15",
      activarYa: false,
      origen: "indicada",
    });
    expect(fechaInicioServicioAlInstalar({ acordada: null, indicada: null, hoy })).toEqual({
      fecha: hoy,
      activarYa: true,
      origen: "hoy",
    });
  });
  it("una acordada no válida se ignora", () => {
    expect(fechaInicioServicioAlInstalar({ acordada: "2026-02-30", indicada: null, hoy }).origen).toBe("hoy");
  });
});
