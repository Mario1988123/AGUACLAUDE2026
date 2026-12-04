import type { Metadata } from "next";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { leerValoracionPorToken } from "@/modules/valoraciones/servidor";
import { VistaValorar } from "@/modules/valoraciones/vista-valorar";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Valora el servicio",
  robots: { index: false, follow: false },
};

/**
 * Página PÚBLICA de valoración (B3/B4). La credencial es el token (192 bits);
 * sin token válido no se enseña nada del cliente ni de la empresa.
 */
export default async function ValorarPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v = await leerValoracionPorToken(createAdminClient() as any, token).catch(() => null);
  return <VistaValorar token={token} v={v} />;
}
