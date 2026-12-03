"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { walletEntryCreateSchema } from "./schemas";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { notifyPaymentPendingValidation } from "@/modules/notifications/notifier";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { cancelarCobrosWallet } from "./cancelar";
import { enlazarWalletAFactura } from "./enlazar-factura";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { mesMadrid, rangoMesMadridUtc } from "@/modules/scheduling/fechas-madrid";
import {
  esConceptoFianza,
  esConceptoPagoContado,
  estadoPagoContratoTrasRechazo,
  motivoNoPuedeValidarPropio,
  motivoNoRechazable,
} from "./reglas-cobro";

export interface WalletEntryRow {
  id: string;
  concept: string;
  amount_cents: number;
  method: string;
  status: string;
  collected_by_user_id: string | null;
  collected_by_name: string | null;
  collected_at: string | null;
  validated_at: string | null;
  contract_id: string | null;
  contract_reference: string | null;
  customer_id: string | null;
  customer_name: string | null;
  invoice_id: string | null;
  invoice_reference: string | null;
  created_at: string;
}

export async function listWalletEntries(filters?: {
  method?: string;
  status?: string;
  fromDate?: string;
  toDate?: string;
  notInvoiced?: boolean;
  limit?: number;
  offset?: number;
}): Promise<WalletEntryRow[]> {
  const session = await requireSession();
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibleUserIds = await resolveVisibleUserIds(session);
  if (visibleUserIds && visibleUserIds.length === 0) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const limit = Math.min(500, filters?.limit ?? 50);
  const offset = Math.max(0, filters?.offset ?? 0);
  // Defensa-en-profundidad: la columna invoice_id se añadió en
  // 20260511100000. Si la migración no se ha aplicado, hacemos fallback
  // sin esa columna en lugar de reventar la página.
  let query = supabase
    .from("wallet_entries")
    .select(
      "id, concept, amount_cents, method, status, collected_by_user_id, collected_at, validated_at, contract_id, customer_id, invoice_id, created_at, contracts(reference_code), customers(legal_name, trade_name, first_name, last_name), invoices(full_reference, status)",
    )
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (visibleUserIds) {
    query = query.in("collected_by_user_id", visibleUserIds);
  }
  if (filters?.method) query = query.eq("method", filters.method);
  if (filters?.status) query = query.eq("status", filters.status);
  if (filters?.fromDate) query = query.gte("created_at", filters.fromDate);
  if (filters?.toDate) query = query.lte("created_at", filters.toDate);
  if (filters?.notInvoiced) query = query.is("invoice_id", null);

  // eslint-disable-next-line prefer-const
  let { data, error } = await query;
  if (error && /invoice_id|invoices/i.test(error.message ?? "")) {
    // Fallback sin la migración aplicada
    let q2 = supabase
      .from("wallet_entries")
      .select(
        "id, concept, amount_cents, method, status, collected_by_user_id, collected_at, validated_at, contract_id, customer_id, created_at, contracts(reference_code), customers(legal_name, trade_name, first_name, last_name)",
      )
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (visibleUserIds) q2 = q2.in("collected_by_user_id", visibleUserIds);
    if (filters?.method) q2 = q2.eq("method", filters.method);
    if (filters?.status) q2 = q2.eq("status", filters.status);
    if (filters?.fromDate) q2 = q2.gte("created_at", filters.fromDate);
    if (filters?.toDate) q2 = q2.lte("created_at", filters.toDate);
    const r2 = await q2;
    if (r2.error) throw r2.error;
    data = r2.data;
  } else if (error) {
    throw error;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseRows = ((data as any[]) ?? []);

  // Resolver nombre del comercial via user_profiles. IMPORTANTE: la RLS
  // de user_profiles típicamente solo deja al user leer su propio perfil.
  // Para mostrar nombres en listados usamos el admin client.
  const userIds = Array.from(new Set(baseRows.map((r) => r.collected_by_user_id).filter(Boolean) as string[]));
  const nameMap = new Map<string, string>();
  if (userIds.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: profiles } = await admin
      .from("user_profiles")
      .select("user_id, full_name, display_name")
      .in("user_id", userIds);
    for (const p of ((profiles as { user_id: string; full_name: string | null; display_name: string | null }[] | null) ?? [])) {
      const nice = p.display_name?.trim() || p.full_name?.trim() || p.user_id.slice(0, 8);
      nameMap.set(p.user_id, nice);
    }
  }

  return baseRows.map((r) => ({
    id: r.id,
    concept: r.concept,
    amount_cents: r.amount_cents,
    method: r.method,
    status: r.status,
    collected_by_user_id: r.collected_by_user_id,
    collected_by_name: r.collected_by_user_id
      ? (nameMap.get(r.collected_by_user_id) ?? null)
      : null,
    collected_at: r.collected_at,
    validated_at: r.validated_at,
    contract_id: r.contract_id,
    contract_reference: r.contracts?.reference_code ?? null,
    customer_id: r.customer_id,
    customer_name:
      r.customers?.trade_name ||
      r.customers?.legal_name ||
      [r.customers?.first_name, r.customers?.last_name].filter(Boolean).join(" ") ||
      null,
    invoice_id: r.invoice_id ?? null,
    invoice_reference: r.invoices?.full_reference ?? null,
    created_at: r.created_at,
  }));
}

