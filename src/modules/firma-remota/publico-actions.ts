"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  AVISO_EVIDENCIAS,
  CASILLA_ACEPTO,
  OTP_VALIDEZ_MIN,
  describirDispositivo,
  enmascararCorreo,
  estadoEfectivo,
  estaPendiente,
  evaluarIntentoOtp,
  firmaPngValida,
  generarCodigoOtp,
  hashCodigoOtp,
  normalizarCodigo,
  normalizarGeo,
  puedeEnviarOtp,
  sha256Hex,
  validarAceptacionPrueba,
} from "./nucleo";
import {
  abrirSesionFirma,
  claveOtp,
  datosPeticion,
  sesionValida,
  sobrePorToken,
  type Sobre,
} from "./sesion-servidor";
import {
  AVISO_EVIDENCIAS_PRUEBA,
  AVISO_FIRMA_PRUEBA,
  CASILLA_COMUNICACIONES,
  CASILLA_CONFORME_PRUEBA,
  CASILLA_MANDATO,
  CASILLA_PRIVACIDAD_PRUEBA,
  CASILLA_PRIVACIDAD,
  CASILLA_SOLICITUD_EXPRESA,
} from "./textos";
import { esCondicionesPrueba, tipoDeSobre } from "./alta";
import type { SobreAlta } from "./alta-servidor";
import { registrarEventoFirma, registrarEventoFirmaSeguro } from "./eventos-servidor";

/**
 * Acciones PÚBLICAS de la firma a distancia (/firmar-contrato/[token]).
 * Sin sesión de usuario: la credencial es el token del enlace + el código de
 * un solo uso enviado al correo. El company_id SIEMPRE sale del sobre.
 * Ante un token raro, respuesta genérica (no se distingue «no existe»).
 */

