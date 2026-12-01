/**
 * Selector «Prueba» del asistente AS (fase 10): tipos y reglas puras del
 * recorrido Dónde → Equipos → Cuándo puede → Resumen, que acaba en
 * `createFreeTrialSafeAction` (la acción clásica, sin tocar).
 *
 * Las comprobaciones son las del formulario clásico
 * (`free-trials/create-form.tsx`, función `submit`) y las del servidor
 * (`createFreeTrialAction`): al menos un equipo, dirección de instalación,
 * duración en días y, para quien NO agenda (el comercial), los días en que
 * se le puede instalar. Lo que se reutiliza se importa
 * (`validarDisponibilidad`, `puedeAgendarPrueba` en la página); lo copiado
 * lleva su prueba de paridad en `paso-prueba.test.ts`. Si cambias una regla
 * allí, cámbiala aquí.
 *
 * Sin BD ni React.
 */

import { KIND_LABEL, STREET_TYPE_LABEL, type AddressKind, type StreetType } from "@/modules/addresses/schemas";
import { validarDisponibilidad, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import type { FaltaItem, PasoAsistente } from "./tipos";

/** Pasos de la prueba gratuita (sección 5.5 del diseño). */
export const PASOS_PRUEBA_RECORRIDO: PasoAsistente[] = [
  { id: 1, etiqueta: "Dónde" },
  { id: 2, etiqueta: "Equipos" },
  { id: 3, etiqueta: "Cuándo puede" },
  { id: 4, etiqueta: "Resumen" },
];

/** Tope de unidades por equipo en el selector (el clásico no pone tope). */
export const MAX_UNIDADES_PRUEBA = 20;

export type DuenoPrueba = {
  tipo: "lead" | "customer";
  id: string;
  nombre: string;
};

/** Dirección ya guardada del lead o del cliente, lista para elegir. */
export type DireccionPrueba = {
  id: string;
  titulo: string;
  linea: string;
  principal: boolean;
};

export type ProductoPrueba = {
  id: string;
  nombre: string;
  categoria: string | null;
  foto: string | null;
};

export type EquipoPrueba = { product_id: string; quantity: number };

export type EstadoPrueba = {
  /** Dirección elegida (id de una guardada) o null si se está creando una. */
  direccionId: string | null;
  /** true = se está rellenando una dirección nueva. */
  nuevaDireccion: boolean;
  equipos: EquipoPrueba[];
  disponibilidad: Disponibilidad | null;
  /** Texto del campo, para no pelear con el teclado; se valida al avanzar. */
  duracion: string;
  notas: string;
};

export function estadoInicialPrueba(direcciones: DireccionPrueba[], duracionDias: number): EstadoPrueba {
  // Como el clásico: la primera (la principal va primero). Sin ninguna, se
  // abre directamente el alta de dirección.
  const primera = direcciones[0]?.id ?? null;
  return {
    direccionId: primera,
    nuevaDireccion: !primera,
    equipos: [],
    disponibilidad: null,
    duracion: String(duracionDias),
    notas: "",
  };
}

// ── Direcciones ────────────────────────────────────────────────────────────

type FilaDireccion = {
  id: string;
  kind: AddressKind;
  label: string | null;
  is_primary: boolean;
  street_type: StreetType | null;
  street: string | null;
  street_number: string | null;
  floor: string | null;
  door: string | null;
  postal_code: string | null;
  city: string | null;
};

/** Título y línea de una dirección guardada, para la lista del paso «Dónde». */
export function direccionDePrueba(a: FilaDireccion): DireccionPrueba {
  const via = a.street_type && a.street_type !== "otra" ? STREET_TYPE_LABEL[a.street_type] : "";
  const calle = [via, a.street ?? "", a.street_number ?? ""].filter(Boolean).join(" ").trim();
  const piso = [a.floor, a.door].filter(Boolean).join(" ").trim();
  const lugar = [a.postal_code, a.city].filter(Boolean).join(" ").trim();
  const linea = [calle + (piso ? `, ${piso}` : ""), lugar].filter(Boolean).join(" · ");
  return {
    id: a.id,
    titulo: a.label?.trim() || KIND_LABEL[a.kind] || "Dirección",
    linea: linea || "Sin calle",
    principal: a.is_primary,
  };
}

// ── Equipos ────────────────────────────────────────────────────────────────

export function unidadesDeEquipo(equipos: EquipoPrueba[], productId: string): number {
  return equipos.find((e) => e.product_id === productId)?.quantity ?? 0;
}

/**
 * Pone las unidades de un equipo (0 lo quita). Un producto aparece una sola
 * vez; el orden es el de elección.
 */
export function ponerUnidades(equipos: EquipoPrueba[], productId: string, unidades: number): EquipoPrueba[] {
  const n = Math.max(0, Math.min(MAX_UNIDADES_PRUEBA, Math.floor(unidades)));
  if (n === 0) return equipos.filter((e) => e.product_id !== productId);
  if (equipos.some((e) => e.product_id === productId)) {
    return equipos.map((e) => (e.product_id === productId ? { ...e, quantity: n } : e));
  }
  return [...equipos, { product_id: productId, quantity: n }];
}

/** Productos que casan con lo buscado (nombre o categoría, sin tildes ni mayúsculas). */
export function filtrarProductos(productos: ProductoPrueba[], busqueda: string): ProductoPrueba[] {
  const q = normalizar(busqueda);
  if (!q) return productos;
  const partes = q.split(/\s+/).filter(Boolean);
  return productos.filter((p) => {
    const texto = normalizar(`${p.nombre} ${p.categoria ?? ""}`);
    return partes.every((x) => texto.includes(x));
  });
}

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

// ── Validación y «Qué falta» ───────────────────────────────────────────────

export type CampoPrueba = "direccion" | "equipos" | "disponibilidad" | "duracion";

export type ErrorPrueba = { campo: CampoPrueba; paso: number; texto: string };

/** Duración válida: entero de 1 en adelante (el servidor exige `int().positive()`). */
export function duracionValida(texto: string): number | null {
  const t = texto.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

/**
 * Lo que impide crear la prueba, en el orden del recorrido. Mismas reglas
 * que `submit` del formulario clásico y `createFreeTrialAction`:
 * - al menos un equipo con cantidad > 0;
 * - dirección de instalación (aquí, además, guardada: sin id no hay prueba);
 * - duración > 0 (entera: el servidor no acepta decimales);
 * - quien no agenda tiene que proponer días (`!puedeAgendar && !disponibilidad`);
 * - la disponibilidad, si la hay, válida (`validarDisponibilidad`).
 */
export function erroresPrueba(e: EstadoPrueba, puedeAgendar: boolean): ErrorPrueba[] {
  const r: ErrorPrueba[] = [];
  if (!e.direccionId || e.nuevaDireccion) {
    r.push({ campo: "direccion", paso: 1, texto: "Dirección de instalación" });
  }
  if (!e.equipos.some((x) => x.quantity > 0)) {
    r.push({ campo: "equipos", paso: 2, texto: "Al menos un equipo" });
  }
  if (!puedeAgendar && !e.disponibilidad) {
    r.push({ campo: "disponibilidad", paso: 3, texto: "Qué días y a qué horas se le puede instalar" });
  } else {
    const malDisp = validarDisponibilidad(e.disponibilidad);
    if (malDisp) r.push({ campo: "disponibilidad", paso: 3, texto: malDisp });
  }
  if (duracionValida(e.duracion) === null) {
    r.push({ campo: "duracion", paso: 3, texto: "Duración de la prueba en días" });
  }
  return r;
}

export function erroresDelPaso(errores: ErrorPrueba[], paso: number): ErrorPrueba[] {
  return errores.filter((x) => x.paso === paso);
}

/** «Qué falta» de la columna derecha: sale de los mismos errores que bloquean. */
export function queFaltaPrueba(e: EstadoPrueba, puedeAgendar: boolean): FaltaItem[] {
  const errores = erroresPrueba(e, puedeAgendar);
  const falla = (c: CampoPrueba) => errores.find((x) => x.campo === c);
  const item = (clave: CampoPrueba, textoOk: string): FaltaItem => {
    const err = falla(clave);
    return { clave, texto: err ? err.texto : textoOk, hecho: !err };
  };
  const unidades = e.equipos.reduce((s, x) => s + x.quantity, 0);
  return [
    item("direccion", "Dirección de instalación"),
    item("equipos", unidades === 1 ? "1 equipo" : `${unidades} equipos`),
    item(
      "disponibilidad",
      e.disponibilidad ? "Días para instalar" : "Días para instalar (opcional para quien agenda)",
    ),
    item("duracion", "Duración de la prueba"),
  ];
}

// ── Hacia createFreeTrialSafeAction ────────────────────────────────────────

export type EntradaCrearPrueba = {
  customer_id?: string;
  lead_id?: string;
  installation_address_id: string;
  duration_days: number;
  conditions_text: string;
  notes?: string;
  disponibilidad: Disponibilidad | null;
  items: Array<{ product_id: string; product_name_snapshot: string; quantity: number }>;
};

/**
 * Lo que se manda a `createFreeTrialSafeAction`, armado igual que el
 * clásico: nombre del producto como «snapshot», cantidad entera, las
 * condiciones por defecto de la empresa, notas solo si hay y sin fecha ni
 * instalador (los pone quien agenda). Devuelve null si algo no permite crear.
 */
export function entradaCrearPrueba(
  e: EstadoPrueba,
  dueno: DuenoPrueba,
  productos: ProductoPrueba[],
  condiciones: string,
  puedeAgendar: boolean,
): EntradaCrearPrueba | null {
  if (erroresPrueba(e, puedeAgendar).length > 0) return null;
  const items = e.equipos
    .filter((x) => x.quantity > 0)
    .map((x) => {
      const p = productos.find((q) => q.id === x.product_id);
      return p ? { product_id: x.product_id, product_name_snapshot: p.nombre, quantity: Math.floor(x.quantity) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  if (items.length === 0) return null;
  const notas = e.notas.trim();
  return {
    ...(dueno.tipo === "customer" ? { customer_id: dueno.id } : { lead_id: dueno.id }),
    installation_address_id: e.direccionId!,
    duration_days: duracionValida(e.duracion)!,
    conditions_text: condiciones,
    ...(notas ? { notes: notas } : {}),
    disponibilidad: e.disponibilidad,
    items,
  };
}

/** Ruta de la pantalla clásica equivalente (con el interruptor apagado). */
export function rutaClasicaPrueba(dueno: { tipo: "lead" | "customer"; id: string } | null): string {
  if (!dueno) return "/pruebas-gratuitas";
  return dueno.tipo === "customer"
    ? `/pruebas-gratuitas/nueva?customer_id=${dueno.id}`
    : `/pruebas-gratuitas/nueva?lead_id=${dueno.id}`;
}
