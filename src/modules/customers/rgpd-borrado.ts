/**
 * Borrado RGPD de un cliente (art. 17): qué se borra, qué se anonimiza y qué
 * se conserva por obligación legal. Auditoría 2026-12-03, I2.
 *
 * Antes la acción buscaba ficheros en buckets que no existen
 * (`dni-photos`, `customer-documents`…) y con la ruta `{customer_id}/`,
 * cuando todas las rutas reales empiezan por `{company_id}/`: los 4 borrados
 * hechos registraron 0 ficheros. Tampoco tocaba el lead de origen, los
 * contactos, las pruebas gratuitas (firma y DNI), los correos ni el portal.
 *
 * Buckets y rutas comprobados en producción y en el código de subida:
 *   - installation-photos   `{company}/{installation_id}/…` → installation_photos.storage_path
 *   - contract-photos       `{company}/{contract_id}/…`     → documents (subject_type contract)
 *   - free-trial-signatures `{company}/{trial_id}/…`        → free_trials.*_signature_path
 *   - documents de la prueba (albarán) y documents con subject_type customer
 *     → documents.storage_bucket + storage_path
 *
 * Se CONSERVA (obligación legal o defensa ante reclamaciones, art. 17.3):
 *   - el contrato y sus documentos salvo la foto del DNI;
 *   - el albarán firmado de la instalación (installation_signatures);
 *   - facturas, cobros y consentimientos (prueba de la retirada).
 *
 * Este fichero NO importa nada a propósito: lo usa la server action y también
 * `scripts/rgpd-rehacer-borrados.mjs` (Node lo carga quitando los tipos).
 */

export const MARCA_BORRADO = "[BORRADO]";
export const CORREO_BORRADO = "borrado@rgpd.invalid";

/** Kind de documents de la foto del DNI tomada al firmar el contrato. */
export const KIND_FOTO_DNI_CONTRATO = "contract.id_card";

/**
 * Enmascara un IBAN conservando el prefijo (país + dígitos de control) y los
 * 4 últimos dígitos, que bastan para la conservación contable mínima.
 */
export function enmascararIban(iban: string): string {
  const limpio = iban.replace(/\s/g, "");
  return limpio.length > 8
    ? limpio.slice(0, 4) + "*".repeat(limpio.length - 8) + limpio.slice(-4)
    : "****";
}

export interface FicheroStorage {
  bucket: string;
  path: string;
}

export interface DatosRelacionadosRgpd {
  fotosInstalacion: Array<{ id: string; storage_path: string | null }>;
  documentos: Array<{
    id: string;
    subject_type: string;
    kind: string | null;
    storage_bucket: string | null;
    storage_path: string | null;
  }>;
  pruebas: Array<{
    id: string;
    customer_signature_path: string | null;
    representative_signature_path: string | null;
  }>;
}

export interface PlanFicherosRgpd {
  ficheros: FicheroStorage[];
  /** ids de documents cuyo fichero se borra (se marcan como borrados). */
  documentosBorrados: string[];
  /** ids de documents que se conservan (contrato firmado, etc.). */
  documentosConservados: string[];
  fotosInstalacionBorradas: string[];
}

/** ¿Se borra este documento? Todo lo del cliente sí; del contrato, solo el DNI. */
export function documentoSeBorra(d: DatosRelacionadosRgpd["documentos"][number]): boolean {
  if (d.subject_type === "contract") return d.kind === KIND_FOTO_DNI_CONTRATO;
  return true; // customer, free_trial (albarán de la prueba), lead…
}

/** Decide qué ficheros de Storage se borran. Función pura. */
export function planificarFicherosRgpd(datos: DatosRelacionadosRgpd): PlanFicherosRgpd {
  const ficheros: FicheroStorage[] = [];
  const vistos = new Set<string>();
  const anadir = (bucket: string | null | undefined, path: string | null | undefined) => {
    if (!bucket || !path) return;
    const clave = `${bucket}\u0000${path}`;
    if (vistos.has(clave)) return;
    vistos.add(clave);
    ficheros.push({ bucket, path });
  };

  const fotosInstalacionBorradas: string[] = [];
  for (const f of datos.fotosInstalacion) {
    anadir("installation-photos", f.storage_path);
    fotosInstalacionBorradas.push(f.id);
  }

  for (const p of datos.pruebas) {
    // La prueba no es un contrato: su albarán y las dos firmas se borran.
    anadir("free-trial-signatures", p.customer_signature_path);
    anadir("free-trial-signatures", p.representative_signature_path);
  }

  const documentosBorrados: string[] = [];
  const documentosConservados: string[] = [];
  for (const d of datos.documentos) {
    if (documentoSeBorra(d)) {
      anadir(d.storage_bucket || "contract-photos", d.storage_path);
      documentosBorrados.push(d.id);
    } else {
      documentosConservados.push(d.id);
    }
  }

  return { ficheros, documentosBorrados, documentosConservados, fotosInstalacionBorradas };
}

