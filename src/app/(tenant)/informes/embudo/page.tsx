import { notFound } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { BackButton } from "@/shared/components/back-button";
import { alcanceEmbudo, leerEmbudo } from "@/modules/embudo/datos";
import { filasOrdenadas, normalizarPeriodo } from "@/modules/embudo/logica";
import { EmbudoPrincipal, FiltroPeriodo, TablaEmbudo } from "@/modules/embudo/embudo-ui";

export const dynamic = "force-dynamic";

/**
 * Embudo de ventas (E1, 2026-12-04): lead → prueba → propuesta → contrato, por
 * origen y por comercial. Admin ve la empresa; el director comercial, su
 * equipo (él y sus comerciales en team_assignments); el comercial, sus leads.
 */
export default async function EmbudoPage({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string; hasta?: string }>;
}) {
  const session = await requireSession();
  const alcance = alcanceEmbudo(session);
  if (!alcance || !session.company_id) notFound();

  const ahora = new Date();
  const periodo = normalizarPeriodo(await searchParams, ahora);
  const { resultado, nombreOrigen, nombreComercial } = await leerEmbudo(session.company_id, alcance, periodo);
  const fmt = (f: string) =>
    new Date(`${f}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Embudo de ventas</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {alcance.tipo === "propio"
              ? "Tus leads"
              : alcance.tipo === "equipo"
                ? "Leads de tu equipo"
                : "Leads de la empresa"}{" "}
            creados del {fmt(periodo.desde)} al{" "}
            {fmt(periodo.hasta)}, y hasta dónde han llegado (aunque sea después).
          </p>
        </div>
        <BackButton href="/dashboard" />
      </div>

      <FiltroPeriodo periodo={periodo} ahora={ahora} basePath="/informes/embudo" />

      <EmbudoPrincipal etapas={resultado.total} />

      <TablaEmbudo
        titulo="Por origen"
        cabecera="Origen"
        filas={filasOrdenadas(resultado.porOrigen, (k) => nombreOrigen.get(k) ?? "Otro")}
      />

      {alcance.tipo !== "propio" && (
        <TablaEmbudo
          titulo="Por comercial"
          cabecera="Comercial"
          filas={filasOrdenadas(resultado.porComercial, (k) =>
            k ? (nombreComercial.get(k) ?? "Usuario eliminado") : "Sin asignar",
          ).map((f) => ({ ...f, clave: f.clave ?? "sin-asignar" }))}
        />
      )}

      <p className="text-xs text-muted-foreground">
        Comercial = quien lleva el lead ahora. «Se la queda» = prueba gratuita aceptada. «Cliente» = lead
        convertido en cliente; «Contrato» = contrato firmado en el CRM.
      </p>
    </div>
  );
}
