"use client";

import { useState, useTransition } from "react";
import { Banknote, Building2, CheckCircle2, Clock, CreditCard, Landmark, Pencil, Smartphone } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Spinner } from "@/shared/ui/spinner";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { collectContractPaymentSafeAction } from "@/modules/contracts/actions";
import { metodoInicialInline, type MetodoInline } from "@/modules/contracts/cobro-inline-logica";
import { cobroGestionado, eurosCierre } from "@/modules/installations/cobros-gestionados";
import { SelectorAlcanceCobro } from "@/modules/installations/alcance-cobro-ui";
import type { AlcanceCobro } from "@/modules/contracts/instalaciones-por-direccion";
import { gruposCobro, type PagoParte } from "./estado";
import { PULSACION } from "./cabecera-parte";

/**
 * Paso 4 · Cobro (sección 5.6 y respuesta 1 de Mario): el total de hoy
 * arriba y tres grupos. Se puede cobrar ahora o dejarlo para después; el
 * cobro pendiente NO impide pasar a la firma (el cierre lo pide).
 *
 * Otra presentación de `CollectInline` (que no se toca): llama a la misma
 * acción `collectContractPaymentSafeAction` con las mismas entradas.
 */

const METODOS: Array<{ id: MetodoInline; texto: string; Icono: typeof Banknote }> = [
  { id: "cash", texto: "Efectivo", Icono: Banknote },
  { id: "card", texto: "Tarjeta", Icono: CreditCard },
  { id: "bizum", texto: "Bizum", Icono: Smartphone },
  { id: "transfer", texto: "Transferencia", Icono: Building2 },
];

const TEXTO_METODO: Record<string, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  transfer: "Transferencia",
  direct_debit: "Domiciliado",
};

type Resultado = { ok: true } | { ok: false; error: string };

async function cobrar(
  id: string,
  entrada: { when: "now" | "on_installation"; method: MetodoInline; notes?: string },
): Promise<Resultado> {
  return collectContractPaymentSafeAction(id, entrada).catch((e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : "Sin conexión",
  }));
}

