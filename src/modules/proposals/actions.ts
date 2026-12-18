"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { proposalCreateSchema } from "./schemas";
import { linkItemsByParentIndex } from "@/shared/lib/packs/link-items";
import {
  columnaDireccion,
  conservarDirecciones,
  heredarDireccionDelPrincipal,
  validarDireccionesLineas,
} from "./direccion-lineas";
import {
  lineasConPrecio,
  normalizarLineasPack,
  sonComplementarios,
  tipoSinMantenimiento,
  validarComplementos,
} from "@/shared/lib/packs/complemento";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import type { ProposalDetail, ProposalItem, ProposalListItem } from "./types";
import { bumpLeadStatus, convertLeadToCustomerAction } from "@/modules/leads/actions";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { tienePermisoBd } from "@/shared/lib/auth/permiso-bd";
import {
  evaluatePriceFloors,
  proposalStatusError,
  PROPOSAL_ACCEPTABLE_STATUSES,
  PROPOSAL_SENDABLE_STATUSES,
  type PricePlanRow,
} from "./price-floors";

export async function listProposals(filters?: { status?: string }): Promise<ProposalListItem[]> {
  const session = await requireSession();
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibleUserIds = await resolveVisibleUserIds(session);
  if (visibleUserIds && visibleUserIds.length === 0) return [];

  const supabase = await createClient();
  let query = supabase
    .from("proposals")
    .select(
      "id, reference_code, status, customer_id, lead_id, total_cash_cents, validity_until, created_at, version_number, chosen_plan_type, chosen_duration_months, monthly_rental_cents, monthly_renting_min_cents",
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  // Nivel 3 ve solo las suyas; nivel 2 ve las suyas + las de su equipo
  // (resolveVisibleUserIds devuelve la lista vía team_assignments);
  // nivel 1 ve todas.
  if (visibleUserIds) {
    query = query.in("created_by", visibleUserIds);
  }
  if (filters?.status) query = query.eq("status", filters.status);
  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as Array<{
    id: string;
    reference_code: string | null;
    status: ProposalListItem["status"];
    customer_id: string | null;
    lead_id: string | null;
    total_cash_cents: number | null;
    validity_until: string | null;
    created_at: string;
    version_number: number;
    chosen_plan_type: "cash" | "rental" | "renting" | "financing" | null;
    chosen_duration_months: number | null;
    monthly_rental_cents: number | null;
    monthly_renting_min_cents: number | null;
  }>;
  if (rows.length === 0) return [];

  const proposalIds = rows.map((r) => r.id);
  const customerIds = rows.map((r) => r.customer_id).filter(Boolean) as string[];
  const leadIds = rows.map((r) => r.lead_id).filter(Boolean) as string[];

  const [custRes, leadRes, itemsRes, contractsRes] = await Promise.all([
    customerIds.length > 0
      ? supabase
          .from("customers")
          .select("id, party_kind, legal_name, trade_name, first_name, last_name")
          .in("id", customerIds)
      : Promise.resolve({ data: [] as never[] }),
    leadIds.length > 0
      ? supabase
          .from("leads")
          .select("id, party_kind, legal_name, trade_name, first_name, last_name")
          .in("id", leadIds)
      : Promise.resolve({ data: [] as never[] }),
    supabase
      .from("proposal_items")
      .select("proposal_id, product_name_snapshot, quantity, display_order")
      .in("proposal_id", proposalIds)
      .order("display_order"),
    supabase
      .from("contracts")
      .select("source_proposal_id")
      .in("source_proposal_id", proposalIds)
      .is("deleted_at", null),
  ]);

  type Party = {
    id: string;
    party_kind: "individual" | "company";
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
  };
  function nameOf(p: Party) {
    return p.party_kind === "company"
      ? p.trade_name || p.legal_name || "Sin nombre"
      : `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || "Sin nombre";
  }
  const cMap = new Map(
    ((custRes.data ?? []) as Party[]).map((p) => [p.id, nameOf(p)]),
  );
  const lMap = new Map(((leadRes.data ?? []) as Party[]).map((p) => [p.id, nameOf(p)]));

  // Resumen de productos por propuesta — primer producto + "+N más"
  const itemsByProposal = new Map<string, Array<{ name: string; qty: number }>>();
  for (const it of (itemsRes.data ?? []) as Array<{
    proposal_id: string;
    product_name_snapshot: string;
    quantity: number;
  }>) {
    const list = itemsByProposal.get(it.proposal_id) ?? [];
    list.push({ name: it.product_name_snapshot, qty: it.quantity });
    itemsByProposal.set(it.proposal_id, list);
  }

  const withContract = new Set(
    ((contractsRes.data ?? []) as { source_proposal_id: string | null }[])
      .map((c) => c.source_proposal_id)
      .filter(Boolean) as string[],
  );

  return rows.map((r) => {
    const items = itemsByProposal.get(r.id) ?? [];
    let summary: string | null = null;
    if (items.length > 0 && items[0]) {
      const first = items[0]!;
      summary = first.qty > 1 ? `${first.qty}× ${first.name}` : first.name;
      if (items.length > 1) summary += ` +${items.length - 1}`;
    }
    const monthly =
      r.chosen_plan_type === "rental"
        ? r.monthly_rental_cents
        : r.chosen_plan_type === "renting"
          ? r.monthly_renting_min_cents
          : null;
    return {
      ...r,
      customer_or_lead_name: r.customer_id
        ? cMap.get(r.customer_id) ?? "Cliente"
        : r.lead_id
          ? `Lead: ${lMap.get(r.lead_id) ?? "?"}`
          : "—",
      product_summary: summary,
      chosen_plan_type: r.chosen_plan_type,
      duration_months: r.chosen_duration_months,
      monthly_cents: monthly,
      has_contract: withContract.has(r.id),
    };
  });
}

export async function getProposal(id: string): Promise<ProposalDetail> {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("proposals")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();
  if (error) throw error;
  const p = data as ProposalDetail & {
    customer_or_lead_name?: string;
    company_id?: string;
  };
  // Backfill: si no tiene reference_code, generarlo ahora (one-shot)
  if (!p.reference_code && p.company_id) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const admin = createAdminClient() as any;
      // Contador atómico (auditoría 2026-10-01 I25). [decide] Año actual de
      // Madrid, no el de created_at: el contador es por año en curso.
      const code = await siguienteReferencia(admin, p.company_id, "proposals", "P");
      await admin
        .from("proposals")
        .update({ reference_code: code })
        .eq("id", id)
        .eq("company_id", p.company_id);
      p.reference_code = code;
    } catch {
      /* fail-soft */
    }
  }
  // Resolver nombre
  let name = "—";
  if (p.customer_id) {
    const { data: c } = await supabase
      .from("customers")
      .select("party_kind, legal_name, trade_name, first_name, last_name")
      .eq("id", p.customer_id)
      .single();
    if (c) {
      const cc = c as {
        party_kind: "individual" | "company";
        legal_name: string | null;
        trade_name: string | null;
        first_name: string | null;
        last_name: string | null;
      };
      name =
        cc.party_kind === "company"
          ? cc.trade_name || cc.legal_name || "Sin nombre"
          : `${cc.first_name ?? ""} ${cc.last_name ?? ""}`.trim() || "Sin nombre";
    }
  } else if (p.lead_id) {
    // Self-healing: si el lead ya fue convertido a cliente, mover esta
    // propuesta al cliente (la policy proposals_update_draft bloquea esto
    // si el status no es draft, así que usamos admin client).
    const { data: leadConv } = await supabase
      .from("leads")
      .select("converted_to_customer_id, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("id", p.lead_id)
      .single();
    const lc = leadConv as
      | {
          converted_to_customer_id: string | null;
          party_kind: "individual" | "company";
          legal_name: string | null;
          trade_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }
      | null;
    if (lc?.converted_to_customer_id) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const admin = createAdminClient() as any;
        await admin
          .from("proposals")
          .update({ customer_id: lc.converted_to_customer_id, lead_id: null })
          .eq("id", id);
        p.customer_id = lc.converted_to_customer_id;
        p.lead_id = null;
        const { data: c } = await supabase
          .from("customers")
          .select("party_kind, legal_name, trade_name, first_name, last_name")
          .eq("id", lc.converted_to_customer_id)
          .single();
        if (c) {
          const cc = c as {
            party_kind: "individual" | "company";
            legal_name: string | null;
            trade_name: string | null;
            first_name: string | null;
            last_name: string | null;
          };
          name =
            cc.party_kind === "company"
              ? cc.trade_name || cc.legal_name || "Sin nombre"
              : `${cc.first_name ?? ""} ${cc.last_name ?? ""}`.trim() || "Sin nombre";
        }
        return { ...p, customer_or_lead_name: name };
      } catch {
        /* fall through to lead label */
      }
    }
    const l = lc;
    if (l) {
      const ll = l as {
        party_kind: "individual" | "company";
        legal_name: string | null;
        trade_name: string | null;
        first_name: string | null;
        last_name: string | null;
      };
      name =
        "Lead: " +
        (ll.party_kind === "company"
          ? ll.trade_name || ll.legal_name || "Sin nombre"
          : `${ll.first_name ?? ""} ${ll.last_name ?? ""}`.trim() || "Sin nombre");
    }
  }
  return { ...p, customer_or_lead_name: name };
}

export interface ProposalPaymentOption {
  id: string;
  plan_type: "cash" | "rental" | "renting" | "financing";
  duration_months: number | null;
  monthly_cents: number | null;
  total_cents: number;
  permanence_months: number | null;
  deposit_cents: number;
  installation_fee_cents: number;
  first_payment_cents: number | null;
  maintenance_included: boolean;
  maintenance_periodicity_months: number | null;
  is_recommended: boolean;
  display_order: number;
}

export async function getProposalPaymentOptions(
  proposalId: string,
): Promise<ProposalPaymentOption[]> {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("proposal_payment_options")
    .select(
      "id, plan_type, duration_months, monthly_cents, total_cents, permanence_months, deposit_cents, installation_fee_cents, first_payment_cents, maintenance_included, maintenance_periodicity_months, is_recommended, display_order",
    )
    .eq("proposal_id", proposalId)
    .order("display_order");
  if (error) {
    // Defensa-en-profundidad: si la tabla no existe en BD (migración 20260501121200
    // no aplicada o schema cache de PostgREST obsoleta) devolvemos vacío en lugar
    // de reventar la página entera. PGRST205 = tabla no encontrada en cache.
    const code = (error as { code?: string }).code;
    const msg = (error as { message?: string }).message ?? "";
    if (code === "PGRST205" || /could not find the table|does not exist/i.test(msg)) {
      console.warn("[getProposalPaymentOptions] proposal_payment_options no disponible:", msg);
      return [];
    }
    throw error;
  }
  return ((data as ProposalPaymentOption[] | null) ?? []);
}

export async function getProposalItems(proposalId: string): Promise<ProposalItem[]> {
  await requireSession();
  const supabase = await createClient();
  // Intentamos traer todos los campos de configuración (instalación,
  // mantenimiento, fianza, 1ª cuota). Si el schema no tiene alguna columna
  // (migración 20260503340000 no aplicada) caemos al select básico.
  const fullSelect =
    "id, proposal_id, product_id, product_name_snapshot, quantity, unit_price_cash_cents, notes, parent_item_id, installation_included, installation_price_cents, maintenance_included, maintenance_until_date, maintenance_price_cents, maintenance_periodicity_months, deposit_cents, charge_first_payment_now";
  // pack_role (migración 20261127100000) y maintenance_indefinido
  // (20261218100000) primero; si no existen, sin ellos.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let r: any = await supabase
    .from("proposal_items")
    .select(`${fullSelect}, pack_role, maintenance_indefinido`)
    .eq("proposal_id", proposalId)
    .order("display_order");
  if (r.error && /maintenance_indefinido/i.test((r.error as { message?: string }).message ?? "")) {
    r = await supabase
      .from("proposal_items")
      .select(`${fullSelect}, pack_role`)
      .eq("proposal_id", proposalId)
      .order("display_order");
  }
  if (r.error && /pack_role/i.test((r.error as { message?: string }).message ?? "")) {
    r = await supabase
      .from("proposal_items")
      .select(fullSelect)
      .eq("proposal_id", proposalId)
      .order("display_order");
  }
  if (r.error) {
    const code = (r.error as { code?: string }).code;
    const msg = (r.error as { message?: string }).message ?? "";
    if (code === "42703" || /column .* does not exist/i.test(msg)) {
      const fb = await supabase
        .from("proposal_items")
        .select(
          "id, proposal_id, product_id, product_name_snapshot, quantity, unit_price_cash_cents, notes",
        )
        .eq("proposal_id", proposalId)
        .order("display_order");
      if (fb.error) throw fb.error;
      return (fb.data ?? []) as ProposalItem[];
    }
    throw r.error;
  }
  return (r.data ?? []) as ProposalItem[];
}

/**
 * Alta de propuesta. Devuelve el id; NO redirige salvo en el camino de
 * auto_accept con cliente, donde createContractFromProposal redirige al
 * contrato (lanza NEXT_REDIRECT).
 */
/**
 * Pack con complemento (plan Horeca): normaliza padre y rol de cada línea,
 * deja el complemento a precio incluido (0) y quita el mantenimiento a las
 * líneas de un tipo sin mantenimiento propio (Horeca). Fail-soft: si no se
 * puede leer el catálogo, solo normaliza el pack.
 */
/** Mantenimiento «indefinido»: solo en alquiler y con el mantenimiento incluido. */
function esIndefinidoLinea(
  it: { maintenance_included: boolean; maintenance_indefinido?: boolean | null },
  isRental: boolean,
): boolean {
  return isRental && it.maintenance_included && it.maintenance_indefinido === true;
}

async function prepararLineasPropuesta<
  T extends {
    product_id: string;
    unit_price_cents: number;
    parent_index?: number | null;
    pack_role?: "extra" | "complemento" | null;
    maintenance_included: boolean;
    maintenance_until_date: string | null;
    maintenance_price_cents?: number | null;
    maintenance_periodicity_months?: number | null;
  },
>(companyId: string, items: T[]): Promise<T[]> {
  // El rol «complemento» que llega del navegador no se da por bueno: solo si
  // la migración está aplicada y el par es compatible de verdad. Si no, baja a
  // «extra» con su precio (antes de normalizar, que es quien pone el 0).
  let validadas: T[];
  try {
    const { cargarInfoComplementos, complementoDisponible } = await import(
      "@/modules/products/complementos-datos"
    );
    const disponible = await complementoDisponible();
    const info = disponible ? await cargarInfoComplementos(companyId) : new Map();
    validadas = validarComplementos(items, disponible, (padre, hijo) =>
      sonComplementarios(info.get(padre), info.get(hijo)),
    );
  } catch (e) {
    console.error("[propuesta] validar complementos:", e);
    validadas = validarComplementos(items, false, () => false);
  }
  const norm = normalizarLineasPack(validadas);
  try {
    const { cargarCatalogoModelo } = await import("@/modules/equipos-modelo/datos");
    const { tipoEfectivoProducto } = await import("@/modules/equipos-modelo/logica");
    const cat = await cargarCatalogoModelo(companyId);
    return norm.map((it) =>
      tipoSinMantenimiento(tipoEfectivoProducto(it.product_id, cat))
        ? {
            ...it,
            maintenance_included: false,
            maintenance_until_date: null,
            maintenance_price_cents: null,
            maintenance_periodicity_months: null,
          }
        : it,
    );
  } catch (e) {
    console.error("[propuesta] tipos de equipo:", e);
    return norm;
  }
}

async function crearPropuesta(input: unknown): Promise<string> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");

  const { rateLimit } = await import("@/shared/lib/rate-limit");
  rateLimit(`proposal_create:${session.user_id}`, 20, 60_000);

  const parsed = parseOrFriendly(proposalCreateSchema, input, "Propuesta");
  if (parsed.lead_id) {
    // Lead bloqueado (alta a distancia rechazada): no se le propone nada.
    const { exigirLeadNoBloqueado } = await import("@/modules/leads/bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, parsed.lead_id);
  }
  parsed.items = await prepararLineasPropuesta(session.company_id, parsed.items);
  // Fase 14 (varias direcciones): sin direcciones en las líneas no hace nada.
  parsed.items = heredarDireccionDelPrincipal(parsed.items);
  await validarDireccionesLineas(createAdminClient(), session.company_id, parsed.customer_id, parsed.items);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  // Total = suma cuota * cantidad por todas las líneas (la cuota representa
  // cash si plan=cash, mensual si rental/renting). Para mostrar también en
  // las columnas de monthly se calcula aparte abajo.
  const lineTotal = (it: typeof parsed.items[number]) =>
    it.unit_price_cents * it.quantity;
  const planTotal = parsed.items.reduce((s, it) => s + lineTotal(it), 0);

  // Detectar si la propuesta requiere aprobación: comparar cuota con mínimo
  // autorizado del plan correspondiente para cada producto.
  // Suelos de precio (auditoría 2026-10-01 I27): mínimo autorizado →
  // aprobación; mínimo absoluto (contado) → no se puede guardar.
  let requiresApproval = false;
  if (parsed.items.length > 0) {
    const productIds = Array.from(new Set(parsed.items.map((i) => i.product_id)));
    const { data: plans, error: plansErr } = await supabase
      .from("product_pricing_plans")
      .select("product_id, plan_type, min_authorized_cents, absolute_min_cents, duration_months")
      .in("product_id", productIds)
      .eq("plan_type", parsed.chosen_plan_type)
      .eq("is_active", true);
    if (plansErr) throw new Error(toActionError(plansErr, "propuesta: planes de precio"));
    // El complemento va a precio incluido (0): no cuenta para los suelos.
    const floors = evaluatePriceFloors(lineasConPrecio(parsed.items), (plans ?? []) as PricePlanRow[], {
      planType: parsed.chosen_plan_type,
      durationMonths: parsed.chosen_duration_months,
    });
    if (floors.belowAbsolute) {
      throw new Error(
        `Hay un precio por debajo del mínimo absoluto del producto (${(floors.belowAbsolute.min_cents / 100).toFixed(2).replace(".", ",")} €). Ni con aprobación se puede vender más barato.`,
      );
    }
    requiresApproval = floors.requiresApproval;
  }

  // Mapear total a la columna correcta según plan
  const isCash = parsed.chosen_plan_type === "cash";
  const isRenting = parsed.chosen_plan_type === "renting";
  const isRental = parsed.chosen_plan_type === "rental";

  // Generar reference_code "P-YYYY-NNNN" con el contador atómico por empresa
  // (auditoría 2026-10-01 I25: el máximo + 1 repetía números con dos altas a
  // la vez y ordenaba como texto). Admin client + company_id de la sesión.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminForCode = createAdminClient() as any;
  const referenceCode = await siguienteReferencia(
    adminForCode,
    session.company_id,
    "proposals",
    "P",
  );

  const insertPayload: Record<string, unknown> = {
    company_id: session.company_id,
    customer_id: parsed.customer_id || null,
    lead_id: parsed.lead_id || null,
    reference_code: referenceCode,
    status: requiresApproval ? "pending_approval" : "draft",
    validity_until: parsed.validity_until || null,
    chosen_plan_type: parsed.chosen_plan_type,
    chosen_duration_months: parsed.chosen_duration_months,
    requires_approval: requiresApproval,
    total_cash_cents: isCash ? planTotal : null,
    monthly_renting_min_cents: isRenting ? planTotal : null,
    monthly_rental_cents: isRental ? planTotal : null,
    notes: parsed.notes || null,
    created_by: session.user_id,
    version_number: 1,
    // Datos de financiera (solo si renting y vienen rellenos).
    financier_id: isRenting ? parsed.financier_id ?? null : null,
    financier_payment_cents: isRenting
      ? parsed.financier_payment_cents ?? null
      : null,
    financier_term_months: isRenting
      ? parsed.financier_term_months ?? parsed.chosen_duration_months ?? null
      : null,
    financier_coefficient: isRenting ? parsed.financier_coefficient ?? null : null,
    financier_residual_cents: isRenting
      ? parsed.financier_residual_cents ?? null
      : null,
    financier_reserve_cents: isRenting
      ? parsed.financier_reserve_cents ?? null
      : null,
  };

  // INSERT defensivo: si las columnas de financiera aún no están en el
  // schema cache, las quitamos y reintentamos para no bloquear el alta.
  const FIN_KEYS = [
    "financier_id",
    "financier_payment_cents",
    "financier_term_months",
    "financier_coefficient",
    "financier_residual_cents",
    "financier_reserve_cents",
  ];
  // Superauditoría 2026-12-03 (I3): la propuesta se escribe con el cliente de
  // servicio (la RLS ya no deja crearla con el JWT del usuario, que podía
  // ponerle cualquier estado o importe). El permiso que exigía la política de
  // INSERT (app.can('proposals','create')) se comprueba aquí; estado, importes
  // y suelos de precio salen de este mismo código.
  if (!(await tienePermisoBd(adminForCode, session, "proposals", "create"))) {
    throw new Error("No tienes permiso para crear propuestas");
  }
  let res = await adminForCode
    .from("proposals")
    .insert(insertPayload)
    .select("id")
    .single();
  if (
    res.error &&
    /financier_|schema cache|Could not find/i.test(res.error.message ?? "")
  ) {
    for (const k of FIN_KEYS) delete insertPayload[k];
    res = await adminForCode
      .from("proposals")
      .insert(insertPayload)
      .select("id")
      .single();
  }
  const { data, error } = res;
  if (error) throw error;
  const proposalId = (data as { id: string }).id;

  // Snapshot nombres
  const productIds = parsed.items.map((i) => i.product_id);
  const { data: prods } = await supabase
    .from("products")
    .select("id, name")
    .in("id", productIds);
  const nameMap = new Map(
    ((prods ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]),
  );

  const itemRows = parsed.items.map((it, i) => ({
    proposal_id: proposalId,
    company_id: session.company_id,
    product_id: it.product_id,
    quantity: it.quantity,
    product_name_snapshot: nameMap.get(it.product_id) ?? "Producto",
    unit_price_cash_cents: it.unit_price_cents,
    installation_included: it.installation_included,
    installation_price_cents: it.installation_included ? null : it.installation_price_cents,
    maintenance_included: it.maintenance_included,
    // «Indefinido» solo en alquiler y con el mantenimiento incluido; entonces
    // no hay fecha de fin (2026-12-18).
    maintenance_indefinido: esIndefinidoLinea(it, isRental),
    maintenance_until_date:
      it.maintenance_included && !esIndefinidoLinea(it, isRental) ? it.maintenance_until_date : null,
    maintenance_price_cents: it.maintenance_included ? null : it.maintenance_price_cents,
    // La periodicidad se guarda también con el mantenimiento incluido: el
    // formulario la pide y el contrato la necesita (antes se perdía y el
    // contrato salía siempre a 12 meses).
    maintenance_periodicity_months: it.maintenance_periodicity_months ?? null,
    deposit_cents: isRental ? it.deposit_cents : null,
    charge_first_payment_now: isRental ? it.charge_first_payment_now : false,
    display_order: i,
    // Fase 14 (varias direcciones): la clave solo va si la línea trae dirección.
    ...columnaDireccion(it),
  }));
  // Las líneas se escriben con el cliente admin (auditoría 2026-12-03, I2):
  // la RLS de escritura de proposal_items exige propuesta en draft y permiso
  // de editar, y una propuesta recién creada puede nacer en pending_approval
  // (bajo mínimo) o por alguien con permiso de crear pero no de editar. La
  // comprobación es la del alta de arriba: proposalId es la propuesta que
  // esta misma petición acaba de insertar (con el permiso comprobado), en su
  // empresa, y cada línea lleva company_id de la sesión.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminLineas = createAdminClient() as any;
  const { data: insertedItems, error: itemsErr } = await adminLineas
    .from("proposal_items")
    .insert(itemRows)
    .select("id, display_order");
  if (itemsErr) {
    // Sin líneas la propuesta no vale para nada (total sin desglose, contrato
    // vacío al aceptarla): la quitamos y avisamos, en vez de dejarla a medias.
    console.error("[createProposal] proposal_items:", itemsErr);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (createAdminClient() as any)
      .from("proposals")
      .delete()
      .eq("id", proposalId)
      .eq("company_id", session.company_id);
    throw new Error(
      `No se han podido guardar las líneas de la propuesta: ${toActionError(itemsErr, "createProposal items")}`,
    );
  }
  // Pack: enlazar extras a su equipo principal (parent_index del cliente).
  await linkItemsByParentIndex(
    adminLineas,
    "proposal_items",
    session.company_id,
    insertedItems,
    parsed.items.map((it) => it.parent_index ?? null),
    parsed.items.map((it) => it.pack_role ?? null),
  );

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "proposal",
    subject_id: proposalId,
    kind: "proposal.created",
    payload: {
      items: parsed.items.length,
      plan: parsed.chosen_plan_type,
      requires_approval: requiresApproval,
    },
    actor_user_id: session.user_id,
  });

  if (parsed.lead_id) {
    await bumpLeadStatus(parsed.lead_id, "proposal_created");
  }

  // Bajo el mínimo autorizado: aviso a la oficina (Superauditoría 2026-12-03,
  // B2). Si quien la crea puede aprobarla y la acepta directamente (abajo),
  // el aviso sobra: solo se manda cuando de verdad se queda esperando.
  const autoAprobada =
    parsed.auto_accept &&
    (session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("commercial_director") ||
      session.roles.includes("telemarketing_director") ||
      session.roles.includes("technical_director"));
  if (requiresApproval && !autoAprobada) {
    const { avisarPropuestaPendiente } = await import("./avisos-aprobacion");
    await avisarPropuestaPendiente(session.company_id, proposalId, referenceCode);
  }

  // Modo "Contrato directo" (Escenario B): el cliente aceptó las
  // condiciones de palabra. Se acepta la propuesta y se genera el
  // contrato en el mismo paso, saltando aprobación si aplica.
  if (parsed.auto_accept) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // Si requiere aprobación, lo flag-eamos como aprobado por nivel 1-2
    // si el actor lo es; si no es nivel 1-2, dejamos en pending_approval
    // y avisamos sin redirigir al contrato.
    const isUpper =
      session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("commercial_director") ||
      session.roles.includes("telemarketing_director") ||
      session.roles.includes("technical_director");
    if (requiresApproval && !isUpper) {
      // Comercial nivel 3 con precio bajo mínimo. NO podemos saltarnos.
      revalidatePath("/propuestas");
      return proposalId;
    }
    await admin
      .from("proposals")
      .update({
        status: "accepted",
        accepted_at: new Date().toISOString(),
        ...(requiresApproval
          ? {
              requires_approval: false,
              approved_by: session.user_id,
              approved_at: new Date().toISOString(),
            }
          : {}),
      })
      .eq("id", proposalId);
    await admin.from("events").insert({
      company_id: session.company_id!,
      subject_type: "proposal",
      subject_id: proposalId,
      kind: "proposal.accepted",
      payload: { auto_accept: true },
      actor_user_id: session.user_id,
    });
    // Si la propuesta venía de lead, convertir lead → cliente y mover
    // proposals (mismo flujo que markProposalAccepted).
    let customerIdForContract: string | null = parsed.customer_id ?? null;
    if (parsed.lead_id && !customerIdForContract) {
      try {
        customerIdForContract = await convertLeadToCustomerAction(parsed.lead_id);
        await admin
          .from("proposals")
          .update({ customer_id: customerIdForContract, lead_id: null })
          .eq("id", proposalId);
      } catch {
        /* fall through — el contrato no se podrá generar sin cliente */
      }
    }
    if (customerIdForContract) {
      // Generar contrato. createContractFromProposal hace redirect al
      // detalle del contrato cuando termina, así que no necesitamos otro.
      revalidatePath("/clientes");
      revalidatePath(`/clientes/${customerIdForContract}`);
      const { createContractFromProposal } = await import("@/modules/contracts/actions");
      await createContractFromProposal(proposalId);
      // No alcanzamos esta línea — redirect interno
    }
  }

  revalidatePath("/propuestas");
  revalidatePath("/clientes");
  return proposalId;
}

/** Alta desde el formulario: crea y redirige a la ficha (comportamiento de siempre). */
export async function createProposalAction(input: unknown) {
  const proposalId = await crearPropuesta(input);
  redirect(`/propuestas/${proposalId}` as never);
}

/**
 * Alta que DEVUELVE el id en vez de redirigir, para quien crea una propuesta
 * desde otro flujo (p. ej. convertir una propuesta de ahorro). Antes savings
 * tenía que sacar el id del digest del NEXT_REDIRECT. auto_accept se fuerza a
 * false: ese camino acaba redirigiendo al contrato.
 */
export async function createProposalReturningIdAction(
  input: unknown,
): Promise<{ ok: true; proposal_id: string } | { ok: false; error: string }> {
  try {
    const base = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const proposalId = await crearPropuesta({ ...base, auto_accept: false });
    return { ok: true, proposal_id: proposalId };
  } catch (e) {
    return { ok: false, error: toActionError(e, "createProposalReturningId") };
  }
}

/**
 * Actualiza una propuesta existente. Solo permitida si NO está en estado
 * terminal (rejected/expired/superseded/accepted) — para esas hay que
 * crear una nueva. Reusa la misma lógica de validación + cálculo de
 * totales que createProposal.
 *
 * Estrategia: UPDATE proposals + DELETE+INSERT proposal_items. Mantiene
 * reference_code, customer_id, lead_id (no se editan).
 */
async function actualizarPropuesta(proposalId: string, input: unknown): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");
  const parsed = parseOrFriendly(proposalCreateSchema, input, "Propuesta");
  parsed.items = await prepararLineasPropuesta(session.company_id, parsed.items);
  // Fase 14 (varias direcciones): sin direcciones en las líneas no hace nada.
  parsed.items = heredarDireccionDelPrincipal(parsed.items);
  await validarDireccionesLineas(createAdminClient(), session.company_id, parsed.customer_id, parsed.items);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Verificar que la propuesta existe y es editable
  const { data: existing } = await supabase
    .from("proposals")
    .select("id, status, company_id, reference_code")
    .eq("id", proposalId)
    .is("deleted_at", null)
    .maybeSingle();
  const e = existing as { id: string; status: string; company_id: string; reference_code?: string | null } | null;
  if (!e) throw new Error("Propuesta no encontrada");
  if (e.company_id !== session.company_id) throw new Error("Otra empresa");
  if (["rejected", "expired", "superseded", "accepted"].includes(e.status)) {
    throw new Error(
      "Esta propuesta no se puede editar (estado terminal). Crea una nueva.",
    );
  }

  const lineTotal = (it: typeof parsed.items[number]) =>
    it.unit_price_cents * it.quantity;
  const planTotal = parsed.items.reduce((s, it) => s + lineTotal(it), 0);

  // Detectar requiresApproval (mismo cálculo que en create)
  // Suelos de precio (auditoría 2026-10-01 I27): mínimo autorizado →
  // aprobación; mínimo absoluto (contado) → no se puede guardar.
  let requiresApproval = false;
  if (parsed.items.length > 0) {
    const productIds = Array.from(new Set(parsed.items.map((i) => i.product_id)));
    const { data: plans, error: plansErr } = await supabase
      .from("product_pricing_plans")
      .select("product_id, plan_type, min_authorized_cents, absolute_min_cents, duration_months")
      .in("product_id", productIds)
      .eq("plan_type", parsed.chosen_plan_type)
      .eq("is_active", true);
    if (plansErr) throw new Error(toActionError(plansErr, "propuesta: planes de precio"));
    // El complemento va a precio incluido (0): no cuenta para los suelos.
    const floors = evaluatePriceFloors(lineasConPrecio(parsed.items), (plans ?? []) as PricePlanRow[], {
      planType: parsed.chosen_plan_type,
      durationMonths: parsed.chosen_duration_months,
    });
    if (floors.belowAbsolute) {
      throw new Error(
        `Hay un precio por debajo del mínimo absoluto del producto (${(floors.belowAbsolute.min_cents / 100).toFixed(2).replace(".", ",")} €). Ni con aprobación se puede vender más barato.`,
      );
    }
    requiresApproval = floors.requiresApproval;
  }

  const isCash = parsed.chosen_plan_type === "cash";
  const isRenting = parsed.chosen_plan_type === "renting";
  const isRental = parsed.chosen_plan_type === "rental";

  // Si la propuesta editada cae bajo mínimo y antes no, vuelve a pending_approval.
  // Si era pending_approval y ahora ya cumple, vuelve a draft.
  let newStatus = e.status;
  if (requiresApproval && e.status !== "pending_approval") {
    newStatus = "pending_approval";
  } else if (!requiresApproval && e.status === "pending_approval") {
    newStatus = "draft";
  }

  const updatePayload: Record<string, unknown> = {
    status: newStatus,
    validity_until: parsed.validity_until || null,
    chosen_plan_type: parsed.chosen_plan_type,
    chosen_duration_months: parsed.chosen_duration_months,
    requires_approval: requiresApproval,
    total_cash_cents: isCash ? planTotal : null,
    monthly_renting_min_cents: isRenting ? planTotal : null,
    monthly_rental_cents: isRental ? planTotal : null,
    notes: parsed.notes || null,
  };

  const r = await admin
    .from("proposals")
    .update(updatePayload)
    .eq("id", proposalId);
  if (r.error) throw new Error(r.error.message);
  // Pasa a esperar aprobación ahora (antes no lo estaba): aviso a la oficina
  // (B2). Si ya estaba pendiente, no se repite.
  if (newStatus === "pending_approval" && e.status !== "pending_approval") {
    const { avisarPropuestaPendiente } = await import("./avisos-aprobacion");
    await avisarPropuestaPendiente(session.company_id, proposalId, e.reference_code ?? null);
  }

  // Varias direcciones (B.3.7, TOCA CLÁSICO condicional): el formulario
  // clásico no envía la dirección de cada línea; si la propuesta ya tenía
  // direcciones, se conservan por producto y orden. Si no tenía ninguna, las
  // líneas quedan EXACTAMENTE como llegan. El asistente manda la marca
  // direcciones_gestionadas y entonces vale lo que envía.
  if (!parsed.direcciones_gestionadas) {
    const { data: antes, error: antesErr } = await admin
      .from("proposal_items")
      .select("product_id, display_order, installation_address_id")
      .eq("proposal_id", proposalId)
      .eq("company_id", session.company_id);
    if (!antesErr && antes?.length) {
      const conservadas = conservarDirecciones(
        antes as Array<{ product_id: string; display_order: number | null; installation_address_id: string | null }>,
        parsed.items,
      );
      if (conservadas !== parsed.items) {
        try {
          await validarDireccionesLineas(admin, session.company_id, parsed.customer_id, conservadas);
          parsed.items = conservadas;
        } catch (eDir) {
          // Alguna ya no es válida (borrada): mejor la principal que fallar.
          console.error("[updateProposal] conservar direcciones:", eDir);
        }
      }
    }
  }

  // Reemplazar items: DELETE + INSERT (comprobando errores: antes un fallo
  // del insert dejaba la propuesta SIN líneas y nadie se enteraba).
  const del = await admin
    .from("proposal_items")
    .delete()
    .eq("proposal_id", proposalId)
    .eq("company_id", session.company_id);
  if (del.error) throw new Error(toActionError(del.error, "updateProposal delete items"));

  const productIds = parsed.items.map((i) => i.product_id);
  const { data: prods } = await supabase
    .from("products")
    .select("id, name")
    .in("id", productIds);
  const nameMap = new Map(
    ((prods ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]),
  );

  const itemRows = parsed.items.map((it, i) => ({
    proposal_id: proposalId,
    company_id: session.company_id,
    product_id: it.product_id,
    quantity: it.quantity,
    product_name_snapshot: nameMap.get(it.product_id) ?? "Producto",
    unit_price_cash_cents: it.unit_price_cents,
    installation_included: it.installation_included,
    installation_price_cents: it.installation_included ? null : it.installation_price_cents,
    maintenance_included: it.maintenance_included,
    // «Indefinido» solo en alquiler y con el mantenimiento incluido; entonces
    // no hay fecha de fin (2026-12-18).
    maintenance_indefinido: esIndefinidoLinea(it, isRental),
    maintenance_until_date:
      it.maintenance_included && !esIndefinidoLinea(it, isRental) ? it.maintenance_until_date : null,
    maintenance_price_cents: it.maintenance_included ? null : it.maintenance_price_cents,
    // La periodicidad se guarda también con el mantenimiento incluido: el
    // formulario la pide y el contrato la necesita (antes se perdía y el
    // contrato salía siempre a 12 meses).
    maintenance_periodicity_months: it.maintenance_periodicity_months ?? null,
    deposit_cents: isRental ? it.deposit_cents : null,
    charge_first_payment_now: isRental ? it.charge_first_payment_now : false,
    display_order: i,
    ...columnaDireccion(it),
  }));
  if (itemRows.length > 0) {
    const { data: insertedItems, error: itemsErr } = await admin
      .from("proposal_items")
      .insert(itemRows)
      .select("id, display_order");
    if (itemsErr) {
      throw new Error(
        `La propuesta se ha guardado pero sus líneas NO: vuelve a guardarla. (${toActionError(itemsErr, "updateProposal items")})`,
      );
    }
    await linkItemsByParentIndex(
      admin,
      "proposal_items",
      session.company_id,
      insertedItems,
      parsed.items.map((it) => it.parent_index ?? null),
      parsed.items.map((it) => it.pack_role ?? null),
    );
  }

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "proposal",
    subject_id: proposalId,
    kind: "proposal.updated",
    payload: {
      items: parsed.items.length,
      plan: parsed.chosen_plan_type,
      duration: parsed.chosen_duration_months,
      requires_approval: requiresApproval,
    },
    actor_user_id: session.user_id,
  });

  revalidatePath("/propuestas");
  revalidatePath(`/propuestas/${proposalId}`);
}

/** Edición desde el formulario: actualiza y redirige a la ficha (comportamiento de siempre). */
export async function updateProposalAction(proposalId: string, input: unknown) {
  await actualizarPropuesta(proposalId, input);
  redirect(`/propuestas/${proposalId}` as never);
}

/**
 * Edición que NO redirige, para quien actualiza una propuesta desde otro
 * flujo (asistente AS, paso «Tarifas»). Misma validación, suelos de precio y
 * estados editables que `updateProposalAction`; el error vuelve como dato.
 */
export async function updateProposalSinRedirigirSafeAction(
  proposalId: string,
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await actualizarPropuesta(proposalId, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "updateProposalSinRedirigir") };
  }
}

/**
 * Aprueba una propuesta en estado pending_approval (solo nivel 1/2).
 * Tras aprobar pasa a 'draft' para que el comercial decida cuándo enviarla.
 */
export async function approveProposalAction(id: string): Promise<void> {
  const session = await requireSession();
  const isUpper =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("technical_director") ||
    session.roles.includes("telemarketing_director");
  if (!isUpper) throw new Error("Solo nivel 1 o 2 puede validar propuestas");
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client: la policy proposals_update_draft sólo permite UPDATE
  // cuando status='draft'. La propuesta está en pending_approval y el
  // update fallaba silenciosamente — el toast salía pero el estado no
  // cambiaba. Usamos service_role para bypassar RLS aquí.
  // SEGURIDAD: admin salta RLS → filtrar por company_id para no aprobar
  // propuestas de otra empresa.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const r = await admin
    .from("proposals")
    .update({
      status: "draft",
      requires_approval: false,
      approved_by: session.user_id,
      approved_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .eq("status", "pending_approval")
    .select("id, reference_code, created_by");
  if (r.error) throw new Error(r.error.message);
  // Aviso al comercial que la creó (B2), solo si de verdad estaba pendiente:
  // aprobar dos veces no avisa dos veces.
  const aprobada = ((r.data ?? []) as Array<{ reference_code: string | null; created_by: string | null }>)[0];
  if (aprobada) {
    const { avisarPropuestaResuelta } = await import("./avisos-aprobacion");
    await avisarPropuestaResuelta({
      companyId: session.company_id,
      proposalId: id,
      referencia: aprobada.reference_code,
      creadaPor: aprobada.created_by,
      actorId: session.user_id,
      resultado: "aprobada",
    });
  }
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "proposal",
    subject_id: id,
    kind: "proposal.approved",
    payload: {},
    actor_user_id: session.user_id,
  });
  revalidatePath(`/propuestas/${id}`);
  revalidatePath("/propuestas");
}

/** Rechaza una aprobación. Vuelve a borrador con marca para revisar. */
export async function rejectApprovalAction(id: string, reason?: string): Promise<void> {
  const session = await requireSession();
  const isUpper =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("telemarketing_director");
  if (!isUpper) throw new Error("Solo nivel 1 o 2 puede rechazar aprobaciones");
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client por la misma razón que approveProposalAction.
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const r = await admin
    .from("proposals")
    .update({
      status: "draft",
      notes: reason ? `[Aprobación rechazada] ${reason}` : null,
    })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .eq("status", "pending_approval")
    .select("id, reference_code, created_by");
  if (r.error) throw new Error(r.error.message);
  const rechazada = ((r.data ?? []) as Array<{ reference_code: string | null; created_by: string | null }>)[0];
  if (rechazada) {
    const { avisarPropuestaResuelta } = await import("./avisos-aprobacion");
    await avisarPropuestaResuelta({
      companyId: session.company_id,
      proposalId: id,
      referencia: rechazada.reference_code,
      creadaPor: rechazada.created_by,
      actorId: session.user_id,
      resultado: "rechazada",
      motivo: reason ?? null,
    });
  }
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "proposal",
    subject_id: id,
    kind: "proposal.approval_rejected",
    payload: { reason: reason ?? null },
    actor_user_id: session.user_id,
  });
  revalidatePath(`/propuestas/${id}`);
}

export async function markProposalSent(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client: la policy proposals_update_draft sólo permite UPDATE
  // cuando status='draft'. Si el flujo se reabre desde sent o pending,
  // o si hay race entre dos comerciales, el UPDATE silente falla.
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // Visibilidad con el cliente del USUARIO (RLS): un comercial con alcance
  // propio no puede enviar propuestas de otros (auditoría 2026-10-01 I27).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data: prop } = await supabase
    .from("proposals")
    .select("lead_id, status")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!prop) throw new Error("Propuesta no encontrada o no pertenece a tu empresa");
  // Guarda de estado: no se envía una propuesta pendiente de aprobación ni una
  // ya cerrada (auditoría 2026-10-01 I27).
  const statusErr = proposalStatusError("send", (prop as { status: string }).status);
  if (statusErr) throw new Error(statusErr);
  const r = await admin
    .from("proposals")
    .update({ status: "sent", sent_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .in("status", [...PROPOSAL_SENDABLE_STATUSES])
    .select("id");
  if (r.error) throw new Error(toActionError(r.error, "markProposalSent"));
  if (!r.data || (r.data as unknown[]).length === 0) {
    throw new Error("La propuesta ha cambiado de estado mientras tanto. Recarga la página.");
  }
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "proposal",
    subject_id: id,
    kind: "proposal.sent",
    payload: {},
    actor_user_id: session.user_id,
  });
  const leadId = (prop as { lead_id: string | null } | null)?.lead_id;
  if (leadId) await bumpLeadStatus(leadId, "proposal_sent");
  revalidatePath(`/propuestas/${id}`);
  revalidatePath("/propuestas");
}

/**
 * Acepta la propuesta. Si está vinculada a un lead, convierte el lead en
 * cliente (crea customer + mueve direcciones), supersede el resto de
 * propuestas del mismo lead y devuelve el customer_id para redirect.
 * Si está vinculada a un cliente existente, sólo marca aceptada.
 */
export async function markProposalAccepted(id: string): Promise<{ customer_id: string | null }> {
  const session = await requireSession();
  // Admin client: la policy proposals_update_draft sólo permite UPDATE si
  // status='draft'. La propuesta arranca en 'sent' o 'pending_approval' →
  // el UPDATE silente fallaba y el toast salía OK pero seguía sin aceptar.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  if (!session.company_id) throw new Error("Sin empresa");
  // Lectura con RLS: solo se acepta lo que el usuario puede ver.
  const { data: prop } = await supabase
    .from("proposals")
    .select("id, lead_id, customer_id, status")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!prop) throw new Error("Propuesta no encontrada");
  const p = prop as {
    id: string;
    lead_id: string | null;
    customer_id: string | null;
    status: string;
  };
  // Guarda de estado (auditoría 2026-10-01 I27): antes se podía aceptar una
  // propuesta en pending_approval, saltándose la aprobación.
  const statusErr = proposalStatusError("accept", p.status);
  if (statusErr) throw new Error(statusErr);

  // Update condicional: si otro usuario la ha cambiado entre la lectura y
  // aquí (aceptada dos veces, rechazada...), no se pisa.
  const r1 = await admin
    .from("proposals")
    .update({ status: "accepted", accepted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .in("status", [...PROPOSAL_ACCEPTABLE_STATUSES])
    .select("id");
  if (r1.error) throw new Error(toActionError(r1.error, "markProposalAccepted"));
  if (!r1.data || (r1.data as unknown[]).length === 0) {
    throw new Error("La propuesta ha cambiado de estado mientras tanto. Recarga la página.");
  }

  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "proposal",
    subject_id: id,
    kind: "proposal.accepted",
    payload: {},
    actor_user_id: session.user_id,
  });

  // Si la propuesta era para un lead, supersede las hermanas del MISMO lead
  // y CONVIERTE el lead en cliente directamente para que el flujo sea
  // continuo (acepta → cliente con banner "Generar contrato").
  let customerId: string | null = p.customer_id;
  if (p.lead_id) {
    // Admin: la policy bloquearía las hermanas en sent/pending_approval.
    await admin
      .from("proposals")
      .update({
        status: "rejected",
        rejected_at: new Date().toISOString(),
        rejected_reason: "Otra propuesta del mismo lead aceptada",
        superseded_at: new Date().toISOString(),
        superseded_by_id: id,
      })
      .eq("lead_id", p.lead_id)
      .eq("company_id", session.company_id)
      .neq("id", id)
      .in("status", ["draft", "sent", "pending_approval"]);

    // Conversión a cliente en el mismo paso. convertLeadToCustomerAction
    // ya es idempotente: si el lead ya tenía customer, devuelve el id.
    if (!customerId) {
      try {
        customerId = await convertLeadToCustomerAction(p.lead_id);
        // Asegurar que esta propuesta queda vinculada al cliente
        await admin
          .from("proposals")
          .update({ customer_id: customerId, lead_id: null })
          .eq("id", id)
          .eq("company_id", session.company_id);
      } catch (e) {
        // Si falla la conversión, dejamos la propuesta como aceptada y
        // el usuario podrá convertir más tarde con el botón "Pasar a
        // contrato". Registramos el fallo como evento para que admin
        // lo detecte (antes era silent fail completo).
        console.error("[markProposalAccepted] convertLeadToCustomer failed:", e);
        try {
          await admin.from("events").insert({
            company_id: session.company_id,
            subject_type: "proposal",
            subject_id: id,
            kind: "proposal.accepted_without_customer",
            payload: {
              error: e instanceof Error ? e.message : String(e),
              lead_id: p.lead_id,
              note: "La propuesta quedó aceptada pero el lead no se convirtió. Pasar a cliente desde la ficha del lead.",
            },
            actor_user_id: session.user_id,
          });
          // Notificar a admin para que actúe
          const { data: admins } = await admin
            .from("user_roles")
            .select("user_id")
            .eq("company_id", session.company_id)
            .in("role_key", ["company_admin", "commercial_director"])
            .is("revoked_at", null);
          for (const a of ((admins ?? []) as Array<{ user_id: string }>)) {
            await admin.from("notifications").insert({
              company_id: session.company_id,
              recipient_user_id: a.user_id,
              kind: "proposal.accepted_without_customer",
              severity: "warning",
              title: "Propuesta aceptada sin cliente",
              body: "Una propuesta de un lead se aceptó pero la conversión a cliente falló. Conviértelo manualmente.",
              subject_type: "proposal",
              subject_id: id,
            });
          }
        } catch {
          /* fail-soft del log */
        }
      }
    }
  }

  // PUNTOS: decisión usuario 2026-05-10 — los puntos se otorgan SOLO al
  // completar la instalación (cuando se cierra el ciclo entero). Aceptar
  // propuesta es un hito INFORMATIVO: queda en eventos pero NO suma
  // puntos. Si el ciclo se interrumpe (cancelación), el comercial nunca
  // cobra los puntos por esta propuesta. La lógica de award se ejecuta en
  // installations.completeInstallation → awardSalesBundleOnInstall.

  revalidatePath(`/propuestas/${id}`);
  revalidatePath("/propuestas");
  if (customerId) revalidatePath(`/clientes/${customerId}`);
  return { customer_id: customerId };
}

/**
 * Paso explícito "Pasar a contrato" una vez la propuesta está aceptada.
 * Si era para un lead, primero lo convierte a cliente. Devuelve customer_id.
 *
 * El generador de contrato propiamente dicho corre en otro flujo (puede ser
 * inmediato si chosen_plan_type=cash, o una pantalla intermedia para
 * confirmar datos en alquiler/renting).
 */
export async function convertAcceptedProposalToCustomerAction(
  proposalId: string,
): Promise<{ customer_id: string }> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data: prop } = await supabase
    .from("proposals")
    .select("id, status, lead_id, customer_id")
    .eq("id", proposalId)
    .maybeSingle();
  if (!prop) throw new Error("Propuesta no encontrada");
  const p = prop as {
    id: string;
    status: string;
    lead_id: string | null;
    customer_id: string | null;
  };
  if (p.status !== "accepted") throw new Error("La propuesta debe estar aceptada");

  let customerId = p.customer_id;
  if (!customerId && p.lead_id) {
    // Comprobar si el lead ya tiene customer (caso de versiones anteriores donde
    // markProposalAccepted convertía automáticamente)
    const { data: lead } = await supabase
      .from("leads")
      .select("converted_to_customer_id")
      .eq("id", p.lead_id)
      .maybeSingle();
    const existing = (lead as { converted_to_customer_id: string | null } | null)
      ?.converted_to_customer_id;
    // Admin client: la policy proposals_update_draft bloquea updates a
    // propuestas en estado accepted, así que el move lead→customer falla
    // silenciosamente con el cliente de usuario.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    if (existing) {
      customerId = existing;
      await admin
        .from("proposals")
        .update({ customer_id: customerId, lead_id: null })
        .eq("id", proposalId);
    } else {
      customerId = await convertLeadToCustomerAction(p.lead_id);
      // convertLeadToCustomerAction ya mueve TODAS las propuestas del lead;
      // confirmamos que la nuestra quedó vinculada
      await admin
        .from("proposals")
        .update({ customer_id: customerId, lead_id: null })
        .eq("id", proposalId);
    }
  }
  if (!customerId) throw new Error("No hay cliente asociado");
  revalidatePath(`/propuestas/${proposalId}`);
  revalidatePath(`/clientes/${customerId}`);
  return { customer_id: customerId };
}

/**
 * Devuelve las propuestas de un cliente concreto.
 */
export async function listProposalsByCustomer(customerId: string): Promise<ProposalListItem[]> {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("proposals")
    .select(
      "id, reference_code, status, customer_id, lead_id, total_cash_cents, validity_until, created_at, version_number",
    )
    .eq("customer_id", customerId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const rows = (data ?? []) as ProposalListItem[];
  // Marcar propuestas que ya generaron contrato — para esconder "Generar contrato"
  let withContract = new Set<string>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const { data: cs } = await supabase
      .from("contracts")
      .select("source_proposal_id")
      .in("source_proposal_id", ids)
      .is("deleted_at", null);
    withContract = new Set(
      ((cs ?? []) as { source_proposal_id: string | null }[])
        .map((c) => c.source_proposal_id)
        .filter(Boolean) as string[],
    );
  }
  return rows.map((r) => ({
    ...r,
    customer_or_lead_name: "",
    has_contract: withContract.has(r.id),
  }));
}

/**
 * Devuelve las propuestas de un lead concreto.
 */
export async function listProposalsByLead(leadId: string): Promise<ProposalListItem[]> {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("proposals")
    .select(
      "id, reference_code, status, customer_id, lead_id, total_cash_cents, validity_until, created_at, version_number",
    )
    .eq("lead_id", leadId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  return ((data ?? []) as ProposalListItem[]).map((r) => ({
    ...r,
    customer_or_lead_name: "",
  }));
}

export async function markProposalRejected(id: string, reason?: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client: la policy proposals_update_draft sólo permite UPDATE si
  // status='draft'. La propuesta puede estar en 'sent' o 'pending_approval'
  // cuando se rechaza → silent fail con cliente RLS-bound.
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const r = await admin
    .from("proposals")
    .update({
      status: "rejected",
      rejected_at: new Date().toISOString(),
      rejected_reason: reason ?? null,
    })
    .eq("id", id)
    .eq("company_id", session.company_id);
  if (r.error) throw new Error(r.error.message);
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "proposal",
    subject_id: id,
    kind: "proposal.rejected",
    payload: { reason: reason ?? null },
    actor_user_id: session.user_id,
  });
  revalidatePath(`/propuestas/${id}`);
  revalidatePath("/propuestas");
}

/**
 * Soft-delete de una propuesta. Solo permitido si la propuesta NO ha
 * generado contrato (no se puede borrar si ya pasó a contrato — eso
 * dejaría el contrato huérfano).
 */
export type DeleteProposalResult = { ok: true } | { ok: false; error: string };

export async function deleteProposalAction(id: string): Promise<DeleteProposalResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    // Comprobar que la propuesta es de la empresa y no tiene contrato
    const { data: prop } = await admin
      .from("proposals")
      .select("id, company_id, status")
      .eq("id", id)
      .maybeSingle();
    const p = prop as { id: string; company_id: string; status: string } | null;
    if (!p) return { ok: false, error: "Propuesta no encontrada" };
    if (p.company_id !== session.company_id) return { ok: false, error: "Otra empresa" };

    const { count } = await admin
      .from("contracts")
      .select("id", { count: "exact", head: true })
      .eq("source_proposal_id", id)
      .is("deleted_at", null);
    if ((count ?? 0) > 0) {
      return {
        ok: false,
        error: "No se puede eliminar: ya hay un contrato generado a partir de esta propuesta.",
      };
    }

    const r = await admin
      .from("proposals")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", id);
    if (r.error) return { ok: false, error: r.error.message };

    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "proposal",
      subject_id: id,
      kind: "proposal.deleted",
      payload: { from_status: p.status },
      actor_user_id: session.user_id,
    });

    revalidatePath("/propuestas");
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    console.error("[deleteProposal]", e);
    return { ok: false, error: msg };
  }
}

/**
 * Versión result-type de markProposalRejected para llamar desde listado
 * (en el detalle ya existe la versión que lanza throw).
 */
export async function rejectProposalFromListAction(
  id: string,
  reason?: string,
): Promise<DeleteProposalResult> {
  try {
    await markProposalRejected(id, reason);
    revalidatePath("/propuestas");
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    return { ok: false, error: msg };
  }
}

// ============================================================================
// Safe wrappers (result pattern) — añadidos 2026-05-20
// ============================================================================

/**
 * Wrapper Safe de createProposalAction (auditoría 2026-10-01 I7): en
 * producción Next oculta el mensaje de un throw y el comercial veía un
 * genérico en vez de "Propuesta · items: Añade al menos un producto". El éxito
 * redirige (NEXT_REDIRECT), que toActionError relanza.
 */
export async function createProposalSafeAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await createProposalAction(input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "createProposal") };
  }
}

export async function updateProposalSafeAction(
  proposalId: string,
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateProposalAction(proposalId, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function approveProposalSafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await approveProposalAction(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markProposalAcceptedSafeAction(
  id: string,
): Promise<
  | { ok: true; customer_id: string | null }
  | { ok: false; error: string }
> {
  try {
    const r = await markProposalAccepted(id);
    return { ok: true, customer_id: r.customer_id };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markProposalSentSafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markProposalSent(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Duplica una propuesta existente — clona todos sus items y nace en
 * estado "draft". Útil para reutilizar trabajo con un cliente similar.
 */
export async function duplicateProposalAction(
  proposalId: string,
): Promise<
  | { ok: true; new_proposal_id: string }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: src } = await admin
      .from("proposals")
      .select("*")
      .eq("id", proposalId)
      .maybeSingle();
    if (!src) return { ok: false, error: "Propuesta no encontrada" };
    const s = src as Record<string, unknown>;
    if (s.company_id !== session.company_id) {
      return { ok: false, error: "Propuesta de otra empresa" };
    }

    // Insertar copia con status draft + sin firma/aceptación
    const copy: Record<string, unknown> = { ...s };
    delete copy.id;
    delete copy.created_at;
    delete copy.updated_at;
    delete copy.reference_code;
    delete copy.sent_at;
    delete copy.accepted_at;
    delete copy.rejected_at;
    delete copy.contract_id;
    delete copy.deleted_at;
    delete copy.deleted_reason;
    delete copy.deleted_by_user_id;
    copy.status = "draft";
    copy.created_by = session.user_id;
    copy.notes = `Duplicada de #${(s.reference_code as string) ?? proposalId.slice(0, 8)}`;

    const { data: newRow, error: insErr } = await admin
      .from("proposals")
      .insert(copy)
      .select("id")
      .single();
    if (insErr) return { ok: false, error: insErr.message };
    const newId = (newRow as { id: string }).id;

    // Clonar items
    const { data: items } = await admin
      .from("proposal_items")
      .select("*")
      .eq("proposal_id", proposalId);
    type IT = Record<string, unknown>;
    const itemsCopy = ((items ?? []) as IT[]).map((it) => {
      const c = { ...it };
      delete c.id;
      delete c.created_at;
      c.proposal_id = newId;
      return c;
    });
    if (itemsCopy.length > 0) {
      await admin.from("proposal_items").insert(itemsCopy);
    }

    // Evento
    try {
      await admin.from("events").insert({
        company_id: session.company_id,
        subject_type: "proposal",
        subject_id: newId,
        kind: "proposal.created",
        payload: { duplicated_from: proposalId },
        actor_user_id: session.user_id,
      });
    } catch {
      /* */
    }
    revalidatePath("/propuestas");
    return { ok: true, new_proposal_id: newId };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markProposalRejectedSafeAction(
  id: string,
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markProposalRejected(id, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function rejectApprovalSafeAction(
  id: string,
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await rejectApprovalAction(id, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function convertAcceptedProposalToCustomerSafeAction(
  proposalId: string,
): Promise<
  | { ok: true; customer_id: string }
  | { ok: false; error: string }
> {
  try {
    const r = await convertAcceptedProposalToCustomerAction(proposalId);
    return { ok: true, customer_id: r.customer_id };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
