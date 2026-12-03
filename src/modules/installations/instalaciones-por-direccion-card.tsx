/**
 * Ficha del contrato «una instalación por dirección» (Mario 2026-12-02): sus
 * instalaciones AGRUPADAS por dirección, «Calle X · 3 equipos · 2
 * instalaciones». Solo se pinta en contratos 'por_direccion'.
 */

import Link from "next/link";
import { ChevronRight, MapPin } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { resumenGrupo, type GrupoDireccion } from "./dividir-instalacion";

const ESTADO: Record<string, { texto: string; clase: string }> = {
  unscheduled: { texto: "Sin agendar", clase: "bg-muted text-muted-foreground" },
  scheduled: { texto: "Agendada", clase: "bg-primary/10 text-primary" },
  in_progress: { texto: "En curso", clase: "bg-amber-100 text-amber-900" },
  paused: { texto: "Pausada", clase: "bg-amber-100 text-amber-900" },
  incident_pending: { texto: "Con incidencia", clase: "bg-red-100 text-red-900" },
  completed: { texto: "Hecha", clase: "bg-emerald-100 text-emerald-900" },
  cancelled: { texto: "Cancelada", clase: "bg-muted text-muted-foreground line-through" },
};

function fecha(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function InstalacionesPorDireccionCard({
  grupos,
  lineasSinInstalacion,
  unidadesSinInstalacion,
}: {
  grupos: Array<GrupoDireccion & { texto: string }>;
  lineasSinInstalacion: number;
  /** Equipos que faltan (una línea dividida por unidades puede faltar a medias). */
  unidadesSinInstalacion?: number;
}) {
  const faltan = unidadesSinInstalacion ?? lineasSinInstalacion;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Instalaciones por dirección</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {grupos.length === 0 && (
          <p className="text-sm text-muted-foreground">Este contrato aún no tiene instalaciones.</p>
        )}
        {grupos.map((g) => (
          <section key={g.addressId ?? "principal"} className="rounded-xl border">
            <header className="flex items-start gap-2 border-b p-3">
              <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0">
                <h3 className="break-words text-sm font-semibold text-foreground">{g.texto}</h3>
                <p className="text-xs text-muted-foreground">{resumenGrupo(g)}</p>
              </div>
            </header>
            <ul className="divide-y">
              {g.instalaciones.map((i) => {
                const e = ESTADO[i.status] ?? { texto: i.status, clase: "bg-muted text-muted-foreground" };
                const cuando = fecha(i.scheduled_at);
                return (
                  <li key={i.id}>
                    <Link
                      href={`/instalaciones/${i.id}` as never}
                      className="flex min-h-12 items-center gap-3 p-3 hover:bg-muted/60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground">
                          {i.reference_code ?? `#${i.id.slice(0, 8)}`}
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {i.equipos === 1 ? "1 equipo" : `${i.equipos} equipos`}
                          </span>
                        </p>
                        {cuando && <p className="text-xs text-muted-foreground">{cuando}</p>}
                      </div>
                      <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${e.clase}`}>
                        {e.texto}
                      </span>
                      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {lineasSinInstalacion > 0 && (
          <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
            {faltan === 1
              ? "1 equipo del contrato aún no tiene instalación. Usa «Generar instalación»."
              : `${faltan} equipos del contrato aún no tienen instalación. Usa «Generar instalación».`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
