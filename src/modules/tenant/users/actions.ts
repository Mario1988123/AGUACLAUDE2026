"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { ROLE_KEYS, userInviteSchema, type RoleKey } from "./schemas";
import type { TenantUser } from "./types";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { generateTempPassword } from "@/shared/lib/auth/temp-password";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  CLAVE_ALTA_EMPRESA,
  EMAIL_EN_USO,
  buscarUsuarioAuthPorEmail,
  decidirAltaConEmail,
  describirUsuarioExistente,
  esErrorEmailYaRegistrado,
  exigirUsuarioGestionable,
} from "./guarda-usuarios";

async function ensureCompanyAdmin() {
  const session = await requireSession();
  if (session.is_superadmin) return session;
  if (!session.company_id) throw new Error("Usuario sin empresa");
  if (!session.roles.includes("company_admin")) throw new Error("Solo admin");
  return session;
}

export async function listTenantUsers(): Promise<TenantUser[]> {
  const session = await ensureCompanyAdmin();
  const supabase = await createClient();

  const { data: profiles, error } = await supabase
    .from("user_profiles")
    .select("user_id, full_name, phone, job_title, status, last_login_at, created_at")
    .eq("company_id", session.company_id!)
    .order("created_at", { ascending: false });

  if (error) throw error;

  const profileList = (profiles ?? []) as Array<{
    user_id: string;
    full_name: string;
    phone: string | null;
    job_title: string | null;
    status: TenantUser["status"];
    last_login_at: string | null;
    created_at: string;
  }>;

  if (profileList.length === 0) return [];

  const ids = profileList.map((p) => p.user_id);

  const { data: rolesData } = await supabase
    .from("user_roles")
    .select("user_id, role_key")
    .eq("company_id", session.company_id!)
    .is("revoked_at", null)
    .in("user_id", ids);

  const rolesByUser = new Map<string, RoleKey[]>();
  for (const r of (rolesData ?? []) as { user_id: string; role_key: RoleKey }[]) {
    const arr = rolesByUser.get(r.user_id) ?? [];
    arr.push(r.role_key);
    rolesByUser.set(r.user_id, arr);
  }

  // Email viene de auth.users — necesitamos admin para leer
  const admin = createAdminClient();
  const { data: { users: authUsers } } = await admin.auth.admin.listUsers({ perPage: 200 });
  const emailById = new Map(authUsers.map((u) => [u.id, u.email ?? null]));

  return profileList.map((p) => ({
    user_id: p.user_id,
    email: emailById.get(p.user_id) ?? null,
    full_name: p.full_name,
    phone: p.phone,
    job_title: p.job_title,
    status: p.status,
    roles: rolesByUser.get(p.user_id) ?? [],
    last_login_at: p.last_login_at,
    created_at: p.created_at,
  }));
}

/**
 * Crea un usuario interno (comercial, instalador, director, etc.) con
 * contraseña temporal de 16 chars. ANTES usaba inviteUserByEmail() que
 * solo manda email — el usuario nunca tenía password y al intentar
 * loguearse veía "Invalid login credentials".
 *
 * Ahora replica el flujo del superadmin:
 *  1. Crea user en auth.users con password + email_confirm=true.
 *  2. Inserta user_profiles con must_change_password=true.
 *  3. Asigna roles.
 *  4. Devuelve { email, temp_password } al cliente para que el admin
 *     se la copie y se la pase al nuevo usuario. Al hacer login el
 *     guard enforcePasswordChange lo redirige a /restablecer-password
 *     para que la cambie por una real.
 */
