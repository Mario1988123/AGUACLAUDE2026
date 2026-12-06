"use server";

// Acciones de la propuesta de rutas (fase 2 de docs/DISENO_RUTAS_MANTENIMIENTO.md):
// proponer, recalcular, retocar (mover, fijar, quitar), descartar, aplicar y
// deshacer, y los ajustes del planificador. Todas: admin o director técnico
// (o superadmin), cliente admin filtrando SIEMPRE por company_id de la sesión,
// y los ids que llegan del navegador se vuelven a leer en servidor.

import { reinicioAvisosCliente } from "@/modules/maintenance/aviso-cliente-fecha";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { puedeAsignarTecnicoMant } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { listInstallers } from "@/modules/agenda/actions";
import { sincronizarCitaMantenimiento } from "@/modules/maintenance/sincronizar-cita";
import { claveDiaMadrid, horaEnPuntoMadrid } from "@/modules/scheduling/fechas-madrid";
import {
  FALTA_MIGRACION,
  calcularPropuesta,
  esFaltaEsquema,
  filasDeCalculo,
  leerFilas,
  type FilaVista,
  type PropuestaCabecera,
} from "./propuesta-datos";
import {
  HORA_FRANJA,
  clasificarParaAplicar,
  clasificarParaDeshacer,
  diasEntre,
  normalizarParametros,
  ordenarDia,
  puedeDeshacerse,
  sumarDias,
  textoAvisoRuta,
  type MotivoSaltada,
  type ParametrosRuta,
  type Punto,
} from "./propuesta-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

type Resultado<T> = ({ ok: true } & T) | { ok: false; error: string };

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const TANDA_INSERT = 500;
const TANDA_APLICAR = 100;
const CONCURRENCIA = 10;

const esquemaParams = z
  .object({
    adelantoDias: z.number(),
    retrasoDias: z.number(),
    jornadaMin: z.number(),
    minutosVisita: z.number(),
    velocidadKmh: z.number(),
    factorCarretera: z.number(),
  })
  .partial();

const esquemaProponer = z.object({
  desde: z.string().regex(RE_DIA, "Fecha de inicio no válida"),
  hasta: z.string().regex(RE_DIA, "Fecha de fin no válida"),
  tecnicos: z.array(z.string().uuid()).min(1, "Elige al menos un técnico").max(30),
  params: esquemaParams.optional(),
});

async function sesionGestor() {
  const session = await requireSession();
  if (!puedeAsignarTecnicoMant(session) || !session.company_id) {
    throw new Error("Solo admin o director técnico");
  }
  return { session, companyId: session.company_id as string };
}

function fechaCorta(clave: string): string {
  const [y, m, d] = clave.split("-");
  return `${d}-${m}-${y}`;
}

async function enParalelo<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(fn));
}

async function leerBorrador(admin: Admin, companyId: string): Promise<PropuestaCabecera | null> {
  const { data, error } = await admin
    .from("rutas_mant_propuestas")
    .select("id, estado, periodo_desde, periodo_hasta, parametros, aplicada_at, created_at")
    .eq("company_id", companyId)
    .eq("estado", "borrador")
    .maybeSingle();
  if (error) {
    if (esFaltaEsquema(error)) throw new Error(FALTA_MIGRACION);
    throw new Error(error.message);
  }
  return (data ?? null) as PropuestaCabecera | null;
}

async function insertarFilas(admin: Admin, filas: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < filas.length; i += TANDA_INSERT) {
    const { error } = await admin.from("rutas_mant_paradas").insert(filas.slice(i, i + TANDA_INSERT));
    if (error) throw new Error(error.message);
  }
}

function revalidar() {
  revalidatePath("/mantenimientos");
  revalidatePath("/mantenimientos/rutas");
  revalidatePath("/mantenimientos/rutas/propuesta");
  revalidatePath("/agenda");
}

// ---------------------------------------------------------------------------
// Proponer y recalcular
// ---------------------------------------------------------------------------

/**
 * Calcula una propuesta nueva y la guarda como borrador. Si ya había un
 * borrador de la empresa, se descarta (uno solo a la vez: así dos personas no
 * aplican propuestas que se pisan).
 */
