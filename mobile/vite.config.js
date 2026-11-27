import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const mobileRoot = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(mobileRoot, '..');
const outputDir = resolve(mobileRoot, 'www');

function listFiles(directory, base = directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = resolve(directory, entry.name);
        return entry.isDirectory()
            ? listFiles(path, base)
            : [relative(base, path).replace(/\\/g, '/')];
    });
}

function addNativeAssets() {
    return {
        name: 'chavez-native-assets',
        closeBundle() {
            for (const name of readdirSync(appRoot)) {
                if (name === 'sw.js' || /\.(png|jpe?g|webp|svg|json)$/i.test(name)) {
                    copyFileSync(resolve(appRoot, name), resolve(outputDir, name));
                }
            }

            const cachedFiles = listFiles(outputDir).filter(name => name !== 'sw.js');
            const cacheName = `chavez-mobile-${createHash('sha256')
                .update(cachedFiles.join('\n'))
                .digest('hex')
                .slice(0, 12)}`;
            const cacheUrls = ['./', ...cachedFiles.map(name => `./${name}`)];
            const workerPath = resolve(outputDir, 'sw.js');
            const worker = readFileSync(workerPath, 'utf8')
                .replace(/const CACHE_NAME = ['"][^'"]+['"];/, `const CACHE_NAME = '${cacheName}';`)
                .replace(/const urlsToCache = \[[\s\S]*?\];/, `const urlsToCache = ${JSON.stringify(cacheUrls, null, 2)};`);

            if (!worker.includes(cacheName) || !worker.includes(JSON.stringify(cacheUrls[0]))) {
                throw new Error('No se pudo preparar la caché del service worker para la app móvil.');
            }
            writeFileSync(workerPath, worker);
        }
    };
}

function injectCapacitorBootstrap() {
    return {
        name: 'chavez-capacitor-bootstrap',
        transformIndexHtml(html) {
            const mainScript = '<script type="module" src="scripts/main.js"></script>';
            if (!html.includes(mainScript)) {
                throw new Error('No se encontró el punto de entrada web esperado para inicializar Capacitor.');
            }
            return html.replace(
                mainScript,
                '<script type="module" src="scripts/capacitor-bootstrap.js"></script>\n    ' + mainScript
            );
        }
    };
}

export default defineConfig({
    root: appRoot,
    base: './',
    publicDir: false,
    resolve: {
        alias: {
            '@capacitor/core': resolve(mobileRoot, 'node_modules/@capacitor/core'),
            '@capacitor-community/background-geolocation': resolve(mobileRoot, 'node_modules/@capacitor-community/background-geolocation'),
            '@capacitor/local-notifications': resolve(mobileRoot, 'node_modules/@capacitor/local-notifications')
        }
    },
    plugins: [injectCapacitorBootstrap(), addNativeAssets()],
    build: {
        outDir: outputDir,
        emptyOutDir: true
    }
});
