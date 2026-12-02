import "server-only";

/**
 * Cobro al cerrar la instalación (respuestas 1 y 2 de Mario, 2026-12-02).
 * La lógica pura está en `cobros-gestionados.ts`. Aquí, lo que toca la BD:
 *  - leer los pagos del contrato en el alcance elegido («solo esta / todo»),
 *  - comprobar en servidor que no queda nada sin gestionar,
 *  - marcar los que el técnico deja para la oficina y avisar a administración.
 */

import { cobrosPendientesAlCerrar, eurosCierre, type PagoCierre } from "./cobros-gestionados";
import { pagosDelAlcance, type AlcanceCobro } from "@/modules/contracts/instalaciones-por-direccion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

type PagoFila = PagoCierre & { concept: string; contract_item_id?: string | null };

/** Quién cobra en oficina: los mismos que validan los cobros del wallet. */
export const ROLES_COBRO_OFICINA = ["company_admin", "commercial_director"];

async function leerPagos(admin: Db, companyId: string, contractId: string): Promise<PagoFila[]> {
  let r = await admin
    .from("contract_payments")
    .select("id, concept, amount_cents, method, moment, status, cobrar_en_oficina")
    .eq("contract_id", contractId)
    .eq("company_id", companyId);
  if (r.error) {
    // Migración 20261202140000 sin aplicar: sin la marca, todo pendiente.
    r = await admin
      .from("contract_payments")
      .select("id, concept, amount_cents, method, moment, status")
      .eq("contract_id", contractId)
      .eq("company_id", companyId);
  }
  if (r.error) throw new Error(`No se pudieron leer los cobros: ${r.error.message}`);
  return (r.data ?? []) as PagoFila[];
}

/**
 * Pagos del alcance de ESTA instalación. Con «una instalación por dirección»
 * y otra aún abierta, «esta» = los atados a sus líneas; si no, todos.
 */
export async function pagosDelCierre(
  admin: Db,
  p: { companyId: string; contractId: string; installationId: string; alcance: AlcanceCobro },
): Promise<PagoFila[]> {
  const pagos = await leerPagos(admin, p.companyId, p.contractId);
  const { cobroPorInstalacionDe } = await import(
    "@/modules/contracts/instalaciones-por-direccion-servidor"
  );
  const c = await cobroPorInstalacionDe(admin, {
    companyId: p.companyId,
    contractId: p.contractId,
    installationId: p.installationId,
  });
  if (!c) return pagos;
  const conLinea = pagos.map((x) => ({ ...x, contract_item_id: c.lineaDePago[x.id] ?? null }));
  return pagosDelAlcance(conLinea, new Set(c.lineasDeEsta), p.alcance);
}

/**
 * Validación del cierre. Lanza si queda algo sin cobrar que no venga marcado
 * para la oficina. Devuelve los que hay que dejar para la oficina (solo los
 * que de verdad estaban pendientes: un id ajeno o ya cobrado se ignora).
 */
export async function validarCobrosAlCerrar(
  admin: Db,
  p: {
    companyId: string;
    contractId: string;
    installationId: string;
    alcance: AlcanceCobro;
    enOficina: string[];
  },
): Promise<PagoFila[]> {
  const pagos = await pagosDelCierre(admin, p);
  const { pendientes, restantes } = cobrosPendientesAlCerrar(pagos, p.enOficina);
  if (restantes.length > 0) {
    const cents = restantes.reduce((s, x) => s + x.amount_cents, 0);
    throw new Error(
      `Te vas sin cobrar ${eurosCierre(cents)}: cóbralo o márcalo como «Pago en oficina».`,
    );
  }
  const oficina = new Set(p.enOficina);
  return pendientes.filter((x) => oficina.has(x.id));
}

/**
 * Deja los pagos para la oficina (siguen pendientes) y avisa a
 * administración. Tolerante: sin la migración, la marca va a las notas.
 */
export async function marcarPagosEnOficina(
  admin: Db,
  p: {
    companyId: string;
    contractId: string;
    customerId: string | null;
    installationId: string;
    userId: string;
    pagos: PagoFila[];
  },
): Promise<void> {
  if (p.pagos.length === 0) return;
  const ids = p.pagos.map((x) => x.id);
  const ahora = new Date().toISOString();
  const { error } = await admin
    .from("contract_payments")
    .update({
      cobrar_en_oficina: true,
      cobrar_en_oficina_at: ahora,
      cobrar_en_oficina_por: p.userId,
      cobrar_en_oficina_installation_id: p.installationId,
    })
    .in("id", ids)
    .eq("company_id", p.companyId)
    .eq("status", "pending");
  if (error) {
    console.error("[marcarPagosEnOficina] columna:", error.message);
    for (const x of p.pagos) {
      const { data: fila } = await admin
        .from("contract_payments")
        .select("notes")
        .eq("id", x.id)
        .eq("company_id", p.companyId)
        .maybeSingle();
      const previas = (fila as { notes: string | null } | null)?.notes ?? "";
      await admin
        .from("contract_payments")
        .update({ notes: [previas, "Cobrar en oficina (cierre de instalación)"].filter(Boolean).join(" · ") })
        .eq("id", x.id)
        .eq("company_id", p.companyId);
    }
  }

  const cents = p.pagos.reduce((s, x) => s + x.amount_cents, 0);
  let cliente = "Cliente";
  if (p.customerId) {
    const { data: c } = await admin
      .from("customers")
      .select("party_kind, legal_name, trade_name, first_name, last_name")
      .eq("id", p.customerId)
      .eq("company_id", p.companyId)
      .maybeSingle();
    const f = c as Record<string, string | null> | null;
    if (f) {
      cliente =
        (f.party_kind === "company"
          ? f.trade_name || f.legal_name
          : `${f.first_name ?? ""} ${f.last_name ?? ""}`.trim()) || cliente;
    }
  }

  try {
    await admin.from("events").insert({
      company_id: p.companyId,
      subject_type: "contract",
      subject_id: p.contractId,
      kind: "payment.cobrar_en_oficina",
      payload: { installation_id: p.installationId, payment_ids: ids, cents },
      actor_user_id: p.userId,
    });
  } catch {
    /* fail-soft */
  }
  try {
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    await notifyByRoles(p.companyId, ROLES_COBRO_OFICINA, {
      kind: "payment.cobrar_en_oficina",
      severity: "warning",
      title: `Cobrar en oficina: ${cliente} · ${eurosCierre(cents)}`,
      body: p.pagos.map((x) => `${x.concept} (${eurosCierre(x.amount_cents)})`).join(", "),
      // Sujeto = la instalación: el aviso de otra instalación del mismo
      // contrato no se pierde por el antiduplicados de 2 h de notifyByRoles.
      subject_type: "installation",
      subject_id: p.installationId,
      action_url: `/contratos/${p.contractId}`,
    });
  } catch (e) {
    console.error("[marcarPagosEnOficina] aviso:", e);
  }
}