/**
 * Resumen de wallet. Pendientes son acumulado (lo que falta cobrar es
 * pendiente, da igual cuándo se generó). Settled/validated se filtran
 * por mes (los importes finales tienen sentido medirlos mensualmente —
 * "este mes el comercial ha liquidado X, ha confirmado en banco Y").
 *
 * Si no se pasa year/month, usa el mes en curso.
 */
export async function getWalletSummary(input?: { year?: number; month?: number }) {
  const session = await requireSession();
  // M3: mes de Madrid (en UTC lo liquidado entre las 00:00 y las 02:00 del
  // día 1 contaba en el mes anterior).
  const actual = mesMadrid();
  const year = input?.year ?? actual.anio;
  const month = input?.month ?? actual.mes; // 1-12
  const { desde: monthStart, hasta: monthEnd } = rangoMesMadridUtc(year, month);

  const isAllSeer =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  type Fila = {
    id: string;
    status: string;
    amount_cents: number;
    collected_by_user_id: string | null;
    settled_at: string | null;
    validated_at: string | null;
    created_at: string;
  };
  // I10: antes se leía TODO el wallet de una vez y PostgREST lo cortaba en
  // 1.000 filas sin avisar. Ahora se pide solo lo que cuenta (pendientes
  // acumulados + lo cerrado en el mes) y paginado.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base = (q: any) => {
    let r = q;
    if (session.company_id) r = r.eq("company_id", session.company_id);
    if (!isAllSeer) r = r.eq("collected_by_user_id", session.user_id);
    return r;
  };
  const COLS = "id, status, amount_cents, collected_by_user_id, settled_at, validated_at, created_at";
  const [pendientes, liquidados, validados] = await Promise.all([
    fetchAllRows<Fila>(
      (from, to) =>
        base(supabase.from("wallet_entries").select(COLS))
          .in("status", ["pending", "collected", "pending_settlement"])
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to),
      { label: "wallet-resumen-pendientes" },
    ),
    fetchAllRows<Fila>(
      (from, to) =>
        base(supabase.from("wallet_entries").select(COLS))
          .eq("status", "settled")
          .gte("settled_at", monthStart)
          .lt("settled_at", monthEnd)
          .order("settled_at", { ascending: true })
          .order("id")
          .range(from, to),
      { label: "wallet-resumen-liquidados" },
    ),
    fetchAllRows<Fila>(
      (from, to) =>
        base(supabase.from("wallet_entries").select(COLS))
          .eq("status", "validated")
          .gte("validated_at", monthStart)
          .lt("validated_at", monthEnd)
          .order("validated_at", { ascending: true })
          .order("id")
          .range(from, to),
      { label: "wallet-resumen-validados" },
    ),
  ]);
  const filtered = [...pendientes, ...liquidados, ...validados];

  // Pendientes: acumulado (no se filtran por fecha)
  const sumStatus = (st: string) =>
    filtered.filter((r) => r.status === st).reduce((s, r) => s + r.amount_cents, 0);

  // Liquidado del mes: status=settled cuyo settled_at cae en el mes
  const settledMonth = filtered
    .filter(
      (r) =>
        r.status === "settled" &&
        r.settled_at &&
        r.settled_at >= monthStart &&
        r.settled_at < monthEnd,
    )
    .reduce((s, r) => s + r.amount_cents, 0);
  // Validado del mes: status=validated cuyo validated_at cae en el mes
  const validatedMonth = filtered
    .filter(
      (r) =>
        r.status === "validated" &&
        r.validated_at &&
        r.validated_at >= monthStart &&
        r.validated_at < monthEnd,
    )
    .reduce((s, r) => s + r.amount_cents, 0);

  return {
    pending_cents: sumStatus("pending"),
    collected_cents: sumStatus("collected"),
    pending_settlement_cents: sumStatus("pending_settlement"),
    settled_month_cents: settledMonth,
    validated_month_cents: validatedMonth,
    period_year: year,
    period_month: month,
  };
}

/**
 * Histórico mensual del año dado. Para que el admin vea evolución.
 * Devuelve 12 entradas (enero a diciembre) con el total settled y
 * validated cerrado en cada mes.
 */
export interface WalletMonthlyRow {
  month: number;
  settled_cents: number;
  validated_cents: number;
  total_final_cents: number;
}

export async function getWalletYearlyHistory(input?: {
  year?: number;
  user_id?: string;
}): Promise<WalletMonthlyRow[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  const isAdmin =
    session.is_superadmin || session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  if (!isAdmin) return [];

  // M3: año y meses de Madrid, no del servidor (UTC).
  const year = input?.year ?? mesMadrid().anio;
  const yearStart = rangoMesMadridUtc(year, 1).desde;
  const yearEnd = rangoMesMadridUtc(year + 1, 1).desde;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const companyId = session.company_id;
  // I10: paginado (antes se cortaba en 1.000 filas sin avisar) y solo lo
  // cerrado en el año: liquidado por settled_at, validado por validated_at.
  type FilaAnual = {
    id: string;
    status: string;
    amount_cents: number;
    settled_at: string | null;
    validated_at: string | null;
  };
  const leerAnual = (estado: "settled" | "validated", columna: "settled_at" | "validated_at") =>
    fetchAllRows<FilaAnual>(
      (from, to) => {
        let q = admin
          .from("wallet_entries")
          .select("id, status, amount_cents, settled_at, validated_at")
          .eq("company_id", companyId)
          .eq("status", estado)
          .gte(columna, yearStart)
          .lt(columna, yearEnd);
        if (input?.user_id) q = q.eq("collected_by_user_id", input.user_id);
        return q.order(columna, { ascending: true }).order("id").range(from, to);
      },
      { label: `wallet-historico-${estado}` },
    );
  const rows = [...(await leerAnual("settled", "settled_at")), ...(await leerAnual("validated", "validated_at"))];

  const monthly: WalletMonthlyRow[] = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    settled_cents: 0,
    validated_cents: 0,
    total_final_cents: 0,
  }));

  for (const r of rows) {
    if (r.status === "settled" && r.settled_at) {
      const m = mesMadrid(r.settled_at).mes - 1;
      monthly[m]!.settled_cents += r.amount_cents;
      monthly[m]!.total_final_cents += r.amount_cents;
    } else if (r.status === "validated" && r.validated_at) {
      const m = mesMadrid(r.validated_at).mes - 1;
      monthly[m]!.validated_cents += r.amount_cents;
      monthly[m]!.total_final_cents += r.amount_cents;
    }
  }
  return monthly;
}

