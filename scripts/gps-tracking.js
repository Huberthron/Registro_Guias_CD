import { appState, esUsuarioAdmin, getDisplayDestino, supabaseClient } from './app-state.js';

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
    let ultimaCoordsEnviadas = null;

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
        const guia = appState.listaDeGuias.find(g => g.id === appState.guiaActualDetalleId);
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
            if (appState.idsGuiasGpsSeleccionadas.length > 0) {
                await supabaseClient
                    .from('guias')
                    .update(payloadGps)
                    .in('id', appState.idsGuiasGpsSeleccionadas);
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
        const guia = appState.listaDeGuias.find(g => g.id === datos.id);
        if (guia) {
            resolverCoordenadasOrigenYDestino(guia).then(({ coordsOrigen, coordsDestino }) => {
                if (datos.latitud_actual != null && datos.longitud_actual != null) {
                    registrarPuntoGpsRealEnRastro(guia.id, parseFloat(datos.latitud_actual), parseFloat(datos.longitud_actual), coordsOrigen);
                }
                Object.assign(guia, datos);
                if (appState.guiaActualDetalleId === guia.id && document.getElementById('view-detalle-guia').classList.contains('active')) {
                    renderizarEstadoGpsEnMapa(guia, false, coordsOrigen, coordsDestino);
                }
            });
        }
    }

    window.procesarUpdateGPSRealtime = function(nuevaFila) {
        procesarCoordenadaRecibida(nuevaFila);
    };

    window.iniciarTransmisionGPSLocal = async function() {
        if (!appState.guiaActualDetalleId) return;
        if (!("geolocation" in navigator)) {
            return alert("❌ Tu navegador o dispositivo no cuenta con soporte de Geolocalización GPS.");
        }

        const guiaActual = appState.listaDeGuias.find(g => g.id === appState.guiaActualDetalleId);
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
        guiaTransmitiendoId = appState.guiaActualDetalleId;

        const badgeEstado = document.getElementById('gps-badge-estado');
        if (badgeEstado) {
            badgeEstado.className = 'gps-pill live';
            badgeEstado.innerHTML = '🛰️ Buscando señal GPS real...';
        }

        let primeraLecturaCentrada = false;

        watchIdActivo = navigator.geolocation.watchPosition(
            async (pos) => {
                const ahora = Date.now();
                const lat = pos.coords.latitude;
                const lng = pos.coords.longitude;
                const tiempoDesdeUltimo = ahora - ultimoEnvioTimestamp;
                const distDesdeUltimo = ultimaCoordsEnviadas
                    ? calcularDistanciaKm(ultimaCoordsEnviadas.lat, ultimaCoordsEnviadas.lng, lat, lng) * 1000
                    : 999;

                // Reducción de frecuencia: fluido cada 5s en movimiento (>= 15m), y latido cada 30s detenido
                if (ultimoEnvioTimestamp > 0 && tiempoDesdeUltimo < 5000) return;
                if (ultimoEnvioTimestamp > 0 && distDesdeUltimo < 15 && tiempoDesdeUltimo < 30000) return;

                ultimoEnvioTimestamp = ahora;
                ultimaCoordsEnviadas = { lat, lng };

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
        const guiaIdObjetivo = guiaTransmitiendoId || appState.guiaActualDetalleId;
        const guiaActiva = guiaIdObjetivo ? appState.listaDeGuias.find(g => g.id === guiaIdObjetivo) : null;
        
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
            const guiaLocal = appState.listaDeGuias.find(g => g.id === guiaIdObjetivo);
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
    window.obtenerEstadoGpsLocal = () => ({
        guiaId: guiaTransmitiendoId,
        isWatching: watchIdActivo !== null
    });
})();

export const cambiarCapaMapa = window.cambiarCapaMapa;
export const inicializarMapaDetalle = window.inicializarMapaDetalle;
export const configurarCoordenadasGuiaActual = window.configurarCoordenadasGuiaActual;
export const centrarMapaEnRutaCompleta = window.centrarMapaEnRutaCompleta;
export const centrarMapaEnVehiculo = window.centrarMapaEnVehiculo;
export const capturarCoordenadasEnFormulario = window.capturarCoordenadasEnFormulario;
export const procesarUpdateGPSRealtime = window.procesarUpdateGPSRealtime;
export const iniciarTransmisionGPSLocal = window.iniciarTransmisionGPSLocal;
export const detenerTransmisionGPS = window.detenerTransmisionGPS;
export const obtenerEstadoGpsLocal = window.obtenerEstadoGpsLocal;
