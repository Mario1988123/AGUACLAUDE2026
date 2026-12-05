"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { AlertCircle, Clock, Image as ImagenIcono, Info, Lock, MapPin, Minus, Plus, Trash2 } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { pickPrice } from "@/modules/proposals/pick-price";
import { planCoincide, type DestinatarioPrecio, type PlanPropuesta } from "@/modules/proposals/linea-por-defecto";
import { TarjetaAsistente } from "./columna-derecha";
import { PrecioEditable } from "./precio-editable";
import { CLASE_CAMPO } from "./campos";
import type { RefsPaso2 } from "./use-paso-tarifas";
import { SelectorDireccionLinea } from "./direcciones-entrega-ui";
import { cambiarDireccionLinea, eligeDireccion, type DireccionEntrega } from "./direcciones-entrega";
import {
  MAX_UNIDADES,
  MODALIDADES,
  NOTA_FINANCIADA,
  TEXTO_LECTURA,
  anadirModeloAlEstado,
  cambiarDuracion,
  cambiarPrecio,
  cambiarUnidades,
  duracionAlElegir,
  duracionesRenting,
  importeTotal,
  modelosDeTipo,
  planDeModalidad,
  quitarLinea,
  tiposDeEquipo,
  unidadesDe,
  type CampoTarifas,
  type EstadoTarifas,
  type LineaTarifa,
  type Modalidad,
  type MotivoLectura,
  type ProductoTarifa,
} from "./paso-tarifas";

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

function importe(cents: number, plan: PlanPropuesta | null): string {
  const t = EUR.format(cents / 100);
  return plan && plan !== "cash" ? `${t}/mes` : t;
}

const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";

/** Etiqueta de IVA del precio del producto (la de `pickPrice`). */
function etiquetaIva(
  producto: ProductoTarifa | undefined,
  plan: PlanPropuesta,
  duracion: number | null,
  destinatario: DestinatarioPrecio,
): string | null {
  const pl = producto?.plans.find((x) => planCoincide(x, plan, duracion));
  if (!pl) return null;
  return pickPrice(pl, destinatario).label === "Base imponible" ? "+ IVA" : "IVA incluido";
}

function MensajeFalta({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-destructive">
      <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
      Falta: {texto}
    </p>
  );
}

function Foto({ url, className }: { url: string | null; className?: string }) {
  return (
    <div className={cn("flex items-center justify-center overflow-hidden bg-muted", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" loading="lazy" className="h-full w-full object-contain" />
      ) : (
        <ImagenIcono aria-hidden className="h-6 w-6 text-muted-foreground" />
      )}
    </div>
  );
}

/**
 * Paso 2 «Tarifas» (fase 6): modalidad → tipo de equipo con foto → modelo
 * con precio → unidades. Los precios son los del CRM (`pickPrice` /
 * `emptyItem`); aquí no se escribe ningún importe.
 */
