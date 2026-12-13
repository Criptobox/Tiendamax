/* ============================================================
   TiendaMax — módulo: tm-data
   Configuración global, validación campos, carga datos desde GitHub
   Extraído de script.src.js (L925–L1575, 651 líneas)
   Este archivo es código fuente. Se minifica via build_css/minify_js.
   ============================================================ */

// ===== CONFIGURACIÓN GLOBAL =====
// Constantes para autenticacion PBKDF2
/* Aquí vivían AUTH_SALT_KEY, AUTH_HASH_KEY y AUTH_ITERATIONS, con
   _generarSal, _getSalt, _hashSha256 y hashPassword: el PBKDF2 de la
   contraseña que se guardaba en este navegador. Nadie los usa desde que el
   login es la cuenta de Firebase. La cadena 'tm_auth_hash_v3' sigue
   apareciendo suelta en tm-patches como marca de "este dispositivo es del
   dueño" para no contar su visita, y eso no necesita nada de esto. */


/* Categorías y subcategorías APAGADAS desde el panel (categorias.json →
 * `apagadas`: { categorias: {CAT: {off, ts}}, subcategorias: {CAT: {SUB: {off, ts}}} }).
 *
 * Se filtra en los DATOS, no en cada pintor: la rejilla, la búsqueda, el
 * inicio, las rebajas, los destacados, la lista de deseos y Max leen todos
 * `productos` y `categorias`, y un filtro por pintor deja siempre uno que se
 * olvida. Tres reglas:
 *  · Solo en la tienda. En el panel `productos` es el catálogo que se publica:
 *    filtrarlo ahí haría creer que esos productos se borraron.
 *  · localStorage guarda SIEMPRE la lista entera (la comparte el panel, que
 *    está en el mismo origen); lo filtrado vive solo en memoria.
 *  · Se guarda una copia del estado para que la primera pintura, la que sale
 *    de la caché antes de que llegue la red, ya no enseñe lo apagado. */
let _tmApagadas = tmParseObject(localStorage.getItem('tm_cat_apagadas'));
let _tmApIdx = null;
function _tmNormCat(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}
function _tmApIndice() {
    if (_tmApIdx) return _tmApIdx;
    const a = _tmApagadas || {}, cats = new Set(), subs = new Set();
    const ac = a.categorias || {}, as = a.subcategorias || {};
    Object.keys(ac).forEach(k => { if (ac[k] && ac[k].off) cats.add(_tmNormCat(k)); });
    Object.keys(as).forEach(c => {
        const m = as[c] || {};
        Object.keys(m).forEach(s => { if (m[s] && m[s].off) subs.add(_tmNormCat(c) + '|' + _tmNormCat(s)); });
    });
    return (_tmApIdx = { cats, subs, hay: cats.size + subs.size > 0 });
}
function tmCatApagada(cat, sub) {
    const i = _tmApIndice(), c = _tmNormCat(cat);
    if (!c || !i.hay) return false;
    return i.cats.has(c) || (sub != null && i.subs.has(c + '|' + _tmNormCat(sub)));
}
function _tmEsPanel() { return !!document.getElementById('adminPanel'); }
// Un producto digital apagado en el panel (💳 Tarjetas) o sin ningún importe a
// la venta: misma regla que digital_oculto en scripts/categorias_apagadas.py.
function tmDigitalOculto(p) {
    if (!p || !p.digital) return false;
    if (p.activo === false) return true;
    return !(Array.isArray(p.importes) && p.importes.some(x => x && x.on !== false && Number(x.usdt) > 0));
}
function tmSoloVisibles(arr) {
    if (!Array.isArray(arr) || _tmEsPanel()) return arr;
    const ap = _tmApIndice().hay;
    return arr.filter(p => !p || (!(ap && tmCatApagada(p.categoria, p.subcategoria)) && !tmDigitalOculto(p)));
}
function tmCatsVisibles(arr) {
    if (!Array.isArray(arr) || _tmEsPanel() || !_tmApIndice().hay) return arr;
    return arr.filter(c => !tmCatApagada(c));
}
/* Devuelve true si el estado cambió (hay que volver a filtrar lo que ya hay). */
function tmAplicarApagadas(nuevo) {
    const antes = JSON.stringify(_tmApagadas || {});
    _tmApagadas = (nuevo && typeof nuevo === 'object' && !Array.isArray(nuevo)) ? nuevo : {};
    _tmApIdx = null;
    try { localStorage.setItem('tm_cat_apagadas', JSON.stringify(_tmApagadas)); } catch (e) {}
    return antes !== JSON.stringify(_tmApagadas);
}

/* Colores de categoría elegidos en el panel (categorias.json → `colores`:
 * {NOMBRE: '#RRGGBB'}). Se copian a localStorage `tm_cat_colores` —que lee
 * tmColorCategoria— para que la primera pintura ya salga bien. En el panel NO:
 * ahí manda lo elegido y aún sin publicar (lo escribe el propio panel).
 * Devuelve true si cambió algo (hay que repintar las tarjetas). */
