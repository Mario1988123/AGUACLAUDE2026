/**
 * Paso 1 «Datos» del asistente AS (fases 4 y 5): tipos y transformaciones
 * puras entre el formulario y las acciones de siempre
 * (`updateCustomerSafeAction`, `upsertAddressSafeAction`,
 * `createCustomerReturningIdAction`). Sin BD ni React: se prueba en
 * `paso-datos.test.ts`.
 */

import { z } from "zod";
import type { AddressKind, StreetType } from "@/modules/addresses/schemas";
import { validatePhoneWithPrefix } from "@/shared/lib/phone/prefixes";
import { partyDeTipo, type DatosQueFalta, type TipoCliente } from "./que-falta";

/** Dirección tal como la guarda `addresses` (solo lo que usa el paso). */
export type DireccionGuardada = {
  id: string;
  kind: AddressKind;
  label: string | null;
  is_primary: boolean;
  contact_name: string | null;
  contact_phone: string | null;
  street_type: StreetType;
  street: string;
  street_number: string | null;
  portal: string | null;
  floor: string | null;
  door: string | null;
  postal_code: string | null;
  city: string | null;
  province: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
};

/** Lo que la página manda al paso 1 de un cliente que ya existe. */
export type ClientePaso1 = {
  id: string;
  party_kind: "individual" | "company";
  is_autonomo: boolean;
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone_primary: string | null;
  phone_secondary: string | null;
  tax_id: string | null;
  notes: string | null;
  /** Dirección principal (la de instalación) o, si no hay, la más reciente. */
  principal: DireccionGuardada | null;
  /** Dirección fiscal aparte (kind 'fiscal', no principal), si la hay. */
  fiscal: DireccionGuardada | null;
  /** Otras direcciones que no enseña el paso (se gestionan en la ficha). */
  otrasDirecciones: number;
  /** Fase 14 (B.3.5): interruptor `multi_direccion`; permite añadir otra dirección de entrega. */
  multiDireccion?: boolean;
};

/** Origen y comercial del cliente para la columna derecha (solo lectura). */
export type ContextoCliente = {
  origen: string | null;
  comercial: string | null;
  /** false = alta directa (no viene de un lead): no tiene origen. */
  vieneDeLead: boolean;
};

export type DireccionForm = {
  id: string | null;
  kind: AddressKind;
  label: string;
  street_type: StreetType;
  calle: string;
  numero: string;
  portal: string;
  piso: string;
  puerta: string;
  cp: string;
  poblacion: string;
  provincia: string;
  lat: number | null;
  lng: number | null;
  // No se enseñan en el paso, pero el upsert reescribe toda la fila: se
  // devuelven tal cual para no borrarlos.
  contact_name: string;
  contact_phone: string;
  notes: string;
};

export type FormPaso1 = {
  tipo: TipoCliente;
  /** Particular/autónomo: nombre del titular. Empresa: persona de contacto. */
  nombre: string;
  apellidos: string;
  razonSocial: string;
  nombreComercial: string;
  taxId: string;
  email: string;
  telefono: string;
  telefono2: string;
  /** customers.notes */
  notas: string;
  direccion: DireccionForm;
  fiscalMisma: boolean;
  fiscal: DireccionForm;
};

/** Tipos de la dirección de instalación (17.3). «Fiscal» va con la casilla. */
export const TIPOS_DIRECCION: Array<{ kind: AddressKind; texto: string }> = [
  { kind: "home", texto: "Particular" },
  { kind: "office", texto: "Oficina" },
  { kind: "other", texto: "Otra" },
];

const s = (v: string | null | undefined) => v ?? "";

export function direccionVacia(kind: AddressKind): DireccionForm {
  return {
    id: null,
    kind,
    label: "",
    street_type: "calle",
    calle: "",
    numero: "",
    portal: "",
    piso: "",
    puerta: "",
    cp: "",
    poblacion: "",
    provincia: "",
    lat: null,
    lng: null,
    contact_name: "",
    contact_phone: "",
    notes: "",
  };
}

export function direccionDesdeGuardada(d: DireccionGuardada): DireccionForm {
  return {
    id: d.id,
    kind: d.kind,
    label: s(d.label),
    street_type: d.street_type ?? "calle",
    calle: s(d.street),
    numero: s(d.street_number),
    portal: s(d.portal),
    piso: s(d.floor),
    puerta: s(d.door),
    cp: s(d.postal_code),
    poblacion: s(d.city),
    provincia: s(d.province),
    lat: d.latitude,
    lng: d.longitude,
    contact_name: s(d.contact_name),
    contact_phone: s(d.contact_phone),
    notes: s(d.notes),
  };
}

export function tipoDeCliente(c: { party_kind: "individual" | "company"; is_autonomo: boolean }): TipoCliente {
  if (c.party_kind === "individual") return "particular";
  return c.is_autonomo ? "autonomo" : "empresa";
}

