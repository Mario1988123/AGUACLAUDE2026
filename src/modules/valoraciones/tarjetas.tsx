import Link from "next/link";
import { Star } from "lucide-react";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { etiquetaNota, type TipoTrabajo } from "./logica";
import { valoracionDeTrabajo, valoracionesDeCliente } from "./servidor";

const ESTADO_ENVIO: Record<string, string> = {
  pendiente: "Preparando el envío",
  enviada: "Enviada, sin respuesta",
  sin_correo: "No se envió: el cliente no tiene correo",
  sin_consentimiento: "No se envió: revocó el tratamiento de datos",
  fallida: "El correo falló",
};

function Estrellas({ nota }: { nota: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${nota} de 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-4 w-4 ${n <= nota ? "fill-amber-400 text-amber-500" : "text-muted-foreground/40"}`}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "short", year: "numeric" });
}

/** Valoraciones del cliente (ficha del cliente). No pinta nada si no hay. */
export async function ValoracionesClienteCard({ customerId }: { customerId: string }) {
  const session = await requireSession();
  if (!session.company_id) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filas = await valoracionesDeCliente(createAdminClient() as any, session.company_id, customerId);
  if (filas.length === 0) return null;
  const respondidas = filas.filter((f) => f.nota != null);
  const media = respondidas.length
    ? respondidas.reduce((s, f) => s + (f.nota ?? 0), 0) / respondidas.length
    : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Valoraciones del servicio
          {media != null && (
            <span className="text-sm font-semibold text-muted-foreground">
              media {media.toLocaleString("es-ES", { maximumFractionDigits: 1 })}/5
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {filas.map((f) => (
            <li key={f.id} className="py-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={(f.tipo_trabajo === "installation" ? `/instalaciones/${f.trabajo_id}` : `/mantenimientos/${f.trabajo_id}`) as never}
                  prefetch={false}
                  className="font-medium text-primary hover:underline"
                >
                  {f.tipo_trabajo === "installation" ? "Instalación" : "Mantenimiento"} · {fecha(f.created_at)}
                </Link>
                {f.nota != null ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Estrellas nota={f.nota} />
                    <span className="text-xs text-muted-foreground">{etiquetaNota(f.nota)}</span>
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">{ESTADO_ENVIO[f.envio_estado] ?? f.envio_estado}</span>
                )}
              </div>
              {f.comentario && <p className="mt-1 whitespace-pre-line text-muted-foreground">«{f.comentario}»</p>}
              {(f.referidos_creados > 0 || f.resena_pulsada_at) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {[
                    f.resena_pulsada_at ? "Abrió la reseña de Google" : "",
                    f.referidos_creados > 0
                      ? `Recomendó ${f.referidos_creados} amigo${f.referidos_creados === 1 ? "" : "s"}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Valoración de un trabajo (ficha de instalación o mantenimiento). No pinta nada si no se pidió. */
export async function ValoracionTrabajoCard({ tipo, trabajoId }: { tipo: TipoTrabajo; trabajoId: string }) {
  const session = await requireSession();
  if (!session.company_id) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v = await valoracionDeTrabajo(createAdminClient() as any, session.company_id, tipo, trabajoId);
  if (!v) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Valoración del cliente</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {v.nota != null ? (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <Estrellas nota={v.nota} />
              <span className="font-semibold">{etiquetaNota(v.nota)}</span>
              {v.respondida_at && <span className="text-xs text-muted-foreground">{fecha(v.respondida_at)}</span>}
            </p>
            {v.comentario && <p className="whitespace-pre-line text-muted-foreground">«{v.comentario}»</p>}
            {v.referidos_creados > 0 && (
              <p className="text-xs text-muted-foreground">
                Recomendó {v.referidos_creados} amigo{v.referidos_creados === 1 ? "" : "s"}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">{ESTADO_ENVIO[v.envio_estado] ?? v.envio_estado}</p>
        )}
      </CardContent>
    </Card>
  );
}
