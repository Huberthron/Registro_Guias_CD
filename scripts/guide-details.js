import { appState, esUsuarioAdmin, getDisplayDestino } from './app-state.js';
import { formatGoogleMapsUrl } from './utils.js';

// ==========================================
// VISTA DETALLE DE GUÍA
// ==========================================
export function mostrarDetalle(idGuia) {
    const guia = appState.listaDeGuias.find(g => g.id === idGuia);
    if(!guia) return;
    appState.guiaActualDetalleId = idGuia;
    
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    
    document.getElementById('det-titulo').innerText = `Guía N° ${numGuia}`;
    document.getElementById('det-destinatario').innerText = getDisplayDestino(guia);
    document.getElementById('det-fecha').innerText = new Date(guia.fecha_registro).toLocaleString();
    document.getElementById('det-sucursal').innerText = guia.sucursal || '-';
    
    let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
    if((guia.estado || '').toLowerCase() === 'completado') badgeEnvio = '<span class="badge badge-success">Completado</span>';
    if((guia.estado || '').toLowerCase() === 'eliminado') badgeEnvio = '<span class="badge badge-danger">Eliminado</span>';
    document.getElementById('det-estado').innerHTML = badgeEnvio;
    
    document.getElementById('det-transporte').innerText = guia.transporte || '-';
    document.getElementById('det-tipo-transporte').innerText = guia.tipo_transporte || '-';
    document.getElementById('det-tipo-envio').innerText = guia.tipo_envio || '-';
    
    document.getElementById('det-telefono').innerText = guia.telefono || '-';
    document.getElementById('det-direccion').innerText = guia.direccion || '-';
    document.getElementById('det-tipo-empaque').innerText = guia.tipo_empaque || '-';
    document.getElementById('det-cantidad').innerText = guia.cantidad || '1';
    
    document.getElementById('det-costo-total').innerText = `${guia.costo_total || 0} Bs`;
    document.getElementById('det-observaciones').innerText = (guia.observaciones && guia.observaciones.trim() !== '') ? guia.observaciones : 'SIN NOVEDADES';

    document.getElementById('det-attn').innerText = guia.attn || '-';
    document.getElementById('det-descripcion').innerText = guia.descripcion_contenido || '-';

    const msgEntrega = document.getElementById('msg-pdf-entrega');
    if (guia.cant_entregas_pdf > 0) {
        msgEntrega.innerText = `Revisar ${guia.cant_entregas_pdf} Contenedores`;
        msgEntrega.style.display = 'block';
    } else { msgEntrega.style.display = 'none'; }
    document.getElementById('det-entrega').innerText = guia.numero_entrega || 'N/A';
    
    const btnContainerEntrega = document.getElementById('btn-descargar-pdf-entrega-container');
    if (guia.pdf_entrega) {
        btnContainerEntrega.innerHTML = `<a href="${guia.pdf_entrega}" target="_blank" class="btn btn-primary btn-sm">📥 Ver / Descargar Adjunto Entrega</a>`;
    } else { btnContainerEntrega.innerHTML = ''; }

    const msgTraspaso = document.getElementById('msg-pdf-traspaso');
    if (guia.cant_traspasos_pdf > 0) {
        msgTraspaso.innerText = `Revisar ${guia.cant_traspasos_pdf} Traspasos`;
        msgTraspaso.style.display = 'block';
    } else { msgTraspaso.style.display = 'none'; }
    document.getElementById('det-traspaso').innerText = guia.numero_traspaso || 'N/A';
    
    const btnContainerTraspaso = document.getElementById('btn-descargar-pdf-traspaso-container');
    if (guia.pdf_traspaso) {
        btnContainerTraspaso.innerHTML = `<a href="${guia.pdf_traspaso}" target="_blank" class="btn btn-primary btn-sm">📥 Ver / Descargar Adjunto Traspaso</a>`;
    } else { btnContainerTraspaso.innerHTML = ''; }

    const fechaCreacion = guia.fecha_registro ? new Date(guia.fecha_registro).toLocaleString() : '';
    let creadoPor = guia.creado_por || 'No disponible';
    document.getElementById('det-creado-por').innerText = fechaCreacion ? `${creadoPor} (${fechaCreacion})` : creadoPor;

    const rowModificado = document.getElementById('row-modificado-por');
    if (guia.modificado_por) {
        document.getElementById('det-modificado-por').innerText = `${guia.modificado_por} (${new Date(guia.fecha_modificacion).toLocaleString()})`;
        rowModificado.style.display = '';
    } else {
        rowModificado.style.display = 'none';
    }

    // QRs Interactivos (WhatsApp y Google Maps)
    let waPhone = (guia.telefono || '').replace(/\D/g, ''); 
    if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    const waLink = waPhone.length > 0 ? `https://wa.me/${waPhone}` : '';
    const urlImagenQR = waLink ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(waLink)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinTelefono';
    
    const imgQr = document.getElementById('det-qr');
    if (imgQr) imgQr.src = urlImagenQR;
    const boxWa = document.getElementById('qr-whatsapp-box');
    if (boxWa) boxWa.onclick = () => { if (waLink) window.open(waLink, '_blank'); };

    const mapsUrl = formatGoogleMapsUrl(guia.link_google_maps);
    const urlImagenQRMaps = mapsUrl ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(mapsUrl)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinUbicacion';
    
    const imgQrMaps = document.getElementById('det-qr-maps');
    if (imgQrMaps) imgQrMaps.src = urlImagenQRMaps;
    const boxMaps = document.getElementById('qr-maps-box');
    if (boxMaps) boxMaps.onclick = () => { if (mapsUrl) window.open(mapsUrl, '_blank'); };

    const btnIniciar = document.getElementById('btn-iniciar-gps');
    const btnDetener = document.getElementById('btn-detener-gps');
    if (btnIniciar && btnDetener) {
        const gpsActivo = Boolean(guia.gps_activo);
        btnIniciar.style.display = gpsActivo ? 'none' : 'inline-flex';
        btnDetener.style.display = gpsActivo && esUsuarioAdmin() ? 'inline-flex' : 'none';
    }

    switchView('view-detalle-guia');
    if (window.inicializarMapaDetalle) {
        setTimeout(() => window.inicializarMapaDetalle(guia), 150);
    }
}