export async function inviteUserAction(
  formData: FormData,
): Promise<{ email: string; temp_password: string }> {
  const session = await ensureCompanyAdmin();
  const raw = {
    email: formData.get("email"),
    full_name: formData.get("full_name"),
    phone: formData.get("phone") ?? "",
    job_title: formData.get("job_title") ?? "",
    roles: formData.getAll("roles"),
  };
  const parsed = parseOrFriendly(userInviteSchema, raw, "Invitar usuario");
  if (!session.company_id) throw new Error("Usuario sin empresa");

  // (Antes aquí había una validación "1 admin por empresa" — decisión 1.12.
  //  Revertida 2026-06-02: ahora una empresa puede tener N company_admin.
  //  Ver migración 20260602100000_allow_multiple_company_admins.sql)

  // Validar límite de usuarios
  const supabase = await createClient();
  const [{ count: currentUsers }, { data: company }] = await Promise.all([
    supabase
      .from("user_profiles")
      .select("user_id", { count: "exact", head: true })
      .eq("company_id", session.company_id!),
    supabase
      .from("companies")
      .select("max_users")
      .eq("id", session.company_id!)
      .single(),
  ]);
  const maxUsers = (company as { max_users: number } | null)?.max_users ?? 0;
  if ((currentUsers ?? 0) >= maxUsers) {
    throw new Error(`Has alcanzado el límite de ${maxUsers} usuarios`);
  }

  const admin = createAdminClient();
  const tempPassword = generateTempPassword();

  // ¿El correo ya existe en Auth? (C1, auditoría 2026-12-03) Antes, si la
  // cuenta no tenía perfil se «recuperaba» siempre: contraseña nueva y perfil
  // en esta empresa, fuera de quien fuera. Ahora solo se recupera un alta a
  // medias de esta misma empresa que nunca ha entrado (o si invita el
  // superadmin); cualquier otra cuenta no se toca y el error es genérico.
  const encontrado = await buscarUsuarioAuthPorEmail(admin, parsed.email);
  const existente = encontrado ? await describirUsuarioExistente(admin, encontrado) : null;
  const decision = decidirAltaConEmail(session, existente);
  if (decision.accion === "rechazar") throw new Error(decision.error);

  let newUserId: string;
  let isRecovering = false;
  if (decision.accion === "recuperar") {
    const { error: updErr } = await admin.auth.admin.updateUserById(decision.userId, {
      password: tempPassword,
      email_confirm: true,
      user_metadata: { full_name: parsed.full_name },
    });
    if (updErr) {
      console.error("[inviteUser] updateUserById failed:", updErr.message);
      throw new Error("No se ha podido dar de alta al usuario");
    }
    newUserId = decision.userId;
    isRecovering = true;
  } else {
    // Crear user con password — email_confirm: true para que pueda hacer
    // login inmediatamente sin paso de confirmación de email. La empresa que
    // da el alta queda en app_metadata (solo la escribe el servidor) para
    // poder reconocer después un alta a medias de esta misma empresa.
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: parsed.email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: { full_name: parsed.full_name },
      app_metadata: { [CLAVE_ALTA_EMPRESA]: session.company_id },
    });
    if (createError) {
      console.error("[inviteUser] createUser failed:", createError.message);
      if (esErrorEmailYaRegistrado(createError)) throw new Error(EMAIL_EN_USO);
      throw new Error("No se ha podido dar de alta al usuario");
    }
    newUserId = created.user.id;
  }

  // Crear user_profile (upsert por si quedó residuo huérfano)
  const { error: profileError } = await admin.from("user_profiles").upsert(
    {
      user_id: newUserId,
      company_id: session.company_id!,
      full_name: parsed.full_name,
      phone: parsed.phone || null,
      job_title: parsed.job_title || null,
      status: "invited",
      must_change_password: true,
      invited_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (profileError) {
    console.error("[inviteUser] profile upsert failed:", profileError.message);
    // Rollback del auth user solo si lo creamos en este flow (no en
    // recovery, porque podría borrar un usuario válido).
    if (!isRecovering) {
      try {
        await admin.auth.admin.deleteUser(newUserId);
      } catch {
        /* fail-soft */
      }
    }
    throw new Error(profileError.message);
  }

  // Asignar roles
  const { error: rolesError } = await admin.from("user_roles").insert(
    parsed.roles.map((role_key) => ({
      user_id: newUserId,
      company_id: session.company_id!,
      role_key,
      assigned_by: session.user_id,
    })),
  );
  if (rolesError) {
    console.error("[inviteUser] roles insert failed:", rolesError.message);
    throw new Error(rolesError.message);
  }

  revalidatePath("/configuracion/usuarios");
  return { email: parsed.email, temp_password: tempPassword };
}

/** Duración del bloqueo en Auth de un usuario desactivado (unos 100 años). */
const BLOQUEO_AUTH_INDEFINIDO = "876000h";

export async function setUserStatus(userId: string, status: "active" | "inactive" | "suspended") {
  const session = await ensureCompanyAdmin();
  if (!["active", "inactive", "suspended"].includes(status)) throw new Error("Estado no válido");
  const admin = createAdminClient();
  // C1: el destino tiene que ser de MI empresa y no un superadmin ni del portal.
  const { companyId } = await exigirUsuarioGestionable(admin, session, userId);
  const { error } = await admin
    .from("user_profiles")
    .update({ status })
    .eq("user_id", userId)
    .eq("company_id", companyId);
  if (error) throw error;

  // Superauditoría 2026-12-03 (I2): el bloqueo también en Supabase Auth. Un
  // usuario bloqueado no puede iniciar sesión ni renovar la que tiene, así que
  // su token actual deja de valer cuando caduca (1 h como mucho); además, el
  // hook del JWT ya no le pone empresa ni roles. Al reactivarlo se quita el
  // bloqueo (como hace el portal en acceso-actions.ts). Si Auth falla, el
  // estado ya está guardado y el hook lo aplica igualmente: solo se registra.
  const { error: errBloqueo } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: status === "active" ? "none" : BLOQUEO_AUTH_INDEFINIDO,
  });
  if (errBloqueo) {
    console.error("[setUserStatus] bloqueo en Auth falló:", errBloqueo.message);
  }
  revalidatePath("/configuracion/usuarios");
}