export function PasoCobro({
  pagos,
  conAlcance,
  alcance,
  onAlcance,
  pendientesFuera,
  puedeEditar,
  onHecho,
}: {
  /** Pagos del alcance elegido. */
  pagos: PagoParte[];
  /** Varias direcciones: se pinta «¿Qué se cobra en esta instalación?». */
  conAlcance: boolean;
  alcance: AlcanceCobro;
  onAlcance: (a: AlcanceCobro) => void;
  pendientesFuera: { n: number; cents: number };
  puedeEditar: boolean;
  /** Tras guardar un cobro: el padre relee del servidor. */
  onHecho: (aviso: string) => void;
}) {
  const g = gruposCobro(pagos);
  const nada = pagos.length === 0;

  return (
    <>
      {/* Regla del Total: antes de la lista, la suma de lo que se cobra hoy. */}
      <div className="rounded-2xl border border-border bg-card p-4 md:p-5">
        <p className="text-sm font-medium text-muted-foreground">Total de hoy</p>
        <p className="mt-1 text-4xl font-bold tabular-nums text-foreground">{eurosCierre(g.totalHoyCents)}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {g.hoy.length === 0
            ? "Hoy no hay nada que cobrar en mano."
            : "Puedes cobrarlo ahora o dejarlo para después: el cierre te lo recordará."}
        </p>
      </div>

      {conAlcance && (
        <TarjetaAsistente>
          <SelectorAlcanceCobro alcance={alcance} onCambiar={onAlcance} pendientesFuera={pendientesFuera} />
        </TarjetaAsistente>
      )}

      {nada && (
        <TarjetaAsistente>
          <p className="text-[15px] text-muted-foreground">Este contrato no tiene cobros.</p>
        </TarjetaAsistente>
      )}

      {g.hoy.length > 0 && (
        <Grupo titulo="A cobrar hoy">
          {g.hoy.map((p) => (
            <TarjetaCobroHoy key={p.id} pago={p} onHecho={onHecho} />
          ))}
        </Grupo>
      )}

      {g.domiciliado.length > 0 && (
        <Grupo titulo="Domiciliado">
          {g.domiciliado.map((p) => (
            <TarjetaDomiciliado key={p.id} pago={p} onHecho={onHecho} />
          ))}
        </Grupo>
      )}

      {g.oficina.length > 0 && (
        <Grupo titulo="En la oficina">
          {g.oficina.map((p) => (
            <LineaLectura key={p.id} pago={p}>
              <Building2 aria-hidden className="h-4 w-4 shrink-0" />
              Lo cobra administración
            </LineaLectura>
          ))}
        </Grupo>
      )}

      {g.periodicas.length > 0 && (
        <Grupo titulo="Cuotas periódicas">
          {g.periodicas.map((p) => (
            <LineaLectura key={p.id} pago={p}>
              <Clock aria-hidden className="h-4 w-4 shrink-0" />
              Se cobra con cada recibo, no hoy
            </LineaLectura>
          ))}
        </Grupo>
      )}

      {g.cobrado.length > 0 && (
        <Grupo titulo="Ya cobrado">
          {g.cobrado.map((p) => (
            <TarjetaCobrado key={p.id} pago={p} puedeEditar={puedeEditar} onHecho={onHecho} />
          ))}
        </Grupo>
      )}

      {g.anulados.length > 0 && (
        <Grupo titulo="Anulado">
          {g.anulados.map((p) => (
            <LineaLectura key={p.id} pago={p}>
              {p.status === "rejected" ? "Rechazado: no se cobra" : "Anulado: no se cobra"}
            </LineaLectura>
          ))}
        </Grupo>
      )}
    </>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section aria-label={titulo} className="space-y-2">
      <h2 className="px-1 text-base font-semibold text-foreground">{titulo}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function Cabeza({ pago, grande }: { pago: PagoParte; grande?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <p className="min-w-0 text-base font-medium text-foreground">{pago.concept}</p>
      <p className={cn("shrink-0 font-semibold tabular-nums text-foreground", grande ? "text-2xl" : "text-base")}>
        {eurosCierre(pago.amount_cents)}
      </p>
    </div>
  );
}

/** Cuatro métodos en 2×2 de 56 px (Regla de la Mano Mojada). */
function Metodos({
  id,
  valor,
  onValor,
}: {
  id: string;
  valor: MetodoInline;
  onValor: (m: MetodoInline) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Cómo paga" className="grid grid-cols-2 gap-2">
      {METODOS.map(({ id: m, texto, Icono }) => {
        const marcado = valor === m;
        return (
          <button
            key={m}
            id={`${id}-${m}`}
            type="button"
            role="radio"
            aria-checked={marcado}
            onClick={() => onValor(m)}
            className={cn(
              "flex min-h-14 min-w-0 items-center justify-center gap-2 rounded-xl border px-3 text-base font-medium",
              marcado
                ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
                : "border-border bg-card text-muted-foreground",
              PULSACION,
            )}
          >
            <Icono aria-hidden className="h-5 w-5 shrink-0" />
            <span className="truncate">{texto}</span>
          </button>
        );
      })}
    </div>
  );
}

function BotonPrincipal({
  onClick,
  guardando,
  children,
}: {
  onClick: () => void;
  guardando: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={guardando}
      aria-busy={guardando || undefined}
      className={cn(
        "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-success px-4 text-base font-semibold text-success-foreground disabled:opacity-80",
        PULSACION,
      )}
    >
      {guardando ? <Spinner aria-label="Guardando" className="h-5 w-5" /> : <CheckCircle2 aria-hidden className="h-5 w-5" />}
      {children}
    </button>
  );
}

const BOTON_SECUNDARIO =
  "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground disabled:opacity-60 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted";

function ErrorCobro({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm font-medium text-destructive">
      No se ha guardado: {error}
    </p>
  );
}

/** Un pago a cobrar hoy: importe grande, método, «Cobrado» y «Dejar para después». */
function TarjetaCobroHoy({ pago, onHecho }: { pago: PagoParte; onHecho: (aviso: string) => void }) {
  const [metodo, setMetodo] = useState<MetodoInline>(metodoInicialInline(pago.method));
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  const [cual, setCual] = useState<"cobrar" | "posponer" | null>(null);
  // Un pago «al instalar» o ya pospuesto cuenta como gestionado: no hace
  // falta dejarlo para después otra vez, pero sigue pendiente de cobrar.
  const pospuesto = cobroGestionado(pago);

  function enviar(tipo: "cobrar" | "posponer") {
    setError(null);
    setCual(tipo);
    empezar(async () => {
      const r =
        tipo === "cobrar"
          ? await cobrar(pago.id, { when: "now", method: metodo })
          : await cobrar(pago.id, {
              when: "on_installation",
              method: metodo,
              notes: "Cobro pospuesto · pendiente de validación",
            });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onHecho(tipo === "cobrar" ? `Cobrado ${pago.concept}` : `${pago.concept}: se cobra después`);
    });
  }

  return (
    <TarjetaAsistente>
      <Cabeza pago={pago} grande />
      {pospuesto && (
        <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Clock aria-hidden className="h-4 w-4 shrink-0" />
          Pendiente: el cierre te lo recordará
        </p>
      )}
      <div className="mt-3 space-y-2">
        <Metodos id={`metodo-${pago.id}`} valor={metodo} onValor={setMetodo} />
        <BotonPrincipal onClick={() => enviar("cobrar")} guardando={guardando && cual === "cobrar"}>
          Cobrado
        </BotonPrincipal>
        {!pospuesto && (
          <button
            type="button"
            onClick={() => enviar("posponer")}
            disabled={guardando}
            aria-busy={(guardando && cual === "posponer") || undefined}
            className={cn(BOTON_SECUNDARIO, PULSACION)}
          >
            {guardando && cual === "posponer" ? <Spinner aria-label="Guardando" className="h-5 w-5" /> : null}
            Dejar para después
          </button>
        )}
        <ErrorCobro error={error} />
      </div>
    </TarjetaAsistente>
  );
}

/** Domiciliado: lo cobra administración; «Cobrar en mano» como hoy. */
function TarjetaDomiciliado({ pago, onHecho }: { pago: PagoParte; onHecho: (aviso: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [metodo, setMetodo] = useState<MetodoInline>("cash");
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();

  function enviar() {
    setError(null);
    empezar(async () => {
      const r = await cobrar(pago.id, { when: "now", method: metodo });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onHecho(`Cobrado en mano ${pago.concept}`);
    });
  }

  return (
    <TarjetaAsistente>
      <Cabeza pago={pago} />
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
        <Landmark aria-hidden className="h-4 w-4 shrink-0" />
        Lo cobra administración por el banco
      </p>
      {!abierto ? (
        <button type="button" onClick={() => setAbierto(true)} className={cn(BOTON_SECUNDARIO, "mt-3", PULSACION)}>
          <Banknote aria-hidden className="h-5 w-5" />
          Cobrar en mano
        </button>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="rounded-xl bg-muted p-3 text-sm text-foreground">
            Estaba domiciliado. Al cobrarlo en mano deja de estarlo y administración ya no lo pasará por el banco.
          </p>
          <Metodos id={`metodo-${pago.id}`} valor={metodo} onValor={setMetodo} />
          <BotonPrincipal onClick={enviar} guardando={guardando}>
            Cobrado
          </BotonPrincipal>
          <button type="button" onClick={() => setAbierto(false)} disabled={guardando} className={cn(BOTON_SECUNDARIO, PULSACION)}>
            Que lo cobre el banco
          </button>
          <ErrorCobro error={error} />
        </div>
      )}
    </TarjetaAsistente>
  );
}

function LineaLectura({ pago, children }: { pago: PagoParte; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <Cabeza pago={pago} />
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

/** Ya cobrado: en lectura; «Editar» solo para quien hoy puede. */
function TarjetaCobrado({
  pago,
  puedeEditar,
  onHecho,
}: {
  pago: PagoParte;
  puedeEditar: boolean;
  onHecho: (aviso: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [metodo, setMetodo] = useState<MetodoInline>(metodoInicialInline(pago.method));
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  const estado = pago.status === "validated" ? "Validado" : "Cobrado · pendiente de validar";

  function enviar() {
    setError(null);
    empezar(async () => {
      const r = await cobrar(pago.id, { when: "now", method: metodo });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setAbierto(false);
      onHecho(`Cobro de ${pago.concept} cambiado`);
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <Cabeza pago={pago} />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />
          {estado}
          {TEXTO_METODO[pago.method] ? ` · ${TEXTO_METODO[pago.method]}` : ""}
        </p>
        {puedeEditar && !abierto && (
          <button
            type="button"
            onClick={() => setAbierto(true)}
            className={cn(
              "-mr-2 flex min-h-12 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
              PULSACION,
            )}
          >
            <Pencil aria-hidden className="h-4 w-4" />
            Editar
          </button>
        )}
      </div>
      {abierto && (
        <div className="mt-3 space-y-2">
          <Metodos id={`metodo-${pago.id}`} valor={metodo} onValor={setMetodo} />
          <BotonPrincipal onClick={enviar} guardando={guardando}>
            Guardar cambios
          </BotonPrincipal>
          <button type="button" onClick={() => setAbierto(false)} disabled={guardando} className={cn(BOTON_SECUNDARIO, PULSACION)}>
            Cancelar
          </button>
          <ErrorCobro error={error} />
        </div>
      )}
    </div>
  );
}
