"use client";

import { registerPushSubscriptionAction } from "./push-actions";

/**
 * Push WEB (navegador / PWA): piezas compartidas entre el botón de /perfil
 * (<PushSubscribeButton />) y la petición «en buen momento»
 * (<PeticionAvisosPush />). Necesita:
 *  · el Service Worker de solo-push, public/push-sw.js;
 *  · NEXT_PUBLIC_VAPID_PUBLIC_KEY en env;
 *  · backend con web-push enviando con la clave privada VAPID.
 */

export const SW_DE_PUSH = "/push-sw.js";

/** ¿El navegador tiene lo necesario para push web? (iPhone fuera de la
 *  pantalla de inicio no tiene PushManager). */
export function navegadorAdmitePushWeb(): boolean {
  if (typeof window === "undefined") return false;
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Registro del SW de push si ya existe; null si no (NUNCA se queda colgado). */
export async function registroExistente(): Promise<ServiceWorkerRegistration | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  if (!reg) return null;
  const sw = reg.active ?? reg.waiting ?? reg.installing;
  if (!sw) return null;
  try {
    return new URL(sw.scriptURL).pathname === SW_DE_PUSH ? reg : null;
  } catch {
    return null;
  }
}

/** ¿Este navegador ya tiene una suscripción de push activa? */
export async function tieneSuscripcionWeb(): Promise<boolean> {
  try {
    const reg = await registroExistente();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return Boolean(sub);
  } catch {
    return false;
  }
}

/** Registra el SW de push (si no lo está) y espera a que esté activo. */
async function registrarSw(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(SW_DE_PUSH, {
    scope: "/",
    updateViaCache: "none",
  });
  if (reg.active) return reg;
  const listo = navigator.serviceWorker.ready;
  const tope = new Promise<never>((_, rechazar) =>
    setTimeout(() => rechazar(new Error("El navegador no activó el servicio de avisos")), 10_000),
  );
  return Promise.race([listo, tope]);
}

function urlBase64ToUint8Array(base64: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const base = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base);
  const buf = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < raw.length; i++) view[i] = raw.charCodeAt(i);
  return buf;
}

export type ResultadoPushWeb = "concedido" | "denegado" | "sin-config";

/**
 * Pide el permiso del navegador, suscribe y guarda la suscripción en el
 * servidor. Lanza si algo falla por el camino (lo pinta quien llama).
 */
export async function suscribirPushWeb(): Promise<ResultadoPushWeb> {
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidKey) return "sin-config";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "denegado";
  const reg = await registrarSw();
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey),
  });
  const json = sub.toJSON();
  const r = await registerPushSubscriptionAction({
    endpoint: json.endpoint!,
    p256dh: json.keys!.p256dh!,
    auth: json.keys!.auth!,
    user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
  });
  if (!r.ok) throw new Error(r.error);
  return "concedido";
}
