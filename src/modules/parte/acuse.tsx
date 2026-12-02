import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Coins,
  Package,
  Truck,
  Wrench,
} from "lucide-react";
import { Armazon } from "@/modules/asistente/armazon";
import { ColumnaDerecha, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { eurosCierre } from "@/modules/installations/cobros-gestionados";
import type { AcuseParte } from "./acuse-servidor";

/**
 * Acuse del cierre (Regla del Acuse): cerrar no es un aviso que desaparece,
 * es una pantalla que dice qué quedó hecho y cuál es el siguiente trabajo.
 * Todo viene leído del servidor después de cerrar. Sin "use client".
 */

const ESTADO: Record<string, string> = {
  scheduled: "programada",
  in_progress: "en curso",
  paused: "en pausa",
  incident_pending: "parada por incidencia",
};

function fechaLarga(iso: string): string {
  return new Date(iso).toLocaleDateString("es-ES", {
    timeZone: "Europe/Madrid",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function fechaClave(clave: string): string {
  const [a, m, d] = clave.split("-").map(Number);
  return new Date(Date.UTC(a!, (m ?? 1) - 1, d ?? 1, 12)).toLocaleDateString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function Linea({ icono, children, tono }: { icono: React.ReactNode; children: React.ReactNode; tono?: "aviso" }) {
  return (
    <li className={tono === "aviso" ? "flex items-start gap-2 font-medium text-foreground" : "flex items-start gap-2 text-foreground"}>
      {icono}
      <span className="min-w-0">{children}</span>
    </li>
  );
}

const ICONO = "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground";
const ICONO_AVISO = "mt-0.5 h-4 w-4 shrink-0 text-amber-600";
const NO_LEIDO = "No se ha podido leer. Míralo en la ficha.";

export function AcusePantalla({ acuse, clasicoHref }: { acuse: AcuseParte; clasicoHref: string }) {
  const { equipos, stock, visitas, cobros, hermanas, siguiente } = acuse;
  const textoBoton = siguiente ? `Siguiente trabajo: ${siguiente.hora} · ${siguiente.titulo}` : "Volver a Mi día";

  return (
    <Armazon
      migas={`Mi día › Instalación ${acuse.referencia}`}
      titulo={acuse.cliente}
      estadoGuardado="Completada"
      textoClasico="Ver la ficha"
      faltan={0}
      salirHref="/mi-dia"
      clasicoHref={clasicoHref}
      barraPasos={null}
      pasoKey="acuse"
      columnaDerecha={
        <ColumnaDerecha>
          <TarjetaAsistente titulo="Cobros">
            {cobros ? (
              <ul className="space-y-2 text-[15px]">
                <Linea icono={<CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />}>
                  Cobrado hoy <span className="font-semibold tabular-nums">{eurosCierre(cobros.cobradoHoyCents)}</span>
                </Linea>
                {cobros.oficinaCents > 0 && (
                  <Linea icono={<Building2 aria-hidden className={ICONO} />}>
                    En la oficina <span className="font-semibold tabular-nums">{eurosCierre(cobros.oficinaCents)}</span>
                    <span className="block text-sm text-muted-foreground">Administración tiene el aviso para cobrarlo.</span>
                  </Linea>
                )}
                {cobros.pendienteCents > 0 && (
                  <Linea tono="aviso" icono={<Coins aria-hidden className={ICONO_AVISO} />}>
                    Pendiente <span className="font-semibold tabular-nums">{eurosCierre(cobros.pendienteCents)}</span>
                  </Linea>
                )}
              </ul>
            ) : (
              <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
            )}
          </TarjetaAsistente>
          {hermanas.length > 0 && (
            <TarjetaAsistente titulo="Este contrato">
              <p className="mb-2 text-sm text-muted-foreground">
                {hermanas.length === 1 ? "Queda otra instalación:" : `Quedan ${hermanas.length} instalaciones:`}
              </p>
              <ul className="space-y-2 text-[15px]">
                {hermanas.map((h) => (
                  <Linea key={h.referencia} icono={<Wrench aria-hidden className={ICONO} />}>
                    {h.referencia} · {ESTADO[h.estado] ?? h.estado}
                    {h.fecha ? ` · ${fechaLarga(h.fecha)}` : " · sin fecha"}
                  </Linea>
                ))}
              </ul>
            </TarjetaAsistente>
          )}
        </ColumnaDerecha>
      }
      pie={
        <div className="sticky bottom-0 z-10 border-t border-border bg-card/95 px-3 pt-3 pb-[calc(0.75rem+var(--safe-bottom))] backdrop-blur supports-[backdrop-filter]:bg-card/85 md:-bottom-4 md:px-5 lg:-bottom-8">
          <div className="flex items-center justify-end gap-2">
            <Link
              href={(siguiente?.href ?? "/mi-dia") as never}
              prefetch={false}
              className="flex min-h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-primary-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none sm:flex-none"
            >
              <span className="truncate">{textoBoton}</span>
              <ArrowRight aria-hidden className="h-5 w-5 shrink-0" />
            </Link>
          </div>
        </div>
      }
    >
      <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 md:p-5">
        <CheckCircle2 aria-hidden className="mt-0.5 h-7 w-7 shrink-0 text-success" />
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-foreground">Instalación completada</h2>
          <p className="mt-0.5 text-[15px] text-muted-foreground">Esto es lo que ha quedado hecho.</p>
        </div>
      </div>

      <TarjetaAsistente titulo="Equipos dados de alta">
        {equipos === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : equipos.length === 0 ? (
          <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
            <AlertCircle aria-hidden className={ICONO_AVISO} />
            No se ha dado de alta ningún equipo en el cliente.
          </p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {equipos.map((e, k) => (
              <Linea key={k} icono={<Package aria-hidden className={ICONO} />}>
                {e.nombre}
                {e.serie && <span className="block text-sm tabular-nums text-muted-foreground">Nº de serie {e.serie}</span>}
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Stock">
        {stock === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {stock.salidas.map((s, k) => (
              <Linea key={k} icono={<Truck aria-hidden className={ICONO} />}>
                {s.nombre} · <span className="tabular-nums">{s.cantidad}</span> de {s.almacen}
              </Linea>
            ))}
            {stock.salidas.length === 0 && !stock.falta && (
              <Linea tono="aviso" icono={<AlertCircle aria-hidden className={ICONO_AVISO} />}>
                No se ha descontado stock.
              </Linea>
            )}
            {stock.falta && (
              <Linea tono="aviso" icono={<AlertCircle aria-hidden className={ICONO_AVISO} />}>
                {stock.salidas.length === 0 ? "No se ha descontado stock: " : "Faltó stock de algún equipo: "}
                la oficina tiene el aviso para revisarlo.
              </Linea>
            )}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Próximas visitas">
        {acuse.inicioContrato ? (
          <p className="flex items-start gap-2 text-[15px] text-foreground">
            <CalendarClock aria-hidden className={ICONO} />
            El contrato empieza el {fechaClave(acuse.inicioContrato)}: las visitas se programan ese día.
          </p>
        ) : visitas === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : visitas.length === 0 ? (
          <p className="text-[15px] text-muted-foreground">No hay visitas de mantenimiento programadas.</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {visitas.map((v, k) => (
              <Linea key={k} icono={<CalendarClock aria-hidden className={ICONO} />}>
                <span className="inline-block first-letter:uppercase">{fechaLarga(v.fecha)}</span>
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>
    </Armazon>
  );
}
