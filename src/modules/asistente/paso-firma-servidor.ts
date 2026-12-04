import "server-only";

import { esFormaPagoCuotas, faltaFormaPago, necesitaFormaPago, type FormaPagoCuotas } from "@/modules/contracts/forma-pago";
import { listBankAccounts } from "@/modules/customers/bank-accounts/actions";
import { listContractSignatures } from "@/modules/contracts/signatures-actions";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { datosRecorridoCliente } from "./recorrido-datos";
import { pasoDeRecorrido } from "./recorrido";
import { leerPropuestaPaso2, type PropuestaPaso2 } from "./paso-tarifas-servidor";
import { leerMultiDireccion, type DatosMultiDireccion } from "./direcciones-entrega-servidor";
import { cuentaDesdeFila } from "./paso-pago-servidor";
import type { CuentaPago } from "./paso-pago";
import type { ClientePaso1 } from "./paso-datos";
import { leerDisponibilidad, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { leerFechaInicio } from "@/modules/contracts/fecha-inicio";
import { madridDateKey } from "@/shared/lib/format-date";
import { planFirma, type ContextoPreFirma, type FirmaGuardada, type Franja, type PreferenciaInstalacion } from "./paso-firma";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type ContratoPaso4 = {
  id: string;
  reference_code: string | null;
  status: string;
  signed_at: string | null;
  plan_type: string | null;
  preferencia: PreferenciaInstalacion | null;
  /** Días y franjas del cliente (contracts.disponibilidad); null sin indicar o sin la columna. */
  disponibilidad: Disponibilidad | null;
  /** Fecha de inicio acordada (contracts.fecha_inicio_acordada); null sin indicar o sin la columna. */
  fechaInicio: string | null;
  /** contracts.primera_cuota_mes_siguiente (false sin la columna). */
  primeraCuotaMesSiguiente?: boolean;
  /** Fase 14 (17.2): contracts.reparto_instalacion; null sin indicar, sin la columna o sin el interruptor. */
  reparto?: "una" | "por_direccion" | null;
  pagos: Array<{ id: string; concept: string; amount_cents: number; moment: string; status: string }>;
};

export type DatosPaso4 = {
  propuesta: PropuestaPaso2 | null;
  contrato: ContratoPaso4 | null;
  firmas: FirmaGuardada[];
  cuenta: CuentaPago | null;
  /** Lo que necesita `evaluarPreFirma` (dirección, cuenta principal, foto, plan). */
  preFirma: ContextoPreFirma;
  cliente: {
    nombre: string;
    documento: string | null;
    telefono: string | null;
    email: string | null;
    direccion: string | null;
  };
  /** Nombre por defecto del comercial que firma (el de la sesión, como en lo clásico). */
  nombreComercial: string;
  /** Admin o director comercial: puede generar el mandato SEPA en la ficha del contrato. */
  puedeMandatoSepa: boolean;
  /** Fase 14: interruptor `multi_direccion` y direcciones de entrega del cliente. */
  multi: DatosMultiDireccion;
  /** Hoy en Madrid (AAAA-MM-DD): fecha de inicio por defecto (el día de la firma). */
  hoy: string;
  /**
   * Se ofrece elegir «1ª cuota este mes / el siguiente» (si empieza después
   * del 15): solo alquiler o renting (los que tienen cuota mensual).
   */
  ofrecePrimeraCuota?: boolean;
  /**
   * Forma de pago de las cuotas (Mario 2026-12-04): se pide al firmar si el
   * plan tiene cuota mensual y el contrato aún no la tiene. `formaPagoActual`
   * es la que ya tiene el contrato (null si falta o no hay contrato).
   */
  pideFormaPago?: boolean;
  formaPagoActual?: FormaPagoCuotas | null;
};

/**
 * contracts.disponibilidad en una lectura aparte: si la migración aún no
 * está aplicada (despliegue no atómico), la columna no existe y el paso sigue
 * funcionando sin ella.
 */
async function leerDisponibilidadContrato(db: Db, companyId: string, contratoId: string): Promise<Disponibilidad | null> {
  try {
    const { data, error } = await db
      .from("contracts")
      .select("disponibilidad")
      .eq("id", contratoId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) return null;
    return leerDisponibilidad((data as { disponibilidad?: unknown } | null)?.disponibilidad);
  } catch {
    return null;
  }
}

/**
 * contracts.fecha_inicio_acordada en una lectura aparte, tolerante a que la
 * migración aún no esté aplicada (igual que la disponibilidad).
 */
async function leerFechaInicioContrato(
  db: Db,
  companyId: string,
  contratoId: string,
): Promise<{ fecha: string | null; mesSiguiente: boolean }> {
  const leer = (cols: string) =>
    db.from("contracts").select(cols).eq("id", contratoId).eq("company_id", companyId).maybeSingle();
  try {
    // La elección de la 1ª cuota (migración 20261204170000) va en la misma
    // lectura; sin la columna, se vuelve a leer solo la fecha.
    let { data, error } = await leer("fecha_inicio_acordada, primera_cuota_mes_siguiente");
    if (error) ({ data, error } = await leer("fecha_inicio_acordada"));
    if (error) return { fecha: null, mesSiguiente: false };
    const fila = data as { fecha_inicio_acordada?: unknown; primera_cuota_mes_siguiente?: unknown } | null;
    return {
      fecha: leerFechaInicio(fila?.fecha_inicio_acordada),
      mesSiguiente: fila?.primera_cuota_mes_siguiente === true,
    };
  } catch {
    return { fecha: null, mesSiguiente: false };
  }
}

/**
 * contracts.reparto_instalacion (17.2) en una lectura aparte, tolerante a que
 * la migración aún no esté aplicada. Solo se lee con el interruptor.
 */
async function leerRepartoContrato(db: Db, companyId: string, contratoId: string): Promise<"una" | "por_direccion" | null> {
  try {
    const { data, error } = await db
      .from("contracts")
      .select("reparto_instalacion")
      .eq("id", contratoId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) return null;
    const v = (data as { reparto_instalacion?: unknown } | null)?.reparto_instalacion;
    return v === "una" || v === "por_direccion" ? v : null;
  } catch {
    return null;
  }
}

/** Nombre del cliente tal como sale en el contrato. */
export function nombreCliente(c: Pick<ClientePaso1, "party_kind" | "legal_name" | "trade_name" | "first_name" | "last_name">): string {
  if (c.party_kind === "company") return (c.legal_name || c.trade_name || "").trim();
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim();
}

function textoDireccion(d: ClientePaso1["principal"]): string | null {
  if (!d) return null;
  const via = [d.street, d.street_number].filter(Boolean).join(", ");
  const resto = [d.portal && `portal ${d.portal}`, d.floor && `piso ${d.floor}`, d.door && `puerta ${d.door}`]
    .filter(Boolean)
    .join(" ");
  const lugar = [d.postal_code, d.city].filter(Boolean).join(" ");
  return [via, resto, lugar].filter(Boolean).join(" · ") || null;
}

/**
 * Propuesta y contrato del recorrido: el contrato en curso (y su propuesta de
 * origen) o la propuesta viva sin contrato.
 */
async function propuestaYContrato(
  db: Db,
  customerId: string,
  desde?: string | null,
): Promise<{ propuestaId: string | null; contratoId: string | null }> {
  const datos = await datosRecorridoCliente(customerId, db, desde);
  if (!datos) return { propuestaId: null, contratoId: null };
  const p = pasoDeRecorrido(datos);
  if (p.paso === 2 || p.paso === 3) return { propuestaId: p.propuestaId, contratoId: null };
  if (p.paso === 4) {
    // Con contrato manda SU propuesta de origen: el recorrido da la aceptada
    // más reciente, que puede ser otra (p. ej. una antigua con el contrato
    // cancelado) y el resumen enseñaría otros equipos.
    const propuestaId = p.contratoId ? ((await origenDe(db, p.contratoId)) ?? p.propuestaId) : p.propuestaId;
    return { propuestaId, contratoId: p.contratoId };
  }
  if (p.paso === 5 || p.paso === "fin") {
    return { propuestaId: await origenDe(db, p.contratoId), contratoId: p.contratoId };
  }
  return { propuestaId: null, contratoId: null };
}

async function origenDe(db: Db, contratoId: string): Promise<string | null> {
  const { data, error } = await db.from("contracts").select("source_proposal_id").eq("id", contratoId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { source_proposal_id: string | null } | null)?.source_proposal_id ?? null;
}

const FRANJAS_VALIDAS = new Set(["morning", "afternoon", "any", "custom"]);

/**
 * Datos del paso 4. Todo con la RLS del usuario salvo lo que lo clásico ya
 * lee con admin filtrando por empresa: las firmas (`listContractSignatures`)
 * y la foto del DNI (como `getContractPreSignReadiness`).
 */
export async function leerDatosPaso4(
  db: Db,
  admin: Db,
  session: SessionClaims,
  cliente: ClientePaso1,
  desde?: string | null,
): Promise<DatosPaso4> {
  const companyId = session.company_id!;
  const [{ propuestaId, contratoId }, cuentas, multi] = await Promise.all([
    propuestaYContrato(db, cliente.id, desde),
    listBankAccounts(cliente.id),
    leerMultiDireccion(db, companyId, cliente.id),
  ]);

  const [propuesta, filaContrato, firmas, fotos, disponibilidad, inicioContrato, reparto] = await Promise.all([
    propuestaId ? leerPropuestaPaso2(db, companyId, propuestaId, multi.multiDireccion) : Promise.resolve(null),
    contratoId
      ? db
          .from("contracts")
          .select(
            "id, reference_code, status, signed_at, plan_type, monthly_cents, financier_id, payment_method_recurring, preferred_install_time_slot, preferred_install_time_notes, preferred_install_days_of_week, preferred_install_dates",
          )
          .eq("id", contratoId)
          .eq("company_id", companyId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    contratoId ? listContractSignatures(contratoId) : Promise.resolve([]),
    contratoId
      ? admin
          .from("documents")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("subject_type", "contract")
          .eq("subject_id", contratoId)
          .eq("kind", "contract.id_card")
          .is("deleted_at", null)
      : Promise.resolve({ count: 0, error: null }),
    contratoId ? leerDisponibilidadContrato(db, companyId, contratoId) : Promise.resolve(null),
    contratoId
      ? leerFechaInicioContrato(db, companyId, contratoId)
      : Promise.resolve({ fecha: null, mesSiguiente: false }),
    contratoId && multi.multiDireccion ? leerRepartoContrato(db, companyId, contratoId) : Promise.resolve(null),
  ]);
  if (filaContrato.error) throw new Error(filaContrato.error.message);

  let contrato: ContratoPaso4 | null = null;
  const c = filaContrato.data as {
    id: string;
    reference_code: string | null;
    status: string;
    signed_at: string | null;
    plan_type: string | null;
    monthly_cents: number | null;
    financier_id: string | null;
    payment_method_recurring: string | null;
    preferred_install_time_slot: string | null;
    preferred_install_time_notes: string | null;
    preferred_install_days_of_week: number[] | null;
    preferred_install_dates: string[] | null;
  } | null;
  if (c) {
    const { data: pagos, error } = await db
      .from("contract_payments")
      .select("id, concept, amount_cents, moment, status")
      .eq("contract_id", c.id)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const franja = FRANJAS_VALIDAS.has(c.preferred_install_time_slot ?? "")
      ? (c.preferred_install_time_slot as Franja)
      : null;
    const hayPreferencia =
      Boolean(franja) ||
      Boolean(c.preferred_install_time_notes) ||
      (c.preferred_install_days_of_week ?? []).length > 0 ||
      (c.preferred_install_dates ?? []).length > 0;
    contrato = {
      id: c.id,
      reference_code: c.reference_code,
      status: c.status,
      signed_at: c.signed_at,
      plan_type: c.plan_type,
      preferencia: hayPreferencia
        ? {
            franja,
            notas: c.preferred_install_time_notes ?? "",
            dias: c.preferred_install_days_of_week ?? [],
            fechas: c.preferred_install_dates ?? [],
          }
        : null,
      disponibilidad,
      fechaInicio: inicioContrato.fecha,
      primeraCuotaMesSiguiente: inicioContrato.mesSiguiente,
      reparto,
      pagos: (pagos ?? []) as ContratoPaso4["pagos"],
    };
  }

  // Cuenta principal: la misma que mira el modal de firma (is_primary).
  const principal = cuentas.find((b) => b.is_primary) ?? null;
  const primera = cuentas[0];
  const roles = session.roles ?? [];

  return {
    propuesta,
    contrato,
    firmas: firmas.map((f) => ({
      rol: f.signer_role,
      nombre: f.signer_name,
      documento: f.signer_tax_id,
      imagen: f.signature_data_url,
      fecha: f.signed_at,
    })),
    cuenta: primera ? cuentaDesdeFila(primera) : null,
    preFirma: {
      cliente: {
        party_kind: cliente.party_kind,
        is_autonomo: cliente.is_autonomo,
        tax_id: cliente.tax_id,
        email: cliente.email,
        phone_primary: cliente.phone_primary,
      },
      direccion: cliente.principal
        ? { street: cliente.principal.street, postal_code: cliente.principal.postal_code, city: cliente.principal.city }
        : null,
      banco: principal ? { is_validated: principal.is_validated } : null,
      tieneFotoDni: ((fotos as { count?: number | null }).count ?? 0) > 0,
      // El contrato manda; sin contrato, el plan elegido en la propuesta
      // (que es el que copia `createContractFromProposal`, contado si falta).
      plan: planFirma(contrato?.plan_type ?? propuesta?.chosen_plan_type ?? "cash"),
    },
    cliente: {
      nombre: nombreCliente(cliente),
      documento: cliente.tax_id,
      telefono: cliente.phone_primary,
      email: cliente.email,
      direccion: textoDireccion(cliente.principal),
    },
    nombreComercial: session.full_name ?? session.email ?? "Representante",
    puedeMandatoSepa:
      session.is_superadmin || roles.includes("company_admin") || roles.includes("commercial_director"),
    multi,
    hoy: madridDateKey(new Date()),
    ofrecePrimeraCuota: ["rental", "renting"].includes(
      String(contrato?.plan_type ?? propuesta?.chosen_plan_type ?? "cash"),
    ),
    // Solo si falta: una ya puesta no se toca desde aquí (la cambia administración).
    pideFormaPago: c
      ? faltaFormaPago(c)
      : necesitaFormaPago({ plan_type: String(propuesta?.chosen_plan_type ?? "cash") }),
    formaPagoActual: c && esFormaPagoCuotas(c.payment_method_recurring) ? c.payment_method_recurring : null,
  };
}
