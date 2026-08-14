// ==========================================
// CONFIGURACIÓN DE SUPABASE Y PDF.JS
// ==========================================
const supabaseUrl = 'https://zpqsrjitwmbcsqxzypia.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwcXNyaml0d21iY3NxeHp5cGlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0MzkwMTUsImV4cCI6MjA5OTAxNTAxNX0.M4PUDceJf1rztNkLk8Yx_Mt1XmkWLo-B0Z7eAkmgYL4';
const supabaseClient = supabase.createClient(supabaseUrl, supabaseKey);

if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

let listaDeGuias = [];
let listaAuditoria = []; 
let userSession = null;
let perfilUsuario = null; 
let transportesActivos = []; 

// GESTIÓN DE FILTROS GLOBALES
let misEnviosFilters = {
    search: '',
    quickEstado: 'Todos',
    avanzados: {
        origen: '',
        destino: '',
        transporte: '',
        estado: '',
        fechaInicio: '',
        fechaFin: ''
    }
};

let currentPageMisEnvios = 1; let itemsPerPageMisEnvios = 10;
let currentPageHistorico = 1; let itemsPerPageHistorico = 10;

let entregasArray = [];
let traspasosArray = [];
let alertasDeRetrasoMostradas = false; 

// ==========================================
// MÓDULO DE AUTENTICACIÓN Y PERFIL DINÁMICO
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
    const { data: { session } } = await supabaseClient.auth.getSession();
    handleSession(session);

    document.getElementById('loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('login-email').value;
        const pass = document.getElementById('login-password').value;
        const btn = document.getElementById('btn-submit-login');
        const errorMsg = document.getElementById('login-error');
        
        btn.innerText = 'Verificando...'; btn.disabled = true; errorMsg.style.display = 'none';

        const { data, error } = await supabaseClient.auth.signInWithPassword({ email: email, password: pass });
        
        if (error) {
            errorMsg.style.display = 'block'; errorMsg.innerText = error.message;
            btn.innerText = 'Iniciar Sesión'; btn.disabled = false;
        } else {
            handleSession(data.session);
        }
    });

    document.getElementById('btn-logout').addEventListener('click', async () => {
        await supabaseClient.auth.signOut();
        handleSession(null);
    });
    
    const btnActAuditoria = document.getElementById('btn-actualizar-auditoria');
    if(btnActAuditoria) btnActAuditoria.addEventListener('click', cargarAuditoria);
    
    const btnExpAuditoria = document.getElementById('btn-exportar-auditoria');
    if(btnExpAuditoria) btnExpAuditoria.addEventListener('click', exportarAuditoria);
});

async function handleSession(session) {
    userSession = session;
    const overlay = document.getElementById('login-overlay');
    if (session) {
        overlay.style.display = 'none';
        document.getElementById('user-email-display').innerText = session.user.email;
        
        const { data: perfil } = await supabaseClient
            .from('perfiles_usuarios')
            .select('*, proveedores_transporte(nombre_empresa)')
            .eq('id', session.user.id)
            .single();
            
        perfilUsuario = perfil || { rol: 'Desconocido' };
        
        const menuAuditoria = document.getElementById('menu-auditoria');
        if (perfilUsuario.rol === 'Admin') {
            if(menuAuditoria) menuAuditoria.style.display = 'flex';
            cargarAuditoria(); 
        } else {
            if(menuAuditoria) menuAuditoria.style.display = 'none';
        }
        
        iniciarApp();
    } else {
        overlay.style.display = 'flex';
        document.getElementById('login-email').value = '';
        document.getElementById('login-password').value = '';
        document.getElementById('btn-submit-login').innerText = 'Iniciar Sesión';
        document.getElementById('btn-submit-login').disabled = false;
        alertasDeRetrasoMostradas = false;
        perfilUsuario = null;
        if(document.getElementById('menu-auditoria')) document.getElementById('menu-auditoria').style.display = 'none';
        
        // --- LIMPIEZA TOTAL DE FILTROS AL CERRAR SESIÓN ---
        misEnviosFilters = {
            search: '',
            quickEstado: 'Todos',
            avanzados: { origen: '', destino: '', transporte: '', estado: '', fechaInicio: '', fechaFin: '' }
        };
        
        const idsLimpiar = ['filter-origen', 'filter-destino', 'filter-transporte', 'filter-estado', 'filter-fecha-inicio', 'filter-fecha-fin', 'search-mis-envios'];
        idsLimpiar.forEach(id => {
            const el = document.getElementById(id);
            if(el) el.value = '';
        });
        
        document.querySelectorAll('.quick-filter-btn').forEach(btn => {
            btn.classList.remove('active');
            if (btn.getAttribute('data-estado') === 'Todos') btn.classList.add('active');
        });
        
        const containerFiltros = document.getElementById('active-filters-container');
        if (containerFiltros) {
            containerFiltros.style.display = 'none';
            containerFiltros.innerHTML = '';
        }
        
        const badgeFiltros = document.getElementById('filter-count-badge');
        if (badgeFiltros) badgeFiltros.style.display = 'none';
    }
}

// ==========================================
// MÓDULO DE AUDITORÍA
// ==========================================
async function cargarAuditoria() {
    try {
        const btn = document.getElementById('btn-actualizar-auditoria');
        if(btn) btn.innerText = 'Cargando...';
        
        const { data, error } = await supabaseClient
            .from('historial_guias')
            .select('*')
            .order('fecha_cambio', { ascending: false })
            .limit(200); 

        if (error) throw error;
        listaAuditoria = data;
        renderTablaAuditoria();
        
        if(btn) btn.innerText = '🔄 Actualizar';
    } catch (error) { 
        console.error('Error al cargar auditoría:', error); 
        alert('Error cargando historial: ' + error.message);
    }
}

function renderTablaAuditoria() {
    const tbody = document.getElementById('tablaAuditoriaBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (listaAuditoria.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">No hay registros de auditoría aún.</td></tr>';
        return;
    }

    listaAuditoria.forEach(reg => {
        const tr = document.createElement('tr');
        
        let badgeAccion = `<span class="badge" style="background:#6c757d; color:white;">${reg.accion}</span>`;
        if (reg.accion === 'MODIFICAR') badgeAccion = `<span class="badge badge-warning">${reg.accion}</span>`;
        if (reg.accion === 'CREAR') badgeAccion = `<span class="badge badge-success">${reg.accion}</span>`;
        if (reg.accion === 'ELIMINAR') badgeAccion = `<span class="badge badge-danger">${reg.accion}</span>`;

        tr.innerHTML = `
            <td>${new Date(reg.fecha_cambio).toLocaleString()}</td>
            <td><b>${reg.numero_guia || '-'}</b></td>
            <td>${reg.usuario || '-'}</td>
            <td>${badgeAccion}</td>
            <td>${reg.campo_modificado || '-'}</td>
            <td style="color:#dc3545; font-size:12px;">${reg.valor_anterior || '-'}</td>
            <td style="color:#00C853; font-size:12px; font-weight:bold;">${reg.valor_nuevo || '-'}</td>
        `;
        tbody.appendChild(tr);
    });
}

window.exportarAuditoria = function() {
    if(listaAuditoria.length === 0) return alert("No hay datos para exportar");

    const datosExcel = listaAuditoria.map(reg => {
        return {
            "Fecha y Hora": new Date(reg.fecha_cambio).toLocaleString(),
            "N° Guía": reg.numero_guia || '-',
            "Usuario que modificó": reg.usuario || '-',
            "Acción": reg.accion || '-',
            "Campo Modificado": reg.campo_modificado || '-',
            "Valor Anterior": reg.valor_anterior || '-',
            "Valor Nuevo": reg.valor_nuevo || '-'
        };
    });

    const ws = XLSX.utils.json_to_sheet(datosExcel);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Auditoria");
    
    const ahora = new Date();
    const fechaStr = ahora.getFullYear() + "-" + 
                    String(ahora.getMonth() + 1).padStart(2, '0') + "-" + 
                    String(ahora.getDate()).padStart(2, '0') + "_" + 
                    String(ahora.getHours()).padStart(2, '0') + "-" + 
                    String(ahora.getMinutes()).padStart(2, '0') + "-" + 
                    String(ahora.getSeconds()).padStart(2, '0');
                    
    const nombreArchivo = `Reporte_Auditoria_${fechaStr}.xlsx`;
    
    XLSX.writeFile(wb, nombreArchivo);
}

// ==========================================
// DESCARGAR TRANSPORTES
// ==========================================
async function cargarTransportes() {
    const { data, error } = await supabaseClient.from('proveedores_transporte').select('*').eq('estado', 'Activo');
    if (!error && data) {
        transportesActivos = data;
        const select = document.getElementById('transporte');
        select.innerHTML = '<option value="">Seleccione empresa</option>';
        
        data.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.nombre_empresa;
            opt.text = t.nombre_empresa;
            select.appendChild(opt);
        });
        
        if (perfilUsuario && (perfilUsuario.rol === 'Admin' || perfilUsuario.rol === 'Farmacia')) {
            const optNueva = document.createElement('option');
            optNueva.value = 'Agregar Transporte';
            optNueva.text = 'Agregar Transporte...';
            select.appendChild(optNueva);
        }
    }
}

