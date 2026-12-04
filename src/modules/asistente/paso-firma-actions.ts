"use server";

import { markProposalAcceptedSafeAction } from "@/modules/proposals/actions";
import {
  createContractFromProposalReturningIdAction,
  markContractSignedSafeAction,
  saveInstallPreferenceSafeAction,
} from "@/modules/contracts/actions";
import { saveContractSignatureSafeAction } from "@/modules/contracts/signatures-actions";
import { getContractPreSignReadiness } from "@/modules/contracts/pre-sign-actions";
import { recordCustomerConsentSafe } from "@/modules/customers/consents-actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import { CONTRATO_FIRMABLE, type entradaPreferencia, type RolFirma, type TipoConsentimiento } from "./paso-firma";

async function comprobarAcceso(): Promise<{ ok: true; companyId: string; usuarioId: string } | { ok: false; error: string }> {
  const session = await requireSession();
  if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
  if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
    return { ok: false, error: "El asistente no está activo en tu empresa" };
  }
  return { ok: true, companyId: session.company_id, usuarioId: session.user_id };
}

export type ResultadoGenerar =
  | { ok: true; contract_id: string }
  | { ok: false; fase: "aceptar" | "contrato"; error: string };

/**
 * Primer tramo de «Firmar contrato» (el punto sin retorno): acepta la
 * propuesta con `markProposalAcceptedSafeAction` y genera el contrato con
 * el núcleo de `createContractFromProposal`, que devuelve el id.
 *
 * Idempotente: si la propuesta ya está aceptada no se vuelve a aceptar, y si
 * ya tiene contrato se devuelve ese (no se crea otro). Así, recargar a mitad
 * retoma la firma sobre el mismo contrato.
 */
export async function aceptarYGenerarContratoAsistenteAction(e: {
  customerId: string;
  proposalId: string;
}): Promise<ResultadoGenerar> {
  try {
    const acceso = await comprobarAcceso();
    if (!acceso.ok) return { ok: false, fase: "aceptar", error: acceso.error };

    // Con la RLS del usuario: tiene que ver la propuesta y ser de este cliente.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data, error } = await db
      .from("proposals")
      .select("id, status, customer_id")
      .eq("id", e.proposalId)
      .eq("company_id", acceso.companyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) return { ok: false, fase: "aceptar", error: error.message };
    const p = data as { status: string; customer_id: string | null } | null;
    if (!p || p.customer_id !== e.customerId) {
      return { ok: false, fase: "aceptar", error: "No se encontró la propuesta de este cliente." };
    }

    if (p.status !== "accepted") {
      // La propia acción rechaza pending_approval y los estados cerrados.
      const r = await markProposalAcceptedSafeAction(e.proposalId);
      if (!r.ok) return { ok: false, fase: "aceptar", error: r.error };
    }

    const c = await createContractFromProposalReturningIdAction(e.proposalId);
    if (!c.ok) return { ok: false, fase: "contrato", error: c.error };

    // Si la propuesta ya tenía un contrato cancelado o cerrado, no se firma
    // encima: lo clásico también llevaría a ese contrato.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: fila } = await (createAdminClient() as any)
      .from("contracts")
      .select("status, signed_at")
      .eq("id", c.contract_id)
      .eq("company_id", acceso.companyId)
      .maybeSingle();
    const f = fila as { status: string; signed_at: string | null } | null;
    if (f && !f.signed_at && !CONTRATO_FIRMABLE.has(f.status)) {
      return {
        ok: false,
        fase: "contrato",
        error: "El contrato de esta propuesta está cancelado o cerrado. Haz una propuesta nueva desde Propuestas.",
      };
    }
    return { ok: true, contract_id: c.contract_id };
  } catch (err) {
    return { ok: false, fase: "aceptar", error: toActionError(err, "aceptarYGenerarContratoAsistente") };
  }
}

export type EntradaFirmar = {
  contractId: string;
  /** El objeto de `entradaPreferencia` (paso-firma.ts), o null si no se guarda. */
  preferencia: ReturnType<typeof entradaPreferencia>;
  /** Las de `firmasAGuardar` (solo las dibujadas ahora). */
  firmas: Array<{
    contract_id: string;
    signer_role: RolFirma;
    signer_name: string;
    signer_tax_id: string | null;
    signature_data_url: string;
  }>;
  /** Los de `consentimientosAFirmar`. */
  consentimientos: Array<{ kind: TipoConsentimiento; granted: boolean }>;
  /** Forma de pago de las cuotas elegida en el paso (Mario 2026-12-04); solo se guarda si el contrato no la tiene. */
  formaPago?: string | null;
};

export type ResultadoFirmar =
  | { ok: true; status: string }
  | { ok: false; fase: "preferencia" | "firmas" | "comprobacion" | "consentimiento" | "firma"; error: string; firmasGuardadas: RolFirma[] };

/**
 * Segundo tramo: lo mismo que «Completar contrato» (preferencia y firmas) y
 * «Firmar» (comprobaciones de pre-firma, consentimientos RGPD y
 * `markContractSignedSafeAction`) del flujo clásico, en ese orden y con las
 * mismas acciones. `markContractSigned` vuelve a comprobar productos, firmas
 * e IBAN, crea la instalación por agendar, los apuntes del wallet, etc.
 */