export async function createWalletEntryAction(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");
  const parsed = parseOrFriendly(walletEntryCreateSchema, input, "Cobro");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  // Estado inicial según método y rol
  // Cash → cobrado por nivel 3, pending_settlement
  // Otros → collected_pending_validation
  let status: string;
  if (parsed.method === "cash") status = "pending_settlement";
  else status = "collected";

  // Idempotencia (decisión 2026-05-20): si en los últimos 60 segundos
  // se creó un wallet_entry con mismo customer_id + concept +
  // amount_cents + method, asumimos doble click / replay y NO duplicamos.
  // Ventana corta para no bloquear cobros legítimos repetidos.
  try {
    const recentThreshold = new Date(Date.now() - 60 * 1000).toISOString();
    const { data: dup } = await supabase
      .from("wallet_entries")
      .select("id")
      .eq("company_id", session.company_id)
      .eq("customer_id", parsed.customer_id || null)
      .eq("concept", parsed.concept)
      .eq("amount_cents", parsed.amount_cents)
      .eq("method", parsed.method)
      .gte("created_at", recentThreshold)
      .limit(1)
      .maybeSingle();
    if (dup) {
      console.warn(
        `[wallet/create] duplicate detected within 60s, skip insert (id=${(dup as { id: string }).id})`,
      );
      revalidatePath("/wallet");
      return;
    }
  } catch {
    /* fail-soft: si SELECT falla, intentamos insertar igual */
  }

  const { data: created, error } = await supabase
    .from("wallet_entries")
    .insert({
      company_id: session.company_id,
      contract_id: parsed.contract_id || null,
      customer_id: parsed.customer_id || null,
      installation_id: parsed.installation_id || null,
      concept: parsed.concept,
      amount_cents: parsed.amount_cents,
      method: parsed.method,
      status,
      collected_by_user_id: session.user_id,
      collected_at: new Date().toISOString(),
      notes: parsed.notes || null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  // Si requiere validación admin, avisar
  if (status === "collected" && created) {
    await notifyPaymentPendingValidation(
      session.company_id,
      (created as { id: string }).id,
      parsed.amount_cents,
      parsed.concept,
      parsed.method,
    );
  }

  revalidatePath("/wallet");
  if (parsed.contract_id) revalidatePath(`/contratos/${parsed.contract_id}`);
}

/**
 * Cambia el método de pago de un wallet entry.
 * Regla:
 *  - pending → cualquiera (el comercial corrige antes de cobrar real).
 *  - collected/pending_settlement/validated → solo admin/director (corregir
 *    error humano en cobro ya registrado).
 *  - rejected/cancelled → solo admin/director.
 */
export async function changeWalletMethodAction(id: string, newMethod: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const allowedMethods = [
    "cash",
    "card",
    "bizum",
    "transfer",
    "direct_debit",
    "financing",
  ];
  if (!allowedMethods.includes(newMethod)) {
    throw new Error("Método inválido");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: row } = await admin
    .from("wallet_entries")
    .select("id, status, method, contract_id, contract_payment_id, company_id")
    .eq("id", id)
    .maybeSingle();
  const e = row as
    | {
        id: string;
        status: string;
        method: string;
        contract_id: string | null;
        contract_payment_id: string | null;
        company_id: string;
      }
    | null;
  if (!e) throw new Error("Cobro no encontrado");
  if (e.company_id !== session.company_id) throw new Error("Otra empresa");

  const isAdminOrDirector =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  if (e.status !== "pending" && !isAdminOrDirector) {
    throw new Error(
      "Cobro ya registrado. Solo admin o director comercial puede cambiar el método.",
    );
  }
  if (e.method === newMethod) return;

  // Si está cobrado y cambias a efectivo, la liquidación cambia
  // (cash → pending_settlement; resto → collected). Si está pending,
  // dejamos status como está, solo cambiamos method.
  const updates: Record<string, unknown> = { method: newMethod };
  if (e.status === "collected" && newMethod === "cash") {
    updates.status = "pending_settlement";
  } else if (e.status === "pending_settlement" && newMethod !== "cash") {
    updates.status = "collected";
  }
  const r = await admin.from("wallet_entries").update(updates).eq("id", id);
  if (r.error) throw new Error(r.error.message);

  // Sincronizar el contract_payment vinculado
  if (e.contract_payment_id) {
    await admin
      .from("contract_payments")
      .update({ method: newMethod })
      .eq("id", e.contract_payment_id);
  }

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "wallet_entry",
    subject_id: id,
    kind: "wallet.method_changed",
    payload: { from: e.method, to: newMethod, status: e.status },
    actor_user_id: session.user_id,
  });

  if (e.contract_id) revalidatePath(`/contratos/${e.contract_id}`);
  revalidatePath("/wallet");
}

