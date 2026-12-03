/**
 * Guardas de la gestión de usuarios de una empresa (auditoría 2026-12-03, C1).
 *
 * Regla: un admin de empresa solo puede tocar cuentas que pertenecen a SU
 * empresa, y nadie toca desde aquí la cuenta de un superadmin ni la de un
 * cliente del portal. La pertenencia se decide en el servidor con el cliente
 * de servicio (user_profiles, superadmins, customer_portal_accounts), nunca
 * con datos que mande el navegador.
 *
 * Este fichero no lleva "use server": son funciones internas que llaman las
 * acciones de `actions.ts`, `permissions-actions.ts` y `team-actions.ts`.
 * La parte pura (evaluar/decidir) se prueba en guarda-usuarios.test.ts.
 */

/** Mensaje genérico: no dice si el correo es de otra empresa, de un
 *  superadmin o de un cliente del portal. */
export const EMAIL_EN_USO = "Ese correo ya está en uso";

/** Mensaje genérico para cualquier usuario que no sea de la empresa. */
export const USUARIO_NO_ENCONTRADO = "Usuario no encontrado en tu empresa";

/** Clave de app_metadata (solo la escribe el cliente de servicio) con la
 *  empresa que dio de alta la cuenta. Nombre propio para no confundirse con
 *  `company_id`, que requireSession usa como respaldo de los claims. */
export const CLAVE_ALTA_EMPRESA = "alta_company_id";

export interface SesionGestora {
  user_id: string;
  is_superadmin: boolean;
  company_id: string | null;
}

export interface DatosDestino {
  /** company_id del perfil del destino, o null si no tiene perfil. */
  perfilCompanyId: string | null;
  esSuperadmin: boolean;
  esCuentaPortal: boolean;
}

export type ResultadoDestino =
  | { ok: true; companyId: string }
  | { ok: false; error: string };

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esUuidUsuario(v: unknown): v is string {
  return typeof v === "string" && RE_UUID.test(v);
}

/**
 * ¿Puede esta sesión gestionar a este usuario? Devuelve la empresa del
 * destino (la que hay que usar en los filtros de escritura).
 *  · Nunca un superadmin ni una cuenta del portal de clientes.
 *  · El destino tiene que tener perfil.
 *  · Un admin de empresa, solo usuarios con perfil en SU empresa.
 *  · El superadmin, cualquier usuario de empresa.
 */
export function evaluarUsuarioDestino(
  sesion: SesionGestora,
  datos: DatosDestino,
): ResultadoDestino {
  if (datos.esSuperadmin || datos.esCuentaPortal) {
    return { ok: false, error: USUARIO_NO_ENCONTRADO };
  }
  if (!datos.perfilCompanyId) return { ok: false, error: USUARIO_NO_ENCONTRADO };
  if (sesion.is_superadmin) return { ok: true, companyId: datos.perfilCompanyId };
  if (!sesion.company_id || datos.perfilCompanyId !== sesion.company_id) {
    return { ok: false, error: USUARIO_NO_ENCONTRADO };
  }
  return { ok: true, companyId: datos.perfilCompanyId };
}

export interface UsuarioAuthExistente {
  id: string;
  esSuperadmin: boolean;
  esCuentaPortal: boolean;
  perfilCompanyId: string | null;
  /** last_sign_in_at no nulo: la cuenta ya se ha usado. */
  haEntrado: boolean;
  /** app_metadata.alta_company_id: empresa que la dio de alta (si consta). */
  altaCompanyId: string | null;
}

export type DecisionAlta =
  | { accion: "crear" }
  | { accion: "recuperar"; userId: string }
  | { accion: "rechazar"; error: string };

/**
 * Qué hacer al invitar un correo que puede existir ya en Auth.
 *
 * [decide] La «recuperación» de una cuenta sin perfil (le pone contraseña
 * nueva y la vincula a la empresa) solo se permite:
 *  · al superadmin, para cualquier cuenta sin perfil que no sea superadmin
 *    ni del portal;
 *  · a un admin de empresa, solo si la dio de alta su misma empresa
 *    (app_metadata.alta_company_id) y nunca ha iniciado sesión: es el caso
 *    del alta a medias que se quiso cubrir.
 * En cualquier otro caso no se toca la cuenta y se devuelve el error genérico.
 */
