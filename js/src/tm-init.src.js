/* ============================================================
   TiendaMax — módulo: tm-init
   Lógica persuasión, inicialización, automatización Selenium, countdown timer, galería hero
   Extraído de script.src.js (L4283–L5074, 792 líneas)
   Este archivo es código fuente. Se minifica via build_css/minify_js.
   ============================================================ */

// ===== LÓGICA DE PERSUASIÓN Y VENTAS =====

function verificarOfertasYMostrarBanner() {
    // El banner lo pinta window.tmBannerOfertas, definido en el <script> en
    // línea de index.html. Aquí había una SEGUNDA implementación completa del
    // mismo banner: las dos leían ofertaDiaId y pintaban cosas distintas, así
    // que al cargar el bundle el banner se redibujaba con otro aspecto. Se
    // deja una sola, y esta función queda como el punto por el que el resto
    // del sitio lo refresca.
    if (typeof window.tmBannerOfertas === 'function') { window.tmBannerOfertas(); return; }
    // Sin ella (una página que no sea el inicio) no hay nada que pintar.
    const banner = document.getElementById('urgenciaBanner');
    if (!banner) return;
    banner.style.setProperty('display', 'none', 'important');
    banner.onclick = null;
    if (document.body) document.body.classList.add('tm-no-oferta-banner');
    if (typeof actualizarOffsetsUI === 'function') setTimeout(actualizarOffsetsUI, 0);
}

// Re-evaluar el banner de oferta sin que el cliente tenga que recargar:
// cada 90 s se relee config.json (1 KB, network-first) por si el admin activó,
// desactivó o cambió la oferta, y se re-chequea el stock local. También al
// volver a la pestaña (visibilitychange).
(function _tmBannerAutoRefresh() {
    let corriendo = false;
    async function tick() {
        if (corriendo || document.visibilityState === 'hidden') return;
        corriendo = true;
        try {
            const r = await fetch('config.json?_=' + Date.now(), { cache: 'no-store' });
            if (r.ok) {
                const cfg = await r.json();
                if (cfg && typeof cfg === 'object') {
                    if (cfg.ofertaDiaId) {
                        localStorage.setItem('ofertaDiaId', String(cfg.ofertaDiaId));
                        if (cfg.ofertaDiaTexto) localStorage.setItem('ofertaDiaTexto', cfg.ofertaDiaTexto);
                    } else {
                        localStorage.removeItem('ofertaDiaId');
                        localStorage.removeItem('ofertaDiaTexto');
                    }
                }
            }
        } catch (e) {}
        try { verificarOfertasYMostrarBanner(); } catch (e) {}
        corriendo = false;
    }
    setInterval(tick, 90000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
})();

// ===== INICIALIZACIÓN =====

function _tmInyectarSkeletons() {
    const sk = '<div class="tm-sk-card">' +
        '<div class="tm-sk tm-sk-img"></div>' +
        '<div class="tm-sk-body">' +
            '<div class="tm-sk tm-sk-line" style="width:80%"></div>' +
            '<div class="tm-sk tm-sk-line" style="width:58%"></div>' +
            '<div class="tm-sk tm-sk-line" style="width:40%"></div>' +
            '<div class="tm-sk tm-sk-btn"></div>' +
        '</div></div>';
    const grid = document.getElementById('productosGrid');
    // OPT 3G: 8 skeletons = mismo count que el render progresivo, transición visual sin salto
    if (grid && !grid.querySelector('.producto-card')) grid.innerHTML = Array(8).fill(sk).join('');
    const mv = document.getElementById('masVendidosGrid');
    // Tres, que es lo que caben en la fila de destacados: con dos, la fila
    // quedaba a medias. Y si el esqueleto ya está puesto no se vuelve a
    // escribir: esta función se llama varias veces durante el arranque y cada
    // reescritura reiniciaba el brillo desde cero.
    if (mv && !mv.querySelector('.producto-card') && !mv.querySelector('.tm-sk-card')) {
        mv.innerHTML = Array(3).fill(sk).join('');
    }
}

/** Smooth fade-out of skeleton cards before real products render */
function _tmRemoverSkeletons(gridId) {
    const grid = document.getElementById(gridId);
    if (!grid) return;
    const skels = grid.querySelectorAll('.tm-sk-card');
    if (skels.length === 0) return;
    skels.forEach(s => s.classList.add('tm-fade-out'));
    setTimeout(() => {
        skels.forEach(s => { if (s.parentNode) s.remove(); });
    }, 320);
}

function inicializarTienda() {
    _tmInyectarSkeletons();
    // Restaurar badges inmediatamente al cargar
    actualizarContadorCarrito();
    actualizarBadgeCorazon();

    // Renderizar desde caché local ANTES de ir a la red
    // → el usuario ve productos al instante en visitas repetidas
    // FIX: usar typeof guard en vez de try/catch para no generar warnings en consola
    if (productos.length > 0) {
        if (typeof renderizarCategoriasHomeInstant === 'function') { try { renderizarCategoriasHomeInstant(); } catch(e) {} }
        if (typeof renderizarCategoriasHome === 'function') { try { renderizarCategoriasHome(); } catch(e) {} }
        if (typeof renderizarMasVendidos === 'function') { try { renderizarMasVendidos(); } catch(e) {} }
        if (typeof renderizarProductos === 'function') { try { renderizarProductos(); } catch(e) {} }
    }

    cargarDatosDesdeGitHub(); // actualiza en background

    const productForm = document.getElementById('productForm');
    if (productForm) {
        productForm.onsubmit = null;
        productForm.addEventListener('submit', agregarProductoForm);
    }

    const editForm = document.getElementById('editForm');
    if (editForm) {
        editForm.onsubmit = null;
        editForm.addEventListener('submit', guardarProductoEditado);
    }

    const loginForm = document.querySelector('#loginModal form');
    if (loginForm) {
        loginForm.onsubmit = null;
        loginForm.addEventListener('submit', verificarPassword);
    }

    // El tema se inicializa por _initTema() (ver toggleDarkMode arriba).
    // Re-aplicamos por si el botón apareció después de cargar.
    if (typeof _initTema === 'function') _initTema();

    iniciarCountdownsActivos();
    actualizarOffsetsUI();
    actualizarVisibilidadBannerOferta(true);
    setTimeout(actualizarOffsetsUI, 200);
    setTimeout(actualizarOffsetsUI, 1200);
    window.addEventListener('resize', actualizarOffsetsUI);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', actualizarOffsetsUI);
}


if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inicializarTienda);
    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-action="sincronizarTodoConGitHub"]').forEach(el => {
            el.addEventListener('click', sincronizarTodoConGitHub);
        });
    });
} else {
    inicializarTienda();
    document.querySelectorAll('[data-action="sincronizarTodoConGitHub"]').forEach(el => {
        el.addEventListener('click', sincronizarTodoConGitHub);
    });
}

