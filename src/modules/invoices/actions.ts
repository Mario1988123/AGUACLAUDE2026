"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { getFiscalSettings } from "@/modules/config/fiscal/actions";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  createInvoiceCore,
  preciosContratoIncluyenIva,
  registrarCuotaMensualContrato,
} from "./create-core";
import { registrarCobroFactura } from "./cobros";
import { anularCobroCuotaDeFactura } from "./anular-cuota";
import { fechasAlEmitir, pendienteFactura } from "./importes";
import { madridDateKey } from "@/shared/lib/format-date";

export type InvoiceKind = "invoice" | "credit_note" | "proforma" | "delivery_note";
export type InvoiceStatus =
  | "draft"
  | "issued"
  | "paid"
  | "overdue"
  | "void"
  | "cancelled"
  | "proforma";

async function ensureAdmin() {
  const session = await requireSession();
  if (!session.is_superadmin && !session.roles.includes("company_admin"))
    throw new Error("Solo admin puede gestionar facturas");
  return session;
}

export interface InvoiceListItem {
  id: string;
  full_reference: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  customer_id: string;
  customer_name: string | null;
  contract_id: string | null;
  series_id: string;
  number: number;
  fiscal_year: number;
  issue_date: string;
  due_date: string | null;
  total_cents: number;
  pending_cents: number;
  /** ID de la factura rectificativa que rectifica a ESTA (si existe) */
  corrected_by_id: string | null;
  corrected_by_reference: string | null;
  /** ID de la factura original a la que ESTA rectifica (si es credit_note) */
  corrects_invoice_id: string | null;
  corrects_reference: string | null;
  /** Si la factura proviene de remesa mensual de mantenimiento, true.
   *  Permite badge "Remesa" + filtro en /facturas. */
  is_maintenance_remesa: boolean;
  billing_period: string | null;
}

export interface InvoiceLine {
  id?: string;
  description: string;
  quantity: number;
  unit_price_cents: number;
  discount_percent: number;
  tax_rate_percent: number;
  product_id?: string | null;
  /** El precio unitario lleva el IVA dentro (ver ./importes). */
  iva_incluido?: boolean;
  /** Importes que se respetan tal cual (rectificativas). */
  importes_fijos?: { subtotal_cents: number; tax_cents: number } | null;
  /** Solo lectura: importes guardados de la línea. */
  subtotal_cents?: number;
  tax_cents?: number;
  total_cents?: number;
}

export interface InvoiceDetail {
  id: string;
  full_reference: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  series_id: string;
  number: number;
  fiscal_year: number;
  customer_id: string;
  financier_id: string | null;
  customer_name: string | null;
  customer_fiscal_snapshot: Record<string, unknown> | null;
  company_fiscal_snapshot: Record<string, unknown> | null;
  contract_id: string | null;
  /** Periodo AAAA-MM si es la factura de una cuota mensual. */
  billing_period?: string | null;
  maintenance_contract_id?: string | null;
  corrects_invoice_id: string | null;
  issue_date: string;
  due_date: string | null;
  paid_at: string | null;
  subtotal_cents: number;
  tax_cents: number;
  withholdings_cents: number;
  total_cents: number;
  pending_cents: number;
  notes: string | null;
  /** URL de cotejo de la AEAT (QR VeriFactu), si la factura está registrada. */
  verifactu_qr_url?: string | null;
  lines: InvoiceLine[];
  payments: Array<{
    id: string;
    amount_cents: number;
    paid_at: string;
    wallet_entry_id: string | null;
    notes: string | null;
  }>;
}

// La numeración fiscal y el insert viven en ./create-core, que no es
// "use server": así el cron (sin sesión) crea facturas por el mismo camino
// que el alta manual, en vez de insertar a pelo como hacía antes.

function customerDisplayName(c: {
  party_kind: "individual" | "company";
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
}): string {
  if (c.party_kind === "company") return c.trade_name || c.legal_name || "Cliente";
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Cliente";
}

// calcLineTotals se movió a ./create-core (lo comparten el alta manual y el
// cron). Se reexporta el uso local vía import.

