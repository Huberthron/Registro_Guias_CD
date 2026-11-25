import { appState, esUsuarioAdmin, supabaseClient } from './app-state.js';

const TABLE_MANIFIESTOS = 'manifiesto_contenedores_local';
const TABLE_FIRMAS = 'recepcion_firmas_sucursal';
const $ = id => document.getElementById(id);

const state = {
    rows: [],
    firma: null,
    firmaPuntos: 0,
    drawing: false,
    stream: null,
    scanFrame: 0,
    initialized: false
};

function hoy() {
    const ahora = new Date();
    return `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
}

function escapar(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

function normalizar(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}

function claveCarril(value) {
    const text = normalizar(value);
    const number = text.match(/\d+/)?.[0];
    return number ? `CARRIL${number}` : text.replace(/[^A-Z0-9]/g, '');
}

function variantesCarril(value) {
    const number = normalizar(value).match(/\d+/)?.[0];
    return number ? [...new Set([value, `CARRIL ${number}`, `C${number}`, `PUERTA ${number}`])] : [value];
}

function cantidad(n, singular, plural) {
    return `${n} ${n === 1 ? singular : plural}`;
}

function claveLocal(carril, fecha) {
    return `manifest-cache-${encodeURIComponent(carril)}-${fecha}`;
}

function mensaje(id, text, kind = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind;
}

function guardarCache(carril, fecha, rows) {
    try {
        localStorage.setItem(claveLocal(carril, fecha), JSON.stringify(rows));
    } catch (error) {
        console.warn('No se pudo guardar la caché del manifiesto:', error);
    }
}

function leerCache(carril, fecha) {
    try {
        const value = localStorage.getItem(claveLocal(carril, fecha));
        const rows = value ? JSON.parse(value) : [];
        return Array.isArray(rows) ? rows : [];
    } catch (error) {
        console.warn('No se pudo leer la caché del manifiesto:', error);
        return [];
    }
}

function nombreUsuario() {
    return appState.perfilUsuario?.nombre_completo
        || appState.userSession?.user?.user_metadata?.nombre_completo
        || appState.userSession?.user?.email
        || 'Usuario';
}

function carrilActual() {
    return $('dl-select-carril')?.value?.trim() || '';
}

function fechaChecklist() {
    return $('dl-checklist-date')?.value || hoy();
}

function datosHoja(file) {
    if (!window.XLSX) throw new Error('No se pudo cargar el lector de Excel. Recarga la página e inténtalo nuevamente.');
    return file.arrayBuffer().then(buffer => {
        const workbook = window.XLSX.read(buffer, { type: 'array', raw: false, cellDates: false });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) throw new Error('El archivo no contiene hojas de cálculo.');
        return window.XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], {
            header: 1,
            raw: false,
            defval: ''
        });
    });
}

function identificarColumnas(rows) {
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
        const headers = rows[r].map(normalizar);
        const indexOf = predicate => headers.findIndex(predicate);
        const contenedor = indexOf(col => /CONTENEDOR|BULT|CODIGO|PAQUETE|CAJA|BARCODE|NRO CONT|NUM CONT/.test(col));
        const sucursal = indexOf(col => /SUCURSAL|DESTINO|FARMACIA|TIENDA|PDV|PUNTO|AGENCIA|CLIENTE/.test(col));
        const entrega = indexOf(col => /ENTREGA|PEDIDO|ORDEN|GUIA|DOC|NRO|NUMERO/.test(col) && !/CONTENEDOR/.test(col));
        const carril = indexOf(col => /PUERTA|CARRIL|ANDEN|RUTA|ZONA|LINEA/.test(col));
        const despacho = indexOf(col => /DETALLE|MATERIAL|DESPACHO|DESCRIP|OBSERV|PRODUC|CONTENIDO|TIPO/.test(col));
        const fecha = indexOf(col => /FECHA|DATE|DIA/.test(col));
        if ((contenedor >= 0 || entrega >= 0) && (sucursal >= 0 || carril >= 0)) {
            return { row: r, carril, sucursal, entrega, contenedor, despacho, fecha };
        }
    }
    return { row: 0, contenedor: 0, entrega: 1, sucursal: 2, despacho: 3, carril: 4, fecha: 5 };
}

function normalizarFecha(value, fallback) {
    if (!value) return fallback;
    const text = String(value).trim();
    const match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (match) {
        const year = match[3].length === 2 ? `20${match[3]}` : match[3];
        return `${year}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    }
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    return fallback;
}

