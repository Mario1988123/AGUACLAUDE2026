"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, RotateCcw, Users } from "lucide-react";
import { Armazon } from "./armazon";
import { BarraPasos } from "./barra-pasos";
import type { BloqueDireccionRef } from "./bloque-direccion";
import { CLASE_CAMPO, Campo } from "./campos";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "./columna-derecha";
import { PieAccion } from "./pie-accion";
import { guardarPaso1AsistenteAction, type EntradaPaso1 } from "./paso-datos-actions";
import {
  camposAltaCliente,
  claveEntrada,
  datosQueFalta,
  direccionVacia,
  entradaDireccion,
  formularioDesdeCliente,
  formularioVacio,
  nombreVisible,
  patchCliente,
  validarPaso1,
  type CampoPaso1,
  type ClientePaso1,
  type ContextoCliente,
  type FormPaso1,
} from "./paso-datos";
import { PasoDatos, type RefsPaso1 } from "./paso-datos-pantalla";
import { PasoTarifas } from "./paso-tarifas-pantalla";
import type { DatosPaso2 } from "./paso-tarifas-servidor";
import { usePasoTarifas } from "./use-paso-tarifas";
import { PasoPago } from "./paso-pago-pantalla";
import type { DatosPaso3 } from "./paso-pago-servidor";
import { titularPorDefecto } from "./paso-pago";
import { usePasoPago } from "./use-paso-pago";
import { PasoFirma } from "./paso-firma-pantalla";
import type { DatosPaso4 } from "./paso-firma-servidor";
import { usePasoFirma } from "./use-paso-firma";
import { PasoCobro } from "./paso-cobro-pantalla";
import type { DatosPaso5 } from "./paso-cobro-servidor";
import { usePasoCobro } from "./use-paso-cobro";
import { cuantasFaltan, partyDeTipo, queFaltaPaso1 } from "./que-falta";
import { PASOS_CONTRATO, PASOS_PRUEBA, type ModoAlta } from "./tipos";
import { usePasoUrl } from "./use-paso-url";
import { rutaClasicaAlta } from "./entradas";

type ErrorServidor = { titulo: string; texto: string };

