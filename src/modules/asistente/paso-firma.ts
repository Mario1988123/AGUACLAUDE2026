/**
 * Paso 4 «Resumen y firma» del asistente AS (fase 8, sección 18 del diseño).
 *
 * Resumen de solo lectura + firmas dibujadas, preferencia de instalación y
 * consentimientos RGPD. Al confirmar se reproduce la secuencia del flujo
 * clásico (propuesta → «Pasar a contrato» → «Completar contrato» → «Firmar»):
 * `markProposalAcceptedSafeAction`, generar el contrato,
 * `saveInstallPreferenceSafeAction`, `saveContractSignatureSafeAction` (×2),
 * consentimientos y `markContractSignedSafeAction`.
 *
 * Las comprobaciones que bloquean salen de las mismas reglas que lo clásico:
 * - pre-firma (dirección e IBAN con cuotas): `evaluarPreFirma` (que-falta.ts,
 *   con prueba de paridad contra `getContractPreSignReadiness`);
 * - firmas: `firmasPendientes`, copia de `firmasQueFaltan`
 *   (contracts/firmas-dibujadas.ts), con su prueba de paridad;
 * - bloque de firma: nombre, dibujo y DNI/CIF del cliente, como `SignatureBlock`;
 * - preferencia: la franja «Otra» necesita texto, como `InstallPreference`;
 * - RGPD: el tratamiento de datos es obligatorio, como el modal de firma.
 *
 * Funciones puras: sin BD, sin React.
 */

import { PROPOSAL_ACCEPTABLE_STATUSES } from "@/modules/proposals/price-floors";
import { evaluarPreFirma, type ClientePreFirma, type DireccionPreFirma, type PlanFirma } from "./que-falta";
import type { FaltaItem } from "./tipos";
import type { Disponibilidad } from "@/modules/free-trials/disponibilidad";

export type RolFirma = "customer" | "representative";

/** Firma ya guardada en `contract_signatures` (lo que devuelve `listContractSignatures`). */
export type FirmaGuardada = {
  rol: RolFirma;
  nombre: string;
  documento: string | null;
  /** Imagen dibujada (data URL); null = firma sin dibujo (no cuenta). */
  imagen: string | null;
  fecha: string;
};

export type Franja = "morning" | "afternoon" | "any" | "custom";

export const FRANJAS: Array<{ valor: Franja; texto: string }> = [
  { valor: "morning", texto: "Mañana (9–14 h)" },
  { valor: "afternoon", texto: "Tarde (16–20 h)" },
  { valor: "any", texto: "Cualquier hora" },
  { valor: "custom", texto: "Otra (texto)" },
];

/** Días como los guarda el clásico: 1 = lunes … 7 = domingo. */
export const DIAS: Array<{ valor: number; corto: string; largo: string }> = [
  { valor: 1, corto: "L", largo: "Lunes" },
  { valor: 2, corto: "M", largo: "Martes" },
  { valor: 3, corto: "X", largo: "Miércoles" },
  { valor: 4, corto: "J", largo: "Jueves" },
  { valor: 5, corto: "V", largo: "Viernes" },
  { valor: 6, corto: "S", largo: "Sábado" },
  { valor: 7, corto: "D", largo: "Domingo" },
];

export type PreferenciaInstalacion = {
  franja: Franja | null;
  dias: number[];
  notas: string;
  /** Fechas concretas que ya tuviera el contrato (aquí no se editan: fase 12). */
  fechas: string[];
};

export type EstadoBloqueFirma = {
  nombre: string;
  /** Solo el cliente: DNI / CIF del firmante. */
  documento: string;
  /** Lo dibujado ahora (data URL); null = sin dibujar. */
  dibujo: string | null;
  /** Hay firma guardada y se quiere volver a firmar. */
  rehacer: boolean;
};

export type EstadoFirma = {
  cliente: EstadoBloqueFirma;
  comercial: EstadoBloqueFirma;
  preferencia: PreferenciaInstalacion;
  consentimientos: { datos: boolean; comerciales: boolean; perfilado: boolean };
};

export type CampoFirma =
  | "direccion"
  | "iban"
  | "cliente_nombre"
  | "cliente_documento"
  | "cliente_dibujo"
  | "comercial_nombre"
  | "comercial_dibujo"
  | "preferencia_notas"
  | "consentimiento_datos";

