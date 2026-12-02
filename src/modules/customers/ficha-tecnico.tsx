import Link from "next/link";
import {
  Phone,
  MessageCircle,
  Navigation,
  Wrench,
  ShieldCheck,
  CalendarDays,
  StickyNote,
  AlertTriangle,
} from "lucide-react";
import { formatDateES } from "@/shared/lib/format-date";
import { BackButton } from "@/shared/components/back-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import type { MotivoPendiente } from "@/shared/lib/auth/role-scope";
import type { CustomerEquipmentRow } from "./equipment-actions";
import { ChipModeloEquipo } from "@/modules/equipos-modelo/chip-modelo";
import { ChipMantIncluido } from "@/modules/mant-incluido/chip-mant";
import { textoCondiciones } from "@/modules/mant-por-maquina/logica";
import { EnlaceParteTrabajo, type EntradaParteUi } from "@/modules/parte/entradas-ui";

export interface DireccionTecnico {
  id: string;
  texto: string;
  lat: number | null;
  lng: number | null;
  principal: boolean;
  notas?: string | null;
}

export interface IncidenciaTecnico {
  id: string;
  reference_code: string | null;
  title: string | null;
  description: string | null;
  status: string;
  priority: string | null;
  created_at: string;
  resolved_at: string | null;
  closed_at: string | null;
  resolution_notes: string | null;
}

const ESTADOS_INCIDENCIA: Record<string, string> = {
  open: "abierta",
  assigned: "asignada",
  in_progress: "en curso",
  waiting_customer: "esperando al cliente",
  waiting_parts: "esperando material",
  resolved: "resuelta",
  closed: "cerrada",
  cancelled: "cancelada",
};

const ESTADOS: Record<string, string> = {
  scheduled: "programado",
  pre_scheduled: "preprogramado",
  in_progress: "en curso",
  paused: "en pausa",
  completed: "cerrado",
  cancelled: "cancelado",
};

/**
 * Ficha de cliente para el técnico (2026-11-12): contacto, direcciones,
 * equipos y sus trabajos pendientes. Solo lectura: sin propuestas, contratos,
 * calculadora, pruebas, edición, etiquetas ni datos bancarios.
 */
