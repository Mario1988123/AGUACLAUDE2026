"use server";

// Cambiar después de firmar «1ª cuota este mes / el mes siguiente»
// (contracts.primera_cuota_mes_siguiente, Mario 2026-12-04).
// Solo administración, y solo mientras el mes de inicio y el siguiente no
// tengan cuota generada (estadoCambioPrimeraCuota). No genera ni anula cobros:
// el cron aplica la elección nueva al generar cada mes.

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  estadoCambioPrimeraCuota,
  fechaInicioParaPrimeraCuota,
  mesDeFecha,
  mesSiguienteDe,
} from "@/modules/invoices/primera-cuota";
import { mesesConCuotaGenerada } from "./primera-cuota-servidor";

export type ResultadoCambioPrimeraCuota =
  | { ok: true; primeraCuotaMesSiguiente: boolean }
  | { ok: false; error: string };

export async function cambiarPrimeraCuotaContratoSafeAction(
  contractId: string,
  mesSiguiente: boolean,
): Promise<ResultadoCambioPrimeraCuota> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    const esAdmin = session.is_superadmin || session.roles.includes("company_admin");
    if (!esAdmin) return { ok: false, error: "Solo la administración de la empresa puede cambiarla." };
    const id = z.string().uuid().parse(contractId);
    const nuevo = z.boolean().parse(mesSiguiente);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin
      .from("contracts")
      .select(
        "id, status, plan_type, monthly_cents, service_start_date, fecha_inicio_acordada, primera_cuota_mes_siguiente",
      )
      .eq("id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const c = data as {
      status: string;
      plan_type: string | null;
      monthly_cents: number | null;
      service_start_date: string | null;
      fecha_inicio_acordada: string | null;
      primera_cuota_mes_siguiente: boolean | null;
    } | null;
    if (!c) return { ok: false, error: "No se encontró el contrato." };
    // Antes de firmar se elige en el asistente de firma, no aquí.
    if (["draft", "pending_signature"].includes(c.status)) {
      return { ok: false, error: "El contrato aún no está firmado: elígelo al firmar." };
    }

    const actual = c.primera_cuota_mes_siguiente === true;
    if (actual === nuevo) return { ok: true, primeraCuotaMesSiguiente: actual };

    const fecha = fechaInicioParaPrimeraCuota(c);
    const mesInicio = mesDeFecha(fecha);
    const meses = mesInicio ? [mesInicio, mesSiguienteDe(mesInicio)] : [];
    const estado = estadoCambioPrimeraCuota({
      fechaInicio: fecha,
      status: c.status,
      planType: c.plan_type,
      monthlyCents: c.monthly_cents,
      esAdmin,
      mesesConCuota: await mesesConCuotaGenerada(admin, session.company_id, id, meses),
    });
    if (!estado.puede) return { ok: false, error: estado.motivo };

    // Bloqueo optimista: solo si sigue con el valor leído (dos admins a la vez).
    const r = await admin
      .from("contracts")
      .update({ primera_cuota_mes_siguiente: nuevo })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .eq("primera_cuota_mes_siguiente", actual)
      .select("id");
    if (r.error) throw new Error(r.error.message);
    if (!r.data?.length) {
      return { ok: false, error: "Alguien acaba de cambiarla. Recarga la página y vuelve a mirarlo." };
    }

    const { error: evErr } = await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: id,
      kind: "contract.primera_cuota_cambiada",
      payload: {
        de: actual ? "mes_siguiente" : "este_mes",
        a: nuevo ? "mes_siguiente" : "este_mes",
        fecha_inicio: fecha,
        mes_inicio: estado.mesInicio,
        mes_primera_cuota: nuevo ? estado.mesSiguiente : estado.mesInicio,
      },
      actor_user_id: session.user_id,
    });
    if (evErr) console.error("[cambiarPrimeraCuota] evento:", evErr.message);

    revalidatePath(`/contratos/${id}`);
    return { ok: true, primeraCuotaMesSiguiente: nuevo };
  } catch (e) {
    return { ok: false, error: toActionError(e, "cambiarPrimeraCuotaContrato") };
  }
}
