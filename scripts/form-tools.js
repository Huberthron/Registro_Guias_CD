import { generarNumeroGuiaCorrelativo } from './app-shell.js';
import { appState, supabaseClient } from './app-state.js';
import { ensureOptionExists } from './guide-workflows.js';
import { cargarTransportes } from './transports.js';
import { formatGoogleMapsUrl } from './utils.js';

// MÓDULO: CALCULADORA DE TARIFAS (ACTUALIZADO CON DART)
// ==========================================
export function initCalculadoraTarifas() {
    const transporteSelect = document.getElementById('transporte');
    const triggers = document.querySelectorAll('.calc-trigger');

    window.ejecutarCalculo = () => {
        const transporte = (transporteSelect.value || '').trim();
        const cant = parseInt(document.getElementById('cantidad').value) || 0;
        const pesoKg = parseFloat(document.getElementById('peso_kg').value) || 0;
        const pesoVol = parseFloat(document.getElementById('peso_volumetrico').value) || 0;
        const adicional = parseFloat(document.getElementById('precio_adicional').value) || 0;
        const containerPesos = document.getElementById('container-pesos');

        let costoBase = 0;
        const pesoCobrar = Math.max(pesoKg, pesoVol); 

        if (transporte === 'Thunuppa Xpress' || transporte === 'Kolla Plus') {
            if (containerPesos) containerPesos.style.display = 'none';
            costoBase = cant * 55.0;
        } else if (transporte.toLowerCase() === 'bc plus' || transporte === 'Moxbor (Osyuaa)') {
            if (containerPesos) containerPesos.style.display = 'grid';
            if (pesoCobrar > 0) {
                const kilosAdicionales = pesoCobrar <= 1 ? 0 : Math.ceil(pesoCobrar - 1);
                costoBase = 120.0 + (kilosAdicionales * 25.0);
            }
        } else {
            if (containerPesos) containerPesos.style.display = 'grid';
        }

        const total = costoBase + adicional;
        document.getElementById('costo_total').value = total.toFixed(2);
    };

    transporteSelect.addEventListener('change', window.ejecutarCalculo);
    triggers.forEach(input => input.addEventListener('input', window.ejecutarCalculo));
}

export function initTagsInteractivos() {
    const btnEntrega = document.getElementById('btn_add_entrega');
    const inputEntrega = document.getElementById('input_entrega');
    const btnTraspaso = document.getElementById('btn_add_traspaso');
    const inputTraspaso = document.getElementById('input_traspaso');

    if (btnEntrega && inputEntrega) {
        btnEntrega.addEventListener('click', () => addTag('entrega'));
        inputEntrega.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addTag('entrega'); }
        });
    }

    if (btnTraspaso && inputTraspaso) {
        btnTraspaso.addEventListener('click', () => addTag('traspaso'));
        inputTraspaso.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addTag('traspaso'); }
        });
    }
}

export function addTag(type) {
    if (type === 'entrega') {
        const input = document.getElementById('input_entrega');
        const val = input.value.trim();
        if (val) { appState.entregasArray.push(val); input.value = ''; renderTags('entrega'); }
    } else {
        const input = document.getElementById('input_traspaso');
        const val = input.value.trim();
        if (val) { appState.traspasosArray.push(val); input.value = ''; renderTags('traspaso'); }
    }
}

export function removeTag(type, index) {
    if (type === 'entrega') { appState.entregasArray.splice(index, 1); renderTags('entrega'); }
    else { appState.traspasosArray.splice(index, 1); renderTags('traspaso'); }
};

export function renderTags(type) {
    let array = type === 'entrega' ? appState.entregasArray : appState.traspasosArray;
    let container = document.getElementById(type === 'entrega' ? 'list_entregas' : 'list_traspasos');
    let hiddenInput = document.getElementById(type === 'entrega' ? 'numero_entrega' : 'numero_traspaso');
    
    container.innerHTML = ''; 
    array.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'tag-item';
        div.innerHTML = `<span>${item}</span><button type="button" class="btn-remove-tag" onclick="removeTag('${type}', ${index})">✕</button>`;
        container.appendChild(div);
    });
    
    hiddenInput.value = array.join(' ');
}

