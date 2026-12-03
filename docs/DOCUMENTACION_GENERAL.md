# Documentación técnica y académica

## Sistema de Envíos CEDIS — Farmacias Chávez

**Tipo de documento:** descripción funcional y técnica del software  
**Fecha de revisión del código:** 2 de diciembre de 2026  
**Institución / carrera / asignatura:** completar según corresponda  
**Autores / docente:** completar según corresponda

## 1. Resumen

El Sistema de Envíos CEDIS es una plataforma para registrar y consultar guías de
envío y apoyar la distribución de productos desde el Centro de Distribución
(CEDIS). Sus funciones abarcan el seguimiento de guías, consultas históricas,
auditoría, visualización de indicadores y coordinación de rutas locales y
regionales.

El sistema se compone de una aplicación web, una distribución móvil de la web
empaquetada con Capacitor y una aplicación móvil nativa independiente escrita en
Flutter. Los clientes utilizan Supabase para autenticación, persistencia de
datos, almacenamiento y funciones en tiempo real. La operación GPS requiere
permisos del usuario y configuración correspondiente en el backend.

## 2. Contexto y necesidad

La operación de envíos requiere registrar información de guías, consultar su
estado y mantener trazabilidad de cambios y entregas. En la distribución local
también se necesita importar planillas de despacho, identificar las sucursales y
los contenedores asociados, seguir el avance de una ruta y registrar evidencia
de recepción.

El software busca centralizar esas tareas en clientes conectados a una fuente de
datos común. La documentación describe el funcionamiento observable en el
código; las políticas internas de la empresa, los indicadores de impacto y la
validación con usuarios deben añadirse si se presentan como parte de una
memoria académica.

## 3. Objetivos del sistema

### Objetivo general

Apoyar la gestión y trazabilidad de envíos y distribución del CEDIS mediante
aplicaciones web y móviles conectadas a servicios centralizados.

### Objetivos específicos

1. Registrar, consultar y actualizar guías de envío.
2. Mantener historial de auditoría de las operaciones disponibles.
3. Facilitar la importación de planillas y la preparación de rutas locales.
4. Registrar el avance de entrega, incluyendo escaneo o validación manual,
   visitas, firmas y fotografías cuando la función está habilitada.
5. Visualizar ubicación y progreso de rutas con GPS sujeto a conectividad,
   permisos y políticas de acceso.
6. Ofrecer interfaces adecuadas para administración, choferes y usuarios de
   transporte.

## 4. Alcance y límites

### Incluido

- Inicio de sesión y consulta del perfil de usuario.
- Registro, consulta, actualización y seguimiento de guías.
- Historial y auditoría de guías.
- Funciones de distribución local: planillas, contenedores, sucursales,
  asignación de carriles, progreso y monitoreo GPS.
- Herramientas de distribución regional y mapas de flota presentes en las
  aplicaciones.
- Exportación o descarga de información en las funciones que la implementan.
- Clientes web, empaquetado Capacitor y aplicación Flutter.

### Fuera del alcance de este repositorio

- El servicio Supabase administrado y su operación de infraestructura.
- Las credenciales y configuración del proyecto Supabase.
- Parte del esquema de guías, usuarios, perfiles, proveedores y almacenamiento,
  cuya configuración no está completa en los scripts SQL de este repositorio.
- La publicación en tiendas móviles, la administración de certificados y el
  mantenimiento de dispositivos.
- La garantía de disponibilidad continua del GPS en segundo plano: depende del
  sistema operativo, permisos, fabricante, batería y conectividad.

## 5. Usuarios y permisos

Los clientes distinguen, entre otros, los siguientes grupos:

| Perfil / grupo | Funciones generales observables |
|---|---|
| Administrador | Gestión de guías, configuración y supervisión; administración de carriles y permisos de distribución local. |
| Usuario de distribución local | Acceso al flujo local de acuerdo con su empresa, carril y permisos habilitados. |
| Transportista / distribución regional | Funciones de seguimiento y visualización correspondientes a su perfil. |
| Usuario autenticado estándar | Consulta de funciones permitidas por el perfil y las políticas de la base de datos. |

La autorización no debe depender únicamente de ocultar controles en la interfaz.
Los scripts SQL de distribución definen funciones auxiliares y políticas de
seguridad por fila (RLS). Los dominios, nombres de empresa y roles permitidos se
deben mantener coherentes con la configuración del proyecto Supabase.

