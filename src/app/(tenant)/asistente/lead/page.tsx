import { exigirAsistente } from "@/modules/asistente/guardia";
import { LeadCortoPantalla } from "@/modules/asistente/lead-corto-pantalla";
import { leerResumenLead } from "@/modules/asistente/lead-corto-datos";
import type { ResumenLead } from "@/modules/asistente/lead-corto";
import { listarOrigenesPropios } from "@/modules/leads/origenes-actions";
import { esUuid } from "@/modules/leads/origen-valor";
import { createClient } from "@/shared/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Asistente AS: lead corto (fase 3). Sin «Visión apps = AS» → /leads/nuevo.
 * Con ?lead_id=<id> abre ese lead ya creado, listo para «Pasar a cliente».
 */
export default async function AsistenteLeadPage({
  searchParams,
}: {
  searchParams: Promise<{ lead_id?: string }>;
}) {
  const session = await exigirAsistente("/leads/nuevo");
  const { lead_id } = await searchParams;

  let leadInicial: ResumenLead | null = null;
  let leadNoEncontrado = false;
  if (lead_id) {
    leadInicial =
      esUuid(lead_id) && session.company_id
        ? await leerResumenLead(await createClient(), session.company_id, lead_id)
        : null;
    leadNoEncontrado = !leadInicial;
  }

  // También con lead abierto: «Crear otro lead» vuelve al formulario.
  const origenesPropios = await listarOrigenesPropios();
  // Mismo criterio que createLeadAction: nivel 3 se queda el lead.
  const seAsignaATi =
    session.roles.includes("sales_rep") || session.roles.includes("telemarketer");

  return (
    <LeadCortoPantalla
      origenesPropios={origenesPropios}
      leadInicial={leadInicial}
      leadNoEncontrado={leadNoEncontrado}
      seAsignaATi={seAsignaATi}
      salirHref="/leads"
    />
  );
}
