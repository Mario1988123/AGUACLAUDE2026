import type { ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Bell, CalendarClock, CheckCircle2, ClipboardList, PackageCheck, Truck, Warehouse, Wrench } from "lucide-react";
import { Armazon } from "@/modules/asistente/armazon";
import { ColumnaDerecha, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import type { AcuseParte } from "./acuse-servidor";
import type { AcusePrueba, AcuseRetirada } from "./acuse-otros-servidor";

/**
 * Acuse de la retirada (fase 9) y de la prueba gratuita (fase 11), con la
 * misma presentación que el de la instalación. Sin "use client".
 */

export const ICONO = "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground";
export const ICONO_AVISO = "mt-0.5 h-4 w-4 shrink-0 text-amber-600";
export const ICONO_BIEN = "mt-0.5 h-4 w-4 shrink-0 text-success";
export const NO_LEIDO = "No se ha podido leer. Míralo en la ficha.";

export function Linea({ icono, children, tono }: { icono: ReactNode; children: ReactNode; tono?: "aviso" }) {
  return (
    <li className={tono === "aviso" ? "flex items-start gap-2 font-medium text-foreground" : "flex items-start gap-2 text-foreground"}>
      {icono}
      <span className="min-w-0">{children}</span>
    </li>
  );
}

export function fechaLarga(iso: string): string {
  return new Date(iso).toLocaleDateString("es-ES", {
    timeZone: "Europe/Madrid",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function Marco({
  migas,
  cliente,
  clasicoHref,
  textoClasico,
  titulo,
  siguiente,
  columna,
  estado = "Completada",
  children,
}: {
  migas: string;
  cliente: string;
  clasicoHref: string;
  textoClasico: string;
  titulo: string;
  siguiente: AcuseParte["siguiente"];
  columna?: ReactNode;
  /** Texto de estado de la cabecera (el mantenimiento dice «Completado»). */
  estado?: string;
  children: ReactNode;
}) {
  const textoBoton = siguiente ? `Siguiente trabajo: ${siguiente.hora} · ${siguiente.titulo}` : "Volver a Mi día";
  return (
    <Armazon
      migas={migas}
      titulo={cliente}
      estadoGuardado={estado}
      textoClasico={textoClasico}
      faltan={0}
      salirHref="/mi-dia"
      clasicoHref={clasicoHref}
      barraPasos={null}
      pasoKey="acuse"
      columnaDerecha={columna ? <ColumnaDerecha>{columna}</ColumnaDerecha> : undefined}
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
          <h2 className="text-xl font-bold text-foreground">{titulo}</h2>
          <p className="mt-0.5 text-[15px] text-muted-foreground">Esto es lo que ha quedado hecho.</p>
        </div>
      </div>
      {children}
    </Armazon>
  );
}

export function AcuseRetiradaPantalla({ acuse, clasicoHref }: { acuse: AcuseRetirada; clasicoHref: string }) {
  const { equipos, stock } = acuse;
  return (
    <Marco
      migas={`Mi día › Retirada ${acuse.referencia}`}
      cliente={acuse.cliente}
      clasicoHref={clasicoHref}
      textoClasico="Ver la ficha"
      titulo="Retirada completada"
      siguiente={acuse.siguiente}
      columna={
        <TarjetaAsistente titulo="Anotado en el parte">
          <ul className="space-y-2 text-[15px]">
            <Linea icono={<ClipboardList aria-hidden className={ICONO} />}>Estado del equipo: {acuse.estado ?? "sin anotar"}</Linea>
            {acuse.desperfecto && (
              <Linea tono="aviso" icono={<AlertCircle aria-hidden className={ICONO_AVISO} />}>
                Desperfecto del cliente: {acuse.desperfecto}
              </Linea>
            )}
            {acuse.destinoAnotado && (
              <Linea icono={<Warehouse aria-hidden className={ICONO} />}>
                {acuse.descargaPendiente
                  ? `Descarga en ${acuse.destinoAnotado}: va en tu furgoneta hasta que la oficina la confirme`
                  : `Descarga en: ${acuse.destinoAnotado}`}
              </Linea>
            )}
          </ul>
        </TarjetaAsistente>
      }
    >
      <TarjetaAsistente titulo="Equipos dados de baja">
        {equipos === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : equipos.length === 0 ? (
          <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
            <AlertCircle aria-hidden className={ICONO_AVISO} />
            La orden no tenía equipos del cliente que dar de baja.
          </p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {equipos.map((e, k) => (
              <Linea
                key={k}
                tono={e.deBaja ? undefined : "aviso"}
                icono={e.deBaja ? <CheckCircle2 aria-hidden className={ICONO_BIEN} /> : <AlertCircle aria-hidden className={ICONO_AVISO} />}
              >
                {e.nombre}
                {e.serie && <span className="block text-sm tabular-nums text-muted-foreground">Nº de serie {e.serie}</span>}
                {!e.deBaja && <span className="block text-sm text-muted-foreground">Sigue activo: la oficina tiene que revisarlo.</span>}
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Stock devuelto">
        {stock === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : stock.length === 0 ? (
          <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
            <AlertCircle aria-hidden className={ICONO_AVISO} />
            No ha vuelto nada al almacén.
          </p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {stock.map((s, k) => (
              <Linea key={k} icono={<PackageCheck aria-hidden className={ICONO} />}>
                {s.nombre} · <span className="tabular-nums">{s.cantidad}</span> a {s.almacen}
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>
    </Marco>
  );
}

export function AcusePruebaPantalla({ acuse, clasicoHref }: { acuse: AcusePrueba; clasicoHref: string }) {
  const { prueba, stock } = acuse;
  return (
    <Marco
      migas={`Mi día › Prueba gratuita ${acuse.referencia}`}
      cliente={acuse.cliente}
      clasicoHref={clasicoHref}
      textoClasico="Ver la prueba"
      titulo="Prueba instalada"
      siguiente={acuse.siguiente}
    >
      <TarjetaAsistente titulo="La prueba">
        {prueba === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            <Linea icono={<CheckCircle2 aria-hidden className={ICONO_BIEN} />}>
              Firmada e instalada{prueba.provisional === true ? ", provisional" : prueba.provisional === false ? ", definitiva" : ""}
            </Linea>
            {prueba.terminaEn && (
              <Linea icono={<CalendarClock aria-hidden className={ICONO} />}>
                Termina el <span className="inline-block first-letter:lowercase">{fechaLarga(prueba.terminaEn)}</span>
              </Linea>
            )}
            <Linea icono={<Bell aria-hidden className={ICONO} />}>Se avisa al comercial.</Linea>
            {prueba.provisional === true && (
              <Linea icono={<Wrench aria-hidden className={ICONO} />}>Si se la queda, habrá que fijarla antes de validar el contrato.</Linea>
            )}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Stock">
        {stock === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : stock.length === 0 ? (
          <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
            <AlertCircle aria-hidden className={ICONO_AVISO} />
            No se ha descontado stock.
          </p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {stock.map((s, k) => (
              <Linea key={k} icono={<Truck aria-hidden className={ICONO} />}>
                {s.nombre} · <span className="tabular-nums">{s.cantidad}</span> de {s.almacen}
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>
    </Marco>
  );
}
