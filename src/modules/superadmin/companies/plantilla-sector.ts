// =============================================================================
// plantilla-sector.ts — Alta de empresa con plantilla del sector (H3, 2026-12-04)
//
// Versión contenida: al crear una empresa con la plantilla «Tratamiento de
// agua» se encienden solo los módulos recomendados (no todos) y se clonan las
// categorías de producto estándar del catálogo global. NO crea datos de
// ejemplo ni importa productos (eso sigue siendo un paso del admin, producto a
// producto, desde «Productos → Nuevo → ¿Está en el catálogo del fabricante?»).
//
// Módulo PLANO (sin "use server"): lo llama `createCompanyAction`, que ya ha
// comprobado que es superadmin. Todo lo que escribe va filtrado por la empresa
// recién creada y es idempotente (se puede repetir sin duplicar).
// =============================================================================

export type PlantillaAlta = "agua" | "blanco";

export const PLANTILLAS_ALTA: ReadonlyArray<{ valor: PlantillaAlta; etiqueta: string; detalle: string }> = [
  {
    valor: "agua",
    etiqueta: "Tratamiento de agua (recomendada)",
    detalle:
      "Premarca los módulos del día a día (leads, propuestas, contratos, pruebas, instalaciones, mantenimientos, stock y cobros) y crea las categorías de producto estándar del sector. Sin datos de ejemplo.",
  },
  {
    valor: "blanco",
    etiqueta: "En blanco",
    detalle: "Premarca los módulos por defecto del catálogo y no crea categorías.",
  },
];

/** Lee la plantilla del formulario; cualquier cosa rara cae en la recomendada. */
export function leerPlantilla(valor: unknown): PlantillaAlta {
  return valor === "blanco" ? "blanco" : "agua";
}

/**
 * Módulos que la plantilla «agua» deja encendidos (además de los `is_core`).
 * Fuera a propósito: facturas (VeriFactu en pausa, G1), RRSS, chat, gastos,
 * objetivos, puntos, fichajes, rutas, calculadora, mailing, captación, agente
 * de voz, referidos y ventas perdidas: el superadmin los enciende cuando la
 * empresa los vaya a usar (§3.7 del informe de 03-12: encendidos sin uso).
 */
export const MODULOS_PLANTILLA_AGUA: readonly string[] = [
  "dashboard",
  "agenda",
  "leads",
  "customers",
  "proposals",
  "contracts",
  "free_trials",
  "products",
  "warehouses",
  "installations",
  "maintenance",
  "incidents",
  "wallet",
  "financiers",
];

export interface ModuloCatalogo {
  key: string;
  default_active: boolean;
  is_core: boolean;
}

/** Claves de módulo a encender al crear la empresa según la plantilla. */
export function modulosAActivar(catalogo: ModuloCatalogo[], plantilla: PlantillaAlta): string[] {
  const recomendados = new Set(MODULOS_PLANTILLA_AGUA);
  return catalogo
    .filter((m) => m.is_core || (plantilla === "agua" ? recomendados.has(m.key) : m.default_active))
    .map((m) => m.key);
}

/**
 * Módulos a guardar en el alta cuando el superadmin los ha elegido a mano
 * (Mario 2026-12-04): exactamente lo marcado que exista en el catálogo, más los
 * `is_core`, que van siempre. Orden del catálogo, sin repetidos.
 */
export function modulosElegidosAlta(catalogo: ModuloCatalogo[], elegidos: Iterable<string>): string[] {
  const marcados = new Set(elegidos);
  return catalogo.filter((m) => m.is_core || marcados.has(m.key)).map((m) => m.key);
}

export type GrupoModulo = "base" | "comercial" | "venta_cobro" | "tecnico_stock" | "equipo" | "otros";

export const GRUPOS_MODULO: ReadonlyArray<{ grupo: GrupoModulo; etiqueta: string }> = [
  { grupo: "base", etiqueta: "Base (siempre incluidos)" },
  { grupo: "comercial", etiqueta: "Comercial" },
  { grupo: "venta_cobro", etiqueta: "Contratos, ventas y cobros" },
  { grupo: "tecnico_stock", etiqueta: "Técnico y stock" },
  { grupo: "equipo", etiqueta: "Equipo" },
  { grupo: "otros", etiqueta: "Otros" },
];

