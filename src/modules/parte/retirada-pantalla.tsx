"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleHelp, Info, Package, PenLine, Warehouse, XCircle } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Armazon } from "@/modules/asistente/armazon";
import { BarraPasos } from "@/modules/asistente/barra-pasos";
import { PieAccion } from "@/modules/asistente/pie-accion";
import { BotonTipo, Campo } from "@/modules/asistente/campos";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { usePasoUrl } from "@/modules/asistente/use-paso-url";
import { finishInstallationAction, startInstallationAction } from "@/modules/installations/wizard-actions";
import { saveInstallationSignatureAction, type InstallationPhoto } from "@/modules/installations/client-actions";
import type { DatosRetirada } from "./datos-otros-servidor";
import { destinoPropuestoRetirada } from "@/modules/customers/retirada-logica";
import { planDevolucionRetirada, textoPlanDevolucion } from "@/modules/warehouses/descarga-logica";
import type { FirmaParte } from "./datos-servidor";
import { bloqueosInicio, cuantasFaltan, type GpsInicio } from "./estado";
import {
  ESTADOS_EQUIPO,
  PASOS_RETIRADA,
  fraseRetirada,
  notasCierreRetirada,
  pasoDeRetirada,
  pasosHechosRetirada,
  queFaltaRetirada,
  textoEstadoEquipo,
} from "./retirada";
import { RETIRADA_VACIA, claveBorrador, useBorradorParte, type BorradorRetirada, type EstadoEquipoRetirada } from "./borrador";
import { Cronometro, PULSACION } from "./cabecera-parte";
import { PasoLlegada, TarjetaCliente } from "./paso-llegada";
import { Pregunta } from "./paso-sitio";
import { FotosParte, useFotosParte } from "./paso-equipos";
import { ModoClienteFirma } from "./paso-firma";
import { BandaParte, falloDeRed, type Banda } from "./banda";

const TOTAL = PASOS_RETIRADA.length;
const AREA =
  "w-full rounded-xl border border-border bg-card p-4 text-[17px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const ICONO_ESTADO: Record<EstadoEquipoRetirada, typeof CheckCircle2> = {
  operative: CheckCircle2,
  damaged: XCircle,
  needs_review: CircleHelp,
};

function etiquetaPaso(n: number): string {
  return PASOS_RETIRADA.find((p) => p.id === n)?.etiqueta ?? `paso ${n}`;
}

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
}

type Local = { status?: string; startedAt?: string; gps?: GpsInicio; firmaFinal?: FirmaParte };

/**
 * Parte de retirada en el armazón del parte nuevo (fase 9). Mismas acciones
 * que `UninstallWizard`: empezar (GPS), subir fotos, firma del cliente y
 * cerrar con las mismas notas. Estado del equipo, desperfecto, destino y
 * notas van al borrador local hasta el cierre.
 */
