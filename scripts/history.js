import { appState, getDisplayDestino } from './app-state.js';
import { mostrarDetalle } from './guide-details.js';
import { generarPaginacionHTML, obtenerGuiasPermitidasPorRol } from './guides-list.js';
import { pluralizarEmpaque } from './utils.js';

// ==========================================
// HISTÓRICO Y EXPORTACIÓN (EXCEL Y CSV)
// ==========================================
export function cambiarPaginaHistorico(page) {
    if (page < 1) return;
    appState.currentPageHistorico = page;
    renderTablaHistorico();
};

export function filtrarHistorico() {
    let filtrados = obtenerGuiasPermitidasPorRol(true);
    const fInicio = document.getElementById('filtro-fecha-inicio-hist').value;
    const fFin = document.getElementById('filtro-fecha-fin-hist').value;
    const q = (document.getElementById('search-historico')?.value || '').toLowerCase().trim();

    if (q) {
        filtrados = filtrados.filter(g => {
            let labelEstado = (g.estado || 'activo').toLowerCase();
            if (labelEstado === 'activo') labelEstado = 'en camino';
            return (g.numero_guia || '').toLowerCase().includes(q) ||
                   getDisplayDestino(g).toLowerCase().includes(q) ||
                   (g.transporte || '').toLowerCase().includes(q) ||
                   (g.descripcion_contenido || '').toLowerCase().includes(q) ||
                   (g.sucursal || '').toLowerCase().includes(q) ||
                   labelEstado.includes(q);
        });
    }
    if (fInicio) { const dInicio = new Date(fInicio).getTime(); filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() >= dInicio); }
    if (fFin) { const dFin = new Date(fFin).getTime() + 86400000; filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() <= dFin); }
    return filtrados;
}

export function renderTablaHistorico() {
    const tbody = document.getElementById('tablaHistoricoBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const datosFiltrados = filtrarHistorico();

    if (datosFiltrados.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No hay registros para este filtro.</td></tr>';
        document.getElementById('pag-historico').innerHTML = '';
        return;
    }

    const start = (appState.currentPageHistorico - 1) * appState.itemsPerPageHistorico;
    const end = start + appState.itemsPerPageHistorico;
    const itemsAMostrar = datosFiltrados.slice(start, end);

    itemsAMostrar.forEach((guia, index) => {
        const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
        const fecha = new Date(guia.fecha_registro).toLocaleString();
        const destStr = getDisplayDestino(guia);
        
        let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
        if ((guia.estado || '').toLowerCase() === 'completado') badgeEnvio = '<span class="badge badge-success">Completado</span>';
        if ((guia.estado || '').toLowerCase() === 'eliminado') badgeEnvio = '<span class="badge badge-danger">Eliminado</span>';

        const tr = document.createElement('tr');
        tr.style.cursor = 'pointer';
        tr.onclick = () => mostrarDetalle(guia.id);
        tr.innerHTML = `
            <td>${start + index + 1}</td>
            <td><b>#${numGuia}</b></td>
            <td>${fecha}</td>
            <td>${guia.sucursal || 'Farmacias Chávez S.A.'}</td>
            <td><b>${destStr}</b></td>
            <td>${guia.transporte || '-'}</td>
            <td>${badgeEnvio}</td>
            <td>${pluralizarEmpaque(guia.cantidad, guia.tipo_empaque)}</td>
        `;
        tbody.appendChild(tr);
    });

    document.getElementById('pag-historico').innerHTML = generarPaginacionHTML(datosFiltrados.length, appState.currentPageHistorico, appState.itemsPerPageHistorico, 'cambiarPaginaHistorico');
}

export function exportarHistorico(comoExcel = true) {
    const datosFiltrados = filtrarHistorico();
    if(datosFiltrados.length === 0) return alert("No hay datos para exportar");

    const datosExport = datosFiltrados.map((g, index) => ({
        "#": index + 1,
        "Nro Guía": g.numero_guia || g.id.substring(0, 8).toUpperCase(),
        "Fecha Registro": g.fecha_registro ? new Date(g.fecha_registro).toLocaleString() : '',
        "Tipo de Envío": g.tipo_envio || 'N/A',
        "Estado": g.estado || 'Activo',
        "Usuario Creador": g.creado_por || 'N/A',
        "Sucursal Origen": g.sucursal || '',
        "Destino (Localidad)": getDisplayDestino(g),
        "Dirección": g.direccion || '',
        "Transporte": g.transporte || '',
        "Tipo Transporte": g.tipo_transporte || '',
        "Contenido": g.descripcion_contenido || '',
        "Bultos": g.cantidad || 1,
        "Tipo Empaque": g.tipo_empaque || 'CAJA',
        "Peso Físico (Kg)": g.peso_kg || 0,
        "Peso Volumétrico": g.peso_volumetrico || 0,
        "Precio Adicional (Bs)": g.precio_adicional || 0,
        "Costo Total (Bs)": g.costo_total || 0,
        "N° Entrega": g.numero_entrega || 'N/A',
        "N° Traspaso": g.numero_traspaso || 'N/A',
        "Observaciones": g.observaciones || 'SIN NOVEDADES',
        "Modificado por": g.modificado_por || 'N/A',
        "Fecha Modificación": g.fecha_modificacion ? new Date(g.fecha_modificacion).toLocaleString() : 'N/A'
    }));

    descargarArchivoSheetJS(datosExport, 'Historico_Guias', comoExcel);
}

export function descargarArchivoSheetJS(jsonData, prefix, comoExcel) {
    const ws = XLSX.utils.json_to_sheet(jsonData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Datos");
    
    const ahora = new Date();
    const fechaStr = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}_${String(ahora.getHours()).padStart(2, '0')}-${String(ahora.getMinutes()).padStart(2, '0')}`;
    const ext = comoExcel ? 'xlsx' : 'csv';
    XLSX.writeFile(wb, `${prefix}_${fechaStr}.${ext}`, { bookType: ext });
}