// ===== AUTOMATIZACIÓN HÍBRIDA (SELENIUM) =====


// ===== COUNTDOWN TIMER =====
// countdownIntervals ya está declarada arriba (al inicio del archivo)
// para evitar problemas de TDZ. Solo aseguramos que sea objeto.
if (typeof countdownIntervals !== 'object' || countdownIntervals === null) {
    countdownIntervals = {};
}

async function _sincronizarConfigGH() {
    // Solo el contador. Antes armaba config.json desde cero con tres campos y
    // lo subía entero: se llevaba firebaseConfig, margenMN, la tasa y el tema
    // (un cliente nuevo calculaba el MN con margen 10, y sync_resenas/build_faq
    // se quedaban sin databaseURL). Ahora lee el que hay, cambia
    // activeCountdown y sube eso — como la Oferta del día. Si no lo puede leer,
    // no escribe.
    try {
        const u = localStorage.getItem('githubUser'), r = localStorage.getItem('githubRepo'), t = localStorage.getItem('githubToken');
        if (!u || !r || !t) return;
        const cfg = await _leerConfigActual();
        let cd = null;
        try { cd = JSON.parse(localStorage.getItem('activeCountdown')); } catch (e) {}
        if (cd) cfg.activeCountdown = cd; else delete cfg.activeCountdown;
        cfg.actualizado = new Date().toISOString();
        await subirArchivoAGitHub(u, r, t, 'config.json', cfg);
    } catch (e) {
        if (typeof mostrarNotificacion === 'function') mostrarNotificacion('⚠️ No pude guardar el contador en la tienda: ' + (e.message || e), 'error');
    }
}

function guardarCountdown() {
    const productId = document.getElementById('countdownProductSelect')?.value ||
                      localStorage.getItem('ofertaDiaId') || '';
    const horas = parseInt(document.getElementById('countdownHoras').value) || 0;
    const minutos = parseInt(document.getElementById('countdownMinutos').value) || 0;
    const texto = document.getElementById('countdownTexto').value.trim() || '¡Oferta especial!';

    if (!productId) {
        mostrarNotificacion('⚠️ Selecciona un producto', 'error');
        return;
    }

    const duracionMs = (horas * 3600 + minutos * 60) * 1000;
    if (duracionMs <= 0) {
        mostrarNotificacion('⚠️ Ingresa una duración válida', 'error');
        return;
    }

    const endTime = Date.now() + duracionMs;
    const countdown = { productId, endTime, texto };
    localStorage.setItem('activeCountdown', JSON.stringify(countdown));

    // Solo a GitHub. La regla de configuracion es .write false, asi que el PUT
    // a Firebase que habia aqui devolvia 403 siempre y se lo tragaba el catch:
    // el countdown viaja por config.json, que es lo que leen los clientes.
    _sincronizarConfigGH();

    const producto = productos.find(p => p.id == productId);
    const nombre = producto ? producto.nombre : 'Producto';

    const status = document.getElementById('countdownStatus');
    if (status) status.innerHTML = `✅ Countdown activo para: <strong>${escapeHtml(nombre)}</strong>`;

    // Re-render to show timer
    renderizarMasVendidos();
    renderizarProductos();
    iniciarCountdownsActivos();
    if (typeof renderOfertaTiempoLimitado === 'function') renderOfertaTiempoLimitado();
    if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();

    mostrarNotificacion(`⏱️ Countdown activado para "${nombre}"`);
}

function desactivarCountdown() {
    localStorage.removeItem('activeCountdown');
    if (!countdownIntervals || typeof countdownIntervals !== 'object') countdownIntervals = {};
    Object.values(countdownIntervals).forEach(clearInterval);
    countdownIntervals = {};
    if (_flashTimer) { clearInterval(_flashTimer); _flashTimer = null; }
    const flashSec = document.getElementById('ofertaTiempoLimitado');
    if (flashSec) flashSec.style.display = 'none';
    renderizarMasVendidos();
    renderizarProductos();
    if (typeof renderOfertaDelDia === 'function') renderOfertaDelDia();
    const status = document.getElementById('countdownStatus');
    if (status) status.innerHTML = 'Countdown desactivado.';
    mostrarNotificacion('🗑️ Countdown desactivado');

    // Igual que al activarlo: el DELETE a Firebase daba 403 siempre.
    _sincronizarConfigGH();
}

