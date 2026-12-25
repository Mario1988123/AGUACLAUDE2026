import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyItem, cuotaRentingParaDuracion } from "@/modules/proposals/linea-por-defecto";
import { proposalCreateSchema } from "@/modules/proposals/schemas";
import {
  MODALIDADES,
  anadirModelo,
  cambiarDuracion,
  cambiarUnidades,
  claveTarifas,
  duracionAlElegir,
  duracionesRenting,
  entradaPropuesta,
  estadoDesdePropuesta,
  importeTotal,
  lineasDesdeItems,
  modalidadDePlan,
  modelosDeTipo,
  motivoSoloLectura,
  planDeModalidad,
  queFaltaPaso2,
  quitarLinea,
  tiposDeEquipo,
  unidadesDe,
  validarTarifas,
  validezPorDefecto,
  type EstadoTarifas,
  type ProductoTarifa,
} from "./paso-tarifas";

type Plan = ProductoTarifa["plans"][number];

function plan(p: Partial<Plan> & Pick<Plan, "plan_type">): Plan {
  return {
    duration_months: null,
    permanence_months: null,
    monthly_price_cents: null,
    total_price_cents: 0,
    monthly_price_individual_cents: null,
    total_price_individual_cents: null,
    monthly_price_business_cents: null,
    total_price_business_cents: null,
    min_authorized_cents: null,
    absolute_min_cents: null,
    ...p,
  };
}

function producto(
  id: string,
  nombre: string,
  cat: { id: string | null; nombre?: string; orden?: number },
  plans: Plan[],
  foto: string | null = null,
): ProductoTarifa {
  return {
    id,
    name: nombre,
    main_image_url: foto,
    plans,
    complemento: null,
    category_id: cat.id,
    category_name: cat.nombre ?? null,
    category_orden: cat.orden ?? 0,
  };
}

const OSMOSIS = { id: "c-osm", nombre: "Ósmosis", orden: 2 };
const FUENTES = { id: "c-fue", nombre: "Fuentes", orden: 1 };

const P1 = producto(
  "p1",
  "Ósmosis Basic",
  OSMOSIS,
  [
    plan({ plan_type: "cash", total_price_cents: 120000, total_price_individual_cents: 120000, total_price_business_cents: 99174 }),
    plan({ plan_type: "rental", total_price_cents: 0, monthly_price_individual_cents: 2990, monthly_price_cents: 2990 }),
    plan({ plan_type: "renting", duration_months: 48, total_price_cents: 0, monthly_price_business_cents: 2500 }),
    plan({ plan_type: "renting", duration_months: 36, total_price_cents: 0, monthly_price_business_cents: 3100 }),
  ],
  "https://x/osm.jpg",
);
const P2 = producto("p2", "Fuente Pie", FUENTES, [plan({ plan_type: "cash", total_price_cents: 50000 })]);
const P3 = producto("p3", "Accesorio suelto", { id: null }, [plan({ plan_type: "cash", total_price_cents: 1500 })], "https://x/a.jpg");
const PRODUCTOS = [P1, P2, P3];

const PARTICULAR = { party_kind: "individual" as const, is_autonomo: false };
const EMPRESA = { party_kind: "company" as const, is_autonomo: false };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("modalidades", () => {
  it("financiada no tiene plan: el esquema de la propuesta no admite financing", () => {
    expect(planDeModalidad("financiada")).toBeNull();
    expect(MODALIDADES.find((m) => m.modalidad === "financiada")?.plan).toBeNull();
    const r = proposalCreateSchema.safeParse({
      customer_id: "00000000-0000-4000-8000-000000000001",
      chosen_plan_type: "financing",
      items: [{ product_id: "00000000-0000-4000-8000-000000000002", unit_price_cents: 100 }],
    });
    // Si algún día el esquema admite financing, esta prueba avisa de que
    // la modalidad financiada ya se puede habilitar.
    expect(r.success).toBe(false);
  });

  it("ida y vuelta plan ↔ modalidad", () => {
    for (const m of ["contado", "alquiler", "renting"] as const) {
      expect(modalidadDePlan(planDeModalidad(m))).toBe(m);
    }
    expect(modalidadDePlan("financing")).toBe("financiada");
    expect(modalidadDePlan(null)).toBeNull();
  });

  it("duración al elegir: contado sin, alquiler 48, renting la que exista", () => {
    const r = duracionesRenting(PRODUCTOS);
    expect(r).toEqual([36, 48]);
    expect(duracionAlElegir("cash", 48, r)).toBeNull();
    expect(duracionAlElegir("rental", null, r)).toBe(48);
    expect(duracionAlElegir("rental", 24, r)).toBe(24);
    expect(duracionAlElegir("renting", 36, r)).toBe(36);
    expect(duracionAlElegir("renting", 12, r)).toBe(48);
    expect(duracionAlElegir("renting", 12, [24, 60])).toBe(24);
    expect(duracionAlElegir("renting", null, [])).toBeNull();
  });
});

