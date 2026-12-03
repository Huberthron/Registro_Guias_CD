import { appState, esUsuarioAdmin, esUsuarioDistribucionLocal, esUsuarioDistribucionRegional, esUsuarioTransportista, getDominioUsuario, EMPRESA_POR_DOMINIO_LOCAL, resetInactivityTimer, supabaseClient } from './app-state.js';
import { getTransporteNameByEmail } from './transports.js';
import { calcularRumbo, colocarCamion, crearCapaTiles, crearIconoSucursal, crearRastro } from './dl-mapa.js';
import {
    cargarManifiestosRuta,
    alternarExclusionSucursalPlanilla,
    coincideSucursal,
    formatearNombreSucursal,
    obtenerOrdenSucursalesPlanilla,
    obtenerResumenSucursal,
    obtenerSucursalesConRegistros,
    renderDetalleSucursal
} from './manifiestos.js';
import { etiquetaCarril, normalizarCarril, variantesCarril } from './carriles.js';

// =========================================================================
// DISTRIBUCIÓN LOCAL: carriles, sucursales y rastreo GPS de la ruta diaria
// Tablas: asignacion_carriles (carril -> empresa) y sucursales_locales
// =========================================================================
const CANAL_GPS = 'gps-local-broadcast';
const EVENTO_GPS = 'ubicacion-local';
const RADIO_VISITA_M = 80;
const INTERVALO_ENVIO_MS = 5000;
const DISTANCIA_MINIMA_ENVIO_M = 15;
const SENAL_VIVA_MS = 20 * 1000;
const SENAL_RETRASADA_MS = 60 * 1000;
const MAX_PUNTOS_RASTRO = 4000;
const INTERVALO_DB_MS = 10 * 1000;
const INTERVALO_HISTORIAL_MS = 30 * 1000;
const INTERVALO_FLUSH_MS = 5 * 1000;
const INTERVALO_LATIDO_MS = 30 * 1000;
const SESION_VIGENTE_MS = 90 * 1000;
const MAX_PUNTOS_PENDIENTES = 5000;
const CLAVE_BUFFER_GPS = 'dl_gps_buffer_v1';
// Centro de Distribución (CEDIS Santa Cruz): mismo punto de origen del panel de Distribución Regional
const CENTRO_DISTRIBUCION = [-17.535563, -63.121063];
const EMPRESAS_BASE = ['Thunuppa Xpress', 'BC Plus', 'Moxbor (Osyuaa)', 'Kolla Plus'];

const dl = {
    mapa: null,
    capaTiles: null,
    modoCapa: 'nocturno',
    grupoSucursales: null,
    lineaRastro: null,
    markerCamion: null,
    rumbos: {},
    sucursales: [],
    asignaciones: {},
    sesiones: {},
    sesionesDisponibles: true,
    permisos: [],
    perfilesLocales: [],
    perfilesError: '',
    emailsExtra: [],
    empresas: [],
    carril: normalizarCarril(localStorage.getItem('dl_carril_sel') || ''),
    fecha: hoy(),
    rastros: {},
    visitadas: {},
    hist: { rastro: [], visitadas: new Set() },
    bufferDb: [],
    ultimoDb: 0,
    ultimoHistorial: 0,
    guardandoDb: false,
    avisoDbMostrado: false,
    avisoBufferMostrado: false,
    lineaPlan: null,
    ultimaPos: {},
    watchId: null,
    nativeWatchId: null,
    nativeGpsPlugin: null,
    iniciando: false,
    latidoId: null,
    wakeLock: null,
    carrilTransmitiendo: null,
    ultimoEnvio: 0,
    ultimoGuardado: 0,
    gpsSyncStatus: '',
    canalesGps: new Map(),
    canalesGpsListos: new Map(),
    ultimosBroadcast: {},
    canalDatos: null,
    inicializado: false,
    vistaAjustada: false,
    editandoId: null,
    seleccionandoEnMapa: false,
    marcadorSeleccion: null,
    sucursalesExpandidas: new Set(),
    seccionActiva: 'progreso'
};

// ---------- Utilidades ----------
const $ = id => document.getElementById(id);

