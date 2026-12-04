import "server-only";

/**
 * Lecturas del historial de cuotas e impagos (Mario 2026-12-04). Sin
 * "use server": lo llaman páginas de servidor con la sesión ya comprobada.
 * Cliente admin SIEMPRE filtrado por company_id.
 */
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { nombreDeCliente } from "@/modules/customers/riesgo";
import {
  esConceptoCobroManual,
  filaHistorial,
  ordenarHistorial,
  totalesHistorial,
  type CuotaParaHistorial,
  type FilaHistorial,
  type TotalesHistorial,
} from "@/modules/invoices/cuotas-estado";
import { cuotaLaCobraLaFinanciera } from "./forma-pago";
import { filaCobroFinanciera } from "./cobro-financiera";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const COLUMNAS_CUOTA =
  "id, contract_id, concept, amount_cents, status, method, periodo, created_at, collected_at, collected_by_user_id, validated_at, validated_by_user_id, pasada_tadossi_at, impagada_at, impagada_por, impago_motivo, cobrada_manual_metodo";

/** Solo el admin de empresa (y el superadmin) marca impagos y cobros a mano. */
export function puedeGestionarImpagos(session: Pick<SessionClaims, "is_superadmin" | "roles">): boolean {
  return session.is_superadmin || session.roles.includes("company_admin");
}

async function nombresDeUsuarios(admin: Admin, companyId: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  if (unicos.length === 0) return out;
  const { data } = await admin
    .from("user_profiles")
    .select("user_id, full_name, display_name")
    .eq("company_id", companyId)
    .in("user_id", unicos);
  for (const u of (data ?? []) as Array<{ user_id: string; full_name: string | null; display_name: string | null }>) {
    out.set(u.user_id, u.display_name || u.full_name || "Usuario");
  }
  return out;
}

/** Renting cuya cuota cobra la financiera (Mario 2026-12-04). */
export interface FinancieraHistorial {
  nombre: string | null;
  /** Hay financiera asignada (sin ella no se puede registrar el cobro). */
  asignada: boolean;
  firmado: boolean;
  /** 'pending' | 'paid_financier' | 'reserve_pending' | … */
  estado: string;
  esperado_cents: number | null;
  reserva_cents: number | null;
}

export interface HistorialCuotas {
  filas: FilaHistorial[];
  totales: TotalesHistorial;
  domiciliado: boolean;
  financiera: FinancieraHistorial | null;
}

/**
 * Cuotas del contrato (mensuales y 1ª cuota), de la más reciente a la más
 * antigua. null si el contrato no es de la empresa o queda fuera del alcance
 * del usuario.
 */
