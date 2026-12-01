/**
 * «Qué falta» del paso 1 del asistente AS (fase 4) y la copia pura de las
 * comprobaciones previas a la firma.
 *
 * `evaluarPreFirma` es una COPIA de las comprobaciones de
 * `getContractPreSignReadiness` (src/modules/contracts/pre-sign-actions.ts):
 * DNI/NIE con letra, CIF, email, teléfono, dirección, IBAN y foto del DNI,
 * con sus blockers y warnings. Si cambias una, cambia la otra: el test
 * `que-falta-paridad.test.ts` llama a las dos con los mismos casos y falla si
 * dejan de dar lo mismo. Las firmas dibujadas (que también bloquean) no se
 * copian: dependen del contrato y llegan en la fase 8.
 *
 * Funciones puras: sin BD, sin React.
 */

import { validateCIF, validateDNIorNIE } from "@/shared/lib/validations/spanish";
import type { FaltaItem } from "./tipos";

export type PlanFirma = "cash" | "rental" | "renting" | null;

export type ClientePreFirma = {
  party_kind: "individual" | "company";
  is_autonomo: boolean | null | undefined;
  tax_id: string | null;
  email: string | null;
  phone_primary: string | null;
};

export type DireccionPreFirma = {
  street: string | null;
  postal_code: string | null;
  city: string | null;
} | null;

export type ChecksPreFirma = {
  has_tax_id: boolean;
  tax_id_valid_format: boolean;
  has_email: boolean;
  has_phone: boolean;
  has_address: boolean;
  has_iban: boolean;
  iban_validated: boolean;
  has_id_photo: boolean;
};

/** Copia de las comprobaciones de getContractPreSignReadiness (sin las firmas dibujadas). */
export function evaluarPreFirma(e: {
  cliente: ClientePreFirma;
  direccion: DireccionPreFirma;
  banco: { is_validated: boolean | null } | null;
  tieneFotoDni: boolean;
  plan: PlanFirma;
}): { checks: ChecksPreFirma; blockers: string[]; warnings: string[] } {
  const c = e.cliente;
  const taxId = (c.tax_id ?? "").trim();
  let taxIdFormatValid = false;
  if (taxId) {
    const acceptsDniOrNie = c.party_kind === "individual" || c.is_autonomo === true;
    taxIdFormatValid = acceptsDniOrNie ? validateDNIorNIE(taxId).valid : validateCIF(taxId);
  }
  const a = e.direccion;
  const hasAddress = Boolean(a && a.street && a.postal_code && a.city);
  const b = e.banco;

  const checks: ChecksPreFirma = {
    has_tax_id: Boolean(taxId),
    tax_id_valid_format: !taxId || taxIdFormatValid,
    has_email: Boolean(c.email),
    has_phone: Boolean(c.phone_primary),
    has_address: hasAddress,
    has_iban: Boolean(b),
    iban_validated: Boolean(b?.is_validated),
    has_id_photo: e.tieneFotoDni,
  };

  const blockers: string[] = [];
  const warnings: string[] = [];
  const ibanRequired = e.plan === "rental" || e.plan === "renting";

  if (!checks.has_tax_id) warnings.push("DNI/CIF del cliente (recomendado)");
  else if (!checks.tax_id_valid_format) warnings.push("DNI/CIF con formato inválido");
  if (ibanRequired && !checks.has_address) blockers.push("Dirección de instalación");
  if (ibanRequired && !checks.has_iban) blockers.push("IBAN del cliente (puede ser ES00 pendiente)");
  if (!checks.has_email) warnings.push("Email del cliente");
  if (!checks.has_phone) warnings.push("Teléfono del cliente");
  if (ibanRequired && !checks.iban_validated && checks.has_iban) {
    warnings.push("IBAN pendiente (ES00) — completa cuando lo tengas");
  }
  if (!checks.has_id_photo) warnings.push("Foto del DNI/NIE no subida");

  return { checks, blockers, warnings };
}

// ── Paso 1 ────────────────────────────────────────────────────────────────

