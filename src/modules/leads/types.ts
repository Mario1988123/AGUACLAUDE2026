import type { LEAD_ORIGIN, LEAD_POTENTIAL, LEAD_STATUS } from "./schemas";

export type LeadStatus = (typeof LEAD_STATUS)[number];
export type LeadOrigin = (typeof LEAD_ORIGIN)[number];
export type LeadPotential = (typeof LEAD_POTENTIAL)[number];
export type PartyKind = "individual" | "company";

export interface LeadListItem {
  id: string;
  party_kind: PartyKind;
  /** Solo aplica si party_kind=company. Usado para elegir precio empresa/IVA. */
  is_autonomo?: boolean;
  display_name: string;
  /** Razón social literal (puede no coincidir con display_name si tiene trade_name) */
  legal_name: string | null;
  /** Si es empresa: nombre del contacto (first_name + last_name) bajo el nombre comercial */
  contact_name: string | null;
  email: string | null;
  phone_primary: string | null;
  status: LeadStatus;
  origin: LeadOrigin;
  /** Origen propio de la empresa (lead_origenes). Si lo hay, origin = 'other'. */
  origen_id?: string | null;
  potential: LeadPotential;
  assigned_user_id: string | null;
  created_at: string;
  days_since_created: number;
  tags: string[];
  /** Dirección principal si está cargada */
  address_street: string | null;
  address_city: string | null;
  address_province: string | null;
  address_lat: number | null;
  address_lng: number | null;
  /** true si el lead tiene al menos 1 propuesta asociada (no eliminada) */
  has_proposals?: boolean;
  /**
   * true si el lead tiene una prueba gratuita ACTIVA = instalada (Mario
   * 2026-11-26). Borrador y agendada no cuentan: van en has_pending_trial.
   */
  has_active_trial?: boolean;
  /** true si tiene una prueba en borrador o agendada y ninguna instalada. */
  has_pending_trial?: boolean;
  /** Prueba que se enseña en el chip (la instalada si la hay). */
  trial_id?: string | null;
  /** Días que le quedan a la prueba instalada (installed_at + duración). */
  trial_days_left?: number | null;
  /**
   * true si el lead tiene alguna incidencia ABIERTA (sin resolver) en una
   * de sus pruebas gratuitas. Pinta un badge rojo "🚨 Incidencia" para
   * que el responsable lo vea sin tener que abrir la ficha.
   */
  has_open_incident?: boolean;
  /** Bloqueado: la oficina rechazó su alta a distancia (Mario 2026-12-05). */
  bloqueado?: boolean;
}

export interface LeadDetail extends Omit<LeadListItem, "display_name" | "days_since_created"> {
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
  phone_company: string | null;
  tax_id: string | null;
  created_by?: string | null;
  notes: string | null;
  origin_tmk_user_id: string | null;
  converted_to_customer_id: string | null;
  lost_reason: string | null;
  updated_at: string;
}
