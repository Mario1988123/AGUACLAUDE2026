import "server-only";

import { registrarEventoFirma, registrarEventoFirmaSeguro, leerEventosFirma } from "./eventos-servidor";
import { CASILLA_ACEPTO, sha256Hex, describirDispositivo, MOTIVO_GEO, type GeoEstado } from "./nucleo";
import { CASILLA_CONFORME_PRUEBA, CASILLA_PRIVACIDAD_PRUEBA, CASILLA_SOLICITUD_EXPRESA } from "./textos";
import type { Sobre } from "./sesion-servidor";

/**
 * Ficheros congelados de la firma a distancia (bucket privado
 * `firma-documentos`, ruta {company_id}/{sobre_id}/…):
 *
 *  - PRESENTADO: el PDF del contrato tal como lo ve el firmante. Se genera
 *    una vez y ya no se regenera; si los datos del contrato cambian, la
 *    empresa usa «Reenviar» y se congela otro.
 *  - FINAL: presentado + hoja de firma + certificado. Es el contrato firmado:
 *    se sirve SIEMPRE desde el fichero, nunca regenerado desde datos vivos.
 *
 * Nunca se hace upsert: un fichero escrito no se sobrescribe.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const BUCKET_FIRMA = "firma-documentos";

async function descargar(admin: Admin, ruta: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(BUCKET_FIRMA).download(ruta);
  if (error || !data) throw new Error(`No se pudo leer el documento: ${error?.message ?? "vacío"}`);
  return new Uint8Array(await (data as Blob).arrayBuffer());
}

/** Lee un documento congelado y comprueba que su huella sigue siendo la guardada. */
export async function leerDocumentoCongelado(
  admin: Admin,
  companyId: string,
  documentId: string,
  shaEsperado: string | null,
): Promise<Uint8Array> {
  const { data, error } = await admin
    .from("documents")
    .select("storage_bucket, storage_path")
    .eq("id", documentId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error || !data) throw new Error("Documento no encontrado");
  const d = data as { storage_bucket: string; storage_path: string };
  if (d.storage_bucket !== BUCKET_FIRMA) throw new Error("Documento fuera del almacén de firmas");
  const bytes = await descargar(admin, d.storage_path);
  if (shaEsperado && sha256Hex(bytes) !== shaEsperado) {
    throw new Error("La huella del documento guardado no coincide con la registrada");
  }
  return bytes;
}

async function guardarFichero(
  admin: Admin,
  a: {
    companyId: string;
    /** Contrato; en la prueba gratuita a distancia (sin contrato), el cliente. */
    sujeto: { tipo: "contract" | "customer"; id: string };
    ruta: string;
    bytes: Uint8Array;
    kind: string;
    filename: string;
  },
): Promise<{ documentId: string; bytes: Uint8Array }> {
  let bytes = a.bytes;
  const { error: upErr } = await admin.storage
    .from(BUCKET_FIRMA)
    .upload(a.ruta, Buffer.from(bytes), { contentType: "application/pdf", upsert: false });
  if (upErr) {
    // Otro proceso ya lo escribió (reintento del cron a la vez): se usa ese.
    const yaExiste = /exist|duplicate/i.test(upErr.message ?? "");
    if (!yaExiste) throw new Error(`Almacenamiento: ${upErr.message}`);
    bytes = await descargar(admin, a.ruta);
  }
  const { data: doc, error: docErr } = await admin
    .from("documents")
    .select("id")
    .eq("storage_bucket", BUCKET_FIRMA)
    .eq("storage_path", a.ruta)
    .maybeSingle();
  if (docErr) throw new Error(docErr.message);
  if (doc) return { documentId: (doc as { id: string }).id, bytes };
  const { data: nuevo, error: insErr } = await admin
    .from("documents")
    .insert({
      company_id: a.companyId,
      subject_type: a.sujeto.tipo,
      subject_id: a.sujeto.id,
      kind: a.kind,
      filename: a.filename,
      storage_bucket: BUCKET_FIRMA,
      storage_path: a.ruta,
      mime_type: "application/pdf",
      size_bytes: bytes.length,
    })
    .select("id")
    .single();
  if (insErr) throw new Error(insErr.message);
  return { documentId: (nuevo as { id: string }).id, bytes };
}

/**
 * Devuelve el PDF presentado del sobre; lo congela la primera vez. Solo para
 * sobres pendientes (quien llama lo ha comprobado).
 */