// ==========================================
// SISTEMA DE NOTIFICACIONES PUSH 
// ==========================================
function solicitarPermisoNotificaciones() {
    if ("Notification" in window) {
        if (Notification.permission !== "granted" && Notification.permission !== "denied") {
            Notification.requestPermission().then(permission => {
                if (permission === "granted") console.log("Notificaciones activadas.");
            });
        }
    }
}

function mostrarNotificacion(titulo, cuerpo) {
    if ("Notification" in window && Notification.permission === "granted") {
        navigator.serviceWorker.ready.then(registration => {
            registration.showNotification(titulo, {
                body: cuerpo,
                icon: 'logo chavez 3.png', 
                badge: 'logo chavez 3.png',
                vibrate: [200, 100, 200] 
            });
        });
    }
}

function verificarRetrasos(guias) {
    const hoy = new Date();
    let cantidadRetrasadas = 0;

    guias.forEach(guia => {
        const estadoGuia = (guia.estado || '').toLowerCase();
        if (estadoGuia !== 'completado' && estadoGuia !== 'eliminado') {
            const fechaRegistro = new Date(guia.fecha_registro);
            const diferenciaMilisegundos = hoy - fechaRegistro;
            const diferenciaDias = Math.floor(diferenciaMilisegundos / (1000 * 60 * 60 * 24));
            
            if (diferenciaDias >= 5) {
                cantidadRetrasadas++;
            }
        }
    });

    if (cantidadRetrasadas > 0) {
        mostrarNotificacion(
            '⚠️ Alerta Logística', 
            `Tienes ${cantidadRetrasadas} guía(s) con más de 5 días de retraso en estado "En Camino".`
        );
    }
}

function aplicarReglasTransporte() {
    if (!userSession) return;
    const selectTransporte = document.getElementById('transporte');

    const emailUsuario = userSession.user.email;
    const dominioUsuario = emailUsuario.split('@')[1].toLowerCase().trim();

    const empresaAsignada = transportesActivos.find(t => 
        t.dominio_autorizado && t.dominio_autorizado.toLowerCase().trim() === dominioUsuario
    );

    if (empresaAsignada && (!perfilUsuario || (perfilUsuario.rol !== 'Admin' && perfilUsuario.rol !== 'Farmacia'))) {
        ensureOptionExists('transporte', empresaAsignada.nombre_empresa);
        selectTransporte.value = empresaAsignada.nombre_empresa;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true; 
    } 
    else if (perfilUsuario && perfilUsuario.rol === 'Transportista' && perfilUsuario.proveedores_transporte) {
        const nombreEmpresa = perfilUsuario.proveedores_transporte.nombre_empresa;
        ensureOptionExists('transporte', nombreEmpresa);
        selectTransporte.value = nombreEmpresa;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true;
    } 
    else {
        selectTransporte.disabled = false;
    }
}

// ==========================================
// INICIALIZACIÓN DE LA APLICACIÓN
// ==========================================
let appInicializada = false; // <--- Nuestra bandera de control

async function iniciarApp() {
    solicitarPermisoNotificaciones();
    await cargarTransportes(); 
    
    // Solo encender los eventos de los botones y filtros UNA vez por recarga de página
    if (!appInicializada) {
        configurarNavegacion();
        initListasDesplegables();
        initCalculadoraTarifas();
        initTagsInteractivos();
        initLecturaPDFs();
        initRegistroFormListeners();
        initFiltrosYPaginacion();
        activarTiempoReal();
        appInicializada = true;
    }

    // Esta función sí debe ejecutarse siempre que se inicie sesión para traer la data limpia
    cargarGuias();
}

function activarTiempoReal() {
    supabaseClient.channel('cambios-en-guias').on('postgres_changes', { event: '*', schema: 'public', table: 'guias' }, (payload) => { 
        cargarGuias(); 
        
        if (payload.eventType === 'INSERT') {
            const nuevaGuia = payload.new;
            if (userSession && nuevaGuia.user_id !== userSession.user.id) {
                mostrarNotificacion(
                    '📦 Nueva Guía Registrada', 
                    `N°: ${nuevaGuia.numero_guia || 'S/N'}\nDestino: ${nuevaGuia.empresa_nombre}\nTransporte: ${nuevaGuia.transporte}`
                );
            }
        }
    }).subscribe();
}

function configurarNavegacion() {
    const menuItems = document.querySelectorAll('#mainMenu li');
    const views = document.querySelectorAll('.view-section');
    const sidebar = document.getElementById('sidebar');
    const mobileOverlay = document.getElementById('mobile-overlay');
    
    const btnMenuToggleDesktop = document.getElementById('btn-menu-toggle-desktop');
    const btnMenuToggleMobile = document.getElementById('btn-menu-toggle-mobile');
    const sidebarLogo = document.getElementById('sidebar-logo');

    if(btnMenuToggleDesktop) {
        btnMenuToggleDesktop.addEventListener('click', () => { sidebar.classList.toggle('collapsed'); });
    }

    if(btnMenuToggleMobile) {
        btnMenuToggleMobile.addEventListener('click', () => { sidebar.classList.toggle('open'); mobileOverlay.classList.toggle('show'); });
    }

    if(mobileOverlay) {
        mobileOverlay.addEventListener('click', () => { sidebar.classList.remove('open'); mobileOverlay.classList.remove('show'); });
    }
    
    if (sidebarLogo) {
        sidebarLogo.addEventListener('click', () => {
            document.getElementById('registroGuiaForm').reset();
            document.getElementById('editando_id').value = '';
            
            menuItems.forEach(i => {
                if(i.getAttribute('data-target') === 'view-mis-envios') i.classList.add('active');
                else i.classList.remove('active');
            });
            switchView('view-mis-envios');
            
            const mainContent = document.querySelector('.main-content');
            if (mainContent) {
                mainContent.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    }
    
    window.switchView = function(targetId) {
        views.forEach(view => view.classList.remove('active'));
        const targetView = document.getElementById(targetId);
        if (targetView) targetView.classList.add('active');
        
        const btnRegresar = document.getElementById('btn-top-regresar');
        const btnCancelar = document.getElementById('btn-top-cancelar');
        
        if(btnRegresar) btnRegresar.style.display = (targetId === 'view-detalle-guia') ? 'block' : 'none';
        if(btnCancelar) btnCancelar.style.display = (targetId === 'view-registro-guia') ? 'block' : 'none';
        
        if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
            mobileOverlay.classList.remove('show');
        }
    };

    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            menuItems.forEach(i => i.classList.remove('active'));
            e.currentTarget.classList.add('active');
            
            const targetId = e.currentTarget.getAttribute('data-target');
            switchView(targetId);
        });
    });

    document.getElementById('btnNuevoRegistro').addEventListener('click', () => {
        document.getElementById('registroGuiaForm').reset();
        document.getElementById('editando_id').value = '';
        document.getElementById('titulo-form-registro').innerText = 'Registrar Guía';
        document.getElementById('btn-guardar-guia').innerText = 'Registrar Guía';
        
        entregasArray = []; traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        document.getElementById('alerta_pdf_entrega').style.display = 'none';
        document.getElementById('alerta_pdf_traspaso').style.display = 'none';
        document.getElementById('cant_entregas_pdf').value = 0;
        document.getElementById('cant_traspasos_pdf').value = 0;
        
        aplicarReglasTransporte();
        
        if(window.ejecutarCalculo) window.ejecutarCalculo();

        menuItems.forEach(i => i.classList.remove('active')); 
        switchView('view-registro-guia');
    });

    document.querySelectorAll('.btnVolverGeneral').forEach(btn => {
        btn.addEventListener('click', () => {
            menuItems.forEach(i => {
                if(i.getAttribute('data-target') === 'view-mis-envios') i.classList.add('active');
                else i.classList.remove('active');
            });
            switchView('view-mis-envios');
        });
    });

    document.addEventListener('click', (e) => {
        document.querySelectorAll('.dropdown-menu').forEach(menu => {
            menu.classList.remove('show');
            menu.classList.remove('dropup');
        });
        
        const filterPanel = document.getElementById('panel-filtros-avanzados');
        const filterBtn = document.getElementById('btn-toggle-filtros');
        if (filterPanel && filterPanel.classList.contains('show')) {
            if (!filterPanel.contains(e.target) && !filterBtn.contains(e.target)) {
                filterPanel.classList.remove('show');
            }
        }
    });
}

window.toggleDropdown = function(e) {
    e.preventDefault(); e.stopPropagation();
    const btn = e.currentTarget;
    const menu = btn.nextElementSibling;
    
    document.querySelectorAll('.dropdown-menu').forEach(m => {
        if (m !== menu) { 
            m.classList.remove('show'); 
            m.classList.remove('dropup'); 
        }
    });
    
    if (!menu.classList.contains('show')) {
        menu.classList.add('show');
        
        const tr = btn.closest('tr');
        if (tr) {
            const tbody = tr.parentElement;
            const rows = Array.from(tbody.children);
            const rowIndex = rows.indexOf(tr);
            
            if (rowIndex === rows.length - 1 && rows.length > 1) {
                menu.classList.add('dropup');
            } else {
                menu.classList.remove('dropup');
            }
        }
    } else {
        menu.classList.remove('show');
        menu.classList.remove('dropup');
    }
};

