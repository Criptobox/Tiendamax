/* ============================================================
   TiendaMax — módulo: tm-ui
   Fast categories, patches, fix subcategorías, premium upgrade pack
   Extraído de script.src.js (L5075–L6776, 1702 líneas)
   Este archivo es código fuente. Se minifica via build_css/minify_js.
   ============================================================ */

// ===== FAST CATEGORIES - render from localStorage immediately =====
// Patch renderizarCategoriasHome for performance 
// (already called from cargarDatosDesdeGitHub, but we want instant local render too)

// ── Búsqueda tolerante a errores (los clientes escriben "blutu", "camara", "guifi") ──
// Normaliza fonética básica del español y permite 1 letra de diferencia en palabras largas.
function tmFuzzyNorm(s) {
    return String(s || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // sin acentos
        .replace(/h/g, '')                                    // h muda
        .replace(/v/g, 'b')                                   // b = v
        .replace(/z/g, 's').replace(/c([ei])/g, 's$1')        // seseo
        .replace(/qu/g, 'k').replace(/c([aou])/g, 'k$1')      // c fuerte = k
        .replace(/ll/g, 'y').replace(/w/g, 'gu');             // guifi = wifi
}
function _tmLev1(a, b) { // ¿distancia de edición <= 1?
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0, j = 0, diff = 0;
    while (i < la && j < lb) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++diff > 1) return false;
        if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
    }
    return diff + (la - i) + (lb - j) <= 1;
}
function tmFuzzyMatch(texto, query) {
    const t = tmFuzzyNorm(texto);
    if (!query) return true;
    const palabrasQ = tmFuzzyNorm(query).split(/\s+/).filter(Boolean);
    if (!palabrasQ.length) return true;
    const palabrasT = t.split(/[^a-z0-9]+/).filter(Boolean);
    return palabrasQ.every(q => {
        if (t.includes(q)) return true;
        if (q.length < 4) return false;                        // cortas: solo exactas
        return palabrasT.some(w => w.startsWith(q.slice(0, 4)) || _tmLev1(q, w));
    });
}
window.tmFuzzyMatch = tmFuzzyMatch;

function renderizarCategoriasHomeInstant() {
    // Load from localStorage immediately (no network wait)
    // localStorage guarda el catálogo ENTERO (lo comparte el panel); lo apagado
    // se filtra aquí, como en el resto de la tienda: sin esto esta primera
    // pintura enseñaba una categoría apagada y la quitaba al llegar la red.
    const _vis = (typeof tmSoloVisibles === 'function') ? tmSoloVisibles : (x => x);
    const _visC = (typeof tmCatsVisibles === 'function') ? tmCatsVisibles : (x => x);
    const localProds = _vis(tmParse(localStorage.getItem('productos'), null) || []);
    const localCats = _visC(tmParse(localStorage.getItem('categorias'), null) || []);
    // Solo omitir si no hay absolutamente nada (primer uso sin datos en caché)
    if (localCats.length === 0) return;
    
    const grid = document.getElementById('categoriasGrid');
    if (!grid) return;
    
    grid.innerHTML = '';
    // Mismo ícono SVG de línea que el renderer con datos frescos, para que el
    // pintado instantáneo no parpadee de emoji → SVG al llegar la red.
    const _svgCatI = (cat) => (typeof obtenerIconoCategoriaSVG === 'function' && obtenerIconoCategoriaSVG(cat)) || null;
    const cardTodas = document.createElement('div');
    cardTodas.className = 'categoria-card';
    if (typeof tmPintarCategoria === 'function') tmPintarCategoria(cardTodas, 'todos');
    // Disponibles, igual que renderizarCategoriasHome: si este pintado rápido
    // contara el catálogo entero, las cifras cambiarían al llegar la red.
    const _dispI = (lista) => lista.filter(p => Number(p.stock) > 0).length;
    const _todosI = _dispI(localProds);
    cardTodas.innerHTML = `<span class="cat-wm">🛍️</span><span class="cat-icon">${_svgCatI('todos') || '🛍️'}</span><span class="cat-name">Todos</span><span class="cat-count">${_todosI} disponible${_todosI !== 1 ? 's' : ''}</span><span class="cat-cta">→ Explorar</span>`;
    cardTodas.onclick = () => mostrarVistaCategoria('Todas');
    grid.appendChild(cardTodas);

    // Mismas categorías que el renderer con datos frescos (incluidas las que
    // solo existen dentro de los productos): si esta lista fuera más corta,
    // el pintado instantáneo mostraría menos tarjetas y al llegar la red
    // aparecerían de golpe.
    const _catsI0 = (typeof tmCategoriasVisibles === 'function')
        ? tmCategoriasVisibles(localProds, localCats) : localCats;
    // Mismo orden que renderizarCategoriasHome (más disponibles primero)
    const _catsI = (typeof tmCatsPorDisponibles === 'function') ? tmCatsPorDisponibles(localProds, _catsI0) : _catsI0;
    const _dn = { 'WIFI': 'REDES', 'ENERGIA': 'ENERGÍA', 'UTILES': 'ÚTILES' };
    const _extrasI = [];
    let _mostradasI = 0;
    const _minI = (typeof TM_CAT_MIN !== 'undefined') ? TM_CAT_MIN : 3;
    _catsI.forEach(cat => {
        const count = _dispI(localProds.filter(p => p.categoria === cat));
        const icon = obtenerIconoCategoria(cat);
        // Pocas unidades (< 3) → desplegable "Ver más"; y en el móvil, solo las primeras
        // TM_CAT_MAX_MOVIL (igual que renderizarCategoriasHome: si no, la tarjeta cambia al llegar la red)
        if (count < _minI || (typeof _tmCatEsMovil === 'function' && _tmCatEsMovil() && _mostradasI >= TM_CAT_MAX_MOVIL)) {
            _extrasI.push({ cat, count, name: _dn[cat] || cat, icon });
            return;
        }
        _mostradasI++;
        const card = document.createElement('div');
        card.className = 'categoria-card';
        // Mismo color que el renderer con datos frescos: si no, el pintado
        // instantáneo (caché) parpadearía de un tono a otro al llegar la red.
        if (typeof tmPintarCategoria === 'function') tmPintarCategoria(card, cat);
        // Sin badge aquí: el «Popular» lo decide SOLO el renderer con datos
        // frescos (masVendidos, en renderizarCategoriasHome). El instantáneo
        // pintaba 🔥 Popular en la de más disponibles (LUBRICANTES) y al
        // llegar la red el fresco lo movía a la de más más-vendidos (MOTOS):
        // con la conexión lenta el badge saltaba de tarjeta. Sin pintarlo
        // hasta el dato definitivo, sale una sola vez y en su sitio final.
        const cta = '<span class="cat-cta">→ Explorar</span>';
        card.innerHTML = `<span class="cat-wm">${icon}</span><span class="cat-icon">${_svgCatI(cat) || icon}</span><span class="cat-name">${_dn[cat] || cat}</span><span class="cat-count">${count + ' disponible' + (count !== 1 ? 's' : '')}</span>${cta}`;
        card.onclick = () => mostrarVistaCategoria(cat);
        grid.appendChild(card);
    });
    if (typeof _tmCatVerMas === 'function') _tmCatVerMas(grid, _extrasI);
    // Dispara animaciones CSS DESPUÉS de que el DOM está poblado
    requestAnimationFrame(() => grid.classList.add('tm-rendered'));
}

// ── Inicialización robusta de categorías ──
// Intenta renderizar inmediatamente, y si el grid aún no existe
// (porque el DOM no está listo), reintenta en DOMContentLoaded.
// Además programa un retry a los 800ms por si los datos llegaron tarde.
function _initCategorias() {
    const grid = document.getElementById('categoriasGrid');
    if (!grid) return; // DOM no listo aún
    renderizarCategoriasHomeInstant();
}

if (document.readyState !== 'loading') {
    _initCategorias();
} else {
    document.addEventListener('DOMContentLoaded', _initCategorias);
}

// Retry robusto: si después de 800ms el grid sigue vacío, volver a intentar
// Esto cubre el caso PWA donde el SW demora en responder
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
        const grid = document.getElementById('categoriasGrid');
        if (grid && grid.children.length === 0) {
            renderizarCategoriasHomeInstant();
        }
    }, 800);
    // Segundo retry a los 2s por si la red es muy lenta
    setTimeout(() => {
        const grid = document.getElementById('categoriasGrid');
        if (grid && grid.children.length === 0) {
            renderizarCategoriasHomeInstant();
        }
    }, 2000);
});


// actualizarListaProductos pintaba la lista del panel viejo en #productsList y,
// por un envoltorio que estaba aquí, refrescaba de paso el <select> del
// countdown. La lista se fue con el panel; el select sigue en admin.html, así
// que sus llamadas pasaron a llamar directamente a actualizarCountdownProductSelect.

// ===== FIX: Subcategories showing only General =====
// Override renderizarSubcategoriaTabs to also load from GitHub subcategorias.json
async function cargarSubcategoriasDesdeGitHub() {
    // En el panel, lo editado y aún sin publicar manda: el sitio va por detrás y lo borraría.
    if (document.getElementById('adminPanel') && localStorage.getItem('tm_catsub_pend')) return;
    try {
        const res = await fetch('subcategorias.json', { cache: 'no-store' });
        if (res.ok) {
            const data = await res.json();
            if (data && typeof data === 'object') {
                // Merge with local - github takes priority
                if (typeof subcategorias !== 'undefined') {
                    Object.assign(subcategorias, data);
                    localStorage.setItem('subcategorias', JSON.stringify(subcategorias));
                }
            }
        }
    } catch(e) {
    }
}

// Patch cargarDatosDesdeGitHub to also load subcategorias
if (typeof cargarDatosDesdeGitHub === 'function') {
    const _origCargarDatos = cargarDatosDesdeGitHub;
    cargarDatosDesdeGitHub = async function() {
        await _origCargarDatos();
        await cargarSubcategoriasDesdeGitHub();
        // Re-render subcategoria tabs if a category is currently selected
        if (typeof categoriaSeleccionada !== 'undefined' && categoriaSeleccionada && categoriaSeleccionada !== 'Todas') {
            if (typeof renderizarSubcategoriaTabs === 'function') renderizarSubcategoriaTabs();
        }
    };
}

// FIX: When showing category view, make sure subcategorias are loaded first
if (typeof mostrarVistaCategoria === 'function') {
    const _origMostrarVistaCat = mostrarVistaCategoria;
    mostrarVistaCategoria = function(categoria) {
        // Reload subcategorias from localStorage fresh each time
        if (typeof subcategorias !== 'undefined') {
            try {
                const fresh = tmParse(localStorage.getItem('subcategorias'), null);
                if (fresh) Object.assign(subcategorias, fresh);
            } catch(e) {}
        }
        // Atras desde una categoria debe volver a Inicio, no salir de la
        // tienda (Yan 2026-12-23): la vista no creaba entrada en el
        // historial. Solo se empuja al entrar desde otra vista; cambiar de
        // categoria ya dentro reemplaza, para que un solo Atras llegue a
        // Inicio. El modal de producto empuja la suya encima: Atras lo
        // cierra y el siguiente Atras cae aqui.
        var _vcAntes = document.getElementById('vistaCategoria');
        var _enCategoria = !!(_vcAntes && _vcAntes.style.display !== 'none' && _vcAntes.style.display !== '');
        _origMostrarVistaCat(categoria);
        try {
            if (_enCategoria || (history.state && history.state.vistaCategoria)) {
                history.replaceState({ vistaCategoria: categoria }, '');
            } else {
                history.pushState({ vistaCategoria: categoria }, '');
            }
        } catch (e) {}
    };
    // Al caer Atras en la entrada inicial con la categoria aun visible,
    // se vuelve a Inicio. Si hay una capa abierta (modal, carrito, menu,
    // busqueda), ese Atras es para cerrarla y la categoria se queda.
    window.addEventListener('popstate', function () {
        var vc = document.getElementById('vistaCategoria');
        if (!vc || vc.style.display === 'none' || vc.style.display === '') return;
        if (history.state && history.state.vistaCategoria) return;
        var modal = document.getElementById('productDetailModal');
        if (modal && !modal.classList.contains('hidden')) return;
        var menu = document.getElementById('mobileMenuOverlay');
        if (menu && menu.classList.contains('open')) return;
        var panel = document.getElementById('heroSearchPanel');
        if (panel && panel.classList.contains('visible')) return;
        if (document.body && document.body.classList.contains('cart-open')) return;
        if (typeof volverAlInicio === 'function') volverAlInicio();
    });
    // «Inicio» tocado a mano desde la categoria: la entrada empujada se
    // marca inicial, para que el siguiente Atras salga de verdad y no
    // consuma un toque sin cambiar nada.
    if (typeof volverAlInicio === 'function') {
        const _origVolverAlInicio = volverAlInicio;
        volverAlInicio = function () {
            try {
                if (history.state && history.state.vistaCategoria) {
                    history.replaceState({ initial: true }, '');
                }
            } catch (e) {}
            _origVolverAlInicio();
        };
    }
}

// ═══════════════════════════════════════════════════════
//  MEJORAS v3.0 — Gestión por categorías + Grupos FB
// ═══════════════════════════════════════════════════════

