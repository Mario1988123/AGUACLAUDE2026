import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { esUuid } from "@/modules/leads/origen-valor";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { exigirParte } from "@/modules/parte/guardia";
import { leerDatosParte } from "@/modules/parte/datos-servidor";
import { leerAcuse } from "@/modules/parte/acuse-servidor";
import { estadoDesdeDatos, pasoDeParte } from "@/modules/parte/estado";
import { PartePantalla } from "@/modules/parte/parte-pantalla";
import { AcusePantalla } from "@/modules/parte/acuse";

export const dynamic = "force-dynamic";

/**
 * Parte nuevo del técnico (docs/DISENO_INSTALACIONES_MOVIL.md, fases 1–11).
 * Llaves: «Visión apps = AS» y `extra.parte_tecnico = true`; sin ellas, al
 * parte clásico. Instalación normal (fases 1–7), retirada (fase 9) y prueba
 * gratuita (fase 11); cerradas, canceladas y el resto de tipos van a la
 * ficha clásica. Una cerrada enseña el acuse si se llega con `?acuse=1`
 * (justo después de cerrar).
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

  const datos = await leerDatosParte(id, session);
  if (!datos) notFound();

  // --- Retirada (fase 9) -----------------------------------------------------
  if (datos.kind === "uninstall") {
    if (acuse === "1" && datos.status === "completed") {
      const { leerAcuseRetirada } = await import("@/modules/parte/acuse-otros-servidor");
      const { AcuseRetiradaPantalla } = await import("@/modules/parte/acuse-otros");
      const { leerDatosRetirada } = await import("@/modules/parte/datos-otros-servidor");
      const r = await leerAcuseRetirada((await leerDatosRetirada(datos)).base);
      if (r) return <AcuseRetiradaPantalla acuse={r} clasicoHref={clasica} />;
    }
    // Como el clásico: sin agendar se abre (el paso 1 dice que falta fecha);
    // pausada o parada por incidencia, al clásico.
    if (!["scheduled", "unscheduled", "in_progress"].includes(datos.status)) redirect(clasica as never);
    const { leerDatosRetirada } = await import("@/modules/parte/datos-otros-servidor");
    const { RetiradaPantalla } = await import("@/modules/parte/retirada-pantalla");
    return (
      <Suspense fallback={null}>
        <RetiradaPantalla
          datos={await leerDatosRetirada(datos)}
          clasicoHref={clasica}
          salirHref="/mi-dia"
          ahora={Date.now()}
          pasoEnUrl={!!paso}
        />
      </Suspense>
    );
  }

  // --- Prueba gratuita (fase 11) ---------------------------------------------
  if (datos.kind === "free_trial") {
    if (!datos.freeTrialId) redirect(clasica as never);
    const fichaPrueba = `/pruebas-gratuitas/${datos.freeTrialId}`;
    // Misma regla que la ficha de la prueba (D1): el técnico puro solo abre
    // las suyas.
    if (esSoloTecnico(session)) {
      const { tecnicoTienePrueba } = await import("@/modules/free-trials/acceso-tecnico");
      if (!session.company_id || !(await tecnicoTienePrueba(session.company_id, session.user_id, datos.freeTrialId))) {
        notFound();
      }
    }
    const { leerDatosPrueba } = await import("@/modules/parte/datos-otros-servidor");
    const prueba = await leerDatosPrueba(datos, session);
    if (!prueba) redirect(clasica as never);
    if (acuse === "1" && datos.status === "completed") {
      const { leerAcusePrueba } = await import("@/modules/parte/acuse-otros-servidor");
      const { AcusePruebaPantalla } = await import("@/modules/parte/acuse-otros");
      const a = await leerAcusePrueba(datos, prueba.base.cliente.nombre);
      if (a) return <AcusePruebaPantalla acuse={a} clasicoHref={fichaPrueba} />;
    }
    // Solo se instala una prueba sin instalar (como el diálogo clásico).
    if (datos.status === "completed" || datos.status === "cancelled" || !["draft", "scheduled"].includes(prueba.estado)) {
      redirect(fichaPrueba as never);
    }
    const { PruebaPantalla } = await import("@/modules/parte/prueba-pantalla");
    return (
      <Suspense fallback={null}>
        <PruebaPantalla datos={prueba} clasicoHref={fichaPrueba} salirHref="/mi-dia" pasoEnUrl={!!paso} />
      </Suspense>
    );
  }

  // --- Instalación normal (fases 1–7) -----------------------------------------
  if (acuse === "1") {
    const datosAcuse = await leerAcuse(id, session, datos);
    if (datosAcuse) return <AcusePantalla acuse={datosAcuse} clasicoHref={clasica} />;
  }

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