function parsearFilas(rows, fechaDefecto) {
    if (!rows.length) throw new Error('El archivo está vacío.');
    const columns = identificarColumnas(rows);
    const value = (row, index) => index >= 0 ? String(row[index] ?? '').trim() : '';
    const resultado = [];

    for (let i = columns.row + 1; i < rows.length; i++) {
        const row = rows[i] || [];
        if (row.every(cell => String(cell ?? '').trim() === '')) continue;
        const carrilRaw = value(row, columns.carril);
        const sucursal = value(row, columns.sucursal) || 'SUCURSAL DESCONOCIDA';
        const entrega = value(row, columns.entrega).replaceAll('#', '') || '640000';
        const numeroRaw = value(row, columns.contenedor);
        let carril = 'CARRIL 1';
        const carrilCompacto = normalizar(carrilRaw).replace(/\s/g, '');
        if (carrilCompacto.includes('PUERTA') || carrilCompacto.includes('CARRIL')) {
            const numero = carrilCompacto.replace(/\D/g, '');
            if (numero) carril = `CARRIL ${numero}`;
        } else if (carrilRaw) {
            const numero = carrilRaw.replace(/\D/g, '');
            carril = numero ? `CARRIL ${numero}` : normalizar(carrilRaw);
        }
        resultado.push({
            carril,
            sucursal,
            numero_entrega: entrega,
            numero_contenedor: (numeroRaw || (entrega !== '640000' ? `CONT-${entrega}-${i + 1}` : `BULT-${i + 1}`)).toUpperCase(),
            despacho: (value(row, columns.despacho) || 'INSUMOS VARIOS').toUpperCase(),
            fecha: normalizarFecha(value(row, columns.fecha), fechaDefecto),
            estado: 'Pendiente',
            es_extra: false
        });
    }
    if (!resultado.length) throw new Error('No se encontraron filas de contenedores debajo de los encabezados.');
    return resultado;
}

function renderPreview(rows) {
    const container = $('dl-manifest-preview');
    if (!container) return;
    const preview = rows.slice(0, 100);
    container.innerHTML = `
        <div class="gps-pill">📦 ${cantidad(rows.length, 'contenedor', 'contenedores')} · ${cantidad(new Set(rows.map(row => row.carril)).size, 'carril', 'carriles')} · ${cantidad(new Set(rows.map(row => row.sucursal)).size, 'sucursal', 'sucursales')}</div>
        ${preview.map(row => `
            <div class="dl-manifest-row">
                <div class="dl-manifest-main"><strong>${escapar(row.numero_contenedor)} · ${escapar(row.sucursal)}</strong>
                <small>${escapar(row.carril)} · Entrega ${escapar(row.numero_entrega)} · ${escapar(row.despacho)}</small></div>
                <span class="gps-pill">${escapar(row.fecha)}</span>
            </div>`).join('')}
        ${rows.length > preview.length ? `<p class="dl-manifest-status">Vista previa de ${preview.length} de ${rows.length} filas.</p>` : ''}
    `;
}

async function importarArchivo(file) {
    const button = $('dl-manifest-publish');
    state.rows = [];
    if (button) button.disabled = true;
    $('dl-manifest-preview').innerHTML = '';
    if (!file) return;
    try {
        mensaje('dl-manifest-admin-status', 'Leyendo planilla…');
        const rows = await datosHoja(file);
        state.rows = parsearFilas(rows, $('dl-manifest-date').value || hoy());
        renderPreview(state.rows);
        if (button) button.disabled = false;
        mensaje('dl-manifest-admin-status', `Planilla lista: ${cantidad(state.rows.length, 'contenedor', 'contenedores')}.`, 'success');
    } catch (error) {
        console.error('Error procesando manifiesto:', error);
        mensaje('dl-manifest-admin-status', error.message || 'No se pudo procesar la planilla.', 'error');
    }
}

