"use server";

/**
 * Acciones de la página pública /valorar/[token] (B3/B4). SIN sesión: la
 * credencial es el token (192 bits). Cada acción lee la fila por token,
 * comprueba plazo y estado y escribe con compare-and-set. Todo lo demás
 * (empresa, cliente) sale de la fila, nunca del navegador.
 */
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { validatePhoneWithPrefix } from "@/shared/lib/phone/prefixes";
import {
  esValoracionPositiva,
  estadoEnlace,
  etiquetaNota,
  MAX_REFERIDOS_POR_VALORACION,
  necesitaAvisoOficina,
  partirNombre,
  puedeRecomendar,
  validarRespuesta,
} from "./logica";
import { leerValoracionPorToken } from "./servidor";

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const ERROR_ENLACE = "Este enlace no es válido o ha caducado.";

export async function responderValoracionAction(input: {
  token: string;
  nota: number;
  comentario?: string | null;
}): Promise<Resultado<{ positiva: boolean }>> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const v = await leerValoracionPorToken(admin, String(input?.token ?? ""));
    if (!v) return { ok: false, error: ERROR_ENLACE };
    const estado = estadoEnlace(v);
    if (estado === "respondida") return { ok: false, error: "Ya nos dejaste tu valoración. ¡Gracias!" };
    if (estado === "caducada") return { ok: false, error: ERROR_ENLACE };
    const r = validarRespuesta(input ?? {});
    if (!r.ok) return r;

    const ahora = new Date().toISOString();
    const { data, error } = await admin
      .from("valoraciones")
      .update({ nota: r.valor.nota, comentario: r.valor.comentario, respondida_at: ahora })
      .eq("id", v.id)
      .is("respondida_at", null)
      .gt("expires_at", ahora)
      .select("id");
    if (error) return { ok: false, error: "No se pudo guardar. Inténtalo de nuevo." };
    if (!data?.length) return { ok: false, error: "Ya nos dejaste tu valoración. ¡Gracias!" };

    await admin.from("events").insert({
      company_id: v.company_id,
      subject_type: "customer",
      subject_id: v.customer_id,
      kind: "customer.service_rated",
      payload: { nota: r.valor.nota, tipo_trabajo: v.tipo_trabajo, valoracion_id: v.id },
      actor_user_id: null,
    });

    if (necesitaAvisoOficina(r.valor.nota)) {
      try {
        const { notifyByRoles } = await import("@/modules/notifications/notifier");
        const nombre = await nombreClienteCompleto(admin, v.company_id, v.customer_id);
        await notifyByRoles(v.company_id, ["company_admin", "technical_director"], {
          kind: "service_rating.low",
          category: "alert",
          severity: "warning",
          title: `Valoración baja: ${r.valor.nota}/5 (${etiquetaNota(r.valor.nota)})`,
          body: [nombre, r.valor.comentario ? `«${r.valor.comentario.slice(0, 160)}»` : "Sin comentario. Llámale."]
            .filter(Boolean)
            .join(" · "),
          subject_type: "customer",
          subject_id: v.customer_id,
          action_url: `/clientes/${v.customer_id}`,
        });
        await admin.from("valoraciones").update({ aviso_oficina_at: new Date().toISOString() }).eq("id", v.id);
      } catch (e) {
        console.error("[valoraciones] aviso oficina:", e);
      }
    }
    return { ok: true, positiva: esValoracionPositiva(r.valor.nota) };
  } catch (e) {
    console.error("[valoraciones] responder:", e);
    return { ok: false, error: "No se pudo guardar. Inténtalo de nuevo." };
  }
}

/** El cliente pulsó el botón de la reseña de Google (solo para medir; no cambia nada más). */
export async function marcarResenaPulsadaAction(token: string): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const v = await leerValoracionPorToken(admin, String(token ?? ""));
    if (!v || !esValoracionPositiva(v.nota)) return;
    await admin
      .from("valoraciones")
      .update({ resena_pulsada_at: new Date().toISOString() })
      .eq("id", v.id)
      .is("resena_pulsada_at", null);
  } catch {
    /* solo medición */
  }
}

/**
 * «Recomienda a un amigo» (B4): crea un lead con origen referido y el cliente
 * como referente (mismo dato que /referidos). Se asigna al comercial dueño
 * del cliente si sigue activo con rol comercial; si no, va a la bolsa.
 */
