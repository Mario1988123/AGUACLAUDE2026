import "server-only";

import {
  MODULO_ALTA_REMOTA,
  cambiosLeadAlConfirmar,
  cambiosLeadAlRechazar,
  clasificarDuplicados,
  esCondicionesPrueba,
  leerCondicionesPrueba,
  estadoAlta,
  firmanteDeDatos,
  leerAvisos,
  mezclarAvisos,
  nombreDeDatos,
  puedeConfirmarEstado,
  puedeRechazarEstado,
  puedeTocarAltaFirmada,
  camposCorregidos,
  decidirCorreccion,
  motivoVolverAFirmar,
  textoCorreccion,
  sinAvisosDeDatos,
  type AvisoAlta,
  type CampoCorreccion,
  type DatosCorregibles,
  type CondicionesAlta,
  type DatosAltaValidos,
  type EstadoAlta,
} from "./alta";
import { registrarEventoFirmaSeguro } from "./eventos-servidor";

/**
 * Alta a distancia en el servidor (fases 5 y 6 de docs/DISENO_FIRMA_REMOTA.md).
 * Sin "use server": son núcleos que llaman las acciones públicas (el cliente,
 * sin cuenta) y las de la oficina, siempre con el cliente admin y el
 * company_id del sobre. Nunca reciben un company_id del navegador.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

// ---------------------------------------------------------------------------
// Módulo (opt-in ESTRICTO: sin fila activa o ante error, apagado)
// ---------------------------------------------------------------------------
export async function altaRemotaActiva(admin: Admin, companyId: string | null | undefined): Promise<boolean> {
  if (!companyId) return false;
  try {
    const { data, error } = await admin
      .from("company_modules")
      .select("is_active")
      .eq("company_id", companyId)
      .eq("module_key", MODULO_ALTA_REMOTA)
      .maybeSingle();
    if (error || !data) return false;
    return (data as { is_active: boolean }).is_active === true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Plantilla de firma (DNI apagado por defecto; P4 de Mario)
// ---------------------------------------------------------------------------
export interface PlantillaAlta {
  requiere_dni: boolean;
  motivo_dni: string | null;
  /** «hasta_confirmar»: la foto se borra al confirmar la oficina (criterio AEPD). */
  dni_conservar: "hasta_confirmar" | "contrato";
}

export const PLANTILLA_POR_DEFECTO: PlantillaAlta = { requiere_dni: false, motivo_dni: null, dni_conservar: "hasta_confirmar" };

export function leerPlantilla(v: unknown): PlantillaAlta {
  const p = (v ?? {}) as Record<string, unknown>;
  return {
    requiere_dni: p.requiere_dni === true,
    motivo_dni: typeof p.motivo_dni === "string" && p.motivo_dni.trim() ? p.motivo_dni.trim().slice(0, 300) : null,
    dni_conservar: p.dni_conservar === "contrato" ? "contrato" : "hasta_confirmar",
  };
}

/**
 * [decide] Sin pantalla de configuración (no hay uso previsto hoy): una
 * empresa que lo necesite lo enciende en company_settings.extra.firma_remota_alta
 * = { requiere_dni: true, motivo_dni: "…", dni_conservar: "contrato" }.
 */
export async function plantillaAltaDeEmpresa(admin: Admin, companyId: string): Promise<PlantillaAlta> {
  try {
    const { data } = await admin.from("company_settings").select("extra").eq("company_id", companyId).maybeSingle();
    const extra = (data as { extra: Record<string, unknown> | null } | null)?.extra ?? null;
    return leerPlantilla(extra?.firma_remota_alta);
  } catch {
    return PLANTILLA_POR_DEFECTO;
  }
}

// ---------------------------------------------------------------------------
// Sobre de alta
// ---------------------------------------------------------------------------
export const COLS_SOBRE_ALTA =
  "id, company_id, tipo, contract_id, customer_id, lead_id, proposal_id, codigo, estado, signer_email, signer_name, telefono_destino, party_kind_previsto, sent_at, sent_by_user_id, opened_at, signed_at, expires_at, cancelled_at, cancellation_reason, confirmado_at, confirmado_por, rechazado_at, rechazado_por, motivo_rechazo, datos_guardados_at, condiciones_snapshot, avisos, plantilla, documento_presentado_id, documento_final_id, documento_final_sha256, geo_estado, geo_motivo, signer_ip, ip_ciudad, ip_pais, dispositivo, firmante, direccion_id, free_trial_id";

export interface SobreAlta {
  id: string;
  company_id: string;
  tipo: string;
  contract_id: string | null;
  customer_id: string | null;
  lead_id: string | null;
  proposal_id: string | null;
  codigo: string | null;
  estado: string | null;
  signer_email: string;
  signer_name: string | null;
  telefono_destino: string | null;
  party_kind_previsto: string | null;
  sent_at: string;
  sent_by_user_id: string | null;
  opened_at: string | null;
  signed_at: string | null;
  expires_at: string;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  confirmado_at: string | null;
  confirmado_por: string | null;
  rechazado_at: string | null;
  rechazado_por: string | null;
  motivo_rechazo: string | null;
  datos_guardados_at: string | null;
  condiciones_snapshot: unknown;
  avisos: unknown;
  plantilla: unknown;
  documento_presentado_id: string | null;
  documento_final_id: string | null;
  documento_final_sha256: string | null;
  geo_estado: string | null;
  geo_motivo: string | null;
  signer_ip: string | null;
  ip_ciudad: string | null;
  ip_pais: string | null;
  dispositivo: { tipo?: string; sistema?: string; navegador?: string } | null;
  firmante: { nombre?: string; documento?: string | null; cargo?: string | null } | null;
  /** Prueba gratuita a distancia: dirección de instalación que dejó el cliente. */
  direccion_id: string | null;
  /** Prueba gratuita a distancia: la prueba creada al confirmar. */
  free_trial_id: string | null;
}

/** ¿Es un alta de PRUEBA GRATUITA (sin contrato)? */
export function esAltaDePrueba(s: Pick<SobreAlta, "condiciones_snapshot">): boolean {
  return esCondicionesPrueba(s.condiciones_snapshot);
}

/** ¿Ya rellenó el cliente sus datos? Alquiler: hay contrato. Prueba: hay dirección. */
export function datosDelAltaGuardados(s: Pick<SobreAlta, "contract_id" | "direccion_id" | "condiciones_snapshot">): boolean {
  return esAltaDePrueba(s) ? !!s.direccion_id : !!s.contract_id;
}

export async function leerSobreAlta(admin: Admin, companyId: string, sobreId: string): Promise<SobreAlta | null> {
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .select(COLS_SOBRE_ALTA)
    .eq("id", sobreId)
    .eq("company_id", companyId)
    .eq("tipo", "alta")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as SobreAlta | null) ?? null;
}

export function estadoDeSobreAlta(s: SobreAlta, ahora: Date = new Date()): EstadoAlta {
  return estadoAlta(s, ahora);
}

export function leerCondiciones(v: unknown): CondicionesAlta | null {
  const c = (v ?? null) as CondicionesAlta | null;
  if (!c || typeof c !== "object" || typeof c.proposal_id !== "string") return null;
  if (c.forma_pago !== "direct_debit" && c.forma_pago !== "transfer") return null;
  return {
    ...c,
    lineas: Array.isArray(c.lineas) ? c.lineas : [],
    primera_cuota_mes_siguiente: c.primera_cuota_mes_siguiente === true,
  };
}

// ---------------------------------------------------------------------------
// Fase 5 · «Tus datos»: cliente, dirección, IBAN, propuesta aceptada y
// contrato creado con las MISMAS funciones que el asistente presencial.
// ---------------------------------------------------------------------------
const ACEPTABLES = ["draft", "active", "sent"];
const IBAN_PENDIENTE = "ES00" + "0".repeat(20);
const ESPERA_BLOQUEO_MS = 120_000;

async function bloquearGuardado(admin: Admin, sobre: SobreAlta): Promise<boolean> {
  const ahora = new Date();
  const { data } = await admin
    .from("contract_remote_signatures")
    .update({ datos_guardados_at: ahora.toISOString() })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("datos_guardados_at", null)
    .is("signed_at", null)
    .is("cancelled_at", null)
    .select("id");
  if ((data ?? []).length > 0) return true;
  // Un intento anterior se cortó a medias: pasado el margen, se retoma.
  if (sobre.datos_guardados_at && ahora.getTime() - new Date(sobre.datos_guardados_at).getTime() > ESPERA_BLOQUEO_MS) {
    const { data: robado } = await admin
      .from("contract_remote_signatures")
      .update({ datos_guardados_at: ahora.toISOString() })
      .eq("id", sobre.id)
      .eq("company_id", sobre.company_id)
      .eq("datos_guardados_at", sobre.datos_guardados_at)
      .is("signed_at", null)
      .select("id");
    return (robado ?? []).length > 0;
  }
  return false;
}

async function soltarBloqueo(admin: Admin, sobre: SobreAlta): Promise<void> {
  await admin
    .from("contract_remote_signatures")
    .update({ datos_guardados_at: null })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("contract_id", null);
}

function payloadCliente(d: DatosAltaValidos): Record<string, unknown> {
  const empresa = d.party_kind === "company";
  return {
    party_kind: d.party_kind,
    legal_name: empresa ? d.legal_name : null,
    trade_name: null,
    first_name: empresa ? null : d.first_name,
    last_name: empresa ? null : d.last_name,
    tax_id: d.tax_id,
    phone_primary: d.phone_normalizado,
  };
}

function payloadDireccion(d: DatosAltaValidos): Record<string, unknown> {
  const dir = d.direccion;
  return {
    street_type: dir.street_type,
    street: dir.street,
    street_number: dir.street_number || null,
    floor: dir.floor || null,
    door: dir.door || null,
    postal_code: dir.postal_code,
    city: dir.city,
    province: dir.province,
  };
}

async function cifrarBorrador(d: DatosAltaValidos): Promise<string | null> {
  try {
    const { encryptSecret } = await import("@/modules/mailing/encryption");
    return encryptSecret(JSON.stringify({ datos: d, guardado_at: new Date().toISOString() })) || null;
  } catch {
    return null;
  }
}

/** Lee el borrador cifrado para volver a rellenar «Tus datos» (solo con sesión del firmante). */
export async function leerBorradorAlta(cifrado: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!cifrado) return null;
  try {
    const { decryptSecret } = await import("@/modules/mailing/encryption");
    const j = JSON.parse(decryptSecret(cifrado)) as { datos?: Record<string, unknown> };
    return j.datos ?? null;
  } catch {
    return null;
  }
}

