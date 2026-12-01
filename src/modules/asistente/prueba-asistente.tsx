"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, RotateCcw, UserPlus } from "lucide-react";
import { createFreeTrialSafeAction } from "@/modules/free-trials/actions";
import { Armazon } from "./armazon";
import { BarraPasos } from "./barra-pasos";
import type { BloqueDireccionRef } from "./bloque-direccion";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "./columna-derecha";
import { PieAccion } from "./pie-accion";
import { direccionVacia, entradaDireccion, erroresDireccion, type DireccionForm } from "./paso-datos";
import { guardarDireccionPruebaAction } from "./paso-prueba-actions";
import { PasoCuando, PasoDonde, PasoEquipos, PasoResumen, PruebaCreada } from "./paso-prueba-pantalla";
import type { DatosPrueba } from "./paso-prueba-servidor";
import {
  PASOS_PRUEBA_RECORRIDO,
  direccionDePrueba,
  entradaCrearPrueba,
  erroresPrueba,
  queFaltaPrueba,
  estadoInicialPrueba,
  type CampoPrueba,
  type DireccionPrueba,
  type EstadoPrueba,
} from "./paso-prueba";
import { cuantasFaltan } from "./que-falta";
import type { ModoAlta } from "./tipos";
import { usePasoUrl } from "./use-paso-url";
import { rutaClasicaPruebaAsistente } from "./entradas";

type ErrorServidor = { titulo: string; texto: string; reintentar: () => void };

