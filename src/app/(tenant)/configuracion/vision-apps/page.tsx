import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { BackButton } from "@/shared/components/back-button";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { visionAppsDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { VisionAppsSelector } from "@/modules/asistente/vision-apps-selector";

export const dynamic = "force-dynamic";

export default async function ConfigVisionAppsPage() {
  const session = await requireSession();
  if (!session.is_superadmin && !session.roles.includes("company_admin")) {
    redirect("/dashboard");
  }
  const vision = await visionAppsDeEmpresa(createAdminClient(), session.company_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Visión apps</h1>
          <p className="text-sm text-muted-foreground">
            Cómo trabaja el equipo desde la tablet y el móvil. Vale para toda la
            empresa y se puede cambiar en cualquier momento: no se pierde nada de
            lo guardado.
          </p>
        </div>
        <BackButton href="/configuracion" />
      </div>
      {session.company_id ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Elige la visión</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <VisionAppsSelector inicial={vision} />
            <p className="text-xs text-muted-foreground">
              El asistente AS se está construyendo por fases. Mientras tanto,
              elegir AS todavía no cambia ninguna pantalla.
            </p>
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">
          Entra en una empresa para cambiar este ajuste.
        </p>
      )}
    </div>
  );
}