/** Plan del contrato o de la propuesta, en el formato de la pre-firma. */
export function planFirma(plan: string | null | undefined): PlanFirma {
  return plan === "cash" || plan === "rental" || plan === "renting" ? plan : null;
}

/**
 * COPIA de `firmasQueFaltan` (contracts/firmas-dibujadas.ts): cuenta como
 * firmada la que tiene imagen. Prueba de paridad en paso-firma.test.ts.
 */
export function firmasPendientes(firmas: Array<{ signer_role: string; signature_data_url: string | null }>): string[] {
  const hechas = new Set(firmas.filter((f) => !!f.signature_data_url).map((f) => f.signer_role));
  const faltan: string[] = [];
  if (!hechas.has("customer")) faltan.push("Firma del cliente");
  if (!hechas.has("representative")) faltan.push("Firma del comercial");
  return faltan;
}

export function firmaGuardadaDe(guardadas: FirmaGuardada[], rol: RolFirma): FirmaGuardada | undefined {
  return guardadas.find((f) => f.rol === rol && Boolean(f.imagen));
}

/** ¿Este bloque se va a guardar al firmar? (dibujado ahora). */
export function bloqueADibujar(b: EstadoBloqueFirma, guardada: FirmaGuardada | undefined): boolean {
  return !guardada || b.rehacer;
}

function bloqueInicial(guardada: FirmaGuardada | undefined, nombre: string, documento: string): EstadoBloqueFirma {
  return {
    nombre: guardada?.nombre ?? nombre,
    documento: guardada?.documento ?? documento,
    dibujo: null,
    rehacer: false,
  };
}

export function estadoInicialFirma(d: {
  guardadas: FirmaGuardada[];
  nombreCliente: string;
  documentoCliente: string | null;
  nombreComercial: string;
  preferencia: PreferenciaInstalacion | null;
}): EstadoFirma {
  return {
    cliente: bloqueInicial(firmaGuardadaDe(d.guardadas, "customer"), d.nombreCliente, d.documentoCliente ?? ""),
    comercial: bloqueInicial(firmaGuardadaDe(d.guardadas, "representative"), d.nombreComercial, ""),
    preferencia: d.preferencia ?? { franja: null, dias: [], notas: "", fechas: [] },
    // Como el modal de firma: tratamiento de datos marcado; lo opcional, no.
    consentimientos: { datos: true, comerciales: false, perfilado: false },
  };
}

/** Lo que la pre-firma necesita del cliente, su dirección y su cuenta. */
export type ContextoPreFirma = {
  cliente: ClientePreFirma;
  direccion: DireccionPreFirma;
  banco: { is_validated: boolean | null } | null;
  tieneFotoDni: boolean;
  plan: PlanFirma;
};

/**
 * Errores que bloquean «Firmar contrato», en el orden de la pantalla. Las
 * dos primeras líneas salen de `evaluarPreFirma` (los blockers del modal de
 * firma); las demás, de lo que exige cada bloque del flujo clásico.
 */
export function validarFirma(
  e: EstadoFirma,
  guardadas: FirmaGuardada[],
  ctx: ContextoPreFirma,
): Array<{ campo: CampoFirma; texto: string }> {
  const errores: Array<{ campo: CampoFirma; texto: string }> = [];
  const { blockers } = evaluarPreFirma(ctx);
  if (blockers.includes("Dirección de instalación")) {
    errores.push({ campo: "direccion", texto: "Dirección de instalación (paso 1)" });
  }
  if (blockers.some((b) => b.startsWith("IBAN"))) {
    errores.push({ campo: "iban", texto: "IBAN del cliente (paso 3)" });
  }

  const cli = firmaGuardadaDe(guardadas, "customer");
  if (bloqueADibujar(e.cliente, cli)) {
    if (!e.cliente.nombre.trim()) errores.push({ campo: "cliente_nombre", texto: "Nombre del cliente que firma" });
    if (!e.cliente.documento.trim()) errores.push({ campo: "cliente_documento", texto: "DNI / CIF del cliente que firma" });
    if (!e.cliente.dibujo) errores.push({ campo: "cliente_dibujo", texto: "Firma del cliente" });
  }
  const com = firmaGuardadaDe(guardadas, "representative");
  if (bloqueADibujar(e.comercial, com)) {
    if (!e.comercial.nombre.trim()) errores.push({ campo: "comercial_nombre", texto: "Nombre del comercial que firma" });
    if (!e.comercial.dibujo) errores.push({ campo: "comercial_dibujo", texto: "Firma del comercial" });
  }

  if (e.preferencia.franja === "custom" && !e.preferencia.notas.trim()) {
    errores.push({ campo: "preferencia_notas", texto: "Horario preferido (franja «Otra»)" });
  }
  if (!e.consentimientos.datos) {
    errores.push({ campo: "consentimiento_datos", texto: "Consentimiento de tratamiento de datos" });
  }
  return errores;
}

