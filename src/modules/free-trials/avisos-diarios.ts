/**
 * Avisos de pruebas gratuitas. Los lanza el cron horario una vez al día, a las
 * 9:00 de Madrid, para que el push no llegue de noche.
 *
 * Desde 2026-12-04 (investigación D2 y superauditoría M4) cada hito se avisa
 * UNA sola vez (ver hitos-prueba.ts): bienvenida, mitad y día de decisión al
 * comercial dueño; «terminada sin decidir» al comercial y al admin; «agendada
 * sin hacer» a la oficina; «contrato sin firmar» al comercial del contrato.
 * Nada al cliente. La marca de «ya avisado» es la propia notificación (mismo
 * kind y prueba, de cualquier fecha).
 *
 * El comercial es el dueño del lead; si no hay, quien creó la prueba.
 * Helper de SERVIDOR con admin client, filtrado por empresas en servicio.
 */
import { nombreDePrueba } from "./instalacion-prueba";
import { PRUEBAS_GESTIONADAS_DESDE } from "./corte-pruebas";
import { diasRestantesPrueba, fechaMadrid } from "@/modules/leads/prueba-lead";
import {
  KIND_CONTRATO_SIN_FIRMAR,
  KIND_HITO,
  claveAviso,
  destinoHito,
  hitoActual,
  type HitoPrueba,
} from "./hitos-prueba";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Hora de Madrid a la que salen (la comprueba el cron). */
export const HORA_AVISOS_PRUEBAS = 9;

interface FilaPrueba {
  id: string;
  company_id: string;
  reference_code: string | null;
  status: string;
  installed_at: string | null;
  duration_days: number | null;
  scheduled_at: string | null;
  lead_id: string | null;
  customer_id: string | null;
  created_by: string | null;
  assigned_installer_user_id: string | null;
}

/** Claves «kind|sujeto» ya avisadas (de cualquier fecha). LANZA si falla. */
async function yaAvisados(admin: Admin, empresas: string[], kinds: string[], ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin
      .from("notifications")
      .select("kind, subject_id")
      .in("company_id", empresas)
      .in("kind", kinds)
      .in("subject_id", ids.slice(i, i + 150));
    // Si no se sabe qué se avisó ya, no se avisa nada (mejor callar que repetir).
    if (error) throw new Error(`avisos previos: ${error.message}`);
    for (const r of (data ?? []) as Array<{ kind: string; subject_id: string }>) {
      out.add(claveAviso(r.kind, r.subject_id));
    }
  }
  return out;
}

function textoHito(h: HitoPrueba, p: FilaPrueba, nombre: string): { title: string; body: string; severity: "info" | "warning" } {
  const ref = p.reference_code ? ` (${p.reference_code})` : "";
  switch (h) {
    case "bienvenida":
      return {
        title: `Prueba instalada · ${nombre}`,
        body: `La prueba gratuita${ref} ya está en casa del cliente. Llámale en un par de días para ver qué tal.`,
        severity: "info",
      };
    case "mitad": {
      const quedan = diasRestantesPrueba(p.installed_at, p.duration_days) ?? 0;
      return {
        title: `Mitad de la prueba · ${nombre}`,
        body: `Quedan ${quedan} ${quedan === 1 ? "día" : "días"} de prueba${ref}. Buen momento para llamar y preparar la propuesta.`,
        severity: "info",
      };
    }
    case "decision":
      return {
        title: `Hoy termina la prueba · ${nombre}`,
        body: `Llama al cliente y decide${ref}: se la queda (alquiler o compra) o se retira.`,
        severity: "warning",
      };
    case "sin_decidir":
      return {
        title: `Prueba terminada sin decidir · ${nombre}`,
        body: `El equipo sigue en casa del cliente${ref}. Hay que decidir: se la queda o se retira.`,
        severity: "warning",
      };
    case "agendada_sin_hacer":
      return {
        title: `Instalación de prueba sin hacer · ${nombre}`,
        body: `Estaba agendada el ${p.scheduled_at ? fechaMadrid(p.scheduled_at).split("-").reverse().join("/") : "—"}${ref} y no consta instalada. Reagéndala o márcala instalada.`,
        severity: "warning",
      };
  }
}