function horaCorta(d: Date): string {
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

function claveDe(f: FormPaso1, cual: "direccion" | "fiscal"): string {
  if (cual === "fiscal" && (f.fiscalMisma || !f.fiscal.id)) return "";
  if (cual === "direccion" && !f.direccion.id) return "";
  return claveEntrada(entradaDireccion(f[cual], cual === "direccion"));
}

/**
 * Recorrido de alta del asistente AS. Fases 4 y 5: el paso 1 «Datos» edita
 * el cliente (o lo crea, alta directa) y su dirección. Fase 6: el paso 2
 * «Tarifas» guarda la propuesta en borrador. Fase 7: el paso 3 «Datos de
 * pago» guarda la cuenta bancaria del cliente. Fase 8: el paso 4 «Resumen y
 * firma» acepta la propuesta, genera el contrato y lo firma. Fase 9: el
 * paso 5 «Pago inicial» registra cada concepto (ahora o al instalar) y
 * termina en «Venta terminada».
 */
export function AltaAsistente({
  salirHref,
  cliente,
  contexto,
  tarifas = null,
  pago = null,
  firma = null,
  cobro = null,
  clienteNoEncontrado = false,
  distanciaHref = null,
}: {
  salirHref: string;
  /** null = alta directa de un cliente nuevo. */
  cliente: ClientePaso1 | null;
  contexto: ContextoCliente | null;
  /** Datos del paso 2 (solo llegan cuando la URL está en ese paso). */
  tarifas?: DatosPaso2 | null;
  /** Datos del paso 3 (solo llegan cuando la URL está en ese paso). */
  pago?: DatosPaso3 | null;
  /** Datos del paso 4 (solo llegan cuando la URL está en ese paso). */
  firma?: DatosPaso4 | null;
  /** Datos del paso 5 (solo llegan cuando la URL está en ese paso). */
  cobro?: DatosPaso5 | null;
  clienteNoEncontrado?: boolean;
  /** Alta a distancia (módulo firma_remota_alta): enlace en la cabecera del alta directa. */
  distanciaHref?: string | null;
}) {
  const router = useRouter();
  const [modo, setModo] = useState<ModoAlta>("contrato");
  const pasos = modo === "contrato" ? PASOS_CONTRATO : PASOS_PRUEBA;
  const { paso, irA, anterior, siguiente, esPrimero, esUltimo } = usePasoUrl(pasos.length);
  const [visitados, setVisitados] = useState<Set<number>>(() => new Set([1]));

  useEffect(() => {
    setVisitados((v) => (v.has(paso) ? v : new Set(v).add(paso)));
  }, [paso]);

  // ── Estado del paso 1 ───────────────────────────────────────────────────
  const [customerId, setCustomerId] = useState<string | null>(cliente?.id ?? null);
  const [form, setForm] = useState<FormPaso1>(() =>
    cliente ? formularioDesdeCliente(cliente) : formularioVacio(),
  );
  // Lo último guardado, para mandar solo lo que cambia.
  const [base, setBase] = useState<ClientePaso1 | null>(cliente);
  const [guardadoDir, setGuardadoDir] = useState(() => claveDe(form, "direccion"));
  const [guardadoFiscal, setGuardadoFiscal] = useState(() => claveDe(form, "fiscal"));
  const [paso1Hecho, setPaso1Hecho] = useState(
    () => Boolean(cliente) && validarPaso1(formularioDesdeCliente(cliente!)).length === 0,
  );
  const [guardadoA, setGuardadoA] = useState<Date | null>(null);
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorServidor, setErrorServidor] = useState<ErrorServidor | null>(null);

  const refs: RefsPaso1 = {
    nombre: useRef<HTMLInputElement>(null),
    telefono: useRef<HTMLInputElement>(null),
    telefono2: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    documento: useRef<HTMLInputElement>(null),
    principal: useRef<BloqueDireccionRef>(null),
    fiscal: useRef<BloqueDireccionRef>(null),
  };

  // ── Estado del paso 2 (Tarifas) ─────────────────────────────────────────
  const destinatario = base ? { party_kind: base.party_kind, is_autonomo: base.is_autonomo } : null;
  const t2 = usePasoTarifas({
    tarifas,
    customerId,
    onGuardado: () => setGuardadoA(new Date()),
  });
  const esTarifas = modo === "contrato" && paso === 2;

  // ── Estado del paso 3 (Datos de pago) ───────────────────────────────────
  const t3 = usePasoPago({
    pago,
    titularDefecto: base ? titularPorDefecto(base) : "",
    customerId,
    onGuardado: () => setGuardadoA(new Date()),
  });
  const esPago = modo === "contrato" && paso === 3;

  // ── Estado del paso 4 (Resumen y firma) ─────────────────────────────────
  const t4 = usePasoFirma({
    firma,
    customerId,
    onGuardado: () => setGuardadoA(new Date()),
  });
  const esFirma = modo === "contrato" && paso === 4;
  const firmaPorFirmar = esFirma && t4.fase === "por_firmar";

  // ── Estado del paso 5 (Pago inicial) ────────────────────────────────────
  const t5 = usePasoCobro({
    cobro,
    customerId,
    onGuardado: () => setGuardadoA(new Date()),
  });
  const esCobro = modo === "contrato" && paso === 5;
  const cobroPorTerminar = esCobro && Boolean(t5.datos?.contrato) && !t5.terminada;

  const errores = validarPaso1(form);
  const errorDe = (c: CampoPaso1) => (intentado ? (errores.find((e) => e.campo === c)?.texto ?? null) : null);
  const faltas = esTarifas
    ? t2.faltas
    : esPago
      ? t3.faltas
      : esFirma
        ? t4.faltas
        : esCobro
          ? t5.faltas
          : queFaltaPaso1(datosQueFalta(form));
  const faltan = cuantasFaltan(faltas);

  const hechos = useMemo(() => {
    const h = new Set<number>(paso1Hecho ? [1] : []);
    if (t2.hecho && modo === "contrato") h.add(2);
    if (t3.hecho && modo === "contrato") h.add(3);
    if (t4.hecho && modo === "contrato") h.add(4);
    // Con el contrato firmado, los pasos 2 a 4 ya no tienen vuelta atrás.
    if (t5.datos?.contrato && modo === "contrato") [2, 3, 4].forEach((n) => h.add(n));
    if (t5.hecho && modo === "contrato") h.add(5);
    return h;
  }, [paso1Hecho, t2.hecho, t3.hecho, t4.hecho, t5.datos, t5.hecho, modo]);
  const actual = pasos.find((p) => p.id === paso) ?? pasos[0]!;

  function cambiarModo(m: ModoAlta) {
    if (m === modo) return;
    // Fase 10: con el cliente ya guardado, la prueba sigue en su recorrido
    // propio (/asistente/prueba). Sin cliente, primero «Datos» y al
    // guardarlo se salta allí (ver guardarPaso1).
    if (m === "prueba" && customerId) {
      router.push(`/asistente/prueba?customer_id=${customerId}` as never);
      return;
    }
    setModo(m);
    setVisitados(new Set([1]));
    irA(1);
  }

  function enfocar(c: CampoPaso1) {
    const simple = { nombre: refs.nombre, telefono: refs.telefono, telefono2: refs.telefono2, email: refs.email } as const;
    if (c in simple) {
      const el = simple[c as keyof typeof simple].current;
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const fiscal = c.startsWith("fiscal_");
    const campo = c.replace("fiscal_", "") as "calle" | "cp" | "poblacion";
    (fiscal ? refs.fiscal : refs.principal).current?.enfocar(campo);
  }

  /** Guarda el paso 1 y va a `destino`. «Siguiente» nunca va desactivado. */
  async function guardarPaso1(destino: number) {
    setIntentado(true);
    if (errores.length > 0) {
      enfocar(errores[0]!.campo);
      return;
    }
    setGuardando(true);
    setErrorServidor(null);
    try {
      // Coordenadas: obligatorias en la de instalación (regla del CRM: el
      // técnico no puede empezar sin ellas); la fiscal se geocodifica en el
      // servidor si no las tiene.
      const coords = await refs.principal.current?.prepararGuardado(true);
      if (!coords) return; // ya avisa y abre el mapa
      let final: FormPaso1 = { ...form, direccion: { ...form.direccion, lat: coords.lat, lng: coords.lng } };
      if (!final.fiscalMisma) {
        const cf = await refs.fiscal.current?.prepararGuardado(false);
        final = { ...final, fiscal: { ...final.fiscal, lat: cf?.lat ?? null, lng: cf?.lng ?? null } };
      }

      const principal = entradaDireccion(final.direccion, true);
      const fiscal = final.fiscalMisma ? null : entradaDireccion(final.fiscal, false);
      const entrada: EntradaPaso1 = {
        customerId,
        altaCampos: customerId ? null : camposAltaCliente(final),
        patch: customerId && base ? patchCliente(base, final) : null,
        principal: claveEntrada(principal) === guardadoDir ? null : principal,
        fiscal: fiscal && claveEntrada(fiscal) !== guardadoFiscal ? fiscal : null,
        borrarFiscalId: final.fiscalMisma && final.fiscal.id ? final.fiscal.id : null,
      };
      const nada =
        entrada.customerId && !entrada.patch && !entrada.principal && !entrada.fiscal && !entrada.borrarFiscalId;
      if (nada) {
        setPaso1Hecho(true);
        irA(destino);
        return;
      }

      const r = await guardarPaso1AsistenteAction(entrada);

      // Lo que sí se guardó, aunque algo fallara después: reintentar no duplica.
      // Si el cliente quedó guardado, el servidor devuelve los ids releídos.
      const releido = r.ok || r.fase !== "cliente";
      const nuevoId = r.customer_id;
      const principalId = releido ? (r.principalId ?? final.direccion.id) : final.direccion.id;
      const fiscalId = releido ? r.fiscalId : final.fiscal.id;
      const fiscalBorrada = releido && Boolean(final.fiscal.id) && !fiscalId;
      const conIds: FormPaso1 = {
        ...final,
        direccion: { ...final.direccion, id: principalId },
        fiscal: fiscalBorrada ? direccionVacia("fiscal") : { ...final.fiscal, id: fiscalId },
      };
      setForm((f) => ({
        ...f,
        direccion: { ...f.direccion, id: principalId, lat: final.direccion.lat, lng: final.direccion.lng },
        fiscal: fiscalBorrada ? direccionVacia("fiscal") : { ...f.fiscal, id: fiscalId },
      }));
      if (releido && nuevoId) setBase(clienteTrasGuardar(nuevoId, base, entrada, final));
      if (r.ok || (!r.ok && r.fase === "fiscal")) setGuardadoDir(claveDe(conIds, "direccion"));
      if (r.ok) setGuardadoFiscal(claveDe(conIds, "fiscal"));

      if (nuevoId && !customerId) {
        setCustomerId(nuevoId);
        // La URL apunta ya al cliente: recargar o volver atrás no lo duplica.
        window.history.replaceState(null, "", `/asistente/alta?customer_id=${nuevoId}&paso=1`);
      }

      if (!r.ok) {
        setErrorServidor({
          titulo:
            r.fase === "cliente"
              ? customerId
                ? "No se pudieron guardar los datos del cliente"
                : "No se pudo dar de alta el cliente"
              : r.fase === "direccion"
                ? "No se pudo guardar la dirección de instalación"
                : "No se pudo guardar la dirección fiscal",
          texto: r.error,
        });
        return;
      }

      setGuardadoA(new Date());
      setPaso1Hecho(true);
      if (modo === "prueba") {
        router.push(`/asistente/prueba?customer_id=${nuevoId ?? customerId}` as never);
        return;
      }
      if (!customerId) {
        router.push(`/asistente/alta?customer_id=${nuevoId}&paso=${destino}` as never, { scroll: false });
      } else {
        irA(destino);
      }
    } catch (e) {
      setErrorServidor({
        titulo: "No se pudo guardar",
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
      });
    } finally {
      setGuardando(false);
    }
  }

  /** Guarda el paso 2 (propuesta en borrador) y va a `destino`. */
  async function guardarPaso2(destino: number) {
    if (await t2.guardar()) irA(destino);
  }

  /** Guarda el paso 3 (cuenta bancaria del cliente) y va a `destino`. */
  async function guardarPaso3(destino: number) {
    if (await t3.guardar()) irA(destino);
  }

  /**
   * «Firmar contrato» (pide confirmación la primera vez). Firmado, el paso se
   * queda enseñando el resultado y «Siguiente» lleva al pago inicial.
   */
  async function firmarPaso4() {
    if (await t4.firmar()) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      // Trae del servidor la referencia, los pagos y el estado reales.
      router.refresh();
    }
  }

  /** «Terminar venta» (pide confirmación la primera vez). */
  async function terminarPaso5() {
    const r = await t5.terminar();
    if (r === "hecho") window.scrollTo({ top: 0, behavior: "smooth" });
    // Trae del servidor el estado real de los cobros (también si alguno falló).
    if (r !== "pide") router.refresh();
  }

  function irAPaso(n: number) {
    if (paso === 1 && n > 1 && !clienteNoEncontrado) {
      void guardarPaso1(n);
      return;
    }
    if (esTarifas && n > 2) {
      void guardarPaso2(n);
      return;
    }
    if (esPago && n > 3) {
      void guardarPaso3(n);
      return;
    }
    irA(n);
  }

  const titulo = clienteNoEncontrado
    ? "Cliente no disponible"
    : nombreVisible(form) || (modo === "contrato" ? "Nuevo contrato" : "Nueva prueba");
  const estadoGuardado = guardadoA
    ? `Guardado ${horaCorta(guardadoA)}`
    : customerId
      ? "Cliente guardado"
      : "Sin guardar todavía";

  // ── Cliente que el usuario no puede ver ─────────────────────────────────
  if (clienteNoEncontrado) {
    return (
      <Armazon
        migas="Contratos › Datos"
        titulo={titulo}
        estadoGuardado="—"
        faltan={0}
        salirHref={salirHref}
        clasicoHref="/clientes"
        pasoKey="no-encontrado"
        barraPasos={null}
        pie={
          <PieAccion ocultarAtras onAtras={() => undefined} onSiguiente={() => router.push("/clientes")} textoSiguiente="Ir a Clientes" />
        }
      >
        <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4">
          <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-foreground">No se encontró ese cliente o no tienes acceso a él.</p>
            <p className="mt-1 text-foreground">Búscalo en la lista de clientes o empieza un alta nueva.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/clientes"
                prefetch={false}
                className="flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
              >
                <Users aria-hidden className="h-4 w-4" />
                Ir a Clientes
              </Link>
              <a
                href="/asistente/alta"
                className="flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
              >
                Alta nueva
              </a>
            </div>
          </div>
        </div>
      </Armazon>
    );
  }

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
      {!/^Duplicado/.test(errorServidor.texto) && (
        <button
          type="button"
          onClick={() => void guardarPaso1(2)}
          disabled={guardando}
          className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
        >
          <RotateCcw aria-hidden className="h-4 w-4" />
          Reintentar
        </button>
      )}
    </div>
  );

  const origenTexto = !customerId
    ? "Alta directa, sin lead"
    : contexto?.vieneDeLead
      ? (contexto.origen ?? "Sin origen en el lead")
      : "Alta directa, sin lead";
  const comercialTexto = !customerId
    ? "Tú (queda a nombre de quien da el alta)"
    : (contexto?.comercial ?? "Sin comercial asignado");

  return (
    <Armazon
      migas={`${modo === "contrato" ? "Contratos" : "Pruebas gratuitas"} › ${actual.etiqueta}`}
      titulo={titulo}
      estadoGuardado={estadoGuardado}
      faltan={faltan}
      modo={modo}
      onModo={cambiarModo}
      salirHref={salirHref}
      clasicoHref={rutaClasicaAlta({
        modo,
        paso,
        customerId,
        propuestaId: firma?.propuesta?.id ?? tarifas?.propuesta?.id ?? null,
        contratoId: cobro?.contrato?.id ?? firma?.contrato?.id ?? null,
      })}
      pasoKey={`${modo}-${paso}`}
      accionesCabecera={
        distanciaHref && !customerId ? (
          <Link
            href={distanciaHref as never}
            className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-semibold text-foreground"
          >
            Enviar a distancia
          </Link>
        ) : undefined
      }
      barraPasos={
        <BarraPasos pasos={pasos} actual={paso} hechos={hechos} visitados={visitados} onIr={irAPaso} />
      }
      columnaDerecha={
        <ColumnaDerecha>
          <QueFalta items={faltas} />
          <TarjetaAsistente titulo="Origen y comercial">
            <dl className="space-y-3 text-[15px]">
              <div>
                <dt className="text-sm text-muted-foreground">Origen del cliente</dt>
                <dd className="font-medium text-foreground">{origenTexto}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Comercial</dt>
                <dd className="font-medium text-foreground">{comercialTexto}</dd>
              </div>
            </dl>
            <p className="mt-3 text-sm text-muted-foreground">
              El origen viene del lead. El comercial lo cambia un admin o director desde Clientes.
            </p>
          </TarjetaAsistente>
          {paso === 1 && (
            <TarjetaAsistente titulo="Notas para el instalador">
              <Campo id="pd-notas" etiqueta="Acceso, horario, dónde va el equipo…">
                <textarea
                  id="pd-notas"
                  value={form.notas}
                  onChange={(e) => setForm((f) => ({ ...f, notas: e.target.value }))}
                  rows={4}
                  autoCapitalize="sentences"
                  className={`${CLASE_CAMPO} h-auto min-h-28 py-3`}
                />
              </Campo>
              <p className="mt-2 text-sm text-muted-foreground">Se guardan en las notas de la ficha del cliente.</p>
            </TarjetaAsistente>
          )}
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          onAtras={anterior}
          onSiguiente={
            paso === 1
              ? () => void guardarPaso1(2)
              : esTarifas
                ? () => void guardarPaso2(3)
                : esPago
                  ? () => void guardarPaso3(4)
                  : firmaPorFirmar
                    ? () => void firmarPaso4()
                    : cobroPorTerminar
                      ? () => void terminarPaso5()
                      : esCobro && t5.terminada
                        ? () => router.push("/asistente/lead" as never)
                        : esUltimo
                      ? () => undefined
                      : siguiente
          }
          ocultarAtras={esPrimero}
          textoSiguiente={
            firmaPorFirmar
              ? t4.confirmando
                ? "Sí, firmar"
                : "Firmar contrato"
              : cobroPorTerminar
                ? t5.confirmando
                  ? "Sí, terminar"
                  : "Terminar venta"
                : esCobro && t5.terminada
                  ? "Nueva venta"
                  : esUltimo
                    ? "Finalizar"
                    : "Siguiente"
          }
          guardando={guardando || t2.guardando || t3.guardando || t4.guardando || t5.guardando}
        />
      }
    >
      {paso === 1 ? (
        <>
          {avisoError}
          <PasoDatos
            form={form}
            setForm={setForm}
            errorDe={errorDe}
            refs={refs}
            customerId={customerId}
            otrasDirecciones={cliente?.otrasDirecciones ?? 0}
            multiDireccion={cliente?.multiDireccion ?? false}
          />
        </>
      ) : esTarifas ? (
        <>
          {t2.error && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-foreground">No se pudo guardar la propuesta</p>
                  <p className="mt-0.5 break-words text-foreground">{t2.error}</p>
                </div>
              </div>
              {customerId && (
                <button
                  type="button"
                  onClick={() => void guardarPaso2(3)}
                  disabled={t2.guardando}
                  className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
                >
                  <RotateCcw aria-hidden className="h-4 w-4" />
                  Reintentar
                </button>
              )}
            </div>
          )}
          {!customerId || !t2.datos ? (
            <TarjetaAsistente titulo="Tarifas">
              <p className="text-sm text-muted-foreground">
                {customerId
                  ? "No se pudo cargar el catálogo con precios. Recarga la página."
                  : "Primero guarda los datos del cliente (paso 1)."}
              </p>
            </TarjetaAsistente>
          ) : (
            <PasoTarifas
              productos={t2.datos.productos}
              destinatario={destinatario}
              estado={t2.estado}
              setEstado={t2.setEstado}
              errorDe={t2.errorDe}
              refs={t2.refs}
              soloLectura={t2.soloLectura}
              propuestaId={t2.propuesta?.id ?? null}
              direcciones={t2.datos.multi?.direcciones ?? []}
              salirHref={salirHref}
            />
          )}
        </>
      ) : esPago ? (
        <>
          {t3.error && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-foreground">No se pudo guardar la cuenta bancaria</p>
                  <p className="mt-0.5 break-words text-foreground">{t3.error}</p>
                </div>
              </div>
              {customerId && (
                <button
                  type="button"
                  onClick={() => void guardarPaso3(4)}
                  disabled={t3.guardando}
                  className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
                >
                  <RotateCcw aria-hidden className="h-4 w-4" />
                  Reintentar
                </button>
              )}
            </div>
          )}
          {!customerId || !t3.datos ? (
            <TarjetaAsistente titulo="Datos de pago">
              <p className="text-sm text-muted-foreground">
                {customerId
                  ? "No se pudieron cargar los datos bancarios del cliente. Recarga la página."
                  : "Primero guarda los datos del cliente (paso 1)."}
              </p>
            </TarjetaAsistente>
          ) : (
            <PasoPago
              cuenta={t3.cuenta}
              totalCuentas={t3.totalCuentas}
              obligatorio={t3.obligatorio}
              estado={t3.estado}
              setEstado={t3.setEstado}
              errorDe={t3.errorDe}
              refs={t3.refs}
            />
          )}
        </>
      ) : esFirma ? (
        <>
          {t4.error && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl border-2 border-destructive bg-destructive/10 p-4">
              <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-foreground">{t4.error.titulo}</p>
                <p className="mt-0.5 break-words text-foreground">{t4.error.texto}</p>
                <p className="mt-1 text-muted-foreground">
                  {t4.contratoId
                    ? "El contrato ya está generado: al pulsar otra vez «Firmar contrato» se sigue con el mismo, no se crea otro."
                    : "Corrige lo que indica y pulsa otra vez «Firmar contrato»."}
                </p>
              </div>
            </div>
          )}
          {!customerId || !t4.datos ? (
            <TarjetaAsistente titulo="Resumen y firma">
              <p className="text-sm text-muted-foreground">
                {customerId
                  ? "No se pudo cargar el resumen del contrato. Recarga la página."
                  : "Primero guarda los datos del cliente (paso 1)."}
              </p>
            </TarjetaAsistente>
          ) : (
            <PasoFirma
              datos={t4.datos}
              estado={t4.estado}
              setEstado={t4.setEstado}
              guardadas={t4.guardadas}
              fase={t4.fase}
              estadoContrato={t4.estadoContrato}
              contratoId={t4.contratoId}
              errorDe={t4.errorDe}
              confirmando={t4.confirmando}
              onCancelarConfirmacion={t4.cancelarConfirmacion}
              confirmacionRef={t4.confirmacionRef}
              disponibilidad={{
                valor: t4.disponibilidad,
                onChange: t4.setDisponibilidad,
                error: t4.errorDisponibilidad,
                aviso: t4.avisoDisponibilidad,
                clave: t4.claveDisponibilidad,
              }}
              fechaInicio={{
                valor: t4.fechaInicio,
                onChange: t4.setFechaInicio,
                error: t4.errorFechaInicio,
                aviso: t4.avisoFechaInicio,
                primeraCuota: t4.ofrecePrimeraCuota
                  ? { mesSiguiente: t4.primeraCuotaMesSiguiente, onChange: t4.setPrimeraCuotaMesSiguiente }
                  : undefined,
              }}
              reparto={{ valor: t4.reparto, onChange: t4.setReparto }}
              formaPago={
                t4.pideFormaPago
                  ? { valor: t4.formaPago, onChange: t4.setFormaPago, error: t4.errorFormaPago }
                  : undefined
              }
            />
          )}
        </>
      ) : esCobro ? (
        !customerId || !t5.datos ? (
          <TarjetaAsistente titulo="Pago inicial">
            <p className="text-sm text-muted-foreground">
              {customerId
                ? "No se pudieron cargar los pagos del contrato. Recarga la página."
                : "Primero guarda los datos del cliente (paso 1)."}
            </p>
          </TarjetaAsistente>
        ) : (
          <PasoCobro
            datos={t5.datos}
            decisiones={t5.decisiones}
            decidir={t5.decidir}
            registrados={t5.registrados}
            errorDe={t5.errorDe}
            erroresServidor={t5.erroresServidor}
            terminada={t5.terminada}
            confirmando={t5.confirmando}
            onCancelarConfirmacion={t5.cancelarConfirmacion}
            confirmacionRef={t5.confirmacionRef}
            nombreCliente={nombreVisible(form)}
            telefono={form.telefono || null}
            customerId={customerId}
          />
        )
      ) : (
        <TarjetaAsistente titulo={actual.etiqueta}>
          <p className="text-sm text-muted-foreground">
            Este paso todavía no guarda nada: se construye en las próximas fases.
          </p>
        </TarjetaAsistente>
      )}
    </Armazon>
  );
}

/** Lo guardado tras «Siguiente», para comparar en el próximo guardado. */
function clienteTrasGuardar(
  id: string,
  base: ClientePaso1 | null,
  entrada: EntradaPaso1,
  f: FormPaso1,
): ClientePaso1 {
  if (base && entrada.customerId) {
    return { ...base, ...(entrada.patch ?? {}) } as ClientePaso1;
  }
  const c = camposAltaCliente(f);
  const { party_kind, is_autonomo } = partyDeTipo(f.tipo);
  return {
    id,
    party_kind,
    is_autonomo,
    legal_name: c.legal_name ?? null,
    trade_name: c.trade_name ?? null,
    first_name: c.first_name ?? null,
    last_name: c.last_name ?? null,
    email: c.email ?? null,
    phone_primary: c.phone_primary ?? null,
    phone_secondary: c.phone_secondary ?? null,
    tax_id: c.tax_id ?? null,
    notes: c.notes ?? null,
    principal: null,
    fiscal: null,
    otrasDirecciones: 0,
  };
}
