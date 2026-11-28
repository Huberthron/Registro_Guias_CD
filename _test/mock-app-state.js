const params = new URLSearchParams(location.search);
const rol = params.get('rol') || 'admin';
const email = params.get('email') || (rol === 'admin' ? 'admin@farmaciaschavez.com.bo' : 'chofer1@deltax.com.bo');

export const EMPRESA_POR_DOMINIO_LOCAL = { 'deltax.com.bo': 'Delta X', 'jyn.com.bo': 'JyN' };

export const appState = {
    userSession: { user: { email, user_metadata: { nombre_ayudante: 'Ayudante Prueba' } } },
    perfilUsuario: { nombre_completo: rol === 'admin' ? 'Admin Prueba' : 'Chofer Uno', rol: rol === 'admin' ? 'Administrador' : 'Usuario', proveedores_transporte: null }
};
export const esUsuarioAdmin = () => rol === 'admin';
export const esUsuarioDistribucionLocal = () => rol === 'local';
export const esUsuarioDistribucionRegional = () => false;
export const esUsuarioTransportista = () => false;
export const getDominioUsuario = () => email.split('@')[1];
export const resetInactivityTimer = () => {};

// ---------- Supabase falso con la lógica del script SQL ----------
const ahora = () => Date.now();
const db = {
    sucursales_locales: [],
    asignacion_carriles: [],
    proveedores_transporte: [],
    permisos_carriles_usuarios: [],
    gps_local_sesiones: [],
    rastreo_local_puntos: [],
    manifiesto_contenedores_local: [],
    recepcion_firmas_sucursal: [],
    visitas_locales: []
};
const centro = [-17.535563, -63.121063];
['C1', 'C2', 'C3', 'C4'].forEach((c, ci) => {
    db.asignacion_carriles.push({ carril: c, empresa_transporte: ci % 2 ? 'JyN' : 'Delta X' });
    for (let i = 1; i <= 4; i++) {
        db.sucursales_locales.push({
            id: ci * 10 + i, nombre: `Suc ${c}-${i}`, carril: c, estado: 'Activo', orden: i,
            latitud: Number((centro[0] - 0.01 * i * (ci % 2 ? 1 : -0.3) - 0.004 * ci).toFixed(6)),
            longitud: Number((centro[1] + 0.012 * i * (ci < 2 ? 1 : -1)).toFixed(6))
        });
    }
});
db.asignacion_carriles.push(
    { carril: 'CARRIL 2', empresa_transporte: 'Delta X', ultima_actualizacion: new Date().toISOString() },
    { carril: 'Carril C3', empresa_transporte: 'JyN', ultima_actualizacion: new Date().toISOString() }
);
db.permisos_carriles_usuarios.push({ email: 'chofer1@deltax.com.bo', carril: 'C1' }, { email: 'chofer2@deltax.com.bo', carril: 'C1' });

const canalesCambios = [];
const canalesBroadcast = [];
export const bus = {
    emitirPunto: payload => canalesBroadcast
        .filter(c => c.topic === `gps-local-broadcast:${payload.carril}`)
        .forEach(c => c.cb({ payload })),
    llamadas: [],
    writes: [],
    canales: [],
    storageRemovals: [],
    db
};
function emitirCambio(tabla, eventType, fila) {
    canalesCambios.filter(c => c.table === tabla).forEach(c => c.cb({ eventType, new: fila, old: fila }));
}

