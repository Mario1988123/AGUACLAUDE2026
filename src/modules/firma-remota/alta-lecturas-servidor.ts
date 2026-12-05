import "server-only";

import type { SessionClaims } from "@/shared/lib/auth/session";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  ETIQUETA_ESTADO_ALTA,
  estadoAlta,
  grupoDeEstado,
  leerAvisos,
  leerCondicionesPrueba,
  modalidadDeCondiciones,
  veTodasLasAltas,
  type AvisoAlta,
  type CondicionesAlta,
  type CondicionesPrueba,
  type ModalidadAlta,
  type EstadoAlta,
  type FiltroEnvios,
} from "./alta";
import { COLS_SOBRE_ALTA, leerCondiciones, leerPlantilla, type SobreAlta } from "./alta-servidor";
import { TIPO_EVENTO_LABEL } from "./textos";

/**
 * Lecturas del alta a distancia para las pantallas del CRM («Mis envíos» y
 * «Altas por confirmar»). Cliente admin + company_id de la sesión + alcance
 * por rol: el comercial ve solo lo que envió él; admin y director, todo.
 * Las listas usan fetchAllRows (crecen con el tiempo).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface EventoEnvio {
  tipo: string;
  etiqueta: string;
  ocurrido_at: string;
}

export interface EnvioAltaVista {
  id: string;
  codigo: string | null;
  estado: EstadoAlta;
  etiqueta: string;
  grupo: FiltroEnvios;
  signer_email: string;
  signer_name: string | null;
  sent_at: string;
  expires_at: string;
  signed_at: string | null;
  condiciones: CondicionesAlta | null;
  /** «alquiler» o «prueba» (prueba gratuita a distancia, sin contrato). */
  modalidad: ModalidadAlta;
  prueba: CondicionesPrueba | null;
  free_trial_id: string | null;
  contract_id: string | null;
  customer_id: string | null;
  lead_id: string | null;
  comercial: string | null;
  motivo_rechazo: string | null;
  /** Solo admin y director (los avisos pueden nombrar fichas de otros comerciales). */
  avisos: AvisoAlta[];
  eventos: EventoEnvio[];
}

const DIAS_HISTORIAL = 120;

async function nombresDeUsuarios(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unicos = [...new Set(ids.filter(Boolean))];
  if (unicos.length === 0) return out;
  const { data } = await admin.from("user_profiles").select("user_id, full_name").in("user_id", unicos);
  for (const p of (data ?? []) as Array<{ user_id: string; full_name: string | null }>) out.set(p.user_id, p.full_name ?? "");
  return out;
}

async function eventosDe(admin: Admin, companyId: string, ids: string[]): Promise<Map<string, EventoEnvio[]>> {
  const out = new Map<string, EventoEnvio[]>();
  const VISIBLES = new Set([
    "sobre_creado",
    "enlace_enviado",
    "reenviado",
    "enlace_abierto",
    "otp_validado",
    "datos_guardados",
    "firmado",
    "recordatorio",
    "anulado",
    "caducado",
    "confirmado",
    "rechazado",
    "conforme",
    "datos_corregidos",
    "prueba_creada",
  ]);
  for (let i = 0; i < ids.length; i += 150) {
    const tramo = ids.slice(i, i + 150);
    const filas = await fetchAllRows<{ sobre_id: string; tipo: string; ocurrido_at: string }>(
      (desde, hasta) =>
        admin
          .from("firma_eventos")
          .select("sobre_id, tipo, ocurrido_at")
          .eq("company_id", companyId)
          .in("sobre_id", tramo)
          .order("id", { ascending: true })
          .range(desde, hasta),
      { label: "alta-remota eventos" },
    );
    for (const e of filas) {
      if (!VISIBLES.has(e.tipo)) continue;
      const lista = out.get(e.sobre_id) ?? [];
      lista.push({ tipo: e.tipo, etiqueta: TIPO_EVENTO_LABEL[e.tipo] ?? e.tipo, ocurrido_at: e.ocurrido_at });
      out.set(e.sobre_id, lista);
    }
  }
  return out;
}

