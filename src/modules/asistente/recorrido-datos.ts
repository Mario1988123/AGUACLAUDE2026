import "server-only";

import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { filtrarVentaNueva, type ContratoRecorrido, type DatosRecorrido, type PropuestaRecorrido } from "./recorrido";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = any;

/**
 * Lee lo necesario para `pasoDeRecorrido` de un cliente, con el cliente de
 * Supabase del usuario (RLS): si no puede ver el cliente, devuelve null.
 * Se puede pasar otro cliente (p. ej. en pruebas con datos reales).
 */
export async function datosRecorridoCliente(
  customerId: string,
  clienteDb?: Cliente,
  /** «Venta nueva» (M2): solo lo creado o tocado desde aquí. */
  desde?: string | null,
): Promise<DatosRecorrido | null> {
  const db: Cliente = clienteDb ?? (await createClient());

  const { data: cliente, error: errCliente } = await db
    .from("customers")
    .select("id, company_id, party_kind, legal_name, first_name, phone_primary")
    .eq("id", customerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (errCliente) throw new Error(errCliente.message);
  if (!cliente) return null;

  const [direcciones, propuestas, contratos, cuentas] = await Promise.all([
    db.from("addresses").select("id").eq("customer_id", customerId).is("deleted_at", null).limit(1),
    db
      .from("proposals")
      .select("id, status, updated_at, chosen_plan_type, proposal_items(count)")
      .eq("customer_id", customerId)
      .is("deleted_at", null),
    db
      .from("contracts")
      .select("id, status, signed_at, created_at, source_proposal_id")
      .eq("customer_id", customerId)
      .is("deleted_at", null),
    // Solo el hecho «tiene cuenta», con admin + empresa (Superauditoría
    // 2026-12-03, M1): la RLS de cuentas es solo de admin y al comercial le
    // reaparecía siempre «Datos de pago». El cliente ya se ha leído arriba con
    // la RLS del usuario (si no lo ve, se sale antes). Nunca se lee el IBAN.
    (createAdminClient() as Cliente)
      .from("customer_bank_accounts")
      .select("id")
      .eq("customer_id", customerId)
      .eq("company_id", cliente.company_id)
      .is("deleted_at", null)
      .limit(1),
  ]);
  for (const r of [direcciones, propuestas, contratos, cuentas]) {
    if (r.error) throw new Error(r.error.message);
  }

  const filasContratos = (contratos.data ?? []) as Array<{
    id: string;
    status: string;
    signed_at: string | null;
    created_at: string;
    source_proposal_id: string | null;
  }>;

  // Pagos iniciales «a la firma» sin cobrar ni domiciliar, por contrato
  // (lo domiciliado ya está gestionado: `porDecidir` de paso-cobro.ts).
  const pendientes = new Map<string, number>();
  const idsContratos = filasContratos.map((c) => c.id);
  if (idsContratos.length > 0) {
    const { data: pagos, error } = await db
      .from("contract_payments")
      .select("contract_id")
      .in("contract_id", idsContratos)
      .eq("moment", "on_signature")
      .eq("status", "pending")
      .neq("method", "direct_debit");
    if (error) throw new Error(error.message);
    for (const p of (pagos ?? []) as Array<{ contract_id: string }>) {
      pendientes.set(p.contract_id, (pendientes.get(p.contract_id) ?? 0) + 1);
    }
  }

  const propuestasConContrato = new Set(
    filasContratos
      .filter((c) => c.status !== "cancelled" && c.source_proposal_id)
      .map((c) => c.source_proposal_id as string),
  );

  const nombre =
    cliente.party_kind === "individual" ? cliente.first_name : (cliente.legal_name ?? cliente.first_name);
  const datosCompletos =
    Boolean((nombre ?? "").trim()) &&
    Boolean((cliente.phone_primary ?? "").trim()) &&
    (direcciones.data ?? []).length > 0;

  return filtrarVentaNueva({
    cliente: { id: cliente.id, datosCompletos },
    propuestas: ((propuestas.data ?? []) as Array<{
      id: string;
      status: string;
      updated_at: string;
      chosen_plan_type: string | null;
      proposal_items: Array<{ count: number }> | null;
    }>).map(
      (p): PropuestaRecorrido => ({
        id: p.id,
        status: p.status,
        updated_at: p.updated_at,
        lineas: p.proposal_items?.[0]?.count ?? 0,
        conContrato: propuestasConContrato.has(p.id),
        plan: p.chosen_plan_type,
      }),
    ),
    contratos: filasContratos.map(
      (c): ContratoRecorrido => ({
        id: c.id,
        status: c.status,
        signed_at: c.signed_at,
        created_at: c.created_at,
        pagosALaFirmaPendientes: pendientes.get(c.id) ?? 0,
      }),
    ),
    tieneCuentaBancaria: (cuentas.data ?? []).length > 0,
  }, desde);
}