export async function proponerRutasAction(input: {
  desde: string;
  hasta: string;
  tecnicos: string[];
  params?: Partial<ParametrosRuta>;
}): Promise<Resultado<{ colocadas: number; noCaben: number }>> {
  try {
    const { session, companyId } = await sesionGestor();
    const p = esquemaProponer.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const hastaExclusiva = sumarDias(p.data.hasta, 1);
    const dias = diasEntre(p.data.desde, hastaExclusiva);
    if (!(dias > 0 && dias <= 366)) return { ok: false, error: "El periodo tiene que ir de 1 día a 1 año" };

    const instaladores = await listInstallers();
    const validos = new Set(instaladores.map((t) => t.user_id));
    const tecnicos = [...new Set(p.data.tecnicos)].filter((t) => validos.has(t));
    if (tecnicos.length === 0) return { ok: false, error: "Ninguno de esos técnicos está en tu empresa" };
    const params = normalizarParametros(p.data.params);

    const admin = createAdminClient() as Admin;
    const previo = await leerBorrador(admin, companyId);

    const calc = await calcularPropuesta(companyId, {
      desde: p.data.desde,
      hastaExclusiva,
      tecnicos,
      params,
    });

    if (previo) {
      const { error } = await admin
        .from("rutas_mant_propuestas")
        .update({ estado: "descartada" })
        .eq("company_id", companyId)
        .eq("id", previo.id)
        .eq("estado", "borrador");
      if (error) throw new Error(error.message);
    }
    const { data: nueva, error: errIns } = await admin
      .from("rutas_mant_propuestas")
      .insert({
        company_id: companyId,
        periodo_desde: p.data.desde,
        periodo_hasta: hastaExclusiva,
        estado: "borrador",
        parametros: { params, tecnicos, bases: calc.bases },
        creada_por: session.user_id,
      })
      .select("id")
      .single();
    if (errIns) {
      if (esFaltaEsquema(errIns)) return { ok: false, error: FALTA_MIGRACION };
      if (errIns.code === "23505") return { ok: false, error: "Otra persona acaba de crear una propuesta; recarga la página" };
      throw new Error(errIns.message);
    }
    const propuestaId = (nueva as { id: string }).id;
    try {
      await insertarFilas(admin, filasDeCalculo(companyId, propuestaId, calc));
    } catch (e) {
      // Sin filas la propuesta no sirve: se descarta para no dejar un borrador vacío.
      await admin.from("rutas_mant_propuestas").update({ estado: "descartada" }).eq("company_id", companyId).eq("id", propuestaId);
      throw e;
    }

    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true, colocadas: calc.resultado.colocadas.length, noCaben: calc.resultado.noCaben.length };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:proponer") };
  }
}

/**
 * Recalcula el borrador con sus mismos periodo, técnicos y parámetros. Lo
 * fijado y lo movido a mano se queda donde está, y lo quitado sigue fuera.
 * La foto previa de cada visita se vuelve a tomar.
 */
export async function recalcularPropuestaAction(): Promise<Resultado<{ colocadas: number; noCaben: number }>> {
  try {
    const { companyId } = await sesionGestor();
    const admin = createAdminClient() as Admin;
    const borrador = await leerBorrador(admin, companyId);
    if (!borrador) return { ok: false, error: "No hay ninguna propuesta en borrador" };
    const filas = await leerFilas(admin, companyId, borrador.id);

    const fijadas = new Map<string, { clave: string; tecnico: string; fecha: string }>();
    const excluidas = new Set<string>();
    for (const f of filas) {
      if (f.excluida) excluidas.add(f.parada_clave);
      else if (f.fijada && f.fecha && f.technician_user_id)
        fijadas.set(f.parada_clave, { clave: f.parada_clave, tecnico: f.technician_user_id, fecha: f.fecha });
    }
    const instaladores = new Set((await listInstallers()).map((t) => t.user_id));
    const tecnicos = (borrador.parametros?.tecnicos ?? []).filter((t) => instaladores.has(t));
    const params = normalizarParametros(borrador.parametros?.params);

    const calc = await calcularPropuesta(companyId, {
      desde: borrador.periodo_desde,
      hastaExclusiva: borrador.periodo_hasta,
      tecnicos,
      params,
      fijadas: [...fijadas.values()],
      excluidas: [...excluidas],
    });

    const { error: errDel } = await admin
      .from("rutas_mant_paradas")
      .delete()
      .eq("company_id", companyId)
      .eq("propuesta_id", borrador.id);
    if (errDel) throw new Error(errDel.message);
    await insertarFilas(admin, filasDeCalculo(companyId, borrador.id, calc));
    await admin
      .from("rutas_mant_propuestas")
      .update({ parametros: { params, tecnicos, bases: calc.bases } })
      .eq("company_id", companyId)
      .eq("id", borrador.id);

    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true, colocadas: calc.resultado.colocadas.length, noCaben: calc.resultado.noCaben.length };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:recalcular") };
  }
}

