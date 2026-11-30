import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { BackButton } from "@/shared/components/back-button";
import { isProductEditor } from "@/modules/products/permissions";
import { CostesProformaClient } from "@/modules/products/proforma/costes-proforma-client";

export const dynamic = "force-dynamic";

/**
 * Poner costes a los productos leyendo la proforma del proveedor (PDF).
 * El PDF se procesa en el navegador; aquí solo se comprueba el permiso.
 */
export default async function CostesProformaPage() {
  const session = await requireSession();
  if (!isProductEditor(session)) redirect("/productos" as never);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <BackButton href="/productos" />
      <div>
        <h1 className="text-2xl font-bold">Costes desde una proforma</h1>
        <p className="text-sm text-muted-foreground">
          Sube la proforma del proveedor y se leerán las referencias y los precios. Revisa cada línea antes de guardar:
          el coste se guarda por unidad y <strong>sin IVA</strong>. Si el PDF es un papel escaneado se reconoce el texto,
          pero es menos fiable.
        </p>
      </div>
      <CostesProformaClient />
    </div>
  );
}
