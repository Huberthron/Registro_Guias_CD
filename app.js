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

    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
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
    }

    const btnLogoutAjustes = document.getElementById('btn-logout-ajustes');
    if (btnLogoutAjustes) {
        btnLogoutAjustes.addEventListener('click', async () => {
            await supabaseClient.auth.signOut();
            handleSession(null);
        });
    }

    const btnGuardarPerfil = document.getElementById('btn-guardar-perfil');
    if (btnGuardarPerfil) {
        btnGuardarPerfil.addEventListener('click', guardarConfiguracionPerfil);
    }

    const btnCambiarPass = document.getElementById('btn-cambiar-pass');
    if (btnCambiarPass) {
        btnCambiarPass.addEventListener('click', cambiarContrasenaSegura);
    }
    
    const fileAvatar = document.getElementById('ajustes-avatar-file');
    if (fileAvatar) {
        fileAvatar.addEventListener('change', (e) => {
            if(e.target.files[0]) {
                const imgPreview = document.getElementById('ajustes-avatar-preview');
                if(imgPreview) imgPreview.src = URL.createObjectURL(e.target.files[0]);
            }
        });
    }

    const selectTema = document.getElementById('ajustes-tema');
    if (selectTema) {
        selectTema.addEventListener('change', (e) => aplicarTemaVisual(e.target.value));
    }
    
    const btnActAuditoria = document.getElementById('btn-actualizar-auditoria');
    if(btnActAuditoria) btnActAuditoria.addEventListener('click', cargarAuditoria);
    
    const btnExpAuditoria = document.getElementById('btn-exportar-auditoria');
    if(btnExpAuditoria) btnExpAuditoria.addEventListener('click', exportarAuditoria);
});

async function handleSession(session) {
    userSession = session;
    const overlay = document.getElementById('login-overlay');
    
    if (session) {
        if(overlay) overlay.style.display = 'none';
        
        let perfil = null;
        try {
            const { data, error } = await supabaseClient
                .from('perfiles_usuarios')
                .select('*, proveedores_transporte(nombre_empresa)')
                .eq('id', session.user.id)
                .maybeSingle(); 
            if (data) perfil = data;
        } catch (e) { console.warn("Aviso: El usuario aún no tiene fila en perfiles_usuarios."); }
            
        perfilUsuario = perfil || { rol: 'Desconocido' };

        if (perfilUsuario.rol) {
            const rolNormalizado = String(perfilUsuario.rol).trim().toLowerCase();
            if (rolNormalizado === 'admin') perfilUsuario.rol = 'Admin';
            else if (rolNormalizado === 'farmacia') perfilUsuario.rol = 'Farmacia';
            else if (rolNormalizado === 'transportista') perfilUsuario.rol = 'Transportista';
        }

        const elEmail = document.getElementById('user-email-display');
        if(elEmail) elEmail.innerText = session.user.email;
        
        const panelAjustesCorreo = document.getElementById('ajustes-correo');
        if (panelAjustesCorreo) panelAjustesCorreo.innerText = session.user.email;
        
        const primeraLetra = session.user.email.charAt(0).toUpperCase();
        const avatarDefault = `https://ui-avatars.com/api/?name=${primeraLetra}&background=1CBCEC&color=fff&rounded=true`;
        
        const imgAvatarPreview = document.getElementById('ajustes-avatar-preview');
        const imgTopbarAvatar = document.getElementById('topbar-avatar');
        const txtTopbarName = document.getElementById('topbar-name');

        if (imgAvatarPreview) imgAvatarPreview.src = perfilUsuario.avatar_url || avatarDefault;
        if (imgTopbarAvatar) imgTopbarAvatar.src = perfilUsuario.avatar_url || avatarDefault;
        if (txtTopbarName) txtTopbarName.innerText = perfilUsuario.nombre_completo || 'Mi Perfil';

        const inputNombre = document.getElementById('ajustes-nombre');
        if(inputNombre) inputNombre.value = perfilUsuario.nombre_completo || '';
        
        const inputCargo = document.getElementById('ajustes-cargo');
        if(inputCargo) inputCargo.value = perfilUsuario.cargo || '';
        
        // FILTRO INTELIGENTE PARA EL TEMA (Ignora el 'Default: sistema' de la BD y fuerza CLARO a menos que diga explicitamente oscuro)
        const temaCrudo = String(perfilUsuario.tema_interfaz || '').toLowerCase();
        let temaLimpio = 'claro';
        if (temaCrudo === 'oscuro') temaLimpio = 'oscuro';
        
        const elTema = document.getElementById('ajustes-tema');
        if(elTema) elTema.value = temaLimpio;
        aplicarTemaVisual(temaLimpio);

        const impCruda = String(perfilUsuario.preferencia_impresion || '').toLowerCase();
        let impLimpia = 'a4';
        if (impCruda.includes('etiqueta')) impLimpia = 'etiqueta';
        else if (impCruda.includes('ticket')) impLimpia = 'ticket';
        
        const elImpresion = document.getElementById('ajustes-impresion');
        if(elImpresion) elImpresion.value = impLimpia;
        
        let diasLimpios = parseInt(String(perfilUsuario.dias_alerta).replace(/\D/g, '')) || 5;
        const elDias = document.getElementById('ajustes-dias');
        if(elDias) elDias.value = diasLimpios;

        const menuAuditoria = document.getElementById('menu-auditoria');
        const bovedaAdmin = document.getElementById('panel-boveda-admin');
        
        if (perfilUsuario.rol === 'Admin') {
            if(menuAuditoria) menuAuditoria.style.display = 'flex';
            if(bovedaAdmin) bovedaAdmin.style.display = 'block';
            cargarAuditoria(); 
        } else {
            if(menuAuditoria) menuAuditoria.style.display = 'none';
            if(bovedaAdmin) bovedaAdmin.style.display = 'none';
        }
        
        iniciarApp();
    } else {
        if(overlay) overlay.style.display = 'flex';
        const loginEmail = document.getElementById('login-email');
        if(loginEmail) loginEmail.value = '';
        
        const loginPass = document.getElementById('login-password');
        if(loginPass) loginPass.value = '';
        
        const btnSubmit = document.getElementById('btn-submit-login');
        if(btnSubmit) {
            btnSubmit.innerText = 'Iniciar Sesión';
            btnSubmit.disabled = false;
        }
        
        alertasDeRetrasoMostradas = false;
        perfilUsuario = null;
    }
}

// ==========================================
// MÓDULO DE AJUSTES Y CONFIGURACIÓN
// ==========================================
async function guardarConfiguracionPerfil() {
    const btn = document.getElementById('btn-guardar-perfil');
    if(!btn) return;
    btn.innerText = 'Guardando...'; btn.disabled = true;

    try {
        const nombre = document.getElementById('ajustes-nombre').value;
        const cargo = document.getElementById('ajustes-cargo').value;
        const tema = document.getElementById('ajustes-tema').value;
        const impresion = document.getElementById('ajustes-impresion').value;
        const dias = parseInt(document.getElementById('ajustes-dias').value) || 5;

        let avatarUrlActual = perfilUsuario.avatar_url;
        const fileInput = document.getElementById('ajustes-avatar-file');
        
        if (fileInput && fileInput.files.length > 0) {
            const file = fileInput.files[0];
            const fileName = `avatar_${userSession.user.id}_${Date.now()}`;
            const { data, error } = await supabaseClient.storage.from('avatars').upload(fileName, file, { upsert: true });
            if (error) throw error;
            const publicUrlData = supabaseClient.storage.from('avatars').getPublicUrl(fileName);
            avatarUrlActual = publicUrlData.data.publicUrl;
        }

        const datosActualizar = { id: userSession.user.id, nombre_completo: nombre, cargo: cargo, tema_interfaz: tema, preferencia_impresion: impresion, dias_alerta: dias, avatar_url: avatarUrlActual };

        // SOLUCIÓN RLS: Usamos UPSERT para que lo cree si el usuario es nuevo
        const { error } = await supabaseClient.from('perfiles_usuarios').upsert(datosActualizar);
        if (error) throw error;

        perfilUsuario = { ...perfilUsuario, ...datosActualizar };
        const topbarName = document.getElementById('topbar-name');
        if(topbarName) topbarName.innerText = nombre || 'Mi Perfil';
        const topbarAvatar = document.getElementById('topbar-avatar');
        if(avatarUrlActual && topbarAvatar) topbarAvatar.src = avatarUrlActual;

        alert('¡Configuración guardada exitosamente!');
    } catch (error) {
        console.error(error); alert('Error al guardar: ' + error.message);
    } finally {
        btn.innerText = '💾 Guardar Perfil'; btn.disabled = false;
    }
}

