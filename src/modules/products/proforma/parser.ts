/**
 * Lector de proformas (lógica pura, sin navegador ni BD).
 *
 * Recibe las líneas de texto de un PDF (sacadas con pdfjs o con OCR) y
 * devuelve las líneas que parecen de producto: referencia, descripción,
 * cantidad y precio unitario. Después, `casarLineasConProductos` propone el
 * producto de la empresa que corresponde a cada línea.
 *
 * Es tolerante a propósito: no conocemos el formato exacto de las proformas
 * (2026-11-30, sin PDF de ejemplo), así que todo lo que salga se revisa a mano
 * en la pantalla antes de guardar.
 */

export interface LineaProforma {
  /** Índice estable para la UI. */
  idx: number;
  /** Texto original de la línea, tal cual salió del PDF. */
  texto: string;
  referencia: string | null;
  descripcion: string;
  cantidad: number | null;
  /** Precio unitario NETO en céntimos (importe / cantidad si se pudo calcular). */
  precioUnitarioCents: number | null;
  /** Cómo se sacó el precio: alta = cuadra cantidad × precio = importe. */
  confianza: "alta" | "media" | "baja";
}

export interface ProductoCasable {
  id: string;
  name: string;
  internal_reference: string | null;
  supplier_reference: string | null;
  manufacturer_model: string | null;
  cost_cents: number | null;
}

export interface Casamiento {
  productoId: string | null;
  motivo: "referencia" | "nombre" | "parecido" | null;
}

// ---------------------------------------------------------------------------
// Números en formato español (1.234,56) y tolerancia al inglés (1,234.56)
// ---------------------------------------------------------------------------

/** Convierte "1.234,56", "1234,56", "12,5", "1,234.56", "185.00" o "1.234" a número. */
export function parsearNumeroEs(bruto: string): number | null {
  let s = bruto.trim().replace(/[€\s]/g, "").replace(/EUR$/i, "");
  if (!s) return null;
  let negativo = false;
  if (s.startsWith("-")) {
    negativo = true;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const ultComa = s.lastIndexOf(",");
  const ultPunto = s.lastIndexOf(".");
  let normal: string;
  if (ultComa >= 0 && ultPunto >= 0) {
    // El último separador es el decimal.
    normal =
      ultComa > ultPunto
        ? s.replace(/\./g, "").replace(",", ".")
        : s.replace(/,/g, "");
  } else if (ultComa >= 0) {
    // Solo comas: si hay varias, son de miles (1,234,567); si hay una, decimal.
    normal = (s.match(/,/g) ?? []).length > 1 ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (ultPunto >= 0) {
    // Solo puntos: «1.234» o «1.234.567» son miles; «185.00» o «12.5» son decimales.
    normal = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
    if ((normal.match(/\./g) ?? []).length > 1) return null;
  } else {
    normal = s;
  }
  const n = Number(normal);
  if (!Number.isFinite(n)) return null;
  return negativo ? -n : n;
}

/** Normaliza texto para comparar: mayúsculas, sin tildes, solo letras y números. */
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

/** Referencia compacta: sin espacios, guiones ni puntos («HO-1125» → «HO1125»). */
export function compactarReferencia(s: string): string {
  return normalizar(s).replace(/\s+/g, "");
}

// ---------------------------------------------------------------------------
// Líneas
// ---------------------------------------------------------------------------

/** Palabras que marcan una línea de totales, cabecera o pie: nunca es producto. */
const PALABRAS_NO_PRODUCTO = [
  "TOTAL",
  "SUBTOTAL",
  "BASE IMPONIBLE",
  "IVA",
  "I V A",
  "RECARGO",
  "PORTES",
  "TRANSPORTE",
  "ENVIO",
  "FORMA DE PAGO",
  "VENCIMIENTO",
  "PAGINA",
  "IBAN",
  "CIF",
  "NIF",
  "TELEFONO",
  "FECHA",
  "SUMA",
];

/** Token numérico: importe, cantidad o porcentaje. */
const RE_NUMERO = /^-?\d[\d.,]*(?:€|%)?$/;
const RE_FECHA = /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/;

interface TokenNum {
  pos: number;
  valor: number;
  decimales: boolean;
  porcentaje: boolean;
}

function esCodigo(tok: string): boolean {
  // Una referencia lleva al menos un dígito y suele ir en mayúsculas: HO1125, OSM-200, 70.120.01
  if (tok.length < 3 || tok.length > 24) return false;
  if (!/\d/.test(tok)) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9.\-_/]*$/.test(tok)) return false;
  // Un importe suelto («185,00») no es una referencia.
  if (/^[\d.,]+$/.test(tok) && /[.,]\d{2}$/.test(tok)) return false;
  return true;
}

