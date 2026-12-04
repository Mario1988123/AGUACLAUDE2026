import "server-only";

/**
 * Núcleo de «cuota cobrada a mano» (Mario 2026-12-04), sin "use server": NO
 * es llamable desde el cliente. Lo usan «Marcar cobrada» y «Añadir cobro
 * manual» vinculado a una cuota (cuotas-impago-actions.ts), que ya han
 * comprobado sesión y rol.
 *
 * Cartera (decidirApunteAlCobrar):
 *  · apunte pendiente/rechazado (contratos por transferencia, con factura):
 *    se valida ese y se aplica a su factura, como hasta ahora;
 *  · sin apunte vivo y cobrado en efectivo, tarjeta, bizum o transferencia:
 *    apunte NUEVO igual que un cobro en mano (camposApunteAlCobrar), sin
 *    factura del CRM; la cuota queda «cobrada, pendiente de validar»;
 *  · domiciliación (nuevo cargo): sin apunte.
 *
 * Dos clics = un cobro: la cuota se «reserva» con un update condicionado al
 * estado leído antes de crear el apunte, y antes de insertar se busca un
 * apunte vivo (ni cancelado ni rechazado) del mismo pago.
 */
import { periodoDeConceptoCuota } from "@/modules/invoices/cuotas-logica";
import {
  decidirApunteAlCobrar,
  transicionCobro,
  type EstadoCuota,
} from "@/modules/invoices/cuotas-estado";
import { camposApunteAlCobrar } from "./cobro-apunte";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface PagoLeido {
  id: string;
  contract_id: string;
  concept: string;
  amount_cents: number;
  status: string;
  periodo: string | null;
  wallet_entry_id: string | null;
  pasada_tadossi_at: string | null;
  impagada_at: string | null;
  collected_at: string | null;
  collected_by_user_id: string | null;
  validated_at: string | null;
  validated_by_user_id: string | null;
  cobrada_manual_metodo: string | null;
}