async function cambiarContrasenaSegura() {
    const passInput = document.getElementById('ajustes-new-pass');
    if(!passInput) return;
    const newPass = passInput.value;
    if (newPass.length < 6) return alert('La contraseña debe tener al menos 6 caracteres.');
    const { error } = await supabaseClient.auth.updateUser({ password: newPass });
    if (error) { alert('Error: ' + error.message); } else { alert('Contraseña actualizada correctamente.'); passInput.value = ''; }
}

function aplicarTemaVisual(tema) {
    if (String(tema).includes('oscuro')) {
        document.body.classList.add('dark-mode');
    } else {
        document.body.classList.remove('dark-mode');
    }
}

function ajustarFormatoImpresion() {
    const impCruda = String(perfilUsuario?.preferencia_impresion || 'a4').toLowerCase();
    let preferencia = 'a4';
    if (impCruda.includes('etiqueta')) preferencia = 'etiqueta';
    else if (impCruda.includes('ticket')) preferencia = 'ticket';
    
    let styleTag = document.getElementById('dynamic-print-style');
    if (!styleTag) {
        styleTag = document.createElement('style');
        styleTag.id = 'dynamic-print-style';
        document.head.appendChild(styleTag);
    }

    if (preferencia === 'etiqueta') styleTag.innerHTML = `@media print { @page { size: 100mm 200mm; margin: 2mm; } }`;
    else if (preferencia === 'ticket') styleTag.innerHTML = `@media print { @page { size: 80mm auto; margin: 2mm; } }`;
    else styleTag.innerHTML = `@media print { @page { size: A4 portrait; margin: 10mm; } }`;
}

// ==========================================
// MÓDULO DE AUDITORÍA
// ==========================================
async function cargarAuditoria() {
    try {
        const btn = document.getElementById('btn-actualizar-auditoria');
        if(btn) btn.innerText = 'Cargando...';
        const { data, error } = await supabaseClient.from('historial_guias').select('*').order('fecha_cambio', { ascending: false }).limit(200); 
        if (error) throw error;
        listaAuditoria = data || [];
        renderTablaAuditoria();
        if(btn) btn.innerText = '🔄 Actualizar';
    } catch (error) { 
        console.error('Error al cargar auditoría:', error); 
    }
}

function renderTablaAuditoria() {
    const tbody = document.getElementById('tablaAuditoriaBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (listaAuditoria.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">No hay registros de auditoría aún.</td></tr>';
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
        return { "Fecha y Hora": new Date(reg.fecha_cambio).toLocaleString(), "N° Guía": reg.numero_guia || '-', "Usuario que modificó": reg.usuario || '-', "Acción": reg.accion || '-', "Campo Modificado": reg.campo_modificado || '-', "Valor Anterior": reg.valor_anterior || '-', "Valor Nuevo": reg.valor_nuevo || '-' };
    });
    const ws = XLSX.utils.json_to_sheet(datosExcel);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Auditoria");
    const ahora = new Date();
    const fechaStr = ahora.getFullYear() + "-" + String(ahora.getMonth() + 1).padStart(2, '0') + "-" + String(ahora.getDate()).padStart(2, '0') + "_" + String(ahora.getHours()).padStart(2, '0') + "-" + String(ahora.getMinutes()).padStart(2, '0') + "-" + String(ahora.getSeconds()).padStart(2, '0');
    XLSX.writeFile(wb, `Reporte_Auditoria_${fechaStr}.xlsx`);
}

// ==========================================
// SISTEMA PRINCIPAL (GUIAS Y NAVEGACIÓN)
// ==========================================
async function cargarTransportes() {
    const { data, error } = await supabaseClient.from('proveedores_transporte').select('*').eq('estado', 'Activo');
    if (!error && data) {
        transportesActivos = data;
        const select = document.getElementById('transporte');
        if(select) {
            select.innerHTML = '<option value="">Seleccione empresa</option>';
            data.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.nombre_empresa; opt.text = t.nombre_empresa;
                select.appendChild(opt);
            });
            if (perfilUsuario && (perfilUsuario.rol === 'Admin' || perfilUsuario.rol === 'Farmacia')) {
                const optNueva = document.createElement('option');
                optNueva.value = 'Agregar Transporte'; optNueva.text = 'Agregar Transporte...';
                select.appendChild(optNueva);
            }
        }
    }
}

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
            registration.showNotification(titulo, { body: cuerpo, icon: 'logo chavez 3.png', badge: 'logo chavez 3.png', vibrate: [200, 100, 200] });
        });
    }
}

function verificarRetrasos(guias) {
    const hoy = new Date();
    let cantidadRetrasadas = 0;
    const limiteDias = perfilUsuario ? (parseInt(String(perfilUsuario.dias_alerta).replace(/\D/g, '')) || 5) : 5;

    guias.forEach(guia => {
        const estadoGuia = (guia.estado || '').toLowerCase();
        if (estadoGuia !== 'completado' && estadoGuia !== 'eliminado') {
            const fechaRegistro = new Date(guia.fecha_registro);
            const diferenciaDias = Math.floor((hoy - fechaRegistro) / (1000 * 60 * 60 * 24));
            if (diferenciaDias >= limiteDias) cantidadRetrasadas++;
        }
    });

    if (cantidadRetrasadas > 0) {
        mostrarNotificacion('⚠️ Alerta Logística', `Tienes ${cantidadRetrasadas} guía(s) con más de ${limiteDias} días de retraso.`);
    }
}

function aplicarReglasTransporte() {
    if (!userSession) return;
    const selectTransporte = document.getElementById('transporte');
    if(!selectTransporte) return;
    
    const emailParts = userSession.user.email.split('@');
    if (emailParts.length < 2) return;
    
    const dominioUsuario = emailParts[1].toLowerCase().trim();
    const empresaAsignada = transportesActivos.find(t => t.dominio_autorizado && t.dominio_autorizado.toLowerCase().trim() === dominioUsuario);

    if (empresaAsignada && (!perfilUsuario || (perfilUsuario.rol !== 'Admin' && perfilUsuario.rol !== 'Farmacia'))) {
        ensureOptionExists('transporte', empresaAsignada.nombre_empresa);
        selectTransporte.value = empresaAsignada.nombre_empresa;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true; 
    } else if (perfilUsuario && perfilUsuario.rol === 'Transportista' && perfilUsuario.proveedores_transporte) {
        const nombreEmpresa = perfilUsuario.proveedores_transporte.nombre_empresa;
        ensureOptionExists('transporte', nombreEmpresa);
        selectTransporte.value = nombreEmpresa;
        selectTransporte.dispatchEvent(new Event('change'));
        selectTransporte.disabled = true;
    } else {
        selectTransporte.disabled = false;
    }
}

async function iniciarApp() {
    try { solicitarPermisoNotificaciones(); } catch(e){ console.warn(e); }
    try { await cargarTransportes(); } catch(e){ console.warn(e); }
    try { configurarNavegacion(); } catch(e){ console.warn(e); }
    try { initListasDesplegables(); } catch(e){ console.warn(e); }
    try { initCalculadoraTarifas(); } catch(e){ console.warn(e); }
    try { initTagsInteractivos(); } catch(e){ console.warn(e); }
    try { initLecturaPDFs(); } catch(e){ console.warn(e); }
    try { initRegistroFormListeners(); } catch(e){ console.warn(e); }
    try { initFiltrosYPaginacion(); } catch(e){ console.warn(e); }
    try { await cargarGuias(); } catch(e){ console.warn(e); }
    try { activarTiempoReal(); } catch(e){ console.warn(e); }
}

