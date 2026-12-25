/**
 * Paso 2 «Tarifas» del asistente AS (fase 6): modalidad → tipo de equipo con
 * foto → modelo con precio → unidades. Lógica pura (sin BD) para probarla.
 *
 * Ni un importe sale de aquí: el precio de cada modelo lo dan `pickPrice` y
 * `emptyItem`, las mismas funciones que la propuesta clásica, con los planes
 * de precio del CRM (`listProductsForProposal`).
 */

import type { ProductForProposal } from "@/modules/products/actions";
import { pickPrice, type PickedPrice } from "@/modules/proposals/pick-price";
import {
  cuotaRentingParaDuracion,
  duracionAlquilerAlPrimerEquipo,
  emptyItem,
  PERMANENCIA_ALQUILER_DEFECTO,
  planCoincide,
  type DestinatarioPrecio,
  type LineaPorDefecto,
  type PlanPropuesta,
} from "@/modules/proposals/linea-por-defecto";
import type { FaltaItem } from "./tipos";
import { lineasParaGuardar } from "./direcciones-entrega";

export type Modalidad = "contado" | "alquiler" | "renting" | "financiada";

export type OpcionModalidad = {
  modalidad: Modalidad;
  /** Plan de la propuesta; null = la propuesta del CRM aún no lo admite. */
  plan: PlanPropuesta | null;
  texto: string;
  detalle: string;
};

/**
 * Financiada (con financiera, para particular; respuesta 2 de la sección 18):
 * `proposals.chosen_plan_type` admite `financing`, pero `proposalCreateSchema`
 * solo acepta `cash | rental | renting`. Sin tocar el esquema, va deshabilitada.
 */
export const MODALIDADES: OpcionModalidad[] = [
  { modalidad: "contado", plan: "cash", texto: "Contado", detalle: "Pago único" },
  { modalidad: "alquiler", plan: "rental", texto: "Alquiler", detalle: "Cuota mensual" },
  { modalidad: "renting", plan: "renting", texto: "Renting", detalle: "Empresa" },
  { modalidad: "financiada", plan: null, texto: "Financiada", detalle: "Particular, con financiera" },
];

export const NOTA_FINANCIADA =
  "La financiada todavía no se puede elegir: la propuesta del CRM solo admite contado, alquiler o renting.";

/** Duración por defecto del alquiler si la tarifa no trae permanencia (formulario clásico igual). */
export const DURACION_ALQUILER_DEFECTO = PERMANENCIA_ALQUILER_DEFECTO;
export const MAX_UNIDADES = 99;

export function planDeModalidad(m: Modalidad | null): PlanPropuesta | null {
  return MODALIDADES.find((o) => o.modalidad === m)?.plan ?? null;
}

export function modalidadDePlan(plan: string | null | undefined): Modalidad | null {
  if (plan === "cash") return "contado";
  if (plan === "rental") return "alquiler";
  if (plan === "renting") return "renting";
  if (plan === "financing") return "financiada";
  return null;
}

/** Producto del catálogo con su categoría (el «tipo de equipo» del prototipo). */
export type ProductoTarifa = ProductForProposal & {
  category_id: string | null;
  category_name: string | null;
  /** sort_order de la categoría (las sin categoría van al final). */
  category_orden: number;
};

/** Línea del paso: la del formulario clásico + el nombre para enseñarla. */
export type LineaTarifa = LineaPorDefecto & {
  parent_index?: number | null;
  pack_role?: "extra" | "complemento" | null;
  nombre: string;
  /**
   * Fase 14 «Varias direcciones»: dónde se instala (null = la principal).
   * Solo existe con el interruptor `multi_direccion` encendido; si no, la
   * línea no lleva la clave y la propuesta se guarda como siempre.
   */
  installation_address_id?: string | null;
};

export type EstadoTarifas = {
  modalidad: Modalidad | null;
  /** Meses: permanencia (alquiler) o duración (renting). null en contado. */
  duracion: number | null;
  lineas: LineaTarifa[];
};

export const SIN_CATEGORIA = "sin-categoria";

