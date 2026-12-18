/**
 * «El equipo ya está instalado» (2026-12-18).
 *
 * Caso: el cliente tiene el equipo en casa desde antes del contrato y fuera
 * del CRM (p. ej. una prueba que no se registró y se queda con él). La
 * oficina da de alta el equipo en la ficha del cliente, hace la propuesta y
 * el contrato, y ANTES de firmar marca en el contrato qué equipo corresponde
 * a cada línea.
 *
 * Para el resto del CRM el equipo se enlaza a su contrato a través de una
 * instalación (retiradas, mantenimientos por máquina, fin de renting,
 * factura «desde la instalación»). Por eso se registra una instalación
 * normal YA COMPLETADA con la fecha real de instalación, sin técnico (no
 * suma puntos ni estadísticas de nadie), y se le cuelgan los equipos. Al
 * firmar (contrato-de-prueba.ts) no se crea otra instalación, no se reserva
 * stock y el contrato pasa a activo.
 *
 * Helpers de SERVIDOR con admin client; la acción comprueba sesión y rol.
 */
import { siguienteReferencia } from "@/modules/scheduling/referencias";
import { columnasMaquina, condicionesDeLinea } from "@/modules/mant-por-maquina/logica";
import { leerLineasMantContrato } from "@/modules/mant-por-maquina/datos";
import { fechaMadrid } from "@/modules/leads/prueba-lead";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const NOTA_YA_INSTALADO = "Equipo instalado antes del contrato (registrado desde la ficha del contrato).";

/** Estados en los que se puede marcar o deshacer: sin firmar. */
const SIN_FIRMAR = ["draft", "pending_signature"];

export interface EnlaceYaInstalado {
  contractItemId: string;
  equipmentId: string;
}

export interface LineaContratoYa {
  id: string;
  nombre: string;
  productId: string | null;
  cantidad: number;
}

export interface EquipoCandidato {
  id: string;
  nombre: string;
  productId: string | null;
  instaladoEl: string | null;
  serie: string | null;
}

export type EstadoYaInstalado =
  /** Contrato firmado, o con una instalación de las de siempre: no se ofrece. */
  | { tipo: "no_aplica" }
  | { tipo: "marcado"; instaladoEl: string | null; equipos: Array<{ id: string; nombre: string }> }
  | { tipo: "disponible"; lineas: LineaContratoYa[]; candidatos: EquipoCandidato[] };

type Contrato = { id: string; status: string; customer_id: string | null; signed_at: string | null };

async function leerContrato(admin: Admin, companyId: string, contractId: string): Promise<Contrato | null> {
  const { data, error } = await admin
    .from("contracts")
    .select("id, status, customer_id, signed_at")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Contrato | null) ?? null;
}

function sinFirmar(c: Contrato): boolean {
  return !c.signed_at && SIN_FIRMAR.includes(c.status);
}

async function instalacionesVivas(
  admin: Admin,
  companyId: string,
  contractId: string,
): Promise<Array<{ id: string; kind: string; status: string; completed_at: string | null }>> {
  const { data, error } = await admin
    .from("installations")
    .select("id, kind, status, completed_at")
    .eq("company_id", companyId)
    .eq("contract_id", contractId)
    .is("deleted_at", null);
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{ id: string; kind: string; status: string; completed_at: string | null }>;
}

/** Instalación «ya instalado» de un contrato sin firmar: normal y completada. */
function esYaInstalado(i: { kind: string; status: string }): boolean {
  return i.kind === "normal" && i.status === "completed";
}

async function nombresProductos(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  if (unicos.length === 0) return new Map();
  const { data } = await admin.from("products").select("id, name").in("id", unicos);
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));
}

