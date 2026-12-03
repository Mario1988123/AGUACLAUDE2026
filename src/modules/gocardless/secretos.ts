import "server-only";
import { decryptSecret, encryptSecret } from "@/modules/mailing/encryption";
import { esSecretoCifrado } from "./secretos-formato";

/**
 * Token de acceso y secreto del webhook de GoCardless cifrados en la base de
 * datos con ENCRYPTION_KEY, como la contraseña SMTP y el token de WhatsApp de
 * captación (auditoría 2026-12-03, M5). Con un token live en claro, cualquier
 * copia o volcado de la base permitiría crear cargos.
 */
export function cifrarSecretoGc(valor: string | null | undefined): string | null {
  if (!valor) return null;
  return esSecretoCifrado(valor) ? valor : encryptSecret(valor);
}

/** Lee un secreto guardado: descifra si está cifrado; si es antiguo, tal cual. */
export function leerSecretoGc(valor: string | null | undefined): string | null {
  if (!valor) return null;
  return esSecretoCifrado(valor) ? decryptSecret(valor) : valor;
}
