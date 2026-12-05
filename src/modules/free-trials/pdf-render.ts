import "server-only";

import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  type PDFImage,
  StandardFonts,
  rgb,
} from "pdf-lib";
import { withSanitizer } from "@/shared/lib/pdf/dashstack";

/**
 * Piezas de dibujo del albarán / condiciones de la prueba gratuita, sacadas
 * TAL CUAL de pdf-generator.ts (que las sigue usando igual) para que el
 * documento de la prueba gratuita a distancia (firma-remota) tenga el mismo
 * aspecto. Sin "use server": no son acciones llamables desde el navegador.
 */
// ============================================================================
// Constantes de diseño (clonadas del PDF de contrato para coherencia visual)
// ============================================================================
export const PAGE_W = 595;
export const PAGE_H = 842;
export const MARGIN = 45;
export const CONTENT_W = PAGE_W - MARGIN * 2;

export const TEAL = rgb(20 / 255, 169 / 255, 173 / 255);
export const TEAL_DARK = rgb(15 / 255, 130 / 255, 133 / 255);
export const TEAL_LIGHT = rgb(0.91, 0.97, 0.97);
export const TEXT = rgb(0.13, 0.13, 0.18);
export const MUTED = rgb(0.45, 0.48, 0.55);
export const BORDER = rgb(0.86, 0.88, 0.93);
export const BG_SOFT = rgb(0.97, 0.98, 0.98);
export const WHITE = rgb(1, 1, 1);
export const SUCCESS = rgb(0.06, 0.55, 0.32);
export const SUCCESS_BG = rgb(0.85, 0.96, 0.91);
export const WARN_BG = rgb(1.0, 0.95, 0.78);
export const WARN_TXT = rgb(0.6, 0.4, 0.0);

export interface Doc {
  pdf: PDFDocument;
  page: PDFPage;
  font: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  cursorY: number;
}

export async function newDoc(): Promise<Doc> {
  const pdf = await PDFDocument.create();
  const font = withSanitizer(await pdf.embedFont(StandardFonts.Helvetica));
  const bold = withSanitizer(await pdf.embedFont(StandardFonts.HelveticaBold));
  const italic = withSanitizer(await pdf.embedFont(StandardFonts.HelveticaOblique));
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  return { pdf, page, font, bold, italic, cursorY: PAGE_H - MARGIN };
}

export function newPage(d: Doc): void {
  d.page = d.pdf.addPage([PAGE_W, PAGE_H]);
  d.cursorY = PAGE_H - MARGIN;
}

export function ensure(d: Doc, needed: number): void {
  if (d.cursorY - needed < 60) newPage(d);
}

export function wrap(font: PDFFont, text: string, size: number, maxW: number): string[] {
  const paragraphs = text.split(/\n/);
  const out: string[] = [];
  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      out.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let cur = "";
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(test, size) > maxW) {
        if (cur) out.push(cur);
        cur = w;
      } else cur = test;
    }
    if (cur) out.push(cur);
  }
  return out;
}

export function fmtDateLong(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
}

export function fmtDateShort(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("es-ES");
}

/**
 * Sustituye placeholders aceptando {var}, [var], {{var}} y mayúsculas.
 */
export function applyPlaceholders(template: string, data: Record<string, string | number>): string {
  let out = template;
  for (const [key, value] of Object.entries(data)) {
    const v = String(value);
    out = out.split(`{{${key}}}`).join(v);
    out = out.split(`{${key}}`).join(v);
    out = out.split(`[${key}]`).join(v);
    out = out.split(`{${key.toUpperCase()}}`).join(v);
    out = out.split(`[${key.toUpperCase()}]`).join(v);
  }
  return out;
}

/**
 * Parsea texto de condiciones en cláusulas estructuradas.
 * Detecta "1. Título" o líneas en MAYÚSCULAS como inicio de cláusula.
 */
