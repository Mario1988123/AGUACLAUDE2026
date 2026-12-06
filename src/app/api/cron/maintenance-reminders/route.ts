import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { companiesWithModuleDisabled } from "@/shared/lib/auth/module-guard";
import { sendMaintenanceReminder } from "@/modules/maintenance/enviar-recordatorio";
import { agruparParaConfirmacion } from "@/modules/maintenance/grupo-confirmacion";
import { conDireccionResuelta } from "@/modules/maintenance/grupo-confirmacion-servidor";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { notifyByRoles } from "@/modules/notifications/notifier";
import {
  ESTADOS_SIN_CERRAR,
  KIND_SIN_TECNICO,
  KIND_VENCIDA,
  ROLES_OFICINA_MANT,
  destinoRecordatorio,
  pendientesDeAviso,
  tituloSinTecnico,
  tituloVencida,
} from "@/modules/maintenance/avisos-visitas";
import { inicioDiaMadridUtc } from "@/modules/scheduling/fechas-madrid";
import {
  ESTADOS_AVISO_CONFIRMACION,
  ventanaAvisoConfirmacion,
} from "@/modules/maintenance/aviso-cliente-fecha";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";
import {
  claveDiaMadrid,
  rangoDiaMadridUtc,
  sumarDiasClave,
} from "@/modules/scheduling/fechas-madrid";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Cron diario que busca mantenimientos y envía dos tipos de recordatorios
 * por email al cliente:
 *
 *  1. **14 días antes** — para jobs `scheduled` y `preprogrammed` («Por
 *     confirmar», como los deja la ruta) con técnico y scheduled_at entre
 *     pasado mañana y ahora + 15 d, sin aviso enviado (Mario 2026-12-05: antes
 *     solo `scheduled` y solo [13 d, 15 d], así que una visita movida a menos
 *     de 13 días o «Por confirmar» nunca lo recibía; al cambiar de día se
 *     vacía `customer_reminder_sent_at`). Plantilla `maintenance_confirm_request`.
 *     Permite al cliente confirmar (pasa a `scheduled`), elegir otra fecha o
 *     posponer (vía deep-link público /m/[token]).
 *
 *  2. **Víspera** — para jobs `scheduled` cuyo día natural de Madrid es
 *     MAÑANA. Plantilla `maintenance_day_before`. Permite reconfirmar o
 *     posponer. (Auditoría 2026-10-01, I34: antes era la ventana
 *     [ahora+23 h, ahora+25 h] y, con el cron una vez al día a las 09:00 UTC,
 *     solo avisaba de las visitas de 10:00 a 12:00; una a las 16:00 no recibía
 *     aviso nunca.)
 *
 * Idempotente: cada job tiene `customer_reminder_sent_at` y
 * `customer_day_before_sent_at` que evitan duplicados.
 *
 * Sin técnico asignado NO se escribe al cliente (superauditoría 2026-12-03,
 * I2): en su lugar se avisa a administración y dirección técnica una sola vez
 * por visita. Además, aviso de visitas vencidas sin cerrar (una vez por visita).
 *
 * Auth: header `x-cron-secret` o `Authorization: Bearer CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;

  const tracker = await startCronRun("maintenance-reminders");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const stats = {
    confirm_request: 0,
    day_before: 0,
    errors: 0,
    sin_tecnico_avisadas: 0,
    vencidas_avisadas: 0,
  };
  // Visitas sin técnico que se avisarán a la oficina (de las dos secciones).
  const sinTecnico: Array<{ id: string; company_id: string; scheduled_at: string }> = [];
  // Empresas EN SERVICIO (trial o active): las pausadas y las de baja no
  // generan nada automático (Mario 2026-11-28). Falla cerrado.
  const enServicio = await empresasEnServicio(admin).catch((e) => {
    tracker.error("empresas-en-servicio", e);
    return null;
  });
  if (!enServicio) {
    await tracker.finish({ ok: false, summary: { abortado: MOTIVO_SIN_EMPRESAS } });
    return NextResponse.json({ ok: false, error: MOTIVO_SIN_EMPRESAS }, { status: 500 });
  }
  const EN = idsParaFiltro(enServicio);


  // Empresas que han DESACTIVADO el módulo maintenance: no enviarles
  // recordatorios de visitas (degradación suave del módulo OFF).
  const maintenanceDisabled = await companiesWithModuleDisabled("maintenance");

  // === 1) Recordatorio "confirma tu próxima visita" (14 días antes) ===
  try {
    const { desde, hasta } = ventanaAvisoConfirmacion(new Date());
    const { data: jobs, error: errJobs } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, customer_id, status, scheduled_at, technician_user_id, address_id, customer_equipment_id")
      .in("status", ESTADOS_AVISO_CONFIRMACION as unknown as string[])
      .is("customer_reminder_sent_at", null)
      .gte("scheduled_at", desde)
      .lte("scheduled_at", hasta)
      .in("company_id", EN)
      // Las más próximas primero: si hay más que el tope, mañana salen las demás.
      .order("scheduled_at", { ascending: true })
      .limit(500);
    if (errJobs) throw new Error(errJobs.message);
    // Una sola petición por cliente, dirección y día (Mario, 04-12-2026).
    const candidatas: Array<{
      id: string;
      company_id: string;
      customer_id: string;
      status?: string;
      scheduled_at: string;
      technician_user_id: string | null;
      address_id: string | null;
      customer_equipment_id: string | null;
    }> = [];
    for (const j of (jobs ?? []) as typeof candidatas) {
      if (maintenanceDisabled.has(j.company_id)) continue;
      if (destinoRecordatorio(j) === "oficina_sin_tecnico") {
        // [decide] «Por confirmar» sin técnico: ni al cliente ni aviso nuevo a
        // la oficina (aún se está montando la ruta); solo las confirmadas.
        if (j.status === "scheduled") sinTecnico.push(j);
        continue;
      }
      candidatas.push(j);
    }
    const resueltas = await conDireccionResuelta(admin, candidatas);
    for (const { representante: j, ids } of agruparParaConfirmacion(resueltas)) {
      const sent = await sendMaintenanceReminder(
        admin,
        j,
        "maintenance_confirm_request",
      );
      if (sent.ok) {
        await admin
          .from("maintenance_jobs")
          .update({ customer_reminder_sent_at: new Date().toISOString() })
          .in("id", ids);
        stats.confirm_request++;
      } else {
        stats.errors++;
      }
    }
  } catch (e) {
    tracker.error("confirm-request-14d", e);
  }

  // === 2) Recordatorio víspera (24h antes) ===
  try {
    // Día natural de mañana en Madrid, completo.
    const manana = sumarDiasClave(claveDiaMadrid(new Date()), 1);
    const { desde, hasta } = rangoDiaMadridUtc(manana);
    const { data: jobs, error: errJobs } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, customer_id, scheduled_at, technician_user_id, address_id, customer_equipment_id")
      .eq("status", "scheduled")
      .is("customer_day_before_sent_at", null)
      .gte("scheduled_at", desde)
      .lt("scheduled_at", hasta)
      .in("company_id", EN)
      .limit(500);
    if (errJobs) throw new Error(errJobs.message);
    // Una sola petición por cliente, dirección y día (Mario, 04-12-2026).
    const candidatas: Array<{
      id: string;
      company_id: string;
      customer_id: string;
      scheduled_at: string;
      technician_user_id: string | null;
      address_id: string | null;
      customer_equipment_id: string | null;
    }> = [];
    for (const j of (jobs ?? []) as typeof candidatas) {
      if (maintenanceDisabled.has(j.company_id)) continue;
      if (destinoRecordatorio(j) === "oficina_sin_tecnico") {
        sinTecnico.push(j);
        continue;
      }
      candidatas.push(j);
    }
    const resueltas = await conDireccionResuelta(admin, candidatas);
    for (const { representante: j, ids } of agruparParaConfirmacion(resueltas)) {
      const sent = await sendMaintenanceReminder(
        admin,
        j,
        "maintenance_day_before",
      );
      if (sent.ok) {
        await admin
          .from("maintenance_jobs")
          .update({ customer_day_before_sent_at: new Date().toISOString() })
          .in("id", ids);
        stats.day_before++;
      } else {
        stats.errors++;
      }
    }
  } catch (e) {
    tracker.error("day-before", e);
  }

  // === 3) Visitas a 14 días o mañana SIN técnico → aviso a la oficina ===
  try {
    stats.sin_tecnico_avisadas = await avisarOficinaUnaVez(
      admin,
      KIND_SIN_TECNICO,
      sinTecnico,
      tituloSinTecnico,
      "Asigna un técnico. Al cliente no se le escribe hasta que tenga técnico.",
    );
  } catch (e) {
    tracker.error("sin-tecnico", e);
  }

  // === 4) Visitas vencidas sin cerrar → aviso a la oficina (una vez) ===
  try {
    const hoy = inicioDiaMadridUtc(claveDiaMadrid(new Date()));
    const { data: vencidas, error: errV } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, scheduled_at")
      .in("status", ESTADOS_SIN_CERRAR)
      .lt("scheduled_at", hoy)
      .in("company_id", EN)
      .order("scheduled_at", { ascending: true })
      .limit(500);
    if (errV) throw new Error(errV.message);
    const filas = ((vencidas ?? []) as Array<{ id: string; company_id: string; scheduled_at: string }>)
      .filter((j) => !maintenanceDisabled.has(j.company_id));
    stats.vencidas_avisadas = await avisarOficinaUnaVez(
      admin,
      KIND_VENCIDA,
      filas,
      tituloVencida,
      "Ciérrala, reprográmala o cancélala.",
    );
  } catch (e) {
    tracker.error("vencidas", e);
  }

  await tracker.finish({ summary: stats });
  return NextResponse.json({ ok: true, stats });
}

/**
 * Avisa a administración y dirección técnica de cada visita UNA sola vez: si
 * ya existe una notificación de ese tipo para la visita (de cualquier día), no
 * se repite. Devuelve cuántas visitas se han avisado.
 */
async function avisarOficinaUnaVez(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  kind: string,
  visitas: Array<{ id: string; company_id: string; scheduled_at: string }>,
  titulo: (scheduledAt: string) => string,
  cuerpo: string,
): Promise<number> {
  if (visitas.length === 0) return 0;
  const ids = visitas.map((v) => v.id);
  const ya: Array<string | null> = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("notifications")
      .select("subject_id")
      .eq("kind", kind)
      .in("subject_id", ids.slice(i, i + 100));
    // Sin poder comprobar no se avisa: mejor un aviso de menos que repetidos.
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ subject_id: string | null }>) ya.push(r.subject_id);
  }
  const pendientes = new Set(pendientesDeAviso(ids, ya));
  let n = 0;
  for (const v of visitas) {
    if (!pendientes.has(v.id)) continue;
    pendientes.delete(v.id);
    await notifyByRoles(v.company_id, ROLES_OFICINA_MANT, {
      kind,
      severity: "warning",
      title: titulo(v.scheduled_at),
      body: cuerpo,
      subject_type: "maintenance",
      subject_id: v.id,
      action_url: `/mantenimientos/${v.id}`,
    });
    n++;
  }
  return n;
}