export async function cargarHistorialCuotas(session: SessionClaims, contractId: string): Promise<HistorialCuotas | null> {
  if (!session.company_id) return null;
  const admin = createAdminClient() as Admin;
  const { data: c } = await admin
    .from("contracts")
    .select(
      "id, company_id, created_by, assigned_user_id, payment_method_recurring, plan_type, signed_at, financier_id, payment_state, financier_paid_at, financier_paid_amount_cents, financier_payment_cents, financier_reserve_cents",
    )
    .eq("id", contractId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const contrato = c as {
    id: string;
    created_by: string | null;
    assigned_user_id: string | null;
    payment_method_recurring: string | null;
    plan_type: string | null;
    signed_at: string | null;
    financier_id: string | null;
    payment_state: string | null;
    financier_paid_at: string | null;
    financier_paid_amount_cents: number | null;
    financier_payment_cents: number | null;
    financier_reserve_cents: number | null;
  } | null;
  if (!contrato) return null;
  const visibles = await resolveVisibleUserIds(session);
  if (
    visibles !== null &&
    !(contrato.created_by && visibles.includes(contrato.created_by)) &&
    !(contrato.assigned_user_id && visibles.includes(contrato.assigned_user_id))
  ) {
    return null;
  }

  const { data, error } = await admin
    .from("contract_payments")
    .select(COLUMNAS_CUOTA)
    .eq("company_id", session.company_id)
    .eq("contract_id", contractId)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Historial de cuotas: ${error.message}`);
  // Solo cuotas (mensuales y 1ª cuota) y cobros manuales; el resto (fianza,
  // instalación) está en la tarjeta «Pagos». Un contrato tiene pocas filas:
  // se filtra aquí.
  const pagos = ((data ?? []) as CuotaParaHistorial[]).filter(
    (p) => /^\s*(cuota mensual|1ª cuota)/i.test(p.concept ?? "") || esConceptoCobroManual(p.concept),
  );
  const nombres = await nombresDeUsuarios(
    admin,
    session.company_id,
    pagos.flatMap((p) => [p.validated_by_user_id ?? "", p.collected_by_user_id ?? "", p.impagada_por ?? ""]),
  );
  const filasPagos = pagos.map((p) => filaHistorial(p, nombres));

  // Renting con financiera: lo que ha pagado la financiera (contracts.
  // financier_paid_*), como una fila más ya cobrada.
  let financiera: FinancieraHistorial | null = null;
  if (cuotaLaCobraLaFinanciera(contrato)) {
    let nombreFin: string | null = null;
    if (contrato.financier_id) {
      const { data: f } = await admin
        .from("financiers")
        .select("name")
        .eq("id", contrato.financier_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      nombreFin = (f as { name: string | null } | null)?.name ?? null;
    }
    financiera = {
      nombre: nombreFin,
      asignada: !!contrato.financier_id,
      firmado: !!contrato.signed_at,
      estado: contrato.payment_state ?? "pending",
      esperado_cents: contrato.financier_payment_cents,
      reserva_cents: contrato.financier_reserve_cents,
    };
    if (contrato.financier_paid_at) {
      // Quién lo registró: el último evento del cobro de la financiera.
      const { data: ev } = await admin
        .from("events")
        .select("actor_user_id")
        .eq("company_id", session.company_id)
        .eq("subject_type", "contract")
        .eq("subject_id", contractId)
        .eq("kind", "contract.financier_paid")
        .order("created_at", { ascending: false })
        .limit(1);
      const actor = ((ev ?? []) as Array<{ actor_user_id: string | null }>)[0]?.actor_user_id ?? null;
      const quien = actor ? (await nombresDeUsuarios(admin, session.company_id, [actor])).get(actor) ?? "Usuario" : null;
      const fila = filaCobroFinanciera({ ...contrato, id: contractId }, { financiera: nombreFin, quien });
      if (fila) filasPagos.push(fila);
    }
  }

  const filas = ordenarHistorial(filasPagos);
  return {
    filas,
    totales: totalesHistorial(filas),
    domiciliado: contrato.payment_method_recurring == null || contrato.payment_method_recurring === "direct_debit",
    financiera,
  };
}

export interface CuotaImpagadaEmpresa extends FilaHistorial {
  contract_id: string;
  contrato_ref: string;
  customer_id: string | null;
  cliente: string;
}

/**
 * Impagos de la empresa: cuotas marcadas como impagadas y aún sin cobrar
 * (`soloAbiertas`) o también las ya regularizadas.
 */
export async function listarCuotasImpagadas(
  companyId: string,
  opciones: { soloAbiertas: boolean },
): Promise<CuotaImpagadaEmpresa[]> {
  const admin = createAdminClient() as Admin;
  const pagos = await fetchAllRows<CuotaParaHistorial & { contract_id: string }>(
    (a, b) => {
      let q = admin
        .from("contract_payments")
        .select(COLUMNAS_CUOTA)
        .eq("company_id", companyId)
        .not("impagada_at", "is", null);
      if (opciones.soloAbiertas) q = q.in("status", ["rejected", "pending"]);
      return q.order("impagada_at", { ascending: false }).order("id").range(a, b);
    },
    { label: "cuotas-impagadas" },
  );
  if (pagos.length === 0) return [];
  const idsContrato = Array.from(new Set(pagos.map((p) => p.contract_id)));
  const contratos = new Map<string, { reference_code: string | null; customer_id: string | null }>();
  const clientes = new Map<string, string>();
  for (let i = 0; i < idsContrato.length; i += 150) {
    const { data } = await admin
      .from("contracts")
      .select("id, reference_code, customer_id")
      .eq("company_id", companyId)
      .in("id", idsContrato.slice(i, i + 150));
    for (const c of (data ?? []) as Array<{ id: string; reference_code: string | null; customer_id: string | null }>) {
      contratos.set(c.id, c);
    }
  }
  const idsCliente = Array.from(new Set(Array.from(contratos.values()).map((c) => c.customer_id).filter((x): x is string => !!x)));
  for (let i = 0; i < idsCliente.length; i += 150) {
    const { data } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", idsCliente.slice(i, i + 150));
    for (const c of (data ?? []) as Array<{ id: string } & Parameters<typeof nombreDeCliente>[0]>) {
      clientes.set(c.id, nombreDeCliente(c));
    }
  }
  const nombres = await nombresDeUsuarios(
    admin,
    companyId,
    pagos.flatMap((p) => [p.validated_by_user_id ?? "", p.collected_by_user_id ?? "", p.impagada_por ?? ""]),
  );
  return pagos.map((p) => {
    const c = contratos.get(p.contract_id);
    return {
      ...filaHistorial(p, nombres),
      contract_id: p.contract_id,
      contrato_ref: c?.reference_code ?? p.contract_id.slice(0, 8),
      customer_id: c?.customer_id ?? null,
      cliente: c?.customer_id ? clientes.get(c.customer_id) ?? "Cliente" : "Cliente",
    };
  });
}
