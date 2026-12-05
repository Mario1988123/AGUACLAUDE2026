"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Mail, Send } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { PasoTarifas } from "@/modules/asistente/paso-tarifas-pantalla";
import type { RefsPaso2 } from "@/modules/asistente/use-paso-tarifas";
import {
  duracionAlElegir,
  duracionesRenting,
  entradaPropuesta,
  importeTotal,
  validarTarifas,
  validezPorDefecto,
  type CampoTarifas,
  type EstadoTarifas,
  type ProductoTarifa,
} from "@/modules/asistente/paso-tarifas";
import {
  anularAltaAction,
  comprobarCorreoAltaAction,
  enviarAltaRemotaAction,
  reenviarAltaAction,
  type ResultadoEnvioAlta,
} from "./alta-actions";
import { NuevoEnvioPrueba } from "./envio-prueba-distancia";
import { CorregirAltaFirmada, type RellenoReenvio } from "./corregir-alta-firmada";
import type { DatosEnvioPrueba } from "./alta-lecturas-servidor";
import { copiarEnlaceFirmaRemotaAction } from "@/modules/contracts/remote-sign-actions";
import { FORMAS_PAGO_ALTA, type FiltroEnvios, type FormaPagoAlta } from "./alta";
import type { EnvioAltaVista } from "./alta-lecturas-servidor";

/**
 * Alta a distancia, lado comercial (fase 4): «Nuevo envío» en 4 pasos
 * (Destinatario → Condiciones → Pago → Enviar) y «Mis envíos». Móvil
 * primero: un bloque por tarjeta, botones de 48 px y pie fijo.
 */

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const CAMPO = "mt-1 h-12 w-full rounded-xl border border-border bg-background px-3 text-base";
const BOTON = "flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:opacity-50";
const PASOS = ["Destinatario", "Condiciones", "Pago", "Enviar"] as const;

function hace(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 60) return `hace ${Math.max(1, min)} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} ${d === 1 ? "día" : "días"}`;
}

