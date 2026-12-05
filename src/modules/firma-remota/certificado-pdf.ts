/**
 * Documento FINAL de la firma a distancia (§5.3 del diseño):
 *   PDF presentado (congelado, no se regenera) + sello al pie de cada página
 *   + hoja de firma + certificado de evidencias.
 *
 * Sin base de datos: recibe los bytes del PDF presentado y los datos ya
 * leídos. El SHA-256 del resultado (H1) NO puede ir dentro del propio
 * fichero; va en el correo, en la ficha y en la base de datos.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { withSanitizer } from "@/shared/lib/pdf/dashstack";
import { TIPO_EVENTO_LABEL } from "./textos";

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 45;
const CONTENT_W = PAGE_W - MARGIN * 2;
const TEXT = rgb(0.13, 0.13, 0.18);
const MUTED = rgb(0.45, 0.48, 0.55);
const BORDER = rgb(0.86, 0.88, 0.93);
const ACCENT = rgb(15 / 255, 130 / 255, 133 / 255);

export interface DatosCertificado {
  codigo: string;
  contratoRef: string;
  /**
   * «prueba»: conformidad con las condiciones de una prueba gratuita a
   * distancia (Mario 2026-12-05): casilla marcada y, desde el 05-12, también
   * firma dibujada (las aceptadas antes no la tienen: «hoja de conformidad»).
   */
  tipoDocumento?: "contrato" | "prueba";
  empresa: { nombre: string; cif: string | null };
  comercial: string | null;
  documentoPresentadoSha256: string;
  firmante: { nombre: string; documento: string | null; email: string };
  /** data URL PNG de la firma dibujada (null en la conformidad de una prueba). */
  firmaPng: string | null;
  firmaSha256: string | null;
  firmadoAt: string;
  dispositivo: { tipo: string; sistema: string; navegador: string };
  userAgent: string | null;
  ip: string | null;
  ipCiudad: string | null;
  ipPais: string | null;
  geo: {
    estado: string;
    lat: number | null;
    lng: number | null;
    precision_m: number | null;
    leida_at: string | null;
    motivo: string | null;
  };
  /** `aceptada: false` = casilla opcional que el firmante NO marcó. */
  casillas: Array<{ texto: string; version: string; aceptada?: boolean }>;
  cronologia: Array<{ ocurrido_at: string; tipo: string; detalle?: string | null }>;
  cadenaSha256: string;
  /** Página pública de verificación (/verificar/[codigo]). */
  urlVerificacion?: string | null;
  /** Servicio de sello de tiempo al que se envía la huella del documento. */
  tsaNombre?: string | null;
  /** El PDF presentado incluía la información y el formulario de desistimiento. */
  desistimientoIncluido?: boolean | null;
}

