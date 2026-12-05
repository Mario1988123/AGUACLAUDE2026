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
  puedeGestionarEnvio,
  puedeTocarAltaFirmada,
  type CondicionesAlta,
  type CondicionesPrueba,
  type DatosCorregibles,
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
    const lead = await insertarLeadMinimo(admin, session, {
      email: p.email,
      nombre,
      telefono,
      partyKind,
      status: "proposal_sent",
      nota: `Alta a distancia: enlace enviado a ${p.email}.`,
    });
    if (!lead.ok) return { ok: false, error: lead.error };
    const leadId = lead.id;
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
    const sobre = await insertarSobreAlta(admin, session, {
      leadId,
      proposalId: pr.id,
      borrador,
      email: p.email,
      nombre,
      telefono,
      partyKind: p.party_kind ?? null,
      condiciones,
    });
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

async function insertarLeadMinimo(
  admin: Admin,
  session: SessionClaims,
  a: {
    email: string;
    nombre: string | null;
    telefono: string | null;
    partyKind: "individual" | "company";
    status: "proposal_sent" | "free_trial_proposed";
    nota: string;
  },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const ahoraIso = new Date().toISOString();
  const { data: lead, error: lErr } = await admin
    .from("leads")
    .insert({
      company_id: session.company_id,
      party_kind: a.partyKind,
      first_name: a.partyKind === "individual" ? (a.nombre ?? a.email) : null,
      legal_name: a.partyKind === "company" ? (a.nombre ?? a.email) : null,
      email: a.email,
      phone_primary: a.telefono,
      status: a.status,
      origin: "other",
      notes: a.nota,
      tags: ["enlace_enviado"],
      assigned_user_id: session.user_id,
      assigned_at: ahoraIso,
      assigned_by: session.user_id,
      created_by: session.user_id,
    })
    .select("id")
    .single();
  if (lErr) return { ok: false, error: `No se pudo crear el lead: ${lErr.message}` };
  return { ok: true, id: (lead as { id: string }).id };
}

async function insertarSobreAlta(
  admin: Admin,
  session: SessionClaims,
  a: {
    leadId: string;
    proposalId: string | null;
    borrador: boolean;
    email: string;
    nombre: string | null;
    telefono: string | null;
    partyKind: "individual" | "company" | null;
    condiciones: unknown;
  },
): Promise<{ id: string; codigo: string | null }> {
  const companyId = session.company_id!;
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
        lead_id: a.leadId,
        proposal_id: a.proposalId,
        token: null,
        // Hash provisional: emitirEnlace pone el definitivo al enviar.
        token_hash: hashToken(generarToken()),
        codigo: generarCodigoSobre(),
        estado: a.borrador ? "borrador" : "enviado",
        signer_email: a.email,
        signer_name: a.nombre,
        telefono_destino: a.telefono,
        party_kind_previsto: a.partyKind,
        plantilla,
        condiciones_snapshot: a.condiciones,
        sent_by_user_id: session.user_id,
        expires_at: fechaCaducidad(new Date()).toISOString(),
      })
      .select("id, codigo")
      .single();
    if (!error) sobre = data as { id: string; codigo: string | null };
    else if ((error as { code?: string }).code !== "23505") throw new Error(error.message);
  }
  if (!sobre) throw new Error("No se pudo crear el envío");
  await admin.from("leads").update({ alta_remota_sobre_id: sobre.id }).eq("id", a.leadId).eq("company_id", companyId);
  return sobre;
}

// ---------------------------------------------------------------------------
// PRUEBA GRATUITA a distancia (Mario 2026-12-05): el comercial elige equipos
// y días en que se le puede instalar; el cliente rellena sus datos y marca que
// está conforme. La prueba se crea al confirmar la oficina.
// ---------------------------------------------------------------------------
const enviarPruebaSchema = z.object({
  email: z.string().trim().toLowerCase().email("Escribe un correo válido"),
  nombre: z.string().trim().max(120).optional().default(""),
  telefono: z.string().trim().max(30).optional().default(""),
  party_kind: z.enum(["individual", "company"]).nullish(),
  solo_copiar: z.boolean().default(false),
  notas: z.string().trim().max(1000).optional().default(""),
  disponibilidad: z.unknown().optional(),
  items: z
    .array(z.object({ product_id: z.string().uuid(), quantity: z.number().int().min(1).max(20) }))
    .min(1, "Elige al menos un equipo."),
});

