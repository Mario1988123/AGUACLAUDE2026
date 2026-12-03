import "server-only";

/**
 * Varias direcciones (fase 14, bloque B): lo que toca la BD. La lógica pura
 * está en `instalaciones-por-direccion.ts`.
 *
 * TODO es aditivo y fail-soft: ante cualquier duda (interruptor apagado,
 * columna sin migrar, error de lectura) no se hace nada y el flujo de siempre
 * sigue igual que hoy.
 */

import { leerOrigenPack, relinkCopiedItems } from "@/shared/lib/packs/link-items";
import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { multiDireccionDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { ordenarDirecciones, type DireccionLite } from "@/modules/installations/direccion-instalacion";
import {
  creaVariasInstalaciones,
  gruposDeInstalacion,
  hayOtraInstalacionCompletada,
  leerRepartoInstalacion,
  lineasConUnidadesPendientes,
  quedaOtraInstalacionAbierta,
  sinDireccionesAjenas,
  type InstalacionDeContrato,
  type RepartoInstalacion,
} from "./instalaciones-por-direccion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * Dirección principal del cliente con la regla única de la instalación
 * clásica (`ordenarDirecciones`: la marcada y, si no hay, la más antigua;
 * auditoría 2026-12-03 M4).
 */
async function direccionPrincipal(admin: Db, companyId: string, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const { data, error } = await admin
    .from("addresses")
    .select("id, is_primary, street, created_at")
    .eq("customer_id", customerId)
    .eq("company_id", companyId)
    .is("deleted_at", null);
  if (error) throw new Error(`direcciones: ${error.message}`);
  return ordenarDirecciones((data ?? []) as DireccionLite[])[0]?.id ?? null;
}

/**
 * Direcciones de las líneas que son del cliente y de la empresa y siguen
 * vivas. Lanza si falla la lectura (el reparto lo trata como «no se hace»).
 */
async function direccionesValidas(
  admin: Db,
  companyId: string,
  customerId: string | null,
  lineas: Array<{ installation_address_id: string | null }>,
): Promise<Set<string>> {
  const ids = Array.from(new Set(lineas.map((l) => l.installation_address_id).filter(Boolean))) as string[];
  if (ids.length === 0 || !customerId) return new Set();
  const { data, error } = await admin
    .from("addresses")
    .select("id")
    .in("id", ids)
    .eq("customer_id", customerId)
    .eq("company_id", companyId)
    .is("deleted_at", null);
  if (error) throw new Error(`direcciones de las líneas: ${error.message}`);
  return new Set(((data ?? []) as Array<{ id: string }>).map((d) => d.id));
}

/**
 * `contracts.reparto_instalacion` en una lectura aparte (la columna puede no
 * existir todavía): ante error, 'una' = lo de siempre.
 */
export async function leerRepartoDeContrato(admin: Db, contractId: string): Promise<RepartoInstalacion> {
  try {
    const { data, error } = await admin
      .from("contracts")
      .select("reparto_instalacion")
      .eq("id", contractId)
      .maybeSingle();
    if (error) return "una";
    return leerRepartoInstalacion((data as { reparto_instalacion?: unknown } | null)?.reparto_instalacion);
  } catch {
    return "una";
  }
}

type LineaContrato = {
  id: string;
  product_id: string;
  quantity: number;
  display_order: number | null;
  notes: string | null;
  installation_address_id: string | null;
  parent_item_id?: string | null;
};

/** Minutos tras los que una marca de «creando instalaciones» se da por muerta. */
const MINUTOS_MARCA = 5;

type Reclamo = "ganada" | "ocupada" | "sin_marca";

/**
 * Cerrojo de la creación (sustituye al índice único
 * uniq_inst_normal_contrato_direccion, que se quita para poder dividir
 * instalaciones): UPDATE condicional de contracts.instalaciones_reparto_at.
 * Solo una llamada concurrente lo gana. "sin_marca" = la columna aún no
 * existe (migración 20261202120000 sin aplicar) o la escritura falló: se
 * sigue sin cerrojo (con la migración anterior, el índice único sigue ahí).
 */
async function reclamarReparto(admin: Db, contractId: string, companyId: string): Promise<Reclamo> {
  try {
    const ahora = new Date();
    const limite = new Date(ahora.getTime() - MINUTOS_MARCA * 60_000).toISOString();
    const { data, error } = await admin
      .from("contracts")
      .update({ instalaciones_reparto_at: ahora.toISOString() })
      .eq("id", contractId)
      .eq("company_id", companyId)
      .or(`instalaciones_reparto_at.is.null,instalaciones_reparto_at.lt."${limite}"`)
      .select("id");
    if (error) return "sin_marca";
    return ((data ?? []) as unknown[]).length > 0 ? "ganada" : "ocupada";
  } catch {
    return "sin_marca";
  }
}

async function soltarReparto(admin: Db, contractId: string, companyId: string): Promise<void> {
  try {
    await admin
      .from("contracts")
      .update({ instalaciones_reparto_at: null })
      .eq("id", contractId)
      .eq("company_id", companyId);
  } catch {
    /* fail-soft: caduca sola a los MINUTOS_MARCA */
  }
}

/** Datos de programación para «Generar instalación» (botón manual). */
export type ProgramacionInstalacion = {
  scheduled_at?: string | null;
  installer_user_id?: string | null;
  source_warehouse_id?: string | null;
};

export type ResultadoReparto = {
  /** true = el contrato es «por dirección» y este camino se encarga; false = lo de siempre. */
  manejado: boolean;
  /** Instalaciones creadas en esta llamada (vacío si ya estaba todo o si otra llamada lo está creando). */
  creadas: string[];
  /** Otra llamada tiene el cerrojo y está creando ahora mismo. */
  ocupado?: boolean;
};

/**
 * Núcleo del reparto «una instalación por dirección». Crea, para cada
 * dirección, UNA instalación con las líneas del contrato que todavía no están
 * en ninguna instalación viva (el pack no se parte). Así:
 * - al firmar, crea las de todas las direcciones;
 * - un reintento no duplica nada (todas las líneas ya están cubiertas);
 * - con instalaciones divididas (varias por dirección), sus líneas siguen
 *   cubiertas y tampoco se duplica;
 * - «Generar instalación» crea solo las de las líneas que se quedaron sin
 *   instalación.
 * Una instalación de esa dirección que se quedó SIN líneas (fallo a medias)
 * se reutiliza en vez de crear otra.
 */
async function repartirInstalaciones(
  admin: Db,
  opts: {
    contractId: string;
    companyId: string;
    actorUserId: string | null;
    customerId: string | null;
    modo: "firma" | "manual";
    programacion?: ProgramacionInstalacion;
  },
): Promise<ResultadoReparto> {
  const no: ResultadoReparto = { manejado: false, creadas: [] };
  const { contractId, companyId, actorUserId, modo } = opts;
  if (!(await multiDireccionDeEmpresa(admin, companyId))) return no;

  const { data: c, error: cErr } = await admin
    .from("contracts")
    .select("reparto_instalacion, customer_id")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (cErr || !c) return no;
  const fila = c as { reparto_instalacion?: unknown; customer_id: string | null };
  const reparto = leerRepartoInstalacion(fila.reparto_instalacion);
  if (reparto !== "por_direccion") return no;
  const customerId = opts.customerId ?? fila.customer_id ?? null;

  const { data: items, error: iErr } = await admin
    .from("contract_items")
    .select("id, product_id, quantity, display_order, notes, installation_address_id")
    .eq("contract_id", contractId);
  if (iErr) return no;
  const origen = await leerOrigenPack(admin, "contract_items", "contract_id", contractId);
  const padreDe = new Map((origen ?? []).map((o) => [o.id, o.parent_item_id]));
  const leidas = ((items ?? []) as LineaContrato[]).map((l) => ({ ...l, parent_item_id: padreDe.get(l.id) ?? null }));
  if (leidas.length === 0) return no;
  // La dirección de cada línea se copia a la instalación solo si es del
  // cliente y de la empresa (auditoría 2026-12-03, M1).
  const lineas = sinDireccionesAjenas(leidas, await direccionesValidas(admin, companyId, customerId, leidas));

  const principal = await direccionPrincipal(admin, companyId, customerId);
  const grupos = gruposDeInstalacion(lineas, principal);
  if (!creaVariasInstalaciones(reparto, grupos.length)) return no;

  // Cerrojo ANTES de leer lo que ya existe: quien llegue después lee lo que
  // dejó el anterior y no duplica.
  const reclamo = await reclamarReparto(admin, contractId, companyId);
  if (reclamo === "ocupada") return { manejado: true, creadas: [], ocupado: true };

  const creadas: string[] = [];
  try {
    // Instalaciones normales vivas que ya tenga el contrato.
    const { data: prev, error: pErr } = await admin
      .from("installations")
      .select("id, address_id, status")
      .eq("contract_id", contractId)
      .eq("kind", "normal")
      .is("deleted_at", null);
    if (pErr) return no;
    const previas = ((prev ?? []) as Array<{ id: string; address_id: string | null; status: string }>).filter(
      (p) => p.status !== "cancelled",
    );
    // Al firmar: si ya hay instalaciones que no son de este reparto (p. ej. la
    // única de siempre, sin dirección), no se toca nada (lo de siempre).
    const direccionesGrupo = new Set(grupos.map((g) => g.addressId ?? ""));
    if (modo === "firma" && previas.some((p) => !direccionesGrupo.has(p.address_id ?? ""))) return no;

    // Unidades ya cubiertas por alguna instalación viva (por display_order,
    // sumando cantidades: auditoría 2026-12-03 I4).
    const ordenesPorInst = new Map<string, Array<{ display_order: number | null; quantity: number | null }>>();
    if (previas.length > 0) {
      const { data: ii, error: iiErr } = await admin
        .from("installation_items")
        .select("installation_id, display_order, quantity")
        .in(
          "installation_id",
          previas.map((p) => p.id),
        );
      if (iiErr) throw new Error(`líneas de las instalaciones: ${iiErr.message}`);
      for (const r of (ii ?? []) as Array<{
        installation_id: string;
        display_order: number | null;
        quantity: number | null;
      }>) {
        const l = ordenesPorInst.get(r.installation_id) ?? [];
        l.push({ display_order: r.display_order, quantity: r.quantity });
        ordenesPorInst.set(r.installation_id, l);
      }
    }
    // Línea → unidades que faltan (solo las que tienen alguna pendiente).
    const pendientes = new Map(
      lineasConUnidadesPendientes(lineas, Array.from(ordenesPorInst.values()).flat()).map((l) => [l.id, l.quantity]),
    );
    const prog = opts.programacion ?? {};
    const reutilizadas = new Set<string>();

    for (const g of grupos) {
      const suyas = g.lineas
        .filter((l) => pendientes.has(l.id))
        .map((l) => ({ ...l, quantity: pendientes.get(l.id) ?? l.quantity }));
      if (suyas.length === 0) continue;

      // ¿Una instalación de esta dirección que se quedó sin líneas?
      let instId =
        previas.find(
          (p) =>
            (p.address_id ?? "") === (g.addressId ?? "") &&
            !ordenesPorInst.has(p.id) &&
            !reutilizadas.has(p.id),
        )?.id ?? null;
      if (instId) {
        reutilizadas.add(instId);
      } else {
        const referenceCode = await siguienteReferencia(admin, companyId, "installations", "I");
        const ins = await admin
          .from("installations")
          .insert({
            company_id: companyId,
            kind: "normal",
            status: prog.scheduled_at ? "scheduled" : "unscheduled",
            scheduled_at: prog.scheduled_at || null,
            ...(prog.installer_user_id
              ? {
                  installer_user_id: prog.installer_user_id,
                  assigned_at: new Date().toISOString(),
                  assigned_by: actorUserId,
                }
              : {}),
            ...(prog.source_warehouse_id ? { source_warehouse_id: prog.source_warehouse_id } : {}),
            contract_id: contractId,
            customer_id: customerId,
            address_id: g.addressId,
            reference_code: referenceCode,
            created_by: actorUserId,
          })
          .select("id")
          .single();
        if (ins.error) {
          console.error("[instalaciones-por-direccion] insert:", ins.error.message);
          continue;
        }
        instId = (ins.data as { id: string }).id;
      }
      creadas.push(instId);

      const insIt = await admin
        .from("installation_items")
        .insert(
          suyas.map((l) => ({
            installation_id: instId,
            company_id: companyId,
            product_id: l.product_id,
            quantity: l.quantity,
            display_order: l.display_order,
            notes: l.notes,
          })),
        )
        .select("id, display_order");
      if (insIt.error) {
        console.error("[instalaciones-por-direccion] installation_items:", insIt.error.message);
        try {
          await admin.from("events").insert({
            company_id: companyId,
            subject_type: "installation",
            subject_id: instId,
            kind: "installation.items_missing",
            payload: { reason: "insert failed", error: insIt.error.message, por_direccion: true },
            actor_user_id: actorUserId,
          });
        } catch {
          /* fail-soft */
        }
        continue;
      }
      // Pack: relinkCopiedItems tolera subconjuntos (salta lo que no encuentra).
      if (origen) {
        await relinkCopiedItems(
          admin,
          "installation_items",
          companyId,
          insIt.data as Array<{ id: string; display_order: number | null }>,
          origen,
        );
      }
    }
    return { manejado: true, creadas };
  } finally {
    if (reclamo === "ganada") await soltarReparto(admin, contractId, companyId);
  }
}

/**
 * Al firmar: si el contrato eligió «Una instalación por dirección» (17.2) y
 * sus líneas van a dos o más direcciones, crea UNA instalación por dirección,
 * cada una con su `address_id` y sus líneas (el pack no se parte). Se llama
 * JUSTO ANTES del bloque de siempre; si actúa, ese bloque ve que ya hay
 * instalaciones y se salta solo.
 *
 * Idempotente: solo copia las líneas que aún no están en ninguna instalación
 * viva del contrato, y un cerrojo en el contrato evita que dos firmas
 * simultáneas las creen dos veces (si otra llamada las está creando, esta
 * devuelve true para que el bloque de siempre no cree la suya). Si el
 * contrato ya tiene alguna instalación que no encaja con los grupos (p. ej. la
 * única de siempre), no hace nada.
 *
 * Devuelve true si se encargó de las instalaciones; false = lo de siempre.
 */
export async function crearInstalacionesPorDireccion(
  admin: Db,
  opts: { contractId: string; companyId: string; actorUserId: string | null; customerId: string | null },
): Promise<boolean> {
  try {
    return (await repartirInstalaciones(admin, { ...opts, modo: "firma" })).manejado;
  } catch (e) {
    console.error("[instalaciones-por-direccion]", e);
    return false;
  }
}

/**
 * Botón «Generar instalación» de un contrato «por dirección»: una instalación
 * por dirección SOLO para las líneas que aún no tienen instalación, con la
 * fecha, el instalador y el almacén elegidos. `manejado: false` = el contrato
 * no es «por dirección» (o el interruptor está apagado, o tiene una sola
 * dirección): el botón hace lo de siempre. Lanza si falla una lectura, para
 * que el botón avise.
 */
export async function generarInstalacionesPendientesPorDireccion(
  admin: Db,
  opts: {
    contractId: string;
    companyId: string;
    actorUserId: string | null;
    customerId: string | null;
    programacion: ProgramacionInstalacion;
  },
): Promise<ResultadoReparto> {
  return repartirInstalaciones(admin, { ...opts, modo: "manual" });
}

/**
 * Instalaciones vivas del contrato (id, tipo, estado). null ante error: el
 * que llama hace lo de siempre.
 */
export async function instalacionesDelContrato(admin: Db, contractId: string): Promise<InstalacionDeContrato[] | null> {
  try {
    const { data, error } = await admin
      .from("installations")
      .select("id, kind, status")
      .eq("contract_id", contractId)
      .is("deleted_at", null);
    if (error) return null;
    return (data ?? []) as InstalacionDeContrato[];
  } catch {
    return null;
  }
}

/** ¿Otra instalación normal del contrato ya está completada? Ante error, false (lo de siempre). */
export async function otraInstalacionCompletada(admin: Db, contractId: string, installationId: string): Promise<boolean> {
  // Solo contratos «una instalación por dirección»: un contrato normal con dos
  // instalaciones (duplicado, reinstalación) sigue exactamente como hoy.
  if ((await leerRepartoDeContrato(admin, contractId).catch(() => null)) !== "por_direccion") return false;
  const filas = await instalacionesDelContrato(admin, contractId);
  return filas ? hayOtraInstalacionCompletada(filas, installationId) : false;
}

/** ¿Queda otra instalación normal del contrato sin cerrar? Ante error, false (lo de siempre). */
export async function otraInstalacionAbierta(admin: Db, contractId: string, installationId: string): Promise<boolean> {
  if ((await leerRepartoDeContrato(admin, contractId).catch(() => null)) !== "por_direccion") return false;
  const filas = await instalacionesDelContrato(admin, contractId);
  return filas ? quedaOtraInstalacionAbierta(filas, installationId) : false;
}

export type CobroPorInstalacion = {
  /** Ids de las líneas del contrato que se instalan en esta visita. */
  lineasDeEsta: string[];
  /** Línea del contrato de cada pago (id de pago → contract_item_id o null = general). */
  lineaDePago: Record<string, string | null>;
};

/**
 * Paso de cobro del asistente de instalación con varias instalaciones: datos
 * para elegir «Solo lo de esta instalación» / «Todo lo pendiente». Devuelve
 * null (= todo obligatorio, como hoy) si no hay interruptor, el contrato no es
 * 'por_direccion', esta es la última instalación por cerrar o ningún pago
 * está atado a una línea. Usa el cliente admin: el técnico no ve las otras
 * instalaciones del contrato por RLS; se filtra por empresa y contrato.
 */
export async function cobroPorInstalacionDe(
  admin: Db,
  opts: { companyId: string; contractId: string; installationId: string },
): Promise<CobroPorInstalacion | null> {
  const { companyId, contractId, installationId } = opts;
  try {
    if (!(await multiDireccionDeEmpresa(admin, companyId))) return null;
    const reparto = await leerRepartoDeContrato(admin, contractId);
    if (reparto !== "por_direccion") return null;
    const filas = await instalacionesDelContrato(admin, contractId);
    if (!filas || !quedaOtraInstalacionAbierta(filas, installationId)) return null;

    const [ii, ci, cp] = await Promise.all([
      admin.from("installation_items").select("display_order").eq("installation_id", installationId).eq("company_id", companyId),
      admin.from("contract_items").select("id, display_order").eq("contract_id", contractId).eq("company_id", companyId),
      admin.from("contract_payments").select("id, contract_item_id").eq("contract_id", contractId).eq("company_id", companyId),
    ]);
    if (ii.error || ci.error || cp.error) return null;
    const ordenes = new Set(((ii.data ?? []) as Array<{ display_order: number | null }>).map((r) => r.display_order));
    const lineasDeEsta = ((ci.data ?? []) as Array<{ id: string; display_order: number | null }>)
      .filter((r) => ordenes.has(r.display_order))
      .map((r) => r.id);
    const lineaDePago: Record<string, string | null> = {};
    for (const p of (cp.data ?? []) as Array<{ id: string; contract_item_id: string | null }>) {
      lineaDePago[p.id] = p.contract_item_id ?? null;
    }
    if (!Object.values(lineaDePago).some(Boolean)) return null;
    return { lineasDeEsta, lineaDePago };
  } catch {
    return null;
  }
}

/**
 * Ficha del contrato (B.3.6): «Se instala en» de cada línea. Lectura aparte
 * y defensiva con el cliente del usuario (la ficha ya está autorizada): si la
 * columna no existe o ninguna línea trae dirección, devuelve null y la tabla
 * queda idéntica a la de siempre. Nulo en una línea = la principal.
 */
export async function direccionesDeLineasContrato(
  db: Db,
  contractId: string,
): Promise<Map<string, string> | null> {
  try {
    const { data, error } = await db
      .from("contract_items")
      .select("id, installation_address_id")
      .eq("contract_id", contractId);
    if (error) return null;
    const filas = (data ?? []) as Array<{ id: string; installation_address_id: string | null }>;
    const ids = Array.from(new Set(filas.map((f) => f.installation_address_id).filter(Boolean))) as string[];
    if (ids.length === 0) return null;
    const { data: dirs } = await db
      .from("addresses")
      .select("id, label, street, street_number, city")
      .in("id", ids);
    const texto = new Map(
      ((dirs ?? []) as Array<{ id: string; label: string | null; street: string | null; street_number: string | null; city: string | null }>).map(
        (d) => [
          d.id,
          [d.label?.trim(), [[d.street, d.street_number].filter(Boolean).join(", "), d.city].filter(Boolean).join(" · ")]
            .filter(Boolean)
            .join(" — ") || "Otra dirección",
        ],
      ),
    );
    return new Map(
      filas.map((f) => [
        f.id,
        f.installation_address_id ? (texto.get(f.installation_address_id) ?? "Otra dirección") : "Dirección principal",
      ]),
    );
  } catch {
    return null;
  }
}
