"use server";

import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { assertTrabajoAsignado } from "@/shared/lib/auth/role-scope";
import {
  installationCreateFromContractSchema,
  installationUpdateSchema,
  startInstallationSchema,
  installationStepSchema,
  completeInstallationSchema,
} from "./schemas";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { leerOrigenPack, relinkCopiedItems } from "@/shared/lib/packs/link-items";
import { notifyInstallationCompleted } from "@/modules/notifications/notifier";
import { awardPoints, getPointsSettings } from "@/modules/points/award";
import { autoScheduleMaintenanceForContract } from "@/modules/maintenance/auto-schedule";
import { decrementStockForInstallation } from "@/modules/warehouses/stock-decrement";
import { assertInstallationAssignee } from "./ownership";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { notasAlCerrar } from "@/modules/customers/retirada-logica";
import { autorDeSesion } from "@/shared/lib/notas-historial";

/**
 * Reasigna instalador. Solo admin/director técnico.
 */
export async function reassignInstallationAction(
  installationId: string,
  installerUserId: string | null,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Reasignación restringida a admin de empresa (decisión usuario):
  // los directores técnicos ya no pueden reasignar instalaciones.
  const isAdmin =
    session.is_superadmin || session.roles.includes("company_admin");
  if (!isAdmin) throw new Error("Solo el admin de empresa puede reasignar");

  // Admin client + verificación. Antes el UPDATE silenciaba si la policy
  // inst_update bloqueaba por scope.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin client salta RLS → filtramos por company_id para no
  // reasignar instalaciones de otra empresa.
  const r = await admin
    .from("installations")
    .update({ installer_user_id: installerUserId })
    .eq("id", installationId)
    .eq("company_id", session.company_id);
  if (r.error) throw new Error(r.error.message);
  // Si es la instalación de una prueba gratuita, la prueba y su cita
  // cambian de instalador con ella (Mario 2026-11-26).
  {
    const { copiarCambioAPrueba } = await import("@/modules/free-trials/instalacion-prueba");
    await copiarCambioAPrueba(admin, {
      companyId: session.company_id,
      installationId,
      installerId: installerUserId,
      moverCita: true,
    });
  }

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "installation",
    subject_id: installationId,
    kind: "installation.reassigned",
    payload: { to_user_id: installerUserId },
    actor_user_id: session.user_id,
  });

  // Notificar al nuevo instalador
  if (installerUserId) {
    try {
      const { notify } = await import("@/modules/notifications/notifier");
      await notify({
        company_id: session.company_id,
        recipient_user_id: installerUserId,
        kind: "installation.assigned",
        severity: "info",
        title: "Instalación asignada",
        body: "Te han asignado una instalación. Revisa /instalaciones.",
        subject_type: "installation",
        subject_id: installationId,
        action_url: `/instalaciones/${installationId}`,
      });
    } catch {
      /* no-op */
    }
  }

  revalidatePath(`/instalaciones/${installationId}`);
  revalidatePath("/instalaciones");
}

export interface InstallationRow {
  id: string;
  reference_code: string | null;
  status: string;
  kind: string;
  installer_user_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  contract_id: string | null;
  address_id: string | null;
  /** Hay al menos una incidencia abierta para esta instalación
   *  (de installation_incidents o de incidents). Se usa en /instalaciones
   *  y /agenda para marcar la fila aunque el status no sea incident_pending. */
  has_open_incident?: boolean;
  /** Datos enriquecidos del contrato (decisión 2026-05-19). */
  plan_type?: "cash" | "rental" | "renting" | null;
  /** Dirección breve para mostrar en listado ("Calle Mayor 12, Sevilla"). */
  address_short?: string | null;
  /** Preferencia horaria del cliente (slot). */
  preferred_slot?: string | null;
  /** Fechas concretas preferidas por el cliente (ISO date strings). */
  preferred_dates?: string[] | null;
  /** Avisos operativos calculados en memoria sobre la fila. Cubre:
   *  retrasada, en curso >4h, sin técnico, incidencia abierta. Se muestra
   *  como badge "⚠ N" en la tabla y como modal en la ficha. */
  alerts?: string[];
}

export async function listInstallations(filters?: {
  installer_user_id?: string;
  status?: string;
}): Promise<InstallationRow[]> {
  const session = await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  let query = supabase
    .from("installations")
    .select(
      "id, reference_code, status, kind, installer_user_id, customer_id, free_trial_id, scheduled_at, started_at, completed_at, created_at, contract_id, address_id",
    )
    .is("deleted_at", null)
    .order("scheduled_at", { ascending: true, nullsFirst: false })
    .limit(200);

  const isLevel1 =
    session.is_superadmin || session.roles.includes("company_admin");
  const isTechDirector = session.roles.includes("technical_director");
  const isInstaller = session.roles.includes("installer");

  // Comercial / telemarketer NO acceden al módulo de instalaciones.
  // Si llega por URL directa devolvemos vacío (la página les redirige
  // al dashboard si quieren).
  if (!isLevel1 && !isTechDirector && !isInstaller) {
    return [];
  }

  // Nivel 3 instalador → solo sus instalaciones activas.
  if (isInstaller && !isLevel1 && !isTechDirector) {
    query = query
      .eq("installer_user_id", session.user_id)
      .not("status", "in", "(completed,cancelled)");
  } else if (filters?.installer_user_id) {
    query = query.eq("installer_user_id", filters.installer_user_id);
  }
  if (filters?.status) query = query.eq("status", filters.status);

  const { data, error } = await query;
  if (error) throw error;

  const withNames = await resolvePartyNames(supabase, (data ?? []) as Array<
    Omit<InstallationRow, "customer_name"> & { free_trial_id?: string | null }
  >);
  const enriched = await attachContractAndAddress(supabase, withNames);
  const withIncidents = await attachOpenIncidents(supabase, enriched);
  return computeOperationalAlerts(withIncidents);
}

/**
 * Alertas operativas de una instalación concreta (para mostrar como
 * modal emergente al abrir la ficha). Devuelve la lista de avisos en
 * formato string legible.
 */
export async function getInstallationAlerts(
  installationId: string,
): Promise<string[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("installations")
    .select(
      "id, reference_code, status, kind, installer_user_id, customer_id, scheduled_at, started_at, completed_at, created_at, contract_id, address_id, free_trial_id",
    )
    .eq("id", installationId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!data) return [];

  // Comprobar incidencia abierta (vía installation_incidents o incidents)
  let hasOpenIncident = false;
  try {
    const { data: ii } = await supabase
      .from("installation_incidents")
      .select("id")
      .eq("installation_id", installationId)
      .is("resolved_at", null)
      .limit(1);
    if (((ii as unknown[] | null) ?? []).length > 0) hasOpenIncident = true;
  } catch {
    /* tabla opcional */
  }
  if (!hasOpenIncident) {
    try {
      const { data: g } = await supabase
        .from("incidents")
        .select("id")
        .eq("installation_id", installationId)
        .in("status", ["open", "assigned", "in_progress"])
        .limit(1);
      if (((g as unknown[] | null) ?? []).length > 0) hasOpenIncident = true;
    } catch {
      /* */
    }
  }

  const row: InstallationRow = {
    id: data.id,
    reference_code: data.reference_code,
    status: data.status,
    kind: data.kind,
    installer_user_id: data.installer_user_id,
    customer_id: data.customer_id,
    customer_name: null,
    scheduled_at: data.scheduled_at,
    started_at: data.started_at,
    completed_at: data.completed_at,
    created_at: data.created_at,
    contract_id: data.contract_id,
    address_id: data.address_id,
    has_open_incident: hasOpenIncident,
  };
  const [computed] = computeOperationalAlerts([row]);
  return computed?.alerts ?? [];
}

/**
 * Calcula alertas operativas en memoria sobre la fila ya cargada (sin
 * queries extra). 4 tipos: retrasada (scheduled_at pasada), en curso >4h
 * (started_at antiguo), sin técnico asignado (installer_user_id null en
 * estados activos) e incidencia abierta (ya viene en has_open_incident).
 *
 * Devuelve la misma fila con `alerts: string[]` añadido.
 */
function computeOperationalAlerts(rows: InstallationRow[]): InstallationRow[] {
  const now = Date.now();
  const FOUR_HOURS = 4 * 3600_000;
  return rows.map((r) => {
    const alerts: string[] = [];
    const sched = r.scheduled_at ? new Date(r.scheduled_at).getTime() : null;
    const started = r.started_at ? new Date(r.started_at).getTime() : null;
    const isActiveScheduled = r.status === "scheduled";
    const isInProgress = r.status === "in_progress";
    const isClosed =
      r.status === "completed" || r.status === "cancelled";

    if (isActiveScheduled && sched != null && sched < now) {
      alerts.push("Retrasada");
    }
    if (isInProgress && started != null && now - started > FOUR_HOURS) {
      alerts.push("En curso > 4h");
    }
    if (!isClosed && !r.installer_user_id) {
      alerts.push("Sin técnico asignado");
    }
    if (r.has_open_incident) {
      alerts.push("Incidencia abierta");
    }
    return alerts.length > 0 ? { ...r, alerts } : { ...r, alerts: [] };
  });
}

