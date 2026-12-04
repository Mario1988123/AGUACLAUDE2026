"use client";

import { useEffect, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eraser,
  FileText,
  Info,
  Landmark,
  Lock,
  Moon,
  PenLine,
  Sun,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { ajustarLienzoFirma, borrarLienzo } from "@/shared/lib/lienzo-firma";
import { TarjetaAsistente } from "./columna-derecha";
import { BotonTipo, CLASE_CAMPO, Campo } from "./campos";
import { ibanVisible } from "./paso-pago";
import { evaluarPreFirma } from "./que-falta";
import type { DatosPaso4 } from "./paso-firma-servidor";
import { TarjetaReparto } from "./direcciones-entrega-ui";
import { REPARTO_POR_DEFECTO, pideReparto, type RepartoInstalacion } from "./direcciones-entrega";
import { DisponibilidadEditor } from "@/modules/free-trials/disponibilidad-editor";
import type { Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { CampoFechaInicio } from "@/modules/contracts/fecha-inicio-ui";
import { EleccionFormaPago } from "@/modules/contracts/forma-pago-ui";
import type { FormaPagoCuotas } from "@/modules/contracts/forma-pago";
import {
  DIAS,
  FRANJAS,
  TEXTO_PLAN,
  firmaGuardadaDe,
  textoPreferencia,
  type CampoFirma,
  type EstadoBloqueFirma,
  type EstadoFirma,
  type FaseFirma,
  type FirmaGuardada,
  type Franja,
} from "./paso-firma";

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";

function importe(cents: number, plan: string | null | undefined): string {
  const t = EUR.format(cents / 100);
  return plan === "rental" || plan === "renting" ? `${t}/mes` : t;
}

const ICONO_FRANJA: Record<Franja, ReactNode> = {
  morning: <Sun aria-hidden className="h-5 w-5 shrink-0" />,
  afternoon: <Moon aria-hidden className="h-5 w-5 shrink-0" />,
  any: <CalendarClock aria-hidden className="h-5 w-5 shrink-0" />,
  custom: <PenLine aria-hidden className="h-5 w-5 shrink-0" />,
};

const MOMENTO: Record<string, string> = {
  on_signature: "Al firmar",
  on_installation: "Al instalar",
};

/** Fila «etiqueta: valor» del resumen. */
function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{etiqueta}</dt>
      <dd className="break-words text-[15px] font-medium text-foreground">{children}</dd>
    </div>
  );
}

/** Lienzo de firma táctil. Lo dibujado se guarda como imagen (data URL).
 *  Lo usa también el parte nuevo del técnico (modo cliente), con `alto`. */
