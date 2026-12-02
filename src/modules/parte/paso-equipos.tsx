"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Camera, Check, CloudOff, RotateCw, Truck, Warehouse } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Spinner } from "@/shared/ui/spinner";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { CLASE_CAMPO } from "@/modules/asistente/campos";
import { compressImage } from "@/modules/installations/media-compress";
import { setInstallationItemSerialAction } from "@/modules/installations/wizard-actions";
import { uploadInstallationPhotoAction, type InstallationPhoto } from "@/modules/installations/client-actions";
import type { DatosParte, ItemParte } from "./datos-servidor";
import { lineaOrigen } from "./estado";
import { PULSACION } from "./cabecera-parte";

export type CategoriaFoto = "equipment" | "connection" | "extra" | "damage";

export const ETIQUETA_CATEGORIA: Record<string, string> = {
  equipment: "Equipo",
  connection: "Conexión",
  extra: "Otra",
  damage: "Desperfecto",
};

/** Foto hecha en este dispositivo: se queda aunque falle la subida. */
export type FotoLocal = {
  clave: string;
  categoria: CategoriaFoto;
  archivo: File;
  vista: string;
  estado: "subiendo" | "error";
  error?: string;
};

// ---------------------------------------------------------------------------
// Nº de serie: se guarda al salir del campo (arregla B13)
// ---------------------------------------------------------------------------

type EstadoSerie = { valor: string; guardado: string; estado: "quieto" | "guardando" | "guardado" | "error"; error?: string };

function TarjetaEquipo({
  item,
  origen,
  serie,
  onSerie,
  onGuardar,
}: {
  item: ItemParte;
  origen: DatosParte["origen"];
  serie: EstadoSerie;
  onSerie: (v: string) => void;
  onGuardar: () => void;
}) {
  const linea = lineaOrigen({ principal: origen.principal, hay: origen.hay[item.productId] ?? 0, necesita: item.cantidad });
  const Icono = linea.falta ? AlertTriangle : origen.principal?.esFurgoneta ? Truck : Warehouse;
  const id = `serie-${item.id}`;
  return (
    <TarjetaAsistente>
      <p className="text-base font-semibold text-foreground">
        {item.nombre}
        <span className="font-normal text-muted-foreground"> · {item.cantidad === 1 ? "1 ud." : `${item.cantidad} uds.`}</span>
      </p>
      <p className={cn("mt-1 flex items-start gap-2 text-sm", linea.falta ? "text-foreground" : "text-muted-foreground")}>
        <Icono aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", linea.falta ? "text-amber-600" : "text-muted-foreground")} />
        <span className="tabular-nums">{linea.texto}</span>
      </p>
      <div className="mt-3 space-y-1.5">
        <label htmlFor={id} className="block text-sm font-medium text-foreground">
          Nº de serie <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <input
          id={id}
          value={serie.valor}
          onChange={(e) => onSerie(e.target.value.toUpperCase())}
          onBlur={onGuardar}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          className={cn(CLASE_CAMPO, "font-mono tracking-wide")}
          aria-describedby={`${id}-estado`}
        />
        <p id={`${id}-estado`} className="min-h-5 text-sm" aria-live="polite">
          {serie.estado === "guardando" && <span className="text-muted-foreground">Guardando…</span>}
          {serie.estado === "guardado" && (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Check aria-hidden className="h-4 w-4 text-success" />
              Guardado
            </span>
          )}
          {serie.estado === "error" && (
            <span className="flex flex-wrap items-center gap-x-2 font-medium text-destructive">
              No se ha guardado
              <button type="button" onClick={onGuardar} className="min-h-12 px-1 underline underline-offset-2">
                Reintentar
              </button>
            </span>
          )}
        </p>
        {item.cantidad > 1 && (
          <p className="text-sm text-muted-foreground">Con varias unidades, solo la primera lleva el nº de serie.</p>
        )}
      </div>
    </TarjetaAsistente>
  );
}

// ---------------------------------------------------------------------------
// Paso 3 · Equipos y fotos
// ---------------------------------------------------------------------------

/**
 * Fotos hechas en este dispositivo (Regla de la Foto que no se Repite). Vive
 * en el padre para que cambiar de paso no pierda una foto sin subir. Si se
 * recarga la página, sí se pierden: no hay cola sin conexión en este plan.
 */