export async function recomendarAmigoAction(input: {
  token: string;
  nombre: string;
  telefono: string;
  acepta: boolean;
}): Promise<Resultado<{ duplicado: boolean; quedan: number }>> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const v = await leerValoracionPorToken(admin, String(input?.token ?? ""));
    if (!v) return { ok: false, error: ERROR_ENLACE };
    if (!puedeRecomendar(v)) return { ok: false, error: "Este enlace ya no admite más recomendaciones." };
    if (input.acepta !== true) {
      return { ok: false, error: "Confirma que tu amigo está de acuerdo en que le llamemos" };
    }
    const nombre = String(input.nombre ?? "").trim().slice(0, 120);
    if (nombre.length < 2) return { ok: false, error: "Escribe el nombre de tu amigo" };
    const telefono = String(input.telefono ?? "").trim().slice(0, 30);
    if (!validatePhoneWithPrefix(telefono)) return { ok: false, error: "El teléfono no parece correcto" };

    // Reservar el hueco antes de crear (compare-and-set sobre el contador).
    const { data: hueco } = await admin
      .from("valoraciones")
      .update({ referidos_creados: v.referidos_creados + 1 })
      .eq("id", v.id)
      .eq("referidos_creados", v.referidos_creados)
      .select("referidos_creados");
    if (!hueco?.length) return { ok: false, error: "Inténtalo de nuevo en un momento." };
    const quedan = Math.max(0, MAX_REFERIDOS_POR_VALORACION - (hueco[0] as { referidos_creados: number }).referidos_creados);

    // ¿Ya lo teníamos? Mismo teléfono en un lead vivo. Patrón con «%» entre
    // cifras para que case aunque esté guardado con espacios o prefijo.
    const digitos = telefono.replace(/\D/g, "").slice(-9);
    const patron = `%${digitos.split("").join("%")}%`;
    const { data: existentes } = await admin
      .from("leads")
      .select("id")
      .eq("company_id", v.company_id)
      .is("deleted_at", null)
      .ilike("phone_primary", patron)
      .limit(1);
    if ((existentes ?? []).length > 0) return { ok: true, duplicado: true, quedan };

    const duenoId = await comercialDelCliente(admin, v.company_id, v.customer_id);
    const referente = await nombreClienteCompleto(admin, v.company_id, v.customer_id);
    const { first_name, last_name } = partirNombre(nombre);
    const ahora = new Date().toISOString();
    const { data: lead, error } = await admin
      .from("leads")
      .insert({
        company_id: v.company_id,
        party_kind: "individual",
        first_name,
        last_name,
        phone_primary: telefono,
        origin: "referral",
        potential: "unknown",
        status: "new",
        referred_by_customer_id: v.customer_id,
        assigned_user_id: duenoId,
        assigned_at: duenoId ? ahora : null,
        notes:
          `Recomendado por ${referente || "un cliente"} desde la valoración del servicio. ` +
          "El cliente confirmó que su amigo acepta que le llamemos.",
      })
      .select("id")
      .single();
    if (error || !lead) {
      // Devolver el hueco si no se pudo crear.
      await admin
        .from("valoraciones")
        .update({ referidos_creados: v.referidos_creados })
        .eq("id", v.id)
        .eq("referidos_creados", v.referidos_creados + 1);
      console.error("[valoraciones] crear referido:", error?.message);
      return { ok: false, error: "No se pudo enviar. Inténtalo de nuevo." };
    }
    const leadId = (lead as { id: string }).id;
    await admin.from("events").insert({
      company_id: v.company_id,
      subject_type: "lead",
      subject_id: leadId,
      kind: "lead.created",
      payload: { origin: "referral", referred_by_customer_id: v.customer_id, desde_valoracion: v.id },
      actor_user_id: null,
    });

    try {
      if (duenoId) {
        const { avisarLeadsAsignados } = await import("@/modules/leads/aviso-asignacion");
        await avisarLeadsAsignados(admin, v.company_id, duenoId, [leadId]);
      } else {
        const { notifyByRoles } = await import("@/modules/notifications/notifier");
        await notifyByRoles(v.company_id, ["company_admin", "commercial_director"], {
          kind: "referral.created",
          category: "alert",
          severity: "info",
          title: "Nuevo referido en la bolsa",
          body: `${nombre}, recomendado por ${referente || "un cliente"}. Repártelo.`,
          subject_type: "lead",
          subject_id: leadId,
          action_url: `/leads/${leadId}`,
        });
      }
    } catch (e) {
      console.error("[valoraciones] aviso referido:", e);
    }
    return { ok: true, duplicado: false, quedan };
  } catch (e) {
    console.error("[valoraciones] recomendar:", e);
    return { ok: false, error: "No se pudo enviar. Inténtalo de nuevo." };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function nombreClienteCompleto(admin: any, companyId: string, customerId: string): Promise<string> {
  const { data } = await admin
    .from("customers")
    .select("party_kind, legal_name, trade_name, first_name, last_name")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  const c = (data ?? {}) as Record<string, string | null>;
  if (c.party_kind === "company") return c.trade_name || c.legal_name || "";
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim();
}

/** Comercial dueño del cliente, si sigue activo y con rol comercial (o admin). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function comercialDelCliente(admin: any, companyId: string, customerId: string): Promise<string | null> {
  const { data } = await admin
    .from("customers")
    .select("assigned_user_id")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  const uid = (data as { assigned_user_id: string | null } | null)?.assigned_user_id;
  if (!uid) return null;
  const { comercialesDestino } = await import("@/modules/leads/bolsa-servidor");
  const validos = await comercialesDestino(admin, companyId, [uid]);
  return validos.length > 0 ? uid : null;
}
