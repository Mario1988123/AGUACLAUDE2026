"use client";

import { useEffect, useState, useTransition } from "react";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { unregisterPushSubscriptionAction } from "./push-actions";
import { BotonPushNativo, esAppNativa } from "./registro-push-nativo";
import {
  navegadorAdmitePushWeb,
  registroExistente,
  suscribirPushWeb,
  tieneSuscripcionWeb,
} from "./push-web-cliente";

/**
 * Botón para activar/desactivar notificaciones push en este dispositivo.
 *
 *  · Dentro de la app (iOS / Android) delega en <BotonPushNativo />: allí el
 *    push es nativo (APNs / FCM), no web.
 *  · En el navegador usa push web (piezas en push-web-cliente.ts).
 *
 * Por qué estaba muerto (hasta 2026-11-10): esperaba a
 * `navigator.serviceWorker.ready`, que no se resuelve nunca si no hay ningún
 * Service Worker registrado, y sw-register.tsx desinstalaba todos en cada carga.
 */
export function PushSubscribeButton() {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [enApp, setEnApp] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (esAppNativa()) {
      setEnApp(true);
      return;
    }
    if (!navegadorAdmitePushWeb()) {
      setSupported(false);
      return;
    }
    setSupported(true);
    tieneSuscripcionWeb().then(setSubscribed);
  }, []);

  function subscribe() {
    startTransition(async () => {
      try {
        const r = await suscribirPushWeb();
        if (r === "sin-config") {
          notify.warning(
            "Avisos sin configurar",
            "Falta NEXT_PUBLIC_VAPID_PUBLIC_KEY. Avisa al administrador.",
          );
          return;
        }
        if (r === "denegado") {
          notify.warning(
            "Permiso denegado",
            "Activa notificaciones desde la configuración del navegador.",
          );
          return;
        }
        setSubscribed(true);
        notify.success("Notificaciones activadas en este dispositivo");
      } catch (err) {
        notify.error(
          "Error al activar",
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  }

  function unsubscribe() {
    startTransition(async () => {
      try {
        const reg = await registroExistente();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          const r = await unregisterPushSubscriptionAction(sub.endpoint);
          if (!r.ok) {
            notify.error("Error", r.error);
            return;
          }
          await sub.unsubscribe();
        }
        setSubscribed(false);
        notify.success("Notificaciones desactivadas");
      } catch (err) {
        notify.error(
          "Error de navegador",
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  }

  if (enApp) return <BotonPushNativo />;

  if (!supported) {
    return (
      <div className="space-y-2">
        <Button variant="outline" size="sm" disabled className="gap-1.5">
          <BellOff className="h-4 w-4" />
          Avisos no disponibles en este navegador
        </Button>
        <p className="text-xs text-muted-foreground">
          En iPhone y iPad solo funcionan si añades Hidromanager a la pantalla de inicio
          (Compartir → Añadir a pantalla de inicio) o usas la app.
        </p>
      </div>
    );
  }

  return subscribed ? (
    <Button
      variant="outline"
      size="sm"
      onClick={unsubscribe}
      disabled={pending}
      className="gap-1.5"
    >
      <BellOff className="h-4 w-4" />
      {pending ? "Desactivando…" : "Desactivar notificaciones"}
    </Button>
  ) : (
    <Button
      variant="success"
      size="sm"
      onClick={subscribe}
      disabled={pending}
      className="gap-1.5"
    >
      <Bell className="h-4 w-4" />
      {pending ? "Activando…" : "Activar notificaciones"}
    </Button>
  );
}