/** Agrupa por bucket y parte en lotes (la API de Storage borra por listas). */
export function lotesPorBucket(ficheros: FicheroStorage[], tamano = 100): Array<{ bucket: string; paths: string[] }> {
  const porBucket = new Map<string, string[]>();
  for (const f of ficheros) {
    const lista = porBucket.get(f.bucket) ?? [];
    lista.push(f.path);
    porBucket.set(f.bucket, lista);
  }
  const lotes: Array<{ bucket: string; paths: string[] }> = [];
  for (const [bucket, paths] of porBucket) {
    for (let i = 0; i < paths.length; i += tamano) {
      lotes.push({ bucket, paths: paths.slice(i, i + tamano) });
    }
  }
  return lotes;
}

/**
 * Formas en que puede estar guardado un teléfono en los registros de envío
 * (WhatsApp guarda a veces «whatsapp:+34…» o sin el «+»).
 */
export function variantesTelefono(...telefonos: Array<string | null | undefined>): string[] {
  const salida = new Set<string>();
  for (const t of telefonos) {
    const limpio = (t ?? "").replace(/[\s-]/g, "");
    if (limpio.length < 6) continue;
    const sinMas = limpio.replace(/^\+/, "");
    const conMas = `+${sinMas}`;
    for (const v of [limpio, sinMas, conMas, `whatsapp:${conMas}`]) salida.add(v);
    // Móvil español sin prefijo de país.
    if (/^34\d{9}$/.test(sinMas)) {
      const nacional = sinMas.slice(2);
      salida.add(nacional);
      salida.add(`+34${nacional}`);
    }
    if (/^\d{9}$/.test(sinMas)) {
      salida.add(`34${sinMas}`);
      salida.add(`+34${sinMas}`);
      salida.add(`whatsapp:+34${sinMas}`);
    }
  }
  return [...salida];
}

export function variantesCorreo(...correos: Array<string | null | undefined>): string[] {
  const salida = new Set<string>();
  for (const c of correos) {
    const limpio = (c ?? "").trim();
    if (!limpio.includes("@")) continue;
    salida.add(limpio);
    salida.add(limpio.toLowerCase());
  }
  return [...salida];
}

/** Campos con que se anonimiza cada tabla. */
export const ANON = {
  cliente: {
    first_name: MARCA_BORRADO,
    last_name: null,
    legal_name: MARCA_BORRADO,
    trade_name: null,
    email: null,
    phone_primary: null,
    phone_secondary: null,
    tax_id: null,
    notes: null,
  },
  lead: {
    first_name: MARCA_BORRADO,
    last_name: null,
    legal_name: MARCA_BORRADO,
    trade_name: null,
    email: null,
    phone_primary: null,
    phone_company: null,
    tax_id: null,
    notes: null,
    lost_reason: null,
  },
  direccion: {
    street_type: null,
    street: MARCA_BORRADO,
    street_number: null,
    portal: null,
    floor: null,
    door: null,
    notes: null,
    latitude: null,
    longitude: null,
    contact_name: null,
    contact_phone: null,
  },
  prueba: {
    customer_signer_name: MARCA_BORRADO,
    customer_signer_tax_id: null,
    customer_signature_path: null,
    representative_signature_path: null,
    notes: null,
  },
  correoOutbox: {
    to_email: CORREO_BORRADO,
    to_name: null,
    subject: MARCA_BORRADO,
    body_html: null,
    body_text: null,
  },
  correoEnvio: {
    to_email: CORREO_BORRADO,
    to_name: null,
    subject: MARCA_BORRADO,
    body_html: null,
    body_text: null,
    metadata: null,
    attachments_meta: null,
  },
  whatsapp: {
    to_phone: MARCA_BORRADO,
    body: null,
    template_variables: null,
    metadata: null,
  },
} as const;

export const CONSERVADO_POR_LEY = [
  "contrato y sus documentos (salvo la foto del DNI)",
  "albarán firmado de la instalación",
  "facturas y cobros",
  "registro de consentimientos",
];