## 6. Arquitectura general

El siguiente diagrama presenta la arquitectura lógica completa de los
componentes que aparecen en los repositorios. Las flechas muestran comunicación
o dependencia; no representan una topología de red física.

```mermaid
flowchart TB
    subgraph actores["Actores"]
        admin["Administración"]
        local["Chofer de distribución local"]
        transporte["Transportista / distribución regional"]
        usuario["Usuario de guías"]
    end

    subgraph clientes["Clientes de usuario"]
        subgraph web["Aplicación web — HTML, CSS y JavaScript"]
            webShell["index.html y navegación"]
            webGuias["Guías, búsquedas, detalle e historial"]
            webDash["Dashboard y auditoría"]
            webLocal["Distribución local, manifiestos y monitor"]
            webRegional["Mapas y seguimiento regional"]
            webProfile["Perfil, configuración y transportes"]
            webMap["Leaflet y capas de mapa"]
        end

        subgraph capacitor["Aplicación web empaquetada — Capacitor"]
            capWeb["WebView con los activos construidos por Vite"]
            capNative["Complementos nativos: ubicación,<br/>notificaciones y transporte HTTP"]
        end

        subgraph flutter["Aplicación nativa Flutter"]
            flutterRouter["GoRouter y navegación por perfil"]
            flutterGuias["Guías, dashboard, historial y auditoría"]
            flutterLocal["Distribución local,<br/>parada activa y recepción"]
            flutterAdmin["Carga de planillas y monitor local"]
            flutterMap["Mapas, escáner y captura de evidencia"]
            flutterServices["Servicios Dart: Supabase, manifiestos,<br/>GPS, exportación y notificaciones"]
        end
    end

    subgraph compilacion["Empaquetado de la versión web"]
        viteBuild["Vite construye los activos web"]
        capAssets["Directorio mobile/www"]
    end

    subgraph backend["Servicios compartidos — Supabase"]
        auth["Supabase Auth"]
        rls["Autorización por perfil y carril<br/>RLS + funciones auxiliares"]
        subgraph postgres["PostgreSQL"]
            guideData[("Guías, auditoría,<br/>perfiles y proveedores")]
            localData[("Sucursales, asignaciones, permisos,<br/>manifiestos, visitas y firmas")]
            gpsData[("Sesiones y puntos GPS")]
        end
        storage["Supabase Storage<br/>Archivos y evidencias"]
        rpc["Funciones RPC<br/>Sesiones GPS, latidos y registro de ubicación"]
        realtime["Realtime y broadcast privado<br/>por carril"]
    end

    subgraph externas["Servicios y capacidades externas"]
        cdn["CDN web<br/>Leaflet, SheetJS, PDF.js y gráficos"]
        dispositivo["Dispositivo móvil<br/>GPS, cámara, escáner y permisos"]
        push["OneSignal / notificaciones del sistema"]
        excel["Archivo de planilla Excel / CSV"]
    end

    admin --> web
    admin --> flutterAdmin
    local --> capacitor
    local --> flutterLocal
    transporte --> webRegional
    transporte --> flutterMap
    usuario --> webGuias
    usuario --> flutterGuias

    webShell --> webGuias
    webShell --> webDash
    webShell --> webLocal
    webShell --> webRegional
    webShell --> webProfile
    webLocal --> webMap
    webRegional --> webMap

    web --> auth
    web --> rls
    web --> guideData
    web --> localData
    web --> storage
    web --> realtime
    web --> cdn
    webLocal --> gpsData

    webShell --> viteBuild
    viteBuild --> capAssets
    capAssets --> capWeb
    capWeb --> capNative
    capacitor --> auth
    capacitor --> guideData
    capacitor --> localData
    capacitor --> storage
    capNative --> dispositivo
    capNative --> push

    flutterRouter --> flutterGuias
    flutterRouter --> flutterLocal
    flutterRouter --> flutterAdmin
    flutterGuias --> flutterServices
    flutterLocal --> flutterServices
    flutterAdmin --> flutterServices
    flutterMap --> flutterServices
    flutterServices --> auth
    flutterServices --> rls
    flutterServices --> guideData
    flutterServices --> localData
    flutterServices --> gpsData
    flutterServices --> storage
    flutterServices --> rpc
    flutterServices --> realtime
    flutterServices --> push
    flutterMap --> dispositivo
    flutterAdmin --> excel

    auth --> rls
    rls --> guideData
    rls --> localData
    rls --> gpsData
    rpc --> gpsData
    rpc --> realtime
```