function activarTiempoReal() {
    supabaseClient.channel('cambios-en-guias').on('postgres_changes', { event: '*', schema: 'public', table: 'guias' }, (payload) => { 
        cargarGuias(); 
        if (payload.eventType === 'INSERT') {
            const nuevaGuia = payload.new;
            if (userSession && nuevaGuia.user_id !== userSession.user.id) {
                mostrarNotificacion('📦 Nueva Guía Registrada', `N°: ${nuevaGuia.numero_guia || 'S/N'}\nDestino: ${nuevaGuia.empresa_nombre}`);
            }
        }
    }).subscribe();
}

function configurarNavegacion() {
    const menuItems = document.querySelectorAll('#mainMenu li:not(.nav-spacer)');
    const mobileNavItems = document.querySelectorAll('.mobile-bottom-nav .nav-item:not(.fab-button)');
    const views = document.querySelectorAll('.view-section');
    const sidebar = document.getElementById('sidebar');
    const mobileOverlay = document.getElementById('mobile-overlay');
    const btnMenuToggleDesktop = document.getElementById('btn-menu-toggle-desktop');
    const sidebarLogo = document.getElementById('sidebar-logo');

    if(btnMenuToggleDesktop) btnMenuToggleDesktop.addEventListener('click', () => sidebar.classList.toggle('collapsed'));

    if (sidebarLogo) {
        sidebarLogo.addEventListener('click', () => {
            const frm = document.getElementById('registroGuiaForm');
            if(frm) frm.reset();
            const editId = document.getElementById('editando_id');
            if(editId) editId.value = '';
            
            sincronizarBotonesNavegacion('view-mis-envios');
            switchView('view-mis-envios');
            const mainContent = document.querySelector('.main-content');
            if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'smooth' });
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
            if(sidebar) sidebar.classList.remove('open');
            if (mobileOverlay) mobileOverlay.classList.remove('show');
        }
    };

    function sincronizarBotonesNavegacion(target) {
        menuItems.forEach(i => { if(i.getAttribute('data-target') === target) i.classList.add('active'); else i.classList.remove('active'); });
        mobileNavItems.forEach(i => { if(i.getAttribute('data-target') === target) i.classList.add('active'); else i.classList.remove('active'); });
    }

    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            const target = e.currentTarget.getAttribute('data-target');
            if(!target) return;
            sincronizarBotonesNavegacion(target); switchView(target);
        });
    });

    mobileNavItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault(); 
            const target = e.currentTarget.getAttribute('data-target');
            if(!target) return;
            sincronizarBotonesNavegacion(target); switchView(target);
        });
    });

    const btnMobileNuevo = document.getElementById('btn-mobile-nuevo');
    if (btnMobileNuevo) btnMobileNuevo.addEventListener('click', (e) => { e.preventDefault(); abrirFormularioNuevaGuia(); });

    const btnNuevoRegistro = document.getElementById('btnNuevoRegistro');
    if (btnNuevoRegistro) btnNuevoRegistro.addEventListener('click', abrirFormularioNuevaGuia);

    function abrirFormularioNuevaGuia() {
        const frm = document.getElementById('registroGuiaForm');
        if(frm) frm.reset();
        const editId = document.getElementById('editando_id');
        if(editId) editId.value = '';
        
        const tituloForm = document.getElementById('titulo-form-registro');
        if(tituloForm) tituloForm.innerText = 'Registrar Guía';
        
        const btnGuardar = document.getElementById('btn-guardar-guia');
        if(btnGuardar) btnGuardar.innerText = 'Registrar Guía';
        
        entregasArray = []; traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        
        const alertaE = document.getElementById('alerta_pdf_entrega');
        if(alertaE) alertaE.style.display = 'none'; 
        
        const alertaT = document.getElementById('alerta_pdf_traspaso');
        if(alertaT) alertaT.style.display = 'none';
        
        const cantE = document.getElementById('cant_entregas_pdf');
        if(cantE) cantE.value = 0; 
        
        const cantT = document.getElementById('cant_traspasos_pdf');
        if(cantT) cantT.value = 0;
        
        aplicarReglasTransporte();
        if(window.ejecutarCalculo) window.ejecutarCalculo();
        menuItems.forEach(i => i.classList.remove('active')); mobileNavItems.forEach(i => i.classList.remove('active')); 
        switchView('view-registro-guia');
    }

    document.querySelectorAll('.btnVolverGeneral').forEach(btn => {
        btn.addEventListener('click', () => { sincronizarBotonesNavegacion('view-mis-envios'); switchView('view-mis-envios'); });
    });

    document.addEventListener('click', () => {
        document.querySelectorAll('.dropdown-menu').forEach(menu => { menu.classList.remove('show'); menu.classList.remove('dropup'); });
    });
}

// CORRECCIÓN SÚPER SEGURA PARA EVENTOS EN LÍNEA: Se asignan al Window
window.toggleDropdown = function(e) {
    e.preventDefault(); e.stopPropagation();
    const btn = e.currentTarget; const menu = btn.nextElementSibling;
    document.querySelectorAll('.dropdown-menu').forEach(m => { if (m !== menu) { m.classList.remove('show'); m.classList.remove('dropup'); } });
    
    if (menu && !menu.classList.contains('show')) {
        menu.classList.add('show');
        const tr = btn.closest('tr');
        if (tr && tr.parentElement) {
            const rows = Array.from(tr.parentElement.children);
            if (rows.indexOf(tr) === rows.length - 1 && rows.length > 1) menu.classList.add('dropup');
            else menu.classList.remove('dropup');
        }
    } else if (menu) { 
        menu.classList.remove('show'); 
        menu.classList.remove('dropup'); 
    }
};

window.removeTag = function(type, index) {
    if (type === 'entrega') { entregasArray.splice(index, 1); renderTags('entrega'); }
    else { traspasosArray.splice(index, 1); renderTags('traspaso'); }
};

window.cambiarPaginaMisEnvios = function(page) {
    const guiasActivas = listaDeGuias.filter(g => g && String(g.estado || '').toUpperCase() !== 'ELIMINADO'); 
    const totalPages = Math.ceil(guiasActivas.length / itemsPerPageMisEnvios);
    if (page < 1 || page > totalPages) return; currentPageMisEnvios = page; renderTablaMisEnvios();
};

window.cambiarPaginaHistorico = function(page) { currentPageHistorico = page; renderTablaHistorico(); };

window.editarGuia = function(id) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(id)); 
    if(!guia) return;

    const isOwner = userSession && String(guia.user_id) === String(userSession.user.id);
    const isAdmin = perfilUsuario && String(perfilUsuario.rol) === 'Admin';
    if(!isOwner && !isAdmin) { alert('🔒 Acción denegada: Solo el creador de la guía o el administrador general pueden editarla.'); return; }
    if(String(guia.estado || '').toLowerCase() === 'completado') { alert('🔒 Acción denegada: Esta guía ya ha sido completada y no admite modificaciones.'); return; }

    document.getElementById('editando_id').value = guia.id;
    document.getElementById('numero_guia').value = guia.numero_guia || '';
    
    ensureOptionExists('destino', guia.empresa_nombre); ensureOptionExists('direccion', guia.direccion);
    ensureOptionExists('transporte', guia.transporte); ensureOptionExists('tipo_empaque', guia.tipo_empaque);
    ensureOptionExists('origen', guia.sucursal); ensureOptionExists('tipo_transporte', guia.tipo_transporte);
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

    entregasArray = guia.numero_entrega ? String(guia.numero_entrega).split(',').map(s => s.trim()).filter(s => s) : [];
    traspasosArray = guia.numero_traspaso ? String(guia.numero_traspaso).split(',').map(s => s.trim()).filter(s => s) : [];
    renderTags('entrega'); renderTags('traspaso');
    
    const aE = document.getElementById('alerta_pdf_entrega'); if(aE) aE.style.display = 'none';
    const aT = document.getElementById('alerta_pdf_traspaso'); if(aT) aT.style.display = 'none';

    aplicarReglasTransporte();
    if(window.ejecutarCalculo) window.ejecutarCalculo();

    document.getElementById('titulo-form-registro').innerText = 'Editar Guía N° ' + (guia.numero_guia || '');
    document.getElementById('btn-guardar-guia').innerText = 'Actualizar Guía';
    
    switchView('view-registro-guia');
};