/**
 * Enriquece cada fila con plan_type del contrato + dirección breve +
 * preferencias horarias del cliente. Para mostrar en /instalaciones.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function attachContractAndAddress(supabase: any, rows: InstallationRow[]): Promise<InstallationRow[]> {
  if (rows.length === 0) return rows;
  const contractIds = Array.from(
    new Set(rows.map((r) => r.contract_id).filter((v): v is string => !!v)),
  );
  const planByContract = new Map<string, "cash" | "rental" | "renting" | null>();
  const prefBySlot = new Map<string, string | null>();
  const prefByDates = new Map<string, string[] | null>();
  if (contractIds.length > 0) {
    try {
      const { data } = await supabase
        .from("contracts")
        .select(
          "id, plan_type, preferred_install_time_slot, preferred_install_dates",
        )
        .in("id", contractIds);
      type C = {
        id: string;
        plan_type: "cash" | "rental" | "renting";
        preferred_install_time_slot: string | null;
        preferred_install_dates: string[] | null;
      };
      for (const c of ((data ?? []) as C[])) {
        planByContract.set(c.id, c.plan_type);
        prefBySlot.set(c.id, c.preferred_install_time_slot);
        prefByDates.set(c.id, c.preferred_install_dates);
      }
    } catch {
      /* fail-soft */
    }
  }
  const addressIds = Array.from(
    new Set(rows.map((r) => r.address_id).filter((v): v is string => !!v)),
  );
  const addrShortById = new Map<string, string>();
  if (addressIds.length > 0) {
    try {
      const { data } = await supabase
        .from("addresses")
        .select("id, street_type, street, street_number, city")
        .in("id", addressIds);
      type A = {
        id: string;
        street_type: string | null;
        street: string | null;
        street_number: string | null;
        city: string | null;
      };
      for (const a of ((data ?? []) as A[])) {
        const street = `${a.street_type ?? ""} ${a.street ?? ""}`.trim();
        const num = a.street_number ? ` ${a.street_number}` : "";
        const city = a.city ? `, ${a.city}` : "";
        addrShortById.set(a.id, `${street}${num}${city}`.trim());
      }
    } catch {
      /* fail-soft */
    }
  }
  return rows.map((r) => ({
    ...r,
    plan_type: r.contract_id ? (planByContract.get(r.contract_id) ?? null) : null,
    address_short: r.address_id ? (addrShortById.get(r.address_id) ?? null) : null,
    preferred_slot: r.contract_id ? (prefBySlot.get(r.contract_id) ?? null) : null,
    preferred_dates: r.contract_id ? (prefByDates.get(r.contract_id) ?? null) : null,
  }));
}

/**
 * Marca `has_open_incident=true` en aquellas instalaciones que tengan al
 * menos una incidencia abierta. Consulta `installation_incidents` con
 * `resolved_at IS NULL` y, defensivamente, `incidents` con status
 * abierto enlazadas por `installation_id`. Fail-soft: si la tabla no
 * existe en BD aún, devuelve los datos sin marcar.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function attachOpenIncidents(supabase: any, rows: InstallationRow[]): Promise<InstallationRow[]> {
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => r.id);
  const withIncident = new Set<string>();

  // 1) installation_incidents (tabla específica, migración 20260504150000)
  try {
    const { data, error } = await supabase
      .from("installation_incidents")
      .select("installation_id")
      .in("installation_id", ids)
      .is("resolved_at", null);
    if (!error) {
      for (const r of (data ?? []) as Array<{ installation_id: string }>) {
        withIncident.add(r.installation_id);
      }
    }
  } catch {
    /* tabla no migrada aún → fallback */
  }

  // 2) Tabla genérica `incidents` con installation_id (siempre existe)
  try {
    const { data } = await supabase
      .from("incidents")
      .select("installation_id")
      .in("installation_id", ids)
      .in("status", ["open", "assigned", "in_progress"]);
    for (const r of (data ?? []) as Array<{ installation_id: string | null }>) {
      if (r.installation_id) withIncident.add(r.installation_id);
    }
  } catch {
    /* no debería fallar; si lo hace, ignoramos */
  }

  return rows.map((r) =>
    withIncident.has(r.id) ? { ...r, has_open_incident: true } : r,
  );
}

/**
 * Resuelve `customer_name` para una lista de installations.
 * - Si tiene `customer_id` → carga el cliente.
 * - Si no, y tiene `free_trial_id` → carga el lead asociado a la prueba.
 *   Así las desinstalaciones de pruebas a leads ya no aparecen como "—".
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolvePartyNames(supabase: any, rows: Array<
  Omit<InstallationRow, "customer_name"> & { free_trial_id?: string | null }
>): Promise<InstallationRow[]> {
  const customerIds = Array.from(
    new Set(rows.map((r) => r.customer_id).filter(Boolean) as string[]),
  );
  const trialIds = Array.from(
    new Set(rows.map((r) => r.free_trial_id).filter((v): v is string => !!v)),
  );
  let nameMap = new Map<string, string>();
  if (customerIds.length > 0) {
    const { data: cs } = await supabase
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .in("id", customerIds);
    type CC = {
      id: string;
      party_kind: "individual" | "company";
      legal_name: string | null;
      trade_name: string | null;
      first_name: string | null;
      last_name: string | null;
    };
    nameMap = new Map(
      ((cs ?? []) as CC[]).map((c) => [
        c.id,
        c.party_kind === "company"
          ? c.trade_name || c.legal_name || "Sin nombre"
          : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Sin nombre",
      ]),
    );
  }
  const trialLeadName = new Map<string, string>();
  if (trialIds.length > 0) {
    // Admin client (2026-11-26): el instalador puede no tener permiso para
    // leer leads y la prueba salía como «—». Los ids vienen de instalaciones
    // que ya ha podido leer, así que no amplía lo que ve.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminNombres = createAdminClient() as any;
    const { data: trials } = await adminNombres
      .from("free_trials")
      .select("id, lead_id")
      .in("id", trialIds);
    const leadIds = Array.from(
      new Set(
        ((trials ?? []) as Array<{ id: string; lead_id: string | null }>)
          .map((t) => t.lead_id)
          .filter((v): v is string => !!v),
      ),
    );
    let leadName = new Map<string, string>();
    if (leadIds.length > 0) {
      const { data: leads } = await adminNombres
        .from("leads")
        .select("id, party_kind, legal_name, trade_name, first_name, last_name")
        .in("id", leadIds);
      type LL = {
        id: string;
        party_kind: "individual" | "company";
        legal_name: string | null;
        trade_name: string | null;
        first_name: string | null;
        last_name: string | null;
      };
      leadName = new Map(
        ((leads ?? []) as LL[]).map((l) => [
          l.id,
          l.party_kind === "company"
            ? l.trade_name || l.legal_name || "Lead"
            : `${l.first_name ?? ""} ${l.last_name ?? ""}`.trim() || "Lead",
        ]),
      );
    }
    for (const t of (trials ?? []) as Array<{
      id: string;
      lead_id: string | null;
    }>) {
      const n = t.lead_id ? leadName.get(t.lead_id) : null;
      if (n) trialLeadName.set(t.id, n);
    }
  }
  return rows.map((r) => {
    let name: string | null = null;
    if (r.customer_id) name = nameMap.get(r.customer_id) ?? null;
    if (!name && r.free_trial_id) {
      name = trialLeadName.get(r.free_trial_id) ?? null;
    }
    return { ...r, customer_name: name } as InstallationRow;
  });
}

/**
 * Lista instalaciones sin agendar (scheduled_at IS NULL) que no están
 * canceladas/completadas. Se usa en /agenda para mostrar todo lo pendiente
 * de programar y en el dashboard del director técnico.
 */
export async function listUnscheduledInstallations(): Promise<InstallationRow[]> {
  const session = await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  const isLevel1 =
    session.is_superadmin || session.roles.includes("company_admin");
  const isTechDirector = session.roles.includes("technical_director");
  if (!isLevel1 && !isTechDirector) return [];

  const { data, error } = await supabase
    .from("installations")
    .select(
      "id, reference_code, status, kind, installer_user_id, customer_id, free_trial_id, scheduled_at, started_at, completed_at, created_at, contract_id, address_id",
    )
    .is("deleted_at", null)
    .is("scheduled_at", null)
    .not("status", "in", "(completed,cancelled)")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;

  const withNames = await resolvePartyNames(supabase, (data ?? []) as Array<
    Omit<InstallationRow, "customer_name"> & { free_trial_id?: string | null }
  >);
  return attachOpenIncidents(supabase, withNames);
}

export async function getInstallation(id: string) {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data, error } = await supabase
    .from("installations")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();
  if (error) throw error;
  const inst = data as Record<string, unknown> & {
    id: string;
    company_id?: string;
    reference_code?: string | null;
    created_at: string;
  };
  // Backfill I-YYYY-NNNN si no tiene código
  if (!inst.reference_code && inst.company_id) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const admin = createAdminClient() as any;
      // Numeración con contador atómico (auditoría 2026-10-01, I25).
      const code = await siguienteReferencia(
        admin,
        inst.company_id,
        "installations",
        "I",
      );
      await admin
        .from("installations")
        .update({ reference_code: code })
        .eq("id", id)
        .eq("company_id", inst.company_id); // defensa en profundidad
      inst.reference_code = code;
    } catch {
      /* fail-soft */
    }
  }
  return inst;
}

export async function getInstallationItems(installationId: string) {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("installation_items")
    .select("id, product_id, quantity, serial_number, notes")
    .eq("installation_id", installationId);
  type Row = {
    id: string;
    product_id: string;
    quantity: number;
    serial_number: string | null;
    notes: string | null;
  };
  const rows = (data ?? []) as Row[];
  // Resolver nombres reales de los productos (antes mostrábamos los 8
  // primeros chars del UUID — confuso para el técnico que esperaba ver
  // "Senda" o "Brisa").
  let nameMap = new Map<string, string>();
  if (rows.length > 0) {
    const ids = Array.from(new Set(rows.map((r) => r.product_id)));
    const { data: prods } = await supabase
      .from("products")
      .select("id, name")
      .in("id", ids);
    nameMap = new Map(
      ((prods ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]),
    );
  }
  return rows.map((r) => ({
    ...r,
    product_name: nameMap.get(r.product_id) ?? "Producto sin nombre",
  })) as Array<Row & { product_name: string }>;
}

export async function getInstallationPhotos(installationId: string) {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("installation_photos")
    .select("id, storage_path, category, caption, taken_at")
    .eq("installation_id", installationId)
    .order("taken_at");
  return (data ?? []) as Array<{
    id: string;
    storage_path: string;
    category: string;
    caption: string | null;
    taken_at: string;
  }>;
}

