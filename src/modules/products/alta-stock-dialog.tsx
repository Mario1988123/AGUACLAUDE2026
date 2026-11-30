"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { PackagePlus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { notify } from "@/shared/hooks/use-toast";
import { addStockSafeAction } from "@/modules/warehouses/inventory-actions";
import { ponerCosteProductoSafeAction } from "@/modules/warehouses/coste-actions";
import { parsearNumeroEs } from "@/modules/products/proforma/parser";

export interface AlmacenOpcion {
  id: string;
  nombre: string;
}

/**
 * Ventana que sale nada más crear un producto (la ficha llega con ?nuevo=1):
 * pregunta si se quiere meter stock y en qué almacén. «Ahora no» la cierra
 * sin tocar nada. Al cerrarse quita ?nuevo=1 de la URL para que no vuelva a
 * salir al recargar.
 */
export function AltaStockDialog({
  productId,
  nombreProducto,
  almacenes,
  pedirCoste,
}: {
  productId: string;
  nombreProducto: string;
  almacenes: AlmacenOpcion[];
  /** Solo si el usuario edita productos y el producto aún no tiene coste. */
  pedirCoste: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [abierta, setAbierta] = useState(true);
  const [almacenId, setAlmacenId] = useState(almacenes[0]?.id ?? "");
  const [cantidad, setCantidad] = useState("1");
  const [coste, setCoste] = useState("");
  const [pendiente, startTransition] = useTransition();

  function cerrar() {
    setAbierta(false);
    router.replace(pathname as never, { scroll: false });
  }

  function guardar() {
    const q = Math.floor(Number(cantidad));
    if (!almacenId) {
      notify.warning("Elige un almacén");
      return;
    }
    if (!Number.isFinite(q) || q <= 0) {
      notify.warning("La cantidad tiene que ser mayor que 0");
      return;
    }
    // Coste opcional: «125,50» o «125.50» → céntimos. Vacío = no se toca.
    let costeCents: number | null = null;
    if (pedirCoste && coste.trim()) {
      const n = parsearNumeroEs(coste);
      if (n == null || n <= 0) {
        notify.warning("El coste tiene que ser un número mayor que 0");
        return;
      }
      costeCents = Math.round(n * 100);
    }
    startTransition(async () => {
      if (costeCents != null) {
        const c = await ponerCosteProductoSafeAction({
          product_id: productId,
          coste_cents: costeCents,
          soloSiVacio: true,
        });
        if (!c.ok) {
          notify.error("No se pudo guardar el coste", c.error);
          return;
        }
      }
      const r = await addStockSafeAction({
        warehouse_id: almacenId,
        product_id: productId,
        quantity: q,
        notes: "Stock inicial al crear el producto",
      });
      if (!r.ok) {
        notify.error("No se pudo añadir el stock", r.error);
        return;
      }
      const nombre = almacenes.find((a) => a.id === almacenId)?.nombre ?? "el almacén";
      notify.success(`+${q} en ${nombre}`);
      setAbierta(false);
      router.replace(pathname as never, { scroll: false });
      router.refresh();
    });
  }

  return (
    <Dialog open={abierta} onOpenChange={(o) => (o ? setAbierta(true) : cerrar())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackagePlus className="h-5 w-5" /> ¿Añadir stock?
          </DialogTitle>
          <DialogDescription>
            «{nombreProducto}» se ha creado sin stock. Puedes meter las unidades ahora o
            más tarde desde Almacenes.
          </DialogDescription>
        </DialogHeader>

        {almacenes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay ningún almacén dado de alta. Créalo en Almacenes y añade el stock desde allí.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="alta-stock-almacen">Almacén</Label>
              <select
                id="alta-stock-almacen"
                value={almacenId}
                onChange={(e) => setAlmacenId(e.target.value)}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
              >
                {almacenes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="alta-stock-cantidad">Unidades</Label>
              <Input
                id="alta-stock-cantidad"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                className="h-11 text-base"
              />
            </div>
            {pedirCoste && (
              <div className="space-y-1">
                <Label htmlFor="alta-stock-coste">Coste por unidad (opcional, sin IVA)</Label>
                <Input
                  id="alta-stock-coste"
                  inputMode="decimal"
                  placeholder="0,00 €"
                  value={coste}
                  onChange={(e) => setCoste(e.target.value)}
                  className="h-11 text-base"
                />
                <p className="text-xs text-muted-foreground">
                  Sirve para la valoración del inventario.
                </p>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={cerrar} disabled={pendiente}>
            Ahora no
          </Button>
          {almacenes.length > 0 && (
            <Button onClick={guardar} disabled={pendiente}>
              {pendiente ? "Añadiendo…" : "Añadir stock"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
