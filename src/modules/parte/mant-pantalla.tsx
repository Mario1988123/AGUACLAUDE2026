"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FileText,
  Heart,
  Info,
  Minus,
  Package,
  PhoneOff,
  Plus,
  ShieldCheck,
  Trash2,
  Wallet,
  Wrench,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { notify } from "@/shared/hooks/use-toast";
import { Armazon } from "@/modules/asistente/armazon";
import { BarraPasos } from "@/modules/asistente/barra-pasos";
import { PieAccion } from "@/modules/asistente/pie-accion";
import { BotonTipo, CLASE_CAMPO, Campo } from "@/modules/asistente/campos";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { usePasoUrl } from "@/modules/asistente/use-paso-url";
import {
  acceptRenewalAction,
  completeMaintenanceSafeAction,
  declineRenewalAction,
  isLastContractedMaintenance,
  startMaintenanceSafeAction,
} from "@/modules/maintenance/actions";
import { baseACobrar, hayQueCobrar } from "@/modules/mant-incluido/bloque-cobro";
import { ETIQUETA_TARIFA, TARIFAS, eur, totalConIva, type Tarifa } from "@/modules/mant-incluido/logica";
import { ETIQUETA_DECISION } from "@/modules/mant-por-maquina/logica";
import { TarjetaIdentificarMantenimiento } from "@/modules/equipos-modelo/boton-identificar";
import type { DatosMant } from "./datos-mant-servidor";
import { PASOS_MANT } from "./mantenimiento";
import {
  cobroElegido,
  cobroTrasCobrado,
  cobroTrasTarifa,
  entradaCierreMant,
  faltasMant,
  motivoNoCierre,
  pasoDeMant,
  pasosHechosMant,
  puedeCerrarMant,
  queFaltaMant,
  type EstadoMant,
  type FormMant,
} from "./mantenimiento-cierre";
import { MANT_VACIO, claveBorrador, useBorradorParte, type BorradorMant } from "./borrador";
import { cuantasFaltan } from "./estado";
import { Cronometro, PULSACION } from "./cabecera-parte";
import { TarjetaCliente, fechaCita } from "./paso-llegada";
import { BandaParte, falloDeRed, type Banda } from "./banda";

const TOTAL = PASOS_MANT.length;
const AREA =
  "w-full rounded-xl border border-border bg-card p-4 text-[17px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const BOTON_SECUNDARIO =
  "flex min-h-14 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted";
const ICONO = "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground";

const TIPO_EQUIPO: Record<string, string> = { fuente: "Fuente", osmosis: "Ósmosis", horeca: "Horeca" };

function etiquetaPaso(n: number): string {
  return PASOS_MANT.find((p) => p.id === n)?.etiqueta ?? `paso ${n}`;
}

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
}

type Renovacion = { contractId: string; equipmentId: string | null };

/**
 * Parte de mantenimiento en el armazón del parte nuevo (fase 10). Mismas
 * acciones que la ficha clásica: «Iniciar» (`startMaintenanceSafeAction`) y
 * UN ÚNICO `completeMaintenanceSafeAction` al final con la MISMA entrada que
 * `MaintenanceCompleteForm` (paridad en mantenimiento-paridad.test.ts). Lo
 * que el técnico rellena va al borrador local hasta el cierre. Tras cerrar,
 * la misma oferta de renovación que el clásico, y el acuse.
 */
