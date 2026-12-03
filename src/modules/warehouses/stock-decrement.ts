// Sin "use server" (fase 0, 2026-12-02): estas funciones mueven stock sin
// comprobar sesión. Como server actions, cualquiera podía llamarlas desde el
// navegador con un id. Solo las usan otras acciones del servidor.
import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { isFunctionMissingError } from "./adjust-stock";

interface DecrementInput {
  company_id: string;
  warehouse_id: string;
  product_id: string;
  quantity: number;
  movement_type:
    | "outbound_install"
    | "outbound_trial"
    | "outbound_maintenance"
    | "transfer_out"
    | "adjustment_minus";
  installation_id?: string | null;
  free_trial_id?: string | null;
  maintenance_id?: string | null;
  loading_request_id?: string | null;
  contract_id?: string | null;
  performed_by?: string | null;
  notes?: string | null;
}

/**
 * Decrementa stock de un (warehouse, product) y registra el stock_movement.
 * Si la suma de cantidades por estado en ese warehouse es < quantity, decrementa
 * lo que pueda y registra el movimiento por la cantidad real movida.
 *
 * Devuelve la cantidad realmente movida.
 */
export async function decrementStock(input: DecrementInput): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Descuento ATÓMICO repartido por ubicaciones (RPC decrement_stock_spread):
  // recorre las celdas 'new' del (warehouse, product) con FOR UPDATE → sin lost
  // updates. Es lenient (mueve lo que puede). Si la RPC no está aplicada o falla,
  // caemos al bucle clásico read-modify-write → nunca peor que hoy.
  let moved = 0;
  let usedAtomic = false;
  try {
    const { data, error } = await admin.rpc("decrement_stock_spread", {
      p_company_id: input.company_id,
      p_warehouse_id: input.warehouse_id,
      p_product_id: input.product_id,
      p_state: "new",
      p_quantity: input.quantity,
    });
    if (error) {
      const err = new Error(error.message) as Error & { code?: string };
      err.code = error.code;
      throw err;
    }
    moved = typeof data === "number" ? data : Number(data ?? 0);
    usedAtomic = true;
  } catch (e) {
    // Solo fallback si la RPC no existe; otro error (transporte) → propagar para
    // NO doble-descontar (la RPC pudo haber commiteado). audit Fable C3.
    if (!isFunctionMissingError(e)) throw e instanceof Error ? e : new Error(String(e));
    console.error(
      "[decrementStock] RPC decrement_stock_spread no aplicada, fallback:",
      e instanceof Error ? e.message : e,
    );
  }

  if (!usedAtomic) {
    // ---- Camino clásico (read-modify-write, no atómico): solo si la RPC no está ----
    const { data: rows } = await admin
      .from("warehouse_stock")
      .select("id, quantity, state, location_id")
      .eq("warehouse_id", input.warehouse_id)
      .eq("product_id", input.product_id)
      // Solo stock VENDIBLE ('new'). Antes consumía también used/damaged/
      // refurbished/reservado en salidas por instalación/transferencia.
      .eq("state", "new")
      .order("quantity", { ascending: false });
    type Row = { id: string; quantity: number; state: string; location_id: string | null };
    const list = (rows ?? []) as Row[];
    let remaining = input.quantity;
    for (const r of list) {
      if (remaining <= 0) break;
      const take = Math.min(r.quantity, remaining);
      if (take <= 0) continue;
      await admin
        .from("warehouse_stock")
        .update({ quantity: r.quantity - take, updated_at: new Date().toISOString() })
        .eq("id", r.id);
      remaining -= take;
      moved += take;
    }
  }
  // FIFO automático sobre stock_lots: descontar del lote más antiguo
  // primero hasta cubrir `moved`. Si la tabla no existe (migración
  // pendiente), no se descuenta lote, solo stock_movements.
  let lotIdForMovement: string | null = null;
  if (moved > 0) {
    // Consumo ATÓMICO con la RPC consume_stock_lots_fifo (auditoría
    // 2026-10-01, I42; migración 20261002090300). Antes leer-restar-escribir:
    // dos salidas simultáneas perdían una resta y el lote quedaba inflado.
    const { data: lotId, error: lotErr } = await admin.rpc("consume_stock_lots_fifo", {
      p_company_id: input.company_id,
      p_warehouse_id: input.warehouse_id,
      p_product_id: input.product_id,
      p_quantity: moved,
    });
    if (!lotErr) {
      lotIdForMovement = (lotId as string | null) ?? null;
    } else if (isFunctionMissingError(lotErr)) {
      // Migración sin aplicar: camino antiguo (no atómico), igual que antes.
      try {
        const { data: lots } = await admin
          .from("stock_lots")
          .select("id, remaining_quantity, received_at")
          .eq("company_id", input.company_id)
          .eq("product_id", input.product_id)
          .eq("warehouse_id", input.warehouse_id)
          .gt("remaining_quantity", 0)
          .order("received_at", { ascending: true });
        type L = { id: string; remaining_quantity: number; received_at: string };
        let toConsume = moved;
        for (const l of ((lots ?? []) as L[])) {
          if (toConsume <= 0) break;
          const take = Math.min(Number(l.remaining_quantity), toConsume);
          if (take <= 0) continue;
          await admin
            .from("stock_lots")
            .update({
              remaining_quantity: Number(l.remaining_quantity) - take,
            })
            .eq("id", l.id);
          if (!lotIdForMovement) lotIdForMovement = l.id; // primer lote tocado
          toConsume -= take;
        }
      } catch {
        /* lotes no aplicados aún → seguimos sin lot_id */
      }
    } else {
      // El stock ya se descontó: no abortamos la salida por el lote, pero
      // dejamos rastro (la valoración FIFO quedará por revisar).
      console.error("[decrementStock] consume_stock_lots_fifo:", lotErr.message);
    }
  }

  if (moved > 0) {
    // Insertamos el movimiento. Defensivo: contract_id puede no existir en
    // schema cache si la migración Fase A no se aplicó todavía.
    const movementPayload: Record<string, unknown> = {
      company_id: input.company_id,
      product_id: input.product_id,
      warehouse_id: input.warehouse_id,
      movement_type: input.movement_type,
      quantity: moved,
      installation_id: input.installation_id ?? null,
      free_trial_id: input.free_trial_id ?? null,
      maintenance_id: input.maintenance_id ?? null,
      loading_request_id: input.loading_request_id ?? null,
      contract_id: input.contract_id ?? null,
      performed_by: input.performed_by ?? null,
      notes: input.notes ?? null,
      lot_id: lotIdForMovement,
    };
    let { error: mErr } = await admin.from("stock_movements").insert(movementPayload);
    if (mErr && /lot_id|contract_id/i.test(mErr.message ?? "")) {
      delete movementPayload.lot_id;
      delete movementPayload.contract_id;
      const r2 = await admin.from("stock_movements").insert(movementPayload);
      mErr = r2.error;
    }
    if (mErr) console.error("[decrementStock] movement insert:", mErr.message);
  }
  return moved;
}

