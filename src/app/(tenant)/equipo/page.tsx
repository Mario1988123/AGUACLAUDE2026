import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CalendarClock, ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { requireSession } from "@/shared/lib/auth/session";
import {
  leerPanelEquipo,
  leerResumenOficina,
  type ResumenOficina,
  normalizarMes,
  puedeVerEquipo,
  sumarMeses,
  type ClaveCifra,
  type PendienteEquipo,
  type PersonaEquipo,
} from "@/modules/equipo/datos";
import { FiltrosEquipo } from "@/modules/equipo/filtros-equipo";
import { GraficaPersona, type SerieGrafica } from "@/modules/equipo/grafica-persona";

export const dynamic = "force-dynamic";

/**
 * Panel «Equipo»: qué hace cada comercial e instalador en el mes.
 * Petición de Infinity (2026-11-30). Solo admin y directores.
 */

interface DefCifra {
  clave: ClaveCifra;
  etiqueta: string;
  /** true si subir es malo (retiradas): invierte el color de la flecha. */
  subirEsMalo?: boolean;
  euros?: ClaveCifra;
}

const CIFRAS_COMERCIAL: DefCifra[] = [
  { clave: "leads", etiqueta: "Leads asignados" },
  { clave: "pruebas", etiqueta: "Pruebas instaladas" },
  { clave: "ventas", etiqueta: "Ventas", euros: "ventas_cents" },
  { clave: "retiradas", etiqueta: "Pruebas retiradas", subirEsMalo: true },
];

const CIFRAS_INSTALADOR: DefCifra[] = [
  { clave: "instalaciones", etiqueta: "Instalaciones" },
  { clave: "mantenimientos", etiqueta: "Mantenimientos" },
  { clave: "averias", etiqueta: "Averías resueltas" },
];

const COLORES: Partial<Record<ClaveCifra, string>> = {
  leads: "var(--chart-1)",
  pruebas: "var(--chart-2)",
  ventas: "var(--success)",
  retiradas: "var(--destructive)",
  instalaciones: "var(--primary)",
  mantenimientos: "var(--chart-3)",
  averias: "var(--warning)",
};

const TIPO_PENDIENTE: Record<PendienteEquipo["tipo"], string> = {
  cita: "Cita",
  lead: "Lead",
  prueba: "Prueba",
  instalacion: "Instalación",
  mantenimiento: "Mantenimiento",
  averia: "Avería",
};

function etiquetaMes(clave: string, corto = false): string {
  const [a, m] = clave.split("-").map(Number);
  const d = new Date(Date.UTC(a!, m! - 1, 15));
  const txt = d.toLocaleDateString("es-ES", {
    month: corto ? "short" : "long",
    year: corto ? undefined : "numeric",
    timeZone: "UTC",
  });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function euros(cents: number): string {
  return (cents / 100).toLocaleString("es-ES", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
}

function fechaCorta(iso: string | null): string {
  if (!iso) return "sin fecha";
  return new Date(iso).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Madrid",
  });
}

function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

