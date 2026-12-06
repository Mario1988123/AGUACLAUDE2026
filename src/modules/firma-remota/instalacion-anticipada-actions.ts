"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { puedeConfirmarInstalacionAnticipada } from "./instalacion-anticipada";
import { datosInstalacionAnticipada, registrarConfirmacionAnticipada } from "./instalacion-anticipada-servidor";

/**
 * Admin/director confirma que el cliente de un contrato firmado a distancia
 * ha pedido expresamente que se instale dentro del plazo de desistimiento
 * (queda como evento en la pista de la firma). Escritura con el cliente admin
 * tras comprobar el rol y siempre con company_id.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const schema = z.object({
  contract_id: z.string().uuid(),
  /** La casilla «El cliente lo ha pedido expresamente» marcada en pantalla. */
  pedido_expresamente: z.literal(true),
  motivo: z.string().max(500).optional(),
});

export async function confirmarInstalacionAnticipadaAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeConfirmarInstalacionAnticipada(session)) {
      return { ok: false, error: "Solo administración o dirección pueden confirmarlo." };
    }
    const parsed = parseOrFriendly(schema, input, "Confirmar instalación anticipada");
    const admin = createAdminClient() as Admin;
    const { data: ct, error } = await admin
      .from("contracts")
      .select("id")
      .eq("id", parsed.contract_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!ct) return { ok: false, error: "Contrato no encontrado" };
    const datos = await datosInstalacionAnticipada(admin, session.company_id, parsed.contract_id);
    if (!datos.sobreId) return { ok: false, error: "Este contrato no se firmó a distancia." };
    if (datos.solicitada) return { ok: false, error: "El cliente ya lo pidió al firmar: no hace falta confirmarlo." };
    if (datos.confirmada) return { ok: true };
    await registrarConfirmacionAnticipada(admin, {
      companyId: session.company_id,
      sobreId: datos.sobreId,
      userId: session.user_id,
      contractId: parsed.contract_id,
      motivo: parsed.motivo?.trim() || null,
    });
    revalidatePath(`/contratos/${parsed.contract_id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
