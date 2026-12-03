import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): emite el token público
// con el que el cliente abre su enlace de confirmación. Solo lo llaman
// el envío del aviso de instalación (confirmation-send-actions.ts); nunca el navegador.

import { randomBytes } from "crypto";
import { createAdminClient } from "@/shared/lib/supabase/admin";

/**
 * Genera (o reutiliza si ya existe vigente) un token público para que el
 * cliente confirme/reagende/posponga su instalación vía email. 30 días.
 */
export async function ensureInstallationConfirmationToken(
  installationId: string,
): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: existing } = await admin
      .from("installation_confirmation_tokens")
      .select("token, expires_at, used_at")
      .eq("installation_id", installationId)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (existing) return (existing as { token: string }).token;
    const token = randomBytes(24).toString("base64url");
    const expires = new Date(Date.now() + 30 * 86400_000).toISOString();
    const { error } = await admin
      .from("installation_confirmation_tokens")
      .insert({ installation_id: installationId, token, expires_at: expires });
    if (error) return null;
    return token;
  } catch {
    return null;
  }
}
