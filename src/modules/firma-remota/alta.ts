/**
 * Alta a distancia (fases 4, 5 y 6 de docs/DISENO_FIRMA_REMOTA.md): lógica
 * PURA, sin base de datos ni Next, para poder probarla con vitest.
 *
 * Aquí viven: qué modalidades admite el flujo (solo alquiler), la validación
 * de «Tus datos», la clasificación de duplicados (§5.5 y la regla del
 * proyecto), los estados del sobre de alta y qué efectos se lanzan al firmar
 * y al confirmar (Mario 2026-12-05: al CONFIRMAR LA OFICINA, no al firmar).
 */
import type { DedupeMatch } from "@/shared/lib/dedupe/tipos";
import { isBlockingDuplicate } from "@/shared/lib/dedupe/rules";
import {
  isPlaceholderTaxId,
  normalizeSpanishPhone,
  validateCIF,
  validateDNIorNIE,
  validateIBAN,
  validateSpanishPhone,
  validateSpanishPostalCode,
} from "@/shared/lib/validations/spanish";

export const MODULO_ALTA_REMOTA = "firma_remota_alta";

// ---------------------------------------------------------------------------
// Modalidad (Mario 2026-12-05, P4/P5): la firma a distancia es SOLO para
// alquileres y pruebas gratuitas; el renting con financiera va por la
// financiera. [decide] En el alta a distancia, de momento solo ALQUILER: la
// prueba gratuita del CRM no se firma con un contrato al venderla (sus
// condiciones las firma el instalador al instalar), así que no hay contrato
// que mandar. Queda como pregunta para Mario.
// ---------------------------------------------------------------------------
export const PLANES_ALTA_REMOTA = ["rental"] as const;

// Mario 2026-12-05 (segunda tanda): el comercial TAMBIÉN puede enviar a
// distancia una PRUEBA GRATUITA. El cliente no firma contrato: rellena sus
// datos y marca que está CONFORME con las condiciones de la prueba (con las
// mismas evidencias). La prueba se crea al confirmar la oficina.
export type ModalidadAlta = "alquiler" | "prueba";

export function planAltaPermitido(plan: string | null | undefined): { ok: true } | { ok: false; motivo: string } {
  if (plan === "rental") return { ok: true };
  if (plan === "renting") {
    return { ok: false, motivo: "El renting con financiera se firma en el sistema de la financiera, no a distancia." };
  }
  return { ok: false, motivo: "El alta a distancia es solo para alquileres." };
}

// ---------------------------------------------------------------------------
// Roles (§7.5 y P8): comercial envía y ve lo suyo; admin y director lo ven
// todo y son los únicos que confirman o rechazan.
// ---------------------------------------------------------------------------
export interface RolesSesion {
  roles: readonly string[];
  is_superadmin: boolean;
}

export function puedeEnviarAlta(s: RolesSesion): boolean {
  return (
    s.is_superadmin ||
    s.roles.includes("company_admin") ||
    s.roles.includes("commercial_director") ||
    s.roles.includes("sales_rep")
  );
}

export function veTodasLasAltas(s: RolesSesion): boolean {
  return s.is_superadmin || s.roles.includes("company_admin") || s.roles.includes("commercial_director");
}

/** Confirman o rechazan admin y director comercial (P8). El comercial NO. */
export function puedeConfirmarAlta(s: RolesSesion): boolean {
  return veTodasLasAltas(s);
}

// ---------------------------------------------------------------------------
// Lo que elige el comercial (se guarda en condiciones_snapshot)
// ---------------------------------------------------------------------------
export interface LineaCondiciones {
  nombre: string;
  cantidad: number;
  cuota_cents: number;
}

export interface CondicionesAlta {
  proposal_id: string;
  propuesta_ref: string | null;
  plan: "rental";
  meses: number | null;
  lineas: LineaCondiciones[];
  cuota_total_cents: number;
  forma_pago: "direct_debit" | "transfer";
  /** Elección del comercial: 1.ª cuota del mes siguiente si el inicio no es día 1. */
  primera_cuota_mes_siguiente: boolean;
  nombre_previsto: string | null;
  telefono_previsto: string | null;
  party_kind_previsto: "individual" | "company" | null;
}

/** Lo que elige el comercial en una PRUEBA GRATUITA a distancia (condiciones_snapshot). */
export interface LineaPrueba {
  product_id: string;
  nombre: string;
  cantidad: number;
}