async function avisosDeDuplicados(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  excluirClienteId: string | null,
): Promise<{ usarClienteId: string | null; avisos: AvisoAlta[] }> {
  const { buscarDuplicados } = await import("@/shared/lib/dedupe/buscar");
  const todos = await buscarDuplicados(sobre.company_id, {
    tax_id: d.tax_id,
    email: sobre.signer_email,
    phone: d.phone_normalizado,
  });
  // Fuera el lead mínimo de este envío y el cliente que ya creó este envío.
  const matches = todos.filter(
    (m) => !(m.entity === "lead" && m.id === sobre.lead_id) && !(m.entity === "customer" && m.id === excluirClienteId),
  );
  const idsClienteDni = matches.filter((m) => m.field === "tax_id" && m.entity === "customer").map((m) => m.id);
  const emails = new Map<string, string | null>();
  if (idsClienteDni.length > 0) {
    const { data } = await admin
      .from("customers")
      .select("id, email")
      .eq("company_id", sobre.company_id)
      .in("id", idsClienteDni);
    for (const c of (data ?? []) as Array<{ id: string; email: string | null }>) emails.set(c.id, c.email);
  }
  return clasificarDuplicados(matches, {
    emailVerificado: sobre.signer_email,
    emailsClientes: emails,
    partyKind: d.party_kind,
    comercialId: sobre.sent_by_user_id,
  });
}

async function guardarCuenta(
  admin: Admin,
  a: { companyId: string; customerId: string; d: DatosAltaValidos; userId: string | null; principal: boolean },
): Promise<{ pendiente: boolean }> {
  const iban = a.d.iban_normalizado;
  const pendiente = !iban;
  if (a.principal) {
    await admin
      .from("customer_bank_accounts")
      .update({ is_primary: false })
      .eq("customer_id", a.customerId)
      .eq("company_id", a.companyId)
      .is("deleted_at", null);
  }
  const { error } = await admin.from("customer_bank_accounts").insert({
    company_id: a.companyId,
    customer_id: a.customerId,
    account_holder_name: a.d.titular_iban || nombreDeDatos(a.d) || null,
    iban: pendiente ? IBAN_PENDIENTE : iban,
    is_primary: a.principal,
    // Igual que el alta de cuenta del CRM: válida si pasa el mod-97; el
    // marcador ES00 queda como pendiente (contrato en pending_data al firmar).
    is_validated: !pendiente,
    created_by: a.userId,
  });
  if (error) throw new Error(`No se pudo guardar el IBAN: ${error.message}`);
  return { pendiente };
}

/**
 * Mandato SEPA en borrador para el contrato (lo que ya existe en
 * sepa_mandates). Se activa al firmar con la misma firma. Sin identificador
 * de acreedor no se crea: queda como aviso para la oficina.
 */
