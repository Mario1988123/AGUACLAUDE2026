import { Suspense } from "react";
import { redirect } from "next/navigation";
import { exigirAsistente } from "@/modules/asistente/guardia";
import { AltaAsistente } from "@/modules/asistente/alta-asistente";
import { leerClientePaso1, leerContextoCliente } from "@/modules/asistente/paso-datos-servidor";
import type { ClientePaso1, ContextoCliente } from "@/modules/asistente/paso-datos";
import { datosRecorridoCliente } from "@/modules/asistente/recorrido-datos";
import { numeroDePaso, pasoDeRecorrido } from "@/modules/asistente/recorrido";
import { esUuid } from "@/modules/leads/origen-valor";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Asistente AS: alta de contrato o prueba. Sin «Visión apps = AS» → /clientes/nuevo.
 *
 * - Sin `customer_id`: alta directa de un cliente nuevo (fase 5).
 * - Con `customer_id`: el cliente se lee con la RLS del usuario (si no lo ve,
 *   aviso y enlace a /clientes). Sin `paso` en la URL, salta al paso que
 *   diga el recorrido (se calcula de las filas de siempre, fase 2).
 */
export default async function AsistenteAltaPage({
  searchParams,
}: {
  searchParams: Promise<{ customer_id?: string; paso?: string }>;
}) {
  const session = await exigirAsistente("/clientes/nuevo");
  const { customer_id, paso } = await searchParams;

  let cliente: ClientePaso1 | null = null;
  let contexto: ContextoCliente | null = null;
  let noEncontrado = false;
  if (customer_id) {
    if (!esUuid(customer_id) || !session.company_id) {
      noEncontrado = true;
    } else {
      const db = await createClient();
      cliente = await leerClientePaso1(db, session.company_id, customer_id).catch(() => null);
      noEncontrado = !cliente;
      if (cliente) {
        if (!paso) {
          const datos = await datosRecorridoCliente(customer_id, db).catch(() => null);
          const n = datos ? numeroDePaso(pasoDeRecorrido(datos)) : 1;
          redirect(`/asistente/alta?customer_id=${customer_id}&paso=${n}` as never);
        }
        contexto = await leerContextoCliente(db, createAdminClient(), session.company_id, customer_id).catch(
          () => null,
        );
      }
    }
  }

  return (
    <Suspense fallback={null}>
      <AltaAsistente
        salirHref={cliente ? `/clientes/${cliente.id}` : "/clientes"}
        cliente={cliente}
        contexto={contexto}
        clienteNoEncontrado={noEncontrado}
      />
    </Suspense>
  );
}
