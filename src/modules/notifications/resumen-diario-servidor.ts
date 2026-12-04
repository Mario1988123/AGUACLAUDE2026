import "server-only";

/**
 * Envío del resumen diario por rol (ver resumen-diario.ts). Lo lanza el cron
 * horario a las 8:xx de Madrid. Una vez por usuario y día: si ya tiene un
 * `daily.summary` de hoy, no se repite. Respeta empresas en servicio y el
 * interruptor de avisos (vía `notify`). Cliente admin, filtrado por empresa.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  claveDiaMadrid,
  inicioDiaMadridUtc,
  rangoDiaMadridUtc,
  sumarDiasClave,
} from "@/modules/scheduling/fechas-madrid";
import { ESTADOS_SIN_CERRAR } from "@/modules/maintenance/avisos-visitas";
import { PRUEBAS_GESTIONADAS_DESDE } from "@/modules/free-trials/corte-pruebas";
import { hitoActual } from "@/modules/free-trials/hitos-prueba";
import { diasRestantesPrueba } from "@/modules/leads/prueba-lead";
import { cargarImpagosEnMano } from "@/modules/contracts/avisos-contrato-servidor";
import { KIND_CLIENTE_EN_RIESGO } from "@/modules/customers/riesgo";
import { avisoDesactivado } from "./avisos-desactivados";
import {
  KIND_RESUMEN_DIARIO,
  componerResumen,
  perfilesDeRoles,
  type DatosResumen,
} from "./resumen-diario";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const ESTADOS_INSTALACION_PENDIENTE = ["unscheduled", "scheduled", "in_progress", "paused"];
const KINDS_PROPUESTA_RESUELTA = ["proposal.approved", "proposal.approval_rejected"];

function contar(mapa: Map<string, number>, clave: string | null | undefined) {
  if (!clave) return;
  mapa.set(clave, (mapa.get(clave) ?? 0) + 1);
}

/** Lee todo paginando y LANZA si falla (un resumen con ceros falsos engaña). */
async function leer<T>(
  etiqueta: string,
  construir: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<T[]> {
  let fallo: string | null = null;
  const filas = await fetchAllRows<T>(
    async (a, b) => {
      const r = await construir(a, b);
      if (r.error) fallo = r.error.message ?? "error";
      return r;
    },
    { label: etiqueta },
  );
  if (fallo) throw new Error(`${etiqueta}: ${fallo}`);
  return filas;
}

async function contarFilas(etiqueta: string, q: PromiseLike<{ count: number | null; error: { message?: string } | null }>) {
  const { count, error } = await q;
  if (error) throw new Error(`${etiqueta}: ${error.message ?? "error"}`);
  return count ?? 0;
}

export async function enviarResumenesDiarios(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<Record<string, number>> {
  const stats = { empresas: 0, usuarios: 0, enviados: 0, sin_novedades: 0, ya_enviados: 0, errores: 0 };
  for (const companyId of empresas) {
    try {
      if (await avisoDesactivado(admin, companyId, KIND_RESUMEN_DIARIO)) continue;
      stats.empresas++;
      const r = await resumenEmpresa(admin, companyId, ahora);
      stats.usuarios += r.usuarios;
      stats.enviados += r.enviados;
      stats.sin_novedades += r.sin_novedades;
      stats.ya_enviados += r.ya_enviados;
    } catch (e) {
      stats.errores++;
      console.error("[resumen-diario]", companyId, e);
    }
  }
  return stats;
}

async function resumenEmpresa(admin: Admin, companyId: string, ahora: Date) {
  const out = { usuarios: 0, enviados: 0, sin_novedades: 0, ya_enviados: 0 };
  const hoy = claveDiaMadrid(ahora);
  const { desde, hasta } = rangoDiaMadridUtc(hoy);
  const hace24 = new Date(ahora.getTime() - 86_400_000).toISOString();

  // Usuarios activos y sus roles.
  const [{ data: roles, error: eR }, { data: perfiles, error: eP }] = await Promise.all([
    admin.from("user_roles").select("user_id, role_key").eq("company_id", companyId).is("revoked_at", null),
    admin.from("user_profiles").select("user_id").eq("company_id", companyId).eq("status", "active"),
  ]);
  if (eR) throw new Error(eR.message);
  if (eP) throw new Error(eP.message);
  const activos = new Set(((perfiles ?? []) as Array<{ user_id: string }>).map((p) => p.user_id));
  const rolesDe = new Map<string, string[]>();
  for (const r of (roles ?? []) as Array<{ user_id: string; role_key: string }>) {
    if (!activos.has(r.user_id)) continue;
    rolesDe.set(r.user_id, [...(rolesDe.get(r.user_id) ?? []), r.role_key]);
  }
  if (rolesDe.size === 0) return out;

  // Ya enviados hoy (idempotencia por usuario y día).
  const { data: previos, error: eY } = await admin
    .from("notifications")
    .select("recipient_user_id")
    .eq("company_id", companyId)
    .eq("kind", KIND_RESUMEN_DIARIO)
    .gte("created_at", desde);
  if (eY) throw new Error(eY.message);
  const yaHoy = new Set(((previos ?? []) as Array<{ recipient_user_id: string }>).map((p) => p.recipient_user_id));

  const usuarios = Array.from(rolesDe.entries()).map(([id, rs]) => ({ id, perfiles: perfilesDeRoles(rs) }));
  const hay = (p: string) => usuarios.some((u) => !yaHoy.has(u.id) && u.perfiles.includes(p as never));
  const hayTecnico = hay("tecnico");
  const hayComercial = hay("comercial");
  const hayOficina = hay("oficina");
  const hayDirTec = hay("direccion_tecnica");

  // ---- Técnico: visitas e instalaciones de hoy ----
  const visitasPorTecnico = new Map<string, number>();
  const instalacionesPorTecnico = new Map<string, number>();
  if (hayTecnico) {
    const [mant, inst] = await Promise.all([
      leer<{ technician_user_id: string | null }>("resumen:visitas-hoy", (a, b) =>
        admin
          .from("maintenance_jobs")
          .select("technician_user_id")
          .eq("company_id", companyId)
          .in("status", ESTADOS_SIN_CERRAR)
          .not("technician_user_id", "is", null)
          .gte("scheduled_at", desde)
          .lt("scheduled_at", hasta)
          .order("id")
          .range(a, b),
      ),
      leer<{ installer_user_id: string | null }>("resumen:instalaciones-hoy", (a, b) =>
        admin
          .from("installations")
          .select("installer_user_id")
          .eq("company_id", companyId)
          .in("status", ESTADOS_INSTALACION_PENDIENTE)
          .not("installer_user_id", "is", null)
          .is("deleted_at", null)
          .gte("scheduled_at", desde)
          .lt("scheduled_at", hasta)
          .order("id")
          .range(a, b),
      ),
    ]);
    for (const m of mant) contar(visitasPorTecnico, m.technician_user_id);
    for (const i of inst) contar(instalacionesPorTecnico, i.installer_user_id);
  }

  // ---- Comercial ----
  const llamadas = new Map<string, number>();
  const leadsNuevos = new Map<string, number>();
  const pruebasTerminan = new Map<string, number>();
  const resueltas = new Map<string, number>();
  const riesgoNuevos = new Map<string, number>();
  if (hayComercial) {
    const [ag, leads, pruebas, notifs] = await Promise.all([
      leer<{ assigned_user_id: string | null }>("resumen:llamadas", (a, b) =>
        admin
          .from("agenda_events")
          .select("assigned_user_id")
          .eq("company_id", companyId)
          .eq("kind", "call")
          .eq("status", "scheduled")
          .is("deleted_at", null)
          .gte("starts_at", desde)
          .lt("starts_at", hasta)
          .order("id")
          .range(a, b),
      ),
      leer<{ assigned_user_id: string | null }>("resumen:leads-sin-tocar", (a, b) =>
        admin
          .from("leads")
          .select("assigned_user_id")
          .eq("company_id", companyId)
          .eq("status", "new")
          .not("assigned_user_id", "is", null)
          .is("deleted_at", null)
          .order("id")
          .range(a, b),
      ),
      leer<{ installed_at: string | null; duration_days: number | null; lead_id: string | null; created_by: string | null }>(
        "resumen:pruebas",
        (a, b) =>
          admin
            .from("free_trials")
            .select("installed_at, duration_days, lead_id, created_by")
            .eq("company_id", companyId)
            .eq("status", "installed")
            .gte("created_at", PRUEBAS_GESTIONADAS_DESDE)
            .is("deleted_at", null)
            .order("id")
            .range(a, b),
      ),
      leer<{ recipient_user_id: string; kind: string }>("resumen:notificaciones", (a, b) =>
        admin
          .from("notifications")
          .select("recipient_user_id, kind")
          .eq("company_id", companyId)
          .in("kind", [...KINDS_PROPUESTA_RESUELTA, KIND_CLIENTE_EN_RIESGO])
          .gte("created_at", hace24)
          .order("id")
          .range(a, b),
      ),
    ]);
    for (const x of ag) contar(llamadas, x.assigned_user_id);
    for (const l of leads) contar(leadsNuevos, l.assigned_user_id);
    for (const n of notifs) {
      contar(n.kind === KIND_CLIENTE_EN_RIESGO ? riesgoNuevos : resueltas, n.recipient_user_id);
    }
    const terminan = pruebas.filter((p) => {
      const d = diasRestantesPrueba(p.installed_at, p.duration_days, ahora);
      return d !== null && d <= 2;
    });
    const leadIds = Array.from(new Set(terminan.map((p) => p.lead_id).filter((x): x is string => !!x)));
    const dueno = new Map<string, string>();
    if (leadIds.length > 0) {
      const { data } = await admin
        .from("leads")
        .select("id, assigned_user_id")
        .eq("company_id", companyId)
        .in("id", leadIds);
      for (const l of (data ?? []) as Array<{ id: string; assigned_user_id: string | null }>) {
        if (l.assigned_user_id) dueno.set(l.id, l.assigned_user_id);
      }
    }
    for (const p of terminan) contar(pruebasTerminan, (p.lead_id && dueno.get(p.lead_id)) || p.created_by);
  }

  // ---- Oficina y dirección técnica (datos de empresa) ----
  const empresa: DatosResumen = {};
  if (hayOficina || hayDirTec) {
    const en14 = inicioDiaMadridUtc(sumarDiasClave(hoy, 15));
    const [sinTecnico, vencidas, pruebas] = await Promise.all([
      contarFilas(
        "resumen:sin-tecnico",
        admin
          .from("maintenance_jobs")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .in("status", ESTADOS_SIN_CERRAR)
          .is("technician_user_id", null)
          .gte("scheduled_at", desde)
          .lt("scheduled_at", en14),
      ),
      contarFilas(
        "resumen:vencidas",
        admin
          .from("maintenance_jobs")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .in("status", ESTADOS_SIN_CERRAR)
          .lt("scheduled_at", desde),
      ),
      leer<{ status: string; installed_at: string | null; duration_days: number | null; scheduled_at: string | null }>(
        "resumen:pruebas-atascadas",
        (a, b) =>
          admin
            .from("free_trials")
            .select("status, installed_at, duration_days, scheduled_at")
            .eq("company_id", companyId)
            .in("status", ["expired", "scheduled"])
            .gte("created_at", PRUEBAS_GESTIONADAS_DESDE)
            .is("deleted_at", null)
            .order("id")
            .range(a, b),
      ),
    ]);
    empresa.visitasSinTecnico = sinTecnico;
    empresa.visitasVencidas = vencidas;
    empresa.pruebasAtascadas = pruebas.filter((p) => {
      const h = hitoActual(p, ahora);
      return h === "sin_decidir" || h === "agendada_sin_hacer";
    }).length;
  }
  if (hayOficina) {
    const [impagos, porValidar, porAprobar, cuotasImpagadas] = await Promise.all([
      cargarImpagosEnMano(admin, [companyId], ahora),
      contarFilas(
        "resumen:por-validar",
        admin
          .from("contract_payments")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "collected_pending_validation"),
      ),
      contarFilas(
        "resumen:por-aprobar",
        admin
          .from("proposals")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "pending_approval")
          .is("deleted_at", null),
      ),
      // Cuotas marcadas como impagadas y sin cobrar (Mario 2026-12-04). Sin
      // la migración 20261204230000 no hay columna: 0, sin tumbar el resumen.
      contarFilas(
        "resumen:cuotas-impagadas",
        admin
          .from("contract_payments")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .not("impagada_at", "is", null)
          .in("status", ["rejected", "pending"]),
      ).catch(() => 0),
    ]);
    empresa.cobrosEnManoVencidos = impagos.length;
    empresa.cuotasImpagadas = cuotasImpagadas;
    empresa.cobrosPorValidar = porValidar;
    empresa.propuestasPorAprobar = porAprobar;
  }

  const { notify } = await import("./notifier");
  for (const u of usuarios) {
    if (u.perfiles.length === 0) continue;
    out.usuarios++;
    if (yaHoy.has(u.id)) {
      out.ya_enviados++;
      continue;
    }
    const datos: DatosResumen = {};
    if (u.perfiles.includes("tecnico")) {
      datos.visitasHoy = visitasPorTecnico.get(u.id) ?? 0;
      datos.instalacionesHoy = instalacionesPorTecnico.get(u.id) ?? 0;
    }
    if (u.perfiles.includes("comercial")) {
      datos.llamadasHoy = llamadas.get(u.id) ?? 0;
      datos.leadsSinTocar = leadsNuevos.get(u.id) ?? 0;
      datos.pruebasQueTerminan = pruebasTerminan.get(u.id) ?? 0;
      datos.propuestasResueltas = resueltas.get(u.id) ?? 0;
      datos.clientesRiesgoNuevos = riesgoNuevos.get(u.id) ?? 0;
    }
    if (u.perfiles.includes("oficina")) {
      Object.assign(datos, empresa);
      // El admin recibe su propio aviso de pruebas atascadas (cambio o semanal,
      // aviso-atascadas-servidor.ts): aquí no se repite cada mañana.
      delete datos.pruebasAtascadas;
    } else if (u.perfiles.includes("direccion_tecnica")) {
      datos.visitasSinTecnico = empresa.visitasSinTecnico;
      datos.visitasVencidas = empresa.visitasVencidas;
      datos.pruebasAtascadas = empresa.pruebasAtascadas;
    }
    const r = componerResumen(datos);
    if (!r) {
      out.sin_novedades++;
      continue;
    }
    await notify({
      company_id: companyId,
      recipient_user_id: u.id,
      kind: KIND_RESUMEN_DIARIO,
      category: "alert",
      severity: "info",
      title: r.title,
      body: r.body,
      subject_type: "user",
      subject_id: u.id,
      action_url: r.action_url,
      // Caduca al final del día: mañana llega otro.
      expires_at: hasta,
    });
    out.enviados++;
  }
  return out;
}
