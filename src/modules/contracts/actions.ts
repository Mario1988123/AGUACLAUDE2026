"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { isModuleActiveForCompany } from "@/shared/lib/auth/module-guard";
import type { ContractDetail, ContractListItem } from "./types";
import { notifyContractSigned } from "@/modules/notifications/notifier";
import { autoScheduleMaintenanceForContract } from "@/modules/maintenance/auto-schedule";
import { leerOrigenPack, relinkCopiedItems } from "@/shared/lib/packs/link-items";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { mesMadrid } from "@/modules/scheduling/fechas-madrid";
import { insertarRegistrosVenta, resolverVendedorVenta } from "@/modules/sales/vendedor-venta";
import { tienePermisoBd } from "@/shared/lib/auth/permiso-bd";
import { importesPorRegistroVenta } from "@/modules/sales/reparto-venta";

export async function listContracts(filters?: {
  status?: string;
  plan_type?: string;
  missing_financier?: boolean;
  limit?: number;
  offset?: number;
}): Promise<ContractListItem[]> {
  const session = await requireSession();
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibleUserIds = await resolveVisibleUserIds(session);
  // Si no es admin/director y no tiene userIds visibles, devolvemos vacío.
  if (visibleUserIds && visibleUserIds.length === 0) return [];

  const supabase = await createClient();
  const limit = Math.min(500, filters?.limit ?? 50);
  const offset = Math.max(0, filters?.offset ?? 0);
  // Query defensiva: financier_id se añadió en migración tardía. Si no
  // está en el cache de PostgREST, retry sin él.
  const FULL_COLS =
    "id, reference_code, status, customer_id, plan_type, total_cash_cents, monthly_cents, signed_at, created_at, financier_id";
  const BASE_COLS =
    "id, reference_code, status, customer_id, plan_type, total_cash_cents, monthly_cents, signed_at, created_at";
  async function runQuery(cols: string) {
    let q = supabase
      .from("contracts")
      .select(cols)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (visibleUserIds) q = q.in("created_by", visibleUserIds);
    if (filters?.status) q = q.eq("status", filters.status);
    if (filters?.plan_type) q = q.eq("plan_type", filters.plan_type);
    if (filters?.missing_financier && cols.includes("financier_id")) {
      q = q.eq("plan_type", "renting").is("financier_id", null);
    }
    return q;
  }
  let { data, error } = await runQuery(FULL_COLS);
  if (error && /financier_id|column .* does not exist/i.test(error.message ?? "")) {
    const retry = await runQuery(BASE_COLS);
    data = retry.data;
    error = retry.error;
  }
  if (error) throw error;

  const rows = ((data ?? []) as unknown) as Array<{
    id: string;
    reference_code: string | null;
    status: ContractListItem["status"];
    customer_id: string;
    plan_type: "cash" | "renting" | "rental";
    total_cash_cents: number | null;
    monthly_cents: number | null;
    signed_at: string | null;
    created_at: string;
    financier_id?: string | null;
  }>;
  if (rows.length === 0) return [];

  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const { data: cs } = await supabase
    .from("customers")
    .select("id, party_kind, legal_name, trade_name, first_name, last_name")
    .in("id", customerIds);
  type CC = {
    id: string;
    party_kind: "individual" | "company";
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
  };
  const nameMap = new Map(
    ((cs ?? []) as CC[]).map((c) => [
      c.id,
      c.party_kind === "company"
        ? c.trade_name || c.legal_name || "Sin nombre"
        : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Sin nombre",
    ]),
  );
  return rows.map((r) => ({
    ...r,
    customer_name: nameMap.get(r.customer_id) ?? "Cliente",
    financier_id: r.financier_id ?? null,
  }));
}

export async function getContract(id: string): Promise<ContractDetail> {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contracts")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();
  if (error) throw error;
  const c = data as ContractDetail & { company_id?: string };
  // Backfill reference_code C-YYYY-NNNN si está vacío (one-shot por contrato)
  if (!c.reference_code && c.company_id) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const admin = createAdminClient() as any;
      // I25: contador con bloqueo (siguienteReferencia), no max()+1 por texto.
      const code = await siguienteReferencia(admin, c.company_id, "contracts", "C");
      await admin
        .from("contracts")
        .update({ reference_code: code })
        .eq("id", id)
        .eq("company_id", c.company_id)
        .is("reference_code", null);
      c.reference_code = code;
    } catch {
      /* fail-soft */
    }
  }
  return c;
}

export async function getContractItems(contractId: string) {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract_items")
    .select("id, product_id, product_name_snapshot, quantity, unit_price_cents")
    .eq("contract_id", contractId)
    .order("display_order");
  if (error) throw error;
  return (data ?? []) as Array<{
    id: string;
    product_id: string;
    product_name_snapshot: string;
    quantity: number;
    unit_price_cents: number;
  }>;
}

export async function getContractPayments(contractId: string) {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract_payments")
    .select(
      "id, concept, amount_cents, method, moment, status, collected_at, validated_at, notes",
    )
    .eq("contract_id", contractId)
    .order("display_order");
  if (error) throw error;
  return (data ?? []) as Array<{
    id: string;
    concept: string;
    amount_cents: number;
    method: string;
    moment: string;
    status: string;
    collected_at: string | null;
    validated_at: string | null;
    notes: string | null;
  }>;
}

/**
 * Núcleo de «generar contrato desde propuesta»: crea el contrato y DEVUELVE
 * su id en vez de redirigir. Si la propuesta ya tiene contrato (o otro clic
 * lo acaba de crear), devuelve ese con `nuevo: false` y no crea otro.
 * Lo usan `createContractFromProposal` (redirige, comportamiento de siempre)
 * y `createContractFromProposalReturningIdAction` (asistente AS, fase 8).
 */
async function crearContratoDesdePropuesta(
  proposalId: string,
): Promise<{ contractId: string; nuevo: boolean }> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");

  const { rateLimit } = await import("@/shared/lib/rate-limit");
  rateLimit(`contract_create:${session.user_id}`, 20, 60_000);

  const supabase = await createClient();
  const { crearContratoDesdePropuestaNucleo } = await import("./crear-desde-propuesta-nucleo");
  return crearContratoDesdePropuestaNucleo(proposalId, {
    companyId: session.company_id,
    userId: session.user_id,
    lector: supabase,
    comprobarPermiso: (admin) => tienePermisoBd(admin, session, "contracts", "create"),
  });
}

/**
 * Crea un contrato desde una propuesta aceptada.
 * Copia items, calcula pagos básicos (1 pago contado por total) y deja
 * el contrato en pending_data si faltan datos del cliente.
 *
 * Redirige SIEMPRE a la ficha del contrato: al nuevo o, si la propuesta ya
 * tenía uno, al existente (como antes de partirla en núcleo + envoltorio).
 */
export async function createContractFromProposal(proposalId: string) {
  const { contractId } = await crearContratoDesdePropuesta(proposalId);
  redirect(`/contratos/${contractId}` as never);
}

/**
 * Lo mismo que `createContractFromProposal` pero DEVUELVE el id en vez de
 * redirigir (asistente AS, paso 4). Idempotente: si la propuesta ya tiene
 * contrato devuelve ese con `nuevo: false`.
 */
export async function createContractFromProposalReturningIdAction(
  proposalId: string,
): Promise<{ ok: true; contract_id: string; nuevo: boolean } | { ok: false; error: string }> {
  try {
    const r = await crearContratoDesdePropuesta(proposalId);
    return { ok: true, contract_id: r.contractId, nuevo: r.nuevo };
  } catch (e) {
    return { ok: false, error: toActionError(e, "createContractFromProposalReturningId") };
  }
}

/**
 * Limpia contract_payments duplicados de un contrato. Mismo concept +
 * mismo amount_cents + status=pending → deja solo el más antiguo.
 * Solo admin / director comercial.
 */
