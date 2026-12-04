import { Apple, Globe, Smartphone } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { ETIQUETA_ROL } from "@/modules/adopcion/logica";
import type { FilaEquipoAvisos, PlataformaAviso } from "./dispositivos-equipo-logica";

/**
 * Quién del equipo tiene la app instalada / los avisos push activos (C2,
 * 2026-12-04). En lista de tarjetas: se lee igual a 390 px que en escritorio.
 */

const ETIQUETA_PLATAFORMA: Record<PlataformaAviso, string> = {
  ios: "iOS",
  android: "Android",
  web: "Web",
};

function IconoPlataforma({ p }: { p: PlataformaAviso }) {
  const cls = "h-3.5 w-3.5";
  if (p === "ios") return <Apple className={cls} aria-hidden />;
  if (p === "android") return <Smartphone className={cls} aria-hidden />;
  return <Globe className={cls} aria-hidden />;
}

const FORMATO = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Madrid",
});

function fecha(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : FORMATO.format(d);
}

export function TablaAvisosEquipo({ filas }: { filas: FilaEquipoAvisos[] }) {
  const conAvisos = filas.filter((f) => f.dispositivos.length > 0).length;

  if (filas.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay usuarios activos en la empresa.</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <strong className="text-foreground">{conAvisos}</strong> de {filas.length} personas
        reciben avisos en algún dispositivo. Cada uno los activa desde la tarjeta del inicio o
        desde Mi perfil.
      </p>
      <ul className="space-y-2">
        {filas.map((f) => (
          <li key={f.user_id} className="rounded-lg border bg-card p-3">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{f.nombre}</p>
                <p className="text-xs text-muted-foreground">
                  {f.roles.length
                    ? f.roles.map((r) => ETIQUETA_ROL[r] ?? r).join(", ")
                    : "Sin rol"}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {f.plataformas.length ? (
                  f.plataformas.map((p) => (
                    <Badge key={p} variant="outline" className="gap-1 text-xs">
                      <IconoPlataforma p={p} />
                      {ETIQUETA_PLATAFORMA[p]}
                    </Badge>
                  ))
                ) : (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    Sin avisos
                  </Badge>
                )}
              </div>
            </div>
            {f.dispositivos.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                {f.dispositivos.map((d, i) => (
                  <li key={i}>
                    {ETIQUETA_PLATAFORMA[d.plataforma]}
                    {d.detalle ? ` · ${d.detalle}` : ""} · último registro {fecha(d.ultimo)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
