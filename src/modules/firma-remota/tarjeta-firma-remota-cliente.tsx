"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, FileText, RotateCw, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Textarea } from "@/shared/ui/textarea";
import { notify } from "@/shared/hooks/use-toast";
import {
  anularFirmaRemotaAction,
  copiarEnlaceFirmaRemotaAction,
  reenviarFirmaRemotaAction,
  type SobreVista,
} from "@/modules/contracts/remote-sign-actions";
import { TIPO_EVENTO_LABEL } from "./textos";
import { confirmarInstalacionAnticipadaAction } from "./instalacion-anticipada-actions";
import { madridDateKey } from "@/shared/lib/format-date";

const ESTADO: Record<SobreVista["estado"], { texto: string; variante: "default" | "secondary" | "destructive" | "success" | "warning" }> = {
  borrador: { texto: "Esperando aprobación", variante: "secondary" },
  enviado: { texto: "Enviado", variante: "default" },
  datos_completos: { texto: "Datos rellenados", variante: "warning" },
  abierto: { texto: "Abierto", variante: "warning" },
  verificado: { texto: "Correo verificado", variante: "warning" },
  firmado: { texto: "Firmado", variante: "success" },
  caducado: { texto: "Caducado", variante: "secondary" },
  anulado: { texto: "Anulado", variante: "destructive" },
};