La aplicación web es cliente estático y no mantiene un backend propio en este
repositorio. El directorio `mobile/` usa Vite para preparar los archivos web y
Capacitor para incorporarlos a proyectos nativos. `app_cedis_movil/` contiene
otra aplicación, desarrollada en Flutter, con pantallas y servicios propios.
Aunque ambos clientes móviles consultan Supabase, no comparten la misma interfaz
ni el mismo código de presentación.

## 7. Componentes y organización del código

### 7.1 Aplicación web

- [`index.html`](../index.html): estructura de las vistas principales y carga
  de bibliotecas web.
- [`styles.css`](../styles.css) y [`gps.css`](../gps.css): estilos generales y
  de distribución/seguimiento.
- [`scripts/main.js`](../scripts/main.js): reúne módulos e inicializa la API
  global que usa el HTML existente.
- [`scripts/app-state.js`](../scripts/app-state.js): cliente Supabase, estado
  compartido, clasificación de usuarios y controles comunes de sesión.
- `scripts/auth.js`, `scripts/profile-settings.js`: autenticación y perfil.
- `scripts/guides-list.js`, `scripts/guide-workflows.js`,
  `scripts/guide-details.js`, `scripts/history.js`,
  `scripts/audit.js`: consulta, flujo, detalle e historial de guías.
- `scripts/dashboard.js`, `scripts/transports.js`, `scripts/notifications.js`:
  paneles, transporte y notificaciones.
- `scripts/distribucion-local.js`, `scripts/manifiestos.js`,
  `scripts/distribucion-local-monitor.js`, `scripts/dl-mapa.js` y
  `scripts/gps-tracking.js`: planillas, rutas, mapa, monitoreo y GPS.
- [`sw.js`](../sw.js) y [`manifest.json`](../manifest.json): soporte de
  instalación web y caché del service worker.

La interfaz contiene vistas de envíos, historial, auditoría, distribución local,
monitor local, dashboard, perfil, configuración, detalle y registro de guía.

### 7.2 Empaquetado web con Capacitor

[`mobile/`](../mobile/) configura Vite y Capacitor para construir una copia
empaquetable de la web. El proceso genera `mobile/www` y prepara activos,
service worker e inicialización de complementos nativos. La guía de ese
componente está en [`mobile/README.md`](../mobile/README.md).

### 7.3 Aplicación Flutter

La raíz [`app_cedis_movil/`](../../../app_cedis_movil/) es el proyecto Flutter.
Dentro de `lib/`:

- `main.dart`: inicializa Flutter, localización, Supabase, notificaciones y
  estado global.
- `router/app_router.dart`: rutas de navegación y verificación inicial de
  sesión.
- `screens/`: pantallas de login, guías, dashboard, mapas, perfil y distribución.
- `services/`: acceso a Supabase, carga de manifiestos, GPS, exportaciones y
  notificaciones.
- `models/`: estructuras de guías, perfiles, manifiestos, sucursales y
  proveedores.
- `providers/`, `theme/`, `widgets/` y `utils/`: estado, apariencia, componentes
  reutilizables y normalización de carriles.

Los usuarios de distribución local ven una navegación distinta de la navegación
general de guías. El detalle de la ruta del chofer se presenta en
`screens/parada_activa_local_screen.dart`; la supervisión y administración local
se implementan en `screens/distribucion_local_screen.dart` y
`screens/distribucion_local_monitor_screen.dart`.

## 8. Funciones principales

### 8.1 Gestión de guías

El sistema permite registrar guías, consultarlas y acceder a su detalle. El
servicio de datos Flutter muestra operaciones de alta, actualización, marcado
lógico como eliminado, completado y reversión. Los cambios se registran en el
historial de auditoría cuando el esquema y los permisos del backend lo permiten.
Los campos completos de las tablas de guías dependen del esquema Supabase que no
está definido íntegramente en los SQL de distribución de este repositorio.

### 8.2 Distribución local y planillas

1. Un administrador selecciona una planilla de despacho.
2. El cliente interpreta sus filas y relaciona contenedores, sucursales,
   carriles/puertas, fechas y otros datos disponibles.
