# Sistema de Envíos CEDIS — Farmacias Chávez

Plataforma para gestionar guías de envío y apoyar la distribución de productos
desde el CEDIS. Incluye una aplicación web, un empaquetado móvil de esa web con
Capacitor y una aplicación móvil nativa independiente desarrollada con Flutter.
Las aplicaciones comparten servicios de Supabase.

## Documentación

- [Documentación técnica y académica](docs/DOCUMENTACION_GENERAL.md): propósito,
  alcance, componentes, procesos, datos, seguridad, instalación y validación.
- [Empaquetado web para Android/iOS con Capacitor](mobile/README.md).
- [Aplicación nativa Flutter](../../app_cedis_movil/README.md).

## Inicio rápido: aplicación web

La aplicación web es estática y utiliza módulos JavaScript nativos. Para servirla
localmente desde esta carpeta:

```powershell
python -m http.server 8080
```

Abrir `http://localhost:8080` en el navegador. El acceso a las funciones de datos
requiere conectividad y una configuración válida de Supabase; la aplicación web
no incluye un servidor de aplicación propio.

El proyecto usa dependencias web cargadas desde CDN; el navegador necesita
conexión a Internet para descargarlas.

## Componentes

| Componente | Tecnología | Ubicación |
|---|---|---|
| Aplicación web | HTML, CSS, JavaScript ES modules | Esta carpeta |
| Empaquetado móvil web | Vite y Capacitor | [`mobile/`](mobile/) |
| Aplicación móvil nativa | Flutter y Dart | [`../../app_cedis_movil/`](../../app_cedis_movil/) |
| Backend y datos compartidos | Supabase Auth, PostgreSQL, Storage y Realtime | Proyecto remoto |

Para instrucciones completas, consultar la [documentación general](docs/DOCUMENTACION_GENERAL.md).
