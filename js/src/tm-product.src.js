/* ============================================================
   TiendaMax — módulo: tm-product
   Compresión imágenes, render productos, galería, detalle producto
   Extraído de script.src.js (L2785–L3471, 687 líneas)
   Este archivo es código fuente. Se minifica via build_css/minify_js.
   ============================================================ */

/* Trunca un texto para que entre en ~2 líneas a 15px en una card.
   Responsive: en móvil (cards ~160px) caben ~28 chars por línea = 56 total;
   en desktop (cards ~260px) caben ~40 chars por línea = 80 total.
   Es un fallback robusto al CSS line-clamp (que falla en algunos WebViews
   Android y deja asomar una 3ra línea con pedacitos).
   El nombre completo se ve al abrir el modal de detalle. */
function _tmTruncar2Lineas(texto, maxChars) {
    if (!texto) return '';
    var t = String(texto).trim();
    // Límite responsive según ancho de viewport
    var vw = window.innerWidth || 390;
    var max = maxChars || (vw < 480 ? 26 : (vw < 768 ? 30 : 44));
    if (t.length <= max) return t;
    // Cortar en el último espacio antes del límite para no partir palabras
    var corte = t.lastIndexOf(' ', max);
    if (corte < max * 0.6) corte = max; // si no hay espacio cerca, cortar exacto
    return t.substring(0, corte).trim() + '…';
}

/* Propuesta B (tarjetas): lo que diferencia al producto manda.
   Extrae SOLO variantes escritas en el nombre (voltaje/amperaje,
   viscosidad/contenido, capacidad, color o modelo). Si no hay una
   variante clara devuelve null y la tarjeta cae a la propuesta A:
   nombre completo en 3 líneas. No inventa datos. */
// [variante-tarjeta-inicio]
function _tmVarianteTarjeta(producto) {
    var n = String((producto && producto.nombre) || '').replace(/\s+/g, ' ').trim();
    if (!n) return null;
    var m = null, variante = '';
    var colores = 'Azul|Negra|Negro|Roja|Rojo|Plateada|Plateado|Dorada|Dorado|Verde|Cromado|Gris|Blanca|Blanco|Beige';
    var reglas = [
        // Espejos: el tipo es la variante (Pentagonal, Rectangular…)
        [/^Espejos Alerón\s+(.+)$/i, function (x) { return x[1]; }],
        // Almacenamiento (itel 64GB vs 128GB): primer GB del nombre
        [/\b(\d+)\s*GB\b/i, function (x) { return x[1] + 'GB'; }],
        // Voltaje + amperaje (cargadores BIEN 72V 10A, PoE 24V 0.3A)
        [/\b(\d+(?:[.,]\d+)?)\s*V\b[^\d]{0,14}?(\d+(?:[.,]\d+)?)\s*A\b/i,
            function (x) { return x[1] + 'V · ' + x[2] + 'A'; }],
        // Viscosidad + contenido (20W-50 · 1L, 5W30 · 5L)
        [/\b(\d{1,2})\s*W\s*-?\s*(\d{2})\b.*?\b(\d+(?:[.,]\d+)?)\s*(Litros?|L|ml)\b/i,
            function (x) { return x[1] + 'W-' + x[2] + ' · ' + x[3] + (/^L/i.test(x[4]) ? 'L' : x[4]); }],
        [/\b(\d{1,2})\s*W\s*-?\s*(\d{2})\b/i,
            function (x) { return x[1] + 'W-' + x[2]; }],
        // Potencia (620W panel, 4000W inversor, 3.6KW)
        [/\b(\d+(?:[.,]\d+)?)\s*(KW|W)\b/i, function (x) { return x[1] + x[2].toUpperCase(); }],
        // Capacidad batería (60Ah, 100Ah)
        [/\b(\d+(?:[.,]\d+)?)\s*Ah\b/i, function (x) { return x[1] + 'Ah'; }],
        // Amperaje solo (MPPT 100A, VEVOR 35A, Lubrim 75A)
        [/\b(\d+(?:[.,]\d+)?)\s*A\b/, function (x) { return x[1] + 'A'; }],
        // Contenido (450 ml, 5L, 500g, 9 kg)
        [/\b(\d+(?:[.,]\d+)?)\s*(ml|L|kg|g)\b/i, function (x) { return x[1] + x[2]; }],
        // Medida llanta + color (R14 Rojo)
        [new RegExp('\\b(R\\d{2})\\s+(' + colores + ')\\b', 'i'),
            function (x) { return x[1] + ' · ' + x[2]; }],
        // Color al final (manillas Azul/Negra/Rojo, extensores Cromado)
        [new RegExp('\\b(' + colores + ')(\\s*\\(pareja\\))?\\s*$', 'i'),
            function (x) { return x[1]; }],
        // Modelo al final (Votol EM-50, Sensor K49E, SCT SM165)
        [/\b([A-Z]{1,4}-?\d{2,}[A-Z0-9-]*)\s*$/i, function (x) { return x[1]; }]
    ];
    for (var i = 0; i < reglas.length; i++) {
        m = n.match(reglas[i][0]);
        if (m) { variante = reglas[i][1](m); break; }
    }
    if (!m || !variante) return null;
    // Resto = qué es, sin la variante ni paréntesis de apoyo
    var resto = n.replace(m[0], ' ')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[()]/g, ' ')
        .replace(/\s*[|·-]\s*$/g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s+([.,])/g, '$1')
        .trim();
    if (/^Espejos Alerón/i.test(n)) resto = 'Espejos Alerón';
    if (resto.length < 4) resto = n;
    var marca = [producto.categoria, producto.subcategoria]
        .filter(Boolean).join(' · ');
    return { variante: variante, resto: resto, marca: marca };
}
// [variante-tarjeta-fin]


// ===== COMPRESIÓN DE IMÁGENES =====
// Comprime una imagen (File o base64) a máximo ~40KB manteniendo buena calidad visual
function comprimirImagen(source, maxKB = 25, maxWidth = 480, maxHeight = 480) {
    return new Promise((resolve) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();

        img.onload = function () {
            let { width, height } = img;
            if (width > maxWidth || height > maxHeight) {
                const ratio = Math.min(maxWidth / width, maxHeight / height);
                width  = Math.round(width  * ratio);
                height = Math.round(height * ratio);
            }
            canvas.width  = width;
            canvas.height = height;
            ctx.drawImage(img, 0, 0, width, height);

            let quality = 0.82;
            // Intentar WebP primero (mejor compresión)
            let result = canvas.toDataURL('image/webp', quality);
            // Si el navegador no soporta WebP, devuelve PNG — detectarlo
            const supportsWebP = result.startsWith('data:image/webp');
            const fmt = supportsWebP ? 'image/webp' : 'image/jpeg';
            if (!supportsWebP) result = canvas.toDataURL(fmt, quality);
            // Reducir calidad hasta entrar en maxKB
            while (result.length > maxKB * 1024 * 1.37 && quality > 0.2) {
                quality -= 0.06;
                result = canvas.toDataURL(fmt, quality);
            }
            resolve(result);
        };

        img.onerror = () => resolve(source);

        if (typeof source === 'string') {
            img.src = source;
        } else {
            const reader = new FileReader();
            reader.onload = (e) => { img.src = e.target.result; };
            reader.readAsDataURL(source);
        }
    });
}


// ===== RENDERIZAR PRODUCTOS =====


let productosVisibleCount = 20;