function tmAplicarColores(nuevo) {
    if (_tmEsPanel()) return false;
    const limpio = {};
    if (nuevo && typeof nuevo === 'object' && !Array.isArray(nuevo)) {
        Object.keys(nuevo).forEach(k => { if (/^#[0-9a-fA-F]{6}$/.test(String(nuevo[k] || ''))) limpio[k] = String(nuevo[k]).toUpperCase(); });
    }
    const txt = JSON.stringify(limpio);
    let antes = null;
    try { antes = localStorage.getItem('tm_cat_colores'); } catch (e) {}
    if ((antes || '{}') === txt) return false;
    try { localStorage.setItem('tm_cat_colores', txt); } catch (e) {}
    return true;
}

let productos = tmSoloVisibles(tmParse(localStorage.getItem('productos'), null) || []);
let categorias = tmCatsVisibles(tmParse(localStorage.getItem('categorias'), null) || ['General']);
let usuarioAutenticado = false;
let categoriaSeleccionada = 'Todas';
let subcategoriaSeleccionada = 'Todas';

/**
 * Categorías que el sitio debe mostrar: las declaradas en categorias.json
 * MÁS las que algún producto usa aunque nadie las haya declarado.
 *
 * Por qué existe: la categoría de un producto es texto libre en el admin, así
 * que se puede crear una escribiéndola en la ficha sin pasar por la lista de
 * categorías. Cuando eso ocurre, iterar solo `categorias` deja esos productos
 * INALCANZABLES: sin tarjeta en el home, sin píldora de filtro y —lo peor—
 * sin opción en el <select> del admin, así que al editar uno de esos
 * productos el select caía a 'General' y al guardar le cambiaba la categoría
 * en silencio. Pasó de verdad con AUDIO (3 productos, ninguna tarjeta).
 *
 * Mantiene el orden declarado y añade las huérfanas al final, para no
 * reordenar el home cada vez que se publica un producto.
 */
function tmCategoriasVisibles(prods, cats) {
    const lista = Array.isArray(cats) ? cats.slice() : (Array.isArray(categorias) ? categorias.slice() : []);
    const vistas = new Set(lista.map(c => String(c)));
    const fuente = Array.isArray(prods) ? prods : (Array.isArray(productos) ? productos : []);
    fuente.forEach(p => {
        const c = (p && p.categoria != null) ? String(p.categoria).trim() : '';
        if (c && !vistas.has(c)) { vistas.add(c); lista.push(c); }
    });
    return lista;
}

// Iconos para cada categoría (Mapeo automático por palabras clave)
const ICONOS_MAPA = {
    'wifi': '📡', 'internet': '📡', 'red': '📡', 'router': '📡',
    'energia': '⚡', 'bateria': '⚡', 'luz': '⚡', 'corriente': '⚡', 'inversor': '⚡',
    'celular': '📱', 'telefono': '📱', 'movil': '📱', 'iphone': '📱', 'android': '📱',
    'utiles': '🔧', 'herramienta': '🔧', 'reparacion': '🔧', 'ferreteria': '🔧',
    'ropa': '👗', 'vestir': '👗', 'moda': '👗', 'calzado': '👗', 'zapatos': '👗',
    'electronica': '💻', 'computadora': '💻', 'laptop': '💻', 'tecnologia': '💻',
    'hogar': '🏠', 'casa': '🏠', 'mueble': '🏠', 'cocina': '🏠',
    'alimento': '🍎', 'comida': '🍎', 'fruta': '🍎', 'dulce': '🍎',
    'belleza': '💄', 'maquillaje': '💄', 'perfume': '💄', 'cuidado': '💄',
    'deporte': '⚽', 'gym': '⚽', 'ejercicio': '⚽', 'fitness': '⚽',
    'juguete': '🧸', 'niño': '🧸', 'bebe': '🧸', 'diversion': '🧸',
    'libro': '📚', 'estudio': '📚', 'papeleria': '📚', 'escuela': '📚',
    'auto': '🚗', 'carro': '🚗', 'moto': '🚗', 'vehiculo': '🚗', 'repuesto': '🚗',
    'reloj': '⌚', 'joya': '💎', 'accesorio': '💍',
    'mascota': '🐾', 'perro': '🐾', 'gato': '🐾',
    'musica': '🎵', 'audio': '🔊', 'sonido': '🔊',
    'viaje': '✈️', 'maleta': '🧳',
    'general': '🛍️'
};

// Cargar iconos personalizados desde localStorage
let iconosPersonalizados = tmParse(localStorage.getItem('iconosPersonalizados'), null) || {};

function obtenerIconoCategoria(nombre) {
    if (!nombre) return '🛍️';
    
    // 1. Prioridad: Icono personalizado guardado por el usuario
    if (iconosPersonalizados[nombre]) return iconosPersonalizados[nombre];
    
    // 2. Mapeo automático por palabras clave
    const nombreMinus = nombre.toLowerCase();
    for (const [clave, icono] of Object.entries(ICONOS_MAPA)) {
        if (nombreMinus.includes(clave)) return icono;
    }
    
    // 3. Por defecto: Icono de "Todos" (🛍️) si no se encuentra nada
    return '🛍️';
}

// Versión SVG de los íconos de categoría (rediseño "Oficial Plus"): íconos
// de línea con trazo fino, como el preview, en vez de emoji. SIEMPRE devuelve
// un SVG: primero intenta por nombre, luego por el emoji efectivo de la
// categoría (personalizado o automático), y si nada coincide cae en un ícono
// genérico de tienda — así CUALQUIER categoría/emoji que elija el admin sale
// con el mismo diseño de línea. OJO: gana sobre iconosPersonalizados a
// propósito — categorias.json publica un set de emojis por defecto que llega
// a TODOS los visitantes vía ese mismo mecanismo, y son exactamente el diseño
// viejo que este rediseño sustituye. Los paths son constantes propias — nunca
// entrada de usuario — así que es seguro inyectarlos con innerHTML sin escapar.
// Cada entrada mezcla claves de texto (contra el nombre) y emojis (contra el
// ícono elegido); los emojis van sin selector de variación para que
// claves como '🛠' matcheen también la forma '🛠️'.
const _SVG_CAT_ABRE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
const ICONOS_SVG_MAPA = [
    [['moto', '🏍', '🛵'], '<circle cx="6" cy="17" r="2"/><circle cx="18" cy="17" r="2"/><path d="M8 17h5l3-5h2l-2-4H5l3 5"/>'],
    [['auto', 'carro', 'vehiculo', 'repuesto', 'llanta', '🚗', '🚙', '🛞'], '<path d="M5 17h14M5 17a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1l2-3h8l2 3h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>'],
    [['wifi', 'internet', 'red', 'router', '📡', '📶', '🌐'], '<path d="M5 12.55a11 11 0 0 1 14 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>'],
    [['energia', 'bateria', 'luz', 'corriente', 'inversor', '⚡', '🔋', '💡', '🔌'], '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'],
    [['celular', 'telefono', 'movil', 'iphone', 'android', '📱', '📲'], '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>'],
    [['utiles', 'herramienta', 'reparacion', 'ferreteria', '🧰', '🔧', '🔨', '🛠', '⚙'], '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'],
    [['seguridad', 'camara', 'alarma', 'candado', '🔒', '🔐', '🔑', '📹', '🎥', '🛡'], '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'],
    [['hogar', 'casa', 'mueble', 'cocina', '🏠', '🏡', '🛋', '🛏'], '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>'],
    [['ropa', 'vestir', 'moda', 'calzado', 'zapatos', 'lencer', '👕', '👗', '👟', '👠', '👖'], '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>'],
    [['audio', 'sonido', 'musica', 'bocina', 'parlante', '🔊', '🎵', '🎶', '🎧', '🎤'], '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>'],
    [['juego', 'juguete', 'consola', '🎮', '🕹', '🧸'], '<line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258A4 4 0 0 0 17.32 5z"/>'],
    [['pc', 'laptop', 'computadora', 'electronica', 'tecnologia', '💻', '🖥', '⌨'], '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>'],
    [['gym', 'deporte', 'ejercicio', 'fitness', '⚽', '🏀', '🏋', '💪'], '<path d="m6.5 6.5 11 11"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>'],
    [['belleza', 'maquillaje', 'perfume', 'cosmetic', '💄', '💅', '🧴', '✨'], '<path d="M9.94 15.5 8.5 14.06 2.36 12.48a.5.5 0 0 1 0-.96L8.5 9.94 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14 1.44 1.44 6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58-1.44 1.44-1.58 6.14a.5.5 0 0 1-.96 0z"/>'],
    [['libro', 'papeleria', 'escuela', 'estudio', '📚', '📖', '✏'], '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>'],
    [['reloj', 'joya', 'accesorio', '⌚', '💎', '💍'], '<circle cx="12" cy="12" r="6"/><polyline points="12 10 12 12 13 13"/><path d="m16.13 7.66-.81-4.05a2 2 0 0 0-2-1.61h-2.68a2 2 0 0 0-2 1.61l-.78 4.05"/><path d="m7.88 16.36.8 4a2 2 0 0 0 2 1.61h2.72a2 2 0 0 0 2-1.61l.81-4.05"/>'],
    [['mascota', 'perro', 'gato', '🐾', '🐶', '🐱'], '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>'],
    [['todos', 'todas', 'general'], '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>'],
];
// Respaldo genérico (bolsa de tienda): garantiza que ninguna tarjeta caiga
// al emoji crudo aunque ni el nombre ni el emoji matcheen nada.
const _SVG_CAT_GENERICO = '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>';

function obtenerIconoCategoriaSVG(nombre) {
    // Sin acentos: "ÚTILES" y "UTILES" deben caer en la misma clave
    const n = (nombre || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    // 1) El emoji que el admin eligió A MANO manda: si puso 🔋 sale una
    //    batería, no el rayo del grupo "energía". Se resuelve contra
    //    TM_ICONOS (tm-iconos.src.js), el mismo mapa que usan los nombres de
    //    producto y las specs — por eso una categoría nueva sale con el mismo
    //    diseño que las viejas en vez de estrenar un estilo distinto.
    const elegido = (iconosPersonalizados && iconosPersonalizados[nombre]) || '';
    if (elegido && typeof tmIconoSVG === 'function') {
        const svgElegido = tmIconoSVG(elegido, 'cat-ico', true);   // estricto: '' si no lo conoce
        if (svgElegido) return svgElegido;
    }
    // 2) Por nombre (grupos curados: "wifi", "hogar", "gym"…)
    for (const [claves, paths] of ICONOS_SVG_MAPA) {
        if (claves.some(c => n.includes(c))) return _SVG_CAT_ABRE + paths + '</svg>';
    }
    // 3) Por el emoji efectivo (el automático de ICONOS_MAPA): primero fiel
    //    contra TM_ICONOS, después contra los grupos legacy.
    const emoji = (typeof obtenerIconoCategoria === 'function' && obtenerIconoCategoria(nombre)) || '';
    if (emoji) {
        if (typeof tmIconoSVG === 'function') {
            const svgEmoji = tmIconoSVG(emoji, 'cat-ico', true);
            if (svgEmoji) return svgEmoji;
        }
        for (const [claves, paths] of ICONOS_SVG_MAPA) {
            if (claves.some(c => emoji.includes(c))) return _SVG_CAT_ABRE + paths + '</svg>';
        }
    }
    // 4) Genérico — mismo diseño para cualquier categoría que invente el admin
    return _SVG_CAT_ABRE + _SVG_CAT_GENERICO + '</svg>';
}


// ═══════════════════════════════════════════════════════
//  BÚSQUEDA HERO — con IA (Claude API)
// ═══════════════════════════════════════════════════════
let _heroSearchActivo  = '';
let _heroPrecioMin     = 0;
let _heroPrecioMax     = Infinity;
let _heroSoloConStock  = false;
let _heroOrden         = '';
let _heroSearchTimer   = null;
let _aiSearchTimer     = null;

// Scroll position saved when search opens (for reference; no longer used for body position:fixed)
let _searchOpenScrollY = 0;

// Flag to track if search panel pushed a history state
let _searchPanelHistoryPushed = false;

function abrirPanelBusqueda() {
    const panel = document.getElementById('heroSearchPanel');
    const bar   = document.getElementById('heroSearchBar');
    if (!panel) return;
    // If already visible, don't re-open
    if (panel.classList.contains('visible')) return;
    panel.classList.add('visible');
    if (bar) { bar.classList.add('open'); bar.setAttribute('aria-expanded', 'true'); }
    // Allow hero to overflow so the absolute-positioned search panel is visible on PC
    const hero = document.querySelector('.hero.nd-hero');
    if (hero) hero.classList.add('search-panel-open');
    // Save scroll position for restoring later
    _searchOpenScrollY = window.scrollY;
    // Lock body scroll — on mobile the panel is position:fixed fullscreen,
    // so we only need overflow:hidden (NOT position:fixed on body which causes
    // jump-to-top bugs on many mobile browsers)
    document.body.classList.add('search-open');
    // Push history state so the back button closes the panel instead of exiting
    if (!_searchPanelHistoryPushed) {
        _searchPanelHistoryPushed = true;
        history.pushState({ searchPanel: true }, '');
    }
    setTimeout(() => document.getElementById('heroSearchInput')?.focus(), 50);
}

function cerrarPanelBusqueda() {
    const panel = document.getElementById('heroSearchPanel');
    const bar   = document.getElementById('heroSearchBar');
    const wasOpen = panel && panel.classList.contains('visible');
    if (panel) panel.classList.remove('visible');
    if (bar)   { bar.classList.remove('open'); bar.setAttribute('aria-expanded', 'false'); }
    // Remove overflow override from hero
    const hero = document.querySelector('.hero.nd-hero');
    if (hero) hero.classList.remove('search-panel-open');
    // Restore body scroll
    document.body.classList.remove('search-open');
    document.body.style.top = '';
    _searchOpenScrollY = 0;
    // If closing from a history entry we pushed, go back
    if (wasOpen && _searchPanelHistoryPushed) {
        _searchPanelHistoryPushed = false;
        // Only go back if we're still on our pushed state
        if (history.state && history.state.searchPanel) {
            history.back();
            // Devuelve que se pidió un history.back(): su popstate llega en el
            // próximo tick y el handler de arriba cierra todos los overlays
            // abiertos. Quien abra algo justo después necesita esperarlo.
            return true;
        }
    }
    return false;
}

// Handle browser back button / popstate: close overlays instead of exiting page
// NOTE: This is the ONLY popstate handler. tm-iife.src.js has a redundant one
// that was removed to avoid double-firing and history state conflicts.
window.addEventListener('popstate', function(e) {
    let closed = false;
    
    // Close search panel if open
    const panel = document.getElementById('heroSearchPanel');
    if (panel && panel.classList.contains('visible')) {
        _searchPanelHistoryPushed = false;
        panel.classList.remove('visible');
        const bar = document.getElementById('heroSearchBar');
        if (bar) { bar.classList.remove('open'); bar.setAttribute('aria-expanded', 'false'); }
        const hero = document.querySelector('.hero.nd-hero');
        if (hero) hero.classList.remove('search-panel-open');
        document.body.classList.remove('search-open');
        document.body.style.top = '';
        _searchOpenScrollY = 0;
        closed = true;
    }
    
    // Close cart drawer if open
    const cartDrawer = document.getElementById('carritoDrawer');
    if (tmOverlayAbierto('carritoDrawer')) {
        cartDrawer.classList.add('hidden');
        document.body.style.overflow = '';
        document.body.classList.remove('cart-open');
        closed = true;
    }
    
    // Close mobile menu if open
    const mobileMenu = document.getElementById('mobileMenuOverlay');
    if (tmOverlayAbierto('mobileMenuOverlay', 'open')) {
        window._menuMovilHistoryPushed = false;
        mobileMenu.classList.remove('open');
        const hamburgerBtn = document.getElementById('hamburgerBtn');
        if (hamburgerBtn) hamburgerBtn.classList.remove('open');
        document.body.classList.remove('menu-open');
        document.body.style.overflow = '';
        closed = true;
    }
    
    // Close product detail modal if open
    const detailModal = document.getElementById('productDetailModal');
    if (tmOverlayAbierto('productDetailModal')) {
        if (typeof cerrarDetalleModal === 'function') {
            cerrarDetalleModal();
        } else {
            detailModal.classList.add('hidden');
            detailModal.classList.remove('modal-show');
            document.body.style.overflow = '';
        }
        closed = true;
    }
    
    // Cerrar el chat del bot "Max" si está abierto, para que el botón
    // "atrás" del móvil cierre el chat en vez de sacar al cliente del sitio.
    // (Antes esto cerraba el panel del asistente viejo, ya retirado.)
    const botPanel = document.getElementById('tmBotPanel');
    if (botPanel && botPanel.classList.contains('open')) {
        botPanel.classList.remove('open');
        closed = true;
    }

    // If we closed something, replace the current history state so the next
    // back press navigates away instead of getting stuck in a loop.
    // Do NOT pushState (which would create an infinite back trap).
    if (closed) {
        history.replaceState({ initial: true }, '');
    }
});

// Push an initial history state on page load so the first back press
// doesn't exit the page (gives the popstate handler a chance to work)
(function() {
    if (history.state === null || history.state === undefined) {
        history.replaceState({ initial: true }, '');
    }
})();

// Stubs de compatibilidad
function inicializarSliderPrecios() {}


// Búsqueda local rápida
function busquedaLocal(q) {
    if (!q) return productos.slice(0, 6);
    const normFn = s => (s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const ql = normFn(q);
    // Also try stemmed form for plurals
    let qlStem = ql;
    if (ql.endsWith('es') && ql.length - 2 >= 3) qlStem = ql.slice(0, -2);
    else if (ql.endsWith('s') && ql.length - 1 >= 4) qlStem = ql.slice(0, -1);
    return productos.filter(p =>
        normFn(p.nombre).includes(ql) ||
        normFn(p.descripcion).includes(ql) ||
        normFn(p.categoria).includes(ql) ||
        normFn(p.subcategoria).includes(ql) ||
        (qlStem !== ql && (
            normFn(p.nombre).includes(qlStem) ||
            normFn(p.descripcion).includes(qlStem) ||
            normFn(p.categoria).includes(qlStem) ||
            normFn(p.subcategoria).includes(qlStem)
        ))
    ).slice(0, 6);
}

// Búsqueda inteligente local (sin depender de APIs externas)
async function busquedaConIA(q) {
    if (!q || q.length < 3 || productos.length === 0) return null;

    const normalizar = (txt) => String(txt || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ');

    // Spanish stemming: strips plural suffixes for better matching
    const stemES = (word) => {
        if (!word || word.length < 5) return word;
        if (word.endsWith('es') && word.length - 2 >= 3) return word.slice(0, -2);
        if (word.endsWith('s') && word.length - 1 >= 4) return word.slice(0, -1);
        return word;
    };

    const alias = {
        wifi: ['router', 'internet', 'red', 'repetidor'],
        internet: ['wifi', 'router', 'red'],
        bateria: ['bateria', 'power bank', 'energia', 'corriente'],
        energia: ['inversor', 'bateria', 'corriente', 'solar'],
        corriente: ['energia', 'inversor', 'bateria'],
        inversor: ['inversor', 'energia', 'corriente', 'solar', 'bateria', 'hibrido'],
        telefono: ['celular', 'movil', 'smartphone'],
        celular: ['telefono', 'movil', 'smartphone'],
        laptop: ['computadora', 'pc'],
        computadora: ['laptop', 'pc'],
        camara: ['foto', 'fotografia', 'seguridad'],
        tv: ['televisor', 'monitor'],
        router: ['wifi', 'internet', 'red', 'repetidor'],
        repetidor: ['wifi', 'router', 'internet', 'red', 'extensor'],
        solar: ['panel', 'fotovoltaico', 'energia', 'inversor', 'controlador'],
        cargador: ['cargador', 'carga', 'usb', 'rapido'],
        switch: ['switch', 'red', 'ethernet', 'poE'],
        controlador: ['solar', 'mppt', 'controlador', 'carga'],
        seguridad: ['camara', 'alarma', 'sensor', 'vigilancia'],
        transferencia: ['transferencia', 'interruptor', 'switch'],
        motos: ['moto', 'motocicleta', 'scooter', 'motor'],
        carro: ['auto', 'vehiculo', 'repuesto', 'neumatico'],
        audio: ['parlante', 'altavoz', 'bocina', 'speaker', 'bluetooth'],
        memoria: ['usb', 'pendrive', 'microsd', 'tarjeta'],
        cable: ['cable', 'hdmi', 'usb', 'cargador', 'conector'],
        lampara: ['led', 'luz', 'iluminacion', 'foco']
    };

    const tokensBase = normalizar(q).split(/\s+/).filter(Boolean);
    const tokens = new Set(tokensBase);
    // Add both original and stemmed forms to alias lookup
    tokensBase.forEach(t => {
        const stemmed = stemES(t);
        (alias[t] || []).forEach(a => tokens.add(a));
        if (stemmed !== t) {
            tokens.add(stemmed);  // Add stemmed form (e.g. "inversor" from "inversores")
            (alias[stemmed] || []).forEach(a => tokens.add(a));  // Add aliases for stemmed form
        }
    });

    const resultados = productos
        .map(p => {
            const texto = normalizar([p.nombre, p.descripcion, p.categoria, p.subcategoria].join(' '));
            const pNombre = normalizar(p.nombre);
            const pCat = normalizar(p.categoria);
            const pSubcat = normalizar(p.subcategoria);
            let score = 0;
            // Distinguish between primary tokens (original query + stemmed) and alias tokens
            const primaryTokens = new Set(tokensBase);
            const stemmedQ = stemES(normalizar(q));
            if (stemmedQ !== normalizar(q)) primaryTokens.add(stemmedQ);
            tokens.forEach(t => {
                if (!t) return;
                const isPrimary = primaryTokens.has(t);
                // Primary tokens get much higher weight than alias tokens
                if (texto.includes(t)) score += isPrimary ? 4 : 1;
                if (pNombre.includes(t)) score += isPrimary ? 10 : 2;
                if (pCat.includes(t) || pSubcat.includes(t)) score += isPrimary ? 6 : 1;
            });
            // Bonus: exact full query match in name (highest signal)
            if (pNombre.includes(normalizar(q))) score += 12;
            // Bonus: stemmed full query match in name
            if (stemmedQ !== normalizar(q) && pNombre.includes(stemmedQ)) score += 10;
            // Penalty: if the product's category is completely unrelated to the query
            // Tabla propia: el asistente viejo tenía una equivalente, pero esta
            // no dependía de él y sobrevive a su retirada.
            const qKey = stemmedQ || normalizar(q);
            const unrelatedMap = {
                'inversor':  ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'HOGAR', 'ALIMENTO', 'UTILES'],
                'bateria':   ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'HOGAR', 'ALIMENTO'],
                'router':    ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'HOGAR', 'ALIMENTO'],
                'celular':   ['MOTOS', 'CARROS', 'ENERGIA', 'REDES'],
                'solar':     ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'ALIMENTO', 'CELULARES'],
                'cargador':  ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'HOGAR', 'ALIMENTO'],
                'audio':     ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'ALIMENTO'],
                'seguridad': ['MOTOS', 'CARROS', 'ROPA', 'CALZADO', 'ALIMENTO']
            };
            if (unrelatedMap[qKey] && unrelatedMap[qKey].some(uc => (p.categoria || '').toUpperCase() === uc)) {
                score -= 30;  // Strong penalty for wrong-category products
            }
            if (score === 0) return null;
            return { producto: p, score };
        })
        .filter(Boolean)
        // Lo que se puede comprar va primero; dentro de cada grupo, lo más
        // relevante. El desempate era stock ASCENDENTE, así que a igualdad de
        // puntos ganaban los de stock 0: buscar «router» daba cinco AGOTADO.
        // Lo nombrado (la palabra está en el nombre) va primero, aunque esté
        // agotado: ver tmBusquedaEnNombre. Dentro de cada grupo, lo que se
        // puede comprar primero y luego lo más relevante.
        .sort((a, b) => (tmBusquedaEnNombre(b.producto, q) - tmBusquedaEnNombre(a.producto, q))
            || (Number(b.producto.stock) > 0) - (Number(a.producto.stock) > 0)
            || b.score - a.score || Number(b.producto.stock) - Number(a.producto.stock))
        .slice(0, 5)
        .map(x => x.producto);

    return resultados.length ? resultados : null;
}

