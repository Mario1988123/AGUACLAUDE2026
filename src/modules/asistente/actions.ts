"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { esVisionApps, extraConVisionApps } from "./ajustes";

/**
 * Cambia la «Visión apps» de la empresa (Configuración → Visión apps).
 * Solo el admin de la empresa (o superadmin). Lee, fusiona y escribe `extra`
 * para no pisar otras claves, como hace config/notificaciones/actions.ts.
 */
export async function setVisionAppsSafeAction(
  vision: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (!esVisionApps(vision)) throw new Error("Opción no válida.");
    const session = await requireSession();
    if (!session.is_superadmin && !session.roles.includes("company_admin")) {
      throw new Error("Solo el administrador de la empresa puede cambiar este ajuste.");
    }
    const companyId = session.company_id;
    if (!companyId) throw new Error("Sin empresa");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = (await createClient()) as any;
    const { data: existing, error: errLeer } = await supabase
      .from("company_settings")
      .select("extra")
      .eq("company_id", companyId)
      .maybeSingle();
    if (errLeer) throw new Error(errLeer.message);

    const newExtra = extraConVisionApps(existing?.extra, vision);
    // .select() para enterarnos si RLS no dejó escribir (devolvería 0 filas sin error).
    const { data: escritas, error } = existing
      ? await supabase
          .from("company_settings")
          .update({ extra: newExtra })
          .eq("company_id", companyId)
          .select("company_id")
      : await supabase
          .from("company_settings")
          .insert({ company_id: companyId, extra: newExtra })
          .select("company_id");
    if (error) throw new Error(error.message);
    if (!escritas || escritas.length === 0) throw new Error("No se pudo guardar el ajuste.");

    revalidatePath("/configuracion/vision-apps");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