/** Duraciones de renting que tiene algún producto (como el formulario clásico). */
export function duracionesRenting(productos: ProductForProposal[]): number[] {
  const todas = new Set<number>();
  for (const p of productos) {
    for (const pl of p.plans) {
      if (pl.plan_type === "renting" && pl.duration_months) todas.add(pl.duration_months);
    }
  }
  return Array.from(todas).sort((a, b) => a - b);
}

/** Duración al elegir modalidad: contado sin duración; alquiler 48; renting la que exista. */
export function duracionAlElegir(
  plan: PlanPropuesta | null,
  actual: number | null,
  rentings: number[],
): number | null {
  if (plan === "cash" || plan === null) return null;
  if (plan === "rental") return actual && actual > 0 ? actual : DURACION_ALQUILER_DEFECTO;
  if (actual && rentings.includes(actual)) return actual;
  if (rentings.includes(DURACION_ALQUILER_DEFECTO)) return DURACION_ALQUILER_DEFECTO;
  return rentings[0] ?? null;
}

/** Productos que tienen plan para la modalidad (y duración de renting) elegida. */
export function productosConPlan<T extends ProductForProposal>(
  productos: T[],
  plan: PlanPropuesta,
  duracion: number | null,
): T[] {
  return productos.filter((p) => p.plans.some((pl) => planCoincide(pl, plan, duracion)));
}

export type TipoEquipo = {
  clave: string;
  nombre: string;
  /** Foto del primer modelo de la categoría que tenga foto. */
  foto: string | null;
  modelos: number;
};

/** Tipos de equipo (categorías) con algún modelo vendible en la modalidad. */
export function tiposDeEquipo(
  productos: ProductoTarifa[],
  plan: PlanPropuesta,
  duracion: number | null,
): TipoEquipo[] {
  const grupos = new Map<string, TipoEquipo & { orden: number }>();
  for (const p of productosConPlan(productos, plan, duracion)) {
    const clave = p.category_id ?? SIN_CATEGORIA;
    const g = grupos.get(clave) ?? {
      clave,
      nombre: p.category_id ? (p.category_name ?? "Sin nombre") : "Sin categoría",
      foto: null,
      modelos: 0,
      orden: p.category_id ? p.category_orden : Number.MAX_SAFE_INTEGER,
    };
    g.modelos += 1;
    if (!g.foto && p.main_image_url) g.foto = p.main_image_url;
    grupos.set(clave, g);
  }
  return Array.from(grupos.values())
    .sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, "es"))
    .map(({ orden: _orden, ...t }) => t);
}

export type ModeloTarifa = {
  producto: ProductoTarifa;
  precio: PickedPrice;
  /** Lo que va en la línea: total (contado) o cuota mensual. */
  importe_cents: number;
};

/** Precio que llevaría la línea, el mismo que pone `emptyItem`. */
export function importeDeModelo(
  producto: ProductForProposal,
  plan: PlanPropuesta,
  duracion: number | null,
  destinatario: DestinatarioPrecio,
): number {
  return emptyItem(producto.id, plan, producto.plans, duracion, destinatario).unit_price_cents;
}

/** Modelos de un tipo, con su precio del CRM según el destinatario. */
export function modelosDeTipo(
  productos: ProductoTarifa[],
  clave: string,
  plan: PlanPropuesta,
  duracion: number | null,
  destinatario: DestinatarioPrecio,
): ModeloTarifa[] {
  return productosConPlan(productos, plan, duracion)
    .filter((p) => (p.category_id ?? SIN_CATEGORIA) === clave)
    .map((p) => {
      const planMatch = p.plans.find((pl) => planCoincide(pl, plan, duracion))!;
      return {
        producto: p,
        precio: pickPrice(planMatch, destinatario),
        importe_cents: importeDeModelo(p, plan, duracion, destinatario),
      };
    })
    .sort((a, b) => a.producto.name.localeCompare(b.producto.name, "es"));
}

/** Línea suelta (ni principal ni extra de un pack). */
function esSuelta(lineas: LineaTarifa[], i: number): boolean {
  const l = lineas[i]!;
  if (l.parent_index != null || l.pack_role) return false;
  return !lineas.some((o) => o.parent_index === i);
}