function centimos(n: number): number {
  return Math.round(n * 100);
}

function cuadra(a: number, b: number): boolean {
  if (b === 0) return a === 0;
  return Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.005);
}

/**
 * Lee una línea de texto. Devuelve null si no parece de producto.
 */
export function parsearLinea(texto: string, idx: number): LineaProforma | null {
  const limpio = texto.replace(/\s+/g, " ").trim();
  if (limpio.length < 4) return null;
  const norm = ` ${normalizar(limpio)} `;
  if (PALABRAS_NO_PRODUCTO.some((p) => norm.includes(` ${p} `))) return null;

  const tokens = limpio.split(" ");
  const nums: TokenNum[] = [];
  tokens.forEach((t, pos) => {
    const tok = t.replace(/^[(]|[)]$/g, "");
    if (RE_FECHA.test(tok)) return;
    if (!RE_NUMERO.test(tok)) return;
    const porcentaje = tok.endsWith("%");
    const valor = parsearNumeroEs(tok.replace(/[%€]$/, ""));
    if (valor == null) return;
    nums.push({ pos, valor, decimales: /[.,]\d{1,2}(€|%)?$/.test(tok), porcentaje });
  });

  // Solo cuentan los números del final de la línea (las columnas de cantidad,
  // precio, descuento e importe); los de la descripción («Ósmosis 5 etapas») no.
  const finales: TokenNum[] = [];
  for (let i = nums.length - 1; i >= 0; i--) {
    const n = nums[i]!;
    const siguientePos = finales.length > 0 ? finales[0]!.pos : tokens.length;
    // Se admite una palabra suelta entre columnas («ud», «uds», «€»).
    if (siguientePos - n.pos > 2) break;
    finales.unshift(n);
  }
  const importes = finales.filter((n) => n.decimales && !n.porcentaje && n.valor > 0);
  if (importes.length === 0) return null;

  // Referencia: primer token con pinta de código antes de los números finales.
  const primeraPosNum = finales.length > 0 ? finales[0]!.pos : tokens.length;
  let referencia: string | null = null;
  let inicioDesc = 0;
  for (let i = 0; i < Math.min(primeraPosNum, 2); i++) {
    if (esCodigo(tokens[i]!)) {
      referencia = tokens[i]!;
      inicioDesc = i + 1;
      break;
    }
  }
  // La descripción llega hasta el primer número que de verdad es una columna
  // (cantidad o precio); los de antes («5 etapas») son parte del texto.
  const desc = (fin: number) => tokens.slice(inicioDesc, Math.max(fin, inicioDesc)).join(" ").trim();
  if (desc(primeraPosNum).length < 2 && desc(tokens.length).length < 2 && !referencia) return null;

  const candidatos = finales.filter((n) => !n.porcentaje && n.valor > 0);
  const descuento = finales.find((n) => n.porcentaje)?.valor ?? null;

  // 1) Buscar cantidad × precio (× descuento) = importe, en el orden de las columnas.
  for (let a = 0; a < candidatos.length; a++) {
    for (let b = a + 1; b < candidatos.length; b++) {
      for (let c = b + 1; c < candidatos.length; c++) {
        const q = candidatos[a]!.valor;
        const p = candidatos[b]!.valor;
        const t = candidatos[c]!.valor;
        const factor = descuento != null && descuento > 0 && descuento < 100 ? 1 - descuento / 100 : 1;
        if (q > 0 && (cuadra(q * p, t) || cuadra(q * p * factor, t))) {
          return {
            idx,
            texto: limpio,
            referencia,
            descripcion: desc(candidatos[a]!.pos),
            cantidad: q,
            // Coste real = lo que se paga por unidad, con el descuento ya aplicado.
            precioUnitarioCents: centimos(t / q),
            confianza: "alta",
          };
        }
      }
    }
  }

  // 2) Sin cuadre: si hay una cantidad entera delante y dos importes, el
  //    primero es el precio y el último el importe.
  if (importes.length >= 2) {
    const precio = importes[0]!;
    const total = importes[importes.length - 1]!;
    const cantidadTok = candidatos.find((n) => n.pos < precio.pos && !n.decimales);
    const q = cantidadTok?.valor ?? (precio.valor > 0 ? Math.round(total.valor / precio.valor) : null);
    return {
      idx,
      texto: limpio,
      referencia,
      descripcion: desc(cantidadTok?.pos ?? precio.pos),
      cantidad: q && q > 0 ? q : null,
      precioUnitarioCents: centimos(precio.valor),
      confianza: "media",
    };
  }

  // 3) Un solo importe: se toma como precio unitario.
  const cantidadTok = candidatos.find((n) => !n.decimales && n.pos < importes[0]!.pos);
  return {
    idx,
    texto: limpio,
    referencia,
    descripcion: desc(cantidadTok?.pos ?? importes[0]!.pos),
    cantidad: cantidadTok?.valor ?? null,
    precioUnitarioCents: centimos(importes[0]!.valor),
    confianza: "baja",
  };
}