export interface CondicionesPrueba {
  plan: "free_trial";
  lineas: LineaPrueba[];
  duracion_dias: number;
  /** Texto de condiciones de la empresa CONGELADO al enviar (es lo que acepta el cliente). */
  condiciones_texto: string;
  /** Días y horas en que se le puede instalar (ver free-trials/disponibilidad.ts). */
  disponibilidad: unknown;
  notas: string | null;
  nombre_previsto: string | null;
  telefono_previsto: string | null;
  party_kind_previsto: "individual" | "company" | null;
}

export function esCondicionesPrueba(v: unknown): boolean {
  return !!v && typeof v === "object" && (v as { plan?: unknown }).plan === "free_trial";
}

/** Lee las condiciones de una prueba a distancia; null si el sobre no es de prueba o están mal. */
export function leerCondicionesPrueba(v: unknown): CondicionesPrueba | null {
  if (!esCondicionesPrueba(v)) return null;
  const c = v as Record<string, unknown>;
  const lineas = (Array.isArray(c.lineas) ? c.lineas : [])
    .map((l) => l as Record<string, unknown>)
    .filter((l) => typeof l.product_id === "string" && typeof l.nombre === "string")
    .map((l) => ({
      product_id: l.product_id as string,
      nombre: l.nombre as string,
      cantidad: Math.max(1, Math.floor(Number(l.cantidad) || 1)),
    }));
  const dias = Math.floor(Number(c.duracion_dias));
  if (lineas.length === 0 || !Number.isFinite(dias) || dias < 1) return null;
  const pk = c.party_kind_previsto;
  return {
    plan: "free_trial",
    lineas,
    duracion_dias: dias,
    condiciones_texto: typeof c.condiciones_texto === "string" ? c.condiciones_texto : "",
    disponibilidad: c.disponibilidad ?? null,
    notas: typeof c.notas === "string" && c.notas.trim() ? c.notas.trim() : null,
    nombre_previsto: typeof c.nombre_previsto === "string" ? c.nombre_previsto : null,
    telefono_previsto: typeof c.telefono_previsto === "string" ? c.telefono_previsto : null,
    party_kind_previsto: pk === "individual" || pk === "company" ? pk : null,
  };
}

export function modalidadDeCondiciones(v: unknown): ModalidadAlta {
  return esCondicionesPrueba(v) ? "prueba" : "alquiler";
}

export const FORMAS_PAGO_ALTA = [
  { valor: "direct_debit", etiqueta: "Domiciliación bancaria", detalle: "El cliente pondrá su IBAN y firmará el mandato." },
  { valor: "transfer", etiqueta: "Transferencia", detalle: "El cliente transfiere cada mes." },
] as const;

export type FormaPagoAlta = (typeof FORMAS_PAGO_ALTA)[number]["valor"];

export function esFormaPagoAlta(v: unknown): v is FormaPagoAlta {
  return v === "direct_debit" || v === "transfer";
}

// ---------------------------------------------------------------------------
// «Tus datos» (lo que rellena el cliente)
// ---------------------------------------------------------------------------
export const TIPOS_VIA = [
  "calle", "avenida", "plaza", "camino", "carretera", "urbanizacion",
  "paseo", "ronda", "travesia", "glorieta", "poligono", "via", "otra",
] as const;

export interface DireccionAlta {
  street_type: string;
  street: string;
  street_number: string;
  floor: string;
  door: string;
  postal_code: string;
  city: string;
  province: string;
}

export interface DatosAltaEntrada {
  party_kind: "individual" | "company";
  first_name: string;
  last_name: string;
  legal_name: string;
  tax_id: string;
  /** Empresa: quien firma. */
  firmante_nombre: string;
  firmante_dni: string;
  firmante_cargo: string;
  poder_suficiente: boolean;
  phone: string;
  direccion: DireccionAlta;
  iban: string;
  titular_iban: string;
}

export interface DatosAltaValidos extends DatosAltaEntrada {
  /** Teléfono en +34XXXXXXXXX. */
  phone_normalizado: string;
  /** IBAN sin espacios en mayúsculas; vacío si no se dio. */
  iban_normalizado: string;
}

