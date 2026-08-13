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
    
    const emailCompleto = String(userSession.user.email).toLowerCase().trim();
    const emailParts = emailCompleto.split('@');
    if (emailParts.length < 2) return;
    
    const dominioUsuario = emailParts[1];

    // 1. Buscador tolerante a errores (si guardaron el correo entero en lugar del dominio en BD)
    const empresaAsignada = transportesActivos.find(t => {
        if(!t.dominio_autorizado) return false;
        const domBD = String(t.dominio_autorizado).toLowerCase().trim();
        return domBD === dominioUsuario || domBD.includes(dominioUsuario) || emailCompleto.includes(domBD);
    });

    // 2. Respaldo "Fuerte" en Código
    let nombreFinal = null;
    if (empresaAsignada) {
        nombreFinal = empresaAsignada.nombre_empresa;
    } else {
        if (dominioUsuario.includes('thunup')) nombreFinal = 'Thunuppa Xpress';
        else if (dominioUsuario.includes('kolla')) nombreFinal = 'Kolla Plus';
        else if (dominioUsuario.includes('bcplus') || dominioUsuario.includes('bc-plus') || dominioUsuario === 'bc.com') nombreFinal = 'BC plus';
        else if (dominioUsuario.includes('osyuaa') || dominioUsuario.includes('moxbor')) nombreFinal = 'Moxbor (Osyuaa)';
    }

    // 3. Aplicar Restricción Visual (Sin usar Disabled para evitar el bloqueo del navegador)
    if (nombreFinal && (!perfilUsuario || (perfilUsuario.rol !== 'Admin' && perfilUsuario.rol !== 'Farmacia'))) {
        ensureOptionExists('transporte', nombreFinal);
        selectTransporte.value = nombreFinal;
        selectTransporte.dispatchEvent(new Event('change'));
        
        selectTransporte.style.pointerEvents = 'none';
        selectTransporte.style.backgroundColor = '#EAECEF';
        selectTransporte.style.opacity = '0.8';
    } 
    else {
        selectTransporte.style.pointerEvents = 'auto';
        selectTransporte.style.backgroundColor = '#FAFBFC';
        selectTransporte.style.opacity = '1';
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
            if (userSession && String(nuevaGuia.user_id) !== String(userSession.user.id)) {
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

window.toggleDropdown = function(e) {
    e.preventDefault(); e.stopPropagation();
    const btn = e.currentTarget; const menu = btn.nextElementSibling;
    document.querySelectorAll('.dropdown-menu').forEach(m => { if (m !== menu) { m.classList.remove('show'); m.classList.remove('dropup'); } });
    if (!menu.classList.contains('show')) {
        menu.classList.add('show');
        const tr = btn.closest('tr');
        if (tr) {
            const rows = Array.from(tr.parentElement.children);
            if (rows.indexOf(tr) === rows.length - 1 && rows.length > 1) menu.classList.add('dropup');
            else menu.classList.remove('dropup');
        }
    } else { menu.classList.remove('show'); menu.classList.remove('dropup'); }
};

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

window.removeTag = function(type, index) {
    if (type === 'entrega') { entregasArray.splice(index, 1); renderTags('entrega'); }
    else { traspasosArray.splice(index, 1); renderTags('traspaso'); }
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
// MÓDULO 1: OBTENER DATOS (FILTROS BLINDADOS)
// ==========================================
async function cargarGuias() {
    try {
        const { data, error } = await supabaseClient.from('guias').select('*').order('fecha_registro', { ascending: false });
        if (error) throw error;
        listaDeGuias = data || []; 
    } catch (error) { 
        console.error('Error al cargar:', error); 
        listaDeGuias = [];
    } finally {
        renderTablaMisEnvios();
        renderTablaHistorico();
        if (!alertasDeRetrasoMostradas && listaDeGuias.length > 0) {
            verificarRetrasos(listaDeGuias);
            alertasDeRetrasoMostradas = true; 
        }
    }
}

function initFiltrosYPaginacion() {
    const sMisEnvios = document.getElementById('show-mis-envios');
    if(sMisEnvios) sMisEnvios.addEventListener('change', (e) => { itemsPerPageMisEnvios = parseInt(e.target.value); currentPageMisEnvios = 1; renderTablaMisEnvios(); });
    
    const sHist = document.getElementById('show-historico');
    if(sHist) sHist.addEventListener('change', (e) => { itemsPerPageHistorico = parseInt(e.target.value); currentPageHistorico = 1; renderTablaHistorico(); });
    
    const bFilt = document.getElementById('btn-filtrar-historico');
    if(bFilt) bFilt.addEventListener('click', () => { currentPageHistorico = 1; renderTablaHistorico(); });
    
    const bExp = document.getElementById('btn-exportar-excel');
    if(bExp) bExp.addEventListener('click', exportarExcel);

    const filterIds = ['f-envios-guia', 'f-envios-origen', 'f-envios-destino', 'f-envios-transporte', 'f-envios-contenido', 'f-envios-fecha', 'f-envios-estado'];
    filterIds.forEach(id => {
        const el = document.getElementById(id);
        if(el) {
            el.addEventListener('input', () => {
                currentPageMisEnvios = 1;
                renderTablaMisEnvios();
            });
        }
    });
}

window.limpiarFiltrosEnvios = function() {
    const fIds = ['f-envios-guia', 'f-envios-origen', 'f-envios-destino', 'f-envios-transporte', 'f-envios-contenido', 'f-envios-fecha', 'f-envios-estado'];
    fIds.forEach(id => {
        const el = document.getElementById(id);
        if(el) el.value = '';
    });
    currentPageMisEnvios = 1;
    renderTablaMisEnvios();
};

function generarPaginacionHTML(totalItems, currentPage, itemsPerPage, callbackName) {
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    if (totalPages <= 1) return '';
    let html = `<li onclick="window.${callbackName}(${currentPage - 1})" class="${currentPage === 1 ? 'disabled' : ''}">«</li>`;
    for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || (i >= currentPage - 2 && i <= currentPage + 2)) {
            html += `<li onclick="window.${callbackName}(${i})" class="${currentPage === i ? 'active' : ''}">${i}</li>`;
        } else if (i === currentPage - 3 || i === currentPage + 3) {
            html += `<li class="disabled">...</li>`;
        }
    }
    html += `<li onclick="window.${callbackName}(${currentPage + 1})" class="${currentPage === totalPages ? 'disabled' : ''}">»</li>`;
    return html;
}

window.cambiarPaginaMisEnvios = function(page) {
    currentPageMisEnvios = page;
    renderTablaMisEnvios();
}

function renderTablaMisEnvios() {
    try {
        const tbody = document.getElementById('tablaMisEnviosBody');
        if(!tbody) return;
        tbody.innerHTML = '';
        
        if(!Array.isArray(listaDeGuias)) listaDeGuias = [];
        let guiasActivas = listaDeGuias.filter(g => g && String(g.estado || '').toUpperCase() !== 'ELIMINADO');

        const getValSafe = (id) => { const e = document.getElementById(id); return e ? e.value.toLowerCase() : ''; };
        
        const fGuia = getValSafe('f-envios-guia');
        const fOrigen = getValSafe('f-envios-origen');
        const fDestino = getValSafe('f-envios-destino');
        const fTransporte = getValSafe('f-envios-transporte');
        const fContenido = getValSafe('f-envios-contenido');
        const fEstado = getValSafe('f-envios-estado');
        const fFechaInput = document.getElementById('f-envios-fecha');
        const fFecha = fFechaInput ? fFechaInput.value : '';

        guiasActivas = guiasActivas.filter(guia => {
            const numGuia = String(guia.numero_guia || guia.id.substring(0, 8)).toLowerCase();
            const origen = String(guia.sucursal || '').toLowerCase();
            const destino = String(guia.empresa_nombre || '').toLowerCase();
            const transporte = String(guia.transporte || '').toLowerCase();
            const contenido = String(guia.descripcion_contenido || '').toLowerCase();
            
            // LA CORRECCIÓN DEL ESTADO ("Activo" en la BD significa "En Camino" para el usuario)
            const estadoRealBD = String(guia.estado || '').toLowerCase();
            const estadoParaFiltrar = (estadoRealBD === 'completado') ? 'completado' : 'en camino';
            
            let matchFecha = true;
            if (fFecha && guia.fecha_registro) {
                const fechaGuia = new Date(guia.fecha_registro).toISOString().split('T')[0];
                matchFecha = fechaGuia === fFecha;
            }

            return numGuia.includes(fGuia) && origen.includes(fOrigen) && destino.includes(fDestino) && transporte.includes(fTransporte) && contenido.includes(fContenido) && estadoParaFiltrar.includes(fEstado) && matchFecha;
        });

        if (guiasActivas.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 20px;">No se encontraron guías con esos filtros.</td></tr>';
            const pag = document.getElementById('pag-mis-envios'); if(pag) pag.innerHTML = '';
            return;
        }

        const start = (currentPageMisEnvios - 1) * itemsPerPageMisEnvios;
        const end = start + itemsPerPageMisEnvios;
        const itemsAMostrar = guiasActivas.slice(start, end);

        itemsAMostrar.forEach((guia) => {
            const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
            const fecha = new Date(guia.fecha_registro).toLocaleDateString();
            
            const estadoGuia = String(guia.estado || '').toLowerCase();
            const isCompletado = estadoGuia === 'completado';
            
            let canEdit = false;
            if(userSession && String(guia.user_id) === String(userSession.user.id)) canEdit = true;
            if(perfilUsuario && String(perfilUsuario.rol) === 'Admin') canEdit = true;
            
            let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
            if (isCompletado) badgeEnvio = '<span class="badge badge-success">Completado</span>';

            let opcionesDesplegables = `<a href="javascript:void(0)" onclick="window.mostrarDetalle('${guia.id}')">👁 Ver Detalle</a>`;
            
            if (isCompletado) {
                opcionesDesplegables += `<span style="padding: 8px 15px; color: #999; font-size: 12px; display: flex; align-items: center; gap: 8px; cursor: not-allowed; background: #f8f9fa;">🔒 Completado / Bloqueado</span>`;
            } else if (!canEdit) {
                opcionesDesplegables += `<a href="javascript:void(0)" onclick="window.marcarCompletado('${guia.id}')">✅ Recibir y Completar</a>`;
            } else {
                opcionesDesplegables += `
                    <a href="javascript:void(0)" onclick="window.editarGuia('${guia.id}')">✏️ Editar</a>
                    <a href="javascript:void(0)" onclick="window.eliminarGuia('${guia.id}')">🗑️ Eliminar</a>
                    <a href="javascript:void(0)" onclick="window.marcarCompletado('${guia.id}')">✅ Marcar Completado</a>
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

window.cambiarPaginaHistorico = function(page) { currentPageHistorico = page; renderTablaHistorico(); }

function filtrarHistorico() {
    if(!Array.isArray(listaDeGuias)) return [];
    let filtrados = [...listaDeGuias]; 
    const inputInicio = document.getElementById('filtro-fecha-inicio');
    const inputFin = document.getElementById('filtro-fecha-fin');
    
    if (inputInicio && inputInicio.value) { const dInicio = new Date(inputInicio.value).getTime(); filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() >= dInicio); }
    if (inputFin && inputFin.value) { const dFin = new Date(inputFin.value).getTime() + 86400000; filtrados = filtrados.filter(g => new Date(g.fecha_registro).getTime() <= dFin); }
    return filtrados;
}

function renderTablaHistorico() {
    try {
        const tbody = document.getElementById('tablaHistoricoBody');
        if(!tbody) return;
        tbody.innerHTML = '';
        const datosFiltrados = filtrarHistorico();

        if (datosFiltrados.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px;">No hay registros para este filtro.</td></tr>';
            const pag = document.getElementById('pag-historico'); if(pag) pag.innerHTML = '';
            return;
        }

        const start = (currentPageHistorico - 1) * itemsPerPageHistorico;
        const end = start + itemsPerPageHistorico;
        const itemsAMostrar = datosFiltrados.slice(start, end);

        itemsAMostrar.forEach((guia, index) => {
            const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
            const fecha = new Date(guia.fecha_registro).toLocaleString();
            
            let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
            if (String(guia.estado || '').toUpperCase() === 'COMPLETADO') badgeEnvio = '<span class="badge badge-success">Completado</span>';
            if (String(guia.estado || '').toUpperCase() === 'ELIMINADO') badgeEnvio = '<span class="badge badge-danger">Eliminado</span>';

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

        const pag = document.getElementById('pag-historico');
        if(pag) pag.innerHTML = generarPaginacionHTML(datosFiltrados.length, currentPageHistorico, itemsPerPageHistorico, 'cambiarPaginaHistorico');
    } catch(err) { console.error(err); }
}

function exportarExcel() {
    const datosFiltrados = filtrarHistorico();
    if(datosFiltrados.length === 0) return alert("No hay datos para exportar");

    const datosExcel = datosFiltrados.map((g, index) => {
        let arrE = g.numero_entrega ? String(g.numero_entrega).split(',').map(s => s.trim()).filter(s => s) : [];
        let prevE = arrE.slice(0, 3).join(', ') + (arrE.length > 3 ? '...' : '');
        let textoE = g.cant_entregas_pdf > 0 ? (prevE ? `${prevE} (Revisar ${g.cant_entregas_pdf} Contenedores)` : `Revisar ${g.cant_entregas_pdf} Contenedores`) : (prevE || 'N/A');

        let arrT = g.numero_traspaso ? String(g.numero_traspaso).split(',').map(s => s.trim()).filter(s => s) : [];
        let prevT = arrT.slice(0, 3).join(', ') + (arrT.length > 3 ? '...' : '');
        let textoT = g.cant_traspasos_pdf > 0 ? (prevT ? `${prevT} (Revisar ${g.cant_traspasos_pdf} Traspasos)` : `Revisar ${g.cant_traspasos_pdf} Traspasos`) : (prevT || 'N/A');

        return {
            "#": index + 1,
            "N° Guía": g.numero_guia || String(g.id || '').substring(0, 8).toUpperCase(),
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
    const fechaStr = ahora.getFullYear() + "-" + String(ahora.getMonth() + 1).padStart(2, '0') + "-" + String(ahora.getDate()).padStart(2, '0') + "_" + String(ahora.getHours()).padStart(2, '0') + "-" + String(ahora.getMinutes()).padStart(2, '0') + "-" + String(ahora.getSeconds()).padStart(2, '0');
                    
    XLSX.writeFile(wb, `Reporte_Historico_Guias_${fechaStr}.xlsx`);
}

window.marcarCompletado = async function(id) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(id));
    if(!guia) return;
    
    if(String(guia.estado || '').toLowerCase() === 'completado') {
        alert('🔒 Acción denegada: La guía ya está completada.');
        return;
    }

    let textoObservacion = prompt("¿Deseas registrar alguna observación al recibir la guía? (Ej: 'Cajas rotas', 'Faltó mercancía').\n\nDeja el espacio en blanco y presiona Aceptar si todo llegó perfecto.\nPresiona Cancelar para abortar.", guia.observaciones || "");
    if (textoObservacion === null) return; 

    let obsFinal = guia.observaciones || '';
    if (textoObservacion.trim() !== '') {
        if (obsFinal !== '' && obsFinal !== textoObservacion) { obsFinal = obsFinal + " | Recepción: " + textoObservacion; } else { obsFinal = textoObservacion; }
    }

    try {
        const { error } = await supabaseClient.from('guias').update({ 
            estado: 'Completado', observaciones: obsFinal, modificado_por: userSession.user.email, fecha_modificacion: new Date().toISOString() 
        }).eq('id', id);
        if(error) throw error;
    } catch(err) { alert('Error: ' + err.message); }
}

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
}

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
    
    const ae = document.getElementById('alerta_pdf_entrega'); if(ae) ae.style.display = 'none';
    const at = document.getElementById('alerta_pdf_traspaso'); if(at) at.style.display = 'none';

    aplicarReglasTransporte();
    if(window.ejecutarCalculo) window.ejecutarCalculo();

    const tiForm = document.getElementById('titulo-form-registro'); if(tiForm) tiForm.innerText = 'Editar Guía N° ' + (guia.numero_guia || '');
    const bgForm = document.getElementById('btn-guardar-guia'); if(bgForm) bgForm.innerText = 'Actualizar Guía';
    
    switchView('view-registro-guia');
}

function initRegistroFormListeners() {
    const registroForm = document.getElementById('registroGuiaForm');
    if (registroForm) registroForm.addEventListener('submit', manejarEnvioGuia);
}

async function manejarEnvioGuia(e) {
    e.preventDefault(); 
    const btnSubmit = document.getElementById('btn-guardar-guia');
    if(!btnSubmit) return;
    
    const originalText = btnSubmit.innerText; 
    const editIdInput = document.getElementById('editando_id');
    const editandoId = editIdInput ? editIdInput.value : '';
    
    btnSubmit.innerText = 'Subiendo Archivos y Guardando...'; btnSubmit.disabled = true;

    try {
        const inputPdfE = document.getElementById('file_pdf_entrega');
        const fileEntrega = inputPdfE ? inputPdfE.files[0] : null; 
        
        const inputPdfT = document.getElementById('file_pdf_traspaso');
        const fileTraspaso = inputPdfT ? inputPdfT.files[0] : null;
        
        let urlPdfEntrega = null; let urlPdfTraspaso = null;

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

        ['entrega', 'traspaso'].forEach(t => { const inp = document.getElementById('input_' + t); if (inp && inp.value.trim() !== '') { addTag(t); } });

        const getVal = (id) => document.getElementById(id) ? document.getElementById(id).value : '';
        const getFloat = (id) => document.getElementById(id) ? (parseFloat(document.getElementById(id).value) || 0) : 0;
        const getInt = (id) => document.getElementById(id) ? (parseInt(document.getElementById(id).value) || 0) : 0;

        const datosGuia = {
            empresa_nombre: getVal('destino'), direccion: getVal('direccion'), link_google_maps: getVal('link_google_maps'), sucursal: getVal('origen'), transporte: getVal('transporte'), tipo_transporte: getVal('tipo_transporte'), tipo_envio: getVal('tipo_envio'), telefono: getVal('telefono'), attn: getVal('attn'), tipo_empaque: getVal('tipo_empaque'), cantidad: getInt('cantidad'), descripcion_contenido: getVal('descripcion_contenido'), observaciones: getVal('observaciones'), numero_guia: getVal('numero_guia'), numero_entrega: getVal('numero_entrega'), numero_traspaso: getVal('numero_traspaso'), cant_entregas_pdf: getInt('cant_entregas_pdf'), cant_traspasos_pdf: getInt('cant_traspasos_pdf'), peso_kg: getFloat('peso_kg'), peso_volumetrico: getFloat('peso_volumetrico'), precio_adicional: getFloat('precio_adicional'), costo_total: getFloat('costo_total'), user_id: userSession.user.id
        };

        if (urlPdfEntrega) datosGuia.pdf_entrega = urlPdfEntrega; if (urlPdfTraspaso) datosGuia.pdf_traspaso = urlPdfTraspaso;

        let result;
        if (editandoId) { datosGuia.modificado_por = userSession.user.email; datosGuia.fecha_modificacion = new Date().toISOString(); result = await supabaseClient.from('guias').update(datosGuia).eq('id', editandoId); } 
        else { datosGuia.creado_por = userSession.user.email; result = await supabaseClient.from('guias').insert([datosGuia]); }
        if (result.error) throw result.error;

        alert(editandoId ? '¡Guía actualizada con éxito!' : '¡Registro exitoso!');
        const btnVolver = document.querySelector('.btnVolverGeneral');
        if(btnVolver) btnVolver.click();
        
    } catch (error) { alert('Ocurrió un error: ' + error.message); } finally { btnSubmit.innerText = originalText; btnSubmit.disabled = false; }
}

window.mostrarDetalle = function(idGuia) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(idGuia)); if(!guia) return;
    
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
    let creadoPor = guia.creado_por;
    if (!creadoPor) { creadoPor = (userSession && String(guia.user_id) === String(userSession.user.id)) ? userSession.user.email : 'No disponible'; }
    setText('det-creado-por', fechaCreacion ? `${creadoPor} (${fechaCreacion})` : creadoPor);
    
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
}

function generarTemplateTicket(guia) {
    const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
    const fecha = new Date(guia.fecha_registro).toLocaleDateString();
    let costoFormat = guia.costo_total ? `${guia.costo_total} Bs` : '-';

    let waPhone = String(guia.telefono || '').replace(/\D/g, ''); if (waPhone.length > 0 && waPhone.length <= 8) waPhone = '591' + waPhone;
    let urlQRPrint = waPhone.length > 0 ? `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent('https://wa.me/' + waPhone)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinTelefono';
    let urlQRMapsPrint = (guia.link_google_maps && String(guia.link_google_maps).trim() !== '') ? `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent(guia.link_google_maps)}` : 'https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=SinUbicacion';

    let arrE = guia.numero_entrega ? String(guia.numero_entrega).split(',').map(s => s.trim()).filter(s => s) : [];
    let prevE = arrE.slice(0, 3).join(', ') + (arrE.length > 3 ? '...' : '');
    let textoEntrega = guia.cant_entregas_pdf > 0 ? (prevE ? `${prevE} (Revisar ${guia.cant_entregas_pdf} Contenedores)` : `Revisar ${guia.cant_entregas_pdf} Contenedores`) : (prevE || '-');

    return `
        <div class="print-ticket">
            <div class="print-header-top"><img src="logo%20chavez%203.png" alt="Farmacias Chávez" style="max-width: 110px; display: inline-block;"></div>
            <div class="print-section-header">REMITENTE</div>
            <div class="print-section-body"><p><b>ORIGEN:</b> ${guia.sucursal}</p></div>
            <div class="print-section-header">DESTINATARIO</div>
            <div class="print-section-body">
                <p><b>DESTINO:</b> ${guia.empresa_nombre}</p><p><b>TELÉFONO:</b> ${guia.telefono || '-'}</p>
                <p><b>ATTN:</b> ${guia.attn || '-'}</p><p><b>DIRECCIÓN:</b> ${guia.direccion || '-'}</p>
            </div>
            <div class="print-section-header">GUÍA DE ENVÍO</div>
            <div class="print-section-body">
                <div class="print-flex-row">
                    <div style="flex: 1;">
                        <p><b>NRO GUÍA:</b> ${numGuia}</p><p><b>FECHA:</b> ${fecha}</p>
                        <p><b>TRANSPORTE:</b> ${guia.transporte || '-'}</p><p><b>N° ENTREGA:</b> ${textoEntrega}</p>
                        <p><b>COSTO TOTAL:</b> ${costoFormat}</p>
                    </div>
                    <div class="print-qr-container">
                        <div style="text-align: center;"><img src="${urlQRPrint}" class="print-qr-img" alt="QR WhatsApp"><div style="font-size: 8px; font-weight: bold;">WhatsApp</div></div>
                        <div style="text-align: center;"><img src="${urlQRMapsPrint}" class="print-qr-img" alt="QR Maps"><div style="font-size: 8px; font-weight: bold;">📍 MAPS</div></div>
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
            <div class="print-footer"><div style="border-top: 1px solid #000; padding-top: 3px; display: inline-block; width: 60%; margin-top: 15px;"><b>FIRMA RESPONSABLE</b></div></div>
        </div>
    `;
}

function esperarImagenes(contenedor) {
    const imgs = Array.from(contenedor.querySelectorAll('img'));
    const promesas = imgs.map(img => new Promise(resolve => { if (img.complete && img.naturalWidth !== 0) return resolve(); img.onload  = () => resolve(); img.onerror = () => resolve(); }));
    return Promise.race([Promise.all(promesas), new Promise(resolve => setTimeout(resolve, 6000))]);
}

window.imprimirGuia = async function(idGuia) {
    const guia = listaDeGuias.find(g => g && String(g.id) === String(idGuia)); if (!guia) return;
    
    ajustarFormatoImpresion(); 
    
    const numGuia = (guia.numero_guia != null && String(guia.numero_guia).trim() !== '') ? String(guia.numero_guia) : String(guia.id || '').substring(0, 8).toUpperCase();
    const originalTitle = document.title; document.title = `Guia_Envio_${numGuia}`;
    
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
        let completados = datosFiltrados.filter(d => d.estado && String(d.estado).toUpperCase() === 'COMPLETADO').length; let enCamino = datosFiltrados.length - completados; 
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