/** Lee todas las líneas y se queda con las que parecen de producto. */
export function parsearLineasProforma(lineas: string[]): LineaProforma[] {
  const out: LineaProforma[] = [];
  for (const l of lineas) {
    const r = parsearLinea(l, out.length);
    if (r) out.push(r);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Casar con productos
// ---------------------------------------------------------------------------

function palabras(s: string): Set<string> {
  return new Set(
    normalizar(s)
      .split(" ")
      .filter((w) => w.length >= 2),
  );
}

/**
 * Propone un producto para cada línea. Orden de preferencia:
 *   1. referencia (interna, de proveedor o modelo del fabricante) igual;
 *   2. una referencia del producto aparece en el texto de la línea;
 *   3. el nombre del producto aparece entero en la descripción (el más largo gana);
 *   4. parecido por palabras (≥ 60 % del nombre del producto).
 */
export function casarLineasConProductos(
  lineas: Array<Pick<LineaProforma, "referencia" | "descripcion" | "texto">>,
  productos: ProductoCasable[],
): Casamiento[] {
  const porRef = new Map<string, string>();
  for (const p of productos) {
    for (const r of [p.internal_reference, p.supplier_reference, p.manufacturer_model]) {
      if (!r) continue;
      const k = compactarReferencia(r);
      if (k.length >= 3 && !porRef.has(k)) porRef.set(k, p.id);
    }
  }

  return lineas.map((l) => {
    if (l.referencia) {
      const id = porRef.get(compactarReferencia(l.referencia));
      if (id) return { productoId: id, motivo: "referencia" };
    }
    const textoCompacto = ` ${normalizar(l.texto)} `;
    for (const [ref, id] of porRef) {
      if (ref.length >= 4 && textoCompacto.replace(/\s+/g, " ").includes(` ${ref} `)) {
        return { productoId: id, motivo: "referencia" };
      }
    }

    const desc = ` ${normalizar(l.descripcion || l.texto)} `;
    let mejor: { id: string; largo: number } | null = null;
    for (const p of productos) {
      const n = normalizar(p.name);
      if (n.length < 4) continue;
      if (desc.includes(` ${n} `) && (!mejor || n.length > mejor.largo)) {
        mejor = { id: p.id, largo: n.length };
      }
    }
    if (mejor) return { productoId: mejor.id, motivo: "nombre" };

    const pd = palabras(l.descripcion || l.texto);
    let mejorParecido: { id: string; nota: number } | null = null;
    for (const p of productos) {
      const pn = palabras(p.name);
      if (pn.size === 0) continue;
      let comunes = 0;
      for (const w of pn) if (pd.has(w)) comunes++;
      const nota = comunes / pn.size;
      if (nota >= 0.6 && (!mejorParecido || nota > mejorParecido.nota)) {
        mejorParecido = { id: p.id, nota };
      }
    }
    if (mejorParecido) return { productoId: mejorParecido.id, motivo: "parecido" };
    return { productoId: null, motivo: null };
  });
}

/**
 * Agrupa trozos de texto de pdfjs en líneas por su altura (y) y los ordena de
 * izquierda a derecha. `tolerancia` en puntos del PDF.
 */
export function agruparEnLineas(
  trozos: Array<{ texto: string; x: number; y: number }>,
  tolerancia = 3,
): string[] {
  const ordenados = trozos
    .filter((t) => t.texto.trim().length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const filas: Array<{ y: number; trozos: Array<{ texto: string; x: number }> }> = [];
  for (const t of ordenados) {
    const fila = filas.find((f) => Math.abs(f.y - t.y) <= tolerancia);
    if (fila) fila.trozos.push({ texto: t.texto, x: t.x });
    else filas.push({ y: t.y, trozos: [{ texto: t.texto, x: t.x }] });
  }
  return filas
    .sort((a, b) => b.y - a.y)
    .map((f) =>
      f.trozos
        .sort((a, b) => a.x - b.x)
        .map((t) => t.texto.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((l) => l.length > 0);
}