/**
 * Como `decrementStock`, pero si el producto es una gama y no llega su propio
 * stock, descuenta lo que falte de su ÚNICA variante con stock en ese almacén
 * (Superauditoría 2026-12-03, I4; regla en `stock-variantes.ts`). Con varias
 * variantes con stock no adivina: devuelve `ambigua` y lo que falte queda
 * como falta para que la oficina lo cuadre.
 */
export async function decrementarConVariantes(
  input: DecrementInput,
): Promise<{ moved: number; variante: string | null; ambigua: boolean }> {
  let moved = await decrementStock(input);
  if (moved >= input.quantity) return { moved, variante: null, ambigua: false };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { variantesDeGamas } = await import("./stock-variantes-servidor");
  const vars = (await variantesDeGamas(admin, input.company_id, [input.product_id]))[input.product_id] ?? [];
  if (vars.length === 0) return { moved, variante: null, ambigua: false };
  const { data: st } = await admin
    .from("warehouse_stock")
    .select("product_id, quantity")
    .eq("company_id", input.company_id)
    .eq("warehouse_id", input.warehouse_id)
    .eq("state", "new")
    .in("product_id", vars);
  const hay = new Map<string, number>();
  for (const r of (st ?? []) as Array<{ product_id: string; quantity: number }>) {
    hay.set(r.product_id, (hay.get(r.product_id) ?? 0) + Math.max(0, Number(r.quantity) || 0));
  }
  const { varianteUnicaConStock, variantesAmbiguas } = await import("./stock-variantes");
  const lista = vars.map((id) => ({ id, hay: hay.get(id) ?? 0 }));
  const unica = varianteUnicaConStock(lista);
  if (!unica) return { moved, variante: null, ambigua: variantesAmbiguas(lista) };
  moved += await decrementStock({
    ...input,
    product_id: unica.id,
    quantity: input.quantity - moved,
    notes: `${input.notes ?? "Salida"} · de su variante (el stock de la gama está en la variante)`,
  });
  return { moved, variante: unica.id, ambigua: false };
}