async function publicarManifiesto() {
    if (!state.rows.length) return;
    const button = $('dl-manifest-publish');
    button.disabled = true;
    mensaje('dl-manifest-admin-status', 'Publicando manifiesto…');
    try {
        const { data: carriles, error: carrilesError } = await supabaseClient
            .from('asignacion_carriles')
            .select('carril');
        if (carrilesError) throw carrilesError;
        const carrilCanonico = new Map((carriles || []).map(item => [claveCarril(item.carril), item.carril]));
        const sinAsignar = [...new Set(state.rows.map(row => row.carril).filter(carril => !carrilCanonico.has(claveCarril(carril))))];
        if (sinAsignar.length) {
            throw new Error(`Crea o asigna primero estos carriles en Distribución Local: ${sinAsignar.join(', ')}`);
        }
        state.rows = state.rows.map(row => ({ ...row, carril: carrilCanonico.get(claveCarril(row.carril)) }));
        renderPreview(state.rows);
        let published = 0;
        for (let start = 0; start < state.rows.length; start += 100) {
            const batch = state.rows.slice(start, start + 100);
            const { error } = await supabaseClient.from(TABLE_MANIFIESTOS).upsert(batch, {
                onConflict: 'carril,fecha,numero_contenedor'
            });
            if (error) throw new Error(`Lote ${Math.floor(start / 100) + 1}; ya se publicaron ${published} filas. ${error.message}`);
            published += batch.length;
        }
        for (const fecha of new Set(state.rows.map(row => row.fecha))) {
            for (const carril of new Set(state.rows.filter(row => row.fecha === fecha).map(row => row.carril))) {
                guardarCache(carril, fecha, state.rows.filter(row => row.fecha === fecha && row.carril === carril));
            }
        }
        mensaje('dl-manifest-admin-status', `Manifiesto publicado: ${cantidad(state.rows.length, 'contenedor', 'contenedores')}.`, 'success');
        await cargarResumenManifiestos();
        await cargarChecklist();
    } catch (error) {
        console.error('Error publicando manifiesto:', error);
        mensaje('dl-manifest-admin-status', `No se pudo publicar el manifiesto: ${error.message || error}`, 'error');
    } finally {
        button.disabled = false;
    }
}

async function cargarResumenManifiestos() {
    const container = $('dl-manifest-history');
    if (!container) return;
    container.textContent = 'Cargando planillas…';
    const [manifiestos, firmas] = await Promise.all([
        supabaseClient
        .from(TABLE_MANIFIESTOS)
        .select('fecha, carril, sucursal, numero_contenedor')
        .order('fecha', { ascending: false })
        .limit(2000),
        supabaseClient
            .from(TABLE_FIRMAS)
            .select('fecha, carril, sucursal, receptor_nombre, receptor_ci_cargo, total_contenedores, contenedores_entregados, cerrado_por, fecha_hora_cierre')
            .order('fecha_hora_cierre', { ascending: false })
            .limit(500)
    ]);
    if (manifiestos.error) {
        container.textContent = `No se pudo cargar el resumen de planillas: ${manifiestos.error.message}`;
        return;
    }
    const grouped = new Map();
    for (const row of manifiestos.data || []) {
        const key = `${row.fecha}|${row.carril}`;
        const summary = grouped.get(key) || { fecha: row.fecha, carril: row.carril, total: 0, sucursales: new Set() };
        summary.total++;
        summary.sucursales.add(row.sucursal);
        grouped.set(key, summary);
    }
    const planillas = [...grouped.values()].slice(0, 30);
    container.innerHTML = `<strong>Planillas cargadas</strong><div class="dl-manifest-list">${
        planillas.map(item => `
            <div class="dl-manifest-row"><div class="dl-manifest-main">
                <strong>${escapar(item.fecha)} · ${escapar(item.carril)}</strong>
                <small>${item.total} contenedores · ${item.sucursales.size} sucursales</small>
            </div><button type="button" class="btn btn-danger btn-sm" data-manifest-action="delete-manifest" data-date="${escapar(item.fecha)}">Eliminar fecha</button></div>`).join('') || '<p>No hay manifiestos publicados.</p>'
    }</div><strong>Recepciones firmadas</strong><div class="dl-manifest-list">${
        firmas.error
            ? `<p class="dl-manifest-status">No se pudo cargar el historial de firmas: ${escapar(firmas.error.message)}</p>`
            : (firmas.data || []).map(item => `
                <div class="dl-manifest-row"><div class="dl-manifest-main">
                    <strong>${escapar(item.fecha)} · ${escapar(item.carril)} · ${escapar(item.sucursal)}</strong>
                    <small>Recibió ${escapar(item.receptor_nombre)}${item.receptor_ci_cargo ? ` (${escapar(item.receptor_ci_cargo)})` : ''} · ${item.contenedores_entregados}/${item.total_contenedores} contenedores · ${escapar(item.cerrado_por || 'Usuario')}</small>
                </div></div>`).join('') || '<p>No hay recepciones firmadas.</p>'
    }</div>`;
}

