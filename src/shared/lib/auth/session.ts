import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { redirect } from "next/navigation";
import { cache } from "react";
import { motivoBloqueoEmpresa } from "@/shared/lib/empresas/estado";
import {
  decidirSegundoFactor,
  RUTA_SEGUNDO_FACTOR,
  RUTA_VERIFICAR_ACCESO,
} from "@/shared/lib/auth/segundo-factor";

export interface SessionClaims {
  user_id: string;
  email: string | null;
  is_superadmin: boolean;
  company_id: string | null;
  roles: string[];
  departments: string[];
  full_name: string | null;
  /** Si true, el usuario debe cambiar la contraseña ANTES de acceder a
   *  cualquier ruta privada. Lo usa enforcePasswordChange() en layouts. */
  must_change_password: boolean;
}

const DEV_AUTOLOGIN =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_LOCAL_AUTOLOGIN === "true";

const DEV_FAKE_SESSION: SessionClaims = {
  user_id: "00000000-0000-0000-0000-000000000001",
  email: "dev@local",
  is_superadmin: true,
  company_id: null,
  roles: ["superadmin"],
  departments: [],
  full_name: "Dev Superadmin (LOCAL)",
  must_change_password: false,
};

/**
 * Decodifica payload JWT sin verificar firma (Supabase ya la verificó al
 * emitirlo). Solo para leer custom claims.
 */
