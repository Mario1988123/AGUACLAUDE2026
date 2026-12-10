-- ============================================================================================
-- Web comercial hidromanager.es · tablas web_* en el Supabase del CRM (esquema public)
-- Fecha: 2026-12-10 · La revisa y la aplica Mario. Idempotente: se puede lanzar dos veces.
--
-- Reglas:
--   · Prefijo web_ para no mezclarse con las tablas de la app.
--   · RLS ACTIVADO y SIN POLÍTICAS: con la clave pública (anon) o con un usuario de la app
--     (authenticated) no se lee ni se escribe nada. Solo el servidor de la web, con la clave de
--     servicio (service_role, que se salta RLS).
--   · Sin funciones, sin triggers, sin extensiones nuevas (gen_random_uuid() es nativo desde PG 13).
-- ============================================================================================


-- 1 · Solicitudes de demo del formulario ------------------------------------------------------
create table if not exists public.web_solicitudes (
  id                      uuid primary key default gen_random_uuid(),
  creada_en               timestamptz not null default now(),
  nombre                  text not null check (char_length(nombre) between 1 and 120),
  empresa                 text not null check (char_length(empresa) between 1 and 160),
  telefono                text not null check (char_length(telefono) between 6 and 30),
  correo                  text not null check (char_length(correo) between 5 and 200),
  usuarios                text not null check (char_length(usuarios) <= 40),
  clientes                text not null check (char_length(clientes) <= 40),
  modulos                 text[] not null default '{}',
  mensaje                 text check (mensaje is null or char_length(mensaje) <= 2000),
  pagina                  text check (pagina is null or char_length(pagina) <= 200),
  privacidad_version      text not null,
  privacidad_aceptada_en  timestamptz not null,
  huella_ip               text,
  aviso_enviado           boolean not null default false,
  copia_enviada           boolean not null default false,
  correo_detalle          jsonb,
  estado                  text not null default 'nueva'
                          check (estado in ('nueva', 'contactada', 'demo', 'presupuesto', 'cliente', 'descartada')),
  notas                   text check (notas is null or char_length(notas) <= 4000),
  actualizada_en          timestamptz
);
create index if not exists web_solicitudes_creada_idx on public.web_solicitudes (creada_en desc);
create index if not exists web_solicitudes_huella_idx on public.web_solicitudes (huella_ip, creada_en desc);

-- 2 · Buzón de @hidromanager.es (recibidos por Resend y enviados desde /oficina) ---------------
-- El webhook «email.received» de Resend no trae el cuerpo y Resend no guarda los correos para
-- siempre: aquí se guarda todo lo que hace falta para leerlos y contestarlos.
create table if not exists public.web_correos (
  id              uuid primary key default gen_random_uuid(),
  creado_en       timestamptz not null default now(),
  fecha           timestamptz not null default now(),          -- cuándo se recibió o se envió
  direccion       text not null check (direccion in ('entrante', 'saliente')),
  resend_id       text unique,                                 -- id del correo en Resend (recibido o enviado)
  message_id      text,                                        -- cabecera Message-ID
  in_reply_to     text,
  referencias     text,                                        -- cabecera References
  hilo            text not null,                               -- clave del hilo (conversación)
  de              text,
  de_nombre       text,
  para            text[] not null default '{}',
  cc              text[] not null default '{}',
  responder_a     text,
  asunto          text,
  texto           text,
  html            text,                                        -- tal cual llegó; se sanea al pintarlo
  leido           boolean not null default false,
  estado          text not null default 'recibido'
                  check (estado in ('recibido', 'cuerpo_pendiente', 'enviado', 'error')),
  error           text,
  solicitud_id    uuid references public.web_solicitudes (id) on delete set null
);
create index if not exists web_correos_fecha_idx on public.web_correos (fecha desc);
create index if not exists web_correos_hilo_idx on public.web_correos (hilo, fecha);
create index if not exists web_correos_message_id_idx on public.web_correos (message_id);

create table if not exists public.web_correo_adjuntos (
  id                  uuid primary key default gen_random_uuid(),
  creado_en           timestamptz not null default now(),
  correo_id           uuid not null references public.web_correos (id) on delete cascade,
  resend_adjunto_id   text,
  nombre              text not null default 'adjunto',
  tipo                text,
  tamano              integer,
  content_id          text,
  en_linea            boolean not null default false,
  contenido_base64    text,                                    -- null si pesaba demasiado (> 4 MB)
  demasiado_grande    boolean not null default false,
  unique (correo_id, resend_adjunto_id)
);
create index if not exists web_correo_adjuntos_correo_idx on public.web_correo_adjuntos (correo_id);

-- 3 · Intentos de entrada a /oficina (tope por huella de IP) ----------------------------------
create table if not exists public.web_oficina_intentos (
  id          bigint generated always as identity primary key,
  creado_en   timestamptz not null default now(),
  huella      text not null,
  correcto    boolean not null default false
);
create index if not exists web_oficina_intentos_idx on public.web_oficina_intentos (huella, creado_en desc);

-- 4 · Seguridad: RLS activado y sin políticas; fuera anon y authenticated ---------------------
alter table public.web_solicitudes        enable row level security;
alter table public.web_correos            enable row level security;
alter table public.web_correo_adjuntos    enable row level security;
alter table public.web_oficina_intentos   enable row level security;

revoke all on public.web_solicitudes        from anon, authenticated;
revoke all on public.web_correos            from anon, authenticated;
revoke all on public.web_correo_adjuntos    from anon, authenticated;
revoke all on public.web_oficina_intentos   from anon, authenticated;

grant all on public.web_solicitudes        to service_role;
grant all on public.web_correos            to service_role;
grant all on public.web_correo_adjuntos    to service_role;
grant all on public.web_oficina_intentos   to service_role;


-- Comprobación (después de aplicar): las cuatro tablas con RLS y sin políticas.
-- select c.relname, c.relrowsecurity, count(p.polname) as politicas
--   from pg_class c left join pg_policy p on p.polrelid = c.oid
--  where c.relname like 'web\_%' and c.relnamespace = 'public'::regnamespace
--  group by c.relname, c.relrowsecurity order by 1;