export async function cleanupDuplicateContractPaymentsAction(
  contractId: string,
): Promise<
  | { ok: true; removed: number }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const allowed =
      session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("commercial_director");
    if (!allowed) {
      return {
        ok: false,
        error: "Solo admin / dirección comercial puede limpiar duplicados.",
      };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: pays } = await admin
      .from("contract_payments")
      .select("id, concept, amount_cents, status, created_at")
      .eq("contract_id", contractId)
      .eq("company_id", session.company_id)
      .order("created_at", { ascending: true });
    type P = {
      id: string;
      concept: string;
      amount_cents: number;
      status: string;
      created_at: string;
    };
    const list = (pays ?? []) as P[];
    // Agrupar por (concept normalizado + amount). Mantenemos solo el
    // primero pending; si hay algún status distinto a pending, NO
    // borramos nada de ese grupo (porque ya hay actividad real).
    const groups = new Map<string, P[]>();
    for (const p of list) {
      const key = `${p.concept.trim().toLowerCase()}::${p.amount_cents}`;
      const arr = groups.get(key) ?? [];
      arr.push(p);
      groups.set(key, arr);
    }
    const toDelete: string[] = [];
    for (const arr of groups.values()) {
      if (arr.length <= 1) continue;
      // Si alguno NO es pending → no tocar el grupo (riesgo de borrar
      // pagos ya cobrados/validados).
      if (arr.some((p) => p.status !== "pending")) continue;
      // Borrar todos menos el primero
      for (let i = 1; i < arr.length; i++) toDelete.push(arr[i]!.id);
    }
    if (toDelete.length === 0) {
      return { ok: true, removed: 0 };
    }
    const { error } = await admin
      .from("contract_payments")
      .delete()
      .in("id", toDelete)
      .eq("company_id", session.company_id)
      .eq("status", "pending");
    if (error) return { ok: false, error: error.message };
    revalidatePath(`/contratos/${contractId}`);
    revalidatePath("/wallet");
    return { ok: true, removed: toDelete.length };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markContractSigned(id: string) {
  const session = await requireSession();
  // Admin client: la policy contracts_update_by_scope sólo permite UPDATE
  // si status IN (draft, pending_data, pending_signature). Si por race
  // condition o policy de scope el comercial no tiene permiso, el UPDATE
  // silenciaría y NO se firmaría el contrato. Mismo patrón que ya hemos
  // arreglado en otras acciones.
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  // SEGURIDAD: admin client salta RLS → verificar que el contrato es de tu
  // empresa antes de firmarlo (dispara wallet_entries, instalación,
  // sales_records, soft-delete del lead). Sin esto se podían firmar contratos
  // ajenos pasando su UUID.
  const { data: ownContract } = await admin
    .from("contracts")
    .select("id")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!ownContract) throw new Error("Contrato no encontrado o no pertenece a tu empresa");

  // Guard: contrato debe tener al menos un item antes de firmar (audit
  // final 2026-05-10). Antes se firmaba un contrato vacío y el flujo
  // posterior (sales_records, instalación) fallaba.
  const { count: itemsCount } = await admin
    .from("contract_items")
    .select("id", { count: "exact", head: true })
    .eq("contract_id", id);
  if ((itemsCount ?? 0) === 0) {
    throw new Error(
      "El contrato no tiene productos. Añade al menos un equipo antes de firmar.",
    );
  }
  // Forma de pago de las cuotas obligatoria (Mario 2026-12-04): todo contrato
  // con cuota mensual sale firmado con domiciliación o transferencia.
  {
    const { data: fp, error: fpErr } = await admin
      .from("contracts")
      .select("plan_type, monthly_cents, financier_id, payment_method_recurring")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (fpErr) throw new Error(fpErr.message);
    const { faltaFormaPago } = await import("./forma-pago");
    if (fp && faltaFormaPago(fp as Parameters<typeof faltaFormaPago>[0])) {
      throw new Error(
        "Falta la forma de pago de las cuotas (domiciliación o transferencia). Elígela antes de firmar.",
      );
    }
  }
  // Firma en persona: cliente y comercial tienen que haber firmado en la
  // pantalla (Mario 2026-11-26). La firma a distancia no pasa por aquí.
  {
    const { firmasQueFaltan } = await import("./firmas-dibujadas");
    const faltan = await firmasQueFaltan(admin, id);
    if (faltan.length > 0) {
      throw new Error(
        `Falta: ${faltan.join(" y ").toLowerCase()}. Fírmalo en «Completar contrato» → Firmas.`,
      );
    }
  }
  // Guard adicional: si el contrato es de domiciliación y el IBAN es
  // placeholder ES00, NO firmar. Antes se permitía y luego GoCardless
  // fallaba al intentar cobrar.
  // (la detección ES00 ya existe abajo — la reutilizamos para BLOQUEAR
  // el firmado si el plan es renting/rental)
  const { data: ctxValidate } = await admin
    .from("contracts")
    .select("customer_id, plan_type")
    .eq("id", id)
    .maybeSingle();
  const cv = ctxValidate as
    | { customer_id: string | null; plan_type: string | null }
    | null;
  if (
    cv?.customer_id &&
    (cv.plan_type === "rental" || cv.plan_type === "renting")
  ) {
    const { data: bk } = await admin
      .from("customer_bank_accounts")
      .select("iban")
      .eq("customer_id", cv.customer_id)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();
    const iban = (bk as { iban: string | null } | null)?.iban ?? null;
    if (!iban) {
      throw new Error(
        "Falta IBAN del cliente para domiciliar la cuota. Añade una cuenta bancaria antes de firmar.",
      );
    }
    // ES00 sigue permitiéndose como pendiente (decisión 2026-05-08): el
    // contrato se firma con flag has_provisional_data y se completa
    // luego. Validar formato básico ES + 22 chars.
    if (!/^ES\d{2}[\dA-Z]{20}$/i.test(iban.replace(/\s+/g, ""))) {
      throw new Error(
        "El IBAN del cliente no tiene formato español válido (ES + 22 caracteres).",
      );
    }
  }

  // Detectar si IBAN del cliente es ES00 (placeholder pendiente).
  // En ese caso marcamos has_provisional_data + pending_fields para
  // que se vea claramente que el contrato está firmado pero pendiente
  // de IBAN real (decisión usuario 2026-05-08).
  const { data: ctx } = await admin
    .from("contracts")
    .select("customer_id, plan_type")
    .eq("id", id)
    .maybeSingle();
  const ctxRow = ctx as
    | { customer_id: string | null; plan_type: string | null }
    | null;
  let provisionalIban = false;
  if (
    ctxRow?.customer_id &&
    (ctxRow.plan_type === "rental" || ctxRow.plan_type === "renting")
  ) {
    const { data: bk } = await admin
      .from("customer_bank_accounts")
      .select("iban, is_validated")
      .eq("customer_id", ctxRow.customer_id)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();
    const b = bk as { iban: string | null; is_validated: boolean | null } | null;
    if (b?.iban && (/^ES00/i.test(b.iban) || !b.is_validated)) {
      provisionalIban = true;
    }
  }

  // Decisión usuario 2026-05-19: si falta IBAN real (ES00 o no validado),
  // el contrato NO se firma "limpio" — pasa a 'pending_data'. Legalmente
  // un contrato firmado debe estar completo. Una vez el admin valide el
  // IBAN real, se promueve a 'signed' (ver validateContractIbanAction).
  const updates: Record<string, unknown> = {
    signed_at: new Date().toISOString(),
    signed_by_user_id: session.user_id,
  };
  if (provisionalIban) {
    updates.status = "pending_data";
    updates.has_provisional_data = true;
    updates.pending_fields = ["iban"];
  } else {
    updates.status = "signed";
    updates.has_provisional_data = false;
    updates.pending_fields = [];
  }

  // I26: update CONDICIONAL. Solo firma un contrato que aún no esté firmado;
  // si toca 0 filas (doble clic, otra pestaña o ya firmado en remoto) no se
  // repite nada de lo de abajo (sales_records, wallets, instalación…). Antes
  // volver a firmar un contrato `active` lo devolvía a `signed` y duplicaba
  // las ventas en objetivos y comisiones.
  const r = await admin
    .from("contracts")
    .update(updates)
    .eq("id", id)
    .eq("company_id", session.company_id)
    .in("status", ["draft", "pending_data", "pending_signature"])
    .is("signed_at", null)
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (((r.data ?? []) as unknown[]).length === 0) {
    throw new Error("Este contrato ya está firmado o ha cambiado de estado. Recarga la página.");
  }

  // I21: firmado en persona → las firmas remotas aún vivas de este contrato
  // dejan de servir (si no, el cliente podría "firmar" otra vez por el enlace).
  try {
    await admin
      .from("contract_remote_signatures")
      .update({ cancelled_at: new Date().toISOString() })
      .eq("contract_id", id)
      .eq("company_id", session.company_id)
      .is("signed_at", null)
      .is("cancelled_at", null);
  } catch (e) {
    console.error("[markContractSigned] cancelar firmas remotas vivas falló:", e);
  }

  // Auditoría 2026-12-03 I2: paso pending_data → signed con la instalación ya
  // cerrada (raro: instalada antes de firmar). Solo activa si hay una
  // instalación completada y la fecha de inicio ya llegó; si no, nada.
  if (updates.status === "signed") {
    try {
      const { activarContratoSiYaInstalado } = await import("./activacion-al-instalar-servidor");
      const { claveDiaMadrid } = await import("@/modules/scheduling/fechas-madrid");
      await activarContratoSiYaInstalado(admin, {
        contractId: id,
        companyId: session.company_id!,
        hoyIso: claveDiaMadrid(new Date()),
        actorUserId: session.user_id,
      });
    } catch (e) {
      console.error("[markContractSigned] activar si ya instalado:", e);
    }
  }

  // Cuando se firma el contrato, el lead origen (si existía) ya cumplió
  // su ciclo: lo soft-deleteamos para que desaparezca de /leads.
  // El cliente sigue visible en /clientes con todo su historial.
  // contractCustomerId se reutiliza más abajo al crear wallet_entries
  // (bug 2026-05-25: si no se setea customer_id, /wallet sale "—").
  let contractCustomerId: string | null = null;
  try {
    // Admin + company_id: con el cliente normal la RLS del lead (scope del
    // comercial) dejaba el UPDATE en 0 filas sin error y el lead no se
    // borraba nunca (mismo fallo que I6).
    const { data: contractRow } = await admin
      .from("contracts")
      .select("customer_id")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    contractCustomerId =
      (contractRow as { customer_id: string | null } | null)?.customer_id ??
      null;
    if (contractCustomerId) {
      const { data: cust } = await admin
        .from("customers")
        .select("source_lead_id")
        .eq("id", contractCustomerId)
        .eq("company_id", session.company_id)
        .maybeSingle();
      const sourceLeadId = (cust as { source_lead_id: string | null } | null)?.source_lead_id;
      if (sourceLeadId) {
        const { data: borrados, error: leadErr } = await admin
          .from("leads")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", sourceLeadId)
          .eq("company_id", session.company_id)
          .is("deleted_at", null)
          .select("id");
        if (leadErr) {
          console.error("[markContractSigned] borrar lead origen falló:", leadErr.message);
        } else if (((borrados ?? []) as unknown[]).length === 0) {
          console.warn("[markContractSigned] el lead origen ya estaba borrado o no es de la empresa:", sourceLeadId);
        }
      }
    }
  } catch (e) {
    console.error("[markContractSigned] lead origen:", e);
  }

  // Crear automáticamente wallet entries para todos los contract_payments
  // pendientes que no tengan ya una wallet entry asociada (decisión: al
  // firmar el contrato, los pagos previstos se materializan en Wallet).
  // Superauditoría 2026-12-03 (I3): con el cliente de servicio y la empresa
  // de la sesión (el contrato ya se ha comprobado arriba). La RLS ya no deja
  // crear apuntes «pendiente» ni enlazar pagos con el JWT del usuario.
  const { data: payments } = await admin
    .from("contract_payments")
    .select("id, concept, amount_cents, method, wallet_entry_id, contract_id")
    .eq("contract_id", id)
    .eq("company_id", session.company_id)
    .eq("status", "pending")
    .is("wallet_entry_id", null);

  type CP = {
    id: string;
    concept: string;
    amount_cents: number;
    method: string;
    wallet_entry_id: string | null;
    contract_id: string;
  };
  const list = (payments ?? []) as CP[];
  const { findLiveWalletEntryForPayment } = await import(
    "@/modules/wallet/entry-for-payment"
  );
  for (const p of list) {
    // Idempotencia (auditoría doble cobro): si una ejecución anterior insertó
    // la entry pero falló al enlazarla, reutilizamos esa entry y reparamos el
    // enlace en vez de duplicar el cobro.
    let entryId = await findLiveWalletEntryForPayment(
      admin,
      session.company_id!,
      p.id,
    );
    if (!entryId) {
      const { data: created } = await admin
        .from("wallet_entries")
        .insert({
          company_id: session.company_id!,
          contract_id: p.contract_id,
          contract_payment_id: p.id,
          // Bug 2026-05-25: faltaba customer_id → en /wallet salía "—"
          // en columna Cliente para los pagos creados al firmar el
          // contrato (no cuando el comercial usaba "Cobrar" después).
          customer_id: contractCustomerId,
          concept: p.concept,
          amount_cents: p.amount_cents,
          method: p.method,
          status: "pending",
        })
        .select("id")
        .single();
      if (!created) continue;
      entryId = (created as { id: string }).id;
    }
    await admin
      .from("contract_payments")
      .update({ wallet_entry_id: entryId })
      .eq("id", p.id)
      .eq("company_id", session.company_id);
  }

  // Generar mantenimientos automáticos según frecuencia del contrato.
  // Solo si la empresa tiene el módulo maintenance activo: si está OFF, el
  // contrato se firma igual sin agendar visitas invisibles (degradación suave).
  let scheduledCount = 0;
  if (await isModuleActiveForCompany(session.company_id!, "maintenance")) {
    try {
      const { scheduleMaintenanceForContract } = await import("./maintenance-scheduler");
      scheduledCount = await scheduleMaintenanceForContract(id);
    } catch {
      /* fail-soft: no bloquea la firma si la generación falla */
    }
  }

  // AUTO-CREAR INSTALACIÓN PENDIENTE: si todavía no hay instalación
  // para este contrato, la creamos en estado 'unscheduled' con los
  // items copiados. Así el comercial NO tiene que pulsar "Generar
  // instalación" — la instalación aparece directamente en /instalaciones
  // y se podrá programar fecha+instalador desde ahí.
  let installationCreated = false;
  try {
    // Solo auto-crear instalación si el módulo installations está activo en la
    // empresa. Si está OFF, el contrato se firma sin generar una instalación
    // que nadie podría gestionar (la página está oculta).
    const instModuleOn = await isModuleActiveForCompany(
      session.company_id!,
      "installations",
    );
    // Varias direcciones (17.2, «una instalación por dirección»): crea una
    // instalación por dirección ANTES del bloque de siempre, que entonces ve
    // que ya hay instalaciones y se salta. Sin multi_direccion, sin
    // reparto_instalacion = 'por_direccion' o con una sola dirección no hace
    // nada y todo sigue como hoy.
    // Si el reparto se encarga (también «ocupado»), NO se crea además la
    // instalación clásica (auditoría 2026-12-03 M1).
    let repartoManejado = false;
    if (instModuleOn) {
      const { crearInstalacionesPorDireccion } = await import("./instalaciones-por-direccion-servidor");
      if (
        await crearInstalacionesPorDireccion(admin, {
          contractId: id,
          companyId: session.company_id!,
          actorUserId: session.user_id,
          customerId: null,
        })
      ) {
        installationCreated = true;
        repartoManejado = true;
      }
    }
    const { count: instCount } = await admin
      .from("installations")
      .select("id", { count: "exact", head: true })
      .eq("contract_id", id)
      .is("deleted_at", null);
    if (instModuleOn && !repartoManejado && (instCount ?? 0) === 0) {
      // Generar reference_code I-YYYY-NNNN (I25: contador con bloqueo)
      const referenceCode = await siguienteReferencia(admin, session.company_id!, "installations", "I");

      const { data: contractFull } = await admin
        .from("contracts")
        .select("customer_id")
        .eq("id", id)
        .single();
      const cFull = contractFull as { customer_id: string | null } | null;

      // Crear la instalación SIN agendar. La firma del contrato NO
      // programa fecha — eso lo hace nivel 1/2 después, usando las
      // preferencias del cliente (preferred_install_dates/slot) que ya
      // quedaron guardadas en el contrato como sugerencia.
      // Respuesta 4 (2026-12-02): toda instalación nace con dirección: la
      // del contrato o, si no tiene, la principal del cliente.
      const { direccionPorDefectoDeContrato } = await import(
        "@/modules/installations/direccion-instalacion-servidor"
      );
      const addressId = await direccionPorDefectoDeContrato(admin, {
        companyId: session.company_id!,
        contractId: id,
        customerId: cFull?.customer_id ?? null,
      });
      const { data: instCreated } = await admin
        .from("installations")
        .insert({
          company_id: session.company_id!,
          kind: "normal",
          status: "unscheduled",
          scheduled_at: null,
          contract_id: id,
          customer_id: cFull?.customer_id ?? null,
          address_id: addressId,
          reference_code: referenceCode,
          created_by: session.user_id,
        })
        .select("id")
        .single();
      const newInstId = (instCreated as { id: string } | null)?.id;
      if (newInstId) {
        // Copiar items del contrato. Si falla la query o no hay items,
        // creamos un evento de alerta para que admin lo vea — no
        // queremos una instalación huérfana sin productos que confunda
        // al técnico cuando vaya a instalar.
        const { data: items, error: itemsErr } = await admin
          .from("contract_items")
          .select("product_id, quantity, display_order, notes")
          .eq("contract_id", id);
        if (itemsErr) {
          console.error("[markContractSigned] contract_items select:", itemsErr);
          try {
            await admin.from("events").insert({
              company_id: session.company_id!,
              subject_type: "installation",
              subject_id: newInstId,
              kind: "installation.items_missing",
              payload: {
                error: itemsErr.message,
                reason: "select failed",
              },
              actor_user_id: session.user_id,
            });
          } catch {
            /* fail-soft del log */
          }
        }
        const list = (items ?? []) as Array<{
          product_id: string;
          quantity: number;
          display_order: number;
          notes: string | null;
        }>;
        if (list.length > 0) {
          const insIt = await admin
            .from("installation_items")
            .insert(
              list.map((it) => ({
                installation_id: newInstId,
                company_id: session.company_id!,
                product_id: it.product_id,
                quantity: it.quantity,
                display_order: it.display_order,
                notes: it.notes,
              })),
            )
            .select("id, display_order");
          if (!insIt.error) {
            // Pack: propagar vínculo padre-hijo de contract_items a installation_items.
            const parentSrc = await leerOrigenPack(admin, "contract_items", "contract_id", id);
            if (parentSrc) {
              await relinkCopiedItems(
                admin,
                "installation_items",
                session.company_id!,
                insIt.data as Array<{ id: string; display_order: number | null }>,
                parentSrc,
              );
            }
          }
          if (insIt.error) {
            console.error("[markContractSigned] installation_items insert:", insIt.error);
            try {
              await admin.from("events").insert({
                company_id: session.company_id!,
                subject_type: "installation",
                subject_id: newInstId,
                kind: "installation.items_missing",
                payload: {
                  error: insIt.error.message,
                  reason: "insert failed",
                  contract_items_count: list.length,
                },
                actor_user_id: session.user_id,
              });
            } catch {
              /* fail-soft */
            }
          }
        } else if (!itemsErr) {
          // El contrato no tenía items — situación rara, registrar
          try {
            await admin.from("events").insert({
              company_id: session.company_id!,
              subject_type: "installation",
              subject_id: newInstId,
              kind: "installation.items_missing",
              payload: { reason: "contract had no items" },
              actor_user_id: session.user_id,
            });
          } catch {
            /* fail-soft */
          }
        }

        // NO se inserta evento en agenda al firmar. La agenda se rellena
        // cuando nivel 1/2 agende la instalación con fecha concreta.

        installationCreated = true;
      }
    }
  } catch {
    /* fail-soft: la firma no se rompe por esto */
  }

  // Reservar stock en almacén principal para todos los items del contrato.
  // Fail-soft: si falla, no rompe la firma (puede ser por falta de almacén
  // o tabla aún no migrada).
  // Si el equipo YA está instalado (prueba gratuita que se queda o equipo
  // instalado antes del contrato), ni se reserva stock ni se espera a otra
  // instalación: se activa ya (contrato-de-prueba.ts).
  const { equipoYaInstalado, activarContratoYaInstalado } = await import(
    "./contrato-de-prueba"
  );
  const yaInstalado = await equipoYaInstalado(
    admin,
    session.company_id!,
    id,
  ).catch(() => false);
  try {
    if (!yaInstalado) {
      const { reserveStockForContractAction } = await import(
        "@/modules/warehouses/reservation-actions"
      );
      const r = await reserveStockForContractAction(id);
      if (!r.ok && r.error) {
        console.warn("[markContractSigned] reservas no creadas:", r.error);
      }
    }
  } catch (e) {
    console.error("[markContractSigned] reserveStock falló:", e);
  }
  if (yaInstalado) {
    await activarContratoYaInstalado(admin, session.company_id!, id, session.user_id);
  }

  // === Sales record + puntos ==============================================
  // Al firmar el contrato:
  //  1. Insertamos sales_records (uno por cada item) para que el dashboard
  //     y los objetivos vean la venta.
  //  2. Otorgamos puntos al comercial (assigned_user_id del contrato) y
  //     al TMK (origen del lead) según points_settings de la empresa.
  // Fail-soft: si algo falla NO se rompe la firma.
  try {
    // Query defensiva: `assigned_user_id` y `financier_payment_cents` se
    // añadieron en migraciones tardías. Si schema cache no está al día,
    // reintentamos con el subset mínimo.
    const BASE_COLS =
      "id, customer_id, plan_type, total_cash_cents, monthly_cents, duration_months";
    let { data: contractFull, error: cfErr } = await admin
      .from("contracts")
      .select(`${BASE_COLS}, assigned_user_id, financier_payment_cents`)
      .eq("id", id)
      .single();
    if (cfErr && /column .* does not exist/i.test(cfErr.message ?? "")) {
      const retry = await admin
        .from("contracts")
        .select(BASE_COLS)
        .eq("id", id)
        .single();
      contractFull = retry.data;
      cfErr = retry.error;
    }
    if (cfErr) throw new Error(cfErr.message);
    const cf = contractFull as {
      id: string;
      customer_id: string | null;
      plan_type: "cash" | "rental" | "renting";
      total_cash_cents: number | null;
      monthly_cents: number | null;
      duration_months: number | null;
      assigned_user_id?: string | null;
      financier_payment_cents?: number | null;
    };

    // TMK origen: si el cliente vino de un lead con origin_tmk_user_id
    let tmkUserId: string | null = null;
    if (cf.customer_id) {
      const { data: cust } = await admin
        .from("customers")
        .select("source_lead_id")
        .eq("id", cf.customer_id)
        .maybeSingle();
      const sourceLeadId = (cust as { source_lead_id: string | null } | null)
        ?.source_lead_id;
      if (sourceLeadId) {
        const { data: l } = await admin
          .from("leads")
          .select("origin_tmk_user_id")
          .eq("id", sourceLeadId)
          .maybeSingle();
        tmkUserId =
          (l as { origin_tmk_user_id: string | null } | null)
            ?.origin_tmk_user_id ?? null;
      }
    }

    // Importe total — depende del tipo de venta (decisión 2026-05-18):
    //   cash    → total_cash_cents
    //   renting → lo que paga la financiera (financier_payment_cents, ya
    //             descontado el coeficiente). Fallback: cuota×meses si aún
    //             no hay financiera asignada (se ajustará en el reconcile).
    //   rental  → SOLO una cuota mensual (baja libre, nunca × duración).
    let totalCents = 0;
    if (cf.plan_type === "cash") {
      totalCents = cf.total_cash_cents ?? 0;
    } else if (cf.plan_type === "renting") {
      totalCents =
        cf.financier_payment_cents ??
        (cf.monthly_cents ?? 0) * (cf.duration_months ?? 0);
    } else {
      totalCents = cf.monthly_cents ?? 0;
    }

    // Items para crear un sales_record por cada uno
    const { data: contractItems } = await admin
      .from("contract_items")
      .select("id, product_id, quantity")
      .eq("contract_id", id);
    const items = ((contractItems ?? []) as Array<{
      id: string;
      product_id: string;
      quantity: number;
    }>);

    // Periodo de la venta en hora de Madrid (en UTC, una firma el día 1 entre
    // las 00:00 y las 02:00 contaba en el mes anterior).
    const { anio: periodYear, mes: periodMonth } = mesMadrid();

    // Vendedor: comercial/admin del contrato, u Oficina; si no hay ninguno,
    // se le asigna el creador (toda venta tiene vendedor, Mario 2026-11-30).
    const vendedor = await resolverVendedorVenta(admin, id, session.company_id!);

    // Si no hay items (raro), creamos 1 sales_record genérico para que
    // el contrato cuente al menos como 1 unidad.
    const reparto = importesPorRegistroVenta(totalCents, cf.monthly_cents, items.length);
    const recordRows = (items.length > 0 ? items : [null]).map((it, idx) => ({
      company_id: session.company_id!,
      contract_id: id,
      contract_item_id: it?.id ?? null,
      sales_user_id: vendedor.sales_user_id,
      venta_oficina: vendedor.venta_oficina,
      tmk_user_id: tmkUserId,
      installer_user_id: null,
      plan_type: cf.plan_type,
      // M2: total y cuota repartidos entre las líneas (suma exacta).
      total_cents: reparto[idx]!.total_cents,
      monthly_cents: reparto[idx]!.monthly_cents,
      duration_months: cf.duration_months,
      period_year: periodYear,
      period_month: periodMonth,
    }));
    // Antes el INSERT no comprobaba `error` y, si fallaba (enum, FK,
    // tipos…), el dashboard de objetivos quedaba en 0 sin avisar. Ahora
    // logueamos el error y, si falla, lanzamos un reintento usando el
    // reconcile helper (idempotente). Si tampoco va, el cron diario lo
    // arreglará por la mañana → ya no hace falta el botón manual.
    const srErr = await insertarRegistrosVenta(admin, recordRows);
    if (srErr) {
      console.error(
        "[markContractSigned] sales_records INSERT failed:",
        srErr.message,
        "rows:",
        JSON.stringify(recordRows),
      );
      try {
        const { reconcileSalesRecordsForCompany } = await import(
          "@/modules/sales/reconcile"
        );
        const rec = await reconcileSalesRecordsForCompany(
          admin,
          session.company_id!,
          { force: false },
        );
        console.warn(
          "[markContractSigned] reconcile fallback:",
          `repaired=${rec.contracts_with_missing_records} inserted=${rec.records_inserted} errors=${rec.errors.length}`,
        );
      } catch (e) {
        console.error("[markContractSigned] reconcile fallback failed:", e);
      }
    }

    // PUNTOS: decisión usuario 2026-05-10 — los puntos por la venta NO
    // se otorgan al firmar el contrato. Quedan "pendientes" y se
    // entregan cuando se completa la instalación (cierre real del
    // ciclo). Aquí solo registramos el sales_record para que aparezca
    // en dashboard de objetivos. Si el contrato se cancela antes de
    // instalar, los puntos nunca llegan. Cuando se instale, el hook
    // awardSalesBundleOnInstall() dentro de completeInstallation hará
    // los cálculos completos usando contract.assigned_user_id (sales),
    // tmk_user_id (TMK split), items y points_settings.
  } catch (e) {
    console.error("[markContractSigned] sales_record/points falló:", e);
  }
  // ========================================================================

  await supabase.from("events").insert({
    company_id: session.company_id!,
    subject_type: "contract",
    subject_id: id,
    kind: "contract.signed",
    payload: {
      wallet_entries_created: list.length,
      maintenance_jobs_scheduled: scheduledCount,
      installation_auto_created: installationCreated,
    },
    actor_user_id: session.user_id,
  });

  // Notificar a admin + directores
  const { data: cref } = await supabase
    .from("contracts")
    .select("reference_code")
    .eq("id", id)
    .single();
  await notifyContractSigned(
    session.company_id!,
    id,
    (cref as { reference_code: string | null } | null)?.reference_code ?? null,
  );

  // Auto-envío email bienvenida al cliente con PDF del contrato adjunto.
  // Fail-soft: si el email falla, NO bloquea la firma (la firma ya está
  // hecha y registrada en BD).
  try {
    const { sendContractByEmailAction } = await import(
      "@/modules/mailing/send-document-actions"
    );
    await sendContractByEmailAction(id);
  } catch (e) {
    console.error("[markContractSigned] auto-email bienvenida falló:", e);
  }

  revalidatePath(`/contratos/${id}`);
  revalidatePath("/contratos");
  revalidatePath("/wallet");
  revalidatePath("/instalaciones");
  revalidatePath("/mantenimientos");
  revalidatePath("/dashboard");
  revalidatePath("/agenda");
}

