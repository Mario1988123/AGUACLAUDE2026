"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Bell, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { activarPush, appAdmitePush, esAppNativa, useEstadoPush } from "./registro-push-nativo";
import { navegadorAdmitePushWeb, suscribirPushWeb, tieneSuscripcionWeb } from "./push-web-cliente";

/**
 * Petición del permiso de avisos «en buen momento» (C2, 2026-12-04).
 *
 * Antes la app nativa enseñaba su aviso a los 2,5 s de entrar; ahora NUNCA se
 * pregunta al entrar. Se pregunta:
 *  · con una tarjeta suave en el inicio (<TarjetaAvisosInicio />), que explica
 *    para qué sirve;
 *  · tras una acción con sentido (crear un lead, quedarse uno de la bolsa…):
 *    quien la hace llama a `pedirAvisosEnBuenMomento(motivo)` y
 *    <PeticionAvisosPush />, montado en el layout, enseña el aviso;
 *  · al abrir una pantalla con sentido (agenda con citas asignadas, parte del
 *    técnico): <PedirAvisosAlAbrir motivo="…" /> en esa pantalla.
 *
 * Vale para los dos tipos de push:
 *  · NATIVO (app de iOS/Android con la marca HMPush/): el permiso del sistema
 *    lo pide el plugin con `activarPush()`; aquí solo está el aviso propio
 *    previo, nunca un segundo diálogo.
 *  · WEB (navegador con PushManager y clave VAPID): `suscribirPushWeb()`.
 *
 * «Ahora no» no vuelve a insistir en DIAS_POSPUESTO días (localStorage, misma
 * clave que usaba el aviso antiguo, así se respeta lo que ya dijo cada uno).
 * Si el usuario dice que no en el diálogo del sistema, el permiso queda
 * «denegado» y ya no se ofrece más (se cambia en Ajustes o en Mi perfil).
 */

const CLAVE_POSPUESTO = "hm_push_aviso_pospuesto";
const DIAS_POSPUESTO = 14;
const EVENTO = "hm:pedir-avisos";

function leerLocal(clave: string): string | null {
  try {
    return window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function escribirLocal(clave: string, valor: string): void {
  try {
    window.localStorage.setItem(clave, valor);
  } catch {
    /* almacenamiento bloqueado: no pasa nada */
  }
}

function estaPospuesto(): boolean {
  const cuando = Number(leerLocal(CLAVE_POSPUESTO) ?? 0);
  return Boolean(cuando) && Date.now() - cuando < DIAS_POSPUESTO * 86_400_000;
}

function posponer(): void {
  escribirLocal(CLAVE_POSPUESTO, String(Date.now()));
}

/**
 * Llamar tras una acción con sentido (p. ej. «has creado un lead»). Si el
 * dispositivo admite avisos, aún no se han activado y no se dijo «Ahora no»
 * hace poco, aparece el aviso. Si no, no pasa nada.
 */
export function pedirAvisosEnBuenMomento(motivo?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { motivo } }));
}

/** Una petición hecha al abrir una página vale este rato mientras se averigua si hay push. */
const VIGENCIA_PETICION_MS = 15_000;

/**
 * Pide los avisos al abrir una pantalla con sentido (2026-12-04): la agenda
 * con citas asignadas, el parte del técnico… Se monta en esa pantalla y
 * lanza `pedirAvisosEnBuenMomento` una sola vez; si el layout aún no sabe si
 * el dispositivo admite push, la petición espera unos segundos.
 */
export function PedirAvisosAlAbrir({ motivo }: { motivo?: string }) {
  const hecho = useRef(false);
  useEffect(() => {
    if (hecho.current) return;
    hecho.current = true;
    pedirAvisosEnBuenMomento(motivo);
  }, [motivo]);
  return null;
}

type Tipo = "nativo" | "web";
type Resultado = "concedido" | "denegado" | "error";

/** ¿Se pueden ofrecer los avisos en este dispositivo ahora mismo? */
function useOfertaAvisos(): {
  tipo: Tipo | null;
  activar: () => Promise<Resultado>;
} {
  const { permiso } = useEstadoPush();
  const [tipoWeb, setTipoWeb] = useState<boolean>(false);
  const [nativo, setNativo] = useState<boolean>(false);

  useEffect(() => {
    if (appAdmitePush()) {
      setNativo(true);
      return;
    }
    // App sin push (versión vieja) o navegador sin lo necesario: nada.
    if (esAppNativa() || !navegadorAdmitePushWeb()) return;
    if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return;
    if (Notification.permission === "denied") return;
    let cancelado = false;
    tieneSuscripcionWeb().then((ya) => {
      if (!cancelado && !ya) setTipoWeb(true);
    });
    return () => {
      cancelado = true;
    };
  }, []);

  const tipo: Tipo | null = nativo
    ? permiso === "preguntar"
      ? "nativo"
      : null
    : tipoWeb
      ? "web"
      : null;

  const activar = useCallback(async (): Promise<Resultado> => {
    try {
      if (nativo) {
        return (await activarPush()) === "concedido" ? "concedido" : "denegado";
      }
      const r = await suscribirPushWeb();
      if (r === "concedido") {
        setTipoWeb(false);
        return "concedido";
      }
      if (r === "denegado") setTipoWeb(false);
      return r === "denegado" ? "denegado" : "error";
    } catch (e) {
      console.warn("[push] no se pudieron activar los avisos:", e);
      return "error";
    }
  }, [nativo]);

  return { tipo, activar };
}