async function eliminarManifiesto(fecha) {
    if (!esUsuarioAdmin()) return;
    const firmas = await supabaseClient.from(TABLE_FIRMAS).select('id').eq('fecha', fecha).limit(1);
    if (firmas.error) {
        mensaje('dl-manifest-admin-status', `No se pudo comprobar el historial antes de eliminar: ${firmas.error.message}`, 'error');
        return;
    }
    if (firmas.data?.length) {
        mensaje('dl-manifest-admin-status', 'La planilla no se puede eliminar porque ya tiene recepciones firmadas.', 'error');
        return;
    }
    if (!window.confirm(`¿Eliminar todos los manifiestos de la fecha ${fecha}? Esta acción no se puede deshacer.`)) return;
    const { error } = await supabaseClient.from(TABLE_MANIFIESTOS).delete().eq('fecha', fecha);
    if (error) {
        mensaje('dl-manifest-admin-status', `No se pudo eliminar la planilla: ${error.message}`, 'error');
        return;
    }
    Object.keys(localStorage).filter(key => key.startsWith('manifest-cache-') && key.endsWith(encodeURIComponent(fecha)))
        .forEach(key => localStorage.removeItem(key));
    mensaje('dl-manifest-admin-status', `Planillas del ${fecha} eliminadas.`, 'success');
    await cargarResumenManifiestos();
}

