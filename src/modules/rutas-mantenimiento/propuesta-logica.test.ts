import { describe, expect, it } from "vitest";
import type { Parada, VisitaRuta, ZonaServicio } from "./logica";
import {
  DESPLAZAMIENTO_SIN_COORDENADAS_MIN,
  MINUTOS_INSTALACION_POR_DEFECTO,
  PARAMETROS_POR_DEFECTO,
  calcularOcupadoMin,
  centroidesPorCp,
  clasificarParaAplicar,
  clasificarParaDeshacer,
  diaSemana,
  diasEntre,
  jornadaPorDia,
  minutosConduccion,
  normalizarParametros,
  ordenarDia,
  paradaAPlan,
  planificarRutas,
  puedeDeshacerse,
  resumenAplicacion,
  textoPorQue,
  ventanaParada,
  type EntradaPlan,
  type EventoOcupacion,
  type FilaPropuesta,
  type ParadaPlan,
  type ParametrosRuta,
  type TecnicoPlan,
} from "./propuesta-logica";

// 2027-03-01 es lunes.
const LUNES = "2027-03-01";
const MIERCOLES = "2027-03-03";
const PRIMER_DIA = "2027-02-01";
const P = PARAMETROS_POR_DEFECTO;
const INCA = { lat: 39.72, lng: 2.91 };

function parada(clave: string, vencimiento: string, extra: Partial<ParadaPlan> = {}): ParadaPlan {
  return {
    clave,
    visitaIds: [clave],
    customerId: `c-${clave}`,
    addressId: `a-${clave}`,
    zonaId: null,
    grupoNombre: "Inca",
    pool: "fuera",
    weekdays: null,
    cp: "07300",
    municipio: "inca",
    punto: INCA,
    aproximada: false,
    vencimiento,
    maquinas: 1,
    fechaFija: null,
    tecnicoPreferido: null,
    localizable: true,
    ...extra,
  };
}

function tecnico(id: string, extra: Partial<TecnicoPlan> = {}): TecnicoPlan {
  return { id, base: INCA, jornadaPorDia: [480, 480, 480, 480, 480, null, null], ...extra };
}

function entrada(paradas: ParadaPlan[], tecnicos: TecnicoPlan[], extra: Partial<EntradaPlan> = {}): EntradaPlan {
  return { paradas, tecnicos, ocupadoMin: {}, festivos: [], primerDia: PRIMER_DIA, params: P, ...extra };
}

function porDia(r: ReturnType<typeof planificarRutas>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of r.dias) out[`${d.tecnico}|${d.fecha}`] = d.claves.length;
  return out;
}