describe("tipos de equipo y modelos", () => {
  it("agrupa por categoría, ordena por sort_order y deja «Sin categoría» al final", () => {
    const t = tiposDeEquipo(PRODUCTOS, "cash", null);
    expect(t.map((x) => x.nombre)).toEqual(["Fuentes", "Ósmosis", "Sin categoría"]);
    expect(t[1]).toMatchObject({ clave: "c-osm", foto: "https://x/osm.jpg", modelos: 1 });
    expect(t[0]!.foto).toBeNull();
  });

  it("solo tipos con modelos que tengan plan de la modalidad (y la duración en renting)", () => {
    expect(tiposDeEquipo(PRODUCTOS, "rental", 48).map((x) => x.clave)).toEqual(["c-osm"]);
    expect(tiposDeEquipo(PRODUCTOS, "renting", 24)).toEqual([]);
  });

  it("el precio del modelo es el de emptyItem (mismo que la propuesta clásica)", () => {
    for (const [pl, dur, dest] of [
      ["cash", null, PARTICULAR],
      ["cash", null, EMPRESA],
      ["rental", 48, PARTICULAR],
      ["renting", 36, EMPRESA],
    ] as const) {
      const [m] = modelosDeTipo(PRODUCTOS, "c-osm", pl, dur, dest);
      expect(m!.importe_cents).toBe(emptyItem("p1", pl, P1.plans, dur, dest).unit_price_cents);
    }
    expect(modelosDeTipo(PRODUCTOS, "c-osm", "cash", null, EMPRESA)[0]!.importe_cents).toBe(99174);
    expect(modelosDeTipo(PRODUCTOS, "c-osm", "cash", null, EMPRESA)[0]!.precio.label).toBe("Base imponible");
    expect(modelosDeTipo(PRODUCTOS, "c-osm", "renting", 36, EMPRESA)[0]!.importe_cents).toBe(3100);
  });
});

describe("líneas", () => {
  it("añadir crea la línea de emptyItem con el nombre; repetir suma una unidad", () => {
    let l = anadirModelo([], P1, "rental", 48, PARTICULAR);
    const { nombre, ...resto } = l[0]!;
    expect(nombre).toBe("Ósmosis Basic");
    expect(resto).toEqual(emptyItem("p1", "rental", P1.plans, 48, PARTICULAR));
    expect(resto.maintenance_included).toBe(true);
    expect(resto.maintenance_until_date).toBe("2030-12-01");
    // En alquiler sale ya «indefinido» (Mario, 2026-12-25); en contado y renting, no.
    expect(resto.maintenance_indefinido).toBe(true);
    expect(emptyItem("p1", "renting", P1.plans, 36, PARTICULAR).maintenance_indefinido).toBe(false);
    expect(emptyItem("p1", "cash", P1.plans, null, PARTICULAR).maintenance_indefinido).toBe(false);
    l = anadirModelo(l, P1, "rental", 48, PARTICULAR);
    expect(l).toHaveLength(1);
    expect(l[0]!.quantity).toBe(2);
    expect(unidadesDe(l, "p1")).toBe(2);
  });

  it("no suma unidades a una línea de pack: añade otra suelta", () => {
    const pack = [
      { ...anadirModelo([], P2, "cash", null, PARTICULAR)[0]! },
      { ...anadirModelo([], P1, "cash", null, PARTICULAR)[0]!, parent_index: 0, pack_role: "extra" as const },
    ];
    const l = anadirModelo(pack, P1, "cash", null, PARTICULAR);
    expect(l).toHaveLength(3);
    expect(l[2]!.parent_index).toBeUndefined();
  });

  it("unidades entre 1 y 99; quitar elimina la línea; total = cuota × unidades", () => {
    let l = anadirModelo([], P2, "cash", null, PARTICULAR);
    l = anadirModelo(l, P3, "cash", null, PARTICULAR);
    expect(cambiarUnidades(l, 0, 0)[0]!.quantity).toBe(1);
    expect(cambiarUnidades(l, 0, 500)[0]!.quantity).toBe(99);
    l = cambiarUnidades(l, 1, 3);
    expect(importeTotal(l)).toBe(50000 + 3 * 1500);
    expect(quitarLinea(l, 0).map((x) => x.product_id)).toEqual(["p3"]);
  });

  it("cambiar la duración del renting recalcula la cuota como el clásico", () => {
    const l = anadirModelo([], P1, "renting", 48, EMPRESA);
    const c = cambiarDuracion(l, PRODUCTOS, "renting", 36, EMPRESA);
    expect(c[0]!.unit_price_cents).toBe(3100);
    expect(c[0]!.unit_price_cents).toBe(cuotaRentingParaDuracion(P1.plans, 36, EMPRESA, 2500));
    // Sin plan para esa duración se mantiene; en alquiler no cambia nada.
    expect(cambiarDuracion(l, PRODUCTOS, "renting", 12, EMPRESA)[0]!.unit_price_cents).toBe(2500);
    expect(cambiarDuracion(l, PRODUCTOS, "rental", 36, EMPRESA)).toBe(l);
  });
});