export function useFotosParte(installationId: string, onFotoSubida: (f: InstallationPhoto) => void) {
  const [locales, setLocales] = useState<FotoLocal[]>([]);
  const vistas = useRef<string[]>([]);

  useEffect(() => {
    const lista = vistas.current;
    return () => lista.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  async function subir(foto: FotoLocal) {
    setLocales((l) => l.map((x) => (x.clave === foto.clave ? { ...x, estado: "subiendo", error: undefined } : x)));
    const fd = new FormData();
    fd.append("file", foto.archivo);
    fd.append("installation_id", installationId);
    fd.append("category", foto.categoria);
    const r = await uploadInstallationPhotoAction(fd).catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : "Sin conexión",
    }));
    if (r.ok) {
      setLocales((l) => l.filter((x) => x.clave !== foto.clave));
      onFotoSubida(r.photo);
    } else {
      setLocales((l) => l.map((x) => (x.clave === foto.clave ? { ...x, estado: "error", error: r.error } : x)));
    }
  }

  async function hacerFoto(categoria: CategoriaFoto, archivo: File | undefined) {
    if (!archivo) return;
    // Comprimida en el dispositivo; si no se puede (HEIC…), la original.
    let lista = archivo;
    try {
      lista = await compressImage(archivo);
    } catch {
      lista = archivo;
    }
    const vista = URL.createObjectURL(lista);
    vistas.current.push(vista);
    const foto: FotoLocal = {
      clave: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      categoria,
      archivo: lista,
      vista,
      estado: "subiendo",
    };
    setLocales((l) => [foto, ...l]);
    void subir(foto);
  }

  return { locales, hacerFoto, reintentar: (f: FotoLocal) => void subir(f) };
}

export function PasoEquipos({
  datos,
  fotosServidor,
  fotos,
  faltan,
}: {
  datos: DatosParte;
  fotosServidor: InstallationPhoto[];
  fotos: ReturnType<typeof useFotosParte>;
  /** Qué foto falta, si se intentó avanzar sin ella. */
  faltan: { equipo: boolean; conexion: boolean } | null;
}) {
  const router = useRouter();
  const [series, setSeries] = useState<Record<string, EstadoSerie>>(() =>
    Object.fromEntries(
      datos.items.map((i) => [i.id, { valor: i.serie ?? "", guardado: i.serie ?? "", estado: "quieto" as const }]),
    ),
  );

  function cambiar(id: string, f: (e: EstadoSerie) => EstadoSerie) {
    setSeries((s) => {
      const e = s[id];
      return e ? { ...s, [id]: f(e) } : s;
    });
  }

  function cambiarSerie(id: string, valor: string) {
    cambiar(id, (e) => ({ ...e, valor, estado: e.estado === "error" ? "error" : "quieto" }));
  }

  async function guardarSerie(id: string) {
    const actual = series[id];
    if (!actual) return;
    const valor = actual.valor.trim();
    if (valor === actual.guardado && actual.estado !== "error") return;
    cambiar(id, (e) => ({ ...e, estado: "guardando" }));
    const r = await setInstallationItemSerialAction(id, valor || null).catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : "Sin conexión",
    }));
    cambiar(id, (e) =>
      r.ok ? { valor: e.valor, guardado: valor, estado: "guardado" } : { ...e, estado: "error", error: r.error },
    );
    // El servidor manda: al volver a este paso, la serie sale de la BD.
    if (r.ok) router.refresh();
  }

  return (
    <>
      {datos.items.length === 0 ? (
        <TarjetaAsistente>
          <p className="text-[15px] text-muted-foreground">Esta instalación no tiene equipos.</p>
        </TarjetaAsistente>
      ) : (
        datos.items.map((item) => (
          <TarjetaEquipo
            key={item.id}
            item={item}
            origen={datos.origen}
            serie={series[item.id] ?? { valor: "", guardado: "", estado: "quieto" }}
            onSerie={(v) => cambiarSerie(item.id, v)}
            onGuardar={() => void guardarSerie(item.id)}
          />
        ))
      )}

      <FotosParte
        fotosServidor={fotosServidor}
        locales={fotos.locales}
        onHacer={(c, f) => void fotos.hacerFoto(c, f)}
        onReintentar={fotos.reintentar}
        faltan={faltan}
      />
    </>
  );
}