window.eliminarGuia = async function(id) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(id)); 
    if(!guia) return;
    const isOwner = userSession && String(guia.user_id) === String(userSession.user.id);
    const isAdmin = perfilUsuario && String(perfilUsuario.rol) === 'Admin';
    if(!isOwner && !isAdmin) { alert('🔒 Acción denegada: Solo el creador de la guía o el administrador general pueden eliminarla.'); return; }
    if(String(guia.estado || '').toLowerCase() === 'completado') { alert('🔒 Acción denegada: No se puede eliminar una guía que ya está completada.'); return; }
    if(!confirm('¿Estás SEGURO de eliminar este registro? (Quedará en el Histórico para trazabilidad)')) return;
    try {
        const { error } = await supabaseClient.from('guias').update({ estado: 'Eliminado', modificado_por: userSession.user.email, fecha_modificacion: new Date().toISOString() }).eq('id', id);
        if(error) throw error; 
    } catch(err) { alert('Error: ' + err.message); }
};

window.marcarCompletado = async function(id) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(id)); 
    if(!guia) return;
    if(String(guia.estado || '').toLowerCase() === 'completado') { alert('🔒 Acción denegada: La guía ya está completada.'); return; }
    let textoObservacion = prompt("¿Deseas registrar alguna observación al recibir la guía? (Ej: 'Cajas rotas', 'Faltó mercancía').\n\nDeja el espacio en blanco y presiona Aceptar si todo llegó perfecto.\nPresiona Cancelar para abortar.", guia.observaciones || "");
    if (textoObservacion === null) return; 
    let obsFinal = guia.observaciones || '';
    if (textoObservacion.trim() !== '') { if (obsFinal !== '' && obsFinal !== textoObservacion) { obsFinal = obsFinal + " | Recepción: " + textoObservacion; } else { obsFinal = textoObservacion; } }
    try {
        const { error } = await supabaseClient.from('guias').update({ estado: 'Completado', observaciones: obsFinal, modificado_por: userSession.user.email, fecha_modificacion: new Date().toISOString() }).eq('id', id);
        if(error) throw error;
    } catch(err) { alert('Error: ' + err.message); }
};

window.mostrarDetalle = function(idGuia) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(idGuia)); 
    if(!guia) return;
    
    const setText = (id, text) => { const el = document.getElementById(id); if(el) el.innerText = text; };
    const setHTML = (id, html) => { const el = document.getElementById(id); if(el) el.innerHTML = html; };
    
    const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
    
    setText('det-titulo', `Guía N° ${numGuia}`);
    setText('det-destinatario', guia.empresa_nombre || '-'); 
    setText('det-fecha', new Date(guia.fecha_registro).toLocaleString());
    setText('det-sucursal', guia.sucursal || '-'); 
    setHTML('det-estado', String(guia.estado || '').toUpperCase() === 'COMPLETADO' ? '<span class="badge badge-success">Completado</span>' : (String(guia.estado || '').toUpperCase() === 'ELIMINADO' ? '<span class="badge badge-danger">Eliminado</span>' : '<span class="badge badge-warning badge-live">En Camino</span>'));
    setText('det-transporte', guia.transporte || '-'); 
    setText('det-tipo-transporte', guia.tipo_transporte || '-'); 
    setText('det-tipo-envio', guia.tipo_envio || '-'); 
    setText('det-telefono', guia.telefono || '-'); 
    setText('det-direccion', guia.direccion || '-'); 
    setText('det-tipo-empaque', guia.tipo_empaque || '-'); 
    setText('det-cantidad', guia.cantidad || '-'); 
    setText('det-costo-total', guia.costo_total ? `${guia.costo_total} Bs` : '-'); 
    setText('det-observaciones', guia.observaciones || '-'); 
    setText('det-attn', guia.attn || '-'); 
    setText('det-descripcion', guia.descripcion_contenido || '-');

    const elMsgEntrega = document.getElementById('msg-pdf-entrega');
    if(elMsgEntrega) {
        if(guia.cant_entregas_pdf > 0) {
            elMsgEntrega.innerText = `Revisar ${guia.cant_entregas_pdf} Contenedores`;
            elMsgEntrega.style.display = 'block';
        } else { elMsgEntrega.style.display = 'none'; }
    }
    setText('det-entrega', guia.numero_entrega || '-');

    const elMsgTraspaso = document.getElementById('msg-pdf-traspaso');
    if(elMsgTraspaso) {
        if(guia.cant_traspasos_pdf > 0) {
            elMsgTraspaso.innerText = `Revisar ${guia.cant_traspasos_pdf} Traspasos`;
            elMsgTraspaso.style.display = 'block';
        } else { elMsgTraspaso.style.display = 'none'; }
    }
    setText('det-traspaso', guia.numero_traspaso || '-');

    const btnContainerEntrega = document.getElementById('btn-descargar-pdf-entrega-container');
    if(btnContainerEntrega) btnContainerEntrega.innerHTML = guia.pdf_entrega ? `<a href="${guia.pdf_entrega}" target="_blank" class="btn btn-primary btn-sm">📥 Descargar PDF Entrega</a>` : '';
    
    const btnContainerTraspaso = document.getElementById('btn-descargar-pdf-traspaso-container');
    if(btnContainerTraspaso) btnContainerTraspaso.innerHTML = guia.pdf_traspaso ? `<a href="${guia.pdf_traspaso}" target="_blank" class="btn btn-primary btn-sm">📥 Descargar PDF Traspaso</a>` : '';

    const fechaCreacion = guia.fecha_registro ? new Date(guia.fecha_registro).toLocaleString() : '';
    setText('det-creado-por', fechaCreacion ? `${guia.creado_por || 'Sistema'} (${fechaCreacion})` : '-');
    
    const rowModificado = document.getElementById('row-modificado-por');
    if(rowModificado) {
        if (guia.modificado_por) { setText('det-modificado-por', `${guia.modificado_por} (${new Date(guia.fecha_modificacion).toLocaleString()})`); rowModificado.style.display = ''; } 
        else { rowModificado.style.display = 'none'; }
    }

    let waPhone = String(guia.telefono || '').replace(/\D/g, ''); if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    
    const detQr = document.getElementById('det-qr');
    if(detQr) detQr.src = waPhone.length > 0 ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent('https://wa.me/' + waPhone)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinTelefono';
    
    const detQrMaps = document.getElementById('det-qr-maps');
    if(detQrMaps) detQrMaps.src = (guia.link_google_maps && String(guia.link_google_maps).trim() !== '') ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(guia.link_google_maps)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SinUbicacion';
    
    switchView('view-detalle-guia');
};

window.imprimirGuia = async function(idGuia) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(idGuia)); 
    if (!guia) return;
    
    ajustarFormatoImpresion(); 
    
    const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
    const originalTitle = document.title; 
    document.title = `Guia_Envio_${numGuia}`;
    
    const template = generarTemplateTicket(guia);
    
    const t1 = document.getElementById('ticket-1'); if(t1) t1.innerHTML = template;
    const t2 = document.getElementById('ticket-2'); if(t2) t2.innerHTML = template;
    const t3 = document.getElementById('ticket-3'); if(t3) t3.innerHTML = template;
    
    const pSec = document.getElementById('print-section');
    if(pSec) {
        await esperarImagenes(pSec);
        setTimeout(() => { window.print(); document.title = originalTitle; }, 800);
    }
};

function ensureOptionExists(selectId, value) {
    if(!value) return; const select = document.getElementById(selectId); if(!select) return;
    let exists = false; for(let i=0; i<select.options.length; i++) { if(select.options[i].value === value) exists = true; }
    if(!exists) { const opt = document.createElement('option'); opt.value = value; opt.text = value; select.add(opt, select.options[select.options.length - 1]); }
    select.value = value;
}

