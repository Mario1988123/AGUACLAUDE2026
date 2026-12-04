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
 *    apunte NUEVO sin factura del CRM;
 *  · domiciliación (nuevo cargo): sin apunte.
 *
 * Mario 2026-12-04: lo registra la administración, así que la cuota y su
 * apunte nacen YA VALIDADOS con la fecha real del cobro (efectivo →
 * liquidado; resto → confirmado en banco), sin pasar por /wallet. Los cobros
 * en mano de técnicos y comerciales no pasan por aquí y siguen igual.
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
import { apunteSinValidar, camposApunteValidadoPorAdmin, errorCobroSinValidar, ESTADOS_APUNTE_SIN_VALIDAR } from "./cobro-apunte";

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

/**
 * Cobro de técnico/comercial de esta cuota aún sin validar en la cartera
 * (Mario 2026-12-04): el apunte enlazado o cualquiera vivo del mismo pago en
 * «cobrado» o «pendiente de liquidar». Devuelve quién lo cobró (nombre) o
 * null si no hay ninguno.
 */
export async function buscarCobroSinValidar(
  admin: Admin,
  companyId: string,
  p: Pick<PagoLeido, "id" | "wallet_entry_id">,
): Promise<{ id: string; persona: string | null } | null> {
  type W = { id: string; status: string; collected_by_user_id: string | null };
  const apuntes: W[] = [];
  const leer = async (col: "id" | "contract_payment_id", valor: string) => {
    const { data, error } = await admin
      .from("wallet_entries")
      .select("id, status, collected_by_user_id")
      .eq("company_id", companyId)
      .eq(col, valor)
      .in("status", [...ESTADOS_APUNTE_SIN_VALIDAR]);
    if (error) throw new Error(error.message);
    apuntes.push(...((Array.isArray(data) ? data : data ? [data] : []) as W[]));
  };
  if (p.wallet_entry_id) await leer("id", p.wallet_entry_id);
  await leer("contract_payment_id", p.id);
  const w = apunteSinValidar(apuntes);
  if (!w) return null;
  let persona: string | null = null;
  if (w.collected_by_user_id) {
    const { data } = await admin
      .from("user_profiles")
      .select("full_name, display_name")
      .eq("company_id", companyId)
      .eq("user_id", w.collected_by_user_id)
      .maybeSingle();
    const u = data as { full_name: string | null; display_name: string | null } | null;
    persona = u?.display_name || u?.full_name || null;
  }
  return { id: w.id, persona };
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

  // Un técnico o comercial ya cobró esta cuota y está pendiente de validar:
  // se valida en /wallet (así no hay dos cobros de la misma cuota).
  const sinValidar = await buscarCobroSinValidar(admin, companyId, p);
  if (sinValidar) return { ok: false, error: errorCobroSinValidar(sinValidar.persona) };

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
  });
  if (!t.ok) return { ok: false, error: t.error };
  const cuando = a.fechaCobro || ahora;

  if (decision === "reutilizar" && apunte) {
    // Igual que antes: se valida el apunte con el método elegido y se aplica
    // a su factura (si la tiene) ANTES de dar la cuota por cobrada.
    const { data: upd, error: wErr } = await admin
      .from("wallet_entries")
      .update(camposApunteValidadoPorAdmin({ metodo, usuarioId, cuando }))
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
  // Si está «pendiente» (sin dinero) se valida aquí. Uno cobrado por un
  // técnico o comercial sin validar ya se ha bloqueado arriba.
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
        .update(camposApunteValidadoPorAdmin({ metodo, usuarioId, cuando }))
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
        ...camposApunteValidadoPorAdmin({ metodo, usuarioId, cuando }),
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