/** Lo que necesita la ficha del contrato para el bloque «¿Ya está instalado?». */
export async function leerEstadoYaInstalado(
  admin: Admin,
  companyId: string,
  contractId: string,
): Promise<EstadoYaInstalado> {
  const c = await leerContrato(admin, companyId, contractId);
  if (!c || !c.customer_id || !sinFirmar(c)) return { tipo: "no_aplica" };

  const insts = await instalacionesVivas(admin, companyId, contractId);
  const ya = insts.filter(esYaInstalado);
  if (ya.length > 0) {
    const { data: eqs } = await admin
      .from("customer_equipment")
      .select("id, product_id")
      .eq("company_id", companyId)
      .in("installation_id", ya.map((i) => i.id));
    const filas = (eqs ?? []) as Array<{ id: string; product_id: string | null }>;
    const nombres = await nombresProductos(admin, filas.map((f) => f.product_id ?? ""));
    return {
      tipo: "marcado",
      instaladoEl: ya[0]?.completed_at ? fechaMadrid(ya[0].completed_at) : null,
      equipos: filas.map((f) => ({ id: f.id, nombre: (f.product_id && nombres.get(f.product_id)) || "Equipo" })),
    };
  }
  if (insts.length > 0) return { tipo: "no_aplica" };

  const [{ data: items, error: eItems }, { data: eqs, error: eEqs }] = await Promise.all([
    admin
      .from("contract_items")
      .select("id, product_id, product_name_snapshot, quantity, display_order")
      .eq("contract_id", contractId)
      .eq("company_id", companyId)
      .order("display_order"),
    admin
      .from("customer_equipment")
      .select("id, product_id, installed_at, serial_number")
      .eq("company_id", companyId)
      .eq("customer_id", c.customer_id)
      .eq("is_active", true)
      .is("installation_id", null)
      .is("contract_item_id", null)
      .order("installed_at", { ascending: false }),
  ]);
  if (eItems) throw new Error(eItems.message);
  if (eEqs) throw new Error(eEqs.message);
  const filasEq = (eqs ?? []) as Array<{
    id: string;
    product_id: string | null;
    installed_at: string | null;
    serial_number: string | null;
  }>;
  const nombres = await nombresProductos(admin, filasEq.map((f) => f.product_id ?? ""));
  return {
    tipo: "disponible",
    lineas: ((items ?? []) as Array<{
      id: string;
      product_id: string | null;
      product_name_snapshot: string | null;
      quantity: number | null;
    }>).map((it) => ({
      id: it.id,
      nombre: it.product_name_snapshot ?? "Producto",
      productId: it.product_id,
      cantidad: it.quantity ?? 1,
    })),
    candidatos: filasEq.map((f) => ({
      id: f.id,
      nombre: (f.product_id && nombres.get(f.product_id)) || "Equipo",
      productId: f.product_id,
      instaladoEl: f.installed_at,
      serie: f.serial_number,
    })),
  };
}

/** Vuelve las máquinas a «sin contrato» (deshacer y compensación). */
async function soltarEquipos(admin: Admin, companyId: string, equipoIds: string[]): Promise<void> {
  if (equipoIds.length === 0) return;
  const { error } = await admin
    .from("customer_equipment")
    .update({
      installation_id: null,
      contract_item_id: null,
      mant_incluido_contrato: null,
      mant_periodicidad_meses: null,
      mant_meses_incluidos: null,
      mant_hasta: null,
      mant_precio_contrato_cents: null,
    })
    .eq("company_id", companyId)
    .in("id", equipoIds);
  if (error) throw new Error(error.message);
}

/**
 * Marca el contrato (sin firmar) como «equipo ya instalado»: instalación
 * completada con la fecha real y los equipos del cliente enlazados a sus
 * líneas. Si algo falla a medias, deshace lo hecho.
 */