export function MantPantalla({
  datos,
  clasicoHref,
  salirHref,
  pasoEnUrl,
}: {
  datos: DatosMant;
  clasicoHref: string;
  salirHref: string;
  /** false = se entró sin `?paso`: se calcula al leer el borrador. */
  pasoEnUrl: boolean;
}) {
  const router = useRouter();
  const { paso, irA, anterior } = usePasoUrl(TOTAL);
  const [guardando, empezar] = useTransition();
  const [banda, setBanda] = useState<Banda | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [local, setLocal] = useState<{ status: string; startedAt: string } | null>(null);
  const [verErrores, setVerErrores] = useState(false);
  const [renovacion, setRenovacion] = useState<Renovacion | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  const { borrador, cargado, cambiar, borrar } = useBorradorParte(claveBorrador(datos.companyId, datos.userId, `mant:${datos.id}`));
  const m: BorradorMant = borrador.mant ?? MANT_VACIO;
  const cambiarM = (parcial: Partial<BorradorMant>) => cambiar({ mant: { ...m, ...parcial } });

  useEffect(() => {
    setLocal(null);
  }, [datos]);

  const cfg = datos.cfg;
  const idsProductos = useMemo(() => new Set(datos.productos.map((p) => p.id)), [datos.productos]);
  const nombreProducto = useMemo(() => new Map(datos.productos.map((p) => [p.id, p.name])), [datos.productos]);
  // Un recambio del borrador que ya no está en la lista no se envía.
  const items = m.items.filter((i) => idsProductos.has(i.product_id));
  const form: FormMant = {
    items,
    notas: borrador.notas,
    alcance: m.alcance,
    alcanceMotivo: m.alcanceMotivo,
    decision: m.decision,
    estadoCobro: m.cobro,
  };
  const status = local?.status ?? datos.status;
  const startedAt = local?.startedAt ?? datos.startedAt;
  const estado: EstadoMant = { status, cfg, form, vistoTrabajo: m.vistoTrabajo, vistoCobro: m.vistoCobro };
  const { paso: calculado, alcanzable } = pasoDeMant(estado);
  const faltaItems = queFaltaMant(estado);
  const faltas = faltasMant(cfg, form);
  const cobro = cobroElegido(cfg, form.decision);
  const visitados = useMemo(() => new Set(Array.from({ length: alcanzable }, (_, i) => i + 1)), [alcanzable]);

  // Se retoma donde se dejó: sin paso en la URL, el que sale del estado y del
  // borrador (este último solo existe en el dispositivo).
  const retomado = useRef(false);
  useEffect(() => {
    if (pasoEnUrl || !cargado || retomado.current) return;
    retomado.current = true;
    if (calculado > 1) router.replace(`/asistente/mantenimiento/${datos.id}?paso=${calculado}` as never, { scroll: false });
  }, [pasoEnUrl, cargado, calculado, router, datos.id]);

  // --- Paso 1 · Empezar (lo mismo que StartMaintenanceButton) -------------------
  function empezarMant() {
    setBanda(null);
    empezar(async () => {
      const res = await startMaintenanceSafeAction(datos.id).catch(falloDeRed);
      if (!res.ok) {
        setBanda({ texto: res.error, reintentar: empezarMant });
        return;
      }
      setLocal({ status: "in_progress", startedAt: new Date().toISOString() });
      setAviso("Mantenimiento empezado");
      router.refresh();
      irA(2);
    });
  }

  // --- Paso 2 · Trabajo -----------------------------------------------------------
  function siguienteTrabajo() {
    if (cfg.identificacionPendiente || faltas.faltaAlcance) {
      setVerErrores(true);
      return;
    }
    setVerErrores(false);
    cambiarM({ vistoTrabajo: true });
    irA(3);
  }

  function elegirAlcance(v: Tarifa) {
    cambiarM({ alcance: v, cobro: cobroTrasTarifa(cobro, v, m.cobro) });
  }

  function cambiarItem(k: number, parcial: Partial<FormMant["items"][number]>) {
    cambiarM({ items: items.map((it, i) => (i === k ? { ...it, ...parcial } : it)) });
  }

  // --- Paso 3 · Cobro -------------------------------------------------------------
  function siguienteCobro() {
    if (faltas.faltaDecision || faltas.errCobro) {
      setVerErrores(true);
      return;
    }
    setVerErrores(false);
    cambiarM({ vistoCobro: true });
    irA(4);
  }

  // --- Paso 4 · Cierre: UN ÚNICO guardado -------------------------------------------
  function completar() {
    setBanda(null);
    if (!puedeCerrarMant(cfg, form)) {
      setVerErrores(true);
      irA(cfg.identificacionPendiente || faltas.faltaAlcance ? 2 : 3);
      return;
    }
    const entrada = entradaCierreMant(datos.id, cfg, form);
    empezar(async () => {
      const res = await completeMaintenanceSafeAction(entrada).catch(falloDeRed);
      if (!res.ok) {
        setBanda({ texto: res.error, reintentar: completar });
        return;
      }
      borrar();
      if (res.aviso) notify.warning(res.aviso);
      // Como el clásico: tras la ÚLTIMA visita del contrato, ofrecer renovación.
      const r = await isLastContractedMaintenance(datos.id).catch(() => null);
      if (r?.isLast && r.contract_id && datos.planes.length > 0) {
        setRenovacion({ contractId: r.contract_id, equipmentId: r.customer_equipment_id });
        return;
      }
      router.replace(`/asistente/mantenimiento/${datos.id}?acuse=1` as never);
    });
  }

  function irAcuse() {
    router.replace(`/asistente/mantenimiento/${datos.id}?acuse=1` as never);
  }

  function aceptarRenovacion() {
    if (!renovacion) return;
    if (!plan) {
      setVerErrores(true);
      return;
    }
    setBanda(null);
    empezar(async () => {
      const r = await acceptRenewalAction({
        contract_id: renovacion.contractId,
        maintenance_plan_id: plan,
        customer_equipment_id: renovacion.equipmentId,
      }).catch(falloDeRed);
      if (!r.ok) {
        setBanda({ texto: r.error, reintentar: aceptarRenovacion });
        return;
      }
      notify.success("Contrato de mantenimiento creado", "Se generará la remesa mensual y los próximos mantenimientos.");
      irAcuse();
    });
  }

  function rechazarRenovacion() {
    if (!renovacion) return;
    setBanda(null);
    empezar(async () => {
      const r = await declineRenewalAction({ contract_id: renovacion.contractId }).catch(falloDeRed);
      if (!r.ok) {
        setBanda({ texto: r.error, reintentar: rechazarRenovacion });
        return;
      }
      notify.success("Rechazo registrado", "Hemos programado una llamada de seguimiento para dentro de 30 días.");
      irAcuse();
    });
  }

  // Sin paso en la URL y con el borrador aún sin leer: nada (evita pintar el
  // paso 1 un instante antes de saltar al bueno).
  if (!renovacion && !pasoEnUrl && (!cargado || (calculado > 1 && paso === 1))) return null;

  const estadoTexto =
    status === "in_progress" ? <>En curso · {startedAt ? <Cronometro desde={startedAt} /> : null}</> : "Sin empezar";

  // --- Pie (Un sitio para avanzar) --------------------------------------------------
  let pie: { texto: string; accion: () => void; ocultarAtras?: boolean };
  if (renovacion) {
    pie = { texto: "Acepta · crear contrato", accion: aceptarRenovacion, ocultarAtras: true };
  } else if (paso > alcanzable) {
    pie = { texto: `Ir a ${etiquetaPaso(alcanzable)}`, accion: () => irA(alcanzable) };
  } else if (paso === 1) {
    pie =
      status === "in_progress"
        ? { texto: "Siguiente", accion: () => irA(2), ocultarAtras: true }
        : { texto: "Empezar mantenimiento", accion: empezarMant, ocultarAtras: true };
  } else if (paso === 2) {
    pie = { texto: "Siguiente", accion: siguienteTrabajo };
  } else if (paso === 3) {
    pie = { texto: "Siguiente", accion: siguienteCobro };
  } else {
    pie = { texto: "Completar mantenimiento", accion: completar };
  }

  const motivoCierre = motivoNoCierre(cfg, form);
  const verCobro = cobro ? hayQueCobrar(cobro, form.alcance) : false;
  const base = cobro ? baseACobrar(cobro, form.alcance) : null;
  const total = cobro && base != null ? totalConIva(base, cobro.iva) : null;

  return (
    <Armazon
      migas={`Mi día › Mantenimiento · ${datos.tipoTexto}`}
      titulo={datos.cliente.nombre}
      estadoGuardado={renovacion ? "Completado" : estadoTexto}
      textoClasico="Abrir parte clásico"
      faltan={renovacion ? 0 : cuantasFaltan(faltaItems)}
      unidadFaltan={["cosa", "cosas"]}
      salirHref={salirHref}
      clasicoHref={clasicoHref}
      barraPasos={
        renovacion ? null : (
          <BarraPasos
            pasos={PASOS_MANT}
            actual={paso}
            hechos={pasosHechosMant(estado)}
            visitados={visitados}
            onIr={(n) => {
              setBanda(null);
              irA(n);
            }}
          />
        )
      }
      columnaDerecha={
        <ColumnaDerecha>
          {!renovacion && <QueFalta items={faltaItems} />}
          {paso !== 1 && <TarjetaCliente datos={datos} compacta />}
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
      pasoKey={renovacion ? "renovacion" : paso}
    >
      <BandaParte banda={banda} aviso={aviso} onQuitarAviso={() => setAviso(null)} />

      {renovacion ? (
        <>
          <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 md:p-5">
            <CheckCircle2 aria-hidden className="mt-0.5 h-7 w-7 shrink-0 text-success" />
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-foreground">Mantenimiento completado</h2>
              <p className="mt-0.5 text-[15px] text-muted-foreground">
                Era la última revisión incluida en el contrato. ¿Ofreces al cliente seguir con un contrato de mantenimiento?
              </p>
            </div>
          </div>
          <TarjetaAsistente titulo="Plan a ofrecer" className={cn(verErrores && !plan && "border-destructive")}>
            <div role="radiogroup" aria-label="Plan a ofrecer" className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {datos.planes.map((p) => {
                const marcado = plan === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={marcado}
                    onClick={() => setPlan(p.id)}
                    className={cn(
                      "flex min-h-14 min-w-0 items-center gap-3 rounded-xl border px-4 py-2 text-left text-base font-medium",
                      marcado ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "border-border bg-card text-foreground",
                      PULSACION,
                    )}
                  >
                    <Heart aria-hidden className={cn("h-5 w-5 shrink-0", marcado ? "text-primary" : "text-muted-foreground")} />
                    <span className="min-w-0 flex-1 break-words">{p.name}</span>
                    <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{eur(p.monthly_cents)}/mes</span>
                  </button>
                );
              })}
            </div>
            {verErrores && !plan && <p className="mt-2 text-sm font-medium text-destructive">Falta: elegir el plan</p>}
            <p className="mt-3 text-sm text-muted-foreground">
              Si acepta, se crea el contrato y la remesa mensual. Si no, se programa una llamada de seguimiento en 30 días.
            </p>
          </TarjetaAsistente>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={rechazarRenovacion} disabled={guardando} className={cn(BOTON_SECUNDARIO, "flex-1", PULSACION)}>
              <PhoneOff aria-hidden className="h-5 w-5" />
              Rechaza · programar llamada
            </button>
            <button type="button" onClick={irAcuse} disabled={guardando} className={cn(BOTON_SECUNDARIO, "flex-1", PULSACION)}>
              Ahora no
            </button>
          </div>
        </>
      ) : paso > alcanzable ? (
        <TarjetaAsistente titulo="Todavía no">
          <p className="text-[15px] text-muted-foreground">Antes hay que terminar «{etiquetaPaso(alcanzable)}».</p>
        </TarjetaAsistente>
      ) : paso === 1 ? (
        <>
          <TarjetaCliente datos={datos} />
          <TarjetaAsistente>
            <ul className="space-y-2 text-[15px]">
              <li className="flex items-start gap-2 text-foreground">
                <CalendarClock aria-hidden className={ICONO} />
                <span className="min-w-0">
                  {datos.scheduledAt ? <>Cita: {fechaCita(datos.scheduledAt)}</> : "Sin fecha"}
                  <span className="block text-sm text-muted-foreground">{datos.tipoTexto}</span>
                </span>
              </li>
              <li className="flex items-start gap-2 text-foreground">
                <Wrench aria-hidden className={ICONO} />
                <span className="min-w-0 break-words">
                  {datos.equipo.nombre ?? "Sin máquina asignada"}
                  {(datos.equipo.modelo || datos.equipo.tipo) && (
                    <span className="block text-sm text-muted-foreground">
                      {[datos.equipo.tipo ? TIPO_EQUIPO[datos.equipo.tipo] : null, datos.equipo.modelo].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
              </li>
              {cfg.identificacionPendiente && (
                <li className="flex items-start gap-2 font-medium text-foreground">
                  <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  Equipo sin identificar: se identifica en «Trabajo».
                </li>
              )}
              {datos.motivo && (
                <li className="flex items-start gap-2 text-foreground">
                  <Info aria-hidden className={ICONO} />
                  <span className="min-w-0 break-words">Motivo: {datos.motivo}</span>
                </li>
              )}
              {datos.decisionVisita && (
                <li className="flex items-start gap-2 text-foreground">
                  <Wallet aria-hidden className={ICONO} />
                  Visita extra: {ETIQUETA_DECISION[datos.decisionVisita].toLowerCase()}
                </li>
              )}
              {datos.notasOficina && (
                <li className="flex items-start gap-2 text-foreground">
                  <FileText aria-hidden className={ICONO} />
                  <span className="min-w-0 whitespace-pre-line break-words">{datos.notasOficina}</span>
                </li>
              )}
            </ul>
          </TarjetaAsistente>
          {status === "in_progress" && startedAt && (
            <TarjetaAsistente titulo="Mantenimiento empezado">
              <p className="flex items-center gap-2 text-[15px] text-foreground">
                <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />A las{" "}
                <span className="tabular-nums">{hora(startedAt)}</span>
              </p>
            </TarjetaAsistente>
          )}
        </>
      ) : paso === 2 ? (
        <>
          {cfg.identificacionPendiente &&
            (datos.hoja ? (
              <TarjetaIdentificarMantenimiento
                datos={datos.hoja.datos}
                customerId={datos.hoja.customerId}
                maintenanceJobId={datos.id}
                equipoId={datos.hoja.equipoId}
                tipoInicial={datos.hoja.tipoInicial}
                texto={datos.hoja.texto}
              />
            ) : (
              <TarjetaAsistente className="border-destructive">
                <p className="flex items-start gap-2 text-[15px] font-medium text-foreground">
                  <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  Identifica el equipo para poder cerrar. Hazlo desde el parte clásico.
                </p>
              </TarjetaAsistente>
            ))}
          {verErrores && cfg.identificacionPendiente && (
            <p className="px-1 text-sm font-medium text-destructive">Falta: identificar el equipo</p>
          )}

          {cfg.pedirAlcance && (
            <TarjetaAsistente className={cn(verErrores && faltas.faltaAlcance && "border-destructive")}>
              <p id="mant-alcance" className="text-base font-semibold text-foreground">
                ¿Qué cambias en la ósmosis?
              </p>
              <div role="radiogroup" aria-labelledby="mant-alcance" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TARIFAS.map((t) => (
                  <BotonTipo key={t} marcado={form.alcance === t} onClick={() => elegirAlcance(t)}>
                    {ETIQUETA_TARIFA[t]}
                  </BotonTipo>
                ))}
              </div>
              {verErrores && faltas.faltaAlcance && <p className="mt-2 text-sm font-medium text-destructive">Falta: contestar</p>}
              <Campo id="mant-alcance-nota" etiqueta="Nota corta" opcional className="mt-4">
                <input
                  id="mant-alcance-nota"
                  value={form.alcanceMotivo}
                  maxLength={500}
                  onChange={(e) => cambiarM({ alcanceMotivo: e.target.value })}
                  placeholder="Lo que has visto"
                  className={CLASE_CAMPO}
                />
              </Campo>
            </TarjetaAsistente>
          )}

          <TarjetaAsistente titulo="Recambios">
            {datos.productos.length === 0 ? (
              <p className="text-[15px] text-muted-foreground">No hay productos dados de alta.</p>
            ) : (
              <>
                {items.length === 0 ? (
                  <p className="text-[15px] text-muted-foreground">Añade lo que hayas gastado en esta visita.</p>
                ) : (
                  <ul className="space-y-3">
                    {items.map((it, k) => (
                      <li key={k} className="rounded-xl border border-border p-3">
                        <label htmlFor={`mant-recambio-${k}`} className="sr-only">
                          Recambio {k + 1}
                        </label>
                        <select
                          id={`mant-recambio-${k}`}
                          value={it.product_id}
                          onChange={(e) => cambiarItem(k, { product_id: e.target.value })}
                          className={CLASE_CAMPO}
                        >
                          {datos.productos.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <div className="mt-2 flex items-center gap-2">
                          <button
                            type="button"
                            aria-label={`Quitar una unidad de ${nombreProducto.get(it.product_id) ?? "recambio"}`}
                            onClick={() => cambiarItem(k, { quantity: Math.max(1, it.quantity - 1) })}
                            disabled={it.quantity <= 1}
                            className={cn(BOTON_SECUNDARIO, "w-14 px-0 disabled:opacity-40", PULSACION)}
                          >
                            <Minus aria-hidden className="h-5 w-5" />
                          </button>
                          <span aria-live="polite" className="min-w-10 text-center text-lg font-semibold tabular-nums text-foreground">
                            {it.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Añadir una unidad de ${nombreProducto.get(it.product_id) ?? "recambio"}`}
                            onClick={() => cambiarItem(k, { quantity: Math.min(999, it.quantity + 1) })}
                            className={cn(BOTON_SECUNDARIO, "w-14 px-0", PULSACION)}
                          >
                            <Plus aria-hidden className="h-5 w-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => cambiarM({ items: items.filter((_, i) => i !== k) })}
                            className={cn(BOTON_SECUNDARIO, "ml-auto", PULSACION)}
                          >
                            <Trash2 aria-hidden className="h-5 w-5" />
                            Quitar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  onClick={() => cambiarM({ items: [...items, { product_id: datos.productos[0]!.id, quantity: 1 }] })}
                  className={cn(BOTON_SECUNDARIO, "mt-3 w-full", PULSACION)}
                >
                  <Plus aria-hidden className="h-5 w-5" />
                  Añadir recambio
                </button>
              </>
            )}
          </TarjetaAsistente>

          <TarjetaAsistente>
            <Campo id="mant-notas" etiqueta="Notas del técnico" opcional>
              <textarea
                id="mant-notas"
                rows={3}
                value={borrador.notas}
                onChange={(e) => cambiar({ notas: e.target.value })}
                placeholder="Observaciones, estado del equipo…"
                className={AREA}
              />
            </Campo>
            <p className="mt-1.5 text-sm text-muted-foreground">Todo se queda en este dispositivo hasta que completes.</p>
          </TarjetaAsistente>
        </>
      ) : paso === 3 ? (
        <>
          {cfg.decisionCobro && (
            <TarjetaAsistente className={cn(verErrores && faltas.faltaDecision && "border-destructive")}>
              <p id="mant-decision" className="text-base font-semibold text-foreground">
                ¿Esta visita se cobra?
              </p>
              {datos.motivo && <p className="mt-1 text-sm text-muted-foreground">Motivo: {datos.motivo}</p>}
              <div role="radiogroup" aria-labelledby="mant-decision" className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                <BotonTipo
                  marcado={form.decision === "cobrar"}
                  onClick={() => cambiarM({ decision: "cobrar" })}
                  icono={<Wallet aria-hidden className="h-5 w-5 shrink-0" />}
                >
                  Se cobra
                </BotonTipo>
                <BotonTipo
                  marcado={form.decision === "garantia"}
                  onClick={() => cambiarM({ decision: "garantia" })}
                  icono={<ShieldCheck aria-hidden className="h-5 w-5 shrink-0" />}
                >
                  Garantía
                </BotonTipo>
              </div>
              {verErrores && faltas.faltaDecision && <p className="mt-2 text-sm font-medium text-destructive">Falta: contestar</p>}
              <p className="mt-2 text-sm text-muted-foreground">Garantía: no se cobra al cliente.</p>
            </TarjetaAsistente>
          )}

          {cobro ? (
            <>
              {cobro.modo === "cobrar" && !cfg.pedirAlcance && (
                <TarjetaAsistente className={cn(verErrores && !form.alcance && "border-destructive")}>
                  <p id="mant-tarifa" className="text-base font-semibold text-foreground">
                    ¿Qué tarifa cobras?
                  </p>
                  <div role="radiogroup" aria-labelledby="mant-tarifa" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {TARIFAS.map((t) => {
                      const p = cobro.precios[t];
                      return (
                        <BotonTipo key={t} marcado={form.alcance === t} onClick={() => elegirAlcance(t)} className="flex-col gap-0 py-2">
                          <span className="block">{ETIQUETA_TARIFA[t]}</span>
                          <span className="block text-sm font-normal tabular-nums text-muted-foreground">
                            {p != null ? `${eur(p)} + IVA` : "Precio a mano"}
                          </span>
                        </BotonTipo>
                      );
                    })}
                  </div>
                </TarjetaAsistente>
              )}
              {cobro.modo === "cobrar" && cfg.pedirAlcance && form.alcance && (
                <p className="px-1 text-sm text-muted-foreground">
                  Tarifa: {ETIQUETA_TARIFA[form.alcance].toLowerCase()}, lo que elegiste en «Trabajo».
                </p>
              )}

              {verCobro && (
                <TarjetaAsistente className={cn(verErrores && faltas.errCobro && "border-destructive")}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-base font-semibold text-foreground">
                      {cobro.modo === "oficina" ? "Diferencia por membrana" : "Cobro del mantenimiento"}
                    </p>
                    {total != null && <p className="text-2xl font-bold tabular-nums text-foreground">{eur(total)}</p>}
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
                    {base != null ? `${eur(base)} + IVA (${cobro.iva} %)` : "Sin precio definido: pon el importe a mano."}
                  </p>

                  <div role="radiogroup" aria-label="¿Cobrado?" className="mt-3 grid grid-cols-2 gap-2">
                    {([
                      [true, "Cobrado"],
                      [false, "No cobrado"],
                    ] as const).map(([v, texto]) => (
                      <BotonTipo
                        key={texto}
                        marcado={form.estadoCobro.cobrado === v}
                        onClick={() => cambiarM({ cobro: cobroTrasCobrado(cobro, form.alcance, m.cobro, v) })}
                      >
                        {texto}
                      </BotonTipo>
                    ))}
                  </div>

                  {form.estadoCobro.cobrado === true && (
                    <>
                      <div role="radiogroup" aria-label="Forma de pago" className="mt-2 grid grid-cols-2 gap-2">
                        {([
                          ["cash", "Efectivo"],
                          ["card", "Tarjeta"],
                        ] as const).map(([metodo, texto]) => (
                          <BotonTipo
                            key={metodo}
                            marcado={form.estadoCobro.metodo === metodo}
                            onClick={() => cambiarM({ cobro: { ...m.cobro, metodo } })}
                          >
                            {texto}
                          </BotonTipo>
                        ))}
                      </div>
                      <Campo id="mant-importe" etiqueta="Importe cobrado, IVA incluido (€)" className="mt-3">
                        <input
                          id="mant-importe"
                          inputMode="decimal"
                          value={form.estadoCobro.importe}
                          onChange={(e) => cambiarM({ cobro: { ...m.cobro, importe: e.target.value } })}
                          placeholder="0,00"
                          className={cn(CLASE_CAMPO, "tabular-nums")}
                        />
                      </Campo>
                    </>
                  )}
                  {form.estadoCobro.cobrado === false && (
                    <Campo id="mant-motivo" etiqueta="¿Por qué no has cobrado?" className="mt-3">
                      <input
                        id="mant-motivo"
                        value={form.estadoCobro.motivo}
                        maxLength={500}
                        onChange={(e) => cambiarM({ cobro: { ...m.cobro, motivo: e.target.value } })}
                        placeholder="Pagará en la oficina…"
                        className={CLASE_CAMPO}
                      />
                      <p className="text-sm text-muted-foreground">Se avisa a la oficina para que lo cobre.</p>
                    </Campo>
                  )}
                </TarjetaAsistente>
              )}
              {verErrores && faltas.errCobro && <p className="px-1 text-sm font-medium text-destructive">Falta: {faltas.errCobro.toLowerCase()}</p>}
              {!verCobro && cobro.modo === "oficina" && (
                <TarjetaAsistente>
                  <p className="flex items-start gap-2 text-[15px] text-foreground">
                    <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    Pagada en la oficina. No hay nada que cobrar.
                  </p>
                </TarjetaAsistente>
              )}
            </>
          ) : (
            !cfg.decisionCobro || form.decision ? (
              <TarjetaAsistente>
                <p className="flex items-start gap-2 text-[15px] text-foreground">
                  <Info aria-hidden className={ICONO} />
                  {form.decision === "garantia" ? "Garantía: esta visita no se cobra." : "Esta visita no se cobra en mano."}
                </p>
              </TarjetaAsistente>
            ) : null
          )}
        </>
      ) : (
        <>
          <TarjetaAsistente titulo="Vas a cerrar">
            <ul className="space-y-2 text-[15px]">
              <li className="flex items-start gap-2 text-foreground">
                <Wrench aria-hidden className={ICONO} />
                <span className="min-w-0 break-words">
                  {datos.equipo.nombre ?? "Sin máquina asignada"}
                  {form.alcance && (cfg.pedirAlcance || cobro) && (
                    <span className="block text-sm text-muted-foreground">{ETIQUETA_TARIFA[form.alcance]}</span>
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2 text-foreground">
                <Package aria-hidden className={ICONO} />
                <span className="min-w-0">
                  {items.length === 0
                    ? "Sin recambios"
                    : items.map((it) => `${nombreProducto.get(it.product_id) ?? "Recambio"} · ${it.quantity}`).join(", ")}
                </span>
              </li>
              {borrador.notas.trim() && (
                <li className="flex items-start gap-2 text-foreground">
                  <FileText aria-hidden className={ICONO} />
                  <span className="min-w-0 whitespace-pre-line break-words">{borrador.notas.trim()}</span>
                </li>
              )}
              <li className="flex items-start gap-2 text-foreground">
                <Wallet aria-hidden className={ICONO} />
                <span className="min-w-0 tabular-nums">
                  {form.decision === "garantia" && cfg.decisionCobro
                    ? "Garantía: no se cobra"
                    : verCobro
                      ? form.estadoCobro.cobrado
                        ? `Cobrado ${form.estadoCobro.importe} € ${form.estadoCobro.metodo === "card" ? "con tarjeta" : "en efectivo"}`
                        : `Sin cobrar: ${form.estadoCobro.motivo.trim()}`
                      : "No se cobra en mano"}
                </span>
              </li>
            </ul>
            {datos.notasOficina && (
              <p className="mt-3 text-sm text-muted-foreground">
                Al cerrar, las notas de la oficina se conservan y las tuyas se añaden debajo con la fecha y tu nombre, igual
                que en el parte clásico.
              </p>
            )}
          </TarjetaAsistente>
          {motivoCierre && (
            <p className="flex items-start gap-2 px-1 text-sm font-medium text-foreground">
              <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              {motivoCierre}
            </p>
          )}
        </>
      )}
    </Armazon>
  );
}
