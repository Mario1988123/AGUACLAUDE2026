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
import {
  creaVariasInstalaciones,
  gruposDeInstalacion,
  hayOtraInstalacionCompletada,
  leerRepartoInstalacion,
  quedaOtraInstalacionAbierta,
  type InstalacionDeContrato,
  type RepartoInstalacion,
} from "./instalaciones-por-direccion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * Dirección principal del cliente: la marcada o, si no hay, la más reciente
 * (mismo criterio que el asistente: `direccionesEntrega`).
 */
async function direccionPrincipal(admin: Db, companyId: string, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const { data, error } = await admin
    .from("addresses")
    .select("id, is_primary")
    .eq("customer_id", customerId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`direcciones: ${error.message}`);
  const filas = (data ?? []) as Array<{ id: string; is_primary: boolean | null }>;
  return (filas.find((d) => d.is_primary) ?? filas[0])?.id ?? null;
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

/**
 * Al firmar: si el contrato eligió «Una instalación por dirección» (17.2) y
 * sus líneas van a dos o más direcciones, crea UNA instalación por dirección,
 * cada una con su `address_id` y sus líneas (el pack no se parte). Se llama
 * JUSTO ANTES del bloque de siempre; si actúa, ese bloque ve que ya hay
 * instalaciones y se salta solo.
 *
 * Idempotente: reutiliza la instalación normal viva de ese contrato y esa
 * dirección (índice único parcial uniq_inst_normal_contrato_direccion) y solo
 * copia líneas a la que no tiene ninguna. Si el contrato ya tiene alguna
 * instalación que no encaja con los grupos (p. ej. la única de siempre), no
 * hace nada.
 *
 * Devuelve true si se encargó de las instalaciones; false = lo de siempre.
 */
export async function crearInstalacionesPorDireccion(
  admin: Db,
  opts: { contractId: string; companyId: string; actorUserId: string | null; customerId: string | null },
): Promise<boolean> {
  const { contractId, companyId, actorUserId } = opts;
  try {
    if (!(await multiDireccionDeEmpresa(admin, companyId))) return false;

    const { data: c, error: cErr } = await admin
      .from("contracts")
      .select("reparto_instalacion, customer_id")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (cErr || !c) return false;
    const fila = c as { reparto_instalacion?: unknown; customer_id: string | null };
    const reparto = leerRepartoInstalacion(fila.reparto_instalacion);
    if (reparto !== "por_direccion") return false;
    const customerId = opts.customerId ?? fila.customer_id ?? null;

    const { data: items, error: iErr } = await admin
      .from("contract_items")
      .select("id, product_id, quantity, display_order, notes, installation_address_id")
      .eq("contract_id", contractId);
    if (iErr) return false;
    const origen = await leerOrigenPack(admin, "contract_items", "contract_id", contractId);
    const padreDe = new Map((origen ?? []).map((o) => [o.id, o.parent_item_id]));
    const lineas = ((items ?? []) as LineaContrato[]).map((l) => ({ ...l, parent_item_id: padreDe.get(l.id) ?? null }));
    if (lineas.length === 0) return false;

    const principal = await direccionPrincipal(admin, companyId, customerId);
    const grupos = gruposDeInstalacion(lineas, principal);
    if (!creaVariasInstalaciones(reparto, grupos.length)) return false;

    // Instalaciones normales vivas que ya tenga el contrato (reintento).
    const { data: prev, error: pErr } = await admin
      .from("installations")
      .select("id, address_id, status")
      .eq("contract_id", contractId)
      .eq("kind", "normal")
      .is("deleted_at", null);
    if (pErr) return false;
    const previas = ((prev ?? []) as Array<{ id: string; address_id: string | null; status: string }>).filter(
      (p) => p.status !== "cancelled",
    );
    const direccionesGrupo = new Set(grupos.map((g) => g.addressId ?? ""));
    // Ya hay instalaciones que no son de este reparto (p. ej. la única de
    // siempre): no se toca nada para no duplicar equipos.
    if (previas.some((p) => !direccionesGrupo.has(p.address_id ?? ""))) return false;

    for (const g of grupos) {
      let instId =
        previas.find((p) => (p.address_id ?? "") === (g.addressId ?? ""))?.id ?? null;
      if (!instId) {
        const referenceCode = await siguienteReferencia(admin, companyId, "installations", "I");
        const ins = await admin
          .from("installations")
          .insert({
            company_id: companyId,
            kind: "normal",
            status: "unscheduled",
            scheduled_at: null,
            contract_id: contractId,
            customer_id: customerId,
            address_id: g.addressId,
            reference_code: referenceCode,
            created_by: actorUserId,
          })
          .select("id")
          .single();
        if (ins.error) {
          // Otra llamada la creó a la vez (índice único): se reutiliza.
          const base = admin.from("installations").select("id").eq("contract_id", contractId).eq("kind", "normal");
          const otra = await (g.addressId ? base.eq("address_id", g.addressId) : base.is("address_id", null))
            .is("deleted_at", null)
            .neq("status", "cancelled")
            .limit(1)
            .maybeSingle();
          instId = (otra.data as { id: string } | null)?.id ?? null;
          if (!instId) {
            console.error("[instalaciones-por-direccion] insert:", ins.error.message);
            continue;
          }
        } else {
          instId = (ins.data as { id: string }).id;
        }
      }

      // Líneas: solo si la instalación aún no tiene ninguna.
      const { count } = await admin
        .from("installation_items")
        .select("id", { count: "exact", head: true })
        .eq("installation_id", instId);
      if ((count ?? 0) > 0) continue;
      const insIt = await admin
        .from("installation_items")
        .insert(
          g.lineas.map((l) => ({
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
    return true;
  } catch (e) {
    console.error("[instalaciones-por-direccion]", e);
    return false;
  }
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
