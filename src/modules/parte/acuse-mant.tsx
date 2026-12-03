import { AlertCircle, CalendarClock, CheckCircle2, Clock, FileText, Info, Package, Wrench } from "lucide-react";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import type { AcuseMant } from "./acuse-mant-servidor";
import { ICONO, ICONO_AVISO, ICONO_BIEN, Linea, Marco, NO_LEIDO, fechaLarga } from "./acuse-otros";

/**
 * Acuse del mantenimiento (fase 10): misma presentación que el de la
 * retirada y la prueba. Sin "use client".
 */
export function AcuseMantPantalla({ acuse, clasicoHref }: { acuse: AcuseMant; clasicoHref: string }) {
  const { hecho, recambios, cobro, proxima } = acuse;
  return (
    <Marco
      migas={`Mi día › Mantenimiento · ${acuse.tipoTexto}`}
      cliente={acuse.cliente}
      clasicoHref={clasicoHref}
      textoClasico="Ver la ficha"
      titulo="Mantenimiento completado"
      estado="Completado"
      siguiente={acuse.siguiente}
      columna={
        <TarjetaAsistente titulo="Próxima visita de la máquina">
          {proxima === null ? (
            <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
          ) : proxima === "sin_maquina" ? (
            <p className="text-[15px] text-muted-foreground">Este mantenimiento no tiene máquina asignada.</p>
          ) : proxima === "ninguna" ? (
            <p className="flex items-start gap-2 text-[15px] text-foreground">
              <Info aria-hidden className={ICONO} />
              No hay otra visita programada para esta máquina.
            </p>
          ) : (
            <ul className="space-y-2 text-[15px]">
              <Linea icono={<CalendarClock aria-hidden className={ICONO} />}>
                {proxima.fecha ? (
                  <span className="inline-block first-letter:uppercase">{fechaLarga(proxima.fecha)}</span>
                ) : (
                  "Sin fecha"
                )}
                {proxima.porConfirmar && (
                  <span className="block text-sm text-muted-foreground">Por confirmar con el cliente.</span>
                )}
              </Linea>
            </ul>
          )}
        </TarjetaAsistente>
      }
    >
      <TarjetaAsistente titulo="Qué quedó hecho">
        {hecho === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {acuse.equipo && <Linea icono={<Wrench aria-hidden className={ICONO} />}>{acuse.equipo}</Linea>}
            {hecho.alcance && (
              <Linea icono={<CheckCircle2 aria-hidden className={ICONO_BIEN} />}>Cambio: {hecho.alcance.toLowerCase()}</Linea>
            )}
            {hecho.duracionMin != null && (
              <Linea icono={<Clock aria-hidden className={ICONO} />}>
                Duración: <span className="tabular-nums">{hecho.duracionMin}</span> min
              </Linea>
            )}
            {hecho.notas && (
              <Linea icono={<FileText aria-hidden className={ICONO} />}>
                <span className="whitespace-pre-line break-words">{hecho.notas}</span>
              </Linea>
            )}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Recambios">
        {recambios === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : recambios.length === 0 ? (
          <p className="text-[15px] text-muted-foreground">No se ha usado ningún recambio.</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            {recambios.map((r, k) => (
              <Linea key={k} icono={<Package aria-hidden className={ICONO} />}>
                {r.nombre} · <span className="tabular-nums">{r.cantidad}</span>
              </Linea>
            ))}
          </ul>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Cobro">
        {cobro === null ? (
          <p className="text-[15px] text-muted-foreground">{NO_LEIDO}</p>
        ) : (
          <ul className="space-y-2 text-[15px]">
            <Linea
              tono={cobro.tono === "aviso" ? "aviso" : undefined}
              icono={
                cobro.tono === "aviso" ? (
                  <AlertCircle aria-hidden className={ICONO_AVISO} />
                ) : cobro.tono === "bien" ? (
                  <CheckCircle2 aria-hidden className={ICONO_BIEN} />
                ) : (
                  <Info aria-hidden className={ICONO} />
                )
              }
            >
              {cobro.texto}
            </Linea>
          </ul>
        )}
      </TarjetaAsistente>
    </Marco>
  );
}