export async function listInvoices(filters?: {
  status?: InvoiceStatus;
  kind?: InvoiceKind;
  customer_id?: string;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<InvoiceListItem[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const limit = Math.min(500, filters?.limit ?? 50);
  const offset = Math.max(0, filters?.offset ?? 0);
  let query = admin
    .from("invoices")
    .select(
      "id, full_reference, kind, status, customer_id, contract_id, series_id, number, fiscal_year, issue_date, due_date, total_cents, corrects_invoice_id, maintenance_contract_id, billing_period",
    )
    .eq("company_id", session.company_id)
    .order("issue_date", { ascending: false })
    .range(offset, offset + limit - 1);
  if (filters?.status) query = query.eq("status", filters.status);
  if (filters?.kind) query = query.eq("kind", filters.kind);
  if (filters?.customer_id) query = query.eq("customer_id", filters.customer_id);
  if (filters?.q) {
    const q = filters.q.replace(/[%_]/g, "");
    query = query.ilike("full_reference", `%${q}%`);
  }
  const { data } = await query;
  type R = {
    id: string;
    full_reference: string;
    kind: InvoiceKind;
    status: InvoiceStatus;
    customer_id: string;
    contract_id: string | null;
    series_id: string;
    number: number;
    fiscal_year: number;
    issue_date: string;
    due_date: string | null;
    total_cents: number;
    corrects_invoice_id: string | null;
    maintenance_contract_id: string | null;
    billing_period: string | null;
  };
  const rows = (data ?? []) as R[];
  if (rows.length === 0) return [];

  // Resolver nombres de cliente
  const cIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const { data: cs } = await admin
    .from("customers")
    .select("id, party_kind, legal_name, trade_name, first_name, last_name")
    .in("id", cIds);
  const nameMap = new Map<string, string>();
  for (const c of (cs ?? []) as Array<{
    id: string;
    party_kind: "individual" | "company";
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
  }>) {
    nameMap.set(c.id, customerDisplayName(c));
  }

  // Pendiente = total - sum(payments)
  const ids = rows.map((r) => r.id);
  const { data: pays } = await admin
    .from("invoice_payments")
    .select("invoice_id, amount_cents")
    .in("invoice_id", ids);
  const paidMap = new Map<string, number>();
  for (const p of (pays ?? []) as Array<{ invoice_id: string; amount_cents: number }>) {
    paidMap.set(p.invoice_id, (paidMap.get(p.invoice_id) ?? 0) + p.amount_cents);
  }

  // Rectificativas: detectar qué facturas TIENEN una credit_note que las anula.
  // Buscamos credit_notes que apunten a estas facturas.
  const { data: rects } = await admin
    .from("invoices")
    .select("id, full_reference, corrects_invoice_id")
    .eq("kind", "credit_note")
    .in("corrects_invoice_id", ids);
  const rectMap = new Map<string, { id: string; ref: string }>();
  for (const r of (rects ?? []) as Array<{
    id: string;
    full_reference: string;
    corrects_invoice_id: string | null;
  }>) {
    if (r.corrects_invoice_id) {
      rectMap.set(r.corrects_invoice_id, { id: r.id, ref: r.full_reference });
    }
  }
  // Y para credit_notes, resolver referencia de la original.
  const origIds = Array.from(
    new Set(rows.filter((r) => r.corrects_invoice_id).map((r) => r.corrects_invoice_id as string)),
  );
  const origMap = new Map<string, string>();
  if (origIds.length > 0) {
    const { data: origs } = await admin
      .from("invoices")
      .select("id, full_reference")
      .in("id", origIds);
    for (const o of (origs ?? []) as Array<{ id: string; full_reference: string }>) {
      origMap.set(o.id, o.full_reference);
    }
  }

  return rows.map((r) => {
    // Si status='paid', 'cancelled' o 'void' → pending=0 aunque no haya
    // payments registrados (evita inconsistencia "Cobrada" con pendiente).
    // Rectificativas (total negativo) también a 0: no son una deuda.
    const pending = pendienteFactura({
      kind: r.kind,
      status: r.status,
      total_cents: r.total_cents,
      pagado_cents: paidMap.get(r.id) ?? 0,
    });
    const rect = rectMap.get(r.id) ?? null;
    return {
      ...r,
      customer_name: nameMap.get(r.customer_id) ?? null,
      pending_cents: pending,
      corrected_by_id: rect?.id ?? null,
      corrected_by_reference: rect?.ref ?? null,
      corrects_reference: r.corrects_invoice_id
        ? (origMap.get(r.corrects_invoice_id) ?? null)
        : null,
      is_maintenance_remesa: !!r.maintenance_contract_id,
      billing_period: r.billing_period ?? null,
    };
  });
}

export async function getInvoice(id: string): Promise<InvoiceDetail> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inv } = await admin
    .from("invoices")
    .select(
      "id, full_reference, kind, status, series_id, number, fiscal_year, customer_id, financier_id, customer_fiscal_snapshot, company_fiscal_snapshot, contract_id, billing_period, maintenance_contract_id, corrects_invoice_id, issue_date, due_date, paid_at, subtotal_cents, tax_cents, withholdings_cents, total_cents, notes, company_id, verifactu_qr_url",
    )
    .eq("id", id)
    .maybeSingle();
  if (!inv) throw new Error("Factura no encontrada");
  if ((inv as { company_id: string }).company_id !== session.company_id)
    throw new Error("Otra empresa");

  const { data: cust } = await admin
    .from("customers")
    .select("id, party_kind, legal_name, trade_name, first_name, last_name")
    .eq("id", (inv as { customer_id: string }).customer_id)
    .maybeSingle();
  const customerName = cust ? customerDisplayName(cust as never) : null;

  const { data: lines } = await admin
    .from("invoice_lines")
    .select(
      "id, description, quantity, unit_price_cents, discount_percent, tax_rate_percent, product_id, subtotal_cents, tax_cents, total_cents",
    )
    .eq("invoice_id", id)
    .order("display_order", { ascending: true });

  const { data: pays } = await admin
    .from("invoice_payments")
    .select("id, amount_cents, paid_at, wallet_entry_id, notes")
    .eq("invoice_id", id)
    .order("paid_at", { ascending: true });
  const paid = ((pays ?? []) as Array<{ amount_cents: number }>).reduce(
    (s, p) => s + p.amount_cents,
    0,
  );

  return {
    ...(inv as Omit<InvoiceDetail, "customer_name" | "lines" | "payments" | "pending_cents">),
    customer_name: customerName,
    lines: ((lines ?? []) as InvoiceLine[]).map((l) => ({
      ...l,
      quantity: Number(l.quantity),
      discount_percent: Number(l.discount_percent),
      tax_rate_percent: Number(l.tax_rate_percent),
    })),
    payments: (pays ?? []) as InvoiceDetail["payments"],
    pending_cents: pendienteFactura({
      kind: (inv as { kind: string }).kind,
      status: (inv as { status: string }).status,
      total_cents: (inv as { total_cents: number }).total_cents,
      pagado_cents: paid,
    }),
  };
}