const ENLACE_NO_VALIDO = "Este enlace no es válido o ya no está disponible.";
const ESTADOS_FIRMABLES = ["draft", "pending_data", "pending_signature"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

function sobreUtilizable(s: Sobre | null, permitirFirmado: boolean): s is Sobre {
  if (!s) return false;
  const estado = estadoEfectivo(s, new Date());
  return estaPendiente(estado) || (permitirFirmado && estado === "firmado");
}

/** Paso «Empezar»: registra la apertura (solo con este POST, nunca en un GET) y manda el código. */
export async function solicitarCodigoFirmaAction(
  token: string,
): Promise<{ ok: true; destino: string } | { ok: false; error: string; espera_s?: number }> {
  try {
    const admin = createAdminClient() as Admin;
    const sobre = await sobrePorToken(admin, token);
    if (!sobreUtilizable(sobre, true)) return { ok: false, error: ENLACE_NO_VALIDO };
    const pet = await datosPeticion();
    const ahora = new Date();

    // Límite de envíos EN BASE DE DATOS (vale entre instancias de Vercel).
    const { data: recientes, error: recErr } = await admin
      .from("firma_otp")
      .select("creado_at")
      .eq("sobre_id", sobre.id)
      .eq("company_id", sobre.company_id)
      .gte("creado_at", new Date(ahora.getTime() - 3600_000).toISOString())
      .order("creado_at", { ascending: false })
      .limit(20);
    if (recErr) throw new Error(recErr.message);
    const permiso = puedeEnviarOtp(((recientes ?? []) as Array<{ creado_at: string }>).map((r) => r.creado_at), ahora);
    if (!permiso.ok) {
      return {
        ok: false,
        espera_s: permiso.segundos,
        error:
          permiso.motivo === "espera"
            ? `Espera ${permiso.segundos} segundos para pedir otro código.`
            : "Has pedido demasiados códigos. Vuelve a intentarlo dentro de una hora.",
      };
    }

    if (!sobre.opened_at) {
      await admin
        .from("contract_remote_signatures")
        .update({ opened_at: ahora.toISOString(), ...(sobre.estado === "enviado" ? { estado: "abierto" } : {}) })
        .eq("id", sobre.id)
        .eq("company_id", sobre.company_id)
        .is("opened_at", null);
      await registrarEventoFirmaSeguro(admin, {
        companyId: sobre.company_id,
        sobreId: sobre.id,
        tipo: "enlace_abierto",
        actor: "firmante",
        ip: pet.ip,
        userAgent: pet.userAgent,
      });
    }

    const codigo = generarCodigoOtp();
    const destino = enmascararCorreo(sobre.signer_email);
    const { error: insErr } = await admin.from("firma_otp").insert({
      company_id: sobre.company_id,
      sobre_id: sobre.id,
      canal: "email",
      destino_enmascarado: destino,
      codigo_hash: hashCodigoOtp(codigo, sobre.id, claveOtp()),
      expira_at: new Date(ahora.getTime() + OTP_VALIDEZ_MIN * 60_000).toISOString(),
      ip: pet.ip,
    });
    if (insErr) throw new Error(insErr.message);

    const { enviarCorreoCodigo } = await import("./correo-servidor");
    const envio = await enviarCorreoCodigo(admin, {
      companyId: sobre.company_id,
      contractId: sobre.contract_id ?? null,
      to: sobre.signer_email,
      toName: sobre.signer_name,
      codigo,
      prueba: tipoDeSobre(sobre.tipo) === "alta" && esCondicionesPrueba(sobre.condiciones_snapshot),
    });
    await registrarEventoFirmaSeguro(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "otp_enviado",
      actor: "sistema",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: envio.ok ? { destino, canal: "email", outbox_id: envio.outboxId } : { destino, canal: "email", error: envio.error.slice(0, 200) },
    });
    if (!envio.ok) {
      return { ok: false, error: "No hemos podido enviarte el código. Inténtalo en unos minutos o avisa a la empresa." };
    }
    return { ok: true, destino };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** Valida el código. Bien → sesión de firma de 60 min (cookie httpOnly). */
export async function verificarCodigoFirmaAction(
  token: string,
  codigoTecleado: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const sobre = await sobrePorToken(admin, token);
    if (!sobreUtilizable(sobre, true)) return { ok: false, error: ENLACE_NO_VALIDO };
    const codigo = normalizarCodigo(codigoTecleado);
    if (!codigo) return { ok: false, error: "El código son 6 cifras." };
    const pet = await datosPeticion();

    // Siempre el último código: pedir uno nuevo deja sin valor los anteriores.
    const { data: ultimo, error } = await admin
      .from("firma_otp")
      .select("id, codigo_hash, expira_at, intentos, usado_at")
      .eq("sobre_id", sobre.id)
      .eq("company_id", sobre.company_id)
      .order("creado_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const otp = ultimo as { id: string; codigo_hash: string; expira_at: string; intentos: number; usado_at: string | null } | null;
    const resultado = evaluarIntentoOtp(otp, hashCodigoOtp(codigo, sobre.id, claveOtp()), new Date());

    if (resultado.tipo === "sin_codigo") return { ok: false, error: "Pide primero el código." };
    if (resultado.tipo === "usado") return { ok: false, error: "Ese código ya se usó. Pide uno nuevo." };
    if (resultado.tipo === "caducado") return { ok: false, error: "El código ha caducado. Pide uno nuevo." };
    if (resultado.tipo === "agotado") {
      return { ok: false, error: "Demasiados intentos con este código. Pide uno nuevo." };
    }
    if (resultado.tipo === "fallido") {
      // Intento sumado en la BD con actualización condicional (sin carreras).
      const { data: sumado } = await admin
        .from("firma_otp")
        .update({ intentos: otp!.intentos + 1 })
        .eq("id", otp!.id)
        .eq("intentos", otp!.intentos)
        .is("usado_at", null)
        .select("id");
      await registrarEventoFirmaSeguro(admin, {
        companyId: sobre.company_id,
        sobreId: sobre.id,
        tipo: "otp_fallido",
        actor: "firmante",
        ip: pet.ip,
        userAgent: pet.userAgent,
        datos: { intento: otp!.intentos + 1 },
      });
      if (!sumado?.length) return { ok: false, error: "Código incorrecto." };
      return {
        ok: false,
        error:
          resultado.restantes > 0
            ? `Código incorrecto. Te quedan ${resultado.restantes} ${resultado.restantes === 1 ? "intento" : "intentos"}.`
            : "Código incorrecto. Has agotado los intentos: pide un código nuevo.",
      };
    }

    // Correcto: se gasta el código (solo una vez) y se abre la sesión.
    const { data: gastado, error: gErr } = await admin
      .from("firma_otp")
      .update({ usado_at: new Date().toISOString() })
      .eq("id", otp!.id)
      .is("usado_at", null)
      .select("id");
    if (gErr) throw new Error(gErr.message);
    if (!gastado?.length) return { ok: false, error: "Ese código ya se usó. Pide uno nuevo." };

    await abrirSesionFirma(admin, sobre, pet);
    if (!sobre.signed_at) {
      // Un alta con los datos ya rellenados no vuelve atrás de estado.
      await admin
        .from("contract_remote_signatures")
        .update({ verificado_email_at: new Date().toISOString(), estado: "verificado" })
        .eq("id", sobre.id)
        .eq("company_id", sobre.company_id)
        .in("estado", ["enviado", "abierto", "verificado"])
        .is("signed_at", null)
        .is("cancelled_at", null);
    }
    await registrarEventoFirmaSeguro(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "otp_validado",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { canal: "email", destino: enmascararCorreo(sobre.signer_email) },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const MAX_NOMBRE = 120;

/**
 * Firma. Requiere sesión de firma válida para el sobre. Mismas guardas que la
 * firma de siempre (contrato aún pendiente, update condicional, IBAN) y los
 * mismos efectos post-firma EN EL MISMO MOMENTO que hoy (la fase 6 los moverá
 * a la confirmación de la oficina). Después sella el documento final.
 */
export async function firmarContratoRemotoAction(input: {
  token: string;
  nombre_firmante: string;
  firma_png: string;
  acepta_contrato: boolean;
  /** Casilla OPCIONAL de solicitud expresa de inicio (art. 98.8 TRLGDCU). */
  solicita_inicio_anticipado?: boolean;
  /** Alta a distancia: mandato SEPA (obligatoria si domicilia). */
  acepta_mandato?: boolean;
  /** Alta a distancia: información de protección de datos (obligatoria). */
  acepta_privacidad?: boolean;
  /** Alta a distancia: comunicaciones comerciales (opcional, desmarcada). */
  comunicaciones?: boolean;
  geo: unknown;
}): Promise<{ ok: true; sha256: string | null; codigo: string | null } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const sobre = await sobrePorToken(admin, input?.token);
    if (!sobreUtilizable(sobre, false)) return { ok: false, error: ENLACE_NO_VALIDO };
    if (!(await sesionValida(admin, sobre))) {
      return { ok: false, error: "Tu sesión ha caducado. Vuelve a pedir el código para firmar." };
    }
    if (input.acepta_contrato !== true) return { ok: false, error: "Marca la casilla de aceptación para firmar." };
    const nombre = (typeof input.nombre_firmante === "string" ? input.nombre_firmante : "").trim().slice(0, MAX_NOMBRE);
    if (nombre.length < 3) return { ok: false, error: "Escribe tu nombre y apellidos." };
    if (!firmaPngValida(input.firma_png)) return { ok: false, error: "Dibuja tu firma antes de continuar." };
    const geo = normalizarGeo(input.geo);
    const pet = await datosPeticion();
    const ahora = new Date();
    const contractId = sobre.contract_id;
    if (!contractId) return { ok: false, error: "Rellena antes tus datos." };

    // Alta a distancia (fase 5): solo con el módulo encendido, con los datos
    // rellenados y con las casillas propias (mandato y protección de datos).
    const tipo = tipoDeSobre(sobre.tipo);
    let alta: SobreAlta | null = null;
    if (tipo === "alta") {
      const srv = await import("./alta-servidor");
      if (!(await srv.altaRemotaActiva(admin, sobre.company_id))) return { ok: false, error: ENLACE_NO_VALIDO };
      alta = await srv.leerSobreAlta(admin, sobre.company_id, sobre.id);
      if (!alta || alta.estado !== "datos_completos") return { ok: false, error: "Rellena antes tus datos." };
      const cond = srv.leerCondiciones(alta.condiciones_snapshot);
      if (cond?.forma_pago === "direct_debit" && input.acepta_mandato !== true) {
        return { ok: false, error: "Marca la casilla de la orden de domiciliación SEPA para firmar." };
      }
      if (input.acepta_privacidad !== true) {
        return { ok: false, error: "Marca que has leído la información sobre protección de datos." };
      }
      if (srv.leerPlantilla(alta.plantilla).requiere_dni) {
        const caras = await srv.carasDniSubidas(admin, alta);
        if (caras.length < 2) return { ok: false, error: "Sube las dos caras de tu documento de identidad." };
      }
    }

    // El contrato tiene que seguir pendiente de firma.
    const { data: cEstado } = await admin
      .from("contracts")
      .select("status, signed_at, deleted_at, customer_id, reference_code, plan_type")
      .eq("id", contractId)
      .eq("company_id", sobre.company_id)
      .maybeSingle();
    const ce = cEstado as {
      status: string;
      signed_at: string | null;
      deleted_at: string | null;
      customer_id: string | null;
      reference_code: string | null;
      plan_type: string | null;
    } | null;
    if (!ce || ce.deleted_at || ce.signed_at || !ESTADOS_FIRMABLES.includes(ce.status)) {
      return { ok: false, error: "Este contrato ya no está pendiente de firma." };
    }

    // Lo que se firma es el documento congelado que se le ha enseñado.
    const { documentoPresentado } = await import("./documento-servidor");
    const presentado = await documentoPresentado(admin, sobre);

    let documentoFirmante: string | null = alta?.firmante?.documento ?? null;
    if (!documentoFirmante && ce.customer_id) {
      const { data: cu } = await admin
        .from("customers")
        .select("tax_id")
        .eq("id", ce.customer_id)
        .eq("company_id", sobre.company_id)
        .maybeSingle();
      documentoFirmante = (cu as { tax_id: string | null } | null)?.tax_id ?? null;
    }
    const dispositivo = describirDispositivo(pet.userAgent);
    const firmaSha = sha256Hex(input.firma_png);

    // 1) Sobre → firmado (update condicional: solo una firma gana).
    const { data: firmado, error: fErr } = await admin
      .from("contract_remote_signatures")
      .update({
        signed_at: ahora.toISOString(),
        estado: "firmado",
        signature_data_url: input.firma_png,
        signer_ip: pet.ip,
        signer_user_agent: pet.userAgent,
        consent_accepted_at: ahora.toISOString(),
        geo_estado: geo.estado,
        geo_lat: geo.lat,
        geo_lng: geo.lng,
        geo_precision_m: geo.precision_m,
        geo_leida_at: geo.estado === "obtenida" ? ahora.toISOString() : null,
        geo_motivo: geo.motivo,
        ip_ciudad: pet.ciudad,
        ip_pais: pet.pais,
        dispositivo,
        firmante: { nombre, documento: documentoFirmante, ...(alta?.firmante?.cargo ? { cargo: alta.firmante.cargo } : {}) },
      })
      .eq("id", sobre.id)
      .eq("company_id", sobre.company_id)
      .is("signed_at", null)
      .is("cancelled_at", null)
      .gt("expires_at", ahora.toISOString())
      .select("id");
    if (fErr) throw new Error(fErr.message);
    if (!firmado?.length) return { ok: false, error: "Este enlace ya se ha firmado o ha dejado de valer." };

    // 2) Pista: casilla, ubicación y firma (huellas, nunca la imagen).
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "casilla_aceptada",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { clave: CASILLA_ACEPTO.clave, version: CASILLA_ACEPTO.version, texto_sha256: sha256Hex(CASILLA_ACEPTO.texto) },
    });
    // Se anota SIEMPRE (marcada o no): la oficina necesita saber si puede
    // instalar dentro de los 14 días del desistimiento.
    const solicitaInicio = input.solicita_inicio_anticipado === true;
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "solicitud_expresa",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: {
        clave: CASILLA_SOLICITUD_EXPRESA.clave,
        version: CASILLA_SOLICITUD_EXPRESA.version,
        texto_sha256: sha256Hex(CASILLA_SOLICITUD_EXPRESA.texto),
        solicitada: solicitaInicio,
      },
    });
    if (alta) {
      const casillas: Array<{ c: { clave: string; version: string; texto: string }; marcada: boolean }> = [
        { c: CASILLA_PRIVACIDAD, marcada: true },
        { c: CASILLA_COMUNICACIONES, marcada: input.comunicaciones === true },
      ];
      if (input.acepta_mandato === true) casillas.push({ c: CASILLA_MANDATO, marcada: true });
      for (const x of casillas) {
        await registrarEventoFirma(admin, {
          companyId: sobre.company_id,
          sobreId: sobre.id,
          tipo: "casilla_aceptada",
          actor: "firmante",
          ip: pet.ip,
          userAgent: pet.userAgent,
          datos: { clave: x.c.clave, version: x.c.version, texto_sha256: sha256Hex(x.c.texto), marcada: x.marcada },
        });
      }
    }
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: geo.estado === "obtenida" ? "ubicacion_obtenida" : "ubicacion_no_disponible",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos:
        geo.estado === "obtenida"
          ? { lat: geo.lat, lng: geo.lng, precision_m: geo.precision_m }
          : { estado: geo.estado, motivo: geo.motivo },
    });
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "firmado",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: {
        firma_sha256: firmaSha,
        documento_presentado_sha256: presentado.sha256,
        nombre_tecleado: nombre,
        dispositivo,
        ip_ciudad: pet.ciudad,
        ip_pais: pet.pais,
        aviso_evidencias: { clave: AVISO_EVIDENCIAS.clave, version: AVISO_EVIDENCIAS.version },
      },
    });

    // 3) Firma del cliente para el PDF «vivo» del CRM (como hasta ahora).
    try {
      await admin.from("contract_signatures").insert({
        company_id: sobre.company_id,
        contract_id: contractId,
        signer_role: "customer",
        signer_name: nombre,
        signer_tax_id: documentoFirmante,
        signature_data_url: input.firma_png,
      });
    } catch (e) {
      console.error("[firma-remota] contract_signatures:", e);
    }

    // 4) Contrato firmado con la misma guarda de IBAN que la firma presencial.
    const contratoFirmado = await marcarContratoFirmado(admin, sobre, contractId, ce.plan_type, ce.customer_id);
    if (!contratoFirmado.ok) {
      return {
        ok: false,
        error: "Este contrato ya no está pendiente de firma. Tu firma ha quedado registrada; contacta con la empresa.",
      };
    }

    // 5) Efectos post-firma: en la firma de un contrato, ahora (como siempre);
    // en el alta a distancia, NO: se lanzan al confirmar la oficina (P2).
    {
      const { efectosTrasFirmaRemota } = await import("./efectos-servidor");
      await efectosTrasFirmaRemota({
        tipo,
        contractId,
        companyId: sobre.company_id,
        estadoContrato: contratoFirmado.estado,
      });
    }
    if (alta) {
      const { trasFirmarAlta } = await import("./alta-servidor");
      await trasFirmarAlta(admin, alta, {
        firmaPng: input.firma_png,
        geoObtenida: geo.estado === "obtenida",
        geoMotivo: geo.motivo,
        comunicaciones: input.comunicaciones === true,
        ip: pet.ip,
        ciudad: pet.ciudad,
      });
    }

    // 6) Documento final + copias (si falla, el cron lo reintenta).
    const { sellarSobre } = await import("./documento-servidor");
    const sello = await sellarSobre(admin, sobre.company_id, sobre.id);

    try {
      await admin.from("events").insert({
        company_id: sobre.company_id,
        subject_type: "contract",
        subject_id: contractId,
        kind: "contract.signed_remote",
        payload: {
          sobre: sobre.codigo,
          ip: pet.ip,
          geo: geo.estado,
          solicitud_expresa_inicio: solicitaInicio,
          ...(alta ? { alta_remota: true, pendiente_confirmacion: true } : {}),
        },
      });
    } catch {
      /* informativo */
    }

    revalidatePath(`/contratos/${contractId}`);
    return { ok: true, sha256: sello.ok ? sello.sha256 : null, codigo: sobre.codigo };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * PRUEBA GRATUITA a distancia (Mario 2026-12-05): el cliente NO firma un
 * contrato; marca que está CONFORME con las condiciones de la prueba y FIRMA
 * con el dedo o el ratón (sin compromiso de quedarse el equipo ni pagar). Mismas
 * evidencias que la firma: sesión con el código del correo, documento
 * congelado con huella, casillas versionadas, ubicación o motivo, dispositivo
 * e IP, pista encadenada, documento final con certificado y copias por correo.
 * Sin firma dibujada se rechaza. La prueba se crea al confirmar la oficina.
 */
