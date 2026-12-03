"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient as createServerClient } from "@/shared/lib/supabase/server";
import { publicEnv } from "@/shared/lib/env";
import { checkRate } from "@/shared/lib/rate-limit";
import { authErrorEs, MIN_PASSWORD_LENGTH } from "@/shared/lib/auth/auth-error-es";
import { toActionError } from "@/shared/lib/actions/safe-error";

/**
 * Marca al usuario actual como ya-cambió-contraseña: pone
 * user_profiles.must_change_password = false. Se llama desde la
 * página /restablecer-password tras un updateUser exitoso para que el
 * próximo requireSession() ya no fuerce el redirect.
 */
export async function markPasswordChangedAction(): Promise<void> {
  const session = await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Solo promover "invited" → "active". Antes esto ponía status='active'
  // SIEMPRE, así que un usuario suspended/inactive que cambiaba su contraseña
  // se reactivaba solo.
  const { data: prof } = await admin
    .from("user_profiles")
    .select("status")
    .eq("user_id", session.user_id)
    .maybeSingle();
  const curStatus = (prof as { status?: string | null } | null)?.status ?? null;

  const update: Record<string, unknown> = {
    must_change_password: false,
    activated_at: new Date().toISOString(),
  };
  if (curStatus === "invited") update.status = "active";

  const { error } = await admin
    .from("user_profiles")
    .update(update)
    .eq("user_id", session.user_id);
  if (error) {
    console.error("[markPasswordChanged] update failed:", error.message);
    throw new Error(`No se pudo marcar contraseña cambiada: ${error.message}`);
  }
  revalidatePath("/", "layout");
}

/**
 * Cambio de contraseña desde Mi perfil, pidiendo la ACTUAL (auditoría
 * 2026-12-03, I6). Con solo una sesión robada ya no se puede cambiar la
 * contraseña y dejar fuera al dueño de la cuenta.
 *
 * La actual se comprueba con un inicio de sesión aparte (cliente sin cookies)
 * que se cierra al momento; el cambio lo hace el admin client sobre el propio
 * usuario de la sesión. Después se cierran las demás sesiones abiertas.
 */
export async function cambiarContrasenaAction(input: {
  actual: string;
  nueva: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.email) return { ok: false, error: "Tu cuenta no tiene correo" };
    if (!checkRate(`cambiar_contrasena:${session.user_id}`, 5, 15 * 60_000)) {
      return { ok: false, error: "Demasiados intentos. Espera unos minutos." };
    }
    const actual = String(input?.actual ?? "");
    const nueva = String(input?.nueva ?? "");
    if (!actual) return { ok: false, error: "Escribe tu contraseña actual" };
    if (nueva.length < MIN_PASSWORD_LENGTH) {
      return { ok: false, error: `La contraseña nueva debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres` };
    }
    if (nueva === actual) return { ok: false, error: "La contraseña nueva es igual que la actual" };

    const prueba = createSupabaseClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: entrada, error: errEntrada } = await prueba.auth.signInWithPassword({
      email: session.email,
      password: actual,
    });
    if (errEntrada || entrada.user?.id !== session.user_id) {
      return { ok: false, error: "La contraseña actual no es correcta" };
    }
    // Cierra la sesión de comprobación (solo esa).
    await prueba.auth.signOut({ scope: "local" }).catch(() => undefined);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { error } = await admin.auth.admin.updateUserById(session.user_id, { password: nueva });
    if (error) return { ok: false, error: authErrorEs(error.message) };

    // Las demás sesiones (otro móvil, un ordenador olvidado) se cierran.
    try {
      const propio = await createServerClient();
      await propio.auth.signOut({ scope: "others" });
    } catch {
      /* no bloquea: la contraseña ya está cambiada */
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
