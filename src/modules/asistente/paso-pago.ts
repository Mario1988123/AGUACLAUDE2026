/**
 * Paso 3 «Datos de pago» del asistente AS (fase 7, sección 18 del diseño).
 *
 * El IBAN y el titular de la cuenta del cliente. Se guarda con
 * `createBankAccountSafeAction` (la misma acción y la misma validación de
 * IBAN que la ficha clásica y el modal de firma). El mandato SEPA no va aquí:
 * lo firma el cliente en el paso 4.
 *
 * Funciones puras: sin BD, sin React.
 */

import { checkIbanLive, isPendingIban } from "@/shared/lib/validations/iban-partial";
import type { FaltaItem } from "./tipos";

/**
 * ¿Hace falta IBAN con este plan? En lo clásico (`getContractPreSignReadiness`
 * y el modal de firma) es obligatorio con cuotas (`rental`, `renting`) y
 * opcional al contado (`cash`). [decide] Lo que no es contado (financiada o
 * plan desconocido) se trata como obligatorio: es lo conservador.
 */
export function ibanObligatorio(plan: string | null | undefined): boolean {
  return plan !== "cash";
}

/** Cuenta bancaria del cliente tal como la devuelve `listBankAccounts`. */
export type CuentaPago = {
  id: string;
  /** Siempre enmascarado (`ibanEnmascarado`): el navegador no recibe el IBAN entero. */
  iban: string;
  titular: string | null;
  banco: string | null;
  /** ES00 o sin validar: «IBAN pendiente», como en la ficha. */
  pendiente: boolean;
};

export type UsoCuenta = "existente" | "nueva";

export type EstadoPago = {
  uso: UsoCuenta;
  iban: string;
  titular: string;
  banco: string;
};

export type CampoPago = "iban" | "titular";

/** Lo que se escribe en el campo, normalizado como lo valida el CRM. */
export function ibanLimpio(v: string): string {
  return v.trim().toUpperCase().replace(/[\s-]/g, "");
}

/** Agrupa de cuatro en cuatro para leerlo en voz alta con el cliente. */
export function ibanAgrupado(v: string): string {
  return ibanLimpio(v).replace(/(.{4})(?=.)/g, "$1 ");
}

/**
 * IBAN tal como sale del servidor hacia el asistente (auditoría 2026-12-03,
 * M4): solo los 4 primeros y los 4 últimos. El campo de edición empieza
 * vacío, así que el navegador nunca necesita el IBAN entero.
 */
export function ibanEnmascarado(iban: string): string {
  const v = ibanLimpio(iban ?? "");
  if (v.length <= 8) return v;
  return v.slice(0, 4) + "*".repeat(v.length - 8) + v.slice(-4);
}

/** Lo que se enseña de una cuenta guardada: nunca el IBAN entero. */
export function ibanVisible(iban: string, pendiente: boolean): string {
  if (pendiente || isPendingIban(iban)) return "ES00 · pendiente";
  const v = ibanLimpio(iban);
  if (v.length < 8) return v;
  return `${v.slice(0, 4)} •••• •••• •••• ${v.slice(-4)}`;
}

/** Titular por defecto: el propio cliente (como la ficha clásica). */
export function titularPorDefecto(c: {
  party_kind: "individual" | "company";
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
}): string {
  if (c.party_kind === "company") return (c.legal_name || c.trade_name || "").trim();
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim();
}

export function estadoInicialPago(cuenta: CuentaPago | null, titular: string): EstadoPago {
  return { uso: cuenta ? "existente" : "nueva", iban: "", titular, banco: "" };
}

/** Estado del IBAN escrito: la misma comprobación que `IbanInput`. */
export function estadoIban(v: string) {
  return checkIbanLive(ibanLimpio(v));
}

/** Aviso bajo el campo IBAN mientras se escribe (no bloquea por sí solo). */
export function avisoIban(v: string): string | null {
  if (!ibanLimpio(v)) return null;
  const c = estadoIban(v);
  if (c.state === "invalid_dc") return `El dígito de control no cuadra: debería ser ES${c.expected}…`;
  if (c.state === "invalid") return "El IBAN no tiene un formato válido.";
  if (c.state === "pending") return "IBAN pendiente (ES00): se guarda y hay que completarlo antes de la firma.";
  return null;
}

/** ¿Se va a guardar una cuenta nueva al pulsar «Siguiente»? */
export function vaAGuardar(e: EstadoPago, cuenta: CuentaPago | null, obligatorio: boolean): boolean {
  if (cuenta && e.uso === "existente") return false;
  // Al contado sin nada escrito, se sigue sin IBAN (como el modal de firma).
  return obligatorio || Boolean(ibanLimpio(e.iban));
}

/** Errores que bloquean «Siguiente», en el orden de la pantalla. */
export function validarPago(
  e: EstadoPago,
  cuenta: CuentaPago | null,
  obligatorio: boolean,
): Array<{ campo: CampoPago; texto: string }> {
  if (!vaAGuardar(e, cuenta, obligatorio)) return [];
  const errores: Array<{ campo: CampoPago; texto: string }> = [];
  const c = estadoIban(e.iban);
  if (!ibanLimpio(e.iban)) errores.push({ campo: "iban", texto: "IBAN" });
  else if (c.state !== "valid" && c.state !== "pending") errores.push({ campo: "iban", texto: "IBAN válido" });
  // [decide] El titular es obligatorio en el asistente (en lo clásico es
  // opcional): viene relleno con el cliente y el mandato lo necesita.
  if (!e.titular.trim()) errores.push({ campo: "titular", texto: "Titular de la cuenta" });
  return errores;
}

/** «Qué falta» del paso 3: sale de `validarPago` (Regla de la Matriz). */
export function queFaltaPaso3(e: EstadoPago, cuenta: CuentaPago | null, obligatorio: boolean): FaltaItem[] {
  if (!vaAGuardar(e, cuenta, obligatorio)) {
    return cuenta && e.uso === "existente"
      ? [{ clave: "iban", texto: "Cuenta bancaria", hecho: true }]
      : [];
  }
  const errores = validarPago(e, cuenta, obligatorio);
  const de = (c: CampoPago) => errores.find((x) => x.campo === c);
  return [
    { clave: "iban", texto: de("iban")?.texto ?? "IBAN", hecho: !de("iban") },
    { clave: "titular", texto: "Titular de la cuenta", hecho: !de("titular") },
  ];
}

/** Lo que recibe `createBankAccountSafeAction` (la cuenta queda principal). */
export function entradaCuenta(e: EstadoPago, customerId: string) {
  return {
    customer_id: customerId,
    iban: ibanLimpio(e.iban),
    account_holder_name: e.titular.trim(),
    bank_name: e.banco.trim(),
    is_primary: true,
  };
}