/**
 * Resetea la contraseña de un usuario interno: genera nueva temp password,
 * la pone en auth.users y marca user_profiles.must_change_password=true
 * para que la cambie en su próximo login. Devuelve la temp password al
 * admin para que la copie y se la pase al usuario.
 *
 * Solo company_admin (o superadmin), y solo para usuarios de su misma
 * empresa.
 */
export async function resetUserPasswordAction(
  userId: string,
): Promise<{ email: string; temp_password: string }> {
  const session = await ensureCompanyAdmin();
  const admin = createAdminClient();

  // C1: el usuario tiene que pertenecer a la empresa del admin (lo decide el
  // servidor) y nunca puede ser un superadmin ni una cuenta del portal.
  const { companyId } = await exigirUsuarioGestionable(admin, session, userId);

  // Email viene de auth.users
  const { data: authUser, error: getErr } = await admin.auth.admin.getUserById(userId);
  if (getErr) {
    console.error("[resetUserPassword] getUserById failed:", getErr.message);
    throw new Error("No se ha podido cambiar la contraseña");
  }
  const email = authUser.user.email ?? "(sin email)";

  const tempPassword = generateTempPassword();
  const { error: updErr } = await admin.auth.admin.updateUserById(userId, {
    password: tempPassword,
  });
  if (updErr) {
    console.error("[resetUserPassword] updateUserById failed:", updErr.message);
    throw new Error(updErr.message);
  }

  await admin
    .from("user_profiles")
    .update({ must_change_password: true })
    .eq("user_id", userId)
    .eq("company_id", companyId);

  revalidatePath("/configuracion/usuarios");
  return { email, temp_password: tempPassword };
}