/** La propuesta tiene packs (se crearon en el formulario clásico). */
export function tienePacks(lineas: LineaTarifa[]): boolean {
  return lineas.some((l) => l.parent_index != null || Boolean(l.pack_role));
}

/** Añade un modelo: si ya está como línea suelta, suma una unidad. */
export function anadirModelo(
  lineas: LineaTarifa[],
  producto: ProductForProposal,
  plan: PlanPropuesta,
  duracion: number | null,
  destinatario: DestinatarioPrecio,
): LineaTarifa[] {
  // Fase 14: solo suma a la línea que va a la principal; si la que hay ya va a
  // otra dirección, se abre otra línea (así se reparten unidades entre direcciones).
  const i = lineas.findIndex(
    (l, idx) => l.product_id === producto.id && esSuelta(lineas, idx) && !l.installation_address_id,
  );
  if (i >= 0) return cambiarUnidades(lineas, i, lineas[i]!.quantity + 1);
  return [...lineas, { ...emptyItem(producto.id, plan, producto.plans, duracion, destinatario), nombre: producto.name }];
}

/**
 * Añade un modelo al estado del paso. En alquiler, con el PRIMER equipo la
 * duración pasa a la permanencia de su tarifa si seguía en la de por defecto
 * (I5: la tarifa dice 12 y salía 48). La línea se calcula ya con esa duración
 * (el mantenimiento incluido es indefinido: dura lo que dure el alquiler).
 */
export function anadirModeloAlEstado(
  e: EstadoTarifas,
  producto: ProductForProposal,
  plan: PlanPropuesta,
  destinatario: DestinatarioPrecio,
): EstadoTarifas {
  const duracion =
    plan === "rental" && e.lineas.length === 0 ? duracionAlquilerAlPrimerEquipo(e.duracion, producto.plans) : e.duracion;
  return { ...e, duracion, lineas: anadirModelo(e.lineas, producto, plan, duracion, destinatario) };
}

export function cambiarUnidades(lineas: LineaTarifa[], i: number, n: number): LineaTarifa[] {
  const q = Math.min(MAX_UNIDADES, Math.max(1, Math.trunc(n) || 1));
  return lineas.map((l, idx) => (idx === i ? { ...l, quantity: q } : l));
}

/**
 * Precio por unidad cambiado a mano (2026-12-04). Si cae bajo el mínimo
 * autorizado, el servidor deja la propuesta esperando aprobación.
 */
export function cambiarPrecio(lineas: LineaTarifa[], i: number, cents: number): LineaTarifa[] {
  const c = Math.max(0, Math.round(cents));
  return lineas.map((l, idx) => (idx === i ? { ...l, unit_price_cents: c } : l));
}

