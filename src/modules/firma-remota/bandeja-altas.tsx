"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileText, XCircle } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { confirmarAltaAction, rechazarAltaAction, verDniAltaAction } from "./alta-actions";
import type { AltaPorConfirmar } from "./alta-lecturas-servidor";

/**
 * Bandeja «Altas por confirmar» (fase 6). Móvil primero: tarjetas apiladas;
 * datos y evidencias uno debajo de otro en móvil, en dos columnas desde md.
 */

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const BOTON = "flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:opacity-50";

function Fila({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{k}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{v || "—"}</dd>
    </div>
  );
}

export function BandejaAltas({ altas }: { altas: AltaPorConfirmar[] }) {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pb-12 pt-4">
      <div>
        <h1 className="text-xl font-bold text-foreground">Altas por confirmar</h1>
        <p className="text-sm text-muted-foreground">
          Clientes que han rellenado sus datos y firmado a distancia. Al confirmar un alquiler se reserva el stock, se
          crea la instalación por agendar y se apuntan cartera y puntos; al confirmar una prueba gratuita se crea la
          prueba por agendar. El lead del envío desaparece.
        </p>
      </div>
      {altas.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No hay altas pendientes de confirmar.
        </p>
      ) : (
        altas.map((a) => <TarjetaAlta key={a.id} alta={a} />)
      )}
    </div>
  );
}