/**
 * ELIMINA PERMANENTEMENTE al usuario:
 *  · Borra de auth.users → libera el email para reutilizar.
 *  · CASCADE borra user_profiles, user_roles, team_assignments,
 *    permission_overrides, notifications.
 *  · Las FK críticas (contracts.signed_by, contract_payments.collected_by,
 *    installations.installer_user_id, events.actor_user_id, leads.assigned,
 *    etc.) están migradas a ON DELETE SET NULL → los datos históricos
 *    quedan con esos campos en NULL pero no se borran.
 *
 * Solo company_admin (o superadmin) y solo en su propia empresa. No se
 * puede eliminar al propio company_admin (decisión 1.12 — la empresa
 * siempre tiene que tener uno).
 */
export async function deleteUserPermanentlyAction(userId: string): Promise<void> {
  const session = await ensureCompanyAdmin();
  if (userId === session.user_id) {
    throw new Error("No puedes eliminarte a ti mismo");
  }
  const admin = createAdminClient();

  // C1: el usuario tiene que pertenecer a la empresa del admin y nunca puede
  // ser un superadmin ni una cuenta del portal. Excepción heredada: el
  // superadmin puede borrar una cuenta de Auth sin perfil (huérfana) para
  // liberar el correo, salvo que sea de un superadmin o del portal.
  let p: { company_id: string } | null = null;
  if (session.is_superadmin) {
    try {
      const { companyId } = await exigirUsuarioGestionable(admin, session, userId);
      p = { company_id: companyId };
    } catch (e) {
      const datos = await describirUsuarioExistente(admin, { id: String(userId) });
      if (datos.esSuperadmin || datos.esCuentaPortal || datos.perfilCompanyId) throw e;
      p = null; // huérfana de verdad
    }
  } else {
    const { companyId } = await exigirUsuarioGestionable(admin, session, userId);
    p = { company_id: companyId };
  }

  // No permitir eliminar al último company_admin activo de la empresa.
  // Antes: bloqueaba cualquier eliminación de admin (regla 1 admin por
  // empresa). Ahora con N admins → solo bloquea si dejaría 0 admins activos.
  const { data: targetRolesData } = await admin
    .from("user_roles")
    .select("role_key")
    .eq("user_id", userId)
    .is("revoked_at", null);
  const targetIsAdmin = ((targetRolesData ?? []) as { role_key: string }[]).some(
    (r) => r.role_key === "company_admin",
  );
  if (targetIsAdmin && p?.company_id) {
    const { count: activeAdmins } = await admin
      .from("user_roles")
      .select("id", { count: "exact", head: true })
      .eq("company_id", p.company_id)
      .eq("role_key", "company_admin")
      .is("revoked_at", null);
    if ((activeAdmins ?? 0) <= 1) {
      throw new Error(
        "No se puede eliminar al último admin de la empresa. Crea o asigna otro admin antes.",
      );
    }
  }

  // Delete en auth.users dispara CASCADE de user_profiles/user_roles y
  // SET NULL de las FK migradas (contracts, contract_payments, leads...).
  const { error: delErr } = await admin.auth.admin.deleteUser(userId);
  if (delErr) {
    console.error("[deleteUser] auth.admin.deleteUser failed:", delErr.message);
    throw new Error(`No se pudo eliminar: ${delErr.message}`);
  }

  // Limpieza extra defensiva por si la migración SET NULL aún no estuviera
  // aplicada en algún entorno: borramos manualmente lo que sí o sí va.
  try {
    await admin.from("user_profiles").delete().eq("user_id", userId);
    await admin.from("user_roles").delete().eq("user_id", userId);
  } catch {
    /* probablemente ya borrado por CASCADE */
  }

  revalidatePath("/configuracion/usuarios");
}

