/**
 * Varias direcciones (bloque B, respuesta de Mario del 2026-12-02): con el
 * material reservado, al cerrar UNA instalación de un contrato «por
 * dirección» se cumplen SOLO las reservas de los equipos de esa instalación
 * (por producto y cantidad), no las del contrato entero, y sin esperar a la
 * última. Lógica PURA, sin BD.
 *
 * Las reservas (stock_reservations) van por contrato + producto + cantidad:
 * una fila por línea del contrato, sin vínculo a la línea. Por eso se casan
 * por producto: lo instalado de un producto consume reservas activas de ese
 * producto, de la más antigua a la más nueva; si una reserva cubre más de lo
 * instalado, se parte (lo instalado se cumple; el resto sigue reservado para
 * la siguiente instalación).
 */

export type ReservaActiva = { id: string; product_id: string; quantity: number };
export type Instalado = { product_id: string; quantity: number };

export type PlanReservas = {
  /** Reservas que se cumplen enteras. */
  cumplir: string[];
  /** Reservas que se parten: `cumplidas` unidades se cumplen y `quedan` siguen activas. */
  partir: Array<{ id: string; quedan: number; cumplidas: number }>;
};

/**
 * Qué reservas cumple una instalación. `reservas` en el orden en que se deben
 * consumir (la más antigua primero). Las cantidades no enteras o no positivas
 * se ignoran. Lo instalado que no tenga reserva no hace nada (se instaló sin
 * reservar o de otro producto).
 */
export function planCumplimientoReservas(reservas: ReservaActiva[], instalado: Instalado[]): PlanReservas {
  const porProducto = new Map<string, number>();
  for (const it of instalado) {
    const q = Math.floor(Number(it.quantity));
    if (!it.product_id || !(q > 0)) continue;
    porProducto.set(it.product_id, (porProducto.get(it.product_id) ?? 0) + q);
  }
  const plan: PlanReservas = { cumplir: [], partir: [] };
  for (const r of reservas) {
    const pendiente = porProducto.get(r.product_id) ?? 0;
    const q = Math.floor(Number(r.quantity));
    if (pendiente <= 0 || !(q > 0)) continue;
    if (q <= pendiente) {
      plan.cumplir.push(r.id);
      porProducto.set(r.product_id, pendiente - q);
    } else {
      plan.partir.push({ id: r.id, quedan: q - pendiente, cumplidas: pendiente });
      porProducto.set(r.product_id, 0);
    }
  }
  return plan;
}