// ==========================================
// ETIQUETAS / TICKETS (CON DOBLE LOGO Y CÓDIGO DE BARRAS CODE 128)
// ==========================================
export function obtenerLogoTransporte(transporte) {
    if (!transporte) return '';
    const t = transporte.toLowerCase();
    if (t.includes('bc') || t.includes('plus')) return 'logo-bcplus.png';
    if (t.includes('kolla')) return 'logo-kolla.png';
    if (t.includes('osyuaa') || t.includes('moxbor')) return 'logo-osyuaa.png';
    if (t.includes('thunupa') || t.includes('thunuppa') || t.includes('xpress')) return 'logo-thunupa.png';
    return '';
}

export function generarTemplateTicket(guia) {
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    const fecha = new Date(guia.fecha_registro).toLocaleDateString();
    const destStr = getDisplayDestino(guia);
    
    let arrE = guia.numero_entrega ? guia.numero_entrega.split(/[\s,]+/).map(s => s.trim()).filter(Boolean) : [];
    let prevE = arrE.slice(0, 3).join(', ') + (arrE.length > 3 ? '...' : '');
    let textoEntrega = guia.cant_entregas_pdf > 0
        ? (prevE ? `${prevE} (Revisar ${guia.cant_entregas_pdf} Contenedores)` : `Revisar ${guia.cant_entregas_pdf} Contenedores`)
        : (prevE || '-');

    let costoFormat = `${guia.costo_total || 0} Bs`;

    let waPhone = (guia.telefono || '').replace(/\D/g, ''); 
    if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    let urlQRPrint = 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinTelefono';
    if (waPhone.length > 0) urlQRPrint = `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent('https://wa.me/' + waPhone)}`;

    const mapsUrl = formatGoogleMapsUrl(guia.link_google_maps);
    let urlQRMapsPrint = 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinUbicacion';
    if (mapsUrl) urlQRMapsPrint = `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent(mapsUrl)}`;

    const logoTransp = obtenerLogoTransporte(guia.transporte);
    const imgLogoTranspHTML = logoTransp ? `<img src="${logoTransp}" alt="${guia.transporte}" class="print-logo-transp">` : `<span></span>`;

    return `
        <div class="print-ticket">
            <div class="print-header-top">
                <img src="logo%20chavez%203.png" alt="Farmacias Chávez" class="print-logo-chavez">
                ${imgLogoTranspHTML}
            </div>
            
            <div class="print-section-header">REMITENTE</div>
            <div class="print-section-body">
                <p><b>ORIGEN:</b> ${guia.sucursal || 'Santa Cruz'}</p>
            </div>

            <div class="print-section-header">DESTINATARIO</div>
            <div class="print-section-body">
                <p><b>DESTINO:</b> ${destStr}</p>
                <p><b>TELÉFONO:</b> ${guia.telefono || '-'}</p>
                <p><b>ATTN:</b> ${guia.attn || '-'}</p>
                <p><b>DIRECCIÓN:</b> ${guia.direccion || '-'}</p>
            </div>

            <div class="print-section-header">GUÍA DE ENVÍO</div>
            <div class="print-section-body">
                <div class="print-flex-row">
                    <div style="flex: 1;">
                        <p><b>NRO GUÍA:</b> ${numGuia}</p>
                        <p><b>FECHA:</b> ${fecha}</p>
                        <p><b>TRANSPORTE:</b> ${guia.transporte || '-'}</p>
                        <p><b>TIPO TRANSP:</b> ${guia.tipo_transporte || '-'}</p>
                        <p><b>TIPO ENVÍO:</b> ${guia.tipo_envio || '-'}</p>
                        <p><b>N° ENTREGA:</b> ${textoEntrega}</p>
                        <p><b>COSTO TOTAL:</b> ${costoFormat}</p>
                        <p><b>ESTADO:</b> ${(guia.estado || 'ACTIVO').toUpperCase()}</p>
                    </div>
                    <div class="print-qr-container">
                        <div style="text-align: center;">
                            <img src="${urlQRPrint}" class="print-qr-img" alt="QR WhatsApp">
                            <div style="font-size: 7px; font-weight: bold; margin-top: 2px;">WhatsApp</div>
                        </div>
                        <div style="text-align: center;">
                            <img src="${urlQRMapsPrint}" class="print-qr-img" alt="QR Maps">
                            <div style="font-size: 7px; font-weight: bold; margin-top: 2px;">📍 MAPS</div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="print-section-header">DETALLE ENVÍO</div>
            <div style="padding: 5px 10px; background: #fff;">
                <table class="print-table">
                    <thead><tr><th>CANT.</th><th>TIPO</th><th>DESCRIPCIÓN</th></tr></thead>
                    <tbody><tr><td>${guia.cantidad || 1}</td><td>${guia.tipo_empaque || 'CAJA'}</td><td>${guia.descripcion_contenido || 'S/D'}</td></tr></tbody>
                </table>
            </div>

            <div class="print-footer-row">
                <div class="print-barcode-box">
                    <svg class="print-barcode-svg" data-code="${numGuia}"></svg>
                </div>
                <div class="print-firma-box">
                    FIRMA RESPONSABLE
                </div>
            </div>
        </div>
    `;
}

