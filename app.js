// ========================================================
// MÓDULO DASHBOARD DE ENVÍOS (CHART.JS + CHOICES.JS - VERSIÓN BLINDADA)
// ========================================================
(function() {
    // Variables globales (protegidas dentro de esta burbuja)
    let chartAnilloInstance = null;
    let chartBarrasInstance = null;
    let filtroMes, filtroTransporte, filtroDestino;
    let datosDashboardCrudos = [];

    // Inicializar Filtros Múltiples (Choices.js)
    document.addEventListener('DOMContentLoaded', () => {
        try {
            // VALIDACIÓN CLAVE: Si no encuentra el filtro (ej. en el login), se detiene aquí y no rompe nada.
            if (!document.getElementById('dash-filtro-mes')) return;

            // Configuración estándar para que sea en español y busque bien
            const choicesConfig = {
                removeItemButton: true,
                searchPlaceholderValue: "Buscar...",
                noResultsText: 'No se encontraron resultados',
                itemSelectText: '',
            };

            filtroMes = new Choices('#dash-filtro-mes', choicesConfig);
            filtroTransporte = new Choices('#dash-filtro-transporte', choicesConfig);
            filtroDestino = new Choices('#dash-filtro-destino', choicesConfig);

            // Si estás en la pestaña de Dashboard, cargar los datos al inicio
            const menuItems = document.querySelectorAll('.nav-menu li');
            menuItems.forEach(li => {
                li.addEventListener('click', () => {
                    if(li.dataset.target === 'view-dashboard') {
                        window.cargarDatosDashboard();
                    }
                });
            });

            // Detectar cambios en los filtros para redibujar
            document.getElementById('dash-filtro-mes').addEventListener('change', procesarDashboard);
            document.getElementById('dash-filtro-transporte').addEventListener('change', procesarDashboard);
            document.getElementById('dash-filtro-destino').addEventListener('change', procesarDashboard);
        } catch (error) {
            console.warn("El módulo Dashboard se pospuso hasta ingresar al sistema.");
        }
    });

    // Extraer Datos Directos de Supabase (Hecha global para el botón HTML)
    window.cargarDatosDashboard = async function() {
        try {
            // Asegúrate de que tu tabla en supabase se llame 'guias'
            const { data, error } = await supabase.from('guias').select('*');
            if (error) throw error;
            
            datosDashboardCrudos = data;

            // Llenar las listas desplegables dinámicamente con los datos únicos
            const meses = [...new Set(data.map(d => new Date(d.created_at || d.fecha).toLocaleString('es-ES', { month: 'long', year: 'numeric' })))];
            const transportes = [...new Set(data.map(d => d.transporte).filter(Boolean))];
            const destinos = [...new Set(data.map(d => d.destino).filter(Boolean))];

            filtroMes.setChoices(meses.map(m => ({ value: m, label: m.toUpperCase() })), 'value', 'label', true);
            filtroTransporte.setChoices(transportes.map(t => ({ value: t, label: t })), 'value', 'label', true);
            filtroDestino.setChoices(destinos.map(d => ({ value: d, label: d })), 'value', 'label', true);

            // Procesar e inyectar
            procesarDashboard();
        } catch (err) {
            console.error("Error al cargar Dashboard:", err);
        }
    };

    // Filtrar, Calcular y Dibujar
    function procesarDashboard() {
        try {
            // 1. Leer qué hay seleccionado en los filtros
            const mesesSelec = filtroMes.getValue(true);
            const transSelec = filtroTransporte.getValue(true);
            const destSelec = filtroDestino.getValue(true);

            // 2. Filtrar los datos en base a la selección (Si no hay nada seleccionado, toma todos)
            let datosFiltrados = datosDashboardCrudos.filter(d => {
                let mesFila = new Date(d.created_at || d.fecha).toLocaleString('es-ES', { month: 'long', year: 'numeric' });
                let matchMes = mesesSelec.length === 0 || mesesSelec.includes(mesFila);
                let matchTrans = transSelec.length === 0 || transSelec.includes(d.transporte);
                let matchDest = destSelec.length === 0 || destSelec.includes(d.destino);
                return matchMes && matchTrans && matchDest;
            });

            // 3. CALCULAR LOS 4 KPIs
            let total = datosFiltrados.length;
            let completados = datosFiltrados.filter(d => d.estado && d.estado.toUpperCase() === 'COMPLETADO').length;
            let enCamino = total - completados; // Asume que lo que no está completado está activo/en tránsito
            let costoAcumulado = datosFiltrados.reduce((sum, d) => sum + (parseFloat(d.costo_total) || 0), 0);

            // Inyectar en el HTML
            document.getElementById('kpi-totales').innerText = total;
            document.getElementById('kpi-completados').innerText = completados;
            document.getElementById('kpi-encamino').innerText = enCamino;
            document.getElementById('kpi-costo').innerText = costoAcumulado.toLocaleString('es-BO', { minimumFractionDigits: 2 });

            // 4. DIBUJAR GRÁFICOS
            dibujarGraficoAnillo(completados, enCamino);
            dibujarGraficoBarras(datosFiltrados);
        } catch (err) {
            console.error("Error al procesar el dashboard:", err);
        }
    }

    // Gráfico de Anillo (% Completados vs En Camino)
    function dibujarGraficoAnillo(completados, enCamino) {
        try {
            const ctx = document.getElementById('chartAnillo').getContext('2d');
            if (chartAnilloInstance) chartAnilloInstance.destroy(); // Borrar el anterior si existe

            chartAnilloInstance = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: ['Completados', 'En Camino'],
                    datasets: [{
                        data: [completados, enCamino],
                        backgroundColor: ['#05B2B4', '#D98C00'], // Celeste y Naranja
                        borderColor: ['#ffffff', '#ffffff'],
                        borderWidth: 4,
                        hoverOffset: 4
                    }]
                },
                plugins: [ChartDataLabels], // Activar el plugin de etiquetas
                options: {
                    responsive: true,
                    cutout: '65%', // Grosor del anillo
                    plugins: {
                        legend: { position: 'bottom', labels: { padding: 20, font: { family: 'Nunito', weight: 'bold' } } },
                        datalabels: {
                            color: '#ffffff',
                            font: { family: 'Nunito', weight: 'bold', size: 14 },
                            formatter: (value, ctx) => {
                                let sum = 0;
                                let dataArr = ctx.chart.data.datasets[0].data;
                                dataArr.map(data => { sum += data; });
                                if(sum === 0) return "0%";
                                return (value * 100 / sum).toFixed(1) + "%"; // Porcentaje exacto
                            },
                            backgroundColor: (context) => context.dataset.backgroundColor[context.dataIndex],
                            borderRadius: 6,
                            padding: 6,
                            borderColor: '#ffffff',
                            borderWidth: 2
                        }
                    }
                }
            });
        } catch (e) {
            console.error("Error al dibujar gráfico anillo:", e);
        }
    }

    // Gráfico de Barras Verticales (Por Transporte)
    function dibujarGraficoBarras(datos) {
        try {
            const ctx = document.getElementById('chartBarras').getContext('2d');
            if (chartBarrasInstance) chartBarrasInstance.destroy();

            // Contar guías por empresa de transporte
            let conteoTrans = {};
            datos.forEach(d => {
                let t = d.transporte || 'Sin Asignar';
                conteoTrans[t] = (conteoTrans[t] || 0) + 1;
            });

            // Ordenar de mayor a menor
            let labelsOrdenados = Object.keys(conteoTrans).sort((a,b) => conteoTrans[b] - conteoTrans[a]);
            let dataOrdenada = labelsOrdenados.map(k => conteoTrans[k]);

            chartBarrasInstance = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: labelsOrdenados,
                    datasets: [{
                        label: 'Cantidad de Envíos',
                        data: dataOrdenada,
                        backgroundColor: '#1A1D1F', // Negro elegante
                        borderRadius: 8, // Bordes redondeados en las barras
                        barThickness: 35
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        // Ocultar las etiquetas en las barras para no saturar visualmente
                        datalabels: { display: false } 
                    },
                    scales: {
                        y: { beginAtZero: true, grid: { borderDash: [5, 5], color: '#EAECEF' }, ticks: { stepSize: 1, font: { family: 'Nunito', weight: 'bold' } } },
                        x: { grid: { display: false }, ticks: { font: { family: 'Nunito', weight: 'bold' } } }
                    }
                }
            });
        } catch (e) {
            console.error("Error al dibujar gráfico barras:", e);
        }
    }
})();
