"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { registrarAccionSensible } from "@/modules/registro-sensible/registrar";
import { CONSERVADO_POR_LEY, ejecutarBorradoRgpd } from "./rgpd-borrado";

/**
 * Exporta TODOS los datos personales de un cliente (RGPD art. 15 derecho
 * de acceso). Devuelve un JSON con: ficha cliente, direcciones, cuentas
 * bancarias, contratos, instalaciones, mantenimientos, propuestas,
 * incidencias, eventos timeline, consentimientos.
 *
 * Restringido a admin de empresa o superadmin (datos sensibles).
 */
export async function exportCustomerDataAction(
  customerId: string,
): Promise<{ ok: true; payload: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!session.is_superadmin && !session.roles.includes("company_admin")) {
      return { ok: false, error: "Solo admin de empresa puede exportar datos RGPD" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    // SEGURIDAD: cliente debe pertenecer a la empresa del solicitante.
    // Antes faltaba el .eq("company_id", ...) y permitía IDOR cross-tenant.
    const { data: customer } = await admin
      .from("customers")
      .select("*")
      .eq("id", customerId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (!customer) return { ok: false, error: "Cliente no encontrado" };

    const companyId = session.company_id;
    const [
      addresses,
      banks,
      contracts,
      installations,
      maintenance,
      proposals,
      incidents,
      events,
      consents,
    ] = await Promise.all([
      admin.from("addresses").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("customer_bank_accounts").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("contracts").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("installations").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("maintenance_jobs").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("proposals").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin.from("incidents").select("*").eq("customer_id", customerId).eq("company_id", companyId),
      admin
        .from("events")
        .select("*")
        .eq("company_id", companyId)
        .eq("subject_type", "customer")
        .eq("subject_id", customerId)
        .order("occurred_at", { ascending: false }), // events usa occurred_at
      admin.from("customer_consents").select("*").eq("customer_id", customerId).eq("company_id", companyId),
    ]);

    // Registrar el export como evento (auditoría)
    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "customer",
      subject_id: customerId,
      kind: "customer.rgpd_export",
      payload: { reason: "RGPD art. 15 — derecho de acceso" },
      actor_user_id: session.user_id,
    });

    // G6 (2026-12-04): registro con IP (el evento de arriba no la guarda).
    await registrarAccionSensible({
      companyId: session.company_id,
      userId: session.user_id,
      accion: "exportacion_rgpd",
      detalle: { cliente: customerId },
    });

    return {
      ok: true,
      payload: {
        exported_at: new Date().toISOString(),
        exported_by: session.user_id,
        customer,
        addresses: addresses.data ?? [],
        bank_accounts: banks.data ?? [],
        contracts: contracts.data ?? [],
        installations: installations.data ?? [],
        maintenance_jobs: maintenance.data ?? [],
        proposals: proposals.data ?? [],
        incidents: incidents.data ?? [],
        events: events.data ?? [],
        consents: consents.data ?? [],
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error desconocido",
    };
  }
}

/**
 * Solicita borrado de cliente (RGPD art. 17 derecho al olvido).
 *
 * Por seguridad NO borra físicamente — hace soft-delete + anonimiza
 * campos PII (nombre, email, teléfono, DNI). Conserva referencias
 * estructurales (contratos, facturas) por obligaciones fiscales (la
 * AEAT exige conservar facturación 6 años). Los datos personales sí
 * se anonimizan.
 *
 * Solo admin de empresa o superadmin.
 */
export async function requestCustomerDeletionAction(input: {
  customer_id: string;
  reason: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!session.is_superadmin && !session.roles.includes("company_admin")) {
      return { ok: false, error: "Solo admin puede solicitar borrado RGPD" };
    }
    if (!input.reason.trim()) return { ok: false, error: "Motivo obligatorio" };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    // I11: comprobar ANTES de tocar nada que el cliente es de mi empresa.
    // Antes el update de customers sí filtraba por empresa, pero si no
    // afectaba a ninguna fila la acción seguía y enmascaraba las cuentas
    // bancarias de un cliente ajeno (que solo se filtraban por customer_id).
    const { data: propio, error: errPropio } = await admin
      .from("customers")
      .select("id")
      .eq("id", input.customer_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errPropio) return { ok: false, error: errPropio.message };
    if (!propio) return { ok: false, error: "Cliente no encontrado" };

    // Borrado completo (auditoría 2026-12-03, I2): ficheros reales de
    // Storage, lead de origen, contactos, pruebas gratuitas, correos,
    // WhatsApp y acceso al portal. Ver rgpd-borrado.ts para qué se conserva.
    const resumen = await ejecutarBorradoRgpd(admin, {
      companyId: session.company_id,
      customerId: input.customer_id,
      motivo: input.reason,
    });

    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "customer",
      subject_id: input.customer_id,
      kind: "customer.rgpd_delete",
      payload: {
        reason: input.reason,
        storage_files_deleted: resumen.ficheros_borrados,
        cascade: true,
        resumen,
        conservado: CONSERVADO_POR_LEY,
      },
      actor_user_id: session.user_id,
    });
    if (resumen.errores.length) {
      console.error("[rgpd] borrado con errores parciales", input.customer_id, resumen.errores);
    }

    revalidatePath("/clientes");
    revalidatePath(`/clientes/${input.customer_id}`);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error desconocido",
    };
  }
}
