"use server";

import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { adjustStockBatch, isFunctionMissingError } from "@/modules/warehouses/adjust-stock";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { madridDateKey, madridLocalToUtcISO } from "@/shared/lib/format-date";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { primeraCuotaMesSiguienteAGuardar } from "@/modules/invoices/primera-cuota";
import { disponibilidadSchema } from "./disponibilidad";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { puedeAgendarPrueba, puedeInstalarPrueba, ROLES_QUE_AGENDAN_PRUEBA } from "./permisos";
import { ROL_PRUEBA_GRATUITA, productosNoPermitidos } from "./productos-prueba";
import { DEFAULT_FREE_TRIAL_DURATION_DAYS } from "@/modules/config/free-trials/defaults";

const createSchema = z.object({
  customer_id: z.string().uuid().optional(),
  lead_id: z.string().uuid().optional(),
  // Dirección de instalación OBLIGATORIA: hay que saber dónde se instala la
  // prueba. Aunque el lead no la tuviera guardada, el form obliga a ponerla.
  installation_address_id: z
    .string({ required_error: "Falta la dirección de instalación de la prueba" })
    .uuid({ message: "Falta la dirección de instalación de la prueba" }),
  duration_days: z.number().int().positive().default(DEFAULT_FREE_TRIAL_DURATION_DAYS),
  conditions_text: z.string().optional(),
  scheduled_at: z.string().optional(),
  assigned_installer_user_id: z.string().uuid().optional(),
  notes: z.string().optional(),
  // Días y horas en que se le puede instalar (ver ./disponibilidad.ts).
  disponibilidad: disponibilidadSchema.nullish(),
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        product_name_snapshot: z.string(),
        quantity: z.number().int().positive().default(1),
      }),
    )
    .min(1),
});

export interface FreeTrialRow {
  id: string;
  reference_code: string | null;
  status: string;
  customer_id: string | null;
  lead_id: string | null;
  scheduled_at: string | null;
  installed_at: string | null;
  expires_at: string | null;
  decided_outcome: string | null;
  duration_days: number;
  conditions_signed: boolean;
  notes: string | null;
  created_at: string;
}

