"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession, type SessionClaims } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { normalizeSpanishPhone } from "@/shared/lib/validations/spanish";
import { fechaCaducidad, generarCodigoSobre, generarToken, hashToken } from "./nucleo";
import {
  altaPendienteDelCliente,
  estadoAlta,
  planAltaPermitido,
  puedeConfirmarAlta,
  puedeEnviarAlta,
  veTodasLasAltas,
  type CondicionesAlta,
} from "./alta";

/**
 * Alta a distancia, lado empresa (fases 4 y 6 de docs/DISENO_FIRMA_REMOTA.md).
 *
 * Enviar: el comercial escribe el correo, elige condiciones (solo alquiler) y
 * forma de pago; se crea un LEAD MÍNIMO («Enlace enviado») y la propuesta con
 * la acción de siempre (`createProposalReturningIdAction`: precios mínimos,
 * packs, referencia), y el sobre de tipo «alta» con el enlace.
 *
 * Confirmar / rechazar: solo admin y director comercial (P8).
 *
 * Escrituras con el cliente admin, company_id de la sesión y permiso/rol
 * comprobados antes (desde 20261203180000 authenticated solo lee).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

async function exigirModulo(admin: Admin, session: SessionClaims): Promise<string | null> {
  if (!session.company_id) return "Usuario sin empresa";
  const { altaRemotaActiva } = await import("./alta-servidor");
  if (!(await altaRemotaActiva(admin, session.company_id))) return "El alta a distancia no está activa en tu empresa.";
  return null;
}

/** Aviso «Ya existe» al escribir el correo (no bloquea; regla vigente). */
export async function comprobarCorreoAltaAction(
  email: string,
): Promise<{ ok: true; existentes: Array<{ entidad: "lead" | "customer"; nombre: string; visible: boolean; comercial: string | null }> } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const limpio = z.string().trim().email().safeParse(email);
    if (!limpio.success) return { ok: true, existentes: [] };
    const { checkDedupe } = await import("@/shared/lib/dedupe/check-dedupe");
    const matches = await checkDedupe({ email: limpio.data });
    const vistos = new Set<string>();
    const existentes = matches
      .filter((m) => {
        const k = `${m.entity}:${m.id || m.assigned_user_id || "?"}`;
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
      })
      .map((m) => ({
        entidad: m.entity,
        nombre: m.visible ? m.display_name : "",
        visible: m.visible,
        comercial: m.assigned_user_name,
      }));
    return { ok: true, existentes };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const enviarSchema = z.object({
  email: z.string().trim().toLowerCase().email("Escribe un correo válido"),
  nombre: z.string().trim().max(120).optional().default(""),
  telefono: z.string().trim().max(30).optional().default(""),
  party_kind: z.enum(["individual", "company"]).nullish(),
  forma_pago: z.enum(["direct_debit", "transfer"], { message: "Elige la forma de pago de las cuotas" }),
  primera_cuota_mes_siguiente: z.boolean().default(false),
  solo_copiar: z.boolean().default(false),
  propuesta: z.record(z.string(), z.unknown()),
});

export type ResultadoEnvioAlta =
  | {
      ok: true;
      sobre_id: string;
      codigo: string | null;
      estado: "borrador" | "enviado";
      sign_url: string | null;
      correo_ok: boolean;
      correo_error: string | null;
    }
  | { ok: false; error: string };

