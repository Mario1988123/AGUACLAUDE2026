"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Mail } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { PasoEquipos } from "@/modules/asistente/paso-prueba-pantalla";
import type { EquipoPrueba } from "@/modules/asistente/paso-prueba";
import { DisponibilidadEditor } from "@/modules/free-trials/disponibilidad-editor";
import { resumenDisponibilidad, validarDisponibilidad, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { comprobarCorreoAltaAction, enviarPruebaRemotaAction, type ResultadoEnvioAlta } from "./alta-actions";
import type { DatosEnvioPrueba } from "./alta-lecturas-servidor";
import type { Prerrelleno } from "./envio-distancia";

/**
 * PRUEBA GRATUITA a distancia, lado comercial (Mario 2026-12-05): Destinatario
 * → Equipos → Cuándo puede → Enviar. El cliente rellena sus datos y marca que
 * está conforme con las condiciones; la prueba se crea al confirmar la
 * oficina. Mismos componentes que la prueba del asistente (equipos y días).
 */

const CAMPO = "mt-1 h-12 w-full rounded-xl border border-border bg-background px-3 text-base";
const BOTON = "flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:opacity-50";
const PASOS = ["Destinatario", "Equipos", "Cuándo", "Enviar"] as const;

function Tarjeta({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-base font-bold text-foreground">{titulo}</h2>
      {children}
    </section>
  );
}

export function NuevoEnvioPrueba({
  datos,
  puedeAgendar,
  inicial,
  onVerEnvios,
}: {
  datos: DatosEnvioPrueba;
  puedeAgendar: boolean;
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
  const [equipos, setEquiposState] = useState<EquipoPrueba[]>([]);
  const [disponibilidad, setDisponibilidad] = useState<Disponibilidad | null>(null);
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorEquipos, setErrorEquipos] = useState<string | null>(null);
  const [hecho, setHecho] = useState<Extract<ResultadoEnvioAlta, { ok: true }> | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [pending, startTransition] = useTransition();
  const buscarRef = useRef<HTMLInputElement>(null);
  const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const setEquipos = (f: (e: EquipoPrueba[]) => EquipoPrueba[]) => {
    setErrorEquipos(null);
    setEquiposState(f);
  };
  const elegidos = equipos.filter((e) => e.quantity > 0);

  function comprobarCorreo() {
    if (!emailValido) return;
    startTransition(async () => {
      const r = await comprobarCorreoAltaAction(email.trim());
      setExistentes(r.ok ? r.existentes : []);
    });
  }

  function errorDisponibilidad(): string | null {
    if (!disponibilidad) return puedeAgendar ? null : "Indica qué días y a qué horas se le puede instalar.";
    return validarDisponibilidad(disponibilidad);
  }

  function siguiente() {
    setError(null);
    if (paso === 0 && !emailValido) {
      setError("Escribe el correo del cliente.");
      return;
    }
    if (paso === 1 && elegidos.length === 0) {
      setErrorEquipos("Elige al menos un equipo.");
      return;
    }
    if (paso === 2) {
      const e = errorDisponibilidad();
      if (e) {
        setError(e);
        return;
      }
    }
    setPaso((p) => Math.min(p + 1, PASOS.length - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function enviar(soloCopiar: boolean) {
    setError(null);
    startTransition(async () => {
      const r = await enviarPruebaRemotaAction({
        email: email.trim(),
        nombre: nombre.trim(),
        telefono: telefono.trim(),
        party_kind: tipo,
        solo_copiar: soloCopiar,
        notas: notas.trim(),
        disponibilidad,
        items: elegidos.map((e) => ({ product_id: e.product_id, quantity: Math.floor(e.quantity) })),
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
      <Tarjeta titulo="Enlace listo">
        <div className="flex items-start gap-3">
          <Check aria-hidden className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div className="min-w-0 space-y-1 text-base">
            {hecho.correo_ok ? (
              <p>Hemos enviado el enlace de la prueba gratuita a {email.trim()}.</p>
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
          </>
        )}
        <button type="button" onClick={onVerEnvios} className={`${BOTON} w-full bg-primary text-primary-foreground`}>
          Ver mis envíos
        </button>
      </Tarjeta>
    );
  }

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
        <Tarjeta titulo="¿A quién se la envías?">
          <div>
            <label htmlFor="adp-email" className="block text-sm font-semibold text-foreground">
              Correo del cliente
            </label>
            <input
              id="adp-email"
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
            <label htmlFor="adp-nombre" className="block text-sm font-semibold text-foreground">
              Nombre (opcional)
            </label>
            <input id="adp-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" className={CAMPO} />
          </div>
          <div>
            <label htmlFor="adp-telefono" className="block text-sm font-semibold text-foreground">
              Teléfono (opcional)
            </label>
            <input
              id="adp-telefono"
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
          <p className="text-xs text-muted-foreground">
            El resto de datos (DNI y dirección de instalación) los rellena el cliente. No firma contrato: marca que está
            conforme con las condiciones de la prueba.
          </p>
        </Tarjeta>
      )}

      {paso === 1 && (
        <PasoEquipos
          productos={datos.productos}
          hayMarcados={datos.hayMarcados}
          equipos={equipos}
          setEquipos={setEquipos}
          errorEquipos={errorEquipos}
          buscarRef={buscarRef}
        />
      )}

      {paso === 2 && (
        <>
          <Tarjeta titulo="¿Qué días y a qué horas se le puede instalar?">
            <p className="text-sm text-muted-foreground">
              {puedeAgendar
                ? "Opcional: si lo sabes, quien agenda lo tendrá a mano."
                : "Quien agenda llamará al cliente con esto. La prueba dura " + datos.duracionDias + " días desde la instalación."}
            </p>
            <DisponibilidadEditor inicial={disponibilidad} onChange={setDisponibilidad} />
          </Tarjeta>
          <Tarjeta titulo="Notas para la oficina (opcional)">
            <textarea
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              rows={3}
              maxLength={1000}
              className="w-full rounded-xl border border-border bg-background p-3 text-base"
            />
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
              <dd className="font-semibold">Prueba gratuita · {datos.duracionDias} días</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Equipos</dt>
              <dd className="min-w-0 text-right font-semibold">
                {elegidos
                  .map((e) => {
                    const p = datos.productos.find((x) => x.id === e.product_id);
                    return `${e.quantity > 1 ? `${e.quantity} × ` : ""}${p?.nombre ?? "—"}`;
                  })
                  .join(", ")}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Cuándo</dt>
              <dd className="min-w-0 text-right font-semibold">{resumenDisponibilidad(disponibilidad).join(" · ") || "Sin indicar"}</dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">
            Se crea un lead «Enlace enviado» a tu nombre. Al confirmar la oficina pasa a cliente, se crea la prueba por
            agendar y el lead desaparece.
          </p>
          <button type="button" disabled={pending} onClick={() => enviar(false)} className={`${BOTON} w-full bg-primary text-primary-foreground`}>
            <Mail aria-hidden className="h-4 w-4" /> {pending ? "Enviando…" : "Enviar enlace por correo"}
          </button>
          <button type="button" disabled={pending} onClick={() => enviar(true)} className={`${BOTON} w-full border border-border bg-background`}>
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
