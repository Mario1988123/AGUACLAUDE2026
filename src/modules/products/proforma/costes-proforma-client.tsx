"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileText, Loader2, ScanText, Upload } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { notify } from "@/shared/hooks/use-toast";
import { parsearLineasProforma, parsearNumeroEs, normalizar, type LineaProforma } from "./parser";
import { leerPdfProforma, type ProgresoLectura } from "./lector-pdf";
import { casarProformaAction, guardarCostesProformaAction, type ProductoSelector } from "./actions";

interface FilaRevision {
  linea: LineaProforma;
  productoId: string;
  motivo: string | null;
  coste: string; // euros con coma, editable
  incluir: boolean;
}

const MOTIVO: Record<string, string> = {
  referencia: "por referencia",
  nombre: "por nombre",
  parecido: "parecido, revísalo",
};

function centsAEuros(c: number | null): string {
  if (c == null) return "";
  return (c / 100).toFixed(2).replace(".", ",");
}

// Acepta «12,50», «12.50» y «1.234,56» (antes «12.50» se guardaba como 1250 €).
function eurosACents(s: string): number | null {
  const n = parsearNumeroEs(s);
  if (n == null) return null;
  return Math.round(n * 100);
}

function fmtEur(c: number | null): string {
  if (c == null) return "sin coste";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);
}

