import "server-only";

// Núcleo de «generar contrato desde propuesta» SIN sesión: lo usan
// `crearContratoDesdePropuesta` de actions.ts (con la sesión del usuario,
// comportamiento de siempre) y el alta a distancia (fase 5 de
// docs/DISENO_FIRMA_REMOTA.md), donde el cliente rellena sus datos sin
// cuenta y el contrato tiene que salir IDÉNTICO al del asistente presencial.
// Movido tal cual desde actions.ts: solo cambian `session.company_id` →
// `ctx.companyId`, `session.user_id` → `ctx.userId`, el cliente de lectura
// (`ctx.lector`) y la comprobación de permiso (`ctx.comprobarPermiso`).

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { leerOrigenPack, relinkCopiedItems } from "@/shared/lib/packs/link-items";
import { copiarDireccionesAlContrato } from "@/modules/proposals/direccion-lineas";
import { columnaLineaPago } from "./instalaciones-por-direccion";
import { esPackRole, lineaQueLlevaMantenimiento } from "@/shared/lib/packs/complemento";
import { columnasLineaContrato, MESES_MANT_INDEFINIDO } from "@/modules/mant-por-maquina/logica";
import { siguienteReferencia } from "@/modules/scheduling/referencias";

export interface ContextoCrearContrato {
  companyId: string;
  /** Queda como creador y comercial responsable del contrato. */
  userId: string;
  /** Cliente para las lecturas de propuesta, cliente, líneas y productos. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lector: any;
  /** Permiso de crear contratos (se comprueba DESPUÉS de la idempotencia, como siempre). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  comprobarPermiso: (admin: any) => Promise<boolean>;
}

export async function crearContratoDesdePropuestaNucleo(
  proposalId: string,
  ctx: ContextoCrearContrato,
): Promise<{ contractId: string; nuevo: boolean }> {
  const supabase = ctx.lector;

  // Idempotencia: si ya existe un contrato no eliminado generado a partir
  // de esta propuesta, redirigimos al existente en lugar de crear otro
  // (antes "Generar contrato" creaba duplicados como C-2026-0002).
  // I26: con el cliente normal (RLS por scope) un comercial con alcance
  // "own" no veía el contrato que había generado otro y creaba un duplicado.
  // Se mira con admin, filtrando por empresa. La carrera de dos clics la
  // cierra el índice único uniq_contracts_source_proposal (migración
  // 20261002130100).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminCheck = createAdminClient() as any;

  const { data: existing } = await adminCheck
    .from("contracts")
    .select("id")
    .eq("source_proposal_id", proposalId)
    .eq("company_id", ctx.companyId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  const existingId = (existing as { id: string } | null)?.id;
  if (existingId) {
    return { contractId: existingId, nuevo: false };
  }

  // Superauditoría 2026-12-03 (I3): el contrato, sus líneas y su plan de pagos
  // se escriben con el cliente de servicio (la RLS ya no deja escribirlos con
  // el JWT del usuario). El permiso que antes exigía la política de INSERT de
  // `contracts` (app.can('contracts','create')) se comprueba aquí; la
  // propuesta se sigue leyendo con la RLS del usuario más abajo.
  if (!(await ctx.comprobarPermiso(adminCheck))) {
    throw new Error("No tienes permiso para crear contratos");
  }

  // Intentamos primero con los campos del overhaul (chosen_plan_type/
  // chosen_duration_months). Si la migración 20260503340000 no está
  // aplicada, retry con campos básicos para que el flujo no se rompa.
  let proposal: unknown = null;
  let pErr: { message?: string } | null = null;
  {
    // Pedimos también los campos de financiera (Fase 4). Si no están en el
    // cache caemos al subset legacy.
    const FIN_COLS =
      "id, status, customer_id, lead_id, total_cash_cents, monthly_renting_min_cents, monthly_rental_cents, chosen_plan_type, chosen_duration_months, financier_id, financier_payment_cents, financier_term_months, financier_coefficient, financier_residual_cents, financier_reserve_cents";
    const r = await supabase
      .from("proposals")
      .select(FIN_COLS)
      .eq("id", proposalId)
      .single();
    proposal = r.data;
    pErr = r.error as { message?: string } | null;
    if (pErr && /column .* does not exist|chosen_plan_type|chosen_duration_months|financier_/i.test(pErr.message ?? "")) {
      const r2 = await supabase
        .from("proposals")
        .select(
          "id, status, customer_id, lead_id, total_cash_cents, monthly_renting_min_cents, monthly_rental_cents, chosen_plan_type, chosen_duration_months",
        )
        .eq("id", proposalId)
        .single();
      proposal = r2.data
        ? {
            ...(r2.data as object),
            financier_id: null,
            financier_payment_cents: null,
            financier_term_months: null,
            financier_coefficient: null,
            financier_residual_cents: null,
            financier_reserve_cents: null,
          }
        : null;
      pErr = r2.error as { message?: string } | null;
    }
  }
  if (pErr) throw pErr;
  const p = proposal as {
    id: string;
    status: string;
    customer_id: string | null;
    lead_id: string | null;
    total_cash_cents: number | null;
    monthly_renting_min_cents: number | null;
    monthly_rental_cents: number | null;
    chosen_plan_type: "cash" | "rental" | "renting" | null;
    chosen_duration_months: number | null;
    financier_id: string | null;
    financier_payment_cents: number | null;
    financier_term_months: number | null;
    financier_coefficient: number | null;
    financier_residual_cents: number | null;
    financier_reserve_cents: number | null;
  };

  if (p.status !== "accepted") throw new Error("La propuesta debe estar aceptada");
  if (!p.customer_id) {
    throw new Error("La propuesta no tiene cliente; convierte el lead primero");
  }

  // Snapshot cliente
  const { data: customer } = await supabase
    .from("customers")
    .select("*")
    .eq("id", p.customer_id)
    .single();
  if (!customer) throw new Error("Cliente no encontrado");
  const cust = customer as Record<string, unknown> & { tax_id: string | null };

  const has_provisional_data = !cust.tax_id;

  // Pending fields: comprobamos campos críticos del cliente para watermark PDF
  const pending: string[] = [];
  if (!cust.tax_id) pending.push("dni");
  // IBAN
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supaAny = supabase as any;
  // Con admin + empresa (Superauditoría 2026-12-03, M1): la RLS de cuentas
  // es solo de admin y para un comercial siempre salía «falta IBAN». El
  // cliente ya se ha leído arriba con su RLS; aquí solo el hecho, no el IBAN.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: hasBank } = await (createAdminClient() as any)
    .from("customer_bank_accounts")
    .select("id, is_validated")
    .eq("customer_id", p.customer_id)
    .eq("company_id", ctx.companyId)
    .is("deleted_at", null)
    .order("is_primary", { ascending: false })
    .limit(1)
    .maybeSingle();
  // IBAN se considera pendiente si no hay cuenta o si la única cuenta es
  // un placeholder ES00 (is_validated=false). En ambos casos el contrato
  // se podrá firmar pero queda marcado como pendiente de número de cuenta.
  const bankRow = hasBank as { is_validated: boolean | null } | null;
  if (!bankRow || bankRow.is_validated === false) pending.push("iban");
  // Dirección
  const { data: hasAddr } = await supaAny
    .from("addresses")
    .select("id")
    .eq("customer_id", p.customer_id)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (!hasAddr) pending.push("address");

  // El plan elegido en la propuesta determina el plan del contrato. Si la
  // propuesta es vieja (sin chosen_plan_type) asumimos cash por compat.
  const planType = p.chosen_plan_type ?? "cash";

  // Snapshot cláusulas del PLAN ELEGIDO
  let { data: tpls } = await supaAny
    .from("contract_clause_templates")
    .select("title, body, display_order")
    .eq("company_id", ctx.companyId)
    .eq("plan_type", planType)
    .eq("is_active", true)
    .order("display_order");
  if (!tpls || (tpls as Array<unknown>).length === 0) {
    // El wrapper public.seed_default_clauses es service_role (no se concede a
    // authenticated: recibe un p_company_id arbitrario y con grant abierto
    // permitiría sembrar cláusulas en OTRA empresa vía PostgREST). Por eso se
    // llama con admin, no con la sesión del usuario. El company_id sale de la
    // sesión, así que no hay elevación de privilegios.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminSeed = createAdminClient() as any;
    const seedRes = await adminSeed.rpc("seed_default_clauses", {
      p_company_id: ctx.companyId,
    });
    if (seedRes?.error) {
      console.error("[contracts] seed_default_clauses:", seedRes.error.message);
    }
    const r = await supaAny
      .from("contract_clause_templates")
      .select("title, body, display_order")
      .eq("company_id", ctx.companyId)
      .eq("plan_type", planType)
      .eq("is_active", true)
      .order("display_order");
    tpls = r.data;
  }
  const clausesSnapshot = ((tpls ?? []) as Array<{
    title: string;
    body: string;
    display_order: number;
  }>).map((t) => ({ title: t.title, body: t.body, display_order: t.display_order }));

  // Importes según plan
  const totalCashCents = planType === "cash" ? p.total_cash_cents : null;
  const monthlyCents =
    planType === "rental"
      ? p.monthly_rental_cents
      : planType === "renting"
        ? p.monthly_renting_min_cents
        : null;
  const durationMonths = p.chosen_duration_months;

  // Generar reference_code C-YYYY-NNNN único por empresa+año.
  // El MAX se lee con cliente admin (sin RLS): con el cliente de usuario, un
  // comercial scope 'own' solo ve SUS contratos y recalcula un número ya usado
  // por otro → duplicados. Mismo patrón que installations/savings. (Auditoría 2026-06-21)
  // I25: contador con bloqueo y año de Madrid (antes max()+1 por texto, que
  // repetía número con dos altas a la vez y al pasar de 9999).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminForCode = createAdminClient() as any;
  const referenceCode = await siguienteReferencia(adminForCode, ctx.companyId, "contracts", "C");

  // Crear contract — defensivo ante columnas opcionales (snapshots,
  // pending_fields) que pueden no estar en producción.
  const fullContractPayload: Record<string, unknown> = {
    company_id: ctx.companyId,
    customer_id: p.customer_id,
    source_proposal_id: p.id,
    reference_code: referenceCode,
    plan_type: planType,
    duration_months: durationMonths,
    permanence_months: planType === "rental" ? durationMonths : null,
    total_cash_cents: totalCashCents,
    monthly_cents: monthlyCents,
    status: has_provisional_data ? "pending_data" : "pending_signature",
    has_provisional_data,
    customer_snapshot: cust,
    clauses_snapshot: clausesSnapshot,
    pending_fields: pending,
    created_by: ctx.userId,
    // Comercial responsable de la venta: por defecto el creador. Admin
    // puede reasignar después. Importante para que awardSalesBundleOnInstall
    // sepa a quién dar los puntos cuando se complete la instalación.
    assigned_user_id: ctx.userId,
    assigned_at: new Date().toISOString(),
    // Snapshot de financiera (Fase 4). Si no es renting o no hay
    // financier_id, todo queda en null.
    financier_id: p.financier_id ?? null,
    financier_payment_cents: p.financier_payment_cents ?? null,
    financier_term_months: p.financier_term_months ?? null,
    financier_coefficient: p.financier_coefficient ?? null,
    financier_residual_cents: p.financier_residual_cents ?? null,
    financier_reserve_cents: p.financier_reserve_cents ?? null,
  };
  let createdRow: { id: string } | null = null;
  {
    const r = await adminCheck
      .from("contracts")
      .insert(fullContractPayload as never)
      .select("id")
      .single();
    const cErr = r.error as { message?: string } | null;
    if (cErr && /column .* does not exist|has_provisional_data|customer_snapshot|clauses_snapshot|pending_fields|source_proposal_id|financier_/i.test(cErr.message ?? "")) {
      // Retry con payload mínimo (sin snapshots ni financier_*).
      const minimal: Record<string, unknown> = {
        company_id: ctx.companyId,
        customer_id: p.customer_id,
        reference_code: referenceCode,
        plan_type: planType,
        duration_months: durationMonths,
        permanence_months: planType === "rental" ? durationMonths : null,
        total_cash_cents: totalCashCents,
        monthly_cents: monthlyCents,
        status: has_provisional_data ? "pending_data" : "pending_signature",
        created_by: ctx.userId,
        assigned_user_id: ctx.userId,
      };
      const r2 = await adminCheck
        .from("contracts")
        .insert(minimal as never)
        .select("id")
        .single();
      if (r2.error) throw r2.error;
      createdRow = r2.data as { id: string };
    } else if (cErr) {
      // Otro clic creó el contrato de esta propuesta a la vez: se va a ese.
      if (/uniq_contracts_source_proposal|duplicate key/i.test(cErr.message ?? "")) {
        const { data: ganador } = await adminCheck
          .from("contracts")
          .select("id")
          .eq("source_proposal_id", proposalId)
          .eq("company_id", ctx.companyId)
          .is("deleted_at", null)
          .limit(1)
          .maybeSingle();
        if (ganador) return { contractId: (ganador as { id: string }).id, nuevo: false };
      }
      throw cErr;
    } else {
      createdRow = r.data as { id: string };
    }
  }
  if (!createdRow) throw new Error("No se pudo crear el contrato");
  const contractId = createdRow.id;
  // I26: si falla la copia de líneas o del plan de pagos, el contrato a
  // medias se deshace (antes quedaba un contrato sin líneas o sin pagos).
  const deshacerContrato = async (motivo: string): Promise<never> => {
    await adminCheck.from("contract_payments").delete().eq("contract_id", contractId).eq("company_id", ctx.companyId);
    await adminCheck.from("contract_items").delete().eq("contract_id", contractId).eq("company_id", ctx.companyId);
    await adminCheck.from("contracts").delete().eq("id", contractId).eq("company_id", ctx.companyId);
    throw new Error(`No se pudo crear el contrato: ${motivo}`);
  };

  // Copiar items desde proposal_items con TODA la configuración de la propuesta.
  // Mismo patrón defensivo que arriba: si la migración 20260503340000 no
  // está aplicada en BD, retry con columnas básicas.
  let items: unknown[] | null = null;
  // true si la propuesta no trae columnas de mantenimiento (BD muy antigua):
  // entonces las líneas del contrato tampoco llevan condiciones por máquina.
  let propuestaSinMant = false;
  {
    const COLS_PI =
      "product_id, product_name_snapshot, quantity, unit_price_cash_cents, display_order, installation_included, installation_price_cents, maintenance_included, maintenance_until_date, maintenance_price_cents, maintenance_periodicity_months, deposit_cents, charge_first_payment_now";
    // maintenance_indefinido (20261218100000) primero; sin la migración, sin él.
    let r = await supabase
      .from("proposal_items")
      .select(`${COLS_PI}, maintenance_indefinido`)
      .eq("proposal_id", p.id)
      .order("display_order");
    if (r.error && /maintenance_indefinido/i.test((r.error as { message?: string }).message ?? "")) {
      r = await supabase.from("proposal_items").select(COLS_PI).eq("proposal_id", p.id).order("display_order");
    }
    const itemsErr = r.error as { message?: string } | null;
    if (itemsErr && /column .* does not exist|installation_included|maintenance_included|deposit_cents|charge_first_payment_now/i.test(itemsErr.message ?? "")) {
      const r2 = await supabase
        .from("proposal_items")
        .select(
          "product_id, product_name_snapshot, quantity, unit_price_cash_cents, display_order",
        )
        .eq("proposal_id", p.id)
        .order("display_order");
      // Hidratar con valores por defecto (instalación incluida, sin mantenimiento)
      propuestaSinMant = true;
      items = ((r2.data ?? []) as Array<Record<string, unknown>>).map((it) => ({
        ...it,
        installation_included: true,
        installation_price_cents: null,
        maintenance_included: false,
        maintenance_until_date: null,
        maintenance_price_cents: null,
        maintenance_periodicity_months: null,
        deposit_cents: null,
        charge_first_payment_now: false,
      }));
    } else {
      items = r.data as unknown[] | null;
    }
  }
  type PI = {
    product_id: string;
    product_name_snapshot: string;
    quantity: number;
    unit_price_cash_cents: number | null;
    display_order: number;
    installation_included: boolean;
    installation_price_cents: number | null;
    maintenance_included: boolean;
    maintenance_until_date: string | null;
    /** Incluido sin fecha de fin (alquiler). Ausente sin la migración. */
    maintenance_indefinido?: boolean | null;
    maintenance_price_cents: number | null;
    maintenance_periodicity_months: number | null;
    deposit_cents: number | null;
    charge_first_payment_now: boolean;
  };
  const ps = (items ?? []) as PI[];

  // Varias direcciones: si alguna línea trae dirección, los pagos por línea
  // (fianza, 1ª cuota, instalación) se atan a su línea del contrato para que
  // cada instalación sepa qué es suyo. Sin direcciones, nada cambia.
  let hayDireccionesLinea = false;
  let lineasContratoPagos: Array<{ id: string; display_order: number | null }> | null = null;
  if (ps.length > 0) {
    const ids = ps.map((i) => i.product_id);
    const { data: prods } = await supabase.from("products").select("id, kind").in("id", ids);
    const kinds = new Map(
      ((prods ?? []) as { id: string; kind: string }[]).map((p) => [p.id, p.kind]),
    );
    const rows = ps.map((it, idx) => ({
      contract_id: contractId,
      company_id: ctx.companyId,
      product_id: it.product_id,
      quantity: it.quantity,
      product_name_snapshot: it.product_name_snapshot,
      product_kind_snapshot: kinds.get(it.product_id) ?? "equipment",
      unit_price_cents: it.unit_price_cash_cents ?? 0,
      display_order: idx,
    }));
    // Mantenimiento por máquina (2026-12-02): cada línea lleva sus
    // condiciones de mantenimiento en el MISMO insert (todas o ninguna). Sin
    // la migración, se reintenta sin ellas y el contrato sigue el camino de
    // siempre (por contrato). La copia al contrato de más abajo se mantiene.
    const ahoraMant = new Date();
    const rowsConMant = propuestaSinMant
      ? rows
      : rows.map((r, idx) => ({
          ...r,
          ...columnasLineaContrato(ps[idx]!, ahoraMant, durationMonths ?? null),
        }));
    let insItems = await adminCheck
      .from("contract_items")
      .insert(rowsConMant as never)
      .select("id, display_order");
    if (
      insItems.error &&
      /maintenance_|42703|schema cache|Could not find/i.test(
        `${insItems.error.code ?? ""} ${insItems.error.message ?? ""}`,
      )
    ) {
      insItems = await adminCheck
        .from("contract_items")
        .insert(rows as never)
        .select("id, display_order");
    }
    const { data: insertedContractItems, error: itemsInsErr } = insItems;
    if (itemsInsErr) {
      await deshacerContrato(`líneas del contrato (${itemsInsErr.message})`);
    }
    // Pack: propagar el vínculo padre-hijo (y el rol extra | complemento) de
    // proposal_items a contract_items. Lectura defensiva aparte para NO romper
    // la copia si las columnas no existen.
    const origenPack = await leerOrigenPack(supabase, "proposal_items", "proposal_id", p.id);
    if (origenPack) {
      await relinkCopiedItems(
        adminCheck,
        "contract_items",
        ctx.companyId,
        insertedContractItems as Array<{ id: string; display_order: number | null }>,
        origenPack,
      );
    }
    // Fase 14 (varias direcciones): la dirección de cada línea de la propuesta
    // pasa a contract_items.installation_address_id SOLO si la trae. Lectura
    // aparte y defensiva: sin la columna o sin direcciones no escribe nada.
    hayDireccionesLinea = await copiarDireccionesAlContrato(
      adminCheck,
      ctx.companyId,
      p.id,
      ps.map((it) => it.display_order),
      insertedContractItems as Array<{ id: string; display_order: number | null }>,
    );
    lineasContratoPagos = insertedContractItems as Array<{ id: string; display_order: number | null }>;

    // Propagar flags de mantenimiento al CONTRATO (no se hizo en el insert
    // inicial porque ps se carga después). Agregamos: maintenance_included
    // = true si CUALQUIER item lo lleva; periodicity = la de la LÍNEA que
    // lleva el mantenimiento (plan Horeca: no el Horeca, que no tiene
    // mantenimiento propio, sino su ósmosis/UF); months_included = duración
    // hasta maintenance_until_date (en meses) si está informada, fallback a
    // duration_months.
    const packPorOrden = new Map<number, { rol: string | null; padre: string | null }>();
    for (const o of origenPack ?? []) {
      if (o.display_order != null) {
        packPorOrden.set(o.display_order, { rol: o.pack_role ?? null, padre: o.parent_item_id });
      }
    }
    let tipoDe: (productId: string) => string | null = () => null;
    try {
      const { cargarCatalogoModelo } = await import("@/modules/equipos-modelo/datos");
      const { tipoEfectivoProducto } = await import("@/modules/equipos-modelo/logica");
      const cat = await cargarCatalogoModelo(ctx.companyId);
      tipoDe = (productId) => tipoEfectivoProducto(productId, cat);
    } catch (e) {
      console.error("[createContractFromProposal] tipos de equipo:", e);
    }
    const itemWithMaint = lineaQueLlevaMantenimiento(
      ps.map((it) => {
        const pk = packPorOrden.get(it.display_order);
        return {
          ...it,
          pack_role: esPackRole(pk?.rol) ? pk.rol : null,
          // Colgada sin rol de complemento = extra (lineaQueLlevaMantenimiento).
          parent_item_id: pk?.padre ?? null,
          tipo: tipoDe(it.product_id),
        };
      }),
    );
    if (itemWithMaint) {
      let monthsIncluded: number | null = null;
      if (itemWithMaint.maintenance_indefinido === true) {
        // «Indefinido» (alquiler): el tope de meses, sin fecha de fin.
        monthsIncluded = MESES_MANT_INDEFINIDO;
      } else if (itemWithMaint.maintenance_until_date) {
        const until = new Date(itemWithMaint.maintenance_until_date);
        const now = new Date();
        monthsIncluded = Math.max(
          1,
          Math.round(
            (until.getTime() - now.getTime()) / (1000 * 60 * 60 * 24 * 30.44),
          ),
        );
      }
      const maintenanceUpdate: Record<string, unknown> = {
        maintenance_included: true,
        maintenance_periodicity_months:
          itemWithMaint.maintenance_periodicity_months ?? 12,
        maintenance_months_included: monthsIncluded ?? durationMonths ?? 12,
      };
      try {
        await adminCheck
          .from("contracts")
          .update(maintenanceUpdate)
          .eq("id", contractId)
          .eq("company_id", ctx.companyId);
      } catch (e) {
        console.error(
          "[createContractFromProposal] update maintenance flags falló:",
          e,
        );
      }
    }
  }

  // === Generar pagos del contrato según plan ===
  const payments: Array<{
    concept: string;
    amount_cents: number;
    method: string;
    moment: string;
    /** Posición de la línea en la propuesta (= display_order en el contrato); sin ella, pago general. */
    linea?: number;
  }> = [];

  // 1) Plan contado: pago único total
  if (planType === "cash" && totalCashCents && totalCashCents > 0) {
    payments.push({
      concept: "Pago contado",
      amount_cents: totalCashCents,
      method: "transfer",
      moment: "on_signature",
    });
  }

  // 2) Fianzas (solo alquiler)
  if (planType === "rental") {
    for (const [linea, it] of ps.entries()) {
      if (it.deposit_cents && it.deposit_cents > 0) {
        payments.push({
          concept: `Fianza · ${it.product_name_snapshot}`,
          amount_cents: it.deposit_cents * it.quantity,
          method: "transfer",
          moment: "on_signature",
          linea,
        });
      }
    }
    // 3) 1ª cuota cobrada al firmar (si se marcó en propuesta)
    for (const [linea, it] of ps.entries()) {
      if (it.charge_first_payment_now && it.unit_price_cash_cents) {
        payments.push({
          concept: `1ª cuota · ${it.product_name_snapshot}`,
          amount_cents: (it.unit_price_cash_cents ?? 0) * it.quantity,
          method: "transfer",
          moment: "on_signature",
          linea,
        });
      }
    }
  }

  // 4) Instalación si NO está incluida
  for (const [linea, it] of ps.entries()) {
    if (
      !it.installation_included &&
      it.installation_price_cents &&
      it.installation_price_cents > 0
    ) {
      payments.push({
        concept: `Instalación · ${it.product_name_snapshot}`,
        amount_cents: it.installation_price_cents * it.quantity,
        method: "cash",
        moment: "on_installation",
        linea,
      });
    }
  }

  if (payments.length > 0) {
    // Idempotencia (decisión 2026-05-19): si esta action se ejecuta dos
    // veces para el mismo contract_id (race condition, doble click en
    // "Convertir propuesta a contrato"), no debe duplicar contract_payments.
    // Comprobamos si ya existen pagos antes de insertar.
    const { count: existingPayments } = await adminCheck
      .from("contract_payments")
      .select("id", { count: "exact", head: true })
      .eq("contract_id", contractId)
      .eq("company_id", ctx.companyId);
    if ((existingPayments ?? 0) === 0) {
      const filasPago = (conLinea: boolean) =>
        payments.map((pay) => ({
          contract_id: contractId,
          company_id: ctx.companyId,
          concept: pay.concept,
          amount_cents: pay.amount_cents,
          method: pay.method,
          moment: pay.moment,
          status: "pending",
          // Solo con direcciones por línea; si no, la clave no se envía.
          ...columnaLineaPago(conLinea && hayDireccionesLinea, pay.linea ?? null, lineasContratoPagos),
        }));
      let { error: payInsErr } = await adminCheck.from("contract_payments").insert(filasPago(true) as never);
      // Despliegue no atómico: sin la columna contract_item_id (migración
      // 20261202110000 sin aplicar) se insertan como siempre, sin atar.
      if (payInsErr && hayDireccionesLinea && /contract_item_id/i.test(payInsErr.message ?? "")) {
        ({ error: payInsErr } = await adminCheck.from("contract_payments").insert(filasPago(false) as never));
      }
      if (payInsErr) {
        await deshacerContrato(`plan de pagos (${payInsErr.message})`);
      }
    } else {
      console.warn(
        `[createContractFromProposal] contract ${contractId} ya tiene ${existingPayments} contract_payments — skip insert para evitar duplicados.`,
      );
    }
  }

  await supabase.from("events").insert({
    company_id: ctx.companyId,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.created",
    payload: { from_proposal: p.id },
    actor_user_id: ctx.userId,
  } as never);

  revalidatePath("/contratos");
  return { contractId, nuevo: true };
}