export function PadFirma({
  id,
  valor,
  onCambio,
  error,
  etiqueta,
  alto = "h-44",
}: {
  id: string;
  valor: string | null;
  onCambio: (v: string | null) => void;
  error: string | null;
  etiqueta: string;
  /** Clase de alto del lienzo; por defecto la de siempre (h-44). */
  alto?: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const dibujando = useRef(false);
  // Si ya había dibujo al montar (se volvió de otro paso), se enseña la imagen.
  const [imagen, setImagen] = useState<string | null>(valor);

  useEffect(() => {
    const c = ref.current;
    if (!c || imagen) return;
    return ajustarLienzoFirma(c, { lineWidth: 2.5, strokeStyle: "#0f172a" });
  }, [imagen]);

  function pos(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function empezar(e: React.PointerEvent<HTMLCanvasElement>) {
    dibujando.current = true;
    ref.current!.setPointerCapture?.(e.pointerId);
    const ctx = ref.current!.getContext("2d")!;
    const { x, y } = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function mover(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dibujando.current) return;
    const ctx = ref.current!.getContext("2d")!;
    const { x, y } = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  function terminar() {
    if (!dibujando.current) return;
    dibujando.current = false;
    onCambio(ref.current!.toDataURL("image/png"));
  }
  function borrar() {
    if (imagen) setImagen(null);
    else if (ref.current) borrarLienzo(ref.current);
    onCambio(null);
  }

  return (
    <div className="space-y-2">
      <div
        className={cn(
          "overflow-hidden rounded-xl border-2 border-dashed bg-white",
          error ? "border-destructive" : "border-border",
        )}
      >
        {imagen ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imagen} alt={`${etiqueta} (dibujada)`} className={`${alto} w-full object-contain`} />
        ) : (
          <canvas
            id={id}
            ref={ref}
            tabIndex={-1}
            aria-label={`${etiqueta}: dibuja con el dedo dentro del recuadro`}
            className={`block ${alto} w-full touch-none focus-visible:outline-none`}
            onPointerDown={empezar}
            onPointerMove={mover}
            onPointerUp={terminar}
            onPointerCancel={terminar}
            onPointerLeave={terminar}
          />
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        {error ? (
          <p id={`${id}-error`} className="text-sm font-medium text-destructive">
            Falta: {error}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{valor ? "Firma dibujada." : "Firma con el dedo dentro del recuadro."}</p>
        )}
        <button
          type="button"
          onClick={borrar}
          className={cn(
            "flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground",
            PULSACION,
          )}
        >
          <Eraser aria-hidden className="h-4 w-4" />
          Borrar
        </button>
      </div>
    </div>
  );
}

/** Bloque de firma de una parte: guardada (con «Volver a firmar») o por dibujar. */
function BloqueFirma({
  rol,
  titulo,
  guardada,
  bloque,
  cambiar,
  errorDe,
}: {
  rol: "cliente" | "comercial";
  titulo: string;
  guardada: FirmaGuardada | undefined;
  bloque: EstadoBloqueFirma;
  cambiar: (p: Partial<EstadoBloqueFirma>) => void;
  errorDe: (c: CampoFirma) => string | null;
}) {
  const errNombre = errorDe(`${rol}_nombre` as CampoFirma);
  const errDoc = rol === "cliente" ? errorDe("cliente_documento") : null;
  const errDibujo = errorDe(`${rol}_dibujo` as CampoFirma);

  if (guardada && !bloque.rehacer) {
    return (
      <div className="rounded-2xl border border-border bg-background p-4">
        <p className="text-base font-semibold text-foreground">{titulo}</p>
        <div className="mt-2 flex items-center gap-3">
          <CheckCircle2 aria-hidden className="h-6 w-6 shrink-0 text-success" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">Firmada · {guardada.nombre}</p>
            <p className="text-sm text-muted-foreground">
              {guardada.documento ? `${guardada.documento} · ` : ""}
              {new Date(guardada.fecha).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
            </p>
          </div>
        </div>
        {guardada.imagen && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={guardada.imagen}
            alt={`${titulo} guardada`}
            className="mt-3 h-24 w-full rounded-xl border border-border bg-white object-contain"
          />
        )}
        <button
          type="button"
          onClick={() => cambiar({ rehacer: true, dibujo: null })}
          className={cn(
            "mt-3 flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground",
            PULSACION,
          )}
        >
          <PenLine aria-hidden className="h-4 w-4" />
          Volver a firmar
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-background p-4">
      <p className="text-base font-semibold text-foreground">{titulo}</p>
      <div className={cn("grid grid-cols-1 gap-4", rol === "cliente" && "md:grid-cols-2")}>
        <Campo id={`pf-${rol}_nombre`} etiqueta={rol === "cliente" ? "Nombre del firmante" : "Representante"} error={errNombre}>
          <input
            id={`pf-${rol}_nombre`}
            value={bloque.nombre}
            onChange={(e) => cambiar({ nombre: e.target.value })}
            autoCapitalize="words"
            autoComplete="off"
            enterKeyHint="next"
            aria-invalid={Boolean(errNombre) || undefined}
            className={CLASE_CAMPO}
          />
        </Campo>
        {rol === "cliente" && (
          <Campo id="pf-cliente_documento" etiqueta="DNI / CIF del firmante" error={errDoc}>
            <input
              id="pf-cliente_documento"
              value={bloque.documento}
              onChange={(e) => cambiar({ documento: e.target.value.toUpperCase() })}
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="00000000A"
              aria-invalid={Boolean(errDoc) || undefined}
              className={CLASE_CAMPO}
            />
          </Campo>
        )}
      </div>
      <PadFirma
        id={`pf-${rol}_dibujo`}
        etiqueta={titulo}
        valor={bloque.dibujo}
        onCambio={(v) => cambiar({ dibujo: v })}
        error={errDibujo}
      />
      {guardada && (
        <button
          type="button"
          onClick={() => cambiar({ rehacer: false, dibujo: null })}
          className={cn("flex min-h-12 items-center rounded-xl px-4 text-base font-medium text-foreground", PULSACION)}
        >
          Dejar la firma guardada
        </button>
      )}
    </div>
  );
}

function Casilla({
  id,
  marcada,
  onCambio,
  titulo,
  texto,
  error,
}: {
  id: string;
  marcada: boolean;
  onCambio: (v: boolean) => void;
  titulo: string;
  texto: string;
  error?: string | null;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border p-3",
        error ? "border-destructive" : "border-border",
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={marcada}
        onChange={(e) => onCambio(e.target.checked)}
        aria-invalid={Boolean(error) || undefined}
        className="mt-0.5 h-6 w-6 shrink-0 accent-primary"
      />
      <span className="min-w-0 text-[15px] text-foreground">
        <span className="font-semibold">{titulo}</span>
        <span className="block text-muted-foreground">{texto}</span>
        {error && <span className="mt-1 block font-medium text-destructive">Falta: {error}</span>}
      </span>
    </label>
  );
}

function Aviso({ tono, icono, titulo, children }: { tono: "info" | "alerta" | "ok"; icono: ReactNode; titulo: string; children?: ReactNode }) {
  return (
    <div
      role={tono === "ok" ? "status" : undefined}
      className={cn(
        "flex items-start gap-3 rounded-2xl border-2 p-4",
        tono === "alerta" && "border-amber-500 bg-amber-500/10",
        tono === "info" && "border-border bg-muted/40",
        tono === "ok" && "border-success bg-success/10",
      )}
    >
      <span className="mt-0.5 shrink-0 text-foreground">{icono}</span>
      <div className="min-w-0 text-[15px] text-foreground">
        <p className="text-base font-semibold">{titulo}</p>
        {children}
      </div>
    </div>
  );
}

function AvisoDisponibilidad({ texto }: { texto: string }) {
  return (
    <Aviso tono="alerta" icono={<AlertTriangle aria-hidden className="h-5 w-5" />} titulo="Disponibilidad sin guardar">
      <p className="mt-0.5">{texto}</p>
    </Aviso>
  );
}

function AvisoFechaInicio({ texto }: { texto: string }) {
  return (
    <Aviso tono="alerta" icono={<AlertTriangle aria-hidden className="h-5 w-5" />} titulo="Fecha de inicio sin guardar">
      <p className="mt-0.5">{texto}</p>
    </Aviso>
  );
}

function EnlaceContrato({ id, texto = "Ver contrato" }: { id: string; texto?: string }) {
  return (
    <Link
      href={`/contratos/${id}`}
      prefetch={false}
      className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
    >
      <FileText aria-hidden className="h-4 w-4" />
      {texto}
    </Link>
  );
}

/**
 * Paso 4 «Resumen y firma»: resumen de solo lectura (cliente, dirección,
 * equipos con precios, modalidad y cuenta enmascarada), preferencia de
 * instalación, firmas dibujadas y consentimientos RGPD. Firmar acepta la
 * propuesta (punto sin retorno) y genera y firma el contrato.
 */
export function PasoFirma({
  datos,
  estado,
  setEstado,
  guardadas,
  fase,
  estadoContrato,
  contratoId,
  errorDe,
  confirmando,
  onCancelarConfirmacion,
  confirmacionRef,
  disponibilidad,
  fechaInicio,
  reparto: repartoControlado,
  formaPago,
}: {
  datos: DatosPaso4;
  estado: EstadoFirma;
  setEstado: Dispatch<SetStateAction<EstadoFirma>>;
  guardadas: FirmaGuardada[];
  fase: FaseFirma;
  estadoContrato: string | null;
  contratoId: string | null;
  errorDe: (c: CampoFirma) => string | null;
  confirmando: boolean;
  onCancelarConfirmacion: () => void;
  confirmacionRef: RefObject<HTMLDivElement | null>;
  /** Días y franjas del cliente (fase 12, 17.1): opcional, no bloquea. */
  disponibilidad?: {
    valor: Disponibilidad | null;
    onChange: (d: Disponibilidad | null) => void;
    error: string | null;
    /** No se pudo guardar (p. ej. migración sin aplicar): se avisa, no se rompe. */
    aviso: string | null;
    /** Cambia cuando manda el servidor: vuelve a montar el editor. */
    clave: string;
  };
  /** Fecha de inicio acordada (por defecto hoy) con la sugerencia de cobro debajo. */
  fechaInicio?: {
    valor: string;
    onChange: (f: string) => void;
    error: string | null;
    /** No se pudo guardar (p. ej. migración sin aplicar): se avisa, no se rompe. */
    aviso: string | null;
    /** Elección «1ª cuota este mes / el siguiente» (solo alquiler/renting; se ve si no empieza el día 1). */
    primeraCuota?: { mesSiguiente: boolean; onChange: (v: boolean) => void };
  };
  /** Fase 14 (17.2): elección controlada por el hook (se guarda al firmar). */
  reparto?: { valor: RepartoInstalacion; onChange: (r: RepartoInstalacion) => void };
  /** Forma de pago de las cuotas (Mario 2026-12-04): solo si hay que pedirla. */
  formaPago?: { valor: FormaPagoCuotas | null; onChange: (f: FormaPagoCuotas) => void; error: string | null };
}) {
  const p = datos.propuesta;
  // Fase 14 (17.2): elección de instalaciones con equipos en varias
  // direcciones. Solo con `multi_direccion`; la guarda el hook al firmar.
  const [repartoLocal, setRepartoLocal] = useState<RepartoInstalacion>(REPARTO_POR_DEFECTO);
  const reparto = repartoControlado?.valor ?? repartoLocal;
  const setReparto = repartoControlado?.onChange ?? setRepartoLocal;
  const plan = datos.contrato?.plan_type ?? p?.chosen_plan_type ?? null;
  const conCuotas = plan === "rental" || plan === "renting";
  // Como la ficha clásica: el mandato SEPA solo existe en alquiler (en renting
  // cobra la financiera) y solo se genera con el contrato ya firmado.
  const conMandato = plan === "rental";
  const referencia = datos.contrato?.reference_code ?? null;

  // ── Estados en los que no se firma aquí ────────────────────────────────
  if (fase === "sin_propuesta") {
    return (
      <Aviso tono="info" icono={<Info aria-hidden className="h-5 w-5" />} titulo="Todavía no hay nada que firmar">
        <p className="mt-0.5">Primero elige los equipos y la modalidad en el paso 2 «Tarifas».</p>
      </Aviso>
    );
  }
  if (fase === "esperando_aprobacion") {
    return (
      <Aviso tono="alerta" icono={<Clock aria-hidden className="h-5 w-5" />} titulo="Esperando aprobación">
        <p className="mt-0.5">
          Un responsable tiene que aprobar el precio antes de poder firmar. Se ha avisado a la oficina; te llegará un
          aviso cuando la aprueben.
        </p>
      </Aviso>
    );
  }
  if (fase === "no_firmable" && contratoId) {
    return (
      <Aviso tono="alerta" icono={<Lock aria-hidden className="h-5 w-5" />} titulo="Este contrato ya no se puede firmar">
        <p className="mt-0.5">Está cancelado o cerrado. Revísalo en su ficha o haz una propuesta nueva.</p>
        <EnlaceContrato id={contratoId} />
      </Aviso>
    );
  }
  if (fase === "firmado" && contratoId) {
    const pendienteIban = estadoContrato === "pending_data";
    return (
      <div className="space-y-4">
        <Aviso
          tono="ok"
          icono={<CheckCircle2 aria-hidden className="h-5 w-5 text-success" />}
          titulo={referencia ? `Contrato ${referencia} firmado` : "Contrato firmado"}
        >
          <p className="mt-0.5">
            La instalación queda por agendar en Instalaciones. El contrato se activa cuando se complete la instalación.
          </p>
          <EnlaceContrato id={contratoId} />
        </Aviso>
        {disponibilidad?.aviso && <AvisoDisponibilidad texto={disponibilidad.aviso} />}
        {fechaInicio?.aviso && <AvisoFechaInicio texto={fechaInicio.aviso} />}
        {pendienteIban && (
          <Aviso tono="alerta" icono={<AlertTriangle aria-hidden className="h-5 w-5" />} titulo="IBAN pendiente">
            <p className="mt-0.5">
              Se firmó con el IBAN pendiente (ES00): el contrato queda en «Faltan datos» y no se activa hasta completar y
              validar el IBAN.
            </p>
          </Aviso>
        )}
        {conMandato && (
          <Aviso tono="info" icono={<Landmark aria-hidden className="h-5 w-5" />} titulo="Mandato SEPA pendiente">
            <p className="mt-0.5">
              Lo firma el cliente. Se genera desde la ficha del contrato
              {datos.puedeMandatoSepa ? " (apartado «Mandato SEPA»)." : ": lo hace un administrador o el director comercial."}{" "}
              No impide terminar la venta.
            </p>
            {datos.puedeMandatoSepa && <EnlaceContrato id={contratoId} texto="Ir al mandato SEPA" />}
          </Aviso>
        )}
      </div>
    );
  }

  // ── Por firmar ─────────────────────────────────────────────────────────
  const { warnings } = evaluarPreFirma(datos.preFirma);
  const aceptada = p?.status === "accepted" || Boolean(contratoId);
  const lineas = p?.lineas ?? [];
  const total = lineas.reduce((s, l) => s + l.unit_price_cents * l.quantity, 0);
  const errDir = errorDe("direccion");
  const errIban = errorDe("iban");
  const errNotas = errorDe("preferencia_notas");
  const cambiarPref = (x: Partial<EstadoFirma["preferencia"]>) =>
    setEstado((s) => ({ ...s, preferencia: { ...s.preferencia, ...x } }));

  return (
    <div className="space-y-4">
      {!aceptada ? (
        <Aviso tono="alerta" icono={<Lock aria-hidden className="h-5 w-5" />} titulo="Firmar es un punto sin retorno">
          <p className="mt-0.5">
            Al firmar, la propuesta queda aceptada y se genera el contrato: después ya no se pueden cambiar los equipos ni
            los precios. Revisa el resumen con el cliente antes.
          </p>
        </Aviso>
      ) : (
        <Aviso tono="info" icono={<Info aria-hidden className="h-5 w-5" />} titulo={referencia ? `Contrato ${referencia} sin firmar` : "Propuesta aceptada"}>
          <p className="mt-0.5">Los equipos y precios ya no se cambian desde aquí. Falta la firma.</p>
          {contratoId && <EnlaceContrato id={contratoId} />}
        </Aviso>
      )}

      {/* Resumen: cliente */}
      <TarjetaAsistente titulo="Cliente">
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Dato etiqueta="Nombre">{datos.cliente.nombre || "—"}</Dato>
          <Dato etiqueta="DNI / CIF">{datos.cliente.documento || "Sin documento"}</Dato>
          <Dato etiqueta="Teléfono">{datos.cliente.telefono || "—"}</Dato>
          <Dato etiqueta="Email">{datos.cliente.email || "—"}</Dato>
          <div className="md:col-span-2">
            <Dato etiqueta="Dirección de instalación">
              <span id="pf-direccion" tabIndex={-1}>
                {datos.cliente.direccion || "Sin dirección"}
              </span>
            </Dato>
            {errDir && <p className="mt-1 text-sm font-medium text-destructive">Falta: {errDir}</p>}
          </div>
        </dl>
      </TarjetaAsistente>

      {/* Resumen: equipos y modalidad */}
      <TarjetaAsistente titulo="Equipos">
        <p className="mb-3 text-[15px] text-foreground">
          <span className="font-semibold">{TEXTO_PLAN[plan ?? ""] ?? "—"}</span>
          {p?.chosen_duration_months && plan !== "cash" ? ` · ${p.chosen_duration_months} meses` : ""}
          {p?.reference_code ? <span className="text-muted-foreground"> · Propuesta {p.reference_code}</span> : null}
        </p>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {lineas.map((l, i) => (
            <li key={`${l.product_id}-${i}`} className="flex items-start justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="break-words font-medium text-foreground">{l.nombre}</p>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {l.quantity} × {importe(l.unit_price_cents, plan)}
                  {l.installation_included ? " · instalación incluida" : ""}
                </p>
              </div>
              <p className="shrink-0 font-semibold tabular-nums text-foreground">
                {importe(l.unit_price_cents * l.quantity, plan)}
              </p>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-base font-semibold text-foreground">Total</span>
          <span className="text-lg font-bold tabular-nums text-foreground">{importe(total, plan)}</span>
        </div>
      </TarjetaAsistente>

      {/* Fase 14: equipos en varias direcciones (solo con multi_direccion) */}
      {pideReparto(datos.multi?.multiDireccion ?? false, lineas, datos.multi?.direcciones ?? []) && (
        <TarjetaReparto
          direcciones={datos.multi.direcciones}
          lineas={lineas}
          reparto={reparto}
          onCambiar={setReparto}
          bloqueado={fase === "firmado"}
        />
      )}

      {/* Resumen: pago */}
      <TarjetaAsistente titulo="Pago">
        <dl className="space-y-3">
          <Dato etiqueta="Cuenta del cliente">
            <span id="pf-iban" tabIndex={-1} className="font-mono tabular-nums">
              {datos.cuenta ? ibanVisible(datos.cuenta.iban, datos.cuenta.pendiente) : conCuotas ? "Sin cuenta" : "Sin cuenta (al contado no es obligatoria)"}
            </span>
          </Dato>
          {datos.cuenta?.titular && <Dato etiqueta="Titular">{datos.cuenta.titular}</Dato>}
        </dl>
        {errIban && <p className="mt-1 text-sm font-medium text-destructive">Falta: {errIban}</p>}
        {formaPago && (
          <div className="mt-4">
            <p className="mb-2 text-[15px] font-semibold text-foreground">Forma de pago de las cuotas</p>
            <EleccionFormaPago
              id="pf-forma_pago"
              valor={formaPago.valor}
              onChange={formaPago.onChange}
              plan={plan}
              disabled={fase === "firmado"}
              error={formaPago.error}
            />
          </div>
        )}
        {datos.contrato && datos.contrato.pagos.length > 0 ? (
          <ul className="mt-3 space-y-1 text-[15px]">
            {datos.contrato.pagos.map((x) => (
              <li key={x.id} className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-foreground">
                  {x.concept} <span className="text-muted-foreground">· {MOMENTO[x.moment] ?? x.moment}</span>
                </span>
                <span className="shrink-0 tabular-nums text-foreground">{EUR.format(x.amount_cents / 100)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            Los pagos iniciales (fianza, primera cuota, instalación…) se calculan al generar el contrato y se cobran en el
            paso 5.
          </p>
        )}
      </TarjetaAsistente>

      {warnings.length > 0 && (
        <TarjetaAsistente titulo="Recomendado (no impide firmar)">
          <ul className="space-y-1.5 text-[15px] text-foreground">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-2">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span className="min-w-0">{w}</span>
              </li>
            ))}
          </ul>
        </TarjetaAsistente>
      )}

      {/* Fecha de inicio acordada: por defecto hoy; la sugerencia no se impone */}
      {fechaInicio && (
        <TarjetaAsistente titulo="Fecha de inicio">
          <p className="mb-3 text-sm text-muted-foreground">
            Por defecto, el día de la firma. Cámbiala si acordáis otra (p. ej. el día 1 del mes que viene). Queda en el
            contrato para que administración facture.
          </p>
          <Campo id="pf-fecha_inicio" etiqueta="Día en que empieza el contrato" error={fechaInicio.error}>
            <CampoFechaInicio
              id="pf-fecha_inicio"
              valor={fechaInicio.valor}
              onChange={fechaInicio.onChange}
              claseInput={cn(CLASE_CAMPO, "sm:max-w-xs")}
              primeraCuota={fechaInicio.primeraCuota}
            />
          </Campo>
          {fechaInicio.aviso && (
            <div className="mt-3">
              <AvisoFechaInicio texto={fechaInicio.aviso} />
            </div>
          )}
        </TarjetaAsistente>
      )}

      {/* Preferencia de instalación (opcional, como en «Completar contrato») */}
      <TarjetaAsistente titulo="Preferencia de instalación">
        <p className="mb-3 text-sm text-muted-foreground">
          Opcional e informativa: ayuda al agendar, no obliga. {textoPreferencia(estado.preferencia) !== "Sin preferencia" && (
            <span className="text-foreground">Ahora: {textoPreferencia(estado.preferencia)}.</span>
          )}
        </p>
        <div role="radiogroup" aria-label="Franja horaria" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {FRANJAS.map((f) => (
            <BotonTipo
              key={f.valor}
              marcado={estado.preferencia.franja === f.valor}
              onClick={() => cambiarPref({ franja: estado.preferencia.franja === f.valor ? null : f.valor })}
              icono={<span className="hidden sm:inline">{ICONO_FRANJA[f.valor]}</span>}
            >
              {f.texto}
            </BotonTipo>
          ))}
        </div>
        <p className="mt-4 mb-2 text-sm font-medium text-foreground">Días preferidos</p>
        <div className="flex flex-wrap gap-2">
          {DIAS.map((d) => {
            const marcado = estado.preferencia.dias.includes(d.valor);
            return (
              <button
                key={d.valor}
                type="button"
                aria-pressed={marcado}
                aria-label={d.largo}
                onClick={() =>
                  cambiarPref({
                    dias: marcado ? estado.preferencia.dias.filter((x) => x !== d.valor) : [...estado.preferencia.dias, d.valor],
                  })
                }
                className={cn(
                  "flex h-12 w-12 items-center justify-center rounded-xl border text-base font-semibold",
                  PULSACION,
                  marcado ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground",
                )}
              >
                {d.corto}
              </button>
            );
          })}
        </div>
        <Campo
          id="pf-preferencia_notas"
          etiqueta={estado.preferencia.franja === "custom" ? "Horario preferido" : "Nota para agendar"}
          opcional={estado.preferencia.franja !== "custom"}
          error={errNotas}
          className="mt-4"
        >
          <input
            id="pf-preferencia_notas"
            value={estado.preferencia.notas}
            onChange={(e) => cambiarPref({ notas: e.target.value })}
            autoCapitalize="sentences"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Mejor a partir de las 17:00…"
            aria-invalid={Boolean(errNotas) || undefined}
            className={CLASE_CAMPO}
          />
        </Campo>
        {estado.preferencia.fechas.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            Tiene {estado.preferencia.fechas.length} fecha(s) concreta(s) apuntadas en el contrato: se conservan.
          </p>
        )}
        {disponibilidad && (
          <div id="pf-disponibilidad" tabIndex={-1} className="mt-5 border-t pt-4 outline-none">
            <p className="mb-1 text-sm font-medium text-foreground">
              Disponibilidad del cliente <span className="font-normal text-muted-foreground">(opcional)</span>
            </p>
            <p className="mb-3 text-sm text-muted-foreground">
              Días y franjas en que puede recibir la instalación, como en las pruebas gratuitas. Es una preferencia: se
              puede cambiar después y no impide agendar otro día.
            </p>
            <DisponibilidadEditor
              key={disponibilidad.clave}
              inicial={disponibilidad.valor}
              onChange={disponibilidad.onChange}
            />
            {disponibilidad.error && (
              <p role="alert" className="mt-2 text-sm font-medium text-destructive">
                {disponibilidad.error}
              </p>
            )}
            {disponibilidad.aviso && (
              <div className="mt-3">
                <AvisoDisponibilidad texto={disponibilidad.aviso} />
              </div>
            )}
          </div>
        )}
      </TarjetaAsistente>

      {/* Firmas dibujadas */}
      <TarjetaAsistente titulo="Firmas">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <BloqueFirma
            rol="cliente"
            titulo="Firma del cliente"
            guardada={firmaGuardadaDe(guardadas, "customer")}
            bloque={estado.cliente}
            cambiar={(x) => setEstado((s) => ({ ...s, cliente: { ...s.cliente, ...x } }))}
            errorDe={errorDe}
          />
          <BloqueFirma
            rol="comercial"
            titulo="Firma del comercial"
            guardada={firmaGuardadaDe(guardadas, "representative")}
            bloque={estado.comercial}
            cambiar={(x) => setEstado((s) => ({ ...s, comercial: { ...s.comercial, ...x } }))}
            errorDe={errorDe}
          />
        </div>
      </TarjetaAsistente>

      {/* RGPD: igual que el modal de firma clásico */}
      <TarjetaAsistente titulo="Consentimientos del cliente">
        <p className="mb-3 text-sm text-muted-foreground">Quedan registrados con la fecha y el contrato.</p>
        <div className="space-y-2">
          <Casilla
            id="pf-consentimiento_datos"
            marcada={estado.consentimientos.datos}
            onCambio={(v) => setEstado((s) => ({ ...s, consentimientos: { ...s.consentimientos, datos: v } }))}
            titulo="Tratamiento de datos (obligatorio)"
            texto="Necesario para el contrato. Sin esto no se puede firmar."
            error={errorDe("consentimiento_datos")}
          />
          <Casilla
            id="pf-consentimiento_comerciales"
            marcada={estado.consentimientos.comerciales}
            onCambio={(v) => setEstado((s) => ({ ...s, consentimientos: { ...s.consentimientos, comerciales: v } }))}
            titulo="Comunicaciones comerciales (opcional)"
            texto="Correos o WhatsApp con ofertas, novedades y promociones."
          />
          <Casilla
            id="pf-consentimiento_perfilado"
            marcada={estado.consentimientos.perfilado}
            onCambio={(v) => setEstado((s) => ({ ...s, consentimientos: { ...s.consentimientos, perfilado: v } }))}
            titulo="Perfilado para marketing (opcional)"
            texto="Usar sus datos para segmentar campañas."
          />
        </div>
      </TarjetaAsistente>

      {conMandato && (
        <Aviso tono="info" icono={<Landmark aria-hidden className="h-5 w-5" />} titulo="Mandato SEPA">
          <p className="mt-0.5">
            Lo firma el cliente y se genera desde la ficha del contrato una vez firmado. Si queda pendiente, se puede terminar
            la venta igual.
          </p>
        </Aviso>
      )}

      {/* Confirmación (Un compromiso, una confirmación): en la página, sin modal */}
      {confirmando && (
        <div
          ref={confirmacionRef}
          tabIndex={-1}
          role="alertdialog"
          aria-labelledby="pf-confirmar-titulo"
          className="rounded-2xl border-2 border-primary bg-primary/5 p-4 focus-visible:outline-none"
        >
          <p id="pf-confirmar-titulo" className="text-base font-semibold text-foreground">
            ¿Firmar el contrato?
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] text-foreground">
            {!aceptada && <li>La propuesta queda aceptada: ya no se pueden cambiar equipos ni precios.</li>}
            {!contratoId && <li>Se genera el contrato con estos equipos y sus pagos.</li>}
            <li>Se guardan las firmas, la preferencia y los consentimientos.</li>
            <li>El contrato queda firmado y la instalación pasa a «por agendar».</li>
          </ol>
          <p className="mt-2 text-sm text-muted-foreground">Pulsa «Sí, firmar» abajo para confirmar.</p>
          <button
            type="button"
            onClick={onCancelarConfirmacion}
            className={cn(
              "mt-3 flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground",
              PULSACION,
            )}
          >
            Volver a revisar
          </button>
        </div>
      )}
    </div>
  );
}
