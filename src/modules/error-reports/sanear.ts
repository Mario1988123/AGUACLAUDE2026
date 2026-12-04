/**
 * Limpia los datos personales de un mensaje de error antes de guardarlo en
 * `error_reports` (auditoría 2026-12-03, M1/I3). El panel lo ve el
 * superadmin, que es de otra empresa (encargado del tratamiento), y antes se
 * guardaban mensajes como `Duplicado: email ya registrado en cliente "Nombre"
 * (asignado a Comercial)`.
 *
 * Se quita: lo entrecomillado, el «asignado a …», correos, teléfonos,
 * DNI/NIE/CIF e IBAN. Lo demás (el tipo de error) se conserva para poder
 * agrupar y arreglar.
 */
import { enmascararIbans } from "@/shared/lib/validations/datos-sensibles";

export const OCULTO = "…";

export function sanearMensajeError(mensaje: string): string {
  let m = enmascararIbans(mensaje).texto.replace(/\b[A-Z]{2}\d{2} \*{4} \w{4}\b/g, "[IBAN]");
  // Entrecomillados: nombres de clientes, leads, productos escritos a mano.
  m = m
    .replace(/"[^"\n]{1,200}"/g, `"${OCULTO}"`)
    .replace(/«[^»\n]{1,200}»/g, `«${OCULTO}»`)
    .replace(/“[^”\n]{1,200}”/g, `“${OCULTO}”`);
  // «(asignado a Nombre Apellido)»
  m = m.replace(/\(asignad[oa] a [^)]{1,120}\)/gi, `(asignado a ${OCULTO})`);
  // Textos de duplicado de A6 (2026-12-04): «(lo lleva Nombre)» y
  // «otro comercial (Nombre)».
  m = m.replace(/\(lo lleva [^)]{1,120}\)/gi, `(lo lleva ${OCULTO})`);
  m = m.replace(/otro comercial \([^)]{1,120}\)/gi, `otro comercial (${OCULTO})`);
  // Correos.
  m = m.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[correo]");
  // Teléfonos (9 cifras españolas, con o sin +34 y separadores). Antes que
  // los documentos: 9 cifras seguidas son un teléfono, no un DNI.
  m = m.replace(/(?:\+34[\s-]?)?\b[6789]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/g, "[teléfono]");
  // DNI / NIE / CIF.
  m = m.replace(/\b(?:[XYZxyz]\d{7}|\d{8}|[ABCDEFGHJNPQRSUVWabcdefghjnpqrsuvw]\d{7})[-\s]?[A-Za-z0-9]\b/g, "[documento]");
  return m;
}
