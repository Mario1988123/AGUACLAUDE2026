"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { esOficinaMant } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { deshacerEquipoYaInstalado, marcarEquipoYaInstalado } from "./equipo-ya-instalado-servidor";

type Resultado = { ok: true } | { ok: false; error: string };

const marcarSchema = z.object({
  contractId: z.string().uuid(),
  enlaces: z
    .array(z.object({ contractItemId: z.string().uuid(), equipmentId: z.string().uuid() }))
    .min(1, "Elige al menos un equipo.")
    .max(50),
});

/** Marca el contrato (sin firmar) como «el equipo ya está instalado». */
export async function marcarEquipoYaInstaladoAction(input: unknown): Promise<Resultado> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!esOficinaMant(session)) {
      return { ok: false, error: "Solo administración o dirección puede marcarlo." };
    }
    const p = marcarSchema.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos." };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const r = await marcarEquipoYaInstalado(admin, {
      companyId: session.company_id,
      contractId: p.data.contractId,
      actorUserId: session.user_id,
      enlaces: p.data.enlaces,
    });
    if (!r.ok) return r;
    revalidatePath(`/contratos/${p.data.contractId}`);
    revalidatePath("/instalaciones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "marcarEquipoYaInstalado") };
  }
}

/** Deshace «ya instalado» mientras el contrato no esté firmado. */
export async function deshacerEquipoYaInstaladoAction(contractId: string): Promise<Resultado> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!esOficinaMant(session)) {
      return { ok: false, error: "Solo administración o dirección puede deshacerlo." };
    }
    if (!z.string().uuid().safeParse(contractId).success) return { ok: false, error: "Contrato no válido." };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const n = await deshacerEquipoYaInstalado(admin, {
      companyId: session.company_id,
      contractId,
      actorUserId: session.user_id,
    });
    if (n === 0) return { ok: false, error: "No hay nada que deshacer (o el contrato ya está firmado)." };
    revalidatePath(`/contratos/${contractId}`);
    revalidatePath("/instalaciones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "deshacerEquipoYaInstalado") };
  }
}