function renderizarProductos(isLoadMore = false) {
    if (!isLoadMore) {
        productosVisibleCount = 20;
    }
    const productosGrid = document.getElementById('productosGrid');
    if (!productosGrid) return;

    let productosFiltrados = (categoriaSeleccionada === 'Todas' 
        ? productos 
        : productos.filter(p => p.categoria === categoriaSeleccionada))
        .slice().sort((a, b) => {
            const aAgotado = a.stock === 0 ? 1 : 0;
            const bAgotado = b.stock === 0 ? 1 : 0;
            return aAgotado - bAgotado;
        });

    // Filtrar por subcategoría si hay una seleccionada (y no es 'Todas')
    if (categoriaSeleccionada !== 'Todas' && subcategoriaSeleccionada && subcategoriaSeleccionada !== 'Todas') {
        productosFiltrados = productosFiltrados.filter(p => p.subcategoria === subcategoriaSeleccionada);
    }

    // Filtro de búsqueda hero, precio, stock y orden
    if (_heroSearchActivo || _heroPrecioMin > 0 || _heroPrecioMax < Infinity) {
        const q = _heroSearchActivo;
        productosFiltrados = productosFiltrados.filter(p => {
            const matchQ = tmCoincideBusqueda(p, q);
            const matchP = p.precioActual >= _heroPrecioMin && p.precioActual <= _heroPrecioMax;
            return matchQ && matchP;
        });
    }
    if (_heroSoloConStock) productosFiltrados = productosFiltrados.filter(p => safeNum(p.stock) > 0);
    if (_heroOrden === 'precio_asc')  productosFiltrados.sort((a,b) => safeNum(a.precioActual) - safeNum(b.precioActual));
    else if (_heroOrden === 'precio_desc') productosFiltrados.sort((a,b) => safeNum(b.precioActual) - safeNum(a.precioActual));
    else if (_heroOrden === 'az')     productosFiltrados.sort((a,b) => (a.nombre||'').localeCompare(b.nombre||''));
    // Los ids son marcas de tiempo, así que el mayor es el más reciente
    else if (_heroOrden === 'nuevos') productosFiltrados.sort((a,b) => safeNum(b.id) - safeNum(a.id));
    else if (_heroOrden === 'vendidos') {
        const _mv = p => (p.masVendido === true || p.masVendido === 'true') ? 1 : 0;
        productosFiltrados.sort((a,b) => _mv(b) - _mv(a));
    }

    // Fade out skeletons before rendering real cards
    if (typeof _tmRemoverSkeletons === 'function') _tmRemoverSkeletons('productosGrid');
    productosGrid.innerHTML = '';

    if (productosFiltrados.length === 0) {
        // Mensaje contextual según la situación real
        let mensaje;
        if (!Array.isArray(productos) || productos.length === 0) {
            mensaje = '⏳ Cargando productos... Si esto persiste, recarga la página.';
        } else if (subcategoriaSeleccionada && subcategoriaSeleccionada !== 'Todas') {
            mensaje = 'No hay productos en esta subcategoría aún.';
        } else if (_heroSearchActivo) {
            mensaje = 'No hay productos que coincidan con tu búsqueda.';
        } else {
            mensaje = 'No hay productos en esta categoría aún.';
        }
        productosGrid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: #999; padding: 60px 20px; font-size:15px;">' + escapeHtml(mensaje) + '</p>';
        return;
    }

    const productosAMostrar = productosFiltrados.slice(0, productosVisibleCount);

    productosAMostrar.forEach((producto, idx) => {
        const card = document.createElement('div');
        const _stock  = safeNum(producto.stock);
        const _esAgotado = _stock === 0;
        card.className = 'producto-card pcard-v2 tm-anim-card' + (_esAgotado ? ' card-agotado' : '');
        card.dataset.productId = String(producto.id);
        card.onclick = () => abrirDetalleProducto(producto.id);
        // Propuesta B: variante grande; sin variante clara, nombre
        // completo en 3 líneas (propuesta A). alt/data-nombre llevan
        // siempre el nombre COMPLETO (WhatsApp no recibe truncados).
        const _nombre = escapeHtml(producto.nombre || '');
        const _varCard = _tmVarianteTarjeta(producto);
        const _nombreHTML = _varCard
            ? '<div class="pv2-variant-brand">' + escapeHtml(_varCard.marca) + '</div>'
              + '<div class="pv2-variant">' + escapeHtml(_varCard.variante) + '</div>'
              + '<div class="pv2-variant-sub">' + escapeHtml(_tmTruncar2Lineas(_varCard.resto, 56)) + '</div>'
            : '<h3 class="pv2-title pv2-title-3l">'
              + ((typeof tmNombreHTML === 'function')
                    ? tmNombreHTML(_tmTruncar2Lineas(producto.nombre, 78))
                    : escapeHtml(_tmTruncar2Lineas(producto.nombre, 78)))
              + '</h3>';
        const _img    = escapeAttr(producto.imagen);
        const _id     = safeNum(producto.id);
        const _cat    = escapeHtml(producto.categoria || '');
        const _tieneDesc = producto.precioOriginal > 0 && producto.precioOriginal > producto.precioActual;
        const _pctDesc = _tieneDesc ? Math.round((1 - producto.precioActual/producto.precioOriginal) * 100) : 0;
        const _precioTxt = typeof formatPrecio === 'function'
            ? formatPrecio(producto.precioActual, producto)
            : '$' + Number(producto.precioActual||0).toFixed(2) + ' USD';
        // separa el importe de "USD" para dar acento tipográfico
        const _precioMatch = String(_precioTxt).match(/^(.*?)(\s*USD)?$/i);
        const _precioNum = _precioMatch ? _precioMatch[1].trim() : _precioTxt;
        const _precioCur = /USD/i.test(_precioTxt) ? '<span class="pv2-cur">USD</span>' : '';
        const _estado = _esAgotado
            ? '<div class="pv2-status agotado">' + tmIcoUI('❌') + ' <b>Agotado</b> · te aviso cuando llegue</div>'
            : (producto.masVendido
                ? '<div class="pv2-status">' + tmIcoUI('🔥') + ' Destacado · <b>En stock</b></div>'
                : '<div class="pv2-status">✓ <b>En stock</b></div>');
        const _pedirBtn = _esAgotado
            ? '<button class="btn-pedir-card pv2-aviso" type="button" onclick="event.stopPropagation();abrirDetalleProducto(' + _id + ')">' + tmIcoUI('🔔') + ' Avísame</button>'
            : '<button class="btn-pedir-card pv2-pedir" onclick="event.stopPropagation();tmComprar(event,' + _id + ',this.dataset.nombre)" data-nombre="' + _nombre + '" type="button"><span class="btn-pedir-wa-icon-sm"><svg viewBox="0 0 24 24" width="14" height="14" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg></span> Pedir</button>';
       const _tramosCard = Array.isArray(producto.preciosCantidad) ? producto.preciosCantidad : [];
       const _minTramoCard = _tramosCard.length ? Math.min.apply(null, _tramosCard.map(t => parseFloat(t && t.precio) || 0)) : 0;
       // «Desde $X» ya no tapa la foto: va junto al precio (maqueta B).
       const _desdeCard = _tramosCard.length
            ? '<span class="pv2-desde">Desde $' + _minTramoCard.toFixed(2) + ' por cantidad</span>' : '';
        card.innerHTML = `
            <div class="pv2-photo">
                <img src="${_img}" alt="${_nombre}" loading="${idx < 6 ? 'eager' : 'lazy'}" decoding="async"${idx < 6 ? ' fetchpriority="high"' : ''} onerror="this.style.display='none'">
            </div>
            <div class="pv2-veil"></div>
            <div class="pv2-top">
                ${_tieneDesc ? `<span class="pv2-disc">-${_pctDesc}%</span>` : ''}
                ${_tmVendidosCount(_id) >= 3
                    ? `<span class="pv2-hot"><i>●</i> ${tmIcoUI('🔥')} ${_tmVendidosCount(_id)} vendidos</span>`
                    : (producto.masVendido ? '<span class="pv2-hot"><i>●</i> Más vendido</span>' : '')}
            </div>
            <div class="pv2-body">
                ${_nombreHTML}
                ${_estado}
                ${typeof renderCountdownHtml === 'function' ? renderCountdownHtml(_id) : ''}
                <div class="pv2-foot">
                    <div class="pv2-price">
                        ${_tieneDesc
                            ? `<span class="pv2-old"${tmPrecioAntesAttrs(producto)}>${tmPrecioAntesTexto(producto)}</span>`
                            : `<span class="pv2-old pv2-oldrow-ghost" aria-hidden="true">&nbsp;</span>`}
                        <span class="precio-actual" data-usd="${safeNum(producto.precioActual)}">${_precioNum}${_precioCur}</span>
                        ${_desdeCard}
                        <span class="pv2-tax">Impuestos incluidos</span>
               </div>
                    ${_pedirBtn}
                </div>
                <span class="stock-count">${_esAgotado ? 0 : _stock}</span>
            </div>
        `;
        productosGrid.appendChild(card);
        if (window._tmAnimObs) window._tmAnimObs.observe(card);
    });

    if (productosFiltrados.length > productosVisibleCount) {
        const loadMoreBtn = document.createElement('div');
        loadMoreBtn.style.cssText = 'grid-column:1/-1;display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:28px;padding:0 16px';
        const restantes = productosFiltrados.length - productosVisibleCount;
        loadMoreBtn.innerHTML = `
            <p style="color:rgba(255,255,255,0.35);font-size:12px;letter-spacing:.5px;text-transform:uppercase">
                Mostrando ${Math.min(productosVisibleCount, productosFiltrados.length)} de ${productosFiltrados.length} productos
            </p>
            <button class="btn-seguir-viendo">
                ${tmIcoUI('👁')} Seguir viendo <span style="background:rgba(255,255,255,0.12);padding:2px 8px;border-radius:20px;font-size:11px;margin-left:4px">${restantes} más</span>
            </button>`;
        loadMoreBtn.querySelector('.btn-seguir-viendo').onclick = () => {
            productosVisibleCount += 20;
            renderizarProductos(true);
        };
        productosGrid.appendChild(loadMoreBtn);
    }
}


// ===== GALERÍA DE PRODUCTO =====
function _tmDedupImagenes(arr) {
    const out = [];
    (arr || []).forEach(u => {
        u = (u || '').trim();
        if (u && !out.includes(u)) out.push(u);
    });
    return out;
}

function obtenerImagenesProducto(producto) {
    if (!producto) return [];
    return _tmDedupImagenes([
        producto.imagen,
        ...(Array.isArray(producto.imagenes) ? producto.imagenes : []),
        producto.imagenSecundaria
    ]);
}

async function subirMultiplesImagenes(inputId) {
    const input = document.getElementById(inputId);
    const files = input && input.files ? Array.from(input.files).filter(Boolean) : [];
    if (!files.length) return [];
    const urls = [];
    for (let i = 0; i < files.length; i++) {
        mostrarNotificacion('⏳ Subiendo foto ' + (i + 1) + ' de ' + files.length + '...', 'info');
        urls.push(await subirImagenAGitHub(files[i]));
    }
    return urls.filter(Boolean);
}

function renderizarGaleriaDetalle(producto) {
    const thumbs = document.getElementById('detailGalleryThumbs');
    const img = document.getElementById('detailProductImage');
    const counter = document.getElementById('detailPhotoCounter');
    if (!thumbs || !img) return;
    const imagenes = obtenerImagenesProducto(producto);

    if (counter) {
        if (imagenes.length > 1) {
            counter.innerHTML = tmIcoUI('📷') + ' 1 / ' + imagenes.length;
            counter.style.display = 'block';
        } else {
            counter.style.display = 'none';
        }
    }

    if (imagenes.length <= 1) {
        thumbs.style.display = 'none';
        thumbs.innerHTML = '';
        return;
    }
    thumbs.style.display = 'flex';
    thumbs.innerHTML = imagenes.map((url, i) =>
        '<button type="button" class="detail-gallery-thumb' + (i === 0 ? ' active' : '') + '" data-img="' + escapeAttr(url) + '" data-idx="' + i + '" aria-label="Ver imagen ' + (i + 1) + '">' +
            '<img src="' + escapeAttr(url) + '" alt="" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">' +
        '</button>'
    ).join('');
    thumbs.querySelectorAll('.detail-gallery-thumb').forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            const url = this.getAttribute('data-img');
            if (!url) return;
            img.src = url;
            _resetZoomPan(img);
            thumbs.querySelectorAll('.detail-gallery-thumb').forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            if (counter) counter.innerHTML = tmIcoUI('📷') + ' ' + (parseInt(this.getAttribute('data-idx'), 10) + 1) + ' / ' + imagenes.length;
        });
    });
    _initSwipeGaleria(img);
}


// ===== DETALLE DE PRODUCTO =====

// Producto actualmente abierto en el modal
let _detalleProductoActual = null;
// Cantidad elegida en el modal de detalle (aplica a carrito y a Pedir por WhatsApp)
let _detalleCantidad = 1;
let _detalleMaxStock = 1;

