import { appState, supabaseClient } from './app-state.js';
import { descargarArchivoSheetJS } from './history.js';

// Consultas, renderizado y exportación del historial de auditoría.
export async function cargarAuditoria() {
    try {
        const btn = document.getElementById('btn-actualizar-auditoria');
        if(btn) btn.innerText = 'Cargando...';
        
        const { data, error } = await supabaseClient
            .from('historial_guias')
            .select('id, fecha_cambio, numero_guia, guia_id, usuario, accion, campo_modificado, valor_anterior, valor_nuevo')
            .order('fecha_cambio', { ascending: false })
            .limit(200); 

        if (error) throw error;
        appState.listaAuditoria = data || [];
        renderTablaAuditoria();
        
        if(btn) btn.innerText = '🔄 Actualizar';
    } catch (error) { 
        console.error('Error al cargar auditoría:', error); 
    }
}

export function renderTablaAuditoria() {
    const tbody = document.getElementById('tablaAuditoriaBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (appState.listaAuditoria.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">No hay registros de auditoría disponibles.</td></tr>';
        return;
    }

    appState.listaAuditoria.forEach(reg => {
        const tr = document.createElement('tr');
        const acc = (reg.accion || '').toUpperCase();
        let badgeAccion = `<span class="badge" style="background:#6c757d; color:white;">${acc}</span>`;
        if (acc === 'MODIFICAR' || acc === 'EDITAR') badgeAccion = `<span class="badge badge-warning">${acc}</span>`;
        if (acc === 'CREAR' || acc === 'CREADO') badgeAccion = `<span class="badge badge-success">${acc}</span>`;
        if (acc === 'ELIMINAR') badgeAccion = `<span class="badge badge-danger">${acc}</span>`;

        tr.innerHTML = `
            <td>${reg.fecha_cambio ? new Date(reg.fecha_cambio).toLocaleString() : '-'}</td>
            <td><b style="color: var(--bg-sidebar);">${reg.numero_guia || reg.guia_id || '-'}</b></td>
            <td><b>${reg.usuario || '-'}</b></td>
            <td>${badgeAccion}</td>
            <td><span class="filter-tag" style="padding: 3px 10px;">${reg.campo_modificado || '-'}</span></td>
            <td style="color:#E25E66; font-size:12px; text-decoration: line-through;">${reg.valor_anterior || '-'}</td>
            <td style="color:#00C853; font-size:12px; font-weight:800;">${reg.valor_nuevo || '-'}</td>
        `;
        tbody.appendChild(tr);
    });
}

export function exportarAuditoria(comoExcel = true) {
    if(appState.listaAuditoria.length === 0) return alert("No hay datos para exportar");

    const datosExport = appState.listaAuditoria.map(reg => ({
        "Fecha Cambio": reg.fecha_cambio ? new Date(reg.fecha_cambio).toLocaleString() : '-',
        "Usuario Editor": reg.usuario || '-',
        "Acción": reg.accion || '-',
        "Guía ID": reg.guia_id || '-',
        "Nro Guía": reg.numero_guia || '-',
        "Columna Modificada": reg.campo_modificado || '-',
        "Valor Anterior": reg.valor_anterior || '-',
        "Valor Nuevo": reg.valor_nuevo || '-'
    }));

    descargarArchivoSheetJS(datosExport, 'Auditoria_Sistema', comoExcel);
};