export async function documentoPresentado(
  admin: Admin,
  sobre: Sobre,
): Promise<{ bytes: Uint8Array; sha256: string; documentId: string }> {
  if (sobre.documento_presentado_id) {
    const bytes = await leerDocumentoCongelado(
      admin,
      sobre.company_id,
      sobre.documento_presentado_id,
      sobre.documento_presentado_sha256,
    );
    return { bytes, sha256: sobre.documento_presentado_sha256 ?? sha256Hex(bytes), documentId: sobre.documento_presentado_id };
  }

  // Alta a distancia: el contrato existe solo cuando el cliente ha rellenado
  // sus datos. En la PRUEBA GRATUITA a distancia no hay contrato: se presentan
  // las condiciones de la prueba (Mario 2026-12-05).
  const contractId = sobre.contract_id;
  const prueba = contractId ? null : await datosPruebaDelSobre(admin, sobre);
  if (!contractId && !prueba) throw new Error("Este envío todavía no tiene contrato");
  let generado: Uint8Array;
  if (prueba) {
    const { generarPdfPruebaRemota } = await import("./documento-prueba-servidor");
    generado = await generarPdfPruebaRemota(admin, {
      companyId: sobre.company_id,
      codigo: sobre.codigo,
      customerId: prueba.customerId,
      direccionId: prueba.direccionId,
      condiciones: prueba.condiciones,
    });
  } else {
    const { generateContractPdfForCompany } = await import("@/modules/contracts/pdf-generator");
    generado = await generateContractPdfForCompany(contractId!, sobre.company_id);
  }
  const ruta = `${sobre.company_id}/${sobre.id}/presentado-${Date.now()}.pdf`;
  const { documentId, bytes } = await guardarFichero(admin, {
    companyId: sobre.company_id,
    sujeto: prueba ? { tipo: "customer", id: prueba.customerId } : { tipo: "contract", id: contractId! },
    ruta,
    bytes: generado,
    kind: prueba ? "free_trial.presented_pdf" : "contract.presented_pdf",
    filename: prueba ? `prueba-presentada-${sobre.codigo ?? sobre.id}.pdf` : `contrato-presentado-${sobre.codigo ?? sobre.id}.pdf`,
  });
  const sha256 = sha256Hex(bytes);

  // Solo uno gana: si otra petición lo congeló a la vez, se usa el suyo.
  const { data: marcado, error } = await admin
    .from("contract_remote_signatures")
    .update({ documento_presentado_id: documentId, documento_presentado_sha256: sha256 })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("documento_presentado_id", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!marcado?.length) {
    await admin.from("documents").update({ deleted_at: new Date().toISOString() }).eq("id", documentId).eq("company_id", sobre.company_id);
    const { data: otro } = await admin
      .from("contract_remote_signatures")
      .select("documento_presentado_id, documento_presentado_sha256")
      .eq("id", sobre.id)
      .eq("company_id", sobre.company_id)
      .maybeSingle();
    const o = otro as { documento_presentado_id: string | null; documento_presentado_sha256: string | null } | null;
    if (!o?.documento_presentado_id) throw new Error("No se pudo congelar el documento");
    const b = await leerDocumentoCongelado(admin, sobre.company_id, o.documento_presentado_id, o.documento_presentado_sha256);
    return { bytes: b, sha256: o.documento_presentado_sha256 ?? sha256Hex(b), documentId: o.documento_presentado_id };
  }
  sobre.documento_presentado_id = documentId;
  sobre.documento_presentado_sha256 = sha256;

  let paginas: number | null = null;
  try {
    const { PDFDocument } = await import("pdf-lib");
    paginas = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  } catch {
    /* solo informativo */
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: "documento_congelado",
    actor: "sistema",
    // El generador del contrato añade SIEMPRE la información y el formulario
    // de desistimiento (P9): queda constancia de que se presentaron. La prueba
    // gratuita no tiene coste ni contrato: sin desistimiento.
    datos: prueba
      ? { sha256, document_id: documentId, paginas, prueba_gratuita: true }
      : { sha256, document_id: documentId, paginas, desistimiento_incluido: true },
  });
  return { bytes, sha256, documentId };
}

/**
 * Prueba gratuita a distancia: cliente, dirección y condiciones del sobre.
 * null si el sobre no es un alta de prueba o aún no tiene los datos del cliente.
 */
