import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { esUuid } from "@/modules/leads/origen-valor";
import { exigirParte } from "@/modules/parte/guardia";
import { leerDatosParte } from "@/modules/parte/datos-servidor";
import { estadoDesdeDatos, pasoDeParte } from "@/modules/parte/estado";
import { PartePantalla } from "@/modules/parte/parte-pantalla";

export const dynamic = "force-dynamic";

/**
 * Parte nuevo del técnico (docs/DISENO_INSTALACIONES_MOVIL.md, fases 1–3).
 * Solo por URL hasta la fase 7. Llaves: «Visión apps = AS» y
 * `extra.parte_tecnico = true`; sin ellas, al parte clásico. En esta tanda
 * solo instalaciones normales abiertas: retirada, prueba gratuita, cerradas
 * y canceladas van a la ficha clásica.
 */
export default async function ParteTecnicoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paso?: string }>;
}) {
  const { id } = await params;
  const { paso } = await searchParams;
  if (!esUuid(id)) notFound();
  const clasica = `/instalaciones/${id}`;
  const session = await exigirParte(clasica);

  const datos = await leerDatosParte(id, session);
  if (!datos) notFound();
  if (datos.kind !== "normal" || datos.status === "completed" || datos.status === "cancelled") {
    redirect(clasica as never);
  }

  // Se retoma donde se dejó: sin paso en la URL, el que dice el servidor.
  if (!paso) {
    const { paso: calculado } = pasoDeParte(estadoDesdeDatos(datos));
    redirect(`/asistente/parte/${id}?paso=${calculado}` as never);
  }

  return (
    <Suspense fallback={null}>
      <PartePantalla datos={datos} clasicoHref={clasica} salirHref="/mi-dia" ahora={Date.now()} />
    </Suspense>
  );
}
