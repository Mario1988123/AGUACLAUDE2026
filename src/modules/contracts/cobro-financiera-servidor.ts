import "server-only";

/**
 * Núcleo de «Registrar cobro de la financiera» (Mario 2026-12-04), sin
 * "use server": NO es llamable desde el cliente. Lo usan la acción de la
 * ficha del contrato (historial de pagos) y el panel Cartera › Financieras,
 * que ya han comprobado sesión y rol: es el ÚNICO camino que registra el
 * cobro, así no se puede registrar dos veces por dos sitios.
 *
 *  · El neto esperado se calcula AQUÍ con la configuración de la financiera
 *    (no se fía del cliente). Si el real no coincide, hace falta motivo.
 *  · El contrato se «reserva» con un update condicionado a
 *    payment_state='pending' (dos clics = uno) y después se crea el apunte de
 *    cartera validado por el importe real. Si el apunte no se puede crear,
 *    el contrato vuelve a «pendiente» y no queda nada a medias.
 *  · Mismo cobro ya registrado (importe y día) → «repetido», sin tocar nada.
 */
import { madridDateKey } from "@/shared/lib/format-date";
import {
  CONCEPTO_RESERVA_FINANCIERA,
  avisoDiferencia,
  camposCobroFinanciera,
  conceptoApunteFinanciera,
  decidirCobroFinanciera,
  desgloseFinanciera,
  errorDiferencia,
  netoEsperado,
  type ConfigFinanciera,
  type ContratoCobroFinanciera,
  type ContratoDesglose,
  type DesgloseFinanciera,
} from "./cobro-financiera";
import { camposApunteValidadoPorAdmin } from "./cobro-apunte";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Método del apunte de cartera: «Financiera» (la reconciliación lo ignora). */
export const METODO_APUNTE_FINANCIERA = "financing";

export const COLUMNAS_CONTRATO_FINANCIERA =
  "id, customer_id, reference_code, plan_type, financier_id, signed_at, payment_state, financier_paid_at, financier_paid_amount_cents, financier_wallet_entry_id, monthly_cents, duration_months, financier_payment_cents, financier_term_months, financier_coefficient, financier_reserve_cents, financier_residual_cents";

type ContratoLeido = ContratoCobroFinanciera &
  ContratoDesglose & {
    id: string;
    customer_id: string | null;
    reference_code: string | null;
    financier_wallet_entry_id: string | null;
  };

/** Configuración de las financieras indicadas (de la empresa), con sus coeficientes. */
export async function cargarConfigFinancieras(
  admin: Admin,
  companyId: string,
  ids: string[],
): Promise<Map<string, ConfigFinanciera>> {
  const out = new Map<string, ConfigFinanciera>();
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  if (unicos.length === 0) return out;
  const { data, error } = await admin
    .from("financiers")
    .select("id, name, kind, reserve_pct, residual_pct")
    .eq("company_id", companyId)
    .in("id", unicos);
  if (error) throw new Error(`Financieras: ${error.message}`);
  for (const f of (data ?? []) as Array<{
    id: string;
    name: string | null;
    kind: string | null;
    reserve_pct: number | string | null;
    residual_pct: number | string | null;
  }>) {
    out.set(f.id, {
      nombre: f.name,
      kind: f.kind,
      reserve_pct: f.reserve_pct == null ? null : Number(f.reserve_pct),
      residual_pct: f.residual_pct == null ? null : Number(f.residual_pct),
      coeficientes: [],
    });
  }
  if (out.size === 0) return out;
  // Los coeficientes cuelgan de financiers (ya filtradas por empresa arriba).
  const { data: coefs, error: cErr } = await admin
    .from("financier_coefficients")
    .select("financier_id, term_months, coefficient")
    .in("financier_id", Array.from(out.keys()));
  if (cErr) throw new Error(`Coeficientes de financieras: ${cErr.message}`);
  for (const k of (coefs ?? []) as Array<{ financier_id: string; term_months: number; coefficient: number | string }>) {
    out.get(k.financier_id)?.coeficientes.push({ term_months: Number(k.term_months), coefficient: Number(k.coefficient) });
  }
  return out;
}

