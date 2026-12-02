"use server";

import {
  createProposalReturningIdAction,
  updateProposalSinRedirigirSafeAction,
} from "@/modules/proposals/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo, multiDireccionDeEmpresa } from "./ajustes-servidor";
import { lineasParaGuardar } from "./direcciones-entrega";

export type EntradaPaso2 = {
  customerId: string;
  /** null = no hay propuesta todavía: se crea en borrador. */
  proposalId: string | null;
  /** El objeto de `entradaPropuesta` (paso-tarifas.ts). */
  propuesta: Record<string, unknown>;
};

export type ResultadoPaso2 =
  | { ok: true; proposal_id: string; status: string }
  | { ok: false; error: string; proposal_id: string | null };

/** Estados que el asistente puede editar (sin pasar por encima de la aprobación). */
const EDITABLES = ["draft", "active", "sent"];

/**
 * Guarda el paso 2 al pulsar «Siguiente» con las acciones de siempre:
 * `createProposalReturningIdAction` (propuesta nueva, queda en `draft` o en
 * `pending_approval` si algún precio cae bajo el mínimo autorizado) o
 * `updateProposalSinRedirigirSafeAction` (la misma edición que el formulario
 * clásico, sin redirigir). Las dos conservan sus comprobaciones (empresa,
 * suelos de precio, packs, Horeca sin mantenimiento, referencia P-AAAA-NNNN).
 *
 * Devuelve el estado con que quedó: si pasa a `pending_approval`, el paso se
 * enseña en solo lectura con «Esperando aprobación».
 */
export async function guardarPaso2AsistenteAction(e: EntradaPaso2): Promise<ResultadoPaso2> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa", proposal_id: e.proposalId };
    if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa", proposal_id: e.proposalId };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const entrada: Record<string, unknown> = {
      ...e.propuesta,
      customer_id: e.customerId,
      lead_id: undefined,
      auto_accept: false,
    };
    // Fase 14: sin el interruptor `multi_direccion` (falla cerrado) ninguna
    // línea lleva dirección, venga lo que venga del navegador.
    if (Array.isArray(entrada.items)) {
      const multi = await multiDireccionDeEmpresa(createAdminClient(), session.company_id);
      entrada.items = lineasParaGuardar(entrada.items as Array<Record<string, unknown>>, multi);
      // B.3.7: con el interruptor, el asistente manda la dirección de cada
      // línea (sin clave = la principal); sin él, se conservan las que hubiera.
      if (multi) entrada.direcciones_gestionadas = true;
    }

    let proposalId = e.proposalId;
    if (proposalId) {
      // Con la RLS del usuario: tiene que verla, ser de este cliente y seguir editable.
      const { data: actual, error } = await db
        .from("proposals")
        .select("id, status, customer_id")
        .eq("id", proposalId)
        .eq("company_id", session.company_id)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) return { ok: false, error: error.message, proposal_id: proposalId };
      const fila = actual as { status: string; customer_id: string | null } | null;
      if (!fila || fila.customer_id !== e.customerId) {
        return { ok: false, error: "No se encontró la propuesta de este cliente.", proposal_id: proposalId };
      }
      if (!EDITABLES.includes(fila.status)) {
        return {
          ok: false,
          error:
            fila.status === "pending_approval"
              ? "La propuesta está esperando aprobación: no se puede cambiar hasta que la apruebe un responsable."
              : "La propuesta ya no se puede editar.",
          proposal_id: proposalId,
        };
      }
      const r = await updateProposalSinRedirigirSafeAction(proposalId, entrada);
      if (!r.ok) return { ok: false, error: r.error, proposal_id: proposalId };
    } else {
      const r = await createProposalReturningIdAction(entrada);
      if (!r.ok) return { ok: false, error: r.error, proposal_id: null };
      proposalId = r.proposal_id;
    }

    // Estado con el que quedó (draft o pending_approval). Admin + empresa:
    // la fila recién escrita podría no verse aún por ámbito.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: fila } = await (createAdminClient() as any)
      .from("proposals")
      .select("status")
      .eq("id", proposalId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    return { ok: true, proposal_id: proposalId!, status: (fila as { status: string } | null)?.status ?? "draft" };
  } catch (err) {
    return { ok: false, error: toActionError(err, "guardarPaso2Asistente"), proposal_id: e.proposalId };
  }
}
