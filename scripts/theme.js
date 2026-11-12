// Gestión del tema claro, oscuro y sincronizado con el sistema.
export function aplicarTema(modo) {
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

aplicarTema(localStorage.getItem('theme_mode') || 'system');
