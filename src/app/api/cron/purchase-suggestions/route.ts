import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { recomputeSuggestionsForCompany } from "@/modules/warehouses/purchase-suggestions-actions";
import { empresasConAvisosStockApagados } from "@/modules/notifications/avisos-desactivados";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Cron diario a las 06:00 (vercel.json). Para cada empresa con módulo
 * warehouses activo, recalcula sugerencias de pedido en base a stock_min
 * de los productos. Notifica una vez por empresa si hay sugerencias.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;
  // Telemetría (superauditoría 2026-12-03, I6).
  const tracker = await startCronRun("purchase-suggestions");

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

  // Empresas con warehouses activo (o sin registro → asumir activo)
  const { data: cms, error: errCms } = await admin
    .from("company_modules")
    .select("company_id")
    .eq("module_key", "warehouses")
    .eq("is_active", true)
    .in("company_id", EN);
  if (errCms) tracker.error("modulos", errCms);

  // Empresas que apagaron los avisos de stock (Configuración → Notificaciones,
  // Mario 2026-11-26): ni se recalculan sugerencias ni se avisa.
  const offAvisosStock = await empresasConAvisosStockApagados(admin);
  const companyIds = ((cms ?? []) as Array<{ company_id: string }>)
    .map((c) => c.company_id)
    .filter((id) => !offAvisosStock.has(id));

  let totalCreated = 0;
  const perCompany: Array<{ company_id: string; created: number }> = [];

  for (const companyId of companyIds) {
    try {
      const r = await recomputeSuggestionsForCompany(companyId);
      perCompany.push({ company_id: companyId, created: r.created });
      totalCreated += r.created;

      // Si se generaron sugerencias nuevas, notificar a admins/dir técnicos
      if (r.created > 0) {
        const { data: admins } = await admin
          .from("user_roles")
          .select("user_id")
          .eq("company_id", companyId)
          .in("role_key", ["company_admin", "technical_director"])
          .is("revoked_at", null);
        for (const a of ((admins ?? []) as Array<{ user_id: string }>)) {
          try {
            await admin.from("notifications").insert({
              company_id: companyId,
              recipient_user_id: a.user_id,
              kind: "warehouse.purchase_suggestion",
              severity: "info",
              title: "Sugerencias de pedido pendientes",
              body: `${r.created} producto${r.created === 1 ? "" : "s"} bajo mínimo. Revisa /almacenes/sugerencias.`,
            });
          } catch {
            /* fail-soft */
          }
        }
      }
    } catch (e) {
      tracker.error(`empresa ${companyId}`, e);
    }
  }

  await tracker.finish({ summary: { companies: companyIds.length, total_created: totalCreated } });
  return NextResponse.json({
    ok: true,
    stats: { companies: companyIds.length, total_created: totalCreated, per_company: perCompany },
    ranAt: new Date().toISOString(),
  });
}
