import "server-only";

/**
 * Purgas por plazo de conservación (Mario 2026-12-04), lado servidor. Las
 * lanza el cron diario. Por empresa, en lotes e idempotentes: lo ya purgado
 * deja de cumplir el filtro, así que un corte por tiempo se retoma al día
 * siguiente. Cada empresa con algo purgado deja un evento de empresa
 * `rgpd.purga_conservacion` con los recuentos. Plazos en ./plazos.ts.
 *
 * Todas las empresas (también pausadas o de baja): el plazo legal corre igual.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  ESTADOS_PRUEBA_CERRADA_SIN_VENTA,
  cortesConservacion,
  pruebaPurgable,
  rutasFirmas,
  type PruebaConservacion,
} from "./plazos";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const LOTE = 200;
const TROZO_IN = 150;
const BUCKET_FIRMAS = "free-trial-signatures";
const BUCKET_CHAT_ADJUNTOS = "chat-files";
const BUCKET_CHAT_AUDIO = "chat-audio";

export interface ResumenPurgaEmpresa {
  pruebas_firmas_borradas: number;
  fichajes_sin_ubicacion: number;
  mensajes_chat_borrados: number;
  ficheros_borrados: number;
}

export interface ResumenPurgas extends ResumenPurgaEmpresa {
  empresas: number;
  empresas_con_purga: number;
  errores: number;
  cortado_por_tiempo: boolean;
}

/** Borra ficheros; true si el almacenamiento respondió sin error. */
async function borrarFicheros(admin: Admin, bucket: string, rutas: string[]): Promise<boolean> {
  if (rutas.length === 0) return true;
  const { error } = await admin.storage.from(bucket).remove(rutas);
  if (error) {
    console.error("[purgas] storage", bucket, error.message);
    return false;
  }
  return true;
}

type FilaPrueba = PruebaConservacion & { id: string };

async function purgarFirmasPruebas(
  admin: Admin,
  companyId: string,
  corte: Date,
  fuera: () => boolean,
  r: ResumenPurgaEmpresa,
) {
  const candidatas = await fetchAllRows<FilaPrueba>(
    (from, to) =>
      admin
        .from("free_trials")
        .select(
          "id, status, decided_outcome, generated_contract_id, decided_at, removed_at, expires_at, updated_at, customer_signature_path, representative_signature_path, customer_signer_tax_id",
        )
        .eq("company_id", companyId)
        .in("status", ESTADOS_PRUEBA_CERRADA_SIN_VENTA as unknown as string[])
        .or("customer_signature_path.not.is.null,representative_signature_path.not.is.null,customer_signer_tax_id.not.is.null")
        .order("id")
        .range(from, to),
    { label: "purgas/pruebas" },
  );
  const purgables = candidatas.filter((p) => pruebaPurgable(p, corte));
  for (let i = 0; i < purgables.length; i += LOTE) {
    if (fuera()) return;
    const lote = purgables.slice(i, i + LOTE);
    const rutas = lote.flatMap(rutasFirmas);
    // Si el almacenamiento falla no se toca la fila: mañana se reintenta.
    if (!(await borrarFicheros(admin, BUCKET_FIRMAS, rutas))) continue;
    const { data, error } = await admin
      .from("free_trials")
      .update({
        customer_signature_path: null,
        representative_signature_path: null,
        customer_signer_tax_id: null,
      })
      .eq("company_id", companyId)
      .in(
        "id",
        lote.map((p) => p.id),
      )
      .select("id");
    if (error) throw new Error(`free_trials: ${error.message}`);
    r.pruebas_firmas_borradas += (data ?? []).length;
    r.ficheros_borrados += rutas.length;
  }
}

async function purgarUbicacionFichajes(
  admin: Admin,
  companyId: string,
  corte: Date,
  fuera: () => boolean,
  r: ResumenPurgaEmpresa,
) {
  while (!fuera()) {
    const { data, error } = await admin
      .from("time_punches")
      .select("id")
      .eq("company_id", companyId)
      .lt("punched_at", corte.toISOString())
      .or("geo_latitude.not.is.null,geo_longitude.not.is.null,accuracy_meters.not.is.null")
      .limit(LOTE);
    if (error) throw new Error(`time_punches: ${error.message}`);
    const ids = ((data ?? []) as Array<{ id: string }>).map((f) => f.id);
    if (ids.length === 0) return;
    const u = await admin
      .from("time_punches")
      .update({ geo_latitude: null, geo_longitude: null, accuracy_meters: null })
      .eq("company_id", companyId)
      .in("id", ids)
      .select("id");
    if (u.error) throw new Error(`time_punches: ${u.error.message}`);
    r.fichajes_sin_ubicacion += (u.data ?? []).length;
    if (ids.length < LOTE) return;
  }
}

