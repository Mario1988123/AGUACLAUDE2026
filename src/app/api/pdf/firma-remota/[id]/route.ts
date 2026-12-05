/**
 * Documento final (con hoja de conformidad y certificado) de un alta a
 * distancia de PRUEBA GRATUITA, que no tiene contrato donde verlo (Mario
 * 2026-12-05). Solo para quien gestiona el envío: admin y director comercial
 * (todos) o el comercial que lo envió. Siempre el fichero congelado,
 * comprobando su huella; company_id de la sesión.
 */

import { NextResponse } from "next/server";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { puedeGestionarEnvio } from "@/modules/firma-remota/alta";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!session.company_id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data } = await admin
    .from("contract_remote_signatures")
    .select("id, codigo, sent_by_user_id, documento_final_id, documento_final_sha256")
    .eq("id", id)
    .eq("company_id", session.company_id)
    .eq("tipo", "alta")
    .maybeSingle();
  const s = data as {
    id: string;
    codigo: string | null;
    sent_by_user_id: string | null;
    documento_final_id: string | null;
    documento_final_sha256: string | null;
  } | null;
  if (!s || !puedeGestionarEnvio(session, s.sent_by_user_id)) {
    return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
  }
  if (!s.documento_final_id) {
    return NextResponse.json({ error: "El documento firmado aún se está preparando." }, { status: 409 });
  }
  try {
    const { leerDocumentoCongelado } = await import("@/modules/firma-remota/documento-servidor");
    const bytes = await leerDocumentoCongelado(admin, session.company_id, s.documento_final_id, s.documento_final_sha256);
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="alta-${s.codigo ?? "distancia"}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[pdf/firma-remota]", err);
    return NextResponse.json({ error: "No se pudo leer el documento" }, { status: 500 });
  }
}
