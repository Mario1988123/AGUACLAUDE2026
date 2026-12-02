import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { Card, CardContent } from "@/shared/ui/card";
import { leerDomiciliados } from "@/modules/gocardless/domiciliados-servidor";
import { ListasDomiciliados } from "@/modules/gocardless/domiciliados-listas";

export const dynamic = "force-dynamic";

/**
 * Domiciliados por cobrar (fase A3 del plan de domiciliación). [decide] Va
 * dentro de /configuracion/gocardless porque solo existe con GoCardless y la
 * usan los mismos que pueden cobrar (admin y dirección comercial, como
 * `createPaymentAction`).
 */
export default async function DomiciliadosPage() {
  const session = await requireSession();
  const puede =
    session.is_superadmin || session.roles.includes("company_admin") || session.roles.includes("commercial_director");
  if (!session.company_id || !puede) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Solo administración o dirección comercial puede ver los domiciliados por cobrar.
        </CardContent>
      </Card>
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: ajustes } = await admin
    .from("gocardless_settings")
    .select("enabled")
    .eq("company_id", session.company_id)
    .maybeSingle();
  const activo = Boolean((ajustes as { enabled: boolean } | null)?.enabled);
  const listas = activo ? await leerDomiciliados(admin, session.company_id) : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Domiciliados por cobrar</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Pagos iniciales (a la firma o al instalar) que el comercial dejó domiciliados. Se cobran a mano por GoCardless.
        </p>
      </div>
      {listas ? (
        <ListasDomiciliados porCobrar={listas.porCobrar} sinAutorizacion={listas.sinAutorizacion} />
      ) : (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            Tu empresa no tiene GoCardless configurado: no se puede domiciliar el pago inicial.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