export async function aceptarPruebaRemotaAction(input: {
  token: string;
  nombre_firmante: string;
  conforme: boolean;
  /** Firma dibujada (data URL PNG): obligatoria también en la prueba (Mario 2026-12-05). */
  firma_png: string;
  acepta_privacidad: boolean;
  comunicaciones?: boolean;
  geo: unknown;
}): Promise<{ ok: true; sha256: string | null; codigo: string | null } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient() as Admin;
    const sobre = await sobrePorToken(admin, input?.token);
    if (!sobreUtilizable(sobre, false) || tipoDeSobre(sobre.tipo) !== "alta") return { ok: false, error: ENLACE_NO_VALIDO };
    if (!(await sesionValida(admin, sobre))) {
      return { ok: false, error: "Tu sesión ha caducado. Vuelve a pedir el código." };
    }
    const srv = await import("./alta-servidor");
    if (!(await srv.altaRemotaActiva(admin, sobre.company_id))) return { ok: false, error: ENLACE_NO_VALIDO };
    const alta = await srv.leerSobreAlta(admin, sobre.company_id, sobre.id);
    if (!alta || !srv.esAltaDePrueba(alta)) return { ok: false, error: ENLACE_NO_VALIDO };
    if (alta.estado !== "datos_completos" || !alta.direccion_id || !alta.customer_id) {
      return { ok: false, error: "Rellena antes tus datos." };
    }
    const v = validarAceptacionPrueba(input, MAX_NOMBRE);
    if (!v.ok) return { ok: false, error: v.error };
    const { nombre, firmaPng } = v;
    const geo = normalizarGeo(input.geo);
    const pet = await datosPeticion();
    const ahora = new Date();

    // Lo que acepta es el documento congelado que se le ha enseñado.
    const { documentoPresentado } = await import("./documento-servidor");
    const presentado = await documentoPresentado(admin, sobre);
    const dispositivo = describirDispositivo(pet.userAgent);
    const firmaSha = sha256Hex(firmaPng);

    const { data: hecho, error: fErr } = await admin
      .from("contract_remote_signatures")
      .update({
        signed_at: ahora.toISOString(),
        estado: "firmado",
        signature_data_url: firmaPng,
        signer_ip: pet.ip,
        signer_user_agent: pet.userAgent,
        consent_accepted_at: ahora.toISOString(),
        geo_estado: geo.estado,
        geo_lat: geo.lat,
        geo_lng: geo.lng,
        geo_precision_m: geo.precision_m,
        geo_leida_at: geo.estado === "obtenida" ? ahora.toISOString() : null,
        geo_motivo: geo.motivo,
        ip_ciudad: pet.ciudad,
        ip_pais: pet.pais,
        dispositivo,
        firmante: { nombre, documento: alta.firmante?.documento ?? null, ...(alta.firmante?.cargo ? { cargo: alta.firmante.cargo } : {}) },
      })
      .eq("id", sobre.id)
      .eq("company_id", sobre.company_id)
      .is("signed_at", null)
      .is("cancelled_at", null)
      .eq("estado", "datos_completos")
      .gt("expires_at", ahora.toISOString())
      .select("id");
    if (fErr) throw new Error(fErr.message);
    if (!hecho?.length) return { ok: false, error: "Este enlace ya se ha usado o ha dejado de valer." };

    for (const x of [
      { c: CASILLA_CONFORME_PRUEBA, marcada: true },
      { c: CASILLA_PRIVACIDAD_PRUEBA, marcada: true },
      { c: CASILLA_COMUNICACIONES, marcada: input.comunicaciones === true },
    ]) {
      await registrarEventoFirma(admin, {
        companyId: sobre.company_id,
        sobreId: sobre.id,
        tipo: "casilla_aceptada",
        actor: "firmante",
        ip: pet.ip,
        userAgent: pet.userAgent,
        datos: { clave: x.c.clave, version: x.c.version, texto_sha256: sha256Hex(x.c.texto), marcada: x.marcada },
      });
    }
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: geo.estado === "obtenida" ? "ubicacion_obtenida" : "ubicacion_no_disponible",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos:
        geo.estado === "obtenida"
          ? { lat: geo.lat, lng: geo.lng, precision_m: geo.precision_m }
          : { estado: geo.estado, motivo: geo.motivo },
    });
    await registrarEventoFirma(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "conforme",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: {
        firma_sha256: firmaSha,
        aviso_sin_compromiso: { clave: AVISO_FIRMA_PRUEBA.clave, version: AVISO_FIRMA_PRUEBA.version },
        documento_presentado_sha256: presentado.sha256,
        nombre_tecleado: nombre,
        dispositivo,
        ip_ciudad: pet.ciudad,
        ip_pais: pet.pais,
        aviso_evidencias: { clave: AVISO_EVIDENCIAS_PRUEBA.clave, version: AVISO_EVIDENCIAS_PRUEBA.version },
      },
    });

    await srv.trasAceptarPrueba(admin, alta, {
      geoObtenida: geo.estado === "obtenida",
      geoMotivo: geo.motivo,
      comunicaciones: input.comunicaciones === true,
      ip: pet.ip,
    });

    const { sellarSobre } = await import("./documento-servidor");
    const sello = await sellarSobre(admin, sobre.company_id, sobre.id);
    try {
      await admin.from("events").insert({
        company_id: sobre.company_id,
        subject_type: "customer",
        subject_id: alta.customer_id,
        kind: "free_trial.accepted_remote",
        payload: { sobre: sobre.codigo, ip: pet.ip, geo: geo.estado, pendiente_confirmacion: true },
      });
    } catch {
      /* informativo */
    }
    return { ok: true, sha256: sello.ok ? sello.sha256 : null, codigo: sobre.codigo };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