export async function getInstallationSignatures(installationId: string) {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data } = await supabase
    .from("installation_signatures")
    .select("id, signer_role, signer_name, context, signed_at")
    .eq("installation_id", installationId)
    .order("signed_at");
  return (data ?? []) as Array<{
    id: string;
    signer_role: string;
    signer_name: string;
    context: string | null;
    signed_at: string;
  }>;
}

/**
 * Crea instalación a partir de un contrato firmado/activo.
 * Copia items del contrato y deja en estado unscheduled.
 */
export async function createInstallationFromContract(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");

  // Guard: solo niveles 1-2 (admin/director técnico) pueden crear/programar
  // instalaciones manualmente. El comercial NO. La instalación se crea
  // automáticamente al firmar contrato.
  const isAuthorized =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("technical_director");
  if (!isAuthorized) {
    throw new Error(
      "Solo el admin o director técnico puede generar/programar instalaciones",
    );
  }

  const parsed = parseOrFriendly(installationCreateFromContractSchema, input, "Instalación");

  // Admin client: la policy installations_insert tiene scope que puede
  // bloquear según rol. Como ya hemos validado los permisos arriba,
  // usamos admin para evitar silent fail.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: contract } = await admin
    .from("contracts")
    .select("id, status, customer_id, company_id")
    .eq("id", parsed.contract_id)
    .single();
  if (!contract) throw new Error("Contrato no encontrado");
  const c = contract as {
    id: string;
    status: string;
    customer_id: string;
    company_id: string;
  };
  if (c.company_id !== session.company_id) {
    throw new Error("Contrato de otra empresa");
  }
  if (!["signed", "active"].includes(c.status)) {
    throw new Error("El contrato debe estar firmado o activo");
  }
  // Firma a distancia sin solicitud expresa: no se programa dentro de los 14
  // días del desistimiento sin la confirmación de admin/director.
  if (parsed.scheduled_at) {
    const { exigirInstalacionFueraDePlazo } = await import("@/modules/firma-remota/instalacion-anticipada-servidor");
    await exigirInstalacionFueraDePlazo(admin, {
      companyId: session.company_id,
      session,
      contractId: c.id,
      fecha: parsed.scheduled_at,
      confirmar: parsed.confirmar_solicitud_expresa === true,
    });
  }

  // Varias direcciones (Mario 2026-12-02): en un contrato «una instalación
  // por dirección», una instalación por dirección y SOLO para las líneas que
  // aún no tienen instalación. En cualquier otro contrato (o con el
  // interruptor apagado) manejado = false y sigue lo de siempre.
  {
    const { generarInstalacionesPendientesPorDireccion } = await import(
      "@/modules/contracts/instalaciones-por-direccion-servidor"
    );
    const rep = await generarInstalacionesPendientesPorDireccion(admin, {
      contractId: c.id,
      companyId: session.company_id,
      actorUserId: session.user_id,
      customerId: c.customer_id,
      programacion: {
        scheduled_at: parsed.scheduled_at || null,
        installer_user_id: parsed.installer_user_id || null,
        source_warehouse_id: parsed.source_warehouse_id || null,
      },
    });
    if (rep.manejado) {
      if (rep.ocupado) {
        throw new Error("Se están creando las instalaciones de este contrato. Recarga en unos segundos.");
      }
      if (rep.creadas.length === 0) {
        throw new Error("Todos los equipos de este contrato ya tienen instalación");
      }
      for (const instId of rep.creadas) {
        if (parsed.scheduled_at && parsed.installer_user_id) {
          await admin.from("agenda_events").insert({
            company_id: session.company_id,
            kind: "installation",
            status: "scheduled",
            title: "Instalación programada",
            starts_at: parsed.scheduled_at,
            assigned_user_id: parsed.installer_user_id,
            subject_type: "installation",
            subject_id: instId,
            created_by: session.user_id,
          });
        }
        await admin.from("events").insert({
          company_id: session.company_id,
          subject_type: "installation",
          subject_id: instId,
          kind: "installation.scheduled",
          payload: { contract_id: c.id, scheduled_at: parsed.scheduled_at || null, por_direccion: true },
          actor_user_id: session.user_id,
        });
        if (parsed.scheduled_at && parsed.installer_user_id) {
          await checkStockAndNotifyIfShort(instId);
        }
      }
      revalidatePath("/instalaciones");
      revalidatePath(`/contratos/${c.id}`);
      redirect(`/instalaciones/${rep.creadas[0]}` as never);
    }
  }

  // Verificar que no hay ya instalación para este contrato
  const { count } = await admin
    .from("installations")
    .select("id", { count: "exact", head: true })
    .eq("contract_id", parsed.contract_id)
    .is("deleted_at", null);
  if ((count ?? 0) > 0) throw new Error("Ya existe una instalación para este contrato");

  // Generar reference_code I-YYYY-NNNN con contador atómico (auditoría
  // 2026-10-01, I25: antes max()+1 sin bloqueo y con orden de texto).
  const referenceCode = await siguienteReferencia(
    admin,
    session.company_id,
    "installations",
    "I",
  );

  // Respuesta 4 (2026-12-02): toda instalación nace con dirección. La elegida
  // en el selector (debe ser del cliente) o, si no llega, la del contrato o la
  // principal del cliente.
  const { direccionesDelCliente, direccionPorDefectoDeContrato } = await import(
    "./direccion-instalacion-servidor"
  );
  let addressId: string | null = null;
  if (parsed.address_id) {
    const dirs = await direccionesDelCliente(admin, session.company_id, c.customer_id);
    if (!dirs.some((d) => d.id === parsed.address_id)) {
      throw new Error("La dirección elegida no es de este cliente");
    }
    addressId = parsed.address_id;
  } else {
    addressId = await direccionPorDefectoDeContrato(admin, {
      companyId: session.company_id,
      contractId: c.id,
      customerId: c.customer_id,
    });
  }

  const { data: created, error } = await admin
    .from("installations")
    .insert({
      company_id: session.company_id,
      kind: "normal",
      status: parsed.scheduled_at ? "scheduled" : "unscheduled",
      contract_id: c.id,
      customer_id: c.customer_id,
      address_id: addressId,
      reference_code: referenceCode,
      scheduled_at: parsed.scheduled_at || null,
      installer_user_id: parsed.installer_user_id || null,
      source_warehouse_id: parsed.source_warehouse_id || null,
      assigned_at: parsed.installer_user_id ? new Date().toISOString() : null,
      assigned_by: parsed.installer_user_id ? session.user_id : null,
      created_by: session.user_id,
    })
    .select("id")
    .single();
  if (error) {
    console.error("[createInstallationFromContract] insert failed:", error.message);
    throw new Error(`No se pudo crear la instalación: ${error.message}`);
  }
  const installationId = (created as { id: string }).id;

  // Copiar items del contrato
  const { data: items } = await admin
    .from("contract_items")
    .select("product_id, quantity, display_order, notes")
    .eq("contract_id", c.id);
  type CI = { product_id: string; quantity: number; display_order: number; notes: string | null };
  const list = (items ?? []) as CI[];
  if (list.length > 0) {
    const insIt = await admin
      .from("installation_items")
      .insert(
        list.map((it) => ({
          installation_id: installationId,
          company_id: session.company_id,
          product_id: it.product_id,
          quantity: it.quantity,
          display_order: it.display_order,
          notes: it.notes,
        })),
      )
      .select("id, display_order");
    // Pack: propagar vínculo padre-hijo de contract_items a installation_items.
    if (!insIt.error) {
      const parentSrc = await leerOrigenPack(admin, "contract_items", "contract_id", c.id);
      if (parentSrc) {
        await relinkCopiedItems(
          admin,
          "installation_items",
          session.company_id,
          insIt.data as Array<{ id: string; display_order: number | null }>,
          parentSrc,
        );
      }
    }
  }

  // Si tiene scheduled_at + installer, crear evento agenda
  if (parsed.scheduled_at && parsed.installer_user_id) {
    await admin.from("agenda_events").insert({
      company_id: session.company_id,
      kind: "installation",
      status: "scheduled",
      title: "Instalación programada",
      starts_at: parsed.scheduled_at,
      assigned_user_id: parsed.installer_user_id,
      subject_type: "installation",
      subject_id: installationId,
      created_by: session.user_id,
    });
  }

  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "installation",
    subject_id: installationId,
    kind: "installation.scheduled",
    payload: { contract_id: c.id, scheduled_at: parsed.scheduled_at || null },
    actor_user_id: session.user_id,
  });

  // Si se crea ya programada (fecha + installer), comprobar stock y
  // avisar a admin/director técnico si falta material.
  if (parsed.scheduled_at && parsed.installer_user_id) {
    await checkStockAndNotifyIfShort(installationId);
  }

  revalidatePath("/instalaciones");
  revalidatePath(`/contratos/${c.id}`);
  redirect(`/instalaciones/${installationId}` as never);
}

/**
 * Devuelve por día cuántas instalaciones tiene programadas un instalador
 * (o el conjunto de instaladores si no se filtra). Usado por el calendario
 * de "Programar instalación" para mostrar disponibilidad antes de fijar
 * la fecha. Devuelve un mapa "YYYY-MM-DD" → count.
 */