export function PasoTarifas({
  productos,
  destinatario,
  estado,
  setEstado,
  errorDe,
  refs,
  soloLectura,
  propuestaId,
  direcciones = [],
  salirHref,
  soloModalidades,
}: {
  productos: ProductoTarifa[];
  destinatario: DestinatarioPrecio;
  estado: EstadoTarifas;
  setEstado: Dispatch<SetStateAction<EstadoTarifas>>;
  errorDe: (c: CampoTarifas) => string | null;
  refs: RefsPaso2;
  soloLectura: MotivoLectura | null;
  propuestaId: string | null;
  /**
   * Fase 14: direcciones de entrega del cliente. Llega vacía con el
   * interruptor `multi_direccion` apagado y entonces no se ve nada nuevo.
   */
  direcciones?: DireccionEntrega[];
  /** Esperando aprobación: salida del asistente sin atasco (B2). */
  salirHref?: string;
  /**
   * Modalidades que se ofrecen (alta a distancia: solo alquiler). Sin pasar,
   * salen todas, como siempre.
   */
  soloModalidades?: Modalidad[];
}) {
  const plan = planDeModalidad(estado.modalidad);
  const modalidades = soloModalidades ? MODALIDADES.filter((o) => soloModalidades.includes(o.modalidad)) : MODALIDADES;
  const conDirecciones = eligeDireccion(true, direcciones);
  const rentings = duracionesRenting(productos);
  const tipos = plan ? tiposDeEquipo(productos, plan, estado.duracion) : [];
  const [tipo, setTipo] = useState<string | null>(() => {
    // Abre el tipo del primer equipo elegido (o nada).
    const primero = productos.find((p) => p.id === estado.lineas[0]?.product_id);
    return primero ? (primero.category_id ?? "sin-categoria") : null;
  });
  const tipoVisible = tipos.some((t) => t.clave === tipo) ? tipo : null;
  const modelos = plan && tipoVisible ? modelosDeTipo(productos, tipoVisible, plan, estado.duracion, destinatario) : [];
  const total = importeTotal(estado.lineas);

  if (soloLectura) {
    return (
      <ResumenLectura
        motivo={soloLectura}
        estado={estado}
        plan={plan}
        propuestaId={propuestaId}
        direcciones={direcciones}
        salirHref={salirHref}
      />
    );
  }

  function elegirModalidad(m: Modalidad) {
    const nuevo = planDeModalidad(m);
    if (!nuevo || m === estado.modalidad) return;
    // Como el formulario clásico: al cambiar de plan se vacían las líneas
    // (los precios son otros).
    setEstado((e) => ({ modalidad: m, duracion: duracionAlElegir(nuevo, e.duracion, rentings), lineas: [] }));
    setTipo(null);
  }

  function elegirDuracion(meses: number) {
    if (!plan) return;
    setEstado((e) => ({
      ...e,
      duracion: meses,
      lineas: cambiarDuracion(e.lineas, productos, plan, meses, destinatario),
    }));
  }

  const setLineas = (f: (l: LineaTarifa[]) => LineaTarifa[]) => setEstado((e) => ({ ...e, lineas: f(e.lineas) }));

  return (
    <>
      <TarjetaAsistente titulo="Modalidad">
        <div
          ref={refs.modalidad}
          tabIndex={-1}
          role="radiogroup"
          aria-label="Modalidad de pago"
          className="grid grid-cols-2 gap-2 outline-none md:grid-cols-4"
        >
          {modalidades.map((o) => {
            const marcado = estado.modalidad === o.modalidad;
            const deshabilitada = o.plan === null;
            return (
              <button
                key={o.modalidad}
                type="button"
                role="radio"
                aria-checked={marcado}
                aria-disabled={deshabilitada || undefined}
                onClick={() => elegirModalidad(o.modalidad)}
                className={cn(
                  "flex min-h-16 min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left",
                  !deshabilitada && PULSACION,
                  marcado
                    ? "border-primary bg-primary/10 ring-1 ring-primary"
                    : "border-border bg-card",
                  deshabilitada && "cursor-not-allowed border-dashed bg-muted/40",
                )}
              >
                <span className={cn("text-base font-semibold", deshabilitada ? "text-muted-foreground" : "text-foreground")}>
                  {o.texto}
                </span>
                <span className="text-sm text-muted-foreground">{deshabilitada ? "Todavía no disponible" : o.detalle}</span>
              </button>
            );
          })}
        </div>
        {!soloModalidades && (
          <p className="mt-3 flex items-start gap-1.5 text-sm text-muted-foreground">
            <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{NOTA_FINANCIADA}</span>
          </p>
        )}
        {estado.lineas.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">Al cambiar de modalidad se vacían los equipos elegidos.</p>
        )}
        <MensajeFalta texto={errorDe("modalidad")} />
      </TarjetaAsistente>

      {plan && plan !== "cash" && (
        <TarjetaAsistente titulo={plan === "rental" ? "Permanencia" : "Duración del renting"}>
          <div ref={refs.duracion} tabIndex={-1} className="outline-none">
            {plan === "rental" ? (
              <div className="flex items-center gap-3">
                <label htmlFor="pt-meses" className="sr-only">
                  Permanencia en meses
                </label>
                <input
                  id="pt-meses"
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="done"
                  autoComplete="off"
                  value={estado.duracion ?? ""}
                  onChange={(ev) => {
                    const n = Number.parseInt(ev.target.value.replace(/\D/g, ""), 10);
                    setEstado((e) => ({ ...e, duracion: Number.isFinite(n) && n > 0 ? Math.min(n, 120) : null }));
                  }}
                  aria-invalid={Boolean(errorDe("duracion")) || undefined}
                  className={cn(CLASE_CAMPO, "max-w-32 tabular-nums")}
                />
                <span className="text-base text-foreground">meses</span>
              </div>
            ) : rentings.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ningún producto tiene precio de renting en el CRM.</p>
            ) : (
              <div role="radiogroup" aria-label="Duración del renting" className="flex flex-wrap gap-2">
                {rentings.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={estado.duracion === m}
                    onClick={() => elegirDuracion(m)}
                    className={cn(
                      "min-h-12 rounded-xl border px-4 text-base font-medium tabular-nums",
                      PULSACION,
                      estado.duracion === m
                        ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
                        : "border-border bg-card text-muted-foreground",
                    )}
                  >
                    {m} meses
                  </button>
                ))}
              </div>
            )}
            <MensajeFalta texto={errorDe("duracion")} />
          </div>
        </TarjetaAsistente>
      )}

      <TarjetaAsistente titulo="Tipo de equipo">
        {!plan ? (
          <p className="text-sm text-muted-foreground">Elige antes la modalidad.</p>
        ) : tipos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ningún equipo tiene precio de {MODALIDADES.find((o) => o.plan === plan)?.texto.toLowerCase()} en el CRM.
            Se pone en Productos.
          </p>
        ) : (
          <div role="radiogroup" aria-label="Tipo de equipo" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {tipos.map((t) => (
              <button
                key={t.clave}
                type="button"
                role="radio"
                aria-checked={tipoVisible === t.clave}
                onClick={() => setTipo(t.clave)}
                className={cn(
                  "flex min-w-0 flex-col overflow-hidden rounded-xl border text-left",
                  PULSACION,
                  tipoVisible === t.clave ? "border-primary ring-1 ring-primary" : "border-border bg-card",
                )}
              >
                <Foto url={t.foto} className="aspect-[4/3] w-full" />
                <span className="px-3 pt-2 text-base font-semibold leading-tight text-foreground">{t.nombre}</span>
                <span className="px-3 pb-2 text-sm text-muted-foreground">
                  {t.modelos} {t.modelos === 1 ? "modelo" : "modelos"}
                </span>
              </button>
            ))}
          </div>
        )}
      </TarjetaAsistente>

      {plan && tipoVisible && (
        <TarjetaAsistente titulo={`Modelos · ${tipos.find((t) => t.clave === tipoVisible)?.nombre ?? ""}`}>
          <ul className="divide-y divide-border">
            {modelos.map((m) => {
              const unidades = unidadesDe(estado.lineas, m.producto.id);
              const sinPrecio = m.importe_cents <= 0;
              return (
                <li key={m.producto.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <Foto url={m.producto.main_image_url} className="h-14 w-14 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-medium text-foreground">{m.producto.name}</p>
                    <p className="text-sm tabular-nums text-foreground">
                      {sinPrecio ? (
                        <span className="text-muted-foreground">Sin precio en el CRM</span>
                      ) : (
                        <>
                          <span className="font-semibold">{importe(m.importe_cents, plan)}</span>{" "}
                          <span className="text-muted-foreground">
                            {m.precio.label === "Base imponible" ? "+ IVA" : "IVA incluido"}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={sinPrecio}
                    onClick={() => setEstado((e) => anadirModeloAlEstado(e, m.producto, plan, destinatario))}
                    aria-label={`Añadir ${m.producto.name}`}
                    className={cn(
                      "flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-base font-medium text-foreground disabled:opacity-50",
                      PULSACION,
                    )}
                  >
                    <Plus aria-hidden className="h-5 w-5" />
                    {unidades > 0 ? <span className="tabular-nums">{unidades}</span> : "Añadir"}
                  </button>
                </li>
              );
            })}
          </ul>
        </TarjetaAsistente>
      )}

      <TarjetaAsistente titulo="Equipos elegidos">
        <div ref={refs.equipos} tabIndex={-1} className="outline-none">
          {estado.lineas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no has elegido ningún equipo.</p>
          ) : (
            <ul className="divide-y divide-border">
              {estado.lineas.map((l, i) => {
                const prod = productos.find((p) => p.id === l.product_id);
                const iva = plan ? etiquetaIva(prod, plan, estado.duracion, destinatario) : null;
                return (
                  <li key={`${l.product_id}-${i}`} className="py-3 first:pt-0">
                    <PrecioEditable
                      cents={l.unit_price_cents}
                      nombre={l.nombre}
                      sufijo={plan && plan !== "cash" ? "/mes" : ""}
                      onCambiar={(c) => setLineas((ls) => cambiarPrecio(ls, i, c))}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0 break-words text-base font-medium text-foreground">{l.nombre}</span>
                        <span className="shrink-0 text-base font-semibold tabular-nums text-foreground underline decoration-dotted underline-offset-4">
                          {importe(l.unit_price_cents * l.quantity, plan)}
                        </span>
                      </span>
                      <span className="block text-sm tabular-nums text-muted-foreground">
                        {importe(l.unit_price_cents, plan)} por unidad{iva ? ` · ${iva}` : ""}
                      </span>
                    </PrecioEditable>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Quitar una unidad de ${l.nombre}`}
                        onClick={() =>
                          setLineas((ls) => (l.quantity <= 1 ? quitarLinea(ls, i) : cambiarUnidades(ls, i, l.quantity - 1)))
                        }
                        className={cn("flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card", PULSACION)}
                      >
                        <Minus aria-hidden className="h-5 w-5" />
                      </button>
                      <span aria-live="polite" className="min-w-10 text-center text-lg font-semibold tabular-nums text-foreground">
                        {l.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Añadir una unidad de ${l.nombre}`}
                        disabled={l.quantity >= MAX_UNIDADES}
                        onClick={() => setLineas((ls) => cambiarUnidades(ls, i, l.quantity + 1))}
                        className={cn(
                          "flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card disabled:opacity-50",
                          PULSACION,
                        )}
                      >
                        <Plus aria-hidden className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Quitar ${l.nombre}`}
                        onClick={() => setLineas((ls) => quitarLinea(ls, i))}
                        className={cn(
                          "ml-auto flex min-h-12 items-center gap-1.5 rounded-xl px-3 text-base font-medium text-destructive",
                          PULSACION,
                        )}
                      >
                        <Trash2 aria-hidden className="h-5 w-5" />
                        Quitar
                      </button>
                    </div>
                    {conDirecciones && l.parent_index == null ? (
                      <SelectorDireccionLinea
                        id={`se-instala-en-${i}`}
                        nombre={l.nombre}
                        direcciones={direcciones}
                        valor={l.installation_address_id ?? null}
                        onCambiar={(id) => setLineas((ls) => cambiarDireccionLinea(ls, i, id, direcciones))}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {estado.lineas.length > 0 && (
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-border pt-3">
              <span className="text-base font-medium text-foreground">
                {plan === "cash" ? "Total" : "Cuota mensual total"}
              </span>
              <span className="text-xl font-semibold tabular-nums text-foreground">{importe(total, plan)}</span>
            </div>
          )}
          <MensajeFalta texto={errorDe("equipos")} />
        </div>
      </TarjetaAsistente>
    </>
  );
}

/** Solo lectura: propuesta aceptada, esperando aprobación, cerrada o con packs. */
function ResumenLectura({
  motivo,
  estado,
  plan,
  propuestaId,
  direcciones = [],
  salirHref,
}: {
  motivo: MotivoLectura;
  estado: EstadoTarifas;
  plan: PlanPropuesta | null;
  propuestaId: string | null;
  /** Fase 14 (B.3.6): con alguna línea en otra dirección, se dice dónde se instala cada una. */
  direcciones?: DireccionEntrega[];
  salirHref?: string;
}) {
  // Sin ninguna línea con dirección, la lista queda idéntica a la de siempre.
  const conDireccion = direcciones.length > 0 && estado.lineas.some((l) => !!l.installation_address_id);
  const dondeSeInstala = (id: string | null | undefined): string => {
    const d = id ? direcciones.find((x) => x.id === id) : direcciones.find((x) => x.principal);
    if (!d) return id ? "Otra dirección" : "Dirección principal";
    return d.principal ? `Principal · ${d.texto}` : d.texto;
  };
  const t = TEXTO_LECTURA[motivo];
  const Icono = motivo === "esperando_aprobacion" ? Clock : Lock;
  const modalidad = MODALIDADES.find((o) => o.modalidad === estado.modalidad)?.texto ?? "—";
  // Financiada (creada fuera): sin «/mes», no se sabe si la línea es cuota.
  const plano = plan;
  return (
    <>
      <div
        role="status"
        className={cn(
          "flex items-start gap-3 rounded-2xl border-2 p-4",
          motivo === "esperando_aprobacion" ? "border-amber-500 bg-amber-500/10" : "border-border bg-muted/40",
        )}
      >
        <Icono aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-foreground" />
        <div className="min-w-0 text-sm">
          <p className="text-base font-semibold text-foreground">{t.titulo}</p>
          <p className="mt-0.5 text-foreground">{t.texto}</p>
          {propuestaId && (
            <Link
              href={`/propuestas/${propuestaId}`}
              prefetch={false}
              className="mt-3 inline-flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
            >
              Ver la propuesta
            </Link>
          )}
          {motivo === "esperando_aprobacion" && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                // Recarga entera: el estado del paso se inicia con lo que trae el servidor.
                onClick={() => window.location.reload()}
                className="inline-flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
              >
                Comprobar si ya está aprobada
              </button>
              {salirHref && (
                <Link
                  href={salirHref as never}
                  prefetch={false}
                  className="inline-flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
                >
                  Salir y seguir luego
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
      <TarjetaAsistente titulo="Tarifa">
        <dl className="grid grid-cols-2 gap-3 text-[15px]">
          <div>
            <dt className="text-sm text-muted-foreground">Modalidad</dt>
            <dd className="font-medium text-foreground">{modalidad}</dd>
          </div>
          {plan !== "cash" && estado.duracion ? (
            <div>
              <dt className="text-sm text-muted-foreground">Duración</dt>
              <dd className="font-medium tabular-nums text-foreground">{estado.duracion} meses</dd>
            </div>
          ) : null}
        </dl>
        <ul className="mt-4 divide-y divide-border">
          {estado.lineas.map((l, i) => (
            <li key={`${l.product_id}-${i}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0 break-words text-base text-foreground">
                <span className="tabular-nums">{l.quantity} ×</span> {l.nombre}
                {l.pack_role ? <span className="text-sm text-muted-foreground"> (pack)</span> : null}
                {conDireccion && (
                  <span className="mt-0.5 flex items-start gap-1 text-sm text-muted-foreground">
                    <MapPin aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">Se instala en: {dondeSeInstala(l.installation_address_id)}</span>
                  </span>
                )}
              </span>
              <span className="shrink-0 text-base font-medium tabular-nums text-foreground">
                {importe(l.unit_price_cents * l.quantity, plano)}
              </span>
            </li>
          ))}
        </ul>
        {estado.lineas.length > 0 && (
          <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-border pt-3">
            <span className="text-base font-medium text-foreground">{plano === "cash" ? "Total" : "Cuota mensual total"}</span>
            <span className="text-xl font-semibold tabular-nums text-foreground">
              {importe(importeTotal(estado.lineas), plano)}
            </span>
          </div>
        )}
      </TarjetaAsistente>
    </>
  );
}
