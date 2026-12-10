"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  buscarProductosAction,
  type FiltrosBusquedaProducto,
  type ProductoEncontrado,
} from "./buscar-productos-actions";
import { MIN_CARACTERES } from "./buscar-productos-logica";

/**
 * Buscador de productos con búsqueda en servidor (C3, 2026-12-04). Un único
 * componente para todos los sitios donde antes había un <select> con el
 * catálogo entero (que se quedaba en 1000 productos).
 *
 * Cerrado enseña el producto elegido; al tocarlo se abre un campo de búsqueda
 * (nombre, referencia interna o de proveedor, código de barras) con hasta 20
 * resultados. Debounce de 250 ms y respuestas viejas descartadas.
 * Objetivos táctiles de 44 px y texto de 16 px (sin zoom en iPhone).
 */

const ESPERA_MS = 250;

export interface BuscadorProductoProps {
  /** Producto elegido (nombre para enseñarlo cerrado). */
  valor: { id: string; nombre: string } | null;
  onElegir: (p: ProductoEncontrado) => void;
  /** Filtros que se mandan al servidor (modalidad de plan, sin variantes…). */
  filtros?: Omit<FiltrosBusquedaProducto, "q">;
  placeholder?: string;
  etiqueta?: string;
  disabled?: boolean;
  className?: string;
}

export function BuscadorProducto({
  valor,
  onElegir,
  filtros,
  placeholder = "Buscar producto…",
  etiqueta = "Producto",
  disabled,
  className,
}: BuscadorProductoProps) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<ProductoEncontrado[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activo, setActivo] = useState(0);
  const secuencia = useRef(0);
  const contenedor = useRef<HTMLDivElement>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const idLista = useId();
  // Los filtros llegan como objeto nuevo en cada render: se comparan por valor.
  const clave = JSON.stringify(filtros ?? {});

  useEffect(() => {
    if (!abierto) return;
    const q = texto.trim();
    const n = ++secuencia.current;
    if (q.length < MIN_CARACTERES) {
      setResultados([]);
      setCargando(false);
      setError(null);
      return;
    }
    setCargando(true);
    const t = setTimeout(() => {
      buscarProductosAction({ ...(JSON.parse(clave) as Omit<FiltrosBusquedaProducto, "q">), q })
        .then((r) => {
          if (n !== secuencia.current) return;
          if (r.ok) {
            setResultados(r.productos);
            setError(null);
          } else {
            setResultados([]);
            setError(r.error);
          }
          setActivo(0);
        })
        .catch(() => {
          if (n === secuencia.current) setError("No se pudo buscar. Revisa la conexión.");
        })
        .finally(() => {
          if (n === secuencia.current) setCargando(false);
        });
    }, ESPERA_MS);
    return () => clearTimeout(t);
  }, [texto, abierto, clave]);

  useEffect(() => {
    if (abierto) entrada.current?.focus();
  }, [abierto]);

  function cerrar() {
    setAbierto(false);
    setTexto("");
    setResultados([]);
    setError(null);
  }

  function elegir(p: ProductoEncontrado) {
    onElegir(p);
    cerrar();
  }

  if (!abierto) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setAbierto(true)}
        aria-label={`${etiqueta}: ${valor?.nombre ?? "sin elegir"}. Pulsa para buscar otro`}
        className={cn(
          "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-base disabled:opacity-50",
          className,
        )}
      >
        <span className={cn("min-w-0 flex-1 truncate", !valor && "text-muted-foreground")}>
          {valor?.nombre ?? placeholder}
        </span>
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    );
  }

  const q = texto.trim();
  const opcionActiva = resultados[activo];

  return (
    <div
      ref={contenedor}
      className={cn("relative w-full min-w-0", className)}
      onBlur={(e) => {
        if (!contenedor.current?.contains(e.relatedTarget as Node | null)) cerrar();
      }}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          ref={entrada}
          type="search"
          role="combobox"
          aria-label={etiqueta}
          aria-expanded={resultados.length > 0}
          aria-controls={idLista}
          aria-autocomplete="list"
          aria-activedescendant={opcionActiva ? `${idLista}-${opcionActiva.id}` : undefined}
          value={texto}
          placeholder="Nombre, referencia o código de barras"
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              cerrar();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setActivo((i) => Math.min(i + 1, Math.max(resultados.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActivo((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (opcionActiva) elegir(opcionActiva);
            }
          }}
          className="h-11 w-full rounded-md border border-input bg-background pl-9 pr-11 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button
          type="button"
          onClick={cerrar}
          aria-label="Cerrar búsqueda"
          className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          {cargando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <X className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      <div
        // Safari (Mac, iPhone y la app iOS) no da el foco a un botón al
        // pulsarlo: el input se desenfocaba con relatedTarget nulo, el onBlur
        // cerraba la lista en el mousedown y el clic en el resultado se perdía
        // («queremos marcar Essential y no se marca», Infinity 2026-12-10).
        // Sin mousedown por defecto el foco se queda en el input y el clic llega.
        onMouseDown={(e) => e.preventDefault()}
        className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-lg"
      >
        {q.length < MIN_CARACTERES ? (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">
            Escribe al menos {MIN_CARACTERES} letras del nombre, la referencia o el código de barras.
          </p>
        ) : error ? (
          <p className="px-3 py-2.5 text-sm text-destructive">{error}</p>
        ) : !cargando && resultados.length === 0 ? (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">Ningún producto coincide con «{q}».</p>
        ) : (
          <ul id={idLista} role="listbox" aria-label={`Resultados de ${etiqueta.toLowerCase()}`}>
            {resultados.map((p, i) => {
              const detalle = [p.referencia, p.refProveedor, p.codigoBarras].filter(Boolean).join(" · ");
              return (
                <li key={p.id} id={`${idLista}-${p.id}`} role="option" aria-selected={i === activo}>
                  <button
                    type="button"
                    onMouseEnter={() => setActivo(i)}
                    onClick={() => elegir(p)}
                    className={cn(
                      "flex min-h-11 w-full flex-col justify-center px-3 py-1.5 text-left",
                      i === activo ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
                      valor?.id === p.id && "font-semibold",
                    )}
                  >
                    <span className="text-sm leading-tight">{p.nombre}</span>
                    {detalle && <span className="text-xs text-muted-foreground">{detalle}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