export function initListasDesplegables() {
    const destinoSelect = document.getElementById('destino');
    const direccionSelect = document.getElementById('direccion');
    const linkInput = document.getElementById('link_google_maps');
    const transporteSelect = document.getElementById('transporte');
    const empaqueSelect = document.getElementById('tipo_empaque');
    const origenSelect = document.getElementById('origen');
    const tipoTransporteSelect = document.getElementById('tipo_transporte');
    const tipoEnvioSelect = document.getElementById('tipo_envio');
    const btnAbrirMaps = document.getElementById('btn-abrir-maps');

    if (btnAbrirMaps) {
        btnAbrirMaps.addEventListener('click', () => {
            const url = formatGoogleMapsUrl(linkInput.value) || 'https://www.google.com/maps';
            window.open(url, '_blank');
        });
    }

    if (destinoSelect && direccionSelect) {
        destinoSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar Destino') {
                const nuevo = prompt("Ingrese la nueva ciudad o localidad de destino:");
                if (nuevo) {
                    const opt = document.createElement('option');
                    opt.value = nuevo.trim(); opt.text = nuevo.trim(); opt.selected = true;
                    e.target.add(opt, e.target.options[e.target.options.length - 1]);
                } else { e.target.value = ""; }
            }
            
            const val = e.target.value;
            direccionSelect.innerHTML = '<option value="">Seleccione o agregue una dirección</option>';
            
            if (val === 'La Paz') {
                direccionSelect.innerHTML += '<option value="Calle 27 Cota Cota, Zona Sur">Calle 27 Cota Cota, Zona Sur</option>';
                direccionSelect.innerHTML += '<option value="Av. Ballivián C/N°16 Suc. Autofarmacia">Av. Ballivián C/N°16 Suc. Autofarmacia</option>';
            } else if (val === 'Santa Cruz') {
                direccionSelect.innerHTML += '<option value="Parque Industrial Latinoamericano U.V. 107, M19">Parque Industrial Latinoamericano U.V. 107, M19</option>';
                direccionSelect.innerHTML += '<option value="Av. banzer 4to y 5to anillo, Suc. Cristo Redentor">Av. banzer 4to y 5to anillo, Suc. Cristo Redentor</option>';
            }
            direccionSelect.innerHTML += '<option value="Agregar Dirección">Agregar Dirección...</option>';
        });
        
        direccionSelect.addEventListener('change', (e) => {
            const val = e.target.value;
            if (val === 'Calle 27 Cota Cota, Zona Sur') {
                linkInput.value = 'https://www.google.com/maps?q=-16.5413,-68.0682';
            } else if (val === 'Av. Ballivián C/N°16 Suc. Autofarmacia') {
                linkInput.value = 'https://www.google.com/maps?q=-16.5388,-68.0811';
            } else if (val === 'Parque Industrial Latinoamericano U.V. 107, M19') {
                linkInput.value = 'https://www.google.com/maps?q=-17.535563,-63.121063'; // CEDIS
            } else if (val === 'Av. banzer 4to y 5to anillo, Suc. Cristo Redentor') {
                linkInput.value = 'https://www.google.com/maps?q=-17.535563,-63.121063'; // CEDIS
            } else if (val === 'Agregar Dirección') { 
                const nueva = prompt("Ingrese la dirección específica:"); 
                if (nueva) {
                    const opt = document.createElement('option');
                    opt.value = nueva.trim(); opt.text = nueva.trim(); opt.selected = true;
                    e.target.add(opt, e.target.options[e.target.options.length - 1]);
                } else { e.target.value = ""; }
                linkInput.value = ''; 
            }
        });
    }

    if (transporteSelect) {
        transporteSelect.addEventListener('change', async (e) => {
            const val = e.target.value;
            if (val === 'Thunuppa Xpress' || val === 'Kolla Plus') {
                ensureOptionExists('tipo_transporte', 'Transportadora');
                tipoTransporteSelect.value = 'Transportadora';
                ensureOptionExists('tipo_envio', 'Terrestre');
                tipoEnvioSelect.value = 'Terrestre';
            } else if (val.toLowerCase() === 'bc plus' || val === 'Moxbor (Osyuaa)') {
                ensureOptionExists('tipo_transporte', 'Courier');
                tipoTransporteSelect.value = 'Courier';
            }

            if (val === 'Agregar Transporte') { 
                const nuevoT = prompt("Ingrese el nombre de la nueva empresa de transporte:"); 
                if (nuevoT) { 
                    const dominio = prompt(`Ingrese el dominio de correo para ${nuevoT} (ej: transportesrapidos.com):`);
                    if (dominio) {
                        const { error } = await supabaseClient.from('proveedores_transporte').insert([{nombre_empresa: nuevoT.trim(), dominio_autorizado: dominio.trim(), estado: 'Activo'}]);
                        if (!error) {
                            await cargarTransportes(); 
                            document.getElementById('transporte').value = nuevoT.trim();
                            generarNumeroGuiaCorrelativo(nuevoT.trim());
                            alert("✅ Transporte agregado al catálogo oficial.");
                        } else {
                            alert("Error al guardar en BD: " + error.message);
                            e.target.value = "";
                        }
                    } else { e.target.value = ""; }
                } else { e.target.value = ""; } 
            } else {
                generarNumeroGuiaCorrelativo(val);
            }
        });
    }

    const setupAddOption = (selectEl, triggerVal, promptMsg, toUpper = false, fallbackVal = '') => {
        if (!selectEl) return;
        selectEl.addEventListener('change', (e) => {
            if (e.target.value === triggerVal) {
                const nuevo = prompt(promptMsg);
                if (nuevo && nuevo.trim()) {
                    const finalVal = toUpper ? nuevo.trim().toUpperCase() : nuevo.trim();
                    const opt = document.createElement('option');
                    opt.value = finalVal; opt.text = finalVal; opt.selected = true;
                    e.target.add(opt, e.target.options[e.target.options.length - 1]);
                } else {
                    e.target.value = fallbackVal;
                }
            }
        });
    };

    setupAddOption(empaqueSelect, 'Agregar otro', 'Ingrese el nuevo tipo de empaque:', true, 'CAJA');
    setupAddOption(origenSelect, 'Agregar otro Origen', 'Ingrese la sucursal o ciudad de Origen:', false, 'Santa Cruz');
    setupAddOption(tipoTransporteSelect, 'Agregar otro', 'Ingrese el nuevo Tipo de Transporte:', false, 'Transportadora');
    setupAddOption(tipoEnvioSelect, 'Agregar otro', 'Ingrese el nuevo Tipo de Envío:', false, 'Terrestre');
}

