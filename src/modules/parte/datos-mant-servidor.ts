import "server-only";

import type { SessionClaims } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { createClient } from "@/shared/lib/supabase/server";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { getMaintenance } from "@/modules/maintenance/actions";
import { KIND_LABEL } from "@/modules/maintenance/constants";
import { listProducts } from "@/modules/products/actions";
import { listMaintenancePlans } from "@/modules/maintenance-plans/actions";
import {
  cargarDatosHojaIdentificar,
  cargarEquiposConModelo,
  modeloEquipoDisponible,
} from "@/modules/equipos-modelo/datos";
import { cargarMantVisita } from "@/modules/mant-incluido/datos";
import { esDecisionCobro, type DecisionCobro } from "@/modules/mant-por-maquina/logica";
import type { DatosParte } from "./datos-servidor";
import { cobroDeLaVisita, configCierreMant, type ConfigCierreMant } from "./mantenimiento";

/**
 * Cargador del parte de mantenimiento (fase 10). Hace las MISMAS lecturas que
 * la ficha clásica (`src/app/(tenant)/mantenimientos/[id]/page.tsx`), con las
 * mismas columnas y los mismos respaldos; la ficha clásica no se toca. La
 * configuración del cobro y las props del cierre salen de `mantenimiento.ts`
 * (paridad probada contra la ficha).
 *
 * Devuelve null si el mantenimiento no existe o el técnico puro no es el
 * asignado (la ficha clásica da 404 en los dos casos).
 */

export type HojaIdentificarMant = {
  datos: Awaited<ReturnType<typeof cargarDatosHojaIdentificar>>;
  customerId: string;
  equipoId: string | null | undefined;
  tipoInicial: "fuente" | "osmosis" | "horeca" | null;
  texto: string;
};

export type DatosMant = {
  id: string;
  status: string;
  kind: string;
  tipoTexto: string;
  scheduledAt: string | null;
  startedAt: string | null;
  companyId: string;
  userId: string;
  cliente: DatosParte["cliente"];
  direccion: DatosParte["direccion"];
  equipo: { nombre: string | null; modelo: string | null; tipo: "fuente" | "osmosis" | "horeca" | null };
  /** Visita extra: motivo y decisión anotada. */
  motivo: string | null;
  decisionVisita: DecisionCobro | null;
  /** `maintenance_jobs.notes` antes de cerrar (al cerrar se conservan y las del técnico se añaden debajo, 2026-12-03). */
  notasOficina: string | null;
  cfg: ConfigCierreMant;
  productos: Array<{ id: string; name: string }>;
  planes: Array<{ id: string; name: string; tier: string; monthly_cents: number }>;
  /** Tarjeta «Identifica el equipo» del clásico (null = no hace falta). */
  hoja: HojaIdentificarMant | null;
};

type AddrRow = {
  label: string | null;
  street_type: string | null;
  street: string | null;
  street_number: string | null;
  portal: string | null;
  floor: string | null;
  door: string | null;
  postal_code: string | null;
  city: string | null;
  province: string | null;
  latitude: number | null;
  longitude: number | null;
};

const ADDR_COLS =
  "label, street_type, street, street_number, portal, floor, door, postal_code, city, province, latitude, longitude";

