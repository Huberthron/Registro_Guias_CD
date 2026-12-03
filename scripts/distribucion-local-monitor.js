import { esUsuarioAdmin } from './app-state.js';
import { calcularRumbo, colocarCamion, colorDeCarril, crearCapaTiles, crearIconoSucursal, crearRastro } from './dl-mapa.js';
import { dlApi, prepararDatosMonitorLocal } from './distribucion-local.js';
import { cargarHistorialVisitas, formatearNombreSucursal } from './manifiestos.js';
import { etiquetaCarril } from './carriles.js';

// =========================================================================
// MONITOR EN VIVO (solo Administradores): mapa único con avance por carril
// =========================================================================
const CENTRO_INICIAL = [-17.7833, -63.1821];

const $ = id => document.getElementById(id);
const esc = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const mon = {
    capa: localStorage.getItem('ml_capa') || 'nocturno',
    unico: null,
    resumenesAbiertos: new Set(),
    historial: {
        abierto: false,
        carril: '',
        fecha: '',
        visitas: [],
        firmas: [],
        sucursales: [],
        error: '',
        cargando: false,
        requestId: 0
    },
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

function fechaLocalISO(fecha = new Date()) {
    const year = fecha.getFullYear();
    const month = String(fecha.getMonth() + 1).padStart(2, '0');
    const day = String(fecha.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatoFechaRuta(fecha) {
    const date = new Date(`${fecha}T12:00:00`);
    return Number.isNaN(date.getTime())
        ? fecha
        : new Intl.DateTimeFormat('es-BO', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

function formatoHoraRuta(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '--:--';
    const time = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const date = time
        ? new Date(2000, 0, 1, Number(time[1]), Number(time[2]), Number(time[3] || 0))
        : new Date(raw);
    return Number.isNaN(date.getTime())
        ? raw
        : new Intl.DateTimeFormat('es-BO', { hour: '2-digit', minute: '2-digit', hour12: true }).format(date);
}

function fechaHoraRuta(value, fecha) {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const time = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const parsed = time
        ? new Date(`${fecha}T${String(time[1]).padStart(2, '0')}:${time[2]}:${time[3] || '00'}`)
        : new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function duracionRuta(visitas, fecha) {
    if (!visitas.length) return '--';
    const inicio = fechaHoraRuta(visitas[0].hora_llegada || visitas[0].hora_salida, fecha);
    let fin = fechaHoraRuta(visitas[visitas.length - 1].hora_salida || visitas[visitas.length - 1].hora_llegada, fecha);
    if (!inicio || !fin) return '--';
    if (fin < inicio) fin = new Date(fin.getTime() + 24 * 60 * 60 * 1000);
    const minutos = Math.floor((fin - inicio) / 60000);
    const horas = Math.floor(minutos / 60);
    return horas ? `${horas}h ${minutos % 60}m` : `${minutos}m`;
}

function permanenciaRuta(segundos) {
    const total = Number(segundos);
    if (!Number.isFinite(total) || total <= 0) return '--';
    const minutos = Math.floor(total / 60);
    return `${minutos}m ${String(Math.floor(total % 60)).padStart(2, '0')}s`;
}

function enlaceImagen(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(raw)) return raw;
    try {
        const url = new URL(raw, location.href);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch {
        return '';
    }
}

function claveSucursal(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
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
                .bindTooltip(`${esc(etiquetaCarril(carril))} · ${i + 1}. ${esc(s.nombre)}${visitada ? ' ✔️' : ''}`, { direction: 'top', offset: [0, -12] })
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
            etiqueta: primerNombre ? `${etiquetaCarril(carril)} · ${primerNombre}` : etiquetaCarril(carril),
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

function resumenVisitas(carril) {
    const visitadas = dlApi.visitadasDe(carril);
    const sucursales = dlApi.sucursalesDelCarril(carril)
        .filter(s => String(s.estado || '').toLowerCase() === 'activo');
    return {
        visitadas: sucursales.filter(s => visitadas.has(s.id)),
        pendientes: sucursales.filter(s => !visitadas.has(s.id)),
        total: sucursales.length
    };
}

function idResumenVisitas(carril) {
    return `ml-visitas-${Array.from(carril, character => character.codePointAt(0).toString(16)).join('-')}`;
}

function renderHistorial() {
    const historia = mon.historial;
    const modal = $('ml-history-modal');
    const contenido = $('ml-history-content');
    const fechaInput = $('ml-history-date');
    if (!modal || !contenido) return;

    modal.hidden = !historia.abierto;
    modal.setAttribute('aria-hidden', String(!historia.abierto));
    if (!historia.abierto) return;

    const carriles = dlApi.carrilesVisibles();
    const indice = Math.max(0, carriles.indexOf(historia.carril));
    const empresa = dlApi.estado.asignaciones[historia.carril]?.empresa_transporte || 'Sin asignar';
    const nombreCarril = $('ml-history-lane');
    const titulo = $('ml-history-title');
    const fechaLabel = $('ml-history-date-label');
    if (nombreCarril) {
        nombreCarril.textContent = `${etiquetaCarril(historia.carril)} — ${empresa}`.toUpperCase();
        nombreCarril.style.color = colorDeCarril(indice);
    }
    if (titulo) titulo.style.setProperty('--ml-history-accent', colorDeCarril(indice));
    if (fechaInput && fechaInput.value !== historia.fecha) fechaInput.value = historia.fecha;
    if (fechaLabel) fechaLabel.textContent = formatoFechaRuta(historia.fecha);

    const estado = $('ml-history-status');
    if (estado) estado.textContent = historia.cargando ? 'Consultando visitas sincronizadas…' : '';
    if (historia.cargando) {
        contenido.innerHTML = '<div class="ml-history-loading" role="status"><span class="ml-history-spinner" aria-hidden="true"></span><strong>Cargando historial de visitas…</strong></div>';
        return;
    }
    if (historia.error) {
        contenido.innerHTML = `<div class="ml-history-error" role="alert">${esc(historia.error)}</div>`;
        return;
    }

    const visitas = historia.visitas;
    const sucursales = historia.sucursales;
    const programadas = sucursales.length || visitas.length;
    const completada = visitas.length > 0 && visitas.length >= programadas;
    const firmas = new Map(historia.firmas.map(firma => [claveSucursal(firma.sucursal), firma]));
    const visitadas = new Set(visitas.map(visita => claveSucursal(visita.sucursal_nombre || visita.sucursal)));
    const pendientes = sucursales.filter(sucursal => !visitadas.has(claveSucursal(sucursal)));
    const primera = visitas[0];
    const ultima = visitas[visitas.length - 1];
    const horaInicio = primera ? formatoHoraRuta(primera.hora_llegada || primera.hora_salida) : '--:--';
    const horaFin = ultima ? formatoHoraRuta(ultima.hora_salida || ultima.hora_llegada) : '--:--';

    contenido.innerHTML = `
        <section class="ml-history-summary" style="--ml-history-accent: ${colorDeCarril(indice)}">
            <header>
                <strong>RESUMEN DE LA JORNADA</strong>
                <span class="ml-history-status-pill ${completada ? 'is-complete' : ''}">${completada ? 'RUTA COMPLETADA' : 'EN PROCESO'}</span>
            </header>
            <div class="ml-history-kpis">
                <article><small>VISITADAS</small><strong>${visitas.length} de ${programadas}</strong></article>
                <article><small>HORA 1.ª Y ÚLTIMA</small><strong>${horaInicio} → ${horaFin}</strong></article>
                <article><small>TIEMPO TOTAL</small><strong>⏱ ${duracionRuta(visitas, historia.fecha)}</strong></article>
            </div>
            <p>👤 ${esc(visitas.find(v => v.chofer)?.chofer || dlApi.estado.ultimaPos[historia.carril]?.chofer || dlApi.sesionVigente(historia.carril)?.chofer || 'Chofer asignado')}
                · Ayudante: ${esc(visitas.find(v => v.ayudante)?.ayudante || dlApi.estado.ultimaPos[historia.carril]?.ayudante || dlApi.sesionVigente(historia.carril)?.ayudante || 'Sin ayudante')}</p>
        </section>
        <div class="ml-history-list-heading">
            <strong>⤴ ORDEN CRONOLÓGICO DE VISITAS</strong>
            <span>${visitas.length} ${visitas.length === 1 ? 'parada' : 'paradas'}</span>
        </div>
        ${visitas.length ? `
            <ol class="ml-history-stops">
                ${visitas.map((visita, index) => {
                    const nombreRaw = visita.sucursal_nombre || visita.sucursal;
                    const nombre = nombreRaw
                        ? formatearNombreSucursal(nombreRaw)
                        : `Sucursal #${index + 1}`;
                    const firma = firmas.get(claveSucursal(nombre));
                    const foto = enlaceImagen(visita.foto_fachada_url);
                    const firmaUrl = enlaceImagen(firma?.firma_url || firma?.firma_digital_url);
                    const receptor = firma?.receptor_nombre || 'Farmacéutico';
                    const cargo = firma?.receptor_ci_cargo || firma?.receptor_cargo_ci || 'Responsable';
                    return `
                        <li class="ml-history-stop ${index === 0 ? 'is-first' : ''} ${index === visitas.length - 1 ? 'is-last' : ''}">
                            <span class="ml-history-order">${index + 1}°</span>
                            <div class="ml-history-stop-copy">
                                <header><strong>${esc(nombre)}</strong><span>✓ VISITADA</span></header>
                                <p>◷ Llegada: ${esc(formatoHoraRuta(visita.hora_llegada))} <i>·</i> Salida: ${esc(formatoHoraRuta(visita.hora_salida))}</p>
                                <p>⌛ Permanencia: ${esc(permanenciaRuta(visita.permanencia_segundos))}
                                    ${foto ? ` <a href="${esc(foto)}" target="_blank" rel="noopener noreferrer">📷 Foto OK</a>` : ' <span>📷 Sin foto</span>'}</p>
                                ${firma ? `<p>✍ Firma: ${esc(receptor)} (${esc(cargo)})${firmaUrl ? ` · <a href="${esc(firmaUrl)}" target="_blank" rel="noopener noreferrer">Ver firma</a>` : ''}</p>` : '<p class="ml-history-muted">✍ Sin firma registrada</p>'}
                            </div>
                        </li>`;
                }).join('')}
            </ol>
        ` : `
            <div class="ml-history-empty">
                <span aria-hidden="true">◷</span>
                <strong>No hay visitas registradas para ${esc(etiquetaCarril(historia.carril))} el día ${esc(formatoFechaRuta(historia.fecha))}.</strong>
                <p>El chofer aún no ha confirmado visitas o no hubo ruta para esta fecha. Puedes cambiar la fecha arriba.</p>
            </div>
        `}
        ${pendientes.length ? `
            <section class="ml-history-pending">
                <strong>⏳ SUCURSALES PENDIENTES (${pendientes.length})</strong>
                <ul>${pendientes.map(sucursal => `<li>${esc(sucursal)} <span>No visitada</span></li>`).join('')}</ul>
            </section>
        ` : ''}`;
}

async function cargarHistorialAbierto() {
    const historia = mon.historial;
    const requestId = ++historia.requestId;
    historia.cargando = true;
    historia.error = '';
    renderHistorial();
    try {
        const datos = await cargarHistorialVisitas(historia.carril, historia.fecha);
        if (requestId !== historia.requestId) return;
        historia.visitas = datos.visitas;
        historia.firmas = datos.firmas;
        historia.sucursales = datos.sucursales;
    } catch (error) {
        if (requestId !== historia.requestId) return;
        historia.error = error.message || 'No se pudo cargar el historial de visitas.';
    } finally {
        if (requestId === historia.requestId) {
            historia.cargando = false;
            renderHistorial();
        }
    }
}

async function abrirHistorial(carril) {
    const fecha = fechaLocalISO();
    const fechaInput = $('ml-history-date');
    if (fechaInput) {
        fechaInput.removeAttribute('min');
        fechaInput.max = fecha;
    }
    Object.assign(mon.historial, {
        abierto: true,
        carril,
        fecha,
        visitas: [],
        firmas: [],
        sucursales: [],
        error: ''
    });
    renderHistorial();
    await cargarHistorialAbierto();
}

function cerrarHistorial() {
    mon.historial.requestId++;
    mon.historial.abierto = false;
    renderHistorial();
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

// ---------- Mapa único ----------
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
            const resumen = resumenVisitas(carril);
            const porcentaje = resumen.total
                ? Math.round((resumen.visitadas.length / resumen.total) * 100)
                : 0;
            const resumenId = idResumenVisitas(carril);
            const abierto = mon.resumenesAbiertos.has(carril);
            return `
                <div class="ml-leyenda-item">
                    <button type="button" class="ml-leyenda-toggle" data-ml-action="toggle-resumen"
                        data-carril="${esc(carril)}" aria-expanded="${abierto}" aria-controls="${resumenId}">
                        <span class="ml-punto" style="background: ${colorDeCarril(indice)};"></span>
                        <span class="ml-leyenda-titulo"><strong>${esc(etiquetaCarril(carril))}</strong>
                            <span class="ml-leyenda-estado ${est.enVivo ? 'is-live' : ''}">${est.enVivo ? '🚚 Ubicación activa' : est.texto}</span></span>
                        <span class="ml-leyenda-chevron" aria-hidden="true">${abierto ? '▲' : '▼'}</span>
                    </button>
                    <small>${esc(est.empresa)}</small>
                    <small>${lineaPersonas(est)}</small>
                    <small>🚀 ${est.velocidad.toFixed(1)} km/h · ✅ ${est.visitadas}/${est.total} · ⏱️ ${tiempoRelativo(est.pos?.ts)}</small>
                    <div class="ml-leyenda-detalle" id="${resumenId}" ${abierto ? '' : 'hidden'}>
                        <div class="ml-avance-visitas">
                            <strong>${resumen.visitadas.length} de ${resumen.total} sucursales visitadas</strong>
                            <span>${porcentaje}%</span>
                            <div class="ml-avance-barra" role="progressbar" aria-valuenow="${porcentaje}" aria-valuemin="0" aria-valuemax="100">
                                <span style="width: ${porcentaje}%"></span>
                            </div>
                        </div>
                        ${resumen.visitadas.length ? `
                            <div class="ml-visitas-grupo">
                                <strong>✅ Visitadas</strong>
                                <ul>${resumen.visitadas.map(s => `<li>${esc(s.nombre)}</li>`).join('')}</ul>
                            </div>` : ''}
                        ${resumen.pendientes.length ? `
                            <div class="ml-visitas-grupo">
                                <strong>⏳ Pendientes</strong>
                                <ul>${resumen.pendientes.map(s => `<li>${esc(s.nombre)}</li>`).join('')}</ul>
                            </div>` : ''}
                        ${resumen.total === 0 ? '<small>No hay sucursales activas asignadas a este carril.</small>' : ''}
                    </div>
                    <button type="button" class="ml-history-open" style="--ml-history-accent: ${colorDeCarril(indice)}" data-ml-action="abrir-historial" data-carril="${esc(carril)}">
                        <span>⤴ Toca para ver orden de visitas e historial</span><span aria-hidden="true">›</span>
                    </button>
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
    if (mon.unico) mon.unico.mapa.remove();
    mon.unico = null;
}

function marcarBotones() {
    document.querySelectorAll('[data-ml-layer]').forEach(b => b.classList.toggle('active', b.dataset.mlLayer === mon.capa));
    const verTodo = $('ml-btn-ver-todo');
    if (verTodo) verTodo.style.display = 'inline-flex';
}

function construir() {
    const contenedor = $('ml-contenedor');
    if (!contenedor || !window.L) return;
    destruir();
    marcarBotones();
    construirUnico(contenedor);
    renderTodo();
    if (mon.unico) mon.unico.mapa.invalidateSize();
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
    renderUnico();
}

function aplicarCapa(capa) {
    mon.capa = capa;
    localStorage.setItem('ml_capa', capa);
    marcarBotones();
    if (mon.unico) {
        mon.unico.mapa.removeLayer(mon.unico.tiles);
        mon.unico.tiles = crearCapaTiles(mon.unico.mapa, capa);
    }
}

function iniciarUnaVez() {
    if (mon.iniciado) return;
    mon.iniciado = true;
    dlApi.suscribir(renderTodo);
    setInterval(renderTodo, 10000);
    window.addEventListener('resize', () => {
        if (vistaActiva() && mon.unico) mon.unico.mapa.invalidateSize();
    });
}

export async function abrirVistaMonitorLocal() {
    if (!esUsuarioAdmin()) return;
    iniciarUnaVez();
    construir();
    await prepararDatosMonitorLocal();
    renderTodo();
}

// ---------- Eventos ----------
function mapaYCarril(el) {
    return mon.unico ? { mapa: mon.unico.mapa, carril: el.dataset.carril } : null;
}

document.addEventListener('click', event => {
    if (event.target === $('ml-history-modal')) return cerrarHistorial();
    const el = event.target.closest('[data-ml-action], [data-ml-layer], [data-ml-history-action]');
    if (!el) return;
    if (el.dataset.mlHistoryAction === 'close') return cerrarHistorial();
    if (el.dataset.mlHistoryAction === 'refresh') return cargarHistorialAbierto();
    if (el.dataset.mlHistoryAction === 'pick-date') {
        const fechaInput = $('ml-history-date');
        if (typeof fechaInput?.showPicker === 'function') fechaInput.showPicker();
        else fechaInput?.click();
        return;
    }
    if (el.dataset.mlLayer) return aplicarCapa(el.dataset.mlLayer);

    switch (el.dataset.mlAction) {
        case 'abrir-historial':
            abrirHistorial(el.dataset.carril);
            break;
        case 'toggle-resumen': {
            const carril = el.dataset.carril;
            if (!carril) break;
            if (mon.resumenesAbiertos.has(carril)) mon.resumenesAbiertos.delete(carril);
            else mon.resumenesAbiertos.add(carril);
            renderTodo();
            break;
        }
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
    if (event.target?.id !== 'ml-history-date') return;
    const fecha = event.target.value;
    if (!fecha) {
        renderHistorial();
        return;
    }
    mon.historial.fecha = fecha;
    cargarHistorialAbierto();
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mon.historial.abierto) cerrarHistorial();
});
