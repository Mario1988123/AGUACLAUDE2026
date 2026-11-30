"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Building2, CheckCircle2, ExternalLink, Plus, RotateCcw, User } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { DedupeWarning } from "@/shared/components/dedupe-warning";
import { useDedupe } from "@/shared/hooks/use-dedupe";
import {
  DEFAULT_PHONE_PREFIX,
  EUROPE_PHONE_PREFIXES,
  combinePhoneValue,
} from "@/shared/lib/phone/prefixes";
import { LEAD_ORIGIN, ORIGIN_LABEL } from "@/modules/leads/schemas";
import { valorOrigenPropio, type OrigenPropio } from "@/modules/leads/origen-valor";
import { convertLeadToCustomerSafeAction } from "@/modules/leads/actions";
import { Armazon } from "./armazon";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "./columna-derecha";
import { PieAccion } from "./pie-accion";
import { crearLeadAsistenteAction } from "./lead-corto-actions";
import {
  esErrorDuplicado,
  validarLeadCorto,
  type CampoLeadCorto,
  type DatosLeadCorto,
  type ResumenLead,
  type TipoTitular,
} from "./lead-corto";
import type { FaltaItem } from "./tipos";

type ErrorServidor = { texto: string; accion: "crear" | "convertir"; duplicado: boolean };

const CLASE_CAMPO =
  "h-14 w-full rounded-xl border border-border bg-card px-4 text-[17px] font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive";

