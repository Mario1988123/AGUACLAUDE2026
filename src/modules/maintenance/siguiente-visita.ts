import "server-only";

// Sin "use server": función interna que llama el cierre del mantenimiento con
// el admin client. Como server action quedaría invocable desde el navegador
// con cualquier id.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { equipoSinMantenimientoPropio } from "./auto-schedule";
import {
  ESTADOS_VIVOS,
  KINDS_QUE_ENCADENAN,
  decidirSiguienteVisita,
  fechaSiguienteVisita,
  periodicidadSiguiente,
  type MotivoNoEncadena,
} from "./siguiente-visita-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type ResultadoSiguienteVisita =
  | { creada: true; id: string | null; fecha: string }
  | { creada: false; motivo: MotivoNoEncadena | "lectura" };

/**
 * Tras cerrar la visita `jobId`, programa la siguiente revisión del equipo si
 * no tiene contrato (ver reglas en `siguiente-visita-logica.ts`). Queda como
 * `preprogrammed` (por confirmar), sin técnico: la oficina la confirma y la
 * asigna, como las de la serie.
 *
 * Idempotente: el cierre solo llega aquí una vez (compare-and-set sobre el
 * estado) y, además, si el equipo ya tiene otra visita viva no se crea nada.
 * Si alguna lectura falla no se crea nada (mejor una visita de menos que dos).
 */
export async function programarSiguienteVisitaTrasCierre(
  companyId: string,
  jobId: string,
  cierre: Date,
): Promise<ResultadoSiguienteVisita> {
  const a = createAdminClient() as Admin;

  const { data: job, error: errJob } = await a
    .from("maintenance_jobs")
    .select("id, kind, status, contract_id, customer_id, customer_equipment_id")
    .eq("id", jobId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (errJob || !job) return { creada: false, motivo: "lectura" };
  const j = job as {
    kind: string | null;
    status: string | null;
    contract_id: string | null;
    customer_id: string | null;
    customer_equipment_id: string | null;
  };
  if (j.status !== "completed") return { creada: false, motivo: "lectura" };
  // Salidas rápidas sin más lecturas.
  if (!j.kind || !KINDS_QUE_ENCADENAN.has(j.kind)) return { creada: false, motivo: "tipo" };
  if (j.contract_id) return { creada: false, motivo: "contrato" };
  if (!j.customer_equipment_id || !j.customer_id) return { creada: false, motivo: "sin_equipo" };

  const { data: eq, error: errEq } = await a
    .from("customer_equipment")
    .select("id, is_active, installation_id, mant_periodicidad_meses, mant_incluido_contrato")
    .eq("id", j.customer_equipment_id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (errEq || !eq) return { creada: false, motivo: "lectura" };
  const e = eq as {
    is_active: boolean | null;
    installation_id: string | null;
    mant_periodicidad_meses: number | null;
    mant_incluido_contrato: boolean | null;
  };

  const { data: cli, error: errCli } = await a
    .from("customers")
    .select("is_active")
    .eq("id", j.customer_id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (errCli || !cli) return { creada: false, motivo: "lectura" };

  let contratoEquipo: { status: string | null; maintenance_included: boolean | null } | null = null;
  if (e.installation_id) {
    const { data: inst, error: errInst } = await a
      .from("installations")
      .select("contract_id")
      .eq("id", e.installation_id)
      .maybeSingle();
    if (errInst) return { creada: false, motivo: "lectura" };
    const contractId = (inst as { contract_id: string | null } | null)?.contract_id ?? null;
    if (contractId) {
      const { data: ct, error: errCt } = await a
        .from("contracts")
        .select("status, maintenance_included")
        .eq("id", contractId)
        .maybeSingle();
      if (errCt) return { creada: false, motivo: "lectura" };
      contratoEquipo = (ct as typeof contratoEquipo) ?? null;
    }
  }

  const { count, error: errVivas } = await a
    .from("maintenance_jobs")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .eq("customer_equipment_id", j.customer_equipment_id)
    .in("status", [...ESTADOS_VIVOS])
    .neq("id", jobId);
  if (errVivas) return { creada: false, motivo: "lectura" };

  const decision = decidirSiguienteVisita({
    kind: j.kind,
    contratoVisita: j.contract_id,
    equipoId: j.customer_equipment_id,
    equipoActivo: e.is_active !== false,
    clienteActivo: (cli as { is_active: boolean | null }).is_active !== false,
    sinMantenimientoPropio: await equipoSinMantenimientoPropio(companyId, j.customer_equipment_id),
    mantEnContrato: e.mant_incluido_contrato === true,
    contratoEquipo,
    visitasVivas: count ?? 0,
  });
  if (!decision.crear) return { creada: false, motivo: decision.motivo };

  const fecha = fechaSiguienteVisita(cierre, periodicidadSiguiente(e.mant_periodicidad_meses));
  const { data: ins, error: errIns } = await a
    .from("maintenance_jobs")
    .insert({
      company_id: companyId,
      customer_id: j.customer_id,
      customer_equipment_id: j.customer_equipment_id,
      kind: "contracted",
      status: "preprogrammed",
      scheduled_at: fecha.toISOString(),
      original_scheduled_at: fecha.toISOString(),
      is_charged: false,
      notes: "Siguiente revisión programada al cerrar la anterior (por confirmar).",
    })
    .select("id")
    .maybeSingle();
  if (errIns) throw new Error(errIns.message);
  return {
    creada: true,
    id: (ins as { id: string } | null)?.id ?? null,
    fecha: fecha.toISOString(),
  };
}