export async function firmarContratoAsistenteAction(e: EntradaFirmar): Promise<ResultadoFirmar> {
  const guardadas: RolFirma[] = [];
  try {
    const acceso = await comprobarAcceso();
    if (!acceso.ok) return { ok: false, fase: "comprobacion", error: acceso.error, firmasGuardadas: guardadas };

    // Con la RLS del usuario: tiene que ver el contrato y estar sin firmar.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data, error } = await db
      .from("contracts")
      .select("id, status, signed_at, customer_id")
      .eq("id", e.contractId)
      .eq("company_id", acceso.companyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) return { ok: false, fase: "comprobacion", error: error.message, firmasGuardadas: guardadas };
    const c = data as { status: string; signed_at: string | null; customer_id: string | null } | null;
    if (!c) {
      return { ok: false, fase: "comprobacion", error: "No se encontró el contrato o no tienes acceso a él.", firmasGuardadas: guardadas };
    }
    if (c.signed_at) return { ok: true, status: c.status };
    if (!CONTRATO_FIRMABLE.has(c.status)) {
      return { ok: false, fase: "comprobacion", error: "Este contrato ya no se puede firmar.", firmasGuardadas: guardadas };
    }

    // 1) Preferencia de instalación (opcional, como en el paso 2 del clásico).
    if (e.preferencia) {
      const r = await saveInstallPreferenceSafeAction(e.contractId, e.preferencia);
      if (!r.ok) return { ok: false, fase: "preferencia", error: r.error, firmasGuardadas: guardadas };
    }

    // 2) Firmas dibujadas (empresa y cliente), cada una por separado.
    for (const f of e.firmas) {
      if (f.contract_id !== e.contractId) {
        return { ok: false, fase: "firmas", error: "Firma de otro contrato.", firmasGuardadas: guardadas };
      }
      const r = await saveContractSignatureSafeAction(f);
      if (!r.ok) return { ok: false, fase: "firmas", error: r.error, firmasGuardadas: guardadas };
      guardadas.push(f.signer_role);
    }

    // 2 bis) Forma de pago de las cuotas: se guarda antes de la comprobación
    // previa, que la exige en los contratos con cuota mensual.
    if (e.formaPago) {
      const { esFormaPagoCuotas } = await import("@/modules/contracts/forma-pago");
      if (!esFormaPagoCuotas(e.formaPago)) {
        return { ok: false, fase: "comprobacion", error: "Forma de pago no válida.", firmasGuardadas: guardadas };
      }
      try {
        const { fijarFormaPagoNucleo } = await import("@/modules/contracts/forma-pago-servidor");
        await fijarFormaPagoNucleo({
          admin: createAdminClient(),
          companyId: acceso.companyId,
          contractId: e.contractId,
          forma: e.formaPago,
          usuarioId: acceso.usuarioId,
          permitirCambio: false,
        });
      } catch (err) {
        return {
          ok: false,
          fase: "comprobacion",
          error: err instanceof Error ? err.message : "No se pudo guardar la forma de pago.",
          firmasGuardadas: guardadas,
        };
      }
    }

    // 3) Comprobación previa: la misma que el modal de firma (bloquea si hay blockers).
    const readiness = await getContractPreSignReadiness(e.contractId);
    if (!readiness) {
      return { ok: false, fase: "comprobacion", error: "No se pudo comprobar el contrato.", firmasGuardadas: guardadas };
    }
    if (readiness.blockers.length > 0) {
      return {
        ok: false,
        fase: "comprobacion",
        error: `Faltan datos críticos: ${readiness.blockers.join(", ")}`,
        firmasGuardadas: guardadas,
      };
    }

    // 4) Consentimientos RGPD (el de tratamiento de datos es obligatorio).
    const datos = e.consentimientos.find((x) => x.kind === "data_processing");
    if (!datos?.granted) {
      return {
        ok: false,
        fase: "consentimiento",
        error: "El cliente debe aceptar el tratamiento de datos para poder facturar y atender.",
        firmasGuardadas: guardadas,
      };
    }
    const consentimientos = await Promise.all(
      e.consentimientos.map((x) =>
        recordCustomerConsentSafe({
          customer_id: readiness.customer.id,
          kind: x.kind,
          granted: x.granted,
          source: "contract_sign",
          source_ref_id: e.contractId,
        }),
      ),
    );
    const fallo = consentimientos.find((r) => !r.ok);
    if (fallo && !fallo.ok) {
      return { ok: false, fase: "consentimiento", error: fallo.error, firmasGuardadas: guardadas };
    }

    // 5) Firma del contrato.
    const r = await markContractSignedSafeAction(e.contractId);
    if (!r.ok) return { ok: false, fase: "firma", error: r.error, firmasGuardadas: guardadas };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: tras } = await (createAdminClient() as any)
      .from("contracts")
      .select("status")
      .eq("id", e.contractId)
      .eq("company_id", acceso.companyId)
      .maybeSingle();
    return { ok: true, status: (tras as { status: string } | null)?.status ?? "signed" };
  } catch (err) {
    return { ok: false, fase: "firma", error: toActionError(err, "firmarContratoAsistente"), firmasGuardadas: guardadas };
  }
}
