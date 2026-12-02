import { appState, esUsuarioAdmin, esUsuarioDistribucionLocal, esUsuarioDistribucionRegional, esUsuarioTransportista, getDisplayDestino, supabaseClient } from './app-state.js';
import { initCalculadoraTarifas, initLecturaPDFs, initListasDesplegables, initTagsInteractivos, renderTags } from './form-tools.js';
import { initPreviewModalListeners } from './guide-details.js';
import { ensureOptionExists, initRegistroFormListeners } from './guide-workflows.js';
import { cargarGuias, initFiltrosYPaginacion } from './guides-list.js';
import { mostrarNotificacion, solicitarPermisoNotificaciones } from './notifications.js';
import { initPerfilYConfiguracionListeners } from './profile-settings.js';
import { cargarTransportes, getTransporteNameByEmail } from './transports.js';
import { detenerTransmisionGPS, inicializarMapaDetalle, obtenerEstadoGpsLocal } from './gps-tracking.js';
import { abrirVistaDistribucionLocal, detenerRutaLocal } from './distribucion-local.js';
import { abrirVistaMonitorLocal } from './distribucion-local-monitor.js';
import { abrirManifiestos, inicializarManifiestos } from './manifiestos.js';

// ==========================================
// AUTOGENERACIÓN DE NÚMERO DE GUÍA (IGUAL A DART)
// ==========================================
export async function generarNumeroGuiaCorrelativo(empresa) {
    const editandoId = document.getElementById('editando_id').value;
    if (editandoId) return; // No autogenerar si estamos editando

    const inputNum = document.getElementById('numero_guia');
    if (!empresa || empresa === 'Agregar Transporte') {
        inputNum.value = '1';
        return;
    }

    inputNum.value = 'Generando...';
    try {
        // Buscamos en las guías cargadas o directo en Supabase por transporte
        const { data, error } = await supabaseClient
            .from('guias')
            .select('numero_guia')
            .eq('transporte', empresa)
            .order('fecha_registro', { ascending: false })
            .limit(30);

        let maxNumero = 0;
        const listaRevisar = (!error && data && data.length > 0)
            ? data
            : appState.listaDeGuias.filter(g => (g.transporte || '').toLowerCase() === empresa.toLowerCase());

        listaRevisar.forEach(row => {
            const numStr = (row.numero_guia || '').toString().trim();
            const parsed = parseInt(numStr, 10);
            if (!isNaN(parsed) && parsed > maxNumero) {
                maxNumero = parsed;
            }
        });

        inputNum.value = (maxNumero + 1).toString();
    } catch (e) {
        console.warn('Fallback autogenerando guía:', e);
        inputNum.value = '1';
    }
}

export function aplicarReglasTransporte() {
    if (!appState.userSession) return;
    const selectTransporte = document.getElementById('transporte');
    const emailUsuario = appState.userSession.user.email;
    const empresaMapeada = getTransporteNameByEmail(emailUsuario);

    if (esUsuarioTransportista() && empresaMapeada) {
        ensureOptionExists('transporte', empresaMapeada);
        selectTransporte.value = empresaMapeada;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true;
    } else if (appState.perfilUsuario && appState.perfilUsuario.rol === 'Transportista' && appState.perfilUsuario.proveedores_transporte) {
        const nombreEmpresa = appState.perfilUsuario.proveedores_transporte.nombre_empresa;
        ensureOptionExists('transporte', nombreEmpresa);
        selectTransporte.value = nombreEmpresa;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true;
    } else {
        selectTransporte.disabled = false;
        if (!selectTransporte.value) {
            ensureOptionExists('transporte', 'Thunuppa Xpress');
            selectTransporte.value = 'Thunuppa Xpress';
            selectTransporte.dispatchEvent(new Event('change'));
        }
    }
}

export async function iniciarApp() {
    solicitarPermisoNotificaciones();
    await cargarTransportes(); 
    await inicializarManifiestos();
    const soloLocal = esUsuarioDistribucionLocal();
    
    if (!appState.appInicializada) {
        configurarNavegacion();
        initListasDesplegables();
        initCalculadoraTarifas();
        initTagsInteractivos();
        initLecturaPDFs();
        initRegistroFormListeners();
        initFiltrosYPaginacion();
        initPerfilYConfiguracionListeners();
        initPreviewModalListeners();
        if (!soloLocal) activarTiempoReal();
        appState.appInicializada = true;
    }

    aplicarRestriccionesDeMenu();
    if (!soloLocal) cargarGuias();
}

