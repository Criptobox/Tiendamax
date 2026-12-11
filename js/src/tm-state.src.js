/* ============================================================
   TiendaMax — módulo: tm-state
   Funciones utilidad, navegación entre vistas, render categorías home, más vendidos
   Extraído de script.src.js (L1576–L2008, 433 líneas)
   Este archivo es código fuente. Se minifica via build_css/minify_js.
   ============================================================ */

// ===== FUNCIONES DE UTILIDAD =====

function actualizarOffsetsUI() {
    try {
        const root = document.documentElement;
        const topBar = document.getElementById('tmTopbar');
        const urg = document.getElementById('urgenciaBanner');
        const header = document.querySelector('.header');
        const headerContent = document.querySelector('.header-content');
        const currencyBar = document.getElementById('currencyBar');
        const pwaBanner = document.getElementById('pwa-install-banner');
        const topBarVisible = topBar && getComputedStyle(topBar).display !== 'none';
        const topBarH = topBarVisible ? Math.ceil(topBar.getBoundingClientRect().height) : 0;
        root.style.setProperty('--tm-topbar-h', topBarH + 'px');
        const urgVisible = urg && getComputedStyle(urg).display !== 'none';
        const urgH = urgVisible ? Math.ceil(urg.getBoundingClientRect().height) : 0;
        // El banner de instalar PWA es fixed:top:0 y flota por encima de todo
        // (z-index más alto que el header) — cuando está visible hay que
        // empujar el header hacia abajo su altura real, si no lo tapa.
        const pwaVisible = pwaBanner && pwaBanner.classList.contains('pwa-show');
        const pwaH = pwaVisible ? Math.ceil(pwaBanner.getBoundingClientRect().height) : 0;
        root.style.setProperty('--tm-pwa-h', pwaH + 'px');
        // --tm-header-h debe representar solo la fila superior del header.
        // Antes se medía .header completo, que incluye la barra de moneda; eso
        // duplicaba el offset y podía provocar saltos/solapes al hacer scroll.
        const headerH = headerContent
            ? Math.ceil(headerContent.getBoundingClientRect().height)
            : (header ? Math.ceil(header.getBoundingClientRect().height) : 70);
        const currencyH = currencyBar ? Math.ceil(currencyBar.getBoundingClientRect().height) : 0;
        root.style.setProperty('--tm-urgencia-h', urgH + 'px');
        root.style.setProperty('--tm-header-h', headerH + 'px');
        root.style.setProperty('--tm-currency-h', currencyH + 'px');
    } catch (e) {}
}


function getNumeroWhatsApp() {
    return localStorage.getItem('whatsappNumero') || '5354320170';
}


function cargarNumeroWhatsApp() {
    const saved = localStorage.getItem('whatsappNumero') || localStorage.getItem('whatsappNumber');
    const input = document.getElementById('adminWhatsappNum');
    if (input && saved) input.value = saved;
}

// Texto real de cobertura/costo de envío — lo escribe el admin (⚙️ Configuración → 🚚 Envío).
// Sin valor guardado, no se inventa "toda Cuba" ni ningún alcance: se muestra un texto
// genérico honesto que no promete cobertura que no existe.
/* 🚚 Mensajería: las zonas las escribe el dueño en ⚙️ Configuración y viajan en
   config.json → `envios` = {zonas:[{nombre, precio, tiempo}], resto, ts}. La
   tienda las guarda en `tm_envios_cfg` al leer config.json (index.html), así
   que les llegan a TODOS los clientes — el texto de antes vivía solo en el
   localStorage del teléfono del gestor y ningún cliente lo veía nunca.
   Siempre se paga al recibir (dueño, 18-nov-2026): eso no es configurable.
   Sin configuración: mensajería en La Habana, el resto por WhatsApp. */
const TM_ENVIOS_DEF = { zonas: [{ nombre: 'La Habana', precio: '', tiempo: '' }],
                        resto: 'Al resto del país lo coordinamos por WhatsApp (encomienda o transportista).' };
function tmEnviosNormalizar(o) {
    if (!o || !Array.isArray(o.zonas)) return null;
    const t = (v, n) => String(v == null ? '' : v).replace(/[<>]/g, '').trim().slice(0, n);
    const zonas = o.zonas.map(z => ({ nombre: t(z && z.nombre, 60), precio: t(z && z.precio, 40), tiempo: t(z && z.tiempo, 40) }))
        .filter(z => z.nombre).slice(0, 20);
    if (!zonas.length) return null;
    return { zonas, resto: t(o.resto, 200) || TM_ENVIOS_DEF.resto, ts: Number(o.ts) || 0 };
}
function tmEnviosCfg() {
    try {
        const o = tmEnviosNormalizar(JSON.parse(localStorage.getItem('tm_envios_cfg') || 'null'));
        if (o) return o;
    } catch (e) {}
    return TM_ENVIOS_DEF;
}
// La línea corta de la ficha: cabe a 320 px.
function getEnvioTexto() {
    const z = tmEnviosCfg().zonas;
    if (z.length === 1) return 'Mensajería en ' + z[0].nombre + (z[0].precio ? ' · ' + z[0].precio : '');
    return 'Mensajería en ' + z[0].nombre + ' y ' + (z.length - 1) + ' zona' + (z.length > 2 ? 's' : '') + ' más';
}
function cargarEnvioTexto() {
    if (typeof window !== 'undefined' && typeof window.tmEnviosPintar === 'function') window.tmEnviosPintar();
}

