import { aplicarReglasTransporte, generarNumeroGuiaCorrelativo } from './app-shell.js';
import { appState, esUsuarioAdmin, getDisplayDestino, supabaseClient } from './app-state.js';
import { addTag, renderTags } from './form-tools.js';
import { cargarGuias } from './guides-list.js';
import { detenerTransmisionGPS, obtenerEstadoGpsLocal } from './gps-tracking.js';
import { comprimirImagenSiAplica } from './utils.js';

// ==========================================
// ACCIONES CRUD SOBRE GUÍAS (COMPLETAR, REVERTIR, EDITAR, ELIMINAR)
// ==========================================
export async function marcarCompletado(id) {
    const guia = appState.listaDeGuias.find(g => g.id === id);
    if(!guia) return;
    
    const estadoGuia = (guia.estado || '').toLowerCase();
    if(estadoGuia === 'completado') {
        alert('🔒 Acción denegada: La guía ya está completada.');
        return;
    }

    let notasRecepcion = prompt(
        "¿Deseas registrar alguna observación al recibir la guía? (Ej: 'Cajas rotas', 'Faltó mercancía').\n\nDeja 'SIN NOVEDADES' o escribe el detalle y presiona Aceptar.", 
        "SIN NOVEDADES"
    );

    if (notasRecepcion === null) return; 
    notasRecepcion = notasRecepcion.trim();

    let observaciones = guia.observaciones || '';
    if (notasRecepcion !== '' && notasRecepcion.toUpperCase() !== 'SIN NOVEDADES') {
        if (observaciones !== '') {
            observaciones += `\n[Recepción]: ${notasRecepcion}`;
        } else {
            observaciones = notasRecepcion;
        }
    } else if (notasRecepcion.toUpperCase() === 'SIN NOVEDADES' && observaciones === '') {
        observaciones = 'SIN NOVEDADES';
    }

    try {
        // Si el chofer estaba transmitiendo esta guía, se apaga su GPS automáticamente al completarla
        if (obtenerEstadoGpsLocal().guiaId === id) {
            await detenerTransmisionGPS();
        }

        const { error } = await supabaseClient.from('guias').update({ 
            estado: 'COMPLETADO', 
            gps_activo: false, // Desactivar señal
            velocidad_kmh: 0,
            observaciones: observaciones,
            modificado_por: appState.userSession.user.email, 
            fecha_modificacion: new Date().toISOString() 
        }).eq('id', id);
        if(error) throw error;
        
        // Guardar el rastro local en la base de datos (si existe la columna ruta_historica)
        try {
            const rastro = localStorage.getItem('rastro_real_gps_' + id);
            if (rastro) {
                await supabaseClient.from('guias').update({ ruta_historica: JSON.parse(rastro) }).eq('id', id);
            }
        } catch(e) { console.warn("No se pudo guardar ruta histórica", e); }
        
        cargarGuias();
    } catch(err) { alert('Error: ' + err.message); }
};

export async function revertirGuia(id) {
    if (!esUsuarioAdmin()) {
        alert('🔒 Solo un Administrador puede revertir una guía completada.');
        return;
    }
    if (!confirm('¿Estás seguro de revertir esta guía al estado "En Camino"?')) return;

    try {
        const { error } = await supabaseClient.from('guias').update({
            estado: 'Activo',
            modificado_por: appState.userSession.user.email,
            fecha_modificacion: new Date().toISOString()
        }).eq('id', id);
        if (error) throw error;
        cargarGuias();
    } catch (err) {
        alert('Error al revertir guía: ' + err.message);
    }
};

export async function eliminarGuia(id) {
    const guia = appState.listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const currentUserEmail = appState.userSession?.user?.email;
    const isOwner = appState.userSession && (guia.user_id === appState.userSession.user.id || guia.creado_por === currentUserEmail);
    const isAdmin = esUsuarioAdmin();
    if(!isOwner && !isAdmin) {
        alert('🔒 Acción denegada: Solo el creador de la guía o el administrador general pueden eliminarla.');
        return;
    }

    const estadoGuia = (guia.estado || '').toLowerCase();
    if(estadoGuia === 'completado') {
        alert('🔒 Acción denegada: No se puede eliminar una guía que ya está completada.');
        return;
    }

    if(!confirm('¿Estás SEGURO de eliminar este registro? (Quedará en el Histórico para trazabilidad)')) return;
    try {
        const { error } = await supabaseClient.from('guias').update({
            estado: 'ELIMINADO',
            modificado_por: appState.userSession.user.email,
            fecha_modificacion: new Date().toISOString()
        }).eq('id', id);
        if(error) throw error; 
        cargarGuias();
    } catch(err) { alert('Error: ' + err.message); }
};