export async function avisosDiariosPruebas(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<Record<string, number>> {
  const cuenta: Record<HitoPrueba | "contrato_sin_firmar" | "ya_avisados", number> = {
    bienvenida: 0,
    mitad: 0,
    decision: 0,
    sin_decidir: 0,
    agendada_sin_hacer: 0,
    contrato_sin_firmar: 0,
    ya_avisados: 0,
  };
  if (empresas.length === 0) return cuenta;

  // Empresas con el módulo de pruebas apagado: nada.
  const { data: apagadas } = await admin
    .from("company_modules")
    .select("company_id")
    .eq("module_key", "free_trials")
    .eq("is_active", false);
  const off = new Set(((apagadas ?? []) as Array<{ company_id: string }>).map((r) => r.company_id));
  const activas = empresas.filter((e) => !off.has(e));
  if (activas.length === 0) return cuenta;
  const { notify, notifyByRoles } = await import("@/modules/notifications/notifier");

  // Contratos salidos de una prueba («se la queda») que nadie firma: un aviso
  // por contrato, al comercial del contrato.
  try {
    const hace2 = new Date(ahora.getTime() - 2 * 86_400_000).toISOString();
    const { data: borradores } = await admin
      .from("contracts")
      .select("id, company_id, reference_code, assigned_user_id, created_by, customer_snapshot")
      .in("company_id", activas)
      .in("status", ["draft", "pending_data", "pending_signature"])
      .not("source_free_trial_id", "is", null)
      .is("deleted_at", null)
      .lt("created_at", hace2)
      .limit(500);
    const filas = (borradores ?? []) as Array<{
      id: string;
      company_id: string;
      reference_code: string | null;
      assigned_user_id: string | null;
      created_by: string | null;
      customer_snapshot: Record<string, string | null> | null;
    }>;
    const ya = await yaAvisados(admin, activas, [KIND_CONTRATO_SIN_FIRMAR], filas.map((c) => c.id));
    for (const c of filas) {
      if (ya.has(claveAviso(KIND_CONTRATO_SIN_FIRMAR, c.id))) {
        cuenta.ya_avisados++;
        continue;
      }
      const quien = c.assigned_user_id ?? c.created_by;
      if (!quien) continue;
      const cs = c.customer_snapshot ?? {};
      const nombre =
        cs.trade_name || cs.legal_name || `${cs.first_name ?? ""} ${cs.last_name ?? ""}`.trim() || "el cliente";
      await notify({
        company_id: c.company_id,
        recipient_user_id: quien,
        kind: KIND_CONTRATO_SIN_FIRMAR,
        category: "alert",
        severity: "warning",
        title: `Contrato sin firmar · ${nombre}`,
        body: `Se quedó la prueba, pero el contrato${c.reference_code ? ` ${c.reference_code}` : ""} sigue sin firmar. Cobra y firma, o cancélalo si se echa atrás.`,
        subject_type: "contract",
        subject_id: c.id,
        action_url: `/contratos/${c.id}`,
      });
      cuenta.contrato_sin_firmar++;
    }
  } catch (e) {
    console.error("[avisosDiariosPruebas] contratos sin firmar:", e);
  }

  const { data } = await admin
    .from("free_trials")
    .select(
      "id, company_id, reference_code, status, installed_at, duration_days, scheduled_at, lead_id, customer_id, created_by, assigned_installer_user_id",
    )
    .in("company_id", activas)
    .in("status", ["installed", "expired", "scheduled"])
    // Las anteriores se gestionaron fuera de la app (corte-pruebas.ts).
    .gte("created_at", PRUEBAS_GESTIONADAS_DESDE)
    .is("deleted_at", null)
    .limit(1000);
  const conHito = ((data ?? []) as FilaPrueba[])
    .map((p) => ({ p, hito: hitoActual(p, ahora) }))
    .filter((x): x is { p: FilaPrueba; hito: HitoPrueba } => x.hito !== null);
  if (conHito.length === 0) return cuenta;

  const ya = await yaAvisados(
    admin,
    activas,
    Object.values(KIND_HITO),
    conHito.map((x) => x.p.id),
  );

  // Dueño de cada lead (el comercial que lleva al cliente).
  const leadIds = Array.from(new Set(conHito.map((x) => x.p.lead_id).filter((v): v is string => !!v)));
  const duenoLead = new Map<string, string>();
  for (let i = 0; i < leadIds.length; i += 150) {
    const { data: leads } = await admin
      .from("leads")
      .select("id, assigned_user_id")
      .in("company_id", activas)
      .in("id", leadIds.slice(i, i + 150));
    for (const l of (leads ?? []) as Array<{ id: string; assigned_user_id: string | null }>) {
      if (l.assigned_user_id) duenoLead.set(l.id, l.assigned_user_id);
    }
  }

  for (const { p, hito } of conHito) {
    const kind = KIND_HITO[hito];
    if (ya.has(claveAviso(kind, p.id))) {
      cuenta.ya_avisados++;
      continue;
    }
    try {
      const comercial = (p.lead_id && duenoLead.get(p.lead_id)) || p.created_by;
      const destino = destinoHito(hito);
      // Bienvenida: si la instaló el propio comercial, ya lo sabe.
      if (hito === "bienvenida" && comercial && comercial === p.assigned_installer_user_id) continue;
      if (destino.roles.length === 0 && !comercial) continue;
      const nombre = (await nombreDePrueba(admin, p.company_id, p)) ?? "el cliente";
      const t = textoHito(hito, p, nombre);
      const aviso = {
        kind,
        category: "alert" as const,
        severity: t.severity,
        title: t.title,
        body: t.body,
        subject_type: "free_trial" as const,
        subject_id: p.id,
        action_url: `/pruebas-gratuitas/${p.id}`,
      };
      if (destino.comercial && comercial) {
        await notify({ ...aviso, company_id: p.company_id, recipient_user_id: comercial });
      }
      if (destino.roles.length > 0) {
        await notifyByRoles(p.company_id, destino.roles, aviso);
      }
      cuenta[hito]++;
    } catch (e) {
      console.error("[avisosDiariosPruebas]", p.id, e);
    }
  }
  return cuenta;
}
