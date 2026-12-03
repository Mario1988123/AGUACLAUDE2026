"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCheck, CheckCircle2, FileDown, Lock, Package, PenLine, Truck, Wrench } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Armazon } from "@/modules/asistente/armazon";
import { BarraPasos } from "@/modules/asistente/barra-pasos";
import { PieAccion } from "@/modules/asistente/pie-accion";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { PadFirma } from "@/modules/asistente/paso-firma-pantalla";
import { usePasoUrl } from "@/modules/asistente/use-paso-url";
import { signAndInstallFreeTrialSafeAction } from "@/modules/free-trials/actions";
import type { DatosPrueba } from "./datos-otros-servidor";
import { cuantasFaltan } from "./estado";
import {
  PASOS_PRUEBA,
  firmasCompletas,
  frasePrueba,
  lineaOrigenPrueba,
  pasoDePrueba,
  pasosHechosPrueba,
  queFaltaPrueba,
} from "./prueba";
import { PRUEBA_VACIA, claveBorrador, useBorradorParte, type BorradorPrueba } from "./borrador";
import { PULSACION } from "./cabecera-parte";
import { PasoLlegada, TarjetaCliente } from "./paso-llegada";
import { ModoClienteFirma } from "./paso-firma";
import { BandaParte, falloDeRed, type Banda } from "./banda";

const TOTAL = PASOS_PRUEBA.length;

function etiquetaPaso(n: number): string {
  return PASOS_PRUEBA.find((p) => p.id === n)?.etiqueta ?? `paso ${n}`;
}

const TIPOS = [
  {
    valor: true,
    titulo: "Provisional, de prueba",
    texto: "Conexión rápida para que el cliente pruebe. Si se lo queda, habrá que fijarlo antes de validar el contrato.",
    Icono: Wrench,
  },
  {
    valor: false,
    titulo: "Definitiva",
    texto: "Trabajo profesional desde el principio. Si se lo queda, no hay que volver a tocar nada.",
    Icono: CheckCheck,
  },
] as const;

/**
 * Instalación de una prueba gratuita en el armazón del parte nuevo (fase 11).
 * Una sola acción al final, la del diálogo clásico
 * (`signAndInstallFreeTrialSafeAction`); tipo, firmante y firma del cliente
 * van al borrador local hasta entonces.
 */
