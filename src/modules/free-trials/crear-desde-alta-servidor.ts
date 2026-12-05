import "server-only";

import { ROLES_QUE_AGENDAN_PRUEBA } from "./permisos";
import { ROL_PRUEBA_GRATUITA, productosNoPermitidos } from "./productos-prueba";
import { resumenDisponibilidad, leerDisponibilidad } from "./disponibilidad";

/**
 * Prueba gratuita creada al CONFIRMAR la oficina un alta a distancia de
 * prueba (Mario 2026-12-05). Hace lo mismo que `createFreeTrialAction` cuando
 * la pide un comercial — fila en borrador sin fecha ni instalador, equipos,
 * evento `free_trial.created` y aviso a quien agenda —, pero:
 *  · con el cliente admin y el company_id del sobre (quien confirma es la
 *    oficina; la acción ya comprobó su rol);
 *  · `created_by` = el comercial que hizo el envío, para que la vea en sus
 *    listas igual que si la hubiera creado él;
 *  · a nombre del CLIENTE (el lead mínimo desaparece al confirmar).
 * Sin "use server": no es una acción llamable desde el navegador.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface EntradaPruebaDesdeAlta {
  companyId: string;
  customerId: string;
  direccionId: string;
  comercialId: string | null;
  comercialNombre: string | null;
  clienteNombre: string | null;
  duracionDias: number;
  condicionesTexto: string;
  disponibilidad: unknown;
  notas: string | null;
  codigoSobre: string | null;
  items: Array<{ product_id: string; product_name_snapshot: string; quantity: number }>;
}

export async function crearPruebaDesdeAltaNucleo(
  admin: Admin,
  e: EntradaPruebaDesdeAlta,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (e.items.length === 0) return { ok: false, error: "La prueba no tiene equipos." };

  // Misma regla que el alta de siempre: solo productos «Disponible en prueba
  // gratuita» (si la empresa ya marcó alguno). Se vuelve a mirar al confirmar
  // por si el admin desmarcó un producto mientras tanto.
  const { data: marcadosData, error: mErr } = await admin
    .from("products")
    .select("id")
    .eq("company_id", e.companyId)
    .is("deleted_at", null)
    .contains("roles", [ROL_PRUEBA_GRATUITA]);
  if (mErr) return { ok: false, error: mErr.message };
  const marcados = new Set(((marcadosData ?? []) as Array<{ id: string }>).map((r) => r.id));
  const noValen = productosNoPermitidos(
    e.items.map((i) => i.product_id),
    marcados,
  );
  if (noValen.length > 0) {
    const nombres = e.items.filter((i) => noValen.includes(i.product_id)).map((i) => i.product_name_snapshot);
    return { ok: false, error: `Ya no está disponible en prueba gratuita: ${[...new Set(nombres)].join(", ")}` };
  }

  const disponibilidad = leerDisponibilidad(e.disponibilidad);
  const notas = [e.notas, `Aceptada a distancia${e.codigoSobre ? ` (envío ${e.codigoSobre})` : ""}.`].filter(Boolean).join("\n");
  const { data: creada, error } = await admin
    .from("free_trials")
    .insert({
      company_id: e.companyId,
      customer_id: e.customerId,
      lead_id: null,
      installation_address_id: e.direccionId,
      status: "draft",
      duration_days: e.duracionDias,
      conditions_text: e.condicionesTexto || null,
      scheduled_at: null,
      assigned_installer_user_id: null,
      notes: notas,
      ...(disponibilidad ? { disponibilidad } : {}),
      created_by: e.comercialId,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: `No se pudo crear la prueba: ${error.message}` };
  const id = (creada as { id: string }).id;

  const { error: iErr } = await admin.from("free_trial_items").insert(
    e.items.map((it) => ({
      free_trial_id: id,
      company_id: e.companyId,
      product_id: it.product_id,
      product_name_snapshot: it.product_name_snapshot,
      quantity: it.quantity,
    })),
  );
  if (iErr) {
    // Sin equipos la prueba no sirve: se retira para no dejarla a medias.
    await admin.from("free_trials").update({ deleted_at: new Date().toISOString() }).eq("id", id).eq("company_id", e.companyId);
    return { ok: false, error: `No se pudieron guardar los equipos de la prueba: ${iErr.message}` };
  }

  try {
    await admin.from("events").insert({
      company_id: e.companyId,
      subject_type: "free_trial",
      subject_id: id,
      kind: "free_trial.created",
      payload: { items: e.items.length, alta_remota: e.codigoSobre },
      actor_user_id: e.comercialId,
    });
  } catch {
    /* informativo */
  }

  // Aviso a quien agenda, como cuando la pide un comercial.
  try {
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    const propone = resumenDisponibilidad(disponibilidad).slice(0, 3);
    const quien = e.comercialNombre?.trim() || "Un comercial";
    await notifyByRoles(e.companyId, ROLES_QUE_AGENDAN_PRUEBA, {
      kind: "free_trial.created",
      category: "alert",
      severity: "info",
      title: "Nueva prueba gratuita por agendar",
      body:
        (e.clienteNombre
          ? `${quien} ha pedido una prueba para ${e.clienteNombre} (aceptada a distancia).`
          : `${quien} ha pedido una prueba gratuita (aceptada a distancia).`) +
        (propone.length > 0 ? ` Propone: ${propone.join(" · ")}.` : "") +
        " Agenda la instalación.",
      subject_type: "free_trial",
      subject_id: id,
      action_url: `/pruebas-gratuitas/${id}#agendar`,
    });
  } catch (err) {
    console.error("[prueba-desde-alta] aviso para agendar:", err);
  }
  return { ok: true, id };
}