/** «49,90», «49.90», «1.234,5» o «49 €» → céntimos; null si no es un importe válido. */
export function centimosDesdeTexto(texto: string): number | null {
  let t = texto.replace(/[€\s]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function quitarLinea(lineas: LineaTarifa[], i: number): LineaTarifa[] {
  return lineas.filter((_, idx) => idx !== i);
}

/** Unidades de un producto en líneas sueltas (para el contador del modelo). */
export function unidadesDe(lineas: LineaTarifa[], productId: string): number {
  return lineas.reduce((s, l) => s + (l.product_id === productId ? l.quantity : 0), 0);
}

/** Total de la propuesta: el mismo cálculo que el servidor (cuota × unidades). */
export function importeTotal(lineas: Array<{ unit_price_cents: number; quantity: number }>): number {
  return lineas.reduce((s, l) => s + l.unit_price_cents * l.quantity, 0);
}

export type CampoTarifas = "modalidad" | "duracion" | "equipos";

export function validarTarifas(e: EstadoTarifas): Array<{ campo: CampoTarifas; texto: string }> {
  const errores: Array<{ campo: CampoTarifas; texto: string }> = [];
  const plan = planDeModalidad(e.modalidad);
  if (!plan) {
    errores.push({ campo: "modalidad", texto: "modalidad de pago" });
    return errores;
  }
  if (plan !== "cash" && !(e.duracion && e.duracion >= 1)) {
    errores.push({ campo: "duracion", texto: plan === "rental" ? "permanencia en meses" : "duración del renting" });
  }
  if (e.lineas.length === 0) errores.push({ campo: "equipos", texto: "al menos un equipo" });
  return errores;
}

/** «Qué falta» del paso 2, con las mismas palabras que bloquean el guardado. */
export function queFaltaPaso2(e: EstadoTarifas): FaltaItem[] {
  const errores = validarTarifas(e);
  const falta = (c: CampoTarifas) => errores.some((x) => x.campo === c);
  const plan = planDeModalidad(e.modalidad);
  const items: FaltaItem[] = [{ clave: "modalidad", texto: "Modalidad de pago", hecho: !falta("modalidad") }];
  if (plan && plan !== "cash") {
    items.push({
      clave: "duracion",
      texto: plan === "rental" ? "Permanencia en meses" : "Duración del renting",
      hecho: !falta("duracion"),
    });
  }
  items.push({ clave: "equipos", texto: "Al menos un equipo", hecho: plan ? !falta("equipos") : false });
  return items;
}

/**
 * Lo que se manda a `createProposalReturningIdAction` /
 * `updateProposalSinRedirigirSafeAction`: el mismo objeto que monta el
 * formulario clásico al guardar (sin financiera: la asigna el admin en el
 * contrato).
 */
export function entradaPropuesta(
  e: EstadoTarifas,
  extra: {
    customerId: string;
    validityUntil: string | null;
    notes: string | null;
    /** Fase 14: sin el interruptor, las líneas nunca llevan dirección. */
    multiDireccion?: boolean;
  },
) {
  const plan = planDeModalidad(e.modalidad);
  if (!plan) throw new Error("Modalidad sin plan de propuesta");
  return {
    customer_id: extra.customerId,
    chosen_plan_type: plan,
    chosen_duration_months: plan === "cash" ? null : e.duracion,
    validity_until: extra.validityUntil || undefined,
    notes: extra.notes ?? "",
    items: lineasParaGuardar(e.lineas, extra.multiDireccion ?? false).map(({ nombre: _nombre, ...l }) => l),
    auto_accept: false,
    financier_id: null,
    financier_payment_cents: null,
    financier_term_months: null,
    financier_coefficient: null,
    financier_residual_cents: null,
    financier_reserve_cents: null,
  };
}

/** Huella de lo elegido, para no volver a guardar si nada cambió. */
export function claveTarifas(e: EstadoTarifas): string {
  const plan = planDeModalidad(e.modalidad);
  return JSON.stringify([
    plan,
    plan === "cash" ? null : e.duracion,
    e.lineas.map((l) => {
      const t: Array<string | number | null> = [l.product_id, l.quantity, l.unit_price_cents, l.parent_index ?? null, l.pack_role ?? null];
      // Fase 14: la dirección solo entra en la huella si la hay (sin ella, la de siempre).
      if (l.installation_address_id) t.push(l.installation_address_id);
      return t;
    }),
  ]);
}

/** Estados en los que el asistente edita la propuesta (los mismos que acepta `updateProposalAction`, sin la aprobación). */
const EDITABLES = new Set(["draft", "active", "sent"]);

export type MotivoLectura = "aceptada" | "esperando_aprobacion" | "cerrada" | "financiada" | "packs";

/** Por qué el paso va en solo lectura, o null si se puede editar. */
export function motivoSoloLectura(p: {
  status: string;
  chosen_plan_type: string | null;
  lineas: LineaTarifa[];
}): MotivoLectura | null {
  if (p.status === "accepted") return "aceptada";
  if (p.status === "pending_approval") return "esperando_aprobacion";
  if (!EDITABLES.has(p.status)) return "cerrada";
  if (p.chosen_plan_type === "financing") return "financiada";
  if (tienePacks(p.lineas)) return "packs";
  return null;
}

export const TEXTO_LECTURA: Record<MotivoLectura, { titulo: string; texto: string }> = {
  aceptada: {
    titulo: "Propuesta aceptada",
    texto: "Ya no se puede cambiar el equipo ni el precio desde aquí.",
  },
  esperando_aprobacion: {
    titulo: "Esperando aprobación",
    texto:
      "El precio está por debajo del mínimo autorizado. Se ha avisado a la oficina; te llegará un aviso cuando la aprueben. Puedes salir: al volver a este cliente seguirás aquí.",
  },
  cerrada: {
    titulo: "Propuesta cerrada",
    texto: "Esta propuesta ya no se puede editar.",
  },
  financiada: {
    titulo: "Propuesta financiada",
    texto: "Se creó fuera del asistente y aquí todavía no se edita la financiada.",
  },
  packs: {
    titulo: "Propuesta con packs",
    texto: "Tiene equipos en pack: cámbiala desde Propuestas para no romper el pack.",
  },
};

/**
 * Líneas guardadas → líneas del paso. Misma traducción que la página
 * clásica de editar propuesta (`/propuestas/[id]/editar`): el pack se guarda
 * por id y se trabaja por índice.
 */
export function lineasDesdeItems(
  items: Array<{
    id: string;
    product_id: string;
    product_name_snapshot: string | null;
    quantity: number;
    unit_price_cash_cents: number | null;
    installation_included: boolean | null;
    installation_price_cents: number | null;
    maintenance_included: boolean | null;
    maintenance_until_date: string | null;
    maintenance_indefinido?: boolean | null;
    maintenance_price_cents: number | null;
    maintenance_periodicity_months: number | null;
    deposit_cents: number | null;
    charge_first_payment_now: boolean | null;
    parent_item_id: string | null;
    pack_role: "extra" | "complemento" | null;
    /** Solo llega si se leyó (interruptor `multi_direccion` encendido). */
    installation_address_id?: string | null;
  }>,
): LineaTarifa[] {
  return items.map((it) => {
    const padre = it.parent_item_id != null ? items.findIndex((p) => p.id === it.parent_item_id) : -1;
    return {
      parent_index: it.parent_item_id != null ? (padre >= 0 ? padre : null) : null,
      pack_role: it.parent_item_id != null ? (it.pack_role ?? null) : null,
      product_id: it.product_id,
      nombre: it.product_name_snapshot ?? "Producto",
      quantity: it.quantity,
      unit_price_cents: it.unit_price_cash_cents ?? 0,
      installation_included: it.installation_included ?? true,
      installation_price_cents: it.installation_price_cents ?? null,
      maintenance_included: it.maintenance_included ?? false,
      maintenance_until_date: it.maintenance_until_date ?? null,
      maintenance_indefinido: it.maintenance_indefinido === true,
      maintenance_price_cents: it.maintenance_price_cents ?? null,
      maintenance_periodicity_months: it.maintenance_periodicity_months ?? 12,
      deposit_cents: it.deposit_cents ?? null,
      charge_first_payment_now: it.charge_first_payment_now ?? false,
      ...(it.installation_address_id !== undefined ? { installation_address_id: it.installation_address_id } : {}),
    };
  });
}

/** Fecha de validez por defecto: hoy + N días (/configuracion/propuestas), como el clásico. */
export function validezPorDefecto(dias: number, hoy: Date = new Date()): string {
  const d = new Date(hoy);
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Cambio de duración: en renting se recalcula la cuota de cada línea con la
 * misma función que el formulario clásico; en alquiler el precio no cambia.
 */
export function cambiarDuracion(
  lineas: LineaTarifa[],
  productos: ProductForProposal[],
  plan: PlanPropuesta,
  duracion: number,
  destinatario: DestinatarioPrecio,
): LineaTarifa[] {
  if (plan !== "renting") return lineas;
  return lineas.map((l) => {
    if (l.pack_role === "complemento") return l;
    const prod = productos.find((p) => p.id === l.product_id);
    if (!prod) return l;
    return { ...l, unit_price_cents: cuotaRentingParaDuracion(prod.plans, duracion, destinatario, l.unit_price_cents) };
  });
}

/** Estado del paso a partir de la propuesta guardada (o vacío si no hay). */
export function estadoDesdePropuesta(
  p: { chosen_plan_type: string | null; chosen_duration_months: number | null; lineas: LineaTarifa[] } | null,
): EstadoTarifas {
  if (!p) return { modalidad: null, duracion: null, lineas: [] };
  return { modalidad: modalidadDePlan(p.chosen_plan_type), duracion: p.chosen_duration_months, lineas: p.lineas };
}
