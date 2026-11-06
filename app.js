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
let todosLosProveedores = []; 
let transportesActivos = []; 

// ESTADO DE VISTAS Y TELEMETRÍA
let modoVistaMisEnvios = localStorage.getItem('vista_mis_envios') || 'tabla'; // 'tabla' o 'cards'
let mostrarPanelTelemetria = localStorage.getItem('pin_telemetria') !== 'false';
let guiaActualDetalleId = null;
let nuevoAvatarFile = null;

// GESTIÓN DE FILTROS GLOBALES
let misEnviosFilters = {
    search: '',
    quickEstado: 'Todos',
    quickVia: 'Todos',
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
// CONTROL DE INACTIVIDAD (15 MINUTOS)
// ==========================================
let inactivityTimer = null;
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutos

function resetInactivityTimer() {
    if (!userSession) return;
    if (inactivityTimer) clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(async () => {
        if (userSession) {
            await supabaseClient.auth.signOut();
            handleSession(null);
            alert('⚠️ Sesión cerrada por inactividad (15 minutos).');
        }
    }, INACTIVITY_TIMEOUT_MS);
}

['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach(evt => {
    window.addEventListener(evt, resetInactivityTimer, { passive: true });
});

// ==========================================
// GESTIÓN DE TEMA (CLARO / OSCURO / SISTEMA)
// ==========================================
function aplicarTema(modo) {
    const pref = modo || localStorage.getItem('theme_mode') || 'system';
    localStorage.setItem('theme_mode', pref);

    const selectTheme = document.getElementById('setting-theme-mode');
    if (selectTheme) selectTheme.value = pref;

    let usarOscuro = false;
    if (pref === 'dark') {
        usarOscuro = true;
    } else if (pref === 'system') {
        usarOscuro = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }

    if (usarOscuro) {
        document.body.classList.add('dark-mode');
    } else {
        document.body.classList.remove('dark-mode');
    }
}

// Aplicar tema guardado al cargar la página
aplicarTema(localStorage.getItem('theme_mode') || 'system');

// ==========================================
// UTILIDADES DE USUARIO Y TRANSPORTE (RLS)
// ==========================================
function getInitials(fullName, email) {
    if (fullName && fullName.trim() !== '') {
        const parts = fullName.trim().split(/\s+/);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return parts[0].substring(0, Math.min(2, parts[0].length)).toUpperCase();
    }
    if (email && email.length > 0) return email.substring(0, 2).toUpperCase();
    return 'U';
}

function getTransporteNameByEmail(email) {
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

function esUsuarioAdmin() {
    return perfilUsuario && (perfilUsuario.rol || '').toLowerCase().includes('admin');
}

function esUsuarioTransportista() {
    return perfilUsuario && (perfilUsuario.rol || '').toLowerCase() === 'transportista';
}

function getDisplayDestino(guia) {
    if (guia.localidad && guia.localidad.trim() !== '' && guia.localidad !== '-') return guia.localidad;
    if (guia.empresa_nombre && guia.empresa_nombre.trim() !== '' && guia.empresa_nombre !== '-') return guia.empresa_nombre;
    return 'N/A';
}

function pluralizarEmpaque(cantidad, tipoEmpaque) {
    const qty = parseInt(cantidad) || 1;
    let emp = (tipoEmpaque || 'CAJA').toUpperCase().trim();
    if (qty > 1) {
        if (/[AEIOU]$/.test(emp)) emp += 'S';
        else if (emp.endsWith('Z')) emp = emp.slice(0, -1) + 'CES';
        else emp += 'ES';
    }
    return `${qty} ${emp}`;
}

function formatGoogleMapsUrl(location) {
    if (!location || location.trim() === '') return '';
    const loc = location.trim();
    if (loc.startsWith('http')) return loc;
    if (loc.includes(',')) {
        const parts = loc.split(',');
        if (parts.length === 2) {
            return `https://www.google.com/maps/search/?api=1&query=${parts[0].trim()},${parts[1].trim()}`;
        }
    }
    return loc;
}

// ==========================================
// AUTENTICACIÓN Y SESIÓN
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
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

    const { data: { session } } = await supabaseClient.auth.getSession();
    handleSession(session);

    document.getElementById('loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('login-email').value.trim();
        const pass = document.getElementById('login-password').value.trim();
        const btn = document.getElementById('btn-submit-login');
        const errorMsg = document.getElementById('login-error');
        
        btn.innerText = 'Verificando...'; btn.disabled = true; errorMsg.style.display = 'none';

        const { data, error } = await supabaseClient.auth.signInWithPassword({ email: email, password: pass });
        
        if (error) {
            errorMsg.style.display = 'block';
            errorMsg.innerText = 'Credenciales incorrectas o error de servidor.';
            btn.innerText = 'Iniciar Sesión'; btn.disabled = false;
        } else {
            localStorage.setItem('saved_email', email);
            document.getElementById('login-form-container').style.display = 'none';
            document.getElementById('login-success-container').style.display = 'block';
            setTimeout(() => {
                document.getElementById('login-form-container').style.display = 'block';
                document.getElementById('login-success-container').style.display = 'none';
                handleSession(data.session);
            }, 1100);
        }
    });

    const btnActAuditoria = document.getElementById('btn-actualizar-auditoria');
    if(btnActAuditoria) btnActAuditoria.addEventListener('click', cargarAuditoria);
    
    const btnExpAuditoria = document.getElementById('btn-exportar-auditoria');
    if(btnExpAuditoria) btnExpAuditoria.addEventListener('click', () => exportarAuditoria(true));

    const btnExpAuditoriaCsv = document.getElementById('btn-exportar-auditoria-csv');
    if(btnExpAuditoriaCsv) btnExpAuditoriaCsv.addEventListener('click', () => exportarAuditoria(false));
});