export function FotosParte({
  fotosServidor,
  locales,
  onHacer,
  onReintentar,
  faltan,
  otrosBotones,
  ayuda = "Hace falta una del equipo y una de la conexión.",
  textoFalta,
}: {
  fotosServidor: InstallationPhoto[];
  locales: FotoLocal[];
  onHacer: (c: CategoriaFoto, f: File | undefined) => void;
  onReintentar: (f: FotoLocal) => void;
  faltan: { equipo: boolean; conexion: boolean } | null;
  /** Otros botones (la retirada usa los suyos); por defecto, los de instalar. */
  otrosBotones?: Array<{ categoria: CategoriaFoto; texto: string; falta: boolean }>;
  ayuda?: string;
  /** Texto de «Falta» propio (con `otrosBotones`). */
  textoFalta?: string | null;
}) {
  const botones: Array<{ categoria: CategoriaFoto; texto: string; falta: boolean }> = otrosBotones ?? [
    { categoria: "equipment", texto: "Equipo", falta: !!faltan?.equipo },
    { categoria: "connection", texto: "Conexión", falta: !!faltan?.conexion },
    { categoria: "extra", texto: "Otra", falta: false },
  ];
  const hay = locales.length + fotosServidor.length > 0;
  return (
    <TarjetaAsistente titulo="Fotos">
      <p className="-mt-2 mb-3 text-sm text-muted-foreground">{ayuda}</p>
      <div className="grid grid-cols-3 gap-2">
        {botones.map((b) => (
          <label
            key={b.categoria}
            className={cn(
              "flex min-h-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-2 text-[15px] font-medium text-foreground focus-within:ring-2 focus-within:ring-ring sm:min-h-14 sm:flex-row sm:gap-2 sm:text-base",
              PULSACION,
              b.falta ? "border-destructive" : "border-border bg-card",
            )}
          >
            <Camera aria-hidden className="h-5 w-5 shrink-0" />
            <span className="truncate">{b.texto}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                onHacer(b.categoria, e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        ))}
      </div>
      {textoFalta && <p className="mt-2 text-sm font-medium text-destructive">Falta: {textoFalta}</p>}
      {faltan && (faltan.equipo || faltan.conexion) && (
        <p className="mt-2 text-sm font-medium text-destructive">
          Falta: {[faltan.equipo && "foto del equipo", faltan.conexion && "foto de la conexión"].filter(Boolean).join(" y ")}
        </p>
      )}
      {hay && (
        <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {locales.map((f) => (
            <li key={f.clave} className="space-y-1">
              <div className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.vista} alt={`Foto de ${ETIQUETA_CATEGORIA[f.categoria]}`} className="h-full w-full object-cover" />
                {f.estado === "subiendo" && (
                  <span className="absolute inset-0 flex items-center justify-center bg-background/60">
                    <Spinner aria-label="Subiendo" className="h-6 w-6" />
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{ETIQUETA_CATEGORIA[f.categoria]}</p>
              {f.estado === "error" && (
                <>
                  <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                    <CloudOff aria-hidden className="h-3.5 w-3.5 shrink-0" />
                    No se ha subido
                  </p>
                  <button
                    type="button"
                    onClick={() => onReintentar(f)}
                    className={cn(
                      "flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-destructive px-1 text-sm font-medium text-destructive",
                      PULSACION,
                    )}
                  >
                    <RotateCw aria-hidden className="h-4 w-4 shrink-0" />
                    Reintentar
                  </button>
                </>
              )}
            </li>
          ))}
          {fotosServidor.map((f) => (
            <li key={f.id} className="space-y-1">
              <div className="aspect-square overflow-hidden rounded-xl border border-border bg-muted">
                {f.signed_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.signed_url} alt={`Foto de ${ETIQUETA_CATEGORIA[f.category] ?? f.category}`} className="h-full w-full object-cover" />
                ) : null}
              </div>
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <Check aria-hidden className="h-3.5 w-3.5 text-success" />
                {ETIQUETA_CATEGORIA[f.category] ?? f.category}
              </p>
            </li>
          ))}
        </ul>
      )}
    </TarjetaAsistente>
  );
}
