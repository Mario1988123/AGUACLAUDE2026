import { NextResponse } from "next/server";
import { createClient } from "@/shared/lib/supabase/server";
import { decodeJwt } from "@/shared/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Pide a Supabase un token nuevo para la sesión actual y vuelve al inicio.
 *
 * Superauditoría 2026-12-03 (I2): el hook del JWT no pone empresa ni roles a
 * un usuario desactivado o de una empresa pausada o de baja. Si se reactiva
 * mientras tenía la sesión abierta, su token sigue sin empresa hasta que
 * caduque (1 h); `requireSession()` lo detecta y lo manda aquí.
 *
 * No hace nada más que renovar: si el token nuevo sigue sin empresa (el
 * bloqueo continúa o el hook falló), lleva a /acceso-bloqueado y no vuelve a
 * requireSession, así que no puede quedarse en bucle.
 */
export async function GET(request: Request) {
  const origen = new URL(request.url).origin;
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).auth.refreshSession();
  const token = data?.session?.access_token as string | undefined;
  if (error || !token) {
    return NextResponse.redirect(new URL("/login", origen));
  }
  const claims = decodeJwt(token);
  if (claims.company_id || claims.is_superadmin) {
    return NextResponse.redirect(new URL("/", origen));
  }
  return NextResponse.redirect(new URL("/acceso-bloqueado?motivo=sesion", origen));
}
