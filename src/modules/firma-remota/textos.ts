/**
 * Textos de la firma a distancia que se ven en el navegador y se citan en el
 * certificado. Sin imports: se usan también desde componentes de cliente.
 * Cada texto aceptado lleva versión; su hash va a la pista de auditoría.
 */

export const CASILLA_ACEPTO = {
  clave: "acepto_contrato",
  version: "2026-12-05",
  texto: "He leído el contrato completo y acepto sus condiciones.",
} as const;

/**
 * Solicitud expresa de inicio durante el plazo de desistimiento (art. 98.8
 * TRLGDCU; respuesta P9 de Mario: se instala dentro de los 15 días).
 * Opcional: si no se marca, la instalación espera a que acabe el plazo.
 */
export const CASILLA_SOLICITUD_EXPRESA = {
  clave: "solicitud_expresa_inicio",
  version: "2026-12-05",
  texto:
    "Solicito expresamente que la instalación y el servicio empiecen antes de que termine el plazo de desistimiento de 14 días naturales. Sé que, si desisto después, pagaré la parte del servicio ya prestada.",
} as const;

export const AYUDA_SOLICITUD_EXPRESA =
  "Es opcional. Si no la marcas, la instalación no se hará hasta que pasen 14 días naturales desde la firma.";

export const AVISO_DESISTIMIENTO_FIRMA =
  "Tienes 14 días naturales desde la firma para desistir del contrato sin dar explicaciones. La información y el formulario de desistimiento están en las últimas páginas del contrato.";

export const AVISO_EVIDENCIAS = {
  clave: "aviso_evidencias",
  version: "2026-12-05",
  texto:
    "Para dejar constancia de esta firma guardamos la fecha y hora, tu dirección IP, el dispositivo y navegador y, si nos lo permites, tu ubicación en este momento. Aparecerán en el certificado adjunto al contrato.",
} as const;

// --- Alta a distancia (fase 5) ---------------------------------------------

/** Orden de domiciliación SEPA (solo si se domicilia). */
export const CASILLA_MANDATO = {
  clave: "mandato_sepa",
  version: "2026-12-05",
  texto:
    "Autorizo a la empresa a enviar órdenes a mi banco para cargar en la cuenta indicada los recibos de este contrato, y a mi banco a cargarlos (orden de domiciliación SEPA). Puedo pedir a mi banco la devolución de un cargo en las 8 semanas siguientes.",
} as const;

/** Primera capa de protección de datos (informativa, obligatoria leerla). */
export const CASILLA_PRIVACIDAD = {
  clave: "privacidad_informada",
  version: "2026-12-05",
  texto:
    "He leído la información sobre protección de datos: la empresa trata mis datos para gestionar este contrato y para probar la firma y prevenir el fraude; puedo ejercer mis derechos escribiendo a la empresa.",
} as const;

/** Comunicaciones comerciales: casilla aparte y desmarcada. */
/**
 * PRUEBA GRATUITA a distancia (Mario 2026-12-05): el cliente no firma un
 * contrato; marca que está conforme con las condiciones de la prueba.
 */
export const CASILLA_CONFORME_PRUEBA = {
  clave: "conforme_prueba_gratuita",
  version: "2026-12-05",
  texto:
    "He leído las condiciones de la prueba gratuita y estoy conforme con ellas. Entiendo que no tiene coste y que al terminar el plazo devolveré el equipo o decidiré quedármelo.",
} as const;

export const AVISO_EVIDENCIAS_PRUEBA = {
  clave: "aviso_evidencias_prueba",
  version: "2026-12-05",
  texto:
    "Para dejar constancia de tu conformidad guardamos la fecha y hora, tu dirección IP, el dispositivo y navegador y, si nos lo permites, tu ubicación en este momento. Aparecerán en el certificado adjunto a las condiciones.",
} as const;

/** Junto al botón de firmar la prueba: la firma no compromete a nada (Mario 2026-12-05). */
export const AVISO_FIRMA_PRUEBA = {
  clave: "aviso_firma_prueba_sin_compromiso",
  version: "2026-12-05",
  texto:
    "Firmar la prueba gratuita no te obliga a quedarte el equipo ni a pagar nada: solo deja constancia de que estás conforme con las condiciones de la prueba.",
} as const;

export const CASILLA_PRIVACIDAD_PRUEBA = {
  clave: "privacidad_informada_prueba",
  version: "2026-12-05",
  texto:
    "He leído la información sobre protección de datos: la empresa trata mis datos para gestionar esta prueba gratuita y para probar mi conformidad y prevenir el fraude; puedo ejercer mis derechos escribiendo a la empresa.",
} as const;

export const CASILLA_COMUNICACIONES = {
  clave: "comunicaciones_comerciales",
  version: "2026-12-05",
  texto: "Quiero recibir ofertas y novedades de la empresa (opcional).",
} as const;

export const TEXTO_PODER_EMPRESA = "Declaro que tengo poder suficiente para contratar en nombre de la empresa.";

export const TEXTO_UBICACION =
  "Para reforzar la validez de tu firma guardamos tu ubicación solo en este momento. Puedes firmar sin ella.";

export const TIPO_EVENTO_LABEL: Record<string, string> = {
  sobre_creado: "Envío creado",
  enlace_enviado: "Enlace enviado por correo",
  enlace_abierto: "Enlace abierto",
  otp_enviado: "Código enviado al correo",
  otp_fallido: "Código incorrecto",
  otp_validado: "Correo verificado con código",
  documento_congelado: "Documento presentado congelado",
  documento_sustituido: "Documento presentado sustituido",
  documento_descargado: "Documento consultado",
  casilla_aceptada: "Casilla aceptada",
  ubicacion_obtenida: "Ubicación obtenida",
  ubicacion_no_disponible: "Ubicación no disponible",
  firmado: "Firmado",
  documento_final: "Documento final sellado",
  documento_final_error: "Error al sellar el documento final",
  copia_enviada_firmante: "Copia enviada al firmante",
  copia_enviada_empresa: "Copia enviada a la empresa",
  recordatorio: "Recordatorio enviado",
  reenviado: "Enlace reenviado",
  anulado: "Envío anulado",
  caducado: "Enlace caducado",
  solicitud_expresa: "Solicitud expresa de inicio en el plazo de desistimiento",
  sello_tiempo: "Sello de tiempo obtenido",
  sello_tiempo_pendiente: "Sello de tiempo pendiente (se reintenta)",
  sello_tiempo_fallido: "Sello de tiempo no obtenido",
  datos_guardados: "Datos del cliente guardados",
  duplicado_detectado: "Posible duplicado detectado",
  dni_adjuntado: "Foto del documento adjuntada",
  confirmado: "Alta confirmada por la oficina",
  rechazado: "Alta rechazada por la oficina",
  evidencias_consultadas: "Evidencias consultadas",
  conforme: "Conformidad con las condiciones de la prueba",
  datos_corregidos: "Datos corregidos por la empresa tras la firma",
  prueba_creada: "Prueba gratuita creada",
  instalacion_anticipada_confirmada: "Instalación antes de 14 días confirmada por la oficina (lo pidió el cliente)",
};
