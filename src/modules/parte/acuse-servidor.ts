import "server-only";

import type { SessionClaims } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { pagoSinCobrarAlCerrar } from "@/modules/installations/cobros-gestionados";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import { leerDatosParte, type DatosParte } from "./datos-servidor";
import { entradasParte } from "./entradas-servidor";

/**
 * Acuse del cierre (sección 5.8, Regla del Acuse): qué quedó hecho, leído del
 * servidor DESPUÉS de cerrar, y cuál es el siguiente trabajo. Solo lectura;
 * cada bloque es tolerante a fallos (si una lectura falla, ese bloque dice que
 * no se ha podido leer en vez de inventar).
 */

export type AcuseParte = {
  id: string;
  referencia: string;
  cliente: string;
  /** Equipos dados de alta en el cliente por esta instalación. null = no se pudo leer. */
  equipos: Array<{ nombre: string; serie: string | null }> | null;
  stock: {
    /** Salidas registradas por esta instalación. */
    salidas: Array<{ nombre: string; cantidad: number; almacen: string }>;
    /** Faltó stock (la oficina tiene el aviso). */
    falta: boolean;
  } | null;
  /** Próximas visitas de mantenimiento del contrato. null = no se pudo leer. */
  visitas: Array<{ fecha: string }> | null;
  /** El contrato empieza más adelante: las visitas se programan ese día. */
  inicioContrato: string | null;
  cobros: {
    cobradoHoyCents: number;
    pendienteCents: number;
    oficinaCents: number;
  } | null;
  /** Otras instalaciones del mismo contrato sin cerrar. */
  hermanas: Array<{ referencia: string; estado: string; fecha: string | null }>;
  siguiente: { href: string; hora: string; titulo: string } | null;
};

type Fila = Record<string, unknown>;

