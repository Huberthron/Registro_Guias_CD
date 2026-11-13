import { esUsuarioAdmin } from './app-state.js';
import { calcularRumbo, colocarCamion, colorDeCarril, crearCapaTiles, crearIconoSucursal, crearRastro } from './dl-mapa.js';
import { dlApi, prepararDatosMonitorLocal } from './distribucion-local.js';

// =========================================================================
// MONITOR EN VIVO (solo Administradores): 4 paneles o todos los carriles en un mapa
// =========================================================================
const PANELES = 4;
const COLOR_PANEL = '#1CBCEC';
const CENTRO_INICIAL = [-17.7833, -63.1821];

const $ = id => document.getElementById(id);
const esc = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function leerLista(clave) {
    try {
        const lista = JSON.parse(localStorage.getItem(clave) || '[]');
        return Array.isArray(lista) ? lista : [];
    } catch (e) {
        return [];
    }
}

const mon = {
    modo: localStorage.getItem('ml_modo') === 'unico' ? 'unico' : 'cuadricula',
    capa: localStorage.getItem('ml_capa') || 'nocturno',
    asignados: leerLista('ml_carriles'),
    paneles: [],
    unico: null,
    iniciado: false
};

function vistaActiva() {
    return Boolean($('view-monitor-local')?.classList.contains('active'));
}

function tiempoRelativo(ts) {
    if (!ts) return 'Sin señal';
    const seg = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (seg < 60) return `hace ${seg} s`;
    if (seg < 3600) return `hace ${Math.round(seg / 60)} min`;
    return `hace ${Math.round(seg / 3600)} h`;
}

// ---------- Datos de cada carril ----------
function estadoCarril(carril) {
    const dl = dlApi.estado;
    const pos = dl.ultimaPos[carril];
    const sesion = dlApi.sesionVigente(carril);
    const activas = dlApi.sucursalesDelCarril(carril).filter(s => String(s.estado || '').toLowerCase() === 'activo');
    const visitadas = dlApi.visitadasDe(carril);
    const enVivo = dlApi.enVivo(carril);
    const esperando = !enVivo && Boolean(sesion);

    return {
        pos,
        enVivo,
        esperando,
        puedeDetener: Boolean(dl.sesiones[carril]?.activo),
        chofer: pos?.chofer || sesion?.chofer || '',
        ayudante: pos?.ayudante || sesion?.ayudante || '',
        velocidad: enVivo && pos ? Number(pos.speed || 0) : 0,
        visitadas: activas.filter(s => visitadas.has(s.id)).length,
        total: activas.length,
        empresa: dl.asignaciones[carril]?.empresa_transporte || 'Sin asignar',
        etiqueta: enVivo || esperando ? '🟢' : '⚪',
        texto: enVivo ? '🟢 En ruta (GPS en vivo)' : esperando ? '🟡 Esperando ubicación' : pos ? '🟠 Detenido / sin señal' : '⚪ En espera'
    };
}

function lineaPersonas(est) {
    if (!est.chofer) return 'Sin transmisión activa';
    return `👤 ${esc(est.chofer)}${est.ayudante ? ` · 👷 ${esc(est.ayudante)}` : ''}`;
}

// ---------- Mapas ----------
function crearMapa(contenedor) {
    const mapa = L.map(contenedor, { zoomControl: true, attributionControl: false }).setView(CENTRO_INICIAL, 12);
    // Si el usuario mueve o acerca el mapa, deja de reencuadrar solo hasta que pulse "ver carril"
    ['pointerdown', 'wheel'].forEach(tipo => contenedor.addEventListener(tipo, () => { mapa._manual = true; }, { passive: true }));
    const mapaCtx = { mapa, tiles: crearCapaTiles(mapa, mon.capa) };
    L.marker(dlApi.centro, {
        icon: L.divIcon({ className: '', html: '<div class="uber-pin-endpoint">🏭</div>', iconSize: [36, 36], iconAnchor: [18, 18] }),
        zIndexOffset: 500
    }).bindTooltip('CEDIS · punto de partida', { direction: 'top', offset: [0, -14] }).addTo(mapa);
    return mapaCtx;
}

function nuevoCtx(mapa) {
    return { mapa, grupo: L.layerGroup().addTo(mapa), rastro: null, marker: null, firma: '', rumbo: 0 };
}

