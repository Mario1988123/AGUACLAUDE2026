import { Suspense } from "react";
import { redirect } from "next/navigation";
import { exigirAsistente } from "@/modules/asistente/guardia";
import { AltaAsistente } from "@/modules/asistente/alta-asistente";
import { leerClientePaso1, leerContextoCliente } from "@/modules/asistente/paso-datos-servidor";
import type { ClientePaso1, ContextoCliente } from "@/modules/asistente/paso-datos";
import { datosRecorridoCliente } from "@/modules/asistente/recorrido-datos";
import { leerDatosPaso2, type DatosPaso2 } from "@/modules/asistente/paso-tarifas-servidor";
import { leerDatosPaso3, type DatosPaso3 } from "@/modules/asistente/paso-pago-servidor";
import { leerDatosPaso4, type DatosPaso4 } from "@/modules/asistente/paso-firma-servidor";
import { leerDatosPaso5, type DatosPaso5 } from "@/modules/asistente/paso-cobro-servidor";
import { desdeVentaNueva, numeroDePaso, pasoDeRecorrido } from "@/modules/asistente/recorrido";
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
 * - En `paso=2` se cargan además el catálogo con precios y la propuesta del
 *   recorrido (fase 6).
 * - En `paso=3` se cargan la cuenta bancaria del cliente y el plan de la
 *   propuesta, que decide si el IBAN es obligatorio (fase 7).
 * - En `paso=4` se cargan el resumen (propuesta, cuenta, cliente), el
 *   contrato si ya se generó y sus firmas (fase 8).
 * - En `paso=5` se cargan el contrato firmado del recorrido y sus pagos
 *   iniciales (fase 9); sin nada por decidir, «Venta terminada».
 */
export default async function AsistenteAltaPage({
  searchParams,
}: {
  searchParams: Promise<{ customer_id?: string; paso?: string; nueva?: string }>;
}) {
  const session = await exigirAsistente("/clientes/nuevo");
  const { customer_id, paso, nueva } = await searchParams;
  // «Venta nueva» (M2): `nueva=1` lo pone la entrada desde «Nuevo contrato»;
  // el servidor lo cambia por su hora (con 2 s de margen) y desde ahí el
  // recorrido solo cuenta lo de esta venta. Con la hora ya puesta, se respeta.
  const desde = desdeVentaNueva(nueva);
  if (customer_id && nueva === "1") {
    const sello = new Date(Date.now() - 2000).toISOString();
    const q = new URLSearchParams({ customer_id, nueva: sello });
    if (paso) q.set("paso", paso);
    redirect(`/asistente/alta?${q.toString()}` as never);
  }
  const conNueva = desde ? `&nueva=${encodeURIComponent(desde)}` : "";

  let cliente: ClientePaso1 | null = null;
  let contexto: ContextoCliente | null = null;
  let tarifas: DatosPaso2 | null = null;
  let pago: DatosPaso3 | null = null;
  let firma: DatosPaso4 | null = null;
  let cobro: DatosPaso5 | null = null;
  let noEncontrado = false;
  if (customer_id) {
    if (!esUuid(customer_id) || !session.company_id) {
      noEncontrado = true;
    } else {
      const db = await createClient();
      cliente = await leerClientePaso1(db, session.company_id, customer_id).catch(() => null);
      noEncontrado = !cliente;
      if (cliente) {
        // Fase 14 (B.3.5): «Añadir otra dirección de entrega» solo con el interruptor.
        const { multiDireccionDeEmpresa } = await import("@/modules/asistente/ajustes-servidor");
        cliente = { ...cliente, multiDireccion: await multiDireccionDeEmpresa(createAdminClient(), session.company_id) };
        if (!paso) {
          const datos = await datosRecorridoCliente(customer_id, db, desde).catch(() => null);
          const n = datos ? numeroDePaso(pasoDeRecorrido(datos)) : 1;
          redirect(`/asistente/alta?customer_id=${customer_id}&paso=${n}${conNueva}` as never);
        }
        contexto = await leerContextoCliente(db, createAdminClient(), session.company_id, customer_id).catch(
          () => null,
        );
        // Paso 2 «Tarifas»: catálogo con precios y propuesta del recorrido.
        if (paso === "2") {
          tarifas = await leerDatosPaso2(db, session.company_id, customer_id, desde).catch((e) => {
            console.error("[asistente] paso 2:", e);
            return null;
          });
        }
        // Paso 3 «Datos de pago»: cuenta del cliente y plan de la propuesta.
        if (paso === "3") {
          pago = await leerDatosPaso3(db, session.company_id, customer_id, desde).catch((e) => {
            console.error("[asistente] paso 3:", e);
            return null;
          });
        }
        // Paso 4 «Resumen y firma»: propuesta, contrato (si ya existe) y firmas.
        if (paso === "4") {
          firma = await leerDatosPaso4(db, createAdminClient(), session, cliente, desde).catch((e) => {
            console.error("[asistente] paso 4:", e);
            return null;
          });
        }
        // Paso 5 «Pago inicial»: contrato firmado del recorrido y sus pagos iniciales.
        if (paso === "5") {
          cobro = await leerDatosPaso5(db, session.company_id, customer_id, desde).catch((e) => {
            console.error("[asistente] paso 5:", e);
            return null;
          });
        }
      }
    }
  }

  // Alta a distancia (fase 4 de la firma a distancia): solo con el módulo.
  let distanciaHref: string | null = null;
  if (!customer_id) {
    const { altaRemotaActiva } = await import("@/modules/firma-remota/alta-servidor");
    const { puedeEnviarAlta } = await import("@/modules/firma-remota/alta");
    if (puedeEnviarAlta(session) && (await altaRemotaActiva(createAdminClient(), session.company_id))) {
      distanciaHref = "/asistente/a-distancia";
    }
  }

  return (
    <Suspense fallback={null}>
      <AltaAsistente
        distanciaHref={distanciaHref}
        salirHref={cliente ? `/clientes/${cliente.id}` : "/clientes"}
        cliente={cliente}
        contexto={contexto}
        tarifas={tarifas}
        pago={pago}
        firma={firma}
        cobro={cobro}
        clienteNoEncontrado={noEncontrado}
      />
    </Suspense>
  );
}
