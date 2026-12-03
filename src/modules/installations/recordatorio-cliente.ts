import "server-only";

/**
 * Recordatorio de la víspera al CLIENTE de una instalación (correo y WhatsApp).
 *
 * POR QUÉ EXISTE (superauditoría 2026-12-03, I5): el cron diario leía el
 * instalador con un embed `installer:installer_user_id(full_name, phone)`.
 * `installer_user_id` apunta a `auth.users`, que PostgREST no expone: la
 * consulta fallaba, `data` llegaba null y el `continue` se saltaba el correo y
 * el WhatsApp sin registrar nada. 0 correos `installation_reminder` desde el
 * 29-05. Ahora el instalador se lee aparte en `user_profiles` y cada fallo se
 * devuelve para que el cron lo registre.
 *
 * Idempotente: una marca en `events` (kind `installation.recordatorio_cliente`,
 * payload.dia = día de la cita) se pone ANTES de enviar. Si el cron corre dos
 * veces el mismo día, la segunda no manda nada. Si la cita se mueve a otro día,
 * el recordatorio del nuevo día sí sale.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const KIND_MARCA_RECORDATORIO = "installation.recordatorio_cliente";

export interface ResultadoRecordatorio {
  estado: "enviado" | "ya_enviado" | "sin_cliente" | "sin_contacto";
  correo: "ok" | "sin_email" | "error";
  whatsapp: "ok" | "sin_telefono" | "no_configurado" | "error";
  /** Fallos a registrar en la telemetría del cron (sección + error). */
  errores: Array<{ seccion: string; error: unknown }>;
}