// ═══════════════════════════════════════════════════════
//  ⚡ OFERTA DEL DÍA (sección del home)
//  Se puebla con el producto configurado en `ofertaDiaId`.
//  Si no hay ninguno, la sección queda oculta. Reusa el
//  countdown activo (activeCountdown) con timer propio.
// ═══════════════════════════════════════════════════════
var _ndDealTimer = null;
function renderOfertaDelDia() {
    const sec = document.getElementById('ofertaDelDia');
    if (!sec) return;

    // Limpiar timer previo siempre (evita duplicados al re-render)
    if (_ndDealTimer) { clearInterval(_ndDealTimer); _ndDealTimer = null; }

    let ofId = null;
    try { ofId = localStorage.getItem('ofertaDiaId'); } catch (e) {}
    const prod = ofId ? productos.find(p => String(p.id) === String(ofId)) : null;

    if (!prod) { sec.style.display = 'none'; return; }

    // Evitar duplicado visual: si hay una "Oferta por tiempo limitado" activa para
    // el mismo producto, no mostramos también la "Oferta del día" (sería dos
    // cuentas regresivas seguidas del mismo producto = se ve como spam).
    try {
        const cd = (typeof getActiveCountdown === 'function') ? getActiveCountdown() : null;
        if (cd && cd.productId && String(cd.productId) === String(ofId)) { sec.style.display = 'none'; return; }
    } catch (e) {}

    let texto = '⚡ Oferta del día';
    try { texto = localStorage.getItem('ofertaDiaTexto') || texto; } catch (e) {}

    // Textos y producto
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setTxt('ndDealBadge', texto);
    setTxt('ndDealTitle', prod.nombre);
    setTxt('ndDealSub', prod.descripcion ? String(prod.descripcion).replace(/<[^>]*>/g, '').slice(0, 110) : 'Aprovecha este precio por tiempo limitado.');
    setTxt('ndDealName', prod.nombre);
    setTxt('ndDealPrice', (typeof formatPrecio === 'function') ? formatPrecio(prod.precioActual) : ('$' + prod.precioActual + ' USD'));

    // Imagen real del producto (o emoji por categoría como fallback)
    const card = document.getElementById('nd-deal-card');
    const emojiEl = document.getElementById('ndDealEmoji');
    if (card) {
        const old = card.querySelector('.nd-dpc-img');
        if (old) old.remove();
        if (prod.imagen) {
            const img = document.createElement('img');
            img.className = 'nd-dpc-img';
            img.src = prod.imagen;
            img.alt = prod.nombre;
            img.loading = 'lazy';
            img.onerror = function () { this.remove(); if (emojiEl) emojiEl.style.display = 'block'; };
            card.insertBefore(img, card.firstChild);
            if (emojiEl) emojiEl.style.display = 'none';
        } else {
            if (emojiEl) {
                emojiEl.style.display = 'block';
                emojiEl.textContent = (typeof obtenerIconoCategoria === 'function') ? obtenerIconoCategoria(prod.categoria) : '⚡';
            }
        }
    }

    // Precio original tachado + % descuento
    const oldEl = document.getElementById('ndDealOld');
    const discEl = document.getElementById('ndDealDisc');
    const hayDesc = prod.precioOriginal > 0 && prod.precioOriginal > prod.precioActual;
    if (oldEl) {
        if (hayDesc) { oldEl.style.display = 'block'; tmPintarPrecioAntes(oldEl, prod, ''); }
        else oldEl.style.display = 'none';
    }
    if (discEl) {
        if (hayDesc) {
            const pct = Math.round((1 - prod.precioActual / prod.precioOriginal) * 100);
            setTxt('ndDealDiscPct', pct + '%');
            discEl.style.display = 'flex';
        } else discEl.style.display = 'none';
    }

    // Timer: solo si hay countdown activo para este producto
    const timerWrap = document.getElementById('ndDealTimer');
    const cd = (typeof getActiveCountdown === 'function') ? getActiveCountdown() : null;
    if (cd && String(cd.productId) === String(prod.id) && timerWrap) {
        timerWrap.style.display = 'flex';
        const pad = n => String(n).padStart(2, '0');
        const tick = () => {
            const rem = Math.max(0, cd.endTime - Date.now());
            setTxt('nd-deal-h', pad(Math.floor(rem / 3600000)));
            setTxt('nd-deal-m', pad(Math.floor((rem % 3600000) / 60000)));
            setTxt('nd-deal-s', pad(Math.floor((rem % 60000) / 1000)));
            if (rem <= 0 && _ndDealTimer) { clearInterval(_ndDealTimer); _ndDealTimer = null; }
        };
        tick();
        _ndDealTimer = setInterval(tick, 1000);
    } else if (timerWrap) {
        timerWrap.style.display = 'none';
    }

    sec.style.display = 'block';
}

// Abre el detalle del producto de la oferta del día
function abrirOfertaDelDia() {
    let ofId = null;
    try { ofId = localStorage.getItem('ofertaDiaId'); } catch (e) {}
    if (ofId && typeof abrirDetalleProducto === 'function') abrirDetalleProducto(ofId);
}

