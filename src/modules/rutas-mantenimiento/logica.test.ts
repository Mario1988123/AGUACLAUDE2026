import { describe, expect, it } from "vitest";
import {
  agruparEnParadas,
  claveMunicipio,
  clasificarParaAsignar,
  contarSinVisitaPorGrupo,
  esCandidata,
  resolverPeriodo,
  grupoDeParada,
  lunesDeSemana,
  resumirPorZonas,
  semanasDelPeriodo,
  textoAvisoLote,
  clasificarParaQuitar,
  clasificarParaCorreo,
  resumenOmitidas,
  textoAvisoQuitadas,
  zonaDeCp,
  type VisitaRuta,
  type ZonaServicio,
} from "./logica";

const zona = (id: string, name: string, prefijos: string[], extra: Partial<ZonaServicio> = {}): ZonaServicio => ({
  id,
  name,
  postal_prefixes: prefijos,
  weekdays: [0, 2],
  active: true,
  ...extra,
});

let n = 0;
function visita(p: Partial<VisitaRuta> & { dia: string }): VisitaRuta {
  n += 1;
  return {
    id: p.id ?? `v${n}`,
    customer_id: p.customer_id ?? "c1",
    cliente: p.cliente ?? "Cliente",
    address_id: p.address_id === undefined ? "a1" : p.address_id,
    postal_code: p.postal_code === undefined ? "07300" : p.postal_code,
    city: p.city === undefined ? "Inca" : p.city,
    tiene_coordenadas: p.tiene_coordenadas ?? true,
    scheduled_at: p.scheduled_at ?? `${p.dia}T08:00:00.000Z`,
    dia: p.dia,
    status: p.status ?? "preprogrammed",
    kind: p.kind ?? "contracted",
    technician_user_id: p.technician_user_id ?? null,
    customer_equipment_id: p.customer_equipment_id ?? null,
    coordenadas_aproximadas: p.coordenadas_aproximadas,
  };
}

describe("zonaDeCp", () => {
  const zonas = [zona("z1", "Mallorca", ["07"]), zona("z2", "Inca", ["073"]), zona("z3", "Inca centro", ["07300"])];
  it("gana el prefijo más largo", () => {
    expect(zonaDeCp("07300", zonas)?.id).toBe("z3");
    expect(zonaDeCp("07310", zonas)?.id).toBe("z2");
    expect(zonaDeCp("07001", zonas)?.id).toBe("z1");
  });
  it("tolera espacios y prefijos con espacios", () => {
    expect(zonaDeCp(" 07 300 ", [zona("z", "Z", [" 073 "])])?.id).toBe("z");
  });
  it("ignora zonas inactivas y prefijos vacíos", () => {
    expect(zonaDeCp("07300", [zona("z", "Z", ["073"], { active: false }), zona("y", "Y", [""])])).toBeNull();
  });
  it("sin CP o sin casar → null", () => {
    expect(zonaDeCp(null, zonas)).toBeNull();
    expect(zonaDeCp("28001", zonas)).toBeNull();
  });
  it("empate de longitud → nombre menor (no depende del orden)", () => {
    const a = zona("a", "Beta", ["073"]);
    const b = zona("b", "Alfa", ["073"]);
    expect(zonaDeCp("07300", [a, b])?.id).toBe("b");
    expect(zonaDeCp("07300", [b, a])?.id).toBe("b");
  });
});

describe("claveMunicipio", () => {
  it("junta variantes de mayúsculas, tildes y paréntesis", () => {
    expect(claveMunicipio("Inca")).toBe(claveMunicipio("INCA"));
    expect(claveMunicipio("Inca (Mallorca)")).toBe("inca");
    expect(claveMunicipio("Alcúdia")).toBe(claveMunicipio("alcudia"));
    expect(claveMunicipio(null)).toBe("");
  });
});

describe("semanas", () => {
  it("lunes de la semana", () => {
    expect(lunesDeSemana("2026-12-06")).toBe("2026-11-30"); // domingo
    expect(lunesDeSemana("2026-11-30")).toBe("2026-11-30"); // lunes
  });
  it("semanas que toca un mes", () => {
    const s = semanasDelPeriodo("2026-12-01", "2027-01-01");
    expect(s[0]).toBe("2026-11-30");
    expect(s[s.length - 1]).toBe("2026-12-28");
    expect(s).toHaveLength(5);
  });
});

