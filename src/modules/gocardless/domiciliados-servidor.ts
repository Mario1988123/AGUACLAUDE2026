import "server-only";

import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { ESTADOS_GC_VIVOS } from "./estados";
import {
  clasificarDomiciliados,
  type FilaPorCobrar,
  type MandatoCobrable,
  type PagoDomiciliado,
} from "./domiciliados";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const ESTADOS_MANDATO_COBRABLE = ["active", "submitted", "pending_submission"];

function nombreCliente(c: {
  party_kind: string | null;
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
} | undefined): string {
  if (!c) return "Cliente";
  if (c.party_kind === "company") return c.trade_name || c.legal_name || "Empresa";
  return [c.first_name, c.last_name].filter(Boolean).join(" ") || c.legal_name || "Cliente";
}

/**
 * Pagos iniciales domiciliados y pendientes de contratos vivos de la empresa,
 * repartidos en «por cobrar» y «sin autorización firmada». Lee con el
 * cliente admin: quien llama ya comprobó que es admin o dirección.
 */
export async function leerDomiciliados(
  admin: Db,
  companyId: string,
): Promise<{ porCobrar: FilaPorCobrar[]; sinAutorizacion: PagoDomiciliado[] }> {
  type Fila = {
    id: string;
    concept: string;
    amount_cents: number;
    moment: string;
    created_at: string;
    contract_id: string;
    contracts: { reference_code: string | null; customer_id: string | null };
  };
  const filas = await fetchAllRows<Fila>(
    (from, to) =>
      admin
        .from("contract_payments")
        .select("id, concept, amount_cents, moment, created_at, contract_id, contracts!inner(reference_code, customer_id, status, deleted_at, company_id)")
        .eq("company_id", companyId)
        .eq("method", "direct_debit")
        .eq("status", "pending")
        .in("moment", ["on_signature", "on_installation"])
        .gt("amount_cents", 0)
        .eq("contracts.company_id", companyId)
        .in("contracts.status", ["signed", "active"])
        .is("contracts.deleted_at", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { maxRows: 5000, label: "domiciliados" },
  );
  const conCliente = filas.filter((f) => f.contracts?.customer_id);
  const idsClientes = [...new Set(conCliente.map((f) => f.contracts.customer_id as string))];
  const idsPagos = conCliente.map((f) => f.id);

  const clientes = new Map<string, Parameters<typeof nombreCliente>[0]>();
  const mandatos = new Map<string, MandatoCobrable[]>();
  const cargos = new Map<string, string>();
  for (let i = 0; i < idsClientes.length; i += 150) {
    const tramo = idsClientes.slice(i, i + 150);
    const [c, m] = await Promise.all([
      admin
        .from("customers")
        .select("id, party_kind, legal_name, trade_name, first_name, last_name")
        .eq("company_id", companyId)
        .in("id", tramo),
      admin
        .from("gocardless_mandates")
        .select("id, customer_id, status, bank_name, iban_last4, created_at")
        .eq("company_id", companyId)
        .in("customer_id", tramo)
        .in("status", ESTADOS_MANDATO_COBRABLE)
        .order("created_at", { ascending: false }),
    ]);
    if (c.error) throw new Error(c.error.message);
    if (m.error) throw new Error(m.error.message);
    for (const r of c.data ?? []) clientes.set(r.id, r);
    for (const r of (m.data ?? []) as Array<{ id: string; customer_id: string; status: string; bank_name: string | null; iban_last4: string | null }>) {
      const l = mandatos.get(r.customer_id) ?? [];
      l.push({ id: r.id, label: `${r.bank_name ?? "Banco"} · ****${r.iban_last4 ?? "----"}`, status: r.status });
      mandatos.set(r.customer_id, l);
    }
  }
  for (let i = 0; i < idsPagos.length; i += 150) {
    const { data, error } = await admin
      .from("gocardless_payments")
      .select("contract_payment_id, status")
      .eq("company_id", companyId)
      .in("contract_payment_id", idsPagos.slice(i, i + 150))
      .in("status", [...ESTADOS_GC_VIVOS]);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ contract_payment_id: string; status: string }>) {
      cargos.set(r.contract_payment_id, r.status);
    }
  }

  const pagos: PagoDomiciliado[] = conCliente.map((f) => ({
    id: f.id,
    concept: f.concept,
    amount_cents: f.amount_cents,
    moment: f.moment,
    created_at: f.created_at,
    contract_id: f.contract_id,
    contract_reference: f.contracts.reference_code,
    customer_id: f.contracts.customer_id as string,
    customer_name: nombreCliente(clientes.get(f.contracts.customer_id as string)),
  }));
  return clasificarDomiciliados(pagos, mandatos, cargos);
}