export function renderizarBarcodesEnContenedor(contenedor) {
    if (!window.JsBarcode || !contenedor) return;
    contenedor.querySelectorAll('.print-barcode-svg').forEach(svg => {
        const code = svg.getAttribute('data-code') || '1';
        try {
            JsBarcode(svg, code, {
                format: "CODE128",
                displayValue: false,
                height: 30,
                width: 1.5,
                margin: 0
            });
        } catch (e) { console.warn('Error barcode:', e); }
    });
}

export function initPreviewModalListeners() {
    const modal = document.getElementById('modal-preview-ticket');
    const btnClose = document.getElementById('btn-close-preview');
    const btnConfirmPrint = document.getElementById('btn-confirm-print');
    const btnDetPreview = document.getElementById('btn-det-preview-ticket');

    if (btnClose) btnClose.addEventListener('click', () => modal.classList.remove('show'));
    if (btnConfirmPrint) {
        btnConfirmPrint.addEventListener('click', () => {
            if (appState.guiaActualDetalleId) imprimirGuia(appState.guiaActualDetalleId);
        });
    }
    if (btnDetPreview) {
        btnDetPreview.addEventListener('click', () => {
            if (appState.guiaActualDetalleId) abrirVistaPreviaTicket(appState.guiaActualDetalleId);
        });
    }
}

export function abrirVistaPreviaTicket(idGuia) {
    const guia = appState.listaDeGuias.find(g => g.id === idGuia);
    if (!guia) return;
    appState.guiaActualDetalleId = idGuia;

    const template = generarTemplateTicket(guia);
    const body = document.getElementById('preview-tickets-body');
    body.innerHTML = `<div class="print-container">${template}${template}${template}</div>`;
    renderizarBarcodesEnContenedor(body);

    document.getElementById('modal-preview-ticket').classList.add('show');
};

export function esperarImagenes(contenedor) {
    const imgs = Array.from(contenedor.querySelectorAll('img'));
    const promesas = imgs.map(img => new Promise(resolve => {
        if (img.complete && img.naturalWidth !== 0) return resolve();
        img.onload  = () => resolve();
        img.onerror = () => resolve(); 
    }));
    return Promise.race([
        Promise.all(promesas),
        new Promise(resolve => setTimeout(resolve, 6000))
    ]);
}

export async function imprimirGuia(idGuia) {
    const guia = appState.listaDeGuias.find(g => g.id === idGuia);
    if (!guia) return;

    const originalTitle = document.title;
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    document.title = `Guia_Envio_${numGuia}`;

    const template = generarTemplateTicket(guia);
    const printSec = document.getElementById('print-section');
    
    document.getElementById('ticket-1').innerHTML = template;
    document.getElementById('ticket-2').innerHTML = template;
    document.getElementById('ticket-3').innerHTML = template;

    renderizarBarcodesEnContenedor(printSec);
    await esperarImagenes(printSec);

    setTimeout(() => { 
        window.print(); 
        document.title = originalTitle;
    }, 600);
}

if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    window.addEventListener('load', async () => {
        try {
            const reg = await navigator.serviceWorker.register('./sw.js');
            console.log('Service Worker registrado:', reg.scope);

            reg.addEventListener('updatefound', () => {
                const installing = reg.installing;
                if (!installing) return;

                installing.addEventListener('statechange', () => {
                    if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                        installing.postMessage({ type: 'SKIP_WAITING' });
                        window.location.reload();
                    }
                });
            });

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                window.location.reload();
            }, { once: true });

            await reg.update();
        } catch (err) {
            console.error('Error SW:', err);
        }
    });
}
