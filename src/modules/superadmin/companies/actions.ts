"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { companyCreateSchema, companyUpdateSchema, type CompanyUpdateInput } from "./schemas";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { generateTempPassword } from "@/shared/lib/auth/temp-password";
import type { CompanyDetail, CompanyListItem } from "./types";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { aplicarCategoriasPlantilla, leerPlantilla, modulosAActivar, modulosElegidosAlta } from "./plantilla-sector";

async function ensureSuperadmin() {
  const session = await requireSession();
  if (!session.is_superadmin) throw new Error("Solo superadmin");
  return session;
}

export async function listCompanies(filters?: {
  status?: string;
  q?: string;
}): Promise<CompanyListItem[]> {
  await ensureSuperadmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  let query = supabase
    .from("companies")
    .select(
      "id, name, slug, status, max_users, max_storage_mb, monthly_cost_cents, billing_email, created_at",
    )
    .order("created_at", { ascending: false });
  if (filters?.status) query = query.eq("status", filters.status);
  // Búsqueda por nombre o slug. Se quitan los caracteres que rompen el
  // filtro `or` de PostgREST (comas, paréntesis, comodines).
  const q = (filters?.q ?? "").replace(/[,()%*\\]/g, " ").trim();
  if (q) query = query.or(`name.ilike.*${q}*,slug.ilike.*${q}*`);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as CompanyListItem[];
}

export interface CompanyMetric {
  company_id: string;
  users_count: number;
  leads_count: number;
  customers_count: number;
  contracts_active_count: number;
  /** Equipos instalados (customer_equipment activos). */
  equipment_active_count: number;
  /** Productos de su catálogo (sin borrar). */
  products_count: number;
}

/** Recuentos que se piden por empresa (clave de CompanyMetric → tabla y filtros). */
const RECUENTOS: Array<{
  clave: Exclude<keyof CompanyMetric, "company_id">;
  tabla: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filtrar: (q: any) => any;
}> = [
  { clave: "users_count", tabla: "user_profiles", filtrar: (q) => q },
  { clave: "leads_count", tabla: "leads", filtrar: (q) => q.is("deleted_at", null) },
  { clave: "customers_count", tabla: "customers", filtrar: (q) => q.is("deleted_at", null) },
  {
    clave: "contracts_active_count",
    tabla: "contracts",
    filtrar: (q) => q.eq("status", "active").is("deleted_at", null),
  },
  { clave: "equipment_active_count", tabla: "customer_equipment", filtrar: (q) => q.eq("is_active", true) },
  { clave: "products_count", tabla: "products", filtrar: (q) => q.is("deleted_at", null) },
];

/**
 * Métricas por empresa para el panel superadmin.
 *
 * Antes se traían las filas y se contaban en JS: PostgREST corta en 1000
 * (max_rows) y el indicador de clientes salía «1000». Ahora cada recuento es
 * un `count: 'exact', head: true` por empresa y tabla (no baja filas).
 * Si un recuento falla, ese número queda en 0 y se registra en el log.
 */
export async function getCompaniesMetrics(companyIds: string[]): Promise<Map<string, CompanyMetric>> {
  await ensureSuperadmin();
  const map = new Map<string, CompanyMetric>();
  if (companyIds.length === 0) return map;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  for (const id of companyIds) {
    map.set(id, {
      company_id: id,
      users_count: 0,
      leads_count: 0,
      customers_count: 0,
      contracts_active_count: 0,
      equipment_active_count: 0,
      products_count: 0,
    });
  }

  await Promise.all(
    companyIds.flatMap((id) =>
      RECUENTOS.map(async (r) => {
        const { count, error } = await r.filtrar(
          supabase.from(r.tabla).select("company_id", { count: "exact", head: true }).eq("company_id", id),
        );
        if (error) {
          console.error(`[getCompaniesMetrics] ${r.tabla}:`, error.message);
          return;
        }
        const m = map.get(id);
        if (m) m[r.clave] = count ?? 0;
      }),
    ),
  );
  return map;
}

export async function getCompany(id: string): Promise<CompanyDetail> {
  await ensureSuperadmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data, error } = await supabase.from("companies").select("*").eq("id", id).single();
  if (error) throw error;
  return data as CompanyDetail;
}

