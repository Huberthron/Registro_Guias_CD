// ========================================================
// MÓDULO DASHBOARD DE ENVÍOS (DASHBOARD COMPACTO Y CORTINAS)
// ========================================================
let chartAnilloInstance = null;
let chartBarrasInstance = null;
let datosDashboardCrudos = [];

// 1. Configurar lógica de las "Cortinas" Desplegables
function inicializarFiltrosCortina() {
    const wrappers = ['wrap-mes', 'wrap-transporte', 'wrap-destino'];
    
    wrappers.forEach(id => {
        const wrap = document.getElementById(id);
        if(!wrap) return;
        
        const header = wrap.querySelector('.custom-select-header');
        const body = wrap.querySelector('.custom-select-body');
        const search = wrap.querySelector('.custom-select-search');
        const list = wrap.querySelector('.custom-select-list');

        // Abrir/Cerrar cortina
        header.addEventListener('click', (e) => {
            e.stopPropagation();
            // Cerrar las otras cortinas
            document.querySelectorAll('.custom-select-body').forEach(b => { 
                if(b !== body) b.classList.remove('show'); 
            });
            body.classList.toggle('show');
            if(body.classList.contains('show')) search.focus();
        });

        // Buscador interno
        search.addEventListener('input', (e) => {
            const term = e.target.value.toLowerCase();
            list.querySelectorAll('.custom-select-item').forEach(item => {
                const text = item.querySelector('label').innerText.toLowerCase();
                item.style.display = text.includes(term) ? 'flex' : 'none';
            });
        });

        // Evitar que se cierre al hacer clic dentro
        body.addEventListener('click', (e) => e.stopPropagation());
    });

    // Cerrar al hacer clic afuera
    document.addEventListener('click', () => {
        document.querySelectorAll('.custom-select-body').forEach(b => b.classList.remove('show'));
    });
}