export type CampoAlta =
  | "party_kind"
  | "first_name"
  | "last_name"
  | "legal_name"
  | "tax_id"
  | "firmante_nombre"
  | "firmante_dni"
  | "firmante_cargo"
  | "poder_suficiente"
  | "phone"
  | "street"
  | "postal_code"
  | "city"
  | "province"
  | "iban"
  | "titular_iban";

export type ErrorAlta = { campo: CampoAlta; texto: string };

const txt = (v: unknown, max = 160): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Convierte lo que llega del navegador en un objeto con todos los campos como texto. */
export function leerDatosAlta(entrada: unknown): DatosAltaEntrada {
  const e = (entrada ?? {}) as Record<string, unknown>;
  const d = (e.direccion ?? {}) as Record<string, unknown>;
  const via = txt(d.street_type, 20).toLowerCase();
  return {
    party_kind: e.party_kind === "company" ? "company" : "individual",
    first_name: txt(e.first_name, 80),
    last_name: txt(e.last_name, 120),
    legal_name: txt(e.legal_name, 200),
    tax_id: txt(e.tax_id, 20).toUpperCase().replace(/[\s.-]/g, ""),
    firmante_nombre: txt(e.firmante_nombre, 160),
    firmante_dni: txt(e.firmante_dni, 20).toUpperCase().replace(/[\s.-]/g, ""),
    firmante_cargo: txt(e.firmante_cargo, 80),
    poder_suficiente: e.poder_suficiente === true,
    phone: txt(e.phone, 30),
    direccion: {
      street_type: (TIPOS_VIA as readonly string[]).includes(via) ? via : "calle",
      street: txt(d.street, 160),
      street_number: txt(d.street_number, 20),
      floor: txt(d.floor, 20),
      door: txt(d.door, 20),
      postal_code: txt(d.postal_code, 10),
      city: txt(d.city, 80),
      province: txt(d.province, 80),
    },
    iban: txt(e.iban, 40).toUpperCase().replace(/[\s.-]/g, ""),
    titular_iban: txt(e.titular_iban, 160),
  };
}

/**
 * Valida «Tus datos». Lo que exige es lo mismo que la firma presencial de un
 * alquiler (dirección de instalación, IBAN si se domicilia, forma de pago) y
 * además documento válido, porque aquí no hay comercial delante.
 */