describe("agruparEnParadas", () => {
  it("mismo cliente y dirección dentro de 30 días → una parada con la fecha más temprana", () => {
    const p = agruparEnParadas(
      [visita({ dia: "2027-01-20" }), visita({ dia: "2027-01-05" }), visita({ dia: "2027-02-03" })],
      "2026-12-04",
    );
    expect(p).toHaveLength(1);
    expect(p[0]?.dia).toBe("2027-01-05");
    expect(p[0]?.visitas).toHaveLength(3);
  });
  it("más de 30 días desde la primera → parada nueva", () => {
    const p = agruparEnParadas([visita({ dia: "2027-01-01" }), visita({ dia: "2027-02-05" })], "2026-12-04");
    expect(p).toHaveLength(2);
  });
  it("otra dirección del mismo cliente → otra parada", () => {
    const p = agruparEnParadas(
      [visita({ dia: "2027-01-01", address_id: "a1" }), visita({ dia: "2027-01-02", address_id: "a2" })],
      "2026-12-04",
    );
    expect(p).toHaveLength(2);
  });
  it("marca atrasadas y sin coordenadas si alguna visita no tiene", () => {
    const p = agruparEnParadas(
      [visita({ dia: "2026-11-20" }), visita({ dia: "2026-11-25", tiene_coordenadas: false })],
      "2026-12-04",
    );
    expect(p[0]?.atrasada).toBe(true);
    expect(p[0]?.tiene_coordenadas).toBe(false);
  });
  it("marca ubicación aproximada si alguna visita la tiene", () => {
    const p = agruparEnParadas(
      [visita({ dia: "2026-12-20" }), visita({ dia: "2026-12-22", coordenadas_aproximadas: true })],
      "2026-12-04",
    );
    expect(p).toHaveLength(1);
    expect(p[0]?.coordenadas_aproximadas).toBe(true);
    expect(agruparEnParadas([visita({ dia: "2026-12-20" })], "2026-12-04")[0]?.coordenadas_aproximadas).toBe(false);
  });
});

describe("grupoDeParada", () => {
  it("sin dirección o sin CP → Sin localizar", () => {
    expect(grupoDeParada({ address_id: null, postal_code: "07300", city: "Inca" }, []).tipo).toBe("sin_localizar");
    expect(grupoDeParada({ address_id: "a", postal_code: " ", city: "Inca" }, []).tipo).toBe("sin_localizar");
  });
  it("CP sin zona → municipio; sin municipio → por CP", () => {
    expect(grupoDeParada({ address_id: "a", postal_code: "07300", city: "INCA" }, []).clave).toBe("municipio:inca");
    expect(grupoDeParada({ address_id: "a", postal_code: "07300", city: null }, []).clave).toBe("cp:07300");
  });
  it("CP con zona → zona", () => {
    const g = grupoDeParada({ address_id: "a", postal_code: "07300", city: "Inca" }, [zona("z", "Norte", ["073"])]);
    expect(g).toMatchObject({ tipo: "zona", clave: "zona:z", nombre: "Norte" });
  });
});

describe("resumirPorZonas", () => {
  const periodo = { desde: "2027-01-01", hastaExclusiva: "2027-02-01" };
  const visitas = [
    visita({ dia: "2027-01-05", customer_id: "c1", address_id: "a1", postal_code: "07300", city: "Inca" }),
    visita({ dia: "2027-01-06", customer_id: "c1", address_id: "a1", postal_code: "07300", city: "Inca" }),
    visita({ dia: "2027-01-12", customer_id: "c2", address_id: "a2", postal_code: "07300", city: "INCA" }),
    visita({ dia: "2027-01-12", customer_id: "c3", address_id: "a3", postal_code: "07400", city: "Alcúdia" }),
    visita({ dia: "2027-01-13", customer_id: "c4", address_id: null, postal_code: null, city: null }),
    visita({ dia: "2026-11-20", customer_id: "c5", address_id: "a5", postal_code: "", city: "Palma" }),
    visita({ dia: "2027-01-20", customer_id: "c6", address_id: "a6", postal_code: "07400", city: "Alcudia", technician_user_id: "t1" }),
  ];
  const paradas = agruparEnParadas(visitas, "2026-12-04");

  it("sin zonas: agrupa por municipio y no pierde ni duplica nada", () => {
    const r = resumirPorZonas(paradas, [], periodo);
    expect(r.grupos.map((g) => g.clave)).toEqual(["municipio:alcudia", "municipio:inca", "sin-localizar"]);
    const sumaParadas = r.grupos.reduce((s, g) => s + g.cifras.paradas, 0);
    const sumaVisitas = r.grupos.reduce((s, g) => s + g.cifras.visitas, 0);
    expect(sumaParadas).toBe(paradas.length);
    expect(sumaVisitas).toBe(visitas.length);
    expect(r.totales.visitas).toBe(visitas.length);
    const inca = r.grupos.find((g) => g.clave === "municipio:inca")!;
    expect(inca.cifras.paradas).toBe(2);
    expect(inca.codigosPostales).toEqual([{ cp: "07300", paradas: 2 }]);
    const sinLoc = r.grupos.find((g) => g.tipo === "sin_localizar")!;
    expect(sinLoc.cifras.paradas).toBe(2);
    expect(sinLoc.cifras.atrasadas).toBe(1);
  });

  it("con zonas: usa la zona, enseña las zonas vacías y cuenta sin técnico", () => {
    const zonas = [zona("n", "Norte", ["074"]), zona("v", "Vacía", ["08"])];
    const r = resumirPorZonas(paradas, zonas, periodo);
    expect(r.grupos.map((g) => g.clave)).toEqual(["zona:n", "zona:v", "municipio:inca", "sin-localizar"]);
    const norte = r.grupos[0];
    expect(norte?.cifras).toMatchObject({ paradas: 2, sinTecnico: 1 });
    expect(norte?.weekdays).toEqual([0, 2]);
    expect(r.grupos[1]?.cifras.paradas).toBe(0);
  });

  it("barras por semana sin contar las atrasadas", () => {
    const r = resumirPorZonas(paradas, [], periodo);
    const total = r.grupos.flatMap((g) => g.semanas).reduce((s, x) => s + x.paradas, 0);
    expect(total).toBe(paradas.filter((p) => !p.atrasada).length);
  });
});

