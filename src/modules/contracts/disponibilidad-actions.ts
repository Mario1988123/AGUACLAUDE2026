"use server";

// Guardar la disponibilidad del cliente en un contrato (contracts.disponibilidad).
// Acción NUEVA y aditiva (fase 12 del asistente de venta, sección 17.1): no
// toca saveInstallPreferenceAction ni ninguna acción clásica.

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { disponibilidadSchema } from "@/modules/free-trials/disponibilidad";
import {
  AVISO_COLUMNA_QUE_FALTA,
  esColumnaQueFalta,
  puedeEditarDisponibilidadContrato,
} from "./disponibilidad-contrato";

export type ResultadoDisponibilidadContrato =
  | { ok: true }
  | { ok: false; error: string; columnaQueFalta?: boolean };

/**
 * Guarda (o borra, con null) la disponibilidad del contrato. Es una
 * preferencia: no cambia nada de la instalación ni de la agenda.
 *
 * Acceso: el contrato tiene que verse con la RLS del usuario y estar en su
 * alcance (como la ficha); firmado, solo admin o dirección comercial/técnica.
 * Escribe con el cliente admin (la política de UPDATE de contracts no deja
 * tocar contratos firmados), siempre filtrando por company_id.
 */
export async function guardarDisponibilidadContratoSafeAction(
  contractId: string,
  disponibilidad: unknown,
): Promise<ResultadoDisponibilidadContrato> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    const id = z.string().uuid().parse(contractId);
    const valor =
      disponibilidad == null
        ? null
        : parseOrFriendly(disponibilidadSchema, disponibilidad, "Disponibilidad");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data, error } = await db
      .from("contracts")
      .select("id, status, created_by, assigned_user_id")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const c = data as { status: string; created_by: string | null; assigned_user_id: string | null } | null;
    if (!c) return { ok: false, error: "No se encontró el contrato o no tienes acceso a él." };

    // Mismo alcance que la ficha del contrato (nivel 2/3: los suyos).
    const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
    const visibles = await resolveVisibleUserIds(session);
    if (visibles !== null) {
      const enAlcance =
        (c.created_by && visibles.includes(c.created_by)) ||
        (c.assigned_user_id && visibles.includes(c.assigned_user_id));
      if (!enAlcance) return { ok: false, error: "No se encontró el contrato o no tienes acceso a él." };
    }

    if (
      !puedeEditarDisponibilidadContrato({
        status: c.status,
        roles: session.roles,
        is_superadmin: session.is_superadmin,
      })
    ) {
      return { ok: false, error: "No tienes permiso para cambiar la disponibilidad de este contrato." };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const r = await admin
      .from("contracts")
      .update({ disponibilidad: valor })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .select("id");
    const mensaje = (r.error as { message?: string } | null)?.message ?? null;
    if (mensaje) {
      if (esColumnaQueFalta(mensaje)) {
        return { ok: false, error: AVISO_COLUMNA_QUE_FALTA, columnaQueFalta: true };
      }
      throw new Error(mensaje);
    }
    if (!r.data?.length) return { ok: false, error: "No se pudo guardar la disponibilidad." };

    revalidatePath(`/contratos/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "guardarDisponibilidadContrato") };
  }
}