export function validarDatosAlta(
  d: DatosAltaEntrada,
  /** formaPago null = prueba gratuita: no hay cuotas ni cuenta bancaria (se ignora el IBAN). */
  opciones: { formaPago: FormaPagoAlta | null },
): { ok: true; datos: DatosAltaValidos } | { ok: false; errores: ErrorAlta[] } {
  const errores: ErrorAlta[] = [];
  const empresa = d.party_kind === "company";

  if (empresa) {
    if (d.legal_name.length < 2) errores.push({ campo: "legal_name", texto: "Escribe la razón social." });
    // CIF o, si es autónomo, su DNI/NIE.
    const docOk = validateCIF(d.tax_id) || validateDNIorNIE(d.tax_id).valid;
    if (!d.tax_id) errores.push({ campo: "tax_id", texto: "Escribe el CIF de la empresa." });
    else if (!docOk || isPlaceholderTaxId(d.tax_id)) errores.push({ campo: "tax_id", texto: "El CIF no es válido." });
    if (d.firmante_nombre.length < 3) errores.push({ campo: "firmante_nombre", texto: "Escribe el nombre de quien firma." });
    const dniF = validateDNIorNIE(d.firmante_dni);
    if (!d.firmante_dni) errores.push({ campo: "firmante_dni", texto: "Escribe el DNI o NIE de quien firma." });
    else if (!dniF.valid || isPlaceholderTaxId(d.firmante_dni)) {
      errores.push({
        campo: "firmante_dni",
        texto: dniF.expectedLetter ? `El DNI no es válido: la letra debería ser ${dniF.expectedLetter}.` : "El DNI o NIE no es válido.",
      });
    }
    if (d.firmante_cargo.length < 2) errores.push({ campo: "firmante_cargo", texto: "Escribe tu cargo en la empresa." });
    if (!d.poder_suficiente) {
      errores.push({ campo: "poder_suficiente", texto: "Marca que tienes poder para contratar en nombre de la empresa." });
    }
  } else {
    if (d.first_name.length < 2) errores.push({ campo: "first_name", texto: "Escribe tu nombre." });
    if (d.last_name.length < 2) errores.push({ campo: "last_name", texto: "Escribe tus apellidos." });
    const dni = validateDNIorNIE(d.tax_id);
    if (!d.tax_id) errores.push({ campo: "tax_id", texto: "Escribe tu DNI o NIE." });
    else if (!dni.valid || isPlaceholderTaxId(d.tax_id)) {
      errores.push({
        campo: "tax_id",
        texto: dni.expectedLetter ? `El DNI no es válido: la letra debería ser ${dni.expectedLetter}.` : "El DNI o NIE no es válido.",
      });
    }
  }

  if (!validateSpanishPhone(d.phone)) errores.push({ campo: "phone", texto: "Escribe un teléfono español de 9 cifras." });

  const dir = d.direccion;
  if (dir.street.length < 2) errores.push({ campo: "street", texto: "Escribe la calle de la instalación." });
  if (!validateSpanishPostalCode(dir.postal_code)) errores.push({ campo: "postal_code", texto: "El código postal son 5 cifras." });
  if (dir.city.length < 2) errores.push({ campo: "city", texto: "Escribe la población." });
  if (dir.province.length < 2) errores.push({ campo: "province", texto: "Escribe la provincia." });

  if (opciones.formaPago === "direct_debit") {
    if (!d.iban) errores.push({ campo: "iban", texto: "Escribe el IBAN de la cuenta donde se cargarán los recibos." });
    else if (!validateIBAN(d.iban) || /^ES00/.test(d.iban)) errores.push({ campo: "iban", texto: "El IBAN no es válido. Revísalo." });
    if (d.titular_iban.length < 3) errores.push({ campo: "titular_iban", texto: "Escribe el titular de la cuenta." });
  } else if (opciones.formaPago === "transfer" && d.iban && !validateIBAN(d.iban)) {
    errores.push({ campo: "iban", texto: "El IBAN no es válido. Revísalo o déjalo vacío." });
  }

  if (errores.length > 0) return { ok: false, errores };
  const sinCuenta = opciones.formaPago === null;
  return {
    ok: true,
    datos: {
      ...d,
      ...(sinCuenta ? { iban: "", titular_iban: "" } : {}),
      phone_normalizado: normalizeSpanishPhone(d.phone) ?? d.phone,
      iban_normalizado: sinCuenta ? "" : d.iban,
    },
  };
}

export function nombreDeDatos(d: Pick<DatosAltaEntrada, "party_kind" | "first_name" | "last_name" | "legal_name">): string {
  return d.party_kind === "company" ? d.legal_name : `${d.first_name} ${d.last_name}`.trim();
}

/** Nombre de quien firma: el titular (persona) o el representante (empresa). */
export function firmanteDeDatos(d: DatosAltaEntrada): { nombre: string; documento: string; cargo: string | null } {
  if (d.party_kind === "company") {
    return { nombre: d.firmante_nombre, documento: d.firmante_dni, cargo: d.firmante_cargo || null };
  }
  return { nombre: `${d.first_name} ${d.last_name}`.trim(), documento: d.tax_id, cargo: null };
}

// ---------------------------------------------------------------------------
// Duplicados (§5.5 + regla del proyecto + tarea de Mario 2026-12-05)
// ---------------------------------------------------------------------------
export type TipoAviso =
  | "ficha_existente"
  | "duplicado_dni_cliente"
  | "duplicado_dni_lead_otro"
  | "duplicado_dni_lead_propio"
  | "duplicado_contacto"
  | "ubicacion"
  | "iban_pendiente"
  | "mandato_sin_acreedor"
  /** El comercial corrigió datos después de la firma (no se borra al recalcular). */
  | "correccion";

export interface AvisoAlta {
  tipo: TipoAviso;
  texto: string;
  /** Importante = se destaca en la bandeja de la oficina. */
  importante: boolean;
  /** Ficha relacionada (solo para la oficina; nunca se enseña al firmante). */
  ficha?: { entidad: "lead" | "customer"; id: string } | null;
}

export interface ResultadoDuplicados {
  /** Cliente existente que se usa (mismo DNI/CIF y mismo correo verificado). */
  usarClienteId: string | null;
  avisos: AvisoAlta[];
}

