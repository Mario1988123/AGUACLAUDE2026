import Link from "next/link";
import {
  Wrench,
  Package,
  MapPin,
  ShieldCheck,
  ShieldAlert,
  Clock,
} from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { RelocateEquipmentButton } from "./relocate-button";
import { OfferMaintenanceContractButton } from "./offer-maintenance-contract-button";
import { EquipmentModalityButton } from "./modality-button";
import { RemoveEquipmentButton } from "./remove-equipment-button";
import { TransferEquipmentButton } from "./transfer-equipment-button";
import type { CustomerEquipmentRow } from "./equipment-actions";
import type { MaintenancePlan } from "@/modules/maintenance-plans/actions";
import { ChipModeloEquipo } from "@/modules/equipos-modelo/chip-modelo";
import { BotonModeloEquipoFicha } from "@/modules/equipos-modelo/boton-identificar";
import type { DatosHojaIdentificar } from "@/modules/equipos-modelo/datos";
import { ChipMantIncluido } from "@/modules/mant-incluido/chip-mant";
import { HojaMantIncluido } from "@/modules/mant-incluido/hoja-mant-incluido";
import { etiquetaParteDelPack } from "@/shared/lib/packs/complemento";
import { tipoEfectivoProducto } from "@/modules/equipos-modelo/logica";
import { BotonSustituirParte } from "./boton-sustituir-parte";
import { BotonVisitaExtra } from "@/modules/mant-por-maquina/boton-visita-extra";
import { textoCondiciones } from "@/modules/mant-por-maquina/logica";