describe("ventana 45/30", () => {
  it("por defecto son 45 días antes y 30 después del vencimiento", () => {
    expect(P.adelantoDias).toBe(45);
    expect(P.retrasoDias).toBe(30);
    expect(ventanaParada("2027-06-15", "2027-01-01", P)).toEqual({ desde: "2027-05-01", hasta: "2027-07-15" });
  });
  it("nunca empieza antes de mañana", () => {
    expect(ventanaParada("2027-01-10", "2027-01-05", P)).toEqual({ desde: "2027-01-05", hasta: "2027-02-09" });
  });
  it("una atrasada pasada de su retraso se hace cuanto antes, no se descarta", () => {
    expect(ventanaParada("2026-11-01", "2027-01-05", P)).toEqual({ desde: "2027-01-05", hasta: "2027-02-04" });
  });
  it("ninguna parada colocada se sale de su ventana; lo que no cabe va a «No cabe» con motivo", () => {
    const params: ParametrosRuta = { ...P, minutosVisita: 400 }; // una visita al día
    const paradas = Array.from({ length: 100 }, (_, i) => parada(`p${String(i).padStart(3, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(paradas, [tecnico("A")], { params }));
    expect(r.colocadas.length + r.noCaben.length).toBe(100);
    expect(r.colocadas.length).toBeGreaterThan(40);
    for (const c of r.colocadas) {
      const d = diasEntre(MIERCOLES, c.fecha);
      expect(d).toBeGreaterThanOrEqual(-45);
      expect(d).toBeLessThanOrEqual(30);
    }
    expect(r.noCaben[0]!.motivo).toMatch(/sin hueco en la jornada entre el 01-02 y el 02-04/);
    for (const d of r.dias) expect(d.claves.length).toBe(1);
  });
});

describe("jornada del técnico", () => {
  it("horario propio menos el descanso; el resto de días no trabaja", () => {
    const j = jornadaPorDia([{ day_of_week: 0, starts_at: "08:00:00", ends_at: "16:00:00", break_minutes: 30 }], {}, 480);
    expect(j).toEqual([450, null, null, null, null, null, null]);
  });
  it("sin horario, el horario comercial de la empresa", () => {
    const bh = { mon: { open: "09:00", close: "18:00" }, tue: null, sat: { open: "09:00", close: "13:00" } };
    expect(jornadaPorDia([], bh, 480)).toEqual([540, null, null, null, null, 240, null]);
  });
  it("sin nada, de lunes a viernes con la jornada por defecto", () => {
    expect(jornadaPorDia([], {}, 480)).toEqual([480, 480, 480, 480, 480, null, null]);
  });
});

describe("tiempos de un día", () => {
  it("km en línea recta × factor / velocidad", () => {
    // 10 km × 1,3 / 40 km/h = 19,5 min → 20
    expect(minutosConduccion(10, P)).toBe(20);
  });
  it("sin coordenadas usa el tiempo por defecto por CP, y desde la base el de «otro»", () => {
    const sin = [parada("a", MIERCOLES, { punto: null }), parada("b", MIERCOLES, { punto: null })];
    const o = ordenarDia(INCA, sin, P);
    expect(o.minutosDesplazamiento).toBe(
      DESPLAZAMIENTO_SIN_COORDENADAS_MIN.otro + DESPLAZAMIENTO_SIN_COORDENADAS_MIN.mismoCp + DESPLAZAMIENTO_SIN_COORDENADAS_MIN.otro,
    );
    expect(o.minutosVisitas).toBe(80);
    expect(o.orientativo).toBe(true);
  });
  it("las paradas sin punto van detrás de la de su mismo CP", () => {
    const o = ordenarDia(
      INCA,
      [
        parada("a", MIERCOLES, { cp: "07300" }),
        parada("b", MIERCOLES, { cp: "07400", punto: { lat: 39.9, lng: 3.1 } }),
        parada("c", MIERCOLES, { cp: "07300", punto: null }),
      ],
      P,
    );
    expect(o.tramos.map((t) => t.clave)).toEqual(["a", "c", "b"]);
  });
  it("cada máquina más de la parada suma su tiempo", () => {
    const o = ordenarDia(null, [parada("a", MIERCOLES, { maquinas: 3 })], P);
    expect(o.minutosVisitas).toBe(40 + 2 * 15);
    expect(o.minutosDesplazamiento).toBe(0);
  });
});

describe("capacidad según el día y la distancia", () => {
  it("todas en el mismo sitio: caben 12 de 40 min en 8 h; el resto, el día de antes", () => {
    const paradas = Array.from({ length: 20 }, (_, i) => parada(`p${String(i).padStart(2, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(paradas, [tecnico("A")]));
    expect(porDia(r)).toEqual({ "A|2027-03-03": 12, "A|2027-03-02": 8 });
    expect(r.noCaben).toEqual([]);
  });
  it("lejos entre sí caben menos al día, y nunca se pasa de la jornada", () => {
    // Una cada ~5 km hacia el norte (0,045° de latitud).
    const paradas = Array.from({ length: 20 }, (_, i) =>
      parada(`p${String(i).padStart(2, "0")}`, MIERCOLES, { punto: { lat: INCA.lat + 0.045 * i, lng: INCA.lng } }),
    );
    const r = planificarRutas(entrada(paradas, [tecnico("A")]));
    expect(r.colocadas.length).toBe(20);
    expect(Math.max(...r.dias.map((d) => d.claves.length))).toBeLessThan(12);
    for (const d of r.dias) expect(d.minutosUsados).toBeLessThanOrEqual(d.minutosJornada);
  });
  it("sin coordenadas: 8 en el día (40 + 40n + 10(n−1) + 40 ≤ 480)", () => {
    const paradas = Array.from({ length: 8 }, (_, i) => parada(`p${i}`, MIERCOLES, { punto: null }));
    const r = planificarRutas(entrada([...paradas, parada("p9", MIERCOLES, { punto: null })], [tecnico("A")]));
    expect(porDia(r)["A|2027-03-03"]).toBe(8);
  });
  it("lo que el técnico ya tiene ese día resta jornada", () => {
    const paradas = Array.from({ length: 12 }, (_, i) => parada(`p${String(i).padStart(2, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(paradas, [tecnico("A")], { ocupadoMin: { "A|2027-03-03": 240 } }));
    expect(porDia(r)["A|2027-03-03"]).toBe(6);
  });
  it("respeta los días de la zona y los festivos", () => {
    const enZona = parada("z", MIERCOLES, { pool: "zona:n", weekdays: [3] }); // solo jueves
    const r = planificarRutas(entrada([enZona], [tecnico("A")], { festivos: ["2027-03-04"] }));
    // Jueves 04 es festivo → el jueves anterior (25-02) a 6 días frente al 11-03 a 8.
    expect(r.colocadas[0]!.fecha).toBe("2027-02-25");
    expect(diaSemana(r.colocadas[0]!.fecha)).toBe(3);
  });
  it("sin dirección o sin CP va a «No cabe» como «Sin localizar»", () => {
    const r = planificarRutas(entrada([parada("x", MIERCOLES, { localizable: false })], [tecnico("A")]));
    expect(r.noCaben).toEqual([{ clave: "x", motivo: "Sin localizar: falta la dirección o su código postal" }]);
  });
});

describe("reparto por carga", () => {
  it("con dos técnicos libres se reparte a partes iguales", () => {
    const paradas = Array.from({ length: 24 }, (_, i) => parada(`p${String(i).padStart(2, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(paradas, [tecnico("B"), tecnico("A")]));
    const cuenta = (t: string) => r.colocadas.filter((c) => c.tecnico === t).length;
    expect(cuenta("A")).toBe(12);
    expect(cuenta("B")).toBe(12);
  });
  it("el más cargado va después", () => {
    const r = planificarRutas(
      entrada([parada("p1", MIERCOLES)], [tecnico("A"), tecnico("B")], { ocupadoMin: { "A|2027-03-10": 300 } }),
    );
    expect(r.colocadas[0]!.tecnico).toBe("B");
  });
  it("el técnico preferido va primero si tiene hueco", () => {
    const r = planificarRutas(entrada([parada("p1", MIERCOLES, { tecnicoPreferido: "B" })], [tecnico("A"), tecnico("B")]));
    expect(r.colocadas[0]!.tecnico).toBe("B");
  });
});

describe("propuesta repetible y retoques", () => {
  const paradas = Array.from({ length: 30 }, (_, i) =>
    parada(`p${String(i).padStart(2, "0")}`, i % 2 ? MIERCOLES : LUNES, {
      punto: { lat: INCA.lat + 0.01 * (i % 7), lng: INCA.lng + 0.02 * (i % 5) },
    }),
  );
  it("la misma entrada da siempre la misma propuesta, aunque llegue en otro orden", () => {
    const a = planificarRutas(entrada(paradas, [tecnico("A"), tecnico("B")]));
    const b = planificarRutas(entrada([...paradas].reverse(), [tecnico("B"), tecnico("A")]));
    expect(b).toEqual(a);
  });
  it("lo fijado a mano se queda y lo quitado no se coloca", () => {
    const r = planificarRutas(
      entrada(paradas, [tecnico("A"), tecnico("B")], {
        fijadas: [{ clave: "p00", tecnico: "B", fecha: "2027-03-12" }],
        excluidas: ["p01"],
      }),
    );
    const p00 = r.colocadas.find((c) => c.clave === "p00")!;
    expect(p00).toMatchObject({ tecnico: "B", fecha: "2027-03-12", fijada: true });
    expect(r.colocadas.some((c) => c.clave === "p01")).toBe(false);
    expect(r.excluidas).toEqual(["p01"]);
  });
  it("la fecha del cliente no se mueve", () => {
    const r = planificarRutas(entrada([parada("f", MIERCOLES, { fechaFija: "2027-03-05" })], [tecnico("A")]));
    expect(r.colocadas[0]!.fecha).toBe("2027-03-05");
  });
  it("franja: la primera mitad de la jornada es de mañana", () => {
    const muchas = Array.from({ length: 12 }, (_, i) => parada(`p${String(i).padStart(2, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(muchas, [tecnico("A")]));
    const franjas = r.colocadas.sort((a, b) => a.orden - b.orden).map((c) => c.franja);
    expect(franjas.filter((f) => f === "manana").length).toBe(6);
    expect(franjas[0]).toBe("manana");
    expect(franjas[11]).toBe("tarde");
  });
});

describe("agrupar en paradas del plan", () => {
  const zonas: ZonaServicio[] = [
    { id: "zn", name: "Norte", postal_prefixes: ["073"], weekdays: [3, 0], active: true, technician_user_id: "T" },
  ];
  const v = (id: string, extra: Partial<VisitaRuta>): VisitaRuta => ({
    id,
    customer_id: "c1",
    cliente: "Cliente",
    address_id: "a1",
    postal_code: "07300",
    city: "Inca",
    tiene_coordenadas: false,
    scheduled_at: `${MIERCOLES}T09:00:00Z`,
    dia: MIERCOLES,
    status: "preprogrammed",
    kind: null,
    technician_user_id: null,
    customer_equipment_id: null,
    ...extra,
  });
  const p = (visitas: VisitaRuta[]): Parada => ({
    clave: "c1|a1|2027-03-03",
    customer_id: "c1",
    cliente: "Cliente",
    address_id: "a1",
    postal_code: "07300",
    city: "Inca",
    tiene_coordenadas: false,
    coordenadas_aproximadas: false,
    dia: MIERCOLES,
    atrasada: false,
    visitas,
  });
  it("varias máquinas son una parada; zona, días y técnico habitual de la zona", () => {
    const pp = paradaAPlan(p([v("v2", {}), v("v1", { lat: 39.7, lng: 2.9 })]), zonas, new Map());
    expect(pp).toMatchObject({
      visitaIds: ["v1", "v2"],
      maquinas: 2,
      pool: "zona:zn",
      weekdays: [0, 3],
      punto: { lat: 39.7, lng: 2.9 },
      aproximada: false,
      tecnicoPreferido: "T",
    });
  });
  it("sin coordenadas toma la media de su CP como punto aproximado", () => {
    const c = centroidesPorCp([
      { postal_code: "07300", lat: 39.7, lng: 2.9 },
      { postal_code: "07 300", lat: 39.8, lng: 3.0 },
      { postal_code: "07400", lat: null, lng: null },
    ]);
    const pp = paradaAPlan(p([v("v1", {})]), [], c);
    expect(pp.punto!.lat).toBeCloseTo(39.75);
    expect(pp.aproximada).toBe(true);
    expect(pp.pool).toBe("fuera");
  });
  it("el técnico que ya tiene la visita manda sobre el de la zona; la fecha confirmada es fija", () => {
    const pp = paradaAPlan(p([v("v1", { technician_user_id: "X", fecha_fija: true })]), zonas, new Map());
    expect(pp.tecnicoPreferido).toBe("X");
    expect(pp.fechaFija).toBe(MIERCOLES);
  });
});

describe("parámetros", () => {
  it("lo que falta o se sale de rango vuelve al valor por defecto", () => {
    expect(normalizarParametros({ adelantoDias: 10, velocidadKmh: 999, factorCarretera: "1.456" })).toEqual({
      ...P,
      adelantoDias: 10,
      factorCarretera: 1.46,
    });
    expect(normalizarParametros(null)).toEqual(P);
  });
});

describe("revisar, aplicar y deshacer", () => {
  const fila = (id: string, extra: Partial<FilaPropuesta> = {}): FilaPropuesta & { id: string } => ({
    id: `f-${id}`,
    maintenance_job_id: id,
    fecha: "2027-03-10",
    franja: "manana",
    technician_user_id: "A",
    excluida: false,
    fecha_fija: false,
    scheduled_at_previo: "2027-03-03T09:00:00.000Z",
    technician_previo: null,
    status_previo: "preprogrammed",
    dia_previo: "2027-03-03",
    ...extra,
  });

  it("resumen: cambian de fecha, reciben técnico, quedan igual, no caben y movidas más de 15 días", () => {
    const r = resumenAplicacion([
      fila("1"),
      fila("2", { fecha: "2027-03-03", technician_previo: "A" }),
      fila("3", { fecha: null }),
      fila("4", { excluida: true }),
      fila("5", { fecha: "2027-04-02", technician_previo: "A" }),
    ]);
    expect(r).toEqual({
      cambianFecha: 2,
      recibenTecnico: 1,
      quedanIgual: 1,
      noCaben: 1,
      quitadas: 1,
      movidasMucho: [{ id: "5", dias: 30 }],
    });
  });

  it("aplicar: se salta la visita que alguien cambió después de calcular o de otra empresa", () => {
    const actuales = [
      { id: "1", status: "preprogrammed", scheduled_at: "2027-03-03T09:00:00+00:00", technician_user_id: null },
      { id: "2", status: "preprogrammed", scheduled_at: "2027-03-04T09:00:00Z", technician_user_id: null },
      { id: "3", status: "completed", scheduled_at: "2027-03-03T09:00:00Z", technician_user_id: null },
      { id: "5", status: "preprogrammed", scheduled_at: "2027-03-03T09:00:00Z", technician_user_id: "A" },
    ];
    const r = clasificarParaAplicar(
      [fila("1"), fila("2"), fila("3"), fila("4"), fila("5", { fecha: "2027-03-03", technician_previo: "A" })],
      actuales,
    );
    expect(r.aplicables.map((f) => f.maintenance_job_id)).toEqual(["1"]);
    expect(r.sinCambios.map((f) => f.maintenance_job_id)).toEqual(["5"]);
    expect(r.saltadas).toEqual([
      { id: "2", motivo: "cambiada" },
      { id: "3", motivo: "estado" },
      { id: "4", motivo: "no_encontrada" },
    ]);
  });

  it("deshacer: solo lo que nadie ha tocado después (el cliente confirmó → no)", () => {
    const aplicadas = [
      { maintenance_job_id: "1", resultado: "aplicada", status_previo: "preprogrammed", scheduled_at_aplicado: "2027-03-10T09:00:00Z", technician_aplicado: "A" },
      { maintenance_job_id: "2", resultado: "aplicada", status_previo: "preprogrammed", scheduled_at_aplicado: "2027-03-10T09:00:00Z", technician_aplicado: "A" },
      { maintenance_job_id: "3", resultado: "saltada", status_previo: "preprogrammed", scheduled_at_aplicado: null, technician_aplicado: null },
    ];
    const r = clasificarParaDeshacer(aplicadas, [
      { id: "1", status: "preprogrammed", scheduled_at: "2027-03-10T09:00:00.000Z", technician_user_id: "A" },
      { id: "2", status: "scheduled", scheduled_at: "2027-03-10T09:00:00Z", technician_user_id: "A" },
    ]);
    expect(r.deshacibles.map((f) => f.maintenance_job_id)).toEqual(["1"]);
    expect(r.tocadas).toEqual(["2"]);
  });

  it("deshacer solo durante 7 días", () => {
    const ahora = Date.parse("2027-03-10T12:00:00Z");
    expect(puedeDeshacerse("2027-03-04T12:00:00Z", ahora)).toBe(true);
    expect(puedeDeshacerse("2027-03-03T11:00:00Z", ahora)).toBe(false);
    expect(puedeDeshacerse(null, ahora)).toBe(false);
  });

  it("por qué está ahí", () => {
    expect(
      textoPorQue({
        vencimiento: "2027-09-14",
        fecha: "2027-09-08",
        orden: 2,
        kmDesdeAnterior: 2.1,
        minutosDesplazamiento: 5,
        aproximada: false,
        fechaFija: false,
      }),
    ).toBe("vence el 14-09 · adelantada 6 días · a 2,1 km de la anterior");
  });
});

describe("calcularOcupadoMin · instalaciones restan tiempo (Mario 2026-12-05)", () => {
  const claveDia = (iso: string) => iso.slice(0, 10);
  const jornadaDe = () => 480;
  const base = { mantenimientos: [], claveDia, jornadaDe };
  const inst = (id: string, tec: string, at: string, free_trial_id: string | null = null) => ({
    id,
    installer_user_id: tec,
    scheduled_at: at,
    free_trial_id,
  });
  const ev = (o: Partial<EventoOcupacion>): EventoOcupacion => ({
    assigned_user_id: "A",
    starts_at: "2027-03-03T09:00:00Z",
    ends_at: null,
    all_day: false,
    status: "scheduled",
    subject_type: null,
    subject_id: null,
    ...o,
  });

  it("una instalación SIN cita de agenda resta la duración por defecto", () => {
    const r = calcularOcupadoMin({ ...base, eventos: [], instalaciones: [inst("i1", "A", "2027-03-03T09:00:00Z")] });
    expect(r).toEqual({ "A|2027-03-03": MINUTOS_INSTALACION_POR_DEFECTO });
    expect(MINUTOS_INSTALACION_POR_DEFECTO).toBe(120);
  });

  it("con cita enlazada cuenta la duración de la cita y NO se suma dos veces", () => {
    const r = calcularOcupadoMin({
      ...base,
      eventos: [ev({ subject_type: "installation", subject_id: "i1", ends_at: "2027-03-03T12:00:00Z" })],
      instalaciones: [inst("i1", "A", "2027-03-03T09:00:00Z")],
    });
    expect(r).toEqual({ "A|2027-03-03": 180 });
  });

  it("instalación de prueba gratuita con la cita colgada de la prueba tampoco se duplica", () => {
    const r = calcularOcupadoMin({
      ...base,
      eventos: [ev({ subject_type: "free_trial", subject_id: "ft1", ends_at: "2027-03-03T11:00:00Z" })],
      instalaciones: [inst("i2", "A", "2027-03-03T09:00:00Z", "ft1")],
    });
    expect(r).toEqual({ "A|2027-03-03": 120 });
  });

  it("si la cita está cancelada, la instalación sigue restando con la duración por defecto", () => {
    const r = calcularOcupadoMin({
      ...base,
      eventos: [ev({ subject_type: "installation", subject_id: "i1", status: "cancelled", ends_at: "2027-03-03T10:00:00Z" })],
      instalaciones: [inst("i1", "A", "2027-03-03T09:00:00Z")],
    });
    expect(r).toEqual({ "A|2027-03-03": MINUTOS_INSTALACION_POR_DEFECTO });
  });

  it("suma con mantenimientos y otras citas, por técnico y día", () => {
    const r = calcularOcupadoMin({
      mantenimientos: [{ technician_user_id: "A", scheduled_at: "2027-03-03T08:00:00Z" }],
      claveDia,
      jornadaDe,
      eventos: [ev({ ends_at: "2027-03-03T09:30:00Z" }), ev({ subject_type: "maintenance", ends_at: "2027-03-03T13:00:00Z" })],
      instalaciones: [inst("i1", "A", "2027-03-03T15:00:00Z"), inst("i3", "B", "2027-03-04T09:00:00Z")],
    });
    // 60 (mant.) + 30 (cita) + 120 (instalación); la cita de mantenimiento no cuenta.
    expect(r).toEqual({ "A|2027-03-03": 210, "B|2027-03-04": 120 });
  });

  it("y el planificador mete menos visitas ese día (dos instalaciones sin cita = 240 min)", () => {
    const ocupadoMin = calcularOcupadoMin({
      ...base,
      eventos: [],
      instalaciones: [inst("i1", "A", "2027-03-03T09:00:00Z"), inst("i2", "A", "2027-03-03T12:00:00Z")],
    });
    const paradas = Array.from({ length: 12 }, (_, i) => parada(`p${String(i).padStart(2, "0")}`, MIERCOLES));
    const r = planificarRutas(entrada(paradas, [tecnico("A")], { ocupadoMin }));
    // Igual que «lo que el técnico ya tiene ese día resta jornada» con 240 min.
    expect(porDia(r)["A|2027-03-03"]).toBe(6);
  });
});