/** «Mis envíos»: los del comercial (o todos para admin/director), últimos 120 días. */
export async function listarEnviosAlta(admin: Admin, session: SessionClaims): Promise<EnvioAltaVista[]> {
  if (!session.company_id) return [];
  const companyId = session.company_id;
  const todos = veTodasLasAltas(session);
  const desde = new Date(Date.now() - DIAS_HISTORIAL * 86_400_000).toISOString();
  const filas = await fetchAllRows<SobreAlta>(
    (d, h) => {
      let q = admin
        .from("contract_remote_signatures")
        .select(COLS_SOBRE_ALTA)
        .eq("company_id", companyId)
        .eq("tipo", "alta")
        .gte("sent_at", desde)
        .order("sent_at", { ascending: false })
        .order("id");
      if (!todos) q = q.eq("sent_by_user_id", session.user_id);
      return q.range(d, h);
    },
    { label: "alta-remota mis envíos" },
  );
  const [nombres, eventos] = await Promise.all([
    nombresDeUsuarios(admin, filas.map((f) => f.sent_by_user_id ?? "")),
    eventosDe(
      admin,
      companyId,
      filas.map((f) => f.id),
    ),
  ]);
  const ahora = new Date();
  return filas.map((f) => {
    const estado = estadoAlta(f, ahora);
    return {
      id: f.id,
      codigo: f.codigo,
      estado,
      etiqueta: ETIQUETA_ESTADO_ALTA[estado],
      grupo: grupoDeEstado(estado),
      signer_email: f.signer_email,
      signer_name: f.signer_name,
      sent_at: f.sent_at,
      expires_at: f.expires_at,
      signed_at: f.signed_at,
      condiciones: leerCondiciones(f.condiciones_snapshot),
      modalidad: modalidadDeCondiciones(f.condiciones_snapshot),
      prueba: leerCondicionesPrueba(f.condiciones_snapshot),
      free_trial_id: f.free_trial_id,
      contract_id: f.contract_id,
      customer_id: f.customer_id,
      lead_id: f.lead_id,
      comercial: f.sent_by_user_id ? (nombres.get(f.sent_by_user_id) ?? null) : null,
      motivo_rechazo: f.motivo_rechazo,
      avisos: todos ? leerAvisos(f.avisos) : [],
      eventos: eventos.get(f.id) ?? [],
    };
  });
}

export interface AltaPorConfirmar extends EnvioAltaVista {
  cliente: {
    nombre: string;
    tipo: string;
    documento: string | null;
    telefono: string | null;
    email: string | null;
    direccion: string | null;
    iban_final: string | null;
    iban_pendiente: boolean;
  } | null;
  contrato: { referencia: string | null; estado: string; cuota_cents: number | null; meses: number | null } | null;
  firmante: { nombre: string | null; documento: string | null; cargo: string | null };
  evidencias: { ip: string | null; zona: string | null; geo: string; dispositivo: string | null };
  tiene_final: boolean;
  documento_final_sha256: string | null;
  pide_dni: boolean;
}

