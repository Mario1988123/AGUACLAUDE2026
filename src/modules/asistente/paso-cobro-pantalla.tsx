"use client";

import type { ReactNode, RefObject } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Banknote,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  FileText,
  Info,
  Landmark,
  Plus,
  Smartphone,
  User,
  Wrench,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "./columna-derecha";
import { BotonTipo } from "./campos";
import type { DatosPaso5 } from "./paso-cobro-servidor";
import { TarjetaMandato } from "./tarjeta-mandato";
import { TEXTO_SIN_GOCARDLESS, type EstadoDomiciliacion } from "./domiciliacion";
import {
  METODOS_COBRO,
  NOTA_DOMICILIACION,
  TEXTO_CUANDO,
  TEXTO_FORMA,
  decisionInicial,
  esDomiciliado,
  estaPendiente,
  textoDecision,
  textoEstadoPago,
  totalesCobro,
  type CampoCobro,
  type Cuando,
  type Decision,
  type Decisiones,
  type FormaPago,
  type PagoInicial,
} from "./paso-cobro";

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const euros = (c: number) => EUR.format(c / 100);
const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";

const ICONO_FORMA: Record<FormaPago, ReactNode> = {
  cash: <Banknote aria-hidden className="h-5 w-5 shrink-0" />,
  card: <CreditCard aria-hidden className="h-5 w-5 shrink-0" />,
  bizum: <Smartphone aria-hidden className="h-5 w-5 shrink-0" />,
  transfer: <Building2 aria-hidden className="h-5 w-5 shrink-0" />,
  direct_debit: <Landmark aria-hidden className="h-5 w-5 shrink-0" />,
};

const ICONO_CUANDO: Record<Cuando, ReactNode> = {
  now: <Coins aria-hidden className="h-5 w-5 shrink-0" />,
  on_installation: <Wrench aria-hidden className="h-5 w-5 shrink-0" />,
};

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

function Enlace({ href, icono, children, principal }: { href: string; icono: ReactNode; children: ReactNode; principal?: boolean }) {
  return (
    <Link
      href={href as never}
      prefetch={false}
      className={cn(
        "flex min-h-14 items-center justify-center gap-2 rounded-xl px-4 text-base font-medium",
        principal ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground",
        PULSACION,
      )}
    >
      {icono}
      {children}
    </Link>
  );
}