function avisarResultado(r: Resultado, tipo: Tipo): void {
  if (r === "concedido") {
    notify.success(tipo === "nativo" ? "Avisos activados en este móvil" : "Avisos activados en este dispositivo");
  } else if (r === "error") {
    notify.warning("No se pudieron activar los avisos", "Inténtalo más tarde desde Mi perfil.");
  }
  // «denegado»: dijo que no en el diálogo del sistema; no se insiste.
}

const TEXTO_BASE =
  "Te avisamos cuando te asignen un lead o una cita, o cuando haya una incidencia tuya. Solo lo que te toca, sin publicidad, y lo puedes quitar en Mi perfil.";

// ---------------------------------------------------------------------------
// Aviso tras una acción (se monta UNA vez en el layout de la zona privada)
// ---------------------------------------------------------------------------

export function PeticionAvisosPush() {
  const { tipo, activar } = useOfertaAvisos();
  const [motivo, setMotivo] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [pendiente, startTransition] = useTransition();
  const tipoRef = useRef(tipo);
  // Petición que llegó antes de saber si hay push (p. ej. al abrir una página).
  const pendienteRef = useRef<{ motivo: string | null; en: number } | null>(null);
  useEffect(() => {
    tipoRef.current = tipo;
    const p = pendienteRef.current;
    if (!tipo || !p) return;
    pendienteRef.current = null;
    if (Date.now() - p.en > VIGENCIA_PETICION_MS || estaPospuesto()) return;
    setMotivo(p.motivo);
    setVisible(true);
  }, [tipo]);

  useEffect(() => {
    function alPedir(e: Event) {
      if (estaPospuesto()) return;
      const m = (e as CustomEvent<{ motivo?: string }>).detail?.motivo;
      const limpio = typeof m === "string" && m.trim() ? m.trim() : null;
      if (!tipoRef.current) {
        pendienteRef.current = { motivo: limpio, en: Date.now() };
        return;
      }
      setMotivo(limpio);
      setVisible(true);
    }
    window.addEventListener(EVENTO, alPedir);
    return () => window.removeEventListener(EVENTO, alPedir);
  }, []);

  if (!visible || !tipo) return null;

  function ahoraNo() {
    posponer();
    setVisible(false);
  }

  function pulsarActivar() {
    const t = tipo!;
    startTransition(async () => {
      const r = await activar();
      setVisible(false);
      if (r !== "concedido") posponer();
      avisarResultado(r, t);
    });
  }

  return (
    <div
      role="dialog"
      aria-labelledby="aviso-push-titulo"
      aria-describedby="aviso-push-texto"
      className="fixed inset-x-3 z-50 mx-auto max-w-md rounded-2xl border bg-card p-4 text-card-foreground shadow-lg"
      style={{ bottom: "calc(var(--safe-bottom, 0px) + 5.5rem)" }}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Bell className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p id="aviso-push-titulo" className="text-sm font-semibold">
            {tipo === "nativo" ? "¿Te avisamos en este móvil?" : "¿Te avisamos en este dispositivo?"}
          </p>
          <p id="aviso-push-texto" className="mt-1 text-sm text-muted-foreground">
            {motivo ? `${motivo} ` : ""}
            {TEXTO_BASE}
          </p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" className="min-h-11" onClick={ahoraNo} disabled={pendiente}>
          Ahora no
        </Button>
        <Button className="min-h-11" onClick={pulsarActivar} disabled={pendiente}>
          {pendiente ? "Activando…" : "Activar avisos"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tarjeta suave del inicio
// ---------------------------------------------------------------------------

export function TarjetaAvisosInicio() {
  const { tipo, activar } = useOfertaAvisos();
  const [oculta, setOculta] = useState<boolean | null>(null);
  const [pendiente, startTransition] = useTransition();

  // localStorage solo en el cliente: hasta montarse no se pinta nada.
  useEffect(() => {
    setOculta(estaPospuesto());
  }, []);

  if (oculta !== false || !tipo) return null;

  function ahoraNo() {
    posponer();
    setOculta(true);
  }

  function pulsarActivar() {
    const t = tipo!;
    startTransition(async () => {
      const r = await activar();
      if (r !== "concedido") posponer();
      setOculta(true);
      avisarResultado(r, t);
    });
  }

  return (
    <section
      aria-labelledby="tarjeta-avisos-titulo"
      className="relative flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center"
    >
      <button
        type="button"
        onClick={ahoraNo}
        disabled={pendiente}
        aria-label="Ahora no"
        className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
      <div className="flex min-w-0 flex-1 items-start gap-3 pr-10 sm:pr-0">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Bell className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p id="tarjeta-avisos-titulo" className="text-sm font-semibold">
            Te avisamos cuando te asignen un lead o una cita
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {tipo === "nativo"
              ? "Un aviso en este móvil, aunque tengas la app cerrada. Solo lo que te toca."
              : "Un aviso en este dispositivo, aunque no tengas Hidromanager abierto. Solo lo que te toca."}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2 sm:justify-end">
        <Button variant="ghost" className="hidden min-h-11 sm:inline-flex" onClick={ahoraNo} disabled={pendiente}>
          Ahora no
        </Button>
        <Button className="min-h-11 w-full sm:w-auto" onClick={pulsarActivar} disabled={pendiente}>
          {pendiente ? "Activando…" : "Activar avisos"}
        </Button>
      </div>
    </section>
  );
}
