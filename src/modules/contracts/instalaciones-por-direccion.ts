/**
 * Varias direcciones (fase 14, bloque B de
 * docs/PLAN_DOMICILIACION_DIRECCIONES_ANEXO.md): lógica PURA, sin BD.
 *
 * - `reparto_instalacion` del contrato (17.2): 'una' (o nulo) = una sola
 *   instalación con todos los equipos, como siempre; 'por_direccion' = una
 *   instalación por cada dirección que recibe equipos.
 * - Con varias instalaciones del mismo contrato, la activación, la fecha de
 *   servicio, los mantenimientos y las reservas siguen la lógica de siempre
 *   (los dispara la PRIMERA instalación cerrada); las siguientes no vuelven a
 *   dispararlos. Con una sola instalación las guardas nunca se cumplen.
 * - Cobro al instalar (respuesta de Mario 2026-12-02): en cada instalación que
 *   no es la última se elige «Solo lo de esta instalación» o «Todo lo
 *   pendiente»; la última obliga a gestionarlo todo, como hoy.
 */

export type RepartoInstalacion = "una" | "por_direccion";

/** Lee el valor de la columna; cualquier cosa rara = 'una' (lo de siempre). */
export function leerRepartoInstalacion(v: unknown): RepartoInstalacion {
  return v === "por_direccion" ? "por_direccion" : "una";
}

// ── Grupos de líneas por dirección ─────────────────────────────────────────

export type LineaContratoDir = {
  id: string;
  display_order: number | null;
  installation_address_id: string | null;
  /** Vínculo de pack (contract_items.parent_item_id); opcional. */
  parent_item_id?: string | null;
};

export type GrupoInstalacion<T extends LineaContratoDir> = {
  /** Dirección de la instalación; null solo si el cliente no tiene ninguna. */
  addressId: string | null;
  lineas: T[];
};

/**
 * Agrupa las líneas del contrato por la dirección donde se instalan. Nulo =
 * la principal del cliente (`principalId`). Un pack no se parte: extras y
 * complementos van con su principal. La principal va primero; el resto, por
 * orden de aparición.
 */
export function gruposDeInstalacion<T extends LineaContratoDir>(
  lineas: T[],
  principalId: string | null,
): Array<GrupoInstalacion<T>> {
  const porId = new Map(lineas.map((l) => [l.id, l]));
  const dirDe = (l: T): string | null => {
    const padre = l.parent_item_id ? porId.get(l.parent_item_id) : undefined;
    const propia = (padre ?? l).installation_address_id;
    return propia || principalId;
  };
  const grupos = new Map<string, GrupoInstalacion<T>>();
  const orden = [...lineas].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  for (const l of orden) {
    const dir = dirDe(l);
    const k = dir ?? "";
    const g = grupos.get(k) ?? { addressId: dir, lineas: [] };
    g.lineas.push(l);
    grupos.set(k, g);
  }
  const lista = Array.from(grupos.values());
  const kPrincipal = principalId ?? "";
  return [
    ...lista.filter((g) => (g.addressId ?? "") === kPrincipal),
    ...lista.filter((g) => (g.addressId ?? "") !== kPrincipal),
  ];
}

/**
 * Líneas del contrato que aún no están en ninguna instalación viva. La línea
 * de la instalación se reconoce por su `display_order` (el mismo que la línea
 * del contrato de la que se copió); una instalación dividida conserva el
 * `display_order` de sus equipos, así que sigue contando como cubierta.
 */
export function lineasSinInstalacion<T extends { display_order: number | null }>(
  lineas: T[],
  ordenesCubiertos: Iterable<number | null>,
): T[] {
  const cubiertos = new Set(ordenesCubiertos);
  return lineas.filter((l) => !cubiertos.has(l.display_order));
}

/**
 * Líneas del contrato con unidades que aún no están en ninguna instalación
 * viva (auditoría 2026-12-03 I4). Compara, por `display_order`, la SUMA de
 * cantidades de installation_items con contract_items.quantity: una línea
 * dividida por unidades (2 aquí + 1 allí) cuya parte se borró ya no cuenta
 * como cubierta y vuelve con la diferencia. Cada línea devuelta lleva en
 * `quantity` solo lo que falta. Un item sin cantidad cubre la línea entera.
 */
export function lineasConUnidadesPendientes<T extends { display_order: number | null; quantity: number }>(
  lineas: T[],
  cubiertas: Iterable<{ display_order: number | null; quantity: number | null }>,
): T[] {
  const cubierto = new Map<number | null, number>();
  for (const c of cubiertas) {
    const q = c.quantity == null ? Number.POSITIVE_INFINITY : Math.max(0, Number(c.quantity) || 0);
    cubierto.set(c.display_order, (cubierto.get(c.display_order) ?? 0) + q);
  }
  const out: T[] = [];
  for (const l of lineas) {
    const disponible = cubierto.get(l.display_order) ?? 0;
    const usa = Math.min(disponible, l.quantity);
    cubierto.set(l.display_order, disponible - usa);
    const falta = l.quantity - usa;
    if (falta > 0) out.push({ ...l, quantity: falta });
  }
  return out;
}

