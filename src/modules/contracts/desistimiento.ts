/**
 * Derecho de desistimiento (respuesta P9 de Mario, 2026-12-05): información y
 * formulario EDITABLES por empresa en /configuracion/contratos y SIEMPRE
 * adjuntos al contrato (últimas páginas del PDF, también el presentado en la
 * firma a distancia) y mencionados en el correo de copia.
 *
 * Textos por defecto: modelos de los anexos A (información) y B (formulario)
 * del TRLGDCU (RDL 1/2007), adaptados a un contrato de equipo instalado en
 * casa del cliente. Plazo de 14 días (sin puerta fría por ahora). Los revisa
 * el abogado de cada empresa; aquí solo hay un punto de partida razonable.
 *
 * Variables: {{empresa}} {{cif}} {{domicilio}} {{email}} {{telefono}}.
 * Sin imports: se usa en el PDF, en el correo y en el formulario de ajustes.
 */

export const DESISTIMIENTO_PLAZO_DIAS = 14;
export const DESISTIMIENTO_MAX_CARACTERES = 20_000;

export const DESISTIMIENTO_INFO_POR_DEFECTO = `Derecho de desistimiento
Tiene usted derecho a desistir del presente contrato en un plazo de 14 días naturales sin necesidad de justificación.
El plazo de desistimiento expirará a los 14 días naturales del día de la celebración del contrato. Si el contrato incluye la entrega de un equipo, el plazo cuenta desde el día en que usted, o un tercero indicado por usted distinto del transportista, adquiera su posesión material.
Para ejercer el derecho de desistimiento, deberá usted notificarnos ({{empresa}}, {{cif}}, {{domicilio}}, teléfono {{telefono}}, correo electrónico {{email}}) su decisión de desistir del contrato a través de una declaración inequívoca (por ejemplo, una carta enviada por correo postal o un correo electrónico). Podrá utilizar el modelo de formulario de desistimiento que figura a continuación, aunque su uso no es obligatorio.
Para cumplir el plazo de desistimiento, basta con que la comunicación relativa al ejercicio por su parte de este derecho sea enviada antes de que venza el plazo correspondiente.
Consecuencias del desistimiento
En caso de desistimiento por su parte, le devolveremos todos los pagos recibidos de usted, incluidos, en su caso, los gastos de entrega, sin ninguna demora indebida y, en todo caso, a más tardar 14 días naturales a partir de la fecha en la que se nos informe de su decisión de desistir del presente contrato. Procederemos a efectuar dicho reembolso utilizando el mismo medio de pago empleado por usted para la transacción inicial, a no ser que haya usted dispuesto expresamente lo contrario; en todo caso, no incurrirá en ningún gasto como consecuencia del reembolso.
Si ya se ha instalado el equipo, lo recogeremos en su domicilio. Podremos retener el reembolso hasta haber recogido el equipo. Solo será usted responsable de la disminución de valor del equipo resultante de una manipulación distinta a la necesaria para establecer su naturaleza, sus características y su funcionamiento.
Si usted ha solicitado expresamente que la instalación o la prestación del servicio dé comienzo durante el plazo de desistimiento, nos abonará un importe proporcional a la parte ya prestada del servicio en el momento en que nos haya comunicado su desistimiento, en relación con el objeto total del contrato.`;

export const DESISTIMIENTO_FORMULARIO_POR_DEFECTO = `Modelo de formulario de desistimiento
(Solo debe cumplimentar y enviar el presente formulario si desea desistir del contrato.)
- A la atención de {{empresa}}, {{cif}}, {{domicilio}}, correo electrónico {{email}}:
- Por la presente le comunico/comunicamos (*) que desisto de mi/desistimos de nuestro (*) contrato de venta del siguiente bien/prestación del siguiente servicio (*): ______________________________
- Pedido el/recibido el (*): ______________________________
- Nombre del consumidor o de los consumidores: ______________________________
- Domicilio del consumidor o de los consumidores: ______________________________
- Firma del consumidor o de los consumidores (solo si el presente formulario se presenta en papel):


- Fecha: ______________________________
(*) Táchese lo que no proceda.`;

export interface DatosEmpresaDesistimiento {
  empresa: string | null | undefined;
  cif: string | null | undefined;
  domicilio: string | null | undefined;
  email: string | null | undefined;
  telefono: string | null | undefined;
}

export const VARIABLES_DESISTIMIENTO = ["empresa", "cif", "domicilio", "email", "telefono"] as const;

/** Sustituye las variables; las que falten quedan como «[sin indicar]» para que se vea el hueco. */
export function rellenarDesistimiento(texto: string, d: DatosEmpresaDesistimiento): string {
  const valores: Record<string, string> = {};
  for (const k of VARIABLES_DESISTIMIENTO) {
    const v = d[k]?.toString().trim();
    valores[k] = v ? v : "[sin indicar]";
  }
  return texto.replace(/\{\{\s*(\w+)\s*\}\}/g, (todo, clave: string) => valores[clave.toLowerCase()] ?? todo);
}

/** Texto guardado por la empresa o, si está vacío, el de por defecto. */
export function textoEfectivo(guardado: string | null | undefined, porDefecto: string): string {
  const t = (guardado ?? "").replace(/\r\n/g, "\n").trim();
  return t ? t : porDefecto;
}

/** Lo que se guarda: null si es igual al de por defecto (así hereda sus mejoras). */
export function textoAGuardar(entrada: string, porDefecto: string): string | null {
  const t = entrada.replace(/\r\n/g, "\n").trim();
  if (!t || t === porDefecto.trim()) return null;
  return t;
}

export interface TextosDesistimiento {
  informacion: string;
  formulario: string;
}

/** Textos ya listos para el PDF (con los datos de la empresa puestos). */
export function textosDesistimientoParaPdf(
  guardados: { informacion?: string | null; formulario?: string | null } | null,
  empresa: DatosEmpresaDesistimiento,
): TextosDesistimiento {
  return {
    informacion: rellenarDesistimiento(textoEfectivo(guardados?.informacion, DESISTIMIENTO_INFO_POR_DEFECTO), empresa),
    formulario: rellenarDesistimiento(textoEfectivo(guardados?.formulario, DESISTIMIENTO_FORMULARIO_POR_DEFECTO), empresa),
  };
}

/** Una línea con el domicilio fiscal (dirección, CP y ciudad). */
export function domicilioEmpresa(cs: {
  fiscal_address?: string | null;
  fiscal_postal_code?: string | null;
  fiscal_city?: string | null;
}): string | null {
  const cpCiudad = [cs.fiscal_postal_code, cs.fiscal_city].filter((x) => x && x.trim()).join(" ");
  const linea = [cs.fiscal_address, cpCiudad].filter((x) => x && x.trim()).join(", ");
  return linea || null;
}
