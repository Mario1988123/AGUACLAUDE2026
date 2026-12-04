"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { puedeAsignarTecnicoMant } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { listInstallers } from "@/modules/agenda/actions";
import { sincronizarCitaMantenimiento } from "@/modules/maintenance/sincronizar-cita";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import { sendMaintenanceReminder } from "@/modules/maintenance/enviar-recordatorio";
import { agruparParaConfirmacion } from "@/modules/maintenance/grupo-confirmacion";
import { conDireccionResuelta } from "@/modules/maintenance/grupo-confirmacion-servidor";
import {
  ESTADOS_ASIGNABLES,
  MAX_SELECCION_LOTE,
  clasificarParaAsignar,
  clasificarParaCorreo,
  clasificarParaQuitar,
  textoAvisoLote,
  textoAvisoQuitadas,
  type MotivoOmitida,
  type MotivoOmitidaCorreo,
  type MotivoOmitidaQuitar,
} from "./logica";

const idsLote = z
  .array(z.string().uuid())
  .min(1, "No hay visitas seleccionadas")
  .max(MAX_SELECCION_LOTE, `Como mucho ${MAX_SELECCION_LOTE} visitas de una vez`);

const entrada = z.object({
  ids: idsLote,
  tecnicoId: z.string().uuid("Técnico no válido"),
});

const entradaIds = z.object({ ids: idsLote });

/** Correos a la vez (cada uno son ~8 consultas y un envío SMTP). */
const CONCURRENCIA_CORREO = 5;

/** Sincronizaciones de agenda a la vez (cada una son 2-3 consultas). */
const CONCURRENCIA_SYNC = 10;

function fechaCorta(iso: string): string {
  const [y, m, d] = claveDiaMadrid(iso).split("-");
  return `${d}-${m}-${y}`;
}

/**
 * Asigna un técnico a varias visitas de mantenimiento de una vez (fase 1 del
 * planificador de rutas). Mismos efectos que `reassignMaintenanceAction`
 * visita a visita —técnico en la visita, `sincronizarCitaMantenimiento` para
 * su evento de agenda y un `maintenance.reassigned` en `events`— pero con UN
 * solo aviso al técnico para todo el lote. NO cambia el estado ni la fecha.
 */