export async function marcarEquipoYaInstalado(
  admin: Admin,
  p: { companyId: string; contractId: string; actorUserId: string; enlaces: EnlaceYaInstalado[] },
): Promise<{ ok: true; installationId: string } | { ok: false; error: string }> {
  if (p.enlaces.length === 0) return { ok: false, error: "Elige al menos un equipo." };
  const equipoIds = p.enlaces.map((e) => e.equipmentId);
  const lineaIds = p.enlaces.map((e) => e.contractItemId);
  if (new Set(equipoIds).size !== equipoIds.length) {
    return { ok: false, error: "Has elegido el mismo equipo para dos líneas." };
  }
  if (new Set(lineaIds).size !== lineaIds.length) {
    return { ok: false, error: "Una línea solo puede llevar un equipo." };
  }

  const c = await leerContrato(admin, p.companyId, p.contractId);
  if (!c) return { ok: false, error: "Contrato no encontrado." };
  if (!sinFirmar(c)) return { ok: false, error: "El contrato ya está firmado: esto se marca antes de firmar." };
  if (!c.customer_id) return { ok: false, error: "El contrato no tiene cliente." };
  if ((await instalacionesVivas(admin, p.companyId, p.contractId)).length > 0) {
    return { ok: false, error: "Este contrato ya tiene una instalación." };
  }

  const { data: items, error: eItems } = await admin
    .from("contract_items")
    .select("id, product_id, quantity, display_order, notes")
    .eq("contract_id", p.contractId)
    .eq("company_id", p.companyId);
  if (eItems) throw new Error(eItems.message);
  const lineas = (items ?? []) as Array<{
    id: string;
    product_id: string;
    quantity: number;
    display_order: number;
    notes: string | null;
  }>;
  const idsLinea = new Set(lineas.map((l) => l.id));
  if (lineaIds.some((id) => !idsLinea.has(id))) return { ok: false, error: "Esa línea no es de este contrato." };

  const { data: eqs, error: eEqs } = await admin
    .from("customer_equipment")
    .select("id, customer_id, is_active, installation_id, contract_item_id, installed_at, address_id")
    .eq("company_id", p.companyId)
    .in("id", equipoIds);
  if (eEqs) throw new Error(eEqs.message);
  const equipos = (eqs ?? []) as Array<{
    id: string;
    customer_id: string | null;
    is_active: boolean | null;
    installation_id: string | null;
    contract_item_id: string | null;
    installed_at: string | null;
    address_id: string | null;
  }>;
  if (equipos.length !== equipoIds.length) return { ok: false, error: "Algún equipo no existe." };
  for (const e of equipos) {
    if (e.customer_id !== c.customer_id) return { ok: false, error: "Algún equipo es de otro cliente." };
    if (e.is_active === false) return { ok: false, error: "Algún equipo está dado de baja." };
    if (e.installation_id || e.contract_item_id) {
      return { ok: false, error: "Algún equipo ya va con otro contrato o instalación." };
    }
  }

  // Fecha real: la instalación más antigua de los equipos; sin fecha, hoy.
  // Mediodía UTC para que en Madrid caiga el mismo día.
  const fechas = equipos.map((e) => e.installed_at?.slice(0, 10)).filter((f): f is string => !!f).sort();
  const dia = fechas[0] ?? fechaMadrid(new Date());
  const completedAt = `${dia}T12:00:00.000Z`;

  let addressId = equipos.find((e) => e.address_id)?.address_id ?? null;
  if (!addressId) {
    const { direccionPorDefectoDeContrato } = await import(
      "@/modules/installations/direccion-instalacion-servidor"
    );
    addressId = await direccionPorDefectoDeContrato(admin, {
      companyId: p.companyId,
      contractId: p.contractId,
      customerId: c.customer_id,
    });
  }

  const referenceCode = await siguienteReferencia(admin, p.companyId, "installations", "I");
  const { data: inst, error: eInst } = await admin
    .from("installations")
    .insert({
      company_id: p.companyId,
      kind: "normal",
      status: "completed",
      contract_id: p.contractId,
      customer_id: c.customer_id,
      address_id: addressId,
      reference_code: referenceCode,
      completed_at: completedAt,
      notes: NOTA_YA_INSTALADO,
      created_by: p.actorUserId,
    })
    .select("id")
    .single();
  if (eInst || !inst) throw new Error(eInst?.message ?? "No se pudo registrar la instalación.");
  const installationId = (inst as { id: string }).id;

  try {
    // Todas las líneas quedan cubiertas: el reparto por direcciones y el
    // resto del CRM no ven unidades «por instalar».
    if (lineas.length > 0) {
      const { error } = await admin.from("installation_items").insert(
        lineas.map((l) => ({
          installation_id: installationId,
          company_id: p.companyId,
          product_id: l.product_id,
          quantity: l.quantity,
          display_order: l.display_order,
          notes: l.notes,
        })),
      );
      if (error) throw new Error(error.message);
    }

    // Cada equipo a su línea, con las condiciones de mantenimiento de la
    // línea (contratos «por máquina»).
    const condPorLinea = new Map<string, ReturnType<typeof condicionesDeLinea>>();
    for (const l of (await leerLineasMantContrato(admin, p.contractId)) ?? []) {
      condPorLinea.set(l.id, condicionesDeLinea(l));
    }
    for (const e of p.enlaces) {
      const cond = condPorLinea.get(e.contractItemId) ?? null;
      const { error } = await admin
        .from("customer_equipment")
        .update({
          installation_id: installationId,
          ...(cond ? columnasMaquina(e.contractItemId, cond) : { contract_item_id: e.contractItemId }),
        })
        .eq("company_id", p.companyId)
        .eq("id", e.equipmentId)
        .is("installation_id", null);
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    // Compensación: nada a medias.
    try {
      await soltarEquipos(admin, p.companyId, equipoIds);
      await admin
        .from("installations")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", installationId)
        .eq("company_id", p.companyId);
    } catch (e2) {
      console.error("[yaInstalado] compensación falló:", e2);
    }
    throw e;
  }

  try {
    await admin.from("events").insert({
      company_id: p.companyId,
      subject_type: "contract",
      subject_id: p.contractId,
      kind: "contract.equipo_ya_instalado",
      payload: { installation_id: installationId, equipos: equipoIds, instalado_el: dia },
      actor_user_id: p.actorUserId,
    });
  } catch {
    /* el evento es informativo */
  }
  return { ok: true, installationId };
}

/**
 * Deshace «ya instalado» en un contrato sin firmar: suelta los equipos y
 * borra (soft) la instalación registrada. También lo usa la cancelación del
 * contrato antes de firmar. Devuelve cuántas instalaciones deshizo.
 */
export async function deshacerEquipoYaInstalado(
  admin: Admin,
  p: { companyId: string; contractId: string; actorUserId: string | null },
): Promise<number> {
  const c = await leerContrato(admin, p.companyId, p.contractId);
  if (!c || !sinFirmar(c)) return 0;
  const ya = (await instalacionesVivas(admin, p.companyId, p.contractId)).filter(esYaInstalado);
  if (ya.length === 0) return 0;
  const instIds = ya.map((i) => i.id);
  const { data: eqs, error } = await admin
    .from("customer_equipment")
    .select("id")
    .eq("company_id", p.companyId)
    .in("installation_id", instIds);
  if (error) throw new Error(error.message);
  await soltarEquipos(
    admin,
    p.companyId,
    ((eqs ?? []) as Array<{ id: string }>).map((e) => e.id),
  );
  const { error: eDel } = await admin
    .from("installations")
    .update({ deleted_at: new Date().toISOString() })
    .eq("company_id", p.companyId)
    .in("id", instIds);
  if (eDel) throw new Error(eDel.message);
  try {
    await admin.from("events").insert({
      company_id: p.companyId,
      subject_type: "contract",
      subject_id: p.contractId,
      kind: "contract.equipo_ya_instalado_deshecho",
      payload: { installation_ids: instIds },
      actor_user_id: p.actorUserId,
    });
  } catch {
    /* informativo */
  }
  return instIds.length;
}
