import { toggleDropdown } from './app-shell.js';
import { appState, esUsuarioAdmin, esUsuarioTransportista, getDisplayDestino, supabaseClient } from './app-state.js';
import { abrirVistaPreviaTicket, imprimirGuia, mostrarDetalle } from './guide-details.js';
import { editarGuia, eliminarGuia, marcarCompletado, revertirGuia } from './guide-workflows.js';
import { exportarHistorico, renderTablaHistorico } from './history.js';
import { verificarRetrasos } from './notifications.js';
import { getTransporteNameByEmail } from './transports.js';
import { pluralizarEmpaque } from './utils.js';

// ==========================================
// CARGAR DATOS Y TELEMETRÍA
// ==========================================
export async function cargarGuias() {
    try {
        const { data, error } = await supabaseClient.from('guias').select('*').order('fecha_registro', { ascending: false });
        if (error) throw error;
        appState.listaDeGuias = data || []; 
        
        populateFiltrosAvanzados();
        renderTablaMisEnvios();
        renderTablaHistorico();
        
        if (!appState.alertasDeRetrasoMostradas) {
            verificarRetrasos(appState.listaDeGuias);
            appState.alertasDeRetrasoMostradas = true; 
        }
    } catch (error) { console.error('Error al cargar guías:', error); }
}

export function obtenerGuiasPermitidasPorRol(incluirEliminadas = false) {
    let base = [...appState.listaDeGuias];
    if (!incluirEliminadas) {
        base = base.filter(g => (g.estado || '').toLowerCase() !== 'eliminado');
    }
    if (esUsuarioTransportista() && appState.userSession) {
        const allowed = getTransporteNameByEmail(appState.userSession.user.email) || appState.perfilUsuario?.proveedores_transporte?.nombre_empresa;
        if (allowed) {
            base = base.filter(g => (g.transporte || '').toLowerCase() === allowed.toLowerCase());
        }
    }
    return base;
}

export function populateFiltrosAvanzados() {
    const guiasBase = obtenerGuiasPermitidasPorRol(false);
    const origenes = [...new Set(guiasBase.map(g => g.sucursal).filter(Boolean))].sort();
    const destinos = [...new Set(guiasBase.map(g => getDisplayDestino(g)).filter(d => d && d !== 'N/A'))].sort();
    const transportes = [...new Set(guiasBase.map(g => g.transporte).filter(Boolean))].sort();
    
    const fillSelect = (id, options) => {
        const select = document.getElementById(id);
        if(!select) return;
        const currentVal = select.value;
        const firstOpt = select.options[0].outerHTML; 
        select.innerHTML = firstOpt + options.map(o => `<option value="${o}">${o}</option>`).join('');
        select.value = currentVal;
    };
    
    fillSelect('filter-origen', origenes);
    fillSelect('filter-destino', destinos);
    fillSelect('filter-transporte', transportes);
}

export function updateActiveFiltersUI() {
    const container = document.getElementById('active-filters-container');
    const tags = [];
    let count = 0;
    
    const adv = appState.misEnviosFilters.avanzados;
    if (adv.origen) { tags.push(`<span class="filter-tag">Origen: ${adv.origen} <button type="button" onclick="removeFilter('origen')">×</button></span>`); count++; }
    if (adv.destino) { tags.push(`<span class="filter-tag">Destino: ${adv.destino} <button type="button" onclick="removeFilter('destino')">×</button></span>`); count++; }
    if (adv.transporte) { tags.push(`<span class="filter-tag">Transporte: ${adv.transporte} <button type="button" onclick="removeFilter('transporte')">×</button></span>`); count++; }
    if (adv.estado) { tags.push(`<span class="filter-tag">Estado: ${adv.estado} <button type="button" onclick="removeFilter('estado')">×</button></span>`); count++; }
    if (adv.fechaInicio) { tags.push(`<span class="filter-tag">Desde: ${adv.fechaInicio} <button type="button" onclick="removeFilter('fechaInicio')">×</button></span>`); count++; }
    if (adv.fechaFin) { tags.push(`<span class="filter-tag">Hasta: ${adv.fechaFin} <button type="button" onclick="removeFilter('fechaFin')">×</button></span>`); count++; }
    
    const badge = document.getElementById('filter-count-badge');
    if (count > 0) {
        badge.style.display = 'inline-flex';
        badge.innerText = count;
        container.style.display = 'flex';
        container.innerHTML = tags.join('') + `<button type="button" class="btn-limpiar-filtros" onclick="clearAdvancedFilters()">Limpiar filtros</button>`;
    } else {
        badge.style.display = 'none';
        container.style.display = 'none';
        container.innerHTML = '';
    }
}