function horaMadrid(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function horaUtc(iso: string): string {
  return new Date(iso).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function partirTexto(font: PDFFont, texto: string, size: number, ancho: number): string[] {
  const lineas: string[] = [];
  for (const parrafo of texto.split("\n")) {
    let actual = "";
    for (const palabra of parrafo.split(/\s+/)) {
      if (!palabra) continue;
      // Palabras sin espacios más anchas que la línea (hashes, user-agent): se cortan.
      let trozo = palabra;
      while (font.widthOfTextAtSize(trozo, size) > ancho) {
        let n = trozo.length - 1;
        while (n > 1 && font.widthOfTextAtSize(trozo.slice(0, n), size) > ancho) n--;
        if (actual) {
          lineas.push(actual);
          actual = "";
        }
        lineas.push(trozo.slice(0, n));
        trozo = trozo.slice(n);
      }
      const prueba = actual ? `${actual} ${trozo}` : trozo;
      if (font.widthOfTextAtSize(prueba, size) > ancho) {
        if (actual) lineas.push(actual);
        actual = trozo;
      } else {
        actual = prueba;
      }
    }
    lineas.push(actual);
  }
  return lineas;
}

interface Lienzo {
  pdf: PDFDocument;
  page: PDFPage;
  y: number;
  font: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
  titulo: string;
}

function nuevaPagina(l: Lienzo): void {
  l.page = l.pdf.addPage([PAGE_W, PAGE_H]);
  l.y = PAGE_H - MARGIN;
  l.page.drawText(l.titulo, { x: MARGIN, y: l.y, size: 9, font: l.bold, color: MUTED });
  l.y -= 22;
}

function asegurar(l: Lienzo, alto: number): void {
  if (l.y - alto < 60) nuevaPagina(l);
}

function seccion(l: Lienzo, titulo: string): void {
  asegurar(l, 40);
  l.y -= 8;
  l.page.drawText(titulo.toUpperCase(), { x: MARGIN, y: l.y, size: 9, font: l.bold, color: ACCENT });
  l.y -= 5;
  l.page.drawLine({ start: { x: MARGIN, y: l.y }, end: { x: PAGE_W - MARGIN, y: l.y }, thickness: 0.5, color: BORDER });
  l.y -= 13;
}

function fila(l: Lienzo, etiqueta: string, valor: string, opts?: { mono?: boolean }): void {
  const size = 8.5;
  const anchoEtiqueta = 130;
  const fuente = opts?.mono ? l.mono : l.font;
  const lineas = partirTexto(fuente, valor || "—", size, CONTENT_W - anchoEtiqueta);
  asegurar(l, lineas.length * 11 + 4);
  l.page.drawText(etiqueta, { x: MARGIN, y: l.y, size, font: l.bold, color: MUTED });
  for (const linea of lineas) {
    l.page.drawText(linea, { x: MARGIN + anchoEtiqueta, y: l.y, size, font: fuente, color: TEXT });
    l.y -= 11;
  }
  l.y -= 3;
}

function parrafo(l: Lienzo, texto: string, size = 8.5): void {
  const lineas = partirTexto(l.font, texto, size, CONTENT_W);
  for (const linea of lineas) {
    asegurar(l, 12);
    l.page.drawText(linea, { x: MARGIN, y: l.y, size, font: l.font, color: TEXT });
    l.y -= size + 3;
  }
  l.y -= 3;
}

function decodificarPng(dataUrl: string): Uint8Array | null {
  const base64 = dataUrl.split(",")[1];
  if (!base64) return null;
  try {
    return new Uint8Array(Buffer.from(base64, "base64"));
  } catch {
    return null;
  }
}

export async function montarDocumentoFinal(
  presentado: Uint8Array,
  d: DatosCertificado,
): Promise<{ bytes: Uint8Array; paginas: number }> {
  const pdf = await PDFDocument.load(presentado, { updateMetadata: false });
  const font = withSanitizer(await pdf.embedFont(StandardFonts.Helvetica));
  const bold = withSanitizer(await pdf.embedFont(StandardFonts.HelveticaBold));
  const mono = withSanitizer(await pdf.embedFont(StandardFonts.Courier));
  const paginasCuerpo = pdf.getPageCount();

  // 1) Sello al pie de cada página del documento presentado (no se toca el cuerpo).
  const esPrueba = d.tipoDocumento === "prueba";
  const pruebaFirmada = esPrueba && !!d.firmaPng;
  const sello = `${esPrueba ? (pruebaFirmada ? "Firmado a distancia (prueba gratuita)" : "Aceptado a distancia") : "Firmado electrónicamente"} · Sobre ${d.codigo} · Documento ${d.documentoPresentadoSha256.slice(0, 16)}…`;
  for (const p of pdf.getPages()) {
    const { width } = p.getSize();
    const w = font.widthOfTextAtSize(sello, 6.5);
    p.drawText(sello, { x: width / 2 - w / 2, y: 4, size: 6.5, font, color: ACCENT });
  }

  const l: Lienzo = { pdf, page: pdf.getPages()[0]!, y: 0, font, bold, mono, titulo: esPrueba ? `Sobre ${d.codigo} · ${d.contratoRef}` : `Sobre ${d.codigo} · Contrato ${d.contratoRef}` };

  // 2) Hoja de firma.
  nuevaPagina(l);
  l.page.drawText(esPrueba && !pruebaFirmada ? "HOJA DE CONFORMIDAD" : "HOJA DE FIRMA", { x: MARGIN, y: l.y, size: 16, font: bold, color: TEXT });
  l.y -= 24;
  parrafo(
    l,
    pruebaFirmada
      ? `${d.firmante.nombre} firma a distancia su conformidad con las condiciones de la ${d.contratoRef.toLowerCase()} de ${d.empresa.nombre}, presentadas en las ${paginasCuerpo} páginas anteriores. No firma un contrato: firmar la prueba no le obliga a quedarse el equipo ni a pagar nada.`
      : esPrueba
      ? `${d.firmante.nombre} declara a distancia que está conforme con las condiciones de la ${d.contratoRef.toLowerCase()} de ${d.empresa.nombre}, presentadas en las ${paginasCuerpo} páginas anteriores. No firma un contrato ni asume ningún pago.`
      : `${d.firmante.nombre} firma electrónicamente el contrato ${d.contratoRef} con ${d.empresa.nombre}, presentado en las ${paginasCuerpo} páginas anteriores.`,
    10,
  );
  fila(l, "Firmante", d.firmante.nombre);
  if (d.firmante.documento) fila(l, "Documento", d.firmante.documento);
  fila(l, "Correo verificado", d.firmante.email);
  fila(l, "Fecha y hora", `${horaMadrid(d.firmadoAt)} (Madrid) · ${horaUtc(d.firmadoAt)}`);
  const png = d.firmaPng ? decodificarPng(d.firmaPng) : null;
  if (png) {
    try {
      const img = await pdf.embedPng(png);
      const escala = Math.min(260 / img.width, 110 / img.height, 1.5);
      const w = img.width * escala;
      const h = img.height * escala;
      asegurar(l, h + 30);
      l.y -= 6;
      l.page.drawRectangle({ x: MARGIN, y: l.y - h - 10, width: w + 20, height: h + 20, borderColor: BORDER, borderWidth: 0.8 });
      l.page.drawImage(img, { x: MARGIN + 10, y: l.y - h, width: w, height: h });
      l.y -= h + 24;
    } catch {
      fila(l, "Firma", "No se pudo incrustar la imagen de la firma (su huella figura abajo).");
    }
  }
  if (d.firmaSha256) fila(l, "Huella de la firma", d.firmaSha256, { mono: true });
  else fila(l, "Forma", "Casilla de conformidad marcada y nombre escrito por el cliente (sin firma manuscrita).");

  // 3) Certificado de evidencias.
  nuevaPagina(l);
  l.page.drawText("CERTIFICADO DE EVIDENCIAS", { x: MARGIN, y: l.y, size: 16, font: bold, color: TEXT });
  l.y -= 20;
  parrafo(
    l,
    pruebaFirmada
      ? "Conformidad a distancia con evidencias: enlace personal, código de un solo uso enviado al correo del cliente, casilla de conformidad marcada y firma manuscrita digitalizada. La firma no obliga al cliente a quedarse el equipo ni a pagar nada. Este certificado lo emite el sistema de la empresa; no es una firma avanzada ni cualificada."
      : esPrueba
      ? "Conformidad a distancia con evidencias: enlace personal, código de un solo uso enviado al correo del cliente y casilla de conformidad marcada. Este certificado lo emite el sistema de la empresa; no es una firma avanzada ni cualificada."
      : "Firma electrónica con evidencias: enlace personal, código de un solo uso enviado al correo del firmante y firma manuscrita digitalizada. Este certificado lo emite el sistema de la empresa; no es una firma avanzada ni cualificada.",
  );

  seccion(l, "Envío");
  fila(l, "Código del sobre", d.codigo);
  fila(l, "Empresa", d.empresa.cif ? `${d.empresa.nombre} · ${d.empresa.cif}` : d.empresa.nombre);
  fila(l, "Enviado por", d.comercial ?? "—");

  seccion(l, "Documento");
  fila(l, esPrueba ? "Documento" : "Contrato", d.contratoRef);
  fila(l, "Páginas presentadas", String(paginasCuerpo));
  fila(l, "SHA-256 presentado", d.documentoPresentadoSha256, { mono: true });

  seccion(l, "Firmante");
  fila(l, "Nombre", d.firmante.nombre);
  fila(l, "Documento", d.firmante.documento ?? "—");
  fila(l, "Correo verificado", `${d.firmante.email} (con código de un solo uso)`);

  seccion(l, "Dispositivo y red");
  fila(l, "Dispositivo", `${d.dispositivo.tipo} · ${d.dispositivo.sistema} · ${d.dispositivo.navegador}`);
  fila(l, "User-agent", d.userAgent ?? "—", { mono: true });
  fila(l, "IP", d.ip ?? "No disponible");
  const lugarIp = [d.ipCiudad, d.ipPais].filter(Boolean).join(", ");
  fila(l, "Zona aproximada (IP)", lugarIp || "No disponible");

  seccion(l, "Ubicación del dispositivo");
  if (d.geo.estado === "obtenida" && d.geo.lat != null && d.geo.lng != null) {
    fila(l, "Coordenadas", `${d.geo.lat.toFixed(6)}, ${d.geo.lng.toFixed(6)}`);
    fila(l, "Precisión", d.geo.precision_m != null ? `${d.geo.precision_m} m` : "—");
    if (d.geo.leida_at) fila(l, "Leída", `${horaMadrid(d.geo.leida_at)} (Madrid)`);
  } else {
    fila(l, "Ubicación", `No disponible: ${d.geo.motivo ?? "sin motivo"}`);
  }

  seccion(l, "Textos aceptados");
  for (const c of d.casillas) {
    const marca = c.aceptada === false ? "[ ] NO marcada:" : "[x]";
    parrafo(l, `${marca} ${c.texto} (versión ${c.version})`);
  }
  if (d.desistimientoIncluido) {
    parrafo(
      l,
      "El documento presentado incluye, en sus últimas páginas, la información sobre el derecho de desistimiento y el formulario de desistimiento.",
    );
  }

  seccion(l, "Cronología (hora del servidor)");
  for (const e of d.cronologia) {
    const etiqueta = TIPO_EVENTO_LABEL[e.tipo] ?? e.tipo;
    fila(l, horaMadrid(e.ocurrido_at), `${etiqueta}${e.detalle ? ` · ${e.detalle}` : ""} · ${horaUtc(e.ocurrido_at)}`);
  }

  seccion(l, "Integridad");
  fila(l, "Hash de la cadena", d.cadenaSha256, { mono: true });
  parrafo(
    l,
    "La huella SHA-256 de este documento completo se envía en el correo de la copia y queda registrada en el sistema. Cualquier cambio en el fichero cambia esa huella.",
    7.5,
  );

  seccion(l, "Sello de tiempo y verificación");
  if (d.tsaNombre) {
    fila(l, "Sello de tiempo", `RFC 3161 · ${d.tsaNombre}`);
    parrafo(
      l,
      "Tras cerrar este documento, su huella SHA-256 (y solo ella, sin ningún dato personal) se envía al servicio de sello de tiempo, que certifica la hora a la que existía. Un documento no puede contener su propio sello: la fecha, el número de serie y el fichero del sello (.tsr) se consultan en la página de verificación. Es un servicio gratuito y no cualificado; si no responde, se reintenta cada hora y la firma sigue siendo válida.",
      7.5,
    );
  }
  if (d.urlVerificacion) {
    fila(l, "Verificación", d.urlVerificacion, { mono: true });
    parrafo(
      l,
      "En esa página se puede comprobar si un PDF es exactamente este documento: se calcula su huella en el propio dispositivo y se compara con la registrada. Solo muestra el código, la fecha de firma, la huella y el estado del sello.",
      7.5,
    );
  }

  // Numeración de las páginas añadidas.
  const total = pdf.getPageCount();
  pdf.getPages().forEach((p, i) => {
    if (i < paginasCuerpo) return;
    const t = `Pág. ${i + 1} / ${total}`;
    p.drawText(t, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(t, 7.5), y: 24, size: 7.5, font, color: MUTED });
  });

  const bytes = await pdf.save({ useObjectStreams: false });
  return { bytes, paginas: total };
}