export async function updateUserRoles(userId: string, roles: RoleKey[]) {
  const session = await ensureCompanyAdmin();
  if (!session.company_id) throw new Error("Sin empresa");
  const admin = createAdminClient();

  // I17 (auditoría 2026-10-01): solo roles conocidos y solo para usuarios de
  // MI empresa (los mismos que lista listTenantUsers: user_profiles.company_id).
  // Antes, con el UUID de un usuario de otra empresa, se le daban roles aquí y
  // aparecía en el directorio y las notificaciones de esta empresa.
  if (!Array.isArray(roles) || roles.some((r) => !(ROLE_KEYS as readonly string[]).includes(r))) {
    throw new Error("Rol no válido");
  }
  // C1: además, nunca un superadmin ni una cuenta del portal.
  const { companyId: empresaDestino } = await exigirUsuarioGestionable(admin, session, userId);
  if (empresaDestino !== session.company_id) throw new Error("Usuario no encontrado en tu empresa");

  // Decisión N-admins: se permiten VARIOS company_admin por empresa (antes esta
  // función rechazaba el 2º, contradiciendo a invite/createCompanyAdmin). Por eso
  // ya NO bloqueamos crear otro admin. PERO sí impedimos el lockout: si a un admin
  // se le quitan TODOS los roles de admin y es el único, la empresa quedaría sin
  // ningún administrador.
  if (!roles.includes("company_admin")) {
    const { data: curAdmins } = await admin
      .from("user_roles")
      .select("user_id")
      .eq("company_id", session.company_id)
      .eq("role_key", "company_admin")
      .is("revoked_at", null);
    const adminIds = new Set(
      ((curAdmins ?? []) as { user_id: string }[]).map((a) => a.user_id),
    );
    if (adminIds.has(userId) && adminIds.size <= 1) {
      throw new Error(
        "No se puede quitar el rol de administrador al último admin de la empresa. Asigna otro admin primero.",
      );
    }
  }

  const nowIso = new Date().toISOString();

  // 1) Revocar todos los roles activos actuales.
  await admin
    .from("user_roles")
    .update({ revoked_at: nowIso })
    .eq("user_id", userId)
    .eq("company_id", session.company_id!)
    .is("revoked_at", null);

  // 2) Re-activar / crear los nuevos con UPSERT por (user_id, company_id,
  //    role_key). La restricción unique NO distingue por revoked_at, así que un
  //    insert chocaba si el usuario YA tuvo ese rol alguna vez (fila revocada
  //    presente) → fallaba al reasignar un rol (p.ej. instalador) con una
  //    "incidencia" genérica, y como el error no se comprobaba, el usuario podía
  //    quedarse sin roles. El upsert reactiva la fila (revoked_at=null) en vez
  //    de chocar, y ahora SÍ comprobamos el error.
  if (roles.length > 0) {
    const { error: upsertErr } = await admin.from("user_roles").upsert(
      roles.map((role_key) => ({
        user_id: userId,
        company_id: session.company_id!,
        role_key,
        assigned_by: session.user_id,
        assigned_at: nowIso,
        revoked_at: null,
      })),
      { onConflict: "user_id,company_id,role_key" },
    );
    if (upsertErr) throw new Error(upsertErr.message);
  }

  revalidatePath("/configuracion/usuarios");
}

// =================== Safe wrappers ===================

export async function inviteUserSafeAction(
  formData: FormData,
): Promise<{ ok: true; email: string; temp_password: string } | { ok: false; error: string }> {
  try {
    const r = await inviteUserAction(formData);
    return { ok: true, email: r.email, temp_password: r.temp_password };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function setUserStatusSafeAction(
  userId: string,
  status: "active" | "inactive" | "suspended",
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await setUserStatus(userId, status);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function resetUserPasswordSafeAction(
  userId: string,
): Promise<{ ok: true; email: string; temp_password: string } | { ok: false; error: string }> {
  try {
    const r = await resetUserPasswordAction(userId);
    return { ok: true, email: r.email, temp_password: r.temp_password };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function deleteUserPermanentlySafeAction(
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await deleteUserPermanentlyAction(userId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function updateUserRolesSafeAction(
  userId: string,
  roles: RoleKey[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateUserRoles(userId, roles);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