function horaCorta(d: Date): string {
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Lead corto del asistente AS (fase 3, decisión 17.8): una sola pantalla con
 * lo básico. Al crear, la misma pantalla enseña el lead con «Pasar a cliente».
 */
export function LeadCortoPantalla({
  origenesPropios,
  leadInicial,
  leadNoEncontrado = false,
  seAsignaATi,
  salirHref,
}: {
  origenesPropios: OrigenPropio[];
  leadInicial: ResumenLead | null;
  leadNoEncontrado?: boolean;
  /** Nivel 3 (comercial / teleoperador): el alta clásica se lo asigna a sí mismo. */
  seAsignaATi: boolean;
  salirHref: string;
}) {
  const router = useRouter();
  const [lead, setLead] = useState<ResumenLead | null>(leadInicial);
  const [guardadoA, setGuardadoA] = useState<Date | null>(null);

  const [tipo, setTipo] = useState<TipoTitular>("individual");
  const [nombre, setNombre] = useState("");
  const [apellidos, setApellidos] = useState("");
  const [prefijo, setPrefijo] = useState(DEFAULT_PHONE_PREFIX);
  const [numero, setNumero] = useState("");
  const [email, setEmail] = useState("");
  const [origen, setOrigen] = useState("");
  const [nota, setNota] = useState("");

  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorServidor, setErrorServidor] = useState<ErrorServidor | null>(
    leadNoEncontrado
      ? { texto: "No se encontró ese lead o no tienes acceso a él.", accion: "crear", duplicado: false }
      : null,
  );

  const refs = {
    nombre: useRef<HTMLInputElement>(null),
    apellidos: useRef<HTMLInputElement>(null),
    telefono: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    origen: useRef<HTMLSelectElement>(null),
    nota: useRef<HTMLTextAreaElement>(null),
  };

  const telefono = combinePhoneValue(prefijo, numero);
  const datos: DatosLeadCorto = { tipo, nombre, apellidos, telefono, email, origen, nota };
  const errores = validarLeadCorto(datos);
  const errorDe = (c: CampoLeadCorto) =>
    intentado ? errores.find((e) => e.campo === c)?.texto ?? null : null;

  const dedupe = useDedupe({ email, phone: numero.trim() ? telefono : "" });

  const pendientes = new Set(errores.map((e) => e.campo));
  const faltas: FaltaItem[] = [
    { clave: "nombre", texto: tipo === "company" ? "Nombre de la empresa" : "Nombre", hecho: !pendientes.has("nombre") },
    { clave: "telefono", texto: "Teléfono", hecho: !pendientes.has("telefono") },
    { clave: "origen", texto: "Origen del lead", hecho: !pendientes.has("origen") },
  ];

  function enfocar(c: CampoLeadCorto) {
    const el = refs[c].current;
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function alIntro(siguiente: keyof typeof refs) {
    return (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      refs[siguiente].current?.focus();
    };
  }

  async function crear() {
    setIntentado(true);
    if (errores.length > 0) {
      enfocar(errores[0]!.campo);
      return;
    }
    setGuardando(true);
    setErrorServidor(null);
    try {
      const r = await crearLeadAsistenteAction(datos);
      if (!r.ok) {
        const duplicado = esErrorDuplicado(r.error);
        setErrorServidor({ texto: r.error, accion: "crear", duplicado });
        if (duplicado) enfocar("telefono");
        return;
      }
      const resumen: ResumenLead = r.lead ?? {
        id: r.lead_id,
        nombre: `${nombre} ${tipo === "company" ? "" : apellidos}`.trim(),
        telefono,
        email: email.trim() || null,
        origen: etiquetaDeValor(origen, origenesPropios),
        nota: nota.trim() || null,
        estado: "new",
        clienteId: null,
      };
      setLead(resumen);
      setGuardadoA(new Date());
      // La URL apunta al lead: recargar o volver atrás no lo duplica.
      window.history.replaceState(null, "", `?lead_id=${r.lead_id}`);
    } catch (e) {
      setErrorServidor({
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
        accion: "crear",
        duplicado: false,
      });
    } finally {
      setGuardando(false);
    }
  }

  // «Un compromiso, una confirmación»: convertir no se deshace desde la app.
  const [confirmando, setConfirmando] = useState(false);

  async function pasarACliente() {
    if (!lead) return;
    if (lead.clienteId) {
      setGuardando(true);
      router.push(`/asistente/alta?customer_id=${lead.clienteId}` as never);
      return;
    }
    if (!confirmando) {
      setConfirmando(true);
      return;
    }
    setGuardando(true);
    setErrorServidor(null);
    try {
      const r = await convertLeadToCustomerSafeAction(lead.id);
      if (!r.ok) {
        setErrorServidor({ texto: r.error, accion: "convertir", duplicado: false });
        setGuardando(false);
        return;
      }
      // Sigue «guardando» hasta que cargue el alta.
      router.push(`/asistente/alta?customer_id=${r.customer_id}` as never);
    } catch (e) {
      setErrorServidor({
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
        accion: "convertir",
        duplicado: false,
      });
      setGuardando(false);
    }
  }

  function otroLead() {
    setLead(null);
    setGuardadoA(null);
    setErrorServidor(null);
    setIntentado(false);
    setNombre("");
    setApellidos("");
    setNumero("");
    setEmail("");
    setOrigen("");
    setNota("");
    window.history.replaceState(null, "", window.location.pathname);
  }

  const reintentar = errorServidor?.accion === "convertir" ? pasarACliente : crear;
  const avisoError = errorServidor && (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-2xl border-2 border-destructive bg-destructive/10 p-4 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-foreground">
            {errorServidor.accion === "convertir"
              ? "No se pudo pasar a cliente"
              : leadNoEncontrado && !intentado
                ? "Lead no disponible"
                : "No se pudo crear el lead"}
          </p>
          <p className="mt-0.5 break-words text-foreground">{errorServidor.texto}</p>
          {errorServidor.duplicado && (
            <p className="mt-1 text-muted-foreground">Revisa el teléfono o el email antes de seguir.</p>
          )}
        </div>
      </div>
      {!errorServidor.duplicado && !(leadNoEncontrado && !intentado && !lead) && (
        <button
          type="button"
          onClick={reintentar}
          disabled={guardando}
          className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
        >
          <RotateCcw aria-hidden className="h-4 w-4" />
          Reintentar
        </button>
      )}
    </div>
  );

  // ── Lead ya creado: resumen + «Pasar a cliente» ─────────────────────────
  if (lead) {
    const yaCliente = Boolean(lead.clienteId);
    return (
      <Armazon
        migas="Leads › Lead"
        titulo={lead.nombre}
        estadoGuardado={guardadoA ? `Guardado ${horaCorta(guardadoA)}` : "Lead guardado"}
        faltan={0}
        salirHref={salirHref}
        pasoKey="lead-creado"
        barraPasos={null}
        columnaDerecha={
          <ColumnaDerecha>
            <TarjetaAsistente titulo="Qué sigue">
              <p className="text-sm text-foreground">
                {yaCliente
                  ? "Este lead ya es cliente. Sigue con su alta de contrato."
                  : "Al pasar a cliente, el lead se convierte en cliente con estos datos y sigues con el alta de contrato."}
              </p>
            </TarjetaAsistente>
          </ColumnaDerecha>
        }
        pie={
          <PieAccion
            ocultarAtras
            onAtras={() => undefined}
            onSiguiente={pasarACliente}
            textoSiguiente={
              yaCliente ? "Seguir con el cliente" : confirmando ? "Sí, pasar a cliente" : "Pasar a cliente"
            }
            guardando={guardando}
          />
        }
      >
        {avisoError}
        {confirmando && !yaCliente && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-2xl border-2 border-primary bg-primary/5 p-4 sm:flex-row sm:items-center"
          >
            <p className="min-w-0 flex-1 text-sm text-foreground">
              <span className="font-semibold">¿Pasar a cliente?</span> El lead se convierte en
              cliente con estos datos y no se puede deshacer desde la app. Pulsa «Sí, pasar a
              cliente» para seguir.
            </p>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              className="flex min-h-12 shrink-0 items-center justify-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground"
            >
              Cancelar
            </button>
          </div>
        )}
        <TarjetaAsistente>
          <div className="mb-3 flex items-center gap-2">
            <CheckCircle2 aria-hidden className="h-5 w-5 text-success" />
            <h2 className="text-base font-semibold text-foreground">
              {yaCliente ? "Lead convertido en cliente" : guardadoA ? "Lead creado" : "Lead"}
            </h2>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[17px] sm:grid-cols-2">
            <Dato etiqueta="Nombre">{lead.nombre}</Dato>
            <Dato etiqueta="Teléfono">
              <span className="tabular-nums">{lead.telefono || "—"}</span>
            </Dato>
            <Dato etiqueta="Email">{lead.email || "—"}</Dato>
            <Dato etiqueta="Origen">{lead.origen || "—"}</Dato>
            {lead.nota && (
              <div className="sm:col-span-2">
                <Dato etiqueta="Nota">
                  <span className="whitespace-pre-line">{lead.nota}</span>
                </Dato>
              </div>
            )}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href={`/leads/${lead.id}` as never}
              prefetch={false}
              className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
            >
              <ExternalLink aria-hidden className="h-4 w-4" />
              Ver ficha del lead
            </Link>
            <button
              type="button"
              onClick={otroLead}
              className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
            >
              <Plus aria-hidden className="h-4 w-4" />
              Crear otro lead
            </button>
          </div>
        </TarjetaAsistente>
      </Armazon>
    );
  }

  // ── Formulario corto ────────────────────────────────────────────────────
  const empresa = tipo === "company";
  return (
    <Armazon
      migas="Leads › Nuevo lead"
      titulo="Nuevo lead"
      estadoGuardado="Sin guardar todavía"
      faltan={errores.length}
      salirHref={salirHref}
      pasoKey="lead-form"
      barraPasos={null}
      columnaDerecha={
        <ColumnaDerecha>
          <QueFalta items={faltas} />
          <TarjetaAsistente titulo="Comercial">
            <p className="text-sm text-foreground">
              {seAsignaATi
                ? "El lead queda asignado a ti."
                : "El lead queda sin comercial asignado, como en el alta clásica."}
            </p>
          </TarjetaAsistente>
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          ocultarAtras
          onAtras={() => undefined}
          onSiguiente={crear}
          textoSiguiente="Crear lead"
          guardando={guardando}
        />
      }
    >
      {avisoError}

      <TarjetaAsistente titulo="Quién es">
        <div role="radiogroup" aria-label="Tipo de titular" className="mb-4 grid grid-cols-2 gap-2">
          <BotonTipo marcado={!empresa} onClick={() => setTipo("individual")} icono={<User aria-hidden className="h-5 w-5" />}>
            Persona
          </BotonTipo>
          <BotonTipo marcado={empresa} onClick={() => setTipo("company")} icono={<Building2 aria-hidden className="h-5 w-5" />}>
            Empresa
          </BotonTipo>
        </div>
        <div className={cn("grid gap-4", !empresa && "sm:grid-cols-2")}>
          <Campo id="lc-nombre" etiqueta={empresa ? "Nombre de la empresa" : "Nombre"} error={errorDe("nombre")}>
            <input
              id="lc-nombre"
              ref={refs.nombre}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              onKeyDown={alIntro(empresa ? "telefono" : "apellidos")}
              autoComplete={empresa ? "organization" : "given-name"}
              autoCapitalize="words"
              enterKeyHint="next"
              aria-invalid={Boolean(errorDe("nombre")) || undefined}
              aria-describedby={errorDe("nombre") ? "lc-nombre-error" : undefined}
              className={CLASE_CAMPO}
            />
          </Campo>
          {!empresa && (
            <Campo id="lc-apellidos" etiqueta="Apellidos" opcional>
              <input
                id="lc-apellidos"
                ref={refs.apellidos}
                value={apellidos}
                onChange={(e) => setApellidos(e.target.value)}
                onKeyDown={alIntro("telefono")}
                autoComplete="family-name"
                autoCapitalize="words"
                enterKeyHint="next"
                className={CLASE_CAMPO}
              />
            </Campo>
          )}
        </div>
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Contacto">
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="lc-telefono" etiqueta="Teléfono" error={errorDe("telefono")}>
            <div className="flex gap-2">
              <select
                value={prefijo}
                onChange={(e) => setPrefijo(e.target.value)}
                aria-label="Prefijo de país"
                className={cn(CLASE_CAMPO, "w-[6.5rem] shrink-0 px-2")}
              >
                {EUROPE_PHONE_PREFIXES.map((p) => (
                  <option key={p.code + p.iso} value={p.code}>
                    {p.code} {p.iso}
                  </option>
                ))}
              </select>
              <input
                id="lc-telefono"
                ref={refs.telefono}
                type="tel"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                onKeyDown={alIntro("email")}
                inputMode="tel"
                autoComplete="tel-national"
                enterKeyHint="next"
                placeholder="612 345 678"
                aria-invalid={Boolean(errorDe("telefono")) || undefined}
                aria-describedby={errorDe("telefono") ? "lc-telefono-error" : undefined}
                className={cn(CLASE_CAMPO, "min-w-0 flex-1 tabular-nums")}
              />
            </div>
          </Campo>
          <Campo id="lc-email" etiqueta="Email" opcional error={errorDe("email")}>
            <input
              id="lc-email"
              ref={refs.email}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={alIntro("origen")}
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              aria-invalid={Boolean(errorDe("email")) || undefined}
              aria-describedby={errorDe("email") ? "lc-email-error" : undefined}
              className={CLASE_CAMPO}
            />
          </Campo>
        </div>
        {dedupe.length > 0 && (
          <div className="mt-4">
            <DedupeWarning matches={dedupe} partyKind={tipo} />
          </div>
        )}
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Origen y nota">
        <div className="grid gap-4">
          <Campo id="lc-origen" etiqueta="Origen del lead" error={errorDe("origen")}>
            <select
              id="lc-origen"
              ref={refs.origen}
              value={origen}
              onChange={(e) => setOrigen(e.target.value)}
              aria-invalid={Boolean(errorDe("origen")) || undefined}
              aria-describedby={errorDe("origen") ? "lc-origen-error" : undefined}
              className={cn(CLASE_CAMPO, !origen && "font-normal text-muted-foreground")}
            >
              <option value="" disabled>
                Elige de dónde viene
              </option>
              {origenesPropios.length > 0 && (
                <optgroup label="De tu empresa">
                  {origenesPropios.map((o) => (
                    <option key={o.id} value={valorOrigenPropio(o.id)}>
                      {o.nombre}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Generales">
                {LEAD_ORIGIN.map((o) => (
                  <option key={o} value={o}>
                    {ORIGIN_LABEL[o]}
                  </option>
                ))}
              </optgroup>
            </select>
          </Campo>
          <Campo id="lc-nota" etiqueta="Nota" opcional>
            <textarea
              id="lc-nota"
              ref={refs.nota}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={3}
              enterKeyHint="enter"
              autoCapitalize="sentences"
              placeholder="Qué busca, cuándo llamar…"
              className={cn(CLASE_CAMPO, "h-auto min-h-28 py-3")}
            />
          </Campo>
        </div>
      </TarjetaAsistente>
    </Armazon>
  );
}

function etiquetaDeValor(valor: string, propios: OrigenPropio[]): string {
  if (valor.startsWith("propio:")) {
    return propios.find((o) => valorOrigenPropio(o.id) === valor)?.nombre ?? "Otro";
  }
  return ORIGIN_LABEL[valor as keyof typeof ORIGIN_LABEL] ?? valor;
}

function Campo({
  id,
  etiqueta,
  opcional,
  error,
  children,
}: {
  id: string;
  etiqueta: string;
  opcional?: boolean;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {etiqueta}
        {opcional && <span className="font-normal text-muted-foreground"> (opcional)</span>}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
          Falta: {error}
        </p>
      )}
    </div>
  );
}

function BotonTipo({
  marcado,
  onClick,
  icono,
  children,
}: {
  marcado: boolean;
  onClick: () => void;
  icono: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcado}
      onClick={onClick}
      className={cn(
        "flex min-h-14 items-center justify-center gap-2 rounded-xl border px-3 text-base font-medium transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none",
        marcado
          ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
          : "border-border bg-card text-muted-foreground",
      )}
    >
      {icono}
      {children}
    </button>
  );
}

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{etiqueta}</dt>
      <dd className="break-words font-medium text-foreground">{children}</dd>
    </div>
  );
}
