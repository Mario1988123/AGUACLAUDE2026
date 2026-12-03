import "server-only";
/**
 * DESCARGA de la retirada (Mario 2026-12-03): crear la orden al cerrar la
 * retirada, avisar a la oficina, listarlas y confirmarlas (a su almacén o a
 * otro). Reutiliza `loading_requests` / `loading_request_items` con las
 * columnas de la migración 20261203100000 (kind, installation_id, state).
 *
 * Tolerante sin la migración: crear la orden falla → quien llama devuelve el
 * stock directamente al almacén (como antes) y la lista sale vacía.
 *
 * NO es una server action: recibe datos ya verificados. Lo que llega del
 * navegador pasa por `descarga-actions.ts`.
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { esGestorStock } from "@/shared/lib/auth/role-scope";
import { adjustStockBatch, isInsufficientStockError } from "./adjust-stock";
import {
  NOTA_DESCARGA,
  agruparLineasDescarga,
  ajustesConfirmarLinea,
  destinoAlConfirmar,
  estadoDeLinea,
  type AlmacenPlan,
  type EstadoStock,
  type LineaDescarga,
} from "./descarga-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const ABIERTAS = ["requested", "preparing", "prepared", "in_transit"];

/** Almacenes vivos de la empresa, marcando las furgonetas. */
export async function almacenesParaPlan(admin: Admin, companyId: string): Promise<AlmacenPlan[]> {
  const { data, error } = await admin
    .from("warehouses")
    .select("id, kind")
    .eq("company_id", companyId)
    .is("deleted_at", null);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ id: string; kind: string }>).map((w) => ({
    id: w.id,
    esFurgoneta: w.kind === "vehicle",
  }));
}

/**
 * Furgoneta del primer usuario de la lista que tenga una (activa y sin
 * borrar). [decide] Orden: el técnico asignado a la orden y, si no tiene, quien
 * cierra el parte.
 */
export async function furgonetaDeTecnico(
  admin: Admin,
  companyId: string,
  usuarios: Array<string | null | undefined>,
): Promise<string | null> {
  const ids = Array.from(new Set(usuarios.filter((u): u is string => !!u)));
  if (ids.length === 0) return null;
  const { data, error } = await admin
    .from("warehouses")
    .select("id, assigned_user_id, created_at")
    .eq("company_id", companyId)
    .eq("kind", "vehicle")
    .eq("is_active", true)
    .is("deleted_at", null)
    .in("assigned_user_id", ids)
    .order("created_at", { ascending: true });
  if (error) return null;
  const filas = (data ?? []) as Array<{ id: string; assigned_user_id: string }>;
  for (const u of ids) {
    const f = filas.find((x) => x.assigned_user_id === u);
    if (f) return f.id;
  }
  return null;
}

/**
 * Crea la orden de descarga (furgoneta → almacén, 'requested') con sus
 * líneas. Devuelve su id, o null si no se pudo (p. ej. migración sin aplicar):
 * entonces quien llama devuelve el stock directamente al almacén.
 */
