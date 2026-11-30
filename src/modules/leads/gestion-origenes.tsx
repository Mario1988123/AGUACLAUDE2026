"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Pencil, Plus, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Badge } from "@/shared/ui/badge";
import { notify } from "@/shared/hooks/use-toast";
import {
  activarOrigenSafeAction,
  crearOrigenSafeAction,
  moverOrigenSafeAction,
  renombrarOrigenSafeAction,
} from "./origenes-actions";
import type { OrigenPropio } from "./origen-valor";

/**
 * Gestión de los orígenes de lead propios de la empresa (Carrefour,
 * una feria concreta…). Añadir, renombrar, ordenar y desactivar.
 * Desactivar no borra: los leads que ya lo tienen lo conservan.
 */
export function GestionOrigenes({ origenes }: { origenes: OrigenPropio[] }) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [nuevo, setNuevo] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [textoEdicion, setTextoEdicion] = useState("");

  function ejecutar(
    accion: () => Promise<{ ok: true } | { ok: false; error: string }>,
    exito?: string,
  ) {
    startTransition(async () => {
      const r = await accion();
      if (!r.ok) {
        notify.error("No se pudo guardar", r.error);
        return;
      }
      if (exito) notify.success(exito);
      router.refresh();
    });
  }

  function crear() {
    const nombre = nuevo.trim();
    if (!nombre) {
      notify.warning("Escribe el nombre del origen");
      return;
    }
    startTransition(async () => {
      const r = await crearOrigenSafeAction(nombre);
      if (!r.ok) {
        notify.error("No se pudo añadir", r.error);
        return;
      }
      notify.success(`Origen «${nombre}» añadido`);
      setNuevo("");
      router.refresh();
    });
  }

  function guardarNombre(id: string) {
    const nombre = textoEdicion.trim();
    if (!nombre) {
      notify.warning("El nombre no puede quedar vacío");
      return;
    }
    startTransition(async () => {
      const r = await renombrarOrigenSafeAction(id, nombre);
      if (!r.ok) {
        notify.error("No se pudo renombrar", r.error);
        return;
      }
      setEditando(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Input
          value={nuevo}
          onChange={(e) => setNuevo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") crear();
          }}
          placeholder="Ej.: Carrefour"
          maxLength={60}
          aria-label="Nombre del nuevo origen"
          className="h-11 min-w-0 flex-1 text-base"
        />
        <Button onClick={crear} disabled={pendiente} className="h-11 shrink-0">
          <Plus className="h-4 w-4" /> Añadir
        </Button>
      </div>

      {origenes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aún no hay orígenes propios. Los generales (Web, Referido, Puerta fría…) siguen
          disponibles siempre.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {origenes.map((o, i) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
              {editando === o.id ? (
                <>
                  <Input
                    value={textoEdicion}
                    onChange={(e) => setTextoEdicion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") guardarNombre(o.id);
                      if (e.key === "Escape") setEditando(null);
                    }}
                    maxLength={60}
                    autoFocus
                    aria-label="Nuevo nombre"
                    className="h-10 min-w-0 flex-1 text-base"
                  />
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={() => guardarNombre(o.id)}
                    disabled={pendiente}
                    aria-label="Guardar nombre"
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => setEditando(null)}
                    aria-label="Cancelar"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </>
              ) : (
                <>
                  <span
                    className={`min-w-[8rem] flex-1 truncate font-medium ${o.activo ? "" : "text-muted-foreground line-through"}`}
                  >
                    {o.nombre}
                  </span>
                  {!o.activo && <Badge variant="outline">Desactivado</Badge>}
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={pendiente || i === 0}
                      onClick={() => ejecutar(() => moverOrigenSafeAction(o.id, "arriba"))}
                      aria-label={`Subir ${o.nombre}`}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={pendiente || i === origenes.length - 1}
                      onClick={() => ejecutar(() => moverOrigenSafeAction(o.id, "abajo"))}
                      aria-label={`Bajar ${o.nombre}`}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={pendiente}
                      onClick={() => {
                        setEditando(o.id);
                        setTextoEdicion(o.nombre);
                      }}
                      aria-label={`Renombrar ${o.nombre}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pendiente}
                      onClick={() =>
                        ejecutar(
                          () => activarOrigenSafeAction(o.id, !o.activo),
                          o.activo ? `«${o.nombre}» desactivado` : `«${o.nombre}» activado`,
                        )
                      }
                    >
                      {o.activo ? "Desactivar" : "Activar"}
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Desactivar un origen lo quita del selector, pero los leads que ya lo tienen lo
        conservan.
      </p>
    </div>
  );
}
