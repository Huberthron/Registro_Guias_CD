import { cargarDatosDashboard, marcarTodosFiltro } from './dashboard.js';
import {
    cambiarCapaMapa,
    capturarCoordenadasEnFormulario,
    centrarMapaEnRutaCompleta,
    centrarMapaEnVehiculo,
    configurarCoordenadasGuiaActual,
    detenerTransmisionGPS
} from './gps-tracking.js';
import { abrirModalSeleccionGps } from './profile-settings.js';

// Conecta las acciones declaradas en el HTML con la lógica de la aplicación.
document.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;

    switch (button.dataset.action) {
        case 'dashboard-refresh':
            cargarDatosDashboard();
            break;
        case 'dashboard-select-all':
            marcarTodosFiltro(button.dataset.filterList, button.dataset.checked === 'true');
            break;
        case 'map-layer':
            cambiarCapaMapa(button.dataset.mapLayer);
            break;
        case 'map-center-route':
            centrarMapaEnRutaCompleta();
            break;
        case 'map-center-vehicle':
            centrarMapaEnVehiculo();
            break;
        case 'map-configure-coordinates':
            configurarCoordenadasGuiaActual();
            break;
        case 'gps-start':
            abrirModalSeleccionGps();
            break;
        case 'gps-stop':
            detenerTransmisionGPS();
            break;
        case 'form-capture-coordinates':
            capturarCoordenadasEnFormulario();
            break;
    }
});