describe("validación y «Qué falta»", () => {
  it("sin modalidad solo pide la modalidad", () => {
    const e: EstadoTarifas = { modalidad: null, duracion: null, lineas: [] };
    expect(validarTarifas(e).map((x) => x.campo)).toEqual(["modalidad"]);
    expect(queFaltaPaso2(e).filter((x) => !x.hecho).map((x) => x.clave)).toEqual(["modalidad", "equipos"]);
  });

  it("financiada no vale aunque esté marcada", () => {
    expect(validarTarifas({ modalidad: "financiada", duracion: 24, lineas: [] })[0]!.campo).toBe("modalidad");
  });

  it("alquiler sin meses y sin equipos", () => {
    const e: EstadoTarifas = { modalidad: "alquiler", duracion: null, lineas: [] };
    expect(validarTarifas(e).map((x) => x.texto)).toEqual(["permanencia en meses", "al menos un equipo"]);
    expect(queFaltaPaso2(e).map((x) => x.clave)).toEqual(["modalidad", "duracion", "equipos"]);
  });

  it("contado con un equipo está completo", () => {
    const e: EstadoTarifas = { modalidad: "contado", duracion: null, lineas: anadirModelo([], P2, "cash", null, PARTICULAR) };
    expect(validarTarifas(e)).toEqual([]);
    expect(queFaltaPaso2(e).every((x) => x.hecho)).toBe(true);
  });
});

describe("entrada de la propuesta", () => {
  it("pasa el esquema clásico y lleva lo mismo que el formulario (sin financiera, sin auto_accept)", () => {
    const e: EstadoTarifas = {
      modalidad: "alquiler",
      duracion: 48,
      lineas: anadirModelo([], P1, "rental", 48, PARTICULAR),
    };
    const entrada = entradaPropuesta(e, {
      customerId: "00000000-0000-4000-8000-000000000001",
      validityUntil: "2026-12-16",
      notes: null,
    });
    expect(entrada).toMatchObject({
      chosen_plan_type: "rental",
      chosen_duration_months: 48,
      validity_until: "2026-12-16",
      notes: "",
      auto_accept: false,
      financier_id: null,
    });
    expect(entrada.items[0]).not.toHaveProperty("nombre");
    const conUuid = { ...entrada, items: entrada.items.map((i) => ({ ...i, product_id: "00000000-0000-4000-8000-000000000002" })) };
    const r = proposalCreateSchema.safeParse(conUuid);
    expect(r.success).toBe(true);
  });

  it("contado manda duración null", () => {
    const e: EstadoTarifas = { modalidad: "contado", duracion: 48, lineas: anadirModelo([], P2, "cash", null, null) };
    expect(entradaPropuesta(e, { customerId: "c", validityUntil: null, notes: "x" }).chosen_duration_months).toBeNull();
  });

  it("la huella no cambia si nada cambia y sí al tocar unidades o modalidad", () => {
    const e: EstadoTarifas = { modalidad: "contado", duracion: null, lineas: anadirModelo([], P2, "cash", null, null) };
    expect(claveTarifas({ ...e })).toBe(claveTarifas(e));
    expect(claveTarifas({ ...e, lineas: cambiarUnidades(e.lineas, 0, 2) })).not.toBe(claveTarifas(e));
    expect(claveTarifas({ ...e, duracion: 12 })).toBe(claveTarifas(e)); // en contado la duración no cuenta
  });

  it("validez por defecto: hoy + N días", () => {
    expect(validezPorDefecto(15, new Date("2026-12-01T10:00:00Z"))).toBe("2026-12-16");
  });
});

