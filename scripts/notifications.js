import { appState } from './app-state.js';

// Permisos, notificaciones push y alertas de retraso de guías.
export function solicitarPermisoNotificaciones() {
    if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
        Notification.requestPermission();
    }
}

export function mostrarNotificacion(titulo, cuerpo) {
    if (appState.perfilUsuario && appState.perfilUsuario.push_notifications_enabled === false) return;
    if ("Notification" in window && Notification.permission === "granted") {
        navigator.serviceWorker.ready.then(registration => {
            registration.showNotification(titulo, {
                body: cuerpo,
                icon: 'logo chavez 3.png',
                badge: 'logo chavez 3.png',
                vibrate: [200, 100, 200]
            });
        });
    }
}

export function verificarRetrasos(guias) {
    if (appState.perfilUsuario && appState.perfilUsuario.push_notifications_enabled === false) return;
    const umbralDias = appState.perfilUsuario?.guide_delay_threshold_days || 5;
    const hoy = new Date();
    let cantidadRetrasadas = 0;

    guias.forEach(guia => {
        const estadoGuia = (guia.estado || '').toLowerCase();
        if (estadoGuia !== 'completado' && estadoGuia !== 'eliminado') {
            const fechaRegistro = new Date(guia.fecha_registro);
            const diferenciaDias = Math.floor((hoy - fechaRegistro) / (1000 * 60 * 60 * 24));
            if (diferenciaDias >= umbralDias) cantidadRetrasadas++;
        }
    });

    if (cantidadRetrasadas > 0) {
        mostrarNotificacion(
            '⚠️ Alerta Logística CEDIS',
            `Tienes ${cantidadRetrasadas} guía(s) con ${umbralDias} o más días en estado "En Camino".`
        );
    }
}