export async function getInstallerAvailabilityAction(
  installerUserId: string | null,
  fromDate: string, // "YYYY-MM-DD"
  toDate: string, // "YYYY-MM-DD"
): Promise<Record<string, number>> {
  const session = await requireSession();
  if (!session.company_id) return {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  let q = admin
    .from("installations")
    .select("scheduled_at, installer_user_id")
    .eq("company_id", session.company_id) // anti cross-tenant: solo mi empresa
    .gte("scheduled_at", `${fromDate}T00:00:00`)
    .lte("scheduled_at", `${toDate}T23:59:59`)
    .not("status", "in", "(cancelled,completed)")
    .is("deleted_at", null);
  if (installerUserId) q = q.eq("installer_user_id", installerUserId);
  const { data } = await q;
  const map: Record<string, number> = {};
  for (const row of (data ?? []) as Array<{ scheduled_at: string }>) {
    const d = new Date(row.scheduled_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    map[key] = (map[key] ?? 0) + 1;
  }
  return map;
}

/**
 * Cambia la prioridad de una instalación. Solo admin / director técnico.
 * Defensivo: si la columna no existe todavía (migración pendiente),
 * devuelve un error claro en vez de romper.
 */
export async function setInstallationPriorityAction(
  installationId: string,
  priority: "low" | "normal" | "high" | "urgent",
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const allowed =
      session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("technical_director");
    if (!allowed) {
      return {
        ok: false,
        error: "Solo admin o director técnico puede cambiar la prioridad.",
      };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { error } = await admin
      .from("installations")
      .update({ priority })
      .eq("id", installationId)
      .eq("company_id", session.company_id);
    if (error) {
      if (/column .* does not exist|schema cache/i.test(error.message ?? "")) {
        return {
          ok: false,
          error:
            "La columna priority aún no se ha aplicado. Migra 20260619200000_installation_priority.sql.",
        };
      }
      return { ok: false, error: error.message };
    }
    revalidatePath(`/instalaciones/${installationId}`);
    revalidatePath("/instalaciones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Versión "result pattern" — no lanza error, devuelve {ok, error} con
 * mensaje real (Next.js redacta thrown Error.message en producción).
 */
export async function updateInstallationSafeAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateInstallationAction(input);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Error al actualizar la instalación",
    };
  }
}

export async function updateInstallationAction(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");

  // Solo niveles 1-2 (admin / director técnico) pueden programar/editar.
  const isAuthorized =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("technical_director");
  if (!isAuthorized) {
    throw new Error(
      "Solo el admin o director técnico puede programar/editar instalaciones",
    );
  }

  const parsed = parseOrFriendly(installationUpdateSchema, input, "Instalación");
  // Validación: no permitir agendar en el pasado (decisión 2026-05-19).
  // Margen de 1 min para evitar carreras por desfase de reloj cliente.
  if (parsed.scheduled_at) {
    const dt = new Date(parsed.scheduled_at);
    if (!isNaN(dt.getTime()) && dt.getTime() < Date.now() - 60 * 1000) {
      throw new Error(
        "No puedes agendar una instalación en el pasado. Elige una fecha y hora futura.",
      );
    }
  }
  // Admin client: la policy installations_update por scope puede bloquear.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // Firma a distancia sin solicitud expresa: no se programa dentro de los 14
  // días del desistimiento sin la confirmación de admin/director.
  if (parsed.scheduled_at) {
    const { exigirInstalacionFueraDePlazo } = await import("@/modules/firma-remota/instalacion-anticipada-servidor");
    await exigirInstalacionFueraDePlazo(admin, {
      companyId: session.company_id,
      session,
      installationId: parsed.id,
      fecha: parsed.scheduled_at,
      confirmar: parsed.confirmar_solicitud_expresa === true,
    });
  }
  const update: Record<string, unknown> = {};
  if (parsed.scheduled_at !== undefined) update.scheduled_at = parsed.scheduled_at || null;
  if (parsed.installer_user_id !== undefined) {
    update.installer_user_id = parsed.installer_user_id || null;
    update.assigned_at = parsed.installer_user_id ? new Date().toISOString() : null;
    update.assigned_by = parsed.installer_user_id ? session.user_id : null;
  }
  if (parsed.preferred_time_slot !== undefined)
    update.preferred_time_slot = parsed.preferred_time_slot || null;
  if (Object.keys(update).length === 0) return;
  // Pasar a scheduled si hay fecha. El instalador puede asignarse luego.
  if (update.scheduled_at) update.status = "scheduled";

  // SEGURIDAD: admin client salta RLS → filtramos por company_id.
  const { error } = await admin
    .from("installations")
    .update(update)
    .eq("id", parsed.id)
    .eq("company_id", session.company_id);
  if (error) {
    console.error("[updateInstallation] update failed:", error.message);
    throw new Error(`No se pudo actualizar: ${error.message}`);
  }

  // Si pasó a scheduled, comprobar stock + crear/actualizar evento agenda.
  if (update.status === "scheduled") {
    await checkStockAndNotifyIfShort(parsed.id);
    await upsertAgendaEventForInstallation(parsed.id).catch((e) =>
      console.error("[updateInstallation] agenda upsert failed:", e),
    );
  }

  // Instalación de una prueba gratuita: la prueba se queda con la misma
  // fecha e instalador, y la cita se mueve aunque solo cambie el instalador.
  {
    const { copiarCambioAPrueba } = await import("@/modules/free-trials/instalacion-prueba");
    await copiarCambioAPrueba(admin, {
      companyId: session.company_id,
      installationId: parsed.id,
      ...(update.scheduled_at !== undefined
        ? { scheduledAt: (update.scheduled_at as string | null) ?? null }
        : {}),
      ...(update.installer_user_id !== undefined
        ? { installerId: (update.installer_user_id as string | null) ?? null }
        : {}),
      moverCita: update.status !== "scheduled",
    });
  }

  revalidatePath(`/instalaciones/${parsed.id}`);
}

/**
 * Comprueba stock disponible para los items de la instalación. Si en
 * el almacén origen (o en cualquier almacén si no hay origen asignado)
 * falta material, notifica a admin y director técnico para que generen
 * orden de carga / pedido.
 *
 * No bloquea la programación — sólo avisa. Es informativo.
 */
/**
 * Wrapper público — nunca lanza. Si algo falla (tabla, bucket, permisos),
 * silenciamos para que el flujo de programación no se rompa por un
 * efecto secundario informativo.
 */
async function checkStockAndNotifyIfShort(installationId: string): Promise<void> {
  try {
    await checkStockAndNotifyIfShortInner(installationId);
  } catch {
    /* no-op */
  }
}

/** Crea o actualiza el evento de agenda asociado a la instalación.
 *  Se llama al pasar la instalación a `scheduled` (cuando admin/nivel 2
 *  agenda). NO se llama al firmar el contrato — la firma deja la
 *  instalación unscheduled y sin evento en agenda. */
async function upsertAgendaEventForInstallation(
  installationId: string,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: inst } = await admin
    .from("installations")
    .select(
      "id, company_id, reference_code, scheduled_at, installer_user_id, created_by, customer_id",
    )
    .eq("id", installationId)
    .maybeSingle();
  const i = inst as
    | {
        id: string;
        company_id: string;
        reference_code: string | null;
        scheduled_at: string | null;
        installer_user_id: string | null;
        created_by: string | null;
        customer_id: string | null;
      }
    | null;
  if (!i || !i.scheduled_at) return;
  const startsAt = new Date(i.scheduled_at).toISOString();
  const endsAt = new Date(
    new Date(i.scheduled_at).getTime() + 2 * 60 * 60 * 1000,
  ).toISOString();
  // Resolver nombre cliente para que aparezca en la agenda junto al nº instalación.
  let customerLabel: string | null = null;
  if (i.customer_id) {
    const { data: cust } = await admin
      .from("customers")
      .select("trade_name, legal_name, first_name, last_name")
      .eq("id", i.customer_id)
      .maybeSingle();
    const cu = cust as
      | {
          trade_name: string | null;
          legal_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }
      | null;
    if (cu) {
      customerLabel =
        cu.trade_name ||
        cu.legal_name ||
        `${cu.first_name ?? ""} ${cu.last_name ?? ""}`.trim() ||
        null;
    }
  }
  const refLabel = i.reference_code ?? installationId.slice(0, 8);
  const title = customerLabel
    ? `Instalación · ${refLabel} · ${customerLabel}`
    : `Instalación · ${refLabel}`;

  const { data: existing } = await admin
    .from("agenda_events")
    .select("id")
    .eq("subject_type", "installation")
    .eq("subject_id", installationId)
    .maybeSingle();

  if (existing) {
    await admin
      .from("agenda_events")
      .update({
        starts_at: startsAt,
        ends_at: endsAt,
        title,
        status: "scheduled",
        assigned_user_id: i.installer_user_id ?? null,
      })
      .eq("id", (existing as { id: string }).id);
  } else {
    await admin.from("agenda_events").insert({
      company_id: i.company_id,
      kind: "installation",
      status: "scheduled",
      title,
      starts_at: startsAt,
      ends_at: endsAt,
      assigned_user_id: i.installer_user_id ?? null,
      created_by: i.created_by,
      subject_type: "installation",
      subject_id: installationId,
    });
  }
}

async function checkStockAndNotifyIfShortInner(installationId: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: inst } = await admin
    .from("installations")
    .select(
      "id, company_id, reference_code, source_warehouse_id, scheduled_at, customer_id",
    )
    .eq("id", installationId)
    .single();
  const i = inst as
    | {
        id: string;
        company_id: string;
        reference_code: string | null;
        source_warehouse_id: string | null;
        scheduled_at: string | null;
        customer_id: string | null;
      }
    | null;
  if (!i) return;

  // Empresa con los avisos de stock apagados (Mario 2026-11-26: trabajan sin
  // llevar el stock en la app). Ni incidencia de falta de stock —bloquearía
  // iniciar el parte— ni aviso.
  {
    const { avisosStockApagados } = await import("@/modules/notifications/avisos-desactivados");
    if (await avisosStockApagados(admin, i.company_id)) return;
  }

  // Items requeridos
  const { data: items } = await admin
    .from("installation_items")
    .select("product_id, quantity")
    .eq("installation_id", installationId);
  type IT = { product_id: string; quantity: number };
  const list = (items ?? []) as IT[];
  if (list.length === 0) return;

  const productIds = Array.from(new Set(list.map((it) => it.product_id)));

  // Stock total (todos los almacenes activos) o sólo del origen si está asignado
  let stockQuery = admin
    .from("warehouse_stock")
    .select("product_id, quantity, warehouse_id")
    .in("product_id", productIds);
  if (i.source_warehouse_id) {
    stockQuery = stockQuery.eq("warehouse_id", i.source_warehouse_id);
  }
  const { data: stockRows } = await stockQuery;
  type SR = { product_id: string; quantity: number; warehouse_id: string };
  const stockMap = new Map<string, number>();
  for (const s of (stockRows ?? []) as SR[]) {
    stockMap.set(s.product_id, (stockMap.get(s.product_id) ?? 0) + (s.quantity ?? 0));
  }

  // Detectar shortages
  const shortages: Array<{ product_id: string; required: number; available: number }> = [];
  for (const it of list) {
    const have = stockMap.get(it.product_id) ?? 0;
    if (have < it.quantity) {
      shortages.push({
        product_id: it.product_id,
        required: it.quantity,
        available: have,
      });
    }
  }
  if (shortages.length === 0) return;

  // Resolver nombres de productos
  const { data: prods } = await admin
    .from("products")
    .select("id, name")
    .in(
      "id",
      shortages.map((s) => s.product_id),
    );
  const nameMap = new Map(
    ((prods ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]),
  );

  const lines = shortages.map(
    (s) =>
      `${nameMap.get(s.product_id) ?? s.product_id}: faltan ${s.required - s.available} (req ${s.required}, hay ${s.available})`,
  );
  const body = lines.join(" · ");

  // Crear/actualizar incidencia formal en installation_incidents.
  // Idempotente: si ya existe una incidencia abierta de stock_shortage,
  // actualizamos el `description` SIN insertar nuevo evento en timeline.
  // Si NO existe, creamos incidencia + evento (primera vez).
  // Esto evita la avalancha de eventos repetidos cada vez que se recalcula
  // el stock (decisión 2026-05-19).
  let createdNew = false;
  try {
    const { data: existing } = await admin
      .from("installation_incidents")
      .select("id")
      .eq("installation_id", installationId)
      .in("kind", ["stock_shortage", "missing_material"])
      .is("resolved_at", null)
      .maybeSingle();
    if (existing) {
      await admin
        .from("installation_incidents")
        .update({ description: body, kind: "stock_shortage" })
        .eq("id", (existing as { id: string }).id);
    } else {
      createdNew = true;
      const insRes = await admin.from("installation_incidents").insert({
        company_id: i.company_id,
        installation_id: installationId,
        kind: "stock_shortage",
        description: body,
        reported_by: null,
      });
      if (insRes.error && /check constraint|installation_incidents_kind_check/i.test(insRes.error.message ?? "")) {
        await admin.from("installation_incidents").insert({
          company_id: i.company_id,
          installation_id: installationId,
          kind: "missing_material",
          description: `[Stock insuficiente] ${body}`,
          reported_by: null,
        });
      }
    }
  } catch (e) {
    console.error("[stockShortage] installation_incidents upsert:", e);
  }

  // Event timeline + notificación SOLO si se creó incidencia nueva.
  if (createdNew) {
    try {
      await admin.from("events").insert({
        company_id: i.company_id,
        subject_type: "installation",
        subject_id: installationId,
        kind: "installation.stock_shortage",
        payload: {
          shortages,
          scheduled_at: i.scheduled_at,
          source_warehouse_id: i.source_warehouse_id,
        },
        actor_user_id: null,
      });
    } catch {
      /* */
    }
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      await notifyByRoles(
        i.company_id,
        ["company_admin", "technical_director"],
        {
          kind: "installation.stock_shortage",
          severity: "warning",
          title: "⚠ Stock insuficiente para instalación programada",
          body: `${i.reference_code ?? "Instalación"}: ${body}`,
          subject_type: "installation",
          subject_id: installationId,
          action_url: `/instalaciones/${installationId}`,
        },
      );
    } catch {
      /* no-op */
    }
  }
}

