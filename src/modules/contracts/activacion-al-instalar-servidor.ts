import "server-only";

/**
 * Activación del contrato al cerrar su instalación y al promoverlo de
 * `pending_data` a `signed` (auditoría 2026-12-03, I2 e I3).
 *
 * I2: una instalación puede cerrarse con el contrato en `pending_data` (IBAN
 * provisional). Entonces se escribe service_start_date (la misma regla de
 * fecha de siempre) SIN activarlo. Cuando se promueve a `signed`, si ya tiene
 * una instalación completada y la fecha ya llegó, se activa y se programan
 * los mantenimientos como al activarse hoy; si la fecha es futura, lo activa
 * el cron diario (que solo mira contratos `signed`).
 *
 * I3: en contratos con varias instalaciones (reparto «por dirección» o
 * mantenimiento por máquina) la PRIMERA instalación que cierra fija la fecha
 * y activa. Antes se decidía leyendo las otras instalaciones: si dos cerraban
 * a la vez, cada una veía a la otra completada y ninguna activaba. Ahora se
 * decide con un UPDATE condicional (`service_start_date is null`): solo una
 * llamada lo gana. En los contratos de siempre (una instalación) todo sigue
 * igual que hoy: la fecha se escribe sin condición.
 */

import { hayOtraInstalacionCompletada } from "./instalaciones-por-direccion";
import { instalacionesDelContrato } from "./instalaciones-por-direccion-servidor";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type InicioAlCerrar = {
  /** Esta llamada escribió service_start_date. */
  escrito: boolean;
  /** El contrato quedó `active` con esta llamada (hay que programar mantenimientos). */
  activado: boolean;
};

const ACTIVABLE = ["signed", "active"];

async function escribir(
  admin: Db,
  p: { contractId: string; companyId: string; startIso: string; activarYa: boolean; condicional: boolean },
): Promise<InicioAlCerrar> {
  const actualizar = (cambios: Record<string, unknown>, estados: string[]) => {
    let q = admin
      .from("contracts")
      .update(cambios)
      .eq("id", p.contractId)
      .eq("company_id", p.companyId)
      .in("status", estados);
    if (p.condicional) q = q.is("service_start_date", null);
    return q.select("id, status");
  };

  if (p.activarYa) {
    const { data, error } = await actualizar({ service_start_date: p.startIso, status: "active" }, ACTIVABLE);
    if (error) console.error("[activacion-al-instalar] activar:", error.message);
    const filas = (data ?? []) as Array<{ status: string }>;
    if (filas.length > 0) return { escrito: true, activado: filas.some((f) => f.status === "active") };
  }
  // Fecha futura (cualquier estado vivo) o contrato en pending_data: solo la
  // fecha, sin tocar el estado. pending_data se activará al promoverlo.
  const estados = p.activarYa ? ["pending_data"] : ["pending_data", ...ACTIVABLE];
  const { data, error } = await actualizar({ service_start_date: p.startIso }, estados);
  if (error) console.error("[activacion-al-instalar] fecha:", error.message);
  return { escrito: ((data ?? []) as unknown[]).length > 0, activado: false };
}

/**
 * Escribe la fecha de inicio (y activa si toca) al cerrar una instalación.
 * `varias` = el contrato puede tener varias instalaciones con guarda
 * (por_direccion / por_maquina): solo la primera que cierre escribe.
 */
export async function escribirInicioAlCerrarInstalacion(
  admin: Db,
  p: {
    contractId: string;
    companyId: string;
    installationId: string;
    startIso: string;
    activarYa: boolean;
    varias: boolean;
  },
): Promise<InicioAlCerrar> {
  const base = {
    contractId: p.contractId,
    companyId: p.companyId,
    startIso: p.startIso,
    activarYa: p.activarYa,
  };
  if (!p.varias) return escribir(admin, { ...base, condicional: false });

  const r = await escribir(admin, { ...base, condicional: true });
  if (r.escrito) return r;
  // Nadie lo ganó con la fecha vacía. Si OTRA instalación ya está
  // completada, fue ella quien fijó la fecha y activó: esta no toca nada.
  // Si no hay ninguna (fecha puesta por otra vía), lo de siempre.
  const filas = await instalacionesDelContrato(admin, p.contractId);
  if (!filas || hayOtraInstalacionCompletada(filas, p.installationId)) return r;
  return escribir(admin, { ...base, condicional: false });
}

/**
 * Tras pasar un contrato de pending_data a signed: si ya tiene una
 * instalación normal completada y su service_start_date ya llegó (día de
 * Madrid `hoyIso`), lo activa (UPDATE condicional sobre `signed`) y programa
 * sus mantenimientos, como al activarse al cerrar la instalación. Fecha
 * futura o sin fecha → no hace nada (lo activa el cron diario o el cierre de
 * la instalación). Devuelve true si lo activó esta llamada.
 */
export async function activarContratoSiYaInstalado(
  admin: Db,
  p: { contractId: string; companyId: string; hoyIso: string; actorUserId: string | null },
): Promise<boolean> {
  const { data: c, error } = await admin
    .from("contracts")
    .select("status, service_start_date")
    .eq("id", p.contractId)
    .eq("company_id", p.companyId)
    .maybeSingle();
  if (error || !c) return false;
  const fila = c as { status: string; service_start_date: string | null };
  if (fila.status !== "signed" || !fila.service_start_date) return false;
  if (fila.service_start_date.slice(0, 10) > p.hoyIso) return false;

  const { data: inst, error: iErr } = await admin
    .from("installations")
    .select("id")
    .eq("contract_id", p.contractId)
    .eq("company_id", p.companyId)
    .eq("kind", "normal")
    .eq("status", "completed")
    .is("deleted_at", null)
    .limit(1);
  if (iErr || ((inst ?? []) as unknown[]).length === 0) return false;

  const { data: upd, error: uErr } = await admin
    .from("contracts")
    .update({ status: "active" })
    .eq("id", p.contractId)
    .eq("company_id", p.companyId)
    .eq("status", "signed")
    .select("id");
  if (uErr || ((upd ?? []) as unknown[]).length === 0) return false;

  try {
    const { autoScheduleMaintenanceForContract } = await import("@/modules/maintenance/auto-schedule");
    await autoScheduleMaintenanceForContract(p.contractId);
  } catch (e) {
    console.error("[activacion-al-instalar] mantenimientos:", e);
  }
  try {
    await admin.from("events").insert({
      company_id: p.companyId,
      subject_type: "contract",
      subject_id: p.contractId,
      kind: "contract.activated",
      payload: { auto: true, by_promotion: true },
      actor_user_id: p.actorUserId,
    });
  } catch {
    /* fail-soft */
  }
  return true;
}