export interface ResumenBorradoRgpd {
  ficheros_borrados: number;
  ficheros_con_error: number;
  leads_anonimizados: number;
  pruebas_anonimizadas: number;
  contactos_borrados: number;
  correos_anonimizados: number;
  whatsapp_anonimizados: number;
  accesos_portal_borrados: number;
  documentos_conservados: number;
  errores: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteAdmin = any;

const unicos = (xs: Array<string | null | undefined>) =>
  [...new Set(xs.filter((x): x is string => !!x))];

/**
 * Ejecuta el borrado completo. Lee primero todo lo que identifica al cliente
 * (correo, teléfonos, lead de origen) y luego anonimiza: si se hiciera al
 * revés ya no se podrían encontrar sus correos y WhatsApp.
 *
 * Cada paso es tolerante a fallos (se anota en `errores` y se sigue), para
 * que un error en una tabla secundaria no deje el cliente a medio borrar.
 * Es idempotente: se puede repetir sobre un cliente ya borrado.
 */
export async function ejecutarBorradoRgpd(
  admin: ClienteAdmin,
  entrada: { companyId: string; customerId: string; motivo: string; marcarBaja?: boolean },
): Promise<ResumenBorradoRgpd> {
  const { companyId, customerId } = entrada;
  const resumen: ResumenBorradoRgpd = {
    ficheros_borrados: 0,
    ficheros_con_error: 0,
    leads_anonimizados: 0,
    pruebas_anonimizadas: 0,
    contactos_borrados: 0,
    correos_anonimizados: 0,
    whatsapp_anonimizados: 0,
    accesos_portal_borrados: 0,
    documentos_conservados: 0,
    errores: [],
  };
  const paso = async (nombre: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      resumen.errores.push(`${nombre}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const datos = <T>(r: { data: T | null; error: { message: string } | null }, nombre: string): T => {
    if (r.error) throw new Error(`${nombre}: ${r.error.message}`);
    return (r.data ?? []) as T;
  };

  // 1) Lo que identifica al cliente, ANTES de tocar nada.
  const cli = await admin
    .from("customers")
    .select("id, email, phone_primary, phone_secondary, source_lead_id")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (cli.error) throw new Error(cli.error.message);
  if (!cli.data) throw new Error("Cliente no encontrado");
  const cliente = cli.data as {
    email: string | null;
    phone_primary: string | null;
    phone_secondary: string | null;
    source_lead_id: string | null;
  };

  let leadIds: string[] = [];
  let leadsDatos: Array<{ id: string; email: string | null; phone_primary: string | null; phone_company: string | null }> = [];
  await paso("leads", async () => {
    const r = await admin
      .from("leads")
      .select("id, email, phone_primary, phone_company")
      .eq("company_id", companyId)
      .eq("converted_to_customer_id", customerId);
    leadsDatos = datos(r, "leads");
    if (cliente.source_lead_id && !leadsDatos.some((l) => l.id === cliente.source_lead_id)) {
      const r2 = await admin
        .from("leads")
        .select("id, email, phone_primary, phone_company")
        .eq("company_id", companyId)
        .eq("id", cliente.source_lead_id);
      leadsDatos = leadsDatos.concat(datos(r2, "lead de origen"));
    }
    leadIds = unicos(leadsDatos.map((l) => l.id));
  });

  const correos = variantesCorreo(cliente.email, ...leadsDatos.map((l) => l.email));
  const telefonos = variantesTelefono(
    cliente.phone_primary,
    cliente.phone_secondary,
    ...leadsDatos.flatMap((l) => [l.phone_primary, l.phone_company]),
  );

  // 2) Ficheros: fotos de instalación, firmas de pruebas y documentos.
  const relacionados: DatosRelacionadosRgpd = { fotosInstalacion: [], documentos: [], pruebas: [] };
  let pruebaIds: string[] = [];
  await paso("pruebas", async () => {
    const r = await admin
      .from("free_trials")
      .select("id, customer_signature_path, representative_signature_path, delivery_note_document_id")
      .eq("company_id", companyId)
      .eq("customer_id", customerId);
    let filas = datos<Array<DatosRelacionadosRgpd["pruebas"][number] & { delivery_note_document_id: string | null }>>(r, "pruebas");
    if (leadIds.length) {
      const r2 = await admin
        .from("free_trials")
        .select("id, customer_signature_path, representative_signature_path, delivery_note_document_id")
        .eq("company_id", companyId)
        .in("lead_id", leadIds);
      filas = filas.concat(datos(r2, "pruebas del lead"));
    }
    const vistos = new Set<string>();
    relacionados.pruebas = filas.filter((f) => (vistos.has(f.id) ? false : (vistos.add(f.id), true)));
    pruebaIds = relacionados.pruebas.map((p) => p.id);
    const albaranes = unicos(filas.map((f) => f.delivery_note_document_id));
    if (albaranes.length) {
      const d = await admin
        .from("documents")
        .select("id, subject_type, kind, storage_bucket, storage_path")
        .eq("company_id", companyId)
        .in("id", albaranes);
      relacionados.documentos.push(...datos<DatosRelacionadosRgpd["documentos"]>(d, "albaranes"));
    }
  });
  await paso("fotos de instalación", async () => {
    const i = await admin
      .from("installations")
      .select("id")
      .eq("company_id", companyId)
      .eq("customer_id", customerId);
    const instIds = datos<Array<{ id: string }>>(i, "instalaciones").map((x) => x.id);
    if (!instIds.length) return;
    const f = await admin
      .from("installation_photos")
      .select("id, storage_path")
      .eq("company_id", companyId)
      .in("installation_id", instIds);
    relacionados.fotosInstalacion = datos(f, "fotos");
  });
  await paso("documentos", async () => {
    const c = await admin
      .from("contracts")
      .select("id")
      .eq("company_id", companyId)
      .eq("customer_id", customerId);
    const contratoIds = datos<Array<{ id: string }>>(c, "contratos").map((x) => x.id);
    const sujetos: Array<[string, string[]]> = [
      ["customer", [customerId]],
      ["lead", leadIds],
      ["free_trial", pruebaIds],
      ["contract", contratoIds],
    ];
    for (const [tipo, ids] of sujetos) {
      if (!ids.length) continue;
      const d = await admin
        .from("documents")
        .select("id, subject_type, kind, storage_bucket, storage_path")
        .eq("company_id", companyId)
        .eq("subject_type", tipo)
        .in("subject_id", ids)
        .is("deleted_at", null);
      relacionados.documentos.push(...datos<DatosRelacionadosRgpd["documentos"]>(d, `documentos ${tipo}`));
    }
  });

  const plan = planificarFicherosRgpd(relacionados);
  resumen.documentos_conservados = plan.documentosConservados.length;
  for (const lote of lotesPorBucket(plan.ficheros)) {
    try {
      const r = await admin.storage.from(lote.bucket).remove(lote.paths);
      if (r.error) {
        resumen.ficheros_con_error += lote.paths.length;
        resumen.errores.push(`storage ${lote.bucket}: ${r.error.message}`);
      } else {
        // remove() devuelve los objetos borrados; uno que ya no existía no cuenta.
        resumen.ficheros_borrados += Array.isArray(r.data) ? r.data.length : 0;
      }
    } catch (e) {
      resumen.ficheros_con_error += lote.paths.length;
      resumen.errores.push(`storage ${lote.bucket}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 3) Anonimizar. La ficha del cliente NO es tolerante a fallos: si no se
  //    puede anonimizar, la acción tiene que fallar (es repetible).
  {
    const cambios: Record<string, unknown> = { ...ANON.cliente };
    if (entrada.marcarBaja !== false) {
      cambios.deleted_at = new Date().toISOString();
      cambios.deleted_reason = `RGPD art. 17: ${entrada.motivo}`;
    }
    let r = await admin.from("customers").update(cambios).eq("id", customerId).eq("company_id", companyId);
    if (r.error && /deleted_reason/i.test(r.error.message ?? "")) {
      delete cambios.deleted_reason;
      r = await admin.from("customers").update(cambios).eq("id", customerId).eq("company_id", companyId);
    }
    if (r.error) throw new Error(`No se pudo anonimizar el cliente: ${r.error.message}`);
  }
  await paso("direcciones", async () => {
    const r = await admin.from("addresses").update(ANON.direccion).eq("company_id", companyId).eq("customer_id", customerId);
    if (r.error) throw new Error(r.error.message);
    if (leadIds.length) {
      const r2 = await admin.from("addresses").update(ANON.direccion).eq("company_id", companyId).in("lead_id", leadIds);
      if (r2.error) throw new Error(r2.error.message);
    }
  });
  await paso("cuentas bancarias", async () => {
    const r = await admin
      .from("customer_bank_accounts")
      .select("id, iban")
      .eq("customer_id", customerId)
      .eq("company_id", companyId);
    for (const b of datos<Array<{ id: string; iban: string | null }>>(r, "cuentas")) {
      if (!b.iban || b.iban.includes("*")) continue;
      const u = await admin
        .from("customer_bank_accounts")
        .update({ iban: enmascararIban(b.iban), account_holder_name: MARCA_BORRADO, is_validated: false })
        .eq("id", b.id)
        .eq("company_id", companyId);
      if (u.error) throw new Error(u.error.message);
    }
  });
  await paso("leads", async () => {
    if (!leadIds.length) return;
    const r = await admin.from("leads").update(ANON.lead).eq("company_id", companyId).in("id", leadIds).select("id");
    resumen.leads_anonimizados = datos<unknown[]>(r, "leads").length;
  });
  await paso("valoraciones", async () => {
    // Nota y comentario del cliente (B3). Tolerante a la migración sin aplicar.
    const r = await admin.from("valoraciones").delete().eq("company_id", companyId).eq("customer_id", customerId);
    if (r.error && !/valoraciones|does not exist|schema cache/i.test(r.error.message ?? "")) {
      throw new Error(r.error.message);
    }
  });
  await paso("contactos", async () => {
    const r = await admin.from("customer_contacts").delete().eq("company_id", companyId).eq("customer_id", customerId).select("id");
    resumen.contactos_borrados = datos<unknown[]>(r, "contactos").length;
  });
  await paso("pruebas", async () => {
    if (!pruebaIds.length) return;
    const r = await admin.from("free_trials").update(ANON.prueba).eq("company_id", companyId).in("id", pruebaIds).select("id");
    resumen.pruebas_anonimizadas = datos<unknown[]>(r, "pruebas").length;
  });
  await paso("fotos de instalación (filas)", async () => {
    if (!plan.fotosInstalacionBorradas.length) return;
    const r = await admin.from("installation_photos").delete().eq("company_id", companyId).in("id", plan.fotosInstalacionBorradas);
    if (r.error) throw new Error(r.error.message);
  });
  await paso("documentos (filas)", async () => {
    if (!plan.documentosBorrados.length) return;
    const r = await admin
      .from("documents")
      .update({ deleted_at: new Date().toISOString(), filename: MARCA_BORRADO })
      .eq("company_id", companyId)
      .in("id", plan.documentosBorrados);
    if (r.error) throw new Error(r.error.message);
  });

  // Correos y WhatsApp: por la ficha (cliente o lead) y por la dirección.
  const anonimizarEnvios = async (
    tabla: string,
    cambios: Record<string, unknown>,
    filtros: Array<[string, "eq" | "in", string | string[]]>,
  ) => {
    const ids = new Set<string>();
    for (const [col, op, valor] of filtros) {
      if (Array.isArray(valor) && !valor.length) continue;
      let q = admin.from(tabla).update(cambios).eq("company_id", companyId);
      q = op === "eq" ? q.eq(col, valor) : q.in(col, valor);
      const r = await q.select("id");
      for (const f of datos<Array<{ id: string }>>(r, tabla)) ids.add(f.id);
    }
    return ids.size;
  };
  await paso("email_outbox", async () => {
    resumen.correos_anonimizados += await anonimizarEnvios("email_outbox", ANON.correoOutbox, [
      ["related_id", "eq", customerId],
      ["subject_id", "eq", customerId],
      ["related_id", "in", leadIds],
      ["to_email", "in", correos],
    ]);
  });
  await paso("email_sends", async () => {
    resumen.correos_anonimizados += await anonimizarEnvios("email_sends", ANON.correoEnvio, [
      ["customer_id", "eq", customerId],
      ["lead_id", "in", leadIds],
      ["to_email", "in", correos],
    ]);
  });
  await paso("whatsapp_sends", async () => {
    resumen.whatsapp_anonimizados = await anonimizarEnvios("whatsapp_sends", ANON.whatsapp, [
      ["customer_id", "eq", customerId],
      ["lead_id", "in", leadIds],
      ["to_phone", "in", telefonos],
    ]);
  });

  // Acceso al portal: se borra el usuario de Auth (la fila cae en cascada).
  await paso("portal", async () => {
    const r = await admin
      .from("customer_portal_accounts")
      .select("id, user_id")
      .eq("company_id", companyId)
      .eq("customer_id", customerId);
    for (const a of datos<Array<{ id: string; user_id: string }>>(r, "portal")) {
      const d = await admin.auth.admin.deleteUser(a.user_id);
      if (d?.error && !/not found/i.test(d.error.message ?? "")) throw new Error(d.error.message);
      await admin.from("customer_portal_accounts").delete().eq("id", a.id).eq("company_id", companyId);
      resumen.accesos_portal_borrados += 1;
    }
  });

  return resumen;
}
