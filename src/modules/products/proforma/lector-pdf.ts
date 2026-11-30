"use client";

/**
 * Extrae las líneas de texto de un PDF EN EL NAVEGADOR (sin servidor ni API de
 * pago):
 *   - pdfjs-dist saca el texto de cada página;
 *   - si una página no tiene texto (PDF escaneado), se dibuja en un canvas y se
 *     pasa por tesseract.js en español (OCR gratuito, menos fiable).
 *
 * Worker de pdfjs: se usa `new URL(..., import.meta.url)`, que webpack (Next 15)
 * detecta y emite como fichero estático con hash. Así el worker siempre va en
 * la misma versión que la librería y no hay que copiar nada a public/.
 * Se usa la build `legacy` porque la moderna exige navegadores muy recientes
 * (Safari de iPhones antiguos se quedaría fuera).
 *
 * tesseract.js descarga su motor y el idioma «spa» de su CDN pública
 * (jsdelivr) la primera vez; el navegador lo guarda en caché.
 */

import { agruparEnLineas } from "./parser";

export interface ProgresoLectura {
  fase: "abriendo" | "texto" | "ocr" | "hecho";
  pagina: number;
  paginas: number;
  /** 0–1 dentro del OCR de la página actual. */
  ocr?: number;
}

export interface ResultadoLectura {
  lineas: string[];
  paginas: number;
  paginasConOcr: number;
}

/** Menos de esto en una página = la consideramos escaneada. */
const MIN_CARACTERES_TEXTO = 20;
/** Tope de páginas: una proforma no tiene 50. Evita colgar el móvil. */
const MAX_PAGINAS = 20;

export async function leerPdfProforma(
  archivo: File,
  alProgresar?: (p: ProgresoLectura) => void,
): Promise<ResultadoLectura> {
  alProgresar?.({ fase: "abriendo", pagina: 0, paginas: 0 });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Worker servido desde public/pdfjs (copia de node_modules/pdfjs-dist/legacy/
  // build/pdf.worker.min.mjs): evita depender de cómo empaqueta webpack el .mjs.
  // pdfjs-dist va FIJADO en package.json; si se actualiza, hay que volver a
  // copiar el worker (si no coinciden las versiones, pdfjs da error).
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";

  const datos = new Uint8Array(await archivo.arrayBuffer());
  const tarea = pdfjs.getDocument({ data: datos });
  const doc = await tarea.promise;
  const paginas = Math.min(doc.numPages, MAX_PAGINAS);
  const lineas: string[] = [];
  let paginasConOcr = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let ocr: any = null;
  // El logger de tesseract se crea una vez: lee la página por esta variable.
  let paginaOcr = 0;

  try {
    for (let n = 1; n <= paginas; n++) {
      alProgresar?.({ fase: "texto", pagina: n, paginas });
      const pagina = await doc.getPage(n);
      const contenido = await pagina.getTextContent();
      const trozos: Array<{ texto: string; x: number; y: number }> = [];
      for (const item of contenido.items) {
        if (!("str" in item)) continue;
        trozos.push({ texto: item.str, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0 });
      }
      const caracteres = trozos.reduce((s, t) => s + t.texto.trim().length, 0);

      if (caracteres >= MIN_CARACTERES_TEXTO) {
        lineas.push(...agruparEnLineas(trozos));
        continue;
      }

      // Página escaneada → OCR.
      paginasConOcr++;
      alProgresar?.({ fase: "ocr", pagina: n, paginas, ocr: 0 });
      const vista = pagina.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vista.width);
      canvas.height = Math.floor(vista.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      await pagina.render({ canvas, canvasContext: ctx, viewport: vista }).promise;

      if (!ocr) {
        const { createWorker } = await import("tesseract.js");
        ocr = await createWorker("spa", 1, {
          logger: (m: { status: string; progress: number }) => {
            if (m.status === "recognizing text") {
              alProgresar?.({ fase: "ocr", pagina: paginaOcr, paginas, ocr: m.progress });
            }
          },
        });
      }
      paginaOcr = n;
      const r = await ocr.recognize(canvas);
      const texto: string = r?.data?.text ?? "";
      lineas.push(
        ...texto
          .split(/\r?\n/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter((l) => l.length > 0),
      );
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    if (ocr) await ocr.terminate().catch(() => undefined);
    // pdfjs 6: se cierra la tarea de carga (libera el documento y el worker).
    await tarea.destroy().catch(() => undefined);
  }

  alProgresar?.({ fase: "hecho", pagina: paginas, paginas });
  return { lineas, paginas, paginasConOcr };
}