function initCalculadoraTarifas() {
    const transporteSelect = document.getElementById('transporte');
    const triggers = document.querySelectorAll('.calc-trigger');

    window.ejecutarCalculo = () => {
        if(!transporteSelect) return;
        const transporte = String(transporteSelect.value).toLowerCase();
        const inputCant = document.getElementById('cantidad');
        const inputPesoKg = document.getElementById('peso_kg');
        const inputPesoVol = document.getElementById('peso_volumetrico');
        const inputAdi = document.getElementById('precio_adicional');
        
        const cant = inputCant ? (parseFloat(inputCant.value) || 0) : 0;
        const pesoKg = inputPesoKg ? (parseFloat(inputPesoKg.value) || 0) : 0;
        const pesoVol = inputPesoVol ? (parseFloat(inputPesoVol.value) || 0) : 0;
        const adicional = inputAdi ? (parseFloat(inputAdi.value) || 0) : 0;
        const containerPesos = document.getElementById('container-pesos');
        
        let total = 0; let pesoAUsar = Math.max(pesoKg, pesoVol); 

        if (transporte.includes('thunup') || transporte.includes('kolla')) {
            if(containerPesos) containerPesos.style.display = 'none'; total = (cant * 55);
        } else if (transporte.includes('bc')) {
            if(containerPesos) containerPesos.style.display = 'grid';
            if (pesoAUsar > 0) { total = 120; if (pesoAUsar > 1) total += (pesoAUsar - 1) * 25; }
        } else if (transporte.includes('moxbor') || transporte.includes('osyuaa')) {
            if(containerPesos) containerPesos.style.display = 'grid';
            if (pesoAUsar > 0) { total = 90; if (pesoAUsar > 1) total += (pesoAUsar - 1) * 15; }
        } else { 
            if(containerPesos) containerPesos.style.display = 'grid'; 
        }

        total += adicional; 
        const elCosto = document.getElementById('costo_total');
        if(elCosto) elCosto.value = total.toFixed(2);
    };

    if(transporteSelect) transporteSelect.addEventListener('change', window.ejecutarCalculo);
    triggers.forEach(input => input.addEventListener('input', window.ejecutarCalculo));
}

function initTagsInteractivos() {
    const btnEntrega = document.getElementById('btn_add_entrega'); const inputEntrega = document.getElementById('input_entrega');
    const btnTraspaso = document.getElementById('btn_add_traspaso'); const inputTraspaso = document.getElementById('input_traspaso');
    if (btnEntrega && inputEntrega) { btnEntrega.addEventListener('click', () => addTag('entrega')); inputEntrega.addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag('entrega'); } }); }
    if (btnTraspaso && inputTraspaso) { btnTraspaso.addEventListener('click', () => addTag('traspaso')); inputTraspaso.addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag('traspaso'); } }); }
}

function addTag(type) {
    if (type === 'entrega') {
        const input = document.getElementById('input_entrega');
        if(!input) return;
        const val = input.value.trim();
        if (val) { entregasArray.push(val); input.value = ''; renderTags('entrega'); }
    } else {
        const input = document.getElementById('input_traspaso');
        if(!input) return;
        const val = input.value.trim();
        if (val) { traspasosArray.push(val); input.value = ''; renderTags('traspaso'); }
    }
}

function renderTags(type) {
    let array = type === 'entrega' ? entregasArray : traspasosArray;
    let container = document.getElementById(type === 'entrega' ? 'list_entregas' : 'list_traspasos');
    let hiddenInput = document.getElementById(type === 'entrega' ? 'numero_entrega' : 'numero_traspaso');
    if(!container || !hiddenInput) return;
    
    container.innerHTML = ''; 
    array.forEach((item, index) => {
        const div = document.createElement('div'); div.className = 'tag-item';
        div.innerHTML = `<span>${item}</span><button type="button" class="btn-remove-tag" onclick="window.removeTag('${type}', ${index})">✕</button>`;
        container.appendChild(div);
    });
    hiddenInput.value = array.join(', ');
}

function initListasDesplegables() {
    const destinoSelect = document.getElementById('destino'); const direccionSelect = document.getElementById('direccion');
    const linkInput = document.getElementById('link_google_maps'); const transporteSelect = document.getElementById('transporte');
    const empaqueSelect = document.getElementById('tipo_empaque'); const origenSelect = document.getElementById('origen');
    const tipoTransporteSelect = document.getElementById('tipo_transporte'); const tipoEnvioSelect = document.getElementById('tipo_envio');

    if (destinoSelect && direccionSelect) {
        destinoSelect.addEventListener('change', (e) => {
            if (e.target.value === 'Agregar Destino') {
                const nuevo = prompt("Ingrese el nuevo destino:");
                if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo; opt.text = nuevo; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; }
            }
            const val = e.target.value; direccionSelect.innerHTML = '<option value="">Seleccione una dirección</option>'; 
            if(linkInput) linkInput.value = ''; 
            
            if (val === 'La Paz') { direccionSelect.innerHTML += '<option value="Calle 27 Cota Cota, Zona Sur">Calle 27 Cota Cota, Zona Sur</option><option value="Av. Ballivián C/N°16 Suc. Autofarmacia">Av. Ballivián C/N°16 Suc. Autofarmacia</option>'; } 
            else if (val === 'Santa Cruz') { direccionSelect.innerHTML += '<option value="Parque Industrial Latinoamericano U.V. 107, M19">Parque Industrial Latinoamericano U.V. 107, M19</option><option value="Av. banzer 4to y 5to anillo, Suc. Cristo Redentor">Av. banzer 4to y 5to anillo, Suc. Cristo Redentor</option>'; }
            direccionSelect.innerHTML += '<option value="Agregar Dirección">Agregar Dirección...</option>';
        });
        direccionSelect.addEventListener('change', (e) => {
            const val = e.target.value;
            if(!linkInput) return;
            if (val === 'Calle 27 Cota Cota, Zona Sur') linkInput.value = 'https://maps.app.goo.gl/58Wa1YXmUwqtSqym6';
            else if (val === 'Av. Ballivián C/N°16 Suc. Autofarmacia') linkInput.value = 'https://maps.app.goo.gl/AysYnedA4Eas9iHH6';
            else if (val === 'Parque Industrial Latinoamericano U.V. 107, M19') linkInput.value = 'https://maps.app.goo.gl/xVKgoSjXbgRk1t7E8';
            else if (val === 'Av. banzer 4to y 5to anillo, Suc. Cristo Redentor') linkInput.value = 'https://maps.app.goo.gl/a8chzDH3MK9BHKpS9';
            else if (val === 'Agregar Dirección') { const nueva = prompt("Ingrese la nueva dirección:"); if (nueva) { const opt = document.createElement('option'); opt.value = nueva; opt.text = nueva; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; } linkInput.value = ''; }
        });
    }

    if (transporteSelect) {
        transporteSelect.addEventListener('change', async (e) => {
            const val = e.target.value;
            if (!val) return;
            
            const valStr = String(val).toLowerCase();
            
            if (valStr.includes('thunup') || valStr.includes('kolla')) { 
                ensureOptionExists('tipo_transporte', 'Transportadora'); 
                if(tipoTransporteSelect) tipoTransporteSelect.value = 'Transportadora'; 
                ensureOptionExists('tipo_envio', 'Terrestre'); 
                if(tipoEnvioSelect) tipoEnvioSelect.value = 'Terrestre'; 
            } 
            else if (valStr.includes('bc') || valStr.includes('moxbor') || valStr.includes('osyuaa')) { 
                ensureOptionExists('tipo_transporte', 'Courier'); 
                if(tipoTransporteSelect) tipoTransporteSelect.value = 'Courier'; 
                if(tipoEnvioSelect && !tipoEnvioSelect.value) tipoEnvioSelect.value = 'Terrestre'; 
            }
            
            if (val === 'Agregar Transporte') { 
                const nuevoT = prompt("Ingrese el nombre de la nueva empresa de transporte:"); 
                if (nuevoT) { 
                    const dominio = prompt(`Ingrese el dominio de correo para ${nuevoT} (ej: transportesrapidos.com):`);
                    if (dominio) {
                        const { error } = await supabaseClient.from('proveedores_transporte').insert([{nombre_empresa: nuevoT, dominio_autorizado: dominio}]);
                        if (!error) { await cargarTransportes(); document.getElementById('transporte').value = nuevoT; alert("Transporte agregado exitosamente al catálogo oficial."); } else { alert("Error al guardar en BD: " + error.message); e.target.value = ""; }
                    } else { e.target.value = ""; }
                } else { e.target.value = ""; } 
            }
        });
    }

    if (empaqueSelect) empaqueSelect.addEventListener('change', (e) => { if (e.target.value === 'Agregar otro') { const nuevoEmpaque = prompt("Ingrese el nuevo tipo de empaque:"); if (nuevoEmpaque) { const valorMayuscula = nuevoEmpaque.toUpperCase(); const opt = document.createElement('option'); opt.value = valorMayuscula; opt.text = valorMayuscula; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = "CAJA"; } } });
    if (origenSelect) origenSelect.addEventListener('change', (e) => { if (e.target.value === 'Agregar otro Origen') { const nuevo = prompt("Ingrese la ciudad o punto de Origen:"); if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo; opt.text = nuevo; opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = "Santa Cruz"; } } });
    if (tipoTransporteSelect) tipoTransporteSelect.addEventListener('change', (e) => { if (e.target.value === 'Agregar otro') { const nuevo = prompt("Ingrese el nuevo Tipo de Transporte:"); if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo.toUpperCase(); opt.text = nuevo.toUpperCase(); opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; } } });
    if (tipoEnvioSelect) tipoEnvioSelect.addEventListener('change', (e) => { if (e.target.value === 'Agregar otro') { const nuevo = prompt("Ingrese el nuevo Tipo de Envío:"); if (nuevo) { const opt = document.createElement('option'); opt.value = nuevo.toUpperCase(); opt.text = nuevo.toUpperCase(); opt.selected = true; e.target.add(opt, e.target.options[e.target.options.length - 1]); } else { e.target.value = ""; } } });
}

