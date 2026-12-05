import "server-only";

import {
  hashEvento,
  type EventoFirmaGuardado,
  type EventoFirmaHasheable,
} from "./nucleo";

/**
 * Pista de auditoría de la firma a distancia (firma_eventos, §6 del diseño).
 *
 * Solo inserciones. Cada evento lleva el hash del anterior; el índice único
 * (sobre_id, hash_anterior) impide que dos inserciones concurrentes bifurquen
 * la cadena: la que pierde vuelve a leer el último eslabón y reintenta.
 * La hora es SIEMPRE la del servidor.
 *
 * En `datos` no van DNI, IBAN ni la imagen de la firma: solo huellas y metadatos.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface NuevoEventoFirma {
  companyId: string;
  sobreId: string;
  tipo: string;
  actor: "sistema" | "empresa" | "firmante";
  actorUserId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  datos?: Record<string, unknown>;
}

async function ultimoHash(admin: Admin, companyId: string, sobreId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("firma_eventos")
    .select("hash")
    .eq("sobre_id", sobreId)
    .eq("company_id", companyId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { hash: string } | null)?.hash ?? null;
}

/**
 * Añade un evento a la cadena. Devuelve su hash. Lanza si no lo consigue tras
 * varios reintentos (quien llama decide si eso bloquea o no).
 */
export async function registrarEventoFirma(admin: Admin, ev: NuevoEventoFirma): Promise<string> {
  for (let intento = 0; intento < 5; intento++) {
    const anterior = await ultimoHash(admin, ev.companyId, ev.sobreId);
    const contenido: EventoFirmaHasheable = {
      sobre_id: ev.sobreId,
      tipo: ev.tipo,
      ocurrido_at: new Date().toISOString(),
      actor: ev.actor,
      actor_user_id: ev.actorUserId ?? null,
      ip: ev.ip ?? null,
      user_agent: ev.userAgent ? ev.userAgent.slice(0, 500) : null,
      datos: ev.datos ?? {},
    };
    const hash = hashEvento(anterior, contenido);
    const { error } = await admin.from("firma_eventos").insert({
      company_id: ev.companyId,
      ...contenido,
      hash_anterior: anterior,
      hash,
    });
    if (!error) return hash;
    // 23505 = otro evento ocupó este eslabón a la vez: se relee y se reintenta.
    if ((error as { code?: string }).code !== "23505") throw new Error(error.message);
  }
  throw new Error("No se pudo encadenar el evento de firma (demasiada concurrencia)");
}

/** Igual que registrarEventoFirma pero sin lanzar: para eventos que no deben romper el flujo. */
export async function registrarEventoFirmaSeguro(admin: Admin, ev: NuevoEventoFirma): Promise<string | null> {
  try {
    return await registrarEventoFirma(admin, ev);
  } catch (e) {
    console.error(`[firma-remota] evento ${ev.tipo} no registrado:`, e);
    return null;
  }
}

export interface EventoFirmaLeido extends EventoFirmaGuardado {
  id: number;
}

/** Cadena completa de un sobre, en orden de inserción. */
export async function leerEventosFirma(
  admin: Admin,
  companyId: string,
  sobreId: string,
): Promise<EventoFirmaLeido[]> {
  const { fetchAllRows } = await import("@/shared/lib/supabase/fetch-all");
  return fetchAllRows<EventoFirmaLeido>(
    (desde, hasta) =>
      admin
        .from("firma_eventos")
        .select("id, sobre_id, tipo, ocurrido_at, actor, actor_user_id, ip, user_agent, datos, hash_anterior, hash")
        .eq("sobre_id", sobreId)
        .eq("company_id", companyId)
        .order("id", { ascending: true })
        .range(desde, hasta),
    { label: "firma_eventos" },
  );
}
