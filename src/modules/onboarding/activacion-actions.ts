"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { leerActivacionEmpresa } from "./activacion-datos";
import { CLAVE_ACTIVACION_OCULTA } from "./activacion-logica";

/**
 * Oculta la lista de «Primeros pasos» del inicio. Solo el admin de la empresa
 * y solo cuando está completa (se vuelve a comprobar aquí, no se fía del cliente).
 */
export async function ocultarPrimerosPasosAction(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!session.roles.includes("company_admin")) return { ok: false, error: "Solo el administrador puede ocultarla" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const resumen = await leerActivacionEmpresa(session.company_id, admin);
    if (!resumen.completa) return { ok: false, error: "Solo se puede ocultar cuando estén todos los pasos hechos" };
    const ahora = new Date().toISOString();
    const { error } = await admin.from("company_onboarding_steps").upsert(
      {
        company_id: session.company_id,
        step_key: CLAVE_ACTIVACION_OCULTA,
        completed_at: ahora,
        completed_by: session.user_id,
        postponed_until: null,
        updated_at: ahora,
      },
      { onConflict: "company_id,step_key" },
    );
    if (error) return { ok: false, error: toActionError(error, "ocultarPrimerosPasos") };
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "ocultarPrimerosPasos") };
  }
}
