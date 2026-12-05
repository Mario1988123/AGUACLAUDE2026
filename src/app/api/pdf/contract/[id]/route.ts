import { NextResponse } from "next/server";
import { requireSession } from "@/shared/lib/auth/session";
import { generateContractPdf } from "@/modules/contracts/pdf-generator";
import { getContract } from "@/modules/contracts/actions";
import { createAdminClient } from "@/shared/lib/supabase/admin";

/**
 * PDF firmado guardado del contrato, si lo hay. getContract va con la sesión
 * (RLS y alcance del rol): si el usuario no ve el contrato, lanza y no se
 * sirve nada.
 */
async function pdfFirmadoCongelado(contractId: string, companyId: string | null): Promise<Uint8Array | null> {
  if (!companyId) return null;
  const contrato = (await getContract(contractId)) as { pdf_document_id?: string | null } | null;
  const docId = contrato?.pdf_document_id;
  if (!docId) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: sobre } = await admin
    .from("contract_remote_signatures")
    .select("documento_final_sha256")
    .eq("company_id", companyId)
    .eq("contract_id", contractId)
    .eq("documento_final_id", docId)
    .maybeSingle();
  const { leerDocumentoCongelado } = await import("@/modules/firma-remota/documento-servidor");
  return leerDocumentoCongelado(
    admin,
    companyId,
    docId,
    (sobre as { documento_final_sha256: string | null } | null)?.documento_final_sha256 ?? null,
  );
}

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Gate de rol: el contrato es un documento sensible. Solo los roles que
  // gestionan ventas/operaciones pueden descargarlo por URL. Telemarketers e
  // instaladores NO. (La empresa ya se valida vía RLS en generateContractPdf.)
  const session = await requireSession();
  const canDownload =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("technical_director") ||
    session.roles.includes("sales_rep");
  if (!canDownload) {
    return NextResponse.json(
      { error: "forbidden", message: "Tu rol no permite descargar contratos." },
      { status: 403 },
    );
  }
  try {
    // Firma a distancia (fase 1): el contrato firmado se sirve desde el
    // fichero congelado (con hoja de firma y certificado), nunca regenerado.
    const congelado = await pdfFirmadoCongelado(id, session.company_id);
    if (congelado) {
      return new NextResponse(new Uint8Array(congelado), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="contrato-${id}-firmado.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const bytes = await generateContractPdf(id);
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="contrato-${id}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error generando PDF" },
      { status: 500 },
    );
  }
}