/** Bandeja «Altas por confirmar» (admin y director; la página lo comprueba). */
export async function listarAltasPorConfirmar(admin: Admin, session: SessionClaims): Promise<AltaPorConfirmar[]> {
  if (!session.company_id || !veTodasLasAltas(session)) return [];
  const companyId = session.company_id;
  const filas = await fetchAllRows<SobreAlta>(
    (d, h) =>
      admin
        .from("contract_remote_signatures")
        .select(COLS_SOBRE_ALTA)
        .eq("company_id", companyId)
        .eq("tipo", "alta")
        .not("signed_at", "is", null)
        .is("confirmado_at", null)
        .is("rechazado_at", null)
        .is("cancelled_at", null)
        .order("signed_at", { ascending: true })
        .order("id")
        .range(d, h),
    { label: "alta-remota por confirmar" },
  );
  if (filas.length === 0) return [];
  const idsCliente = filas.map((f) => f.customer_id).filter((x): x is string => !!x);
  const idsContrato = filas.map((f) => f.contract_id).filter((x): x is string => !!x);
  const idsDireccion = filas.map((f) => f.direccion_id).filter((x): x is string => !!x);
  const [nombres, eventos, clientes, direcciones, cuentas, contratos, direccionesPrueba] = await Promise.all([
    nombresDeUsuarios(admin, filas.map((f) => f.sent_by_user_id ?? "")),
    eventosDe(
      admin,
      companyId,
      filas.map((f) => f.id),
    ),
    admin
      .from("customers")
      .select("id, party_kind, legal_name, first_name, last_name, tax_id, phone_primary, email")
      .eq("company_id", companyId)
      .in("id", idsCliente.length ? idsCliente : ["00000000-0000-0000-0000-000000000000"]),
    admin
      .from("addresses")
      .select("customer_id, street_type, street, street_number, floor, door, postal_code, city, province")
      .eq("company_id", companyId)
      .eq("is_primary", true)
      .is("deleted_at", null)
      .in("customer_id", idsCliente.length ? idsCliente : ["00000000-0000-0000-0000-000000000000"]),
    admin
      .from("customer_bank_accounts")
      .select("customer_id, iban, is_validated, is_primary")
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .in("customer_id", idsCliente.length ? idsCliente : ["00000000-0000-0000-0000-000000000000"]),
    admin
      .from("contracts")
      .select("id, reference_code, status, monthly_cents, duration_months")
      .eq("company_id", companyId)
      .in("id", idsContrato.length ? idsContrato : ["00000000-0000-0000-0000-000000000000"]),
    admin
      .from("addresses")
      .select("id, street_type, street, street_number, floor, door, postal_code, city, province")
      .eq("company_id", companyId)
      .in("id", idsDireccion.length ? idsDireccion : ["00000000-0000-0000-0000-000000000000"]),
  ]);
  type Cli = {
    id: string;
    party_kind: string;
    legal_name: string | null;
    first_name: string | null;
    last_name: string | null;
    tax_id: string | null;
    phone_primary: string | null;
    email: string | null;
  };
  const cli = new Map(((clientes.data ?? []) as Cli[]).map((c) => [c.id, c]));
  const dir = new Map<string, string>();
  for (const a of (direcciones.data ?? []) as Array<Record<string, string | null>>) {
    dir.set(
      a.customer_id!,
      [`${a.street_type ?? ""} ${a.street ?? ""}`.trim(), a.street_number, a.floor, a.door, a.postal_code, a.city, a.province]
        .filter(Boolean)
        .join(", "),
    );
  }
  const dirPorId = new Map<string, string>();
  for (const a of (direccionesPrueba.data ?? []) as Array<Record<string, string | null>>) {
    dirPorId.set(
      a.id!,
      [`${a.street_type ?? ""} ${a.street ?? ""}`.trim(), a.street_number, a.floor, a.door, a.postal_code, a.city, a.province]
        .filter(Boolean)
        .join(", "),
    );
  }
  const cuenta = new Map<string, { iban: string; is_validated: boolean }>();
  for (const b of (cuentas.data ?? []) as Array<{ customer_id: string; iban: string; is_validated: boolean; is_primary: boolean }>) {
    if (!cuenta.has(b.customer_id) || b.is_primary) cuenta.set(b.customer_id, b);
  }
  const con = new Map(
    ((contratos.data ?? []) as Array<{ id: string; reference_code: string | null; status: string; monthly_cents: number | null; duration_months: number | null }>).map(
      (c) => [c.id, c],
    ),
  );
  const ahora = new Date();
  return filas.map((f) => {
    const estado = estadoAlta(f, ahora);
    const c = f.customer_id ? cli.get(f.customer_id) : undefined;
    const dirPrueba = f.direccion_id ? dirPorId.get(f.direccion_id) : undefined;
    const b = f.customer_id ? cuenta.get(f.customer_id) : undefined;
    const ct = f.contract_id ? con.get(f.contract_id) : undefined;
    const geo =
      f.geo_estado === "obtenida"
        ? "Obtenida (ver certificado)"
        : f.geo_estado
          ? `No disponible: ${f.geo_motivo ?? f.geo_estado}`
          : "—";
    return {
      id: f.id,
      codigo: f.codigo,
      estado,
      etiqueta: ETIQUETA_ESTADO_ALTA[estado],
      grupo: grupoDeEstado(estado),
      signer_email: f.signer_email,
      signer_name: f.signer_name,
      sent_at: f.sent_at,
      expires_at: f.expires_at,
      signed_at: f.signed_at,
      condiciones: leerCondiciones(f.condiciones_snapshot),
      modalidad: modalidadDeCondiciones(f.condiciones_snapshot),
      prueba: leerCondicionesPrueba(f.condiciones_snapshot),
      free_trial_id: f.free_trial_id,
      contract_id: f.contract_id,
      customer_id: f.customer_id,
      lead_id: f.lead_id,
      comercial: f.sent_by_user_id ? (nombres.get(f.sent_by_user_id) ?? null) : null,
      motivo_rechazo: f.motivo_rechazo,
      avisos: leerAvisos(f.avisos),
      eventos: eventos.get(f.id) ?? [],
      cliente: c
        ? {
            nombre: c.party_kind === "company" ? (c.legal_name ?? "") : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim(),
            tipo: c.party_kind === "company" ? "Empresa" : "Particular",
            documento: c.tax_id,
            telefono: c.phone_primary,
            email: c.email,
            direccion: dirPrueba ?? dir.get(c.id) ?? null,
            iban_final: b && !/^ES00/.test(b.iban) ? b.iban.replace(/\s/g, "").slice(-4) : null,
            iban_pendiente: !b || /^ES00/.test(b.iban) || !b.is_validated,
          }
        : null,
      contrato: ct
        ? { referencia: ct.reference_code, estado: ct.status, cuota_cents: ct.monthly_cents, meses: ct.duration_months }
        : null,
      firmante: {
        nombre: f.firmante?.nombre ?? f.signer_name,
        documento: f.firmante?.documento ?? null,
        cargo: f.firmante?.cargo ?? null,
      },
      evidencias: {
        ip: f.signer_ip,
        zona: [f.ip_ciudad, f.ip_pais].filter(Boolean).join(", ") || null,
        geo,
        dispositivo: f.dispositivo
          ? [f.dispositivo.tipo, f.dispositivo.sistema, f.dispositivo.navegador].filter(Boolean).join(" · ")
          : null,
      },
      tiene_final: !!f.documento_final_id,
      documento_final_sha256: f.documento_final_sha256,
      pide_dni: leerPlantilla(f.plantilla).requiere_dni,
    };
  });
}