export async function enviarRecordatorioInstalacionCliente(
  admin: Admin,
  inst: {
    id: string;
    company_id: string;
    scheduled_at: string;
    installer_user_id: string | null;
  },
  dia: string,
  hora: string,
): Promise<ResultadoRecordatorio> {
  const out: ResultadoRecordatorio = {
    estado: "enviado",
    correo: "sin_email",
    whatsapp: "sin_telefono",
    errores: [],
  };

  const { data: instFull, error: errInst } = await admin
    .from("installations")
    .select("customer_id, address_id")
    .eq("id", inst.id)
    .maybeSingle();
  if (errInst) {
    out.errores.push({ seccion: "instalacion", error: errInst });
    return { ...out, estado: "sin_cliente" };
  }
  const customerId = (instFull as { customer_id: string | null } | null)?.customer_id ?? null;
  const addressId = (instFull as { address_id: string | null } | null)?.address_id ?? null;
  if (!customerId) return { ...out, estado: "sin_cliente" };

  const { data: cust, error: errCust } = await admin
    .from("customers")
    .select("email, phone_primary, first_name, last_name, legal_name, trade_name, party_kind")
    .eq("id", customerId)
    .maybeSingle();
  if (errCust) {
    out.errores.push({ seccion: "cliente", error: errCust });
    return { ...out, estado: "sin_contacto" };
  }
  const c = cust as {
    email: string | null;
    phone_primary: string | null;
    first_name: string | null;
    legal_name: string | null;
    trade_name: string | null;
    party_kind: string | null;
  } | null;
  if (!c?.email && !c?.phone_primary) return { ...out, estado: "sin_contacto" };

  // Marca de envío ANTES de mandar (a lo sumo una vez por instalación y día).
  const { data: yaHay, error: errMarca } = await admin
    .from("events")
    .select("id")
    .eq("company_id", inst.company_id)
    .eq("subject_type", "installation")
    .eq("subject_id", inst.id)
    .eq("kind", KIND_MARCA_RECORDATORIO)
    .eq("payload->>dia", dia)
    .limit(1);
  if (errMarca) {
    // Sin poder comprobar la marca no se envía: mejor un aviso de menos que
    // dos correos iguales.
    out.errores.push({ seccion: "marca-lectura", error: errMarca });
    return { ...out, estado: "ya_enviado" };
  }
  if (((yaHay ?? []) as unknown[]).length > 0) return { ...out, estado: "ya_enviado" };
  const { error: errIns } = await admin.from("events").insert({
    company_id: inst.company_id,
    subject_type: "installation",
    subject_id: inst.id,
    kind: KIND_MARCA_RECORDATORIO,
    payload: { dia },
  });
  if (errIns) {
    out.errores.push({ seccion: "marca-escritura", error: errIns });
    return { ...out, estado: "ya_enviado" };
  }

  let direccion = "";
  if (addressId) {
    const { data: addr } = await admin
      .from("addresses")
      .select("street_type, street, street_number, city")
      .eq("id", addressId)
      .maybeSingle();
    const a = addr as {
      street_type: string | null;
      street: string | null;
      street_number: string | null;
      city: string | null;
    } | null;
    if (a) {
      direccion = `${a.street_type ?? ""} ${a.street ?? ""} ${a.street_number ?? ""}, ${a.city ?? ""}`.trim();
    }
  }

  // Instalador: en user_profiles, NO por embed a auth.users.
  let instalador: { full_name: string | null; phone: string | null } | null = null;
  if (inst.installer_user_id) {
    const { data: prof, error: errProf } = await admin
      .from("user_profiles")
      .select("full_name, phone")
      .eq("user_id", inst.installer_user_id)
      .maybeSingle();
    if (errProf) out.errores.push({ seccion: "instalador", error: errProf });
    instalador = (prof as { full_name: string | null; phone: string | null } | null) ?? null;
  }

  const nombre =
    c.party_kind === "company"
      ? c.trade_name ?? c.legal_name ?? "Cliente"
      : c.first_name ?? "Cliente";

  if (c.email) {
    try {
      const { enviarCorreoAutomatico } = await import("@/modules/mailing/envio-automatico");
      const r = await enviarCorreoAutomatico({
        companyId: inst.company_id,
        templateKey: "installation_reminder",
        toEmail: c.email,
        toName: nombre,
        customerId,
        variables: {
          customer_first_name: nombre,
          appointment_date: inst.scheduled_at,
          appointment_time: hora,
          customer_address: direccion || "—",
          technician_name: instalador?.full_name ?? "Nuestro técnico",
          technician_phone: instalador?.phone ?? "—",
        },
        triggerEvent: "appointment_reminder",
        relatedType: "installation",
        relatedId: inst.id,
      });
      if (r.ok) out.correo = "ok";
      else if (/RGPD/.test(r.error ?? "")) {
        // El cliente revocó el tratamiento de datos: no es un fallo.
        out.correo = "sin_email";
      } else {
        out.correo = "error";
        out.errores.push({ seccion: "correo", error: new Error(r.error ?? "envío fallido") });
      }
    } catch (e) {
      out.correo = "error";
      out.errores.push({ seccion: "correo", error: e });
    }
  }

  if (c.phone_primary) {
    try {
      const { isWhatsAppConfigured, sendWhatsApp } = await import("@/modules/mailing/whatsapp");
      if (!isWhatsAppConfigured()) {
        out.whatsapp = "no_configurado";
      } else {
        const fecha = new Date(inst.scheduled_at).toLocaleDateString("es-ES", {
          timeZone: "Europe/Madrid",
          day: "numeric",
          month: "long",
        });
        const w = await sendWhatsApp({
          customer_id: customerId,
          to_phone: c.phone_primary,
          body: `Hola ${nombre} 👋\n\nTe recordamos que *mañana ${fecha} a las ${hora}* tenemos tu instalación.\n\n📍 ${direccion || "Tu dirección"}\n👷 ${instalador?.full_name ?? "Nuestro técnico"}\n\n¡Hasta mañana!`,
        });
        if (w.ok) out.whatsapp = "ok";
        else if (w.error_code === "RGPD_REVOKED") out.whatsapp = "sin_telefono";
        else {
          out.whatsapp = "error";
          out.errores.push({
            seccion: "whatsapp",
            error: new Error(w.error_message ?? w.error_code ?? "envío fallido"),
          });
        }
      }
    } catch (e) {
      out.whatsapp = "error";
      out.errores.push({ seccion: "whatsapp", error: e });
    }
  }

  return out;
}