describe("propuesta guardada", () => {
  const item = (o: Partial<Parameters<typeof lineasDesdeItems>[0][number]>) => ({
    id: "i1",
    product_id: "p1",
    product_name_snapshot: "Ósmosis Basic",
    quantity: 2,
    unit_price_cash_cents: 2990,
    installation_included: null,
    installation_price_cents: null,
    maintenance_included: null,
    maintenance_until_date: null,
    maintenance_price_cents: null,
    maintenance_periodicity_months: null,
    deposit_cents: null,
    charge_first_payment_now: null,
    parent_item_id: null,
    pack_role: null,
    ...o,
  });

  it("traduce las líneas como la página clásica de editar (pack por índice, valores por defecto)", () => {
    const l = lineasDesdeItems([item({}), item({ id: "i2", product_id: "p3", parent_item_id: "i1", pack_role: "extra" })]);
    expect(l[0]).toMatchObject({
      parent_index: null,
      pack_role: null,
      installation_included: true,
      maintenance_included: false,
      maintenance_periodicity_months: 12,
      charge_first_payment_now: false,
      nombre: "Ósmosis Basic",
    });
    expect(l[1]).toMatchObject({ parent_index: 0, pack_role: "extra" });
    // Reabrir la propuesta no pierde el «indefinido».
    expect(l[0]!.maintenance_indefinido).toBe(false);
    expect(lineasDesdeItems([item({ maintenance_indefinido: true })])[0]!.maintenance_indefinido).toBe(true);
  });

  it("estado desde la propuesta y motivos de solo lectura", () => {
    const lineas = lineasDesdeItems([item({})]);
    expect(estadoDesdePropuesta({ chosen_plan_type: "rental", chosen_duration_months: 48, lineas })).toEqual({
      modalidad: "alquiler",
      duracion: 48,
      lineas,
    });
    expect(estadoDesdePropuesta(null)).toEqual({ modalidad: null, duracion: null, lineas: [] });
    const p = { chosen_plan_type: "rental", lineas };
    expect(motivoSoloLectura({ ...p, status: "draft" })).toBeNull();
    expect(motivoSoloLectura({ ...p, status: "sent" })).toBeNull();
    expect(motivoSoloLectura({ ...p, status: "accepted" })).toBe("aceptada");
    expect(motivoSoloLectura({ ...p, status: "pending_approval" })).toBe("esperando_aprobacion");
    expect(motivoSoloLectura({ ...p, status: "rejected" })).toBe("cerrada");
    expect(motivoSoloLectura({ ...p, status: "draft", chosen_plan_type: "financing" })).toBe("financiada");
    const conPack = lineasDesdeItems([item({}), item({ id: "i2", parent_item_id: "i1", pack_role: "complemento" })]);
    expect(motivoSoloLectura({ ...p, status: "draft", lineas: conPack })).toBe("packs");
  });
});

