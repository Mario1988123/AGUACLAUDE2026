"use server";

import { requireSession } from "@/shared/lib/auth/session";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { rateLimit } from "@/shared/lib/rate-limit";
import { notifyByRoles } from "@/modules/notifications/notifier";
import { buscarDuplicados } from "./buscar";
import { isBlockingDuplicate, recortarNoVisibles, type PartyKind } from "./rules";

const KIND_TRASPASO_PEDIDO = "duplicado.traspaso_pedido";

/**
 * «Pedir traspaso» desde el aviso de duplicado (A6, 2026-12-04).
 *
 * El navegador NO manda el id de la ficha (no lo conoce: no puede verla), sino
 * los mismos datos de contacto que está dando de alta. El servidor repite la
 * búsqueda, se queda con la primera coincidencia que bloquea y que el usuario
 * no ve, y avisa al admin y al director comercial con enlace a esa ficha. Al
 * usuario solo le devuelve «aviso enviado»: nunca nombre ni id.
 */
export async function pedirTraspasoDuplicadoAction(input: {
  tax_id?: string | null;
  email?: string | null;
  phone?: string | null;
  party_kind?: PartyKind | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    rateLimit(`traspaso_duplicado:${session.user_id}`, 5, 10 * 60_000, "Ya has pedido varios traspasos. Espera unos minutos.");

    const contacto = {
      tax_id: typeof input?.tax_id === "string" ? input.tax_id.slice(0, 20) : null,
      email: typeof input?.email === "string" ? input.email.slice(0, 200) : null,
      phone: typeof input?.phone === "string" ? input.phone.slice(0, 30) : null,
    };
    if (!contacto.tax_id && !contacto.email && !contacto.phone) {
      return { ok: false, error: "Faltan los datos de contacto." };
    }
    const party = input?.party_kind === "company" || input?.party_kind === "individual" ? input.party_kind : null;

    const [todos, visibles] = await Promise.all([
      buscarDuplicados(session.company_id, contacto),
      resolveVisibleUserIds(session),
    ]);
    const bloquean = todos.filter((m) => isBlockingDuplicate(m, party));
    const recortados = recortarNoVisibles(bloquean, visibles);
    const i = recortados.findIndex((m) => !m.visible);
    if (i < 0) {
      return { ok: false, error: "No hay ninguna ficha de otro comercial con esos datos: ábrela desde el aviso." };
    }
    const real = bloquean[i]!;
    const que = real.entity === "lead" ? "lead" : "cliente";
    const quien = session.full_name ?? session.email ?? "Un usuario";

    await notifyByRoles(session.company_id, ["company_admin", "commercial_director"], {
      kind: KIND_TRASPASO_PEDIDO,
      category: "alert",
      severity: "warning",
      title: `${quien} pide el traspaso de un ${que}`,
      body: `Ha intentado dar de alta a ${real.display_name}${
        real.assigned_user_name ? `, que lleva ${real.assigned_user_name}` : ", que no tiene comercial"
      }. Si procede, reasígnaselo.`,
      subject_type: real.entity === "lead" ? "lead" : "customer",
      subject_id: real.id,
      action_url: real.entity === "lead" ? `/leads/${real.id}` : `/clientes/${real.id}`,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "pedirTraspasoDuplicado") };
  }
}