export function parseClauses(text: string): Array<{ title: string; body: string }> {
  const lines = text.split(/\n/);
  const clauses: Array<{ title: string; body: string }> = [];
  let current: { title: string; body: string } | null = null;
  const numberedRe = /^\s*(\d+)[.)]\s+(.+)$/;
  const upperRe = /^\s*([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ\s\d/().,:;-]{4,80})\s*$/;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.length === 0) {
      if (current) current.body += "\n";
      continue;
    }
    const numberedMatch = line.match(numberedRe);
    const upperMatch = !numberedMatch && line.match(upperRe);
    if (numberedMatch) {
      if (current) clauses.push(current);
      const rest = numberedMatch[2]!.trim();
      const dot = rest.indexOf(". ");
      let title: string;
      let body: string;
      if (dot > 0 && dot < 80) {
        title = rest.slice(0, dot).trim();
        body = rest.slice(dot + 2).trim();
      } else if (rest.length <= 60) {
        title = rest;
        body = "";
      } else {
        const words = rest.split(/\s+/);
        title = words.slice(0, 5).join(" ");
        body = words.slice(5).join(" ");
      }
      current = { title, body };
    } else if (upperMatch && (!current || current.body.length > 50)) {
      if (current) clauses.push(current);
      current = { title: upperMatch[1]!.trim(), body: "" };
    } else {
      if (!current) {
        current = { title: "Condiciones generales", body: line };
      } else {
        current.body += (current.body ? "\n" : "") + line;
      }
    }
  }
  if (current) clauses.push(current);
  return clauses
    .map((c) => ({ title: c.title, body: c.body.trim() }))
    .filter((c) => c.title.length > 0);
}

// ============================================================================
// Componentes visuales
// ============================================================================
export function drawHeader(
  d: Doc,
  opts: {
    refCode: string;
    dateLabel: string;
    statusBadge: { label: string; tone: "warn" | "success" };
    companyName: string;
    companyTaxId: string | null;
    companyContact: string | null;
  },
): void {
  d.page.drawRectangle({ x: 0, y: PAGE_H - 12, width: PAGE_W, height: 12, color: TEAL });
  d.page.drawText(opts.companyName.toUpperCase(), {
    x: MARGIN,
    y: PAGE_H - 35,
    size: 13,
    font: d.bold,
    color: TEXT,
  });
  let y = PAGE_H - 50;
  if (opts.companyTaxId) {
    d.page.drawText(`CIF/NIF: ${opts.companyTaxId}`, {
      x: MARGIN,
      y,
      size: 8.5,
      font: d.font,
      color: MUTED,
    });
    y -= 11;
  }
  if (opts.companyContact) {
    d.page.drawText(opts.companyContact, {
      x: MARGIN,
      y,
      size: 8.5,
      font: d.font,
      color: MUTED,
    });
  }
  const refTxt = `Ref. ${opts.refCode}`;
  const rw = d.bold.widthOfTextAtSize(refTxt, 10);
  d.page.drawText(refTxt, {
    x: PAGE_W - MARGIN - rw,
    y: PAGE_H - 35,
    size: 10,
    font: d.bold,
    color: TEAL_DARK,
  });
  const dw = d.font.widthOfTextAtSize(opts.dateLabel, 9);
  d.page.drawText(opts.dateLabel, {
    x: PAGE_W - MARGIN - dw,
    y: PAGE_H - 50,
    size: 9,
    font: d.font,
    color: MUTED,
  });
  // Badge estado
  const bg = opts.statusBadge.tone === "warn" ? WARN_BG : SUCCESS_BG;
  const txt = opts.statusBadge.tone === "warn" ? WARN_TXT : SUCCESS;
  const bw = d.bold.widthOfTextAtSize(opts.statusBadge.label, 8) + 14;
  d.page.drawRectangle({
    x: PAGE_W - MARGIN - bw,
    y: PAGE_H - 70,
    width: bw,
    height: 14,
    color: bg,
    borderColor: bg,
  });
  d.page.drawText(opts.statusBadge.label, {
    x: PAGE_W - MARGIN - bw + 7,
    y: PAGE_H - 67,
    size: 8,
    font: d.bold,
    color: txt,
  });
  // Título centrado
  const title = "ALBARÁN DE ENTREGA";
  const titleSize = 22;
  const tw = d.bold.widthOfTextAtSize(title, titleSize);
  const titleY = PAGE_H - 110;
  d.page.drawText(title, {
    x: PAGE_W / 2 - tw / 2,
    y: titleY,
    size: titleSize,
    font: d.bold,
    color: TEAL_DARK,
  });
  d.page.drawRectangle({
    x: PAGE_W / 2 - 30,
    y: titleY - 8,
    width: 60,
    height: 3,
    color: TEAL,
  });
  const sub = "Equipo en depósito provisional para periodo de prueba";
  const sw = d.italic.widthOfTextAtSize(sub, 10);
  d.page.drawText(sub, {
    x: PAGE_W / 2 - sw / 2,
    y: titleY - 24,
    size: 10,
    font: d.italic,
    color: MUTED,
  });
  d.cursorY = titleY - 50;
}

