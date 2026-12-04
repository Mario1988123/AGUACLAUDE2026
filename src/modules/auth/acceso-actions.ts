"use server";

import { cookies } from "next/headers";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { COOKIE_COMO } from "@/modules/superadmin/entrar-como";
import { INTERVALO_ACCESO_MS } from "./acceso-logica";

/**
 * Apunta el último acceso del usuario de la sesión (E2, 2026-12-04).
 *
 * `user_profiles` ya no admite UPDATE de authenticated (salvo onboarding), así
 * que escribe el servidor con el cliente admin, SOLO en la fila del usuario de
 * la sesión (verificada con getUser, no con lo que mande el navegador). No
 * recibe parámetros. Cuando el superadmin está «Entrando como» otro usuario no
 * se apunta (falsearía la adopción de ese usuario).
 *
 * La condición `last_login_at < hace 1 h` va en la propia consulta: aunque el
 * navegador lo llame muchas veces, como mucho escribe una vez por hora.
 */
export async function registrarAccesoAction(): Promise<void> {
  try {
    const almacen = await cookies();
    if (almacen.get(COOKIE_COMO)?.value) return;
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    const userId = data.user?.id;
    if (!userId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const ahora = new Date();
    const limite = new Date(ahora.getTime() - INTERVALO_ACCESO_MS).toISOString();
    await admin
      .from("user_profiles")
      .update({ last_login_at: ahora.toISOString() })
      .eq("user_id", userId)
      .or(`last_login_at.is.null,last_login_at.lt.${limite}`);
  } catch (e) {
    console.error("[registrar-acceso]", e instanceof Error ? e.message : e);
  }
}

/** Al iniciar sesión: siempre (sin esperar a la hora). */
export async function registrarInicioSesionAction(): Promise<void> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    const userId = data.user?.id;
    if (!userId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    await admin.from("user_profiles").update({ last_login_at: new Date().toISOString() }).eq("user_id", userId);
  } catch (e) {
    console.error("[registrar-inicio-sesion]", e instanceof Error ? e.message : e);
  }
}
