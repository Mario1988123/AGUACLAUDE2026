import "server-only";

/**
 * Avisos de contrato que lanza el cron `invoice-reminders` cada mañana
 * (investigación 2026-12-03, B6 y B8). Cliente admin: SIEMPRE filtrado por
 * empresa (solo empresas en servicio).
 *
 *  - Fin de permanencia: al comercial dueño del cliente (o a administración si
 *    no tiene) cuando faltan 30 días o menos. Una vez por contrato: la marca es
 *    la propia notificación (kind + contrato, de cualquier fecha).
 *  - Impagos en mano: a administración, de los pagos en mano vencidos. Un aviso
 *    por contrato que agrupa sus pagos vencidos, como mucho uno por semana.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import {
  KIND_FIN_PERMANENCIA,
  diasHastaFinPermanencia,
  fechaLegible,
  finPermanencia,
  tocaAvisoFinPermanencia,
} from "./fin-permanencia";
import {
  KIND_IMPAGO_EN_MANO,
  ROLES_OFICINA_COBROS,
  diasRetraso,
  esCobroEnMano,
  nombreMetodo,
  puedeAvisarImpago,
  type PagoEnMano,
} from "./impagos-en-mano";
import { nombreDeCliente } from "@/modules/customers/riesgo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const ESTADOS_CONTRATO_COBRABLE = ["signed", "active", "completed"];

export interface ImpagoEnMano {
  pago: PagoEnMano & { amount_cents: number; concept: string | null };
  company_id: string;
  contract_id: string;
  customer_id: string | null;
  reference_code: string | null;
  dias: number;
}

function porTramos<T>(lista: T[], tam = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tam) out.push(lista.slice(i, i + tam));
  return out;
}

/**
 * Pagos de contrato en mano vencidos de las empresas indicadas. Lo usan el
 * aviso a la oficina, el resumen diario y el cálculo de clientes en riesgo.
 */