/** Slugify defensivo en server: aunque el front sanee, esto cubre el
 *  caso de creación por API directa o request malformada. */
function serverSlugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 50);
}

/**
 * Wrapper Safe de createCompanyAction (auditoría 2026-10-01 I7): lo que aún
 * lanza (ensureSuperadmin, fallos inesperados) llega al formulario como dato
 * y no como el genérico de producción. El éxito redirige y se deja pasar.
 */
export async function createCompanySafeAction(
  formData: FormData,
): Promise<{ ok: false; error: string } | undefined> {
  try {
    const r = await createCompanyAction(formData);
    return r && r.ok === false ? { ok: false, error: r.error } : undefined;
  } catch (e) {
    return { ok: false, error: toActionError(e, "createCompany") };
  }
}

export async function createCompanyAction(formData: FormData) {
  const sessionAlta = await ensureSuperadmin();

  const raw = Object.fromEntries(formData.entries()) as Record<string, string>;
  // H3: la plantilla NO va al schema (companyUpdateSchema = partial del de
  // alta y acabaría en el UPDATE de companies, que no tiene esa columna).
  const plantilla = leerPlantilla(raw.plantilla);
  delete raw.plantilla;
  // Módulos elegidos a mano en el alta (Mario 2026-12-04). `modulos_elegidos`
  // marca que el formulario trae casillas: entonces se guarda EXACTAMENTE lo
  // marcado (+ core). Sin la marca (formulario antiguo), lo de la plantilla.
  const hayEleccionModulos = raw.modulos_elegidos === "1";
  const modulosMarcados = formData.getAll("modulos").map(String);
  delete raw.modulos_elegidos;
  delete raw.modulos;
  // Normalizamos slug en server por si viene "OSMO FILTER S.L." o vacío.
  // Si llega vacío, lo derivamos del name. Antes Zod throwaba con mensaje
  // opaco "Solo minúsculas, números y guiones" como digest 3731663788.
  const nameStr = raw.name?.trim() ?? "";
  let slug = raw.slug?.trim() ?? "";
  if (!slug && nameStr) slug = serverSlugify(nameStr);
  else slug = serverSlugify(slug);
  raw.slug = slug;

  const result = companyCreateSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.join(".") ?? "campo";
    const msg = first?.message ?? "Datos inválidos";
    console.error("[createCompany] Zod failed:", JSON.stringify(result.error.issues));
    // Patrón result: en producción Next redacta el throw → el mensaje útil de
    // validación se perdía. Lo devolvemos para que el formulario lo muestre.
    return { ok: false as const, error: `${path}: ${msg}` };
  }
  const parsed = result.data;

  // Las policies "<tabla>_super" permiten todas las operaciones al superadmin.
  // No necesitamos service_role aquí.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  // Verificación previa de slug duplicado para mostrar mensaje claro
  const { data: existing } = await supabase
    .from("companies")
    .select("id")
    .eq("slug", parsed.slug)
    .maybeSingle();
  if (existing) {
    return {
      ok: false as const,
      error: `Ya existe una empresa con el slug "${parsed.slug}". Elige otro.`,
    };
  }

  const insertResult = await supabase
    .from("companies")
    .insert({
      name: parsed.name,
      slug: parsed.slug,
      status: parsed.status,
      max_users: parsed.max_users,
      max_storage_mb: parsed.max_storage_mb,
      monthly_cost_cents: parsed.monthly_cost_cents,
      billing_email: parsed.billing_email || null,
      primary_color: parsed.primary_color,
      fiscal_data: {
        legal_name: parsed.fiscal_legal_name,
        tax_id: parsed.fiscal_tax_id,
        address: parsed.fiscal_address,
      },
    })
    .select("id")
    .single();

  if (insertResult.error) {
    // PostgreSQL 23505 = unique_violation (carrera concurrente con verificación previa)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const code = (insertResult.error as any).code;
    if (code === "23505") {
      return {
        ok: false as const,
        error: `Ya existe una empresa con el slug "${parsed.slug}". Elige otro.`,
      };
    }
    return { ok: false as const, error: toActionError(insertResult.error, "createCompany") };
  }
  const companyId = (insertResult.data as { id: string }).id;

  // Activar módulos por defecto (los is_core + default_active=true)
  const modulesRes = await supabase
    .from("modules_catalog")
    .select("key, default_active, is_core");
  const modules = (modulesRes.data ?? []) as {
    key: string;
    default_active: boolean;
    is_core: boolean;
  }[];
  // Lo marcado en las casillas (+ core). La plantilla solo PREMARCA en el
  // formulario («agua» = los recomendados; «En blanco» = core + default_active);
  // sin casillas (formulario antiguo) se usa la plantilla como antes. Upsert sin
  // pisar: la empresa es nueva, pero así repetirlo no duplica ni cambia nada.
  if (modulesRes.error) {
    console.error("[createCompany] modules_catalog:", modulesRes.error.message);
  }
  const toActivate = hayEleccionModulos
    ? modulosElegidosAlta(modules, modulosMarcados)
    : modulosAActivar(modules, plantilla);
  if (toActivate.length > 0) {
    const { error: modErr } = await supabase.from("company_modules").upsert(
      toActivate.map((key) => ({
        company_id: companyId,
        module_key: key,
        is_active: true,
        settings: {},
      })),
      { onConflict: "company_id,module_key", ignoreDuplicates: true },
    );
    // La empresa ya está creada: se apunta y se corrige desde su ficha (Módulos).
    if (modErr) console.error("[createCompany] company_modules:", modErr.message);
  }

  // Crear company_settings con defaults. Las empresas nuevas nacen con la
  // ficha técnica «Tarifa» (decisión de Mario, 2026-11-27); el default de la
  // columna sigue siendo 'standard'. Sin la migración 20261129100000 el CHECK
  // no admite 'tarifa' (23514): entonces se crea como antes.
  {
    const r = await supabase
      .from("company_settings")
      .insert({ company_id: companyId, datasheet_template: "tarifa" });
    if (r.error?.code === "23514") {
      await supabase.from("company_settings").insert({ company_id: companyId });
    }
  }

  // H3: categorías estándar del sector (solo plantilla «agua»). Fail-soft: la
  // empresa ya está creada; si algo falla se apunta y se puede hacer a mano
  // desde Configuración → Productos (clonar del catálogo global).
  let resultadoPlantilla: Awaited<ReturnType<typeof aplicarCategoriasPlantilla>> | null = null;
  if (plantilla === "agua") {
    try {
      resultadoPlantilla = await aplicarCategoriasPlantilla(createAdminClient(), companyId, sessionAlta.user_id);
      if (resultadoPlantilla.avisos.length > 0) {
        console.error("[createCompany] plantilla:", resultadoPlantilla.avisos.join(" | "));
      }
    } catch (e) {
      console.error("[createCompany] plantilla:", e instanceof Error ? e.message : e);
    }
  }

  // Audit log
  try {
    const { logSuperadminAction } = await import("@/modules/superadmin/audit-actions");
    await logSuperadminAction({
      action: "company.created",
      affected_company_id: companyId,
      payload: {
        name: parsed.name,
        slug: parsed.slug,
        plantilla,
        modulos: toActivate,
        categorias: resultadoPlantilla?.categoriasCreadas ?? 0,
      },
    });
  } catch { /* fail-soft */ }

  revalidatePath("/superadmin");
  redirect(`/superadmin/empresas/${companyId}` as never);
}

