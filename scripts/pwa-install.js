(() => {
    const installButton = document.getElementById('btn-install-web');
    if (!installButton) return;

    let installPrompt = null;

    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        installPrompt = event;
    });

    window.addEventListener('appinstalled', () => {
        installPrompt = null;
        installButton.textContent = 'Instalada';
        installButton.disabled = true;
    });

    installButton.addEventListener('click', async () => {
        if (window.matchMedia('(display-mode: standalone)').matches) {
            window.alert('La aplicación web ya está instalada en este dispositivo.');
            return;
        }

        if (!installPrompt) {
            window.alert('Para instalar la aplicación web, abre el menú del navegador y selecciona “Instalar aplicación” o “Instalar esta página como aplicación”.');
            return;
        }

        try {
            await installPrompt.prompt();
            const { outcome } = await installPrompt.userChoice;
            installPrompt = null;
            if (outcome === 'accepted') {
                installButton.textContent = 'Instalada';
                installButton.disabled = true;
            }
        } catch (error) {
            console.error('No se pudo iniciar la instalación de la aplicación web:', error);
            window.alert('No se pudo iniciar la instalación. Inténtalo desde el menú del navegador.');
        }
    });
})();