function _gaEvent(name, params) {
    try { if (typeof gtag === 'function') gtag('event', name, params || {}); } catch(e) {}
}
function contactarWhatsApp() {
    _gaEvent('contact', { method: 'whatsapp_general' });
    const numeroWhatsApp = getNumeroWhatsApp();
    let texto = 'Hola, me interesa conocer más sobre tus productos. ¿Puedes ayudarme?';
    try {
        // Try to include the featured/highlighted product name for context
        const ofertaId = localStorage.getItem('ofertaDiaId');
        const ps = typeof productos !== 'undefined' ? productos : [];
        let prod = ofertaId ? ps.find(p => String(p.id) === String(ofertaId)) : null;
        if (!prod) {
            prod = ps.find(p => (p.masVendido === true || p.masVendido === 'true') && p.stock > 0 && p.precioActual > 0);
        }
        if (prod && prod.nombre) {
            texto = 'Hola, vi el producto "' + prod.nombre + '" en TiendaMax y me interesa. ¿Está disponible?';
        }
    } catch(e) {}
    window.open(`https://wa.me/${numeroWhatsApp}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener,noreferrer');
}

// ═══════════════════════════════════════════════════════
//  🌗 MODO CLARO / OSCURO
//  El sitio es OSCURO por defecto (tema premium).
//  El usuario puede alternar a CLARO con el botón ☀️/🌙.
//  Se guarda en localStorage como 'tm_theme' = 'light' | 'dark'
// ═══════════════════════════════════════════════════════
function aplicarTema(tema) {
    // tema: 'light' o 'dark' (cualquier otra cosa = dark)
    const claro = (tema === 'light');
    document.body.classList.toggle('light-mode', claro);
    // Limpiar la clase preliminar que pusimos en <html> para evitar parpadeo
    document.documentElement.classList.remove('tm-pre-light');
    // Actualizar TODOS los botones de tema (puede haber más de uno)
    document.querySelectorAll('.theme-toggle').forEach(btn => {
        // En claro mostramos 🌙 (acción = ir a oscuro). En oscuro mostramos ☀️.
        const icon = claro ? '🌙' : '☀️';
        if (btn.classList.contains('mobile-theme-btn')) {
            // Botón del menú móvil: muestra texto + icono
            btn.textContent = icon + ' Tema: ' + (claro ? 'Oscuro' : 'Claro');
        } else {
            btn.textContent = icon;
        }
        btn.setAttribute('aria-label', claro ? 'Activar modo oscuro' : 'Activar modo claro');
        btn.setAttribute('title',      claro ? 'Activar modo oscuro' : 'Activar modo claro');
    });
    // Color del navegador (theme-color del browser bar)
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', claro ? '#FAF8F5' : '#0D0D0D');
    try { localStorage.setItem('tm_theme', claro ? 'light' : 'dark'); } catch(e) {}
}

function toggleDarkMode() {
    const esClaroAhora = document.body.classList.contains('light-mode');
    aplicarTema(esClaroAhora ? 'dark' : 'light');
}

function _initTema() {
    let pref = null;
    try { pref = localStorage.getItem('tm_theme'); } catch(e) {}
    // Migración suave desde la versión anterior (darkMode booleano)
    if (pref === null) {
        try {
            const legacy = localStorage.getItem('darkMode');
            if (legacy === 'false') pref = 'light';
            else pref = 'dark';
            localStorage.setItem('tm_theme', pref);
            localStorage.removeItem('darkMode');
        } catch(e) { pref = 'dark'; }
    }
    aplicarTema(pref === 'light' ? 'light' : 'dark');
}
// Ejecutar lo antes posible
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initTema);
} else {
    _initTema();
}

// mostrarNotificacion defined in tm-toast.js

function _tmToastProducto(p) {
    document.querySelectorAll('.tm-toast-prod').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.className = 'tm-toast-prod';
    const img = document.createElement('img');
    img.className = 'tm-toast-img';
    img.src = p.imagen || '';
    img.alt = '';
    const info = document.createElement('div');
    info.className = 'tm-toast-info';
    const nombre = document.createElement('div');
    nombre.className = 'tm-toast-nombre';
    nombre.textContent = p.nombre;
    const precio = document.createElement('div');
    precio.className = 'tm-toast-precio';
    precio.textContent = typeof formatPrecio === 'function' ? formatPrecio(p.precioActual) : ('$' + Number(p.precioActual).toFixed(2) + ' USD');
    info.appendChild(nombre);
    info.appendChild(precio);
    const check = document.createElement('div');
    check.className = 'tm-toast-check';
    check.textContent = '✓';
    toast.appendChild(img);
    toast.appendChild(info);
    toast.appendChild(check);
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 250); }, 3000);
}

// ===== NAVEGACIÓN ENTRE VISTAS =====

function tmElementoVisible(id) {
    const el = document.getElementById(id);
    return !!(el && getComputedStyle(el).display !== 'none');
}

function tmVistaInicioActiva() {
    const bodyBloqueaBanner = document.body && document.body.classList.contains('tm-no-oferta-banner');
    const inicio = document.getElementById('vistaInicio');
    const inicioVisible = !inicio || getComputedStyle(inicio).display !== 'none';
    const detalleAbierto = tmElementoVisible('productDetailModal') && !document.getElementById('productDetailModal').classList.contains('hidden');
    const otraVistaVisible = tmElementoVisible('vistaCategoria') || tmElementoVisible('vistaMeGusta') || tmElementoVisible('vistaPedidos');
    return inicioVisible && !detalleAbierto && !otraVistaVisible && !bodyBloqueaBanner;
}

function actualizarVisibilidadBannerOferta(esHome) {
    const banner = document.getElementById('urgenciaBanner');
    if (document.body) document.body.classList.toggle('tm-no-oferta-banner', !esHome);
    // La franja #urgenciaBanner ya no existe: las rebajas son #rebajasHome,
    // dentro del inicio. Al volver a él se repintan igual.
    if (!banner) { if (esHome) verificarOfertasYMostrarBanner(); return; }
    if (esHome) {
        if (document.body) document.body.classList.remove('tm-no-oferta-banner');
        verificarOfertasYMostrarBanner();
    } else {
        banner.style.setProperty('display', 'none', 'important');
        banner.onclick = null;
        if (typeof actualizarOffsetsUI === 'function') setTimeout(actualizarOffsetsUI, 0);
    }
}

function mostrarVistaInicio() {
    document.getElementById('vistaInicio').style.display = 'block';
    document.getElementById('vistaCategoria').style.display = 'none';
    // Me gusta y Mis pedidos son vistas aparte: volver al inicio desde ellas
    // (el logo, «Inicio» del menú, la barra inferior) las dejaba abiertas
    // encima, sin cerrar. Sus propios botones «volver» ya llamaban a esto
    // después de ocultarse, así que no cambia nada para ellos.
    ['vistaMeGusta', 'vistaPedidos'].forEach(function (id) {
        const v = document.getElementById(id);
        if (v) v.style.display = 'none';
    });
    actualizarVisibilidadBannerOferta(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function mostrarVistaCategoria(categoria) {
    categoriaSeleccionada = categoria;
    subcategoriaSeleccionada = 'Todas';

    // RESILIENCIA: si el array de productos en memoria está vacío
    // pero hay datos en localStorage (caso PWA con cache), recargarlos.
    if ((!Array.isArray(productos) || productos.length === 0)) {
        try {
            const cached = tmParseArray(localStorage.getItem('productos'));
            if (Array.isArray(cached) && cached.length > 0) {
                productos = tmSoloVisibles(cached);
                
            }
        } catch(e) {}
    }

    // Si navegamos a una categoría específica (no "Todas"), limpiar filtros
    // de búsqueda previos para que aparezcan todos los productos de la categoría.
    // Si vamos a "Todas", mantener los filtros (puede venir de aplicarBusquedaHero).
    if (categoria !== 'Todas') {
        _heroSearchActivo = '';
        _heroPrecioMin = 0;
        _heroPrecioMax = Infinity;
        _heroSoloConStock = false;
        _heroOrden = '';
        const heroInput = document.getElementById('heroSearchInput');
        if (heroInput) heroInput.value = '';
    }
    document.getElementById('vistaInicio').style.display = 'none';
    document.getElementById('vistaCategoria').style.display = 'block';
    actualizarVisibilidadBannerOferta(false);

    // Mismo ícono de línea que la tarjeta de categoría (SVG de constantes
    // propias; el nombre de la categoría sí se escapa).
    // Buscando, la cabecera dice qué se buscó: «Todos los Productos · 43
    // disponibles» encima de los resultados de «inversor» no decía nada.
    const _buscando = categoria === 'Todas' && typeof _heroSearchActivo !== 'undefined' && _heroSearchActivo;
    const titulo = _buscando
        ? '🔎 Resultados para «' + escapeHtml(_heroSearchActivo) + '»'
        : categoria === 'Todas'
        ? obtenerIconoCategoriaSVG('Todas') + ' Todos los Productos'
        : obtenerIconoCategoriaSVG(categoria) + ' ' + escapeHtml(categoria);
    document.getElementById('tituloCategoriaActual').innerHTML = titulo;

    actualizarBotonesCategorias();
    renderizarSubcategoriaTabs();
    renderizarProductos();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderizarSubcategoriaTabs() {
    const tabsContainer = document.getElementById('subcategoriaTabs');
    if (!tabsContainer) return;

    // El conteo va PRIMERO, antes de los return de abajo. Estaba al final, así
    // que en "Todas" —y en cualquier categoría sin subcategorías— la función
    // salía antes de llegar a él y el número se quedaba con el de la categoría
    // anterior: se volvía de WIFI a Todas y seguía diciendo "29 productos".
    actualizarCategoriaStats();

    // Cuando es "Todas" no hay subcategoría tabs
    if (categoriaSeleccionada === 'Todas') {
        tabsContainer.style.display = 'none';
        return;
    }

    // Obtener subcategorías de la categoría actual (sin las apagadas en el panel)
    const subcats = ((typeof subcategorias !== 'undefined' && subcategorias[categoriaSeleccionada])
        ? subcategorias[categoriaSeleccionada]
        : []).filter(s => _tmEsPanel() || !tmCatApagada(categoriaSeleccionada, s));

    if (subcats.length === 0) {
        tabsContainer.style.display = 'none';
        return;
    }

    tabsContainer.style.display = 'flex';
    tabsContainer.innerHTML = '';

    // Tab "Todas" para esta categoría
    const tabTodas = document.createElement('button');
    tabTodas.className = `subcategoria-tab ${subcategoriaSeleccionada === 'Todas' ? 'active' : ''}`;
    // Era la única pestaña con emoji de color: desentonaba al lado de las
    // demás, que van solo con texto. Se deja el texto a secas.
    const _nTodos = productos.filter(p => p.categoria === categoriaSeleccionada && Number(p.stock) > 0).length;
    tabTodas.innerHTML = `<span class="tab-label">Todos</span><small class="tab-n">${_nTodos}</small>`;
    tabTodas.onclick = () => seleccionarSubcategoria('Todas');
    tabsContainer.appendChild(tabTodas);

    // Lo que se puede comprar en cada una (stock > 0), igual que las tarjetas del
    // inicio: el cliente ve de un vistazo dónde hay y dónde no.
    const _dispSub = subcat => productos.filter(p => p.categoria === categoriaSeleccionada && p.subcategoria === subcat && Number(p.stock) > 0).length;
    subcats.forEach(subcat => {
        const tab = document.createElement('button');
        const n = _dispSub(subcat);
        tab.className = `subcategoria-tab ${subcategoriaSeleccionada === subcat ? 'active' : ''}${n === 0 ? ' sin-stock' : ''}`;
        tab.innerHTML = `<span class="tab-label">${escapeHtml(subcat)}</span><small class="tab-n">${n}</small>`;
        tab.onclick = () => seleccionarSubcategoria(subcat);
        tabsContainer.appendChild(tab);
    });
    // La pestaña elegida queda a la vista aunque la fila sea más ancha que la pantalla.
    const _act = tabsContainer.querySelector('.subcategoria-tab.active');
    if (_act && tabsContainer.scrollWidth > tabsContainer.clientWidth) {
        tabsContainer.scrollLeft = Math.max(0, _act.offsetLeft - (tabsContainer.clientWidth - _act.offsetWidth) / 2);
    }

}

function seleccionarSubcategoria(subcat) {
    subcategoriaSeleccionada = subcat;
    renderizarSubcategoriaTabs();
    renderizarProductos();
}

function actualizarCategoriaStats() {
    const statsEl = document.getElementById('categoriaStats');
    if (!statsEl) return;
    // Lo mismo que cuenta su tarjeta del inicio («5 disponibles») y, aparte,
    // los agotados que también se ven. Decía «8 productos» junto a una
    // tarjeta de «5 disponibles»: dos cifras que no cuadraban. Los agotados
    // siguen en la rejilla a propósito (para el «avísame»), así que se
    // cuentan, pero por separado.
    const sub = (typeof subcategoriaSeleccionada !== 'undefined' && subcategoriaSeleccionada !== 'Todas') ? subcategoriaSeleccionada : null;
    const _q = (categoriaSeleccionada === 'Todas' && typeof _heroSearchActivo !== 'undefined') ? _heroSearchActivo : '';
    const lista = productos.filter(p => (categoriaSeleccionada === 'Todas' || p.categoria === categoriaSeleccionada)
        && (!sub || p.subcategoria === sub)
        && (!_q || typeof tmCoincideBusqueda !== 'function' || tmCoincideBusqueda(p, _q)));
    const disp = lista.filter(p => Number(p.stock) > 0).length, agot = lista.length - disp;
    statsEl.textContent = `${disp} disponible${disp !== 1 ? 's' : ''}` + (agot ? ` · ${agot} agotado${agot !== 1 ? 's' : ''}` : '');
}

function volverAlInicio() {
    mostrarVistaInicio();
}

// ===== RENDERIZAR CATEGORÍAS EN LA HOME =====

// Oculta el banner de oferta si el producto está agotado
function verificarStockOfertaBanner() {
    try {
        const id = localStorage.getItem('ofertaDiaId');
        if (!id) return;
        const prod = productos.find(p => String(p.id) === String(id));
        if (!prod) return;
        const agotado = Number(prod.stock) <= 0;
        const banner = document.getElementById('urgenciaBanner');
        if (!banner) return;
        if (agotado) {
            banner.style.setProperty('display', 'none', 'important');
            banner.onclick = null;
            if (document.body) document.body.classList.add('tm-no-oferta-banner');
        }
    } catch(e) {}
}

// Categorías con pocos productos (< 3) van a un desplegable "Ver más", para que
// la vitrina no se vea vacía con estantes de 1 solo producto. Reutilizado por
// los dos renderers (instantáneo y con datos frescos).
const TM_CAT_MIN = 3;
const TM_CAT_MAX_MOVIL = 4;
/* Las tarjetas de categoría van de más a menos DISPONIBLES (a igualdad, el orden de
   siempre): con un tope de tarjetas en el móvil, una categoría con muchos productos
   no puede quedar al final detrás de «Ver más» solo por haberse creado después. */
function tmCatsPorDisponibles(prods, cats) {
    const n = c => (prods || []).filter(p => p.categoria === c && Number(p.stock) > 0).length;
    return (cats || []).map((c, i) => ({ c, i, n: n(c) })).sort((a, b) => (b.n - a.n) || (a.i - b.i)).map(x => x.c);
}
function _tmCatEsMovil() { try { return window.matchMedia('(max-width: 899px)').matches; } catch (e) { return false; } }
function _tmCatVerMas(grid, extras) {
    if (!grid) return;
    const cont = grid.parentNode; if (!cont) return;
    const oldBtn = document.getElementById('catVerMasBtn'); if (oldBtn) oldBtn.remove();
    const oldWrap = document.getElementById('catExtraWrap'); if (oldWrap) oldWrap.remove();
    if (!extras || !extras.length) return;

    // Mismas tarjetas .categoria-card que la grilla principal: heredan el
    // diseño nuevo (vidrio, variantes de color e íconos SVG) sin duplicar CSS.
    const wrap = document.createElement('div');
    wrap.id = 'catExtraWrap';
    // 'oculto' es una clase con display:none !important — el display:grid
    // !important de .categorias-grid (styles.css) le gana a un style inline
    // sin !important, así que esconderlo por inline no funciona.
    wrap.className = 'categorias-grid cat-extra-oculto';
    // Además de la clase, el display en línea CON !important: así ocultarse no
    // depende de que el CSS esté fresco (si el navegador guardó un bundle.css
    // viejo sin .cat-extra-oculto, las extras salían siempre visibles).
    wrap.style.setProperty('display', 'none', 'important');
    extras.forEach(e => {
        const c = document.createElement('div');
        c.className = 'categoria-card';
        // Sin esto las tarjetas del desplegable salían blancas: el color
        // venía de :nth-child dentro de .categorias-grid y esta es OTRA
        // grilla, así que la cuenta empezaba de cero.
        if (typeof tmPintarCategoria === 'function') tmPintarCategoria(c, e.cat);
        const icon = document.createElement('span');
        icon.className = 'cat-icon';
        const svg = (typeof obtenerIconoCategoriaSVG === 'function') ? obtenerIconoCategoriaSVG(e.cat) : null;
        if (svg) icon.innerHTML = svg; else icon.textContent = e.icon;
        const nm = document.createElement('span');
        nm.className = 'cat-name';
        nm.textContent = e.name;
        const ct = document.createElement('span');
        ct.className = 'cat-count';
        // Cuentan disponibles (ver renderizarCategoriasHome). Con cero, lo que
        // hay dentro está agotado: "Próximamente" prometía una reposición que
        // nadie ha anunciado.
        ct.textContent = e.count === 0 ? 'Agotados ahora' : e.count + ' disponible' + (e.count !== 1 ? 's' : '');
        c.append(icon, nm, ct);
        c.onclick = () => mostrarVistaCategoria(e.cat);
        wrap.appendChild(c);
    });

    const btn = document.createElement('button');
    btn.id = 'catVerMasBtn'; btn.type = 'button';
    btn.className = 'cat-vermas-btn';
    const setLabel = open => { btn.textContent = open ? '− Ver menos' : '+ Ver más categorías (' + extras.length + ')'; };
    setLabel(false);
    btn.onclick = () => {
        const abrir = wrap.classList.contains('cat-extra-oculto');
        wrap.classList.toggle('cat-extra-oculto', !abrir);
        // flex, no grid: en el inicio las categorías son una fila que se
        // desliza (css/portada.css). Con grid en línea y !important, el CSS no
        // podía corregirlo y las extras salían una debajo de otra.
        if (abrir) wrap.style.setProperty('display', 'flex', 'important');
        else       wrap.style.setProperty('display', 'none', 'important');
        setLabel(abrir);
    };

    cont.appendChild(btn);
    cont.appendChild(wrap);
}

// Calificación real del hero (fila de confianza): promedio de TODAS las reseñas
// del catálogo (resenas-cache.json), no un número inventado. Se carga una sola vez.
let _tmRatingHeroCargado = false;
async function _tmCargarRatingHero() {
    if (_tmRatingHeroCargado) return;
    _tmRatingHeroCargado = true;
    const el = document.getElementById('ndStatRating');
    if (!el) return;
    try {
        const data = await tmResenasCache();
        if (!data) return;
        const porProducto = (data && data.por_producto) || {};
        let suma = 0, total = 0;
        Object.values(porProducto).forEach(arr => {
            if (Array.isArray(arr)) arr.forEach(r => { suma += Number(r.estrellas) || 0; total++; });
        });
        if (total > 0) {
            el.innerHTML = (suma / total).toFixed(1) + '<i>★</i>';
            const n = document.getElementById('ndStatRatingN');
            if (n) n.textContent = total + (total === 1 ? ' reseña' : ' reseñas');
        }
    } catch (e) { /* deja el valor por defecto del HTML */ }
}

function renderizarCategoriasHome() {
    const grid = document.getElementById('categoriasGrid');
    if (!grid) return;

    grid.innerHTML = '';

    // Lo que se puede comprar hoy, la misma cifra que la tarjeta "Todos".
    // Antes era productos.length con un "+": 138 contando los agotados, junto
    // a un "Todos · 77 disponibles" — el cliente veía dos números que no
    // cuadraban, y el "+" prometía más de lo que hay.
    const _dispHero = productos.filter(p => Number(p.stock) > 0).length;
    const heroStatProductos = document.getElementById('ndStatProductos');
    if (heroStatProductos) heroStatProductos.textContent = _dispHero;
    const heroChipCount = document.getElementById('opChipCount');
    if (heroChipCount) heroChipCount.textContent = _dispHero;
    _tmCargarRatingHero();

    // Ícono de línea (SVG) como el preview; emoji solo de respaldo o si el
    // admin guardó un ícono personalizado para la categoría.
    const _svgCat = (cat) => (typeof obtenerIconoCategoriaSVG === 'function' && obtenerIconoCategoriaSVG(cat)) || null;

    const cardTodas = document.createElement('div');
    cardTodas.className = 'categoria-card';
    if (typeof tmPintarCategoria === 'function') tmPintarCategoria(cardTodas, 'todos');
    /* Lo que cuenta cada tarjeta son los DISPONIBLES, no el catálogo entero:
       "Celulares · 9 productos" con los nueve agotados manda al cliente a una
       estantería vacía. Una categoría sin nada disponible cae al desplegable
       "Ver más" (no desaparece: sus agotados siguen ahí para pedir aviso). */
    const _disp = (lista) => lista.filter(p => Number(p.stock) > 0).length;
    const totalProductos = _disp(productos);
    cardTodas.innerHTML = `
        <span class="cat-icon">${_svgCat('todos') || '🛍️'}</span>
        <span class="cat-name">Todos</span>
        <span class="cat-count">${safeNum(totalProductos)} disponible${totalProductos !== 1 ? 's' : ''}</span>
    `;
    cardTodas.onclick = () => mostrarVistaCategoria('Todas');
    grid.appendChild(cardTodas);

    // Contar masVendidos por categoría para el badge + POPULAR
    const mvPorCat = {};
    productos.forEach(p => {
        if ((p.masVendido === true || p.masVendido === 'true') && p.stock > 0) {
            mvPorCat[p.categoria] = (mvPorCat[p.categoria] || 0) + 1;
        }
    });
    const maxMV = Math.max(...Object.values(mvPorCat), 0);

    const _catDisplayNames = { 'WIFI': 'REDES', 'ENERGIA': 'ENERGÍA', 'UTILES': 'ÚTILES' };
    const _extras = [];
    let _tmMostradas = 0;
    // Incluye las categorías que solo existen dentro de los productos: si no,
    // sus productos no tienen tarjeta por la que llegar (ver tmCategoriasVisibles).
    tmCatsPorDisponibles(productos, tmCategoriasVisibles(productos, categorias)).forEach(cat => {
        const count = _disp(productos.filter(p => p.categoria === cat));
        const displayCat = _catDisplayNames[cat] || cat;
        // Pocas unidades (< 3) → al desplegable "Ver más"
        // En el móvil solo caben TM_CAT_MAX_MOVIL tarjetas antes de la rebaja: con más, la
        // oferta (lo que se compra) quedaba bajo la primera pantalla. El resto, en «Ver más».
        if (count < TM_CAT_MIN || (_tmCatEsMovil() && _tmMostradas >= TM_CAT_MAX_MOVIL)) {
            // Sin escapeHtml: _tmCatVerMas inserta con textContent, no innerHTML
            _extras.push({ cat, count, name: displayCat, icon: obtenerIconoCategoria(cat) });
            return;
        }
        _tmMostradas++;
        const mv = mvPorCat[cat] || 0;
        const isPopular = mv > 0 && (mv === maxMV || mv >= 2);
        const card = document.createElement('div');
        card.className = 'categoria-card' + (isPopular ? ' cat-popular' : '');
        // Color de la categoría (tm-iconos): va con el nombre, no con la
        // posición, así la misma categoría mantiene su tono al reordenarse.
        if (typeof tmPintarCategoria === 'function') tmPintarCategoria(card, cat);
        card.innerHTML = `
            <span class="cat-popular-badge">+ Popular</span>
            <span class="cat-icon">${_svgCat(cat) || escapeHtml(obtenerIconoCategoria(cat))}</span>
            <span class="cat-name">${escapeHtml(displayCat)}</span>
            <span class="cat-count">${safeNum(count) + ' disponible' + (count !== 1 ? 's' : '')}</span>
        `;
        card.onclick = () => mostrarVistaCategoria(cat);
        grid.appendChild(card);
    });
    _tmCatVerMas(grid, _extras);
    // Dispara animaciones CSS DESPUÉS de que el DOM está poblado
    // Si ya tiene tm-rendered (del render instantáneo), no la quitar para evitar parpadeo
    if (!grid.classList.contains('tm-rendered')) {
        requestAnimationFrame(() => grid.classList.add('tm-rendered'));
    }
}

// ===== RENDERIZAR MÁS VENDIDOS =====

// ── Carrusel de "Productos Destacados" ──────────────────────────
// Deslizamiento horizontal con flechas, puntos y avance automático.
// renderizarMasVendidos() lo llama cada vez que repinta la fila (los datos
// se refrescan desde GitHub/Firebase), así que lo primero es limpiar el
// estado anterior: si no, se acumulan intervalos y listeners duplicados.
let _mvSliderEstado = null;
function _tmInitDestacadosSlider() {
    const grid = document.getElementById('masVendidosGrid');
    const wrap = document.getElementById('mvSliderWrap');
    if (!grid || !wrap) return;

    // Limpieza del render anterior
    if (_mvSliderEstado) {
        clearInterval(_mvSliderEstado.timer);
        _mvSliderEstado.limpiar();
        _mvSliderEstado = null;
    }

    const cards = Array.from(grid.children);
    const prev = document.getElementById('mvPrev');
    const next = document.getElementById('mvNext');
    const dotsWrap = document.getElementById('mvDots');

    if (dotsWrap) dotsWrap.innerHTML = '';
    if (cards.length < 2) { wrap.classList.add('mv-sin-controles'); return; }

    // Los controles solo tienen sentido si la fila realmente desborda. Con 2
    // destacados en escritorio entran de sobra y unas flechas que no mueven
    // nada confunden; en móvil las mismas 2 sí desbordan y ahí sí van.
    const hayDesborde = () => grid.scrollWidth > grid.clientWidth + 4;
    const aplicarControles = () => wrap.classList.toggle('mv-sin-controles', !hayDesborde());
    aplicarControles();
    window.addEventListener('resize', aplicarControles);

    let pagina = 0;
    const dots = cards.map((_, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('aria-label', 'Ver destacado ' + (i + 1));
        if (i === 0) b.classList.add('active');
        b.addEventListener('click', () => { pausar(); irA(i); reanudar(); });
        dotsWrap.appendChild(b);
        return b;
    });

    function marcar(i) {
        pagina = ((i % cards.length) + cards.length) % cards.length;
        dots.forEach((d, n) => d.classList.toggle('active', n === pagina));
    }
    function irA(i) {
        marcar(i);
        const card = cards[pagina];
        if (!card) return;
        // scrollTo relativo: centra la tarjeta sin depender de anchos fijos
        const r = card.getBoundingClientRect();
        const g = grid.getBoundingClientRect();
        grid.scrollTo({ left: grid.scrollLeft + (r.left - g.left) - 8, behavior: 'smooth' });
    }

    let timer = null;
    const reducido = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function reanudar() {
        if (reducido) return;      // sin auto-avance si el usuario pidió menos movimiento
        if (!hayDesborde()) return; // nada que rotar: no gastar un intervalo de fondo
        clearInterval(timer);
        timer = setInterval(() => irA(pagina + 1), 5000);
        if (_mvSliderEstado) _mvSliderEstado.timer = timer;
    }
    function pausar() { clearInterval(timer); }

    const onPrev = () => { pausar(); irA(pagina - 1); reanudar(); };
    const onNext = () => { pausar(); irA(pagina + 1); reanudar(); };
    if (prev) prev.addEventListener('click', onPrev);
    if (next) next.addEventListener('click', onNext);
    grid.addEventListener('mouseenter', pausar);
    grid.addEventListener('mouseleave', reanudar);

    // Al deslizar con el dedo/trackpad, sincronizar el punto activo
    let scrollTimer = null;
    const onScroll = () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
            const g = grid.getBoundingClientRect();
            let cerca = 0, min = Infinity;
            cards.forEach((c, i) => {
                const d = Math.abs(c.getBoundingClientRect().left - g.left);
                if (d < min) { min = d; cerca = i; }
            });
            marcar(cerca);
        }, 120);
    };
    grid.addEventListener('scroll', onScroll, { passive: true });

    // Solo rota mientras se ve. Sin esto seguía desplazando cada 5s con el
    // usuario leyendo el footer: trabajo de layout y batería a cambio de nada,
    // que se nota justo en los teléfonos modestos a los que apunta el sitio.
    let visObs = null;
    if ('IntersectionObserver' in window) {
        visObs = new IntersectionObserver(entradas => {
            if (entradas[0].isIntersecting) reanudar(); else pausar();
        }, { threshold: 0.15 });
        visObs.observe(wrap);
    }
    // Tampoco rota con la pestaña en segundo plano
    const onVisibilidad = () => { if (document.hidden) pausar(); else reanudar(); };
    document.addEventListener('visibilitychange', onVisibilidad);

    _mvSliderEstado = {
        timer,
        limpiar() {
            if (prev) prev.removeEventListener('click', onPrev);
            if (next) next.removeEventListener('click', onNext);
            grid.removeEventListener('mouseenter', pausar);
            grid.removeEventListener('mouseleave', reanudar);
            grid.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', aplicarControles);
            document.removeEventListener('visibilitychange', onVisibilidad);
            if (visObs) visObs.disconnect();
            clearTimeout(scrollTimer);
        }
    };
    // Sin arranque directo: lo enciende el observer cuando la fila entra en
    // pantalla (y si no hay observer, se arranca aquí).
    if (!visObs) reanudar();
}

function renderizarMasVendidos() {
    const grid = document.getElementById('masVendidosGrid');
    const vacio = document.getElementById('masVendidosVacio');
    if (!grid) return;

    // El catálogo vacío no es "no hay destacados": es que todavía no ha
    // llegado. Esta función se llama varias veces durante el arranque, y al
    // llegar sin datos borraba los esqueletos y ponía "Pronto publicaremos
    // nuestros destacados" — un mensaje falso, y la sección se quedaba en 24px
    // de alto: los tres textos pegados, las flechas flotando en el vacío y
    // Categorías encima. Con el catálogo aún fuera, se deja el esqueleto.
    if (!Array.isArray(productos) || productos.length === 0) {
        if (vacio) vacio.style.display = 'none';
        if (typeof _tmInyectarSkeletons === 'function') _tmInyectarSkeletons();
        return;
    }

    /* Los destacados los marca el gestor a mano (masVendido). Con pocos marcados
       —hoy uno solo con stock— la sección enseñaba UNA tarjeta, la segunda
       cosa que ve el cliente en la portada. Si hay menos de DESTACADOS_MIN, se
       completa hasta DESTACADOS_MAX con lo que se puede comprar ahora.
       Lo REBAJADO no entra en el relleno: ya sale entero en «Rebaja» justo
       encima, y enseñarlo dos veces seguidas parece un fallo (lo fue: la primera
       versión prefería lo rebajado). Solo si no hubiera otra cosa, se usa.
       El relleno reparte entre categorías (la que más stock tiene primero, y de
       cada una lo que más hay), o saldrían seis aceites. Lo marcado a mano va
       siempre delante. */
    const DESTACADOS_MIN = 4, DESTACADOS_MAX = 6;
    const masVendidos = productos.filter(p => (p.masVendido === true || p.masVendido === 'true') && p.stock > 0);
    let productosAMostrar = masVendidos;
    if (masVendidos.length < DESTACADOS_MIN) {
        const ya = new Set(masVendidos.map(p => String(p.id)));
        const rebajado = p => Number(p.precioOriginal) > Number(p.precioActual);
        const hay = p => !ya.has(String(p.id)) && p.precioActual > 0 && p.stock > 0;
        const porCategoria = lista => {
            const grupos = {};
            lista.sort((a, b) => b.stock - a.stock).forEach(p => { (grupos[p.categoria || ''] = grupos[p.categoria || ''] || []).push(p); });
            const colas = Object.values(grupos).sort((a, b) => b[0].stock - a[0].stock);
            const out = [];
            for (let i = 0; colas.some(c => c.length > i); i++) colas.forEach(c => { if (c[i]) out.push(c[i]); });
            return out;
        };
        const nuevos = porCategoria(productos.filter(p => hay(p) && !rebajado(p)));
        const repetidos = porCategoria(productos.filter(p => hay(p) && rebajado(p)));
        productosAMostrar = masVendidos.concat(nuevos, repetidos).slice(0, Math.max(DESTACADOS_MAX, masVendidos.length));
    }

    /* El constructor de tarjetas (_tmCrearCard) lo define renderizarProductos
       al pintar la rejilla de productos, y en la PRIMERA visita esa rejilla
       aún no se ha pintado: tm-init solo la pinta al arrancar si el
       catálogo ya estaba guardado de otra visita. Así, quien entraba por
       primera vez veía "Productos Destacados" vacío, sin error ninguno; quien
       repetía, lleno. Se pinta aquí igual que en esa segunda visita. */
    if (typeof window._tmCrearCard !== 'function' && typeof renderizarProductos === 'function') {
        try { renderizarProductos(); } catch (e) {}
    }

    // Fade out skeletons before rendering real cards
    if (typeof _tmRemoverSkeletons === 'function') _tmRemoverSkeletons('masVendidosGrid');
    grid.innerHTML = '';

    if (productosAMostrar.length === 0) {
        if (vacio) vacio.style.display = 'block';
        return;
    }
    if (vacio) vacio.style.display = 'none';

    // Reutiliza el mismo constructor de tarjeta que la grilla principal
    // (tm-ui.src.js, expuesto como window._tmCrearCard) para que "Más
    // Vendidos" se vea idéntico a las tarjetas nuevas, sin duplicar markup.
    productosAMostrar.forEach(producto => {
        if (typeof window._tmCrearCard !== 'function') return;
        const card = window._tmCrearCard(producto, { lazy: true });
        // .mv-card = tratamiento visual propio de destacados (ver oficial-plus.css).
        // No lleva .tm-anim-card: el reveal por scroll deja las tarjetas en
        // opacity:0 hasta que entran en viewport, y dentro de un carrusel
        // horizontal las que están fuera de vista nunca "entran", así que se
        // quedaban invisibles al deslizar.
        card.classList.add('mv-card');
        grid.appendChild(card);
    });
    _tmInitDestacadosSlider();

    // Poblar la sección "Oferta del día" (se oculta sola si no hay ofertaDiaId)
    if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();
    // Poblar la sección "Oferta por tiempo limitado" (independiente de ofertaDiaId)
    if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();
    // Ocultar banner de urgencia si el producto de oferta está agotado
    verificarStockOfertaBanner();
}