export function decodeJwt(token: string): Record<string, unknown> {
  try {
    const payload = token.split(".")[1];
    if (!payload) return {};
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(padded, "base64").toString("utf-8");
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Lee el usuario actual y devuelve los claims tipados.
 * Custom claims (is_superadmin, company_id, roles, departments) los pone el
 * Custom Access Token Hook en el JWT, así que hay que decodificar el
 * access_token para leerlos (NO viven en user.app_metadata).
 */
async function requireSessionUncached(): Promise<SessionClaims> {
  if (DEV_AUTOLOGIN) return DEV_FAKE_SESSION;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const accessToken = session?.access_token as string | undefined;
  const claims = accessToken ? decodeJwt(accessToken) : {};
  const meta = (user.app_metadata ?? {}) as Record<string, unknown>;

  const isSuperadmin = Boolean(claims.is_superadmin ?? meta.is_superadmin);

  // Segundo factor (auditoría 2026-12-03, I6): quien lo tiene activado entra
  // con código (aal2). Sin esto bastaría la contraseña para saltárselo.
  const decisionFactor = decidirSegundoFactor({
    factores: (user.factors ?? []) as Array<{ status?: string; factor_type?: string }>,
    aal: claims.aal,
    isSuperadmin,
    obligatorioSuperadmin: process.env.MFA_OBLIGATORIO_SUPERADMIN === "true",
  });
  if (decisionFactor === "verificar") redirect(RUTA_VERIFICAR_ACCESO as never);
  if (decisionFactor === "dar_de_alta") redirect(`${RUTA_SEGUNDO_FACTOR}?obligatorio=1` as never);
  const companyId =
    ((claims.company_id as string | undefined) ?? (meta.company_id as string | null)) ?? null;
  // Roles base: lo que traiga el JWT (lo pone el Custom Access Token Hook al
  // iniciar sesión). Más abajo los reconciliamos con la BD.
  let roles = (claims.roles as string[] | undefined) ?? (meta.roles as string[]) ?? [];
  const departments =
    (claims.departments as string[] | undefined) ?? (meta.departments as string[]) ?? [];

  // Lectura defensiva de must_change_password + status desde user_profiles. Si
  // la tabla no existe o falla, devolvemos valores neutros (no bloqueamos).
  let mustChangePassword = false;
  let profileStatus: string | null = null;
  let profileCompanyId: string | null = null;
  let companyStatus: string | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // Estado de la empresa (pausada / de baja) en paralelo con el perfil.
    const companyPromise =
      !isSuperadmin && companyId
        ? admin.from("companies").select("status").eq("id", companyId).maybeSingle()
        : Promise.resolve({ data: null });
    const [{ data }, { data: companyRow }] = await Promise.all([
      admin
        .from("user_profiles")
        .select("must_change_password, status, company_id")
        .eq("user_id", user.id)
        .maybeSingle(),
      companyPromise,
    ]);
    companyStatus = (companyRow as { status?: string | null } | null)?.status ?? null;
    mustChangePassword = Boolean(
      (data as { must_change_password?: boolean } | null)?.must_change_password,
    );
    profileStatus = (data as { status?: string | null } | null)?.status ?? null;
    profileCompanyId = (data as { company_id?: string | null } | null)?.company_id ?? null;

    // Superauditoría 2026-12-03 (I2): el hook del JWT ya no pone empresa ni
    // roles a un usuario desactivado o de una empresa pausada o de baja. Sin
    // empresa en el token, el estado de la empresa se mira por el perfil
    // para poder enseñar el motivo correcto.
    if (!isSuperadmin && !companyId && profileCompanyId) {
      const { data: filaEmpresa } = await admin
        .from("companies")
        .select("status")
        .eq("id", profileCompanyId)
        .maybeSingle();
      companyStatus = (filaEmpresa as { status?: string | null } | null)?.status ?? null;
    }

    // ROBUSTEZ DE ROLES: los roles viven en el JWT, que se "graba" al iniciar
    // sesión. Si a un usuario lo nombran admin (o le cambian roles) DESPUÉS de
    // loguearse, su token viejo no lo refleja y quedaría bloqueado ("Solo
    // admin") hasta cerrar sesión y volver a entrar. Releemos los roles ACTIVOS
    // de user_roles (la fuente de verdad) y, si los hay, mandan ellos. Así un
    // admin nunca queda sin permisos por un token caducado, y un rol revocado
    // deja de funcionar al instante. Defensivo: si la lectura falla, nos
    // quedamos con los del token. (Superadmin no usa user_roles.)
    if (!isSuperadmin && companyId) {
      const { data: roleRows } = await admin
        .from("user_roles")
        .select("role_key")
        .eq("user_id", user.id)
        .eq("company_id", companyId)
        .is("revoked_at", null);
      const dbRoles = ((roleRows ?? []) as Array<{ role_key: string | null }>)
        .map((r) => r.role_key)
        .filter((k): k is string => Boolean(k));
      if (dbRoles.length > 0) roles = dbRoles;
    }
  } catch {
    /* fail-soft */
  }

  // SEGURIDAD: si el usuario está suspendido o desactivado, NO debe acceder
  // aunque conserve sesión/JWT válido. Antes "Suspender" solo cambiaba el badge
  // y el ex-empleado seguía dentro hasta que el token caducaba. Superadmin y
  // 'invited' (onboarding) no se bloquean aquí.
  //
  // 2026-11-27: antes redirigía a /login?error=suspended, pero el middleware
  // manda a "/" a quien tiene sesión y abre /login → "/" → requireSession →
  // /login… en bucle. Ahora va a /acceso-bloqueado, que no pide sesión de
  // empresa y explica el motivo.
  if (
    !isSuperadmin &&
    (profileStatus === "suspended" || profileStatus === "inactive")
  ) {
    redirect("/acceso-bloqueado?motivo=usuario" as never);
  }

  // Empresa pausada o dada de baja: nadie de la empresa entra (el superadmin
  // sí). Si la lectura falló, companyStatus es null y no se bloquea.
  const motivoEmpresa = isSuperadmin ? null : motivoBloqueoEmpresa(companyStatus);
  if (motivoEmpresa) {
    redirect(`/acceso-bloqueado?motivo=${motivoEmpresa}` as never);
  }

  // Token emitido mientras el usuario o la empresa estaban bloqueados (sin
  // empresa en el JWT) y ya reactivados: se pide un token nuevo en vez de
  // esperar a que caduque. /renovar-sesion no vuelve aquí si el token nuevo
  // sigue sin empresa (lleva a /acceso-bloqueado?motivo=sesion).
  if (!isSuperadmin && !companyId && profileCompanyId) {
    redirect("/renovar-sesion" as never);
  }

  return {
    user_id: user.id,
    email: user.email ?? null,
    is_superadmin: isSuperadmin,
    company_id: companyId,
    roles,
    departments,
    full_name:
      (claims.full_name as string | null | undefined) ??
      (meta.full_name as string | null) ??
      null,
    must_change_password: mustChangePassword,
  };
}

/**
 * Sesión del usuario actual, memoizada POR PETICIÓN con `cache()` de React.
 *
 * Auditoría 2026-10-01 (I38): cada llamada hacía 4 viajes a Supabase
 * (getUser, getSession, user_profiles, user_roles) y una página como
 * /clientes/[id] encadena unos 25 helpers que la piden cada uno. `cache()`
 * deduplica dentro del mismo render de servidor / la misma server action;
 * entre peticiones no comparte nada (no hay riesgo de mezclar usuarios).
 *
 * Misma firma que antes: `requireSession(): Promise<SessionClaims>`.
 * El objeto devuelto es COMPARTIDO dentro de la petición: no lo mutes.
 */
export const requireSession: () => Promise<SessionClaims> = cache(requireSessionUncached);

/**
 * Si el usuario debe cambiar la contraseña, redirige a /restablecer-password.
 * Llamar al inicio de los layouts privados ((tenant), (super)).
 */
export function enforcePasswordChange(session: SessionClaims): void {
  if (session.must_change_password) {
    redirect("/restablecer-password?required=1");
  }
}

/** Comprueba si la sesión actual tiene cualquiera de los roles indicados. */
export function hasAnyRole(session: SessionClaims, roles: string[]): boolean {
  if (session.is_superadmin) return true;
  return session.roles.some((r) => roles.includes(r));
}
