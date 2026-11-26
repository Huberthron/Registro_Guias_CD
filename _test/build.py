import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / "index.html").read_text(encoding="utf-8")
ini = html.index('<div id="view-distribucion-local"')
fin = html.index("VISTA: DASHBOARD DE ENVÍOS")
fin = html.rfind("<!--", 0, fin)
vistas = html[ini:fin]

pagina = f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.css">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/gps.css">
<script src="https://cdn.sheetjs.com/xlsx-0.20.0/package/dist/xlsx.full.min.js"></script>
<script type="importmap">{{"imports": {{
  "/scripts/app-state.js": "/_test/mock-app-state.js?readonly=1",
  "/scripts/transports.js": "/_test/mock-transports.js"
}}}}</script>
</head><body class="" style="display:block;padding:16px;background:var(--bg-main,#0b1220);">
<main class="main-content" style="margin:0;padding:0;">
{vistas}
</main>
<script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.js"></script>
<script type="module">
import * as dl from '/scripts/distribucion-local.js';
import * as mon from '/scripts/distribucion-local-monitor.js';
import * as man from '/scripts/manifiestos.js';
import {{ bus }} from '/_test/mock-app-state.js?readonly=1';
window.dl = dl; window.mon = mon; window.man = man; window.bus = bus;
await man.inicializarManifiestos();
window.mostrar = async (id) => {{
  document.querySelectorAll('.view-section').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  if (id === 'view-monitor-local') await mon.abrirVistaMonitorLocal(); else await dl.abrirVistaDistribucionLocal();
}};
window.listo = true;
</script></body></html>"""
(root / "_test" / "harness.html").write_text(pagina, encoding="utf-8")
print("harness generado", len(pagina))
