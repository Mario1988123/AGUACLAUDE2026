import { NewCompanyForm, type ModuloAlta } from "@/modules/superadmin/companies/new-form";
import { createClient } from "@/shared/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function NuevaEmpresaPage() {
  // Catálogo de módulos para las casillas del alta (el superadmin lee
  // modules_catalog por su policy; tabla global, sin company_id).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  const { data, error } = await supabase
    .from("modules_catalog")
    .select("key, label_es, description_es, is_core, is_parked, default_active, sort_order")
    .order("sort_order");
  if (error) console.error("[nueva-empresa] modules_catalog:", error.message);
  const modulos = (data ?? []) as ModuloAlta[];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Nueva empresa</h1>
        <p className="text-sm text-muted-foreground">
          Da de alta una empresa tenant. Elige la plantilla del sector y marca los módulos que contrata; después
          podrás cambiarlos desde su ficha y crear el administrador.
        </p>
      </div>
      <NewCompanyForm modulos={modulos} />
    </div>
  );
}
