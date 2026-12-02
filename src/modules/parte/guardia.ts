import "server-only";

import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { parteTecnicoDeEmpresa } from "@/modules/asistente/ajustes-servidor";

/**
 * Entrada al parte nuevo (/asistente/parte/*): exige las dos llaves de
 * servidor, «Visión apps = AS» y `extra.parte_tecnico === true` (sección 8.1).
 * Sin ellas redirige al parte clásico. FALLA CERRADO: un error de lectura
 * cuenta como apagado.
 */
export async function exigirParte(clasica: string) {
  const session = await requireSession();
  const activo = await parteTecnicoDeEmpresa(createAdminClient(), session.company_id);
  if (!activo) redirect(clasica as never);
  return session;
}