// ── Gestión de productos por categorías ──────────────

let _filtroFavoritos = false;


let _tmBulkSelected = new Set();


// ── Ajustar stock desde gestionar ──────────────────
// Si el producto que se agota es el de la Oferta del Día, la desactiva automáticamente
function _quitarOfertaSiAgotado(id) {
    try {
        const ofId = localStorage.getItem('ofertaDiaId');
        if (ofId && String(ofId) === String(id) && typeof desactivarOfertaDia === 'function') {
            desactivarOfertaDia();
            mostrarNotificacion('🔕 Oferta del Día desactivada automáticamente (producto agotado)', 'info');
        }
    } catch(e) {}
}


// desdeVenta=true cuando lo llama registrarVenta (omite notificación de stock para no duplicar)


async function _procesarAvisosStock(productId, nombre) {
    try {
        const fbCfgRaw = localStorage.getItem('firebaseConfig');
        if (!fbCfgRaw) return;
        const fbCfg = JSON.parse(fbCfgRaw);
        const rtdbUrl = fbCfg.databaseURL || ('https://' + fbCfg.projectId + '-default-rtdb.firebaseio.com');
        // Firmada: /avisos_stock guarda el token de push de cada cliente que
        // pidió el aviso, así que dejó de ser de lectura pública. Esto corre en
        // el panel, al reponer stock, y allí hay sesión.
        const res = await fetch(rtdbUrl + '/avisos_stock/' + productId + '.json' + (await _fbAuthQS()));
        if (!res.ok) return;
        const avisos = await res.json();
        if (!avisos || typeof avisos !== 'object') return;
        const n = Object.keys(avisos).length;
        if (n === 0) return;
        const reqId = 'req_aviso_' + Date.now();
        // Firmada con la cuenta: el `proof` de antes era el hash de la
        // contraseña local, que ya no existe.
        const putRes = await fetch(rtdbUrl + '/admin_push_requests/' + reqId + '.json' + (await _fbAuthQS()), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: '✅ ¡' + nombre + ' está de vuelta!', body: 'El producto que querías ya está disponible. ¡No te quedes sin él!', url: '/', ts: Date.now() })
        });
        if (!putRes.ok) return;
        // Uno a uno, no el nodo del producto entero: la regla solo concede
        // escritura en avisos_stock/$productId/$tokenId, así que borrar el
        // padre devuelve 403 y la lista se quedaba ahí para siempre,
        // reavisando a la misma gente en cada reposición.
        await Promise.all(Object.keys(avisos).map(tokenId =>
            fetch(rtdbUrl + '/avisos_stock/' + productId + '/' + encodeURIComponent(tokenId) + '.json',
                  { method: 'DELETE' }).catch(() => {})));
        const ghUser  = localStorage.getItem('githubUser');
        const ghRepo  = localStorage.getItem('githubRepo') || 'Tiendamax';
        const ghToken = localStorage.getItem('githubToken');
        if (ghUser && ghToken) {
            fetch('https://api.github.com/repos/' + ghUser + '/' + ghRepo + '/actions/workflows/flush-push-queue.yml/dispatches', {
                method: 'POST',
                headers: { 'Authorization': 'token ' + ghToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ref: 'main' })
            }).catch(() => {});
        }
        mostrarNotificacion('📣 ' + n + ' aviso' + (n > 1 ? 's' : '') + ' enviado' + (n > 1 ? 's' : '') + ': ' + nombre + ' vuelve al stock', 'success');
    } catch(e) { console.warn('[_procesarAvisosStock]', e); }
}

let _ajustarStockSyncTimer = null;
function ajustarStock(id, cantidad, desdeVenta = false) {
    const p = productos.find(p => p.id === id);
    if (!p) return;
    const antes = p.stock;
    p.stock = Math.max(0, (p.stock || 0) + cantidad);
    guardarProductos();
    marcarProductoModificado(id);
    // Debounce: espera 2s tras el último clic para no disparar múltiples syncs
    clearTimeout(_ajustarStockSyncTimer);
    _ajustarStockSyncTimer = setTimeout(() => sincronizarConGitHub(), 2000);
    actualizarCountdownProductSelect();
    // Solo mostrar notificación de stock cuando se ajusta desde Gestionar (no desde una venta)
    if (!desdeVenta) {
        mostrarNotificacion(`📦 ${p.nombre}: ${antes} → ${p.stock} unidades`);
        if (p.stock === 0) mostrarNotificacion(`🔴 ¡${p.nombre} agotado!`, 'error');
        else if (p.stock <= 2) mostrarNotificacion(`⚠️ ${p.nombre}: solo ${p.stock} unidad(es)`, 'warning');
    }
    if (p.stock === 0) _quitarOfertaSiAgotado(id);
    if (antes === 0 && p.stock > 0) _procesarAvisosStock(id, p.nombre);
}

// ── ANIMACIONES DE SCROLL ─────────────────────────────
(function() {
    const style = document.createElement('style');
    style.textContent = `
        .tm-anim-card {
            opacity: 0;
            transform: translateY(20px);
            transition: opacity .45s ease, transform .45s ease;
        }
        .tm-anim-card.tm-visible {
            opacity: 1;
            transform: translateY(0);
        }
    `;
    document.head.appendChild(style);
    // Sin IntersectionObserver (navegadores/WebViews viejos) esto lanzaba un
    // ReferenceError que cortaba el resto del bundle: se muestra todo de una vez.
    window._tmAnimObs = typeof IntersectionObserver === 'undefined'
        ? { observe(el) { if (el && el.classList) el.classList.add('tm-visible'); }, unobserve() {}, disconnect() {} }
        : new IntersectionObserver((entries) => {
            entries.forEach((e, i) => {
                if (e.isIntersecting) {
                    setTimeout(() => e.target.classList.add('tm-visible'), i * 60);
                    window._tmAnimObs.unobserve(e.target);
                }
            });
        }, { threshold: 0.08 });
})();

// ── VENTAS — registro de ventas ─────────────────────

// Helper: obtiene/carga la configuración Firebase para RTDB.
// Antes solo leía localStorage; en una sesión nueva del admin eso podía estar vacío
// y por eso las ventas de Firebase no cargaban hasta tocar otra sección.
let _fbConfigPromise = null;
async function _fbEnsureConfig() {
    try {
        const raw = localStorage.getItem('firebaseConfig');
        if (raw) {
            const cfg = JSON.parse(raw);
            if (cfg && (cfg.databaseURL || cfg.projectId)) return cfg;
        }
    } catch(e) {}
    if (_fbConfigPromise) return _fbConfigPromise;
    _fbConfigPromise = (async () => {
        try {
            const res = await fetch('config.json?_=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) return null;
            const data = await res.json();
            const cfg = data && data.firebaseConfig;
            if (cfg && (cfg.databaseURL || cfg.projectId)) {
                localStorage.setItem('firebaseConfig', JSON.stringify(cfg));
                if (cfg.vapidKey) localStorage.setItem('firebaseVapidKey', cfg.vapidKey);
                return cfg;
            }
        } catch(e) {
            // OPT 3G: silencioso — Firebase config se cargará en próximo intento
        } finally {
            setTimeout(() => { _fbConfigPromise = null; }, 1000);
        }
        return null;
    })();
    return _fbConfigPromise;
}

/* (eliminado) El generador de reseñas de ejemplo se quitó: eran textos con
   autores inventados y además viajaban a cada cliente de la tienda. */


// Helper: obtiene la URL base de Firebase RTDB desde config guardada
function _fbRtdbUrl() {
    try {
        const cfg = tmParseObject(localStorage.getItem('firebaseConfig'));
        if (!cfg || typeof cfg !== 'object') return null;
        return cfg.databaseURL ||
               (cfg.projectId ? `https://${cfg.projectId}-default-rtdb.firebaseio.com` : null);
    } catch(e) { return null; }
}

/* Firma para las rutas que ya no son públicas.
   /ventas dejó de ser legible por cualquiera: lleva tus ingresos y tus
   ganancias, y hasta ahora bastaba con saber la URL. Ahora la lectura pide
   `auth != null`, así que cada llamada tiene que ir firmada con el token de la
   cuenta. Sin sesión devuelve cadena vacía y la petición dará 401 — quien
   llama ya trata ese caso como "no hay datos", que es como se comportaba
   antes de existir Firebase.

   El token se pide fresco cada vez a propósito: caduca a la hora y el SDK lo
   renueva solo, pero uno guardado aquí se quedaría viejo y daría 401 mudos. */
async function _fbAuthQS(sep) {
    try {
        if (typeof TMAuth === 'undefined') return '';
        const t = await TMAuth.token();
        return t ? ((sep || '?') + 'auth=' + encodeURIComponent(t)) : '';
    } catch (e) { return ''; }
}

/* Lo que de una venta SÍ sube a Firebase, campo a campo.
   Se armaba con el objeto `venta` entero, así que el nombre y el teléfono del
   cliente —que el formulario pide y que el comentario de registrarVentaPedido
   dice que se quedan en este aparato— viajaban a /ventas/$id en cada venta.
   Ese nodo solo lo lee la cuenta del dueño, así que no era público; pero en
   este mismo proyecto /tokens, /avisos_stock y /wishlist_avisos estuvieron
   abiertos por descuido, y el día que una regla se republique floja lo que
   haya subido ya está subido. Un dato que no hace falta allí no se manda.

   Es una lista blanca a propósito, no un `delete venta.cliente`: con una
   lista negra, el próximo campo que alguien añada al formulario sube solo.
   `origen` sí va —no es del cliente, es de la tienda, y sin él el cruce de
   canales de 📣 Publicar solo contaría las ventas de un teléfono. */
function _ventaParaFirebase(venta) {
    const v = {
        id: venta.id,
        fecha: venta.fecha,
        items: (venta.items || []).map(d => ({
            producto: d.producto, productoId: d.productoId, cantidad: d.cantidad,
            precio: d.precio, comision: d.comision, comisionMoneda: d.comisionMoneda,
            moneda: d.moneda, total: d.total, ganancia: d.ganancia
        })),
        producto: venta.producto,
        productoId: venta.productoId,
        cantidad: venta.cantidad,
        precio: venta.precio,
        comision: venta.comision,
        comisionMoneda: venta.comisionMoneda,
        total: venta.total,
        totalMN: venta.totalMN,
        ganancia: venta.ganancia,
        gananciaMN: venta.gananciaMN
    };
    if (venta.origen) v.origen = venta.origen;
    // Igual que el canal: es un dato de la tienda, y sin él las ventas por
    // grupo solo contarían las anotadas en este teléfono.
    if (venta.grupo) v.grupo = venta.grupo;
    // La tarjeta TiendaMax usada y su descuento: sin ellos, el otro teléfono
    // contaría la comisión entera de una venta que dejó 1000 MN menos.
    if (venta.tarjeta) { v.tarjeta = venta.tarjeta; v.descTarjetaMN = venta.descTarjetaMN; }
    // El id de la reserva de la que nació la venta (si la hay): es el enlace
    // con el vale del historial, un dato interno como el canal o el grupo.
    if (venta.reserva) v.reserva = venta.reserva;
    return v;
}

/* El cliente va aparte, en /privado/clientes/<idVenta>.

   Quitarlo de Firebase del todo dejaba el nombre y el teléfono en un solo
   teléfono: perderlo es perder la lista de clientes, y ese es el trabajo de
   meses. Pero tampoco puede ir dentro de /ventas, y no por lo público —ese
   nodo ya es solo para la cuenta del dueño— sino por dos cosas del propio
   nodo: cualquiera puede CREAR filas ahí sin cuenta (".write":
   "!data.exists()", a propósito, para que una venta no se pierda con el token
   caducado), y una vez escrita no se corrige ni se borra.

   /privado pide la cuenta del dueño para leer Y para escribir, y ahí la fila
   sí se puede reescribir y borrar: un teléfono mal tecleado se corrige y un
   cliente se puede quitar. Eso es lo mínimo que tiene que poder hacerse con
   un dato personal, y en /ventas no se podía. */
function _fbGuardarCliente(venta) {
    const n = String(venta && venta.cliente || '').trim();
    const t = String(venta && venta.telefono || '').trim();
    if (!n && !t) return Promise.resolve(false);
    return (async () => {
        await _fbEnsureConfig();
        const url = _fbRtdbUrl();
        const qs = await _fbAuthQS();
        // Sin firma no se manda: /privado la exige y un PUT a pelo sería un
        // 401 mudo. Se queda local y el próximo arranque lo sube (ver
        // tmSubirClientesPendientes en admin.html).
        if (!url || !qs) return false;
        const r = await fetch(`${url}/privado/clientes/${venta.id}.json${qs}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ n: n || undefined, t: t || undefined })
        });
        return r.ok;
    })().catch(() => false);
}

/* ── Cuándo hay que cambiar el token de GitHub ────────────────────────────
   Un PAT caduca, y el día que caduca «Actualizar tienda» empieza a fallar
   con un 401 que desde el panel se lee como «no hay internet». El aviso no
   puede salir de adivinar: GitHub no dice desde el navegador cuándo vence,
   así que el gestor pone cuánto dura (90 días es lo normal) y con cuántos de
   antelación quiere el aviso, y el panel cuenta.

   Sin fecha de creación NO se inventa una: un «te quedan 90 días» contado
   desde hoy, sobre un token que puede llevar tres meses puesto, es peor que
   no decir nada. Se pide. A partir del primer guardado el reloj se pone y se
   reinicia solo cada vez que se guarda un token distinto.

   Vive en /privado/github_token —solo la cuenta del dueño lee y escribe—
   porque si estuviera solo aquí, cambiar de teléfono sería quedarse otra vez
   sin saber. Ahí no va el token, solo tres números. */
const TM_TOKEN_META_KEY = 'tm_token_meta';
const TM_TOKEN_DIAS_DEF = 90;
const TM_TOKEN_AVISO_DEF = 5;
const TM_TOKEN_HUELLA_KEY = 'tm_token_huella';

function tmTokenMeta() {
    let m = {};
    try { m = JSON.parse(localStorage.getItem(TM_TOKEN_META_KEY) || '{}') || {}; } catch (e) {}
    const dias = Number(m.dias) > 0 ? Number(m.dias) : TM_TOKEN_DIAS_DEF;
    const aviso = Number(m.aviso) > 0 ? Number(m.aviso) : TM_TOKEN_AVISO_DEF;
    const creado = Number(m.creado) > 0 ? Number(m.creado) : 0;   // 0 = no se sabe
    return { creado, dias, aviso: Math.min(aviso, dias) };
}
function tmTokenVence(m) {
    m = m || tmTokenMeta();
    return m.creado ? m.creado + m.dias * 86400000 : 0;
}
/* Días que faltan, redondeando hacia arriba: a las 23:00 del día anterior
   quedan 0.04 días y lo que el gestor necesita leer es «mañana», no «hoy».
   null cuando no se sabe cuándo se creó — que no es lo mismo que cero. */
function tmTokenDiasRestantes(m) {
    const v = tmTokenVence(m);
    return v ? Math.ceil((v - Date.now()) / 86400000) : null;
}
function tmTokenToca(m) {
    m = m || tmTokenMeta();
    const d = tmTokenDiasRestantes(m);
    return d !== null && d <= m.aviso;
}
// Huella del token para saber si cambió, sin guardar el token dos veces.
function _tmTokenHuella(t) {
    const s = String(t || '');
    if (!s) return '';
    let h = 0;
    for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
    return String(h) + ':' + s.length;
}
function tmTokenGuardarMeta(cambios) {
    const m = Object.assign(tmTokenMeta(), cambios || {});
    try { localStorage.setItem(TM_TOKEN_META_KEY, JSON.stringify(m)); } catch (e) {}
    _tmTokenSubir(m);
    return m;
}
/* Token nuevo → el reloj vuelve a empezar. Se llama al guardar la config; si
   el token es el mismo de antes no se toca la fecha, porque volver a pulsar
   «Guardar» no renueva nada en GitHub. */
function tmTokenMarcarSiCambio(token) {
    const huella = _tmTokenHuella(token);
    if (!huella) return null;
    let previa = '';
    try { previa = localStorage.getItem(TM_TOKEN_HUELLA_KEY) || ''; } catch (e) {}
    if (huella === previa) return null;
    try { localStorage.setItem(TM_TOKEN_HUELLA_KEY, huella); } catch (e) {}
    return tmTokenGuardarMeta({ creado: Date.now() });
}
function _tmTokenSubir(m) {
    (async () => {
        await _fbEnsureConfig();
        const url = _fbRtdbUrl();
        const qs = await _fbAuthQS();
        if (!url || !qs) return;   // sin firma /privado responde 401 mudo
        await fetch(`${url}/privado/github_token.json${qs}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ creado: m.creado || 0, dias: m.dias, aviso: m.aviso })
        });
    })().catch(() => {});
}
async function tmTokenBajarMeta() {
    try {
        await _fbEnsureConfig();
        const url = _fbRtdbUrl();
        const qs = await _fbAuthQS();
        if (!url || !qs) return null;
        const r = await fetch(`${url}/privado/github_token.json${qs}`, { cache: 'no-store' });
        if (!r.ok) return null;
        const remoto = await r.json();
        if (!remoto || typeof remoto !== 'object') return null;
        // El de aquí manda solo si es más reciente: cambiar el token en el
        // otro aparato tiene que verse en este.
        const local = tmTokenMeta();
        if (Number(remoto.creado || 0) > local.creado) {
            const m = { creado: Number(remoto.creado) || 0,
                        dias: Number(remoto.dias) > 0 ? Number(remoto.dias) : local.dias,
                        aviso: Number(remoto.aviso) > 0 ? Number(remoto.aviso) : local.aviso };
            try { localStorage.setItem(TM_TOKEN_META_KEY, JSON.stringify(m)); } catch (e) {}
            return m;
        }
        return local;
    } catch (e) { return null; }
}

