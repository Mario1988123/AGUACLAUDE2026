import type { ProposalStatus } from "./schemas";

export interface ProposalListItem {
  id: string;
  reference_code: string | null;
  status: ProposalStatus;
  customer_id: string | null;
  lead_id: string | null;
  customer_or_lead_name: string;
  total_cash_cents: number | null;
  validity_until: string | null;
  created_at: string;
  version_number: number;
  /** Resumen de productos para identificar la propuesta de un vistazo. */
  product_summary?: string | null;
  /** Plan elegido para mostrar cuota o total al contado. */
  chosen_plan_type?: "cash" | "rental" | "renting" | "financing" | null;
  /** Cuota mensual del plan elegido (si rental/renting). */
  monthly_cents?: number | null;
  /** Duración en meses del plan. */
  duration_months?: number | null;
  /** true si esta propuesta ya tiene un contrato generado (no borrado). */
  has_contract?: boolean;
}

export interface ProposalDetail extends ProposalListItem {
  parent_proposal_id: string | null;
  superseded_at: string | null;
  sent_at: string | null;
  accepted_at: string | null;
  rejected_at: string | null;
  rejected_reason: string | null;
  monthly_renting_min_cents: number | null;
  monthly_renting_max_cents: number | null;
  monthly_rental_cents: number | null;
  chosen_plan_type: "cash" | "rental" | "renting" | "financing" | null;
  chosen_duration_months: number | null;
  notes: string | null;
  internal_notes: string | null;
}

export interface ProposalItem {
  id: string;
  proposal_id: string;
  product_id: string;
  product_name_snapshot: string;
  quantity: number;
  unit_price_cash_cents: number | null;
  notes: string | null;
  // Configuración por línea (migración 20260503340000_proposal_overhaul)
  installation_included?: boolean;
  installation_price_cents?: number | null;
  maintenance_included?: boolean;
  maintenance_until_date?: string | null;
  /** Incluido sin fecha de fin (alquiler, 20261218100000). */
  maintenance_indefinido?: boolean;
  maintenance_price_cents?: number | null;
  maintenance_periodicity_months?: number | null;
  deposit_cents?: number | null;
  charge_first_payment_now?: boolean;
  /** Pack: id del equipo principal del que esta línea es un extra (20260703200000). */
  parent_item_id?: string | null;
  /** Pack: rol de la línea si cuelga de otra (20261127100000). */
  pack_role?: "extra" | "complemento" | null;
}
