import { iniciarApp } from './app-shell.js';
import { appState, esUsuarioAdmin, esUsuarioDistribucionLocal, resetInactivityTimer, supabaseClient } from './app-state.js';
import { cargarAuditoria, exportarAuditoria } from './audit.js';
import { cargarDatosVistaConfiguracion, cargarDatosVistaPerfil } from './profile-settings.js';
import { aplicarTema } from './theme.js';
import { getInitials } from './utils.js';

document.addEventListener('DOMContentLoaded', async () => {
    if (window.location.protocol === 'file:') return;

    const loginForm = document.getElementById('loginForm');
    const loginButton = document.getElementById('btn-submit-login');
    const loginError = document.getElementById('login-error');

    function mostrarErrorLogin(mensaje, error) {
        console.error(mensaje, error);
        loginError.textContent = mensaje;
        loginError.style.display = 'block';
        loginButton.innerText = 'Iniciar Sesión';
        loginButton.disabled = false;
        document.getElementById('login-form-container').style.display = 'block';
        document.getElementById('login-success-container').style.display = 'none';
    }

    // Cargar email guardado en caché (como en login_screen.dart)
    const savedEmail = localStorage.getItem('saved_email');
    if (savedEmail && document.getElementById('login-email')) {
        document.getElementById('login-email').value = savedEmail;
    }

    // Mostrar/Ocultar contraseña
    const btnTogglePass = document.getElementById('btn-toggle-password');
    if (btnTogglePass) {
        btnTogglePass.addEventListener('click', () => {
            const passInput = document.getElementById('login-password');
            if (passInput.type === 'password') {
                passInput.type = 'text';
                btnTogglePass.innerText = '🙈';
            } else {
                passInput.type = 'password';
                btnTogglePass.innerText = '👁️';
            }
        });
    }

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('login-email').value.trim();
        const pass = document.getElementById('login-password').value.trim();
        const btn = document.getElementById('btn-submit-login');
        const errorMsg = document.getElementById('login-error');
        
        btn.innerText = 'Verificando...'; btn.disabled = true; errorMsg.style.display = 'none';

        try {
            const { data, error } = await supabaseClient.auth.signInWithPassword({ email: email, password: pass });
            if (error) {
                mostrarErrorLogin('No se pudo iniciar sesión. Revisa tus credenciales y tu conexión.', error);
                return;
            }
            if (!data.session) {
                throw new Error('Supabase no devolvió una sesión.');
            }
            localStorage.setItem('saved_email', email);
            document.getElementById('login-form-container').style.display = 'none';
            document.getElementById('login-success-container').style.display = 'block';
            await new Promise(resolve => setTimeout(resolve, 1100));
            await handleSession(data.session);
        } catch (error) {
            mostrarErrorLogin('No se pudo completar el inicio de sesión. Revisa tu conexión e inténtalo nuevamente.', error);
        }
    });

    const btnActAuditoria = document.getElementById('btn-actualizar-auditoria');
    if(btnActAuditoria) btnActAuditoria.addEventListener('click', cargarAuditoria);
    
    const btnExpAuditoria = document.getElementById('btn-exportar-auditoria');
    if(btnExpAuditoria) btnExpAuditoria.addEventListener('click', () => exportarAuditoria(true));

    const btnExpAuditoriaCsv = document.getElementById('btn-exportar-auditoria-csv');
    if(btnExpAuditoriaCsv) btnExpAuditoriaCsv.addEventListener('click', () => exportarAuditoria(false));

    loginButton.disabled = true;
    try {
        const { data, error } = await supabaseClient.auth.getSession();
        if (error) throw error;
        await handleSession(data.session);
    } catch (error) {
        mostrarErrorLogin('No se pudo recuperar la sesión. Comprueba tu conexión e intenta iniciar sesión.', error);
    } finally {
        loginButton.disabled = false;
    }
});