function TarjetaAlta({ alta }: { alta: AltaPorConfirmar }) {
  const router = useRouter();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [fotos, setFotos] = useState<Array<{ cara: string; dataUrl: string }> | null>(null);
  const [pending, startTransition] = useTransition();
  const importantes = alta.avisos.filter((x) => x.importante);
  const esPrueba = alta.modalidad === "prueba";

  function confirmar() {
    setMensaje(null);
    startTransition(async () => {
      const r = await confirmarAltaAction({ sobre_id: alta.id });
      if (!r.ok) setMensaje(r.error);
      else router.refresh();
    });
  }
  function rechazar() {
    setMensaje(null);
    startTransition(async () => {
      const r = await rechazarAltaAction({ sobre_id: alta.id, motivo });
      if (!r.ok) setMensaje(r.error);
      else router.refresh();
    });
  }
  function verDni() {
    startTransition(async () => {
      const r = await verDniAltaAction({ sobre_id: alta.id });
      if (!r.ok) setMensaje(r.error);
      else setFotos(r.fotos);
    });
  }

  return (
    <article className="space-y-4 rounded-2xl border border-border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-bold text-foreground">{alta.cliente?.nombre || alta.signer_name || alta.signer_email}</h2>
          <p className="text-sm text-muted-foreground">
            {alta.codigo} · firmado {alta.signed_at ? new Date(alta.signed_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "—"}
            {alta.comercial ? ` · envió ${alta.comercial}` : ""}
          </p>
        </div>
        {esPrueba ? (
          <span className="shrink-0 rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">
            Prueba gratuita{alta.prueba ? ` · ${alta.prueba.duracion_dias} días` : ""}
          </span>
        ) : (
          alta.contrato?.cuota_cents != null && (
            <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-sm font-semibold">
              {EUR.format(alta.contrato.cuota_cents / 100)}/mes
            </span>
          )
        )}
      </header>

      {alta.avisos.length > 0 && (
        <ul className="space-y-2">
          {alta.avisos.map((x, i) => (
            <li
              key={i}
              className={cn(
                "flex items-start gap-2 rounded-xl border p-3 text-sm",
                x.importante ? "border-amber-300 bg-amber-50 text-amber-900" : "border-border bg-muted/40 text-foreground",
              )}
            >
              <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0">
                {x.texto}
                {x.ficha?.id && (
                  <>
                    {" "}
                    <Link
                      href={(x.ficha.entidad === "lead" ? `/leads/${x.ficha.id}` : `/clientes/${x.ficha.id}`) as never}
                      className="font-semibold underline"
                    >
                      Abrir ficha
                    </Link>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-muted-foreground">Datos</h3>
          <dl className="space-y-1 text-sm">
            <Fila k="Tipo" v={alta.cliente?.tipo} />
            <Fila k="Documento" v={alta.cliente?.documento} />
            <Fila k="Teléfono" v={alta.cliente?.telefono} />
            <Fila k="Correo" v={alta.cliente?.email ?? alta.signer_email} />
            <Fila k="Instalación" v={alta.cliente?.direccion} />
            {esPrueba ? (
              <>
                <Fila k="Aceptó" v={[alta.firmante.nombre, alta.firmante.documento, alta.firmante.cargo].filter(Boolean).join(" · ")} />
                <Fila
                  k="Equipos"
                  v={alta.prueba?.lineas.map((l) => `${l.cantidad > 1 ? `${l.cantidad} × ` : ""}${l.nombre}`).join(", ")}
                />
              </>
            ) : (
              <>
                <Fila
                  k="IBAN"
                  v={alta.cliente?.iban_pendiente ? "Pendiente (ES00)" : alta.cliente?.iban_final ? `•••• ${alta.cliente.iban_final}` : null}
                />
                <Fila k="Firmó" v={[alta.firmante.nombre, alta.firmante.documento, alta.firmante.cargo].filter(Boolean).join(" · ")} />
                <Fila k="Contrato" v={alta.contrato ? `${alta.contrato.referencia ?? ""} · ${alta.contrato.meses ?? "—"} meses` : null} />
                <Fila
                  k="Pago"
                  v={alta.condiciones ? (alta.condiciones.forma_pago === "direct_debit" ? "Domiciliación" : "Transferencia") : null}
                />
              </>
            )}
          </dl>
        </section>
        <section>
          <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-muted-foreground">Evidencias</h3>
          <dl className="space-y-1 text-sm">
            <Fila k="IP" v={alta.evidencias.ip} />
            <Fila k="Zona (por IP)" v={alta.evidencias.zona} />
            <Fila k="Ubicación" v={alta.evidencias.geo} />
            <Fila k="Dispositivo" v={alta.evidencias.dispositivo} />
            <Fila k="Huella del PDF" v={alta.documento_final_sha256 ? `${alta.documento_final_sha256.slice(0, 16)}…` : "Preparándose"} />
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            {alta.contract_id && (
              <Link
                href={`/contratos/${alta.contract_id}` as never}
                className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold"
              >
                <FileText aria-hidden className="h-4 w-4" /> Contrato y certificado
              </Link>
            )}
            {esPrueba && alta.tiene_final && (
              <a
                href={`/api/pdf/firma-remota/${alta.id}`}
                target="_blank"
                rel="noopener"
                className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold"
              >
                <FileText aria-hidden className="h-4 w-4" /> Condiciones y certificado
              </a>
            )}
            {alta.pide_dni && (
              <button
                type="button"
                onClick={verDni}
                disabled={pending}
                className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold"
              >
                Ver documento
              </button>
            )}
          </div>
          {fotos && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {fotos.length === 0 && <p className="text-sm text-muted-foreground">Sin fotos.</p>}
              {fotos.map((f) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={f.cara} src={f.dataUrl} alt={`Documento, ${f.cara}`} className="w-full rounded-lg border" />
              ))}
            </div>
          )}
        </section>
      </div>

      {rechazando && (
        <div className="space-y-2">
          <label htmlFor={`rechazo-${alta.id}`} className="block text-sm font-semibold">
            Motivo del rechazo (lo verá el comercial)
          </label>
          <input
            id={`rechazo-${alta.id}`}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
          />
          <p className="text-xs text-muted-foreground">
            {esPrueba ? "No se crea la prueba" : "El contrato se cancela"}; el PDF firmado y su certificado se conservan
            como prueba. El lead del envío queda bloqueado hasta que administración o dirección lo desbloquee o lo borre.
          </p>
        </div>
      )}
      {mensaje && (
        <p role="alert" className="text-sm text-destructive">
          {mensaje}
        </p>
      )}
      {importantes.length > 0 && !rechazando && (
        <p className="text-sm font-semibold text-amber-800">Revisa los avisos antes de confirmar.</p>
      )}
      <div className="flex gap-2">
        {rechazando ? (
          <>
            <button type="button" onClick={() => setRechazando(false)} disabled={pending} className={`${BOTON} border border-border`}>
              Cancelar
            </button>
            <button
              type="button"
              onClick={rechazar}
              disabled={pending || motivo.trim().length < 3}
              className={`${BOTON} bg-destructive text-destructive-foreground`}
            >
              <XCircle aria-hidden className="h-5 w-5" /> Rechazar alta
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setRechazando(true)} disabled={pending} className={`${BOTON} border border-border`}>
              Rechazar
            </button>
            <button type="button" onClick={confirmar} disabled={pending} className={`${BOTON} bg-primary text-primary-foreground`}>
              <CheckCircle2 aria-hidden className="h-5 w-5" /> {pending ? "Confirmando…" : esPrueba ? "Confirmar y crear prueba" : "Confirmar alta"}
            </button>
          </>
        )}
      </div>
    </article>
  );
}
