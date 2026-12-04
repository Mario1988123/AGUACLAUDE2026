/**
 * Último acceso (E2, 2026-12-04). `user_profiles.last_login_at` no se rellenaba
 * nunca. Ahora se escribe al iniciar sesión y, como las sesiones duran días, también
 * al usar el CRM, como mucho una vez cada `INTERVALO_ACCESO_MS` (así no se escribe
 * en cada navegación). Lógica pura.
 */

export const INTERVALO_ACCESO_MS = 60 * 60 * 1000;

/** ¿Hay que escribir el acceso? Sí si nunca se escribió o pasó el intervalo. */
export function debeRegistrarAcceso(
  ultimoIso: string | null | undefined,
  ahora: Date,
  intervaloMs = INTERVALO_ACCESO_MS,
): boolean {
  if (!ultimoIso) return true;
  const t = new Date(ultimoIso).getTime();
  if (Number.isNaN(t)) return true;
  return ahora.getTime() - t >= intervaloMs;
}
