"use client";

import { useMemo, useState, useTransition } from "react";
import { Plus, Trash2, AlertTriangle } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { MoneyInput } from "@/shared/components/money-input";
import { notify } from "@/shared/hooks/use-toast";
import { createProposalSafeAction, updateProposalSafeAction } from "./actions";
import { PERIODICITY_OPTIONS, PLAN_TYPE_LABEL } from "./schemas";
import type { ProductForProposal } from "@/modules/products/actions";
import { BuscadorProducto } from "@/modules/products/buscador-producto";
import {
  cuotaRentingParaDuracion,
  duracionAlquilerAlPrimerEquipo,
  emptyItem,
  PERMANENCIA_ALQUILER_DEFECTO,
  permanenciaDeAlquiler,
} from "./linea-por-defecto";
import {
  sonComplementarios,
  textoOfertaComplemento,
  tipoSinMantenimiento,
  type PackRole,
} from "@/shared/lib/packs/complemento";

type PlanType = "cash" | "rental" | "renting";

interface PartyOption {
  id: string;
  name: string;
  /** party_kind/is_autonomo se usan para elegir precio individual vs business. */
  party_kind?: "individual" | "company" | null;
  is_autonomo?: boolean | null;
}

interface Props {
  customers: PartyOption[];
  leads?: PartyOption[];
  products: ProductForProposal[];
  defaultCustomerId?: string;
  defaultLeadId?: string;
  /**
   * Si true, al guardar se acepta la propuesta y se crea contrato
   * en el mismo paso (Escenario B - cliente acepta de palabra).
   */
  directMode?: boolean;
  /** Si está presente, modo edición: se actualiza la propuesta en vez de crear. */
  editId?: string;
  /**
   * Días por defecto de validez configurados en /configuracion/propuestas.
   * Si no llega, se usa 15 como fallback (comportamiento anterior).
   */
  defaultValidityDays?: number;
  /** Datos iniciales en modo edición. */
  initial?: {
    customer_id: string | null;
    lead_id: string | null;
    chosen_plan_type: PlanType;
    chosen_duration_months: number | null;
    validity_until: string | null;
    notes: string | null;
    items: ItemRow[];
  };
}

interface ItemRow {
  product_id: string;
  quantity: number;
  /** Cuota o precio total (cash=total, rental/renting=mensual). Céntimos. */
  unit_price_cents: number;
  installation_included: boolean;
  installation_price_cents: number | null;
  maintenance_included: boolean;
  maintenance_until_date: string | null;
  /** Incluido sin fecha de fin: solo en alquiler (2026-12-18). */
  maintenance_indefinido?: boolean;
  maintenance_price_cents: number | null;
  maintenance_periodicity_months: number | null;
  deposit_cents: number | null;
  charge_first_payment_now: boolean;
  /**
   * Pack: índice (dentro de este mismo array) del equipo principal del que
   * esta línea es un extra. null = línea suelta o el propio principal.
   * El backend lo traduce a `parent_item_id` tras insertar (linkItemsByParentIndex).
   */
  parent_index?: number | null;
  /**
   * Rol si cuelga de otra línea: extra (accesorio) o complemento (Horeca ↔
   * ósmosis/UF, precio incluido en el principal). Plan Horeca 2026-11-25.
   */
  pack_role?: PackRole | null;
}

/** Tipo de equipo efectivo del producto (fuente | osmosis | horeca | null). */
function tipoDe(products: ProductForProposal[], productId: string): string | null {
  return products.find((p) => p.id === productId)?.complemento?.tipo ?? null;
}

/** Productos que pueden ir de complemento del producto indicado. */
function complementosDe(
  products: ProductForProposal[],
  productId: string,
): ProductForProposal[] {
  const base = products.find((p) => p.id === productId)?.complemento;
  if (!base) return [];
  return products.filter((p) => sonComplementarios(base, p.complemento));
}

/** El Horeca no lleva mantenimiento propio: lo lleva su ósmosis/UF. */
function sinMantenimiento(item: ItemRow): ItemRow {
  return {
    ...item,
    maintenance_included: false,
    maintenance_until_date: null,
    maintenance_indefinido: false,
    maintenance_price_cents: null,
    maintenance_periodicity_months: null,
  };
}