async function handleSession(session) {
    userSession = session;
    const overlay = document.getElementById('login-overlay');
    if (session) {
        overlay.style.display = 'none';
        resetInactivityTimer();
        
        const { data: perfil } = await supabaseClient
            .from('perfiles_usuarios')
            .select('*, proveedores_transporte(nombre_empresa)')
            .eq('id', session.user.id)
            .maybeSingle();
            
        perfilUsuario = perfil || {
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

        if (perfilUsuario.theme_mode) {
            aplicarTema(perfilUsuario.theme_mode);
        }
        
        const menuAuditoria = document.getElementById('menu-auditoria');
        const cardAdminTransp = document.getElementById('admin-transportes-card');
        if (esUsuarioAdmin()) {
            if(menuAuditoria) menuAuditoria.style.display = 'flex';
            if(cardAdminTransp) cardAdminTransp.style.display = 'block';
            cargarAuditoria(); 
        } else {
            if(menuAuditoria) menuAuditoria.style.display = 'none';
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
    } else {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        overlay.style.display = 'flex';
        document.getElementById('login-password').value = '';
        document.getElementById('btn-submit-login').innerText = 'Iniciar Sesión';
        document.getElementById('btn-submit-login').disabled = false;
        alertasDeRetrasoMostradas = false;
        perfilUsuario = null;
        if(document.getElementById('menu-auditoria')) document.getElementById('menu-auditoria').style.display = 'none';
        
        // Limpieza total de filtros al cerrar sesión
        misEnviosFilters = {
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

function actualizarUIUsuarioTopbar() {
    if (!userSession) return;
    const email = perfilUsuario?.email || userSession.user.email || '';
    const nombre = perfilUsuario?.nombre_completo;
    const saludo = nombre && nombre.trim() !== '' ? `Hola, ${nombre.trim().split(' ')[0]}` : `Hola, ${email.split('@')[0]}`;
    
    const displayEl = document.getElementById('user-email-display');
    if (displayEl) displayEl.innerText = saludo;

    const avatarEl = document.getElementById('top-avatar-circle');
    if (avatarEl) {
        if (perfilUsuario?.foto_url) {
            avatarEl.innerHTML = `<img src="${perfilUsuario.foto_url}" alt="Avatar">`;
        } else {
            avatarEl.innerText = getInitials(nombre, email);
        }
    }
}

// ==========================================
// PERFIL Y CONFIGURACIÓN (SINCRONIZADO CON DART)
// ==========================================
function cargarDatosVistaPerfil() {
    if (!userSession || !perfilUsuario) return;
    const email = perfilUsuario.email || userSession.user.email || '';
    document.getElementById('perfil-email-label').innerText = email;
    document.getElementById('perfil-rol-badge').innerText = (perfilUsuario.rol || 'Usuario').toUpperCase();
    document.getElementById('perfil-nombre').value = perfilUsuario.nombre_completo || '';
    document.getElementById('perfil-cargo').value = perfilUsuario.cargo || '';

    const box = document.getElementById('perfil-avatar-preview');
    if (perfilUsuario.foto_url) {
        box.innerHTML = `<img src="${perfilUsuario.foto_url}" alt="Foto Perfil">`;
    } else {
        box.innerText = getInitials(perfilUsuario.nombre_completo, email);
    }
}

function cargarDatosVistaConfiguracion() {
    if (!perfilUsuario) return;
    const themeSel = document.getElementById('setting-theme-mode');
    const pushChk = document.getElementById('setting-push-enabled');
    const delayInp = document.getElementById('setting-delay-days');

    if (themeSel) themeSel.value = perfilUsuario.theme_mode || localStorage.getItem('theme_mode') || 'system';
    if (pushChk) pushChk.checked = perfilUsuario.push_notifications_enabled !== false;
    if (delayInp) delayInp.value = perfilUsuario.guide_delay_threshold_days || 5;
}

function initPerfilYConfiguracionListeners() {
    // Subida de Avatar
    const btnAvatar = document.getElementById('btn-cambiar-avatar');
    const inputAvatar = document.getElementById('input-avatar-file');
    if (btnAvatar && inputAvatar) {
        btnAvatar.addEventListener('click', () => inputAvatar.click());
        inputAvatar.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            nuevoAvatarFile = file;
            const reader = new FileReader();
            reader.onload = function(ev) {
                document.getElementById('perfil-avatar-preview').innerHTML = `<img src="${ev.target.result}" alt="Preview">`;
            };
            reader.readAsDataURL(file);
        });
    }

    // Guardar Perfil
    const perfilForm = document.getElementById('perfilForm');
    if (perfilForm) {
        perfilForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('btn-guardar-perfil');
            btn.innerText = 'Guardando...'; btn.disabled = true;
            try {
                let fotoUrlFinal = perfilUsuario?.foto_url || null;
                if (nuevoAvatarFile && userSession) {
                    const ext = nuevoAvatarFile.name.split('.').pop();
                    const fileName = `avatares/${userSession.user.id}_${Date.now()}.${ext}`;
                    const { error: upErr } = await supabaseClient.storage.from('archivos_guias').upload(fileName, nuevoAvatarFile);
                    if (upErr) throw upErr;
                    fotoUrlFinal = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileName).data.publicUrl;
                }

                const datosUpdate = {
                    nombre_completo: document.getElementById('perfil-nombre').value.trim(),
                    cargo: document.getElementById('perfil-cargo').value.trim(),
                    foto_url: fotoUrlFinal
                };

                const { error } = await supabaseClient.from('perfiles_usuarios').update(datosUpdate).eq('id', userSession.user.id);
                if (error) throw error;

                perfilUsuario = { ...perfilUsuario, ...datosUpdate };
                nuevoAvatarFile = null;
                actualizarUIUsuarioTopbar();
                cargarDatosVistaPerfil();
                alert('✅ Perfil actualizado correctamente.');
            } catch (err) {
                alert('Error al actualizar perfil: ' + err.message);
            } finally {
                btn.innerText = '💾 Guardar Cambios'; btn.disabled = false;
            }
        });
    }

    // Guardar Configuración
    const btnSaveSettings = document.getElementById('btn-guardar-settings');
    if (btnSaveSettings) {
        btnSaveSettings.addEventListener('click', async () => {
            const themeVal = document.getElementById('setting-theme-mode').value;
            const pushVal = document.getElementById('setting-push-enabled').checked;
            const delayVal = parseInt(document.getElementById('setting-delay-days').value) || 5;

            aplicarTema(themeVal);
            btnSaveSettings.innerText = 'Guardando...'; btnSaveSettings.disabled = true;

            try {
                const { error } = await supabaseClient.from('perfiles_usuarios').update({
                    theme_mode: themeVal,
                    push_notifications_enabled: pushVal,
                    guide_delay_threshold_days: delayVal
                }).eq('id', userSession.user.id);

                if (error) throw error;
                perfilUsuario.theme_mode = themeVal;
                perfilUsuario.push_notifications_enabled = pushVal;
                perfilUsuario.guide_delay_threshold_days = delayVal;
                alert('✅ Preferencias guardadas correctamente.');
            } catch (err) {
                alert('Preferencias aplicadas localmente (aviso BD: ' + err.message + ')');
            } finally {
                btnSaveSettings.innerText = '💾 Guardar Preferencias'; btnSaveSettings.disabled = false;
            }
        });
    }

    // Botón rápido de tema en Topbar
    const btnQuickTheme = document.getElementById('btn-quick-theme');
    if (btnQuickTheme) {
        btnQuickTheme.addEventListener('click', () => {
            const isDark = document.body.classList.contains('dark-mode');
            aplicarTema(isDark ? 'light' : 'dark');
        });
    }

    // Nuevo proveedor desde Configuración (Admin)
    const btnNuevoProv = document.getElementById('btn-nuevo-proveedor-modal');
    if (btnNuevoProv) {
        btnNuevoProv.addEventListener('click', async () => {
            const nombre = prompt('Ingrese el nombre de la nueva Empresa de Transporte:');
            if (!nombre || !nombre.trim()) return;
            const dominio = prompt(`Ingrese el dominio autorizado para ${nombre.trim()} (ej. empresa.com):`);
            if (!dominio || !dominio.trim()) return;

            const { error } = await supabaseClient.from('proveedores_transporte').insert([{
                nombre_empresa: nombre.trim(),
                dominio_autorizado: dominio.trim(),
                estado: 'Activo'
            }]);

            if (error) {
                alert('Error al guardar proveedor: ' + error.message);
            } else {
                await cargarTransportes();
                alert('✅ Empresa de transporte registrada.');
            }
        });
    }
}


    window.capturarUbicacionOrigen = function() {
        if (!("geolocation" in navigator)) return alert("❌ Tu navegador no soporta geolocalización.");
        const selectOrigen = document.getElementById('origen');
        if (!selectOrigen) return;
        
        const oldVal = selectOrigen.value;
        const tempOpt = document.createElement('option');
        tempOpt.text = "Obteniendo GPS...";
        tempOpt.value = "Obteniendo GPS...";
        tempOpt.selected = true;
        selectOrigen.add(tempOpt);

        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const lat = pos.coords.latitude.toFixed(6);
                const lng = pos.coords.longitude.toFixed(6);
                const coordsStr = `${lat}, ${lng}`;
                
                selectOrigen.remove(selectOrigen.selectedIndex);
                
                let existe = false;
                for (let i = 0; i < selectOrigen.options.length; i++) {
                    if (selectOrigen.options[i].value === coordsStr) {
                        selectOrigen.selectedIndex = i;
                        existe = true;
                        break;
                    }
                }
                
                if (!existe) {
                    const newOpt = document.createElement('option');
                    newOpt.value = coordsStr;
                    newOpt.text = `📍 Mis Coordenadas (${coordsStr})`;
                    newOpt.selected = true;
                    selectOrigen.add(newOpt, selectOrigen.options.length - 1);
                }
            },
            (err) => {
                selectOrigen.remove(selectOrigen.selectedIndex);
                selectOrigen.value = oldVal;
                alert("⚠️ No se pudo obtener el GPS: " + err.message);
            },
            { enableHighAccuracy: true, timeout: 15000 }
        );
    };

    window.abrirMapsOrigen = function() {
        const selectOrigen = document.getElementById('origen');
        if (!selectOrigen) return;
        const val = selectOrigen.value;
        if (!val || val.includes("Agregar")) return;
        
        let url = 'https://www.google.com/maps';
        if (val.match(/-?\d+\.\d+/)) {
            url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(val.replace('📍 Mis Coordenadas (', '').replace(')', ''))}`;
        } else {
            let coords = null;
            const sucKey = val.toLowerCase().trim();
            for (const k in COORDENADAS_REFERENCIA) {
                if (sucKey.includes(k)) {
                    coords = COORDENADAS_REFERENCIA[k];
                    break;
                }
            }
            if (coords) {
                url = `https://www.google.com/maps/search/?api=1&query=${coords[0]},${coords[1]}`;
            } else {
                url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(val + ' Santa Cruz Bolivia')}`;
            }
        }
        window.open(url, '_blank');
    };



    window.idsGuiasGpsSeleccionadas = [];

    window.abrirModalSeleccionGps = function() {
        if (!guiaActualDetalleId) return;
        const guiaActual = listaDeGuias.find(g => g.id === guiaActualDetalleId);
        if (!guiaActual) return;

        const hayGpsActivoLocalStale = Boolean(guiaActual.gps_activo) && !guiaTransmitiendoId && watchIdActivo === null;
        if (hayGpsActivoLocalStale) {
            guiaActual.gps_activo = false;
            guiaActual.velocidad_kmh = 0;
        }

        // Validar que ningún otro usuario esté transmitiendo ya en esta guía
        if (guiaActual.gps_activo && guiaTransmitiendoId !== guiaActualDetalleId) {
            return alert('⚠️ Otro usuario ya está compartiendo su ubicación GPS en vivo en esta guía. Solo se puede compartir un GPS en vivo por guía.');
        }

        const tipoEnvioActual = (guiaActual.tipo_envio || '').toUpperCase();
        const listaContenedor = document.getElementById('lista-modal-guias-gps');
        listaContenedor.innerHTML = '';

        const checkboxesExternos = document.querySelectorAll('.chk-seleccionar-guia:checked');
        const idsPreMarcados = Array.from(checkboxesExternos).map(c => c.getAttribute('data-id'));

        // Mostrar todas las guías en camino que no tengan GPS activo
        const guiasBase = obtenerGuiasPermitidasPorRol(false);
        const guiasCompatibles = guiasBase.filter(g => {
            const est = (g.estado || 'activo').toLowerCase();
            const esActiva = est === 'activo' || est === 'en camino' || est === 'registrado';
            const sinGpsActivo = !g.gps_activo;
            const esMismoTipo = (g.tipo_envio || '').toUpperCase() === tipoEnvioActual;
            
            return esActiva && sinGpsActivo && esMismoTipo;
        });

        if (guiasCompatibles.length === 0) {
            listaContenedor.innerHTML = '<span style="font-size:13px; color:var(--text-muted); text-align:center; padding: 20px;">No hay guías disponibles sin GPS activo del tipo ' + tipoEnvioActual + '.</span>';
        } else {
            guiasCompatibles.forEach(g => {
                const num = g.numero_guia || g.id.substring(0, 8).toUpperCase();
                const ori = g.sucursal || 'Santa Cruz';
                const dest = getDisplayDestino(g);
                const transp = g.transporte || '-';
                const iconoVia = tipoEnvioActual === 'AÉREO' ? '✈️' : '🚛';

                let isChecked = (g.id === guiaActualDetalleId || idsPreMarcados.includes(g.id)) ? 'checked' : '';
                const isDisabled = (g.id === guiaActualDetalleId) ? 'disabled' : '';

                listaContenedor.innerHTML += `
                    <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; background: var(--bg-card); border: 1px solid var(--border-color); padding: 12px 15px; border-radius: 12px; cursor: pointer; transition: 0.2s;">
                        <div style="display: flex; align-items: center; gap: 12px;">
                            <input type="checkbox" class="chk-modal-multi-gps" value="${g.id}" ${isChecked} ${isDisabled} style="width: 20px; height: 20px; accent-color: var(--bg-sidebar);">
                            <div>
                                <div style="font-size: 14px; font-weight: 900; color: var(--text-dark);">${iconoVia} Guía #${num}</div>
                                <div style="font-size: 12px; color: var(--text-muted); font-weight: 700;">${ori} ➔ ${dest}</div>
                            </div>
                        </div>
                        <span class="badge" style="background: var(--bg-subtle); color: var(--text-muted); border: 1px solid var(--border-color); font-size: 10px;">${transp}</span>
                    </label>
                `;
            });
        }

        document.getElementById('modal-seleccion-gps').classList.add('show');
    };

    // Eventos del modal
    document.addEventListener('DOMContentLoaded', () => {
        const modalGps = document.getElementById('modal-seleccion-gps');
        if (modalGps) {
            document.getElementById('btn-close-modal-gps')?.addEventListener('click', () => modalGps.classList.remove('show'));
            document.getElementById('btn-cancel-modal-gps')?.addEventListener('click', () => modalGps.classList.remove('show'));
            
            document.getElementById('btn-confirm-modal-gps')?.addEventListener('click', () => {
                const chks = document.querySelectorAll('.chk-modal-multi-gps:checked');
                window.idsGuiasGpsSeleccionadas = Array.from(chks).map(c => c.value);
                
                // Asegurar que la guía principal siempre se incluye
                if (guiaActualDetalleId && !window.idsGuiasGpsSeleccionadas.includes(guiaActualDetalleId)) {
                    window.idsGuiasGpsSeleccionadas.push(guiaActualDetalleId);
                }
                
                modalGps.classList.remove('show');
                window.iniciarTransmisionGPSLocal(); // Iniciar el hardware GPS
            });
        }
    });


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
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">No hay registros de auditoría disponibles.</td></tr>';
        return;
    }

    listaAuditoria.forEach(reg => {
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

window.exportarAuditoria = function(comoExcel = true) {
    if(listaAuditoria.length === 0) return alert("No hay datos para exportar");

    const datosExport = listaAuditoria.map(reg => ({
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

// ==========================================
// DESCARGAR Y ADMINISTRAR TRANSPORTES
// ==========================================
async function cargarTransportes() {
    const { data, error } = await supabaseClient.from('proveedores_transporte').select('*').order('id', { ascending: true });
    if (!error && data) {
        todosLosProveedores = data;
        transportesActivos = data.filter(t => (t.estado || '').toLowerCase() === 'activo');
        
        const select = document.getElementById('transporte');
        if (select) {
            select.innerHTML = '<option value="">Seleccione empresa</option>';
            // Asegurar que estén las 4 principales + activas de BD
            const nombresBase = ['Thunuppa Xpress', 'BC Plus', 'Moxbor (Osyuaa)', 'Kolla Plus'];
            const nombresActivos = [...new Set([...nombresBase, ...transportesActivos.map(t => t.nombre_empresa)])];
            
            nombresActivos.forEach(nombre => {
                const opt = document.createElement('option');
                opt.value = nombre;
                opt.text = nombre;
                select.appendChild(opt);
            });
            
            if (perfilUsuario && (esUsuarioAdmin() || perfilUsuario.rol === 'Farmacia')) {
                const optNueva = document.createElement('option');
                optNueva.value = 'Agregar Transporte';
                optNueva.text = 'Agregar nuevo...';
                select.appendChild(optNueva);
            }
        }

        renderListaProveedoresAdmin();
    }
}

function renderListaProveedoresAdmin() {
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

window.toggleEstadoProveedor = async function(id, estadoActual) {
    const nuevoEstado = (estadoActual || '').toLowerCase() === 'activo' ? 'Inactivo' : 'Activo';
    const { error } = await supabaseClient.from('proveedores_transporte').update({ estado: nuevoEstado }).eq('id', id);
    if (error) {
        alert('Error al cambiar estado: ' + error.message);
    }
    await cargarTransportes();
};

// ==========================================
// SISTEMA DE NOTIFICACIONES PUSH 
// ==========================================
function solicitarPermisoNotificaciones() {
    if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
        Notification.requestPermission();
    }
}

function mostrarNotificacion(titulo, cuerpo) {
    if (perfilUsuario && perfilUsuario.push_notifications_enabled === false) return;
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
    if (perfilUsuario && perfilUsuario.push_notifications_enabled === false) return;
    const umbralDias = perfilUsuario?.guide_delay_threshold_days || 5;
    const hoy = new Date();
    let cantidadRetrasadas = 0;

    guias.forEach(guia => {
        const estadoGuia = (guia.estado || '').toLowerCase();
        if (estadoGuia !== 'completado' && estadoGuia !== 'eliminado') {
            const fechaRegistro = new Date(guia.fecha_registro);
            const diferenciaDias = Math.floor((hoy - fechaRegistro) / (1000 * 60 * 60 * 24));
            if (diferenciaDias >= umbralDias) cantidadRetrasadas++;
        }
    });

    if (cantidadRetrasadas > 0) {
        mostrarNotificacion(
            '⚠️ Alerta Logística CEDIS', 
            `Tienes ${cantidadRetrasadas} guía(s) con ${umbralDias} o más días en estado "En Camino".`
        );
    }
}

// ==========================================
// AUTOGENERACIÓN DE NÚMERO DE GUÍA (IGUAL A DART)
// ==========================================
async function generarNumeroGuiaCorrelativo(empresa) {
    const editandoId = document.getElementById('editando_id').value;
    if (editandoId) return; // No autogenerar si estamos editando

    const inputNum = document.getElementById('numero_guia');
    if (!empresa || empresa === 'Agregar Transporte') {
        inputNum.value = '1';
        return;
    }

    inputNum.value = 'Generando...';
    try {
        // Buscamos en las guías cargadas o directo en Supabase por transporte
        const { data, error } = await supabaseClient
            .from('guias')
            .select('numero_guia')
            .eq('transporte', empresa)
            .order('fecha_registro', { ascending: false })
            .limit(30);

        let maxNumero = 0;
        const listaRevisar = (!error && data && data.length > 0)
            ? data
            : listaDeGuias.filter(g => (g.transporte || '').toLowerCase() === empresa.toLowerCase());

        listaRevisar.forEach(row => {
            const numStr = (row.numero_guia || '').toString().trim();
            const parsed = parseInt(numStr, 10);
            if (!isNaN(parsed) && parsed > maxNumero) {
                maxNumero = parsed;
            }
        });

        inputNum.value = (maxNumero + 1).toString();
    } catch (e) {
        console.warn('Fallback autogenerando guía:', e);
        inputNum.value = '1';
    }
}

function aplicarReglasTransporte() {
    if (!userSession) return;
    const selectTransporte = document.getElementById('transporte');
    const emailUsuario = userSession.user.email;
    const empresaMapeada = getTransporteNameByEmail(emailUsuario);

    if (esUsuarioTransportista() && empresaMapeada) {
        ensureOptionExists('transporte', empresaMapeada);
        selectTransporte.value = empresaMapeada;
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
        if (!selectTransporte.value) {
            ensureOptionExists('transporte', 'Thunuppa Xpress');
            selectTransporte.value = 'Thunuppa Xpress';
            selectTransporte.dispatchEvent(new Event('change'));
        }
    }
}

// ==========================================
// INICIALIZACIÓN DE LA APLICACIÓN
// ==========================================
let appInicializada = false;

async function iniciarApp() {
    solicitarPermisoNotificaciones();
    await cargarTransportes(); 
    
    if (!appInicializada) {
        configurarNavegacion();
        initListasDesplegables();
        initCalculadoraTarifas();
        initTagsInteractivos();
        initLecturaPDFs();
        initRegistroFormListeners();
        initFiltrosYPaginacion();
        initPerfilYConfiguracionListeners();
        initPreviewModalListeners();
        activarTiempoReal();
        appInicializada = true;
    }

    cargarGuias();
}

function activarTiempoReal() {
    supabaseClient.channel('cambios-en-guias').on('postgres_changes', { event: '*', schema: 'public', table: 'guias' }, (payload) => { 
        if (payload.eventType === 'UPDATE' && window.procesarUpdateGPSRealtime) {
            window.procesarUpdateGPSRealtime(payload.new);
        }
        cargarGuias(); 
        
        if (payload.eventType === 'INSERT') {
            const nuevaGuia = payload.new;
            if (userSession && nuevaGuia.user_id !== userSession.user.id) {
                mostrarNotificacion(
                    '📦 Nueva Guía Registrada', 
                    `N°: ${nuevaGuia.numero_guia || 'S/N'}\nDestino: ${getDisplayDestino(nuevaGuia)}\nTransporte: ${nuevaGuia.transporte}`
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
        btnMenuToggleDesktop.addEventListener('click', () => sidebar.classList.toggle('collapsed'));
    }

    if(btnMenuToggleMobile) {
        btnMenuToggleMobile.addEventListener('click', () => { sidebar.classList.toggle('open'); mobileOverlay.classList.toggle('show'); });
    }

    if(mobileOverlay) {
        mobileOverlay.addEventListener('click', () => { sidebar.classList.remove('open'); mobileOverlay.classList.remove('show'); });
    }
    
    function aplicarVista(targetId) {
        views.forEach(view => view.classList.remove('active'));
        const targetView = document.getElementById(targetId);
        if (targetView) targetView.classList.add('active');

        menuItems.forEach(i => {
            if (i.getAttribute('data-target') === targetId) i.classList.add('active');
            else if (targetId !== 'view-detalle-guia' && targetId !== 'view-registro-guia') i.classList.remove('active');
        });

        const btnRegresar = document.getElementById('btn-top-regresar');
        const btnCancelar = document.getElementById('btn-top-cancelar');

        if (btnRegresar) btnRegresar.style.display = (targetId === 'view-detalle-guia') ? 'block' : 'none';
        if (targetId === 'view-detalle-guia' && guiaActualDetalleId && window.inicializarMapaDetalle) {
            const gAct = listaDeGuias.find(x => x.id === guiaActualDetalleId);
            if (gAct) setTimeout(() => window.inicializarMapaDetalle(gAct), 120);
        }
        if (btnCancelar) btnCancelar.style.display = (targetId === 'view-registro-guia') ? 'block' : 'none';

        if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
            mobileOverlay.classList.remove('show');
        }
    }

    // Nueva función robusta para regresar y apagar el GPS si es necesario
    window.volverDesdeDetalle = async function() {
        const vistaActual = document.querySelector('.view-section.active');
        const estaEnDetalle = vistaActual && vistaActual.id === 'view-detalle-guia';
        
        // Usamos window.guiaTransmitiendoId para evitar el error de variable oculta
        if (estaEnDetalle && window.guiaTransmitiendoId === guiaActualDetalleId && typeof window.detenerTransmisionGPS === 'function') {
            try { 
                await window.detenerTransmisionGPS();
            } catch (e) {
                console.warn("No se pudo detener el GPS al regresar:", e);
            }
        }
        
        window.switchView('view-mis-envios');
        // Subimos el scroll suavemente arriba del todo al volver
        const mainContent = document.querySelector('.main-content');
        if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // GUARDIA DE NAVEGACIÓN PARA FORMULARIO DE REGISTRO
    let destinoNavegacionPendiente = null;
    let funcionNavegacionPendiente = null;

    function elFormularioTieneCambios() {
        const form = document.getElementById('registroGuiaForm');
        if (!form) return false;
        const inputs = form.querySelectorAll('input:not([type="hidden"]):not(#numero_guia):not(#costo_total):not(#cantidad):not(#peso_kg):not(#peso_volumetrico):not(#precio_adicional)');
        const selects = form.querySelectorAll('select:not(#transporte)');
        const textareas = form.querySelectorAll('textarea');
        let modificado = false;
        inputs.forEach(i => { if (i.value.trim() !== '') modificado = true; });
        selects.forEach(s => { if (s.value !== '' && s.selectedIndex !== 0) modificado = true; });
        textareas.forEach(t => { if (t.value.trim() !== '') modificado = true; });
        return modificado;
    }

    const modalConfirmExit = document.getElementById('modal-confirm-exit');

    window.switchView = function(targetId) {
        const vistaActual = document.querySelector('.view-section.active');
        if (vistaActual && vistaActual.id === 'view-registro-guia' && targetId !== 'view-registro-guia' && elFormularioTieneCambios()) {
            destinoNavegacionPendiente = targetId;
            funcionNavegacionPendiente = null;
            if (modalConfirmExit) modalConfirmExit.classList.add('show');
            return;
        }
        aplicarVista(targetId);
    };

    const btnLogoutInterceptor = document.getElementById('btn-logout');
    if (btnLogoutInterceptor) {
        btnLogoutInterceptor.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const vistaActual = document.querySelector('.view-section.active');
            
            // Verificamos si estamos en la vista de registro y hay datos sin guardar
            if (vistaActual && vistaActual.id === 'view-registro-guia' && typeof elFormularioTieneCambios === 'function' && elFormularioTieneCambios()) {
                destinoNavegacionPendiente = null;
                // Guardamos la función para ejecutarla solo si el usuario confirma
                funcionNavegacionPendiente = async () => {
                    await supabaseClient.auth.signOut();
                    window.location.reload();
                };
                
                if (modalConfirmExit) {
                    modalConfirmExit.classList.add('show');
                }
            } else {
                // Si no hay cambios, cerramos sesión y reiniciamos todo el sistema
                supabaseClient.auth.signOut().then(() => {
                    window.location.reload();
                });
            }
        };
    }

    document.getElementById('btn-cancel-exit').addEventListener('click', () => {
        modalConfirmExit.classList.remove('show');
        destinoNavegacionPendiente = null;
        funcionNavegacionPendiente = null;
    });

    document.getElementById('btn-confirm-exit').addEventListener('click', () => {
        modalConfirmExit.classList.remove('show');
        document.getElementById('registroGuiaForm').reset();
        if (funcionNavegacionPendiente) {
            funcionNavegacionPendiente();
        } else if (destinoNavegacionPendiente) {
            window.switchView(destinoNavegacionPendiente);
        }
        destinoNavegacionPendiente = null;
        funcionNavegacionPendiente = null;
    });

    if (sidebarLogo) {
        sidebarLogo.addEventListener('click', () => {
            window.switchView('view-mis-envios');
            const mainContent = document.querySelector('.main-content');
            if (mainContent) mainContent.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    const btnTopRegresar = document.getElementById('btn-top-regresar');
    if (btnTopRegresar) {
        btnTopRegresar.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            window.volverDesdeDetalle();
        };
    }

    // Accesos directos del Topbar a Perfil y Configuración
    const chipPerfil = document.getElementById('top-profile-chip');
    if (chipPerfil) chipPerfil.addEventListener('click', () => window.switchView('view-perfil'));

    const btnTopSettings = document.getElementById('btn-top-settings');
    if (btnTopSettings) btnTopSettings.addEventListener('click', () => window.switchView('view-configuracion'));

    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            const targetId = e.currentTarget.getAttribute('data-target');
            window.switchView(targetId);
        });
    });

    document.getElementById('btnNuevoRegistro').addEventListener('click', () => {
        document.getElementById('registroGuiaForm').reset();
        document.getElementById('editando_id').value = '';
        document.getElementById('titulo-form-registro').innerText = 'Registrar Guía';
        document.getElementById('btn-guardar-guia').innerText = 'Registrar Guía';
        document.getElementById('lbl-autogen').style.display = 'inline';
        
        entregasArray = []; traspasosArray = [];
        renderTags('entrega'); renderTags('traspaso');
        document.getElementById('alerta_pdf_entrega').style.display = 'none';
        document.getElementById('alerta_pdf_traspaso').style.display = 'none';
        document.getElementById('cant_entregas_pdf').value = 0;
        document.getElementById('cant_traspasos_pdf').value = 0;
        
        aplicarReglasTransporte();
        generarNumeroGuiaCorrelativo(document.getElementById('transporte').value);
        if(window.ejecutarCalculo) window.ejecutarCalculo();

        switchView('view-registro-guia');
    });

    // Asignamos correctamente la función a todos los botones de regresar y cancelar
    document.querySelectorAll('.btnVolverGeneral').forEach(btn => {
        btn.onclick = (e) => {
            e.preventDefault();
            window.volverDesdeDetalle();
        };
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
        if (m !== menu) { m.classList.remove('show'); m.classList.remove('dropup'); }
    });
    
    if (!menu.classList.contains('show')) {
        menu.classList.add('show');
        const tr = btn.closest('tr');
        if (tr) {
            const tbody = tr.parentElement;
            const rows = Array.from(tbody.children);
            const rowIndex = rows.indexOf(tr);
            if (rowIndex === rows.length - 1 && rows.length > 1) menu.classList.add('dropup');
            else menu.classList.remove('dropup');
        }
    } else {
        menu.classList.remove('show');
        menu.classList.remove('dropup');
    }
};

// ==========================================
// MÓDULO: CALCULADORA DE TARIFAS (ACTUALIZADO CON DART)
// ==========================================
function initCalculadoraTarifas() {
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
};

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
    
    hiddenInput.value = array.join(' ');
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
function initLecturaPDFs() {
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

async function analizarContenedoresEnPDF(file) {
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

// ==========================================
// CARGAR DATOS Y TELEMETRÍA
// ==========================================
async function cargarGuias() {
    try {
        const { data, error } = await supabaseClient.from('guias').select('*').order('fecha_registro', { ascending: false });
        if (error) throw error;
        listaDeGuias = data || []; 
        
        populateFiltrosAvanzados();
        renderTablaMisEnvios();
        renderTablaHistorico();
        
        if (!alertasDeRetrasoMostradas) {
            verificarRetrasos(listaDeGuias);
            alertasDeRetrasoMostradas = true; 
        }
    } catch (error) { console.error('Error al cargar guías:', error); }
}

function obtenerGuiasPermitidasPorRol(incluirEliminadas = false) {
    let base = [...listaDeGuias];
    if (!incluirEliminadas) {
        base = base.filter(g => (g.estado || '').toLowerCase() !== 'eliminado');
    }
    if (esUsuarioTransportista() && userSession) {
        const allowed = getTransporteNameByEmail(userSession.user.email) || perfilUsuario?.proveedores_transporte?.nombre_empresa;
        if (allowed) {
            base = base.filter(g => (g.transporte || '').toLowerCase() === allowed.toLowerCase());
        }
    }
    return base;
}

function populateFiltrosAvanzados() {
    const guiasBase = obtenerGuiasPermitidasPorRol(false);
    const origenes = [...new Set(guiasBase.map(g => g.sucursal).filter(Boolean))].sort();
    const destinos = [...new Set(guiasBase.map(g => getDisplayDestino(g)).filter(d => d && d !== 'N/A'))].sort();
    const transportes = [...new Set(guiasBase.map(g => g.transporte).filter(Boolean))].sort();
    
    const fillSelect = (id, options) => {
        const select = document.getElementById(id);
        if(!select) return;
        const currentVal = select.value;
        const firstOpt = select.options[0].outerHTML; 
        select.innerHTML = firstOpt + options.map(o => `<option value="${o}">${o}</option>`).join('');
        select.value = currentVal;
    };
    
    fillSelect('filter-origen', origenes);
    fillSelect('filter-destino', destinos);
    fillSelect('filter-transporte', transportes);
}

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
};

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
};

function initFiltrosYPaginacion() {
    document.getElementById('show-mis-envios').addEventListener('change', (e) => {
        itemsPerPageMisEnvios = parseInt(e.target.value);
        currentPageMisEnvios = 1;
        renderTablaMisEnvios();
    });

    // Alternar Vista Tabla / Vista Tarjetas Aerolínea
    const btnToggleVista = document.getElementById('btn-toggle-vista-envios');
    const actualizarBotonVista = () => {
        if (!btnToggleVista) return;
        btnToggleVista.innerText = modoVistaMisEnvios === 'tabla' ? '🎫 Vista Tarjetas' : '📋 Vista Tabla';
        document.getElementById('contenedor-tabla-mis-envios').style.display = modoVistaMisEnvios === 'tabla' ? 'block' : 'none';
        document.getElementById('contenedor-cards-mis-envios').style.display = modoVistaMisEnvios === 'cards' ? 'grid' : 'none';
    };
    actualizarBotonVista();

    if (btnToggleVista) {
        btnToggleVista.addEventListener('click', () => {
            modoVistaMisEnvios = modoVistaMisEnvios === 'tabla' ? 'cards' : 'tabla';
            localStorage.setItem('vista_mis_envios', modoVistaMisEnvios);
            actualizarBotonVista();
            renderTablaMisEnvios();
        });
    }

    // Fijar / Ocultar Panel de Telemetría
    const btnPinTel = document.getElementById('btn-pin-telemetry');
    const panelTel = document.getElementById('telemetry-panel');
    const actualizarUIiette = () => {
        if (!panelTel || !btnPinTel) return;
        panelTel.style.display = mostrarPanelTelemetria ? 'grid' : 'none';
        btnPinTel.classList.toggle('unpinned', !mostrarPanelTelemetria);
    };
    actualizarUIiette();

    if (btnPinTel) {
        btnPinTel.addEventListener('click', () => {
            mostrarPanelTelemetria = !mostrarPanelTelemetria;
            localStorage.setItem('pin_telemetria', mostrarPanelTelemetria);
            actualizarUIiette();
        });
    }
    
    // Búsqueda Universal Mis Envíos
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

    document.querySelectorAll('.filter-select, .filter-input').forEach(elem => {
        elem.addEventListener('change', (e) => {
            const filterType = e.target.getAttribute('data-filter');
            misEnviosFilters.avanzados[filterType] = e.target.value;
            currentPageMisEnvios = 1;
            updateActiveFiltersUI();
            renderTablaMisEnvios();
        });
    });

    // Listeners Filtros Rápidos Estado
    document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.quick-filter-btn').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            misEnviosFilters.quickEstado = e.currentTarget.getAttribute('data-estado');
            currentPageMisEnvios = 1;
            renderTablaMisEnvios();
        });
    });

    // Listeners Filtros Rápidos Vía (Todos / Aéreo / Terrestre)
    document.querySelectorAll('.via-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.via-filter-btn').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            misEnviosFilters.quickVia = e.currentTarget.getAttribute('data-via');
            currentPageMisEnvios = 1;
            renderTablaMisEnvios();
        });
    });

    // Histórico
    document.getElementById('show-historico').addEventListener('change', (e) => { itemsPerPageHistorico = parseInt(e.target.value); currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-filtrar-historico').addEventListener('click', () => { currentPageHistorico = 1; renderTablaHistorico(); });
    const searchHist = document.getElementById('search-historico');
    if (searchHist) searchHist.addEventListener('input', () => { currentPageHistorico = 1; renderTablaHistorico(); });
    document.getElementById('btn-exportar-excel').addEventListener('click', () => exportarHistorico(true));
    const btnExpCsv = document.getElementById('btn-exportar-csv');
    if (btnExpCsv) btnExpCsv.addEventListener('click', () => exportarHistorico(false));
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
    if (page < 1) return;
    currentPageMisEnvios = page;
    renderTablaMisEnvios();
};

function renderTablaMisEnvios() {
    const tbody = document.getElementById('tablaMisEnviosBody');
    const cardsContainer = document.getElementById('contenedor-cards-mis-envios');
    tbody.innerHTML = '';
    if (cardsContainer) cardsContainer.innerHTML = '';
    
    let guiasActivas = obtenerGuiasPermitidasPorRol(false);

    // Mapeo general ("Activo" o "Registrado" = "en camino")
    guiasActivas = guiasActivas.map(g => {
        let estadoReal = (g.estado || 'Activo').toLowerCase();
        g._estadoMapeado = (estadoReal === 'activo' || estadoReal === 'en camino' || estadoReal === 'registrado') ? 'en camino' : estadoReal;
        return g;
    });

    // Actualizar Contadores de Telemetría y Chips de Vía (como en mis_envios_screen.dart)
    const totalCount = guiasActivas.length;
    const aereosCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'AÉREO').length;
    const terrestresCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'TERRESTRE').length;
    const enVueloCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'AÉREO' && g._estadoMapeado === 'en camino').length;
    const enCarreteraCount = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === 'TERRESTRE' && g._estadoMapeado === 'en camino').length;
    const completadosCount = guiasActivas.filter(g => g._estadoMapeado === 'completado').length;

    if (document.getElementById('tel-en-vuelo')) document.getElementById('tel-en-vuelo').innerText = enVueloCount;
    if (document.getElementById('tel-en-carretera')) document.getElementById('tel-en-carretera').innerText = enCarreteraCount;
    if (document.getElementById('tel-completados')) document.getElementById('tel-completados').innerText = completadosCount;

    if (document.getElementById('chip-via-todos')) document.getElementById('chip-via-todos').innerText = `Todos (${totalCount})`;
    if (document.getElementById('chip-via-aereo')) document.getElementById('chip-via-aereo').innerText = `✈️ Aéreo (${aereosCount})`;
    if (document.getElementById('chip-via-terrestre')) document.getElementById('chip-via-terrestre').innerText = `🚛 Terrestre (${terrestresCount})`;

    // 1. Filtro Rápido por Estado
    if (misEnviosFilters.quickEstado !== 'Todos') {
        const targetEstado = misEnviosFilters.quickEstado.toLowerCase();
        guiasActivas = guiasActivas.filter(g => g._estadoMapeado === targetEstado);
    }

    // 2. Filtro Rápido por Vía (Aéreo / Terrestre)
    if (misEnviosFilters.quickVia !== 'Todos') {
        const targetVia = misEnviosFilters.quickVia.toUpperCase();
        guiasActivas = guiasActivas.filter(g => (g.tipo_envio || '').toUpperCase() === targetVia);
    }

    // 3. Filtros Avanzados
    const adv = misEnviosFilters.avanzados;
    if (adv.origen) guiasActivas = guiasActivas.filter(g => g.sucursal === adv.origen);
    if (adv.destino) guiasActivas = guiasActivas.filter(g => getDisplayDestino(g) === adv.destino);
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
            const destino = getDisplayDestino(guia).toLowerCase();
            const transporte = (guia.transporte || '').toLowerCase();
            const contenido = (guia.descripcion_contenido || '').toLowerCase();
            const fecha = new Date(guia.fecha_registro).toLocaleDateString().toLowerCase();
            const estadoMap = guia._estadoMapeado;

            return numGuia.includes(sq) || origen.includes(sq) || destino.includes(sq) ||
                   transporte.includes(sq) || contenido.includes(sq) || fecha.includes(sq) || estadoMap.includes(sq);
        });
    }

    if (guiasActivas.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No se encontraron registros con los filtros aplicados.</td></tr>';
        if (cardsContainer) cardsContainer.innerHTML = '<div style="grid-column: 1/-1; text-align:center; padding: 40px; color: var(--text-muted); font-weight: 700;">No se encontraron resultados.</div>';
        document.getElementById('pag-mis-envios').innerHTML = '';
        return;
    }

    const start = (currentPageMisEnvios - 1) * itemsPerPageMisEnvios;
    const end = start + itemsPerPageMisEnvios;
    const itemsAMostrar = guiasActivas.slice(start, end);

    itemsAMostrar.forEach((guia) => {
        const numGuia = guia.numero_guia || guia.id.substring(0, 8).toUpperCase();
        const fecha = new Date(guia.fecha_registro).toLocaleDateString();
        const destStr = getDisplayDestino(guia);
        const piezasStr = pluralizarEmpaque(guia.cantidad, guia.tipo_empaque);
        const isAereo = (guia.tipo_envio || '').toUpperCase() === 'AÉREO';
        const viaBadgeHTML = guia.tipo_envio ? `<span class="via-badge">${isAereo ? '✈️ Vía Aérea' : '🚛 Vía ' + guia.tipo_envio}</span>` : '';

        const isCompletado = guia._estadoMapeado === 'completado';
        const currentUserEmail = userSession?.user?.email;
        const isOwner = userSession && (guia.user_id === userSession.user.id || guia.creado_por === currentUserEmail);
        const isAdmin = esUsuarioAdmin();
        const canEdit = isOwner || isAdmin;
        
        let badgeEnvio = '<span class="badge badge-warning badge-live">En Camino</span>';
        if (!isCompletado && guia.gps_activo) {
            badgeEnvio += ' <span class="badge" style="background:#00E5FF; color:#0B1120; margin-left:4px;">📡 GPS EN VIVO</span>';
        }
        if (isCompletado) badgeEnvio = '<span class="badge badge-success">Completado</span>';

        let opcionesDesplegables = `<a href="#" class="btn-accion-ver" data-id="${guia.id}">👁️ Ver Detalle</a>`;
        
        if (isCompletado) {
            if (isAdmin) {
                opcionesDesplegables += `<a href="#" onclick="revertirGuia('${guia.id}'); return false;">↩️ Revertir a En Camino</a>`;
            } else {
                opcionesDesplegables += `
                    <span style="padding: 8px 15px; color: #999; font-size: 12px; display: flex; align-items: center; gap: 8px; cursor: not-allowed;">
                        🔒 Completado / Bloqueado
                    </span>
                `;
            }
        } else if (!canEdit) {
            opcionesDesplegables += `<a href="#" onclick="marcarCompletado('${guia.id}'); return false;">✅ Recibir y Completar</a>`;
        } else {
            opcionesDesplegables += `
                <a href="#" onclick="editarGuia('${guia.id}'); return false;">✏️ Editar</a>
                <a href="#" onclick="eliminarGuia('${guia.id}'); return false;">🗑️ Eliminar</a>
                <a href="#" onclick="marcarCompletado('${guia.id}'); return false;">✅ Marcar Completado</a>
            `;
        }

        const botonesAccionHTML = `
            <div class="btn-group dropdown" style="margin-right: 6px;" onclick="event.stopPropagation();">
                <button class="btn btn-info btn-sm btn-accion-ver" data-id="${guia.id}" title="Ver Detalle">👁️</button>
                <button class="btn btn-info btn-sm" onclick="toggleDropdown(event)">▼</button>
                <div class="dropdown-menu">${opcionesDesplegables}</div>
            </div>
            <div class="btn-group dropdown" onclick="event.stopPropagation();">
                <button class="btn btn-danger btn-sm btn-accion-preview-pdf" data-id="${guia.id}" title="Vista Previa / Imprimir">📄</button>
                <button class="btn btn-danger btn-sm" onclick="toggleDropdown(event)">▼</button>
                <div class="dropdown-menu" style="right: 0; left: auto; min-width: 175px;">
                    <a href="#" class="btn-accion-preview-pdf" data-id="${guia.id}">👁️ Vista Previa Etiqueta</a>
                    <a href="#" class="btn-accion-ver-pdf" data-id="${guia.id}">🖨️ Imprimir Directo</a>
                </div>
            </div>
        `;

        // 1. Fila para Modo Tabla
        const tr = document.createElement('tr');
        let checkboxTablaHTML = '';
        if (!isCompletado && !guia.gps_activo) {
            checkboxTablaHTML = `<input type="checkbox" class="chk-seleccionar-guia" data-id="${guia.id}" style="width:16px; height:16px; accent-color: var(--bg-sidebar); cursor: pointer; margin-right: 8px;" title="Seleccionar para Multi-GPS">`;
        }
        
        tr.innerHTML = `
            <td style="display: flex; align-items: center;">${checkboxTablaHTML} <b>#${numGuia}</b></td>
            <td>${guia.sucursal || '-'}</td>
            <td><b>${destStr}</b></td>
            <td><div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;"><span>${guia.transporte || '-'}</span>${viaBadgeHTML}</div></td>
            <td>
                <div style="font-weight:800; font-size:13px;">${guia.descripcion_contenido || 'S/D'}</div>
                <div style="font-size:11px; color:var(--text-muted); font-weight:700;">${piezasStr}</div>
            </td>
            <td>${fecha}</td>
            <td>${badgeEnvio}</td>
            <td style="white-space: nowrap;">${botonesAccionHTML}</td>
        `;
        tbody.appendChild(tr);

        // 2. Tarjeta para Modo Aerolínea (Idéntica a la App Móvil)
        if (cardsContainer) {
            const card = document.createElement('div');
            card.className = 'airline-card';
            card.onclick = (e) => {
                // Evitar que el clic en el checkbox abra el detalle
                if (e.target.classList.contains('chk-seleccionar-guia')) return;
                mostrarDetalle(guia.id);
            };
            
            // Checkbox para selección rápida en panel (solo si está en camino y no tiene GPS activo)
            let checkboxHTML = '';
            if (!isCompletado && !guia.gps_activo) {
                checkboxHTML = `<input type="checkbox" class="chk-seleccionar-guia" data-id="${guia.id}" style="width:18px; height:18px; accent-color: var(--bg-sidebar); cursor: pointer;" title="Seleccionar para Multi-GPS">`;
            }

            const routeStatusText = isCompletado ? 'Completado' : (isAereo ? 'En Vuelo' : 'En Carretera');
            const routeIcon = isCompletado ? '✅' : (isAereo ? '✈️' : '🚚');
            const routeColor = isCompletado ? '#00C853' : '#1CBCEC';

            card.innerHTML = `
                <div>
                    <div class="airline-card-header">
                        <div class="airline-guia-num" style="display: flex; align-items: center; gap: 8px;">
                            ${checkboxHTML} 🎫 ${numGuia}
                        </div>
                        <div style="display:flex; align-items:center; gap:6px;">
                            ${viaBadgeHTML}
                            ${badgeEnvio}
                        </div>
                    </div>
                    <div class="airline-route-box">
                        <div class="route-point">
                            <div class="rp-label">ORIGEN</div>
                            <div class="rp-city">${guia.sucursal || 'Santa Cruz'}</div>
                            <div class="rp-date">${fecha}</div>
                        </div>
                        <div class="route-center">
                            <div class="rc-status" style="color:${routeColor};">${routeStatusText}</div>
                            <div class="rc-line">
                                <hr style="border-color:${routeColor};">
                                <span>${routeIcon}</span>
                                <hr style="border-color:${routeColor};">
                            </div>
                            <div class="rc-qty">${piezasStr}</div>
                        </div>
                        <div class="route-point right">
                            <div class="rp-label">DESTINO</div>
                            <div class="rp-city">${destStr}</div>
                            <div class="rp-date">${guia.descripcion_contenido || ''}</div>
                        </div>
                    </div>
                </div>
                <div class="airline-card-footer">
                    <div class="airline-transporte">🚛 ${guia.transporte || 'S/T'}</div>
                    <div>${botonesAccionHTML}</div>
                </div>
            `;
            cardsContainer.appendChild(card);
        }
    });

    document.querySelectorAll('.btn-accion-ver').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); mostrarDetalle(e.currentTarget.getAttribute('data-id')); }));
    document.querySelectorAll('.btn-accion-preview-pdf').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); abrirVistaPreviaTicket(e.currentTarget.getAttribute('data-id')); }));
    document.querySelectorAll('.btn-accion-ver-pdf').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); imprimirGuia(e.currentTarget.getAttribute('data-id')); }));

    document.getElementById('pag-mis-envios').innerHTML = generarPaginacionHTML(guiasActivas.length, currentPageMisEnvios, itemsPerPageMisEnvios, 'cambiarPaginaMisEnvios');
}

// ==========================================
// HISTÓRICO Y EXPORTACIÓN (EXCEL Y CSV)
// ==========================================
window.cambiarPaginaHistorico = function(page) {
    if (page < 1) return;
    currentPageHistorico = page;
    renderTablaHistorico();
};

function filtrarHistorico() {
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

function renderTablaHistorico() {
    const tbody = document.getElementById('tablaHistoricoBody');
    if (!tbody) return;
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

    document.getElementById('pag-historico').innerHTML = generarPaginacionHTML(datosFiltrados.length, currentPageHistorico, itemsPerPageHistorico, 'cambiarPaginaHistorico');
}

function exportarHistorico(comoExcel = true) {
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

function descargarArchivoSheetJS(jsonData, prefix, comoExcel) {
    const ws = XLSX.utils.json_to_sheet(jsonData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Datos");
    
    const ahora = new Date();
    const fechaStr = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}_${String(ahora.getHours()).padStart(2, '0')}-${String(ahora.getMinutes()).padStart(2, '0')}`;
    const ext = comoExcel ? 'xlsx' : 'csv';
    XLSX.writeFile(wb, `${prefix}_${fechaStr}.${ext}`, { bookType: ext });
}