export async function validateWalletEntryAction(id: string) {
  const session = await requireSession();
  if (
    !session.is_superadmin &&
    !session.roles.includes("company_admin") &&
    !session.roles.includes("commercial_director")
  ) {
    throw new Error("Solo admin/director puede validar");
  }
  if (!session.company_id) throw new Error("Sin empresa");
  // Admin client + verificación de count: la policy we_update filtra por
  // scope (admin / wallet:approve:dept / collected_by own). Si el director
  // no es del scope correcto, el UPDATE silenciaría.
  // SEGURIDAD: admin salta RLS → filtrar por company_id para no validar
  // cobros de otra empresa (contabilidad ajena).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: entry } = await admin
    .from("wallet_entries")
    .select(
      "id, contract_id, contract_payment_id, collected_by_user_id, concept, amount_cents, method, status, invoice_id",
    )
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const e = entry as
    | {
        id: string;
        invoice_id: string | null;
        contract_id: string | null;
        contract_payment_id: string | null;
        collected_by_user_id: string | null;
        concept: string;
        amount_cents: number;
        method: string;
        status: string;
      }
    | null;
  if (!e) throw new Error("Entrada no encontrada");
  // Guard: solo se valida desde collected / pending_settlement. Esto evita
  // doble validación si el admin pulsa dos veces.
  if (
    e.status !== "collected" &&
    e.status !== "pending_settlement"
  ) {
    throw new Error(
      `No se puede validar este cobro (estado actual: ${e.status}). Solo se valida desde 'cobrado' o 'pendiente de liquidación'.`,
    );
  }
  // M4: el director comercial no valida ni liquida su propio cobro.
  const motivoPropio = motivoNoPuedeValidarPropio({
    esAdmin: session.is_superadmin || session.roles.includes("company_admin"),
    cobradorId: e.collected_by_user_id,
    usuarioId: session.user_id,
  });
  if (motivoPropio) throw new Error(motivoPropio);
  // Efectivo NUNCA llega al banco — el comercial entrega físicamente al
  // admin → estado final = settled (liquidado).
  // Tarjeta/transfer/bizum/SEPA → admin verifica en banco → validated.
  const finalStatus = e.method === "cash" ? "settled" : "validated";
  const r = await admin
    .from("wallet_entries")
    .update({
      status: finalStatus,
      validated_at: new Date().toISOString(),
      validated_by_user_id: session.user_id,
      ...(finalStatus === "settled" ? { settled_at: new Date().toISOString() } : {}),
    })
    .eq("id", id)
    .eq("company_id", session.company_id)
    // Guarda de concurrencia: si otro clic ya lo validó, no se repite nada.
    .in("status", ["collected", "pending_settlement"])
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (((r.data ?? []) as unknown[]).length === 0) {
    throw new Error("Este cobro ya se ha validado");
  }

  // PROPAGAR al contract_payment vinculado. El estado válido en
  // contract_payments es 'validated' tanto para cash como para banco
  // (no usa el 'settled' interno del wallet). Sin esta propagación la
  // cartera de alquileres (que mira contract_payments) seguía mostrando
  // "Pendiente" aunque el wallet ya estuviera validado en banco.
  //
  // Si contract_payment_id NO está poblado pero sí hay contract_id, se
  // intenta vincular por mejor match: contract_payment del mismo contrato
  // con mismo importe y status pending/collected_pending_validation, el
  // más antiguo. Esto recoge el caso de wallets pre-existentes a la
  // migración de wallet_entries.contract_payment_id.
  let resolvedContractPaymentId: string | null = e.contract_payment_id;
  if (!resolvedContractPaymentId && e.contract_id) {
    try {
      const { data: candidates } = await admin
        .from("contract_payments")
        .select("id, amount_cents, status, created_at")
        .eq("contract_id", e.contract_id)
        .eq("amount_cents", e.amount_cents)
        .in("status", ["pending", "collected_pending_validation"])
        .order("created_at", { ascending: true })
        .limit(1);
      const cand = (candidates as Array<{ id: string }> | null)?.[0];
      if (cand) {
        resolvedContractPaymentId = cand.id;
        await admin
          .from("wallet_entries")
          .update({ contract_payment_id: resolvedContractPaymentId })
          .eq("id", id);
      }
    } catch (err) {
      console.error("[validateWalletEntry] backfill cp_id falló:", err);
    }
  }
  if (resolvedContractPaymentId) {
    try {
      const { error: cpErr } = await admin
        .from("contract_payments")
        .update({
          status: "validated",
          collected_at: new Date().toISOString(),
          collected_by_user_id: e.collected_by_user_id ?? session.user_id,
          validated_at: new Date().toISOString(),
          validated_by_user_id: session.user_id,
          wallet_entry_id: id,
        })
        .eq("id", resolvedContractPaymentId)
        .eq("company_id", session.company_id);
      if (cpErr) throw cpErr;
    } catch (err) {
      console.error(
        "[validateWalletEntry] sync contract_payment falló:",
        err,
      );
    }
  }
  // C3: si el cobro es de una factura (cuota mensual del cron, cobro de
  // GoCardless...), se aplica a ESA factura: invoice_payment + "paid" cuando
  // queda saldada. Antes el wallet quedaba sin factura, aparecía en
  // "pendientes de facturar" y "Facturar" creaba una segunda factura del mes
  // mientras la original seguía impagada (y acababa en recordatorios).
  let errorFactura: string | null = null;
  if (e.invoice_id) {
    try {
      const { registrarCobroFactura } = await import("@/modules/invoices/cobros");
      await registrarCobroFactura({
        admin,
        companyId: session.company_id,
        invoiceId: e.invoice_id,
        importeCents: e.amount_cents,
        walletEntryId: id,
        usuarioId: session.user_id,
        permitirBorrador: true,
        notas: e.concept,
      });
      revalidatePath(`/facturas/${e.invoice_id}`);
      revalidatePath("/facturas");
    } catch (err) {
      errorFactura = err instanceof Error ? err.message : String(err);
      console.error("[validateWalletEntry] aplicar cobro a factura falló:", err);
    }
  }

  // Event timeline + notify al cobrador
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "wallet_entry",
    subject_id: id,
    kind: finalStatus === "settled" ? "wallet.payment_settled" : "wallet.payment_validated",
    payload: { amount_cents: e.amount_cents, method: e.method },
    actor_user_id: session.user_id,
  });
  if (e.collected_by_user_id && e.collected_by_user_id !== session.user_id) {
    try {
      await admin.from("notifications").insert({
        company_id: session.company_id,
        recipient_user_id: e.collected_by_user_id,
        kind: finalStatus === "settled" ? "wallet.payment_settled" : "wallet.payment_validated",
        severity: "success",
        title: finalStatus === "settled" ? "Efectivo liquidado" : "Confirmado en banco",
        body: e.concept,
        subject_type: "wallet_entry",
        subject_id: id,
        action_url: "/wallet",
      });
    } catch {
      /* no-op */
    }
  }
  revalidatePath("/wallet");
  revalidatePath("/contratos/alquileres");
  if (e.contract_id) revalidatePath(`/contratos/${e.contract_id}`);

  // Auto-resolver notificaciones del wallet_entry (ya validado) y del
  // contract (si lo tiene). Fail-soft.
  try {
    const { autoResolveNotificationsForSubject } = await import(
      "@/modules/notifications/subject-actions"
    );
    await autoResolveNotificationsForSubject(
      "wallet_entry",
      id,
      finalStatus === "settled" ? "Pago liquidado" : "Pago validado",
    );
    if (e.contract_id) {
      await autoResolveNotificationsForSubject(
        "contract_payment_pending",
        e.contract_id,
        "Pago del contrato validado",
      );
    }
  } catch {
    /* no-op */
  }
  if (errorFactura) {
    throw new Error(
      `Cobro validado, pero no se pudo aplicar a su factura: ${errorFactura}. Revísala en Facturas.`,
    );
  }
}

