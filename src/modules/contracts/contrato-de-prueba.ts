/**
 * Contratos cuyo equipo YA está en casa del cliente al firmar:
 *
 *  · «prueba»: salen de una prueba gratuita en la que el cliente se queda el
 *    equipo ya instalado («se queda» o «reinstalar», Mario 2026-11-26). Los
 *    enlaza la instalación de la prueba (kind free_trial, completada).
 *  · «previo»: el equipo se instaló antes del contrato y fuera del CRM, y la
 *    oficina lo ha marcado en la ficha del contrato (2026-12-18, ver
 *    equipo-ya-instalado-servidor.ts). Los enlaza una instalación normal ya
 *    completada ANTES de firmar, que solo puede salir de ese camino: las
 *    instalaciones normales nacen al firmar y las manuales exigen contrato
 *    firmado.
 *
 * En los dos casos, al firmar:
 *  - NO se crea otra instalación (ya hay una enlazada);
 *  - NO se reserva stock (la reserva solo se liberaba al completar una
 *    instalación normal, que aquí no hay: quedaba una reserva fantasma);
 *  - el contrato pasa a ACTIVO (antes se quedaba en «firmado» para siempre:
 *    sin cuotas, sin mantenimientos y sin fecha de inicio).
 *
 * Si en la prueba cambió de equipo no aplica: al firmar se crea la
 * instalación normal del nuevo y todo sigue el camino de siempre.
 *
 * Helpers de SERVIDOR con admin client; quien llama ya ha validado el contrato.
 */
import { fechaMadrid } from "@/modules/leads/prueba-lead";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type EquipoYaInstalado = "prueba" | "previo" | null;

/** ¿Qué instalación ya hecha lleva enlazada el contrato (si lleva alguna)? */
export async function tipoEquipoYaInstalado(
  admin: Admin,
  companyId: string,
  contractId: string,
): Promise<EquipoYaInstalado> {
  const { data, error } = await admin
    .from("installations")
    .select("kind")
    .eq("company_id", companyId)
    .eq("contract_id", contractId)
    .in("kind", ["free_trial", "normal"])
    .eq("status", "completed")
    .is("deleted_at", null);
  if (error) return null;
  const kinds = ((data ?? []) as Array<{ kind: string }>).map((r) => r.kind);
  if (kinds.includes("free_trial")) return "prueba";
  if (kinds.includes("normal")) return "previo";
  return null;
}

/** ¿El contrato lleva enlazada una instalación ya hecha (prueba o equipo previo)? */
export async function equipoYaInstalado(
  admin: Admin,
  companyId: string,
  contractId: string,
): Promise<boolean> {
  return (await tipoEquipoYaInstalado(admin, companyId, contractId)) !== null;
}

/**
 * Activa el contrato recién firmado si su equipo ya estaba instalado.
 * Idempotente: solo toca contratos en «firmado».
 *
 *  · prueba: activo con inicio de servicio el día de la firma (lo de siempre).
 *  · previo: respeta la fecha de inicio si la oficina ya la había puesto; si
 *    no, la del día de la firma. Si esa fecha es futura, lo activa el cron
 *    diario (activacion-al-instalar). Si el contrato quedó en «pendiente de
 *    datos» (IBAN provisional), solo deja escrita la fecha: al pasar a
 *    «firmado» lo activa activarContratoSiYaInstalado.
 */
export async function activarContratoYaInstalado(
  admin: Admin,
  companyId: string,
  contractId: string,
  actorId: string | null,
): Promise<boolean> {
  try {
    const tipo = await tipoEquipoYaInstalado(admin, companyId, contractId);
    if (!tipo) return false;
    const hoy = fechaMadrid(new Date());

    let inicio = hoy;
    if (tipo === "previo") {
      const { data: c } = await admin
        .from("contracts")
        .select("status, service_start_date")
        .eq("id", contractId)
        .eq("company_id", companyId)
        .maybeSingle();
      const fila = c as { status: string; service_start_date: string | null } | null;
      if (!fila) return false;
      inicio = fila.service_start_date ? fila.service_start_date.slice(0, 10) : hoy;
      if (fila.status !== "signed" || inicio > hoy) {
        // Sin activar todavía: deja la fecha escrita para quien active después.
        if (!fila.service_start_date) {
          await admin
            .from("contracts")
            .update({ service_start_date: inicio })
            .eq("id", contractId)
            .eq("company_id", companyId)
            .is("service_start_date", null);
        }
        return false;
      }
    }

    const { data } = await admin
      .from("contracts")
      .update({ status: "active", service_start_date: inicio })
      .eq("id", contractId)
      .eq("company_id", companyId)
      .eq("status", "signed")
      .select("id");
    if (!data?.length) return false;
    let mantenimientos = 0;
    try {
      const { autoScheduleMaintenanceForContract } = await import(
        "@/modules/maintenance/auto-schedule"
      );
      mantenimientos = (await autoScheduleMaintenanceForContract(contractId)) ?? 0;
    } catch (e) {
      console.error("[contratoYaInstalado] mantenimientos:", e);
    }
    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "contract",
      subject_id: contractId,
      kind: "contract.activated",
      payload: {
        motivo:
          tipo === "prueba"
            ? "equipo de prueba gratuita ya instalado"
            : "equipo instalado antes del contrato",
        service_start_date: inicio,
        maintenance_jobs_scheduled: mantenimientos,
      },
      actor_user_id: actorId,
    });
    return true;
  } catch (e) {
    console.error("[contratoYaInstalado] activar:", e);
    return false;
  }
}