export function decidirAltaConEmail(
  sesion: SesionGestora,
  existente: UsuarioAuthExistente | null,
): DecisionAlta {
  if (!existente) return { accion: "crear" };
  if (existente.esSuperadmin || existente.esCuentaPortal) {
    return { accion: "rechazar", error: EMAIL_EN_USO };
  }
  if (existente.perfilCompanyId) {
    if (sesion.company_id && existente.perfilCompanyId === sesion.company_id) {
      return { accion: "rechazar", error: "Ya existe un usuario con ese correo en esta empresa" };
    }
    return { accion: "rechazar", error: EMAIL_EN_USO };
  }
  if (sesion.is_superadmin) return { accion: "recuperar", userId: existente.id };
  if (
    sesion.company_id &&
    existente.altaCompanyId === sesion.company_id &&
    !existente.haEntrado
  ) {
    return { accion: "recuperar", userId: existente.id };
  }
  return { accion: "rechazar", error: EMAIL_EN_USO };
}

// ------------------------------------------------------------------
// Lecturas con el cliente de servicio (se pasa desde la acción).
// ------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteServicio = any;

async function datosDeDestino(admin: ClienteServicio, userId: string): Promise<DatosDestino> {
  const [perfil, superadmin, portal] = await Promise.all([
    admin.from("user_profiles").select("company_id").eq("user_id", userId).maybeSingle(),
    admin.from("superadmins").select("user_id").eq("user_id", userId).maybeSingle(),
    admin.from("customer_portal_accounts").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  if (perfil.error || superadmin.error || portal.error) {
    throw new Error("No se ha podido comprobar el usuario");
  }
  return {
    perfilCompanyId: (perfil.data as { company_id: string | null } | null)?.company_id ?? null,
    esSuperadmin: Boolean(superadmin.data),
    esCuentaPortal: Boolean(portal.data),
  };
}

/**
 * Lanza error si la sesión no puede gestionar a `userId`; si puede, devuelve
 * la empresa del destino.
 */
export async function exigirUsuarioGestionable(
  admin: ClienteServicio,
  sesion: SesionGestora,
  userId: unknown,
): Promise<{ companyId: string }> {
  if (!esUuidUsuario(userId)) throw new Error(USUARIO_NO_ENCONTRADO);
  const r = evaluarUsuarioDestino(sesion, await datosDeDestino(admin, userId));
  if (!r.ok) throw new Error(r.error);
  return { companyId: r.companyId };
}

/** Busca en Auth una cuenta por correo recorriendo todas las páginas
 *  (antes solo se miraba la primera página de 200). */
export async function buscarUsuarioAuthPorEmail(
  admin: ClienteServicio,
  email: string,
): Promise<{ id: string; last_sign_in_at?: string | null; app_metadata?: Record<string, unknown> } | null> {
  const buscado = email.trim().toLowerCase();
  const porPagina = 1000;
  for (let pagina = 1; pagina <= 50; pagina++) {
    const { data, error } = await admin.auth.admin.listUsers({ page: pagina, perPage: porPagina });
    if (error) throw new Error("No se ha podido comprobar el correo");
    const usuarios = (data?.users ?? []) as Array<{
      id: string;
      email?: string | null;
      last_sign_in_at?: string | null;
      app_metadata?: Record<string, unknown>;
    }>;
    const hallado = usuarios.find((u) => (u.email ?? "").toLowerCase() === buscado);
    if (hallado) return hallado;
    if (usuarios.length < porPagina) return null;
  }
  return null;
}

/** Completa los datos de una cuenta de Auth para `decidirAltaConEmail`. */
export async function describirUsuarioExistente(
  admin: ClienteServicio,
  usuario: { id: string; last_sign_in_at?: string | null; app_metadata?: Record<string, unknown> },
): Promise<UsuarioAuthExistente> {
  const datos = await datosDeDestino(admin, usuario.id);
  const alta = usuario.app_metadata?.[CLAVE_ALTA_EMPRESA];
  return {
    id: usuario.id,
    esSuperadmin: datos.esSuperadmin,
    esCuentaPortal: datos.esCuentaPortal,
    perfilCompanyId: datos.perfilCompanyId,
    haEntrado: Boolean(usuario.last_sign_in_at),
    altaCompanyId: typeof alta === "string" ? alta : null,
  };
}

/** ¿El error de createUser es de correo ya registrado? */
export function esErrorEmailYaRegistrado(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!e) return false;
  if (e.code === "email_exists" || e.code === "user_already_exists") return true;
  return /already (been )?registered|already exists/i.test(e.message ?? "");
}