/** Pantalla final «Venta terminada»: resumen y enlaces. */
function VentaTerminada({
  datos,
  nombreCliente,
  telefono,
  customerId,
}: {
  datos: DatosPaso5;
  nombreCliente: string;
  telefono: string | null;
  customerId: string;
}) {
  const c = datos.contrato!;
  const domiciliados = datos.pagos.filter(esDomiciliado);
  const cobrado = datos.pagos.filter((p) => !estaPendiente(p) && !esDomiciliado(p));
  const pendiente = datos.pagos.filter(estaPendiente);
  const suma = (l: PagoInicial[]) => l.reduce((s, p) => s + p.amount_cents, 0);
  return (
    <div className="space-y-4">
      <Aviso
        tono="ok"
        icono={<CheckCircle2 aria-hidden className="h-6 w-6 text-success" />}
        titulo="Venta terminada"
      >
        <p className="mt-0.5">
          {c.reference_code ? `Contrato ${c.reference_code}` : "El contrato"} de {nombreCliente || "el cliente"} queda firmado. La
          instalación está por agendar en Instalaciones.
        </p>
      </Aviso>

      <TarjetaAsistente titulo="Pago inicial">
        {datos.pagos.length === 0 ? (
          <p className="text-[15px] text-muted-foreground">Este contrato no tiene pagos iniciales.</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {datos.pagos.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="break-words text-[15px] font-medium text-foreground">{p.concept}</p>
                    <p className="text-sm text-muted-foreground">{textoEstadoPago(p)}</p>
                  </div>
                  <span className="shrink-0 text-[15px] font-semibold tabular-nums text-foreground">{euros(p.amount_cents)}</span>
                </li>
              ))}
            </ul>
            <dl className={cn("mt-3 grid gap-3 border-t border-border pt-3", domiciliados.length > 0 ? "grid-cols-3" : "grid-cols-2")}>
              <div>
                <dt className="text-sm text-muted-foreground">Cobrado</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{euros(suma(cobrado))}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Pendiente (al instalar)</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{euros(suma(pendiente))}</dd>
              </div>
              {domiciliados.length > 0 && (
                <div>
                  <dt className="text-sm text-muted-foreground">Domiciliado</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">{euros(suma(domiciliados))}</dd>
                </div>
              )}
            </dl>
            {domiciliados.length > 0 && (
              <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Landmark aria-hidden className="h-4 w-4 shrink-0" />
                {domiciliados.length === 1 ? "1 pago domiciliado" : `${domiciliados.length} pagos domiciliados`} · autorización{" "}
                {datos.domiciliacion.mandato.estado === "firmado" ? "firmada" : "pendiente"}
              </p>
            )}
          </>
        )}
      </TarjetaAsistente>

      {domiciliados.length > 0 && datos.domiciliacion.disponible && (
        <TarjetaMandato
          customerId={customerId}
          mandatoInicial={datos.domiciliacion.mandato}
          nombreCliente={nombreCliente}
          telefono={telefono}
        />
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <Enlace href={`/contratos/${c.id}`} icono={<FileText aria-hidden className="h-5 w-5" />}>
          Ficha del contrato
        </Enlace>
        <Enlace href={`/clientes/${customerId}`} icono={<User aria-hidden className="h-5 w-5" />}>
          Ficha del cliente
        </Enlace>
        <Enlace href="/asistente/lead" principal icono={<Plus aria-hidden className="h-5 w-5" />}>
          Nueva venta
        </Enlace>
      </div>
    </div>
  );
}