function eur(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function ProposalCreateForm({
  customers,
  leads = [],
  products,
  defaultCustomerId,
  defaultLeadId,
  directMode = false,
  editId,
  defaultValidityDays = 15,
  initial,
}: Props) {
  const isEdit = !!editId;
  const [customerId, setCustomerId] = useState(initial?.customer_id ?? defaultCustomerId ?? "");
  /**
   * Resuelve el destinatario actual (customer o lead) a partir de los
   * arrays que llegan por props. Sirve para `pickPrice` (individual vs
   * business) y para la etiqueta "IVA incluido / Base + IVA".
   */
  const leadIdEffective = defaultLeadId ?? initial?.lead_id ?? null;
  const destinatario: PartyOption | null = customerId
    ? customers.find((c) => c.id === customerId) ?? null
    : leadIdEffective
      ? leads.find((l) => l.id === leadIdEffective) ?? null
      : null;
  const [validityUntil, setValidityUntil] = useState(() => {
    if (initial?.validity_until) return initial.validity_until;
    // Por defecto: hoy + N días según /configuracion/propuestas.
    const d = new Date();
    d.setDate(d.getDate() + defaultValidityDays);
    return d.toISOString().slice(0, 10);
  });
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [planType, setPlanType] = useState<PlanType>(initial?.chosen_plan_type ?? "cash");
  const [duration, setDuration] = useState<number | null>(
    initial?.chosen_duration_months ?? 48,
  );
  const [items, setItems] = useState<ItemRow[]>(initial?.items ?? []);
  const [pending, startTransition] = useTransition();

  // Nota: la financiera NO se elige en la propuesta. La elige el admin
  // sobre el contrato firmado, después de pasar la solicitud a varias
  // financieras y recibir la aceptación. El comercial solo trabaja con la
  // cuota fija del producto. Por eso el form de propuesta no toca
  // financier_id / financier_payment_cents / coef — quedan null hasta
  // que admin los asigne desde /contratos/[id].

  const availableProducts = useMemo(
    () =>
      products.filter((p) =>
        p.plans.some((pl) => {
          if (pl.plan_type !== planType) return false;
          if (planType === "renting" && duration) return pl.duration_months === duration;
          return true;
        }),
      ),
    [products, planType, duration],
  );

  const rentingDurations = useMemo(() => {
    if (planType !== "renting") return [];
    const all = new Set<number>();
    products.forEach((p) =>
      p.plans
        .filter((pl) => pl.plan_type === "renting" && pl.duration_months)
        .forEach((pl) => all.add(pl.duration_months!)),
    );
    return Array.from(all).sort((a, b) => a - b);
  }, [products, planType]);

  function addItem() {
    if (availableProducts.length === 0) {
      notify.warning(`No hay productos con plan ${PLAN_TYPE_LABEL[planType]} configurado`);
      return;
    }
    // La línea nace SIN producto (2026-12-18): antes se rellenaba sola con el
    // primero de la lista y en alquiler acababa en la propuesta un equipo que
    // nadie había elegido. La permanencia del alquiler (I5) se ajusta al
    // elegir el equipo (updateItem).
    setItems((prev) => [...prev, emptyItem("", planType, [], duration, destinatario)]);
  }

  function updateItem(idx: number, patch: Partial<ItemRow>) {
    // Alquiler (I5): al elegir el equipo de la única línea, la permanencia de
    // su tarifa si la duración sigue en la de por defecto.
    let dur = duration;
    if (patch.product_id && planType === "rental" && items.length === 1 && idx === 0) {
      const prodElegido = products.find((p) => p.id === patch.product_id);
      if (prodElegido) {
        const base = duration === permanenciaDeAlquiler(products.find((p) => p.id === items[0]?.product_id)?.plans ?? [])
          ? PERMANENCIA_ALQUILER_DEFECTO
          : duration;
        dur = duracionAlquilerAlPrimerEquipo(base, prodElegido.plans);
        if (dur !== duration) setDuration(dur);
      }
    }
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next = { ...it, ...patch };
        if (patch.product_id) {
          const prod = products.find((p) => p.id === patch.product_id);
          if (prod) {
            const fresh = emptyItem(
              patch.product_id,
              planType,
              prod.plans,
              dur,
              destinatario,
            );
            // parent_index y el rol sobreviven al cambio de producto: cambiar
            // el artículo de un extra no lo saca del pack.
            const merged: ItemRow = {
              ...next,
              ...fresh,
              quantity: next.quantity,
              parent_index: next.parent_index ?? null,
              pack_role: next.pack_role ?? null,
            };
            if (merged.pack_role === "complemento") merged.unit_price_cents = 0;
            return tipoSinMantenimiento(tipoDe(products, patch.product_id))
              ? sinMantenimiento(merged)
              : merged;
          }
        }
        // Pasar a complemento = precio incluido en el principal.
        if (patch.pack_role === "complemento") next.unit_price_cents = 0;
        return next;
      }).map((it, _i, arr) => {
        // Si cambia el producto del principal, sus complementos que ya no son
        // compatibles pasan a extra con su precio de tarifa.
        if (!patch.product_id || it.parent_index !== idx || it.pack_role !== "complemento") {
          return it;
        }
        const principal = products.find((p) => p.id === arr[idx]?.product_id);
        const hijo = products.find((p) => p.id === it.product_id);
        if (sonComplementarios(principal?.complemento, hijo?.complemento)) return it;
        const tarifa = hijo
          ? emptyItem(hijo.id, planType, hijo.plans, duration, destinatario).unit_price_cents
          : it.unit_price_cents;
        return { ...it, pack_role: "extra" as const, unit_price_cents: tarifa };
      }),
    );
  }

  /**
   * Añade el equipo complementario de la línea `idx` (Horeca → ósmosis/UF u
   * ósmosis/UF → Horeca). Va incluido en el precio del principal: cuota 0.
   */
  function addComplemento(idx: number) {
    const principal = items[idx];
    if (!principal) return;
    const opciones = complementosDe(products, principal.product_id);
    const first = opciones[0];
    if (!first) return;
    const base = emptyItem(first.id, planType, first.plans, duration, destinatario);
    const linea: ItemRow = {
      ...base,
      unit_price_cents: 0,
      parent_index: idx,
      pack_role: "complemento",
    };
    setItems((prev) => [
      ...prev,
      tipoSinMantenimiento(tipoDe(products, first.id)) ? sinMantenimiento(linea) : linea,
    ]);
  }

  function removeItem(idx: number) {
    setItems((prev) =>
      prev
        .filter((_, i) => i !== idx)
        // Los vínculos de pack van por índice: al quitar una línea hay que
        // recolocarlos o el extra acabaría colgando de otro producto.
        .map((it) => {
          const p = it.parent_index;
          if (p == null) return it;
          if (p === idx) return { ...it, parent_index: null, pack_role: null }; // se fue su principal
          return p > idx ? { ...it, parent_index: p - 1 } : it;
        }),
    );
  }

  function changePlan(newPlan: PlanType) {
    setPlanType(newPlan);
    setItems([]);
    if (newPlan === "rental" && !duration) setDuration(48);
    if (newPlan === "cash") setDuration(null);
  }

  /**
   * Al cambiar la duración del renting, recalculamos la cuota mensual de
   * cada item para que coincida con el precio asignado a esa duración en
   * el plan del producto (cada producto puede tener tarifas distintas por
   * duración: ej. 29,90 €/mes a 48 meses vs 39,90 €/mes a 12 meses).
   * Si el producto no tiene precio para la nueva duración, se mantiene
   * el actual (no machacamos un precio manual con 0).
   */
  function changeDuration(newDuration: number) {
    setDuration(newDuration);
    if (planType !== "renting") return;
    setItems((prev) =>
      prev.map((it) => {
        // El complemento va incluido: no tiene cuota propia.
        if (it.pack_role === "complemento") return it;
        const prod = products.find((p) => p.id === it.product_id);
        if (!prod) return it;
        return {
          ...it,
          unit_price_cents: cuotaRentingParaDuracion(prod.plans, newDuration, destinatario, it.unit_price_cents),
        };
      }),
    );
  }

  const approvalNeeded = items.some((it) => {
    if (it.pack_role === "complemento") return false;
    const prod = products.find((p) => p.id === it.product_id);
    if (!prod) return false;
    const plan = prod.plans.find((pl) => {
      if (pl.plan_type !== planType) return false;
      if (planType === "renting" && duration) return pl.duration_months === duration;
      return true;
    });
    return plan?.min_authorized_cents != null && it.unit_price_cents < plan.min_authorized_cents;
  });

  function submit() {
    if (!customerId && !defaultLeadId) {
      notify.warning("Selecciona destinatario");
      return;
    }
    if (items.length === 0) {
      notify.warning("Añade al menos un producto");
      return;
    }
    const sinProducto = items.findIndex((it) => !it.product_id);
    if (sinProducto >= 0) {
      notify.warning(`Elige el producto de la línea ${sinProducto + 1}`, "O quítala si no la necesitas.");
      return;
    }
    for (const it of items) {
      if (tipoSinMantenimiento(tipoDe(products, it.product_id))) continue;
      if (
        !it.maintenance_included &&
        ((it.maintenance_price_cents ?? 0) < 0 || !it.maintenance_periodicity_months)
      ) {
        notify.warning("Precio + periodicidad de mantenimiento obligatorios cuando no incluido");
        return;
      }
    }
    startTransition(async () => {
      try {
        const payload = {
          customer_id: customerId || undefined,
          lead_id: defaultLeadId ?? initial?.lead_id ?? undefined,
          chosen_plan_type: planType,
          chosen_duration_months: planType === "cash" ? null : duration,
          validity_until: validityUntil || undefined,
          notes,
          items: items.map((it) =>
            tipoSinMantenimiento(tipoDe(products, it.product_id)) ? sinMantenimiento(it) : it,
          ),
          auto_accept: directMode,
          // La financiera (financier_id, payment, coef, residual, reserva)
          // la asigna admin sobre el contrato firmado, NO el comercial.
          financier_id: null,
          financier_payment_cents: null,
          financier_term_months: null,
          financier_coefficient: null,
          financier_residual_cents: null,
          financier_reserve_cents: null,
        };
        // Variantes Safe: devuelven el error como dato. Con las acciones que
        // lanzan, en producción Next ocultaba el mensaje y aquí llegaba un
        // genérico (auditoría 2026-10-01 I7). El éxito sigue redirigiendo.
        const r =
          isEdit && editId
            ? await updateProposalSafeAction(editId, payload)
            : await createProposalSafeAction(payload);
        if (!r.ok) {
          notify.error("No se pudo guardar la propuesta", r.error);
          return;
        }
      } catch (err) {
        if (err && typeof err === "object" && "digest" in err) {
          const d = String((err as { digest?: unknown }).digest);
          if (d.startsWith("NEXT_REDIRECT")) throw err;
        }
        notify.error("Error", err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <div className="space-y-6 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="space-y-2">
        <Label>{defaultLeadId ? "Lead" : "Cliente *"}</Label>
        {defaultLeadId ? (
          <div className="flex h-12 w-full items-center rounded-xl border border-input bg-muted/30 px-3 font-semibold">
            {leads.find((l) => l.id === defaultLeadId)?.name ?? "Lead"}
          </div>
        ) : (
          <select
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            className="h-12 w-full rounded-xl border border-input bg-background px-3 text-base"
          >
            <option value="">Selecciona un cliente</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="space-y-2">
        <Label>Plan de pago de la propuesta *</Label>
        <div className="flex gap-2">
          {(["cash", "rental", "renting"] as PlanType[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => changePlan(p)}
              className={`flex-1 rounded-xl border-2 p-4 text-center font-bold transition-all ${
                planType === p
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted/30"
              }`}
            >
              {PLAN_TYPE_LABEL[p]}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Toda la propuesta usa un único plan. Si quieres ofrecer dos opciones (alquiler y
          contado), crea dos propuestas separadas y el cliente elige una.
        </p>
      </div>

      {planType === "rental" && (
        <div className="space-y-2">
          <Label>Permanencia (meses) *</Label>
          <Input
            type="number"
            min={1}
            value={duration ?? 48}
            onChange={(e) => changeDuration(Number(e.target.value) || 48)}
            className="max-w-[200px]"
          />
          <p className="text-xs text-muted-foreground">Por defecto, la permanencia de la tarifa del equipo (48 meses si no trae), modificable.</p>
        </div>
      )}

      {planType === "renting" && (
        <div className="space-y-2">
          <Label>Duración renting *</Label>
          <div className="flex flex-wrap gap-2">
            {rentingDurations.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Ningún producto tiene plan de renting configurado.
              </p>
            ) : (
              rentingDurations.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => changeDuration(m)}
                  className={`rounded-xl border-2 px-4 py-2 font-bold ${
                    duration === m
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border hover:bg-muted/30"
                  }`}
                >
                  {m} meses
                </button>
              ))
            )}
          </div>
        </div>
      )}

      <fieldset className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>Productos</Label>
          <Button type="button" variant="outline" size="sm" onClick={addItem}>
            <Plus className="h-4 w-4" /> Añadir producto
          </Button>
        </div>

        {items.length === 0 && (
          <div className="rounded-xl border border-dashed bg-muted/30 p-6 text-center text-sm text-muted-foreground">
            Sin productos. Pulsa &laquo;Añadir producto&raquo; para empezar.
          </div>
        )}

        {items.map((it, idx) => (
          <ItemEditor
            key={idx}
            item={it}
            availableProducts={availableProducts}
            allProducts={products}
            planType={planType}
            duration={duration}
            // Solo un principal puede ser padre: ni uno mismo, ni otro extra,
            // ni una línea que ya tenga extras colgando (el modelo admite un
            // nivel; packs dentro de packs no).
            parentOptions={
              items.some((x) => x.parent_index === idx)
                ? []
                : items
                    .map((other, i) => ({ other, i }))
                    .filter(({ other, i }) => i !== idx && other.parent_index == null)
                    .map(({ other, i }) => ({
                      index: i,
                      label:
                        products.find((p) => p.id === other.product_id)?.name ??
                        `Línea ${i + 1}`,
                      // ¿Puede esta línea ser su equipo complementario?
                      complementable: sonComplementarios(
                        products.find((p) => p.id === other.product_id)?.complemento,
                        products.find((p) => p.id === it.product_id)?.complemento,
                      ),
                    }))
            }
            parentLabel={
              it.parent_index != null
                ? products.find((p) => p.id === items[it.parent_index!]?.product_id)?.name ?? null
                : null
            }
            complementProducts={
              it.pack_role === "complemento" && it.parent_index != null
                ? complementosDe(products, items[it.parent_index]?.product_id ?? "")
                : null
            }
            // Ofrecer el complemento en un principal que aún no lo tiene.
            offerComplement={
              it.parent_index == null &&
              !items.some((x) => x.parent_index === idx && x.pack_role === "complemento") &&
              complementosDe(products, it.product_id).length > 0
                ? textoOfertaComplemento(tipoDe(products, it.product_id))
                : null
            }
            onAddComplement={() => addComplemento(idx)}
            noMaintenance={tipoSinMantenimiento(tipoDe(products, it.product_id))}
            onChange={(patch) => updateItem(idx, patch)}
            onRemove={() => removeItem(idx)}
          />
        ))}
      </fieldset>

      {approvalNeeded && (
        <div className="flex items-start gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span>
            Alguna cuota está por debajo del mínimo autorizado. Al guardar, la propuesta quedará{" "}
            <strong>pendiente de aprobación</strong> de admin/director.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* "Validez hasta" sólo tiene sentido en propuesta formal —
            indica hasta cuándo el cliente puede aceptarla. En modo
            contrato directo NO se muestra: la aceptación es inmediata. */}
        {!directMode && (
          <div className="space-y-2">
            <Label>Validez hasta</Label>
            <Input
              type="date"
              value={validityUntil}
              onChange={(e) => setValidityUntil(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              Hasta cuándo el cliente puede aceptar la propuesta. Pasada
              esta fecha, la propuesta caduca automáticamente.
            </p>
          </div>
        )}
        <div className={`space-y-2 ${directMode ? "sm:col-span-2" : "sm:col-span-2"}`}>
          <Label>Notas (opcional)</Label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full rounded-xl border border-border bg-card p-3 text-base md:text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button onClick={submit} disabled={pending} variant="success" size="lg">
          {pending
            ? isEdit
              ? "Guardando…"
              : "Creando…"
            : isEdit
              ? "Guardar cambios"
              : "Crear propuesta"}
        </Button>
      </div>
    </div>
  );
}

function ItemEditor({
  item,
  availableProducts,
  allProducts,
  planType,
  duration,
  parentOptions,
  parentLabel,
  complementProducts,
  offerComplement,
  onAddComplement,
  noMaintenance,
  onChange,
  onRemove,
}: {
  item: ItemRow;
  availableProducts: ProductForProposal[];
  allProducts: ProductForProposal[];
  planType: PlanType;
  duration: number | null;
  /** Líneas que pueden hacer de equipo principal de esta (packs). */
  parentOptions: Array<{ index: number; label: string; complementable: boolean }>;
  /** Nombre del principal del que cuelga (si cuelga). */
  parentLabel: string | null;
  /** Complemento: productos compatibles con su principal (null = no es complemento). */
  complementProducts: ProductForProposal[] | null;
  /** Texto del botón que ofrece el equipo complementario (null = no se ofrece). */
  offerComplement: string | null;
  onAddComplement: () => void;
  /** Tipo sin mantenimiento propio (Horeca). */
  noMaintenance: boolean;
  onChange: (patch: Partial<ItemRow>) => void;
  onRemove: () => void;
}) {
  const product = allProducts.find((p) => p.id === item.product_id);
  // «Indefinido» solo cuenta en alquiler (el servidor lo vuelve a filtrar).
  const indefinido = planType === "rental" && item.maintenance_indefinido === true;
  const plan = product?.plans.find((pl) => {
    if (pl.plan_type !== planType) return false;
    if (planType === "renting" && duration) return pl.duration_months === duration;
    return true;
  });
  const minAuth = plan?.min_authorized_cents ?? null;
  const belowMin = minAuth != null && item.unit_price_cents < minAuth;
  const cuotaLabel = planType === "cash" ? "Precio total (€)" : "Cuota mensual (€)";
  const isExtra = item.parent_index != null;
  const isComplement = isExtra && item.pack_role === "complemento";
  // Complemento: su lista es la de los compatibles con el principal (tengan o
  // no plan propio, porque va incluido). Si el actual no está, se conserva.
  const productOptions = complementProducts
    ? complementProducts.some((p) => p.id === item.product_id) || !product
      ? complementProducts
      : [product, ...complementProducts]
    : availableProducts;
  const valorPadre =
    item.parent_index == null
      ? ""
      : `${item.parent_index}:${item.pack_role === "complemento" ? "complemento" : "extra"}`;

  return (
    <div
      className={
        isComplement
          ? "ml-3 space-y-3 rounded-xl border border-l-4 border-l-violet-400 bg-violet-50/40 p-4 sm:ml-6"
          : isExtra
            ? "ml-3 space-y-3 rounded-xl border border-l-4 border-l-primary/40 bg-muted/20 p-4 sm:ml-6"
            : "space-y-3 rounded-xl border bg-background p-4"
      }
    >
      {isComplement && (
        <p className="text-xs font-bold uppercase tracking-wide text-violet-800">
          Equipo complementario
        </p>
      )}
      {parentOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Va dentro de:</span>
          <select
            className="h-9 min-w-0 max-w-full flex-1 rounded-lg border border-input bg-background px-2 text-base md:text-sm"
            value={valorPadre}
            onChange={(e) => {
              if (e.target.value === "") {
                onChange({ parent_index: null, pack_role: null });
                return;
              }
              const [i, rol] = e.target.value.split(":");
              onChange({
                parent_index: Number(i),
                pack_role: rol === "complemento" ? "complemento" : "extra",
              });
            }}
          >
            <option value="">— Equipo independiente —</option>
            {parentOptions.map((p) => (
              <option key={`${p.index}:extra`} value={`${p.index}:extra`}>
                Extra de: {p.label}
              </option>
            ))}
            {parentOptions
              .filter((p) => p.complementable)
              .map((p) => (
                <option key={`${p.index}:complemento`} value={`${p.index}:complemento`}>
                  Complemento de: {p.label}
                </option>
              ))}
          </select>
        </div>
      )}
      <div className="flex items-start gap-3">
        {complementProducts ? (
          // Complemento: lista corta (solo los compatibles con su principal).
          <select
            value={item.product_id}
            onChange={(e) => onChange({ product_id: e.target.value })}
            className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base"
          >
            {productOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          // C3 (2026-12-04): búsqueda en servidor en vez del desplegable con
          // el catálogo entero. Solo devuelve productos con plan de esta
          // modalidad (y duración en renting) y sin variantes, como la lista
          // de antes; el precio se pone igual que al elegir en el desplegable.
          <BuscadorProducto
            className="flex-1"
            valor={product ? { id: product.id, nombre: product.name } : null}
            filtros={{
              plan: { tipo: planType, duracion: planType === "renting" ? duration : null },
              sinVariantes: true,
            }}
            onElegir={(p) => {
              if (!availableProducts.some((x) => x.id === p.id)) {
                notify.warning(
                  "Ese producto no está en la lista de esta propuesta",
                  "Si lo acabas de crear o de tarifar, recarga la página.",
                );
                return;
              }
              onChange({ product_id: p.id });
            }}
          />
        )}
        <Button variant="ghost" size="icon" onClick={onRemove} type="button">
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label className="text-xs">Cantidad</Label>
          <Input
            type="number"
            min={1}
            value={item.quantity}
            onChange={(e) => onChange({ quantity: Number(e.target.value) || 1 })}
          />
        </div>
        {isComplement ? (
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">{cuotaLabel}</Label>
            <div className="flex min-h-11 items-center rounded-md border border-dashed border-violet-300 bg-card px-3 text-sm text-violet-900">
              Incluido en el precio{parentLabel ? ` de ${parentLabel}` : ""}
            </div>
          </div>
        ) : (
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">{cuotaLabel}</Label>
            <MoneyInput
              valueCents={item.unit_price_cents}
              onChangeCents={(c) => onChange({ unit_price_cents: c })}
              className={belowMin ? "border-amber-400 focus-visible:ring-amber-400" : ""}
            />
            {belowMin && (
              <p className="text-[10px] text-amber-700">
                Por debajo del mínimo autorizado ({eur(minAuth)}). Requerirá aprobación.
              </p>
            )}
          </div>
        )}
      </div>

      {offerComplement && (
        <Button
          type="button"
          variant="outline"
          onClick={onAddComplement}
          className="h-11 w-full justify-start whitespace-normal border-violet-300 text-left text-violet-900 hover:bg-violet-50"
        >
          <Plus className="h-4 w-4 shrink-0" />
          {offerComplement}
        </Button>
      )}

      <div className="rounded-lg border bg-muted/20 p-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={item.installation_included}
            onChange={(e) => onChange({ installation_included: e.target.checked })}
            className="h-4 w-4"
          />
          <span className="text-sm font-bold">Instalación incluida en la cuota / precio</span>
        </label>
        {!item.installation_included && (
          <div className="mt-2 space-y-1">
            <Label className="text-xs">Precio instalación aparte (€)</Label>
            <MoneyInput
              valueCents={item.installation_price_cents ?? 0}
              onChangeCents={(c) => onChange({ installation_price_cents: c })}
              className="max-w-[200px]"
            />
          </div>
        )}
      </div>

      {noMaintenance ? (
        <div className="rounded-lg border border-dashed bg-muted/20 p-3 text-sm text-muted-foreground">
          <span className="font-bold text-foreground">Sin mantenimiento propio.</span> El
          mantenimiento lo lleva el equipo que da el agua (ósmosis / UF).
        </div>
      ) : (
      <div className="rounded-lg border bg-muted/20 p-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={item.maintenance_included}
            onChange={(e) => {
              const enabling = e.target.checked;
              // Si activa mantenimiento incluido y no hay fecha, prerellenamos
              // con la duración del contrato (paso anterior). Editable luego.
              if (enabling && !item.maintenance_until_date && duration) {
                const d = new Date();
                d.setMonth(d.getMonth() + duration);
                onChange({
                  maintenance_included: true,
                  maintenance_until_date: d.toISOString().slice(0, 10),
                  maintenance_indefinido: planType === "rental",
                });
              } else {
                onChange({ maintenance_included: enabling });
              }
            }}
            className="h-4 w-4"
          />
          <span className="text-sm font-bold">Mantenimiento incluido</span>
        </label>
        {item.maintenance_included ? (
          <div className="mt-2 space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">Cubierto hasta fecha</Label>
              <div className="flex flex-wrap items-center gap-2">
                {[12, 24, 36, 48].map((m) => {
                  const isContractDuration = duration === m;
                  let isSelected = false;
                  if (item.maintenance_until_date && !indefinido) {
                    const target = new Date();
                    target.setMonth(target.getMonth() + m);
                    const current = new Date(item.maintenance_until_date);
                    const diffDays =
                      Math.abs(current.getTime() - target.getTime()) / (1000 * 60 * 60 * 24);
                    isSelected = diffDays < 5;
                  }
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        const d = new Date();
                        d.setMonth(d.getMonth() + m);
                        onChange({
                          maintenance_until_date: d.toISOString().slice(0, 10),
                          maintenance_indefinido: false,
                        });
                      }}
                      className={`rounded-lg border-2 px-3 py-1.5 text-xs font-bold transition ${
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card hover:border-primary/40"
                      }`}
                      title={
                        isContractDuration
                          ? `★ Coincide con duración del contrato (${m} meses)`
                          : `${m} meses desde hoy`
                      }
                    >
                      {m} meses{isContractDuration ? " ★" : ""}
                    </button>
                  );
                })}
                {/* Alquiler: «indefinido» = mientras dure el alquiler (2026-12-18). */}
                {planType === "rental" && (
                  <button
                    type="button"
                    aria-pressed={indefinido}
                    onClick={() => onChange({ maintenance_indefinido: !indefinido })}
                    className={`rounded-lg border-2 px-3 py-1.5 text-xs font-bold transition ${
                      indefinido
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card hover:border-primary/40"
                    }`}
                    title="Incluido mientras dure el alquiler, sin fecha de fin"
                  >
                    Indefinido
                  </button>
                )}
                {!indefinido && (
                  <Input
                    type="date"
                    value={item.maintenance_until_date ?? ""}
                    onChange={(e) =>
                      onChange({ maintenance_until_date: e.target.value || null, maintenance_indefinido: false })
                    }
                    className="max-w-[180px]"
                  />
                )}
              </div>
              <p className="text-[10px] text-muted-foreground">
                {indefinido ? (
                  "Incluido mientras dure el alquiler, sin fecha de fin."
                ) : (
                  <>
                    Pulsa un botón para calcular fecha rápida o edita a mano.{" "}
                    {duration ? `★ marca la duración del contrato (${duration} meses).` : null}
                  </>
                )}
              </p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Periodicidad (cada cuántos meses)</Label>
              <select
                value={item.maintenance_periodicity_months ?? 12}
                onChange={(e) =>
                  onChange({ maintenance_periodicity_months: Number(e.target.value) })
                }
                className="h-10 w-full max-w-[180px] rounded-md border border-input bg-background px-2 text-base md:text-sm"
              >
                {PERIODICITY_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    cada {m} meses
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-muted-foreground">
                Cuántos meses pasan entre un mantenimiento y el siguiente.
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Precio mantenimiento (€)</Label>
              <MoneyInput
                valueCents={item.maintenance_price_cents ?? 0}
                onChangeCents={(c) => onChange({ maintenance_price_cents: c })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Periodicidad (meses)</Label>
              <select
                value={item.maintenance_periodicity_months ?? 12}
                onChange={(e) =>
                  onChange({ maintenance_periodicity_months: Number(e.target.value) })
                }
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-base md:text-sm"
              >
                {PERIODICITY_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} meses
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
      )}

      {planType === "rental" && (
        <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
          <div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={item.deposit_cents != null}
                onChange={(e) =>
                  onChange({ deposit_cents: e.target.checked ? 0 : null })
                }
                className="h-4 w-4"
              />
              <span className="text-sm font-bold">Lleva fianza</span>
            </label>
            {item.deposit_cents != null && (
              <div className="mt-2 space-y-1">
                <Label className="text-xs">Importe fianza (€)</Label>
                <MoneyInput
                  valueCents={item.deposit_cents}
                  onChangeCents={(c) => onChange({ deposit_cents: c })}
                  className="max-w-[200px]"
                />
                <p className="text-[10px] text-muted-foreground">
                  Por producto. Al finalizar el contrato podrás devolverla
                  íntegra, parcial o retenerla como penalización.
                </p>
              </div>
            )}
          </div>
          <div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={item.charge_first_payment_now}
                onChange={(e) =>
                  onChange({ charge_first_payment_now: e.target.checked })
                }
                className="h-4 w-4"
              />
              <span className="text-sm font-bold">Cobrar 1ª cuota al firmar</span>
            </label>
            <p className="mt-1 text-[10px] text-muted-foreground">
              Si activo: el cliente paga {duration ? duration - 1 : "N-1"} cuotas
              restantes a partir del mes siguiente.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
