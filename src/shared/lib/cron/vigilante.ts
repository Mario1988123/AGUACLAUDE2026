import { createAdminClient } from "@/shared/lib/supabase/admin";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import vercelConfig from "../../../../vercel.json";
import {
  ESPERA_ENTRE_AVISOS_MS,
  VENTANA_REVISION_MS,
  huellaAvisoCron,
  prefijoHuellaCron,
  jobDeRuta,
  problemasDeCron,
  type FilaCronRun,
  type ProblemaCron,
} from "./vigilante-logica";

/**
 * Avisos de fallo de crons al superadmin (superauditoría 2026-12-03, I6).
 *
 * Canal: `error_reports` (panel /superadmin/errores y tarjeta de la portada
 * del superadmin). El superadmin no pertenece a ninguna empresa y
 * `notifications.company_id` es obligatorio, así que la campana no sirve. No
 * hay correo: el correo sale por el SMTP de cada empresa y la plataforma no
 * tiene remitente propio verificado.
 *
 * Una sola vez por cron y día: si ya hay un aviso de ese cron de las últimas
 * 20 h, no se repite (huella `cron:<job>:<día de Madrid>`).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export async function avisarSuperadminCron(
  job: string,
  mensaje: string,
  detalle: Record<string, unknown> = {},
  ahora: Date = new Date(),
  admin: Admin = createAdminClient(),
): Promise<boolean> {
  const huella = huellaAvisoCron(job, claveDiaMadrid(ahora));
  const { data: ya, error: errYa } = await admin
    .from("error_reports")
    .select("id")
    .like("fingerprint", `${prefijoHuellaCron(job)}%`)
    .gte("created_at", new Date(ahora.getTime() - ESPERA_ENTRE_AVISOS_MS).toISOString())
    .limit(1);
  if (errYa) throw new Error(errYa.message);
  if (((ya ?? []) as unknown[]).length > 0) return false;
  const { error } = await admin.from("error_reports").insert({
    company_id: null,
    reported_by: null,
    route: `/api/cron/${job}`,
    severity: "high",
    // La tabla solo admite 'manual' o 'auto_toast'; el origen real va en el
    // payload y en la huella.
    source: "manual",
    status: "new",
    message: `Cron «${job}»: ${mensaje}`.slice(0, 1000),
    technical_payload: { origen: "vigilante-crons", job, ...detalle },
    fingerprint: huella,
    occurrences: 1,
    last_seen_at: ahora.toISOString(),
  });
  if (error) throw new Error(error.message);
  return true;
}

/** Crons registrados en vercel.json: [{ job, horario }]. */
export function cronsEsperados(): Array<{ job: string; horario: string }> {
  const crons = ((vercelConfig as { crons?: Array<{ path: string; schedule: string }> }).crons ?? []);
  return crons.map((c) => ({ job: jobDeRuta(c.path), horario: c.schedule }));
}

/**
 * Revisa todos los crons de vercel.json contra `cron_runs` y avisa al
 * superadmin de lo que falle. Lo llama el cron horario.
 */
export async function revisarCrons(
  ahora: Date = new Date(),
): Promise<{ revisados: number; problemas: ProblemaCron[]; avisados: number; errores: string[] }> {
  const admin = createAdminClient() as Admin;
  const problemas: ProblemaCron[] = [];
  const errores: string[] = [];
  const crons = cronsEsperados();
  const desde = new Date(ahora.getTime() - VENTANA_REVISION_MS).toISOString();

  for (const c of crons) {
    try {
      const { data: ult, error: e1 } = await admin
        .from("cron_runs")
        .select("job, started_at, ended_at, ok, errors_count")
        .eq("job", c.job)
        .order("started_at", { ascending: false })
        .limit(1);
      if (e1) throw new Error(e1.message);
      const { data: rec, error: e2 } = await admin
        .from("cron_runs")
        .select("job, started_at, ended_at, ok, errors_count")
        .eq("job", c.job)
        .gte("started_at", desde)
        .order("started_at", { ascending: false })
        .limit(500);
      if (e2) throw new Error(e2.message);
      problemas.push(
        ...problemasDeCron({
          job: c.job,
          horario: c.horario,
          ahora,
          ultimaFila: ((ult ?? []) as FilaCronRun[])[0] ?? null,
          recientes: (rec ?? []) as FilaCronRun[],
        }),
      );
    } catch (e) {
      errores.push(`${c.job}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Un aviso por cron (y día): se juntan sus problemas en un solo mensaje.
  const porJob = new Map<string, ProblemaCron[]>();
  for (const p of problemas) porJob.set(p.job, [...(porJob.get(p.job) ?? []), p]);
  let avisados = 0;
  for (const [job, lista] of porJob) {
    try {
      const tipos = Array.from(new Set(lista.map((p) => p.tipo)));
      const resumen = tipos
        .map((t) =>
          t === "sin_ejecutar" ? "no se ha ejecutado en su horario" : t === "sin_fin" ? "se quedó sin terminar" : "terminó con errores",
        )
        .join(", ");
      const ok = await avisarSuperadminCron(
        job,
        resumen,
        { problemas: lista.slice(0, 20) },
        ahora,
        admin,
      );
      if (ok) avisados++;
    } catch (e) {
      errores.push(`aviso ${job}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { revisados: crons.length, problemas, avisados, errores };
}
