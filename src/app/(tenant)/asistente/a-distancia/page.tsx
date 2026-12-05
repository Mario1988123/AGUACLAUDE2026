import Link from "next/link";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { puedeEnviarAlta } from "@/modules/firma-remota/alta";
import { altaRemotaActiva } from "@/modules/firma-remota/alta-servidor";
import { leerDatosEnvioPrueba, listarEnviosAlta } from "@/modules/firma-remota/alta-lecturas-servidor";
import { puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import { leerCatalogoTarifas } from "@/modules/asistente/paso-tarifas-servidor";
import { getDefaultProposalValidityDays } from "@/modules/config/proposals/actions";
import { EnvioDistancia } from "@/modules/firma-remota/envio-distancia";

export const dynamic = "force-dynamic";

/**
 * Alta a distancia (fase 4 de docs/DISENO_FIRMA_REMOTA.md): el comercial
 * manda un enlace a un correo y sigue sus envíos. Detrás del módulo
 * `firma_remota_alta` (apagado por defecto).
 */
export default async function AltaADistanciaPage({
  searchParams,
}: {
  searchParams: Promise<{ ver?: string }>;
}) {
  const session = await requireSession();
  const { ver } = await searchParams;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const activa = await altaRemotaActiva(admin, session.company_id);
  if (!activa || !puedeEnviarAlta(session)) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <h1 className="text-lg font-bold">Alta a distancia no disponible</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {activa
            ? "Tu usuario no puede enviar altas a distancia."
            : "Tu empresa no tiene activado el módulo «Alta a distancia» (Configuración › Módulos)."}
        </p>
        <Link href="/dashboard" className="mt-4 inline-block text-sm font-semibold underline">
          Volver
        </Link>
      </div>
    );
  }
  const db = await createClient();
  const [productos, diasValidez, envios, prueba] = await Promise.all([
    leerCatalogoTarifas(db, session.company_id!),
    getDefaultProposalValidityDays().catch(() => 15),
    listarEnviosAlta(admin, session),
    // Prueba gratuita a distancia (Mario 2026-12-05): si no se puede leer, solo alquiler.
    leerDatosEnvioPrueba(admin, session.company_id!).catch(() => null),
  ]);
  return (
    <EnvioDistancia
      productos={productos}
      diasValidez={diasValidez}
      envios={envios}
      verInicial={ver === "envios" ? "envios" : "nuevo"}
      prueba={prueba}
      puedeAgendarPrueba={puedeAgendarPrueba(session)}
    />
  );
}