/**
 * ¿Se crean varias instalaciones? Solo con 'por_direccion' y dos o más
 * direcciones distintas. En cualquier otro caso, lo de siempre (una).
 */
/**
 * Auditoría 2026-12-03 (M1): antes de copiar la dirección de una línea a una
 * instalación, se comprueba que es del cliente y de la empresa (y que sigue
 * viva). Las que no lo son se tratan como «dirección principal» (null), igual
 * que una línea sin dirección.
 */
export function sinDireccionesAjenas<T extends LineaContratoDir>(lineas: T[], validas: Set<string>): T[] {
  return lineas.map((l) =>
    l.installation_address_id && !validas.has(l.installation_address_id)
      ? { ...l, installation_address_id: null }
      : l,
  );
}

export function creaVariasInstalaciones(reparto: RepartoInstalacion, grupos: number): boolean {
  return reparto === "por_direccion" && grupos >= 2;
}

// ── Varias instalaciones del mismo contrato ────────────────────────────────

export type InstalacionDeContrato = { id: string; kind: string; status: string };

/**
 * ¿El contrato tiene OTRA instalación normal ya completada? Si la hay, cerrar
 * esta no vuelve a escribir service_start_date ni a programar mantenimientos.
 * Con una sola instalación nunca es cierto.
 */
export function hayOtraInstalacionCompletada(filas: InstalacionDeContrato[], idActual: string): boolean {
  return filas.some((f) => f.id !== idActual && f.kind === "normal" && f.status === "completed");
}

/**
 * ¿Queda OTRA instalación normal del contrato sin cerrar? Si queda, las
 * reservas de stock del contrato no se dan por cumplidas todavía (su material
 * sigue reservado). Con una sola instalación nunca es cierto.
 */
export function quedaOtraInstalacionAbierta(filas: InstalacionDeContrato[], idActual: string): boolean {
  return filas.some(
    (f) => f.id !== idActual && f.kind === "normal" && f.status !== "completed" && f.status !== "cancelled",
  );
}

// ── Cobro al instalar con varias instalaciones ─────────────────────────────

export type AlcanceCobro = "esta" | "todo";

export const TEXTO_ALCANCE: Record<AlcanceCobro, { titulo: string; detalle: string }> = {
  esta: { titulo: "Solo lo de esta instalación", detalle: "Lo de los equipos que se instalan hoy." },
  todo: { titulo: "Todo lo pendiente", detalle: "También lo de las otras direcciones y lo general." },
};

export type PagoConLinea = { id: string; contract_item_id?: string | null };

/**
 * Pagos que se ven en el paso de cobro. `deEstaInstalacion` = ids de las
 * líneas del contrato que se instalan en esta visita; `null` = no aplica
 * (una sola instalación, la última, o pagos sin línea): se ven todos, como hoy.
 * Con «esta», solo los pagos atados a esas líneas; los generales (sin línea)
 * y los de otras direcciones quedan para la siguiente instalación.
 */
export function pagosDelAlcance<T extends PagoConLinea>(
  pagos: T[],
  deEstaInstalacion: Set<string> | null,
  alcance: AlcanceCobro,
): T[] {
  if (!deEstaInstalacion || alcance === "todo") return pagos;
  return pagos.filter((p) => !!p.contract_item_id && deEstaInstalacion.has(p.contract_item_id));
}

/**
 * ¿Se ofrece elegir «Solo lo de esta instalación» / «Todo»? Con el contrato
 * en 'por_direccion', otra instalación normal aún por cerrar y algún pago
 * atado a una línea. En cualquier otro caso, lo de hoy: todo obligatorio.
 */
export function ofreceAlcanceCobro(opts: {
  reparto: RepartoInstalacion;
  quedaOtraAbierta: boolean;
  pagos: PagoConLinea[];
}): boolean {
  return opts.reparto === "por_direccion" && opts.quedaOtraAbierta && opts.pagos.some((p) => !!p.contract_item_id);
}

// ── Pagos atados a su línea al generar el contrato ─────────────────────────

/**
 * Columna `contract_item_id` para el insert de un pago por línea: SOLO cuando
 * el contrato tiene direcciones por línea (si no, la clave no se envía y el
 * insert es el de siempre). `indice` = posición de la línea en la propuesta,
 * que es el display_order de la línea del contrato.
 */
export function columnaLineaPago(
  hayDirecciones: boolean,
  indice: number | null,
  lineasContrato: Array<{ id: string; display_order: number | null }> | null | undefined,
): { contract_item_id?: string } {
  if (!hayDirecciones || indice == null) return {};
  const fila = (lineasContrato ?? []).find((l) => l.display_order === indice);
  return fila ? { contract_item_id: fila.id } : {};
}