/**
 * Decide qué hacer con las coincidencias. NUNCA bloquea la firma (Mario
 * 2026-12-05: si el DNI/CIF coincide, se deja firmar, se marca y decide la
 * oficina). Principio de seguridad §5.5: el firmante solo ha demostrado tener
 * un correo, así que solo se reutiliza una ficha si ese correo es el suyo.
 *
 *  · DNI/CIF de un CLIENTE con el MISMO correo verificado → se usa esa ficha
 *    (no se sobrescribe nada; dirección e IBAN se añaden).
 *  · DNI/CIF de un CLIENTE con otro correo → cliente nuevo + aviso importante.
 *  · DNI/CIF de un LEAD de otro comercial → aviso importante (decide la oficina
 *    de quién es la venta, P8). De un lead propio → aviso informativo.
 *  · Solo correo o teléfono → aviso; importante solo si con la regla persona ↔
 *    empresa sería un duplicado que bloquea (mismo tipo de titular).
 *
 * `matches` ya llega sin el lead mínimo del propio envío.
 */
export function clasificarDuplicados(
  matches: readonly DedupeMatch[],
  ctx: {
    emailVerificado: string;
    emailsClientes: ReadonlyMap<string, string | null>;
    partyKind: "individual" | "company";
    comercialId: string | null;
  },
): ResultadoDuplicados {
  const avisos: AvisoAlta[] = [];
  const email = ctx.emailVerificado.trim().toLowerCase();
  let usarClienteId: string | null = null;
  const vistos = new Set<string>();

  const porDni = matches.filter((m) => m.field === "tax_id");
  for (const m of porDni) {
    if (m.entity === "customer") {
      const suCorreo = (ctx.emailsClientes.get(m.id) ?? "").trim().toLowerCase();
      if (!usarClienteId && suCorreo && suCorreo === email) {
        usarClienteId = m.id;
        avisos.push({
          tipo: "ficha_existente",
          texto: `Ya era cliente («${m.display_name}», mismo DNI/CIF y mismo correo): se ha usado su ficha sin cambiar sus datos.`,
          importante: false,
          ficha: { entidad: "customer", id: m.id },
        });
      } else {
        avisos.push({
          tipo: "duplicado_dni_cliente",
          texto: `El DNI/CIF ya es de otro cliente («${m.display_name}») con otro correo. Revisa si es la misma persona antes de confirmar.`,
          importante: true,
          ficha: { entidad: "customer", id: m.id },
        });
      }
    } else if (m.assigned_user_id && ctx.comercialId && m.assigned_user_id !== ctx.comercialId) {
      avisos.push({
        tipo: "duplicado_dni_lead_otro",
        texto: `El DNI/CIF coincide con un lead de otro comercial${m.assigned_user_name ? ` (${m.assigned_user_name})` : ""}: «${m.display_name}». Decide de quién es la venta.`,
        importante: true,
        ficha: { entidad: "lead", id: m.id },
      });
    } else {
      avisos.push({
        tipo: "duplicado_dni_lead_propio",
        texto: `El DNI/CIF coincide con un lead${m.assigned_user_id ? " del mismo comercial" : " sin comercial"}: «${m.display_name}».`,
        importante: !m.assigned_user_id,
        ficha: { entidad: "lead", id: m.id },
      });
    }
    vistos.add(`${m.entity}:${m.id}`);
  }

  for (const m of matches) {
    if (m.field === "tax_id") continue;
    const clave = `${m.entity}:${m.id}`;
    if (vistos.has(clave)) continue;
    if (m.entity === "customer" && m.id === usarClienteId) continue;
    vistos.add(clave);
    const que = m.field === "email" ? "correo" : "teléfono";
    avisos.push({
      tipo: "duplicado_contacto",
      texto: `El ${que} ya está en ${m.entity === "lead" ? "el lead" : "el cliente"} «${m.display_name}»${
        m.party_kind !== ctx.partyKind ? " (de otro tipo de titular: persona ↔ empresa)" : ""
      }.`,
      importante: isBlockingDuplicate(m, ctx.partyKind),
      ficha: { entidad: m.entity, id: m.id },
    });
  }

  return { usarClienteId, avisos };
}