describe("fase 14: dirección por línea (lo clásico no cambia)", () => {
  const DIR_B = "00000000-0000-4000-8000-0000000000bb";
  const base = (): EstadoTarifas => ({ modalidad: "contado", duracion: null, lineas: anadirModelo([], P2, "cash", null, null) });

  it("sin dirección: la línea no lleva la clave y la huella es la de siempre", () => {
    const e = base();
    expect(e.lineas[0]).not.toHaveProperty("installation_address_id");
    const entrada = entradaPropuesta(e, { customerId: "c", validityUntil: null, notes: null, multiDireccion: true });
    expect(entrada.items[0]).not.toHaveProperty("installation_address_id");
    expect(claveTarifas(e)).toBe(JSON.stringify(["cash", null, [["p2", 1, 50000, null, null]]]));
  });

  it("con dirección e interruptor encendido la manda; apagado, nunca", () => {
    const e = base();
    e.lineas = [{ ...e.lineas[0]!, installation_address_id: DIR_B }];
    const on = entradaPropuesta(e, { customerId: "c", validityUntil: null, notes: null, multiDireccion: true });
    expect(on.items[0]).toMatchObject({ installation_address_id: DIR_B });
    const off = entradaPropuesta(e, { customerId: "c", validityUntil: null, notes: null });
    expect(off.items[0]).not.toHaveProperty("installation_address_id");
    // la línea a la principal (null) tampoco lleva la clave
    const nula = { ...e, lineas: [{ ...e.lineas[0]!, installation_address_id: null }] };
    expect(
      entradaPropuesta(nula, { customerId: "c", validityUntil: null, notes: null, multiDireccion: true }).items[0],
    ).not.toHaveProperty("installation_address_id");
    // y pasa el esquema
    const conUuid = { ...on, customer_id: "00000000-0000-4000-8000-000000000001", items: on.items.map((i) => ({ ...i, product_id: "00000000-0000-4000-8000-000000000002" })) };
    const r = proposalCreateSchema.safeParse(conUuid);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.items[0]!.installation_address_id).toBe(DIR_B);
  });

  it("la dirección cambia la huella", () => {
    const e = base();
    const conDir = { ...e, lineas: [{ ...e.lineas[0]!, installation_address_id: DIR_B }] };
    expect(claveTarifas(conDir)).not.toBe(claveTarifas(e));
  });

  it("añadir el mismo modelo con la línea en otra dirección abre línea nueva", () => {
    const e = base();
    const enB = [{ ...e.lineas[0]!, installation_address_id: DIR_B }];
    const dos = anadirModelo(enB, P2, "cash", null, null);
    expect(dos).toHaveLength(2);
    expect(dos[1]).not.toHaveProperty("installation_address_id");
    // y en la principal suma unidades, como siempre
    expect(anadirModelo(e.lineas, P2, "cash", null, null)).toHaveLength(1);
  });

  it("lineasDesdeItems solo pone la clave si se leyó", () => {
    const fila = {
      id: "i1",
      product_id: "p1",
      product_name_snapshot: "X",
      quantity: 1,
      unit_price_cash_cents: 100,
      installation_included: null,
      installation_price_cents: null,
      maintenance_included: null,
      maintenance_until_date: null,
      maintenance_price_cents: null,
      maintenance_periodicity_months: null,
      deposit_cents: null,
      charge_first_payment_now: null,
      parent_item_id: null,
      pack_role: null,
    };
    expect(lineasDesdeItems([fila])[0]).not.toHaveProperty("installation_address_id");
    expect(lineasDesdeItems([{ ...fila, installation_address_id: DIR_B }])[0]!.installation_address_id).toBe(DIR_B);
    expect(lineasDesdeItems([{ ...fila, installation_address_id: null }])[0]!.installation_address_id).toBeNull();
  });
});

describe("precio cambiado a mano", () => {
  it("lee importes en formato español", async () => {
    const { centimosDesdeTexto } = await import("./paso-tarifas");
    expect(centimosDesdeTexto("49,90")).toBe(4990);
    expect(centimosDesdeTexto("49.90")).toBe(4990);
    expect(centimosDesdeTexto("1.234,5")).toBe(123450);
    expect(centimosDesdeTexto("49 €")).toBe(4900);
    expect(centimosDesdeTexto("")).toBeNull();
    expect(centimosDesdeTexto("abc")).toBeNull();
    expect(centimosDesdeTexto("4,999")).toBeNull();
  });

  it("cambia solo la línea indicada", async () => {
    const { cambiarPrecio } = await import("./paso-tarifas");
    const ls = [
      { product_id: "a", quantity: 1, unit_price_cents: 100 },
      { product_id: "b", quantity: 2, unit_price_cents: 200 },
    ] as never[];
    const r = cambiarPrecio(ls, 1, 1550) as Array<{ unit_price_cents: number }>;
    expect(r[0]!.unit_price_cents).toBe(100);
    expect(r[1]!.unit_price_cents).toBe(1550);
  });
});
