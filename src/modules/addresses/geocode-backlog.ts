import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): geocodifica direcciones de
// todas las empresas. Solo lo llama el cron nocturno /api/cron/geocodificar.

import { idsParaFiltro, type EmpresasEnServicio } from "@/shared/lib/empresas/en-servicio";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { resolverDireccionAction } from "@/shared/lib/geocoding/actions";
import {
  DIAS_PRIORIDAD_VISITA,
  LOTE_NOCHE,
  cambiosTrasIntento,
  esGeocodificable,
  filtroPendientes,
  priorizarLote,
  type DireccionPendiente,
  type ResultadoIntento,
} from "./geocodificacion-logica";

/**
 * Cola nocturna de direcciones sin coordenadas (A5, 2026-12-04).
 *
 * Antes: Nominatim por texto libre, 30 por noche, dentro del cron diario, y
 * tres fallos seguidos de la MISMA dirección (la cola siempre cogía las
 * mismas 30). Ahora: el mismo motor que el alta (`resolverDireccionAction`:
 * CartoCiudad → Nominatim; sin sesión no usa Google, así que no gasta cuota),
 * y cada dirección se intenta como mucho dos veces con una semana de
 * separación. Desde el 2026-12-04 también se guardan los resultados
 * aproximados (centro de calle o de pueblo) marcados en `geo_precision`; las
 * exactas mandan (reglas en geocodificacion-logica.ts). Para dentro del
 * presupuesto de tiempo.
 */
export async function processGeocodeBacklog(
  opciones: {
    maxBatch?: number;
    enServicio?: EmpresasEnServicio;
    /** Devuelve true cuando hay que parar (presupuesto del cron agotado). */
    parar?: () => boolean;
    ahora?: Date;
  } = {},
): Promise<{
  processed: number;
  succeeded: number;
  approximate: number;
  failed: number;
  exhausted: number;
  errors: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const ahora = opciones.ahora ?? new Date();
  const maxBatch = Math.max(1, Math.min(opciones.maxBatch ?? LOTE_NOCHE, 500));

  const columnas =
    "id, street, street_number, postal_code, city, province, geo_source, geo_retries, geo_intentado_at, latitude, geo_precision";
  let consulta = admin
    .from("addresses")
    .select(columnas)
    .is("deleted_at", null)
    .not("street", "is", null)
    .or(filtroPendientes(ahora));
  if (opciones.enServicio) consulta = consulta.in("company_id", idsParaFiltro(opciones.enServicio));
  const { data: rows, error } = await consulta
    .order("geo_intentado_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })
    .limit(maxBatch);
  if (error) throw new Error(`addresses: ${error.message}`);

  // Prioridad (rutas de mantenimiento, diseño §6.4): direcciones con una
  // visita pendiente en los próximos 90 días van delante. Si falla, se sigue
  // con el orden de siempre.
  let prioritarias: DireccionPendiente[] = [];
  try {
    prioritarias = await direccionesConVisitaProxima(admin, ahora, maxBatch, columnas, opciones.enServicio);
  } catch (e) {
    console.error("[geocode-backlog] prioridad por visita:", e instanceof Error ? e.message : e);
  }
  const lote = priorizarLote(prioritarias, (rows ?? []) as DireccionPendiente[], maxBatch);

  const stats = { processed: 0, succeeded: 0, approximate: 0, failed: 0, exhausted: 0, errors: 0 };
  for (const r of lote) {
    if (opciones.parar?.()) break;
    stats.processed += 1;
    let resultado: ResultadoIntento = { tipo: "nada" };
    if (esGeocodificable(r)) {
      try {
        const res = await resolverDireccionAction({
          calle: r.street ?? "",
          numero: r.street_number,
          cp: r.postal_code,
          poblacion: r.city ?? "",
          provincia: r.province,
        });
        if (res.ok && res.exacta && typeof res.lat === "number" && typeof res.lng === "number") {
          resultado = { tipo: "exacta", lat: res.lat, lng: res.lng };
        } else if (res.ok) {
          resultado = {
            tipo: "aproximada",
            precision: res.precision ?? (res.nombreEnMapa ? "calle" : "municipio"),
            ...(typeof res.lat === "number" && typeof res.lng === "number" ? { lat: res.lat, lng: res.lng } : {}),
          };
        }
      } catch (e) {
        // Fallo de red o del servicio: no se cuenta como intento.
        console.error("[geocode-backlog]", r.id, e instanceof Error ? e.message : e);
        stats.errors += 1;
        continue;
      }
    }
    const cambios = cambiosTrasIntento(r, resultado, new Date());
    const { error: eUpd } = await admin.from("addresses").update(cambios).eq("id", r.id);
    if (eUpd) {
      console.error("[geocode-backlog] update", r.id, eUpd.message);
      stats.errors += 1;
      continue;
    }
    if (resultado.tipo === "exacta") stats.succeeded += 1;
    else if (resultado.tipo === "aproximada" && "latitude" in cambios) stats.approximate += 1;
    else if (cambios.geo_source === "none") stats.exhausted += 1;
    else stats.failed += 1;
    // Nominatim pide 1 petición por segundo (resolverDireccion cae a él si
    // CartoCiudad no encuentra el portal).
    await new Promise((res) => setTimeout(res, 1100));
  }
  return stats;
}

/**
 * Direcciones pendientes de geocodificar con una visita de mantenimiento
 * abierta en los próximos DIAS_PRIORIDAD_VISITA días: la de la visita y, si
 * no tiene, las del cliente. Mismo filtro de pendientes que la cola normal.
 */
async function direccionesConVisitaProxima(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  ahora: Date,
  max: number,
  columnas: string,
  enServicio?: EmpresasEnServicio,
): Promise<DireccionPendiente[]> {
  const hasta = new Date(ahora.getTime() + DIAS_PRIORIDAD_VISITA * 86400000).toISOString();
  const visitas = await fetchAllRows<{ id: string; address_id: string | null; customer_id: string | null }>(
    (from, to) => {
      let q = admin
        .from("maintenance_jobs")
        .select("id, address_id, customer_id")
        .in("status", ["preprogrammed", "scheduled", "needs_callback"])
        .gte("scheduled_at", ahora.toISOString())
        .lt("scheduled_at", hasta);
      if (enServicio) q = q.in("company_id", idsParaFiltro(enServicio));
      return q.order("scheduled_at", { ascending: true }).order("id").range(from, to);
    },
    { label: "geocode-backlog:visitas-proximas" },
  );
  const dirIds = [...new Set(visitas.map((v) => v.address_id).filter((x): x is string => !!x))];
  const cliIds = [...new Set(visitas.filter((v) => !v.address_id && v.customer_id).map((v) => v.customer_id!))];
  const out: DireccionPendiente[] = [];
  const leer = async (campo: "id" | "customer_id", ids: string[]) => {
    for (let i = 0; i < ids.length && out.length < max; i += 200) {
      const { data, error } = await admin
        .from("addresses")
        .select(columnas)
        .in(campo, ids.slice(i, i + 200))
        .is("deleted_at", null)
        .not("street", "is", null)
        .or(filtroPendientes(ahora))
        .order("id")
        .limit(max);
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as DireccionPendiente[]));
    }
  };
  await leer("id", dirIds);
  await leer("customer_id", cliIds);
  return out;
}