export async function startInstallation(input: unknown) {
  const session = await requireSession();
  const parsed = parseOrFriendly(startInstallationSchema, input, "Iniciar parte");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const now = new Date().toISOString();

  // Distancia a la dirección registrada. Si supera el umbral configurable
  // por empresa (default 200 m), registramos event + notif a admin / dir
  // técnico. NO bloquea el inicio del parte (anti-fraude soft).
  let distanceM: number | null = null;
  if (parsed.geo_lat != null && parsed.geo_lng != null && session.company_id) {
    try {
      const { data: inst } = await supabase
        .from("installations")
        .select("address_id, customer_id, reference_code")
        .eq("id", parsed.id)
        .maybeSingle();
      const addrId = (inst as { address_id: string | null } | null)?.address_id;
      if (addrId) {
        const { data: addr } = await supabase
          .from("addresses")
          .select("latitude, longitude")
          .eq("id", addrId)
          .maybeSingle();
        const lat = (addr as { latitude: number | null } | null)?.latitude;
        const lng = (addr as { longitude: number | null } | null)?.longitude;
        if (lat != null && lng != null) {
          distanceM = haversineMeters(
            parsed.geo_lat,
            parsed.geo_lng,
            Number(lat),
            Number(lng),
          );
        }
      }
      let threshold = 200;
      try {
        const { data: cs } = await supabase
          .from("company_settings")
          .select("geo_max_distance_start_m")
          .eq("company_id", session.company_id)
          .maybeSingle();
        const row = (cs ?? null) as
          | { geo_max_distance_start_m: number | null }
          | null;
        if (row?.geo_max_distance_start_m != null) {
          threshold = Number(row.geo_max_distance_start_m);
        }
      } catch {
        /* default */
      }
      if (distanceM != null && distanceM > threshold) {
        await supabase.from("events").insert({
          company_id: session.company_id,
          subject_type: "installation",
          subject_id: parsed.id,
          kind: "installation.start_far_from_address",
          payload: {
            distance_m: Math.round(distanceM),
            threshold_m: threshold,
          },
          actor_user_id: session.user_id,
        });
        try {
          const { notifyByRoles } = await import(
            "@/modules/notifications/notifier"
          );
          await notifyByRoles(
            session.company_id,
            ["company_admin", "technical_director"],
            {
              kind: "installation.start_far_from_address",
              severity: "warning",
              title: "Inicio de instalación lejos de la dirección",
              body: `Un técnico ha iniciado un parte a ${Math.round(distanceM)} m de la dirección registrada (umbral: ${threshold} m). Revísalo.`,
              subject_type: "installation",
              subject_id: parsed.id,
              action_url: `/instalaciones/${parsed.id}`,
            },
          );
        } catch {
          /* no-op */
        }
      }
    } catch {
      /* fail-soft */
    }
  }

  const { error } = await supabase
    .from("installations")
    .update({
      status: "in_progress",
      started_at: now,
      geo_started_lat: parsed.geo_lat ?? null,
      geo_started_lng: parsed.geo_lng ?? null,
      geo_distance_to_address_m:
        distanceM != null ? Math.round(distanceM) : null,
    })
    .eq("id", parsed.id);
  if (error) throw new Error(error.message);

  // installation_steps_log se DROPEÓ en la migración 20260507100000; la
  // timeline vive ahora en `events`. Antes este insert fallaba en silencio.
  try {
    await supabase.from("events").insert({
      company_id: session.company_id,
      subject_type: "installation",
      subject_id: parsed.id,
      kind: "installation.started",
      payload: {
        geo: { lat: parsed.geo_lat ?? null, lng: parsed.geo_lng ?? null },
      },
      actor_user_id: session.user_id,
    });
  } catch {
    /* fail-soft: el inicio del parte no debe romperse por la timeline */
  }

  await supabase.from("events").insert({
    company_id: session.company_id!,
    subject_type: "installation",
    subject_id: parsed.id,
    kind: "installation.started",
    payload: {},
    actor_user_id: session.user_id,
  });

  revalidatePath(`/instalaciones/${parsed.id}`);
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export async function pauseInstallation(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Seguridad multi-empresa: el admin client salta RLS, así que filtramos
  // SIEMPRE por company_id para que no se pueda pausar una instalación ajena.
  await assertInstallationAssignee(id, session);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  await admin
    .from("installations")
    .update({ status: "paused" })
    .eq("id", id)
    .eq("company_id", session.company_id);
  // installation_steps_log fue dropeada en migración 20260507100000;
  // los eventos viven ahora en `events`. Los wizards ya escriben allí.
  revalidatePath(`/instalaciones/${id}`);
}

export async function resumeInstallation(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  await assertInstallationAssignee(id, session);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  await admin
    .from("installations")
    .update({ status: "in_progress" })
    .eq("id", id)
    .eq("company_id", session.company_id);
  revalidatePath(`/instalaciones/${id}`);
}

export async function reportDamageOrDrilling(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const parsed = parseOrFriendly(installationStepSchema, input, "Estado parte");
  await assertInstallationAssignee(parsed.installation_id, session);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const update: Record<string, unknown> = {};
  if (parsed.has_previous_damage !== undefined)
    update.has_previous_damage = parsed.has_previous_damage;
  if (parsed.needs_countertop_drilling !== undefined)
    update.needs_countertop_drilling = parsed.needs_countertop_drilling;
  if (Object.keys(update).length > 0) {
    await admin
      .from("installations")
      .update(update)
      .eq("id", parsed.installation_id)
      .eq("company_id", session.company_id);
  }
  // installation_steps_log dropeada — los wizards escriben en `events`.
  revalidatePath(`/instalaciones/${parsed.installation_id}`);
}

/**
 * Registra en error_reports un fallo de "bookkeeping" de una instalación que,
 * POR DISEÑO, NO debe tumbar la finalización (stock / alta de equipo). Convierte
 * lo que antes era un console.error invisible en un incidente visible y
 * reconciliable (aparece en el ranking de auto-errores del superadmin), SIN
 * cambiar el flujo. Nunca lanza (try/catch propio).
 */
async function recordInstallDataIssue(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string | null,
  userId: string | null,
  fingerprint: string,
  message: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await admin.from("error_reports").insert({
      company_id: companyId,
      reported_by: userId,
      severity: "high",
      source: "auto_toast",
      fingerprint, // estable por tipo de fallo → agrupa en el ranking de auto-errores
      message: message.slice(0, 2000),
      technical_payload: payload,
    });
  } catch (e) {
    console.error("[recordInstallDataIssue] no se pudo registrar el incidente:", e);
  }

  // D1 (audit 2026-07-09): además de error_reports (visible al superadmin en
  // /superadmin/errores), avisar al admin/técnico de la EMPRESA para que
  // reconcilien su inventario. Fail-soft: nunca tumba la finalización.
  if (companyId) {
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      const installId =
        typeof payload.installation_id === "string" ? payload.installation_id : null;
      await notifyByRoles(companyId, ["company_admin", "technical_director"], {
        kind: "installation.data_issue",
        severity: "warning",
        title: "Descuadre al completar una instalación",
        body: message.slice(0, 300),
        subject_type: "installation",
        subject_id: installId,
        action_url: installId ? `/instalaciones/${installId}` : null,
      });
    } catch (e) {
      console.error("[recordInstallDataIssue] no se pudo notificar al admin:", e);
    }
  }
}

