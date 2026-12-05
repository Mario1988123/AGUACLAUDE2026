import "server-only";

import { leerSellos } from "./sello-tiempo-servidor";
import {
  normalizarCodigoSobre,
  normalizarHuella,
  vistaVerificacion,
  type DocumentoVerificado,
  type FilaSobreVerificable,
} from "./verificacion";

/**
 * Búsquedas de la verificación pública. Cliente de servicio (no hay sesión)
 * pero SOLO se seleccionan columnas sin datos personales y la salida pasa
 * siempre por vistaVerificacion (código, fecha, huellas y sello).
 * El código no lleva empresa: puede repetirse entre empresas (muy raro); se
 * devuelven todos los que casen.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const COLUMNAS = "id, codigo, signed_at, estado, documento_final_sha256, documento_presentado_sha256";

async function aVistas(admin: Admin, filas: FilaSobreVerificable[]): Promise<Array<DocumentoVerificado & { sobreId: string }>> {
  const firmadas = filas.filter((f) => f.signed_at && f.documento_final_sha256);
  const sellos = await leerSellos(
    admin,
    firmadas.map((f) => f.id),
  );
  const out: Array<DocumentoVerificado & { sobreId: string }> = [];
  for (const f of firmadas) {
    const v = vistaVerificacion(f, sellos.get(`${f.id}:${f.documento_final_sha256}`));
    if (v) out.push({ ...v, sobreId: f.id });
  }
  return out;
}

export async function verificarPorCodigo(admin: Admin, codigoEntrada: unknown): Promise<DocumentoVerificado[]> {
  const codigo = normalizarCodigoSobre(codigoEntrada);
  if (!codigo) return [];
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .select(COLUMNAS)
    .eq("codigo", codigo)
    .not("signed_at", "is", null)
    .limit(5);
  if (error) throw new Error(error.message);
  return (await aVistas(admin, (data ?? []) as FilaSobreVerificable[])).map(({ sobreId: _s, ...v }) => v);
}

export async function verificarPorHuella(
  admin: Admin,
  huellaEntrada: unknown,
): Promise<Array<DocumentoVerificado & { coincide: "final" | "presentado" }>> {
  const huella = normalizarHuella(huellaEntrada);
  if (!huella) return [];
  const [fin, pre] = await Promise.all([
    admin.from("contract_remote_signatures").select(COLUMNAS).eq("documento_final_sha256", huella).limit(5),
    admin.from("contract_remote_signatures").select(COLUMNAS).eq("documento_presentado_sha256", huella).limit(5),
  ]);
  if (fin.error) throw new Error(fin.error.message);
  if (pre.error) throw new Error(pre.error.message);
  const finales = await aVistas(admin, (fin.data ?? []) as FilaSobreVerificable[]);
  const presentados = await aVistas(admin, (pre.data ?? []) as FilaSobreVerificable[]);
  return [
    ...finales.map(({ sobreId: _s, ...v }) => ({ ...v, coincide: "final" as const })),
    ...presentados.map(({ sobreId: _s, ...v }) => ({ ...v, coincide: "presentado" as const })),
  ];
}

/** Respuesta .tsr del sello de un documento final (para validarla con openssl). */
export async function tsrPorCodigo(
  admin: Admin,
  codigoEntrada: unknown,
  huellaEntrada: unknown,
): Promise<Uint8Array | null> {
  const codigo = normalizarCodigoSobre(codigoEntrada);
  const huella = normalizarHuella(huellaEntrada);
  if (!codigo || !huella) return null;
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .select("id")
    .eq("codigo", codigo)
    .eq("documento_final_sha256", huella)
    .not("signed_at", "is", null)
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const sellos = await leerSellos(admin, [(data as { id: string }).id]);
  const s = sellos.get(`${(data as { id: string }).id}:${huella}`);
  if (s?.estado !== "sellado" || !s.tsrB64) return null;
  return new Uint8Array(Buffer.from(s.tsrB64, "base64"));
}