export function CostesProformaClient() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [progreso, setProgreso] = useState<ProgresoLectura | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [paginasOcr, setPaginasOcr] = useState(0);
  const [lineasLeidas, setLineasLeidas] = useState(0);
  const [filas, setFilas] = useState<FilaRevision[] | null>(null);
  const [productos, setProductos] = useState<ProductoSelector[]>([]);
  const [guardando, startGuardar] = useTransition();

  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

  async function procesar(f: File) {
    if (f.type && f.type !== "application/pdf") {
      notify.warning("Tiene que ser un PDF");
      return;
    }
    if (f.size > 25 * 1024 * 1024) {
      notify.warning("El PDF pesa demasiado (máx. 25 MB)");
      return;
    }
    setArchivo(f);
    setFilas(null);
    setLeyendo(true);
    try {
      const r = await leerPdfProforma(f, setProgreso);
      setPaginasOcr(r.paginasConOcr);
      setLineasLeidas(r.lineas.length);
      const lineas = parsearLineasProforma(r.lineas);
      if (lineas.length === 0) {
        setFilas([]);
        return;
      }
      const c = await casarProformaAction(
        lineas.map((l) => ({ referencia: l.referencia, descripcion: l.descripcion, texto: l.texto })),
      );
      if (!c.ok) {
        notify.error("No se pudo casar con los productos", c.error);
        return;
      }
      setProductos(c.productos);
      const porId = new Map(c.productos.map((p) => [p.id, p]));
      setFilas(
        lineas.map((l, i) => {
          const cas = c.casamientos[i];
          const prod = cas?.productoId ? porId.get(cas.productoId) : undefined;
          return {
            linea: l,
            productoId: cas?.productoId ?? "",
            motivo: cas?.motivo ?? null,
            coste: centsAEuros(l.precioUnitarioCents),
            // Se marca solo si hay producto y no pisa un coste ya puesto.
            incluir: !!cas?.productoId && (prod?.costeCents == null || prod.costeCents === 0),
          };
        }),
      );
    } catch (e) {
      console.error("[proforma] lectura:", e);
      notify.error("No se pudo leer el PDF", e instanceof Error ? e.message : undefined);
    } finally {
      setLeyendo(false);
      setProgreso(null);
    }
  }

  function cambiar(i: number, cambio: Partial<FilaRevision>) {
    setFilas((fs) => (fs ? fs.map((f, j) => (j === i ? { ...f, ...cambio } : f)) : fs));
  }

  const marcadas = (filas ?? []).filter((f) => f.incluir);

  function guardar() {
    const items: Array<{ productoId: string; costeCents: number }> = [];
    for (const f of marcadas) {
      const c = eurosACents(f.coste);
      if (!f.productoId) {
        notify.warning("Hay una línea marcada sin producto", f.linea.texto);
        return;
      }
      if (c == null || c <= 0) {
        notify.warning("Hay un coste vacío o a cero", f.linea.texto);
        return;
      }
      items.push({ productoId: f.productoId, costeCents: c });
    }
    startGuardar(async () => {
      const r = await guardarCostesProformaAction({ nombreArchivo: archivo?.name ?? "", items });
      if (!r.ok) {
        notify.error("No se pudieron guardar los costes", r.error);
        return;
      }
      notify.success(
        r.guardados === 1 ? "1 coste guardado" : `${r.guardados} costes guardados`,
      );
      setFilas(null);
      setArchivo(null);
      router.refresh();
    });
  }

  const textoProgreso = (() => {
    if (!progreso) return "Leyendo…";
    if (progreso.fase === "abriendo") return "Abriendo el PDF…";
    if (progreso.fase === "texto") return `Leyendo página ${progreso.pagina} de ${progreso.paginas}…`;
    if (progreso.fase === "ocr")
      return `Reconociendo texto escaneado, página ${progreso.pagina} de ${progreso.paginas} (${Math.round((progreso.ocr ?? 0) * 100)} %)…`;
    return "Casi listo…";
  })();

  return (
    <div className="space-y-4">
      {/* Subida */}
      <div className="rounded-2xl border-2 border-dashed bg-card p-4 sm:p-6">
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void procesar(f);
          }}
        />
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-semibold">
              {archivo ? (
                <span className="inline-flex items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{archivo.name}</span>
                </span>
              ) : (
                "Sube la proforma del proveedor en PDF"
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              Se lee en tu dispositivo; el PDF no se guarda en ningún sitio.
            </p>
          </div>
          <Button onClick={() => inputRef.current?.click()} disabled={leyendo || guardando} className="h-11 w-full sm:w-auto">
            {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {archivo ? "Elegir otro PDF" : "Elegir PDF"}
          </Button>
        </div>
        {leyendo && (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Loader2 className="h-4 w-4 animate-spin" /> {textoProgreso}
          </p>
        )}
      </div>

      {paginasOcr > 0 && filas && (
        <div className="flex gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          <ScanText className="h-5 w-5 shrink-0" />
          <p>
            {paginasOcr === 1 ? "Una página estaba escaneada" : `${paginasOcr} páginas estaban escaneadas`} y se ha leído con
            reconocimiento de texto, que se equivoca más. <strong>Revisa bien los precios.</strong>
          </p>
        </div>
      )}

      {filas && filas.length === 0 && (
        <div className="rounded-xl border bg-muted/30 p-4 text-sm">
          No se ha encontrado ninguna línea con precio
          {lineasLeidas === 0 ? " (el PDF no tiene texto legible)" : ` entre ${lineasLeidas} líneas leídas`}.
          Pon los costes a mano desde la ficha de cada producto.
        </div>
      )}

      {filas && filas.length > 0 && (
        <>
          <p className="text-sm text-muted-foreground">
            {filas.length} línea(s) con precio. Revisa el producto y el <strong>coste por unidad sin IVA</strong> de cada
            una; solo se guardan las marcadas. Si la línea trae descuento, el coste ya va descontado.
          </p>
          <ul className="space-y-3">
            {filas.map((f, i) => {
              const prod = f.productoId ? productoPorId.get(f.productoId) : undefined;
              const yaTieneCoste = prod?.costeCents != null && prod.costeCents > 0;
              return (
                <li key={f.linea.idx} className="rounded-2xl border bg-card p-3 sm:p-4">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={f.incluir}
                      onChange={(e) => cambiar(i, { incluir: e.target.checked })}
                      className="mt-1 h-5 w-5 shrink-0"
                      aria-label="Guardar esta línea"
                    />
                    <span className="min-w-0 text-xs text-muted-foreground break-words">{f.linea.texto}</span>
                  </label>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
                    <SelectorProducto
                      productos={productos}
                      valor={f.productoId}
                      onCambiar={(id) =>
                        cambiar(i, {
                          productoId: id,
                          motivo: null,
                          incluir: !!id && f.incluir,
                        })
                      }
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-medium">Coste/ud sin IVA (€)</span>
                      <Input
                        inputMode="decimal"
                        value={f.coste}
                        onChange={(e) => cambiar(i, { coste: e.target.value })}
                        className="h-11 text-base tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {f.motivo && <span>Casado {MOTIVO[f.motivo] ?? f.motivo}</span>}
                    {f.linea.cantidad != null && <span>Cantidad en la proforma: {f.linea.cantidad}</span>}
                    {f.linea.confianza !== "alta" && <span>Precio leído con poca seguridad</span>}
                  </div>
                  {yaTieneCoste && (
                    <p className="mt-2 flex items-center gap-1 text-xs font-medium text-warning-foreground">
                      <AlertTriangle className="h-3.5 w-3.5" /> Ya tiene coste ({fmtEur(prod!.costeCents)}). Márcala solo si
                      quieres sobrescribirlo.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="sticky bottom-0 -mx-1 flex items-center justify-between gap-3 border-t bg-background/95 px-1 py-3 backdrop-blur">
            <span className="text-sm">{marcadas.length} marcada(s)</span>
            <Button onClick={guardar} disabled={guardando || marcadas.length === 0} className="h-11">
              {guardando ? "Guardando…" : "Guardar costes"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Buscador + lista de productos. Nativo para que en el móvil sea cómodo. */
function SelectorProducto({
  productos,
  valor,
  onCambiar,
}: {
  productos: ProductoSelector[];
  valor: string;
  onCambiar: (id: string) => void;
}) {
  const [busca, setBusca] = useState("");
  const filtrados = useMemo(() => {
    const q = normalizar(busca);
    if (!q) return productos;
    return productos.filter(
      (p) => p.id === valor || normalizar(`${p.nombre} ${p.referencia ?? ""}`).includes(q),
    );
  }, [busca, productos, valor]);

  return (
    <div className="min-w-0 space-y-1">
      <span className="text-xs font-medium">Producto</span>
      <Input
        placeholder="Buscar producto…"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        className="h-11 text-base"
      />
      <select
        value={valor}
        onChange={(e) => onCambiar(e.target.value)}
        className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
        aria-label="Producto"
      >
        <option value="">— Sin producto —</option>
        {filtrados.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre}
            {p.referencia ? ` · ${p.referencia}` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}
