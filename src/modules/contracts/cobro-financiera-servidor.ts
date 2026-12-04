import "server-only";

/**
 * Núcleo de «Registrar cobro de la financiera» (Mario 2026-12-04), sin
 * "use server": NO es llamable desde el cliente. Lo usa la acción de la ficha
 * del contrato, que ya ha comprobado sesión y rol.
 *
 * Dos clics = uno: el update va condicionado a payment_state='pending' y, si
 * ya estaba registrado ESE mismo cobro (importe y día), se devuelve
 * «repetido» sin tocar nada ni dejar otro evento.
 */
import { madridDateKey } from "@/shared/lib/format-date";
import { camposCobroFinanciera, decidirCobroFinanciera, type ContratoCobroFinanciera } from "./cobro-financiera";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export async function registrarCobroFinancieraNucleo(a: {
  admin: Admin;
  companyId: string;
  contractId: string;
  usuarioId: string;
  importeCents: number;
  /** AAAA-MM-DD (Madrid). */
  fecha: string;
  /** Instante que se guarda (instanteCobro). */
  cuando: string;
  reservaPendiente: boolean;
}): Promise<{ ok: true; repetido: boolean } | { ok: false; error: string }> {
  const { admin, companyId, contractId } = a;
  const { data, error } = await admin
    .from("contracts")
    .select("id, plan_type, financier_id, signed_at, payment_state, financier_paid_at, financier_paid_amount_cents")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const c = data as (ContratoCobroFinanciera & { id: string }) | null;
  if (!c) return { ok: false, error: "Contrato no encontrado" };

  const d = decidirCobroFinanciera(c, a, (iso) => madridDateKey(new Date(iso)));
  if ("error" in d) return { ok: false, error: d.error };
  if (d.accion === "repetido") return { ok: true, repetido: true };

  const campos = camposCobroFinanciera(a, a.cuando);
  const { data: upd, error: uErr } = await admin
    .from("contracts")
    .update(campos)
    .eq("id", contractId)
    .eq("company_id", companyId)
    // Guarda de concurrencia: solo desde «pendiente».
    .eq("payment_state", "pending")
    .select("id");
  if (uErr) throw new Error(uErr.message);
  if (((upd ?? []) as unknown[]).length === 0) {
    // Otro clic llegó antes: si es el mismo cobro, es un repetido.
    const { data: ahora } = await admin
      .from("contracts")
      .select("id, plan_type, financier_id, signed_at, payment_state, financier_paid_at, financier_paid_amount_cents")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .maybeSingle();
    const d2 = ahora ? decidirCobroFinanciera(ahora as ContratoCobroFinanciera, a, (iso) => madridDateKey(new Date(iso))) : null;
    if (d2 && "accion" in d2 && d2.accion === "repetido") return { ok: true, repetido: true };
    return { ok: false, error: "El cobro de la financiera ya está registrado. Recarga la página." };
  }

  // Mismo tipo de evento que el panel de financieras (/wallet/financieras).
  await admin.from("events").insert({
    company_id: companyId,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.financier_paid",
    payload: {
      paid_at: a.cuando,
      paid_amount_cents: a.importeCents,
      has_reserve_pending: a.reservaPendiente,
      financier_id: c.financier_id,
      origen: "historial_pagos",
    },
    actor_user_id: a.usuarioId,
  });
  return { ok: true, repetido: false };
}