// ==========================================
// ACCIONES CRUD SOBRE GUÍAS (COMPLETAR, REVERTIR, EDITAR, ELIMINAR)
// ==========================================
window.marcarCompletado = async function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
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
        if (guiaTransmitiendoId === id) {
            await window.detenerTransmisionGPS();
        }

        const { error } = await supabaseClient.from('guias').update({ 
            estado: 'COMPLETADO', 
            gps_activo: false, // Desactivar señal
            velocidad_kmh: 0,
            observaciones: observaciones,
            modificado_por: userSession.user.email, 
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

window.revertirGuia = async function(id) {
    if (!esUsuarioAdmin()) {
        alert('🔒 Solo un Administrador puede revertir una guía completada.');
        return;
    }
    if (!confirm('¿Estás seguro de revertir esta guía al estado "En Camino"?')) return;

    try {
        const { error } = await supabaseClient.from('guias').update({
            estado: 'Activo',
            modificado_por: userSession.user.email,
            fecha_modificacion: new Date().toISOString()
        }).eq('id', id);
        if (error) throw error;
        cargarGuias();
    } catch (err) {
        alert('Error al revertir guía: ' + err.message);
    }
};

window.eliminarGuia = async function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const currentUserEmail = userSession?.user?.email;
    const isOwner = userSession && (guia.user_id === userSession.user.id || guia.creado_por === currentUserEmail);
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
            modificado_por: userSession.user.email,
            fecha_modificacion: new Date().toISOString()
        }).eq('id', id);
        if(error) throw error; 
        cargarGuias();
    } catch(err) { alert('Error: ' + err.message); }
};

