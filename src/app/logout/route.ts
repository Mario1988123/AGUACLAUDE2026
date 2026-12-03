import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import {
  COOKIE_COMO,
  COOKIE_ORIGEN,
  OPCIONES_BORRAR_COOKIE_COMO,
  cerrarEntradaComoAlSalir,
} from "@/modules/superadmin/entrar-como";

export const dynamic = "force-dynamic";

/** La escribe registrarTokenDispositivoAction (push-actions.ts). */
const COOKIE_TOKEN_DISPOSITIVO = "hm_push_token";

/**
 * Logout SOLO por POST. Si exponemos GET, Next.js Link prefetch puede
 * desloguear automáticamente al renderizar el enlace de "Salir".
 */
export async function POST(request: Request) {
  const supabase = await createClient();

  // Quién sale (puede no haber sesión si ya había caducado).
  let userId: string | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any).auth.getUser();
    userId = data?.user?.id as string | undefined;
  } catch {
    /* fail-soft */
  }

  // «Entrar como» (I5, auditoría 2026-12-03): salir también cierra la entrada
  // y borra las cookies de vuelta a superadmin, para que quien inicie sesión
  // después en este navegador no pueda volver a la cuenta del superadmin.
  let habiaEntradaComo = false;
  try {
    habiaEntradaComo = await cerrarEntradaComoAlSalir(userId);
  } catch {
    habiaEntradaComo = true; // ante la duda, se borran igual
  }

  // App móvil: al cerrar sesión, este dispositivo deja de recibir los avisos
  // del usuario que se va. Nunca debe impedir el cierre de sesión.
  let habiaToken = false;
  try {
    const jar = await cookies();
    const token = jar.get(COOKIE_TOKEN_DISPOSITIVO)?.value;
    if (token) {
      habiaToken = true;
      if (userId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (createAdminClient() as any)
          .from("push_device_tokens")
          .delete()
          .eq("token", token)
          .eq("user_id", userId);
      }
    }
  } catch {
    /* fail-soft */
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (typeof (supabase as any).auth?.signOut === "function") {
    // Dentro de una entrada «como», solo se cierra la sesión de este navegador:
    // el cierre global echaría también al usuario real de sus dispositivos.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).auth.signOut(habiaEntradaComo ? { scope: "local" } : undefined);
  }
  const url = new URL("/login", request.url);
  const respuesta = NextResponse.redirect(url, { status: 303 });
  if (habiaToken) respuesta.cookies.delete(COOKIE_TOKEN_DISPOSITIVO);
  if (habiaEntradaComo) {
    respuesta.cookies.set(COOKIE_ORIGEN, "", OPCIONES_BORRAR_COOKIE_COMO);
    respuesta.cookies.set(COOKIE_COMO, "", OPCIONES_BORRAR_COOKIE_COMO);
  }
  return respuesta;
}

// GET responde 405 para evitar logout por prefetch
export async function GET() {
  return new NextResponse("Use POST", { status: 405, headers: { Allow: "POST" } });
}
