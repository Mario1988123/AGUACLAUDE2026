"use client";

import { useState, useTransition } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { guardarConfigValoracionAction } from "./config-actions";
import type { ConfigValoracion } from "./servidor";

export function ConfigValoracionForm({ inicial }: { inicial: ConfigValoracion }) {
  const [activa, setActiva] = useState(inicial.activa);
  const [url, setUrl] = useState(inicial.google_resenas_url ?? "");
  const [pending, startTransition] = useTransition();

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await guardarConfigValoracionAction({ activa, google_resenas_url: url });
      if (!r.ok) {
        notify.error("No se pudo guardar", r.error);
        return;
      }
      notify.success("Configuración guardada");
    });
  }

  return (
    <form onSubmit={guardar} className="space-y-5">
      {!inicial.disponible && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Las valoraciones se podrán activar en cuanto se aplique una actualización pendiente de la base de datos.
        </p>
      )}
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3">
        <input
          type="checkbox"
          checked={activa}
          disabled={!inicial.disponible || pending}
          onChange={(e) => setActiva(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
        />
        <span className="text-sm">
          <span className="block font-semibold">Pedir valoración al cerrar instalaciones y mantenimientos</span>
          <span className="block text-xs text-muted-foreground">
            Se manda un correo con un enlace (una sola respuesta, caduca en 30 días). Como mucho uno por cliente cada
            30 días. Con nota de 1 o 2 te llega un aviso para llamarle.
          </span>
        </span>
      </label>
      <div className="space-y-1.5">
        <Label htmlFor="google-url">Enlace a tus reseñas de Google</Label>
        <Input
          id="google-url"
          type="url"
          inputMode="url"
          value={url}
          placeholder="https://g.page/r/…/review"
          disabled={!inicial.disponible || pending}
          onChange={(e) => setUrl(e.target.value)}
          className="h-11"
        />
        <p className="text-xs text-muted-foreground">
          Si lo dejas vacío no se enseña el botón. Solo lo ven los clientes que ponen 4 o 5, junto al formulario
          «Recomienda a un amigo» (crea un lead referido a su nombre).
        </p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending || !inicial.disponible} className="min-h-11">
          {pending ? "Guardando..." : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