interface CreateInvoiceInput {
  /** Cliente final (mutuamente excluyente con financier_id). */
  customer_id?: string | null;
  /** Financiera destinataria (Fase 6 — factura del renting). */
  financier_id?: string | null;
  contract_id?: string | null;
  kind?: InvoiceKind;
  due_date?: string | null;
  notes?: string | null;
  lines: InvoiceLine[];
  corrects_invoice_id?: string | null;
  /** Si la factura viene de una remesa de mantenimiento, apunta al
   *  maintenance_contracts.id. Aparece como badge "Remesa" en /facturas. */
  maintenance_contract_id?: string | null;
  /** Periodo de facturación (YYYY-MM) cuando proviene de remesa. */
  billing_period?: string | null;
}

export async function createInvoiceAction(input: CreateInvoiceInput): Promise<string> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // Las rectificativas solo nacen de createCreditNoteAction (copia exacta de
  // la original). Desde fuera no se aceptan importes "fijos": la factura se
  // calcula siempre a partir de cantidad, precio, descuento e IVA.
  if (input.kind === "credit_note") {
    throw new Error("Las rectificativas se crean desde la factura original");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { id } = await createInvoiceCore({
    admin,
    companyId: session.company_id,
    actorUserId: session.user_id,
    input: {
      ...input,
      corrects_invoice_id: null,
      lines: (input.lines ?? []).map((l) => ({ ...l, importes_fijos: null })),
    },
  });
  revalidatePath("/facturas");
  return id;
}

export async function markInvoiceIssuedAction(invoiceId: string): Promise<void> {
  const session = await ensureAdmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // M1: al emitir, la fecha de la factura es HOY (Madrid), no la del
  // borrador; el vencimiento no queda antes de la emisión.
  const { data: borrador } = await admin
    .from("invoices")
    .select("issue_date, due_date")
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const fechas = fechasAlEmitir(
    (borrador as { issue_date: string | null; due_date: string | null } | null) ?? {
      issue_date: null,
      due_date: null,
    },
    madridDateKey(new Date()),
  );
  const { data: emitidas, error: emErr } = await admin
    .from("invoices")
    .update({ status: "issued", issued_at: new Date().toISOString(), ...fechas })
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .eq("status", "draft")
    .select("id");
  if (emErr) throw new Error(emErr.message);

  // VeriFactu vía Verifacti: si la empresa lo tiene activado, la factura se
  // registra al emitirse (Verifacti solo acepta la fecha de hoy, por eso se
  // alinea la fecha del borrador). No hace nada si no está activado; un
  // fallo queda anotado en la ficha de la factura y no deshace la emisión.
  if (session.company_id && ((emitidas ?? []) as unknown[]).length > 0) {
    const { registrarAltaVerifactiSiProcede } = await import(
      "./external-providers/verifacti-envio"
    );
    await registrarAltaVerifactiSiProcede({
      admin,
      companyId: session.company_id,
      invoiceId,
      alinearFecha: true,
    });
  }

  // Trazabilidad: enlazar invoice_id en los stock_movements del contrato
  // que aún no tengan factura. Fail-soft (la columna puede no existir si
  // la migración Fase A no se aplicó).
  try {
    const { data: inv } = await admin
      .from("invoices")
      .select("contract_id")
      .eq("id", invoiceId)
      .maybeSingle();
    const cid = (inv as { contract_id: string | null } | null)?.contract_id;
    if (cid) {
      await admin
        .from("stock_movements")
        .update({ invoice_id: invoiceId })
        .eq("contract_id", cid)
        .is("invoice_id", null);
    }
  } catch (e) {
    console.warn("[markInvoiceIssued] no se pudo enlazar invoice_id a stock_movements:", e);
  }

  revalidatePath(`/facturas/${invoiceId}`);
  revalidatePath("/facturas");
}

export async function markInvoicePaidAction(
  invoiceId: string,
  amount_cents?: number,
): Promise<void> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inv } = await admin
    .from("invoices")
    .select("id, kind, status, total_cents, full_reference")
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!inv) throw new Error("Factura no encontrada");
  const f = inv as {
    id: string;
    kind: string;
    status: string;
    total_cents: number;
    full_reference: string;
  };
  let importe = amount_cents;
  if (importe == null) {
    // Sin importe → lo pendiente. La RPC vuelve a comprobarlo con la fila
    // bloqueada, así que una carrera aquí no puede cobrar de más.
    const { data: pays } = await admin
      .from("invoice_payments")
      .select("amount_cents")
      .eq("invoice_id", invoiceId);
    const pagado = ((pays ?? []) as Array<{ amount_cents: number }>).reduce(
      (s, p) => s + p.amount_cents,
      0,
    );
    importe = f.total_cents - pagado;
  }
  if (!Number.isInteger(importe) || importe <= 0) {
    throw new Error("La factura ya está totalmente cobrada o el importe no es válido");
  }

  // Wallet validado + invoice_payment + estado, todo en una transacción con
  // la factura bloqueada (I22): exige factura emitida y no cobra más de lo
  // pendiente. Un doble clic ya no crea dos cobros.
  await registrarCobroFactura({
    admin,
    companyId: session.company_id,
    invoiceId,
    importeCents: importe,
    usuarioId: session.user_id,
    permitirBorrador: false,
    crearWallet: { metodo: "transfer" },
    notas: `Cobro factura ${f.full_reference}`,
  });
  revalidatePath(`/facturas/${invoiceId}`);
  revalidatePath("/facturas");
  revalidatePath("/wallet");
}

