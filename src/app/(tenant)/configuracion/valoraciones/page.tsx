import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { BackButton } from "@/shared/components/back-button";
import { getConfigValoracion } from "@/modules/valoraciones/config-actions";
import { ConfigValoracionForm } from "@/modules/valoraciones/config-form";

export const dynamic = "force-dynamic";

export default async function ConfiguracionValoracionesPage() {
  const session = await requireSession();
  if (!session.is_superadmin && !session.roles.includes("company_admin")) redirect("/configuracion");
  const config = await getConfigValoracion();
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Configuración · Valoraciones</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Valoración del servicio, reseña de Google y recomendación de amigos.
          </p>
        </div>
        <BackButton href="/configuracion" />
      </div>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Después de cada servicio</CardTitle>
        </CardHeader>
        <CardContent>
          <ConfigValoracionForm inicial={config} />
        </CardContent>
      </Card>
    </div>
  );
}