/** Mezcla avisos sin repetir (mismo tipo y misma ficha o mismo texto). */
export function mezclarAvisos(actuales: readonly AvisoAlta[], nuevos: readonly AvisoAlta[]): AvisoAlta[] {
  const out: AvisoAlta[] = [];
  const claves = new Set<string>();
  for (const a of [...actuales, ...nuevos]) {
    const k = `${a.tipo}|${a.ficha?.entidad ?? ""}|${a.ficha?.id ?? a.texto}`;
    if (claves.has(k)) continue;
    claves.add(k);
    out.push(a);
  }
  return out;
}

/** Avisos que se recalculan al guardar los datos: se quitan los de duplicados anteriores. */
export function sinAvisosDeDatos(avisos: readonly AvisoAlta[]): AvisoAlta[] {
  const DE_DATOS: TipoAviso[] = [
    "ficha_existente",
    "duplicado_dni_cliente",
    "duplicado_dni_lead_otro",
    "duplicado_dni_lead_propio",
    "duplicado_contacto",
    "iban_pendiente",
    "mandato_sin_acreedor",
  ];
  return avisos.filter((a) => !DE_DATOS.includes(a.tipo));
}

export function leerAvisos(v: unknown): AvisoAlta[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (a): a is AvisoAlta =>
      !!a && typeof a === "object" && typeof (a as AvisoAlta).tipo === "string" && typeof (a as AvisoAlta).texto === "string",
  );
}

// ---------------------------------------------------------------------------
// Estados del sobre de alta (§5.4)
//
//   borrador → enviado → abierto → verificado → datos_completos → firmado
//        → confirmado | rechazado      (y caducado / anulado antes de firmar)
// ---------------------------------------------------------------------------
export type EstadoAlta =
  | "borrador"
  | "enviado"
  | "abierto"
  | "verificado"
  | "datos_completos"
  | "firmado"
  | "confirmado"
  | "rechazado"
  | "caducado"
  | "anulado";

export interface SobreAltaEstado {
  estado: string | null;
  signed_at: string | null;
  cancelled_at: string | null;
  expires_at: string;
  opened_at?: string | null;
  confirmado_at?: string | null;
  rechazado_at?: string | null;
}

export function estadoAlta(s: SobreAltaEstado, ahora: Date): EstadoAlta {
  if (s.rechazado_at || s.estado === "rechazado") return "rechazado";
  if (s.confirmado_at || s.estado === "confirmado") return "confirmado";
  // Anulada tras firmar por el comercial (Mario 2026-12-05): ya no se decide.
  if (s.signed_at) return s.cancelled_at || s.estado === "anulado" ? "anulado" : "firmado";
  if (s.cancelled_at || s.estado === "anulado") return "anulado";
  if (s.estado === "borrador") return "borrador";
  if (new Date(s.expires_at).getTime() <= ahora.getTime() || s.estado === "caducado") return "caducado";
  if (s.estado === "datos_completos" || s.estado === "verificado" || s.estado === "abierto" || s.estado === "enviado") {
    return s.estado;
  }
  return s.opened_at ? "abierto" : "enviado";
}

export const ETIQUETA_ESTADO_ALTA: Record<EstadoAlta, string> = {
  borrador: "Esperando aprobación",
  enviado: "Enlace enviado",
  abierto: "Abierto",
  verificado: "Correo verificado",
  datos_completos: "Datos rellenados",
  firmado: "Firmado, por confirmar",
  confirmado: "Confirmado",
  rechazado: "Rechazado",
  caducado: "Caducado",
  anulado: "Anulado",
};

export function altaPendienteDelCliente(e: EstadoAlta): boolean {
  return e === "enviado" || e === "abierto" || e === "verificado" || e === "datos_completos";
}

/** El cliente puede (re)guardar sus datos mientras no haya firmado. */
export function puedeGuardarDatos(e: EstadoAlta): boolean {
  return e === "verificado" || e === "datos_completos" || e === "abierto";
}

export function puedeFirmarAlta(e: EstadoAlta): boolean {
  return e === "datos_completos";
}

export function puedeConfirmarEstado(e: EstadoAlta): boolean {
  return e === "firmado";
}

export function puedeRechazarEstado(e: EstadoAlta): boolean {
  return e === "firmado";
}

// ---------------------------------------------------------------------------
// Tras firmar y ANTES de decidir la oficina (Mario 2026-12-05): el comercial
// que hizo el envío (o admin/director) puede corregir datos o anular.
// ---------------------------------------------------------------------------
export function puedeGestionarEnvio(s: RolesSesion & { user_id: string }, enviadoPor: string | null): boolean {
  return veTodasLasAltas(s) || (puedeEnviarAlta(s) && !!enviadoPor && enviadoPor === s.user_id);
}

