"use client";

import { useState, useTransition } from "react";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { notify } from "@/shared/hooks/use-toast";
import {
  DESISTIMIENTO_FORMULARIO_POR_DEFECTO,
  DESISTIMIENTO_INFO_POR_DEFECTO,
  VARIABLES_DESISTIMIENTO,
} from "@/modules/contracts/desistimiento";
import { guardarDesistimientoAction, type ConfigDesistimiento } from "./desistimiento-actions";

/** Edición de la información y el formulario de desistimiento (se añaden a TODOS los contratos). */
export function DesistimientoForm({ config }: { config: ConfigDesistimiento }) {
  const [informacion, setInformacion] = useState(config.informacion);
  const [formulario, setFormulario] = useState(config.formulario);
  const [pending, startTransition] = useTransition();

  function guardar() {
    startTransition(async () => {
      const r = await guardarDesistimientoAction({ informacion, formulario });
      if (!r.ok) notify.error("No se ha guardado el desistimiento", r.error);
      else notify.success("Desistimiento guardado", "Se aplica a los contratos que se generen a partir de ahora.");
    });
  }

  const variables = VARIABLES_DESISTIMIENTO.map((v) => `{{${v}}}`).join(" · ");

  return (
    <div className="space-y-5">
      {!config.disponible && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Falta aplicar la migración del desistimiento: de momento los contratos llevan el texto por defecto y aquí no se
          puede guardar.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Se añaden <strong>siempre</strong> en las últimas páginas del PDF de cada contrato (también del que se envía a
        firmar a distancia) y se mencionan en el correo de la copia firmada. Plazo: 14 días naturales. Los contratos ya
        firmados no cambian. Variables con los datos de la empresa: <span className="font-mono">{variables}</span>.
      </p>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="desist-info">Información sobre el derecho de desistimiento</Label>
          <Button type="button" variant="ghost" size="sm" onClick={() => setInformacion(DESISTIMIENTO_INFO_POR_DEFECTO)}>
            Texto por defecto
          </Button>
        </div>
        <Textarea
          id="desist-info"
          value={informacion}
          onChange={(e) => setInformacion(e.target.value)}
          rows={14}
          className="min-h-64 text-base sm:text-sm"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="desist-form">Formulario de desistimiento</Label>
          <Button type="button" variant="ghost" size="sm" onClick={() => setFormulario(DESISTIMIENTO_FORMULARIO_POR_DEFECTO)}>
            Texto por defecto
          </Button>
        </div>
        <Textarea
          id="desist-form"
          value={formulario}
          onChange={(e) => setFormulario(e.target.value)}
          rows={12}
          className="min-h-56 text-base sm:text-sm"
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          {config.actualizadoAt
            ? `Última modificación: ${new Date(config.actualizadoAt).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}`
            : "Sin modificar: se usa el texto por defecto."}
        </p>
        <Button type="button" onClick={guardar} disabled={pending || !config.disponible} className="min-h-11 w-full sm:w-auto">
          {pending ? "Guardando…" : "Guardar desistimiento"}
        </Button>
      </div>
    </div>
  );
}