/**
 * Anula una factura. Solo BORRADORES (C4): una factura emitida no se
 * cancela, se rectifica (la ley obliga a conservarla y a emitir la
 * rectificativa). El borrador anulado conserva su número para no dejar
 * huecos sin explicar.
 */
export async function cancelInvoiceAction(
  invoiceId: string,
  reason?: string,
  opciones?: { regenerarCuota?: boolean },
): Promise<void> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inv } = await admin
    .from("invoices")
    .select("id, status")
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!inv) throw new Error("Factura no encontrada");
  const st = (inv as { status: string }).status;
  if (st !== "draft") {
    throw new Error(
      st === "cancelled"
        ? "La factura ya está anulada"
        : "Una factura emitida no se puede cancelar: crea una rectificativa.",
    );
  }
  const { count: pagos } = await admin
    .from("invoice_payments")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", invoiceId);
  if ((pagos ?? 0) > 0) {
    throw new Error("La factura tiene cobros registrados: no se puede anular");
  }
  const ahora = new Date().toISOString();
  // El motivo va a cancelled_reason (no a notes, que antes se SOBRESCRIBÍA y
  // destruía las notas previas). Filtro por status=draft: si entre medias la
  // emitieron, no se toca.
  const r = await admin
    .from("invoices")
    .update({
      status: "cancelled",
      cancelled_reason: reason ?? null,
      cancelled_at: ahora,
      cancelled_by: session.user_id,
    })
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .eq("status", "draft")
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (((r.data ?? []) as unknown[]).length === 0) {
    throw new Error("La factura ha cambiado de estado; recarga la página");
  }
  // I3: si es una cuota mensual, su cobro domiciliado deja de cobrarse.
  await anularCobroCuotaDeFactura({
    admin,
    companyId: session.company_id,
    invoiceId,
    usuarioId: session.user_id,
    regenerar: !!opciones?.regenerarCuota,
  });
  revalidatePath(`/facturas/${invoiceId}`);
  revalidatePath("/facturas");
  revalidatePath("/wallet");
}

/**
 * Borra o rectifica una factura según las reglas fiscales:
 *
 * - Si es un BORRADOR (status='draft') Y es la ÚLTIMA de la numeración en
 *   su serie/año fiscal → permitir DELETE duro (la numeración mantiene su
 *   continuidad porque liberamos el último número).
 * - Si NO es draft o NO es la última → forzar RECTIFICATIVA (credit_note)
 *   que la anule contablemente sin romper la numeración.
 *
 * Devuelve:
 *   { deleted: true } si la borró
 *   { deleted: false, credit_note_id } si creó rectificativa
 */
