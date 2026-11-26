-- =====================================================================
-- DISTRIBUCIÓN LOCAL: SEGURIDAD A NIVEL DE BASE DE DATOS
-- Ejecutar DESPUÉS de distribucion-local-historial.sql (re-ejecutable).
--
-- Reglas:
--   * Admin: acceso total.
--   * Dominios de distribución local (deltax.com.bo, jyn.com.bo): solo leen
--     los carriles asignados a SU empresa Y que un Admin les habilitó
--     (tabla permisos_carriles_usuarios, por correo).
--   * Dominios regionales (bc-plus.com, moxbor.com, thunupaxpress.com,
--     kollaplus.com): sin acceso a datos de distribución local.
--   * Resto de usuarios autenticados: solo lectura (como antes).
--   * Escritura en sucursales_locales / asignacion_carriles / permisos:
--     solo Admin.
--
-- IMPORTANTE: para que un usuario de distribución local vea su carril,
-- proveedores_transporte debe tener su empresa con el dominio autorizado
-- (sin "@"), y el nombre de la empresa debe coincidir con
-- asignacion_carriles.empresa_transporte (se ignoran mayúsculas y símbolos).
--
-- Si algo falla, revertir con:
--   alter table public.sucursales_locales disable row level security;
--   alter table public.asignacion_carriles disable row level security;
-- =====================================================================

-- 0) TABLA DE PERMISOS POR CHOFER ----------------------------------------
-- Una fila = el Admin habilitó ese carril para ese correo.
create table if not exists public.permisos_carriles_usuarios (
  id serial not null,
  email character varying(255) not null,
  carril character varying(50) not null,
  otorgado_por character varying(255) null,
  creado_at timestamp with time zone null default now(),
  constraint permisos_carriles_usuarios_pkey primary key (id),
  constraint permisos_carriles_usuarios_unq unique (email, carril)
) tablespace pg_default;

create index if not exists idx_permisos_carriles_email
  on public.permisos_carriles_usuarios (lower(email));

-- 1) FUNCIONES AUXILIARES ------------------------------------------------
create or replace function public.es_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.perfiles_usuarios p
    where p.id = auth.uid() and lower(p.rol) like '%admin%'
  );
$$;

create or replace function public.es_usuario_local()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not public.es_admin()
     and lower(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 2))
         in ('deltax.com.bo', 'jyn.com.bo');
$$;

create or replace function public.es_usuario_regional()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not public.es_admin()
     and lower(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 2))
         in ('bc-plus.com', 'moxbor.com', 'thunupaxpress.com', 'kollaplus.com');
$$;

-- Admin: todo. Regional: nada de distribución local.
-- Local: solo carriles de su empresa que el Admin le habilitó.
-- Resto: lectura como antes.
create or replace function public.carril_permitido(p_carril text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.es_admin()
    or (not public.es_usuario_local() and not public.es_usuario_regional())
    or (
      public.es_usuario_local()
      and exists (
        select 1
        from public.asignacion_carriles a
        join public.proveedores_transporte pt
          on regexp_replace(lower(pt.nombre_empresa), '[^a-z0-9]', '', 'g')
           = regexp_replace(lower(a.empresa_transporte), '[^a-z0-9]', '', 'g')
        join public.permisos_carriles_usuarios u
          on u.carril = a.carril
         and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        where (
            (
              regexp_replace(upper(trim(a.carril)), '^(CARRIL|PUERTA|C)[[:space:]]*', '') ~ '^[0-9]+$'
              and regexp_replace(upper(trim(a.carril)), '^(CARRIL|PUERTA|C)[[:space:]]*', '')
                = regexp_replace(upper(trim(p_carril)), '^(CARRIL|PUERTA|C)[[:space:]]*', '')
            )
            or regexp_replace(lower(a.carril), '[^a-z0-9]', '', 'g')
              = regexp_replace(lower(p_carril), '[^a-z0-9]', '', 'g')
          )
          and lower(trim(pt.dominio_autorizado))
            = lower(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 2))
      )
    );
$$;

grant execute on function public.es_admin() to authenticated;
grant execute on function public.es_usuario_local() to authenticated;
grant execute on function public.es_usuario_regional() to authenticated;
grant execute on function public.carril_permitido(text) to authenticated;

-- 1b) RLS DE PERMISOS: cada usuario lee los suyos; solo Admin escribe -------
alter table public.permisos_carriles_usuarios enable row level security;