function esc(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hoy() {
    return new Date().toLocaleDateString('en-CA');
}

function normalizar(texto) {
    return String(texto || '').trim().toLowerCase();
}

function distanciaMetros(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatearDistancia(m) {
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

function tiempoRelativo(ts) {
    if (!ts) return 'Sin señal';
    const seg = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (seg < 60) return `hace ${seg} s`;
    if (seg < 3600) return `hace ${Math.round(seg / 60)} min`;
    return `hace ${Math.round(seg / 3600)} h`;
}

function parsearCoordenadas(texto) {
    const t = String(texto || '').trim();
    const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
        || t.match(/@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/)
        || t.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
}

// ---------- Permisos ----------
function esGestor() {
    return esUsuarioAdmin();
}

function miEmpresa() {
    const email = appState.userSession?.user?.email;
    return getTransporteNameByEmail(email)
        || appState.perfilUsuario?.proveedores_transporte?.nombre_empresa
        || EMPRESA_POR_DOMINIO_LOCAL[getDominioUsuario()]
        || '';
}

// Ignora mayúsculas, espacios y símbolos: "J & N" == "J&N"
function claveEmpresa(texto) {
    return String(texto || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function agruparAsignaciones(filas) {
    const grupos = new Map();
    (filas || []).forEach(fila => {
        const carril = normalizarCarril(fila.carril);
        if (!carril) return;
        const grupo = grupos.get(carril) || { aliases: new Set(), fila: null };
        grupo.aliases.add(String(fila.carril).trim());
        const anterior = grupo.fila;
        const fechaFila = Date.parse(fila.ultima_actualizacion || '') || 0;
        const fechaAnterior = Date.parse(anterior?.ultima_actualizacion || '') || 0;
        const filaCanonica = String(fila.carril).trim().toUpperCase() === etiquetaCarril(carril);
        const anteriorCanonica = String(anterior?.carril || '').trim().toUpperCase() === etiquetaCarril(carril);
        if (!anterior || fechaFila > fechaAnterior ||
            (fechaFila === fechaAnterior && filaCanonica && !anteriorCanonica)) {
            grupo.fila = fila;
        }
        grupos.set(carril, grupo);
    });

    return Object.fromEntries([...grupos].map(([carril, grupo]) => [
        carril,
        { ...grupo.fila, carril, aliasCarriles: [...grupo.aliases] }
    ]));
}

function agruparSesiones(filas) {
    const grupos = {};
    (filas || []).forEach(fila => {
        const carril = normalizarCarril(fila.carril);
        if (!carril) return;
        const anterior = grupos[carril];
        const fechaFila = Date.parse(fila.ultimo_latido || fila.iniciado_at || '') || 0;
        const fechaAnterior = Date.parse(anterior?.ultimo_latido || anterior?.iniciado_at || '') || 0;
        if (!anterior || (fila.activo && !anterior.activo) ||
            (Boolean(fila.activo) === Boolean(anterior.activo) && fechaFila > fechaAnterior)) {
            grupos[carril] = { ...fila, carril, carrilOriginal: fila.carril };
        }
    });
    return grupos;
}

// Los transportistas y las empresas de distribución local solo operan y ven sus propios carriles
function usuarioLimitadoAsusCarriles() {
    return !esUsuarioAdmin() && (esUsuarioTransportista() || esUsuarioDistribucionLocal());
}

function emailActual() {
    return (appState.userSession?.user?.email || '').trim().toLowerCase();
}

function carrilEsDeMiEmpresa(carril) {
    const asignada = claveEmpresa(dl.asignaciones[carril]?.empresa_transporte);
    return Boolean(asignada) && asignada === claveEmpresa(miEmpresa());
}

// Un chofer de distribución local solo ve los carriles de su empresa que un Admin le habilitó
function carrilEsMio(carril) {
    if (!carrilEsDeMiEmpresa(carril)) return false;
    if (!esUsuarioDistribucionLocal()) return true;
    return dl.permisos.some(p => p.carril === carril && String(p.email).toLowerCase() === emailActual());
}

function puedeTransmitir(carril) {
    if (!carril) return false;
    if (esUsuarioAdmin()) return true;
    return usuarioLimitadoAsusCarriles() && carrilEsMio(carril);
}

function carrilesVisibles() {
    const todos = new Set([
        ...dl.sucursales.map(s => normalizarCarril(s.carril)),
        ...Object.keys(dl.asignaciones).map(normalizarCarril),
        ...Object.keys(dl.sesiones).map(normalizarCarril)
    ].filter(Boolean));
    if (esUsuarioAdmin()) {
        for (let numero = 1; numero <= 4; numero++) todos.add(normalizarCarril(`CARRIL ${numero}`));
    }
    let lista = [...todos];
    if (usuarioLimitadoAsusCarriles()) lista = lista.filter(carrilEsMio);
    return lista.sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
}

function sucursalesDelCarril(carril) {
    return dl.sucursales
        .filter(s => s.carril === carril)
        .filter(s => esGestor() || normalizar(s.estado) === 'activo')
        .sort((a, b) => (a.orden ?? Infinity) - (b.orden ?? Infinity) || a.id - b.id);
}

function sucursalesEnOrdenDePlanilla(carril) {
    const sucursales = sucursalesDelCarril(carril);
    const ordenPlanilla = obtenerOrdenSucursalesPlanilla();
    if (!ordenPlanilla.length) return sucursales;

    const usadas = new Set();
    const ordenadas = [];
    ordenPlanilla.forEach(nombre => {
        const sucursal = sucursales.find(item =>
            !usadas.has(String(item.id)) && coincideSucursal(item.nombre, nombre)
        );
        if (sucursal) {
            usadas.add(String(sucursal.id));
            ordenadas.push(sucursal);
        }
    });
    return [...ordenadas, ...sucursales.filter(s => !usadas.has(String(s.id)))];
}

function coordenadasValidas(latitud, longitud) {
    const lat = Number(latitud);
    const lng = Number(longitud);
    return Number.isFinite(lat) && Number.isFinite(lng)
        && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        && (lat !== 0 || lng !== 0);
}

function esHoy() {
    return dl.fecha === hoy();
}

function rastroActual() {
    return esHoy() ? (dl.rastros[dl.carril] || []) : dl.hist.rastro;
}

function visitadasActuales() {
    return esHoy() ? (dl.visitadas[dl.carril] || new Set()) : dl.hist.visitadas;
}

function calcularVisitadas(carril, puntos) {
    const visitadas = new Set();
    const activas = dl.sucursales.filter(s => s.carril === carril && normalizar(s.estado) === 'activo');
    puntos.forEach(([lat, lng]) => {
        activas.forEach(s => {
            if (!visitadas.has(s.id) && distanciaMetros(lat, lng, Number(s.latitud), Number(s.longitud)) <= RADIO_VISITA_M) visitadas.add(s.id);
        });
    });
    return visitadas;
}

// ---------- Historial en base de datos ----------
async function descargarPuntos(carril, fecha) {
    const puntos = [];
    for (let desde = 0; ; desde += 1000) {
        const { data, error } = await supabaseClient
            .from('rastreo_local_puntos')
            .select('latitud, longitud')
            .in('carril', variantesCarril(carril))
            .eq('fecha', fecha)
            .order('registrado_at', { ascending: true })
            .range(desde, desde + 999);
        if (error) {
            console.warn('Historial de rastreo no disponible:', error.message);
            return null;
        }
        puntos.push(...data.map(p => [Number(p.latitud), Number(p.longitud)]));
        if (data.length < 1000) break;
    }
    return puntos;
}

// Recupera el rastro de hoy de cualquier carril (lo usa también el monitor en vivo)
async function cargarRastroHoy(carril) {
    if (!carril) return;
    const puntos = await descargarPuntos(carril, hoy());
    if (!puntos) return;
    cargarEstadoDelDia(carril);
    const puntosPendientes = dl.bufferDb
        .filter(punto => normalizarCarril(punto.carril) === carril && punto.fecha === hoy())
        .map(punto => [Number(punto.latitud), Number(punto.longitud)]);
    const puntosActuales = [...puntos, ...puntosPendientes].slice(-MAX_PUNTOS_RASTRO);
    dl.rastros[carril] = puntosActuales;
    dl.visitadas[carril] = calcularVisitadas(carril, puntosActuales);
    guardarEstadoDelDia(carril, true);
    notificarCambios();
}

function nuevoIdPuntoGps() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

function cargarBufferGps() {
    try {
        const pendiente = JSON.parse(localStorage.getItem(CLAVE_BUFFER_GPS) || '[]');
        dl.bufferDb = Array.isArray(pendiente)
            ? pendiente.filter(p => p?.punto_id && p.carril && p.sesion_id && p.usuario && p.registrado_at).slice(-MAX_PUNTOS_PENDIENTES)
            : [];
    } catch (error) {
        console.warn('No se pudo recuperar el buffer local de GPS:', error);
        dl.bufferDb = [];
    }
}

function persistirBufferGps() {
    try {
        localStorage.setItem(CLAVE_BUFFER_GPS, JSON.stringify(dl.bufferDb));
        return true;
    } catch (error) {
        console.warn('No se pudo persistir el buffer local de GPS:', error);
        dl.gpsSyncStatus = 'No se pudo guardar la cola GPS localmente.';
        if (!dl.avisoBufferMostrado) {
            dl.avisoBufferMostrado = true;
            alert('No hay espacio disponible para guardar más ubicaciones sin conexión. Restablece Internet para sincronizar la ruta.');
        }
        return false;
    }
}

async function rpcGps(nombre, argumentos) {
    if (!window.Capacitor?.isNativePlatform?.() || document.visibilityState !== 'hidden') {
        return supabaseClient.rpc(nombre, argumentos);
    }

    const [{ CapacitorHttp }, { data, error }] = await Promise.all([
        import('@capacitor/core'),
        supabaseClient.auth.getSession()
    ]);
    if (error) throw new Error(`No se pudo validar la sesión para enviar GPS: ${error.message}`);
    if (!data.session?.access_token) throw new Error('La sesión expiró; inicia sesión nuevamente para sincronizar el GPS.');

    const respuesta = await CapacitorHttp.post({
        url: `${supabaseClient.supabaseUrl}/rest/v1/rpc/${encodeURIComponent(nombre)}`,
        headers: {
            apikey: supabaseClient.supabaseKey,
            Authorization: `Bearer ${data.session.access_token}`,
            'Content-Type': 'application/json'
        },
        data: argumentos,
        connectTimeout: 10000,
        readTimeout: 20000
    });
    if (respuesta.status < 200 || respuesta.status >= 300) {
        const detalle = typeof respuesta.data === 'object'
            ? respuesta.data?.message || respuesta.data?.error || ''
            : String(respuesta.data || '');
        return { data: null, error: { message: `HTTP ${respuesta.status}: ${detalle || 'falló la solicitud GPS'}` } };
    }
    return { data: respuesta.data, error: null };
}

async function cargarHistorial() {
    const carril = dl.carril;
    const fecha = dl.fecha;
    if (!carril) return;

    if (esHoy()) {
        await cargarRastroHoy(carril);
    } else {
        const puntos = await descargarPuntos(carril, fecha);
        if (!puntos || carril !== dl.carril || fecha !== dl.fecha) return;
        dl.hist = { rastro: puntos, visitadas: calcularVisitadas(carril, puntos) };
    }
    if (carril !== dl.carril || fecha !== dl.fecha) return;

    renderMarcadoresSucursales();
    renderRastroYCamion();
    renderListaSucursales();
    renderTelemetria();
}

async function guardarLoteHistorial() {
    if (dl.guardandoDb || dl.bufferDb.length === 0 || !navigator.onLine) return;
    dl.guardandoDb = true;
    try {
        const primero = dl.bufferDb[0];
        const lote = dl.bufferDb
            .filter(p => p.carril === primero.carril && p.sesion_id === primero.sesion_id && p.usuario === primero.usuario)
            .slice(0, 50);
        const { data, error } = await rpcGps('registrar_ubicacion_gps_local', {
            p_carril: primero.carril,
            p_sesion: primero.sesion_id,
            p_puntos: lote
        });
        if (error) {
            dl.gpsSyncStatus = 'Sincronización GPS pendiente: ' + error.message;
            console.warn('No se pudo sincronizar el buffer GPS:', error.message);
            return;
        }
        if (!data?.ok) {
            dl.gpsSyncStatus = `Sincronización GPS rechazada: ${data?.motivo || 'respuesta inválida'}`;
            console.warn(dl.gpsSyncStatus);
            if (!dl.avisoDbMostrado) {
                dl.avisoDbMostrado = true;
                alert(`${dl.gpsSyncStatus}. Las ubicaciones permanecen guardadas en este dispositivo.`);
            }
            return;
        }
        const ids = new Set(lote.map(p => p.punto_id));
        dl.bufferDb = dl.bufferDb.filter(p => !ids.has(p.punto_id));
        persistirBufferGps();
        dl.gpsSyncStatus = dl.bufferDb.length ? `${dl.bufferDb.length} ubicaciones pendientes de sincronizar` : '';
        renderTelemetria();
        if (dl.bufferDb.length) setTimeout(guardarLoteHistorial, 500);
    } catch (error) {
        dl.gpsSyncStatus = 'Sincronización GPS pendiente: ' + (error.message || error);
        console.warn('Error sincronizando el buffer GPS:', error);
    } finally {
        dl.guardandoDb = false;
    }
}

// ---------- Datos ----------
async function cargarDatos() {
    const [suc, asig, prov, perm, ses] = await Promise.all([
        supabaseClient.from('sucursales_locales').select('id, nombre, carril, latitud, longitud, estado, orden').order('carril').order('id', { ascending: true }),
        supabaseClient.from('asignacion_carriles').select('carril, empresa_transporte'),
        supabaseClient.from('proveedores_transporte').select('nombre_empresa, estado'),
        esUsuarioAdmin()
            ? supabaseClient.from('permisos_carriles_usuarios').select('email, carril')
            : supabaseClient.from('permisos_carriles_usuarios').select('email, carril').eq('email', emailActual()),
        supabaseClient.from('gps_local_sesiones').select('carril, activo, sesion_id, usuario, chofer, ayudante, empresa, iniciado_at, ultimo_latido, detenido_por, detenido_at, latitud, longitud, velocidad_kmh, rumbo, precision_m, ubicacion_at, ubicacion_sesion_id'),
        esUsuarioAdmin() ? cargarPerfilesLocales() : null
    ]);

    if (suc.error || asig.error) {
        const msg = (suc.error || asig.error).message;
        console.warn('Distribución local:', msg);
        alert('No se pudieron cargar los datos de Distribución Local: ' + msg + '\n\nRevisa que las tablas tengan políticas RLS de lectura para usuarios autenticados.');
        return;
    }
    if (perm.error) console.warn('Permisos de carriles no disponibles (¿falta ejecutar el script SQL de seguridad?):', perm.error.message);
    dl.sesionesDisponibles = !ses.error;
    if (ses.error) console.warn('Sesiones GPS no disponibles (¿falta ejecutar distribucion-local-gps-sesiones.sql?):', ses.error.message);

    dl.sucursales = (suc.data || []).map(sucursal => ({
        ...sucursal,
        nombre: formatearNombreSucursal(sucursal.nombre),
        carril: normalizarCarril(sucursal.carril)
    }));
    dl.asignaciones = agruparAsignaciones(asig.data || []);
    dl.permisos = (perm.data || []).map(permiso => ({
        ...permiso,
        carril: normalizarCarril(permiso.carril),
        carrilOriginal: permiso.carril
    }));
    dl.sesiones = agruparSesiones(ses.data || []);
    Object.values(dl.sesiones).forEach(hidratarPosicionSesion);
    sincronizarCanalesGps();
    const activas = (prov.data || []).filter(p => normalizar(p.estado) === 'activo').map(p => p.nombre_empresa);
    dl.empresas = [...new Set([...EMPRESAS_BASE, ...activas])];

    renderSelectorCarril();
    const primeraCarga = !dl.vistaAjustada;
    dl.vistaAjustada = true;
    seleccionarCarril(dl.carril, primeraCarga);
    renderPanelAsignacion();
    notificarCambios();
}

// Lista todas las cuentas de empresas locales (función SQL del Admin); si no existe, usa perfiles_usuarios
async function cargarPerfilesLocales() {
    const rpc = await supabaseClient.rpc('usuarios_distribucion_local');
    if (!rpc.error) {
        dl.perfilesError = '';
        dl.perfilesLocales = (rpc.data || []).map(u => ({ email: u.email, nombre_completo: u.nombre }));
        return;
    }
    const { data, error } = await supabaseClient.from('perfiles_usuarios').select('email, nombre_completo');
    dl.perfilesError = error ? error.message : 'ejecuta la sección 6 del script SQL para listar todas las cuentas';
    dl.perfilesLocales = error ? [] : (data || []).filter(p => p.email && EMPRESA_POR_DOMINIO_LOCAL[p.email.split('@')[1]?.toLowerCase()]);
}

// ---------- Persistencia local del día ----------
function claveRastro(carril) { return `dl_rastro_${hoy()}_${carril}`; }
function claveVisitas(carril) { return `dl_visitas_${hoy()}_${carril}`; }

function limpiarDatosAntiguos() {
    const prefijoHoy = `_${hoy()}_`;
    Object.keys(localStorage)
        .filter(k => (k.startsWith('dl_rastro_') || k.startsWith('dl_visitas_')) && !k.includes(prefijoHoy))
        .forEach(k => localStorage.removeItem(k));
}

function cargarEstadoDelDia(carril) {
    if (!carril || dl.rastros[carril]) return;
    const aliasCarriles = variantesCarril(carril);
    const rastroGuardado = aliasCarriles.map(alias => localStorage.getItem(claveRastro(alias))).find(Boolean);
    const visitasGuardadas = aliasCarriles.map(alias => localStorage.getItem(claveVisitas(alias))).find(Boolean);
    try { dl.rastros[carril] = JSON.parse(rastroGuardado || '[]'); } catch (e) { dl.rastros[carril] = []; }
    try { dl.visitadas[carril] = new Set(JSON.parse(visitasGuardadas || '[]')); } catch (e) { dl.visitadas[carril] = new Set(); }
}

function guardarEstadoDelDia(carril, forzar = false) {
    if (!forzar && Date.now() - dl.ultimoGuardado < 15000) return;
    dl.ultimoGuardado = Date.now();
    try {
        localStorage.setItem(claveRastro(carril), JSON.stringify(dl.rastros[carril] || []));
        localStorage.setItem(claveVisitas(carril), JSON.stringify([...(dl.visitadas[carril] || [])]));
    } catch (e) {}
}

function limpiarEstadoJornada(fecha) {
    if (!fecha) return;
    const prefijos = [`dl_rastro_${fecha}_`, `dl_visitas_${fecha}_`];
    Object.keys(localStorage)
        .filter(key => prefijos.some(prefijo => key.startsWith(prefijo)))
        .forEach(key => localStorage.removeItem(key));

    if (fecha !== hoy()) return;
    dl.rastros = {};
    dl.visitadas = {};
    dl.hist = { rastro: [], visitadas: new Set() };
    dl.bufferDb = dl.bufferDb.filter(punto => punto.fecha !== fecha);
    persistirBufferGps();
    if (dl.carril) cargarEstadoDelDia(dl.carril);
    renderListaSucursales();
    renderTelemetria();
    notificarCambios();
}

// ---------- Canal en tiempo real ----------
const escuchas = new Set();
let notificacionPendiente = false;

// Avisa a otras vistas (monitor en vivo) que cambiaron los datos; agrupa ráfagas en un solo aviso
function notificarCambios() {
    if (notificacionPendiente) return;
    notificacionPendiente = true;
    setTimeout(() => {
        notificacionPendiente = false;
        escuchas.forEach(fn => { try { fn(); } catch (e) { console.warn('Aviso monitor GPS local:', e); } });
    }, 300);
}

let recuperandoSesionesGps = false;

async function recuperarSesionesGps() {
    const carriles = carrilesVisibles();
    if (recuperandoSesionesGps || !navigator.onLine || carriles.length === 0) return;

    recuperandoSesionesGps = true;
    try {
        const { data, error } = await supabaseClient
            .from('gps_local_sesiones')
            .select('carril, activo, sesion_id, usuario, chofer, ayudante, empresa, iniciado_at, ultimo_latido, detenido_por, detenido_at, latitud, longitud, velocidad_kmh, rumbo, precision_m, ubicacion_at, ubicacion_sesion_id')
            .in('carril', [...new Set(carriles.flatMap(variantesCarril))]);
        if (error) {
            console.warn('No se pudo recuperar el estado GPS tras reconectar:', error.message);
            return;
        }

        const sesiones = agruparSesiones(data || []);
        carriles.forEach(carril => {
            if (sesiones[carril]) dl.sesiones[carril] = sesiones[carril];
            else delete dl.sesiones[carril];
        });
        Object.values(sesiones).forEach(hidratarPosicionSesion);
        renderSelectorCarril();
        renderControles();
        renderTelemetria();
        renderRastroYCamion();
        notificarCambios();
    } catch (error) {
        console.warn('Error recuperando el estado GPS tras reconectar:', error);
    } finally {
        recuperandoSesionesGps = false;
    }
}

function asegurarCanales() {
    if (dl.canalDatos) return;
    dl.canalDatos = supabaseClient.channel('cambios-distribucion-local');
    dl.canalDatos
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sucursales_locales' }, () => cargarDatos())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'asignacion_carriles' }, () => cargarDatos())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'permisos_carriles_usuarios' }, () => cargarDatos())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'gps_local_sesiones' }, payload => actualizarSesion(payload))
        .subscribe((status, error) => {
            if (status === 'SUBSCRIBED') recuperarSesionesGps();
            if (error || !['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
                console.warn('Estado del canal de distribución local:', status, error?.message || '');
            }
        });
}

function sincronizarCanalesGps() {
    const puedeVerGps = esUsuarioAdmin() || esUsuarioDistribucionLocal() || esUsuarioTransportista();
    const permitidos = new Set(puedeVerGps ? carrilesVisibles() : []);

    dl.canalesGps.forEach((canal, carril) => {
        if (permitidos.has(carril)) return;
        dl.canalesGps.delete(carril);
        dl.canalesGpsListos.delete(carril);
        supabaseClient.removeChannel(canal);
    });

    permitidos.forEach(carril => {
        if (dl.canalesGps.has(carril)) return;
        const canal = supabaseClient.channel(`${CANAL_GPS}:${carril}`, { config: { private: true } });
        canal.on('broadcast', { event: EVENTO_GPS }, ({ payload }) => {
            if (normalizarCarril(payload?.carril) === carril) procesarPunto(payload);
        }).subscribe((status, error) => {
            const listo = status === 'SUBSCRIBED';
            dl.canalesGpsListos.set(carril, listo);
            if (error || (!listo && status !== 'CLOSED')) {
                console.warn(`Canal GPS ${carril}:`, status, error?.message || '');
            }
            const ultimo = dl.ultimosBroadcast[carril];
            if (listo && ultimo && Date.now() - Number(ultimo.ts) <= SENAL_RETRASADA_MS) enviarPunto(ultimo);
        });
        dl.canalesGps.set(carril, canal);
    });
}

function enviarPunto(datos) {
    if (!datos?.carril) return;
    dl.ultimosBroadcast[datos.carril] = datos;
    const canal = dl.canalesGps.get(datos.carril);
    if (!canal || !dl.canalesGpsListos.get(datos.carril)) return Promise.resolve(null);
    return canal.send({ type: 'broadcast', event: EVENTO_GPS, payload: datos })
        .then(status => {
            if (status !== 'ok') console.warn(`Broadcast GPS ${datos.carril} no confirmado:`, status);
            return status;
        })
        .catch(error => {
            console.warn(`No se pudo transmitir GPS ${datos.carril}:`, error);
            return null;
        });
}

// ---------- Sesión GPS única por carril ----------
function idSesionDispositivo() {
    let id = localStorage.getItem('dl_gps_sesion');
    if (!id) {
        id = (window.crypto?.randomUUID?.() || `s-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        localStorage.setItem('dl_gps_sesion', id);
    }
    return id;
}

function esMiSesion(sesion) {
    return Boolean(sesion) && sesion.sesion_id === idSesionDispositivo() && String(sesion.usuario).toLowerCase() === emailActual();
}

// Sesión activa con latido reciente (el servidor decide de forma definitiva al iniciar)
function sesionVigente(carril) {
    const s = dl.sesiones[carril];
    if (!s || !s.activo) return null;
    const latido = Date.parse(s.ultimo_latido || s.iniciado_at || 0);
    return Date.now() - latido < SESION_VIGENTE_MS ? s : null;
}

function gpsTransmisorActivo() {
    return dl.watchId !== null || dl.nativeWatchId !== null;
}

function hidratarPosicionSesion(sesion) {
    if (!coordenadasValidas(sesion.latitud, sesion.longitud) || !sesion.ubicacion_at) return false;
    const ts = Date.parse(sesion.ubicacion_at);
    if (!Number.isFinite(ts) || ts < Number(dl.ultimaPos[sesion.carril]?.ts || 0)) return false;
    const mismaSesion = sesion.ubicacion_sesion_id === sesion.sesion_id;
    dl.ultimaPos[sesion.carril] = {
        ...dl.ultimaPos[sesion.carril],
        carril: sesion.carril,
        lat: Number(sesion.latitud),
        lng: Number(sesion.longitud),
        speed: Number(sesion.velocidad_kmh || 0),
        heading: Number(sesion.rumbo || 0),
        accuracy: sesion.precision_m == null ? null : Number(sesion.precision_m),
        ts,
        activo: Boolean(sesion.activo && mismaSesion),
        sesion_id: sesion.ubicacion_sesion_id,
        usuario: sesion.usuario,
        chofer: sesion.chofer,
        ayudante: sesion.ayudante,
        empresa: sesion.empresa
    };
    return true;
}

function carrilOcupadoPorOtro(carril) {
    const s = sesionVigente(carril);
    return Boolean(s) && !esMiSesion(s);
}

function estadoSenal(carril) {
    const pos = dl.ultimaPos[carril];
    if (!pos || !Number.isFinite(Number(pos.ts))) return 'waiting';
    const age = Math.max(0, Date.now() - Number(pos.ts));
    if (pos.activo && age <= SENAL_VIVA_MS) return 'live';
    if (age <= SENAL_RETRASADA_MS) return 'delayed';
    return 'stale';
}

function carrilEnVivo(carril) {
    return estadoSenal(carril) === 'live';
}

function actualizarSesion(payload) {
    const fila = payload.eventType === 'DELETE' ? payload.old : payload.new;
    if (!fila?.carril) return;
    const carril = normalizarCarril(fila.carril);
    const sesion = { ...fila, carril, carrilOriginal: fila.carril };
    const antes = dl.sesiones[carril];
    if (payload.eventType === 'DELETE') delete dl.sesiones[carril];
    else dl.sesiones[carril] = sesion;

    // El Admin detuvo mi GPS o el carril pasó a otra sesión: dejo de transmitir
    if (dl.carrilTransmitiendo === carril && gpsTransmisorActivo() && (!sesion.activo || !esMiSesion(sesion))) {
        const quien = sesion.detenido_por ? `el administrador (${sesion.detenido_por})` : 'otra sesión';
        finalizarPorServidor(carril, `fue detenida por ${quien}`);
    }

    const nuevaUbicacion = payload.eventType !== 'DELETE' && hidratarPosicionSesion(sesion);
    const cambioEstado = !antes || antes.activo !== sesion.activo || antes.sesion_id !== sesion.sesion_id || antes.chofer !== sesion.chofer;
    if (cambioEstado || nuevaUbicacion) {
        if (!sesion.activo && dl.ultimaPos[carril]) dl.ultimaPos[carril] = { ...dl.ultimaPos[carril], activo: false, speed: 0 };
        renderSelectorCarril();
        renderControles();
        renderTelemetria();
        renderRastroYCamion();
    }
    notificarCambios();
}

async function finalizarPorServidor(carril, motivo) {
    if (!gpsTransmisorActivo()) return;
    await detenerRutaLocal({ avisarServidor: false });
    alert(`⏹️ Tu transmisión GPS del ${etiquetaCarril(carril)} ${motivo}.`);
}

async function enviarLatido() {
    const carril = dl.carrilTransmitiendo;
    if (!carril || !gpsTransmisorActivo()) return;
    if (Date.now() - dl.ultimoDb < INTERVALO_LATIDO_MS) return;
    const { data, error } = await rpcGps('latido_gps_local', { p_carril: carril, p_sesion: idSesionDispositivo() });
    if (error) return console.warn('Latido GPS no enviado:', error.message);
    if (data === false && dl.carrilTransmitiendo === carril) {
        finalizarPorServidor(carril, 'se detuvo: un administrador la finalizó o ya no tienes el carril habilitado');
    }
}

// Un Admin detiene la transmisión de un chofer desde cualquier dispositivo
async function detenerGpsRemoto(carril) {
    if (!esUsuarioAdmin() || !carril) return;
    const sesion = dl.sesiones[carril];
    const chofer = sesion?.chofer ? ` (chofer: ${sesion.chofer})` : '';
    if (!confirm(`¿Detener el GPS del ${etiquetaCarril(carril)}${chofer}?\n\nEl chofer dejará de compartir su ubicación.`)) return;

    const { data, error } = await supabaseClient.rpc('detener_gps_local', { p_carril: sesion?.carrilOriginal || carril, p_sesion: null });
    if (error) return alert('No se pudo detener el GPS: ' + error.message + '\nVerifica que se ejecutó el script distribucion-local-gps-sesiones.sql.');
    if (data !== true) return alert(`No hay una transmisión activa en ${etiquetaCarril(carril)} para detener.`);

    const datos = {
        ...(dl.ultimaPos[carril] || {}),
        carril,
        activo: false,
        speed: 0,
        ts: Date.now(),
        sesion_id: sesion?.sesion_id || dl.ultimaPos[carril]?.sesion_id
    };
    if (dl.sesiones[carril]) dl.sesiones[carril] = { ...dl.sesiones[carril], activo: false, detenido_por: emailActual() };
    procesarPunto(datos);
    const broadcast = await enviarPunto(datos);
    if (broadcast !== 'ok') console.warn(`La detención de ${carril} se guardó, pero el aviso inmediato no se confirmó.`);
    renderSelectorCarril();
    renderControles();
    renderTelemetria();
    notificarCambios();
}

// Registra un punto GPS (propio o recibido) y detecta sucursales visitadas
function procesarPunto(datos) {
    if (!datos || !datos.carril) return;
    const carril = normalizarCarril(datos.carril);
    if (!carril || (usuarioLimitadoAsusCarriles() && !carrilEsMio(carril))) return;
    datos = { ...datos, carril };
    cargarEstadoDelDia(carril);

    const anterior = dl.ultimaPos[carril];
    const timestamp = Number(datos.ts || Date.now());
    if (anterior?.ts && timestamp < Number(anterior.ts)) return;
    const estabaActivo = Boolean(dl.ultimaPos[carril]?.activo);
    dl.ultimaPos[carril] = { ...anterior, ...datos, ts: timestamp };
    let nuevasVisitas = false;

    if (datos.lat != null && datos.lng != null) {
        const rastro = dl.rastros[carril];
        const ultimo = rastro[rastro.length - 1];
        if (!ultimo || distanciaMetros(ultimo[0], ultimo[1], datos.lat, datos.lng) >= 5) {
            rastro.push([datos.lat, datos.lng]);
            if (rastro.length > MAX_PUNTOS_RASTRO) rastro.shift();
        }
        dl.sucursales
            .filter(s => s.carril === carril && normalizar(s.estado) === 'activo')
            .forEach(s => {
                if (distanciaMetros(datos.lat, datos.lng, Number(s.latitud), Number(s.longitud)) <= RADIO_VISITA_M) {
                    if (!dl.visitadas[carril].has(s.id)) {
                        dl.visitadas[carril].add(s.id);
                        nuevasVisitas = true;
                    }
                }
            });
        guardarEstadoDelDia(carril, datos.activo === false);
    }

    if (estabaActivo !== Boolean(datos.activo)) renderSelectorCarril();
    if (carril === dl.carril && esHoy()) {
        if (nuevasVisitas) renderMarcadoresSucursales();
        renderRastroYCamion();
        renderListaSucursales();
        renderTelemetria();
    }
    notificarCambios();
}

// ---------- Mapa ----------
function aplicarCapaMapa(modo) {
    if (modo) dl.modoCapa = modo;
    document.querySelectorAll('[data-dl-layer]').forEach(btn => btn.classList.toggle('active', btn.dataset.dlLayer === dl.modoCapa));
    if (!dl.mapa) return;
    if (dl.capaTiles) dl.mapa.removeLayer(dl.capaTiles);
    dl.capaTiles = crearCapaTiles(dl.mapa, dl.modoCapa);
}

function asegurarMapa() {
    const contenedor = $('mapa-distribucion-local');
    if (!contenedor || !window.L) return false;

    if (dl.mapa && dl.mapa.getContainer() !== contenedor) {
        dl.mapa.remove();
        dl.mapa = null;
    }
    if (!dl.mapa) {
        dl.mapa = L.map(contenedor, { zoomControl: true }).setView([-17.7833, -63.1821], 12);
        dl.grupoSucursales = L.layerGroup().addTo(dl.mapa);
        dl.markerCamion = null;
        dl.lineaRastro = null;
        aplicarCapaMapa();
        dl.mapa.on('click', e => {
            if (!dl.seleccionandoEnMapa) return;
            asignarCoordenadasFormulario(e.latlng.lat, e.latlng.lng);
        });
    }
    dl.mapa.invalidateSize();
    return true;
}

function renderMarcadoresSucursales(ajustarVista = false) {
    if (!dl.mapa || !dl.grupoSucursales) return;
    dl.grupoSucursales.clearLayers();
    const visitadas = visitadasActuales();
    const puntos = [];
    const lista = sucursalesEnOrdenDePlanilla(dl.carril)
        .filter(sucursal => !obtenerResumenSucursal(sucursal.nombre).omitidaDelDia);

    const ubicadas = lista
        .map((s, indice) => ({ sucursal: s, indice }))
        .filter(({ sucursal }) => coordenadasValidas(sucursal.latitud, sucursal.longitud));
    const ruta = [CENTRO_DISTRIBUCION, ...ubicadas
        .filter(({ sucursal }) => normalizar(sucursal.estado) === 'activo')
        .map(({ sucursal }) => [Number(sucursal.latitud), Number(sucursal.longitud)])];
    if (ruta.length > 1) {
        L.polyline(ruta, { color: '#94A3B8', weight: 3, opacity: 0.8, dashArray: '8 8' }).addTo(dl.grupoSucursales);
    }
    L.marker(CENTRO_DISTRIBUCION, {
        icon: L.divIcon({ className: '', html: '<div class="uber-pin-endpoint">🏭</div>', iconSize: [36, 36], iconAnchor: [18, 18] }),
        zIndexOffset: 500
    }).bindTooltip('CEDIS · punto de partida', { direction: 'top', offset: [0, -14] }).addTo(dl.grupoSucursales);

    ubicadas.forEach(({ sucursal: s, indice }) => {
        const lat = Number(s.latitud);
        const lng = Number(s.longitud);
        const inactiva = normalizar(s.estado) !== 'activo';
        const clase = inactiva ? 'inactiva' : visitadas.has(s.id) ? 'visitada' : 'pendiente';
        L.marker([lat, lng], { icon: crearIconoSucursal(indice + 1, clase) })
            .bindTooltip(`${indice + 1}. ${esc(s.nombre)}${visitadas.has(s.id) ? ' ✔️' : ''}`, { direction: 'top', offset: [0, -12] })
            .addTo(dl.grupoSucursales);
        if (!inactiva) puntos.push([lat, lng]);
    });

    if (ajustarVista) {
        const limitesRuta = [CENTRO_DISTRIBUCION, ...puntos];
        const posicion = esHoy() ? dl.ultimaPos[dl.carril] : null;
        if (posicion && Date.now() - Number(posicion.ts) <= SENAL_RETRASADA_MS
            && coordenadasValidas(posicion.lat, posicion.lng)) {
            limitesRuta.push([Number(posicion.lat), Number(posicion.lng)]);
        }
        if (limitesRuta.length > 1) {
            dl.mapa.fitBounds(L.latLngBounds(limitesRuta).pad(0.15), { maxZoom: 15, animate: false });
        } else {
            dl.mapa.setView(CENTRO_DISTRIBUCION, 14, { animate: false });
        }
    }
}

function renderRastroYCamion() {
    if (!dl.mapa) return;
    const rastro = rastroActual();

    if (rastro.length > 1) {
        if (!dl.lineaRastro) dl.lineaRastro = crearRastro(dl.mapa, rastro);
        else dl.lineaRastro.setLatLngs(rastro);
    } else if (dl.lineaRastro) {
        dl.mapa.removeLayer(dl.lineaRastro);
        dl.lineaRastro = null;
    }

    const pos = esHoy() ? dl.ultimaPos[dl.carril] : null;
    if (pos && coordenadasValidas(pos.lat, pos.lng)) {
        const enVivo = carrilEnVivo(dl.carril);
        const rumbo = calcularRumbo(rastro, pos, dl.rumbos[dl.carril]);
        dl.rumbos[dl.carril] = rumbo;
        dl.markerCamion = colocarCamion(dl.mapa, dl.markerCamion, { lat: pos.lat, lng: pos.lng, enVivo, etiqueta: etiquetaCarril(dl.carril), rumbo, color: '#1CBCEC' });
    } else if (dl.markerCamion) {
        dl.mapa.removeLayer(dl.markerCamion);
        dl.markerCamion = null;
    }
}

// ---------- Render de la interfaz ----------
function renderSelectorCarril() {
    const select = $('dl-select-carril');
    if (!select) return;
    dl.carril = normalizarCarril(dl.carril);
    const carriles = carrilesVisibles();
    if (!carriles.includes(dl.carril)) dl.carril = carriles[0] || '';

    select.innerHTML = carriles.length
        ? carriles.map(c => {
            const estado = estadoSenal(c);
            const empresa = dl.asignaciones[c]?.empresa_transporte || 'Sin asignar';
            const indicador = estado === 'live' ? '🟢 ' : estado === 'delayed' ? '🟠 ' : estado === 'stale' ? '🔴 ' : '⚪ ';
            return `<option value="${esc(c)}">${indicador}${esc(etiquetaCarril(c))} — ${esc(empresa)}</option>`;
        }).join('')
        : '<option value="">Sin carriles disponibles</option>';
    select.value = dl.carril;
    select.disabled = gpsTransmisorActivo();
}

function seleccionarCarril(carril, ajustarVista = false) {
    dl.carril = normalizarCarril(carril);
    localStorage.setItem('dl_carril_sel', dl.carril);
    cargarEstadoDelDia(dl.carril);
    const select = $('dl-select-carril');
    if (select) select.value = dl.carril;

    if (dl.lineaRastro && dl.mapa) {
        dl.mapa.removeLayer(dl.lineaRastro);
        dl.lineaRastro = null;
    }
    if (dl.markerCamion && dl.mapa) {
        dl.mapa.removeLayer(dl.markerCamion);
        dl.markerCamion = null;
    }

    cargarManifiestosRuta(dl.carril, dl.fecha);
    renderMarcadoresSucursales(ajustarVista);
    renderRastroYCamion();
    renderListaSucursales();
    renderTelemetria();
    renderControles();
    cargarHistorial();
}

function renderControles() {
    const transmitiendo = gpsTransmisorActivo();
    const puede = puedeTransmitir(dl.carril);
    const ocupado = !transmitiendo && carrilOcupadoPorOtro(dl.carril);
    const btnIniciar = $('dl-btn-iniciar');
    const btnDetener = $('dl-btn-detener');
    if (btnIniciar) btnIniciar.style.display = puede && !transmitiendo && !ocupado && esHoy() ? 'inline-flex' : 'none';
    if (btnDetener) btnDetener.style.display = transmitiendo ? 'inline-flex' : 'none';
    const aviso = $('dl-aviso-gps');
    if (aviso) {
        const sesion = sesionVigente(dl.carril);
        aviso.style.display = ocupado && esHoy() ? 'inline-flex' : 'none';
        aviso.textContent = `🔒 GPS en uso por ${sesion?.chofer || sesion?.usuario || 'otro usuario'}`;
    }
    const btnForzar = $('dl-btn-forzar');
    if (btnForzar) btnForzar.style.display = ocupado && esUsuarioAdmin() && esHoy() ? 'inline-flex' : 'none';
    const select = $('dl-select-carril');
    if (select) select.disabled = transmitiendo;
    const fecha = $('dl-fecha');
    if (fecha) {
        fecha.max = hoy();
        fecha.value = dl.fecha;
        fecha.disabled = transmitiendo;
    }
    const puedeGestionar = esGestor();
    const gestion = $('dl-card-asignacion');
    if (gestion) gestion.style.display = puedeGestionar ? 'contents' : 'none';
    document.querySelectorAll('[data-dl-admin-tab]').forEach(tab => { tab.hidden = !puedeGestionar; });
    if (!puedeGestionar && ['asignacion', 'permisos'].includes(dl.seccionActiva)) {
        seleccionarSeccionDistribucion('progreso');
    }
    const btnNueva = $('dl-btn-nueva-sucursal');
    if (btnNueva) btnNueva.style.display = esGestor() ? 'inline-flex' : 'none';
    const btnOrdenar = $('dl-btn-ordenar');
    if (btnOrdenar) btnOrdenar.style.display = esGestor() ? 'inline-flex' : 'none';
}

function seleccionarSeccionDistribucion(seccion) {
    if (['asignacion', 'permisos'].includes(seccion) && !esGestor()) return;
    const tab = document.querySelector(`[data-dl-section-tab="${seccion}"]`);
    if (!tab || tab.hidden) return;

    dl.seccionActiva = seccion;
    document.querySelectorAll('[data-dl-section-tab]').forEach(item => {
        const activa = item === tab;
        item.classList.toggle('active', activa);
        item.setAttribute('aria-selected', String(activa));
        item.tabIndex = activa ? 0 : -1;
    });
    document.querySelectorAll('[data-dl-section-panel]').forEach(panel => {
        const formularioEnModoMapa = panel.id === 'dl-form-sucursal'
            && dl.seleccionandoEnMapa
            && seccion === 'ruta';
        panel.hidden = panel.dataset.dlSectionPanel !== seccion && !formularioEnModoMapa;
    });

    if (seccion === 'ruta' && dl.mapa) {
        requestAnimationFrame(() => setTimeout(() => {
            if (dl.seccionActiva !== 'ruta' || !dl.mapa) return;
            dl.mapa.invalidateSize({ pan: false });
            renderMarcadoresSucursales(true);
            renderRastroYCamion();
        }, 100));
    }
}

function renderTelemetria() {
    const carril = dl.carril;
    const historico = !esHoy();
    const pos = historico ? null : dl.ultimaPos[carril];
    const activos = sucursalesDelCarril(carril).filter(s => normalizar(s.estado) === 'activo');
    const visitadasGps = visitadasActuales();
    const visitadas = activos.filter(s =>
        visitadasGps.has(s.id) || Boolean(obtenerResumenSucursal(s.nombre).visita)
    ).length;
    const estado = historico ? 'history' : estadoSenal(carril);
    const enVivo = estado === 'live';
    const empresa = dl.asignaciones[carril]?.empresa_transporte;
    const edad = tiempoRelativo(pos?.ts);
    const sesion = sesionVigente(carril);

    const badge = $('dl-badge-estado');
    if (badge) {
        badge.className = `gps-pill${enVivo ? ' live' : estado === 'delayed' ? ' delayed' : estado === 'stale' ? ' stale' : ''}`;
        badge.textContent = historico ? `📅 Historial del ${dl.fecha}`
            : enVivo ? '🟢 Ubicación en vivo'
            : estado === 'delayed' ? `🟠 Ubicación retrasada · ${edad}`
            : estado === 'stale' ? `🔴 Ubicación desactualizada · ${edad}`
            : sesion ? '🟠 Sesión conectada, esperando ubicación'
            : '⚪ GPS en espera';
    }
    const set = (id, texto) => { const el = $(id); if (el) el.textContent = texto; };
    set('dl-pill-empresa', `🚚 ${empresa || 'Sin transporte asignado'}`);
    set('dl-pill-progreso', `✅ ${visitadas}/${activos.length} sucursales visitadas`);
    set('dl-pill-velocidad', `🚀 ${enVivo ? Number(pos.speed || 0).toFixed(1) : '0.0'} km/h`);
    const pendientes = dl.bufferDb.length ? ` · ${dl.bufferDb.length} pendientes` : '';
    const sinInternet = navigator.onLine ? '' : ' · Sin Internet';
    set('dl-pill-actualizado', `⏱️ ${edad}${pendientes}${sinInternet}`);
    const pillAyudante = $('dl-pill-ayudante');
    if (pillAyudante) {
        pillAyudante.style.display = pos?.chofer ? '' : 'none';
        pillAyudante.textContent = `👷 Ayudante: ${pos?.ayudante || 'Sin ayudante'}`;
    }

    set('dl-bar-title', carril ? etiquetaCarril(carril) : 'Selecciona un carril');
    set('dl-bar-sub', !carril ? 'No hay carriles disponibles para tu usuario.'
        : activos.length === 0 ? 'Este carril aún no tiene sucursales activas.'
        : historico ? `Recorrido registrado el ${dl.fecha}`
        : pos?.chofer ? `Chofer: ${pos.chofer}${pos.ayudante ? ` · Ayudante: ${pos.ayudante}` : ''}`
        : pos?.usuario ? `Reportado por ${pos.usuario}` : 'Esperando señal GPS del transportista...');
    if (dl.gpsSyncStatus) set('dl-bar-sub', dl.gpsSyncStatus);
    set('dl-bar-empresa', empresa || 'SIN ASIGNAR');
}

function renderResumenTarjetaSucursal(summary) {
    const progreso = summary.total ? Math.round((summary.entregados / summary.total) * 100) : 0;
    return `
        <div class="dl-suc-card-summary">
            <span class="dl-suc-summary-chip ${summary.total && summary.entregados === summary.total ? 'is-complete' : ''}">📦 ${summary.entregados}/${summary.total} contenedores</span>
            <span class="dl-suc-summary-chip ${summary.tieneFoto ? 'is-complete' : ''}">${summary.tieneFoto ? '📷 Foto registrada' : '📷 Sin foto'}</span>
            <span class="dl-suc-summary-chip ${summary.firmado ? 'is-complete' : ''}">${summary.firmado ? `✍ Firmado${summary.cargo ? ` (${esc(summary.cargo)})` : ''}` : '✍ Sin firma'}</span>
            <span class="dl-suc-progress" aria-label="${progreso}% de contenedores entregados"><span style="width: ${progreso}%"></span></span>
        </div>
    `;
}

function claveSucursalSinPunto(nombre) {
    return `movil-${Array.from(nombre, character => character.codePointAt(0).toString(16)).join('-') || 'sin-nombre'}`;
}

function renderSucursalMovilSinPunto(nombre) {
    const summary = obtenerResumenSucursal(nombre);
    const id = claveSucursalSinPunto(nombre);
    const expandida = dl.sucursalesExpandidas.has(id);
    const fechaVisita = summary.visita ? formatearFechaVisita(summary.visita) : '';
    const estado = summary.omitidaDelDia
        ? '⏸ Excluida de la planilla de hoy'
        : summary.visita
        ? `✅ COMPLETADA${fechaVisita ? ` · ${esc(fechaVisita)}` : ''}`
        : '📱 Datos móviles · sin visita registrada';
    return `
        <article class="dl-suc-card dl-suc-card-mobile-only ${summary.visita ? 'is-visited' : ''}">
            <div class="dl-suc-card-heading">
                <button type="button" class="dl-suc-card-toggle" data-dl-action="expand-sucursal" data-id="${esc(id)}" aria-controls="dl-suc-detail-${esc(id)}" aria-expanded="${expandida}" title="Ver detalle de ${esc(nombre)}">
                    <span class="dl-suc-num" aria-hidden="true">📋</span>
                    <span class="dl-suc-card-main">
                        <strong>${esc(nombre)}</strong>
                        <small class="dl-suc-visit-status">${estado}</small>
                        <span class="dl-suc-card-meta">Sin punto GPS configurado en este carril</span>
                    </span>
                    <span class="dl-suc-card-chevron" aria-hidden="true">${expandida ? '▲' : '▼'}</span>
                </button>
                ${esUsuarioAdmin() && dl.fecha === hoy() ? `
                    <button type="button" class="btn btn-volver btn-sm"
                        data-dl-action="alternar-exclusion" data-sucursal="${esc(nombre)}"
                        title="${summary.omitidaDelDia ? 'Restaurar en la planilla de hoy' : 'Excluir de la planilla de hoy'}">
                        ${summary.omitidaDelDia ? '↩️' : '⏸️'}
                    </button>
                ` : ''}
            </div>
            ${renderResumenTarjetaSucursal(summary)}
            <div class="dl-suc-card-detail" id="dl-suc-detail-${esc(id)}" ${expandida ? '' : 'hidden'}>
                ${renderDetalleSucursal(nombre)}
            </div>
        </article>
    `;
}

function renderListaSucursales() {
    const cont = $('dl-lista-sucursales');
    if (!cont) return;
    const query = normalizar($('dl-suc-buscar')?.value);
    const sucursalesCarril = sucursalesEnOrdenDePlanilla(dl.carril);
    const sucursalesDelDia = obtenerSucursalesConRegistros();
    const ordenPlanilla = obtenerOrdenSucursalesPlanilla();
    const sucursalesUsadas = new Set();
    const registrosDia = [];

    // Deduplicación estricta: cada farmacia única del día aparece exactamente una sola vez
    sucursalesDelDia.forEach((nombre, index) => {
        const sucursal = sucursalesCarril.find(item =>
            !sucursalesUsadas.has(String(item.id)) && coincideSucursal(item.nombre, nombre)
        );
        if (sucursal) {
            sucursalesUsadas.add(String(sucursal.id));
            registrosDia.push({ nombre: sucursal.nombre, sucursal, index });
        } else {
            const yaExiste = registrosDia.some(r => coincideSucursal(r.nombre, nombre));
            if (!yaExiste) {
                registrosDia.push({ nombre, sucursal: null, index });
            }
        }
    });

    registrosDia.sort((a, b) => {
        if (ordenPlanilla.length) {
            const ordenA = ordenPlanilla.findIndex(nombre => coincideSucursal(nombre, a.nombre));
            const ordenB = ordenPlanilla.findIndex(nombre => coincideSucursal(nombre, b.nombre));
            if (ordenA >= 0 || ordenB >= 0) {
                if (ordenA < 0) return 1;
                if (ordenB < 0) return -1;
                if (ordenA !== ordenB) return ordenA - ordenB;
            }
        }
        if (a.sucursal && b.sucursal) return sucursalesCarril.indexOf(a.sucursal) - sucursalesCarril.indexOf(b.sucursal);
        if (a.sucursal) return -1;
        if (b.sucursal) return 1;
        return a.index - b.index;
    });

    const lista = registrosDia.filter(item => !query
        || normalizar(item.nombre).includes(query)
        || normalizar(item.sucursal?.nombre).includes(query));
    const items = lista.map(item => ({
        ...item,
        key: item.sucursal ? String(item.sucursal.id) : claveSucursalSinPunto(item.nombre)
    }));

    const visitadas = visitadasActuales();
    const pos = esHoy() ? dl.ultimaPos[dl.carril] : null;
    const gestor = esGestor();

    if (items.length === 0) {
        cont.innerHTML = `<div class="dl-readonly-empty"><span aria-hidden="true">📍</span><strong>${query ? 'No hay sucursales que coincidan' : 'No hay sucursales con datos para este carril y fecha'}</strong></div>`;
        return;
    }

    const listaCompleta = registrosDia
        .filter(item => item.sucursal && !obtenerResumenSucursal(item.nombre).omitidaDelDia)
        .map(item => item.sucursal);

    const tarjetas = (items.some(item => item.sucursal) ? `
        <div class="dl-suc-origin">
            <div class="dl-suc-num" style="font-size:16px;">🏭</div>
            <div class="dl-suc-info"><strong style="font-size:15px;">CEDIS · Centro de Distribución</strong><small style="font-size:12px;">Punto de partida de la ruta</small></div>
        </div>` : '') + items.map(item => {
        const s = item.sucursal;
        const nombre = item.nombre;
        const key = item.key;

        if (!s) {
            return renderSucursalMovilSinPunto(nombre);
        }

        const summary = obtenerResumenSucursal(nombre);
        const omitidaDelDia = summary.omitidaDelDia;
        const indiceRuta = listaCompleta.indexOf(s);
        const numeroParada = omitidaDelDia ? '—' : indiceRuta + 1;
        const anterior = indiceRuta > 0 ? [...listaCompleta.slice(0, indiceRuta)].reverse().find(branch => normalizar(branch.estado) === 'activo') : null;
        const puntoAnterior = anterior ? [Number(anterior.latitud), Number(anterior.longitud)] : CENTRO_DISTRIBUCION;
        const sucursalGlobalmenteInactiva = normalizar(s.estado) !== 'activo';
        const inactiva = sucursalGlobalmenteInactiva || omitidaDelDia;
        const expandida = dl.sucursalesExpandidas.has(key);
        const visitaMovil = summary.visita;
        const visitadaGps = visitadas.has(s.id);
        const visitada = visitadaGps || Boolean(visitaMovil);
        const fechaVisita = visitaMovil ? formatearFechaVisita(visitaMovil) : '';
        const distancia = pos?.lat != null && !inactiva
            ? formatearDistancia(distanciaMetros(pos.lat, pos.lng, Number(s.latitud), Number(s.longitud)))
            : '';
        let tramo = '';
        if (!inactiva) {
            const punto = [Number(s.latitud), Number(s.longitud)];
            tramo = ` · ↳ ${formatearDistancia(distanciaMetros(puntoAnterior[0], puntoAnterior[1], punto[0], punto[1]))} desde el punto anterior`;
        }
        const estadoVisita = omitidaDelDia
            ? '⏸ Excluida de la planilla de hoy'
            : inactiva
            ? '⛔ Inactiva'
            : visitaMovil
                ? `✅ COMPLETADA${fechaVisita ? ` · ${esc(fechaVisita)}` : ''}`
                : visitadaGps ? '✅ COMPLETADA · visita GPS' : '⏳ Pendiente de visita';

        return `
            <article class="dl-suc-card ${inactiva ? 'inactiva' : ''} ${visitada ? 'is-visited' : ''}">
                <div class="dl-suc-card-heading">
                    <button type="button" class="dl-suc-card-toggle" data-dl-action="expand-sucursal" data-id="${s.id}" aria-controls="dl-suc-detail-${s.id}" aria-expanded="${expandida}" title="Ver detalle de ${esc(nombre)}">
                        <span class="dl-suc-num">${numeroParada}</span>
                        <span class="dl-suc-card-main">
                            <strong>${esc(nombre)}</strong>
                            <small class="dl-suc-visit-status">${estadoVisita}</small>
                            <span class="dl-suc-card-meta">${distancia ? `📏 ${distancia} de tu camión` : ''}${distancia && tramo ? ' · ' : ''}${tramo.replace(/^ · /, '')}</span>
                        </span>
                        <span class="dl-suc-card-chevron" aria-hidden="true">${expandida ? '▲' : '▼'}</span>
                    </button>
                    <div class="dl-suc-actions">
                        <button type="button" class="btn btn-volver btn-sm" data-dl-action="enfocar" data-id="${s.id}" title="Ver en el mapa">🗺️</button>
                        ${esUsuarioAdmin() && dl.fecha === hoy() ? `
                            <button type="button" class="btn btn-volver btn-sm" data-dl-action="alternar-exclusion" data-sucursal="${esc(nombre)}" title="${omitidaDelDia ? 'Restaurar en la planilla de hoy' : 'Excluir de la planilla de hoy'}">${omitidaDelDia ? '↩️' : '⏸️'}</button>
                        ` : ''}
                        ${gestor ? `
                            <button type="button" class="btn btn-volver btn-sm" data-dl-action="subir" data-id="${s.id}" title="Subir en el orden" ${omitidaDelDia || indiceRuta <= 0 ? 'disabled' : ''}>⬆️</button>
                            <button type="button" class="btn btn-volver btn-sm" data-dl-action="bajar" data-id="${s.id}" title="Bajar en el orden" ${omitidaDelDia || indiceRuta === listaCompleta.length - 1 ? 'disabled' : ''}>⬇️</button>
                            <button type="button" class="btn btn-volver btn-sm" data-dl-action="editar" data-id="${s.id}" title="Editar">✏️</button>
                            <button type="button" class="btn btn-volver btn-sm" data-dl-action="alternar-estado" data-id="${s.id}" title="${sucursalGlobalmenteInactiva ? 'Activar' : 'Desactivar'}">${sucursalGlobalmenteInactiva ? '▶️' : '⏸️'}</button>
                            <button type="button" class="btn btn-danger btn-sm" data-dl-action="eliminar" data-id="${s.id}" title="Eliminar">🗑️</button>
                        ` : ''}
                    </div>
                </div>
                ${renderResumenTarjetaSucursal(summary)}
                <div class="dl-suc-card-detail" id="dl-suc-detail-${s.id}" ${expandida ? '' : 'hidden'}>
                    ${renderDetalleSucursal(nombre)}
                </div>
            </article>
        `;
    }).join('');

    cont.innerHTML = tarjetas;
}

function formatearFechaVisita(visita) {
    const value = String(visita.hora_llegada || visita.hora_salida || '');
    const dateTime = visita.fecha && /^\d{1,2}:\d{2}/.test(value) ? `${visita.fecha}T${value}` : value;
    const date = new Date(dateTime);
    return Number.isNaN(date.getTime())
        ? esc(dateTime)
        : new Intl.DateTimeFormat('es-BO', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function opcionesEmpresa(seleccionada) {
    const lista = [...new Set([...dl.empresas, ...(seleccionada ? [seleccionada] : [])])];
    return `<option value="">— Sin asignar —</option>` +
        lista.map(e => `<option value="${esc(e)}" ${e === seleccionada ? 'selected' : ''}>${esc(e)}</option>`).join('');
}

function renderPanelAsignacion() {
    const cont = $('dl-lista-asignaciones');
    if (!cont) return;
    renderControles();
    if (!esGestor()) return;

    const carriles = carrilesVisibles();
    cont.innerHTML = carriles.length === 0
        ? '<p style="color: var(--text-muted); font-size: 13px;">Aún no hay carriles. Crea uno asignándole una empresa o agregando una sucursal.</p>'
        : carriles.map(c => {
            const asig = dl.asignaciones[c];
            const cantidad = dl.sucursales.filter(s => s.carril === c).length;
            const info = asig?.ultima_actualizacion
                ? `Actualizado por ${esc(asig.actualizado_por || '—')} · ${new Date(asig.ultima_actualizacion).toLocaleString('es-BO')}`
                : 'Sin asignación registrada';
            return `
                <div class="settings-row">
                    <div class="settings-info">
                        <h4>${esc(etiquetaCarril(c))} <span class="badge ${asig ? 'badge-success' : 'badge-warning'}" style="margin-left: 8px; font-size: 9px;">${cantidad} suc.</span></h4>
                        <p>${info}</p>
                    </div>
                    <select class="form-control dl-select-asignar" data-carril="${esc(c)}" style="width: 220px;">${opcionesEmpresa(asig?.empresa_transporte)}</select>
                </div>`;
        }).join('');

    const nuevaEmpresa = $('dl-nuevo-carril-empresa');
    if (nuevaEmpresa) nuevaEmpresa.innerHTML = opcionesEmpresa('');
    const datalist = $('dl-lista-carriles');
    if (datalist) datalist.innerHTML = carriles.map(c => `<option value="${esc(etiquetaCarril(c))}"></option>`).join('');
    renderPanelPermisos();
}

// ---------- Gestión de asignaciones ----------
function emailsGestionables() {
    const todos = [...dl.perfilesLocales.map(p => p.email), ...dl.permisos.map(p => p.email), ...dl.emailsExtra]
        .map(e => String(e).trim().toLowerCase());
    return [...new Set(todos)].filter(e => EMPRESA_POR_DOMINIO_LOCAL[e.split('@')[1]]);
}

// Nombre del perfil o, si no existe, la parte local del correo ("jcarloscoca")
function nombreDeUsuario(email) {
    const perfil = dl.perfilesLocales.find(p => p.email.toLowerCase() === email);
    return (perfil?.nombre_completo || '').trim() || email.split('@')[0];
}

function renderPanelPermisos() {
    const cont = $('dl-lista-permisos');
    if (!cont || !esGestor()) return;
    const filtro = normalizar($('dl-permiso-buscar')?.value);
    const aviso = dl.perfilesError
        ? `<p style="color: #FF8F00; font-size: 12px; margin-bottom: 10px;">⚠️ No se pudo leer la lista completa de usuarios (${esc(dl.perfilesError)}). Mientras tanto usa "Agregar Chofer".</p>`
        : '';

    const usuarios = emailsGestionables()
        .map(email => ({ email, nombre: nombreDeUsuario(email), empresa: EMPRESA_POR_DOMINIO_LOCAL[email.split('@')[1]] }))
        .filter(u => !filtro || normalizar(u.nombre).includes(filtro) || u.email.includes(filtro))
        .sort((a, b) => a.empresa.localeCompare(b.empresa) || a.nombre.localeCompare(b.nombre, 'es'));

    if (usuarios.length === 0) {
        cont.innerHTML = aviso + '<p style="color: var(--text-muted); font-size: 13px;">No hay usuarios de distribución local para mostrar. Agrega un correo para habilitarle carriles.</p>';
        return;
    }

    cont.innerHTML = aviso + usuarios.map(({ email, nombre, empresa }) => {
        const carriles = Object.keys(dl.asignaciones)
            .filter(c => claveEmpresa(dl.asignaciones[c].empresa_transporte) === claveEmpresa(empresa))
            .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
        const habilitados = carriles.filter(c => dl.permisos.some(p => p.carril === c && String(p.email).toLowerCase() === email));
        const chips = carriles.map(c => {
            const activo = habilitados.includes(c);
            return `<label class="dl-chip ${activo ? 'on' : ''}">
                        <input type="checkbox" class="dl-check-permiso" data-email="${esc(email)}" data-carril="${esc(c)}" ${activo ? 'checked' : ''}> ${esc(etiquetaCarril(c))}
                    </label>`;
        }).join('') || '<small style="color: var(--text-muted);">Esta empresa aún no tiene carriles asignados.</small>';
        return `
            <div class="settings-row dl-permiso-row">
                <div class="settings-info">
                    <h4>${esc(nombre)} <span class="badge ${habilitados.length ? 'badge-success' : 'badge-warning'}" style="margin-left: 8px; font-size: 9px;">${habilitados.length}/${carriles.length} carriles</span></h4>
                    <p>${esc(email)} · ${esc(empresa)}</p>
                </div>
                <div class="dl-chips">${chips}</div>
            </div>`;
    }).join('');
}

async function alternarPermiso(email, carril, habilitar) {
    const usuario = appState.userSession?.user?.email || null;
    const aliasCarriles = [...new Set([
        carril,
        ...(dl.asignaciones[carril]?.aliasCarriles || []),
        ...dl.permisos.filter(permiso => permiso.carril === carril).map(permiso => permiso.carrilOriginal)
    ])];
    const resultados = habilitar
        ? await Promise.all(aliasCarriles.map(alias => supabaseClient
            .from('permisos_carriles_usuarios')
            .upsert({ email, carril: alias, otorgado_por: usuario }, { onConflict: 'email,carril' })))
        : [await supabaseClient.from('permisos_carriles_usuarios')
            .delete()
            .eq('email', email)
            .in('carril', aliasCarriles)];
    const error = resultados.find(resultado => resultado.error)?.error;
    if (error) alert('No se pudo actualizar el permiso: ' + error.message + '\nVerifica que se ejecutó el script SQL de seguridad.');
    await cargarDatos();
}

function agregarUsuarioPermiso() {
    const input = $('dl-permiso-email');
    const email = input.value.trim().toLowerCase();
    if (!EMPRESA_POR_DOMINIO_LOCAL[email.split('@')[1]]) {
        return alert('Escribe un correo válido de una empresa de distribución local (' + Object.keys(EMPRESA_POR_DOMINIO_LOCAL).join(', ') + ').');
    }
    if (!dl.emailsExtra.includes(email)) dl.emailsExtra.push(email);
    input.value = '';
    renderPanelPermisos();
}

async function guardarAsignacion(carril, empresa) {
    const usuario = appState.userSession?.user?.email || null;
    const aliasCarriles = [...new Set([
        carril,
        ...(dl.asignaciones[carril]?.aliasCarriles || [])
    ])];
    if (!empresa) {
        const aliasPermisos = [...new Set([
            ...aliasCarriles,
            ...dl.permisos.filter(permiso => permiso.carril === carril).map(permiso => permiso.carrilOriginal)
        ])];
        const { error: errorPermisos } = await supabaseClient
            .from('permisos_carriles_usuarios')
            .delete()
            .in('carril', aliasPermisos);
        if (errorPermisos) return alert('No se pudieron retirar los permisos del carril: ' + errorPermisos.message);
        const { error } = await supabaseClient
            .from('asignacion_carriles')
            .delete()
            .in('carril', aliasCarriles);
        if (error) return alert('No se pudo quitar la asignación: ' + error.message);
    } else {
        const resultados = await Promise.all(aliasCarriles.map(alias => supabaseClient
            .from('asignacion_carriles')
            .upsert({
                carril: alias,
                empresa_transporte: empresa,
                actualizado_por: usuario,
                ultima_actualizacion: new Date().toISOString()
            }, { onConflict: 'carril' })));
        const error = resultados.find(resultado => resultado.error)?.error;
        if (error) return alert('No se pudo guardar la asignación: ' + error.message);
    }
    await cargarDatos();
}

async function crearCarril() {
    const carril = normalizarCarril($('dl-nuevo-carril-nombre').value);
    const empresa = $('dl-nuevo-carril-empresa').value;
    if (!carril) return alert('Escribe el nombre o número del carril.');
    if (!empresa) return alert('Selecciona la empresa de transporte para el nuevo carril.');
    await guardarAsignacion(carril, empresa);
    $('dl-nuevo-carril-nombre').value = '';
    dl.carril = carril;
    renderSelectorCarril();
    seleccionarCarril(carril);
}

// ---------- Gestión de sucursales ----------
function mostrarFormulario(sucursal = null) {
    dl.editandoId = sucursal?.id ?? null;
    const form = $('dl-form-sucursal');
    if (!form) return;
    form.style.display = 'block';
    $('dl-form-titulo').textContent = sucursal ? '✏️ Editar Sucursal' : '➕ Nueva Sucursal';
    $('dl-suc-nombre').value = sucursal?.nombre || '';
    $('dl-suc-carril').value = etiquetaCarril(sucursal?.carril || dl.carril || '');
    $('dl-suc-lat').value = sucursal?.latitud ?? '';
    $('dl-suc-lng').value = sucursal?.longitud ?? '';
    $('dl-suc-orden').value = sucursal?.orden ?? '';
    $('dl-suc-enlace').value = '';
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function ocultarFormulario() {
    dl.editandoId = null;
    dl.seleccionandoEnMapa = false;
    const form = $('dl-form-sucursal');
    if (form) form.style.display = 'none';
    const btn = $('dl-btn-elegir-mapa');
    if (btn) btn.classList.remove('active');
    if (dl.marcadorSeleccion && dl.mapa) {
        dl.mapa.removeLayer(dl.marcadorSeleccion);
        dl.marcadorSeleccion = null;
    }
    if (dl.mapa) dl.mapa.getContainer().style.cursor = '';
}

function asignarCoordenadasFormulario(lat, lng) {
    $('dl-suc-lat').value = lat.toFixed(6);
    $('dl-suc-lng').value = lng.toFixed(6);
    if (!dl.mapa) return;
    if (!dl.marcadorSeleccion) dl.marcadorSeleccion = L.marker([lat, lng]).addTo(dl.mapa);
    else dl.marcadorSeleccion.setLatLng([lat, lng]);
}

function alternarSeleccionEnMapa() {
    dl.seleccionandoEnMapa = !dl.seleccionandoEnMapa;
    $('dl-btn-elegir-mapa').classList.toggle('active', dl.seleccionandoEnMapa);
    if (dl.mapa) dl.mapa.getContainer().style.cursor = dl.seleccionandoEnMapa ? 'crosshair' : '';
}

function usarMiUbicacion() {
    if (!('geolocation' in navigator)) return alert('Tu dispositivo no soporta geolocalización.');
    navigator.geolocation.getCurrentPosition(
        pos => asignarCoordenadasFormulario(pos.coords.latitude, pos.coords.longitude),
        () => alert('No se pudo obtener tu ubicación. Revisa los permisos del navegador.'),
        { enableHighAccuracy: true, timeout: 15000 }
    );
}

async function guardarSucursal() {
    const nombre = formatearNombreSucursal($('dl-suc-nombre').value);
    const carril = normalizarCarril($('dl-suc-carril').value);
    const latitud = parseFloat($('dl-suc-lat').value);
    const longitud = parseFloat($('dl-suc-lng').value);

    if (!nombre || !carril) return alert('El nombre y el carril son obligatorios.');
    if (!Number.isFinite(latitud) || !Number.isFinite(longitud) || Math.abs(latitud) > 90 || Math.abs(longitud) > 180) {
        return alert('Ingresa coordenadas válidas (latitud y longitud).');
    }

    const datos = { nombre, carril, latitud: Number(latitud.toFixed(6)), longitud: Number(longitud.toFixed(6)) };
    const original = dl.editandoId ? dl.sucursales.find(s => s.id === dl.editandoId) : null;
    const ordenIngresado = parseInt($('dl-suc-orden').value, 10);
    if (Number.isFinite(ordenIngresado) && ordenIngresado > 0) {
        datos.orden = ordenIngresado;
    } else if (!original || original.carril !== carril || original.orden == null) {
        datos.orden = Math.max(0, ...dl.sucursales.filter(s => s.carril === carril).map(s => s.orden || 0)) + 1;
    }
    const { error } = dl.editandoId
        ? await supabaseClient.from('sucursales_locales').update(datos).eq('id', dl.editandoId)
        : await supabaseClient.from('sucursales_locales').insert({ ...datos, estado: 'Activo' });

    if (error) return alert('No se pudo guardar la sucursal: ' + error.message);
    ocultarFormulario();
    dl.carril = carril;
    await cargarDatos();
}

async function alternarEstadoSucursal(id) {
    const suc = dl.sucursales.find(s => s.id === id);
    if (!suc) return;
    const nuevo = normalizar(suc.estado) === 'activo' ? 'Inactivo' : 'Activo';
    const { error } = await supabaseClient.from('sucursales_locales').update({ estado: nuevo }).eq('id', id);
    if (error) alert('No se pudo cambiar el estado: ' + error.message);
    await cargarDatos();
}

async function alternarExclusionPlanilla(sucursal) {
    if (!esUsuarioAdmin()) return;
    const summary = obtenerResumenSucursal(sucursal);
    const excluir = !summary.omitidaDelDia;
    const accion = excluir ? 'excluir' : 'restaurar';
    const confirmacion = window.confirm(excluir
        ? `¿Excluir ${sucursal} de la planilla de hoy? Sus contenedores seguirán guardados.`
        : `¿Restaurar ${sucursal} en la planilla de hoy?`);
    if (!confirmacion) return;

    try {
        await alternarExclusionSucursalPlanilla({
            carril: dl.carril,
            fecha: dl.fecha,
            sucursal,
            excluir
        });
        await cargarManifiestosRuta(dl.carril, dl.fecha);
    } catch (error) {
        console.error(`No se pudo ${accion} la sucursal de la planilla:`, error);
        alert(`No se pudo ${accion} ${sucursal}: ${error.message || error}`);
    }
}

// Orden por cercanía: vecino más próximo desde el CEDIS + mejora 2-opt (ruta abierta, sin regreso)
function calcularOrdenInteligente(sucursales) {
    const dist = (a, b) => distanciaMetros(a[0], a[1], b[0], b[1]);
    const pendientes = sucursales.map(s => ({ s, p: [Number(s.latitud), Number(s.longitud)] }));
    let ruta = [];
    let actual = CENTRO_DISTRIBUCION;
    while (pendientes.length) {
        let mejor = 0;
        pendientes.forEach((q, i) => { if (dist(actual, q.p) < dist(actual, pendientes[mejor].p)) mejor = i; });
        const [elegida] = pendientes.splice(mejor, 1);
        ruta.push(elegida);
        actual = elegida.p;
    }

    const largo = r => r.reduce((t, q, i) => t + dist(i === 0 ? CENTRO_DISTRIBUCION : r[i - 1].p, q.p), 0);
    let mejoro = true;
    for (let vuelta = 0; mejoro && vuelta < 50; vuelta++) {
        mejoro = false;
        for (let i = 0; i < ruta.length - 1; i++) {
            for (let j = i + 1; j < ruta.length; j++) {
                const candidata = [...ruta.slice(0, i), ...ruta.slice(i, j + 1).reverse(), ...ruta.slice(j + 1)];
                if (largo(candidata) < largo(ruta) - 1) { ruta = candidata; mejoro = true; }
            }
        }
    }
    return { orden: ruta.map(q => q.s), metros: largo(ruta) };
}

async function ordenarCarrilPorCercania() {
    const lista = sucursalesDelCarril(dl.carril);
    const activas = lista.filter(s => normalizar(s.estado) === 'activo');
    const inactivas = lista.filter(s => normalizar(s.estado) !== 'activo');
    if (activas.length < 2) return alert('Este carril necesita al menos 2 sucursales activas para ordenarlo.');

    const { orden, metros } = calcularOrdenInteligente(activas);
    const actualMetros = activas.reduce((t, s, i) => {
        const prev = i === 0 ? CENTRO_DISTRIBUCION : [Number(activas[i - 1].latitud), Number(activas[i - 1].longitud)];
        return t + distanciaMetros(prev[0], prev[1], Number(s.latitud), Number(s.longitud));
    }, 0);
    if (!confirm(`Se reordenarán ${activas.length} sucursales del carril ${dl.carril} por cercanía, partiendo del CEDIS.\n\nRecorrido en línea recta: ${formatearDistancia(actualMetros)} → ${formatearDistancia(metros)}.\n\n¿Aplicar el nuevo orden?`)) return;

    const nuevoOrden = [...orden, ...inactivas];
    const cambios = nuevoOrden
        .map((s, idx) => ({ id: s.id, orden: idx + 1 }))
        .filter(c => dl.sucursales.find(s => s.id === c.id).orden !== c.orden);
    const resultados = await Promise.all(cambios.map(c => supabaseClient.from('sucursales_locales').update({ orden: c.orden }).eq('id', c.id)));
    const fallo = resultados.find(r => r.error);
    if (fallo) alert('No se pudo guardar el orden: ' + fallo.error.message + '\nVerifica que se ejecutó el script SQL (columna "orden").');
    await cargarDatos();
}

async function moverSucursal(id, delta) {
    const lista = sucursalesDelCarril(dl.carril);
    const i = lista.findIndex(s => s.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];

    const cambios = lista
        .map((s, idx) => ({ id: s.id, orden: idx + 1 }))
        .filter(c => dl.sucursales.find(s => s.id === c.id).orden !== c.orden);
    const resultados = await Promise.all(cambios.map(c => supabaseClient.from('sucursales_locales').update({ orden: c.orden }).eq('id', c.id)));
    const fallo = resultados.find(r => r.error);
    if (fallo) alert('No se pudo cambiar el orden: ' + fallo.error.message + '\nVerifica que se ejecutó el script SQL (columna "orden").');
    await cargarDatos();
}

async function eliminarSucursal(id) {
    const suc = dl.sucursales.find(s => s.id === id);
    if (!suc || !confirm(`¿Eliminar la sucursal "${suc.nombre}"? Esta acción no se puede deshacer.`)) return;
    const { error } = await supabaseClient.from('sucursales_locales').delete().eq('id', id);
    if (error) alert('No se pudo eliminar: ' + error.message);
    await cargarDatos();
}

function enfocarSucursal(id) {
    const suc = dl.sucursales.find(s => s.id === id);
    if (suc && dl.mapa && coordenadasValidas(suc.latitud, suc.longitud)) {
        dl.mapa.setView([Number(suc.latitud), Number(suc.longitud)], 17, { animate: true });
    }
}

// ---------- Transmisión GPS de la ruta ----------
async function obtenerPluginGpsNativo() {
    if (!window.Capacitor?.isNativePlatform?.()) return null;
    const { BackgroundGeolocation } = await import('@capacitor-community/background-geolocation');
    return BackgroundGeolocation;
}

async function solicitarPermisoNotificacionNativa() {
    if (!window.Capacitor?.isNativePlatform?.() || window.Capacitor.getPlatform?.() !== 'android') return;
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const permiso = await LocalNotifications.requestPermissions();
    if (permiso.display !== 'granted') {
        throw new Error('Activa las notificaciones para mantener visible el seguimiento GPS en segundo plano.');
    }
}

async function iniciarRuta() {
    const carril = dl.carril;
    if (!puedeTransmitir(carril)) return alert('🔒 Este carril no está asignado a tu empresa de transporte.');
    const esNativo = Boolean(window.Capacitor?.isNativePlatform?.());
    if (!esNativo && !('geolocation' in navigator)) return alert('❌ Tu navegador o dispositivo no cuenta con soporte de Geolocalización GPS.');
    if (gpsTransmisorActivo() || dl.iniciando) return;

    dl.iniciando = true;
    const usuario = appState.userSession?.user?.email || '';
    const meta = appState.userSession?.user?.user_metadata || {};
    const chofer = (appState.perfilUsuario?.nombre_completo || meta.nombre_completo || usuario.split('@')[0]).trim();
    const ayudante = String(meta.nombre_ayudante || '').trim();
    const empresa = dl.asignaciones[carril]?.empresa_transporte || miEmpresa();
    const sesionId = idSesionDispositivo();
    let reservado = false;

    try {
        if (esNativo) await solicitarPermisoNotificacionNativa();
        // El servidor reserva el carril: solo una transmisión activa a la vez.
        const reserva = await supabaseClient.rpc('iniciar_gps_local', {
            p_carril: carril,
            p_sesion: sesionId,
            p_chofer: chofer,
            p_ayudante: ayudante,
            p_empresa: empresa
        });
        if (reserva.error) {
            alert('No se pudo reservar el carril para transmitir: ' + reserva.error.message + '\n\nVerifica que se ejecutó el script distribucion-local-gps-sesiones.sql en Supabase.');
            return;
        }
        if (!reserva.data?.ok) {
            await cargarDatos();
            alert(reserva.data?.motivo === 'ocupado'
                ? `🔒 El ${etiquetaCarril(carril)} ya está siendo transmitido por ${reserva.data.chofer || reserva.data.usuario || 'otro usuario'}.\n\nSolo puede haber una transmisión GPS activa por carril. Un administrador puede detenerla si es necesario.`
                : '🔒 No tienes permiso para transmitir en este carril.');
            return;
        }
        reservado = true;
        dl.carrilTransmitiendo = carril;
        dl.ultimoEnvio = 0;
        dl.ultimoDb = 0;
        let primeraLectura = true;

        const registrarLectura = (coords, timestamp) => {
            const ahora = Number(timestamp) || Date.now();
            if (ahora < Date.now() - SENAL_RETRASADA_MS) return;

            const lat = Number(coords.latitude);
            const lng = Number(coords.longitude);
            if (!coordenadasValidas(lat, lng)) return;

            const tiempoDesdeUltimo = ahora - dl.ultimoEnvio;
            const distDesdeUltimo = dl.ultimaCoordsEnviadas
                ? distanciaMetros(dl.ultimaCoordsEnviadas.lat, dl.ultimaCoordsEnviadas.lng, lat, lng)
                : 999;

            // Reducir frecuencia: mínimo 10 segundos, y solo si se movió >= 15m o pasaron >= 30s de latido
            if (dl.ultimoEnvio > 0 && tiempoDesdeUltimo < INTERVALO_ENVIO_MS) return;
            if (dl.ultimoEnvio > 0 && distDesdeUltimo < DISTANCIA_MINIMA_ENVIO_M && tiempoDesdeUltimo < 30000) return;

            dl.ultimoEnvio = ahora;
            dl.ultimaCoordsEnviadas = { lat, lng };
            resetInactivityTimer();

            const speedMps = Number(coords.speed);
            const datos = {
                carril,
                lat,
                lng,
                speed: Number.isFinite(speedMps) && speedMps > 0 ? Number((speedMps * 3.6).toFixed(1)) : 0,
                heading: Number(coords.heading ?? coords.bearing) || 0,
                accuracy: Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : null,
                ts: ahora,
                activo: true,
                usuario,
                chofer,
                ayudante,
                empresa,
                sesion_id: sesionId
            };
            procesarPunto(datos);
            enviarPunto(datos);

            if (ahora - dl.ultimoDb >= INTERVALO_DB_MS) {
                dl.ultimoDb = ahora;
                if (dl.bufferDb.length >= MAX_PUNTOS_PENDIENTES) {
                    dl.gpsSyncStatus = 'La cola GPS local está llena; sincroniza para continuar guardando historial.';
                    if (!dl.avisoBufferMostrado) {
                        dl.avisoBufferMostrado = true;
                        alert(dl.gpsSyncStatus);
                    }
                } else {
                    const guardarHistorial = ahora - dl.ultimoHistorial >= INTERVALO_HISTORIAL_MS;
                    if (guardarHistorial) dl.ultimoHistorial = ahora;
                    dl.bufferDb.push({
                        punto_id: nuevoIdPuntoGps(),
                        carril,
                        fecha: hoy(),
                        latitud: Number(datos.lat.toFixed(6)),
                        longitud: Number(datos.lng.toFixed(6)),
                        velocidad_kmh: datos.speed,
                        rumbo: Math.round(datos.heading) % 360,
                        precision_m: datos.accuracy,
                        usuario,
                        sesion_id: sesionId,
                        registrado_at: new Date(ahora).toISOString(),
                        guardar_historial: guardarHistorial
                    });
                    persistirBufferGps();
                    dl.gpsSyncStatus = navigator.onLine
                        ? `${dl.bufferDb.length} ubicaciones pendientes de sincronizar`
                        : 'Sin Internet: la ruta se guardará en este dispositivo';
                    guardarLoteHistorial();
                }
            }

            if (primeraLectura && dl.mapa) {
                primeraLectura = false;
                dl.mapa.setView([datos.lat, datos.lng], 15, { animate: true });
            }
        };

        const errorUbicacion = error => {
            console.error('Error de geolocalización:', error);
            const mensajes = {
                1: '🔒 Permiso de ubicación denegado. Permite la ubicación en los ajustes de la aplicación.',
                2: '📡 Ubicación no disponible. Activa los servicios de ubicación del dispositivo.',
                3: '⏱️ Tiempo de espera agotado al buscar señal GPS. Intenta nuevamente.',
                NOT_AUTHORIZED: '🔒 Permiso de ubicación denegado. Habilita ubicación siempre activa en los ajustes del dispositivo.'
            };
            alert(mensajes[error?.code] || `⚠️ No se pudo obtener la ubicación GPS: ${error?.message || error}`);
            detenerRutaLocal();
        };

        if (esNativo) {
            const plugin = await obtenerPluginGpsNativo();
            if (!plugin) throw new Error('No se pudo inicializar el plugin GPS nativo.');
            dl.nativeGpsPlugin = plugin;
            dl.nativeWatchId = await plugin.addWatcher({
                backgroundMessage: 'La ubicación se comparte mientras la ruta está activa.',
                backgroundTitle: 'Seguimiento GPS activo',
                requestPermissions: true,
                stale: false,
                distanceFilter: 15
            }, (location, error) => {
                if (error) return errorUbicacion(error);
                if (location) registrarLectura(location, location.time);
            });
        } else {
            dl.watchId = navigator.geolocation.watchPosition(
                pos => registrarLectura(pos.coords, pos.timestamp),
                errorUbicacion,
                { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
            );
        }

        dl.latidoId = setInterval(enviarLatido, INTERVALO_LATIDO_MS);
        renderSelectorCarril();
        renderControles();
        renderTelemetria();
    } catch (error) {
        console.error('No se pudo iniciar el seguimiento GPS:', error);
        if (reservado) {
            const { error: detenerError } = await supabaseClient.rpc('detener_gps_local', { p_carril: carril, p_sesion: sesionId });
            if (detenerError) console.warn('No se pudo liberar la sesión GPS tras el error:', detenerError.message);
        }
        dl.carrilTransmitiendo = null;
        dl.nativeGpsPlugin = null;
        dl.nativeWatchId = null;
        dl.watchId = null;
        alert(`No se pudo iniciar el GPS: ${error.message || error}`);
    } finally {
        dl.iniciando = false;
    }
}

export async function detenerRutaLocal({ avisarServidor = true } = {}) {
    if (!gpsTransmisorActivo() && !dl.carrilTransmitiendo) return;
    if (dl.watchId !== null) {
        navigator.geolocation.clearWatch(dl.watchId);
        dl.watchId = null;
    }
    if (dl.nativeWatchId !== null && dl.nativeGpsPlugin) {
        await dl.nativeGpsPlugin.removeWatcher({ id: dl.nativeWatchId });
        dl.nativeWatchId = null;
        dl.nativeGpsPlugin = null;
    }
    if (dl.latidoId) {
        clearInterval(dl.latidoId);
        dl.latidoId = null;
    }
    if (dl.wakeLock) {
        try { await dl.wakeLock.release(); } catch (e) {}
        dl.wakeLock = null;
    }

    const carril = dl.carrilTransmitiendo;
    dl.carrilTransmitiendo = null;
    if (carril) {
        const ultima = dl.ultimaPos[carril] || {};
        const datos = {
            ...ultima,
            carril,
            activo: false,
            speed: 0,
            ts: Date.now(),
            sesion_id: idSesionDispositivo()
        };
        procesarPunto(datos);
        enviarPunto(datos);
        guardarEstadoDelDia(carril, true);
        if (avisarServidor) {
            const { error } = await supabaseClient.rpc('detener_gps_local', { p_carril: carril, p_sesion: idSesionDispositivo() });
            if (error) console.warn('No se pudo liberar el carril en el servidor:', error.message);
        }
    }
    await guardarLoteHistorial();
    renderSelectorCarril();
    renderControles();
    renderTelemetria();
}

// ---------- Ciclo de vida de la vista ----------
// Canales en tiempo real y datos base: los comparten esta vista y el monitor en vivo
function iniciarServicios() {
    if (dl.inicializado) return;
    dl.inicializado = true;
    cargarBufferGps();
    limpiarDatosAntiguos();
    asegurarCanales();
    setInterval(() => {
        if (dl.bufferDb.length) guardarLoteHistorial();
    }, INTERVALO_FLUSH_MS);
    setInterval(() => {
        if ($('view-distribucion-local')?.classList.contains('active')) {
            renderSelectorCarril();
            renderTelemetria();
            renderRastroYCamion();
            renderControles();
        }
        if ($('view-distribucion-local')?.classList.contains('active')
            || $('view-monitor-local')?.classList.contains('active')) {
            recuperarSesionesGps();
        }
    }, 10000);
}

export async function abrirVistaDistribucionLocal() {
    if (esUsuarioDistribucionRegional()) return;
    iniciarServicios();
    if (!asegurarMapa()) return;
    dl.vistaAjustada = false;
    await cargarDatos();
    renderControles();
}

// Prepara los datos de todos los carriles para el monitor de administradores
export async function prepararDatosMonitorLocal() {
    if (!esUsuarioAdmin()) return;
    iniciarServicios();
    await cargarDatos();
    await Promise.all(carrilesVisibles().map(cargarRastroHoy));
}

export function resetearVistaDistribucionLocal() {
    detenerRutaLocal();
}

// Acceso controlado para el monitor en vivo (objeto, no función: no se publica en window)
export const dlApi = {
    estado: dl,
    carrilesVisibles,
    sucursalesDelCarril,
    visitadasDe: carril => dl.visitadas[carril] || new Set(),
    enVivo: carrilEnVivo,
    sesionVigente,
    detenerGpsRemoto,
    suscribir(fn) {
        escuchas.add(fn);
        return () => escuchas.delete(fn);
    },
    centro: CENTRO_DISTRIBUCION
};

// ---------- Eventos ----------
document.addEventListener('click', event => {
    const tab = event.target.closest('[data-dl-section-tab]');
    if (tab) {
        seleccionarSeccionDistribucion(tab.dataset.dlSectionTab);
        return;
    }

    const el = event.target.closest('[data-dl-action], [data-dl-layer]');
    if (!el) return;

    if (el.dataset.dlLayer) return aplicarCapaMapa(el.dataset.dlLayer);

    const id = el.dataset.id ? Number(el.dataset.id) : null;
    switch (el.dataset.dlAction) {
        case 'refresh': cargarDatos(); break;
        case 'iniciar': iniciarRuta(); break;
        case 'detener': detenerRutaLocal(); break;
        case 'detener-remoto': detenerGpsRemoto(dl.carril); break;
        case 'centrar-ruta': renderMarcadoresSucursales(true); break;
        case 'centrar-camion': {
            const pos = dl.ultimaPos[dl.carril];
            if (pos?.lat != null && dl.mapa) dl.mapa.setView([pos.lat, pos.lng], 16, { animate: true });
            else alert('Aún no hay señal GPS de este carril.');
            break;
        }
        case 'nueva-sucursal': mostrarFormulario(); break;
        case 'editar': mostrarFormulario(dl.sucursales.find(s => s.id === id)); break;
        case 'alternar-estado': alternarEstadoSucursal(id); break;
        case 'alternar-exclusion': alternarExclusionPlanilla(el.dataset.sucursal); break;
        case 'eliminar': eliminarSucursal(id); break;
        case 'subir': moverSucursal(id, -1); break;
        case 'ordenar-cercania': ordenarCarrilPorCercania(); break;
        case 'bajar': moverSucursal(id, 1); break;
        case 'enfocar':
            seleccionarSeccionDistribucion('ruta');
            requestAnimationFrame(() => enfocarSucursal(id));
            break;
        case 'elegir-en-mapa':
            alternarSeleccionEnMapa();
            if (dl.seleccionandoEnMapa) {
                seleccionarSeccionDistribucion('ruta');
                requestAnimationFrame(() => $('mapa-distribucion-local')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
            }
            break;
        case 'expand-sucursal': {
            const key = el.dataset.id;
            if (dl.sucursalesExpandidas.has(key)) dl.sucursalesExpandidas.delete(key);
            else dl.sucursalesExpandidas.add(key);
            renderListaSucursales();
            break;
        }
        case 'guardar-sucursal': guardarSucursal(); break;
        case 'cancelar-sucursal': ocultarFormulario(); break;
        case 'mi-ubicacion': usarMiUbicacion(); break;
        case 'crear-carril': crearCarril(); break;
        case 'agregar-usuario-permiso': agregarUsuarioPermiso(); break;
    }
});

document.addEventListener('keydown', event => {
    const current = event.target.closest('[data-dl-section-tab]');
    if (!current) return;
    const tabs = [...document.querySelectorAll('[data-dl-section-tab]')].filter(tab => !tab.hidden);
    const index = tabs.indexOf(current);
    if (index < 0) return;

    const nextIndex = event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
            ? (index - 1 + tabs.length) % tabs.length
            : event.key === 'Home'
                ? 0
                : event.key === 'End'
                    ? tabs.length - 1
                    : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    tabs[nextIndex].focus();
    seleccionarSeccionDistribucion(tabs[nextIndex].dataset.dlSectionTab);
});

document.addEventListener('change', event => {
    const el = event.target;
    if (el.id === 'dl-select-carril') seleccionarCarril(el.value, true);
    else if (el.id === 'dl-fecha') {
        dl.fecha = el.value || hoy();
        dl.hist = { rastro: [], visitadas: new Set() };
        seleccionarCarril(dl.carril, true);
    }
    else if (el.classList?.contains('dl-select-asignar')) guardarAsignacion(el.dataset.carril, el.value);
    else if (el.classList?.contains('dl-check-permiso')) alternarPermiso(el.dataset.email, el.dataset.carril, el.checked);
});

document.addEventListener('input', event => {
    if (event.target.id === 'dl-permiso-buscar') return renderPanelPermisos();
    if (event.target.id === 'dl-suc-buscar') return renderListaSucursales();
    if (event.target.id !== 'dl-suc-enlace') return;
    const coords = parsearCoordenadas(event.target.value);
    if (coords) asignarCoordenadasFormulario(coords[0], coords[1]);
});

document.addEventListener('dl-manifiestos-actualizados', event => {
    renderListaSucursales();
    renderMarcadoresSucursales();
    renderTelemetria();
    if (event.detail?.fecha === hoy() && event.detail.manifiestos === 0) {
        cargarRastroHoy(dl.carril);
    }
});

window.addEventListener('dl-jornada-eliminada', event => {
    limpiarEstadoJornada(event.detail?.fecha);
});

window.addEventListener('beforeunload', () => {
    persistirBufferGps();
});

window.addEventListener('online', () => {
    dl.gpsSyncStatus = '';
    guardarLoteHistorial();
    recuperarSesionesGps();
    renderTelemetria();
});

window.addEventListener('offline', () => {
    dl.gpsSyncStatus = 'Sin Internet: las ubicaciones nuevas se guardarán localmente.';
    renderTelemetria();
});