export async function listFreeTrials(): Promise<FreeTrialRow[]> {
  const session = await requireSession();
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibleUserIds = await resolveVisibleUserIds(session);
  if (visibleUserIds && visibleUserIds.length === 0) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  let query = supabase
    .from("free_trials")
    .select(
      "id, reference_code, status, customer_id, lead_id, scheduled_at, installed_at, expires_at, decided_outcome, duration_days, conditions_signed, notes, created_at, assigned_installer_user_id, created_by",
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  // Scope: nivel 3 ve solo las suyas (creadas por él o instalador asignado);
  // nivel 2 ve las de su equipo; nivel 1 ve todas.
  if (visibleUserIds) {
    const ids = visibleUserIds.map((u) => `"${u}"`).join(",");
    query = query.or(
      `created_by.in.(${ids}),assigned_installer_user_id.in.(${ids})`,
    );
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as FreeTrialRow[];
}

export async function getFreeTrial(id: string): Promise<FreeTrialRow & { items: Array<{ id: string; product_id: string; product_name_snapshot: string; quantity: number; serial_number: string | null }> }> {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const cols =
    "id, reference_code, status, customer_id, lead_id, installation_address_id, scheduled_at, installed_at, expires_at, decided_at, decided_outcome, removed_at, rejected_reason, generated_contract_id, duration_days, conditions_text, conditions_signed, assigned_installer_user_id, notes, created_at, is_provisional_install";
  const colsLegacy =
    "id, reference_code, status, customer_id, lead_id, installation_address_id, scheduled_at, installed_at, expires_at, decided_at, decided_outcome, removed_at, rejected_reason, generated_contract_id, duration_days, conditions_text, conditions_signed, assigned_installer_user_id, notes, created_at";
  let trialRes = await supabase
    .from("free_trials")
    .select(cols)
    .eq("id", id)
    .single();
  if (
    trialRes.error &&
    /is_provisional_install/i.test(trialRes.error.message ?? "")
  ) {
    trialRes = await supabase
      .from("free_trials")
      .select(colsLegacy)
      .eq("id", id)
      .single();
  }
  if (trialRes.error) throw trialRes.error;
  const { data: items } = await supabase
    .from("free_trial_items")
    .select("id, product_id, product_name_snapshot, quantity, serial_number")
    .eq("free_trial_id", id);
  return { ...(trialRes.data as FreeTrialRow), items: (items ?? []) } as never;
}

export async function createFreeTrialAction(input: unknown) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  const parsed = parseOrFriendly(createSchema, input, "Prueba gratuita");
  if (!parsed.customer_id && !parsed.lead_id) {
    throw new Error("Debe especificarse cliente o lead");
  }
  if (parsed.customer_id && parsed.lead_id) {
    throw new Error("Solo cliente o lead, no ambos");
  }
  if (parsed.lead_id) {
    // Lead bloqueado (alta a distancia rechazada): no se le crea ninguna prueba.
    const { exigirLeadNoBloqueado } = await import("@/modules/leads/bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, parsed.lead_id);
  }
  // El comercial no asigna instalador (Mario 2026-11-26): lo hace quien
  // agenda. Se comprueba aquí y no solo ocultando el campo.
  const puedeAgendar = puedeAgendarPrueba(session);
  if (parsed.assigned_installer_user_id && !puedeAgendar) {
    throw new Error(
      "El instalador lo asigna el admin o el director técnico al agendar la prueba.",
    );
  }
  // El comercial propone los días de instalación (Mario 2026-11-26): sin
  // ellos el admin no sabe cuándo llamar. Quien agenda puede no ponerlos.
  if (!puedeAgendar && !parsed.disponibilidad) {
    throw new Error("Indica qué días y a qué horas se le puede instalar al cliente.");
  }
    // Solo productos marcados «Disponible en prueba gratuita» (si la empresa
  // ya ha marcado alguno; si no, valen todos, igual que en el selector).
  {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminLectura = createAdminClient() as any;
    const { data: marcadosData, error: marcadosErr } = await adminLectura
      .from("products")
      .select("id")
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .contains("roles", [ROL_PRUEBA_GRATUITA]);
    if (marcadosErr) throw marcadosErr;
    const marcados = new Set(
      ((marcadosData ?? []) as Array<{ id: string }>).map((r) => r.id),
    );
    const noValen = productosNoPermitidos(
      parsed.items.map((it) => it.product_id),
      marcados,
    );
    if (noValen.length > 0) {
      const nombres = parsed.items
        .filter((it) => noValen.includes(it.product_id))
        .map((it) => it.product_name_snapshot);
      throw new Error(
        `No está disponible en prueba gratuita: ${Array.from(new Set(nombres)).join(", ")}`,
      );
    }
  }
  // La fecha viene de un <input type="datetime-local"> = hora de pared Madrid.
  // La convertimos al instante UTC correcto (si no, se guarda 1-2 h adelantada).
  const scheduledIso = parsed.scheduled_at
    ? madridLocalToUtcISO(parsed.scheduled_at)
    : null;
  // Validación servidor: no se puede programar para fecha pasada.
  if (scheduledIso) {
    const sched = new Date(scheduledIso);
    const minToday = new Date();
    minToday.setHours(0, 0, 0, 0);
    if (sched < minToday) {
      throw new Error(
        "La fecha de entrega no puede ser anterior a hoy. Si necesitas registrar una prueba ya entregada, créala sin fecha y márcala como instalada.",
      );
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data: created, error } = await supabase
    .from("free_trials")
    .insert({
      company_id: session.company_id,
      customer_id: parsed.customer_id ?? null,
      lead_id: parsed.lead_id ?? null,
      installation_address_id: parsed.installation_address_id ?? null,
      status: scheduledIso ? "scheduled" : "draft",
      duration_days: parsed.duration_days,
      conditions_text: parsed.conditions_text ?? null,
      scheduled_at: scheduledIso,
      assigned_installer_user_id: parsed.assigned_installer_user_id ?? null,
      notes: parsed.notes ?? null,
      // Solo se manda si hay: así el alta sin disponibilidad no depende de
      // que la columna exista.
      ...(parsed.disponibilidad ? { disponibilidad: parsed.disponibilidad } : {}),
      created_by: session.user_id,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = (created as { id: string }).id;

  await supabase.from("free_trial_items").insert(
    parsed.items.map((it) => ({
      free_trial_id: id,
      company_id: session.company_id,
      product_id: it.product_id,
      product_name_snapshot: it.product_name_snapshot,
      quantity: it.quantity,
    })),
  );

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "free_trial",
    subject_id: id,
    kind: "free_trial.created",
    payload: { items: parsed.items.length },
    actor_user_id: session.user_id,
  });

  // Plan revisión de leads (I1): la prueba gratuita sube el lead a
  // «prueba propuesta». Antes se quedaba en «nuevo» y el cron lo daba por
  // abandonado. Solo sube, nunca baja; fail-soft (la prueba ya está creada).
  if (parsed.lead_id) {
    try {
      const { bumpLeadStatus } = await import("@/modules/leads/actions");
      await bumpLeadStatus(parsed.lead_id, "free_trial_proposed");
    } catch (e) {
      console.error("[createFreeTrial] no se pudo subir el estado del lead:", e);
    }
  }

  // Aviso a quien agenda (Mario 2026-11-26): el comercial crea la prueba y
  // el admin / director técnico la agenda desde el enlace. Si la crea alguien
  // que ya puede agendar, no se le avisa a sí mismo ni a los demás.
  if (!puedeAgendar) {
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      const quien = session.full_name?.trim() || "Un comercial";
      const { resumenDisponibilidad } = await import("./disponibilidad");
      const propone = resumenDisponibilidad(parsed.disponibilidad ?? null).slice(0, 3);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const adminAviso = createAdminClient() as any;
      const { data: dueno } = await adminAviso
        .from(parsed.lead_id ? "leads" : "customers")
        .select("party_kind, legal_name, trade_name, first_name, last_name")
        .eq("id", parsed.lead_id ?? parsed.customer_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      const d = (dueno ?? {}) as {
        party_kind?: string;
        legal_name?: string | null;
        trade_name?: string | null;
        first_name?: string | null;
        last_name?: string | null;
      };
      const nombreDueno =
        (d.party_kind === "company"
          ? d.trade_name || d.legal_name
          : `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim()) || null;
      await notifyByRoles(session.company_id, ROLES_QUE_AGENDAN_PRUEBA, {
        kind: "free_trial.created",
        category: "alert",
        severity: "info",
        title: "Nueva prueba gratuita por agendar",
        body:
          (nombreDueno
            ? `${quien} ha pedido una prueba para ${nombreDueno}.`
            : `${quien} ha pedido una prueba gratuita.`) +
          (propone.length > 0 ? ` Propone: ${propone.join(" · ")}.` : "") +
          " Agenda la instalación.",
        subject_type: "free_trial",
        subject_id: id,
        action_url: `/pruebas-gratuitas/${id}#agendar`,
      });
    } catch (e) {
      console.error("[createFreeTrial] no se pudo avisar para agendar:", e);
    }
  }

  revalidatePath("/pruebas-gratuitas");
  return id;
}

export async function installFreeTrialAction(
  id: string,
  options?: { is_provisional?: boolean },
) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const now = new Date();
  const { data: trial } = await supabase
    .from("free_trials")
    .select(
      "id, duration_days, status, assigned_installer_user_id, customer_id, lead_id, installation_address_id",
    )
    .eq("id", id)
    .single();
  if (!trial) throw new Error("No encontrada");
  const t = trial as {
    duration_days: number;
    status: string;
    assigned_installer_user_id: string | null;
    customer_id: string | null;
    lead_id: string | null;
    installation_address_id: string | null;
  };
  if (t.status === "installed" || t.status === "accepted") {
    throw new Error("Ya instalada");
  }
  if (!puedeInstalarPrueba(session, t.assigned_installer_user_id)) {
    throw new Error("Solo el instalador asignado, el admin o el director técnico pueden instalar la prueba.");
  }
  const expires = new Date(now);
  expires.setDate(expires.getDate() + t.duration_days);

  // Admin client: la policy ft_update sólo permite UPDATE si status NOT IN
  // (accepted, rejected, expired, removed). Si el cron auto-expiró la
  // prueba ANTES de que el técnico marcara como instalada → silent fail.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const updatePayload: Record<string, unknown> = {
    status: "installed",
    installed_at: now.toISOString(),
    expires_at: expires.toISOString(),
  };
  if (options?.is_provisional !== undefined) {
    updatePayload.is_provisional_install = options.is_provisional;
  }
  let r = await admin.from("free_trials").update(updatePayload).eq("id", id);
  // Defensa: si la columna is_provisional_install no existe (migración no
  // aplicada), reintentar sin ella.
  if (r.error && /is_provisional_install/i.test(r.error.message ?? "")) {
    delete updatePayload.is_provisional_install;
    r = await admin.from("free_trials").update(updatePayload).eq("id", id);
  }
  if (r.error) throw new Error(r.error.message);
  const installerId = t.assigned_installer_user_id;
  // Stock (Superauditoría 2026-12-03, I3): furgoneta del técnico y, lo que no
  // llegue, el almacén principal; con variantes (I4). Antes cogía cualquier
  // almacén asignado y se tragaba el fallo: ahora lo que no cuadre deja evento
  // y aviso a la oficina. Nunca bloquea la instalación de la prueba.
  try {
    const { descontarStockPrueba } = await import("./stock-prueba-servidor");
    await descontarStockPrueba(admin, {
      companyId: session.company_id,
      trialId: id,
      installerId: installerId ?? session.user_id,
      performedBy: session.user_id,
    });
  } catch (e) {
    console.error("[installFreeTrial] descuento de stock:", e);
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      await notifyByRoles(session.company_id, ["company_admin", "technical_director"], {
        kind: "free_trial.stock_shortage",
        category: "alert",
        severity: "warning",
        title: "Prueba gratuita instalada sin descontar el stock",
        body: "Falló el descuento de stock al instalar la prueba. Revisa el inventario.",
        subject_type: "free_trial",
        subject_id: id,
        action_url: `/pruebas-gratuitas/${id}`,
      });
    } catch {
      /* el aviso no tumba la instalación */
    }
  }

  // Crear installation kind='free_trial' status='completed' enlazada
  // a la prueba SOLO si el módulo installations está activo. Si la
  // empresa lo desactivó, no debemos generar registros huérfanos.
  let createdInstallationId: string | null = null;
  let installationsModuleActive = true;
  try {
    const { data: mod } = await admin
      .from("company_modules")
      .select("is_active")
      .eq("company_id", session.company_id)
      .eq("module_key", "installations")
      .maybeSingle();
    if (mod && (mod as { is_active: boolean }).is_active === false) {
      installationsModuleActive = false;
    }
  } catch {
    /* fail-open: si no podemos comprobar, asumimos activo */
  }
  try {
    if (!installationsModuleActive) {
      throw new Error("__skip__"); // saltar bloque
    }
    // Si se agendó, ya hay una instalación «scheduled» de esta prueba (sale en
    // /instalaciones): se cierra esa en vez de crear otra (Mario 2026-11-26).
    const { instalacionAbiertaDePrueba } = await import("./instalacion-prueba");
    const abierta = await instalacionAbiertaDePrueba(admin, session.company_id, id);
    let inst: { id: string } | null = null;
    let instErr: unknown = null;
    let reutilizada = false;
    if (abierta) {
      const r = await admin
        .from("installations")
        .update({
          status: "completed",
          customer_id: t.customer_id,
          address_id: t.installation_address_id,
          installer_user_id: installerId,
          started_at: now.toISOString(),
          completed_at: now.toISOString(),
        })
        .eq("id", abierta.id)
        .eq("company_id", session.company_id)
        .select("id")
        .single();
      inst = r.data as { id: string } | null;
      instErr = r.error;
      reutilizada = true;
    } else {
      // Numeración con contador atómico (auditoría 2026-10-01, I25: antes
      // max()+1 sin bloqueo, orden de texto y año UTC).
      const refCode = await siguienteReferencia(
        admin,
        session.company_id,
        "installations",
        "I",
      );
      const r = await admin
        .from("installations")
        .insert({
          company_id: session.company_id,
          kind: "free_trial",
          status: "completed",
          reference_code: refCode,
          customer_id: t.customer_id,
          free_trial_id: id,
          address_id: t.installation_address_id,
          installer_user_id: installerId,
          scheduled_at: now.toISOString(),
          started_at: now.toISOString(),
          completed_at: now.toISOString(),
          notes: "Instalación de prueba gratuita",
        })
        .select("id")
        .single();
      inst = r.data as { id: string } | null;
      instErr = r.error;
    }
    if (!instErr && inst) {
      createdInstallationId = inst.id;
      // La cita de la instalación agendada queda hecha.
      await admin
        .from("agenda_events")
        .update({ status: "completed" })
        .eq("company_id", session.company_id)
        .eq("subject_type", "installation")
        .eq("subject_id", inst.id)
        .eq("status", "scheduled");
      // Una instalación reutilizada no debería tener líneas, pero por si acaso
      // no se duplican.
      let yaTieneLineas = false;
      if (reutilizada) {
        const { count } = await admin
          .from("installation_items")
          .select("id", { count: "exact", head: true })
          .eq("installation_id", inst.id);
        yaTieneLineas = (count ?? 0) > 0;
      }
      // installation_items
      const { data: ftItems } = await admin
        .from("free_trial_items")
        .select("product_id, quantity, serial_number")
        .eq("free_trial_id", id);
      const ftList = ((ftItems ?? []) as Array<{
        product_id: string;
        quantity: number;
        serial_number: string | null;
      }>);
      if (ftList.length > 0 && !yaTieneLineas) {
        await admin.from("installation_items").insert(
          ftList.map((it) => ({
            installation_id: createdInstallationId,
            company_id: session.company_id,
            product_id: it.product_id,
            quantity: it.quantity,
            serial_number: it.serial_number,
          })),
        );

        // customer_equipment SOLO si la prueba ya tiene customer_id.
        // Si es lead, se crearán al aceptar (acceptFreeTrialAction).
        if (t.customer_id) {
          await admin.from("customer_equipment").insert(
            ftList.map((it) => ({
              company_id: session.company_id,
              customer_id: t.customer_id,
              product_id: it.product_id,
              installation_id: createdInstallationId,
              address_id: t.installation_address_id,
              serial_number: it.serial_number,
              installed_at: now.toISOString().slice(0, 10),
              notes: "Equipo en prueba gratuita",
            })),
          );
        }
      }
    }
  } catch (e) {
    // __skip__ es nuestro flag de "módulo installations off". No log.
    if (!(e instanceof Error) || e.message !== "__skip__") {
      console.error("[installFreeTrial] installation create:", e);
    }
  }

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "free_trial",
    subject_id: id,
    kind: "free_trial.installed",
    payload: {
      expires_at: expires.toISOString(),
      installation_id: createdInstallationId,
    },
    actor_user_id: session.user_id,
  });
  // El lead vuelve al comercial: aviso (push) con la fecha en que termina
  // la prueba para que llame al cliente (Mario 2026-11-26).
  try {
    let comercial: string | null = null;
    if (t.lead_id) {
      const { data: l } = await admin
        .from("leads")
        .select("assigned_user_id")
        .eq("id", t.lead_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      comercial = (l as { assigned_user_id: string | null } | null)?.assigned_user_id ?? null;
    }
    if (!comercial) {
      const { data: c } = await admin
        .from("free_trials")
        .select("created_by")
        .eq("id", id)
        .maybeSingle();
      comercial = (c as { created_by: string | null } | null)?.created_by ?? null;
    }
    if (comercial && comercial !== session.user_id) {
      const { nombreDePrueba } = await import("./instalacion-prueba");
      const nombre = (await nombreDePrueba(admin, session.company_id, t)) ?? "tu cliente";
      const termina = expires.toLocaleDateString("es-ES", {
        timeZone: "Europe/Madrid",
        weekday: "long",
        day: "numeric",
        month: "long",
      });
      const { notify } = await import("@/modules/notifications/notifier");
      await notify({
        company_id: session.company_id,
        recipient_user_id: comercial,
        kind: "free_trial.installed",
        category: "alert",
        severity: "info",
        title: `Prueba instalada · ${nombre}`,
        body: `Empieza la cuenta atrás: ${t.duration_days} días, termina el ${termina}. Llama al cliente al acabar.`,
        subject_type: "free_trial",
        subject_id: id,
        action_url: `/pruebas-gratuitas/${id}`,
      });
    }
  } catch (e) {
    console.error("[installFreeTrial] aviso al comercial:", e);
  }
  // La cita que puso quien agendó (agendar-actions.ts) queda hecha.
  await admin
    .from("agenda_events")
    .update({ status: "completed" })
    .eq("company_id", session.company_id)
    .eq("subject_type", "free_trial")
    .eq("subject_id", id)
    .eq("status", "scheduled");
  revalidatePath(`/pruebas-gratuitas/${id}`);
  revalidatePath("/pruebas-gratuitas");
  if (t.customer_id) revalidatePath(`/clientes/${t.customer_id}`);
}