async function crearMandatoBorrador(
  admin: Admin,
  a: { companyId: string; contractId: string; customerId: string; userId: string | null; d: DatosAltaValidos },
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const { data: existente } = await admin
    .from("sepa_mandates")
    .select("id")
    .eq("contract_id", a.contractId)
    .eq("company_id", a.companyId)
    .in("status", ["draft", "active"])
    .limit(1)
    .maybeSingle();
  if (existente) return { ok: true };
  const { data: cs } = await admin
    .from("company_settings")
    .select("fiscal_legal_name, fiscal_street, fiscal_postal_code, fiscal_city, fiscal_province, sepa_creditor_id")
    .eq("company_id", a.companyId)
    .maybeSingle();
  const c = cs as {
    fiscal_legal_name: string | null;
    fiscal_street: string | null;
    fiscal_postal_code: string | null;
    fiscal_city: string | null;
    fiscal_province: string | null;
    sepa_creditor_id: string | null;
  } | null;
  if (!c?.sepa_creditor_id) {
    return { ok: false, motivo: "Falta el identificador SEPA del acreedor (CID) en /configuracion/fiscal: el mandato no se ha generado." };
  }
  const dir = a.d.direccion;
  const ahora = new Date();
  const umr = `AGCL-${ahora.getFullYear()}${String(ahora.getMonth() + 1).padStart(2, "0")}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const { error } = await admin.from("sepa_mandates").insert({
    company_id: a.companyId,
    contract_id: a.contractId,
    customer_id: a.customerId,
    umr,
    scheme: a.d.party_kind === "company" ? "b2b" : "core",
    status: "draft",
    debtor_name: a.d.titular_iban || nombreDeDatos(a.d),
    debtor_tax_id: a.d.tax_id,
    debtor_iban: a.d.iban_normalizado,
    debtor_address: [`${dir.street_type} ${dir.street}`.trim(), dir.street_number, dir.postal_code, dir.city, dir.province]
      .filter(Boolean)
      .join(", "),
    creditor_id: c.sepa_creditor_id,
    creditor_name: c.fiscal_legal_name || "Empresa",
    creditor_address: [c.fiscal_street, c.fiscal_postal_code, c.fiscal_city, c.fiscal_province].filter(Boolean).join(", ") || null,
    is_recurring: true,
    created_by: a.userId,
  });
  if (error) return { ok: false, motivo: `No se pudo generar el mandato SEPA: ${error.message}` };
  return { ok: true };
}

export type ResultadoDatosAlta =
  | { ok: true; contractId: string | null; avisos: AvisoAlta[] }
  | { ok: false; error: string };

/**
 * Guarda «Tus datos». Primera vez: duplicados → cliente (nuevo o la ficha
 * con su mismo DNI y correo) → dirección → IBAN → propuesta aceptada →
 * contrato (núcleo de «generar contrato desde propuesta», el del asistente)
 * → forma de pago, fecha de inicio y 1.ª cuota → mandato SEPA. Con el
 * contrato ya hecho y sin firmar: corrige los datos («Hay un dato mal») y
 * descongela el documento presentado para que se vea el nuevo.
 */
export async function guardarDatosAltaNucleo(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  pet: { ip: string | null; userAgent: string | null },
): Promise<ResultadoDatosAlta> {
  if (esAltaDePrueba(sobre)) return guardarDatosPruebaNucleo(admin, sobre, d, pet);
  const cond = leerCondiciones(sobre.condiciones_snapshot);
  if (!cond || !sobre.proposal_id) return { ok: false, error: "Este envío no tiene condiciones. Avisa a la empresa." };
  const comercial = sobre.sent_by_user_id;
  const companyId = sobre.company_id;
  const avisosPrevios = leerAvisos(sobre.avisos);

  if (sobre.contract_id) return corregirDatosAlta(admin, sobre, d, cond, pet);

  if (!(await bloquearGuardado(admin, sobre))) {
    return { ok: false, error: "Estamos guardando tus datos. Espera unos segundos y vuelve a intentarlo." };
  }
  try {
    const dup = await avisosDeDuplicados(admin, sobre, d, sobre.customer_id);
    const avisos = [...dup.avisos];

    const { customerId, fichaExistente } = await clienteYDireccion(admin, sobre, d, dup.usarClienteId, avisos);

    // 3) Cuenta bancaria (en la ficha existente, sin quitar la principal).
    const { count: cuentas } = await admin
      .from("customer_bank_accounts")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", customerId)
      .eq("company_id", companyId)
      .is("deleted_at", null);
    if (d.iban_normalizado || (cuentas ?? 0) === 0) {
      const { pendiente } = await guardarCuenta(admin, {
        companyId,
        customerId,
        d,
        userId: comercial,
        principal: !fichaExistente || (cuentas ?? 0) === 0,
      });
      if (pendiente) {
        avisos.push({ tipo: "iban_pendiente", texto: "Sin IBAN: el contrato quedará pendiente de datos (ES00).", importante: false });
      } else if (fichaExistente && (cuentas ?? 0) > 0) {
        avisos.push({
          tipo: "ficha_existente",
          texto: "El IBAN nuevo se ha añadido a su ficha sin cambiar la cuenta principal: revisa cuál usar.",
          importante: true,
          ficha: { entidad: "customer", id: customerId },
        });
      }
    }

    // 4) Propuesta aceptada y pasada al cliente (como markProposalAccepted).
    const ahoraIso = new Date().toISOString();
    const { data: aceptada, error: pErr } = await admin
      .from("proposals")
      .update({ status: "accepted", accepted_at: ahoraIso, customer_id: customerId, lead_id: null })
      .eq("id", sobre.proposal_id)
      .eq("company_id", companyId)
      .in("status", ACEPTABLES)
      .select("id");
    if (pErr) throw new Error(pErr.message);
    if (!(aceptada ?? []).length) {
      const { data: p } = await admin
        .from("proposals")
        .select("status, customer_id")
        .eq("id", sobre.proposal_id)
        .eq("company_id", companyId)
        .maybeSingle();
      const pp = p as { status: string; customer_id: string | null } | null;
      if (!pp || pp.status !== "accepted" || pp.customer_id !== customerId) {
        throw new Error("Las condiciones de este envío ya no están disponibles. Avisa a la empresa.");
      }
    } else {
      try {
        await admin.from("events").insert({
          company_id: companyId,
          subject_type: "proposal",
          subject_id: sobre.proposal_id,
          kind: "proposal.accepted",
          payload: { alta_remota: sobre.codigo },
          actor_user_id: null,
        });
      } catch {
        /* informativo */
      }
    }

    // 5) Contrato: el MISMO núcleo que el asistente presencial.
    const { crearContratoDesdePropuestaNucleo } = await import("@/modules/contracts/crear-desde-propuesta-nucleo");
    const { contractId } = await crearContratoDesdePropuestaNucleo(sobre.proposal_id, {
      companyId,
      userId: comercial ?? "",
      lector: admin,
      // El permiso de crear contratos se comprobó al enviar (enviarAltaRemotaAction).
      comprobarPermiso: async () => true,
    });

    await prepararContratoAlta(admin, { companyId, contractId, sobreId: sobre.id, cond, comercial });

    // 6) Mandato SEPA si domicilia.
    if (cond.forma_pago === "direct_debit" && d.iban_normalizado) {
      const m = await crearMandatoBorrador(admin, { companyId, contractId, customerId, userId: comercial, d });
      if (!m.ok) avisos.push({ tipo: "mandato_sin_acreedor", texto: m.motivo, importante: true });
    }

    // 7) Sobre: datos completos.
    const todos = mezclarAvisos(sinAvisosDeDatos(avisosPrevios), avisos);
    const firmante = firmanteDeDatos(d);
    const { error: sErr } = await admin
      .from("contract_remote_signatures")
      .update({
        contract_id: contractId,
        customer_id: customerId,
        estado: "datos_completos",
        signer_name: firmante.nombre,
        party_kind_previsto: d.party_kind,
        firmante: { nombre: firmante.nombre, documento: firmante.documento, cargo: firmante.cargo },
        borrador_cifrado: await cifrarBorrador(d),
        avisos: todos,
        documento_presentado_id: null,
        documento_presentado_sha256: null,
      })
      .eq("id", sobre.id)
      .eq("company_id", companyId)
      .is("signed_at", null);
    if (sErr) throw new Error(sErr.message);
    try {
      await admin
        .from("contracts")
        .update({ firma_sobre_id: sobre.id })
        .eq("id", contractId)
        .eq("company_id", companyId);
    } catch {
      /* ya puesto en prepararContratoAlta */
    }

    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "datos_guardados",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      // Nunca DNI ni IBAN en la pista: solo hechos.
      datos: {
        party_kind: d.party_kind,
        ficha_existente: fichaExistente,
        con_iban: !!d.iban_normalizado,
        contrato_id: contractId,
        avisos: todos.length,
      },
    });
    for (const a of dup.avisos) {
      await registrarEventoFirmaSeguro(admin, {
        companyId,
        sobreId: sobre.id,
        tipo: "duplicado_detectado",
        actor: "sistema",
        datos: { tipo: a.tipo, entidad: a.ficha?.entidad ?? null, id: a.ficha?.id ?? null },
      });
    }
    return { ok: true, contractId, avisos: todos };
  } catch (e) {
    await soltarBloqueo(admin, sobre);
    return { ok: false, error: e instanceof Error ? e.message : "No se pudieron guardar tus datos." };
  }
}

/**
 * Pasos 1 y 2 de «Tus datos» (comunes al alquiler y a la prueba gratuita):
 * cliente (nuevo o la ficha con su mismo DNI y correo) y dirección de
 * instalación (en la ficha existente se AÑADE, no se pisa). Empuja a
 * `avisos` los que salgan.
 */
async function clienteYDireccion(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  usarClienteId: string | null,
  avisos: AvisoAlta[],
): Promise<{ customerId: string; fichaExistente: boolean; direccionId: string | null }> {
  const comercial = sobre.sent_by_user_id;
  const companyId = sobre.company_id;
  let direccionId: string | null = null;
  // 1) Cliente.
  let customerId = sobre.customer_id;
  let fichaExistente = false;
  if (!customerId && usarClienteId) {
    customerId = usarClienteId;
    fichaExistente = true;
  }
  if (!customerId) {
    let dueno = comercial;
    if (sobre.lead_id && comercial) {
      try {
        const { resolverDuenoCliente } = await import("@/modules/leads/dueno-cliente");
        dueno = await resolverDuenoCliente(admin, {
          leadId: sobre.lead_id,
          companyId,
          asignado: comercial,
          creador: comercial,
          convierte: comercial,
        });
      } catch {
        /* se queda el comercial que envió */
      }
    }
    const { data: creado, error } = await admin
      .from("customers")
      .insert({
        company_id: companyId,
        ...payloadCliente(d),
        email: sobre.signer_email,
        is_active: true,
        source_lead_id: sobre.lead_id,
        assigned_user_id: dueno,
        assigned_at: new Date().toISOString(),
        created_by: comercial,
        alta_remota_estado: "sin_firmar",
        alta_remota_sobre_id: sobre.id,
      })
      .select("id")
      .single();
    if (error) throw new Error(`No se pudo guardar el cliente: ${error.message}`);
    customerId = (creado as { id: string }).id;
    await admin
      .from("contract_remote_signatures")
      .update({ customer_id: customerId })
      .eq("id", sobre.id)
      .eq("company_id", companyId);
    try {
      await admin.from("events").insert({
        company_id: companyId,
        subject_type: "customer",
        subject_id: customerId,
        kind: "customer.created",
        payload: { from_lead: sobre.lead_id, alta_remota: sobre.codigo },
        actor_user_id: null,
      });
    } catch {
      /* informativo */
    }
  }

  // 2) Dirección de instalación (en la ficha existente se AÑADE, no se pisa).
  const { data: principal } = await admin
    .from("addresses")
    .select("id")
    .eq("company_id", companyId)
    .eq("customer_id", customerId)
    .eq("is_primary", true)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  const esPrincipal = !principal;
  // Reintento tras un fallo a medias (cliente ya creado por este envío):
  // se corrige su dirección y su cuenta en vez de añadir otras.
  const reintento = !!sobre.customer_id;
  if (reintento && principal) {
    direccionId = (principal as { id: string }).id;
    await admin
      .from("addresses")
      .update(payloadDireccion(d))
      .eq("id", (principal as { id: string }).id)
      .eq("company_id", companyId);
    await admin
      .from("customer_bank_accounts")
      .update({ deleted_at: new Date().toISOString(), is_primary: false })
      .eq("customer_id", customerId)
      .eq("company_id", companyId)
      .is("deleted_at", null);
  } else {
    const { data: nueva, error } = await admin.from("addresses").insert({
      company_id: companyId,
      customer_id: customerId,
      kind: fichaExistente && !esPrincipal ? "installation" : d.party_kind === "company" ? "office" : "home",
      label: fichaExistente && !esPrincipal ? `Alta a distancia ${sobre.codigo ?? ""}`.trim() : null,
      is_primary: esPrincipal,
      ...payloadDireccion(d),
      geo_source: "none",
      created_by: comercial,
    }).select("id").single();
    if (error) throw new Error(`No se pudo guardar la dirección: ${error.message}`);
    direccionId = (nueva as { id: string } | null)?.id ?? null;
    if (fichaExistente && !esPrincipal) {
      avisos.push({
        tipo: "ficha_existente",
        texto: "La dirección que ha escrito se ha añadido a su ficha como dirección de instalación (la principal no se ha cambiado).",
        importante: true,
        ficha: { entidad: "customer", id: customerId },
      });
    }
  }
  return { customerId: customerId!, fichaExistente, direccionId };
}

/** Marca de alta, forma de pago, fecha de inicio (hoy) y 1.ª cuota, como el paso 4 del asistente. */
async function prepararContratoAlta(
  admin: Admin,
  a: { companyId: string; contractId: string; sobreId: string; cond: CondicionesAlta; comercial: string | null },
): Promise<void> {
  const { error } = await admin
    .from("contracts")
    .update({ confirmacion_estado: "pendiente", firma_sobre_id: a.sobreId })
    .eq("id", a.contractId)
    .eq("company_id", a.companyId);
  if (error) throw new Error(error.message);

  const { fijarFormaPagoNucleo } = await import("@/modules/contracts/forma-pago-servidor");
  await fijarFormaPagoNucleo({
    admin,
    companyId: a.companyId,
    contractId: a.contractId,
    forma: a.cond.forma_pago,
    usuarioId: a.comercial ?? "",
    permitirCambio: false,
  });

  // Fecha de inicio = día en que el cliente rellena (como el asistente, que
  // propone el día de la firma) y la 1.ª cuota que eligió el comercial; con
  // inicio el día 1 se guarda «este mes».
  const { claveDiaMadrid } = await import("@/modules/scheduling/fechas-madrid");
  const { primeraCuotaMesSiguienteAGuardar } = await import("@/modules/invoices/primera-cuota");
  const hoy = claveDiaMadrid(new Date());
  const { error: fErr } = await admin
    .from("contracts")
    .update({
      fecha_inicio_acordada: hoy,
      primera_cuota_mes_siguiente: primeraCuotaMesSiguienteAGuardar(hoy, a.cond.primera_cuota_mes_siguiente),
    })
    .eq("id", a.contractId)
    .eq("company_id", a.companyId);
  // Si se eligió «mes siguiente» y no se guarda, no se sigue (se cobraría dos veces).
  if (fErr) throw new Error(`No se pudo guardar la fecha de inicio: ${fErr.message}`);
}

async function corregirDatosAlta(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  cond: CondicionesAlta,
  pet: { ip: string | null; userAgent: string | null },
): Promise<ResultadoDatosAlta> {
  const companyId = sobre.company_id;
  const contractId = sobre.contract_id!;
  const customerId = sobre.customer_id;
  if (!customerId) return { ok: false, error: "Este envío no tiene cliente. Avisa a la empresa." };
  const { data: cu } = await admin
    .from("customers")
    .select("id, alta_remota_sobre_id")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  if ((cu as { alta_remota_sobre_id: string | null } | null)?.alta_remota_sobre_id !== sobre.id) {
    return {
      ok: false,
      error: "Tus datos ya estaban en una ficha de la empresa. Para corregirlos, avisa a la empresa: no firmes con datos incorrectos.",
    };
  }
  const { data: c } = await admin
    .from("contracts")
    .select("status, signed_at")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .maybeSingle();
  const cc = c as { status: string; signed_at: string | null } | null;
  if (!cc || cc.signed_at) return { ok: false, error: "El contrato ya está firmado: no se pueden cambiar los datos." };

  const dup = await avisosDeDuplicados(admin, sobre, d, customerId);
  const avisos = mezclarAvisos(sinAvisosDeDatos(leerAvisos(sobre.avisos)), dup.avisos.filter((a) => a.tipo !== "ficha_existente"));

  const { error: uErr } = await admin
    .from("customers")
    .update(payloadCliente(d))
    .eq("id", customerId)
    .eq("company_id", companyId);
  if (uErr) return { ok: false, error: `No se pudieron guardar tus datos: ${uErr.message}` };
  await admin
    .from("addresses")
    .update(payloadDireccion(d))
    .eq("customer_id", customerId)
    .eq("company_id", companyId)
    .eq("is_primary", true)
    .is("deleted_at", null);
  // Cuenta: la anterior de este alta se da de baja y se pone la nueva.
  await admin
    .from("customer_bank_accounts")
    .update({ deleted_at: new Date().toISOString(), is_primary: false })
    .eq("customer_id", customerId)
    .eq("company_id", companyId)
    .is("deleted_at", null);
  const { pendiente } = await guardarCuenta(admin, { companyId, customerId, d, userId: sobre.sent_by_user_id, principal: true });
  if (pendiente) avisos.push({ tipo: "iban_pendiente", texto: "Sin IBAN: el contrato quedará pendiente de datos (ES00).", importante: false });

  // Foto del cliente en el contrato y mandato con los datos nuevos.
  const { data: snap } = await admin.from("customers").select("*").eq("id", customerId).eq("company_id", companyId).maybeSingle();
  await admin
    .from("contracts")
    .update({ customer_snapshot: snap, has_provisional_data: false })
    .eq("id", contractId)
    .eq("company_id", companyId);
  await admin
    .from("sepa_mandates")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_reason: "Datos corregidos por el cliente" })
    .eq("contract_id", contractId)
    .eq("company_id", companyId)
    .eq("status", "draft");
  if (cond.forma_pago === "direct_debit" && d.iban_normalizado) {
    // El mandato es único por contrato: el borrador cancelado se reaprovecha con los datos nuevos.
    await admin.from("sepa_mandates").delete().eq("contract_id", contractId).eq("company_id", companyId).eq("status", "cancelled");
    const m = await crearMandatoBorrador(admin, { companyId, contractId, customerId, userId: sobre.sent_by_user_id, d });
    if (!m.ok) avisos.push({ tipo: "mandato_sin_acreedor", texto: m.motivo, importante: true });
  }

  const firmante = firmanteDeDatos(d);
  await admin
    .from("contract_remote_signatures")
    .update({
      signer_name: firmante.nombre,
      party_kind_previsto: d.party_kind,
      firmante: { nombre: firmante.nombre, documento: firmante.documento, cargo: firmante.cargo },
      borrador_cifrado: await cifrarBorrador(d),
      avisos,
      estado: "datos_completos",
      documento_presentado_id: null,
      documento_presentado_sha256: null,
    })
    .eq("id", sobre.id)
    .eq("company_id", companyId)
    .is("signed_at", null);
  if (sobre.documento_presentado_id) {
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "documento_sustituido",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { document_id: sobre.documento_presentado_id, motivo: "datos corregidos" },
    });
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId,
    sobreId: sobre.id,
    tipo: "datos_guardados",
    actor: "firmante",
    ip: pet.ip,
    userAgent: pet.userAgent,
    datos: { party_kind: d.party_kind, correccion: true, con_iban: !!d.iban_normalizado, avisos: avisos.length },
  });
  return { ok: true, contractId, avisos };
}

// ---------------------------------------------------------------------------
// PRUEBA GRATUITA a distancia (Mario 2026-12-05): «Tus datos» crea o usa el
// cliente y la dirección de instalación (mismos pasos que el alquiler), sin
// IBAN, propuesta ni contrato. La prueba se crea al CONFIRMAR la oficina.
// ---------------------------------------------------------------------------
async function guardarDatosPruebaNucleo(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  pet: { ip: string | null; userAgent: string | null },
): Promise<ResultadoDatosAlta> {
  if (!leerCondicionesPrueba(sobre.condiciones_snapshot)) {
    return { ok: false, error: "Este envío no tiene condiciones. Avisa a la empresa." };
  }
  if (sobre.direccion_id) return corregirDatosPrueba(admin, sobre, d, pet);
  const companyId = sobre.company_id;
  if (!(await bloquearGuardado(admin, sobre))) {
    return { ok: false, error: "Estamos guardando tus datos. Espera unos segundos y vuelve a intentarlo." };
  }
  try {
    const dup = await avisosDeDuplicados(admin, sobre, d, sobre.customer_id);
    const avisos = [...dup.avisos];
    const { customerId, fichaExistente, direccionId } = await clienteYDireccion(admin, sobre, d, dup.usarClienteId, avisos);
    if (!direccionId) throw new Error("No se pudo guardar la dirección de instalación.");

    const todos = mezclarAvisos(sinAvisosDeDatos(leerAvisos(sobre.avisos)), avisos);
    const firmante = firmanteDeDatos(d);
    const { error: sErr } = await admin
      .from("contract_remote_signatures")
      .update({
        customer_id: customerId,
        direccion_id: direccionId,
        estado: "datos_completos",
        signer_name: firmante.nombre,
        party_kind_previsto: d.party_kind,
        firmante: { nombre: firmante.nombre, documento: firmante.documento, cargo: firmante.cargo },
        borrador_cifrado: await cifrarBorrador(d),
        avisos: todos,
        documento_presentado_id: null,
        documento_presentado_sha256: null,
      })
      .eq("id", sobre.id)
      .eq("company_id", companyId)
      .is("signed_at", null);
    if (sErr) throw new Error(sErr.message);

    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "datos_guardados",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { party_kind: d.party_kind, ficha_existente: fichaExistente, prueba_gratuita: true, avisos: todos.length },
    });
    for (const a of dup.avisos) {
      await registrarEventoFirmaSeguro(admin, {
        companyId,
        sobreId: sobre.id,
        tipo: "duplicado_detectado",
        actor: "sistema",
        datos: { tipo: a.tipo, entidad: a.ficha?.entidad ?? null, id: a.ficha?.id ?? null },
      });
    }
    return { ok: true, contractId: null, avisos: todos };
  } catch (e) {
    await soltarBloqueo(admin, sobre);
    return { ok: false, error: e instanceof Error ? e.message : "No se pudieron guardar tus datos." };
  }
}

/** «Hay un dato mal» antes de aceptar la prueba: corrige la ficha creada por este envío. */
async function corregirDatosPrueba(
  admin: Admin,
  sobre: SobreAlta,
  d: DatosAltaValidos,
  pet: { ip: string | null; userAgent: string | null },
): Promise<ResultadoDatosAlta> {
  const companyId = sobre.company_id;
  const customerId = sobre.customer_id;
  if (!customerId || !sobre.direccion_id) return { ok: false, error: "Este envío no tiene cliente. Avisa a la empresa." };
  if (sobre.signed_at) return { ok: false, error: "Ya has aceptado las condiciones: no se pueden cambiar los datos." };
  const { data: cu } = await admin
    .from("customers")
    .select("id, alta_remota_sobre_id")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  // Mismo criterio que el alquiler: una ficha que ya existía no se toca desde aquí.
  if ((cu as { alta_remota_sobre_id: string | null } | null)?.alta_remota_sobre_id !== sobre.id) {
    return {
      ok: false,
      error: "Tus datos ya estaban en una ficha de la empresa. Para corregirlos, avisa a la empresa: no aceptes con datos incorrectos.",
    };
  }
  const dup = await avisosDeDuplicados(admin, sobre, d, customerId);
  const avisos = mezclarAvisos(sinAvisosDeDatos(leerAvisos(sobre.avisos)), dup.avisos.filter((a) => a.tipo !== "ficha_existente"));
  const { error: uErr } = await admin.from("customers").update(payloadCliente(d)).eq("id", customerId).eq("company_id", companyId);
  if (uErr) return { ok: false, error: `No se pudieron guardar tus datos: ${uErr.message}` };
  // La dirección de instalación es la de este envío (en una ficha existente se añadió aparte).
  await admin.from("addresses").update(payloadDireccion(d)).eq("id", sobre.direccion_id).eq("company_id", companyId);

  const firmante = firmanteDeDatos(d);
  await admin
    .from("contract_remote_signatures")
    .update({
      signer_name: firmante.nombre,
      party_kind_previsto: d.party_kind,
      firmante: { nombre: firmante.nombre, documento: firmante.documento, cargo: firmante.cargo },
      borrador_cifrado: await cifrarBorrador(d),
      avisos,
      estado: "datos_completos",
      documento_presentado_id: null,
      documento_presentado_sha256: null,
    })
    .eq("id", sobre.id)
    .eq("company_id", companyId)
    .is("signed_at", null);
  if (sobre.documento_presentado_id) {
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: sobre.id,
      tipo: "documento_sustituido",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { document_id: sobre.documento_presentado_id, motivo: "datos corregidos" },
    });
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId,
    sobreId: sobre.id,
    tipo: "datos_guardados",
    actor: "firmante",
    ip: pet.ip,
    userAgent: pet.userAgent,
    datos: { party_kind: d.party_kind, correccion: true, prueba_gratuita: true, avisos: avisos.length },
  });
  return { ok: true, contractId: null, avisos };
}

/** Tras la conformidad con la prueba (sin efectos: la prueba se crea al confirmar). */
export async function trasAceptarPrueba(
  admin: Admin,
  sobre: SobreAlta,
  a: { geoObtenida: boolean; geoMotivo: string | null; comunicaciones: boolean; ip: string | null },
): Promise<void> {
  const companyId = sobre.company_id;
  await admin
    .from("customers")
    .update({ alta_remota_estado: "pendiente_confirmacion" })
    .eq("company_id", companyId)
    .eq("alta_remota_sobre_id", sobre.id)
    .eq("alta_remota_estado", "sin_firmar");
  if (sobre.customer_id) {
    try {
      await admin.from("customer_consents").insert([
        {
          company_id: companyId,
          customer_id: sobre.customer_id,
          kind: "data_processing",
          granted: true,
          source: "free_trial_remote",
          source_ref_id: sobre.id,
          evidence: { firma_remota: sobre.codigo, ip: a.ip },
          recorded_by: null,
        },
        {
          company_id: companyId,
          customer_id: sobre.customer_id,
          kind: "commercial",
          granted: a.comunicaciones,
          source: "free_trial_remote",
          source_ref_id: sobre.id,
          evidence: { firma_remota: sobre.codigo, ip: a.ip },
          recorded_by: null,
        },
      ]);
    } catch (e) {
      console.error("[alta-remota] consentimientos (prueba):", e);
    }
  }
  if (!a.geoObtenida) {
    const avisos = mezclarAvisos(leerAvisos(sobre.avisos), [
      { tipo: "ubicacion", texto: `Aceptado sin ubicación: ${a.geoMotivo ?? "no disponible"}.`, importante: true },
    ]);
    await admin.from("contract_remote_signatures").update({ avisos }).eq("id", sobre.id).eq("company_id", companyId);
  }
  try {
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    await notifyByRoles(companyId, ["company_admin", "commercial_director"], {
      kind: "firma_remota.alta_firmada",
      severity: "info",
      title: "Prueba gratuita a distancia por confirmar",
      body: `${sobre.signer_name ?? sobre.signer_email} ha aceptado las condiciones de la prueba (${sobre.codigo ?? "envío"}). Revisa y confirma el alta.`,
      subject_type: "customer",
      subject_id: sobre.customer_id,
      action_url: "/altas-por-confirmar",
    });
  } catch (e) {
    console.error("[alta-remota] aviso a la oficina (prueba):", e);
  }
}

// ---------------------------------------------------------------------------
// Foto del DNI (solo si la plantilla lo pide) — cifrada antes de subir
// ---------------------------------------------------------------------------
const MAX_DNI_BYTES = 6 * 1024 * 1024;

export async function guardarDniAltaNucleo(
  admin: Admin,
  sobre: SobreAlta,
  cara: "anverso" | "reverso",
  dataUrl: string,
  pet: { ip: string | null; userAgent: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!leerPlantilla(sobre.plantilla).requiere_dni) return { ok: false, error: "Este envío no pide foto del documento." };
  if (!sobre.contract_id) return { ok: false, error: "Guarda antes tus datos." };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? "");
  if (!m) return { ok: false, error: "La foto tiene que ser una imagen (JPG, PNG o WEBP)." };
  const bytes = Buffer.from(m[2]!, "base64");
  if (bytes.length < 2_000 || bytes.length > MAX_DNI_BYTES) return { ok: false, error: "La foto es demasiado pequeña o pesa más de 6 MB." };
  const { encryptSecret } = await import("@/modules/mailing/encryption");
  const { sha256Hex } = await import("./nucleo");
  const huella = sha256Hex(bytes);
  const cifrado = encryptSecret(dataUrl);
  if (!cifrado) return { ok: false, error: "No se pudo proteger la foto. Inténtalo más tarde." };
  const { BUCKET_FIRMA } = await import("./documento-servidor");
  const ruta = `${sobre.company_id}/${sobre.id}/dni-${cara}-${Date.now()}.bin`;
  const { error: upErr } = await admin.storage
    .from(BUCKET_FIRMA)
    .upload(ruta, Buffer.from(cifrado, "utf8"), { contentType: "application/octet-stream", upsert: false });
  if (upErr) return { ok: false, error: `No se pudo subir la foto: ${upErr.message}` };
  // La anterior de esa cara deja de valer.
  await admin
    .from("documents")
    .update({ deleted_at: new Date().toISOString() })
    .eq("company_id", sobre.company_id)
    .eq("subject_type", "contract")
    .eq("subject_id", sobre.contract_id)
    .eq("kind", "contract.id_card")
    .eq("filename", `dni-${cara}-${sobre.codigo ?? sobre.id}.cifrado`)
    .is("deleted_at", null);
  const { error } = await admin.from("documents").insert({
    company_id: sobre.company_id,
    subject_type: "contract",
    subject_id: sobre.contract_id,
    kind: "contract.id_card",
    filename: `dni-${cara}-${sobre.codigo ?? sobre.id}.cifrado`,
    storage_bucket: BUCKET_FIRMA,
    storage_path: ruta,
    mime_type: "application/octet-stream",
    size_bytes: cifrado.length,
  });
  if (error) return { ok: false, error: error.message };
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: "dni_adjuntado",
    actor: "firmante",
    ip: pet.ip,
    userAgent: pet.userAgent,
    datos: { cara, sha256: huella },
  });
  return { ok: true };
}

export async function carasDniSubidas(admin: Admin, sobre: SobreAlta): Promise<string[]> {
  if (!sobre.contract_id) return [];
  const { data } = await admin
    .from("documents")
    .select("filename")
    .eq("company_id", sobre.company_id)
    .eq("subject_type", "contract")
    .eq("subject_id", sobre.contract_id)
    .eq("kind", "contract.id_card")
    .is("deleted_at", null);
  const caras = new Set<string>();
  for (const f of (data ?? []) as Array<{ filename: string }>) {
    if (f.filename.startsWith("dni-anverso")) caras.add("anverso");
    if (f.filename.startsWith("dni-reverso")) caras.add("reverso");
  }
  return [...caras];
}

/** Descifra las fotos del DNI para la oficina. Deja evento en la pista y en el registro sensible. */
export async function leerDniAlta(
  admin: Admin,
  sobre: SobreAlta,
  usuarioId: string,
): Promise<Array<{ cara: string; dataUrl: string }>> {
  if (!sobre.contract_id) return [];
  const { data } = await admin
    .from("documents")
    .select("filename, storage_bucket, storage_path")
    .eq("company_id", sobre.company_id)
    .eq("subject_type", "contract")
    .eq("subject_id", sobre.contract_id)
    .eq("kind", "contract.id_card")
    .is("deleted_at", null);
  const filas = (data ?? []) as Array<{ filename: string; storage_bucket: string; storage_path: string }>;
  if (filas.length === 0) return [];
  const { decryptSecret } = await import("@/modules/mailing/encryption");
  const out: Array<{ cara: string; dataUrl: string }> = [];
  for (const f of filas) {
    const { data: blob } = await admin.storage.from(f.storage_bucket).download(f.storage_path);
    if (!blob) continue;
    const texto = Buffer.from(await (blob as Blob).arrayBuffer()).toString("utf8");
    const url = decryptSecret(texto);
    if (url.startsWith("data:image/")) out.push({ cara: f.filename.startsWith("dni-reverso") ? "reverso" : "anverso", dataUrl: url });
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: "evidencias_consultadas",
    actor: "empresa",
    actorUserId: usuarioId,
    datos: { que: "dni", caras: out.length },
  });
  // [decide] Solo en la pista de la firma: el registro de acciones sensibles
  // tiene un check cerrado de acciones y añadir una pide otra migración.
  return out;
}

async function borrarDniAlta(admin: Admin, sobre: SobreAlta): Promise<void> {
  if (!sobre.contract_id) return;
  const { data } = await admin
    .from("documents")
    .select("id, storage_bucket, storage_path")
    .eq("company_id", sobre.company_id)
    .eq("subject_type", "contract")
    .eq("subject_id", sobre.contract_id)
    .eq("kind", "contract.id_card")
    .is("deleted_at", null);
  const filas = (data ?? []) as Array<{ id: string; storage_bucket: string; storage_path: string }>;
  if (filas.length === 0) return;
  await admin.storage.from(filas[0]!.storage_bucket).remove(filas.map((f) => f.storage_path));
  await admin
    .from("documents")
    .update({ deleted_at: new Date().toISOString() })
    .in(
      "id",
      filas.map((f) => f.id),
    )
    .eq("company_id", sobre.company_id);
}

// ---------------------------------------------------------------------------
// Tras la firma del cliente (sin efectos: esos van al confirmar)
// ---------------------------------------------------------------------------
export async function trasFirmarAlta(
  admin: Admin,
  sobre: SobreAlta,
  a: {
    firmaPng: string;
    geoObtenida: boolean;
    geoMotivo: string | null;
    comunicaciones: boolean;
    ip: string | null;
    ciudad: string | null;
  },
): Promise<void> {
  const companyId = sobre.company_id;
  const contractId = sobre.contract_id!;
  // Mandato SEPA: se activa con la misma firma.
  try {
    await admin
      .from("sepa_mandates")
      .update({
        status: "active",
        signed_at: new Date().toISOString(),
        signed_place: a.ciudad ? `${a.ciudad} (firma a distancia)` : "Firma a distancia",
        signature_image_path: a.firmaPng,
        signature_ip: a.ip,
      })
      .eq("contract_id", contractId)
      .eq("company_id", companyId)
      .eq("status", "draft");
  } catch (e) {
    console.error("[alta-remota] mandato:", e);
  }
  // Cliente creado por este envío: pendiente de confirmación.
  await admin
    .from("customers")
    .update({ alta_remota_estado: "pendiente_confirmacion" })
    .eq("company_id", companyId)
    .eq("alta_remota_sobre_id", sobre.id)
    .eq("alta_remota_estado", "sin_firmar");
  // Consentimientos (como la firma presencial): tratamiento de datos y comunicaciones.
  if (sobre.customer_id) {
    try {
      await admin.from("customer_consents").insert([
        {
          company_id: companyId,
          customer_id: sobre.customer_id,
          kind: "data_processing",
          granted: true,
          source: "contract_sign",
          source_ref_id: contractId,
          evidence: { firma_remota: sobre.codigo, ip: a.ip },
          recorded_by: null,
        },
        {
          company_id: companyId,
          customer_id: sobre.customer_id,
          kind: "commercial",
          granted: a.comunicaciones,
          source: "contract_sign",
          source_ref_id: contractId,
          evidence: { firma_remota: sobre.codigo, ip: a.ip },
          recorded_by: null,
        },
      ]);
    } catch (e) {
      console.error("[alta-remota] consentimientos:", e);
    }
  }
  // Aviso de ubicación para la oficina (P6).
  if (!a.geoObtenida) {
    const avisos = mezclarAvisos(leerAvisos(sobre.avisos), [
      { tipo: "ubicacion", texto: `Firmado sin ubicación: ${a.geoMotivo ?? "no disponible"}.`, importante: true },
    ]);
    await admin.from("contract_remote_signatures").update({ avisos }).eq("id", sobre.id).eq("company_id", companyId);
  }
  // Aviso a la oficina.
  try {
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    await notifyByRoles(companyId, ["company_admin", "commercial_director"], {
      kind: "firma_remota.alta_firmada",
      severity: "info",
      title: "Alta a distancia por confirmar",
      body: `${sobre.signer_name ?? sobre.signer_email} ha firmado (${sobre.codigo ?? "envío"}). Revisa y confirma el alta.`,
      subject_type: "contract",
      subject_id: contractId,
      action_url: "/altas-por-confirmar",
    });
  } catch (e) {
    console.error("[alta-remota] aviso a la oficina:", e);
  }
}

// ---------------------------------------------------------------------------
// Fase 6 · Confirmar o rechazar (admin y director; la acción lo comprueba)
// ---------------------------------------------------------------------------
export type ResultadoDecision = { ok: true } | { ok: false; error: string };

export async function confirmarAltaNucleo(
  admin: Admin,
  a: { companyId: string; sobreId: string; usuarioId: string },
): Promise<ResultadoDecision> {
  const sobre = await leerSobreAlta(admin, a.companyId, a.sobreId);
  if (!sobre) return { ok: false, error: "Alta no encontrada" };
  if (!puedeConfirmarEstado(estadoDeSobreAlta(sobre))) return { ok: false, error: "Esta alta no está firmada o ya se decidió." };
  if (esAltaDePrueba(sobre)) return confirmarPruebaNucleo(admin, sobre, a);
  if (!sobre.contract_id || !sobre.customer_id) return { ok: false, error: "El alta no tiene contrato o cliente." };
  const ahora = new Date();

  // Solo una decisión gana (update condicional).
  const { data: marcado, error } = await admin
    .from("contract_remote_signatures")
    .update({ estado: "confirmado", confirmado_at: ahora.toISOString(), confirmado_por: a.usuarioId })
    .eq("id", sobre.id)
    .eq("company_id", a.companyId)
    .not("signed_at", "is", null)
    .is("confirmado_at", null)
    .is("rechazado_at", null)
    .is("cancelled_at", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!(marcado ?? []).length) return { ok: false, error: "Otra persona acaba de decidir esta alta. Recarga la página." };

  await admin
    .from("contracts")
    .update({ confirmacion_estado: "confirmado", confirmado_at: ahora.toISOString(), confirmado_por: a.usuarioId })
    .eq("id", sobre.contract_id)
    .eq("company_id", a.companyId);
  await admin
    .from("customers")
    .update({ alta_remota_estado: "confirmado" })
    .eq("id", sobre.customer_id)
    .eq("company_id", a.companyId)
    .eq("alta_remota_sobre_id", sobre.id);
  // El lead mínimo DESAPARECE (P1): cerrado como convertido, fuera de las listas.
  if (sobre.lead_id) {
    await admin
      .from("leads")
      .update(cambiosLeadAlConfirmar(sobre.customer_id, ahora))
      .eq("id", sobre.lead_id)
      .eq("company_id", a.companyId);
  }

  // Efectos post-firma AHORA (P2): stock, instalación, cartera y puntos.
  const { data: c } = await admin
    .from("contracts")
    .select("status")
    .eq("id", sobre.contract_id)
    .eq("company_id", a.companyId)
    .maybeSingle();
  const { efectosAlConfirmarAlta } = await import("./efectos-servidor");
  await efectosAlConfirmarAlta({
    contractId: sobre.contract_id,
    companyId: a.companyId,
    actorUserId: a.usuarioId,
    estadoContrato: (c as { status: string } | null)?.status ?? "signed",
  });

  if (leerPlantilla(sobre.plantilla).dni_conservar === "hasta_confirmar") {
    try {
      await borrarDniAlta(admin, sobre);
    } catch (e) {
      console.error("[alta-remota] borrar DNI:", e);
    }
  }

  await registrarEventoFirmaSeguro(admin, {
    companyId: a.companyId,
    sobreId: sobre.id,
    tipo: "confirmado",
    actor: "empresa",
    actorUserId: a.usuarioId,
  });
  try {
    await admin.from("events").insert({
      company_id: a.companyId,
      subject_type: "contract",
      subject_id: sobre.contract_id,
      kind: "contract.alta_remota_confirmada",
      payload: { sobre: sobre.codigo },
      actor_user_id: a.usuarioId,
    });
  } catch {
    /* informativo */
  }
  await avisarComercial(admin, sobre, {
    kind: "firma_remota.alta_confirmada",
    title: "Alta confirmada",
    body: `La oficina ha confirmado el alta de ${sobre.signer_name ?? sobre.signer_email}.`,
  });
  return { ok: true };
}

/** Confirmar una PRUEBA GRATUITA a distancia: crea la prueba con el flujo de siempre. */
async function confirmarPruebaNucleo(
  admin: Admin,
  sobre: SobreAlta,
  a: { companyId: string; usuarioId: string },
): Promise<ResultadoDecision> {
  const cond = leerCondicionesPrueba(sobre.condiciones_snapshot);
  if (!cond || !sobre.customer_id || !sobre.direccion_id) {
    return { ok: false, error: "El alta no tiene cliente, dirección o condiciones de la prueba." };
  }
  const ahora = new Date();
  const { data: marcado, error } = await admin
    .from("contract_remote_signatures")
    .update({ estado: "confirmado", confirmado_at: ahora.toISOString(), confirmado_por: a.usuarioId })
    .eq("id", sobre.id)
    .eq("company_id", a.companyId)
    .not("signed_at", "is", null)
    .is("confirmado_at", null)
    .is("rechazado_at", null)
    .is("cancelled_at", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!(marcado ?? []).length) return { ok: false, error: "Otra persona acaba de decidir esta alta. Recarga la página." };

  let pruebaId = sobre.free_trial_id;
  if (!pruebaId) {
    let comercialNombre: string | null = null;
    if (sobre.sent_by_user_id) {
      const { data: up } = await admin
        .from("user_profiles")
        .select("full_name")
        .eq("user_id", sobre.sent_by_user_id)
        .eq("company_id", a.companyId)
        .maybeSingle();
      comercialNombre = (up as { full_name: string | null } | null)?.full_name ?? null;
    }
    const { crearPruebaDesdeAltaNucleo } = await import("@/modules/free-trials/crear-desde-alta-servidor");
    const r = await crearPruebaDesdeAltaNucleo(admin, {
      companyId: a.companyId,
      customerId: sobre.customer_id,
      direccionId: sobre.direccion_id,
      comercialId: sobre.sent_by_user_id,
      comercialNombre,
      clienteNombre: sobre.firmante?.nombre ?? sobre.signer_name,
      duracionDias: cond.duracion_dias,
      condicionesTexto: cond.condiciones_texto,
      disponibilidad: cond.disponibilidad,
      notas: cond.notas,
      codigoSobre: sobre.codigo,
      items: cond.lineas.map((l) => ({ product_id: l.product_id, product_name_snapshot: l.nombre, quantity: l.cantidad })),
    });
    if (!r.ok) {
      // Sin prueba no hay alta: se deshace la marca para poder reintentar.
      await admin
        .from("contract_remote_signatures")
        .update({ estado: "firmado", confirmado_at: null, confirmado_por: null })
        .eq("id", sobre.id)
        .eq("company_id", a.companyId)
        .is("free_trial_id", null);
      return { ok: false, error: r.error };
    }
    pruebaId = r.id;
    await admin.from("contract_remote_signatures").update({ free_trial_id: pruebaId }).eq("id", sobre.id).eq("company_id", a.companyId);
    await registrarEventoFirmaSeguro(admin, {
      companyId: a.companyId,
      sobreId: sobre.id,
      tipo: "prueba_creada",
      actor: "empresa",
      actorUserId: a.usuarioId,
      datos: { free_trial_id: pruebaId },
    });
  }

  await admin
    .from("customers")
    .update({ alta_remota_estado: "confirmado" })
    .eq("id", sobre.customer_id)
    .eq("company_id", a.companyId)
    .eq("alta_remota_sobre_id", sobre.id);
  if (sobre.lead_id) {
    await admin
      .from("leads")
      .update(cambiosLeadAlConfirmar(sobre.customer_id, ahora))
      .eq("id", sobre.lead_id)
      .eq("company_id", a.companyId);
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: a.companyId,
    sobreId: sobre.id,
    tipo: "confirmado",
    actor: "empresa",
    actorUserId: a.usuarioId,
  });
  try {
    await admin.from("events").insert({
      company_id: a.companyId,
      subject_type: "free_trial",
      subject_id: pruebaId,
      kind: "free_trial.alta_remota_confirmada",
      payload: { sobre: sobre.codigo },
      actor_user_id: a.usuarioId,
    });
  } catch {
    /* informativo */
  }
  await avisarComercial(admin, { ...sobre, free_trial_id: pruebaId }, {
    kind: "firma_remota.alta_confirmada",
    title: "Prueba gratuita confirmada",
    body: `La oficina ha confirmado la prueba gratuita de ${sobre.signer_name ?? sobre.signer_email}. Queda por agendar la instalación.`,
  });
  return { ok: true };
}

export async function rechazarAltaNucleo(
  admin: Admin,
  a: { companyId: string; sobreId: string; usuarioId: string; motivo: string },
): Promise<ResultadoDecision> {
  const sobre = await leerSobreAlta(admin, a.companyId, a.sobreId);
  if (!sobre) return { ok: false, error: "Alta no encontrada" };
  if (!puedeRechazarEstado(estadoDeSobreAlta(sobre))) return { ok: false, error: "Esta alta no está firmada o ya se decidió." };
  const ahora = new Date().toISOString();
  const { data: marcado, error } = await admin
    .from("contract_remote_signatures")
    .update({ estado: "rechazado", rechazado_at: ahora, rechazado_por: a.usuarioId, motivo_rechazo: a.motivo })
    .eq("id", sobre.id)
    .eq("company_id", a.companyId)
    .not("signed_at", "is", null)
    .is("confirmado_at", null)
    .is("rechazado_at", null)
    .is("cancelled_at", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!(marcado ?? []).length) return { ok: false, error: "Otra persona acaba de decidir esta alta. Recarga la página." };

  if (sobre.contract_id) {
    // Sin efectos lanzados (no se confirmó): basta con cancelar contrato,
    // cobros pendientes y mandato. El PDF firmado y la pista se CONSERVAN.
    await admin
      .from("contract_payments")
      .update({ status: "cancelled", notes: `Alta a distancia rechazada: ${a.motivo}` })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", a.companyId)
      .eq("status", "pending");
    await admin
      .from("contracts")
      .update({
        status: "cancelled",
        cancelled_at: ahora,
        cancelled_by_user_id: a.usuarioId,
        cancellation_reason: `Alta a distancia rechazada: ${a.motivo}`,
        confirmacion_estado: "rechazado",
      })
      .eq("id", sobre.contract_id)
      .eq("company_id", a.companyId);
    await admin
      .from("sepa_mandates")
      .update({ status: "cancelled", cancelled_at: ahora, cancelled_by: a.usuarioId, cancellation_reason: "Alta a distancia rechazada" })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", a.companyId)
      .in("status", ["draft", "active"]);
  }
  if (sobre.customer_id) {
    await admin
      .from("customers")
      .update({ alta_remota_estado: "rechazado" })
      .eq("id", sobre.customer_id)
      .eq("company_id", a.companyId)
      .eq("alta_remota_sobre_id", sobre.id);
  }
  // El lead mínimo queda BLOQUEADO (Mario 2026-12-05): ni se trabaja ni se
  // envía nada desde él hasta que admin o director lo desbloquee o lo borre.
  if (sobre.lead_id) {
    const { error: lErr } = await admin
      .from("leads")
      .update(cambiosLeadAlRechazar(a.usuarioId, a.motivo, new Date(ahora)))
      .eq("id", sobre.lead_id)
      .eq("company_id", a.companyId)
      .is("deleted_at", null);
    if (lErr) console.error("[alta-remota] bloquear lead:", lErr.message);
    try {
      await admin.from("events").insert({
        company_id: a.companyId,
        subject_type: "lead",
        subject_id: sobre.lead_id,
        kind: "lead.bloqueado",
        payload: { sobre: sobre.codigo, motivo: a.motivo },
        actor_user_id: a.usuarioId,
      });
    } catch {
      /* informativo */
    }
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: a.companyId,
    sobreId: sobre.id,
    tipo: "rechazado",
    actor: "empresa",
    actorUserId: a.usuarioId,
    datos: { motivo: a.motivo },
  });
  if (sobre.contract_id) {
    try {
      await admin.from("events").insert({
        company_id: a.companyId,
        subject_type: "contract",
        subject_id: sobre.contract_id,
        kind: "contract.alta_remota_rechazada",
        payload: { sobre: sobre.codigo, motivo: a.motivo },
        actor_user_id: a.usuarioId,
      });
    } catch {
      /* informativo */
    }
  }
  await avisarComercial(admin, sobre, {
    kind: "firma_remota.alta_rechazada",
    title: "Alta rechazada",
    body: `La oficina ha rechazado el alta de ${sobre.signer_name ?? sobre.signer_email}: ${a.motivo}${sobre.lead_id ? ". El lead queda bloqueado." : ""}`,
  });
  return { ok: true };
}

async function avisarComercial(
  admin: Admin,
  sobre: SobreAlta,
  n: { kind: string; title: string; body: string },
): Promise<void> {
  if (!sobre.sent_by_user_id) return;
  // Prueba gratuita: sin contrato; el aviso apunta a la prueba (si ya existe) o al cliente.
  const sujeto = sobre.contract_id
    ? { subject_type: "contract", subject_id: sobre.contract_id }
    : sobre.free_trial_id
      ? { subject_type: "free_trial", subject_id: sobre.free_trial_id }
      : { subject_type: "customer", subject_id: sobre.customer_id };
  try {
    await admin.from("notifications").insert({
      company_id: sobre.company_id,
      recipient_user_id: sobre.sent_by_user_id,
      kind: n.kind,
      severity: "info",
      title: n.title,
      body: n.body.slice(0, 300),
      ...sujeto,
      action_url: "/asistente/a-distancia?ver=envios",
    });
  } catch {
    /* el aviso no bloquea */
  }
}

// ---------------------------------------------------------------------------
// Anular (comercial) y caducar (cron): contrato sin firmar cancelado y
// cliente «sin firmar» de este envío dado de baja (borrado lógico).
// ---------------------------------------------------------------------------
export async function deshacerAltaSinFirmar(admin: Admin, companyId: string, sobre: SobreAlta, motivo: string): Promise<void> {
  if (sobre.signed_at) return;
  const ahora = new Date().toISOString();
  if (sobre.contract_id) {
    await admin
      .from("contract_payments")
      .update({ status: "cancelled", notes: motivo })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", companyId)
      .eq("status", "pending");
    await admin
      .from("contracts")
      .update({ status: "cancelled", cancelled_at: ahora, cancellation_reason: motivo })
      .eq("id", sobre.contract_id)
      .eq("company_id", companyId)
      .is("signed_at", null);
    await admin
      .from("sepa_mandates")
      .update({ status: "cancelled", cancelled_at: ahora, cancellation_reason: motivo })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", companyId)
      .eq("status", "draft");
  }
  await admin
    .from("customers")
    .update({ deleted_at: ahora, deleted_reason: motivo })
    .eq("company_id", companyId)
    .eq("alta_remota_sobre_id", sobre.id)
    .eq("alta_remota_estado", "sin_firmar");
}

export async function limpiarAltaCaducada(admin: Admin, companyId: string, sobreId: string): Promise<void> {
  const sobre = await leerSobreAlta(admin, companyId, sobreId);
  if (!sobre) return; // no es un alta
  await deshacerAltaSinFirmar(admin, companyId, sobre, "Alta a distancia caducada sin firmar");
}

// ---------------------------------------------------------------------------
// Tras firmar y ANTES de decidir la oficina (Mario 2026-12-05): el comercial
// del envío (o admin/director; la acción lo comprueba) puede anular o
// corregir datos. El documento firmado NUNCA se toca.
// ---------------------------------------------------------------------------
export async function anularAltaFirmadaNucleo(
  admin: Admin,
  a: { companyId: string; sobre: SobreAlta; usuarioId: string; motivo: string },
): Promise<ResultadoDecision> {
  const sobre = a.sobre;
  if (!puedeTocarAltaFirmada(estadoDeSobreAlta(sobre))) {
    return { ok: false, error: "Solo se puede anular un alta firmada que la oficina aún no ha decidido." };
  }
  const ahora = new Date().toISOString();
  const { data: marcado, error } = await admin
    .from("contract_remote_signatures")
    .update({ cancelled_at: ahora, cancellation_reason: a.motivo, estado: "anulado", anulado_por: a.usuarioId })
    .eq("id", sobre.id)
    .eq("company_id", a.companyId)
    .not("signed_at", "is", null)
    .is("confirmado_at", null)
    .is("rechazado_at", null)
    .is("cancelled_at", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!(marcado ?? []).length) return { ok: false, error: "La oficina acaba de decidir esta alta o ya estaba anulada. Recarga la página." };

  const razon = `Alta a distancia anulada tras la firma: ${a.motivo}`;
  if (sobre.contract_id) {
    await admin
      .from("contract_payments")
      .update({ status: "cancelled", notes: razon })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", a.companyId)
      .eq("status", "pending");
    await admin
      .from("contracts")
      .update({
        status: "cancelled",
        cancelled_at: ahora,
        cancelled_by_user_id: a.usuarioId,
        cancellation_reason: razon,
        // [decide] La oficina no llegó a decidir; «rechazado» = no confirmado (el check no tiene «anulado»).
        confirmacion_estado: "rechazado",
      })
      .eq("id", sobre.contract_id)
      .eq("company_id", a.companyId);
    await admin
      .from("sepa_mandates")
      .update({ status: "cancelled", cancelled_at: ahora, cancelled_by: a.usuarioId, cancellation_reason: "Alta a distancia anulada" })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", a.companyId)
      .in("status", ["draft", "active"]);
  }
  // El cliente creado por ESTE envío se da de baja, como en la caducidad.
  await admin
    .from("customers")
    .update({ deleted_at: ahora, deleted_reason: razon })
    .eq("company_id", a.companyId)
    .eq("alta_remota_sobre_id", sobre.id)
    .in("alta_remota_estado", ["sin_firmar", "pendiente_confirmacion"]);

  await registrarEventoFirmaSeguro(admin, {
    companyId: a.companyId,
    sobreId: sobre.id,
    tipo: "anulado",
    actor: "empresa",
    actorUserId: a.usuarioId,
    datos: { motivo: a.motivo, tras_firma: true },
  });
  try {
    await admin.from("events").insert({
      company_id: a.companyId,
      subject_type: sobre.contract_id ? "contract" : "customer",
      subject_id: sobre.contract_id ?? sobre.customer_id,
      kind: "firma_remota.alta_anulada_tras_firma",
      payload: { sobre: sobre.codigo, motivo: a.motivo },
      actor_user_id: a.usuarioId,
    });
  } catch {
    /* informativo */
  }
  return { ok: true };
}

/** Lo que el comercial puede corregir: ficha creada por ESTE envío y su dirección de instalación. */
export async function leerDatosCorregibles(
  admin: Admin,
  sobre: SobreAlta,
): Promise<{ ok: true; datos: DatosCorregibles; direccionId: string } | { ok: false; error: string }> {
  if (!sobre.customer_id) return { ok: false, error: "Este envío no tiene cliente." };
  const { data: cu } = await admin
    .from("customers")
    .select("id, party_kind, first_name, last_name, legal_name, tax_id, phone_primary, alta_remota_sobre_id")
    .eq("id", sobre.customer_id)
    .eq("company_id", sobre.company_id)
    .maybeSingle();
  const c = cu as {
    party_kind: string;
    first_name: string | null;
    last_name: string | null;
    legal_name: string | null;
    tax_id: string | null;
    phone_primary: string | null;
    alta_remota_sobre_id: string | null;
  } | null;
  if (!c) return { ok: false, error: "Cliente no encontrado." };
  if (c.alta_remota_sobre_id !== sobre.id) {
    return { ok: false, error: "El cliente ya tenía ficha antes del envío: corrige sus datos desde su ficha cuando se confirme el alta." };
  }
  let q = admin
    .from("addresses")
    .select("id, street_type, street, street_number, floor, door, postal_code, city, province")
    .eq("company_id", sobre.company_id)
    .eq("customer_id", sobre.customer_id)
    .is("deleted_at", null);
  q = sobre.direccion_id ? q.eq("id", sobre.direccion_id) : q.eq("is_primary", true);
  const { data: dir } = await q.limit(1).maybeSingle();
  const d = dir as (Record<string, string | null> & { id: string }) | null;
  if (!d) return { ok: false, error: "No se encontró la dirección de instalación." };
  return {
    ok: true,
    direccionId: d.id,
    datos: {
      party_kind: c.party_kind === "company" ? "company" : "individual",
      first_name: c.first_name ?? "",
      last_name: c.last_name ?? "",
      legal_name: c.legal_name ?? "",
      tax_id: c.tax_id ?? "",
      phone: c.phone_primary ?? "",
      iban: "",
      direccion: {
        street_type: d.street_type ?? "calle",
        street: d.street ?? "",
        street_number: d.street_number ?? "",
        floor: d.floor ?? "",
        door: d.door ?? "",
        postal_code: d.postal_code ?? "",
        city: d.city ?? "",
        province: d.province ?? "",
      },
    },
  };
}

export type ResultadoCorreccion =
  | { ok: true; campos: CampoCorreccion[] }
  | {
      ok: false;
      error: string;
      /** Hay que volver a firmar: anular y enviar de nuevo (nada se aplica). */
      requiere_reenvio?: boolean;
      /** true = no se podía elegir (titular o mandato SEPA firmado). */
      obligatorio?: boolean;
      campos?: CampoCorreccion[];
    };

function textoDireccion(d: DatosCorregibles["direccion"]): string {
  return [`${d.street_type} ${d.street}`.trim(), d.street_number, d.floor, d.door, d.postal_code, d.city, d.province]
    .filter(Boolean)
    .join(", ");
}

function telefonoTapado(t: string): string {
  const cifras = t.replace(/\D/g, "");
  return cifras.length >= 3 ? `…${cifras.slice(-3)}` : "—";
}

/** ¿Hay un mandato SEPA YA FIRMADO (activo) para el contrato de este envío? */
async function hayMandatoFirmado(admin: Admin, sobre: SobreAlta): Promise<boolean> {
  if (!sobre.contract_id) return false;
  const { data } = await admin
    .from("sepa_mandates")
    .select("id")
    .eq("contract_id", sobre.contract_id)
    .eq("company_id", sobre.company_id)
    .eq("status", "active")
    .limit(1);
  return ((data ?? []) as unknown[]).length > 0;
}

/**
 * Corrige un alta FIRMADA sin decidir (Mario 2026-12-05). Todo se puede
 * corregir; quien corrige decide si el cliente tiene que volver a firmar
 * (`volverAFirmar`). Si cambia el titular, o el IBAN con el mandato SEPA ya
 * firmado, volver a firmar es OBLIGATORIO (`decidirCorreccion`). Volviendo a
 * firmar no se aplica nada aquí: se anula y se envía de nuevo. Sin volver a
 * firmar, se aplica, queda en la pista (antes y después; documento e IBAN
 * enmascarados) y como aviso para la oficina; el PDF firmado no cambia.
 */
export async function corregirAltaFirmadaNucleo(
  admin: Admin,
  a: { sobre: SobreAlta; usuarioId: string; usuarioNombre: string | null; propuesta: DatosCorregibles; volverAFirmar: boolean },
): Promise<ResultadoCorreccion> {
  const sobre = a.sobre;
  if (!puedeTocarAltaFirmada(estadoDeSobreAlta(sobre))) {
    return { ok: false, error: "Solo se puede corregir un alta firmada que la oficina aún no ha decidido." };
  }
  const actual = await leerDatosCorregibles(admin, sobre);
  if (!actual.ok) return actual;
  const campos = camposCorregidos(actual.datos, a.propuesta);
  const esPrueba = esAltaDePrueba(sobre);
  const decision = decidirCorreccion(campos, {
    elegidoVolverAFirmar: a.volverAFirmar === true,
    mandatoFirmado: campos.includes("iban") ? await hayMandatoFirmado(admin, sobre) : false,
    esPrueba,
  });
  if (!decision.ok) return decision;
  if (decision.volverAFirmar) {
    const obligatorio = decision.obligatorios.length > 0;
    return {
      ok: false,
      requiere_reenvio: true,
      obligatorio,
      campos: obligatorio ? decision.obligatorios : campos,
      error: obligatorio
        ? `${motivoVolverAFirmar(decision.obligatorios)} Anula este envío y mándale uno nuevo.`
        : "Has elegido que vuelva a firmar: anula este envío y mándale uno nuevo.",
    };
  }

  const { validateSpanishPhone, normalizeSpanishPhone, validateSpanishPostalCode, validateDNIorNIE, validateCIF, validateIBAN } =
    await import("@/shared/lib/validations/spanish");
  const p = a.propuesta;
  const empresa = actual.datos.party_kind === "company";
  const taxIdNuevo = p.tax_id.trim().toUpperCase().replace(/[\s-]/g, "");
  const ibanNuevo = p.iban.replace(/\s/g, "").toUpperCase();
  if (campos.includes("phone") && !validateSpanishPhone(p.phone)) return { ok: false, error: "El teléfono no es válido (9 cifras)." };
  if (campos.includes("direccion")) {
    const dd = p.direccion;
    if (dd.street.trim().length < 2) return { ok: false, error: "Escribe la calle." };
    if (!validateSpanishPostalCode(dd.postal_code)) return { ok: false, error: "El código postal son 5 cifras." };
    if (dd.city.trim().length < 2 || dd.province.trim().length < 2) return { ok: false, error: "Escribe población y provincia." };
  }
  if (campos.includes("tax_id")) {
    const valido = empresa ? validateCIF(taxIdNuevo) : validateDNIorNIE(taxIdNuevo);
    if (!valido) return { ok: false, error: empresa ? "El CIF no es válido." : "El DNI o NIE no es válido." };
    // El DNI/CIF repetido bloquea (regla de duplicados del proyecto).
    const { data: otros } = await admin
      .from("customers")
      .select("id")
      .eq("company_id", sobre.company_id)
      .eq("tax_id", taxIdNuevo)
      .neq("id", sobre.customer_id)
      .is("deleted_at", null)
      .limit(1);
    if (((otros ?? []) as unknown[]).length > 0) {
      return { ok: false, error: "Ya hay otro cliente con ese DNI/CIF: revísalo antes de corregir." };
    }
  }
  if (campos.includes("iban") && !validateIBAN(ibanNuevo)) return { ok: false, error: "El IBAN no es válido." };

  const companyId = sobre.company_id;
  if (campos.includes("phone") || campos.includes("tax_id")) {
    const { error } = await admin
      .from("customers")
      .update({
        ...(campos.includes("phone") ? { phone_primary: normalizeSpanishPhone(p.phone) ?? p.phone } : {}),
        ...(campos.includes("tax_id") ? { tax_id: taxIdNuevo } : {}),
      })
      .eq("id", sobre.customer_id)
      .eq("company_id", companyId)
      .eq("alta_remota_sobre_id", sobre.id);
    if (error) return { ok: false, error: `No se pudieron guardar los datos: ${error.message}` };
  }
  if (campos.includes("direccion")) {
    const dd = p.direccion;
    const { error } = await admin
      .from("addresses")
      .update({
        street_type: dd.street_type || "calle",
        street: dd.street.trim(),
        street_number: dd.street_number.trim() || null,
        floor: dd.floor.trim() || null,
        door: dd.door.trim() || null,
        postal_code: dd.postal_code.trim(),
        city: dd.city.trim(),
        province: dd.province.trim(),
      })
      .eq("id", actual.direccionId)
      .eq("company_id", companyId);
    if (error) return { ok: false, error: `No se pudo guardar la dirección: ${error.message}` };
  }

  // IBAN sin mandato firmado (si lo hubiera, decidirCorreccion ya obliga a
  // volver a firmar): la cuenta anterior de este alta se da de baja y se pone
  // la nueva, como cuando el cliente corrige sus datos; el mandato en
  // borrador, si existe, pasa a la cuenta nueva.
  let ibanAntes: string | null = null;
  const avisosExtra: AvisoAlta[] = [];
  if (campos.includes("iban")) {
    const { ibanEnmascarado } = await import("@/modules/asistente/paso-pago");
    const { data: cuentas } = await admin
      .from("customer_bank_accounts")
      .select("id, iban, account_holder_name, is_primary")
      .eq("customer_id", sobre.customer_id)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false })
      .limit(1);
    const previa = ((cuentas ?? []) as Array<{ id: string; iban: string | null; account_holder_name: string | null }>)[0] ?? null;
    ibanAntes = previa?.iban && previa.iban !== IBAN_PENDIENTE ? ibanEnmascarado(previa.iban) : null;
    await admin
      .from("customer_bank_accounts")
      .update({ deleted_at: new Date().toISOString(), is_primary: false })
      .eq("customer_id", sobre.customer_id)
      .eq("company_id", companyId)
      .is("deleted_at", null);
    const { error } = await admin.from("customer_bank_accounts").insert({
      company_id: companyId,
      customer_id: sobre.customer_id,
      account_holder_name: previa?.account_holder_name ?? null,
      iban: ibanNuevo,
      is_primary: true,
      is_validated: true,
      created_by: a.usuarioId,
    });
    if (error) return { ok: false, error: `No se pudo guardar el IBAN: ${error.message}` };
    if (sobre.contract_id) {
      await admin
        .from("sepa_mandates")
        .update({ debtor_iban: ibanNuevo })
        .eq("contract_id", sobre.contract_id)
        .eq("company_id", companyId)
        .eq("status", "draft");
      // Un contrato que quedó pendiente de datos por falta de IBAN (ES00) lo
      // revisa la oficina al confirmar: aquí solo se avisa.
      avisosExtra.push({
        tipo: "correccion",
        texto: "IBAN cambiado después de la firma sin volver a firmar: revisa la forma de pago antes de confirmar.",
        importante: true,
      });
    }
  }
  // Documento del mandato en borrador, si cambia el DNI/CIF.
  if (campos.includes("tax_id") && sobre.contract_id) {
    await admin
      .from("sepa_mandates")
      .update({ debtor_tax_id: taxIdNuevo })
      .eq("contract_id", sobre.contract_id)
      .eq("company_id", companyId)
      .eq("status", "draft");
  }

  const avisos = mezclarAvisos(leerAvisos(sobre.avisos), [
    { tipo: "correccion", texto: textoCorreccion(campos, a.usuarioNombre), importante: true },
    ...avisosExtra,
  ]);
  await admin.from("contract_remote_signatures").update({ avisos }).eq("id", sobre.id).eq("company_id", companyId);
  await registrarEventoFirmaSeguro(admin, {
    companyId,
    sobreId: sobre.id,
    tipo: "datos_corregidos",
    actor: "empresa",
    actorUserId: a.usuarioId,
    // Antes y después; teléfono, documento e IBAN enmascarados.
    datos: {
      campos,
      volver_a_firmar: false,
      ...(campos.includes("phone") ? { telefono: { antes: telefonoTapado(actual.datos.phone), despues: telefonoTapado(p.phone) } } : {}),
      ...(campos.includes("direccion")
        ? { direccion: { antes: textoDireccion(actual.datos.direccion), despues: textoDireccion(p.direccion) } }
        : {}),
      ...(campos.includes("tax_id")
        ? { documento: { antes: documentoTapado(actual.datos.tax_id), despues: documentoTapado(taxIdNuevo) } }
        : {}),
      ...(campos.includes("iban") ? { iban: { antes: ibanAntes, despues: await ibanTapado(ibanNuevo) } } : {}),
      documento_firmado_sin_cambios: true,
    },
  });
  try {
    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "customer",
      subject_id: sobre.customer_id,
      kind: "firma_remota.datos_corregidos",
      payload: { sobre: sobre.codigo, campos, volver_a_firmar: false },
      actor_user_id: a.usuarioId,
    });
  } catch {
    /* informativo */
  }
  return { ok: true, campos };
}

async function ibanTapado(iban: string): Promise<string> {
  const { ibanEnmascarado } = await import("@/modules/asistente/paso-pago");
  return ibanEnmascarado(iban);
}

function documentoTapado(doc: string): string {
  const v = (doc ?? "").trim().toUpperCase();
  return v.length >= 4 ? `${"*".repeat(v.length - 4)}${v.slice(-4)}` : v ? "****" : "—";
}
