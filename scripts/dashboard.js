import { appState, esUsuarioTransportista, getDisplayDestino, supabaseClient } from './app-state.js';
import { getTransporteNameByEmail } from './transports.js';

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

    function actualizarEstadoDashboard(mensaje = '', tipo = '') {
        const estado = document.getElementById('dashboard-status');
        if (!estado) return;
        estado.hidden = !mensaje;
        estado.className = `dashboard-status${tipo ? ` ${tipo}` : ''}`;
        estado.textContent = mensaje;
    }

    window.cargarDatosDashboard = async function() {
        actualizarEstadoDashboard('Cargando datos del dashboard…');
        try {
            const { data, error } = await supabaseClient
                .from('guias')
                .select('*')
                .order('fecha_registro', { ascending: false });
            if (error) throw error;
            
            let filtradosBase = (data || []).filter(g => (g.estado || '').toLowerCase() !== 'eliminado');

            // RLS para Transportista en Dashboard
            if (esUsuarioTransportista() && appState.userSession) {
                const allowed = getTransporteNameByEmail(appState.userSession.user.email) || appState.perfilUsuario?.proveedores_transporte?.nombre_empresa;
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
            actualizarEstadoDashboard(datosDashboardCrudos.length
                ? ''
                : 'No hay envíos disponibles para mostrar con esta cuenta.');
        } catch (err) {
            console.error('Error en Dashboard:', err);
            const detalle = err instanceof Error ? err.message : err?.message || String(err);
            actualizarEstadoDashboard(`No se pudieron cargar los datos del dashboard: ${detalle}`, 'error');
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

export const cargarDatosDashboard = window.cargarDatosDashboard;
export const marcarTodosFiltro = window.marcarTodosFiltro;
export const procesarDashboard = window.procesarDashboard;
