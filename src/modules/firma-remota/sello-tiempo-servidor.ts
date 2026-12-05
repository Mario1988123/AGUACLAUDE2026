import "server-only";

import { registrarEventoFirmaSeguro } from "./eventos-servidor";
import { TSA_MAX_INTENTOS, TSA_POR_DEFECTO, normalizarHuellaHex, pedirSelloTiempo } from "./sello-tiempo";

/**
 * Sello de tiempo del documento final (tabla firma_sellos_tiempo).
 *
 * NUNCA bloquea la firma ni lanza: si la TSA falla o tarda más de 8 s se
 * anota en la pista (solo el primer fallo, para no llenarla cada hora) y el
 * cron horario reintenta hasta TSA_MAX_INTENTOS; luego queda «fallido».
 * La TSA recibe solo la huella SHA-256 (ningún dato personal).
 *
 * URL configurable con FIRMA_TSA_URL (vacía = FreeTSA). FIRMA_TSA_URL=off
 * desactiva la petición (todo queda pendiente).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type EstadoSello = "sellado" | "pendiente" | "fallido" | "sin_tabla";

export function tsaConfigurada(): { url: string; nombre: string } | null {
  const url = process.env.FIRMA_TSA_URL?.trim();
  if (!url) return { url: TSA_POR_DEFECTO.url, nombre: TSA_POR_DEFECTO.nombre };
  if (url.toLowerCase() === "off") return null;
  let nombre = url;
  try {
    nombre = new URL(url).host;
  } catch {
    /* se deja la URL */
  }
  return { url, nombre };
}

interface FilaSello {
  id: string;
  estado: "pendiente" | "sellado" | "fallido";
  intentos: number;
}

/** Solo deja la fila pendiente (sin llamar a la TSA). No lanza. */
export async function dejarSelloPendiente(
  admin: Admin,
  a: { companyId: string; sobreId: string; huella: string },
): Promise<void> {
  try {
    const huella = normalizarHuellaHex(a.huella);
    if (!huella) return;
    const tsa = tsaConfigurada();
    const { error } = await admin.from("firma_sellos_tiempo").upsert(
      { company_id: a.companyId, sobre_id: a.sobreId, huella_sha256: huella, tsa_nombre: tsa?.nombre ?? null, tsa_url: tsa?.url ?? null },
      { onConflict: "sobre_id,huella_sha256", ignoreDuplicates: true },
    );
    if (error) console.error("[firma-remota] sello de tiempo pendiente:", error.message);
  } catch (e) {
    console.error("[firma-remota] sello de tiempo pendiente:", e);
  }
}

/**
 * Asegura la fila del sello (pendiente) y lo intenta una vez. Seguro ante
 * concurrencia: solo pide el sello quien gana el update condicional de
 * `intentos`.
 */
export async function sellarTiempoSobre(
  admin: Admin,
  a: { companyId: string; sobreId: string; huella: string },
): Promise<EstadoSello> {
  try {
    const huella = normalizarHuellaHex(a.huella);
    if (!huella) return "fallido";
    const tsa = tsaConfigurada();

    const { error: insErr } = await admin.from("firma_sellos_tiempo").upsert(
      {
        company_id: a.companyId,
        sobre_id: a.sobreId,
        huella_sha256: huella,
        tsa_nombre: tsa?.nombre ?? null,
        tsa_url: tsa?.url ?? null,
      },
      { onConflict: "sobre_id,huella_sha256", ignoreDuplicates: true },
    );
    if (insErr) {
      // Migración 20261205110000 sin aplicar: la firma sigue igual, sin sello.
      console.error("[firma-remota] sello de tiempo (tabla):", insErr.message);
      return "sin_tabla";
    }
    const { data, error } = await admin
      .from("firma_sellos_tiempo")
      .select("id, estado, intentos")
      .eq("sobre_id", a.sobreId)
      .eq("company_id", a.companyId)
      .eq("huella_sha256", huella)
      .maybeSingle();
    if (error || !data) return "pendiente";
    const fila = data as FilaSello;
    if (fila.estado !== "pendiente") return fila.estado;
    if (!tsa) return "pendiente";

    // Reclamar el intento (otro proceso a la vez → se lo deja a él).
    const ahora = new Date().toISOString();
    const { data: reclamado } = await admin
      .from("firma_sellos_tiempo")
      .update({ intentos: fila.intentos + 1, ultimo_intento_at: ahora, tsa_nombre: tsa.nombre, tsa_url: tsa.url })
      .eq("id", fila.id)
      .eq("company_id", a.companyId)
      .eq("estado", "pendiente")
      .eq("intentos", fila.intentos)
      .select("id");
    if (!reclamado?.length) return "pendiente";
    const intento = fila.intentos + 1;

    const r = await pedirSelloTiempo(huella, { url: tsa.url });
    if (r.ok) {
      const { error: upErr } = await admin
        .from("firma_sellos_tiempo")
        .update({
          estado: "sellado",
          tsr_der_b64: Buffer.from(r.tsr).toString("base64"),
          numero_serie: r.info.numeroSerie,
          sellado_at: r.info.fechaIso,
          politica_oid: r.info.politica,
          ultimo_error: null,
        })
        .eq("id", fila.id)
        .eq("company_id", a.companyId)
        .eq("estado", "pendiente");
      if (upErr) {
        console.error("[firma-remota] guardar sello de tiempo:", upErr.message);
        return "pendiente";
      }
      await registrarEventoFirmaSeguro(admin, {
        companyId: a.companyId,
        sobreId: a.sobreId,
        tipo: "sello_tiempo",
        actor: "sistema",
        datos: {
          huella,
          tsa: tsa.nombre,
          tsa_cn: r.info.tsa,
          numero_serie: r.info.numeroSerie,
          sellado_at: r.info.fechaIso,
          politica: r.info.politica,
          intento,
        },
      });
      return "sellado";
    }

    const agotado = intento >= TSA_MAX_INTENTOS;
    await admin
      .from("firma_sellos_tiempo")
      .update({ ultimo_error: r.error.slice(0, 300), ...(agotado ? { estado: "fallido" } : {}) })
      .eq("id", fila.id)
      .eq("company_id", a.companyId)
      .eq("estado", "pendiente");
    if (intento === 1 || agotado) {
      await registrarEventoFirmaSeguro(admin, {
        companyId: a.companyId,
        sobreId: a.sobreId,
        tipo: agotado ? "sello_tiempo_fallido" : "sello_tiempo_pendiente",
        actor: "sistema",
        datos: { huella, tsa: tsa.nombre, intento, error: r.error.slice(0, 200) },
      });
    }
    return agotado ? "fallido" : "pendiente";
  } catch (e) {
    console.error("[firma-remota] sello de tiempo:", e);
    return "pendiente";
  }
}