// Un producto con precio fijo en MN no cuesta "$280.00".
function _tmPrecioSug(p) {
    const v = Number(p.precioActual) || 0;
    return p.moneda === 'MN' ? v.toLocaleString('es-ES') + ' MN' : '$' + v.toFixed(2);
}

function renderSugerencias(resultados, q) {
    const sugBox = document.getElementById('heroSearchSuggestions');
    if (!sugBox) return;
    if (!resultados || resultados.length === 0) {
        // Mostrar más vendidos como sugerencia cuando no hay resultados
        const sugeridos = productos
            .filter(p => p.stock > 0 && (p.masVendido === true || p.masVendido === 'true'))
            .slice(0, 4);
        const fallback = sugeridos.length > 0 ? sugeridos : productos.filter(p => p.stock > 0).slice(0, 4);
        if (fallback.length === 0) {
            sugBox.innerHTML = '<div class="hsb-sug-empty">😕 Sin resultados para "' + escapeHtml(q) + '"</div>';
            return;
        }
        const items = fallback.map(p =>
            '<div class="hsb-sug-item" onclick="seleccionarSugerencia(' + safeNum(p.id) + ')">' +
            '<img class="hsb-sug-img" src="' + escapeAttr(p.imagen) + '" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">' +
            '<span class="hsb-sug-name">' + escapeHtml(p.nombre) + '</span>' +
            '<span class="hsb-sug-price">' + _tmPrecioSug(p) + '</span>' +
            '</div>'
        ).join('');
        sugBox.innerHTML =
            '<div class="hsb-sug-empty" style="padding:8px 12px;font-size:12px;">😕 Sin resultados para "' + escapeHtml(q) + '"</div>' +
            '<div style="padding:6px 12px;font-size:11px;opacity:0.6;border-top:1px solid rgba(255,255,255,0.08);">🔥 Te puede interesar</div>' +
            items;
        return;
    }
    sugBox.innerHTML = resultados.map(p => {
        // resaltarTexto ya genera HTML controlado a partir de p.nombre escapado
        const nombre = q ? resaltarTexto(escapeHtml(p.nombre), q) : escapeHtml(p.nombre);
        const agotadoBadge = p.stock === 0 ? ' <span style="color:#e74c3c;font-size:10px;font-weight:700;margin-left:4px;">AGOTADO</span>' : '';
        return '<div class="hsb-sug-item" onclick="seleccionarSugerencia(' + safeNum(p.id) + ')">' +
            '<img class="hsb-sug-img" src="' + escapeAttr(p.imagen) + '" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">' +
            '<span class="hsb-sug-name">' + nombre + agotadoBadge + '</span>' +
            '<span class="hsb-sug-price">' + _tmPrecioSug(p) + '</span>' +
            '</div>';
    }).join('');
}