const GRUPO_POR_MODULO: Record<string, GrupoModulo> = {
  dashboard: "comercial",
  agenda: "comercial",
  leads: "comercial",
  customers: "comercial",
  proposals: "comercial",
  referrals: "comercial",
  lost_sales: "comercial",
  savings_calculator: "comercial",
  captacion: "comercial",
  voice_agent: "comercial",
  mail: "comercial",
  contracts: "venta_cobro",
  free_trials: "venta_cobro",
  sales: "venta_cobro",
  wallet: "venta_cobro",
  financiers: "venta_cobro",
  invoicing: "venta_cobro",
  products: "tecnico_stock",
  warehouses: "tecnico_stock",
  installations: "tecnico_stock",
  maintenance: "tecnico_stock",
  incidents: "tecnico_stock",
  routes: "tecnico_stock",
  points: "equipo",
  time_tracking: "equipo",
};

/** Grupo de un módulo: los core van a «Base»; los desconocidos, a «Otros». */
export function grupoDeModulo(m: Pick<ModuloCatalogo, "key" | "is_core">): GrupoModulo {
  if (m.is_core) return "base";
  return GRUPO_POR_MODULO[m.key] ?? "otros";
}

/** Agrupa el catálogo (respetando su orden) y quita los grupos vacíos. */
export function agruparModulos<T extends Pick<ModuloCatalogo, "key" | "is_core">>(
  catalogo: T[],
): Array<{ grupo: GrupoModulo; etiqueta: string; modulos: T[] }> {
  return GRUPOS_MODULO.map((g) => ({
    ...g,
    modulos: catalogo.filter((m) => grupoDeModulo(m) === g.grupo),
  })).filter((g) => g.modulos.length > 0);
}

export interface CategoriaGlobal {
  id: string;
  key: string;
  parent_key: string | null;
  name_es: string;
  default_kind: string;
  icon: string | null;
  sort_order: number;
  is_active: boolean;
}

export type TipoEquipoCategoria = "fuente" | "osmosis" | "horeca";

/**
 * Tipo de equipo (`product_categories.tipo_equipo`, CHECK fuente/osmosis/horeca)
 * que se pone a la categoría al clonarla en el alta. Por la `key` del catálogo
 * global (no por el nombre, que la empresa puede cambiar):
 * - `osmosis` y sus hijas (`osmosis_*` o con `parent_key` ósmosis) → ósmosis
 *   (la UF cuenta como ósmosis);
 * - `dispensers` → fuente (los dispensadores son fuentes);
 * - `horeca` → horeca.
 * El resto (descalcificadores, filtros, UV, grifos, recambios…) queda sin tipo:
 * no son equipos que se identifiquen por modelo.
 */
export function tipoEquipoCategoriaGlobal(
  g: Pick<CategoriaGlobal, "key" | "parent_key">,
  globales: ReadonlyArray<Pick<CategoriaGlobal, "key" | "parent_key">> = [],
): TipoEquipoCategoria | null {
  const directo = (key: string): TipoEquipoCategoria | null => {
    const k = key.toLowerCase();
    if (k === "osmosis" || k.startsWith("osmosis_")) return "osmosis";
    if (k === "dispensers") return "fuente";
    if (k === "horeca") return "horeca";
    return null;
  };
  const propio = directo(g.key);
  if (propio) return propio;
  // Hija de una categoría con tipo (un nivel; dos como mucho por si acaso).
  let padreKey = g.parent_key;
  for (let i = 0; padreKey && i < 2; i++) {
    const t = directo(padreKey);
    if (t) return t;
    padreKey = globales.find((x) => x.key === padreKey)?.parent_key ?? null;
  }
  return null;
}

export interface CategoriaLocalExistente {
  id: string;
  name: string;
  cloned_from_global_id: string | null;
}

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/**
 * Qué categorías globales hay que clonar: las activas que la empresa no tiene
 * ya (ni por origen ni por nombre, sin distinguir mayúsculas ni tildes). Si dos
 * globales comparten nombre, solo la primera (el índice único es company+name).
 */
export function categoriasAClonar(
  globales: CategoriaGlobal[],
  existentes: CategoriaLocalExistente[],
): CategoriaGlobal[] {
  const yaClonadas = new Set(existentes.map((e) => e.cloned_from_global_id).filter(Boolean) as string[]);
  const nombres = new Set(existentes.map((e) => normalizar(e.name)));
  const out: CategoriaGlobal[] = [];
  for (const g of [...globales].sort((a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key))) {
    if (!g.is_active) continue;
    if (yaClonadas.has(g.id)) continue;
    const n = normalizar(g.name_es);
    if (nombres.has(n)) continue;
    nombres.add(n);
    out.push(g);
  }
  return out;
}

