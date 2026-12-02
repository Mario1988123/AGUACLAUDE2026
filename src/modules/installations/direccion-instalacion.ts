/**
 * Dirección de una instalación (respuesta 4 de Mario, 2026-12-02): toda
 * instalación nace con `address_id`. Por defecto la del contrato
 * (`contracts.installation_address_id`) si la tiene y sigue siendo del
 * cliente; si no, la principal del cliente; si no hay principal, la primera
 * que tenga. Lógica pura, sin base de datos, para poder probarla.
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

/** «Calle Mayor 3, 2º B · Madrid»: lo justo para reconocerla de un vistazo. */
export function textoDireccionCorta(d: DireccionLite): string {
  const calle = [d.street?.trim(), d.street_number?.trim()].filter(Boolean).join(" ");
  const piso = [d.floor?.trim(), d.door?.trim()].filter(Boolean).join(" ");
  const linea = [calle, piso].filter(Boolean).join(", ");
  const ciudad = d.city?.trim();
  return [linea || "Sin calle", ciudad].filter(Boolean).join(" · ");
}