export async function asignarTecnicoEnLoteAction(input: {
  ids: string[];
  tecnicoId: string;
}): Promise<
  | { ok: true; asignadas: number; omitidas: { id: string; motivo: MotivoOmitida }[] }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!puedeAsignarTecnicoMant(session) || !session.company_id) {
      return { ok: false, error: "Solo admin o director técnico" };
    }
    const companyId = session.company_id;
    const p = entrada.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const ids = [...new Set(p.data.ids)];
    const tecnicoId = p.data.tecnicoId;

    // El técnico tiene que ser de esta empresa y de los que se pueden asignar
    // (la misma lista que sale en el desplegable de reasignar).
    const tecnicos = await listInstallers();
    if (!tecnicos.some((t) => t.user_id === tecnicoId)) {
      return { ok: false, error: "Ese técnico no está en tu empresa" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: filas, error: errLeer } = await admin
      .from("maintenance_jobs")
      .select("id, status, technician_user_id, scheduled_at")
      .eq("company_id", companyId)
      .in("id", ids);
    if (errLeer) throw new Error(errLeer.message);
    const leidas = (filas ?? []) as {
      id: string;
      status: string;
      technician_user_id: string | null;
      scheduled_at: string | null;
    }[];
    const { aplicables, omitidas } = clasificarParaAsignar(ids, leidas, tecnicoId);
    if (aplicables.length === 0) return { ok: true, asignadas: 0, omitidas };

    // Una sola escritura, con empresa y estado en el filtro (defensa en
    // profundidad: si la visita cambió de estado entre la lectura y aquí,
    // no se toca).
    const { data: escritas, error: errUpd } = await admin
      .from("maintenance_jobs")
      .update({ technician_user_id: tecnicoId })
      .eq("company_id", companyId)
      .in("id", aplicables)
      .in("status", ESTADOS_ASIGNABLES as unknown as string[])
      .select("id");
    if (errUpd) throw new Error(errUpd.message);
    const hechas = new Set(((escritas ?? []) as { id: string }[]).map((r) => r.id));
    for (const id of aplicables) if (!hechas.has(id)) omitidas.push({ id, motivo: "estado" });
    const asignadas = aplicables.filter((id) => hechas.has(id));
    if (asignadas.length === 0) return { ok: true, asignadas: 0, omitidas };

    // Agenda: la misma función que la reasignación individual (no lanza).
    for (let i = 0; i < asignadas.length; i += CONCURRENCIA_SYNC) {
      await Promise.all(
        asignadas
          .slice(i, i + CONCURRENCIA_SYNC)
          .map((id) => sincronizarCitaMantenimiento(admin, companyId, id, { technicianId: tecnicoId })),
      );
    }

    const previa = new Map(leidas.map((f) => [f.id, f]));
    const { error: errEv } = await admin.from("events").insert(
      asignadas.map((id) => ({
        company_id: companyId,
        subject_type: "maintenance",
        subject_id: id,
        kind: "maintenance.reassigned",
        payload: {
          previous_user_id: previa.get(id)?.technician_user_id ?? null,
          new_user_id: tecnicoId,
          lote: true,
          origen: "rutas_mantenimiento",
        },
        actor_user_id: session.user_id,
      })),
    );
    if (errEv) console.error("[rutas-mant] eventos del lote:", errEv.message);

    // Un solo aviso al técnico por todo el lote.
    try {
      const fechas = asignadas
        .map((id) => previa.get(id)?.scheduled_at)
        .filter((x): x is string => !!x)
        .sort();
      const f0 = fechas[0];
      const f1 = fechas[fechas.length - 1];
      const primera = f0 ? fechaCorta(f0) : "—";
      const ultima = f1 ? fechaCorta(f1) : "—";
      const { title, body } = textoAvisoLote(asignadas.length, primera, ultima);
      await admin.from("notifications").insert({
        company_id: companyId,
        recipient_user_id: tecnicoId,
        kind: "maintenance.assigned",
        severity: "info",
        title,
        body,
        subject_type: "maintenance",
        subject_id: asignadas[0],
        action_url: asignadas.length === 1 ? `/mantenimientos/${asignadas[0]}` : "/mantenimientos",
      });
    } catch {
      /* fail-soft, como la reasignación individual */
    }

    revalidatePath("/mantenimientos");
    revalidatePath("/mantenimientos/rutas");
    revalidatePath("/agenda");
    return { ok: true, asignadas: asignadas.length, omitidas };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Quita el técnico a varias visitas de una vez (el «— Sin técnico —» de la
 * reasignación individual, en lote). Mismos permisos y filtro de empresa que
 * `asignarTecnicoEnLoteAction`; sincroniza la cita de agenda y deja un
 * `maintenance.reassigned` con `new_user_id: null` por visita. NO cambia
 * estado ni fecha.
 *
 * Aviso: la reasignación individual no avisa al quitar, pero en lote un
 * técnico puede perder de golpe muchas visitas que ya tenía en su agenda; se
 * le manda UN aviso por técnico afectado (fail-soft).
 */
export async function quitarTecnicoEnLoteAction(input: {
  ids: string[];
}): Promise<
  | { ok: true; quitadas: number; omitidas: { id: string; motivo: MotivoOmitidaQuitar }[] }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!puedeAsignarTecnicoMant(session) || !session.company_id) {
      return { ok: false, error: "Solo admin o director técnico" };
    }
    const companyId = session.company_id;
    const p = entradaIds.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const ids = [...new Set(p.data.ids)];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: filas, error: errLeer } = await admin
      .from("maintenance_jobs")
      .select("id, status, technician_user_id, scheduled_at")
      .eq("company_id", companyId)
      .in("id", ids);
    if (errLeer) throw new Error(errLeer.message);
    const leidas = (filas ?? []) as {
      id: string;
      status: string;
      technician_user_id: string | null;
      scheduled_at: string | null;
    }[];
    const { aplicables, omitidas } = clasificarParaQuitar(ids, leidas);
    if (aplicables.length === 0) return { ok: true, quitadas: 0, omitidas };

    const { data: escritas, error: errUpd } = await admin
      .from("maintenance_jobs")
      .update({ technician_user_id: null })
      .eq("company_id", companyId)
      .in("id", aplicables)
      .in("status", ESTADOS_ASIGNABLES as unknown as string[])
      .select("id");
    if (errUpd) throw new Error(errUpd.message);
    const hechas = new Set(((escritas ?? []) as { id: string }[]).map((r) => r.id));
    for (const id of aplicables) if (!hechas.has(id)) omitidas.push({ id, motivo: "estado" });
    const quitadas = aplicables.filter((id) => hechas.has(id));
    if (quitadas.length === 0) return { ok: true, quitadas: 0, omitidas };

    for (let i = 0; i < quitadas.length; i += CONCURRENCIA_SYNC) {
      await Promise.all(
        quitadas
          .slice(i, i + CONCURRENCIA_SYNC)
          .map((id) => sincronizarCitaMantenimiento(admin, companyId, id, { technicianId: null })),
      );
    }

    const previa = new Map(leidas.map((f) => [f.id, f]));
    const { error: errEv } = await admin.from("events").insert(
      quitadas.map((id) => ({
        company_id: companyId,
        subject_type: "maintenance",
        subject_id: id,
        kind: "maintenance.reassigned",
        payload: {
          previous_user_id: previa.get(id)?.technician_user_id ?? null,
          new_user_id: null,
          lote: true,
          origen: "rutas_mantenimiento",
        },
        actor_user_id: session.user_id,
      })),
    );
    if (errEv) console.error("[rutas-mant] eventos de quitar técnico:", errEv.message);

    // Un aviso por técnico que pierde visitas (fail-soft).
    const porTecnico = new Map<string, string[]>();
    for (const id of quitadas) {
      const t = previa.get(id)?.technician_user_id;
      if (!t) continue;
      porTecnico.set(t, [...(porTecnico.get(t) ?? []), id]);
    }
    for (const [tecnicoId, suyas] of porTecnico) {
      try {
        const fechas = suyas
          .map((id) => previa.get(id)?.scheduled_at)
          .filter((x): x is string => !!x)
          .sort();
        const f0 = fechas[0];
        const f1 = fechas[fechas.length - 1];
        const { title, body } = textoAvisoQuitadas(
          suyas.length,
          f0 ? fechaCorta(f0) : "—",
          f1 ? fechaCorta(f1) : "—",
        );
        await admin.from("notifications").insert({
          company_id: companyId,
          recipient_user_id: tecnicoId,
          kind: "maintenance.unassigned",
          severity: "info",
          title,
          body,
          subject_type: "maintenance",
          subject_id: suyas[0],
          action_url: "/mantenimientos",
        });
      } catch {
        /* fail-soft */
      }
    }

    revalidatePath("/mantenimientos");
    revalidatePath("/mantenimientos/rutas");
    revalidatePath("/agenda");
    return { ok: true, quitadas: quitadas.length, omitidas };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Manda al cliente el correo «¿Te viene bien tu próxima revisión?»
 * (plantilla `maintenance_confirm_request`, la misma del cron de 14 días, con
 * su enlace público /m/[token] para confirmar, cambiar fecha o posponer) a
 * las visitas elegidas. Así trabaja la oficina: elige a quién escribir.
 *
 * Respeta lo mismo que el cron: email del cliente, consentimiento de
 * tratamiento de datos y plantilla propia de la empresa si la tiene. No
 * repite si ya se pidió confirmación hace menos de DIAS_CORREO_RECIENTE días
 * y marca `customer_reminder_sent_at`, así el cron de 14 días no lo repite.
 * A diferencia del cron, sí escribe aunque la visita aún no tenga técnico:
 * es la oficina quien decide (el cron avisa a la oficina si sigue sin técnico).
 */