function limpiarCtx(ctx) {
    ctx.grupo.clearLayers();
    if (ctx.rastro) ctx.mapa.removeLayer(ctx.rastro);
    if (ctx.marker) ctx.mapa.removeLayer(ctx.marker);
    ctx.rastro = null;
    ctx.marker = null;
    ctx.firma = '';
    ctx.rumbo = 0;
}

// Dibuja sucursales, rastro segmentado y camión de un carril sobre un mapa
function pintarCarril(ctx, carril, color) {
    const dl = dlApi.estado;
    const visitadas = dlApi.visitadasDe(carril);
    const lista = dlApi.sucursalesDelCarril(carril);
    const firma = [color, ...lista.map(s => `${s.id}:${s.latitud}:${s.longitud}:${s.estado}:${visitadas.has(s.id) ? 1 : 0}`)].join('|');

    if (ctx.firma !== firma) {
        ctx.firma = firma;
        ctx.grupo.clearLayers();
        const activas = lista.filter(s => String(s.estado || '').toLowerCase() === 'activo');
        const ruta = [dlApi.centro, ...activas.map(s => [Number(s.latitud), Number(s.longitud)])];
        if (ruta.length > 1) L.polyline(ruta, { color, weight: 3, opacity: 0.45, dashArray: '2 9', lineCap: 'round' }).addTo(ctx.grupo);
        lista.forEach((s, i) => {
            const inactiva = String(s.estado || '').toLowerCase() !== 'activo';
            const visitada = visitadas.has(s.id);
            const clase = inactiva ? 'inactiva' : visitada ? 'visitada' : 'pendiente';
            L.marker([Number(s.latitud), Number(s.longitud)], { icon: crearIconoSucursal(i + 1, clase, color) })
                .bindTooltip(`${esc(carril)} · ${i + 1}. ${esc(s.nombre)}${visitada ? ' ✔️' : ''}`, { direction: 'top', offset: [0, -12] })
                .addTo(ctx.grupo);
        });
    }

    const rastro = dl.rastros[carril] || [];
    if (rastro.length > 1) {
        if (!ctx.rastro) ctx.rastro = crearRastro(ctx.mapa, rastro, color);
        else ctx.rastro.setLatLngs(rastro);
    } else if (ctx.rastro) {
        ctx.mapa.removeLayer(ctx.rastro);
        ctx.rastro = null;
    }

    const est = estadoCarril(carril);
    if (est.pos && est.pos.lat != null) {
        ctx.rumbo = calcularRumbo(rastro, est.pos, ctx.rumbo);
        const primerNombre = est.chofer.split(' ')[0];
        ctx.marker = colocarCamion(ctx.mapa, ctx.marker, {
            lat: est.pos.lat,
            lng: est.pos.lng,
            enVivo: est.enVivo,
            etiqueta: primerNombre ? `${carril} · ${primerNombre}` : carril,
            rumbo: ctx.rumbo,
            color
        });
    } else if (ctx.marker) {
        ctx.mapa.removeLayer(ctx.marker);
        ctx.marker = null;
    }
}

function puntosDelCarril(carril) {
    const puntos = [dlApi.centro];
    dlApi.sucursalesDelCarril(carril)
        .filter(s => String(s.estado || '').toLowerCase() === 'activo')
        .forEach(s => puntos.push([Number(s.latitud), Number(s.longitud)]));
    const pos = dlApi.estado.ultimaPos[carril];
    if (pos?.lat != null) puntos.push([pos.lat, pos.lng]);
    return puntos;
}

function ajustarA(mapa, puntos) {
    mapa._manual = false;
    if (puntos.length > 1) mapa.fitBounds(L.latLngBounds(puntos).pad(0.15), { maxZoom: 16, animate: false });
    else mapa.setView(dlApi.centro, 13, { animate: false });
}

// Mantiene a la vista los camiones en ruta, salvo que el usuario esté explorando el mapa
function seguirSiSale(mapa, carriles) {
    if (mapa._manual) return;
    const limites = mapa.getBounds().pad(-0.08);
    const sale = carriles.some(c => {
        const est = estadoCarril(c);
        return est.enVivo && est.pos?.lat != null && !limites.contains([est.pos.lat, est.pos.lng]);
    });
    if (!sale) return;
    mapa.fitBounds(L.latLngBounds(carriles.flatMap(puntosDelCarril)).pad(0.15), { maxZoom: 16, animate: false });
}

