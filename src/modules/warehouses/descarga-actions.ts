"use server";

import { z } from "zod";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { confirmarDescarga } from "./descarga-servidor";

const entrada = z.object({
  id: z.string().uuid(),
  almacen_id: z.string().uuid().nullish(),
});

/** La oficina confirma una descarga de retirada (al almacén del técnico o a otro). */
export async function confirmarDescargaSafeAction(
  input: unknown,
): Promise<{ ok: true; faltas: number; cambiado: boolean } | { ok: false; error: string }> {
  try {
    const p = entrada.safeParse(input);
    if (!p.success) return { ok: false, error: "Datos de la descarga no válidos" };
    const session = await requireSession();
    const r = await confirmarDescarga(session, p.data.id, p.data.almacen_id ?? null);
    return { ok: true, faltas: r.faltas, cambiado: r.cambiado };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
