import { type NextRequest, NextResponse } from "next/server";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { MOTIVO_SIN_EMPRESAS, empresasEnServicio } from "@/shared/lib/empresas/en-servicio";
import { processGeocodeBacklog } from "@/modules/addresses/geocode-backlog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Cola nocturna de geocodificación (A5, 2026-12-04): direcciones sin
 * coordenadas → CartoCiudad (y Nominatim de respaldo), por lotes y con
 * presupuesto de tiempo. Solo empresas en servicio. Reglas en
 * src/modules/addresses/geocodificacion-logica.ts.
 *
 * Auth: header `x-cron-secret` o `Authorization: Bearer CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;
  const tracker = await startCronRun("geocodificar");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const enServicio = await empresasEnServicio(admin).catch((e) => {
    tracker.error("empresas-en-servicio", e);
    return null;
  });
  if (!enServicio) {
    await tracker.finish({ ok: false, summary: { abortado: MOTIVO_SIN_EMPRESAS } });
    return NextResponse.json({ ok: false, error: MOTIVO_SIN_EMPRESAS }, { status: 500 });
  }

  // Vercel corta a los 300 s: se deja de coger direcciones a los 240 s.
  const PRESUPUESTO_MS = 240_000;
  let cortado = false;
  const parar = () => {
    if (Date.now() - tracker.startedAt <= PRESUPUESTO_MS) return false;
    cortado = true;
    return true;
  };

  let resumen: Record<string, unknown> = {};
  try {
    const r = await processGeocodeBacklog({ enServicio, parar });
    resumen = { ...r, cortado_por_tiempo: cortado };
  } catch (e) {
    tracker.error("geocode-backlog", e);
  }
  await tracker.finish({ summary: resumen });
  return NextResponse.json({ ok: tracker.errors.length === 0, ...resumen });
}