/**
 * Firma + instala una prueba gratuita en un solo paso. Recibe firmas en
 * data URL (PNG base64), las sube al bucket privado free-trial-signatures
 * y guarda los paths en free_trials. Después delega en installFreeTrialAction
 * para el resto del flujo (decremento stock, crear installation, etc.).
 *
 * scheduled_for: si null, instala AHORA (now). Si es una fecha futura,
 * solo deja la prueba como 'scheduled' con scheduled_at — el técnico
 * marcará "Instalada" cuando llegue el día.
 */
export async function signAndInstallFreeTrialAction(input: {
  trial_id: string;
  is_provisional: boolean;
  scheduled_for: string | null;
  customer_signer_name: string;
  customer_signer_tax_id?: string | null;
  customer_signature_data_url: string;
  representative_signature_data_url: string;
}): Promise<{ ok: true; status: "scheduled" | "installed" }> {
  try {
    return await _signAndInstallFreeTrialAction(input);
  } catch (err) {
    console.error(
      "[signAndInstallFreeTrial] FAILED:",
      err instanceof Error ? err.message : err,
      err instanceof Error ? err.stack : undefined,
    );
    throw err;
  }
}

async function _signAndInstallFreeTrialAction(input: {
  trial_id: string;
  is_provisional: boolean;
  scheduled_for: string | null;
  customer_signer_name: string;
  customer_signer_tax_id?: string | null;
  customer_signature_data_url: string;
  representative_signature_data_url: string;
}): Promise<{ ok: true; status: "scheduled" | "installed" }> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");

  {
    const { data: ftPerm } = await createAdminClient()
      .from("free_trials")
      .select("assigned_installer_user_id, status")
      .eq("id", input.trial_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    const fp = ftPerm as { assigned_installer_user_id: string | null; status: string } | null;
    if (!fp) throw new Error("Prueba no encontrada");
    if (!puedeInstalarPrueba(session, fp.assigned_installer_user_id)) {
      throw new Error("Solo el instalador asignado, el admin o el director técnico pueden instalar la prueba.");
    }
    // Agendar se hace solo desde la tarjeta «Agendar instalación» (crea la
    // instalación y la cita). Aquí siempre se instala ahora.
    input = { ...input, scheduled_for: null };
  }
  if (!input.customer_signer_name?.trim())
    throw new Error("Falta el nombre del firmante");
  if (!input.customer_signature_data_url?.startsWith("data:image/"))
    throw new Error("Falta la firma del cliente");
  if (!input.representative_signature_data_url?.startsWith("data:image/"))
    throw new Error("Falta la firma del comercial");

  const { ensureBucket } = await import("@/shared/lib/supabase/storage-buckets");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin salta RLS → verificar que la prueba es de tu empresa antes
  // de subir firmas / marcarla instalada.
  const { data: ownTrial } = await admin
    .from("free_trials")
    .select("id")
    .eq("id", input.trial_id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!ownTrial) throw new Error("Prueba no encontrada o no pertenece a tu empresa");
  const BUCKET = "free-trial-signatures";
  const ok = await ensureBucket(admin, BUCKET);
  if (!ok) throw new Error("No se pudo preparar el bucket de firmas");

  function dataUrlToBuffer(dataUrl: string): Buffer {
    const base64 = dataUrl.split(",")[1] ?? "";
    return Buffer.from(base64, "base64");
  }
  const ts = Date.now();
  const customerPath = `${session.company_id}/${input.trial_id}/customer-${ts}.png`;
  const repPath = `${session.company_id}/${input.trial_id}/representative-${ts}.png`;
  const upCust = await admin.storage.from(BUCKET).upload(
    customerPath,
    dataUrlToBuffer(input.customer_signature_data_url),
    { contentType: "image/png", upsert: false, cacheControl: "3600" },
  );
  if (upCust.error) throw new Error(`Firma cliente: ${upCust.error.message}`);
  const upRep = await admin.storage.from(BUCKET).upload(
    repPath,
    dataUrlToBuffer(input.representative_signature_data_url),
    { contentType: "image/png", upsert: false, cacheControl: "3600" },
  );
  if (upRep.error) throw new Error(`Firma comercial: ${upRep.error.message}`);

  // Guardar metadata de firmas + flag de instalación provisional / definitiva
  const nowIso = new Date().toISOString();
  const metaPayload: Record<string, unknown> = {
    customer_signature_path: customerPath,
    customer_signer_name: input.customer_signer_name.trim(),
    customer_signer_tax_id: input.customer_signer_tax_id?.trim() || null,
    customer_signed_at: nowIso,
    representative_signature_path: repPath,
    representative_user_id: session.user_id,
    representative_signed_at: nowIso,
    conditions_signed: true,
    is_provisional_install: input.is_provisional,
  };
  if (input.scheduled_for) {
    metaPayload.scheduled_at = input.scheduled_for;
    metaPayload.status = "scheduled";
  }
  // UPDATE defensivo. PostgREST puede tener cache obsoleto y rechazar
  // alguna columna añadida en migración tardía con "Could not find the
  // 'X' column in the schema cache". En ese caso quitamos esa columna
  // y reintentamos hasta que pase o queden solo las columnas core. Así
  // al menos las firmas quedan en storage y el flag de status avanza.
  const OPTIONAL_COLS = [
    "is_provisional_install",
    "customer_signature_path",
    "customer_signer_name",
    "customer_signer_tax_id",
    "customer_signed_at",
    "representative_signature_path",
    "representative_user_id",
    "representative_signed_at",
    "conditions_signed",
  ];
  let upd = await admin
    .from("free_trials")
    .update(metaPayload)
    .eq("id", input.trial_id)
    .eq("company_id", session.company_id);
  while (upd.error) {
    const msg = upd.error.message ?? "";
    // Coincide tanto "column X of free_trials" como "Could not find the 'X' column"
    const m = msg.match(/(?:'|"|column\s+)([a-z_]+)(?:'|"|\s)/i);
    const offending = m?.[1];
    if (offending && OPTIONAL_COLS.includes(offending) && offending in metaPayload) {
      console.warn(
        "[signAndInstallFreeTrial] columna no en schema cache, reintento sin",
        offending,
      );
      delete metaPayload[offending];
      upd = await admin
        .from("free_trials")
        .update(metaPayload)
        .eq("id", input.trial_id);
      continue;
    }
    console.error(
      "[signAndInstallFreeTrial] UPDATE free_trials failed:",
      msg,
      "payload keys:",
      Object.keys(metaPayload).join(","),
    );
    throw new Error(msg);
  }

  // Si es para instalar ahora → ejecutamos installFreeTrialAction
  if (!input.scheduled_for) {
    await installFreeTrialAction(input.trial_id, {
      is_provisional: input.is_provisional,
    });
    revalidatePath(`/pruebas-gratuitas/${input.trial_id}`);
    return { ok: true, status: "installed" };
  }
  revalidatePath(`/pruebas-gratuitas/${input.trial_id}`);
  return { ok: true, status: "scheduled" };
}

/**
 * Importes sugeridos para la ventana "Aceptar prueba". Se autorrellenan desde
 * los planes de precio del producto (product_pricing_plans) de los equipos de
 * la prueba. El comercial puede ajustarlos antes de confirmar.
 */
export interface FreeTrialAcceptDefaults {
  items: Array<{ product_id: string; name: string; quantity: number }>;
  /** Precio total contado (venta) sugerido, en céntimos. */
  cash_total_cents: number | null;
  /** Cuota mensual alquiler sugerida, en céntimos. */
  rental_monthly_cents: number | null;
  /** Cuota mensual renting sugerida, en céntimos. */
  renting_monthly_cents: number | null;
  /** Duraciones (meses) disponibles para alquiler. */
  rental_durations: number[];
  /** Duraciones (meses) disponibles para renting. */
  renting_durations: number[];
  /** Periodicidad de mantenimiento por defecto (meses). */
  maintenance_periodicity_months: number;
}

export async function getFreeTrialAcceptDefaultsAction(
  trialId: string,
  /** Otro equipo distinto al de la prueba (cambio): precios de ese. */
  productoId?: string | null,
): Promise<
  { ok: true; defaults: FreeTrialAcceptDefaults } | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const { data: trialRow } = await admin
      .from("free_trials")
      .select("id, company_id")
      .eq("id", trialId)
      .maybeSingle();
    const trial = trialRow as { id: string; company_id: string } | null;
    if (!trial) return { ok: false, error: "Prueba no encontrada" };
    if (trial.company_id !== session.company_id) return { ok: false, error: "Otra empresa" };

    const { data: itemsRaw } = await admin
      .from("free_trial_items")
      .select("product_id, quantity, product_name_snapshot")
      .eq("free_trial_id", trialId);
    let items = ((itemsRaw ?? []) as Array<{
      product_id: string;
      quantity: number;
      product_name_snapshot: string;
    }>);
    if (productoId) {
      const pid = z.string().uuid().parse(productoId);
      const { data: prod } = await admin
        .from("products")
        .select("id, name")
        .eq("id", pid)
        .eq("company_id", session.company_id)
        .maybeSingle();
      const pr = prod as { id: string; name: string } | null;
      if (!pr) return { ok: false, error: "Equipo no encontrado" };
      items = [{ product_id: pr.id, quantity: 1, product_name_snapshot: pr.name.trim() }];
    }

    const defaults: FreeTrialAcceptDefaults = {
      items: items.map((i) => ({
        product_id: i.product_id,
        name: i.product_name_snapshot,
        quantity: i.quantity,
      })),
      cash_total_cents: null,
      rental_monthly_cents: null,
      renting_monthly_cents: null,
      rental_durations: [],
      renting_durations: [],
      maintenance_periodicity_months: 12,
    };

    if (items.length > 0) {
      const ids = items.map((i) => i.product_id);
      const { data: plansRaw } = await admin
        .from("product_pricing_plans")
        .select(
          "product_id, plan_type, duration_months, monthly_price_cents, total_price_cents, monthly_price_individual_cents, total_price_individual_cents",
        )
        .in("product_id", ids)
        .eq("is_active", true);
      const plans = ((plansRaw ?? []) as Array<{
        product_id: string;
        plan_type: "cash" | "rental" | "renting";
        duration_months: number | null;
        monthly_price_cents: number | null;
        total_price_cents: number | null;
        monthly_price_individual_cents: number | null;
        total_price_individual_cents: number | null;
      }>);

      // Por producto y tipo, nos quedamos con el plan de MAYOR duración como
      // representante (oferta típica). Para venta (cash) no hay duración.
      const repr = new Map<
        string,
        { duration: number | null; monthly: number | null; total: number | null }
      >();
      const rentalDur = new Set<number>();
      const rentingDur = new Set<number>();
      for (const pl of plans) {
        const key = `${pl.product_id}|${pl.plan_type}`;
        const monthly = pl.monthly_price_individual_cents ?? pl.monthly_price_cents ?? null;
        const total = pl.total_price_individual_cents ?? pl.total_price_cents ?? null;
        const cur = repr.get(key);
        if (!cur || (pl.duration_months ?? 0) > (cur.duration ?? 0)) {
          repr.set(key, { duration: pl.duration_months ?? null, monthly, total });
        }
        if (pl.plan_type === "rental" && pl.duration_months) rentalDur.add(pl.duration_months);
        if (pl.plan_type === "renting" && pl.duration_months) rentingDur.add(pl.duration_months);
      }

      let cashTotal = 0, hasCash = false;
      let rentalMonthly = 0, hasRental = false;
      let rentingMonthly = 0, hasRenting = false;
      for (const it of items) {
        const cash = repr.get(`${it.product_id}|cash`);
        if (cash?.total != null) { cashTotal += cash.total * it.quantity; hasCash = true; }
        const rental = repr.get(`${it.product_id}|rental`);
        if (rental?.monthly != null) { rentalMonthly += rental.monthly * it.quantity; hasRental = true; }
        const renting = repr.get(`${it.product_id}|renting`);
        if (renting?.monthly != null) { rentingMonthly += renting.monthly * it.quantity; hasRenting = true; }
      }
      defaults.cash_total_cents = hasCash ? cashTotal : null;
      defaults.rental_monthly_cents = hasRental ? rentalMonthly : null;
      defaults.renting_monthly_cents = hasRenting ? rentingMonthly : null;
      defaults.rental_durations = [...rentalDur].sort((a, b) => a - b);
      defaults.renting_durations = [...rentingDur].sort((a, b) => a - b);
    }

    return { ok: true, defaults };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Convierte una prueba aceptada en cliente + contrato real.
 * Si la prueba estaba enlazada a un lead, lo convierte primero a customer.
 * El contrato se crea en estado 'draft' con el PLAN y los PAGOS elegidos en la
 * ventana de aceptar (Pago contado / Fianza / 1ª cuota / Instalación) más la
 * periodicidad de mantenimiento. La instalación, si ya estaba hecha, se enlaza
 * al nuevo contract_id.
 *
 * Devuelve { contract_id, customer_id }.
 */
export async function acceptFreeTrialAction(input: {
  trial_id: string;
  plan_type?: "cash" | "rental" | "renting";
  duration_months?: number | null;
  monthly_cents?: number | null;
  total_cents?: number | null;
  deposit_cents?: number | null;
  installation_cents?: number | null;
  charge_first_payment_now?: boolean;
  maintenance_included?: boolean;
  maintenance_periodicity_months?: number | null;
  maintenance_months_included?: number | null;
  /** Qué pasa con el equipo instalado (aceptar-equipo.ts). Por defecto se queda. */
  destino_equipo?: "se_queda" | "reinstalar" | "cambiar";
  /** Equipo nuevo cuando destino_equipo = «cambiar». */
  producto_nuevo_id?: string | null;
  /**
   * 1ª cuota «el mes siguiente» (Mario 2026-12-04): solo vale en alquiler o
   * renting, si el equipo de la prueba se queda (el contrato empieza al
   * firmar) y hoy no es día 1. Por defecto, «este mes».
   */
  primera_cuota_mes_siguiente?: boolean;
  /** Forma de pago de las cuotas (Mario 2026-12-04): obligatoria con cuota mensual. */
  forma_pago_cuotas?: string | null;
}): Promise<
  { ok: true; contract_id: string; customer_id: string }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // D1 (2026-12-02): el técnico puro ya abre la ficha de su prueba, pero
    // decidir si se la queda no le toca.
    if (esSoloTecnico(session)) {
      return { ok: false, error: "La decisión de la prueba la gestiona la oficina" };
    }
    // Forma de pago de las cuotas (Mario 2026-12-04): se comprueba antes de
    // tocar nada. Sin financiera al crear el contrato.
    const { errorFormaParaPlan, esFormaPagoCuotas, necesitaFormaPago } = await import("@/modules/contracts/forma-pago");
    const formaPagoCuotas = esFormaPagoCuotas(input.forma_pago_cuotas) ? input.forma_pago_cuotas : null;
    if (
      necesitaFormaPago({ plan_type: input.plan_type ?? "renting", monthly_cents: input.monthly_cents ?? null }) &&
      !formaPagoCuotas
    ) {
      return { ok: false, error: "Elige la forma de pago de las cuotas." };
    }
    if (formaPagoCuotas) {
      const errPlan = errorFormaParaPlan(formaPagoCuotas, input.plan_type ?? "renting");
      if (errPlan) return { ok: false, error: errPlan };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    // 1) Cargar prueba
    const { data: trialRow } = await admin
      .from("free_trials")
      .select(
        "id, company_id, customer_id, lead_id, installation_address_id, status, generated_contract_id",
      )
      .eq("id", input.trial_id)
      .maybeSingle();
    const trial = trialRow as
      | {
          id: string;
          company_id: string;
          customer_id: string | null;
          lead_id: string | null;
          installation_address_id: string | null;
          status: string;
          generated_contract_id: string | null;
        }
      | null;
    if (!trial) return { ok: false, error: "Prueba no encontrada" };
    if (trial.company_id !== session.company_id) {
      return { ok: false, error: "Otra empresa" };
    }
    if (trial.status === "accepted" && trial.generated_contract_id) {
      return {
        ok: true,
        contract_id: trial.generated_contract_id,
        customer_id: trial.customer_id ?? "",
      };
    }
    // «expired» = terminó la prueba sin decidir: el cliente aún puede
    // quedársela (Mario 2026-11-26).
    if (!["installed", "expired", "scheduled", "draft"].includes(trial.status)) {
      return {
        ok: false,
        error: `No se puede aceptar una prueba en estado "${trial.status}"`,
      };
    }

    // Qué equipo se queda y qué se hace con el de prueba (Mario 2026-11-26).
    const destino = input.destino_equipo ?? "se_queda";
    if (!["se_queda", "reinstalar", "cambiar"].includes(destino)) {
      return { ok: false, error: "Indica qué se hace con el equipo" };
    }
    let productoNuevo: { id: string; name: string } | null = null;
    if (destino === "cambiar") {
      if (!input.producto_nuevo_id) return { ok: false, error: "Elige el equipo nuevo" };
      const pid = z.string().uuid().parse(input.producto_nuevo_id);
      const { data: pn } = await admin
        .from("products")
        .select("id, name")
        .eq("id", pid)
        .eq("company_id", session.company_id)
        .is("deleted_at", null)
        .maybeSingle();
      productoNuevo = pn as { id: string; name: string } | null;
      if (!productoNuevo) return { ok: false, error: "Equipo nuevo no encontrado" };
    }
    if (input.plan_type) {
      const { equiposParaQuedarse } = await import("./aceptar-equipo");
      const validos = new Set(
        (await equiposParaQuedarse(admin, session.company_id, input.plan_type)).map((e) => e.id),
      );
      let elegidos: string[];
      if (productoNuevo) {
        elegidos = [productoNuevo.id];
      } else {
        const { data: its } = await admin
          .from("free_trial_items")
          .select("product_id")
          .eq("free_trial_id", trial.id);
        elegidos = ((its ?? []) as Array<{ product_id: string }>).map((r) => r.product_id);
      }
      if (elegidos.some((id) => !validos.has(id))) {
        return {
          ok: false,
          error:
            input.plan_type === "rental"
              ? "En alquiler solo van los equipos de prueba gratuita (la Esencial de pie o de sobremesa)."
              : input.plan_type === "renting"
                ? "Ese equipo no tiene plan de renting."
                : "Ese equipo no tiene precio de venta.",
        };
      }
    }

    // 2) Si era lead, convertirlo a cliente
    let customerId = trial.customer_id;
    // Comercial de la venta (para objetivos, comisiones y puntos): el dueño
    // del lead al convertirlo; si la prueba era de un cliente, su comercial.
    let comercialVenta: string | null = null;
    if (!customerId && trial.lead_id) {
      const { data: lead } = await admin
        .from("leads")
        .select(
          "id, party_kind, legal_name, trade_name, first_name, last_name, email, phone_primary, phone_company, tax_id, notes, assigned_user_id, created_by",
        )
        .eq("id", trial.lead_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      if (!lead) return { ok: false, error: "Lead origen no encontrado" };
      const l = lead as {
        id: string;
        party_kind: "individual" | "company";
        legal_name: string | null;
        trade_name: string | null;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        phone_primary: string | null;
        phone_company: string | null;
        tax_id: string | null;
        notes: string | null;
        assigned_user_id: string | null;
        created_by: string | null;
      };
      const { resolverDuenoCliente } = await import("@/modules/leads/dueno-cliente");
      const duenoCliente = await resolverDuenoCliente(admin, {
        leadId: l.id,
        companyId: session.company_id,
        asignado: l.assigned_user_id,
        creador: l.created_by,
        convierte: session.user_id,
      });
      comercialVenta = duenoCliente ?? null;
      const { data: createdCust, error: cErr } = await admin
        .from("customers")
        .insert({
          company_id: session.company_id,
          party_kind: l.party_kind,
          legal_name: l.legal_name,
          trade_name: l.trade_name,
          first_name: l.first_name,
          last_name: l.last_name,
          email: l.email,
          phone_primary: l.phone_primary,
          // customers NO tiene phone_company (solo leads). La columna equivalente
          // en customers es phone_secondary. Mapear igual que convertLeadToCustomerAction.
          phone_secondary: l.phone_company,
          tax_id: l.tax_id,
          notes: l.notes,
          // REGLA (Mario 12-11): hereda a quien trabajó el lead (su comercial,
          // el último que lo tuvo o quien lo creó); si no, quien acepta. Nunca null.
          assigned_user_id: duenoCliente,
          assigned_at: new Date().toISOString(),
          source_lead_id: l.id,
          is_active: true,
        })
        .select("id")
        .single();
      if (cErr) return { ok: false, error: `No se pudo crear cliente: ${cErr.message}` };
      customerId = (createdCust as { id: string }).id;
      // MIGRAR las direcciones del lead al nuevo cliente (igual que
      // convertLeadToCustomerAction). Sin esto el cliente nuevo se queda SIN
      // dirección y el contrato no se puede firmar ("Dirección de instalación"
      // pendiente), aunque la prueba sí tuviera dirección.
      try {
        await admin
          .from("addresses")
          .update({ customer_id: customerId, lead_id: null })
          .eq("lead_id", l.id);
      } catch (e) {
        console.error("[acceptFreeTrial] migrar direcciones lead→cliente:", e);
      }
      // IBAN del lead (Mario 2026-12-04) → cuenta bancaria del cliente. Nunca lanza.
      {
        const { pasarIbanLeadACliente } = await import("@/modules/leads/iban-lead-servidor");
        await pasarIbanLeadACliente(admin, {
          companyId: session.company_id,
          leadId: l.id,
          customerId,
          userId: session.user_id,
          titular: null,
        });
      }
      // Marcar lead convertido y soft-delete (mismo flow que markContractSigned)
      await admin
        .from("leads")
        .update({
          status: "converted",
          // Plan revisión de leads (I2): antes no se rellenaban y el lead
          // quedaba convertido «a medias», sin enlace a su cliente.
          converted_at: new Date().toISOString(),
          converted_to_customer_id: customerId,
          deleted_at: new Date().toISOString(),
        })
        .eq("id", l.id);
    }
    if (!customerId) return { ok: false, error: "Prueba sin cliente ni lead" };

    // 3) Reference code C-YYYY-NNNN
    // Numeración con contador atómico (auditoría 2026-10-01, I25: antes
    // max()+1 sin bloqueo, orden de texto y año UTC).
    const referenceCode = await siguienteReferencia(
      admin,
      session.company_id,
      "contracts",
      "C",
    );

    // 3.5) Construir customer_snapshot inmutable para el contrato
    let customerSnapshot: Record<string, unknown> = {};
    try {
      const { data: cust } = await admin
        .from("customers")
        .select(
          "party_kind, legal_name, trade_name, first_name, last_name, email, phone_primary, tax_id",
        )
        .eq("id", customerId)
        .maybeSingle();
      if (cust) customerSnapshot = cust as Record<string, unknown>;
    } catch {
      /* fail-soft */
    }

    if (!comercialVenta && customerId) {
      const { data: cu } = await admin
        .from("customers")
        .select("assigned_user_id")
        .eq("id", customerId)
        .eq("company_id", session.company_id)
        .maybeSingle();
      comercialVenta = (cu as { assigned_user_id: string | null } | null)?.assigned_user_id ?? null;
    }
    comercialVenta = comercialVenta ?? session.user_id;

    // Copia de las cláusulas del plan, como al crear desde propuesta: así el
    // contrato firmado conserva las condiciones aunque luego cambie la
    // plantilla (auditoría 2026-11-26: salía «Cláusulas (0)»).
    let clausesSnapshot: Array<{ title: string; body: string; display_order: number }> = [];
    try {
      const planClausulas = input.plan_type ?? "renting";
      const leer = () =>
        admin
          .from("contract_clause_templates")
          .select("title, body, display_order")
          .eq("company_id", session.company_id)
          .eq("plan_type", planClausulas)
          .eq("is_active", true)
          .order("display_order");
      let { data: tpls } = await leer();
      if (!tpls || (tpls as Array<unknown>).length === 0) {
        await admin.rpc("seed_default_clauses", { p_company_id: session.company_id });
        tpls = (await leer()).data;
      }
      clausesSnapshot = ((tpls ?? []) as Array<{ title: string; body: string; display_order: number }>).map(
        (t) => ({ title: t.title, body: t.body, display_order: t.display_order }),
      );
    } catch (e) {
      console.warn("[acceptFreeTrial] cláusulas:", e);
    }

    // 4) Crear contrato en draft con customer_snapshot
    const planType = input.plan_type ?? "renting";
    const maintenanceIncluded = input.maintenance_included ?? false;
    // Con el equipo de la prueba el contrato se activa al firmar con inicio
    // ese día (contrato-de-prueba.ts): la elección se toma con la fecha de hoy.
    // Si cambia de equipo, el inicio es el de la instalación nueva y se elige
    // al firmar, con la fecha de inicio. Si se firma un día 1, el generador la
    // ignora (mesDeLaPrimeraCuota).
    const primeraCuotaMesSiguiente =
      ["rental", "renting"].includes(planType) &&
      destino !== "cambiar" &&
      primeraCuotaMesSiguienteAGuardar(madridDateKey(new Date()), input.primera_cuota_mes_siguiente === true);
    const insertarContrato = (extra: Record<string, unknown>) =>
      admin
        .from("contracts")
        .insert({
          company_id: session.company_id,
          customer_id: customerId,
          reference_code: referenceCode,
          status: "draft",
          plan_type: planType,
          monthly_cents: input.monthly_cents ?? null,
          total_cash_cents: input.total_cents ?? null,
          duration_months: input.duration_months ?? null,
          permanence_months: planType === "rental" ? input.duration_months ?? null : null,
          deposit_cents: input.deposit_cents ?? null,
          maintenance_included: maintenanceIncluded,
          maintenance_periodicity_months: maintenanceIncluded
            ? input.maintenance_periodicity_months ?? 12
            : null,
          maintenance_months_included: maintenanceIncluded
            ? input.maintenance_months_included ?? null
            : null,
          source_free_trial_id: trial.id,
          customer_snapshot: customerSnapshot,
          clauses_snapshot: clausesSnapshot,
          created_by: session.user_id,
          // Sin esto la venta quedaba sin comercial (auditoría 2026-11-26).
          assigned_user_id: comercialVenta,
          assigned_at: new Date().toISOString(),
          ...(formaPagoCuotas && ["rental", "renting"].includes(planType)
            ? { payment_method_recurring: formaPagoCuotas }
            : {}),
          ...extra,
        })
        .select("id")
        .single();
    let { data: createdContract, error: kErr } = await insertarContrato(
      primeraCuotaMesSiguiente ? { primera_cuota_mes_siguiente: true } : {},
    );
    // Sin la migración 20261204170000: se crea como siempre («este mes»).
    if (kErr && primeraCuotaMesSiguiente && /primera_cuota_mes_siguiente/i.test(kErr.message ?? "")) {
      ({ data: createdContract, error: kErr } = await insertarContrato({}));
    }
    if (kErr) return { ok: false, error: `No se pudo crear contrato: ${kErr.message}` };
    const contractId = (createdContract as { id: string }).id;

    // 5) Copiar items de la prueba como contract_items con todos los
    // campos NOT NULL: product_name_snapshot, product_kind_snapshot,
    // unit_price_cents (lo cogemos del pricing plan o cost del producto).
    try {
      const { data: items } = await admin
        .from("free_trial_items")
        .select("product_id, quantity, product_name_snapshot")
        .eq("free_trial_id", trial.id);
      const list = productoNuevo
        ? [{ product_id: productoNuevo.id, quantity: 1, product_name_snapshot: productoNuevo.name.trim() }]
        : ((items ?? []) as Array<{
            product_id: string;
            quantity: number;
            product_name_snapshot: string;
          }>);
      if (list.length > 0) {
        const productIds = list.map((it) => it.product_id);
        // Cargamos kind y precio de cada producto
        const { data: prods } = await admin
          .from("products")
          .select("id, kind, cost_cents")
          .in("id", productIds);
        const prodMap = new Map(
          ((prods ?? []) as Array<{
            id: string;
            kind: string;
            cost_cents: number | null;
          }>).map((p) => [p.id, p]),
        );
        // Precio por unidad SEGÚN EL PLAN elegido (no siempre cash):
        //  - cash:           precio total de venta del plan cash.
        //  - rental/renting: CUOTA MENSUAL del plan del tipo elegido (prefiere
        //    la duración elegida). Antes se cogía siempre el precio cash, así
        //    que un contrato de ALQUILER mostraba el precio de VENTA en la
        //    línea del producto.
        const { data: plans } = await admin
          .from("product_pricing_plans")
          .select(
            "product_id, plan_type, duration_months, total_price_cents, total_price_individual_cents, monthly_price_cents, monthly_price_individual_cents",
          )
          .in("product_id", productIds)
          .eq("plan_type", planType)
          .eq("is_active", true);
        type PlanRow = {
          product_id: string;
          duration_months: number | null;
          total_price_cents: number | null;
          total_price_individual_cents: number | null;
          monthly_price_cents: number | null;
          monthly_price_individual_cents: number | null;
        };
        const priceMap = new Map<string, number>();
        for (const pl of ((plans ?? []) as PlanRow[])) {
          const price =
            planType === "cash"
              ? pl.total_price_individual_cents ?? pl.total_price_cents
              : pl.monthly_price_individual_cents ?? pl.monthly_price_cents;
          if (price == null) continue;
          // Preferimos el plan cuya duración coincide con la elegida.
          const matchesDuration =
            planType === "cash" ||
            pl.duration_months == null ||
            pl.duration_months === (input.duration_months ?? null);
          if (!priceMap.has(pl.product_id) || matchesDuration) {
            priceMap.set(pl.product_id, price);
          }
        }

        // CONDICIONES DEL CONTRATO: lo que se fijó en la ventana de aceptar
        // manda. cash → precio total; alquiler/renting → cuota mensual. Se
        // reparte por unidad. Así, si el alquiler es 39,90 €/mes, la línea
        // refleja 39,90 (NO 0 ni el precio de venta), aunque el producto no
        // tenga un plan de precio configurado para esa duración.
        const totalUnits = list.reduce((s, it) => s + (it.quantity || 1), 0);
        const contractAmount =
          planType === "cash" ? input.total_cents ?? null : input.monthly_cents ?? null;
        const perUnitFromContract =
          contractAmount != null && totalUnits > 0
            ? Math.round(contractAmount / totalUnits)
            : null;
        const singleItem = list.length === 1;

        const rows = list.map((it, idx) => {
          const p = prodMap.get(it.product_id);
          const planPrice = priceMap.get(it.product_id) ?? null;
          const fallbackCost = planType === "cash" ? p?.cost_cents ?? 0 : 0;
          // Un solo equipo (caso típico): mandan las condiciones del contrato.
          // Varios: precio por producto del plan y, si falta, reparto del total.
          const unitPrice = singleItem
            ? perUnitFromContract ?? planPrice ?? fallbackCost
            : planPrice ?? perUnitFromContract ?? fallbackCost;
          return {
            contract_id: contractId,
            company_id: session.company_id,
            product_id: it.product_id,
            quantity: it.quantity,
            product_name_snapshot: it.product_name_snapshot,
            product_kind_snapshot: p?.kind ?? "equipment",
            unit_price_cents: unitPrice,
            installation_address_id: trial.installation_address_id,
            display_order: idx,
          };
        });
        const { error: ciErr } = await admin
          .from("contract_items")
          .insert(rows);
        if (ciErr) {
          console.error("[acceptFreeTrial] contract_items insert:", ciErr.message);
        }
      }
    } catch (e) {
      console.warn("[acceptFreeTrial] contract_items copy:", e);
    }

    // 5.5) Pagos del contrato según el plan elegido. Mismo patrón que
    // createContractFromProposal (Pago contado / Fianza / 1ª cuota /
    // Instalación) para que el wizard del contrato los cobre. Idempotente.
    try {
      const payments: Array<{
        concept: string;
        amount_cents: number;
        method: string;
        moment: string;
      }> = [];
      if (planType === "cash" && input.total_cents && input.total_cents > 0) {
        payments.push({
          concept: "Pago contado",
          amount_cents: input.total_cents,
          method: "transfer",
          moment: "on_signature",
        });
      }
      if (planType === "rental" && input.deposit_cents && input.deposit_cents > 0) {
        payments.push({
          concept: "Fianza",
          amount_cents: input.deposit_cents,
          method: "transfer",
          moment: "on_signature",
        });
      }
      if (
        planType === "rental" &&
        input.charge_first_payment_now &&
        input.monthly_cents &&
        input.monthly_cents > 0
      ) {
        payments.push({
          concept: "1ª cuota",
          amount_cents: input.monthly_cents,
          method: "transfer",
          moment: "on_signature",
        });
      }
      if (input.installation_cents && input.installation_cents > 0) {
        payments.push({
          concept: "Instalación",
          amount_cents: input.installation_cents,
          method: "cash",
          // Solo hay instalación futura si cambia de equipo; si se queda el
          // instalado, se cobra al firmar (antes quedaba esperando una
          // instalación que no iba a llegar).
          moment: destino === "cambiar" ? "on_installation" : "on_signature",
        });
      }
      if (payments.length > 0) {
        const { count: existingPayments } = await admin
          .from("contract_payments")
          .select("id", { count: "exact", head: true })
          .eq("contract_id", contractId);
        if ((existingPayments ?? 0) === 0) {
          await admin.from("contract_payments").insert(
            payments.map((pay) => ({
              contract_id: contractId,
              company_id: session.company_id,
              concept: pay.concept,
              amount_cents: pay.amount_cents,
              method: pay.method,
              moment: pay.moment,
              status: "pending",
            })),
          );
        }
      }
    } catch (e) {
      console.warn("[acceptFreeTrial] contract_payments:", e);
    }

    // 6) Si ya hay installation enlazada (vía installations.free_trial_id),
    // la enlazamos también al nuevo contract_id Y al customer_id (que
    // puede no existir aún si la prueba era de un lead).
    // Si CAMBIA de equipo, la instalación de la prueba no es la del contrato:
    // solo se le pone el cliente, y al firmar se crea la del equipo nuevo.
    try {
      await admin
        .from("installations")
        .update(
          destino === "cambiar"
            ? { customer_id: customerId }
            : { contract_id: contractId, customer_id: customerId },
        )
        .eq("free_trial_id", trial.id)
        .eq("company_id", session.company_id);
    } catch {
      /* no-op */
    }

    // 7) Backfill customer_equipment para pruebas a lead: ahora que el
    // customer existe, creamos los equipos del cliente apuntando a la
    // installation que se creó al instalar la prueba. Idempotente: si ya
    // existe (prueba a customer), no duplicamos.
    try {
      const { data: existingCE } = await admin
        .from("customer_equipment")
        .select("id")
        .eq("customer_id", customerId)
        .in(
          "installation_id",
          [
            ...(
              (await admin
                .from("installations")
                .select("id")
                .eq("free_trial_id", trial.id)
                .then((r: { data: Array<{ id: string }> | null }) => r.data ?? [])) as Array<{ id: string }>
            ).map((x) => x.id),
          ],
        );
      if (destino !== "cambiar" && ((existingCE ?? []) as Array<unknown>).length === 0) {
        const { data: instRow } = await admin
          .from("installations")
          .select("id, address_id")
          .eq("free_trial_id", trial.id)
          // Puede haber también la desinstalación o una cancelada: solo la
          // instalación hecha de la prueba (antes maybeSingle fallaba).
          .eq("kind", "free_trial")
          .eq("status", "completed")
          .order("completed_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const inst = instRow as { id: string; address_id: string | null } | null;
        if (inst) {
          const { data: ftItems } = await admin
            .from("free_trial_items")
            .select("product_id, quantity, serial_number")
            .eq("free_trial_id", trial.id);
          const list = ((ftItems ?? []) as Array<{
            product_id: string;
            quantity: number;
            serial_number: string | null;
          }>);
          if (list.length > 0) {
            await admin.from("customer_equipment").insert(
              list.map((it) => ({
                company_id: session.company_id,
                customer_id: customerId,
                product_id: it.product_id,
                installation_id: inst.id,
                address_id: inst.address_id ?? trial.installation_address_id,
                serial_number: it.serial_number,
                installed_at: new Date().toISOString().slice(0, 10),
                notes: "Equipo de prueba gratuita aceptada",
              })),
            );
          }
        }
      }
    } catch (e) {
      console.warn("[acceptFreeTrial] customer_equipment backfill:", e);
    }

    // 7.5) Qué pasa con el equipo de prueba. Nunca se queda colgando: o es
    // definitivo, o hay orden de reinstalar, o hay orden de retirarlo.
    let ordenEquipo: string | null = null;
    try {
      if (destino === "reinstalar") {
        const { data: instPrueba } = await admin
          .from("installations")
          .select("id")
          .eq("free_trial_id", trial.id)
          .eq("kind", "free_trial")
          .eq("company_id", session.company_id);
        const idsInst = ((instPrueba ?? []) as Array<{ id: string }>).map((x) => x.id);
        const { data: ce } = idsInst.length
          ? await admin
              .from("customer_equipment")
              .select("id, product_id, address_id, serial_number")
              .eq("company_id", session.company_id)
              .eq("customer_id", customerId)
              .in("installation_id", idsInst)
              .limit(1)
          : { data: [] };
        const eq = ((ce ?? []) as Array<{
          id: string;
          product_id: string | null;
          address_id: string | null;
          serial_number: string | null;
        }>)[0];
        const ref = await siguienteReferencia(admin, session.company_id, "installations", "I");
        const { data: reub, error: rErr } = await admin
          .from("installations")
          .insert({
            company_id: session.company_id,
            kind: "relocation",
            status: "unscheduled",
            reference_code: ref,
            customer_id: customerId,
            contract_id: contractId,
            address_id: eq?.address_id ?? trial.installation_address_id,
            notes: [
              "Reinstalación para fijar el equipo de la prueba gratuita",
              eq ? `customer_equipment_id=${eq.id}` : "",
            ]
              .filter(Boolean)
              .join(" · "),
          })
          .select("id")
          .single();
        if (rErr) throw rErr;
        ordenEquipo = (reub as { id: string }).id;
        if (eq?.product_id) {
          await admin.from("installation_items").insert({
            installation_id: ordenEquipo,
            company_id: session.company_id,
            product_id: eq.product_id,
            quantity: 1,
            serial_number: eq.serial_number,
            notes: "Reinstalación del equipo de prueba",
          });
        }
      } else if (destino === "cambiar") {
        const { data: almacenes } = await admin
          .from("warehouses")
          .select("id")
          .eq("company_id", session.company_id)
          .is("deleted_at", null)
          .order("is_used_equipment_default", { ascending: false })
          .limit(1);
        const almacen = ((almacenes ?? []) as Array<{ id: string }>)[0]?.id;
        if (!almacen) throw new Error("No hay almacén para devolver el equipo de prueba");
        const { scheduleFreeTrialUninstallAction } = await import("./uninstall-actions");
        const r = await scheduleFreeTrialUninstallAction({
          trial_id: trial.id,
          destination_warehouse_id: almacen,
          notes: `Cambio de equipo: se queda ${productoNuevo?.name.trim() ?? "otro equipo"}`,
        });
        if (!r.ok) throw new Error(r.error);
        ordenEquipo = r.installation_id;
      }
    } catch (e) {
      console.error("[acceptFreeTrial] orden del equipo:", e);
      // El contrato ya está creado: que quede constancia de que falta la orden.
      await admin.from("events").insert({
        company_id: session.company_id,
        subject_type: "free_trial",
        subject_id: trial.id,
        kind: "free_trial.accept_order_failed",
        payload: { destino, error: e instanceof Error ? e.message : String(e) },
        actor_user_id: session.user_id,
      });
    }

    // Cómo tiene el cliente el equipo (alquiler, compra o renting): lo usan
    // los mantenimientos incluidos y las retiradas (auditoría 2026-11-26).
    if (destino !== "cambiar") {
      try {
        const { data: instIds } = await admin
          .from("installations")
          .select("id")
          .eq("free_trial_id", trial.id)
          .eq("kind", "free_trial")
          .eq("company_id", session.company_id);
        const ids = ((instIds ?? []) as Array<{ id: string }>).map((x) => x.id);
        if (ids.length > 0) {
          await admin
            .from("customer_equipment")
            .update({ acquisition_type: planType })
            .eq("company_id", session.company_id)
            .eq("customer_id", customerId)
            .in("installation_id", ids);
        }
      } catch (e) {
        console.warn("[acceptFreeTrial] acquisition_type:", e);
      }
    }

    // 7) Marcar la prueba aceptada
    await admin
      .from("free_trials")
      .update({
        status: "accepted",
        decided_at: new Date().toISOString(),
        decided_outcome: "accepted",
        generated_contract_id: contractId,
      })
      .eq("id", trial.id);

    // 8) Eventos
    try {
      await admin.from("events").insert([
        {
          company_id: session.company_id,
          subject_type: "free_trial",
          subject_id: trial.id,
          kind: "free_trial.accepted",
          payload: {
            contract_id: contractId,
            customer_id: customerId,
            destino_equipo: destino,
            producto_nuevo_id: productoNuevo?.id ?? null,
            orden_equipo_id: ordenEquipo,
          },
          actor_user_id: session.user_id,
        },
        {
          company_id: session.company_id,
          subject_type: "contract",
          subject_id: contractId,
          kind: "contract.created",
          payload: { from_free_trial_id: trial.id },
          actor_user_id: session.user_id,
        },
      ]);
    } catch {
      /* no-op */
    }

    revalidatePath(`/pruebas-gratuitas/${trial.id}`);
    revalidatePath(`/contratos/${contractId}`);
    revalidatePath(`/clientes/${customerId}`);
    return { ok: true, contract_id: contractId, customer_id: customerId };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function rejectFreeTrialAction(id: string, reason: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  if (esSoloTecnico(session)) throw new Error("Esta acción la gestiona la oficina");
  // Admin client: la policy ft_update bloquea si ya está
  // accepted/rejected/expired/removed.
  // SEGURIDAD: admin salta RLS → filtrar por company_id y abortar si no es tuya.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const r = await admin
    .from("free_trials")
    .update({
      status: "rejected",
      decided_at: new Date().toISOString(),
      decided_outcome: "rejected",
      rejected_reason: reason,
    })
    .eq("id", id)
    .eq("company_id", session.company_id)
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (!r.data?.length) throw new Error("Prueba no encontrada o no pertenece a tu empresa");
  await admin.from("events").insert({
    company_id: session.company_id!,
    subject_type: "free_trial",
    subject_id: id,
    kind: "free_trial.rejected",
    payload: { reason },
    actor_user_id: session.user_id,
  });
  // Si se rechaza antes de instalarla, su instalación agendada y su cita
  // no deben seguir en /instalaciones ni en la agenda del instalador.
  const { cancelarInstalacionDePrueba } = await import("./instalacion-prueba");
  await cancelarInstalacionDePrueba(admin, session.company_id, id, `Prueba rechazada: ${reason}`);
  // Venta perdida: el lead no se queda en «prueba propuesta» para siempre.
  const { marcarLeadPerdidoPorPrueba } = await import("./instalacion-prueba");
  await marcarLeadPerdidoPorPrueba(admin, session.company_id, id, reason, session.user_id);
  revalidatePath("/instalaciones");
  revalidatePath(`/pruebas-gratuitas/${id}`);
  revalidatePath("/pruebas-gratuitas");
}

export async function markReturnedAction(id: string) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  if (esSoloTecnico(session)) throw new Error("Esta acción la gestiona la oficina");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Decisión usuario 2026-05-12: NO se puede marcar una prueba como
  // devuelta sin haber pasado por una orden de DESINSTALACIÓN. Si la
  // prueba está en estado `installed`/`scheduled`/`expired`/`rejected`
  // y no hay installation kind='uninstall' status='completed' enlazada,
  // bloqueamos. Excepto cuando el propio completeInstallation nos llama
  // (entonces ya existe la installation completada).
  // SEGURIDAD: admin salta RLS → filtrar por company_id y abortar si no es tuya.
  const { data: trialStateData } = await admin
    .from("free_trials")
    .select("status")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!trialStateData) throw new Error("Prueba no encontrada o no pertenece a tu empresa");
  const trialState = (trialStateData as { status: string } | null)?.status;
  if (
    trialState &&
    ["installed", "scheduled", "expired", "rejected"].includes(trialState)
  ) {
    const { data: closedUninstall } = await admin
      .from("installations")
      .select("id, status")
      .eq("free_trial_id", id)
      .eq("kind", "uninstall")
      .is("deleted_at", null)
      .eq("status", "completed")
      .limit(1)
      .maybeSingle();
    if (!closedUninstall) {
      throw new Error(
        "Para retirar la prueba primero debes agendar una desinstalación. Pulsa «Agendar desinstalación» y, cuando el técnico la complete, la prueba pasará a «retirada» automáticamente.",
      );
    }
  }

  const r = await admin
    .from("free_trials")
    .update({ status: "removed", removed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", session.company_id);
  if (r.error) throw new Error(r.error.message);

  // Re-incorporar stock como 'used' al almacén main
  const { data: wh } = await admin
    .from("warehouses")
    .select("id")
    .eq("company_id", session.company_id)
    .eq("kind", "main")
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  const warehouseId = (wh as { id: string } | null)?.id ?? null;
  if (warehouseId) {
    const { data: items } = await admin
      .from("free_trial_items")
      .select("product_id, quantity")
      .eq("free_trial_id", id);
    const itemsList = (items ?? []) as Array<{ product_id: string; quantity: number }>;
    // Devolución de stock ATÓMICA (adjust_stock_batch): todas las líneas en UNA
    // transacción. Si la RPC no está aplicada o falla, camino clásico.
    let usedAtomic = false;
    try {
      if (itemsList.length > 0) {
        await adjustStockBatch(
          session.company_id,
          session.user_id,
          itemsList.map((it) => ({
            warehouse_id: warehouseId,
            product_id: it.product_id,
            state: "used",
            delta: it.quantity,
            movement_type: "return",
            free_trial_id: id,
            notes: "Devolución prueba gratuita",
          })),
        );
      }
      usedAtomic = true;
    } catch (e) {
      // Solo fallback si la RPC no existe; otro error → propagar (evita doble
      // abono de stock). audit Fable C3.
      if (!isFunctionMissingError(e)) throw e instanceof Error ? e : new Error(String(e));
      console.error(
        "[markReturnedAction] adjust_stock_batch no aplicada, fallback:",
        e instanceof Error ? e.message : e,
      );
    }

    if (!usedAtomic) {
      // ---- Camino clásico (no atómico): solo si la RPC no está disponible ----
      for (const it of itemsList) {
        const { data: existing } = await admin
          .from("warehouse_stock")
          .select("id, quantity")
          .eq("warehouse_id", warehouseId)
          .eq("product_id", it.product_id)
          .eq("state", "used")
          .is("location_id", null)
          .maybeSingle();
        const ex = existing as { id: string; quantity: number } | null;
        if (ex) {
          await admin
            .from("warehouse_stock")
            .update({ quantity: ex.quantity + it.quantity, updated_at: new Date().toISOString() })
            .eq("id", ex.id);
        } else {
          await admin.from("warehouse_stock").insert({
            warehouse_id: warehouseId,
            product_id: it.product_id,
            company_id: session.company_id,
            quantity: it.quantity,
            state: "used",
          });
        }
        await admin.from("stock_movements").insert({
          company_id: session.company_id,
          product_id: it.product_id,
          warehouse_id: warehouseId,
          movement_type: "return",
          quantity: it.quantity,
          free_trial_id: id,
          performed_by: session.user_id,
          notes: "Devolución prueba gratuita",
          state_after: "used",
        });
      }
    }
  }

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "free_trial",
    subject_id: id,
    kind: "free_trial.returned",
    payload: {},
    actor_user_id: session.user_id,
  });
  revalidatePath(`/pruebas-gratuitas/${id}`);
  revalidatePath("/pruebas-gratuitas");
}

// ============================================================================
// Safe wrappers (result pattern) — 2026-05-20
// ============================================================================

export async function createFreeTrialSafeAction(
  input: unknown,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const id = await createFreeTrialAction(input as never);
    return { ok: true, id: id as unknown as string };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Cambia la disponibilidad del cliente (o la quita con null). Solo mientras
 * la prueba está en borrador o programada. Cliente con RLS: la policy
 * ft_update decide quién puede; si bloquea, el update vuelve vacío (no da
 * error), por eso se comprueba que haya tocado la fila.
 */
export async function guardarDisponibilidadPruebaSafeAction(
  trialId: string,
  disponibilidad: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) throw new Error("Sin empresa");
    const id = z.string().uuid().parse(trialId);
    const valor =
      disponibilidad == null
        ? null
        : parseOrFriendly(disponibilidadSchema, disponibilidad, "Disponibilidad");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = (await createClient()) as any;
    const r = await supabase
      .from("free_trials")
      .update({ disponibilidad: valor })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .in("status", ["draft", "scheduled"])
      .select("id");
    if (r.error) throw new Error(r.error.message);
    if (!r.data?.length) {
      throw new Error(
        "No se pudo guardar: la prueba ya está instalada o no tienes permiso para modificarla",
      );
    }
    revalidatePath(`/pruebas-gratuitas/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function rejectFreeTrialSafeAction(
  trialId: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await rejectFreeTrialAction(trialId, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function signAndInstallFreeTrialSafeAction(input: {
  trial_id: string;
  is_provisional: boolean;
  scheduled_for: string | null;
  customer_signer_name: string;
  customer_signer_tax_id?: string | null;
  customer_signature_data_url: string;
  representative_signature_data_url: string;
}): Promise<
  { ok: true; status: "scheduled" | "installed" } | { ok: false; error: string }
> {
  try {
    const r = await signAndInstallFreeTrialAction(input);
    return { ok: true, status: r.status };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}


/**
 * Cambia los días de prueba después de crearla (Mario 2026-11-26: 10 por
 * defecto, pero pueden ser 5, 20, 25…). Recalcula el final si ya está
 * instalada; si estaba terminada y el nuevo plazo aún no ha pasado, vuelve a
 * «instalada». Pueden el admin, el director técnico, quien la creó y el
 * dueño del lead.
 */
export async function cambiarDiasPruebaSafeAction(
  trialId: string,
  dias: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const id = z.string().uuid().parse(trialId);
    const n = z
      .number({ invalid_type_error: "Indica los días" })
      .int("Los días van sin decimales")
      .min(1, "Mínimo 1 día")
      .max(120, "Máximo 120 días")
      .parse(dias);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data } = await admin
      .from("free_trials")
      .select("id, status, installed_at, created_by, lead_id")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    const t = data as {
      status: string;
      installed_at: string | null;
      created_by: string | null;
      lead_id: string | null;
    } | null;
    if (!t) return { ok: false, error: "Prueba no encontrada" };
    if (!["draft", "scheduled", "installed", "expired"].includes(t.status)) {
      return { ok: false, error: "Esta prueba ya está decidida." };
    }
    let puede = puedeAgendarPrueba(session) || t.created_by === session.user_id;
    if (!puede && t.lead_id) {
      const { data: l } = await admin
        .from("leads")
        .select("assigned_user_id")
        .eq("id", t.lead_id)
        .eq("company_id", session.company_id)
        .maybeSingle();
      puede = (l as { assigned_user_id: string | null } | null)?.assigned_user_id === session.user_id;
    }
    if (!puede) return { ok: false, error: "No puedes cambiar los días de esta prueba." };

    const cambios: Record<string, unknown> = { duration_days: n };
    if (t.installed_at) {
      const fin = new Date(t.installed_at);
      fin.setDate(fin.getDate() + n);
      cambios.expires_at = fin.toISOString();
      if (t.status === "expired" && fin.getTime() > Date.now()) cambios.status = "installed";
    }
    const { error } = await admin
      .from("free_trials")
      .update(cambios)
      .eq("id", id)
      .eq("company_id", session.company_id);
    if (error) throw error;
    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "free_trial",
      subject_id: id,
      kind: "free_trial.duration_changed",
      payload: { duration_days: n },
      actor_user_id: session.user_id,
    });
    revalidatePath(`/pruebas-gratuitas/${id}`);
    if (t.lead_id) revalidatePath(`/leads/${t.lead_id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** Equipos que se puede quedar el cliente según alquiler o compra (aceptar-equipo.ts). */
export async function equiposParaQuedarseSafeAction(
  plan: "rental" | "cash" | "renting",
): Promise<{ ok: true; equipos: Array<{ id: string; nombre: string }> } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const p = z.enum(["rental", "cash", "renting"]).parse(plan);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { equiposParaQuedarse } = await import("./aceptar-equipo");
    return { ok: true, equipos: await equiposParaQuedarse(admin, session.company_id, p) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
