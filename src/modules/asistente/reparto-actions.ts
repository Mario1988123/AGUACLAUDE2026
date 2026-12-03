"use server";

// Guardar la elección 17.2 del asistente (contracts.reparto_instalacion).
// Acción NUEVA y aditiva: lo clásico nunca la llama. Solo escribe con el
// interruptor multi_direccion encendido, el contrato sin firmar (estado sin
// firmar Y signed_at nulo: pending_data puede llegar ya firmado, y cambiar el
// reparto entonces desactivaría las guardas de las instalaciones) y, para
// 'por_direccion', con las líneas del contrato en dos o más direcciones.

import { z } from "zod";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo, multiDireccionDeEmpresa } from "./ajustes-servidor";

const SIN_FIRMAR = ["draft", "pending_data", "pending_signature"];

export type ResultadoReparto = { ok: true } | { ok: false; error: string };

export async function guardarRepartoInstalacionSafeAction(
  contractId: string,
  valor: "una" | "por_direccion",
): Promise<ResultadoReparto> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    const id = z.string().uuid().parse(contractId);
    const reparto = z.enum(["una", "por_direccion"]).parse(valor);
    const admin = createAdminClient();
    if (!(await asistenteActivo(admin, session.company_id)) || !(await multiDireccionDeEmpresa(admin, session.company_id))) {
      return { ok: false, error: "«Varias direcciones» no está activo en tu empresa." };
    }

    // Con la RLS del usuario: tiene que ver el contrato y estar en su alcance.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data, error } = await db
      .from("contracts")
      .select("id, status, signed_at, created_by, assigned_user_id")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const c = data as { status: string; signed_at: string | null; created_by: string | null; assigned_user_id: string | null } | null;
    if (!c) return { ok: false, error: "No se encontró el contrato o no tienes acceso a él." };
    const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
    const visibles = await resolveVisibleUserIds(session);
    if (visibles !== null) {
      const enAlcance =
        (c.created_by && visibles.includes(c.created_by)) ||
        (c.assigned_user_id && visibles.includes(c.assigned_user_id));
      if (!enAlcance) return { ok: false, error: "No se encontró el contrato o no tienes acceso a él." };
    }
    if (!SIN_FIRMAR.includes(c.status) || c.signed_at) {
      return { ok: false, error: "El contrato ya está firmado: las instalaciones ya se crearon." };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adm = admin as any;
    if (reparto === "por_direccion") {
      const { data: lineas, error: lErr } = await adm
        .from("contract_items")
        .select("installation_address_id")
        .eq("contract_id", id)
        .eq("company_id", session.company_id);
      if (lErr) throw new Error(lErr.message);
      const dirs = new Set(
        ((lineas ?? []) as Array<{ installation_address_id: string | null }>).map((l) => l.installation_address_id ?? ""),
      );
      if (dirs.size < 2) {
        return { ok: false, error: "Los equipos van a una sola dirección: no hace falta más de una instalación." };
      }
    }

    const r = await adm
      .from("contracts")
      .update({ reparto_instalacion: reparto })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .in("status", SIN_FIRMAR)
      .is("signed_at", null)
      .select("id");
    if (r.error) throw new Error(r.error.message);
    if (!r.data?.length) return { ok: false, error: "No se pudo guardar cómo se instala." };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "guardarRepartoInstalacion") };
  }
}
