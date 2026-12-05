"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { leadCreateSchema } from "./schemas";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import type { LeadDetail, LeadListItem, LeadStatus } from "./types";
import { notifyLeadCreated } from "@/modules/notifications/notifier";
import { checkDedupe } from "@/shared/lib/dedupe/check-dedupe";
import { isBlockingDuplicate, textoDuplicado } from "@/shared/lib/dedupe/rules";
import { normalizeSpanishPhone } from "@/shared/lib/validations/spanish";

function normalizePhoneSafe(v: string | null | undefined): string | null {
  if (!v) return null;
  return normalizeSpanishPhone(v) ?? v;
}
import { awardPoints, getPointsSettings } from "@/modules/points/award";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { diasRestantesPrueba, pruebaEstaActiva } from "./prueba-lead";
import { CAMPOS_EDITABLES_LEAD, elegirCampos } from "@/modules/customers/campos-editables";
import { comprobarOrigenPropio } from "./origenes-servidor";
import { LEAD_ORIGIN } from "./schemas";
import { notasSinIban, primerIbanValido } from "@/shared/lib/validations/datos-sensibles";
import { validateIBAN } from "@/shared/lib/validations/spanish";
import { esLeadPerdido, veLeadsPerdidos } from "./visibilidad-perdidos";