window.editarGuia = function(id) {
    const guia = listaDeGuias.find(g => g.id === id);
    if(!guia) return;

    const currentUserEmail = userSession?.user?.email;
    const isOwner = userSession && (guia.user_id === userSession.user.id || guia.creado_por === currentUserEmail);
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

    entregasArray = guia.numero_entrega ? guia.numero_entrega.split(/[\s,]+/).map(s => s.trim()).filter(Boolean) : [];
    traspasosArray = guia.numero_traspaso ? guia.numero_traspaso.split(/[\s,]+/).map(s => s.trim()).filter(Boolean) : [];
    renderTags('entrega');
    renderTags('traspaso');
    
    document.getElementById('alerta_pdf_entrega').style.display = 'none';
    document.getElementById('alerta_pdf_traspaso').style.display = 'none';

    aplicarReglasTransporte();

    document.getElementById('titulo-form-registro').innerText = 'Editar Guía N° ' + (guia.numero_guia || '');
    document.getElementById('btn-guardar-guia').innerText = 'Actualizar Guía';
    
    switchView('view-registro-guia');
};

function ensureOptionExists(selectId, value) {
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

function initRegistroFormListeners() {
    const registroForm = document.getElementById('registroGuiaForm');
    if (registroForm) registroForm.addEventListener('submit', manejarEnvioGuia);
}

async function manejarEnvioGuia(e) {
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
            const fileNameE = `entrega_${Date.now()}_${fileEntrega.name.replace(/\s+/g, '_')}`;
            const { error: errorE } = await supabaseClient.storage.from('archivos_guias').upload(fileNameE, fileEntrega);
            if (errorE) throw errorE;
            urlPdfEntrega = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileNameE).data.publicUrl;
        }

        if (fileTraspaso) {
            const fileNameT = `traspaso_${Date.now()}_${fileTraspaso.name.replace(/\s+/g, '_')}`;
            const { error: errorT } = await supabaseClient.storage.from('archivos_guias').upload(fileNameT, fileTraspaso);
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
            datosGuia.modificado_por = userSession.user.email;
            datosGuia.fecha_modificacion = new Date().toISOString();
            result = await supabaseClient.from('guias').update(datosGuia).eq('id', editandoId);
        } else {
            datosGuia.user_id = userSession.user.id;
            datosGuia.creado_por = userSession.user.email;
            datosGuia.estado = 'Activo';
            result = await supabaseClient.from('guias').insert([datosGuia]);
        }

        if (result.error) throw result.error;

        alert(editandoId ? '✅ ¡Guía actualizada correctamente!' : '✅ ¡Tu guía se registró correctamente!');
        document.getElementById('registroGuiaForm').reset();
        
        entregasArray = []; traspasosArray = [];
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