async function datosPruebaDelSobre(
  admin: Admin,
  sobre: { id: string; company_id: string },
): Promise<{ customerId: string; direccionId: string | null; condiciones: unknown } | null> {
  const { data } = await admin
    .from("contract_remote_signatures")
    .select("tipo, customer_id, direccion_id, condiciones_snapshot")
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .maybeSingle();
  const f = data as { tipo: string | null; customer_id: string | null; direccion_id: string | null; condiciones_snapshot: unknown } | null;
  const { esCondicionesPrueba } = await import("./alta");
  if (!f || f.tipo !== "alta" || !f.customer_id || !esCondicionesPrueba(f.condiciones_snapshot)) return null;
  return { customerId: f.customer_id, direccionId: f.direccion_id, condiciones: f.condiciones_snapshot };
}

interface SobreFirmado {
  id: string;
  company_id: string;
  /** null en la prueba gratuita a distancia. */
  contract_id: string | null;
  codigo: string | null;
  signer_email: string;
  signer_name: string | null;
  sent_by_user_id: string | null;
  signed_at: string | null;
  signature_data_url: string | null;
  signer_ip: string | null;
  signer_user_agent: string | null;
  documento_presentado_id: string | null;
  documento_presentado_sha256: string | null;
  documento_final_id: string | null;
  geo_estado: GeoEstado | null;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_precision_m: number | null;
  geo_leida_at: string | null;
  geo_motivo: string | null;
  ip_ciudad: string | null;
  ip_pais: string | null;
  dispositivo: { tipo: string; sistema: string; navegador: string } | null;
  firmante: { nombre?: string; documento?: string | null } | null;
}

function detalleEvento(tipo: string, datos: Record<string, unknown>, ip: string | null): string | null {
  if (tipo === "otp_enviado" && typeof datos.destino === "string") return `a ${datos.destino}`;
  if (tipo === "documento_congelado" && typeof datos.sha256 === "string") return `SHA-256 ${datos.sha256.slice(0, 16)}…`;
  if (tipo === "firmado" || tipo === "conforme") return ip ? `IP ${ip}` : null;
  if (tipo === "ubicacion_no_disponible" && typeof datos.motivo === "string") return datos.motivo;
  if (tipo === "casilla_aceptada" && typeof datos.clave === "string") return `${datos.clave} v${String(datos.version ?? "")}`;
  if (tipo === "solicitud_expresa") return datos.solicitada === true ? "Solicitada" : "No solicitada";
  return null;
}

/**
 * Sella un sobre firmado: monta el documento final, lo guarda, lo enlaza al
 * contrato (contracts.pdf_document_id) y manda las copias. Idempotente: si ya
 * tiene documento final no hace nada. Lo llama la firma y, como red, el cron.
 */