/** Un concepto pendiente: cuándo y con qué. */
function ConceptoPendiente({
  pago,
  decision,
  decidir,
  errorDe,
  errorServidor,
  domiciliacionActiva,
}: {
  pago: PagoInicial;
  decision: Decision;
  decidir: (cambio: Partial<Decision>) => void;
  errorDe: (c: CampoCobro) => string | null;
  errorServidor: string | null;
  domiciliacionActiva: boolean;
}) {
  const errCuando = errorDe("cuando");
  const errMetodo = errorDe("metodo");
  const alInstalar = decision.cuando === "on_installation";
  const domiciliado = decision.metodo === "direct_debit";
  return (
    <TarjetaAsistente className={cn((errCuando || errMetodo || errorServidor) && "border-destructive")}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-base font-semibold text-foreground">{pago.concept}</h3>
        <span className="shrink-0 text-lg font-semibold tabular-nums text-foreground">{euros(pago.amount_cents)}</span>
      </div>

      <p id={`pc-cuando-${pago.id}-label`} className="mb-1.5 text-sm font-medium text-foreground">
        ¿Cuándo se cobra?
      </p>
      <div
        id={`pc-cuando-${pago.id}`}
        tabIndex={-1}
        role="radiogroup"
        aria-labelledby={`pc-cuando-${pago.id}-label`}
        className="grid grid-cols-2 gap-2 focus-visible:outline-none"
      >
        {(["now", "on_installation"] as Cuando[]).map((c) => (
          <BotonTipo key={c} marcado={decision.cuando === c} onClick={() => decidir({ cuando: c })} icono={ICONO_CUANDO[c]}>
            {TEXTO_CUANDO[c]}
          </BotonTipo>
        ))}
      </div>
      {errCuando && (
        <p className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
          Falta: {errCuando}
        </p>
      )}

      <p id={`pc-metodo-${pago.id}-label`} className="mb-1.5 mt-4 text-sm font-medium text-foreground">
        Forma de pago
        {alInstalar && <span className="font-normal text-muted-foreground"> (opcional al instalar)</span>}
      </p>
      <div
        id={`pc-metodo-${pago.id}`}
        tabIndex={-1}
        role="radiogroup"
        aria-labelledby={`pc-metodo-${pago.id}-label`}
        className="grid grid-cols-2 gap-2 focus-visible:outline-none sm:grid-cols-4"
      >
        {METODOS_COBRO.map((m) => (
          <BotonTipo
            key={m}
            marcado={decision.metodo === m}
            onClick={() => decidir({ metodo: decision.metodo === m && alInstalar ? null : m })}
            icono={ICONO_FORMA[m]}
          >
            {TEXTO_FORMA[m]}
          </BotonTipo>
        ))}
        {domiciliacionActiva ? (
          <BotonTipo
            marcado={domiciliado}
            onClick={() => decidir(domiciliado ? { metodo: null } : { metodo: "direct_debit" })}
            icono={ICONO_FORMA.direct_debit}
            className="col-span-full"
          >
            Domiciliación
          </BotonTipo>
        ) : (
          <button
            type="button"
            role="radio"
            aria-checked={false}
            aria-disabled
            aria-describedby={`pc-sin-gc-${pago.id}`}
            className="col-span-full flex min-h-14 min-w-0 cursor-not-allowed flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 px-3 py-1.5 text-base font-medium text-muted-foreground"
          >
            <span className="flex min-w-0 items-center gap-2">
              {ICONO_FORMA.direct_debit}
              <span className="truncate">Domiciliación</span>
            </span>
            <span id={`pc-sin-gc-${pago.id}`} className="text-xs font-normal">
              {TEXTO_SIN_GOCARDLESS}
            </span>
          </button>
        )}
      </div>
      {errMetodo && (
        <p className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
          Falta: {errMetodo}
        </p>
      )}
      {(domiciliado || (decision.cuando && (decision.cuando === "on_installation" || decision.metodo))) && (
        <p className="mt-3 text-sm text-muted-foreground">{domiciliado ? NOTA_DOMICILIACION : textoDecision(pago, decision)}</p>
      )}
      {errorServidor && (
        <p role="alert" className="mt-3 rounded-xl border-2 border-destructive bg-destructive/10 p-3 text-sm text-foreground">
          <strong>No se pudo registrar:</strong> {errorServidor}. Pulsa otra vez «Terminar venta» para reintentar; lo ya
          registrado no se repite.
        </p>
      )}
    </TarjetaAsistente>
  );
}

/**
 * Paso 5 «Pago inicial»: cada concepto pendiente con su momento (ahora o al
 * instalar) y su forma de pago. «Terminar venta» registra lo elegido con la
 * acción del clásico y lleva a «Venta terminada».
 */