export async function completeInstallation(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const parsed = parseOrFriendly(completeInstallationSchema, input, "Cerrar instalación");
  // Admin client para todo el flow: el instalador (nivel 3) tiene
  // policy installations_update por scope que solo cubre las suyas.
  // Las INSERT a customer_equipment, agenda_events, events también
  // pueden bloquear silentmente. SEGURIDAD: el admin client salta RLS, así
  // que el SELECT inicial DEBE filtrar por company_id y abortar si no es de
  // tu empresa; de él cuelga todo el resto del flujo (stock, equipos,
  // activación de contrato, puntos), que escribe con session.company_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const now = new Date();
  const nowIso = now.toISOString();

  // Calcular duración si tenemos started_at
  const { data: inst } = await admin
    .from("installations")
    .select(
      "started_at, scheduled_at, company_id, reference_code, installer_user_id, contract_id, customer_id, address_id, kind, notes, free_trial_id",
    )
    .eq("id", parsed.id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!inst) throw new Error("Instalación no encontrada o no pertenece a tu empresa");
  // Solo el instalador asignado (o nivel 1/2) cierra el parte (2026-11-12).
  assertTrabajoAsignado(
    session,
    (inst as { installer_user_id: string | null }).installer_user_id,
    "instalación",
  );
  // La prueba gratuita se instala desde su ficha (firma, stock de la
  // furgoneta, días de prueba). Cerrarla aquí descontaría el stock dos veces
  // y la prueba no se enteraría (Mario 2026-11-26).
  if ((inst as { kind: string }).kind === "free_trial") {
    throw new Error(
      "Esta instalación es de una prueba gratuita: márcala como instalada desde la ficha de la prueba.",
    );
  }
  // Firma a distancia sin solicitud expresa: no se cierra dentro de los 14
  // días del desistimiento sin la confirmación previa de admin/director (el
  // técnico no puede saltárselo: aquí nunca se confirma).
  if ((inst as { kind: string }).kind === "normal" && (inst as { contract_id: string | null }).contract_id) {
    const { exigirInstalacionFueraDePlazo } = await import("@/modules/firma-remota/instalacion-anticipada-servidor");
    await exigirInstalacionFueraDePlazo(admin, {
      companyId: session.company_id,
      session,
      contractId: (inst as { contract_id: string }).contract_id,
      fecha: now,
    });
  }
  // Cobro al cerrar (respuestas 1 y 2 de Mario, 2026-12-02), validado
  // también aquí y no solo en el navegador: una instalación normal no se
  // cierra con pagos sin cobrar salvo que vengan marcados «Pago en oficina».
  // Domiciliados, ya cobrados y cuotas periódicas no cuentan. Se respeta el
  // alcance «solo esta / todo» de los contratos por dirección.
  const instCobro = inst as { kind: string; contract_id: string | null; customer_id: string | null };
  let pagosAOficina: Awaited<
    ReturnType<typeof import("./cobro-cierre-servidor").validarCobrosAlCerrar>
  > = [];
  if (instCobro.kind === "normal" && instCobro.contract_id) {
    const { validarCobrosAlCerrar } = await import("./cobro-cierre-servidor");
    pagosAOficina = await validarCobrosAlCerrar(admin, {
      companyId: session.company_id,
      contractId: instCobro.contract_id,
      installationId: parsed.id,
      alcance: parsed.alcance_cobro ?? "esta",
      enOficina: parsed.pagos_en_oficina ?? [],
    });
  }

  const startTs = (inst as { started_at: string | null })?.started_at;
  const durationSec = startTs
    ? Math.floor((now.getTime() - new Date(startTs).getTime()) / 1000)
    : null;

  // Compare-and-set (auditoría 2026-10-01, C7): solo cierra si NO estaba ya
  // completada ni cancelada. Un doble envío (el técnico pulsa "Finalizar" dos
  // veces con mala cobertura) descontaba el stock dos veces, duplicaba los
  // equipos del cliente y los mantenimientos. Si la fila no cambia, la
  // segunda llamada sale sin efectos secundarios. [decide] Si la primera
  // llamada se quedó a medias tras cambiar el estado, el reintento NO rehace
  // los pasos siguientes: preferimos un paso pendiente (visible) a un stock
  // descontado dos veces (invisible).
  const { data: cerradas, error: errCierre } = await admin
    .from("installations")
    .update({
      status: "completed",
      completed_at: nowIso,
      duration_seconds: durationSec,
      geo_completed_lat: parsed.geo_lat ?? null,
      geo_completed_lng: parsed.geo_lng ?? null,
      // En una desinstalación se CONSERVAN las notas originales (destino y
      // #UUID de cada equipo): el cierre las lee justo después. Antes el
      // parte del wizard las sustituía y el equipo no se daba de baja ni
      // volvía el stock.
      // Las notas NUNCA se borran (Mario 2026-12-03): las de la orden se
      // conservan y las del técnico se añaden debajo con fecha y autor.
      notes: notasAlCerrar(
        (inst as { kind: string | null }).kind ?? "",
        (inst as { notes: string | null }).notes,
        parsed.notes,
        { fecha: now, autor: autorDeSesion(session) },
      ),
    })
    .eq("id", parsed.id)
    .eq("company_id", session.company_id)
    .not("status", "in", "(completed,cancelled)")
    .select("id");
  if (errCierre) throw new Error(`No se pudo cerrar la instalación: ${errCierre.message}`);
  if (!cerradas || (cerradas as unknown[]).length === 0) {
    // Ya estaba completada (doble envío) o cancelada: nada más que hacer.
    revalidatePath(`/instalaciones/${parsed.id}`);
    return;
  }
  // installation_steps_log dropeada — los wizards escriben en `events`.

  // Anti-fraude Roads API (decisión usuario, feature opcional). Si la
  // empresa tiene `anti_fraud_roads` activado, verificamos que las
  // coordenadas de cierre están realmente sobre una calle. Si el snap
  // está a >300 m, registramos un evento informativo para revisión
  // manual (no bloquea el cierre — preferimos no romper la firma).
  const companyIdForRoads = (inst as { company_id: string | null } | null)
    ?.company_id;
  if (
    companyIdForRoads &&
    parsed.geo_lat != null &&
    parsed.geo_lng != null
  ) {
    try {
      // Umbral configurable por empresa (default 300 m si no aplicada
      // la migración 20260524190000 o columna ausente).
      let threshold = 300;
      try {
        const { data: cs } = await admin
          .from("company_settings")
          .select("geo_off_road_threshold_m")
          .eq("company_id", companyIdForRoads)
          .maybeSingle();
        const row = (cs ?? null) as
          | { geo_off_road_threshold_m: number | null }
          | null;
        if (row?.geo_off_road_threshold_m != null) {
          threshold = Number(row.geo_off_road_threshold_m);
        }
      } catch {
        /* default */
      }
      const { snapToRoadWithGoogle } = await import(
        "@/shared/lib/google-maps/routes"
      );
      const snap = await snapToRoadWithGoogle({
        companyId: companyIdForRoads,
        userId: session.user_id,
        lat: parsed.geo_lat,
        lng: parsed.geo_lng,
      });
      if (snap && snap.distanceM > threshold) {
        await admin.from("events").insert({
          company_id: companyIdForRoads,
          subject_type: "installation",
          subject_id: parsed.id,
          kind: "installation.geo_off_road",
          payload: {
            given: { lat: parsed.geo_lat, lng: parsed.geo_lng },
            snapped: { lat: snap.lat, lng: snap.lng },
            distance_m: Math.round(snap.distanceM),
            threshold_m: threshold,
          },
          actor_user_id: session.user_id,
        });
        // Notif a admin + director técnico
        try {
          const { notifyByRoles } = await import(
            "@/modules/notifications/notifier"
          );
          await notifyByRoles(
            companyIdForRoads,
            ["company_admin", "technical_director"],
            {
              kind: "installation.geo_off_road",
              severity: "warning",
              title: "GPS sospechoso al cerrar instalación",
              body: `El técnico cerró el parte a ${Math.round(snap.distanceM)} m de la calle más cercana (umbral: ${threshold} m). Revísalo en /instalaciones/anti-fraude.`,
              subject_type: "installation",
              subject_id: parsed.id,
              action_url: `/instalaciones/${parsed.id}`,
            },
          );
        } catch {
          /* no-op */
        }
      }
    } catch {
      /* fail-soft */
    }
  }

  // Incidencia silenciosa si se completó FUERA DE HORARIO programado.
  // Umbral: completed_at > scheduled_at + 30 min. Notifica admin/director
  // técnico SIN bloquear el cierre del parte (decisión 2026-05-19).
  const scheduledAt = (inst as { scheduled_at: string | null } | null)
    ?.scheduled_at;
  const companyId = (inst as { company_id: string | null } | null)?.company_id;
  const referenceCode = (inst as { reference_code: string | null } | null)
    ?.reference_code;
  if (scheduledAt && companyId) {
    const expected = new Date(scheduledAt).getTime();
    const lateMs = now.getTime() - expected - 30 * 60 * 1000;
    if (lateMs > 0) {
      const lateMin = Math.round(lateMs / 60000);
      try {
        await admin.from("events").insert({
          company_id: companyId,
          subject_type: "installation",
          subject_id: parsed.id,
          kind: "installation.late_completion",
          payload: {
            scheduled_at: scheduledAt,
            completed_at: nowIso,
            late_minutes: lateMin,
          },
          actor_user_id: null,
        });
      } catch {
        /* */
      }
      try {
        const { notifyByRoles } = await import("@/modules/notifications/notifier");
        await notifyByRoles(
          companyId,
          ["company_admin", "technical_director"],
          {
            kind: "installation.late_completion",
            severity: "warning",
            title: "Instalación completada fuera de horario",
            body: `${referenceCode ?? "Instalación"}: completada ${lateMin} min después de la hora programada.`,
            subject_type: "installation",
            subject_id: parsed.id,
            action_url: `/instalaciones/${parsed.id}`,
          },
        );
      } catch {
        /* no-op */
      }
    }
  }

  const i = inst as {
    contract_id: string | null;
    customer_id: string | null;
    address_id: string | null;
    kind: "normal" | "free_trial" | "relocation" | "uninstall";
    notes: string | null;
    free_trial_id: string | null;
  };

  // ===== Fork por tipo =====
  if (i.kind === "uninstall") {
    // Devuelve stock al almacén destino y desactiva los equipos.
    try {
      const mod = await import("@/modules/customers/retirada-cierre-servidor");
      // Descarga (2026-12-03): el equipo va al almacén que elige el técnico;
      // si no llega aparte (página vieja), se lee de sus notas de cierre.
      const { almacenDescargaDeNotas } = await import("@/modules/customers/retirada-logica");
      await mod.processUninstallCompletion(parsed.id, {
        descarga: {
          almacen_elegido_id: parsed.almacen_descarga_id ?? almacenDescargaDeNotas(parsed.notes),
        },
      });
    } catch (e) {
      console.error("[completeInstallation] uninstall flow:", e);
    }
    // Si esta desinstalación viene de una PRUEBA GRATUITA → marcar la
    // prueba como `removed` y registrar el evento. Sin esto la prueba
    // quedaría "installed" para siempre aunque el equipo ya se devolvió.
    if (i.free_trial_id) {
      try {
        const ftMod = await import("@/modules/free-trials/uninstall-actions");
        await ftMod.processFreeTrialUninstallCompletion(parsed.id);
        revalidatePath(`/pruebas-gratuitas/${i.free_trial_id}`);
        revalidatePath("/pruebas-gratuitas");
      } catch (e) {
        console.error("[completeInstallation] free-trial uninstall hook:", e);
      }
    }
    // Contratos y mantenimientos del equipo: los gestiona el cierre común
    // (aplicarCierreRetirada → dejarDeCobrarEquipos): se deja de cobrar.
    revalidatePath(`/instalaciones/${parsed.id}`);
    revalidatePath(i.customer_id ? `/clientes/${i.customer_id}` : "/clientes");
    return;
  }

  if (i.kind === "relocation") {
    // No decrementa stock — el equipo solo cambia de dirección.
    // Resolución del customer_equipment_id:
    //  1) Preferimos el evento `equipment.relocation_requested` (payload
    //     estructurado, no depende del parseo de notes).
    //  2) Fallback: regex sobre notes (compat con instalaciones anteriores
    //     al cambio).
    let eqId: string | null = null;
    try {
      const { data: evt } = await admin
        .from("events")
        .select("payload")
        .eq("kind", "equipment.relocation_requested")
        .filter("payload->>installation_id", "eq", parsed.id)
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const pl = (evt as { payload: { customer_equipment_id?: string } | null } | null)?.payload;
      if (pl?.customer_equipment_id) eqId = pl.customer_equipment_id;
    } catch {
      /* fall through al fallback */
    }
    if (!eqId) {
      const eqMatch = i.notes?.match(/customer_equipment_id=([0-9a-f-]{36})/i);
      if (eqMatch) eqId = eqMatch[1] ?? null;
    }
    if (eqId && i.address_id) {
      try {
        await admin
          .from("customer_equipment")
          .update({ address_id: i.address_id })
          .eq("id", eqId);
      } catch (e) {
        console.error("[completeInstallation] relocation address update:", e);
      }
    }
    revalidatePath(`/instalaciones/${parsed.id}`);
    revalidatePath(i.customer_id ? `/clientes/${i.customer_id}` : "/clientes");
    return;
  }

  // Pagos dejados para la oficina: se marcan (siguen pendientes) y se avisa
  // a administración. Solo tras cerrar de verdad (el compare-and-set de
  // arriba): un doble envío no vuelve a avisar.
  if (pagosAOficina.length > 0 && i.contract_id) {
    try {
      const { marcarPagosEnOficina } = await import("./cobro-cierre-servidor");
      await marcarPagosEnOficina(admin, {
        companyId: session.company_id,
        contractId: i.contract_id,
        customerId: i.customer_id,
        installationId: parsed.id,
        userId: session.user_id,
        pagos: pagosAOficina,
      });
    } catch (e) {
      console.error("[completeInstallation] pago en oficina:", e);
    }
  }

  // ===== Flujo normal: decrementar stock + crear customer_equipment =====
  // Respuesta 3 (2026-12-02): sale de la furgoneta del técnico; lo que no
  // tenga, del almacén que diga en «¿De dónde lo has cogido?».
  try {
    await decrementStockForInstallation(parsed.id, parsed.origenes_stock ?? []);
  } catch (e) {
    // Por diseño el stock NO tumba la finalización, pero registramos el fallo
    // para poder reconciliarlo (antes era un catch silencioso).
    await recordInstallDataIssue(
      admin,
      session.company_id,
      session.user_id,
      "install_stock_decrement_failed",
      `Fallo al decrementar stock al completar la instalación ${parsed.id}`,
      { installation_id: parsed.id, error: e instanceof Error ? e.message : String(e) },
    );
  }

  if (i.customer_id) {
    // Cargar items con info de pack (parent_item_id) y cantidad. Defensivo: si la
    // columna parent_item_id no existe todavía, caemos al SELECT básico de siempre.
    type II = {
      id: string;
      product_id: string;
      serial_number: string | null;
      quantity: number;
      parent_item_id: string | null;
      display_order: number | null;
      pack_role?: string | null;
    };
    let list: II[] = [];
    {
      // pack_role (migración 20261127100000) primero; sin ella, sin rol.
      let rich = await admin
        .from("installation_items")
        .select("id, product_id, serial_number, quantity, parent_item_id, display_order, pack_role")
        .eq("installation_id", parsed.id)
        .order("display_order");
      if (rich.error) {
        rich = await admin
          .from("installation_items")
          .select("id, product_id, serial_number, quantity, parent_item_id, display_order")
          .eq("installation_id", parsed.id)
          .order("display_order");
      }
      if (!rich.error) {
        list = (rich.data ?? []) as II[];
      } else {
        const basic = await admin
          .from("installation_items")
          .select("id, product_id, serial_number, quantity")
          .eq("installation_id", parsed.id);
        list = ((basic.data ?? []) as Array<{
          id: string;
          product_id: string;
          serial_number: string | null;
          quantity: number;
        }>).map((r) => ({ ...r, parent_item_id: null, display_order: null }));
      }
    }

    // Modalidad heredada del contrato (plan de pago) para todos los equipos del pack.
    let acquisitionType: "cash" | "rental" | "renting" | null = null;
    if (i.contract_id) {
      const { data: ctr } = await admin
        .from("contracts")
        .select("plan_type")
        .eq("id", i.contract_id)
        .maybeSingle();
      const pt = (ctr as { plan_type?: string } | null)?.plan_type;
      if (pt === "cash" || pt === "rental" || pt === "renting") acquisitionType = pt;
    }

    // Insertar PRINCIPALES antes que EXTRAS para que el padre exista al enlazar.
    const ordered = [...list].sort(
      (a, b) => (a.parent_item_id ? 1 : 0) - (b.parent_item_id ? 1 : 0),
    );
    const eqIdByItem = new Map<string, string>(); // installation_item.id -> 1er equipo creado
    // Mantenimiento por máquina: equipos creados por línea (display_order).
    const maquinasCreadas: Array<{ displayOrder: number | null; equipoIds: string[] }> = [];
    for (const it of ordered) {
      const qty = Math.max(1, it.quantity ?? 1);
      const parentEqId = it.parent_item_id ? eqIdByItem.get(it.parent_item_id) ?? null : null;
      // Respetar quantity: un equipo por unidad. Solo la 1ª unidad conserva el nº de
      // serie (evita series duplicadas).
      const rows: Array<Record<string, unknown>> = Array.from({ length: qty }, (_, k) => ({
        company_id: session.company_id,
        customer_id: i.customer_id,
        product_id: it.product_id,
        installation_id: parsed.id,
        address_id: i.address_id,
        serial_number: k === 0 ? it.serial_number : null,
        installed_at: now.toISOString().slice(0, 10),
        acquisition_type: acquisitionType,
        parent_equipment_id: parentEqId,
        // Rol en el pack (extra | complemento): solo si cuelga de un principal.
        ...(parentEqId && (it.pack_role === "extra" || it.pack_role === "complemento")
          ? { pack_role: it.pack_role }
          : {}),
      }));
      let ins = await admin.from("customer_equipment").insert(rows).select("id");
      // Defensivo: sin la columna pack_role, reintentar sin ella (el pack se
      // conserva por parent_equipment_id).
      if (ins.error && /pack_role/i.test(ins.error.message ?? "")) {
        ins = await admin
          .from("customer_equipment")
          .insert(
            rows.map((r) => {
              const c = { ...r };
              delete c.pack_role;
              return c;
            }),
          )
          .select("id");
      }
      // Defensivo: si acquisition_type/parent_equipment_id no existen aún, reintentar sin ellos.
      if (
        ins.error &&
        /acquisition_|parent_equipment_id|schema cache|Could not find|42703/i.test(
          ins.error.message ?? "",
        )
      ) {
        const rowsBasic = rows.map((r) => {
          const c = { ...r };
          delete c.acquisition_type;
          delete c.parent_equipment_id;
          delete c.pack_role;
          return c;
        });
        ins = await admin.from("customer_equipment").insert(rowsBasic).select("id");
      }
      if (!ins.error) {
        const created = (ins.data ?? []) as Array<{ id: string }>;
        if (created[0]) eqIdByItem.set(it.id, created[0].id);
        maquinasCreadas.push({ displayOrder: it.display_order ?? null, equipoIds: created.map((c) => c.id) });
      } else {
        console.error("[completeInstallation] customer_equipment insert:", ins.error.message);
        await recordInstallDataIssue(
          admin,
          session.company_id,
          session.user_id,
          "install_equipment_insert_failed",
          `Fallo al crear el equipo del cliente al completar la instalación ${parsed.id}`,
          {
            installation_id: parsed.id,
            installation_item_id: it.id,
            product_id: it.product_id,
            error: ins.error.message,
          },
        );
      }
    }

    // Mantenimiento por máquina (2026-12-02): cada máquina recibe las
    // condiciones de su línea del contrato. Solo en contratos «por máquina»;
    // fail-soft (la programación usa la línea como respaldo).
    if (i.contract_id && maquinasCreadas.length > 0) {
      try {
        const { copiarCondicionesAMaquinas } = await import("@/modules/mant-por-maquina/datos");
        await copiarCondicionesAMaquinas(admin, {
          companyId: session.company_id!,
          contractId: i.contract_id,
          maquinas: maquinasCreadas,
        });
      } catch (e) {
        console.error("[completeInstallation] condiciones de mantenimiento:", e);
      }
    }
  }

  // Persistir service_start_date en el contrato (fecha de inicio del servicio).
  // Si es hoy o pasada → activar; si es futura → dejar en signed (lo activará el cron).
  // Auditoría 2026-12-03:
  //  · I2: con el contrato en pending_data también se escribe la fecha, SIN
  //    activarlo; al promoverlo a signed se activa (activarContratoSiYaInstalado).
  //  · I3: en contratos con varias instalaciones (reparto «por dirección» o
  //    mantenimiento por máquina) solo la PRIMERA que cierra fija la fecha,
  //    activa y programa: UPDATE condicional (service_start_date is null) en
  //    vez de leer las otras instalaciones (dos cierres a la vez se veían
  //    mutuamente completados y ninguno activaba). Las siguientes no mueven la
  //    fecha (desplazaría el calendario de las máquinas ya instaladas). En los
  //    contratos de siempre, todo igual que hoy.
  let porMaquina = false;
  let varias = false;
  if (i.contract_id) {
    const { caminoDeContrato } = await import("@/modules/mant-por-maquina/datos");
    porMaquina = (await caminoDeContrato(admin, i.contract_id)) === "por_maquina";
    const { leerRepartoDeContrato } = await import(
      "@/modules/contracts/instalaciones-por-direccion-servidor"
    );
    const porDireccion =
      (await leerRepartoDeContrato(admin, i.contract_id).catch(() => null)) === "por_direccion";
    varias = porMaquina || porDireccion;
  }
  let mantProgramado = false;
  if (i.contract_id) {
    // Respuesta 1 de Mario (2026-12-02): la fecha de inicio acordada por el
    // comercial (contracts.fecha_inicio_acordada) MANDA. Si es anterior al
    // día de instalación, el contrato cuenta como activo desde esa fecha; si
    // es futura, se queda firmado y lo activa el cron diario ese día. Sin
    // fecha acordada (o sin la columna), lo de antes. Día de hoy en Madrid
    // (antes era el día UTC). Los mantenimientos se programan desde hoy hacia
    // delante aunque el ancla quede en el pasado (auto-schedule filtra desde
    // «ahora»): no salen visitas en el pasado.
    const { claveDiaMadrid } = await import("@/modules/scheduling/fechas-madrid");
    const { fechaInicioServicioAlInstalar } = await import("@/modules/contracts/fecha-inicio");
    let acordada: string | null = null;
    {
      const { data: fc, error: fcErr } = await admin
        .from("contracts")
        .select("fecha_inicio_acordada")
        .eq("id", i.contract_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      if (!fcErr) {
        acordada = (fc as { fecha_inicio_acordada: string | null } | null)?.fecha_inicio_acordada ?? null;
      }
    }
    const todayIso = claveDiaMadrid(now);
    const inicio = fechaInicioServicioAlInstalar({
      acordada,
      indicada: parsed.service_start_date ?? null,
      hoy: todayIso,
    });

    const { escribirInicioAlCerrarInstalacion } = await import(
      "@/modules/contracts/activacion-al-instalar-servidor"
    );
    const r = await escribirInicioAlCerrarInstalacion(admin, {
      contractId: i.contract_id,
      companyId: session.company_id!,
      installationId: parsed.id,
      startIso: inicio.fecha,
      activarYa: inicio.activarYa,
      varias,
    });
    if (r.activado) {
      await autoScheduleMaintenanceForContract(i.contract_id);
      mantProgramado = true;
    }
  }
  // Mantenimiento por máquina: CADA instalación programa las máquinas que
  // acaba de dejar (también la 2ª de un contrato por dirección), anclado al
  // inicio del contrato. Idempotente: las ya programadas no se repiten.
  if (i.contract_id && porMaquina && !mantProgramado) {
    try {
      await autoScheduleMaintenanceForContract(i.contract_id);
    } catch (e) {
      console.error("[completeInstallation] mantenimiento por máquina:", e);
    }
  }

  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "installation",
    subject_id: parsed.id,
    kind: "installation.completed",
    payload: { duration_seconds: durationSec },
    actor_user_id: session.user_id,
  });

  const { data: instRef } = await admin
    .from("installations")
    .select("reference_code, contract_id")
    .eq("id", parsed.id)
    .single();
  const instRow = instRef as {
    reference_code: string | null;
    contract_id: string | null;
  } | null;
  // Buscamos el comercial que cerró la venta (created_by del contrato)
  // para notificarle que su cliente está instalado y cobra comisión.
  let salesRepId: string | null = null;
  if (instRow?.contract_id) {
    try {
      const { data: contract } = await admin
        .from("contracts")
        .select("created_by")
        .eq("id", instRow.contract_id)
        .maybeSingle();
      salesRepId =
        (contract as { created_by: string | null } | null)?.created_by ?? null;
    } catch {
      /* no bloquea */
    }
  }
  await notifyInstallationCompleted(
    session.company_id!,
    parsed.id,
    instRow?.reference_code ?? null,
    salesRepId,
  );

  // Puntos al instalador
  if (session.company_id) {
    try {
      const { data: full } = await admin
        .from("installations")
        .select("installer_user_id")
        .eq("id", parsed.id)
        .maybeSingle();
      const installerId =
        (full as { installer_user_id: string | null } | null)?.installer_user_id ??
        session.user_id;
      const cfg = await getPointsSettings(session.company_id);
      // Una parte creada con «Dividir» no suma puntos propios: el instalador
      // los cobra una vez, por la instalación original (auditoría
      // 2026-12-03, M8).
      const { esInstalacionDividida } = await import("./dividir-servidor");
      const dividida = await esInstalacionDividida(admin, session.company_id, parsed.id);
      if (installerId && cfg.points_per_installation > 0 && !dividida) {
        await awardPoints({
          company_id: session.company_id,
          user_id: installerId,
          points: cfg.points_per_installation,
          reason: "installation_completed",
          subject_type: "installation",
          subject_id: parsed.id,
          installation_id: parsed.id,
        });
      }
    } catch {
      /* no-op */
    }
  }

  // CIERRE DE CICLO DE VENTA: al completar la instalación se otorgan los
  // puntos acumulados (lead → propuesta → contrato → instalación) al
  // comercial y al TMK origen. Idempotente: si ya se otorgaron, no
  // duplica.
  try {
    const { awardSalesBundleOnInstall } = await import(
      "@/modules/points/sales-bundle"
    );
    await awardSalesBundleOnInstall(parsed.id);
  } catch (e) {
    console.error("[completeInstallation] sales bundle:", e);
  }

  // Valoración del servicio (B3/B4): una petición por trabajo, por correo,
  // DESPUÉS de responder al técnico. Solo instalaciones normales (ni
  // retiradas ni traslados). Sirve igual para el parte clásico y el nuevo
  // (los dos cierran por aquí). Nunca rompe el cierre.
  {
    const { trabajoValorable } = await import("@/modules/valoraciones/logica");
    const kindCierre = (inst as { kind: string | null }).kind;
    const clienteCierre = (inst as { customer_id: string | null }).customer_id;
    if (trabajoValorable("installation", kindCierre) && clienteCierre) {
      const companyCierre = session.company_id;
      after(async () => {
        const { pedirValoracionTrasCierre } = await import("@/modules/valoraciones/servidor");
        await pedirValoracionTrasCierre(admin, {
          companyId: companyCierre,
          tipo: "installation",
          trabajoId: parsed.id,
          customerId: clienteCierre,
        });
      });
    }
  }

  revalidatePath(`/instalaciones/${parsed.id}`);
  revalidatePath("/instalaciones");
}

export async function createInstallationFromContractSafeAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await createInstallationFromContract(input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function reassignInstallationSafeAction(
  installationId: string,
  installerUserId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await reassignInstallationAction(installationId, installerUserId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