export function editarGuia(id) {
    const guia = appState.listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const currentUserEmail = appState.userSession?.user?.email;
    const isOwner = appState.userSession && (guia.user_id === appState.userSession.user.id || guia.creado_por === currentUserEmail);
    const isAdmin = esUsuarioAdmin();
    if(!isOwner && !isAdmin) {
        alert('🔒 Acción denegada: Solo el creador de la guía o el administrador general pueden editarla.');
        return;
    }

    const estadoGuia = (guia.estado || '').toLowerCase();
    if(estadoGuia === 'completado') {
        alert('🔒 Acción denegada: Esta guía ya ha sido completada y no admite modificaciones.');
        return;
    }

    document.getElementById('editando_id').value = guia.id;
    document.getElementById('lbl-autogen').style.display = 'none';
    document.getElementById('numero_guia').value = guia.numero_guia || '';
    
    const destVal = getDisplayDestino(guia) !== 'N/A' ? getDisplayDestino(guia) : '';
    ensureOptionExists('destino', destVal);
    ensureOptionExists('direccion', guia.direccion);
    ensureOptionExists('transporte', guia.transporte);
    ensureOptionExists('tipo_empaque', guia.tipo_empaque);
    ensureOptionExists('origen', guia.sucursal);
    ensureOptionExists('tipo_transporte', guia.tipo_transporte);
    ensureOptionExists('tipo_envio', guia.tipo_envio);

    document.getElementById('link_google_maps').value = guia.link_google_maps || '';
    document.getElementById('telefono').value = guia.telefono || '';
    document.getElementById('attn').value = guia.attn || '';
    document.getElementById('tipo_empaque').value = guia.tipo_empaque || 'CAJA';
    document.getElementById('cantidad').value = guia.cantidad || 1;
    document.getElementById('descripcion_contenido').value = guia.descripcion_contenido || '';
    document.getElementById('observaciones').value = guia.observaciones || '';
    document.getElementById('origen').value = guia.sucursal || 'Santa Cruz';
    document.getElementById('tipo_transporte').value = guia.tipo_transporte || '';
    document.getElementById('tipo_envio').value = guia.tipo_envio || '';
    
    document.getElementById('peso_kg').value = guia.peso_kg || 0;
    document.getElementById('peso_volumetrico').value = guia.peso_volumetrico || 0;
    document.getElementById('precio_adicional').value = guia.precio_adicional || 0;
    document.getElementById('costo_total').value = guia.costo_total || 0;
    
    document.getElementById('cant_entregas_pdf').value = guia.cant_entregas_pdf || 0;
    document.getElementById('cant_traspasos_pdf').value = guia.cant_traspasos_pdf || 0;

    appState.entregasArray = guia.numero_entrega ? guia.numero_entrega.split(/[\s,]+/).map(s => s.trim()).filter(Boolean) : [];
    appState.traspasosArray = guia.numero_traspaso ? guia.numero_traspaso.split(/[\s,]+/).map(s => s.trim()).filter(Boolean) : [];
    renderTags('entrega');
    renderTags('traspaso');
    
    document.getElementById('alerta_pdf_entrega').style.display = 'none';
    document.getElementById('alerta_pdf_traspaso').style.display = 'none';

    aplicarReglasTransporte();

    document.getElementById('titulo-form-registro').innerText = 'Editar Guía N° ' + (guia.numero_guia || '');
    document.getElementById('btn-guardar-guia').innerText = 'Actualizar Guía';
    
    switchView('view-registro-guia');
};

export function ensureOptionExists(selectId, value) {
    if(!value) return;
    const select = document.getElementById(selectId);
    if(!select) return;
    let exists = false;
    for(let i=0; i<select.options.length; i++) { if(select.options[i].value === value) exists = true; }
    if(!exists) {
        const opt = document.createElement('option');
        opt.value = value; opt.text = value;
        select.add(opt, select.options[Math.max(0, select.options.length - 1)]);
    }
    select.value = value;
}

export function initRegistroFormListeners() {
    const registroForm = document.getElementById('registroGuiaForm');
    if (registroForm) registroForm.addEventListener('submit', manejarEnvioGuia);
}

