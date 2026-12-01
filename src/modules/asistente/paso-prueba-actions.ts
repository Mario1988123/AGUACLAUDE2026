"use server";

import { upsertAddressSafeAction } from "@/modules/addresses/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import type { EntradaDireccion } from "./paso-datos";

export type ResultadoDireccionPrueba = { ok: true; id: string } | { ok: false; error: string };

/**
 * Paso «Dónde» de la prueba (fase 10): guarda la dirección de instalación
 * nueva del lead o del cliente con `upsertAddressSafeAction` (la de
 * siempre: comprueba empresa, lead/cliente y geocodifica) y devuelve su id,
 * que esa acción no devuelve: se busca la fila que no estaba antes.
 * Pasa a ser la principal (decisión de Mario, 01-12), como al marcar
 * «principal» en el formulario clásico.
 */
export async function guardarDireccionPruebaAction(
  dueno: { tipo: "lead" | "customer"; id: string },
  entrada: EntradaDireccion,
): Promise<ResultadoDireccionPrueba> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // Misma barrera que la ruta: con «Visión apps = Por defecto» no se usa.
    if (!(await asistenteActivo(admin, session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa" };
    }

    const columna = dueno.tipo === "customer" ? "customer_id" : "lead_id";
    const idsDelDueno = async (): Promise<string[]> => {
      const { data, error } = await admin
        .from("addresses")
        .select("id")
        .eq("company_id", session.company_id)
        .eq(columna, dueno.id)
        .is("deleted_at", null);
      if (error) throw error;
      return ((data ?? []) as Array<{ id: string }>).map((d) => d.id);
    };

    const antes = new Set(await idsDelDueno());
    const { id: _sinId, ...sinId } = entrada;
    void _sinId;
    const r = await upsertAddressSafeAction({
      ...sinId,
      [columna]: dueno.id,
      is_primary: true,
    });
    if (!r.ok) return { ok: false, error: r.error };

    const nueva = (await idsDelDueno()).find((id) => !antes.has(id));
    if (!nueva) {
      return { ok: false, error: "La dirección se guardó pero no se pudo recuperar. Recarga la página y elígela." };
    }
    return { ok: true, id: nueva };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