export async function deleteOrRectifyInvoiceAction(
  invoiceId: string,
): Promise<{ deleted: boolean; credit_note_id?: string }> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inv } = await admin
    .from("invoices")
    .select("id, status, kind, series_id, number, fiscal_year")
    .eq("id", invoiceId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!inv) throw new Error("Factura no encontrada");
  const i = inv as {
    id: string;
    status: string;
    kind: string;
    series_id: string;
    number: number;
    fiscal_year: number;
  };

  // Comprobar si es la última de su numeración (no hay otra con número
  // mayor en la misma serie + año).
  const { data: laterRows } = await admin
    .from("invoices")
    .select("id")
    .eq("company_id", session.company_id)
    .eq("series_id", i.series_id)
    .eq("fiscal_year", i.fiscal_year)
    .gt("number", i.number)
    .limit(1);
  const isLast = ((laterRows ?? []) as Array<unknown>).length === 0;

  // Comprobar si ya existe una rectificativa que la corrige.
  const { data: existingCredit } = await admin
    .from("invoices")
    .select("id")
    .eq("corrects_invoice_id", invoiceId)
    .eq("kind", "credit_note")
    .limit(1)
    .maybeSingle();
  if (existingCredit) {
    throw new Error("Esta factura ya tiene una rectificativa. No se puede volver a anular.");
  }

  // Caso 1: borrado duro permitido.
  if (i.status === "draft" && isLast) {
    // Liberar el número para que la siguiente factura tome este número
    // (decrementar next_number de la serie). Guard ATÓMICO: solo se decrementa
    // si next_number SIGUE siendo i.number+1 — si entre el chequeo isLast y
    // este UPDATE otra factura concurrente ya tomó el siguiente número
    // (next_number subió por encima), no decrementamos; queda un hueco (no
    // duplicado). Antes usábamos `.gte()` que en esa carrera generaba
    // numeración duplicada (decisión 2026-05-30).
    // (Se hace DESPUÉS de borrar: si el borrado fallara con el contador ya
    // decrementado, la siguiente factura repetiría número.)
    // Un borrador con cobros no se borra (el dinero quedaría huérfano).
    const { count: pagos } = await admin
      .from("invoice_payments")
      .select("id", { count: "exact", head: true })
      .eq("invoice_id", invoiceId);
    if ((pagos ?? 0) > 0) {
      throw new Error("La factura tiene cobros registrados: no se puede borrar");
    }
    // I3: si es una cuota mensual, su cobro domiciliado deja de cobrarse
    // (antes de borrarla: después no se sabría qué cobros eran suyos).
    await anularCobroCuotaDeFactura({
      admin,
      companyId: session.company_id,
      invoiceId,
      usuarioId: session.user_id,
    });
    // El cobro de la cuota (wallet) que apuntaba a este borrador vuelve a
    // "pendiente de facturar" en vez de quedar apuntando a una factura borrada.
    await admin
      .from("wallet_entries")
      .update({ invoice_id: null })
      .eq("company_id", session.company_id)
      .eq("invoice_id", invoiceId);
    // Borrar líneas primero (FK)
    const { error: lErr } = await admin.from("invoice_lines").delete().eq("invoice_id", invoiceId);
    if (lErr) throw new Error(lErr.message);
    const { error: dErr } = await admin
      .from("invoices")
      .delete()
      .eq("id", invoiceId)
      .eq("company_id", session.company_id)
      .eq("status", "draft");
    if (dErr) throw new Error(dErr.message);
    await admin
      .from("invoice_series")
      .update({ next_number: i.number })
      .eq("id", i.series_id)
      // Y del mismo ejercicio: tras el reinicio anual el contador es de otro año.
      .eq("current_year", i.fiscal_year)
      .eq("next_number", i.number + 1);
    revalidatePath("/facturas");
    return { deleted: true };
  }

  // Caso 2: borrador que no es el último → se ANULA conservando su número
  // (un borrador nunca se emitió: no hay nada que rectificar). Antes se le
  // creaba una rectificativa a un borrador.
  if (i.status === "draft") {
    await cancelInvoiceAction(invoiceId, "Borrador anulado (no era el último de la serie)");
    revalidatePath("/facturas");
    return { deleted: false };
  }
  if (i.status === "cancelled" || i.status === "void") {
    throw new Error("La factura ya está anulada");
  }

  // Caso 3: emitida → rectificativa por diferencias que la anula entera (la
  // original no cobrada se marca cancelada dentro de createCreditNoteAction).
  const creditId = await createCreditNoteAction(invoiceId);
  revalidatePath("/facturas");
  return { deleted: false, credit_note_id: creditId };
}

/**
 * Crea una factura rectificativa (por diferencias) que anula la original
 * entera: copia cada línea con la cantidad en negativo y los importes
 * EXACTOS guardados, cambiados de signo (no se recalculan: una cuota con IVA
 * incluido recalculada daría 99,99 € en vez de 100,00 €).
 *
 * Solo sobre facturas emitidas (issued/overdue/paid) y una sola vez.
 */
export async function createCreditNoteAction(
  originalId: string,
  opciones?: { regenerarCuota?: boolean },
): Promise<string> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  const orig = await getInvoice(originalId);
  if (orig.kind !== "invoice") {
    throw new Error("Solo se rectifican facturas ordinarias");
  }
  if (!["issued", "overdue", "paid"].includes(orig.status)) {
    throw new Error(
      orig.status === "draft"
        ? "Un borrador no se rectifica: bórralo o anúlalo"
        : `No se puede rectificar una factura en estado ${orig.status}`,
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: existing } = await admin
    .from("invoices")
    .select("id, full_reference")
    .eq("company_id", session.company_id)
    .eq("corrects_invoice_id", originalId)
    .eq("kind", "credit_note")
    .not("status", "in", "(cancelled,void)")
    .limit(1)
    .maybeSingle();
  if (existing) {
    throw new Error(
      `Esta factura ya tiene una rectificativa (${(existing as { full_reference: string }).full_reference}).`,
    );
  }
  const { id } = await createInvoiceCore({
    admin,
    companyId: session.company_id,
    actorUserId: session.user_id,
    input: {
      customer_id: orig.customer_id ?? null,
      financier_id: orig.financier_id ?? null,
      contract_id: orig.contract_id,
      kind: "credit_note",
      corrects_invoice_id: originalId,
      notes: `Rectificativa de ${orig.full_reference}`,
      lines: orig.lines.map((l) => ({
        description: l.description,
        quantity: -Math.abs(l.quantity),
        unit_price_cents: l.unit_price_cents,
        discount_percent: l.discount_percent,
        tax_rate_percent: l.tax_rate_percent,
        product_id: l.product_id ?? null,
        importes_fijos: {
          subtotal_cents: -(l.subtotal_cents ?? 0),
          tax_cents: -(l.tax_cents ?? 0),
        },
      })),
    },
  });
  // La original deja de ser una deuda: si no estaba cobrada se marca
  // cancelada (sigue existiendo, con su número, y la rectificativa la anula
  // contablemente). Si estaba cobrada, se queda "paid": la devolución del
  // dinero al cliente es un movimiento aparte. Antes esto solo lo hacía
  // «Borrar o rectificar» del listado; «Crear rectificativa» de la ficha
  // dejaba la original pendiente y acababa en recordatorios de impago.
  if (orig.status !== "paid") {
    const { error: uErr } = await admin
      .from("invoices")
      .update({
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
        cancelled_by: session.user_id,
        cancelled_reason: "Anulada por rectificativa",
      })
      .eq("id", originalId)
      .eq("company_id", session.company_id)
      .in("status", ["issued", "overdue"]);
    if (uErr) throw new Error(uErr.message);
    // I3: si era una cuota mensual, su cobro domiciliado deja de cobrarse.
    await anularCobroCuotaDeFactura({
      admin,
      companyId: session.company_id,
      invoiceId: originalId,
      usuarioId: session.user_id,
      regenerar: !!opciones?.regenerarCuota,
    });
    revalidatePath(`/facturas/${originalId}`);
    revalidatePath("/wallet");
  }
  revalidatePath("/facturas");
  return id;
}

