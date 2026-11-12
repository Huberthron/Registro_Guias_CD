// ==========================================
// CONFIGURACIÓN DE SUPABASE Y PDF.JS
// ==========================================
const supabaseUrl = 'https://zpqsrjitwmbcsqxzypia.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwcXNyaml0d21iY3NxeHp5cGlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0MzkwMTUsImV4cCI6MjA5OTAxNTAxNX0.M4PUDceJf1rztNkLk8Yx_Mt1XmkWLo-B0Z7eAkmgYL4';
export const supabaseClient = window.supabase.createClient(supabaseUrl, supabaseKey);

if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

export const appState = {
    listaDeGuias: [],
    listaAuditoria: [],
    userSession: null,
    perfilUsuario: null,
    modoVistaMisEnvios: localStorage.getItem('vista_mis_envios') || 'tabla',
    mostrarPanelTelemetria: localStorage.getItem('pin_telemetria') !== 'false',
    guiaActualDetalleId: null,
    nuevoAvatarFile: null,
    misEnviosFilters: {
        search: '',
        quickEstado: 'Todos',
        quickVia: 'Todos',
        avanzados: {
            origen: '',
            destino: '',
            transporte: '',
            estado: '',
            fechaInicio: '',
            fechaFin: ''
        }
    },
    currentPageMisEnvios: 1,
    itemsPerPageMisEnvios: 10,
    currentPageHistorico: 1,
    itemsPerPageHistorico: 10,
    entregasArray: [],
    traspasosArray: [],
    idsGuiasGpsSeleccionadas: [],
    alertasDeRetrasoMostradas: false,
    appInicializada: false,
    inactivityTimer: null
};

// ==========================================
// CONTROL DE INACTIVIDAD (15 MINUTOS)
// ==========================================
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutos

export function resetInactivityTimer() {
    if (!appState.userSession) return;
    if (appState.inactivityTimer) clearTimeout(appState.inactivityTimer);
    appState.inactivityTimer = setTimeout(async () => {
        if (appState.userSession) {
            await supabaseClient.auth.signOut();
            window.App.handleSession(null);
            alert('⚠️ Sesión cerrada por inactividad (15 minutos).');
        }
    }, INACTIVITY_TIMEOUT_MS);
}

['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach(evt => {
    window.addEventListener(evt, resetInactivityTimer, { passive: true });
});

// ==========================================
// UTILIDADES DE USUARIO Y TRANSPORTE (RLS)
// ==========================================
export function esUsuarioAdmin() {
    return appState.perfilUsuario && (appState.perfilUsuario.rol || '').toLowerCase().includes('admin');
}

export function esUsuarioTransportista() {
    return appState.perfilUsuario && (appState.perfilUsuario.rol || '').toLowerCase() === 'transportista';
}

// Empresas de distribución local: solo acceden a "Distribución Local" y a sus propios carriles
export const EMPRESA_POR_DOMINIO_LOCAL = {
    'deltax.com.bo': 'DELTA X',
    'jyn.com.bo': 'J & N'
};

export function getDominioUsuario() {
    const email = appState.userSession?.user?.email || appState.perfilUsuario?.email || '';
    return (email.split('@')[1] || '').trim().toLowerCase();
}

export function esUsuarioDistribucionLocal() {
    return !esUsuarioAdmin() && Object.prototype.hasOwnProperty.call(EMPRESA_POR_DOMINIO_LOCAL, getDominioUsuario());
}

// Empresas de distribución regional: solo acceden a la sección "Distribución Regional"
export const DOMINIOS_DISTRIBUCION_REGIONAL = ['bc-plus.com', 'moxbor.com', 'thunupaxpress.com', 'kollaplus.com'];

export function esUsuarioDistribucionRegional() {
    return !esUsuarioAdmin() && DOMINIOS_DISTRIBUCION_REGIONAL.includes(getDominioUsuario());
}

export function getDisplayDestino(guia) {
    if (guia.localidad && guia.localidad.trim() !== '' && guia.localidad !== '-') return guia.localidad;
    if (guia.empresa_nombre && guia.empresa_nombre.trim() !== '' && guia.empresa_nombre !== '-') return guia.empresa_nombre;
    return 'N/A';
}

// ==========================================
// AUTENTICACIÓN Y SESIÓN
// ==========================================
