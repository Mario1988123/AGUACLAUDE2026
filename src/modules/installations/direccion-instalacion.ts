/**
 * Dirección de una instalación (respuesta 4 de Mario, 2026-12-02): toda
 * instalación nace con `address_id`. Por defecto la que sale de las líneas
 * del contrato (`contract_items.installation_address_id`, ver
 * `direccionDeLineas`) si sigue siendo del cliente; si no, la principal del
 * cliente (la marcada y, si no hay, la más antigua). Lógica pura, sin base de
 * datos, para poder probarla.
 */

export type DireccionLite = {
  id: string;
  is_primary: boolean | null;
  street: string | null;
  street_number?: string | null;
  floor?: string | null;
  door?: string | null;
  postal_code?: string | null;
  city?: string | null;
  label?: string | null;
  created_at?: string | null;
};

/** Ordena como se ofrecen: principal primero y después por antigüedad. */
export function ordenarDirecciones<T extends DireccionLite>(dirs: T[]): T[] {
  return [...dirs].sort((a, b) => {
    if (!!a.is_primary !== !!b.is_primary) return a.is_primary ? -1 : 1;
    return (a.created_at ?? "").localeCompare(b.created_at ?? "");
  });
}

export function elegirDireccionInstalacion(p: {
  direccionContratoId: string | null;
  direcciones: DireccionLite[];
}): string | null {
  const dirs = ordenarDirecciones(p.direcciones);
  if (p.direccionContratoId && dirs.some((d) => d.id === p.direccionContratoId)) {
    return p.direccionContratoId;
  }
  return dirs[0]?.id ?? null;
}

/** Línea del contrato con su dirección de instalación (contract_items). */
export type LineaConDireccion = {
  installation_address_id: string | null;
  display_order?: number | null;
};

/**
 * Dirección que sale de las líneas del contrato (auditoría 2026-12-03 I1):
 * - ninguna línea lleva dirección → null (lo de siempre: la principal);
 * - si no, cada línea «vota» su dirección; la que no lleva ninguna vota la
 *   principal (el asistente guarda la principal como null). Gana la más
 *   repetida y, en empate, la de la primera línea (display_order).
 * Así, todas las líneas en B → B; varias direcciones con reparto «una» → la
 * más repetida. La pertenencia al cliente la comprueba quien llama.
 */
export function direccionDeLineas(lineas: LineaConDireccion[], principalId: string | null): string | null {
  if (!lineas.some((l) => l.installation_address_id)) return null;
  const ordenadas = lineas
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (a.l.display_order ?? 0) - (b.l.display_order ?? 0) || a.i - b.i)
    .map((x) => x.l);
  const votos = new Map<string, { n: number; primera: number }>();
  ordenadas.forEach((l, i) => {
    const id = l.installation_address_id ?? principalId;
    if (!id) return;
    const v = votos.get(id);
    if (v) v.n += 1;
    else votos.set(id, { n: 1, primera: i });
  });
  let mejor: string | null = null;
  let mejorV: { n: number; primera: number } | null = null;
  for (const [id, v] of votos) {
    if (!mejorV || v.n > mejorV.n || (v.n === mejorV.n && v.primera < mejorV.primera)) {
      mejor = id;
      mejorV = v;
    }
  }
  return mejor;
}

/** «Calle Mayor 3, 2º B · Madrid»: lo justo para reconocerla de un vistazo. */
export function textoDireccionCorta(d: DireccionLite): string {
  const calle = [d.street?.trim(), d.street_number?.trim()].filter(Boolean).join(" ");
  const piso = [d.floor?.trim(), d.door?.trim()].filter(Boolean).join(" ");
  const linea = [calle, piso].filter(Boolean).join(", ");
  const ciudad = d.city?.trim();
  return [linea || "Sin calle", ciudad].filter(Boolean).join(" · ");
}