/**
 * Cron horario: (1) asegura la fila pendiente de los sobres sellados en los
 * últimos 2 días que no la tengan (p. ej. la función se cortó tras el
 * documento final) y (2) reintenta los pendientes que no se hayan intentado
 * en los últimos 50 minutos. Lotes pequeños: cada petición puede tardar 8 s.
 */
export async function reintentarSellosTiempo(
  admin: Admin,
  empresas: string[],
): Promise<{ sellados: number; pendientes: number; errores: string[] }> {
  const out = { sellados: 0, pendientes: 0, errores: [] as string[] };
  if (empresas.length === 0) return out;
  const ahora = Date.now();
  try {
    const { data: recientes, error } = await admin
      .from("contract_remote_signatures")
      .select("id, company_id, documento_final_sha256")
      .in("company_id", empresas)
      .not("documento_final_sha256", "is", null)
      .gte("signed_at", new Date(ahora - 2 * 86_400_000).toISOString())
      .limit(100);
    if (error) throw new Error(error.message);
    const filas = ((recientes ?? []) as Array<{ id: string; company_id: string; documento_final_sha256: string }>)
      .filter((s) => normalizarHuellaHex(s.documento_final_sha256))
      .map((s) => ({ company_id: s.company_id, sobre_id: s.id, huella_sha256: s.documento_final_sha256 }));
    if (filas.length) {
      const { error: upErr } = await admin
        .from("firma_sellos_tiempo")
        .upsert(filas, { onConflict: "sobre_id,huella_sha256", ignoreDuplicates: true });
      if (upErr) throw new Error(upErr.message);
    }

    const { data: pendientes, error: pErr } = await admin
      .from("firma_sellos_tiempo")
      .select("company_id, sobre_id, huella_sha256, ultimo_intento_at")
      .in("company_id", empresas)
      .eq("estado", "pendiente")
      .or(`ultimo_intento_at.is.null,ultimo_intento_at.lt.${new Date(ahora - 50 * 60_000).toISOString()}`)
      .order("creado_at", { ascending: true })
      .limit(5);
    if (pErr) throw new Error(pErr.message);
    for (const p of (pendientes ?? []) as Array<{ company_id: string; sobre_id: string; huella_sha256: string }>) {
      const r = await sellarTiempoSobre(admin, { companyId: p.company_id, sobreId: p.sobre_id, huella: p.huella_sha256 });
      if (r === "sellado") out.sellados++;
      else if (r === "pendiente") out.pendientes++;
      // Si la TSA está caída, no se insiste con el resto en esta hora.
      if (r === "pendiente") break;
    }
  } catch (e) {
    out.errores.push(`sellos de tiempo: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

export interface SelloPublico {
  estado: "sellado" | "pendiente" | "fallido";
  tsa: string | null;
  numeroSerie: string | null;
  selladoAt: string | null;
}

/** Estado del sello de varias huellas (para la verificación y la ficha). */
export async function leerSellos(
  admin: Admin,
  sobreIds: string[],
): Promise<Map<string, SelloPublico & { huella: string; tsrB64: string | null }>> {
  const mapa = new Map<string, SelloPublico & { huella: string; tsrB64: string | null }>();
  if (sobreIds.length === 0) return mapa;
  const { data, error } = await admin
    .from("firma_sellos_tiempo")
    .select("sobre_id, huella_sha256, estado, tsa_nombre, numero_serie, sellado_at, tsr_der_b64")
    .in("sobre_id", sobreIds)
    .limit(200);
  if (error) return mapa; // tabla aún sin crear: sin sello
  for (const f of (data ?? []) as Array<{
    sobre_id: string;
    huella_sha256: string;
    estado: SelloPublico["estado"];
    tsa_nombre: string | null;
    numero_serie: string | null;
    sellado_at: string | null;
    tsr_der_b64: string | null;
  }>) {
    mapa.set(`${f.sobre_id}:${f.huella_sha256}`, {
      estado: f.estado,
      tsa: f.tsa_nombre,
      numeroSerie: f.numero_serie,
      selladoAt: f.sellado_at,
      huella: f.huella_sha256,
      tsrB64: f.tsr_der_b64,
    });
  }
  return mapa;
}