// Escribe una venta en Firebase RTDB (sin bloquear — fire & forget).
// Devuelve una promesa que dice si subió: false sin sesión, sin red o si
// la base la rechaza. Antes tragaba todo en silencio y una venta que no
// subía no se veía en el otro teléfono sin que nadie lo supiera: así se
// perdió la de $66 de Cliente 101.
function _fbGuardarVenta(venta) {
    return (async () => {
        await _fbEnsureConfig();
        const url = _fbRtdbUrl();
        if (!url) return false;
        const r = await fetch(`${url}/ventas/${venta.id}.json${await _fbAuthQS()}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(_ventaParaFirebase(venta))
        });
        return r.ok;
    })().catch(() => false);
}

// Anula una venta. En Firebase NO se toca nada: el nodo es inmutable
// (.write "!data.exists()"), porque sin autenticación cualquier permiso que
// se le diera al admin lo tendría también un desconocido — y con él podría
// borrar el historial o marcarlo entero como anulado, que a efectos del panel
// es lo mismo. La anulación se guarda aquí, en el dispositivo del admin.
const VENTAS_ANULADAS_KEY = 'tm_ventas_anuladas';

function ventasAnuladas() {
    try {
        const v = JSON.parse(localStorage.getItem(VENTAS_ANULADAS_KEY) || '[]');
        return Array.isArray(v) ? v.map(String) : [];
    } catch(e) { return []; }
}

function _fbEliminarVenta(id) {
    try {
        const lista = ventasAnuladas();
        if (lista.indexOf(String(id)) === -1) lista.push(String(id));
        localStorage.setItem(VENTAS_ANULADAS_KEY, JSON.stringify(lista.slice(-2000)));
    } catch(e) {}
}

// Ventas que no llegaron a Firebase. Una subida que falla —sin sesión, sin
// red, o la base la rechaza— se pierde en silencio si nadie la apunta: la
// venta queda en este teléfono y en el otro no aparece nunca. La lista vive
// en localStorage, junto a la venta: al subir con éxito se quita. El PUT es
// al mismo id, así que reintentar no duplica.
const TM_VENTAS_PENDIENTES_KEY = 'tm_ventas_pendientes';

function tmVentasPendientes() {
    try {
        const v = JSON.parse(localStorage.getItem(TM_VENTAS_PENDIENTES_KEY) || '[]');
        return Array.isArray(v) ? v.map(String) : [];
    } catch(e) { return []; }
}
function tmVentaMarcarPendiente(id) {
    try {
        const lista = tmVentasPendientes();
        if (lista.indexOf(String(id)) === -1) lista.push(String(id));
        localStorage.setItem(TM_VENTAS_PENDIENTES_KEY, JSON.stringify(lista.slice(-200)));
    } catch(e) {}
    // El aviso se repinta solo: la marca cae segundos después de registrar,
    // cuando Ventas ya se pintó. Sin esto el aviso no saldría hasta el
    // próximo render.
    try { if (typeof window !== 'undefined' && typeof window.tmVentasPintarPendientes === 'function') window.tmVentasPintarPendientes(); } catch(e) {}
}
function tmVentaQuitarPendiente(id) {
    try {
        const lista = tmVentasPendientes().filter(x => x !== String(id));
        localStorage.setItem(TM_VENTAS_PENDIENTES_KEY, JSON.stringify(lista));
    } catch(e) {}
    try { if (typeof window !== 'undefined' && typeof window.tmVentasPintarPendientes === 'function') window.tmVentasPintarPendientes(); } catch(e) {}
}
function tmVentaEsPendiente(id) {
    return tmVentasPendientes().indexOf(String(id)) !== -1;
}

// Sube venta + cliente y apunta la venta como pendiente si algo falla. Si no
// hay nada que subir del cliente (sin nombre ni teléfono), eso no cuenta
// como fallo: _fbGuardarCliente devuelve false también en ese caso.
function tmVentaSincronizar(venta) {
    const hayCliente = String(venta && venta.cliente || '').trim() || String(venta && venta.telefono || '').trim();
    return Promise.all([
        _fbGuardarVenta(venta),
        hayCliente ? _fbGuardarCliente(venta) : Promise.resolve(true)
    ]).then(res => {
        if (res[0] && res[1]) { tmVentaQuitarPendiente(venta.id); return true; }
        tmVentaMarcarPendiente(venta.id);
        return false;
    }).catch(() => { tmVentaMarcarPendiente(venta.id); return false; });
}


// Nota: aquí vivía _fbMigrarVentasRaiz, que movía ventas guardadas por error en
// la raíz de Firebase (0,1,2…) a /ventas/{id}. Se eliminó porque ya no podía
// funcionar: la raíz tiene ".read": false en firebase-rules.json, así que su
// sondeo a /0.json devolvía 401 y la migración cortaba ahí siempre. Lo único
// que quedaba era una petición fallida y un error rojo en la consola de cada
// visitante.

// Carga ventas desde Firebase y hace merge con localStorage (en background al iniciar)
// OPT 3G: silencioso — si Firebase no responde (común en 3G cubano), no spamear la consola.
let _fbSyncVentasEnCurso = false;


function cargarVentas() {
    try {
        const v = tmParseArray(localStorage.getItem('registroVentas'));
        if (!Array.isArray(v)) return [];
        const esPrueba = n => { const s = String(n || '').trim().toLowerCase(); return s.length <= 1 || ['a','b','test','prueba','producto a','producto b'].includes(s); };
        return v.filter(x => x && !esPrueba(x.producto));
    } catch(e) {
        localStorage.removeItem('registroVentas');
        return [];
    }
}

function guardarVenta(venta) {
    const ventas = cargarVentas();
    ventas.unshift(venta);
    localStorage.setItem('registroVentas', JSON.stringify(ventas.slice(0, 500)));
    // Persistir en Firebase (no bloquea la UI). Si la subida falla, la
    // venta queda marcada como pendiente y el panel avisa (ver
    // tmVentasPintarPendientes en admin.html).
    tmVentaSincronizar(venta);
}

// Edición: reemplaza la venta con el mismo id en vez de añadir una nueva.
// Sin esto, editar crearía una segunda venta y el seguimiento contaría dos.
function guardarVentaEditada(venta) {
    const ventas = cargarVentas();
    const i = ventas.findIndex(x => x && String(x.id) === String(venta.id));
    if (i >= 0) ventas[i] = venta; else ventas.unshift(venta);
    localStorage.setItem('registroVentas', JSON.stringify(ventas.slice(0, 500)));
    // El PUT a /ventas/<mismo-id> sobrescribe la fila: en el otro teléfono
    // la fusión por id trae la venta editada, no una copia.
    tmVentaSincronizar(venta);
}


// Canales que puede llevar una venta. Los cinco primeros son los mismos que
// cuenta /analytics/fuentes, para poder cruzar visitas con ventas del mismo
// canal; 'conocido' es el que no viene de publicar nada y que, en una tienda
// de barrio, suele ser el que más vende.
const VENTA_ORIGENES = ['whatsapp', 'whatsapp-estado', 'facebook', 'instagram', 'revolico', 'conocido'];


// Registra un pedido con uno o varios productos como UNA sola venta (un vale).
// `cliente` es opcional: {nombre, tel}. Se guarda SOLO en localStorage — ver
// más abajo, en el bloque que sube el pedido a Firebase.
/* `opts.stockYaDescontado`: la venta viene de una reserva. Al mandar el vale
   la unidad ya salió del stock —ese es el sentido de reservar— así que
   restarla otra vez aquí la contaría dos veces y el catálogo diría que quedan
   menos de las que hay. Cualquier otra venta sigue descontando como siempre. */
function registrarVentaPedido(items, cliente, opts) {
    items = (items || []).filter(it => it && it.productoId);
    if (!items.length) { mostrarNotificacion('⚠️ Agrega al menos un producto', 'error'); return; }
    const detalle = items.map(it => {
        const p = productos.find(x => x.id === it.productoId) || {};
        const cant = it.cantidad || 1;
        const precio = (it.precio != null ? it.precio : p.precioActual) || 0;
        const comision = (it.comision != null ? it.comision : p.comision) || 0;
        return {
            producto: it.producto || p.nombre || 'Producto',
            productoId: it.productoId,
            cantidad: cant,
            precio: precio,
            comision: comision,
            comisionMoneda: it.comisionMoneda || p.comisionMoneda || 'USD',
            moneda: (it.moneda === 'MN' || p.moneda === 'MN') ? 'MN' : 'USD',
            total: precio * cant,
            ganancia: comision * cant
        };
    });
    // Dos totales, no uno. Un producto con precio fijo en MN no es plata
    // convertible a la del resto: sumarlo al total en USD daba un número que
    // no es dinero de ninguna de las dos monedas. `total` sigue siendo la
    // parte en USD —es lo que leen todos los informes de siempre— y las
    // ventas antiguas, todas anteriores a que existiera moneda:'MN', siguen
    // valiendo tal cual.
    const total = detalle.reduce((s, d) => s + (d.moneda === 'MN' ? 0 : d.total), 0);
    const totalMN = detalle.reduce((s, d) => s + (d.moneda === 'MN' ? d.total : 0), 0);
    // La comisión se parte igual que el total, y por su PROPIA moneda: un
    // producto en USD puede dejar la comisión en pesos y al revés, por eso mira
    // comisionMoneda y no d.moneda. Antes las sumaba juntas y una venta con 300
    // MN de comisión quedaba anotada como si dejara 300 dólares.
    const ganancia = detalle.reduce((s, d) => s + (d.comisionMoneda === 'MN' ? 0 : d.ganancia), 0);
    const gananciaMN = detalle.reduce((s, d) => s + (d.comisionMoneda === 'MN' ? d.ganancia : 0), 0);
    // Edición: mismo id y misma fecha que la venta original. Si el id
    // cambiara, la venta aparecería duplicada al fusionar por id en el otro
    // teléfono y el seguimiento (3/30/90 días desde la compra) se reiniciaría.
    const editando = opts && opts.editarId != null;
    const unidades = detalle.reduce((s, d) => s + d.cantidad, 0);
    const venta = {
        id: editando ? opts.editarId : Date.now(),
        fecha: (opts && opts.fecha) || new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        items: detalle,
        producto: detalle.length === 1 ? detalle[0].producto : `${detalle[0].producto} +${detalle.length - 1} más`,
        productoId: detalle[0].productoId,
        cantidad: unidades,
        precio: detalle.length === 1 ? detalle[0].precio : (total + totalMN),
        // Resumen de la venta: para una sola línea es su comisión (y
        // comisionMoneda dice de qué moneda); para varias, la parte en USD,
        // igual que `total`. Sumar las dos monedas aquí sería volver al número
        // que no es plata de ninguna.
        comision: detalle.length === 1 ? detalle[0].comision : ganancia,
        comisionMoneda: detalle[0].comisionMoneda,
        total: total,
        totalMN: totalMN,
        ganancia: ganancia,
        gananciaMN: gananciaMN
    };
    // De dónde salió esta venta. Un toque opcional en el formulario, no un
    // campo que haya que rellenar: la mitad de las ventas se anotan con prisa
    // y un desplegable obligatorio acabaría con todas marcadas como lo primero
    // de la lista, que es peor que no saberlo.
    //
    // Se queda en localStorage y NO viaja al pedido de Firebase: /pedidos/$id
    // es de lectura pública y por dónde vende la tienda es cuenta suya.
    const org = String((opts && opts.origen) || '').trim().toLowerCase();
    if (VENTA_ORIGENES.indexOf(org) !== -1) venta.origen = org;
    // El grupo de Facebook, solo con el canal Facebook y con el mismo filtro
    // que la marca ?g= de los enlaces (tmGrupoCodigo): es su código, no su
    // nombre, así que no dice nada del grupo a quien lo lea.
    const grp = String((opts && opts.grupo) || '').trim();
    if (venta.origen === 'facebook' && /^[a-z0-9]{4,8}$/.test(grp)) venta.grupo = grp;

    // Tarjeta de cliente (js/tarjeta-cliente.js, solo en el panel): el código
    // y el descuento en MN que salen de la comisión del gestor. Quien comprueba
    // que la tarjeta existe y le quedan usos es ese módulo, antes de llamar aquí.
    const tj = opts && opts.tarjeta;
    if (tj && /^TM[0-9A-Z]{6}$/.test(String(tj.codigo || '')) && Number(tj.mn) > 0) {
        venta.tarjeta = String(tj.codigo);
        venta.descTarjetaMN = Number(tj.mn);
    }
    // Al editar, la tarjeta NO se vuelve a aplicar: la venta original ya la
    // usó (o no la usó) y su código y descuento quedan tal cual estaban.
    else if (editando && opts.tarjetaOriginal && /^TM[0-9A-Z]{6}$/.test(String(opts.tarjetaOriginal.codigo || '')) && Number(opts.tarjetaOriginal.mn) > 0) {
        venta.tarjeta = String(opts.tarjetaOriginal.codigo);
        venta.descTarjetaMN = Number(opts.tarjetaOriginal.mn);
    }

    // Enlace con el vale: la venta que nace de una reserva guarda su id, para
    // que al editarla el historial de vales sepa qué registro actualizar
    // (tmValeHistSincronizarVenta, en admin.html). No es dato del cliente:
    // viaja a /ventas como el canal o el grupo, y la regla lo admite porque
    // .validate solo exige los campos de siempre.
    if (opts && opts.reservaId) venta.reserva = String(opts.reservaId);

    // Nombre y teléfono del cliente. El tab Clientes ya los leía (v.cliente /
    // v.telefono) y salía vacío porque nadie los escribía nunca.
    //
    // Se quedan en ESTE aparato: ni a /pedidos (público) ni a /ventas (privado
    // pero Firebase al fin y al cabo) — ver _ventaParaFirebase. La consecuencia
    // es real y es la buscada: el seguimiento post-venta de una venta anotada
    // en el teléfono se hace desde ese teléfono, porque el nombre está ahí.
    if (cliente) {
        const nom = String(cliente.nombre || '').trim();
        const tel = String(cliente.tel || '').replace(/\D/g, '');
        if (nom) venta.cliente = nom;
        if (tel.length >= 6) venta.telefono = tel;
    }
    if (editando) guardarVentaEditada(venta); else guardarVenta(venta);
    // Un producto digital no tiene almacén: el código se compra al venderlo.
    // Descontarle stock lo acabaría marcando «agotado» a las 99 ventas.
    if (!(opts && opts.stockYaDescontado)) detalle.forEach(d => {
        const pd = productos.find(x => x.id === d.productoId);
        if (pd && pd.digital) return;
        ajustarStock(d.productoId, -(d.cantidad), true);
    });
    mostrarNotificacion(editando ? `✅ Venta actualizada: ${detalle.length} producto${detalle.length > 1 ? 's' : ''}` : `✅ Venta registrada: ${detalle.length} producto${detalle.length > 1 ? 's' : ''}`);

    // Guardar también como pedido en Firebase para seguimiento del cliente (multi-item).
    //
    // OJO: el payload se arma campo a campo A PROPÓSITO — nunca con el objeto
    // `venta` entero. /pedidos/$id tiene ".read": true y aquí no hay
    // autenticación, así que cada pedido lo puede leer cualquiera: mandar
    // venta.cliente o venta.telefono sería publicar el nombre y el número de
    // la persona. Esos dos se quedan en localStorage.
    //
    // La CLAVE del pedido es aleatoria (tmIdPedido, en tm-config.src.js): antes
    // era venta.id, un Date.now() enumerable. venta.id NO cambia: es el
    // timestamp de la venta y lo usan los seguimientos, tmVentaTs y el panel.
    (async () => {
        try {
            const base = (typeof _fbRtdbUrl === 'function') ? _fbRtdbUrl() : null;
            if (!base) return;
            const pedidoId = tmIdPedido();
            await fetch(base + '/pedidos/' + pedidoId + '.json', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: pedidoId,
                    fecha: venta.fecha,
                    items: detalle.map(d => ({ id: d.productoId, nombre: d.producto, cantidad: d.cantidad, precio: d.precio, moneda: d.moneda })),
                    total: total,
                    totalMN: totalMN,
                    estado: 'confirmado',
                    clienteTs: Date.now(),
                    actualizado: Date.now()
                })
            });
        } catch(e) {}
    })();

    // Seguimiento post-venta: dejar apuntada la FECHA de la venta para que el
    // cron (scripts/send_notifications.py) pueda recordarte por push a cuántos
    // clientes toca escribirles hoy. Sin esto el seguimiento solo existía si al
    // dueño se le ocurría abrir Clientes → Seguimiento, que es justo lo que no
    // pasa: los hitos se calculaban bien y no avisaban de nada.
    //
    // Lo ÚNICO que sube es el timestamp. Ni nombre ni teléfono: la regla de
    // /seguimientos tiene "$otro": {".validate": false}, así que cualquier otro
    // campo lo rechaza la base — el dato personal no puede acabar ahí ni por
    // descuido. A quién escribirle lo resuelve el panel con su localStorage.
    if (venta.telefono && typeof TMAuth !== 'undefined' && TMAuth.fetchPrivado) {
        TMAuth.fetchPrivado('/seguimientos/' + venta.id + '.json', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ts: venta.id })
        }).catch(() => {});
    }
    return venta;
}

// Compat: registrar una venta de un solo producto
function registrarVenta(productoId, cantidad) {
    const p = productos.find(p => p.id === productoId);
    if (!p) return;
    registrarVentaPedido([{ productoId: p.id, producto: p.nombre, cantidad: cantidad || 1, precio: p.precioActual, comision: p.comision || 0, comisionMoneda: p.comisionMoneda || 'USD' }]);
}


// Página actual del historial de ventas
let _ventasPagina = 0;
const _VENTAS_POR_PAGINA = 20;


// Carrito del pedido (varios productos en una sola venta)
let _ventaCarrito = [];


// ── Grupos de Facebook con selección de productos ────


function renderizarGruposFB(grupos) {
    const cont = document.getElementById('listaGruposFB');
    if (!cont) return;

    cont.innerHTML = '';

    if (grupos.length === 0) {
        const empty = document.createElement('p');
        empty.style.cssText = 'font-size:13px;color:var(--text-muted);text-align:center;padding:10px;';
        empty.textContent = 'No hay grupos configurados aún.';
        cont.appendChild(empty);
        return;
    }

    grupos.forEach((g, i) => {
        const card = document.createElement('div');
        card.id = `grupoFB_${i}`;
        card.style.cssText = 'background:var(--card-bg,#fff);border:1.5px solid var(--border-color);border-radius:12px;padding:14px;position:relative;';

        // Botón eliminar
        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.style.cssText = 'position:absolute;top:10px;right:10px;background:none;border:none;cursor:pointer;font-size:18px;color:#e74c3c;';
        btnDel.textContent = '✕';
        btnDel.addEventListener('click', () => eliminarGrupoFB(i));
        card.appendChild(btnDel);

        // Campo nombre
        const labelNombre = document.createElement('label');
        labelNombre.style.cssText = 'font-size:12px;font-weight:600;display:block;margin-bottom:4px;';
        labelNombre.textContent = 'Nombre del grupo:';
        const inputNombre = document.createElement('input');
        inputNombre.type = 'text';
        inputNombre.value = g.nombre || '';
        inputNombre.placeholder = 'Ej: Tecnología Cuba, Ofertas Habana…';
        inputNombre.style.cssText = 'width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border-color);font-size:13px;box-sizing:border-box;margin-bottom:10px;';
        inputNombre.addEventListener('input', () => actualizarGrupoFB(i, 'nombre', inputNombre.value));
        const wrapNombre = document.createElement('div');
        wrapNombre.style.marginBottom = '8px';
        wrapNombre.appendChild(labelNombre);
        wrapNombre.appendChild(inputNombre);
        card.appendChild(wrapNombre);

        // Campo URL
        const labelUrl = document.createElement('label');
        labelUrl.style.cssText = 'font-size:12px;font-weight:600;display:block;margin-bottom:4px;';
        labelUrl.textContent = 'URL del Grupo:';
        const inputUrl = document.createElement('input');
        inputUrl.type = 'text';
        inputUrl.value = g.url || '';
        inputUrl.placeholder = 'https://www.facebook.com/groups/...';
        inputUrl.style.cssText = 'width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border-color);font-size:13px;box-sizing:border-box;';
        inputUrl.addEventListener('input', () => actualizarGrupoFB(i, 'url', inputUrl.value));
        const wrapUrl = document.createElement('div');
        wrapUrl.style.marginBottom = '12px';
        wrapUrl.appendChild(labelUrl);
        wrapUrl.appendChild(inputUrl);
        card.appendChild(wrapUrl);

        // Lista de productos con checkboxes
        const labelProds = document.createElement('label');
        labelProds.style.cssText = 'font-size:12px;font-weight:600;display:block;margin-bottom:6px;';
        labelProds.textContent = 'Productos a publicar en este grupo:';
        card.appendChild(labelProds);

        const listProds = document.createElement('div');
        listProds.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:12px;';

        if (productos.length === 0) {
            const noP = document.createElement('p');
            noP.style.cssText = 'font-size:12px;color:var(--text-muted);';
            noP.textContent = 'No hay productos cargados aún.';
            listProds.appendChild(noP);
        } else {
            const productosOrdenados = [...productos].sort((a, b) => {
                const aAgo = !a.stock || a.stock <= 0;
                const bAgo = !b.stock || b.stock <= 0;
                return aAgo - bAgo;
            });
            productosOrdenados.forEach(p => {
                const agotado = !p.stock || p.stock <= 0;
                const row = document.createElement('label');
                row.style.cssText = `display:flex;align-items:center;gap:8px;font-size:13px;
                    cursor:${agotado ? 'not-allowed' : 'pointer'};
                    opacity:${agotado ? '0.38' : '1'};`;
                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = !agotado && (g.productos || []).includes(p.id);
                chk.disabled = agotado;
                chk.style.cssText = 'width:16px;height:16px;accent-color:var(--primary);flex-shrink:0;';
                if (!agotado) chk.addEventListener('change', () => toggleProductoEnGrupo(i, p.id, chk.checked));
                const img = document.createElement('img');
                img.src = p.imagen || '';
                img.style.cssText = 'width:28px;height:28px;border-radius:6px;object-fit:cover;flex-shrink:0;';
                img.onerror = () => { img.style.display = 'none'; };
                const nombre = document.createElement('span');
                nombre.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
                nombre.textContent = p.nombre;
                const right = document.createElement('span');
                right.style.cssText = 'margin-left:auto;font-size:11px;font-weight:600;flex-shrink:0;white-space:nowrap;';
                if (agotado) {
                    right.style.color = '#e74c3c';
                    right.textContent = '🚫 Agotado';
                } else {
                    right.style.color = 'var(--primary)';
                    right.textContent = `$${p.precioActual}`;
                }
                row.appendChild(chk);
                row.appendChild(img);
                row.appendChild(nombre);
                row.appendChild(right);
                listProds.appendChild(row);
            });
        }
        card.appendChild(listProds);

        // Reglas del grupo (máximo al día, si admite enlaces) y lo que trae.
        // Lo pinta revolico_integration.js, que solo carga en el panel.
        if (typeof window.tmGrupoExtras === 'function') {
            try { window.tmGrupoExtras(card, g, i); } catch (e) {}
        }

        // Botón publicar en este grupo
        const btnPublicar = document.createElement('button');
        btnPublicar.type = 'button';
        btnPublicar.style.cssText = 'width:100%;padding:10px;background:#4267B2;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;';
        btnPublicar.textContent = '📢 Publicar productos en este grupo';
        btnPublicar.addEventListener('click', () => publicarEnGrupoFB(i));
        card.appendChild(btnPublicar);

        cont.appendChild(card);
    });
}

function agregarGrupoFB() {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    grupos.push({ url: '', productos: productos.map(p => p.id) }); // Por defecto todos seleccionados
    localStorage.setItem('gruposFB', JSON.stringify(grupos));
    renderizarGruposFB(grupos);
}

function eliminarGrupoFB(i) {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    grupos.splice(i, 1);
    localStorage.setItem('gruposFB', JSON.stringify(grupos));
    renderizarGruposFB(grupos);
}

function actualizarGrupoFB(i, campo, valor) {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    if (grupos[i]) grupos[i][campo] = valor;
    localStorage.setItem('gruposFB', JSON.stringify(grupos));
}

function toggleProductoEnGrupo(iGrupo, idProducto, checked) {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    if (!grupos[iGrupo]) return;
    if (!grupos[iGrupo].productos) grupos[iGrupo].productos = [];
    if (checked) {
        if (!grupos[iGrupo].productos.includes(idProducto))
            grupos[iGrupo].productos.push(idProducto);
    } else {
        grupos[iGrupo].productos = grupos[iGrupo].productos.filter(id => id !== idProducto);
    }
    localStorage.setItem('gruposFB', JSON.stringify(grupos));
}

async function guardarGruposFB() {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    const validos = grupos.filter(g => g.url && g.url.includes('facebook.com'));

    localStorage.setItem('gruposFB', JSON.stringify(validos));

    const data = { grupos: validos };   // sin marca de tiempo: ver sincronizarTodoConGitHub

    const user  = localStorage.getItem('githubUser');
    const repo  = localStorage.getItem('githubRepo');
    const token = localStorage.getItem('githubToken');

    if (!user || !repo || !token) {
        mostrarNotificacion(`✅ ${validos.length} grupos guardados localmente. Configura GitHub para persistirlos en la nube.`, 'info');
        return;
    }

    try {
        mostrarNotificacion('☁️ Guardando grupos en GitHub…', 'info');
        await subirArchivoAGitHub(user, repo, token, 'grupos_facebook_config.json', data);
        mostrarNotificacion(`✅ ${validos.length} grupos guardados en GitHub — persistirán aunque borres el navegador.`, 'success');
    } catch(e) {
        mostrarNotificacion('⚠️ Grupos guardados localmente. Error al subir a GitHub: ' + e.message, 'warning');
    }
}


// switchTab hooks are now inside the switchTab function directly


// ═══════════════════════════════════════════════════════
//  CONFIG PERSISTENTE — Grupos FB + Revolico por categoría
// ═══════════════════════════════════════════════════════

// Categorías disponibles en Revolico
const REVOLICO_CATS = [
    "Computación > Accesorios",
    "Computación > Computadoras",
    "Computación > Impresoras y Tintas",
    "Computación > Redes y Conectividad",
    "Computación > Software",
    "Electrónica > Audio y Video",
    "Electrónica > Celulares y Tablets",
    "Electrónica > Electrónica en General",
    "Electrónica > Fotografía",
    "Electrónica > Juegos y Consolas",
    "Electrónica > TV y Monitores",
    "Hogar y Jardín > Electrodomésticos",
    "Hogar y Jardín > Energía Solar",
    "Hogar y Jardín > Herramientas",
    "Hogar y Jardín > Muebles",
    "Vehículos > Accesorios",
    "Otros > General",
];

// ── Revolico Config ──────────────────────────────────


// ── Grupos FB persistentes (carga al abrir pestaña) ──

function cargarGruposFB() {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    renderizarGruposFB(grupos);
}

// ── Patch guardarGruposFB para también actualizar localStorage limpio ──
const _origGuardarGrupos = guardarGruposFB;
guardarGruposFB = function() {
    const grupos = tmParseArray(localStorage.getItem('gruposFB'));
    const validos = grupos.filter(g => g.url && g.url.includes('facebook.com'));
    mostrarNotificacion(`✅ ${validos.length} grupos guardados. Haz clic en ACTUALIZAR TIENDA para que sean permanentes.`);
    // FIX BUG #4: llamar al original para que descargue el JSON
    if (typeof _origGuardarGrupos === 'function') {
        try { _origGuardarGrupos(); } catch(e) { console.warn('Error en _origGuardarGrupos:', e); }
    }
};


// ═══════════════════════════════════════════════════════
//  OFERTA DEL DÍA
// ═══════════════════════════════════════════════════════
function poblarSelectOfertaDia() {
    // Si los productos todavía no cargaron, reintentar cada segundo hasta que estén
    if (!productos || !productos.length) {
        setTimeout(poblarSelectOfertaDia, 1000);
        return;
    }
    ['ofertaDiaSelect2'].forEach(selId => {
        const sel = document.getElementById(selId);
        if (!sel) return;
        const current = sel.value;
        sel.innerHTML = '<option value="">— Sin oferta del día activa —</option>';
        productos.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.nombre + ' — $' + (parseFloat(p.precioActual) || 0).toFixed(2);
            sel.appendChild(opt);
        });
        const saved = localStorage.getItem('ofertaDiaId');
        if (saved) sel.value = saved;
        else if (current) sel.value = current;
    });
    // Also sync the countdown product selector so user doesn't have to pick twice
    actualizarCountdownProductSelect();
    const ofId = localStorage.getItem('ofertaDiaId');
    const cdSel = document.getElementById('countdownProductSelect');
    if (ofId && cdSel && !cdSel.value) cdSel.value = ofId;
    actualizarStatusOfertaDia();
}

function actualizarStatusOfertaDia() {
    const savedId = localStorage.getItem('ofertaDiaId');
    const texto = localStorage.getItem('ofertaDiaTexto') || '🔥 OFERTA DEL DÍA';
    ['ofertaDiaStatus2'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (savedId) {
            const p = productos.find(x => String(x.id) === String(savedId));
            el.innerHTML = p ? '✅ Activa: <strong>' + escapeHtml(p.nombre) + '</strong> — Badge: "' + escapeHtml(texto) + '"' : '⚠️ Producto no encontrado';
        } else {
            el.textContent = 'Sin oferta activa.';
        }
    });
}


function guardarOfertaDia2() {
    const sel = document.getElementById('ofertaDiaSelect2');
    const textoEl = document.getElementById('ofertaDiaTexto2');
    _guardarOfertaDiaDesde(sel, textoEl);
}
var guardarOfertaDia = guardarOfertaDia2;
async function _enviarPushOfertaActivada(ofId, ofTxt) {
    try {
        const fbCfgRaw = localStorage.getItem('firebaseConfig');
        if (!fbCfgRaw) return;
        const fbCfg = JSON.parse(fbCfgRaw);
        const rtdbUrl = fbCfg.databaseURL || ('https://' + fbCfg.projectId + '-default-rtdb.firebaseio.com');
        const prod = (typeof productos !== 'undefined' ? productos : []).find(p => String(p.id) === String(ofId));
        const prodNombre = prod ? prod.nombre : 'Oferta del Día';
        const reqId = 'req_oferta_' + Date.now();
        const putRes = await fetch(rtdbUrl + '/admin_push_requests/' + reqId + '.json' + (await _fbAuthQS()), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: '🔥 ' + ofTxt, body: '¡' + prodNombre + ' con oferta especial! Solo por tiempo limitado.', url: '/?oferta=1', ts: Date.now() })
        });
        if (!putRes.ok) return;
        const ghUser  = localStorage.getItem('githubUser');
        const ghRepo  = localStorage.getItem('githubRepo') || 'Tiendamax';
        const ghToken = localStorage.getItem('githubToken');
        if (ghUser && ghToken) {
            fetch('https://api.github.com/repos/' + ghUser + '/' + ghRepo + '/actions/workflows/flush-push-queue.yml/dispatches', {
                method: 'POST',
                headers: { 'Authorization': 'token ' + ghToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ref: 'main' })
            }).catch(() => {});
        }
        mostrarNotificacion('📲 Push de oferta enviado a suscriptores', 'success');
    } catch(e) { console.warn('[_enviarPushOfertaActivada]', e); }
}

function _guardarOfertaDiaDesde(sel, textoEl) {
    if (!sel || !sel.value) { mostrarNotificacion('⚠️ Selecciona un producto', 'error'); return; }
    const texto = textoEl ? (textoEl.value.trim() || '🔥 OFERTA DEL DÍA') : '🔥 OFERTA DEL DÍA';
    const _ofId  = sel.value;
    const _ofTxt = texto;
    localStorage.setItem('ofertaDiaId', _ofId);
    localStorage.setItem('ofertaDiaTexto', _ofTxt);
    verificarOfertasYMostrarBanner();
    actualizarStatusOfertaDia();
    renderizarProductos();
    renderizarMasVendidos();
    mostrarNotificacion('🏷️ Oferta del Día activada');
    // Subir a GitHub para que TODOS los clientes la vean
    (async () => {
        const _u = localStorage.getItem('githubUser');
        const _r = localStorage.getItem('githubRepo');
        const _t = localStorage.getItem('githubToken');
        if (!_u || !_r || !_t) {
            mostrarNotificacion('⚠️ Configura GitHub en Config para que la vean todos', 'error');
            return;
        }
        try {
            const existing = await _leerConfigActual();
            existing.ofertaDiaId = _ofId;
            existing.ofertaDiaTexto = _ofTxt;
            existing.ofertaDiaActualizado = new Date().toISOString();
            await subirArchivoAGitHub(_u, _r, _t, 'config.json', existing);
            mostrarNotificacion('☁️ Oferta subida a GitHub — todos la verán', 'success');
            _enviarPushOfertaActivada(_ofId, _ofTxt);
        } catch(e) {
            mostrarNotificacion('⚠️ Error al sincronizar con GitHub: ' + e.message, 'error');
        }
    })();
}
function desactivarOfertaDia() {
    localStorage.removeItem('ofertaDiaId');
    localStorage.removeItem('ofertaDiaTexto');
    verificarOfertasYMostrarBanner();
    poblarSelectOfertaDia();
    renderizarProductos();
    renderizarMasVendidos();
    mostrarNotificacion('❌ Oferta del Día desactivada');
    // Borrar en GitHub
    (async () => {
        const _u = localStorage.getItem('githubUser');
        const _r = localStorage.getItem('githubRepo');
        const _t = localStorage.getItem('githubToken');
        if (!_u || !_r || !_t) {
            mostrarNotificacion('⚠️ Configura GitHub en Config para sincronizar', 'error');
            return;
        }
        try {
            const existing = await _leerConfigActual();
            delete existing.ofertaDiaId;
            delete existing.ofertaDiaTexto;
            existing.ofertaDiaActualizado = new Date().toISOString();
            await subirArchivoAGitHub(_u, _r, _t, 'config.json', existing);
            mostrarNotificacion('☁️ Oferta eliminada en GitHub — ya nadie la verá', 'success');
        } catch(e) {
            mostrarNotificacion('⚠️ Error al sincronizar con GitHub: ' + e.message, 'error');
        }
    })();
}

// Lee el config.json ACTUAL del sitio en vivo (sin adivinar rama main/master).
// Lanza error si no se puede leer, para NUNCA subir un config vacío que borre
// la tasa o la config de Firebase.
async function _leerConfigActual() {
    const res = await fetch('config.json?_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudo leer config.json actual (HTTP ' + res.status + ')');
    const cfg = await res.json();
    if (!cfg || typeof cfg !== 'object') throw new Error('config.json inválido');
    return cfg;
}
function getOfertaDiaId() {
    return localStorage.getItem('ofertaDiaId') || null;
}


// ── Meta real en las tarjetas: reseñas (resenas-cache.json) + vistas (Firebase) ──
window._tmRatingMap = window._tmRatingMap || null;   // { id: {avg, count} }
window._tmViewsMap  = window._tmViewsMap  || null;   // { id: count }
let _tmMetaCargando = false;

function _tmMetaCard(id) {
    const sid = String(id);
    let h = '';
    const r = window._tmRatingMap && window._tmRatingMap[sid];
    if (r && r.count > 0) {
        h += '<span class="pv2-rating">★ ' + r.avg.toFixed(1) + ' <i>(' + r.count + ')</i></span>';
    }
    const v = window._tmViewsMap && window._tmViewsMap[sid];
    if (typeof v === 'number' && v >= 15) {
        h += '<span class="pv2-views">👁️ ' + v.toLocaleString('es') + '</span>';
    }
    return h;
}

function _tmAplicarMetaCards() {
    document.querySelectorAll('#productosGrid .pcard-v2[data-product-id]').forEach(function(c) {
        const m = c.querySelector('.pv2-meta');
        if (m) m.innerHTML = _tmMetaCard(c.dataset.productId);
    });
}

async function _tmCargarMetaCatalogo() {
    // Si ya están los mapas, solo re-aplicar a las tarjetas actuales
    if (window._tmRatingMap && window._tmViewsMap) { _tmAplicarMetaCards(); return; }
    if (_tmMetaCargando) return;
    _tmMetaCargando = true;

    // Reseñas: cache estático (mismo origen, confiable en Cuba)
    if (!window._tmRatingMap) {
        try {
            const data = await tmResenasCache();
            if (data) {
                const pp = (data && data.por_producto) || {};
                const map = {};
                Object.keys(pp).forEach(function(id) {
                    const arr = Array.isArray(pp[id]) ? pp[id] : [];
                    if (arr.length) {
                        const suma = arr.reduce(function(s, x) { return s + (Number(x.estrellas) || 0); }, 0);
                        map[String(id)] = { avg: suma / arr.length, count: arr.length };
                    }
                });
                window._tmRatingMap = map;
            } else { window._tmRatingMap = {}; }
        } catch (e) { window._tmRatingMap = {}; }
    }

    // Vistas: una sola lectura de todo el nodo analytics/vistas
    if (!window._tmViewsMap) {
        try {
            const cfg = (typeof tmParseObject === 'function') ? tmParseObject(localStorage.getItem('firebaseConfig')) : JSON.parse(localStorage.getItem('firebaseConfig') || '{}');
            const base = cfg.databaseURL || (cfg.projectId ? 'https://' + cfg.projectId + '-default-rtdb.firebaseio.com' : null);
            if (base) {
                const r = await fetch(base + '/analytics/vistas.json');
                if (r.ok) {
                    const data = await r.json();
                    const map = {};
                    if (data && typeof data === 'object') {
                        Object.keys(data).forEach(function(id) {
                            const c = data[id] && data[id].count;
                            if (typeof c === 'number') map[String(id)] = c;
                        });
                    }
                    window._tmViewsMap = map;
                } else { window._tmViewsMap = {}; }
            } else { window._tmViewsMap = {}; }
        } catch (e) { window._tmViewsMap = {}; }
    }

    _tmMetaCargando = false;
    _tmAplicarMetaCards();
}

// ── Patch renderizarProductos to show agotado/oferta badges ──
/* Una búsqueda sin resultados no puede ser una pared vacía: quien busca ya
   quiere comprar. Se le ofrece preguntarle a Max, escribir por WhatsApp con
   lo que buscaba (también es demanda que el panel ve) o volver al catálogo. */
function tmSinResultadosHTML(q) {
    const t = escapeHtml(q);
    return '<div class="tm-sinres" style="grid-column:1/-1;text-align:center;padding:36px 18px 28px;">' +
        '<div style="font-size:18px;font-weight:700;color:#fff;margin-bottom:8px;">No encontré «' + t + '»</div>' +
        '<p style="color:#aaa;font-size:14px;line-height:1.5;margin:0 auto 18px;max-width:320px;">Puede que lo tengamos con otro nombre o que llegue pronto. Pregúntale a Max o escríbenos y lo buscamos.</p>' +
        '<div style="display:flex;flex-direction:column;gap:10px;max-width:300px;margin:0 auto;">' +
        '<button type="button" class="btn" onclick="tmSinResAccion(\'max\')" style="padding:13px;border-radius:12px;font-weight:700;">💬 Preguntarle a Max</button>' +
        '<button type="button" class="btn" onclick="tmSinResAccion(\'wa\')" style="padding:13px;border-radius:12px;font-weight:700;background:#25D366;color:#fff;border:0;">Escribir por WhatsApp</button>' +
        '<button type="button" class="btn" onclick="tmSinResAccion(\'todo\')" style="padding:13px;border-radius:12px;background:transparent;border:1px solid rgba(255,255,255,.18);color:#ddd;">Ver todo el catálogo</button>' +
        '</div></div>';
}
function tmSinResAccion(que) {
    const q = _heroSearchActivo || '';
    if (que === 'todo') {
        const i = document.getElementById('heroSearchInput'); if (i) i.value = '';
        aplicarBusquedaHero();
    } else if (que === 'wa') {
        const msg = encodeURIComponent('Hola, busco: ' + q + '. ¿Lo tienen o lo pueden conseguir?');
        window.open('https://wa.me/' + getNumeroWhatsApp() + '?text=' + msg, '_blank', 'noopener,noreferrer');
    } else if (typeof tmPreguntarAMax === 'function') {
        tmPreguntarAMax('tienen ' + q);
    }
}
function tmPreguntarAMax(txt) {
    const panel = document.getElementById('tmBotPanel');
    if (window._tmBotCerebroListo && window._tmBot) {
        try { window._tmBot.open(); } catch (e) {}
        try { window._tmBot.send(txt); } catch (e) {}
        return;
    }
    window._tmBotPendiente = txt;
    const b = document.getElementById('tmBotBubble');
    if (b && !(panel && panel.classList.contains('open'))) b.click();
}

if (typeof renderizarProductos === 'function') {
const _origRenderProductosFinal = renderizarProductos;
renderizarProductos = function() {
    const productosGrid = document.getElementById('productosGrid');
    if (!productosGrid) { _origRenderProductosFinal(); return; }

    // RESILIENCIA: si productos está vacío, intentar cargar de localStorage
    if (!Array.isArray(productos) || productos.length === 0) {
        try {
            const cached = tmParseArray(localStorage.getItem('productos'));
            if (Array.isArray(cached) && cached.length > 0) {
                productos = tmSoloVisibles(cached);
            }
        } catch(e) {}
    }

    // FIX: desconectar el observer de "load more" previo SIEMPRE al inicio de render,
    // para que no quede observando un botón que ya no existe (causaba state leak: al cambiar
    // de categoría después de hacer load-more, mostraba más productos de los debidos).
    if (window._tmLoadMoreObs) { try { window._tmLoadMoreObs.disconnect(); } catch(e){} window._tmLoadMoreObs = null; }

    // OPT 3G: caché memoizado del filtrado — si los inputs no cambiaron y el array
    // de productos es el mismo, reusar el resultado filtrado (evita re-calcular filter+sort)
    const ofertaId = getOfertaDiaId();
    const _cacheKey = categoriaSeleccionada + '|' + (subcategoriaSeleccionada||'') + '|' +
                      (_heroSearchActivo||'') + '|' + _heroPrecioMin + '|' + _heroPrecioMax + '|' +
                      _heroSoloConStock + '|' + _heroOrden + '|' + ofertaId + '|' +
                      (productos.length) + '|' + (productos[0] && productos[0].id);
    let productosFiltrados;
    if (window._tmFiltroCacheKey === _cacheKey && Array.isArray(window._tmFiltroCacheVal)) {
        productosFiltrados = window._tmFiltroCacheVal;
    } else {
        productosFiltrados = categoriaSeleccionada === 'Todas'
            ? productos
            : productos.filter(p => p.categoria === categoriaSeleccionada);

        if (categoriaSeleccionada !== 'Todas' && subcategoriaSeleccionada && subcategoriaSeleccionada !== 'Todas') {
            productosFiltrados = productosFiltrados.filter(p => p.subcategoria === subcategoriaSeleccionada);
        }
        if (_heroSearchActivo || _heroPrecioMin > 0 || _heroPrecioMax < Infinity) {
            const q = _heroSearchActivo;
            productosFiltrados = productosFiltrados.filter(p => {
                const matchQ = tmCoincideBusqueda(p, q);
                const precio = safeNum(p.precioActual);
                const matchP = precio >= _heroPrecioMin && precio <= _heroPrecioMax;
                return matchQ && matchP;
            });
        }
        if (_heroSoloConStock) productosFiltrados = productosFiltrados.filter(p => safeNum(p.stock) > 0);
        if (_heroOrden === 'precio_asc')  productosFiltrados.sort((a,b) => safeNum(a.precioActual) - safeNum(b.precioActual));
        else if (_heroOrden === 'precio_desc') productosFiltrados.sort((a,b) => safeNum(b.precioActual) - safeNum(a.precioActual));
        else if (_heroOrden === 'az')     productosFiltrados.sort((a,b) => (a.nombre||'').localeCompare(b.nombre||''));

        if (ofertaId) {
            productosFiltrados = productosFiltrados.sort((a, b) => {
                if (String(a.id) === String(ofertaId)) return -1;
                if (String(b.id) === String(ofertaId)) return 1;
                return 0;
            });
        }

        productosFiltrados = productosFiltrados.sort((a, b) => {
            const aAgotado = a.stock === 0 ? 1 : 0;
            const bAgotado = b.stock === 0 ? 1 : 0;
            return aAgotado - bAgotado;
        });
        // Buscando (y sin un orden elegido): lo nombrado primero, aunque esté
        // agotado — ver tmBusquedaEnNombre (tm-data).
        if (_heroSearchActivo && !_heroOrden && typeof tmOrdenBusqueda === 'function') {
            productosFiltrados = tmOrdenBusqueda(productosFiltrados, _heroSearchActivo);
        }

        window._tmFiltroCacheKey = _cacheKey;
        window._tmFiltroCacheVal = productosFiltrados.slice();
    }

    productosGrid.innerHTML = '';
    if (productosFiltrados.length === 0) {
        if (!Array.isArray(productos) || productos.length === 0) {
            const skeletonHTML = Array(8).fill(0).map(() =>
                '<div class="producto-card skeleton-card" style="background:#1a1a1a;border:1px solid rgba(255,255,255,0.05);border-radius:20px;overflow:hidden;animation:skeletonPulse 1.5s ease-in-out infinite;">' +
                '<div style="height:220px;background:linear-gradient(90deg,#222 0%,#2a2a2a 50%,#222 100%);background-size:200% 100%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '<div style="padding:20px;">' +
                '<div style="height:16px;background:#2a2a2a;border-radius:4px;margin-bottom:8px;width:80%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '<div style="height:12px;background:#222;border-radius:4px;margin-bottom:6px;width:100%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '<div style="height:12px;background:#222;border-radius:4px;margin-bottom:6px;width:90%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '<div style="height:20px;background:#2a2a2a;border-radius:4px;margin-top:12px;width:50%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '<div style="height:36px;background:#2a2a2a;border-radius:8px;margin-top:12px;width:100%;animation:tm-shimmer 1.5s ease-in-out infinite;"></div>' +
                '</div></div>'
            ).join('');
            productosGrid.innerHTML = skeletonHTML;
            return;
        }
        let mensaje;
        if (subcategoriaSeleccionada && subcategoriaSeleccionada !== 'Todas') {
            mensaje = 'No hay productos en esta subcategoría aún.';
        } else if (_heroSearchActivo) {
            mensaje = 'No hay productos que coincidan con tu búsqueda.';
        } else {
            mensaje = 'No hay productos en esta categoría aún.';
        }
        if (_heroSearchActivo && !(subcategoriaSeleccionada && subcategoriaSeleccionada !== 'Todas')) {
            productosGrid.innerHTML = tmSinResultadosHTML(_heroSearchActivo);
            return;
        }
        productosGrid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: #999; padding: 60px 20px; font-size:15px;">' + escapeHtml(mensaje) + '</p>';
        return;
    }

    // ── OPT 3G: Render progresivo real — primeros 8, resto por IO (append, no re-render) ──
    const _visibleCount = 8;
    const _tmBatchSize = 8;

    // Helper reutilizable: crea UNA card de producto
    // opts.lazy: true (default) = loading="lazy"; false = loading="eager" + fetchpriority="high"
    function _tmCrearCard(producto, opts) {
        var _lazy = opts && opts.lazy !== undefined ? opts.lazy : true;
        const esAgotado = producto.stock === 0;
        const esOfertaDia = String(producto.id) === String(ofertaId);
        const card = document.createElement('div');
        card.className = 'producto-card pcard-v2 tm-anim-card' + (esAgotado ? ' card-agotado' : '');
        // Clic en cualquier parte de la tarjeta: comodidad para el ratón y el
        // dedo, nada más. La tarjeta NO es un botón.
        //
        // Lo era: role="button" + tabIndex + aria-label sobre el contenedor. Y
        // dentro lleva el botón "Pedir", o sea un botón dentro de otro botón —
        // que no es válido y deja al de dentro fuera del alcance de un lector de
        // pantalla en modo formulario. Además el nombre accesible ("Ver detalle
        // de X") no contenía el texto visible de la tarjeta, así que quien usa
        // control por voz decía "pulsa <nombre del producto>" y no pasaba nada.
        //
        // Ahora lo que se enfoca y se anuncia es el título (abajo, un <button>
        // de verdad) y el botón "Pedir", cada uno con su nombre. Para el teclado
        // hay dos paradas claras en vez de una tarjeta entera opaca.
        card.onclick = () => abrirDetalleProducto(producto.id);
        card.dataset.productId = String(producto.id);
        const _id  = safeNum(producto.id);
        // `_nom` es el nombre COMPLETO escapado (alt="" y data-nombre, que
        // alimenta el mensaje de WhatsApp: ahí el emoji sí se conserva y
        // nunca va truncado, propuesta B).
        const _nom = escapeHtml(producto.nombre || '');
        // Propuesta B (la variante manda), aplicada AQUÍ porque este
        // _tmCrearCard es el que pinta las tarjetas reales: el render de
        // tm-product queda sobrescrito por este archivo. Con variante
        // clara: categoría/subcategoría pequeña, variante grande en
        // naranja y debajo qué es (2 líneas). Sin variante clara:
        // propuesta A, nombre en 3 líneas. El bloque va dentro del
        // <button> del título para seguir siendo enfocable/anunciable.
        const _varCard = (typeof _tmVarianteTarjeta === 'function')
            ? _tmVarianteTarjeta(producto) : null;
        // Nombre SIN truncar en JS (antes _tmTruncar2Lineas cortaba a
        // 56 caracteres y la tarjeta enseñaba «…»): 3 líneas en CSS y
        // letra menor según largo (nom-largo/nom-xl). Solo en nombres
        // larguísimos (>74) se deja fuera la cola SEO tras « | »; el
        // nombre completo sigue en alt, WhatsApp y la ficha.
        // Nombre CORTO y claro para la tarjeta (Yan 2026-12-23: los
        // largos se abrevian dando a entender qué es, en 2 líneas como
        // la referencia; el completo sigue en alt/WhatsApp/ficha).
        // Fuera la cola SEO tras « | » siempre y, si aún es largo,
        // paréntesis de apoyo y muletillas; marcas/modelos se quedan.
        const _nomCorto = function(t){
            var x = String(t || '').split(' | ')[0].replace(/Marca Registrada\s*/i,'').replace(/\s+/g,' ').trim();
            if (x.length > 40) x = x.replace(/\([^)]*\)/g,' ').replace(/\s+/g,' ').trim();
            var reps = [
                [/^Juego de Manillas/i,'Manillas'],
                [/^Interruptor de Transferencia Automática/i,'Transferencia Automática'],
                [/^Protector de Sobretensión y Corriente con Pantalla Digital/i,'Protector Sobretensión Digital'],
                [/^Par de Posapiés \/ Estriberas Abatibles de Aluminio para Moto/i,'Posapiés Abatibles de Aluminio'],
                [/^Aflojatodo y Disolvente de Óxido con Disulfuro de Molibdeno/i,'Aflojatodo Mannol'],
                [/^Disyuntor Termomagnético DC/i,'Disyuntor DC'],
                [/^Cargador Inteligente de Baterías/i,'Cargador Inteligente'],
                [/^Batería Recargable de Litio/i,'Batería de Litio'],
                [/^Filtro de Aceite Tipo Cartucho \/ Elemento/i,'Filtro de Aceite Cartucho'],
                [/^Aceite Semisintético para Moto/i,'Aceite Semisintético Moto'],
                [/^Aceite Sintético para Transmisión Automática/i,'Aceite Sintético Transmisión'],
                [/^Aceite Mineral para Transmisión/i,'Aceite Mineral Transmisión'],
                [/^Aceite Sintético para Moto/i,'Aceite Sintético Moto'],
                [/^Líquido de Frenos Sintético/i,'Líquido de Frenos'],
                [/^Limpiador de Inyectores Diésel/i,'Limpiador Inyectores Diésel'],
                [/^Desodorizante de Aire Acondicionado/i,'Desodorizante Aire Acond.'],
                [/^Aditivo Multifuncional para Gasolina/i,'Aditivo para Gasolina'],
                [/^Espuma Limpiadora de Tapicería/i,'Espuma Limpiadora'],
                [/^Sellador de Fugas de Aceite/i,'Sellador Fugas de Aceite'],
                [/^Gamuza Sintética/i,'Gamuza'],
                [/^Bielmeier FLUXMAX140 Máquina de Soldadura Multiproceso 3 en 1/i,'Soldadora Bielmeier FLUXMAX140 3 en 1'],
                [/\s+80 Ciclos de Carga/i,''],
                [/^Limpiador Inyectores Diésel Mannol Diesel Jet Cleaner/i,'Limpiador Inyectores Mannol'],
                [/^Limpiador de Inyectores Mannol Injector Cleaner/i,'Limpiador Inyectores Mannol'],
                [/^Cerradura Inteligente Biométrica con Huella y Teclado/i,'Cerradura Inteligente con Huella'],
                [/^Protector de Voltaje y Sobrecorriente/i,'Protector de Voltaje'],
                [/^Proteína Whey Protein 1UP Nutrition Coconut Ice Cream/i,'Proteína Whey 1UP Coconut'],
                [/^Sistema de Seguridad Zosi para el Hogar/i,'Sistema de Seguridad Zosi'],
                [/^Limpiador Interno de Motor Motor Force Engine Flush/i,'Limpiador Interno Motor Force'],
                [/\bMannol [A-Za-z][A-Za-z -]*? (\d{4})\b/i,'Mannol $1'],
                [/\bMannol (Air-Con Fresh|Oil Leak-Stop|Tire Cleaner|Brake Fluid|Chain Cleaner|Textile Foam|Octane Plus|Rust Dissolver)\b/i,'Mannol'],
                [/^Desodorizante Aire Acond\./i,'Desodorizante'],
                [/^Protector Sobretensión Digital Voltage/i,'Protector Sobretensión'],
                [/^(Aceite (?:Semi)?sintético) Moto 4T Fanfaro [A-Z]-4T\+/i,'$1 Fanfaro'],
                [/de Doble Puerta/i,'2 Puertas'],
                [/Elevador de Octanaje/i,'Octanaje'],
                [/\s+Octane Booster/i,''],
                [/\s+Recargable/i,''],
                [/\s+Flower Fan Light/i,''],
                [/Panel Solar Fotovoltaico GCL Solar [A-Z0-9\/-]+/i,'Panel Solar GCL'],
                [/Gorro de Buceo \/ Capucha de Neopreno/i,'Gorro Buceo Neopreno'],
                [/\s+Brake Fluid/i,''],
                [/Binoculares de Visión Nocturna Digital/i,'Binoculares Visión Nocturna'],
                [/con Control Bluetooth/i,'Bluetooth'],
                [/\s+Super Heavy Duty/i,''],
                [/Marca Registrada/i,''],
                [/High Temperature/i,'Alta Temp.'],
                [/\s+Casuales/i,''],
                [/de 60 Amp/i,'60A'],
                [/\s+Inteligente/i,''],
                [/^(Aceite (?:Sintético|Mineral)) Transmisión/i,'$1'],
                [/Audífonos Diademas Gaming Inalámbricos/i,'Audífonos Gaming'],
                [/KIT de 4 Cámaras Zosi/i,'KIT 4 Cámaras Zosi + Disco'],
                [/Espiga de Timón Robótico Roja con Soporte/i,'Espiga Timón Robótico Roja'],
                [/Grasa Multipropósito/i,'Grasa'],
                [/Filtro de Combustible \/ Diésel/i,'Filtro Diésel'],
                [/\b(\w+) \1\b/i,'$1'],
                [/\s+(de|y|con|para|en)$/i,''],
                [/\s+SAE$/i,''],
                [/\bpara Moto\b/i,''],
                [/\bde Alta Definición\b/i,''],
                [/\s+/g,' ']
            ];
            if (x.length > 40) reps.forEach(function(r){ x = x.replace(r[0], r[1]); });
            x = x.replace(/\s+/g,' ').replace(/[\s·\/-]+$/,'').trim();
            return x;
        };
        const _nomCardTxt = _varCard ? _varCard.resto : (producto.nombre || '');
        const _nomCardDisp = _nomCorto(_nomCardTxt);
        const _nomClase = _nomCardDisp.length > 44 ? ' nom-xl'
            : (_nomCardDisp.length > 38 ? ' nom-largo' : '');
        const _restoHTML = _varCard
            ? ((typeof tmNombreHTML === 'function')
                ? tmNombreHTML(_nomCardDisp)
                : escapeHtml(_nomCardDisp))
            : '';
        // Estilo Forja EXACTO (captura de Yan 2026-12-23): pastilla de
        // categoría con icono, nombre en 2 líneas y la variante como
        // chip debajo (punto de color si es color; pastilla única con
        // segmentos si es especificación, 72V | 7A). Sin filas extra:
        // meta/garantía/precio anterior/cuenta atrás quedan en la ficha.
        const _coloresCard = {azul:'#2563eb',negra:'#111',negro:'#111',roja:'#e11d2e',rojo:'#e11d2e',plateada:'#c0c6ce',plateado:'#c0c6ce',dorada:'#d4a017',dorado:'#d4a017',verde:'#16a34a',cromado:'#d7dde6',gris:'#8a8f98',blanca:'#f5f5f5',blanco:'#f5f5f5',beige:'#d8c3a5'};
        const _icoSeg = function(x){
            if (/V$|W$/i.test(x)) return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>';
            if (/A$/i.test(x)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="8" width="17" height="9" rx="2"/><path d="M22 11v3M6 11v3M10 11v3"/></svg>';
            if (/L$|ml$/i.test(x)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3c3 4 6 7.2 6 10a6 6 0 1 1-12 0c0-2.8 3-6 6-10z"/></svg>';
            if (/GB$/i.test(x)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>';
            return '';
        };
        const _chipHTML = _varCard ? (function(){
            const v = _varCard.variante.replace(/Rectangular/i,'Rect.').replace(/Pentagonal/i,'Pentag.');
            const c = _coloresCard[v.toLowerCase()];
            if (c) return '<span class="pv2-chip-color' + (/^negr[ao]$/i.test(v) ? ' negra' : '') + '"><span class="pv2-dot" style="background:' + c + '"></span>' + escapeHtml(v) + '</span>';
            const _chipClase = v.length > 19 ? ' chip-xl' : (v.length > 15 ? ' chip-largo' : '');
            return '<span class="pv2-chip-spec' + _chipClase + '">' + v.split(' · ').map(function(x){
                return '<span class="pv2-chip-seg">' + _icoSeg(x) + escapeHtml(x) + '</span>';
            }).join('<span class="pv2-chip-div"></span>') + '</span>';
        })() : '';
        // Pastilla de categoría como la referencia: icono + «Motos ·
        // Partes y Piezas» (título, no mayúsculas de la base de datos).
        const _catIcos = {
            'MOTOS': '<circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17 9 10h4l2.5 7M13 10l-1.5-3H9M15.5 17 13 10"/>',
            'LUBRICANTES': '<path d="M12 3c3 4 6 7.2 6 10a6 6 0 1 1-12 0c0-2.8 3-6 6-10z"/>',
            'ENERGIA': '<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/>',
            'WIFI': '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10.5 10.5 0 0 1 13 0M8.6 16a6 6 0 0 1 6.8 0"/><circle cx="12" cy="19.4" r="1.1" fill="currentColor" stroke="none"/>',
            'SEGURIDAD': '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/>',
            'HOGAR': '<path d="M3 11.5 12 4l9 7.5M5.5 10v10h13V10"/>',
            'CARROS': '<path d="M4 16 6 8.5A2 2 0 0 1 8 7h8a2 2 0 0 1 2 1.5L20 16M4 16h16M4 16v3M20 16v3"/><circle cx="7.5" cy="16.5" r=".6" fill="currentColor"/><circle cx="16.5" cy="16.5" r=".6" fill="currentColor"/>',
            'CELULARES': '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5h3"/>',
            'AUDIO': '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>',
            'TARJETAS': '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/>',
            'GYM': '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
            'ROPA': '<path d="M9 4 3.5 7.5 6 11l2-1v10h8V10l2 1 2.5-3.5L15 4a3 3 0 0 1-6 0z"/>',
            'JUEGOS': '<path d="M7 8h10a5 5 0 0 1 5 5c0 2.2-1.8 4-4 4-1.2 0-2.3-.6-3-1.5H9C8.3 16.4 7.2 17 6 17c-2.2 0-4-1.8-4-4a5 5 0 0 1 5-5z"/><path d="M7.5 11v4M5.5 13h4"/>'
        };
        const _catIco = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
            + (_catIcos[String(producto.categoria || '').toUpperCase()]
               || '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12 20 7.5M12 12 4 7.5M12 12v9"/>')
            + '</svg>';
        const _tituloCat = function(t){
            return String(t || '').toLowerCase().split(' ').map(function(w, i){
                if (!w) return w;
                if (i > 0 && /^(y|de|la|el|en)$/.test(w)) return w;
                return w.charAt(0).toUpperCase() + w.slice(1);
            }).join(' ');
        };
        // Pastilla de categoría: si «Categoría · Subcategoría» no cabe
        // (>24 caracteres salía con «…», p. ej. Lubricantes · Aceite de
        // Transmisión), se enseña solo la subcategoría (máx. 21 en el
        // catálogo) y el icono sigue diciendo la categoría.
        // Pastilla COMPLETA «Motos · Partes y Piezas» (Yan: se veía
        // solo «Motos»): subcategorías largas se abrevian claras y la
        // letra baja según el largo; nunca «…» ni corte.
        const _subCorta = {
            'ACEITE DE TRANSMISIÓN':'Transmisión',
            'ACEITE DE MOTOR':'Motor',
            'ACEITE PARA MOTOS':'Motos',
            'LÍQUIDO DE FRENOS':'Frenos',
            'ELECTRODOMÉSTICOS':'Electrodom.',
            'VISA Y MASTERCARD':'Visa/MC',
            'CONTROLADORES SOLARES':'Controladores',
            'ANTENAS Y CPE':'Antenas y CPE',
            'ACCESORIOS DE RED':'Accesorios Red',
            'SALUD Y BIENESTAR':'Salud'
        }[String(producto.subcategoria || '').toUpperCase()] || _tituloCat(producto.subcategoria);
        const _catCorta = {'ENERGIA':'Energía','UTILES':'Útiles','WIFI':'WiFi'}[String(producto.categoria || '').toUpperCase()] || _tituloCat(producto.categoria);
        let _marcaCard = [producto.categoria ? _catCorta : '', _subCorta]
            .filter(Boolean).join(' · ');
        if (_marcaCard.length > 25) _marcaCard = _marcaCard.replace(/^Lubricantes/,'Lubric.');
        const _pillClase = _marcaCard.length > 25 ? ' pill-xl'
            : (_marcaCard.length > 20 ? ' pill-larga' : '');
        const _nombreCardHTML = _varCard ? _restoHTML
            : ((typeof tmNombreHTML === 'function')
                ? tmNombreHTML(_nomCardDisp)
                : escapeHtml(_nomCardDisp));
        const _tituloHTML = '<div class="pv2-title-b">' +
            '<button type="button" class="pv2-title-btn" onclick="event.stopPropagation();abrirDetalleProducto(' + _id + ')">' +
                '<span class="pv2-variant-brand' + _pillClase + '"><span class="pv2-cat-ico">' + _catIco + '</span><span class="pv2-cat-txt">' + escapeHtml(_marcaCard) + '</span></span>' +
                '<span class="pv2-variant-sub' + _nomClase + '">' + _nombreCardHTML + '</span>' +
                '<span class="pv2-chip-row">' + _chipHTML + '</span>' +
            '</button>' +
          '</div>';
        const _img = escapeAttr(producto.imagen);
        const _stk = safeNum(producto.stock);
        // La etiqueta de la esquina NO lleva el texto libre de la oferta. Ese
        // texto lo escribe el admin a mano ("🔥🔥🔥 TU MEJOR OPCIÓN 🔥🔥🔥") y en
        // una pastilla de dos centímetros salía cortado — "🔥🔥🔥 TU MEJOR…" —,
        // que no dice nada y encima parece roto. Va el descuento si lo hay, y
        // si no una palabra corta: lo que sí cabe y sí informa.
        const _txt = 'OFERTA';
        const _hasDescuento = producto.precioOriginal > 0 && producto.precioOriginal > producto.precioActual;
        const _pctDesc = _hasDescuento ? Math.round((1 - producto.precioActual / producto.precioOriginal) * 100) : 0;
        // Badge en la esquina de la foto, solo lo que la referencia
        // admite: AGOTADO u oferta/descuento. «Últimas N», vendidos y
        // Destacado salen de la tarjeta (siguen en la ficha).
        const _tag = esAgotado
            ? '<span class="pv2-tag out">AGOTADO</span>'
            : (esOfertaDia ? '<span class="pv2-tag oferta">' + (_hasDescuento ? '-' + _pctDesc + '%' : _txt) + '</span>'
                : (_hasDescuento ? '<span class="pv2-tag">-' + _pctDesc + '%</span>' : ''));
        // Producto digital (tarjeta regalo, recarga): precio en USDT, sin pago
        // al recibir, y «Pedir» abre la ficha para elegir importe — ver
        // tm-digital.src.js.
        const _dig = typeof tmEsDigital === 'function' && tmEsDigital(producto);
       const _tramosCard = Array.isArray(producto.preciosCantidad) ? producto.preciosCantidad : [];
       const _minTramoCard = _tramosCard.length ? Math.min.apply(null, _tramosCard.map(function(t){ return parseFloat(t && t.precio) || 0; })) : 0;
       // «Desde $X por cantidad» en una línea bajo el precio, con icono
       // de caja como la referencia. Sin tramos se reserva la línea
       // vacía para que precio y botón alineen en toda la fila.
       const _desdeCard = _dig ? ''
            : (_tramosCard.length
                ? '<span class="pv2-desde"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12 20 7.5M12 12 4 7.5M12 12v9"/></svg>Desde $' + _minTramoCard.toFixed(2).replace(/\.00$/,'') + ' por cantidad</span>'
                : '<span class="pv2-desde pv2-desde-ghost" aria-hidden="true">&nbsp;</span>');
        // Botón Pedir / Avísame (ancho completo). Agotado: texto corto + color distinto.
        const _waIcoCard = '<span class="btn-pedir-wa-icon-sm"><svg viewBox="0 0 24 24" width="14" height="14" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg></span>';
        const _btn = _dig
            ? '<button class="btn-pedir-card pv2-pedir" type="button" onclick="event.stopPropagation();abrirDetalleProducto(' + _id + ')">' + _waIcoCard + '<span class="pv2-pedir-txt">Pedir Ahora</span><span class="pv2-pedir-arrow">›</span></button>'
            : esAgotado
            ? '<button class="btn-pedir-card pv2-aviso" type="button" onclick="event.stopPropagation();abrirDetalleProducto(' + _id + ')">' + tmIcoUI('🔔') + '<span class="pv2-pedir-txt">Avísame</span><span class="pv2-pedir-arrow">›</span></button>'
            : '<button class="btn-pedir-card pv2-pedir" data-nombre="' + _nom + '" onclick="event.stopPropagation(); tmComprar(event, ' + _id + ', this.dataset.nombre)" type="button">' + _waIcoCard + '<span class="pv2-pedir-txt">Pedir Ahora</span><span class="pv2-pedir-arrow">›</span></button>';
        // Lazy loading: first N products above fold get eager+fetchpriority=high for LCP;
        // everything else (below fold, paginated, side sections) gets lazy for bandwidth.
        var _imgAttrs = ' src="' + _img + '" alt="' + _nom + '" width="480" height="480" loading="' + (_lazy ? 'lazy' : 'eager') + '" decoding="async"' + (_lazy ? '' : ' fetchpriority="high"') + ' onerror="this.style.opacity=\'0.25\'"';
        card.innerHTML =
            '<div class="pv2-photo">' +
                _tag +
                (producto.categoria ? '<span class="pv2-cat-corner">' + escapeHtml(String(producto.categoria).toUpperCase()) + '</span>' : '') +
                getMeGustaHTML(_id) +
                '<img' + _imgAttrs + '>' +
            '</div>' +
            '<div class="pv2-body">' +
                // Sin pastilla de categoría (propuesta B): ese espacio va a
                // la variante/nombre. El título sigue siendo el destino
                // accesible de la tarjeta: un <button> real. El
                // stopPropagation evita que el clic llegue además a la
                // tarjeta y abra el detalle dos veces.
                _tituloHTML +
                '<div class="pv2-foot">' +
                    (_dig
                        ? '<div class="pv2-price">' + tmDigitalPrecioCardHTML(producto) + '</div>'
                        : '<div class="pv2-price">' +
                            // data-mn marca el precio que ya está en moneda nacional: el conmutador
                            // USD/MN no lo reescribe, porque no es una conversión sino su precio.
                            (typeof tmEsMN === 'function' && tmEsMN(producto)
                                ? '<span class="precio-actual" data-mn="1">' + tmPrecioTexto(producto) + '</span>'
                                : '<span class="precio-actual" data-usd="' + safeNum(producto.precioActual) + '">$' + Number(producto.precioActual).toFixed(2) + ' USD</span>') +
                            _desdeCard +
                          '</div>') +
                    _btn +
                '</div>' +
                '<span class="stock-count">' + (esAgotado ? 0 : _stk) + '</span>' +
            '</div>';
        return card;
    }
    window._tmCrearCard = _tmCrearCard;

    // Render inicial en lote con DocumentFragment (1 reflow en vez de N appendChild)
    const _frag = document.createDocumentFragment();
    // Las 8 primeras van "eager" para el LCP del catálogo, pero solo si la
    // rejilla se ve. En el inicio está oculta (vista de catálogo cerrada) y
    // aun así se pinta —renderizarMasVendidos la necesita para tener
    // _tmCrearCard—: con eager, el móvil bajaba 8 fotos que nadie miraba.
    // Lazy dentro de un display:none no descarga hasta que se muestra.
    const _rejillaVisible = productosGrid.offsetParent !== null;
    const _cardsIniciales = productosFiltrados.slice(0, _visibleCount).map(p => _tmCrearCard(p, { lazy: !_rejillaVisible }));
    _cardsIniciales.forEach(c => _frag.appendChild(c));
    productosGrid.appendChild(_frag);
    if (window._tmAnimObs) _cardsIniciales.forEach(c => window._tmAnimObs.observe(c));
    // Cargar reseñas/vistas reales y pintarlas en las tarjetas
    setTimeout(_tmCargarMetaCatalogo, 0);

    // Botón "cargar más" + auto-cargar en scroll (APPEND nuevo lote, no re-render completo)
    if (productosFiltrados.length > _visibleCount) {
        let _loadedCount = _visibleCount;
        const loadMoreBtn = document.createElement('div');
        loadMoreBtn.id = 'tmLoadMoreBtn';
        loadMoreBtn.style.cssText = 'grid-column:1/-1;display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:28px;padding:0 16px';
        const _restInit = productosFiltrados.length - _loadedCount;
        loadMoreBtn.innerHTML = '<p style="color:rgba(255,255,255,0.35);font-size:12px;letter-spacing:.5px;text-transform:uppercase">Mostrando ' + _loadedCount + ' de ' + productosFiltrados.length + ' productos</p><button class="btn-seguir-viendo">' + tmIcoUI('👁') + ' Seguir viendo <span style="background:rgba(255,255,255,0.12);padding:2px 8px;border-radius:20px;font-size:11px;margin-left:4px">' + _restInit + ' más</span></button>';

        const _appendBatch = () => {
            const next = productosFiltrados.slice(_loadedCount, _loadedCount + _tmBatchSize);
            if (next.length === 0) { loadMoreBtn.remove(); return; }
            const f = document.createDocumentFragment();
            const _cardsLote = next.map(p => _tmCrearCard(p, { lazy: true }));
            _cardsLote.forEach(c => f.appendChild(c));
            productosGrid.insertBefore(f, loadMoreBtn);
            if (window._tmAnimObs) _cardsLote.forEach(c => window._tmAnimObs.observe(c));
            _loadedCount += next.length;
            const restantes = productosFiltrados.length - _loadedCount;
            const pEl = loadMoreBtn.querySelector('p');
            const btnEl = loadMoreBtn.querySelector('.btn-seguir-viendo');
            if (restantes <= 0) {
                loadMoreBtn.remove();
                if (window._tmLoadMoreObs) { window._tmLoadMoreObs.disconnect(); window._tmLoadMoreObs = null; }
            } else {
                if (pEl) pEl.textContent = 'Mostrando ' + _loadedCount + ' de ' + productosFiltrados.length + ' productos';
                if (btnEl) btnEl.innerHTML = tmIcoUI('👁') + ' Seguir viendo <span style="background:rgba(255,255,255,0.12);padding:2px 8px;border-radius:20px;font-size:11px;margin-left:4px">' + restantes + ' más</span>';
            }
        };
        loadMoreBtn.querySelector('.btn-seguir-viendo').onclick = _appendBatch;

        // Sin IntersectionObserver queda el botón «Seguir viendo», que ya existe.
        if (typeof IntersectionObserver !== 'undefined') {
            const observer = new IntersectionObserver((entries) => {
                if (entries[0].isIntersecting) _appendBatch();
            }, { rootMargin: '300px' });
            observer.observe(loadMoreBtn);
            window._tmLoadMoreObs = observer;
        }

        productosGrid.appendChild(loadMoreBtn);
    }
};
} // end typeof renderizarProductos guard


