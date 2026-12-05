import "server-only";

import { CADUCIDAD_DIAS, fechaCaducidad, generarToken, hashToken } from "./nucleo";

/**
 * Emisión del enlace de firma (token nuevo, caducidad, sesiones revocadas,
 * correo y evento). Fuera de los ficheros "use server" para que no sea una
 * acción llamable desde el navegador. Lo usan la firma de un contrato
 * (contracts/remote-sign-actions.ts) y el alta a distancia (alta-actions.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface SobreParaEnlace {
  id: string;
  company_id: string;
  /** null en el alta a distancia antes de que el cliente rellene sus datos. */
  contract_id: string | null;
  signer_email: string;
  signer_name: string | null;
  documento_presentado_id: string | null;
}

export async function cifrarToken(token: string): Promise<string | null> {
  try {
    const { encryptSecret } = await import("@/modules/mailing/encryption");
    return encryptSecret(token) || null;
  } catch {
    // Sin ENCRYPTION_KEY: el enlace funciona, pero no habrá recordatorios ni «Copiar enlace» después.
    return null;
  }
}

export async function urlFirma(token: string): Promise<string> {
  const { siteBaseUrl } = await import("@/shared/lib/site-url");
  return `${siteBaseUrl()}/firmar-contrato/${token}`;
}

/**
 * Pone un token nuevo al sobre (el anterior deja de valer), reinicia la
 * caducidad y los recordatorios, revoca sesiones y manda el correo.
 * `estadoInicial`: estado del sobre tras emitir (por defecto «enviado»).
 */
export async function emitirEnlace(
  admin: Admin,
  usuarioId: string,
  sobre: SobreParaEnlace,
  contratoRef: string,
  tipoEvento: "enlace_enviado" | "reenviado",
  opciones?: { sinCorreo?: boolean; prueba?: boolean },
): Promise<{ sign_url: string; correo_ok: boolean; correo_error: string | null }> {
  const token = generarToken();
  const ahora = new Date();
  const expira = fechaCaducidad(ahora);
  const { error } = await admin
    .from("contract_remote_signatures")
    .update({
      token: null,
      token_hash: hashToken(token),
      token_cifrado: await cifrarToken(token),
      sent_at: ahora.toISOString(),
      expires_at: expira.toISOString(),
      estado: "enviado",
      opened_at: null,
      verificado_email_at: null,
      recordatorios_enviados: 0,
      ultimo_recordatorio_at: null,
      // Documento nuevo: si el contrato cambió, el firmante verá el actual.
      documento_presentado_id: null,
      documento_presentado_sha256: null,
    })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("signed_at", null)
    .is("cancelled_at", null);
  if (error) throw new Error(error.message);

  const { revocarSesiones } = await import("./sesion-servidor");
  const { registrarEventoFirmaSeguro } = await import("./eventos-servidor");
  await revocarSesiones(admin, sobre.company_id, sobre.id);
  if (sobre.documento_presentado_id) {
    await registrarEventoFirmaSeguro(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "documento_sustituido",
      actor: "empresa",
      actorUserId: usuarioId,
      datos: { document_id: sobre.documento_presentado_id },
    });
  }

  const signUrl = await urlFirma(token);
  let correo: { ok: true; outboxId: string } | { ok: false; error: string };
  if (opciones?.sinCorreo) {
    correo = { ok: false, error: "Sin correo: el comercial copia el enlace" };
  } else {
    const { enviarCorreoEnlace } = await import("./correo-servidor");
    try {
      correo = await enviarCorreoEnlace(admin, {
        companyId: sobre.company_id,
        contractId: sobre.contract_id,
        to: sobre.signer_email,
        toName: sobre.signer_name,
        contratoRef,
        signUrl,
        token,
        diasParaCaducar: CADUCIDAD_DIAS,
        senderUserId: usuarioId,
        prueba: opciones?.prueba === true,
      });
    } catch (e) {
      correo = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: tipoEvento,
    actor: "empresa",
    actorUserId: usuarioId,
    datos: {
      destino: sobre.signer_email,
      caduca: expira.toISOString(),
      correo_ok: correo.ok,
      ...(opciones?.sinCorreo ? { solo_copiar_enlace: true } : {}),
      ...(correo.ok ? { outbox_id: correo.outboxId } : { error: correo.error.slice(0, 200) }),
    },
  });
  return { sign_url: signUrl, correo_ok: correo.ok, correo_error: correo.ok ? null : correo.error };
}
