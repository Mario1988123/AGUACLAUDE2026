/**
 * ¿Se puede instalar con este contrato? (Superauditoría 2026-12-03, I6).
 *
 * Regla única para el parte clásico (`installation-wizard.tsx`), el parte
 * nuevo (`parte/estado.ts`) y el servidor (`startInstallationAction`):
 *  - signed / active / validated → firmado.
 *  - pending_data CON signed_at → firmado, pero con datos por validar (el
 *    IBAN, normalmente). Se puede instalar: la activación ya la resuelve la
 *    promoción a signed (commit 85cad09).
 *  - cualquier otro estado (draft, pending_signature, pending_data sin firma,
 *    cancelled…) → sin firmar: no se instala.
 *
 * Función pura, sin imports: el test de paridad la puede leer.
 */

export const ESTADOS_CONTRATO_FIRMADO = ["signed", "active", "validated"] as const;

export type FirmaParaInstalar = "firmado" | "firmado_faltan_datos" | "sin_firmar";

export function firmaParaInstalar(
  status: string | null | undefined,
  signedAt: string | null | undefined,
): FirmaParaInstalar | null {
  if (!status) return null;
  if ((ESTADOS_CONTRATO_FIRMADO as readonly string[]).includes(status)) return "firmado";
  if (status === "pending_data" && signedAt) return "firmado_faltan_datos";
  return "sin_firmar";
}

/** Texto para el técnico cuando el contrato está firmado con datos pendientes. */
export const TEXTO_FIRMADO_FALTAN_DATOS =
  "Contrato firmado. La oficina tiene pendiente validar el IBAN; puedes instalar igualmente.";
