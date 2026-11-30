import { getLeadsConfig } from "@/modules/config/leads/actions";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { LeadsConfigForm } from "@/modules/config/leads/form";
import { BackButton } from "@/shared/components/back-button";
import { requireSession } from "@/shared/lib/auth/session";
import { listarOrigenesPropios } from "@/modules/leads/origenes-actions";
import { GestionOrigenes } from "@/modules/leads/gestion-origenes";

export const dynamic = "force-dynamic";

export default async function ConfiguracionLeadsPage() {
  const [config, session, origenes] = await Promise.all([
    getLeadsConfig(),
    requireSession(),
    listarOrigenesPropios({ incluirInactivos: true }),
  ]);
  const esAdmin = session.is_superadmin || session.roles.includes("company_admin");
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Configuración · Leads</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Reglas operativas del módulo Leads.
          </p>
        </div>
        <BackButton href="/configuracion" />
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Aviso de leads sin actividad</CardTitle>
        </CardHeader>
        <CardContent>
          <LeadsConfigForm initial={config} />
        </CardContent>
      </Card>

      {esAdmin && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>Orígenes de lead de tu empresa</CardTitle>
            <p className="text-sm text-muted-foreground">
              Añade los tuyos (por ejemplo, Carrefour) para saber de dónde viene cada lead.
            </p>
          </CardHeader>
          <CardContent>
            <GestionOrigenes origenes={origenes} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