export async function listLeads(filters?: {
  status?: LeadStatus;
  q?: string;
  scope?: "mine" | "all";
  assigned_user_id?: string | "unassigned";
}): Promise<LeadListItem[]> {
  const session = await requireSession();
  const { resolveVisibleUserIds, isLevel1 } = await import("@/shared/lib/auth/role-scope");
  const visibleUserIds = await resolveVisibleUserIds(session);
  if (visibleUserIds && visibleUserIds.length === 0) return [];
  // Leads perdidos (Mario 2026-12-04): el comercial no los ve; admin y directores sí.
  if (esLeadPerdido(filters?.status) && !veLeadsPerdidos(session)) return [];

  const supabase = await createClient();

  // "mine" override del usuario (aunque sea admin) para ver solo los suyos
  const forceMine = filters?.scope === "mine" && !isLevel1(session);

  // Estados visibles en /leads. Excluimos:
  //   - lost / expired: terminales sin más recorrido
  //   - converted: el lead ya pasó a cliente, vive en /clientes — no debe
  //     mantenerse como "lead convertido" en el listado de leads.
  const VALID_STATUSES: LeadStatus[] = [
    "new",
    "contacted",
    "free_trial_proposed",
    "proposal_created",
    "proposal_sent",
  ];
  const COLS_BASE =
    "id, party_kind, legal_name, trade_name, first_name, last_name, email, phone_primary, status, origin, potential, assigned_user_id, created_at, tags";

  // La misma consulta con distintas columnas: se reintenta quitando las que
  // aún no existan en la BD (is_autonomo, origen_id) sin perder ningún filtro.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const armarConsulta = (columnas: string): any => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = supabase
      .from("leads")
      .select(columnas)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200);
    if (forceMine) {
      query = query.eq("assigned_user_id", session.user_id);
    } else if (visibleUserIds) {
      // Nivel 3 ve los suyos; nivel 2 ve los suyos + equipo; nivel 1 todos.
      query = query.in("assigned_user_id", visibleUserIds);
    }
    if (filters?.status) {
      query = query.eq("status", filters.status);
    } else {
      query = query.in("status", VALID_STATUSES);
    }
    if (filters?.q) {
      const q = filters.q.replace(/[%_]/g, "");
      query = query.or(
        `legal_name.ilike.%${q}%,trade_name.ilike.%${q}%,first_name.ilike.%${q}%,last_name.ilike.%${q}%,email.ilike.%${q}%,phone_primary.ilike.%${q}%`,
      );
    }
    // Filtro por comercial asignado (solo nivel 1/2 puede usarlo de verdad —
    // niveles 3 ya están restringidos arriba a sus propios leads).
    if (filters?.assigned_user_id === "unassigned") {
      query = query.is("assigned_user_id", null);
    } else if (filters?.assigned_user_id) {
      query = query.eq("assigned_user_id", filters.assigned_user_id);
    }
    return query;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let initialRes: any = await armarConsulta(`${COLS_BASE}, is_autonomo, origen_id`);
  // Defensa: migración de orígenes propios sin aplicar → sin origen_id.
  if (initialRes.error && /origen_id/i.test(initialRes.error.message ?? "")) {
    initialRes = await armarConsulta(`${COLS_BASE}, is_autonomo`);
  }
  // Defensa: si is_autonomo no está en el cache, reintentar sin él.
  if (
    initialRes.error &&
    /is_autonomo|schema cache|Could not find/i.test(initialRes.error.message ?? "")
  ) {
    initialRes = await armarConsulta(COLS_BASE);
  }
  const data = initialRes.data;
  const error = initialRes.error;
  if (error) throw error;

  const rows = (data ?? []) as Array<{
    id: string;
    party_kind: "individual" | "company";
    is_autonomo?: boolean | null;
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone_primary: string | null;
    status: LeadStatus;
    origin: LeadListItem["origin"];
    origen_id?: string | null;
    potential: LeadListItem["potential"];
    assigned_user_id: string | null;
    created_at: string;
    tags: string[] | null;
  }>;

  // Cargar direcciones primarias de los leads listados
  const addrMap = new Map<
    string,
    {
      street: string | null;
      city: string | null;
      province: string | null;
      lat: number | null;
      lng: number | null;
    }
  >();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: addrs } = await sb
      .from("addresses")
      .select("lead_id, street, street_number, city, province, latitude, longitude, is_primary")
      .in("lead_id", ids)
      .eq("is_primary", true);
    for (const a of (addrs ?? []) as Array<{
      lead_id: string;
      street: string | null;
      street_number: string | null;
      city: string | null;
      province: string | null;
      latitude: number | null;
      longitude: number | null;
    }>) {
      addrMap.set(a.lead_id, {
        street: a.street
          ? `${a.street}${a.street_number ? `, ${a.street_number}` : ""}`
          : null,
        city: a.city,
        province: a.province,
        lat: a.latitude,
        lng: a.longitude,
      });
    }
  }

  // Marcar qué leads tienen propuestas (para mostrar "perdido" en lugar de
  // "eliminar" en la lista de acciones), prueba activa e incidencia abierta.
  const leadsWithProposals = new Set<string>();
  const leadsWithActiveTrial = new Set<string>();
  const leadsWithPendingTrial = new Set<string>();
  // Prueba que se enseña en el chip: la instalada manda sobre la pendiente.
  const trialOfLead = new Map<string, { id: string; dias: number | null }>();
  const leadsWithOpenIncident = new Set<string>();
  if (rows.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const ids = rows.map((r) => r.id);
    const [propsRes, trialsRes] = await Promise.all([
      sb
        .from("proposals")
        .select("lead_id")
        .in("lead_id", ids)
        .is("deleted_at", null),
      // Pruebas en curso: draft / scheduled / installed. Las accepted ya
      // se convirtieron en cliente y no llevan lead_id activo; rejected/
      // expired/removed están cerradas. Cargamos `id` también porque lo
      // necesitamos para el lookup de incidencias abiertas.
      sb
        .from("free_trials")
        .select("id, lead_id, status, installed_at, duration_days")
        .in("lead_id", ids)
        .is("deleted_at", null)
        .in("status", ["draft", "scheduled", "installed", "expired"]),
    ]);
    for (const p of (propsRes.data ?? []) as { lead_id: string | null }[]) {
      if (p.lead_id) leadsWithProposals.add(p.lead_id);
    }
    const trialRows = (trialsRes.data ?? []) as Array<{
      id: string;
      lead_id: string | null;
      status: string;
      installed_at: string | null;
      duration_days: number | null;
    }>;
    const trialIdToLead = new Map<string, string>();
    for (const t of trialRows) {
      if (t.lead_id) {
        // «Prueba activa» solo si el equipo está INSTALADO (Mario 2026-11-26).
        // Antes contaban también draft y scheduled, y un lead con la prueba
        // sin instalar salía como «prueba activa».
        if (pruebaEstaActiva(t.status)) {
          leadsWithActiveTrial.add(t.lead_id);
          trialOfLead.set(t.lead_id, {
            id: t.id,
            dias: diasRestantesPrueba(t.installed_at, t.duration_days),
          });
        } else {
          leadsWithPendingTrial.add(t.lead_id);
          if (!trialOfLead.has(t.lead_id)) trialOfLead.set(t.lead_id, { id: t.id, dias: null });
        }
        trialIdToLead.set(t.id, t.lead_id);
      }
    }
    // Incidencias abiertas: incidents.installation_id → installations.free_trial_id → trial → lead.
    // Estados "abierta": open/assigned/in_progress/waiting_parts/waiting_customer.
    if (trialIdToLead.size > 0) {
      const trialIds = Array.from(trialIdToLead.keys());
      const { data: ftInstalls } = await sb
        .from("installations")
        .select("id, free_trial_id")
        .in("free_trial_id", trialIds)
        .is("deleted_at", null);
      const instToTrial = new Map<string, string>();
      for (const i of (ftInstalls ?? []) as Array<{
        id: string;
        free_trial_id: string | null;
      }>) {
        if (i.free_trial_id) instToTrial.set(i.id, i.free_trial_id);
      }
      if (instToTrial.size > 0) {
        const { data: incs } = await sb
          .from("incidents")
          .select("installation_id, status")
          .in("installation_id", Array.from(instToTrial.keys()))
          .in("status", [
            "open",
            "assigned",
            "in_progress",
            "waiting_parts",
            "waiting_customer",
          ]);
        for (const inc of (incs ?? []) as Array<{
          installation_id: string | null;
          status: string;
        }>) {
          if (!inc.installation_id) continue;
          const tId = instToTrial.get(inc.installation_id);
          if (!tId) continue;
          const lId = trialIdToLead.get(tId);
          if (lId) leadsWithOpenIncident.add(lId);
        }
      }
    }
  }

  // Leads bloqueados (alta a distancia rechazada): etiqueta en la lista.
  let bloqueados = new Set<string>();
  if (rows.length > 0 && session.company_id) {
    const { idsLeadsBloqueados } = await import("./bloqueo-servidor");
    bloqueados = await idsLeadsBloqueados(
      createAdminClient(),
      session.company_id,
      rows.map((r) => r.id),
    );
  }
  const now = Date.now();
  return rows.map((r) => {
    const addr =
      addrMap.get(r.id) ??
      { street: null, city: null, province: null, lat: null, lng: null };
    const isCompany = r.party_kind === "company";
    const isAutonomo = isCompany && (r.is_autonomo ?? false);
    const personName = `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim();
    return {
      id: r.id,
      party_kind: r.party_kind,
      is_autonomo: r.is_autonomo ?? false,
      // Autónomo = persona física: muestra su nombre, no la "razón social".
      display_name: isAutonomo
        ? personName || r.legal_name || "Sin nombre"
        : isCompany
          ? r.trade_name || r.legal_name || "Sin nombre"
          : personName || "Sin nombre",
      legal_name: r.legal_name,
      // En empresa pura, mostrar persona de contacto bajo el nombre.
      // En autónomo el nombre ya ES la persona, no hay contacto extra.
      contact_name: isCompany && !isAutonomo ? personName || null : null,
      email: r.email,
      phone_primary: r.phone_primary,
      status: r.status,
      origin: r.origin,
      origen_id: r.origen_id ?? null,
      potential: r.potential,
      assigned_user_id: r.assigned_user_id,
      created_at: r.created_at,
      days_since_created: Math.floor((now - new Date(r.created_at).getTime()) / 86400000),
      tags: r.tags ?? [],
      address_street: addr.street,
      address_city: addr.city,
      address_province: addr.province,
      address_lat: addr.lat,
      address_lng: addr.lng,
      has_proposals: leadsWithProposals.has(r.id),
      has_active_trial: leadsWithActiveTrial.has(r.id),
      // Por instalar: solo si no hay otra ya instalada (esa manda).
      has_pending_trial:
        leadsWithPendingTrial.has(r.id) && !leadsWithActiveTrial.has(r.id),
      has_open_incident: leadsWithOpenIncident.has(r.id),
      trial_id: trialOfLead.get(r.id)?.id ?? null,
      trial_days_left: leadsWithActiveTrial.has(r.id)
        ? (trialOfLead.get(r.id)?.dias ?? null)
        : null,
      bloqueado: bloqueados.has(r.id),
    };
  });
}

export async function getLead(id: string): Promise<LeadDetail> {
  await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("leads")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();
  if (error) throw error;
  return data as LeadDetail;
}

export async function createLeadAction(formData: FormData) {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");

  const { rateLimit } = await import("@/shared/lib/rate-limit");
  rateLimit(`lead_create:${session.user_id}`, 30, 60_000);

  const raw = Object.fromEntries(formData.entries());
  const parsed = parseOrFriendly(leadCreateSchema, raw, "Lead");

  // Dirección 100% opcional (decisión 2026-06-10): se puede crear un lead
  // sin calle/CP/población. Si más abajo hay calle+CP se persiste como
  // dirección principal; si no, el lead se abre con el formulario de
  // dirección (?address=open) para completarla cuando se quiera.

  // Anti-duplicado server-side (cubre el caso de dos comerciales creando a la vez)
  // Regla persona ↔ empresa: el email/teléfono compartido NO bloquea si el alta
  // es de otro tipo de titular (ver isBlockingDuplicate). El DNI/CIF sí.
  const dups = (
    await checkDedupe({
      tax_id: parsed.tax_id || undefined,
      email: parsed.email || undefined,
      phone: parsed.phone_primary || undefined,
    })
  ).filter((m) => isBlockingDuplicate(m, parsed.party_kind));
  if (dups.length > 0) {
    // A6 (2026-12-04): sin el nombre si el usuario no puede ver esa ficha; el
    // aviso «Ya existe» del formulario ofrece abrirla o pedir el traspaso.
    // Patrón result: en producción Next redacta el mensaje de un throw.
    return { ok: false as const, error: textoDuplicado(dups[0]!) };
  }

  // Origen propio: tiene que ser de la empresa y estar activo; fuerza 'other'.
  const origenId = parsed.origen_id || null;
  if (origenId) {
    // Patrón result (como el duplicado): en producción Next redacta el throw.
    try {
      await comprobarOrigenPropio(session.company_id, origenId);
    } catch (e) {
      return { ok: false as const, error: toActionError(e) };
    }
  }
  const originFinal = origenId ? "other" : parsed.origin;

  // IBAN (Mario 2026-12-04): el del campo o, si no, el primero válido que el
  // comercial haya escrito en las notas (luego se tapa en la nota).
  const ibanCampo = (parsed.iban ?? "").replace(/[\s.-]/g, "").toUpperCase();
  if (ibanCampo && !validateIBAN(ibanCampo)) {
    return { ok: false as const, error: "IBAN no válido: revisa los dígitos." };
  }
  const ibanLead = ibanCampo || primerIbanValido(parsed.notes);

  const supabase = await createClient();
  const isLevel3 = session.roles.includes("sales_rep") || session.roles.includes("telemarketer");
  const insertPayload: Record<string, unknown> = {
    company_id: session.company_id,
    party_kind: parsed.party_kind,
    is_autonomo:
      parsed.party_kind === "company" ? !!parsed.is_autonomo : false,
    legal_name: parsed.legal_name || null,
    trade_name: parsed.trade_name || null,
    first_name: parsed.first_name || null,
    last_name: parsed.last_name || null,
    email: parsed.email || null,
    phone_primary: normalizePhoneSafe(parsed.phone_primary),
    phone_company: normalizePhoneSafe(parsed.phone_company),
    tax_id: parsed.tax_id || null,
    origin: originFinal,
    ...(origenId ? { origen_id: origenId } : {}),
    potential: parsed.potential,
    // I1 (auditoría 2026-12-03): un IBAN en notas lo vería cualquier rol.
    notes: notasSinIban(parsed.notes) || null,
    // Si lo crea nivel 3, queda asignado a sí mismo (decisión 1.10)
    assigned_user_id: isLevel3 ? session.user_id : null,
    assigned_at: isLevel3 ? new Date().toISOString() : null,
    origin_tmk_user_id:
      originFinal === "tmk" && session.roles.includes("telemarketer")
        ? session.user_id
        : null,
    created_by: session.user_id,
  };
  let res = await supabase
    .from("leads")
    .insert(insertPayload as never)
    .select("id")
    .single();
  // Defensa schema cache: si is_autonomo no existe aún, reintentamos sin él.
  if (res.error && /is_autonomo/i.test(res.error.message ?? "")) {
    delete insertPayload.is_autonomo;
    res = await supabase
      .from("leads")
      .insert(insertPayload as never)
      .select("id")
      .single();
  }
  // Defensa: migración de orígenes propios sin aplicar → guardar sin origen_id.
  if (res.error && /origen_id/i.test(res.error.message ?? "")) {
    delete insertPayload.origen_id;
    res = await supabase
      .from("leads")
      .insert(insertPayload as never)
      .select("id")
      .single();
  }
  const { data, error } = res;
  if (error) throw error;
  const newId = (data as { id: string }).id;

  if (ibanLead) {
    try {
      const { guardarIbanLead } = await import("./iban-lead-servidor");
      await guardarIbanLead(createAdminClient(), {
        companyId: session.company_id,
        leadId: newId,
        iban: ibanLead,
        userId: session.user_id,
      });
    } catch (e) {
      // El lead ya está creado: no se pierde el alta por el IBAN.
      console.error("[createLead] IBAN:", e instanceof Error ? e.message : e);
    }
  }

  // Si rellenó la dirección opcional al crear, persistirla como principal
  if (parsed.address_street && parsed.address_postal_code) {
    await supabase.from("addresses").insert({
      company_id: session.company_id,
      lead_id: newId,
      kind: parsed.party_kind === "company" ? "office" : "home",
      is_primary: true,
      street_type: parsed.address_street_type || "calle",
      street: parsed.address_street,
      street_number: parsed.address_street_number || null,
      portal: parsed.address_portal || null,
      floor: parsed.address_floor || null,
      door: parsed.address_door || null,
      postal_code: parsed.address_postal_code,
      city: parsed.address_city || null,
      province: parsed.address_province || null,
      latitude: parsed.address_latitude ?? null,
      longitude: parsed.address_longitude ?? null,
    } as never);
  }

  // Emitir evento timeline
  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "lead",
    subject_id: newId,
    kind: "lead.created",
    payload: { party_kind: parsed.party_kind, origin: originFinal, origen_id: origenId },
    actor_user_id: session.user_id,
  } as never);

  // Notificar SOLO si el lead lo crea un nivel 1/2 sin asignárselo a sí mismo
  // (evita ruido cuando un comercial captura su propio lead). Si el creador es
  // nivel 3 (sales_rep / telemarketer) no notifica.
  const isLevel3Creator =
    session.roles.includes("sales_rep") || session.roles.includes("telemarketer");
  if (!isLevel3Creator) {
    const leadName =
      parsed.party_kind === "company"
        ? parsed.trade_name || parsed.legal_name || "Sin nombre"
        : `${parsed.first_name ?? ""} ${parsed.last_name ?? ""}`.trim() || "Sin nombre";
    await notifyLeadCreated(session.company_id, newId, leadName);
  }

  // Puntos: lead captado por telemarketer (origin tmk)
  if (originFinal === "tmk" && session.roles.includes("telemarketer")) {
    try {
      const cfg = await getPointsSettings(session.company_id);
      await awardPoints({
        company_id: session.company_id,
        user_id: session.user_id,
        points: cfg.points_lead_captured,
        reason: "lead_captured",
        subject_type: "lead",
        subject_id: newId,
      });
    } catch {
      /* no-op fail-soft */
    }
  }

  revalidatePath("/leads");
  // Si NO se rellenó dirección, abrir directamente el formulario completo en
  // la ficha del lead (mismo modal que cliente, con MapPicker).
  const noAddress = !parsed.address_street || !parsed.address_postal_code;
  redirect(`/leads/${newId}${noAddress ? "?address=open" : ""}` as never);
}

/**
 * Convierte un lead en cliente: crea customer copiando datos del lead, mueve
 * todas sus direcciones (RPC promote_lead_to_customer) y marca el lead como
 * 'converted' con converted_to_customer_id.
 */
export async function convertLeadToCustomerAction(leadId: string): Promise<string> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Usuario sin empresa");
  // Lead bloqueado (alta a distancia rechazada): no se trabaja (Mario 2026-12-05).
  {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, leadId);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  const { data: lead, error: e1 } = await supabase
    .from("leads")
    .select(
      "id, party_kind, legal_name, trade_name, first_name, last_name, email, phone_primary, phone_company, tax_id, notes, status, converted_to_customer_id, assigned_user_id, created_by",
    )
    .eq("id", leadId)
    .is("deleted_at", null)
    .single();
  if (e1) throw e1;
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
    status: string;
    converted_to_customer_id: string | null;
    assigned_user_id: string | null;
    created_by: string | null;
  };
  // Admin client para todo el flow. La policy customers_insert_by_scope
  // limita el INSERT a roles concretos y un nivel 3 (sales_rep) no
  // pasaba: explotaba con "new row violates row-level security policy".
  // Como ya validamos que el lead pertenece a la empresa del caller
  // arriba, es seguro usar admin para crear el customer.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Si ya estaba convertido, devolver el customer_id existente sin tirar
  if (l.converted_to_customer_id) {
    await admin
      .from("proposals")
      .update({ customer_id: l.converted_to_customer_id, lead_id: null })
      .eq("lead_id", l.id);
    return l.converted_to_customer_id;
  }

  const { resolverDuenoCliente } = await import("./dueno-cliente");
  const duenoCliente = await resolverDuenoCliente(admin, {
    leadId: l.id,
    companyId: session.company_id,
    asignado: l.assigned_user_id,
    creador: l.created_by,
    convierte: session.user_id,
  });

  const { data: created, error: e2 } = await admin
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
      phone_secondary: l.phone_company,
      tax_id: l.tax_id,
      notes: l.notes,
      is_active: true,
      // REGLA (Mario 12-11): el cliente HEREDA a quien trabajó el lead: su
      // comercial; si no tiene, el último comercial que lo tuvo o el que lo
      // creó; solo en último caso quien convierte. Nunca null.
      assigned_user_id: duenoCliente,
      assigned_at: new Date().toISOString(),
      created_by: session.user_id,
      source_lead_id: l.id,
    })
    .select("id")
    .single();
  if (e2) {
    console.error("[convertLeadToCustomer] customers insert failed:", e2.message);
    throw new Error(`No se pudo crear cliente: ${e2.message}`);
  }
  const customerId = (created as { id: string }).id;

  // IBAN del lead (Mario 2026-12-04) → cuenta bancaria del cliente. Nunca lanza.
  {
    const { pasarIbanLeadACliente } = await import("./iban-lead-servidor");
    const titular =
      l.party_kind === "company"
        ? l.legal_name || l.trade_name
        : `${l.first_name ?? ""} ${l.last_name ?? ""}`.trim();
    await pasarIbanLeadACliente(admin, {
      companyId: session.company_id,
      leadId: l.id,
      customerId,
      userId: session.user_id,
      titular: titular || null,
    });
  }

  // Mover TODAS las propuestas del lead al nuevo cliente. Admin client
  // porque la policy proposals_update_draft bloquea updates a propuestas
  // que ya estén en accepted/sent.
  await admin
    .from("proposals")
    .update({ customer_id: customerId, lead_id: null })
    .eq("lead_id", l.id);

  // Mover direcciones del lead → cliente. Usamos admin client con UPDATE
  // directo en vez del RPC promote_lead_to_customer (que vive en schema
  // `app` y a veces no es accesible via supabase.rpc desde JS porque el
  // PostgREST API solo expone schemas en `db_schema_search_path`).
  await admin
    .from("addresses")
    .update({ customer_id: customerId, lead_id: null })
    .eq("lead_id", l.id)
    .is("deleted_at", null);

  // Admin client para garantizar el UPDATE: la policy leads_update_by_scope
  // puede dejar fuera al usuario actual según su rol/scope, y entonces el
  // status quedaría sin actualizar (lead aparecería como NO convertido y se
  // permitiría volver a "Convertir a cliente" duplicando datos).
  await admin
    .from("leads")
    .update({
      status: "converted",
      converted_at: new Date().toISOString(),
      converted_to_customer_id: customerId,
    })
    .eq("id", l.id);

  // Admin para los events: events_insert puede limitar por scope y
  // hemos visto que un nivel 3 puede no tener policy para insertar
  // events del subject_type "customer". No bloquear el conversion por
  // un audit log perdido.
  try {
    await admin.from("events").insert([
      {
        company_id: session.company_id,
        subject_type: "lead",
        subject_id: l.id,
        kind: "lead.converted",
        payload: { customer_id: customerId },
        actor_user_id: session.user_id,
      },
      {
        company_id: session.company_id,
        subject_type: "customer",
        subject_id: customerId,
        kind: "customer.created",
        payload: { from_lead_id: l.id },
        actor_user_id: session.user_id,
      },
    ]);
  } catch (e) {
    console.error("[convertLeadToCustomer] events insert failed:", e);
    /* no bloquear */
  }

  revalidatePath(`/leads/${l.id}`);
  revalidatePath("/leads");
  revalidatePath("/clientes");
  return customerId;
}

/**
 * Orden de progresión de estados. Sólo subimos, nunca bajamos.
 * 'lost' y 'expired' son terminales — no se promueven automáticamente.
 */
const STATUS_ORDER: Record<LeadStatus, number> = {
  new: 0,
  contacted: 1,
  free_trial_proposed: 2,
  proposal_created: 3,
  proposal_sent: 4,
  converted: 5,
  lost: 99,
  expired: 99,
};

/**
 * Sube el estado del lead al objetivo si y sólo si está más adelante en el flujo
 * y no es un estado terminal. No-op si ya está igual o más avanzado.
 */
export async function bumpLeadStatus(leadId: string, target: LeadStatus): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) return;
  {
    // Un lead bloqueado no avanza solo en el embudo.
    const { leadBloqueado } = await import("./bloqueo-servidor");
    if (await leadBloqueado(createAdminClient(), session.company_id, leadId)) return;
  }
  // Admin client: la policy leads_update_by_scope filtra por scope (admin /
  // sales+tmk department / assigned+created_by own). Si el lead no es
  // del usuario que ejecuta (típico en bumps automáticos disparados desde
  // markProposalSent etc.), el UPDATE silente fallaba y el embudo se
  // quedaba congelado.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  const { data } = await admin
    .from("leads")
    .select("status")
    .eq("id", leadId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!data) return;
  const current = (data as { status: LeadStatus }).status;
  if (STATUS_ORDER[current] >= 99) return; // terminal
  if (STATUS_ORDER[target] <= STATUS_ORDER[current]) return;

  await admin
    .from("leads")
    .update({ status: target })
    .eq("id", leadId)
    .eq("company_id", session.company_id);
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "lead",
    subject_id: leadId,
    kind: "lead.status_changed",
    payload: { from: current, to: target, auto: true },
    actor_user_id: session.user_id,
  });
}

/**
 * Registra contacto (call/whatsapp/email) en agenda + timeline + bump a contacted.
 */
export async function logLeadContactAction(
  leadId: string,
  channel: "call" | "whatsapp" | "email",
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Lead bloqueado (alta a distancia rechazada): no se trabaja (Mario 2026-12-05).
  {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, leadId);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const now = new Date().toISOString();

  const titleMap = {
    call: "Llamada",
    whatsapp: "WhatsApp",
    email: "Email",
  } as const;

  await supabase.from("agenda_events").insert({
    company_id: session.company_id,
    kind: channel === "call" ? "call" : "manual",
    status: "completed",
    title: `${titleMap[channel]} a lead`,
    starts_at: now,
    assigned_user_id: session.user_id,
    subject_type: "lead",
    subject_id: leadId,
    created_by: session.user_id,
  });

  await supabase.from("events").insert({
    company_id: session.company_id,
    subject_type: "lead",
    subject_id: leadId,
    kind: "lead.contacted",
    payload: { channel },
    actor_user_id: session.user_id,
  });

  await bumpLeadStatus(leadId, "contacted");
  revalidatePath(`/leads/${leadId}`);
}

/**
 * Actualiza datos básicos del lead (nombre, contacto, notas, potencial,
 * tax_id…). NO toca status ni converted_at — para eso hay otras actions.
 */
export async function updateLeadAction(
  leadId: string,
  input: {
    party_kind?: "individual" | "company";
    legal_name?: string | null;
    trade_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone_primary?: string | null;
    phone_company?: string | null;
    tax_id?: string | null;
    notes?: string | null;
    potential?: "unknown" | "A" | "B" | "C";
    /** Origen del sistema. Con origen_id se ignora y se guarda 'other'. */
    origin?: string;
    /** Origen propio de la empresa; null = quitarlo. */
    origen_id?: string | null;
  },
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Lead bloqueado (alta a distancia rechazada): no se trabaja (Mario 2026-12-05).
  {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, leadId);
  }
  // I13: solo columnas de la lista blanca (nunca status, assigned_user_id,
  // deleted_at, company_id…), y los enums se validan aquí porque el update
  // va con el admin client.
  const permitido = elegirCampos(input, CAMPOS_EDITABLES_LEAD);
  if (
    permitido.party_kind !== undefined &&
    permitido.party_kind !== "individual" &&
    permitido.party_kind !== "company"
  ) {
    throw new Error("Tipo de lead no válido");
  }
  if (
    permitido.potential !== undefined &&
    !["unknown", "A", "B", "C"].includes(permitido.potential as string)
  ) {
    throw new Error("Potencial no válido");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(permitido)) {
    payload[k] = v === "" ? null : v;
  }
  // Quién cambia el origen (Mario 2026-11-30): el admin, o el comercial que
  // creó el lead mientras siga siendo lead (no convertido en cliente). Solo se
  // comprueba si el origen CAMBIA: el formulario lo manda siempre.
  if (input.origen_id !== undefined || input.origin !== undefined) {
    const { data: actual, error: actErr } = await admin
      .from("leads")
      .select("origin, origen_id, created_by, status")
      .eq("id", leadId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (actErr && !/origen_id/i.test(actErr.message ?? "")) throw actErr;
    const a = (actual ?? null) as {
      origin: string | null;
      origen_id?: string | null;
      created_by: string | null;
      status: string | null;
    } | null;
    if (a) {
      const nuevoPropio = input.origen_id || null;
      const nuevoOrigin = nuevoPropio ? "other" : (input.origin ?? a.origin);
      const cambia =
        (a.origen_id ?? null) !== nuevoPropio || (a.origin ?? null) !== nuevoOrigin;
      const esAdmin = session.is_superadmin || session.roles.includes("company_admin");
      const esSuyoYSigueLead = a.created_by === session.user_id && a.status !== "converted";
      if (cambia && !esAdmin && !esSuyoYSigueLead) {
        throw new Error(
          "Solo el administrador, o el comercial que creó el lead mientras siga siendo lead, puede cambiar el origen.",
        );
      }
    }
  }
  // Origen (fuera de la lista blanca genérica: se valida aparte).
  // origin_tmk_user_id NO se toca: el teleoperador y sus puntos se fijan al crear.
  if (input.origen_id) {
    await comprobarOrigenPropio(session.company_id, input.origen_id, {
      permitirInactivo: true, // conservar uno ya desactivado no es error
    });
    payload.origin = "other";
    payload.origen_id = input.origen_id;
  } else if (input.origin !== undefined) {
    if (!(LEAD_ORIGIN as readonly string[]).includes(input.origin)) {
      throw new Error("Origen no válido");
    }
    payload.origin = input.origin;
    payload.origen_id = null;
  }
  if (Object.keys(payload).length === 0) throw new Error("Nada que actualizar");
  // I1 (auditoría 2026-12-03): el IBAN no se guarda en las notas. Mario
  // 2026-12-04: si el lead aún no tiene IBAN, el primero válido de la nota
  // pasa a su campo antes de taparlo.
  if (typeof payload.notes === "string") {
    const ibanNota = primerIbanValido(payload.notes);
    if (ibanNota) {
      try {
        const { guardarIbanLead, leerIbanLead } = await import("./iban-lead-servidor");
        const { data: actualLead } = await admin
          .from("leads")
          .select("id, status")
          .eq("id", leadId)
          .eq("company_id", session.company_id)
          .maybeSingle();
        const st = (actualLead as { status?: string } | null)?.status;
        if (actualLead && st !== "converted" && !(await leerIbanLead(admin, session.company_id, leadId))) {
          await guardarIbanLead(admin, {
            companyId: session.company_id,
            leadId,
            iban: ibanNota,
            userId: session.user_id,
          });
        }
      } catch (e) {
        console.error("[updateLead] IBAN de la nota:", e instanceof Error ? e.message : e);
      }
    }
    payload.notes = notasSinIban(payload.notes);
  }
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  let r = await admin
    .from("leads")
    .update(payload)
    .eq("id", leadId)
    .eq("company_id", session.company_id)
    .select("id");
  // Defensa: migración de orígenes propios sin aplicar.
  if (r.error && /origen_id/i.test(r.error.message ?? "") && !input.origen_id) {
    delete payload.origen_id;
    r = await admin
      .from("leads")
      .update(payload)
      .eq("id", leadId)
      .eq("company_id", session.company_id)
      .select("id");
  }
  if (r.error) throw new Error(r.error.message);
  if (!r.data?.length) throw new Error("Lead no encontrado o no pertenece a tu empresa");
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
}

/**
 * Soft-delete de un lead que NO tiene propuestas. Si tiene propuestas
 * usa markLeadAsLostAction en su lugar (rechaza propuestas + marca lost).
 */
export async function deleteLeadAction(leadId: string): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  {
    // Un lead bloqueado solo lo borran admin o director (desde su aviso).
    const { puedeGestionarLeadBloqueado } = await import("./bloqueo");
    if (!puedeGestionarLeadBloqueado(session)) {
      const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
      await exigirLeadNoBloqueado(createAdminClient(), session.company_id, leadId);
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // Comprobamos primero que no tiene propuestas vivas
  const { data: props } = await admin
    .from("proposals")
    .select("id")
    .eq("lead_id", leadId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (props) {
    throw new Error(
      "Este lead tiene propuestas. Usa «Marcar como venta perdida» en lugar de eliminarlo.",
    );
  }
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  const r = await admin
    .from("leads")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", leadId)
    .eq("company_id", session.company_id)
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (!r.data?.length) throw new Error("Lead no encontrado o no pertenece a tu empresa");
  revalidatePath("/leads");
}

/**
 * Marca un lead como venta perdida y rechaza automáticamente todas sus
 * propuestas vivas. Para usar cuando el cliente final dice que no.
 */
export async function markLeadAsLostAction(
  leadId: string,
  reason: string | null,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // Lead bloqueado (alta a distancia rechazada): no se trabaja (Mario 2026-12-05).
  {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, leadId);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // SEGURIDAD: admin salta RLS → verificar que el lead es de tu empresa
  // ANTES de rechazar sus propuestas (si no, se rechazarían propuestas ajenas).
  const { data: ownLead } = await admin
    .from("leads")
    .select("id")
    .eq("id", leadId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (!ownLead) throw new Error("Lead no encontrado o no pertenece a tu empresa");

  // Rechazar todas las propuestas vivas del lead
  await admin
    .from("proposals")
    .update({
      status: "rejected",
      rejected_at: new Date().toISOString(),
      rejected_reason: reason
        ? `Lead marcado como venta perdida: ${reason}`
        : "Lead marcado como venta perdida",
    })
    .eq("lead_id", leadId)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .in("status", ["draft", "sent", "pending_approval", "accepted"]);

  // Marcar el lead como perdido
  const r = await admin
    .from("leads")
    .update({
      status: "lost",
      lost_at: new Date().toISOString(),
      lost_reason: reason,
    })
    .eq("id", leadId)
    .eq("company_id", session.company_id);
  if (r.error) throw new Error(r.error.message);

  // Evento timeline
  await admin.from("events").insert({
    company_id: session.company_id,
    subject_type: "lead",
    subject_id: leadId,
    kind: "lead.status_changed",
    payload: { to: "lost", reason: reason ?? null, propuestas_rechazadas: true },
    actor_user_id: session.user_id,
  });

  revalidatePath("/leads");
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/ventas-perdidas");
}

export async function updateLeadStatus(id: string, status: LeadStatus, lostReason?: string) {
  const session = await requireSession();
  // Admin client: la policy leads_update_by_scope filtra por scope. Si el
  // usuario no es del scope del lead (típico en cambios de status hechos
  // por managers o en flujos automáticos), el UPDATE silente fallaba.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  if (!session.company_id) throw new Error("Sin empresa");
  // Lead bloqueado (alta a distancia rechazada): no se trabaja (Mario 2026-12-05).
  {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await exigirLeadNoBloqueado(createAdminClient(), session.company_id, id);
  }
  const update: Record<string, unknown> = { status };
  if (status === "lost") {
    update.lost_at = new Date().toISOString();
    if (lostReason) update.lost_reason = lostReason;
  }

  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  const { data: updated, error } = await admin
    .from("leads")
    .update(update)
    .eq("id", id)
    .eq("company_id", session.company_id)
    .select("id");
  if (error) throw error;
  if (!updated?.length) throw new Error("Lead no encontrado o no pertenece a tu empresa");

  // Si pierde, registrar en lost_sales (idempotente: sólo si no existe ya)
  if (status === "lost") {
    const { data: existing } = await supabase
      .from("lost_sales")
      .select("id")
      .eq("lead_id", id)
      .eq("origin", "lead_lost")
      .limit(1)
      .maybeSingle();
    if (!existing) {
      await supabase.from("lost_sales").insert({
        company_id: session.company_id,
        origin: "lead_lost",
        lead_id: id,
        reason: lostReason ?? null,
        is_recovered: false,
        created_by: session.user_id,
      });
    }
  }

  await supabase.from("events").insert({
    company_id: session.company_id!,
    subject_type: "lead",
    subject_id: id,
    kind: "lead.status_changed",
    payload: { status, lost_reason: lostReason ?? null },
    actor_user_id: session.user_id,
  });

  revalidatePath(`/leads/${id}`);
  revalidatePath("/leads");
  revalidatePath("/ventas-perdidas");
}

// ============================================================================
// Safe wrappers (result pattern) — añadidos 2026-05-20
// Next.js redacta thrown Error.message en producción → la UI muestra mensajes
// genéricos confusos. Estos wrappers devuelven { ok, error } con el mensaje
// real. Recomendado para nuevos callers; los actions throw siguen disponibles
// para compatibilidad.
// ============================================================================

export async function updateLeadSafeAction(
  leadId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateLeadAction(leadId, patch);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function deleteLeadSafeAction(
  leadId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await deleteLeadAction(leadId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function markLeadAsLostSafeAction(
  leadId: string,
  reason: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await markLeadAsLostAction(leadId, reason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function convertLeadToCustomerSafeAction(
  leadId: string,
): Promise<
  | { ok: true; customer_id: string }
  | { ok: false; error: string }
> {
  try {
    const customer_id = await convertLeadToCustomerAction(leadId);
    return { ok: true, customer_id };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function logLeadContactSafeAction(
  leadId: string,
  channel: "call" | "whatsapp" | "email",
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await logLeadContactAction(leadId, channel);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function updateLeadStatusSafeAction(
  id: string,
  status: LeadStatus,
  lostReason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateLeadStatus(id, status, lostReason);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