async function cargarChecklist() {
    const carril = carrilActual();
    const fecha = fechaChecklist();
    if (!carril) {
        mensaje('dl-checklist-status', 'No tienes un carril disponible para consultar.', 'error');
        return;
    }
    mensaje('dl-checklist-status', 'Cargando checklist…');
    $('dl-manifest-route-summary').textContent = `${carril} · ${fecha}`;

    const { data, error } = await supabaseClient
        .from(TABLE_MANIFIESTOS)
        .select('*')
        .in('carril', variantesCarril(carril.toUpperCase()))
        .eq('fecha', fecha)
        .order('id', { ascending: true });

    if (error) {
        console.error('Error cargando checklist:', error);
        state.rows = leerCache(carril, fecha);
        if (!state.rows.length) {
            mensaje('dl-checklist-status', `No se pudo cargar el checklist: ${error.message}`, 'error');
            renderChecklist();
            return;
        }
        mensaje('dl-checklist-status', `Sin conexión al servidor. Mostrando ${cantidad(state.rows.length, 'registro', 'registros')} guardados en este dispositivo.`, 'error');
    } else {
        state.rows = data || [];
        guardarCache(carril, fecha, state.rows);
        mensaje('dl-checklist-status', state.rows.length ? `${cantidad(state.rows.length, 'contenedor', 'contenedores')} cargados.` : 'No hay manifiesto para este carril y fecha.');
    }

    const branches = [...new Set(state.rows.map(row => row.sucursal).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    const select = $('dl-checklist-branch');
    const current = select.value;
    select.innerHTML = '<option value="">Todas las sucursales</option>' +
        branches.map(branch => `<option value="${escapar(branch)}">${escapar(branch)}</option>`).join('');
    if (branches.includes(current)) select.value = current;
    await cargarFirmas(carril, fecha);
    renderChecklist();
}

async function cargarFirmas(carril, fecha) {
    const { data, error } = await supabaseClient
        .from(TABLE_FIRMAS)
        .select('*')
        .in('carril', variantesCarril(carril.toUpperCase()))
        .eq('fecha', fecha);
    if (error) {
        console.warn('No se pudieron cargar las firmas de recepción:', error.message);
        state.firma = null;
        return;
    }
    state.firma = Object.fromEntries((data || []).map(row => [row.sucursal, row]));
}

function renderChecklist() {
    const container = $('dl-checklist-items');
    if (!container) return;
    const branch = $('dl-checklist-branch')?.value || '';
    const query = normalizar($('dl-checklist-search')?.value);
    const rows = state.rows.filter(row =>
        (!branch || row.sucursal === branch) &&
        (!query || [row.numero_contenedor, row.numero_entrega, row.sucursal, row.despacho].some(value => normalizar(value).includes(query)))
    );
    if (!rows.length) {
        container.innerHTML = '<p class="dl-manifest-status">No hay contenedores que coincidan con el filtro.</p>';
        $('dl-signature-panel').hidden = true;
        return;
    }

    container.innerHTML = rows.map(row => {
        const delivered = row.estado === 'Entregado';
        const closed = Boolean(state.firma?.[row.sucursal]?.cerrado);
        return `<div class="dl-manifest-row ${delivered ? 'is-delivered' : ''}">
            <div class="dl-manifest-main">
                <strong>${delivered ? '✅' : '⬜'} ${escapar(row.numero_contenedor)} · ${escapar(row.sucursal)}</strong>
                <small>${escapar(row.carril)} · Entrega ${escapar(row.numero_entrega)} · ${escapar(row.despacho || 'Insumos varios')}${row.metodo_validacion ? ` · ${escapar(row.metodo_validacion)}` : ''}</small>
                ${row.es_extra ? '<small>Contenedor extra</small>' : ''}
            </div>
            <button type="button" class="btn ${delivered ? 'btn-volver' : 'btn-success'} btn-sm"
                data-manifest-action="toggle-status" data-id="${escapar(row.id ?? '')}"
                data-number="${escapar(row.numero_contenedor)}" ${closed ? 'disabled title="La sucursal ya fue cerrada"' : ''}>
                ${closed ? '🔒 Sucursal cerrada' : delivered ? '↩️ Revertir' : 'Marcar entregado'}
            </button>
        </div>`;
    }).join('');

    const selectedBranch = $('dl-checklist-branch').value;
    const signPanel = $('dl-signature-panel');
    if (selectedBranch && signPanel && !state.firma?.[selectedBranch]?.cerrado) {
        $('dl-signature-branch').textContent = `· ${selectedBranch}`;
        signPanel.hidden = false;
        prepararCanvasFirma();
    } else if (signPanel) {
        signPanel.hidden = true;
    }
}

async function cambiarEstado(button) {
    const id = button.dataset.id;
    const number = button.dataset.number;
    const row = state.rows.find(item => (id && String(item.id) === id) || item.numero_contenedor === number);
    if (!row) return;
    const next = row.estado === 'Entregado' ? 'Pendiente' : 'Entregado';
    const payload = {
        estado: next,
        metodo_validacion: next === 'Entregado' ? 'Check manual' : null,
        validado_por: next === 'Entregado' ? nombreUsuario() : null
    };
    button.disabled = true;
    const query = supabaseClient.from(TABLE_MANIFIESTOS).update(payload);
    const { error } = id ? await query.eq('id', id) : await query
        .eq('carril', row.carril)
        .eq('fecha', row.fecha)
        .eq('numero_contenedor', number);
    if (error) {
        console.error('Error actualizando contenedor:', error);
        mensaje('dl-checklist-status', `No se pudo actualizar el contenedor: ${error.message}`, 'error');
        button.disabled = false;
        return;
    }
    Object.assign(row, payload);
    guardarCache(carrilActual(), fechaChecklist(), state.rows);
    mensaje('dl-checklist-status', `${number}: ${next === 'Entregado' ? 'entregado' : 'pendiente'}.`, 'success');
    renderChecklist();
}

async function agregarContenedorExtra() {
    const branch = $('dl-checklist-branch').value;
    if (!branch) {
        mensaje('dl-checklist-status', 'Selecciona la sucursal antes de agregar un contenedor extra.', 'error');
        return;
    }
    const number = window.prompt('Número o código del contenedor extra:')?.trim().toUpperCase();
    if (!number) return;
    const entrega = window.prompt('Número de entrega (opcional):')?.trim() || 'S/N';
    const row = {
        carril: state.rows.find(item => item.sucursal === branch)?.carril || carrilActual().toUpperCase(),
        sucursal: branch,
        numero_entrega: entrega.replaceAll('#', ''),
        numero_contenedor: number,
        despacho: 'EXTRA-FISICO',
        fecha: fechaChecklist(),
        estado: 'Entregado',
        metodo_validacion: 'Extra / Físico',
        es_extra: true,
        validado_por: nombreUsuario()
    };
    const { data, error } = await supabaseClient.from(TABLE_MANIFIESTOS).insert(row).select().single();
    if (error) {
        console.error('Error agregando contenedor extra:', error);
        mensaje('dl-checklist-status', `No se pudo agregar el contenedor extra: ${error.message}`, 'error');
        return;
    }
    state.rows.push(data);
    guardarCache(carrilActual(), fechaChecklist(), state.rows);
    mensaje('dl-checklist-status', `Contenedor ${number} agregado y marcado como entregado.`, 'success');
    renderChecklist();
}

function prepararCanvasFirma() {
    const canvas = $('dl-signature-canvas');
    if (!canvas || canvas.dataset.ready === 'true') return;
    const context = canvas.getContext('2d');
    const resize = () => {
        const ratio = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const image = canvas.width ? canvas.toDataURL() : '';
        canvas.width = Math.max(1, Math.floor(rect.width * ratio));
        canvas.height = Math.max(1, Math.floor(rect.height * ratio));
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.strokeStyle = '#00E5FF';
        context.lineWidth = 3;
        context.lineCap = 'round';
        context.lineJoin = 'round';
        if (image) {
            const img = new Image();
            img.onload = () => context.drawImage(img, 0, 0, rect.width, rect.height);
            img.src = image;
        }
    };
    const point = event => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    canvas.addEventListener('pointerdown', event => {
        state.drawing = true;
        state.firmaPuntos++;
        canvas.setPointerCapture(event.pointerId);
        const p = point(event);
        context.beginPath();
        context.moveTo(p.x, p.y);
    });
    canvas.addEventListener('pointermove', event => {
        if (!state.drawing) return;
        const p = point(event);
        context.lineTo(p.x, p.y);
        context.stroke();
        state.firmaPuntos++;
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type =>
        canvas.addEventListener(type, () => { state.drawing = false; })
    );
    window.addEventListener('resize', resize);
    resize();
    canvas.dataset.ready = 'true';
}

function limpiarFirma() {
    const canvas = $('dl-signature-canvas');
    if (!canvas) return;
    const context = canvas.getContext('2d');
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
    state.firmaPuntos = 0;
}

async function guardarFirma() {
    const branch = $('dl-checklist-branch').value;
    const canvas = $('dl-signature-canvas');
    const recipient = $('dl-signature-recipient').value.trim();
    const role = $('dl-signature-role').value.trim();
    if (!branch) {
        mensaje('dl-checklist-status', 'Selecciona una sucursal antes de registrar la firma.', 'error');
        return;
    }
    if (!recipient) {
        mensaje('dl-checklist-status', 'Ingresa el nombre de la persona que recibe.', 'error');
        $('dl-signature-recipient').focus();
        return;
    }
    if (state.firmaPuntos < 5) {
        mensaje('dl-checklist-status', 'Dibuja la firma en el recuadro antes de confirmar.', 'error');
        return;
    }

    const rows = state.rows.filter(row => row.sucursal === branch);
    const date = fechaChecklist();
    const firma = {
        carril: rows[0]?.carril || carrilActual().toUpperCase(),
        sucursal: branch,
        numero_entrega: rows[0]?.numero_entrega || '',
        fecha: date,
        receptor_nombre: recipient,
        receptor_ci_cargo: role,
        firma_url: canvas.toDataURL('image/png'),
        total_contenedores: rows.length,
        contenedores_entregados: rows.filter(row => row.estado === 'Entregado').length,
        cerrado: true,
        cerrado_por: nombreUsuario(),
        fecha_hora_cierre: new Date().toISOString()
    };
    const button = document.querySelector('[data-manifest-action="save-signature"]');
    button.disabled = true;
    mensaje('dl-checklist-status', 'Guardando recepción firmada…');
    try {
        const { error } = await supabaseClient.from(TABLE_FIRMAS).upsert(firma, {
            onConflict: 'carril,sucursal,fecha'
        });
        if (error) throw error;
        state.firma = { ...(state.firma || {}), [branch]: firma };
        mensaje('dl-checklist-status', `Recepción de ${branch} cerrada y firmada.`, 'success');
        renderChecklist();
    } catch (error) {
        console.error('Error guardando firma de recepción:', error);
        mensaje('dl-checklist-status', `No se pudo guardar la firma: ${error.message || error}`, 'error');
    } finally {
        button.disabled = false;
    }
}

async function iniciarEscaner() {
    await detenerEscaner();
    const shell = $('dl-scanner-shell');
    const video = $('dl-scanner-video');
    const message = $('dl-scanner-message');
    shell.hidden = false;
    message.textContent = '';
    if (!navigator.mediaDevices?.getUserMedia) {
        message.textContent = 'La cámara requiere HTTPS o un navegador compatible. Ingresa el código en el buscador.';
        return;
    }
    if (typeof window.jsQR !== 'function') {
        message.textContent = 'El lector de códigos no está disponible. Ingresa el código en el buscador.';
        return;
    }
    try {
        state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        video.srcObject = state.stream;
        await video.play();
        const scan = () => {
            if (!state.stream || video.readyState < 2) {
                state.scanFrame = requestAnimationFrame(scan);
                return;
            }
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const result = window.jsQR?.(image.data, image.width, image.height);
            if (result?.data) {
                $('dl-checklist-search').value = result.data;
                renderChecklist();
                message.textContent = `Código leído: ${result.data}`;
                detenerEscaner();
                return;
            }
            state.scanFrame = requestAnimationFrame(scan);
        };
        state.scanFrame = requestAnimationFrame(scan);
    } catch (error) {
        console.error('No se pudo iniciar la cámara:', error);
        message.textContent = `No se pudo iniciar la cámara: ${error.message || error}`;
        await detenerEscaner();
    }
}

async function detenerEscaner() {
    if (state.scanFrame) cancelAnimationFrame(state.scanFrame);
    state.scanFrame = 0;
    state.stream?.getTracks().forEach(track => track.stop());
    state.stream = null;
    const video = $('dl-scanner-video');
    if (video) video.srcObject = null;
}

function mostrarPanel(id) {
    const panel = $(id);
    if (panel) panel.hidden = false;
}

export async function inicializarManifiestos() {
    if (state.initialized) return;
    state.initialized = true;
    $('dl-manifest-date').value = hoy();
    $('dl-checklist-date').value = hoy();
    $('dl-btn-manifest-admin').style.display = esUsuarioAdmin() ? '' : 'none';

    $('dl-manifest-file').addEventListener('change', event => importarArchivo(event.target.files?.[0]));
    $('dl-manifest-date').addEventListener('change', event => {
        state.rows = state.rows.map(row => ({ ...row, fecha: event.target.value || hoy() }));
        renderPreview(state.rows);
    });
    $('dl-manifest-publish').addEventListener('click', publicarManifiesto);
    $('dl-btn-manifest-admin').addEventListener('click', async () => {
        if (!esUsuarioAdmin()) return;
        mostrarPanel('dl-manifest-admin-panel');
        await cargarResumenManifiestos();
    });
    $('dl-btn-checklist').addEventListener('click', async () => {
        mostrarPanel('dl-manifest-checklist-panel');
        await cargarChecklist();
    });
    $('dl-checklist-date').addEventListener('change', cargarChecklist);
    $('dl-select-carril').addEventListener('change', () => {
        if (!$('dl-manifest-checklist-panel').hidden) cargarChecklist();
    });
    $('dl-checklist-branch').addEventListener('change', renderChecklist);
    $('dl-checklist-search').addEventListener('input', renderChecklist);
    $('dl-checklist-items').addEventListener('click', event => {
        const button = event.target.closest('[data-manifest-action="toggle-status"]');
        if (button) cambiarEstado(button);
    });
    $('dl-manifest-admin-panel').addEventListener('click', event => {
        const button = event.target.closest('[data-manifest-action]');
        const action = button?.dataset.manifestAction;
        if (action === 'close-admin') $('dl-manifest-admin-panel').hidden = true;
        if (action === 'refresh-admin') cargarResumenManifiestos();
        if (action === 'delete-manifest') eliminarManifiesto(button.dataset.date);
    });
    $('dl-manifest-checklist-panel').addEventListener('click', event => {
        const action = event.target.closest('[data-manifest-action]')?.dataset.manifestAction;
        if (action === 'close-checklist') {
            $('dl-manifest-checklist-panel').hidden = true;
            detenerEscaner();
        }
        if (action === 'refresh-checklist') cargarChecklist();
        if (action === 'scan') iniciarEscaner();
        if (action === 'stop-scan') detenerEscaner();
        if (action === 'add-extra') agregarContenedorExtra();
        if (action === 'clear-signature') limpiarFirma();
        if (action === 'save-signature') guardarFirma();
    });
}

export async function abrirManifiestos() {
    if (!state.initialized || $('dl-manifest-checklist-panel')?.hidden) return;
    await cargarChecklist();
}