// ==========================================
// MÓDULO: CALCULADORA DE TARIFAS
// ==========================================
function initCalculadoraTarifas() {
    const transporteSelect = document.getElementById('transporte');
    const triggers = document.querySelectorAll('.calc-trigger');

    window.ejecutarCalculo = () => {
        const transporte = transporteSelect.value;
        const cant = parseFloat(document.getElementById('cantidad').value) || 0;
        const pesoKg = parseFloat(document.getElementById('peso_kg').value) || 0;
        const pesoVol = parseFloat(document.getElementById('peso_volumetrico').value) || 0;
        const adicional = parseFloat(document.getElementById('precio_adicional').value) || 0;
        const containerPesos = document.getElementById('container-pesos');

        let total = 0;
        let pesoAUsar = Math.max(pesoKg, pesoVol); 

        if (transporte === 'Thunuppa Xpress'||transporte==='Kolla Plus') {
            containerPesos.style.display = 'none';
            total = (cant * 55);
        } else if (transporte === 'BC plus') {
            containerPesos.style.display = 'grid';
            if (pesoAUsar > 0) {
                total = 120;
                if (pesoAUsar > 1) total += (pesoAUsar - 1) * 25; 
            }
        } else if (transporte === 'Moxbor (Osyuaa)') {
            containerPesos.style.display = 'grid';
            if (pesoAUsar > 0) {
                total = 90;
                if (pesoAUsar > 1) total += (pesoAUsar - 1) * 15;
            }
        } else {
            containerPesos.style.display = 'grid';
        }

        total += adicional;
        document.getElementById('costo_total').value = total.toFixed(2);
    };

    transporteSelect.addEventListener('change', window.ejecutarCalculo);
    triggers.forEach(input => input.addEventListener('input', window.ejecutarCalculo));
}

function initTagsInteractivos() {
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

function addTag(type) {
    if (type === 'entrega') {
        const input = document.getElementById('input_entrega');
        const val = input.value.trim();
        if (val) { entregasArray.push(val); input.value = ''; renderTags('entrega'); }
    } else {
        const input = document.getElementById('input_traspaso');
        const val = input.value.trim();
        if (val) { traspasosArray.push(val); input.value = ''; renderTags('traspaso'); }
    }
}

window.removeTag = function(type, index) {
    if (type === 'entrega') { entregasArray.splice(index, 1); renderTags('entrega'); }
    else { traspasosArray.splice(index, 1); renderTags('traspaso'); }
}

function renderTags(type) {
    let array = type === 'entrega' ? entregasArray : traspasosArray;
    let container = document.getElementById(type === 'entrega' ? 'list_entregas' : 'list_traspasos');
    let hiddenInput = document.getElementById(type === 'entrega' ? 'numero_entrega' : 'numero_traspaso');
    
    container.innerHTML = ''; 
    
    array.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'tag-item';
        div.innerHTML = `<span>${item}</span><button type="button" class="btn-remove-tag" onclick="removeTag('${type}', ${index})">✕</button>`;
        container.appendChild(div);
    });
    
    hiddenInput.value = array.join(', ');
}

function initListasDesplegables() {
    const destinoSelect = document.getElementById('destino');
    const direccionSelect = document.getElementById('direccion');
    const linkInput = document.getElementById('link_google_maps');
    const transporteSelect = document.getElementById('transporte');
    const empaqueSelect = document.getElementById('tipo_empaque');
    const origenSelect = document.getElementById('origen');
    
    const tipoTransporteSelect = document.getElementById('tipo_transporte');
    const tipoEnvioSelect = document.getElementById('tipo_envio');

    if (destinoSelect && direccionSelect) {
        destinoSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar Destino') {
                const nuevo = prompt("Ingrese el nuevo destino:");
                if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo; opt.text = nuevo; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; }
            }
            
            const val = e.target.value;
            direccionSelect.innerHTML = '<option value="">Seleccione una dirección</option>';
            linkInput.value = ''; 
            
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
                linkInput.value = 'https://maps.app.goo.gl/58Wa1YXmUwqtSqym6';
            } else if (val === 'Av. Ballivián C/N°16 Suc. Autofarmacia') {
                linkInput.value = 'https://maps.app.goo.gl/AysYnedA4Eas9iHH6';
            } else if (val === 'Parque Industrial Latinoamericano U.V. 107, M19') {
                linkInput.value = 'https://maps.app.goo.gl/xVKgoSjXbgRk1t7E8';
            } else if (val === 'Av. banzer 4to y 5to anillo, Suc. Cristo Redentor') {
                linkInput.value = 'https://maps.app.goo.gl/a8chzDH3MK9BHKpS9';
            } else if (val === 'Agregar Dirección') { 
                const nueva = prompt("Ingrese la nueva dirección:"); 
                if (nueva) { const opt = document.createElement('option'); opt.value = nueva; opt.text = nueva; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; }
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
            } else if (val === 'BC plus' || val === 'Moxbor (Osyuaa)') {
                ensureOptionExists('tipo_transporte', 'Courier');
                tipoTransporteSelect.value = 'Courier';
                if(!tipoEnvioSelect.value) tipoEnvioSelect.value = ''; 
            }

            if (val === 'Agregar Transporte') { 
                const nuevoT = prompt("Ingrese el nombre de la nueva empresa de transporte:"); 
                if (nuevoT) { 
                    const dominio = prompt(`Ingrese el dominio de correo para ${nuevoT} (ej: transportesrapidos.com):`);
                    if (dominio) {
                        const { error } = await supabaseClient.from('proveedores_transporte').insert([{nombre_empresa: nuevoT, dominio_autorizado: dominio}]);
                        if (!error) {
                            await cargarTransportes(); 
                            document.getElementById('transporte').value = nuevoT;
                            alert("Transporte agregado exitosamente al catálogo oficial.");
                        } else {
                            alert("Error al guardar en BD: " + error.message);
                            e.target.value = "";
                        }
                    } else { e.target.value = ""; }
                } else { e.target.value = ""; } 
            }
        });
    }

    if (empaqueSelect) {
        empaqueSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar otro') {
                const nuevoEmpaque = prompt("Ingrese el nuevo tipo de empaque:");
                if (nuevoEmpaque) {
                    const valorMayuscula = nuevoEmpaque.toUpperCase();
                    const opt = document.createElement('option');
                    opt.value = valorMayuscula; opt.text = valorMayuscula; opt.selected = true;
                    e.target.add(opt, e.target.options[e.target.options.length - 1]);
                } else { e.target.value = "CAJA"; }
            }
        });
    }

    if (origenSelect) {
        origenSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar otro Origen') {
                const nuevo = prompt("Ingrese la ciudad o punto de Origen:");
                if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo; opt.text = nuevo; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = "Santa Cruz"; }
            }
        });
    }

    if (tipoTransporteSelect) {
        tipoTransporteSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar otro') {
                const nuevo = prompt("Ingrese el nuevo Tipo de Transporte:");
                if (nuevo) { const valor = nuevo.toUpperCase(); const opt = document.createElement('option'); opt.value = valor; opt.text = valor; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; }
            }
        });
    }

    if (tipoEnvioSelect) {
        tipoEnvioSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar otro') {
                const nuevo = prompt("Ingrese el nuevo Tipo de Envío:");
                if (nuevo) { const valor = nuevo.toUpperCase(); const opt = document.createElement('option'); opt.value = valor; opt.text = valor; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; }
            }
        });
    }
}

// ==========================================
// LECTURA DE PDF
// ==========================================
function initLecturaPDFs() {
    const fileEntrega = document.getElementById('file_pdf_entrega');
    const fileTraspaso = document.getElementById('file_pdf_traspaso');

    if(fileEntrega) {
        fileEntrega.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            const alerta = document.getElementById('alerta_pdf_entrega');
            if(!file) { alerta.style.display = 'none'; document.getElementById('cant_entregas_pdf').value = 0; return; }
            alerta.style.display = 'inline-block'; alerta.innerText = "Analizando filas del PDF...";
            try {
                const count = await contarFilasEnPDF(file);
                document.getElementById('cant_entregas_pdf').value = count;
                alerta.innerText = `Revisar ${count} Contenedores`;
            } catch (err) { alerta.innerText = "Archivo listo. (Error visualizando conteo)"; }
        });
    }

    if(fileTraspaso) {
        fileTraspaso.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            const alerta = document.getElementById('alerta_pdf_traspaso');
            if(!file) { alerta.style.display = 'none'; document.getElementById('cant_traspasos_pdf').value = 0; return; }
            alerta.style.display = 'inline-block'; alerta.innerText = "Analizando filas del PDF...";
            try {
                const count = await contarFilasEnPDF(file);
                document.getElementById('cant_traspasos_pdf').value = count;
                alerta.innerText = `Revisar ${count} Traspasos`;
            } catch (err) { alerta.innerText = "Archivo listo. (Error visualizando conteo)"; }
        });
    }
}

async function contarFilasEnPDF(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async function() {
            try {
                const typedarray = new Uint8Array(this.result);
                const pdf = await pdfjsLib.getDocument(typedarray).promise;
                let totalRows = 0;
                
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();
                    const yCoords = new Set();
                    textContent.items.forEach(item => { yCoords.add(Math.round(item.transform[5])); });
                    if (i === 1) { totalRows += Math.max(0, yCoords.size - 1); } 
                    else { totalRows += yCoords.size; }
                }
                resolve(totalRows);
            } catch (err) { reject(err); }
        };
        reader.readAsArrayBuffer(file);
    });
}

