import "server-only";

import { claveGrupoConfirmacion } from "./grupo-confirmacion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

type VisitaBruta = {
  id: string;
  customer_id: string;
  scheduled_at: string;
  address_id?: string | null;
  customer_equipment_id?: string | null;
};

/**
 * Resuelve la dirección de cada visita: la suya o, si no tiene, la de su
 * equipo (null = principal del cliente). Una consulta para todos los equipos.
 */
export async function conDireccionResuelta<T extends VisitaBruta>(
  admin: Admin,
  visitas: T[],
): Promise<Array<T & { direccion_id: string | null }>> {
  const equipos = [
    ...new Set(
      visitas.filter((v) => !v.address_id && v.customer_equipment_id).map((v) => v.customer_equipment_id as string),
    ),
  ];
  const dirEquipo = new Map<string, string | null>();
  for (let i = 0; i < equipos.length; i += 150) {
    const { data } = await admin
      .from("customer_equipment")
      .select("id, address_id")
      .in("id", equipos.slice(i, i + 150));
    for (const e of (data ?? []) as Array<{ id: string; address_id: string | null }>) {
      dirEquipo.set(e.id, e.address_id);
    }
  }
  return visitas.map((v) => ({
    ...v,
    direccion_id: v.address_id ?? (v.customer_equipment_id ? dirEquipo.get(v.customer_equipment_id) ?? null : null),
  }));
}

/**
 * Otras visitas pendientes del mismo cliente, misma dirección y mismo día que
 * `jobId` (sin incluirla). Para que la respuesta del cliente valga para todas.
 */
export async function visitasHermanas(admin: Admin, jobId: string): Promise<string[]> {
  const { data: base } = await admin
    .from("maintenance_jobs")
    .select("id, company_id, customer_id, scheduled_at, address_id, customer_equipment_id")
    .eq("id", jobId)
    .maybeSingle();
  const b = base as (VisitaBruta & { company_id: string }) | null;
  if (!b?.scheduled_at) return [];

  const dia = new Date(b.scheduled_at);
  const desde = new Date(dia.getTime() - 36 * 3600_000).toISOString();
  const hasta = new Date(dia.getTime() + 36 * 3600_000).toISOString();
  const { data: otras } = await admin
    .from("maintenance_jobs")
    .select("id, customer_id, scheduled_at, address_id, customer_equipment_id")
    .eq("company_id", b.company_id)
    .eq("customer_id", b.customer_id)
    .in("status", ["preprogrammed", "scheduled"])
    .neq("id", jobId)
    .gte("scheduled_at", desde)
    .lte("scheduled_at", hasta);
  const candidatas = ((otras ?? []) as VisitaBruta[]).filter((o) => o.scheduled_at);
  if (candidatas.length === 0) return [];

  const [baseResuelta, ...resueltas] = await conDireccionResuelta(admin, [b, ...candidatas]);
  const clave = claveGrupoConfirmacion(baseResuelta!);
  return resueltas.filter((r) => claveGrupoConfirmacion(r) === clave).map((r) => r.id);
}
