import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { montarDocumentoFinal, type DatosCertificado } from "./certificado-pdf";
import { sha256Hex } from "./nucleo";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function pdfDePrueba(paginas: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) pdf.addPage([595, 842]);
  return pdf.save();
}

function datos(h0: string): DatosCertificado {
  return {
    codigo: "FR-2026-ABC234",
    contratoRef: "C-2026-0001",
    empresa: { nombre: "Aguas Ñandú, S.L.", cif: "B12345678" },
    comercial: "Comercial de prueba",
    documentoPresentadoSha256: h0,
    firmante: { nombre: "José Pérez", documento: "12345678Z", email: "jose@correo.com" },
    firmaPng: PNG_1X1,
    firmaSha256: sha256Hex(PNG_1X1),
    firmadoAt: "2026-12-05T10:00:00.000Z",
    dispositivo: { tipo: "móvil", sistema: "iOS 17.4", navegador: "Safari" },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
    ip: "88.17.25.120",
    ipCiudad: "A Coruña",
    ipPais: "ES",
    geo: { estado: "denegada", lat: null, lng: null, precision_m: null, leida_at: null, motivo: "Denegada por el firmante" },
    casillas: [{ texto: "He leído el contrato completo y acepto sus condiciones.", version: "2026-12-05" }],
    cronologia: [
      { ocurrido_at: "2026-12-05T09:58:00.000Z", tipo: "otp_validado" },
      { ocurrido_at: "2026-12-05T10:00:00.000Z", tipo: "firmado", detalle: "IP 88.17.25.120" },
    ],
    cadenaSha256: "f".repeat(64),
  };
}

describe("documento final de la firma", () => {
  it("conserva las páginas presentadas y añade hoja de firma y certificado", async () => {
    const presentado = await pdfDePrueba(3);
    const h0 = sha256Hex(presentado);
    const { bytes, paginas } = await montarDocumentoFinal(presentado, datos(h0));
    expect(paginas).toBeGreaterThanOrEqual(5);
    const releido = await PDFDocument.load(bytes);
    expect(releido.getPageCount()).toBe(paginas);
    // La huella del final es distinta de la del presentado y se recalcula igual sobre los mismos bytes.
    expect(sha256Hex(bytes)).not.toBe(h0);
    expect(sha256Hex(new Uint8Array(bytes))).toBe(sha256Hex(bytes));
  });

  it("con ubicación obtenida también monta el certificado", async () => {
    const presentado = await pdfDePrueba(1);
    const d = datos(sha256Hex(presentado));
    d.geo = { estado: "obtenida", lat: 43.3623, lng: -8.4115, precision_m: 15, leida_at: d.firmadoAt, motivo: null };
    const { paginas } = await montarDocumentoFinal(presentado, d);
    expect(paginas).toBeGreaterThanOrEqual(3);
  });

  it("con solicitud expresa no marcada, desistimiento y enlace de verificación", async () => {
    const presentado = await pdfDePrueba(2);
    const d = datos(sha256Hex(presentado));
    d.casillas.push({ texto: "Solicito expresamente que la instalación empiece antes…", version: "2026-12-05", aceptada: false });
    d.urlVerificacion = "https://ejemplo.es/verificar/FR-2026-ABC234";
    d.tsaNombre = "FreeTSA (freetsa.org), gratuita y no cualificada";
    d.desistimientoIncluido = true;
    const { bytes, paginas } = await montarDocumentoFinal(presentado, d);
    expect(paginas).toBeGreaterThanOrEqual(4);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(paginas);
  });

  it("prueba gratuita firmada: hoja de firma con la imagen y certificado", async () => {
    const presentado = await pdfDePrueba(2);
    const d = datos(sha256Hex(presentado));
    d.tipoDocumento = "prueba";
    d.contratoRef = "Prueba gratuita FR-2026-ABC234";
    const { bytes, paginas } = await montarDocumentoFinal(presentado, d);
    expect(paginas).toBeGreaterThanOrEqual(4);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(paginas);
  });

  it("prueba gratuita aceptada antes de pedir firma (sin imagen) sigue montándose", async () => {
    const presentado = await pdfDePrueba(1);
    const d = datos(sha256Hex(presentado));
    d.tipoDocumento = "prueba";
    d.firmaPng = null;
    d.firmaSha256 = null;
    const { paginas } = await montarDocumentoFinal(presentado, d);
    expect(paginas).toBeGreaterThanOrEqual(3);
  });
});
