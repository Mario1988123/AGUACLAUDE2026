import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { tsrPorCodigo } from "@/modules/firma-remota/verificacion-servidor";
import { normalizarCodigoSobre } from "@/modules/firma-remota/verificacion";

export const dynamic = "force-dynamic";

/**
 * Descarga pública del sello de tiempo (.tsr, RFC 3161) de un documento
 * firmado. Exige código + huella del documento final (sin ambos, 404). El
 * .tsr solo contiene la huella, la hora y el certificado de la TSA.
 * Validación: openssl ts -verify -digest <huella> -in sello.tsr -CAfile cacert.pem
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const huella = req.nextUrl.searchParams.get("huella");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const tsr = await tsrPorCodigo(admin, codigo, huella);
  if (!tsr) return new NextResponse("No encontrado", { status: 404 });
  const nombre = `sello-${normalizarCodigoSobre(codigo) ?? "documento"}.tsr`;
  return new NextResponse(Buffer.from(tsr), {
    status: 200,
    headers: {
      "Content-Type": "application/timestamp-reply",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