3. Los registros se consultan por fecha y carril, y las sucursales se agrupan
   para presentar el avance de la ruta.
4. El chofer valida contenedores con escaneo o método manual y registra la
   recepción, visita y evidencia según las funciones habilitadas.
5. La vista administrativa consulta el progreso y los datos de ubicación.

Los nombres históricos de carril se normalizan para mantener equivalencias como
`PUERTA1` y `CARRIL 1`. El orden de las sucursales para las rutas diarias se
obtiene de su primera aparición en la columna `Sucursal` de la planilla; cuando
no hay planilla, se conserva el orden configurado.

Los contenedores de una sucursal se agrupan por número de planilla. La clave de
un contenedor considera la planilla, permitiendo números repetidos en cargas
distintas sin colapsarlos como un único elemento.

### 8.3 Seguimiento GPS

El cliente móvil solicita permisos de ubicación e inicia el seguimiento por
acción del usuario. La distribución local publica la ubicación asociada a un
carril y almacena puntos de historial a través de funciones de Supabase. Los
monitores pueden recuperar la última posición almacenada y recibir eventos en
tiempo real.

En Android, la aplicación Flutter puede usar servicio de ubicación en primer
plano con notificación persistente. El seguimiento está sujeto a permisos,
conectividad, configuración de ahorro de batería y restricciones del fabricante.
No se debe interpretar la ausencia de una actualización como prueba de que el
vehículo no se mueve.

### 8.4 Diagramas de los procesos operativos

#### Importación de planilla y recepción

```mermaid
sequenceDiagram
    actor Admin as Administrador
    participant Import as Módulo de carga web o Flutter
    participant DB as Supabase PostgreSQL
    actor Chofer as Chofer móvil
    participant App as Flutter / parada activa
    participant Monitor as Monitor web o móvil

    Admin->>Import: Selecciona archivo y fecha
    Import->>Import: Lee encabezados y valida filas
    Import->>Import: Conserva columnas originales y orden de sucursales
    Import->>DB: Publica manifiesto por carril, fecha y planilla
    DB-->>Import: Confirma resultado de carga
    App->>DB: Consulta contenedores del carril y fecha
    DB-->>App: Filas del manifiesto
    App->>App: Agrupa contenedores por planilla
    App->>Chofer: Muestra sucursales en orden de planilla
    Chofer->>App: Escanea o valida contenedor
    App->>DB: Actualiza estado de recepción
    Chofer->>App: Registra visita, firma y/o evidencia
    App->>DB: Guarda visita, firma y referencias a evidencia
    Monitor->>DB: Consulta progreso por carril y fecha
    DB-->>Monitor: Contenedores, visitas y firmas
```

#### Transmisión y visualización GPS

```mermaid
sequenceDiagram
    actor Chofer as Chofer
    participant App as Cliente móvil
    participant OS as Sistema operativo y GPS
    participant RPC as RPC de Supabase
    participant DB as PostgreSQL
    participant Canal as Broadcast privado del carril
    participant Monitor as Monitor autorizado

    Chofer->>App: Inicia seguimiento y selecciona carril
    App->>OS: Solicita permisos y posición
    OS-->>App: Permiso y coordenadas
    App->>RPC: iniciar_gps_local(carril, sesión)
    RPC->>DB: Valida usuario y reserva sesión del carril
    DB-->>RPC: Sesión activa o rechazo
    RPC-->>App: Resultado del inicio
    Monitor->>DB: Recupera última posición al conectarse
    DB-->>Monitor: Ubicación actual almacenada
    Monitor-->>Canal: Se suscribe al canal privado autorizado
    loop Mientras siga activo y haya ubicación disponible
        OS-->>App: Coordenadas, precisión y rumbo
        App->>RPC: registrar ubicación GPS autorizada
        RPC->>DB: Actualiza última posición y guarda historial
        RPC->>Canal: Publica ubicación del carril
        Canal-->>Monitor: Evento de nueva posición
        App->>RPC: latido_gps_local
        RPC->>DB: Renueva vigencia de la sesión
    end
    Chofer->>App: Detiene seguimiento
    App->>RPC: detener_gps_local
    RPC->>DB: Cierra sesión del carril
    RPC->>Canal: Publica estado detenido
```

## 9. Datos y persistencia

### 9.1 Entidades de distribución descritas en los SQL

