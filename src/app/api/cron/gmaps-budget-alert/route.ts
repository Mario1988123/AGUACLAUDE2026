import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { notifyByRoles } from "@/modules/notifications/notifier";
import { sendViaSmtp } from "@/modules/mailing/smtp";
import { sumarGastoGoogleUsd } from "@/shared/lib/google-maps/gasto";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const FREE_TIER_USD = 200;
const WARN_PCT = 0.8;

/**
 * Cron diario que recorre todas las empresas con gmaps_mode != disabled
 * y envía aviso por email + notificación in-app si:
 *  · current_month_usd >= 80% del free tier ($160 / $200) — aviso amistoso
 *  · current_month_usd >= cap mensual configurado — aviso crítico
 *  · current_day_usd >= cap diario — aviso crítico
 *
 * Idempotente por día: usa company_settings.gmaps_alert_last_sent_day
 * para no spamear al admin con el mismo aviso varias veces el mismo día.
 *
 * Auth: header `x-cron-secret` o `Authorization: Bearer CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;
  // Telemetría (superauditoría 2026-12-03, I6).
  const tracker = await startCronRun("gmaps-budget-alert");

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
  const today = new Date().toISOString().slice(0, 10);
  const stats = {
    scanned: 0,
    warned: 0,
    capped: 0,
    key_broken: 0,
    skipped_already_sent: 0,
  };

  const { data: companies, error: errCompanies } = await admin
    .from("companies")
    .select(
      "id, name, gmaps_mode, gmaps_monthly_cap_usd, gmaps_daily_cap_usd",
    )
    .neq("gmaps_mode", "disabled")
    .in("id", EN);
  if (errCompanies) tracker.error("empresas", errCompanies);

  for (const c of (companies ?? []) as Array<{
    id: string;
    name: string | null;
    gmaps_mode: string;
    gmaps_monthly_cap_usd: number | null;
    gmaps_daily_cap_usd: number | null;
  }>) {
    stats.scanned++;
    const { data: cs } = await admin
      .from("company_settings")
      .select("gmaps_alert_email, gmaps_alert_last_sent_day")
      .eq("company_id", c.id)
      .maybeSingle();
    const alertEmail = (cs as { gmaps_alert_email: string | null } | null)
      ?.gmaps_alert_email;
    const lastSent = (
      cs as { gmaps_alert_last_sent_day: string | null } | null
    )?.gmaps_alert_last_sent_day;
    if (lastSent === today) {
      stats.skipped_already_sent++;
      continue;
    }

    // Sumar consumo mes actual y día actual
    const now = new Date();
    const monthStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      1,
    ).toISOString();
    const dayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).toISOString();
    // Por tramos: un select plano se cortaba en 1000 filas y la alerta no saltaba.
    const monthUsd = await sumarGastoGoogleUsd(admin, c.id, monthStart);
    const dayUsd = await sumarGastoGoogleUsd(admin, c.id, dayStart);

    // ── Salud de la key ────────────────────────────────────────────────
    // Google puede dejar de responder sin que cambie nada del código:
    // facturación suspendida, key regenerada, restricción de referrer nueva.
    // Pasó el 24-ago-2026 y estuvo semanas sin que nadie se enterara, porque
    // la app cae a OpenStreetMap en silencio. Si más de la mitad de las
    // llamadas de las últimas 24 h fallan por algo que NO es "no hay
    // resultados", se avisa con el código real que devuelve Google.
    const dayAgo = new Date(Date.now() - 86400000).toISOString();
    const calls = await fetchAllRows<{
      success: boolean;
      error_code: string | null;
    }>(
      (from, to) =>
        admin
          .from("google_api_usage")
          .select("success, error_code")
          .eq("company_id", c.id)
          .gte("called_at", dayAgo)
          .order("id", { ascending: true })
          .range(from, to),
      { maxRows: 100000, label: "google_api_usage:salud" },
    );
    const broken = calls.filter(
      (r) =>
        !r.success &&
        r.error_code !== null &&
        r.error_code !== "ZERO_RESULTS" &&
        r.error_code !== "no_result",
    );
    const failureCodes = [...new Set(broken.map((r) => r.error_code))].join(", ");
    const keyLooksBroken = calls.length >= 5 && broken.length > calls.length / 2;

    const monthlyCap = Number(c.gmaps_monthly_cap_usd ?? 50);
    const dailyCap = Number(c.gmaps_daily_cap_usd ?? 10);
    const reachedFreeTier = monthUsd >= FREE_TIER_USD * WARN_PCT;
    const reachedCapMonth = monthUsd >= monthlyCap;
    const reachedCapDay = dayUsd >= dailyCap;

    if (!reachedFreeTier && !reachedCapMonth && !reachedCapDay && !keyLooksBroken) continue;

    const severity: "warning" | "error" =
      reachedCapMonth || reachedCapDay || keyLooksBroken ? "error" : "warning";
    let subject: string;
    let body: string;
    if (keyLooksBroken) {
      subject = `[${c.name ?? "Empresa"}] Google Maps no responde`;
      body = `${broken.length} de ${calls.length} llamadas a Google han fallado en las últimas 24 h con: ${failureCodes}. La app está tirando de OpenStreetMap, que no encuentra muchas direcciones españolas. REQUEST_DENIED suele ser facturación suspendida, key regenerada o una restricción de referrer nueva (la key de servidor NO puede tener restricción de referrer); OVER_DAILY_LIMIT es cuota. Revísalo en Google Cloud Console → Facturación y → Credenciales.`;
      stats.key_broken++;
    } else if (reachedCapMonth) {
      subject = `[${c.name ?? "Empresa"}] Google Maps: tope mensual alcanzado`;
      body = `Has llegado al tope mensual de $${monthlyCap} (consumo: $${monthUsd.toFixed(2)}). El módulo Google Maps Tools está cayendo a OpenStreetMap hasta el día 1 del próximo mes. Aumenta el tope o espera.`;
      stats.capped++;
    } else if (reachedCapDay) {
      subject = `[${c.name ?? "Empresa"}] Google Maps: tope diario alcanzado`;
      body = `Has llegado al tope diario de $${dailyCap} (consumo hoy: $${dayUsd.toFixed(2)}). El módulo cae a OpenStreetMap hasta mañana.`;
      stats.capped++;
    } else {
      subject = `[${c.name ?? "Empresa"}] Google Maps: 80% del free tier`;
      body = `Llevas $${monthUsd.toFixed(2)} este mes en Google Maps Platform — has superado el 80% del free tier de Google ($${FREE_TIER_USD}). A partir de $${FREE_TIER_USD} Google empezará a facturar a tu tarjeta. Revisa el dashboard en /configuracion/google-maps.`;
      stats.warned++;
    }

    if (alertEmail) {
      try {
        await sendViaSmtp({
          companyId: c.id,
          senderUserId: null, // sistema
          to: alertEmail,
          subject,
          html: `<p>${body}</p><p><a href="${process.env.NEXT_PUBLIC_APP_URL ?? ""}/configuracion/google-maps">Abrir dashboard</a></p>`,
          text: body,
          sendType: "automated",
          triggerEvent: "gmaps_budget_alert",
        });
      } catch (e) {
        tracker.error(`email ${c.id}`, e);
      }
    }

    try {
      await notifyByRoles(c.id, ["company_admin"], {
        kind: "gmaps.budget_alert",
        severity,
        title: subject,
        body,
        action_url: "/configuracion/google-maps",
      });
    } catch {
      /* no-op */
    }

    // Marcar como enviado hoy (idempotencia)
    try {
      await admin
        .from("company_settings")
        .update({ gmaps_alert_last_sent_day: today })
        .eq("company_id", c.id);
    } catch {
      /* no-op */
    }
  }

  await tracker.finish({ summary: stats });
  return NextResponse.json({ ok: true, stats });
}
