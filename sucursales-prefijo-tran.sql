-- Normaliza las sucursales locales y sus referencias históricas.
-- Requiere distribucion-local-manifiestos.sql y privilegios de propietario.
-- Es idempotente. Ejecutar en Supabase después de respaldar la base de datos.
begin;

do $$
begin
  if exists (
    select 1
    from public.sucursales_locales
    group by
      carril,
      upper(
        case
          when btrim(nombre) ~* '^(TRAN[\s.,:;_-]*)+$' then ''
          when btrim(nombre) ~* '^(TRAN[\s.,:;_-]+)+'
            then btrim(regexp_replace(btrim(nombre), '^((TRAN[\s.,:;_-]+)+)', '', 'i'))
          else btrim(nombre)
        end
      )
    having count(distinct btrim(nombre)) > 1
  ) then
    raise exception 'Hay nombres de sucursal duplicados al normalizar TRAN.; revise sucursales_locales antes de ejecutar la migración.';
  end if;

  if exists (
    select 1
    from public.recepcion_firmas_sucursal
    group by
      carril,
      fecha,
      numero_planilla,
      upper(
        case
          when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]*)+$' then ''
          when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]+)+'
            then btrim(regexp_replace(btrim(sucursal), '^((TRAN[\s.,:;_-]+)+)', '', 'i'))
          else btrim(sucursal)
        end
      )
    having count(*) > 1
  ) then
    raise exception 'Hay firmas duplicadas al normalizar TRAN.; revise recepcion_firmas_sucursal antes de ejecutar la migración.';
  end if;
end
$$;

update public.sucursales_locales
set nombre = case
  when btrim(nombre) ~* '^(TRAN[\s.,:;_-]*)+$' then 'TRAN.'
  when btrim(nombre) ~* '^(TRAN[\s.,:;_-]+)+'
    then 'TRAN. ' || upper(btrim(regexp_replace(btrim(nombre), '^((TRAN[\s.,:;_-]+)+)', '', 'i')))
  else 'TRAN. ' || upper(btrim(nombre))
end
where nombre is not null and btrim(nombre) <> '';

-- El trigger protege la planilla contra cambios de sucursal por usuarios de la
-- aplicación; esta migración administrativa normaliza los nombres existentes.
alter table public.manifiesto_contenedores_local
  disable trigger validar_actualizacion_manifiesto_local;

update public.manifiesto_contenedores_local
set sucursal = case
  when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]*)+$' then 'TRAN.'
  when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]+)+'
    then 'TRAN. ' || upper(btrim(regexp_replace(btrim(sucursal), '^((TRAN[\s.,:;_-]+)+)', '', 'i')))
  else 'TRAN. ' || upper(btrim(sucursal))
end
where sucursal is not null and btrim(sucursal) <> '';

alter table public.manifiesto_contenedores_local
  enable trigger validar_actualizacion_manifiesto_local;

update public.recepcion_firmas_sucursal
set sucursal = case
  when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]*)+$' then 'TRAN.'
  when btrim(sucursal) ~* '^(TRAN[\s.,:;_-]+)+'
    then 'TRAN. ' || upper(btrim(regexp_replace(btrim(sucursal), '^((TRAN[\s.,:;_-]+)+)', '', 'i')))
  else 'TRAN. ' || upper(btrim(sucursal))
end
where sucursal is not null and btrim(sucursal) <> '';

update public.visitas_locales
set sucursal_nombre = case
  when btrim(sucursal_nombre) ~* '^(TRAN[\s.,:;_-]*)+$' then 'TRAN.'
  when btrim(sucursal_nombre) ~* '^(TRAN[\s.,:;_-]+)+'
    then 'TRAN. ' || upper(btrim(regexp_replace(btrim(sucursal_nombre), '^((TRAN[\s.,:;_-]+)+)', '', 'i')))
  else 'TRAN. ' || upper(btrim(sucursal_nombre))
end
where sucursal_nombre is not null and btrim(sucursal_nombre) <> '';

commit;