/** «Qué falta» del paso 4: sale de `validarFirma` (Regla de la Matriz). */
export function queFaltaPaso4(e: EstadoFirma, guardadas: FirmaGuardada[], ctx: ContextoPreFirma): FaltaItem[] {
  const errores = validarFirma(e, guardadas, ctx);
  const falta = (...c: CampoFirma[]) => errores.find((x) => c.includes(x.campo));
  const items: FaltaItem[] = [];
  const conCuotas = ctx.plan === "rental" || ctx.plan === "renting";
  if (conCuotas) {
    items.push({ clave: "direccion", texto: "Dirección de instalación", hecho: !falta("direccion") });
    items.push({ clave: "iban", texto: "IBAN del cliente", hecho: !falta("iban") });
  }
  const cli = falta("cliente_nombre", "cliente_documento", "cliente_dibujo");
  items.push({ clave: "firma_cliente", texto: cli?.texto ?? "Firma del cliente", hecho: !cli });
  const com = falta("comercial_nombre", "comercial_dibujo");
  items.push({ clave: "firma_comercial", texto: com?.texto ?? "Firma del comercial", hecho: !com });
  if (falta("preferencia_notas")) {
    items.push({ clave: "preferencia", texto: "Horario preferido (franja «Otra»)", hecho: false });
  }
  items.push({ clave: "rgpd", texto: "Consentimiento de tratamiento de datos", hecho: !falta("consentimiento_datos") });
  return items;
}

/**
 * Lo que recibe `saveInstallPreferenceSafeAction`, o null si no hay nada que
 * guardar (en lo clásico la preferencia es opcional e informativa). Las
 * fechas concretas que ya tuviera el contrato se conservan.
 */
export function entradaPreferencia(p: PreferenciaInstalacion): {
  slot: Franja | null;
  notes: string | null;
  days_of_week: number[] | null;
  dates: string[] | null;
} | null {
  const notas = p.notas.trim();
  if (!p.franja && p.dias.length === 0 && p.fechas.length === 0 && !notas) return null;
  return {
    slot: p.franja,
    notes: notas || null,
    days_of_week: p.dias.length > 0 ? [...p.dias].sort((a, b) => a - b) : null,
    dates: p.fechas.length > 0 ? p.fechas : null,
  };
}

/** Huella de la preferencia, para no volver a guardarla si no cambió. */
export function clavePreferencia(p: PreferenciaInstalacion | null): string {
  return JSON.stringify(p ? entradaPreferencia(p) : null);
}

/** Las firmas que hay que guardar con `saveContractSignatureSafeAction`. */
export function firmasAGuardar(
  e: EstadoFirma,
  guardadas: FirmaGuardada[],
  contractId: string,
): Array<{
  contract_id: string;
  signer_role: RolFirma;
  signer_name: string;
  signer_tax_id: string | null;
  signature_data_url: string;
}> {
  const salida: ReturnType<typeof firmasAGuardar> = [];
  // Mismo orden que la pantalla clásica: la empresa y después el cliente.
  if (bloqueADibujar(e.comercial, firmaGuardadaDe(guardadas, "representative")) && e.comercial.dibujo) {
    salida.push({
      contract_id: contractId,
      signer_role: "representative",
      signer_name: e.comercial.nombre.trim(),
      signer_tax_id: null,
      signature_data_url: e.comercial.dibujo,
    });
  }
  if (bloqueADibujar(e.cliente, firmaGuardadaDe(guardadas, "customer")) && e.cliente.dibujo) {
    salida.push({
      contract_id: contractId,
      signer_role: "customer",
      signer_name: e.cliente.nombre.trim(),
      signer_tax_id: e.cliente.documento.trim(),
      signature_data_url: e.cliente.dibujo,
    });
  }
  return salida;
}