// Actualiza el número mostrado en el stepper del modal, respetando 1..stock
function detalleQtyDelta(delta) {
    const nueva = Math.max(1, Math.min(_detalleCantidad + delta, _detalleMaxStock));
    _detalleCantidad = nueva;
    const val = document.getElementById('detailQtyValue');
    if (val) val.textContent = String(nueva);
    const menos = document.querySelector('#detailQtyRow .detail-qty-stepper button:first-child');
    const mas   = document.querySelector('#detailQtyRow .detail-qty-stepper button:last-child');
    if (menos) menos.disabled = nueva <= 1;
    if (mas)   mas.disabled   = nueva >= _detalleMaxStock;
   _tmPintarPreciosDetalle();
   _tmPintarTramosDetalle();
}
function precioPorCantidad(p, cant) {
     const base = parseFloat(p && p.precioActual) || 0;
   const tramos = (p && Array.isArray(p.preciosCantidad))? p.preciosCantidad: [];
   if (!tramos.length) return base;
   const n = Math.max(1, parseFloat(cant) || 1);
   let anterior = null;
   for (let i = 0; i < tramos.length; i++) {
        const t = tramos[i] || {};
      const desde = parseFloat(t.desde) || 0;
      const hasta = parseFloat(t.hasta);
      if (n >= desde && (isNaN(hasta) || n <= hasta)) return parseFloat(t.precio) || base;
      if (desde <= n) anterior = t;
   }
     if (anterior) return parseFloat(anterior.precio) || base;
   return base;
}
function _tmTramoDe(p, cant) {
     const tramos = (p && Array.isArray(p.preciosCantidad))? p.preciosCantidad: [];
   const n = Math.max(1, parseFloat(cant) || 1);
   for (let i = 0; i < tramos.length; i++) {
        const t = tramos[i] || {};
      const desde = parseFloat(t.desde) || 0;
      const hasta = parseFloat(t.hasta);
      if (n >= desde && (isNaN(hasta) || n <= hasta)) return i;
   }
   return -1;
}
function _tmPintarPreciosDetalle() {
     const p = _detalleProductoActual;
   if (!p) return;
   const cant = Math.max(1, safeNum(_detalleCantidad) || 1);
   const precioUnit = precioPorCantidad(p, cant);
   const total = precioUnit * cant;
   const esMN = (typeof tmEsMN === 'function') && tmEsMN(p);
   const _detailPrecioEl = document.getElementById('detailPriceActual');
   if (_detailPrecioEl) {
        _detailPrecioEl.innerHTML = esMN
      ? `<span class="dp-num">${tmMN(Number(precioUnit || 0))}</span><span class="dp-cur">MN</span>`
           : `<span class="dp-sym">$</span><span class="dp-num">${Number(precioUnit || 0).toFixed(2).replace(/\.00$/, '')}</span><span class="dp-cur">USD</span>`;
   }
   // Una sola tasa para arriba y para el pie: antes cada zona la pedia
   // por su lado (y el pie decia MN y arriba CUP), y al llegar la tasa
   // de config.json una zona quedaba con la vieja (39.600 vs 40.000).
   const tasa = typeof getTasaMNPara === 'function'? getTasaMNPara(p): (typeof getTasaMN === 'function'? getTasaMN(): 0);
   // Yan 2026-12-23 09:08: con un precio grande ($1650.00 / ≈1.633.500 CUP)
   // las dos mitades de la tarjeta se solapan (la pastilla USD pisa el
   // divisor y el CUP). Precio grande = tarjeta apilada (USD arriba,
   // CUP + Antes debajo, divisor horizontal); el normal sigue en dos
   // mitades como la maqueta aprobada.
   const _priceCard = document.querySelector('#productDetailModal .detail-price-card');
   if (_priceCard) {
      const _grande = esMN
         ? String(tmMN(Number(precioUnit || 0))).length >= 7
         : (precioUnit >= 1000 || (tasa > 0 && precioUnit * tasa >= 1000000));
      _priceCard.classList.toggle('tm-precio-grande', !!_grande);
   }
   const _detailPrecioMNEl = document.getElementById('detailPriceMN');
   if (_detailPrecioMNEl) {
      const hasOrig = p.precioOriginal > 0 && parseFloat(p.precioOriginal) > parseFloat(p.precioActual);
      if (esMN || !tasa) {
         _detailPrecioMNEl.style.display = 'none';
      } else {
         _detailPrecioMNEl.textContent = `≈ ${tmMN(precioUnit * tasa)} CUP`;
         _detailPrecioMNEl.style.display = 'inline';
      }
   }
   const stickyPrice = document.getElementById('detailStickyPrice');
   const stickyPriceSub = document.getElementById('detailStickyPriceSub');
   if (stickyPrice || stickyPriceSub) {
        const _stickyMN = p.moneda === 'MN';
      if (stickyPrice) stickyPrice.textContent = _stickyMN? `${tmMN(total)} MN`: `$${Number(total || 0).toFixed(2).replace(/\.00$/, '')}`;
      if (stickyPriceSub) {
           stickyPriceSub.textContent = (!_stickyMN && tasa > 0)? `≈ ${tmMN(total * tasa)} CUP`: '';
      }
   }
}
function _tmFijarCantidadDetalle(nueva) {
     _detalleCantidad = Math.max(1, Math.min(safeNum(nueva) || 1, _detalleMaxStock));
   detalleQtyDelta(0);
}
function _tmPintarTramosDetalle() {
     const p = _detalleProductoActual;
   let wrap = document.getElementById('detailTramosWrap');
   const tramos = (p && Array.isArray(p.preciosCantidad)) ? p.preciosCantidad : [];
   if (!tramos.length) {
        // No borrar el wrap: si se borra, al recrearlo para otro producto
        // caia dentro de la rejilla del stepper (columna de 118px) y los
        // tramos salian en circulos con el banner en ovalo (Yan 23:55).
        if (wrap) { wrap.innerHTML = ''; wrap.style.display = 'none'; }
      return;
   }
   const fila = document.getElementById('detailQtyRow');
   if (!fila) return;
   if (!wrap) {
        wrap = document.createElement('div');
      wrap.id = 'detailTramosWrap';
   }
   // Yan 22:16: #detailTramosWrap ya viene en el HTML, asi que el listener
   // no puede ir solo al crearlo: sin esto tocar 5+ (o el banner) no hacia
   // nada. Se engancha una sola vez, exista ya o se cree aqui.
   if (!wrap.dataset.tmTramosListo) {
      wrap.dataset.tmTramosListo = '1';
      wrap.addEventListener('click', function (ev) {
           const b = ev.target.closest('button[data-desde]');
         if (b && !b.disabled) _tmFijarCantidadDetalle(parseFloat(b.getAttribute('data-desde')) || 1);
      });
   }
   // Siempre fuera de .detail-actions-row, antes de ella dentro de
   // #detailCtaRow: dentro de la rejilla se encoge a la columna de 118px.
   wrap.style.display = '';
   const acciones = fila.closest('.detail-actions-row');
   const cta = document.getElementById('detailCtaRow');
   if (acciones && cta && wrap.parentNode !== cta) cta.insertBefore(wrap, acciones);
   else if (!wrap.isConnected && acciones) acciones.before(wrap);
   else if (!wrap.isConnected) fila.after(wrap);
   const cant = Math.max(1, safeNum(_detalleCantidad) || 1);
   const activo = _tmTramoDe(p, cant);
   let html = '<div class="tm-tiers-label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z"/><circle cx="7" cy="7" r="1.4" fill="currentColor"/></svg>PRECIO POR CANTIDAD</div><div class="tm-tiers">';
   for (let i = 0; i < tramos.length; i++) {
        const t = tramos[i] || {};
      const desde = parseFloat(t.desde) || 0;
      const precio = parseFloat(t.precio) || 0;
          html += `<button type="button" class="categoria-btn${i === activo ? ' active' : ''}" data-desde="${desde}" aria-pressed="${i === activo ? 'true' : 'false'}">${desde}+ · $${precio.toFixed(2)} c/u</button>`;
   }
   html += '</div>';
   const sig = tramos.findIndex(function (t) { return (parseFloat(t && t.desde) || 0) > cant; });
   if (sig < 0) {
        html += '<button type="button" class="detail-ahorro tm-gift" disabled>Ya tienes el mejor precio</button>';
   } else {
        const tSig = tramos[sig] || {};
      const desdeSig = parseFloat(tSig.desde) || 0;
      const precioSig = parseFloat(tSig.precio) || 0;
      const unit = precioPorCantidad(p, cant);
      const ahorro = Math.max(0, (unit - precioSig) * desdeSig);
        html += `<button type="button" class="detail-ahorro tm-gift" data-desde="${desdeSig}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="8" width="18" height="4"/><path d="M5 12v9h14v-9M12 8v13M12 8s-4 0-4-2.5S12 3 12 8Zm0 0s4 0 4-2.5S12 3 12 8Z"/></svg><span>Lleva ${desdeSig - cant} más y paga $${precioSig.toFixed(2)} c/u · ahorra $${ahorro.toFixed(2)}</span></button>`;
   }
   wrap.innerHTML = html;
}
   