export function formularioVacio(): FormPaso1 {
  return {
    tipo: "particular",
    nombre: "",
    apellidos: "",
    razonSocial: "",
    nombreComercial: "",
    taxId: "",
    email: "",
    telefono: "",
    telefono2: "",
    notas: "",
    direccion: direccionVacia("home"),
    fiscalMisma: true,
    fiscal: direccionVacia("fiscal"),
  };
}

export function formularioDesdeCliente(c: ClientePaso1): FormPaso1 {
  const tipo = tipoDeCliente(c);
  return {
    tipo,
    nombre: s(c.first_name),
    apellidos: s(c.last_name),
    razonSocial: s(c.legal_name),
    nombreComercial: s(c.trade_name),
    taxId: s(c.tax_id),
    email: s(c.email),
    telefono: s(c.phone_primary),
    telefono2: s(c.phone_secondary),
    notas: s(c.notes),
    direccion: c.principal ? direccionDesdeGuardada(c.principal) : direccionVacia("home"),
    fiscalMisma: !c.fiscal,
    fiscal: c.fiscal ? direccionDesdeGuardada(c.fiscal) : direccionVacia("fiscal"),
  };
}

export function nombreVisible(f: Pick<FormPaso1, "tipo" | "nombre" | "apellidos" | "razonSocial" | "nombreComercial">): string {
  if (f.tipo === "empresa") return f.nombreComercial.trim() || f.razonSocial.trim();
  return `${f.nombre} ${f.apellidos}`.trim();
}

export function datosQueFalta(f: FormPaso1): DatosQueFalta {
  const dir = (d: DireccionForm) => ({ calle: d.calle, cp: d.cp, poblacion: d.poblacion });
  return {
    tipo: f.tipo,
    nombre: f.tipo === "empresa" ? f.razonSocial : f.nombre,
    telefono: f.telefono,
    email: f.email,
    taxId: f.taxId,
    direccion: dir(f.direccion),
    fiscal: f.fiscalMisma ? null : dir(f.fiscal),
  };
}

// ── Validación al pulsar «Siguiente» ──────────────────────────────────────

export type CampoPaso1 =
  | "nombre"
  | "telefono"
  | "telefono2"
  | "email"
  | "calle"
  | "cp"
  | "poblacion"
  | "fiscal_calle"
  | "fiscal_cp"
  | "fiscal_poblacion";

export type ErrorPaso1 = { campo: CampoPaso1; texto: string };

const emailValido = z.string().email();

/**
 * Lo mínimo para guardar el paso: nombre, teléfono y dirección de
 * instalación (lo mismo que `datosCompletos` del recorrido), más el formato
 * de lo que se haya escrito. DNI/CIF y email NO bloquean, como en la firma:
 * se quedan en «Qué falta».
 */
export function validarPaso1(f: FormPaso1): ErrorPaso1[] {
  const e: ErrorPaso1[] = [];
  if (f.tipo === "empresa" ? !f.razonSocial.trim() : !f.nombre.trim()) {
    e.push({ campo: "nombre", texto: f.tipo === "empresa" ? "Razón social" : "Nombre" });
  }
  if (!f.telefono.trim()) e.push({ campo: "telefono", texto: "Teléfono" });
  else if (!validatePhoneWithPrefix(f.telefono)) {
    e.push({ campo: "telefono", texto: "Teléfono con formato válido (9 cifras en España)" });
  }
  if (f.telefono2.trim() && !validatePhoneWithPrefix(f.telefono2)) {
    e.push({ campo: "telefono2", texto: "Teléfono 2 con formato válido" });
  }
  if (f.email.trim() && !emailValido.safeParse(f.email.trim()).success) {
    e.push({ campo: "email", texto: "Email válido" });
  }
  for (const x of erroresDireccion(f.direccion)) e.push(x);
  if (!f.fiscalMisma) {
    for (const x of erroresDireccion(f.fiscal)) e.push({ campo: `fiscal_${x.campo}`, texto: x.texto });
  }
  return e;
}

/**
 * Calle, código postal (5 cifras) y población: lo mínimo de una dirección
 * en el asistente. Lo usan el paso 1 y el paso «Dónde» de la prueba.
 */
export function erroresDireccion(
  d: Pick<DireccionForm, "calle" | "cp" | "poblacion">,
): Array<{ campo: "calle" | "cp" | "poblacion"; texto: string }> {
  const e: Array<{ campo: "calle" | "cp" | "poblacion"; texto: string }> = [];
  if (!d.calle.trim()) e.push({ campo: "calle", texto: "Calle" });
  if (!d.cp.trim()) e.push({ campo: "cp", texto: "Código postal" });
  else if (!/^\d{5}$/.test(d.cp.trim())) e.push({ campo: "cp", texto: "Código postal de 5 cifras" });
  if (!d.poblacion.trim()) e.push({ campo: "poblacion", texto: "Población" });
  return e;
}