async function purgarMensajesChat(
  admin: Admin,
  companyId: string,
  corte: Date,
  fuera: () => boolean,
  r: ResumenPurgaEmpresa,
) {
  const hilos = await fetchAllRows<{ id: string }>(
    (from, to) => admin.from("chat_threads").select("id").eq("company_id", companyId).order("id").range(from, to),
    { label: "purgas/chat-hilos" },
  );
  const idsHilo = hilos.map((h) => h.id);
  for (let i = 0; i < idsHilo.length; i += TROZO_IN) {
    const trozo = idsHilo.slice(i, i + TROZO_IN);
    while (!fuera()) {
      const { data, error } = await admin
        .from("chat_messages")
        .select("id, audio_path, attachment_path")
        .in("thread_id", trozo)
        .lt("created_at", corte.toISOString())
        .limit(LOTE);
      if (error) throw new Error(`chat_messages: ${error.message}`);
      const filas = (data ?? []) as Array<{ id: string; audio_path: string | null; attachment_path: string | null }>;
      if (filas.length === 0) break;
      const audios = filas.map((f) => f.audio_path).filter((p): p is string => !!p);
      const adjuntos = filas.map((f) => f.attachment_path).filter((p): p is string => !!p);
      const ok =
        (await borrarFicheros(admin, BUCKET_CHAT_AUDIO, audios)) &&
        (await borrarFicheros(admin, BUCKET_CHAT_ADJUNTOS, adjuntos));
      // Sin poder borrar los ficheros no se borra el mensaje (perdería la ruta).
      if (!ok) break;
      const d = await admin
        .from("chat_messages")
        .delete()
        .in("thread_id", trozo)
        .in(
          "id",
          filas.map((f) => f.id),
        )
        .select("id");
      if (d.error) throw new Error(`chat_messages: ${d.error.message}`);
      r.mensajes_chat_borrados += (d.data ?? []).length;
      r.ficheros_borrados += audios.length + adjuntos.length;
      if (filas.length < LOTE) break;
    }
    if (fuera()) return;
  }
}

export async function purgarPlazosConservacion(
  admin: Admin,
  opts: { ahora?: Date; fueraDeTiempo?: () => boolean } = {},
): Promise<ResumenPurgas> {
  const ahora = opts.ahora ?? new Date();
  const fuera = opts.fueraDeTiempo ?? (() => false);
  const cortes = cortesConservacion(ahora);
  const total: ResumenPurgas = {
    empresas: 0,
    empresas_con_purga: 0,
    errores: 0,
    cortado_por_tiempo: false,
    pruebas_firmas_borradas: 0,
    fichajes_sin_ubicacion: 0,
    mensajes_chat_borrados: 0,
    ficheros_borrados: 0,
  };
  const empresas = await fetchAllRows<{ id: string }>(
    (from, to) => admin.from("companies").select("id").order("id").range(from, to),
    { label: "purgas/empresas" },
  );
  for (const { id: companyId } of empresas) {
    if (fuera()) {
      total.cortado_por_tiempo = true;
      break;
    }
    total.empresas++;
    const r: ResumenPurgaEmpresa = {
      pruebas_firmas_borradas: 0,
      fichajes_sin_ubicacion: 0,
      mensajes_chat_borrados: 0,
      ficheros_borrados: 0,
    };
    // Cada purga por separado: si una falla, las demás siguen.
    const pasos: Array<[string, () => Promise<void>]> = [
      ["pruebas", () => purgarFirmasPruebas(admin, companyId, cortes.firmasPrueba, fuera, r)],
      ["fichajes", () => purgarUbicacionFichajes(admin, companyId, cortes.ubicacionFichajes, fuera, r)],
      ["chat", () => purgarMensajesChat(admin, companyId, cortes.mensajesChat, fuera, r)],
    ];
    for (const [nombre, paso] of pasos) {
      try {
        await paso();
      } catch (e) {
        total.errores++;
        console.error("[purgas]", nombre, companyId, e instanceof Error ? e.message : e);
      }
    }
    const algo = r.pruebas_firmas_borradas + r.fichajes_sin_ubicacion + r.mensajes_chat_borrados;
    if (algo > 0) {
      total.empresas_con_purga++;
      const { error } = await admin.from("events").insert({
        company_id: companyId,
        subject_type: "company",
        subject_id: companyId,
        kind: "rgpd.purga_conservacion",
        payload: {
          ...r,
          cortes: {
            firmas_prueba: cortes.firmasPrueba.toISOString(),
            ubicacion_fichajes: cortes.ubicacionFichajes.toISOString(),
            mensajes_chat: cortes.mensajesChat.toISOString(),
          },
        },
        visibility: "system",
      });
      if (error) console.error("[purgas] evento", companyId, error.message);
    }
    total.pruebas_firmas_borradas += r.pruebas_firmas_borradas;
    total.fichajes_sin_ubicacion += r.fichajes_sin_ubicacion;
    total.mensajes_chat_borrados += r.mensajes_chat_borrados;
    total.ficheros_borrados += r.ficheros_borrados;
  }
  if (fuera()) total.cortado_por_tiempo = true;
  return total;
}
