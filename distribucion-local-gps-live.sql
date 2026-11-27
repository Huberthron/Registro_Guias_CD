-- =====================================================================
-- DISTRIBUCIÓN LOCAL: POSICIÓN ACTUAL + HISTORIAL IDEMPOTENTE + BROADCAST
-- Ejecutar después de distribucion-local-seguridad.sql y
-- distribucion-local-gps-sesiones.sql. Es seguro re-ejecutarlo.
-- =====================================================================

-- La sesión existente ya es la fila por carril: úsala para recuperar la
-- última ubicación sin crear otra tabla ni consultar todo el historial.
alter table public.gps_local_sesiones
  add column if not exists latitud numeric(10, 6),
  add column if not exists longitud numeric(10, 6),
  add column if not exists velocidad_kmh numeric(6, 1) not null default 0,
  add column if not exists rumbo smallint not null default 0,
  add column if not exists precision_m numeric(8, 2),
  add column if not exists ubicacion_at timestamp with time zone,
  add column if not exists ubicacion_sesion_id text;

-- Identificador estable para que reintentar un envío offline no duplique
-- un punto del historial.
alter table public.rastreo_local_puntos
  add column if not exists punto_id uuid;

update public.rastreo_local_puntos
set punto_id = gen_random_uuid()
where punto_id is null;

alter table public.rastreo_local_puntos
  alter column punto_id set default gen_random_uuid(),
  alter column punto_id set not null;

create unique index if not exists idx_rastreo_local_punto_id
  on public.rastreo_local_puntos (punto_id);

alter table public.rastreo_local_puntos
  add column if not exists rumbo smallint not null default 0,
  add column if not exists precision_m numeric(8, 2),
  add column if not exists sesion_id text;

