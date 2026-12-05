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

export const AVISO_EVIDENCIAS = {
  clave: "aviso_evidencias",
  version: "2026-12-05",
  texto:
    "Para dejar constancia de esta firma guardamos la fecha y hora, tu dirección IP, el dispositivo y navegador y, si nos lo permites, tu ubicación en este momento. Aparecerán en el certificado adjunto al contrato.",
} as const;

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
};