/**
 * Crea una factura a partir de un contrato firmado: una línea por contract_item.
 */
/**
 * Versión "result pattern" para usarse desde UI cliente sin perder el
 * mensaje de error en producción (Next.js redacta thrown errors).
 */
export async function createInvoiceFromContractSafeAction(
  contractId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const id = await createInvoiceFromContractAction(contractId);
    return { ok: true, id };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "No se pudo crear la factura",
    };
  }
}

export async function createInvoiceFromContractAction(contractId: string): Promise<string> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin salta RLS → filtrar por company_id (la factura copia datos
  // fiscales del cliente del contrato; sin esto se facturaría sobre uno ajeno).
  const { data: c } = await admin
    .from("contracts")
    .select(
      "id, customer_id, total_cash_cents, monthly_cents, plan_type, status, service_start_date, signed_at, reference_code",
    )
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!c) throw new Error("Contrato no encontrado o no pertenece a tu empresa");
  const con = c as {
    id: string;
    customer_id: string;
    total_cash_cents: number | null;
    monthly_cents: number | null;
    plan_type: "cash" | "rental" | "renting";
    status: string;
    service_start_date: string | null;
    signed_at: string | null;
    reference_code: string | null;
  };

  // Guard: no se puede facturar un contrato que no esté en vigor.
  // - Para CASH (compra al contado): requiere instalación completada
  //   (contract.status='active' tras completeInstallation o cron de
  //   activación por service_start_date).
  // - Para RENTAL/RENTING: el alquiler/renting entra en vigor con la fecha
  //   pactada (service_start_date). No se puede facturar antes de esa fecha.
  if (con.status === "draft" || con.status === "pending_data") {
    throw new Error(
      `El contrato ${con.reference_code ?? ""} no está firmado todavía. Firma primero.`.trim(),
    );
  }
  if (con.status === "cancelled") {
    throw new Error("No se puede facturar un contrato cancelado.");
  }
  // [decide] Este botón factura la VENTA (contado). Un alquiler o renting se
  // factura mes a mes con la cuota (cron / "Generar cuotas"); antes aquí se
  // facturaba la cuota de contract_items como si fuera el importe del
  // contrato.
  if (con.plan_type !== "cash") {
    throw new Error(
      'Los alquileres y rentings se facturan por cuotas mensuales (botón "Generar cuotas" o el proceso automático), no desde aquí.',
    );
  }
  // Idempotencia: un contrato de contado tiene UNA factura de venta. Cada clic
  // creaba otra.
  {
    const { data: previa } = await admin
      .from("invoices")
      .select("id, full_reference")
      .eq("company_id", session.company_id)
      .eq("contract_id", contractId)
      .eq("kind", "invoice")
      .is("financier_id", null)
      .is("billing_period", null)
      .is("maintenance_contract_id", null)
      .not("status", "in", "(cancelled,void)")
      .is("deleted_at", null)
      .limit(1)
      .maybeSingle();
    if (previa) {
      throw new Error(
        `Este contrato ya tiene factura (${(previa as { full_reference: string }).full_reference}).`,
      );
    }
  }
  // Tanto venta como alquiler/renting REQUIEREN instalación completada
  // (decisión usuario 2026-05-10: "el alquiler entra en vigor desde la fecha
  // de instalación"). Buscamos la instalación 'normal' completada del
  // contrato. Otros kinds (uninstall/relocation/free_trial) no cuentan.
  const { data: instRows } = await admin
    .from("installations")
    .select("id, status, completed_at, kind")
    .eq("contract_id", contractId)
    .in("kind", ["normal"])
    .order("completed_at", { ascending: false });
  type InstRow = {
    id: string;
    status: string;
    completed_at: string | null;
    kind: string;
  };
  const completedInstall = ((instRows ?? []) as InstRow[]).find(
    (i) => i.status === "completed" && i.completed_at,
  );
  if (!completedInstall) {
    throw new Error(
      con.plan_type === "cash"
        ? "No se puede facturar la venta hasta que la instalación esté completada."
        : "No se puede facturar el alquiler hasta que la instalación esté completada (entra en vigor desde la fecha de instalación).",
    );
  }
  // Si rental/renting tiene service_start_date EXPLÍCITA en futuro respecto
  // a la instalación, esa fecha manda (caso "instalo el día 18 pero arranca
  // el 1 del mes siguiente"). Si no hay override, vale la fecha de instalación.
  if (con.plan_type !== "cash" && con.service_start_date) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startDate = new Date(con.service_start_date);
    startDate.setHours(0, 0, 0, 0);
    if (startDate.getTime() > today.getTime()) {
      throw new Error(
        `Este ${con.plan_type === "rental" ? "alquiler" : "renting"} arranca el ${startDate.toLocaleDateString(
          "es-ES",
        )} (fecha pactada). No se puede facturar antes.`,
      );
    }
  }

  const { data: items } = await admin
    .from("contract_items")
    .select("product_name_snapshot, quantity, unit_price_cash_cents:unit_price_cents")
    .eq("contract_id", contractId);
  type CI = {
    product_name_snapshot: string;
    quantity: number;
    unit_price_cash_cents: number | null;
  };
  const ci = (items ?? []) as CI[];
  const fiscal = await getFiscalSettings();
  // C5: el precio del contrato lleva el IVA dentro si se firmó con un
  // particular (pickPrice). Antes se trataba siempre como base y al
  // particular se le cobraba el IVA dos veces (1.210 € → 1.464,10 €).
  const ivaIncluido = await preciosContratoIncluyenIva(admin, session.company_id, contractId);
  const lines: InvoiceLine[] =
    ci.length > 0
      ? ci.map((it) => ({
          description: it.product_name_snapshot,
          quantity: Number(it.quantity),
          unit_price_cents: it.unit_price_cash_cents ?? 0,
          iva_incluido: ivaIncluido,
          discount_percent: 0,
          tax_rate_percent: fiscal.invoice_default_iva,
        }))
      : [
          {
            description: `Contrato ${con.reference_code ?? ""}`.trim(),
            quantity: 1,
            unit_price_cents: con.total_cash_cents ?? 0,
            iva_incluido: ivaIncluido,
            discount_percent: 0,
            tax_rate_percent: fiscal.invoice_default_iva,
          },
        ];

  const invoiceId = await createInvoiceAction({
    customer_id: con.customer_id,
    contract_id: contractId,
    lines,
  });

  // I2 (superauditoría 2026-12-03): el cobro «Pago contado» de esta venta se
  // enlaza a ESTA factura (y se aplica si ya está confirmado). Antes quedaba
  // suelto: salía en «Pendientes de facturar» y «Facturar» creaba otra
  // factura por la misma venta mientras esta seguía pendiente.
  try {
    const { esConceptoPagoContado } = await import("@/modules/wallet/reglas-cobro");
    const { enlazarWalletAFactura } = await import("@/modules/wallet/enlazar-factura");
    const { data: ws } = await admin
      .from("wallet_entries")
      .select("id, concept, amount_cents, status")
      .eq("company_id", session.company_id)
      .eq("contract_id", contractId)
      .is("invoice_id", null)
      .not("status", "in", "(rejected,cancelled)")
      .order("created_at", { ascending: true });
    const cobros = ((ws ?? []) as Array<{ id: string; concept: string; amount_cents: number; status: string }>).filter(
      (w) => esConceptoPagoContado(w.concept),
    );
    for (const w of cobros) {
      const r = await enlazarWalletAFactura(admin, session.company_id, session.user_id, w, invoiceId);
      if (!r.ok) console.error("[createInvoiceFromContract] enlazar cobro", w.id, r.error);
    }
    if (cobros.length > 0) revalidatePath("/wallet");
  } catch (e) {
    console.error("[createInvoiceFromContract] enlazar cobros de la venta:", e);
  }
  return invoiceId;
}

