// =============================================================================
// Rehace los borrados RGPD ya hechos con la lógica nueva (auditoría
// 2026-12-03, I2). Los 4 borrados anteriores no borraron ningún fichero ni
// el lead de origen.
//
// SIN APLICAR. Uso (desde la raíz del proyecto, Node 23.6 o superior):
//   node scripts/rgpd-rehacer-borrados.mjs            → solo lista (no escribe)
//   node scripts/rgpd-rehacer-borrados.mjs --aplicar  → ejecuta el borrado
//
// Usa la misma función que la acción (src/modules/customers/rgpd-borrado.ts),
// con marcarBaja=false para no cambiar la fecha de baja ya puesta, y deja un
// evento `customer.rgpd_delete_rehecho` con el resumen.
// =============================================================================
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { ejecutarBorradoRgpd, CONSERVADO_POR_LEY } from "../src/modules/customers/rgpd-borrado.ts";

const aplicar = process.argv.includes("--aplicar");
const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const admin = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY,
  { auth: { persistSession: false } },
);

const { data: eventos, error } = await admin
  .from("events")
  .select("company_id, subject_id, payload")
  .eq("kind", "customer.rgpd_delete");
if (error) throw new Error(error.message);

const vistos = new Set();
const pendientes = (eventos ?? []).filter((e) => {
  const clave = `${e.company_id}/${e.subject_id}`;
  if (vistos.has(clave)) return false;
  vistos.add(clave);
  return true;
});

console.log(`Borrados RGPD registrados: ${pendientes.length}${aplicar ? "" : " (modo lista: no se escribe nada)"}`);
for (const e of pendientes) {
  const motivo = (e.payload && e.payload.reason) || "rehecho tras auditoría 2026-12-03";
  if (!aplicar) {
    console.log(`- cliente ${e.subject_id} (empresa ${e.company_id})`);
    continue;
  }
  const resumen = await ejecutarBorradoRgpd(admin, {
    companyId: e.company_id,
    customerId: e.subject_id,
    motivo,
    marcarBaja: false,
  });
  await admin.from("events").insert({
    company_id: e.company_id,
    subject_type: "customer",
    subject_id: e.subject_id,
    kind: "customer.rgpd_delete_rehecho",
    payload: { resumen, conservado: CONSERVADO_POR_LEY, motivo: "auditoría 2026-12-03 I2" },
  });
  console.log(`- cliente ${e.subject_id}:`, JSON.stringify(resumen));
}
