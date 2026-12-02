/**
 * Domiciliación del pago inicial en el asistente AS (plan
 * docs/PLAN_DOMICILIACION_DIRECCIONES_ANEXO.md, bloque A, con las respuestas
 * de Mario del 2026-12-02):
 *
 * - El circuito es GoCardless, único. La remesa SEPA en XML no se usa.
 * - Solo se ofrece si la empresa tiene GoCardless activo
 *   (`gocardless_settings.enabled`).
 * - El cargo lo lanza administración a mano, con el botón de siempre.
 * - Vale para cualquier modalidad, y el técnico puede cobrarlo en mano en la
 *   instalación (entonces deja de estar domiciliado).
 *
 * Funciones puras: sin BD, sin React.
 */

export const TEXTO_SIN_GOCARDLESS = "Tu empresa no tiene GoCardless configurado";

/** Estados de mandato GoCardless que ya sirven para cobrar (como `listActiveMandatesForCustomer`). */
export const ESTADOS_MANDATO_FIRMADO = ["active", "submitted", "pending_submission"] as const;

export type EstadoMandato =
  | { estado: "firmado"; banco: string | null; iban4: string | null }
  | { estado: "enlace_enviado"; enlace: string; creadoEn: string }
  | { estado: "sin_enviar" };

export type EstadoDomiciliacion = {
  /** La empresa tiene GoCardless activo: se puede domiciliar. */
  disponible: boolean;
  /** Autorización (mandato GoCardless) del cliente. */
  mandato: EstadoMandato;
};

export const DOMICILIACION_NO_DISPONIBLE: EstadoDomiciliacion = {
  disponible: false,
  mandato: { estado: "sin_enviar" },
};

type FilaMandato = { status: string; bank_name: string | null; iban_last4: string | null; created_at: string };
type FilaFlujo = { status: string; redirect_url: string; created_at: string };

/**
 * Estado de la autorización del cliente:
 * - firmado: tiene un mandato que ya sirve para cobrar (el más reciente);
 * - enlace enviado: hay un enlace de firma generado y sin completar (el más
 *   reciente); el CRM no sabe si el cliente lo abrió;
 * - sin enviar: nada de lo anterior.
 */
export function estadoMandatoGc(mandatos: FilaMandato[], flujos: FilaFlujo[]): EstadoMandato {
  const porFecha = <T extends { created_at: string }>(l: T[]) =>
    [...l].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const firmado = porFecha(mandatos).find((m) => (ESTADOS_MANDATO_FIRMADO as readonly string[]).includes(m.status));
  if (firmado) return { estado: "firmado", banco: firmado.bank_name, iban4: firmado.iban_last4 };
  const abierto = porFecha(flujos).find((f) => f.status === "created" && f.redirect_url);
  if (abierto) return { estado: "enlace_enviado", enlace: abierto.redirect_url, creadoEn: abierto.created_at };
  return { estado: "sin_enviar" };
}

export const TEXTO_ESTADO_MANDATO: Record<EstadoMandato["estado"], string> = {
  sin_enviar: "Sin enviar",
  enlace_enviado: "Enlace enviado",
  firmado: "Firmada",
};

/** Mensaje de WhatsApp con el enlace de firma. */
export function mensajeWhatsappMandato(nombreCliente: string, enlace: string): string {
  const saludo = nombreCliente.trim() ? `Hola, ${nombreCliente.trim()}.` : "Hola.";
  return `${saludo} Para domiciliar el pago, firma la autorización bancaria en este enlace seguro de GoCardless: ${enlace}`;
}

/**
 * Enlace wa.me. Con un móvil español de 9 cifras antepone el 34; con «+» o
 * «00» usa el número tal cual. Sin teléfono válido, wa.me sin número (el
 * comercial elige el contacto en WhatsApp).
 */
export function enlaceWhatsapp(telefono: string | null | undefined, mensaje: string): string {
  const crudo = (telefono ?? "").trim();
  let digitos = crudo.replace(/\D/g, "");
  if (crudo.startsWith("00")) digitos = digitos.slice(2);
  else if (!crudo.startsWith("+") && digitos.length === 9) digitos = `34${digitos}`;
  const texto = `text=${encodeURIComponent(mensaje)}`;
  return digitos.length >= 8 ? `https://wa.me/${digitos}?${texto}` : `https://wa.me/?${texto}`;
}

/** «hace 5 min», «hace 2 h», «hace 3 días»: antigüedad del enlace. */
export function haceCuanto(desdeIso: string, ahora: Date = new Date()): string {
  const min = Math.max(0, Math.round((ahora.getTime() - new Date(desdeIso).getTime()) / 60000));
  if (min < 1) return "ahora mismo";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} ${d === 1 ? "día" : "días"}`;
}
