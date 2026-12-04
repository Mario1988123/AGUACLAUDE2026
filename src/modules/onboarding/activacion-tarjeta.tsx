"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { notify } from "@/shared/hooks/use-toast";
import { ocultarPrimerosPasosAction } from "./activacion-actions";
import { BarraPrimerosPasos, ListaPrimerosPasos } from "./activacion-lista";
import type { ResumenActivacion } from "./activacion-logica";

/**
 * Tarjeta discreta de «Primeros pasos» en el inicio del admin (H4). Plegada
 * por defecto: enseña el progreso y el siguiente paso. Cuando está completa
 * ofrece ocultarla para siempre (se guarda por empresa).
 */
export function TarjetaPrimerosPasos({ resumen }: { resumen: ResumenActivacion }) {
  const [abierta, setAbierta] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function ocultar() {
    startTransition(async () => {
      const r = await ocultarPrimerosPasosAction();
      if (!r.ok) {
        notify.error("No se pudo ocultar", r.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {resumen.completa ? "Primeros pasos completados" : "Primeros pasos con el CRM"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {resumen.hechos} de {resumen.total} hechos de verdad en el día a día
            </p>
          </div>
          <div className="flex items-center gap-1">
            {resumen.completa ? (
              <Button variant="outline" size="sm" className="min-h-11" onClick={ocultar} disabled={pending}>
                {pending ? "Ocultando…" : "Ocultar"}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11"
              onClick={() => setAbierta((v) => !v)}
              aria-expanded={abierta}
              aria-controls="lista-primeros-pasos"
            >
              {abierta ? "Plegar" : "Ver todos"}
              {abierta ? (
                <ChevronUp className="ml-1 h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="ml-1 h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        <BarraPrimerosPasos resumen={resumen} />

        {!abierta && resumen.siguiente ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm">
            <span className="text-muted-foreground">Siguiente:</span>
            <span className="font-medium">{resumen.siguiente.etiqueta}</span>
            <Link
              href={resumen.siguiente.href as never}
              className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
            >
              {resumen.siguiente.accion} →
            </Link>
          </p>
        ) : null}

        {abierta ? (
          <div id="lista-primeros-pasos">
            <ListaPrimerosPasos pasos={resumen.pasos} conEnlaces />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