drop policy if exists "permisos_carriles_select" on public.permisos_carriles_usuarios;
create policy "permisos_carriles_select"
  on public.permisos_carriles_usuarios for select
  to authenticated
  using (
    public.es_admin()
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "permisos_carriles_admin_insert" on public.permisos_carriles_usuarios;
create policy "permisos_carriles_admin_insert"
  on public.permisos_carriles_usuarios for insert
  to authenticated with check (public.es_admin());

drop policy if exists "permisos_carriles_admin_update" on public.permisos_carriles_usuarios;
create policy "permisos_carriles_admin_update"
  on public.permisos_carriles_usuarios for update
  to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "permisos_carriles_admin_delete" on public.permisos_carriles_usuarios;
create policy "permisos_carriles_admin_delete"
  on public.permisos_carriles_usuarios for delete
  to authenticated using (public.es_admin());

-- 2) HISTORIAL GPS (rastreo_local_puntos) ---------------------------------
drop policy if exists "rastreo_local_select" on public.rastreo_local_puntos;
create policy "rastreo_local_select"
  on public.rastreo_local_puntos for select
  to authenticated
  using (public.carril_permitido(carril));

drop policy if exists "rastreo_local_insert" on public.rastreo_local_puntos;
create policy "rastreo_local_insert"
  on public.rastreo_local_puntos for insert
  to authenticated
  with check (
    public.carril_permitido(carril)
    and (
      public.es_admin()
      or public.es_usuario_local()
      or exists (
        select 1 from public.perfiles_usuarios p
        where p.id = auth.uid() and lower(p.rol) = 'transportista'
      )
    )
  );

-- 3) SUCURSALES ----------------------------------------------------------
alter table public.sucursales_locales enable row level security;

drop policy if exists "sucursales_locales_select" on public.sucursales_locales;
create policy "sucursales_locales_select"
  on public.sucursales_locales for select
  to authenticated
  using (
    public.es_admin()
    or (lower(estado) = 'activo' and public.carril_permitido(carril))
  );

drop policy if exists "sucursales_locales_admin_insert" on public.sucursales_locales;
create policy "sucursales_locales_admin_insert"
  on public.sucursales_locales for insert
  to authenticated with check (public.es_admin());

drop policy if exists "sucursales_locales_admin_update" on public.sucursales_locales;
create policy "sucursales_locales_admin_update"
  on public.sucursales_locales for update
  to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "sucursales_locales_admin_delete" on public.sucursales_locales;
create policy "sucursales_locales_admin_delete"
  on public.sucursales_locales for delete
  to authenticated using (public.es_admin());

-- 4) ASIGNACIÓN DE CARRILES ----------------------------------------------
alter table public.asignacion_carriles enable row level security;

drop policy if exists "asignacion_carriles_select" on public.asignacion_carriles;
create policy "asignacion_carriles_select"
  on public.asignacion_carriles for select
  to authenticated
  using (public.carril_permitido(carril));

drop policy if exists "asignacion_carriles_admin_insert" on public.asignacion_carriles;
create policy "asignacion_carriles_admin_insert"
  on public.asignacion_carriles for insert
  to authenticated with check (public.es_admin());

drop policy if exists "asignacion_carriles_admin_update" on public.asignacion_carriles;
create policy "asignacion_carriles_admin_update"
  on public.asignacion_carriles for update
  to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "asignacion_carriles_admin_delete" on public.asignacion_carriles;
create policy "asignacion_carriles_admin_delete"
  on public.asignacion_carriles for delete
  to authenticated using (public.es_admin());

-- 5) NOMBRES DE USUARIOS PARA EL ADMIN ----------------------------------
-- Permite que un Admin lea perfiles_usuarios (nombre y correo) y asigne
-- carriles por nombre desde la app. Es una política adicional: no quita
-- ninguna de las que ya existan.
drop policy if exists "perfiles_admin_select" on public.perfiles_usuarios;
create policy "perfiles_admin_select"
  on public.perfiles_usuarios for select
  to authenticated
  using (public.es_admin());

-- 6) LISTA DE CUENTAS DE EMPRESAS LOCALES PARA EL ADMIN -------------------
-- Devuelve TODAS las cuentas (auth.users) de deltax.com.bo y jyn.com.bo con
-- su nombre, aunque aún no tengan fila en perfiles_usuarios. Solo responde
-- si quien consulta es Admin.
create or replace function public.usuarios_distribucion_local()
returns table (email text, nombre text)
language sql stable security definer
set search_path = public, auth
as $$
  select
    u.email::text,
    coalesce(
      nullif(trim(p.nombre_completo), ''),
      nullif(trim(u.raw_user_meta_data ->> 'nombre_completo'), ''),
      nullif(trim(u.raw_user_meta_data ->> 'full_name'), '')
    )::text as nombre
  from auth.users u
  left join public.perfiles_usuarios p on p.id = u.id
  where public.es_admin()
    and lower(split_part(u.email, '@', 2)) in ('deltax.com.bo', 'jyn.com.bo')
  order by u.email;
$$;

revoke all on function public.usuarios_distribucion_local() from public, anon;
grant execute on function public.usuarios_distribucion_local() to authenticated;
