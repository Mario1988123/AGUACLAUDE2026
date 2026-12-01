import "server-only";

import { cache } from "react";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { asistenteActivo } from "./ajustes-servidor";
import { datosRecorridoCliente } from "./recorrido-datos";
import { pasoDeRecorrido, type PasoRecorrido } from "./recorrido";

/**
 * ¿Se pintan las entradas al asistente en esta petición? Una sola lectura de
 * `company_settings` por petición (`cache()` de React), con la sesión que ya
 * está memoizada. FALLA CERRADO: cualquier error → false → solo lo clásico.
 */
export const entradasAsistenteActivas: () => Promise<boolean> = cache(async () => {
  try {
    const session = await requireSession();
    return await asistenteActivo(createAdminClient(), session.company_id);
  } catch {
    return false;
  }
});

/**
 * Paso del recorrido de un cliente para «Seguir donde lo dejé». Solo se
 * llama con el asistente encendido. Lee con la RLS del usuario; ante error o
 * cliente no visible devuelve null (el enlace lleva al inicio y el propio
 * asistente recalcula el paso).
 */
export async function pasoParaSeguir(customerId: string): Promise<PasoRecorrido | null> {
  try {
    const datos = await datosRecorridoCliente(customerId);
    return datos ? pasoDeRecorrido(datos) : null;
  } catch (e) {
    console.error("[asistente] seguir:", e);
    return null;
  }
}
