/**
 * ¿Este valor ya está cifrado con encryptSecret (formato `v1:iv:tag:texto`)?
 * Sirve para leer a la vez filas antiguas en claro y filas nuevas cifradas
 * mientras no se pasa el script de datos (auditoría 2026-12-03, M5).
 */
export function esSecretoCifrado(valor: string | null | undefined): boolean {
  return !!valor && /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(valor);
}
