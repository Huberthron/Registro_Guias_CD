import { appState, esUsuarioAdmin, supabaseClient } from './app-state.js';

// Carga y administración de proveedores de transporte.
let todosLosProveedores = [];
let transportesActivos = [];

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
    const { data, error } = await supabaseClient
        .from('proveedores_transporte')
        .select('id, nombre_empresa, estado, dominio_autorizado, logo_url')
        .order('id', { ascending: true });
    if (!error && data) {
        todosLosProveedores = data;
        transportesActivos = data.filter(t => (t.estado || '').toLowerCase() === 'activo');

        const select = document.getElementById('transporte');
        if (select) {
            select.innerHTML = '<option value="">Seleccione empresa</option>';
            const nombresBase = ['Thunuppa Xpress', 'BC Plus', 'Moxbor (Osyuaa)', 'Kolla Plus'];
            const nombresActivos = [...new Set([...nombresBase, ...transportesActivos.map(t => t.nombre_empresa)])];

            nombresActivos.forEach(nombre => {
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
    }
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
