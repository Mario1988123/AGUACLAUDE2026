"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, MapPin, ShieldCheck } from "lucide-react";
import {
  aceptarPruebaRemotaAction,
  firmarContratoRemotoAction,
  solicitarCodigoFirmaAction,
  verificarCodigoFirmaAction,
} from "@/modules/firma-remota/publico-actions";
import {
  AVISO_DESISTIMIENTO_FIRMA,
  AVISO_EVIDENCIAS,
  AVISO_EVIDENCIAS_PRUEBA,
  AVISO_FIRMA_PRUEBA,
  AYUDA_SOLICITUD_EXPRESA,
  CASILLA_ACEPTO,
  CASILLA_COMUNICACIONES,
  CASILLA_CONFORME_PRUEBA,
  CASILLA_MANDATO,
  CASILLA_PRIVACIDAD_PRUEBA,
  CASILLA_PRIVACIDAD,
  CASILLA_SOLICITUD_EXPRESA,
  TEXTO_UBICACION,
} from "@/modules/firma-remota/textos";
import { DatosAlta, DniAlta, ResumenCondiciones, ResumenPrueba } from "./datos-alta-client";

/** Alta a distancia (fases 4–6): lo que el firmante ve tras el código. */
export interface VistaAlta {
  /** «datos»: aún no hay contrato; «firma»: ya rellenó y toca leer y firmar. */
  paso: "datos" | "firma";
  /** «prueba»: prueba gratuita a distancia; no se firma contrato, se acepta (Mario 2026-12-05). */
  modo: "alquiler" | "prueba";
  prueba: { lineas: Array<{ nombre: string; cantidad: number }>; duracion_dias: number } | null;
  email: string;
  condiciones: {
    lineas: Array<{ nombre: string; cantidad: number; cuota_cents: number }>;
    cuota_total_cents: number;
    meses: number | null;
    forma_pago: "direct_debit" | "transfer";
    primera_cuota_mes_siguiente: boolean;
  } | null;
  /** Lo que ya tecleó (o lo que puso el comercial), para rellenar el formulario. */
  formulario: Record<string, unknown>;
  requiereDni: boolean;
  motivoDni: string | null;
  carasDni: string[];
}

export interface VistaFirma {
  empresa: { nombre: string; cif: string | null; logo: string | null };
  destino: string;
  firmado: boolean;
  /** ¿Trae el navegador la sesión del código? */
  conSesion: boolean;
  /** Alta a distancia: el cliente rellena sus datos antes de firmar. */
  esAlta: boolean;
  /** Prueba gratuita a distancia. */
  esPrueba: boolean;
  alta: VistaAlta | null;
  codigoSobre: string | null;
  contrato: {
    referencia: string | null;
    modalidad: string;
    total_cents: number | null;
    cuota_cents: number | null;
    meses: number | null;
    caduca: string;
  } | null;
  huellaFinal: string | null;
  pdfUrl: string;
}

const MODALIDAD: Record<string, string> = { cash: "Compra", rental: "Alquiler", renting: "Renting" };

type Geo =
  | { estado: "pendiente" }
  | { estado: "pidiendo" }
  | { estado: "obtenida"; lat: number; lng: number; precision_m: number }
  | { estado: "denegada" | "no_disponible" | "tiempo_agotado" };

function eur(c: number | null): string {
  if (c == null) return "—";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);
}

function Marco({ children }: { children: React.ReactNode }) {
  return (
    <div className="marco-pt marco-pb min-h-dvh bg-slate-50 pl-[var(--safe-left)] pr-[var(--safe-right)] [--marco-pad:1.25rem]">
      <div className="mx-auto w-full max-w-xl space-y-4 px-4">{children}</div>
    </div>
  );
}