export async function handleSession(session) {
    appState.userSession = session;
    const overlay = document.getElementById('login-overlay');
    const loginModal = document.getElementById('login-modal');
    if (session) {
        resetInactivityTimer();
        
        const { data: perfil } = await supabaseClient
            .from('perfiles_usuarios')
            .select('*, proveedores_transporte(nombre_empresa)')
            .eq('id', session.user.id)
            .maybeSingle();
            
        appState.perfilUsuario = perfil || {
            id: session.user.id,
            email: session.user.email,
            rol: 'Desconocido',
            theme_mode: localStorage.getItem('theme_mode') || 'system',
            push_notifications_enabled: true,
            guide_delay_threshold_days: 5
        };

        actualizarUIUsuarioTopbar();
        cargarDatosVistaPerfil();
        cargarDatosVistaConfiguracion();

        if (appState.perfilUsuario.theme_mode) {
            aplicarTema(appState.perfilUsuario.theme_mode);
        }
        
        const menuAuditoria = document.getElementById('menu-auditoria');
        const menuMonitorLocal = document.getElementById('menu-monitor-local');
        const cardAdminTransp = document.getElementById('admin-transportes-card');
        if (esUsuarioAdmin()) {
            if(menuAuditoria) menuAuditoria.style.display = 'flex';
            if(menuMonitorLocal) menuMonitorLocal.style.display = 'flex';
            if(cardAdminTransp) cardAdminTransp.style.display = 'block';
            cargarAuditoria(); 
        } else {
            if(menuAuditoria) menuAuditoria.style.display = 'none';
            if(menuMonitorLocal) menuMonitorLocal.style.display = 'none';
            if(cardAdminTransp) cardAdminTransp.style.display = 'none';
        }
        
        await iniciarApp();

        document.querySelectorAll('.view-section').forEach(view => view.classList.remove('active'));
        const viewMisEnvios = document.getElementById('view-mis-envios');
        if (viewMisEnvios) viewMisEnvios.classList.add('active');

        document.querySelectorAll('#mainMenu li').forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-target') === 'view-mis-envios');
        });

        const mainContent = document.querySelector('.main-content');
        if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'instant' });
        if (esUsuarioDistribucionLocal()) window.switchView('view-distribucion-local');
        overlay.style.display = 'none';
        if (loginModal.open) loginModal.close();
        document.getElementById('login-form-container').style.display = 'block';
        document.getElementById('login-success-container').style.display = 'none';
    } else {
        if (appState.inactivityTimer) clearTimeout(appState.inactivityTimer);
        overlay.style.display = 'flex';
        if (loginModal.open) loginModal.close();
        document.getElementById('login-password').value = '';
        document.getElementById('btn-submit-login').innerText = 'Iniciar Sesión';
        document.getElementById('btn-submit-login').disabled = false;
        appState.alertasDeRetrasoMostradas = false;
        appState.perfilUsuario = null;
        if(document.getElementById('menu-auditoria')) document.getElementById('menu-auditoria').style.display = 'none';
        if(document.getElementById('menu-monitor-local')) document.getElementById('menu-monitor-local').style.display = 'none';
        
        // Limpieza total de filtros al cerrar sesión
        appState.misEnviosFilters = {
            search: '',
            quickEstado: 'Todos',
            quickVia: 'Todos',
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
        document.querySelectorAll('.via-filter-btn').forEach(btn => {
            btn.classList.remove('active');
            if (btn.getAttribute('data-via') === 'Todos') btn.classList.add('active');
        });
        
        const containerFiltros = document.getElementById('active-filters-container');
        if (containerFiltros) { containerFiltros.style.display = 'none'; containerFiltros.innerHTML = ''; }
        const badgeFiltros = document.getElementById('filter-count-badge');
        if (badgeFiltros) badgeFiltros.style.display = 'none';
    }
}

export function actualizarUIUsuarioTopbar() {
    if (!appState.userSession) return;
    const email = appState.perfilUsuario?.email || appState.userSession.user.email || '';
    const nombre = appState.perfilUsuario?.nombre_completo;
    const saludo = nombre && nombre.trim() !== '' ? `Hola, ${nombre.trim().split(' ')[0]}` : `Hola, ${email.split('@')[0]}`;
    
    const displayEl = document.getElementById('user-email-display');
    if (displayEl) displayEl.innerText = saludo;

    const avatarEl = document.getElementById('top-avatar-circle');
    if (avatarEl) {
        if (appState.perfilUsuario?.foto_url) {
            avatarEl.innerHTML = `<img src="${appState.perfilUsuario.foto_url}" alt="Avatar">`;
        } else {
            avatarEl.innerText = getInitials(nombre, email);
        }
    }
}