function centrarEnCamion(mapa, carril) {
    const pos = dlApi.estado.ultimaPos[carril];
    if (pos?.lat == null) return alert('Aún no hay señal GPS de este carril.');
    mapa.setView([pos.lat, pos.lng], 16, { animate: true });
    mapa._manual = true;
}

// ---------- Modo 4 paneles ----------
function resolverAsignacion() {
    const todos = dlApi.carrilesVisibles();
    const usados = new Set();
    const elegidos = Array.from({ length: PANELES }, (_, i) => {
        const c = mon.asignados[i];
        if (c && todos.includes(c) && !usados.has(c)) {
            usados.add(c);
            return c;
        }
        return null;
    });
    return elegidos.map(c => {
        if (c) return c;
        const libre = todos.find(x => !usados.has(x));
        if (libre) usados.add(libre);
        return libre || '';
    });
}

function htmlPanel(i) {
    return `
        <div class="ml-panel">
            <div class="ml-panel-head">
                <select class="form-control ml-select" data-ml-panel="${i}" title="Carril de este panel"></select>
                <span class="gps-pill" id="ml-estado-${i}">⚪ En espera</span>
                <div class="ml-panel-acciones">
                    <button type="button" class="btn btn-volver btn-sm" data-ml-action="ver-carril" data-panel="${i}" title="Ver carril completo">🗺️</button>
                    <button type="button" class="btn btn-volver btn-sm" data-ml-action="centrar" data-panel="${i}" title="Centrar en el camión">🎯</button>
                    <button type="button" class="btn btn-danger btn-sm" id="ml-stop-${i}" data-ml-action="detener" data-panel="${i}" style="display: none;" title="Detener el GPS de este carril">⏹️ Detener</button>
                </div>
            </div>
            <div class="ml-panel-info" id="ml-info-${i}"></div>
            <div class="ml-mapa" id="ml-mapa-${i}"></div>
        </div>`;
}

function construirCuadricula(contenedor) {
    const carriles = resolverAsignacion();
    contenedor.innerHTML = `<div class="ml-grid">${carriles.map((_, i) => htmlPanel(i)).join('')}</div>`;
    mon.paneles = carriles.map((carril, i) => {
        const { mapa, tiles } = crearMapa($(`ml-mapa-${i}`));
        return { i, carril, mapa, tiles, ctx: nuevoCtx(mapa), ajustado: false, opciones: '' };
    });
}

function renderPanel(p) {
    const todos = dlApi.carrilesVisibles();
    const opciones = todos.length
        ? todos.map(c => `<option value="${esc(c)}">${estadoCarril(c).etiqueta} ${esc(c)} — ${esc(estadoCarril(c).empresa)}</option>`).join('')
        : '<option value="">Sin carriles</option>';
    const select = document.querySelector(`.ml-select[data-ml-panel="${p.i}"]`);
    if (select && p.opciones !== opciones) {
        p.opciones = opciones;
        select.innerHTML = opciones;
    }
    if (select) select.value = p.carril || '';

    const estadoEl = $(`ml-estado-${p.i}`);
    const infoEl = $(`ml-info-${p.i}`);
    const stopEl = $(`ml-stop-${p.i}`);
    if (!p.carril) {
        if (estadoEl) { estadoEl.className = 'gps-pill'; estadoEl.textContent = '⚪ Sin carril'; }
        if (infoEl) infoEl.textContent = 'No hay un carril para mostrar en este panel.';
        if (stopEl) stopEl.style.display = 'none';
        return;
    }

    const est = estadoCarril(p.carril);
    if (estadoEl) {
        estadoEl.className = est.enVivo ? 'gps-pill live' : 'gps-pill';
        estadoEl.textContent = est.texto;
    }
    if (infoEl) {
        infoEl.innerHTML = `<span>${lineaPersonas(est)}</span>
            <span>🚀 ${est.velocidad.toFixed(1)} km/h</span>
            <span>✅ ${est.visitadas}/${est.total}</span>
            <span>⏱️ ${tiempoRelativo(est.pos?.ts)}</span>`;
    }
    if (stopEl) stopEl.style.display = est.puedeDetener ? 'inline-flex' : 'none';

    pintarCarril(p.ctx, p.carril, COLOR_PANEL);
    if (!p.ajustado) {
        p.ajustado = true;
        ajustarA(p.mapa, puntosDelCarril(p.carril));
    } else {
        seguirSiSale(p.mapa, [p.carril]);
    }
}