function Cabecera({ vista, subtitulo }: { vista: VistaFirma; subtitulo: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-white p-4">
      {vista.empresa.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={vista.empresa.logo} alt="" className="h-12 w-12 rounded-lg object-contain" />
      ) : (
        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
          <FileText className="h-6 w-6" />
        </div>
      )}
      <div className="min-w-0">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{subtitulo}</div>
        <h1 className="break-words text-lg font-bold text-slate-900">{vista.empresa.nombre}</h1>
        {vista.empresa.cif && <div className="text-xs text-slate-500">CIF {vista.empresa.cif}</div>}
      </div>
    </div>
  );
}

function Aviso({ texto, tipo = "error" }: { texto: string; tipo?: "error" | "info" }) {
  return (
    <div
      role={tipo === "error" ? "alert" : "status"}
      className={
        tipo === "error"
          ? "rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          : "rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"
      }
    >
      {texto}
    </div>
  );
}

const BOTON =
  "flex min-h-12 w-full items-center justify-center rounded-xl px-4 py-3 text-base font-bold disabled:opacity-50";

export function RemoteSignClient({ token, vista }: { token: string; vista: VistaFirma }) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  if (!vista.conSesion) return <Verificacion token={token} vista={vista} />;
  if (vista.firmado) return <YaFirmado vista={vista} />;
  if (vista.alta && vista.alta.modo === "prueba") {
    if (vista.alta.paso === "datos" || corrigiendo) {
      return (
        <DatosAlta
          token={token}
          alta={vista.alta}
          empresa={vista.empresa.nombre}
          cabecera={<Cabecera vista={vista} subtitulo="Tus datos" />}
          corrigiendo={vista.alta.paso === "firma"}
          onCancelar={vista.alta.paso === "firma" ? () => setCorrigiendo(false) : undefined}
          onGuardado={() => setCorrigiendo(false)}
        />
      );
    }
    return <ConformidadPrueba token={token} vista={vista} onCorregir={() => setCorrigiendo(true)} />;
  }
  if (vista.alta && (vista.alta.paso === "datos" || corrigiendo || !vista.contrato)) {
    return (
      <DatosAlta
        token={token}
        alta={vista.alta}
        empresa={vista.empresa.nombre}
        cabecera={<Cabecera vista={vista} subtitulo="Tus datos" />}
        corrigiendo={vista.alta.paso === "firma"}
        onCancelar={vista.alta.paso === "firma" ? () => setCorrigiendo(false) : undefined}
        onGuardado={() => setCorrigiendo(false)}
      />
    );
  }
  if (!vista.contrato) return <Verificacion token={token} vista={vista} />;
  return <Firma token={token} vista={vista} onCorregir={vista.alta ? () => setCorrigiendo(true) : undefined} />;
}