export function FichaClienteTecnico({
  nombre,
  telefono,
  telefono2,
  notas,
  incidencias,
  direcciones,
  equipos,
  motivos,
  entradasParte,
}: {
  nombre: string;
  telefono: string | null;
  telefono2: string | null;
  notas: string | null;
  incidencias: IncidenciaTecnico[];
  direcciones: DireccionTecnico[];
  equipos: CustomerEquipmentRow[];
  motivos: MotivoPendiente[];
  /** Parte nuevo (fase 7): instalación → enlace y verbo. Sin pasar, como siempre. */
  entradasParte?: Record<string, EntradaParteUi>;
}) {
  const tel = telefono?.replace(/[^0-9+]/g, "") || null;
  const activos = equipos.filter((e) => e.is_active);
  return (
    <div className="space-y-4">
      <BackButton href="/clientes" />
      <div>
        <h1 className="text-2xl leading-tight font-bold">{nombre}</h1>
        {telefono && <p className="text-muted-foreground text-sm">{telefono}</p>}
        {telefono2 && <p className="text-muted-foreground text-sm">{telefono2}</p>}
      </div>

      {tel && (
        <div className="grid grid-cols-2 gap-2">
          <a
            href={`tel:${tel}`}
            className="bg-success text-success-foreground inline-flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold"
          >
            <Phone className="h-4 w-4" /> Llamar
          </a>
          <a
            href={`https://wa.me/${tel.replace(/^\+/, "")}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#25D366] text-sm font-semibold text-white"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </a>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Trabajos contigo</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {motivos.map((m) =>
            m.tipo === "visita" ? (
              <div key={m.id} className="border-border rounded-xl border p-3 text-sm">
                <p className="flex items-center gap-2 font-medium">
                  <CalendarDays className="text-primary h-4 w-4 shrink-0" />
                  <span>
                    Cita de agenda
                    {m.fecha ? ` · ${formatDateES(m.fecha)}` : ""}
                    {ESTADOS[m.estado] ? ` · ${ESTADOS[m.estado]}` : ""}
                  </span>
                </p>
                {m.titulo && <p className="mt-1 font-semibold">{m.titulo}</p>}
                {m.notas && (
                  <p className="text-muted-foreground mt-1 whitespace-pre-wrap">{m.notas}</p>
                )}
              </div>
            ) : (
              <EnlaceParteTrabajo
                key={m.id}
                entrada={m.tipo === "instalacion" ? entradasParte?.[m.id] : null}
                detalle={`Instalación${m.fecha ? ` · ${formatDateES(m.fecha)}` : ""}${ESTADOS[m.estado] ? ` · ${ESTADOS[m.estado]}` : ""}`}
              >
              <Link
                href={
                  (m.tipo === "mantenimiento"
                    ? `/mantenimientos/${m.id}`
                    : `/instalaciones/${m.id}`) as never
                }
                prefetch={false}
                className="border-border hover:bg-muted flex min-h-12 items-center gap-2 rounded-xl border px-3 text-sm font-medium"
              >
                {m.tipo === "mantenimiento" ? (
                  <ShieldCheck className="text-primary h-4 w-4 shrink-0" />
                ) : (
                  <Wrench className="text-primary h-4 w-4 shrink-0" />
                )}
                <span>
                  {m.tipo === "mantenimiento" ? "Mantenimiento" : "Instalación"}
                  {m.fecha ? ` · ${formatDateES(m.fecha)}` : ""}
                  {ESTADOS[m.estado] ? ` · ${ESTADOS[m.estado]}` : ""}
                </span>
              </Link>
              </EnlaceParteTrabajo>
            ),
          )}
        </CardContent>
      </Card>

      {notas && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <StickyNote className="text-primary h-4 w-4" /> Notas del cliente
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-wrap">{notas}</p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Direcciones</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {direcciones.length === 0 && (
            <p className="text-muted-foreground text-sm">Sin dirección registrada.</p>
          )}
          {direcciones.map((d) => {
            const destino =
              d.lat != null && d.lng != null ? `${d.lat},${d.lng}` : encodeURIComponent(d.texto);
            return (
              <div key={d.id} className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p>
                    {d.texto}
                    {d.principal && direcciones.length > 1 && (
                      <span className="text-muted-foreground ml-1 text-xs">(principal)</span>
                    )}
                  </p>
                  {d.notas && (
                    <p className="text-muted-foreground mt-0.5 whitespace-pre-wrap">{d.notas}</p>
                  )}
                </div>
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${destino}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="border-border hover:bg-muted inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold"
                >
                  <Navigation className="h-4 w-4" /> Ir
                </a>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Equipos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {activos.length === 0 && (
            <p className="text-muted-foreground text-sm">Sin equipos activos.</p>
          )}
          {activos.map((e) => (
            <div key={e.id} className="border-border rounded-xl border p-3 text-sm">
              <p className="font-semibold">
                {e.parent_equipment_id ? "↳ " : ""}
                {e.product_name ?? e.external_model_name ?? "Equipo"}
              </p>
              {e.modelo && (
                <ChipModeloEquipo
                  etiqueta={e.modelo.etiqueta}
                  pendiente={e.modelo.pendiente}
                  tipo={e.modelo.tipo}
                  className="my-1"
                />
              )}
              {e.mant?.texto && e.mant.estado !== "sin_dato" && (
                <div className="my-1">
                  <ChipMantIncluido mant={e.mant} />
                </div>
              )}
              {e.mant_maquina && e.modelo?.tipo !== "horeca" && (
                <p className="text-muted-foreground">{textoCondiciones(e.mant_maquina)}</p>
              )}
              <p className="text-muted-foreground">
                {e.serial_number ? `N.º serie ${e.serial_number}` : "Sin n.º de serie"}
                {e.installed_at ? ` · instalado ${formatDateES(e.installed_at)}` : ""}
              </p>
              {(e.last_maintenance_at || e.next_maintenance_at) && (
                <p className="text-muted-foreground">
                  {e.last_maintenance_at
                    ? `Último mant. ${formatDateES(e.last_maintenance_at)}`
                    : ""}
                  {e.last_maintenance_at && e.next_maintenance_at ? " · " : ""}
                  {e.next_maintenance_at ? `Próximo ${formatDateES(e.next_maintenance_at)}` : ""}
                </p>
              )}
              {e.notes && <p className="text-muted-foreground mt-1">{e.notes}</p>}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="text-primary h-4 w-4" /> Incidencias
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {incidencias.length === 0 && (
            <p className="text-muted-foreground text-sm">Sin incidencias registradas.</p>
          )}
          {incidencias.map((i) => (
            <div key={i.id} className="border-border rounded-xl border p-3 text-sm">
              <p className="font-semibold">{i.title || "Incidencia"}</p>
              <p className="text-muted-foreground">
                {[
                  i.reference_code,
                  formatDateES(i.created_at),
                  ESTADOS_INCIDENCIA[i.status] ?? i.status,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {i.description && (
                <p className="text-muted-foreground mt-1 whitespace-pre-wrap">{i.description}</p>
              )}
              {i.resolution_notes && (
                <p className="mt-1 whitespace-pre-wrap">
                  <span className="font-medium">Solución: </span>
                  {i.resolution_notes}
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
