"use server";

/**
 * Fijar la forma de pago de las cuotas (Mario 2026-12-04). La usan la ficha
 * del contrato («Falta la forma de pago»), «Completar contrato», el modal de
 * firma y el asistente.
 *
 *  · Vacía: la puede poner quien edita el contrato (lo ve con su RLS y no es
 *    solo técnico). El update va condicionado a que siga vacía.
 *  · Ya puesta: solo admin o dirección comercial la cambia.
 *
 * Cliente admin siempre filtrado por company_id; evento en `events`.
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { createClient } from "@/shared/lib/supabase/server";
import { requireSession, type SessionClaims } from "@/shared/lib/auth/session";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { esFormaPagoCuotas, puedeFijarFormaPago, type FormaPagoCuotas } from "./forma-pago";
import { fijarFormaPagoNucleo } from "./forma-pago-servidor";

type Resultado = { ok: true; forma: FormaPagoCuotas } | { ok: false; error: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

function esAdminODirector(session: SessionClaims): boolean {
  return session.is_superadmin || session.roles.includes("company_admin") || session.roles.includes("commercial_director");
}

export async function fijarFormaPagoCuotasAction(input: { contractId: string; forma: string }): Promise<Resultado> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const forma = input?.forma;
    if (!esFormaPagoCuotas(forma)) return { ok: false, error: "Elige la forma de pago de las cuotas." };
    const contractId = String(input?.contractId ?? "");

    // Acceso con la RLS del usuario: tiene que ver el contrato.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data, error } = await db
      .from("contracts")
      .select("id, status, payment_method_recurring")
      .eq("id", contractId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    const c = data as { id: string; status: string; payment_method_recurring: string | null } | null;
    if (!c) return { ok: false, error: "No se encontró el contrato o no tienes acceso a él." };

    const adminODirector = esAdminODirector(session);
    const puedeEditar = !esSoloTecnico(session) && !["cancelled", "completed"].includes(c.status);
    if (!puedeFijarFormaPago({ actual: c.payment_method_recurring, esAdminODirector: adminODirector, puedeEditarContrato: puedeEditar })) {
      return {
        ok: false,
        error: esFormaPagoCuotas(c.payment_method_recurring)
          ? "La forma de pago ya está puesta. Solo administración o dirección comercial puede cambiarla."
          : "No puedes cambiar la forma de pago de este contrato.",
      };
    }

    const queda = await fijarFormaPagoNucleo({
      admin: createAdminClient() as Admin,
      companyId: session.company_id,
      contractId,
      forma,
      usuarioId: session.user_id,
      permitirCambio: adminODirector,
    });
    revalidatePath(`/contratos/${contractId}`);
    return { ok: true, forma: queda };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
