import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";
import {
  KIND_CLIENTE_EN_RIESGO,
  agruparCambios,
  enTramos,
  entraEnRiesgo,
  evaluarRiesgo,
  nombreDeCliente,
  type SenalesRiesgo,
} from "@/modules/customers/riesgo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Cron de CLIENTES EN RIESGO (customers.churn_score).
 *
 * Desde 2026-12-04 (investigación D3, Mario 03-12) la puntuación sale de
 * señales reales (src/modules/customers/riesgo.ts): retirada pedida, cobro en
 * mano vencido, quejas e incidencias abiertas, mantenimiento vencido sin hacer
 * y fin de permanencia en ≤ 60 días. La fórmula antigua (inactividad, cobro
 * rechazado, contrato cancelado) se ha retirado.
 *
 *  - Lee cada tabla UNA vez (paginando) y calcula en memoria.
 *  - Solo actualiza los clientes cuya puntuación cambia, agrupados por valor.
 *  - Cliente que ENTRA en riesgo → aviso al comercial dueño (customers.
 *    assigned_user_id), como `event` (sin push: el cron va de madrugada). El
 *    resumen diario de las 8:00 se lo cuenta con push. Como mucho un aviso por
 *    cliente cada 30 días aunque entre y salga del riesgo.
 *
 * Programado en vercel.json a las 03:00 UTC.
 */

const PRESUPUESTO_MS = 240_000;
const DIAS_SIN_REPETIR_AVISO = 30;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

interface FilaCliente {
  id: string;
  company_id: string;
  churn_score: number | null;
  assigned_user_id: string | null;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;

  const tracker = await startCronRun("churn");
  const admin: Admin = createAdminClient();
  const stats = {
    customers: 0,
    en_riesgo: 0,
    changed: 0,
    updated: 0,
    update_errors: 0,
    entran_en_riesgo: 0,
    avisos_comercial: 0,
    cut_by_time: false,
  };

  const enServicio = await empresasEnServicio(admin).catch((e) => {
    tracker.error("empresas-en-servicio", e);
    return null;
  });
  if (!enServicio) {
    await tracker.finish({ ok: false, summary: { abortado: MOTIVO_SIN_EMPRESAS } });
    return NextResponse.json({ ok: false, error: MOTIVO_SIN_EMPRESAS }, { status: 500 });
  }
  const EN = idsParaFiltro(enServicio);

  try {
    const ahora = new Date();
    let fallo: string | null = null;
    const clientes = await fetchAllRows<FilaCliente>(
      async (a, b) => {
        const r = await admin
          .from("customers")
          .select("id, company_id, churn_score, assigned_user_id")
          .is("deleted_at", null)
          .in("company_id", EN)
          .order("id")
          .range(a, b);
        if (r.error) fallo = r.error.message ?? "error";
        return r;
      },
      { label: "churn:customers", maxRows: 200_000 },
    );
    if (fallo) throw new Error(`customers: ${fallo}`);

    const { cargarSenalesRiesgo } = await import("@/modules/customers/riesgo-servidor");
    const senales = await cargarSenalesRiesgo(admin, EN, ahora);
    const puntos = new Map<string, number>();
    for (const [id, s] of senales) puntos.set(id, evaluarRiesgo(s.senales).puntos);
    const puntuacion = (id: string) => puntos.get(id) ?? 0;

    stats.customers = clientes.length;
    stats.en_riesgo = clientes.filter((c) => entraEnRiesgo(null, puntuacion(c.id))).length;
    const nuevos = clientes.filter((c) => entraEnRiesgo(c.churn_score, puntuacion(c.id)));
    stats.entran_en_riesgo = nuevos.length;

    const grupos = agruparCambios(clientes, puntuacion);
    const calculadoEn = ahora.toISOString();
    fuera: for (const [score, ids] of grupos) {
      stats.changed += ids.length;
      // 100 uuids por tramo ≈ 3,7 KB de URL: holgado para PostgREST.
      for (const tramo of enTramos(ids, 100)) {
        if (Date.now() - tracker.startedAt > PRESUPUESTO_MS) {
          stats.cut_by_time = true;
          break fuera;
        }
        const { error } = await admin
          .from("customers")
          .update({ churn_score: score, churn_score_at: calculadoEn })
          .in("company_id", EN)
          .in("id", tramo);
        if (error) {
          stats.update_errors += tramo.length;
          tracker.error("churn-update", new Error(error.message));
        } else {
          stats.updated += tramo.length;
        }
      }
    }

    // Avisos al comercial de los que ENTRAN en riesgo (si el guardado no se
    // cortó: si no, mañana volverían a «entrar» y se avisaría dos veces).
    if (!stats.cut_by_time && stats.update_errors === 0) {
      try {
        stats.avisos_comercial = await avisarEntradasEnRiesgo(
          admin,
          EN,
          nuevos.filter((c) => !!c.assigned_user_id),
          senales,
          ahora,
        );
      } catch (e) {
        tracker.error("churn-avisos", e);
      }
    }
  } catch (e) {
    tracker.error("churn", e);
  }

  await tracker.finish({ summary: stats });
  return NextResponse.json({ ok: tracker.errors.length === 0, stats });
}

async function avisarEntradasEnRiesgo(
  admin: Admin,
  empresas: string[],
  nuevos: FilaCliente[],
  senales: Map<string, { company_id: string; senales: SenalesRiesgo }>,
  ahora: Date,
): Promise<number> {
  if (nuevos.length === 0) return 0;
  const desde = new Date(ahora.getTime() - DIAS_SIN_REPETIR_AVISO * 86_400_000).toISOString();
  const ya = new Set<string>();
  const nombres = new Map<string, string>();
  for (const tramo of enTramos(nuevos.map((c) => c.id), 150)) {
    const [{ data: prev, error }, { data: cli }] = await Promise.all([
      admin
        .from("notifications")
        .select("subject_id")
        .eq("kind", KIND_CLIENTE_EN_RIESGO)
        .in("company_id", empresas)
        .in("subject_id", tramo)
        .gte("created_at", desde),
      admin
        .from("customers")
        .select("id, party_kind, legal_name, trade_name, first_name, last_name")
        .in("company_id", empresas)
        .in("id", tramo),
    ]);
    // Si no se puede saber si ya se avisó, no se avisa.
    if (error) throw new Error(error.message);
    for (const r of (prev ?? []) as Array<{ subject_id: string }>) ya.add(r.subject_id);
    for (const c of (cli ?? []) as Array<{ id: string; party_kind?: string | null; legal_name?: string | null; trade_name?: string | null; first_name?: string | null; last_name?: string | null }>) nombres.set(c.id, nombreDeCliente(c));
  }
  const { notify } = await import("@/modules/notifications/notifier");
  let n = 0;
  for (const c of nuevos) {
    if (ya.has(c.id) || !c.assigned_user_id) continue;
    const ev = evaluarRiesgo(senales.get(c.id)!.senales);
    await notify({
      company_id: c.company_id,
      recipient_user_id: c.assigned_user_id,
      kind: KIND_CLIENTE_EN_RIESGO,
      // De madrugada no se manda push: el resumen de las 8:00 lo cuenta.
      category: "event",
      severity: ev.nivel === "alto" ? "error" : "warning",
      title: `Cliente en riesgo · ${nombres.get(c.id) ?? "Cliente"}`,
      body: `${ev.motivos.join(" · ")}. Llámale o crea una tarea desde Clientes en riesgo.`,
      subject_type: "customer",
      subject_id: c.id,
      action_url: `/clientes/${c.id}`,
    });
    n++;
  }
  return n;
}