function initLecturaPDFs() {
    const fileEntrega = document.getElementById('file_pdf_entrega'); const fileTraspaso = document.getElementById('file_pdf_traspaso');
    if(fileEntrega) fileEntrega.addEventListener('change', async (e) => { const file = e.target.files[0]; const alerta = document.getElementById('alerta_pdf_entrega'); if(!file) { if(alerta) alerta.style.display = 'none'; const cantE = document.getElementById('cant_entregas_pdf'); if(cantE) cantE.value = 0; return; } if(alerta) { alerta.style.display = 'inline-block'; alerta.innerText = "Analizando filas del PDF..."; } try { const count = await contarFilasEnPDF(file); const cantE = document.getElementById('cant_entregas_pdf'); if(cantE) cantE.value = count; if(alerta) alerta.innerText = `Revisar ${count} Contenedores`; } catch (err) { if(alerta) alerta.innerText = "Archivo listo. (Error visualizando conteo)"; } });
    if(fileTraspaso) fileTraspaso.addEventListener('change', async (e) => { const file = e.target.files[0]; const alerta = document.getElementById('alerta_pdf_traspaso'); if(!file) { if(alerta) alerta.style.display = 'none'; const cantT = document.getElementById('cant_traspasos_pdf'); if(cantT) cantT.value = 0; return; } if(alerta) { alerta.style.display = 'inline-block'; alerta.innerText = "Analizando filas del PDF..."; } try { const count = await contarFilasEnPDF(file); const cantT = document.getElementById('cant_traspasos_pdf'); if(cantT) cantT.value = count; if(alerta) alerta.innerText = `Revisar ${count} Traspasos`; } catch (err) { if(alerta) alerta.innerText = "Archivo listo. (Error visualizando conteo)"; } });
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
                    const page = await pdf.getPage(i); const textContent = await page.getTextContent(); const yCoords = new Set();
                    textContent.items.forEach(item => { yCoords.add(Math.round(item.transform[5])); });
                    if (i === 1) totalRows += Math.max(0, yCoords.size - 1); else totalRows += yCoords.size;
                } resolve(totalRows);
            } catch (err) { reject(err); }
        }; reader.readAsArrayBuffer(file);
    });
}


// ==========================================
// FUNCIONES FALTANTES AÑADIDAS PARA EVITAR PANTALLA EN BLANCO
// ==========================================

async function cargarGuias() {
    try {
        const { data, error } = await supabaseClient
            .from('guias')
            .select('*')
            .order('fecha_registro', { ascending: false });

        if (error) throw error;
        listaDeGuias = data || [];
        
        renderTablaMisEnvios();
        if(window.renderTablaHistorico) window.renderTablaHistorico();

        if (!alertasDeRetrasoMostradas && listaDeGuias.length > 0) {
            verificarRetrasos(listaDeGuias);
            alertasDeRetrasoMostradas = true;
        }
    } catch (err) {
        console.error('Error al cargar las guías:', err);
        const tbody = document.getElementById('tablaMisEnviosBody');
        if (tbody) tbody.innerHTML = `<tr><td colspan="8" style="color:var(--btn-cancel); font-weight:bold; text-align:center; padding: 20px;">Error al cargar los datos: ${err.message}</td></tr>`;
    }
}

window.renderTablaHistorico = function() {
    const tbody = document.getElementById('tablaHistoricoBody');
    if(!tbody) return;
    tbody.innerHTML = '';
    
    const guiasHistorico = listaDeGuias;
    if (guiasHistorico.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 20px;">No hay registros en el histórico.</td></tr>';
        return;
    }
    
    const start = (currentPageHistorico - 1) * itemsPerPageHistorico;
    const items = guiasHistorico.slice(start, start + itemsPerPageHistorico);
    
    items.forEach((guia, index) => {
        const tr = document.createElement('tr');
        const fecha = guia.fecha_registro ? new Date(guia.fecha_registro).toLocaleDateString() : '-';
        let estadoHTML = '<span class="badge badge-warning">En Camino</span>';
        if(String(guia.estado || '').toUpperCase() === 'COMPLETADO') estadoHTML = '<span class="badge badge-success">Completado</span>';
        if(String(guia.estado || '').toUpperCase() === 'ELIMINADO') estadoHTML = '<span class="badge badge-danger">Eliminado</span>';
        
        tr.innerHTML = `
            <td>${start + index + 1}</td>
            <td><b>${guia.numero_guia || String(guia.id || '').substring(0,8).toUpperCase()}</b></td>
            <td>${fecha}</td>
            <td>${guia.sucursal || '-'}</td>
            <td>${guia.empresa_nombre || '-'}</td>
            <td>${guia.transporte || '-'}</td>
            <td>${estadoHTML}</td>
            <td>${guia.cantidad || 1}</td>
        `;
        tbody.appendChild(tr);
    });
    
    const pag = document.getElementById('pag-historico');
    if(pag) pag.innerHTML = generarPaginacionHTML(guiasHistorico.length, currentPageHistorico, itemsPerPageHistorico, 'cambiarPaginaHistorico');
};

function generarPaginacionHTML(totalItems, currentPage, itemsPerPage, functionName) {
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    let html = '';
    for(let i=1; i<=totalPages; i++) {
        html += `<li class="${i === currentPage ? 'active' : ''}" onclick="window.${functionName}(${i})">${i}</li>`;
    }
    return html;
}

function initFiltrosYPaginacion() {
    const showMisEnvios = document.getElementById('show-mis-envios');
    if (showMisEnvios) showMisEnvios.addEventListener('change', (e) => {
        itemsPerPageMisEnvios = parseInt(e.target.value) || 10;
        currentPageMisEnvios = 1;
        renderTablaMisEnvios();
    });
    
    const showHistorico = document.getElementById('show-historico');
    if (showHistorico) showHistorico.addEventListener('change', (e) => {
        itemsPerPageHistorico = parseInt(e.target.value) || 10;
        currentPageHistorico = 1;
        if(window.renderTablaHistorico) window.renderTablaHistorico();
    });
    
    const btnFiltrarHistorico = document.getElementById('btn-filtrar-historico');
    if (btnFiltrarHistorico) btnFiltrarHistorico.addEventListener('click', () => {
        if(window.renderTablaHistorico) window.renderTablaHistorico();
    });
}

