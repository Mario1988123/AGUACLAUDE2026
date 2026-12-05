import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Endpoint de autocierre de fichajes olvidados.
 *
 * REGISTRADO en vercel.json con `"15 * * * *"` (cada hora, minuto 15) desde
 * que el proyecto está en plan Vercel Pro (2026-08-28). Antes no lo estaba
 * porque Hobby sólo permite 2 crons y una ejecución diaria.
 *
 * El cron /api/cron/daily sigue llamando a autoclose_stale_punches como red
 * de seguridad: es idempotente (sólo cierra fichajes abiertos y vencidos),
 * así que ejecutarlo dos veces no duplica nada.
 *
 * También puede invocarse manualmente o desde un scheduler externo:
 *   GET https://aguaclaude2026.vercel.app/api/cron/hourly
 *   Headers: x-cron-secret: <CRON_SECRET>
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;

  const tracker = await startCronRun("hourly");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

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

  let punchesClosed = 0;
  let notifiedUsers = 0;
  try {
    const { data, error } = await admin.rpc("autoclose_stale_punches");
    if (error) throw new Error(error.message);
    punchesClosed = Number(data) || 0;
  } catch (e) {
    tracker.error("autoclose", e);
  }

  // Notificar a los trabajadores con fichajes autocerrados (auditoría
  // 2026-10-01, C8). Antes se buscaba `punched_at >= ahora − 1 h`, pero la
  // función solo cierra cuando ya han pasado 2 h desde el fin de jornada y
  // pone `punched_at` = fin de jornada: nunca encontraba nada. Ahora se miran
  // los autocierres de los últimos 3 días que aún no tienen su aviso
  // (dedupe por subject_id = id del fichaje), así que también se recuperan
  // los que una ejecución anterior no llegó a notificar.
  try {
    const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const { data: closed, error } = await admin
      .from("time_punches")
      .select("id, user_id, company_id, punched_at")
      .eq("auto_closed", true)
      .gte("punched_at", since)
      .in("company_id", EN)
      .limit(500);
    if (error) throw new Error(error.message);
    type Row = { id: string; user_id: string; company_id: string; punched_at: string };
    const rows = (closed ?? []) as Row[];
    if (rows.length > 0) {
      const { data: ya } = await admin
        .from("notifications")
        .select("subject_id")
        .eq("kind", "time_tracking.autoclose")
        .in(
          "subject_id",
          rows.map((r) => r.id),
        );
      const avisados = new Set(
        ((ya ?? []) as Array<{ subject_id: string | null }>).map((n) => n.subject_id),
      );
      for (const r of rows) {
        if (avisados.has(r.id)) continue;
        const hora = new Date(r.punched_at).toLocaleString("es-ES", {
          timeZone: "Europe/Madrid",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
        const { error: errIns } = await admin.from("notifications").insert({
          company_id: r.company_id,
          recipient_user_id: r.user_id,
          kind: "time_tracking.autoclose",
          category: "alert",
          severity: "warning",
          title: "Fichaje cerrado automáticamente",
          body: `El sistema cerró tu fichaje a las ${hora}. Si la hora no es correcta, pide una corrección desde /fichajes.`,
          subject_type: "time_punch",
          subject_id: r.id,
          action_url: "/fichajes",
        });
        if (errIns) tracker.error("autoclose-notify", new Error(errIns.message));
        else notifiedUsers++;
      }
    }
  } catch (e) {
    tracker.error("autoclose-notify-outer", e);
  }

  // VeriFactu vía Verifacti: consultar los registros que siguen "Pendiente"
  // (Verifacti los procesa en ~1 min). Sin empresas activas no hace nada.
  let verifactiConsultados = 0;
  try {
    const { actualizarEstadosPendientesVerifacti } = await import(
      "@/modules/invoices/external-providers/verifacti-envio"
    );
    const r = await actualizarEstadosPendientesVerifacti(admin);
    verifactiConsultados = r.consultados;
  } catch (e) {
    tracker.error("verifacti-estados", e);
  }

  // Carga sugerida de la tarde (2026-11-25): una vez al día, a las 16:xx de
  // Madrid, SOLO para los técnicos que cargan por la tarde y la tienen
  // activada en «Mi furgoneta». Idempotente: si ya tienen orden abierta para
  // mañana, no se crea otra.
  let cargaTarde: Record<string, unknown> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { generarSugerenciasDeLaTarde, HORA_SUGERENCIA_TARDE } = await import(
      "@/modules/warehouses/auto-loading"
    );
    if (madridParts(new Date()).hour === HORA_SUGERENCIA_TARDE) {
      cargaTarde = await generarSugerenciasDeLaTarde(enServicio);
    }
  } catch (e) {
    tracker.error("carga-sugerida-tarde", e);
  }

  // Recordatorio de carga de furgoneta (fase 0, 2026-12-02): a las 7:00 lo
  // de hoy y, de 14:00 a 20:00, lo de mañana en cuanto el técnico cierra su
  // última tarea. Solo avisa; una vez por técnico, día y tipo.
  let recordatorioCarga: Record<string, number> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { recordatoriosCargaFurgoneta } = await import("@/modules/warehouses/recordatorio-carga");
    recordatorioCarga = await recordatoriosCargaFurgoneta(enServicio, madridParts(new Date()).hour);
  } catch (e) {
    tracker.error("recordatorio-carga", e);
  }

  // Avisos de pruebas gratuitas (2026-11-26): una vez al día, a las 9:00 de
  // Madrid, para que el push no llegue de noche (el diario va a las 23:00).
  let avisosPruebas: Record<string, number> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { avisosDiariosPruebas, HORA_AVISOS_PRUEBAS } = await import(
      "@/modules/free-trials/avisos-diarios"
    );
    if (madridParts(new Date()).hour === HORA_AVISOS_PRUEBAS) {
      avisosPruebas = await avisosDiariosPruebas(admin, enServicio.ids);
    }
  } catch (e) {
    tracker.error("avisos-pruebas", e);
  }

  // Resumen diario por rol (investigación 2026-12-03, D1): a las 8:00 de
  // Madrid, una notificación con push por usuario activo con lo suyo de hoy.
  // Idempotente: uno por usuario y día.
  let resumenDiario: Record<string, number> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { HORA_RESUMEN_DIARIO } = await import("@/modules/notifications/resumen-diario");
    if (madridParts(new Date()).hour === HORA_RESUMEN_DIARIO) {
      const { enviarResumenesDiarios } = await import("@/modules/notifications/resumen-diario-servidor");
      resumenDiario = await enviarResumenesDiarios(admin, EN);
    }
  } catch (e) {
    tracker.error("resumen-diario", e);
  }

  // Pruebas gratuitas atascadas (Mario 2026-12-04): a la misma hora, aviso al
  // admin con el número y enlace a /pruebas-gratuitas/atascadas. Solo si el
  // número cambió desde el último aviso o pasó una semana.
  let avisoAtascadas: Record<string, number> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { HORA_RESUMEN_DIARIO } = await import("@/modules/notifications/resumen-diario");
    if (madridParts(new Date()).hour === HORA_RESUMEN_DIARIO) {
      const { avisarPruebasAtascadas } = await import("@/modules/free-trials/aviso-atascadas-servidor");
      avisoAtascadas = await avisarPruebasAtascadas(admin, enServicio.ids);
    }
  } catch (e) {
    tracker.error("aviso-atascadas", e);
  }

  // Firma a distancia (fases 1 y 2, 2026-12-05): caducados, recordatorios a
  // los días 2 y 5 (de 10 a 19 h) y sellado pendiente de los firmados.
  let firmaRemota: Record<string, unknown> | null = null;
  try {
    const { madridParts } = await import("@/shared/lib/format-date");
    const { tareasFirmaRemota } = await import("@/modules/firma-remota/cron-servidor");
    const r = await tareasFirmaRemota(admin, EN, madridParts(new Date()).hour);
    firmaRemota = {
      caducados: r.caducados,
      recordatorios: r.recordatorios,
      sellados: r.sellados,
      sellos_tiempo: r.sellosTiempo,
    };
    for (const err of r.errores) tracker.error("firma-remota", new Error(err));
  } catch (e) {
    tracker.error("firma-remota", e);
  }

  // Vigilante de crons (superauditoría 2026-12-03, I6): compara cron_runs con
  // los horarios de vercel.json y avisa al superadmin de los que no se han
  // ejecutado, se quedaron sin terminar o terminaron con errores.
  let vigilante: Record<string, unknown> | null = null;
  try {
    const { revisarCrons } = await import("@/shared/lib/cron/vigilante");
    const r = await revisarCrons();
    vigilante = { revisados: r.revisados, problemas: r.problemas.length, avisados: r.avisados };
    for (const err of r.errores) tracker.error("vigilante", new Error(err));
  } catch (e) {
    tracker.error("vigilante", e);
  }

  const stats = {
    vigilante,
    firma_remota: firmaRemota,
    resumen_diario: resumenDiario,
    aviso_atascadas: avisoAtascadas,
    avisos_pruebas: avisosPruebas,
    punches_closed: punchesClosed,
    notified_users: notifiedUsers,
    verifacti_consultados: verifactiConsultados,
    carga_sugerida_tarde: cargaTarde,
    recordatorio_carga: recordatorioCarga,
  };
  await tracker.finish({ summary: stats });
  return NextResponse.json({
    ok: true,
    stats,
    ranAt: new Date().toISOString(),
  });
}