export type ResultadoCobroFinanciera =
  | { ok: true; repetido: boolean; esperadoCents: number | null; aviso: string | null; walletEntryId: string | null }
  | { ok: false; error: string };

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
  motivoDiferencia?: string | null;
  /** De dónde viene (para el evento): 'historial_pagos' | 'panel_financieras'. */
  origen?: string;
}): Promise<ResultadoCobroFinanciera> {
  const { admin, companyId, contractId } = a;
  const leer = async (): Promise<ContratoLeido | null> => {
    const { data, error } = await admin
      .from("contracts")
      .select(COLUMNAS_CONTRATO_FINANCIERA)
      .eq("id", contractId)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data ?? null) as ContratoLeido | null;
  };
  const c = await leer();
  if (!c) return { ok: false, error: "Contrato no encontrado" };

  const diaDe = (iso: string) => madridDateKey(new Date(iso));
  const d = decidirCobroFinanciera(c, a, diaDe);
  if ("error" in d) return { ok: false, error: d.error };
  if (d.accion === "repetido") {
    return { ok: true, repetido: true, esperadoCents: null, aviso: null, walletEntryId: c.financier_wallet_entry_id ?? null };
  }

  // Neto esperado con la configuración de la financiera.
  const config = c.financier_id ? (await cargarConfigFinancieras(admin, companyId, [c.financier_id])).get(c.financier_id) ?? null : null;
  const desglose = desgloseFinanciera(c, config);
  const esperado = netoEsperado(desglose, a.reservaPendiente);
  const motivo = a.motivoDiferencia?.trim() || null;
  const errDif = errorDiferencia(a.importeCents, esperado, motivo);
  if (errDif) return { ok: false, error: errDif };

  const campos = camposCobroFinanciera(
    { importeCents: a.importeCents, reservaPendiente: a.reservaPendiente, esperadoCents: esperado, motivoDiferencia: motivo },
    a.cuando,
  );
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
    const ahora = await leer();
    const d2 = ahora ? decidirCobroFinanciera(ahora, a, diaDe) : null;
    if (d2 && "accion" in d2 && d2.accion === "repetido") {
      return { ok: true, repetido: true, esperadoCents: null, aviso: null, walletEntryId: ahora?.financier_wallet_entry_id ?? null };
    }
    return { ok: false, error: "El cobro de la financiera ya está registrado. Recarga la página." };
  }

  // Apunte de cartera validado por el importe REAL, con la fecha real.
  const deshacer = async (motivoFallo: string): Promise<never> => {
    await admin
      .from("contracts")
      .update({
        payment_state: "pending",
        financier_paid_at: null,
        financier_paid_amount_cents: null,
        financier_expected_amount_cents: null,
        financier_paid_diff_reason: null,
      })
      .eq("id", contractId)
      .eq("company_id", companyId)
      .eq("payment_state", campos.payment_state)
      .is("financier_wallet_entry_id", null);
    throw new Error(`No se pudo registrar el cobro en la cartera (${motivoFallo}). El contrato queda como estaba.`);
  };
  const { data: creado, error: eIns } = await admin
    .from("wallet_entries")
    .insert({
      company_id: companyId,
      contract_id: contractId,
      contract_payment_id: null,
      customer_id: c.customer_id ?? null,
      concept: conceptoApunteFinanciera(config?.nombre ?? null, c.reference_code),
      amount_cents: a.importeCents,
      notes: motivo ? `Diferencia con lo esperado: ${motivo}` : null,
      ...camposApunteValidadoPorAdmin({ metodo: METODO_APUNTE_FINANCIERA, usuarioId: a.usuarioId, cuando: a.cuando }),
    })
    .select("id")
    .single();
  const walletEntryId = (creado as { id: string } | null)?.id ?? null;
  if (eIns || !walletEntryId) await deshacer(eIns?.message ?? "sin apunte creado");
  const { error: eLink } = await admin
    .from("contracts")
    .update({ financier_wallet_entry_id: walletEntryId })
    .eq("id", contractId)
    .eq("company_id", companyId);
  if (eLink) console.error("[cobroFinanciera] enlazar apunte:", eLink.message);

  const aviso = avisoDiferencia(a.importeCents, esperado);
  // Mismo tipo de evento que usaba el panel de financieras.
  await admin.from("events").insert({
    company_id: companyId,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.financier_paid",
    payload: {
      paid_at: a.cuando,
      paid_amount_cents: a.importeCents,
      expected_amount_cents: esperado,
      diferencia_cents: esperado == null ? null : a.importeCents - esperado,
      motivo_diferencia: aviso ? motivo : null,
      has_reserve_pending: a.reservaPendiente,
      financier_id: c.financier_id,
      wallet_entry_id: walletEntryId,
      desglose: resumenDesglose(desglose),
      origen: a.origen ?? "historial_pagos",
    },
    actor_user_id: a.usuarioId,
  });
  return { ok: true, repetido: false, esperadoCents: esperado, aviso, walletEntryId };
}

