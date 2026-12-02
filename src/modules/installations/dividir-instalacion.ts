/**
 * «Dividir instalación» (varias direcciones, respuesta de Mario del
 * 2026-12-02): cada equipo puede ser su propia instalación. Por defecto hay
 * una instalación por dirección con todos sus equipos; quien agenda puede
 * pasar uno o varios equipos a otra instalación del mismo contrato y la misma
 * dirección (otro día), hasta una por equipo. Lógica PURA, sin BD.
 *
 * Reglas:
 * - Solo instalaciones normales pendientes (sin agendar o agendadas) de un
 *   contrato «una instalación por dirección» con el interruptor encendido. En
 *   un contrato de siempre no se ofrece: sus guardas de segunda instalación
 *   (activación, mantenimientos, reservas) solo existen para 'por_direccion'.
 * - Se eligen equipos de primer nivel; los extras y complementos de un pack
 *   van siempre con su principal, y un pack se mueve entero.
 * - Una línea con varias unidades (×3) se puede partir por unidades.
 * - Siempre queda al menos un equipo en la instalación de origen.
 */

export const ESTADOS_DIVISIBLES = ["unscheduled", "scheduled"] as const;

export type ItemDivisible = {
  id: string;
  product_id: string;
  quantity: number;
  parent_item_id?: string | null;
};

/** id de la línea → unidades que pasan a la instalación nueva (0 = se queda). */
export type SeleccionDivision = Record<string, number>;

export type PlanDivision =
  | {
      ok: true;
      /** Líneas que pasan enteras (incluidos los hijos de pack). */
      mover: string[];
      /** Líneas que se parten por unidades. */
      partir: Array<{ id: string; quedan: number; mueven: number }>;
    }
  | { ok: false; error: string };

/** Líneas de primer nivel (las que se eligen); los hijos de pack van con su principal. */
export function equiposElegibles<T extends ItemDivisible>(items: T[]): T[] {
  const ids = new Set(items.map((i) => i.id));
  return items.filter((i) => !i.parent_item_id || !ids.has(i.parent_item_id));
}

/** Unidades de equipo (primer nivel) de una lista de líneas. */
export function unidadesDeEquipo(items: ItemDivisible[]): number {
  return equiposElegibles(items).reduce((s, i) => s + Math.max(0, Math.floor(i.quantity)), 0);
}

export function hijosDe<T extends ItemDivisible>(items: T[], padreId: string): T[] {
  return items.filter((i) => i.parent_item_id === padreId);
}

/**
 * ¿Se puede dividir? Interruptor + contrato 'por_direccion' + instalación
 * normal pendiente con al menos dos unidades de equipo.
 */
export function puedeDividir(opts: {
  multiDireccion: boolean;
  reparto: string | null | undefined;
  kind: string;
  status: string;
  items: ItemDivisible[];
}): boolean {
  return (
    opts.multiDireccion &&
    opts.reparto === "por_direccion" &&
    opts.kind === "normal" &&
    (ESTADOS_DIVISIBLES as readonly string[]).includes(opts.status) &&
    unidadesDeEquipo(opts.items) >= 2
  );
}

/** Qué se mueve a la instalación nueva, o por qué no se puede. */
export function planDivision(items: ItemDivisible[], seleccion: SeleccionDivision): PlanDivision {
  const elegibles = equiposElegibles(items);
  const porId = new Map(elegibles.map((i) => [i.id, i]));
  for (const id of Object.keys(seleccion)) {
    if ((seleccion[id] ?? 0) > 0 && !porId.has(id)) {
      return { ok: false, error: "Ese equipo no está en esta instalación o va dentro de un pack." };
    }
  }
  const mover: string[] = [];
  const partir: Array<{ id: string; quedan: number; mueven: number }> = [];
  let unidadesMovidas = 0;
  let unidadesQuedan = 0;
  for (const it of elegibles) {
    const total = Math.max(0, Math.floor(it.quantity));
    const raw = seleccion[it.id] ?? 0;
    if (!Number.isInteger(raw) || raw < 0 || raw > total) {
      return { ok: false, error: "Cantidad no válida." };
    }
    if (raw === 0) {
      unidadesQuedan += total;
      continue;
    }
    const hijos = hijosDe(items, it.id);
    if (raw < total && hijos.length > 0) {
      return { ok: false, error: "Un pack se mueve entero, con sus extras." };
    }
    unidadesMovidas += raw;
    unidadesQuedan += total - raw;
    if (raw === total) {
      mover.push(it.id, ...hijos.map((h) => h.id));
    } else {
      partir.push({ id: it.id, quedan: total - raw, mueven: raw });
    }
  }
  if (unidadesMovidas === 0) return { ok: false, error: "Elige al menos un equipo para la nueva instalación." };
  if (unidadesQuedan === 0) {
    return { ok: false, error: "Deja al menos un equipo en esta instalación." };
  }
  return { ok: true, mover, partir };
}

// ── Ficha del contrato: instalaciones agrupadas por dirección ──────────────

export type InstalacionResumen = {
  id: string;
  reference_code: string | null;
  status: string;
  scheduled_at: string | null;
  address_id: string | null;
};

export type ItemDeInstalacion = {
  installation_id: string;
  id: string;
  product_id: string;
  quantity: number;
  parent_item_id?: string | null;
};

export type GrupoDireccion = {
  addressId: string | null;
  /** Unidades de equipo (primer nivel) en las instalaciones vivas de la dirección. */
  equipos: number;
  instalaciones: Array<InstalacionResumen & { equipos: number }>;
};

/**
 * Agrupa las instalaciones del contrato por su dirección, en el orden en que
 * llegan (la primera de cada dirección manda). Las canceladas se ven pero no
 * cuentan equipos.
 */
export function agruparPorDireccion(
  instalaciones: InstalacionResumen[],
  items: ItemDeInstalacion[],
): GrupoDireccion[] {
  const itemsDe = new Map<string, ItemDeInstalacion[]>();
  for (const it of items) {
    const l = itemsDe.get(it.installation_id) ?? [];
    l.push(it);
    itemsDe.set(it.installation_id, l);
  }
  const grupos = new Map<string, GrupoDireccion>();
  for (const inst of instalaciones) {
    const k = inst.address_id ?? "";
    const g = grupos.get(k) ?? { addressId: inst.address_id, equipos: 0, instalaciones: [] };
    const equipos = unidadesDeEquipo(itemsDe.get(inst.id) ?? []);
    g.instalaciones.push({ ...inst, equipos });
    if (inst.status !== "cancelled") g.equipos += equipos;
    grupos.set(k, g);
  }
  return Array.from(grupos.values());
}

/** «3 equipos · 2 instalaciones» */
export function resumenGrupo(g: GrupoDireccion): string {
  const vivas = g.instalaciones.filter((i) => i.status !== "cancelled").length;
  const eq = g.equipos === 1 ? "1 equipo" : `${g.equipos} equipos`;
  const ins = vivas === 1 ? "1 instalación" : `${vivas} instalaciones`;
  return `${eq} · ${ins}`;
}