// Corazón de favoritos del modal (reusa la wishlist existente)
function _tmDetalleHeartSvg(liked) {
    return '<svg class="detail-heart-icon" viewBox="0 0 24 24" width="21" height="21" fill="' + (liked ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
}
function _tmSyncDetalleFav(btn, liked) {
    if (!btn) return;
    btn.innerHTML = _tmDetalleHeartSvg(liked);
    btn.classList.toggle('liked', liked);
    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
}
function _tmDetalleCartSvg(enCarro) {
    return enCarro
        ? '<svg class="detail-cart-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>'
        : '<svg class="detail-cart-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="20" r="1"/><circle cx="19" cy="20" r="1"/><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 1.9-1.4L22 8H6"/></svg>';
}
function _tmSyncDetalleCart(btn, enCarro) {
    if (!btn) return;
    btn.innerHTML = _tmDetalleCartSvg(enCarro) + '<span>' + (enCarro ? 'En el carrito' : 'Añadir al carrito') + '</span>';
    btn.classList.toggle('en-carrito', enCarro);
}
function detalleToggleFav(ev) {
    if (ev) ev.stopPropagation();
    const p = _detalleProductoActual;
    if (!p) return;
    if (typeof toggleMeGusta === 'function') {
        toggleMeGusta(p.id, ev);
    }
    const favBtn = document.getElementById('detailFavBtn');
    if (favBtn) {
        const liked = (typeof wishlist !== 'undefined' && Array.isArray(wishlist)) && wishlist.includes(String(p.id));
        _tmSyncDetalleFav(favBtn, liked);
    }
}

// Formatea la descripción real como intro + lista con checks (estilo
// mockup) — solo separa las oraciones que ya escribió el admin, no
// agrega ni inventa contenido. Si el texto es muy corto (una sola
// oración) queda como un párrafo simple, sin lista de un solo bullet.
function _renderDescripcionChecklist(el, texto) {
    const raw = String(texto || '').trim();
    if (!raw) { el.innerHTML = ''; return; }
    const partes = raw.split(/\.\s+/).map(s => s.trim()).filter(Boolean);
    if (partes.length <= 1) {
        el.innerHTML = `<p class="dd-intro">${escapeHtml(raw)}</p>`;
        return;
    }
    const intro = partes[0].replace(/\.$/, '') + '.';
    const bullets = partes.slice(1)
        .map(s => s.replace(/\.$/, ''))
        .filter(Boolean)
        .map(s => `<li><span class="dd-check">✓</span>${escapeHtml(s)}</li>`)
        .join('');
    el.innerHTML = `<p class="dd-intro">${escapeHtml(intro)}</p>` + (bullets ? `<ul class="dd-list">${bullets}</ul>` : '');
}

let _detalleCountdownInterval = null;

function abrirDetalleProducto(id) {

    const p = productos.find(prod => prod.id === id);
    if (!p) {
        console.warn('Producto no encontrado:', id);
        return;
    }
    
    if (typeof tmTrackVista === 'function') tmTrackVista(id); // 📊 Analytics
    if (typeof actualizarVisibilidadBannerOferta === 'function') actualizarVisibilidadBannerOferta(false);
    // Yan 2026-12-23 09:08: «si le doy atrás sale de la página, no vuelve
    // a los productos». Causa: entrando por enlace directo (#producto-id)
    // el hash ya coincide y no se hacia pushState, asi que no habia
    // entrada del catalogo en el historial y Atras salia del sitio.
    // Entrada directa: la entrada actual se convierte en la base
    // (catalogo, sin hash ni ?producto=) y se empuja la del producto;
    // Atras cae en el catalogo y el popstate cierra el modal. Desde el
    // catalogo se empuja como antes. Si el modal ya esta abierto con
    // este producto (reintentos del deep link) no se toca el historial.
    const _modalYaAbierto = _detalleProductoActual && String(_detalleProductoActual.id) === String(id)
        && document.getElementById('productDetailModal')
        && !document.getElementById('productDetailModal').classList.contains('hidden');
    _detalleProductoActual = p;
    if (!_modalYaAbierto) {
        try {
            const _hashProd = '#producto-' + id;
            const _st = history.state;
            const _enEntradaProducto = location.hash === _hashProd && _st && String(_st.modalProducto) === String(id);
            if (!_enEntradaProducto) {
                if (location.hash === _hashProd || /[?&](producto|p)=/.test(location.search)) {
                    const _u = new URL(location.href);
                    _u.hash = '';
                    _u.searchParams.delete('producto');
                    _u.searchParams.delete('p');
                    history.replaceState({ initial: true }, '', _u.pathname + _u.search);
                }
                history.pushState({ modalProducto: id }, '', _hashProd);
            }
        } catch (e) {}
    }
    
    // SEO dinámico: actualizar meta tags para este producto
    if (typeof actualizarSEOPorProducto === 'function') {
        actualizarSEOPorProducto(p);
    }

    // Nombre
    // Título de la ficha: ícono de línea en lugar del emoji + acento naranja
    // en las dos últimas palabras (aquí sí, el título es el ancla visual del
    // modal). tmNombreHTML escapa el texto; los paths del SVG son constantes.
    const _dpn = document.getElementById('detailProductName');
    if (typeof tmNombreHTML === 'function') _dpn.innerHTML = tmNombreHTML(p.nombre, { acento: false });
    else _dpn.textContent = p.nombre;

    // Imagen + galería (reset zoom)
    const img = document.getElementById('detailProductImage');
    const _imagenesDetalle = obtenerImagenesProducto(p);
    img.src = _imagenesDetalle[0] || p.imagen || '';
    img.alt = p.nombre;
    _resetZoomPan(img);
    renderizarGaleriaDetalle(p);

    // Categoría y subcategoría
    // Mismo ícono de línea que la tarjeta de categoría. obtenerIconoCategoriaSVG
    // devuelve SVG de constantes propias; el nombre sí se escapa.
    const _catDisplay = {'ENERGIA':'ENERGÍA','UTILES':'ÚTILES','SEGURIDAD':'SEGURIDAD'}[String(p.categoria || '').toUpperCase()] || p.categoria;
    document.getElementById('detailProductCategory').innerHTML =
        obtenerIconoCategoriaSVG(p.categoria) + ' ' + escapeHtml(_catDisplay);
    const subEl = document.getElementById('detailSubcategoria');
    if (p.subcategoria && p.subcategoria !== 'Todas') {
        subEl.textContent = '· ' + p.subcategoria;
        subEl.style.display = 'inline';
    } else {
        subEl.style.display = 'none';
    }

    // Agotado: sin badges de hype (ni descuento ni destacado)
    const _agotadoModal = safeNum(p.stock) === 0;

    // Descuento badge
    const badge = document.getElementById('detailProductBadge');
    const _hasPrecioOrig = p.precioOriginal > 0 && parseFloat(p.precioOriginal) > parseFloat(p.precioActual);
    badge.style.display = (_hasPrecioOrig && !_agotadoModal) ? 'inline-block' : 'none';
    if (_hasPrecioOrig) {
        // El mockup comunica el descuento en porcentaje; se calcula desde
        // los precios reales cuando el producto no trae p.descuento.
        const _pctDescuento = safeNum(p.descuento) > 0
            ? Math.round(safeNum(p.descuento))
            : Math.round((1 - parseFloat(p.precioActual) / parseFloat(p.precioOriginal)) * 100);
        badge.textContent = `-${Math.max(0, _pctDescuento)}%`;
    }

    // Más vendido badge (solo si hay stock)
    const hotBadge = document.getElementById('detailMasVendidoBadge');
    hotBadge.style.display = ((p.masVendido === true || p.masVendido === 'true') && !_agotadoModal) ? 'block' : 'none';

    // Badge "recién llegado" — mismo criterio que las cards (esProductoNuevo, 7 días)
    const nuevoBadgeEl = document.getElementById('detailNuevoBadge');
    if (nuevoBadgeEl) {
        const _esNuevo = (typeof esProductoNuevo === 'function') && esProductoNuevo(p) && !_agotadoModal;
        nuevoBadgeEl.style.display = _esNuevo ? 'inline-flex' : 'none';
    }

    // Precio
    const precioOriginal = p.descuento > 0
        ? (p.precioActual / (1 - p.descuento / 100))
        : null;
    // NOTA: el bloque que actualiza #detailPriceOriginal está abajo (después de
    // este comentario) y siempre gana. El cálculo de precioOriginal se mantiene
    // por si descuento > 0 (para badge "Ahorras $X"). El antiguo bloque que
    // escribía aquí en #detailPriceOriginal se eliminó (era código muerto).
    // Precio en modal con tachado real
const _detailPrecioEl = document.getElementById('detailPriceActual');
const _detailPrecioOldEl = document.getElementById('detailPriceOriginal');
const _detailPrecioMNEl = document.getElementById('detailPriceMN');
// USD siempre visible en el modal — $ y USD chicos, número grande (acento tipográfico)
const _esMN = (typeof tmEsMN === 'function') && tmEsMN(p);
   const precioUnit = precioPorCantidad(p, _detalleCantidad);
if (_detailPrecioEl) {
    // En un producto de precio fijo en MN el número va sin decimales y con
    // separador de miles: "13,760" se lee, "13760.00" no.
    _detailPrecioEl.innerHTML = _esMN
        ? `<span class="dp-num">${tmMN(Number(precioUnit||0))}</span><span class="dp-cur">MN</span>`
        : `<span class="dp-sym">$</span><span class="dp-num">${Number(precioUnit||0).toFixed(2).replace(/\.00$/, '')}</span><span class="dp-cur">USD</span>`;
}
const _hasPrecioOrigLinea = p.precioOriginal > 0 && parseFloat(p.precioOriginal) > parseFloat(p.precioActual);
if (_detailPrecioOldEl) {
    if (_hasPrecioOrigLinea) {
        // El detalle enseña el precio grande siempre en USD (con el "≈ MN" al
        // lado), así que el de antes va en la misma moneda que ese, no en la
        // del conmutador. Un producto de precio fijo en MN lleva el suyo.
        _detailPrecioOldEl.removeAttribute('data-usd-antes');
        _detailPrecioOldEl.textContent = 'Antes ' + (tmEsMN(p) ? tmPrecioAntesTexto(p) : '$' + Math.round(Number(p.precioOriginal) || 0));
        _detailPrecioOldEl.style.display = 'inline';
    } else {
        _detailPrecioOldEl.style.display = 'none';
    }
}
// Equivalente MN dinámico — en la misma línea que "Antes $X" (separador "·" solo si hay ambos)
if (_detailPrecioMNEl) {
    const _tasaModal = typeof getTasaMNPara === 'function'? getTasaMNPara(p): (typeof getTasaMN === 'function'? getTasaMN(): 0);
    // El "≈ N MN" es la conversión del precio en USD. En un producto que YA
    // está en MN sobra —y engañaría, porque insinuaría que el de arriba es otra
    // moneda—, así que se oculta.
    if (_esMN) {
        _detailPrecioMNEl.style.display = 'none';
    } else if (_tasaModal > 0) {
        const _mnTxt = `≈ ${tmMN(precioUnit * _tasaModal)} CUP`;
        _detailPrecioMNEl.textContent = _mnTxt;
        _detailPrecioMNEl.style.display = 'inline';
    } else {
        _detailPrecioMNEl.style.display = 'none';
    }
}

    // Countdown: solo si ESTE producto es el de la oferta activa configurada por el admin
    const _cdWrap = document.getElementById('detailCountdown');
    if (_detalleCountdownInterval) { clearInterval(_detalleCountdownInterval); _detalleCountdownInterval = null; }
    if (_cdWrap) {
        const _cd = (typeof getActiveCountdown === 'function') ? getActiveCountdown() : null;
        if (_cd && String(_cd.productId) === String(p.id) && typeof renderCountdownHtml === 'function') {
            const _cdHtml = renderCountdownHtml(p.id);
            if (_cdHtml) {
                _cdWrap.innerHTML = _cdHtml;
                _cdWrap.style.display = 'block';
                const pad = n => String(n).padStart(2, '0');
                const _tick = () => {
                    const rem = Math.max(0, _cd.endTime - Date.now());
                    const hEl = _cdWrap.querySelector('#cd_h_' + p.id);
                    const mEl = _cdWrap.querySelector('#cd_m_' + p.id);
                    const sEl = _cdWrap.querySelector('#cd_s_' + p.id);
                    if (hEl) hEl.textContent = pad(Math.floor(rem / 3600000));
                    if (mEl) mEl.textContent = pad(Math.floor((rem % 3600000) / 60000));
                    if (sEl) sEl.textContent = pad(Math.floor((rem % 60000) / 1000));
                    if (rem <= 0 && _detalleCountdownInterval) {
                        clearInterval(_detalleCountdownInterval);
                        _detalleCountdownInterval = null;
                        _cdWrap.style.display = 'none';
                    }
                };
                _tick();
                _detalleCountdownInterval = setInterval(_tick, 1000);
            } else {
                _cdWrap.style.display = 'none';
            }
        } else {
            _cdWrap.style.display = 'none';
        }
    }

    // #detailAhorroBadge ("Ahorras $X") ya no se puebla: es el mismo dato que
    // ya muestran el badge de la esquina de la foto ("-$X") y "Antes $X" en la
    // línea del precio — mostrarlo también acá era repetir el mismo número 3
    // veces. El elemento queda oculto en el HTML por si se reutiliza.

    // Stock
    const stockEl = document.getElementById('detailProductStock');
    const _stockN = safeNum(p.stock);
    if (_stockN === 0) {
        stockEl.innerHTML = '<span style="color:#e74c3c;font-weight:700;">❌ Sin stock</span>';
    } else if (_stockN <= 3) {
        stockEl.innerHTML = `<span style="color:#e67e22;font-weight:700;">⚠️ ¡Últimas ${_stockN} unidades!</span>`;
    } else {
        stockEl.innerHTML = `<span>${tmIcoUI('📦')} ${_stockN} disponibles</span>`;
    }
    stockEl.classList.toggle('stock-bajo', _stockN > 0 && _stockN <= 3);
    document.getElementById('detailStockBarFill').style.width =
        _stockN === 0 ? '0%' : `${Math.min(100, Math.max(8, (_stockN / 20) * 100))}%`;

    // Selector de cantidad — reset a 1, tope = stock, oculto si agotado
    _detalleMaxStock = Math.max(1, _stockN);
    _detalleCantidad = 1;
    const _qtyRow = document.getElementById('detailQtyRow');
    if (_qtyRow) {
        _qtyRow.style.display = _stockN > 0 ? 'flex' : 'none';
        const _qtyVal = document.getElementById('detailQtyValue');
        if (_qtyVal) _qtyVal.textContent = '1';
        const _qtyStock = document.getElementById('detailQtyStock');
        if (_qtyStock) _qtyStock.innerHTML = (_stockN > 0 && _stockN <= 5) ? `${tmIcoUI('📦')} Solo quedan <b>${_stockN}</b> ${_stockN === 1 ? 'unidad' : 'unidades'}` : '';
        const _qtyMenos = _qtyRow.querySelector('.detail-qty-stepper button:first-child');
        const _qtyMas   = _qtyRow.querySelector('.detail-qty-stepper button:last-child');
        if (_qtyMenos) _qtyMenos.disabled = true;
        if (_qtyMas)   _qtyMas.disabled   = _stockN <= 1;
    }
   _tmPintarPreciosDetalle();
   _tmPintarTramosDetalle();

    // Badges extra: usado (devolución se movió a la tarjeta de confianza de arriba,
    // #detailTrustBadges — mostrarla acá también sería repetir el mismo dato dos veces)
    const extBadges = document.getElementById('detailExtraBadges');
    let badges = '';
    if (p.usado) badges += `<span class="detail-badge-tag dtag-usado">♻️ Producto usado</span>`;
    extBadges.innerHTML = badges;

    // Specs como tabla prolija (etiqueta | valor), estilo ficha técnica.
    // Campo 'specs' del producto — si el admin escribió "Etiqueta: Valor"
    // (ej. "Voltaje: 12.8V") se arma la fila de 2 columnas; si escribió solo
    // el valor (ej. "12.8V", formato viejo) se muestra en una fila con
    // ícono, sin romper specs ya cargadas antes de este cambio.
    const specBadgesEl = document.getElementById('detailSpecBadges');
    if (specBadgesEl) {
        const specs = Array.isArray(p.specs) ? p.specs.filter(s => s && String(s).trim()).slice(0, 6) : [];
        const rows = specs.map(s => {
            // El emoji inicial ("⚡ Potencia: 4000W") se cambia por su ícono
            // de línea, igual que en los nombres y las categorías; el resto
            // se parsea como antes.
            const _part = (typeof tmPartirEmoji === 'function')
                ? tmPartirEmoji(s)
                : { emoji: '', texto: String(s).trim() };
            // Sin emoji propio va la viñeta neutra: toda fila lleva ícono y la
            // columna de etiquetas queda alineada. Antes, las specs escritas sin
            // emoji salían sueltas al lado de las que sí lo traían.
            const ico = (typeof tmIconoSVG !== 'function') ? ''
                : (_part.emoji ? tmIconoSVG(_part.emoji, 'tm-ico-spec')
                               : tmIconoDato('tm-ico-spec tm-ico-dato'));
            const str = _part.texto;
            const idx = str.indexOf(':');
            if (idx > 0 && idx < str.length - 1) {
                const label = str.slice(0, idx).trim();
                const value = str.slice(idx + 1).trim();
                return `<li><span class="tm-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg></span><span><b>${escapeHtml(label)}:</b> ${escapeHtml(value)}</span></li>`;
            }
            return `<li><span class="tm-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg></span><span>${escapeHtml(str)}</span></li>`;
        });
        // Garantía se muestra en la tarjeta de confianza de arriba (#detailTrustBadges) — no repetir acá.
        if (rows.length > 0) {
            specBadgesEl.className = 'detail-spec-badges tm-feat';
            specBadgesEl.innerHTML = '<h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>CARACTERÍSTICAS PRINCIPALES</h3><ul>' + rows.join('') + '</ul>';
            specBadgesEl.style.display = 'block';
        } else {
            specBadgesEl.innerHTML = '';
            specBadgesEl.style.display = 'none';
        }
    }

    // ── Ficha ampliada ────────────────────────────────────────────────
    // Cuatro bloques opcionales del producto. Cada uno se oculta si el
    // producto no lo trae, así que un catálogo a medio cargar no muestra
    // secciones vacías. El emoji inicial de una etiqueta se cambia por su
    // ícono de línea, igual que en las specs.
    function _tmIcoDe(txt) {
        const p = (typeof tmPartirEmoji === 'function')
            ? tmPartirEmoji(txt) : { emoji: '', texto: String(txt || '').trim() };
        const ico = (typeof tmIconoSVG !== 'function') ? ''
            : (p.emoji ? tmIconoSVG(p.emoji, 'tm-ico-spec')
                       : tmIconoDato('tm-ico-spec tm-ico-dato'));
        return { ico: ico, texto: p.texto };
    }
    // A partir de aquí el bloque se pliega. Por debajo, un botón de "ver más"
    // para tres filas estorba más de lo que ahorra.
    const _TMF_PLEGAR_DESDE = 5;

    function _tmPintarBloque(id, filas, titulo, armar, plegable) {
        const el = document.getElementById(id);
        if (!el) return;
        const lista = Array.isArray(filas) ? filas.filter(Boolean) : [];
        if (!lista.length) { el.innerHTML = ''; el.style.display = 'none'; return; }

        // El modal medía 4717px en un teléfono de 915: cinco pantallas por
        // debajo del botón de Pedir. Se pliega todo menos la ficha técnica,
        // que es el dato duro —el que el cliente entra a comprobar— y va
        // siempre abierta. El contenido sigue en el DOM —solo se oculta— para
        // no esconderlo de los lectores de pantalla ni del buscador.
        if (plegable && lista.length >= _TMF_PLEGAR_DESDE) {
            el.innerHTML =
                '<button type="button" class="tmf-cab" aria-expanded="false" data-tmf-plegar>' +
                    '<span class="tmf-cab-txt">' + titulo + '</span>' +
                    '<span class="tmf-cab-n">' + lista.length + '</span>' +
                    '<svg class="tmf-cab-v" viewBox="0 0 24 24" aria-hidden="true">' +
                        '<path d="M6 9l6 6 6-6"/></svg>' +
                '</button>' +
                '<div class="tmf-cuerpo" hidden>' + armar(lista) + '</div>';
        } else {
            el.innerHTML = '<h4>' + titulo + '</h4>' + armar(lista);
        }
        el.style.display = 'block';
    }

    // Un solo listener delegado en el modal: los bloques se vuelven a pintar
    // con cada producto y enganchar el click en cada uno los iba acumulando.
    if (!window._tmfPlegarListo) {
        window._tmfPlegarListo = true;
        document.addEventListener('click', function (ev) {
            const cab = ev.target && ev.target.closest && ev.target.closest('[data-tmf-plegar]');
            if (!cab) return;
            const abierto = cab.getAttribute('aria-expanded') === 'true';
            cab.setAttribute('aria-expanded', abierto ? 'false' : 'true');
            const cuerpo = cab.nextElementSibling;
            if (cuerpo) cuerpo.hidden = abierto;
        });
    }

    // Repintable: el lite ya no trae ficha/características/ideal/incluye,
    // así que los bloques se pintan con lo que haya y otra vez cuando
    // llegue detalle/<slug>.json (ver la carga de la descripción, abajo).
    const _tmRepintarBloques = () => {
    _tmPintarBloque('detailFicha', p.ficha, 'Ficha técnica', function (filas) {
        return '<div class="tmf-tabla">' + filas.map(function (f) {
            const k = _tmIcoDe(f && f.k);
            const v = String((f && f.v) || '').trim();
            if (!k.texto || !v) return '';
            const nota = String((f && f.nota) || '').trim();
            return '<div class="tmf-r"><span class="tmf-k">' + k.ico + escapeHtml(k.texto) + '</span>'
                 + '<span class="tmf-v">' + escapeHtml(v)
                 + (nota ? '<span class="tmf-n">' + escapeHtml(nota) + '</span>' : '')
                 + '</span></div>';
        }).join('') + '</div>';
    });

    // Una característica puede venir como {t, d} o solo como texto: el catálogo
    // que arma el dueño las escribe como frases sueltas, sin título. Sin este
    // caso, esas frases no se dibujaban y el bloque salía vacío.
    _tmPintarBloque('detailCaracteristicas', p.caracteristicas, 'Características', function (filas) {
        return '<div class="tmf-cars">' + filas.map(function (c) {
            const esTexto = (typeof c === 'string');
            const t = _tmIcoDe(esTexto ? '' : (c && c.t));
            const d = String((esTexto ? c : (c && c.d)) || '').trim();
            if (!d) return '';
            if (!t.texto) {
                return '<div class="tmf-c tmf-c-sola"><span class="tmf-d">' + escapeHtml(d) + '</span></div>';
            }
            return '<div class="tmf-c"><span class="tmf-t">' + t.ico + escapeHtml(t.texto) + '</span>'
                 + '<span class="tmf-d">' + escapeHtml(d) + '</span></div>';
        }).join('') + '</div>';
    }, true);

    // La viñeta va como ícono de línea, no como emoji: eran los dos únicos
    // sitios del modal con un emoji a todo color y desentonaban al lado de los
    // 36 íconos de línea del resto. Se pintan aquí y no en CSS con ::before
    // porque el ícono sale del mismo sitio que todos los demás.
    function _tmVineta(emoji) {
        return (typeof tmIconoSVG === 'function')
            ? tmIconoSVG(emoji, 'tmf-vineta') : '';
    }
    function _tmLista(clase, emoji) {
        return function (filas) {
            const ico = _tmVineta(emoji);
            return '<ul class="tmf-lista ' + clase + '">' + filas.map(function (t) {
                return '<li>' + ico + '<span>' + escapeHtml(String(t).trim()) + '</span></li>';
            }).join('') + '</ul>';
        };
    }

    _tmPintarBloque('detailIdealPara', p.idealPara, 'Ideal para', _tmLista('tmf-ideal', '🎯'), true);
    _tmPintarBloque('detailIncluye', p.incluye, 'Qué incluye', _tmLista('tmf-caja', '📦'), true);
    };
    _tmRepintarBloques();

    // Trust badges dinámicos: tarjetas con ícono (envío y pago siempre reales;
    // garantía/devolución solo si el producto los tiene de verdad).
    // La garantía se resume a su duración para que una descripción larga no
    // deforme la tarjeta ni empuje las demás fuera del modal.
    function _tmGarantiaCorta(valor) {
        const raw = String(valor || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const match = raw.match(/\b(\d+(?:[.,]\d+)?)\s*(d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?)\b/i);
        return match ? `${match[1]} ${match[2].toLowerCase()}` : '';
    }
    function _tmTrustIconSvg(kind) {
        const attrs = 'viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
        if (kind === 'shipping') return '<svg ' + attrs + '><rect x="1.5" y="4" width="13" height="12" rx="1.5"/><path d="M14.5 8h4l4 4v4h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
        if (kind === 'warranty') return '<svg ' + attrs + '><path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/><path d="m8.5 12 2.2 2.2 4.8-5"/></svg>';
        if (kind === 'return') return '<svg ' + attrs + '><path d="M9 7H4l3-3"/><path d="M4 7a8 8 0 0 1 14 5"/><path d="M15 17h5l-3 3"/><path d="M20 17a8 8 0 0 1-14-5"/></svg>';
        return '<svg ' + attrs + '><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/></svg>';
    }
    const trustBadgesEl = document.getElementById('detailTrustBadges');
    if (trustBadgesEl) {
        const cards = [
            { ic: _tmTrustIconSvg('shipping'), t: 'Mensajería Habana', s: '' },
            { ic: _tmTrustIconSvg('payment'), t: 'Pago al recibir', s: '' }
        ];
        const _garantiaCorta = _tmGarantiaCorta(p.garantia);
        if (_garantiaCorta) {
            cards.push({ ic: _tmTrustIconSvg('warranty'), t: 'Garantía', s: escapeHtml(_garantiaCorta) });
        }
        if (p.devolucion === true) {
            cards.push({ ic: _tmTrustIconSvg('return'), t: 'Devolución', s: 'Aceptada' });
        }
        trustBadgesEl.innerHTML = cards.map(c =>
            '<div class="detail-trust-card"><span class="dtc-ic">' + c.ic + '</span><div class="dtc-tx"><b>' + c.t + '</b><small>' + c.s + '</small></div></div>'
        ).join('');
        trustBadgesEl.style.display = 'grid';
        // Desde tablet la ficha va en dos columnas y la de la foto queda con
        // hueco muerto bajo las miniaturas (peor aún si el producto trae una
        // sola imagen). Estas tarjetas lo rellenan. No se puede mover por CSS
        // porque el elemento está anidado dentro de .detail-body, no es hijo
        // directo de la rejilla; de ahí el traslado del nodo.
        try {
            const _esEscritorio = window.matchMedia && window.matchMedia('(min-width:768px)').matches;
            const _foto = document.querySelector('#productDetailModal .detail-image-wrap');
            const _pills = document.querySelector('#productDetailModal .detail-price-card');
            if (_esEscritorio && _foto) {
                _foto.appendChild(trustBadgesEl);
                trustBadgesEl.classList.add('dtb-en-foto');
            } else if (_pills && _pills.parentNode) {
                // Volver a su sitio original (por si se abrió antes en escritorio)
                _pills.after(trustBadgesEl);
                trustBadgesEl.classList.remove('dtb-en-foto');
            }
        } catch (e) { /* si algo falla, se queda donde estaba */ }
    }

    // Descripción
    // Descripción: usar textContent preserva saltos de línea con CSS white-space
    // Descripción — misma frase real del admin, separada en intro + lista con
    // checks (estilo mockup) en vez de un párrafo plano. Es solo formato: no
    // se agrega ni un carácter que el admin no haya escrito.
    // OPT 3G: el detalle no viene en productos-lite.json; fetch on-demand.
    const descEl = document.getElementById('detailProductDescription');
    if (p.descripcion) {
        _renderDescripcionChecklist(descEl, p.descripcion);
    } else {
        descEl.textContent = 'Cargando descripción…';
    }
    // El lite ya no trae el detalle (descripcion/ficha/características/
    // ideal/incluye/seo*): se pide la ficha de ESTE producto
    // (detalle/<slug>.json, ~2,6 KB) en vez de productos.json entero
    // (665 KB) como se hacía antes solo para la descripción.
    if (!p.descripcion || !Array.isArray(p.ficha)) {
        (async () => {
            try {
                let fp = null;
                if (p.slug) {
                    const res = await fetch('detalle/' + encodeURIComponent(p.slug) + '.json', { cache: 'no-cache' });
                    if (res.ok) fp = await res.json();
                }
                if (!fp || String(fp.id) !== String(p.id)) {
                    // Respaldo (ficha aún no generada o slug cambiado):
                    // el catálogo entero, como antes.
                    const res = await fetch('productos.json', { cache: 'no-cache' });
                    if (!res.ok) throw new Error('no ok');
                    const full = await res.json();
                    fp = full.find(x => String(x.id) === String(p.id)) || null;
                }
                if (fp) {
                    ['descripcion', 'ficha', 'caracteristicas', 'idealPara',
                     'incluye', 'seoTitle', 'seoDescription'].forEach(k => {
                        if (fp[k] !== undefined && p[k] === undefined) p[k] = fp[k];
                    });
                    if (p.descripcion) _renderDescripcionChecklist(descEl, p.descripcion);
                    else descEl.textContent = '';
                    _tmRepintarBloques();
                } else if (!p.descripcion) {
                    descEl.textContent = '';
                }
            } catch(e) {
                if (!p.descripcion) descEl.textContent = '';
            }
        })();
    }

    // Botón comprar (estilo WhatsApp "Pedir")
    const buyBtn = document.getElementById('detailBuyBtn');
    buyBtn.disabled = p.stock === 0;
    if (p.stock === 0) {
        buyBtn.innerHTML = '❌ Sin stock';
        // Añadir botón "Avisarme cuando vuelva" si no existe
        let avisarBtn = document.getElementById('detailAvisarBtn');
        if (!avisarBtn) {
            avisarBtn = document.createElement('button');
            avisarBtn.id = 'detailAvisarBtn';
            avisarBtn.style.cssText = 'width:100%;margin-top:10px;padding:14px;border-radius:16px;border:none;background:linear-gradient(135deg,#f5a623,#e8701e);color:white;font-size:15px;font-weight:800;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:filter .2s;';
            avisarBtn.innerHTML = tmIcoUI('🔔') + ' Avísame';
            // Insertar DEBAJO de la fila de acción (no dentro de ella)
            const _ctaRow = document.getElementById('detailCtaRow') || buyBtn.parentNode;
            _ctaRow.parentNode.insertBefore(avisarBtn, _ctaRow.nextSibling);
            avisarBtn.onclick = () => suscribirAvisoStock(p.id, p.nombre);
        }
        // Verificar si ya está suscrito
        _verificarSuscripcionAviso(p.id);
    } else {
        buyBtn.innerHTML = `
            <span class="btn-pedir-wa-icon">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="white" xmlns="http://www.w3.org/2000/svg">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                </svg>
            </span>
            <span class="btn-pedir-wa-text">Pedir</span>
        `;
        // Quitar botón avisar si existe y hay stock
        const avisarBtn = document.getElementById('detailAvisarBtn');
        if (avisarBtn) avisarBtn.remove();
    }
    buyBtn.onclick = () => contactarProducto(p.nombre);

    // CTA fija abajo del modal — mismo precio y mismo estado (stock) que el
    // botón principal, solo que siempre visible al hacer scroll por la descripción/reseñas.
    const stickyCta = document.getElementById('detailStickyCta');
    if (stickyCta) {
        const stickyPrice = document.getElementById('detailStickyPrice');
        const stickyPriceSub = document.getElementById('detailStickyPriceSub');
        const stickyBuyBtn = document.getElementById('detailStickyBuyBtn');
        const stickyBuyText = document.getElementById('detailStickyBuyText');
        // Un producto con precio fijo en MN se muestra en MN: «$280.00 ≈ 267.400 MN»
        // leía 267 mil pesos por un cable de 280.
        const _stickyMN = p.moneda === 'MN';
       const _stickyTotal = precioPorCantidad(p, _detalleCantidad) * _detalleCantidad;
        if (stickyPrice) stickyPrice.textContent = _stickyMN ? `${tmMN(_stickyTotal)} MN` : `$${Number(_stickyTotal || 0).toFixed(2)}`;
        if (stickyPriceSub) {
            const _tasaSticky = typeof getTasaMNPara === 'function'? getTasaMNPara(p): (typeof getTasaMN === 'function'? getTasaMN(): 0);
            stickyPriceSub.textContent = (!_stickyMN && _tasaSticky > 0) ? `≈ ${tmMN(_stickyTotal * _tasaSticky)} CUP` : '';
        }
        if (stickyBuyText) { if (p.stock === 0) stickyBuyText.innerHTML = tmIcoUI('🔔') + ' Avísame'; else stickyBuyText.textContent = 'Pedir'; }
        if (stickyBuyBtn) {
            stickyBuyBtn.disabled = false;
            stickyBuyBtn.classList.toggle('dsc-buy-btn-agotado', p.stock === 0);
            stickyBuyBtn.onclick = p.stock === 0
                ? () => suscribirAvisoStock(p.id, p.nombre)
                : () => contactarProducto(p.nombre);
        }
        const stickyWaIcon = document.getElementById('detailStickyWaIcon');
        if (stickyWaIcon) stickyWaIcon.style.display = p.stock === 0 ? 'none' : '';
        stickyCta.style.display = 'flex';
    }
    // La tasa puede llegar despues de abrir (config.json): repintar
    // precios para que arriba y pie nunca queden con tasas distintas.
    [700, 2200].forEach(function (ms) {
        setTimeout(function () {
            if (_detalleProductoActual && String(_detalleProductoActual.id) === String(p.id)) _tmPintarPreciosDetalle();
        }, ms);
    });

    // Productos relacionados: primero recomendaciones IA guardadas, luego misma categoría.
    const recIds = Array.isArray(p.recomendados) ? p.recomendados.map(String) : [];
    const recIA = recIds
        .map(id => productos.find(x => String(x.id) === id))
        .filter(x => x && x.id !== p.id);
    const fallbackRel = productos
        .filter(x => x.id !== p.id && x.categoria === p.categoria && !recIds.includes(String(x.id)))
        .sort((a, b) => (b.stock > 0 ? 1 : 0) - (a.stock > 0 ? 1 : 0));
    const relacionados = [...recIA, ...fallbackRel].slice(0, 4);
    const relSection = document.getElementById('detailRelacionados');
    const relGrid    = document.getElementById('detailRelacionadosGrid');
    if (relacionados.length > 0) {
        const upsellNote = p.upsellText ? `<div class="rel-upsell-note" style="grid-column:1/-1;font-size:12px;color:#C9A96E;background:rgba(201,169,110,.08);border:1px solid rgba(201,169,110,.18);border-radius:10px;padding:10px 12px;margin-bottom:4px;">💡 ${escapeHtml(p.upsellText)}</div>` : '';
        // Reutiliza el mismo constructor de tarjeta que la grilla principal
        // (tm-ui.src.js, expuesto como window._tmCrearCard) para que estas
        // tarjetas se vean idénticas a las nuevas, sin duplicar el markup.
        const cardsHtml = typeof window._tmCrearCard === 'function'
            ? relacionados.map(r => window._tmCrearCard(r, { lazy: true }).outerHTML).join('')
            : '';
        relGrid.innerHTML = upsellNote + cardsHtml;
        relSection.style.display = 'block';
    } else {
        relSection.style.display = 'none';
    }

    // Reseñas
    renderizarResenas(p.id);
    document.getElementById('formResena').style.display = 'none';
    const btnResena = document.getElementById('btnAgregarResena');
    if (btnResena) btnResena.textContent = '+ Agregar reseña';
    _estrellasSeleccionadas = 0;
    setEstrellas(0);

    // Historial de vistas
    registrarVisto(p.id);

    // Contador de vistas — local primero, Firebase en segundo plano
    (function() {
        const vDiv = document.getElementById('detailPersonasViendo');
        if (!vDiv) return;
        const prodId = p.id;
        const local = obtenerVistasProd(prodId) || 0;
        if (local > 0) {
            vDiv.style.display = 'flex';
            vDiv.innerHTML = '<span class="pv-inner"><svg class="tm-ico tm-ico-ui pv-eye-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg><strong>' + local.toLocaleString() + '</strong> personas vieron este producto</span>';
        }
        (async () => {
            try {
                const cfg = tmParseObject(localStorage.getItem('firebaseConfig'));
                const base = cfg.databaseURL || (cfg.projectId ? 'https://' + cfg.projectId + '-default-rtdb.firebaseio.com' : null);
                if (!base) return;
                const res = await fetch(base + '/analytics/vistas/' + String(prodId) + '/count.json');
                if (!res.ok) return;
                const cnt = await res.json();
                if (typeof cnt !== 'number' || cnt <= 0) return;
                const el = document.getElementById('detailPersonasViendo');
                if (el) {
                    el.style.display = 'flex';
                    el.innerHTML = '<span class="pv-inner"><svg class="tm-ico tm-ico-ui pv-eye-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg><strong>' + cnt.toLocaleString() + '</strong> personas vieron este producto</span>';
                }
            } catch(e) {}
        })();
    })();

    // Botón carrito en el modal — ícono en la fila de acción (junto al corazón y Pedir)
    const detailBuyRow = document.getElementById('detailBuyBtn');
    const ctaRow = document.getElementById('detailCtaRow');
    if (detailBuyRow && ctaRow) {
        let cartRowEl = document.getElementById('detailCartBtn');
        if (!cartRowEl) {
            cartRowEl = document.createElement('button');
            cartRowEl.id = 'detailCartBtn';
            cartRowEl.type = 'button';
            // Insertar antes del botón Pedir, en SU padre real: en el modal
            // nuevo Pedir vive dentro de .detail-actions-row, no es hijo
            // directo de #detailCtaRow; insertBefore sobre ctaRow lanzaba
            // NotFoundError y el modal nunca llegaba a abrirse.
            detailBuyRow.parentNode.insertBefore(cartRowEl, detailBuyRow);
        } else if (cartRowEl.parentNode !== detailBuyRow.parentNode) {
            detailBuyRow.parentNode.insertBefore(cartRowEl, detailBuyRow);
        }
        // Sin stock: no se puede agregar al carrito → ocultar
        if (p.stock === 0) {
            cartRowEl.style.display = 'none';
        } else {
            cartRowEl.style.display = '';
            const enCarro = carrito.some(x => x.id === p.id);
            cartRowEl.className = 'detail-add-cart' + (enCarro ? ' en-carrito' : '');
            _tmSyncDetalleCart(cartRowEl, enCarro);
            cartRowEl.title = enCarro ? 'En el carrito — ver carrito' : 'Agregar al carrito';
            cartRowEl.setAttribute('aria-label', cartRowEl.title);
            cartRowEl.onclick = () => {
                if (carrito.some(x => x.id === p.id)) {
                    cerrarDetalleModal();
                    abrirCarrito();
                } else {
                    agregarAlCarrito(p.id, _detalleCantidad, cartRowEl);
                    cartRowEl.className = 'detail-add-cart en-carrito';
                    _tmSyncDetalleCart(cartRowEl, true);
                    cartRowEl.title = 'En el carrito — ver carrito';
                }
            };
        }
    }

    // Estado del corazón de favoritos en el modal
    const favBtn = document.getElementById('detailFavBtn');
    if (favBtn) {
        const liked = (typeof wishlist !== 'undefined' && Array.isArray(wishlist)) && wishlist.includes(String(p.id));
        _tmSyncDetalleFav(favBtn, liked);
    }

    // Abrir modal
    const modal = document.getElementById('productDetailModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.style.removeProperty('display');
    // Entrada con transform+opacity en vez de aparecer en seco: se fuerza un
    // reflow para que el navegador pinte el estado inicial (scale .96/opacity 0)
    // antes de agregar la clase que dispara la transición al estado final.
    modal.classList.remove('modal-show');
    void modal.offsetWidth;
    requestAnimationFrame(() => { modal.classList.add('modal-show'); });
    document.body.style.overflow = 'hidden';
    // Scroll al top para que el usuario vea el producto desde el inicio
    // La tarjeta completa es el contenedor que hace scroll en el diseño v4.
    const detailScroll = modal.querySelector('.detail-modal-content') || modal.querySelector('.detail-body');
    modal.scrollTop = 0;
    if (detailScroll) detailScroll.scrollTop = 0;
    document.body.classList.remove('tm-barra-cubierta');
    // Yan 17:54 v4: dentro del modal no hay barra inferior y el scroll
    // es del contenido en bloque. Inline !important: ninguna hoja vieja
    // (flex/grid/overflow heredados) puede pisarlo en el telefono.
    document.body.classList.add('tm-modal-producto');
    var _barra = document.getElementById('tmBarra');
    if (_barra) _barra.style.setProperty('display', 'none', 'important');
    _tmVigilarMaxEnModal();
    if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) {
        // Yan 18:59 v5: desplaza el modal completo; el contenido va
        // estatico. Inline !important contra cualquier hoja vieja.
        modal.style.setProperty('display', 'block', 'important');
        modal.style.setProperty('overflow-y', 'auto', 'important');
        modal.style.setProperty('overflow-x', 'hidden', 'important');
        modal.style.setProperty('touch-action', 'pan-y', 'important');
        modal.style.setProperty('transform', 'none', 'important');
        if (detailScroll) {
            detailScroll.style.setProperty('display', 'block', 'important');
            detailScroll.style.setProperty('position', 'static', 'important');
            detailScroll.style.setProperty('height', 'auto', 'important');
            detailScroll.style.setProperty('min-height', '100%', 'important');
            detailScroll.style.setProperty('max-height', 'none', 'important');
            detailScroll.style.setProperty('overflow', 'visible', 'important');
            detailScroll.style.setProperty('touch-action', 'pan-y', 'important');
            detailScroll.style.setProperty('transform', 'none', 'important');
            detailScroll.scrollTop = 0;
        }
        modal.scrollTop = 0;
    }
    var _sk = document.getElementById('detailSkeleton');
    if (_sk) _sk.classList.add('hide');
    requestAnimationFrame(() => { modal.scrollTop = 0; if (detailScroll) detailScroll.scrollTop = 0; });
    if (typeof tmAbrirFocusTrap === 'function') tmAbrirFocusTrap(modal);
}


// Yan v6: Max fuera del modal (tapaba Pedir). Inline !important +
// observer por si tm-bot crea la burbuja despues de abrir el producto.
var _tmMaxObserver = null;
function _tmOcultarMaxEnModal() {
    document.querySelectorAll('#tmBotBubble,.tm-bot-bubble,.tm-bot-label,#tmBotWelcome,.tm-bot-welcome').forEach(function (el) {
        el.style.setProperty('display', 'none', 'important');
        el.style.setProperty('visibility', 'hidden', 'important');
        el.style.setProperty('pointer-events', 'none', 'important');
    });
}
function _tmVigilarMaxEnModal() {
    _tmOcultarMaxEnModal();
    if (_tmMaxObserver || typeof MutationObserver === 'undefined') return;
    _tmMaxObserver = new MutationObserver(function () {
        if (document.body.classList.contains('tm-modal-producto')) _tmOcultarMaxEnModal();
    });
    _tmMaxObserver.observe(document.body, { childList: true });
}
function _tmRestaurarMaxTrasModal() {
    if (_tmMaxObserver) { _tmMaxObserver.disconnect(); _tmMaxObserver = null; }
    document.querySelectorAll('#tmBotBubble,.tm-bot-bubble,.tm-bot-label,#tmBotWelcome,.tm-bot-welcome').forEach(function (el) {
        ['display','visibility','pointer-events'].forEach(function (prop) { el.style.removeProperty(prop); });
    });
}

function cerrarDetalleModal() {
    if (_detalleCountdownInterval) { clearInterval(_detalleCountdownInterval); _detalleCountdownInterval = null; }
    // FIX: cerrar panel de compartir si estaba abierto
    var _pcr = document.getElementById('panelCompartirRedes');
    if (_pcr) _pcr.style.display = 'none';

    _resetZoomPan(document.getElementById('detailProductImage'));

    const modal = document.getElementById('productDetailModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('modal-show');
    modal.style.removeProperty('display');
    document.body.style.overflow = '';
    document.body.classList.remove('tm-modal-producto');
    var _barra = document.getElementById('tmBarra');
    if (_barra) _barra.style.removeProperty('display');
    _tmRestaurarMaxTrasModal();
    ['display','overflow-y','overflow-x','touch-action','transform'].forEach(function (prop) { modal.style.removeProperty(prop); });
    var _ds = modal.querySelector('.detail-modal-content');
    if (_ds) ['display','position','top','left','right','bottom','height','min-height','max-height','overflow','overflow-y','overflow-x','touch-action','transform'].forEach(function (prop) { _ds.style.removeProperty(prop); });
    if (typeof tmCerrarFocusTrap === 'function') tmCerrarFocusTrap(modal);
    _detalleProductoActual = null;
    if (typeof actualizarVisibilidadBannerOferta === 'function') {
        actualizarVisibilidadBannerOferta(typeof tmVistaInicioActiva === 'function' ? tmVistaInicioActiva() : true);
    }
    // Limpiar el hash de la URL
    history.replaceState(null, '', window.location.pathname + window.location.search);
    
    // SEO dinámico: restaurar meta tags originales
    if (typeof restaurarSEOOriginal === 'function') {
        restaurarSEOOriginal();
    }
}

let _zoomPanState = null;

function _resetZoomPan(img) {
    if (!img) return;
    if (_zoomPanState) { _zoomPanState.cleanup(); _zoomPanState = null; }
    img.classList.remove('zoomed', 'dragging');
    img.style.transform = '';
    img.style.transition = '';
    const hint = img.parentElement && img.parentElement.querySelector('.detail-zoom-hint');
    if (hint) hint.innerHTML = tmIcoUI('🔍') + ' Toca para ampliar';
}

function _initZoomPan(img) {
    const SCALE = 2.2;
    let tx = 0, ty = 0, startX = 0, startY = 0, startTx = 0, startTy = 0;
    let isDragging = false, hasMoved = false;
    function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
    function maxPan() {
        const wrap = img.parentElement;
        if (!wrap) return { x: 0, y: 0 };
        const iR = img.getBoundingClientRect(), wR = wrap.getBoundingClientRect();
        return { x: Math.max(0, (iR.width * SCALE - wR.width) / 2), y: Math.max(0, (iR.height * SCALE - wR.height) / 2) };
    }
    function applyT(dur) {
        const m = maxPan();
        tx = clamp(tx, -m.x, m.x); ty = clamp(ty, -m.y, m.y);
        img.style.transition = dur ? 'transform ' + dur + 'ms cubic-bezier(.4,0,.2,1)' : 'none';
        img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + SCALE + ')';
    }
    function onMD(e) { isDragging = true; hasMoved = false; startX = e.clientX; startY = e.clientY; startTx = tx; startTy = ty; img.classList.add('dragging'); e.preventDefault(); }
    function onMM(e) { if (!isDragging) return; const dx = e.clientX - startX, dy = e.clientY - startY; if (Math.abs(dx) > 3 || Math.abs(dy) > 3) hasMoved = true; tx = startTx + dx; ty = startTy + dy; applyT(0); }
    function onMU() { isDragging = false; img.classList.remove('dragging'); if (!hasMoved) { _resetZoomPan(img); } else { applyT(150); } }
    function onTS(e) { if (e.touches.length !== 1) return; startX = e.touches[0].clientX; startY = e.touches[0].clientY; startTx = tx; startTy = ty; hasMoved = false; e.preventDefault(); }
    function onTM(e) { if (e.touches.length !== 1) return; const dx = e.touches[0].clientX - startX, dy = e.touches[0].clientY - startY; if (Math.abs(dx) > 5 || Math.abs(dy) > 5) hasMoved = true; tx = startTx + dx; ty = startTy + dy; applyT(0); e.preventDefault(); }
    function onTE() { if (!hasMoved) { _resetZoomPan(img); } else { applyT(150); } }
    img.addEventListener('mousedown', onMD);
    document.addEventListener('mousemove', onMM);
    document.addEventListener('mouseup', onMU);
    img.addEventListener('touchstart', onTS, { passive: false });
    img.addEventListener('touchmove', onTM, { passive: false });
    img.addEventListener('touchend', onTE);
    applyT(300);
    _zoomPanState = { cleanup() { img.removeEventListener('mousedown', onMD); document.removeEventListener('mousemove', onMM); document.removeEventListener('mouseup', onMU); img.removeEventListener('touchstart', onTS); img.removeEventListener('touchmove', onTM); img.removeEventListener('touchend', onTE); } };
}

function toggleZoomImagen(img) {
    if (img.classList.contains('zoomed')) { _resetZoomPan(img); return; }
    img.classList.add('zoomed');
    const hint = img.parentElement && img.parentElement.querySelector('.detail-zoom-hint');
    if (hint) hint.innerHTML = tmIcoUI('🖱') + ' Arrastra · Toca para cerrar';
    _initZoomPan(img);
}

function _initSwipeGaleria(img) {
    if (img._swipeGaleriaInited) return;
    img._swipeGaleriaInited = true;
    let swX = 0, swY = 0;
    img.addEventListener('touchstart', function(e) {
        if (img.classList.contains('zoomed') || e.touches.length !== 1) return;
        swX = e.touches[0].clientX; swY = e.touches[0].clientY;
    }, { passive: true });
    img.addEventListener('touchend', function(e) {
        if (img.classList.contains('zoomed')) return;
        const dx = e.changedTouches[0].clientX - swX, dy = e.changedTouches[0].clientY - swY;
        if (Math.abs(dx) < 40 || Math.abs(dy) > Math.abs(dx) * 0.8) return;
        const thumbs = Array.from(document.querySelectorAll('#detailGalleryThumbs .detail-gallery-thumb'));
        if (thumbs.length < 2) return;
        const idx = thumbs.findIndex(t => t.classList.contains('active'));
        const next = dx < 0 ? (idx + 1) % thumbs.length : (idx - 1 + thumbs.length) % thumbs.length;
        thumbs[next].click();
    }, { passive: true });
}

function abrirPanelCompartir() {
    const panel = document.getElementById('panelCompartirRedes');
    if (!panel) return;
    const visible = panel.style.display !== 'none';
    panel.style.display = visible ? 'none' : 'block';
    document.querySelectorAll('[data-action="abrirPanelCompartir"]').forEach(function (btn) {
        btn.setAttribute('aria-expanded', visible ? 'false' : 'true');
    });
}

// Yan 2026-12-23: la hoja de compartir lleva su X para cerrarla sin
// salir del producto (Atras cierra la ficha entera).
function cerrarPanelCompartir() {
    const panel = document.getElementById('panelCompartirRedes');
    if (!panel) return;
    panel.style.display = 'none';
    document.querySelectorAll('[data-action="abrirPanelCompartir"]').forEach(function (btn) {
        btn.setAttribute('aria-expanded', 'false');
    });
    const abrir = document.querySelector('#productDetailModal .detail-share-float');
    if (abrir) {
        try { abrir.focus({ preventScroll: true }); } catch (e) { abrir.focus(); }
    }
}

function _getShareData() {
    const p = _detalleProductoActual;
    if (!p) return null;
    const url = tmUrlProducto(p);
    const _pa = Number(p.precioActual||0).toFixed(2);
    return {
        nombre: p.nombre,
        precio: _pa,
        texto: '🛍️ *' + p.nombre + '* — $' + _pa + ' USD\n📦 Stock disponible\n👉 ' + url,
        url: url
    };
}

function compartirWhatsApp() {
    const d = _getShareData(); if (!d) return;
    const msg = encodeURIComponent(d.texto);
    window.open(`https://wa.me/?text=${msg}`, '_blank', 'noopener,noreferrer');
}

function compartirFacebook() {
    const d = _getShareData(); if (!d) return;
    const url = encodeURIComponent(d.url);
    window.open(`https://www.facebook.com/sharer/sharer.php?u=${url}&quote=${encodeURIComponent(d.texto)}`, '_blank', 'noopener,noreferrer');
}

function compartirTelegram() {
    const d = _getShareData(); if (!d) return;
    // FIX: eliminada variable msg que no se usaba
    window.open(`https://t.me/share/url?url=${encodeURIComponent(d.url)}&text=${encodeURIComponent(d.texto)}`, '_blank', 'noopener,noreferrer');
}

function compartirTwitter() {
    const d = _getShareData(); if (!d) return;
    const msg = encodeURIComponent(`${d.nombre} — $${d.precio} USD en @TiendaMax 🛍️ ${d.url}`);
    window.open(`https://twitter.com/intent/tweet?text=${msg}`, '_blank', 'noopener,noreferrer');
}

function compartirNativo() {
    const p = _detalleProductoActual;
    if (!p) return;
    const texto = `🛍️ ${p.nombre} — $${Number(p.precioActual||0).toFixed(2)} USD\n📦 Stock disponible\n👉 tiendamax.org`;
    const urlProducto = tmUrlProducto(p);
    if (navigator.share) {
        navigator.share({ title: p.nombre, text: texto, url: urlProducto }).catch(() => {});
    } else {
        navigator.clipboard.writeText(texto + '\n' + urlProducto).then(() => mostrarNotificacion('📤 Texto copiado para compartir'));
    }
}


function copiarLinkProducto() {
    const p = _detalleProductoActual;
    const url = p
        ? tmUrlProducto(p)
        : 'https://tiendamax.org';
    navigator.clipboard.writeText(url).then(() =>
        mostrarNotificacion('🔗 Enlace copiado — ¡listo para compartir!')
    ).catch(() => {
        // Fallback para dispositivos sin clipboard API
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        mostrarNotificacion('🔗 Enlace copiado');
    });
}

let _tmContactandoProducto = false;
function contactarProducto(nombre) {
    // Protección contra doble-clic/doble-tap (común en checkout móvil): sin
    // esto, un segundo toque generaba un segundo pedido y una segunda pestaña
    // de WhatsApp antes de que el usuario notara que el primero ya abrió.
    if (_tmContactandoProducto) return;
    _tmContactandoProducto = true;
    setTimeout(() => { _tmContactandoProducto = false; }, 1500);
    const p = _detalleProductoActual;
    // Cantidad elegida en el modal (tope = stock); por defecto 1
    const cant = p ? Math.max(1, Math.min(safeNum(_detalleCantidad) || 1, safeNum(p.stock) || 1)) : 1;
    const item = p
        ? { id: p.id, nombre: p.nombre, precio: precioPorCantidad(p, cant), moneda: (typeof tmMoneda === 'function') ? tmMoneda(p) : 'USD', antes: parseFloat(p.precioOriginal) || 0, cantidad: cant }
        : { nombre: nombre || 'Producto', precio: 0, cantidad: 1 };
    if (p) tmRegistrarInteresWhatsApp(p, 'detalle');
    // Generar vale/pedido para seguimiento
    const pedidoId = (typeof guardarPedidoCliente === 'function') ? guardarPedidoCliente([item]) : null;
    const msg = _mensajeOrdenWA([item], { pedidoId });
    window.open(`https://wa.me/${getNumeroWhatsApp()}?text=${msg}`, '_blank', 'noopener,noreferrer');
}

// ═══════════════════════════════════════════════════════════
//  🔔 AVISARME CUANDO VUELVA — suscripción a alertas de stock
//  Guarda el FCM token del cliente en /avisos_stock/{productId}/
//  Cuando el admin repone stock, _procesarAvisosStock envía push automáticamente.
// ═══════════════════════════════════════════════════════════

// Suscribir al cliente para recibir aviso cuando el producto vuelva a tener stock
async function suscribirAvisoStock(productId, nombreProducto) {
    try {
        // 1. Obtener FCM token del cliente (si no existe, pedir permiso)
        let fcmToken = localStorage.getItem('fcmToken');
        if (!fcmToken) {
            // Pedir permiso de notificaciones
            if (!('Notification' in window)) {
                mostrarNotificacion('⚠️ Tu navegador no soporta notificaciones', 'error');
                return;
            }
            if (Notification.permission === 'default') {
                const perm = await Notification.requestPermission();
                if (perm !== 'granted') {
                    mostrarNotificacion('⚠️ Necesitas aceptar las notificaciones para recibir el aviso', 'error');
                    return;
                }
            } else if (Notification.permission === 'denied') {
                mostrarNotificacion('⚠️ Las notificaciones están bloqueadas. Actívalas para recibir el aviso.', 'error');
                return;
            }
            // Intentar obtener el token FCM
            if (typeof inicializarFirebaseFCMClient === 'function') {
                const fbCfg = JSON.parse(localStorage.getItem('firebaseConfig') || '{}');
                if (fbCfg.projectId) {
                    await inicializarFirebaseFCMClient(fbCfg);
                    fcmToken = localStorage.getItem('fcmToken');
                }
            }
            if (!fcmToken) {
                // Fallback: usar un ID anónimo (no recibirá push pero se registrará)
                fcmToken = 'anon_' + Date.now() + '_' + Math.random().toString(36).slice(2);
                localStorage.setItem('fcmToken', fcmToken);
            }
        }

        // 1b. Pedir el WhatsApp del cliente para poder avisarle también por mensaje
        // La regla de /lista_espera exige entre 6 y 25 caracteres. Sin validar
        // acá, un número corto salía rechazado con 401 y nadie se enteraba: el
        // fetch de abajo se tragaba el error y el cliente veía "listo".
        let telCliente = '';
        let telInvalido = false;
        try {
            const ingresado = prompt('📲 Déjanos tu WhatsApp y te avisamos apenas vuelva (opcional, ej: 5XXXXXXX):', '');
            if (ingresado) {
                const limpio = String(ingresado).replace(/[^0-9+]/g, '').slice(0, 25);
                if (limpio.length >= 6) telCliente = limpio;
                else telInvalido = true;
            }
        } catch(e) {}

        // 2. Guardar suscripción en Firebase: /avisos_stock/{productId}/{token} = { ts, nombre, tel }
        const fbCfgRaw = localStorage.getItem('firebaseConfig');
        if (!fbCfgRaw) {
            mostrarNotificacion('⚠️ No se pudo conectar con el servidor. Intenta más tarde.', 'error');
            return;
        }
        const fbCfg = JSON.parse(fbCfgRaw);
        const rtdbUrl = fbCfg.databaseURL || ('https://' + fbCfg.projectId + '-default-rtdb.firebaseio.com');
        const res = await fetch(rtdbUrl + '/avisos_stock/' + productId + '/' + encodeURIComponent(fcmToken) + '.json', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token: fcmToken,
                ts: Date.now(),
                producto: nombreProducto
            })
        });

        // El telefono va aparte, a lista_espera, que es .read false. En
        // avisos_stock no cabe: ese nodo estuvo abierto a cualquiera, asi que
        // guardar ahi el WhatsApp del cliente era publicarlo. Ya pide la cuenta
        // del dueno, pero el telefono sigue fuera: cuantos menos sitios lleven
        // datos personales, menos hay que acertar. El admin los sigue
        // recibiendo: al reponer
        // stock, send_notifications.py le manda la lista por push privado.
        if (telCliente) {
            // Clave con azar además de la hora: la regla es "solo si no existe",
            // y dos personas en el mismo milisegundo perdían la segunda entrada.
            const clave = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
            fetch(rtdbUrl + '/lista_espera/' + productId + '/' + clave + '.json', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tel: telCliente, productoId: String(productId), ts: Date.now() })
            }).then(r => {
                // El aviso por push ya quedó guardado; lo que falló es el número.
                // Decirlo es mejor que dejar al cliente esperando un WhatsApp
                // que nunca va a llegar.
                if (!r.ok) {
                    mostrarNotificacion('⚠️ Te avisaremos por notificación, pero tu WhatsApp no se pudo guardar.', 'warning');
                }
            }).catch(() => {
                mostrarNotificacion('⚠️ Te avisaremos por notificación, pero tu WhatsApp no se pudo guardar.', 'warning');
            });
        } else if (telInvalido) {
            mostrarNotificacion('⚠️ Ese WhatsApp no parece válido, así que no lo guardamos. Te avisaremos por notificación.', 'warning');
        }

        if (!res.ok) {
            mostrarNotificacion('⚠️ Error al registrar el aviso. Intenta más tarde.', 'error');
            return;
        }

        // 3. Guardar localmente para saber que ya está suscrito
        const suscripciones = tmParseArray(localStorage.getItem('avisos_stock_suscritos'));
        if (!suscripciones.includes(productId)) {
            suscripciones.push(productId);
            localStorage.setItem('avisos_stock_suscritos', JSON.stringify(suscripciones));
        }

        // 4. Actualizar botón
        const btn = document.getElementById('detailAvisarBtn');
        if (btn) {
            btn.innerHTML = '✅ ¡Te avisaremos cuando vuelva!';
            btn.style.background = 'linear-gradient(135deg,#2ECC71,#27AE60)';
            btn.disabled = true;
            btn.style.cursor = 'default';
        }

        mostrarNotificacion('🔔 ¡Listo! Te avisaremos cuando ' + nombreProducto + ' vuelva a estar disponible', 'success');
    } catch(e) {
        mostrarNotificacion('⚠️ Error: ' + e.message, 'error');
    }
}