/**
 * Crea la factura emitida a la FINANCIERA por un contrato renting o
 * financiación. Base = financier_payment_cents del contrato (lo que la
 * empresa percibe). IVA 21% encima. Una sola línea con concepto que
 * referencia el contrato.
 *
 * Decisión usuario 2026-05-14:
 *  · renting estricto → factura a la financiera (no al cliente)
 *  · financiación pura → factura al cliente (createInvoiceFromContractAction)
 */
export async function createInvoiceForFinancierFromContractAction(
  contractId: string,
): Promise<string> {
  const session = await ensureAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  const { data: c } = await admin
    .from("contracts")
    .select(
      "id, status, reference_code, plan_type, financier_id, financier_payment_cents, financier_term_months",
    )
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!c) throw new Error("Contrato no encontrado o no pertenece a tu empresa");
  const con = c as {
    id: string;
    status: string;
    reference_code: string | null;
    plan_type: "cash" | "rental" | "renting";
    financier_id: string | null;
    financier_payment_cents: number | null;
    financier_term_months: number | null;
  };
  if (con.status === "draft" || con.status === "pending_data") {
    throw new Error("El contrato no está firmado todavía.");
  }
  if (con.status === "cancelled") {
    throw new Error("Contrato cancelado.");
  }
  if (!con.financier_id) {
    throw new Error(
      "Este contrato no tiene financiera asignada. Asigna una en la propuesta antes de facturar a la financiera.",
    );
  }
  const capital = con.financier_payment_cents ?? 0;
  if (capital <= 0) {
    throw new Error(
      "Falta el importe que la financiera te paga (capital empresa). Edítalo en la propuesta/contrato antes de facturar.",
    );
  }
  // Idempotencia: si ya hay factura emitida a esta financiera por este
  // contrato, no creamos otra.
  const { data: existing } = await admin
    .from("invoices")
    .select("id, full_reference")
    .eq("contract_id", contractId)
    .eq("financier_id", con.financier_id)
    .limit(1)
    .maybeSingle();
  if (existing) {
    throw new Error(
      `Ya hay una factura emitida a esta financiera por este contrato (${(existing as { full_reference: string }).full_reference}).`,
    );
  }

  const fiscal = await getFiscalSettings();
  const description = `${con.plan_type === "renting" ? "Renting" : "Financiación"} ${
    con.financier_term_months ? `${con.financier_term_months}m ` : ""
  }· Contrato ${con.reference_code ?? `#${con.id.slice(0, 8)}`}`;

  return createInvoiceAction({
    customer_id: null,
    financier_id: con.financier_id,
    contract_id: contractId,
    lines: [
      {
        description,
        quantity: 1,
        unit_price_cents: capital,
        discount_percent: 0,
        tax_rate_percent: fiscal.invoice_default_iva,
      },
    ],
  });
}

