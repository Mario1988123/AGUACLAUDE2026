"use server";

import { headers } from "next/headers";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { checkRate } from "@/shared/lib/rate-limit";
import { verificarPorHuella } from "./verificacion-servidor";
import { normalizarHuella, type DocumentoVerificado } from "./verificacion";

/**
 * Acción PÚBLICA (sin sesión) de /verificar/huella: ¿esta huella SHA-256 es
 * de un documento firmado a distancia? La huella es la credencial (256 bits:
 * no se puede adivinar) y solo devuelve datos mínimos. Límite por IP como
 * freno a abusos (en memoria, por instancia).
 */
export async function verificarHuellaAction(
  huella: string,
): Promise<{ ok: true; resultados: Array<DocumentoVerificado & { coincide: "final" | "presentado" }> } | { ok: false; error: string }> {
  try {
    const h = normalizarHuella(huella);
    if (!h) return { ok: false, error: "La huella son 64 caracteres hexadecimales (0-9, a-f)." };
    const cab = await headers();
    const ip = (cab.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "sin-ip";
    if (!checkRate(`verificar-huella:${ip}`, 30, 60_000)) {
      return { ok: false, error: "Demasiadas comprobaciones seguidas. Espera un minuto." };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    return { ok: true, resultados: await verificarPorHuella(admin, h) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