function resumenDesglose(d: DesgloseFinanciera) {
  return {
    capital_cents: d.capitalCents,
    origen_capital: d.origenCapital,
    plazo_meses: d.plazoMeses,
    coeficiente: d.coeficiente,
    total_cuotas_cents: d.totalCuotasCents,
    intereses_cents: d.interesesCents,
    reserva_cents: d.reservaCents,
    residual_cents: d.residualCents,
  };
}

/**
 * La financiera libera la reserva retenida: el contrato pasa a
 * «paid_financier», se suma al importe cobrado y se crea su apunte de cartera
 * validado. Compare-and-set sobre estado e importe leídos (dos clics = uno).
 */
export async function liberarReservaFinancieraNucleo(a: {
  admin: Admin;
  companyId: string;
  contractId: string;
  usuarioId: string;
  importeCents: number;
  cuando: string;
}): Promise<{ ok: true; walletEntryId: string } | { ok: false; error: string }> {
  const { admin, companyId, contractId } = a;
  const { data, error } = await admin
    .from("contracts")
    .select("id, customer_id, reference_code, financier_id, payment_state, financier_paid_amount_cents")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const c = data as {
    id: string;
    customer_id: string | null;
    reference_code: string | null;
    financier_id: string | null;
    payment_state: string | null;
    financier_paid_amount_cents: number | null;
  } | null;
  if (!c) return { ok: false, error: "Contrato no encontrado o no pertenece a tu empresa" };
  if (c.payment_state !== "reserve_pending") {
    return { ok: false, error: "La reserva ya se había liberado. Recarga la página." };
  }
  const previo = c.financier_paid_amount_cents;
  let q = admin
    .from("contracts")
    .update({ payment_state: "paid_financier", financier_paid_amount_cents: (previo ?? 0) + a.importeCents })
    .eq("id", contractId)
    .eq("company_id", companyId)
    .eq("payment_state", "reserve_pending");
  q = previo == null ? q.is("financier_paid_amount_cents", null) : q.eq("financier_paid_amount_cents", previo);
  const { data: upd, error: uErr } = await q.select("id");
  if (uErr) throw new Error(uErr.message);
  if (((upd ?? []) as unknown[]).length === 0) {
    return { ok: false, error: "La reserva ya se había liberado. Recarga la página." };
  }

  let nombre: string | null = null;
  if (c.financier_id) {
    const m = await cargarConfigFinancieras(admin, companyId, [c.financier_id]).catch(() => new Map<string, ConfigFinanciera>());
    nombre = m.get(c.financier_id)?.nombre ?? null;
  }
  const { data: creado, error: eIns } = await admin
    .from("wallet_entries")
    .insert({
      company_id: companyId,
      contract_id: contractId,
      contract_payment_id: null,
      customer_id: c.customer_id ?? null,
      concept: [CONCEPTO_RESERVA_FINANCIERA + (nombre ? ` (${nombre})` : ""), c.reference_code].filter(Boolean).join(" · "),
      amount_cents: a.importeCents,
      ...camposApunteValidadoPorAdmin({ metodo: METODO_APUNTE_FINANCIERA, usuarioId: a.usuarioId, cuando: a.cuando }),
    })
    .select("id")
    .single();
  const walletEntryId = (creado as { id: string } | null)?.id ?? null;
  if (eIns || !walletEntryId) {
    await admin
      .from("contracts")
      .update({ payment_state: "reserve_pending", financier_paid_amount_cents: previo })
      .eq("id", contractId)
      .eq("company_id", companyId)
      .eq("payment_state", "paid_financier")
      .is("financier_reserve_wallet_entry_id", null);
    throw new Error(`No se pudo registrar la reserva en la cartera (${eIns?.message ?? "sin apunte creado"}). El contrato queda como estaba.`);
  }
  const { error: eLink } = await admin
    .from("contracts")
    .update({ financier_reserve_wallet_entry_id: walletEntryId })
    .eq("id", contractId)
    .eq("company_id", companyId);
  if (eLink) console.error("[reservaFinanciera] enlazar apunte:", eLink.message);

  await admin.from("events").insert({
    company_id: companyId,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.reserve_released",
    payload: { paid_at: a.cuando, amount_cents: a.importeCents, wallet_entry_id: walletEntryId },
    actor_user_id: a.usuarioId,
  });
  return { ok: true, walletEntryId };
}