export async function enviarAltaRemotaAction(input: unknown): Promise<ResultadoEnvioAlta> {
  let leadCreado: { id: string; companyId: string } | null = null;
  const admin = createAdminClient() as Admin;
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const errModulo = await exigirModulo(admin, session);
    if (errModulo) return { ok: false, error: errModulo };
    const companyId = session.company_id!;
    const p = parseOrFriendly(enviarSchema, input, "Envío a distancia");

    const plan = planAltaPermitido(typeof p.propuesta.chosen_plan_type === "string" ? p.propuesta.chosen_plan_type : null);
    if (!plan.ok) return { ok: false, error: plan.motivo };
    if (!Array.isArray(p.propuesta.items) || p.propuesta.items.length === 0) {
      return { ok: false, error: "Elige al menos un equipo." };
    }
    // El contrato lo creará el cliente sin sesión: el permiso se comprueba ahora.
    const { tienePermisoBd } = await import("@/shared/lib/auth/permiso-bd");
    if (!(await tienePermisoBd(admin, session, "contracts", "create"))) {
      return { ok: false, error: "No tienes permiso para crear contratos" };
    }
    const telefono = p.telefono ? normalizeSpanishPhone(p.telefono) : null;
    if (p.telefono && !telefono) return { ok: false, error: "El teléfono no es válido (9 cifras)." };
    const partyKind = p.party_kind ?? "individual";
    const nombre = p.nombre || null;

    // 1) Lead mínimo «Enlace enviado» (P1): sin bloquear por duplicados.
    const ahoraIso = new Date().toISOString();
    const { data: lead, error: lErr } = await admin
      .from("leads")
      .insert({
        company_id: companyId,
        party_kind: partyKind,
        first_name: partyKind === "individual" ? (nombre ?? p.email) : null,
        legal_name: partyKind === "company" ? (nombre ?? p.email) : null,
        email: p.email,
        phone_primary: telefono,
        status: "proposal_sent",
        origin: "other",
        notes: `Alta a distancia: enlace enviado a ${p.email}.`,
        tags: ["enlace_enviado"],
        assigned_user_id: session.user_id,
        assigned_at: ahoraIso,
        assigned_by: session.user_id,
        created_by: session.user_id,
      })
      .select("id")
      .single();
    if (lErr) return { ok: false, error: `No se pudo crear el lead: ${lErr.message}` };
    const leadId = (lead as { id: string }).id;
    leadCreado = { id: leadId, companyId };

    // 2) Propuesta con la acción de siempre (suelos de precio, packs, referencia).
    const { createProposalReturningIdAction } = await import("@/modules/proposals/actions");
    const r = await createProposalReturningIdAction({
      ...p.propuesta,
      chosen_plan_type: "rental",
      lead_id: leadId,
      customer_id: undefined,
      auto_accept: false,
      financier_id: null,
      financier_payment_cents: null,
      financier_term_months: null,
      financier_coefficient: null,
      financier_residual_cents: null,
      financier_reserve_cents: null,
    });
    if (!r.ok) throw new Error(r.error);
    const { data: prop } = await admin
      .from("proposals")
      .select("id, status, reference_code, monthly_rental_cents, chosen_duration_months")
      .eq("id", r.proposal_id)
      .eq("company_id", companyId)
      .maybeSingle();
    const pr = prop as {
      id: string;
      status: string;
      reference_code: string | null;
      monthly_rental_cents: number | null;
      chosen_duration_months: number | null;
    } | null;
    if (!pr) throw new Error("No se encontró la propuesta recién creada");
    const { data: items } = await admin
      .from("proposal_items")
      .select("product_name_snapshot, quantity, unit_price_cash_cents, display_order")
      .eq("proposal_id", pr.id)
      .order("display_order");
    const lineas = ((items ?? []) as Array<{ product_name_snapshot: string; quantity: number; unit_price_cash_cents: number | null }>).map(
      (i) => ({ nombre: i.product_name_snapshot, cantidad: i.quantity, cuota_cents: i.unit_price_cash_cents ?? 0 }),
    );
    const condiciones: CondicionesAlta = {
      proposal_id: pr.id,
      propuesta_ref: pr.reference_code,
      plan: "rental",
      meses: pr.chosen_duration_months,
      lineas,
      cuota_total_cents: pr.monthly_rental_cents ?? lineas.reduce((s, l) => s + l.cuota_cents * l.cantidad, 0),
      forma_pago: p.forma_pago,
      primera_cuota_mes_siguiente: p.primera_cuota_mes_siguiente,
      nombre_previsto: nombre,
      telefono_previsto: telefono,
      party_kind_previsto: p.party_kind ?? null,
    };
    // Bajo el mínimo autorizado: el envío queda en borrador hasta que la aprueben.
    const borrador = pr.status === "pending_approval";

    // 3) Sobre de alta.
    const { plantillaAltaDeEmpresa } = await import("./alta-servidor");
    const plantilla = await plantillaAltaDeEmpresa(admin, companyId);
    let sobre: { id: string; codigo: string | null } | null = null;
    for (let i = 0; i < 3 && !sobre; i++) {
      const { data, error } = await admin
        .from("contract_remote_signatures")
        .insert({
          company_id: companyId,
          tipo: "alta",
          contract_id: null,
          lead_id: leadId,
          proposal_id: pr.id,
          token: null,
          // Hash provisional: emitirEnlace pone el definitivo al enviar.
          token_hash: hashToken(generarToken()),
          codigo: generarCodigoSobre(),
          estado: borrador ? "borrador" : "enviado",
          signer_email: p.email,
          signer_name: nombre,
          telefono_destino: telefono,
          party_kind_previsto: p.party_kind ?? null,
          plantilla,
          condiciones_snapshot: condiciones,
          sent_by_user_id: session.user_id,
          expires_at: fechaCaducidad(new Date()).toISOString(),
        })
        .select("id, codigo")
        .single();
      if (!error) sobre = data as { id: string; codigo: string | null };
      else if ((error as { code?: string }).code !== "23505") throw new Error(error.message);
    }
    if (!sobre) throw new Error("No se pudo crear el envío");
    await admin.from("leads").update({ alta_remota_sobre_id: sobre.id }).eq("id", leadId).eq("company_id", companyId);
    leadCreado = null; // ya no se deshace: el envío existe

    const { registrarEventoFirmaSeguro } = await import("./eventos-servidor");
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "sobre_creado",
      actor: "empresa",
      actorUserId: session.user_id,
      datos: {
        tipo: "alta",
        propuesta: pr.reference_code,
        plan_type: "rental",
        destino: p.email,
        forma_pago: p.forma_pago,
        esperando_aprobacion: borrador,
      },
    });
    try {
      await admin.from("events").insert([
        {
          company_id: companyId,
          subject_type: "lead",
          subject_id: leadId,
          kind: "lead.created",
          payload: { alta_remota: sobre.codigo },
          actor_user_id: session.user_id,
        },
      ]);
    } catch {
      /* informativo */
    }

    let enlace: { sign_url: string; correo_ok: boolean; correo_error: string | null } | null = null;
    if (!borrador) {
      const { emitirEnlace } = await import("./enlace-servidor");
      enlace = await emitirEnlace(
        admin,
        session.user_id,
        { id: sobre.id, company_id: companyId, contract_id: null, signer_email: p.email, signer_name: nombre, documento_presentado_id: null },
        pr.reference_code ?? "",
        "enlace_enviado",
        { sinCorreo: p.solo_copiar },
      );
    }
    revalidatePath("/asistente/a-distancia");
    revalidatePath("/leads");
    return {
      ok: true,
      sobre_id: sobre.id,
      codigo: sobre.codigo,
      estado: borrador ? "borrador" : "enviado",
      sign_url: enlace?.sign_url ?? null,
      correo_ok: enlace?.correo_ok ?? false,
      correo_error: borrador ? null : (enlace?.correo_error ?? null),
    };
  } catch (e) {
    // Sin envío creado: el lead mínimo no se queda colgado en la lista.
    if (leadCreado) {
      try {
        await admin
          .from("leads")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", leadCreado.id)
          .eq("company_id", leadCreado.companyId);
        await admin
          .from("proposals")
          .update({ deleted_at: new Date().toISOString() })
          .eq("lead_id", leadCreado.id)
          .eq("company_id", leadCreado.companyId);
      } catch {
        /* lo verá la oficina */
      }
    }
    return { ok: false, error: toActionError(e) };
  }
}