export async function rejectWalletEntryAction(id: string, reason: string) {
  const session = await requireSession();
  if (
    !session.is_superadmin &&
    !session.roles.includes("company_admin") &&
    !session.roles.includes("commercial_director")
  ) {
    throw new Error("Solo admin/director puede rechazar");
  }
  if (!session.company_id) throw new Error("Sin empresa");
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: entry } = await admin
    .from("wallet_entries")
    .select("id, collected_by_user_id, concept, amount_cents, status, contract_id, contract_payment_id")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const e = entry as
    | {
        id: string;
        collected_by_user_id: string | null;
        concept: string;
        amount_cents: number;
        status: string;
        contract_id: string | null;
        contract_payment_id: string | null;
      }
    | null;
  if (!e) throw new Error("Entrada no encontrada o no pertenece a tu empresa");
  // I5: solo se rechaza lo que espera confirmación. Antes se podía rechazar un
  // cobro validado (incluso aplicado a una factura) y el efectivo desaparecía
  // de la caja con la factura pagada y el pago del contrato validado.
  const noRechazable = motivoNoRechazable(e.status);
  if (noRechazable) throw new Error(noRechazable);
  const r = await admin
    .from("wallet_entries")
    .update({
      status: "rejected",
      rejected_reason: reason,
      validated_by_user_id: session.user_id,
      validated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("company_id", session.company_id)
    // Compare-and-set: si otro lo validó entre medias, no se rechaza.
    .in("status", ["collected", "pending_settlement"])
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (((r.data ?? []) as unknown[]).length === 0) {
    throw new Error("El cobro ha cambiado de estado; recarga la página");
  }
  // I5: el pago del contrato que respaldaba vuelve a deberse. Se mantiene el
  // enlace al wallet para que «Marcar cobrado» lo vuelva a mover.
  const avisos: string[] = [];
  if (e.contract_payment_id) {
    const { data: cp } = await admin
      .from("contract_payments")
      .select("id, status")
      .eq("id", e.contract_payment_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    const nuevo = estadoPagoContratoTrasRechazo((cp as { status: string } | null)?.status);
    if (nuevo) {
      const { error: cpErr } = await admin
        .from("contract_payments")
        .update({ status: nuevo, collected_at: null, collected_by_user_id: null })
        .eq("id", e.contract_payment_id)
        .eq("company_id", session.company_id)
        .eq("status", "collected_pending_validation");
      if (cpErr) avisos.push(`no se actualizó el pago del contrato: ${cpErr.message}`);
    }
  }
  // Cobros antiguos (antes del arreglo I6) pudieron quedar aplicados a una
  // factura sin estar validados: se deshace ese cobro y la factura se reabre.
  try {
    const { anularCobroDeWallet } = await import("@/modules/invoices/cobros");
    await anularCobroDeWallet({ admin, companyId: session.company_id, walletEntryId: id });
  } catch (err) {
    avisos.push(`no se pudo reabrir su factura: ${err instanceof Error ? err.message : String(err)}`);
  }
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "wallet_entry",
    subject_id: id,
    kind: "wallet.payment_rejected",
    payload: { reason, amount_cents: e.amount_cents },
    actor_user_id: session.user_id,
  });
  if (e.collected_by_user_id && e.collected_by_user_id !== session.user_id) {
    try {
      await admin.from("notifications").insert({
        company_id: session.company_id,
        recipient_user_id: e.collected_by_user_id,
        kind: "wallet.payment_rejected",
        severity: "warning",
        title: "Cobro rechazado",
        body: `${e.concept}: ${reason}`,
        subject_type: "wallet_entry",
        subject_id: id,
        action_url: "/wallet",
      });
    } catch {
      /* no-op */
    }
  }
  revalidatePath("/wallet");
  revalidatePath("/facturas");
  if (e.contract_id) revalidatePath(`/contratos/${e.contract_id}`);
  if (avisos.length > 0) {
    throw new Error(`Cobro rechazado, pero ${avisos.join("; ")}. Revísalo.`);
  }
}