export async function sellarSobre(
  admin: Admin,
  companyId: string,
  sobreId: string,
  opts?: { selloTiempo?: boolean },
): Promise<{ ok: true; sha256: string | null; yaSellado: boolean } | { ok: false; error: string }> {
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .select(
      "id, company_id, contract_id, codigo, signer_email, signer_name, sent_by_user_id, signed_at, signature_data_url, signer_ip, signer_user_agent, documento_presentado_id, documento_presentado_sha256, documento_final_id, geo_estado, geo_lat, geo_lng, geo_precision_m, geo_leida_at, geo_motivo, ip_ciudad, ip_pais, dispositivo, firmante",
    )
    .eq("id", sobreId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error || !data) return { ok: false, error: error?.message ?? "Sobre no encontrado" };
  const s = data as SobreFirmado;
  if (!s.signed_at) return { ok: false, error: "El sobre no está firmado" };
  if (s.documento_final_id) return { ok: true, sha256: null, yaSellado: true };
  // Prueba gratuita a distancia: casilla + firma dibujada (las aceptadas antes
  // del 05-12 no tienen firma y se siguen sellando como hoja de conformidad).
  const prueba = s.contract_id ? null : await datosPruebaDelSobre(admin, s);
  if (!s.contract_id && !prueba) return { ok: false, error: "El sobre no tiene contrato" };
  if (!s.documento_presentado_id || (!prueba && !s.signature_data_url)) {
    return { ok: false, error: "Falta el documento presentado o la firma" };
  }

  try {
    const presentado = await leerDocumentoCongelado(admin, companyId, s.documento_presentado_id, s.documento_presentado_sha256);
    const h0 = s.documento_presentado_sha256 ?? sha256Hex(presentado);

    const [{ data: cs }, { data: contrato }, eventos] = await Promise.all([
      admin.from("company_settings").select("fiscal_legal_name, fiscal_tax_id").eq("company_id", companyId).maybeSingle(),
      s.contract_id
        ? admin.from("contracts").select("reference_code").eq("id", s.contract_id).eq("company_id", companyId).maybeSingle()
        : Promise.resolve({ data: null }),
      leerEventosFirma(admin, companyId, s.id),
    ]);
    const { data: comp } = await admin.from("companies").select("name").eq("id", companyId).maybeSingle();
    let comercial: string | null = null;
    if (s.sent_by_user_id) {
      const { data: up } = await admin
        .from("user_profiles")
        .select("full_name")
        .eq("user_id", s.sent_by_user_id)
        .eq("company_id", companyId)
        .maybeSingle();
      comercial = (up as { full_name: string | null } | null)?.full_name ?? null;
    }
    const empresaNombre =
      (cs as { fiscal_legal_name: string | null } | null)?.fiscal_legal_name || (comp as { name: string } | null)?.name || "—";
    const contratoRef = prueba
      ? `Prueba gratuita ${s.codigo ?? s.id.slice(0, 8)}`
      : ((contrato as { reference_code: string | null } | null)?.reference_code ?? s.contract_id!.slice(0, 8));
    const ultimo = eventos[eventos.length - 1];
    if (!ultimo) throw new Error("La pista de auditoría está vacía");
    const firmanteNombre = s.firmante?.nombre || s.signer_name || s.signer_email;
    const geoEstado = s.geo_estado ?? "no_disponible";
    // Solicitud expresa de inicio (art. 98.8 TRLGDCU) y anexo de desistimiento,
    // según la pista (los sobres anteriores no tienen estos eventos).
    const evSolicitud = eventos.find((e) => e.tipo === "solicitud_expresa");
    const solicitudExpresa = evSolicitud ? evSolicitud.datos?.solicitada === true : null;
    const desistimientoIncluido = eventos.some(
      (e) => e.tipo === "documento_congelado" && e.datos?.desistimiento_incluido === true && e.datos?.sha256 === h0,
    );
    const { siteBaseUrl } = await import("@/shared/lib/site-url");
    const { tsaConfigurada } = await import("./sello-tiempo-servidor");
    const urlVerificacion = s.codigo ? `${siteBaseUrl()}/verificar/${s.codigo}` : null;

    const { montarDocumentoFinal } = await import("./certificado-pdf");
    const evConforme = eventos.find((e) => e.tipo === "conforme");
    const { bytes: finalGenerado, paginas } = await montarDocumentoFinal(presentado, {
      codigo: s.codigo ?? s.id.slice(0, 8),
      contratoRef,
      tipoDocumento: prueba ? "prueba" : "contrato",
      empresa: { nombre: empresaNombre, cif: (cs as { fiscal_tax_id: string | null } | null)?.fiscal_tax_id ?? null },
      comercial,
      documentoPresentadoSha256: h0,
      firmante: { nombre: firmanteNombre, documento: s.firmante?.documento ?? null, email: s.signer_email },
      firmaPng: s.signature_data_url,
      firmaSha256: s.signature_data_url ? sha256Hex(s.signature_data_url) : null,
      firmadoAt: s.signed_at,
      dispositivo: s.dispositivo ?? describirDispositivo(s.signer_user_agent),
      userAgent: s.signer_user_agent,
      ip: s.signer_ip,
      ipCiudad: s.ip_ciudad,
      ipPais: s.ip_pais,
      geo: {
        estado: geoEstado,
        lat: s.geo_lat,
        lng: s.geo_lng,
        precision_m: s.geo_precision_m != null ? Number(s.geo_precision_m) : null,
        leida_at: s.geo_leida_at,
        motivo: s.geo_motivo ?? (geoEstado === "obtenida" ? null : MOTIVO_GEO[geoEstado]),
      },
      casillas: prueba
        ? [
            { texto: CASILLA_CONFORME_PRUEBA.texto, version: CASILLA_CONFORME_PRUEBA.version, aceptada: !!evConforme },
            { texto: CASILLA_PRIVACIDAD_PRUEBA.texto, version: CASILLA_PRIVACIDAD_PRUEBA.version },
          ]
        : [
        { texto: CASILLA_ACEPTO.texto, version: CASILLA_ACEPTO.version },
        ...(solicitudExpresa == null
          ? []
          : [{ texto: CASILLA_SOLICITUD_EXPRESA.texto, version: CASILLA_SOLICITUD_EXPRESA.version, aceptada: solicitudExpresa }]),
          ],
      urlVerificacion,
      tsaNombre: tsaConfigurada()?.nombre ?? null,
      desistimientoIncluido: prueba ? false : desistimientoIncluido,
      cronologia: eventos.map((e) => ({
        ocurrido_at: e.ocurrido_at,
        tipo: e.tipo,
        detalle: detalleEvento(e.tipo, e.datos ?? {}, e.ip),
      })),
      cadenaSha256: ultimo.hash,
    });

    const { documentId, bytes } = await guardarFichero(admin, {
      companyId,
      sujeto: prueba ? { tipo: "customer", id: prueba.customerId } : { tipo: "contract", id: s.contract_id! },
      // Ruta única por intento: si dos procesos sellan a la vez, solo uno gana
      // abajo (update condicional) y el otro retira su fichero.
      ruta: `${companyId}/${s.id}/final-${Date.now()}.pdf`,
      bytes: finalGenerado,
      kind: prueba ? "free_trial.accepted_pdf" : "contract.signed_pdf",
      filename: prueba ? `prueba-${s.codigo ?? s.id.slice(0, 8)}-conformidad.pdf` : `contrato-${contratoRef}-firmado.pdf`,
    });
    const h1 = sha256Hex(bytes);

    const { data: marcado, error: mErr } = await admin
      .from("contract_remote_signatures")
      .update({ documento_final_id: documentId, documento_final_sha256: h1, cadena_sha256: ultimo.hash })
      .eq("id", s.id)
      .eq("company_id", companyId)
      .is("documento_final_id", null)
      .select("id");
    if (mErr) throw new Error(mErr.message);
    if (!marcado?.length) {
      await admin.from("documents").update({ deleted_at: new Date().toISOString() }).eq("id", documentId).eq("company_id", companyId);
      return { ok: true, sha256: null, yaSellado: true };
    }

    // El contrato firmado se sirve desde este fichero a partir de ahora.
    if (s.contract_id) {
      const { error: cErr } = await admin
        .from("contracts")
        .update({ pdf_document_id: documentId })
        .eq("id", s.contract_id)
        .eq("company_id", companyId);
      if (cErr) console.error("[firma-remota] enlazar pdf_document_id:", cErr.message);
    }

    await registrarEventoFirma(admin, {
      companyId,
      sobreId: s.id,
      tipo: "documento_final",
      actor: "sistema",
      datos: { sha256: h1, document_id: documentId, paginas, cadena_sha256: ultimo.hash },
    });

    const { enviarCopiasFirmadas } = await import("./correo-servidor");
    const copias = await enviarCopiasFirmadas(admin, {
      companyId,
      contractId: s.contract_id,
      codigo: s.codigo ?? s.id.slice(0, 8),
      contratoRef,
      sha256: h1,
      pdf: bytes,
      firmante: { email: s.signer_email, nombre: firmanteNombre },
      comercialUserId: s.sent_by_user_id,
      urlVerificacion,
      solicitudExpresa: prueba ? null : solicitudExpresa,
      prueba: !!prueba,
    });
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: s.id,
      tipo: "copia_enviada_firmante",
      actor: "sistema",
      datos: copias.firmante.ok
        ? { ok: true, outbox_id: copias.firmante.outboxId }
        : { ok: false, error: copias.firmante.error.slice(0, 300) },
    });
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: s.id,
      tipo: "copia_enviada_empresa",
      actor: "sistema",
      datos: {
        envios: copias.empresa.map((c) => ({
          destino: c.destino,
          ok: c.resultado.ok,
          error: c.resultado.ok ? null : c.resultado.error.slice(0, 200),
        })),
        sin_destinatario: copias.empresa.length === 0,
      },
    });

    // Sello de tiempo RFC 3161 sobre H1 (fase 3). Después de las copias para
    // que una TSA lenta no las retrase; nunca lanza ni bloquea (máx. 8 s) y,
    // si falla, el cron horario reintenta.
    // El cron pasa selloTiempo:false (solo deja la fila pendiente y lo pide en
    // su paso 4, con un único intento por hora si la TSA está caída).
    const { sellarTiempoSobre, dejarSelloPendiente } = await import("./sello-tiempo-servidor");
    if (opts?.selloTiempo === false) await dejarSelloPendiente(admin, { companyId, sobreId: s.id, huella: h1 });
    else await sellarTiempoSobre(admin, { companyId, sobreId: s.id, huella: h1 });
    return { ok: true, sha256: h1, yaSellado: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[firma-remota] sellar sobre:", msg);
    await registrarEventoFirmaSeguro(admin, {
      companyId,
      sobreId: s.id,
      tipo: "documento_final_error",
      actor: "sistema",
      datos: { error: msg.slice(0, 300) },
    });
    return { ok: false, error: msg };
  }
}