/**
 * Procesa todos los items instalados (respuesta 3 de Mario, 2026-12-02):
 *  1. Sale del almacén principal: el `source_warehouse_id` si alguien lo puso
 *     a mano o, si no, la furgoneta del técnico asignado.
 *  2. Lo que el principal no cubra sale del almacén que el técnico dijo en
 *     «¿De dónde lo has cogido?» (`origenes`), con su movimiento ligado a la
 *     instalación.
 *  3. Lo que nadie cubra no bloquea: evento + aviso para cuadrar inventario.
 *  4. Las reservas del contrato se cumplen SIEMPRE (antes, sin almacén, la
 *     función salía antes y no se cumplían: fallo D3).
 */
export async function decrementStockForInstallation(
  installationId: string,
  origenes: Array<{ product_id: string; warehouse_id: string }> = [],
): Promise<{
  moved_total: number;
  items: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inst } = await admin
    .from("installations")
    .select("id, company_id, source_warehouse_id, installer_user_id, contract_id")
    .eq("id", installationId)
    .single();
  if (!inst) return { moved_total: 0, items: 0 };
  const i = inst as {
    id: string;
    company_id: string;
    source_warehouse_id: string | null;
    installer_user_id: string | null;
    contract_id: string | null;
  };

  const { data: items } = await admin
    .from("installation_items")
    .select("product_id, quantity")
    .eq("installation_id", installationId);
  const list = (items ?? []) as Array<{ product_id: string; quantity: number }>;
  // Sin equipos no hay nada que descontar ni reservas que cumplir (como antes).
  if (list.length === 0) return { moved_total: 0, items: 0 };

  const { agruparPorProducto, almacenPrincipal, origenesValidos } = await import("./origen-stock");
  let furgonetaId: string | null = null;
  if (!i.source_warehouse_id && i.installer_user_id) {
    const { leerFurgonetaDe } = await import("./carga-sugerida-datos");
    furgonetaId = (await leerFurgonetaDe(admin, i.company_id, i.installer_user_id))?.id ?? null;
  }
  const principalId = almacenPrincipal({
    sourceWarehouseId: i.source_warehouse_id,
    furgonetaTecnicoId: furgonetaId,
  });

  // Almacenes de la empresa: el origen elegido tiene que ser uno de ellos.
  let elegidos = new Map<string, string>();
  if (origenes.length > 0) {
    const { data: whs } = await admin
      .from("warehouses")
      .select("id")
      .eq("company_id", i.company_id)
      .is("deleted_at", null)
      // Un proveedor externo no es origen de stock de una instalación (M5).
      .neq("kind", "external_supplier")
      .in("id", Array.from(new Set(origenes.map((o) => o.warehouse_id))));
    const validos = new Set(((whs ?? []) as Array<{ id: string }>).map((w) => w.id));
    elegidos = origenesValidos(origenes, principalId, validos);
  }

  let total = 0;
  const shortages: Array<{ product_id: string; needed: number; moved: number; variantes_ambiguas?: boolean }> = [];
  const lineas = agruparPorProducto(list);
  for (const it of lineas) {
    let moved = 0;
    let ambigua = false;
    if (principalId) {
      // Con variantes (I4): si la gama no tiene y su única variante sí, sale de ella.
      const r = await decrementarConVariantes({
        company_id: i.company_id,
        warehouse_id: principalId,
        product_id: it.product_id,
        quantity: it.quantity,
        movement_type: "outbound_install",
        installation_id: i.id,
        contract_id: i.contract_id,
        performed_by: i.installer_user_id,
        notes: i.source_warehouse_id
          ? "Auto-decrement on installation completion"
          : "Salida de la furgoneta del técnico al cerrar la instalación",
      });
      moved = r.moved;
      ambigua = r.ambigua;
    }
    const otro = elegidos.get(it.product_id);
    if (moved < it.quantity && otro) {
      const r = await decrementarConVariantes({
        company_id: i.company_id,
        warehouse_id: otro,
        product_id: it.product_id,
        quantity: it.quantity - moved,
        movement_type: "outbound_install",
        installation_id: i.id,
        contract_id: i.contract_id,
        performed_by: i.installer_user_id,
        notes: "El técnico lo cogió de aquí («¿De dónde lo has cogido?»)",
      });
      moved += r.moved;
      ambigua = ambigua || r.ambigua;
    }
    total += moved;
    if (moved < it.quantity) {
      shortages.push({
        product_id: it.product_id,
        needed: it.quantity,
        moved,
        ...(ambigua ? { variantes_ambiguas: true } : {}),
      });
    }
  }

  // Faltó stock para cubrir la instalación: el inventario quedará descuadrado.
  // Dejamos constancia (evento + aviso) para que admin/dir. técnico repongan.
  if (shortages.length > 0) {
    try {
      await admin.from("events").insert({
        company_id: i.company_id,
        subject_type: "installation",
        subject_id: i.id,
        kind: "installation.stock_shortage",
        payload: {
          shortages,
          warehouse_id: principalId,
          sin_almacen: !principalId,
          origenes: Object.fromEntries(elegidos),
        },
        actor_user_id: i.installer_user_id,
      });
    } catch {
      /* fail-soft */
    }
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      await notifyByRoles(
        i.company_id,
        ["company_admin", "technical_director"],
        {
          kind: "installation.stock_shortage",
          severity: "warning",
          title: "Falta de stock en una instalación",
          body: principalId
            ? `Ni la furgoneta ni el almacén indicado tenían stock suficiente para ${shortages.length} producto(s) de una instalación. Revisa el inventario.`
            : `El técnico no tiene furgoneta y no indicó de dónde cogió ${shortages.length} producto(s). Revisa el inventario.`,
          subject_type: "installation",
          subject_id: i.id,
          action_url: `/instalaciones/${i.id}`,
        },
      );
    } catch {
      /* fail-soft */
    }
  }

  // Marcar reservas asociadas al contrato como cumplidas (fail-soft).
  // Varias direcciones (Mario 2026-12-02): en un contrato «una instalación
  // por dirección» se cumplen SOLO las reservas de lo que se instala en esta
  // instalación (por producto y cantidad); la última cumple además lo que
  // quede suelto. En cualquier otro contrato (el de siempre, con su única
  // instalación) devuelve false y se cumplen todas, como hoy.
  if (i.contract_id) {
    let porInstalacion = false;
    try {
      const { cumplirReservasDeInstalacion } = await import("./reservas-por-instalacion-servidor");
      porInstalacion = await cumplirReservasDeInstalacion(admin, {
        companyId: i.company_id,
        contractId: i.contract_id,
        installationId: i.id,
        instalado: list,
      });
    } catch (e) {
      console.error("[decrementStockForInstallation] reservas por instalación:", e);
    }
    if (!porInstalacion) {
      try {
        const { fulfillReservationsForContractAction } = await import(
          "./reservation-actions"
        );
        await fulfillReservationsForContractAction(i.contract_id);
      } catch (e) {
        console.error("[decrementStockForInstallation] fulfill failed:", e);
      }
    }
  }

  return { moved_total: total, items: list.length };
}
