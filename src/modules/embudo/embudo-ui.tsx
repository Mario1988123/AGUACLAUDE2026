import Link from "next/link";
import { atajosPeriodo, textoTasa, type Etapas, type Periodo } from "./logica";

/**
 * Piezas del embudo (E1). Servidor puro: barras con divs (un color por
 * significado, cifra y porcentaje escritos al lado) y tablas que en móvil
 * pasan a tarjetas.
 */

export function FiltroPeriodo({ periodo, ahora, basePath }: { periodo: Periodo; ahora: Date; basePath: string }) {
  const atajos = atajosPeriodo(ahora);
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-3">
      <div className="flex flex-wrap gap-2" aria-label="Periodos rápidos">
        {atajos.map((a) => {
          const activo = a.periodo.desde === periodo.desde && a.periodo.hasta === periodo.hasta;
          return (
            <Link
              key={a.etiqueta}
              href={`${basePath}?desde=${a.periodo.desde}&hasta=${a.periodo.hasta}` as never}
              aria-current={activo ? "true" : undefined}
              className={
                activo
                  ? "inline-flex h-10 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
                  : "inline-flex h-10 items-center rounded-full border px-4 text-sm font-semibold hover:bg-muted"
              }
            >
              {a.etiqueta}
            </Link>
          );
        })}
      </div>
      <form method="get" className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <div className="space-y-1">
          <label htmlFor="emb-desde" className="text-xs font-semibold text-muted-foreground">
            Desde
          </label>
          <input
            id="emb-desde"
            type="date"
            name="desde"
            defaultValue={periodo.desde}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="emb-hasta" className="text-xs font-semibold text-muted-foreground">
            Hasta
          </label>
          <input
            id="emb-hasta"
            type="date"
            name="hasta"
            defaultValue={periodo.hasta}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          />
        </div>
        <button
          type="submit"
          className="col-span-2 h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:col-span-1"
        >
          Ver
        </button>
      </form>
    </div>
  );
}

const PASOS: Array<{ clave: keyof Etapas; etiqueta: string }> = [
  { clave: "leads", etiqueta: "Leads" },
  { clave: "pruebas", etiqueta: "Prueba gratuita" },
  { clave: "propuestas", etiqueta: "Propuesta" },
  { clave: "contratos", etiqueta: "Contrato firmado" },
];

export function EmbudoPrincipal({ etapas }: { etapas: Etapas }) {
  const max = Math.max(1, etapas.leads);
  return (
    <section aria-labelledby="titulo-embudo" className="space-y-4 rounded-2xl border bg-card p-4">
      <h2 id="titulo-embudo" className="text-lg font-bold">
        Embudo
      </h2>
      <ol className="space-y-3">
        {PASOS.map((p, i) => {
          const valor = etapas[p.clave];
          const anterior = i > 0 ? etapas[PASOS[i - 1]!.clave] : null;
          const ancho = valor === 0 ? 0 : Math.max(2, (valor / max) * 100);
          return (
            <li key={p.clave}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold">{p.etiqueta}</span>
                <span className="tabular-nums">
                  <span className="text-base font-bold">{valor}</span>
                  {i > 0 && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {textoTasa(valor, etapas.leads)} de los leads
                    </span>
                  )}
                </span>
              </div>
              <div className="h-4 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className={i === PASOS.length - 1 ? "h-full rounded-full bg-success" : "h-full rounded-full bg-primary"}
                  style={{ width: `${ancho}%` }}
                />
              </div>
              {anterior !== null && i > 1 && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {textoTasa(valor, anterior)} respecto a «{PASOS[i - 1]!.etiqueta.toLowerCase()}»
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <div className="grid gap-2 sm:grid-cols-2">
        <Conversion
          titulo="Prueba → se la queda"
          parte={etapas.seLaQueda}
          de={etapas.pruebas}
          explicacion="De los leads con prueba, cuántos se quedan con el equipo (aunque la venta se cierre fuera del CRM)."
        />
        <Conversion
          titulo="Lead → cliente"
          parte={etapas.clientes}
          de={etapas.leads}
          explicacion="Leads convertidos en cliente, con o sin contrato firmado en el CRM."
        />
      </div>
    </section>
  );
}

function Conversion({ titulo, parte, de, explicacion }: { titulo: string; parte: number; de: number; explicacion: string }) {
  return (
    <div className="rounded-xl border bg-muted/30 p-3">
      <div className="text-sm font-semibold">{titulo}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-extrabold tabular-nums">{textoTasa(parte, de)}</span>
        <span className="text-sm tabular-nums text-muted-foreground">
          {parte} de {de}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{explicacion}</p>
    </div>
  );
}

const COLUMNAS: Array<{ clave: keyof Etapas; etiqueta: string }> = [
  { clave: "leads", etiqueta: "Leads" },
  { clave: "pruebas", etiqueta: "Prueba" },
  { clave: "seLaQueda", etiqueta: "Se la queda" },
  { clave: "propuestas", etiqueta: "Propuesta" },
  { clave: "clientes", etiqueta: "Cliente" },
  { clave: "contratos", etiqueta: "Contrato" },
];

export function TablaEmbudo({
  titulo,
  cabecera,
  filas,
}: {
  titulo: string;
  cabecera: string;
  filas: Array<{ clave: string; nombre: string; etapas: Etapas }>;
}) {
  const id = `tabla-${cabecera.toLowerCase().replace(/[^a-z]/g, "")}`;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-bold">
        {titulo}
      </h2>
      {filas.length === 0 ? (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">Sin leads en este periodo.</p>
      ) : (
        <>
          {/* Móvil: tarjetas */}
          <ul className="space-y-2 md:hidden">
            {filas.map((f) => (
              <li key={f.clave} className="rounded-2xl border bg-card p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold">{f.nombre}</span>
                  <span className="shrink-0 text-sm tabular-nums">
                    Cliente <strong>{textoTasa(f.etapas.clientes, f.etapas.leads)}</strong>
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 text-sm">
                  {COLUMNAS.map((c) => (
                    <div key={c.clave}>
                      <dt className="text-xs text-muted-foreground">{c.etiqueta}</dt>
                      <dd className="font-semibold tabular-nums">{f.etapas[c.clave]}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-1 text-xs text-muted-foreground">
                  Prueba → se la queda: {textoTasa(f.etapas.seLaQueda, f.etapas.pruebas)}
                </p>
              </li>
            ))}
          </ul>
          {/* Tablet y escritorio: tabla */}
          <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">{cabecera}</th>
                  {COLUMNAS.map((c) => (
                    <th key={c.clave} className="px-3 py-2 text-right font-semibold">
                      {c.etiqueta}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold">Prueba → se la queda</th>
                  <th className="px-3 py-2 text-right font-semibold">Lead → cliente</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.clave} className="border-b last:border-0">
                    <td className="px-3 py-2 font-medium">{f.nombre}</td>
                    {COLUMNAS.map((c) => (
                      <td key={c.clave} className="px-3 py-2 text-right tabular-nums">
                        {f.etapas[c.clave]}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right tabular-nums">{textoTasa(f.etapas.seLaQueda, f.etapas.pruebas)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {textoTasa(f.etapas.clientes, f.etapas.leads)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
