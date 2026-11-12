-- =====================================================================
-- DISTRIBUCIÓN LOCAL: orden de visita + historial de rastreo GPS
-- Ejecutar completo en Supabase > SQL Editor (es seguro re-ejecutarlo).
-- =====================================================================

-- 1) ORDEN DE VISITA EN SUCURSALES --------------------------------------
alter table public.sucursales_locales
  add column if not exists orden integer;

-- Numera las sucursales existentes por carril, según su id actual
with numeradas as (
  select id, row_number() over (partition by carril order by id) as nuevo_orden
  from public.sucursales_locales
  where orden is null
)
update public.sucursales_locales s
set orden = n.nuevo_orden
from numeradas n
where s.id = n.id;

create index if not exists idx_sucursales_locales_carril_orden
  on public.sucursales_locales (carril, orden);

-- 2) HISTORIAL DE PUNTOS GPS --------------------------------------------
create table if not exists public.rastreo_local_puntos (
  id bigserial not null,
  carril character varying(50) not null,
  fecha date not null default ((now() at time zone 'America/La_Paz')::date),
  latitud numeric(10, 6) not null,
  longitud numeric(10, 6) not null,
  velocidad_kmh numeric(6, 1) null default 0,
  usuario character varying(255) null,
  registrado_at timestamp with time zone not null default now(),
  constraint rastreo_local_puntos_pkey primary key (id)
) tablespace pg_default;

create index if not exists idx_rastreo_local_carril_fecha
  on public.rastreo_local_puntos (carril, fecha, registrado_at);

-- 3) SEGURIDAD (RLS) SOLO PARA LA TABLA NUEVA ---------------------------
alter table public.rastreo_local_puntos enable row level security;

drop policy if exists "rastreo_local_select" on public.rastreo_local_puntos;
create policy "rastreo_local_select"
  on public.rastreo_local_puntos for select
  to authenticated
  using (true);

-- Solo Admin y Transportista pueden registrar puntos
drop policy if exists "rastreo_local_insert" on public.rastreo_local_puntos;
create policy "rastreo_local_insert"
  on public.rastreo_local_puntos for insert
  to authenticated
  with check (
    exists (
      select 1 from public.perfiles_usuarios p
      where p.id = auth.uid()
        and (lower(p.rol) like '%admin%' or lower(p.rol) = 'transportista')
    )
  );

-- Solo Admin puede borrar historial
drop policy if exists "rastreo_local_delete" on public.rastreo_local_puntos;
create policy "rastreo_local_delete"
  on public.rastreo_local_puntos for delete
  to authenticated
  using (
    exists (
      select 1 from public.perfiles_usuarios p
      where p.id = auth.uid() and lower(p.rol) like '%admin%'
    )
  );

-- 4) OPCIONAL: limpieza de historial con más de 90 días ------------------
-- delete from public.rastreo_local_puntos where fecha < current_date - 90;
