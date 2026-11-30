/**
 * Lead corto del asistente AS (fase 3). Lógica pura: sirve en cliente y
 * servidor. No decide nada de negocio: traduce la pantalla corta al mismo
 * FormData que manda el alta clásica (src/modules/leads/create-form.tsx) para
 * que `createLeadAction` haga exactamente lo mismo.
 */
import { leerValorOrigen } from "@/modules/leads/origen-valor";
import { validatePhoneWithPrefix } from "@/shared/lib/phone/prefixes";

export type TipoTitular = "individual" | "company";

export type DatosLeadCorto = {
  tipo: TipoTitular;
  /** Persona: nombre. Empresa: nombre de la empresa (razón social). */
  nombre: string;
  /** Solo persona. */
  apellidos: string;
  /** Valor combinado «+34 612345678» (como PhoneInput). */
  telefono: string;
  email: string;
  /** Valor del selector: origen del sistema o «propio:<uuid>». Vacío = sin elegir. */
  origen: string;
  nota: string;
};

export type CampoLeadCorto = "nombre" | "telefono" | "email" | "origen";

export type ErrorCampo = { campo: CampoLeadCorto; texto: string };

/** Lo que tiene una pinta mínima de email (el servidor valida con zod). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Errores de la pantalla, en el orden en que aparecen los campos. El primero
 * recibe el foco al pulsar «Crear lead» (Siguiente no regaña).
 * Mismas exigencias que el paso 1 del alta clásica (nombre y teléfono) más el
 * origen, que en el asistente se elige siempre.
 */
export function validarLeadCorto(d: DatosLeadCorto): ErrorCampo[] {
  const errores: ErrorCampo[] = [];
  if (!d.nombre.trim()) {
    errores.push({
      campo: "nombre",
      texto: d.tipo === "company" ? "Nombre de la empresa" : "Nombre",
    });
  }
  const tel = d.telefono.trim();
  if (!tel || !tel.replace(/^\+\d+\s*/, "").trim()) {
    errores.push({ campo: "telefono", texto: "Teléfono" });
  } else if (!validatePhoneWithPrefix(tel)) {
    errores.push({ campo: "telefono", texto: "Teléfono válido" });
  }
  if (d.email.trim() && !EMAIL_RE.test(d.email.trim())) {
    errores.push({ campo: "email", texto: "Email válido" });
  }
  if (!leerValorOrigen(d.origen)) {
    errores.push({ campo: "origen", texto: "Origen del lead" });
  }
  return errores;
}

/**
 * Campos del FormData que espera `createLeadAction`, iguales a los que manda
 * el alta clásica para un lead sin dirección, sin DNI y sin autónomo.
 */
export function camposFormularioLead(d: DatosLeadCorto): Record<string, string> {
  const origen = leerValorOrigen(d.origen) ?? { origin: "other" as const, origen_id: null };
  const empresa = d.tipo === "company";
  return {
    party_kind: d.tipo,
    is_autonomo: "false",
    legal_name: empresa ? d.nombre.trim() : "",
    trade_name: "",
    first_name: empresa ? "" : d.nombre.trim(),
    last_name: empresa ? "" : d.apellidos.trim(),
    tax_id: "",
    email: d.email.trim(),
    phone_primary: d.telefono.trim(),
    phone_company: "",
    origin: origen.origin,
    origen_id: origen.origen_id ?? "",
    potential: "unknown",
    notes: d.nota.trim(),
    address_street_type: "calle",
    address_street: "",
    address_street_number: "",
    address_portal: "",
    address_floor: "",
    address_door: "",
    address_postal_code: "",
    address_city: "",
    address_province: "",
  };
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RE_LEAD_EN_URL = new RegExp(`/leads/(${UUID})(?:[?#;/]|$)`, "i");

/**
 * Id del lead a partir del `digest` de la redirección con la que termina
 * `createLeadAction` («NEXT_REDIRECT;replace;/leads/<uuid>?address=open;307;»).
 * null si no es una redirección a la ficha de un lead.
 */
export function idLeadDeRedireccion(digest: unknown): string | null {
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) return null;
  const m = RE_LEAD_EN_URL.exec(digest);
  return m ? m[1]!.toLowerCase() : null;
}

/** El aviso de duplicado de `createLeadAction` empieza por «Duplicado:». */
export function esErrorDuplicado(error: string): boolean {
  return /^Duplicado:/i.test(error.trim());
}

export type ResumenLead = {
  id: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
  origen: string;
  nota: string | null;
  estado: string;
  clienteId: string | null;
};

/** Nombre visible del titular, como lo pinta el resto del CRM. */
export function nombreVisibleLead(l: {
  party_kind?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  if (l.party_kind === "company") {
    return (l.trade_name || l.legal_name || "").trim() || "Sin nombre";
  }
  return `${l.first_name ?? ""} ${l.last_name ?? ""}`.trim() || "Sin nombre";
}