export async function enviarCorreoConfirmacionEnLoteAction(input: {
  ids: string[];
}): Promise<
  | { ok: true; enviados: number; omitidas: { id: string; motivo: MotivoOmitidaCorreo }[] }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!puedeAsignarTecnicoMant(session) || !session.company_id) {
      return { ok: false, error: "Solo admin o director técnico" };
    }
    const companyId = session.company_id;
    const p = entradaIds.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const ids = [...new Set(p.data.ids)];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: filas, error: errLeer } = await admin
      .from("maintenance_jobs")
      .select(
        "id, company_id, customer_id, status, scheduled_at, technician_user_id, customer_reminder_sent_at, address_id, customer_equipment_id",
      )
      .eq("company_id", companyId)
      .in("id", ids);
    if (errLeer) throw new Error(errLeer.message);
    const leidas = (filas ?? []) as {
      id: string;
      company_id: string;
      customer_id: string;
      status: string;
      scheduled_at: string | null;
      technician_user_id: string | null;
      customer_reminder_sent_at: string | null;
      address_id: string | null;
      customer_equipment_id: string | null;
    }[];
    const { aplicables, omitidas } = clasificarParaCorreo(ids, leidas, Date.now());
    const porId = new Map(leidas.map((f) => [f.id, f]));
    let enviados = 0;
    // Una sola petición por cliente, dirección y día (Mario, 04-12-2026):
    // se manda la de la visita más temprana y se marcan todas las del grupo.
    const resueltas = await conDireccionResuelta(
      admin,
      aplicables.map((id) => porId.get(id)!).filter((j) => j.scheduled_at) as Array<
        (typeof leidas)[number] & { scheduled_at: string }
      >,
    );
    const grupos = agruparParaConfirmacion(resueltas);
    const idsDelGrupo = new Map(grupos.map((g) => [g.representante.id, g.ids]));
    const representantes = grupos.map((g) => g.representante);

    for (let i = 0; i < representantes.length; i += CONCURRENCIA_CORREO) {
      await Promise.all(
        representantes.slice(i, i + CONCURRENCIA_CORREO).map(async (j) => {
          const id = j.id;
          const delGrupo = idsDelGrupo.get(id) ?? [id];
          try {
            const r = await sendMaintenanceReminder(
              admin,
              {
                id: j.id,
                company_id: companyId,
                customer_id: j.customer_id,
                scheduled_at: j.scheduled_at!,
                technician_user_id: j.technician_user_id,
                direccion_id: j.direccion_id,
              },
              "maintenance_confirm_request",
            );
            if (!r.ok) {
              for (const x of delGrupo) omitidas.push({ id: x, motivo: r.motivo });
              return;
            }
            enviados += delGrupo.length;
            const ahora = new Date().toISOString();
            await admin
              .from("maintenance_jobs")
              .update({ customer_reminder_sent_at: ahora })
              .in("id", delGrupo)
              .eq("company_id", companyId);
            await admin.from("events").insert(
              delGrupo.map((x) => ({
                company_id: companyId,
                subject_type: "maintenance",
                subject_id: x,
                kind: "maintenance.confirm_request_sent",
                payload: { lote: true, origen: "rutas_mantenimiento", correo_de: id },
                actor_user_id: session.user_id,
              })),
            );
          } catch (e) {
            console.error("[rutas-mant] correo de confirmación:", e);
            for (const x of delGrupo) omitidas.push({ id: x, motivo: "fallo_envio" });
          }
        }),
      );
    }

    revalidatePath("/mantenimientos/rutas");
    return { ok: true, enviados, omitidas };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