describe("resolverPeriodo", () => {
  it("este mes, mes siguiente (cruce de año) y 3 meses por defecto", () => {
    expect(resolverPeriodo("este_mes", "2026-12-04")).toMatchObject({ desde: "2026-12-01", hastaExclusiva: "2027-01-01" });
    expect(resolverPeriodo("mes_siguiente", "2026-12-04")).toMatchObject({ desde: "2027-01-01", hastaExclusiva: "2027-02-01" });
    expect(resolverPeriodo("tres_meses", "2026-12-04")).toMatchObject({
      clave: "tres_meses",
      desde: "2026-12-01",
      hastaExclusiva: "2027-03-01",
    });
  });
  it("por defecto: próximas 2 semanas desde hoy (14 días, cruce de año)", () => {
    expect(resolverPeriodo(undefined, "2026-12-24")).toEqual({
      clave: "dos_semanas",
      desde: "2026-12-24",
      hastaExclusiva: "2027-01-07",
    });
    expect(resolverPeriodo("dos_semanas", "2026-12-04").hastaExclusiva).toBe("2026-12-18");
    expect(resolverPeriodo("cualquiera", "2026-12-04").clave).toBe("dos_semanas");
  });
  it("personalizado inclusivo; mal formado o de más de un año → periodo por defecto", () => {
    expect(resolverPeriodo("personalizado", "2026-12-04", "2027-01-10", "2027-01-20")).toMatchObject({
      clave: "personalizado",
      desde: "2027-01-10",
      hastaExclusiva: "2027-01-21",
    });
    expect(resolverPeriodo("personalizado", "2026-12-04", "2027-01-20", "2027-01-10").clave).toBe("dos_semanas");
    expect(resolverPeriodo("personalizado", "2026-12-04", "2027-01-01", "2028-06-01").clave).toBe("dos_semanas");
    expect(resolverPeriodo("personalizado", "2026-12-04", "x", "2027-01-01").clave).toBe("dos_semanas");
  });
});

describe("esCandidata", () => {
  const periodo = { desde: "2027-01-01", hastaExclusiva: "2027-02-01" };
  const hoy = "2026-12-04";
  it("preprogramada del periodo sí; confirmada con técnico no; confirmada sin técnico sí", () => {
    expect(esCandidata({ status: "preprogrammed", technician_user_id: "t", dia: "2027-01-10" }, periodo, hoy)).toBe(true);
    expect(esCandidata({ status: "scheduled", technician_user_id: "t", dia: "2027-01-10" }, periodo, hoy)).toBe(false);
    expect(esCandidata({ status: "scheduled", technician_user_id: null, dia: "2027-01-10" }, periodo, hoy)).toBe(true);
  });
  it("atrasada entra aunque el periodo empiece más tarde; entre hoy y el periodo no", () => {
    expect(esCandidata({ status: "preprogrammed", technician_user_id: null, dia: "2026-11-01" }, periodo, hoy)).toBe(true);
    expect(esCandidata({ status: "preprogrammed", technician_user_id: null, dia: "2026-12-20" }, periodo, hoy)).toBe(false);
    expect(esCandidata({ status: "preprogrammed", technician_user_id: null, dia: "2027-02-01" }, periodo, hoy)).toBe(false);
  });
  it("needs_callback y en curso no", () => {
    expect(esCandidata({ status: "needs_callback", technician_user_id: null, dia: "2027-01-10" }, periodo, hoy)).toBe(false);
    expect(esCandidata({ status: "in_progress", technician_user_id: null, dia: "2027-01-10" }, periodo, hoy)).toBe(false);
  });
});

