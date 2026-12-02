import "server-only";

import {
  VISION_APPS_POR_DEFECTO,
  multiDireccionDesdeExtra,
  parteTecnicoDesdeExtra,
  visionAppsDesdeExtra,
  type VisionApps,
} from "./ajustes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = any;

/**
 * Visión apps de una empresa. FALLA CERRADO: ante error de lectura, fila
 * ausente o JSON raro devuelve "default" y se ve lo clásico.
 */
export async function visionAppsDeEmpresa(
  cliente: Cliente,
  companyId: string | null | undefined,
): Promise<VisionApps> {
  if (!companyId) return VISION_APPS_POR_DEFECTO;
  try {
    const { data, error } = await cliente
      .from("company_settings")
      .select("extra")
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) {
      console.error("[vision-apps]", error.message);
      return VISION_APPS_POR_DEFECTO;
    }
    return visionAppsDesdeExtra(data?.extra);
  } catch {
    return VISION_APPS_POR_DEFECTO;
  }
}

/** Atajo: ¿la empresa tiene encendido el asistente AS? */
export async function asistenteActivo(
  cliente: Cliente,
  companyId: string | null | undefined,
): Promise<boolean> {
  return (await visionAppsDeEmpresa(cliente, companyId)) === "as";
}

/**
 * ¿La empresa tiene encendido «Varias direcciones»? FALLA CERRADO: ante error
 * de lectura, fila ausente o JSON raro devuelve false y se ve lo de siempre.
 */
export async function multiDireccionDeEmpresa(
  cliente: Cliente,
  companyId: string | null | undefined,
): Promise<boolean> {
  if (!companyId) return false;
  try {
    const { data, error } = await cliente
      .from("company_settings")
      .select("extra")
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) {
      console.error("[multi-direccion]", error.message);
      return false;
    }
    return multiDireccionDesdeExtra(data?.extra);
  } catch {
    return false;
  }
}

/**
 * ¿La empresa tiene encendido el parte nuevo del técnico? FALLA CERRADO: ante
 * error de lectura, fila ausente o JSON raro devuelve false y se ve el parte
 * clásico.
 */
export async function parteTecnicoDeEmpresa(
  cliente: Cliente,
  companyId: string | null | undefined,
): Promise<boolean> {
  if (!companyId) return false;
  try {
    const { data, error } = await cliente
      .from("company_settings")
      .select("extra")
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) {
      console.error("[parte-tecnico]", error.message);
      return false;
    }
    return parteTecnicoDesdeExtra(data?.extra);
  } catch {
    return false;
  }
}