export async function leerPago(admin: Admin, companyId: string, paymentId: string): Promise<PagoLeido> {
  const { data, error } = await admin
    .from("contract_payments")
    .select(
      "id, contract_id, concept, amount_cents, status, periodo, wallet_entry_id, pasada_tadossi_at, impagada_at, collected_at, collected_by_user_id, validated_at, validated_by_user_id, cobrada_manual_metodo",
    )
    .eq("id", paymentId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Cuota no encontrada");
  const p = data as PagoLeido;
  if (!p.periodo && !periodoDeConceptoCuota(p.concept)) {
    throw new Error("Solo se pueden marcar así las cuotas mensuales");
  }
  return p;
}

export async function aplicarCambio(admin: Admin, companyId: string, p: PagoLeido, update: Record<string, unknown>) {
  const { data, error } = await admin
    .from("contract_payments")
    .update(update)
    .eq("id", p.id)
    .eq("company_id", companyId)
    // Guarda de concurrencia: solo si sigue como se leyó.
    .eq("status", p.status)
    .select("id");
  if (error) throw new Error(error.message);
  if (((data ?? []) as unknown[]).length === 0) {
    throw new Error("La cuota ha cambiado mientras tanto. Recarga la página.");
  }
}

export type ResultadoCobroCuota =
  | { ok: true; desde: EstadoCuota; walletEntryId: string | null; apunte: "reutilizar" | "crear" | "ninguno" }
  | { ok: false; error: string };

export async function cobrarCuotaNucleo(a: {
  admin: Admin;
  companyId: string;
  usuarioId: string;
  p: PagoLeido;
  metodo: string;
  ahora: string;
  /** Instante real del cobro; por defecto, ahora. */
  fechaCobro?: string | null;
  /** Nota del apunte nuevo (cobro manual). */
  nota?: string | null;
}): Promise<ResultadoCobroCuota> {
  const { admin, companyId, usuarioId, p, metodo, ahora } = a;

  type Apunte = { id: string; status: string; invoice_id: string | null; amount_cents: number; concept: string };
  let apunte: Apunte | null = null;
  if (p.wallet_entry_id) {
    const { data: w, error: wLeer } = await admin
      .from("wallet_entries")
      .select("id, status, invoice_id, amount_cents, concept")
      .eq("id", p.wallet_entry_id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (wLeer) throw new Error(wLeer.message);
    apunte = (w ?? null) as Apunte | null;
  }
  const decision = decidirApunteAlCobrar(metodo, apunte);
  const t = transicionCobro(p, {
    ahora,
    usuarioId,
    metodo,
    fechaCobro: a.fechaCobro ?? null,
    apunteNuevo: decision === "crear",
  });
  if (!t.ok) return { ok: false, error: t.error };

  if (decision === "reutilizar" && apunte) {
    // Igual que antes: se valida el apunte con el método elegido y se aplica
    // a su factura (si la tiene) ANTES de dar la cuota por cobrada.
    const final = metodo === "cash" ? "settled" : "validated";
    const { data: upd, error: wErr } = await admin
      .from("wallet_entries")
      .update({
        status: final,
        method: metodo,
        collected_at: a.fechaCobro || ahora,
        collected_by_user_id: usuarioId,
        validated_at: ahora,
        validated_by_user_id: usuarioId,
        rejected_reason: null,
        ...(final === "settled" ? { settled_at: ahora } : {}),
      })
      .eq("id", apunte.id)
      .eq("company_id", companyId)
      .in("status", ["pending", "rejected"])
      .select("id");
    if (wErr) throw new Error(wErr.message);
    if (((upd ?? []) as unknown[]).length > 0 && apunte.invoice_id) {
      const { registrarCobroFactura } = await import("@/modules/invoices/cobros");
      await registrarCobroFactura({
        admin,
        companyId,
        invoiceId: apunte.invoice_id,
        importeCents: apunte.amount_cents,
        walletEntryId: apunte.id,
        usuarioId,
        permitirBorrador: true,
        notas: apunte.concept,
      });
    }
    await aplicarCambio(admin, companyId, p, t.update);
    return { ok: true, desde: t.desde, walletEntryId: apunte.id, apunte: decision };
  }

  if (decision === "ninguno") {
    await aplicarCambio(admin, companyId, p, t.update);
    return { ok: true, desde: t.desde, walletEntryId: p.wallet_entry_id, apunte: decision };
  }

  // «crear»: primero se reserva la cuota (si otro clic llegó antes, aquí para).
  await aplicarCambio(admin, companyId, p, t.update);
  const deshacer = async (motivo: string): Promise<never> => {
    await admin
      .from("contract_payments")
      .update({
        status: p.status,
        collected_at: p.collected_at,
        collected_by_user_id: p.collected_by_user_id,
        validated_at: p.validated_at,
        validated_by_user_id: p.validated_by_user_id,
        cobrada_manual_metodo: p.cobrada_manual_metodo,
      })
      .eq("id", p.id)
      .eq("company_id", companyId)
      .eq("status", t.update.status as string);
    throw new Error(`No se pudo registrar el cobro en la cartera (${motivo}). La cuota queda como estaba.`);
  };

  // Apunte vivo de este mismo pago (enlace roto de un intento anterior): se
  // reutiliza en vez de duplicarlo. Los cancelados y rechazados no cuentan.
  const { data: vivos, error: eVivos } = await admin
    .from("wallet_entries")
    .select("id, status")
    .eq("company_id", companyId)
    .eq("contract_payment_id", p.id)
    .not("status", "in", "(rejected,cancelled)")
    .order("created_at", { ascending: true })
    .limit(1);
  if (eVivos) await deshacer(eVivos.message);
  const vivo = ((vivos ?? []) as Array<{ id: string; status: string }>)[0] ?? null;
  let walletEntryId: string | null = vivo?.id ?? null;
  if (vivo) {
    if (vivo.status === "pending") {
      const { error: eUpd } = await admin
        .from("wallet_entries")
        .update(camposApunteAlCobrar({ estadoPago: "pending", estadoApunte: null, metodo, usuarioId, ahora: a.fechaCobro || ahora }))
        .eq("id", vivo.id)
        .eq("company_id", companyId)
        .eq("status", "pending");
      if (eUpd) await deshacer(eUpd.message);
    }
  } else {
    const { data: contrato } = await admin
      .from("contracts")
      .select("customer_id")
      .eq("id", p.contract_id)
      .eq("company_id", companyId)
      .maybeSingle();
    const { data: creado, error: eIns } = await admin
      .from("wallet_entries")
      .insert({
        company_id: companyId,
        contract_id: p.contract_id,
        contract_payment_id: p.id,
        customer_id: (contrato as { customer_id: string | null } | null)?.customer_id ?? null,
        concept: p.concept,
        amount_cents: p.amount_cents,
        notes: a.nota ?? null,
        ...camposApunteAlCobrar({ estadoPago: "pending", estadoApunte: null, metodo, usuarioId, ahora: a.fechaCobro || ahora }),
      })
      .select("id")
      .single();
    walletEntryId = (creado as { id: string } | null)?.id ?? null;
    if (eIns || !walletEntryId) await deshacer(eIns?.message ?? "sin apunte creado");
  }
  const { error: eLink } = await admin
    .from("contract_payments")
    .update({ wallet_entry_id: walletEntryId })
    .eq("id", p.id)
    .eq("company_id", companyId);
  if (eLink) console.error("[cobrarCuotaNucleo] enlazar apunte:", eLink.message);
  return { ok: true, desde: t.desde, walletEntryId, apunte: decision };
}