export function PasoCobro({
  datos,
  decisiones,
  decidir,
  registrados,
  errorDe,
  erroresServidor,
  terminada,
  confirmando,
  onCancelarConfirmacion,
  confirmacionRef,
  nombreCliente,
  telefono,
  customerId,
}: {
  datos: DatosPaso5;
  decisiones: Decisiones;
  decidir: (pagoId: string, cambio: Partial<Decision>) => void;
  registrados: ReadonlySet<string>;
  errorDe: (pagoId: string, c: CampoCobro) => string | null;
  erroresServidor: Record<string, string>;
  terminada: boolean;
  confirmando: boolean;
  onCancelarConfirmacion: () => void;
  confirmacionRef: RefObject<HTMLDivElement | null>;
  nombreCliente: string;
  telefono: string | null;
  customerId: string;
}) {
  if (!datos.contrato) {
    return (
      <Aviso tono="info" icono={<Info aria-hidden className="h-5 w-5" />} titulo="Todavía no hay pago inicial">
        <p className="mt-0.5">Primero hay que firmar el contrato en el paso 4 «Resumen y firma».</p>
      </Aviso>
    );
  }
  if (terminada) {
    return <VentaTerminada datos={datos} nombreCliente={nombreCliente} telefono={telefono} customerId={customerId} />;
  }

  const pendientes = datos.pagos.filter((p) => estaPendiente(p) && !registrados.has(p.id));
  const gestionados = datos.pagos.filter((p) => !estaPendiente(p) || registrados.has(p.id));
  const totales = totalesCobro(pendientes, decisiones);
  const c = datos.contrato;
  const dom: EstadoDomiciliacion = datos.domiciliacion;
  const hayDomiciliado =
    datos.pagos.some(esDomiciliado) || pendientes.some((p) => (decisiones[p.id] ?? decisionInicial(p)).metodo === "direct_debit");

  return (
    <div className="space-y-4">
      <Aviso tono="info" icono={<Coins aria-hidden className="h-5 w-5" />} titulo={c.reference_code ? `Contrato ${c.reference_code} firmado` : "Contrato firmado"}>
        <p className="mt-0.5">
          Elige para cada concepto cuándo y cómo se cobra. No hace falta cobrar ahora: puede quedar para la instalación.
        </p>
      </Aviso>

      {pendientes.map((p) => (
        <ConceptoPendiente
          key={p.id}
          pago={p}
          decision={decisiones[p.id] ?? decisionInicial(p)}
          decidir={(cambio) => decidir(p.id, cambio)}
          errorDe={(campo) => errorDe(p.id, campo)}
          errorServidor={erroresServidor[p.id] ?? null}
          domiciliacionActiva={dom.disponible}
        />
      ))}

      {gestionados.length > 0 && (
        <TarjetaAsistente titulo="Ya registrado">
          <ul className="divide-y divide-border">
            {gestionados.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="break-words text-[15px] font-medium text-foreground">{p.concept}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />
                    {registrados.has(p.id)
                      ? decisiones[p.id]?.metodo === "direct_debit"
                        ? "Domiciliado ahora"
                        : "Registrado ahora"
                      : textoEstadoPago(p)}
                  </p>
                </div>
                <span className="shrink-0 text-[15px] font-semibold tabular-nums text-foreground">{euros(p.amount_cents)}</span>
              </li>
            ))}
          </ul>
        </TarjetaAsistente>
      )}

      {hayDomiciliado && dom.disponible && (
        <TarjetaMandato
          customerId={customerId}
          mandatoInicial={dom.mandato}
          nombreCliente={nombreCliente}
          telefono={telefono}
        />
      )}

      {pendientes.length > 0 && (
        <TarjetaAsistente titulo="Total">
          <dl className={cn("grid gap-3", totales.domiciliado > 0 ? "grid-cols-3" : "grid-cols-2")}>
            <div>
              <dt className="text-sm text-muted-foreground">Se cobra ahora</dt>
              <dd className="text-xl font-semibold tabular-nums text-foreground">{euros(totales.ahora)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Al instalar</dt>
              <dd className="text-xl font-semibold tabular-nums text-foreground">{euros(totales.alInstalar)}</dd>
            </div>
            {totales.domiciliado > 0 && (
              <div>
                <dt className="text-sm text-muted-foreground">Domiciliado</dt>
                <dd className="text-xl font-semibold tabular-nums text-foreground">{euros(totales.domiciliado)}</dd>
              </div>
            )}
          </dl>
        </TarjetaAsistente>
      )}

      {confirmando && (
        <div
          ref={confirmacionRef}
          tabIndex={-1}
          role="alertdialog"
          aria-labelledby="pc-confirmar-titulo"
          className="rounded-2xl border-2 border-primary bg-primary/5 p-4 focus-visible:outline-none"
        >
          <p id="pc-confirmar-titulo" className="text-base font-semibold text-foreground">
            ¿Terminar la venta?
          </p>
          <ul className="mt-2 space-y-1.5 text-[15px] text-foreground">
            {pendientes.map((p) => (
              <li key={p.id}>
                <strong className="font-semibold">{p.concept}</strong> ({euros(p.amount_cents)}):{" "}
                {textoDecision(p, decisiones[p.id] ?? decisionInicial(p))}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">Pulsa «Sí, terminar» abajo para confirmar.</p>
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
