"use client";

import { useState, useTransition } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { guardarConfigValoracionAction } from "./config-actions";
import type { ConfigValoracion } from "./servidor";
import { OPCIONES_DIAS_ENTRE_PETICIONES } from "./logica";

export function ConfigValoracionForm({ inicial }: { inicial: ConfigValoracion }) {
  const [activa, setActiva] = useState(inicial.activa);
  const [url, setUrl] = useState(inicial.google_resenas_url ?? "");
  const [dias, setDias] = useState(inicial.dias_entre_peticiones);
  const [pending, startTransition] = useTransition();

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await guardarConfigValoracionAction({
        activa,
        google_resenas_url: url,
        dias_entre_peticiones: dias,
      });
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
            Se manda un correo con un enlace tras cada servicio (una sola respuesta, caduca en 30 días). Con nota
            de 1 o 2 te llega un aviso para llamarle.
          </span>
        </span>
      </label>
      <div className="space-y-1.5">
        <Label htmlFor="dias-entre">Frecuencia por cliente</Label>
        <select
          id="dias-entre"
          value={String(dias)}
          disabled={!inicial.disponible || pending}
          onChange={(e) => setDias(Number(e.target.value))}
          className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
        >
          {/* Un valor guardado fuera de la lista (p. ej. 60) se conserva. */}
          {[...new Set<number>([...OPCIONES_DIAS_ENTRE_PETICIONES, dias])]
            .sort((a, b) => a - b)
            .map((d) => (
              <option key={d} value={d}>
                {d === 0 ? "Tras cada servicio" : `Como mucho una cada ${d} días`}
              </option>
            ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Con «Tras cada servicio», un cliente con instalación y mantenimiento seguidos recibe dos correos.
        </p>
      </div>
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