/** Número de altas firmadas pendientes de confirmar (aviso en Contratos). */
export async function contarAltasPorConfirmar(admin: Admin, companyId: string): Promise<number> {
  const { count } = await admin
    .from("contract_remote_signatures")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .eq("tipo", "alta")
    .not("signed_at", "is", null)
    .is("confirmado_at", null)
    .is("rechazado_at", null)
    .is("cancelled_at", null);
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// Prueba gratuita a distancia: equipos que se pueden elegir y condiciones
// ---------------------------------------------------------------------------
export interface DatosEnvioPrueba {
  productos: Array<{ id: string; nombre: string; categoria: string | null; foto: string | null }>;
  hayMarcados: boolean;
  duracionDias: number;
}

/**
 * Lo mismo que carga el paso «Equipos» de la prueba del asistente
 * (asistente/paso-prueba-servidor.ts): productos activos de la empresa
 * filtrados por la marca «Disponible en prueba gratuita» y la duración de la
 * configuración. Paginado (crece con el catálogo).
 */
export async function leerDatosEnvioPrueba(admin: Admin, companyId: string): Promise<DatosEnvioPrueba> {
  const { ROL_PRUEBA_GRATUITA, productosParaPrueba } = await import("@/modules/free-trials/productos-prueba");
  const { getFreeTrialsConfigParaAlta } = await import("@/modules/config/free-trials/actions");
  const { DEFAULT_FREE_TRIAL_DURATION_DAYS } = await import("@/modules/config/free-trials/defaults");
  type FilaProducto = { id: string; name: string; main_image_url: string | null; category_id: string | null };
  const [productos, marcadosRes, config] = await Promise.all([
    fetchAllRows<FilaProducto>(
      (d, h) =>
        admin
          .from("products")
          .select("id, name, main_image_url, category_id")
          .eq("company_id", companyId)
          .eq("is_active", true)
          .is("deleted_at", null)
          .order("name")
          .order("id")
          .range(d, h),
      { label: "alta-remota prueba productos" },
    ),
    fetchAllRows<{ id: string }>(
      (d, h) =>
        admin
          .from("products")
          .select("id")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .contains("roles", [ROL_PRUEBA_GRATUITA])
          .order("id")
          .range(d, h),
      { label: "alta-remota prueba marcados" },
    ),
    getFreeTrialsConfigParaAlta().catch(() => ({ duration_days: DEFAULT_FREE_TRIAL_DURATION_DAYS })),
  ]);
  const { productos: dePrueba, hayMarcados } = productosParaPrueba(productos, new Set(marcadosRes.map((r) => r.id)));
  const idsCat = [...new Set(dePrueba.map((p) => p.category_id).filter((x): x is string => !!x))];
  const cats = new Map<string, string>();
  for (let i = 0; i < idsCat.length; i += 200) {
    const { data } = await admin
      .from("product_categories")
      .select("id, name")
      .eq("company_id", companyId)
      .in("id", idsCat.slice(i, i + 200));
    for (const c of (data ?? []) as Array<{ id: string; name: string }>) cats.set(c.id, c.name);
  }
  return {
    productos: dePrueba.map((p) => ({
      id: p.id,
      nombre: p.name,
      categoria: (p.category_id && cats.get(p.category_id)) || null,
      foto: p.main_image_url ?? null,
    })),
    hayMarcados,
    duracionDias: config.duration_days,
  };
}
