"use server";

/**
 * «Dividir instalación» (varias direcciones, Mario 2026-12-02): pasa uno o
 * varios equipos de una instalación pendiente a una instalación NUEVA del
 * mismo contrato y la misma dirección, para hacerla otro día. Solo admin y
 * director técnico (los mismos que generan y programan instalaciones).
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { multiDireccionDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { leerRepartoDeContrato } from "@/modules/contracts/instalaciones-por-direccion-servidor";
import { ESTADOS_DIVISIBLES, planDivision } from "./dividir-instalacion";
import { esColumnaInexistente, lineasDeInstalacion } from "./dividir-servidor";

const entrada = z.object({
  installation_id: z.string().uuid(),
  mover: z
    .array(z.object({ item_id: z.string().uuid(), cantidad: z.number().int().min(1).max(10_000) }))
    .min(1, "Elige al menos un equipo")
    .max(200),
});

export type ResultadoDivision =
  | { ok: true; id: string; reference_code: string | null }
  | { ok: false; error: string };

export async function dividirInstalacionSafeAction(input: unknown): Promise<ResultadoDivision> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    const autorizado =
      session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("technical_director");
    if (!autorizado) {
      return { ok: false, error: "Solo el admin o el director técnico pueden dividir instalaciones" };
    }
    const parsed = entrada.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos no válidos" };
    const { installation_id: instId, mover } = parsed.data;
    const companyId = session.company_id;

    // Admin client (ya autorizado arriba) y TODO filtrado por la empresa.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: inst, error: iErr } = await admin
      .from("installations")
      .select("id, company_id, kind, status, contract_id, customer_id, address_id, deleted_at")
      .eq("id", instId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (iErr) return { ok: false, error: toActionError(iErr) };
    const i = inst as {
      id: string;
      kind: string;
      status: string;
      contract_id: string | null;
      customer_id: string | null;
      address_id: string | null;
      deleted_at: string | null;
    } | null;
    if (!i || i.deleted_at) return { ok: false, error: "Instalación no encontrada" };
    if (i.kind !== "normal" || !i.contract_id) {
      return { ok: false, error: "Solo se dividen instalaciones de un contrato" };
    }
    if (!(ESTADOS_DIVISIBLES as readonly string[]).includes(i.status)) {
      return { ok: false, error: "Solo se divide una instalación que aún no ha empezado" };
    }
    const [multi, reparto] = await Promise.all([
      multiDireccionDeEmpresa(admin, companyId),
      leerRepartoDeContrato(admin, i.contract_id),
    ]);
    if (!multi || reparto !== "por_direccion") {
      return { ok: false, error: "Solo en contratos con «una instalación por dirección»" };
    }

    const items = await lineasDeInstalacion(admin, i.id);
    const seleccion: Record<string, number> = {};
    for (const m of mover) seleccion[m.item_id] = (seleccion[m.item_id] ?? 0) + m.cantidad;
    const plan = planDivision(items, seleccion);
    if (!plan.ok) return { ok: false, error: plan.error };

    // 1) La instalación nueva: mismo contrato, cliente y dirección; sin agendar.
    const referenceCode = await siguienteReferencia(admin, companyId, "installations", "I");
    const filaNueva = {
      company_id: companyId,
      kind: "normal",
      status: "unscheduled",
      scheduled_at: null,
      contract_id: i.contract_id,
      customer_id: i.customer_id,
      address_id: i.address_id,
      reference_code: referenceCode,
      created_by: session.user_id,
    };
    // `dividida_de` marca la parte nueva: al cerrarla no da puntos de
    // instalación, que se cobran por la original (auditoría 2026-12-03, M8).
    // Sin la migración 20261203130000 aplicada, se inserta sin la columna y
    // el cierre la reconoce por el evento `installation.split`.
    let { data: nueva, error: nErr } = await admin
      .from("installations")
      .insert({ ...filaNueva, dividida_de: i.id })
      .select("id, reference_code")
      .single();
    if (nErr && esColumnaInexistente(nErr, "dividida_de")) {
      ({ data: nueva, error: nErr } = await admin
        .from("installations")
        .insert(filaNueva)
        .select("id, reference_code")
        .single());
    }
    if (nErr || !nueva) return { ok: false, error: `No se pudo crear la instalación: ${nErr?.message ?? "sin datos"}` };
    const nuevaId = (nueva as { id: string }).id;

    // Deshacer lo hecho si algo falla a medias (sin transacción en PostgREST).
    const movidas: string[] = [];
    const partidas: Array<{ id: string; original: number; nuevaFila: string | null }> = [];
    const deshacer = async (motivo: string): Promise<ResultadoDivision> => {
      try {
        if (movidas.length > 0) {
          await admin
            .from("installation_items")
            .update({ installation_id: i.id })
            .in("id", movidas)
            .eq("installation_id", nuevaId);
        }
        for (const p of partidas) {
          if (p.nuevaFila) await admin.from("installation_items").delete().eq("id", p.nuevaFila);
          await admin.from("installation_items").update({ quantity: p.original }).eq("id", p.id);
        }
        await admin.from("installations").delete().eq("id", nuevaId).eq("company_id", companyId);
      } catch (e) {
        console.error("[dividirInstalacion] deshacer:", e);
      }
      return { ok: false, error: motivo };
    };

    // 2) Líneas que pasan enteras (con los hijos de su pack). Condicional:
    // solo si siguen en la instalación de origen.
    if (plan.mover.length > 0) {
      const { data: mov, error: mErr } = await admin
        .from("installation_items")
        .update({ installation_id: nuevaId })
        .in("id", plan.mover)
        .eq("installation_id", i.id)
        .eq("company_id", companyId)
        .select("id");
      movidas.push(...((mov ?? []) as Array<{ id: string }>).map((r) => r.id));
      if (mErr) return deshacer(`No se pudieron mover los equipos: ${mErr.message}`);
      if (movidas.length !== plan.mover.length) {
        return deshacer("La instalación ha cambiado mientras tanto. Recarga y vuelve a intentarlo.");
      }
    }

    // 3) Líneas que se parten por unidades: baja la cantidad en el origen
    // (condicional sobre la leída) y crea la línea gemela en la nueva, con el
    // mismo display_order (sigue casando con su línea del contrato para los
    // cobros «solo esta instalación»).
    for (const p of plan.partir) {
      const { data: orig, error: oErr } = await admin
        .from("installation_items")
        .select("id, product_id, quantity, display_order, notes")
        .eq("id", p.id)
        .eq("installation_id", i.id)
        .maybeSingle();
      const o = orig as {
        id: string;
        product_id: string;
        quantity: number;
        display_order: number | null;
        notes: string | null;
      } | null;
      if (oErr || !o || o.quantity !== p.quedan + p.mueven) {
        return deshacer("La instalación ha cambiado mientras tanto. Recarga y vuelve a intentarlo.");
      }
      const { data: upd, error: uErr } = await admin
        .from("installation_items")
        .update({ quantity: p.quedan })
        .eq("id", p.id)
        .eq("installation_id", i.id)
        .eq("quantity", o.quantity)
        .select("id");
      if (uErr || ((upd ?? []) as unknown[]).length === 0) {
        return deshacer("La instalación ha cambiado mientras tanto. Recarga y vuelve a intentarlo.");
      }
      const registro: { id: string; original: number; nuevaFila: string | null } = {
        id: p.id,
        original: o.quantity,
        nuevaFila: null,
      };
      partidas.push(registro);
      const { data: ins, error: insErr } = await admin
        .from("installation_items")
        .insert({
          installation_id: nuevaId,
          company_id: companyId,
          product_id: o.product_id,
          quantity: p.mueven,
          display_order: o.display_order ?? 0,
          notes: o.notes,
        })
        .select("id")
        .single();
      if (insErr || !ins) return deshacer(`No se pudo partir la línea: ${insErr?.message ?? "sin datos"}`);
      registro.nuevaFila = (ins as { id: string }).id;
    }

    try {
      await admin.from("events").insert({
        company_id: companyId,
        subject_type: "installation",
        subject_id: i.id,
        kind: "installation.split",
        payload: { nueva_instalacion_id: nuevaId, mover: plan.mover, partir: plan.partir },
        actor_user_id: session.user_id,
      });
    } catch {
      /* fail-soft */
    }

    revalidatePath(`/instalaciones/${i.id}`);
    revalidatePath(`/instalaciones/${nuevaId}`);
    revalidatePath("/instalaciones");
    revalidatePath(`/contratos/${i.contract_id}`);
    return { ok: true, id: nuevaId, reference_code: (nueva as { reference_code: string | null }).reference_code };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