-- Solo administradores, conductores locales habilitados y transportistas
-- asignados pueden leer la ubicación en tiempo real de un carril.
create or replace function public.puede_ver_gps_local(p_carril text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and (
      public.es_admin()
      or (
        public.carril_permitido(p_carril)
        and (
          public.es_usuario_local()
          or exists (
            select 1
            from public.perfiles_usuarios p
            where p.id = auth.uid()
              and lower(p.rol) = 'transportista'
          )
        )
      )
    );
$$;

revoke all on function public.puede_ver_gps_local(text) from public, anon;
grant execute on function public.puede_ver_gps_local(text) to authenticated;

drop policy if exists "gps_local_sesiones_select" on public.gps_local_sesiones;
create policy "gps_local_sesiones_select"
  on public.gps_local_sesiones for select
  to authenticated
  using (public.puede_ver_gps_local(carril));

drop policy if exists "rastreo_local_select" on public.rastreo_local_puntos;
create policy "rastreo_local_select"
  on public.rastreo_local_puntos for select
  to authenticated
  using (public.puede_ver_gps_local(carril));

-- El cliente envía puntos en lotes pequeños. La función comprueba la sesión
-- y el carril; actualiza la última posición solo si el punto es más reciente
-- y conserva cada punto del historial exactamente una vez.
create or replace function public.registrar_ubicacion_gps_local(
  p_carril text,
  p_sesion text,
  p_puntos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_item jsonb;
  v_punto_id uuid;
  v_lat numeric;
  v_lng numeric;
  v_velocidad numeric;
  v_rumbo smallint;
  v_precision numeric;
  v_registrado_at timestamp with time zone;
  v_ultima_lat numeric;
  v_ultima_lng numeric;
  v_ultima_velocidad numeric;
  v_ultimo_rumbo smallint;
  v_ultima_precision numeric;
  v_ultima_fecha timestamp with time zone;
  v_insertados integer := 0;
  v_filas integer;
begin
  if auth.uid() is null
     or coalesce(p_carril, '') = ''
     or coalesce(p_sesion, '') = ''
     or p_puntos is null
     or jsonb_typeof(p_puntos) is distinct from 'array'
     or not public.puede_ver_gps_local(p_carril) then
    return jsonb_build_object('ok', false, 'motivo', 'solicitud_invalida');
  end if;

  if jsonb_array_length(p_puntos) = 0 or jsonb_array_length(p_puntos) > 50 then
    return jsonb_build_object('ok', false, 'motivo', 'lote_invalido');
  end if;

  if not exists (
    select 1
    from public.gps_local_sesiones s
    where s.carril = p_carril
      and s.activo
      and s.sesion_id = p_sesion
      and lower(s.usuario) = v_email
      and public.carril_permitido(s.carril)
  ) then
    return jsonb_build_object('ok', false, 'motivo', 'sesion_no_autorizada');
  end if;

  for v_item in select value from jsonb_array_elements(p_puntos)
  loop
    v_punto_id := nullif(v_item ->> 'punto_id', '')::uuid;
    v_lat := nullif(v_item ->> 'latitud', '')::numeric;
    v_lng := nullif(v_item ->> 'longitud', '')::numeric;
    v_velocidad := coalesce(nullif(v_item ->> 'velocidad_kmh', '')::numeric, 0);
    v_rumbo := coalesce(nullif(v_item ->> 'rumbo', '')::smallint, 0);
    v_precision := nullif(v_item ->> 'precision_m', '')::numeric;
    v_registrado_at := nullif(v_item ->> 'registrado_at', '')::timestamp with time zone;

    if v_punto_id is null
       or v_lat is null or v_lat < -90 or v_lat > 90
       or v_lng is null or v_lng < -180 or v_lng > 180
       or v_velocidad < 0
       or v_rumbo < 0 or v_rumbo > 359
       or v_registrado_at is null
       or v_registrado_at > now() + interval '1 minute'
       or lower(coalesce(v_item ->> 'usuario', '')) <> v_email then
      raise exception 'Punto GPS inválido para el usuario autenticado'
        using errcode = '22023';
    end if;

    if coalesce((v_item ->> 'guardar_historial')::boolean, true) then
      insert into public.rastreo_local_puntos (
        punto_id, carril, fecha, latitud, longitud, velocidad_kmh, rumbo,
        precision_m, usuario, registrado_at, sesion_id
      )
      values (
        v_punto_id,
        p_carril,
        (v_registrado_at at time zone 'America/La_Paz')::date,
        v_lat,
        v_lng,
        v_velocidad,
        v_rumbo,
        v_precision,
        v_email,
        v_registrado_at,
        p_sesion
      )
      on conflict (punto_id) do nothing;

      get diagnostics v_filas = row_count;
      v_insertados := v_insertados + v_filas;
      if v_filas = 0 and not exists (
        select 1
        from public.rastreo_local_puntos h
        where h.punto_id = v_punto_id
          and h.carril = p_carril
          and lower(h.usuario) = v_email
      ) then
        raise exception 'El identificador del punto GPS ya pertenece a otro registro'
          using errcode = '23505';
      end if;
    end if;

    if v_ultima_fecha is null or v_registrado_at > v_ultima_fecha then
      v_ultima_fecha := v_registrado_at;
      v_ultima_lat := v_lat;
      v_ultima_lng := v_lng;
      v_ultima_velocidad := v_velocidad;
      v_ultimo_rumbo := v_rumbo;
      v_ultima_precision := v_precision;
    end if;
  end loop;

  update public.gps_local_sesiones
  set latitud = v_ultima_lat,
      longitud = v_ultima_lng,
      velocidad_kmh = v_ultima_velocidad,
      rumbo = v_ultimo_rumbo,
      precision_m = v_ultima_precision,
      ubicacion_at = v_ultima_fecha,
      ubicacion_sesion_id = p_sesion,
      ultimo_latido = now()
  where carril = p_carril
    and activo
    and sesion_id = p_sesion
    and lower(usuario) = v_email
    and (ubicacion_at is null or ubicacion_at < v_ultima_fecha);

  return jsonb_build_object('ok', true, 'insertados', v_insertados);
end;
$$;

revoke all on function public.registrar_ubicacion_gps_local(text, text, jsonb) from public, anon;
grant execute on function public.registrar_ubicacion_gps_local(text, text, jsonb) to authenticated;

-- Broadcast privado por carril: solo el conductor de la sesión activa
-- (o un administrador) puede publicar; solo usuarios autorizados pueden leer.
drop policy if exists "gps_local_broadcast_select" on realtime.messages;
create policy "gps_local_broadcast_select"
  on realtime.messages for select
  to authenticated
  using (
    extension = 'broadcast'
    and left((select realtime.topic()), 20) = 'gps-local-broadcast:'
    and public.puede_ver_gps_local(substring((select realtime.topic()) from 21))
  );

drop policy if exists "gps_local_broadcast_insert" on realtime.messages;
create policy "gps_local_broadcast_insert"
  on realtime.messages for insert
  to authenticated
  with check (
    extension = 'broadcast'
    and left((select realtime.topic()), 20) = 'gps-local-broadcast:'
    and (
      public.es_admin()
      or exists (
        select 1
        from public.gps_local_sesiones s
        where s.carril = substring((select realtime.topic()) from 21)
          and s.activo
          and lower(s.usuario) = lower(coalesce(auth.jwt() ->> 'email', ''))
          and public.carril_permitido(s.carril)
      )
    )
  );
