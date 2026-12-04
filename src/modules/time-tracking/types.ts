export type PunchKind = "clock_in" | "clock_out" | "break_start" | "break_end";

export interface PunchRow {
  id: string;
  user_id: string;
  punch_kind: PunchKind;
  punched_at: string;
  geo_latitude: number | null;
  geo_longitude: number | null;
  needs_geo_review: boolean;
  is_manual: boolean;
  manual_reason: string | null;
  auto_closed: boolean;
  edited_by_admin: string | null;
  edited_reason: string | null;
}

export interface DayPunch {
  id: string;
  kind: PunchKind;
  at: string;
  needs_geo_review: boolean;
  auto_closed: boolean;
  edited_reason: string | null;
}

export interface ClockExtended {
  /** finished = ya fichó la salida hoy (no se puede reabrir la jornada). */
  status: "working" | "stopped" | "on_break" | "finished";
  since?: string;
  shift?: { starts_at: string; ends_at: string } | null;
  canPunch: boolean;
  reason?: string;
}

export interface AdminPunchRow extends PunchRow {
  user_name: string | null;
}

/** Resultado de un fichaje: éxito con estado fresco, o error de
 *  validación con mensaje legible. Se devuelve en vez de lanzar para
 *  que el mensaje sobreviva la serialización de server action en
 *  producción (Next.js redacta los Error.message por defecto). */
export type PunchResult =
  | { ok: true; state: ClockExtended }
  | { ok: false; error: string };
