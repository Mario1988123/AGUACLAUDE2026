"use client";

import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from "react";
import { Crosshair, MapPin, Search } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { notify } from "@/shared/hooks/use-toast";
import { MapPicker } from "@/shared/components/map-picker";
import { DireccionEstadoMapa } from "@/shared/components/direccion-estado-mapa";
import { PlacesAutocomplete } from "@/shared/components/places-autocomplete";
import { useDireccion, type ParcheDireccion } from "@/shared/lib/geocoding/use-direccion";
import { detectStreetType } from "@/shared/lib/geocoding/street-type";
import { provinceFromPostalCode, provincesMatch } from "@/shared/lib/validations/spanish";
import { STREET_TYPE, STREET_TYPE_LABEL, type StreetType } from "@/modules/addresses/schemas";
import { CLASE_CAMPO, Campo } from "./campos";
import type { DireccionForm } from "./paso-datos";

export type BloqueDireccionRef = {
  /** Coordenadas para guardar, o null si hay que colocar la chincheta (ya avisa). */
  prepararGuardado: (requiereCoords: boolean) => Promise<{ lat: number | null; lng: number | null } | null>;
  enfocar: (campo: "calle" | "cp" | "poblacion") => void;
};

/**
 * Campos de una dirección del paso 1 con la lógica compartida del CRM
 * (`useDireccion`: CartoCiudad → Google → Nominatim, CP ↔ población,
 * chincheta) y el buscador de Google Places si la empresa lo tiene. Es la
 * misma lógica que `addresses/address-form.tsx`, con campos de 56 px y el
 * mapa plegado para que quepa en 390 px; el mapa se abre solo cuando hace
 * falta colocar la chincheta.
 */
export const BloqueDireccion = forwardRef<
  BloqueDireccionRef,
  {
    idBase: string;
    valor: DireccionForm;
    onCambio: (p: Partial<DireccionForm>) => void;
    errores: { calle?: string | null; cp?: string | null; poblacion?: string | null };
  }