describe("contarSinVisitaPorGrupo", () => {
  it("cuenta cada cliente una vez y salta los que tienen visita pendiente", () => {
    const m = contarSinVisitaPorGrupo(
      [
        { customer_id: "c1", address_id: "a1", postal_code: "07300", city: "Inca" },
        { customer_id: "c1", address_id: "a9", postal_code: "07400", city: "Alcudia" },
        { customer_id: "c2", address_id: "a2", postal_code: "07300", city: "INCA" },
        { customer_id: "c3", address_id: null, postal_code: null, city: null },
        { customer_id: "c4", address_id: "a4", postal_code: "07300", city: "Inca" },
      ],
      new Set(["c4"]),
      [],
    );
    expect(m.get("municipio:inca")).toBe(2);
    expect(m.get("municipio:alcudia")).toBeUndefined();
    expect(m.get("sin-localizar")).toBe(1);
  });
});

describe("clasificarParaAsignar", () => {
  it("un id ajeno (no leído con el filtro de empresa) no se aplica", () => {
    const r = clasificarParaAsignar(
      ["a", "ajeno", "b", "c", "a"],
      [
        { id: "a", status: "preprogrammed", technician_user_id: null },
        { id: "b", status: "completed", technician_user_id: null },
        { id: "c", status: "scheduled", technician_user_id: "t1" },
      ],
      "t1",
    );
    expect(r.aplicables).toEqual(["a"]);
    expect(r.omitidas).toEqual([
      { id: "ajeno", motivo: "no_encontrada" },
      { id: "b", motivo: "estado" },
      { id: "c", motivo: "ya_asignada" },
    ]);
  });
});

describe("textoAvisoLote", () => {
  it("singular y plural con rango", () => {
    expect(textoAvisoLote(1, "05-01", "05-01").title).toBe("Mantenimiento asignado");
    expect(textoAvisoLote(23, "01-09", "30-09").body).toContain("23 mantenimientos entre el 01-09 y el 30-09");
    expect(textoAvisoLote(2, "01-09", "01-09").body).toContain("para el 01-09");
  });
});

describe("clasificarParaQuitar", () => {
  it("solo las de la empresa, en estado asignable y con técnico", () => {
    const r = clasificarParaQuitar(
      ["a", "b", "c", "d", "a"],
      [
        { id: "a", status: "preprogrammed", technician_user_id: "t1" },
        { id: "b", status: "completed", technician_user_id: "t1" },
        { id: "c", status: "scheduled", technician_user_id: null },
      ],
    );
    expect(r.aplicables).toEqual(["a"]);
    expect(r.omitidas).toEqual([
      { id: "b", motivo: "estado" },
      { id: "c", motivo: "sin_tecnico" },
      { id: "d", motivo: "no_encontrada" },
    ]);
  });
});

describe("textoAvisoQuitadas", () => {
  it("una o varias", () => {
    expect(textoAvisoQuitadas(1, "05-01", "05-01").body).toContain("del 05-01");
    expect(textoAvisoQuitadas(3, "01-09", "30-09").title).toBe("3 mantenimientos retirados");
  });
});

describe("clasificarParaCorreo", () => {
  const ahora = Date.parse("2026-12-04T10:00:00Z");
  it("descarta otras empresas, estados cerrados, fechas pasadas y envíos recientes", () => {
    const r = clasificarParaCorreo(
      ["ok", "viejo", "estado", "pasada", "reciente", "fuera"],
      [
        { id: "ok", status: "preprogrammed", scheduled_at: "2026-12-10T08:00:00Z", customer_reminder_sent_at: null },
        { id: "viejo", status: "scheduled", scheduled_at: "2026-12-10T08:00:00Z", customer_reminder_sent_at: "2026-11-20T08:00:00Z" },
        { id: "estado", status: "completed", scheduled_at: "2026-12-10T08:00:00Z", customer_reminder_sent_at: null },
        { id: "pasada", status: "preprogrammed", scheduled_at: "2026-12-01T08:00:00Z", customer_reminder_sent_at: null },
        { id: "reciente", status: "preprogrammed", scheduled_at: "2026-12-20T08:00:00Z", customer_reminder_sent_at: "2026-12-01T08:00:00Z" },
      ],
      ahora,
    );
    expect(r.aplicables).toEqual(["ok", "viejo"]);
    expect(r.omitidas.map((o) => o.motivo)).toEqual(["estado", "pasada", "reciente", "no_encontrada"]);
  });
  it("resume los motivos", () => {
    expect(resumenOmitidas([{ motivo: "sin_email" }, { motivo: "sin_email" }, { motivo: "pasada" }])).toBe(
      "cliente sin email: 2 · fecha ya pasada: 1",
    );
  });
});