function Variacion({ actual, anterior, subirEsMalo }: { actual: number; anterior: number; subirEsMalo?: boolean }) {
  const dif = actual - anterior;
  if (dif === 0) {
    return <span className="text-xs text-muted-foreground">= mes anterior</span>;
  }
  const bueno = subirEsMalo ? dif < 0 : dif > 0;
  const Icono = dif > 0 ? TrendingUp : TrendingDown;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-semibold ${bueno ? "text-success" : "text-destructive"}`}
      aria-label={`${dif > 0 ? "Sube" : "Baja"} ${Math.abs(dif)} respecto al mes anterior`}
    >
      <Icono className="h-3.5 w-3.5" aria-hidden="true" />
      {dif > 0 ? "+" : "−"}
      {Math.abs(dif)}
    </span>
  );
}

function Cifra({
  def,
  persona,
  mes,
  mesAnterior,
}: {
  def: DefCifra;
  persona: PersonaEquipo;
  mes: string;
  mesAnterior: string;
}) {
  const actual = persona.porMes[mes]?.[def.clave] ?? 0;
  const anterior = persona.porMes[mesAnterior]?.[def.clave] ?? 0;
  const importe = def.euros ? (persona.porMes[mes]?.[def.euros] ?? 0) : null;
  return (
    <div className="min-w-0 rounded-xl bg-muted/40 p-2.5">
      <div className="truncate text-xs text-muted-foreground">{def.etiqueta}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-extrabold tabular-nums">{actual}</span>
        <Variacion actual={actual} anterior={anterior} subirEsMalo={def.subirEsMalo} />
      </div>
      {importe !== null && importe > 0 && (
        <div className="truncate text-xs font-semibold tabular-nums text-success">{euros(importe)}</div>
      )}
    </div>
  );
}

function Cabecera({ persona }: { persona: PersonaEquipo }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary"
        aria-hidden="true"
      >
        {iniciales(persona.nombre)}
      </div>
      <div className="min-w-0">
        <div className="truncate font-bold">{persona.nombre}</div>
        <div className="flex flex-wrap gap-1">
          {persona.perfiles.map((p) => (
            <Badge key={p} variant={p === "comercial" ? "default" : "secondary"}>
              {p === "comercial" ? "Comercial" : "Instalador"}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  );
}

function BloquesCifras({
  persona,
  mes,
  mesAnterior,
}: {
  persona: PersonaEquipo;
  mes: string;
  mesAnterior: string;
}) {
  const defs = [
    ...(persona.perfiles.includes("comercial") ? CIFRAS_COMERCIAL : []),
    ...(persona.perfiles.includes("instalador") ? CIFRAS_INSTALADOR : []),
  ];
  return (
    <div className="grid grid-cols-2 gap-2">
      {defs.map((d) => (
        <Cifra key={d.clave} def={d} persona={persona} mes={mes} mesAnterior={mesAnterior} />
      ))}
    </div>
  );
}

function LineaEstado({ persona }: { persona: PersonaEquipo }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {persona.perfiles.includes("comercial") && (
        <span>
          <span className="font-bold tabular-nums">{persona.leadsAbiertos}</span>{" "}
          <span className="text-muted-foreground">leads abiertos</span>
        </span>
      )}
      <span className="inline-flex items-center gap-1">
        <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className={`font-bold tabular-nums ${persona.pendientes > 0 ? "text-warning" : ""}`}>
          {persona.pendientes}
        </span>{" "}
        <span className="text-muted-foreground">pendientes</span>
      </span>
    </div>
  );
}

/** Ventas que no van a un comercial: Oficina, admins y las que no tienen vendedor. */
function BloqueOficina({ resumen }: { resumen: ResumenOficina }) {
  const { oficina, admins, sinVendedor } = resumen;
  const hayVentas = oficina.ventas > 0 || admins.ventas > 0;
  if (!hayVentas && sinVendedor.length === 0) return null;
  const n = sinVendedor.length;
  return (
    <div className="space-y-3">
      {n > 0 && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="font-semibold text-destructive">
            {n === 1 ? "1 venta sin vendedor" : `${n} ventas sin vendedor`}: asígnalas a un comercial, a un admin
            o a Oficina.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {sinVendedor.map((c) => (
              <Link
                key={c.contractId}
                href={`/contratos/${c.contractId}` as never}
                className="inline-flex min-h-9 items-center rounded-lg border bg-background px-3 text-xs font-semibold hover:bg-muted"
              >
                {c.referencia ?? "Contrato"}
              </Link>
            ))}
          </div>
        </div>
      )}
      {hayVentas && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Oficina y administración</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-muted/40 p-3">
              <div className="text-xs font-semibold text-muted-foreground">Oficina</div>
              <div className="text-2xl font-extrabold tabular-nums">{oficina.ventas}</div>
              <div className="text-xs tabular-nums text-muted-foreground">{euros(oficina.cents)}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-3">
              <div className="text-xs font-semibold text-muted-foreground">Admins</div>
              <div className="text-2xl font-extrabold tabular-nums">{admins.ventas}</div>
              <div className="text-xs tabular-nums text-muted-foreground">{euros(admins.cents)}</div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default async function EquipoPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string; persona?: string }>;
}) {
  const session = await requireSession();
  if (!puedeVerEquipo(session)) redirect("/dashboard");

  const sp = await searchParams;
  const mes = normalizarMes(sp.mes);
  const personaPedida = sp.persona && /^[0-9a-f-]{36}$/i.test(sp.persona) ? sp.persona : null;

  const [panel, resumenOficina] = await Promise.all([
    leerPanelEquipo(session, mes, personaPedida),
    // Si el resumen de Oficina falla, el resto del panel se ve igual y se
    // avisa en su sitio (antes tumbaba la página entera).
    personaPedida
      ? Promise.resolve(null)
      : leerResumenOficina(session, mes).catch((e) => {
          console.error("[equipo] resumen oficina:", e instanceof Error ? e.message : e);
          return "error" as const;
        }),
  ]);
  const detalle = personaPedida ? (panel.personas.find((p) => p.userId === personaPedida) ?? null) : null;

  // Últimos 12 meses para el selector.
  const mesActual = normalizarMes(null);
  const opcionesMes = Array.from({ length: 12 }, (_, i) => {
    const clave = sumarMeses(mesActual, -i);
    return { clave, etiqueta: etiquetaMes(clave) };
  });

  const hrefMes = `/equipo?mes=${mes}`;

  return (
    <div className="min-w-0 space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-extrabold">Equipo</h1>
        <p className="text-sm text-muted-foreground">
          Lo que ha hecho cada comercial e instalador en {etiquetaMes(mes).toLowerCase()}, comparado con el mes
          anterior.
        </p>
      </header>

      <FiltrosEquipo
        mes={mes}
        meses={opcionesMes}
        persona={detalle ? detalle.userId : null}
        personas={panel.personas.map((p) => ({ userId: p.userId, nombre: p.nombre }))}
      />

      {!detalle && resumenOficina === "error" && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          No se pudo cargar el resumen de Oficina y administración. Recarga la página.
        </p>
      )}
      {!detalle && resumenOficina && resumenOficina !== "error" && (
        <BloqueOficina resumen={resumenOficina} />
      )}

      {panel.personas.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No hay comerciales ni instaladores que puedas ver. Si eres director, pide al administrador que te asigne
            tu equipo.
          </CardContent>
        </Card>
      ) : detalle ? (
        <div className="space-y-4">
          <Link
            href={hrefMes as never}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Todo el equipo
          </Link>

          <Card>
            <CardHeader className="space-y-3">
              <Cabecera persona={detalle} />
              <LineaEstado persona={detalle} />
            </CardHeader>
            <CardContent>
              <BloquesCifras persona={detalle} mes={panel.mes} mesAnterior={panel.mesAnterior} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Últimos 6 meses</CardTitle>
            </CardHeader>
            <CardContent>
              <GraficaPersona
                datos={panel.meses.map((k) => {
                  const fila: Record<string, string | number> = { mes: etiquetaMes(k, true) };
                  const c = detalle.porMes[k];
                  for (const def of [...CIFRAS_COMERCIAL, ...CIFRAS_INSTALADOR]) {
                    fila[def.clave] = c?.[def.clave] ?? 0;
                  }
                  return fila;
                })}
                series={[
                  ...(detalle.perfiles.includes("comercial") ? CIFRAS_COMERCIAL : []),
                  ...(detalle.perfiles.includes("instalador") ? CIFRAS_INSTALADOR : []),
                ].map<SerieGrafica>((d) => ({
                  clave: d.clave,
                  etiqueta: d.etiqueta,
                  color: COLORES[d.clave] ?? "var(--primary)",
                }))}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Pendiente ahora ({detalle.listaPendientes.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {detalle.listaPendientes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tiene nada pendiente.</p>
              ) : (
                <ul className="divide-y">
                  {detalle.listaPendientes.map((p, i) => (
                    <li key={`${p.href}-${i}`}>
                      <Link
                        href={p.href as never}
                        className="flex min-h-12 items-center gap-3 py-2 hover:bg-muted/40"
                      >
                        <Badge variant={p.vencido ? "destructive" : "secondary"} className="shrink-0">
                          {TIPO_PENDIENTE[p.tipo]}
                        </Badge>
                        <span className="min-w-0 flex-1 truncate text-sm">{p.texto}</span>
                        <span
                          className={`shrink-0 text-xs tabular-nums ${p.vencido ? "font-semibold text-destructive" : "text-muted-foreground"}`}
                        >
                          {p.vencido ? "Vencido · " : ""}
                          {fechaCorta(p.fecha)}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {panel.personas.map((p) => (
            <Link
              key={p.userId}
              href={`${hrefMes}&persona=${p.userId}` as never}
              className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card className="h-full transition-colors hover:border-primary/40">
                <CardHeader className="space-y-3 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <Cabecera persona={p} />
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </div>
                  <LineaEstado persona={p} />
                </CardHeader>
                <CardContent>
                  <BloquesCifras persona={p} mes={panel.mes} mesAnterior={panel.mesAnterior} />
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
