import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { esUuid } from "@/modules/leads/origen-valor";
import { exigirParte } from "@/modules/parte/guardia";
import { leerDatosMant } from "@/modules/parte/datos-mant-servidor";
import { mantSeAbre } from "@/modules/parte/mantenimiento";
import { MantPantalla } from "@/modules/parte/mant-pantalla";

export const dynamic = "force-dynamic";

/**
 * Parte nuevo de MANTENIMIENTO (fase 10 de docs/DISENO_INSTALACIONES_MOVIL.md).
 * Llaves: «Visión apps = AS» y `extra.parte_tecnico = true`; sin ellas, a la
 * ficha clásica. Solo se trabaja en los estados en que la ficha clásica deja
 * hacerlo (`scheduled` → Iniciar, `in_progress` → cierre); el resto va a la
 * ficha. Uno cerrado enseña el acuse si se llega con `?acuse=1`.
 */
export default async function ParteMantenimientoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paso?: string; acuse?: string }>;
}) {
  const { id } = await params;
  const { paso, acuse } = await searchParams;
  if (!esUuid(id)) notFound();
  const clasica = `/mantenimientos/${id}`;
  const session = await exigirParte(clasica);

  const datos = await leerDatosMant(id, session);
  if (!datos) notFound();

  if (acuse === "1" && datos.status === "completed") {
    const { leerAcuseMant } = await import("@/modules/parte/acuse-mant-servidor");
    const { AcuseMantPantalla } = await import("@/modules/parte/acuse-mant");
    const a = await leerAcuseMant(datos);
    if (a) return <AcuseMantPantalla acuse={a} clasicoHref={clasica} />;
  }

  if (!mantSeAbre(datos.status)) redirect(clasica as never);

  return (
    <Suspense fallback={null}>
      <MantPantalla datos={datos} clasicoHref={clasica} salirHref="/mi-dia" pasoEnUrl={!!paso} />
    </Suspense>
  );
}
