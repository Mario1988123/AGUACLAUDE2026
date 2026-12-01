"use client";

import { useState, type RefObject } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Image as ImagenIcono,
  MapPin,
  Minus,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { KIND_LABEL } from "@/modules/addresses/schemas";
import { DisponibilidadEditor } from "@/modules/free-trials/disponibilidad-editor";
import { resumenDisponibilidad, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { BloqueDireccion, type BloqueDireccionRef } from "./bloque-direccion";
import { BotonTipo, CLASE_CAMPO, Campo } from "./campos";
import { TarjetaAsistente } from "./columna-derecha";
import { TIPOS_DIRECCION, type DireccionForm } from "./paso-datos";
import {
  MAX_UNIDADES_PRUEBA,
  filtrarProductos,
  ponerUnidades,
  unidadesDeEquipo,
  type DireccionPrueba,
  type DuenoPrueba,
  type EquipoPrueba,
  type EstadoPrueba,
  type ProductoPrueba,
} from "./paso-prueba";

const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";

/** Cuántos productos se pintan a la vez; el resto se encuentra buscando. */
const MAX_VISIBLES = 40;

function MensajeFalta({ texto, id }: { texto: string | null | undefined; id?: string }) {
  if (!texto) return null;
  return (
    <p id={id} className="mt-3 flex items-center gap-1.5 text-sm font-medium text-destructive">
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

// ── Paso 1 · Dónde ─────────────────────────────────────────────────────────

export function PasoDonde({
  direcciones,
  estado,
  setEstado,
  nueva,
  setNueva,
  erroresNueva,
  errorDireccion,
  bloqueRef,
  primeraRef,
}: {
  direcciones: DireccionPrueba[];
  estado: EstadoPrueba;
  setEstado: (f: (e: EstadoPrueba) => EstadoPrueba) => void;
  nueva: DireccionForm;
  setNueva: (p: Partial<DireccionForm>) => void;
  erroresNueva: { calle?: string | null; cp?: string | null; poblacion?: string | null };
  errorDireccion: string | null;
  bloqueRef: RefObject<BloqueDireccionRef | null>;
  primeraRef: RefObject<HTMLButtonElement | null>;
}) {
  const tipos = TIPOS_DIRECCION.some((t) => t.kind === nueva.kind)
    ? TIPOS_DIRECCION
    : [...TIPOS_DIRECCION, { kind: nueva.kind, texto: KIND_LABEL[nueva.kind] }];

  return (
    <>
      <TarjetaAsistente titulo="Dirección de instalación">
        <p className="mb-3 text-sm text-muted-foreground">
          Dónde se instala la prueba. Es obligatoria: el instalador la necesita para ir.
        </p>
        {direcciones.length > 0 && (
          <div role="radiogroup" aria-label="Dirección de instalación" className="space-y-2">
            {direcciones.map((d, i) => {
              const marcada = !estado.nuevaDireccion && estado.direccionId === d.id;
              return (
                <button
                  key={d.id}
                  ref={i === 0 ? primeraRef : undefined}
                  type="button"
                  role="radio"
                  aria-checked={marcada}
                  onClick={() => setEstado((e) => ({ ...e, direccionId: d.id, nuevaDireccion: false }))}
                  className={cn(
                    "flex min-h-14 w-full items-start gap-3 rounded-xl border p-3 text-left",
                    PULSACION,
                    marcada ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card",
                  )}
                >
                  <MapPin aria-hidden className={cn("mt-0.5 h-5 w-5 shrink-0", marcada ? "text-primary" : "text-muted-foreground")} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold text-foreground">
                      {d.titulo}
                      {d.principal && <span className="font-normal text-muted-foreground"> · principal</span>}
                    </span>
                    <span className="block break-words text-[15px] text-foreground">{d.linea}</span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              role="radio"
              aria-checked={estado.nuevaDireccion}
              onClick={() => setEstado((e) => ({ ...e, nuevaDireccion: true }))}
              className={cn(
                "flex min-h-14 w-full items-center gap-3 rounded-xl border border-dashed p-3 text-left text-base font-medium",
                PULSACION,
                estado.nuevaDireccion ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "border-border text-foreground",
              )}
            >
              <Plus aria-hidden className="h-5 w-5 shrink-0" />
              Otra dirección
            </button>
          </div>
        )}
        {direcciones.length === 0 && (
          <p className="rounded-xl border border-dashed border-amber-400 bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            No tiene ninguna dirección guardada. Escríbela aquí: se guarda al pulsar «Siguiente».
          </p>
        )}
        {!estado.nuevaDireccion && <MensajeFalta texto={errorDireccion} />}
      </TarjetaAsistente>

      {estado.nuevaDireccion && (
        <TarjetaAsistente titulo="Nueva dirección">
          <div role="radiogroup" aria-label="Tipo de dirección" className="mb-4 flex flex-wrap gap-2">
            {tipos.map((t) => (
              <BotonTipo
                key={t.kind}
                marcado={nueva.kind === t.kind}
                onClick={() => setNueva({ kind: t.kind })}
                className="flex-1 basis-[6.5rem] px-3"
              >
                {t.texto}
              </BotonTipo>
            ))}
          </div>
          <Campo id="pp-dir-nombre" etiqueta="Nombre de la dirección" opcional className="mb-4">
            <input
              id="pp-dir-nombre"
              value={nueva.label}
              onChange={(e) => setNueva({ label: e.target.value })}
              autoCapitalize="sentences"
              placeholder="P. ej. Segunda residencia"
              className={CLASE_CAMPO}
            />
          </Campo>
          <BloqueDireccion ref={bloqueRef} idBase="pp-dir" valor={nueva} onCambio={setNueva} errores={erroresNueva} />
          <p className="mt-3 text-sm text-muted-foreground">
            Se guarda en la ficha al pulsar «Siguiente», como cualquier otra dirección.
          </p>
        </TarjetaAsistente>
      )}
    </>
  );
}

// ── Paso 2 · Equipos ───────────────────────────────────────────────────────

export function PasoEquipos({
  productos,
  hayMarcados,
  equipos,
  setEquipos,
  errorEquipos,
  buscarRef,
}: {
  productos: ProductoPrueba[];
  hayMarcados: boolean;
  equipos: EquipoPrueba[];
  setEquipos: (f: (e: EquipoPrueba[]) => EquipoPrueba[]) => void;
  errorEquipos: string | null;
  buscarRef: RefObject<HTMLInputElement | null>;
}) {
  const [busqueda, setBusqueda] = useState("");
  const encontrados = filtrarProductos(productos, busqueda);
  const visibles = encontrados.slice(0, MAX_VISIBLES);
  const elegidos = equipos
    .map((e) => ({ e, p: productos.find((p) => p.id === e.product_id) }))
    .filter((x): x is { e: EquipoPrueba; p: ProductoPrueba } => Boolean(x.p));

  return (
    <>
      <TarjetaAsistente titulo="Equipos en prueba">
        {elegidos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Elige abajo los equipos que se le dejan en prueba.</p>
        ) : (
          <ul className="space-y-2">
            {elegidos.map(({ e, p }) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-2">
                <Foto url={p.foto} className="h-14 w-14 shrink-0 rounded-lg" />
                <span className="min-w-0 flex-1 basis-40 text-base font-medium text-foreground">{p.nombre}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Quitar una unidad de ${p.nombre}`}
                    onClick={() => setEquipos((l) => ponerUnidades(l, p.id, e.quantity - 1))}
                    className={cn("flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card", PULSACION)}
                  >
                    {e.quantity > 1 ? <Minus aria-hidden className="h-5 w-5" /> : <Trash2 aria-hidden className="h-5 w-5 text-destructive" />}
                  </button>
                  <span aria-live="polite" className="min-w-8 text-center text-lg font-semibold tabular-nums text-foreground">
                    {e.quantity}
                  </span>
                  <button
                    type="button"
                    aria-label={`Añadir una unidad de ${p.nombre}`}
                    disabled={e.quantity >= MAX_UNIDADES_PRUEBA}
                    onClick={() => setEquipos((l) => ponerUnidades(l, p.id, e.quantity + 1))}
                    className={cn("flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card disabled:opacity-50", PULSACION)}
                  >
                    <Plus aria-hidden className="h-5 w-5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <MensajeFalta texto={errorEquipos} />
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Elegir equipo">
        {!hayMarcados && productos.length > 0 && (
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Aún no hay ningún producto marcado como «Disponible en prueba gratuita», así que salen todos.
            El admin lo marca en la ficha de cada producto.
          </p>
        )}
        {productos.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            No hay productos disponibles para prueba gratuita.
          </p>
        ) : (
          <>
            <div className="relative mb-3">
              <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={buscarRef}
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                aria-label="Buscar equipo"
                placeholder="Buscar por nombre o tipo"
                enterKeyHint="search"
                autoComplete="off"
                className={cn(CLASE_CAMPO, "pl-12")}
              />
            </div>
            {encontrados.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ningún equipo con ese nombre.</p>
            ) : (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {visibles.map((p) => {
                  const n = unidadesDeEquipo(equipos, p.id);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={n > 0}
                        onClick={() => setEquipos((l) => (n > 0 ? l : ponerUnidades(l, p.id, 1)))}
                        className={cn(
                          "flex min-h-[72px] w-full items-center gap-3 rounded-xl border p-2 text-left",
                          PULSACION,
                          n > 0 ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card",
                        )}
                      >
                        <Foto url={p.foto} className="h-14 w-14 shrink-0 rounded-lg" />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-base font-medium text-foreground">{p.nombre}</span>
                          {p.categoria && <span className="block text-sm text-muted-foreground">{p.categoria}</span>}
                        </span>
                        {n > 0 ? (
                          <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">
                            <CheckCircle2 aria-hidden className="h-5 w-5" />
                            <span className="tabular-nums">{n}</span>
                          </span>
                        ) : (
                          <Plus aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {encontrados.length > visibles.length && (
              <p className="mt-3 text-sm text-muted-foreground">
                Hay {encontrados.length - visibles.length} más: escribe para buscarlos.
              </p>
            )}
          </>
        )}
      </TarjetaAsistente>
    </>
  );
}

// ── Paso 3 · Cuándo puede ──────────────────────────────────────────────────

export function PasoCuando({
  estado,
  setEstado,
  puedeAgendar,
  errorDisponibilidad,
  errorDuracion,
  duracionRef,
  disponibilidadRef,
}: {
  estado: EstadoPrueba;
  setEstado: (f: (e: EstadoPrueba) => EstadoPrueba) => void;
  puedeAgendar: boolean;
  errorDisponibilidad: string | null;
  errorDuracion: string | null;
  duracionRef: RefObject<HTMLInputElement | null>;
  disponibilidadRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <>
      <TarjetaAsistente titulo={puedeAgendar ? "Disponibilidad del cliente (opcional)" : "Días propuestos para la instalación"}>
        <p className="mb-3 text-sm text-muted-foreground">
          {puedeAgendar
            ? "Qué días y a qué horas se le puede instalar. Lo verá quien programe la visita."
            : "Qué días y a qué horas le viene bien al cliente. El admin los verá, le llamará y agendará la instalación."}
        </p>
        <div ref={disponibilidadRef} tabIndex={-1} className="focus:outline-none">
          <DisponibilidadEditor
            inicial={estado.disponibilidad}
            onChange={(d: Disponibilidad | null) => setEstado((e) => ({ ...e, disponibilidad: d }))}
          />
        </div>
        <MensajeFalta texto={errorDisponibilidad} />
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Prueba">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <Campo id="pp-duracion" etiqueta="Duración (días)" error={errorDuracion}>
            <input
              id="pp-duracion"
              ref={duracionRef}
              value={estado.duracion}
              onChange={(e) => setEstado((s) => ({ ...s, duracion: e.target.value.replace(/\D/g, "").slice(0, 3) }))}
              inputMode="numeric"
              pattern="[0-9]*"
              enterKeyHint="next"
              autoComplete="off"
              aria-invalid={errorDuracion ? true : undefined}
              className={cn(CLASE_CAMPO, "tabular-nums")}
            />
          </Campo>
          <Campo id="pp-notas" etiqueta="Notas internas" opcional>
            <textarea
              id="pp-notas"
              value={estado.notas}
              onChange={(e) => setEstado((s) => ({ ...s, notas: e.target.value }))}
              rows={3}
              autoCapitalize="sentences"
              placeholder="Acceso, quién estará en casa…"
              className={`${CLASE_CAMPO} h-auto min-h-28 py-3`}
            />
          </Campo>
        </div>
      </TarjetaAsistente>
    </>
  );
}

// ── Paso 4 · Resumen ───────────────────────────────────────────────────────

function Fila({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{etiqueta}</dt>
      <dd className="break-words text-[17px] font-medium text-foreground">{children}</dd>
    </div>
  );
}

export function PasoResumen({
  dueno,
  direccion,
  equipos,
  productos,
  estado,
  condiciones,
  onCondiciones,
  onIr,
}: {
  dueno: DuenoPrueba;
  direccion: DireccionPrueba | null;
  equipos: EquipoPrueba[];
  productos: ProductoPrueba[];
  estado: EstadoPrueba;
  condiciones: string;
  onCondiciones: (texto: string) => void;
  onIr: (paso: number) => void;
}) {
  const dias = resumenDisponibilidad(estado.disponibilidad);
  const cambiar = (paso: number) => (
    <button
      type="button"
      onClick={() => onIr(paso)}
      className={cn("min-h-12 shrink-0 rounded-xl px-3 text-base font-medium text-primary", PULSACION)}
    >
      Cambiar
    </button>
  );
  return (
    <>
      <TarjetaAsistente>
        <div className="-mt-2 mb-1 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">Dónde</h2>
          {cambiar(1)}
        </div>
        <dl className="space-y-3">
          <Fila etiqueta={dueno.tipo === "customer" ? "Cliente" : "Lead"}>{dueno.nombre}</Fila>
          <Fila etiqueta="Dirección de instalación">
            {direccion ? (
              <>
                {direccion.titulo}
                <span className="block font-normal">{direccion.linea}</span>
              </>
            ) : (
              "—"
            )}
          </Fila>
        </dl>
      </TarjetaAsistente>

      <TarjetaAsistente>
        <div className="-mt-2 mb-1 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">Equipos</h2>
          {cambiar(2)}
        </div>
        <ul className="space-y-2">
          {equipos.map((e) => {
            const p = productos.find((x) => x.id === e.product_id);
            if (!p) return null;
            return (
              <li key={e.product_id} className="flex items-center gap-3">
                <Foto url={p.foto} className="h-12 w-12 shrink-0 rounded-lg" />
                <span className="min-w-0 flex-1 text-[17px] font-medium text-foreground">{p.nombre}</span>
                <span className="shrink-0 text-[17px] font-semibold tabular-nums text-foreground">× {e.quantity}</span>
              </li>
            );
          })}
        </ul>
      </TarjetaAsistente>

      <TarjetaAsistente>
        <div className="-mt-2 mb-1 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">Cuándo puede</h2>
          {cambiar(3)}
        </div>
        <dl className="space-y-3">
          <Fila etiqueta="Días para instalar">
            {dias.length > 0 ? (
              <ul className="space-y-0.5">
                {dias.map((d) => (
                  <li key={d} className="flex items-start gap-2">
                    <CalendarClock aria-hidden className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            ) : (
              "Sin indicar"
            )}
          </Fila>
          <Fila etiqueta="Duración">
            <span className="tabular-nums">{estado.duracion || "—"}</span> días
          </Fila>
          {estado.notas.trim() && (
            <Fila etiqueta="Notas internas">
              <span className="whitespace-pre-line font-normal">{estado.notas.trim()}</span>
            </Fila>
          )}
        </dl>
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Lo que pasa al crearla">
        <p className="text-[15px] text-foreground">
          La prueba queda pedida, sin fecha. El admin o el director técnico la ven en «Pruebas por agendar», llaman al
          cliente y agendan la instalación con el instalador.
        </p>
        <details className="mt-3 rounded-xl border border-border">
          <summary className="flex min-h-12 cursor-pointer items-center px-3 text-base font-medium text-foreground">
            Condiciones del albarán
          </summary>
          <div className="space-y-2 border-t border-border p-3">
            <p className="text-sm text-muted-foreground">
              Vienen de Configuración → Pruebas gratuitas. Lo que cambies aquí vale solo para esta prueba.
            </p>
            <textarea
              value={condiciones}
              onChange={(e) => onCondiciones(e.target.value)}
              rows={8}
              aria-label="Condiciones del albarán"
              className="w-full rounded-xl border border-input bg-background p-3 text-base"
            />
          </div>
        </details>
      </TarjetaAsistente>
    </>
  );
}

// ── Prueba creada ──────────────────────────────────────────────────────────

export function PruebaCreada({ pruebaId, dueno }: { pruebaId: string; dueno: DuenoPrueba }) {
  const fichaDueno = dueno.tipo === "customer" ? `/clientes/${dueno.id}` : `/leads/${dueno.id}`;
  return (
    <TarjetaAsistente>
      <div className="mb-3 flex items-center gap-2">
        <CheckCircle2 aria-hidden className="h-6 w-6 text-success" />
        <h2 className="text-lg font-semibold text-foreground">Prueba gratuita pedida</h2>
      </div>
      <p className="text-[17px] text-foreground">
        Ya está en «Pruebas por agendar». Al admin le llega el aviso para llamar a {dueno.nombre} y agendar la
        instalación.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link
          href={`/pruebas-gratuitas/${pruebaId}` as never}
          prefetch={false}
          className={cn("flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-base font-medium text-foreground", PULSACION)}
        >
          <ExternalLink aria-hidden className="h-4 w-4" />
          Ver la prueba
        </Link>
        <Link
          href={fichaDueno as never}
          prefetch={false}
          className={cn("flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-base font-medium text-foreground", PULSACION)}
        >
          {dueno.tipo === "customer" ? "Ficha del cliente" : "Ficha del lead"}
        </Link>
      </div>
    </TarjetaAsistente>
  );
}