/**
 * Marca un cobro pendiente (ej. "pago en oficina pendiente") como
 * cobrado. Útil cuando el cliente finalmente paga y hay que actualizar
 * el estado en lugar de crear otra entrada.
 */
export async function markWalletAsCollectedAction(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: entry } = await admin
    .from("wallet_entries")
    .select("id, status, method, contract_id, contract_payment_id, amount_cents, concept, company_id")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const e = entry as
    | {
        id: string;
        status: string;
        method: string;
        contract_id: string | null;
        contract_payment_id: string | null;
        amount_cents: number;
        concept: string;
        company_id: string;
      }
    | null;
  if (!e) throw new Error("Cobro no encontrado");
  if (e.company_id !== session.company_id) throw new Error("Cobro de otra empresa");
  if (e.status !== "pending" && e.status !== "rejected" && e.status !== "cancelled") {
    throw new Error(
      `Solo se puede marcar cobrado desde pendiente/rechazado (estado actual: ${e.status})`,
    );
  }
  const newStatus = e.method === "cash" ? "pending_settlement" : "collected";
  const r = await admin
    .from("wallet_entries")
    .update({
      status: newStatus,
      collected_by_user_id: session.user_id,
      collected_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("company_id", session.company_id);
  if (r.error) throw new Error(r.error.message);
  if (e.contract_payment_id) {
    // I4: antes se escribía `moment: "now"`, que no existe en payment_moment:
    // fallaba el update ENTERO (sin mirar el error) y el pago seguía
    // "pendiente" hasta que el reconciliador lo arreglaba. El momento de
    // cobro no cambia al cobrar.
    const { error: cpErr } = await admin
      .from("contract_payments")
      .update({
        status: "collected_pending_validation",
        collected_at: new Date().toISOString(),
        collected_by_user_id: session.user_id,
      })
      .eq("id", e.contract_payment_id)
      .eq("company_id", session.company_id);
    if (cpErr) {
      throw new Error(`Cobro marcado, pero no se actualizó el pago del contrato: ${cpErr.message}`);
    }
  }
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "wallet_entry",
    subject_id: id,
    kind: "wallet.payment_marked_collected",
    payload: { amount_cents: e.amount_cents, from_status: e.status },
    actor_user_id: session.user_id,
  });
  if (e.contract_id) revalidatePath(`/contratos/${e.contract_id}`);
  revalidatePath("/wallet");
}

/**
 * Cancela un cobro pendiente o rechazado (el cliente no pagará).
 */
export async function cancelWalletEntryAction(id: string, reason: string) {
  const session = await requireSession();
  if (
    !session.is_superadmin &&
    !session.roles.includes("company_admin") &&
    !session.roles.includes("commercial_director")
  ) {
    throw new Error("Solo admin/director puede cancelar");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: entry } = await admin
    .from("wallet_entries")
    .select("id, status, contract_id, contract_payment_id, company_id, amount_cents")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const e = entry as
    | {
        id: string;
        status: string;
        contract_id: string | null;
        contract_payment_id: string | null;
        company_id: string;
        amount_cents: number;
      }
    | null;
  if (!e) throw new Error("Cobro no encontrado");
  if (e.company_id !== session.company_id) throw new Error("Cobro de otra empresa");
  if (e.status === "validated" || e.status === "settled") {
    throw new Error("No se puede cancelar un cobro ya validado/liquidado");
  }
  if (!session.company_id) throw new Error("Sin empresa");
  // C6: "cancelled" no estaba en el enum y el usuario veía el error crudo de
  // Postgres. Ver ./cancelar (cae a "rejected" si falta la migración).
  const r = await cancelarCobrosWallet(
    admin,
    {
      companyId: session.company_id,
      id,
      estados: ["pending", "collected", "pending_settlement", "rejected"],
    },
    reason || "Cancelado por el usuario",
    session.user_id,
  );
  if (r.actualizados === 0) throw new Error("El cobro ha cambiado de estado; recarga la página");
  if (e.contract_payment_id) {
    // El pago del contrato sigue debiéndose (se cancela ESTE cobro, no la
    // deuda): vuelve a pendiente sin wallet, como antes.
    const { error: cpErr } = await admin
      .from("contract_payments")
      .update({ wallet_entry_id: null, status: "pending" })
      .eq("id", e.contract_payment_id)
      .eq("company_id", session.company_id)
      .neq("status", "cancelled");
    if (cpErr) {
      throw new Error(`Cobro cancelado, pero no se actualizó el pago del contrato: ${cpErr.message}`);
    }
  }
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "wallet_entry",
    subject_id: id,
    kind: "wallet.payment_cancelled",
    payload: { reason, amount_cents: e.amount_cents },
    actor_user_id: session.user_id,
  });
  if (e.contract_id) revalidatePath(`/contratos/${e.contract_id}`);
  revalidatePath("/wallet");
}

