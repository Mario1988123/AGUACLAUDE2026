import "server-only";

// Sin "use server" (auditoría 2026-12-03, M6): no es una acción que se llame
// desde el navegador. Solo la usa el cierre de instalación del servidor
// (completeInstallation), después de su compare-and-set del estado.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { aplicarCierreRetirada, registrarResultadoCierre } from "./retirada-nucleo";

/**
 * Cuando se completa una installation kind='uninstall', el flujo normal de
 * cierre (completeInstallation) llama aquí: devuelve el stock al almacén
 * destino y da de baja los equipos. El cuerpo vive en `aplicarCierreRetirada`
 * (retirada-nucleo.ts), compartido con la retirada manual. Limita a la
 * empresa de la sesión.
 */
export async function processUninstallCompletion(
  installationId: string,
  opciones?: {
    /** Cierre del parte del técnico: almacén donde dice que descarga (2026-12-03). */
    descarga?: { almacen_elegido_id: string | null } | null;
  },
): Promise<{ moved: number; deactivated: number }> {
  const session = await requireSession();
  if (!session.company_id) return { moved: 0, deactivated: 0 };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const res = await aplicarCierreRetirada(admin, session.company_id, installationId, {
    actor_user_id: session.user_id,
    descarga: opciones?.descarga ?? null,
  });
  await registrarResultadoCierre(admin, session.company_id, installationId, res, session.user_id);
  return { moved: res.moved, deactivated: res.deactivated };
}
