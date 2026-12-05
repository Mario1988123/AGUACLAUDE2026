import "server-only";

/**
 * Lee los textos de desistimiento guardados por la empresa
 * (company_settings.desistimiento_*). Tolerante: si la migración
 * 20261205110000 aún no está aplicada o falla la lectura, devuelve null y el
 * PDF usa el texto por defecto (el contrato SIEMPRE lleva el anexo).
 */
export async function leerDesistimientoGuardado(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  companyId: string,
): Promise<{ informacion: string | null; formulario: string | null; actualizadoAt: string | null } | null> {
  try {
    const { data, error } = await supabase
      .from("company_settings")
      .select("desistimiento_informacion, desistimiento_formulario, desistimiento_actualizado_at")
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) return null;
    const d = (data ?? {}) as {
      desistimiento_informacion?: string | null;
      desistimiento_formulario?: string | null;
      desistimiento_actualizado_at?: string | null;
    };
    return {
      informacion: d.desistimiento_informacion ?? null,
      formulario: d.desistimiento_formulario ?? null,
      actualizadoAt: d.desistimiento_actualizado_at ?? null,
    };
  } catch {
    return null;
  }
}
