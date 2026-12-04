"use client";

import { useEffect, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { MapPin, Navigation, Pencil, Trash2, Plus, Star, Package } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { notify } from "@/shared/hooks/use-toast";
import { useConfirm } from "@/shared/components/confirm-dialog";
import { AddressForm } from "./address-form";
import { deleteAddressSafeAction, type AddressRow } from "./actions";
import { KIND_LABEL, STREET_TYPE_LABEL } from "./schemas";
import { buildMapsDirectionsUrl } from "@/shared/lib/maps/maps-url";

interface Props {
  customerId?: string;
  leadId?: string;
  addresses: AddressRow[];
  /** Equipos agrupados por address_id para mostrar badge en cada
   *  tarjeta de dirección. Si se omite, no se renderiza el badge. */
  equipmentByAddress?: Record<string, number>;
}

export function AddressList({
  customerId,
  leadId,
  addresses,
  equipmentByAddress,
}: Props) {
  const sp = useSearchParams();
  const [editing, setEditing] = useState<AddressRow | "new" | null>(null);
  const [pending, startTransition] = useTransition();
  const ask = useConfirm();

  // Auto-abrir el formulario cuando viene ?address=open (típico al crear lead)
  useEffect(() => {
    if (sp?.get("address") === "open" && addresses.length === 0) {
      setEditing("new");
    }
  }, [sp, addresses.length]);

  // ?editar_direccion=<id>: viene de «Direcciones sin localizar» (A5,
  // 2026-12-04) para poner la chincheta de esa dirección.
  useEffect(() => {
    const id = sp?.get("editar_direccion");
    if (!id) return;
    const a = addresses.find((x) => x.id === id);
    if (!a) return;
    setEditing(a);
    requestAnimationFrame(() =>
      document.getElementById("direcciones")?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  }, [sp, addresses]);

  async function handleDelete(id: string) {
    const ok = await ask({
      message: "¿Eliminar esta dirección?",
      confirmText: "Eliminar",
      variant: "destructive",
    });
    if (!ok) return;
    startTransition(async () => {
      const r = await deleteAddressSafeAction(id);
      if (!r.ok) {
        notify.error("No se pudo eliminar", r.error);
        return;
      }
      notify.success("Dirección eliminada");
      location.reload();
    });
  }

  if (editing === "new") {
    return (
      <AddressForm
        customerId={customerId}
        leadId={leadId}
        onDone={() => {
          setEditing(null);
          location.reload();
        }}
      />
    );
  }

  if (editing) {
    return (
      <div id="direcciones" className="scroll-mt-20">
        <AddressForm
          customerId={customerId}
          leadId={leadId}
          initial={editing}
          onDone={() => {
            setEditing(null);
            location.reload();
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {addresses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 p-8 text-center text-sm text-muted-foreground">
          Aún no hay direcciones.
        </div>
      ) : (
        addresses.map((a) => (
          <div
            key={a.id}
            className="flex flex-wrap items-start gap-3 rounded-xl border border-border bg-card p-3 sm:flex-nowrap sm:p-4"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <MapPin className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="default">{KIND_LABEL[a.kind]}</Badge>
                {a.label && (
                  <span className="text-sm font-semibold">{a.label}</span>
                )}
                {a.is_primary && (
                  <Badge variant="success">
                    <Star className="h-3 w-3 fill-current" /> Principal
                  </Badge>
                )}
                {(() => {
                  const n = equipmentByAddress?.[a.id] ?? 0;
                  if (n === 0) return null;
                  return (
                    <Badge variant="outline" className="gap-1">
                      <Package className="h-3 w-3" />
                      {n} {n === 1 ? "equipo" : "equipos"}
                    </Badge>
                  );
                })()}
              </div>
              <div className="mt-1.5 break-words text-sm">
                {STREET_TYPE_LABEL[a.street_type]} {a.street}
                {a.street_number && `, ${a.street_number}`}
                {a.portal && ` portal ${a.portal}`}
                {a.floor && ` ${a.floor}`}
                {a.door && a.floor && a.door}
              </div>
              <div className="text-xs text-muted-foreground">
                {a.postal_code} {a.city}
                {a.province && `, ${a.province}`}
              </div>
              {a.contact_name && (
                <div className="mt-1 text-xs text-muted-foreground">
                  Contacto: {a.contact_name}
                  {a.contact_phone && ` · ${a.contact_phone}`}
                </div>
              )}
            </div>
            <div className="flex w-full shrink-0 justify-end gap-1.5 sm:w-auto">
              {(() => {
                // Botón "Cómo llegar": abre Google Maps con la ruta hasta la
                // dirección. Faltaba en la ficha de cliente/lead — el equipo
                // comercial sólo lo tenía en el listado (2026-08-28).
                const mapsUrl = buildMapsDirectionsUrl({
                  lat: a.latitude,
                  lng: a.longitude,
                  street: a.street,
                  street_number: a.street_number,
                  postal_code: a.postal_code,
                  city: a.city,
                  province: a.province,
                });
                if (!mapsUrl) return null;
                return (
                  <Button
                    asChild
                    variant="ghost"
                    size="icon"
                    aria-label="Cómo llegar"
                    title="Cómo llegar (Google Maps)"
                  >
                    <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                      <Navigation className="h-4 w-4 text-primary" />
                    </a>
                  </Button>
                );
              })()}
              <Button variant="ghost" size="icon" onClick={() => setEditing(a)} aria-label="Editar">
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleDelete(a.id)}
                disabled={pending}
                aria-label="Eliminar"
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          </div>
        ))
      )}
      <Button onClick={() => setEditing("new")} variant="outline" className="w-full">
        <Plus className="h-4 w-4" /> Añadir dirección
      </Button>
    </div>
  );
}