export async function cargarImpagosEnMano(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<ImpagoEnMano[]> {
  if (empresas.length === 0) return [];
  const hoy = claveDiaMadrid(ahora);
  const pagos = await fetchAllRows<PagoEnMano & { company_id: string; amount_cents: number; concept: string | null }>(
    (desde, hasta) =>
      admin
        .from("contract_payments")
        .select(
          "id, contract_id, company_id, method, moment, status, amount_cents, concept, cobrar_en_oficina, cobrar_en_oficina_at",
        )
        .in("company_id", empresas)
        .eq("status", "pending")
        .order("id")
        .range(desde, hasta),
    { label: "impagos-en-mano:pagos" },
  );
  const enMano = pagos.filter(esCobroEnMano);
  if (enMano.length === 0) return [];

  const contratoIds = Array.from(new Set(enMano.map((p) => p.contract_id)));
  type C = {
    id: string;
    company_id: string;
    customer_id: string | null;
    status: string;
    signed_at: string | null;
    reference_code: string | null;
    deleted_at: string | null;
  };
  const contratos = new Map<string, C>();
  const instalado = new Map<string, string>();
  for (const tramo of porTramos(contratoIds)) {
    const [{ data: cs, error: e1 }, { data: ins, error: e2 }] = await Promise.all([
      admin
        .from("contracts")
        .select("id, company_id, customer_id, status, signed_at, reference_code, deleted_at")
        .in("company_id", empresas)
        .in("id", tramo),
      admin
        .from("installations")
        .select("contract_id, completed_at")
        .in("company_id", empresas)
        .in("contract_id", tramo)
        .eq("kind", "normal")
        .eq("status", "completed")
        .is("deleted_at", null),
    ]);
    if (e1) throw new Error(`impagos-en-mano:contratos: ${e1.message}`);
    if (e2) throw new Error(`impagos-en-mano:instalaciones: ${e2.message}`);
    for (const c of (cs ?? []) as C[]) contratos.set(c.id, c);
    for (const i of (ins ?? []) as Array<{ contract_id: string; completed_at: string | null }>) {
      if (!i.completed_at) continue;
      const prev = instalado.get(i.contract_id);
      // La primera instalación completada es la que arranca los plazos.
      if (!prev || i.completed_at < prev) instalado.set(i.contract_id, i.completed_at);
    }
  }

  const out: ImpagoEnMano[] = [];
  for (const p of enMano) {
    const c = contratos.get(p.contract_id);
    if (!c || c.deleted_at || !ESTADOS_CONTRATO_COBRABLE.includes(c.status)) continue;
    if (c.company_id !== p.company_id) continue;
    const dias = diasRetraso(p, { firmadoEn: c.signed_at, instaladoEn: instalado.get(c.id) ?? null }, hoy);
    if (dias === null) continue;
    out.push({
      pago: p,
      company_id: c.company_id,
      contract_id: c.id,
      customer_id: c.customer_id,
      reference_code: c.reference_code,
      dias,
    });
  }
  return out;
}

function euros(cents: number): string {
  return (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
}

/** Aviso semanal a administración de los cobros en mano vencidos. */
export async function avisarImpagosEnMano(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<{ contratos: number; pagos: number; omitidos_semana: number }> {
  const stats = { contratos: 0, pagos: 0, omitidos_semana: 0 };
  const impagos = await cargarImpagosEnMano(admin, empresas, ahora);
  if (impagos.length === 0) return stats;
  const porContrato = new Map<string, ImpagoEnMano[]>();
  for (const i of impagos) {
    const l = porContrato.get(i.contract_id) ?? [];
    l.push(i);
    porContrato.set(i.contract_id, l);
  }

  // Último aviso por contrato (de esta clase), para no repetir en la semana.
  const ultimo = new Map<string, string>();
  for (const tramo of porTramos(Array.from(porContrato.keys()))) {
    const { data, error } = await admin
      .from("notifications")
      .select("subject_id, created_at")
      .eq("kind", KIND_IMPAGO_EN_MANO)
      .in("company_id", empresas)
      .in("subject_id", tramo)
      .order("created_at", { ascending: false });
    // Si no se puede saber si ya se avisó, NO se avisa (sin spam).
    if (error) throw new Error(`impagos-en-mano:avisos-previos: ${error.message}`);
    for (const r of (data ?? []) as Array<{ subject_id: string; created_at: string }>) {
      if (!ultimo.has(r.subject_id)) ultimo.set(r.subject_id, r.created_at);
    }
  }

  const clienteIds = Array.from(new Set(impagos.map((i) => i.customer_id).filter((x): x is string => !!x)));
  const nombres = new Map<string, string>();
  for (const tramo of porTramos(clienteIds)) {
    const { data } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .in("company_id", empresas)
      .in("id", tramo);
    for (const c of (data ?? []) as Array<{ id: string; party_kind?: string | null; legal_name?: string | null; trade_name?: string | null; first_name?: string | null; last_name?: string | null }>) nombres.set(c.id, nombreDeCliente(c));
  }

  const { notifyByRoles } = await import("@/modules/notifications/notifier");
  for (const [contratoId, lista] of porContrato) {
    if (!puedeAvisarImpago(ultimo.get(contratoId) ?? null, ahora)) {
      stats.omitidos_semana++;
      continue;
    }
    const primero = lista[0];
    if (!primero) continue;
    const nombre = (primero.customer_id && nombres.get(primero.customer_id)) || "Cliente";
    const total = lista.reduce((s, i) => s + (i.pago.amount_cents ?? 0), 0);
    const maxDias = Math.max(...lista.map((i) => i.dias));
    const detalle = lista
      .map((i) => `${euros(i.pago.amount_cents ?? 0)} (${nombreMetodo(i.pago)}, ${i.dias} d)`)
      .join(" · ");
    await notifyByRoles(primero.company_id, ROLES_OFICINA_COBROS, {
      kind: KIND_IMPAGO_EN_MANO,
      category: "alert",
      severity: maxDias > 30 ? "error" : "warning",
      title: `Cobro en mano pendiente · ${nombre}`,
      body: `${euros(total)} sin cobrar${primero.reference_code ? ` del contrato ${primero.reference_code}` : ""}: ${detalle}. Cóbralo o márcalo cobrado.`,
      subject_type: "contract",
      subject_id: contratoId,
      action_url: `/contratos/${contratoId}`,
    });
    stats.contratos++;
    stats.pagos += lista.length;
  }
  return stats;
}

interface ContratoFin {
  id: string;
  company_id: string;
  customer_id: string | null;
  status: string;
  permanence_months: number | null;
  service_start_date: string | null;
  fecha_inicio_acordada: string | null;
  primera_cuota_mes_siguiente?: boolean | null;
  reference_code: string | null;
}

/** Contratos activos con permanencia de las empresas indicadas. */
export async function cargarContratosConPermanencia(admin: Admin, empresas: string[]): Promise<ContratoFin[]> {
  if (empresas.length === 0) return [];
  return fetchAllRows<ContratoFin>(
    (desde, hasta) =>
      admin
        .from("contracts")
        .select(
          "id, company_id, customer_id, status, permanence_months, service_start_date, fecha_inicio_acordada, primera_cuota_mes_siguiente, reference_code",
        )
        .in("company_id", empresas)
        .eq("status", "active")
        .gt("permanence_months", 0)
        .is("deleted_at", null)
        .order("id")
        .range(desde, hasta),
    { label: "fin-permanencia:contratos" },
  );
}

/** Aviso de fin de permanencia, una sola vez por contrato. */
export async function avisarFinPermanencia(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<{ avisados: number; ya_avisados: number; al_admin: number }> {
  const stats = { avisados: 0, ya_avisados: 0, al_admin: 0 };
  const hoy = claveDiaMadrid(ahora);
  const contratos = (await cargarContratosConPermanencia(admin, empresas)).filter((c) =>
    tocaAvisoFinPermanencia(c, hoy),
  );
  if (contratos.length === 0) return stats;

  const ya = new Set<string>();
  for (const tramo of porTramos(contratos.map((c) => c.id))) {
    const { data, error } = await admin
      .from("notifications")
      .select("subject_id")
      .eq("kind", KIND_FIN_PERMANENCIA)
      .in("company_id", empresas)
      .in("subject_id", tramo);
    if (error) throw new Error(`fin-permanencia:avisos-previos: ${error.message}`);
    for (const r of (data ?? []) as Array<{ subject_id: string }>) ya.add(r.subject_id);
  }

  const pendientes = contratos.filter((c) => !ya.has(c.id));
  stats.ya_avisados = contratos.length - pendientes.length;
  if (pendientes.length === 0) return stats;

  type Cli = {
    id: string;
    assigned_user_id: string | null;
    party_kind: string | null;
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
  };
  const clientes = new Map<string, Cli>();
  const ids = Array.from(new Set(pendientes.map((c) => c.customer_id).filter((x): x is string => !!x)));
  for (const tramo of porTramos(ids)) {
    const { data } = await admin
      .from("customers")
      .select("id, assigned_user_id, party_kind, legal_name, trade_name, first_name, last_name")
      .in("company_id", empresas)
      .in("id", tramo);
    for (const c of (data ?? []) as Cli[]) clientes.set(c.id, c);
  }
  // Solo usuarios activos: un comercial de baja no puede recibir el aviso.
  const duenos = Array.from(new Set(Array.from(clientes.values()).map((c) => c.assigned_user_id).filter((x): x is string => !!x)));
  const activos = new Set<string>();
  for (const tramo of porTramos(duenos)) {
    const { data } = await admin
      .from("user_profiles")
      .select("user_id")
      .in("user_id", tramo)
      .in("company_id", empresas)
      .eq("status", "active");
    for (const u of (data ?? []) as Array<{ user_id: string }>) activos.add(u.user_id);
  }

  const { notify, notifyByRoles } = await import("@/modules/notifications/notifier");
  for (const c of pendientes) {
    const cli = c.customer_id ? clientes.get(c.customer_id) : undefined;
    const nombre = nombreDeCliente(cli);
    const fin = finPermanencia(c)!;
    const dias = diasHastaFinPermanencia(c, hoy) ?? 0;
    const aviso = {
      kind: KIND_FIN_PERMANENCIA,
      category: "alert" as const,
      severity: "info" as const,
      title: `Fin de permanencia · ${nombre}`,
      body: `La permanencia${c.reference_code ? ` del contrato ${c.reference_code}` : ""} termina el ${fechaLegible(fin)} (${dias === 0 ? "hoy" : `en ${dias} ${dias === 1 ? "día" : "días"}`}). Llama al cliente y ofrécele la renovación.`,
      subject_type: "contract" as const,
      subject_id: c.id,
      action_url: c.customer_id ? `/clientes/${c.customer_id}` : `/contratos/${c.id}`,
    };
    const dueno = cli?.assigned_user_id && activos.has(cli.assigned_user_id) ? cli.assigned_user_id : null;
    if (dueno) {
      await notify({ ...aviso, company_id: c.company_id, recipient_user_id: dueno });
    } else {
      await notifyByRoles(c.company_id, ["company_admin"], aviso);
      stats.al_admin++;
    }
    stats.avisados++;
  }
  return stats;
}