function initRegistroFormListeners() {
    const form = document.getElementById('registroGuiaForm');
    if(!form) return;
    
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-guia');
        const idEdicion = document.getElementById('editando_id').value;
        btn.innerText = 'Guardando...'; btn.disabled = true;
        
        try {
            const datos = {
                numero_guia: document.getElementById('numero_guia').value,
                empresa_nombre: document.getElementById('destino').value,
                transporte: document.getElementById('transporte').value,
                tipo_transporte: document.getElementById('tipo_transporte').value,
                tipo_envio: document.getElementById('tipo_envio').value,
                direccion: document.getElementById('direccion').value,
                link_google_maps: document.getElementById('link_google_maps').value,
                telefono: document.getElementById('telefono').value,
                attn: document.getElementById('attn').value,
                tipo_empaque: document.getElementById('tipo_empaque').value,
                cantidad: document.getElementById('cantidad').value,
                descripcion_contenido: document.getElementById('descripcion_contenido').value,
                peso_kg: document.getElementById('peso_kg').value,
                peso_volumetrico: document.getElementById('peso_volumetrico').value,
                precio_adicional: document.getElementById('precio_adicional').value,
                costo_total: document.getElementById('costo_total').value,
                sucursal: document.getElementById('origen').value,
                observaciones: document.getElementById('observaciones').value,
                numero_entrega: document.getElementById('numero_entrega').value,
                numero_traspaso: document.getElementById('numero_traspaso').value,
                cant_entregas_pdf: document.getElementById('cant_entregas_pdf').value || 0,
                cant_traspasos_pdf: document.getElementById('cant_traspasos_pdf').value || 0,
                estado: 'Activo',
                user_id: userSession ? userSession.user.id : null
            };

            if (idEdicion) {
                datos.modificado_por = userSession ? userSession.user.email : 'Sistema';
                datos.fecha_modificacion = new Date().toISOString();
                const { error } = await supabaseClient.from('guias').update(datos).eq('id', idEdicion);
                if(error) throw error;
            } else {
                datos.creado_por = userSession ? userSession.user.email : 'Sistema';
                const { error } = await supabaseClient.from('guias').insert([datos]);
                if(error) throw error;
            }
            
            alert(idEdicion ? 'Guía actualizada con éxito.' : 'Guía registrada con éxito.');
            form.reset();
            document.getElementById('editando_id').value = '';
            
            // Volver a panel inicial y refrescar
            switchView('view-mis-envios');
            const menuItems = document.querySelectorAll('#mainMenu li:not(.nav-spacer)');
            const mobileNavItems = document.querySelectorAll('.mobile-bottom-nav .nav-item:not(.fab-button)');
            menuItems.forEach(i => { if(i.getAttribute('data-target') === 'view-mis-envios') i.classList.add('active'); else i.classList.remove('active'); });
            mobileNavItems.forEach(i => { if(i.getAttribute('data-target') === 'view-mis-envios') i.classList.add('active'); else i.classList.remove('active'); });

            cargarGuias();
            
        } catch(err) {
            alert('Error al guardar: ' + err.message);
        } finally {
            btn.innerText = 'Guardar Registro Oficial'; btn.disabled = false;
        }
    });
}

function generarTemplateTicket(guia) {
    const numGuia = guia.numero_guia || String(guia.id || '').substring(0, 8).toUpperCase();
    const fecha = guia.fecha_registro ? new Date(guia.fecha_registro).toLocaleString() : '-';
    let waPhone = String(guia.telefono || '').replace(/\D/g, ''); 
    if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    const qrSrc = waPhone.length > 0 ? `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent('https://wa.me/' + waPhone)}` : '';
    
    return `
    <div class="print-ticket">
        <div class="print-header-top">
            <h3 style="margin:0; font-size:12px; font-weight:900;">FARMACIAS CHAVEZ</h3>
            <p style="margin:0;">Guía N° ${numGuia}</p>
        </div>
        <div class="print-section-header">DATOS DEL ENVÍO</div>
        <div class="print-section-body print-flex-row">
            <div>
                <p><strong>Destino:</strong> ${guia.empresa_nombre || '-'}</p>
                <p><strong>Dirección:</strong> ${guia.direccion || '-'}</p>
                <p><strong>Atención:</strong> ${guia.attn || '-'}</p>
                <p><strong>Fecha:</strong> ${fecha}</p>
            </div>
            ${qrSrc ? `<div class="print-qr-container"><img src="${qrSrc}" class="print-qr-img" /></div>` : ''}
        </div>
        <div class="print-section-header">LOGÍSTICA CEDIS</div>
        <div class="print-section-body">
            <p><strong>Origen:</strong> ${guia.sucursal || '-'}</p>
            <p><strong>Transporte:</strong> ${guia.transporte || '-'}</p>
            <p><strong>Cant. Bultos:</strong> ${guia.cantidad || '1'} ${guia.tipo_empaque || 'CAJA'}</p>
            <p><strong>Contenido:</strong> ${guia.descripcion_contenido || '-'}</p>
        </div>
        <div class="print-footer">
            <p style="margin-bottom: 25px;">FIRMA RECEPCIÓN</p>
            <p style="border-top: 1px solid #000; display: inline-block; padding-top: 2px;">${guia.empresa_nombre || 'Destinatario'}</p>
        </div>
    </div>`;
}

async function esperarImagenes(element) {
    const imgs = element.querySelectorAll('img');
    const promesas = Array.from(imgs).map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(resolve => {
            img.onload = resolve;
            img.onerror = resolve;
        });
    });
    return Promise.all(promesas);
}


// MÓDULO 1: OBTENER DATOS (BLINDADO)
function renderTablaMisEnvios() {
    try {
        const tbody = document.getElementById('tablaMisEnviosBody'); 
        if(!tbody) return;
        
        tbody.innerHTML = '';
        
        if (!Array.isArray(listaDeGuias)) listaDeGuias = [];
        const guiasActivas = listaDeGuias.filter(g => g && String(g.estado || '').toUpperCase() !== 'ELIMINADO');
        
        if (guiasActivas.length === 0) { 
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 25px; font-weight:bold;">No hay guías activas para mostrar.</td></tr>'; 
            const pag = document.getElementById('pag-mis-envios');
            if(pag) pag.innerHTML = ''; 
            return; 
        }
        
        const start = (currentPageMisEnvios - 1) * itemsPerPageMisEnvios; 
        const itemsAMostrar = guiasActivas.slice(start, start + itemsPerPageMisEnvios);

        itemsAMostrar.forEach((guia) => {
            if(!guia) return;
            
            // LÓGICA DE BLINDAJE EXTREMO
            let numGuia = String(guia.id || '').substring(0, 8).toUpperCase();
            if (guia.numero_guia !== null && guia.numero_guia !== undefined && String(guia.numero_guia).trim() !== '') {
                numGuia = String(guia.numero_guia);
            }
            
            const estadoGuia = String(guia.estado || '').toLowerCase(); 
            const isCompletado = estadoGuia === 'completado';
            
            // BLINDAJE DE ROLES (Por si el perfil está vacío)
            let canEdit = false;
            if(userSession && String(guia.user_id) === String(userSession.user.id)) canEdit = true;
            if(perfilUsuario && String(perfilUsuario.rol) === 'Admin') canEdit = true;
            
            let badgeEnvio = isCompletado ? '<span class="badge badge-success">Completado</span>' : '<span class="badge badge-warning badge-live">En Camino</span>';
            
            // LA MAGIA ESTÁ AQUÍ (href="javascript:void(0)" previene TODOS los saltos de página y choques)
            let opcionesDesplegables = `<a href="javascript:void(0)" onclick="window.mostrarDetalle('${guia.id}')">👁 Ver Detalle</a>`;
            
            if (isCompletado) { 
                opcionesDesplegables += `<span style="padding: 8px 15px; color: #999; font-size: 12px; display: flex; align-items: center; gap: 8px; cursor: not-allowed; background: #f8f9fa;">🔒 Completado / Bloqueado</span>`; 
            } else if (!canEdit) { 
                opcionesDesplegables += `<a href="javascript:void(0)" onclick="window.marcarCompletado('${guia.id}')">✅ Recibir y Completar</a>`; 
            } else { 
                opcionesDesplegables += `<a href="javascript:void(0)" onclick="window.editarGuia('${guia.id}')">✏️ Editar</a>
                                         <a href="javascript:void(0)" onclick="window.eliminarGuia('${guia.id}')">🗑️ Eliminar</a>
                                         <a href="javascript:void(0)" onclick="window.marcarCompletado('${guia.id}')">✅ Marcar Completado</a>`; 
            }

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><b>${numGuia}</b></td><td>${guia.sucursal || '-'}</td><td><b>${guia.empresa_nombre || '-'}</b></td>
                <td>${guia.transporte || '-'}</td><td><span style="font-size:12px; color:var(--text-muted); font-weight:700;">${guia.descripcion_contenido || 'S/D'}</span></td>
                <td>${new Date(guia.fecha_registro).toLocaleDateString()}</td><td>${badgeEnvio}</td>
                <td style="white-space: nowrap;">
                    <div class="btn-group dropdown" style="margin-right: 8px;">
                        <button class="btn btn-info btn-sm" onclick="window.mostrarDetalle('${guia.id}')" title="Ver Detalle">👁</button>
                        <button class="btn btn-info btn-sm" onclick="window.toggleDropdown(event)">▼</button>
                        <div class="dropdown-menu">${opcionesDesplegables}</div>
                    </div>
                    <div class="btn-group dropdown">
                        <button class="btn btn-danger btn-sm" onclick="window.imprimirGuia('${guia.id}')" title="Imprimir Ticket">📄</button>
                        <button class="btn btn-danger btn-sm" onclick="window.toggleDropdown(event)">▼</button>
                        <div class="dropdown-menu" style="right: 0; left: auto; min-width: 160px;">
                            <a href="javascript:void(0)" onclick="window.imprimirGuia('${guia.id}')">🖨️ Imprimir Documento</a>
                        </div>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });

        const pag = document.getElementById('pag-mis-envios');
        if(pag) pag.innerHTML = generarPaginacionHTML(guiasActivas.length, currentPageMisEnvios, itemsPerPageMisEnvios, 'cambiarPaginaMisEnvios');
        
    } catch (err) {
        console.error("Error al renderizar la tabla Mis Envíos:", err);
        const tbody = document.getElementById('tablaMisEnviosBody'); 
        if(tbody) tbody.innerHTML = `<tr><td colspan="8" style="color:red; text-align:center;">Error interno al mostrar datos: ${err.message}</td></tr>`;
    }
}