// ═══════════════════════════════════════════════════════
//  ⏱️ OFERTA POR TIEMPO LIMITADO (sección independiente)
//  Muestra el producto de activeCountdown con su timer.
//  Completamente independiente de ofertaDiaId.
// ═══════════════════════════════════════════════════════
var _flashTimer = null;
function renderOfertaTiempoLimitado() {
    const sec = document.getElementById('ofertaTiempoLimitado');
    if (!sec) return;

    if (_flashTimer) { clearInterval(_flashTimer); _flashTimer = null; }

    const cd = (typeof getActiveCountdown === 'function') ? getActiveCountdown() : null;
    if (!cd || !cd.productId) { sec.style.display = 'none'; return; }

    const prod = productos.find(p => String(p.id) === String(cd.productId));
    if (!prod) { sec.style.display = 'none'; return; }

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setTxt('flashBadge', cd.texto || '⏱️ Oferta por tiempo limitado');
    setTxt('flashTitle', prod.nombre);
    setTxt('flashSub', prod.descripcion ? String(prod.descripcion).replace(/<[^>]*>/g, '').slice(0, 110) : '¡Aprovecha este precio antes de que expire!');
    setTxt('flashName', prod.nombre);
    setTxt('flashPrice', (typeof formatPrecio === 'function') ? formatPrecio(prod.precioActual) : ('$' + prod.precioActual + ' USD'));

    const card = document.getElementById('flash-card');
    const emojiEl = document.getElementById('flashEmoji');
    if (card) {
        const old = card.querySelector('.nd-dpc-img');
        if (old) old.remove();
        if (prod.imagen) {
            const img = document.createElement('img');
            img.className = 'nd-dpc-img';
            img.src = prod.imagen;
            img.alt = escapeHtml(prod.nombre);
            img.loading = 'lazy';
            img.onerror = function () { this.remove(); if (emojiEl) emojiEl.style.display = 'block'; };
            card.insertBefore(img, card.firstChild);
            if (emojiEl) emojiEl.style.display = 'none';
        } else {
            if (emojiEl) {
                emojiEl.style.display = 'block';
                emojiEl.textContent = (typeof obtenerIconoCategoria === 'function') ? obtenerIconoCategoria(prod.categoria) : '⏱️';
            }
        }
    }

    const oldEl = document.getElementById('flashOld');
    const discEl = document.getElementById('flashDisc');
    const hayDesc = prod.precioOriginal > 0 && prod.precioOriginal > prod.precioActual;
    if (oldEl) {
        if (hayDesc) { oldEl.style.display = 'block'; tmPintarPrecioAntes(oldEl, prod, ''); }
        else oldEl.style.display = 'none';
    }
    if (discEl) {
        if (hayDesc) {
            const pct = Math.round((1 - prod.precioActual / prod.precioOriginal) * 100);
            setTxt('flashDiscPct', pct + '%');
            discEl.style.display = 'flex';
        } else discEl.style.display = 'none';
    }

    const timerWrap = document.getElementById('flashTimer');
    if (timerWrap) {
        timerWrap.style.display = 'flex';
        const pad = n => String(n).padStart(2, '0');
        const tick = () => {
            const rem = Math.max(0, cd.endTime - Date.now());
            setTxt('flash-h', pad(Math.floor(rem / 3600000)));
            setTxt('flash-m', pad(Math.floor((rem % 3600000) / 60000)));
            setTxt('flash-s', pad(Math.floor((rem % 60000) / 1000)));
            if (rem <= 0) {
                if (_flashTimer) { clearInterval(_flashTimer); _flashTimer = null; }
                sec.style.display = 'none';
            }
        };
        tick();
        _flashTimer = setInterval(tick, 1000);
    }

    sec.style.display = 'block';
}

function abrirProductoFlash() {
    const cd = (typeof getActiveCountdown === 'function') ? getActiveCountdown() : null;
    if (cd && cd.productId && typeof abrirDetalleProducto === 'function') abrirDetalleProducto(cd.productId);
}

// ===== GALERÍA ROTATIVA DEL HERO (tarjeta 3D) con efecto de desintegración =====
var _ndHeroTimer = null;
var _ndHeroIdx = 0;
var _ndHeroProds = [];
var _ndEfectoActivo = false;


function getActiveCountdown() {
    try {
        const saved = localStorage.getItem('activeCountdown');
        if (!saved) return null;
        const cd = JSON.parse(saved);
        if (cd.endTime <= Date.now()) {
            localStorage.removeItem('activeCountdown');
            return null;
        }
        return cd;
    } catch { return null; }
}

function renderCountdownHtml(productId) {
    const cd = getActiveCountdown();
    if (!cd || String(cd.productId) !== String(productId)) return '';
    
    return `<div class="producto-countdown" id="countdown_${safeNum(productId)}">
        <span class="countdown-label">🔥 ${escapeHtml(cd.texto)}</span>
        <div class="countdown-time">
            <span class="countdown-block" id="cd_h_${safeNum(productId)}">--</span>
            <span class="countdown-sep">:</span>
            <span class="countdown-block" id="cd_m_${safeNum(productId)}">--</span>
            <span class="countdown-sep">:</span>
            <span class="countdown-block" id="cd_s_${safeNum(productId)}">--</span>
        </div>
    </div>`;
}

function iniciarCountdownsActivos() {
    if (!countdownIntervals || typeof countdownIntervals !== 'object') countdownIntervals = {};
    Object.values(countdownIntervals).forEach(clearInterval);
    countdownIntervals = {};

    const cd = getActiveCountdown();
    if (!cd) return;

    const pid = cd.productId;
    const tickerFn = () => {
        const remaining = Math.max(0, cd.endTime - Date.now());
        const h = Math.floor(remaining / 3600000);
        const m = Math.floor((remaining % 3600000) / 60000);
        const s = Math.floor((remaining % 60000) / 1000);
        const pad = n => String(n).padStart(2, '0');

        ['masVendidosGrid', 'productosGrid'].forEach(gridId => {
            const hEl = document.getElementById(`cd_h_${pid}`);
            const mEl = document.getElementById(`cd_m_${pid}`);
            const sEl = document.getElementById(`cd_s_${pid}`);
            if (hEl) hEl.textContent = pad(h);
            if (mEl) mEl.textContent = pad(m);
            if (sEl) sEl.textContent = pad(s);
        });

        if (remaining <= 0) {
            clearInterval(countdownIntervals[pid]);
            localStorage.removeItem('activeCountdown');
        }
    };
    tickerFn();
    countdownIntervals[pid] = setInterval(tickerFn, 1000);
}