| Entidad | Propósito |
|---|---|
| `sucursales_locales` | Sucursales, carril, estado, ubicación y orden configurado. |
| `asignacion_carriles` | Relaciona carriles con empresas de transporte. |
| `permisos_carriles_usuarios` | Habilita carriles por correo de chofer. |
| `manifiesto_contenedores_local` | Contenedores, sucursal, fecha, estado, planilla y datos originales de la fila. |
| `recepcion_firmas_sucursal` | Conformidad firmada y totales de recepción por sucursal y planilla. |
| `gps_local_sesiones` | Sesión activa por carril, chofer y última ubicación. |
| `rastreo_local_puntos` | Historial de puntos GPS, con fecha, posición y datos asociados. |

Los clientes muestran y guardan los nombres de sucursales de distribución con
el formato `TRAN. NOMBRE`. Al importar planillas se normalizan variantes del
prefijo para evitar duplicados; la columna original dentro de `datos_planilla`
se conserva como dato de auditoría. La guía
[`sucursales-prefijo-tran.sql`](../sucursales-prefijo-tran.sql) aplica la misma
normalización a los registros existentes.

Las operaciones también consultan `visitas_locales`, `perfiles_usuarios`,
`proveedores_transporte`, `guias` e `historial_guias`. Su esquema y políticas
completas no se definen todos en los scripts de distribución documentados aquí.

El siguiente modelo muestra asociaciones lógicas usadas por la aplicación. No
implica que cada línea corresponda a una clave foránea declarada en PostgreSQL;
parte de las relaciones se resuelven mediante carril, fecha, sucursal o correo.

```mermaid
flowchart LR
    subgraph catalogo["Configuración operativa"]
        suc["sucursales_locales<br/>id, nombre, carril, coordenadas, orden"]
        asign["asignacion_carriles<br/>carril, empresa"]
        permiso["permisos_carriles_usuarios<br/>correo, carril"]
    end

    subgraph jornada["Datos de jornada"]
        manifiesto["manifiesto_contenedores_local<br/>carril, fecha, sucursal,<br/>contenedor, planilla, estado"]
        visita["visitas_locales<br/>fecha, carril, sucursal,<br/>hora y evidencia"]
        firma["recepcion_firmas_sucursal<br/>carril, fecha, sucursal,<br/>planilla y firma"]
    end

    subgraph gps["Telemetría"]
        sesion["gps_local_sesiones<br/>una sesión vigente por carril"]
        puntos["rastreo_local_puntos<br/>historial de coordenadas"]
    end

    subgraph guias["Envíos"]
        guia["guias<br/>registro de envío"]
        historial["historial_guias<br/>trazabilidad de cambios"]
        perfil["perfiles_usuarios<br/>rol y datos de usuario"]
        proveedor["proveedores_transporte<br/>empresa y dominio"]
    end

    suc -. "organiza ruta por carril" .-> manifiesto
    asign -. "empresa asociada al carril" .-> suc
    permiso -. "autoriza correo y carril" .-> asign
    manifiesto -. "sucursal + carril + fecha" .-> visita
    manifiesto -. "sucursal + carril + fecha + planilla" .-> firma
    asign -. "carril transmitido" .-> sesion
    permiso -. "control de acceso a ubicación" .-> sesion
    sesion -. "sesión / carril" .-> puntos
    perfil -. "usuario autenticado y rol" .-> guia
    guia -. "registro de cambios" .-> historial
    proveedor -. "empresa transportista" .-> guia
```

### 9.2 Conservación de planillas

El manifiesto guarda las columnas de origen en `datos_planilla` (JSONB), además
de campos usados directamente por el sistema. Esto permite conservar información
adicional que no se muestra en todas las pantallas. La combinación de carril,
fecha, número de contenedor y número de planilla identifica registros
individuales según la restricción del script SQL.

### 9.3 Almacenamiento local

Los clientes usan almacenamiento local para preferencias y ciertos datos de
respaldo, por ejemplo sesión, caché de manifiestos o evidencia preparada para
sincronización. La base central de referencia es Supabase; la disponibilidad de
funciones con conectividad limitada depende del flujo concreto y no equivale a
una sincronización offline completa de toda la aplicación.

## 10. Seguridad, privacidad y tratamiento de ubicación

- Supabase Auth identifica a usuarios y sesiones.
- Las políticas RLS deben limitar lectura y escritura por rol y carril.
- Las funciones RPC de GPS validan permisos y administran inicio, latidos,
  detención y registro de posiciones.
