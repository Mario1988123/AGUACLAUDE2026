"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ClipboardList, ExternalLink, RotateCw, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Armazon } from "@/modules/asistente/armazon";
import { BarraPasos } from "@/modules/asistente/barra-pasos";
import { PieAccion } from "@/modules/asistente/pie-accion";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { usePasoUrl } from "@/modules/asistente/use-paso-url";
import {
  resumeInstallationAction,
  setInstallationInitialStateAction,
  startInstallationAction,
} from "@/modules/installations/wizard-actions";
import { saveInstallationSignatureAction, type InstallationPhoto } from "@/modules/installations/client-actions";
import type { DatosParte, FirmaParte } from "./datos-servidor";
import {
  PASOS_PARTE,
  ULTIMO_PASO_HECHO_AQUI,
  bloqueosInicio,
  cuantasFaltan,
  estadoDesdeDatos,
  pasoDeParte,
  pasosHechos,
  queFaltaParte,
  sitioPideFirma,
  type GpsInicio,
} from "./estado";
import { AccionesCabecera, Cronometro, PULSACION } from "./cabecera-parte";
import { PasoLlegada, TarjetaCliente } from "./paso-llegada";
import { ModoClienteSitio, PasoSitio, type RespuestasSitio } from "./paso-sitio";
import { PasoEquipos, useFotosParte } from "./paso-equipos";

function etiquetaPaso(n: number): string {
  return PASOS_PARTE.find((p) => p.id === n)?.etiqueta ?? `paso ${n}`;
}

type Banda = { texto: string; reintentar?: () => void };

/** Lo que se sabe en el dispositivo antes de que el servidor lo relea. */
type Local = { status?: string; startedAt?: string; gps?: GpsInicio; firmaInicial?: FirmaParte };

const TOTAL_PASOS = PASOS_PARTE.length;

/**
 * Parte nuevo del técnico (fases 2 y 3 de docs/DISENO_INSTALACIONES_MOVIL.md).
 * Misma lógica que el parte clásico, otra presentación: llama a las mismas
 * acciones y el paso se calcula de lo que hay en el servidor.
 */
