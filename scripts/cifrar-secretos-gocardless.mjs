// =============================================================================
// Cifra access_token y webhook_secret de gocardless_settings (auditoría
// 2026-12-03, M5). SIN APLICAR.
//
// Recuento del 03-12-2026: 1 fila (sandbox), en claro.
//
// La app ya lee las dos formas (en claro y cifrada), así que este script se
// puede pasar antes o después del despliegue. Pero OJO: tiene que cifrar con
// la MISMA ENCRYPTION_KEY que tiene Vercel en producción. Si la de
// .env.local es otra, la app no podrá descifrar el token y GoCardless dejará
// de funcionar. Compruébalo antes (o pasa la clave buena por variable:
// ENCRYPTION_KEY=... node scripts/cifrar-secretos-gocardless.mjs --aplicar).
//
// Uso (desde la raíz del proyecto):
//   node scripts/cifrar-secretos-gocardless.mjs            → solo recuento
//   node scripts/cifrar-secretos-gocardless.mjs --aplicar  → cifra
// =============================================================================
import fs from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const aplicar = process.argv.includes("--aplicar");
const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const clave = process.env.ENCRYPTION_KEY || env.ENCRYPTION_KEY;
if (!clave || clave.length !== 64) throw new Error("Falta ENCRYPTION_KEY (64 caracteres hex)");

// Mismo formato que src/modules/mailing/encryption.ts → v1:iv:tag:texto
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(clave, "hex"), iv);
  const ct = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${ct.toString("base64")}`;
}
const esCifrado = (v) => !!v && /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(v);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
});
const { data, error } = await admin.from("gocardless_settings").select("company_id, environment, access_token, webhook_secret");
if (error) throw new Error(error.message);

const pendientes = (data ?? []).filter(
  (f) => (f.access_token && !esCifrado(f.access_token)) || (f.webhook_secret && !esCifrado(f.webhook_secret)),
);
console.log(`Filas: ${data?.length ?? 0}; con algún secreto en claro: ${pendientes.length}`);
if (!aplicar) process.exit(0);

for (const f of pendientes) {
  const cambios = {};
  if (f.access_token && !esCifrado(f.access_token)) cambios.access_token = cifrar(f.access_token);
  if (f.webhook_secret && !esCifrado(f.webhook_secret)) cambios.webhook_secret = cifrar(f.webhook_secret);
  const { error: e } = await admin.from("gocardless_settings").update(cambios).eq("company_id", f.company_id);
  console.log(`- empresa ${f.company_id} (${f.environment}): ${e ? "ERROR " + e.message : "cifrado"}`);
}