// Cada tipo de empresa solo ve su sección del menú
export function aplicarRestriccionesDeMenu() {
    const soloLocal = esUsuarioDistribucionLocal();
    const soloRegional = esUsuarioDistribucionRegional();
    document.querySelectorAll('#mainMenu [data-group="regional"], #mainMenu [data-group-toggle="regional"]')
        .forEach(el => el.classList.toggle('nav-oculto', soloLocal));
    document.querySelectorAll('#mainMenu [data-group="local"], #mainMenu [data-group-toggle="local"]')
        .forEach(el => el.classList.toggle('nav-oculto', soloRegional));
}

export function activarTiempoReal() {
    supabaseClient.channel('cambios-en-guias').on('postgres_changes', { event: '*', schema: 'public', table: 'guias' }, (payload) => { 
        if (payload.eventType === 'UPDATE' && window.procesarUpdateGPSRealtime) {
            window.procesarUpdateGPSRealtime(payload.new);
        }

        // Si es solo una actualización de telemetría GPS (latitud, longitud, rumbo, velocidad),
        // actualizar el estado en memoria pero NO disparar SELECT * de toda la tabla para no saturar memoria.
        const esSoloGps = payload.eventType === 'UPDATE' &&
            payload.old && payload.new &&
            payload.old.estado === payload.new.estado &&
            payload.old.numero_guia === payload.new.numero_guia &&
            payload.old.cantidad === payload.new.cantidad &&
            payload.old.sucursal === payload.new.sucursal;

        if (!esSoloGps) {
            cargarGuias(); 
        }
        
        if (payload.eventType === 'INSERT') {
            const nuevaGuia = payload.new;
            if (appState.userSession && nuevaGuia.user_id !== appState.userSession.user.id) {
                mostrarNotificacion(
                    '📦 Nueva Guía Registrada', 
                    `N°: ${nuevaGuia.numero_guia || 'S/N'}\nDestino: ${getDisplayDestino(nuevaGuia)}\nTransporte: ${nuevaGuia.transporte}`
                );
            }
        }
    }).subscribe();
}

