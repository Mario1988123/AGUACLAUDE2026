/**
 * Segundo factor (TOTP de Supabase). Auditoría 2026-12-03, I6.
 *
 * Reglas:
 *  - Quien tiene un factor verificado tiene que entrar con nivel aal2: si su
 *    sesión es aal1 (solo contraseña) se le pide el código.
 *  - Superadmin: obligatorio SOLO si la variable de entorno
 *    MFA_OBLIGATORIO_SUPERADMIN=true. Por defecto es opcional: Supabase no da
 *    códigos de recuperación y perder el móvil dejaría a Mario fuera sin otra
 *    salida que borrar el factor a mano en la base de datos.
 *  - Resto de usuarios (admin incluido): opcional, desde Mi perfil.
 *
 * Función pura para poder probarla sin sesión.
 */

export interface FactorAuth {
  status?: string | null;
  factor_type?: string | null;
}

export type DecisionSegundoFactor = "ok" | "verificar" | "dar_de_alta";

export const RUTA_VERIFICAR_ACCESO = "/verificar-acceso";
export const RUTA_SEGUNDO_FACTOR = "/segundo-factor";

export function tieneFactorVerificado(factores: FactorAuth[] | null | undefined): boolean {
  return (factores ?? []).some((f) => f.status === "verified");
}

export function decidirSegundoFactor(entrada: {
  factores: FactorAuth[] | null | undefined;
  /** Claim `aal` del token de acceso. */
  aal: unknown;
  isSuperadmin: boolean;
  obligatorioSuperadmin: boolean;
}): DecisionSegundoFactor {
  if (tieneFactorVerificado(entrada.factores)) {
    return entrada.aal === "aal2" ? "ok" : "verificar";
  }
  if (entrada.isSuperadmin && entrada.obligatorioSuperadmin) return "dar_de_alta";
  return "ok";
}

/** Solo rutas internas para el `next` (nada de //otro-dominio o http:). */
export function siguienteSeguro(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