export function PartePantalla({
  datos,
  clasicoHref,
  salirHref,
  ahora,
}: {
  datos: DatosParte;
  clasicoHref: string;
  salirHref: string;
  /** Hora del servidor al pintar (para la ventana de ±24 h, sin desajuste). */
  ahora: number;
}) {
  const router = useRouter();
  const { paso, irA, anterior } = usePasoUrl(TOTAL_PASOS);
  const [guardando, empezar] = useTransition();
  const [banda, setBanda] = useState<Banda | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [local, setLocal] = useState<Local>({});
  const [fotosNuevas, setFotosNuevas] = useState<InstallationPhoto[]>([]);
  const [respuestas, setRespuestas] = useState<RespuestasSitio>({
    dano: datos.hasPreviousDamage,
    agujero: datos.needsCountertopDrilling,
  });
  const [erroresSitio, setErroresSitio] = useState(false);
  const [modoCliente, setModoCliente] = useState(false);
  const [errorFirma, setErrorFirma] = useState<string | null>(null);
  const [faltanFotos, setFaltanFotos] = useState<{ equipo: boolean; conexion: boolean } | null>(null);
  const refBloqueos = useRef<HTMLDivElement>(null);

  // Cuando el servidor relee, manda él (El servidor manda).
  useEffect(() => {
    setLocal({});
  }, [datos]);

  const fotos = useFotosParte(datos.id, (f) => {
    setFotosNuevas((x) => [f, ...x]);
    router.refresh();
  });

  const status = local.status ?? datos.status;
  const fotosServidor = useMemo(() => {
    const vistas = new Set(datos.fotos.map((f) => f.id));
    return [...fotosNuevas.filter((f) => !vistas.has(f.id)), ...datos.fotos];
  }, [datos.fotos, fotosNuevas]);
  const firmas = local.firmaInicial ? [...datos.firmas, local.firmaInicial] : datos.firmas;

  const estado = estadoDesdeDatos({ ...datos, status, firmas, fotos: fotosServidor });
  const { alcanzable } = pasoDeParte(estado);
  const faltaItems = queFaltaParte(estado);
  const bloqueos = bloqueosInicio({
    status,
    contratoId: datos.contratoId,
    contratoEstado: datos.contratoEstado,
    incidenciaAbierta: datos.incidenciaAbierta,
    scheduledAt: datos.scheduledAt,
    ahora,
  });
  const firmaInicial = firmas.find((f) => f.signer_role === "customer" && f.context === "initial_state");
  const empezado = status === "in_progress" || status === "paused";
  const visitados = useMemo(() => new Set(Array.from({ length: alcanzable }, (_, i) => i + 1)), [alcanzable]);

  function hecho(texto: string) {
    setBanda(null);
    setAviso(texto);
    router.refresh();
  }

  // --- Paso 1 · Empezar el parte -------------------------------------------
  function empezarParte() {
    setBanda(null);
    const llamar = (lat: number | null, lng: number | null) =>
      empezar(async () => {
        const r = await startInstallationAction({ installation_id: datos.id, geo_lat: lat, geo_lng: lng }).catch(
          (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Sin conexión" }),
        );
        if (!r.ok) {
          setBanda({ texto: r.error, reintentar: empezarParte });
          return;
        }
        // El resultado del GPS se queda escrito en el paso 1 (no es un aviso).
        setLocal({
          status: "in_progress",
          startedAt: new Date().toISOString(),
          gps: { lat, lng, metros: r.meters, lejos: r.far },
        });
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

  function reanudar() {
    setBanda(null);
    empezar(async () => {
      const r = await resumeInstallationAction(datos.id).catch((e: unknown) => ({
        ok: false as const,
        error: e instanceof Error ? e.message : "Sin conexión",
      }));
      if (!r.ok) {
        setBanda({ texto: r.error, reintentar: reanudar });
        return;
      }
      setLocal((l) => ({ ...l, status: "in_progress" }));
      hecho("Parte reanudado");
    });
  }

  // --- Paso 2 · Estado del sitio -------------------------------------------
  const sitioCambiado =
    respuestas.dano !== datos.hasPreviousDamage || respuestas.agujero !== datos.needsCountertopDrilling;

  async function guardarSitio(): Promise<boolean> {
    if (respuestas.dano === null || respuestas.agujero === null) return false;
    if (!sitioCambiado) return true;
    const r = await setInstallationInitialStateAction({
      installation_id: datos.id,
      has_previous_damage: respuestas.dano,
      needs_countertop_drilling: respuestas.agujero,
    }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Sin conexión" }));
    if (!r.ok) {
      setBanda({ texto: r.error, reintentar: siguienteSitio });
      return false;
    }
    return true;
  }

  function siguienteSitio() {
    setBanda(null);
    if (respuestas.dano === null || respuestas.agujero === null) {
      setErroresSitio(true);
      return;
    }
    const pideFirma = sitioPideFirma({ has_previous_damage: respuestas.dano, needs_countertop_drilling: respuestas.agujero });
    empezar(async () => {
      if (!(await guardarSitio())) return;
      router.refresh();
      if (pideFirma && !firmaInicial) {
        setErroresSitio(false);
        setErrorFirma(null);
        setModoCliente(true);
        return;
      }
      irA(3);
    });
  }

  function firmarSitio(nombre: string, firma: string) {
    setErrorFirma(null);
    empezar(async () => {
      const r = await saveInstallationSignatureAction({
        installation_id: datos.id,
        signer_role: "customer",
        signer_name: nombre,
        signer_tax_id: null,
        signature_data_url: firma,
        context: "initial_state",
      }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Sin conexión" }));
      if (!r.ok) {
        setErrorFirma(r.error);
        return;
      }
      setLocal((l) => ({
        ...l,
        firmaInicial: { signer_role: "customer", context: "initial_state", signer_name: nombre, signed_at: new Date().toISOString() },
      }));
      setModoCliente(false);
      hecho("Firma guardada");
    });
  }

  // --- Paso 3 · Equipos y fotos --------------------------------------------
  function siguienteEquipos() {
    const f = {
      equipo: !fotosServidor.some((x) => x.category === "equipment"),
      conexion: !fotosServidor.some((x) => x.category === "connection"),
    };
    if (f.equipo || f.conexion) {
      setFaltanFotos(f);
      return;
    }
    setFaltanFotos(null);
    irA(4);
  }

  // --- Pie (Un sitio para avanzar) -----------------------------------------
  let pie: { texto: string; accion: () => void; ocultarAtras?: boolean };
  if (status === "paused") {
    pie = { texto: "Reanudar", accion: reanudar, ocultarAtras: true };
  } else if (status === "incident_pending") {
    pie = { texto: "Volver a Mi día", accion: () => router.push(salirHref as never), ocultarAtras: true };
  } else if (paso > alcanzable) {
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
    else pie = { texto: "Empezar el parte", accion: empezarParte, ocultarAtras: true };
  } else if (paso === 2) {
    const pideFirma = respuestas.dano === true || respuestas.agujero === true;
    pie = { texto: pideFirma && !firmaInicial ? "Pasar al cliente" : "Siguiente", accion: siguienteSitio };
  } else if (paso === 3) {
    pie = { texto: "Siguiente", accion: siguienteEquipos };
  } else {
    pie = { texto: "Abrir parte clásico", accion: () => router.push(clasicoHref as never) };
  }

  const estadoTexto =
    status === "in_progress" ? (
      <>
        En curso · {local.startedAt || datos.startedAt ? <Cronometro desde={(local.startedAt ?? datos.startedAt)!} /> : null}
      </>
    ) : status === "paused" ? (
      "En pausa"
    ) : status === "incident_pending" ? (
      "Parado por incidencia"
    ) : (
      "Sin empezar"
    );

  if (modoCliente) {
    return (
      <ModoClienteSitio
        respuestas={respuestas}
        nombreInicial={datos.cliente.nombre === "Cliente" ? "" : datos.cliente.nombre}
        direccion={datos.direccion?.texto ?? null}
        guardando={guardando}
        error={errorFirma}
        onFirmar={firmarSitio}
        onDevolver={() => setModoCliente(false)}
      />
    );
  }

  const datosVista: DatosParte = local.gps
    ? { ...datos, gps: local.gps, startedAt: local.startedAt ?? datos.startedAt }
    : datos;

  return (
    <Armazon
      migas={`Mi día › Instalación ${datos.referencia}`}
      titulo={datos.cliente.nombre}
      estadoGuardado={estadoTexto}
      textoClasico="Abrir parte clásico"
      faltan={cuantasFaltan(faltaItems)}
      salirHref={salirHref}
      clasicoHref={clasicoHref}
      accionesCabecera={
        status !== "incident_pending" ? (
          <AccionesCabecera installationId={datos.id} status={status} onHecho={hecho} />
        ) : undefined
      }
      barraPasos={
        <BarraPasos
          pasos={PASOS_PARTE}
          actual={paso}
          hechos={pasosHechos(estado)}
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
          {paso !== 1 && <TarjetaCliente datos={datos} compacta />}
          {datos.notasOficina && (
            <TarjetaAsistente titulo="Notas de la oficina">
              <p className="flex items-start gap-2 text-[15px] whitespace-pre-line text-foreground">
                <ClipboardList aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">{datos.notasOficina}</span>
              </p>
            </TarjetaAsistente>
          )}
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
      {banda && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive bg-destructive/5 p-4">
          <AlertTriangle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">No se ha guardado</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{banda.texto}</p>
          </div>
          {banda.reintentar && (
            <button
              type="button"
              onClick={banda.reintentar}
              className={cn(
                "flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground",
                PULSACION,
              )}
            >
              <RotateCw aria-hidden className="h-4 w-4" />
              Reintentar
            </button>
          )}
        </div>
      )}
      {aviso && !banda && (
        <div role="status" className="flex items-center gap-2 rounded-2xl border border-border bg-card px-4 py-2 text-sm text-foreground">
          <span className="min-w-0 flex-1">{aviso}</span>
          <button
            type="button"
            onClick={() => setAviso(null)}
            aria-label="Quitar aviso"
            className="-mr-2 flex h-12 w-12 items-center justify-center rounded-xl text-muted-foreground"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
      )}

      {status === "incident_pending" ? (
        <TarjetaAsistente titulo="Parte parado por una incidencia">
          <p className="text-[15px] text-muted-foreground">
            La instalación queda pendiente de reagendar. La oficina te dirá cuándo volver.
          </p>
        </TarjetaAsistente>
      ) : status === "paused" ? (
        <TarjetaAsistente titulo="En pausa">
          <p className="text-[15px] text-muted-foreground">
            Lo hecho está guardado. Pulsa «Reanudar» para seguir donde lo dejaste.
          </p>
        </TarjetaAsistente>
      ) : paso > alcanzable ? (
        <TarjetaAsistente titulo="Todavía no">
          <p className="text-[15px] text-muted-foreground">
            Antes hay que terminar «{etiquetaPaso(alcanzable)}».
          </p>
        </TarjetaAsistente>
      ) : paso === 1 ? (
        <PasoLlegada ref={refBloqueos} datos={datosVista} status={status} bloqueos={bloqueos} />
      ) : paso === 2 ? (
        <PasoSitio
          respuestas={respuestas}
          onRespuestas={(r) => {
            setRespuestas(r);
            if (r.dano !== null && r.agujero !== null) setErroresSitio(false);
          }}
          firmaInicial={firmaInicial ? { nombre: firmaInicial.signer_name, cuando: firmaInicial.signed_at } : null}
          conErrores={erroresSitio}
        />
      ) : paso <= ULTIMO_PASO_HECHO_AQUI ? (
        <PasoEquipos datos={datos} fotosServidor={fotosServidor} fotos={fotos} faltan={faltanFotos} />
      ) : (
        <SigueEnClasico clasicoHref={clasicoHref} paso={paso} />
      )}
    </Armazon>
  );
}

/** Pasos 4–6, hasta la siguiente tanda: se siguen en el parte clásico. */
function SigueEnClasico({ clasicoHref, paso }: { clasicoHref: string; paso: number }) {
  return (
    <TarjetaAsistente titulo="Sigue en el parte clásico">
      <p className="text-[15px] text-foreground">
        {paso === 4 ? "El cobro" : paso === 5 ? "La firma del cliente" : "El cierre"}, por ahora, se hace en el parte clásico.
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        Lo que has hecho aquí ya está guardado y allí lo verás igual.
      </p>
      <Link
        href={clasicoHref as never}
        prefetch={false}
        className="mt-3 inline-flex min-h-12 items-center gap-1.5 text-[15px] font-medium text-foreground underline underline-offset-2"
      >
        <ExternalLink aria-hidden className="h-4 w-4" />
        Abrir parte clásico
      </Link>
    </TarjetaAsistente>
  );
}