// ==========================================
// LECTURA INTELIGENTE DE PDF Y FOTOS (REGEX DART + COORDENADAS)
// ==========================================
export function initLecturaPDFs() {
    const fileEntrega = document.getElementById('file_pdf_entrega');
    const fileTraspaso = document.getElementById('file_pdf_traspaso');

    const manejarArchivo = async (file, alertaId, inputCantId, labelTipo) => {
        const alerta = document.getElementById(alertaId);
        const inputCant = document.getElementById(inputCantId);
        if (!file) {
            alerta.style.display = 'none';
            inputCant.value = 0;
            return;
        }
        alerta.style.display = 'inline-block';
        if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
            alerta.innerText = 'Analizando documento PDF...';
            try {
                const count = await analizarContenedoresEnPDF(file);
                inputCant.value = count;
                alerta.innerText = count > 0 ? `🔍 Revisar ${count} ${labelTipo}` : `✅ PDF adjunto (${file.name})`;
            } catch (err) {
                alerta.innerText = `✅ Archivo listo: ${file.name}`;
            }
        } else {
            inputCant.value = 0;
            alerta.innerText = `📷 Imagen adjunta: ${file.name}`;
        }
    };

    if (fileEntrega) {
        fileEntrega.addEventListener('change', (e) => manejarArchivo(e.target.files[0], 'alerta_pdf_entrega', 'cant_entregas_pdf', 'Contenedores'));
    }
    if (fileTraspaso) {
        fileTraspaso.addEventListener('change', (e) => manejarArchivo(e.target.files[0], 'alerta_pdf_traspaso', 'cant_traspasos_pdf', 'Traspasos'));
    }
}

export async function analizarContenedoresEnPDF(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async function() {
            try {
                const typedarray = new Uint8Array(this.result);
                const pdf = await pdfjsLib.getDocument(typedarray).promise;
                let regexCount = 0;
                let totalRows = 0;
                const regexContenedor = /^(CL\d{5,}|\d{6,})/i;
                
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();
                    const yCoords = new Set();
                    
                    textContent.items.forEach(item => {
                        const str = (item.str || '').trim();
                        if (regexContenedor.test(str)) regexCount++;
                        yCoords.add(Math.round(item.transform[5]));
                    });

                    if (i === 1) totalRows += Math.max(0, yCoords.size - 1);
                    else totalRows += yCoords.size;
                }
                resolve(regexCount > 0 ? regexCount : totalRows);
            } catch (err) { reject(err); }
        };
        reader.readAsArrayBuffer(file);
    });
}