// Verificar si el cliente ya está suscrito a avisos de un producto
function _verificarSuscripcionAviso(productId) {
    try {
        const suscripciones = tmParseArray(localStorage.getItem('avisos_stock_suscritos'));
        if (suscripciones.includes(productId)) {
            const btn = document.getElementById('detailAvisarBtn');
            if (btn) {
                btn.innerHTML = '✅ ¡Te avisaremos cuando vuelva!';
                btn.style.background = 'linear-gradient(135deg,#2ECC71,#27AE60)';
                btn.disabled = true;
                btn.style.cursor = 'default';
            }
        }
    } catch(e) {}
}


// Re-renderizar cards al rotar móvil o redimensionar ventana (para que el
// truncado responsive se recalcule con el nuevo ancho de card).
var _tmResizeTimer = null;
window.addEventListener('resize', function() {
    if (_tmResizeTimer) clearTimeout(_tmResizeTimer);
    _tmResizeTimer = setTimeout(function() {
        // El modal solo existe en index.html. En admin.html esto era null y
        // cada cambio de tamaño de ventana (o girar el móvil) lanzaba un
        // TypeError que mataba el resto del manejador.
        var _modal = document.getElementById('productDetailModal');
        if (typeof renderizarProductos === 'function' && !(_modal && _modal.classList.contains('modal-show'))) {
            // Solo re-renderizar si estamos en vista de categoría y no en modal
            var grid = document.getElementById('productosGrid');
            if (grid && grid.offsetParent !== null && grid.children.length > 0) {
                renderizarProductos(true);
            }
        }
    }, 250);
});

