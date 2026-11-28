-- =====================================================================
-- DISTRIBUCIÓN LOCAL: UNA SOLA TRANSMISIÓN GPS POR CARRIL + DETENCIÓN ADMIN
-- Ejecutar DESPUÉS de distribucion-local-seguridad.sql (re-ejecutable).
--
-- Reglas:
--   * Cada carril admite una sola sesión GPS activa a la vez. Si otro chofer
--     intenta iniciarla, el servidor la rechaza.
--   * La sesión envía un "latido" cada 8 s. Si pasan más de 90 s sin latido
--     (celular apagado, sin señal), la sesión caduca y el carril queda libre.
--   * El chofer puede finalizar su propia sesión; un Admin puede detener
--     la de cualquier carril ("Forzar detención").
--   * El mismo usuario puede retomar explícitamente su sesión desde otra
--     instalación/dispositivo; la sesión anterior pierde la propiedad.
--   * Si el Admin quita al chofer el permiso del carril, su latido falla y
--     la transmisión se detiene sola.
--   * La tabla no admite escrituras directas: solo las funciones de abajo.
-- =====================================================================

-- 1) TABLA DE SESIONES (una fila por carril) -----------------------------
create table if not exists public.gps_local_sesiones (
  carril character varying(50) not null,
  activo boolean not null default false,
  sesion_id text null,
  usuario character varying(255) null,
  chofer character varying(255) null,
  ayudante character varying(255) null,
  empresa character varying(255) null,
  iniciado_at timestamp with time zone null,
  ultimo_latido timestamp with time zone null,
  detenido_por character varying(255) null,
  detenido_at timestamp with time zone null,
  constraint gps_local_sesiones_pkey primary key (carril)
) tablespace pg_default;

alter table public.gps_local_sesiones enable row level security;

-- Lectura: mismos carriles que cada usuario puede ver. Sin políticas de
-- escritura: solo las funciones SECURITY DEFINER modifican la tabla.
drop policy if exists "gps_local_sesiones_select" on public.gps_local_sesiones;
create policy "gps_local_sesiones_select"
  on public.gps_local_sesiones for select
  to authenticated
  using (public.carril_permitido(carril));

-- 2) INICIAR (toma el carril de forma atómica) ----------------------------
create or replace function public.iniciar_gps_local(
  p_carril text,
  p_sesion text,
  p_chofer text default null,
  p_ayudante text default null,
  p_empresa text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_filas integer;
  v_actual public.gps_local_sesiones%rowtype;
begin
  if auth.uid() is null or coalesce(p_carril, '') = '' or coalesce(p_sesion, '') = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  end if;

  if not public.carril_permitido(p_carril)
     or not (
       public.es_admin()
       or public.es_usuario_local()
       or exists (
         select 1 from public.perfiles_usuarios p
         where p.id = auth.uid() and lower(p.rol) = 'transportista'
       )
     ) then
    return jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  end if;

  insert into public.gps_local_sesiones as s
    (carril, activo, sesion_id, usuario, chofer, ayudante, empresa,
     iniciado_at, ultimo_latido, detenido_por, detenido_at)
  values
    (p_carril, true, p_sesion, v_email, left(p_chofer, 255), left(p_ayudante, 255),
     left(p_empresa, 255), now(), now(), null, null)
  on conflict (carril) do update set
    activo = true,
    sesion_id = excluded.sesion_id,
    usuario = excluded.usuario,
    chofer = excluded.chofer,
    ayudante = excluded.ayudante,
    empresa = excluded.empresa,
    iniciado_at = case
      when s.activo and s.sesion_id = excluded.sesion_id then s.iniciado_at
      else now()
    end,
    ultimo_latido = now(),
    detenido_por = null,
    detenido_at = null
  where s.activo = false
     or s.ultimo_latido is null
     or s.ultimo_latido < now() - interval '90 seconds'
     or (s.sesion_id = excluded.sesion_id and s.usuario = excluded.usuario)
     or lower(s.usuario) = lower(excluded.usuario);

  get diagnostics v_filas = row_count;
  if v_filas = 0 then
    select * into v_actual from public.gps_local_sesiones where carril = p_carril;
    return jsonb_build_object('ok', false, 'motivo', 'ocupado',
                              'chofer', v_actual.chofer, 'usuario', v_actual.usuario);
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- 3) LATIDO (mantiene viva la sesión; false = ya no es tuya) --------------
create or replace function public.latido_gps_local(p_carril text, p_sesion text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.gps_local_sesiones
  set ultimo_latido = now()
  where carril = p_carril
    and activo
    and sesion_id = p_sesion
    and lower(usuario) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and public.carril_permitido(p_carril);
  return found;
end;
$$;

-- 4) DETENER (el dueño finaliza; un Admin puede forzar la detención) ------
create or replace function public.detener_gps_local(p_carril text, p_sesion text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null then
    return false;
  end if;

  if public.es_admin() then
    update public.gps_local_sesiones
    set activo = false,
        detenido_por = case when sesion_id is not distinct from p_sesion then null else v_email end,
        detenido_at = now()
    where carril = p_carril and activo;
  else
    update public.gps_local_sesiones
    set activo = false, detenido_por = null, detenido_at = now()
    where carril = p_carril
      and activo
      and sesion_id = p_sesion
      and lower(usuario) = v_email;
  end if;
  return found;
end;
$$;

grant execute on function public.iniciar_gps_local(text, text, text, text, text) to authenticated;
grant execute on function public.latido_gps_local(text, text) to authenticated;
grant execute on function public.detener_gps_local(text, text) to authenticated;

-- 5) TIEMPO REAL: los cambios de sesión llegan a todos los monitores ------
do $$
begin
  alter publication supabase_realtime add table public.gps_local_sesiones;
exception
  when duplicate_object then null;
  when undefined_object then null;
end
$$;