// ---------------------------------------------------------------------------
// Portada + código
// ---------------------------------------------------------------------------
function Verificacion({ token, vista }: { token: string; vista: VistaFirma }) {
  const router = useRouter();
  const [paso, setPaso] = useState<"portada" | "codigo">("portada");
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [espera, setEspera] = useState(0);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  function pedirCodigo() {
    setError(null);
    startTransition(async () => {
      const r = await solicitarCodigoFirmaAction(token);
      if (!r.ok) {
        setError(r.error);
        if (r.espera_s) setEspera(r.espera_s);
        if (r.espera_s && paso === "portada") setPaso("codigo");
        return;
      }
      setInfo(`Te hemos enviado un código a ${r.destino}. Caduca en 10 minutos.`);
      setEspera(60);
      setPaso("codigo");
    });
  }

  function comprobar() {
    setError(null);
    startTransition(async () => {
      const r = await verificarCodigoFirmaAction(token, codigo);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Marco>
      <Cabecera
        vista={vista}
        subtitulo={
          vista.esPrueba
            ? vista.firmado
              ? "Prueba gratuita aceptada"
              : "Prueba gratuita"
            : vista.firmado
              ? "Contrato firmado"
              : "Contrato para firmar"
        }
      />
      {paso === "portada" ? (
        <div className="space-y-4 rounded-2xl border bg-white p-4 text-base text-slate-700">
          {vista.firmado ? (
            <p>
              {vista.esPrueba ? "Ya has aceptado las condiciones de esta prueba." : "Este contrato ya está firmado."} Para
              descargar tu copia te enviaremos un código a <strong>{vista.destino}</strong>.
            </p>
          ) : vista.esPrueba ? (
            <>
              <p>
                <strong>{vista.empresa.nombre}</strong> te ha preparado una prueba gratuita. No tiene coste ni firmas
                ningún contrato: firmar la prueba no te obliga a quedarte el equipo ni a pagar nada.
              </p>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>Comprobamos tu correo con un código.</li>
                <li>Rellenas tus datos y la dirección de instalación.</li>
                <li>Lees las condiciones de la prueba, marcas que estás conforme y firmas con el dedo o el ratón.</li>
              </ol>
              <p className="text-sm text-slate-600">
                Tardarás unos 3 minutos. Te enviamos por correo las condiciones aceptadas en PDF; después{" "}
                {vista.empresa.nombre} revisará tus datos y te llamará para acordar la instalación. Idioma: castellano.
              </p>
            </>
          ) : (
            <>
              <p>
                Vas a revisar y firmar un contrato con <strong>{vista.empresa.nombre}</strong>.
              </p>
              {vista.esAlta ? (
                <>
                  <ol className="list-decimal space-y-1 pl-5 text-sm">
                    <li>Comprobamos tu correo con un código.</li>
                    <li>Rellenas tus datos y la dirección de instalación.</li>
                    <li>Lees el contrato completo.</li>
                    <li>Firmas con el dedo o el ratón.</li>
                  </ol>
                  <p className="text-sm text-slate-600">
                    Tardarás unos 5 minutos. Podrás corregir tus datos antes de firmar. El contrato firmado se archiva y
                    te lo enviamos por correo en PDF; después {vista.empresa.nombre} revisará el alta. Idioma: castellano.
                  </p>
                </>
              ) : (
                <>
                  <ol className="list-decimal space-y-1 pl-5 text-sm">
                    <li>Comprobamos tu correo con un código.</li>
                    <li>Lees el contrato completo.</li>
                    <li>Firmas con el dedo o el ratón.</li>
                  </ol>
                  <p className="text-sm text-slate-600">
                    Tardarás unos 3 minutos. El contrato firmado se archiva y te lo enviamos por correo en PDF.
                    Si ves un dato mal, no firmes y avisa a la empresa para que lo corrija. Idioma: castellano.
                  </p>
                </>
              )}
            </>
          )}
          {error && <Aviso texto={error} />}
          <button type="button" onClick={pedirCodigo} disabled={pending} className={`${BOTON} bg-slate-900 text-white`}>
            {pending ? "Enviando código…" : vista.firmado ? "Enviarme el código" : "Empezar"}
          </button>
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border bg-white p-4">
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ShieldCheck className="h-5 w-5" /> Comprueba tu correo
          </div>
          {info && <Aviso texto={info} tipo="info" />}
          <label className="block text-sm font-semibold text-slate-700" htmlFor="codigo-firma">
            Código de 6 cifras
          </label>
          <input
            id="codigo-firma"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={7}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
            className="h-14 w-full rounded-xl border border-slate-300 bg-white px-3 text-center font-mono text-2xl tracking-[0.5em]"
          />
          {error && <Aviso texto={error} />}
          <button
            type="button"
            onClick={comprobar}
            disabled={pending || codigo.length !== 6}
            className={`${BOTON} bg-slate-900 text-white`}
          >
            {pending ? "Comprobando…" : "Continuar"}
          </button>
          <button
            type="button"
            onClick={pedirCodigo}
            disabled={pending || espera > 0}
            className="min-h-12 w-full text-sm font-semibold text-slate-600 underline disabled:no-underline disabled:opacity-60"
          >
            {espera > 0 ? `Pedir otro código en ${espera} s` : "No me ha llegado: enviar otro código"}
          </button>
        </div>
      )}
      <p className="text-center text-xs text-slate-500">
        Nadie de la empresa te pedirá este código. Si no esperabas este correo, ignóralo.
      </p>
    </Marco>
  );
}

// ---------------------------------------------------------------------------
// Ya firmado (con sesión): descarga de la copia
// ---------------------------------------------------------------------------
function YaFirmado({ vista, huella }: { vista: VistaFirma; huella?: string | null }) {
  const sha = huella ?? vista.huellaFinal;
  return (
    <Marco>
      <div className="space-y-3 rounded-2xl border bg-white p-6 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50">
          <CheckCircle2 className="h-9 w-9 text-emerald-600" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">{vista.esPrueba ? "Condiciones aceptadas" : "Contrato firmado"}</h1>
        <p className="text-base text-slate-600">
          Te hemos enviado una copia a tu correo. {vista.empresa.nombre} revisará tus datos y se pondrá en contacto
          contigo {vista.esPrueba ? "para acordar el día de la instalación." : "para los siguientes pasos."}
        </p>
        {vista.codigoSobre && <p className="text-sm text-slate-500">Código del envío: {vista.codigoSobre}</p>}
        {sha ? (
          <>
            <a
              href={vista.pdfUrl}
              target="_blank"
              rel="noopener"
              className={`${BOTON} border border-slate-300 bg-white text-slate-900`}
            >
              Descargar mi copia (PDF)
            </a>
            <p className="break-all text-left font-mono text-[11px] text-slate-500">Huella SHA-256: {sha}</p>
            {vista.codigoSobre && (
              <a
                href={`/verificar/${encodeURIComponent(vista.codigoSobre)}`}
                target="_blank"
                rel="noopener"
                className="block min-h-11 py-2 text-sm font-semibold text-emerald-800 underline"
              >
                Comprobar este documento
              </a>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">Estamos preparando tu copia firmada; te llegará por correo en unos minutos.</p>
        )}
      </div>
    </Marco>
  );
}

// ---------------------------------------------------------------------------
// Leer y firmar
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Firma dibujada: el mismo lienzo para el contrato y para la prueba gratuita
// ---------------------------------------------------------------------------
function useLienzoFirma() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dibujando = useRef(false);
  const [hayTrazo, setHayTrazo] = useState(false);

  function punto(e: React.PointerEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current!;
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) };
  }
  function empezar(e: React.PointerEvent<HTMLCanvasElement>) {
    e.preventDefault();
    dibujando.current = true;
    canvasRef.current?.setPointerCapture(e.pointerId);
    const ctx = canvasRef.current!.getContext("2d")!;
    const p = punto(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#0f172a";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }
  function mover(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dibujando.current) return;
    const ctx = canvasRef.current!.getContext("2d")!;
    const p = punto(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setHayTrazo(true);
  }
  function parar() {
    dibujando.current = false;
  }
  function borrar() {
    const cv = canvasRef.current;
    if (!cv) return;
    cv.getContext("2d")!.clearRect(0, 0, cv.width, cv.height);
    setHayTrazo(false);
  }
  return { canvasRef, hayTrazo, empezar, mover, parar, borrar };
}

function LienzoFirma({ lienzo }: { lienzo: ReturnType<typeof useLienzoFirma> }) {
  return (
    <div>
      <div className="text-sm font-semibold text-slate-700">Tu firma</div>
      <canvas
        ref={lienzo.canvasRef}
        width={700}
        height={260}
        onPointerDown={lienzo.empezar}
        onPointerMove={lienzo.mover}
        onPointerUp={lienzo.parar}
        onPointerCancel={lienzo.parar}
        className="mt-1 h-44 w-full touch-none rounded-xl border-2 border-dashed border-slate-300 bg-white"
      />
      <button type="button" onClick={lienzo.borrar} className="mt-1 min-h-11 text-sm text-slate-600 underline">
        Borrar y volver a firmar
      </button>
    </div>
  );
}

function Firma({ token, vista, onCorregir }: { token: string; vista: VistaFirma; onCorregir?: () => void }) {
  const c = vista.contrato!;
  const alta = vista.alta;
  const domicilia = alta?.condiciones?.forma_pago === "direct_debit";
  const [aceptaMandato, setAceptaMandato] = useState(false);
  const [aceptaPrivacidad, setAceptaPrivacidad] = useState(false);
  const [comunicaciones, setComunicaciones] = useState(false);
  const [carasDni, setCarasDni] = useState<string[]>(alta?.carasDni ?? []);
  const [acepta, setAcepta] = useState(false);
  const [solicitaInicio, setSolicitaInicio] = useState(false);
  const [nombre, setNombre] = useState("");
  const [geo, setGeo] = useState<Geo>({ estado: "pendiente" });
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ sha: string | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const lienzo = useLienzoFirma();
  const { canvasRef, hayTrazo } = lienzo;

  function pedirUbicacion(): Promise<Geo> {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        resolve({ estado: "no_disponible" });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            estado: "obtenida",
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            precision_m: pos.coords.accuracy,
          }),
        (err) =>
          resolve({ estado: err.code === 1 ? "denegada" : err.code === 3 ? "tiempo_agotado" : "no_disponible" }),
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
      );
    });
  }

  async function anadirUbicacion() {
    setGeo({ estado: "pidiendo" });
    setGeo(await pedirUbicacion());
  }

  function validar(): string | null {
    if (alta?.requiereDni && carasDni.length < 2) return "Sube las dos caras de tu documento de identidad.";
    if (!acepta) return "Marca la casilla de aceptación para firmar.";
    if (alta && domicilia && !aceptaMandato) return "Marca la casilla de la orden de domiciliación SEPA.";
    if (alta && !aceptaPrivacidad) return "Marca que has leído la información sobre protección de datos.";
    if (nombre.trim().length < 3) return "Escribe tu nombre y apellidos.";
    if (!hayTrazo) return "Dibuja tu firma en el recuadro.";
    return null;
  }

  function enviar(g: Geo) {
    const dataUrl = canvasRef.current?.toDataURL("image/png") ?? "";
    startTransition(async () => {
      const r = await firmarContratoRemotoAction({
        token,
        nombre_firmante: nombre.trim(),
        firma_png: dataUrl,
        acepta_contrato: acepta,
        solicita_inicio_anticipado: solicitaInicio,
        ...(alta
          ? { acepta_mandato: domicilia ? aceptaMandato : undefined, acepta_privacidad: aceptaPrivacidad, comunicaciones }
          : {}),
        geo: g.estado === "pendiente" || g.estado === "pidiendo" ? { estado: "no_disponible" } : g,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setHecho({ sha: r.sha256 });
    });
  }

  async function firmar() {
    setError(null);
    const fallo = validar();
    if (fallo) {
      setError(fallo);
      return;
    }
    // Si aún no se ha pedido la ubicación, se pide ahora (una vez, a la vista).
    if (geo.estado === "pendiente") {
      setGeo({ estado: "pidiendo" });
      const g = await pedirUbicacion();
      setGeo(g);
      if (g.estado !== "obtenida") return; // se explica abajo y decide el firmante
      enviar(g);
      return;
    }
    enviar(geo);
  }

  if (hecho) return <YaFirmado vista={vista} huella={hecho.sha} />;

  const geoFallida = geo.estado === "denegada" || geo.estado === "no_disponible" || geo.estado === "tiempo_agotado";

  return (
    <Marco>
      <Cabecera vista={vista} subtitulo="Contrato para firmar" />

      <div className="rounded-2xl border bg-white p-4">
        <h2 className="mb-3 text-base font-bold text-slate-900">Resumen</h2>
        <dl className="grid grid-cols-1 gap-2 text-base">
          {c.referencia && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Referencia</dt>
              <dd className="font-mono font-semibold">{c.referencia}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Modalidad</dt>
            <dd className="font-semibold">{MODALIDAD[c.modalidad] ?? c.modalidad}</dd>
          </div>
          {c.meses != null && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Duración</dt>
              <dd className="font-semibold">{c.meses} meses</dd>
            </div>
          )}
          {c.cuota_cents != null && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Cuota al mes</dt>
              <dd className="font-semibold">{eur(c.cuota_cents)}</dd>
            </div>
          )}
          {c.total_cents != null && c.modalidad === "cash" && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Total</dt>
              <dd className="font-semibold">{eur(c.total_cents)}</dd>
            </div>
          )}
        </dl>
        <a
          href={vista.pdfUrl}
          target="_blank"
          rel="noopener"
          className={`${BOTON} mt-4 gap-2 border border-slate-300 bg-white text-slate-900`}
        >
          <FileText className="h-5 w-5" /> Leer el contrato completo (PDF)
        </a>
        <p className="mt-2 text-xs text-slate-500">
          Lo que firmas es exactamente este documento. Enlace válido hasta el{" "}
          {new Date(c.caduca).toLocaleDateString("es-ES", { day: "numeric", month: "long" })}.
        </p>
        {onCorregir && (
          <button
            type="button"
            onClick={onCorregir}
            className="mt-2 min-h-11 w-full text-sm font-semibold text-slate-700 underline"
          >
            Hay un dato mal: corregir mis datos
          </button>
        )}
      </div>

      {alta?.condiciones && <ResumenCondiciones condiciones={alta.condiciones} />}

      {alta?.requiereDni && (
        <DniAlta token={token} motivo={alta.motivoDni} caras={carasDni} onSubida={(cara) => setCarasDni((x) => [...new Set([...x, cara])])} />
      )}

      <div className="space-y-4 rounded-2xl border bg-white p-4">
        <h2 className="text-base font-bold text-slate-900">Aceptar y firmar</h2>

        <label className="flex items-start gap-3 text-base text-slate-800">
          <input
            type="checkbox"
            checked={acepta}
            onChange={(e) => setAcepta(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>{CASILLA_ACEPTO.texto}</span>
        </label>

        {alta && domicilia && (
          <label className="flex items-start gap-3 text-base text-slate-800">
            <input
              type="checkbox"
              checked={aceptaMandato}
              onChange={(e) => setAceptaMandato(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>{CASILLA_MANDATO.texto}</span>
          </label>
        )}

        {alta && (
          <label className="flex items-start gap-3 text-base text-slate-800">
            <input
              type="checkbox"
              checked={aceptaPrivacidad}
              onChange={(e) => setAceptaPrivacidad(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>{CASILLA_PRIVACIDAD.texto}</span>
          </label>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-sm text-slate-700">{AVISO_DESISTIMIENTO_FIRMA}</p>
          <label className="mt-3 flex items-start gap-3 text-base text-slate-800">
            <input
              type="checkbox"
              checked={solicitaInicio}
              onChange={(e) => setSolicitaInicio(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>{CASILLA_SOLICITUD_EXPRESA.texto}</span>
          </label>
          <p className="mt-2 text-xs text-slate-500">{AYUDA_SOLICITUD_EXPRESA}</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <MapPin className="h-4 w-4" /> Ubicación
          </div>
          {geo.estado === "obtenida" ? (
            <p className="mt-1 text-sm text-emerald-700">Ubicación añadida (precisión ±{Math.round(geo.precision_m)} m).</p>
          ) : geoFallida ? (
            <div className="mt-1 space-y-2 text-sm text-slate-700">
              <p>
                {geo.estado === "denegada"
                  ? "No has dado permiso para usar tu ubicación. Si quieres añadirla, permite la ubicación para esta página en los ajustes del navegador y pulsa «Reintentar»."
                  : geo.estado === "tiempo_agotado"
                    ? "Tu dispositivo ha tardado demasiado en dar la ubicación."
                    : "Tu dispositivo no ofrece la ubicación."}
              </p>
              <p>Puedes firmar sin ella con el botón de abajo: quedará anotado el motivo en el certificado.</p>
              <button
                type="button"
                onClick={anadirUbicacion}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold"
              >
                Reintentar
              </button>
            </div>
          ) : (
            <div className="mt-1 space-y-2 text-sm text-slate-700">
              <p>{TEXTO_UBICACION}</p>
              <button
                type="button"
                onClick={anadirUbicacion}
                disabled={geo.estado === "pidiendo"}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-60"
              >
                {geo.estado === "pidiendo" ? "Obteniendo ubicación…" : "Añadir mi ubicación"}
              </button>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700" htmlFor="nombre-firmante">
            Tu nombre y apellidos
          </label>
          <input
            id="nombre-firmante"
            autoComplete="name"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            className="mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
          />
        </div>

        <LienzoFirma lienzo={lienzo} />

        {alta && (
          <label className="flex items-start gap-3 text-base text-slate-800">
            <input
              type="checkbox"
              checked={comunicaciones}
              onChange={(e) => setComunicaciones(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>{CASILLA_COMUNICACIONES.texto}</span>
          </label>
        )}

        <p className="text-xs text-slate-500">{AVISO_EVIDENCIAS.texto}</p>

        {error && <Aviso texto={error} />}

        <button
          type="button"
          onClick={firmar}
          disabled={pending || geo.estado === "pidiendo"}
          className={`${BOTON} bg-emerald-700 text-white`}
        >
          {pending ? "Firmando…" : "Firmar contrato con obligación de pago"}
        </button>
      </div>
    </Marco>
  );
}

// ---------------------------------------------------------------------------
// Prueba gratuita a distancia: leer las condiciones, marcar «Estoy conforme»
// y firmar (sin compromiso; mismas evidencias que la firma del contrato)
// ---------------------------------------------------------------------------
function pedirUbicacionNavegador(): Promise<Geo> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ estado: "no_disponible" });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ estado: "obtenida", lat: pos.coords.latitude, lng: pos.coords.longitude, precision_m: pos.coords.accuracy }),
      (err) => resolve({ estado: err.code === 1 ? "denegada" : err.code === 3 ? "tiempo_agotado" : "no_disponible" }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  });
}

function ConformidadPrueba({ token, vista, onCorregir }: { token: string; vista: VistaFirma; onCorregir: () => void }) {
  const p = vista.alta?.prueba ?? null;
  const [conforme, setConforme] = useState(false);
  const [privacidad, setPrivacidad] = useState(false);
  const [comunicaciones, setComunicaciones] = useState(false);
  const [nombre, setNombre] = useState("");
  const [geo, setGeo] = useState<Geo>({ estado: "pendiente" });
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ sha: string | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const lienzo = useLienzoFirma();

  async function anadirUbicacion() {
    setGeo({ estado: "pidiendo" });
    setGeo(await pedirUbicacionNavegador());
  }

  function enviar(g: Geo) {
    const dataUrl = lienzo.canvasRef.current?.toDataURL("image/png") ?? "";
    startTransition(async () => {
      const r = await aceptarPruebaRemotaAction({
        token,
        nombre_firmante: nombre.trim(),
        firma_png: dataUrl,
        conforme,
        acepta_privacidad: privacidad,
        comunicaciones,
        geo: g.estado === "pendiente" || g.estado === "pidiendo" ? { estado: "no_disponible" } : g,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setHecho({ sha: r.sha256 });
    });
  }

  async function aceptar() {
    setError(null);
    if (!conforme) return setError("Marca que estás conforme con las condiciones de la prueba.");
    if (!privacidad) return setError("Marca que has leído la información sobre protección de datos.");
    if (nombre.trim().length < 3) return setError("Escribe tu nombre y apellidos.");
    if (!lienzo.hayTrazo) return setError("Dibuja tu firma en el recuadro.");
    if (geo.estado === "pendiente") {
      setGeo({ estado: "pidiendo" });
      const g = await pedirUbicacionNavegador();
      setGeo(g);
      if (g.estado !== "obtenida") return; // se explica abajo y decide el cliente
      enviar(g);
      return;
    }
    enviar(geo);
  }

  if (hecho) return <YaFirmado vista={vista} huella={hecho.sha} />;
  const geoFallida = geo.estado === "denegada" || geo.estado === "no_disponible" || geo.estado === "tiempo_agotado";

  return (
    <Marco>
      <Cabecera vista={vista} subtitulo="Prueba gratuita" />
      {p && <ResumenPrueba prueba={p} />}
      <div className="rounded-2xl border bg-white p-4">
        <a href={vista.pdfUrl} target="_blank" rel="noopener" className={`${BOTON} gap-2 border border-slate-300 bg-white text-slate-900`}>
          <FileText className="h-5 w-5" /> Leer las condiciones completas (PDF)
        </a>
        <p className="mt-2 text-xs text-slate-500">Lo que aceptas es exactamente este documento.</p>
        <button type="button" onClick={onCorregir} className="mt-2 min-h-11 w-full text-sm font-semibold text-slate-700 underline">
          Hay un dato mal: corregir mis datos
        </button>
      </div>

      <div className="space-y-4 rounded-2xl border bg-white p-4">
        <h2 className="text-base font-bold text-slate-900">Aceptar y firmar la prueba</h2>
        <label className="flex items-start gap-3 text-base text-slate-800">
          <input type="checkbox" checked={conforme} onChange={(e) => setConforme(e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
          <span>{CASILLA_CONFORME_PRUEBA.texto}</span>
        </label>
        <label className="flex items-start gap-3 text-base text-slate-800">
          <input type="checkbox" checked={privacidad} onChange={(e) => setPrivacidad(e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
          <span>{CASILLA_PRIVACIDAD_PRUEBA.texto}</span>
        </label>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <MapPin className="h-4 w-4" /> Ubicación
          </div>
          {geo.estado === "obtenida" ? (
            <p className="mt-1 text-sm text-emerald-700">Ubicación añadida (precisión ±{Math.round(geo.precision_m)} m).</p>
          ) : geoFallida ? (
            <div className="mt-1 space-y-2 text-sm text-slate-700">
              <p>
                {geo.estado === "denegada"
                  ? "No has dado permiso para usar tu ubicación. Si quieres añadirla, permite la ubicación para esta página en los ajustes del navegador y pulsa «Reintentar»."
                  : geo.estado === "tiempo_agotado"
                    ? "Tu dispositivo ha tardado demasiado en dar la ubicación."
                    : "Tu dispositivo no ofrece la ubicación."}
              </p>
              <p>Puedes firmar sin ella con el botón de abajo: quedará anotado el motivo en el certificado.</p>
              <button type="button" onClick={anadirUbicacion} className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold">
                Reintentar
              </button>
            </div>
          ) : (
            <div className="mt-1 space-y-2 text-sm text-slate-700">
              <p>{TEXTO_UBICACION}</p>
              <button
                type="button"
                onClick={anadirUbicacion}
                disabled={geo.estado === "pidiendo"}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-60"
              >
                {geo.estado === "pidiendo" ? "Obteniendo ubicación…" : "Añadir mi ubicación"}
              </button>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700" htmlFor="nombre-conforme">
            Tu nombre y apellidos
          </label>
          <input
            id="nombre-conforme"
            autoComplete="name"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            className="mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
          />
        </div>

        <LienzoFirma lienzo={lienzo} />

        <label className="flex items-start gap-3 text-base text-slate-800">
          <input
            type="checkbox"
            checked={comunicaciones}
            onChange={(e) => setComunicaciones(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>{CASILLA_COMUNICACIONES.texto}</span>
        </label>

        <p className="text-xs text-slate-500">{AVISO_EVIDENCIAS_PRUEBA.texto}</p>
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {AVISO_FIRMA_PRUEBA.texto}
        </p>
        {error && <Aviso texto={error} />}
        <button
          type="button"
          onClick={aceptar}
          disabled={pending || geo.estado === "pidiendo"}
          className={`${BOTON} bg-emerald-700 text-white`}
        >
          {pending ? "Firmando…" : "Firmar la prueba gratuita (sin compromiso)"}
        </button>
      </div>
    </Marco>
  );
}