export type TipoCliente = "particular" | "autonomo" | "empresa";

/** Lo que el paso 1 necesita saber para decir qué falta. */
export type DatosQueFalta = {
  tipo: TipoCliente;
  /** Nombre (particular/autónomo) o razón social (empresa). */
  nombre: string;
  telefono: string;
  email: string;
  taxId: string;
  direccion: { calle: string; cp: string; poblacion: string };
  /** null = «La dirección fiscal es la misma». */
  fiscal: { calle: string; cp: string; poblacion: string } | null;
};

export function partyDeTipo(tipo: TipoCliente): { party_kind: "individual" | "company"; is_autonomo: boolean } {
  if (tipo === "particular") return { party_kind: "individual", is_autonomo: false };
  return { party_kind: "company", is_autonomo: tipo === "autonomo" };
}

export function textoDocumento(tipo: TipoCliente): string {
  return tipo === "empresa" ? "CIF" : "DNI / NIE";
}

function direccionCompleta(d: { calle: string; cp: string; poblacion: string }): boolean {
  // Mismo criterio que has_address de la pre-firma: calle, CP y población.
  return evaluarPreFirma({
    cliente: { party_kind: "individual", is_autonomo: false, tax_id: null, email: null, phone_primary: null },
    direccion: { street: d.calle.trim(), postal_code: d.cp.trim(), city: d.poblacion.trim() },
    banco: null,
    tieneFotoDni: true,
    plan: null,
  }).checks.has_address;
}

/**
 * Lista de «Qué falta» del paso 1, con las palabras del campo. Las líneas de
 * DNI/CIF, email, teléfono y dirección salen de `evaluarPreFirma`, así que
 * dicen lo mismo que el modal de firma.
 */
export function queFaltaPaso1(d: DatosQueFalta): FaltaItem[] {
  const party = partyDeTipo(d.tipo);
  const { checks } = evaluarPreFirma({
    cliente: {
      ...party,
      tax_id: d.taxId,
      email: d.email.trim(),
      phone_primary: d.telefono.trim(),
    },
    direccion: {
      street: d.direccion.calle.trim(),
      postal_code: d.direccion.cp.trim(),
      city: d.direccion.poblacion.trim(),
    },
    banco: null,
    tieneFotoDni: true,
    plan: null,
  });
  const doc = textoDocumento(d.tipo);
  const items: FaltaItem[] = [
    { clave: "nombre", texto: d.tipo === "empresa" ? "Razón social" : "Nombre", hecho: Boolean(d.nombre.trim()) },
    { clave: "telefono", texto: "Teléfono", hecho: checks.has_phone },
    { clave: "direccion", texto: "Dirección de instalación", hecho: checks.has_address },
  ];
  if (d.fiscal) {
    items.push({ clave: "fiscal", texto: "Dirección fiscal", hecho: direccionCompleta(d.fiscal) });
  }
  items.push({
    clave: "documento",
    texto: !checks.has_tax_id ? doc : checks.tax_id_valid_format ? doc : `${doc} válido`,
    hecho: checks.has_tax_id && checks.tax_id_valid_format,
  });
  items.push({ clave: "email", texto: "Email", hecho: checks.has_email });
  return items;
}

export function cuantasFaltan(items: FaltaItem[]): number {
  return items.filter((i) => !i.hecho).length;
}

/**
 * Aviso de formato del DNI/NIE/CIF bajo el campo. No bloquea (como en la
 * firma, donde es un warning); solo ayuda a corregirlo.
 */
export function avisoDocumento(tipo: TipoCliente, valor: string): string | null {
  const v = valor.trim();
  if (!v) return null;
  if (tipo === "empresa") return validateCIF(v) ? null : "El CIF no tiene un formato válido (letra + 7 cifras + control).";
  const r = validateDNIorNIE(v);
  if (r.valid) return null;
  if (r.expectedLetter) return `La letra no cuadra: con esos números debería ser «${r.expectedLetter}».`;
  return "El DNI / NIE no tiene un formato válido (8 cifras y letra, o X/Y/Z + 7 cifras y letra).";
}
