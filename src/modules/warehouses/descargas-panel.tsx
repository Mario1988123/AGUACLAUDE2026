"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, PackageCheck, Truck } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { notify } from "@/shared/hooks/use-toast";
import { confirmarDescargaSafeAction } from "./descarga-actions";
import type { EstadoStock } from "./descarga-logica";

export type DescargaVista = {
  id: string;
  creada: string;
  furgonetaId: string;
  almacenId: string;
  referencia: string | null;
  installationId: string | null;
  lineas: Array<{ producto: string; cantidad: number; estado: EstadoStock }>;
};

const ESTADO: Record<EstadoStock, string> = {
  new: "nuevo",
  used: "usado",
  damaged: "dañado",
  refurbished: "reacondicionado",
};

/**
 * Descargas de retirada pendientes (2026-12-03). La oficina las confirma en el
 * almacén que dijo el técnico o elige otro. Mientras tanto el stock está en la
 * furgoneta del técnico.
 */
export function DescargasPanel({
  descargas,
  almacenes,
}: {
  descargas: DescargaVista[];
  almacenes: Array<{ id: string; name: string; kind: string }>;
}) {
  const nombre = (id: string) => almacenes.find((a) => a.id === id)?.name ?? "Almacén";
  return (
    <ul className="space-y-3">
      {descargas.map((d) => (
        <FilaDescarga key={d.id} d={d} almacenes={almacenes} nombre={nombre} />
      ))}
    </ul>
  );
}

function FilaDescarga({
  d,
  almacenes,
  nombre,
}: {
  d: DescargaVista;
  almacenes: Array<{ id: string; name: string; kind: string }>;
  nombre: (id: string) => string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [destino, setDestino] = useState(d.almacenId);
  const opciones = almacenes.filter((a) => a.id !== d.furgonetaId);
  const cambiado = destino !== d.almacenId;
  const unidades = d.lineas.reduce((s, l) => s + l.cantidad, 0);
  const fecha = new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(d.creada));

  function confirmar() {
    start(async () => {
      const r = await confirmarDescargaSafeAction({ id: d.id, almacen_id: destino });
      if (!r.ok) {
        notify.error("No se pudo confirmar", r.error);
        return;
      }
      if (r.faltas > 0) {
        notify.warning("Descarga confirmada con faltas", `${r.faltas} artículo(s) ya no estaban en la furgoneta.`);
      } else {
        notify.success(r.cambiado ? `Descarga confirmada en «${nombre(destino)}»` : "Descarga confirmada");
      }
      router.refresh();
    });
  }

  return (
    <li className="rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
          <Truck aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="break-words">{nombre(d.furgonetaId)}</span>
        </span>
        <ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="break-words font-semibold">{nombre(d.almacenId)}</span>
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {d.referencia ? `Retirada ${d.referencia}` : "Retirada"} · {fecha}
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {d.lineas.map((l, k) => (
          <li key={k} className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums font-semibold">{l.cantidad}×</span>
            <span className="min-w-0 break-words">{l.producto}</span>
            <Badge variant={l.estado === "damaged" ? "destructive" : "secondary"}>{ESTADO[l.estado]}</Badge>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        {unidades} equipo(s) en la furgoneta hasta que confirmes la descarga.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">Descargar en <span className="font-normal text-muted-foreground">(«técnico» = el que dijo él)</span></span>
          <select
            value={destino}
            onChange={(e) => setDestino(e.target.value)}
            disabled={pending}
            className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            {opciones.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.id === d.almacenId ? " (técnico)" : ""}
              </option>
            ))}
          </select>
        </label>
        <Button onClick={confirmar} disabled={pending} variant="success" className="h-11 shrink-0 gap-2">
          <PackageCheck aria-hidden className="h-4 w-4" />
          {pending ? "Confirmando…" : cambiado ? `Confirmar en «${nombre(destino)}»` : "Confirmar descarga"}
        </Button>
      </div>
    </li>
  );
}