export async function leerDatosMant(id: string, session: SessionClaims): Promise<DatosMant | null> {
  let job: Awaited<ReturnType<typeof getMaintenance>>;
  try {
    job = await getMaintenance(id);
  } catch {
    return null;
  }
  // Un técnico NO ve los mantenimientos de otro (D2), como la ficha clásica.
  if (esSoloTecnico(session) && job.technician_user_id !== session.user_id) return null;
  const companyId = session.company_id;
  if (!companyId) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adm = createAdminClient() as any;

  // --- Cliente (admin + company_id, como la ficha) ---------------------------
  const { data: c } = await adm
    .from("customers")
    .select("party_kind, legal_name, trade_name, first_name, last_name, phone_primary, tax_id")
    .eq("id", job.customer_id)
    .eq("company_id", companyId)
    .maybeSingle();
  const cu = (c ?? {}) as {
    phone_primary?: string | null;
    party_kind?: "individual" | "company";
    legal_name?: string | null;
    trade_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    tax_id?: string | null;
  };
  const nombreCliente =
    cu.party_kind === "company"
      ? cu.trade_name || cu.legal_name || "Cliente"
      : `${cu.first_name ?? ""} ${cu.last_name ?? ""}`.trim() || "Cliente";

  // --- Equipo (nombre, serie y su dirección) --------------------------------
  let equipmentName: string | null = null;
  let equipmentAddrId: string | null = null;
  if (job.customer_equipment_id) {
    const { data: eq } = await supabase
      .from("customer_equipment")
      .select("product_id, external_equipment_model_id, address_id, serial_number")
      .eq("id", job.customer_equipment_id)
      .maybeSingle();
    const e = eq as {
      product_id: string | null;
      external_equipment_model_id: string | null;
      address_id: string | null;
      serial_number: string | null;
    } | null;
    if (e) {
      equipmentAddrId = e.address_id;
      if (e.product_id) {
        const { data: p } = await supabase.from("products").select("name").eq("id", e.product_id).maybeSingle();
        equipmentName = (p as { name: string } | null)?.name ?? null;
      } else if (e.external_equipment_model_id) {
        const { data: m } = await supabase
          .from("external_equipment_models")
          .select("brand, model")
          .eq("id", e.external_equipment_model_id)
          .maybeSingle();
        const mm = m as { brand: string | null; model: string | null } | null;
        if (mm) equipmentName = `${mm.brand ?? ""} ${mm.model ?? ""}`.trim() || null;
      }
      if (e.serial_number) equipmentName = `${equipmentName ?? "Equipo"} · ${e.serial_number}`;
    }
  }

  // --- Modelo de equipo (igual que la ficha) --------------------------------
  const hayModelo = await modeloEquipoDisponible();
  const abierto = job.status !== "completed" && job.status !== "cancelled";
  let modeloEtiqueta: string | null = null;
  let identificacionPendiente = false;
  let tipoEquipo: "fuente" | "osmosis" | "horeca" | null = null;
  let hojaDatos: Awaited<ReturnType<typeof cargarDatosHojaIdentificar>> | null = null;
  if (hayModelo) {
    if (job.customer_equipment_id) {
      const [eqm] = await cargarEquiposConModelo(companyId, {
        equipoIds: [job.customer_equipment_id],
        incluirInactivos: true,
      });
      if (eqm) {
        modeloEtiqueta = eqm.etiqueta;
        identificacionPendiente = eqm.estado.pendiente;
        tipoEquipo = eqm.estado.tipo;
      }
    } else {
      identificacionPendiente = true;
    }
    if (identificacionPendiente && abierto) {
      hojaDatos = await cargarDatosHojaIdentificar(companyId, job.customer_id);
    }
  }
  const equipoParaHoja: string | null | undefined = job.customer_equipment_id
    ? job.customer_equipment_id
    : hojaDatos && hojaDatos.equipos.length > 0
      ? undefined
      : null;

  // --- Cobro de la visita y visita extra ------------------------------------
  const mantVisita = await cargarMantVisita(companyId, job.id).catch(() => null);
  let decisionVisita: DecisionCobro | null = mantVisita?.decisionCobro ?? null;
  let motivoVisita: string | null = mantVisita?.motivo ?? null;
  if (!mantVisita) {
    try {
      const { data, error } = await supabase
        .from("maintenance_jobs")
        .select("cobro_decision, motivo")
        .eq("id", id)
        .maybeSingle();
      const d = data as { cobro_decision?: unknown; motivo?: string | null } | null;
      if (!error && d) {
        decisionVisita = esDecisionCobro(d.cobro_decision) ? d.cobro_decision : null;
        motivoVisita = d.motivo ?? null;
      }
    } catch {
      /* columnas aún no disponibles */
    }
  }
  const cobro = cobroDeLaVisita({ mantVisita, status: job.status, decisionVisita });
  const cfg = configCierreMant({ hayModelo, identificacionPendiente, tipoEquipo, ...cobro });

  // --- Dirección: job.address_id → equipo.address_id → principal ------------
  let jobAddressId: string | null = null;
  try {
    const { data } = await supabase.from("maintenance_jobs").select("address_id").eq("id", id).maybeSingle();
    jobAddressId = (data as { address_id: string | null } | null)?.address_id ?? null;
  } catch {
    /* columna aún no disponible */
  }
  let addrRow: AddrRow | null = null;
  let esRespaldo = false;
  const targetAddrId = jobAddressId ?? equipmentAddrId ?? null;
  if (targetAddrId) {
    const { data } = await adm
      .from("addresses")
      .select(ADDR_COLS)
      .eq("company_id", companyId)
      .eq("id", targetAddrId)
      .is("deleted_at", null)
      .maybeSingle();
    addrRow = (data as AddrRow | null) ?? null;
  }
  if (!addrRow && job.customer_id) {
    const { data } = await adm
      .from("addresses")
      .select(ADDR_COLS)
      .eq("company_id", companyId)
      .eq("customer_id", job.customer_id)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();
    addrRow = (data as AddrRow | null) ?? null;
    esRespaldo = !!addrRow;
  }
  let direccion: DatosParte["direccion"] = null;
  if (addrRow) {
    const street = [addrRow.street_type, addrRow.street, addrRow.street_number, addrRow.portal, addrRow.floor, addrRow.door]
      .filter(Boolean)
      .join(" ")
      .trim();
    const locality = [addrRow.postal_code, addrRow.city, addrRow.province].filter(Boolean).join(" ");
    const texto = [street, locality].filter(Boolean).join(", ");
    if (texto) {
      direccion = {
        texto: addrRow.label ? `${addrRow.label} · ${texto}` : texto,
        esRespaldo,
        lat: addrRow.latitude,
        lng: addrRow.longitude,
      };
    }
  }

  const [productos, planes] = await Promise.all([
    listProducts().catch(() => []),
    listMaintenancePlans().catch(() => []),
  ]);

  return {
    id: job.id,
    status: job.status,
    kind: job.kind,
    tipoTexto: KIND_LABEL[job.kind] ?? job.kind,
    scheduledAt: job.scheduled_at,
    startedAt: job.started_at,
    companyId,
    userId: session.user_id,
    cliente: { nombre: nombreCliente, nif: cu.tax_id ?? null, telefono: cu.phone_primary ?? null, email: null },
    direccion,
    equipo: { nombre: equipmentName, modelo: modeloEtiqueta, tipo: tipoEquipo },
    motivo: motivoVisita,
    decisionVisita,
    notasOficina: job.notes,
    cfg,
    productos: productos.map((p) => ({ id: p.id, name: p.name })),
    planes: planes.map((p) => ({ id: p.id, name: p.name, tier: p.tier, monthly_cents: p.monthly_cents })),
    hoja:
      hojaDatos && identificacionPendiente
        ? {
            datos: hojaDatos,
            customerId: job.customer_id,
            equipoId: equipoParaHoja,
            tipoInicial: tipoEquipo,
            texto: job.customer_equipment_id
              ? `${modeloEtiqueta ?? "Equipo"}. Di qué modelo es: queda guardado para siempre.`
              : "Este mantenimiento no tiene equipo. Di cuál es: queda guardado para siempre.",
          }
        : null,
  };
}
