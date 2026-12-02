"use client";

/**
 * Fase 14 (B.3.5): «Añadir otra dirección de entrega» en el paso 1. Solo con
 * el interruptor `multi_direccion` y el cliente ya creado. Guarda al momento
 * con la acción de siempre (`upsertAddressSafeAction`) y `is_primary: false`:
 * la principal no cambia. Después, en «Tarifas» cada línea puede ir a ella.
 */

import { useRef, useState } from "react";
import { MapPin, Plus } from "lucide-react";
import { upsertAddressSafeAction } from "@/modules/addresses/actions";
import { BloqueDireccion, type BloqueDireccionRef } from "./bloque-direccion";
import { BotonTipo, CLASE_CAMPO, Campo } from "./campos";
import { TIPOS_DIRECCION, direccionVacia, entradaDireccion, erroresDireccion, type DireccionForm } from "./paso-datos";

export function NuevaDireccionEntrega({ customerId }: { customerId: string }) {
  const [abierta, setAbierta] = useState(false);
  const [dir, setDir] = useState<DireccionForm>(() => direccionVacia("other"));
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardadas, setGuardadas] = useState<string[]>([]);
  const ref = useRef<BloqueDireccionRef | null>(null);

  const errores = erroresDireccion(dir);
  const errorDe = (c: "calle" | "cp" | "poblacion") =>
    intentado ? (errores.find((e) => e.campo === c)?.texto ?? null) : null;

  async function guardar() {
    setIntentado(true);
    if (errores.length > 0) return;
    setGuardando(true);
    setError(null);
    try {
      const r = await upsertAddressSafeAction({
        ...entradaDireccion(dir, false),
        kind: dir.kind,
        is_primary: false,
        customer_id: customerId,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const texto = [dir.label.trim(), [dir.calle.trim(), dir.numero.trim()].filter(Boolean).join(", "), dir.poblacion.trim()]
        .filter(Boolean)
        .join(" · ");
      setGuardadas((g) => [...g, texto]);
      setDir(direccionVacia("other"));
      setIntentado(false);
      // Sin router.refresh(): no se pierde lo que se esté editando en el paso;
      // «Tarifas» vuelve a leer las direcciones al entrar.
      setAbierta(false);
    } catch {
      setError("No se pudo conectar con el servidor.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="mt-4 space-y-3">
      {guardadas.length > 0 && (
        <ul className="space-y-1">
          {guardadas.map((t, i) => (
            <li key={i} className="flex items-start gap-1.5 text-sm text-foreground">
              <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">Añadida: {t}</span>
            </li>
          ))}
        </ul>
      )}
      {!abierta ? (
        <button
          type="button"
          onClick={() => setAbierta(true)}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border px-3 text-base font-medium text-foreground hover:bg-muted"
        >
          <Plus aria-hidden className="h-5 w-5" />
          Añadir otra dirección de entrega
        </button>
      ) : (
        <div className="space-y-4 rounded-xl border border-border p-3">
          <p className="text-sm font-medium text-foreground">Otra dirección de entrega</p>
          <div role="radiogroup" aria-label="Tipo de la otra dirección" className="flex flex-wrap gap-2">
            {TIPOS_DIRECCION.map((t) => (
              <BotonTipo
                key={t.kind}
                marcado={dir.kind === t.kind}
                onClick={() => setDir((d) => ({ ...d, kind: t.kind }))}
                className="flex-1 basis-[6.5rem] px-3"
              >
                {t.texto}
              </BotonTipo>
            ))}
          </div>
          <Campo id="pd-otra-nombre" etiqueta="Nombre de la dirección" opcional>
            <input
              id="pd-otra-nombre"
              value={dir.label}
              onChange={(e) => setDir((d) => ({ ...d, label: e.target.value }))}
              autoCapitalize="sentences"
              placeholder="P. ej. Segunda vivienda"
              className={CLASE_CAMPO}
            />
          </Campo>
          <BloqueDireccion
            ref={ref}
            idBase="pd-otra"
            valor={dir}
            onCambio={(p) => setDir((d) => ({ ...d, ...p }))}
            errores={{ calle: errorDe("calle"), cp: errorDe("cp"), poblacion: errorDe("poblacion") }}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button
              type="button"
              onClick={guardar}
              disabled={guardando}
              className="min-h-12 flex-1 rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground disabled:opacity-60"
            >
              {guardando ? "Guardando…" : "Guardar dirección"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAbierta(false);
                setError(null);
                setIntentado(false);
              }}
              className="min-h-12 flex-1 rounded-xl border border-border px-4 text-base font-medium text-foreground hover:bg-muted"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