// ── Hacia las acciones de siempre ─────────────────────────────────────────

const limpio = (v: string) => v.trim();
const documento = (v: string) => v.trim().toUpperCase().replace(/[\s-]/g, "");

/**
 * Campos del FormData de `createCustomerAction`, igual que los arma el alta
 * clásica (`customers/create-form.tsx`): el autónomo es `company` con
 * `is_autonomo` y su razón social es «nombre apellidos».
 */
export function camposAltaCliente(f: FormPaso1): Record<string, string> {
  const { party_kind, is_autonomo } = partyDeTipo(f.tipo);
  const nombreCompleto = `${limpio(f.nombre)} ${limpio(f.apellidos)}`.trim();
  return {
    party_kind,
    is_autonomo: is_autonomo ? "true" : "false",
    legal_name: f.tipo === "autonomo" ? nombreCompleto : f.tipo === "empresa" ? limpio(f.razonSocial) : "",
    trade_name: f.tipo === "empresa" ? limpio(f.nombreComercial) : "",
    first_name: limpio(f.nombre),
    last_name: limpio(f.apellidos),
    tax_id: documento(f.taxId),
    email: limpio(f.email),
    phone_primary: limpio(f.telefono),
    phone_secondary: limpio(f.telefono2),
    notes: f.notas.trim(),
  };
}

/**
 * Patch para `updateCustomerSafeAction` con SOLO lo que ha cambiado (la
 * acción rechaza un patch vacío y registra en el evento qué campos se
 * tocaron). null = nada que guardar. El tipo de cliente no se cambia aquí:
 * `updateCustomerAction` no admite party_kind (hay una acción aparte).
 */
export function patchCliente(c: ClientePaso1, f: FormPaso1): Record<string, string> | null {
  const deseado: Record<string, string> = {
    first_name: limpio(f.nombre),
    last_name: limpio(f.apellidos),
    email: limpio(f.email),
    phone_primary: limpio(f.telefono),
    phone_secondary: limpio(f.telefono2),
    tax_id: documento(f.taxId),
    notes: f.notas.trim(),
  };
  const tipo = tipoDeCliente(c);
  if (tipo === "empresa") {
    deseado.legal_name = limpio(f.razonSocial);
    deseado.trade_name = limpio(f.nombreComercial);
  } else if (tipo === "autonomo") {
    // Su razón social es «nombre apellidos» (alta clásica): se mantiene
    // sincronizada solo si seguía siéndolo; una razón social puesta a mano
    // no se pisa.
    const antes = `${s(c.first_name).trim()} ${s(c.last_name).trim()}`.trim();
    if (!s(c.legal_name).trim() || s(c.legal_name).trim() === antes) {
      deseado.legal_name = `${deseado.first_name} ${deseado.last_name}`.trim();
    }
  }
  const actual: Record<string, string> = {
    first_name: s(c.first_name).trim(),
    last_name: s(c.last_name).trim(),
    email: s(c.email).trim(),
    phone_primary: s(c.phone_primary).trim(),
    phone_secondary: s(c.phone_secondary).trim(),
    tax_id: s(c.tax_id).trim(),
    notes: s(c.notes).trim(),
    legal_name: s(c.legal_name).trim(),
    trade_name: s(c.trade_name).trim(),
  };
  const patch: Record<string, string> = {};
  for (const [k, v] of Object.entries(deseado)) {
    if (v !== actual[k]) patch[k] = v;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Entrada de `upsertAddressSafeAction` (sin customer_id: lo pone el servidor). */
export type EntradaDireccion = {
  id?: string;
  kind: AddressKind;
  label: string;
  is_primary: boolean;
  contact_name: string;
  contact_phone: string;
  street_type: StreetType;
  street: string;
  street_number: string;
  portal: string;
  floor: string;
  door: string;
  postal_code: string;
  city: string;
  province: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
};

export function entradaDireccion(d: DireccionForm, esPrincipal: boolean): EntradaDireccion {
  return {
    ...(d.id ? { id: d.id } : {}),
    kind: esPrincipal ? d.kind : "fiscal",
    label: d.label.trim(),
    is_primary: esPrincipal,
    contact_name: d.contact_name,
    contact_phone: d.contact_phone,
    street_type: d.street_type,
    street: d.calle.trim(),
    street_number: d.numero.trim(),
    portal: d.portal.trim(),
    floor: d.piso.trim(),
    door: d.puerta.trim(),
    postal_code: d.cp.trim(),
    city: d.poblacion.trim(),
    province: d.provincia.trim(),
    latitude: d.lat,
    longitude: d.lng,
    notes: d.notes,
  };
}

/** Clave para saber si una dirección ha cambiado desde lo guardado. */
export function claveEntrada(e: EntradaDireccion | null): string {
  return e ? JSON.stringify(e) : "";
}