// createInvoiceFromWalletEntryAction → ELIMINADA (2026-05-11). La función
// canónica es wallet/actions.ts:createInvoiceFromWalletAction. Tiene los
// guards completos (tax_id, dirección, status válido), devuelve result
// pattern { ok, invoice_id, error } que la UI usa, marca status='paid' y
// crea invoice_payments. La versión anterior aquí estaba huérfana.

/**
 * "Generar cuotas" (botón de /facturas). Hace EXACTAMENTE lo mismo que el
 * cron del día 1 (I28): mismos contratos (alquiler/renting `active`, no
 * pausados, ya en facturación), mismo periodo (mes de Madrid), mismo
 * desglose de IVA según el cliente con el que se firmó, y la cuota completa
 * (factura + cobro + wallet enlazado). Idempotente por (contrato, periodo):
 * si el cron ya la generó, no duplica.
 *
 * Antes: desglosaba el IVA también a empresas, filtraba `signed` (un
 * alquiler instalado está `active`), no ponía billing_period y en modo
 * VeriFactu llamaba a un insert que fallaba por columnas NOT NULL.
 */
export async function generateMonthlyRecurringInvoicesAction(): Promise<{ created: number }> {
  const session = await ensureAdmin();
  // Botón oculto salvo al superadmin (Mario 2026-12-04): las cuotas las
  // genera el cron diario. La acción se cierra igual que el botón.
  if (!session.is_superadmin) throw new Error("Las cuotas se generan solas cada día");
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const hoy = madridDateKey(new Date());
  const monthLabel = hoy.slice(0, 7);
  const [y, m] = monthLabel.split("-").map(Number) as [number, number];
  // Vencimiento: último día del mes (como el cron).
  const ultimoDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dueDate = `${monthLabel}-${String(ultimoDia).padStart(2, "0")}`;

  const { data: contracts, error } = await admin
    .from("contracts")
    .select("id, customer_id, monthly_cents, reference_code, paused_at, billing_starts_at")
    .eq("company_id", session.company_id)
    .in("plan_type", ["rental", "renting"])
    .eq("status", "active")
    .gt("monthly_cents", 0)
    .is("deleted_at", null);
  if (error) throw new Error(error.message);
  type C = {
    id: string;
    customer_id: string;
    monthly_cents: number;
    reference_code: string | null;
    paused_at: string | null;
    billing_starts_at: string | null;
  };
  const fiscal = await getFiscalSettings();
  let created = 0;
  const errores: string[] = [];
  for (const c of (contracts ?? []) as C[]) {
    if (c.paused_at) continue;
    if (c.billing_starts_at && c.billing_starts_at > hoy) continue;
    try {
      const r = await registrarCuotaMensualContrato({
        admin,
        companyId: session.company_id,
        contract: {
          id: c.id,
          customer_id: c.customer_id,
          monthly_cents: c.monthly_cents,
          reference_code: c.reference_code,
        },
        monthLabel,
        dueDate,
        fiscal,
        actorUserId: session.user_id,
      });
      if (r.estado === "creada") created++;
    } catch (e) {
      errores.push(
        `${c.reference_code ?? c.id.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  if (created > 0) {
    revalidatePath("/facturas");
    revalidatePath("/wallet");
  }
  if (errores.length > 0) {
    throw new Error(
      `Se generaron ${created} cuotas; fallaron ${errores.length}: ${errores.slice(0, 3).join(" · ")}`,
    );
  }
  return { created };
}

// ============================================================================
// Safe wrappers (result pattern) — 2026-05-20
// ============================================================================

export async function markInvoiceIssuedSafeAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markInvoiceIssuedAction(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markInvoicePaidSafeAction(
  id: string,
  amount?: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markInvoicePaidAction(id, amount);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function cancelInvoiceSafeAction(
  id: string,
  reason: string,
  opciones?: { regenerarCuota?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await cancelInvoiceAction(id, reason, opciones);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createCreditNoteSafeAction(
  invoiceId: string,
  opciones?: { regenerarCuota?: boolean },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const id = await createCreditNoteAction(invoiceId, opciones);
    return { ok: true, id: id as unknown as string };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createInvoiceSafeAction(
  input: unknown,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const id = await createInvoiceAction(input as never);
    return { ok: true, id: id as unknown as string };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function deleteOrRectifyInvoiceSafeAction(
  invoiceId: string,
): Promise<{ ok: true; deleted: boolean; credit_note_id?: string } | { ok: false; error: string }> {
  try {
    const r = await deleteOrRectifyInvoiceAction(invoiceId);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

// =================== Safe wrappers ===================

export async function generateMonthlyRecurringInvoicesSafeAction(): Promise<
  { ok: true; created: number } | { ok: false; error: string }
> {
  try {
    const r = await generateMonthlyRecurringInvoicesAction();
    return { ok: true, created: r.created };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createInvoiceForFinancierFromContractSafeAction(
  contractId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const id = await createInvoiceForFinancierFromContractAction(contractId);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
