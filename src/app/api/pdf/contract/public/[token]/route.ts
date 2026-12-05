/**
 * PDF del contrato para la firma a distancia. Sin sesión de usuario, pero el
 * enlace SOLO NO BASTA: exige la sesión de firma (cookie httpOnly) que se abre
 * al validar el código enviado al correo del firmante.
 *
 *  - Pendiente de firma → el PDF PRESENTADO, congelado la primera vez (lo que
 *    se ve es exactamente lo que se firma).
 *  - Firmado → el PDF FINAL guardado (con hoja de firma y certificado). Nunca
 *    se regenera desde los datos vivos.
 *
 * Respuestas genéricas: no se distingue entre token inexistente, caducado o
 * sin sesión.
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { datosPeticion, sesionValida, sobrePorToken } from "@/modules/firma-remota/sesion-servidor";
import { estadoEfectivo, estaPendiente } from "@/modules/firma-remota/nucleo";
import { registrarEventoFirmaSeguro } from "@/modules/firma-remota/eventos-servidor";
import { esCondicionesPrueba } from "@/modules/firma-remota/alta";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function noDisponible() {
  return NextResponse.json(
    { error: "Documento no disponible. Abre el enlace del correo y verifica tu código." },
    { status: 403, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } },
  );
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const sobre = await sobrePorToken(admin, token);
  if (!sobre) return noDisponible();
  const estado = estadoEfectivo(sobre, new Date());
  if (!estaPendiente(estado) && estado !== "firmado") return noDisponible();
  if (!(await sesionValida(admin, sobre))) return noDisponible();

  try {
    const { documentoPresentado, leerDocumentoCongelado } = await import("@/modules/firma-remota/documento-servidor");
    let bytes: Uint8Array;
    let nombre: string;
    // Prueba gratuita a distancia: son las condiciones de la prueba, no un contrato.
    const prefijo = sobre.tipo === "alta" && esCondicionesPrueba(sobre.condiciones_snapshot) ? "prueba-gratuita" : "contrato";
    if (estado === "firmado") {
      if (!sobre.documento_final_id) {
        return NextResponse.json(
          { error: "Estamos preparando tu copia firmada. Te llegará por correo en unos minutos." },
          { status: 409, headers: { "Cache-Control": "no-store" } },
        );
      }
      bytes = await leerDocumentoCongelado(admin, sobre.company_id, sobre.documento_final_id, sobre.documento_final_sha256);
      nombre = `${prefijo}-${sobre.codigo ?? "firmado"}.pdf`;
    } else {
      bytes = (await documentoPresentado(admin, sobre)).bytes;
      nombre = `${prefijo}-${sobre.codigo ?? "para-firmar"}.pdf`;
    }
    const pet = await datosPeticion();
    await registrarEventoFirmaSeguro(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "documento_descargado",
      actor: "firmante",
      ip: pet.ip,
      userAgent: pet.userAgent,
      datos: { documento: estado === "firmado" ? "final" : "presentado" },
    });
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${nombre}"`,
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (err) {
    console.error("[pdf/contract/public]", err);
    return NextResponse.json({ error: "No se pudo preparar el PDF" }, { status: 500 });
  }
}