export function removeFilter(key) {
    appState.misEnviosFilters.avanzados[key] = '';
    let elId = 'filter-' + key;
    if(key === 'fechaInicio') elId = 'filter-fecha-inicio';
    if(key === 'fechaFin') elId = 'filter-fecha-fin';
    const el = document.getElementById(elId);
    if(el) el.value = '';
    appState.currentPageMisEnvios = 1;
    updateActiveFiltersUI();
    renderTablaMisEnvios();
};

export function clearAdvancedFilters() {
    ['origen', 'destino', 'transporte', 'estado', 'fechaInicio', 'fechaFin'].forEach(key => {
        appState.misEnviosFilters.avanzados[key] = '';
        let elId = 'filter-' + key;
        if(key === 'fechaInicio') elId = 'filter-fecha-inicio';
        if(key === 'fechaFin') elId = 'filter-fecha-fin';
        const el = document.getElementById(elId);
        if(el) el.value = '';
    });
    appState.currentPageMisEnvios = 1;
    updateActiveFiltersUI();
    renderTablaMisEnvios();
};

export function initFiltrosYPaginacion() {
    document.getElementById('show-mis-envios').addEventListener('change', (e) => {
        appState.itemsPerPageMisEnvios = parseInt(e.target.value);
        appState.currentPageMisEnvios = 1;
        renderTablaMisEnvios();
    });

    // Alternar Vista Tabla / Vista Tarjetas Aerolínea
    const btnToggleVista = document.getElementById('btn-toggle-vista-envios');
    const actualizarBotonVista = () => {
        if (!btnToggleVista) return;
        btnToggleVista.innerText = appState.modoVistaMisEnvios === 'tabla' ? '🎫 Vista Tarjetas' : '📋 Vista Tabla';
        document.getElementById('contenedor-tabla-mis-envios').style.display = appState.modoVistaMisEnvios === 'tabla' ? 'block' : 'none';
        document.getElementById('contenedor-cards-mis-envios').style.display = appState.modoVistaMisEnvios === 'cards' ? 'grid' : 'none';
    };
    actualizarBotonVista();

    if (btnToggleVista) {
        btnToggleVista.addEventListener('click', () => {
            appState.modoVistaMisEnvios = appState.modoVistaMisEnvios === 'tabla' ? 'cards' : 'tabla';
            localStorage.setItem('vista_mis_envios', appState.modoVistaMisEnvios);
            actualizarBotonVista();
            renderTablaMisEnvios();
        });
    }

    // Fijar / Ocultar Panel de Telemetría
    const btnPinTel = document.getElementById('btn-pin-telemetry');
    const panelTel = document.getElementById('telemetry-panel');
    const actualizarUIiette = () => {
        if (!panelTel || !btnPinTel) return;
        panelTel.style.display = appState.mostrarPanelTelemetria ? 'grid' : 'none';
        btnPinTel.classList.toggle('unpinned', !appState.mostrarPanelTelemetria);
    };
    actualizarUIiette();

    if (btnPinTel) {
        btnPinTel.addEventListener('click', () => {
            appState.mostrarPanelTelemetria = !appState.mostrarPanelTelemetria;
            localStorage.setItem('pin_telemetria', appState.mostrarPanelTelemetria);
            actualizarUIiette();
        });
    }
    
    // Búsqueda Universal Mis Envíos
    const searchMisEnvios = document.getElementById('search-mis-envios');
    if (searchMisEnvios) {
        searchMisEnvios.addEventListener('input', (e) => {
            appState.misEnviosFilters.search = e.target.value.toLowerCase();
            appState.currentPageMisEnvios = 1; 
            renderTablaMisEnvios();
        });
    }

    // Toggle Filtros Avanzados
    const btnToggleFiltros = document.getElementById('btn-toggle-filtros');
    const panelFiltros = document.getElementById('panel-filtros-avanzados');
    if(btnToggleFiltros && panelFiltros) {
        btnToggleFiltros.addEventListener('click', (e) => {
            e.stopPropagation();
            panelFiltros.classList.toggle('show');
        });
    }

    document.querySelectorAll('.filter-select, .filter-input').forEach(elem => {
        elem.addEventListener('change', (e) => {
            const filterType = e.target.getAttribute('data-filter');
            appState.misEnviosFilters.avanzados[filterType] = e.target.value;
            appState.currentPageMisEnvios = 1;
            updateActiveFiltersUI();
            renderTablaMisEnvios();
        });
    });

    // Listeners Filtros Rápidos Estado
    document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.quick-filter-btn').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            appState.misEnviosFilters.quickEstado = e.currentTarget.getAttribute('data-estado');
            appState.currentPageMisEnvios = 1;
            renderTablaMisEnvios();
        });
    });

    // Listeners Filtros Rápidos Vía (Todos / Aéreo / Terrestre)
    document.querySelectorAll('.via-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.via-filter-btn').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            appState.misEnviosFilters.quickVia = e.currentTarget.getAttribute('data-via');
            appState.currentPageMisEnvios = 1;
            renderTablaMisEnvios();
        });
    });

    // Histórico
    document.getElementById('show-historico').addEventListener('change', (e) => { appState.itemsPerPageHistorico = parseInt(e.target.value); appState.currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-filtrar-historico').addEventListener('click', () => { appState.currentPageHistorico = 1; renderTablaHistorico(); });
    const searchHist = document.getElementById('search-historico');
    if (searchHist) searchHist.addEventListener('input', () => { appState.currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-exportar-excel').addEventListener('click', () => exportarHistorico(true));
    const btnExpCsv = document.getElementById('btn-exportar-csv');
    if (btnExpCsv) btnExpCsv.addEventListener('click', () => exportarHistorico(false));
}

export function generarPaginacionHTML(totalItems, currentPage, itemsPerPage, callbackName) {
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    if (totalPages <= 1) return '';
    let html = `<li onclick="${callbackName}(${currentPage - 1})" class="${currentPage === 1 ? 'disabled' : ''}">«</li>`;
    for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || (i >= currentPage - 2 && i <= currentPage + 2)) {
            html += `<li onclick="${callbackName}(${i})" class="${currentPage === i ? 'active' : ''}">${i}</li>`;
        } else if (i === currentPage - 3 || i === currentPage + 3) {
            html += `<li class="disabled">...</li>`;
        }
    }
    html += `<li onclick="${callbackName}(${currentPage + 1})" class="${currentPage === totalPages ? 'disabled' : ''}">»</li>`;
    return html;
}

export function cambiarPaginaMisEnvios(page) {
    if (page < 1) return;
    appState.currentPageMisEnvios = page;
    renderTablaMisEnvios();
};

export function renderTablaMisEnvios() {
    const tbody = document.getElementById('tablaMisEnviosBody');
    const cardsContainer = document.getElementById('contenedor-cards-mis-envios');
    tbody.innerHTML = '';
    if (cardsContainer) cardsContainer.innerHTML = '';
    
    let guiasActivas = obtenerGuiasPermitidasPorRol(false);

    // Mapeo general ("Activo" o "Registrado" = "en camino")
    guiasActivas = guiasActivas.map(g => {
        let estadoReal = (g.estado || 'Activo').toLowerCase();
        g._estadoMapeado = (estadoReal === 'activo' || estadoReal === 'en camino' || estadoReal === 'registrado') ? 'en camino' : estadoReal;
        return g;
    });

    // Actualizar Contadores de Telemetría y Chips de Vía (como en mis_envios_screen.dart)
    const totalCount = guiasActivas.length;
    const aereosCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'AÉREO').length;
    const terrestresCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'TERRESTRE').length;
    const enVueloCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'AÉREO' && g._estadoMapeado === 'en camino').length;
    const enCarreteraCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'TERRESTRE' && g._estadoMapeado === 'en camino').length;
    const completadosCount = guiasActivas.filter(g => g._estadoMapeado === 'completado').length;

    if (document.getElementById('tel-en-vuelo')) document.getElementById('tel-en-vuelo').innerText = enVueloCount;
    if (document.getElementById('tel-en-carretera')) document.getElementById('tel-en-carretera').innerText = enCarreteraCount;
    if (document.getElementById('tel-completados')) document.getElementById('tel-completados').innerText = completadosCount;

    if (document.getElementById('chip-via-todos')) document.getElementById('chip-via-todos').innerText = `Todos (${totalCount})`;
    if (document.getElementById('chip-via-aereo')) document.getElementById('chip-via-aereo').innerText = `✈️ Aéreo (${aereosCount})`;
    if (document.getElementById('chip-via-terrestre')) document.getElementById('chip-via-terrestre').innerText = `🚛 Terrestre (${terrestresCount})`;

    // 1. Filtro Rápido por Estado
    if (appState.misEnviosFilters.quickEstado !== 'Todos') {
        const targetEstado = appState.misEnviosFilters.quickEstado.toLowerCase();
        guiasActivas = guiasActivas.filter(g => g._estadoMapeado === targetEstado);
    }

    // 2. Filtro Rápido por Vía (Aéreo / Terrestre)
    if (appState.misEnviosFilters.quickVia !== 'Todos') {
        const targetVia = appState.misEnviosFilters.quickVia.toUpperCase();
        guiasActivas = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === targetVia);
    }

    // 3. Filtros Avanzados
    const adv = appState.misEnviosFilters.avanzados;
    if (adv.origen) guiasActivas = guiasActivas.filter(g => g.sucursal === adv.origen);
    if (adv.destino) guiasActivas = guiasActivas.filter(g => getDisplayDestino(g) === adv.destino);
    if (adv.transporte) guiasActivas = guiasActivas.filter(g => g.transporte === adv.transporte);
    if (adv.estado) guiasActivas = guiasActivas.filter(g => g._estadoMapeado === adv.estado.toLowerCase());
    
    if (adv.fechaInicio) {
        const dInicio = new Date(adv.fechaInicio).getTime();
        guiasActivas = guiasActivas.filter(g => new Date(g.fecha_registro).getTime() >= dInicio);
    }
    if (adv.fechaFin) {
        const dFin = new Date(adv.fechaFin).getTime() + 86400000; 
        guiasActivas = guiasActivas.filter(g => new Date(g.fecha_registro).getTime() <= dFin);
    }

    // 4. Buscador Universal
    const sq = appState.misEnviosFilters.search;
    if (sq) {
        guiasActivas = guiasActivas.filter(guia => {
            const numGuia = (guia.numero_guia || guia.id.substring(0, 8)).toLowerCase();
            const origen = (guia.sucursal || '').toLowerCase();
            const destino = getDisplayDestino(guia).toLowerCase();
            const transporte = (guia.transporte || '').toLowerCase();
            const contenido = (guia.descripcion_contenido || '').toLowerCase();
            const fecha = new Date(guia.fecha_registro).toLocaleDateString().toLowerCase();
            const estadoMap = guia._estadoMapeado;

            return numGuia.includes(sq) || origen.includes(sq) || destino.includes(sq) ||
                   transporte.includes(sq) || contenido.includes(sq) || fecha.includes(sq) || estadoMap.includes(sq);
        });
    }

    if (guiasActivas.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No se encontraron registros con los filtros aplicados.</td></tr>';
        if (cardsContainer) cardsContainer.innerHTML = '<div style="grid-column: 1/-1; text-align:center; padding: 40px; color: var(--text-muted); font-weight: 700;">No se encontraron resultados.</div>';
        document.getElementById('pag-mis-envios').innerHTML = '';
        return;
    }

    const start = (appState.currentPageMisEnvios - 1) * appState.itemsPerPageMisEnvios;
    const end = start + appState.itemsPerPageMisEnvios;
    const itemsAMostrar = guiasActivas.slice(start, end);

    itemsAMostrar.forEach((guia) => {
        const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
        const fecha = new Date(guia.fecha_registro).toLocaleDateString();
        const destStr = getDisplayDestino(guia);
        const piezasStr = pluralizarEmpaque(guia.cantidad, guia.tipo_empaque);
        const isAereo = (guia.tipo_envio || '').toUpperCase() === 'AÉREO';
        const viaBadgeHTML = guia.tipo_envio ? `<span class="via-badge">${isAereo ? '✈️ Vía Aérea' : '🚛 Vía ' + guia.tipo_envio}</span>` : '';

        const isCompletado = guia._estadoMapeado === 'completado';
        const currentUserEmail = appState.userSession?.user?.email;
        const isOwner = appState.userSession && (guia.user_id === appState.userSession.user.id || guia.creado_por === currentUserEmail);
        const isAdmin = esUsuarioAdmin();
        const canEdit = isOwner || isAdmin;
        
        let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
        if (!isCompletado && guia.gps_activo) {
            badgeEnvio += ' <span class="badge" style="background:#00E5FF; color:#0B1120; margin-left:4px;">📡 GPS EN VIVO</span>';
        }
        if (isCompletado) badgeEnvio = '<span class="badge badge-success">Completado</span>';

        let opcionesDesplegables = `<a href="#" class="btn-accion-ver" data-id="${guia.id}">👁️ Ver Detalle</a>`;
        
        if (isCompletado) {
            if (isAdmin) {
                opcionesDesplegables += `<a href="#" onclick="revertirGuia('${guia.id}'); return false;">↩️ Revertir a En Camino</a>`;
            } else {
                opcionesDesplegables += `
                    <span style="padding: 8px 15px; color: #999; font-size: 12px; display: flex; align-items: center; gap: 8px; cursor: not-allowed;">
                        🔒 Completado / Bloqueado
                    </span>
                `;
            }
        } else if (!canEdit) {
            opcionesDesplegables += `<a href="#" onclick="marcarCompletado('${guia.id}'); return false;">✅ Recibir y Completar</a>`;
        } else {
            opcionesDesplegables += `
                <a href="#" onclick="editarGuia('${guia.id}'); return false;">✏️ Editar</a>
                <a href="#" onclick="eliminarGuia('${guia.id}'); return false;">🗑️ Eliminar</a>
                <a href="#" onclick="marcarCompletado('${guia.id}'); return false;">✅ Marcar Completado</a>
            `;
        }

        const botonesAccionHTML = `
            <div class="btn-group dropdown" style="margin-right: 6px;" onclick="event.stopPropagation();">
                <button class="btn btn-info btn-sm btn-accion-ver" data-id="${guia.id}" title="Ver Detalle">👁️</button>
                <button class="btn btn-info btn-sm" onclick="toggleDropdown(event)">▼</button>
                <div class="dropdown-menu">${opcionesDesplegables}</div>
            </div>
            <div class="btn-group dropdown" onclick="event.stopPropagation();">
                <button class="btn btn-danger btn-sm btn-accion-preview-pdf" data-id="${guia.id}" title="Vista Previa / Imprimir">📄</button>
                <button class="btn btn-danger btn-sm" onclick="toggleDropdown(event)">▼</button>
                <div class="dropdown-menu" style="right: 0; left: auto; min-width: 175px;">
                    <a href="#" class="btn-accion-preview-pdf" data-id="${guia.id}">👁️ Vista Previa Etiqueta</a>
                    <a href="#" class="btn-accion-ver-pdf" data-id="${guia.id}">🖨️ Imprimir Directo</a>
                </div>
            </div>
        `;

        // 1. Fila para Modo Tabla
        const tr = document.createElement('tr');
        let checkboxTablaHTML = '';
        if (!isCompletado && !guia.gps_activo) {
            checkboxTablaHTML = `<input type="checkbox" class="chk-seleccionar-guia" data-id="${guia.id}" style="width:16px; height:16px; accent-color: var(--bg-sidebar); cursor: pointer; margin-right: 8px;" title="Seleccionar para Multi-GPS">`;
        }
        
        tr.innerHTML = `
            <td style="display: flex; align-items: center;">${checkboxTablaHTML} <b>#${numGuia}</b></td>
            <td>${guia.sucursal || '-'}</td>
            <td><b>${destStr}</b></td>
            <td><div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;"><span>${guia.transporte || '-'}</span>${viaBadgeHTML}</div></td>
            <td>
                <div style="font-weight:800; font-size:13px;">${guia.descripcion_contenido || 'S/D'}</div>
                <div style="font-size:11px; color:var(--text-muted); font-weight:700;">${piezasStr}</div>
            </td>
            <td>${fecha}</td>
            <td>${badgeEnvio}</td>
            <td style="white-space: nowrap;">${botonesAccionHTML}</td>
        `;
        tbody.appendChild(tr);

        // 2. Tarjeta para Modo Aerolínea (Idéntica a la App Móvil)
        if (cardsContainer) {
            const card = document.createElement('div');
            card.className = 'airline-card';
            card.onclick = (e) => {
                // Evitar que el clic en el checkbox abra el detalle
                if (e.target.classList.contains('chk-seleccionar-guia')) return;
                mostrarDetalle(guia.id);
            };
            
            // Checkbox para selección rápida en panel (solo si está en camino y no tiene GPS activo)
            let checkboxHTML = '';
            if (!isCompletado && !guia.gps_activo) {
                checkboxHTML = `<input type="checkbox" class="chk-seleccionar-guia" data-id="${guia.id}" style="width:18px; height:18px; accent-color: var(--bg-sidebar); cursor: pointer;" title="Seleccionar para Multi-GPS">`;
            }

            const routeStatusText = isCompletado ? 'Completado' : (isAereo ? 'En Vuelo' : 'En Carretera');
            const routeIcon = isCompletado ? '✅' : (isAereo ? '✈️' : '🚚');
            const routeColor = isCompletado ? '#00C853' : '#1CBCEC';

            card.innerHTML = `
                <div>
                    <div class="airline-card-header">
                        <div class="airline-guia-num" style="display: flex; align-items: center; gap: 8px;">
                            ${checkboxHTML} 🎫 ${numGuia}
                        </div>
                        <div style="display:flex; align-items:center; gap:6px;">
                            ${viaBadgeHTML}
                            ${badgeEnvio}
                        </div>
                    </div>
                    <div class="airline-route-box">
                        <div class="route-point">
                            <div class="rp-label">ORIGEN</div>
                            <div class="rp-city">${guia.sucursal || 'Santa Cruz'}</div>
                            <div class="rp-date">${fecha}</div>
                        </div>
                        <div class="route-center">
                            <div class="rc-status" style="color:${routeColor};">${routeStatusText}</div>
                            <div class="rc-line">
                                <hr style="border-color:${routeColor};">
                                <span>${routeIcon}</span>
                                <hr style="border-color:${routeColor};">
                            </div>
                            <div class="rc-qty">${piezasStr}</div>
                        </div>
                        <div class="route-point right">
                            <div class="rp-label">DESTINO</div>
                            <div class="rp-city">${destStr}</div>
                            <div class="rp-date">${guia.descripcion_contenido || ''}</div>
                        </div>
                    </div>
                </div>
                <div class="airline-card-footer">
                    <div class="airline-transporte">🚛 ${guia.transporte || 'S/T'}</div>
                    <div>${botonesAccionHTML}</div>
                </div>
            `;
            cardsContainer.appendChild(card);
        }
    });

    document.querySelectorAll('.btn-accion-ver').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); mostrarDetalle(e.currentTarget.getAttribute('data-id')); }));
    document.querySelectorAll('.btn-accion-preview-pdf').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); abrirVistaPreviaTicket(e.currentTarget.getAttribute('data-id')); }));
    document.querySelectorAll('.btn-accion-ver-pdf').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); imprimirGuia(e.currentTarget.getAttribute('data-id')); }));

    document.getElementById('pag-mis-envios').innerHTML = generarPaginacionHTML(guiasActivas.length, appState.currentPageMisEnvios, appState.itemsPerPageMisEnvios, 'cambiarPaginaMisEnvios');
}