export function RetiradaPantalla({
  datos,
  clasicoHref,
  salirHref,
  ahora,
  pasoEnUrl,
}: {
  datos: DatosRetirada;
  clasicoHref: string;
  salirHref: string;
  ahora: number;
  /** false = se entró sin `?paso`: se calcula al leer el borrador. */
  pasoEnUrl: boolean;
}) {
  const base = datos.base;
  const router = useRouter();
  const { paso, irA, anterior } = usePasoUrl(TOTAL);
  const [guardando, empezar] = useTransition();
  const [banda, setBanda] = useState<Banda | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [local, setLocal] = useState<Local>({});
  const [fotosNuevas, setFotosNuevas] = useState<InstallationPhoto[]>([]);
  const [verErrores, setVerErrores] = useState(false);
  const [faltaFoto, setFaltaFoto] = useState(false);
  const [faltaDestino, setFaltaDestino] = useState(false);
  const [modoCliente, setModoCliente] = useState(false);
  const [errorFirma, setErrorFirma] = useState<string | null>(null);
  const refBloqueos = useRef<HTMLDivElement>(null);
  const { borrador, cargado, cambiar, borrar } = useBorradorParte(claveBorrador(base.companyId, base.userId, base.id));
  const r: BorradorRetirada = borrador.retirada ?? RETIRADA_VACIA;
  const cambiarR = (parcial: Partial<BorradorRetirada>) => cambiar({ retirada: { ...r, ...parcial } });

  useEffect(() => {
    setLocal({});
  }, [datos]);

  const fotos = useFotosParte(base.id, (f) => {
    setFotosNuevas((x) => [f, ...x]);
    setFaltaFoto(false);
    router.refresh();
  });

  const status = local.status ?? base.status;
  const fotosServidor = useMemo(() => {
    const vistas = new Set(base.fotos.map((f) => f.id));
    return [...fotosNuevas.filter((f) => !vistas.has(f.id)), ...base.fotos];
  }, [base.fotos, fotosNuevas]);
  const firmas = [...base.firmas, ...(local.firmaFinal ? [local.firmaFinal] : [])];
  const firmaFinal = [...firmas].reverse().find((f) => f.signer_role === "customer" && f.context === "final");
  const estado = { status, fotos: fotosServidor, firmas, borrador: r };
  const { paso: calculado, alcanzable } = pasoDeRetirada(estado);
  const faltaItems = queFaltaRetirada(estado);
  const bloqueos = bloqueosInicio({
    status,
    contratoId: null,
    contratoEstado: null,
    incidenciaAbierta: base.incidenciaAbierta,
    scheduledAt: base.scheduledAt,
    ahora,
  });
  const empezado = status === "in_progress";
  const visitados = useMemo(() => new Set(Array.from({ length: alcanzable }, (_, i) => i + 1)), [alcanzable]);
  const nEquipos = datos.equipos.length || base.items.reduce((s, x) => s + x.cantidad, 0);
  const frase = fraseRetirada(nEquipos, textoEstadoEquipo(r.estado), base.direccion?.texto ?? null);

  // Se retoma donde se dejó: sin paso en la URL, el que sale del servidor y
  // del borrador (este último solo existe en el dispositivo).
  const retomado = useRef(false);
  useEffect(() => {
    if (pasoEnUrl || !cargado || retomado.current) return;
    retomado.current = true;
    if (calculado > 1) router.replace(`/asistente/parte/${base.id}?paso=${calculado}` as never, { scroll: false });
  }, [pasoEnUrl, cargado, calculado, router, base.id]);

  // Almacén de descarga propuesto al llegar al paso 5: el de la orden, si no
  // el de usados, si no el primero (misma función que el clásico). Se ve
  // marcado y se puede cambiar.
  useEffect(() => {
    if (paso !== 5 || !cargado || r.destino) return;
    const propuesto = destinoPropuestoRetirada(datos.almacenes, datos.destinoOrden);
    if (propuesto) cambiarR({ destino: propuesto });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, cargado, r.destino, datos.almacenes, datos.destinoOrden]);

  // --- Paso 1 · Empezar ------------------------------------------------------
  function empezarRetirada() {
    setBanda(null);
    const llamar = (lat: number | null, lng: number | null) =>
      empezar(async () => {
        const res = await startInstallationAction({ installation_id: base.id, geo_lat: lat, geo_lng: lng }).catch(falloDeRed);
        if (!res.ok) {
          setBanda({ texto: res.error, reintentar: empezarRetirada });
          return;
        }
        setLocal({ status: "in_progress", startedAt: new Date().toISOString(), gps: { lat, lng, metros: res.meters, lejos: res.far } });
        router.refresh();
      });
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      llamar(null, null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => llamar(pos.coords.latitude, pos.coords.longitude),
      () => llamar(null, null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  }

  // --- Paso 2 · Estado del equipo ---------------------------------------------
  function siguienteEstado() {
    if (r.estado === null || r.desperfecto === null) {
      setVerErrores(true);
      return;
    }
    setVerErrores(false);
    irA(3);
  }

  // --- Paso 3 · Fotos ---------------------------------------------------------
  function siguienteFotos() {
    if (fotosServidor.length === 0) {
      setFaltaFoto(true);
      return;
    }
    setFaltaFoto(false);
    irA(4);
  }

  // --- Paso 4 · Firma (modo cliente) ------------------------------------------
  function firmar(f: { nombre: string; dni: string; firma: string } | null) {
    if (!f) return;
    setErrorFirma(null);
    empezar(async () => {
      const res = await saveInstallationSignatureAction({
        installation_id: base.id,
        signer_role: "customer",
        signer_name: f.nombre,
        signer_tax_id: f.dni || null,
        signature_data_url: f.firma,
        context: "final",
      }).catch(falloDeRed);
      if (!res.ok) {
        setErrorFirma(res.error);
        return;
      }
      setLocal((l) => ({
        ...l,
        firmaFinal: { signer_role: "customer", context: "final", signer_name: f.nombre, signed_at: new Date().toISOString() },
      }));
      setModoCliente(false);
      setAviso("Firma guardada");
      router.refresh();
      irA(5);
    });
  }

  // --- Paso 5 · Destino y cierre ----------------------------------------------
  function completar() {
    setBanda(null);
    if (!r.destino) {
      setFaltaDestino(true);
      return;
    }
    if (r.estado === null || r.desperfecto === null) {
      irA(2);
      return;
    }
    const notes = notasCierreRetirada({
      estado: r.estado,
      desperfecto: r.desperfecto,
      desperfectoTexto: r.desperfectoTexto,
      notas: borrador.notas,
      destino: r.destino,
    });
    empezar(async () => {
      const res = await finishInstallationAction({
        installation_id: base.id,
        satisfaction_score: null,
        satisfaction_comment: null,
        notes,
        almacen_descarga_id: r.destino,
      }).catch(falloDeRed);
      if (!res.ok) {
        setBanda({ texto: res.error, reintentar: completar });
        return;
      }
      borrar();
      router.replace(`/asistente/parte/${base.id}?acuse=1` as never);
    });
  }

  // --- Pie (Un sitio para avanzar) --------------------------------------------
  let pie: { texto: string; accion: () => void; ocultarAtras?: boolean };
  if (paso > alcanzable) {
    pie = { texto: `Ir a ${etiquetaPaso(alcanzable)}`, accion: () => irA(alcanzable) };
  } else if (paso === 1) {
    if (empezado) pie = { texto: "Siguiente", accion: () => irA(2), ocultarAtras: true };
    else if (bloqueos[0])
      pie = {
        texto: bloqueos[0].corto,
        accion: () => {
          refBloqueos.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          refBloqueos.current?.focus({ preventScroll: true });
        },
        ocultarAtras: true,
      };
    else pie = { texto: "Empezar la retirada", accion: empezarRetirada, ocultarAtras: true };
  } else if (paso === 2) {
    pie = { texto: "Siguiente", accion: siguienteEstado };
  } else if (paso === 3) {
    pie = { texto: "Siguiente", accion: siguienteFotos };
  } else if (paso === 4) {
    pie = firmaFinal
      ? { texto: "Siguiente", accion: () => irA(5) }
      : {
          texto: "Pasar al cliente",
          accion: () => {
            setErrorFirma(null);
            setModoCliente(true);
          },
        };
  } else {
    pie = { texto: "Completar retirada", accion: completar };
  }

  if (modoCliente) {
    return (
      <ModoClienteFirma
        titulo="Firma de la retirada"
        frase={frase}
        nombreInicial={base.cliente.nombre === "Cliente" ? "" : base.cliente.nombre}
        dniInicial={base.cliente.nif ?? ""}
        pedirFirma
        conValoracion={false}
        valoracion={null}
        comentario=""
        onValoracion={() => undefined}
        onComentario={() => undefined}
        guardando={guardando}
        error={errorFirma}
        onTerminar={firmar}
        onDevolver={() => setModoCliente(false)}
      />
    );
  }

  // Sin paso en la URL y con el borrador aún sin leer: nada (evita pintar
  // el paso 1 un instante antes de saltar al bueno).
  if (!pasoEnUrl && (!cargado || (calculado > 1 && paso === 1))) return null;

  const llegada = {
    ...base,
    ...(local.gps ? { gps: local.gps, startedAt: local.startedAt ?? base.startedAt } : {}),
    items: datos.equipos.length
      ? datos.equipos.map((e, k) => ({ id: String(k), productId: "", nombre: e.nombre, cantidad: 1, serie: null }))
      : base.items,
  };
  const startedAt = local.startedAt ?? base.startedAt;
  const estadoTexto =
    status === "in_progress" ? <>En curso · {startedAt ? <Cronometro desde={startedAt} /> : null}</> : "Sin empezar";
  // Qué pasa con el stock (misma regla que el cierre en el servidor).
  const textoDescarga = r.destino
    ? textoPlanDevolucion(
        planDevolucionRetirada({
          destinoOrden: datos.destinoOrden,
          almacenElegido: r.destino,
          furgonetaId: datos.furgonetaId,
          almacenes: datos.almacenes.map((a) => ({ id: a.id, esFurgoneta: a.furgoneta })),
        }),
        (id) => datos.almacenes.find((a) => a.id === id)?.nombre ?? null,
      )
    : null;

  return (
    <Armazon
      migas={`Mi día › Retirada ${base.referencia}`}
      titulo={base.cliente.nombre}
      estadoGuardado={estadoTexto}
      textoClasico="Abrir parte clásico"
      faltan={cuantasFaltan(faltaItems)}
      unidadFaltan={["cosa", "cosas"]}
      salirHref={salirHref}
      clasicoHref={clasicoHref}
      barraPasos={
        <BarraPasos
          pasos={PASOS_RETIRADA}
          actual={paso}
          hechos={pasosHechosRetirada(estado)}
          visitados={visitados}
          onIr={(n) => {
            setBanda(null);
            irA(n);
          }}
        />
      }
      columnaDerecha={
        <ColumnaDerecha>
          <QueFalta items={faltaItems} />
          {paso !== 1 && <TarjetaCliente datos={base} compacta />}
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          onAtras={anterior}
          onSiguiente={pie.accion}
          textoSiguiente={pie.texto}
          ocultarAtras={pie.ocultarAtras}
          guardando={guardando}
        />
      }
      pasoKey={paso}
    >
      <BandaParte banda={banda} aviso={aviso} onQuitarAviso={() => setAviso(null)} />

      {paso > alcanzable ? (
        <TarjetaAsistente titulo="Todavía no">
          <p className="text-[15px] text-muted-foreground">Antes hay que terminar «{etiquetaPaso(alcanzable)}».</p>
        </TarjetaAsistente>
      ) : paso === 1 ? (
        <PasoLlegada ref={refBloqueos} datos={llegada} status={status} bloqueos={bloqueos} />
      ) : paso === 2 ? (
        <>
          <TarjetaAsistente titulo={datos.equipos.length === 1 ? "Equipo a retirar" : "Equipos a retirar"}>
            {datos.equipos.length === 0 ? (
              <p className="text-[15px] text-muted-foreground">La orden no detalla los equipos. Míralo en la ficha.</p>
            ) : (
              <ul className="space-y-2 text-[15px]">
                {datos.equipos.map((e, k) => (
                  <li key={k} className="flex items-start gap-2 text-foreground">
                    <Package aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">
                      {e.nombre}
                      {e.marca && <span className="block text-sm text-muted-foreground">Marcado como {e.marca}: no vuelve al almacén</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </TarjetaAsistente>

          <TarjetaAsistente className={cn(verErrores && r.estado === null && "border-destructive")}>
            <p id="retirada-estado" className="text-base font-semibold text-foreground">
              ¿En qué estado está el equipo?
            </p>
            <div role="radiogroup" aria-labelledby="retirada-estado" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {ESTADOS_EQUIPO.map((e) => {
                const Icono = ICONO_ESTADO[e.valor];
                return (
                  <BotonTipo
                    key={e.valor}
                    marcado={r.estado === e.valor}
                    onClick={() => cambiarR({ estado: e.valor })}
                    icono={<Icono aria-hidden className="h-5 w-5 shrink-0" />}
                  >
                    {e.texto}
                  </BotonTipo>
                );
              })}
            </div>
            {verErrores && r.estado === null && <p className="mt-2 text-sm font-medium text-destructive">Falta: contestar</p>}
          </TarjetaAsistente>

          <Pregunta
            id="retirada-desperfecto"
            texto="¿El cliente ha provocado desperfectos al equipo?"
            ayuda="Daños que no son del uso normal: golpes, modificaciones o piezas que faltan."
            valor={r.desperfecto}
            onValor={(v) => cambiarR({ desperfecto: v })}
            error={verErrores && r.desperfecto === null}
          />
          {r.desperfecto === true && (
            <TarjetaAsistente>
              <Campo id="retirada-desperfecto-texto" etiqueta="Describe el desperfecto" opcional>
                <textarea
                  id="retirada-desperfecto-texto"
                  rows={3}
                  value={r.desperfectoTexto}
                  onChange={(e) => cambiarR({ desperfectoTexto: e.target.value })}
                  placeholder="Tipo, dónde está y valoración aproximada"
                  className={AREA}
                />
              </Campo>
              <p className="mt-1.5 text-sm text-muted-foreground">Se queda en este dispositivo hasta que completes.</p>
            </TarjetaAsistente>
          )}
        </>
      ) : paso === 3 ? (
        <FotosParte
          fotosServidor={fotosServidor}
          locales={fotos.locales}
          onHacer={(c, f) => void fotos.hacerFoto(c, f)}
          onReintentar={fotos.reintentar}
          faltan={null}
          otrosBotones={[
            { categoria: "equipment", texto: "Equipo retirado", falta: faltaFoto },
            { categoria: "extra", texto: "Cómo queda", falta: false },
            { categoria: "damage", texto: "Desperfecto", falta: false },
          ]}
          ayuda="Hace falta al menos una: del equipo retirado, de cómo queda el sitio o del desperfecto."
          textoFalta={faltaFoto ? "al menos una foto" : null}
        />
      ) : paso === 4 ? (
        <>
          <TarjetaAsistente titulo="Firma del cliente">
            {firmaFinal ? (
              <p className="flex items-start gap-2 text-[15px] text-foreground">
                <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                Firmado por {firmaFinal.signer_name} a las {hora(firmaFinal.signed_at)}
              </p>
            ) : (
              <>
                <p className="text-[15px] text-foreground">{frase}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Pulsa «Pasar al cliente» y dale el dispositivo. Verá qué firma, con su nombre ya puesto.
                </p>
              </>
            )}
          </TarjetaAsistente>
          {firmaFinal && (
            <button
              type="button"
              onClick={() => {
                setErrorFirma(null);
                setModoCliente(true);
              }}
              className={cn(
                "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
                PULSACION,
              )}
            >
              <PenLine aria-hidden className="h-5 w-5" />
              Repetir la firma
            </button>
          )}
        </>
      ) : (
        <>
          <TarjetaAsistente titulo="¿Dónde descargas el equipo?" className={cn(faltaDestino && !r.destino && "border-destructive")}>
            {datos.almacenes.length === 0 ? (
              <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                No hay almacenes. Pide al admin que cree al menos uno.
              </p>
            ) : (
              <div role="radiogroup" aria-label="Almacén de descarga" className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {datos.almacenes.map((a) => {
                  const marcado = r.destino === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="radio"
                      aria-checked={marcado}
                      onClick={() => {
                        cambiarR({ destino: a.id });
                        setFaltaDestino(false);
                      }}
                      className={cn(
                        "flex min-h-14 min-w-0 items-center gap-3 rounded-xl border px-4 py-2 text-left text-base font-medium",
                        marcado ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "border-border bg-card text-foreground",
                        PULSACION,
                      )}
                    >
                      <Warehouse aria-hidden className={cn("h-5 w-5 shrink-0", marcado ? "text-primary" : "text-muted-foreground")} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words">{a.nombre}</span>
                        {(a.usados || a.id === datos.destinoOrden || a.id === datos.furgonetaId) && (
                          <span className="block text-sm font-normal text-muted-foreground">
                            {[
                              a.id === datos.destinoOrden && "El de la orden",
                              a.id === datos.furgonetaId && "Tu furgoneta",
                              a.usados && "Almacén de usados",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </span>
                      {marcado && <CheckCircle2 aria-hidden className="h-5 w-5 shrink-0 text-primary" />}
                    </button>
                  );
                })}
              </div>
            )}
            {faltaDestino && !r.destino && <p className="mt-2 text-sm font-medium text-destructive">Falta: elegir el almacén</p>}
            {textoDescarga && (
              <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
                <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0">{textoDescarga}</span>
              </p>
            )}
          </TarjetaAsistente>

          <TarjetaAsistente>
            <Campo id="retirada-notas" etiqueta="Notas finales" opcional>
              <textarea
                id="retirada-notas"
                rows={3}
                value={borrador.notas}
                onChange={(e) => cambiar({ notas: e.target.value })}
                placeholder="Observaciones de la retirada"
                className={AREA}
              />
            </Campo>
            <p className="mt-1.5 text-sm text-muted-foreground">Se quedan en este dispositivo hasta que completes.</p>
          </TarjetaAsistente>
        </>
      )}
    </Armazon>
  );
}