// ==========================================
// MÓDULO 1: OBTENER DATOS (CRUD)
// ==========================================
async function cargarGuias() {
    try {
        const { data, error } = await supabaseClient.from('guias').select('*').order('fecha_registro', { ascending: false });
        if (error) throw error;
        listaDeGuias = data; 
        
        populateFiltrosAvanzados();
        renderTablaMisEnvios();
        renderTablaHistorico();
        
        if (!alertasDeRetrasoMostradas) {
            verificarRetrasos(listaDeGuias);
            alertasDeRetrasoMostradas = true; 
        }

    } catch (error) { console.error('Error al cargar:', error); }
}

function populateFiltrosAvanzados() {
    const origenes = [...new Set(listaDeGuias.map(g => g.sucursal).filter(Boolean))].sort();
    const destinos = [...new Set(listaDeGuias.map(g => g.empresa_nombre).filter(Boolean))].sort();
    const transportes = [...new Set(listaDeGuias.map(g => g.transporte).filter(Boolean))].sort();
    
    const fillSelect = (id, options) => {
        const select = document.getElementById(id);
        if(!select) return;
        const firstOpt = select.options[0].outerHTML; 
        select.innerHTML = firstOpt + options.map(o => `<option value="${o}">${o}</option>`).join('');
    };
    
    fillSelect('filter-origen', origenes);
    fillSelect('filter-destino', destinos);
    fillSelect('filter-transporte', transportes);
}

// CORRECCIÓN BUGS BOTONES DE ETIQUETA
function updateActiveFiltersUI() {
    const container = document.getElementById('active-filters-container');
    const tags = [];
    let count = 0;
    
    const adv = misEnviosFilters.avanzados;
    if (adv.origen) { tags.push(`<span class="filter-tag">Origen: ${adv.origen} <button type="button" onclick="removeFilter('origen')">×</button></span>`); count++; }
    if (adv.destino) { tags.push(`<span class="filter-tag">Destino: ${adv.destino} <button type="button" onclick="removeFilter('destino')">×</button></span>`); count++; }
    if (adv.transporte) { tags.push(`<span class="filter-tag">Transporte: ${adv.transporte} <button type="button" onclick="removeFilter('transporte')">×</button></span>`); count++; }
    if (adv.estado) { tags.push(`<span class="filter-tag">Estado: ${adv.estado} <button type="button" onclick="removeFilter('estado')">×</button></span>`); count++; }
    if (adv.fechaInicio) { tags.push(`<span class="filter-tag">Desde: ${adv.fechaInicio} <button type="button" onclick="removeFilter('fechaInicio')">×</button></span>`); count++; }
    if (adv.fechaFin) { tags.push(`<span class="filter-tag">Hasta: ${adv.fechaFin} <button type="button" onclick="removeFilter('fechaFin')">×</button></span>`); count++; }
    
    const badge = document.getElementById('filter-count-badge');
    if (count > 0) {
        badge.style.display = 'inline-flex';
        badge.innerText = count;
        container.style.display = 'flex';
        container.innerHTML = tags.join('') + `<button type="button" class="btn-limpiar-filtros" onclick="clearAdvancedFilters()">Limpiar filtros</button>`;
    } else {
        badge.style.display = 'none';
        container.style.display = 'none';
        container.innerHTML = '';
    }
}

// CORRECCIÓN BUG 1 Y 2: BUSCAR CORRECTAMENTE ID DE FECHAS Y LIMPIEZA TOTAL
window.removeFilter = function(key) {
    misEnviosFilters.avanzados[key] = '';
    
    let elId = 'filter-' + key;
    if(key === 'fechaInicio') elId = 'filter-fecha-inicio';
    if(key === 'fechaFin') elId = 'filter-fecha-fin';
    
    const el = document.getElementById(elId);
    if(el) el.value = '';
    
    currentPageMisEnvios = 1;
    updateActiveFiltersUI();
    renderTablaMisEnvios();
}

window.clearAdvancedFilters = function() {
    ['origen', 'destino', 'transporte', 'estado', 'fechaInicio', 'fechaFin'].forEach(key => {
        misEnviosFilters.avanzados[key] = '';
        
        let elId = 'filter-' + key;
        if(key === 'fechaInicio') elId = 'filter-fecha-inicio';
        if(key === 'fechaFin') elId = 'filter-fecha-fin';
        
        const el = document.getElementById(elId);
        if(el) el.value = '';
    });
    
    currentPageMisEnvios = 1;
    updateActiveFiltersUI();
    renderTablaMisEnvios();
}

function initFiltrosYPaginacion() {
    document.getElementById('show-mis-envios').addEventListener('change', (e) => { itemsPerPageMisEnvios = parseInt(e.target.value); currentPageMisEnvios = 1; renderTablaMisEnvios(); });
    
    // Búsqueda Universal
    const searchMisEnvios = document.getElementById('search-mis-envios');
    if (searchMisEnvios) {
        searchMisEnvios.addEventListener('input', (e) => {
            misEnviosFilters.search = e.target.value.toLowerCase();
            currentPageMisEnvios = 1; 
            renderTablaMisEnvios();
        });
    }

    // Toggle Filtros Avanzados
    const btnToggleFiltros = document.getElementById('btn-toggle-filtros');
    const panelFiltros = document.getElementById('panel-filtros-avanzados');
    if(btnToggleFiltros && panelFiltros) {
        btnToggleFiltros.addEventListener('click', (e) => {
            e.stopPropagation();
            panelFiltros.classList.toggle('show');
        });
    }

    // Listeners para los Selects e Inputs de Filtros Avanzados
    document.querySelectorAll('.filter-select, .filter-input').forEach(elem => {
        elem.addEventListener('change', (e) => {
            const filterType = e.target.getAttribute('data-filter');
            misEnviosFilters.avanzados[filterType] = e.target.value;
            currentPageMisEnvios = 1;
            updateActiveFiltersUI();
            renderTablaMisEnvios();
        });
    });

    // Listeners Filtros Rápidos (Tabs)
    document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.quick-filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            misEnviosFilters.quickEstado = e.target.getAttribute('data-estado');
            currentPageMisEnvios = 1;
            renderTablaMisEnvios();
        });
    });

    // Histórico
    document.getElementById('show-historico').addEventListener('change', (e) => { itemsPerPageHistorico = parseInt(e.target.value); currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-filtrar-historico').addEventListener('click', () => { currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-exportar-excel').addEventListener('click', exportarExcel);
}

function generarPaginacionHTML(totalItems, currentPage, itemsPerPage, callbackName) {
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    if (totalPages <= 1) return '';
    let html = `<li onclick="${callbackName}(${currentPage - 1})" class="${currentPage === 1 ? 'disabled' : ''}">«</li>`;
    for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || (i >= currentPage - 2 && i <= currentPage + 2)) {
            html += `<li onclick="${callbackName}(${i})" class="${currentPage === i ? 'active' : ''}">${i}</li>`;
        } else if (i === currentPage - 3 || i === currentPage + 3) {
            html += `<li class="disabled">...</li>`;
        }
    }
    html += `<li onclick="${callbackName}(${currentPage + 1})" class="${currentPage === totalPages ? 'disabled' : ''}">»</li>`;
    return html;
}

window.cambiarPaginaMisEnvios = function(page) {
    const guiasActivas = listaDeGuias.filter(g => (g.estado || '').toLowerCase() !== 'eliminado');
    const totalPages = Math.ceil(guiasActivas.length / itemsPerPageMisEnvios);
    if (page < 1 || page > totalPages) return;
    currentPageMisEnvios = page;
    renderTablaMisEnvios();
}