export async function updateCompanyAction(id: string, input: CompanyUpdateInput) {
  await ensureSuperadmin();
  const parsed = parseOrFriendly(companyUpdateSchema, input, "Empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const update: Record<string, unknown> = {};
  if (parsed.name !== undefined) update.name = parsed.name.trim();
  if (parsed.slug !== undefined) {
    const slug = serverSlugify(parsed.slug);
    if (slug.length < 2) throw new Error("El slug necesita al menos 2 caracteres");
    const { data: otra } = await supabase
      .from("companies")
      .select("id")
      .eq("slug", slug)
      .neq("id", id)
      .maybeSingle();
    if (otra) throw new Error(`Ya existe otra empresa con el slug "${slug}"`);
    update.slug = slug;
  }
  // Datos fiscales: se mezclan con lo que ya hubiera en fiscal_data para no
  // perder claves que este formulario no conoce.
  if (
    parsed.fiscal_legal_name !== undefined ||
    parsed.fiscal_tax_id !== undefined ||
    parsed.fiscal_address !== undefined
  ) {
    const { data: actual } = await supabase
      .from("companies")
      .select("fiscal_data")
      .eq("id", id)
      .maybeSingle();
    const fiscal = { ...((actual?.fiscal_data as Record<string, unknown> | null) ?? {}) };
    if (parsed.fiscal_legal_name !== undefined) fiscal.legal_name = parsed.fiscal_legal_name.trim();
    if (parsed.fiscal_tax_id !== undefined)
      fiscal.tax_id = parsed.fiscal_tax_id.trim().toUpperCase().replace(/[\s.-]/g, "");
    if (parsed.fiscal_address !== undefined) fiscal.address = parsed.fiscal_address.trim();
    update.fiscal_data = fiscal;
  }
  // El estado ya no se cambia aquí: va por cambiarEstadoEmpresaSafeAction
  // (ciclo-vida-actions.ts), que además fecha la baja y lo audita.
  if (parsed.max_users !== undefined) update.max_users = parsed.max_users;
  if (parsed.max_storage_mb !== undefined) update.max_storage_mb = parsed.max_storage_mb;
  if (parsed.monthly_cost_cents !== undefined) update.monthly_cost_cents = parsed.monthly_cost_cents;
  if (parsed.billing_email !== undefined) update.billing_email = parsed.billing_email || null;
  if (parsed.primary_color !== undefined) update.primary_color = parsed.primary_color;
  if (Object.keys(update).length === 0) return;

  const { error } = await supabase.from("companies").update(update).eq("id", id);
  if (error) throw error;

  try {
    const { logSuperadminAction } = await import("@/modules/superadmin/audit-actions");
    await logSuperadminAction({
      action: "company.updated",
      affected_company_id: id,
      payload: update,
    });
  } catch { /* fail-soft */ }

  revalidatePath(`/superadmin/empresas/${id}`);
  revalidatePath("/superadmin");
}

export async function toggleCompanyModule(companyId: string, moduleKey: string, isActive: boolean) {
  await ensureSuperadmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { error } = await supabase
    .from("company_modules")
    .upsert({ company_id: companyId, module_key: moduleKey, is_active: isActive });
  if (error) throw error;

  try {
    const { logSuperadminAction } = await import("@/modules/superadmin/audit-actions");
    await logSuperadminAction({
      action: "module.toggled",
      affected_company_id: companyId,
      payload: { module_key: moduleKey, is_active: isActive },
    });
  } catch { /* fail-soft */ }

  revalidatePath(`/superadmin/empresas/${companyId}`);
}

export interface ResetUserPasswordInput {
  user_id: string;
  new_password: string;
}

export async function resetUserPassword({ user_id, new_password }: ResetUserPasswordInput) {
  await ensureSuperadmin();
  if (!new_password) throw new Error("Escribe una contraseña");
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(user_id, {
    password: new_password,
  });
  if (error) throw error;

  try {
    const { logSuperadminAction } = await import("@/modules/superadmin/audit-actions");
    await logSuperadminAction({
      action: "user.password_reset",
      subject_type: "user",
      subject_id: user_id,
      payload: { method: "manual" },
    });
  } catch { /* fail-soft */ }
}

// generateTempPassword vive ahora en src/shared/lib/auth/temp-password.ts
// para reusarse desde el invite-user del company admin.

export interface CreateCompanyAdminInput {
  company_id: string;
  email: string;
  full_name: string;
}

export interface CreateCompanyAdminResult {
  user_id: string;
  email: string;
  temp_password: string;
}

/**
 * Crea el primer administrador (rol company_admin) de una empresa.
 * Genera una contraseña temporal que se devuelve UNA SOLA VEZ al superadmin
 * para que se la entregue al cliente. El admin debe cambiarla al primer login
 * (must_change_password=true).
 */
export async function createCompanyAdminAction(
  input: CreateCompanyAdminInput,
): Promise<CreateCompanyAdminResult> {
  const session = await ensureSuperadmin();
  const email = input.email.trim().toLowerCase();
  const fullName = input.full_name.trim();
  if (!email.includes("@")) throw new Error("Email no válido");
  if (fullName.length < 2) throw new Error("Nombre obligatorio");

  const admin = createAdminClient();

  // Verificar que la empresa existe
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data: company, error: cErr } = await supabase
    .from("companies")
    .select("id, name")
    .eq("id", input.company_id)
    .single();
  if (cErr || !company) throw new Error("Empresa no encontrada");

  // (Antes aquí había una validación "1 admin por empresa" — decisión 1.12.
  //  Revertida 2026-06-02: una empresa puede tener N company_admin. El
  //  superadmin puede usar esta acción tanto para el primer admin como
  //  para añadir más después.)

  const tempPassword = generateTempPassword();

  // Crear usuario en auth ya con password (no usamos invite para devolver pwd al super)
  const { data: created, error: uErr } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (uErr) throw new Error(`Auth: ${uErr.message}`);
  const newUserId = created.user.id;

  // user_profile
  const { error: pErr } = await admin.from("user_profiles").insert({
    user_id: newUserId,
    company_id: input.company_id,
    full_name: fullName,
    status: "invited",
    must_change_password: true,
    invited_at: new Date().toISOString(),
  });
  if (pErr) {
    // rollback auth user
    await admin.auth.admin.deleteUser(newUserId);
    throw new Error(`Profile: ${pErr.message}`);
  }

  // role company_admin
  const { error: rErr } = await admin.from("user_roles").insert({
    user_id: newUserId,
    company_id: input.company_id,
    role_key: "company_admin",
    assigned_by: session.user_id,
  });
  if (rErr) {
    await admin.from("user_profiles").delete().eq("user_id", newUserId);
    await admin.auth.admin.deleteUser(newUserId);
    throw new Error(`Role: ${rErr.message}`);
  }

  revalidatePath(`/superadmin/empresas/${input.company_id}`);
  return { user_id: newUserId, email, temp_password: tempPassword };
}

