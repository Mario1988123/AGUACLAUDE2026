"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Building2, Camera, CheckCircle2, User } from "lucide-react";
import { guardarDatosAltaAction, subirDniAltaAction } from "@/modules/firma-remota/alta-publico-actions";
import { TIPOS_VIA, type CampoAlta, type ErrorAlta } from "@/modules/firma-remota/alta";
import { TEXTO_PODER_EMPRESA } from "@/modules/firma-remota/textos";
import { provinceFromPostalCode } from "@/shared/lib/validations/spanish";
import type { VistaAlta } from "./remote-sign-client";

/**
 * «Tus datos» del alta a distancia (fase 5). Móvil primero: campos de 16 px
 * (iOS no hace zoom), botones de 48 px, `autocomplete` correcto y un bloque
 * por tarjeta. Lo que el comercial ya puso viene relleno y es editable.
 */

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const BOTON =
  "flex min-h-12 w-full items-center justify-center rounded-xl px-4 py-3 text-base font-bold disabled:opacity-50";
const CAMPO = "mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base";

const VIA: Record<string, string> = {
  calle: "Calle",
  avenida: "Avenida",
  plaza: "Plaza",
  camino: "Camino",
  carretera: "Carretera",
  urbanizacion: "Urbanización",
  paseo: "Paseo",
  ronda: "Ronda",
  travesia: "Travesía",
  glorieta: "Glorieta",
  poligono: "Polígono",
  via: "Vía",
  otra: "Otra",
};

