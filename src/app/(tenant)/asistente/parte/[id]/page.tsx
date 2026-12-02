import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { esUuid } from "@/modules/leads/origen-valor";
import { exigirParte } from "@/modules/parte/guardia";
import { leerDatosParte } from "@/modules/parte/datos-servidor";
import { leerAcuse } from "@/modules/parte/acuse-servidor";
import { estadoDesdeDatos, pasoDeParte } from "@/modules/parte/estado";
import { PartePantalla } from "@/modules/parte/parte-pantalla";
import { AcusePantalla } from "@/modules/parte/acuse";

export const dynamic = "force-dynamic";

/**
 * Parte nuevo del técnico (docs/DISENO_INSTALACIONES_MOVIL.md, fases 1–7).
 * Llaves: «Visión apps = AS» y `extra.parte_tecnico = true`; sin ellas, al
 * parte clásico. Solo instalaciones normales: retirada, prueba gratuita y
 * canceladas van a la ficha clásica. Una cerrada enseña el acuse si se llega
 * con `?acuse=1` (justo después de cerrar); si no, también a la clásica.
 */
export default async function ParteTecnicoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paso?: string; acuse?: string }>;
}) {
  const { id } = await params;
  const { paso, acuse } = await searchParams;
  if (!esUuid(id)) notFound();
  const clasica = `/instalaciones/${id}`;
  const session = await exigirParte(clasica);

  if (acuse === "1") {
    const datosAcuse = await leerAcuse(id, session);
    if (datosAcuse) return <AcusePantalla acuse={datosAcuse} clasicoHref={clasica} />;
  }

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