>(function BloqueDireccion({ idBase, valor, onCambio, errores }, ref) {
  const [mapaAbierto, setMapaAbierto] = useState(false);
  const [gps, setGps] = useState(false);
  const refs = {
    calle: useRef<HTMLInputElement>(null),
    cp: useRef<HTMLInputElement>(null),
    poblacion: useRef<HTMLInputElement>(null),
  };

  const aplicar = useCallback(
    (p: ParcheDireccion) => {
      const cambio: Partial<DireccionForm> = {};
      if (p.street_type !== undefined && STREET_TYPE.includes(p.street_type as StreetType)) {
        cambio.street_type = p.street_type as StreetType;
      }
      if (p.calle !== undefined) cambio.calle = p.calle;
      if (p.numero !== undefined) cambio.numero = p.numero;
      if (p.cp !== undefined) cambio.cp = p.cp;
      if (p.poblacion !== undefined) cambio.poblacion = p.poblacion;
      if (p.provincia !== undefined) cambio.provincia = p.provincia;
      if (p.lat !== undefined) cambio.lat = p.lat;
      if (p.lng !== undefined) cambio.lng = p.lng;
      onCambio(cambio);
    },
    [onCambio],
  );

  const dir = useDireccion({
    valores: {
      street_type: valor.street_type,
      calle: valor.calle,
      numero: valor.numero,
      cp: valor.cp,
      poblacion: valor.poblacion,
      provincia: valor.provincia,
      lat: valor.lat,
      lng: valor.lng,
    },
    aplicar,
    modoChincheta: "huecos",
  });

  useImperativeHandle(
    ref,
    () => ({
      prepararGuardado: async (requiere) => {
        const r = await dir.prepararGuardado(requiere);
        if (!r) setMapaAbierto(true);
        return r;
      },
      enfocar: (campo) => {
        const el = refs[campo].current;
        el?.focus();
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dir.prepararGuardado],
  );

  function cambiar<K extends keyof DireccionForm>(k: K, v: DireccionForm[K]) {
    if (k === "numero") dir.marcarEscrito("numero");
    if (k === "cp") dir.marcarEscrito("cp");
    if (k === "poblacion") dir.marcarEscrito("poblacion");
    if (k === "provincia") dir.marcarEscrito("provincia");
    if (k === "calle") dir.marcarEscrito("calle");
    const cambio: Partial<DireccionForm> = { [k]: v };
    // Igual que el formulario clásico: el CP manda sobre la provincia.
    if (k === "cp" && typeof v === "string" && v.length === 5) {
      const p = provinceFromPostalCode(v);
      if (p && !provincesMatch(valor.provincia, p)) cambio.provincia = p;
    }
    onCambio(cambio);
  }

  function alEscribirCalle(raw: string) {
    // «Avenida X» al principio → tipo de vía al desplegable (como el clásico).
    if (raw.includes(" ")) {
      const r = detectStreetType(raw);
      if (r.type !== "calle" && r.rest !== raw && STREET_TYPE.includes(r.type as StreetType)) {
        dir.marcarEscrito("calle");
        onCambio({ street_type: r.type as StreetType, calle: r.rest });
        return;
      }
    }
    cambiar("calle", raw);
  }

  function miUbicacion() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      notify.warning("Geolocalización no disponible en este dispositivo");
      return;
    }
    setGps(true);
    setMapaAbierto(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await dir.desdeCoordenadas(pos.coords.latitude, pos.coords.longitude, "gps");
        setGps(false);
      },
      (err) => {
        setGps(false);
        notify.error("No se pudo obtener ubicación", err.code === 1 ? "Permiso denegado" : "Sin señal GPS");
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  }

  const tieneCoords = valor.lat != null && valor.lng != null;
  const verMapa = mapaAbierto || Boolean(dir.aviso);
  const id = (c: string) => `${idBase}-${c}`;
  const err = (c: "calle" | "cp" | "poblacion") => errores[c] ?? null;

  return (
    <div className="space-y-4">
      <Campo id={id("buscar")} etiqueta="Buscar la dirección" opcional>
        <PlacesAutocomplete
          placeholder="Calle, número, población…"
          onManual={dir.alEscribirManual}
          onSelect={dir.alElegirSugerencia}
          className={CLASE_CAMPO}
        />
      </Campo>

      <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Campo id={id("via")} etiqueta="Vía">
          <select
            id={id("via")}
            value={valor.street_type}
            onChange={(e) => onCambio({ street_type: e.target.value as StreetType })}
            className={cn(CLASE_CAMPO, "px-2")}
          >
            {STREET_TYPE.map((t) => (
              <option key={t} value={t}>
                {STREET_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </Campo>
        <Campo id={id("calle")} etiqueta="Calle" error={err("calle")}>
          <input
            id={id("calle")}
            ref={refs.calle}
            value={valor.calle}
            onChange={(e) => alEscribirCalle(e.target.value)}
            autoComplete="address-line1"
            autoCapitalize="words"
            enterKeyHint="next"
            aria-invalid={Boolean(err("calle")) || undefined}
            aria-describedby={err("calle") ? `${id("calle")}-error` : undefined}
            className={CLASE_CAMPO}
          />
        </Campo>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Campo id={id("numero")} etiqueta="Número">
          <input
            id={id("numero")}
            value={valor.numero}
            onChange={(e) => cambiar("numero", e.target.value)}
            inputMode="text"
            enterKeyHint="next"
            className={CLASE_CAMPO}
          />
        </Campo>
        <Campo id={id("portal")} etiqueta="Portal">
          <input id={id("portal")} value={valor.portal} onChange={(e) => cambiar("portal", e.target.value)} className={CLASE_CAMPO} />
        </Campo>
        <Campo id={id("piso")} etiqueta="Piso">
          <input id={id("piso")} value={valor.piso} onChange={(e) => cambiar("piso", e.target.value)} className={CLASE_CAMPO} />
        </Campo>
        <Campo id={id("puerta")} etiqueta="Puerta">
          <input id={id("puerta")} value={valor.puerta} onChange={(e) => cambiar("puerta", e.target.value)} className={CLASE_CAMPO} />
        </Campo>
      </div>

      <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
        <Campo id={id("cp")} etiqueta="Código postal" error={err("cp")}>
          <input
            id={id("cp")}
            ref={refs.cp}
            value={valor.cp}
            onChange={(e) => cambiar("cp", e.target.value.replace(/\D/g, "").slice(0, 5))}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={5}
            enterKeyHint="next"
            aria-invalid={Boolean(err("cp")) || undefined}
            aria-describedby={err("cp") ? `${id("cp")}-error` : undefined}
            className={cn(CLASE_CAMPO, "tabular-nums")}
          />
        </Campo>
        <Campo id={id("poblacion")} etiqueta="Población" error={err("poblacion")}>
          <input
            id={id("poblacion")}
            ref={refs.poblacion}
            value={valor.poblacion}
            onChange={(e) => cambiar("poblacion", e.target.value)}
            onBlur={dir.alSalirPoblacion}
            list={id("poblaciones")}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="next"
            aria-invalid={Boolean(err("poblacion")) || undefined}
            aria-describedby={err("poblacion") ? `${id("poblacion")}-error` : undefined}
            className={CLASE_CAMPO}
          />
          <datalist id={id("poblaciones")}>
            {dir.municipiosDelCp.map((m) => (
              <option key={`${m.postal_code}-${m.municipality}`} value={m.municipality}>
                {m.province ? `${m.province} (${m.postal_code})` : m.postal_code}
              </option>
            ))}
          </datalist>
        </Campo>
        <Campo id={id("provincia")} etiqueta="Provincia" className="col-span-2 sm:col-span-1">
          <input
            id={id("provincia")}
            value={valor.provincia}
            onChange={(e) => cambiar("provincia", e.target.value)}
            autoCapitalize="words"
            className={CLASE_CAMPO}
          />
        </Campo>
      </div>
      {dir.pistaCp && <p className="text-sm text-muted-foreground">{dir.pistaCp}</p>}

      <div ref={dir.mapaRef} className="scroll-mt-24 space-y-3 rounded-xl border border-border bg-muted/30 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-foreground">
            <MapPin aria-hidden className={cn("h-4 w-4 shrink-0", tieneCoords ? "text-success" : "text-muted-foreground")} />
            <span className="min-w-0">
              {tieneCoords
                ? dir.origen === "aproximada"
                  ? "Ubicación aproximada: coloca la chincheta"
                  : "Ubicación en el mapa lista"
                : "Sin ubicar: se busca al pulsar «Siguiente»"}
            </span>
          </p>
          <button
            type="button"
            onClick={() => setMapaAbierto((v) => !v)}
            aria-expanded={verMapa}
            className="flex min-h-12 items-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
          >
            {verMapa ? "Ocultar mapa" : "Ver mapa"}
          </button>
        </div>
        {verMapa && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={miUbicacion}
                disabled={gps}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground"
              >
                <Crosshair aria-hidden className="h-4 w-4 shrink-0" />
                {gps ? "Buscando GPS…" : "Mi ubicación"}
              </button>
              <button
                type="button"
                onClick={() => void dir.buscarAhora()}
                disabled={dir.buscando}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground"
              >
                <Search aria-hidden className="h-4 w-4 shrink-0" />
                {dir.buscando ? "Buscando…" : "Buscar en el mapa"}
              </button>
            </div>
            <MapPicker
              latitude={valor.lat}
              longitude={valor.lng}
              height={240}
              onChange={(lat, lng) => void dir.desdeCoordenadas(lat, lng, "chincheta")}
            />
            <DireccionEstadoMapa dir={dir} />
          </>
        )}
      </div>
    </div>
  );
});