export function ResumenCondiciones({ condiciones }: { condiciones: NonNullable<VistaAlta["condiciones"]> }) {
  return (
    <div className="rounded-2xl border bg-white p-4">
      <h2 className="mb-3 text-base font-bold text-slate-900">Lo que vas a contratar</h2>
      <ul className="space-y-1 text-base">
        {condiciones.lineas.map((l, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">
              {l.cantidad > 1 ? `${l.cantidad} × ` : ""}
              {l.nombre}
            </span>
            <span className="shrink-0 font-semibold">{EUR.format((l.cuota_cents * l.cantidad) / 100)}/mes</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 grid grid-cols-1 gap-1 border-t pt-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">Modalidad</dt>
          <dd className="font-semibold">Alquiler</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">Cuota al mes</dt>
          <dd className="font-semibold">{EUR.format(condiciones.cuota_total_cents / 100)}</dd>
        </div>
        {condiciones.meses != null && (
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Permanencia</dt>
            <dd className="font-semibold">{condiciones.meses} meses</dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">Forma de pago</dt>
          <dd className="font-semibold">{condiciones.forma_pago === "direct_debit" ? "Domiciliación bancaria" : "Transferencia"}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">1.ª cuota</dt>
          <dd className="text-right font-semibold">
            {condiciones.primera_cuota_mes_siguiente ? "Del mes siguiente (si no empieza el día 1)" : "De este mes"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** Prueba gratuita a distancia: equipos y duración (sin cuotas). */
export function ResumenPrueba({ prueba }: { prueba: NonNullable<VistaAlta["prueba"]> }) {
  return (
    <div className="rounded-2xl border bg-white p-4">
      <h2 className="mb-3 text-base font-bold text-slate-900">Tu prueba gratuita</h2>
      <ul className="space-y-1 text-base">
        {prueba.lineas.map((l, i) => (
          <li key={i} className="min-w-0 break-words">
            {l.cantidad > 1 ? `${l.cantidad} × ` : ""}
            {l.nombre}
          </li>
        ))}
      </ul>
      <dl className="mt-3 grid grid-cols-1 gap-1 border-t pt-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">Duración</dt>
          <dd className="font-semibold">{prueba.duracion_dias} días desde la instalación</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">Coste</dt>
          <dd className="font-semibold">Gratis</dd>
        </div>
      </dl>
    </div>
  );
}

function texto(v: unknown): string {
  return typeof v === "string" ? v : "";
}

type Form = {
  party_kind: "individual" | "company";
  first_name: string;
  last_name: string;
  legal_name: string;
  tax_id: string;
  firmante_nombre: string;
  firmante_dni: string;
  firmante_cargo: string;
  poder_suficiente: boolean;
  phone: string;
  street_type: string;
  street: string;
  street_number: string;
  floor: string;
  door: string;
  postal_code: string;
  city: string;
  province: string;
  iban: string;
  titular_iban: string;
};

function formDesde(f: Record<string, unknown>): Form {
  const d = (f.direccion ?? {}) as Record<string, unknown>;
  return {
    party_kind: f.party_kind === "company" ? "company" : "individual",
    first_name: texto(f.first_name),
    last_name: texto(f.last_name),
    legal_name: texto(f.legal_name),
    tax_id: texto(f.tax_id),
    firmante_nombre: texto(f.firmante_nombre),
    firmante_dni: texto(f.firmante_dni),
    firmante_cargo: texto(f.firmante_cargo),
    poder_suficiente: f.poder_suficiente === true,
    phone: texto(f.phone),
    street_type: texto(d.street_type) || "calle",
    street: texto(d.street),
    street_number: texto(d.street_number),
    floor: texto(d.floor),
    door: texto(d.door),
    postal_code: texto(d.postal_code),
    city: texto(d.city),
    province: texto(d.province),
    iban: texto(f.iban),
    titular_iban: texto(f.titular_iban),
  };
}

function Tarjeta({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border bg-white p-4">
      <h2 className="text-base font-bold text-slate-900">{titulo}</h2>
      {children}
    </section>
  );
}

/** Fuera del formulario: si se definiera dentro, cada tecla lo recrearía y el campo perdería el foco. */
function Campo({
  id,
  etiqueta,
  error,
  valor,
  onCambio,
  autoComplete,
  inputMode,
  ayuda,
}: {
  id: string;
  etiqueta: string;
  error: string | null;
  valor: string;
  onCambio: (v: string) => void;
  autoComplete?: string;
  inputMode?: "text" | "numeric" | "tel" | "email";
  ayuda?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
        {etiqueta}
      </label>
      <input
        id={id}
        value={valor}
        onChange={(ev) => onCambio(ev.target.value)}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={!!error}
        className={`${CAMPO} ${error ? "border-red-400" : ""}`}
      />
      {ayuda && !error && <p className="mt-1 text-xs text-slate-500">{ayuda}</p>}
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function DatosAlta({
  token,
  alta,
  empresa,
  cabecera,
  corrigiendo,
  onCancelar,
  onGuardado,
}: {
  token: string;
  alta: VistaAlta;
  empresa: string;
  cabecera: ReactNode;
  corrigiendo: boolean;
  onCancelar?: () => void;
  onGuardado: () => void;
}) {
  const router = useRouter();
  const [f, setF] = useState<Form>(() => formDesde(alta.formulario));
  const [errores, setErrores] = useState<ErrorAlta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const domicilia = alta.condiciones?.forma_pago === "direct_debit";
  const esPrueba = alta.modo === "prueba";
  const empresaSel = f.party_kind === "company";

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const err = (c: CampoAlta) => errores.find((e) => e.campo === c)?.texto ?? null;

  function guardar() {
    setError(null);
    setErrores([]);
    startTransition(async () => {
      const r = await guardarDatosAltaAction(token, {
        party_kind: f.party_kind,
        first_name: f.first_name,
        last_name: f.last_name,
        legal_name: f.legal_name,
        tax_id: f.tax_id,
        firmante_nombre: f.firmante_nombre,
        firmante_dni: f.firmante_dni,
        firmante_cargo: f.firmante_cargo,
        poder_suficiente: f.poder_suficiente,
        phone: f.phone,
        direccion: {
          street_type: f.street_type,
          street: f.street,
          street_number: f.street_number,
          floor: f.floor,
          door: f.door,
          postal_code: f.postal_code,
          city: f.city,
          province: f.province,
        },
        iban: f.iban,
        titular_iban: f.titular_iban,
      });
      if (!r.ok) {
        setError(r.error);
        setErrores(r.errores ?? []);
        const primero = r.errores?.[0]?.campo;
        if (primero) document.getElementById(`alta-${primero}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
      onGuardado();
      router.refresh();
    });
  }

  return (
    <div className="marco-pt marco-pb min-h-dvh bg-slate-50 pl-[var(--safe-left)] pr-[var(--safe-right)] [--marco-pad:1.25rem]">
      <div className="mx-auto w-full max-w-xl space-y-4 px-4">
        {cabecera}
        {alta.condiciones && <ResumenCondiciones condiciones={alta.condiciones} />}
        {esPrueba && alta.prueba && <ResumenPrueba prueba={alta.prueba} />}

        <Tarjeta titulo={esPrueba ? "¿A nombre de quién?" : "¿Quién contrata?"}>
          <div role="radiogroup" className="grid grid-cols-2 gap-2">
            {(
              [
                { v: "individual", t: "Particular", I: User },
                { v: "company", t: "Empresa o autónomo", I: Building2 },
              ] as const
            ).map(({ v, t, I }) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={f.party_kind === v}
                onClick={() => set("party_kind", v)}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 px-2 text-sm font-semibold ${
                  f.party_kind === v ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-800"
                }`}
              >
                <I aria-hidden className="h-4 w-4" /> {t}
              </button>
            ))}
          </div>
          {empresaSel ? (
            <>
              <Campo id="alta-legal_name" etiqueta="Razón social" error={err("legal_name")} valor={f.legal_name} onCambio={(v) => set("legal_name", v)} autoComplete="organization" />
              <Campo id="alta-tax_id" etiqueta="CIF (o DNI si eres autónomo)" error={err("tax_id")} valor={f.tax_id} onCambio={(v) => set("tax_id", v.toUpperCase())} autoComplete="off" />
              <p className="pt-1 text-sm font-semibold text-slate-900">Quién firma</p>
              <Campo id="alta-firmante_nombre" etiqueta="Nombre y apellidos" error={err("firmante_nombre")} valor={f.firmante_nombre} onCambio={(v) => set("firmante_nombre", v)} autoComplete="name" />
              <Campo id="alta-firmante_dni" etiqueta="DNI o NIE" error={err("firmante_dni")} valor={f.firmante_dni} onCambio={(v) => set("firmante_dni", v.toUpperCase())} autoComplete="off" />
              <Campo id="alta-firmante_cargo" etiqueta="Cargo" error={err("firmante_cargo")} valor={f.firmante_cargo} onCambio={(v) => set("firmante_cargo", v)} autoComplete="organization-title" />
              <label id="alta-poder_suficiente" className="flex items-start gap-3 text-base text-slate-800">
                <input
                  type="checkbox"
                  checked={f.poder_suficiente}
                  onChange={(e) => set("poder_suficiente", e.target.checked)}
                  className="mt-1 h-5 w-5 shrink-0"
                />
                <span>{TEXTO_PODER_EMPRESA}</span>
              </label>
              {err("poder_suficiente") && <p className="text-sm text-red-700">{err("poder_suficiente")}</p>}
            </>
          ) : (
            <>
              <Campo id="alta-first_name" etiqueta="Nombre" error={err("first_name")} valor={f.first_name} onCambio={(v) => set("first_name", v)} autoComplete="given-name" />
              <Campo id="alta-last_name" etiqueta="Apellidos" error={err("last_name")} valor={f.last_name} onCambio={(v) => set("last_name", v)} autoComplete="family-name" />
              <Campo id="alta-tax_id" etiqueta="DNI o NIE" error={err("tax_id")} valor={f.tax_id} onCambio={(v) => set("tax_id", v.toUpperCase())} autoComplete="off" />
            </>
          )}
        </Tarjeta>

        <Tarjeta titulo="Contacto">
          <Campo id="alta-phone" etiqueta="Teléfono" error={err("phone")} valor={f.phone} onCambio={(v) => set("phone", v)} autoComplete="tel" inputMode="tel" />
          <div>
            <span className="block text-sm font-semibold text-slate-700">Correo</span>
            <p className="mt-1 break-all rounded-xl bg-slate-100 px-3 py-3 text-base text-slate-700">{alta.email}</p>
            <p className="mt-1 text-xs text-slate-500">Es el correo que has verificado con el código; no se puede cambiar aquí.</p>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Dirección de instalación">
          <div>
            <label htmlFor="alta-street_type" className="block text-sm font-semibold text-slate-700">
              Tipo de vía
            </label>
            <select
              id="alta-street_type"
              value={f.street_type}
              onChange={(e) => set("street_type", e.target.value)}
              className={CAMPO}
            >
              {TIPOS_VIA.map((v) => (
                <option key={v} value={v}>
                  {VIA[v] ?? v}
                </option>
              ))}
            </select>
          </div>
          <Campo id="alta-street" etiqueta="Calle" error={err("street")} valor={f.street} onCambio={(v) => set("street", v)} autoComplete="address-line1" />
          <div className="grid grid-cols-3 gap-2">
            <Campo id="alta-street_number" etiqueta="Número" error={null} valor={f.street_number} onCambio={(v) => set("street_number", v)} autoComplete="off" />
            <Campo id="alta-floor" etiqueta="Piso" error={null} valor={f.floor} onCambio={(v) => set("floor", v)} autoComplete="off" />
            <Campo id="alta-door" etiqueta="Puerta" error={null} valor={f.door} onCambio={(v) => set("door", v)} autoComplete="off" />
          </div>
          <Campo
            id="alta-postal_code"
            etiqueta="Código postal"
            error={err("postal_code")}
            valor={f.postal_code}
            inputMode="numeric"
            autoComplete="postal-code"
            onCambio={(v) => {
              const cp = v.replace(/\D/g, "").slice(0, 5);
              setF((x) => ({ ...x, postal_code: cp, province: x.province || (cp.length === 5 ? (provinceFromPostalCode(cp) ?? "") : "") }));
            }}
          />
          <Campo id="alta-city" etiqueta="Población" error={err("city")} valor={f.city} onCambio={(v) => set("city", v)} autoComplete="address-level2" />
          <Campo id="alta-province" etiqueta="Provincia" error={err("province")} valor={f.province} onCambio={(v) => set("province", v)} autoComplete="address-level1" />
        </Tarjeta>

        {!esPrueba && (
        <Tarjeta titulo={domicilia ? "Cuenta para los recibos" : "Cuenta bancaria (opcional)"}>
          {domicilia ? (
            <p className="text-sm text-slate-600">Las cuotas se cargarán en esta cuenta. Al firmar autorizarás la domiciliación.</p>
          ) : (
            <p className="text-sm text-slate-600">Pagarás por transferencia. Si quieres, deja tu IBAN para devoluciones.</p>
          )}
          <Campo id="alta-iban" etiqueta="IBAN" error={err("iban")} valor={f.iban} onCambio={(v) => set("iban", v.toUpperCase())} autoComplete="off" ayuda="ES y 22 cifras" />
          <Campo id="alta-titular_iban" etiqueta="Titular de la cuenta" error={err("titular_iban")} valor={f.titular_iban} onCambio={(v) => set("titular_iban", v)} autoComplete="name" />
        </Tarjeta>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}
        <button type="button" onClick={guardar} disabled={pending} className={`${BOTON} bg-slate-900 text-white`}>
          {pending
            ? "Guardando…"
            : esPrueba
              ? corrigiendo
                ? "Guardar y volver a las condiciones"
                : "Guardar y ver las condiciones"
              : corrigiendo
                ? "Guardar y volver al contrato"
                : "Guardar y ver el contrato"}
        </button>
        {onCancelar && (
          <button type="button" onClick={onCancelar} className="min-h-12 w-full text-sm font-semibold text-slate-600 underline">
            Volver sin cambiar nada
          </button>
        )}
        <p className="pb-4 text-center text-xs text-slate-500">
          Tus datos solo los ve {empresa} para gestionar {esPrueba ? "la prueba" : "el contrato"}. Puedes corregirlos antes de{" "}
          {esPrueba ? "aceptar" : "firmar"}.
        </p>
      </div>
    </div>
  );
}

/** Reduce la foto a 1600 px y JPEG para que no pese (las de móvil pasan de 5 MB). */
async function fotoReducida(fichero: File): Promise<string> {
  const url = URL.createObjectURL(fichero);
  try {
    const img = await new Promise<HTMLImageElement>((ok, ko) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ko(new Error("No se pudo leer la foto"));
      i.src = url;
    });
    const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * escala);
    cv.height = Math.round(img.height * escala);
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function DniAlta({
  token,
  motivo,
  caras,
  onSubida,
}: {
  token: string;
  motivo: string | null;
  caras: string[];
  onSubida: (cara: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState<string | null>(null);

  async function subir(cara: "anverso" | "reverso", fichero: File | undefined) {
    if (!fichero) return;
    setError(null);
    setSubiendo(cara);
    try {
      const r = await subirDniAltaAction(token, cara, await fotoReducida(fichero));
      if (!r.ok) setError(r.error);
      else onSubida(cara);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir la foto.");
    } finally {
      setSubiendo(null);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border bg-white p-4">
      <h2 className="text-base font-bold text-slate-900">Foto de tu documento</h2>
      <p className="text-sm text-slate-600">
        Te pedimos una imagen de tu DNI o NIE{motivo ? ` porque ${motivo}` : ""}. Se guarda cifrada y solo la ve la oficina.
      </p>
      {(["anverso", "reverso"] as const).map((cara) => (
        <label
          key={cara}
          className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-300 px-3 py-2 text-base"
        >
          <span className="flex items-center gap-2">
            {caras.includes(cara) ? (
              <CheckCircle2 aria-hidden className="h-5 w-5 text-emerald-600" />
            ) : (
              <Camera aria-hidden className="h-5 w-5 text-slate-500" />
            )}
            {cara === "anverso" ? "Cara delantera" : "Cara trasera"}
          </span>
          <span className="text-sm font-semibold text-slate-700">
            {subiendo === cara ? "Subiendo…" : caras.includes(cara) ? "Cambiar" : "Hacer foto"}
          </span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => subir(cara, e.target.files?.[0])}
          />
        </label>
      ))}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
