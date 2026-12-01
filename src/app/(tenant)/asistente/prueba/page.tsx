import { Suspense } from "react";
import { exigirAsistente } from "@/modules/asistente/guardia";
import { PruebaAsistente } from "@/modules/asistente/prueba-asistente";
import { leerDatosPrueba, type DatosPrueba } from "@/modules/asistente/paso-prueba-servidor";
import { rutaClasicaPrueba } from "@/modules/asistente/paso-prueba";
import { puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import { esUuid } from "@/modules/leads/origen-valor";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Asistente AS: selector «Prueba» (fase 10). Sin «Visión apps = AS» → la
 * pantalla clásica /pruebas-gratuitas/nueva con el mismo lead o cliente.
 * Admite ?customer_id=… o ?lead_id=… como la clásica (si llegan los dos,
 * manda el cliente, igual que allí).
 */
export default async function AsistentePruebaPage({
  searchParams,
}: {
  searchParams: Promise<{ customer_id?: string; lead_id?: string }>;
}) {
  const { customer_id, lead_id } = await searchParams;
  const dueno = customer_id
    ? { tipo: "customer" as const, id: customer_id }
    : lead_id
      ? { tipo: "lead" as const, id: lead_id }
      : null;
  const session = await exigirAsistente(rutaClasicaPrueba(dueno));

  let datos: DatosPrueba | null = null;
  if (dueno && esUuid(dueno.id) && session.company_id) {
    datos = await leerDatosPrueba(await createClient(), createAdminClient(), session.company_id, dueno).catch((e) => {
      console.error("[asistente] prueba:", e);
      return null;
    });
  }

  const salirHref = !dueno ? "/pruebas-gratuitas" : dueno.tipo === "customer" ? `/clientes/${dueno.id}` : `/leads/${dueno.id}`;

  return (
    <Suspense fallback={null}>
      <PruebaAsistente
        datos={datos}
        // Fecha e instalador no salen en el asistente; esto solo decide si
        // los días para instalar son obligatorios (regla del clásico).
        puedeAgendar={puedeAgendarPrueba(session)}
        salirHref={salirHref}
      />
    </Suspense>
  );
}
