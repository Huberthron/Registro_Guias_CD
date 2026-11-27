import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let cambios = 0;

function configureAndroid() {
    const manifestPath = resolve(mobileRoot, 'android/app/src/main/AndroidManifest.xml');
    if (!existsSync(manifestPath)) return;

    let manifest = readFileSync(manifestPath, 'utf8');
    const permissions = [
        'android.permission.ACCESS_BACKGROUND_LOCATION',
        'android.permission.POST_NOTIFICATIONS'
    ];
    const missing = permissions.filter(permission =>
        !new RegExp(`android:name=["']${permission}["']`).test(manifest)
    );
    if (!missing.length) return;

    const applicationTag = manifest.indexOf('<application');
    if (applicationTag < 0) throw new Error('No se encontró <application> en AndroidManifest.xml.');
    const permissionTags = missing
        .map(permission => `    <uses-permission android:name="${permission}" />`)
        .join('\n') + '\n';
    manifest = `${manifest.slice(0, applicationTag)}${permissionTags}${manifest.slice(applicationTag)}`;
    writeFileSync(manifestPath, manifest);
    cambios += missing.length;
}

function addPlistString(plist, key, value) {
    if (plist.includes(`<key>${key}</key>`)) return plist;
    const close = plist.lastIndexOf('</dict>');
    if (close < 0) throw new Error('No se encontró </dict> en Info.plist.');
    cambios += 1;
    return `${plist.slice(0, close)}\t<key>${key}</key>\n\t<string>${value}</string>\n${plist.slice(close)}`;
}

function configureIos() {
    const plistPath = resolve(mobileRoot, 'ios/App/App/Info.plist');
    if (!existsSync(plistPath)) return;

    let plist = readFileSync(plistPath, 'utf8');
    plist = addPlistString(
        plist,
        'NSLocationWhenInUseUsageDescription',
        'La ubicación se usa para mostrar el avance de las entregas.'
    );
    plist = addPlistString(
        plist,
        'NSLocationAlwaysAndWhenInUseUsageDescription',
        'La ubicación se comparte durante la ruta, incluso con la pantalla bloqueada.'
    );

    const backgroundModes = plist.match(/<key>UIBackgroundModes<\/key>\s*<array>([\s\S]*?)<\/array>/);
    if (!backgroundModes) {
        const close = plist.lastIndexOf('</dict>');
        if (close < 0) throw new Error('No se encontró </dict> en Info.plist.');
        plist = `${plist.slice(0, close)}\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>\n${plist.slice(close)}`;
        cambios += 1;
    } else if (!backgroundModes[1].includes('<string>location</string>')) {
        plist = plist.replace(
            backgroundModes[0],
            backgroundModes[0].replace('</array>', '\t\t<string>location</string>\n\t</array>')
        );
        cambios += 1;
    }

    writeFileSync(plistPath, plist);
}

configureAndroid();
configureIos();
console.log(`Permisos nativos verificados; ${cambios} ajuste(s) aplicado(s).`);