function hora(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// La pista completa es larga: en la tarjeta solo los hitos.
const HITOS = new Set([
  "sobre_creado",
  "enlace_enviado",
  "reenviado",
  "recordatorio",
  "enlace_abierto",
  "otp_validado",
  "documento_congelado",
  "documento_sustituido",
  "ubicacion_no_disponible",
  "firmado",
  "documento_final",
  "documento_final_error",
  "copia_enviada_firmante",
  "copia_enviada_empresa",
  "anulado",
  "caducado",
  "instalacion_anticipada_confirmada",
]);

function Huella({ etiqueta, valor }: { etiqueta: string; valor: string | null }) {
  if (!valor) return null;
  return (
    <div className="text-xs">
      <span className="text-muted-foreground">{etiqueta}: </span>
      <span className="break-all font-mono">{valor}</span>
    </div>
  );
}

function fechaClave(clave: string): string {
  const [a, m, d] = clave.split("-").map(Number);
  return new Date(Date.UTC(a!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("es-ES", { timeZone: "UTC", day: "numeric", month: "long" });
}

/** Admin/director: «El cliente lo ha pedido expresamente» (queda como evento de la firma). */
function ConfirmarAnticipada({ contractId, finPlazo }: { contractId: string; finPlazo: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [marcado, setMarcado] = useState(false);
  function confirmar() {
    startTransition(async () => {
      const r = await confirmarInstalacionAnticipadaAction({ contract_id: contractId, pedido_expresamente: true });
      if (!r.ok) {
        notify.error("No se pudo confirmar", r.error);
        return;
      }
      notify.success("Confirmado: ya se puede instalar antes de que acabe el plazo");
      router.refresh();
    });
  }
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      <p>
        No se puede programar ni cerrar la instalación hasta el {fechaClave(finPlazo)} incluido salvo que el cliente lo pida
        expresamente.
      </p>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="h-5 w-5" checked={marcado} onChange={(e) => setMarcado(e.target.checked)} />
        <span>El cliente lo ha pedido expresamente</span>
      </label>
      <Button size="sm" onClick={confirmar} disabled={!marcado || pending} className="min-h-11">
        Confirmar
      </Button>
    </div>
  );
}

function SobreTarjeta({
  sobre,
  contractId,
  finPlazo,
  puedeConfirmarAnticipada,
}: {
  sobre: SobreVista;
  contractId: string;
  finPlazo: string | null;
  puedeConfirmarAnticipada: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const pendiente = sobre.estado === "enviado" || sobre.estado === "abierto" || sobre.estado === "verificado";
  const e = ESTADO[sobre.estado];

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify.success("Enlace copiado");
    } catch {
      notify.warning("No se pudo copiar", url);
    }
  }

  function reenviar() {
    startTransition(async () => {
      const r = await reenviarFirmaRemotaAction({ sobre_id: sobre.id });
      if (!r.ok) {
        notify.error("No se pudo reenviar", r.error);
        return;
      }
      if (r.correo_ok) notify.success("Enlace reenviado. El anterior ya no vale.");
      else notify.warning("Enlace nuevo creado, pero el correo no ha salido", r.correo_error ?? undefined);
      router.refresh();
    });
  }

  function copiarEnlace() {
    startTransition(async () => {
      const r = await copiarEnlaceFirmaRemotaAction({ sobre_id: sobre.id });
      if (!r.ok) {
        notify.error("No se pudo copiar", r.error);
        return;
      }
      await copiar(r.sign_url);
    });
  }

  function anular() {
    startTransition(async () => {
      const r = await anularFirmaRemotaAction({ sobre_id: sobre.id, motivo });
      if (!r.ok) {
        notify.error("No se pudo anular", r.error);
        return;
      }
      notify.success("Envío anulado");
      setAnulando(false);
      router.refresh();
    });
  }

  const eventos = sobre.eventos.filter((x) => HITOS.has(x.tipo));

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-xs text-muted-foreground">{sobre.codigo ?? "Envío antiguo"}</div>
          <div className="truncate text-sm font-semibold">{sobre.signer_name ? `${sobre.signer_name} · ` : ""}{sobre.signer_email}</div>
        </div>
        <Badge variant={e.variante}>{e.texto}</Badge>
      </div>
      <div className="text-xs text-muted-foreground">
        {sobre.estado === "firmado" && sobre.signed_at
          ? `Firmado el ${hora(sobre.signed_at)}`
          : sobre.estado === "anulado"
            ? `Anulado${sobre.cancellation_reason ? `: ${sobre.cancellation_reason}` : ""}`
            : `Enviado el ${hora(sobre.sent_at)} · caduca el ${hora(sobre.expires_at)}`}
      </div>

      {eventos.length > 0 && (
        <ol className="space-y-1 border-l pl-3 text-xs">
          {eventos.map((ev, i) => (
            <li key={i}>
              <span className="text-muted-foreground">{hora(ev.ocurrido_at)}</span> · {TIPO_EVENTO_LABEL[ev.tipo] ?? ev.tipo}
              {ev.detalle && <span className="text-amber-700"> · {ev.detalle}</span>}
            </li>
          ))}
        </ol>
      )}

      {sobre.evidencias && (
        <div className="grid grid-cols-1 gap-1 rounded-lg bg-muted/40 p-2 text-xs">
          <div>
            <span className="text-muted-foreground">IP: </span>
            {sobre.evidencias.ip ?? "—"}
            {sobre.evidencias.zona_ip ? ` (${sobre.evidencias.zona_ip})` : ""}
          </div>
          <div>
            <span className="text-muted-foreground">Ubicación: </span>
            {sobre.evidencias.geo}
          </div>
          {sobre.evidencias.dispositivo && (
            <div>
              <span className="text-muted-foreground">Dispositivo: </span>
              {sobre.evidencias.dispositivo}
            </div>
          )}
        </div>
      )}

      {sobre.estado === "firmado" && (
        <div className="grid grid-cols-1 gap-1 rounded-lg border p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="text-muted-foreground">Sello de tiempo:</span>
            {sobre.sello?.estado === "sellado" ? (
              <Badge variant="success">Sellado{sobre.sello.sellado_at ? ` el ${hora(sobre.sello.sellado_at)}` : ""}</Badge>
            ) : sobre.sello?.estado === "fallido" ? (
              <Badge variant="destructive">Fallido</Badge>
            ) : sobre.sello?.estado === "pendiente" ? (
              <Badge variant="warning">Pendiente</Badge>
            ) : (
              <span>No consta</span>
            )}
            {sobre.codigo && (
              <a
                href={`/verificar/${encodeURIComponent(sobre.codigo)}`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center font-semibold text-primary underline"
              >
                Verificar
              </a>
            )}
          </div>
          {sobre.sello?.estado === "pendiente" && (
            <p className="text-muted-foreground">Se pide de nuevo cada hora{sobre.sello.intentos > 0 ? ` (${sobre.sello.intentos} intentos)` : ""}.</p>
          )}
          <div>
            <span className="text-muted-foreground">Instalación en el plazo de desistimiento: </span>
            {sobre.solicitud_expresa === true ? (
              <strong>la pidió expresamente</strong>
            ) : sobre.solicitud_expresa === false ? (
              sobre.eventos.some((x) => x.tipo === "instalacion_anticipada_confirmada") ? (
                <strong>no la pidió al firmar; la oficina confirmó después que lo ha pedido</strong>
              ) : (
                <strong className="text-amber-700">no la pidió (no instalar antes de 14 días sin confirmarlo)</strong>
              )
            ) : (
              "no consta"
            )}
          </div>
          {sobre.solicitud_expresa === false &&
            puedeConfirmarAnticipada &&
            finPlazo &&
            madridDateKey(new Date()) <= finPlazo &&
            !sobre.eventos.some((x) => x.tipo === "instalacion_anticipada_confirmada") && (
              <ConfirmarAnticipada contractId={contractId} finPlazo={finPlazo} />
            )}
        </div>
      )}

      {sobre.estado === "firmado" && (
        <div className="space-y-1">
          <Huella etiqueta="SHA-256 del PDF firmado" valor={sobre.documento_final_sha256} />
          <Huella etiqueta="SHA-256 del documento presentado" valor={sobre.documento_presentado_sha256} />
          <Huella etiqueta="Hash de la pista" valor={sobre.cadena_sha256} />
          {sobre.tiene_final ? (
            <a
              href={`/api/pdf/contract/${contractId}`}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline"
            >
              <FileText className="h-4 w-4" /> Ver contrato firmado con certificado
            </a>
          ) : (
            <p className="text-xs text-amber-700">El documento final aún no está sellado; se reintenta solo cada hora.</p>
          )}
        </div>
      )}

      {pendiente && sobre.puede_gestionar && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={reenviar} disabled={pending} className="min-h-11 gap-1">
              <RotateCw className="h-4 w-4" /> Reenviar
            </Button>
            <Button size="sm" variant="outline" onClick={copiarEnlace} disabled={pending} className="min-h-11 gap-1">
              <Copy className="h-4 w-4" /> Copiar enlace
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAnulando((v) => !v)}
              disabled={pending}
              className="min-h-11 gap-1 text-destructive"
            >
              <XCircle className="h-4 w-4" /> Anular
            </Button>
          </div>
          {anulando && (
            <div className="space-y-2">
              <Textarea
                value={motivo}
                onChange={(ev) => setMotivo(ev.target.value)}
                placeholder="Motivo de la anulación (obligatorio)"
                className="text-base md:text-sm"
              />
              <Button size="sm" variant="destructive" onClick={anular} disabled={pending || motivo.trim().length < 3} className="min-h-11">
                Confirmar anulación
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function TarjetaFirmaRemotaCliente({
  sobres,
  contractId,
  finPlazo = null,
  puedeConfirmarAnticipada = false,
}: {
  sobres: SobreVista[];
  contractId: string;
  finPlazo?: string | null;
  puedeConfirmarAnticipada?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Firma a distancia</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {sobres.map((s) => (
          <SobreTarjeta
            key={s.id}
            sobre={s}
            contractId={contractId}
            finPlazo={finPlazo}
            puedeConfirmarAnticipada={puedeConfirmarAnticipada}
          />
        ))}
      </CardContent>
    </Card>
  );
}