/** Firmada y sin decidir (ni confirmada, ni rechazada, ni anulada). */
export function puedeTocarAltaFirmada(e: EstadoAlta): boolean {
  return e === "firmado";
}

/** Campos que el comercial puede corregir después de la firma. */
export type CampoCorreccion =
  | "phone"
  | "direccion"
  | "party_kind"
  | "first_name"
  | "last_name"
  | "legal_name"
  | "tax_id"
  | "iban";

export const ETIQUETA_CAMPO_CORRECCION: Record<CampoCorreccion, string> = {
  phone: "Teléfono",
  direccion: "Dirección de instalación",
  party_kind: "Tipo de titular",
  first_name: "Nombre",
  last_name: "Apellidos",
  legal_name: "Razón social",
  tax_id: "DNI/CIF",
  iban: "IBAN",
};

/**
 * Lo que aparece en el documento firmado: titular, documento y cuenta. Es
 * informativo (para avisar a quien corrige); NO obliga por sí solo a volver a
 * firmar: eso lo decide `decidirCorreccion`.
 */
const AFECTAN_A_LO_FIRMADO: readonly CampoCorreccion[] = ["party_kind", "first_name", "last_name", "legal_name", "tax_id", "iban"];

export function afectaALoFirmado(campos: readonly CampoCorreccion[]): CampoCorreccion[] {
  return campos.filter((c) => AFECTAN_A_LO_FIRMADO.includes(c));
}

/**
 * El TITULAR (Mario 2026-12-05): nombre, apellidos, razón social o tipo de
 * persona. Si cambia, es otra persona la que contrata: volver a firmar es
 * obligatorio, sin opción.
 */
const CAMBIAN_TITULAR: readonly CampoCorreccion[] = ["party_kind", "first_name", "last_name", "legal_name"];

export function cambiaTitular(campos: readonly CampoCorreccion[]): CampoCorreccion[] {
  return campos.filter((c) => CAMBIAN_TITULAR.includes(c));
}

/**
 * Corregir un alta firmada sin decidir (Mario 2026-12-05: «Decidir si tiene
 * que volver a firmar. Si no, lo corrige y ya, porque a veces puede haber
 * fallos insignificantes. Si cambia el titular, sí hay que cambiarlo»).
 *
 * - Todo se puede corregir; quien corrige elige si hace falta volver a firmar.
 * - Titular cambiado → obligatorio volver a firmar.
 * - IBAN cambiado con el mandato SEPA YA FIRMADO (activo) → obligatorio: el
 *   mandato firmado lleva la cuenta antigua y no se puede cambiar sin una
 *   firma nueva del deudor. Sin mandato firmado, la cuenta se cambia y ya.
 * - En la prueba gratuita no hay cuenta: el IBAN no se corrige.
 */
export function decidirCorreccion(
  campos: readonly CampoCorreccion[],
  o: { elegidoVolverAFirmar: boolean; mandatoFirmado: boolean; esPrueba?: boolean },
):
  | { ok: true; volverAFirmar: boolean; obligatorios: CampoCorreccion[] }
  | { ok: false; error: string } {
  if (campos.length === 0) return { ok: false, error: "No has cambiado ningún dato." };
  if (o.esPrueba && campos.includes("iban")) {
    return { ok: false, error: "La prueba gratuita no lleva cuenta bancaria: deja el IBAN vacío." };
  }
  const obligatorios = [
    ...cambiaTitular(campos),
    ...(o.mandatoFirmado && campos.includes("iban") ? (["iban"] as CampoCorreccion[]) : []),
  ];
  return { ok: true, volverAFirmar: obligatorios.length > 0 || o.elegidoVolverAFirmar, obligatorios };
}

/** Texto para quien corrige: por qué tiene que volver a firmar. */
export function motivoVolverAFirmar(obligatorios: readonly CampoCorreccion[]): string {
  const titular = cambiaTitular(obligatorios).length > 0;
  const iban = obligatorios.includes("iban");
  if (titular && iban) return "Cambia el titular y la cuenta del mandato SEPA firmado: el cliente tiene que volver a firmar.";
  if (titular) return "Cambia el titular: el cliente tiene que volver a firmar.";
  if (iban) return "El mandato SEPA ya está firmado con la cuenta anterior: para cambiar el IBAN el cliente tiene que volver a firmar.";
  return "";
}

