import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPinOff } from "lucide-react";
import { requireSession } from "@/shared/lib/auth/session";
import { esNivel12 } from "@/shared/lib/auth/role-scope";
import { BackButton } from "@/shared/components/back-button";
import { Pagination } from "@/shared/components/pagination";
import {
  POR_PAGINA,
  listarDireccionesSinLocalizar,
  normalizarFiltroSinLocalizar,
} from "@/modules/addresses/sin-localizar";

export const dynamic = "force-dynamic";

const FILTROS = [
  { valor: "todas", etiqueta: "Todas" },
  { valor: "no_encontradas", etiqueta: "No encontradas" },
  { valor: "en_cola", etiqueta: "En cola" },
  { valor: "aproximadas", etiqueta: "Aproximadas" },
] as const;

const TONO = {
  no_encontrada: "bg-destructive/10 text-destructive",
  en_cola: "bg-muted text-muted-foreground",
  incompleta: "bg-warning/20 text-warning-foreground",
  aproximada: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
} as const;

/**
 * Direcciones sin localizar (A5, 2026-12-04): las que no tienen coordenadas.
 * Cada noche la cola intenta localizarlas con CartoCiudad; las que no
 * encuentra hay que corregirlas a mano (chincheta en el mapa). Las que solo
 * encuentra por la calle o el pueblo quedan con coordenadas aproximadas y
 * salen aquí marcadas para afinarlas.
 */
export default async function DireccionesSinLocalizarPage({
  searchParams,
}: {
  searchParams: Promise<{ estado?: string; page?: string }>;
}) {
  const session = await requireSession();
  if (!session.company_id || !esNivel12(session)) notFound();
  const sp = await searchParams;
  const filtro = normalizarFiltroSinLocalizar(sp.estado);
  const pagina = Math.max(1, Math.min(1000, Math.floor(Number(sp.page) || 1)));
  const { filas, total, noEncontradas, aproximadas } = await listarDireccionesSinLocalizar(
    session.company_id,
    filtro,
    pagina,
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Direcciones sin localizar</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sin coordenadas no salen en las rutas ni en el mapa. Cada noche se intentan localizar
            solas; las que el mapa no encuentra ({noEncontradas}) hay que corregirlas: abre la ficha
            y pon la chincheta en la casa.
            {aproximadas > 0 &&
              ` Otras ${aproximadas} tienen ubicación aproximada (centro de la calle o del pueblo): ya salen en el mapa y en las rutas, pero conviene afinar la chincheta.`}
          </p>
        </div>
        <BackButton href="/clientes" />
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="Filtrar por estado">
        {FILTROS.map((f) => (
          <Link
            key={f.valor}
            href={(f.valor === "todas" ? "/clientes/direcciones-sin-localizar" : `/clientes/direcciones-sin-localizar?estado=${f.valor}`) as never}
            aria-current={filtro === f.valor ? "page" : undefined}
            className={
              filtro === f.valor
                ? "inline-flex h-10 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
                : "inline-flex h-10 items-center rounded-full border px-4 text-sm font-semibold hover:bg-muted"
            }
          >
            {f.etiqueta}
          </Link>
        ))}
      </nav>

      {filas.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <MapPinOff className="h-6 w-6" aria-hidden />
          No hay direcciones con este filtro.
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{total} direcciones</p>
          <ul className="divide-y rounded-2xl border bg-card">
            {filas.map((f) => (
              <li key={f.id}>
                <Link
                  href={f.href as never}
                  prefetch={false}
                  className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 p-3 hover:bg-muted/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {f.titular}
                      <span className="font-normal text-muted-foreground"> · {f.tipoTitular}</span>
                    </span>
                    <span className="block break-words text-sm text-muted-foreground">{f.texto}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${TONO[f.estado.clave]}`}>
                    {f.estado.texto}
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-primary">Corregir →</span>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination
            basePath="/clientes/direcciones-sin-localizar"
            page={pagina}
            pageSize={POR_PAGINA}
            totalCount={total}
            preserveParams={{ estado: filtro === "todas" ? undefined : filtro }}
            grande
          />
        </>
      )}
      <p className="text-xs text-muted-foreground">Direcciones: CartoCiudad (IGN, CC BY 4.0).</p>
    </div>
  );
}