function horaCorta(d: Date): string {
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

const PASOS = PASOS_PRUEBA_RECORRIDO;

/**
 * Selector «Prueba» del asistente AS (fase 10): Dónde → Equipos → Cuándo
 * puede → Resumen y crear con `createFreeTrialSafeAction`, la acción del
 * formulario clásico. La dirección nueva se guarda en el servidor al pulsar
 * «Siguiente»; equipos, días y notas viven en la pantalla hasta crear la
 * prueba (sin borrador sin conexión). Fecha e instalador no salen: los pone
 * quien agenda, en la ficha clásica de la prueba.
 */
export function PruebaAsistente({
  datos,
  puedeAgendar,
  salirHref,
}: {
  /** null = no hay lead ni cliente, o el usuario no lo ve. */
  datos: DatosPrueba | null;
  puedeAgendar: boolean;
  salirHref: string;
}) {
  const router = useRouter();
  const { paso, irA, anterior, esPrimero } = usePasoUrl(PASOS.length);
  const [visitados, setVisitados] = useState<Set<number>>(() => new Set([1]));
  const [intentados, setIntentados] = useState<Set<number>>(() => new Set());
  const [direcciones, setDirecciones] = useState<DireccionPrueba[]>(datos?.direcciones ?? []);
  const [estado, setEstadoRaw] = useState<EstadoPrueba>(() =>
    estadoInicialPrueba(datos?.direcciones ?? [], datos?.duracionDias ?? 30),
  );
  const [nueva, setNuevaRaw] = useState<DireccionForm>(() => direccionVacia("home"));
  const [guardando, setGuardando] = useState(false);
  const [guardadoA, setGuardadoA] = useState<Date | null>(null);
  const [errorServidor, setErrorServidor] = useState<ErrorServidor | null>(null);
  const [creadaId, setCreadaId] = useState<string | null>(null);
  // Condiciones del albarán: precargadas de la empresa y editables SOLO para
  // esta prueba, como en el clásico (decisión de Mario, 01-12).
  const [condiciones, setCondiciones] = useState<string>(datos?.condiciones ?? "");

  const bloqueRef = useRef<BloqueDireccionRef>(null);
  const primeraDirRef = useRef<HTMLButtonElement>(null);
  const buscarRef = useRef<HTMLInputElement>(null);
  const duracionRef = useRef<HTMLInputElement>(null);
  const disponibilidadRef = useRef<HTMLDivElement>(null);

  const setEstado = useCallback((f: (e: EstadoPrueba) => EstadoPrueba) => setEstadoRaw(f), []);
  const setNueva = useCallback((p: Partial<DireccionForm>) => setNuevaRaw((d) => ({ ...d, ...p })), []);

  useEffect(() => {
    setVisitados((v) => (v.has(paso) ? v : new Set(v).add(paso)));
  }, [paso]);

  const errores = useMemo(() => erroresPrueba(estado, puedeAgendar), [estado, puedeAgendar]);
  const primerPasoConError = (hasta: number) => errores.find((e) => e.paso < hasta)?.paso ?? null;

  // Entrar directo a ?paso=3 (o recargar) pierde lo que no estaba guardado:
  // se vuelve al primer paso que falte, una sola vez al abrir.
  const revisadoAlAbrir = useRef(false);
  useEffect(() => {
    if (revisadoAlAbrir.current || !datos) return;
    revisadoAlAbrir.current = true;
    const falta = primerPasoConError(paso);
    if (falta !== null && falta < paso) irA(falta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errorDe = (c: CampoPrueba, p: number) =>
    intentados.has(p) ? (errores.find((e) => e.campo === c)?.texto ?? null) : null;
  const erroresNueva = intentados.has(1) ? erroresDireccion(nueva) : [];
  const errNueva = (c: "calle" | "cp" | "poblacion") => erroresNueva.find((e) => e.campo === c)?.texto ?? null;

  const faltas = queFaltaPrueba(estado, puedeAgendar);
  const faltan = creadaId ? 0 : cuantasFaltan(faltas);

  const hechos = useMemo(() => {
    if (creadaId) return new Set(PASOS.map((p) => p.id));
    const h = new Set<number>();
    for (const p of [1, 2, 3]) {
      const sinError = !errores.some((e) => e.paso === p);
      if (sinError && (p < 3 || visitados.has(3))) h.add(p);
    }
    return h;
  }, [creadaId, errores, visitados]);

  function marcarIntentado(p: number) {
    setIntentados((s) => (s.has(p) ? s : new Set(s).add(p)));
  }

  function enfocar(c: CampoPrueba) {
    const el: HTMLElement | null =
      c === "direccion"
        ? primeraDirRef.current
        : c === "equipos"
          ? buscarRef.current
          : c === "duracion"
            ? duracionRef.current
            : disponibilidadRef.current;
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /** Paso 1: si hay dirección nueva, la guarda y la deja elegida. */
  async function guardarDonde(): Promise<boolean> {
    if (!datos) return false;
    marcarIntentado(1);
    if (!estado.nuevaDireccion) {
      if (!estado.direccionId) {
        enfocar("direccion");
        return false;
      }
      return true;
    }
    const errs = erroresDireccion(nueva);
    if (errs.length > 0) {
      bloqueRef.current?.enfocar(errs[0]!.campo);
      return false;
    }
    setGuardando(true);
    setErrorServidor(null);
    try {
      // Coordenadas obligatorias en la dirección de instalación (como el paso 1).
      const coords = await bloqueRef.current?.prepararGuardado(true);
      if (!coords) return false; // ya avisa y abre el mapa
      const final: DireccionForm = { ...nueva, lat: coords.lat, lng: coords.lng };
      const r = await guardarDireccionPruebaAction(
        { tipo: datos.dueno.tipo, id: datos.dueno.id },
        entradaDireccion(final, true),
      );
      if (!r.ok) {
        setErrorServidor({
          titulo: "No se pudo guardar la dirección de instalación",
          texto: r.error,
          reintentar: () => void avanzar(2),
        });
        return false;
      }
      const e = entradaDireccion(final, true);
      const guardada = direccionDePrueba({
        id: r.id,
        kind: e.kind,
        label: e.label,
        is_primary: direcciones.length === 0,
        street_type: e.street_type,
        street: e.street,
        street_number: e.street_number,
        floor: e.floor,
        door: e.door,
        postal_code: e.postal_code,
        city: e.city,
      });
      setDirecciones((l) => [...l, guardada]);
      setEstadoRaw((e) => ({ ...e, direccionId: r.id, nuevaDireccion: false }));
      setNuevaRaw(direccionVacia("home"));
      setGuardadoA(new Date());
      return true;
    } catch (e) {
      setErrorServidor({
        titulo: "No se pudo guardar la dirección de instalación",
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
        reintentar: () => void avanzar(2),
      });
      return false;
    } finally {
      setGuardando(false);
    }
  }

  /** Comprueba el paso actual (y guarda si toca) y va a `destino`. */
  async function avanzar(destino: number) {
    if (creadaId) {
      irA(destino);
      return;
    }
    if (paso === 1 && !(await guardarDonde())) return;
    if (paso > 1) {
      marcarIntentado(paso);
      const delPaso = errores.find((e) => e.paso === paso);
      if (delPaso) {
        enfocar(delPaso.campo);
        return;
      }
    }
    // No se salta un paso con algo pendiente (p. ej. desde la barra de pasos).
    const falta = errores.find((e) => e.paso > paso && e.paso < destino);
    if (falta) {
      marcarIntentado(falta.paso);
      irA(falta.paso);
      return;
    }
    irA(destino);
  }

  async function crear() {
    if (!datos || guardando) return;
    const entrada = entradaCrearPrueba(estado, datos.dueno, datos.productos, condiciones, puedeAgendar);
    if (!entrada) {
      const primero = errores[0];
      if (primero) {
        marcarIntentado(primero.paso);
        irA(primero.paso);
      }
      return;
    }
    setGuardando(true);
    setErrorServidor(null);
    try {
      const r = await createFreeTrialSafeAction(entrada);
      if (!r.ok) {
        setErrorServidor({ titulo: "No se pudo crear la prueba", texto: r.error, reintentar: () => void crear() });
        return;
      }
      setCreadaId(r.id);
      setGuardadoA(new Date());
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setErrorServidor({
        titulo: "No se pudo crear la prueba",
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
        reintentar: () => void crear(),
      });
    } finally {
      setGuardando(false);
    }
  }

  function irAPaso(n: number) {
    if (n > paso) void avanzar(n);
    else irA(n);
  }

  function cambiarModo(m: ModoAlta) {
    if (m !== "contrato" || !datos) return;
    router.push(
      (datos.dueno.tipo === "customer"
        ? `/asistente/alta?customer_id=${datos.dueno.id}`
        : `/asistente/lead?lead_id=${datos.dueno.id}`) as never,
    );
  }

  // ── Sin lead ni cliente (o sin acceso) ──────────────────────────────────
  if (!datos) {
    return (
      <Armazon
        migas="Pruebas gratuitas"
        titulo="Nueva prueba"
        estadoGuardado="—"
        faltan={0}
        salirHref={salirHref}
        clasicoHref={rutaClasicaPruebaAsistente(null)}
        pasoKey="sin-dueno"
        barraPasos={null}
        pie={
          <PieAccion
            ocultarAtras
            onAtras={() => undefined}
            onSiguiente={() => router.push("/asistente/lead" as never)}
            textoSiguiente="Crear lead"
          />
        }
      >
        <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4">
          <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-foreground">La prueba gratuita es para un lead o un cliente.</p>
            <p className="mt-1 text-foreground">
              No se encontró ese lead o cliente, o no tienes acceso a él. Crea primero el lead y pide la prueba desde ahí.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/asistente/lead"
                prefetch={false}
                className="flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
              >
                <UserPlus aria-hidden className="h-4 w-4" />
                Crear lead
              </Link>
            </div>
          </div>
        </div>
      </Armazon>
    );
  }

  const actual = PASOS.find((p) => p.id === paso) ?? PASOS[0]!;
  const direccionElegida = direcciones.find((d) => d.id === estado.direccionId) ?? null;
  const estadoGuardado = creadaId
    ? `Prueba creada ${guardadoA ? horaCorta(guardadoA) : ""}`.trim()
    : guardadoA
      ? `Dirección guardada ${horaCorta(guardadoA)} · lo demás se guarda al crear la prueba`
      : "Se guarda al crear la prueba";

  const avisoError = errorServidor && (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-foreground">{errorServidor.titulo}</p>
          <p className="mt-0.5 break-words text-foreground">{errorServidor.texto}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={errorServidor.reintentar}
        disabled={guardando}
        className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
      >
        <RotateCcw aria-hidden className="h-4 w-4" />
        Reintentar
      </button>
    </div>
  );

  const esResumen = paso === PASOS.length;

  return (
    <Armazon
      migas={`Pruebas gratuitas › ${creadaId ? "Pedida" : actual.etiqueta}`}
      titulo={datos.dueno.nombre}
      estadoGuardado={estadoGuardado}
      faltan={faltan}
      modo={creadaId ? undefined : "prueba"}
      onModo={creadaId ? undefined : cambiarModo}
      salirHref={salirHref}
      clasicoHref={rutaClasicaPruebaAsistente(datos.dueno, creadaId)}
      pasoKey={creadaId ? "creada" : paso}
      barraPasos={
        creadaId ? null : (
          <BarraPasos pasos={PASOS} actual={paso} hechos={hechos} visitados={visitados} onIr={irAPaso} />
        )
      }
      columnaDerecha={
        <ColumnaDerecha>
          {!creadaId && <QueFalta items={faltas} />}
          <TarjetaAsistente titulo="Para quién">
            <dl className="space-y-3 text-[15px]">
              <div>
                <dt className="text-sm text-muted-foreground">{datos.dueno.tipo === "customer" ? "Cliente" : "Lead"}</dt>
                <dd className="font-medium text-foreground">{datos.dueno.nombre}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Fecha e instalador</dt>
                <dd className="font-medium text-foreground">Los pone quien agenda la instalación</dd>
              </div>
            </dl>
          </TarjetaAsistente>
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          onAtras={anterior}
          ocultarAtras={esPrimero || Boolean(creadaId)}
          onSiguiente={
            creadaId
              ? () => router.push(`/pruebas-gratuitas/${creadaId}` as never)
              : esResumen
                ? () => void crear()
                : () => void avanzar(paso + 1)
          }
          textoSiguiente={creadaId ? "Ver la prueba" : esResumen ? "Crear prueba" : "Siguiente"}
          guardando={guardando}
        />
      }
    >
      {avisoError}
      {creadaId ? (
        <PruebaCreada pruebaId={creadaId} dueno={datos.dueno} />
      ) : paso === 1 ? (
        <PasoDonde
          direcciones={direcciones}
          estado={estado}
          setEstado={setEstado}
          nueva={nueva}
          setNueva={setNueva}
          erroresNueva={{ calle: errNueva("calle"), cp: errNueva("cp"), poblacion: errNueva("poblacion") }}
          errorDireccion={errorDe("direccion", 1)}
          bloqueRef={bloqueRef}
          primeraRef={primeraDirRef}
        />
      ) : paso === 2 ? (
        <PasoEquipos
          productos={datos.productos}
          hayMarcados={datos.hayMarcados}
          equipos={estado.equipos}
          setEquipos={(f) => setEstadoRaw((e) => ({ ...e, equipos: f(e.equipos) }))}
          errorEquipos={errorDe("equipos", 2)}
          buscarRef={buscarRef}
        />
      ) : paso === 3 ? (
        <PasoCuando
          estado={estado}
          setEstado={setEstado}
          puedeAgendar={puedeAgendar}
          errorDisponibilidad={errorDe("disponibilidad", 3)}
          errorDuracion={errorDe("duracion", 3)}
          duracionRef={duracionRef}
          disponibilidadRef={disponibilidadRef}
        />
      ) : (
        <PasoResumen
          dueno={datos.dueno}
          direccion={direccionElegida}
          equipos={estado.equipos}
          productos={datos.productos}
          estado={estado}
          condiciones={condiciones}
          onCondiciones={setCondiciones}
          onIr={irA}
        />
      )}
    </Armazon>
  );
}