export async function crearOrdenDescarga(
  admin: Admin,
  e: {
    companyId: string;
    furgonetaId: string;
    almacenId: string;
    installationId: string;
    referencia: string | null;
    solicitadoPor: string | null;
    lineas: LineaDescarga[];
  },
): Promise<string | null> {
  const lineas = agruparLineasDescarga(e.lineas);
  if (lineas.length === 0) return null;
  const { data, error } = await admin
    .from("loading_requests")
    .insert({
      company_id: e.companyId,
      kind: "descarga",
      installation_id: e.installationId,
      source_warehouse_id: e.furgonetaId,
      destination_warehouse_id: e.almacenId,
      status: "requested",
      requested_by: e.solicitadoPor,
      notes: `${NOTA_DESCARGA}${e.referencia ? ` ${e.referencia}` : ""}`,
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[descarga] no se pudo crear la orden:", error?.message);
    return null;
  }
  const id = (data as { id: string }).id;
  const { error: errL } = await admin.from("loading_request_items").insert(
    lineas.map((l) => ({
      loading_request_id: id,
      company_id: e.companyId,
      product_id: l.product_id,
      quantity_requested: l.quantity,
      state: l.state,
    })),
  );
  if (errL) {
    console.error("[descarga] no se pudieron guardar las líneas:", errL.message);
    await borrarOrdenDescarga(admin, e.companyId, id);
    return null;
  }
  return id;
}

export async function borrarOrdenDescarga(admin: Admin, companyId: string, id: string): Promise<void> {
  await admin.from("loading_requests").delete().eq("id", id).eq("company_id", companyId);
}

/** Aviso a la oficina (mismos roles que las cargas). Nunca lanza. */
export async function avisarDescargaPendiente(
  admin: Admin,
  e: { companyId: string; ordenId: string; furgonetaId: string; almacenId: string; referencia: string | null; unidades: number },
): Promise<void> {
  try {
    const { data } = await admin
      .from("warehouses")
      .select("id, name")
      .eq("company_id", e.companyId)
      .in("id", [e.furgonetaId, e.almacenId]);
    const nombre = new Map(((data ?? []) as Array<{ id: string; name: string }>).map((w) => [w.id, w.name]));
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    await notifyByRoles(e.companyId, ["company_admin", "technical_director"], {
      kind: "loading_request.unload_pending",
      severity: "info",
      category: "alert",
      title: "Descarga pendiente de confirmar",
      body: `${nombre.get(e.furgonetaId) ?? "Furgoneta"} → ${nombre.get(e.almacenId) ?? "almacén"}: ${e.unidades} equipo(s) de la retirada ${e.referencia ?? ""}`.trim() +
        ". Confírmala o muévela a otro almacén.",
      subject_type: "loading_request",
      subject_id: e.ordenId,
      action_url: "/almacenes#descargas",
    });
  } catch (err) {
    console.error("[descarga] aviso:", err);
  }
}

export type DescargaPendiente = {
  id: string;
  creada: string;
  furgonetaId: string;
  almacenId: string;
  referencia: string | null;
  installationId: string | null;
  lineas: Array<{ producto: string; cantidad: number; estado: EstadoStock }>;
};

/** Descargas sin confirmar de la empresa. Sin migración: lista vacía. */
export async function listarDescargasPendientes(companyId: string): Promise<DescargaPendiente[]> {
  const admin = createAdminClient() as Admin;
  const { data, error } = await admin
    .from("loading_requests")
    .select("*")
    .eq("company_id", companyId)
    .eq("kind", "descarga")
    .in("status", ABIERTAS)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error || !data) return [];
  const ordenes = data as Array<Record<string, unknown>>;
  if (ordenes.length === 0) return [];
  const ids = ordenes.map((o) => o.id as string);
  const instIds = Array.from(new Set(ordenes.map((o) => o.installation_id as string | null).filter((x): x is string => !!x)));
  const [{ data: its }, { data: insts }] = await Promise.all([
    admin.from("loading_request_items").select("*").eq("company_id", companyId).in("loading_request_id", ids),
    instIds.length > 0
      ? admin.from("installations").select("id, reference_code").eq("company_id", companyId).in("id", instIds)
      : Promise.resolve({ data: [] }),
  ]);
  const items = (its ?? []) as Array<Record<string, unknown>>;
  const prodIds = Array.from(new Set(items.map((i) => i.product_id as string)));
  const { data: prods } = prodIds.length > 0
    ? await admin.from("products").select("id, name").in("id", prodIds)
    : { data: [] };
  const nombreProd = new Map(((prods ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));
  const refInst = new Map(((insts ?? []) as Array<{ id: string; reference_code: string | null }>).map((i) => [i.id, i.reference_code]));
  return ordenes.map((o) => ({
    id: o.id as string,
    creada: o.created_at as string,
    furgonetaId: o.source_warehouse_id as string,
    almacenId: o.destination_warehouse_id as string,
    installationId: (o.installation_id as string | null) ?? null,
    referencia: o.installation_id ? refInst.get(o.installation_id as string) ?? null : null,
    lineas: items
      .filter((i) => i.loading_request_id === o.id)
      .map((i) => ({
        producto: nombreProd.get(i.product_id as string) ?? "Producto",
        cantidad: Number(i.quantity_requested) || 0,
        estado: estadoDeLinea(i.state),
      })),
  }));
}

/**
 * La oficina confirma la descarga: al almacén que dijo el técnico o a otro.
 * Compare-and-set antes de mover stock (un doble clic no traspasa dos veces);
 * cada línea se traspasa en una transacción (sale de la furgoneta y entra en
 * el destino). Si una línea ya no está en la furgoneta, no se mueve y se avisa.
 */
export async function confirmarDescarga(
  session: SessionClaims,
  ordenId: string,
  almacenElegido?: string | null,
): Promise<{ destino: string; cambiado: boolean; faltas: number }> {
  if (!session.company_id) throw new Error("Sin empresa");
  if (!esGestorStock(session)) throw new Error("Solo la oficina confirma las descargas");
  const companyId = session.company_id;
  const admin = createAdminClient() as Admin;

  const { data: orden, error } = await admin
    .from("loading_requests")
    .select("*")
    .eq("id", ordenId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const o = orden as Record<string, unknown> | null;
  if (!o) throw new Error("Descarga no encontrada o no pertenece a tu empresa");
  if (o.kind !== "descarga") throw new Error("No es una descarga");
  if (o.status === "delivered") throw new Error("Esta descarga ya está confirmada");
  if (o.status === "cancelled") throw new Error("Esta descarga está cancelada");
  const origen = o.source_warehouse_id as string;
  const d = destinoAlConfirmar({ origen, actual: o.destination_warehouse_id as string, elegido: almacenElegido });
  if (!d.ok) throw new Error(d.error);
  if (d.cambiado) {
    const { assertWarehouseCompany } = await import("./ownership");
    await assertWarehouseCompany(d.destino, companyId);
  }

  const ahora = new Date().toISOString();
  const { data: reclamada, error: errClaim } = await admin
    .from("loading_requests")
    .update({
      status: "delivered",
      destination_warehouse_id: d.destino,
      prepared_at: ahora,
      delivered_at: ahora,
      prepared_by: session.user_id,
      delivered_by: session.user_id,
    })
    .eq("id", ordenId)
    .eq("company_id", companyId)
    .not("status", "in", "(delivered,cancelled)")
    .select("id");
  if (errClaim) throw new Error(errClaim.message);
  if (!reclamada || (reclamada as unknown[]).length === 0) throw new Error("Esta descarga ya está confirmada");

  let referencia: string | null = null;
  if (o.installation_id) {
    const { data: inst } = await admin
      .from("installations")
      .select("reference_code")
      .eq("id", o.installation_id)
      .eq("company_id", companyId)
      .maybeSingle();
    referencia = (inst as { reference_code: string | null } | null)?.reference_code ?? null;
  }

  const { data: its } = await admin.from("loading_request_items").select("*").eq("loading_request_id", ordenId).eq("company_id", companyId);
  const faltas: Array<{ product_id: string; cantidad: number; motivo: string }> = [];
  for (const it of (its ?? []) as Array<Record<string, unknown>>) {
    const linea: LineaDescarga = {
      product_id: it.product_id as string,
      quantity: Number(it.quantity_requested) || 0,
      state: estadoDeLinea(it.state),
    };
    if (linea.quantity <= 0) continue;
    let movido = 0;
    try {
      await adjustStockBatch(
        companyId,
        session.user_id,
        ajustesConfirmarLinea({ origen, destino: d.destino, ordenId, linea, referencia }),
      );
      movido = linea.quantity;
    } catch (e) {
      faltas.push({
        product_id: linea.product_id,
        cantidad: linea.quantity,
        motivo: isInsufficientStockError(e) ? "ya no está en la furgoneta" : e instanceof Error ? e.message : String(e),
      });
    }
    await admin
      .from("loading_request_items")
      .update({ quantity_prepared: movido, quantity_delivered: movido })
      .eq("id", it.id as string);
  }

  try {
    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "loading_request",
      subject_id: ordenId,
      kind: "loading_request.unload_confirmed",
      payload: {
        installation_id: o.installation_id ?? null,
        almacen_tecnico: o.destination_warehouse_id,
        almacen_final: d.destino,
        cambiado: d.cambiado,
        faltas,
      },
      actor_user_id: session.user_id,
    });
  } catch {
    /* informativo */
  }
  if (faltas.length > 0) {
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      await notifyByRoles(companyId, ["company_admin", "technical_director"], {
        kind: "loading_request.partial_delivery",
        severity: "warning",
        title: "Descarga incompleta",
        body: `${faltas.length} artículo(s) de la descarga ya no estaban en la furgoneta y no se han movido. Revisa el stock de la furgoneta.`,
        subject_type: "loading_request",
        subject_id: ordenId,
        action_url: `/almacenes/${origen}`,
      });
    } catch {
      /* fail-soft */
    }
  }

  revalidatePath("/almacenes");
  revalidatePath(`/almacenes/${origen}`);
  revalidatePath(`/almacenes/${d.destino}`);
  revalidatePath("/mi-furgoneta");
  return { destino: d.destino, cambiado: d.cambiado, faltas: faltas.length };
}
