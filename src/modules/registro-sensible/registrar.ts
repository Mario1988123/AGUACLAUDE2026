import "server-only";

import { headers } from "next/headers";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { detalleSeguro, ipDeCabeceras, type AccionSensible } from "./logica";

/**
 * Apunta una acción sensible (G6, 2026-12-04) en `registro_acciones_sensibles`
 * con la IP y el navegador de la petición actual. Solo desde el servidor y
 * DESPUÉS de comprobar permisos. Fail-soft: si la tabla aún no existe o falla
 * el insert, no bloquea la acción (queda en el log del servidor).
 */
export async function registrarAccionSensible(entrada: {
  companyId: string | null;
  userId: string;
  accion: AccionSensible;
  detalle?: Record<string, unknown>;
}): Promise<void> {
  try {
    let ip: string | null = null;
    let userAgent: string | null = null;
    try {
      const cab = await headers();
      ip = ipDeCabeceras(cab.get("x-forwarded-for"), cab.get("x-real-ip"));
      userAgent = cab.get("user-agent")?.slice(0, 300) ?? null;
    } catch {
      /* fuera de una petición (no debería pasar): sin IP */
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { error } = await admin.from("registro_acciones_sensibles").insert({
      company_id: entrada.companyId,
      user_id: entrada.userId,
      accion: entrada.accion,
      detalle: detalleSeguro(entrada.detalle),
      ip,
      user_agent: userAgent,
    });
    if (error) console.error("[registro-sensible]", entrada.accion, error.message);
  } catch (e) {
    console.error("[registro-sensible]", entrada.accion, e instanceof Error ? e.message : e);
  }
}