/** Descarta el borrador (no toca ninguna visita). */
export async function descartarPropuestaAction(): Promise<Resultado<object>> {
  try {
    const { companyId } = await sesionGestor();
    const admin = createAdminClient() as Admin;
    const { error } = await admin
      .from("rutas_mant_propuestas")
      .update({ estado: "descartada" })
      .eq("company_id", companyId)
      .eq("estado", "borrador");
    if (error) {
      if (esFaltaEsquema(error)) return { ok: false, error: FALTA_MIGRACION };
      throw new Error(error.message);
    }
    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:descartar") };
  }
}

// ---------------------------------------------------------------------------
// Retoques
// ---------------------------------------------------------------------------

/** Vuelve a ordenar los días tocados a mano (orden, franja y kilómetros). */
async function reordenarDias(
  admin: Admin,
  companyId: string,
  borrador: PropuestaCabecera,
  dias: { tecnico: string; fecha: string }[],
): Promise<void> {
  const params = normalizarParametros(borrador.parametros?.params);
  const bases = borrador.parametros?.bases ?? {};
  const vistos = new Set<string>();
  for (const d of dias) {
    const k = `${d.tecnico}|${d.fecha}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const { data, error } = await admin
      .from("rutas_mant_paradas")
      .select("id, parada_clave, lat, lng, aproximada, cp, municipio_clave, service_zone_id")
      .eq("company_id", companyId)
      .eq("propuesta_id", borrador.id)
      .eq("technician_user_id", d.tecnico)
      .eq("fecha", d.fecha)
      .eq("excluida", false);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as {
      id: string;
      parada_clave: string;
      lat: number | null;
      lng: number | null;
      aproximada: boolean;
      cp: string | null;
      municipio_clave: string | null;
      service_zone_id: string | null;
    }[];
    const porParada = new Map<string, typeof filas>();
    for (const f of filas) porParada.set(f.parada_clave, [...(porParada.get(f.parada_clave) ?? []), f]);
    const paradas = [...porParada.entries()].map(([clave, fs]) => {
      const f = fs[0]!;
      return {
        clave,
        punto: f.lat != null && f.lng != null ? { lat: Number(f.lat), lng: Number(f.lng) } : null,
        aproximada: f.aproximada,
        cp: f.cp ?? "",
        municipio: f.municipio_clave ?? "",
        pool: f.service_zone_id ? `zona:${f.service_zone_id}` : "fuera",
        maquinas: fs.length,
      };
    });
    const o = ordenarDia((bases[d.tecnico] as Punto | null | undefined) ?? null, paradas, params);
    await Promise.all(
      o.tramos.map((tr, i) =>
        admin
          .from("rutas_mant_paradas")
          .update({
            orden: i + 1,
            // [decide] Al retocar a mano la franja se parte con la jornada por defecto.
            franja: tr.llegadaMin < params.jornadaMin / 2 ? "manana" : "tarde",
            km_desde_anterior: tr.kmDesdeAnterior == null ? null : Math.round(tr.kmDesdeAnterior * 10) / 10,
            minutos_desplazamiento: tr.minutosDesplazamiento,
          })
          .eq("company_id", companyId)
          .eq("propuesta_id", borrador.id)
          .eq("parada_clave", tr.clave),
      ),
    );
  }
}

async function filasDeParada(admin: Admin, companyId: string, propuestaId: string, clave: string): Promise<FilaVista[]> {
  const { data, error } = await admin
    .from("rutas_mant_paradas")
    .select("id, parada_clave, technician_user_id, fecha, fecha_fija, excluida")
    .eq("company_id", companyId)
    .eq("propuesta_id", propuestaId)
    .eq("parada_clave", clave);
  if (error) throw new Error(error.message);
  return (data ?? []) as FilaVista[];
}

const esquemaMover = z.object({
  clave: z.string().min(1).max(300),
  fecha: z.string().regex(RE_DIA, "Fecha no válida"),
  tecnicoId: z.string().uuid("Técnico no válido"),
});

/** «Mover a…»: otro día y/o técnico. Queda fijada para que «Recalcular» no la mueva. */
export async function moverParadaAction(input: { clave: string; fecha: string; tecnicoId: string }): Promise<Resultado<object>> {
  try {
    const { companyId } = await sesionGestor();
    const p = esquemaMover.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const admin = createAdminClient() as Admin;
    const borrador = await leerBorrador(admin, companyId);
    if (!borrador) return { ok: false, error: "No hay ninguna propuesta en borrador" };
    if (!(borrador.parametros?.tecnicos ?? []).includes(p.data.tecnicoId)) {
      return { ok: false, error: "Ese técnico no está en la propuesta" };
    }
    const manana = sumarDias(claveDiaMadrid(new Date()), 1);
    if (p.data.fecha < manana) return { ok: false, error: "Elige un día a partir de mañana" };
    const filas = await filasDeParada(admin, companyId, borrador.id, p.data.clave);
    if (filas.length === 0) return { ok: false, error: "Esa parada no está en la propuesta" };
    const actual = filas[0]!;
    if (actual.fecha_fija && actual.fecha && actual.fecha !== p.data.fecha) {
      return { ok: false, error: "La fecha la confirmó o la eligió el cliente: solo se puede cambiar el técnico" };
    }
    const { error } = await admin
      .from("rutas_mant_paradas")
      .update({
        fecha: p.data.fecha,
        technician_user_id: p.data.tecnicoId,
        fijada: true,
        excluida: false,
        motivo: null,
      })
      .eq("company_id", companyId)
      .eq("propuesta_id", borrador.id)
      .eq("parada_clave", p.data.clave);
    if (error) throw new Error(error.message);
    const dias = [{ tecnico: p.data.tecnicoId, fecha: p.data.fecha }];
    if (actual.fecha && actual.technician_user_id) dias.push({ tecnico: actual.technician_user_id, fecha: actual.fecha });
    await reordenarDias(admin, companyId, borrador, dias);
    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:mover") };
  }
}

/** Fija o suelta una parada (lo fijado sobrevive a «Recalcular»). */
export async function fijarParadaAction(input: { clave: string; fijada: boolean }): Promise<Resultado<object>> {
  try {
    const { companyId } = await sesionGestor();
    const p = z.object({ clave: z.string().min(1).max(300), fijada: z.boolean() }).safeParse(input);
    if (!p.success) return { ok: false, error: "Datos no válidos" };
    const admin = createAdminClient() as Admin;
    const borrador = await leerBorrador(admin, companyId);
    if (!borrador) return { ok: false, error: "No hay ninguna propuesta en borrador" };
    const filas = await filasDeParada(admin, companyId, borrador.id, p.data.clave);
    if (filas.length === 0) return { ok: false, error: "Esa parada no está en la propuesta" };
    if (p.data.fijada && !filas[0]!.fecha) return { ok: false, error: "Solo se puede fijar una parada que tiene día" };
    const { error } = await admin
      .from("rutas_mant_paradas")
      .update({ fijada: p.data.fijada })
      .eq("company_id", companyId)
      .eq("propuesta_id", borrador.id)
      .eq("parada_clave", p.data.clave);
    if (error) throw new Error(error.message);
    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:fijar") };
  }
}

/** Quita una parada de la propuesta (o la devuelve, sin día hasta «Recalcular»). */
export async function quitarParadaAction(input: { clave: string; quitar: boolean }): Promise<Resultado<object>> {
  try {
    const { companyId } = await sesionGestor();
    const p = z.object({ clave: z.string().min(1).max(300), quitar: z.boolean() }).safeParse(input);
    if (!p.success) return { ok: false, error: "Datos no válidos" };
    const admin = createAdminClient() as Admin;
    const borrador = await leerBorrador(admin, companyId);
    if (!borrador) return { ok: false, error: "No hay ninguna propuesta en borrador" };
    const filas = await filasDeParada(admin, companyId, borrador.id, p.data.clave);
    if (filas.length === 0) return { ok: false, error: "Esa parada no está en la propuesta" };
    const actual = filas[0]!;
    const { error } = await admin
      .from("rutas_mant_paradas")
      .update({
        excluida: p.data.quitar,
        fijada: false,
        fecha: null,
        technician_user_id: null,
        franja: null,
        orden: null,
        km_desde_anterior: null,
        minutos_desplazamiento: null,
        motivo: p.data.quitar ? "Quitada de la propuesta" : "Devuelta: pulsa «Recalcular» para darle día",
      })
      .eq("company_id", companyId)
      .eq("propuesta_id", borrador.id)
      .eq("parada_clave", p.data.clave);
    if (error) throw new Error(error.message);
    if (actual.fecha && actual.technician_user_id) {
      await reordenarDias(admin, companyId, borrador, [{ tecnico: actual.technician_user_id, fecha: actual.fecha }]);
    }
    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:quitar") };
  }
}

// ---------------------------------------------------------------------------
// Aplicar y deshacer
// ---------------------------------------------------------------------------

type Actual = { id: string; status: string; scheduled_at: string | null; technician_user_id: string | null };

async function leerActuales(admin: Admin, companyId: string, ids: string[]): Promise<Actual[]> {
  const out: Actual[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from("maintenance_jobs")
      .select("id, status, scheduled_at, technician_user_id")
      .eq("company_id", companyId)
      .in("id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Actual[]));
  }
  return out;
}

/**
 * Escribe la propuesta en las visitas (§5.3): fecha (franja de mañana a las
 * 10:00, de tarde a las 16:00, como la reprogramación pública) y técnico.
 * El ESTADO NO CAMBIA: lo que estaba «Por confirmar» sigue así hasta que
 * confirma el cliente (decisión de Mario, 2026-12-04); no se tocan
 * `original_scheduled_at`, `confirmed_at` ni `customer_called_at`. Cada
 * escritura lleva en el filtro el estado, la fecha y el técnico de la foto:
 * si alguien tocó la visita después de calcular, se salta y se avisa.
 * Un solo aviso por técnico.
 */
export async function aplicarPropuestaAction(): Promise<
  Resultado<{ aplicadas: number; sinCambios: number; saltadas: { id: string; motivo: MotivoSaltada }[] }>
> {
  try {
    const { session, companyId } = await sesionGestor();
    const admin = createAdminClient() as Admin;
    const borrador = await leerBorrador(admin, companyId);
    if (!borrador) return { ok: false, error: "No hay ninguna propuesta en borrador" };
    const filas = await leerFilas(admin, companyId, borrador.id);
    const ids = filas.filter((f) => f.fecha && !f.excluida).map((f) => f.maintenance_job_id);
    const actuales = await leerActuales(admin, companyId, ids);
    const conDia = filas.map((f) => ({
      ...f,
      dia_previo: f.scheduled_at_previo ? claveDiaMadrid(f.scheduled_at_previo) : null,
    }));
    const { aplicables, sinCambios, saltadas } = clasificarParaAplicar(conDia, actuales);

    const ahora = new Date().toISOString();
    const hechas: { fila: (typeof aplicables)[number]; nuevoAt: string }[] = [];
    for (let i = 0; i < aplicables.length; i += TANDA_APLICAR) {
      await enParalelo(aplicables.slice(i, i + TANDA_APLICAR), CONCURRENCIA, async (f) => {
        const mismoDia = f.fecha_fija || f.dia_previo === f.fecha;
        const nuevoAt =
          mismoDia && f.scheduled_at_previo
            ? f.scheduled_at_previo
            : horaEnPuntoMadrid(f.fecha!, HORA_FRANJA[f.franja ?? "manana"]).toISOString();
        let q = admin
          .from("maintenance_jobs")
          .update({
            scheduled_at: nuevoAt,
            technician_user_id: f.technician_user_id,
            // Cambia de día: el cliente recibirá el aviso con la fecha nueva.
            ...reinicioAvisosCliente(f.scheduled_at_previo, nuevoAt),
          })
          .eq("company_id", companyId)
          .eq("id", f.maintenance_job_id)
          .eq("status", f.status_previo)
          .eq("scheduled_at", f.scheduled_at_previo);
        q = f.technician_previo ? q.eq("technician_user_id", f.technician_previo) : q.is("technician_user_id", null);
        const { data, error } = await q.select("id");
        if (error || !data || (data as unknown[]).length === 0) {
          if (error) console.error("[rutas-mant] aplicar", f.maintenance_job_id, error.message);
          saltadas.push({ id: f.maintenance_job_id, motivo: "cambiada" });
          return;
        }
        await sincronizarCitaMantenimiento(admin, companyId, f.maintenance_job_id, {
          scheduledAt: nuevoAt,
          technicianId: f.technician_user_id,
        });
        hechas.push({ fila: f, nuevoAt });
      });
    }

    // Registro en la propuesta (para «Deshacer») y en events.
    await enParalelo(hechas, CONCURRENCIA, async ({ fila, nuevoAt }) => {
      await admin
        .from("rutas_mant_paradas")
        .update({
          resultado: "aplicada",
          scheduled_at_aplicado: nuevoAt,
          technician_aplicado: fila.technician_user_id,
          aplicada_at: ahora,
        })
        .eq("company_id", companyId)
        .eq("id", fila.id);
    });
    const idsSaltadas = saltadas.map((s) => s.id);
    if (idsSaltadas.length > 0) {
      await admin
        .from("rutas_mant_paradas")
        .update({ resultado: "saltada" })
        .eq("company_id", companyId)
        .eq("propuesta_id", borrador.id)
        .in("maintenance_job_id", idsSaltadas);
    }
    if (hechas.length > 0) {
      const { error: errEv } = await admin.from("events").insert(
        hechas.map(({ fila, nuevoAt }) => ({
          company_id: companyId,
          subject_type: "maintenance",
          subject_id: fila.maintenance_job_id,
          kind: "maintenance.ruta_aplicada",
          payload: {
            propuesta_id: borrador.id,
            previous_user_id: fila.technician_previo,
            new_user_id: fila.technician_user_id,
            previous_scheduled_at: fila.scheduled_at_previo,
            new_scheduled_at: nuevoAt,
            origen: "rutas_mantenimiento",
          },
          actor_user_id: session.user_id,
        })),
      );
      if (errEv) console.error("[rutas-mant] eventos de aplicar:", errEv.message);
    }

    // Un solo aviso por técnico con visitas nuevas o movidas (fail-soft).
    const porTecnico = new Map<string, string[]>();
    for (const { fila } of hechas) {
      if (!fila.technician_user_id) continue;
      porTecnico.set(fila.technician_user_id, [...(porTecnico.get(fila.technician_user_id) ?? []), fila.fecha!]);
    }
    for (const [tecnico, fechas] of porTecnico) {
      try {
        fechas.sort();
        const { title, body } = textoAvisoRuta(fechas.length, fechaCorta(fechas[0]!), fechaCorta(fechas[fechas.length - 1]!));
        await admin.from("notifications").insert({
          company_id: companyId,
          recipient_user_id: tecnico,
          kind: "maintenance.assigned",
          severity: "info",
          title,
          body,
          subject_type: "maintenance",
          subject_id: hechas.find((h) => h.fila.technician_user_id === tecnico)?.fila.maintenance_job_id,
          action_url: "/mantenimientos",
        });
      } catch {
        /* fail-soft */
      }
    }

    const { error: errCab } = await admin
      .from("rutas_mant_propuestas")
      .update({ estado: "aplicada", aplicada_por: session.user_id, aplicada_at: ahora })
      .eq("company_id", companyId)
      .eq("id", borrador.id);
    if (errCab) throw new Error(errCab.message);

    revalidar();
    return { ok: true, aplicadas: hechas.length, sinCambios: sinCambios.length, saltadas };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:aplicar") };
  }
}

/**
 * Deshace la última propuesta aplicada (durante DIAS_DESHACER días): devuelve
 * fecha y técnico anteriores SOLO a las visitas que nadie ha tocado después
 * (si el cliente ya confirmó, cambió la fecha o alguien la reasignó, se deja).
 */
export async function deshacerPropuestaAction(input: { propuestaId: string }): Promise<
  Resultado<{ deshechas: number; tocadas: number }>
> {
  try {
    const { session, companyId } = await sesionGestor();
    const p = z.object({ propuestaId: z.string().uuid() }).safeParse(input);
    if (!p.success) return { ok: false, error: "Propuesta no válida" };
    const admin = createAdminClient() as Admin;
    const { data: cab, error: errCab } = await admin
      .from("rutas_mant_propuestas")
      .select("id, estado, aplicada_at")
      .eq("company_id", companyId)
      .eq("id", p.data.propuestaId)
      .maybeSingle();
    if (errCab) {
      if (esFaltaEsquema(errCab)) return { ok: false, error: FALTA_MIGRACION };
      throw new Error(errCab.message);
    }
    const prop = cab as { id: string; estado: string; aplicada_at: string | null } | null;
    if (!prop || prop.estado !== "aplicada") return { ok: false, error: "Esa propuesta no está aplicada" };
    if (!puedeDeshacerse(prop.aplicada_at, Date.now())) {
      return { ok: false, error: "Han pasado más de 7 días: ya no se puede deshacer" };
    }

    const filas = await leerFilas(admin, companyId, prop.id);
    const aplicadas = filas.filter((f) => f.resultado === "aplicada");
    const actuales = await leerActuales(
      admin,
      companyId,
      aplicadas.map((f) => f.maintenance_job_id),
    );
    const { deshacibles, tocadas } = clasificarParaDeshacer(aplicadas, actuales);

    const hechas: FilaVista[] = [];
    const noHechas: string[] = [...tocadas];
    await enParalelo(deshacibles, CONCURRENCIA, async (f) => {
      let q = admin
        .from("maintenance_jobs")
        .update({
          scheduled_at: f.scheduled_at_previo,
          technician_user_id: f.technician_previo,
          ...reinicioAvisosCliente(f.scheduled_at_aplicado, f.scheduled_at_previo),
        })
        .eq("company_id", companyId)
        .eq("id", f.maintenance_job_id)
        .eq("status", f.status_previo)
        .eq("scheduled_at", f.scheduled_at_aplicado);
      q = f.technician_aplicado ? q.eq("technician_user_id", f.technician_aplicado) : q.is("technician_user_id", null);
      const { data, error } = await q.select("id");
      if (error || !data || (data as unknown[]).length === 0) {
        noHechas.push(f.maintenance_job_id);
        return;
      }
      await sincronizarCitaMantenimiento(admin, companyId, f.maintenance_job_id, {
        scheduledAt: f.scheduled_at_previo ?? undefined,
        technicianId: f.technician_previo,
      });
      hechas.push(f);
    });

    if (hechas.length > 0) {
      await admin
        .from("rutas_mant_paradas")
        .update({ resultado: "deshecha" })
        .eq("company_id", companyId)
        .eq("propuesta_id", prop.id)
        .in(
          "id",
          hechas.map((f) => f.id),
        );
      const { error: errEv } = await admin.from("events").insert(
        hechas.map((f) => ({
          company_id: companyId,
          subject_type: "maintenance",
          subject_id: f.maintenance_job_id,
          kind: "maintenance.ruta_deshecha",
          payload: {
            propuesta_id: prop.id,
            previous_user_id: f.technician_aplicado,
            new_user_id: f.technician_previo,
            previous_scheduled_at: f.scheduled_at_aplicado,
            new_scheduled_at: f.scheduled_at_previo,
            origen: "rutas_mantenimiento",
          },
          actor_user_id: session.user_id,
        })),
      );
      if (errEv) console.error("[rutas-mant] eventos de deshacer:", errEv.message);
    }
    if (noHechas.length > 0) {
      await admin
        .from("rutas_mant_paradas")
        .update({ resultado: "no_deshecha" })
        .eq("company_id", companyId)
        .eq("propuesta_id", prop.id)
        .in("maintenance_job_id", noHechas);
    }

    // Un aviso por técnico que pierde visitas de su ruta (fail-soft).
    const porTecnico = new Map<string, number>();
    for (const f of hechas) {
      if (f.technician_aplicado && f.technician_aplicado !== f.technician_previo) {
        porTecnico.set(f.technician_aplicado, (porTecnico.get(f.technician_aplicado) ?? 0) + 1);
      }
    }
    for (const [tecnico, n] of porTecnico) {
      try {
        await admin.from("notifications").insert({
          company_id: companyId,
          recipient_user_id: tecnico,
          kind: "maintenance.unassigned",
          severity: "info",
          title: n === 1 ? "Ruta deshecha" : `Ruta deshecha: ${n} mantenimientos`,
          body:
            n === 1
              ? "Se ha deshecho la ruta: un mantenimiento ya no está en tu ruta."
              : `Se ha deshecho la ruta: ${n} mantenimientos ya no están en tu ruta.`,
          subject_type: "maintenance",
          subject_id: hechas.find((f) => f.technician_aplicado === tecnico)?.maintenance_job_id,
          action_url: "/mantenimientos",
        });
      } catch {
        /* fail-soft */
      }
    }

    await admin
      .from("rutas_mant_propuestas")
      .update({ estado: "deshecha", deshecha_por: session.user_id, deshecha_at: new Date().toISOString() })
      .eq("company_id", companyId)
      .eq("id", prop.id);

    revalidar();
    return { ok: true, deshechas: hechas.length, tocadas: noHechas.length };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:deshacer") };
  }
}

// ---------------------------------------------------------------------------
// Ajustes (Configuración › Zonas)
// ---------------------------------------------------------------------------

const esquemaAjustes = z.object({
  params: esquemaParams,
  zonas: z
    .array(z.object({ id: z.string().uuid(), tecnicoId: z.string().uuid().nullable() }))
    .max(200),
});

/** Guarda los parámetros por defecto del planificador y el técnico habitual de cada zona. */
export async function guardarAjustesRutasAction(input: {
  params: Partial<ParametrosRuta>;
  zonas: { id: string; tecnicoId: string | null }[];
}): Promise<Resultado<object>> {
  try {
    const { companyId } = await sesionGestor();
    const p = esquemaAjustes.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const params = normalizarParametros(p.data.params);
    const admin = createAdminClient() as Admin;

    const { data: filasCs, error: errCs } = await admin
      .from("company_settings")
      .update({
        rutas_mant_adelanto_dias: params.adelantoDias,
        rutas_mant_retraso_dias: params.retrasoDias,
        rutas_mant_jornada_min: params.jornadaMin,
        rutas_mant_minutos_visita: params.minutosVisita,
        rutas_mant_velocidad_kmh: params.velocidadKmh,
        rutas_mant_factor_carretera: params.factorCarretera,
      })
      .eq("company_id", companyId)
      .select("company_id");
    if (errCs) {
      if (esFaltaEsquema(errCs)) return { ok: false, error: FALTA_MIGRACION };
      throw new Error(errCs.message);
    }
    if (!filasCs || (filasCs as unknown[]).length === 0) {
      return { ok: false, error: "No se encontraron los ajustes de la empresa; avisa a soporte" };
    }

    if (p.data.zonas.length > 0) {
      const validos = new Set((await listInstallers()).map((t) => t.user_id));
      for (const z of p.data.zonas) {
        if (z.tecnicoId && !validos.has(z.tecnicoId)) return { ok: false, error: "Ese técnico no está en tu empresa" };
      }
      for (const z of p.data.zonas) {
        const { error } = await admin
          .from("service_zones")
          .update({ technician_user_id: z.tecnicoId })
          .eq("company_id", companyId)
          .eq("id", z.id);
        if (error) {
          if (esFaltaEsquema(error)) return { ok: false, error: FALTA_MIGRACION };
          throw new Error(error.message);
        }
      }
    }
    revalidatePath("/configuracion/zonas");
    revalidatePath("/mantenimientos/rutas/propuesta");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "rutas-mant:ajustes") };
  }
}