// =============================================================================
// Facturación desde wallet
// =============================================================================

export type InvoiceFromWalletResult =
  | {
      ok: true;
      invoice_id: string;
      /** I2: no se creó factura; el cobro se enlazó a esta (venta ya facturada). */
      enlazada_a?: string;
    }
  | { ok: false; error: string };


/**
 * Crea una factura borrador a partir de un wallet entry cobrado.
 * Vincula wallet.invoice_id → la factura.
 *
 * El amount_cents del wallet es el TOTAL pagado (con IVA). Separamos
 * base + IVA al 21% por defecto. El admin puede ajustar antes de emitir.
 */
export async function createInvoiceFromWalletAction(
  walletId: string,
): Promise<InvoiceFromWalletResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!session.is_superadmin && !session.roles.includes("company_admin")) {
      return { ok: false, error: "Solo admin puede facturar" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: row } = await admin
      .from("wallet_entries")
      .select(
        "id, company_id, customer_id, contract_id, contract_payment_id, concept, amount_cents, status, invoice_id",
      )
      .eq("id", walletId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    const w = row as
      | {
          id: string;
          company_id: string;
          customer_id: string | null;
          contract_id: string | null;
          contract_payment_id: string | null;
          concept: string;
          amount_cents: number;
          status: string;
          invoice_id: string | null;
        }
      | null;
    if (!w) return { ok: false, error: "Cobro no encontrado" };
    if (w.company_id !== session.company_id) return { ok: false, error: "Otra empresa" };
    if (!w.customer_id) {
      return {
        ok: false,
        error: "El cobro no tiene cliente asociado — no se puede facturar",
      };
    }
    if (w.invoice_id) return { ok: false, error: "Este cobro ya está facturado" };
    // I1: la fianza es un depósito que se devuelve al acabar el alquiler, no
    // una venta: no se factura ni lleva IVA.
    if (esConceptoFianza(w.concept)) {
      return {
        ok: false,
        error: "Una fianza no se factura: es un depósito que se devuelve al cliente al acabar el alquiler.",
      };
    }
    if (!["collected", "pending_settlement", "validated", "settled"].includes(w.status)) {
      return {
        ok: false,
        error: `Solo se factura un cobro confirmado (estado actual: ${w.status})`,
      };
    }

    // I2: el «Pago contado» de una venta cuya factura ya se hizo desde el
    // contrato NO crea otra factura: se enlaza a la existente (y, si el cobro
    // está confirmado, se aplica a ella).
    if (w.contract_id && esConceptoPagoContado(w.concept)) {
      const { data: venta } = await admin
        .from("invoices")
        .select("id, full_reference")
        .eq("company_id", session.company_id)
        .eq("contract_id", w.contract_id)
        .eq("kind", "invoice")
        .is("financier_id", null)
        .is("billing_period", null)
        .is("maintenance_contract_id", null)
        .not("status", "in", "(cancelled,void)")
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      const fv = venta as { id: string; full_reference: string } | null;
      if (fv) {
        const r = await enlazarWalletAFactura(admin, session.company_id, session.user_id, w, fv.id);
        if (!r.ok) return r;
        revalidatePath("/wallet");
        revalidatePath("/facturas");
        revalidatePath(`/facturas/${fv.id}`);
        revalidatePath(`/contratos/${w.contract_id}`);
        return { ok: true, invoice_id: fv.id, enlazada_a: fv.full_reference };
      }
    }

    // Guard: AEAT exige domicilio fiscal. Si el cliente no tiene dirección
    // ni tax_id, la factura quedaría inválida. Validar antes de generarla.
    const { data: cust } = await admin
      .from("customers")
      .select("tax_id, legal_name, trade_name, first_name, last_name, party_kind")
      .eq("id", w.customer_id)
      .maybeSingle();
    const cu = cust as
      | {
          tax_id: string | null;
          legal_name: string | null;
          trade_name: string | null;
          first_name: string | null;
          last_name: string | null;
          party_kind: "individual" | "company";
        }
      | null;
    if (!cu?.tax_id) {
      return {
        ok: false,
        error:
          "El cliente no tiene DNI/CIF. Complétalo en su ficha antes de facturar.",
      };
    }
    const { count: addrCount } = await admin
      .from("addresses")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", w.customer_id);
    if ((addrCount ?? 0) === 0) {
      return {
        ok: false,
        error:
          "El cliente no tiene dirección. Añade una dirección fiscal antes de facturar.",
      };
    }

    // Un cobro de cuota cuyo mes ya está facturado no se vuelve a facturar
    // (C3: el cron de antes no enlazaba el wallet con su factura).
    if (w.contract_payment_id) {
      const { data: cp } = await admin
        .from("contract_payments")
        .select("concept")
        .eq("id", w.contract_payment_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      const periodo = /(\d{4}-\d{2})/.exec((cp as { concept: string } | null)?.concept ?? "")?.[1];
      if (periodo && w.contract_id) {
        const { data: yaFact } = await admin
          .from("invoices")
          .select("full_reference")
          .eq("company_id", session.company_id)
          .eq("contract_id", w.contract_id)
          .eq("billing_period", periodo)
          .eq("kind", "invoice")
          .not("status", "in", "(cancelled,void)")
          .limit(1)
          .maybeSingle();
        if (yaFact) {
          return {
            ok: false,
            error: `Ese mes ya está facturado (${(yaFact as { full_reference: string }).full_reference}). Aplica el cobro a esa factura en vez de crear otra.`,
          };
        }
      }
    }

    // IVA configurable desde fiscal settings (antes hardcoded 21%).
    const { getFiscalSettings } = await import("@/modules/config/fiscal/actions");
    const fiscal = await getFiscalSettings();
    const ivaPercent = fiscal.invoice_default_iva ?? 21;

    // Lo cobrado es el TOTAL (IVA dentro). La línea va con iva_incluido: la
    // base se desglosa y el IVA es total − base, así la factura cuadra al
    // céntimo con el cobro (antes había importes, p. ej. 100,00 €, para los
    // que no existía base que cuadrara y salía 100,01 €).
    const { createInvoiceAction } = await import("@/modules/invoices/actions");
    const invoiceId = await createInvoiceAction({
      customer_id: w.customer_id,
      contract_id: w.contract_id ?? null,
      kind: "invoice",
      notes: w.concept,
      lines: [
        {
          description: w.concept,
          quantity: 1,
          unit_price_cents: w.amount_cents,
          iva_incluido: true,
          discount_percent: 0,
          tax_rate_percent: ivaPercent,
        },
      ],
    });

    const r = await enlazarWalletAFactura(admin, session.company_id, session.user_id, w, invoiceId);
    if (!r.ok) {
      return r.error.startsWith("Este cobro se facturó")
        ? { ok: false, error: "Este cobro se facturó a la vez desde otra pestaña. Revisa el borrador duplicado en Facturas." }
        : { ok: false, error: `Factura creada, pero ${r.error}` };
    }

    revalidatePath("/wallet");
    revalidatePath("/facturas");
    if (w.contract_id) revalidatePath(`/contratos/${w.contract_id}`);
    return { ok: true, invoice_id: invoiceId };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    console.error("[createInvoiceFromWallet]", e);
    return { ok: false, error: msg };
  }
}

export interface PendingInvoiceRow {
  id: string;
  concept: string;
  amount_cents: number;
  customer_id: string | null;
  customer_name: string | null;
  contract_id: string | null;
  contract_reference: string | null;
  collected_at: string | null;
  collected_by_name: string | null;
  method: string;
}

export async function listPendingInvoiceWalletEntries(): Promise<PendingInvoiceRow[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  if (!session.is_superadmin && !session.roles.includes("company_admin")) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("wallet_entries")
    .select(
      "id, concept, amount_cents, method, collected_at, collected_by_user_id, contract_id, customer_id, contracts(reference_code), customers(legal_name, trade_name, first_name, last_name)",
    )
    .eq("company_id", session.company_id)
    .is("invoice_id", null)
    .in("status", ["collected", "pending_settlement", "validated", "settled"])
    // I1: las fianzas no se facturan (depósito, no venta).
    .not("concept", "ilike", "%fianza%")
    .order("collected_at", { ascending: false })
    .limit(100);
  if (error) {
    if (/invoice_id/i.test(error.message ?? "")) return [];
    throw error;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((data as any[]) ?? []).filter((r) => !esConceptoFianza(r.concept));
  const userIds = Array.from(
    new Set(rows.map((r) => r.collected_by_user_id).filter(Boolean) as string[]),
  );
  const nameMap = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: profiles } = await admin
      .from("user_profiles")
      .select("user_id, full_name, display_name")
      .in("user_id", userIds);
    for (const p of ((profiles as { user_id: string; full_name: string | null; display_name: string | null }[] | null) ?? [])) {
      const nice = p.display_name?.trim() || p.full_name?.trim() || p.user_id.slice(0, 8);
      nameMap.set(p.user_id, nice);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    concept: r.concept,
    amount_cents: r.amount_cents,
    method: r.method,
    customer_id: r.customer_id,
    customer_name:
      r.customers?.trade_name ||
      r.customers?.legal_name ||
      [r.customers?.first_name, r.customers?.last_name].filter(Boolean).join(" ") ||
      null,
    contract_id: r.contract_id,
    contract_reference: r.contracts?.reference_code ?? null,
    collected_at: r.collected_at,
    collected_by_name: r.collected_by_user_id
      ? (nameMap.get(r.collected_by_user_id) ?? null)
      : null,
  }));
}

// ============================================================================
// Safe wrappers (result pattern) — 2026-05-20
// ============================================================================

export async function validateWalletEntrySafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await validateWalletEntryAction(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markWalletAsCollectedSafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markWalletAsCollectedAction(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function rejectWalletEntrySafeAction(
  id: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await rejectWalletEntryAction(id, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function cancelWalletEntrySafeAction(
  id: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await cancelWalletEntryAction(id, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function changeWalletMethodSafeAction(
  id: string,
  newMethod: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await changeWalletMethodAction(id, newMethod as never);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createWalletEntrySafeAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await createWalletEntryAction(input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
