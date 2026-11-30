"use server";

import { createLeadAction } from "@/modules/leads/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import {
  camposFormularioLead,
  idLeadDeRedireccion,
  type DatosLeadCorto,
  type ResumenLead,
} from "./lead-corto";
import { leerResumenLead } from "./lead-corto-datos";

/**
 * Crea un lead desde el asistente AS llamando a la acción CLÁSICA
 * `createLeadAction` con el mismo FormData que el alta clásica. Así el lead
 * queda igual en BD y conserva todos sus efectos: límite de altas, aviso de
 * duplicado, comprobación del origen propio, comercial asignado, evento
 * `lead.created`, aviso a los responsables y puntos de telemarketing.
 *
 * `createLeadAction` termina con `redirect('/leads/<id>…')`: aquí se captura
 * esa redirección para sacar el id y seguir en la pantalla del asistente, sin
 * tocar la acción clásica. Cualquier otra excepción se devuelve como texto.
 */
export async function crearLeadAsistenteAction(
  datos: DatosLeadCorto,
): Promise<
  | { ok: true; lead: ResumenLead | null; lead_id: string }
  | { ok: false; error: string }
> {
  let session;
  try {
    session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    // Misma barrera que la ruta: con «Visión apps = Por defecto» no se usa.
    if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa" };
    }
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }

  const fd = new FormData();
  for (const [k, v] of Object.entries(camposFormularioLead(datos))) fd.set(k, v);

  let leadId: string | null = null;
  try {
    const res = await createLeadAction(fd);
    // Solo vuelve sin redirigir con {ok:false} (duplicado u origen no válido).
    if (res && res.ok === false) return { ok: false, error: res.error };
    return { ok: false, error: "No se pudo confirmar el alta del lead" };
  } catch (e) {
    leadId = idLeadDeRedireccion((e as { digest?: unknown } | null)?.digest);
    if (!leadId) return { ok: false, error: toActionErrorSinRelanzar(e) };
  }

  let lead: ResumenLead | null = null;
  try {
    lead = await leerResumenLead(await createClient(), session.company_id, leadId);
  } catch {
    lead = null; // el lead ya existe: la pantalla pinta lo tecleado
  }
  return { ok: true, lead, lead_id: leadId };
}

/**
 * `toActionError` relanza las redirecciones de Next. Aquí una redirección que
 * no lleva a la ficha de un lead no debe sacar al usuario del asistente.
 */
function toActionErrorSinRelanzar(e: unknown): string {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) {
    return "No se pudo confirmar el alta del lead. Búscalo en Leads antes de repetirlo.";
  }
  return toActionError(e);
}
