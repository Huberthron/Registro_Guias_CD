import { esUsuarioAdmin, supabaseClient } from './app-state.js';

const TABLE_MANIFIESTOS = 'manifiesto_contenedores_local';
const TABLE_FIRMAS = 'recepcion_firmas_sucursal';
const TABLE_VISITAS = 'visitas_locales';
const $ = id => document.getElementById(id);

const state = {
    manifiestos: [],
    firmas: [],
    visitas: [],
    errors: {},
    requestId: 0,
    countRequestId: 0,
    planillas: [],
    planillasRequestId: 0,
    planillasRealtimeChannel: null,
    planillasRefreshTimer: null,
    uploadRows: null,
    uploadFileName: '',
    fileRequestId: 0,
    uploading: false,
    initialized: false
};
const LANES_FOR_DAILY_COUNT = [1, 2, 3, 4];

function escapar(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

function normalizar(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}

function variantesCarril(value) {
    const number = normalizar(value).match(/\d+/)?.[0];
    return number ? [...new Set([value, `CARRIL ${number}`, `C${number}`, `PUERTA${number}`, `PUERTA ${number}`])] : [value];
}

function cantidad(value, singular, plural) {
    return `${value} ${value === 1 ? singular : plural}`;
}

function claveFilaPlanilla(row) {
    return JSON.stringify([
        claveCarril(row?.carril),
        String(row?.numero_contenedor ?? '').trim()
    ]);
}

function fechaLocalActual() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function bloqueoPlanilla(plan) {
    const hoy = fechaLocalActual();
    const fechaCarga = plan.fecha_carga ? Date.parse(plan.fecha_carga) : Date.now();
    const fechaPasada = plan.fecha < hoy;
    const fechaFutura = plan.fecha > hoy;
    const horas = Number.isFinite(fechaCarga)
        ? Math.max(0, (Date.now() - fechaCarga) / 3600000)
        : 0;
    return {
        bloqueada: fechaPasada || fechaFutura || horas >= 4,
        horasRestantes: Math.max(0, 4 - horas),
        fechaPasada,
        fechaFutura
    };
}

function textoFechaHora(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? escapar(value)
        : new Intl.DateTimeFormat('es-BO', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function fechaHoraVisita(row, time) {
    const raw = String(time ?? '').trim();
    if (!raw) return '';
    const value = row.fecha && /^\d{1,2}:\d{2}/.test(raw) ? `${row.fecha}T${raw}` : raw;
    return textoFechaHora(value);
}

function nombreSucursal(row) {
    return String(row?.sucursal ?? row?.sucursal_nombre ?? '');
}

export function claveSucursal(value) {
    return normalizar(value)
        .replace(/^TRAN[\s.:_-]+/, '')
        .replace(/^SUCURSAL[\s.:_-]+/, '')
        .replace(/[^A-Z0-9]/g, '');
}

export function coincideSucursal(a, b) {
    return claveSucursal(a) === claveSucursal(b);
}

function ordenarTexto(a, b) {
    return String(a ?? '').localeCompare(String(b ?? ''), 'es', { numeric: true, sensitivity: 'base' });
}

function esEntregado(row) {
    return ['ENTREGADO', 'RECIBIDO', 'COMPLETADO'].includes(normalizar(row?.estado));
}

function estadoContenedor(row) {
    const status = String(row?.estado ?? '').trim();
    return status || 'Pendiente';
}

function urlImagen(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(raw)) return raw;
    try {
        const url = new URL(raw, window.location.href);
        return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
    } catch {
        return '';
    }
}

function obtenerCarril() {
    return $('dl-select-carril')?.value?.trim() || '';
}

function obtenerFecha() {
    return $('dl-fecha')?.value || '';
}

function normalizarEncabezado(value) {
    return normalizar(value).replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function claveCarril(value) {
    const lane = normalizar(value);
    const number = lane.match(/\d+/)?.[0];
    return number ? `CARRIL${Number(number)}` : lane.replace(/[^A-Z0-9]/g, '');
}

function carrilCanonico(value) {
    const raw = String(value ?? '').trim();
    const number = normalizar(raw).match(/\d+/)?.[0];
    return number ? `C${Number(number)}` : raw;
}

function limpiarPlanilla() {
    state.fileRequestId++;
    state.uploadRows = null;
    state.uploadFileName = '';
    $('dl-manifest-file').value = '';
    $('dl-manifest-upload').disabled = true;
    $('dl-manifest-upload-preview').innerHTML = '';
}

function estadoCarga(text, kind = '') {
    const target = $('dl-manifest-upload-status');
    if (!target) return;
    target.className = `dl-manifest-upload-status${kind ? ` ${kind}` : ''}`;
    target.textContent = text;
}

function actualizarContextoCarga() {
    const context = [$('dl-select-carril')?.value, $('dl-fecha')?.value].filter(Boolean).join(' · ');
    $('dl-manifest-upload-context').textContent = context || 'Selecciona carril y fecha';
}

function renderVistaPrevia(rows, fileName) {
    const preview = $('dl-manifest-upload-preview');
    const examples = rows.slice(0, 5).map(row =>
        `<li>${escapar(row.sucursal)} · ${escapar(row.carril)} · ${escapar(row.fecha)} · Contenedor ${escapar(row.numero_contenedor)}${row.numero_entrega ? ` · Entrega ${escapar(row.numero_entrega)}` : ''}</li>`
    ).join('');
    preview.innerHTML = `
        <strong>${escapar(fileName)} · ${cantidad(rows.length, 'fila lista', 'filas listas')} del archivo para publicar</strong>
        <ul>${examples}</ul>
        ${rows.length > 5 ? `<span>y ${rows.length - 5} más…</span>` : ''}
    `;
}

const COLUMNAS_PLANILLA = {
    sucursal: ['SUCURSAL', 'NOMBRE SUCURSAL', 'SUCURSAL DESTINO', 'DESTINO', 'AGENCIA', 'TIENDA', 'LOCAL', 'TRAN SUCURSAL SELECCIONADA'],
    contenedor: ['CONTENEDOR', 'ID CONTENEDOR', 'NUM CONTENEDOR', 'NUMERO CONTENEDOR', 'NUMERO DE CONTENEDOR', 'NRO CONTENEDOR', 'NRO DE CONTENEDOR', 'NO CONTENEDOR', 'NO DE CONTENEDOR', 'N CONTENEDOR', 'N DE CONTENEDOR', 'CONTAINER', 'CONTAINER NUMBER'],
    entrega: ['ID ENTREGA', 'ID DE ENTREGA', 'ENTREGA', 'NUM ENTREGA', 'NUMERO ENTREGA', 'NUMERO DE ENTREGA', 'NRO ENTREGA', 'NRO DE ENTREGA', 'NO ENTREGA', 'NO DE ENTREGA', 'N ENTREGA', 'N DE ENTREGA', 'ORDEN DE ENTREGA', 'NUMERO GUIA', 'NUMERO DE GUIA', 'NRO GUIA', 'GUIA'],
    despacho: ['DESPACHO', 'DETALLE', 'DETALLE MATERIAL', 'MATERIAL', 'PRODUCTO', 'OBSERVACION', 'OBSERVACIONES'],
    carril: ['CARRIL', 'CARRIL DE DISTRIBUCION', 'RUTA', 'PUERTA'],
    fecha: ['FECHA', 'FECHA DE ENTREGA', 'FECHA DE DESPACHO', 'FECHA DE DISTRIBUCION']
};

function indiceColumna(headers, aliases) {
    return headers.findIndex(header => aliases.includes(normalizarEncabezado(header)));
}

function fechaPlanillaISO(value, date1904 = false) {
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return `${String(value.getUTCFullYear()).padStart(4, '0')}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
    }

    const raw = String(value ?? '').trim();
    if (!raw) return '';

    const serial = typeof value === 'number'
        ? value
        : /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
    if (serial != null) {
        if (!Number.isFinite(serial) || serial < (date1904 ? 0 : 1)) return null;
        const wholeDays = Math.floor(serial);
        if (!date1904 && wholeDays === 60) return null;
        const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
        const date = new Date(epoch + wholeDays * 86400000);
        if (Number.isNaN(date.getTime()) || date.getUTCFullYear() > 9999) return null;
        return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    }

    let year;
    let month;
    let day;
    let match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
    if (match) {
        day = Number(match[1]);
        month = Number(match[2]);
        year = Number(match[3]);
        if (year < 100) year += 2000;
    } else {
        match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/);
        if (!match) return null;
        year = Number(match[1]);
        month = Number(match[2]);
        day = Number(match[3]);
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return null;
    }
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function validarFechaDeCarga(fecha) {
    const hoy = fechaLocalActual();
    if (fecha < hoy) throw new Error(`Carga rechazada: La columna Fecha del archivo (${fecha}) debe corresponder al día actual (${hoy}). No se permiten fechas pasadas.`);
    if (fecha > hoy) throw new Error(`Carga rechazada: La columna Fecha del archivo (${fecha}) debe corresponder al día actual (${hoy}). No se permiten fechas futuras.`);
}

function textoCeldaPlanilla(worksheet, xlsx, rowIndex, columnIndex) {
    const cell = worksheet[xlsx.utils.encode_cell({ r: rowIndex, c: columnIndex })];
    if (!cell || cell.v == null) return '';

    if (typeof cell.v === 'number') {
        const format = String(cell.z ?? '');
        if (cell.t === 'd' || (format && xlsx.SSF?.is_date?.(format))) {
            return String(cell.w || xlsx.SSF.format(format, cell.v));
        }
        if (Number.isInteger(cell.v) && /^0+$/.test(format) && cell.w) return String(cell.w);
        return String(cell.v);
    }

    if (cell.t === 'd' && cell.v instanceof Date) {
        return String(cell.w || cell.v.toISOString());
    }
    return String(cell.v).replace(/^(-?\d+)\.0+$/, '$1');
}

function valorCeldaPlanilla(worksheet, xlsx, rowIndex, columnIndex) {
    const cell = worksheet[xlsx.utils.encode_cell({ r: rowIndex, c: columnIndex })];
    return cell?.v ?? '';
}

async function leerPlanilla(file, context) {
    const xlsx = window.XLSX;
    if (!xlsx?.read || !xlsx.utils?.sheet_to_json) {
        throw new Error('No está disponible el lector de Excel. Recarga la página y vuelve a intentarlo.');
    }

    const textFile = /\.(?:csv|txt)$/i.test(file.name);
    const workbook = xlsx.read(await file.arrayBuffer(), {
        type: 'array',
        cellDates: false,
        ...(textFile ? { codepage: 65001 } : {})
    });
    const sheetName = workbook.SheetNames?.[0];
    if (!sheetName) throw new Error('El archivo no contiene hojas para leer.');

    const worksheet = workbook.Sheets[sheetName];
    const matrix = xlsx.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: true,
        defval: '',
        blankrows: true
    });
    const columnCount = matrix.reduce((max, row) => Math.max(max, row.length), 0);
    const headersAt = rowIndex => Array.from(
        { length: columnCount },
        (_, columnIndex) => textoCeldaPlanilla(worksheet, xlsx, rowIndex, columnIndex)
    );
    let headerIndex = -1;
    for (let rowIndex = 0; rowIndex < Math.min(matrix.length, 20); rowIndex++) {
        const candidate = headersAt(rowIndex).map(normalizarEncabezado);
        if (indiceColumna(candidate, COLUMNAS_PLANILLA.contenedor) >= 0
            && indiceColumna(candidate, COLUMNAS_PLANILLA.sucursal) >= 0) {
            headerIndex = rowIndex;
            break;
        }
    }
    if (headerIndex < 0) {
        throw new Error('No reconocí los encabezados. La planilla debe incluir las columnas Contenedor y Sucursal.');
    }

    const sourceHeaders = headersAt(headerIndex);
    const headers = sourceHeaders.map(normalizarEncabezado);
    const columns = Object.fromEntries(
        Object.entries(COLUMNAS_PLANILLA).map(([name, aliases]) => [name, indiceColumna(headers, aliases)])
    );
    if (columns.fecha < 0) {
        throw new Error(`Carga rechazada: El archivo no contiene la columna obligatoria "Fecha". Debe corresponder al día actual (${fechaLocalActual()}).`);
    }
    const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
    const headerKeys = sourceHeaders.map((header, index) => {
        const base = header || `Columna ${index + 1}`;
        const occurrences = sourceHeaders.slice(0, index + 1).filter(value => value === header).length;
        return occurrences > 1 ? `${base} (${occurrences})` : base;
    });
    const readCell = (values, column) => column < 0 ? '' : values[column] ?? '';
    const rows = [];

    for (let matrixIndex = headerIndex + 1; matrixIndex < matrix.length; matrixIndex++) {
        const rowNumber = matrixIndex + 1;
        const values = headersAt(matrixIndex);
        if (values.every(value => value === '')) continue;

        const source = Object.fromEntries(headerKeys.map((key, index) => [key, values[index] ?? '']));
        const rawContainer = readCell(values, columns.contenedor);
        const rawSucursal = readCell(values, columns.sucursal);
        const rawCarril = readCell(values, columns.carril) || context.carril;
        const rawFecha = valorCeldaPlanilla(worksheet, xlsx, matrixIndex, columns.fecha);
        const fecha = rawFecha === '' ? '' : fechaPlanillaISO(rawFecha, date1904);
        if (!fecha) {
            throw new Error(`Carga rechazada (Fila ${rowNumber}): la columna Fecha está vacía o tiene un formato inválido. Debe corresponder al día actual (${fechaLocalActual()}).`);
        }
        validarFechaDeCarga(fecha);

        const carril = carrilCanonico(rawCarril);
        if (!carril) {
            throw new Error(`Fila ${rowNumber}: falta Puerta/Carril en el archivo y no hay un carril seleccionado para usar como respaldo.`);
        }

        source[headerKeys[columns.fecha]] = fecha;
        rows.push({
            sucursal: rawSucursal || `SUCURSAL SIN NOMBRE (FILA ${rowNumber})`,
            numero_entrega: readCell(values, columns.entrega),
            numero_contenedor: rawContainer || `SIN-CONTENEDOR-FILA-${rowNumber}`,
            despacho: readCell(values, columns.despacho),
            carril,
            fecha,
            datos_planilla: source
        });
    }

    if (!rows.length) throw new Error('No encontré filas con datos después de los encabezados.');
    return rows;
}

async function prepararPlanilla(file) {
    if (!file) {
        limpiarPlanilla();
        estadoCarga('');
        return;
    }
    const requestId = ++state.fileRequestId;
    const context = { carril: obtenerCarril() };
    state.uploadRows = null;
    state.uploadFileName = '';
    $('dl-manifest-upload').disabled = true;
    $('dl-manifest-upload-preview').innerHTML = '';

    estadoCarga('Validando la planilla…');
    try {
        const rows = await leerPlanilla(file, context);
        if (requestId !== state.fileRequestId) return;
        state.uploadRows = rows;
        state.uploadFileName = file.name;

        // Sincronización automática de FECHA DE DISTRIBUCIÓN con la fecha validada del archivo
        if (rows.length && rows[0].fecha) {
            const fechaInput = $('dl-fecha');
            if (fechaInput) {
                fechaInput.value = rows[0].fecha;
                actualizarContextoCarga();
            }
        }

        renderVistaPrevia(rows, file.name);
        $('dl-manifest-upload').disabled = false;
        estadoCarga('Planilla validada. Revisa el resumen y publícala cuando estés listo.', 'success');
    } catch (error) {
        if (requestId !== state.fileRequestId) return;
        console.error('Error leyendo la planilla de distribución local:', error);
        $('dl-manifest-file').value = '';
        estadoCarga(error.message || 'No se pudo leer la planilla.', 'error');
    }
}

function errorPublicacion(error) {
    const message = String(error?.message || error || '');
    if (message === 'Esa planilla ya se subió y pertenece a una fecha anterior'
        || message === 'Aún no se puede subir una planilla de fechas futuras') {
        return message;
    }
    if (error?.code === '42P10' || /no unique or exclusion constraint matching/i.test(message)) {
        return 'La planilla pasó la validación, pero Supabase no puede actualizarla porque falta el índice único (carril, fecha, numero_contenedor). Verifica que distribucion-local-manifiestos.sql se haya aplicado correctamente.';
    }
    return `No se pudo publicar el manifiesto: ${message}`;
}

function alinearFiltrosConPlanilla(rows) {
    const contexts = new Map(rows.map(row => [
        JSON.stringify([row.carril, row.fecha]),
        { carril: row.carril, fecha: row.fecha }
    ]));
    if (contexts.size !== 1) return false;

    const context = [...contexts.values()][0];
    const select = $('dl-select-carril');
    const dateInput = $('dl-fecha');
    const option = Array.from(select?.options || []).find(item => claveCarril(item.value) === claveCarril(context.carril));
    if (!option || !select || !dateInput) return false;

    const laneChanged = select.value !== option.value;
    const dateChanged = dateInput.value !== context.fecha;
    if (laneChanged) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (dateChanged) {
        dateInput.value = context.fecha;
        dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return laneChanged || dateChanged;
}

function renderPlanillas() {
    const target = $('dl-manifest-planillas');
    if (!target) return;
    const filtroFecha = $('dl-manifest-planillas-fecha')?.value || '';
    const planesVisibles = state.planillas.filter(plan => !filtroFecha || plan.fecha === filtroFecha);
    if (!planesVisibles.length) {
        target.innerHTML = `<p class="dl-manifest-planilla-empty">${filtroFecha
            ? `No hay planillas guardadas para ${escapar(filtroFecha)}.`
            : 'No hay planillas guardadas en Supabase.'}</p>`;
        return;
    }

    target.innerHTML = planesVisibles.slice(0, 20).map(plan => {
        const bloqueo = bloqueoPlanilla(plan);
        const lanes = Object.entries(plan.carriles)
            .sort(([a], [b]) => ordenarTexto(a, b))
            .map(([lane, count]) => `${escapar(lane)}: ${count}`)
            .join(' · ');
        const status = bloqueo.bloqueada
            ? `<span class="is-locked">${bloqueo.fechaPasada ? 'Histórica · solo lectura' : bloqueo.fechaFutura ? 'Fecha futura · solo lectura' : 'Ventana de edición cerrada'}</span>`
            : `<span>Ventana activa · ${bloqueo.horasRestantes.toFixed(1)} h restantes</span>`;
        return `
            <article class="dl-manifest-planilla">
                <div class="dl-manifest-planilla-copy">
                    <strong>Planilla: ${escapar(plan.fecha)} · ${cantidad(plan.total, 'contenedor', 'contenedores')} · ${cantidad(plan.sucursales, 'sucursal', 'sucursales')}</strong>
                    <span>${lanes || 'Carriles sin especificar'}</span>
                    ${status}
                </div>
                <div class="dl-manifest-planilla-actions">
                    <button type="button" class="btn btn-volver btn-sm"
                        data-manifest-download-date="${escapar(plan.fecha)}" data-manifest-download-format="xlsx">
                        Descargar (.xlsx)
                    </button>
                    <button type="button" class="btn btn-volver btn-sm"
                        data-manifest-download-date="${escapar(plan.fecha)}" data-manifest-download-format="csv">
                        CSV
                    </button>
                    ${!bloqueo.bloqueada ? `<button type="button" class="btn btn-danger btn-sm"
                        data-manifest-delete-date="${escapar(plan.fecha)}">Eliminar</button>` : ''}
                </div>
            </article>
        `;
    }).join('');
}

function filasParaDescarga(rows) {
    return rows.flatMap(row => {
        const stored = Array.isArray(row.datos_planilla) ? row.datos_planilla : [];
        const sourceRows = stored.length
            ? stored
            : [{ Sucursal: row.sucursal, Contenedor: row.numero_contenedor, Carril: row.carril }];
        return sourceRows.map(source => {
            const values = source && typeof source === 'object' && !Array.isArray(source) ? { ...source } : {};
            const dateKey = Object.keys(values).find(key =>
                COLUMNAS_PLANILLA.fecha.includes(normalizarEncabezado(key))
            ) || 'Fecha';
            values[dateKey] = row.fecha;
            return values;
        });
    });
}

async function descargarPlanilla(fecha, formato) {
    const status = $('dl-manifest-planillas-status');
    try {
        const xlsx = window.XLSX;
        if (!xlsx?.utils?.json_to_sheet || !xlsx?.writeFile) {
            throw new Error('No está disponible la exportación de planillas. Recarga la página y vuelve a intentarlo.');
        }
        const rows = [];
        for (let from = 0; ; from += 1000) {
            const result = await supabaseClient
                .from(TABLE_MANIFIESTOS)
                .select('fecha,carril,sucursal,numero_contenedor,datos_planilla')
                .eq('fecha', fecha)
                .range(from, from + 999);
            if (result.error) throw result.error;
            rows.push(...(result.data || []));
            if ((result.data || []).length < 1000) break;
        }
        const exportRows = filasParaDescarga(rows);
        if (!exportRows.length) throw new Error(`No hay datos para descargar de la planilla ${fecha}.`);

        const sheet = xlsx.utils.json_to_sheet(exportRows);
        const workbook = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(workbook, sheet, 'Planilla');
        const bookType = formato === 'csv' ? 'csv' : 'xlsx';
        xlsx.writeFile(workbook, `Planilla_${fecha}.${bookType}`, { bookType });
        if (status) {
            status.className = 'dl-manifest-active-status';
            status.textContent = `Descarga de la planilla ${fecha} iniciada.`;
        }
    } catch (error) {
        console.error('Error descargando la planilla sincronizada:', error);
        if (status) {
            status.className = 'dl-manifest-active-status error';
            status.textContent = `No se pudo descargar la planilla: ${error.message || error}`;
        }
    }
}

async function cargarPlanillas({ throwOnError = false } = {}) {
    const target = $('dl-manifest-planillas-status');
    const requestId = ++state.planillasRequestId;
    try {
        const rows = [];
        for (let from = 0; ; from += 1000) {
            const result = await supabaseClient
                .from(TABLE_MANIFIESTOS)
                .select('fecha,carril,numero_contenedor,sucursal,es_extra,planilla_cargada_at,created_at')
                .order('fecha', { ascending: false })
                .range(from, from + 999);
            if (result.error) throw result.error;
            rows.push(...(result.data || []));
            if ((result.data || []).length < 1000) break;
        }
        if (requestId !== state.planillasRequestId) return state.planillas;

        const grouped = new Map();
        rows.forEach(row => {
            const date = String(row.fecha || '');
            if (!date) return;
            if (!grouped.has(date)) {
                grouped.set(date, {
                    fecha: date,
                    total: 0,
                    sucursalesSet: new Set(),
                    carriles: {},
                    explicitTimestamps: [],
                    legacyTimestamps: []
                });
            }
            const plan = grouped.get(date);
            plan.total++;
            if (row.sucursal) plan.sucursalesSet.add(String(row.sucursal));
            const lane = String(row.carril || 'Sin carril');
            plan.carriles[lane] = (plan.carriles[lane] || 0) + 1;
            const explicit = Date.parse(row.planilla_cargada_at || '');
            const created = Date.parse(row.created_at || '');
            if (Number.isFinite(explicit)) plan.explicitTimestamps.push(explicit);
            else if (Number.isFinite(created)) plan.legacyTimestamps.push(created);
        });

        state.planillas = [...grouped.values()]
            .map(plan => ({
                fecha: plan.fecha,
                total: plan.total,
                sucursales: plan.sucursalesSet.size,
                carriles: plan.carriles,
                fecha_carga: plan.explicitTimestamps.length
                    ? new Date(Math.max(...plan.explicitTimestamps)).toISOString()
                    : plan.legacyTimestamps.length
                        ? new Date(Math.min(...plan.legacyTimestamps)).toISOString()
                        : ''
            }))
            .sort((a, b) => b.fecha.localeCompare(a.fecha));
        if (target) {
            target.className = 'dl-manifest-active-status';
            target.textContent = '';
        }
        renderPlanillas();
        return state.planillas;
    } catch (error) {
        if (requestId !== state.planillasRequestId) return state.planillas;
        console.error('Error consultando las planillas sincronizadas:', error);
        if (target) {
            target.className = 'dl-manifest-active-status error';
            target.textContent = `No se pudieron consultar las planillas: ${error.message || error}`;
        }
        if (throwOnError) throw error;
        return state.planillas;
    }
}

async function eliminarFilasObsoletas(fecha, filasImportadas) {
    const result = await supabaseClient
        .from(TABLE_MANIFIESTOS)
        .select('id,carril,numero_contenedor,es_extra')
        .eq('fecha', fecha);
    if (result.error) throw result.error;

    const presentes = new Set(filasImportadas.map(claveFilaPlanilla));
    const obsoletas = (result.data || []).filter(row =>
        row.es_extra !== true && !presentes.has(claveFilaPlanilla(row))
    );
    const ids = obsoletas.map(row => row.id).filter(value => value != null);
    if (!ids.length) return;

    const deletion = await supabaseClient
        .from(TABLE_MANIFIESTOS)
        .delete()
        .eq('fecha', fecha)
        .in('id', ids);
    if (deletion.error) throw deletion.error;
}

async function eliminarPlanilla(fecha) {
    try {
        await cargarPlanillas({ throwOnError: true });
        const plan = state.planillas.find(item => item.fecha === fecha);
        if (!plan || bloqueoPlanilla(plan).bloqueada) {
            estadoCarga('No se puede eliminar una planilla histórica o fuera de la ventana de 4 horas.', 'error');
            return;
        }
        if (!window.confirm(`¿Eliminar la jornada del ${fecha}, incluidos contenedores, visitas, GPS, firmas y evidencias? Esta acción no se puede deshacer.`)) return;

        const result = await supabaseClient.rpc('eliminar_jornada_manifiesto', { p_fecha: fecha });
        if (result.error) throw result.error;
        if (!result.data || result.data.fecha !== fecha || !result.data.eliminados) {
            throw new Error('La base de datos no confirmó la eliminación completa de la jornada.');
        }

        window.dispatchEvent(new CustomEvent('dl-jornada-eliminada', { detail: { fecha } }));
        let storageErrors = [];
        try {
            storageErrors = await eliminarArchivosDeStorage(result.data.archivos || []);
        } catch (error) {
            storageErrors = [error.message || String(error)];
        }

        await Promise.all([cargarPlanillas(), cargarRegistros()]);
        estadoCarga(
            storageErrors.length
                ? `La jornada ${fecha} y sus registros se eliminaron de la base de datos, pero no se pudieron borrar todos los archivos: ${storageErrors.join(' · ')}`
                : `Jornada ${fecha} eliminada con sus datos operativos y archivos asociados. La nueva carga iniciará desde cero.`,
            storageErrors.length ? 'error' : 'success'
        );
    } catch (error) {
        console.error('Error eliminando la planilla sincronizada:', error);
        estadoCarga(`No se pudo eliminar la planilla: ${error.message || error}`, 'error');
    }
}

function ubicacionArchivoStorage(value, storageBaseUrl) {
    try {
        const url = new URL(value);
        const base = new URL(storageBaseUrl);
        if (url.origin !== base.origin) return null;
        const match = url.pathname.match(/\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
        if (!match) return null;
        return {
            bucket: decodeURIComponent(match[1]),
            path: decodeURIComponent(match[2])
        };
    } catch {
        return null;
    }
}

async function eliminarArchivosDeStorage(urls) {
    const storage = supabaseClient?.storage;
    const storageBaseUrl = storage?.url || supabaseClient?.supabaseUrl;
    if (!storage?.from || !storageBaseUrl) {
        return urls.length ? ['El cliente no pudo acceder al almacenamiento de Supabase.'] : [];
    }

    const buckets = new Map();
    urls.forEach(url => {
        const file = ubicacionArchivoStorage(String(url), storageBaseUrl);
        if (!file) return;
        if (!buckets.has(file.bucket)) buckets.set(file.bucket, new Set());
        buckets.get(file.bucket).add(file.path);
    });

    const errors = [];
    for (const [bucket, paths] of buckets) {
        const files = [...paths];
        for (let offset = 0; offset < files.length; offset += 100) {
            const result = await storage.from(bucket).remove(files.slice(offset, offset + 100));
            if (result.error) errors.push(`${bucket}: ${result.error.message || result.error}`);
        }
    }
    return errors;
}

async function publicarPlanilla() {
    if (!esUsuarioAdmin()) {
        estadoCarga('Solo un administrador puede publicar la planilla.', 'error');
        return;
    }
    if (!state.uploadRows?.length) {
        estadoCarga('Selecciona y valida una planilla antes de publicarla.', 'error');
        return;
    }

    state.uploading = true;
    $('dl-manifest-file').disabled = true;
    $('dl-manifest-upload').disabled = true;
    estadoCarga('Publicando manifiesto en Supabase…');
    try {
        const sourceRows = state.uploadRows;
        sourceRows.forEach(row => validarFechaDeCarga(row.fecha));
        const rowsByDate = new Map();
        sourceRows.forEach(row => {
            if (!rowsByDate.has(row.fecha)) rowsByDate.set(row.fecha, []);
            rowsByDate.get(row.fecha).push(row);
        });
        const plans = await cargarPlanillas({ throwOnError: true });
        rowsByDate.forEach((rows, date) => {
            const existing = plans.find(plan => plan.fecha === date);
            if (existing && bloqueoPlanilla(existing).bloqueada) {
                throw new Error(`La planilla ${date} ya está cerrada o fuera de su ventana de 4 horas.`);
            }
        });
        const loadedAt = new Date().toISOString();
        const sourceGroups = new Map();
        sourceRows.forEach(row => {
            const key = JSON.stringify([claveCarril(row.carril), row.fecha, row.numero_contenedor]);
            if (!sourceGroups.has(key)) sourceGroups.set(key, []);
            sourceGroups.get(key).push(row);
        });

        const routeGroups = new Map();
        [...sourceGroups.values()].forEach(rows => {
            const row = rows[0];
            const key = JSON.stringify([claveCarril(row.carril), row.fecha]);
            if (!routeGroups.has(key)) routeGroups.set(key, { carril: row.carril, fecha: row.fecha });
        });

        const previousRows = new Map();
        await Promise.all([...routeGroups.values()].map(async route => {
            const result = await supabaseClient
                .from(TABLE_MANIFIESTOS)
                .select('carril,fecha,numero_contenedor,estado,metodo_validacion,es_extra,validado_por,fecha_hora_entrega,datos_planilla')
                .in('carril', variantesCarril(route.carril))
                .eq('fecha', route.fecha);
            if (result.error) throw result.error;
            (result.data || []).forEach(row => {
                const key = JSON.stringify([claveCarril(row.carril), row.fecha, row.numero_contenedor]);
                previousRows.set(key, row);
            });
        }));

        const payload = [...sourceGroups.entries()].map(([key, rows]) => {
            const row = rows[0];
            const previous = previousRows.get(key);
            return {
                ...row,
                carril: previous?.carril || row.carril,
                numero_contenedor: previous?.numero_contenedor || row.numero_contenedor,
                datos_planilla: rows.map(sourceRow => sourceRow.datos_planilla),
                estado: previous?.estado || 'Pendiente',
                metodo_validacion: previous?.metodo_validacion || null,
                es_extra: previous?.es_extra === true,
                validado_por: previous?.validado_por || null,
                fecha_hora_entrega: previous?.fecha_hora_entrega || null,
                planilla_cargada_at: loadedAt
            };
        });
        const { error } = await supabaseClient
            .from(TABLE_MANIFIESTOS)
            .upsert(payload, { onConflict: 'carril,fecha,numero_contenedor' });
        if (error) throw error;

        for (const [date, rows] of rowsByDate) {
            await eliminarFilasObsoletas(date, rows);
        }

        const sourceCount = sourceRows.length;
        const recordCount = payload.length;
        const fileName = state.uploadFileName;
        limpiarPlanilla();
        estadoCarga(`${cantidad(sourceCount, 'fila importada', 'filas importadas')} en ${cantidad(recordCount, 'registro de manifiesto', 'registros de manifiesto')} desde ${fileName || 'la planilla'}.`, 'success');
        alinearFiltrosConPlanilla(sourceRows);
        await Promise.all([cargarRegistros(), cargarPlanillas()]);
    } catch (error) {
        console.error('Error publicando el manifiesto de distribución local:', error);
        estadoCarga(errorPublicacion(error), 'error');
    } finally {
        state.uploading = false;
        $('dl-manifest-file').disabled = false;
        $('dl-manifest-upload').disabled = !state.uploadRows?.length;
    }
}

function consultaTabla(table, carril, fecha) {
    return supabaseClient
        .from(table)
        .select('*')
        .in('carril', variantesCarril(carril))
        .eq('fecha', fecha);
}

function mensaje(text, kind = '') {
    const target = $('dl-manifest-status');
    if (!target) return;
    target.className = `dl-manifest-status${kind ? ` ${kind}` : ''}`;
    target.textContent = text;
}

function dibujarIndicadoresCarriles(conteos, sucursales, total, carrilSeleccionado) {
    const root = $('dl-container-counts');
    if (!root) return;
    root.hidden = !esUsuarioAdmin();
    if (root.hidden) return;

    const selectedNumber = claveCarril(carrilSeleccionado).match(/^CARRIL([1-4])$/)?.[1];
    $('dl-count-total').textContent = total.toLocaleString('es-BO');
    $('dl-count-selected-name').textContent = selectedNumber ? `CARRIL ${selectedNumber}` : 'CARRIL';
    $('dl-count-selected-value').textContent = selectedNumber
        ? conteos.get(Number(selectedNumber)).size.toLocaleString('es-BO')
        : '—';

    LANES_FOR_DAILY_COUNT.forEach(number => {
        const count = conteos.get(number).size;
        const card = $(`dl-count-lane-${number}`);
        const value = $(`dl-count-value-${number}`);
        const branchValue = $(`dl-branch-count-${number}`);
        const select = $('dl-select-carril');
        const option = Array.from(select?.options || []).find(item => claveCarril(item.value) === `CARRIL${number}`);
        if (value) value.textContent = count.toLocaleString('es-BO');
        if (branchValue) branchValue.textContent = cantidad(sucursales.get(number).size, 'sucursal', 'sucursales');
        if (card) {
            card.classList.toggle('is-selected', selectedNumber === String(number));
            card.setAttribute('aria-pressed', String(selectedNumber === String(number)));
            card.disabled = !option;
        }
    });
}

function limpiarIndicadoresCarriles(carrilSeleccionado, marcador = '—') {
    const root = $('dl-container-counts');
    if (!root) return;
    root.hidden = !esUsuarioAdmin();
    if (root.hidden) return;
    const selectedNumber = claveCarril(carrilSeleccionado).match(/^CARRIL([1-4])$/)?.[1];
    $('dl-count-total').textContent = marcador;
    $('dl-count-selected-name').textContent = selectedNumber ? `CARRIL ${selectedNumber}` : 'CARRIL';
    $('dl-count-selected-value').textContent = marcador;
    LANES_FOR_DAILY_COUNT.forEach(number => {
        const card = $(`dl-count-lane-${number}`);
        const value = $(`dl-count-value-${number}`);
        const branchValue = $(`dl-branch-count-${number}`);
        const select = $('dl-select-carril');
        const option = Array.from(select?.options || []).find(item => claveCarril(item.value) === `CARRIL${number}`);
        if (value) value.textContent = marcador;
        if (branchValue) branchValue.textContent = marcador;
        if (card) {
            card.classList.toggle('is-selected', selectedNumber === String(number));
            card.setAttribute('aria-pressed', String(selectedNumber === String(number)));
            card.disabled = !option;
        }
    });
}

async function cargarIndicadoresCarriles(fecha, carrilSeleccionado) {
    const root = $('dl-container-counts');
    const status = $('dl-count-status');
    if (!root) return;
    root.hidden = !esUsuarioAdmin();
    if (root.hidden) return;

    const requestId = ++state.countRequestId;
    limpiarIndicadoresCarriles(carrilSeleccionado, '…');
    if (status) {
        status.className = 'dl-count-status';
        status.textContent = 'Calculando contenedores y sucursales del día…';
    }

    try {
        if (!fecha) throw new Error('Selecciona una fecha para calcular los contenedores.');
        if (!supabaseClient) throw new Error('Supabase no está disponible.');

        const rows = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await supabaseClient
                .from(TABLE_MANIFIESTOS)
                .select('carril, numero_contenedor, sucursal, datos_planilla')
                .eq('fecha', fecha)
                .order('id', { ascending: true })
                .range(from, from + 999);
            if (error) throw new Error(error.message || String(error));
            const page = data || [];
            rows.push(...page);
            if (page.length < 1000) break;
        }
        if (requestId !== state.countRequestId) return;

        const contenedores = new Map(LANES_FOR_DAILY_COUNT.map(number => [number, new Set()]));
        const sucursales = new Map(LANES_FOR_DAILY_COUNT.map(number => [number, new Set()]));
        rows.forEach(row => {
            const number = claveCarril(row.carril).match(/^CARRIL([1-4])$/)?.[1];
            const container = String(row.numero_contenedor ?? '').trim().toUpperCase();
            if (!number) return;
            if (container) contenedores.get(Number(number)).add(container);
            sucursalesManifiesto(row).forEach(name => {
                if (name) sucursales.get(Number(number)).add(name);
            });
        });
        const total = [...contenedores.values()].reduce((sum, items) => sum + items.size, 0);
        dibujarIndicadoresCarriles(contenedores, sucursales, total, carrilSeleccionado);
        if (status) status.textContent = total ? '' : 'No hay contenedores cargados para esta fecha.';
    } catch (error) {
        if (requestId !== state.countRequestId) return;
        limpiarIndicadoresCarriles(carrilSeleccionado);
        if (status) {
            status.className = 'dl-count-status error';
            status.textContent = `No se pudieron calcular los conteos diarios: ${error.message || error}`;
        }
    }
}

function filasOrigen(row) {
    if (Array.isArray(row?.datos_planilla)) return row.datos_planilla;
    return row?.datos_planilla && typeof row.datos_planilla === 'object'
        ? [row.datos_planilla]
        : [];
}

function sucursalOrigen(source) {
    const entry = Object.entries(source || {}).find(([header]) =>
        COLUMNAS_PLANILLA.sucursal.includes(normalizarEncabezado(header.replace(/\s+\(\d+\)$/, '')))
    );
    return entry ? String(entry[1] ?? '') : '';
}

function sucursalesManifiesto(row) {
    const names = filasOrigen(row).map(sucursalOrigen).map(name => name.trim()).filter(Boolean);
    return names.length ? [...new Set(names)] : [nombreSucursal(row).trim()].filter(Boolean);
}

function datosParaSucursal(branch) {
    const branchName = String(branch ?? '');
    if (!branchName) return { manifiestos: [], firmas: [], visitas: [] };

    return {
        manifiestos: state.manifiestos.flatMap(row => {
            const sourceRows = filasOrigen(row);
            const exactRows = sourceRows.filter(source => sucursalOrigen(source) === branchName);
            const matchingRows = exactRows.length
                ? exactRows
                : sourceRows.filter(source => coincideSucursal(sucursalOrigen(source), branchName));
            if (matchingRows.length) {
                return [{ ...row, sucursal: branchName, datos_planilla: matchingRows }];
            }
            const rowBranch = nombreSucursal(row);
            return rowBranch === branchName || coincideSucursal(rowBranch, branchName) ? [row] : [];
        }),
        firmas: state.firmas.filter(row => coincideSucursal(nombreSucursal(row), branchName)),
        visitas: state.visitas.filter(row => coincideSucursal(nombreSucursal(row), branchName))
    };
}

export function obtenerSucursalesConRegistros() {
    const nombres = new Set();
    state.manifiestos.forEach(row => {
        sucursalesManifiesto(row).forEach(name => {
            if (name) nombres.add(name);
        });
    });
    [...state.firmas, ...state.visitas].forEach(row => {
        const name = nombreSucursal(row).trim();
        if (name && ![...nombres].some(existing => coincideSucursal(existing, name))) nombres.add(name);
    });
    return [...nombres];
}

export function obtenerResumenSucursal(branch) {
    const records = datosParaSucursal(branch);
    const firma = records.firmas.find(row =>
        Boolean(urlImagen(row.firma_url ?? row.firma_digital_url)) || row.cerrado !== false
    );
    const visitas = [...records.visitas].sort((a, b) =>
        ordenarTexto(b.hora_llegada || b.hora_salida, a.hora_llegada || a.hora_salida)
    );
    const cargo = firma?.receptor_ci_cargo ?? firma?.receptor_cargo_ci ?? '';
    return {
        total: records.manifiestos.length,
        entregados: records.manifiestos.filter(esEntregado).length,
        visita: visitas[0] || null,
        tieneFoto: records.visitas.some(row => Boolean(urlImagen(row.foto_fachada_url))),
        firmado: Boolean(firma),
        cargo: String(cargo).trim()
    };
}

function renderContenedores(rows) {
    if (!rows.length) return '';
    return `
        <section class="dl-readonly-section">
            <h4>Manifiesto <span>${rows.length}</span></h4>
            <div class="dl-readonly-container-list">
                ${[...rows].sort((a, b) => ordenarTexto(a.numero_contenedor, b.numero_contenedor)).map(row => {
                    const delivered = esEntregado(row);
                    const number = row.numero_contenedor || row.numero_entrega || 'Sin número';
                    const details = [
                        row.numero_entrega ? `Entrega ${escapar(row.numero_entrega)}` : '',
                        row.despacho ? `Despacho ${escapar(row.despacho)}` : '',
                        row.metodo_validacion ? `Validación: ${escapar(row.metodo_validacion)}` : ''
                    ].filter(Boolean).join(' · ');
                    return `
                        <article class="dl-readonly-container">
                            <div class="dl-readonly-container-main">
                                <strong>${escapar(number)}</strong>
                                <span class="dl-readonly-badge ${delivered ? 'is-complete' : 'is-pending'}">${escapar(estadoContenedor(row))}</span>
                                ${row.es_extra ? '<span class="dl-readonly-badge is-extra">Extra</span>' : ''}
                            </div>
                            ${details ? `<small>${details}</small>` : ''}
                            ${row.validado_por ? `<small>Registrado por ${escapar(row.validado_por)}</small>` : ''}
                            ${renderDatosPlanilla(row)}
                        </article>
                    `;
                }).join('')}
            </div>
        </section>
    `;
}

function renderDatosPlanilla(row) {
    const sourceRows = Array.isArray(row.datos_planilla)
        ? row.datos_planilla
        : row.datos_planilla && typeof row.datos_planilla === 'object'
            ? [row.datos_planilla]
            : [];
    if (!sourceRows.length) return '';

    return `
        <details class="dl-plan-source-details">
            <summary>Datos originales de planilla · ${cantidad(sourceRows.length, 'fila', 'filas')}</summary>
            ${sourceRows.map((source, index) => `
                <div class="dl-plan-source-row">
                    ${sourceRows.length > 1 ? `<strong>Fila importada ${index + 1}</strong>` : ''}
                    <dl>
                        ${Object.entries(source).map(([field, value]) => `
                            <div><dt>${escapar(field)}</dt><dd>${escapar(value)}</dd></div>
                        `).join('')}
                    </dl>
                </div>
            `).join('')}
        </details>
    `;
}

function renderRecepcionYEvidencia(firmas, visitas) {
    if (!firmas.length && !visitas.length) return '';
    return `
        <section class="dl-readonly-section">
            <h4>Recepción y evidencia móvil <span>${firmas.length + visitas.length}</span></h4>
            <div class="dl-evidence-card">
                ${firmas.length ? `
                    <div class="dl-evidence-column">
                        <h5>Firmas de recepción <span>${firmas.length}</span></h5>
                        <div class="dl-evidence-list">
                            ${[...firmas].sort((a, b) => ordenarTexto(a.numero_entrega, b.numero_entrega)).map(row => {
                                const signature = urlImagen(row.firma_url ?? row.firma_digital_url);
                                const total = Number(row.total_contenedores) || 0;
                                const delivered = Number(row.contenedores_entregados) || 0;
                                const role = row.receptor_ci_cargo ?? row.receptor_cargo_ci;
                                const closedAt = textoFechaHora(row.fecha_hora_cierre ?? row.cerrado_at);
                                return `
                                    <div class="dl-evidence-item">
                                        <div class="dl-evidence-copy">
                                            <div class="dl-readonly-receipt-heading">
                                                <strong>${escapar(row.receptor_nombre || 'Recepción registrada')}</strong>
                                                <span class="dl-readonly-badge ${row.cerrado === false ? 'is-pending' : 'is-complete'}">${row.cerrado === false ? 'Abierta' : 'Cerrada'}</span>
                                            </div>
                                            ${role ? `<small>${escapar(role)}</small>` : ''}
                                            <small>Entrega ${escapar(row.numero_entrega || '—')} · ${delivered} de ${total} contenedores recibidos</small>
                                            ${closedAt ? `<small>Cierre: ${closedAt}${row.cerrado_por ? ` · ${escapar(row.cerrado_por)}` : ''}</small>` : ''}
                                        </div>
                                        ${signature ? `<a class="dl-readonly-image-link" href="${escapar(signature)}" target="_blank" rel="noopener noreferrer"><img src="${escapar(signature)}" alt="Firma registrada desde la aplicación móvil"><span>Ver firma registrada</span></a>` : ''}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                ` : ''}
                ${visitas.length ? `
                    <div class="dl-evidence-column">
                        <h5>Visitas y fotografías <span>${visitas.length}</span></h5>
                        <div class="dl-evidence-list">
                            ${[...visitas].sort((a, b) => ordenarTexto(a.hora_llegada, b.hora_llegada)).map(row => {
                                const photo = urlImagen(row.foto_fachada_url);
                                const duration = Number(row.permanencia_segundos);
                                const minutes = Number.isFinite(duration) && duration > 0 ? `${Math.round(duration / 60)} min en sucursal` : '';
                                const arrival = fechaHoraVisita(row, row.hora_llegada || row.hora_salida);
                                const departure = fechaHoraVisita(row, row.hora_salida);
                                return `
                                    <div class="dl-evidence-item">
                                        <div class="dl-evidence-copy">
                                            <strong>Visita ${arrival}</strong>
                                            ${departure ? `<small>Salida: ${departure}</small>` : ''}
                                            ${minutes ? `<small>${minutes}</small>` : ''}
                                        </div>
                                        ${photo ? `<a class="dl-readonly-image-link" href="${escapar(photo)}" target="_blank" rel="noopener noreferrer"><img src="${escapar(photo)}" alt="Evidencia de fachada registrada desde la aplicación móvil"><span>Ver evidencia móvil</span></a>` : ''}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                ` : ''}
            </div>
        </section>
    `;
}

function renderSeccionVacia(title, text) {
    return `
        <section class="dl-readonly-section dl-readonly-section-empty">
            <h4>${title}</h4>
            <p>${text}</p>
        </section>
    `;
}

export function renderDetalleSucursal(branch) {
    const records = datosParaSucursal(branch);
    return `
        <div class="dl-suc-detail-grid">
            ${renderContenedores(records.manifiestos) || renderSeccionVacia('Manifiesto', 'No hay contenedores cargados para esta sucursal.')}
            ${renderRecepcionYEvidencia(records.firmas, records.visitas) || renderSeccionVacia('Recepción y evidencia', 'No hay firmas, visitas ni fotografías móviles registradas.')}
        </div>
    `;
}

function notificarActualizacion(detail = {}) {
    document.dispatchEvent(new CustomEvent('dl-manifiestos-actualizados', { detail }));
}

async function cargarRegistros(carril = obtenerCarril(), fecha = obtenerFecha()) {
    cargarIndicadoresCarriles(fecha, carril);
    const requestId = ++state.requestId;
    state.manifiestos = [];
    state.firmas = [];
    state.visitas = [];
    state.errors = {};
    const routeSummary = $('dl-manifest-route-summary');
    if (routeSummary) {
        routeSummary.textContent = carril && fecha
            ? `${carril} · ${fecha}`
            : 'Selecciona un carril y una fecha para consultar los registros.';
    }

    if (!carril || !fecha) {
        mensaje('Selecciona un carril y una fecha para consultar los registros.', 'error');
        notificarActualizacion();
        return true;
    }
    if (!supabaseClient) {
        mensaje('No se pudo consultar la base de datos: Supabase no está disponible.', 'error');
        notificarActualizacion();
        return true;
    }

    mensaje('Consultando información de la aplicación móvil…');
    try {
        const [manifiestos, firmas, visitas] = await Promise.all([
            consultaTabla(TABLE_MANIFIESTOS, carril, fecha),
            consultaTabla(TABLE_FIRMAS, carril, fecha),
            consultaTabla(TABLE_VISITAS, carril, fecha)
        ]);
        if (requestId !== state.requestId) return false;

        state.manifiestos = manifiestos.data || [];
        state.firmas = firmas.data || [];
        state.visitas = visitas.data || [];
        state.errors = {
            [TABLE_MANIFIESTOS]: manifiestos.error,
            [TABLE_FIRMAS]: firmas.error,
            [TABLE_VISITAS]: visitas.error
        };
        const failures = Object.entries(state.errors)
            .filter(([, error]) => error)
            .map(([table, error]) => `${table}: ${error.message || error}`);
        mensaje(
            failures.length
                ? `Algunos datos no están disponibles. ${failures.join(' · ')}`
                : `Consulta completada: ${cantidad(state.manifiestos.length, 'contenedor', 'contenedores')}, ${cantidad(state.firmas.length, 'recepción', 'recepciones')} y ${cantidad(state.visitas.length, 'visita móvil', 'visitas móviles')}.`,
            failures.length ? 'error' : 'success'
        );
        notificarActualizacion({
            fecha,
            manifiestos: manifiestos.error ? null : state.manifiestos.length
        });
        return true;
    } catch (error) {
        if (requestId !== state.requestId) return false;
        console.error('Error consultando los registros móviles de distribución local:', error);
        mensaje(`No se pudieron consultar los registros: ${error.message || error}`, 'error');
        notificarActualizacion();
        return true;
    }
}

export function cargarManifiestosRuta(carril, fecha) {
    return cargarRegistros(carril, fecha);
}

export async function cargarHistorialVisitas(carril, fecha) {
    if (!carril || !fecha) throw new Error('Selecciona un carril y una fecha para consultar el historial.');
    if (!supabaseClient) throw new Error('Supabase no está disponible para consultar el historial móvil.');

    const variantes = variantesCarril(carril);
    const [visitas, firmas, manifiestos] = await Promise.all([
        consultaTabla(TABLE_VISITAS, carril, fecha).order('id', { ascending: true }),
        consultaTabla(TABLE_FIRMAS, carril, fecha),
        supabaseClient.from(TABLE_MANIFIESTOS).select('sucursal').in('carril', variantes).eq('fecha', fecha)
    ]);
    const errores = [
        [TABLE_VISITAS, visitas.error],
        [TABLE_FIRMAS, firmas.error],
        [TABLE_MANIFIESTOS, manifiestos.error]
    ].filter(([, error]) => error);

    if (errores.length) {
        throw new Error(`No se pudo consultar el historial móvil: ${errores.map(([table, error]) => `${table}: ${error.message || error}`).join(' · ')}`);
    }

    const sucursales = [...new Set((manifiestos.data || [])
        .map(row => String(row.sucursal || '').trim())
        .filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }));

    return {
        visitas: visitas.data || [],
        firmas: firmas.data || [],
        sucursales
    };
}

export async function inicializarManifiestos() {
    if (state.initialized) return;
    state.initialized = true;

    const admin = esUsuarioAdmin();
    $('dl-manifest-import').hidden = !admin;
    $('dl-btn-upload-manifest').hidden = !admin;
    actualizarContextoCarga();

    $('dl-btn-upload-manifest')?.addEventListener('click', () => {
        const panel = $('dl-manifest-panel');
        panel.hidden = !panel.hidden;
        $('dl-btn-upload-manifest').setAttribute('aria-expanded', String(!panel.hidden));
        actualizarContextoCarga();
        if (!panel.hidden) {
            cargarRegistros();
            cargarPlanillas();
        }
    });

    $('dl-manifest-file')?.addEventListener('change', event => {
        prepararPlanilla(event.target.files?.[0]);
    });
    $('dl-manifest-upload')?.addEventListener('click', publicarPlanilla);

    $('dl-manifest-panel')?.addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target : null;
        const deleteDate = target?.closest('[data-manifest-delete-date]')?.dataset.manifestDeleteDate;
        const downloadButton = target?.closest('[data-manifest-download-date]');
        const downloadDate = downloadButton?.dataset.manifestDownloadDate;
        const downloadFormat = downloadButton?.dataset.manifestDownloadFormat;
        const action = target?.closest('[data-manifest-action]')?.dataset.manifestAction;
        if (deleteDate) {
            eliminarPlanilla(deleteDate);
            return;
        }
        if (downloadDate) {
            descargarPlanilla(downloadDate, downloadFormat);
            return;
        }
        if (action === 'close') {
            $('dl-manifest-panel').hidden = true;
            $('dl-btn-upload-manifest')?.setAttribute('aria-expanded', 'false');
        } else if (action === 'refresh') {
            Promise.all([cargarRegistros(), cargarPlanillas()]);
        } else if (action === 'refresh-plans') {
            cargarPlanillas();
        }
    });

    $('dl-select-carril')?.addEventListener('change', actualizarContextoCarga);
    $('dl-fecha')?.addEventListener('change', actualizarContextoCarga);
    $('dl-manifest-planillas-fecha')?.addEventListener('change', renderPlanillas);

    document.addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target : null;
        const number = target?.closest('[data-dl-count-lane]')?.dataset.dlCountLane;
        if (!number) return;
        const select = $('dl-select-carril');
        const option = Array.from(select?.options || []).find(item => claveCarril(item.value) === `CARRIL${number}`);
        if (!select || !option || select.disabled) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    state.planillasRealtimeChannel = supabaseClient?.channel('manifiestos-web-sync')
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: TABLE_MANIFIESTOS
        }, () => {
            clearTimeout(state.planillasRefreshTimer);
            state.planillasRefreshTimer = setTimeout(() => {
                cargarIndicadoresCarriles(obtenerFecha(), obtenerCarril());
                if ($('dl-manifest-panel') && !$('dl-manifest-panel').hidden) {
                    Promise.all([cargarPlanillas(), cargarRegistros()]);
                }
            }, 500);
        })
        .subscribe((status, error) => {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                console.warn('Sincronización en tiempo real no disponible; puedes actualizar manualmente.', error);
            }
        });
}

export async function abrirManifiestos() {
    if (!state.initialized || $('dl-manifest-panel')?.hidden) return;
    await cargarRegistros();
}