/**
 * Enlaces hijo → padre que faltan: para cada local clonada de una global con
 * `parent_key`, el id local del padre (si el padre también está clonado) y solo
 * cuando la local aún no tiene padre (no pisa lo que haya puesto la empresa).
 */
export function enlacesPadre(
  globales: CategoriaGlobal[],
  locales: Array<{ id: string; cloned_from_global_id: string | null; parent_id: string | null }>,
): Array<{ id: string; parent_id: string }> {
  const globalPorId = new Map(globales.map((g) => [g.id, g]));
  const globalPorKey = new Map(globales.map((g) => [g.key, g]));
  const localPorGlobal = new Map<string, string>();
  for (const l of locales) if (l.cloned_from_global_id) localPorGlobal.set(l.cloned_from_global_id, l.id);
  const out: Array<{ id: string; parent_id: string }> = [];
  for (const l of locales) {
    if (l.parent_id || !l.cloned_from_global_id) continue;
    const g = globalPorId.get(l.cloned_from_global_id);
    if (!g?.parent_key) continue;
    const padreGlobal = globalPorKey.get(g.parent_key);
    if (!padreGlobal) continue;
    const padreLocal = localPorGlobal.get(padreGlobal.id);
    if (padreLocal && padreLocal !== l.id) out.push({ id: l.id, parent_id: padreLocal });
  }
  return out;
}

export interface ResultadoPlantilla {
  categoriasCreadas: number;
  padresEnlazados: number;
  avisos: string[];
}

/**
 * Clona las categorías estándar del catálogo global en la empresa. Idempotente.
 * `admin` = cliente service-role; TODAS las lecturas y escrituras de tablas de
 * empresa van con `company_id = companyId`.
 */
export async function aplicarCategoriasPlantilla(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  userId: string | null,
): Promise<ResultadoPlantilla> {
  const avisos: string[] = [];
  const { fetchAllRows } = await import("@/shared/lib/supabase/fetch-all");

  const globales = await fetchAllRows<CategoriaGlobal>(
    (from, to) =>
      admin
        .from("product_categories_global")
        .select("id, key, parent_key, name_es, default_kind, icon, sort_order, is_active")
        .eq("is_active", true)
        .order("sort_order")
        .order("key")
        .range(from, to),
    { label: "plantilla-categorias-globales" },
  );
  const leerLocales = () =>
    fetchAllRows<CategoriaLocalExistente & { parent_id: string | null }>(
      (from, to) =>
        admin
          .from("product_categories")
          .select("id, name, cloned_from_global_id, parent_id")
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      { label: "plantilla-categorias-locales" },
    );

  const nuevas = categoriasAClonar(globales, await leerLocales());
  let categoriasCreadas = 0;
  if (nuevas.length > 0) {
    const filas = nuevas.map((g) => ({
      company_id: companyId,
      cloned_from_global_id: g.id,
      name: g.name_es,
      default_kind: g.default_kind,
      icon: g.icon,
      sort_order: g.sort_order,
      is_active: true,
      created_by: userId,
      // Solo en la clonación del alta (Mario 2026-12-04); no toca empresas existentes.
      tipo_equipo: tipoEquipoCategoriaGlobal(g, globales),
    }));
    const insertar = (rows: Array<Record<string, unknown>>) =>
      admin
        .from("product_categories")
        .upsert(rows, { onConflict: "company_id,name", ignoreDuplicates: true })
        .select("id");
    let { data, error } = await insertar(filas);
    // Tolerante: si la columna tipo_equipo no existiera (entorno sin la
    // migración 20261113090000), se clona sin tipo como antes.
    if (error && /tipo_equipo/i.test(error.message ?? "")) {
      avisos.push(`Categorías sin tipo de equipo: ${error.message}`);
      ({ data, error } = await insertar(filas.map(({ tipo_equipo: _t, ...resto }) => resto)));
    }
    if (error) avisos.push(`Categorías: ${error.message}`);
    else categoriasCreadas = ((data ?? []) as unknown[]).length;
  }

  let padresEnlazados = 0;
  for (const e of enlacesPadre(globales, await leerLocales())) {
    const { error } = await admin
      .from("product_categories")
      .update({ parent_id: e.parent_id })
      .eq("company_id", companyId)
      .eq("id", e.id)
      .is("parent_id", null);
    if (error) avisos.push(`Subcategoría: ${error.message}`);
    else padresEnlazados++;
  }
  return { categoriasCreadas, padresEnlazados, avisos };
}