function hora(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type Prerrelleno = { email: string; nombre: string; telefono: string; tipo: "individual" | "company" | null };

export function EnvioDistancia({
  productos,
  diasValidez,
  envios,
  verInicial,
  prueba,
  puedeAgendarPrueba,
}: {
  productos: ProductoTarifa[];
  diasValidez: number;
  envios: EnvioAltaVista[];
  verInicial: "nuevo" | "envios";
  /** null = sin pruebas gratuitas a distancia (no se pudo leer el catálogo de pruebas). */
  prueba: DatosEnvioPrueba | null;
  puedeAgendarPrueba: boolean;
}) {
  const [ver, setVer] = useState<"nuevo" | "envios">(verInicial);
  const [modalidad, setModalidad] = useState<"alquiler" | "prueba">("alquiler");
  // Tras anular un alta firmada para volver a enviarla: el nuevo envío sale relleno.
  const [prerrelleno, setPrerrelleno] = useState<{ datos: Prerrelleno; n: number } | null>(null);
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pb-28 pt-4">
      <div>
        <h1 className="text-xl font-bold text-foreground">Enviar para firmar a distancia</h1>
        <p className="text-sm text-muted-foreground">
          El cliente recibe un enlace, rellena sus datos y firma el alquiler o acepta la prueba gratuita. La oficina
          confirma el alta.
        </p>
      </div>
      <div role="tablist" className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
        {(
          [
            ["nuevo", "Nuevo envío"],
            ["envios", `Mis envíos (${envios.length})`],
          ] as const
        ).map(([k, t]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={ver === k}
            onClick={() => setVer(k)}
            className={cn(
              "min-h-11 rounded-lg text-sm font-semibold",
              ver === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            {t}
          </button>
        ))}
      </div>
      {ver === "nuevo" ? (
        <>
          {prueba && (
            <div role="radiogroup" aria-label="Qué envías" className="grid grid-cols-2 gap-2">
              {(
                [
                  ["alquiler", "Alquiler"],
                  ["prueba", "Prueba gratuita"],
                ] as const
              ).map(([v, t]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={modalidad === v}
                  onClick={() => setModalidad(v)}
                  className={cn(
                    "min-h-12 rounded-xl border text-sm font-semibold",
                    modalidad === v ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-background",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
          {modalidad === "prueba" && prueba ? (
            <NuevoEnvioPrueba
              key={`p-${prerrelleno?.n ?? 0}`}
              datos={prueba}
              puedeAgendar={puedeAgendarPrueba}
              inicial={prerrelleno?.datos ?? null}
              onVerEnvios={() => setVer("envios")}
            />
          ) : (
            <NuevoEnvio
              key={`a-${prerrelleno?.n ?? 0}`}
              productos={productos}
              diasValidez={diasValidez}
              inicial={prerrelleno?.datos ?? null}
              onVerEnvios={() => setVer("envios")}
            />
          )}
        </>
      ) : (
        <MisEnvios
          envios={envios}
          onReenviar={(e) => {
            setPrerrelleno((x) => ({ datos: e, n: (x?.n ?? 0) + 1 }));
            setVer("nuevo");
          }}
          onModalidad={setModalidad}
        />
      )}
    </div>
  );
}

function Tarjeta({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-base font-bold text-foreground">{titulo}</h2>
      {children}
    </section>
  );
}

function NuevoEnvio({
  productos,
  diasValidez,
  inicial,
  onVerEnvios,
}: {
  productos: ProductoTarifa[];
  diasValidez: number;
  inicial: Prerrelleno | null;
  onVerEnvios: () => void;
}) {
  const router = useRouter();
  const [paso, setPaso] = useState(0);
  const [email, setEmail] = useState(inicial?.email ?? "");
  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [telefono, setTelefono] = useState(inicial?.telefono ?? "");
  const [tipo, setTipo] = useState<"individual" | "company" | null>(inicial?.tipo ?? null);
  const [existentes, setExistentes] = useState<Array<{ entidad: string; nombre: string; visible: boolean; comercial: string | null }>>([]);
  const rentings = useMemo(() => duracionesRenting(productos), [productos]);
  const [estado, setEstado] = useState<EstadoTarifas>(() => ({
    modalidad: "alquiler",
    duracion: duracionAlElegir("rental", null, rentings),
    lineas: [],
  }));
  const [intentadoTarifas, setIntentadoTarifas] = useState(false);
  const [forma, setForma] = useState<FormaPagoAlta | null>(null);
  const [mesSiguiente, setMesSiguiente] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<Extract<ResultadoEnvioAlta, { ok: true }> | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [pending, startTransition] = useTransition();
  const refs: RefsPaso2 = {
    modalidad: useRef<HTMLDivElement>(null),
    duracion: useRef<HTMLDivElement>(null),
    equipos: useRef<HTMLDivElement>(null),
  };
  const erroresTarifas = validarTarifas(estado);
  const errorDe = (c: CampoTarifas) =>
    intentadoTarifas ? (erroresTarifas.find((e) => e.campo === c)?.texto ?? null) : null;
  const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  function comprobarCorreo() {
    if (!emailValido) return;
    startTransition(async () => {
      const r = await comprobarCorreoAltaAction(email.trim());
      setExistentes(r.ok ? r.existentes : []);
    });
  }

  function siguiente() {
    setError(null);
    if (paso === 0 && !emailValido) {
      setError("Escribe el correo del cliente.");
      return;
    }
    if (paso === 1) {
      setIntentadoTarifas(true);
      if (erroresTarifas.length > 0) {
        refs[erroresTarifas[0]!.campo].current?.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
    }
    if (paso === 2 && !forma) {
      setError("Elige la forma de pago de las cuotas.");
      return;
    }
    setPaso((p) => Math.min(p + 1, PASOS.length - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function enviar(soloCopiar: boolean) {
    if (!forma) return;
    setError(null);
    startTransition(async () => {
      let propuesta: Record<string, unknown>;
      try {
        propuesta = entradaPropuesta(estado, {
          customerId: "",
          validityUntil: validezPorDefecto(diasValidez),
          notes: "Alta a distancia",
          multiDireccion: false,
        }) as unknown as Record<string, unknown>;
      } catch {
        setError("Revisa las condiciones.");
        return;
      }
      const r = await enviarAltaRemotaAction({
        email: email.trim(),
        nombre: nombre.trim(),
        telefono: telefono.trim(),
        party_kind: tipo,
        forma_pago: forma,
        primera_cuota_mes_siguiente: mesSiguiente,
        solo_copiar: soloCopiar,
        propuesta,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setHecho(r);
      router.refresh();
    });
  }

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
    } catch {
      setError("No se pudo copiar. Mantén pulsado el enlace para copiarlo.");
    }
  }

  if (hecho) {
    return (
      <Tarjeta titulo={hecho.estado === "borrador" ? "Envío guardado" : "Enlace listo"}>
        <div className="flex items-start gap-3">
          <Check aria-hidden className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div className="min-w-0 space-y-1 text-base">
            {hecho.estado === "borrador" ? (
              <p>
                El precio está por debajo del mínimo: la propuesta espera aprobación. Cuando la aprueben, envía el enlace
                desde «Mis envíos».
              </p>
            ) : hecho.correo_ok ? (
              <p>Hemos enviado el enlace a {email.trim()}.</p>
            ) : (
              <p>
                {hecho.correo_error?.startsWith("Sin correo")
                  ? "No se ha mandado correo: copia el enlace y envíaselo por WhatsApp."
                  : "El correo no ha salido (revisa el remitente de la empresa). Copia el enlace y envíaselo por WhatsApp."}
              </p>
            )}
            <p className="text-sm text-muted-foreground">Código del envío: {hecho.codigo}</p>
          </div>
        </div>
        {hecho.sign_url && (
          <>
            <p className="break-all rounded-xl bg-muted p-3 font-mono text-xs">{hecho.sign_url}</p>
            <button type="button" onClick={() => copiar(hecho.sign_url!)} className={`${BOTON} w-full border border-border bg-background`}>
              <Copy aria-hidden className="h-4 w-4" /> {copiado ? "Copiado" : "Copiar enlace"}
            </button>
            <p className="text-xs text-muted-foreground">
              Aunque el enlace se reenvíe, solo puede abrirlo quien reciba el código en {email.trim()}.
            </p>
          </>
        )}
        <button type="button" onClick={onVerEnvios} className={`${BOTON} w-full bg-primary text-primary-foreground`}>
          Ver mis envíos
        </button>
      </Tarjeta>
    );
  }

  const cuota = importeTotal(estado.lineas);

  return (
    <>
      <ol className="grid grid-cols-4 gap-1" aria-label="Pasos">
        {PASOS.map((t, i) => (
          <li
            key={t}
            aria-current={i === paso ? "step" : undefined}
            className={cn(
              "rounded-lg px-1 py-2 text-center text-xs font-semibold",
              i === paso ? "bg-primary text-primary-foreground" : i < paso ? "bg-primary/15 text-foreground" : "bg-muted text-muted-foreground",
            )}
          >
            {i + 1}. {t}
          </li>
        ))}
      </ol>

      {paso === 0 && (
        <Tarjeta titulo="¿A quién se lo envías?">
          <div>
            <label htmlFor="ad-email" className="block text-sm font-semibold text-foreground">
              Correo del cliente
            </label>
            <input
              id="ad-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setExistentes([]);
              }}
              onBlur={comprobarCorreo}
              className={CAMPO}
            />
          </div>
          {existentes.length > 0 && (
            <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">Ese correo ya existe:</p>
                <ul className="mt-1 list-disc pl-4">
                  {existentes.map((x, i) => (
                    <li key={i}>
                      {x.entidad === "lead" ? "Lead" : "Cliente"} {x.visible ? `«${x.nombre}»` : "de otro comercial"}
                      {x.comercial ? ` (lo lleva ${x.comercial})` : ""}
                    </li>
                  ))}
                </ul>
                <p className="mt-1">Puedes seguir: la oficina verá el posible duplicado al confirmar.</p>
              </div>
            </div>
          )}
          <div>
            <label htmlFor="ad-nombre" className="block text-sm font-semibold text-foreground">
              Nombre (opcional)
            </label>
            <input id="ad-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" className={CAMPO} />
          </div>
          <div>
            <label htmlFor="ad-telefono" className="block text-sm font-semibold text-foreground">
              Teléfono (opcional)
            </label>
            <input
              id="ad-telefono"
              type="tel"
              inputMode="tel"
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              autoComplete="off"
              className={CAMPO}
            />
          </div>
          <div role="radiogroup" aria-label="Tipo de cliente" className="grid grid-cols-2 gap-2">
            {(
              [
                ["individual", "Particular"],
                ["company", "Empresa"],
              ] as const
            ).map(([v, t]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={tipo === v}
                onClick={() => setTipo(tipo === v ? null : v)}
                className={cn(
                  "min-h-12 rounded-xl border text-sm font-semibold",
                  tipo === v ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-background",
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">El resto de datos (DNI, dirección, IBAN) los rellena el cliente.</p>
        </Tarjeta>
      )}

      {paso === 1 && (
        <PasoTarifas
          productos={productos}
          destinatario={{ party_kind: tipo ?? "individual", is_autonomo: false }}
          estado={estado}
          setEstado={setEstado}
          errorDe={errorDe}
          refs={refs}
          soloLectura={null}
          propuestaId={null}
          soloModalidades={["alquiler"]}
        />
      )}

      {paso === 2 && (
        <>
          <Tarjeta titulo="Forma de pago de las cuotas">
            <div role="radiogroup" className="space-y-2">
              {FORMAS_PAGO_ALTA.map((f) => (
                <button
                  key={f.valor}
                  type="button"
                  role="radio"
                  aria-checked={forma === f.valor}
                  onClick={() => setForma(f.valor)}
                  className={cn(
                    "flex min-h-14 w-full flex-col items-start justify-center rounded-xl border px-3 py-2 text-left",
                    forma === f.valor ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-background",
                  )}
                >
                  <span className="text-base font-semibold">{f.etiqueta}</span>
                  <span className="text-sm text-muted-foreground">{f.detalle}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">El IBAN no lo escribes tú: lo pondrá el cliente.</p>
          </Tarjeta>
          <Tarjeta titulo="Primera cuota">
            <p className="text-sm text-muted-foreground">
              El contrato empezará el día en que el cliente rellene sus datos. Si no es día 1, ¿de qué mes es la 1.ª cuota?
            </p>
            <div role="radiogroup" className="grid grid-cols-2 gap-2">
              {(
                [
                  [false, "Este mes"],
                  [true, "Mes siguiente"],
                ] as const
              ).map(([v, t]) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={mesSiguiente === v}
                  onClick={() => setMesSiguiente(v)}
                  className={cn(
                    "min-h-12 rounded-xl border text-sm font-semibold",
                    mesSiguiente === v ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-background",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </Tarjeta>
        </>
      )}

      {paso === 3 && (
        <Tarjeta titulo="Revisa y envía">
          <dl className="space-y-2 text-base">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Para</dt>
              <dd className="min-w-0 break-all text-right font-semibold">{email.trim()}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Modalidad</dt>
              <dd className="font-semibold">Alquiler · {estado.duracion ?? "—"} meses</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Equipos</dt>
              <dd className="text-right font-semibold">{estado.lineas.reduce((s, l) => s + l.quantity, 0)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Cuota</dt>
              <dd className="font-semibold">{EUR.format(cuota / 100)}/mes</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Pago</dt>
              <dd className="font-semibold">{FORMAS_PAGO_ALTA.find((f) => f.valor === forma)?.etiqueta}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">1.ª cuota</dt>
              <dd className="font-semibold">{mesSiguiente ? "Mes siguiente" : "Este mes"}</dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">
            Se crea un lead «Enlace enviado» a tu nombre. Al confirmar la oficina pasa a cliente y el lead desaparece.
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => enviar(false)}
            className={`${BOTON} w-full bg-primary text-primary-foreground`}
          >
            <Mail aria-hidden className="h-4 w-4" /> {pending ? "Enviando…" : "Enviar enlace por correo"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => enviar(true)}
            className={`${BOTON} w-full border border-border bg-background`}
          >
            <Copy aria-hidden className="h-4 w-4" /> Crear y solo copiar enlace (WhatsApp)
          </button>
        </Tarjeta>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-destructive bg-destructive/10 p-3 text-sm text-foreground">
          {error}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-2xl gap-2">
          <button
            type="button"
            onClick={() => setPaso((p) => Math.max(0, p - 1))}
            disabled={paso === 0 || pending}
            className={`${BOTON} flex-1 border border-border bg-background`}
          >
            Atrás
          </button>
          {paso < PASOS.length - 1 && (
            <button type="button" onClick={siguiente} disabled={pending} className={`${BOTON} flex-[2] bg-primary text-primary-foreground`}>
              Siguiente
            </button>
          )}
        </div>
      </div>
    </>
  );
}

const FILTROS: Array<[FiltroEnvios, string]> = [
  ["pendientes", "Pendientes"],
  ["firmados", "Firmados"],
  ["cerrados", "Cerrados"],
];

function MisEnvios({
  envios,
  onReenviar,
  onModalidad,
}: {
  envios: EnvioAltaVista[];
  onReenviar: (p: Prerrelleno) => void;
  onModalidad: (m: "alquiler" | "prueba") => void;
}) {
  const [filtro, setFiltro] = useState<FiltroEnvios>("pendientes");
  const lista = envios.filter((e) => e.grupo === filtro);
  return (
    <div className="space-y-3">
      <div role="tablist" className="flex gap-2 overflow-x-auto">
        {FILTROS.map(([k, t]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={filtro === k}
            onClick={() => setFiltro(k)}
            className={cn(
              "min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold",
              filtro === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
            )}
          >
            {t} ({envios.filter((e) => e.grupo === k).length})
          </button>
        ))}
      </div>
      {lista.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No hay envíos aquí.
        </p>
      ) : (
        lista.map((e) => (
          <TarjetaEnvio
            key={e.id}
            envio={e}
            onReenviar={(p) => {
              onModalidad(e.modalidad);
              onReenviar(p);
            }}
          />
        ))
      )}
    </div>
  );
}

function TarjetaEnvio({ envio, onReenviar }: { envio: EnvioAltaVista; onReenviar: (p: Prerrelleno) => void }) {
  const router = useRouter();
  const [abierta, setAbierta] = useState(false);
  const [anulando, setAnulando] = useState(false);
  const [corrigiendo, setCorrigiendo] = useState(false);
  // Datos corregidos que irán rellenos en el envío nuevo (volver a firmar).
  const [relleno, setRelleno] = useState<RellenoReenvio | null>(null);
  // Firmada y sin decidir la oficina: se puede corregir o anular (Mario 2026-12-05).
  const firmadaSinDecidir = envio.estado === "firmado";
  const esPrueba = envio.modalidad === "prueba";
  const [motivo, setMotivo] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const pendiente = envio.grupo === "pendientes";
  const ultimo = envio.eventos[envio.eventos.length - 1];

  function reenviar() {
    setMensaje(null);
    startTransition(async () => {
      const r = await reenviarAltaAction({ sobre_id: envio.id });
      setMensaje(r.ok ? (r.correo_ok ? "Enlace enviado de nuevo." : "Enlace nuevo creado; el correo no salió: cópialo.") : r.error);
      router.refresh();
    });
  }
  function copiar() {
    setMensaje(null);
    startTransition(async () => {
      const r = await copiarEnlaceFirmaRemotaAction({ sobre_id: envio.id });
      if (!r.ok) {
        setMensaje(r.error);
        return;
      }
      try {
        await navigator.clipboard.writeText(r.sign_url);
        setMensaje("Enlace copiado.");
      } catch {
        setMensaje(r.sign_url);
      }
    });
  }
  function anular(yReenviar: boolean) {
    setMensaje(null);
    startTransition(async () => {
      const r = await anularAltaAction({ sobre_id: envio.id, motivo });
      setMensaje(r.ok ? "Envío anulado." : r.error);
      if (r.ok) {
        setAnulando(false);
        router.refresh();
        if (yReenviar) {
          onReenviar({
            email: envio.signer_email,
            nombre: relleno?.nombre || envio.signer_name || "",
            telefono: relleno?.telefono ?? "",
            tipo: relleno?.tipo ?? null,
          });
        }
      }
    });
  }

  return (
    <article className="space-y-2 rounded-2xl border border-border bg-card p-4">
      <button type="button" onClick={() => setAbierta((a) => !a)} className="block w-full text-left" aria-expanded={abierta}>
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 break-words text-base font-semibold text-foreground">
            {envio.signer_name || envio.signer_email}
          </span>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{envio.etiqueta}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {esPrueba
            ? `Prueba gratuita${envio.prueba ? ` · ${envio.prueba.duracion_dias} días` : ""}`
            : `Alquiler ${envio.condiciones ? `· ${EUR.format(envio.condiciones.cuota_total_cents / 100)}/mes` : ""}`}{" "}
          · {hace(envio.sent_at)}
          {ultimo ? ` · ${ultimo.etiqueta.toLowerCase()}` : ""}
        </p>
        {envio.comercial && <p className="text-xs text-muted-foreground">Envió: {envio.comercial}</p>}
      </button>
      {abierta && (
        <div className="space-y-3 border-t border-border pt-3">
          <ol className="space-y-1 text-sm">
            {envio.eventos.map((ev, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>{ev.etiqueta}</span>
                <span className="shrink-0 text-muted-foreground">{hora(ev.ocurrido_at)}</span>
              </li>
            ))}
          </ol>
          {envio.motivo_rechazo && <p className="text-sm text-destructive">Motivo del rechazo: {envio.motivo_rechazo}</p>}
          {envio.avisos.length > 0 && (
            <ul className="space-y-1 text-sm">
              {envio.avisos.map((a, i) => (
                <li key={i} className={a.importante ? "font-semibold text-amber-800" : "text-muted-foreground"}>
                  {a.texto}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            {(pendiente || envio.estado === "borrador") && (
              <button type="button" disabled={pending} onClick={reenviar} className={`${BOTON} border border-border bg-background text-sm`}>
                <Send aria-hidden className="h-4 w-4" /> {envio.estado === "borrador" ? "Enviar enlace" : "Reenviar"}
              </button>
            )}
            {pendiente && envio.estado !== "borrador" && (
              <button type="button" disabled={pending} onClick={copiar} className={`${BOTON} border border-border bg-background text-sm`}>
                <Copy aria-hidden className="h-4 w-4" /> Copiar enlace
              </button>
            )}
            {firmadaSinDecidir && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setCorrigiendo((x) => !x);
                  setAnulando(false);
                }}
                className={`${BOTON} border border-border bg-background text-sm`}
              >
                Corregir datos
              </button>
            )}
            {(pendiente || firmadaSinDecidir) && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setAnulando((x) => !x);
                  setCorrigiendo(false);
                }}
                className={`${BOTON} border border-destructive/40 bg-background text-sm text-destructive`}
              >
                Anular
              </button>
            )}
            {envio.contract_id && envio.grupo === "firmados" && (
              <Link href={`/contratos/${envio.contract_id}` as never} className={`${BOTON} border border-border bg-background text-sm`}>
                Ver contrato firmado
              </Link>
            )}
            {esPrueba && envio.signed_at && (
              <a
                href={`/api/pdf/firma-remota/${envio.id}`}
                target="_blank"
                rel="noopener"
                className={`${BOTON} border border-border bg-background text-sm`}
              >
                Condiciones aceptadas (PDF)
              </a>
            )}
            {envio.free_trial_id && (
              <Link href={`/pruebas-gratuitas/${envio.free_trial_id}` as never} className={`${BOTON} border border-border bg-background text-sm`}>
                Ver la prueba
              </Link>
            )}
          </div>
          {corrigiendo && (
            <CorregirAltaFirmada
              sobreId={envio.id}
              esPrueba={esPrueba}
              onHecho={() => {
                setCorrigiendo(false);
                router.refresh();
              }}
              onAnularParaReenviar={(motivoAuto, datosNuevos) => {
                setRelleno(datosNuevos);
                setCorrigiendo(false);
                setAnulando(true);
                setMotivo(motivoAuto);
              }}
            />
          )}
          {anulando && (
            <div className="space-y-2">
              {firmadaSinDecidir && (
                <p className="text-sm text-muted-foreground">
                  El cliente ya {esPrueba ? "aceptó" : "firmó"}: se cancela {esPrueba ? "el alta" : "el contrato"} y su ficha
                  nueva se da de baja. El PDF {esPrueba ? "aceptado" : "firmado"} se conserva.
                </p>
              )}
              <label htmlFor={`motivo-${envio.id}`} className="block text-sm font-semibold">
                Motivo de la anulación
              </label>
              <input id={`motivo-${envio.id}`} value={motivo} onChange={(e) => setMotivo(e.target.value)} className={CAMPO} />
              <button
                type="button"
                disabled={pending || motivo.trim().length < 3}
                onClick={() => anular(false)}
                className={`${BOTON} w-full bg-destructive text-destructive-foreground`}
              >
                Anular el envío
              </button>
              {firmadaSinDecidir && (
                <button
                  type="button"
                  disabled={pending || motivo.trim().length < 3}
                  onClick={() => anular(true)}
                  className={`${BOTON} w-full border border-border bg-background`}
                >
                  <Send aria-hidden className="h-4 w-4" /> Anular y preparar un envío nuevo
                </button>
              )}
            </div>
          )}
          {mensaje && <p className="break-all text-sm text-foreground">{mensaje}</p>}
        </div>
      )}
    </article>
  );
}
