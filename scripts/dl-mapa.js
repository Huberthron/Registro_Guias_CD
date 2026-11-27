// Utilidades de mapa compartidas por Distribución Local y su monitor en vivo.

export const COLORES_CARRIL = ['#00E5FF', '#FF9100', '#B388FF', '#69F0AE', '#FF4081', '#FFD740', '#40C4FF', '#FF6E40'];

export function colorDeCarril(indice) {
    return COLORES_CARRIL[Math.abs(indice) % COLORES_CARRIL.length];
}

const escapar = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Rumbo en grados (0 = norte) entre dos coordenadas
export function rumboEntre(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLng = (lng2 - lng1) * rad;
    const y = Math.sin(dLng) * Math.cos(lat2 * rad);
    const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos(dLng);
    return (Math.atan2(y, x) / rad + 360) % 360;
}

function distanciaCorta(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// El camión apunta según su último tramo; si está detenido conserva el rumbo anterior
export function calcularRumbo(rastro, pos, rumboPrevio = 0) {
    if (rastro && rastro.length >= 2) {
        const a = rastro[rastro.length - 2];
        const b = rastro[rastro.length - 1];
        if (distanciaCorta(a[0], a[1], b[0], b[1]) >= 5) return rumboEntre(a[0], a[1], b[0], b[1]);
    }
    if (pos?.heading && Number(pos.speed) > 1) return Number(pos.heading);
    return rumboPrevio || Number(pos?.heading) || 0;
}

function svgCamionSuperior(color) {
    return `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
        <polygon points="14,7 10,0 18,0" fill="rgba(0, 229, 255, 0.45)" />
        <polygon points="34,7 30,0 38,0" fill="rgba(0, 229, 255, 0.45)" />
        <rect x="6" y="12" width="4" height="2.5" rx="1" fill="#0F172A" stroke="${color}" stroke-width="1"/>
        <rect x="38" y="12" width="4" height="2.5" rx="1" fill="#0F172A" stroke="${color}" stroke-width="1"/>
        <rect x="8" y="10" width="3" height="6" rx="1" fill="#0B1120"/>
        <rect x="37" y="10" width="3" height="6" rx="1" fill="#0B1120"/>
        <rect x="7.5" y="26" width="3" height="7" rx="1" fill="#0B1120"/>
        <rect x="37.5" y="26" width="3" height="7" rx="1" fill="#0B1120"/>
        <rect x="7.5" y="35" width="3" height="7" rx="1" fill="#0B1120"/>
        <rect x="37.5" y="35" width="3" height="7" rx="1" fill="#0B1120"/>
        <rect x="11" y="6" width="26" height="15" rx="5" fill="${color}" stroke="#0F172A" stroke-width="1.8"/>
        <path d="M13.5 11.5 C17 9, 31 9, 34.5 11.5 L33 16 C28 14.8, 20 14.8, 15 16 Z" fill="#0F172A" stroke="#E2E8F0" stroke-width="0.8"/>
        <line x1="18" y1="7" x2="19" y2="10" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
        <line x1="30" y1="7" x2="29" y2="10" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
        <rect x="9.5" y="19" width="29" height="25" rx="3" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
        <rect x="21.5" y="20.5" width="5" height="22" rx="1.5" fill="${color}" opacity="0.9"/>
        <line x1="11.5" y1="25" x2="36.5" y2="25" stroke="#CBD5E1" stroke-width="1.2"/>
        <line x1="11.5" y1="31.5" x2="36.5" y2="31.5" stroke="#CBD5E1" stroke-width="1.2"/>
        <line x1="11.5" y1="38" x2="36.5" y2="38" stroke="#CBD5E1" stroke-width="1.2"/>
        <rect x="11.5" y="42.5" width="5" height="2" rx="0.8" fill="#FF3B30"/>
        <rect x="31.5" y="42.5" width="5" height="2" rx="0.8" fill="#FF3B30"/>
    </svg>`;
}

export function crearIconoCamionSuperior({ enVivo, etiqueta, rumbo = 0, color = '#1CBCEC' }) {
    return L.divIcon({
        className: '',
        html: `<div class="topdown-truck-wrapper">
                   <div class="topdown-truck-badge" style="border-color: ${color}; color: ${color};">${enVivo ? '📡' : '🚛'} ${escapar(etiqueta)}</div>
                   <div class="topdown-truck-pulse" style="display: ${enVivo ? 'block' : 'none'}; background: ${color}55;"></div>
                   <div class="topdown-truck-rotator" style="transform: rotate(${Math.round(rumbo)}deg);">${svgCamionSuperior(color)}</div>
               </div>`,
        iconSize: [64, 64],
        iconAnchor: [32, 32]
    });
}

// Crea o actualiza el marcador del camión; si solo cambió el rumbo, gira el ícono sin recrearlo
export function colocarCamion(mapa, marcador, { lat, lng, enVivo, etiqueta, rumbo, color }) {
    const firma = `${enVivo}|${etiqueta}|${color}`;
    if (!marcador) {
        const nuevo = L.marker([lat, lng], { icon: crearIconoCamionSuperior({ enVivo, etiqueta, rumbo, color }), zIndexOffset: 1000 }).addTo(mapa);
        nuevo._firmaCamion = firma;
        return nuevo;
    }
    marcador.setLatLng([lat, lng]);
    if (marcador._firmaCamion !== firma) {
        marcador.setIcon(crearIconoCamionSuperior({ enVivo, etiqueta, rumbo, color }));
        marcador._firmaCamion = firma;
    } else {
        const rotor = marcador.getElement()?.querySelector('.topdown-truck-rotator');
        if (rotor) rotor.style.transform = `rotate(${Math.round(rumbo)}deg)`;
    }
    if (marcador._animacionGps) cancelAnimationFrame(marcador._animacionGps);
    const inicio = marcador.getLatLng();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        marcador.setLatLng([lat, lng]);
        return marcador;
    }
    const comienzo = performance.now();
    const duracion = 900;
    const mover = ahora => {
        const avance = Math.min(1, (ahora - comienzo) / duracion);
        const suave = 1 - (1 - avance) ** 3;
        marcador.setLatLng([
            inicio.lat + (lat - inicio.lat) * suave,
            inicio.lng + (lng - inicio.lng) * suave
        ]);
        if (avance < 1) marcador._animacionGps = requestAnimationFrame(mover);
        else marcador._animacionGps = null;
    };
    marcador._animacionGps = requestAnimationFrame(mover);
    return marcador;
}

