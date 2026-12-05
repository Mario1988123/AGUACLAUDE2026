"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  DESISTIMIENTO_FORMULARIO_POR_DEFECTO,
  DESISTIMIENTO_INFO_POR_DEFECTO,
  DESISTIMIENTO_MAX_CARACTERES,
  textoAGuardar,
  textoEfectivo,
} from "@/modules/contracts/desistimiento";
import { leerDesistimientoGuardado } from "@/modules/contracts/desistimiento-servidor";

/**
 * Información y formulario de desistimiento por empresa (P9 de Mario). Solo
 * el administrador de la empresa. Se escribe con el cliente de servicio tras
 * comprobar el permiso y SIEMPRE filtrando por su company_id.
 */

async function sesionAdmin() {
  const session = await requireSession();
  if (!session.is_superadmin && !session.roles.includes("company_admin")) {
    throw new Error("Solo el administrador de la empresa puede cambiar el desistimiento.");
  }
  if (!session.company_id) throw new Error("Sin empresa");
  return session as typeof session & { company_id: string };
}

export interface ConfigDesistimiento {
  informacion: string;
  formulario: string;
  personalizadaInformacion: boolean;
  personalizadoFormulario: boolean;
  actualizadoAt: string | null;
  /** false si la migración aún no está aplicada (no se puede guardar). */
  disponible: boolean;
}

export async function getConfigDesistimiento(): Promise<ConfigDesistimiento> {
  const session = await sesionAdmin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const g = await leerDesistimientoGuardado(admin, session.company_id);
  return {
    informacion: textoEfectivo(g?.informacion, DESISTIMIENTO_INFO_POR_DEFECTO),
    formulario: textoEfectivo(g?.formulario, DESISTIMIENTO_FORMULARIO_POR_DEFECTO),
    personalizadaInformacion: !!g?.informacion?.trim(),
    personalizadoFormulario: !!g?.formulario?.trim(),
    actualizadoAt: g?.actualizadoAt ?? null,
    disponible: g !== null,
  };
}

export async function guardarDesistimientoAction(input: {
  informacion: string;
  formulario: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await sesionAdmin();
    const info = typeof input?.informacion === "string" ? input.informacion : "";
    const form = typeof input?.formulario === "string" ? input.formulario : "";
    if (info.length > DESISTIMIENTO_MAX_CARACTERES || form.length > DESISTIMIENTO_MAX_CARACTERES) {
      return { ok: false, error: `Cada texto puede tener como mucho ${DESISTIMIENTO_MAX_CARACTERES} caracteres.` };
    }
    // Vacío o igual al de por defecto → null (se usa el de por defecto).
    const payload = {
      desistimiento_informacion: textoAGuardar(info, DESISTIMIENTO_INFO_POR_DEFECTO),
      desistimiento_formulario: textoAGuardar(form, DESISTIMIENTO_FORMULARIO_POR_DEFECTO),
      desistimiento_actualizado_at: new Date().toISOString(),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: existe, error: errLeer } = await admin
      .from("company_settings")
      .select("company_id")
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errLeer) throw new Error(errLeer.message);
    const { data: escritas, error } = existe
      ? await admin.from("company_settings").update(payload).eq("company_id", session.company_id).select("company_id")
      : await admin
          .from("company_settings")
          .insert({ company_id: session.company_id, ...payload })
          .select("company_id");
    if (error) throw new Error(error.message);
    if (!escritas?.length) throw new Error("No se pudo guardar el desistimiento.");
    revalidatePath("/configuracion/contratos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
