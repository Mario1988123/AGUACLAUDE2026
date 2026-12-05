import "server-only";

import { registrarEventoFirmaSeguro } from "./eventos-servidor";
import { recordatorioQueToca } from "./nucleo";
import { esCondicionesPrueba } from "./alta";

/**
 * Tareas de la firma a distancia en el cron HORARIO (sin cron nuevo):
 *  1) Caducados: marca estado «caducado» y deja el evento en la pista (el
 *     enlace ya no servía desde expires_at; esto solo lo deja anotado).
 *  2) Recordatorios a los días 2 y 5 (máx. 2), solo de 10 a 19 h de Madrid.
 *  3) Red de seguridad: sella los sobres firmados que se quedaron sin
 *     documento final (fallo puntual al firmar).
 *  4) Sello de tiempo RFC 3161 (fase 3): reintenta los pendientes (la TSA
 *     gratuita falló o tardó más de 8 s al firmar).
 * Solo empresas en servicio. Lotes acotados: lo que no quepa, a la hora siguiente.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const LOTE = 50;

export async function tareasFirmaRemota(
  admin: Admin,
  empresas: string[],
  horaMadrid: number,
): Promise<{ caducados: number; recordatorios: number; sellados: number; sellosTiempo: number; errores: string[] }> {
  const out = { caducados: 0, recordatorios: 0, sellados: 0, sellosTiempo: 0, errores: [] as string[] };
  if (empresas.length === 0) return out;
  const ahora = new Date();

  // 1) Caducados.
  try {
    const { data, error } = await admin
      .from("contract_remote_signatures")
      .select("id, company_id")
      .in("company_id", empresas)
      .is("signed_at", null)
      .is("cancelled_at", null)
      .lte("expires_at", ahora.toISOString())
      .in("estado", ["enviado", "abierto", "verificado", "datos_completos"])
      .limit(LOTE);
    if (error) throw new Error(error.message);
    for (const s of (data ?? []) as Array<{ id: string; company_id: string }>) {
      const { data: hecho } = await admin
        .from("contract_remote_signatures")
        .update({ estado: "caducado" })
        .eq("id", s.id)
        .eq("company_id", s.company_id)
        .is("signed_at", null)
        .in("estado", ["enviado", "abierto", "verificado", "datos_completos"])
        .select("id");
      if (!hecho?.length) continue;
      await admin
        .from("firma_sesiones")
        .update({ revocada_at: ahora.toISOString() })
        .eq("sobre_id", s.id)
        .eq("company_id", s.company_id)
        .is("revocada_at", null);
      await registrarEventoFirmaSeguro(admin, { companyId: s.company_id, sobreId: s.id, tipo: "caducado", actor: "sistema" });
      // Alta a distancia (fase 6): contrato sin firmar cancelado y cliente
      // «sin firmar» dado de baja (borrado lógico). Fail-soft.
      try {
        const { limpiarAltaCaducada } = await import("./alta-servidor");
        await limpiarAltaCaducada(admin, s.company_id, s.id);
      } catch (e) {
        out.errores.push(`alta caducada ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      out.caducados++;
    }
  } catch (e) {
    out.errores.push(`caducados: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 2) Recordatorios (horario razonable).
  if (horaMadrid >= 10 && horaMadrid <= 19) {
    try {
      const hace2dias = new Date(ahora.getTime() - 2 * 86_400_000).toISOString();
      const { data, error } = await admin
        .from("contract_remote_signatures")
        .select("id, company_id, contract_id, signer_email, signer_name, sent_at, expires_at, signed_at, cancelled_at, estado, opened_at, recordatorios_enviados, token_cifrado, tipo, condiciones_snapshot")
        .in("company_id", empresas)
        .is("signed_at", null)
        .is("cancelled_at", null)
        .gt("expires_at", ahora.toISOString())
        .lt("recordatorios_enviados", 2)
        .lte("sent_at", hace2dias)
        .not("token_cifrado", "is", null)
        .limit(LOTE);
      if (error) throw new Error(error.message);
      type Fila = {
        id: string;
        company_id: string;
        contract_id: string | null;
        signer_email: string;
        signer_name: string | null;
        sent_at: string;
        expires_at: string;
        signed_at: string | null;
        cancelled_at: string | null;
        estado: string | null;
        opened_at: string | null;
        recordatorios_enviados: number | null;
        token_cifrado: string;
        tipo?: string | null;
        condiciones_snapshot?: unknown;
      };
      const { decryptSecret } = await import("@/modules/mailing/encryption");
      const { siteBaseUrl } = await import("@/shared/lib/site-url");
      const { enviarCorreoEnlace } = await import("./correo-servidor");
      for (const s of (data ?? []) as Fila[]) {
        const numero = recordatorioQueToca(s, ahora);
        if (!numero) continue;
        // Se apunta ANTES de enviar (update condicional): dos crons a la vez no duplican.
        const { data: marcado } = await admin
          .from("contract_remote_signatures")
          .update({ recordatorios_enviados: numero, ultimo_recordatorio_at: ahora.toISOString() })
          .eq("id", s.id)
          .eq("company_id", s.company_id)
          .eq("recordatorios_enviados", s.recordatorios_enviados ?? 0)
          .select("id");
        if (!marcado?.length) continue;
        let token: string;
        try {
          token = decryptSecret(s.token_cifrado);
        } catch {
          continue;
        }
        // Alta a distancia sin datos todavía: aún no hay contrato.
        const { data: c } = s.contract_id
          ? await admin
              .from("contracts")
              .select("reference_code")
              .eq("id", s.contract_id)
              .eq("company_id", s.company_id)
              .maybeSingle()
          : { data: null };
        const dias = Math.max(1, Math.ceil((new Date(s.expires_at).getTime() - ahora.getTime()) / 86_400_000));
        const r = await enviarCorreoEnlace(admin, {
          companyId: s.company_id,
          contractId: s.contract_id,
          to: s.signer_email,
          toName: s.signer_name,
          contratoRef: (c as { reference_code: string | null } | null)?.reference_code ?? "",
          signUrl: `${siteBaseUrl()}/firmar-contrato/${token}`,
          token,
          diasParaCaducar: dias,
          recordatorio: numero,
          prueba: s.tipo === "alta" && esCondicionesPrueba(s.condiciones_snapshot),
        });
        await registrarEventoFirmaSeguro(admin, {
          companyId: s.company_id,
          sobreId: s.id,
          tipo: "recordatorio",
          actor: "sistema",
          datos: r.ok ? { numero, correo_ok: true, outbox_id: r.outboxId } : { numero, correo_ok: false, error: r.error.slice(0, 200) },
        });
        if (r.ok) out.recordatorios++;
      }
    } catch (e) {
      out.errores.push(`recordatorios: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 3) Firmados sin documento final (últimos 7 días, con 5 min de margen).
  try {
    const { data, error } = await admin
      .from("contract_remote_signatures")
      .select("id, company_id")
      .in("company_id", empresas)
      .not("signed_at", "is", null)
      .is("documento_final_id", null)
      .not("documento_presentado_id", "is", null)
      .gte("signed_at", new Date(ahora.getTime() - 7 * 86_400_000).toISOString())
      .lte("signed_at", new Date(ahora.getTime() - 5 * 60_000).toISOString())
      .limit(10);
    if (error) throw new Error(error.message);
    const { sellarSobre } = await import("./documento-servidor");
    for (const s of (data ?? []) as Array<{ id: string; company_id: string }>) {
      const r = await sellarSobre(admin, s.company_id, s.id, { selloTiempo: false });
      if (r.ok && !r.yaSellado) out.sellados++;
      if (!r.ok) out.errores.push(`sellar ${s.id}: ${r.error}`);
    }
  } catch (e) {
    out.errores.push(`sellar: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 4) Sellos de tiempo pendientes.
  try {
    const { reintentarSellosTiempo } = await import("./sello-tiempo-servidor");
    const r = await reintentarSellosTiempo(admin, empresas);
    out.sellosTiempo = r.sellados;
    out.errores.push(...r.errores);
  } catch (e) {
    out.errores.push(`sellos de tiempo: ${e instanceof Error ? e.message : String(e)}`);
  }

  return out;
}