export interface CompanyAdminInfo {
  user_id: string;
  email: string | null;
  full_name: string;
  status: string;
  last_login_at: string | null;
}

/**
 * Devuelve el admin principal (el más antiguo) de la empresa, o null si
 * no hay ninguno. Antes usaba .maybeSingle() asumiendo 1 admin/empresa
 * (decisión 1.12). Tras revertir a N admins (2026-06-02), eso fallaba con
 * "más de una fila" cuando había 2+ admins — la empresa salía como "sin
 * admin activo" en el panel superadmin. Ahora coge el primero por fecha
 * de asignación.
 */
export async function getCompanyAdmin(companyId: string): Promise<CompanyAdminInfo | null> {
  await ensureSuperadmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data: roleRows } = await supabase
    .from("user_roles")
    .select("user_id, assigned_at")
    .eq("company_id", companyId)
    .eq("role_key", "company_admin")
    .is("revoked_at", null)
    .order("assigned_at", { ascending: true })
    .limit(1);
  const first = ((roleRows ?? []) as Array<{ user_id: string }>)[0];
  if (!first) return null;
  const userId = first.user_id;

  const { data: profile } = await supabase
    .from("user_profiles")
    .select("user_id, full_name, status, last_login_at")
    .eq("user_id", userId)
    .single();
  if (!profile) return null;
  const p = profile as {
    user_id: string;
    full_name: string;
    status: string;
    last_login_at: string | null;
  };

  // email viene de auth.users → necesita admin
  let email: string | null = null;
  try {
    const adminCli = createAdminClient();
    const { data } = await adminCli.auth.admin.getUserById(userId);
    email = data.user?.email ?? null;
  } catch {
    /* ignore */
  }

  return { user_id: p.user_id, email, full_name: p.full_name, status: p.status, last_login_at: p.last_login_at };
}