const idSchema = z.object({ sobre_id: z.string().uuid() });

async function sobreGestionable(admin: Admin, session: SessionClaims, sobreId: string) {
  if (!session.company_id) return null;
  const { leerSobreAlta } = await import("./alta-servidor");
  const s = await leerSobreAlta(admin, session.company_id, sobreId);
  if (!s) return null;
  if (!veTodasLasAltas(session) && s.sent_by_user_id !== session.user_id) return null;
  return s;
}

/** Reenviar (token nuevo) o, si esperaba aprobación y ya la tiene, enviar por primera vez. */
export async function reenviarAltaAction(
  input: unknown,
): Promise<{ ok: true; sign_url: string; correo_ok: boolean; correo_error: string | null } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const errModulo = await exigirModulo(admin, session);
    if (errModulo) return { ok: false, error: errModulo };
    const { sobre_id } = parseOrFriendly(idSchema, input, "Reenviar");
    const s = await sobreGestionable(admin, session, sobre_id);
    if (!s) return { ok: false, error: "Envío no encontrado" };
    const estado = estadoAlta(s, new Date());
    if (estado !== "borrador" && !altaPendienteDelCliente(estado)) {
      return {
        ok: false,
        error: estado === "caducado" ? "Ha caducado: haz un envío nuevo." : "Este envío ya no se puede reenviar.",
      };
    }
    const { data: prop } = await admin
      .from("proposals")
      .select("status, reference_code")
      .eq("id", s.proposal_id)
      .eq("company_id", s.company_id)
      .maybeSingle();
    const pr = prop as { status: string; reference_code: string | null } | null;
    if (!pr) return { ok: false, error: "No se encontró la propuesta del envío." };
    if (estado === "borrador") {
      if (pr.status === "pending_approval") return { ok: false, error: "La propuesta sigue esperando aprobación." };
      if (!["draft", "active", "sent"].includes(pr.status)) return { ok: false, error: "La propuesta ya no está disponible." };
    }
    const { emitirEnlace } = await import("./enlace-servidor");
    const r = await emitirEnlace(admin, session.user_id, s, pr.reference_code ?? "", estado === "borrador" ? "enlace_enviado" : "reenviado");
    // Con los datos ya rellenados no se vuelve a pedirlos (solo el código).
    if (s.contract_id) {
      await admin
        .from("contract_remote_signatures")
        .update({ estado: "datos_completos" })
        .eq("id", s.id)
        .eq("company_id", s.company_id)
        .is("signed_at", null);
    }
    revalidatePath("/asistente/a-distancia");
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const anularSchema = z.object({
  sobre_id: z.string().uuid(),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(300),
});

