/**
 * Dirección de instalación por línea de propuesta (asistente de venta, fase
 * 14 «Varias direcciones», docs/DISENO_ASISTENTE_VENTA_MOVIL.md 5.6 y 12).
 *
 * `proposal_items.installation_address_id`: nulo = la dirección principal del
 * cliente, como siempre. Lo clásico nunca la envía; por eso todas estas
 * funciones dejan las líneas EXACTAMENTE igual cuando ninguna trae dirección
 * y la clave solo entra en el insert cuando hay valor (despliegue no atómico:
 * si el código llegara antes que la migración, lo clásico seguiría igual).
 *
 * Funciones puras; la comprobación contra la BD está en `validarDireccionesLineas`.
 */

export type LineaConDireccion = {
  parent_index?: number | null;
  installation_address_id?: string | null;
};

/** ¿Alguna línea trae dirección? */
export function hayDireccionEnLineas(items: LineaConDireccion[]): boolean {
  return items.some((it) => typeof it.installation_address_id === "string" && it.installation_address_id !== "");
}

/** Ids de dirección distintos que traen las líneas (sin nulos). */
export function idsDireccionesLineas(items: LineaConDireccion[]): string[] {
  const ids = new Set<string>();
  for (const it of items) {
    if (typeof it.installation_address_id === "string" && it.installation_address_id) {
      ids.add(it.installation_address_id);
    }
  }
  return Array.from(ids);
}

/**
 * Un pack no se parte: extras y complementos heredan la dirección de su
 * principal (5.6.2). Sin ninguna dirección devuelve el MISMO array.
 */
export function heredarDireccionDelPrincipal<T extends LineaConDireccion>(items: T[]): T[] {
  if (!hayDireccionEnLineas(items)) return items;
  return items.map((it) => {
    if (it.parent_index == null) return it;
    const padre = items[it.parent_index];
    if (!padre || padre === it) return it;
    return { ...it, installation_address_id: padre.installation_address_id ?? null };
  });
}

/**
 * La columna para el insert de la línea: `{}` si no trae dirección (la clave
 * NO se envía) o `{ installation_address_id }` si la trae.
 */
export function columnaDireccion(it: LineaConDireccion): { installation_address_id?: string } {
  return typeof it.installation_address_id === "string" && it.installation_address_id
    ? { installation_address_id: it.installation_address_id }
    : {};
}

/**
 * Comprueba que las direcciones de las líneas son del cliente de la propuesta
 * y de la empresa (la FK solo asegura que existen). Sin direcciones no hace
 * ninguna consulta.
 */
export async function validarDireccionesLineas(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  companyId: string,
  customerId: string | null | undefined,
  items: LineaConDireccion[],
): Promise<void> {
  const ids = idsDireccionesLineas(items);
  if (ids.length === 0) return;
  if (!customerId) {
    throw new Error("La dirección de instalación por equipo solo vale para propuestas de un cliente.");
  }
  const { data, error } = await db
    .from("addresses")
    .select("id")
    .in("id", ids)
    .eq("company_id", companyId)
    .eq("customer_id", customerId)
    .is("deleted_at", null);
  if (error) throw new Error(`No se pudieron comprobar las direcciones de instalación (${error.message})`);
  const vistas = new Set(((data ?? []) as Array<{ id: string }>).map((d) => d.id));
  if (ids.some((id) => !vistas.has(id))) {
    throw new Error("Alguna dirección de instalación no es de este cliente. Vuelve a elegirla.");
  }
}

/**
 * Propuesta → contrato: qué líneas del contrato recién insertadas llevan
 * dirección. Las líneas del contrato se insertan en el orden de las de la
 * propuesta (`display_order` del contrato = posición en esa lista), así que se
 * empareja la posición con el `display_order` de la propuesta. Solo devuelve
 * las que tienen dirección: sin ninguna, lista vacía y no se escribe nada.
 */