function builder(tabla) {
    let filas = db[tabla] || [];
    let deleting = false;
    const b = {
        select() { return b; },
        order() { return b; },
        range(a, z) { filas = filas.slice(a, z + 1); return b; },
        eq(col, val) { filas = filas.filter(f => f[col] === val); return b; },
        in(col, values) { filas = filas.filter(f => values.includes(f[col])); return b; },
        insert(x) { [].concat(x).forEach(r => db[tabla].push({ id: db[tabla].length + 1, ...r })); return Promise.resolve({ error: null }); },
        delete() { deleting = true; return b; },
        upsert(value, options = {}) {
            const rows = Array.isArray(value) ? value : [value];
            const conflict = String(options.onConflict || 'id').split(',');
            if (!db[tabla]) return Promise.resolve({ error: { message: 'sin tabla' } });
            bus.writes.push({ table: tabla, operation: 'upsert', rows: rows.map(row => ({ ...row })) });
            rows.forEach(row => {
                const index = db[tabla].findIndex(existing =>
                    conflict.every(column => String(existing[column]) === String(row[column]))
                );
                if (index >= 0) {
                    db[tabla][index] = { ...db[tabla][index], ...row };
                    emitirCambio(tabla, 'UPDATE', { ...db[tabla][index] });
                } else {
                    db[tabla].push({ id: db[tabla].length + 1, ...row });
                    emitirCambio(tabla, 'INSERT', { ...db[tabla][db[tabla].length - 1] });
                }
            });
            return Promise.resolve({ error: null });
        },
        update() { return Promise.resolve({ error: null }); },
        then(res, rej) {
            if (deleting) {
                const removed = new Set(filas);
                db[tabla] = db[tabla].filter(row => !removed.has(row));
                filas.forEach(row => emitirCambio(tabla, 'DELETE', { ...row }));
                return Promise.resolve({ data: null, error: null }).then(res, rej);
            }
            return Promise.resolve({ data: filas.map(f => ({ ...f })), error: db[tabla] ? null : { message: 'sin tabla' } }).then(res, rej);
        }
    };
    return b;
}

