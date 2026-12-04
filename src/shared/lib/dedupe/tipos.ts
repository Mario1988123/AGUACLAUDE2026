/** Tipos del anti-duplicados (fuera del fichero "use server"). */

export interface DedupeMatch {
  field: "tax_id" | "email" | "phone";
  entity: "lead" | "customer";
  /** Tipo de titular del registro que ya existe (para la regla persona ↔ empresa). */
  party_kind: "individual" | "company";
  /** Vacío si el usuario no puede ver ese registro (A6, 2026-12-04). */
  id: string;
  /** Vacío si el usuario no puede ver ese registro. */
  display_name: string;
  assigned_user_id: string | null;
  assigned_user_name: string | null;
  /** ¿Puede el usuario abrir esa ficha? Si no, no se le da ni el nombre ni el id. */
  visible: boolean;
}

export interface DedupeInput {
  tax_id?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Excluir esta entidad concreta (ej. al editar el propio registro) */
  exclude?: { entity: "lead" | "customer"; id: string };
}