function renderTablaMisEnvios() {
    const tbody = document.getElementById('tablaMisEnviosBody');
    tbody.innerHTML = '';
    
    // 1. Excluir eliminados
    let guiasActivas = listaDeGuias.filter(g => (g.estado || '').toLowerCase() !== 'eliminado');

    // Mapeo general ("Activo" o vacío = "En Camino")
    guiasActivas = guiasActivas.map(g => {
        let estadoReal = (g.estado || 'Activo').toLowerCase();
        g._estadoMapeado = (estadoReal === 'activo' || estadoReal === 'en camino') ? 'en camino' : estadoReal;
        return g;
    });

    // 2. Filtro Rápido (Quick Tabs)
    if (misEnviosFilters.quickEstado !== 'Todos') {
        const targetEstado = misEnviosFilters.quickEstado.toLowerCase();
        guiasActivas = guiasActivas.filter(g => g._estadoMapeado === targetEstado);
    }

    // 3. Filtros Avanzados (Incluyendo Fechas)
    const adv = misEnviosFilters.avanzados;
    if (adv.origen) guiasActivas = guiasActivas.filter(g => g.sucursal === adv.origen);
    if (adv.destino) guiasActivas = guiasActivas.filter(g => g.empresa_nombre === adv.destino);
    if (adv.transporte) guiasActivas = guiasActivas.filter(g => g.transporte === adv.transporte);
    if (adv.estado) guiasActivas = guiasActivas.filter(g => g._estadoMapeado === adv.estado.toLowerCase());
    
    if (adv.fechaInicio) {
        const dInicio = new Date(adv.fechaInicio).getTime();
        guiasActivas = guiasActivas.filter(g => new Date(g.fecha_registro).getTime() >= dInicio);
    }
    if (adv.fechaFin) {
        const dFin = new Date(adv.fechaFin).getTime() + 86400000; 
        guiasActivas = guiasActivas.filter(g => new Date(g.fecha_registro).getTime() <= dFin);
    }

    // 4. Buscador Universal
    const sq = misEnviosFilters.search;
    if (sq) {
        guiasActivas = guiasActivas.filter(guia => {
            const numGuia = (guia.numero_guia || guia.id.substring(0, 8)).toLowerCase();
            const origen = (guia.sucursal || '').toLowerCase();
            const destino = (guia.empresa_nombre || '').toLowerCase();
            const transporte = (guia.transporte || '').toLowerCase();
            const contenido = (guia.descripcion_contenido || '').toLowerCase();
            const fecha = new Date(guia.fecha_registro).toLocaleDateString().toLowerCase();
            const estadoMap = guia._estadoMapeado;

            return numGuia.includes(sq) ||
                   origen.includes(sq) ||
                   destino.includes(sq) ||
                   transporte.includes(sq) ||
                   contenido.includes(sq) ||
                   fecha.includes(sq) ||
                   estadoMap.includes(sq);
        });
    }

    if (guiasActivas.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No se encontraron registros con los filtros aplicados.</td></tr>';
        document.getElementById('pag-mis-envios').innerHTML = '';
        return;
    }

    const start = (currentPageMisEnvios - 1) * itemsPerPageMisEnvios;
    const end = start + itemsPerPageMisEnvios;
    const itemsAMostrar = guiasActivas.slice(start, end);

    itemsAMostrar.forEach((guia) => {
        const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
        const fecha = new Date(guia.fecha_registro).toLocaleDateString();
        
        const isCompletado = guia._estadoMapeado === 'completado';
        
        const isOwner = userSession && guia.user_id === userSession.user.id;
        const isAdmin = perfilUsuario && perfilUsuario.rol === 'Admin';
        const canEdit = isOwner || isAdmin;
        
        let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
        if (isCompletado) badgeEnvio = '<span class="badge badge-success">Completado</span>';

        let opcionesDesplegables = `<a href="#" class="btn-accion-ver" data-id="${guia.id}">👁 Ver Detalle</a>`;
        
        if (isCompletado) {
            opcionesDesplegables += `
                <span style="padding: 8px 15px; color: #999; font-size: 12px; display: flex; align-items: center; gap: 8px; cursor: not-allowed; background: #f8f9fa;">
                    <i style="font-style: normal;">🔒</i> Completado / Bloqueado
                </span>
            `;
        } else if (!canEdit) {
            opcionesDesplegables += `
                <a href="#" onclick="marcarCompletado('${guia.id}')">✅ Recibir y Completar</a>
            `;
        } else {
            opcionesDesplegables += `
                <a href="#" onclick="editarGuia('${guia.id}')">✏️ Editar</a>
                <a href="#" onclick="eliminarGuia('${guia.id}')">🗑️ Eliminar</a>
                <a href="#" onclick="marcarCompletado('${guia.id}')">✅ Marcar Completado</a>
            `;
        }

        const tr = document.createElement('tr');
        
        tr.innerHTML = `
            <td><b>${numGuia}</b></td>
            <td>${guia.sucursal || '-'}</td>
            <td><b>${guia.empresa_nombre || '-'}</b></td>
            <td>${guia.transporte || '-'}</td>
            <td><span style="font-size:12px; color:var(--text-muted); font-weight:700;">${guia.descripcion_contenido || 'S/D'}</span></td>
            <td>${fecha}</td>
            <td>${badgeEnvio}</td>
            <td style="white-space: nowrap;">
                
                <div class="btn-group dropdown" style="margin-right: 8px;">
                    <button class="btn btn-info btn-sm btn-accion-ver" data-id="${guia.id}" title="Ver Detalle">👁</button>
                    <button class="btn btn-info btn-sm" onclick="toggleDropdown(event)">▼</button>
                    <div class="dropdown-menu">
                        ${opcionesDesplegables}
                    </div>
                </div>
                
                <div class="btn-group dropdown">
                    <button class="btn btn-danger btn-sm btn-accion-ver-pdf" data-id="${guia.id}" title="Imprimir Ticket">📄</button>
                    <button class="btn btn-danger btn-sm" onclick="toggleDropdown(event)">▼</button>
                    <div class="dropdown-menu" style="right: 0; left: auto; min-width: 160px;">
                        <a href="#" class="btn-accion-ver-pdf" data-id="${guia.id}">🖨️ Imprimir Ticket</a>
                        <a href="#" class="btn-accion-ver-pdf" data-id="${guia.id}">💾 Guardar como PDF</a>
                    </div>
                </div>

            </td>
        `;
        tbody.appendChild(tr);
    });

    document.querySelectorAll('.btn-accion-ver').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); mostrarDetalle(e.currentTarget.getAttribute('data-id')); }));
    document.querySelectorAll('.btn-accion-ver-pdf').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); imprimirGuia(e.currentTarget.getAttribute('data-id')); }));

    document.getElementById('pag-mis-envios').innerHTML = generarPaginacionHTML(guiasActivas.length, currentPageMisEnvios, itemsPerPageMisEnvios, 'cambiarPaginaMisEnvios');
}

window.cambiarPaginaHistorico = function(page) { currentPageHistorico = page; renderTablaHistorico(); }

function filtrarHistorico() {
    let filtrados = [...listaDeGuias]; 
    const fInicio = document.getElementById('filtro-fecha-inicio-hist').value;
    const fFin = document.getElementById('filtro-fecha-fin-hist').value;

    if (fInicio) { const dInicio = new Date(fInicio).getTime(); filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() >= dInicio); }
    if (fFin) { const dFin = new Date(fFin).getTime() + 86400000; filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() <= dFin); }
    return filtrados;
}