export function drawCustomerCard(
  d: Doc,
  customer: {
    name: string;
    taxId: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
  },
): void {
  const padding = 14;
  const lineH = 14;
  const rows: Array<[string, string]> = [
    ["Nombre", customer.name],
    ["DNI/CIF", customer.taxId ?? "—"],
    ["Dirección de entrega", customer.address ?? "—"],
  ];
  if (customer.phone) rows.push(["Teléfono", customer.phone]);
  if (customer.email) rows.push(["Email", customer.email]);
  const cardH = 30 + rows.length * lineH + padding;
  ensure(d, cardH + 10);
  const top = d.cursorY;
  d.page.drawRectangle({
    x: MARGIN,
    y: top - cardH,
    width: CONTENT_W,
    height: cardH,
    color: TEAL_LIGHT,
    borderColor: TEAL,
    borderWidth: 0.6,
  });
  d.page.drawText("DATOS DEL CLIENTE", {
    x: MARGIN + padding,
    y: top - 18,
    size: 9.5,
    font: d.bold,
    color: TEAL_DARK,
  });
  rows.forEach((r, i) => {
    const y = top - 35 - i * lineH;
    d.page.drawText(`${r[0]}:`, {
      x: MARGIN + padding,
      y,
      size: 9,
      font: d.font,
      color: MUTED,
    });
    const lines = wrap(d.bold, r[1], 9.5, CONTENT_W - padding * 2 - 130);
    d.page.drawText(lines[0] ?? "—", {
      x: MARGIN + padding + 130,
      y,
      size: 9.5,
      font: d.bold,
      color: TEXT,
    });
  });
  d.cursorY = top - cardH - 16;
}

export function drawSection(d: Doc, label: string): void {
  ensure(d, 30);
  d.cursorY -= 14;
  d.page.drawText(label.toUpperCase(), {
    x: MARGIN,
    y: d.cursorY,
    size: 11,
    font: d.bold,
    color: TEAL_DARK,
  });
  d.cursorY -= 6;
  d.page.drawLine({
    start: { x: MARGIN, y: d.cursorY },
    end: { x: MARGIN + 50, y: d.cursorY },
    thickness: 2,
    color: TEAL,
  });
  d.page.drawLine({
    start: { x: MARGIN + 50, y: d.cursorY },
    end: { x: PAGE_W - MARGIN, y: d.cursorY },
    thickness: 0.5,
    color: BORDER,
  });
  d.cursorY -= 14;
}

export function drawEquipmentCards(
  d: Doc,
  items: Array<{ name: string; quantity: number; serial: string | null }>,
): void {
  for (const it of items) {
    ensure(d, 50);
    const cardH = 44;
    const top = d.cursorY;
    d.page.drawRectangle({
      x: MARGIN,
      y: top - cardH,
      width: CONTENT_W,
      height: cardH,
      color: WHITE,
      borderColor: BORDER,
      borderWidth: 0.6,
    });
    d.page.drawRectangle({
      x: MARGIN,
      y: top - cardH,
      width: 4,
      height: cardH,
      color: TEAL,
    });
    const qtyTxt = `×${it.quantity}`;
    const qw = d.bold.widthOfTextAtSize(qtyTxt, 13);
    d.page.drawRectangle({
      x: MARGIN + 12,
      y: top - 36,
      width: qw + 14,
      height: 22,
      color: TEAL_DARK,
    });
    d.page.drawText(qtyTxt, {
      x: MARGIN + 19,
      y: top - 30,
      size: 13,
      font: d.bold,
      color: WHITE,
    });
    const nameLines = wrap(d.bold, it.name, 11, CONTENT_W - 200);
    d.page.drawText(nameLines[0] ?? "—", {
      x: MARGIN + 12 + qw + 26,
      y: top - 22,
      size: 11,
      font: d.bold,
      color: TEXT,
    });
    if (it.serial) {
      d.page.drawText(`S/N: ${it.serial}`, {
        x: MARGIN + 12 + qw + 26,
        y: top - 35,
        size: 9,
        font: d.font,
        color: MUTED,
      });
    }
    d.cursorY = top - cardH - 8;
  }
}