async function marcarContratoFirmado(
  admin: Admin,
  sobre: Sobre,
  contractId: string,
  planType: string | null,
  customerId: string | null,
): Promise<{ ok: true; estado: string } | { ok: false }> {
  let provisional = false;
  if (customerId && (planType === "rental" || planType === "renting")) {
    try {
      const { data: bk } = await admin
        .from("customer_bank_accounts")
        .select("iban, is_validated")
        .eq("customer_id", customerId)
        .eq("company_id", sobre.company_id)
        .is("deleted_at", null)
        .order("is_primary", { ascending: false })
        .limit(1)
        .maybeSingle();
      const b = bk as { iban: string | null; is_validated: boolean | null } | null;
      if (!b?.iban || /^ES00/i.test(b.iban) || !b.is_validated) provisional = true;
    } catch {
      /* si no se puede comprobar el IBAN, se firma normal (como antes) */
    }
  }
  const estado = provisional ? "pending_data" : "signed";
  const { data, error } = await admin
    .from("contracts")
    .update({
      status: estado,
      signed_at: new Date().toISOString(),
      ...(provisional
        ? { has_provisional_data: true, pending_fields: ["iban"] }
        : { has_provisional_data: false, pending_fields: [] }),
    })
    .eq("id", contractId)
    .eq("company_id", sobre.company_id)
    .in("status", ESTADOS_FIRMABLES)
    .is("signed_at", null)
    .select("id");
  if (error) {
    console.error("[firma-remota] marcar contrato firmado:", error.message);
    return { ok: false };
  }
  return (data ?? []).length > 0 ? { ok: true, estado } : { ok: false };
}