export async function leerAcuse(
  id: string,
  session: SessionClaims,
  /** Ya leídos por la página (evita leerlos dos veces). */
  yaLeidos?: DatosParte | null,
): Promise<AcuseParte | null> {
  const datos = yaLeidos ?? (await leerDatosParte(id, session));
  if (!datos || datos.status !== "completed") return null;
  const companyId = datos.companyId;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const nombreProducto = new Map(datos.items.map((x) => [x.productId, x.nombre]));

  // Equipos dados de alta.
  let equipos: AcuseParte["equipos"] = null;
  try {
    const { data, error } = await admin
      .from("customer_equipment")
      .select("product_id, serial_number")
      .eq("company_id", companyId)
      .eq("installation_id", id);
    if (!error) {
      equipos = ((data ?? []) as Array<{ product_id: string; serial_number: string | null }>).map((e) => ({
        nombre: nombreProducto.get(e.product_id) ?? "Equipo",
        serie: e.serial_number,
      }));
    }
  } catch {
    /* null: no se pudo leer */
  }

  // Stock: salidas de esta instalación y aviso de falta.
  let stock: AcuseParte["stock"] = null;
  try {
    const [mov, ev] = await Promise.all([
      admin
        .from("stock_movements")
        .select("product_id, quantity, warehouse_id")
        .eq("company_id", companyId)
        .eq("installation_id", id)
        .eq("movement_type", "outbound_install"),
      admin
        .from("events")
        .select("id")
        .eq("company_id", companyId)
        .eq("subject_type", "installation")
        .eq("subject_id", id)
        .eq("kind", "installation.stock_shortage")
        .limit(1),
    ]);
    if (!mov.error) {
      const filas = (mov.data ?? []) as Array<{ product_id: string; quantity: number; warehouse_id: string }>;
      const almacenes = new Map<string, string>();
      const ids = Array.from(new Set(filas.map((f) => f.warehouse_id)));
      if (ids.length > 0) {
        const { data: wh } = await admin.from("warehouses").select("id, name").eq("company_id", companyId).in("id", ids);
        for (const w of (wh ?? []) as Array<{ id: string; name: string }>) almacenes.set(w.id, w.name);
      }
      stock = {
        salidas: filas.map((f) => ({
          nombre: nombreProducto.get(f.product_id) ?? "Equipo",
          cantidad: Math.abs(Number(f.quantity) || 0),
          almacen: almacenes.get(f.warehouse_id) ?? "almacén",
        })),
        falta: !ev.error && (ev.data ?? []).length > 0,
      };
    }
  } catch {
    /* null */
  }

  // Próximas visitas y fecha de inicio del contrato.
  let visitas: AcuseParte["visitas"] = null;
  let inicioContrato: string | null = null;
  if (datos.contratoId) {
    try {
      const { data, error } = await admin
        .from("maintenance_jobs")
        .select("scheduled_at, status")
        .eq("company_id", companyId)
        .eq("contract_id", datos.contratoId)
        .not("status", "in", "(completed,cancelled)")
        .gte("scheduled_at", new Date().toISOString())
        .order("scheduled_at", { ascending: true })
        .limit(4);
      if (!error) visitas = ((data ?? []) as Array<{ scheduled_at: string }>).map((v) => ({ fecha: v.scheduled_at }));
    } catch {
      /* null */
    }
    try {
      const { data } = await admin
        .from("contracts")
        .select("status, service_start_date")
        .eq("company_id", companyId)
        .eq("id", datos.contratoId)
        .maybeSingle();
      const inicio = (data as Fila | null)?.service_start_date as string | null | undefined;
      if (data && (data as Fila).status === "signed" && inicio && inicio > claveDiaMadrid(new Date())) {
        inicioContrato = inicio;
      }
    } catch {
      /* sin fecha */
    }
  } else {
    visitas = [];
  }

  // Cobros: lo cobrado hoy y lo que queda (con «en oficina» aparte).
  let cobros: AcuseParte["cobros"] = null;
  if (datos.contratoId) {
    try {
      let rp = await admin
        .from("contract_payments")
        .select("id, amount_cents, method, moment, status, collected_at, cobrar_en_oficina")
        .eq("company_id", companyId)
        .eq("contract_id", datos.contratoId);
      if (rp.error) {
        rp = await admin
          .from("contract_payments")
          .select("id, amount_cents, method, moment, status, collected_at")
          .eq("company_id", companyId)
          .eq("contract_id", datos.contratoId);
      }
      if (!rp.error) {
        const hoy = claveDiaMadrid(new Date());
        const pagos = (rp.data ?? []) as Array<{
          id: string;
          amount_cents: number;
          method: string;
          moment: string | null;
          status: string;
          collected_at: string | null;
          cobrar_en_oficina?: boolean | null;
        }>;
        cobros = { cobradoHoyCents: 0, pendienteCents: 0, oficinaCents: 0 };
        for (const p of pagos) {
          if (p.status !== "pending") {
            if (p.collected_at && claveDiaMadrid(new Date(p.collected_at)) === hoy) cobros.cobradoHoyCents += p.amount_cents;
          } else if (p.cobrar_en_oficina) {
            cobros.oficinaCents += p.amount_cents;
          } else if (pagoSinCobrarAlCerrar(p)) {
            cobros.pendienteCents += p.amount_cents;
          }
        }
      }
    } catch {
      /* null */
    }
  } else {
    cobros = { cobradoHoyCents: 0, pendienteCents: 0, oficinaCents: 0 };
  }

  // Instalaciones hermanas del mismo contrato sin cerrar.
  let hermanas: AcuseParte["hermanas"] = [];
  if (datos.contratoId) {
    try {
      const { data } = await admin
        .from("installations")
        .select("id, reference_code, status, scheduled_at, kind")
        .eq("company_id", companyId)
        .eq("contract_id", datos.contratoId)
        .is("deleted_at", null)
        .neq("id", id);
      hermanas = ((data ?? []) as Array<{
        id: string;
        reference_code: string | null;
        status: string;
        scheduled_at: string | null;
        kind: string | null;
      }>)
        .filter((h) => (h.kind ?? "normal") === "normal" && h.status !== "completed" && h.status !== "cancelled")
        .map((h) => ({ referencia: h.reference_code ?? `#${h.id.slice(0, 8)}`, estado: h.status, fecha: h.scheduled_at }));
    } catch {
      hermanas = [];
    }
  }

  const siguiente = await siguienteTrabajo(id);

  return {
    id,
    referencia: datos.referencia,
    cliente: datos.cliente.nombre,
    equipos,
    stock,
    visitas,
    inicioContrato,
    cobros,
    hermanas,
    siguiente,
  };
}

/**
 * Siguiente trabajo de Mi día (la misma consulta de /mi-dia), sin contar el
 * que se acaba de cerrar. Con el parte nuevo abierto, su enlace; si no, el
 * de siempre. null = «Volver a Mi día».
 */
export async function siguienteTrabajo(
  idCerrado: string,
  /** Qué se acaba de cerrar (fase 10: también un mantenimiento). */
  tipoCerrado: "installation" | "maintenance" = "installation",
): Promise<AcuseParte["siguiente"]> {
  try {
    const { getMyDayItems } = await import("@/modules/my-day/actions");
    const items = await getMyDayItems();
    const sig = items.find((it) => !(it.kind === tipoCerrado && it.id === idCerrado));
    if (!sig) return null;
    const partes =
      sig.kind === "installation"
        ? await entradasParte([sig.id])
        : sig.kind === "maintenance"
          ? await (await import("./entradas-mant-servidor")).entradasMant([sig.id])
          : new Map();
    return {
      href: partes.get(sig.id)?.href ?? sig.href,
      hora: new Date(sig.scheduled_at).toLocaleTimeString("es-ES", {
        timeZone: "Europe/Madrid",
        hour: "2-digit",
        minute: "2-digit",
      }),
      titulo: sig.title,
    };
  } catch {
    return null;
  }
}