export function drawCallout(
  d: Doc,
  opts: { title: string; rows: Array<[string, string]>; tone?: "info" | "warn" },
): void {
  const padding = 14;
  const lineH = 16;
  const bg = opts.tone === "warn" ? WARN_BG : TEAL_LIGHT;
  const border = opts.tone === "warn" ? WARN_TXT : TEAL;
  const titleColor = opts.tone === "warn" ? WARN_TXT : TEAL_DARK;
  const blockH = 28 + opts.rows.length * lineH + padding;
  ensure(d, blockH + 10);
  const top = d.cursorY;
  d.page.drawRectangle({
    x: MARGIN,
    y: top - blockH,
    width: CONTENT_W,
    height: blockH,
    color: bg,
    borderColor: border,
    borderWidth: 0.6,
  });
  d.page.drawText(opts.title, {
    x: MARGIN + padding,
    y: top - 18,
    size: 10,
    font: d.bold,
    color: titleColor,
  });
  opts.rows.forEach((r, i) => {
    const y = top - 36 - i * lineH;
    d.page.drawText(`${r[0]}:`, {
      x: MARGIN + padding,
      y,
      size: 9,
      font: d.font,
      color: MUTED,
    });
    d.page.drawText(r[1], {
      x: MARGIN + padding + 130,
      y,
      size: 10,
      font: d.bold,
      color: TEXT,
    });
  });
  d.cursorY = top - blockH - 14;
}

export function drawClauses(d: Doc, clauses: Array<{ title: string; body: string }>): void {
  clauses.forEach((c, i) => {
    ensure(d, 50);
    d.cursorY -= 16;
    const numTxt = String(i + 1);
    const numW = d.bold.widthOfTextAtSize(numTxt, 10);
    d.page.drawCircle({
      x: MARGIN + 10,
      y: d.cursorY + 4,
      size: 11,
      color: TEAL_DARK,
    });
    d.page.drawText(numTxt, {
      x: MARGIN + 10 - numW / 2,
      y: d.cursorY + 1,
      size: 10,
      font: d.bold,
      color: WHITE,
    });
    d.page.drawText(c.title, {
      x: MARGIN + 28,
      y: d.cursorY,
      size: 10.5,
      font: d.bold,
      color: TEXT,
    });
    d.cursorY -= 14;
    if (c.body) {
      const lines = wrap(d.font, c.body, 9.5, CONTENT_W - 28);
      for (const ln of lines) {
        ensure(d, 13);
        d.page.drawText(ln, {
          x: MARGIN + 28,
          y: d.cursorY,
          size: 9.5,
          font: d.font,
          color: TEXT,
        });
        d.cursorY -= 12;
      }
    }
    d.cursorY -= 8;
  });
}

