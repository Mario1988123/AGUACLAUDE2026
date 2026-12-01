"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Plus, Trash2, Save, MapPin } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { AddressForm } from "@/modules/addresses/address-form";
import { createFreeTrialSafeAction } from "./actions";
import { DisponibilidadEditor } from "./disponibilidad-editor";
import { validarDisponibilidad, type Disponibilidad } from "./disponibilidad";

interface ProductOption {
  id: string;
  name: string;
}
interface AddressOption {
  id: string;
  label: string;
}
interface InstallerOption {
  user_id: string;
  full_name: string;
}

interface DraftItem {
  product_id: string;
  quantity: string;
}

export function FreeTrialCreateForm({
  ownerKind,
  ownerId,
  ownerName,
  defaultDurationDays,
  defaultConditionsText,
  products,
  addresses,
  installers,
  puedeAsignarInstalador,
  productosSinMarcar,
}: {
  ownerKind: "customer" | "lead";
  ownerId: string;
  ownerName: string;
  defaultDurationDays: number;
  defaultConditionsText: string;
  products: ProductOption[];
  addresses: AddressOption[];
  installers: InstallerOption[];
  /** Solo admin / director técnico. El comercial no asigna instalador. */
  puedeAsignarInstalador: boolean;
  /** La empresa aún no ha marcado ningún producto para prueba: salen todos. */
  productosSinMarcar: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [items, setItems] = useState<DraftItem[]>([
    { product_id: "", quantity: "1" },
  ]);
  const [addressId, setAddressId] = useState(addresses[0]?.id ?? "");
  // Formulario de dirección inline: si el lead/cliente no tiene dirección
  // guardada, se añade aquí mismo (no hay que ir a la ficha y volver).
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [installerId, setInstallerId] = useState("");
  const [durationDays, setDurationDays] = useState(defaultDurationDays);
  const [conditions, setConditions] = useState(defaultConditionsText);
  const [notes, setNotes] = useState("");
  // La fecha de la instalación ya no se pone aquí (Mario 2026-11-26): la
  // fija quien agenda desde la ficha de la prueba.
  const [disponibilidad, setDisponibilidad] = useState<Disponibilidad | null>(null);

  // Cuando se recarga la lista de direcciones (p. ej. tras añadir una inline),
  // si la seleccionada ya no es válida, elegimos la primera disponible.
  useEffect(() => {
    if (addresses.length === 0) return;
    if (!addresses.some((a) => a.id === addressId)) {
      setAddressId(addresses[0]!.id);
    }
  }, [addresses, addressId]);

  function setItem(idx: number, patch: Partial<DraftItem>) {
    setItems((arr) => arr.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function addItem() {
    setItems((arr) => [...arr, { product_id: "", quantity: "1" }]);
  }
  function removeItem(idx: number) {
    setItems((arr) => arr.filter((_, i) => i !== idx));
  }

  // Estas comprobaciones están copiadas en el asistente AS
  // (src/modules/asistente/paso-prueba.ts, erroresPrueba, con su test de
  // paridad): si cambias una aquí, cámbiala allí.
  function submit() {
    const validItems = items
      .filter((it) => it.product_id && Number(it.quantity) > 0)
      .map((it) => {
        const p = products.find((x) => x.id === it.product_id)!;
        return {
          product_id: it.product_id,
          product_name_snapshot: p.name,
          quantity: Math.floor(Number(it.quantity)),
        };
      });
    if (validItems.length === 0) {
      notify.warning("Añade al menos un equipo");
      return;
    }
    if (!addressId) {
      notify.warning("Selecciona dirección de instalación");
      return;
    }
    if (durationDays <= 0) {
      notify.warning("Duración inválida");
      return;
    }
    // El comercial propone los días: el admin los ve al agendar y llama al
    // cliente con ellos (Mario 2026-11-26). Quien agenda puede saltarlo.
    if (!puedeAsignarInstalador && !disponibilidad) {
      notify.warning(
        "Indica qué días y a qué horas se le puede instalar",
        "El admin los verá al agendar la instalación.",
      );
      return;
    }
    const errorDisponibilidad = validarDisponibilidad(disponibilidad);
    if (errorDisponibilidad) {
      notify.warning(errorDisponibilidad);
      return;
    }
    startTransition(async () => {
      const r = await createFreeTrialSafeAction({
        customer_id: ownerKind === "customer" ? ownerId : undefined,
        lead_id: ownerKind === "lead" ? ownerId : undefined,
        installation_address_id: addressId,
        duration_days: durationDays,
        conditions_text: conditions,
        assigned_installer_user_id:
          puedeAsignarInstalador && installerId ? installerId : undefined,
        notes: notes || undefined,
        disponibilidad,
        items: validItems,
      });
      if (!r.ok) {
        notify.error("No se pudo crear", r.error);
        return;
      }
      notify.success("Prueba creada");
      router.push(`/pruebas-gratuitas/${r.id}` as never);
    });
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">Nueva prueba gratuita</h2>
            <p className="text-xs text-muted-foreground">
              Para{" "}
              <Link
                href={
                  (ownerKind === "customer"
                    ? `/clientes/${ownerId}`
                    : `/leads/${ownerId}`) as never
                }
                className="text-primary hover:underline font-semibold"
              >
                {ownerName}
              </Link>
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            asChild
          >
            <Link
              href={
                (ownerKind === "customer"
                  ? `/clientes/${ownerId}`
                  : `/leads/${ownerId}`) as never
              }
            >
              <ChevronLeft className="h-4 w-4" /> Volver
            </Link>
          </Button>
        </div>

        {/* Items */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-sm font-bold">Equipos en prueba</Label>
            <Button size="sm" variant="outline" onClick={addItem} type="button">
              <Plus className="h-3.5 w-3.5" /> Equipo
            </Button>
          </div>
          {productosSinMarcar && (
            <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              Aún no hay ningún producto marcado como «Disponible en prueba
              gratuita», así que salen todos. El admin lo marca con un clic en
              la ficha de cada producto.
            </p>
          )}
          {products.length === 0 && (
            <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              No hay productos disponibles para prueba gratuita.
            </p>
          )}
          {items.map((it, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_90px_auto] items-end rounded-lg border bg-muted/20 p-2"
            >
              <div className="space-y-1">
                <Label className="text-xs">Producto</Label>
                <select
                  value={it.product_id}
                  onChange={(e) => setItem(idx, { product_id: e.target.value })}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-base md:text-sm"
                >
                  <option value="">— Elegir —</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Cantidad</Label>
                <Input
                  type="number"
                  min={1}
                  value={it.quantity}
                  onChange={(e) => setItem(idx, { quantity: e.target.value })}
                  className="h-9"
                />
              </div>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => removeItem(idx)}
                disabled={items.length === 1}
                type="button"
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
        </div>

        {/* Programación */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Dirección instalación *</Label>
            {addresses.length === 0 ? (
              <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                Sin direcciones registradas para este{" "}
                {ownerKind === "customer" ? "cliente" : "lead"}. Añádela abajo —
                es obligatoria para saber dónde instalar la prueba.
              </div>
            ) : (
              <>
                <select
                  value={addressId}
                  onChange={(e) => setAddressId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
                >
                  {addresses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
                {/* La prueba puede instalarse en una dirección distinta a la
                    principal (oficina, segunda residencia…). Se añade aquí
                    mismo, sin salir del alta de la prueba. */}
                {!showAddrForm && (
                  <button
                    type="button"
                    onClick={() => setShowAddrForm(true)}
                    className="text-[11px] text-primary hover:underline"
                  >
                    + Añadir otra dirección
                  </button>
                )}
              </>
            )}
          </div>
          {puedeAsignarInstalador && (
            <div className="space-y-1">
              <Label>Instalador (opcional)</Label>
              <select
                value={installerId}
                onChange={(e) => setInstallerId(e.target.value)}
                className="h-10 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
              >
                <option value="">— Sin asignar —</option>
                {installers.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground">
                La fecha se pone después, en «Agendar instalación» de la ficha.
              </p>
            </div>
          )}
        </div>

        {/* Alta de dirección inline: obligatoria para la prueba. Reutiliza el
            AddressForm completo (geocoding, mapa, validación). Al guardar,
            refrescamos para que la nueva dirección aparezca y quede elegida. */}
        {(showAddrForm || addresses.length === 0) && (
          <div className="rounded-2xl border-2 border-primary/30 bg-primary/5 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <MapPin className="h-4 w-4" /> Dirección de instalación de la prueba
              </div>
              {addresses.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAddrForm(false)}
                >
                  Cancelar
                </Button>
              )}
            </div>
            <AddressForm
              customerId={ownerKind === "customer" ? ownerId : undefined}
              leadId={ownerKind === "lead" ? ownerId : undefined}
              onDone={() => {
                setShowAddrForm(false);
                router.refresh();
              }}
            />
          </div>
        )}

        {/* Cuándo se le puede instalar: días fijos de la semana con su
            franja, o días concretos del calendario. */}
        <div className="space-y-2 border-t pt-4">
          <div>
            <Label className="text-sm font-bold">
              {puedeAsignarInstalador
                ? "Disponibilidad del cliente (opcional)"
                : "Días propuestos para la instalación"}
            </Label>
            <p className="text-xs text-muted-foreground">
              {puedeAsignarInstalador
                ? "Qué días y a qué horas se le puede instalar. Lo verá quien programe la visita."
                : "Qué días y a qué horas le viene bien al cliente. El admin los verá, le llamará y agendará la instalación."}
            </p>
          </div>
          <DisponibilidadEditor inicial={null} onChange={setDisponibilidad} />
        </div>

        <div className="space-y-1 max-w-xs">
          <Label>Duración (días)</Label>
          <Input
            type="number"
            min={1}
            max={180}
            value={durationDays}
            onChange={(e) => setDurationDays(Number(e.target.value))}
          />
        </div>

        <div className="space-y-1">
          <Label>Condiciones del albarán</Label>
          <p className="text-xs text-muted-foreground">
            Pre-cargadas desde Configuración → Pruebas gratuitas. Puedes
            modificarlas SOLO para esta prueba (no afecta al resto).
          </p>
          <textarea
            value={conditions}
            onChange={(e) => setConditions(e.target.value)}
            rows={10}
            className="w-full rounded-xl border border-input bg-background p-2 text-base md:text-sm font-mono"
          />
        </div>

        <div className="space-y-1">
          <Label>Notas internas (opcional)</Label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="w-full rounded-xl border border-input bg-background p-2 text-base md:text-sm"
          />
        </div>

        <div className="flex justify-end gap-2 border-t pt-4">
          <Button variant="outline" asChild type="button">
            <Link
              href={
                (ownerKind === "customer"
                  ? `/clientes/${ownerId}`
                  : `/leads/${ownerId}`) as never
              }
            >
              Cancelar
            </Link>
          </Button>
          <Button
            onClick={submit}
            disabled={pending || addresses.length === 0}
            variant="success"
          >
            <Save className="h-4 w-4" />
            {pending ? "Creando…" : "Crear prueba"}
          </Button>
        </div>
      </div>
    </div>
  );
}