async function buscarDesdeHero(query) {
    clearTimeout(_heroSearchTimer);
    clearTimeout(_aiSearchTimer);
    const q = (query || '').trim();
    const sugBox = document.getElementById('heroSearchSuggestions');
    const aiLabel = document.getElementById('hsb-ai-label');
    if (!q) {
        if (sugBox) sugBox.innerHTML = '';
        if (aiLabel) aiLabel.style.display = 'none';
        return;
    }
    _heroSearchTimer = setTimeout(async () => {
        const locales = busquedaLocal(q);
        renderSugerencias(locales, q);
        if (q.length >= 3) {
            if (aiLabel) aiLabel.style.display = 'block';
            if (locales.length < 2 && sugBox) {
                sugBox.innerHTML = '<div class="hsb-ai-loading">🤖 Buscando con IA</div>';
            }
            _aiSearchTimer = setTimeout(async () => {
                const iaResultados = await busquedaConIA(q);
                if (iaResultados && iaResultados.length > 0) {
                    renderSugerencias(iaResultados, q);
                } else {
                    renderSugerencias(locales.length > 0 ? locales : [], q);
                }
            }, 600);
        }
    }, 250); // OPT 3G: 250ms debounce (era 150) — menos renders en tipeo rápido en 3G
}

function _tmRegistrarBusqueda(q) {
    try {
        const base = _fbRtdbUrl();
        if (!base) return;
        const key = q.replace(/[.#$/[\]]/g, '_').slice(0, 60);
        const url = base + '/analytics/busquedas/' + encodeURIComponent(key) + '.json';
        fetch(url + '?_=' + Date.now(), { cache: 'no-store' })
            .then(r => r.ok ? r.json() : 0)
            .then(count => fetch(url, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify((Number(count) || 0) + 1)
            }))
            .catch(() => {});
    } catch(e) {}
}

function aplicarBusquedaHero() {
    const q = (document.getElementById('heroSearchInput')?.value || '').trim().toLowerCase();
    _heroSearchActivo = q;
    // Leer filtros del panel de búsqueda
    _heroPrecioMin    = parseFloat(document.getElementById('hsbPrecioMin')?.value || '0') || 0;
    _heroPrecioMax    = parseFloat(document.getElementById('hsbPrecioMax')?.value || '') || Infinity;
    _heroSoloConStock = !!(document.getElementById('hsbSoloStock')?.checked);
    _heroOrden        = document.getElementById('hsbOrden')?.value || '';
    if (q.length >= 2) {
        try {
            let _bs = tmParseObject(localStorage.getItem('tm_busquedas_v1'));
            _bs[q] = (_bs[q] || 0) + 1;
            // Limitar a 300 búsquedas únicas — eliminar las menos frecuentes
            const _bsKeys = Object.keys(_bs);
            if (_bsKeys.length > 300) {
                const sorted = _bsKeys.sort((a, b) => _bs[a] - _bs[b]);
                sorted.slice(0, _bsKeys.length - 300).forEach(k => delete _bs[k]);
            }
            localStorage.setItem('tm_busquedas_v1', JSON.stringify(_bs));
            _tmRegistrarBusqueda(q);
        } catch(e) {}
    }
    cerrarPanelBusqueda();
    mostrarVistaCategoria('Todas');
}


function seleccionarSugerencia(id) {
    // Tocar una sugerencia abría la ficha y el cliente terminaba en el inicio:
    // cerrarPanelBusqueda() hace history.back(), el modal se abría enseguida y
    // el popstate —que llega después— lo cerraba junto con los demás overlays.
    // Abrir la ficha recién cuando ese popstate ya pasó rompe la carrera.
    if (cerrarPanelBusqueda()) {
        let abierto = false;
        const abrir = () => {
            if (abierto) return;
            abierto = true;
            abrirDetalleProducto(id);
        };
        window.addEventListener('popstate', abrir, { once: true });
        setTimeout(abrir, 250);   // por si el popstate no llega
    } else {
        abrirDetalleProducto(id);
    }
}

function resaltarTexto(texto, query) {
    try {
        const re = new RegExp('(' + query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
        // Sin padding horizontal: con queries cortas ("a") casi cada letra del
        // nombre queda envuelta en su propio <mark>, y el padding las separaba
        // visualmente ("B a terí a" en vez de "Batería").
        return texto.replace(re, '<mark style="background:rgba(201,169,110,0.35);color:inherit;border-radius:3px;">$1</mark>');
    } catch(e) { return texto; }
}

// Cerrar panel al tocar fuera (or press Escape)
// Fix: also check .hsb-pill and #pwa-install-banner so clicks inside
// the search UI don't accidentally close the panel (PC search was broken).
document.addEventListener('click', (e) => {
    if (e.target.closest('.hsb-search') || e.target.closest('.hsb-pill') || e.target.closest('.nd-hero-search')) return;
    cerrarPanelBusqueda();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cerrarPanelBusqueda();
});

// ── Touch scroll containment inside the search panel ──
// Prevents scroll chaining: when user scrolls inside the panel
// and reaches the boundary, the page behind should NOT scroll.
(function _initSearchPanelTouchGuard() {
    const panel = document.getElementById('heroSearchPanel');
    if (!panel) return;

    panel.addEventListener('touchmove', (e) => {
        // If the panel itself can scroll, just stop propagation to body
        // (overscroll-behavior:contain handles modern browsers; this is a fallback)
        e.stopPropagation();
    }, { passive: true });

    // Also guard the suggestions container (nested scrollable area)
    const suggestions = document.getElementById('heroSearchSuggestions');
    if (suggestions) {
        suggestions.addEventListener('touchmove', (e) => {
            e.stopPropagation();
        }, { passive: true });
    }
})();

// ═══════════════════════════════════════════════════════
//  SUBIDA DE IMÁGENES A GITHUB (archivos .jpg reales)
// ═══════════════════════════════════════════════════════
async function subirImagenAGitHub(fileOrBase64) {
    const user  = localStorage.getItem('githubUser');
    const repo  = localStorage.getItem('githubRepo');
    const token = localStorage.getItem('githubToken');

    const base64full = await comprimirImagen(fileOrBase64);

    // Sin configuración de GitHub no hay a dónde subir. Antes se devolvía la
    // imagen entera en base64 y acababa DENTRO de productos.json y del
    // localStorage: unas pocas fotos así llenan la cuota de 5 MB y el guardado
    // empieza a fallar con "exceeded the quota". Mejor avisar que dejar el
    // catálogo con imágenes incrustadas.
    if (!user || !repo || !token) {
        throw new Error('Falta la configuración de GitHub (usuario, repo y token). Ve a Configuración y complétala: sin eso las fotos no se pueden subir.');
    }

    // comprimirImagen() resuelve con el archivo ORIGINAL si el navegador no
    // pudo decodificarlo (HEIC, archivo corrupto). Sin esta comprobación,
    // base64full sería un File y el .includes() de abajo lanzaría TypeError,
    // que se reportaría como "sin conexión" — un mensaje falso que manda a
    // revisar internet cuando el problema es la foto.
    if (typeof base64full !== 'string' || base64full.indexOf('data:') !== 0) {
        throw new Error('Esa foto no se pudo leer (¿formato HEIC del iPhone o archivo dañado?). Prueba con otra o guárdala como JPG.');
    }

    try {
        const base64data = base64full.includes(',') ? base64full.split(',')[1] : base64full;
        if (!base64data) throw new Error('La imagen no se pudo leer. Prueba con otra foto.');
        // comprimirImagen() devuelve WebP siempre que el navegador lo soporte
        // (la inmensa mayoría de los casos) — la extensión del archivo debe
        // reflejar el formato real, si no queda un .jpg que por dentro es
        // WebP (rompe los link previews de WhatsApp/Facebook, que validan
        // el formato real de la imagen, no solo la extensión).
        const mimeMatch = base64full.match(/^data:image\/(\w+);base64,/);
        const ext = mimeMatch ? (mimeMatch[1] === 'jpeg' ? 'jpg' : mimeMatch[1]) : 'jpg';
        const filename   = 'img_' + Date.now() + '.' + ext;
        const path       = 'imagenes/' + filename;
        const apiUrl     = 'https://api.github.com/repos/' + user + '/' + repo + '/contents/' + path;
        const headers    = { 'Authorization': 'token ' + token, 'Content-Type': 'application/json' };
        const res = await fetch(apiUrl, {
            method: 'PUT', headers,
            body: JSON.stringify({ message: 'Imagen: ' + filename, content: base64data })
        });
        // El catálogo guarda la URL del propio dominio, no la de
        // raw.githubusercontent: es la casa de las fotos (249 de las 295
        // referencias ya eran así) y la única que controlamos. Tener el mismo
        // fichero con dos URLs distintas no es cosmético — es lo que hizo que
        // `imagenEnUso` borrara la única foto de un producto porque otro la
        // reclamaba con la otra forma.
        //
        // A cambio hay una ventana: la foto ya está en el repo, pero
        // tiendamax.org no la sirve hasta que Pages redespliega. Eso solo lo
        // ve el panel al recién subirla —el cliente no, porque el producto se
        // publica después—, y de esa ventana se encarga el reintento de abajo.
        if (res.ok) return 'https://tiendamax.org/' + path;
        // Fallar en silencio aquí era lo que metía base64 en el catálogo. El
        // motivo real (token vencido, sin permisos, límite de la API) se
        // explica para poder arreglarlo en vez de adivinar.
        let motivo = 'HTTP ' + res.status;
        if (res.status === 401) motivo = 'el token de GitHub no es válido o venció';
        else if (res.status === 403) motivo = 'GitHub rechazó la subida (permisos del token o límite de peticiones)';
        else if (res.status === 404) motivo = 'no se encontró el repositorio ' + user + '/' + repo;
        else if (res.status === 422) motivo = 'GitHub rechazó el archivo (puede que ya exista)';
        throw new Error('No se pudo subir la foto: ' + motivo + '.');
    } catch(e) {
        // fetch() solo lanza TypeError cuando la petición no llegó a salir
        // (sin red, DNS, CORS). Cualquier otro error ya trae su mensaje.
        if (e instanceof TypeError) throw new Error('No se pudo subir la foto: sin conexión con GitHub. Revisa internet e inténtalo de nuevo.');
        throw e;
    }
}

// ── Foto recién subida que Pages todavía no sirve ─────────────
// Entre el commit de la imagen y el redespliegue de Pages pasan un par de
// minutos, y en esa ventana tiendamax.org/imagenes/x.webp da 404. Cada <img>
// de la página tiene su propio onerror —unos esconden la foto, otros ponen el
// placeholder—, así que sin esto el panel enseña un hueco justo después de
// subir y parece que la subida falló.
//
// Va en captura para llegar antes que esos onerror, reintenta UNA vez contra
// raw.githubusercontent (que sí tiene el fichero desde el commit) y solo se
// arma donde hay configuración de GitHub, o sea en el panel: la tienda pública
// no la tiene y ahí este caso no existe.
(function () {
    if (typeof document === 'undefined' || typeof localStorage === 'undefined') return;
    document.addEventListener('error', function (ev) {
        const img = ev.target;
        if (!img || img.tagName !== 'IMG' || img.dataset.tmReintento) return;
        const ruta = _rutaImagenDesdeUrl(img.src || '');
        if (!ruta || (img.src || '').indexOf('raw.githubusercontent') !== -1) return;
        let user, repo;
        try {
            user = localStorage.getItem('githubUser');
            repo = localStorage.getItem('githubRepo');
        } catch (e) { return; }
        if (!user || !repo) return;
        img.dataset.tmReintento = '1';
        img.src = 'https://raw.githubusercontent.com/' + user + '/' + repo + '/main/' + ruta;
        // Sin esto el onerror del propio <img> se ejecuta igual y esconde la
        // foto (o pone el placeholder) aunque el reintento la haya cargado:
        // se veía el hueco con la imagen buena detrás. Cortar en captura evita
        // que el evento llegue al elemento. Si el reintento TAMBIÉN falla, el
        // segundo error sale por el return de arriba y el onerror de la página
        // hace su trabajo como siempre.
        ev.stopPropagation();
    }, true);
})();

// ── Borrar una imagen del repo ────────────────────────────────
// Sin esto cada foto reemplazada se queda en imagenes/ para siempre. Con
// varias fotos por producto eso crece rápido, y ni el sitio ni GitHub Pages
// las vuelven a mirar: son peso muerto en cada clon del repo.
//
// Devuelve true si borró (o si ya no estaba), false si no pudo. Nunca lanza:
// el guardado del producto es lo importante y no debe fallar porque la
// limpieza no saliera.
function _rutaImagenDesdeUrl(url) {
    if (typeof url !== 'string') return null;
    // Solo se tocan ficheros de imagenes/ de ESTE repo. Un data: URI, una
    // imagen de otro dominio o cualquier otra ruta se ignoran a propósito.
    // Acepta absoluta (".../imagenes/x.webp") y relativa ("imagenes/x.webp").
    // Hoy el catálogo guarda solo absolutas, pero una relativa se colaría sin
    // borrar y volvería a dejar huérfanos en silencio.
    const m = url.match(/(?:^|\/)imagenes\/([\w.\-]+\.(?:webp|jpg|jpeg|png))(?:[?#]|$)/i);
    if (!m) return null;
    if (m[1].indexOf('..') !== -1) return null;
    return 'imagenes/' + m[1];
}

async function borrarImagenDeGitHub(url) {
    const user  = localStorage.getItem('githubUser');
    const repo  = localStorage.getItem('githubRepo');
    const token = localStorage.getItem('githubToken');
    if (!user || !repo || !token) return false;

    const path = _rutaImagenDesdeUrl(url);
    if (!path) return false;

    // La miniatura la genera optimize_images.py con el mismo nombre; si se
    // borra el original y se deja el thumb, queda otro huérfano equivalente.
    const rutas = [path, path.replace('imagenes/', 'imagenes/thumbs/')];
    let algunaBorrada = false;

    for (const ruta of rutas) {
        try {
            const base = 'https://api.github.com/repos/' + user + '/' + repo + '/contents/' + ruta;
            const headers = { 'Authorization': 'token ' + token };
            // La Contents API exige el sha del fichero para borrarlo.
            const info = await fetch(base, { headers, cache: 'no-store' });
            if (info.status === 404) continue;          // ya no está: nada que hacer
            if (!info.ok) continue;
            const sha = (await info.json()).sha;
            if (!sha) continue;
            const del = await fetch(base, {
                method: 'DELETE',
                headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
                body: JSON.stringify({ message: 'Borrar imagen sin uso: ' + ruta, sha })
            });
            if (del.ok) algunaBorrada = true;
        } catch (e) {
            // Sin red o token vencido: se deja para la limpieza de
            // scripts/limpiar_imagenes.py, que hace lo mismo en lote.
        }
    }
    return algunaBorrada;
}

// ¿Queda algún producto (o combo) usando esta imagen? Se comprueba antes de
// borrar: dos productos pueden compartir foto y borrarla dejaría al otro roto.
//
// La comparación es por RUTA del fichero, no por la URL literal. El mismo
// fichero convive en el catálogo escrito de dos formas —
// "https://tiendamax.org/imagenes/x.webp" y
// "https://raw.githubusercontent.com/Criptobox/Tiendamax/main/imagenes/x.webp" —
// y borrarImagenDeGitHub() borra por ruta (_rutaImagenDesdeUrl), así que
// comparar strings dejaba pasar el caso peor: la comprobación decía "no la usa
// nadie", el borrado sí encontraba el fichero, y el otro producto se quedaba
// con la foto rota. Ya pasó con img_1783179797781.webp.
function imagenEnUso(url, ignorarProductoId) {
    if (!url) return false;
    // Para lo que no es una imagen del repo (data: URI, dominio ajeno) no hay
    // ruta que normalizar: ahí la igualdad literal es lo correcto — y además
    // borrarImagenDeGitHub() tampoco las tocaría.
    const objetivo = _rutaImagenDesdeUrl(url);
    const iguales = objetivo
        ? (v) => typeof v === 'string' && _rutaImagenDesdeUrl(v) === objetivo
        : (v) => typeof v === 'string' && v === url;
    const lista = (typeof productos !== 'undefined' && Array.isArray(productos)) ? productos : [];
    for (const p of lista) {
        if (ignorarProductoId != null && String(p.id) === String(ignorarProductoId)) continue;
        if (iguales(p.imagen) || iguales(p.imagenSecundaria)) return true;
        if (Array.isArray(p.imagenes) && p.imagenes.some(iguales)) return true;
    }
    try {
        const combos = tmParseArray(localStorage.getItem('combos'));
        for (const c of combos) {
            if (iguales(c.imagen) || iguales(c.foto)) return true;
        }
    } catch (e) {}
    return false;
}

// ===== VALIDACIÓN DE CAMPOS =====

function validarProducto(producto) {
    const errores = [];
    
    if (!producto.nombre || producto.nombre.trim().length === 0) {
        errores.push('El nombre del producto es requerido');
    }
    if (!producto.descripcion || producto.descripcion.trim().length === 0) {
        errores.push('La descripción es requerida');
    }
    if (!producto.imagen) {
        errores.push('La imagen es requerida');
    }
    if (!producto.precioActual || producto.precioActual <= 0) {
        errores.push('El precio debe ser mayor a 0');
    }
    // FIX: permitir stock = 0 (producto agotado al crearlo). Solo rechazar negativos o no-números.
    if (producto.stock === undefined || producto.stock === null ||
        isNaN(Number(producto.stock)) || Number(producto.stock) < 0) {
        errores.push('El stock no puede ser negativo');
    }
    if (!producto.categoria) {
        errores.push('La categoría es requerida');
    }
    
    // Solo calcular descuento si hay precio original definido
    if (producto.precioOriginal && producto.precioOriginal > 0 && producto.precioOriginal > producto.precioActual) {
        const descuentoCalculado = Math.round(((producto.precioOriginal - producto.precioActual) / producto.precioOriginal) * 100);
        producto.descuento = descuentoCalculado;
    } else {
        producto.descuento = 0;
    }
    
    return errores;
}

// ===== CARGA DE DATOS DESDE GITHUB =====

/* El stock que este navegador cambió y todavía no se ha publicado gana
   siempre al de productos.json.

   Sin esto, cualquier recarga del catálogo desde la red revive stock que ya
   está comprometido. Se vio con las reservas: mandas el vale, la unidad sale
   del stock, abres el admin y el motor baja productos.json —donde ese
   descuento aún no está, porque no se ha sincronizado— y el producto vuelve a
   aparecer disponible. Lo mismo le pasaba a cualquier ajuste de stock hecho a
   mano en otra pestaña.

   `productosModificados` es exactamente la lista de "cambiado aquí, no subido
   todavía", así que para esos ids el número remoto es viejo por definición.
   Solo se conserva el stock: el resto de campos del remoto sí son los buenos
   (los rellena la sincronización o el propio admin). */
function _tmConservarStockLocal(remotos) {
    let ids = [];
    try {
        const raw = JSON.parse(localStorage.getItem('productosModificados') || '[]');
        if (Array.isArray(raw)) ids = raw.map(String);
    } catch (e) { return remotos; }
    if (!ids.length) return remotos;
    let locales = [];
    try {
        const raw = JSON.parse(localStorage.getItem('productos') || '[]');
        if (Array.isArray(raw)) locales = raw;
    } catch (e) { return remotos; }
    if (!locales.length) return remotos;
    const porId = {};
    locales.forEach(p => { porId[String(p.id)] = p; });
    remotos.forEach(p => {
        if (ids.indexOf(String(p.id)) === -1) return;
        const l = porId[String(p.id)];
        if (l && l.stock !== undefined) p.stock = l.stock;
    });
    return remotos;
}

/* Lo que se hace con cada producto que llega del sitio antes de guardarlo:
   fotos a tiendamax.org, y comisión/reseñas locales que el remoto no trae.
   Lo usan el cargador de la visita y la revisión en vivo de más abajo; con
   dos copias, una de las dos acabaría guardando productos distintos. */
function _tmPrepararProductos(dataProd, mapaLocal) {
    const _todos = dataProd.map(p => {
        const fix = url => url && url.includes('raw.githubusercontent.com')
            ? url.replace(/https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/main\//,'https://tiendamax.org/')
            : url;
        if (p.imagen) p.imagen = fix(p.imagen);
        if (p.imagenSecundaria) p.imagenSecundaria = fix(p.imagenSecundaria);
        if (Array.isArray(p.imagenes)) p.imagenes = p.imagenes.map(fix);

        // comision viene directamente del producto en productos.json
        const local = mapaLocal && mapaLocal[p.id];
        if (local && local.comision !== undefined && p.comision === undefined) {
            p.comision = local.comision;
        }
        if (local && local.resenas && local.resenas.length > 0) p.resenas = local.resenas;
        return p;
    });
    _tmConservarStockLocal(_todos);
    return _todos;
}

/* ── El catálogo en vivo ──────────────────────────────────────────────────
   La tienda lee productos-lite.json UNA vez, al abrir. Con la pestaña abierta
   (o el teléfono con la tienda en segundo plano) lo que el dueño cambiaba —un
   producto que se agota, un precio, una categoría apagada, uno nuevo— no
   llegaba nunca, y Max contestaba con la foto vieja: ofrecía lo que ya no
   había. Aquí se vuelve a pedir, sin recargar, cuando alguien lo necesita:
   al abrir Max, antes de cada respuesta si pasaron `min` ms, y al volver a la
   pestaña. `no-cache` = petición condicional: el navegador pregunta, no asume.
   Nunca en el panel: allí `productos` es el catálogo que se PUBLICA. */
let _tmVivoUltima = 0, _tmVivoEnCurso = null;
function tmCatalogoHuella(arr) {
    if (!Array.isArray(arr)) return '';
    let h = arr.length + '#';
    for (let i = 0; i < arr.length; i++) {
        const p = arr[i] || {};
        h += p.id + '~' + p.stock + '~' + p.precioActual + '~' + p.precioOriginal + '~' + p.nombre + '~' +
             p.categoria + '~' + p.subcategoria + '~' + p.moneda + '~' + (p.oculto ? 1 : 0) + '~' +
             (p.activo === false ? 0 : 1) + '~' + (p.rev || '') + '|';
    }
    return h;
}
function tmRefrescarCatalogoVivo(opts) {
    opts = opts || {};
    if (_tmEsPanel()) return Promise.resolve(false);
    if (_tmVivoEnCurso) return _tmVivoEnCurso;
    const min = opts.min == null ? 90000 : opts.min;
    if (Date.now() - _tmVivoUltima < min) return Promise.resolve(false);
    const pedir = async (f) => {
        const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
        const t = setTimeout(() => { try { ctl && ctl.abort(); } catch (e) {} }, opts.espera || 4000);
        try {
            const r = await fetch(f, ctl ? { cache: 'no-cache', signal: ctl.signal } : { cache: 'no-cache' });
            return r.ok ? await r.json() : null;
        } catch (e) { return null; }
        finally { clearTimeout(t); }
    };
    _tmVivoEnCurso = (async () => {
        let cambio = false;
        try {
            const [dataCat, dataProd] = await Promise.all([pedir('categorias.json'), pedir('productos-lite.json')]);
            // Una descarga que falló no cuenta como «no cambió»: se reintenta pronto.
            if (!dataCat && !dataProd) return false;
            let apagadasCambiaron = false;
            if (dataCat) {
                apagadasCambiaron = !!tmAplicarApagadas(Array.isArray(dataCat) ? null : dataCat.apagadas);
                if (tmAplicarColores(Array.isArray(dataCat) ? null : dataCat.colores)) apagadasCambiaron = true;
                const nombres = Array.isArray(dataCat) ? dataCat : (dataCat.nombres || []);
                if (nombres.length) {
                    const antes = JSON.stringify(tmParseArray(localStorage.getItem('categorias')));
                    if (antes !== JSON.stringify(nombres)) {
                        localStorage.setItem('categorias', JSON.stringify(nombres));
                        cambio = true;
                    }
                    categorias = tmCatsVisibles(nombres);
                }
            }
            const viejos = tmParse(localStorage.getItem('productos'), []) || [];
            let todos = viejos;
            if (Array.isArray(dataProd) && dataProd.length) {
                const mapaLocal = {}; viejos.forEach(p => { mapaLocal[p.id] = p; });
                todos = _tmPrepararProductos(dataProd, mapaLocal);
                if (tmCatalogoHuella(todos) !== tmCatalogoHuella(viejos)) {
                    localStorage.setItem('productos', JSON.stringify(todos));
                    cambio = true;
                }
            }
            if (cambio || apagadasCambiaron) {
                productos = tmSoloVisibles(todos);
                window._tmFiltroCacheKey = null;      // la memoria del filtro mira solo cuántos hay y el primero
                try { renderizarCategoriasHomeInstant(); } catch (e) {}
                try { renderizarCategoriasHome(); } catch (e) {}
                try { renderizarMasVendidos(); } catch (e) {}
                try { verificarOfertasYMostrarBanner(); } catch (e) {}
                try { if (typeof window.tmBannerOfertasRepintar === 'function') window.tmBannerOfertasRepintar(); } catch (e) {}
                try {
                    const vc = document.getElementById('vistaCategoria');
                    if (vc && vc.style.display !== 'none') renderizarProductos();
                } catch (e) {}
                try { window.dispatchEvent(new CustomEvent('tm-catalogo-actualizado')); } catch (e) {}
                return true;
            }
            return false;
        } catch (e) { return false; }
        finally { _tmVivoUltima = Date.now(); _tmVivoEnCurso = null; }
    })();
    return _tmVivoEnCurso;
}
// Volver a la tienda tras un rato (pestaña en segundo plano, teléfono guardado).
try {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') tmRefrescarCatalogoVivo({ min: 300000 });
    });
} catch (e) {}

async function cargarDatosDesdeGitHub() {
    // Intentar usar raw.githubusercontent.com si está configurado (no tiene límite de 1MB)
    const ghUser = localStorage.getItem('githubUser');
    const ghRepo = localStorage.getItem('githubRepo');
    const baseUrl = (ghUser && ghRepo)
        ? `https://raw.githubusercontent.com/${ghUser}/${ghRepo}/main`
        : null;

    // Función helper: intenta raw primero, luego relativo
    // cache:'no-cache' = GET condicional (304 si no cambió → sin re-descarga)
    async function fetchJSON(filename) {
        const opts = { cache: 'no-cache' };
        if (baseUrl) {
            try {
                const res = await fetch(`${baseUrl}/${filename}`, opts);
                if (res.ok) return await res.json();
            } catch(e) {}
        }
        // Fallback: ruta relativa (funciona en GitHub Pages)
        try {
            const res = await fetch(filename, opts);
            if (res.ok) return await res.json();
        } catch(e) {}
        return null;
    }

    try {
        // ── PASO 1: Solo categorias.json (pequeño) — config no crítica se carga después ──
        const [dataCat, dataComisiones] = await Promise.all([
            fetchJSON('categorias.json').catch(() => null),
            Promise.resolve(null), // comisiones consolidadas en productos.json
        ]);
        // Config no crítica: se carga en background sin bloquear la UI.
        // Solo en el panel: grupos de Facebook y Revolico no los usa nada de
        // la tienda, y eran dos peticiones de más en cada visita de cliente.
        if (document.getElementById('adminPanel')) setTimeout(async () => {
            try {
                const [dataG, dataR] = await Promise.all([
                    fetchJSON('grupos_facebook_config.json').catch(() => null),
                    fetchJSON('revolico_config.json').catch(() => null),
                ]);
                // Se FUSIONA con lo local (tmGruposDesdeRepo, en
                // revolico_integration.js), nunca se pisa: copiar el fichero
                // encima borraba los grupos del panel en cada recarga, porque
                // el del repo estaba vacío. Sin la fusión cargada, no se toca.
                if (dataG && Array.isArray(dataG.grupos) && typeof window.tmGruposDesdeRepo === 'function') {
                    window.tmGruposDesdeRepo(dataG);
                }
                if (dataR && Object.keys(dataR).length > 0) localStorage.setItem('revolicoConfig', JSON.stringify(dataR));
            } catch(e) {}
        }, 4000);

        // Aplicar categorías de inmediato para que el grid aparezca rápido
        if (dataCat) {
            // Lo apagado viaja en este mismo fichero; sin la clave, no hay
            // nada apagado (y se limpia la copia de una visita anterior).
            if (tmAplicarApagadas(Array.isArray(dataCat) ? null : dataCat.apagadas)) {
                productos = tmSoloVisibles(tmParse(localStorage.getItem('productos'), null) || []);
            }
            tmAplicarColores(Array.isArray(dataCat) ? null : dataCat.colores);
            // En el panel, lo editado y aún sin publicar (tm_catsub_pend) MANDA: copiar aquí la
            // lista del sitio encima lo borraba al volver a entrar. (La tienda pública no tiene la marca.)
            if (document.getElementById('adminPanel') && localStorage.getItem('tm_catsub_pend')) {
                // nada: se queda lo local
            } else if (Array.isArray(dataCat) && dataCat.length > 0) {
                localStorage.setItem('categorias', JSON.stringify(dataCat));
                categorias = tmCatsVisibles(dataCat);
            } else if (dataCat.nombres && dataCat.nombres.length > 0) {
                localStorage.setItem('categorias', JSON.stringify(dataCat.nombres));
                categorias = tmCatsVisibles(dataCat.nombres);
                if (dataCat.iconos && Object.keys(dataCat.iconos).length > 0) {
                    Object.assign(iconosPersonalizados, dataCat.iconos);
                    localStorage.setItem('iconosPersonalizados', JSON.stringify(iconosPersonalizados));
                }
            }
        }

        // comisiones consolidadas en productos.json — no se usa archivo separado
        // grupos FB y revolico config se cargan en background (setTimeout arriba)

        // Las ventas NO se sincronizan aquí: esto es el sitio público y no tiene
        // ninguna vista de ventas (#ventasContenido solo existe en el panel, y
        // admin.html trae su propio sync). Bajarlas para cada visitante solo
        // gastaba datos y publicaba el historial de ventas con sus márgenes.

        // Countdown desde Firebase — sincroniza a todos los dispositivos de clientes
        setTimeout(async () => {
            try {
                const base = _fbRtdbUrl();
                if (!base) return;
                const r = await fetch(base + '/configuracion/activeCountdown.json');
                if (!r.ok) return;
                const fbCd = await r.json();
                // Solo se toca si Firebase TIENE countdown. El else borraba el
                // local cuando la respuesta era null, y como la regla de
                // configuracion es .write false el admin nunca consigue
                // escribirlo ahí: resultado, cada cliente borraba a los 0,8 s
                // el countdown que le había llegado por config.json. La oferta
                // por tiempo limitado no se veía nunca.
                if (fbCd && fbCd.productId && fbCd.endTime && fbCd.endTime > Date.now()) {
                    localStorage.setItem('activeCountdown', JSON.stringify(fbCd));
                } else if (fbCd && fbCd.endTime && fbCd.endTime <= Date.now()) {
                    // Caducado en origen: eso sí es una orden de limpiar.
                    localStorage.removeItem('activeCountdown');
                }
                if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();
                if (typeof iniciarCountdownsActivos === 'function') iniciarCountdownsActivos();
            } catch(e) {}
        }, 800);

        // Categorías desde Firebase RTDB — más recientes que categorias.json (admin las actualiza ahí)
        setTimeout(async () => {
            try {
                const base = _fbRtdbUrl();
                if (!base) return;
                const r = await fetch(base + '/configuracion/categorias.json');
                if (!r.ok) return;
                const fbCat = await r.json();
                if (!fbCat || !Array.isArray(fbCat.nombres) || fbCat.nombres.length === 0) return;
                if (document.getElementById('adminPanel') && localStorage.getItem('tm_catsub_pend')) return;   // lo editado sin publicar manda
                // Solo aplicar si Firebase tiene datos más recientes que categorias.json
                // (contra la lista entera: la de memoria no lleva las apagadas).
                const todas = tmParseArray(localStorage.getItem('categorias'));
                const mismas = fbCat.nombres.length === todas.length && fbCat.nombres.every(c => todas.includes(c));
                if (!mismas) {
                    localStorage.setItem('categorias', JSON.stringify(fbCat.nombres));
                    categorias = tmCatsVisibles(fbCat.nombres);
                    if (fbCat.iconos) {
                        Object.assign(iconosPersonalizados, fbCat.iconos);
                        localStorage.setItem('iconosPersonalizados', JSON.stringify(iconosPersonalizados));
                    }
                    renderizarCategoriasHome();
                    actualizarSelectCategorias();
                    actualizarBotonesCategorias();
                }
            } catch(e) {}
        }, 1500);

        // Renderizar categorías YA (con datos frescos, sin esperar archivos pesados)
        renderizarCategoriasHomeInstant(); // actualiza el grid visual inmediatamente
        renderizarCategoriasHome();
        actualizarSelectCategorias();
        actualizarBotonesCategorias();

        // ── PASO 2: Cargar productos PRIMERO (lo que el usuario quiere ver) ──
        // OPT 3G: cargar productos-lite.json (39KB) en vez de productos.json (148KB).
        // lite NO tiene descripción (se carga on-demand al abrir el modal de detalle).
        let dataProd = await fetchJSON('productos-lite.json').catch(() => null);
        if (!dataProd || !Array.isArray(dataProd) || dataProd.length === 0) {
            dataProd = await fetchJSON('productos.json').catch(() => null);
        }

        // Aplicar productos
        if (dataProd && dataProd.length > 0) {
            // Guardar en localStorage ANTES de renderizar para que Instant tenga datos frescos
            const productosLocales = tmParse(localStorage.getItem('productos'), []) || [];
            const mapaLocal = {};
            productosLocales.forEach(p => { mapaLocal[p.id] = p; });

            const _todos = _tmPrepararProductos(dataProd, mapaLocal);
            localStorage.setItem('productos', JSON.stringify(_todos));
            productos = tmSoloVisibles(_todos);
            // Refrescar categorías con conteos reales ahora que productos está listo
            renderizarCategoriasHomeInstant();
        }

        // Re-renderizar todo ahora que los productos están listos
        renderizarCategoriasHome();
        renderizarMasVendidos();
        renderizarRecientes();  // 👀 Vistos recientemente
        _observarTestimonios(); // 🌟 Testimonios reales (lazy: solo cuando el bloque es visible)
        actualizarCountdownProductSelect();
        actualizarSelectCategorias();
        actualizarBotonesCategorias();
        verificarOfertasYMostrarBanner();
        // Si el admin está abierto, actualizar el select de oferta del día
        // con los productos frescos recién cargados
        const adminAbierto = document.getElementById('adminPanel');
        if (adminAbierto && adminAbierto.classList.contains('visible')) {
            poblarSelectOfertaDia();
        }
        inicializarSliderPrecios();
        // Refrescar Me Gusta si está visible
        const vMG = document.getElementById('vistaMeGusta');
        if (vMG && vMG.style.display !== 'none') mostrarVistaMeGusta();
        verificarProductosNuevos();
        // Re-render secciones especiales ahora que productos están frescos
        if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();
        if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();

        // ── PASO 3: Banners ON-DEMAND (3G-optimizado) ──
        // Solo se descarga banners.json (89KB) cuando el hero es visible (IntersectionObserver)
        // Y el navegador está idle (requestIdleCallback) → no compite con productos por ancho de banda
        const _cargarBannersOnDemand = async () => {
            if (window._tmBannersLoaded) return;
            window._tmBannersLoaded = true;
            try {
                const dataBanners = await fetchJSON('banners.json').catch(() => null);
                if (dataBanners && Array.isArray(dataBanners) && dataBanners.length > 0) {
                    localStorage.setItem('heroBanners', JSON.stringify(dataBanners));
                    if (typeof window.recargarBanners === 'function') window.recargarBanners(dataBanners);
                }
            } catch(e) {}
        };
        const _heroEl = document.querySelector('.hero, .hero-galeria, .hero-seccion, #hero, [class*="hero"]');
        if (_heroEl && typeof IntersectionObserver !== 'undefined') {
            const _bannerObs = new IntersectionObserver(function(entries) {
                if (entries[0] && entries[0].isIntersecting) {
                    _bannerObs.disconnect();
                    if (typeof requestIdleCallback === 'function') {
                        requestIdleCallback(_cargarBannersOnDemand, { timeout: 4000 });
                    } else {
                        setTimeout(_cargarBannersOnDemand, 1500);
                    }
                }
            }, { rootMargin: '150px' });
            _bannerObs.observe(_heroEl);
            setTimeout(function() { if (!window._tmBannersLoaded) _cargarBannersOnDemand(); }, 6000);
        } else {
            setTimeout(_cargarBannersOnDemand, 2500);
        }

        // CRÍTICO: si el usuario YA navegó a una categoría mientras se cargaba,
        // re-renderizar la vista de productos con los datos frescos.
        const vCat = document.getElementById('vistaCategoria');
        if (vCat && vCat.style.display === 'block') {

            renderizarProductos();
        }


    } catch (e) {
        console.warn('⚠️ Error en cargarDatosDesdeGitHub:', e && e.message);

        renderizarCategoriasHome();
        renderizarMasVendidos();
        setTimeout(cargarTestimoniosFirebase, 1500);
        verificarOfertasYMostrarBanner();
        if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();
        if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();
        // También re-render si estamos en vista categoría
        const vCat = document.getElementById('vistaCategoria');
        if (vCat && vCat.style.display === 'block' && typeof renderizarProductos === 'function') {
            renderizarProductos();
        }
    }
}

// Sincronizar entre pestañas
window.addEventListener('storage', (event) => {
    if (event.key === 'productos') {
        productos = tmSoloVisibles(tmParse(event.newValue, null) || []);
        renderizarCategoriasHome();
        renderizarMasVendidos();
        renderizarProductos();
        actualizarCountdownProductSelect();
    }
    if (event.key === 'categorias') {
        categorias = tmCatsVisibles(tmParse(event.newValue, null) || ['General']);
        actualizarSelectCategorias();
        actualizarBotonesCategorias();
        renderizarCategoriasHome();
        renderizarProductos();
    }
    if (event.key === 'activeCountdown' || event.key === 'ofertaDiaId' || event.key === 'ofertaDiaTexto') {
        if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();
        if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();
        if (typeof iniciarCountdownsActivos === 'function') iniciarCountdownsActivos();
    }
});



// ===== BÚSQUEDA DEL CATÁLOGO =====
// Los tres sitios que filtran por el buscador (tm-product, tm-ui y tm-iife)
// tenían cada uno su propia lista de campos, y ninguna coincidía: uno miraba
// subcategoría, otro no, y ninguno miraba la ficha. Eso no se ve como un fallo
// —salen resultados, sólo que menos— pero deja fuera cosas que el cliente sí
// escribe: la marca ("Zosi", "Ubiquiti") vive en la ficha, no en el nombre, y
// el tipo de producto ("cámaras", "antenas y cpe") vive en la subcategoría.
// Se agrava al acortar un nombre: lo que se quita de ahí tiene que seguir
// encontrándose en algún sitio.
function _tmTextoBuscable(p) {
    if (!p) return '';
    if (p._tmBuscable) return p._tmBuscable;   // se calcula una vez por producto
    const trozos = [p.nombre, p.descripcion, p.categoria, p.subcategoria, p.buscar];
    if (Array.isArray(p.ficha)) {
        for (const f of p.ficha) {
            if (f && typeof f === 'object') trozos.push(f.k, f.v, f.nota);
        }
    }
    if (Array.isArray(p.specs)) trozos.push(p.specs.join(' '));
    const txt = trozos.filter(Boolean).join(' ').toLowerCase();
    try { Object.defineProperty(p, '_tmBuscable', { value: txt, enumerable: false }); }
    catch (e) { /* objeto congelado: da igual, se recalcula */ }
    return txt;
}

// `q` llega ya en minúsculas desde el buscador. Se compara PALABRA A PALABRA y
// todas tienen que aparecer, en cualquier orden: buscar la frase entera fallaba
// en cuanto el orden no era idéntico ("antena cpe" no está dentro de "ANTENAS Y
// CPE", aunque las dos palabras sí). Para una sola palabra se comporta igual
// que antes.
/* ¿El cliente nombró ESTE tipo de producto? Que la palabra buscada esté en el
   nombre (también en plural: «inversores»). Buscar «inversor» sacaba primero
   la soldadora —«Inverter IGBT» en su descripción— y los siete inversores
   agotados al final, sin su «Avísame» a la vista: el cliente concluía que
   aquí no se venden. Lo nombrado va primero aunque esté agotado; lo que solo
   coincide en la descripción, después. */
function tmBusquedaEnNombre(p, q) {
    if (!q) return false;
    const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    // Plural → singular, lo justo: «inversores» → «inversor», «baterias» → «bateria».
    const sing = w => w.length > 4 && /es$/.test(w) && !/[aeiou]es$/.test(w) ? w.slice(0, -2)
        : (w.length > 3 && /s$/.test(w) ? w.slice(0, -1) : w);
    const n = norm(p && p.nombre);
    const palabras = norm(q).split(/\s+/).filter(w => w.length >= 2);
    if (!palabras.length) return false;
    return palabras.every(w => n.includes(w) || n.includes(sing(w)));
}
// Orden de una búsqueda: lo nombrado con stock, lo nombrado agotado, el resto
// con stock, el resto agotado. Estable dentro de cada grupo.
function tmOrdenBusqueda(lista, q) {
    const g = p => (tmBusquedaEnNombre(p, q) ? 0 : 2) + (Number(p.stock) > 0 ? 0 : 1);
    return lista.map((p, i) => [g(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

/* Texto del producto sin acentos, espacios ni guiones: «10w40» tiene que
   encontrar «10W-40» y «cat 6» a «Cat6». */
function _tmTextoCompacto(p) {
    if (p._tmCompacto) return p._tmCompacto;
    const t = _tmTextoBuscable(p).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s\-_.\/]+/g, '');
    try { Object.defineProperty(p, '_tmCompacto', { value: t, enumerable: false }); } catch (e) {}
    return t;
}
const _TM_PALABRAS_VACIAS = ['de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'para', 'con', 'y', 'en', 'por', 'que', 'mi', 'tu', 'quiero', 'busco', 'necesito', 'tienen', 'tiene', 'hay'];
function tmCoincideBusqueda(p, q) {
    if (!q) return true;
    const texto = _tmTextoBuscable(p);
    if (texto.includes(q)) return true;
    const palabras = q.split(/\s+/).filter(Boolean);
    if (palabras.length > 1 && palabras.every(w => texto.includes(w))) return true;
    // «aceite para carro», «aceite 10w40»: sin las palabras de relleno y con
    // las medidas pegadas o con guion, todas las que quedan tienen que estar.
    const claves = palabras.filter(w => _TM_PALABRAS_VACIAS.indexOf(w) < 0);
    if (claves.length && claves.length <= palabras.length && !(claves.length === 1 && palabras.length === 1)) {
        const comp = _tmTextoCompacto(p);
        const norm = w => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s\-_.\/]+/g, '');
        const sing = w => (w.length > 3 && /s$/.test(w)) ? w.slice(0, -1) : w;
        if (claves.every(w => texto.includes(w) || comp.includes(norm(w)) || comp.includes(sing(norm(w))))) return true;
    }
    // El aproximado sólo sobre nombre+categoría, como estaba: aplicarlo al
    // texto entero devolvería medio catálogo por cualquier letra suelta.
    return (typeof tmFuzzyMatch === 'function')
        && tmFuzzyMatch((p.nombre || '') + ' ' + (p.categoria || ''), q);
}
