"use client";

import { useEffect, useState, useTransition } from "react";
import { CheckCircle2, ExternalLink, Link2, Loader2, MessageCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "./columna-derecha";
import {
  TEXTO_ESTADO_MANDATO,
  enlaceWhatsapp,
  haceCuanto,
  mensajeWhatsappMandato,
  type EstadoMandato,
} from "./domiciliacion";
import { comprobarFirmaMandatoAsistenteAction, prepararMandatoGoCardlessAsistenteAction } from "./domiciliacion-actions";

const PULSACION = "transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none";
const BOTON =
  "flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-base font-medium text-foreground disabled:opacity-60";

/** QR del enlace, generado en el navegador con `qrcode` (ya en package.json). */
function QrEnlace({ enlace }: { enlace: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    import("qrcode")
      .then((q) => q.toDataURL(enlace, { margin: 1, width: 360, errorCorrectionLevel: "M" }))
      .then((url) => {
        if (vivo) setSrc(url);
      })
      .catch(() => {
        if (vivo) setSrc(null);
      });
    return () => {
      vivo = false;
    };
  }, [enlace]);
  if (!src) return <div aria-hidden className="h-44 w-44 rounded-xl bg-muted" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Código QR del enlace de firma" width={176} height={176} className="h-44 w-44 rounded-xl border border-border bg-white p-1" />
  );
}

function Estado({ mandato }: { mandato: EstadoMandato }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-medium",
        mandato.estado === "firmado" && "bg-success/15 text-foreground",
        mandato.estado === "enlace_enviado" && "bg-amber-500/15 text-foreground",
        mandato.estado === "sin_enviar" && "bg-muted text-muted-foreground",
      )}
    >
      {mandato.estado === "firmado" && <CheckCircle2 aria-hidden className="h-4 w-4 text-success" />}
      {TEXTO_ESTADO_MANDATO[mandato.estado]}
    </span>
  );
}

/**
 * Tarjeta «Autorización de domiciliación» del paso 5 (fase A2). El cliente
 * firma el mandato en la página de GoCardless: aquí se genera el enlace, se
 * enseña su QR, se manda por WhatsApp o se abre en este dispositivo, y se
 * comprueba si ya firmó. Nunca bloquea «Terminar venta».
 */
export function TarjetaMandato({
  customerId,
  mandatoInicial,
  nombreCliente,
  telefono,
}: {
  customerId: string;
  mandatoInicial: EstadoMandato;
  nombreCliente: string;
  telefono: string | null;
}) {
  const [mandato, setMandato] = useState<EstadoMandato>(mandatoInicial);
  const [base, setBase] = useState(mandatoInicial);
  const [mensaje, setMensaje] = useState<{ tono: "error" | "info"; texto: string } | null>(null);
  const [accion, setAccion] = useState<"generar" | "comprobar" | null>(null);
  const [, startTransition] = useTransition();

  // Si el servidor trae otro estado (recarga), manda el servidor.
  if (mandatoInicial !== base) {
    setBase(mandatoInicial);
    setMandato(mandatoInicial);
  }

  function generar() {
    setMensaje(null);
    setAccion("generar");
    startTransition(async () => {
      const r = await prepararMandatoGoCardlessAsistenteAction({ customerId });
      setAccion(null);
      if (!r.ok) return setMensaje({ tono: "error", texto: r.error });
      setMandato(r.mandato);
    });
  }

  function comprobar() {
    setMensaje(null);
    setAccion("comprobar");
    startTransition(async () => {
      const r = await comprobarFirmaMandatoAsistenteAction({ customerId });
      setAccion(null);
      if (!r.ok) return setMensaje({ tono: "error", texto: r.error });
      setMandato(r.mandato);
      if (r.aviso) setMensaje({ tono: "info", texto: r.aviso });
      else if (r.mandato.estado !== "firmado") setMensaje({ tono: "info", texto: "Todavía no consta firmada en GoCardless." });
    });
  }

  const ocupado = accion !== null;

  return (
    <TarjetaAsistente>
      <div className="mb-2 flex items-start justify-between gap-3">
        <h3 className="flex min-w-0 items-center gap-2 text-base font-semibold text-foreground">
          <ShieldCheck aria-hidden className="h-5 w-5 shrink-0" />
          <span className="break-words">Autorización de domiciliación</span>
        </h3>
        <Estado mandato={mandato} />
      </div>

      {mandato.estado === "firmado" ? (
        <p className="text-[15px] text-foreground">
          El cliente ya firmó la autorización en GoCardless
          {mandato.banco || mandato.iban4 ? ` (${[mandato.banco, mandato.iban4 ? `····${mandato.iban4}` : null].filter(Boolean).join(" ")})` : ""}.
          Administración puede lanzar el cargo.
        </p>
      ) : (
        <p className="text-[15px] text-muted-foreground">
          El cliente firma la autorización en la página segura de GoCardless, con su IBAN. Sin ella no se puede cobrar
          por el banco, pero no hace falta para terminar la venta.
        </p>
      )}

      {mandato.estado === "enlace_enviado" && (
        <div className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <QrEnlace enlace={mandato.enlace} />
          <div className="w-full min-w-0 space-y-2">
            <p className="text-sm text-muted-foreground">
              Enlace generado {haceCuanto(mandato.creadoEn)}. Que lo escanee con su móvil, o envíaselo.
            </p>
            <a
              href={enlaceWhatsapp(telefono, mensajeWhatsappMandato(nombreCliente, mandato.enlace))}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(BOTON, "w-full", PULSACION)}
            >
              <MessageCircle aria-hidden className="h-5 w-5 shrink-0" />
              Enviar por WhatsApp
            </a>
            <a href={mandato.enlace} target="_blank" rel="noopener noreferrer" className={cn(BOTON, "w-full", PULSACION)}>
              <ExternalLink aria-hidden className="h-5 w-5 shrink-0" />
              Abrir aquí
            </a>
            <p className="text-xs text-muted-foreground">Si GoCardless dice que el enlace no vale, genera otro.</p>
          </div>
        </div>
      )}

      {mensaje && (
        <p
          role={mensaje.tono === "error" ? "alert" : "status"}
          className={cn(
            "mt-3 rounded-xl border p-3 text-sm text-foreground",
            mensaje.tono === "error" ? "border-destructive bg-destructive/10" : "border-border bg-muted/40",
          )}
        >
          {mensaje.texto}
        </p>
      )}

      {mandato.estado !== "firmado" && (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={generar}
            disabled={ocupado}
            className={cn(
              BOTON,
              mandato.estado === "sin_enviar" && "border-primary bg-primary text-primary-foreground",
              PULSACION,
            )}
          >
            {accion === "generar" ? <Loader2 aria-hidden className="h-5 w-5 animate-spin" /> : <Link2 aria-hidden className="h-5 w-5" />}
            {mandato.estado === "sin_enviar" ? "Generar enlace de firma" : "Generar otro enlace"}
          </button>
          <button type="button" onClick={comprobar} disabled={ocupado} className={cn(BOTON, PULSACION)}>
            {accion === "comprobar" ? <Loader2 aria-hidden className="h-5 w-5 animate-spin" /> : <RefreshCw aria-hidden className="h-5 w-5" />}
            Comprobar firma
          </button>
        </div>
      )}
    </TarjetaAsistente>
  );
}
