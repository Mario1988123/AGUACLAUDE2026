"use server";

import { requireSession } from "@/shared/lib/auth/session";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import { buscarDuplicados } from "./buscar";
import { recortarNoVisibles } from "./rules";
import type { DedupeInput, DedupeMatch } from "./tipos";

export type { DedupeMatch } from "./tipos";

/**
 * Busca duplicados entre leads y customers de la empresa actual.
 *
 * A6 (2026-12-04): lo que el usuario no puede ver (lead o cliente de otro
 * comercial, o sin comercial si es nivel 3) vuelve SIN nombre ni id, marcado
 * `visible:false`; el aviso ofrece entonces «pedir traspaso». Antes cualquier
 * usuario obtenía el nombre de cualquier ficha con solo teclear un teléfono.
 */
export async function checkDedupe(input: DedupeInput): Promise<DedupeMatch[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  const [matches, visibles] = await Promise.all([
    buscarDuplicados(session.company_id, input),
    resolveVisibleUserIds(session),
  ]);
  return recortarNoVisibles(matches, visibles);
}
