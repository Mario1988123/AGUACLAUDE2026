"use client";

import { useEffect, useMemo, useState } from "react";
import { Armazon } from "./armazon";
import { BarraPasos } from "./barra-pasos";
import { ColumnaDerecha, QueFalta, TarjetaAsistente } from "./columna-derecha";
import { PieAccion } from "./pie-accion";
import { PASOS_CONTRATO, PASOS_PRUEBA, type ModoAlta } from "./tipos";
import { usePasoUrl } from "./use-paso-url";

/**
 * Recorrido de alta del asistente AS. Fase 1: solo el armazón, sin datos.
 * Cada paso enseña en qué fase se construye; las fases siguientes sustituyen
 * estos huecos por los formularios reales.
 */
export function AltaAsistente({ salirHref }: { salirHref: string }) {
  const [modo, setModo] = useState<ModoAlta>("contrato");
  const pasos = modo === "contrato" ? PASOS_CONTRATO : PASOS_PRUEBA;
  const { paso, irA, anterior, siguiente, esPrimero, esUltimo } = usePasoUrl(pasos.length);
  const [visitados, setVisitados] = useState<Set<number>>(() => new Set([1]));

  useEffect(() => {
    setVisitados((v) => (v.has(paso) ? v : new Set(v).add(paso)));
  }, [paso]);

  const hechos = useMemo(() => new Set<number>(), []);
  const actual = pasos.find((p) => p.id === paso) ?? pasos[0]!;

  function cambiarModo(m: ModoAlta) {
    if (m === modo) return;
    setModo(m);
    setVisitados(new Set([1]));
    irA(1);
  }

  return (
    <Armazon
      migas={`${modo === "contrato" ? "Contratos" : "Pruebas gratuitas"} › ${actual.etiqueta}`}
      titulo={modo === "contrato" ? "Nuevo contrato" : "Nueva prueba"}
      estadoGuardado="Sin guardar todavía"
      faltan={0}
      modo={modo}
      onModo={cambiarModo}
      salirHref={salirHref}
      pasoKey={`${modo}-${paso}`}
      barraPasos={
        <BarraPasos pasos={pasos} actual={paso} hechos={hechos} visitados={visitados} onIr={irA} />
      }
      columnaDerecha={
        <ColumnaDerecha>
          <QueFalta items={[]} />
          <TarjetaAsistente titulo="Origen y comercial">
            <p className="text-sm text-muted-foreground">Se rellena en la fase 4.</p>
          </TarjetaAsistente>
          <TarjetaAsistente titulo="Notas para el instalador">
            <p className="text-sm text-muted-foreground">Se rellena en la fase 4.</p>
          </TarjetaAsistente>
        </ColumnaDerecha>
      }
      pie={
        <PieAccion
          onAtras={anterior}
          onSiguiente={esUltimo ? () => undefined : siguiente}
          ocultarAtras={esPrimero}
          textoSiguiente={esUltimo ? "Finalizar" : "Siguiente"}
        />
      }
    >
      <TarjetaAsistente titulo={actual.etiqueta}>
        <p className="text-sm text-muted-foreground">
          Esqueleto del asistente. Este paso todavía no guarda nada: se construye en las
          próximas fases.
        </p>
      </TarjetaAsistente>
    </Armazon>
  );
}