function renderTablaHistorico() {
    const tbody = document.getElementById('tablaHistoricoBody');
    tbody.innerHTML = '';
    const datosFiltrados = filtrarHistorico();

    if (datosFiltrados.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No hay registros para este filtro.</td></tr>';
        document.getElementById('pag-historico').innerHTML = '';
        return;
    }

    const start = (currentPageHistorico - 1) * itemsPerPageHistorico;
    const end = start + itemsPerPageHistorico;
    const itemsAMostrar = datosFiltrados.slice(start, end);

    itemsAMostrar.forEach((guia, index) => {
        const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
        const fecha = new Date(guia.fecha_registro).toLocaleString();
        
        let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
        if ((guia.estado || '').toLowerCase() === 'completado') badgeEnvio = '<span class="badge badge-success">Completado</span>';
        if ((guia.estado || '').toLowerCase() === 'eliminado') badgeEnvio = '<span class="badge badge-danger">Eliminado</span>';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${start + index + 1}</td>
            <td><b>${numGuia}</b></td>
            <td>${fecha}</td>
            <td>Farmacias Chávez S.A.</td>
            <td>${guia.sucursal} - ${guia.empresa_nombre}</td>
            <td>${guia.transporte}</td>
            <td>${badgeEnvio}</td>
            <td>${guia.cantidad}</td>
        `;
        tbody.appendChild(tr);
    });

    document.getElementById('pag-historico').innerHTML = generarPaginacionHTML(datosFiltrados.length, currentPageHistorico, itemsPerPageHistorico, 'cambiarPaginaHistorico');
}

function exportarExcel() {
    const datosFiltrados = filtrarHistorico();
    if(datosFiltrados.length === 0) return alert("No hay datos para exportar");

    const datosExcel = datosFiltrados.map((g, index) => {
        let arrE = g.numero_entrega ? g.numero_entrega.split(',').map(s => s.trim()).filter(s => s) : [];
        let prevE = arrE.slice(0, 3).join(', ') + (arrE.length > 3 ? '...' : '');
        let textoE = g.cant_entregas_pdf > 0 ? (prevE ? `${prevE} (Revisar ${g.cant_entregas_pdf} Contenedores)` : `Revisar ${g.cant_entregas_pdf} Contenedores`) : (prevE || 'N/A');

        let arrT = g.numero_traspaso ? g.numero_traspaso.split(',').map(s => s.trim()).filter(s => s) : [];
        let prevT = arrT.slice(0, 3).join(', ') + (arrT.length > 3 ? '...' : '');
        let textoT = g.cant_traspasos_pdf > 0 ? (prevT ? `${prevT} (Revisar ${g.cant_traspasos_pdf} Traspasos)` : `Revisar ${g.cant_traspasos_pdf} Traspasos`) : (prevT || 'N/A');

        return {
            "#": index + 1,
            "N° Guía": g.numero_guia || g.id.substring(0, 8).toUpperCase(),
            "Fecha Registro": new Date(g.fecha_registro).toLocaleString(),
            "Origen": g.sucursal,
            "Destino": g.empresa_nombre,
            "Dirección": g.direccion,
            "Link Google Maps": g.link_google_maps || 'N/A',
            "Transporte": g.transporte,
            "Tipo de Transporte": g.tipo_transporte || 'N/A',
            "Tipo de Envío": g.tipo_envio || 'N/A',
            "Estado": g.estado || 'Activo',
            "Cant. Piezas": g.cantidad,
            "Tipo Empaque": g.tipo_empaque,
            "N° Entrega": textoE,
            "PDF Entrega": g.pdf_entrega || 'N/A',
            "N° Traspaso": textoT,
            "PDF Traspaso": g.pdf_traspaso || 'N/A',
            "Peso (Kg)": g.peso_kg || 0,
            "Peso Vol": g.peso_volumetrico || 0,
            "Precio Adicional (Bs)": g.precio_adicional || 0,
            "Costo Total Estimado (Bs)": g.costo_total || 0,
            "Observaciones": g.observaciones || 'N/A',
            "Modificado por": g.modificado_por || 'N/A',
            "Fecha Modificación": g.fecha_modificacion ? new Date(g.fecha_modificacion).toLocaleString() : 'N/A'
        };
    });

    const ws = XLSX.utils.json_to_sheet(datosExcel);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reporte Guias");
    
    const ahora = new Date();
    const fechaStr = ahora.getFullYear() + "-" + 
                    String(ahora.getMonth() + 1).padStart(2, '0') + "-" + 
                    String(ahora.getDate()).padStart(2, '0') + "_" + 
                    String(ahora.getHours()).padStart(2, '0') + "-" + 
                    String(ahora.getMinutes()).padStart(2, '0') + "-" + 
                    String(ahora.getSeconds()).padStart(2, '0');
                    
    const nombreArchivo = `Reporte_Historico_Guias_${fechaStr}.xlsx`;
    
    XLSX.writeFile(wb, nombreArchivo);
}

window.marcarCompletado = async function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
    if(!guia) return;
    
    const estadoGuia = (guia.estado || '').toLowerCase();
    if(estadoGuia === 'completado') {
        alert('🔒 Acción denegada: La guía ya está completada.');
        return;
    }

    let textoObservacion = prompt(
        "¿Deseas registrar alguna observación al recibir la guía? (Ej: 'Cajas rotas', 'Faltó mercancía').\n\nDeja el espacio en blanco y presiona Aceptar si todo llegó perfecto.\nPresiona Cancelar para abortar.", 
        guia.observaciones || ""
    );

    if (textoObservacion === null) return; 

    let obsFinal = guia.observaciones || '';
    if (textoObservacion.trim() !== '') {
        if (obsFinal !== '' && obsFinal !== textoObservacion) {
            obsFinal = obsFinal + " | Recepción: " + textoObservacion;
        } else {
            obsFinal = textoObservacion;
        }
    }

    try {
        const { error } = await supabaseClient.from('guias').update({ 
            estado: 'Completado', 
            observaciones: obsFinal,
            modificado_por: userSession.user.email, 
            fecha_modificacion: new Date().toISOString() 
        }).eq('id', id);
        if(error) throw error;
    } catch(err) { alert('Error: ' + err.message); }
}

window.eliminarGuia = async function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const isOwner = userSession && guia.user_id === userSession.user.id;
    const isAdmin = perfilUsuario && perfilUsuario.rol === 'Admin';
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
        const { error } = await supabaseClient.from('guias').update({ estado: 'Eliminado', modificado_por: userSession.user.email, fecha_modificacion: new Date().toISOString() }).eq('id', id);
        if(error) throw error; 
    } catch(err) { alert('Error: ' + err.message); }
}

window.editarGuia = function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const isOwner = userSession && guia.user_id === userSession.user.id;
    const isAdmin = perfilUsuario && perfilUsuario.rol === 'Admin';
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
    document.getElementById('numero_guia').value = guia.numero_guia || '';
    
    ensureOptionExists('destino', guia.empresa_nombre);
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

    entregasArray = guia.numero_entrega ? guia.numero_entrega.split(',').map(s => s.trim()).filter(s => s) : [];
    traspasosArray = guia.numero_traspaso ? guia.numero_traspaso.split(',').map(s => s.trim()).filter(s => s) : [];
    renderTags('entrega');
    renderTags('traspaso');
    
    document.getElementById('alerta_pdf_entrega').style.display = 'none';
    document.getElementById('alerta_pdf_traspaso').style.display = 'none';

    aplicarReglasTransporte();

    if(window.ejecutarCalculo) window.ejecutarCalculo();

    document.getElementById('titulo-form-registro').innerText = 'Editar Guía N° ' + (guia.numero_guia || '');
    document.getElementById('btn-guardar-guia').innerText = 'Actualizar Guía';
    
    switchView('view-registro-guia');
}

function ensureOptionExists(selectId, value) {
    if(!value) return;
    const select = document.getElementById(selectId);
    let exists = false;
    for(let i=0; i<select.options.length; i++) { if(select.options[i].value === value) exists = true; }
    if(!exists) { const opt = document.createElement('option'); opt.value = value; opt.text = value; select.add(opt, select.options[select.options.length - 1]); }
    select.value = value;
}

function initRegistroFormListeners() {
    const registroForm = document.getElementById('registroGuiaForm');
    if (registroForm) registroForm.addEventListener('submit', manejarEnvioGuia);
}

async function manejarEnvioGuia(e) {
    e.preventDefault(); 
    const btnSubmit = document.getElementById('btn-guardar-guia');
    const originalText = btnSubmit.innerText;
    const editandoId = document.getElementById('editando_id').value;
    
    btnSubmit.innerText = 'Subiendo Archivos y Guardando...'; btnSubmit.disabled = true;

    try {
        const fileEntrega = document.getElementById('file_pdf_entrega').files[0];
        const fileTraspaso = document.getElementById('file_pdf_traspaso').files[0];
        
        let urlPdfEntrega = null;
        let urlPdfTraspaso = null;

        if (fileEntrega) {
            const fileNameE = `entrega_${Date.now()}_${fileEntrega.name.replace(/\s+/g, '_')}`;
            const { data: dataE, error: errorE } = await supabaseClient.storage.from('archivos_guias').upload(fileNameE, fileEntrega);
            if (errorE) throw errorE;
            urlPdfEntrega = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileNameE).data.publicUrl;
        }

        if (fileTraspaso) {
            const fileNameT = `traspaso_${Date.now()}_${fileTraspaso.name.replace(/\s+/g, '_')}`;
            const { data: dataT, error: errorT } = await supabaseClient.storage.from('archivos_guias').upload(fileNameT, fileTraspaso);
            if (errorT) throw errorT;
            urlPdfTraspaso = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileNameT).data.publicUrl;
        }

        ['entrega', 'traspaso'].forEach(t => {
            const inp = document.getElementById('input_' + t);
            if (inp && inp.value.trim() !== '') { addTag(t); }
        });

        const datosGuia = {
            empresa_nombre: document.getElementById('destino').value,
            direccion: document.getElementById('direccion').value,
            link_google_maps: document.getElementById('link_google_maps').value,
            sucursal: document.getElementById('origen').value,
            transporte: document.getElementById('transporte').value, 
            tipo_transporte: document.getElementById('tipo_transporte').value,
            tipo_envio: document.getElementById('tipo_envio').value,
            telefono: document.getElementById('telefono').value,
            attn: document.getElementById('attn').value,
            tipo_empaque: document.getElementById('tipo_empaque').value,
            cantidad: parseInt(document.getElementById('cantidad').value),
            descripcion_contenido: document.getElementById('descripcion_contenido').value,
            observaciones: document.getElementById('observaciones').value,
            numero_guia: document.getElementById('numero_guia').value,
            numero_entrega: document.getElementById('numero_entrega').value,
            numero_traspaso: document.getElementById('numero_traspaso').value,
            cant_entregas_pdf: parseInt(document.getElementById('cant_entregas_pdf').value) || 0,
            cant_traspasos_pdf: parseInt(document.getElementById('cant_traspasos_pdf').value) || 0,
            
            peso_kg: parseFloat(document.getElementById('peso_kg').value) || 0,
            peso_volumetrico: parseFloat(document.getElementById('peso_volumetrico').value) || 0,
            precio_adicional: parseFloat(document.getElementById('precio_adicional').value) || 0,
            costo_total: parseFloat(document.getElementById('costo_total').value) || 0,

            user_id: userSession.user.id
        };

        if (urlPdfEntrega) datosGuia.pdf_entrega = urlPdfEntrega;
        if (urlPdfTraspaso) datosGuia.pdf_traspaso = urlPdfTraspaso;

        let result;
        if (editandoId) {
            datosGuia.modificado_por = userSession.user.email;
            datosGuia.fecha_modificacion = new Date().toISOString();
            result = await supabaseClient.from('guias').update(datosGuia).eq('id', editandoId);
        } else {
            datosGuia.creado_por = userSession.user.email;
            result = await supabaseClient.from('guias').insert([datosGuia]);
        }

        if (result.error) throw result.error;

        alert(editandoId ? '¡Guía actualizada con éxito!' : '¡Registro exitoso!');
        document.getElementById('registroGuiaForm').reset();
        
        entregasArray = []; traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        document.getElementById('alerta_pdf_entrega').style.display = 'none';
        document.getElementById('alerta_pdf_traspaso').style.display = 'none';
        
        if(window.ejecutarCalculo) window.ejecutarCalculo(); 
        document.querySelector('.btnVolverGeneral').click();

    } catch (error) {
        console.error('Error:', error);
        alert('Ocurrió un error: ' + error.message);
    } finally {
        btnSubmit.innerText = originalText; btnSubmit.disabled = false;
    }
}

function mostrarDetalle(idGuia) {
    const guia = listaDeGuias.find(g => g.id === idGuia);
    if(!guia) return;
    
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    
    document.getElementById('det-titulo').innerText = `Guía N° ${numGuia}`;
    document.getElementById('det-destinatario').innerText = guia.empresa_nombre || '-';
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
    document.getElementById('det-cantidad').innerText = guia.cantidad || '-';
    
    document.getElementById('det-costo-total').innerText = guia.costo_total ? `${guia.costo_total} Bs` : '-';
    document.getElementById('det-observaciones').innerText = guia.observaciones || '-';

    document.getElementById('det-attn').innerText = guia.attn || '-';
    document.getElementById('det-descripcion').innerText = guia.descripcion_contenido || '-';

    const msgEntrega = document.getElementById('msg-pdf-entrega');
    if (guia.cant_entregas_pdf > 0) {
        msgEntrega.innerText = `Revisar ${guia.cant_entregas_pdf} Contenedores`;
        msgEntrega.style.display = 'block';
    } else { msgEntrega.style.display = 'none'; }
    document.getElementById('det-entrega').innerText = guia.numero_entrega || '-';
    
    const btnContainerEntrega = document.getElementById('btn-descargar-pdf-entrega-container');
    if (guia.pdf_entrega) {
        btnContainerEntrega.innerHTML = `<a href="${guia.pdf_entrega}" target="_blank" class="btn btn-primary btn-sm">📥 Descargar PDF Entrega</a>`;
    } else { btnContainerEntrega.innerHTML = ''; }

    const msgTraspaso = document.getElementById('msg-pdf-traspaso');
    if (guia.cant_traspasos_pdf > 0) {
        msgTraspaso.innerText = `Revisar ${guia.cant_traspasos_pdf} Traspasos`;
        msgTraspaso.style.display = 'block';
    } else { msgTraspaso.style.display = 'none'; }
    document.getElementById('det-traspaso').innerText = guia.numero_traspaso || '-';
    
    const btnContainerTraspaso = document.getElementById('btn-descargar-pdf-traspaso-container');
    if (guia.pdf_traspaso) {
        btnContainerTraspaso.innerHTML = `<a href="${guia.pdf_traspaso}" target="_blank" class="btn btn-primary btn-sm">📥 Descargar PDF Traspaso</a>`;
    } else { btnContainerTraspaso.innerHTML = ''; }

    const fechaCreacion = guia.fecha_registro ? new Date(guia.fecha_registro).toLocaleString() : '';
    let creadoPor = guia.creado_por;
    if (!creadoPor) {
        creadoPor = (userSession && guia.user_id === userSession.user.id) ? userSession.user.email : 'No disponible';
    }
    document.getElementById('det-creado-por').innerText = fechaCreacion ? `${creadoPor} (${fechaCreacion})` : creadoPor;

    const rowModificado = document.getElementById('row-modificado-por');
    if (guia.modificado_por) {
        document.getElementById('det-modificado-por').innerText = `${guia.modificado_por} (${new Date(guia.fecha_modificacion).toLocaleString()})`;
        rowModificado.style.display = '';
    } else {
        rowModificado.style.display = 'none';
    }

    let waPhone = (guia.telefono || '').replace(/\D/g, ''); 
    if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    let urlImagenQR = 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinTelefono';
    if (waPhone.length > 0) { urlImagenQR = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent('https://wa.me/' + waPhone)}`; }
    const imgQr = document.getElementById('det-qr');
    if (imgQr) imgQr.src = urlImagenQR;

    let urlImagenQRMaps = 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinUbicacion';
    if (guia.link_google_maps && guia.link_google_maps.trim() !== '') { urlImagenQRMaps = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(guia.link_google_maps)}`; }
    const imgQrMaps = document.getElementById('det-qr-maps');
    if (imgQrMaps) imgQrMaps.src = urlImagenQRMaps;

    switchView('view-detalle-guia');
}

function generarTemplateTicket(guia) {
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    const fecha = new Date(guia.fecha_registro).toLocaleDateString();
    
    let arrE = guia.numero_entrega ? guia.numero_entrega.split(',').map(s => s.trim()).filter(s => s) : [];
    let prevE = arrE.slice(0, 3).join(', ') + (arrE.length > 3 ? '...' : '');
    let textoEntrega = '-';
    if (guia.cant_entregas_pdf > 0) {
        textoEntrega = prevE ? `${prevE} (Revisar ${guia.cant_entregas_pdf} Contenedores)` : `Revisar ${guia.cant_entregas_pdf} Contenedores`;
    } else {
        textoEntrega = prevE || '-';
    }

    let arrT = guia.numero_traspaso ? guia.numero_traspaso.split(',').map(s => s.trim()).filter(s => s) : [];
    let prevT = arrT.slice(0, 3).join(', ') + (arrT.length > 3 ? '...' : '');
    let textoTraspaso = '-';
    if (guia.cant_traspasos_pdf > 0) {
        textoTraspaso = prevT ? `${prevT} (Revisar ${guia.cant_traspasos_pdf} Traspasos)` : `Revisar ${guia.cant_traspasos_pdf} Traspasos`;
    } else {
        textoTraspaso = prevT || '-';
    }

    let costoFormat = guia.costo_total ? `${guia.costo_total} Bs` : '-';

    let waPhone = (guia.telefono || '').replace(/\D/g, ''); 
    if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    
    let urlQRPrint = 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinTelefono';
    if (waPhone.length > 0) { urlQRPrint = `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent('https://wa.me/' + waPhone)}`; }

    let urlQRMapsPrint = 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinUbicacion';
    if (guia.link_google_maps && guia.link_google_maps.trim() !== '') { urlQRMapsPrint = `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent(guia.link_google_maps)}`; }

    return `
        <div class="print-ticket">
            <div class="print-header-top">
                <img src="logo%20chavez%203.png" alt="Farmacias Chávez" style="max-width: 110px; display: inline-block;">
            </div>
            
            <div class="print-section-header">REMITENTE</div>
            <div class="print-section-body">
                <p><b>ORIGEN:</b> ${guia.sucursal}</p>
            </div>

            <div class="print-section-header">DESTINATARIO</div>
            <div class="print-section-body">
                <p><b>DESTINO:</b> ${guia.empresa_nombre}</p>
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
                        <p><b>ESTADO:</b> ${guia.estado || 'Activo'}</p>
                    </div>
                    <div class="print-qr-container">
                        <div style="text-align: center;">
                            <img src="${urlQRPrint}" class="print-qr-img" alt="QR WhatsApp">
                            <div style="font-size: 8px; font-weight: bold; margin-top: 2px;">WhatsApp</div>
                        </div>
                        <div style="text-align: center;">
                            <img src="${urlQRMapsPrint}" class="print-qr-img" alt="QR Maps">
                            <div style="font-size: 8px; font-weight: bold; margin-top: 2px;">📍 MAPS</div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="print-section-header">DETALLE ENVÍO</div>
            <div style="padding: 5px 10px;">
                <table class="print-table">
                    <thead><tr><th>CANT.</th><th>TIPO</th><th>DESCRIPCIÓN</th></tr></thead>
                    <tbody><tr><td>${guia.cantidad}</td><td>${guia.tipo_empaque}</td><td>${guia.descripcion_contenido || 'S/D'}</td></tr></tbody>
                </table>
            </div>

            <div class="print-footer">
                <div style="border-top: 1px solid #000; padding-top: 3px; display: inline-block; width: 60%; margin-top: 15px;">
                    <b>FIRMA RESPONSABLE</b>
                </div>
            </div>
        </div>
    `;
}

function esperarImagenes(contenedor) {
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

async function imprimirGuia(idGuia) {
    const guia = listaDeGuias.find(g => g.id === idGuia);
    if (!guia) return;

    const originalTitle = document.title;
    const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
    document.title = `Guia_Envio_${numGuia}`;

    const template = generarTemplateTicket(guia);
    
    const ticket1 = document.getElementById('ticket-1');
    const ticket2 = document.getElementById('ticket-2');
    const ticket3 = document.getElementById('ticket-3');
    
    if (ticket1) ticket1.innerHTML = template;
    if (ticket2) ticket2.innerHTML = template;
    if (ticket3) ticket3.innerHTML = template;

    await esperarImagenes(document.getElementById('print-section'));

    setTimeout(() => { 
        window.print(); 
        document.title = originalTitle;
    }, 800);
}

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
            .then(reg => console.log('Service Worker registrado con éxito:', reg.scope))
            .catch(err => console.error('Error al registrar el Service Worker:', err));
    });
}

// ========================================================
// MÓDULO DASHBOARD DE ENVÍOS BLINDADO
// ========================================================
(function() {
    let chartAnilloInstance = null;
    let chartTransporteInstance = null;
    let datosDashboardCrudos = [];

    window.marcarTodosFiltro = function(listId, check) {
        const list = document.getElementById(listId);
        if(!list) return;
        const checkboxes = list.querySelectorAll('input[type="checkbox"]');
        checkboxes.forEach(chk => {
            if (chk.parentElement.style.display !== 'none') {
                chk.checked = check;
            }
        });
        window.procesarDashboard();
    };

    function inicializarFiltrosCortina() {
        const wrappers = ['wrap-mes', 'wrap-transporte', 'wrap-tipo-envio', 'wrap-destino'];
        wrappers.forEach(id => {
            const wrap = document.getElementById(id);
            if(!wrap) return;
            
            const header = wrap.querySelector('.custom-select-header');
            const body = wrap.querySelector('.custom-select-body');
            const search = wrap.querySelector('.custom-select-search');
            const list = wrap.querySelector('.custom-select-list');

            header.addEventListener('click', (e) => {
                e.stopPropagation();
                document.querySelectorAll('.custom-select-body').forEach(b => { 
                    if(b !== body) b.classList.remove('show'); 
                });
                body.classList.toggle('show');
                if(body.classList.contains('show')) search.focus();
            });

            search.addEventListener('input', (e) => {
                const term = e.target.value.toLowerCase();
                list.querySelectorAll('.custom-select-item').forEach(item => {
                    const text = item.querySelector('label').innerText.toLowerCase();
                    item.style.display = text.includes(term) ? 'flex' : 'none';
                });
            });

            body.addEventListener('click', (e) => e.stopPropagation());
        });

        document.addEventListener('click', () => {
            document.querySelectorAll('.custom-select-body').forEach(b => b.classList.remove('show'));
        });
    }

    // CONEXIÓN A SUPABASE PARA EL DASHBOARD
    window.cargarDatosDashboard = async function() {
        try {
            // Se hace la llamada a la tabla guias de Supabase
            const { data, error } = await supabaseClient.from('guias').select('*');
            if (error) throw error;
            
            // EXCLUIR GUÍAS ELIMINADAS DEL DASHBOARD
            datosDashboardCrudos = (data || []).filter(g => (g.estado || '').toLowerCase() !== 'eliminado');

            const meses = [...new Set(datosDashboardCrudos.map(d => {
                if(!d.fecha_registro) return "Desconocido"; 
                return new Date(d.fecha_registro).toLocaleString('es-ES', { month: 'long', year: 'numeric' });
            }))];
            const transportes = [...new Set(datosDashboardCrudos.map(d => d.transporte).filter(Boolean))];
            const destinos = [...new Set(datosDashboardCrudos.map(d => d.empresa_nombre).filter(Boolean))]; 
            const tiposEnvio = [...new Set(datosDashboardCrudos.map(d => d.tipo_envio).filter(Boolean))];

            popularListaCortina('list-mes', meses);
            popularListaCortina('list-transporte', transportes);
            popularListaCortina('list-destino', destinos);
            popularListaCortina('list-tipo-envio', tiposEnvio);

            window.procesarDashboard();
        } catch (err) {
            console.error("Error al descargar datos de Supabase para el Dashboard:", err);
        }
    };

    window.procesarDashboard = function() {
        const mesesSelec = obtenerValoresMarcados('list-mes');
        const transSelec = obtenerValoresMarcados('list-transporte');
        const destSelec = obtenerValoresMarcados('list-destino');
        const tipoEnvioSelec = obtenerValoresMarcados('list-tipo-envio');

        const headerMes = document.querySelector('#wrap-mes .custom-select-header .text');
        if(headerMes) headerMes.innerHTML = mesesSelec.length > 0 ? `${mesesSelec.length} marcados` : `Todos los meses`;
        
        const headerTrans = document.querySelector('#wrap-transporte .custom-select-header .text');
        if(headerTrans) headerTrans.innerHTML = transSelec.length > 0 ? `${transSelec.length} marcados` : `Todas las empresas`;
        
        const headerDest = document.querySelector('#wrap-destino .custom-select-header .text');
        if(headerDest) headerDest.innerHTML = destSelec.length > 0 ? `${destSelec.length} marcados` : `Todas las ciudades`;

        const headerTipoEnvio = document.querySelector('#wrap-tipo-envio .custom-select-header .text');
        if(headerTipoEnvio) headerTipoEnvio.innerHTML = tipoEnvioSelec.length > 0 ? `${tipoEnvioSelec.length} marcados` : `Todos los envíos`;

        let datosFiltrados = datosDashboardCrudos.filter(d => {
            let fechaBase = d.fecha_registro;
            let mesFila = fechaBase ? new Date(fechaBase).toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : "Desconocido";
            
            let matchMes = mesesSelec.length === 0 || mesesSelec.includes(mesFila);
            let matchTrans = transSelec.length === 0 || transSelec.includes(d.transporte);
            let matchDest = destSelec.length === 0 || destSelec.includes(d.empresa_nombre); 
            let matchTipoEnvio = tipoEnvioSelec.length === 0 || tipoEnvioSelec.includes(d.tipo_envio);
            
            return matchMes && matchTrans && matchDest && matchTipoEnvio;
        });

        let total = datosFiltrados.length;
        let completados = datosFiltrados.filter(d => d.estado && d.estado.toUpperCase() === 'COMPLETADO').length;
        let enCamino = total - completados; 
        let costoAcumulado = datosFiltrados.reduce((sum, d) => sum + (parseFloat(d.costo_total) || 0), 0);

        const elTotal = document.getElementById('kpi-totales');
        if(elTotal) elTotal.innerText = total;
        const elComp = document.getElementById('kpi-completados');
        if(elComp) elComp.innerText = completados;
        const elCam = document.getElementById('kpi-encamino');
        if(elCam) elCam.innerText = enCamino;
        const elCost = document.getElementById('kpi-costo');
        if(elCost) elCost.innerText = costoAcumulado.toLocaleString('es-BO', { minimumFractionDigits: 2 });

        dibujarGraficoAnillo(completados, enCamino);
        dibujarGraficoTransporte(datosFiltrados); 
    };

    function popularListaCortina(listId, arrayDatos) {
        const list = document.getElementById(listId);
        if(!list) return;
        list.innerHTML = ''; 
        
        arrayDatos.forEach(val => {
            const div = document.createElement('div');
            div.className = 'custom-select-item';
            div.innerHTML = `
                <input type="checkbox" value="${val}" id="chk-${listId}-${val}" onchange="window.procesarDashboard()">
                <label for="chk-${listId}-${val}">${val.toUpperCase()}</label>
            `;
            list.appendChild(div);
        });
    }

    function obtenerValoresMarcados(listId) {
        const list = document.getElementById(listId);
        if(!list) return [];
        const chks = list.querySelectorAll('input[type="checkbox"]:checked');
        return Array.from(chks).map(c => c.value);
    }

    function dibujarGraficoAnillo(completados, enCamino) {
        const canvas = document.getElementById('chartAnillo');
        if(!canvas) return;
        const ctx = canvas.getContext('2d');
        if (chartAnilloInstance) chartAnilloInstance.destroy(); 

        chartAnilloInstance = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: ['Completados', 'En Camino'],
                datasets: [{
                    data: [completados, enCamino],
                    backgroundColor: ['#1CBCEC', '#2A3439'], 
                    borderColor: ['#13171C', '#13171C'],
                    borderWidth: 4,
                    hoverOffset: 4
                }]
            },
            plugins: [ChartDataLabels], 
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '65%', 
                plugins: {
                    legend: { position: 'bottom', labels: { padding: 15, color: '#FFFFFF', font: { family: 'Nunito', weight: 'bold' } } },
                    datalabels: {
                        color: '#000000',
                        font: { family: 'Nunito', weight: '900', size: 14 },
                        formatter: (value, ctx) => {
                            let sum = 0;
                            let dataArr = ctx.chart.data.datasets[0].data;
                            dataArr.map(data => { sum += data; });
                            if(sum === 0) return "0%";
                            return (value * 100 / sum).toFixed(1) + "%"; 
                        },
                        backgroundColor: (context) => context.dataset.backgroundColor[context.dataIndex],
                        borderRadius: 6,
                        padding: 4,
                        borderColor: '#000000',
                        borderWidth: 1
                    }
                }
            }
        });
    }

    function dibujarGraficoTransporte(datos) {
        const canvas = document.getElementById('chartTransporte');
        if(!canvas) return;
        const ctx = canvas.getContext('2d');
        if (chartTransporteInstance) chartTransporteInstance.destroy();

        let conteoTrans = {};
        datos.forEach(d => {
            let t = d.transporte || 'Sin Asignar';
            conteoTrans[t] = (conteoTrans[t] || 0) + 1;
        });

        let labelsOrdenados = Object.keys(conteoTrans).sort((a,b) => conteoTrans[b] - conteoTrans[a]);
        let dataOrdenada = labelsOrdenados.map(k => conteoTrans[k]);

        chartTransporteInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labelsOrdenados,
                datasets: [{
                    label: 'Envíos',
                    data: dataOrdenada,
                    backgroundColor: 'rgba(28, 188, 236, 0.8)', 
                    borderColor: '#1CBCEC', 
                    borderWidth: 1,
                    borderRadius: 6, 
                    barThickness: 40
                }]
            },
            plugins: [ChartDataLabels],
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    datalabels: { 
                        display: true,
                        color: '#FFFFFF',
                        align: 'top',
                        anchor: 'end',
                        offset: 4,
                        font: { family: 'Nunito', weight: 'bold', size: 12 }
                    } 
                },
                scales: {
                    y: { 
                        beginAtZero: true, 
                        grid: { color: 'rgba(255, 255, 255, 0.05)', borderDash: [5,5] }, 
                        ticks: { stepSize: 1, color: 'rgba(255, 255, 255, 0.6)', font: { family: 'Nunito', weight: 'bold' } } 
                    },
                    x: { 
                        grid: { display: false }, 
                        ticks: { color: 'rgba(255, 255, 255, 0.8)', font: { family: 'Nunito', weight: 'bold' } } 
                    }
                }
            }
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        inicializarFiltrosCortina();
        const menuItems = document.querySelectorAll('.nav-menu li');
        menuItems.forEach(li => {
            li.addEventListener('click', () => {
                if(li.dataset.target === 'view-dashboard') {
                    // Esperamos a que la vista se muestre antes de dibujar el gráfico para evitar bugs de ChartJS
                    setTimeout(() => window.cargarDatosDashboard(), 100);
                }
            });
        });
    });
})();
