import "server-only";

/**
 * Núcleo de «fijar la forma de pago de las cuotas» (Mario 2026-12-04), sin
 * "use server": NO es una acción llamable desde el cliente. Lo usan
 * `fijarFormaPagoCuotasAction` y las acciones de firma, que ya han comprobado
 * sesión y acceso al contrato.
 */
import { errorFormaParaPlan, esFormaPagoCuotas, type FormaPagoCuotas } from "./forma-pago";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/**
 * Núcleo sin comprobación de sesión: lo llaman esta acción y las de firma
 * (que ya comprobaron el acceso al contrato). Devuelve la forma que queda.
 */
export async function fijarFormaPagoNucleo(args: {
  admin: Admin;
  companyId: string;
  contractId: string;
  forma: FormaPagoCuotas;
  usuarioId: string;
  /** false: solo si está vacía (no pisa una ya puesta). */
  permitirCambio: boolean;
}): Promise<FormaPagoCuotas> {
  const { admin, companyId, contractId, forma } = args;
  const { data, error } = await admin
    .from("contracts")
    .select("id, payment_method_recurring, status, plan_type")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const c = data as { id: string; payment_method_recurring: string | null; status: string; plan_type: string | null } | null;
  if (!c) throw new Error("Contrato no encontrado");
  const errPlan = errorFormaParaPlan(forma, c.plan_type);
  if (errPlan) throw new Error(errPlan);
  const actual = c.payment_method_recurring;
  if (actual === forma) return forma; // dos clics = uno
  if (esFormaPagoCuotas(actual) && !args.permitirCambio) {
    throw new Error("La forma de pago ya está puesta. Solo administración o dirección comercial puede cambiarla.");
  }
  let q = admin.from("contracts").update({ payment_method_recurring: forma }).eq("id", contractId).eq("company_id", companyId);
  // Guarda de concurrencia: solo si sigue como se leyó.
  q = actual == null ? q.is("payment_method_recurring", null) : q.eq("payment_method_recurring", actual);
  const { data: upd, error: uErr } = await q.select("id");
  if (uErr) throw new Error(uErr.message);
  if (((upd ?? []) as unknown[]).length === 0) {
    throw new Error("La forma de pago ha cambiado mientras tanto. Recarga la página.");
  }
  await admin.from("events").insert({
    company_id: companyId,
    subject_type: "contract",
    subject_id: contractId,
    kind: "contract.payment_method_set",
    payload: { desde: actual, a: forma },
    actor_user_id: args.usuarioId,
  });
  return forma;
}
