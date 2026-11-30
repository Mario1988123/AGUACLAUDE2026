import "server-only";

import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { asistenteActivo } from "./ajustes-servidor";

/**
 * Entrada a cualquier ruta /asistente/*: si la empresa no está en «Visión
 * apps = AS», redirige a la pantalla clásica equivalente (sección 10.2).
 * Falla cerrado: cualquier error de lectura cuenta como «default».
 */
export async function exigirAsistente(clasica: string) {
  const session = await requireSession();
  const activo = await asistenteActivo(createAdminClient(), session.company_id);
  if (!activo) redirect(clasica as never);
  return session;
}