// DASHBOARD LÓGICA
(function() {
    let chartAnilloInstance = null; let chartTransporteInstance = null; let datosDashboardCrudos = [];
    window.marcarTodosFiltro = function(listId, check) { const el = document.getElementById(listId); if(!el) return; el.querySelectorAll('input[type="checkbox"]').forEach(chk => { if (chk.parentElement.style.display !== 'none') chk.checked = check; }); window.procesarDashboard(); };
    function inicializarFiltrosCortina() { ['wrap-mes', 'wrap-transporte', 'wrap-tipo-envio', 'wrap-destino'].forEach(id => { const wrap = document.getElementById(id); if(!wrap) return; const header = wrap.querySelector('.custom-select-header'); const body = wrap.querySelector('.custom-select-body'); const search = wrap.querySelector('.custom-select-search'); const list = wrap.querySelector('.custom-select-list'); header.addEventListener('click', (e) => { e.stopPropagation(); document.querySelectorAll('.custom-select-body').forEach(b => { if(b !== body) b.classList.remove('show'); }); body.classList.toggle('show'); if(body.classList.contains('show')) search.focus(); }); search.addEventListener('input', (e) => { const term = e.target.value.toLowerCase(); list.querySelectorAll('.custom-select-item').forEach(item => { item.style.display = item.querySelector('label').innerText.toLowerCase().includes(term) ? 'flex' : 'none'; }); }); body.addEventListener('click', (e) => e.stopPropagation()); }); document.addEventListener('click', () => document.querySelectorAll('.custom-select-body').forEach(b => b.classList.remove('show'))); }
    function popularListaCortina(listId, arrayDatos) { const list = document.getElementById(listId); if(!list) return; list.innerHTML = ''; arrayDatos.forEach(val => { const div = document.createElement('div'); div.className = 'custom-select-item'; div.innerHTML = `<input type="checkbox" value="${val}" id="chk-${listId}-${val}" onchange="window.procesarDashboard()"><label for="chk-${listId}-${val}">${val.toUpperCase()}</label>`; list.appendChild(div); }); }
    function obtenerValoresMarcados(listId) { const el = document.getElementById(listId); if(!el) return []; return Array.from(el.querySelectorAll('input[type="checkbox"]:checked')).map(chk => chk.value); }

    window.cargarDatosDashboard = async function() {
        try {
            const { data, error } = await supabaseClient.from('guias').select('*'); if (error) throw error;
            datosDashboardCrudos = (data || []).filter(g => (g.estado || '').toLowerCase() !== 'eliminado');
            popularListaCortina('list-mes', [...new Set(datosDashboardCrudos.map(d => d.fecha_registro ? new Date(d.fecha_registro).toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : "Desconocido"))]);
            popularListaCortina('list-transporte', [...new Set(datosDashboardCrudos.map(d => d.transporte).filter(Boolean))]);
            popularListaCortina('list-destino', [...new Set(datosDashboardCrudos.map(d => d.empresa_nombre).filter(Boolean))]); 
            popularListaCortina('list-tipo-envio', [...new Set(datosDashboardCrudos.map(d => d.tipo_envio).filter(Boolean))]);
            window.procesarDashboard();
        } catch (err) {}
    };

    window.procesarDashboard = function() {
        const mesesSelec = obtenerValoresMarcados('list-mes'); const transSelec = obtenerValoresMarcados('list-transporte'); const destSelec = obtenerValoresMarcados('list-destino'); const tipoEnvioSelec = obtenerValoresMarcados('list-tipo-envio');
        let datosFiltrados = datosDashboardCrudos.filter(d => {
            let mesFila = d.fecha_registro ? new Date(d.fecha_registro).toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : "Desconocido";
            return (mesesSelec.length === 0 || mesesSelec.includes(mesFila)) && (transSelec.length === 0 || transSelec.includes(d.transporte)) && (destSelec.length === 0 || destSelec.includes(d.empresa_nombre)) && (tipoEnvioSelec.length === 0 || tipoEnvioSelec.includes(d.tipo_envio));
        });
        let completados = datosFiltrados.filter(d => d.estado && d.estado.toUpperCase() === 'COMPLETADO').length; let enCamino = datosFiltrados.length - completados; 
        const eTotal = document.getElementById('kpi-totales'); if(eTotal) eTotal.innerText = datosFiltrados.length; 
        const eComp = document.getElementById('kpi-completados'); if(eComp) eComp.innerText = completados; 
        const eCam = document.getElementById('kpi-encamino'); if(eCam) eCam.innerText = enCamino; 
        const eCost = document.getElementById('kpi-costo'); if(eCost) eCost.innerText = datosFiltrados.reduce((sum, d) => sum + (parseFloat(d.costo_total) || 0), 0).toLocaleString('es-BO', { minimumFractionDigits: 2 });
        dibujarGraficoAnillo(completados, enCamino); dibujarGraficoTransporte(datosFiltrados); 
    };

    function dibujarGraficoAnillo(completados, enCamino) {
        if (chartAnilloInstance) chartAnilloInstance.destroy(); 
        const canvas = document.getElementById('chartAnillo');
        if(canvas) chartAnilloInstance = new Chart(canvas.getContext('2d'), { type: 'doughnut', data: { labels: ['Completados', 'En Camino'], datasets: [{ data: [completados, enCamino], backgroundColor: ['#1CBCEC', '#2A3439'], borderWidth: 0 }] }, options: { responsive: true, maintainAspectRatio: false, cutout: '65%', plugins: { legend: { position: 'bottom', labels: { color: '#FFFFFF' } } } } });
    }
    function dibujarGraficoTransporte(datos) {
        if (chartTransporteInstance) chartTransporteInstance.destroy();
        let conteoTrans = {}; datos.forEach(d => { let t = d.transporte || 'Sin Asignar'; conteoTrans[t] = (conteoTrans[t] || 0) + 1; });
        let labelsOrdenados = Object.keys(conteoTrans).sort((a,b) => conteoTrans[b] - conteoTrans[a]);
        const canvas = document.getElementById('chartTransporte');
        if(canvas) chartTransporteInstance = new Chart(canvas.getContext('2d'), { type: 'bar', data: { labels: labelsOrdenados, datasets: [{ label: 'Envíos', data: labelsOrdenados.map(k => conteoTrans[k]), backgroundColor: '#1CBCEC', borderRadius: 6 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { color: '#FFF' } }, x: { ticks: { color: '#FFF' } } } } });
    }
    document.addEventListener('DOMContentLoaded', () => { inicializarFiltrosCortina(); document.querySelectorAll('.nav-menu li').forEach(li => li.addEventListener('click', () => { if(li.dataset.target === 'view-dashboard') window.cargarDatosDashboard(); })); });
})();