// =============================================================================
// Validación contrato (firma financiera) + Cancelación
// =============================================================================

export type ContractActionResult = { ok: true } | { ok: false; error: string };

/**
 * Marca el contrato como validado. Se usa típicamente cuando la
 * financiera confirma OK del renting (o cuando el admin comprueba que
 * todo está en regla). A partir de aquí el comercial cuenta la venta.
 * Solo admin / director comercial.
 */
/**
 * Promueve un contrato de 'pending_data' a 'signed' cuando se ha resuelto
 * el dato pendiente (típicamente IBAN ES00 → IBAN real). Re-comprueba que
 * el IBAN actual del cliente es válido y no ES00.
 */
export async function promoteContractToSignedAction(
  id: string,
): Promise<ContractActionResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (
      !session.is_superadmin &&
      !session.roles.includes("company_admin") &&
      !session.roles.includes("commercial_director")
    ) {
      return { ok: false, error: "Solo admin o director comercial" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: row } = await admin
      .from("contracts")
      .select("id, status, company_id, customer_id, plan_type")
      .eq("id", id)
      .maybeSingle();
    const c = row as
      | {
          id: string;
          status: string;
          company_id: string;
          customer_id: string | null;
          plan_type: string;
        }
      | null;
    if (!c) return { ok: false, error: "Contrato no encontrado" };
    if (c.company_id !== session.company_id)
      return { ok: false, error: "Otra empresa" };
    if (c.status !== "pending_data") {
      return {
        ok: false,
        error: `El contrato no está pendiente de datos (estado actual: ${c.status})`,
      };
    }

    // Re-comprobar IBAN si aplica (rental/renting)
    if (
      c.customer_id &&
      (c.plan_type === "rental" || c.plan_type === "renting")
    ) {
      const { data: bk } = await admin
        .from("customer_bank_accounts")
        .select("id, iban")
        .eq("customer_id", c.customer_id)
        .order("is_primary", { ascending: false })
        .limit(1)
        .maybeSingle();
      const iban = (bk as { id: string; iban: string | null } | null)?.iban ?? null;
      if (!iban) {
        return {
          ok: false,
          error: "El cliente sigue sin IBAN. Añade uno antes de promover.",
        };
      }
      const clean = iban.replace(/\s+/g, "").toUpperCase();
      if (/^ES00/.test(clean)) {
        return {
          ok: false,
          error: "El IBAN sigue siendo ES00 (placeholder). Cámbialo por el real.",
        };
      }
      if (!/^ES\d{2}[\dA-Z]{20}$/.test(clean)) {
        return { ok: false, error: "Formato IBAN inválido (ES + 22 caracteres)." };
      }
      // Marcar IBAN como validado
      try {
        await admin
          .from("customer_bank_accounts")
          .update({ is_validated: true, validated_at: new Date().toISOString() })
          .eq("id", (bk as { id: string }).id);
      } catch (e) {
        console.error("[promoteContract] mark IBAN validated failed:", e);
      }
    }

    const r = await admin
      .from("contracts")
      .update({
        status: "signed",
        has_provisional_data: false,
        pending_fields: [],
      })
      .eq("id", id);
    if (r.error) return { ok: false, error: r.error.message };

    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: id,
      kind: "contract.promoted_to_signed",
      payload: { from: "pending_data" },
      actor_user_id: session.user_id,
    });

    // Auditoría 2026-12-03 I2: si la instalación ya se cerró mientras estaba
    // en pending_data (se escribió service_start_date sin activar) y la fecha
    // ya llegó, se activa ahora y se programan los mantenimientos. Fecha
    // futura → lo activa el cron diario, como siempre.
    try {
      const { activarContratoSiYaInstalado } = await import("./activacion-al-instalar-servidor");
      const { claveDiaMadrid } = await import("@/modules/scheduling/fechas-madrid");
      await activarContratoSiYaInstalado(admin, {
        contractId: id,
        companyId: c.company_id,
        hoyIso: claveDiaMadrid(new Date()),
        actorUserId: session.user_id,
      });
    } catch (e) {
      console.error("[promoteContract] activar si ya instalado:", e);
    }

    revalidatePath(`/contratos/${id}`);
    revalidatePath("/contratos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function validateContractAction(id: string): Promise<ContractActionResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (
      !session.is_superadmin &&
      !session.roles.includes("company_admin") &&
      !session.roles.includes("commercial_director")
    ) {
      return { ok: false, error: "Solo admin o director comercial puede validar" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: row } = await admin
      .from("contracts")
      .select("id, status, company_id")
      .eq("id", id)
      .maybeSingle();
    const c = row as { id: string; status: string; company_id: string } | null;
    if (!c) return { ok: false, error: "Contrato no encontrado" };
    if (c.company_id !== session.company_id) return { ok: false, error: "Otra empresa" };
    if (!["signed", "active"].includes(c.status)) {
      return {
        ok: false,
        error: `El contrato debe estar firmado para validar (estado: ${c.status})`,
      };
    }
    // `validated_at` no existe en producción: mandarla hacía fallar el UPDATE
    // entero y validar un contrato devolvía error siempre. Se intenta con la
    // fecha y, si la columna no está, se reintenta sin ella (la migración
    // 20260910120000 la añade; hasta que se aplique, validar debe funcionar).
    const patch: Record<string, unknown> = {
      validated_at: new Date().toISOString(),
      validated_by_user_id: session.user_id,
    };
    let r = await admin.from("contracts").update(patch).eq("id", id);
    if (r.error && /validated_at|schema cache|Could not find/i.test(r.error.message ?? "")) {
      delete patch.validated_at;
      r = await admin.from("contracts").update(patch).eq("id", id);
    }
    if (r.error) return { ok: false, error: r.error.message };
    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: id,
      kind: "contract.validated",
      payload: {},
      actor_user_id: session.user_id,
    });
    revalidatePath(`/contratos/${id}`);
    revalidatePath("/contratos");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    const msg = toActionError(e);
    console.error("[validateContract]", e);
    return { ok: false, error: msg };
  }
}