export interface DatosCorregibles {
  party_kind: "individual" | "company";
  first_name: string;
  last_name: string;
  legal_name: string;
  tax_id: string;
  phone: string;
  direccion: DireccionAlta;
  /** Vacío = no se cambia la cuenta. */
  iban: string;
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Qué campos cambian entre lo guardado y lo que propone el comercial. */
export function camposCorregidos(antes: DatosCorregibles, despues: DatosCorregibles): CampoCorreccion[] {
  const out: CampoCorreccion[] = [];
  if (antes.party_kind !== despues.party_kind) out.push("party_kind");
  for (const k of ["first_name", "last_name", "legal_name", "tax_id"] as const) {
    if (norm(antes[k]) !== norm(despues[k])) out.push(k);
  }
  if ((normalizeSpanishPhone(antes.phone) ?? norm(antes.phone)) !== (normalizeSpanishPhone(despues.phone) ?? norm(despues.phone))) {
    out.push("phone");
  }
  const da = antes.direccion;
  const dd = despues.direccion;
  const camposDir = ["street_type", "street", "street_number", "floor", "door", "postal_code", "city", "province"] as const;
  if (camposDir.some((k) => norm(da[k]) !== norm(dd[k]))) out.push("direccion");
  if (despues.iban.replace(/\s/g, "") !== "") out.push("iban");
  return out;
}

/** Texto para la oficina (aviso) de lo que corrigió el comercial. */
export function textoCorreccion(campos: readonly CampoCorreccion[], quien: string | null): string {
  const lista = campos.map((c) => ETIQUETA_CAMPO_CORRECCION[c]).join(", ");
  return `Corregido después de la firma${quien ? ` por ${quien}` : " por el comercial"}, sin volver a firmar: ${lista}. El documento firmado no cambia.`;
}

/** Grupos de «Mis envíos». */
export type FiltroEnvios = "pendientes" | "firmados" | "cerrados";

export function grupoDeEstado(e: EstadoAlta): FiltroEnvios {
  if (e === "firmado" || e === "confirmado") return "firmados";
  if (e === "borrador" || altaPendienteDelCliente(e)) return "pendientes";
  return "cerrados";
}

// ---------------------------------------------------------------------------
// Efectos (Mario 2026-12-05, P2): stock, instalación, cartera y puntos al
// CONFIRMAR LA OFICINA. Para los sobres de siempre, al firmar (como antes).
// ---------------------------------------------------------------------------
export type TipoSobre = "contrato" | "alta";

export function tipoDeSobre(v: unknown): TipoSobre {
  return v === "alta" ? "alta" : "contrato";
}

export function lanzaEfectosAlFirmar(tipo: TipoSobre): boolean {
  return tipo === "contrato";
}

export function lanzaEfectosAlConfirmar(tipo: TipoSobre): boolean {
  return tipo === "alta";
}

/**
 * Cambios del lead mínimo al confirmar (P1): se cierra como convertido y
 * desaparece de las listas (borrado lógico, como hace la firma presencial
 * con el lead de origen).
 */
export function cambiosLeadAlConfirmar(customerId: string, ahora: Date): Record<string, unknown> {
  const iso = ahora.toISOString();
  return { status: "converted", converted_at: iso, converted_to_customer_id: customerId, deleted_at: iso };
}

/**
 * Alta RECHAZADA por la oficina (Mario 2026-12-05): el lead mínimo queda
 * BLOQUEADO (no se trabaja ni se envía nada desde él) hasta que admin o
 * director lo desbloquee o lo borre.
 */
export function cambiosLeadAlRechazar(usuarioId: string, motivo: string, ahora: Date): Record<string, unknown> {
  return {
    bloqueado_at: ahora.toISOString(),
    bloqueado_motivo: `Alta a distancia rechazada: ${motivo}`.slice(0, 500),
    bloqueado_por: usuarioId,
  };
}

/** Datos guardados en el borrador cifrado (lo que el cliente tecleó). */
export interface BorradorAlta {
  datos: DatosAltaEntrada;
  guardado_at: string;
}