- El repositorio web contiene configuración cliente pública de Supabase. Una
  clave `anon` no sustituye a políticas de seguridad y no debe confundirse con
  una clave `service_role`; esta última nunca debe incluirse en clientes.
- La aplicación Flutter carga `SUPABASE_URL` y `SUPABASE_ANON_KEY` desde `.env`.
  Ese archivo real no debe publicarse ni compartirse; use valores autorizados y
  manténgalo fuera del control de versiones cuando contenga configuración
  sensible.
- La ubicación GPS es dato sensible: debe informarse a los usuarios, limitarse
  a los fines operativos autorizados y protegerse con acceso, conservación y
  eliminación apropiados.
- No se deben incluir contraseñas, tokens, claves privadas ni datos personales
  reales en documentación académica, ejemplos, capturas o repositorios públicos.

Antes de habilitar una instancia, revisar que las políticas RLS coincidan con
los perfiles reales y que los dominios y carriles configurados correspondan a la
organización.

## 11. Tecnologías y dependencias

| Área | Tecnología identificada |
|---|---|
| Web | HTML5, CSS, JavaScript ES modules |
| Persistencia y autenticación | Supabase, PostgreSQL, Supabase Auth |
| Mapas web | Leaflet |
| Archivos web | SheetJS para hojas de cálculo, PDF.js para PDF, JsBarcode para códigos de barras |
| Gráficos web | Chart.js |
| Empaquetado web nativo | Node.js 22+, Vite 7 y Capacitor 8 |
| Aplicación Flutter | Flutter/Dart; el proyecto declara Dart SDK `^3.11.1` |
| Estado Flutter | Riverpod y GoRouter |
| GPS Flutter | Geolocator y mapas Flutter |
| Lectura de códigos | Mobile Scanner |
| Notificaciones | OneSignal y notificaciones locales |

Las versiones específicas se consultan en `mobile/package.json`,
`app_cedis_movil/pubspec.yaml` y sus respectivos archivos de bloqueo.

## 12. Instalación y ejecución

### 12.1 Web

1. Instalar Python 3 si no está disponible.
2. Desde la raíz de la aplicación web ejecutar:

   ```powershell
   python -m http.server 8080
   ```

3. Abrir `http://localhost:8080`.
4. Confirmar que el proyecto Supabase configurado sea el correcto y que el
   usuario de prueba tenga permisos. El acceso a CDN y Supabase requiere red.

### 12.2 Aplicación Flutter

Requiere Flutter compatible con el SDK declarado en `pubspec.yaml`, Android
Studio/SDK para Android y Xcode para compilar iOS.

1. Crear localmente el archivo `.env` con valores autorizados:

   ```dotenv
   SUPABASE_URL=<URL del proyecto autorizado>
   SUPABASE_ANON_KEY=<clave anon autorizada>
   ```

2. No publicar los valores reales ni incluir credenciales de servidor.
3. Desde `app_cedis_movil/` ejecutar:

   ```powershell
   flutter pub get
   flutter run
   ```

4. Para generar APK de depuración:

   ```powershell
   flutter build apk --debug
   ```

### 12.3 Empaquetado Capacitor

Requiere Node.js 22 o superior. Desde `mobile/`:

```powershell
npm install
npm run cap:sync
npx cap open android
```

Para iOS se requiere macOS y Xcode:

```sh
npm run cap:sync
npx cap open ios
```

La guía específica está en [`mobile/README.md`](../mobile/README.md). Este flujo
genera activos en `mobile/www`; no sustituye ni compila la aplicación Flutter.

## 13. Configuración de base de datos

Los scripts locales disponibles describen las tablas y políticas para
distribución. Revisar los comentarios iniciales de cada archivo y su orden de
dependencia antes de ejecutarlos en Supabase:

1. [`distribucion-local-historial.sql`](../distribucion-local-historial.sql):
   orden de sucursales e historial GPS.
2. [`distribucion-local-seguridad.sql`](../distribucion-local-seguridad.sql):
   roles auxiliares, permisos por carril y RLS; sus comentarios indican que se
   ejecuta después del script de historial.
3. [`distribucion-local-manifiestos.sql`](../distribucion-local-manifiestos.sql):
   manifiestos, firmas y reglas para la jornada.
