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
db.permisos_carriles_usuarios.push({ email: 'chofer1@deltax.com.bo', carril: 'C1' }, { email: 'chofer2@deltax.com.bo', carril: 'C1' });

const canalesCambios = [];
const canalesBroadcast = [];
export const bus = {
    emitirPunto: payload => canalesBroadcast.forEach(c => c.cb({ payload })),
    llamadas: [],
    writes: [],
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
    channel() {
        const ch = {
            on(tipo, filtro, cb) {
                if (tipo === 'broadcast') canalesBroadcast.push({ cb });
                else canalesCambios.push({ table: filtro.table, cb });
                return ch;
            },
            subscribe(cb) { if (cb) setTimeout(() => cb('SUBSCRIBED'), 0); return ch; },
            send() { return Promise.resolve('ok'); }
        };
        return ch;
    }
};
