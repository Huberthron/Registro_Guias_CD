import { appState, esUsuarioAdmin, supabaseClient } from './app-state.js';

// Carga y administración de proveedores de transporte.
let todosLosProveedores = [];
let transportesActivos = [];
const empresasBase = ['Thunuppa Xpress', 'BC Plus', 'Moxbor (Osyuaa)', 'Kolla Plus'];

export function getTransporteNameByEmail(email) {
    if (!email) return null;
    const e = email.toLowerCase();
    if (e.includes('bc-plus')) return 'BC Plus';
    if (e.includes('thunupaxpress')) return 'Thunuppa Xpress';
    if (e.includes('moxbor')) return 'Moxbor (Osyuaa)';
    if (e.includes('kollaplus')) return 'Kolla Plus';

    const dominio = e.split('@')[1]?.trim();
    if (dominio && transportesActivos.length > 0) {
        const encontrado = transportesActivos.find(t => t.dominio_autorizado && t.dominio_autorizado.toLowerCase().trim() === dominio);
        if (encontrado) return encontrado.nombre_empresa;
    }
    return null;
}

export async function cargarTransportes() {
    let data = null;
    let error = null;
    try {
        const resultado = await supabaseClient
            .from('proveedores_transporte')
            .select('id, nombre_empresa, estado, dominio_autorizado')
            .order('id', { ascending: true });
        data = resultado.data;
        error = resultado.error;
    } catch (err) {
        error = err;
    }

    if (error) {
        console.error('Error al cargar proveedores de transporte:', error);
        const detalleError = error.message ? ` ${error.message}` : '';
        alert(`No se pudo consultar el catálogo de transportes.${detalleError} Se mostrarán las empresas base; verifica tu conexión o permisos.`);
    }

    todosLosProveedores = data || [];
    transportesActivos = todosLosProveedores.filter(t => (t.estado || '').toLowerCase() === 'activo');

    const select = document.getElementById('transporte');
    if (select) {
        select.innerHTML = '<option value="">Seleccione empresa</option>';
        const proveedorPorNombre = new Map(todosLosProveedores.map(proveedor => [
            (proveedor.nombre_empresa || '').trim().toLowerCase(),
            proveedor
        ]));
        const nombres = [];
        const nombresVistos = new Set();
        const agregarNombre = nombre => {
            const clave = (nombre || '').trim().toLowerCase();
            if (clave && !nombresVistos.has(clave)) {
                nombresVistos.add(clave);
                nombres.push(nombre.trim());
            }
        };

        empresasBase.forEach(nombre => {
            const proveedor = proveedorPorNombre.get(nombre.toLowerCase());
            if (!proveedor || (proveedor.estado || '').toLowerCase() === 'activo') agregarNombre(nombre);
        });
        transportesActivos.forEach(proveedor => agregarNombre(proveedor.nombre_empresa));

        nombres.forEach(nombre => {
            const opt = document.createElement('option');
            opt.value = nombre;
            opt.text = nombre;
            select.appendChild(opt);
        });

        if (appState.perfilUsuario && esUsuarioAdmin()) {
            const optNueva = document.createElement('option');
            optNueva.value = 'Agregar Transporte';
            optNueva.text = 'Agregar nuevo...';
            select.appendChild(optNueva);
        }
    }

    renderListaProveedoresAdmin();
    return !error;
}

export async function agregarProveedorTransporte(nombre, dominio) {
    const nombreLimpio = String(nombre || '').trim();
    const dominioLimpio = String(dominio || '').trim().toLowerCase();
    if (!nombreLimpio || !dominioLimpio) {
        throw new Error('El nombre de la empresa y el dominio autorizado son obligatorios.');
    }
    if (todosLosProveedores.some(proveedor =>
        (proveedor.nombre_empresa || '').trim().toLowerCase() === nombreLimpio.toLowerCase()
    )) {
        throw new Error('Ya existe un proveedor con ese nombre.');
    }

    const { error } = await supabaseClient.from('proveedores_transporte').insert([{
        nombre_empresa: nombreLimpio,
        dominio_autorizado: dominioLimpio,
        estado: 'Activo'
    }]);
    if (error) throw error;

    await cargarTransportes();
    const select = document.getElementById('transporte');
    if (select && !Array.from(select.options).some(option => option.value === nombreLimpio)) {
        const option = document.createElement('option');
        option.value = nombreLimpio;
        option.text = nombreLimpio;
        const optionAgregar = Array.from(select.options).find(item => item.value === 'Agregar Transporte');
        select.insertBefore(option, optionAgregar || null);
    }
    return nombreLimpio;
}

export function renderListaProveedoresAdmin() {
    const container = document.getElementById('lista-proveedores-admin');
    if (!container) return;
    if (todosLosProveedores.length === 0) {
        container.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">No hay empresas registradas.</p>';
        return;
    }

    container.innerHTML = todosLosProveedores.map(prov => {
        const isActivo = (prov.estado || '').toLowerCase() === 'activo';
        return `
            <div class="settings-row">
                <div class="settings-info">
                    <h4>${prov.nombre_empresa} <span class="badge ${isActivo ? 'badge-success' : 'badge-danger'}" style="margin-left: 8px; font-size: 9px;">${prov.estado}</span></h4>
                    <p>Dominio autorizado: <b>${prov.dominio_autorizado || 'N/A'}</b></p>
                </div>
                <label class="switch" title="Activar / Inactivar proveedor">
                    <input type="checkbox" ${isActivo ? 'checked' : ''} onchange="toggleEstadoProveedor(${prov.id}, '${prov.estado}')">
                    <span class="slider"></span>
                </label>
            </div>
        `;
    }).join('');
}

export async function toggleEstadoProveedor(id, estadoActual) {
    const nuevoEstado = (estadoActual || '').toLowerCase() === 'activo' ? 'Inactivo' : 'Activo';
    const { error } = await supabaseClient.from('proveedores_transporte').update({ estado: nuevoEstado }).eq('id', id);
    if (error) {
        alert('Error al cambiar estado: ' + error.message);
    }
    await cargarTransportes();
};