4. [`distribucion-local-gps-sesiones.sql`](../distribucion-local-gps-sesiones.sql):
   sesiones GPS, latidos e inicio/detención.
5. [`distribucion-local-gps-live.sql`](../distribucion-local-gps-live.sql):
   ubicación actual, historial idempotente y broadcast; requiere seguridad y
   sesiones GPS.
6. [`sucursales-prefijo-tran.sql`](../sucursales-prefijo-tran.sql):
   antepone `TRAN.` a los nombres de sucursales existentes y a sus referencias
   de manifiestos, firmas y visitas. Es idempotente; detiene la ejecución si
   encuentra firmas duplicadas que requerirían revisión manual. Requiere el
   script de manifiestos y privilegios de propietario en la base de datos.

Los scripts esperan que otras tablas y funciones base, como perfiles,
sucursales, asignaciones y proveedores, ya existan. La documentación de este
repositorio no reemplaza una migración completa ni un respaldo. Probar primero
en un proyecto de desarrollo y verificar RLS, permisos y datos antes de aplicar
cambios en producción.

## 14. Validación y pruebas

### Flutter

Desde `app_cedis_movil/`:

```powershell
flutter test
flutter analyze
```

Las pruebas existentes incluyen normalización de carriles y orden de
contenedores por planilla. El análisis estático puede reportar advertencias
preexistentes; deben revisarse por separado de los resultados de pruebas.

### Web

El directorio `_test/` contiene un harness HTML y mocks de Supabase para pruebas
manuales de interfaz y flujos. Servir desde la raíz web y abrir:

```text
http://localhost:8080/_test/harness.html
```

El harness no reemplaza pruebas de integración con un proyecto Supabase de
prueba ni una validación de seguridad de RLS.

### Dispositivos

Probar permisos GPS, escaneo, cámara, notificaciones, reinicio de sesión y
comportamiento al bloquear la pantalla en dispositivos reales. Las simulaciones
de navegador no verifican restricciones de batería o servicios en segundo plano
del sistema operativo.

## 15. Limitaciones y consideraciones de mantenimiento

1. La aplicación depende de Supabase y de servicios externos cargados por CDN;
   una interrupción de red puede impedir funciones centrales.
2. La estructura de datos de guías y perfiles no está documentada completamente
   por los SQL presentes en este repositorio; mantener un inventario de
   migraciones de backend asociado al despliegue.
3. La disponibilidad GPS en segundo plano depende del dispositivo y de la
   autorización del usuario.
4. La aplicación web y los dos clientes móviles deben mantenerse sincronizados
   en reglas de negocio, permisos y versiones de esquema.
5. Antes de publicar, probar roles distintos (administración, chofer local y
   transportista), carriles asignados/no asignados, jornadas con más de una
   planilla, errores de red y datos históricos.
6. Cambios en archivos estáticos pueden requerir renovar la versión de caché del
   service worker web; el proceso Vite de Capacitor genera su propia caché para
   el empaquetado.

## 16. Glosario

| Término | Definición |
|---|---|
| CEDIS | Centro de Distribución desde el cual se gestionan los envíos. |
| Guía | Registro que identifica y describe un envío o traslado. |
| Manifiesto / planilla | Archivo de despacho con filas de contenedores y sucursales. |
| Contenedor | Unidad o bulto controlado durante la recepción en una sucursal. |
| Sucursal | Destino de distribución identificado en la planilla. |
| Carril / puerta | Agrupación operativa de ruta; los alias PUERTA y CARRIL se normalizan. |
| RLS | Seguridad a nivel de fila de PostgreSQL, aplicada por Supabase. |
| RPC | Función de base de datos invocada por el cliente mediante Supabase. |
| Realtime | Mecanismo de eventos para reflejar actualizaciones sin consulta manual constante. |
| Capacitor | Herramienta que empaqueta una aplicación web para ejecutarla como app móvil nativa. |

## 17. Referencias internas

- Código web: [`scripts/`](../scripts/)
- SQL de distribución: archivos `distribucion-local-*.sql` en la raíz.
- Aplicación Flutter: [`app_cedis_movil/`](../../../app_cedis_movil/)
- Pruebas Flutter: [`app_cedis_movil/test/`](../../../app_cedis_movil/test/)
- Empaquetado Capacitor: [`mobile/`](../mobile/)
- Pruebas manuales web: [`_test/`](../_test/)