function cambiarCarrilPanel(i, carril) {
    const panel = mon.paneles[i];
    if (!panel || panel.carril === carril) return;
    // Si el carril ya se mostraba en otro panel, intercambian posiciones
    const otro = mon.paneles.find(p => p.carril === carril && p.i !== i);
    if (otro) {
        otro.carril = panel.carril;
        limpiarCtx(otro.ctx);
        otro.ajustado = false;
    }
    panel.carril = carril;
    limpiarCtx(panel.ctx);
    panel.ajustado = false;
    mon.asignados = mon.paneles.map(p => p.carril);
    localStorage.setItem('ml_carriles', JSON.stringify(mon.asignados));
    renderTodo();
}

// ---------- Modo mapa único ----------
function construirUnico(contenedor) {
    contenedor.innerHTML = `
        <div class="ml-unico">
            <div class="ml-mapa ml-mapa-grande" id="ml-mapa-unico"></div>
            <div class="ml-leyenda" id="ml-leyenda"></div>
        </div>`;
    const { mapa, tiles } = crearMapa($('ml-mapa-unico'));
    mon.unico = { mapa, tiles, ctxs: {}, ajustado: false, leyenda: '' };
}

function renderUnico() {
    const u = mon.unico;
    if (!u) return;
    const carriles = dlApi.carrilesVisibles();

    Object.keys(u.ctxs).filter(c => !carriles.includes(c)).forEach(c => {
        limpiarCtx(u.ctxs[c]);
        u.ctxs[c].mapa.removeLayer(u.ctxs[c].grupo);
        delete u.ctxs[c];
    });

    carriles.forEach((carril, indice) => {
        if (!u.ctxs[carril]) u.ctxs[carril] = nuevoCtx(u.mapa);
        pintarCarril(u.ctxs[carril], carril, colorDeCarril(indice));
    });

    if (!u.ajustado && carriles.length) {
        u.ajustado = true;
        ajustarA(u.mapa, carriles.flatMap(puntosDelCarril));
    } else {
        seguirSiSale(u.mapa, carriles);
    }

    const html = carriles.length
        ? carriles.map((carril, indice) => {
            const est = estadoCarril(carril);
            return `
                <div class="ml-leyenda-item">
                    <div class="ml-leyenda-titulo">
                        <span class="ml-punto" style="background: ${colorDeCarril(indice)};"></span>
                        <strong>${esc(carril)}</strong>
                        <span class="ml-leyenda-estado">${est.texto}</span>
                    </div>
                    <small>${esc(est.empresa)}</small>
                    <small>${lineaPersonas(est)}</small>
                    <small>🚀 ${est.velocidad.toFixed(1)} km/h · ✅ ${est.visitadas}/${est.total} · ⏱️ ${tiempoRelativo(est.pos?.ts)}</small>
                    <div class="ml-leyenda-acciones">
                        <button type="button" class="btn btn-volver btn-sm" data-ml-action="centrar" data-carril="${esc(carril)}" title="Centrar en el camión">🎯</button>
                        <button type="button" class="btn btn-volver btn-sm" data-ml-action="ver-carril" data-carril="${esc(carril)}" title="Ver carril completo">🗺️</button>
                        ${est.puedeDetener ? `<button type="button" class="btn btn-danger btn-sm" data-ml-action="detener" data-carril="${esc(carril)}">⏹️ Detener</button>` : ''}
                    </div>
                </div>`;
        }).join('')
        : '<p style="color: var(--text-muted); font-size: 13px;">No hay carriles para mostrar.</p>';
    const leyenda = $('ml-leyenda');
    if (leyenda && u.leyenda !== html) {
        u.leyenda = html;
        leyenda.innerHTML = html;
    }
}

// ---------- Estructura general ----------
function destruir() {
    [...mon.paneles, mon.unico].filter(Boolean).forEach(x => x.mapa.remove());
    mon.paneles = [];
    mon.unico = null;
}

function marcarBotones() {
    document.querySelectorAll('[data-ml-modo]').forEach(b => b.classList.toggle('active', b.dataset.mlModo === mon.modo));
    document.querySelectorAll('[data-ml-layer]').forEach(b => b.classList.toggle('active', b.dataset.mlLayer === mon.capa));
    const verTodo = $('ml-btn-ver-todo');
    if (verTodo) verTodo.style.display = mon.modo === 'unico' ? 'inline-flex' : 'none';
}

