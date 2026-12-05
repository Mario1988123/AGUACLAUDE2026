import Link from "next/link";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { puedeConfirmarAlta } from "@/modules/firma-remota/alta";
import { altaRemotaActiva } from "@/modules/firma-remota/alta-servidor";
import { listarAltasPorConfirmar } from "@/modules/firma-remota/alta-lecturas-servidor";
import { BandejaAltas } from "@/modules/firma-remota/bandeja-altas";

export const dynamic = "force-dynamic";

/**
 * «Altas por confirmar» (fase 6): admin y director comercial revisan los
 * datos, las evidencias y los avisos de cada alta firmada a distancia y la
 * confirman (entonces se lanzan stock, instalación, cartera y puntos) o la
 * rechazan. El comercial no confirma (P8).
 */
export default async function AltasPorConfirmarPage() {
  const session = await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const activa = await altaRemotaActiva(admin, session.company_id);
  if (!activa || !puedeConfirmarAlta(session)) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <h1 className="text-lg font-bold">Altas por confirmar</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {activa
            ? "Solo administración o dirección comercial confirman las altas a distancia."
            : "Tu empresa no tiene activado el módulo «Alta a distancia»."}
        </p>
        <Link href="/dashboard" className="mt-4 inline-block text-sm font-semibold underline">
          Volver
        </Link>
      </div>
    );
  }
  const altas = await listarAltasPorConfirmar(admin, session);
  return <BandejaAltas altas={altas} />;
}