export function configurarNavegacion() {
    const menuItems = document.querySelectorAll('#mainMenu li[data-target]');
    const views = document.querySelectorAll('.view-section');
    const sidebar = document.getElementById('sidebar');
    const mobileOverlay = document.getElementById('mobile-overlay');
    
    const btnMenuToggleDesktop = document.getElementById('btn-menu-toggle-desktop');
    const btnMenuToggleMobile = document.getElementById('btn-menu-toggle-mobile');
    const sidebarLogo = document.getElementById('sidebar-logo');

    if(btnMenuToggleDesktop) {
        btnMenuToggleDesktop.addEventListener('click', () => sidebar.classList.toggle('collapsed'));
    }

    if(btnMenuToggleMobile) {
        btnMenuToggleMobile.addEventListener('click', () => { sidebar.classList.toggle('open'); mobileOverlay.classList.toggle('show'); });
    }

    if(mobileOverlay) {
        mobileOverlay.addEventListener('click', () => { sidebar.classList.remove('open'); mobileOverlay.classList.remove('show'); });
    }
    
    // Grupos plegables del menú lateral (el estado se recuerda entre sesiones)
    const gruposCerrados = new Set(JSON.parse(localStorage.getItem('nav_grupos_cerrados') || '[]'));

    function setGrupoMenuAbierto(grupo, abierto) {
        if (abierto) gruposCerrados.delete(grupo); else gruposCerrados.add(grupo);
        localStorage.setItem('nav_grupos_cerrados', JSON.stringify([...gruposCerrados]));
        document.querySelectorAll(`#mainMenu li[data-group="${grupo}"]`).forEach(li => li.classList.toggle('group-hidden', !abierto));
        const titulo = document.querySelector(`#mainMenu li[data-group-toggle="${grupo}"]`);
        if (titulo) titulo.setAttribute('aria-expanded', String(abierto));
    }

    document.querySelectorAll('#mainMenu li[data-group-toggle]').forEach(titulo => {
        const grupo = titulo.dataset.groupToggle;
        setGrupoMenuAbierto(grupo, !gruposCerrados.has(grupo));
        titulo.addEventListener('click', () => setGrupoMenuAbierto(grupo, gruposCerrados.has(grupo)));
    });

    function aplicarVista(targetId) {
        views.forEach(view => view.classList.remove('active'));
        const targetView = document.getElementById(targetId);
        if (targetView) targetView.classList.add('active');

        menuItems.forEach(i => {
            if (i.getAttribute('data-target') === targetId) {
                i.classList.add('active');
                if (i.dataset.group) setGrupoMenuAbierto(i.dataset.group, true);
            }
            else if (targetId !== 'view-detalle-guia' && targetId !== 'view-registro-guia') i.classList.remove('active');
        });

        const btnRegresar = document.getElementById('btn-top-regresar');
        const btnCancelar = document.getElementById('btn-top-cancelar');

        if (btnRegresar) btnRegresar.style.display = (targetId === 'view-detalle-guia') ? 'block' : 'none';
        if (targetId === 'view-detalle-guia' && appState.guiaActualDetalleId) {
            const gAct = appState.listaDeGuias.find(x => x.id === appState.guiaActualDetalleId);
            if (gAct) setTimeout(() => inicializarMapaDetalle(gAct), 120);
        }
        if (btnCancelar) btnCancelar.style.display = (targetId === 'view-registro-guia') ? 'block' : 'none';
        if (targetId === 'view-distribucion-local') setTimeout(() => {
            abrirVistaDistribucionLocal();
            abrirManifiestos();
        }, 120);
        if (targetId === 'view-monitor-local') setTimeout(() => abrirVistaMonitorLocal(), 120);

        if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
            mobileOverlay.classList.remove('show');
        }
    }

    // Nueva función robusta para regresar y apagar el GPS si es necesario
    window.volverDesdeDetalle = async function() {
        const vistaActual = document.querySelector('.view-section.active');
        const estaEnDetalle = vistaActual && vistaActual.id === 'view-detalle-guia';
        
        const estadoGpsLocal = obtenerEstadoGpsLocal();
        if (estaEnDetalle && estadoGpsLocal.guiaId === appState.guiaActualDetalleId && estadoGpsLocal.isWatching) {
            try { 
                await detenerTransmisionGPS();
            } catch (e) {
                console.warn("No se pudo detener el GPS al regresar:", e);
            }
        }
        
        window.switchView('view-mis-envios');
        // Subimos el scroll suavemente arriba del todo al volver
        const mainContent = document.querySelector('.main-content');
        if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // GUARDIA DE NAVEGACIÓN PARA FORMULARIO DE REGISTRO
    let destinoNavegacionPendiente = null;
    let funcionNavegacionPendiente = null;

    function elFormularioTieneCambios() {
        const form = document.getElementById('registroGuiaForm');
        if (!form) return false;
        const inputs = form.querySelectorAll('input:not([type="hidden"]):not(#numero_guia):not(#costo_total):not(#cantidad):not(#peso_kg):not(#peso_volumetrico):not(#precio_adicional)');
        const selects = form.querySelectorAll('select:not(#transporte)');
        const textareas = form.querySelectorAll('textarea');
        let modificado = false;
        inputs.forEach(i => { if (i.value.trim() !== '') modificado = true; });
        selects.forEach(s => { if (s.value !== '' && s.selectedIndex !== 0) modificado = true; });
        textareas.forEach(t => { if (t.value.trim() !== '') modificado = true; });
        return modificado;
    }

    const modalConfirmExit = document.getElementById('modal-confirm-exit');

    window.switchView = function(targetId) {
        const VISTAS_PERMITIDAS_LOCAL = ['view-distribucion-local', 'view-perfil', 'view-configuracion'];
        if (esUsuarioDistribucionLocal() && !VISTAS_PERMITIDAS_LOCAL.includes(targetId)) {
            targetId = 'view-distribucion-local';
        }
        if (esUsuarioDistribucionRegional() && (targetId === 'view-distribucion-local' || targetId === 'view-monitor-local')) {
            targetId = 'view-mis-envios';
        }
        if (targetId === 'view-monitor-local' && !esUsuarioAdmin()) {
            targetId = esUsuarioDistribucionLocal() ? 'view-distribucion-local' : 'view-mis-envios';
        }
        const vistaActual = document.querySelector('.view-section.active');
        if (vistaActual && vistaActual.id === 'view-registro-guia' && targetId !== 'view-registro-guia' && elFormularioTieneCambios()) {
            destinoNavegacionPendiente = targetId;
            funcionNavegacionPendiente = null;
            if (modalConfirmExit) modalConfirmExit.classList.add('show');
            return;
        }
        aplicarVista(targetId);
    };

    const btnLogoutInterceptor = document.getElementById('btn-logout');
    if (btnLogoutInterceptor) {
        btnLogoutInterceptor.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const vistaActual = document.querySelector('.view-section.active');
            
            // Verificamos si estamos en la vista de registro y hay datos sin guardar
            if (vistaActual && vistaActual.id === 'view-registro-guia' && typeof elFormularioTieneCambios === 'function' && elFormularioTieneCambios()) {
                destinoNavegacionPendiente = null;
                // Guardamos la función para ejecutarla solo si el usuario confirma
                funcionNavegacionPendiente = async () => {
                    await detenerRutaLocal();
                    await supabaseClient.auth.signOut();
                    window.location.reload();
                };
                
                if (modalConfirmExit) {
                    modalConfirmExit.classList.add('show');
                }
            } else {
                // Si no hay cambios, cerramos sesión y reiniciamos todo el sistema
                detenerRutaLocal().finally(() => supabaseClient.auth.signOut()).then(() => {
                    window.location.reload();
                });
            }
        };
    }

    document.getElementById('btn-cancel-exit').addEventListener('click', () => {
        modalConfirmExit.classList.remove('show');
        destinoNavegacionPendiente = null;
        funcionNavegacionPendiente = null;
    });

    document.getElementById('btn-confirm-exit').addEventListener('click', () => {
        modalConfirmExit.classList.remove('show');
        document.getElementById('registroGuiaForm').reset();
        if (funcionNavegacionPendiente) {
            funcionNavegacionPendiente();
        } else if (destinoNavegacionPendiente) {
            window.switchView(destinoNavegacionPendiente);
        }
        destinoNavegacionPendiente = null;
        funcionNavegacionPendiente = null;
    });

    if (sidebarLogo) {
        sidebarLogo.addEventListener('click', () => {
            window.switchView('view-mis-envios');
            const mainContent = document.querySelector('.main-content');
            if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    const btnTopRegresar = document.getElementById('btn-top-regresar');
    if (btnTopRegresar) {
        btnTopRegresar.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            window.volverDesdeDetalle();
        };
    }

    // Accesos directos del Topbar a Perfil y Configuración
    const chipPerfil = document.getElementById('top-profile-chip');
    if (chipPerfil) chipPerfil.addEventListener('click', () => window.switchView('view-perfil'));

    const btnTopSettings = document.getElementById('btn-top-settings');
    if (btnTopSettings) btnTopSettings.addEventListener('click', () => window.switchView('view-configuracion'));

    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            const targetId = e.currentTarget.getAttribute('data-target');
            window.switchView(targetId);
        });
    });

    document.getElementById('btnNuevoRegistro').addEventListener('click', () => {
        document.getElementById('registroGuiaForm').reset();
        document.getElementById('editando_id').value = '';
        document.getElementById('titulo-form-registro').innerText = 'Registrar Guía';
        document.getElementById('btn-guardar-guia').innerText = 'Registrar Guía';
        document.getElementById('lbl-autogen').style.display = 'inline';
        
        appState.entregasArray = []; appState.traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        document.getElementById('alerta_pdf_entrega').style.display = 'none';
        document.getElementById('alerta_pdf_traspaso').style.display = 'none';
        document.getElementById('cant_entregas_pdf').value = 0;
        document.getElementById('cant_traspasos_pdf').value = 0;
        
        aplicarReglasTransporte();
        generarNumeroGuiaCorrelativo(document.getElementById('transporte').value);
        if(window.ejecutarCalculo) window.ejecutarCalculo();

        switchView('view-registro-guia');
    });

    // Asignamos correctamente la función a todos los botones de regresar y cancelar
    document.querySelectorAll('.btnVolverGeneral').forEach(btn => {
        btn.onclick = (e) => {
            e.preventDefault();
            window.volverDesdeDetalle();
        };
    });

    document.addEventListener('click', (e) => {
        document.querySelectorAll('.dropdown-menu').forEach(menu => {
            menu.classList.remove('show');
            menu.classList.remove('dropup');
        });
        
        const filterPanel = document.getElementById('panel-filtros-avanzados');
        const filterBtn = document.getElementById('btn-toggle-filtros');
        if (filterPanel && filterPanel.classList.contains('show')) {
            if (!filterPanel.contains(e.target) && !filterBtn.contains(e.target)) {
                filterPanel.classList.remove('show');
            }
        }
    });
}

export function toggleDropdown(e) {
    e.preventDefault(); e.stopPropagation();
    const btn = e.currentTarget;
    const menu = btn.nextElementSibling;
    
    document.querySelectorAll('.dropdown-menu').forEach(m => {
        if (m !== menu) { m.classList.remove('show'); m.classList.remove('dropup'); }
    });
    
    if (!menu.classList.contains('show')) {
        menu.classList.add('show');
        const tr = btn.closest('tr');
        if (tr) {
            const tbody = tr.parentElement;
            const rows = Array.from(tbody.children);
            const rowIndex = rows.indexOf(tr);
            if (rowIndex === rows.length - 1 && rows.length > 1) menu.classList.add('dropup');
            else menu.classList.remove('dropup');
        }
    } else {
        menu.classList.remove('show');
        menu.classList.remove('dropup');
    }
};

// ==========================================