/** Anular antes de que firme: enlace muerto, contrato sin firmar cancelado, cliente «sin firmar» dado de baja. */
export async function anularAltaAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const { sobre_id, motivo } = parseOrFriendly(anularSchema, input, "Anular");
    const s = await sobreGestionable(admin, session, sobre_id);
    if (!s) return { ok: false, error: "Envío no encontrado" };
    const { data, error } = await admin
      .from("contract_remote_signatures")
      .update({ cancelled_at: new Date().toISOString(), cancellation_reason: motivo, estado: "anulado", anulado_por: session.user_id })
      .eq("id", s.id)
      .eq("company_id", s.company_id)
      .is("signed_at", null)
      .is("cancelled_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!(data ?? []).length) return { ok: false, error: "Ya estaba firmado o anulado." };
    const { revocarSesiones } = await import("./sesion-servidor");
    const { registrarEventoFirmaSeguro } = await import("./eventos-servidor");
    const { deshacerAltaSinFirmar } = await import("./alta-servidor");
    await revocarSesiones(admin, s.company_id, s.id);
    await deshacerAltaSinFirmar(admin, s.company_id, s, `Alta a distancia anulada: ${motivo}`);
    await registrarEventoFirmaSeguro(admin, {
      companyId: s.company_id,
      sobreId: s.id,
      tipo: "anulado",
      actor: "empresa",
      actorUserId: session.user_id,
      datos: { motivo },
    });
    revalidatePath("/asistente/a-distancia");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

// ---------------------------------------------------------------------------
// Oficina (fase 6): confirmar, rechazar y ver la foto del documento
// ---------------------------------------------------------------------------
async function exigirOficina(admin: Admin): Promise<{ session: SessionClaims } | { error: string }> {
  const session = await requireSession();
  if (!puedeConfirmarAlta(session)) return { error: "Solo administración o dirección comercial pueden confirmar altas." };
  const errModulo = await exigirModulo(admin, session);
  if (errModulo) return { error: errModulo };
  return { session };
}

export async function confirmarAltaAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const o = await exigirOficina(admin);
    if ("error" in o) return { ok: false, error: o.error };
    const { sobre_id } = parseOrFriendly(idSchema, input, "Confirmar");
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r = await confirmarAltaNucleo(admin, {
      companyId: o.session.company_id!,
      sobreId: sobre_id,
      usuarioId: o.session.user_id,
    });
    revalidatePath("/altas-por-confirmar");
    revalidatePath("/leads");
    revalidatePath("/contratos");
    return r;
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const rechazarSchema = z.object({
  sobre_id: z.string().uuid(),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(300),
});

export async function rechazarAltaAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const o = await exigirOficina(admin);
    if ("error" in o) return { ok: false, error: o.error };
    const { sobre_id, motivo } = parseOrFriendly(rechazarSchema, input, "Rechazar");
    const { rechazarAltaNucleo } = await import("./alta-servidor");
    const r = await rechazarAltaNucleo(admin, {
      companyId: o.session.company_id!,
      sobreId: sobre_id,
      usuarioId: o.session.user_id,
      motivo,
    });
    revalidatePath("/altas-por-confirmar");
    revalidatePath("/contratos");
    return r;
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function verDniAltaAction(
  input: unknown,
): Promise<{ ok: true; fotos: Array<{ cara: string; dataUrl: string }> } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const o = await exigirOficina(admin);
    if ("error" in o) return { ok: false, error: o.error };
    const { sobre_id } = parseOrFriendly(idSchema, input, "Documento");
    const { leerSobreAlta, leerDniAlta } = await import("./alta-servidor");
    const s = await leerSobreAlta(admin, o.session.company_id!, sobre_id);
    if (!s) return { ok: false, error: "Alta no encontrada" };
    return { ok: true, fotos: await leerDniAlta(admin, s, o.session.user_id) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