function actualizarCountdownProductSelect() {
    const sel = document.getElementById('countdownProductSelect');
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = '<option value="">-- Ninguno (desactivar timer) --</option>';
    productos.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.nombre;
        sel.appendChild(opt);
    });
    // Preselect active countdown product
    const cd = getActiveCountdown();
    if (cd) sel.value = cd.productId;
    else if (current) sel.value = current;

    // Update status
    const status = document.getElementById('countdownStatus');
    if (status && cd) {
        const producto = productos.find(p => p.id == cd.productId);
        if (producto) status.innerHTML = `✅ Countdown activo para: <strong>${escapeHtml(producto.nombre)}</strong>`;
    }
}

// ===== PWA INSTALL PROMPT — Banner personalizado de instalación =====
(function initPWAInstallPrompt() {
    var deferredPrompt = null;
    var banner = null;
    var installBtn = null;
    var dismissBtn = null;
    var headerBtn = null;
    var headerCaja = null;
    var headerAvatar = null;
    var headerDistintivo = null;
    var headerPunto = null;
    var tarjetaForm = null;
    var tarjetaNombre = null;
    var tarjetaTel = null;
    var tarjetaError = null;
    var tarjetaSubmit = null;
    var tarjetaExito = null;
    var tarjetaExitoTitulo = null;
    var tarjetaExitoSub = null;
    var tarjetaExitoListo = null;
    var tarjetaExitoOtraVez = null;
    var tarjetaAhoraNo = null;
    var enviandoSolicitud = false;
    var STORAGE_KEY = 'tm_pwa_dismiss';
    // Silueta genérica para el avatar cuando hay tarjeta pero aún no se ha
    // leído el nombre (el espejo tm_mi_tarjeta_dato llega después).
    var SVG_USUARIO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  // Modo vista: solo en la vista previa de la rama (?ver-cartel=1 y host distinto de tiendamax.org). En la tienda real nunca se activa.
  var modoVista = false;
  try {
    var _hostVista = window.location.hostname || '';
    var _verVista = new URLSearchParams(window.location.search).get('ver-cartel') === '1';
    modoVista = _verVista && _hostVista !== 'tiendamax.org' && _hostVista !== 'www.tiendamax.org';
  } catch (e) { modoVista = false; }

    function markDismissed() {
        try { localStorage.setItem(STORAGE_KEY, String(Date.now())); } catch(e) {}
    }

    // El cartel ya no se muestra solo: la entrada es el botón de la tarjeta
    // en el encabezado. Al tocarlo sale sin los frenos del auto-banner
    // (descarte, tarjeta o solicitud): el botón X sigue marcando el descarte
    // pero ya no bloquea el icono.
    function mostrarCartel() {
        if (!banner) return;
        aplicarCopyCampana();
        banner.classList.add('pwa-show');
        // El header usa position:fixed con un top calculado a partir de
        // --tm-pwa-h (ver actualizarOffsetsUI) para no quedar tapado por
        // este banner — hay que remedirlo cada vez que aparece/desaparece.
        if (typeof actualizarOffsetsUI === 'function') actualizarOffsetsUI();
    }

    function hideBanner() {
        if (!banner) return;
        banner.classList.remove('pwa-show');
        ocultarFormularioTarjeta();
        if (typeof actualizarOffsetsUI === 'function') actualizarOffsetsUI();
    }

   // Cartel Hazte asociado: la tarjeta nace al instalar + activar notificaciones.
   // La tienda no puede escribir en /tarjetas (solo el admin): se guarda una
   // solicitud en /solicitudes_tarjeta y el panel la recoge y crea la tarjeta.
   function campanaTarjetaOn() {
        try {
             var c = JSON.parse(localStorage.getItem('tm_tarjeta_campana') || 'null');
           return !(c && c.on === false);
        } catch (e) { return true; }
   }
   // Botón de tarjeta en el encabezado: caja de regalo si no hay tarjeta,
   // avatar con la inicial + distintivo con los descuentos que quedan si
   // ya la hay. Oculto con la campaña apagada o con solicitud pendiente.
   function actualizarBotonTarjeta() {
        if (!headerBtn) return;
        if (!campanaTarjetaOn()) { headerBtn.style.display = 'none'; return; }
        try { if (localStorage.getItem('tm_solicitud_tarjeta')) { headerBtn.style.display = 'none'; return; } } catch (e) {}
        var codigo = '', dato = null, inicial = '', restantes = null, vencida = false;
        try {
            var tj = JSON.parse(localStorage.getItem('tm_mi_tarjeta') || 'null');
            if (tj && typeof tj.c === 'string') codigo = tj.c;
        } catch (e) {}
        if (codigo) {
            try { dato = JSON.parse(localStorage.getItem('tm_mi_tarjeta_dato') || 'null'); } catch (e) { dato = null; }
            if (dato) {
                if (typeof dato.n === 'string' && dato.n.trim()) inicial = dato.n.trim().charAt(0).toUpperCase();
                if (typeof dato.r === 'number') restantes = dato.r;
                vencida = !!(dato.x && Date.now() > dato.x);
            }
            if (headerCaja) headerCaja.style.display = 'none';
            if (headerAvatar) {
                headerAvatar.style.display = '';
                if (inicial) headerAvatar.textContent = inicial;
                else headerAvatar.innerHTML = SVG_USUARIO;
            }
            if (headerDistintivo) {
                if (restantes !== null && !vencida) { headerDistintivo.textContent = String(restantes); headerDistintivo.style.display = ''; }
                else headerDistintivo.style.display = 'none';
            }
            if (headerPunto) headerPunto.style.display = 'none';
            headerBtn.setAttribute('aria-label', 'Mi tarjeta');
            headerBtn.setAttribute('title', 'Mi tarjeta');
            headerBtn.style.display = '';
            return;
        }
        if (headerCaja) headerCaja.style.display = '';
        if (headerAvatar) headerAvatar.style.display = 'none';
        if (headerDistintivo) headerDistintivo.style.display = 'none';
        if (headerPunto) headerPunto.style.display = '';
        headerBtn.setAttribute('aria-label', 'Hazte asociado');
        headerBtn.setAttribute('title', 'Hazte asociado');
        headerBtn.style.display = '';
   }
   function aplicarCopyCampana() {
        if (!banner) return;
      var t = banner.querySelector('.pwa-banner-title');
      var x = banner.querySelector('.pwa-banner-text');
      var s = banner.querySelector('.pwa-banner-sub');
    var extras = banner.querySelectorAll('.pwa-banner-pill, .pwa-banner-chip, .pwa-banner-note');
    var btn = banner.querySelector('#pwa-install-btn');
    var i;
      if (!t || !x) return;
      if (campanaTarjetaOn()) {
           t.textContent = 'Hazte asociado y gana hasta 1000 MN';
         x.textContent = 'Instala TiendaMax y activa las notificaciones para crear tu tarjeta digital al instante — descuento solo en Vedado.';
         if (s) s.style.display = '';
      for (i = 0; i < extras.length; i++) extras[i].style.display = '';
      if (btn) btn.textContent = deferredPrompt ? 'Instalar y activar tarjeta' : 'Crear mi tarjeta';
      } else {
           t.textContent = 'Instala TiendaMax';
         x.textContent = 'Acceso directo, más rápido, sin navegador';
         if (s) s.style.display = 'none';
      for (i = 0; i < extras.length; i++) extras[i].style.display = 'none';
      if (btn) btn.textContent = 'Instalar';
      }
   }
   function avisoTarjeta(texto, tipo) {
        if (typeof mostrarNotificacion === 'function') mostrarNotificacion(texto, tipo);
   }
   // Formulario de la tarjeta dentro de la hoja desde abajo (maqueta):
   // vista previa en vivo, nombre + WhatsApp con +53 fijo, y éxito
   // dentro de la hoja. El código real de la tarjeta nace solo cuando
   // la solicitud se recoge en el panel: la previa y el éxito enseñan
   // «TM-••••••», nunca un código inventado.
   function capitalizarNombre(v) {
        var s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
        return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
   }
   function formatearTelWhatsApp(v) {
        var d = String(v == null ? '' : v).replace(/[^0-9]/g, '').slice(0, 8);
        if (d.length > 4) return d.slice(0, 4) + ' ' + d.slice(4);
        return d;
   }
   function digitosTelWhatsApp() {
        return String(tarjetaTel ? tarjetaTel.value : '').replace(/[^0-9]/g, '').slice(0, 8);
   }
   // La previa vive en el formulario y en el éxito: las dos enseñan el
   // nombre que se escribe (primera letra en mayúscula) y «TM-••••••».
   function actualizarPreviaTarjeta() {
        var nombre = capitalizarNombre(tarjetaNombre ? tarjetaNombre.value : '') || 'Tu nombre';
        if (!banner) return;
        var els = banner.querySelectorAll('.pwa-previa-nombre');
        for (var i = 0; i < els.length; i++) els[i].textContent = nombre;
   }
   function validarDatosTarjeta() {
        var nombre = capitalizarNombre(tarjetaNombre ? tarjetaNombre.value : '');
        var digitos = digitosTelWhatsApp();
        if (nombre.length < 2) return { error: 'Escribe tu nombre para ponerlo en la tarjeta.', campo: tarjetaNombre };
        if (digitos.length !== 8) return { error: 'El número debe tener 8 dígitos.', campo: tarjetaTel };
        return { datos: { n: nombre, t: '+53' + digitos, telFormateado: formatearTelWhatsApp(digitos) } };
   }
   function mostrarErrorFormulario(msg, campo) {
        if (tarjetaError) {
            if (msg) { tarjetaError.textContent = msg; tarjetaError.hidden = false; }
            else { tarjetaError.textContent = ''; tarjetaError.hidden = true; }
        }
        if (tarjetaNombre) tarjetaNombre.classList.toggle('pwa-input-error', campo === tarjetaNombre);
        if (tarjetaTel) tarjetaTel.classList.toggle('pwa-input-error', campo === tarjetaTel);
   }
   function mostrarFormularioTarjeta() {
        if (!banner || !tarjetaForm) return;
        mostrarCartel();
        if (tarjetaForm) { try { tarjetaForm.reset(); } catch (e) {} }
        mostrarErrorFormulario('');
        if (tarjetaSubmit) { tarjetaSubmit.disabled = false; tarjetaSubmit.textContent = 'Crear mi tarjeta'; }
        banner.classList.remove('pwa-exito-activo');
        banner.classList.add('pwa-form-activo');
        actualizarPreviaTarjeta();
        if (typeof actualizarOffsetsUI === 'function') actualizarOffsetsUI();
        if (tarjetaNombre) { try { tarjetaNombre.focus(); } catch (e) {} }
   }
   function ocultarFormularioTarjeta() {
        if (!banner) return;
        banner.classList.remove('pwa-form-activo');
        banner.classList.remove('pwa-exito-activo');
        if (tarjetaForm) { try { tarjetaForm.reset(); } catch (e) {} }
        mostrarErrorFormulario('');
        actualizarPreviaTarjeta();
        if (tarjetaSubmit) { tarjetaSubmit.disabled = false; tarjetaSubmit.textContent = 'Crear mi tarjeta'; }
        enviandoSolicitud = false;
   }
   function mostrarExitoTarjeta(datos) {
        if (!banner) return;
        var primer = String(datos.n || '').split(' ')[0] || '';
        if (tarjetaExitoTitulo) tarjetaExitoTitulo.textContent = '¡Tarjeta creada, ' + (primer || 'Tu nombre') + '!';
        if (tarjetaExitoSub) tarjetaExitoSub.textContent = 'Te la enviamos por WhatsApp al +53 ' + datos.telFormateado + '. Guárdala: con ella pides tu descuento en el Vedado.';
        actualizarPreviaTarjeta();
        banner.classList.remove('pwa-form-activo');
        banner.classList.add('pwa-exito-activo');
        if (typeof actualizarOffsetsUI === 'function') actualizarOffsetsUI();
   }
   function enviarFormularioTarjeta(ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        if (modoVista) {
             if (typeof mostrarNotificacion === 'function') mostrarNotificacion('Vista previa: el diseño es el real, pero Instalar y la tarjeta solo funcionan en tiendamax.org', 'info');
             return;
        }
        if (enviandoSolicitud || !tarjetaForm) return;
        var val = validarDatosTarjeta();
        if (!val.datos) {
             mostrarErrorFormulario(val.error, val.campo);
             if (val.campo) { try { val.campo.focus(); } catch (e) {} }
             return;
        }
        mostrarErrorFormulario('');
        enviandoSolicitud = true;
        if (tarjetaSubmit) { tarjetaSubmit.disabled = true; tarjetaSubmit.textContent = 'Creando tu tarjeta…'; }
        enviarSolicitudTarjeta(val.datos).then(function (ok) {
             enviandoSolicitud = false;
             if (ok) {
                  try { localStorage.setItem('tm_solicitud_tarjeta', JSON.stringify({ ts: Date.now() })); } catch (e) {}
                actualizarBotonTarjeta();
                mostrarExitoTarjeta(val.datos);
             } else {
                  if (tarjetaSubmit) { tarjetaSubmit.disabled = false; tarjetaSubmit.textContent = 'Crear mi tarjeta'; }
                  mostrarErrorFormulario('No pude enviar tu solicitud. Inténtalo luego.', null);
             }
        });
   }
   function enviarSolicitudTarjeta(datos) {
        var did = '';
      try { did = (window.tmGetDeviceId ? String(window.tmGetDeviceId()) : '') || localStorage.getItem('tm_did') || ''; } catch (e) {}
      did = String(did).replace(/[^A-Za-z0-9_-]/g, '');
      if (!did) return Promise.resolve(false);
      var fbCfg = null;
      try { fbCfg = JSON.parse(localStorage.getItem('firebaseConfig') || 'null'); } catch (e) {}
      if (!fbCfg) return Promise.resolve(false);
      var rtdbUrl = fbCfg.databaseURL || ('https://' + fbCfg.projectId + '-default-rtdb.firebaseio.com');
      var token = '';
      try { token = localStorage.getItem('tm_push_token') || localStorage.getItem('fcmToken') || ''; } catch (e) {}
      var cuerpo = { n: datos.n, t: datos.t, ts: Date.now() };
      if (token.length >= 4) cuerpo.token = token;
      return fetch(rtdbUrl + '/solicitudes_tarjeta/' + encodeURIComponent(did) + '.json', {
           method: 'PUT',
         headers: { 'Content-Type': 'application/json' },
           body: JSON.stringify(cuerpo)
      }).then(function (r) { return r.ok; }).catch(function () { return false; });
   }
   function despuesDeInstalar() {
        if (!campanaTarjetaOn()) {
             avisoTarjeta('¡TiendaMax instalada!', 'success');
             hideBanner();
           return;
        }
      var permiso = 'default';
      try { permiso = Notification.permission; } catch (e) {}
      if (permiso === 'denied') {
           avisoTarjeta('TiendaMax instalada. Sin notificaciones no nace tu tarjeta: actívalas luego desde tu tarjeta.', 'info');
         return;
      }
      if (permiso === 'granted') { seguirConPermiso('granted'); return; }
      var pr = null;
      try { pr = Notification.requestPermission(); } catch (e) {}
      if (pr && pr.then) { pr.then(seguirConPermiso); } else { seguirConPermiso(Notification.permission); }
   }
   function seguirConPermiso(permiso) {
        if (permiso !== 'granted') {
             avisoTarjeta('TiendaMax instalada. Sin notificaciones no nace tu tarjeta: actívalas luego desde tu tarjeta.', 'info');
           return;
        }
      var reg = null;
      try { reg = window.tmRegistrarTokenFCMSiPermitido ? window.tmRegistrarTokenFCMSiPermitido() : null; } catch (e) {}
      var listo = Promise.resolve(reg).then(function () { return true; }, function () { return false; });
      var tope = new Promise(function (res) { setTimeout(function () { res(false); }, 8000); });
      Promise.race([listo, tope]).then(function () {
           mostrarFormularioTarjeta();
      });
   }
  // Modo vista: muestra el cartel sin esperar a beforeinstallprompt y sin las comprobaciones del uso real (descarte y solicitud ya enviada).
  function mostrarCartelVista() {
    if (!banner) return;
    aplicarCopyCampana();
    banner.classList.add('pwa-show');
    if (typeof actualizarOffsetsUI === 'function') actualizarOffsetsUI();
  }
   
   function init() {
        banner = document.getElementById('pwa-install-banner');
        if (!banner) return;
        installBtn = document.getElementById('pwa-install-btn');
        dismissBtn = document.getElementById('pwa-install-dismiss');
        tarjetaForm = document.getElementById('pwa-tarjeta-form');
        if (tarjetaForm) {
            tarjetaNombre = document.getElementById('pwa-tarjeta-nombre');
            tarjetaTel = document.getElementById('pwa-tarjeta-tel');
            tarjetaError = document.getElementById('pwa-tarjeta-error');
            tarjetaSubmit = tarjetaForm.querySelector('button[type="submit"]');
            tarjetaForm.addEventListener('submit', enviarFormularioTarjeta);
            if (tarjetaNombre) tarjetaNombre.addEventListener('input', function() {
                mostrarErrorFormulario('');
                actualizarPreviaTarjeta();
            });
            if (tarjetaTel) tarjetaTel.addEventListener('input', function() {
                mostrarErrorFormulario('');
                tarjetaTel.value = formatearTelWhatsApp(tarjetaTel.value);
                try { tarjetaTel.setSelectionRange(tarjetaTel.value.length, tarjetaTel.value.length); } catch (e) {}
            });
        }
        tarjetaExito = document.getElementById('pwa-tarjeta-exito');
        tarjetaExitoTitulo = document.getElementById('pwa-exito-titulo');
        tarjetaExitoSub = document.getElementById('pwa-exito-sub');
        tarjetaExitoListo = document.getElementById('pwa-exito-listo');
        tarjetaExitoOtraVez = document.getElementById('pwa-exito-otra-vez');
        tarjetaAhoraNo = document.getElementById('pwa-tarjeta-ahora-no');
        if (tarjetaAhoraNo) tarjetaAhoraNo.addEventListener('click', function() { hideBanner(); });
        if (tarjetaExitoListo) tarjetaExitoListo.addEventListener('click', function() { hideBanner(); });
        if (tarjetaExitoOtraVez) tarjetaExitoOtraVez.addEventListener('click', function() { mostrarFormularioTarjeta(); });
        headerBtn = document.getElementById('tmTarjetaHeaderBtn');
        if (headerBtn) {
            headerCaja = headerBtn.querySelector('.tm-tarjeta-caja');
            headerAvatar = headerBtn.querySelector('.tm-tarjeta-avatar');
            headerDistintivo = headerBtn.querySelector('.tm-tarjeta-distintivo');
            headerPunto = headerBtn.querySelector('.tm-tarjeta-punto');
            headerBtn.addEventListener('click', function() {
                var codigo = '';
                try { var tj = JSON.parse(localStorage.getItem('tm_mi_tarjeta') || 'null'); if (tj && typeof tj.c === 'string') codigo = tj.c; } catch (e) {}
                if (codigo) { window.location.href = '/t?c=' + encodeURIComponent(codigo); return; }
                if (banner.classList.contains('pwa-show')) hideBanner();
                else mostrarCartel();
            });
            actualizarBotonTarjeta();
        }
  if (modoVista) setTimeout(mostrarCartelVista, 500);

        if (installBtn) {
            installBtn.addEventListener('click', function() {
      if (modoVista && !deferredPrompt) {
        if (typeof mostrarNotificacion === 'function') mostrarNotificacion('Vista previa: el diseño es el real, pero Instalar y la tarjeta solo funcionan en tiendamax.org', 'info');
        return;
      }
                if (!deferredPrompt) {
                    // Sin prompt guardado la app ya está instalada o el
                    // navegador nunca ofrece instalar (p. ej. iPhone): el
                    // botón no se queda muerto; se salta la instalación y
                    // se sigue con el flujo de la tarjeta (notificaciones
                    // → formulario → solicitud). El cartel se queda abierto
                    // para el formulario.
                    if (campanaTarjetaOn()) despuesDeInstalar();
                    else {
                        avisoTarjeta('En este navegador no se puede instalar desde aquí: usa el menú del navegador para añadir TiendaMax a tu pantalla de inicio.', 'info');
                        hideBanner();
                    }
                    return;
                }
                deferredPrompt.prompt();
                deferredPrompt.userChoice.then(function(choiceResult) {
                    deferredPrompt = null;
                    if (choiceResult.outcome === 'accepted') {
                        despuesDeInstalar();
                    } else {
                        hideBanner();
                    }
                }).catch(function() {
                    deferredPrompt = null;
                    hideBanner();
                });
            });
        }

        if (dismissBtn) {
            dismissBtn.addEventListener('click', function() {
                markDismissed();
                hideBanner();
            });
        }
    }

    // Escuchar beforeinstallprompt: solo se guarda el evento para el botón
    // Instalar del cartel. El cartel ya no se muestra solo (ver mostrarCartel).
    window.addEventListener('beforeinstallprompt', function(e) {
        e.preventDefault();
        deferredPrompt = e;
        // Si el cartel está abierto, el botón pasa a ofrecer instalar.
        if (banner && banner.classList.contains('pwa-show')) aplicarCopyCampana();
    });

    // La tarjeta puede nacer o cambiar en otra pestaña (o al volver a esta):
    // repintar el botón del encabezado.
    window.addEventListener('storage', actualizarBotonTarjeta);
    window.addEventListener('focus', actualizarBotonTarjeta);

    // Tras instalación exitosa, ocultar banner
    window.addEventListener('appinstalled', function() {
        deferredPrompt = null;
        hideBanner();
        if (typeof mostrarNotificacion === 'function') {
            mostrarNotificacion('¡TiendaMax instalada!', 'success');
        }
    });

    /* Aquí había un aviso "Nueva versión disponible. Recarga para
       actualizar" al llegar SW_UPDATED. El SW lo manda al activarse, y eso
       pasa también en la PRIMERA visita: a quien entraba por primera vez se
       le pedía recargar. Y recargar no trae nada: la página que se acaba de
       abrir ya es la nueva (index.html va por la red primero). */

    // Inicializar cuando el DOM esté listo
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

// ===== PUSH NOTIFICATION MANAGER — REMOVED (legacy) =====
// This legacy push system used /api/push/subscribe and /api/push/unsubscribe
// endpoints which don't exist on GitHub Pages. It also conflicts with the
// Firebase FCM system in tm-iife.js. Removed to prevent errors and conflicts.