// ==========================================
// VISTA DETALLE DE GUÍA
// ==========================================
function mostrarDetalle(idGuia) {
    const guia = listaDeGuias.find(g => g.id === idGuia);
    if(!guia) return;
    guiaActualDetalleId = idGuia;
    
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
function obtenerLogoTransporte(transporte) {
    if (!transporte) return '';
    const t = transporte.toLowerCase();
    if (t.includes('bc') || t.includes('plus')) return 'logo-bcplus.png';
    if (t.includes('kolla')) return 'logo-kolla.png';
    if (t.includes('osyuaa') || t.includes('moxbor')) return 'logo-osyuaa.png';
    if (t.includes('thunupa') || t.includes('thunuppa') || t.includes('xpress')) return 'logo-thunupa.png';
    return '';
}

function generarTemplateTicket(guia) {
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

function renderizarBarcodesEnContenedor(contenedor) {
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

function initPreviewModalListeners() {
    const modal = document.getElementById('modal-preview-ticket');
    const btnClose = document.getElementById('btn-close-preview');
    const btnConfirmPrint = document.getElementById('btn-confirm-print');
    const btnDetPreview = document.getElementById('btn-det-preview-ticket');

    if (btnClose) btnClose.addEventListener('click', () => modal.classList.remove('show'));
    if (btnConfirmPrint) {
        btnConfirmPrint.addEventListener('click', () => {
            if (guiaActualDetalleId) imprimirGuia(guiaActualDetalleId);
        });
    }
    if (btnDetPreview) {
        btnDetPreview.addEventListener('click', () => {
            if (guiaActualDetalleId) abrirVistaPreviaTicket(guiaActualDetalleId);
        });
    }
}

window.abrirVistaPreviaTicket = function(idGuia) {
    const guia = listaDeGuias.find(g => g.id === idGuia);
    if (!guia) return;
    guiaActualDetalleId = idGuia;

    const template = generarTemplateTicket(guia);
    const body = document.getElementById('preview-tickets-body');
    body.innerHTML = `<div class="print-container">${template}${template}${template}</div>`;
    renderizarBarcodesEnContenedor(body);

    document.getElementById('modal-preview-ticket').classList.add('show');
};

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

if ('serviceWorker' in navigator) {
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

// ========================================================
// MÓDULO DASHBOARD DE ENVÍOS BLINDADO (CON RLS Y TOTAL CENTRAL)
// ========================================================
(function() {
    let chartAnilloInstance = null;
    let chartTransporteInstance = null;
    let datosDashboardCrudos = [];

    window.marcarTodosFiltro = function(listId, check) {
        const list = document.getElementById(listId);
        if(!list) return;
        list.querySelectorAll('input[type="checkbox"]').forEach(chk => {
            if (chk.parentElement.style.display !== 'none') chk.checked = check;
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
                document.querySelectorAll('.custom-select-body').forEach(b => { if(b !== body) b.classList.remove('show'); });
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

    window.cargarDatosDashboard = async function() {
        try {
            const { data, error } = await supabaseClient.from('guias').select('*');
            if (error) throw error;
            
            let filtradosBase = (data || []).filter(g => (g.estado || '').toLowerCase() !== 'eliminado');

            // RLS para Transportista en Dashboard
            if (esUsuarioTransportista() && userSession) {
                const allowed = getTransporteNameByEmail(userSession.user.email) || perfilUsuario?.proveedores_transporte?.nombre_empresa;
                if (allowed) {
                    filtradosBase = filtradosBase.filter(g => (g.transporte || '').toLowerCase() === allowed.toLowerCase());
                }
            }

            datosDashboardCrudos = filtradosBase;

            const meses = [...new Set(datosDashboardCrudos.map(d => {
                if(!d.fecha_registro) return "Desconocido"; 
                return new Date(d.fecha_registro).toLocaleString('es-ES', { month: 'long', year: 'numeric' });
            }))];
            const transportes = [...new Set(datosDashboardCrudos.map(d => d.transporte).filter(Boolean))];
            const destinos = [...new Set(datosDashboardCrudos.map(d => getDisplayDestino(d)).filter(d => d && d !== 'N/A'))]; 
            const tiposEnvio = [...new Set(datosDashboardCrudos.map(d => d.tipo_envio).filter(Boolean))];

            popularListaCortina('list-mes', meses);
            popularListaCortina('list-transporte', transportes);
            popularListaCortina('list-destino', destinos);
            popularListaCortina('list-tipo-envio', tiposEnvio);

            window.procesarDashboard();
        } catch (err) {
            console.error("Error en Dashboard:", err);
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
            let matchDest = destSelec.length === 0 || destSelec.includes(getDisplayDestino(d)); 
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
                    backgroundColor: ['#00E5FF', '#2A3439'], 
                    borderColor: ['#162032', '#162032'],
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
                        font: { family: 'Nunito', weight: '900', size: 13 },
                        formatter: (value, ctx) => {
                            let sum = ctx.chart.data.datasets[0].data.reduce((a, b) => a + b, 0);
                            if(sum === 0 || value === 0) return "";
                            return (value * 100 / sum).toFixed(1) + "%"; 
                        },
                        backgroundColor: (context) => context.dataset.backgroundColor[context.dataIndex],
                        borderRadius: 6,
                        padding: 4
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
                    backgroundColor: 'rgba(0, 229, 255, 0.85)', 
                    borderColor: '#00E5FF', 
                    borderWidth: 1,
                    borderRadius: 6, 
                    barThickness: 38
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
                    setTimeout(() => window.cargarDatosDashboard(), 100);
                }
            });
        });
    });
})();

// =========================================================================
// MÓDULO DE RASTREO GPS REAL (VISTA SUPERIOR UBER/YANGO + GOOGLE MAPS TILES)
// =========================================================================
(function() {
    let mapaRastreo = null;
    let capaTiles = null;
    let modoCapaActual = 'nocturno'; // 'nocturno', 'calles', 'satelite'

    let markerOrigen = null;
    let markerDestino = null;
    let markerVehiculo = null;

    // Polilíneas de la ruta y del rastro GPS real
    let lineaRutaPlanificada = null; // Ruta completa Origen -> Destino por calles/carreteras
    let lineaRastroGlow = null;      // Resplandor del rastro GPS real recorrido
    let lineaRastroRecorrido = null; // Línea sólida del rastro GPS real recorrido
    let grupoPuntosRastro = null;    // Puntos exactos reportados por el GPS

    let watchIdActivo = null;
    let guiaTransmitiendoId = null;
    let wakeLockObj = null;
    let ultimoEnvioTimestamp = 0;

    // Canal Realtime Broadcast de Supabase para movimiento instantáneo entre dispositivos
    let gpsBroadcastChannel = null;
    try {
        gpsBroadcastChannel = supabaseClient.channel('gps-live-broadcast');
        gpsBroadcastChannel.on('broadcast', { event: 'ubicacion-camion' }, (payload) => {
            if (payload && payload.payload) {
                procesarCoordenadaRecibida(payload.payload);
            }
        }).subscribe();
    } catch (e) {
        console.warn("Aviso canal broadcast GPS:", e);
    }

    // Cargador dinámico de seguridad por si el navegador tenía en caché un index.html sin Leaflet
    async function asegurarLeafletCargado() {
        if (window.L) return true;
        return new Promise((resolve) => {
            if (!document.querySelector('link[href*="leaflet"]')) {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.css';
                document.head.appendChild(link);
            }
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.js';
            script.onload = () => resolve(Boolean(window.L));
            script.onerror = () => resolve(false);
            document.body.appendChild(script);
        });
    }

    // Diccionario de enlaces cortos de Google Maps y sucursales de Farmacias Chávez / Bolivia
    const ENLACES_CORTOS_CONOCIDOS = {
        'xVKgoSjXbgRk1t7E8': [-17.8188, -63.1678], // CEDIS Parque Industrial Latinoamericano U.V. 107, M19 (Santa Cruz)
        'a8chzDH3MK9BHKpS9': [-17.7548, -63.1768], // Av. Banzer 4to y 5to anillo, Suc. Cristo Redentor (Santa Cruz)
        '58Wa1YXmUwqtSqym6': [-16.5413, -68.0682], // Calle 27 Cota Cota, Zona Sur (La Paz)
        'AysYnedA4Eas9iHH6': [-16.5388, -68.0811]  // Av. Ballivián C/N°16 Suc. Autofarmacia (La Paz)
    };

    const COORDENADAS_REFERENCIA = {
        '36kSnZ9eoKKDDJuZA': [-17.535563, -63.121063], // Actualizado
        'santa cruz': [-17.535563, -63.121063], // Actualizado
        'cristo redentor': [-17.7548, -63.1768],
        'banzer': [-17.7548, -63.1768],
        'cambodromo': [-17.7410, -63.1485],
        'cambódromo': [-17.7410, -63.1485],
        'upb': [-17.8162, -63.2045],
        'radial 17': [-17.8035, -63.2010],
        'equipetrol': [-17.7675, -63.1965],
        'urubo': [-17.7580, -63.2260],
        'urubó': [-17.7580, -63.2260],
        'warnes': [-17.5167, -63.1667],
        'montero': [-17.3387, -63.2505],
        'cotoca': [-17.7539, -62.9969],
        'la guardia': [-17.8925, -63.3311],
        'el torno': [-17.9975, -63.3819],
        'san ignacio': [-16.3667, -60.9500],
        'cota cota': [-16.5413, -68.0682],
        'ballivián': [-16.5388, -68.0811],
        'ballivian': [-16.5388, -68.0811],
        'el alto': [-16.5047, -68.1633],
        '36kSnZ9eoKKDDJuZA': [-17.535563, -63.121063], // Enlace corto CEDIS (Actualizado)
        'santa cruz': [-17.535563, -63.121063], // CEDIS Coordenadas exactas pedidas por el usuario
        'la paz': [-16.5000, -68.1500],
        'cochabamba': [-17.3895, -66.1568],
        'oruro': [-17.9833, -67.1500],
        'sucre': [-19.0333, -65.2627],
        'tarija': [-21.5355, -64.7296],
        'potosí': [-19.5836, -65.7531],
        'potosi': [-19.5836, -65.7531],
        'beni': [-14.8333, -64.9000],
        'trinidad': [-14.8333, -64.9000],
        'pando': [-11.0267, -68.7692],
        'cobija': [-11.0267, -68.7692]
    };

    // Extraer coordenadas exactas desde cualquier URL de Google Maps o texto "lat,lng"
    function extraerCoordenadasGoogleMaps(texto) {
        if (!texto || typeof texto !== 'string') return null;
        const limpio = texto.trim();

        // 1. Revisar si es uno de los enlaces cortos conocidos de Google Maps
        for (const codigo in ENLACES_CORTOS_CONOCIDOS) {
            if (limpio.includes(codigo)) {
                return [...ENLACES_CORTOS_CONOCIDOS[codigo]];
            }
        }

        // 2. Formato exacto de pin de Google Maps (!3dLAT!4dLNG)
        const matchPin = limpio.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
        if (matchPin) {
            return [parseFloat(matchPin[1]), parseFloat(matchPin[2])];
        }

        // 3. Formato de parámetros de búsqueda (?q=LAT,LNG o query=LAT,LNG o ll=LAT,LNG)
        const matchQuery = limpio.match(/[?&](?:q|query|ll|daddr|saddr|destination|origin)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/i);
        if (matchQuery) {
            return [parseFloat(matchQuery[1]), parseFloat(matchQuery[2])];
        }

        // 4. Formato de cámara en URL de Google Maps (@LAT,LNG)
        const matchAt = limpio.match(/@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
        if (matchAt) {
            return [parseFloat(matchAt[1]), parseFloat(matchAt[2])];
        }

        // 5. Par directo de coordenadas en texto (ej: "-17.7833, -63.1821")
        const matchDirecto = limpio.match(/(-?1\d\.\d+|-[29]\.\d+)\s*,\s*(-?6\d\.\d+|-?[57]\d\.\d+)/);
        if (matchDirecto) {
            return [parseFloat(matchDirecto[1]), parseFloat(matchDirecto[2])];
        }

        const matchGenerico = limpio.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
        if (matchGenerico) {
            return [parseFloat(matchGenerico[1]), parseFloat(matchGenerico[2])];
        }

        return null;
    }

    // Geocodificar direcciones nuevas en Bolivia usando OpenStreetMap Nominatim (con caché local)
    async function geocodificarDireccionBolivia(consulta) {
        if (!consulta || consulta.trim().length < 3) return null;
        const cacheKey = 'geo_cache_' + consulta.toLowerCase().trim();
        try {
            const guardado = localStorage.getItem(cacheKey);
            if (guardado) return JSON.parse(guardado);
        } catch (e) {}

        try {
            const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=bo&q=${encodeURIComponent(consulta + ', Bolivia')}`;
            const resp = await fetch(url, { headers: { 'Accept-Language': 'es' } });
            if (resp.ok) {
                const data = await resp.json();
                if (Array.isArray(data) && data.length > 0 && data[0].lat && data[0].lon) {
                    const coords = [parseFloat(data[0].lat), parseFloat(data[0].lon)];
                    try { localStorage.setItem(cacheKey, JSON.stringify(coords)); } catch (e) {}
                    return coords;
                }
            }
        } catch (e) {}
        return null;
    }

    // Resolver las coordenadas exactas de Origen y Destino de una guía
    async function resolverCoordenadasOrigenYDestino(guia) {
        // Verificar si el usuario guardó coordenadas personalizadas de Origen/Destino para esta guía
        let customGuardado = null;
        try {
            const raw = localStorage.getItem('coords_ruta_guia_' + guia.id);
            if (raw) customGuardado = JSON.parse(raw);
        } catch (e) {}

        // Si link_google_maps tiene formato "ORIGEN:lat,lng|DESTINO:lat,lng"
        let origenDesdeLink = null;
        let destinoDesdeLink = null;
        if (guia.link_google_maps && guia.link_google_maps.includes('|')) {
            const partes = guia.link_google_maps.split('|');
            origenDesdeLink = extraerCoordenadasGoogleMaps(partes[0]);
            destinoDesdeLink = extraerCoordenadasGoogleMaps(partes[1]);
        } else {
            destinoDesdeLink = extraerCoordenadasGoogleMaps(guia.link_google_maps);
        }

        // 1. Calcular ORIGEN
        let coordsOrigen = (customGuardado && customGuardado.origen)
            || origenDesdeLink
            || extraerCoordenadasGoogleMaps(guia.sucursal);

        if (!coordsOrigen) {
            const sucKey = (guia.sucursal || 'Santa Cruz').toLowerCase().trim();
            for (const k in COORDENADAS_REFERENCIA) {
                if (sucKey.includes(k)) {
                    coordsOrigen = [...COORDENADAS_REFERENCIA[k]];
                    break;
                }
            }
        }
        if (!coordsOrigen) {
            coordsOrigen = await geocodificarDireccionBolivia(guia.sucursal || 'Santa Cruz de la Sierra');
        }
        if (!coordsOrigen) coordsOrigen = [-17.535563, -63.121063]; // Default CEDIS Santa Cruz

        // 2. Calcular DESTINO
        let coordsDestino = (customGuardado && customGuardado.destino)
            || destinoDesdeLink
            || extraerCoordenadasGoogleMaps(guia.direccion)
            || extraerCoordenadasGoogleMaps(getDisplayDestino(guia));

        if (!coordsDestino) {
            const textoBusqueda = `${guia.direccion || ''} ${getDisplayDestino(guia) || ''}`.toLowerCase().trim();
            // Primero buscar por dirección específica en nuestro diccionario
            for (const k in COORDENADAS_REFERENCIA) {
                if (k !== 'santa cruz' && k !== 'la paz' && k !== 'cochabamba' && textoBusqueda.includes(k)) {
                    coordsDestino = [...COORDENADAS_REFERENCIA[k]];
                    break;
                }
            }
            // Si hay una dirección escrita que no está en el diccionario, geocodificarla en Bolivia
            if (!coordsDestino && guia.direccion && guia.direccion.trim() !== '') {
                coordsDestino = await geocodificarDireccionBolivia(`${guia.direccion}, ${getDisplayDestino(guia)}`);
            }
            // Si no, buscar por ciudad de destino
            if (!coordsDestino) {
                const ciudadDest = (getDisplayDestino(guia) || '').toLowerCase().trim();
                for (const k in COORDENADAS_REFERENCIA) {
                    if (ciudadDest.includes(k)) {
                        coordsDestino = [...COORDENADAS_REFERENCIA[k]];
                        break;
                    }
                }
            }
        }

        if (!coordsDestino) {
            coordsDestino = [-17.7833, -63.1821];
        }

        // Si Origen y Destino caen exactamente en el mismo punto por defecto (ej. ambos "Santa Cruz" sin dirección),
        // situamos el destino en Suc. Centro / Cristo Redentor para que se aprecie la ruta hasta que ajusten el pin
        if (Math.abs(coordsOrigen[0] - coordsDestino[0]) < 0.0005 && Math.abs(coordsOrigen[1] - coordsDestino[1]) < 0.0005) {
            coordsDestino = [-17.7833, -63.1821];
        }

        return { coordsOrigen, coordsDestino };
    }

    // Gestión del rastro GPS real recorrido
    function obtenerRastroRealGuia(guiaId, coordsOrigen, guiaObj) {
        let rastro = [];
        try {
            const raw = localStorage.getItem('rastro_real_gps_' + guiaId);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) rastro = parsed;
            }
        } catch (e) {}

        if (rastro.length === 0) {
            rastro.push(coordsOrigen);
        } else {
            rastro[0] = coordsOrigen;
        }

        if (guiaObj && guiaObj.latitud_actual != null && guiaObj.longitud_actual != null) {
            const lat = parseFloat(guiaObj.latitud_actual);
            const lng = parseFloat(guiaObj.longitud_actual);
            const ult = rastro[rastro.length - 1];
            if (!ult || calcularDistanciaKm(ult[0], ult[1], lat, lng) > 0.005) {
                rastro.push([lat, lng]);
            }
        }
        return rastro;
    }

    function registrarPuntoGpsRealEnRastro(guiaId, lat, lng, coordsOrigen) {
        const rastro = obtenerRastroRealGuia(guiaId, coordsOrigen, null);
        const ult = rastro[rastro.length - 1];
        if (!ult || calcularDistanciaKm(ult[0], ult[1], lat, lng) > 0.005) {
            rastro.push([lat, lng]);
            if (rastro.length > 500) rastro.splice(1, 1); // Conservar origen y últimos 499 puntos
            try {
                localStorage.setItem('rastro_real_gps_' + guiaId, JSON.stringify(rastro));
            } catch (e) {}
        }
        return rastro;
    }

    // Fórmula Haversine para distancia en km
    function calcularDistanciaKm(lat1, lon1, lat2, lon2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
    }

    // Calcular ángulo de orientación (rumbo en grados: 0° = Norte/Arriba, 90° = Este/Derecha)
    function calcularRumboGrados(lat1, lon1, lat2, lon2) {
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const y = Math.sin(dLon) * Math.cos(lat2 * Math.PI / 180);
        const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
                  Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos(dLon);
        const brng = Math.atan2(y, x) * 180 / Math.PI;
        return (brng + 360) % 360;
    }

    // Obtener ruta real por calles/carreteras (OSRM público, sin API Key)
    async function obtenerRutaCarreteraOSRM(puntosCoord) {
        try {
            const coordString = puntosCoord.map(p => `${p[1]},${p[0]}`).join(';');
            const url = `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson`;
            const resp = await fetch(url);
            if (!resp.ok) throw new Error('OSRM status ' + resp.status);
            const data = await resp.json();
            if (data.routes && data.routes.length > 0) {
                const coordsGeo = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
                const distKm = data.routes[0].distance / 1000;
                const durMin = Math.ceil(data.routes[0].duration / 60);
                return { coords: coordsGeo, distKm, durMin };
            }
        } catch (e) {
            console.warn("Usando trazado directo de respaldo:", e);
        }
        return null;
    }

    // =========================================================================
    // 1. ÍCONO DEL CAMIÓN VISTO DESDE LA PARTE SUPERIOR (VISTA CENITAL 3D)
    // =========================================================================
    function crearIconoVehiculoVistaSuperior(guia, rumboGrados = 0, gpsEnVivo = false) {
        const isAereo = (guia.tipo_envio || '').toUpperCase() === 'AÉREO';
        const numGuia = guia.numero_guia || '';
        const badgeTexto = gpsEnVivo ? `📡 #${numGuia}` : `🚛 #${numGuia}`;

        // SVG de Camión Logístico visto desde ARRIBA (0 grados apunta hacia arriba/Norte)
        const svgVistaSuperior = isAereo
            ? `<svg width="46" height="46" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                 <path d="M24 3L27 16L43 22V26L27 23L26 37L33 42V45L24 43L15 45V42L22 37L21 23L5 26V22L21 16L24 3Z" fill="#FFFFFF" stroke="#00E5FF" stroke-width="2.2" stroke-linejoin="round"/>
               </svg>`
            : `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                 <!-- Haces de luz delanteros (faros) -->
                 <polygon points="14,7 10,0 18,0" fill="rgba(0, 229, 255, 0.45)" />
                 <polygon points="34,7 30,0 38,0" fill="rgba(0, 229, 255, 0.45)" />
                 <!-- Espejos retrovisores laterales -->
                 <rect x="6" y="12" width="4" height="2.5" rx="1" fill="#0F172A" stroke="#00E5FF" stroke-width="1"/>
                 <rect x="38" y="12" width="4" height="2.5" rx="1" fill="#0F172A" stroke="#00E5FF" stroke-width="1"/>
                 <!-- Ruedas vistas desde arriba (sobresaliendo levemente del chasis) -->
                 <rect x="8" y="10" width="3" height="6" rx="1" fill="#0B1120"/>
                 <rect x="37" y="10" width="3" height="6" rx="1" fill="#0B1120"/>
                 <rect x="7.5" y="26" width="3" height="7" rx="1" fill="#0B1120"/>
                 <rect x="37.5" y="26" width="3" height="7" rx="1" fill="#0B1120"/>
                 <rect x="7.5" y="35" width="3" height="7" rx="1" fill="#0B1120"/>
                 <rect x="37.5" y="35" width="3" height="7" rx="1" fill="#0B1120"/>
                 <!-- Cabina delantera del camión (Vista superior) -->
                 <rect x="11" y="6" width="26" height="15" rx="5" fill="#1CBCEC" stroke="#0F172A" stroke-width="1.8"/>
                 <!-- Parabrisas panorámico curvo visto desde arriba -->
                 <path d="M13.5 11.5 C17 9, 31 9, 34.5 11.5 L33 16 C28 14.8, 20 14.8, 15 16 Z" fill="#0F172A" stroke="#E2E8F0" stroke-width="0.8"/>
                 <!-- Líneas aerodinámicas del capó -->
                 <line x1="18" y1="7" x2="19" y2="10" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
                 <line x1="30" y1="7" x2="29" y2="10" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
                 <!-- Furgón / Caja térmica de carga (Vista superior del techo) -->
                 <rect x="9.5" y="19" width="29" height="25" rx="3" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
                 <!-- Franja central corporativa en el techo del furgón -->
                 <rect x="21.5" y="20.5" width="5" height="22" rx="1.5" fill="#1CBCEC" opacity="0.9"/>
                 <!-- Nervaduras estructurales del techo del furgón -->
                 <line x1="11.5" y1="25" x2="36.5" y2="25" stroke="#CBD5E1" stroke-width="1.2"/>
                 <line x1="11.5" y1="31.5" x2="36.5" y2="31.5" stroke="#CBD5E1" stroke-width="1.2"/>
                 <line x1="11.5" y1="38" x2="36.5" y2="38" stroke="#CBD5E1" stroke-width="1.2"/>
                 <!-- Luces de freno traseras -->
                 <rect x="11.5" y="42.5" width="5" height="2" rx="0.8" fill="#FF3B30"/>
                 <rect x="31.5" y="42.5" width="5" height="2" rx="0.8" fill="#FF3B30"/>
               </svg>`;

        return L.divIcon({
            className: '',
            html: `
                <div class="topdown-truck-wrapper">
                    <div class="topdown-truck-badge">${badgeTexto}</div>
                    <div class="topdown-truck-pulse" style="display: ${gpsEnVivo ? 'block' : 'none'};"></div>
                    <div class="topdown-truck-rotator" style="transform: rotate(${rumboGrados}deg);">
                        ${svgVistaSuperior}
                    </div>
                </div>
            `,
            iconSize: [64, 64],
            iconAnchor: [32, 32]
        });
    }

    // =========================================================================
    // 2. SERVIDOR DE MAPAS 100% LIBRE DE API KEY (GOOGLE MAPS TILES + OSM)
    // =========================================================================
    window.cambiarCapaMapa = function(modo) {
        if (modo) modoCapaActual = modo;
        ['nocturno', 'calles', 'satelite'].forEach(m => {
            const btn = document.getElementById('btn-layer-' + (m === 'nocturno' ? 'dark' : m));
            if (btn) btn.classList.toggle('active', modoCapaActual === m);
        });

        if (!mapaRastreo) return;
        if (capaTiles) mapaRastreo.removeLayer(capaTiles);

        // Usamos el servidor directo de teselas de Google Maps (mt0-mt3.google.com) que NO pide API Key
        let tileUrl = 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es';
        let classNameTile = '';

        if (modoCapaActual === 'nocturno') {
            tileUrl = 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es';
            classNameTile = 'mapa-tiles-nocturno';
        } else if (modoCapaActual === 'satelite') {
            tileUrl = 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=es';
            classNameTile = '';
        }

        capaTiles = L.tileLayer(tileUrl, {
            subdomains: ['0', '1', '2', '3'],
            maxZoom: 20,
            className: classNameTile,
            attribution: 'Mapas &copy; Google / OSM'
        });

        // Respaldo automático a OpenStreetMap oficial si hubiera algún bloqueo de red
        let fallbackActivado = false;
        capaTiles.on('tileerror', function() {
            if (!fallbackActivado && mapaRastreo) {
                fallbackActivado = true;
                mapaRastreo.removeLayer(capaTiles);
                capaTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    maxZoom: 19,
                    className: modoCapaActual === 'nocturno' ? 'mapa-tiles-nocturno' : '',
                    attribution: '&copy; OpenStreetMap'
                }).addTo(mapaRastreo);
            }
        });

        capaTiles.addTo(mapaRastreo);
    };

    // =========================================================================
    // 3. INICIALIZACIÓN Y TRAZADO DE RUTA REAL (ORIGEN -> DESTINO)
    // =========================================================================
    window.inicializarMapaDetalle = async function(guia) {
        if (!guia) return;
        const okLeaflet = await asegurarLeafletCargado();
        if (!okLeaflet) return;

        const contenedor = document.getElementById('mapa-rastreo-guia');
        if (!contenedor) return;

        // Ocultar controles de chofer si la guía está completada
        const panelChofer = document.getElementById('gps-controles-chofer');
        const isComp = (guia.estado || '').toLowerCase() === 'completado';
        if (panelChofer) panelChofer.style.display = isComp ? 'none' : 'flex';

        if (mapaRastreo) {
            mapaRastreo.remove();
            mapaRastreo = null;
            markerVehiculo = null;
        }

        const { coordsOrigen, coordsDestino } = await resolverCoordenadasOrigenYDestino(guia);

        mapaRastreo = L.map('mapa-rastreo-guia', { zoomControl: true }).setView(coordsOrigen, 13);

        // Seleccionar modo nocturno si el tema oscuro está activo, o mantener el elegido
        const isDark = document.body.classList.contains('dark-mode');
        window.cambiarCapaMapa(isDark ? 'nocturno' : 'calles');

        // Crear pines de Origen (CEDIS) y Destino (Bandera) arrastrables para ajuste fino en Google Maps
        const iconOrigen = L.divIcon({
            className: '',
            html: `<div class="uber-pin-endpoint" title="Punto de Origen (Arrastrable)">🏢</div>`,
            iconSize: [36, 36],
            iconAnchor: [18, 18]
        });
        const iconDestino = L.divIcon({
            className: '',
            html: `<div class="uber-pin-endpoint" style="background:#00C853; border-color:#FFFFFF;" title="Punto de Destino (Arrastrable)">🏁</div>`,
            iconSize: [36, 36],
            iconAnchor: [18, 18]
        });

        markerOrigen = L.marker(coordsOrigen, { icon: iconOrigen, draggable: !isComp }).addTo(mapaRastreo)
            .bindPopup(`<b>🏢 Origen:</b> ${guia.sucursal || 'Santa Cruz'}<br><small> Coords: ${coordsOrigen[0].toFixed(5)}, ${coordsOrigen[1].toFixed(5)}</small>`);

        markerDestino = L.marker(coordsDestino, { icon: iconDestino, draggable: !isComp }).addTo(mapaRastreo)
            .bindPopup(`<b>🏁 Destino:</b> ${getDisplayDestino(guia)}<br>${guia.direccion || ''}<br><small>Coords: ${coordsDestino[0].toFixed(5)}, ${coordsDestino[1].toFixed(5)}</small>`);

        // Si el usuario arrastra el pin de Origen o Destino, recalcula la ruta real por calles y guarda la coordenada
        markerOrigen.on('dragend', async () => {
            const p = markerOrigen.getLatLng();
            await guardarCoordenadasPersonalizadasGuia(guia, [p.lat, p.lng], [markerDestino.getLatLng().lat, markerDestino.getLatLng().lng]);
        });
        markerDestino.on('dragend', async () => {
            const p = markerDestino.getLatLng();
            await guardarCoordenadasPersonalizadasGuia(guia, [markerOrigen.getLatLng().lat, markerOrigen.getLatLng().lng], [p.lat, p.lng]);
        });

        await renderizarEstadoGpsEnMapa(guia, true, coordsOrigen, coordsDestino);

        setTimeout(() => {
            if (mapaRastreo) {
                mapaRastreo.invalidateSize();
                window.centrarMapaEnRutaCompleta();
            }
        }, 300);
    };

    async function guardarCoordenadasPersonalizadasGuia(guia, nuevoOrigen, nuevoDestino) {
        try {
            localStorage.setItem('coords_ruta_guia_' + guia.id, JSON.stringify({
                origen: nuevoOrigen,
                destino: nuevoDestino
            }));
            const nuevoLinkMaps = `https://www.google.com/maps/dir/${nuevoOrigen[0].toFixed(6)},${nuevoOrigen[1].toFixed(6)}/${nuevoDestino[0].toFixed(6)},${nuevoDestino[1].toFixed(6)} | ${nuevoOrigen[0].toFixed(6)},${nuevoOrigen[1].toFixed(6)}|${nuevoDestino[0].toFixed(6)},${nuevoDestino[1].toFixed(6)}`;
            guia.link_google_maps = `https://www.google.com/maps?q=${nuevoDestino[0].toFixed(6)},${nuevoDestino[1].toFixed(6)}`;
            await supabaseClient.from('guias').update({ link_google_maps: guia.link_google_maps }).eq('id', guia.id);
        } catch (e) {}
        await renderizarEstadoGpsEnMapa(guia, true, nuevoOrigen, nuevoDestino);
    }

    window.configurarCoordenadasGuiaActual = async function() {
        const guia = listaDeGuias.find(g => g.id === guiaActualDetalleId);
        if (!guia) return;
        const { coordsOrigen, coordsDestino } = await resolverCoordenadasOrigenYDestino(guia);

        const inputDest = prompt(
            "📍 Configurar Destino de la Guía (Google Maps):\n\nPega aquí el enlace de Google Maps o las coordenadas (latitud, longitud) del Destino, o arrastra directamente los pines 🏢 y 🏁 en el mapa:",
            `${coordsDestino[0].toFixed(6)}, ${coordsDestino[1].toFixed(6)}`
        );
        if (!inputDest) return;

        const nuevasCoordsDest = extraerCoordenadasGoogleMaps(inputDest) || await geocodificarDireccionBolivia(inputDest);
        if (!nuevasCoordsDest) {
            return alert("⚠️ No se pudieron reconocer las coordenadas. Usa el formato: -17.7833, -63.1821 o pega un link de Google Maps.");
        }

        if (markerDestino) markerDestino.setLatLng(nuevasCoordsDest);
        await guardarCoordenadasPersonalizadasGuia(guia, coordsOrigen, nuevasCoordsDest);
    };

    async function renderizarEstadoGpsEnMapa(guia, ajustarZoom = false, origenPre = null, destinoPre = null) {
        if (!mapaRastreo || !guia) return;

        let coordsOrigen = origenPre;
        let coordsDestino = destinoPre;
        if (!coordsOrigen || !coordsDestino) {
            const resueltas = await resolverCoordenadasOrigenYDestino(guia);
            coordsOrigen = resueltas.coordsOrigen;
            coordsDestino = resueltas.coordsDestino;
        }

        let rastro = [];
        const isCompMapa = (guia.estado || '').toLowerCase() === 'completado';
        
        // Si está completada y tiene ruta_historica en la BD, la priorizamos
        if (isCompMapa && guia.ruta_historica && Array.isArray(guia.ruta_historica) && guia.ruta_historica.length > 0) {
            rastro = guia.ruta_historica;
        } else {
            rastro = obtenerRastroRealGuia(guia.id, coordsOrigen, guia);
        }
        
        const tieneGpsReal = (guia.latitud_actual != null && guia.longitud_actual != null) || rastro.length > 1;
        const coordsVehiculo = (guia.latitud_actual != null && guia.longitud_actual != null)
            ? [parseFloat(guia.latitud_actual), parseFloat(guia.longitud_actual)]
            : coordsOrigen;

        const transmitiendoEstaGuiaLocalmente = guiaTransmitiendoId === guia.id && watchIdActivo !== null;
        const enVivo = Boolean(guia.gps_activo || transmitiendoEstaGuiaLocalmente);

        const btnIniciarGps = document.getElementById('btn-iniciar-gps');
        const btnDetenerGps = document.getElementById('btn-detener-gps');
        if (btnIniciarGps && btnDetenerGps) {
            if (transmitiendoEstaGuiaLocalmente) {
                // Yo estoy transmitiendo en este momento
                btnIniciarGps.style.display = 'none';
                btnDetenerGps.style.display = 'inline-flex';
                btnDetenerGps.innerHTML = '⏹️ Detener GPS';
            } else if (guia.gps_activo) {
                // Alguien más está transmitiendo: desaparece el botón de iniciar
                btnIniciarGps.style.display = 'none';

                // Solo el Administrador puede ver el botón para detener el GPS de otros
                if (typeof esUsuarioAdmin === 'function' && esUsuarioAdmin()) {
                    btnDetenerGps.style.display = 'inline-flex';
                    btnDetenerGps.innerHTML = '⏹️ Forzar Detención (Admin)';
                } else {
                    btnDetenerGps.style.display = 'none';
                }
            } else {
                // El GPS está libre para que cualquiera lo inicie
                btnIniciarGps.style.display = 'inline-flex';
                btnIniciarGps.disabled = false;
                btnIniciarGps.innerHTML = '📡 Compartir mi Ubicación en Vivo (GPS Real)';
                btnIniciarGps.style.opacity = '1';
                btnIniciarGps.style.cursor = 'pointer';
                btnDetenerGps.style.display = 'none';
            }
        }

        // Calcular la ruta real por carretera/calles (OSRM) desde Origen -> Camión -> Destino
        const puntosRuta = tieneGpsReal ? [coordsVehiculo, coordsDestino] : [coordsOrigen, coordsDestino];
        const rutaCalle = await obtenerRutaCarreteraOSRM(puntosRuta);
        const coordsGeometriaRuta = (rutaCalle && rutaCalle.coords && rutaCalle.coords.length > 1)
            ? rutaCalle.coords
            : puntosRuta;

        // Calcular ángulo de rotación (rumbo) del camión visto desde arriba:
        // Si se está moviendo, apunta según los últimos puntos de su rastro; si está en espera, apunta hacia la primera calle de la ruta
        let rumbo = parseFloat(guia.rumbo_actual) || 0;
        if (rastro.length >= 2) {
            const pA = rastro[rastro.length - 2];
            const pB = rastro[rastro.length - 1];
            rumbo = calcularRumboGrados(pA[0], pA[1], pB[0], pB[1]);
        } else if (coordsGeometriaRuta.length >= 2) {
            rumbo = calcularRumboGrados(coordsGeometriaRuta[0][0], coordsGeometriaRuta[0][1], coordsGeometriaRuta[1][0], coordsGeometriaRuta[1][1]);
        }

        // Actualizar píldoras de estado
        const badgeEstado = document.getElementById('gps-badge-estado');
        const pillVel = document.getElementById('gps-pill-velocidad');
        const pillDist = document.getElementById('gps-pill-distancia');
        const pillTime = document.getElementById('gps-pill-actualizado');

        if (badgeEstado) {
            if (enVivo) {
                badgeEstado.className = 'gps-pill live';
                badgeEstado.innerHTML = '📡 GPS REAL EN VIVO';
            } else if (tieneGpsReal) {
                badgeEstado.className = 'gps-pill';
                badgeEstado.innerHTML = '🟡 Última ubicación GPS reportada';
            } else {
                badgeEstado.className = 'gps-pill';
                badgeEstado.innerHTML = '⚪ En Origen (Esperando señal GPS)';
            }
        }

        const vel = parseFloat(guia.velocidad_kmh) || 0;
        if (pillVel) pillVel.innerText = `🚀 ${vel.toFixed(1)} km/h`;

        const distDirecta = calcularDistanciaKm(coordsVehiculo[0], coordsVehiculo[1], coordsDestino[0], coordsDestino[1]);
        const distRutaKm = rutaCalle ? rutaCalle.distKm : distDirecta;
        if (pillDist) pillDist.innerText = `📏 ${distRutaKm.toFixed(1)} km a destino`;

        if (pillTime) {
            if (guia.ultima_ubicacion_at) {
                const segs = Math.max(0, Math.floor((Date.now() - new Date(guia.ultima_ubicacion_at).getTime()) / 1000));
                pillTime.innerText = segs < 60 ? `⏱️ Hace ${segs} seg` : `⏱️ ${new Date(guia.ultima_ubicacion_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
            } else {
                pillTime.innerText = '⏱️ Sin señal aún';
            }
        }

        // Dibujar marcador del camión visto desde arriba
        const iconCamionTopDown = crearIconoVehiculoVistaSuperior(guia, rumbo, enVivo);
        if (!markerVehiculo) {
            markerVehiculo = L.marker(coordsVehiculo, { icon: iconCamionTopDown, zIndexOffset: 1000 }).addTo(mapaRastreo);
        } else {
            markerVehiculo.setLatLng(coordsVehiculo);
            markerVehiculo.setIcon(iconCamionTopDown);
        }

        markerVehiculo.bindPopup(`
            <div style="font-family:'Nunito',sans-serif; min-width:180px; text-align:center;">
                <b style="color:#1CBCEC; font-size:15px;">🚛 Guía #${guia.numero_guia || ''}</b><br>
                <span style="font-size:12px; font-weight:800; color:#475569;">${guia.transporte || 'Transporte CEDIS'}</span>
                <div style="margin-top:6px; padding:6px; background:#F1F5F9; border-radius:8px; font-size:12px; color:#0F172A;">
                    <b>Velocidad real:</b> ${vel.toFixed(1)} km/h<br>
                    <b>Distancia a destino:</b> ${distRutaKm.toFixed(2)} km<br>
                    <b>Coordenadas:</b> ${coordsVehiculo[0].toFixed(5)}, ${coordsVehiculo[1].toFixed(5)}
                </div>
            </div>
        `);

        // 1. DIBUJAR RASTRO REAL RECORRIDO (Por donde ya pasó el GPS real del chofer)
        if (lineaRastroGlow && mapaRastreo.hasLayer(lineaRastroGlow)) mapaRastreo.removeLayer(lineaRastroGlow);
        if (lineaRastroRecorrido && mapaRastreo.hasLayer(lineaRastroRecorrido)) mapaRastreo.removeLayer(lineaRastroRecorrido);
        if (grupoPuntosRastro && mapaRastreo.hasLayer(grupoPuntosRastro)) mapaRastreo.removeLayer(grupoPuntosRastro);

        if (rastro.length > 1) {
            lineaRastroGlow = L.polyline(rastro, {
                color: '#00E5FF',
                weight: 10,
                opacity: 0.25,
                lineCap: 'round',
                lineJoin: 'round'
            }).addTo(mapaRastreo);

            lineaRastroRecorrido = L.polyline(rastro, {
                color: '#00E5FF',
                weight: 4.5,
                opacity: 1,
                lineCap: 'round',
                lineJoin: 'round'
            }).addTo(mapaRastreo);

            grupoPuntosRastro = L.layerGroup().addTo(mapaRastreo);
            rastro.forEach((pt, idx) => {
                if (idx > 0 && idx < rastro.length - 1) {
                    L.circleMarker(pt, {
                        radius: 3.5,
                        fillColor: '#FFFFFF',
                        color: '#00E5FF',
                        weight: 2,
                        fillOpacity: 1
                    }).addTo(grupoPuntosRastro);
                }
            });
        }

        // 2. DIBUJAR LA RUTA DE NAVEGACIÓN (Desde la posición actual hasta el Destino por calles/carreteras reales)
        if (lineaRutaPlanificada && mapaRastreo.hasLayer(lineaRutaPlanificada)) {
            mapaRastreo.removeLayer(lineaRutaPlanificada);
        }

        lineaRutaPlanificada = L.polyline(coordsGeometriaRuta, {
            color: '#1CBCEC',
            weight: 5,
            opacity: 0.9,
            lineCap: 'round',
            lineJoin: 'round'
        }).addTo(mapaRastreo);

        // Actualizar barra inferior estilo Yango / Google Maps
        const barEta = document.getElementById('yango-bar-eta');
        const barSub = document.getElementById('yango-bar-sub');
        const barTrans = document.getElementById('yango-bar-transporte');
        const subHeader = document.getElementById('gps-subtitulo-ruta');

        const minRestantes = rutaCalle ? rutaCalle.durMin : Math.max(1, Math.round((distRutaKm / 45) * 60));
        const horaLlegada = new Date(Date.now() + minRestantes * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        if (subHeader) {
            subHeader.innerText = `Ruta activa: ${guia.sucursal || 'Santa Cruz'} ➔ ${getDisplayDestino(guia)} (${distRutaKm.toFixed(1)} km)`;
        }
        if (barEta) {
            barEta.innerText = `Llegada estimada: ${horaLlegada} (${minRestantes} min • ${distRutaKm.toFixed(1)} km)`;
        }
        if (barSub) {
            barSub.innerText = `Origen: ${guia.sucursal || 'Santa Cruz'} ➔ Destino: ${getDisplayDestino(guia)} ${guia.direccion ? '(' + guia.direccion + ')' : ''}`;
        }
        if (barTrans) {
            barTrans.innerText = `${(guia.transporte || 'CEDIS').toUpperCase()} • GUÍA #${guia.numero_guia || ''}`;
        }

        if (ajustarZoom && mapaRastreo) {
            window.centrarMapaEnRutaCompleta();
        }
    }

    window.centrarMapaEnRutaCompleta = function() {
        if (!mapaRastreo) return;
        const group = new L.featureGroup([markerOrigen, markerDestino, markerVehiculo, lineaRutaPlanificada].filter(Boolean));
        if (group.getLayers().length > 0) {
            mapaRastreo.fitBounds(group.getBounds().pad(0.22));
        }
    };

    window.centrarMapaEnVehiculo = function() {
        if (mapaRastreo && markerVehiculo) {
            mapaRastreo.setView(markerVehiculo.getLatLng(), 16, { animate: true });
            markerVehiculo.openPopup();
        }
    };

    // Botón auxiliar en el formulario de registro para capturar coordenadas actuales si el usuario lo desea
    window.capturarCoordenadasEnFormulario = function() {
        if (!("geolocation" in navigator)) {
            return alert("❌ Tu navegador no soporta geolocalización.");
        }
        const inputLink = document.getElementById('link_google_maps');
        if (inputLink) inputLink.value = "Obteniendo coordenadas GPS...";
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const lat = pos.coords.latitude.toFixed(6);
                const lng = pos.coords.longitude.toFixed(6);
                if (inputLink) inputLink.value = `https://www.google.com/maps?q=${lat},${lng}`;
            },
            (err) => {
                if (inputLink) inputLink.value = "";
                alert("⚠️ No se pudo obtener el GPS: " + err.message);
            },
            { enableHighAccuracy: true, timeout: 15000 }
        );
    };

    // =========================================================================
    // 4. TRANSMISIÓN GPS 100% REAL (DEL CELULAR DEL CHOFER O LAPTOP A SUPABASE)
    // =========================================================================
    async function emitirCoordenadaGpsReal(guia, lat, lng, speedKmh, heading) {
        const { coordsOrigen, coordsDestino } = await resolverCoordenadasOrigenYDestino(guia);
        const rastro = registrarPuntoGpsRealEnRastro(guia.id, lat, lng, coordsOrigen);

        let rumboCalculado = heading || 0;
        if (!rumboCalculado && rastro.length >= 2) {
            const pAnt = rastro[rastro.length - 2];
            const pAct = rastro[rastro.length - 1];
            rumboCalculado = calcularRumboGrados(pAnt[0], pAnt[1], pAct[0], pAct[1]);
        }

        const payloadGps = {
            latitud_actual: lat,
            longitud_actual: lng,
            rumbo_actual: rumboCalculado,
            velocidad_kmh: speedKmh || 0,
            gps_activo: true,
            ultima_ubicacion_at: new Date().toISOString()
        };

        Object.assign(guia, payloadGps);
        await renderizarEstadoGpsEnMapa(guia, false, coordsOrigen, coordsDestino);

        // 1. Transmitir en tiempo real por Supabase Broadcast a todos los monitores abiertos
        if (gpsBroadcastChannel) {
            try {
                gpsBroadcastChannel.send({
                    type: 'broadcast',
                    event: 'ubicacion-camion',
                    payload: { id: guia.id, transporte: guia.transporte, ...payloadGps }
                });
            } catch (e) {}
        }

        // 2. Guardar en la tabla 'guias' de Supabase PostgreSQL
        try {
            if (idsGuiasGpsSeleccionadas && idsGuiasGpsSeleccionadas.length > 0) {
                await supabaseClient
                    .from('guias')
                    .update(payloadGps)
                    .in('id', idsGuiasGpsSeleccionadas);
            } else {
                await supabaseClient
                    .from('guias')
                    .update(payloadGps)
                    .eq('id', guia.id);
            }
        } catch (dbErr) {
            console.warn("Aviso guardando GPS en BD:", dbErr);
        }
    }

    function procesarCoordenadaRecibida(datos) {
        if (!datos || !datos.id) return;
        const guia = listaDeGuias.find(g => g.id === datos.id);
        if (guia) {
            resolverCoordenadasOrigenYDestino(guia).then(({ coordsOrigen, coordsDestino }) => {
                if (datos.latitud_actual != null && datos.longitud_actual != null) {
                    registrarPuntoGpsRealEnRastro(guia.id, parseFloat(datos.latitud_actual), parseFloat(datos.longitud_actual), coordsOrigen);
                }
                Object.assign(guia, datos);
                if (guiaActualDetalleId === guia.id && document.getElementById('view-detalle-guia').classList.contains('active')) {
                    renderizarEstadoGpsEnMapa(guia, false, coordsOrigen, coordsDestino);
                }
            });
        }
    }

    window.procesarUpdateGPSRealtime = function(nuevaFila) {
        procesarCoordenadaRecibida(nuevaFila);
    };

    window.iniciarTransmisionGPSLocal = async function() {
        if (!guiaActualDetalleId) return;
        if (!("geolocation" in navigator)) {
            return alert("❌ Tu navegador o dispositivo no cuenta con soporte de Geolocalización GPS.");
        }

        const guiaActual = listaDeGuias.find(g => g.id === guiaActualDetalleId);
        if (!guiaActual) return;

        if (!mapaRastreo) {
            await window.inicializarMapaDetalle(guiaActual);
        }

        if ('wakeLock' in navigator) {
            try { wakeLockObj = await navigator.wakeLock.request('screen'); } catch (e) {}
        }

        const btnIniciar = document.getElementById('btn-iniciar-gps');
        const btnDetener = document.getElementById('btn-detener-gps');
        if (btnIniciar) btnIniciar.style.display = 'none';
        if (btnDetener) btnDetener.style.display = 'inline-flex';
        guiaTransmitiendoId = guiaActualDetalleId;

        const badgeEstado = document.getElementById('gps-badge-estado');
        if (badgeEstado) {
            badgeEstado.className = 'gps-pill live';
            badgeEstado.innerHTML = '🛰️ Buscando señal GPS real...';
        }

        let primeraLecturaCentrada = false;

        watchIdActivo = navigator.geolocation.watchPosition(
            async (pos) => {
                const ahora = Date.now();
                if (ahora - ultimoEnvioTimestamp < 2500) return;
                ultimoEnvioTimestamp = ahora;

                const lat = pos.coords.latitude;
                const lng = pos.coords.longitude;
                const heading = pos.coords.heading || 0;
                const speedKmh = pos.coords.speed ? parseFloat((pos.coords.speed * 3.6).toFixed(1)) : 0;

                await emitirCoordenadaGpsReal(guiaActual, lat, lng, speedKmh, heading);

                if (!primeraLecturaCentrada && mapaRastreo && markerVehiculo) {
                    primeraLecturaCentrada = true;
                    mapaRastreo.setView([lat, lng], 15, { animate: true });
                }
            },
            (err) => {
                console.error("Error de Geolocalización Real:", err);
                let mensaje = "⚠️ No se pudo obtener la ubicación GPS real del dispositivo.";
                if (err.code === 1) {
                    mensaje = "🔒 Permiso de ubicación denegado. Haz clic en el ícono de candado/ubicación en la barra de direcciones de tu navegador y selecciona 'Permitir ubicación'.";
                } else if (err.code === 2) {
                    mensaje = "📡 Ubicación no disponible. Si estás en Windows/Brave, activa los 'Servicios de ubicación' en la configuración de Windows o prueba desde Chrome/Edge o tu celular.";
                } else if (err.code === 3) {
                    mensaje = "⏱️ Tiempo de espera agotado al buscar satélites/Wi-Fi GPS. Intenta nuevamente.";
                }
                alert(mensaje);
                window.detenerTransmisionGPS();
            },
            {
                enableHighAccuracy: true,
                maximumAge: 0,
                timeout: 20000
            }
        );
    };

    window.detenerTransmisionGPS = async function() {
        const guiaIdObjetivo = guiaTransmitiendoId || guiaActualDetalleId;
        const guiaActiva = guiaIdObjetivo ? listaDeGuias.find(g => g.id === guiaIdObjetivo) : null;
        
        // Si hay una guía con GPS activo y YO NO SOY el que está transmitiendo (watchIdActivo === null)
        if (guiaActiva && guiaActiva.gps_activo && watchIdActivo === null) {
            // Evaluamos si el usuario es Administrador para permitir el apagado remoto
            if (typeof esUsuarioAdmin === 'function' && !esUsuarioAdmin()) {
                return alert('🔒 Acción denegada: Solo un Administrador puede forzar la detención del GPS de otro usuario.');
            }
        }

        if (watchIdActivo !== null) {
            navigator.geolocation.clearWatch(watchIdActivo);
            watchIdActivo = null;
            if (wakeLockObj) {
                try { await wakeLockObj.release(); wakeLockObj = null; } catch (e) {}
            }
        }

        if (guiaIdObjetivo) {
            const guiaLocal = listaDeGuias.find(g => g.id === guiaIdObjetivo);
            if (guiaLocal) {
                guiaLocal.gps_activo = false;
                guiaLocal.velocidad_kmh = 0;
                renderizarEstadoGpsEnMapa(guiaLocal, false);
            }
            try {
                await supabaseClient.from('guias').update({ gps_activo: false, velocidad_kmh: 0 }).eq('id', guiaIdObjetivo);
            } catch (e) {}
            if (guiaTransmitiendoId === guiaIdObjetivo) {
                guiaTransmitiendoId = null;
            }
        }
    };
})();
