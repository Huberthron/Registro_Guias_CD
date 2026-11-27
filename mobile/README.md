# Aplicación móvil

La aplicación web y su despliegue actual en Vercel permanecen sin cambios. Esta carpeta contiene una compilación independiente con Capacitor para Android e iOS.

## Requisitos

- Node.js 22 o superior.
- Android: Android Studio y Android SDK.
- iOS: macOS, Xcode y CocoaPods.

## Preparación

Desde esta carpeta:

```sh
npm install
npm run cap:add:android
npm run cap:add:ios
```

Los comandos para agregar plataforma son independientes: iOS solo se puede generar y compilar en macOS. Después de editar el código web:

```sh
npm run cap:sync
npx cap open android
```

En macOS, use `npx cap open ios`. La compilación genera sus archivos en `mobile/www`; no cambia la carpeta publicada en Vercel.

El GPS nativo muestra una notificación persistente en Android y solicita permiso para ubicación y notificaciones. En iOS requiere permiso de ubicación permanente. Android usa `CapacitorHttp` al enviar coordenadas con la app en segundo plano, evitando el límite de solicitudes HTTP del WebView.

El sistema operativo puede limitar o detener la ubicación si se revocan permisos, se fuerza el cierre de la app o se aplican restricciones de batería. Es necesario probar el comportamiento final en dispositivos reales; no se garantiza seguimiento tras un cierre forzado.