export async function enviarPruebaRemotaAction(input: unknown): Promise<ResultadoEnvioAlta> {
  let leadCreado: { id: string; companyId: string } | null = null;
  const admin = createAdminClient() as Admin;
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const errModulo = await exigirModulo(admin, session);
    if (errModulo) return { ok: false, error: errModulo };
    const companyId = session.company_id!;
    const p = parseOrFriendly(enviarPruebaSchema, input, "Prueba a distancia");
    // La prueba la creará la oficina al confirmar: el permiso del comercial se comprueba ahora.
    const { tienePermisoBd } = await import("@/shared/lib/auth/permiso-bd");
    if (!(await tienePermisoBd(admin, session, "free_trials", "create"))) {
      return { ok: false, error: "No tienes permiso para crear pruebas gratuitas" };
    }
    const telefono = p.telefono ? normalizeSpanishPhone(p.telefono) : null;
    if (p.telefono && !telefono) return { ok: false, error: "El teléfono no es válido (9 cifras)." };

    // Días en que se le puede instalar: obligatorios para quien no agenda (como el alta de siempre).
    const { disponibilidadSchema } = await import("@/modules/free-trials/disponibilidad");
    const { puedeAgendarPrueba } = await import("@/modules/free-trials/permisos");
    const disp = p.disponibilidad == null ? null : disponibilidadSchema.safeParse(p.disponibilidad);
    if (disp && !disp.success) return { ok: false, error: "Revisa los días y horas de instalación." };
    if (!puedeAgendarPrueba(session) && !disp) {
      return { ok: false, error: "Indica qué días y a qué horas se le puede instalar al cliente." };
    }

    // Equipos de la empresa y marcados «Disponible en prueba gratuita» (si hay alguno).
    const ids = [...new Set(p.items.map((i) => i.product_id))];
    const { data: prods, error: pErr } = await admin
      .from("products")
      .select("id, name, roles")
      .eq("company_id", companyId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .in("id", ids);
    if (pErr) throw new Error(pErr.message);
    const porId = new Map(((prods ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x]));
    if (ids.some((id) => !porId.has(id))) return { ok: false, error: "Algún equipo ya no está disponible." };
    const { ROL_PRUEBA_GRATUITA, productosNoPermitidos } = await import("@/modules/free-trials/productos-prueba");
    const { data: marcadosData } = await admin
      .from("products")
      .select("id")
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .contains("roles", [ROL_PRUEBA_GRATUITA]);
    const marcados = new Set(((marcadosData ?? []) as Array<{ id: string }>).map((r) => r.id));
    const noValen = productosNoPermitidos(ids, marcados);
    if (noValen.length > 0) {
      return { ok: false, error: `No está disponible en prueba gratuita: ${noValen.map((id) => porId.get(id)?.name).join(", ")}` };
    }

    const { getFreeTrialsConfigParaAlta } = await import("@/modules/config/free-trials/actions");
    const config = await getFreeTrialsConfigParaAlta();
    const partyKind = p.party_kind ?? "individual";
    const nombre = p.nombre || null;
    const condiciones: CondicionesPrueba = {
      plan: "free_trial",
      lineas: p.items.map((i) => ({ product_id: i.product_id, nombre: porId.get(i.product_id)!.name, cantidad: i.quantity })),
      duracion_dias: config.duration_days,
      condiciones_texto: config.conditions_text,
      disponibilidad: disp && disp.success ? disp.data : null,
      notas: p.notas || null,
      nombre_previsto: nombre,
      telefono_previsto: telefono,
      party_kind_previsto: p.party_kind ?? null,
    };

    const lead = await insertarLeadMinimo(admin, session, {
      email: p.email,
      nombre,
      telefono,
      partyKind,
      status: "free_trial_proposed",
      nota: `Prueba gratuita a distancia: enlace enviado a ${p.email}.`,
    });
    if (!lead.ok) return { ok: false, error: lead.error };
    leadCreado = { id: lead.id, companyId };
    const sobre = await insertarSobreAlta(admin, session, {
      leadId: lead.id,
      proposalId: null,
      borrador: false,
      email: p.email,
      nombre,
      telefono,
      partyKind: p.party_kind ?? null,
      condiciones,
    });
    leadCreado = null;

    const { registrarEventoFirmaSeguro } = await import("./eventos-servidor");
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "sobre_creado",
      actor: "empresa",
      actorUserId: session.user_id,
      datos: { tipo: "alta", plan_type: "free_trial", destino: p.email, equipos: condiciones.lineas.length },
    });
    try {
      await admin.from("events").insert({
        company_id: companyId,
        subject_type: "lead",
        subject_id: lead.id,
        kind: "lead.created",
        payload: { alta_remota: sobre.codigo, prueba_gratuita: true },
        actor_user_id: session.user_id,
      });
    } catch {
      /* informativo */
    }
    const { emitirEnlace } = await import("./enlace-servidor");
    const enlace = await emitirEnlace(
      admin,
      session.user_id,
      { id: sobre.id, company_id: companyId, contract_id: null, signer_email: p.email, signer_name: nombre, documento_presentado_id: null },
      "",
      "enlace_enviado",
      { sinCorreo: p.solo_copiar, prueba: true },
    );
    revalidatePath("/asistente/a-distancia");
    revalidatePath("/leads");
    return {
      ok: true,
      sobre_id: sobre.id,
      codigo: sobre.codigo,
      estado: "enviado",
      sign_url: enlace.sign_url,
      correo_ok: enlace.correo_ok,
      correo_error: enlace.correo_error,
    };
  } catch (e) {
    if (leadCreado) {
      try {
        await admin
          .from("leads")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", leadCreado.id)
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
  // Solo el comercial que hizo el envío, admin o director (Mario 2026-12-05).
  if (!puedeGestionarEnvio(session, s.sent_by_user_id)) return null;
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
    const { esAltaDePrueba, datosDelAltaGuardados } = await import("./alta-servidor");
    const prueba = esAltaDePrueba(s);
    let referencia = "";
    if (!prueba) {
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
      referencia = pr.reference_code ?? "";
    }
    const { emitirEnlace } = await import("./enlace-servidor");
    const r = await emitirEnlace(admin, session.user_id, s, referencia, estado === "borrador" ? "enlace_enviado" : "reenviado", {
      prueba,
    });
    // Con los datos ya rellenados no se vuelve a pedirlos (solo el código).
    if (datosDelAltaGuardados(s)) {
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

/**
 * Anular. Antes de que firme: enlace muerto, contrato sin firmar cancelado,
 * cliente «sin firmar» dado de baja. Firmada y sin decidir la oficina:
 * contrato cancelado y cliente de este envío dado de baja (el PDF firmado se
 * conserva). Solo el comercial del envío, admin o director.
 */
export async function anularAltaAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const { sobre_id, motivo } = parseOrFriendly(anularSchema, input, "Anular");
    const s = await sobreGestionable(admin, session, sobre_id);
    if (!s) return { ok: false, error: "Envío no encontrado" };
    // Ya firmada y sin decidir (Mario 2026-12-05): también se puede anular.
    if (s.signed_at) {
      const { anularAltaFirmadaNucleo } = await import("./alta-servidor");
      const r = await anularAltaFirmadaNucleo(admin, { companyId: s.company_id, sobre: s, usuarioId: session.user_id, motivo });
      revalidatePath("/asistente/a-distancia");
      revalidatePath("/altas-por-confirmar");
      revalidatePath("/contratos");
      return r;
    }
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
// Corregir datos de un alta FIRMADA sin decidir (Mario 2026-12-05)
// ---------------------------------------------------------------------------
export async function datosParaCorregirAltaAction(
  input: unknown,
): Promise<{ ok: true; datos: DatosCorregibles } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const errModulo = await exigirModulo(admin, session);
    if (errModulo) return { ok: false, error: errModulo };
    const { sobre_id } = parseOrFriendly(idSchema, input, "Corregir");
    const s = await sobreGestionable(admin, session, sobre_id);
    if (!s) return { ok: false, error: "Envío no encontrado" };
    if (!puedeTocarAltaFirmada(estadoAlta(s, new Date()))) {
      return { ok: false, error: "Solo se corrige un alta firmada que la oficina aún no ha decidido." };
    }
    const { leerDatosCorregibles } = await import("./alta-servidor");
    const r = await leerDatosCorregibles(admin, s);
    return r.ok ? { ok: true, datos: r.datos } : r;
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const direccionSchema = z.object({
  street_type: z.string().trim().max(20).default("calle"),
  street: z.string().trim().max(160),
  street_number: z.string().trim().max(20).default(""),
  floor: z.string().trim().max(20).default(""),
  door: z.string().trim().max(20).default(""),
  postal_code: z.string().trim().max(10),
  city: z.string().trim().max(80),
  province: z.string().trim().max(80),
});

const corregirSchema = z.object({
  sobre_id: z.string().uuid(),
  datos: z.object({
    party_kind: z.enum(["individual", "company"]),
    first_name: z.string().trim().max(80).default(""),
    last_name: z.string().trim().max(120).default(""),
    legal_name: z.string().trim().max(200).default(""),
    tax_id: z.string().trim().max(20).default(""),
    phone: z.string().trim().max(30).default(""),
    iban: z.string().trim().max(40).default(""),
    direccion: direccionSchema,
  }),
  /** Quien corrige elige si el cliente vuelve a firmar (el servidor lo impone si cambia el titular). */
  volver_a_firmar: z.boolean().default(false),
});

export async function corregirAltaFirmadaAction(
  input: unknown,
): Promise<
  | { ok: true; campos: string[] }
  | { ok: false; error: string; requiere_reenvio?: boolean; obligatorio?: boolean; campos?: string[] }
> {
  try {
    const session = await requireSession();
    if (!puedeEnviarAlta(session)) return { ok: false, error: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const errModulo = await exigirModulo(admin, session);
    if (errModulo) return { ok: false, error: errModulo };
    const { sobre_id, datos, volver_a_firmar } = parseOrFriendly(corregirSchema, input, "Corregir");
    const s = await sobreGestionable(admin, session, sobre_id);
    if (!s) return { ok: false, error: "Envío no encontrado" };
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(admin, {
      sobre: s,
      usuarioId: session.user_id,
      usuarioNombre: session.full_name ?? null,
      propuesta: datos as DatosCorregibles,
      volverAFirmar: volver_a_firmar,
    });
    revalidatePath("/asistente/a-distancia");
    revalidatePath("/altas-por-confirmar");
    return r;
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