export function crearIconoSucursal(numero, clase, color = '') {
    const estilo = color && clase === 'pendiente' ? ` style="background: ${color};"` : '';
    return L.divIcon({
        className: '',
        html: `<div class="dl-pin ${clase}"${estilo}>${numero}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

// Rastro del recorrido: línea segmentada que va quedando detrás del camión
export function crearRastro(mapa, puntos, color = '#1CBCEC') {
    return L.polyline(puntos, { color, weight: 5, opacity: 0.95, dashArray: '14 10', lineCap: 'butt', lineJoin: 'round' }).addTo(mapa);
}

export function crearCapaTiles(mapa, modo) {
    const lyrs = modo === 'satelite' ? 'y' : 'm';
    const clase = modo === 'nocturno' ? 'mapa-tiles-nocturno' : '';
    const capa = L.tileLayer(`https://mt{s}.google.com/vt/lyrs=${lyrs}&x={x}&y={y}&z={z}&hl=es`, {
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 20,
        className: clase,
        attribution: 'Mapas &copy; Google / OSM'
    });

    // El grupo permite cambiar a OpenStreetMap sin perder la referencia que usa quien quita la capa
    const grupo = L.layerGroup().addTo(mapa);
    grupo.addLayer(capa);

    let respaldo = false;
    capa.on('tileerror', () => {
        if (respaldo) return;
        respaldo = true;
        grupo.clearLayers();
        grupo.addLayer(L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            className: clase,
            attribution: '&copy; OpenStreetMap'
        }));
    });
    return grupo;
}