export type TipoConsentimiento = "data_processing" | "commercial" | "profiling";

/** Los tres consentimientos que registra el modal de firma, en su orden. */
export function consentimientosAFirmar(c: EstadoFirma["consentimientos"]): Array<{ kind: TipoConsentimiento; granted: boolean }> {
  return [
    { kind: "data_processing", granted: true },
    { kind: "commercial", granted: c.comerciales },
    { kind: "profiling", granted: c.perfilado },
  ];
}

/** Texto corto de la preferencia para el resumen. */
export function textoPreferencia(p: PreferenciaInstalacion): string {
  const partes: string[] = [];
  const f = FRANJAS.find((x) => x.valor === p.franja);
  if (f && p.franja !== "custom") partes.push(f.texto);
  if (p.dias.length > 0) {
    partes.push(
      [...p.dias]
        .sort((a, b) => a - b)
        .map((d) => DIAS.find((x) => x.valor === d)?.largo ?? String(d))
        .join(", "),
    );
  }
  if (p.notas.trim()) partes.push(p.notas.trim());
  if (p.fechas.length > 0) partes.push(`${p.fechas.length} fecha${p.fechas.length === 1 ? "" : "s"} concreta${p.fechas.length === 1 ? "" : "s"}`);
  return partes.length > 0 ? partes.join(" · ") : "Sin preferencia";
}

export const TEXTO_PLAN: Record<string, string> = {
  cash: "Contado",
  rental: "Alquiler",
  renting: "Renting",
  financing: "Financiada",
};

/** Estados del contrato en los que todavía se puede firmar (los de `markContractSigned`). */
export const CONTRATO_FIRMABLE = new Set(["draft", "pending_data", "pending_signature"]);

/**
 * En qué punto está el paso 4:
 * - `sin_propuesta`: no hay propuesta con equipos que llevar a contrato;
 * - `esperando_aprobacion`: la propuesta tiene que aprobarla un responsable;
 * - `por_firmar`: se puede firmar (con o sin contrato generado);
 * - `firmado`: el contrato ya está firmado;
 * - `no_firmable`: el contrato existe pero está cancelado o cerrado.
 */
export type FaseFirma = "sin_propuesta" | "esperando_aprobacion" | "por_firmar" | "firmado" | "no_firmable";

export function faseFirma(d: {
  propuesta: { status: string; lineas: number } | null;
  contrato: { status: string; signed_at: string | null } | null;
}): FaseFirma {
  if (d.contrato) {
    if (d.contrato.signed_at) return "firmado";
    return CONTRATO_FIRMABLE.has(d.contrato.status) ? "por_firmar" : "no_firmable";
  }
  if (!d.propuesta || d.propuesta.lineas === 0) return "sin_propuesta";
  if (d.propuesta.status === "pending_approval") return "esperando_aprobacion";
  // Los mismos estados que acepta `markProposalAccepted` (+ ya aceptada).
  const aceptables: readonly string[] = PROPOSAL_ACCEPTABLE_STATUSES;
  if (d.propuesta.status === "accepted" || aceptables.includes(d.propuesta.status)) return "por_firmar";
  return "sin_propuesta";
}

// ── Disponibilidad del cliente (fase 12, sección 17.1) ────────────────────
// Igual que en las pruebas gratuitas: franjas por día. Es opcional y es una
// preferencia (no obliga al agendar). Se guarda con
// `guardarDisponibilidadContratoSafeAction` (contracts/disponibilidad-actions).

/**
 * Lo que hay que escribir en contracts.disponibilidad, o null si no se
 * escribe nada: sin valor (solo se escribe cuando lo hay) o igual a lo que ya
 * tiene el contrato.
 */
export function disponibilidadAGuardar(
  actual: Disponibilidad | null,
  guardada: Disponibilidad | null,
): Disponibilidad | null {
  if (!actual) return null;
  if (guardada && JSON.stringify(actual) === JSON.stringify(guardada)) return null;
  return actual;
}