export function PruebaPantalla({
  datos,
  clasicoHref,
  salirHref,
  pasoEnUrl,
}: {
  datos: DatosPrueba;
  clasicoHref: string;
  salirHref: string;
  pasoEnUrl: boolean;
}) {
  const base = datos.base;
  const router = useRouter();
  const { paso, irA, anterior } = usePasoUrl(TOTAL);
  const [guardando, empezar] = useTransition();
  const [banda, setBanda] = useState<Banda | null>(null);
  const [verErrorTipo, setVerErrorTipo] = useState(false);
  const [modoCliente, setModoCliente] = useState(false);
  const [firmaTecnico, setFirmaTecnico] = useState<string | null>(null);
  const [verErrorTecnico, setVerErrorTecnico] = useState(false);
  const { borrador, cargado, cambiar, borrar } = useBorradorParte(claveBorrador(base.companyId, base.userId, base.id));
  const p: BorradorPrueba = borrador.prueba ?? PRUEBA_VACIA;
  const cambiarP = (parcial: Partial<BorradorPrueba>) => cambiar({ prueba: { ...p, ...parcial } });

  const { paso: calculado, alcanzable } = pasoDePrueba(p);
  const faltaItems = queFaltaPrueba(p, !!firmaTecnico);
  const visitados = useMemo(() => new Set(Array.from({ length: alcanzable }, (_, i) => i + 1)), [alcanzable]);
  const nEquipos = datos.equipos.reduce((s, e) => s + e.cantidad, 0);
  const frase = frasePrueba(nEquipos, datos.dias);
  const albaran = `/api/pdf/free-trial/${datos.trialId}`;

  const retomado = useRef(false);
  useEffect(() => {
    if (pasoEnUrl || !cargado || retomado.current) return;
    retomado.current = true;
    if (calculado > 1) router.replace(`/asistente/parte/${base.id}?paso=${calculado}` as never, { scroll: false });
  }, [pasoEnUrl, cargado, calculado, router, base.id]);

  function siguienteEquipos() {
    if (p.provisional === null) {
      setVerErrorTipo(true);
      return;
    }
    setVerErrorTipo(false);
    irA(3);
  }

  function devolverFirma(f: { nombre: string; dni: string; firma: string } | null) {
    if (!f) return;
    // No llega al servidor hasta «Firmar e instalar» (como en el clásico):
    // se queda en el dispositivo para que una recarga no la pierda.
    cambiarP({ firmante: f.nombre, dni: f.dni, firmaCliente: f.firma });
    setModoCliente(false);
    irA(4);
  }

  function instalar() {
    setBanda(null);
    if (!p.firmaCliente || p.provisional === null) {
      irA(p.provisional === null ? 2 : 3);
      return;
    }
    if (!firmasCompletas(p.firmaCliente, firmaTecnico)) {
      setVerErrorTecnico(true);
      return;
    }
    const firmaCliente = p.firmaCliente;
    const provisional = p.provisional;
    empezar(async () => {
      const res = await signAndInstallFreeTrialSafeAction({
        trial_id: datos.trialId,
        is_provisional: provisional,
        scheduled_for: null,
        customer_signer_name: p.firmante,
        customer_signer_tax_id: p.dni || null,
        customer_signature_data_url: firmaCliente,
        representative_signature_data_url: firmaTecnico!,
      }).catch(falloDeRed);
      if (!res.ok) {
        setBanda({ texto: res.error, reintentar: instalar });
        return;
      }
      borrar();
      router.replace(`/asistente/parte/${base.id}?acuse=1` as never);
    });
  }

  let pie: { texto: string; accion: () => void; ocultarAtras?: boolean };
  if (!datos.puedeInstalar) {
    pie = { texto: "Volver a Mi día", accion: () => router.push(salirHref as never), ocultarAtras: true };
  } else if (paso > alcanzable) {
    pie = { texto: `Ir a ${etiquetaPaso(alcanzable)}`, accion: () => irA(alcanzable) };
  } else if (paso === 1) {
    pie = { texto: "Siguiente", accion: () => irA(2), ocultarAtras: true };
  } else if (paso === 2) {
    pie = { texto: "Siguiente", accion: siguienteEquipos };
  } else if (paso === 3) {
    pie = p.firmaCliente ? { texto: "Siguiente", accion: () => irA(4) } : { texto: "Pasar al cliente", accion: () => setModoCliente(true) };
  } else {
    pie = { texto: "Firmar e instalar", accion: instalar };
  }

  if (modoCliente) {
    return (
      <ModoClienteFirma
        titulo="Albarán de entrega"
        frase={frase}
        nombreInicial={p.firmante || (base.cliente.nombre === "Cliente" ? "" : base.cliente.nombre)}
        dniInicial={p.dni || (base.cliente.nif ?? "")}
        pedirFirma
        conValoracion={false}
        valoracion={null}
        comentario=""
        onValoracion={() => undefined}
        onComentario={() => undefined}
        guardando={false}
        error={null}
        onTerminar={devolverFirma}
        onDevolver={() => setModoCliente(false)}
        extra={
          <a
            href={albaran}
            target="_blank"
            rel="noopener"
            className={cn(
              "mt-3 flex min-h-14 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground",
              PULSACION,
            )}
          >
            <FileDown aria-hidden className="h-5 w-5" />
            Leer el albarán
          </a>
        }
      />
    );
  }

  if (!pasoEnUrl && (!cargado || (calculado > 1 && paso === 1))) return null;

  const llegada = {
    ...base,
    items: datos.equipos.map((e, k) => ({ id: String(k), productId: e.productId, nombre: e.nombre, cantidad: e.cantidad, serie: e.serie })),
  };

  return (
    <Armazon
      migas={`Mi día › Prueba gratuita ${base.referencia}`}
      titulo={base.cliente.nombre}
      estadoGuardado={datos.puedeInstalar ? "Sin instalar" : "Solo lectura"}
      textoClasico="Abrir la prueba"
      faltan={cuantasFaltan(faltaItems)}
      unidadFaltan={["cosa", "cosas"]}
      salirHref={salirHref}
      clasicoHref={clasicoHref}
      barraPasos={
        <BarraPasos
          pasos={PASOS_PRUEBA}
          actual={paso}
          hechos={pasosHechosPrueba(p)}
          visitados={visitados}
          onIr={(n) => {
            setBanda(null);
            irA(n);
          }}
        />
      }
      columnaDerecha={
        <ColumnaDerecha>
          <QueFalta items={faltaItems} />
          {paso !== 1 && <TarjetaCliente datos={base} compacta />}
          <TarjetaAsistente titulo="Albarán">
            <a
              href={albaran}
              target="_blank"
              rel="noopener"
              className={cn(
                "flex min-h-14 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
                PULSACION,
              )}
            >
              <FileDown aria-hidden className="h-5 w-5" />
              Vista previa del albarán
            </a>
          </TarjetaAsistente>
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          onAtras={anterior}
          onSiguiente={pie.accion}
          textoSiguiente={pie.texto}
          ocultarAtras={pie.ocultarAtras}
          guardando={guardando}
        />
      }
      pasoKey={paso}
    >
      <BandaParte banda={banda} aviso={null} onQuitarAviso={() => undefined} />

      {!datos.puedeInstalar ? (
        <TarjetaAsistente titulo="No la puedes instalar">
          <p className="flex items-start gap-2 text-[15px] text-muted-foreground">
            <Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            La instala el instalador asignado, el admin o el director técnico.
          </p>
        </TarjetaAsistente>
      ) : paso > alcanzable ? (
        <TarjetaAsistente titulo="Todavía no">
          <p className="text-[15px] text-muted-foreground">Antes hay que terminar «{etiquetaPaso(alcanzable)}».</p>
        </TarjetaAsistente>
      ) : paso === 1 ? (
        <>
          <PasoLlegada datos={llegada} status="scheduled" bloqueos={[]} conInicio={false} />
          <p className="px-1 text-sm text-muted-foreground">
            {datos.dias ? `La prueba dura ${datos.dias} días y empieza a contar al instalar.` : "La prueba empieza a contar al instalar."}{" "}
            Al terminar se avisa al comercial.
          </p>
        </>
      ) : paso === 2 ? (
        <>
          <TarjetaAsistente titulo={nEquipos === 1 ? "Equipo" : "Equipos"}>
            {datos.equipos.length === 0 ? (
              <p className="text-[15px] text-muted-foreground">La prueba no tiene equipos.</p>
            ) : (
              <ul className="space-y-4">
                {datos.equipos.map((e) => {
                  const o = lineaOrigenPrueba({
                    almacen: datos.almacen,
                    hay: datos.hay[e.productId] ?? 0,
                    necesita: e.cantidad,
                    respaldo: datos.respaldo
                      ? { nombre: datos.respaldo.nombre, hay: datos.respaldo.hay[e.productId] ?? 0 }
                      : null,
                  });
                  return (
                    <li key={e.productId} className="space-y-1">
                      <p className="flex items-start gap-2 text-base font-medium text-foreground">
                        <Package aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0">
                          {e.nombre}
                          {e.cantidad > 1 && <span className="tabular-nums"> · {e.cantidad} uds.</span>}
                        </span>
                      </p>
                      <p className={cn("flex items-start gap-2 pl-6 text-sm", o.falta ? "font-medium text-foreground" : "text-muted-foreground")}>
                        {o.falta ? (
                          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        ) : (
                          <Truck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                        )}
                        <span className="min-w-0 tabular-nums">{o.texto}</span>
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </TarjetaAsistente>

          <TarjetaAsistente className={cn(verErrorTipo && p.provisional === null && "border-destructive")}>
            <p id="prueba-tipo" className="text-base font-semibold text-foreground">
              ¿Cómo se instala?
            </p>
            <div role="radiogroup" aria-labelledby="prueba-tipo" className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
              {TIPOS.map((t) => {
                const marcado = p.provisional === t.valor;
                return (
                  <button
                    key={String(t.valor)}
                    type="button"
                    role="radio"
                    aria-checked={marcado}
                    onClick={() => {
                      cambiarP({ provisional: t.valor });
                      setVerErrorTipo(false);
                    }}
                    className={cn(
                      "flex min-h-14 min-w-0 items-start gap-3 rounded-xl border p-4 text-left",
                      marcado ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card",
                      PULSACION,
                    )}
                  >
                    <t.Icono aria-hidden className={cn("mt-0.5 h-5 w-5 shrink-0", marcado ? "text-primary" : "text-muted-foreground")} />
                    <span className="min-w-0">
                      <span className="block text-base font-semibold text-foreground">{t.titulo}</span>
                      <span className="mt-0.5 block text-sm text-muted-foreground">{t.texto}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {verErrorTipo && p.provisional === null && <p className="mt-2 text-sm font-medium text-destructive">Falta: contestar</p>}
          </TarjetaAsistente>
        </>
      ) : paso === 3 ? (
        <TarjetaAsistente titulo="Firma del cliente">
          {p.firmaCliente ? (
            <>
              <p className="flex items-start gap-2 text-[15px] text-foreground">
                <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                Firmado por {p.firmante}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">Se guarda al pulsar «Firmar e instalar».</p>
              <button
                type="button"
                onClick={() => setModoCliente(true)}
                className={cn(
                  "mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
                  PULSACION,
                )}
              >
                <PenLine aria-hidden className="h-5 w-5" />
                Repetir la firma
              </button>
            </>
          ) : (
            <>
              <p className="text-[15px] text-foreground">{frase}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Pulsa «Pasar al cliente» y dale el dispositivo. Verá qué firma, con su nombre y DNI ya puestos.
              </p>
            </>
          )}
        </TarjetaAsistente>
      ) : (
        <>
          <TarjetaAsistente titulo="Resumen">
            <ul className="space-y-2 text-[15px] text-foreground">
              <li className="flex items-start gap-2">
                {p.provisional ? (
                  <Wrench aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                ) : (
                  <CheckCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                {p.provisional ? "Instalación provisional, de prueba" : "Instalación definitiva"}
              </li>
              <li className="flex items-start gap-2">
                <Package aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                {datos.equipos.map((e) => e.nombre).join(", ") || "Sin equipos"}
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <span className="min-w-0">
                  Firma del cliente: {p.firmante}
                  {p.dni ? <span className="tabular-nums">{` · ${p.dni}`}</span> : null}
                </span>
              </li>
            </ul>
          </TarjetaAsistente>
          <TarjetaAsistente titulo="Tu firma" className={cn(verErrorTecnico && !firmaTecnico && "border-destructive")}>
            <p className="-mt-2 mb-3 text-sm text-muted-foreground">Como representante de la empresa, confirmas la entrega.</p>
            <PadFirma
              id="prueba-firma-tecnico"
              valor={firmaTecnico}
              onCambio={(v) => {
                setFirmaTecnico(v);
                if (v) setVerErrorTecnico(false);
              }}
              error={verErrorTecnico && !firmaTecnico ? "tu firma" : null}
              etiqueta="Firma de quien instala"
              alto="h-48 md:h-56"
            />
          </TarjetaAsistente>
          <p className="px-1 text-sm text-muted-foreground">
            Al pulsar «Firmar e instalar» se guardan las dos firmas, se descuenta el stock (lo que no haya se avisa a la oficina) y empieza a contar la prueba.
          </p>
        </>
      )}
    </Armazon>
  );
}