/**
 * Cancela un contrato. Solo permitido si NO se ha firmado todavía o si
 * se ha firmado pero NO hay instalación creada. Si ya hay instalación,
 * hay que cancelar la instalación primero.
 */
export async function cancelContractAction(
  id: string,
  reason: string,
): Promise<ContractActionResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!session.is_superadmin && !session.roles.includes("company_admin")) {
      return { ok: false, error: "Solo admin puede cancelar contratos" };
    }
    if (!reason.trim()) return { ok: false, error: "Indica el motivo de cancelación" };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: row } = await admin
      .from("contracts")
      .select("id, status, company_id, signed_at, source_free_trial_id")
      .eq("id", id)
      .maybeSingle();
    const c = row as
      | {
          id: string;
          status: string;
          company_id: string;
          signed_at: string | null;
          source_free_trial_id: string | null;
        }
      | null;
    if (!c) return { ok: false, error: "Contrato no encontrado" };
    if (c.company_id !== session.company_id) return { ok: false, error: "Otra empresa" };

    // Verificar que no haya instalación con status distinto de "scheduled"/"unscheduled"
    const { data: insts } = await admin
      .from("installations")
      .select("id, status, kind")
      .eq("contract_id", id)
      .is("deleted_at", null);
    let installs = ((insts as Array<{ id: string; status: string; kind: string }> | null) ?? []);
    // Se quedó la prueba pero se echa atrás ANTES de firmar (auditoría
    // 2026-11-26): la instalación hecha de la prueba no bloquea. Se
    // desengancha del contrato, la prueba vuelve a «no se la queda» y desde
    // su ficha se agenda la retirada del equipo.
    const pruebaSinFirmar = !c.signed_at && !!c.source_free_trial_id;
    if (pruebaSinFirmar) {
      const dePrueba = installs.filter((i) => i.kind === "free_trial");
      if (dePrueba.length > 0) {
        await admin
          .from("installations")
          .update({ contract_id: null })
          .in("id", dePrueba.map((i) => i.id))
          .eq("company_id", session.company_id);
        installs = installs.filter((i) => i.kind !== "free_trial");
      }
    }
    // «Equipo ya instalado» sin firmar (2026-12-18): no bloquea. Se deshace:
    // los equipos vuelven a la ficha del cliente sin contrato.
    const esYaInstalado = (i: { kind: string; status: string }) =>
      i.kind === "normal" && i.status === "completed";
    if (!c.signed_at && installs.some(esYaInstalado)) {
      const { deshacerEquipoYaInstalado } = await import("./equipo-ya-instalado-servidor");
      await deshacerEquipoYaInstalado(admin, {
        companyId: session.company_id,
        contractId: id,
        actorUserId: session.user_id,
      });
      installs = installs.filter((i) => !esYaInstalado(i));
    }
    const blockedByInstall = installs.some((i) =>
      ["in_progress", "completed"].includes(i.status),
    );
    if (blockedByInstall) {
      return {
        ok: false,
        error:
          "No se puede cancelar: ya hay instalación en curso o completada. Cancela la instalación primero.",
      };
    }

    // Cancelar instalaciones pendientes asociadas (soft-delete)
    if (installs.length > 0) {
      const nowDel = new Date().toISOString();
      await admin
        .from("installations")
        .update({ deleted_at: nowDel })
        .eq("contract_id", id)
        .is("deleted_at", null);

      // Soft-delete también los eventos de agenda de esas instalaciones.
      // Antes quedaban "fantasma" en /agenda (la instalación se borraba pero
      // su agenda_event seguía vivo). El listado de agenda filtra deleted_at.
      const installIds = installs.map((i) => i.id);
      try {
        await admin
          .from("agenda_events")
          .update({ deleted_at: nowDel, status: "cancelled" })
          .eq("company_id", session.company_id)
          .eq("subject_type", "installation")
          .in("subject_id", installIds)
          .is("deleted_at", null);
      } catch (e) {
        console.error("[cancelContract] soft-delete agenda_events falló:", e);
      }
    }

    // C6: cancelar lo que aún se iba a cobrar. Antes el update de wallets a
    // "cancelled" fallaba (no estaba en el enum) sin que nadie mirara el
    // error, y los contract_payments pendientes ni se tocaban: la remesa SEPA
    // le seguía domiciliando al cliente un contrato cancelado.
    //
    // [decide] Solo se cancela lo que NO se ha cobrado: contract_payments
    // `pending` y wallets `pending`. Un `pending_settlement` es efectivo que
    // el comercial YA tiene en la mano: no se anula, se avisa para que se
    // devuelva o se liquide a mano.
    const { data: cpsPend, error: cpsErr } = await admin
      .from("contract_payments")
      .select("id, sepa_batch_id")
      .eq("contract_id", id)
      .eq("company_id", session.company_id)
      .eq("status", "pending");
    if (cpsErr) return { ok: false, error: cpsErr.message };
    const enRemesa = ((cpsPend ?? []) as Array<{ sepa_batch_id: string | null }>).filter(
      (p) => p.sepa_batch_id,
    ).length;
    if (((cpsPend ?? []) as unknown[]).length > 0) {
      const { error: cpUpdErr } = await admin
        .from("contract_payments")
        .update({ status: "cancelled", notes: `Contrato cancelado: ${reason}` })
        .eq("contract_id", id)
        .eq("company_id", session.company_id)
        .eq("status", "pending");
      if (cpUpdErr) return { ok: false, error: `No se pudieron cancelar los cobros: ${cpUpdErr.message}` };
    }
    try {
      const { cancelarCobrosWallet } = await import("@/modules/wallet/cancelar");
      await cancelarCobrosWallet(
        admin,
        { companyId: session.company_id, contractId: id, estados: ["pending"] },
        `Contrato cancelado: ${reason}`,
        session.user_id,
      );
    } catch (e) {
      return {
        ok: false,
        error: `No se pudieron cancelar los cobros del wallet: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    const { count: efectivoEnMano } = await admin
      .from("wallet_entries")
      .select("id", { count: "exact", head: true })
      .eq("contract_id", id)
      .eq("company_id", session.company_id)
      .eq("status", "pending_settlement");
    // A0: cargos de GoCardless en curso. El CRM no los cancela en GoCardless
    // (sería mover dinero desde aquí); se avisa al admin para que lo haga.
    // paid_out no está «en curso»: ya está cobrado y hay que devolverlo (M7).
    let cargosGcVivos = 0;
    let cargosGcCobrados = 0;
    try {
      const { ESTADOS_GC_VIVOS, separarCargosAlCancelar } = await import("@/modules/gocardless/estados");
      const { data, error } = await admin
        .from("gocardless_payments")
        .select("status")
        .eq("contract_id", id)
        .eq("company_id", session.company_id)
        .in("status", [...ESTADOS_GC_VIVOS]);
      if (error) console.error("[cancelContract] lectura de cargos GoCardless falló:", error.message);
      const sep = separarCargosAlCancelar(
        ((data ?? []) as Array<{ status: string | null }>).map((g) => g.status),
      );
      cargosGcVivos = sep.enCurso;
      cargosGcCobrados = sep.cobrados;
    } catch (e) {
      console.error("[cancelContract] lectura de cargos GoCardless falló:", e);
    }

    const r = await admin
      .from("contracts")
      .update({
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
        cancelled_by_user_id: session.user_id,
        cancellation_reason: reason,
        deleted_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("company_id", session.company_id);
    if (r.error) return { ok: false, error: r.error.message };

    // I21: el enlace de firma remota de un contrato cancelado deja de valer.
    {
      const { error: rsErr } = await admin
        .from("contract_remote_signatures")
        .update({ cancelled_at: new Date().toISOString() })
        .eq("contract_id", id)
        .eq("company_id", session.company_id)
        .is("signed_at", null)
        .is("cancelled_at", null);
      if (rsErr) console.error("[cancelContract] cancelar firmas remotas falló:", rsErr.message);
    }

    if (enRemesa > 0 || (efectivoEnMano ?? 0) > 0 || cargosGcVivos > 0 || cargosGcCobrados > 0) {
      try {
        const { notifyByRoles } = await import("@/modules/notifications/notifier");
        await notifyByRoles(session.company_id, ["company_admin"], {
          kind: "contract.cancelled_money_pending",
          severity: "warning",
          title: "Contrato cancelado con dinero en curso",
          body: [
            enRemesa > 0
              ? `${enRemesa} cobro(s) estaban en una remesa SEPA abierta: cancela esa remesa y genérala de nuevo antes de enviarla al banco.`
              : null,
            (efectivoEnMano ?? 0) > 0
              ? `${efectivoEnMano} cobro(s) en efectivo pendientes de liquidar: devuélvelos o liquídalos a mano.`
              : null,
            cargosGcVivos > 0
              ? `${cargosGcVivos} cargo(s) de GoCardless en curso: cancélalos en el panel de GoCardless o el cliente pagará igualmente.`
              : null,
            cargosGcCobrados > 0
              ? `${cargosGcCobrados} cargo(s) de GoCardless ya cobrados: devuélvelos al cliente si corresponde.`
              : null,
          ]
            .filter(Boolean)
            .join(" "),
          subject_type: "contract",
          subject_id: id,
          action_url: `/contratos/${id}`,
        });
      } catch (e) {
        console.error("[cancelContract] aviso de dinero en curso falló:", e);
      }
    }

    // Liberar reservas de stock activas asociadas al contrato (fail-soft)
    try {
      const { cancelReservationsForContractAction } = await import(
        "@/modules/warehouses/reservation-actions"
      );
      await cancelReservationsForContractAction(id);
    } catch (e) {
      console.error("[cancelContract] cancelReservations falló:", e);
    }

    // Anular sales_records + reverse de puntos (fail-soft)
    try {
      await admin.from("sales_records").delete().eq("contract_id", id);
      const { reversePointsForSubject } = await import(
        "@/modules/points/award"
      );
      await reversePointsForSubject(
        session.company_id!,
        "contract",
        id,
        `contract_cancelled: ${reason}`,
      );
    } catch (e) {
      console.error("[cancelContract] reverse sales/points falló:", e);
    }

    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: id,
      kind: "contract.cancelled",
      payload: { reason, from_status: c.status },
      actor_user_id: session.user_id,
    });

    // La prueba que había aceptado pasa a «no se la queda»: su ficha ofrece
    // agendar la retirada del equipo (no se queda en un estado sin salida).
    if (pruebaSinFirmar && c.source_free_trial_id) {
      try {
        await admin
          .from("free_trials")
          .update({
            status: "rejected",
            decided_outcome: "rejected",
            decided_at: new Date().toISOString(),
            rejected_reason: `Contrato cancelado antes de firmar: ${reason}`,
          })
          .eq("id", c.source_free_trial_id)
          .eq("company_id", session.company_id)
          .eq("status", "accepted");
        await admin.from("events").insert({
          company_id: session.company_id,
          subject_type: "free_trial",
          subject_id: c.source_free_trial_id,
          kind: "free_trial.rejected",
          payload: { reason, contract_id: id },
          actor_user_id: session.user_id,
        });
        revalidatePath(`/pruebas-gratuitas/${c.source_free_trial_id}`);
      } catch (e) {
        console.error("[cancelContract] prueba de origen:", e);
      }
    }

    revalidatePath("/contratos");
    revalidatePath("/instalaciones");
    revalidatePath("/almacenes");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    const msg = toActionError(e);
    console.error("[cancelContract]", e);
    return { ok: false, error: msg };
  }
}

/**
 * Reasigna el vendedor del contrato. Solo admin de empresa.
 * `oficina: true` = venta de Oficina (sin comercial; userId se ignora).
 * Actualiza también los sales_records ya creados de ese contrato, para que
 * /equipo, objetivos y dashboard cuenten la venta a quien toca.
 */
export async function reassignContractAction(
  contractId: string,
  userIdEntrada: string | null,
  opciones?: { oficina?: boolean },
): Promise<void> {
  const oficina = opciones?.oficina === true;
  const userId = oficina ? null : userIdEntrada;
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Reasignación de contrato restringida a admin de empresa (decisión
  // del usuario): los directores ya no pueden reasignar.
  const isAdmin =
    session.is_superadmin || session.roles.includes("company_admin");
  if (!isAdmin) throw new Error("Solo el admin de empresa puede reasignar");

  // Admin client: la policy contracts_update_by_scope filtra por status IN
  // (draft, pending_data, pending_signature). Reasignar contratos firmados
  // o activos fallaría silente con cliente RLS-bound.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // SEGURIDAD: admin client salta RLS → filtrar por company_id para no
  // reasignar contratos de otra empresa.
  // Capturar usuario saliente para notificarle también.
  const { data: prevRow } = await admin
    .from("contracts")
    .select("assigned_user_id")
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!prevRow) throw new Error("Contrato no encontrado o no pertenece a tu empresa");
  const prevUserId = (prevRow as { assigned_user_id: string | null } | null)?.assigned_user_id ?? null;

  // SEGURIDAD: el nuevo vendedor tiene que ser de tu empresa, con perfil no
  // desactivado y con rol vivo de comercial o admin (auditoría 2026-11-30:
  // antes valía cualquier perfil de la empresa, p. ej. un técnico).
  if (userId) {
    const { data: perfil, error: perfilErr } = await admin
      .from("user_profiles")
      .select("user_id, status")
      .eq("user_id", userId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (perfilErr) throw new Error(`No se pudo comprobar el vendedor: ${perfilErr.message}`);
    if (!perfil) throw new Error("Ese usuario no es de tu empresa");
    const estado = (perfil as { status: string | null }).status;
    if (estado && estado !== "active" && estado !== "invited") {
      throw new Error("Ese usuario está desactivado");
    }
    const { esVendedorValido } = await import("@/modules/sales/vendedor-venta");
    if (!(await esVendedorValido(admin, userId, session.company_id))) {
      throw new Error("El vendedor tiene que ser un comercial o un admin de la empresa");
    }
  }

  const cambio: Record<string, unknown> = {
    assigned_user_id: userId,
    assigned_at: userId ? new Date().toISOString() : null,
    venta_oficina: oficina,
  };
  let r = await admin
    .from("contracts")
    .update(cambio)
    .eq("id", contractId)
    .eq("company_id", session.company_id);
  if (r.error && /venta_oficina|column .* does not exist|schema cache/i.test(r.error.message ?? "")) {
    // Migración 20261130120000 aún sin aplicar: Oficina no se puede guardar.
    if (oficina) throw new Error("La opción Oficina aún no está disponible. Inténtalo en unos minutos.");
    delete cambio.venta_oficina;
    r = await admin
      .from("contracts")
      .update(cambio)
      .eq("id", contractId)
      .eq("company_id", session.company_id);
  }
  if (r.error) throw new Error(r.error.message);

  // La venta ya registrada pasa al nuevo vendedor (antes se quedaba con el viejo).
  const cambioVenta: Record<string, unknown> = { sales_user_id: userId, venta_oficina: oficina };
  let rv = await admin
    .from("sales_records")
    .update(cambioVenta)
    .eq("contract_id", contractId)
    .eq("company_id", session.company_id);
  if (rv.error && /venta_oficina|column .* does not exist|schema cache/i.test(rv.error.message ?? "")) {
    delete cambioVenta.venta_oficina;
    rv = await admin
      .from("sales_records")
      .update(cambioVenta)
      .eq("contract_id", contractId)
      .eq("company_id", session.company_id);
  }
  // Si la venta no se pudo mover, el contrato ya dice el vendedor nuevo pero
  // /equipo y objetivos seguirían con el viejo: se avisa en vez de callar.
  if (rv.error) {
    console.error("[reassignContract] sales_records:", rv.error.message);
    throw new Error(
      "El contrato ha cambiado de vendedor, pero no se pudo actualizar su venta registrada. Vuelve a guardarlo.",
    );
  }

  // Puntos de la venta (Mario 2026-11-30: «sí, se mueven»). Si el contrato ya
  // dio puntos de venta (instalación completada), se revierten y se vuelven a
  // otorgar con el vendedor nuevo; con Oficina, solo vuelve la parte del TMK.
  // Solo los da sales-bundle con subject_type 'contract'.
  if (prevUserId !== userId || oficina) {
    try {
      const { data: asientos, error: aErr } = await admin
        .from("points_ledger")
        .select("points, reason, awarded_at")
        .eq("company_id", session.company_id)
        .eq("subject_type", "contract")
        .eq("subject_id", contractId);
      if (aErr) throw aErr;
      const { yaOtorgadoAlguno } = await import("@/modules/points/idempotencia");
      const vigentes = yaOtorgadoAlguno(
        (asientos ?? []) as Array<{ points: number; reason: string; awarded_at: string }>,
        ["sale", "sale_with_discount", "sale_tmk_split"],
      );
      if (vigentes) {
        const { reversePointsForSubject } = await import("@/modules/points/award");
        await reversePointsForSubject(session.company_id, "contract", contractId, "sale_reassigned");
        const { data: inst } = await admin
          .from("installations")
          .select("id")
          .eq("company_id", session.company_id)
          .eq("contract_id", contractId)
          .eq("kind", "normal")
          .eq("status", "completed")
          .order("completed_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (inst?.id) {
          const { awardSalesBundleOnInstall } = await import("@/modules/points/sales-bundle");
          await awardSalesBundleOnInstall(inst.id as string);
        }
      }
    } catch (e) {
      console.error("[reassignContract] mover puntos:", e);
      throw new Error(
        "El vendedor ha cambiado, pero no se pudieron mover los puntos de la venta. Avisa al administrador.",
      );
    }
  }

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.reassigned",
    payload: { from_user_id: prevUserId, to_user_id: userId, oficina },
    actor_user_id: session.user_id,
  });

  // Notificar al nuevo asignado
  if (userId && session.company_id) {
    try {
      const { notify } = await import("@/modules/notifications/notifier");
      await notify({
        company_id: session.company_id,
        recipient_user_id: userId,
        kind: "contract.reassigned",
        severity: "info",
        title: "Contrato asignado",
        body: `Te han asignado el contrato ${contractId.slice(0, 8)}`,
        subject_type: "contract",
        subject_id: contractId,
        action_url: `/contratos/${contractId}`,
      });
    } catch {
      /* no-op */
    }
  }

  // Notificar al saliente para que sepa que ya no es suyo
  if (prevUserId && prevUserId !== userId && session.company_id) {
    try {
      const { notify } = await import("@/modules/notifications/notifier");
      await notify({
        company_id: session.company_id,
        recipient_user_id: prevUserId,
        kind: "contract.unassigned",
        severity: "info",
        title: "Contrato reasignado",
        body: `El contrato ${contractId.slice(0, 8)} ya no está asignado a ti`,
        subject_type: "contract",
        subject_id: contractId,
        action_url: `/contratos/${contractId}`,
      });
    } catch {
      /* no-op */
    }
  }

  revalidatePath(`/contratos/${contractId}`);
  revalidatePath("/contratos");
}

/**
 * Sustituye el snapshot de cláusulas de un contrato. Solo admin/director.
 * Usado por el editor inline en la ficha contrato.
 */
/**
 * Estados en los que admin/director pueden tocar notas y cláusulas: los mismos
 * que permitía la política `contracts_update_by_scope` cuando se escribía con
 * el JWT del usuario. Un contrato firmado no cambia sus cláusulas.
 */
const ESTADOS_CONTRATO_EDITABLES = ["draft", "pending_data", "pending_signature"] as const;

/**
 * Actualiza las notas del contrato. Solo admin/director.
 */
export async function updateContractNotesAction(
  contractId: string,
  notes: string,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const isUpper =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  if (!isUpper) throw new Error("Solo admin o director");
  // Superauditoría 2026-12-03 (I3): con el cliente de servicio, la empresa de
  // la sesión y los mismos estados que permitía la RLS de antes (sin firmar).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  await admin
    .from("contracts")
    .update({ notes: notes || null })
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .in("status", [...ESTADOS_CONTRATO_EDITABLES]);
  revalidatePath(`/contratos/${contractId}`);
}

export async function updateContractClausesAction(
  contractId: string,
  clauses: Array<{ title: string; body: string; display_order: number }>,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const isUpper =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  if (!isUpper) throw new Error("Solo admin o director puede editar cláusulas");

  // Superauditoría 2026-12-03 (I3): con el cliente de servicio, la empresa de
  // la sesión y solo en contratos sin firmar (lo mismo que dejaba la RLS).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  await admin
    .from("contracts")
    .update({ clauses_snapshot: clauses })
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .in("status", [...ESTADOS_CONTRATO_EDITABLES]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.clauses_updated",
    payload: { count: clauses.length },
    actor_user_id: session.user_id,
  });
  revalidatePath(`/contratos/${contractId}`);
}

/**
 * Quick-collect: marca el contract_payment como collected_pending_validation,
 * crea/actualiza el wallet_entry asociado y deja todo listo para validar.
 */
export async function collectContractPaymentAction(
  paymentId: string,
  options?: {
    when?: "now" | "on_installation";
    method?: "cash" | "card" | "bizum" | "transfer";
    notes?: string;
  },
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client para todo el flow financiero. La policy
  // contract_payments_update / wallet_entries_update por scope puede
  // bloquear silentmente al comercial que cobra. Validamos sesión y
  // que el pago pertenece a la empresa con SELECT previo.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const when = options?.when ?? "now";
  const newMethod = options?.method ?? null;

  const { data: pay } = await admin
    .from("contract_payments")
    .select("id, contract_id, concept, amount_cents, method, status, wallet_entry_id, company_id, moment, sepa_batch_id, collected_at, collected_by_user_id, notes")
    .eq("id", paymentId)
    .single();
  if (!pay) throw new Error("Pago no encontrado");
  const p = pay as {
    id: string;
    contract_id: string;
    concept: string;
    amount_cents: number;
    method: string;
    status: string;
    wallet_entry_id: string | null;
    company_id: string;
    moment: string | null;
    sepa_batch_id: string | null;
    collected_at: string | null;
    collected_by_user_id: string | null;
    notes: string | null;
  };
  // Reglas de quién puede cambiar:
  //  - pending → cualquiera (el comercial está cobrando por primera vez)
  //  - collected_pending_validation / validated → solo admin/director
  //    (puede haber sido un error humano, pero requiere supervisión)
  const isAdminOrDirector =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  if (p.status !== "pending" && !isAdminOrDirector) {
    throw new Error(
      "Este pago ya está cobrado. Solo admin o director comercial puede modificarlo.",
    );
  }
  if (p.company_id !== session.company_id) {
    throw new Error("Pago de otra empresa");
  }
  // Guarda 1 de doble cobro (A0): un pago metido en una remesa SEPA o con un
  // cargo de GoCardless vivo ya lo está cobrando el banco; cobrarlo (o
  // posponerlo) a mano lo cobraría dos veces.
  const guardas = await import("@/modules/gocardless/guardas-doble-cobro");
  const bloqueo = guardas.motivoBloqueoCobroManual(
    p,
    await guardas.contarCargosGcVivos(admin, session.company_id, p.id),
  );
  if (bloqueo) throw new Error(bloqueo);
  // Permitimos editar incluso si ya está cobrado/validado (caso "me he
  // equivocado de método o de momento"). Si había wallet_entry asociado
  // y se cambia el método/momento, lo actualizamos.
  const isEdit = p.status !== "pending";

  // Caso 1: cobro aplazado a la instalación → no se registra en wallet,
  // solo se marca el momento del pago como on_installation y, si el
  // usuario eligió método, se actualiza para que quede en el contrato.
  if (when === "on_installation") {
    const updates: Record<string, unknown> = {
      moment: "on_installation",
      // Vuelve a "pending" si lo estábamos editando: aún no se ha cobrado
      status: "pending",
      collected_at: null,
      collected_by_user_id: null,
      validated_at: null,
      validated_by_user_id: null,
    };
    if (newMethod) updates.method = newMethod;
    if (options?.notes !== undefined) updates.notes = options.notes;
    // Guarda 2 (A0): condicional al estado leído y fuera de remesa.
    const tocadas = guardas.filasTocadas(
      await admin
        .from("contract_payments")
        .update(updates)
        .eq("id", p.id)
        .eq("status", p.status)
        .is("sepa_batch_id", null)
        .select("id"),
    );
    if (tocadas === 0) throw new Error(guardas.MENSAJE_PAGO_CAMBIADO);
    if (p.wallet_entry_id) {
      await admin
        .from("wallet_entries")
        .update({ status: "cancelled" })
        .eq("id", p.wallet_entry_id);
      await admin
        .from("contract_payments")
        .update({ wallet_entry_id: null })
        .eq("id", p.id);
    }
    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: p.contract_id,
      kind: isEdit ? "contract_payment.edited" : "contract_payment.deferred",
      payload: { payment_id: p.id, method: newMethod ?? p.method, when: "on_installation" },
      actor_user_id: session.user_id,
    });
    revalidatePath(`/contratos/${p.contract_id}`);
    revalidatePath("/wallet");
    return;
  }

  // Caso 2: cobro ahora → cambia método si el usuario eligió otro,
  // marca como collected_pending_validation y materializa wallet_entry.
  // Editar un cobro ya hecho conserva quién y cuándo cobró, y un pago o
  // apunte validado no retrocede (auditoría 2026-12-03, M2).
  const effectiveMethod = newMethod ?? p.method;
  const cobradoEn = new Date().toISOString();
  const { camposPagoAlCobrar, camposApunteAlCobrar } = await import("./cobro-apunte");
  // En una edición, si hay que (re)crear el apunte, lleva el cobrador y la
  // fecha originales del pago.
  const cobrador = isEdit ? (p.collected_by_user_id ?? session.user_id) : session.user_id;
  const cuando = isEdit ? (p.collected_at ?? cobradoEn) : cobradoEn;

  // Guarda 2 (A0): primero se «reserva» el pago con un update condicional al
  // estado leído y fuera de remesa; si no toca ninguna fila, otro lo cambió
  // y no se toca el wallet. El enlace al wallet se pone justo después.
  const cpUpdates = camposPagoAlCobrar({
    estadoPago: p.status,
    metodo: effectiveMethod,
    momento: p.moment,
    usuarioId: session.user_id,
    ahora: cobradoEn,
  });
  if (options?.notes !== undefined) cpUpdates.notes = options.notes;
  const reservadas = guardas.filasTocadas(
    await admin
      .from("contract_payments")
      .update(cpUpdates)
      .eq("id", p.id)
      .eq("status", p.status)
      .is("sepa_batch_id", null)
      .select("id"),
  );
  if (reservadas === 0) throw new Error(guardas.MENSAJE_PAGO_CAMBIADO);

  // Si el wallet no se puede escribir, el pago vuelve a como estaba: nunca
  // queda cobrado sin apunte (auditoría 2026-12-03, M3).
  const deshacerReserva = async (motivo: string): Promise<never> => {
    const vuelta: Record<string, unknown> = {
      status: p.status,
      method: p.method,
      moment: p.moment,
      collected_at: p.collected_at,
      collected_by_user_id: p.collected_by_user_id,
    };
    if (options?.notes !== undefined) vuelta.notes = p.notes;
    await admin
      .from("contract_payments")
      .update(vuelta)
      .eq("id", p.id)
      .eq("status", cpUpdates.status as string);
    throw new Error(`No se pudo registrar el cobro en el wallet (${motivo}). El pago queda como estaba.`);
  };

  let walletEntryId = p.wallet_entry_id;
  if (!walletEntryId) {
    // Idempotencia (auditoría doble cobro): puede existir una entry creada al
    // firmar cuyo enlace a contract_payments falló — reutilizarla en vez de
    // insertar una segunda (el enlace de abajo lo repara).
    const { findLiveWalletEntryForPayment } = await import(
      "@/modules/wallet/entry-for-payment"
    );
    walletEntryId = await findLiveWalletEntryForPayment(
      admin,
      session.company_id!,
      p.id,
    );
  }
  if (walletEntryId) {
    const { data: apunte, error: errLeer } = await admin
      .from("wallet_entries")
      .select("status")
      .eq("id", walletEntryId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errLeer) await deshacerReserva(errLeer.message);
    const { error: errApunte } = await admin
      .from("wallet_entries")
      .update(
        camposApunteAlCobrar({
          estadoPago: p.status,
          estadoApunte: (apunte as { status: string } | null)?.status ?? null,
          metodo: effectiveMethod,
          usuarioId: cobrador,
          ahora: cuando,
        }),
      )
      .eq("id", walletEntryId)
      .eq("company_id", session.company_id);
    if (errApunte) await deshacerReserva(errApunte.message);
  } else {
    // Resolver customer_id desde el contrato (necesario para mostrar
    // cliente en /wallet y para poder facturar desde wallet)
    const { data: contractRow } = await admin
      .from("contracts")
      .select("customer_id")
      .eq("id", p.contract_id)
      .maybeSingle();
    const contractCustomerId = (contractRow as { customer_id: string | null } | null)
      ?.customer_id ?? null;

    const { data: created, error: errCrear } = await admin
      .from("wallet_entries")
      .insert({
        company_id: session.company_id,
        contract_id: p.contract_id,
        contract_payment_id: p.id,
        customer_id: contractCustomerId,
        concept: p.concept,
        amount_cents: p.amount_cents,
        ...camposApunteAlCobrar({
          estadoPago: "pending",
          estadoApunte: null,
          metodo: effectiveMethod,
          usuarioId: cobrador,
          ahora: cuando,
        }),
      })
      .select("id")
      .single();
    walletEntryId = (created as { id: string } | null)?.id ?? null;
    if (errCrear || !walletEntryId) {
      await deshacerReserva(errCrear?.message ?? "sin apunte creado");
    }
  }

  await admin.from("contract_payments").update({ wallet_entry_id: walletEntryId }).eq("id", p.id);

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "contract",
    subject_id: p.contract_id,
    kind: isEdit ? "contract_payment.edited" : "wallet.payment_recorded",
    payload: {
      payment_id: p.id,
      amount_cents: p.amount_cents,
      method: effectiveMethod,
    },
    actor_user_id: session.user_id,
  });

  revalidatePath(`/contratos/${p.contract_id}`);
  revalidatePath("/wallet");
}

export async function saveInstallPreferenceAction(
  contractId: string,
  input: {
    slot: "morning" | "afternoon" | "any" | "custom" | null;
    notes: string | null;
    days_of_week: number[] | null;
    dates: string[] | null;
  },
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Estrategia ultra-defensiva: cada columna de migración reciente se
  // actualiza por separado. Si una columna no existe en BD, esa UPDATE
  // falla sin afectar al resto. Así el flujo nunca se rompe aunque sólo
  // estén aplicadas algunas migraciones.
  // SEGURIDAD: admin salta RLS → filtrar por company_id en cada update.
  const updates: Array<[string, unknown]> = [
    ["preferred_install_time_slot", input.slot],
    ["preferred_install_time_notes", input.notes],
    ["preferred_install_days_of_week", input.days_of_week],
    ["preferred_install_dates", input.dates],
  ];

  let savedAny = false;
  let lastNonColumnError: string | null = null;
  for (const [col, val] of updates) {
    const r = await admin
      .from("contracts")
      .update({ [col]: val })
      .eq("id", contractId)
      .eq("company_id", session.company_id);
    const errMsg = (r.error as { message?: string } | null)?.message ?? null;
    if (!errMsg) {
      savedAny = true;
      continue;
    }
    // Ignoramos errores de "columna no existe" — la migración no está aplicada
    if (/column .* does not exist|schema cache/i.test(errMsg)) continue;
    lastNonColumnError = errMsg;
  }

  if (!savedAny && lastNonColumnError) {
    throw new Error(lastNonColumnError);
  }
  if (!savedAny) {
    throw new Error(
      "No se pudo guardar la preferencia — aplica las migraciones recientes en Supabase",
    );
  }

  revalidatePath(`/contratos/${contractId}`);
}

export async function markContractActive(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client: la policy contracts_update_by_scope sólo permite UPDATE
  // cuando status IN (draft, pending_data, pending_signature). El contrato
  // ya está en 'signed' cuando lo activamos → silent fail con RLS-bound.
  // SEGURIDAD: admin salta RLS → filtrar por company_id y abortar si no es tuyo.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const r = await admin
    .from("contracts")
    .update({ status: "active" })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (!r.data?.length) throw new Error("Contrato no encontrado o no pertenece a tu empresa");
  const scheduledJobs = await autoScheduleMaintenanceForContract(id);
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "contract",
    subject_id: id,
    kind: "contract.activated",
    payload: { maintenance_jobs_scheduled: scheduledJobs },
    actor_user_id: session.user_id,
  });
  revalidatePath(`/contratos/${id}`);
}

// ============================================================================
// Safe wrappers (result pattern) — 2026-05-20
// Devuelven { ok, error } para preservar mensaje real en producción.
// Aplican a todas las actions del módulo que se invocan desde cliente.
// ============================================================================

export async function updateContractNotesSafeAction(
  contractId: string,
  notes: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateContractNotesAction(contractId, notes);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function updateContractClausesSafeAction(
  contractId: string,
  clauses: Array<{ title: string; body: string; display_order: number }>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateContractClausesAction(contractId, clauses);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function collectContractPaymentSafeAction(
  paymentId: string,
  input: {
    when: "now" | "on_installation";
    method?: "cash" | "card" | "bizum" | "transfer";
    notes?: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await collectContractPaymentAction(paymentId, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function reassignContractSafeAction(
  contractId: string,
  userId: string | null,
  opciones?: { oficina?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await reassignContractAction(contractId, userId, opciones);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function saveInstallPreferenceSafeAction(
  contractId: string,
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await saveInstallPreferenceAction(contractId, input as never);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markContractSignedSafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markContractSigned(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