export async function resetCompanyAdminPassword(userId: string): Promise<{ temp_password: string }> {
  await ensureSuperadmin();
  const tempPassword = generateTempPassword();
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, {
    password: tempPassword,
  });
  if (error) throw new Error(error.message);
  // Forzar cambio password en próximo login
  await admin.from("user_profiles").update({ must_change_password: true }).eq("user_id", userId);
  return { temp_password: tempPassword };
}

// =================== Safe wrappers ===================

export async function updateCompanySafeAction(
  id: string,
  input: CompanyUpdateInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateCompanyAction(id, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function toggleCompanyModuleSafeAction(
  companyId: string,
  moduleKey: string,
  isActive: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await toggleCompanyModule(companyId, moduleKey, isActive);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createCompanyAdminSafeAction(
  input: CreateCompanyAdminInput,
): Promise<{ ok: true; result: CreateCompanyAdminResult } | { ok: false; error: string }> {
  try {
    const result = await createCompanyAdminAction(input);
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function resetCompanyAdminPasswordSafeAction(
  userId: string,
): Promise<{ ok: true; temp_password: string } | { ok: false; error: string }> {
  try {
    const r = await resetCompanyAdminPassword(userId);
    return { ok: true, temp_password: r.temp_password };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

// =================== Google Maps Tools (superadmin) ===================

export async function setCompanyGmapsSafeAction(input: {
  company_id: string;
  mode: "disabled" | "shared_key" | "own_key";
  monthly_cap_usd: number;
  daily_cap_usd: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await ensureSuperadmin();
    if (!input.company_id) return { ok: false, error: "Sin empresa" };
    if (!["disabled", "shared_key", "own_key"].includes(input.mode)) {
      return { ok: false, error: "Modo inválido" };
    }
    const monthly = Number(input.monthly_cap_usd);
    const daily = Number(input.daily_cap_usd);
    if (!Number.isFinite(monthly) || monthly < 0 || monthly > 100000) {
      return { ok: false, error: "Cap mensual inválido" };
    }
    if (!Number.isFinite(daily) || daily < 0 || daily > 100000) {
      return { ok: false, error: "Cap diario inválido" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = (await createClient()) as any;
    // Defensivo: si la migración 20260524160000 no se ha aplicado todavía
    // (o el schema cache de PostgREST está stale), el update con los caps
    // falla con "could not find column". Reintentamos con solo gmaps_mode
    // para que el toggle de modo no se quede atascado.
    let updateError: { message: string } | null = null;
    const fullUpdate = await supabase
      .from("companies")
      .update({
        gmaps_mode: input.mode,
        gmaps_monthly_cap_usd: monthly,
        gmaps_daily_cap_usd: daily,
      })
      .eq("id", input.company_id);
    if (fullUpdate.error) {
      const msg = fullUpdate.error.message ?? "";
      const isMissingCol =
        /could not find.*column|column .* does not exist/i.test(msg);
      if (isMissingCol) {
        const fallback = await supabase
          .from("companies")
          .update({ gmaps_mode: input.mode })
          .eq("id", input.company_id);
        if (fallback.error) updateError = fallback.error;
      } else {
        updateError = fullUpdate.error;
      }
    }
    if (updateError) return { ok: false, error: updateError.message };

    try {
      const { logSuperadminAction } = await import(
        "@/modules/superadmin/audit-actions"
      );
      await logSuperadminAction({
        action: "company.gmaps_mode_changed",
        affected_company_id: input.company_id,
        payload: { mode: input.mode, monthly, daily },
      });
    } catch {
      /* fail-soft */
    }
    try {
      const { invalidateGoogleMapsConfig } = await import(
        "@/shared/lib/google-maps/config"
      );
      await invalidateGoogleMapsConfig(input.company_id);
    } catch {
      /* fail-soft */
    }

    revalidatePath(`/superadmin/empresas/${input.company_id}`);
    revalidatePath("/configuracion/google-maps");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

// =================== Proveedor de email (superadmin) ===================

export async function setCompanyEmailProviderSafeAction(input: {
  company_id: string;
  provider: "smtp" | "resend";
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await ensureSuperadmin();
    if (!input.company_id) return { ok: false, error: "Sin empresa" };
    if (!["smtp", "resend"].includes(input.provider)) {
      return { ok: false, error: "Proveedor inválido" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = (await createClient()) as any;
    const { error } = await supabase
      .from("companies")
      .update({ email_provider: input.provider })
      .eq("id", input.company_id);
    if (error) return { ok: false, error: error.message };

    try {
      const { logSuperadminAction } = await import(
        "@/modules/superadmin/audit-actions"
      );
      await logSuperadminAction({
        action: "company.email_provider_changed",
        affected_company_id: input.company_id,
        payload: { provider: input.provider },
      });
    } catch {
      /* fail-soft */
    }

    revalidatePath(`/superadmin/empresas/${input.company_id}`);
    revalidatePath("/configuracion/mailing");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