export async function manejarEnvioGuia(e) {
    e.preventDefault(); 
    const btnSubmit = document.getElementById('btn-guardar-guia');
    const originalText = btnSubmit.innerText;
    const editandoId = document.getElementById('editando_id').value;
    
    btnSubmit.innerText = 'Procesando y Guardando...'; btnSubmit.disabled = true;

    try {
        const fileEntrega = document.getElementById('file_pdf_entrega').files[0];
        const fileTraspaso = document.getElementById('file_pdf_traspaso').files[0];
        
        let urlPdfEntrega = null;
        let urlPdfTraspaso = null;

        if (fileEntrega) {
            const fileE = await comprimirImagenSiAplica(fileEntrega, 250);
            const fileNameE = `entrega_${Date.now()}_${fileE.name.replace(/\s+/g, '_')}`;
            const { error: errorE } = await supabaseClient.storage.from('archivos_guias').upload(fileNameE, fileE, {
                cacheControl: '86400',
                upsert: false
            });
            if (errorE) throw errorE;
            urlPdfEntrega = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileNameE).data.publicUrl;
        }

        if (fileTraspaso) {
            const fileT = await comprimirImagenSiAplica(fileTraspaso, 250);
            const fileNameT = `traspaso_${Date.now()}_${fileT.name.replace(/\s+/g, '_')}`;
            const { error: errorT } = await supabaseClient.storage.from('archivos_guias').upload(fileNameT, fileT, {
                cacheControl: '86400',
                upsert: false
            });
            if (errorT) throw errorT;
            urlPdfTraspaso = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileNameT).data.publicUrl;
        }

        ['entrega', 'traspaso'].forEach(t => {
            const inp = document.getElementById('input_' + t);
            if (inp && inp.value.trim() !== '') addTag(t);
        });

        const destinoElegido = document.getElementById('destino').value;
        const transporteElegido = document.getElementById('transporte').value;

        // Si es guía nueva y estaba en "Generando...", asegurar correlativo limpio
        if (!editandoId && (document.getElementById('numero_guia').value === 'Generando...' || !document.getElementById('numero_guia').value.trim())) {
            await generarNumeroGuiaCorrelativo(transporteElegido);
        }

        const datosGuia = {
            empresa_nombre: destinoElegido,
            localidad: destinoElegido, // Guardamos en ambos campos para compatibilidad total Web + Móvil
            direccion: document.getElementById('direccion').value,
            link_google_maps: document.getElementById('link_google_maps').value,
            sucursal: document.getElementById('origen').value,
            transporte: transporteElegido, 
            tipo_transporte: document.getElementById('tipo_transporte').value,
            tipo_envio: document.getElementById('tipo_envio').value,
            telefono: document.getElementById('telefono').value,
            attn: document.getElementById('attn').value,
            tipo_empaque: document.getElementById('tipo_empaque').value,
            cantidad: parseInt(document.getElementById('cantidad').value) || 1,
            descripcion_contenido: document.getElementById('descripcion_contenido').value,
            observaciones: document.getElementById('observaciones').value,
            numero_guia: document.getElementById('numero_guia').value.trim(),
            numero_entrega: document.getElementById('numero_entrega').value,
            numero_traspaso: document.getElementById('numero_traspaso').value,
            cant_entregas_pdf: parseInt(document.getElementById('cant_entregas_pdf').value) || 0,
            cant_traspasos_pdf: parseInt(document.getElementById('cant_traspasos_pdf').value) || 0,
            peso_kg: parseFloat(document.getElementById('peso_kg').value) || 0,
            peso_volumetrico: parseFloat(document.getElementById('peso_volumetrico').value) || 0,
            precio_adicional: parseFloat(document.getElementById('precio_adicional').value) || 0,
            costo_total: parseFloat(document.getElementById('costo_total').value) || 0,
        };

        if (urlPdfEntrega) datosGuia.pdf_entrega = urlPdfEntrega;
        if (urlPdfTraspaso) datosGuia.pdf_traspaso = urlPdfTraspaso;

        let result;
        if (editandoId) {
            datosGuia.modificado_por = appState.userSession.user.email;
            datosGuia.fecha_modificacion = new Date().toISOString();
            result = await supabaseClient.from('guias').update(datosGuia).eq('id', editandoId);
        } else {
            datosGuia.user_id = appState.userSession.user.id;
            datosGuia.creado_por = appState.userSession.user.email;
            datosGuia.estado = 'Activo';
            result = await supabaseClient.from('guias').insert([datosGuia]);
        }

        if (result.error) throw result.error;

        alert(editandoId ? '✅ ¡Guía actualizada correctamente!' : '✅ ¡Tu guía se registró correctamente!');
        document.getElementById('registroGuiaForm').reset();
        
        appState.entregasArray = []; appState.traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        document.getElementById('alerta_pdf_entrega').style.display = 'none';
        document.getElementById('alerta_pdf_traspaso').style.display = 'none';
        
        cargarGuias();
        switchView('view-mis-envios');
    } catch (error) {
        console.error('Error:', error);
        alert('Ocurrió un error: ' + error.message);
    } finally {
        btnSubmit.innerText = originalText; btnSubmit.disabled = false;
    }
}