// Llenar listas dinámicas
function popularListaCortina(listId, arrayDatos) {
    const list = document.getElementById(listId);
    if(!list) return;
    list.innerHTML = ''; // Limpiar previo
    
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

// Obtener los valores que el usuario marcó con Checkbox
function obtenerValoresMarcados(listId) {
    const list = document.getElementById(listId);
    if(!list) return [];
    const marcados = list.querySelectorAll('input[type="checkbox"]:checked');
    return Array.from(marcados).map(chk => chk.value);
}

// 2. Extraer los datos de Supabase de forma segura
window.cargarDatosDashboard = async function() {
    try {
        const { data, error } = await supabase.from('guias').select('*');
        if (error) throw error;
        
        datosDashboardCrudos = data || [];

        // Extraer valores únicos para llenar los filtros
        const meses = [...new Set(datosDashboardCrudos.map(d => {
            if(!d.created_at && !d.fecha) return "Desconocido";
            return new Date(d.created_at || d.fecha).toLocaleString('es-ES', { month: 'long', year: 'numeric' });
        }))];
        const transportes = [...new Set(datosDashboardCrudos.map(d => d.transporte).filter(Boolean))];
        const destinos = [...new Set(datosDashboardCrudos.map(d => d.destino).filter(Boolean))];

        popularListaCortina('list-mes', meses);
        popularListaCortina('list-transporte', transportes);
        popularListaCortina('list-destino', destinos);

        window.procesarDashboard();
    } catch (err) {
        console.error("Error al descargar datos de Supabase para el Dashboard:", err);
    }
};

// 3. Procesar datos, calcular KPIs y Dibujar Gráficos
window.procesarDashboard = function() {
    // 1. Leer qué hay marcado
    const mesesSelec = obtenerValoresMarcados('list-mes');
    const transSelec = obtenerValoresMarcados('list-transporte');
    const destSelec = obtenerValoresMarcados('list-destino');

    // Cambiar texto de cabeceras para que el usuario sepa qué filtró
    document.querySelector('#wrap-mes .custom-select-header').innerHTML = mesesSelec.length > 0 ? `${mesesSelec.length} seleccionados ▼` : `Todos los meses ▼`;
    document.querySelector('#wrap-transporte .custom-select-header').innerHTML = transSelec.length > 0 ? `${transSelec.length} seleccionados ▼` : `Todas las empresas ▼`;
    document.querySelector('#wrap-destino .custom-select-header').innerHTML = destSelec.length > 0 ? `${destSelec.length} seleccionados ▼` : `Todas las ciudades ▼`;

    // 2. Filtrar
    let datosFiltrados = datosDashboardCrudos.filter(d => {
        let fechaBase = d.created_at || d.fecha;
        let mesFila = fechaBase ? new Date(fechaBase).toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : "Desconocido";
        
        let matchMes = mesesSelec.length === 0 || mesesSelec.includes(mesFila);
        let matchTrans = transSelec.length === 0 || transSelec.includes(d.transporte);
        let matchDest = destSelec.length === 0 || destSelec.includes(d.destino);
        return matchMes && matchTrans && matchDest;
    });

    // 3. Matemáticas KPIs
    let total = datosFiltrados.length;
    let completados = datosFiltrados.filter(d => d.estado && d.estado.toUpperCase() === 'COMPLETADO').length;
    let enCamino = total - completados; 
    let costoAcumulado = datosFiltrados.reduce((sum, d) => sum + (parseFloat(d.costo_total) || 0), 0);

    // Inyectar a las tarjetas
    document.getElementById('kpi-totales').innerText = total;
    document.getElementById('kpi-completados').innerText = completados;
    document.getElementById('kpi-encamino').innerText = enCamino;
    document.getElementById('kpi-costo').innerText = costoAcumulado.toLocaleString('es-BO', { minimumFractionDigits: 2 });

    // 4. Dibujar Gráficos
    dibujarGraficoAnillo(completados, enCamino);
    dibujarGraficoBarras(datosFiltrados);
};

// Gráfico de Anillo (% Completados vs En Camino)
function dibujarGraficoAnillo(completados, enCamino) {
    const ctx = document.getElementById('chartAnillo').getContext('2d');
    if (chartAnilloInstance) chartAnilloInstance.destroy(); 

    chartAnilloInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Completados', 'En Camino'],
            datasets: [{
                data: [completados, enCamino],
                backgroundColor: ['#05B2B4', '#D98C00'], 
                borderColor: ['#ffffff', '#ffffff'],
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
                legend: { position: 'bottom', labels: { padding: 15, font: { family: 'Nunito', weight: 'bold' } } },
                datalabels: {
                    color: '#ffffff',
                    font: { family: 'Nunito', weight: 'bold', size: 14 },
                    formatter: (value, ctx) => {
                        let sum = 0;
                        let dataArr = ctx.chart.data.datasets[0].data;
                        dataArr.map(data => { sum += data; });
                        if(sum === 0) return "0%";
                        return (value * 100 / sum).toFixed(1) + "%"; 
                    },
                    backgroundColor: (context) => context.dataset.backgroundColor[context.dataIndex],
                    borderRadius: 6,
                    padding: 4,
                    borderColor: '#ffffff',
                    borderWidth: 2
                }
            }
        }
    });
}

// Gráfico de Barras Verticales (Por Transporte)
function dibujarGraficoBarras(datos) {
    const ctx = document.getElementById('chartBarras').getContext('2d');
    if (chartBarrasInstance) chartBarrasInstance.destroy();

    let conteoTrans = {};
    datos.forEach(d => {
        let t = d.transporte || 'Sin Asignar';
        conteoTrans[t] = (conteoTrans[t] || 0) + 1;
    });

    let labelsOrdenados = Object.keys(conteoTrans).sort((a,b) => conteoTrans[b] - conteoTrans[a]);
    let dataOrdenada = labelsOrdenados.map(k => conteoTrans[k]);

    chartBarrasInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labelsOrdenados,
            datasets: [{
                label: 'Envíos',
                data: dataOrdenada,
                backgroundColor: '#1A1D1F', 
                borderRadius: 8, 
                barThickness: 35
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                datalabels: { display: false } 
            },
            scales: {
                y: { beginAtZero: true, grid: { borderDash: [5, 5], color: '#EAECEF' }, ticks: { stepSize: 1, font: { family: 'Nunito', weight: 'bold' } } },
                x: { grid: { display: false }, ticks: { font: { family: 'Nunito', weight: 'bold' } } }
            }
        }
    });
}

// Iniciar al cargar el DOM
document.addEventListener('DOMContentLoaded', () => {
    inicializarFiltrosCortina();

    const menuItems = document.querySelectorAll('.nav-menu li');
    menuItems.forEach(li => {
        li.addEventListener('click', () => {
            if(li.dataset.target === 'view-dashboard') {
                window.cargarDatosDashboard();
            }
        });
    });
});
