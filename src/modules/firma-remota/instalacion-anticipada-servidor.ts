import "server-only";

import {
  EVENTO_INSTALACION_ANTICIPADA,
  evaluarInstalacionAnticipada,
  mensajeInstalacionAnticipada,
  puedeConfirmarInstalacionAnticipada,
  type DatosInstalacionAnticipada,
} from "./instalacion-anticipada";
import { registrarEventoFirma } from "./eventos-servidor";

/**
 * Regla «no instalar antes de 14 días» de los contratos firmados a distancia
 * sin solicitud expresa (ver ./instalacion-anticipada.ts). Se aplica en el
 * servidor al programar, iniciar y cerrar la instalación.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface DatosAnticipadaContrato extends DatosInstalacionAnticipada {
  sobreId: string | null;
}

const SIN_FIRMA: DatosAnticipadaContrato = { firmadoAt: null, solicitada: false, confirmada: false, sobreId: null };

/** Firma a distancia del contrato (el último sobre firmado) y sus casillas. */
export async function datosInstalacionAnticipada(
  admin: Admin,
  companyId: string,
  contractId: string,
): Promise<DatosAnticipadaContrato> {
  // Sobre del alta a distancia (columna de la migración 20261205130000; sin ella, se ignora).
  let sobreAlta: string | null = null;
  {
    const { data, error } = await admin
      .from("contracts")
      .select("firma_sobre_id")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (!error) sobreAlta = (data as { firma_sobre_id?: string | null } | null)?.firma_sobre_id ?? null;
  }
  const filtro = sobreAlta ? `contract_id.eq.${contractId},id.eq.${sobreAlta}` : `contract_id.eq.${contractId}`;
  const { data: sobres, error: errSobres } = await admin
    .from("contract_remote_signatures")
    .select("id, signed_at")
    .eq("company_id", companyId)
    .or(filtro)
    .not("signed_at", "is", null)
    .order("signed_at", { ascending: false })
    .limit(1);
  if (errSobres) throw new Error(errSobres.message);
  const sobre = ((sobres ?? []) as Array<{ id: string; signed_at: string }>)[0];
  if (!sobre) return SIN_FIRMA;

  const { data: evs, error: errEvs } = await admin
    .from("firma_eventos")
    .select("tipo, datos")
    .eq("company_id", companyId)
    .eq("sobre_id", sobre.id)
    .in("tipo", ["solicitud_expresa", EVENTO_INSTALACION_ANTICIPADA])
    .order("id", { ascending: true })
    .limit(100);
  if (errEvs) throw new Error(errEvs.message);
  let solicitada = false;
  let confirmada = false;
  for (const e of (evs ?? []) as Array<{ tipo: string; datos: Record<string, unknown> | null }>) {
    if (e.tipo === "solicitud_expresa") solicitada = e.datos?.solicitada === true;
    if (e.tipo === EVENTO_INSTALACION_ANTICIPADA) confirmada = true;
  }
  return { firmadoAt: sobre.signed_at, solicitada, confirmada, sobreId: sobre.id };
}

/** Deja constancia (evento encadenado) de que el cliente pidió instalar dentro del plazo. */
export async function registrarConfirmacionAnticipada(
  admin: Admin,
  a: { companyId: string; sobreId: string; userId: string; contractId: string; installationId?: string | null; motivo?: string | null },
): Promise<void> {
  await registrarEventoFirma(admin, {
    companyId: a.companyId,
    sobreId: a.sobreId,
    tipo: EVENTO_INSTALACION_ANTICIPADA,
    actor: "empresa",
    actorUserId: a.userId,
    datos: {
      texto: "El cliente lo ha pedido expresamente",
      contract_id: a.contractId,
      ...(a.installationId ? { installation_id: a.installationId } : {}),
      ...(a.motivo ? { motivo: a.motivo.slice(0, 500) } : {}),
    },
  });
}

/**
 * Lanza con un mensaje claro si la instalación (kind 'normal' con contrato
 * firmado a distancia sin solicitud expresa) cae dentro del plazo. Con
 * `confirmar` y rol admin/director, registra la confirmación y deja pasar.
 * El técnico nunca puede saltársela.
 */
export async function exigirInstalacionFueraDePlazo(
  admin: Admin,
  a: {
    companyId: string;
    session: { user_id: string; roles: readonly string[]; is_superadmin: boolean };
    /** Instalación existente (se lee su contrato y tipo) … */
    installationId?: string | null;
    /** … o contrato directamente (alta de la instalación). */
    contractId?: string | null;
    fecha: string | Date | null;
    confirmar?: boolean;
  },
): Promise<void> {
  if (!a.fecha) return;
  let contractId = a.contractId ?? null;
  if (!contractId && a.installationId) {
    const { data: inst, error } = await admin
      .from("installations")
      .select("kind, contract_id")
      .eq("id", a.installationId)
      .eq("company_id", a.companyId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const i = inst as { kind: string; contract_id: string | null } | null;
    if (!i || i.kind !== "normal") return;
    contractId = i.contract_id;
  }
  if (!contractId) return;
  const datos = await datosInstalacionAnticipada(admin, a.companyId, contractId);
  const r = evaluarInstalacionAnticipada(datos, a.fecha);
  if (!r.bloquea) return;
  const puede = puedeConfirmarInstalacionAnticipada(a.session);
  if (a.confirmar && puede && datos.sobreId) {
    await registrarConfirmacionAnticipada(admin, {
      companyId: a.companyId,
      sobreId: datos.sobreId,
      userId: a.session.user_id,
      contractId,
      installationId: a.installationId ?? null,
    });
    return;
  }
  throw new Error(mensajeInstalacionAnticipada(r, puede));
}