// Yan 03:28: la barra inferior (Inicio/Categorías/Carrito/Más) queda por
// encima del modal en móvil (z 2200 > 2100). Al tocarla con un producto
// abierto hay que cerrar el modal primero; si no, Categorías se abre
// detrás y parece que no deja entrar. Captura: corre antes que el
// data-action/onclick de cada botón, que luego hace lo suyo (carrito/menú).
(function () {
    var barra = document.getElementById('tmBarra');
    if (!barra || barra._tmCierraModal) return;
    barra._tmCierraModal = true;
    barra.addEventListener('click', function () {
        var modal = document.getElementById('productDetailModal');
        if (modal && modal.classList.contains('modal-show') && typeof cerrarDetalleModal === 'function') {
            cerrarDetalleModal();
        }
    }, true);
})();

// Yan 2026-12-23 09:08: Atras debe volver a los productos, no salir de
// la pagina. Respaldo del popstate de tm-data: si el historial ya no
// apunta a un producto y el modal sigue abierto, se cierra y queda el
// catalogo. Si apunta a otro producto (relacionado -> Atras) no se
// toca: ese flujo lo resuelve el deep link reabriendo el anterior.
(function () {
    if (window._tmModalPopstate) return;
    window._tmModalPopstate = true;
    window.addEventListener('popstate', function () {
        if (/^#producto-/.test(location.hash || '')) return;
        var modal = document.getElementById('productDetailModal');
        if (modal && !modal.classList.contains('hidden') && typeof cerrarDetalleModal === 'function') {
            cerrarDetalleModal();
        }
    });
})();