function construir() {
    const contenedor = $('ml-contenedor');
    if (!contenedor || !window.L) return;
    destruir();
    marcarBotones();
    if (mon.modo === 'cuadricula') construirCuadricula(contenedor);
    else construirUnico(contenedor);
    renderTodo();
    [...mon.paneles, mon.unico].filter(Boolean).forEach(x => x.mapa.invalidateSize());
}

function renderResumen() {
    const carriles = dlApi.carrilesVisibles();
    const enVivo = carriles.filter(c => estadoCarril(c).enVivo || estadoCarril(c).esperando).length;
    const el = $('ml-resumen');
    if (el) {
        el.innerHTML = `<span class="gps-pill ${enVivo ? 'live' : ''}">📡 ${enVivo} de ${carriles.length} carriles transmitiendo</span>
            <span class="gps-pill">🕒 ${new Date().toLocaleTimeString('es-BO')}</span>`;
    }
}

function renderTodo() {
    if (!vistaActiva()) return;
    renderResumen();
    if (mon.modo === 'cuadricula') mon.paneles.forEach(renderPanel);
    else renderUnico();
}

function aplicarCapa(capa) {
    mon.capa = capa;
    localStorage.setItem('ml_capa', capa);
    marcarBotones();
    [...mon.paneles, mon.unico].filter(Boolean).forEach(x => {
        x.mapa.removeLayer(x.tiles);
        x.tiles = crearCapaTiles(x.mapa, capa);
    });
}

function cambiarModo(modo) {
    if (mon.modo === modo) return;
    mon.modo = modo;
    localStorage.setItem('ml_modo', modo);
    construir();
}

function iniciarUnaVez() {
    if (mon.iniciado) return;
    mon.iniciado = true;
    dlApi.suscribir(renderTodo);
    setInterval(renderTodo, 10000);
    window.addEventListener('resize', () => {
        if (vistaActiva()) [...mon.paneles, mon.unico].filter(Boolean).forEach(x => x.mapa.invalidateSize());
    });
}

export async function abrirVistaMonitorLocal() {
    if (!esUsuarioAdmin()) return;
    iniciarUnaVez();
    construir();
    await prepararDatosMonitorLocal();
    // Con los carriles ya cargados, los paneles sin asignar toman el siguiente carril disponible
    const cambioAsignacion = mon.modo === 'cuadricula' && resolverAsignacion().some((c, i) => c !== mon.paneles[i]?.carril);
    if (cambioAsignacion) construir();
    else renderTodo();
}

// ---------- Eventos ----------
function mapaYCarril(el) {
    if (el.dataset.panel !== undefined) {
        const p = mon.paneles[Number(el.dataset.panel)];
        return p ? { mapa: p.mapa, carril: p.carril } : null;
    }
    return mon.unico ? { mapa: mon.unico.mapa, carril: el.dataset.carril } : null;
}

document.addEventListener('click', event => {
    const el = event.target.closest('[data-ml-action], [data-ml-modo], [data-ml-layer]');
    if (!el) return;
    if (el.dataset.mlModo) return cambiarModo(el.dataset.mlModo);
    if (el.dataset.mlLayer) return aplicarCapa(el.dataset.mlLayer);

    switch (el.dataset.mlAction) {
        case 'refrescar':
            prepararDatosMonitorLocal().then(renderTodo);
            break;
        case 'ver-todo':
            if (mon.unico) ajustarA(mon.unico.mapa, dlApi.carrilesVisibles().flatMap(puntosDelCarril));
            break;
        case 'ver-carril': {
            const destino = mapaYCarril(el);
            if (destino?.carril) ajustarA(destino.mapa, puntosDelCarril(destino.carril));
            break;
        }
        case 'centrar': {
            const destino = mapaYCarril(el);
            if (destino?.carril) centrarEnCamion(destino.mapa, destino.carril);
            break;
        }
        case 'detener': {
            const destino = mapaYCarril(el);
            if (destino?.carril) dlApi.detenerGpsRemoto(destino.carril);
            break;
        }
    }
});

document.addEventListener('change', event => {
    const select = event.target.closest?.('.ml-select');
    if (select) cambiarCarrilPanel(Number(select.dataset.mlPanel), select.value);
});