export function drawSignatures(
  d: Doc,
  opts: {
    company: { name: string; signatureImage?: PDFImage | null; signedDate: string | null };
    customer: {
      name: string;
      taxId: string | null;
      signatureImage?: PDFImage | null;
      signedDate: string | null;
    };
  },
): void {
  const colW = (CONTENT_W - 20) / 2;
  const blockH = 130;
  ensure(d, blockH + 20);
  d.cursorY -= 10;
  const top = d.cursorY;

  function column(
    x: number,
    title: string,
    name: string,
    extra: string[],
    img?: PDFImage | null,
    signedDate?: string | null,
  ) {
    d.page.drawRectangle({
      x,
      y: top - blockH,
      width: colW,
      height: blockH,
      color: BG_SOFT,
      borderColor: BORDER,
      borderWidth: 0.6,
    });
    d.page.drawText(title, {
      x: x + 14,
      y: top - 18,
      size: 9,
      font: d.bold,
      color: TEAL_DARK,
    });
    d.page.drawLine({
      start: { x: x + 14, y: top - 24 },
      end: { x: x + colW - 14, y: top - 24 },
      thickness: 0.6,
      color: TEAL,
    });
    const imgArea = { x: x + 14, y: top - 90, width: colW - 28, height: 55 };
    if (img) {
      const ratio = img.width / img.height;
      let w = imgArea.width;
      let h = w / ratio;
      if (h > imgArea.height) {
        h = imgArea.height;
        w = h * ratio;
      }
      d.page.drawImage(img, {
        x: imgArea.x + (imgArea.width - w) / 2,
        y: imgArea.y + (imgArea.height - h) / 2,
        width: w,
        height: h,
      });
    } else {
      const placeholder = "— pendiente de firma —";
      d.page.drawText(placeholder, {
        x: x + colW / 2 - d.italic.widthOfTextAtSize(placeholder, 9) / 2,
        y: top - 60,
        size: 9,
        font: d.italic,
        color: MUTED,
      });
    }
    d.page.drawLine({
      start: { x: x + 30, y: top - 95 },
      end: { x: x + colW - 30, y: top - 95 },
      thickness: 0.8,
      color: TEXT,
    });
    const nw = d.bold.widthOfTextAtSize(name, 10);
    d.page.drawText(name, {
      x: x + colW / 2 - nw / 2,
      y: top - 108,
      size: 10,
      font: d.bold,
      color: TEXT,
    });
    const allExtras = [...extra];
    if (signedDate) allExtras.push(`Firmado el ${signedDate}`);
    allExtras.forEach((e, i) => {
      const ew = d.font.widthOfTextAtSize(e, 8);
      d.page.drawText(e, {
        x: x + colW / 2 - ew / 2,
        y: top - 120 - i * 10,
        size: 8,
        font: d.font,
        color: MUTED,
      });
    });
  }

  column(MARGIN, "POR LA EMPRESA", opts.company.name, [], opts.company.signatureImage, opts.company.signedDate);
  const custExtras: string[] = [];
  if (opts.customer.taxId) custExtras.push(`DNI/CIF: ${opts.customer.taxId}`);
  column(
    MARGIN + colW + 20,
    "EL CLIENTE",
    opts.customer.name,
    custExtras,
    opts.customer.signatureImage,
    opts.customer.signedDate,
  );
  d.cursorY = top - blockH - 14;
}

export function drawFooters(
  d: Doc,
  opts: { companyName: string; refCode: string; generatedAt: string; signedAt: string | null },
): void {
  const pages = d.pdf.getPages();
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN, y: 38 },
      end: { x: PAGE_W - MARGIN, y: 38 },
      thickness: 0.3,
      color: BORDER,
    });
    p.drawText(opts.companyName, {
      x: MARGIN,
      y: 24,
      size: 7.5,
      font: d.bold,
      color: MUTED,
    });
    const center = `Albarán ${opts.refCode}`;
    const cw = d.font.widthOfTextAtSize(center, 7.5);
    p.drawText(center, {
      x: PAGE_W / 2 - cw / 2,
      y: 24,
      size: 7.5,
      font: d.font,
      color: MUTED,
    });
    const pageTxt = `Pág. ${idx + 1} / ${pages.length}`;
    const pw = d.font.widthOfTextAtSize(pageTxt, 7.5);
    p.drawText(pageTxt, {
      x: PAGE_W - MARGIN - pw,
      y: 24,
      size: 7.5,
      font: d.font,
      color: MUTED,
    });
    if (opts.signedAt) {
      const stamp = `Documento firmado el ${opts.signedAt}`;
      const sw = d.bold.widthOfTextAtSize(stamp, 7.5);
      p.drawText(stamp, {
        x: PAGE_W / 2 - sw / 2,
        y: 13,
        size: 7.5,
        font: d.bold,
        color: SUCCESS,
      });
    } else {
      const stamp = `Generado el ${opts.generatedAt}`;
      const sw = d.font.widthOfTextAtSize(stamp, 7);
      p.drawText(stamp, {
        x: PAGE_W / 2 - sw / 2,
        y: 13,
        size: 7,
        font: d.font,
        color: MUTED,
      });
    }
  });
}