export function direccionesParaContrato(
  origen: Array<{ display_order: number | null; installation_address_id: string | null }>,
  ordenesPropuesta: number[],
  insertadas: Array<{ id: string; display_order: number | null }>,
): Array<{ id: string; installation_address_id: string }> {
  const dirPorOrden = new Map<number, string>();
  for (const o of origen) {
    if (o.display_order != null && o.installation_address_id) dirPorOrden.set(o.display_order, o.installation_address_id);
  }
  if (dirPorOrden.size === 0) return [];
  const salida: Array<{ id: string; installation_address_id: string }> = [];
  for (const ins of insertadas) {
    if (ins.display_order == null) continue;
    const ordenOrigen = ordenesPropuesta[ins.display_order];
    if (ordenOrigen == null) continue;
    const dir = dirPorOrden.get(ordenOrigen);
    if (dir) salida.push({ id: ins.id, installation_address_id: dir });
  }
  return salida;
}

/**
 * Copia la dirección de las líneas de la propuesta a las del contrato.
 * DEFENSIVO y aditivo: si la columna aún no existe (migración sin aplicar) o
 * ninguna línea trae dirección, no escribe nada y el contrato queda como hoy.
 * Un fallo al copiar se registra y no rompe la generación del contrato.
 * Devuelve true si alguna línea del contrato quedó con dirección (entonces
 * los pagos por línea se atan a su línea: `columnaLineaPago`).
 */
export async function copiarDireccionesAlContrato(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  companyId: string,
  proposalId: string,
  ordenesPropuesta: number[],
  insertadas: Array<{ id: string; display_order: number | null }> | null | undefined,
): Promise<boolean> {
  try {
    const { data, error } = await db
      .from("proposal_items")
      .select("display_order, installation_address_id")
      .eq("proposal_id", proposalId)
      .not("installation_address_id", "is", null);
    if (error || !data?.length) return false;
    const cambios = direccionesParaContrato(
      data as Array<{ display_order: number | null; installation_address_id: string | null }>,
      ordenesPropuesta,
      insertadas ?? [],
    );
    let escrita = false;
    for (const c of cambios) {
      const r = await db
        .from("contract_items")
        .update({ installation_address_id: c.installation_address_id })
        .eq("id", c.id)
        .eq("company_id", companyId);
      if (r.error) console.error("[copiarDireccionesAlContrato]", r.error.message);
      else escrita = true;
    }
    return escrita;
  } catch (e) {
    console.error("[copiarDireccionesAlContrato]", e);
    return false;
  }
}

/**
 * Edición desde el formulario clásico (B.3.7): el clásico borra e inserta las
 * líneas y no envía la dirección. Para no perderla, cada línea nueva recupera
 * la de la línea anterior del MISMO producto y el mismo orden de aparición
 * (1.ª A ↔ 1.ª A, 2.ª A ↔ 2.ª A). Línea quitada → su dirección se pierde;
 * línea nueva → sin dirección (la principal). Los hijos de un pack heredan la
 * de su principal. Sin direcciones antes, devuelve el MISMO array.
 */
export function conservarDirecciones<T extends LineaConDireccion & { product_id: string }>(
  antes: Array<{ product_id: string; display_order: number | null; installation_address_id: string | null }>,
  despues: T[],
): T[] {
  if (!antes.some((a) => a.installation_address_id)) return despues;
  const colas = new Map<string, Array<string | null>>();
  for (const a of [...antes].sort((x, y) => (x.display_order ?? 0) - (y.display_order ?? 0))) {
    const c = colas.get(a.product_id) ?? [];
    c.push(a.installation_address_id ?? null);
    colas.set(a.product_id, c);
  }
  const vistos = new Map<string, number>();
  const nuevas = despues.map((it) => {
    const n = vistos.get(it.product_id) ?? 0;
    vistos.set(it.product_id, n + 1);
    if (it.installation_address_id) return it;
    const dir = colas.get(it.product_id)?.[n] ?? null;
    return dir ? { ...it, installation_address_id: dir } : it;
  });
  return heredarDireccionDelPrincipal(nuevas);
}
