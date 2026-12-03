"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ClipboardList, RotateCw, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Armazon } from "@/modules/asistente/armazon";
import { BarraPasos } from "@/modules/asistente/barra-pasos";
import { PieAccion } from "@/modules/asistente/pie-accion";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { usePasoUrl } from "@/modules/asistente/use-paso-url";
import {
  finishInstallationAction,
  resumeInstallationAction,
  setInstallationInitialStateAction,
  startInstallationAction,
  updateContractMaintenanceScheduleAction,
} from "@/modules/installations/wizard-actions";
import { saveInstallationSignatureAction, type InstallationPhoto } from "@/modules/installations/client-actions";
import { cobrosPendientesAlCerrar } from "@/modules/installations/cobros-gestionados";
import { DialogoSinCobrar } from "@/modules/installations/dialogo-sin-cobrar";
import { OrigenStockCierre } from "@/modules/installations/origen-stock-cierre";
import { InstallationAidsPanel } from "@/modules/installations/installation-aids-panel";
import { MaintenancePlanPicker } from "@/modules/maintenance-plans/plan-picker";
import { pagosDelAlcance, type AlcanceCobro } from "@/modules/contracts/instalaciones-por-direccion";
import type { DatosParte, FirmaParte } from "./datos-servidor";
import {
  PASOS_PARTE,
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
import { PasoCobro } from "./paso-cobro";
import { ModoClienteFirma, PasoFirma } from "./paso-firma";
import { PasoCierre } from "./paso-cierre";
import { errorMantenimiento, fraseConformidad, type MantElegido } from "./cierre";
import { claveBorrador, useBorradorParte } from "./borrador";

function etiquetaPaso(n: number): string {
  return PASOS_PARTE.find((p) => p.id === n)?.etiqueta ?? `paso ${n}`;
}

type Banda = { texto: string; reintentar?: () => void };

/** Lo que se sabe en el dispositivo antes de que el servidor lo relea. */
type Local = {
  status?: string;
  startedAt?: string;
  gps?: GpsInicio;
  firmaInicial?: FirmaParte;
  firmaFinal?: FirmaParte;
};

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
  // Firma final y valoración (modo cliente): «firma» pide las dos;
  // «valoracion», solo la valoración (la firma ya está, p. ej. del clásico).
  const [modoFirma, setModoFirma] = useState<null | "firma" | "valoracion">(null);
  const [errorFirmaFinal, setErrorFirmaFinal] = useState<string | null>(null);
  // Cierre.
  const { borrador, cambiar: cambiarBorrador, borrar: borrarBorrador } = useBorradorParte(
    claveBorrador(datos.companyId, datos.userId, datos.id),
  );
  const [mant, setMant] = useState<MantElegido>(() =>
    datos.mantenimiento.tipo === "por_contrato"
      ? { periodicidad: datos.mantenimiento.periodicidad, meses: String(datos.mantenimiento.meses) }
      : { periodicidad: 6, meses: "12" },
  );
  const [verErrorMant, setVerErrorMant] = useState(false);
  const [origenes, setOrigenes] = useState<Record<string, string>>({});
  const [sinCobrarAbierto, setSinCobrarAbierto] = useState(false);
  const [pagosOficina, setPagosOficina] = useState<string[]>([]);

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
  const firmas = [
    ...datos.firmas,
    ...(local.firmaInicial ? [local.firmaInicial] : []),
    ...(local.firmaFinal ? [local.firmaFinal] : []),
  ];

  // Cobro: el alcance elegido (varias direcciones) va en el borrador local.
  const alcance: AlcanceCobro = borrador.alcance;
  const pagosVisibles = datos.lineasDeEsta
    ? pagosDelAlcance(datos.pagosTodos, new Set(datos.lineasDeEsta), alcance)
    : datos.pagos;
  const pendientesFuera = datos.lineasDeEsta
    ? datos.pagosTodos.filter((p) => !pagosVisibles.includes(p) && p.status === "pending")
    : [];

  const estado = estadoDesdeDatos({ ...datos, status, firmas, fotos: fotosServidor, pagos: pagosVisibles });
  const { alcanzable } = pasoDeParte(estado);
  const valorada = borrador.valoracion != null;
  // La valoración no llega al servidor hasta el cierre (5.9): se añade aquí,
  // no en `queFaltaParte`, que solo lee lo del servidor.
  const faltaItems = [
    ...queFaltaParte(estado),
    { clave: "valoracion", texto: "Valoración del cliente", hecho: valorada },
  ];
  const bloqueos = bloqueosInicio({
    status,
    contratoId: datos.contratoId,
    contratoEstado: datos.contratoEstado,
    contratoFirmadoEn: datos.contratoFirmadoEn ?? null,
    incidenciaAbierta: datos.incidenciaAbierta,
    scheduledAt: datos.scheduledAt,
    ahora,
  });
  const firmaInicial = firmas.find((f) => f.signer_role === "customer" && f.context === "initial_state");
  const firmaFinal = [...firmas].reverse().find((f) => f.signer_role === "customer" && f.context === "final");
  const totalEquipos = datos.items.reduce((s, x) => s + x.cantidad, 0);
  const frase = fraseConformidad(totalEquipos, datos.direccion?.texto ?? null);
  const errorMant = datos.mantenimiento.tipo === "por_contrato" ? errorMantenimiento(mant) : null;
  const sinCobrar = cobrosPendientesAlCerrar(pagosVisibles, pagosOficina);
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

  // --- Paso 5 · Firma y valoración (modo cliente) ---------------------------
  function abrirModoFirma(modo: "firma" | "valoracion") {
    setBanda(null);
    setErrorFirmaFinal(null);
    setModoFirma(modo);
  }

  function terminarModoCliente(f: { nombre: string; dni: string; firma: string } | null) {
    setErrorFirmaFinal(null);
    if (!f) {
      // Solo valoración: ya está en el borrador local.
      setModoFirma(null);
      setAviso("Valoración guardada en este dispositivo");
      if (paso === 5) irA(6);
      return;
    }
    empezar(async () => {
      const r = await saveInstallationSignatureAction({
        installation_id: datos.id,
        signer_role: "customer",
        signer_name: f.nombre,
        signer_tax_id: f.dni || null,
        signature_data_url: f.firma,
        context: "final",
      }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Sin conexión" }));
      if (!r.ok) {
        setErrorFirmaFinal(r.error);
        return;
      }
      setLocal((l) => ({
        ...l,
        firmaFinal: { signer_role: "customer", context: "final", signer_name: f.nombre, signed_at: new Date().toISOString() },
      }));
      setModoFirma(null);
      hecho("Firma guardada");
      irA(6);
    });
  }

  // --- Paso 6 · Cierre --------------------------------------------------------
  // Mismo orden que el clásico (`finish` → «Te vas sin cobrar» → periodicidad
  // → `finishInstallationAction`), con los campos de mantenimiento dentro del
  // paso en vez de en una ventana.
  function completar() {
    setBanda(null);
    if (errorMant) {
      setVerErrorMant(true);
      return;
    }
    if (sinCobrar.restantes.length > 0) {
      setSinCobrarAbierto(true);
      return;
    }
    cerrar(pagosOficina);
  }

  function dejarParaOficina() {
    const ids = cobrosPendientesAlCerrar(pagosVisibles).pendientes.map((p) => p.id);
    setPagosOficina(ids);
    setSinCobrarAbierto(false);
    cerrar(ids);
  }

  function cerrar(oficina: string[]) {
    setBanda(null);
    empezar(async () => {
      const fallo = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Sin conexión" });
      if (datos.mantenimiento.tipo === "por_contrato") {
        const m = await updateContractMaintenanceScheduleAction({
          installation_id: datos.id,
          periodicity_months: mant.periodicidad,
          months_included: Number(mant.meses),
        }).catch(fallo);
        if (!m.ok) {
          setBanda({ texto: m.error, reintentar: () => cerrar(oficina) });
          return;
        }
      }
      const r = await finishInstallationAction({
        installation_id: datos.id,
        satisfaction_score: borrador.valoracion,
        satisfaction_comment: borrador.comentario.trim() || null,
        notes: borrador.notas.trim() || null,
        pagos_en_oficina: oficina,
        alcance_cobro: datos.lineasDeEsta ? alcance : null,
        origenes_stock: Object.entries(origenes).map(([product_id, warehouse_id]) => ({ product_id, warehouse_id })),
      }).catch(fallo);
      if (!r.ok) {
        setBanda({ texto: r.error, reintentar: () => cerrar(oficina) });
        return;
      }
      // Cerrada: fuera el borrador local y al acuse, leído del servidor.
      borrarBorrador();
      router.replace(`/asistente/parte/${datos.id}?acuse=1` as never);
    });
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
  } else if (paso === 4) {
    // El cobro no frena (respuesta 1): se puede dejar para después.
    pie = { texto: "Siguiente", accion: () => irA(5) };
  } else if (paso === 5) {
    if (!firmaFinal) pie = { texto: "Pasar al cliente", accion: () => abrirModoFirma("firma") };
    else if (!valorada) pie = { texto: "Pasar al cliente", accion: () => abrirModoFirma("valoracion") };
    else pie = { texto: "Siguiente", accion: () => irA(6) };
  } else if (!valorada) {
    pie = { texto: "Pedir la valoración", accion: () => abrirModoFirma("valoracion") };
  } else {
    pie = { texto: "Completar instalación", accion: completar };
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

  if (modoFirma) {
    return (
      <ModoClienteFirma
        frase={frase}
        nombreInicial={datos.cliente.nombre === "Cliente" ? "" : datos.cliente.nombre}
        dniInicial={datos.cliente.nif ?? ""}
        pedirFirma={modoFirma === "firma"}
        valoracion={borrador.valoracion}
        comentario={borrador.comentario}
        onValoracion={(v) => cambiarBorrador({ valoracion: v })}
        onComentario={(t) => cambiarBorrador({ comentario: t })}
        guardando={guardando}
        error={errorFirmaFinal}
        onTerminar={terminarModoCliente}
        onDevolver={() => setModoFirma(null)}
      />
    );
  }

  const datosVista: DatosParte = local.gps
    ? { ...datos, gps: local.gps, startedAt: local.startedAt ?? datos.startedAt }
    : datos;

  return (
    <>
      <Armazon
        migas={`Mi día › Instalación ${datos.referencia}`}
        titulo={datos.cliente.nombre}
        estadoGuardado={estadoTexto}
        textoClasico="Abrir parte clásico"
        faltan={cuantasFaltan(faltaItems)}
        unidadFaltan={["cosa", "cosas"]}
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
          <>
            {/* Manuales del equipo y avisos del admin, como en el clásico. */}
            <InstallationAidsPanel installationId={datos.id} showOnMount={status === "in_progress"} />
            <PasoLlegada ref={refBloqueos} datos={datosVista} status={status} bloqueos={bloqueos} />
          </>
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
        ) : paso === 3 ? (
          <PasoEquipos datos={datos} fotosServidor={fotosServidor} fotos={fotos} faltan={faltanFotos} />
        ) : paso === 4 ? (
          <PasoCobro
            pagos={pagosVisibles}
            conAlcance={!!datos.lineasDeEsta}
            alcance={alcance}
            onAlcance={(a) => cambiarBorrador({ alcance: a })}
            pendientesFuera={{ n: pendientesFuera.length, cents: pendientesFuera.reduce((s, p) => s + p.amount_cents, 0) }}
            puedeEditar={datos.puedeEditarCobros}
            onHecho={hecho}
          />
        ) : paso === 5 ? (
          <PasoFirma
            firmaFinal={firmaFinal ? { nombre: firmaFinal.signer_name, cuando: firmaFinal.signed_at } : null}
            valorada={valorada}
            frase={frase}
            onRepetir={() => abrirModoFirma("firma")}
          />
        ) : (
          <PasoCierre
            mantenimiento={datos.mantenimiento}
            mant={mant}
            onMant={setMant}
            errorMant={verErrorMant ? errorMant : null}
            oferta={
              datos.mantenimiento.tipo === "oferta" && datos.customerId ? (
                <MaintenancePlanPicker
                  customerId={datos.customerId}
                  plans={datos.mantenimiento.planes}
                  sourceInstallationId={datos.id}
                  sourceContractId={datos.contratoId}
                />
              ) : null
            }
            origen={<OrigenStockCierre installationId={datos.id} valor={origenes} onCambio={setOrigenes} />}
            notas={borrador.notas}
            onNotas={(t) => cambiarBorrador({ notas: t })}
            pendientes={{ cobroCents: sinCobrar.restantes.reduce((s, p) => s + p.amount_cents, 0) }}
          />
        )}
      </Armazon>
      {sinCobrarAbierto && (
        <DialogoSinCobrar
          pagos={sinCobrar.restantes}
          pendiente={guardando}
          onCobrar={() => {
            setSinCobrarAbierto(false);
            irA(4);
          }}
          onOficina={dejarParaOficina}
          onCerrar={() => setSinCobrarAbierto(false)}
        />
      )}
    </>
  );
}
