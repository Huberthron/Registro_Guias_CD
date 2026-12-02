import { appState, esUsuarioDistribucionLocal, getDisplayDestino, supabaseClient } from './app-state.js';
import { actualizarUIUsuarioTopbar } from './auth.js';
import { obtenerGuiasPermitidasPorRol } from './guides-list.js';
import { aplicarTema } from './theme.js';
import { cargarTransportes } from './transports.js';
import { getInitials, comprimirImagenSiAplica } from './utils.js';
import { obtenerEstadoGpsLocal } from './gps-tracking.js';

// ==========================================
// PERFIL Y CONFIGURACIÓN (SINCRONIZADO CON DART)
// ==========================================
export function cargarDatosVistaPerfil() {
    if (!appState.userSession || !appState.perfilUsuario) return;
    const email = appState.perfilUsuario.email || appState.userSession.user.email || '';
    document.getElementById('perfil-email-label').innerText = email;
    document.getElementById('perfil-rol-badge').innerText = (appState.perfilUsuario.rol || 'Usuario').toUpperCase();
    document.getElementById('perfil-nombre').value = appState.perfilUsuario.nombre_completo || appState.userSession.user.user_metadata?.nombre_completo || '';
    document.getElementById('perfil-cargo').value = appState.perfilUsuario.cargo || '';

    // El ayudante solo aplica a los choferes de distribución local (se guarda en los metadatos de la cuenta)
    const grupoAyudante = document.getElementById('perfil-ayudante-group');
    if (grupoAyudante) {
        grupoAyudante.style.display = esUsuarioDistribucionLocal() ? 'flex' : 'none';
        document.getElementById('perfil-ayudante').value = appState.userSession.user.user_metadata?.nombre_ayudante || '';
    }
    const box = document.getElementById('perfil-avatar-preview');
    if (appState.perfilUsuario.foto_url) {
        box.innerHTML = `<img src="${appState.perfilUsuario.foto_url}" alt="Foto Perfil">`;
    } else {
        box.innerText = getInitials(appState.perfilUsuario.nombre_completo, email);
    }
}

export function cargarDatosVistaConfiguracion() {
    if (!appState.perfilUsuario) return;
    const themeSel = document.getElementById('setting-theme-mode');
    const pushChk = document.getElementById('setting-push-enabled');
    const delayInp = document.getElementById('setting-delay-days');

    if (themeSel) themeSel.value = appState.perfilUsuario.theme_mode || localStorage.getItem('theme_mode') || 'system';
    if (pushChk) pushChk.checked = appState.perfilUsuario.push_notifications_enabled !== false;
    if (delayInp) delayInp.value = appState.perfilUsuario.guide_delay_threshold_days || 5;

    // El umbral de retraso es de la distribución regional
    const filaUmbral = document.getElementById('row-setting-delay');
    if (filaUmbral) filaUmbral.style.display = esUsuarioDistribucionLocal() ? 'none' : '';
}

export function initPerfilYConfiguracionListeners() {
    // Subida de Avatar
    const btnAvatar = document.getElementById('btn-cambiar-avatar');
    const inputAvatar = document.getElementById('input-avatar-file');
    if (btnAvatar && inputAvatar) {
        btnAvatar.addEventListener('click', () => inputAvatar.click());
        inputAvatar.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            appState.nuevoAvatarFile = file;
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
                let fotoUrlFinal = appState.perfilUsuario?.foto_url || null;
                if (appState.nuevoAvatarFile && appState.userSession) {
                    const fileAvatar = await comprimirImagenSiAplica(appState.nuevoAvatarFile, 200);
                    const ext = fileAvatar.name.split('.').pop();
                    const fileName = `avatares/${appState.userSession.user.id}_${Date.now()}.${ext}`;
                    const { error: upErr } = await supabaseClient.storage.from('archivos_guias').upload(fileName, fileAvatar, {
                        cacheControl: '86400',
                        upsert: false
                    });
                    if (upErr) throw upErr;
                    fotoUrlFinal = supabaseClient.storage.from('archivos_guias').getPublicUrl(fileName).data.publicUrl;
                }

                const datosUpdate = {
                    nombre_completo: document.getElementById('perfil-nombre').value.trim(),
                    cargo: document.getElementById('perfil-cargo').value.trim(),
                    foto_url: fotoUrlFinal
                };

                const { error } = await supabaseClient.from('perfiles_usuarios').update(datosUpdate).eq('id', appState.userSession.user.id);
                if (error) throw error;

                // Metadatos de la cuenta: funcionan aunque el usuario no tenga fila en perfiles_usuarios
                const metadatos = { nombre_completo: datosUpdate.nombre_completo };
                if (esUsuarioDistribucionLocal()) metadatos.nombre_ayudante = document.getElementById('perfil-ayudante').value.trim();
                const { data: dataMeta, error: errMeta } = await supabaseClient.auth.updateUser({ data: metadatos });
                if (errMeta) throw errMeta;
                if (dataMeta?.user) appState.userSession.user = dataMeta.user;

                appState.perfilUsuario = { ...appState.perfilUsuario, ...datosUpdate };
                appState.nuevoAvatarFile = null;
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
            const incluirUmbral = !esUsuarioDistribucionLocal();

            aplicarTema(themeVal);
            btnSaveSettings.innerText = 'Guardando...'; btnSaveSettings.disabled = true;

            try {
                const { error } = await supabaseClient.from('perfiles_usuarios').update({
                    theme_mode: themeVal,
                    push_notifications_enabled: pushVal,
                    ...(incluirUmbral ? { guide_delay_threshold_days: delayVal } : {})
                }).eq('id', appState.userSession.user.id);

                if (error) throw error;
                appState.perfilUsuario.theme_mode = themeVal;
                appState.perfilUsuario.push_notifications_enabled = pushVal;
                if (incluirUmbral) appState.perfilUsuario.guide_delay_threshold_days = delayVal;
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



export function abrirModalSeleccionGps() {
        if (!appState.guiaActualDetalleId) return;
        const guiaActual = appState.listaDeGuias.find(g => g.id === appState.guiaActualDetalleId);
        if (!guiaActual) return;

        const estadoGpsLocal = obtenerEstadoGpsLocal();
        const hayGpsActivoLocalStale = Boolean(guiaActual.gps_activo) && !estadoGpsLocal.guiaId && !estadoGpsLocal.isWatching;
        if (hayGpsActivoLocalStale) {
            guiaActual.gps_activo = false;
            guiaActual.velocidad_kmh = 0;
        }

        // Validar que ningún otro usuario esté transmitiendo ya en esta guía
        if (guiaActual.gps_activo && estadoGpsLocal.guiaId !== appState.guiaActualDetalleId) {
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

                let isChecked = (g.id === appState.guiaActualDetalleId || idsPreMarcados.includes(g.id)) ? 'checked' : '';
                const isDisabled = (g.id === appState.guiaActualDetalleId) ? 'disabled' : '';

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
                appState.idsGuiasGpsSeleccionadas = Array.from(chks).map(c => c.value);
                
                // Asegurar que la guía principal siempre se incluye
                if (appState.guiaActualDetalleId && !appState.idsGuiasGpsSeleccionadas.includes(appState.guiaActualDetalleId)) {
                    appState.idsGuiasGpsSeleccionadas.push(appState.guiaActualDetalleId);
                }
                
                modalGps.classList.remove('show');
                window.iniciarTransmisionGPSLocal(); // Iniciar el hardware GPS
            });
        }
    });
