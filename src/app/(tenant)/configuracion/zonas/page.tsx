import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { puedeAsignarTecnicoMant } from "@/shared/lib/auth/role-scope";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { BackButton } from "@/shared/components/back-button";
import {
  listServiceZones,
  getSchedulingSettings,
} from "@/modules/scheduling/zones-actions";
import { ZonesManager } from "@/modules/scheduling/zones-manager";
import { listInstallers } from "@/modules/agenda/actions";
import { leerZonas } from "@/modules/rutas-mantenimiento/datos";
import { leerAjustesRutas } from "@/modules/rutas-mantenimiento/propuesta-datos";
import { AjustesRutas } from "@/modules/rutas-mantenimiento/ajustes-rutas-client";

export const dynamic = "force-dynamic";

const ALLOWED = ["company_admin", "technical_director", "commercial_director"];

export default async function ZonasPage() {
  const session = await requireSession();
  const allowed =
    session.is_superadmin || session.roles.some((r) => ALLOWED.includes(r));
  if (!allowed) redirect("/configuracion");

  const [zones, settings] = await Promise.all([
    listServiceZones().catch(() => []),
    getSchedulingSettings().catch(() => ({
      jobs_per_slot: 2,
      offer_weeks: 4,
      radius_km: 15,
    })),
  ]);

  // Ajustes de las rutas de mantenimiento (fase 2): solo quien puede asignar técnico.
  let rutas: React.ComponentProps<typeof AjustesRutas> | null = null;
  if (session.company_id && puedeAsignarTecnicoMant(session)) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const admin = createAdminClient() as any;
      const [ajustes, zonasRuta, instaladores] = await Promise.all([
        leerAjustesRutas(admin, session.company_id),
        leerZonas(admin, session.company_id),
        listInstallers().catch(() => []),
      ]);
      rutas = {
        params: ajustes.params,
        conColumnas: ajustes.conColumnas,
        instaladores,
        zonas: zonasRuta
          .map((z) => ({ id: z.id, name: z.name, tecnicoId: z.technician_user_id ?? null }))
          .sort((a, b) => a.name.localeCompare(b.name, "es")),
      };
    } catch (e) {
      console.error("[configuracion/zonas] ajustes de rutas:", e);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Zonas y rutas</h1>
          <p className="text-sm text-muted-foreground">
            Define las zonas de servicio y los límites de la agenda. El sistema
            los usa para ofrecer al cliente solo fechas viables cuando pide
            cambiar su cita.
          </p>
        </div>
        <BackButton href="/configuracion" />
      </div>
      <ZonesManager initialZones={zones} initialSettings={settings} />
      {rutas && <AjustesRutas {...rutas} />}
    </div>
  );
}
