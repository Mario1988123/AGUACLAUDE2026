import type { DedupeMatch } from "./tipos";

export type PartyKind = "individual" | "company";

/**
 * REGLA (2026-09-07): una misma persona puede darse de alta ADEMÁS como
 * empresa (o al revés). Es la clienta de siempre, que ahora contrata con su
 * sociedad: nombre y CIF propios, pero comparte email y teléfono con su ficha
 * de particular. Por eso un choque de email o teléfono NO bloquea el alta
 * cuando el registro nuevo es de otro tipo de titular (particular ↔ empresa).
 *
 * El choque de DNI/CIF sigue bloqueando SIEMPRE: mismo número fiscal = mismo
 * titular, y ahí sí es un duplicado real (incluye el caso del autónomo, que es
 * party_kind=company pero reutiliza el DNI de la persona).
 */
export function isBlockingDuplicate(
  match: DedupeMatch,
  incomingPartyKind: PartyKind | null | undefined,
): boolean {
  if (match.field === "tax_id") return true;
  if (!incomingPartyKind) return true;
  return match.party_kind === incomingPartyKind;
}

// ─────────────────────────────────────────────────────────────────────
// Duplicados con salida (A6, 2026-12-04)
// ─────────────────────────────────────────────────────────────────────

/**
 * Recorta lo que el usuario no puede ver. `visibles` = ids de usuario cuyo
 * trabajo ve (null = lo ve todo: admin/superadmin). Una ficha es visible si su
 * comercial está en esa lista; las que no tienen comercial solo las ve quien
 * lo ve todo. Lo no visible pierde nombre e id (no se revela a quién pertenece
 * el dato); el nombre del comercial sí se conserva para saber a quién pedirlo.
 */
export function recortarNoVisibles(matches: DedupeMatch[], visibles: string[] | null): DedupeMatch[] {
  return matches.map((m) => {
    const visible = visibles === null || (!!m.assigned_user_id && visibles.includes(m.assigned_user_id));
    return visible ? { ...m, visible: true } : { ...m, id: "", display_name: "", visible: false };
  });
}

const CAMPO: Record<DedupeMatch["field"], string> = { tax_id: "DNI/CIF", email: "email", phone: "teléfono" };

/**
 * Texto del bloqueo por duplicado. Empieza siempre por «Duplicado:» (lo
 * reconocen el asistente y el saneado de error_reports). Si el usuario no
 * puede ver la ficha, no lleva el nombre del cliente.
 */
export function textoDuplicado(m: DedupeMatch): string {
  const que = m.entity === "lead" ? "lead" : "cliente";
  if (m.visible) {
    return `Duplicado: ese ${CAMPO[m.field]} ya está en el ${que} "${m.display_name}"${
      m.assigned_user_name ? ` (lo lleva ${m.assigned_user_name})` : ""
    }. Ábrelo desde el aviso «Ya existe».`;
  }
  if (!m.assigned_user_id) {
    return `Duplicado: ese ${CAMPO[m.field]} ya está en un ${que} sin comercial. Pide el traspaso desde el aviso «Ya existe».`;
  }
  return `Duplicado: ese ${CAMPO[m.field]} ya está en un ${que} que lleva otro comercial${
    m.assigned_user_name ? ` (${m.assigned_user_name})` : ""
  }. Pide el traspaso desde el aviso «Ya existe».`;
}

/** Ruta de la ficha de un duplicado visible (null si no se puede abrir). */
export function rutaFichaDuplicado(m: DedupeMatch): string | null {
  if (!m.visible || !m.id) return null;
  return m.entity === "lead" ? `/leads/${m.id}` : `/clientes/${m.id}`;
}

/**
 * Un aviso por ficha (la misma ficha puede coincidir en email y teléfono):
 * agrupa por entidad+id (o, si no es visible, por entidad+comercial+campo).
 */
export function agruparDuplicados(matches: DedupeMatch[]): Array<DedupeMatch & { campos: DedupeMatch["field"][] }> {
  const out = new Map<string, DedupeMatch & { campos: DedupeMatch["field"][] }>();
  for (const m of matches) {
    const k = m.visible ? `${m.entity}:${m.id}` : `${m.entity}:oculto:${m.assigned_user_id ?? "-"}`;
    const ya = out.get(k);
    if (ya) {
      if (!ya.campos.includes(m.field)) ya.campos.push(m.field);
    } else {
      out.set(k, { ...m, campos: [m.field] });
    }
  }
  return [...out.values()];
}
