-- =====================================================================
-- Auditoría de seguridad 2026-12-03 · C1 e I1
--
-- C1 · user_profiles y user_roles: el rol `authenticated` ya no puede crear,
--      borrar ni reasignar perfiles o roles por la API. Toda la gestión de
--      usuarios la hacen acciones de servidor con el cliente de servicio,
--      que comprueban antes que el usuario es de la empresa de la sesión.
--      Lo único que el navegador escribe con su propio JWT es la marca del
--      tour de bienvenida de su propio perfil (onboarding/actions.ts).
--
-- I1 · companies: un admin de empresa solo puede cambiar por la API las
--      columnas de su SMTP (smtp_company_* y smtp_automated_*). Estado,
--      límites, coste, Google Maps, proveedor de correo, protegida, etc.
--      solo los cambia el superadmin o el cliente de servicio.
--
-- Escritores comprobados en el código (2026-12-03):
--   user_profiles · cliente de servicio: tenant/users/actions.ts,
--     superadmin/companies/actions.ts, auth/password-actions.ts,
--     tenant/users/avatar-actions.ts, users/home-location-actions.ts.
--     Cliente del usuario: onboarding/actions.ts (has_seen_onboarding,
--     onboarding_completed_at; solo su fila).
--   user_roles · solo cliente de servicio (tenant/users/actions.ts,
--     superadmin/companies/actions.ts).
--   companies · cliente de servicio: mailing/actions.ts (SMTP).
--     Cliente del superadmin (JWT con is_superadmin): superadmin/companies/
--     actions.ts y ciclo-vida-actions.ts. borrar_empresa_definitiva es
--     SECURITY DEFINER.
--   Ninguna función SQL invocable con permisos del usuario escribe estas
--   tablas (consultado en pg_proc).
-- =====================================================================

-- ---------- C1 · user_profiles ----------
revoke insert, update, delete, truncate, trigger, references
  on public.user_profiles from authenticated, anon;
-- Lo único que se actualiza con el JWT del usuario (política
-- user_profiles_update_self + trigger app.user_profiles_proteger_columnas).
grant update (has_seen_onboarding, onboarding_completed_at)
  on public.user_profiles to authenticated;

-- La política de gestión del admin de empresa sobraba (lectura ya la da
-- user_profiles_read_tenant) y era la que permitía fabricar perfiles.
drop policy if exists user_profiles_admin_manage on public.user_profiles;

-- ---------- C1 · user_roles ----------
revoke insert, update, delete, truncate, trigger, references
  on public.user_roles from authenticated, anon;
drop policy if exists user_roles_admin_manage on public.user_roles;

-- ---------- I1 · companies ----------
-- TRUNCATE no pasa por la RLS: fuera para authenticated.
revoke truncate, trigger, references on public.companies from authenticated, anon;

create or replace function app.companies_proteger_columnas()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_nuevo jsonb;
  v_viejo jsonb;
  v_col   text;
begin
  -- Cliente de servicio, migraciones y SQL directo: sin restricción.
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;
  -- El superadmin gestiona la empresa entera.
  if app.is_superadmin() then
    return new;
  end if;

  v_nuevo := to_jsonb(new);
  v_viejo := to_jsonb(old);
  for v_col in select jsonb_object_keys(v_nuevo) loop
    if v_col like 'smtp\_company\_%'
       or v_col like 'smtp\_automated\_%'
       or v_col = 'updated_at' then
      continue;
    end if;
    if (v_nuevo -> v_col) is distinct from (v_viejo -> v_col) then
      raise exception 'Solo el superadmin puede cambiar «%» de la empresa', v_col
        using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_companies_proteger_columnas on public.companies;
create trigger trg_companies_proteger_columnas
  before update on public.companies
  for each row execute function app.companies_proteger_columnas();
