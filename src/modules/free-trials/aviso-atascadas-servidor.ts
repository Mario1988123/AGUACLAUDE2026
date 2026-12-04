import "server-only";

/**
 * Aviso al admin de las pruebas gratuitas atascadas (Mario 2026-12-04). Lo
 * lanza el cron horario a la hora del resumen diario (8:00 de Madrid). Por
 * empresa: cuenta las atascadas (misma definición que la pantalla), compara con
 * el último aviso (evento de empresa `free_trial.stuck_notified`) y solo avisa
 * si el número cambió o pasó una semana. Cliente admin, filtrado por empresa.
 */
import { avisoDesactivado } from "@/modules/notifications/avisos-desactivados";
import { cargarPruebasAtascadas } from "./atascadas-servidor";
import {
  KIND_EVENTO_ATASCADAS_AVISADAS,
  KIND_PRUEBAS_ATASCADAS,
  URL_PRUEBAS_ATASCADAS,
  textoAvisoAtascadas,
  tocaAvisarAtascadas,
  type UltimoAvisoAtascadas,
} from "./aviso-atascadas";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

async function ultimoAviso(admin: Admin, companyId: string): Promise<UltimoAvisoAtascadas | null> {
  const { data, error } = await admin
    .from("events")
    .select("payload, occurred_at")
    .eq("company_id", companyId)
    .eq("subject_type", "company")
    .eq("subject_id", companyId)
    .eq("kind", KIND_EVENTO_ATASCADAS_AVISADAS)
    .order("occurred_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`events: ${error.message}`);
  const fila = ((data ?? []) as Array<{ payload: { numero?: unknown } | null; occurred_at: string }>)[0];
  if (!fila) return null;
  const numero = Number(fila.payload?.numero);
  return Number.isFinite(numero) ? { numero, fecha: fila.occurred_at } : null;
}

async function adminsActivos(admin: Admin, companyId: string): Promise<string[]> {
  const [{ data: roles, error: eR }, { data: perfiles, error: eP }] = await Promise.all([
    admin
      .from("user_roles")
      .select("user_id")
      .eq("company_id", companyId)
      .eq("role_key", "company_admin")
      .is("revoked_at", null),
    admin.from("user_profiles").select("user_id").eq("company_id", companyId).eq("status", "active"),
  ]);
  if (eR) throw new Error(eR.message);
  if (eP) throw new Error(eP.message);
  const activos = new Set(((perfiles ?? []) as Array<{ user_id: string }>).map((p) => p.user_id));
  return [
    ...new Set(((roles ?? []) as Array<{ user_id: string }>).map((r) => r.user_id).filter((id) => activos.has(id))),
  ];
}

export async function avisarPruebasAtascadas(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<Record<string, number>> {
  const stats = { empresas: 0, avisadas: 0, notificaciones: 0, sin_cambios: 0, errores: 0 };
  const { notify } = await import("@/modules/notifications/notifier");
  for (const companyId of empresas) {
    try {
      if (await avisoDesactivado(admin, companyId, KIND_PRUEBAS_ATASCADAS)) continue;
      stats.empresas++;
      const actual = (await cargarPruebasAtascadas(admin, companyId, ahora)).length;
      const ultimo = await ultimoAviso(admin, companyId);
      if (!tocaAvisarAtascadas(actual, ultimo, ahora)) {
        // Bajó a cero: se apunta para que una subida posterior avise como cambio.
        if (actual === 0 && ultimo && ultimo.numero !== 0) {
          await admin.from("events").insert({
            company_id: companyId,
            subject_type: "company",
            subject_id: companyId,
            kind: KIND_EVENTO_ATASCADAS_AVISADAS,
            payload: { numero: 0, anterior: ultimo.numero, destinatarios: 0 },
            visibility: "system",
          });
        }
        stats.sin_cambios++;
        continue;
      }
      const destinatarios = await adminsActivos(admin, companyId);
      if (destinatarios.length === 0) continue;
      const { title, body } = textoAvisoAtascadas(actual, ultimo?.numero ?? null);
      for (const uid of destinatarios) {
        await notify({
          company_id: companyId,
          recipient_user_id: uid,
          kind: KIND_PRUEBAS_ATASCADAS,
          category: "alert",
          severity: "warning",
          title,
          body,
          subject_type: "user",
          subject_id: uid,
          action_url: URL_PRUEBAS_ATASCADAS,
        });
        stats.notificaciones++;
      }
      const { error } = await admin.from("events").insert({
        company_id: companyId,
        subject_type: "company",
        subject_id: companyId,
        kind: KIND_EVENTO_ATASCADAS_AVISADAS,
        payload: { numero: actual, anterior: ultimo?.numero ?? null, destinatarios: destinatarios.length },
        visibility: "system",
      });
      if (error) throw new Error(`events: ${error.message}`);
      stats.avisadas++;
    } catch (e) {
      stats.errores++;
      console.error("[aviso-atascadas]", companyId, e);
    }
  }
  return stats;
}