/** Modelos del mismo tipo que la parte que se sustituye (y el actual). */
function opcionesSustitucion(
  datos: DatosHojaIdentificar,
  tipo: string | null,
  actual: string | null,
): Array<{ id: string; name: string }> {
  const cat = { productos: datos.productos, tipoCategoria: datos.tipoCategoria };
  return datos.productos
    .filter(
      (p) =>
        p.id === actual || (p.is_active && (!tipo || tipoEfectivoProducto(p.id, cat) === tipo)),
    )
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

function fmtDate(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("es-ES");
}

function isWarrantyActive(until: string | null): boolean {
  if (!until) return false;
  return new Date(until).getTime() > Date.now();
}

interface AddressOption {
  id: string;
  label: string;
}

export function CustomerEquipmentList({
  equipment,
  customerId,
  addresses = [],
  canRelocate = false,
  canTransfer = false,
  canEditModality = false,
  canRemove = false,
  equipmentsWithActiveContract,
  maintenancePlans = [],
  hojaModelo = null,
  puedeIdentificar = false,
  puedeCorregir = false,
  puedeSustituir = false,
  puedeVisitaExtra = false,
}: {
  equipment: CustomerEquipmentRow[];
  customerId?: string;
  addresses?: AddressOption[];
  canRelocate?: boolean;
  /** Si puede traspasar un equipo a otro cliente. Solo admin de empresa. */
  canTransfer?: boolean;
  /** Si puede editar la modalidad (venta/alquiler/renting) del equipo. */
  canEditModality?: boolean;
  /** Si puede dar de baja equipos (sobre todo externos). Admin/director. */
  canRemove?: boolean;
  /** Set de equipment_ids que ya tienen contrato de mantenimiento activo.
   *  Si está, ocultamos el botón "Ofrecer contrato" en esos equipos. */
  equipmentsWithActiveContract?: Set<string>;
  /** Planes de mantenimiento disponibles para ofrecer. */
  maintenancePlans?: MaintenancePlan[];
  /** Datos de la hoja «Identificar» (null = migración sin aplicar). */
  hojaModelo?: DatosHojaIdentificar | null;
  /** Oficina: identificar equipos pendientes (admin / dir. técnico). */
  puedeIdentificar?: boolean;
  /** Admin: corregir un modelo ya identificado, con motivo. */
  puedeCorregir?: boolean;
  /** Admin / dir. técnico: sustituir una parte de un pack con complemento. */
  puedeSustituir?: boolean;
  /** Oficina: dar de alta una visita extra (preventivo / correctivo) por máquina. */
  puedeVisitaExtra?: boolean;
}) {
  if (equipment.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Sin equipos registrados. Aparecerán automáticamente al completar instalaciones.
        </p>
        {hojaModelo && puedeIdentificar && customerId && (
          <BotonModeloEquipoFicha
            modo="oficina"
            datos={hojaModelo}
            customerId={customerId}
            equipoId={null}
          />
        )}
      </div>
    );
  }
  // Orden de pack: cada equipo PRINCIPAL seguido de sus EXTRAS (indentados). Los
  // extras huérfanos (cuyo principal no está en la lista) se muestran normales.
  const byId = new Set(equipment.map((e) => e.id));
  const childrenByParent = new Map<string, CustomerEquipmentRow[]>();
  for (const e of equipment) {
    if (e.parent_equipment_id && byId.has(e.parent_equipment_id)) {
      const arr = childrenByParent.get(e.parent_equipment_id) ?? [];
      arr.push(e);
      childrenByParent.set(e.parent_equipment_id, arr);
    }
  }
  const ordered: Array<{ e: CustomerEquipmentRow; isExtra: boolean }> = [];
  for (const e of equipment) {
    if (e.parent_equipment_id && byId.has(e.parent_equipment_id)) continue; // bajo su principal
    ordered.push({ e, isExtra: false });
    for (const child of childrenByParent.get(e.id) ?? []) {
      ordered.push({ e: child, isExtra: true });
    }
  }

  return (
    <ul className="space-y-2">
      {ordered.map(({ e, isExtra }) => {
        const sinModelo = !e.product_id && !e.external_model_name && !!e.modelo?.pendiente;
        const name =
          e.product_name ?? e.external_model_name ?? (sinModelo ? "Equipo sin identificar" : "Equipo");
        const isOurs = !!e.product_name;
        const warrantyActive = isWarrantyActive(e.warranty_until);
        // Pack con complemento (Horeca + ósmosis/UF): las dos partes se pueden
        // sustituir por separado; el mantenimiento solo va en la que lo lleva.
        const esComplemento = isExtra && e.pack_role === "complemento";
        const enPackComplemento =
          esComplemento ||
          (childrenByParent.get(e.id) ?? []).some((h) => h.pack_role === "complemento");
        const sinMantPropio = e.modelo?.tipo === "horeca";
        return (
          <li
            key={e.id}
            className={`rounded-xl border border-border bg-card p-3 transition-colors hover:bg-muted/50${
              isExtra
                ? esComplemento
                  ? " ml-4 border-l-4 border-l-violet-300 sm:ml-8"
                  : " ml-4 border-l-4 border-l-sky-300 sm:ml-8"
                : ""
            }`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Package className="h-4 w-4 text-primary" />
                  <span className="min-w-0 break-words font-semibold">{name}</span>
                  {isOurs ? (
                    <Badge variant="success">Propio</Badge>
                  ) : sinModelo ? null : (
                    <Badge variant="secondary">Externo</Badge>
                  )}
                  {isExtra && <Badge variant="outline">{etiquetaParteDelPack(e.pack_role)}</Badge>}
                  {!e.is_active && <Badge variant="destructive">Baja</Badge>}
                </div>
                {e.modelo && (
                  <ChipModeloEquipo
                    etiqueta={e.modelo.etiqueta}
                    pendiente={e.modelo.pendiente}
                    tipo={e.modelo.tipo}
                  />
                )}
                {sinMantPropio && enPackComplemento && (
                  <p className="text-xs text-muted-foreground">
                    Sin mantenimiento propio: lo lleva el equipo que da el agua.
                  </p>
                )}
                {!sinMantPropio && e.mant && (e.mant.texto || (canEditModality && e.is_active)) && (
                  <div
                    id={`mant-${e.id}`}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <ChipMantIncluido mant={e.mant} />
                    {canEditModality && e.is_active && (
                      <HojaMantIncluido equipoId={e.id} equipoNombre={name} mant={e.mant} />
                    )}
                  </div>
                )}
                {!sinMantPropio && e.mant_maquina && (
                  <p className="flex items-start gap-1 text-xs font-medium text-foreground/80">
                    <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span>{textoCondiciones(e.mant_maquina)}</span>
                  </p>
                )}
                {e.serial_number && (
                  <div className="text-xs text-muted-foreground">S/N: {e.serial_number}</div>
                )}
                {e.address_label && (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <MapPin className="h-3 w-3" />
                    {e.address_label}
                  </div>
                )}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>Instalado: {fmtDate(e.installed_at)}</span>
                  {e.last_maintenance_at && (
                    <span className="inline-flex items-center gap-1">
                      <Wrench className="h-3 w-3" />
                      Último mant.: {fmtDate(e.last_maintenance_at)}
                    </span>
                  )}
                  {(() => {
                    if (!e.next_maintenance_at) return null;
                    const d = new Date(e.next_maintenance_at);
                    const days = Math.ceil(
                      (d.getTime() - Date.now()) / 86400_000,
                    );
                    const overdue = days < 0;
                    const soon = !overdue && days <= 7;
                    return (
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold ${
                          overdue
                            ? "bg-rose-100 text-rose-800"
                            : soon
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-50 text-emerald-800"
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        Próximo:{" "}
                        {overdue
                          ? `vencido hace ${Math.abs(days)} día${Math.abs(days) === 1 ? "" : "s"}`
                          : days === 0
                            ? "hoy"
                            : `en ${days} día${days === 1 ? "" : "s"}`}
                        <span className="font-normal opacity-75">
                          · {fmtDate(e.next_maintenance_at)}
                        </span>
                      </span>
                    );
                  })()}
                  {e.warranty_until && (
                    <span
                      className={`inline-flex items-center gap-1 ${warrantyActive ? "text-success" : "text-destructive"}`}
                    >
                      {warrantyActive ? (
                        <ShieldCheck className="h-3 w-3" />
                      ) : (
                        <ShieldAlert className="h-3 w-3" />
                      )}
                      Garantía: {fmtDate(e.warranty_until)}
                    </span>
                  )}
                  {canEditModality ? (
                    <EquipmentModalityButton
                      equipmentId={e.id}
                      current={{
                        type: e.acquisition_type,
                        amount_cents: e.acquisition_amount_cents,
                        started_at: e.acquisition_started_at,
                      }}
                    />
                  ) : e.acquisition_type ? (
                    <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 font-semibold text-violet-800">
                      {e.acquisition_type === "cash"
                        ? "Venta"
                        : e.acquisition_type === "rental"
                          ? "Alquiler"
                          : e.acquisition_type === "installed"
                            ? "Equipo instalado"
                            : "Renting"}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-row flex-wrap items-center gap-2 sm:shrink-0 sm:flex-col sm:items-end">
                {hojaModelo && customerId && e.is_active && e.modelo?.pendiente && puedeIdentificar && (
                  <BotonModeloEquipoFicha
                    modo="oficina"
                    datos={hojaModelo}
                    customerId={customerId}
                    equipoId={e.id}
                    tipoInicial={e.modelo.tipo}
                  />
                )}
                {hojaModelo && customerId && e.modelo && !e.modelo.pendiente && puedeCorregir && (
                  <BotonModeloEquipoFicha
                    modo="corregir"
                    datos={hojaModelo}
                    customerId={customerId}
                    equipoId={e.id}
                    tipoInicial={e.modelo.tipo}
                  />
                )}
                {/* Pack con complemento: una parte averiada se sustituye por un
                    equipo nuevo sin deshacer el pack (no es «Corregir modelo»). */}
                {hojaModelo && customerId && enPackComplemento && e.is_active && puedeSustituir && (
                  <BotonSustituirParte
                    equipoId={e.id}
                    nombre={name}
                    productIdActual={e.product_id}
                    opciones={opcionesSustitucion(hojaModelo, e.modelo?.tipo ?? null, e.product_id)}
                  />
                )}
                {puedeVisitaExtra && customerId && e.is_active && !sinMantPropio && (
                  <BotonVisitaExtra customerId={customerId} equipoId={e.id} equipoNombre={name} />
                )}
                {e.installation_id && (
                  <Link
                    href={`/instalaciones/${e.installation_id}`}
                    className="text-xs text-primary hover:underline"
                  >
                    Ver instalación →
                  </Link>
                )}
                {canRelocate && e.is_active && customerId && isOurs && (
                  <RelocateEquipmentButton
                    customerId={customerId}
                    equipmentId={e.id}
                    equipmentName={name}
                    currentAddressId={e.address_id}
                    addresses={addresses}
                  />
                )}
                {/* Traspasar a otro cliente: el equipo se queda donde está y
                    se arrastra todo lo que cuelga de él (contrato incluido).
                    Solo admin de empresa. */}
                {canTransfer && e.is_active && customerId && (
                  <TransferEquipmentButton
                    equipmentId={e.id}
                    customerId={customerId}
                    equipmentName={name}
                    hasChildren={(childrenByParent.get(e.id)?.length ?? 0) > 0}
                  />
                )}
                {/* Botón "Ofrecer contrato de mantenimiento" — solo si el
                    equipo está activo, no tiene contrato vigente y hay
                    planes configurados. La regla 2026-05-25 es que el
                    contrato es POR EQUIPO, no por cliente. */}
                {e.is_active &&
                  customerId &&
                  !sinMantPropio &&
                  maintenancePlans.length > 0 &&
                  !equipmentsWithActiveContract?.has(e.id) && (
                    <OfferMaintenanceContractButton
                      customerId={customerId}
                      equipmentId={e.id}
                      equipmentName={name}
                      plans={maintenancePlans}
                    />
                  )}
                {/* Dar de baja: solo equipos EXTERNOS activos (no son nuestros,
                    el cliente se los queda → no van a stock). Los nuestros se
                    retiran por el flujo de desinstalación/baja de cliente. */}
                {canRemove && e.is_active && customerId && !isOurs && (
                  <RemoveEquipmentButton
                    equipmentId={e.id}
                    customerId={customerId}
                    equipmentName={name}
                  />
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