function rpc(nombre, args) {
    bus.llamadas.push({ nombre, args });
    if (nombre === 'registrar_ubicacion_gps_local') {
        const puedeEscribir = rol === 'admin' || rol === 'local';
        const puntos = args.p_puntos || [];
        if (!puedeEscribir || puntos.some(p => p.usuario !== email || p.sesion_id !== args.p_sesion)) {
            return Promise.resolve({ data: { ok: false, motivo: 'sin_permiso' }, error: null });
        }
        let insertados = 0;
        puntos.forEach(punto => {
            if (punto.guardar_historial === false) return;
            if (db.rastreo_local_puntos.some(row => row.punto_id === punto.punto_id)) return;
            const fecha = new Date(punto.registrado_at).toLocaleDateString('en-CA');
            db.rastreo_local_puntos.push({
                id: db.rastreo_local_puntos.length + 1,
                ...punto,
                fecha,
                carril: args.p_carril
            });
            insertados += 1;
        });
        const sesion = db.gps_local_sesiones.find(row => row.carril === args.p_carril);
        const newest = puntos.reduce((latest, point) =>
            !latest || Date.parse(point.registrado_at) > Date.parse(latest.registrado_at) ? point : latest, null);
        if (sesion?.activo && sesion.sesion_id === args.p_sesion && sesion.usuario === email && newest
            && (!sesion.ubicacion_at || Date.parse(newest.registrado_at) > Date.parse(sesion.ubicacion_at))) {
            Object.assign(sesion, {
                latitud: newest.latitud,
                longitud: newest.longitud,
                velocidad_kmh: newest.velocidad_kmh,
                rumbo: newest.rumbo,
                precision_m: newest.precision_m,
                ubicacion_at: newest.registrado_at,
                ubicacion_sesion_id: args.p_sesion,
                ultimo_latido: new Date().toISOString()
            });
            emitirCambio('gps_local_sesiones', 'UPDATE', { ...sesion });
        }
        return Promise.resolve({ data: { ok: true, insertados }, error: null });
    }
    if (nombre === 'eliminar_jornada_manifiesto') {
        const fecha = args.p_fecha;
        const hoy = new Date();
        const fechaHoy = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
        const filasPlanilla = db.manifiesto_contenedores_local.filter(row => row.fecha === fecha);
        if (rol !== 'admin') {
            return Promise.resolve({ data: null, error: { message: 'Solo un administrador puede eliminar una jornada' } });
        }
        if (fecha !== fechaHoy || !filasPlanilla.length) {
            return Promise.resolve({ data: null, error: { message: 'No existe una planilla actual para eliminar' } });
        }

        const stamps = filasPlanilla
            .map(row => Date.parse(row.planilla_cargada_at || row.created_at || ''))
            .filter(Number.isFinite);
        const fechaCarga = Math.max(...stamps);
        if (!stamps.length || Date.now() - fechaCarga >= 4 * 60 * 60 * 1000) {
            return Promise.resolve({ data: null, error: { message: 'Venció la ventana de 4 horas' } });
        }

        const archivos = [];
        const eliminados = {};
        ['visitas_locales', 'recepcion_firmas_sucursal', 'rastreo_local_puntos', 'manifiesto_contenedores_local']
            .forEach(tabla => {
                const eliminadas = db[tabla].filter(row => row.fecha === fecha);
                eliminadas.forEach(row => {
                    Object.entries(row).forEach(([campo, valor]) => {
                        if (/(foto|firma|imagen|image|archivo|respaldo|evidencia)/i.test(campo)
                            && typeof valor === 'string'
                            && /^https?:\/\//i.test(valor)) {
                            archivos.push(valor);
                        }
                    });
                    if (tabla === 'manifiesto_contenedores_local') emitirCambio(tabla, 'DELETE', { ...row });
                });
                db[tabla] = db[tabla].filter(row => row.fecha !== fecha);
                eliminados[tabla] = eliminadas.length;
            });
        return Promise.resolve({
            data: { fecha, eliminados, archivos: [...new Set(archivos)] },
            error: null
        });
    }

    const fila = db.gps_local_sesiones.find(s => s.carril === args.p_carril);
    const vigente = fila && fila.activo && ahora() - Date.parse(fila.ultimo_latido) < 90000;
    if (nombre === 'iniciar_gps_local') {
        if (fila && vigente && !(fila.sesion_id === args.p_sesion && fila.usuario === email)) {
            return Promise.resolve({ data: { ok: false, motivo: 'ocupado', chofer: fila.chofer, usuario: fila.usuario }, error: null });
        }
        const nueva = { carril: args.p_carril, activo: true, sesion_id: args.p_sesion, usuario: email, chofer: args.p_chofer, ayudante: args.p_ayudante, empresa: args.p_empresa, iniciado_at: new Date().toISOString(), ultimo_latido: new Date().toISOString(), detenido_por: null };
        if (fila) Object.assign(fila, nueva); else db.gps_local_sesiones.push(nueva);
        emitirCambio('gps_local_sesiones', 'UPDATE', { ...nueva });
        return Promise.resolve({ data: { ok: true }, error: null });
    }
    if (nombre === 'latido_gps_local') {
        const ok = Boolean(fila && fila.activo && fila.sesion_id === args.p_sesion);
        if (ok) fila.ultimo_latido = new Date().toISOString();
        return Promise.resolve({ data: ok, error: null });
    }
    if (nombre === 'detener_gps_local') {
        if (!fila || !fila.activo) return Promise.resolve({ data: false, error: null });
        const admin = rol === 'admin';
        if (!admin && fila.sesion_id !== args.p_sesion) return Promise.resolve({ data: false, error: null });
        fila.activo = false;
        fila.detenido_por = admin && fila.sesion_id !== args.p_sesion ? email : null;
        emitirCambio('gps_local_sesiones', 'UPDATE', { ...fila });
        return Promise.resolve({ data: true, error: null });
    }
    return Promise.resolve({ data: null, error: { message: 'rpc no disponible en la prueba' } });
}

export const supabaseClient = {
    from: builder,
    rpc,
    storage: {
        url: 'https://test.supabase.co/storage/v1',
        from(bucket) {
            return {
                remove(paths) {
                    bus.storageRemovals.push({ bucket, paths: [...paths] });
                    return Promise.resolve({ data: paths.map(name => ({ name })), error: null });
                }
            };
        }
    },
    channel(topic, config = {}) {
        bus.canales.push({ topic, private: Boolean(config.config?.private) });
        const ch = {
            on(tipo, filtro, cb) {
                if (tipo === 'broadcast') canalesBroadcast.push({ topic, cb });
                else canalesCambios.push({ table: filtro.table, cb });
                return ch;
            },
            subscribe(cb) { if (cb) setTimeout(() => cb('SUBSCRIBED'), 0); return ch; },
            send(message) {
                if (message?.type === 'broadcast') {
                    canalesBroadcast
                        .filter(channel => channel.topic === topic && channel.cb)
                        .forEach(channel => channel.cb({ payload: message.payload }));
                }
                return Promise.resolve('ok');
            }
        };
        return ch;
    },
    removeChannel() { return Promise.resolve('ok'); }
};
