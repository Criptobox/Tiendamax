/* ============================================================
   TiendaMax — Max Bot · cerebro del asistente
   ------------------------------------------------------------
   Este archivo NO se carga con la página: js/tm-bot.js (la burbuja)
   lo inyecta la primera vez que el cliente abre el chat. Así el
   homepage no paga los ~90 KB de base de conocimiento en 3G.

   Qué hace: responde SIN backend. Todo el razonamiento (intención,
   búsqueda, comparativas, cálculos de autonomía, explicaciones
   técnicas) corre en el navegador contra el catálogo real. No hay
   servidor que se pueda caer ni API key que se pueda vencer.

   El catálogo, la tasa, el número de WhatsApp y los favoritos NO se
   copian aquí: se leen en vivo del sitio (el global `productos`,
   getTasaMN(), getNumeroWhatsApp(), wishlist_v1) para que el bot
   nunca conteste con datos viejos.

   NO editar js/tm-bot-cerebro.js — es el minificado. Edita este
   .src.js y corre scripts/minify_js.py + scripts/build_js_bundle.py.
   ============================================================ */
(function(){
  'use strict';

  // ════════════════════════════════════════════════════════════
  //  ADAPTADOR AL SITIO REAL
  //  El prototipo traía el catálogo, la tasa y el WhatsApp
  //  incrustados. Congelarlos aquí significaría que el bot empieza
  //  a mentir el día que el admin cambie un precio, así que todos
  //  esos datos se leen en vivo del sitio en cada respuesta.
  // ════════════════════════════════════════════════════════════

  const SITE_URL = (location.origin && location.origin.indexOf('http') === 0)
    ? location.origin
    : 'https://tiendamax.org';

  // ── Config que puede cambiar sin recargar la página ──
  let WHATSAPP = '5354320170';
  let TASA_BASE_MN = 0;
  let MARGEN_MN = 0;
  let TASA_MN = 0;

  function _refrescarConfig(){
    try {
      WHATSAPP = (typeof getNumeroWhatsApp === 'function')
        ? getNumeroWhatsApp()
        : (localStorage.getItem('whatsappNumero') || '5354320170');
    } catch(e){ WHATSAPP = '5354320170'; }
    try {
      const base = parseFloat(localStorage.getItem('tasaMN') || '0');
      const margen = parseFloat(localStorage.getItem('margenMN'));
      TASA_BASE_MN = base > 0 ? base : 0;
      MARGEN_MN = isNaN(margen) ? 10 : margen;
      // getTasaMN() del sitio ya suma base+margen y devuelve 0 si no hay tasa.
      TASA_MN = (typeof getTasaMN === 'function') ? (getTasaMN() || 0) : (TASA_BASE_MN ? TASA_BASE_MN + MARGEN_MN : 0);
    } catch(e){ TASA_MN = 0; }
  }

  // ── Catálogo en vivo ──────────────────────────────────────
  // El sitio guarda los productos en el global `productos` (lo llena
  // tm-data.src.js desde productos-lite.json). Ese archivo trae
  // `precioActual`; el cerebro razona con `precio`, así que se
  // normaliza. No se clona el producto entero: se envuelve, para que
  // las descripciones que lleguen después (ver _cargarDescripciones)
  // aparezcan solas.
  let PRODUCTOS = [];
  let _catFirma = '';

  function _normalizar(p){
    const precio = Number(p.precioActual != null ? p.precioActual : p.precio) || 0;
    const original = Number(p.precioOriginal) || 0;
    return {
      id: p.id,
      nombre: String(p.nombre || ''),
      precio: precio,
      precioOriginal: original,
      imagen: p.imagen || '',
      categoria: String(p.categoria || ''),
      subcategoria: String(p.subcategoria || ''),
      stock: Number(p.stock) || 0,
      descuento: Number(p.descuento) || 0,
      usado: !!p.usado,
      masVendido: !!p.masVendido,
      garantia: p.garantia || '',
      devolucion: !!p.devolucion,
      // Un producto con precio fijo en MN (p. ej. el cable de red) es MN: su
      // «precio» ya son pesos y convertirlo con la tasa inventa un número.
      moneda: String(p.moneda || '').toUpperCase() === 'MN' ? 'MN' : 'USD',
      specs: Array.isArray(p.specs) ? p.specs : [],
      descripcion: p.descripcion || _descCache[p.id] || '',
      slug: p.slug || '',
      almacenId: p.almacenId || '',
      _orig: p,
    };
  }

  // OJO: `productos` se lee por bareword, NO por window.productos.
  // tm-data.src.js lo declara con `let` en el top level de un script
  // clásico y `let` no crea propiedad en window: window.productos es
  // undefined siempre. Como este archivo también es script clásico,
  // comparte el entorno léxico global y lo ve por nombre.
  function _productosVivos(){
    try { if (typeof productos !== 'undefined' && Array.isArray(productos) && productos.length) return productos; } catch(e){}
    try { return JSON.parse(localStorage.getItem('productos') || '[]') || []; } catch(e){ return []; }
  }

  function refrescarCatalogo(force){
    const fuente = _productosVivos();
    // Firma barata para no re-normalizar el catálogo en cada mensaje. Antes era
    // «cuántos hay y el primero y el último»: un producto que se agotaba o cambiaba
    // de precio no la movía, y Max seguía ofreciendo lo que ya no había. Ahora
    // entra todo lo que él mismo lee de cada producto.
    let firma = fuente.length + ':' + _descVersion + ':';
    for(let i = 0; i < fuente.length; i++){
      const p = fuente[i] || {};
      firma += p.id + '~' + p.stock + '~' + p.precioActual + '~' + p.precioOriginal + '~' + p.nombre + '~' +
               p.categoria + '~' + p.subcategoria + '~' + p.moneda + '~' + (p.almacenId||'') + '|';
    }
    if (!force && firma === _catFirma && PRODUCTOS.length) return PRODUCTOS;
    _catFirma = firma;
    PRODUCTOS = fuente.map(_normalizar);
    return PRODUCTOS;
  }

  // ── Descripciones (el sitio público carga productos-lite.json, que
  //    no las trae). Sin ellas el bot pierde la mitad de su capacidad
  //    de búsqueda, así que se bajan una vez, en segundo plano, al
  //    abrir el chat. Si falla, el bot sigue funcionando con nombre,
  //    specs y categoría.
  let _descCache = {};
  let _descVersion = 0;
  let _descPedidas = false;

  function _cargarDescripciones(){
    if (_descPedidas) return;
    _descPedidas = true;
    // ¿Ya vienen completas? (pasa si alguien abrió una ficha antes)
    const vivos = _productosVivos();
    if (vivos.length && !vivos.some(p => !p.descripcion)) return;
    // max-detalle.json: {id: {descripcion, ficha}} de los visibles.
    // Antes se bajaba productos.json entero (665 KB) solo para esto.
    fetch('max-detalle.json', { cache: 'no-cache' })
      .then(r => r.ok ? r.json() : null)
      .then(det => {
        if (!det || typeof det !== 'object') return;
        const vivos = {};
        _productosVivos().forEach(p => { if (p && p.id != null) vivos[String(p.id)] = p; });
        Object.keys(det).forEach(id => {
          const d = det[id] || {};
          if (d.descripcion) _descCache[id] = d.descripcion;
          const prod = vivos[id];
          if (prod && !Array.isArray(prod.ficha) && Array.isArray(d.ficha)) prod.ficha = d.ficha;
        });
        _descVersion++;
        refrescarCatalogo(true);
      })
      .catch(() => {});
  }

  // ── Categorías ────────────────────────────────────────────
  // Se arman desde el catálogo real, no desde una lista fija: si el
  // admin crea una categoría nueva mañana, el bot la nombra igual que
  // las demás en vez de ignorarla. El icono sale del mismo mapa que
  // usa la tienda (TM_ICONOS vía obtenerIconoCategoria) y la
  // descripción de esta tabla; lo que no esté aquí cae en un texto
  // genérico en vez de romperse.
  const CAT_DESC = {
    'WIFI':        {icono:'📶', desc:'Routers, antenas, repetidores y equipos de red'},
    'ENERGIA':     {icono:'⚡', desc:'Baterías, inversores, paneles solares y carga'},
    'CARROS':      {icono:'🚗', desc:'Accesorios y repuestos para vehículos'},
    'UTILES':      {icono:'🛠️', desc:'Herramientas, iluminación, hogar y bienestar'},
    'SEGURIDAD':   {icono:'🔒', desc:'Cámaras, alarmas y cerraduras inteligentes'},
    'HOGAR':       {icono:'🏠', desc:'Electrodomésticos y artículos para el hogar'},
    'MOTOS':       {icono:'🛵', desc:'Accesorios, aceites y partes para motocicletas'},
    'CELULARES':   {icono:'📱', desc:'Teléfonos y accesorios para móviles'},
    'AUDIO':       {icono:'🔊', desc:'Altavoces, audífonos y equipos de sonido'},
    'JUEGOS':      {icono:'🎮', desc:'Consolas, controles y videojuegos'},
    'ROPA':        {icono:'👗', desc:'Vestuario y moda'},
    'PC Y LAPTOPS':{icono:'💻', desc:'Computadoras y accesorios'},
    'GYM':         {icono:'🏋️', desc:'Equipamiento deportivo y fitness'},
  };

  let CATEGORIAS = [];

  function _iconoDeCategoria(nombre){
    const fija = CAT_DESC[String(nombre || '').toUpperCase()];
    if (fija) return fija.icono;
    // Emoji personalizado que el admin le puso a la categoría
    try {
      const perso = JSON.parse(localStorage.getItem('iconosPersonalizados') || '{}');
      const ico = perso[nombre] || perso[String(nombre).toUpperCase()];
      if (ico) return ico;
    } catch(e){}
    return '📦';
  }

  function refrescarCategorias(){
    const vistas = [];
    const orden = [];
    PRODUCTOS.forEach(p => {
      const c = p.categoria;
      if (c && vistas.indexOf(c) === -1){ vistas.push(c); orden.push(c); }
    });
    // Categorías declaradas por el admin aunque hoy no tengan productos
    try {
      const decl = JSON.parse(localStorage.getItem('categorias') || '[]');
      if (Array.isArray(decl)) decl.forEach(c => {
        const n = (typeof c === 'string') ? c : (c && c.nombre);
        if (n && vistas.indexOf(n) === -1){ vistas.push(n); orden.push(n); }
      });
    } catch(e){}
    CATEGORIAS = orden.map(n => {
      const fija = CAT_DESC[String(n).toUpperCase()];
      return {
        nombre: n,
        icono: _iconoDeCategoria(n),
        desc: fija ? fija.desc : 'Productos de ' + String(n).toLowerCase(),
      };
    });
    return CATEGORIAS;
  }

  // Punto único de refresco: se llama antes de cada respuesta.
  /* Pone al día el catálogo de la tienda (no el del panel) antes de contestar.
     Nunca falla ni se queda esperando: es una mejora de frescura, no un requisito. */
  function _ponerAlDia(tope){
    try {
      if(typeof tmRefrescarCatalogoVivo !== 'function') return Promise.resolve(false);
      return Promise.race([
        tmRefrescarCatalogoVivo().catch(() => false),
        new Promise(r => setTimeout(() => r(false), tope || 2500))
      ]);
    } catch(e){ return Promise.resolve(false); }
  }

  function _sincronizar(){
    _refrescarConfig();
    refrescarCatalogo();
    refrescarCategorias();
  }

  // ── Integración con la tienda ─────────────────────────────
  // El bot no reimplementa carrito, favoritos ni ficha: llama a las
  // funciones que ya usa el sitio, así el badge del corazón, el
  // contador del carrito y el modal quedan sincronizados.
  function abrirFichaEnTienda(id){
    if (typeof abrirDetalleProducto === 'function'){
      try { abrirDetalleProducto(id); return true; } catch(e){}
    }
    window.open(typeof tmUrlProducto === 'function' ? tmUrlProducto(id) : SITE_URL + '/p/producto-' + id + '.html', '_blank', 'noopener,noreferrer');
    return true;
  }

  function agregarAlCarritoTienda(id){
    if (typeof agregarAlCarrito === 'function'){
      try { agregarAlCarrito(id, 1); return true; } catch(e){}
    }
    return false;
  }

  // Favoritos: el prototipo guardaba su propia lista en
  // tm_bot_wishlist_v1, invisible para la tienda. Se apunta a
  // wishlist_v1 —la misma lista del ❤️ del catálogo— para que sea una
  // sola lista y el contador del header cuente lo que añade el bot.
  function _favIds(){
    // Igual que `productos`: `wishlist` es un `let` global, no window.wishlist.
    try { if (typeof wishlist !== 'undefined' && Array.isArray(wishlist)) return wishlist.map(String); } catch(e){}
    try { return (JSON.parse(localStorage.getItem('wishlist_v1') || '[]') || []).map(String); } catch(e){ return []; }
  }
  function _guardarFavIds(ids){
    try {
      localStorage.setItem('wishlist_v1', JSON.stringify(ids));
      // Mutar el array en sitio: reasignarlo no cambiaría el `let` del sitio.
      try {
        if (typeof wishlist !== 'undefined' && Array.isArray(wishlist)){
          wishlist.length = 0; ids.forEach(i => wishlist.push(i));
        }
      } catch(e){}
      if (typeof actualizarBadgeCorazon === 'function') actualizarBadgeCorazon();
      document.querySelectorAll('[data-like-id]').forEach(btn => {
        btn.classList.toggle('liked', ids.indexOf(String(btn.getAttribute('data-like-id'))) !== -1);
      });
    } catch(e){}
  }

  // ── Aprendizaje de preguntas → alimenta faq.html ──────────
  // scripts/build_faq.py regenera faq.html cada 6 h (workflow build-faq.yml)
  // mezclando 5 preguntas fijas con las que MÁS REPITEN los clientes, que lee
  // de /agente/faq en Firebase. Ese nodo lo llenaba el asistente anterior
  // (TmAgent); al retirarlo la página se habría quedado congelada en las 5
  // fijas para siempre, sin que nada fallara de forma visible. Lo hace Max.
  //
  // Contrato exigido por firebase-rules.json en /agente/faq/$faqKey:
  // query, intent, count y lastUpdated OBLIGATORIOS (lastResponse opcional),
  // con longitudes topadas. Si falta uno, la regla rechaza el PATCH entero.
  // Se conserva la misma forma de clave que usaba TmAgent para no partir en
  // dos el histórico ya acumulado.
  /* La clave de una pregunta en /agente/faq (y en /agente/opiniones, que
     cuelga de la misma): una sola definición, o el voto del cliente acabaría
     apuntado a una pregunta distinta de la que se registró. */
  function _claveFAQ(texto){
    const t = String(texto || '').trim();
    if (t.length < 5 || t.length > 300 || t.charAt(0) === '/') return '';
    // Firebase prohíbe . # $ / [ ] en las claves
    return cleanForMatch(t).replace(/\s+/g, '_').substring(0, 50).replace(/[.#$/[\]]/g, '_');
  }
  function _registrarPreguntaFAQ(texto, intent, respuestaHTML){
    try {
      const t = String(texto || '').trim();
      const base = (typeof _fbRtdbUrl === 'function') ? _fbRtdbUrl() : null;
      if (!base) return;
      const clave = _claveFAQ(t);
      if (!clave) return;
      // Cortar a 300 puede partir un emoji por la mitad (son 2 unidades UTF-16)
      // y dejar un � en faq.html, que es una página pública indexada.
      const recortar = (txt, max) => {
        let r = String(txt).substring(0, max);
        if (r.length && /[\uD800-\uDBFF]/.test(r.charAt(r.length - 1))) r = r.slice(0, -1);
        return r;
      };
      const limpio = String(respuestaHTML || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      // Lo que escribe el cliente puede acabar en faq.html, que es pública y
      // la indexa Google, y ahora también se lee desde el panel. La gente
      // mete su teléfono en la misma frase ("soy de Holguín, mi número es
      // 5354…, ¿tienen routers?"). Se quita antes de guardarlo: una vez
      // dentro ya no hay forma de sacarlo de la página indexada.
      const _sinDatos = (txt) => String(txt)
          .replace(/\+?\s?(?:53\s?)?[5-9]\d{3}\s?\d{4}\b/g, '[teléfono]')
          .replace(/\b\d{8,}\b/g, '[número]')
          .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[correo]');
      // El resultado se apunta. Antes esto era un fetch con .catch(()=>{}) y
      // nada más: si Firebase rechazaba el PATCH —reglas sin publicar, un
      // campo fuera de rango— no quedaba ni una pista en ningún sitio, y el
      // apartado del panel salía vacío exactamente igual que si nadie hubiera
      // escrito nunca. Es el mismo fallo mudo que tuvo Web Vitals durante
      // meses; se arregla de la misma forma.
      fetch(base + '/agente/faq/' + encodeURIComponent(clave) + '.json', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: _sinDatos(recortar(t, 300)),
          intent: recortar(String(intent || 'desconocido'), 40),
          lastResponse: _sinDatos(recortar(limpio, 300)),
          count: { '.sv': { increment: 1 } },       // incremento del lado del servidor
          lastUpdated: Date.now()
        })
      }).then(function(r){
        _recordarFAQ(r.ok ? null : ('HTTP ' + r.status));
      }).catch(function(e){
        _recordarFAQ('red: ' + ((e && e.message) || 'error'));
      });
    } catch(e){}
  }

  function _recordarFAQ(error){
    try {
      window.tmPreguntasEstado = { ts: Date.now(), ok: !error, error: error || null };
      localStorage.setItem('tm_faq_envio', JSON.stringify(window.tmPreguntasEstado));
    } catch(e){}
  }

  /* Prueba de escritura a mano, desde la consola del navegador:
         await tmPreguntasProbar()
     El panel no puede distinguir "nadie ha preguntado nada" de "Firebase
     rechaza todas las escrituras": las dos cosas se ven como una lista vacía.
     Esto lo responde en un segundo. Escribe en una clave de prueba aparte,
     así que no ensucia las preguntas de verdad. */
  window.tmPreguntasProbar = function(){
    const base = (typeof _fbRtdbUrl === 'function') ? _fbRtdbUrl() : null;
    if(!base) return Promise.resolve({ ok: false, error: 'sin config de Firebase' });
    const url = base + '/agente/faq/__prueba_del_panel.json';
    return fetch(url, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'prueba de escritura desde el panel', intent: 'prueba',
        lastResponse: '', count: { '.sv': { increment: 1 } }, lastUpdated: Date.now()
      })
    }).then(r => r.text().then(txt => ({
      ok: r.ok, status: r.status, respuesta: txt.slice(0, 200),
      diagnostico: r.ok
        ? 'Las reglas de /agente/faq aceptan escrituras. Si el panel sigue vacío es que nadie le ha escrito a Max desde que las publicaste. Recarga el admin y mira otra vez tras un par de preguntas reales.'
        : 'Firebase rechaza la escritura. Copia el bloque "agente" de firebase-rules.json en Reglas de la consola de Firebase y publícalas.'
    }))).catch(e => ({
      ok: false, error: String((e && e.message) || e),
      diagnostico: 'No se pudo ni conectar. Mira la consola por si es CORS o la red.'
    }));
  };

  // ════════════════════════════════════════════════════════════
  //  BASE DE CONOCIMIENTO EXPERTA (ampliada v3)
  // ════════════════════════════════════════════════════════════
  const KNOWLEDGE = {
    'wan': {
      term: 'puerto WAN',
      what: 'WAN = Wide Area Network. Es el puerto donde conectas el cable de internet que viene del proveedor (ETECSA, fibra, etc).',
      why: 'Sin este puerto, el router no puede recibir internet. Todos los routers domésticos lo tienen, pero en routers profesionales a veces es solo un puerto reconfigurable.',
      how: 'Si tu internet viene por cable (fibra óptica o coaxial), lo conectas al puerto WAN y el router reparte la señal por wifi y por los puertos LAN.',
      related: ['lan','gigabit','fibra','router'],
    },
    'lan': {
      term: 'puerto LAN',
      what: 'LAN = Local Area Network. Son los puertos para conectar dispositivos por cable (PC, TV, consola, otro router).',
      why: 'Conexión por cable = más estable y rápida que wifi. Ideal para TV Smart, consola de gaming o PC de trabajo.',
      how: 'Conectas un cable RJ45 del puerto LAN del router a tu dispositivo. Los routers típicos tienen 4 puertos LAN.',
      related: ['wan','gigabit','rj45','ethernet'],
    },
    'gigabit': {
      term: 'Gigabit (1000 Mbps)',
      what: 'Gigabit = 1000 Mbps. Es 10 veces más rápido que Fast Ethernet (100 Mbps).',
      why: 'Para copiar archivos grandes entre dispositivos en tu red local o para internet de alta velocidad, necesitas puertos Gigabit. Si no, te convierte en cuello de botella.',
      how: 'Asegúrate de que tanto el router como el dispositivo y el cable soporten Gigabit. Un cable Cat5e o Cat6 ya sirve.',
      related: ['lan','wan','ethernet','rj45'],
    },
    'fast ethernet': {
      term: 'Fast Ethernet (100 Mbps)',
      what: 'Fast Ethernet = puertos de 100 Mbps. Más lento que Gigabit pero suficiente para internet básico.',
      why: 'Si tu internet es de 50 Mbps o menos, Fast Ethernet basta. Para velocidades mayores o copia local, necesitas Gigabit.',
      how: 'Identificable porque los routers baratos lo traen. Si ves "Gigabit" en specs, ya es superior.',
      related: ['gigabit','lan'],
    },
    'wifi 6': {
      term: 'Wi-Fi 6 (802.11ax)',
      what: 'Wi-Fi 6 es el estándar más moderno de wifi. Más rápido, mejor con varios dispositivos a la vez, menor consumo.',
      why: 'Si tienes 10+ dispositivos conectados, smart TV, celular, laptop, consola... Wi-Fi 6 los atiende a todos sin perder velocidad. Wi-Fi 5 (AC) se ahoga con muchos.',
      how: 'Necesitas que tanto el router como el dispositivo soporten Wi-Fi 6. Es retrocompatible: un dispositivo viejo sigue funcionando, pero a su velocidad.',
      related: ['mu-mimo','banda','beamforming','wifi 5','ofdma'],
    },
    'wifi 5': {
      term: 'Wi-Fi 5 (802.11ac)',
      what: 'Wi-Fi 5 es el estándar anterior, todavía muy común. Suficiente para hogares con pocos dispositivos.',
      why: 'Si tienes 3-5 dispositivos y no haces streaming 4K simultáneo, Wi-Fi 5 (AC1200/AC1750) te basta y cuesta menos.',
      how: 'Funciona en doble banda (2.4 y 5 GHz). La velocidad real que obtienes es aprox la mitad de la teórica.',
      related: ['wifi 6','ac1200','banda'],
    },
    'ofdma': {
      term: 'OFDMA',
      what: 'OFDMA = permite al router atender varios dispositivos en una sola transmisión, no uno a la vez.',
      why: 'Es la killer feature de Wi-Fi 6. Reduce latencia cuando hay muchos dispositivos activos al mismo tiempo.',
      how: 'Automático en routers Wi-Fi 6. Asegúrate de que tus dispositivos también lo soporten.',
      related: ['wifi 6','mu-mimo'],
    },
    'mu-mimo': {
      term: 'MU-MIMO',
      what: 'MU-MIMO = Multi-User MIMO. Permite al router atender varios dispositivos a la vez sin repartir la velocidad.',
      why: 'Sin MU-MIMO, el router habla con un dispositivo a la vez (rápido, pero secuencial). Con MU-MIMO, habla con varios en paralelo.',
      how: 'Funciona en Wi-Fi 5 (AC) y superiores. Asegúrate de que el router lo soporte y que tus dispositivos también.',
      related: ['wifi 6','wifi 5','beamforming','ofdma'],
    },
    'beamforming': {
      term: 'Beamforming',
      what: 'Beamforming = el router enfoca la señal wifi hacia el dispositivo, en vez de radiar en todas direcciones.',
      why: 'Mejor alcance y más estabilidad. El router "sabe" dónde está tu celular y le manda señal dirigida.',
      how: 'Es automático. Solo necesitas un router que lo soporte (casi todos los modernos) y dispositivo compatible.',
      related: ['mu-mimo','banda','antena'],
    },
    'doble banda': {
      term: 'Doble banda (2.4 GHz + 5 GHz)',
      what: 'Dos frecuencias wifi: 2.4 GHz (más alcance, más lenta) y 5 GHz (menos alcance, más rápida).',
      why: '2.4 GHz atraviesa mejor paredes pero se satura (microondas, bluetooth, vecinos). 5 GHz es más limpia y rápida pero no llega tan lejos.',
      how: 'Conecta el celular/laptop a 5 GHz si estás cerca. Conecta cosas lejanas o viejas a 2.4 GHz.',
      related: ['banda','wifi 6','wifi 5','2.4','5 ghz'],
    },
    '2.4': {
      term: '2.4 GHz',
      what: 'Banda de wifi con más alcance pero menos velocidad. Atraviesa paredes mejor que 5 GHz.',
      why: 'Para dispositivos lejanos, cámaras wifi, cerraduras inteligentes, sensores IoT. Es la banda universal.',
      how: 'Casi todos los dispositivos soportan 2.4 GHz. Es la única banda que soportan los gadgets baratos.',
      related: ['5 ghz','doble banda','banda'],
    },
    '5 ghz': {
      term: '5 GHz',
      what: 'Banda de wifi con menos alcance pero mucha más velocidad. Ideal para streaming y gaming.',
      why: 'Para TV 4K, consola, descargas grandes, video llamadas. Menos interferencia que 2.4 GHz.',
      how: 'Necesitas estar relativamente cerca del router (la misma habitación o la siguiente).',
      related: ['2.4','doble banda','wifi 6'],
    },
    'ac1200': {
      term: 'AC1200',
      what: 'Estándar Wi-Fi 5 que suma 300 Mbps (2.4 GHz) + 867 Mbps (5 GHz) = 1200 Mbps teóricos.',
      why: 'Es el wifi más común en Cuba. Suficiente para una casa con varios dispositivos haciendo streaming HD.',
      how: 'La velocidad real que obtienes es 50-60% de la teórica. Aun así, basta para uso doméstico.',
      related: ['wifi 5','doble banda'],
    },
    'poE': {
      term: 'PoE (Power over Ethernet)',
      what: 'PoE = entrega electricidad y datos por el mismo cable de red. No necesitas enchufar el dispositivo a la corriente.',
      why: 'Para cámaras de seguridad, antenas wifi en el techo, puntos de acceso lejanos. Un solo cable RJ45 hace todo.',
      how: 'Necesitas un router/switch que entregue PoE (o un inyector PoE) y un dispositivo que lo reciba.',
      related: ['lan','rj45','camara'],
    },
    'rj45': {
      term: 'RJ45 (cable de red)',
      what: 'RJ45 = el conector del cable de red ethernet. El cablecito con clavija plástica que se conecta a routers y PCs.',
      why: 'Para conexión por cable, mucho más estable y rápido que wifi.',
      how: 'Categoría Cat5e (hasta 1 Gbps) o Cat6 (hasta 10 Gbps). Cat5e es suficiente para uso doméstico.',
      related: ['lan','gigabit','ethernet'],
    },
    'mppt': {
      term: 'MPPT (Maximum Power Point Tracking)',
      what: 'MPPT = tecnología que maximiza la energía que el panel solar entrega a la batería. Sigue el punto óptimo de operación.',
      why: 'Sin MPPT, pierdes 20-30% de la energía del panel. Con MPPT, aprovechas casi todo.',
      how: 'Viene integrado en inversores solares híbridos y en controladores de carga modernos. Si compras panel solar, busca MPPT.',
      related: ['solar','inversor','bateria','controlador','pwm'],
    },
    'pwm': {
      term: 'PWM (más barato que MPPT)',
      what: 'PWM = tecnología más simple y barata que MPPT para cargar baterías desde panel solar.',
      why: 'Cuesta menos pero pierde energía del panel. Para sistemas pequeños (panel < 100W) suele bastar.',
      how: 'Solo en controladores de carga básicos. Si el panel es grande o quieres eficiencia, ve por MPPT.',
      related: ['mppt','solar','controlador'],
    },
    'controlador de carga': {
      term: 'Controlador de carga solar',
      what: 'Es la pieza que va entre el panel y la batería. Regula cuánta corriente entra para que la batería se cargue bien y no se pase.',
      why: 'Sin él, el panel carga a lo bruto: en un día fuerte sobrecarga la batería y la estropea, y de noche la batería se descarga hacia el panel.',
      how: 'Se conecta primero la batería, después el panel y la carga al final. Los hay PWM (más baratos) y MPPT (aprovechan 20-30 % más).',
      related: ['mppt','pwm','solar','bateria'],
    },
    'ups': {
      term: 'UPS (respaldo ininterrumpido)',
      what: 'Un aparato con batería dentro que mantiene encendido lo que tenga enchufado cuando se va la corriente, sin que llegue a apagarse.',
      why: 'Para lo que no puede irse de golpe: una computadora, un router, una caja registradora. En un apagón te da minutos, no horas.',
      how: 'Para aguantar horas hace falta un inversor con batería aparte, no un UPS: el UPS está pensado para que te dé tiempo a guardar y apagar.',
      related: ['inversor','bateria','apagon'],
    },
    'ip66': {
      term: 'IP66 / IP67 (resistencia al agua y al polvo)',
      what: 'Dos cifras: la primera es el polvo (6 = no entra nada) y la segunda el agua. IP66 aguanta chorros de agua; IP67, quedar sumergido un rato.',
      why: 'Es lo que decide si una cámara o una lámpara puede ir a la intemperie. Un IP44 puesto fuera aguanta una llovizna, no un aguacero.',
      how: 'Para exterior en Cuba, busca IP66 como mínimo. Y ojo: la resistencia es del cuerpo, no de los empalmes del cable — esos hay que protegerlos aparte.',
      related: ['camara','exterior'],
    },
    'lifepo4': {
      term: 'LiFePO4 (litio hierro fosfato)',
      what: 'Tipo de batería de litio, más segura y duradera que las de plomo-ácido o las de litio traditional.',
      why: 'Hasta 6000 ciclos de carga (plomo-ácido = 500 ciclos). No se incendia como otras de litio. Soporta descarga profunda sin dañarse.',
      how: 'Para sistemas solares, inversores, vehículos eléctricos. Más cara al inicio pero más barata por ciclo de vida.',
      related: ['litio','bateria','solar','inversor'],
    },
    'litio': {
      term: 'Batería de litio',
      what: 'Batería de litio = la tecnología de los celulares y autos eléctricos. Más ligera, sin mantenimiento, más ciclos que plomo-ácido.',
      why: 'No hay que revisar el agua, no se sulfatan, descarga profunda sin daño. Cuesta más pero dura 5-10x más.',
      how: 'Cargar con voltaje y corriente correctos (el inversor/controlador debe ser compatible).',
      related: ['lifepo4','bateria','solar'],
    },
    'gel': {
      term: 'Batería de gel (AGM / sellada)',
      what: 'Es una plomo-ácido con el electrolito en gel, sellada: no hay que echarle agua ni ventilarla como a la de carro.',
      why: 'Aguanta mejor la descarga que una de arranque y no bota gases, así que puede ir dentro de la casa. Pero sigue siendo plomo: unos 500-800 ciclos y no le gusta bajar del 50%.',
      how: 'Buena opción si el presupuesto no llega a litio. Si la vas a ciclar todos los días con apagones largos, el litio sale más barato por año aunque cueste más al inicio.',
      related: ['plomo acido','litio','lifepo4','bateria'],
    },
    'plomo acido': {
      term: 'Batería de plomo-ácido',
      what: 'Batería tradicional de carro. Barata pero con poca vida útil (500 ciclos) y no soporta descarga profunda.',
      why: 'Para arrancar motores va perfecto. Para sistema solar o inversor NO es ideal: la descargas al 50% y se daña.',
      how: 'Necesita mantenimiento (revisar agua destilada). No la descargues más del 50% o se sulfata.',
      related: ['bateria','litio','lifepo4'],
    },
    'inversor': {
      term: 'Inversor',
      what: 'Inversor = convierte la corriente DC (batería/panel) en AC (la que usan los electrodomésticos).',
      why: 'Sin inversor, la energía de tu batería o panel solar no alimenta nevera, TV, ventilador. Solo sirve para cosas DC.',
      how: 'Elige por potencia (W) según lo que vas a conectar. Inversor híbrido = inversor + cargador + MPPT en uno.',
      related: ['mppt','bateria','solar','ondas pura','onda modificada'],
    },
    'ondas pura': {
      term: 'Inversor de onda pura (senoidal)',
      what: 'Inversor de onda pura = produce electricidad idéntica a la del enchufe de la pared. Limpia, sin distorsión.',
      why: 'OBLIGATORIO para equipos sensibles: nevera, aire acondicionado, TV LED, computadora, equipo médico. Onda modificada puede dañarlos.',
      how: 'Cuesta más que onda modificada pero protege tus equipos. Si vas a conectar electrodomésticos, siempre onda pura.',
      related: ['inversor','onda modificada'],
    },
    'onda modificada': {
      term: 'Inversor de onda modificada',
      what: 'Inversor de onda modificada = produce electricidad "aproximada", no idéntica a la del enchufe. Más barata.',
      why: 'Sirve para cargas simples: ventilador, bombilla, cargador de celular, herramientas. NO para nevera, TV LED, equipo médico.',
      how: 'Si solo necesitas luz y ventilador en apagones, basta. Pero cuidado con equipos electrónicos caros.',
      related: ['inversor','ondas pura'],
    },
    'inversor hibrido': {
      term: 'Inversor híbrido',
      what: 'Inversor híbrido = inversor + cargador de batería + controlador MPPT en un solo equipo.',
      why: 'No necesitas comprar 3 equipos por separado. Carga la batería con panel solar Y con la red eléctrica cuando hay.',
      how: 'Conectas panel + batería + salida AC. El equipo decide automáticamente de dónde tomar energía.',
      related: ['inversor','mppt','solar','bateria'],
    },
    'solar': {
      term: 'Energía solar',
      what: 'Sistema que captura luz del sol con paneles y la convierte en electricidad para cargar baterías.',
      why: 'En Cuba con apagones frecuentes, un sistema solar te da autonomía. Si combinas panel + batería + inversor, tienes luz 24/7.',
      how: 'Necesitas: 1) Panel solar, 2) Controlador/MPPT, 3) Batería, 4) Inversor. El tamaño depende de tu consumo.',
      related: ['mppt','lifepo4','inversor','bateria','panel solar'],
    },
    'panel solar': {
      term: 'Panel solar',
      what: 'Panel fotovoltaico = captura luz del sol y la convierte en electricidad DC.',
      why: 'Energía gratis después de la inversión inicial. En Cuba con apagones, te da independencia real.',
      how: 'Se mide en W (potencia). Un panel de 100W da ~400Wh al día en Cuba (5h sol). Para cargar una batería de 1200Wh necesitas 1-2 días.',
      related: ['solar','mppt','bateria','inversor'],
    },
    'bateria': {
      term: 'Batería',
      what: 'Almacena energía para usar cuando no hay sol o hay apagón. Tipos: plomo-ácido (barata, poca vida), gel, litio (cara, larga vida).',
      why: 'Sin batería, el sistema solar solo funciona de día. La batería es el corazón del sistema de respaldo.',
      how: 'Capacidad en Ah (amperios-hora). 100Ah a 12V = 1200Wh = alimenta nevera 4-6 horas.',
      related: ['lifepo4','solar','inversor','mppt','ah','plomo acido'],
    },
    'ah': {
      term: 'Ah (amperios-hora)',
      what: 'Ah = unidad de capacidad de batería. Cuántos amperios puede entregar durante 1 hora.',
      why: 'Mayor Ah = más autonomía. 100Ah a 12V = 1200 Wh (vatios-hora). Una nevera consume ~150W, dura 8 horas con esa batería.',
      how: 'Para calcular autonomía: Wh = Ah × Voltios. Divide Wh entre consumo de tu equipo en W = horas de autonomía.',
      related: ['bateria','wh','voltios'],
    },
    'wh': {
      term: 'Wh (vatios-hora)',
      what: 'Wh = unidad real de energía almacenada. Wh = Ah × Voltios.',
      why: 'Es la medida que importa para calcular autonomía. Una batería de 100Ah a 12V = 1200Wh.',
      how: 'Divide Wh entre consumo del equipo en W = horas que dura. 1200Wh / 150W (nevera) = 8 horas.',
      related: ['ah','bateria','voltios'],
    },
    'voltios': {
      term: 'Voltaje (V)',
      what: 'Voltaje = "presión" eléctrica del sistema. Baterías típicas: 12V (pequeñas), 24V (medianas), 48V (grandes).',
      why: 'El inversor y la batería deben ser del mismo voltaje. 12V para sistemas pequeños, 48V para grandes (más eficiente).',
      how: 'Si tu batería es 12V, necesitas inversor 12V. Si es 24V, inversor 24V. Mezclar voltajes = equipo quemado.',
      related: ['bateria','inversor','ah'],
    },
    '1080p': {
      term: '1080p (Full HD)',
      what: 'Resolución de video 1920x1080. Suficiente para reconocer caras y matrículas a corta distancia.',
      why: 'Para seguridad del hogar, 1080p es el mínimo recomendado. 720p se ve borroso al hacer zoom.',
      how: 'A mayor resolución, más espacio de almacenamiento. Una cámara 1080p graba ~50 GB por día.',
      related: ['camara','hd','4k','vision nocturna'],
    },
    '4k': {
      term: '4K (Ultra HD)',
      what: 'Resolución 3840x2160, 4 veces más que 1080p. Nitidez máxima para hacer zoom sin perder detalle.',
      why: 'Para reconocer caras o matrículas a 10+ metros. Pero consume MUCHO almacenamiento.',
      how: 'Necesitas una tarjeta grande o disco. 4K graba ~200 GB por día por cámara.',
      related: ['1080p','camara'],
    },
    'vision nocturna': {
      term: 'Visión nocturna',
      what: 'Capacidad de la cámara de ver en la oscuridad. Dos tipos: infrarrojos (B&N) o luz blanca (color).',
      why: 'Sin visión nocturna, de noche no ves nada. Esencial para seguridad 24/7.',
      how: 'Los LEDs infrarrojos se encienden automáticamente cuando hay poca luz. La imagen sale en blanco y negro. Las de luz blanca dan color pero consumen más.',
      related: ['camara','infrarrojo','1080p','ptz'],
    },
    'ptz': {
      term: 'PTZ (Pan-Tilt-Zoom)',
      what: 'PTZ = cámara que se mueve: Pan (gira horizontal), Tilt (gira vertical), Zoom (acerca sin perder calidad).',
      why: 'Una cámara PTZ cubre lo que 3-4 cámaras fijas. Ideal para vigilar patios grandes o comercios.',
      how: 'La controlas desde el celular con la app. Algunas siguen movimiento automáticamente.',
      related: ['camara','1080p','vision nocturna'],
    },
    'e27': {
      term: 'Rosca E27',
      what: 'E27 = la rosca estándar de bombillo (27mm de diámetro). Se enrosca en cualquier lámpara de casa.',
      why: 'Las cámaras con rosca E27 se instalan en 1 segundo: las enroscas en el portalámpara y listo. No necesitas cableado.',
      how: 'Asegúrate de que el portalámpara tenga corriente 24/7 (no conectado a un breaker que apagues).',
      related: ['camara','wifi'],
    },
    'rfid': {
      term: 'RFID (radiofrecuencia)',
      what: 'RFID = abre cerraduras con tarjetas o llaveros de proximidad. Acercas la tarjeta y se desbloquea.',
      why: 'Más rápido que llave, no se pierde, puedes dar acceso temporal a alguien y revocarlo.',
      how: 'La cerradura incluye las tarjetas. Si pierdes una, la borras del sistema y esa tarjeta ya no abre.',
      related: ['biometrico','cerradura'],
    },
    'biometrico': {
      term: 'Biométrico (huella)',
      what: 'Sensor que lee tu huella dactilar para abrir cerradura. Sin llave, sin tarjeta, sin clave.',
      why: 'No se puede perder ni robar (como una llave). Cada persona tiene su huella registrada.',
      how: 'Registras las huellas de quienes pueden entrar. Hasta 100 huellas en modelos típicos.',
      related: ['rfid','cerradura'],
    },
    '4g': {
      term: '4G LTE',
      what: '4G = internet por red celular (el mismo del celular). Pones SIM y tienes internet.',
      why: 'Para zonas donde no llega fibra óptica ni ADSL. Un router 4G te da wifi en una finca, en el carro, o donde haya señal móvil.',
      how: 'Compras una SIM con plan de datos (LTE), la pones en el router y listo. Velocidad depende de la cobertura.',
      related: ['lte','wifi','router','sim'],
    },
    'lte': {
      term: 'LTE (Long Term Evolution)',
      what: 'LTE = el estándar de 4G. Velocidad real 10-50 Mbps (depende de cobertura).',
      why: 'Es el 4G real que tenemos en Cuba. Para uso doméstico en zona rural es ideal.',
      how: 'Siempre que veas "4G LTE" en un router, significa que soporta SIM de datos.',
      related: ['4g','sim','router'],
    },
    'switch': {
      term: 'Switch de red',
      what: 'Switch = repartidor de puertos LAN. Si tu router tiene 4 puertos y necesitas 8, le pones un switch.',
      why: 'Para conectar varios dispositivos por cable en una oficina o casa con muchos equipos.',
      how: 'Conectas un cable del router al switch, y del switch a cada dispositivo. No necesita configuración.',
      related: ['lan','gigabit','rj45'],
    },
    'cerradura': {
      term: 'Cerradura inteligente',
      what: 'Cerradura que se abre con huella, tarjeta RFID, código, app, o llave física. Olvídate de cargar llaves.',
      why: 'Comodidad + seguridad. Puedes dar accesos temporales (a un trabajador, a un familiar de visita).',
      how: 'Funciona con baterías (recargables o pilas) que duran meses. Instalación similar a una cerradura normal.',
      related: ['biometrico','rfid'],
    },
    'camara': {
      term: 'Cámara de seguridad',
      what: 'Cámara que graba y se ve desde el celular. Tipos: fija (mira un punto), PTZ (se mueve), domo, bala.',
      why: 'Para vigilar casa, negocio, vehículos. Disuasivo y evidencia si pasa algo.',
      how: 'Necesitas wifi (cámara wifi) o cableado (cámara con DVR). La app del fabricante te da notificación de movimiento.',
      related: ['1080p','vision nocturna','ptz','e27','poe'],
    },
    'alarma': {
      term: 'Sistema de alarma',
      what: 'Kit con sensores (movimiento, puerta, ventana) + sirena + panel central. Si algo se activa, suena.',
      why: 'Detecta intrusos y los espanta. Algunas llaman por teléfono o mandan alerta al celular.',
      how: 'Sensores inalámbricos (con pila) se instalan en puertas/ventanas. El panel se programa con código.',
      related: ['camara','cerradura','seguridad'],
    },
    'dvr': {
      term: 'DVR (grabador digital)',
      what: 'DVR = caja que graba las cámaras de seguridad. Se conecta a un disco duro y a las cámaras por cable.',
      why: 'Para grabar 24/7 sin depender de internet. Si cortan el wifi, las cámaras siguen grabando.',
      how: 'Conectas las cámaras (BNC o RJ45) + disco duro. Se mira desde el celular con la app del fabricante.',
      related: ['camara','1080p','cctv'],
    },
    'cctv': {
      term: 'CCTV (circuito cerrado de TV)',
      what: 'CCTV = sistema de cámaras de seguridad cerrado, no transmite a internet (solo a tu DVR).',
      why: 'Más privado: nadie puede ver tus cámaras desde afuera. Más estable: no depende del wifi.',
      how: 'Cámaras + DVR + monitor. Requiere cableado pero es muy confiable.',
      related: ['camara','dvr','1080p'],
    },
    'gpon': {
      term: 'GPON (fibra óptica)',
      what: 'GPON = tecnología de fibra óptica que usa ETECSA para internet de alta velocidad.',
      why: 'Si tienes GPON en tu casa, necesitas un router con puerto WAN Gigabit para aprovechar la velocidad.',
      how: 'El cable de fibra llega a una ONT (caja de ETECSA), de ahí sale un cable RJ45 al puerto WAN de tu router.',
      related: ['wan','gigabit','fibra','router'],
    },
    'fibra': {
      term: 'Fibra óptica',
      what: 'Cable de vidrio que transmite internet a velocidades enormes (hasta 1 Gbps simétrico).',
      why: 'Mucho más rápida y estable que el cobre. Es lo que usa ETECSA para internet moderno en Cuba.',
      how: 'Llega a una ONT en tu casa. De ahí conectas tu router por cable al puerto WAN.',
      related: ['gpon','wan','router'],
    },
    'wps': {
      term: 'WPS (botón de conexión rápida)',
      what: 'WPS = botón físico en el router. Lo presionas y conectas dispositivos al wifi sin escribir la clave.',
      why: 'Comodidad para conectar impresoras, repetidores, cámaras wifi sin teclear la contraseña.',
      how: 'Presionas WPS en el router + WPS en el dispositivo (o lo configuras en 2 minutos).',
      related: ['router','wifi','wpa'],
    },
    'wpa': {
      term: 'WPA3 (seguridad wifi)',
      what: 'WPA3 = el estándar más seguro de cifrado wifi. Reemplaza a WPA2.',
      why: 'WPA2 tiene vulnerabilidades conocidas. WPA3 te protege contra ataques de fuerza bruta.',
      how: 'Necesitas router y dispositivo compatible. Wi-Fi 6 ya lo exige por defecto.',
      related: ['wifi 6','wps','router'],
    },
    'qos': {
      term: 'QoS (Quality of Service)',
      what: 'QoS = prioriza tráfico importante. Por ejemplo, le da prioridad a tu llamada de WhatsApp sobre las descargas.',
      why: 'Si tienes internet limitado y varias personas usan la red, QoS asegura que lo crítico funcione.',
      how: 'Se configura en el router. Mikrotik y routers profesionales lo hacen muy bien.',
      related: ['router','gigabit'],
    },
    'vpn': {
      term: 'VPN (red privada virtual)',
      what: 'VPN = conecta dos redes por internet como si estuvieran en la misma casa. Cifra el tráfico.',
      why: 'Para conectar la casa de un familiar a la tuya (compartir internet) o para trabajar remoto seguro.',
      how: 'Mikrotik y routers profesionales lo soportan. Configuras los dos extremos.',
      related: ['router','qos'],
    },
    'kv': {
      term: 'kVa / kW (potencia)',
      what: 'kVa = potencia aparente. kW = potencia útil real. kW = kVa × factor de potencia (~0.8).',
      why: 'Los inversores se anuncian en kVa o W. Para comparar, multiplica kVa × 0.8 = kW reales.',
      how: 'Un inversor 3.6kVa = ~2.88 kW reales. Asegúrate de sumar los W de todos los equipos que vas a conectar.',
      related: ['inversor','w'],
    },
    'w': {
      term: 'Watt (W)',
      what: 'W = unidad de potencia. Cuánto consume un equipo eléctrico por segundo.',
      why: 'Para dimensionar sistema solar/inversor necesitas sumar los W de todos los equipos.',
      how: 'Nevera ~150W, TV LED ~80W, ventilador ~50W, bombilla LED ~10W. Suma y agrega 30% de margen.',
      related: ['kv','inversor','solar'],
    },
    'sim': {
      term: 'SIM card',
      what: 'SIM = tarjeta con chip que da acceso a la red celular. Se inserta en routers 4G y celulares.',
      why: 'Sin SIM no hay internet 4G. La SIM contiene tu número y plan de datos.',
      how: 'Comprar en ETECSA con plan de datos LTE. Tamaño estándar (mini/micro/nano) según el equipo.',
      related: ['4g','lte','router'],
    },
    'doble sim': {
      term: 'Doble SIM',
      what: 'Equipo que acepta 2 SIM cards. Para tener dos líneas (ej: datos + voz) o cambiar entre operadoras.',
      why: 'Si una operadora se cae, la otra sigue. Útil en Cuba donde la cobertura varía.',
      how: 'Configuras cuál SIM se usa para qué (datos por una, llamadas por otra).',
      related: ['sim','4g','lte'],
    },
    'nauta hogar': {
      term: 'Nauta Hogar (ETECSA)',
      what: 'Servicio de internet ADSL sobre línea telefónica que brinda ETECSA en Cuba. Requiere autenticación con usuario y contraseña.',
      why: 'Requiere un módem-router ADSL con puerto RJ11 (entrada telefónica). ETECSA provee estos equipos como el TP-Link TD-W8901N.',
      how: 'Si ya tienes el equipo de ETECSA, puedes conectar uno de nuestros routers a los puertos LAN del módem-router para ampliar tu red Wi-Fi.',
      related: ['rj11','router','repetidor','lan','adsl'],
    },
    'rj11': {
      term: 'Puerto RJ11 (ADSL / Línea Telefónica)',
      what: 'Conector pequeño usado para la línea telefónica o internet ADSL (Nauta Hogar). Es el puerto que ETECSA usa para dar el servicio inicial.',
      why: 'Los módem-routers ADSL lo tienen integrado. En TiendaMax no vendemos equipos con este puerto para la conexión principal.',
      how: 'Para mejorar tu internet, conectas uno de nuestros routers (que tienen puerto WAN RJ45) a los puertos LAN del módem-router que te dio ETECSA.',
      related: ['nauta hogar','rj45','lan','wan','adsl'],
    },
    'adsl': {
      term: 'ADSL (Línea Digital Asimétrica)',
      what: 'Tecnología que permite transmitir internet de alta velocidad sobre la línea telefónica tradicional.',
      why: 'Es la tecnología que usa ETECSA para Nauta Hogar. Requiere un módem-router con puerto RJ11.',
      how: 'ETECSA instala un módem-router ADSL en tu casa. Puedes ampliar la señal conectando routers adicionales a sus puertos LAN.',
      related: ['nauta hogar','rj11','modem-router'],
    },
    'repetidor': {
      term: 'Repetidor / Extensor Wi-Fi',
      what: 'Un dispositivo que capta la señal Wi-Fi de tu router principal y la vuelve a emitir para que llegue más lejos.',
      why: 'Ideal si el módem-router de ETECSA o tu router principal están en la sala y la señal no llega a los cuartos o al patio.',
      how: 'Lo enchufas a mitad de camino entre el router y la zona muerta. No necesita cables, solo configuración inalámbrica.',
      related: ['router','nauta hogar','wifi'],
    },
  };

  // Sinónimos → término clave
  const KNOWLEDGE_SYNONYMS = {
    'controlador de carga':'controlador de carga','controlador solar':'controlador de carga',
    'regulador de carga':'controlador de carga','regulador solar':'controlador de carga','controlador':'controlador de carga',
    'ups':'ups','respaldo ininterrumpido':'ups','no break':'ups','nobreak':'ups',
    // Sin "impermeable"/"resistente al agua": esas palabras están en la ficha
    // de una capa de moto y una tienda de campaña, y el filtro las listaba
    // como productos "que cumplen IP66". Aquí solo entran las siglas reales.
    'ip66':'ip66','ip67':'ip66','ip65':'ip66','ip68':'ip66','grado ip':'ip66',
    'puerto wan':'wan','puertos wan':'wan','port wan':'wan','router con wan':'wan',
    'puerto lan':'lan','puertos lan':'lan','port lan':'lan','ethernet':'lan','cable de red':'rj45',
    'wifi6':'wifi 6','wi-fi 6':'wifi 6','wifi 6':'wifi 6','ax1500':'wifi 6','ax3000':'wifi 6','ax1450':'wifi 6','ax1800':'wifi 6','802.11ax':'wifi 6',
    'wifi5':'wifi 5','wi-fi 5':'wifi 5','wifi 5':'wifi 5','wifi5 ':'wifi 5','ac1200':'ac1200','ac1750':'ac1200','ac1900':'ac1200','802.11ac':'wifi 5',
    'mumimo':'mu-mimo','mu-mimo':'mu-mimo','mu mimo':'mu-mimo',
    'beamforming':'beamforming','beam forming':'beamforming',
    'doble banda':'doble banda','dual band':'doble banda','dualband':'doble banda',
    '2.4':'2.4','2.4ghz':'2.4','2 4 ghz':'2.4',
    '5ghz':'5 ghz','5 ghz':'5 ghz','5g wifi':'5 ghz',
    'poe':'poE','power over ethernet':'poE',
    'rj45':'rj45','cable rj45':'rj45',
    'mppt':'mppt','maximum power point':'mppt',
    'pwm':'pwm',
    'lifepo4':'lifepo4','litio hierro':'lifepo4','litio fosfato':'lifepo4','bateria lifepo4':'lifepo4',
    'litio':'litio','bateria de litio':'litio','litio ion':'litio',
    'plomo acido':'plomo acido','plomo-acido':'plomo acido','plomo acida':'plomo acido',
    'gel':'gel','de gel':'gel','bateria de gel':'gel','agm':'gel','sellada':'gel','bateria sellada':'gel',
    'inversor':'inversor','inversora':'inversor','invertidor':'inversor',
    'ondas pura':'ondas pura','onda pura':'ondas pura','senoidal':'ondas pura','onda senoidal':'ondas pura','pure sine':'ondas pura',
    'onda modificada':'onda modificada','onda cuadrada':'onda modificada','modified sine':'onda modificada',
    'inversor hibrido':'inversor hibrido','hibrido':'inversor hibrido',
    'solar':'solar','energia solar':'solar','placa solar':'solar','panel solar':'panel solar',
    'bateria':'bateria','baterias':'bateria',
    'amperio hora':'ah','amperios hora':'ah','ampere hour':'ah',
    'wh':'wh','vatios hora':'wh','watt hora':'wh',
    'voltios':'voltios','voltaje':'voltios','12v':'voltios','24v':'voltios','48v':'voltios',
    '1080p':'1080p','full hd':'1080p','fhd':'1080p','1920x1080':'1080p',
    '4k':'4k','ultra hd':'4k','uhd':'4k','2160p':'4k',
    'vision nocturna':'vision nocturna','nocturna':'vision nocturna','ver de noche':'vision nocturna','infrarrojo':'vision nocturna','infrarrojos':'vision nocturna',
    'ptz':'ptz','pan tilt':'ptz','pan-tilt':'ptz',
    'e27':'e27','rosca e27':'e27','rosca de bombillo':'e27',
    'rfid':'rfid','tarjeta rfid':'rfid','llavero rfid':'rfid',
    'biometrico':'biometrico','biometrica':'biometrico','huella':'biometrico','lector de huella':'biometrico',
    '4g':'4g','4g lte':'4g','router 4g':'4g','sim':'4g','sim card':'4g','doble sim':'doble sim',
    'lte':'lte',
    'switch':'switch','switch de red':'switch','repartidor':'switch',
    'cerradura':'cerradura','cerradura inteligente':'cerradura','cerradura biometrica':'cerradura',
    'camara':'camara','camaras':'camara','camara de seguridad':'camara','videovigilancia':'camara','cctv':'cctv',
    'alarma':'alarma','sistema de alarma':'alarma','sensor de movimiento':'alarma',
    'dvr':'dvr','grabador digital':'dvr',
    'gpon':'gpon','fibra optica':'gpon','fibra':'fibra',
    'wps':'wps',
    'wpa':'wpa','wpa3':'wpa','wpa2':'wpa',
    'qos':'qos','quality of service':'qos',
    'vpn':'vpn','red privada':'vpn',
    'kva':'kv','kilovoltiamper':'kv','kw':'w','kilowatt':'w','watt':'w','vatios':'w',
    'nauta hogar':'nauta hogar','nautahogar':'nauta hogar','nauta':'nauta hogar','servicio nauta':'nauta hogar','internet de etecsa':'nauta hogar',
    'rj11':'rj11','puerto rj11':'rj11','conector telefonico':'rj11','linea telefonica':'rj11','entrada telefonia':'rj11',
    'adsl':'adsl','adsl2':'adsl','xdsl':'adsl',
    'repetidor':'repetidor','repetidor wifi':'repetidor','extensor wifi':'repetidor','amplificador wifi':'repetidor','amplificador de señal':'repetidor','wifi booster':'repetidor','range extender':'repetidor',
    'modem-router':'rj11','modem router':'rj11','modem de etecsa':'rj11','equipo de etecsa':'nauta hogar',
  };

  // ════════════════════════════════════════════════════════════
  //  SISTEMAS PRECONFIGURADOS (combos inteligentes)
  // ════════════════════════════════════════════════════════════
  // Cuando el usuario pide "arma un sistema X", sugerir todos los componentes
  const SISTEMAS = {
    'solar basico': {
      nombre: 'Sistema solar básico (luz + carga celular en apagón)',
      presupuesto: '$200-400 USD',
      componentes: [
        {rol: 'Panel solar', subcat: 'PANELES SOLARES', min: 1},
        {rol: 'Controlador MPPT', subcat: 'CONTROLADORES SOLARES', min: 1},
        {rol: 'Batería', subcat: 'BATERÍAS', min: 1},
        {rol: 'Inversor (onda pura si conectarás nevera)', subcat: 'INVERSORES', min: 1},
      ],
    },
    'solar mediano': {
      nombre: 'Sistema solar mediano (nevera + luces + ventilador en apagón)',
      presupuesto: '$500-1000 USD',
      componentes: [
        {rol: 'Panel solar (mínimo 200W total)', subcat: 'PANELES SOLARES', min: 2},
        {rol: 'Controlador MPPT', subcat: 'CONTROLADORES SOLARES', min: 1},
        {rol: 'Batería (mínimo 100Ah)', subcat: 'BATERÍAS', min: 1},
        {rol: 'Inversor onda pura (mínimo 1000W)', subcat: 'INVERSORES', min: 1},
      ],
    },
    'solar completo': {
      nombre: 'Sistema solar completo (casa completa)',
      presupuesto: '$1500-3000 USD',
      componentes: [
        {rol: 'Paneles solares (mínimo 1000W total)', subcat: 'PANELES SOLARES', min: 4},
        {rol: 'Controlador MPPT (60A+)', subcat: 'CONTROLADORES SOLARES', min: 1},
        {rol: 'Banco de baterías (mínimo 200Ah a 48V)', subcat: 'BATERÍAS', min: 4},
        {rol: 'Inversor híbrido onda pura (mínimo 3kW)', subcat: 'INVERSORES', min: 1},
      ],
    },
    'seguridad casa': {
      nombre: 'Kit de seguridad para casa',
      presupuesto: '$80-300 USD',
      componentes: [
        {rol: 'Cámara(s) de seguridad', subcat: 'CÁMARAS', min: 2},
        {rol: 'Cerradura inteligente (opcional)', subcat: 'CERRADURAS', min: 1},
        {rol: 'Sistema de alarma (opcional)', subcat: 'ALARMAS', min: 1},
      ],
    },
    'internet finca': {
      nombre: 'Internet para finca o zona rural sin fibra',
      presupuesto: '$130-260 USD',
      componentes: [
        {rol: 'Router 4G LTE (con SIM)', subcat: 'ROUTERS', min: 1},
        {rol: 'Antena CPE exterior (opcional, para enlazar a otra casa)', subcat: 'ROUTERS', min: 0},
      ],
    },
    'internet casa': {
      nombre: 'Internet potente para casa con fibra',
      presupuesto: '$80-230 USD',
      componentes: [
        {rol: 'Router Gigabit (Wi-Fi 6 ideal)', subcat: 'ROUTERS', min: 1},
        {rol: 'Repetidor wifi (opcional, si la casa es grande)', subcat: 'ACCESORIOS', min: 0},
      ],
    },
  };

  // Accesorios sugeridos automáticamente cuando compras cierto producto
  const ACCESORIOS_AUTOMATICOS = {
    'PANELES SOLARES': [
      {que: 'Controlador MPPT', subcat: 'CONTROLADORES SOLARES', por: 'Sin esto el panel no carga batería'},
      {que: 'Batería', subcat: 'BATERÍAS', por: 'Para almacenar la energía del panel'},
      {que: 'Inversor', subcat: 'INVERSORES', por: 'Para usar la energía en electrodomésticos AC'},
    ],
    'INVERSORES': [
      {que: 'Batería', subcat: 'BATERÍAS', por: 'El inversor necesita batería para funcionar'},
    ],
    'CÁMARAS': [
      // SIN subcat: no vendemos microSD, y con 'ACCESORIOS' cogía el primer
      // producto de esa subcategoría —que aquí es una funda de asiento de
      // coche— y publicaba "Tarjeta microSD — desde $150.00". Un precio
      // inventado que puede tumbar la venta de una cámara de $25.
      {que: 'Tarjeta microSD', por: 'Para grabar localmente — esa no la vendo, cualquiera de 32-128 GB clase 10 sirve'},
    ],
    'CERRADURAS': [
      {que: 'Pilas AA o batería recargable', subcat: null, por: 'Para alimentar la cerradura (suele usar 4-8 pilas)'},
    ],
  };

  // ════════════════════════════════════════════════════════════
  //  COMPATIBILIDAD INVERSOR ↔ ELECTRODOMÉSTICOS (potencia real)
  // ════════════════════════════════════════════════════════════
  const CONSUMO_EQUIPOS = {
    'bombilla led': {w: 10, pico: 10, categoria:'iluminación'},
    'foco led': {w: 15, pico: 15, categoria:'iluminación'},
    'bombilla incandescente': {w: 60, pico: 60, categoria:'iluminación'},
    'celular': {w: 15, pico: 15, categoria:'carga'},
    'laptop': {w: 65, pico: 65, categoria:'carga'},
    'pc': {w: 200, pico: 250, categoria:'cómputo'},
    'computadora': {w: 200, pico: 250, categoria:'cómputo'},
    'tv led': {w: 80, pico: 120, categoria:'entretenimiento'},
    'tv lcd': {w: 120, pico: 180, categoria:'entretenimiento'},
    'ventilador': {w: 50, pico: 80, categoria:'confort'},
    'abanico': {w: 50, pico: 80, categoria:'confort'},
    'nevera': {w: 150, pico: 600, categoria:'electrodoméstico', nota:'Pico de 600W al arrancar el compresor'},
    'refrigerador': {w: 150, pico: 600, categoria:'electrodoméstico', nota:'Pico de 600W al arrancar el compresor'},
    'congelador': {w: 200, pico: 800, categoria:'electrodoméstico'},
    'microondas': {w: 800, pico: 1000, categoria:'electrodoméstico'},
    'olla arrocera': {w: 400, pico: 500, categoria:'electrodoméstico'},
    'plancha': {w: 1000, pico: 1000, categoria:'electrodoméstico'},
    'lavadora': {w: 500, pico: 1500, categoria:'electrodoméstico', nota:'Pico de 1500W al arrancar motor'},
    'aire 12000': {w: 1000, pico: 2500, categoria:'climatización', nota:'12.000 BTU, pico 2500W al arrancar compresor'},
    'split 12000': {w: 1000, pico: 2500, categoria:'climatización'},
    'aire 18000': {w: 1500, pico: 3500, categoria:'climatización', nota:'18.000 BTU'},
    'bomba de agua': {w: 300, pico: 800, categoria:'plomería'},
  };

  // Tabla de inversores: qué soporta cada potencia
  const INVERSOR_POTENCIA = [
    {potencia_w: 500, kva: '0.6 kVa', soporta: ['2-3 bombillas LED', 'celular', 'laptop', 'ventilador'], no_soporta: ['nevera', 'aire', 'lavadora', 'microondas'], recomendado_para: 'Luz + carga + ventilador en apagón corto'},
    {potencia_w: 1000, kva: '1.2 kVa', soporta: ['Lo anterior + TV LED', 'PC básica'], no_soporta: ['nevera (pico 600W!)', 'aire', 'lavadora', 'microondas'], recomendado_para: 'Habitación con TV y luces'},
    {potencia_w: 1500, kva: '1.8 kVa', soporta: ['Lo anterior + nevera pequeña'], no_soporta: ['aire acondicionado', 'lavadora', 'microondas'], recomendado_para: 'Cocina básica + nevera + luces'},
    {potencia_w: 2000, kva: '2.4 kVa', soporta: ['Lo anterior + olla arrocera', 'bomba de agua'], no_soporta: ['aire acondicionado', 'lavadora', 'microondas'], recomendado_para: 'Casa pequeña sin aire'},
    {potencia_w: 3000, kva: '3.6 kVa', soporta: ['Lo anterior + lavadora', 'microondas corto'], no_soporta: ['aire 18000 BTU'], recomendado_para: 'Casa mediana con lavadora'},
    {potencia_w: 3600, kva: '4.3 kVa', soporta: ['Lo anterior + aire 12000 BTU'], no_soporta: ['aire 18000 BTU + nevera simultáneo'], recomendado_para: 'Casa con aire 12000 BTU'},
    {potencia_w: 5000, kva: '6.0 kVa', soporta: ['Casa completa + aire 12000 BTU + lavadora + nevera'], no_soporta: ['Aires múltiples de 18000+'], recomendado_para: 'Casa grande con todo'},
    {potencia_w: 8000, kva: '10 kVa', soporta: ['Casa completa con varios aires + cocina eléctrica'], no_soporta: ['Equipos industriales'], recomendado_para: 'Negocio o casa muy grande'},
  ];

  // ════════════════════════════════════════════════════════════
  //  ENVÍOS POR MUNICIPIO/PROVINCIA
  //  Las zonas CON mensajería no viven aquí: las pone el dueño en ⚙️
  //  Configuración → 🚚 Mensajería y llegan en config.json (ver _enviosCfg).
  //  Esta tabla solo sirve para reconocer provincias y municipios en el texto.
  //  NO se publican precios de envío — se coordinan por WhatsApp.
  //  Para zonas fuera de este alcance, también coordinar por WhatsApp (envío por vía).
  // ════════════════════════════════════════════════════════════
  const ENVIOS_HABANA = [
    {municipio: 'Habana Vieja', nota: 'Zona céntrica, entrega rápida'},
    {municipio: 'Centro Habana', nota: 'Zona céntrica'},
    {municipio: 'Cerro', nota: ''},
    {municipio: '10 de Octubre', nota: ''},
    {municipio: 'La Lisa', nota: ''},
    {municipio: 'Marianao', nota: ''},
    {municipio: 'Playa', nota: 'Miramar, Vedado incluidos'},
    {municipio: 'Plaza de la Revolución', nota: 'Vedado, Nuevo Vedado'},
    {municipio: 'Regla', nota: 'Requiere cruce de bahía'},
    {municipio: 'Habana del Este', nota: 'Alamar, Guanabo'},
    {municipio: 'Cotorro', nota: 'Zona más alejada'},
    {municipio: 'Arroyo Naranjo', nota: ''},
    {municipio: 'San Miguel del Padrón', nota: ''},
    {municipio: 'Boyeros', nota: 'Aeropuerto, Santiago de las Vegas'},
  ];
  // Provincias SIN cobertura directa — coordinar por WhatsApp (envío por vía)
  const ENVIOS_VIA_WHATSAPP = [
    {provincia: 'Pinar del Río', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Artemisa', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Mayabeque', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Matanzas', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Villa Clara', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Cienfuegos', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Sancti Spíritus', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Ciego de Ávila', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Camagüey', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Las Tunas', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Holguín', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Granma', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Santiago de Cuba', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Guantánamo', nota: 'Coordinar por WhatsApp — envío por vía'},
    {provincia: 'Isla de la Juventud', nota: 'Coordinar por WhatsApp — envío por vía'},
  ];

  // ════════════════════════════════════════════════════════════
  //  MÉTODOS DE PAGO DETALLADOS
  // ════════════════════════════════════════════════════════════
  /* La lista de métodos vive AQUÍ y en ningún otro sitio. R.pago la usa para
     armar su respuesta: si se escribe la lista a mano en el texto, el dato y
     el mensaje acaban diciendo cosas distintas y nadie se entera hasta que un
     cliente intenta pagar con algo que ya no se acepta. */
  const METODOS_PAGO = [
    {metodo: 'Efectivo USD', detalle: 'Billetes USD en efectivo al recibir. Preferible para montos altos.', disponible: true, comision: 0},
    // El detalle es una FUNCIÓN, no una plantilla: METODOS_PAGO se construye al
    // cargar el módulo, cuando TASA_MN todavía vale 0 porque la config llega
    // después (_sincronizar). Con la plantilla, la respuesta de pagos —la más
    // consultada— decía "0 MN = 1 USD" siempre, en producción.
    {metodo: 'Efectivo MN', detalle: () => `Pesos cubanos (MN) al recibir, a la tasa del día${TASA_MN > 0 ? ` (${TASA_MN} MN = 1 USD, margen ya incluido)` : ''}.`, disponible: true, comision: 0},
    {metodo: 'Zelle', detalle: 'Por ahora no se acepta.', disponible: false, comision: 0},
    {metodo: 'EnZona / Transfermóvil', detalle: 'No se aceptan.', disponible: false, comision: 0},
    {metodo: 'Transferencia bancaria (BPA, BANMET, Bandec)', detalle: 'No se acepta.', disponible: false, comision: 0},
    {metodo: 'Crypto (USDT, BTC)', detalle: 'Pago en criptomonedas estables. Confirmar wallet y monto con anticipación.', disponible: false, comision: 0, nota: 'Próximamente disponible'},
  ];


  // ════════════════════════════════════════════════════════════
  //  ESTADO + MEMORIA DE CONTEXTO
  // ════════════════════════════════════════════════════════════
  let _panelOpen = false;
  let _messages = [];
  let _sending = false;
  let _lastProductsShown = [];
  let _lastCompare = [];
  // Memoria: producto mencionado en la última consulta, presupuesto del usuario, etc.
  let _context = {
    lastProduct: null,       // último producto del que habló
    lastIntent: null,
    lastCategory: null,
    categoriaPedida: null,   // la categoría que detectIntent acaba de reconocer
    presupuesto: null,       // si mencionó un presupuesto
    pendiente: null,         // qué significa "sí" ahora mismo (ver R.confirmacion)
    conversationStep: 0,
  };

  // ════════════════════════════════════════════════════════════
  //  HELPERS
  // ════════════════════════════════════════════════════════════
  const $ = (s, p=document) => p.querySelector(s);
  const $$ = (s, p=document) => Array.from(p.querySelectorAll(s));

  // NFKD y no NFD: «hAP ax³» tiene que leerse «hap ax3». Con NFD el ³ se
  // borraba, el modelo quedaba en «ax» y el cliente que escribe «ax3» no
  // lo encontraba por su nombre.
  function normalize(s){
    return String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'');
  }
  /* Las viscosidades SAE se escriben de tres formas —«10w40», «10W-40»,
     «10W - 40»— y el catálogo usa las dos últimas, así que quien escribía
     «aceite 10w40» no encontraba el «Defender 10W-40» que sí estaba. Se
     escriben igual en los dos lados de la comparación: 10w40. Solo los
     grados que existen, para no tocar «10 W 40 cm». */
  // Motor (5W-30, 10W-40…) y transmisión (80W-90, 75W-90, 85W-140): sin las de engranajes, «80W-90» se
  // quedaba en «80w 90», R.familia no veía viscosidad y listaba TODOS los aceites de transmisión
  // (el CVT sintético entre los minerales, que dañaría una caja manual).
  const _SAE = /\b(0|5|10|15|20|25|70|75|80|85)\s*w\s*-?\s*(20|30|40|50|60|80|90|110|140)\b/g;
  function cleanForMatch(s){
    let n = normalize(s).replace(_SAE, '$1w$2').replace(/[^a-z0-9\s.]/g,' ').replace(/\s+/g,' ').trim();
    return n;
  }
  function escapeHtml(s){
    return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  }
  function escapeAttr(s){
    return String(s||'').replace(/["'<>&]/g, c => ({'"':'&quot;',"'":'&#39;','<':'&lt;','>':'&gt;','&':'&amp;'})[c]);
  }
  function fmtUSD(n){ return '$' + (Number(n)||0).toFixed(2); }
  /* El precio de UN PRODUCTO, en la moneda en que se vende: «280 MN» si es de
     precio fijo en pesos (moneda:'MN'), «$30.00» si no. Pasar un producto de
     MN por fmtUSD decía «$280.00 USD · 267.400 MN»: la misma mentira que ya
     se corrigió en la tienda. */
  const _esMN = p => !!p && p.moneda === 'MN';
  function _mnTxt(n){ return String(Math.round(Number(n)||0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' MN'; }
  function fmtP(p, valor){
    const v = (valor === undefined) ? (p && p.precio) : valor;
    return _esMN(p) ? _mnTxt(v) : fmtUSD(v);
  }
  // Lo que va detrás del precio como referencia en la otra moneda; un
  // producto en MN no tiene otra: ya está en pesos.
  function fmtMNde(p){ return _esMN(p) ? '' : fmtMN(p.precio); }
  function fmtMN(usd){
    // Sin tasa configurada devuelve vacío: mejor no decir nada que
    // anunciar "0 MN" y que parezca que el producto es gratis.
    if(!TASA_MN || TASA_MN <= 0) return '';
    return Math.round((Number(usd)||0) * TASA_MN).toLocaleString('es-ES') + ' MN';
  }
  function catIcon(cat){
    const c = CATEGORIAS.find(x => x.nombre === cat);
    return c ? c.icono : '📦';
  }
  // Almacén de cada producto (Yan 2026-12-18): Max lo dice en la ficha.
  // Solo los dos almacenes conocidos; sin asignar o desconocido, no se inventa.
  const _ALMACENES = {'alm_1796605239010':'Vedado', 'alm_1796605376213':'Piezas de Moto'};
  function almacenText(p){
    const id = (p && (p.almacenId || (p._orig && p._orig.almacenId))) || '';
    return _ALMACENES[id] || '';
  }
  function stockText(p){
    // Un producto digital no tiene almacén: el código se compra al pedirlo.
    if(p._orig && p._orig.digital) return '<em>Código por WhatsApp</em>';
    const alm = almacenText(p);
    const donde = alm ? ` · 🏬 ${alm}` : '';
    if(p.stock === 0) return `<em style="color:#ff8888">Agotado</em>${donde}`;
    if(p.stock <= 3) return `<em style="color:#ffb347">Solo ${p.stock} u</em>${donde}`;
    return `<em>${p.stock} en stock</em>${donde}`;
  }
  // La ficha publicada: /p/<nombre-corto> (tmUrlProducto, en el bundle).
  // Sin el bundle, producto-<id>.html, que existe siempre como salto.
  function productUrl(p){
    if(!p) return SITE_URL;
    const o = p._orig || p;
    if (typeof tmUrlProducto === 'function') return tmUrlProducto(o);
    return SITE_URL + '/p/producto-' + p.id + '.html';
  }
  // Imagen con fallback multinivel (principal → thumb → placeholder local)
  function imageUrl(p){
    if(!p || !p.imagen) return null;
    // Si la imagen incluye tiendamax.org, también generar versión /imagenes/thumbs/
    let img = p.imagen;
    // Reemplazar /imagenes/ por /imagenes/thumbs/ si existe (miniaturas más ligeras)
    if(img.includes('/imagenes/') && !img.includes('/thumbs/')){
      const thumbUrl = img.replace('/imagenes/', '/imagenes/thumbs/');
      return { primary: img, thumb: thumbUrl, fallback: true };
    }
    return { primary: img, thumb: img, fallback: true };
  }
  const PLACEHOLDER_IMG = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 44 44%22%3E%3Crect width=%2244%22 height=%2244%22 fill=%22%23252525%22/%3E%3Ctext x=%2250%25%22 y=%2255%25%22 text-anchor=%22middle%22 font-size=%2218%22%3E📦%3C/text%3E%3C/svg%3E';
  const PLACEHOLDER_IMG_SM = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 42 42%22%3E%3Crect width=%2242%22 height=%2242%22 fill=%22%23252525%22/%3E%3Ctext x=%2250%25%22 y=%2255%25%22 text-anchor=%22middle%22 font-size=%2216%22%3E📦%3C/text%3E%3C/svg%3E';

  // ════════════════════════════════════════════════════════════
  //  BÚSQUEDA DE PRODUCTOS
  // ════════════════════════════════════════════════════════════
  /* Palabras que no dicen nada de lo que se busca. Sin esta lista, "quiero
     UN inversor" puntuaba "un" como si fuera un término, y como la
     comparación era por subcadena casaba dentro de "g-UN" y
     "com-UN-icador": una pistola de masaje sacaba 21 puntos con esa
     pregunta, a dos del inversor de verdad. */
  const _VACIAS = new Set([
    'el','la','los','las','un','una','unos','unas','lo','al','del','de','a','en',
    'y','o','u','que','qué','se','su','sus','mi','mis','tu','tus','me','te','le',
    'les','por','para','con','sin','como','cómo','muy','mas','más','pero','si',
    'no','ya','hay','es','son','esta','está','estan','están','ser','tener','tiene',
    'tienen','quiero','queria','quería','busco','buscar','necesito','dame','ver',
    'hola','buenas','porfa','favor','gracias','algo','alguna','alguno','cual','cuál',
    'donde','dónde','cuando','cuándo','cuanto','cuánto','vendes','venden','tengo',
    /* «tienes» faltaba, y no por descuido inocente: _casaConPlural le quita
       el «-es» para probar el singular y queda «tien», que casa con el
       principio de «TIENDA de Campaña». «¿Tienes el hap ac3?» contestaba con
       la tienda de campaña. Lo mismo para las otras formas de tener/vender. */
    'tienes','tenes','tenemos','vende','vendemos','manejan','manejas',
  ]);
  /* Casa por PRINCIPIO de palabra, no por trozo suelto. Así "router" sigue
     encontrando "routers" y "camara" encuentra "camaras", pero "un" deja de
     encontrarse dentro de "gun". */
  function _casaPalabra(texto, w){
    if(!texto || !w) return false;
    let i = texto.indexOf(w);
    while(i !== -1){
      if(i === 0 || texto.charCodeAt(i - 1) === 32) return true;   // ' '
      i = texto.indexOf(w, i + 1);
    }
    return false;
  }
  /* La gente pregunta en plural ("tienen neveras") y el catálogo está en
     singular ("Nevera Horizontal Milexus"). Como la comparación va de la
     consulta al texto, el plural no encontraba nada y "tienen neveras",
     "lavadoras", "televisores" o "repetidores" caían en "no te entendí"
     teniendo el producto en stock. Se prueba también el singular. */
  function _casaConPlural(texto, w){
    if(_casaPalabra(texto, w)) return true;
    if(w.length > 4 && w.endsWith('es') && _casaPalabra(texto, w.slice(0, -2))) return true;
    if(w.length > 3 && w.endsWith('s') && _casaPalabra(texto, w.slice(0, -1))) return true;
    return false;
  }
  /* ── SINÓNIMOS: cómo LLAMA la gente a lo que vendes ───────────────────
     max-sinonimos.json = { productos: { "<id>": ["frase", …] },
                            categorias: { "<CATEGORIA>": ["palabra", …] } }.
     «Estación de carga», «power station» y «planta portátil» son la misma
     BLUETTI AC180, y ninguna de las tres está en su nombre: la búsqueda por
     palabras sacaba cargadores y un MPPT. Los sinónimos solo SUMAN puntos:
     una frase de producto que aparece en el mensaje (todas sus palabras,
     sin tildes, singular o plural) cuenta como coincidencia de NOMBRE; una de
     categoría sesga hacia ella, con menos peso, y solo a lo que ya puntuaba.
     Nunca quitan un resultado, ni tocan la regla del modelo (m5 no es m2) ni
     la de «lo agotado por nombre devuelve su ficha». Sin el archivo, o con un
     error, Max funciona exactamente igual que sin ellos. */
  let _SIN = { prod: new Map(), cat: [] };
  function _prepSin(f){
    const t = cleanForMatch(f);
    const pal = t.split(' ').filter(w => w && !_VACIAS.has(w));
    return pal.length ? { t, pal } : null;
  }
  function _ponerSinonimos(datos){
    const nuevo = { prod: new Map(), cat: [] };
    try {
      const P = datos && datos.productos, C = datos && datos.categorias;
      if(P && typeof P === 'object') Object.keys(P).forEach(id => {
        const fr = (Array.isArray(P[id]) ? P[id] : []).map(_prepSin).filter(Boolean);
        if(fr.length) nuevo.prod.set(String(id), fr);
      });
      if(C && typeof C === 'object') Object.keys(C).forEach(cat => {
        const fr = (Array.isArray(C[cat]) ? C[cat] : []).map(_prepSin).filter(Boolean);
        if(fr.length) nuevo.cat.push({ cat: cleanForMatch(cat), fr });
      });
    } catch(e){ return; }
    _SIN = nuevo;
  }
  let _ensenadoTs = 0, _sinonimosTs = 0;
function _cargarSinonimos(){
    try {
       _sinonimosTs = Date.now();
      fetch('/max-sinonimos.json', { cache: 'no-cache' })
        .then(r => r.ok ? r.json() : null).then(d => { if(d) _ponerSinonimos(d); }).catch(() => {});
    } catch(e){}
  }
  _cargarSinonimos();
  /* La mejor frase que casa: {n: cuántas palabras tiene, cob: qué parte de lo
     que dijo el cliente cubre}. La cobertura importa: «celular» es sinónimo de
     un smartphone, pero en «para cargar el celular» solo cubre la mitad de lo
     que dijo (lo otro es cargar): ahí no es el producto, es para qué lo quiere. */
  function _frasesCasan(frases, q){
    if(!frases || !q) return null;
    const toks = q.split(' ');
    const set = new Set(toks);
    const esta = w => set.has(w) || set.has(w + 's') || set.has(w + 'es')
      || (w.length > 3 && w.endsWith('s') && set.has(w.slice(0, -1)))
      || (w.length > 4 && w.endsWith('es') && set.has(w.slice(0, -2)));
    let mejor = 0, mejorF = null;
    for(const f of frases) if(f.pal.length > mejor && f.pal.every(esta)) { mejor = f.pal.length; mejorF = f; }
    if(!mejor) return null;
    const contenido = toks.filter(w => w.length > 1 && !_VACIAS.has(w)).length || 1;
    return { n: mejor, cob: Math.min(1, mejor / contenido), f: mejorF };
  }
  const _SIN_COB = 0.6;       // desde aquí el sinónimo cuenta como el NOMBRE del producto
  /* AUTOMÁTICO, sin que nadie lo escriba: lo que el cliente pide con DOS o más
     palabras y que están TODAS en el arranque del nombre del producto («panel
     solar» → «Panel Solar Fotovoltaico GCL…», «batería litio» → «Batería
     Recargable de Litio…») cuenta como el nombre. El tipo de producto va casi
     siempre al principio del nombre, así que un producto nuevo se reconoce desde
     el minuto en que entra al catálogo, sin esperar a que alguien le añada
     sinónimos. Con UNA palabra no actúa (eso ya lo resuelven las familias y los
     tipos), y si el cliente nombró un modelo que el arranque no trae, no casa. */
  const _LEAD = new Map();
  function _lead(p){
    const k = String(p.id) + '|' + p.nombre;
    let v = _LEAD.get(k);
    if(v === undefined){
      const toks = cleanForMatch(String(p.nombre || '').split('|')[0]).split(' ')
        .filter(w => w.length > 1 && !_VACIAS.has(w)).slice(0, 5);
      v = toks.length >= 2 ? toks.join(' ') : '';
      _LEAD.set(k, v);
    }
    return v;
  }
  function _autoInfo(p, q){
    if(!p || !q) return null;
    const lead = _lead(p);
    if(!lead) return null;
    const qw = q.split(' ').filter(w => w.length > 1 && !_VACIAS.has(w));
    if(qw.length < 2) return null;
    return qw.every(w => _casaConPlural(lead, w)) ? { n: qw.length, cob: 1 } : null;
  }
  function _sinInfo(p, q){
    const f = (_SIN.prod.size && p) ? _frasesCasan(_SIN.prod.get(String(p.id)), q) : null;
    const a = _autoInfo(p, q);
    return (a && (!f || a.n > f.n)) ? a : f;
  }
  const _sinonimoProducto = (p, q) => { const i = _sinInfo(p, q); return i ? i.n : 0; };
  function _sinonimoCategoria(p, q){
    if(!_SIN.cat.length || !p) return false;
    const c = cleanForMatch(p.categoria || '');
    return _SIN.cat.some(x => x.cat === c && _frasesCasan(x.fr, q));
  }

  function scoreProduct(p, q){
    if(!q) return 0;
    const _si = _sinInfo(p, q);
    const _nombrado = _si && _si.n >= 2 && _si.f && cleanForMatch(p.nombre).includes(_si.f.t);
    const extra = !_si ? 0 : ((_si.cob >= _SIN_COB || _nombrado) ? 80 + 6 * Math.min(_si.n, 4) : 25);
    const nombre = cleanForMatch(p.nombre);
    const desc = cleanForMatch(p.descripcion || '');
    const cat = cleanForMatch(p.categoria || '');
    const sub = cleanForMatch(p.subcategoria || '');
    const specs = cleanForMatch((p.specs||[]).join(' '));
    let score = 0;
    if(nombre === q) score += 100;
    let qWords = q.split(' ').filter(w => w.length > 1 && !_VACIAS.has(w));
    // Si la pregunta era TODA palabras vacías no queda nada que puntuar; se
    // vuelve a las de antes para no dejar de encontrar lo que sí se pedía.
    if(!qWords.length) qWords = q.split(' ').filter(w => w.length > 2);
    if(!qWords.length) return extra;
    const allInName = qWords.every(w => _casaConPlural(nombre, w));
    if(allInName) score += 50;
    const someInName = qWords.filter(w => _casaConPlural(nombre, w)).length;
    score += someInName * 12;
    if(specs.includes(q)) score += 25;
    const someInSpecs = qWords.filter(w => _casaConPlural(specs, w)).length;
    score += someInSpecs * 6;
    if(sub.includes(q)) score += 20;
    const someInSub = qWords.filter(w => _casaConPlural(sub, w)).length;
    score += someInSub * 5;
    if(desc.includes(q)) score += 10;
    const someInDesc = qWords.filter(w => _casaConPlural(desc, w)).length;
    score += someInDesc * 3;
    if(cat.includes(q)) score += 8;
    if(score > 0 && _sinonimoCategoria(p, q)) score += 10;
    return score + extra;
  }

  /* ¿El producto casa con lo que pidieron en algo IDENTIFICATIVO —el nombre,
     la subcategoría o la ficha— o solo lo menciona de pasada en el texto
     largo? "Tienen paneles solares" sacaba un interruptor de transferencia
     como primer resultado, porque su descripción nombra los paneles. Es
     verdad que está relacionado; no es verdad que sea un panel. La respuesta
     tiene que decir cuál de las dos cosas es. */
  function _matchFuerte(p, q){
    if(_sinonimoProducto(p, q)) return true;
    const qWords = String(q || '').split(' ').filter(w => w.length > 1 && !_VACIAS.has(w));
    if(!qWords.length) return false;
    const donde = cleanForMatch(p.nombre) + ' ' +
                  cleanForMatch(p.subcategoria || '') + ' ' +
                  cleanForMatch((p.specs || []).join(' '));
    return qWords.some(w => _casaConPlural(donde, w));
  }

  /* ── LO QUE NO SE VENDE ────────────────────────────────────────────────
     Cada línea está comprobada contra productos.json: cero coincidencias en
     el catálogo. Sin esto, la búsqueda difusa contestaba "tienen paneles
     solares" con un interruptor de transferencia y una cámara que se llama
     "Solar", y el cliente se iba creyendo que sí. Decir que no también es
     una respuesta —y ahorra el viaje—; ofrecer lo más cercano de verdad es
     lo que puede salvar la venta.

     REGLA: antes de añadir una línea aquí, comprobar que de verdad no está en
     el catálogo. Decirle que no a un cliente por algo que sí tienes es peor
     que el fallo que esto arregla. */
  const NO_VENDEMOS = [
    // Paneles solares estuvo aquí hasta que entró uno al catálogo (un GCL de 620 W):
    // decir «no vendo» de algo que se vende es peor que el fallo que esto arregla.
    // "portátil" a secas se salió de madre: el catálogo tiene un "Generador
    // Solar Portátil BLUETTI" y a quien preguntaba por él se le contestaba
    // "laptops no manejo". Aquí solo caben las formas que hablan de una
    // computadora, no cualquier cosa que se pueda cargar.
    { re: /\b(laptop\w*|notebook\w*|(computador\w*|ordenador\w*|pc)\s+port[aá]til\w*)\b/i,
      que: 'laptops',
      nota: 'Laptops no manejo.',
      // Aquí decía «en PC tengo un equipo de escritorio»: la categoría PC Y
      // LAPTOPS está apagada en el panel y ese equipo no se ve en la tienda.
      // Una oferta fija no puede seguir al catálogo; sin oferta no miente.
      ofrecer: '',
      apagado: true,
      botones: ['📦 Categorías','💬 WhatsApp'] },
    // Lo que no se vende son los de COMBUSTIBLE. "generador" a secas dejaba
    // fuera al generador solar que sí está en la tienda, y con stock.
    { re: /\b(planta el[eé]ctrica|motogenerador\w*|generador\w*\s+(de\s+)?(gasolina|di[eé]sel|diesel|combustible|gas)\b|planta\s+(de\s+)?(gasolina|di[eé]sel|diesel))/i,
      que: 'plantas eléctricas',
      nota: 'Plantas eléctricas y generadores de combustible no vendo.',
      ofrecer: 'Para el apagón sí tengo inversores con batería y estaciones de energía, que es la otra forma de resolverlo.',
      botones: ['⚡ Ver inversores','💬 WhatsApp'] },
    { re: /\b(bicicletas?|bici|bicis|patinetes?)\b/i,
      que: 'bicicletas',
      nota: 'Bicicletas no tengo (ni eléctricas ni normales).',
      ofrecer: 'Lo que sí tengo es una <strong>moto eléctrica</strong>: no es una bicicleta, pero resuelve el transporte.',
      mostrar: /moto el[eé]ctrica/i,
      botones: ['🛵 MOTOS','💬 WhatsApp'] },
    { re: /\b(recargas?|saldo)\b[^.?]{0,14}\b(nauta|etecsa|cubacel|m[oó]vil|celular|telef\w*)\b|\b(nauta|etecsa|cubacel)\b[^.?]{0,14}\b(recargas?|saldo)\b/i,
      que: 'recargas de saldo',
      nota: 'Recargas de Nauta o de saldo móvil no las manejo.',
      ofrecer: '',
      botones: ['📦 Categorías','💬 WhatsApp'] },
    { re: /\b(tarjeta\w*\s+sim|sim card|chip de datos)\b/i,
      que: 'tarjetas SIM',
      nota: 'Tarjetas SIM no vendo — esas las da ETECSA.',
      ofrecer: '',
      botones: ['📶 Ver routers','💬 WhatsApp'] },
    { re: /\b(micro\s?sd|tarjeta\w*\s+de\s+memoria|memoria\s+sd)\b/i,
      que: 'tarjetas de memoria',
      nota: 'Tarjetas de memoria microSD no vendo.',
      ofrecer: 'Si es para una cámara, cualquiera de 32-128 GB clase 10 te sirve.',
      botones: ['🔒 Ver cámaras','💬 WhatsApp'] },
    /* Tarjetas de regalo, saldos y recargas de juegos (categoría TARJETAS) y
       el PC gamer (PC Y LAPTOPS): están en el catálogo pero APAGADAS en el
       panel hasta que el dueño las encienda, y desde la tienda no existen.
       Sin estas líneas Max contestaba «tarjeta PlayStation» con los métodos
       de pago, «Apple Gift Card» con un altavoz y «Free Fire» con el recuento
       del catálogo. Se callan solas cuando se encienden: noVendemosPara deja
       pasar la pregunta si hay con stock algo cuyo NOMBRE encaje (las
       regexes están escritas para que los nombres de esos productos casen).
       Marca de plataforma sola NO cuenta (¿corre Free Fire?, ver Netflix):
       hace falta la palabra de tarjeta, saldo, recarga o código al lado. */
    { re: /\b(tarjeta\w*|saldo|gift\s?card|recarga\w*|c[oó]digo\w*)\s+(de\s+|para\s+)?(play\s?station|psn|xbox|steam|roblox|netflix|spotify|amazon|google\s?play|apple|itunes|nintendo|razer|fortnite|free\s?fire|pubg|disney|hbo|youtube)\b|\b(play\s?station|psn|xbox|steam|apple|amazon|google\s?play|nintendo)\s+(store\s+)?(gift\s?card|card|plus|pass)\b|\b(diamantes?|recarga\w*|uc|saldo|c[oó]digos?|robux|v-?bucks)\b.{0,16}\b(free\s?fire|pubg|fortnite|roblox)\b|\bspotify\s+premium\b|\b(visa|master\s?card)\b.{0,24}\b(prepag\w*|virtual\w*|recargable\w*|regalo)\b|\btarjeta\w*\s+(prepag\w*|virtual\w*|internacional\w*|de\s+regalo)\b/i,
      que: 'tarjetas de regalo y recargas',
      nota: 'Tarjetas de regalo, saldos y recargas de juegos no las tengo disponibles ahora mismo.',
      ofrecer: '',
      temprano: true,
      // Los productos EXISTEN, pero su categoría está apagada en el panel
      // (ver el comentario de arriba). tests/comandos_check.mjs lo distingue de
      // una línea que niega algo comprable.
      apagado: true,
      botones: ['📦 Categorías','💬 WhatsApp'] },
    { re: /\b(pc|computador\w*|ordenador\w*)\s+(gamer|gaming|de\s+escritorio|de\s+mesa)\b|\b(setup|equipo)\s+(gamer|gaming)\b|\bpc\s?gamer\b/i,
      que: 'computadoras de escritorio',
      nota: 'Computadoras de escritorio y equipos gamer no los manejo ahora mismo.',
      ofrecer: '',
      apagado: true,
      botones: ['📦 Categorías','💬 WhatsApp'] },
    { re: /\bont\b|\bmodem de fibra\b|\bm[oó]dem de fibra\b/i,
      que: 'equipos de fibra (ONT)',
      nota: 'Equipos de fibra (ONT) no vendo — esos los pone ETECSA.',
      ofrecer: 'Lo que sí tengo son routers y repetidores para mejorar la red que ya tengas.',
      botones: ['📶 Ver routers','💬 WhatsApp'] },
  ];

  /* La entrada de NO_VENDEMOS que aplica a este mensaje, o null.
   *
   * Decir "eso no lo vendo" de algo que SÍ está en la tienda es peor que el
   * fallo que NO_VENDEMOS vino a arreglar: al cliente se le cierra la puerta y
   * se va. Y no es hipotético — pasó con "generador", que descartaba al
   * Generador Solar Portátil BLUETTI teniéndolo con stock.
   *
   * Los patrones se afinan arriba, pero el catálogo lo edita el dueño desde el
   * panel cada semana y una lista fija aquí no puede seguirle el ritmo: mañana
   * entra un producto que encaja con un patrón de estos y nadie se acuerda de
   * venir a tocarlo. Por eso la última palabra la tiene el catálogo — si hay
   * algo con stock que se llame así, esto no contesta y la pregunta sigue su
   * camino a la búsqueda normal, que enseñará el producto.
   */
  function noVendemosPara(text){
    const hit = NO_VENDEMOS.find(x => x.re.test(text));
    if(!hit) return null;
    const loTengo = PRODUCTOS.some(p => p && Number(p.stock) > 0 && hit.re.test(p.nombre || ''));
    return loTengo ? null : hit;
  }

  /* Un panel solar de verdad: de la subcategoría PANELES SOLARES o, si el dueño
     lo puso en otra (hoy está en ACCESORIOS), el que su nombre dice. No cuentan
     la base ni el soporte («Base para Paneles»), que cuelgan de la misma palabra. */
  function _esPanelSolar(p){
    if(!p) return false;
    if((p.subcategoria || '').toUpperCase() === 'PANELES SOLARES') return true;
    const n = String(p.nombre || '');
    return /\bpanel(es)?\s+(solar(es)?|fotovoltaic\w*)\b|\bpanel\b.*\bfotovoltaic\w*/i.test(n)
      && !/\b(base|soporte|estructura|riel|rack|kit|controlador|cargador|inversor)\b/i.test(n);
  }
  /** Potencia del panel, en W, leída de su nombre («…-620W»); 0 si no la dice. */
  function _panelW(p){
    const m = String((p && p.nombre) || '').match(/(\d{2,4})\s*w\b/i);
    return m ? parseInt(m[1], 10) : 0;
  }
  function _enSubcat(p, subcat){
    return subcat === 'PANELES SOLARES' ? _esPanelSolar(p) : (p.subcategoria || '').toUpperCase() === subcat;
  }

  function _buscarPuntuados(query, opts={}){
    const { includeAgotados=false, filterFn=null, presupuesto=null } = opts;
    const q = _expandirConsulta(cleanForMatch(query));
    if(!q || q.length < 2) return [];
    let list = PRODUCTOS
      .map(p => ({p, s: scoreProduct(p, q), sin: _sinonimoProducto(p, q) > 0}))
      .filter(x => x.s > 0);
    if(filterFn) list = list.filter(x => filterFn(x.p));
    if(!includeAgotados) list = list.filter(x => x.p.stock > 0);
    if(presupuesto) list = list.filter(x => x.p.precio <= presupuesto);
    /* Lo que puntúa a menos de un tercio del primero no está «relacionado»:
       es ruido con una palabra en común. «¿Qué precio tiene el compresor?»
       sacaba el Compresor de Aire y, al lado, el Changan CS75. El corte es
       relativo a propósito: en una consulta floja el mejor también puntúa
       poco y ahí no hay nada que cortar. */
    /* Si el cliente NOMBRÓ un modelo que existe en algún nombre, el que lleva
       OTRO modelo no es un pariente: es el equivocado. Mismo criterio que
       detectProductMentions, que aquí faltaba: al entrar el hAP ax³ (su
       ficha habla de la serie hAP), «tienes el hap ac3» dejó de dar la ficha
       del ac3 y sacaba los dos. Solo modelos con letra y cifra: una cifra
       suelta aquí puede ser un precio («algo por 150»). */
    const _esMod = w => w.length >= 2 && w.length <= 6 && /[a-z]/.test(w) && /\d/.test(w);
    const _modsDe = p => cleanForMatch(p.nombre).split(' ').filter(_esMod);
    const _pedidos = q.split(' ').filter(_esMod)
      .filter(m => list.some(x => _modsDe(x.p).includes(m)));
    if(_pedidos.length){
      const _limpio = list.filter(x => { const ms = _modsDe(x.p);
        return !ms.length || _pedidos.some(m => ms.includes(m)); });
      if(_limpio.length) list = _limpio;
    }
    /* El corte se mide SIN los puntos del sinónimo: el sinónimo añade, no
       decide quién más se queda. Lo que ya se cortaba, se sigue cortando. */
    if(list.length > 1){
      const _tope = Math.max(...list.map(x => x.sin ? 0 : x.s));
      list = list.filter(x => x.sin || x.s * 3 >= _tope);
    }
    return list.sort((a,b) => b.s - a.s);
  }
  function findProducts(query, n=4, opts={}){
    return _buscarPuntuados(query, opts).slice(0, n).map(x => x.p);
  }

  function findProduct(query, opts={}){
    const r = findProducts(query, 1, opts);
    return r.length ? r[0] : null;
  }

  function detectProductMentions(text){
    const t = cleanForMatch(text);
    if(!t) return [];
    // Palabras genéricas que NO deben contar como match distintivo
    // (son tan comunes que producen falsos positivos)
    const GENERICAS = new Set([
      'camara','camaras','wifi','inalambrico','inalambrica','inteligente','seguridad',
      'red','conexion','conectividad','alto','alta','bajo','baja','profesional',
      'doble','triple','simple','sencillo','kit','sistema','panel','display','pantalla',
      'control','remoto','digital','analogico','analogica','usb','tipo','modelo',
      'bateria','cargador','inversor','solar','router','switch','antena',
      'alarma','cerradura','exterior','interior','color','negro','blanco',
      'cable','cables','diseno','calidad','garantia','producto','nuevo','usado',
      'global','version','clasico','plus','max','mini','ultra','super',
      // "para", "carro" y "moto" no distinguen nada: hay un "Ventilador Para
      // Carro" y una "Capa Para Moto", y con estas fuera de la lista
      // cualquier frase con "para carro" sacaba 2 de 3 palabras de su nombre
      // y ganaba el match. "Tienen aceite para carro" devolvía el ventilador
      // como ficha única y dejaba invisibles los 12 aceites del catálogo.
      'para','carro','carros','moto','motos','celular','celulares','auto','autos',
    ]);
    /* El MODELO es lo más distintivo del nombre y lo tiraba el filtro de
       longitud. "Necesito nano loco m5" no encontraba la NanoStation M5 Loco
       —que estaba con 12 en stock— porque `m5` mide dos letras y se caía en
       `w.length > 3`; quedaba solo "loco", una palabra de tres, y Max
       contestaba con una lista de recomendaciones. En este catálogo m5 no es
       m2, ac3 no es ax3 y a6 no es a7: esas dos o tres letras son justo lo
       que separa un producto de su hermano. */
    const esModelo = w => w.length >= 2 && w.length <= 6
      && /[a-z]/.test(w) && /\d/.test(w);           // m5, ax3, a6, 4g, rb750gr3
    /* Una cifra suelta también identifica, y con UN dígito basta: "Switch
       Gigabit de 8 Puertos" y "…de 5 Puertos" se diferencian solo en eso.
       Sin contarla, pedir el de 8 daba la ficha del de 5 —el de 8 está
       agotado y el filtro de disponibles se quedaba con el otro—: una
       respuesta segura a una pregunta que nadie hizo. Solo cuenta como
       palabra entera, así que el 8 de "8 Puertos" sí y el de "RB8" no. */
    const esCifra  = w => /^\d{1,4}$/.test(w);      // 8, 140, 1800, 65
    // Buscado como PALABRA ENTERA: "m5" dentro de "xm500" no es el modelo m5.
    const tienePalabra = (texto, w) =>
      new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '($|[^a-z0-9])').test(texto);
    /* Aquí hubo un intento de aceptar abreviaturas ("nano" por
       "nanostation"): se quitó porque no cambiaba ni una respuesta que el
       cliente pudiera ver —con el modelo contando ya basta— y a cambio
       ampliaba el emparejado en un fichero que se descarga entero en cada
       teléfono que abre el chat. Si vuelve, que venga con un caso real que
       hoy se conteste mal. */
    const palabrasT = t.split(' ').filter(Boolean);
    const casaPalabra = (w) =>
      (w.length <= 3 || esModelo(w) || esCifra(w)) ? tienePalabra(t, w) : t.includes(w);

    const mentions = [];
    const _porForma = [];
    for(const p of PRODUCTOS){
      const nombre = cleanForMatch(p.nombre);
      if(!nombre) continue;
      if(nombre.length >= 5 && t.includes(nombre)){
        mentions.push({p, nombre, score: nombre.length, exactMatch:true});
        continue;
      }
      /* La gente no copia el nombre entero: lo escribe sin lo que va entre
         paréntesis («Compresor de Aire Portátil Digital ST-221» por «… ST-221
         (Air Compressor)») o solo con el título, sin lo que va detrás de « | »
         («Lámpara Ventilador de Techo Flower Fan Light E27 (40W)» por «… |
         Ventilador de Rosca Tipo Bombillo»). Sin esto, el único nombre EXACTO
         era el del otro producto contenido dentro («Compresor de Aire»,
         «Ventilador de Techo»), y ganaba él: el cliente preguntaba por uno de
         $35 con stock y le contestaban el de $28 agotado. Estas formas cuentan
         como nombre exacto, y entre exactos gana el más largo. */
      const _crudo = String(p.nombre || '');
      const _titulo = _crudo.split(' | ')[0];
      const _formas = [_titulo, _crudo.replace(/\([^)]*\)/g, ' '), _titulo.replace(/\([^)]*\)/g, ' ')]
        .map(cleanForMatch)
        .filter(f => f && f !== nombre && f.length >= 8 && t.includes(f))
        .sort((x, y) => y.length - x.length);
      // Se anota aparte: solo vale si identifica a UN producto (abajo).
      if(_formas.length) _porForma.push({p, forma: _formas[0]});
      const todas = nombre.split(' ').filter(Boolean);
      const modelos = todas.filter(w => esModelo(w) || esCifra(w));
      const palabras = todas.filter(w => w.length > 3 || esModelo(w) || esCifra(w));
      if(palabras.length >= 2){
        const distintivas = palabras.filter(w => !GENERICAS.has(w));
        const foundDistintivas = distintivas.filter(casaPalabra).length;
        const foundTotal = palabras.filter(casaPalabra).length;
        /* Una cifra suelta identifica entre hermanos (el de 8 puertos y el de
           5), pero NO basta para nombrar un producto: «compara wifi 5 vs wifi
           6» sacaba como mención el aceite «DIMASOIL … Garrafa 5 Litros» —el 5
           como cifra y «para» colado dentro de «compara»— y esa mención falsa
           convertía una comparación de tecnologías en una de productos. Hace
           falta además una palabra de verdad. */
        const foundPalabraReal = distintivas.filter(w => !esCifra(w) && casaPalabra(w)).length;
        if(foundDistintivas >= 1 && foundPalabraReal >= 1 && foundTotal >= 2){
          const modelosCasan = modelos.filter(casaPalabra).length;
          mentions.push({p, exactMatch:false, modelos, modelosCasan,
            score: foundDistintivas * 8 + foundTotal * 2 + modelosCasan * 6});
        }
      }
    }
    /* Cómo LLAMA la gente al producto (max-sinonimos.json): suma una mención
       aunque el nombre no se parezca en nada, y sube la que ya había. Pasa
       por los mismos filtros de modelo de abajo; no descarta ninguna. */
    {   // (sin el archivo de sinónimos también: _sinInfo trae el reconocimiento automático)
      for(const p of PRODUCTOS){
        const _si = _sinInfo(p, t);
        if(!_si || (_si.cob < _SIN_COB && !(_si.n >= 2 && _si.f && cleanForMatch(p.nombre).includes(_si.f.t)))) continue;   // cubre poco de lo dicho: no nombró el producto
        const n = _si.n;
        const ya = mentions.find(m => m.p === p);
        if(ya){ ya.score += 40; continue; }
        const modelos = cleanForMatch(p.nombre).split(' ').filter(w => esModelo(w) || esCifra(w));
        mentions.push({p, exactMatch:false, modelos, modelosCasan: 0, score: 60 + 4 * n, porSinonimo: true});
      }
    }
    /* Un título abreviado cuenta como nombre exacto solo si es de UN producto.
       Los dos «Smartphone itel A100C (64GB…)» y «(128GB…)» se llaman igual sin
       lo que va entre paréntesis: elegir uno enseñaba el equivocado a quien
       escribía el título a secas, que antes veía los dos. */
    { const _cuenta = {};
      _porForma.forEach(x => { _cuenta[x.forma] = (_cuenta[x.forma] || 0) + 1; });
      _porForma.forEach(x => {
        if(_cuenta[x.forma] === 1) mentions.push({p: x.p, nombre: x.forma, score: x.forma.length, exactMatch:true});
      });
    }
    /* Si el cliente NOMBRÓ un modelo, el que lleva otro distinto no es una
       opción: es el equivocado. Quien escribe "nano loco m5" y recibe la
       Loco M2 al lado puede comprar la que no era —son dos equipos distintos
       y el catálogo tiene los dos—. Se descarta, no se baja de puesto.

       Solo se aplica cuando el modelo que escribió EXISTE en algún producto:
       con un "tengo 150" suelto no hay modelo que respetar y descartar por
       ahí dejaría fuera medio catálogo por una cifra que no era un modelo.
       Y un producto sin modelo en el nombre no contradice nada: se queda. */
    /* Un nombre completo escrito tal cual no es una pista: es el producto.
       Con «TP-Link Archer A6» salían los seis Archer del catálogo y el A6 no
       era el primero; con «NanoStation M5 Loco», la M5 Internacional al lado.

       Tres nombres del catálogo están contenidos dentro de otro («Inversor
       Tataliken 4000W» dentro de «… 4000W (24V)», «Controlador MPPT 100A»
       dentro de otros dos), así que escribir el largo casa con los dos y eso
       devolvía el índice de la subcategoría encabezado por otro producto.
       Cuando uno contiene a todos los demás, gana el largo: es el más
       específico y el corto solo está ahí por ser su principio. Dos nombres
       que NO se contienen son dos productos nombrados de verdad («compara el
       A con el B») y se quedan los dos. */
    const _exactos = mentions.filter(m => m.exactMatch);
    if(_exactos.length === 1) return [_exactos[0].p];
    if(_exactos.length > 1){
      const _largo = _exactos.reduce((a,b) => b.nombre.length > a.nombre.length ? b : a);
      if(_exactos.every(m => m === _largo || _largo.nombre.includes(m.nombre))) return [_largo.p];
    }
    const modelosPedidos = palabrasT.filter(u => esModelo(u) || esCifra(u));
    const modelosReales = modelosPedidos.filter(u =>
      mentions.some(m => m.modelos && m.modelos.includes(u)));
    let finalistas = mentions;
    if(modelosReales.length){
      const limpio = mentions.filter(m => m.exactMatch || !m.modelos || !m.modelos.length || m.modelosCasan);
      if(limpio.length) finalistas = limpio;
    }
    /* Un nombre escrito ENTERO manda sobre uno adivinado por palabras
       sueltas, aunque el segundo puntúe más alto: la puntuación de un
       parcial crece con el número de palabras y puede pasar por encima de
       la longitud del nombre exacto. Eso es lo que ponía seis Archer por
       delante del Archer A6 que el cliente había escrito completo. */
    /* La MARCA hace lo mismo que el modelo cuando nombra a uno solo.
       «¿Tienen el Protector de Voltaje y Sobrecorriente TOMZN?» casaba
       también con el «Protector de Sobre/Baja Tensión y Sobrecorriente
       Voltage VT-SVP-02» —comparten casi todas las palabras— y salía «encontré
       varios». TOMZN solo está en un nombre del catálogo: dicho, decide.
       Cuenta como marca la palabra que sale en el nombre de uno o dos
       productos, no más. Gana quien lleva MÁS de esas palabras, así que en
       «compara el A con el B», cada uno con la suya, empatan y se quedan los
       dos. */
    if(finalistas.length > 1){
      const _enNombres = w => PRODUCTOS.filter(x => tienePalabra(cleanForMatch(x.nombre), w)).length;
      const _raras = [...new Set(palabrasT)].filter(w => w.length >= 4 && !GENERICAS.has(w)
        && !esModelo(w) && !esCifra(w) && _enNombres(w) >= 1 && _enNombres(w) <= 2);
      if(_raras.length){
        const _cuenta = m => _raras.filter(w => tienePalabra(cleanForMatch(m.p.nombre), w)).length;
        const _max = Math.max(...finalistas.map(_cuenta));
        if(_max > 0) finalistas = finalistas.filter(m => _cuenta(m) === _max);
      }
    }
    const seen = new Set();
    return finalistas
      .sort((a,b) => (b.exactMatch?1:0) - (a.exactMatch?1:0) || b.score - a.score)
      .filter(m => { if(seen.has(m.p.id)) return false; seen.add(m.p.id); return true; })
      .map(m => m.p);
  }

  // ════════════════════════════════════════════════════════════
  //  DETECCIÓN DE TÉRMINOS TÉCNICOS
  // ════════════════════════════════════════════════════════════
  function detectTechTerms(text){
    const t = ' ' + cleanForMatch(text) + ' ';
    const found = new Set();
    for(const [syn, key] of Object.entries(KNOWLEDGE_SYNONYMS)){
      const synClean = cleanForMatch(syn);
      if(t.includes(' ' + synClean + ' ') || t.includes(' ' + synClean) || t.includes(synClean + ' ')){
        found.add(key);
      }
    }
    return Array.from(found);
  }

  // Coincidencia por palabra completa, no por substring: con substring
  // la clave "ah" (amperios hora) matcheaba "ahora" y "trabaja", y el
  // bot recomendaba cualquier cosa como si tuviera esa característica.
  function _matchTermino(texto, patron){
    if(!texto || !patron) return false;
    const i = texto.indexOf(patron);
    if(i === -1) return false;
    const antes = i === 0 ? ' ' : texto[i-1];
    const desp = (i + patron.length >= texto.length) ? ' ' : texto[i + patron.length];
    return !/[a-z0-9]/.test(antes) && !/[a-z0-9]/.test(desp);
  }

  function findProductsByTechSpec(techKeys, n=4){
    const techStrings = techKeys.map(k => KNOWLEDGE[k]?.term?.toLowerCase() || k);
    const techClean = techKeys.map(k => cleanForMatch(KNOWLEDGE[k]?.term || k));
    const synClean = Object.entries(KNOWLEDGE_SYNONYMS)
      .filter(([_,k]) => techKeys.includes(k))
      .map(([syn]) => cleanForMatch(syn));
    // La clave suelta ('wan', 'mppt', 'gigabit') faltaba: solo se buscaba
    // el término largo ("puerto WAN"), y casi ninguna ficha lo escribe así.
    const keysClean = techKeys.map(k => cleanForMatch(k));
    const allPatterns = [...new Set([...techClean, ...synClean, ...keysClean,
      ...techStrings.map(s=>cleanForMatch(s))])].filter(s => s.length > 1);

    return PRODUCTOS
      .filter(p => p.stock > 0)
      .map(p => {
        const specs = cleanForMatch((p.specs||[]).join(' '));
        const nombre = cleanForMatch(p.nombre);
        const desc = cleanForMatch(p.descripcion || '');
        let score = 0;
        let specsMatches = 0, nameMatches = 0, descMatches = 0;
        for(const pat of allPatterns){
          if(_matchTermino(specs, pat)){ score += 3; specsMatches++; }
          else if(_matchTermino(nombre, pat)){ score += 2; nameMatches++; }
          else if(_matchTermino(desc, pat)){ score += 1; descMatches++; }
        }
        if(specsMatches > 0) score += 2;
        return {p, score, specsMatches, nameMatches, descMatches};
      })
      .filter(x => x.score > 0)
      .sort((a,b) => b.score - a.score || b.specsMatches - a.specsMatches || a.p.precio - b.p.precio)
      .slice(0, n)
      .map(x => x.p);
  }

  // ════════════════════════════════════════════════════════════
  //  COMPARACIÓN COHERENTE — por SUBCATEGORÍA (estricto)
  // ════════════════════════════════════════════════════════════
  // Compara si dos productos son comparables: deben ser del mismo tipo
  // (cargador vs cargador, router vs router, batería vs batería)
  function sonComparables(p1, p2){
    if(!p1 || !p2) return {ok:false, reason:'incompleto'};
    // Misma subcategoría → comparables ✅
    if(p1.subcategoria && p2.subcategoria && p1.subcategoria === p2.subcategoria){
      return {ok:true, reason:'misma_subcategoria', subcat:p1.subcategoria};
    }
    // Si ambos son routers aunque uno sea CPE → mismo tipo
    const sub1 = (p1.subcategoria||'').toUpperCase();
    const sub2 = (p2.subcategoria||'').toUpperCase();
    // Excepción: ROUTERS y ACCESORIOS en WIFI pueden no ser comparables
    if(p1.categoria === p2.categoria){
      // Misma categoría pero subcategorías diferentes: solo comparables
      // si las subcategorías están vacías o son equivalentes
      if(!p1.subcategoria && !p2.subcategoria) return {ok:true, reason:'misma_cat_sin_sub'};
      // Si son subcategorias distintas en misma categoría, NO comparables
      // (ej: batería vs inversor en ENERGIA, cargador vs batería en ENERGIA)
      return {ok:false, reason:'subcategoria_diferente', cat:p1.categoria, sub1, sub2};
    }
    // Categoría diferente → NO comparables
    return {ok:false, reason:'categoria_diferente', cat1:p1.categoria, cat2:p2.categoria, sub1, sub2};
  }

  // ════════════════════════════════════════════════════════════
  //  DETECCIÓN DE PRESUPUESTO
  // ════════════════════════════════════════════════════════════
  function detectPresupuesto(text){
    const m = text.toLowerCase();
    // Patrones: "tengo $100", "presupuesto de 80", "hasta 150 dólares", "barato menos de 50"
    const patterns = [
      /(?:tengo|presupuesto|gastar|gastarme|invertir|invertirle)\s+(?:de\s+)?(?:hasta\s+)?\$?\s*(\d{2,6})\s*(?:usd|d[oó]lares?|pesos?|mn)?/i,
      /(?:hasta|m[aá]ximo|menos de|no m[aá]s de)\s+\$?\s*(\d{2,6})\s*(?:usd|d[oó]lares?|pesos?|mn)?/i,
      /\$\s*(\d{2,6})\s*(?:usd|d[oó]lares?)/i,
      // "con 200 usd", "por 150 dólares": la forma más común de decirlo aquí,
      // y no la cogía ninguno de los patrones de arriba.
      /(?:con|por|para)\s+\$?\s*(\d{2,6})\s*(?:usd|d[oó]lares?|dolares)\b/i,
      /* «para el apagón con $200»: el signo $ ya dice que son dólares, no
         hace falta la unidad escrita. Sin el «con/por/para» delante no se
         caza: «cuesta $620» no es un presupuesto. */
      /(?:con|por|para)\s+\$\s*(\d{2,6})\b/i,
      /(?:barato|econ[oó]mico).{0,20}\$?\s*(\d{2,6})/i,
    ];
    for(const pat of patterns){
      const match = m.match(pat);
      if(match){
        const val = parseInt(match[1]);
        if(val >= 10 && val <= 10000) return val;
      }
    }
    return null;
  }

  // ════════════════════════════════════════════════════════════
  //  EL HILO DE LA CONVERSACIÓN
  // ════════════════════════════════════════════════════════════
  // Nadie repite el nombre del producto en cada mensaje. Le enseñas cuatro
  // routers, el cliente escribe "¿cuánto cuesta?" y sin memoria eso caía en
  // "no te entendí" — de lejos lo que más salió en las auditorías. Peor:
  // "dame más info" se buscaba como si fuera un producto y contestaba con
  // una camioneta de $33 000.
  //
  // Aquí se resuelven las preguntas que SOLO tienen sentido referidas a lo
  // último que se enseñó. Tres guardas, y las tres hacen falta:
  //
  //  · Sin nada enseñado antes no hay hilo que seguir: "cuánto cuesta" de
  //    primeras no se puede contestar y tiene que seguir cayendo al fallback.
  //  · Si el mensaje nombra un producto, una categoría, una subcategoría o
  //    un término técnico, es una consulta nueva y va por su camino normal
  //    — "cuánto cuesta un inversor" no es lo mismo que "cuánto cuesta".
  //  · Y la frase de hilo tiene que ser el mensaje ENTERO. Esto es lo que más
  //    importa: por contar palabras y no anclar el final, "cuánto vale el
  //    envío pa Holguín" contestaba con la lista de precios de unos audífonos,
  //    y "qué me recomiendas para los apagones" perdía los apagones. Detrás
  //    solo se admite un pronombre suelto o una muletilla.
  const _HILO_COLA = '(\\s+(eso|ese|esa|esto|este|esta|estos|estas|el|la|lo|los|las|aqui|ahi|ahora|entonces|max|porfa|por\\s+favor))*\\s*\\.*$';
  const _HILO_CABEZA = '^(y|ok|pero|entonces|bueno)?\\s*((ese|esa|este|esta|eso|esos|esas|estos|estas)\\s+)?';
  const _HILO = [
    ['hiloPrecio', '(cuanto\\s+(cuesta|cuestan|vale|valen|sale|salen|es|son|seria|serian|me\\s+cuesta|me\\s+sale)|que\\s+(precio|valor)(\\s+tienen?)?|a\\s+como\\s+(esta|estan|lo\\s+dan|la\\s+dan|los\\s+dan)|(el\\s+|los\\s+)?precios?|cual\\s+es\\s+el\\s+precio)'],
    ['hiloCual', '(cual(es)?\\s+(me\\s+)?(recomiendas|aconsejas|conviene|me\\s+conviene|es\\s+mejor|son\\s+mejores|cojo|llevo|compro|escojo|elijo|sirve|seria\\s+mejor)|que\\s+me\\s+(recomiendas|aconsejas)|cual(es)?)'],
    ['hiloStock', '(estan?\\s+disponibles?|hay\\s+disponibles?|(lo|la|los|las)\\s+tienes|te\\s+quedan?|quedan?|cuantos?\\s+(te\\s+)?(quedan|hay|tienes)|hay\\s+en\\s+stock|tienes\\s+en\\s+stock|en\\s+stock|hay\\s+existencia)'],
    ['hiloDetalle', '((dame|dime|cuentame|explicame)\\s+mas(\\s+(info|informacion|detalles?|datos|sobre\\s+(eso|ese|esto|este)))?|mas\\s+(info|informacion|detalles?|datos)|que\\s+(trae|incluye)|ficha(\\s+(completa|tecnica))?|caracteristicas|especificaciones|detalles?)'],
    ['hiloComprar', '((lo|la|los|las)\\s+quiero|me\\s+(lo|la)\\s+llevo|quiero\\s+(ese|esa|este|esta)|dame\\s+(ese|esa|eso|este|esta)|como\\s+(lo|la)\\s+(pido|compro)|(lo|la)\\s+compro|me\\s+interesa)'],
  ].map(([intent, cuerpo]) => [intent, new RegExp(_HILO_CABEZA + cuerpo + _HILO_COLA)]);

  function _hiloDe(text){
    if(!_context.lastProduct && !(_lastProductsShown || []).length) return null;
    const t = cleanForMatch(text);
    if(!t || t.split(' ').length > 6) return null;
    if(detectProductMentions(text).length) return null;
    if(_detectarCategoriaPedida(text)) return null;
    if(_detectarSubcategoria(text)) return null;
    if(detectTechTerms(text).length) return null;
    for(const [intent, re] of _HILO){ if(re.test(t)) return intent; }
    return null;
  }

  // A qué se refiere el cliente: si lo último enseñado fue un solo producto
  // es ese; si fueron varios, la pregunta es sobre el grupo y contestar por
  // uno solo sería inventar cuál eligió.
  function _hiloFoco(){
    const lista = (_lastProductsShown || []).filter(p => p && p.nombre);
    if(lista.length === 1) return { uno: lista[0], lista: lista };
    if(lista.length > 1) return { uno: null, lista: lista };
    const p = _context.lastProduct;
    return { uno: p || null, lista: p ? [p] : [] };
  }

  function _precioLinea(p){
    const mn = fmtMNde(p);
    return fmtP(p) + (mn ? ` · <em>${mn}</em>` : '');
  }

  // ════════════════════════════════════════════════════════════
  //  CONVERSACIÓN Y DUDA (capas 2 y 3)
  // ════════════════════════════════════════════════════════════
  /* ── Charla: saludar, dar las gracias, despedirse ──────────────────────
     Max sonaba a buscador porque «hola», «qué tal» o «gracias» solo tenían
     UNA respuesta fija. Aquí se reconocen por ESTRUCTURA, no por palabra
     suelta: el mensaje entero tiene que ser charla (todas sus palabras son
     de saludo o cortesía y trae una que dispara el tipo). «Hola, tienen
     routers» trae «routers»: no es charla, gana la consulta y solo se le
     antepone un saludo corto (_saludoPrefijo). Las letras repetidas se
     colapsan («holaaa», «graciaaas») también en el vocabulario, así que
     ambos lados se comparan igual. */
  const _C = s => String(s).replace(/(.)\1+/g, '$1');
  const _alt = lista => new RegExp('(^| )(' + lista.map(_C).join('|') + ')( |$)');
  const _SOC = new Set(('hola holi ola hey ey epa wenas buenas buenos buen dias dia tardes noches saludos hello hi ' +
    'max amigo amiga hermano hermana socio jefe asere compay mi tu y todo bien como estas esta andas te va vas que tal hay bola ' +
    'gracias muchas mil millon de verdad antemano ayuda agradezco mucho igual por favor porfa lo la el un una se ' +
    'ok oki vale genial perfecto super excelente buenisimo muy eso chevere cool wow increible bravo ' +
    'chao adios hasta luego nos vemos bye manana cuidate pronto me voy thanks thx agradecido agradecida ' +
    'eres crack trabajo me gusta xd lol').split(' ').map(_C));
  const _RE_JAJA = /^(ja|je|ji|jo|ju|js|ha){2,}[jsh]?$|^(lol|xd|jajaja)$/;
  const _T_DESP = _alt(['chao','adios','hasta luego','nos vemos','bye','hasta manana','cuidate','hasta pronto','me voy']);
  const _T_GRAC = _alt(['gracias','agradezco','agradecido','agradecida','thanks','thx','se agradece']);
  const _T_HOLA = _alt(['hola','holi','ola','hey','ey','epa','wenas','buenas','buenos dias','buen dia','saludos','hello','hi','asere','compay','que bola']);
  const _T_COMO = _alt(['que tal','como estas','como andas','como te va','como vas','que hay','como tu estas','como va todo','que bola']);
  const _T_CUMP = _alt(['genial','excelente','buenisimo','bravo','wow','increible','chevere','cool','super','bien','muy bien','esta bien','que bien','buen trabajo','me gusta','eres genial','eres crack','eres muy bueno','todo bien','que bueno']);
  const _RE_NOSE = new RegExp('^(es que )?(no se|nose|ni idea|no tengo idea|no estoy seguro|no estoy segura)( (que|cual) (comprar|llevar|elegir|buscar|busco|escoger|necesito|pedir|quiero))?( bien| todavia| aun)?$' +
    '|^(solo |ahora |ando |estoy )*(viendo|mirando|curioseando|echando un vistazo)( nada mas| un poco| que hay| que tienen)?$|^dejame (ver|mirar)( un momento| un rato)?$|^nada( mas)?$');
  const _INSULTO = _alt(['idiota','estupido','estupida','imbecil','pendejo','pendeja','comemierda','mierda','puta','puto','cabron','gilipollas','mamaguevo','malparido','inutil','basura','jodete','maricon','asco','tonto','tonta','bobo','boba','no sirves','eres malo','eres un asco','que porqueria','porqueria','pesimo bot']);

  /* El tipo de charla de un mensaje, o null si trae otra cosa. */
  function _charlaTipo(text){
    const s = _C(cleanForMatch(text).replace(/\./g, ' ').replace(/\s+/g, ' ').trim());
    if(!s || s.split(' ').length > 8) return null;
    if(_RE_NOSE.test(s)) return 'noSe';
    const toks = s.split(' ');
    if(!toks.every(w => _SOC.has(w) || _RE_JAJA.test(w))) return null;
    if(_T_DESP.test(s)) return 'despedida';
    if(_T_GRAC.test(s)) return 'gracias';
    const hola = _T_HOLA.test(s), como = _T_COMO.test(s);
    if(hola && como) return 'saludoComo';
    if(como) return 'comoEstas';
    if(hola) return 'saludo';
    if(toks.some(w => _RE_JAJA.test(w)) || _T_CUMP.test(s)) return 'cumplido';
    return null;
  }
  /* Una grosería sin consulta de producto: respuesta serena. Si el mensaje
     nombra algo del catálogo («bolsa de basura», «coño, tienen routers») es
     una consulta y gana la consulta. */
  function _esGroseria(text){
    const s = _C(cleanForMatch(text));
    if(!_INSULTO.test(s)) return false;
    if(detectProductMentions(text).length || _detectarSubcategoria(text)) return false;
    const q = _expandirConsulta(cleanForMatch(text));
    return !findProducts(text, 3, {includeAgotados:true}).some(p => _matchFuerte(p, q));
  }
  /* «Ver más» solo cuando hay algo que seguir enseñando (o lo pide con todas
     las letras): un «más» suelto sin lista detrás no significa nada. */
  function _esVerMas(text){
    const s = cleanForMatch(text);
    if(/^(ver )?(mas|otras?|otros)( opciones| productos| resultados)?$|^muestrame mas( opciones)?$|^dame mas opciones$|^ver mas opciones$/.test(s)){
      return !!_context.verMas || /opciones$|^ver mas$/.test(s);
    }
    return false;
  }
  // «🔎 Cargadores»: el botón de una pregunta aclaratoria. Va directo a ese tipo,
  // sin pasar por lo que busca por palabras (que mandaba «Lubricantes» a la
  // familia de aceites y «Juegos» a la categoría).
  function _subDeBoton(text){
    const m = String(text || '').trim().match(/^🔎\s*(.+)$/);
    if(!m) return null;
    const q = cleanForMatch(m[1]);
    const sub = [...new Set(PRODUCTOS.map(p => p.subcategoria).filter(Boolean))].find(x => cleanForMatch(x) === q);
    return sub || null;
  }
  function _charlaIntent(text){
    if(_subDeBoton(text)) return 'subBoton';
    const t = _charlaTipo(text);
    if(t === 'noSe') return 'noSe';
    if(t === 'despedida' || t === 'gracias') return t;
    if(t === 'cumplido') return 'cumplido';
    if(t) return 'saludo';
    if(_esVerMas(text)) return 'verMas';
    if(_esGroseria(text)) return 'groseria';
    return null;
  }

  // Elige una variante por contador (no al azar): la misma conversación da
  // siempre lo mismo, y dos «gracias» seguidos no repiten frase.
  function _variante(clave, total){
    const c = _context.charlaN || (_context.charlaN = {});
    const i = c[clave] || 0;
    c[clave] = i + 1;
    return i % total;
  }
  // El saludo de la hora del teléfono; si el cliente dijo el suyo, el suyo.
  function _horaSaludo(text){
    const s = cleanForMatch(text || '');
    if(/buenos dias|buen dia/.test(s)) return 'Buenos días';
    if(/buenas tardes/.test(s)) return 'Buenas tardes';
    if(/buenas noches/.test(s)) return 'Buenas noches';
    let h = 12;
    try { h = new Date().getHours(); } catch(e){}
    return h < 12 ? 'Buenos días' : (h < 19 ? 'Buenas tardes' : 'Buenas noches');
  }
  /* «Hola, ¿tienen routers?»: gana la consulta; el saludo va delante, corto. */
  const _RE_PREFIJO = /^\s*(hola+|holi+|buenas+(?:\s+(?:tardes|noches))?|buenos\s+d[ií]as|buen\s+d[ií]a|wenas+|saludos|hey+|epa)(?:\s+max)?\s*[,.!;:\-]*\s+(\S.{5,})$/i;
  function _saludoPrefijo(text, intent){
    if(/^(saludo|despedida|gracias|cumplido|noSe|groseria|confirmacion|resetCmd)$/.test(intent)) return '';
    const m = String(text || '').match(_RE_PREFIJO);
    return m ? `¡${_horaSaludo(m[1])}! 👋\n\n` : '';
  }
  // Los botones de la bienvenida, para no dejar un saludo sin puerta de salida.
  function _botonesInicio(){
    const wifi = PRODUCTOS.some(p => p.stock > 0 && /^WIFI$/i.test(p.categoria || ''));
    return ['☀️ Sistema solar', '🛠️ Mi equipo falla', '🔥 Rebajas', wifi ? '📶 Wi-Fi' : '📦 Categorías'];
  }

  /* ── Preguntar antes de volcar la lista ────────────────────────────────
     Cuando Max duda NO enseña todo lo que vende: si el mejor candidato no
     destaca (puntaje flojo, o varios casi empatados de tipos distintos) hace
     UNA pregunta corta con 2-3 botones sacados de los candidatos reales; si
     hay un ganador claro lo enseña primero; y una respuesta genérica nunca
     lleva más de 3 productos: el resto va detrás de «➕ Ver más». Lo que el
     cliente pidió como familia o categoría («aceite 5w30», «ver cámaras»)
     NO pasa por aquí. */
  const _GLOSA_SUB = {
    'CARGADORES': 'para cargar baterías', 'BATERÍAS': 'baterías y estaciones de energía portátiles',
    'INVERSORES': 'para dar corriente de casa a tus equipos', 'CONTROLADORES SOLARES': 'para cargar baterías desde paneles',
    'CÁMARAS': 'para vigilar', 'CERRADURAS': 'para tu puerta', 'ROUTERS': 'para tener internet en casa',
    'REPETIDORES': 'para llevar la señal más lejos', 'ANTENAS': 'para llevar internet lejos',
  };
  const _tituloSub = sub => { const s = String(sub || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
  const _VER_MAS = '➕ Ver más';
  // Los grupos (por subcategoría) de una lista puntuada, en orden de mejor puntaje.
  function _gruposDe(puntuados){
    const g = new Map();
    for(const x of puntuados){
      const k = String(x.p.subcategoria || x.p.categoria || '').toUpperCase();
      if(!k) continue;
      if(!g.has(k)) g.set(k, { sub: k, mejor: x.s, n: 0 });
      g.get(k).n++;
    }
    return [...g.values()];
  }
  // «Accesorios» no le dice nada a quien pregunta: solo se ofrece si no hay otra cosa.
  const _SUB_VAGA = /^(ACCESORIOS|ACCESORIOS DE RED|OTROS|VARIOS|GENERAL)$/;
  function _preguntaAclaratoria(grupos, intro){
    const concretos = grupos.filter(x => !_SUB_VAGA.test(x.sub));
    const g = (concretos.length >= 2 ? concretos : grupos).slice(0, 3);
    const nom = g.map(x => '<strong>' + escapeHtml(_tituloSub(x.sub)) + '</strong>' + (_GLOSA_SUB[x.sub] ? ' (' + _GLOSA_SUB[x.sub] + ')' : ''));
    const lista = nom.length === 2 ? nom.join(' o ') : nom.slice(0, -1).join(', ') + ' o ' + nom[nom.length - 1];
    return {
      response: `${intro}¿Qué estás buscando: ${lista}?\n\nTócalo y te enseño solo eso, sin enredarte con lo demás.`,
      quickReplies: g.map(x => '🔎 ' + _tituloSub(x.sub)).concat(['💬 WhatsApp']).slice(0, 4),
      aclaracion: true
    };
  }
  /* Qué hacer con una lista puntuada y en stock: 'ganador', 'pregunta' o 'lista'. */
  function _decidirGenerico(puntuados){
    if(!puntuados.length) return { tipo: 'nada' };
    const top = puntuados[0], seg = puntuados[1];
    if(!seg || (top.s >= 50 && top.s >= seg.s * 1.5)) return { tipo: 'ganador' };
    const cerca = puntuados.filter(x => x.s * 2 >= top.s);
    const grupos = _gruposDe(cerca);
    if(grupos.length >= 2) return { tipo: 'pregunta', grupos };
    return { tipo: 'lista' };
  }
  /* Enseña como mucho 3 (el ganador primero) y deja el resto para «Ver más». */
  function _enseñarTres(puntuados, cab, botones){
    const todos = puntuados.map(x => x.p);
    const ver = todos.length <= 4 ? todos : todos.slice(0, 3), resto = todos.length <= 4 ? [] : todos.slice(3);
    const qr = (resto.length ? [_VER_MAS] : []).concat(botones || ['💬 WhatsApp', '📦 Categorías']);
    return { response: cab, products: ver, quickReplies: qr.slice(0, 4),
             verMas: resto.length ? { lista: resto } : null };
  }
  /* La respuesta genérica entera: ganador → su ficha primero; duda entre tipos
     distintos → una pregunta; resto → ≤3 con «Ver más». */
  function _respuestaGenerica(puntuados, cab, intro, botones){
    const d = _decidirGenerico(puntuados);
    if(d.tipo === 'pregunta') return _preguntaAclaratoria(d.grupos, intro || '');
    return _enseñarTres(puntuados, cab, botones);
  }
  // Lo que el cliente dijo con palabras de CATEGORÍA (max-sinonimos.json) y
  // nada más concreto: se pregunta por los tipos de esa categoría.
  function _preguntaPorCategoria(categoria, text, intro){
    const q = _expandirConsulta(cleanForMatch(text));
    const grupos = _gruposDe(PRODUCTOS.filter(p => p.categoria === categoria && p.stock > 0)
      .map(p => ({ p, s: scoreProduct(p, q) })).sort((a, b) => b.s - a.s));
    if(grupos.length < 2) return null;
    grupos.sort((a, b) => (b.mejor - a.mejor) || (b.n - a.n));
    return _preguntaAclaratoria(grupos, intro || '');
  }
  function _categoriaPorSinonimo(text){
    if(!_SIN.cat.length) return null;
    const q = cleanForMatch(text);
    for(const x of _SIN.cat){
      const _i = _frasesCasan(x.fr, q);
      if(!_i || _i.cob <= 0.5) continue;      // «cuchillos de cocina» no es «cocina»
      const c = PRODUCTOS.find(p => p.stock > 0 && cleanForMatch(p.categoria || '') === x.cat);
      if(c) return c.categoria;
    }
    return null;
  }
  /* LA IA, COMO INTÉRPRETE Y NADA MÁS (mini-services/max-ia).
     Solo se le pregunta cuando Max NO supo contestar (`sinRespuesta`), con el
     texto del cliente y los nombres de lo que hay a la venta; nada del cliente.
     Devuelve {consulta, ids, fuera}: qué quiso decir, no qué contestar. La
     respuesta, el precio y el stock salen siempre del catálogo y de las reglas
     de Max, así que un modelo que se equivoca solo puede señalar otro producto:
     cada id se valida contra PRODUCTOS y la respuesta final pasa por el mismo
     camino determinista que si el cliente lo hubiera escrito bien. Se enciende
     con <meta name="tm-bot-ia" content="URL">; sin URL (o con el servicio
     caído) Max contesta como siempre. Dos fallos seguidos lo apagan 5 minutos y
     hay un tope de consultas por visita. */
  const _IA = { fallos: 0, apagadaHasta: 0, usos: 0, cache: new Map() };
  function _iaUrl(){
    try { const m = document.querySelector('meta[name="tm-bot-ia"]'); return ((m && m.content) || '').trim(); }
    catch(e){ return ''; }
  }
  async function _preguntarIA(texto){
    const url = _iaUrl();
    if(!/^https:\/\//.test(url)) return null;
    const q = String(texto || '').trim().slice(0, 200);
    if(q.length < 3 || Date.now() < _IA.apagadaHasta || _IA.usos >= 15) return null;
    if(_IA.cache.has(q)) return _IA.cache.get(q);
    const cat = PRODUCTOS.slice().sort((a, b) => (b.stock > 0) - (a.stock > 0)).slice(0, 160)
      .map(p => [String(p.id), String(p.nombre || '').split('|')[0].trim().slice(0, 60)]);
    if(!cat.length) return null;
    _IA.usos++;
    const ctrl = new AbortController(), tope = setTimeout(() => ctrl.abort(), 6500);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q, cat }), signal: ctrl.signal });
      const j = r.ok ? await r.json() : null;
      if(!j || !j.ok) throw new Error('ia');
      const ids = (Array.isArray(j.ids) ? j.ids : []).map(String).filter((id, i, a) => a.indexOf(id) === i && PRODUCTOS.some(p => String(p.id) === id)).slice(0, 3);
      const out = { consulta: String(j.consulta || '').slice(0, 80), ids, fuera: j.fuera === true };
      _IA.fallos = 0; _IA.cache.set(q, out);
      return out;
    } catch(e){
      if(++_IA.fallos >= 2){ _IA.apagadaHasta = Date.now() + 5 * 60000; _IA.fallos = 0; }
      return null;
    } finally { clearTimeout(tope); }
  }
  /* Mejora una respuesta «no supe» con lo que interpretó la IA; null = se queda
     la de Max. Un solo producto → su ficha por el camino normal (por nombre
     exacto); varios → hasta 3 tarjetas; si no hay ids, la frase del catálogo.
     Lo que no mejora (sigue en «no supe») se descarta. */
  async function _mejorarConIA(text, data){
    if(!data || !data.sinRespuesta) return null;
    const ia = await _preguntarIA(text);
    if(!ia) return null;
    const prods = ia.ids.map(id => PRODUCTOS.find(p => String(p.id) === id)).filter(Boolean);
    const corto = p => String(p.nombre || '').split('|')[0].trim();
    if(prods.length === 1){
      const d = responder(corto(prods[0]));
      if(d && !d.sinRespuesta){
        d.response = `🤖 Entendí que buscas <strong>${escapeHtml(corto(prods[0]))}</strong>. Si no es eso, cuéntame un poco más.\n\n` + (d.response || '');
        return d;
      }
    }
    if(prods.length >= 1){
      return _enseñarTres(prods.map(p => ({ p, s: 1 })),
        '🤖 No estoy 100% seguro de qué buscas, pero por lo que cuentas creo que esto te puede servir. Si no es, dime para qué lo necesitas.', ['💬 WhatsApp', '📦 Categorías']);
    }
    if(ia.consulta && !ia.fuera){
      const d = responder(ia.consulta);
      if(d && !d.sinRespuesta) return d;
    }
    return null;
  }

  // ════════════════════════════════════════════════════════════
  //  DETECCIÓN DE INTENCIÓN
  // ════════════════════════════════════════════════════════════
  // Palabras que dicen PARA QUÉ se quiere algo, no qué producto es.
  const _PALABRAS_DE_USO = new Set(['carro','carros','auto','autos','coche','coches','moto','motos','celular','celulares','casa','casas','hogar','negocio']);
  function _soloPalabraDeUso(q, p){
    const nombre = cleanForMatch(p.nombre);
    const casan = String(q || '').split(' ').filter(w => w.length > 1 && !_VACIAS.has(w) && _casaConPlural(nombre, w));
    return casan.length > 0 && casan.every(w => _PALABRAS_DE_USO.has(w));
  }

  /* PRODUCTOS NOMBRADOS QUE LA TIENDA TIENE APAGADOS.
     La tienda filtra `productos` en memoria (categoría o subcategoría apagada
     en el panel) pero guarda el catálogo ENTERO en localStorage. Si el cliente
     pide por su nombre algo que está ahí y no en la lista visible, la verdad es
     «no está disponible ahora», no «no te entendí» ni otra cosa parecida: el
     que pregunta por una NanoStation con WIFI apagada recibía un callejón. Solo
     cuenta si lo visible no reconoce el mensaje, para no robarle consultas. */
  let _ocultosFirma = '', _ocultosCache = [];
  function _productosOcultos(){
    let todos = [];
    try { todos = JSON.parse(localStorage.getItem('productos') || '[]') || []; } catch(e){ return []; }
    if(!Array.isArray(todos) || !todos.length) return [];
    const vis = _productosVivos();
    const firma = todos.length + ':' + vis.length + ':' + _catFirma;
    if(firma === _ocultosFirma) return _ocultosCache;
    const idsVisibles = new Set(vis.map(p => String(p.id)));
    _ocultosCache = todos.filter(p => p && p.id != null && !idsVisibles.has(String(p.id))).map(_normalizar);
    _ocultosFirma = firma;
    return _ocultosCache;
  }
  function _mencionOculto(text){
    const ocultos = _productosOcultos();
    if(!ocultos.length) return null;
    // Si lo que hay a la venta ya reconoce el mensaje, manda eso.
    try { if(detectProductMentions(text).length) return null; } catch(e){ return null; }
    const guardado = PRODUCTOS;
    try {
      PRODUCTOS = ocultos;
      const m = detectProductMentions(text);
      return (m && m.length) ? (m[0].p || m[0]) : null;
    } catch(e){ return null; }
    finally { PRODUCTOS = guardado; }
  }

  /* UN TIPO DE PRODUCTO QUE NO HAY A LA VENTA (router, antena, switch…).
     «¿Tienen routers?» con la categoría apagada contestaba el bloque genérico
     del catálogo o «no lo manejo»: ninguno dice la verdad, que es «ahora mismo
     no tengo routers». Solo cuando el mensaje es el tipo y nada más (con marca,
     modelo o presupuesto sigue su camino) y la subcategoría existe en el
     catálogo guardado pero NO en lo visible. Si está visible y agotada, no se
     toca: su ficha ya dice «agotado» y ofrece «Avísame»; lo apagado no existe,
     así que aquí no hay «Avísame» ni tarjeta. */
  const _RELLENO_TIPO = new Set(['tienen','tiene','tienes','hay','venden','vende','vendes','un','una','unos','unas','el','la','los','las','algun','alguna','algunos','algunas','disponible','disponibles','quiero','necesito','busco','buscando','ver','de','que','por','favor','porfa','ahora','tambien','hola']);
  function _tipoOcultoPedido(text){
    const ocultos = _productosOcultos();
    if(!ocultos.length) return null;
    const toks = cleanForMatch(text).split(' ').filter(w => w && !_RELLENO_TIPO.has(w));
    if(toks.length !== 1) return null;
    const w = toks[0];
    const visibles = new Set(PRODUCTOS.map(p => cleanForMatch(p.subcategoria || '')));
    for(const p of ocultos){
      const sub = String(p.subcategoria || '');
      const base = cleanForMatch(sub);
      if(!base || visibles.has(base)) continue;
      const prim = base.split(' ')[0];
      if(prim.length < 4) continue;
      const sing = prim.replace(/es$/, '').replace(/s$/, '');
      if(w === prim || w === sing || w === sing + 's' || w === sing + 'es'){
        const plural = sub.split(' ')[0].toLowerCase();
        return { plural };
      }
    }
    return null;
  }

  function _tipoDeX(text){
    const t = cleanForMatch(text);
    const mt = t.match(/^(?:(?:tienen|tiene|tienes|hay|quiero|necesito|busco|dame|ensename|muestrame|un|una|unos|unas|el|los|las|algun|alguna)\s+)*([a-z]{5,})\s+(?:de|para)\s+(.+)$/);
    if(!mt) return null;
    const cab = mt[1], resto = mt[2];
    if(/\d/.test(resto)) return null;
    /* No se usa detectProductMentions: «cargador de batería» «nombraba» una
       batería porque «carga» está dentro de «cargador». En su lugar, si lo de
       detrás trae una palabra que solo sale en uno o dos nombres del catálogo
       (una marca: «cargador de batería vevor») es ese producto y sigue su
       camino. */
    const _rara = resto.split(' ').filter(w => w.length >= 4 && !_VACIAS.has(w) && !_PALABRAS_DE_USO.has(w)).some(w => {
      const n = PRODUCTOS.filter(p => _casaPalabra(cleanForMatch(p.nombre), w)).length;
      return n >= 1 && n <= 2;
    });
    if(_rara) return null;
    const sing = cab.replace(/es$/, '').replace(/s$/, '');
    const subs = [...new Set(PRODUCTOS.filter(p => p.stock > 0 && p.subcategoria).map(p => String(p.subcategoria)))];
    const sub = subs.find(sb => { const pr = cleanForMatch(sb).split(' ')[0]; const ps = pr.replace(/es$/, '').replace(/s$/, ''); return ps === sing && ps.length >= 5; });
    if(!sub) return null;
    /* Y solo cuando lo de detrás es OTRO tipo del catálogo (batería, inversor,
       cámara…): «A de B» con los dos tipos es «A, para B». «Batería para carro»
       no entra: «carro» no es un tipo, es un uso. */
    const subsTodas = [...new Set(PRODUCTOS.map(p => p.subcategoria).filter(Boolean).map(String))];
    const _prim = sb => cleanForMatch(sb).split(' ')[0].replace(/es$/, '').replace(/s$/, '');
    const otroTipo = resto.split(' ').some(w => { const ws = w.replace(/es$/, '').replace(/s$/, '');
      return ws.length >= 5 && subsTodas.some(sb => sb !== sub && _prim(sb) === ws); });
    if(!otroTipo) return null;
    const prods = PRODUCTOS.filter(p => p.stock > 0 && String(p.subcategoria) === sub);
    if(!prods.length) return null;
    return { sub, resto, prods };
  }

  /* ════════════════════════════════════════════════════════════
     CORRECCIONES 2026-12-18 (análisis completo, sección Max)
     Seguimiento, agotado primero habiendo stock, inversor para
     nevera sin advertencia, contaminación por apellido (72V,
     WiFi 7, gigabit, onda pura), cantidad con total y genéricos.
     Todo se lee del catálogo en vivo: si mañana entra un inversor
     12V de onda pura o una alarma de verdad, estas reglas se
     callan solas porque miran lo que hay, no una lista fija.
     ════════════════════════════════════════════════════════════ */
  // Texto buscable de un producto: nombre + specs + ficha (+ descripción
  // solo cuando se pide: en la descripción se nombran cosas de pasada).
  function _txtProd(p, conDesc){
    const ficha = (p && p._orig && Array.isArray(p._orig.ficha)) ? p._orig.ficha : [];
    return cleanForMatch([p && p.nombre].concat((p && p.specs) || [])
      .concat(ficha.map(x => (x && x.k) + ' ' + (x && x.v) + ' ' + ((x && x.nota) || '')))
      .concat(conDesc ? [(p && p.descripcion) || ''] : []).join(' '));
  }
  function _ondaDe(p){
    const t = _txtProd(p, true);
    if(/onda (senoidal |sinusoidal )?pura|pure sine/.test(t)) return 'pura';
    if(/onda (senoidal |sinusoidal )?modificada|modified sine/.test(t)) return 'modificada';
    return '';
  }
  // Voltaje de banco que pide un inversor (24V, 12V…), leído de su ficha.
  function _voltajeBanco(p){
    const t = _txtProd(p, false);
    const m = t.match(/\b(12|24|36|48)\s*v\b/);
    return m ? parseInt(m[1], 10) : 0;
  }
  function _esInversor(p){ return !!p && String(p.subcategoria || '').toUpperCase() === 'INVERSORES'; }
  function _esEstacion(p){
    return !!p && /estacion|generador solar portatil|power station/.test(cleanForMatch(p.nombre))
      || !!(_estacionDatosSeguro(p));
  }
  // _estacionDatos vive más abajo; aquí solo se usa ya cargado el archivo.
  function _estacionDatosSeguro(p){
    try { return (typeof _estacionDatos === 'function') ? _estacionDatos(p) : null; } catch(e){ return null; }
  }
  /* La advertencia que faltaba: recomendar el único inversor disponible
     (24V, onda modificada) para una nevera sin decir que pide banco de
     24V y que la onda modificada no es la recomendada para un compresor
     es vender un problema. Se arma con los datos del inversor real. */
  function _avisoNevera(text, lista){
    if(!/\b(nevera|refrigerador|refri|congelador|freezer)\b/.test(cleanForMatch(text || ''))) return '';
    const invs = (lista || []).filter(p => p && p.stock > 0 && _esInversor(p));
    if(!invs.length) return '';
    const malos = invs.filter(p => _ondaDe(p) === 'modificada' || _voltajeBanco(p) >= 24);
    if(!malos.length) return '';
    const p = malos[0], v = _voltajeBanco(p), onda = _ondaDe(p);
    let s = `\n\n⚠️ <strong>Ojo antes de decidir:</strong> el inversor disponible (<strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong>)`;
    if(v >= 24) s += ` trabaja con <strong>banco de ${v}V</strong>: una sola batería de 12V no lo alimenta, hacen falta dos en serie (o un banco de ${v}V)`;
    if(onda === 'modificada') s += `${v >= 24 ? '; y' : ''} es de <strong>onda modificada</strong>, no de onda pura: para una nevera se recomienda onda pura, porque con la modificada el compresor puede no arrancar, zumbar o acortar su vida`;
    s += `. No te lo doy como solución segura para la nevera sin que lo confirmemos por WhatsApp con tu banco y tu nevera delante.`;
    const est = PRODUCTOS.filter(x => x.stock > 0 && _esEstacion(x) && _ondaDe(x) === 'pura')
      .sort((a, b) => a.precio - b.precio)[0];
    if(est) s += `\n\n✅ La vía segura que sí tengo hoy es una <strong>estación de onda pura</strong>: <strong>${escapeHtml(String(est.nombre).split('|')[0].trim())}</strong> — ${fmtP(est)} (batería e inversor en un solo equipo, sin banco aparte).`;
    return s;
  }

  /* El apellido que pidió el cliente manda: «cargador 72V» no puede
     listar el de 48V ni un mantenedor de carro como si fueran lo mismo,
     «router wifi 7» no puede rellenar con WiFi 5 sin marcarlo, y
     «inversor onda pura» no puede colar el de onda modificada.
     Devuelve {lista, apellido, nota}; si el apellido deja la lista
     vacía, quien llama dice la verdad con _sinApellido(). */
  function _genWifi(p){
    const t = _txtProd(p, true);
    if(/wi ?fi 7|802 11be|\bbe(3600|1800|6500)\b/.test(t)) return 7;
    if(/wi ?fi 6|802 11ax|\bax\d{3,4}\b/.test(t)) return 6;
    if(/wi ?fi 5|802 11ac|\bac\d{3,4}\b/.test(t)) return 5;
    return 0;
  }
  function _apellidoPedido(text){
    const t = cleanForMatch(text);
    const out = [];
    const mg = t.match(/\bwi ?fi\s*([567])\b/);
    if(mg) out.push({ tipo: 'wifi', valor: parseInt(mg[1], 10), etiqueta: 'WiFi ' + mg[1] });
    if(/\bgigabit\b/.test(t)) out.push({ tipo: 'gigabit', etiqueta: 'puertos Gigabit' });
    if(/\bonda (senoidal |sinusoidal )?pura\b/.test(t)) out.push({ tipo: 'ondaPura', etiqueta: 'onda pura' });
    const mv = t.match(/\b(12|24|36|48|60|72)\s*v\b/);
    if(mv && /\b(cargador|inversor|bateria)\b/.test(t))
      out.push({ tipo: 'voltaje', valor: parseInt(mv[1], 10), etiqueta: mv[1] + 'V' });
    return out;
  }
  function _cumpleApellido(p, ap){
    const t = _txtProd(p, true), ts = _txtProd(p, false);
    if(ap.tipo === 'wifi') return _genWifi(p) >= ap.valor;
    if(ap.tipo === 'gigabit') return /\bgigabit\b|2\.5\s*gbps|2500\s*mbps|10\/100\/1000/.test(ts);
    if(ap.tipo === 'ondaPura') return _ondaDe(p) === 'pura';
    if(ap.tipo === 'voltaje'){
      const v = ap.valor;
      // Nominal o su salida de carga (72V→84V, 48V→54.6V, 12V→12.8V/14.4V).
      const ok = new RegExp('\\b' + v + '(\\.\\d+)?\\s*v\\b').test(ts)
        || (v === 72 && /\b84\s*v\b/.test(ts)) || (v === 48 && /\b54\.6\s*v\b/.test(ts));
      if(!ok) return false;
      // Si el nombre anuncia OTRO voltaje nominal, no es este aunque la
      // ficha mencione el pedido de pasada.
      const enNombre = cleanForMatch(p.nombre).match(/\b(12|24|36|48|60|72)\s*v\b/g) || [];
      return !enNombre.length || enNombre.some(x => parseInt(x, 10) === v);
    }
    return true;
  }
  function _filtrarApellido(text, lista){
    const aps = _apellidoPedido(text);
    if(!aps.length || !lista || !lista.length) return { lista: lista || [], aps: aps, nota: '' };
    let out = lista.slice();
    for(const ap of aps) out = out.filter(p => _cumpleApellido(p, ap));
    let nota = '';
    const apWifi = aps.find(a => a.tipo === 'wifi');
    if(apWifi && out.length){
      const mayor = out.filter(p => _genWifi(p) > apWifi.valor);
      if(mayor.length) nota = `\n\n<em>Ojo: ${mayor.map(p => '<strong>' + escapeHtml(String(p.nombre).split('|')[0].trim()) + '</strong> es WiFi ' + _genWifi(p)).join(', ')}, una generación por encima de la que pediste; también trabaja con tus equipos WiFi ${apWifi.valor}.</em>`;
    }
    return { lista: out, aps: aps, nota: nota };
  }
  /* Pidió un apellido que hoy no hay disponible: se dice, se nombra el
     agotado que sí lo cumple si existe, y lo disponible se enseña
     marcado como lo que es (no cumple), nunca como si cumpliera. */
  function _sinApellido(text, aps, disponibles, sub){
    const etiqueta = aps.map(a => a.etiqueta).join(' + ');
    const agot = PRODUCTOS.filter(p => !(p.stock > 0) && (!sub || String(p.subcategoria || '') === sub)
      && aps.every(a => _cumpleApellido(p, a))).sort((a, b) => a.precio - b.precio).slice(0, 2);
    let body = `📂 Con <strong>${escapeHtml(etiqueta)}</strong> ahora mismo <strong>no tengo ninguno disponible</strong>`;
    if(agot.length) body += ` (el ${agot.map(p => '<strong>' + escapeHtml(String(p.nombre).split('|')[0].trim()) + '</strong>').join(' y el ')} ${agot.length > 1 ? 'están agotados' : 'está agotado'})`;
    body += `.`;
    const otros = (disponibles || []).slice(0, 4);
    if(otros.length){
      body += `\n\nLo que sí tengo disponible <strong>no cumple eso</strong>, te lo enseño marcado para que no te confundas:\n\n`;
      otros.forEach((p, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em> · ⚠️ no es ${escapeHtml(etiqueta)}\n`; });
    }
    body += `\nSi te sirve esperar, escríbeme por WhatsApp y te aviso en cuanto entre uno con ${escapeHtml(etiqueta)}.`;
    return { response: body + _avisoNevera(text, otros), products: otros,
             quickReplies: ['💬 WhatsApp', '📦 Categorías'] };
  }

  /* ¿Nombró ESE producto o solo el tipo? «Cámara de seguridad»,
     «batería para apagón» y «router gigabit» son el tipo con apellido:
     encabezar con el agotado que mejor puntúa habiendo disponibles es
     el fallo. «Engine flush», «V380» o «hap ac3» nombran el producto:
     su ficha agotada va primera, como siempre. */
  const _TIPO_GENERICO = new Set(['camara','camaras','seguridad','bateria','baterias','router','routers',
    'inversor','inversores','cargador','cargadores','panel','paneles','solar','solares','alarma','alarmas',
    'cerradura','cerraduras','antena','antenas','switch','switches','repetidor','repetidores','controlador',
    'controladores','ventilador','ventiladores','nevera','apagon','apagones','gigabit','wifi','onda','pura',
    'modificada','casa','hogar','exterior','interior','para','con','de','del','la','el','los','las','un','una',
    'quiero','necesito','busco','tienen','tiene','tienes','hay','mejor','barato','barata','disponible','disponibles']);
  function _esConsultaDeTipo(text, p){
    const toks = cleanForMatch(text).split(' ').filter(w => w && !_VACIAS.has(w));
    if(!toks.length) return false;
    // Alguna palabra del mensaje que solo sale en 1-2 nombres y está en
    // el de este producto = lo nombró (marca, modelo, nombre propio).
    const nombre = cleanForMatch(p.nombre);
    const nombrado = toks.some(w => {
      if(w.length < 3 || _TIPO_GENERICO.has(w) || /^\d+v$/.test(w)) return false;
      if(!_casaPalabra(nombre, w)) return false;
      const n = PRODUCTOS.filter(x => _casaPalabra(cleanForMatch(x.nombre), w)).length;
      return n >= 1 && n <= 2;
    });
    if(nombrado) return false;
    // Solo si el tipo nombrado ES la subcategoría del agotado («cámara»,
    // «batería», «router»): «nevera» a secas es ese producto, y enseñar
    // ventiladores de su misma subcategoría sería contaminación.
    const sub = _detectarSubcategoria(text);
    return !!sub && String(sub).toUpperCase() === String(p.subcategoria || '').toUpperCase();
  }
  /* Ficha o lista: si el que encabeza está agotado, la consulta era del
     tipo y hay disponibles del mismo tipo, mandan los disponibles y el
     agotado se menciona como agotado. Si no, la ficha de siempre. */
  function _detalleOLista(p, text){
    if(!p || p.stock > 0 || !_esConsultaDeTipo(text, p)) return buildDetalle(p, text);
    let disp = PRODUCTOS.filter(x => x.stock > 0 && x.id !== p.id
      && String(x.subcategoria || '') === String(p.subcategoria || ''));
    // Una batería de arranque no resuelve un apagón ni un sistema solar.
    if(/\b(apagon|apagones|solar|inversor|respaldo)\b/.test(cleanForMatch(text)))
      disp = disp.filter(x => !_esBateriaArranqueSeguro(x));
    const f = _filtrarApellido(text, disp);
    if(f.aps.length && !f.lista.length) return _sinApellido(text, f.aps, disp, p.subcategoria);
    disp = f.lista.slice().sort((a, b) => a.precio - b.precio);
    if(!disp.length) return buildDetalle(p, text);
    const ver = disp.slice(0, 4);
    let body = `📂 De ese tipo sí tengo <strong>disponibles</strong> ahora. El <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong> está <em>agotado</em>, así que no te lo pongo primero:\n\n`;
    ver.forEach((x, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(x.nombre)} — ${fmtP(x)} · <em>${stockText(x)}</em>\n`; });
    body += f.nota;
    body += `\nToca cualquiera para ver la ficha completa.`;
    return { response: body + _avisoNevera(text, ver), products: ver,
             verMas: disp.length > ver.length ? { lista: disp.slice(ver.length) } : null,
             quickReplies: (disp.length > ver.length ? [_VER_MAS] : []).concat(['🆚 Comparar dos de estos', '💬 WhatsApp']).slice(0, 4) };
  }
  function _esBateriaArranqueSeguro(p){
    try { return (typeof _esBateriaArranque === 'function') ? _esBateriaArranque(p) : /automotriz|arranque/.test(cleanForMatch(p && p.nombre)); }
    catch(e){ return false; }
  }

  function _resumenSistema(armado){
    const falta = armado.grupos.filter(g => !g.opcional && !g.prods.length);
    const total = armado.grupos.filter(g => !g.opcional && g.prods.length)
      .reduce((sum, g) => sum + g.cantidad * Math.min(...g.prods.map(p => Number(p.precio) || 0)), 0);
    return { falta: falta, total: total };
  }
  function _lineaTotalSistema(armado){
    const r = _resumenSistema(armado);
    return r.falta.length
      ? `💰 <strong>Sin total cerrado:</strong> falta ${r.falta.map(g => '<strong>' + escapeHtml(g.rol) + '</strong>').join(', ')} disponible, así que no te invento un rango. Lo que sí hay suma desde <strong>${fmtUSD(r.total)}</strong> con lo más barato de cada pieza.\n\n`
      : `💰 <strong>Desde ${fmtUSD(r.total)}</strong> con lo más barato disponible de cada pieza (precios de hoy, sin instalación).\n\n`;
  }

  /* Cantidad pedida: «quiero 5 routers», «si compro 10, ¿descuento?»,
     «cuánto salen dos baterías». Sin verbo de compra ni «unidades» no
     cuenta: «router de 5 puertos» y «batería de 100Ah» son specs. */
  const _NUM_PALABRA = { dos:2, tres:3, cuatro:4, cinco:5, seis:6, siete:7, ocho:8, nueve:9,
    diez:10, once:11, doce:12, quince:15, veinte:20, treinta:30, cincuenta:50 };
  function _cantidadPedida(text){
    const t = cleanForMatch(text);
    if(/\b(puertos|ah|mp|gb|litros|pies|pulgadas|btus?)\b/.test(t) && !/\bunidades\b/.test(t)) {
      // «quiero 5 routers de 8 puertos» sí trae cantidad; la guarda de
      // abajo exige el número pegado al verbo o a «unidades».
      if(!/\b(quiero|necesito|dame|llevo|compro|comprar)\s+\d+\b/.test(t)) return 0;
    }
    let m = t.match(/\b(?:si\s+)?(?:compro|comprando|llevo|llevando|quiero|necesito|dame|pido|pedir|comprar)\s+(\d{1,3}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta|cincuenta)\b/);
    if(!m) m = t.match(/\bcuanto\s+(?:salen|cuestan|serian|seria|es)\s+(?:por\s+)?(\d{1,3}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte)\b/);
    if(!m) m = t.match(/\b(\d{1,3}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte)\s+unidades\b/);
    // «10 cargadores 72v 3a»: número al principio pegado a un producto.
    if(!m) m = t.match(/^(\d{1,3})\s+(?=[a-z])/) && /\b(cargador|manilla|timon|espiga|alarma|espejo|freno|router|camara|bateria|panel|inversor)/.test(t)
      ? t.match(/^(\d{1,3})\s+/) : null;
    if(!m) return 0;
    const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : (_NUM_PALABRA[m[1]] || 0);
    return (n >= 2 && n <= 500) ? n : 0;
  }
  // Precio unitario real para N unidades: el tramo publicado si existe.
  function _precioPorCantidad(p, n){
    const tramos = (p && p._orig && Array.isArray(p._orig.preciosCantidad)) ? p._orig.preciosCantidad : [];
    for(const tr of tramos){
      const desde = Number(tr && tr.desde) || 1;
      const hasta = (tr && tr.hasta !== '' && tr.hasta != null) ? Number(tr.hasta) : Infinity;
      if(n >= desde && n <= hasta && Number(tr.precio) > 0) return { unitario: Number(tr.precio), tramo: tr };
    }
    return { unitario: Number(p && p.precio) || 0, tramo: null };
  }
  function _totalTxt(p, n){
    const r = _precioPorCantidad(p, n);
    const total = r.unitario * n;
    let s = `${n} × ${fmtP(p, r.unitario)} = <strong>${fmtP(p, total)}</strong>`;
    if(!_esMN(p) && TASA_MN > 0) s += ` · <em>${fmtMN(total)}</em>`;
    if(r.tramo && r.unitario !== Number(p.precio))
      s += ` <em>(precio por cantidad publicado: desde ${r.tramo.desde} u a ${fmtP(p, r.unitario)}; el normal es ${fmtP(p)})</em>`;
    return s;
  }

  function detectIntent(text){
    let t = normalize(text).trim();
    let m = text.toLowerCase().trim();

    // Si la frase empieza con saludo + contenido, separar el saludo y procesar el contenido
    // Ej: "hola quiero comprar un router" → detectar como recomendacion (router)
    // Las formas de dos palabras van PRIMERO en la alternancia: la regex es
    // perezosa y con "buenas" delante partía "buenas tardes" en "buenas" +
    // "tardes", y el saludo entero se buscaba como producto (daba fallback).
    const saludoMatch = m.match(/^(hola max|buenos d[ií]as|buenas tardes|buenas noches|buen d[ií]a|que tal|hola|buenas|saludos|hey|holi|asere|compay|socio|oye)[,\s]+(.+)/i);
    // Y si lo que queda tras el saludo es otro trozo de saludo, no hay
    // contenido que procesar: sigue siendo un saludo a secas.
    const _restoSaludo = saludoMatch && /^(tardes|noches|d[ií]as|dia|max|tal|amigo|amiga|como estas|c[oó]mo est[aá]s|que tal)[\s!?.¿¡]*$/i.test(saludoMatch[2].trim());
    if(saludoMatch && !_restoSaludo && saludoMatch[2] && saludoMatch[2].trim().length > 5){
      m = saludoMatch[2].trim();
      t = normalize(m);
    }

    // "q tienen", "ke productos venden", "mandan pa oriente": así se escribe
    // por el móvil aquí, y sin normalizarlo caía todo en búsqueda o fallback.
    m = m.replace(/\bq\b/g, 'que').replace(/\bke\b/g, 'que')
         .replace(/\bpa\b/g, 'para').replace(/\bxq\b|\bpq\b/g, 'porque')
         .replace(/\btmb\b/g, 'tambien').replace(/\bkiero\b/g, 'quiero');
    t = normalize(m);

    /* Charla (saludos, gracias, «no sé», «ver más», groserías): va ANTES de
       todo lo que busca productos y solo cuando el mensaje ENTERO es charla.
       Si trae una consulta, no entra aquí y gana la consulta. */
    if(/^(que|qué)\s+(tienes|tienen|venden|ofrecen|productos tienes|cosas tienes)[\s?!.¿¡]*$/i.test(m)) return 'categorias';
    const _ch = _charlaIntent(m);
    if(_ch) return _ch;

    // Nombró algo que la tienda tiene apagado: se dice, no se inventa otra cosa.
    if(_mencionOculto(text)) return 'noDisponible';
    if(_tipoOcultoPedido(text)) return 'tipoSinStock';

    // Actualizar contexto con presupuesto si lo menciona
    const presupuesto = detectPresupuesto(text);
    const _subAhora = _detectarSubcategoria(text);
    if(presupuesto){
        _context.presupuesto = presupuesto;
        _context.presupuestoTurno = _context.conversationStep;
        _context.presupuestoSub = _subAhora || null;
    } else if(_context.presupuesto && _subAhora && _context.presupuestoSub && _subAhora !== _context.presupuestoSub){
        // Cambió de tipo de producto: el presupuesto era para lo otro. Sin
        // esto, un "tengo $30" para una cámara seguía filtrando la pregunta
        // siguiente sobre inversores y no salía ni uno.
        _context.presupuesto = null;
        _context.presupuestoSub = null;
    } else if(_context.presupuesto && (_context.conversationStep - (_context.presupuestoTurno || 0)) > 3){
        // Se olvida solo. Antes, un "tengo $50" al principio dejaba escondido
        // medio catálogo durante toda la conversación y el cliente no tenía
        // forma de saber por qué no le salían cosas.
        _context.presupuesto = null;
    }

    // El hilo va antes que nada: "cuál es mejor" a secas, después de enseñar
    // cuatro routers, es una pregunta sobre esos cuatro, no una comparación
    // que hay que empezar de cero preguntando cuáles.
    const hilo = _hiloDe(text);
    if(hilo) return hilo;

    /* ── Correcciones 2026-12-18: seguimiento y genéricos seguros ──
       Van después del hilo puro y antes que tarjeta/pago/tasa, que se
       llevaban estas frases por una palabra suelta («tarjeta» → métodos
       de pago, «100 dólares en MN» → productos 100A, «cuál para una
       nevera» → la nevera agotada). Todas estrechas y ancladas. */
    { const tc = cleanForMatch(m);
      // Tarjeta que no llegó / caduca / cuesta / se usa: no es «pago».
      if(/\btarjeta\b/.test(tc) && !/\b(sim|memoria|microsd|credito|debito|prepago|visa|mastercard|playstation|psn|xbox|google play|roblox|netflix|amazon|spotify|steam|nintendo|apple|itunes|disney|hbo|youtube|fortnite|free fire|pubg|de regalo digital)\b/.test(tc)
         && (/\b(no me llego|no llego|no me la dieron|no me dieron|no la recibi|no recibi|no aparece|no me aparece|donde esta mi tarjeta|perdi|extravi|caduca|vence|vencimiento|cuanto cuesta|es gratis|cuesta algo|como la uso|como se usa|como la recibo|como me llega|cuando me llega|como la activo|activarla|saldo|cuanto descuento tengo|descuento disponible)\b/.test(tc)
             || /\bcompre\b[^.?]{0,40}\btarjeta\b/.test(tc)))
        return 'tarjetaAyuda';
      // Conversión con cantidad: «cuánto es 100 dólares en MN» es una
      // cuenta, no una búsqueda de productos 100A.
      if(/\b\d[\d.,]*\s*(dolares|usd|\$)\b[^.?]{0,25}\b(mn|pesos|cup|moneda nacional)\b/.test(tc)
         || /\b\d[\d.,]*\s*(mn|pesos|cup)\b[^.?]{0,25}\b(dolares|usd)\b/.test(tc)
         || /\b(convierte|convertir|conversion de)\b[^.?]{0,30}\b\d/.test(tc))
        return 'conversion';
      const _hayHilo = !!(_context.lastProduct || (_lastProductsShown || []).length);
      // «¿Cuánto en MN?» / «¿y en pesos?» sobre lo último enseñado.
      if(_hayHilo && /^(y\s+)?(cuanto|cuantos|que precio|a como)?\s*(es|sale|cuesta|vale|seria|serian)?\s*(en\s+)?(mn|pesos|cup)\s*$/.test(tc)
         && !detectProductMentions(text).length)
        return 'hiloMN';
      // «¿Cuánto sería en total?» tras pedir una cantidad.
      if(_hayHilo && /^(y\s+)?cuanto\s+(seria|es|sale|cuesta|daria)\s+(en\s+)?total$/.test(tc))
        return 'hiloTotal';
      // «¿Cuál para una nevera?» / «¿ese sirve para la nevera?»: pregunta
      // por lo enseñado (o, sin hilo, hay que aclarar qué busca), no por
      // comprar la nevera agotada.
      if(/^(y\s+)?(cual|cuales|que|ese|esa|este|esta)\b[^.?]{0,30}\bpara\s+(una?\s+|la\s+|el\s+|mi\s+)?(nevera|refrigerador|refri|congelador)\b/.test(tc)
         && !/\b(comprar|quiero una nevera|venden neveras|tienen neveras)\b/.test(tc)
         && !detectProductMentions(text).some(p => /nevera|refrigerador/i.test(p.nombre)))
        return 'hiloUso';
      // Cantidad con total/descuento/stock: «quiero 5 routers»,
      // «si compro 10, ¿descuento?». Antes: recomendación sin cuentas
      // u ofertas de toda la tienda.
      if(_cantidadPedida(text) >= 2
         || (/\b(descuento|rebaja)\b/.test(tc) && /\b(compro|comprando|llevo|llevando|cantidad|unidades|por mayor)\b/.test(tc)))
        return 'cantidad';
      // Lo que no hay, dicho claro (catálogo manda: si entra, se calla).
      if(/\b(gomas?|neumaticos?|llantas?)\b[^.?]{0,20}\b(moto|motocicleta|scooter|carro|auto|bicicleta|bici)\b|\b(moto|carro)\b[^.?]{0,20}\b(gomas?|neumaticos?)\b/.test(tc)
         && !PRODUCTOS.some(p => p.stock > 0 && /\b(goma|neumatico|llanta)\b/.test(cleanForMatch(p.nombre)) && !/limpiador|cleaner/.test(cleanForMatch(p.nombre))))
        return 'noHayGomas';
      if(/\b(ventilador|abanico)\w*\b[^.?]{0,25}\b(recargable|de bateria|con bateria|usb|inalambrico)\b|\b(recargable|de bateria)\b[^.?]{0,25}\b(ventilador|abanico)\b/.test(tc)
         && !PRODUCTOS.some(p => p.stock > 0 && /ventilador|abanico/.test(cleanForMatch(p.nombre)) && /recargable|bateria/.test(_txtProd(p, false))))
        return 'noHayVentilador';
      if(/\bbateria\b[^.?]{0,25}\b(moto|motocicleta|scooter|patineta|triciclo)\b|\b(moto electrica|scooter)\b[^.?]{0,25}\bbateria\b/.test(tc)
         && !/\b(cargador|aceite|como|cambiar|reparar|dura|autonomia)\b/.test(tc)
         && !PRODUCTOS.some(p => p.stock > 0 && /bateria/.test(cleanForMatch(p.nombre)) && /\bmoto\b/.test(cleanForMatch(p.nombre))))
        return 'noHayBateriaMoto';
      if(/^(?:(?:quiero|necesito|busco|tienen|tiene|hay|venden|una?|la|el|de)\s+)*(alarma|alarmas|sirena)\b[^.?]{0,30}$/.test(tc)
         && !/\b(sistema|kit|inversor|pita|suena)\b/.test(tc)
         && !PRODUCTOS.some(p => p.stock > 0 && /\balarma\b/.test(cleanForMatch(p.nombre))))
        return 'alarmaHonesta';
      // «Tienes paneles» a secas: son los solares, no la base ni el
      // panel decorativo. Con «solar» ya iba bien; sin él, desambiguaba mal.
      if(/\bpanel(es)?\b/.test(tc) && !/\b(solar|solares|fotovoltaic\w*|decorativo|hojas|led|pared|control|techo|base|soporte|estructura|riel)\b/.test(tc)
         && PRODUCTOS.some(p => p.stock > 0 && _esPanelSolar(p))
         && tc.split(' ').filter(w => w && !_RELLENO_TIPO.has(w)).length <= 3)
        return 'paneles';
    }

    // La Tarjeta TiendaMax y los referidos. Estrecho a propósito: «pagar con
    // tarjeta» es pago y «tarjeta de PlayStation» es un producto digital.
    // «¿tienen tarjeta?» sí es la de fidelización, pero solo si no nombra
    // un producto digital («¿tienen tarjeta visa prepago?» sigue a búsqueda).
    if(/\btarjeta\s+(de\s+)?(tienda\s*max|cliente|descuentos?|regalo)\b|\breferid[oa]s?\b|\breferir\b|recomi?e?nd\w*\s+(la\s+tienda\s+)?(a\s+)?(un\s+|mis?\s+)?amig|como\s+funciona\s+la\s+tarjeta|descuentos?\s+(en|para)\s+(las?\s+|mis\s+)?(proxima|siguiente)|\basociad[oa]s?\b|qu[eé]\s+descuento\s+me\s+dan|descuento\s+de\s+la\s+tarjeta/.test(t)
       || (/\btienen\s+(una\s+)?tarjetas?\b/.test(t) && !_nombraDigital(m)
          && !/\btarjetas?\s+(sim|de\s+memoria|sd|microsd|micro\s*sd|de\s+cr[eé]dito|de\s+d[eé]bito|prepago|visa|mastercard|playstation|psn|xbox|google\s*play)\b/.test(t))) return 'tarjeta';

    /* Atajos de una palabra, y pedir una persona. Van antes de todo lo que
       busca productos: «quiero hablar con una persona» llevaba «quiero» y se
       iba a una lista de timbres y binoculares; «agente», «humano» y «menú»
       caían en «no te entendí». Anclados al mensaje ENTERO cuando es una
       palabra suelta, para no robarle «reiniciar el router» al diagnóstico. */
    if(/^(men[uú]|inicio|opciones|volver al men[uú]|ver men[uú]|el men[uú])[\s!?.¿¡]*$/.test(m)) return 'menu';
    if(/^(reiniciar|reinicia|reiniciar (el )?(chat|conversaci[oó]n)|empezar (de nuevo|otra vez)|nueva conversaci[oó]n|borrar (el )?(chat|conversaci[oó]n)|limpiar( el)? chat)[\s!?.¿¡]*$/.test(m)) return 'resetCmd';
    if(/\b(hablar|conversar|comunicar\w*|contactar\w*|comun[ií]came|p[aá]same|pasame|ponme|atiend[ae]\w*)\b[^.?]{0,30}\b(persona|humano|alguien|agente|asesor|vendedor|encargado|representante|operador|gente|real)\b|^(un |una )?(humano|agente|asesor|operador|persona|vendedor|encargado|representante)[\s!?.¿¡]*$|atenci[oó]n al cliente|servicio al cliente|servicio t[eé]cnico|soporte t[eé]cnico|\b(quiero|necesito|prefiero)\s+(un|una|el|la)?\s*(persona|humano|agente|asesor|vendedor)\b/.test(m)) return 'humano';
    if(/\b(reclam\w+|quej[ao]s?|quejarme|quejarse|denunci\w+|me estafaron|me enga[ñn]aron|mal servicio|pesimo servicio|insatisfech\w+)\b/.test(m)) return 'reclamo';

    /* Lo que no es del catálogo ni de la tienda: se dice, en vez de enseñar
       el producto que comparta una palabra («quién ganó el juego de beisbol»
       enseñaba fundas de asiento). */
    if(/\b(qui[eé]n gan[oó]|resultado\w* d(el|e la) (juego|partido)|b[eé]isbol|f[uú]tbol|baloncesto|marcador|chistes?|noticias|el clima|pron[oó]stico)\b/.test(m)) return 'fueraDeTema';
    // «el wifi está lento» es un problema, no un producto: consejo corto y salida.
    if(/\b(wi ?fi|internet|se[ñn]al|la red)\b[^.?]{0,25}\b(lent[oa]s?|despacio|se cae|se corta|d[eé]bil|mala|no llega|satura\w*)\b|\b(lent[oa]s?)\b[^.?]{0,15}\b(wi ?fi|internet)\b/.test(m)) return 'wifiLento';
    /* Sin corriente, apagón, ahorrar corriente, «algo para la luz»: es el
       sistema solar, y se entra por él pidiendo lo que falta (vatios y horas)
       en vez de enseñar una lámpara-ventilador. */
    if(/\b(no (tengo|hay) (corriente|luz|electricidad|energ[ií]a)|sin (corriente|luz|electricidad)|(se (fue|va|me fue)|falta) la (luz|corriente)|ahorrar (corriente|luz|energ[ií]a|electricidad)|(algo|cosa|equipo|producto)s? para (la )?(luz|corriente|apag\w+|energ[ií]a))\b/.test(m)
       || (/\b(para|con|a)\s+(la\s+)?(solar|energ[ií]a solar|placas?)\b|\bnecesito\b[^.?]{0,40}\bsolar\b/.test(m)
           && /\b(bombill\w*|focos?|luces|tv|televisor\w*|nevera|refri\w*|ventilador\w*|celular\w*|laptop|router|equipos?|aparatos?|casa)\b/.test(m))) return 'solarEntrada';
    // «cuánto cuesta» a secas, sin nada que lo anteceda: se pregunta de cuál.
    if(!_context.lastProduct && !(_lastProductsShown || []).length
       && /^(y\s+)?((ese|esa|este|esta|eso)\s+)?(cu[aá]nto\s+(cuesta|vale|sale|es)|qu[eé] precio|a c[oó]mo)[\s?!.¿¡]*$/.test(m)) return 'precioSolo';

    // Comparación tecnológica (no de productos): "wifi 5 vs wifi 6", "wifi 5 o wifi 6"
    // Detecta: vs, versus, "o" entre dos términos, "mejor que", "diferencia entre", "qué es mejor"
    //          Y TAMBIÉN: "compara", "comparar", "compara X con Y", "contra", "cuál es mejor"
    //          + "compara los/carga X" (plural, pidiendo comparar varios del mismo tipo)
    const esComparacionPlural = /\b(compara|comparar|comparame|compare)\s+(los|las|el|la|estos|estas)?\s*/.test(m) || /\b(compara|compare)\s+\w+s\b/.test(m);
    const esComparativaExplicita = /\b(vs|versus|contra|mejor que|diferencia entre|qu[eé] es mejor|qu[eé] es peor|compara|comparar|comparame|compare|cu[aá]l es mejor|cu[aá]l me recomiendan entre)\b/i.test(m);
    // Detectar "X o Y" cuando ambos son términos técnicos
    const techTermsTemp = detectTechTerms(text);
    const mentionsTemp = detectProductMentions(text);
    const tieneParticulaO = /\s+o\s+/.test(m) && techTermsTemp.length >= 2;
    // Detectar "X con Y" o "X y Y" como comparación si hay 2+ productos mencionados
    const tieneConOY = /\s+(con|y)\s+/.test(m) && mentionsTemp.length >= 2;

    if(esComparativaExplicita || tieneParticulaO || (tieneConOY && /compara|comparar/i.test(m)) || esComparacionPlural){
      // IMPORTANTE: si hay 2+ productos mencionados, SIEMPRE es comparación de productos
      // (no comparación tecnológica). La comparación de productos valida coherencia por subcategoría.
      if(mentionsTemp.length >= 2){
        return 'comparacion';
      }
      // Si menciona 1 producto + 1 tecnología, o 1 producto solo: comparación de productos
      // (el bot pedirá el segundo producto o sugerirá alternativas)
      if(mentionsTemp.length === 1){
        return 'comparacion';
      }
      // Si solo menciona tecnologías PURAS (wifi 5, wifi 6, ondas pura, etc.) sin
      // categorías de producto, es comparación tecnológica.
      // Pero si hay categorías de producto (camara, batería, router, etc.) que son
      // también términos técnicos, NO es comparación tecnológica — es comparación de productos.
      const categoriasProducto = ['camara','bateria','cargador','inversor','router','switch','antena','alarma','cerradura','panel','controlador'];
      const techPuras = techTermsTemp.filter(k => !categoriasProducto.includes(k));
      if(techTermsTemp.length >= 2 && techPuras.length >= 2 && mentionsTemp.length === 0){
        return 'comparacionTecnologica';
      }
      // En cualquier otro caso (incluyendo 0 productos pero con categorías de producto
      // mencionadas), ir a comparacion para que el bot pida más info
      if(techTermsTemp.length >= 1){
        return 'comparacion';
      }
      // Caso: "compara los cargadores" / "compara las cámaras" (plural sin productos específicos)
      // El usuario quiere comparar varios del mismo tipo — ir a comparacion
      if(esComparacionPlural) return 'comparacion';
      if(techTermsTemp.length >= 2) return 'comparacionTecnologica';
    }

    // Saludo
    // ─── COMANDOS ESPECIALES (con /) ───
    // Los botones del panel llevan emoji delante ("🤖 /ayuda"), y el ancla ^\/
    // no casaba con eso: el comando se perdía y caía en 'recomendacion', así
    // que pedir ayuda devolvía una lista de productos. Se quita lo que haya
    // antes de la barra para probar los comandos.
    const mCmd = m.replace(/^[^\w\/]+/, '');
    if(/^\/(ayuda|help|comandos)/i.test(mCmd)) return 'ayuda';
    // "ayuda" a secas también es pedir ayuda. Dentro de una frase ("necesito
    // ayuda con un router") sigue siendo una recomendación, que es lo correcto.
    if(/^(ayuda|help|comandos|no s[eé] qu[eé] hacer)[\s!?.¿¡]*$/i.test(mCmd)) return 'ayuda';
    // La regla de arriba solo acepta la palabra sola, así que "¿me puedes
    // ayudar?" —la forma normal de pedirlo— caía en búsqueda de productos.
    if(/^(me (puedes|podr[ií]as) ayudar|puedes ayudarme|podr[ií]as ayudarme|me ayudas|ay[uú]dame|necesito ayuda)[\s!?.¿¡]*$/i.test(mCmd)) return 'ayuda';
    // Preguntar qué sabe hacer es pedir exactamente el menú de ayuda.
    if(/\b(qu[eé] (puedes|sabes) hacer|en qu[eé] (me )?(puedes ayudar|ayudas)|para qu[eé] sirves|qu[eé] cosas puedes hacer)\b/i.test(m)) return 'ayuda';
    // Un "sí", "ok" o "dale" suelto no es una búsqueda: la palabra puntuaba
    // dentro de algún nombre de producto y Max devolvía resultados al azar.
    // Nadie contesta solo "sí" o solo "no": contesta "dale pues", "mejor no",
    // "no gracias". Faltando esas formas, "mejor no" se iba a búsqueda y Max
    // enseñaba productos justo después de que el cliente dijera que no quería.
    if(/^(s[ií]|no|nop|nel|nah|negativo|ok|okay|oki|vale|va|dale|claro|listo|aj[aá]|perfecto|entiendo|entendido|bueno|de acuerdo|s[ií] por favor|claro que s[ií]|dale pues|por supuesto|no gracias|mejor no|ahora no|todav[ií]a no|as[ií] est[aá] bien)[\s!?.¿¡]*$/i.test(mCmd)) return 'confirmacion';
    if(/^\/(limpiar|clear|reset)/i.test(mCmd)) return 'resetCmd';
    if(/^\/(envios|envíos|envio)/i.test(mCmd)) return 'envios';
    if(/^\/(pago|pagar)/i.test(mCmd)) return 'pago';
    if(/^\/(tasa|dolar)/i.test(mCmd)) return 'tasa';
    if(/^\/(categorias|cat)/i.test(mCmd)) return 'categorias';
    if(/^\/(ofertas)/i.test(mCmd)) return 'ofertas';
    if(/^\/(whatsapp|contacto)/i.test(mCmd)) return 'whatsapp';
    if(/^\/(deseos|favoritos|wishlist|lista)/i.test(mCmd)) return 'wishlist';

    // ─── CARRITO ───
    // Va antes que deseos porque "quiero pedir todo" es ambiguo y aquí el
    // cliente ya dijo la palabra carrito: eso desempata.
    if(/\bcarrito\b/i.test(m) || /^\/(carrito|cesta)/i.test(mCmd)) return 'carrito';

    // ─── LISTA DE DESEOS (intención natural) ───
    if(/\b(lista de deseos|mis favoritos|mi lista|ver mi lista|wishlist|deseos|favoritos|guardar en favoritos|añadir a favoritos|añadir a deseos|añade a mi lista|agrega a favoritos|quita de deseos|sacar de favoritos|vaciar lista|vaciar deseos)\b/i.test(m)) return 'wishlist';

    // ¿Está pidiendo una categoría concreta? Va antes que todo lo demás
    // porque "wifi" a secas también puntúa en cámaras y timbres wifi, y la
    // búsqueda difusa devolvía una mezcla sin sentido.
    const _catPedida = _detectarCategoriaPedida(m);
    if(_catPedida){ _context.categoriaPedida = _catPedida; return 'categoria'; }

    // Quién es Max. Va antes del saludo porque "¿tú quién eres?" no lleva
    // ninguna palabra de saludo y terminaba buscando productos.
    if(/\b(qui[eé]n eres|qui[eé]n sos|c[oó]mo te llamas|eres (un |una )?(bot|robot|humano|persona|ia|m[aá]quina)|eres real|hablo con (un |una )?(bot|persona|humano|robot)|qu[eé] eres|qu[eé] sos|con qui[eé]n hablo|eres (t[uú] )?max)\b/i.test(m)) return 'quienEres';

    /* (saludo, despedida y gracias a secas ya los resuelve _charlaIntent al
       principio; las palabras sueltas dentro de una consulta se miran al
       final, para que «gracias, ¿y tienen inversores?» sea la consulta.) */

    if(/\b(c[oó]mo compro|c[oó]mo pedir|c[oó]mo hago.*pedido|c[oó]mo se hace (un )?pedido|c[oó]mo comprar|quiero comprar|quiero pedir|hacer.*pedido|proceso.*compra)\b/.test(m)){
      // Querer comprar algo que no se vende no se contesta con el
      // instructivo de cómo comprar. noVendemosPara ya deja pasar la
      // pregunta si el catálogo tiene con stock algo que encaje.
      if(noVendemosPara(text)) return 'noVendemos';
      // Y si nombró UN producto, lo que quiere es esa ficha con su botón de
      // pedir, no el instructivo de cómo se compra en general.
      if(detectProductMentions(text).length === 1) return 'detalle';
      return 'comprar';
    }
    /* Venta al por mayor: no hay política fija —ni descuento fijo ni cantidad
       mínima—: es lo que el dueño ponga en cada producto (precio por cantidad,
       `preciosCantidad`). No se inventa nada: depende del producto, algunos
       tienen precio por cantidad (el MC4) y hay que mirar la ficha o preguntar
       por ese producto en concreto. */
    if(/\b(por mayor|mayorista|descuento por (cantidad|volumen)|comprar (en|por) cantidad)\b/.test(m)) return 'porMayor';
    // "cobertura" a secas ya NO cuenta: es la palabra con la que se pide un
    // repetidor ("quiero mejorar la cobertura de mi casa"), y hasta el
    // producto se llama "Repetidor Wi-fi Extensor de Cobertura". Se llevaba
    // esas preguntas a la tabla de provincias. Aquí solo cuenta cuando habla
    // de la cobertura del ENVÍO.
    if(/cobertura (de )?(env[ií]o|mensajer[ií]a|entrega|reparto)|(env[ií]o|mensajer[ií]a|entrega|reparto)[^.?]{0,15}cobertura|\bcobertura\b[^.?]{0,20}\b(provincia|municipio|pa[ií]s|isla|habana|oriente|occidente)\b/.test(m)) return 'envios';
    /* «¿En cuánto tiempo llega?» no llevaba ninguna palabra de envío —«llega»
       solo contaba seguido de «a» o «hasta»— y se iba a la búsqueda difusa,
       que contestaba con un timbre y un bidón de aceite. */
    if(/\b(cu[aá]nto (tiempo )?(tarda|demora|se demora)|en cu[aá]nto (tiempo|llega)|cu[aá]ndo (me )?(llega|lo tengo|lo recibo)|tiempo de entrega|d[ií]as? (tarda|demora)|se demora)\b/.test(m)) return 'envios';
    if(/\b(env[ií]os?|env[ií]an|entrega|domicilio|delivery|llevan.*casa|a domicilio|a d[oó]nde llevan|donde llevan|a d[oó]nde hacen|hacen env[ií]os|env[ií]an a|llegan (hasta|a)|llega (hasta|a)|reparten|mensajer[ií]a|mandan|manda)\b/.test(m)
       || /\b(oriente|occidente|centro del pa[ií]s|toda la isla|todo el pa[ií]s)\b/.test(m)
       ) return 'envios';
    /* Recoger NO es envío y no se puede contestar con la tabla de cobertura,
       que fue lo que pasó: «¿se puede pasar a recogerlo?» devolvía el
       la tabla de cobertura de mensajería, que no responde nada. Hay VARIOS
       puntos de recogida y cuál toca depende del producto, así que el bot no
       lo puede saber: lo suyo es mandar a preguntar con el producto delante.
       Va antes que envíos porque «recoger» casa también con sus patrones. */
    if(/\b(recoger\w*|recojo|recogerlo|recogida|lo busco yo|buscarlo yo|pasar a buscar\w*|paso a buscar\w*|puedo buscarlo|lo recojo)\b/.test(m)
       && !/devol\w*|garant[ií]a|cambio|reemplaz\w*/.test(m)) return 'recogida';
    if(/\b(acepta[ns]?|admite[ns]?|reciben|recibe)\b[^.?]{0,20}\b(cup|mn|usd|d[oó]lar|peso|efectivo|tarjeta|transferencia|zelle|enzona|moneda)\b/.test(m)) return 'pago';
    // "transferencia" suelta NO: hay dos productos en stock que se llaman
    // "Interruptor de Transferencia" y "Transferencia Automática o Manual", y
    // eran inalcanzables escribiendo su propio nombre.
    if(/transferencia (bancaria|banc|por banco)|hacer una transferencia|pago por transferencia|acepta[ns]? transferencia/.test(m)) return 'pago';
    if(/\bmlc\b/.test(m)) return 'pago';
    // "tarjeta" a secas NO cuando es una tarjeta SIM o de memoria: son dos
    // de las cosas que NO se venden y tienen su respuesta, y "necesito una
    // tarjeta sim" contestaba con los métodos de pago.
    if(/\btarjeta\w*\s+(sim|de memoria|micro ?sd|sd)\b|\bsim card\b|\bmicro ?sd\b/.test(m)) return 'noVendemos';
    // "tarjeta de PlayStation", "tarjeta visa": es algo que se vende (la
    // categoría TARJETAS), no una pregunta por cómo se paga.
    if(/\b(tarjeta\w*|gift ?card|recarga\w*|saldo)\b/.test(m) && _nombraDigital(m)) return 'busqueda';
    // Si NO están en la tienda (categoría apagada), «tarjeta PlayStation» no es
    // una pregunta por cómo se paga: se dice que no están, antes de «pago».
    { const _nvT = noVendemosPara(text); if(_nvT && _nvT.temprano) return 'noVendemos'; }
    if(/\b(pago|pagar|pago|tarjeta|efectivo|contrareembolso|contra entrega|al recibir|zelle|enzona|en c[úu]anto.*pago)\b/.test(m)
       || /se paga\b|c[oó]mo se paga/.test(m)) return 'pago';
    if(/\b(garant[ií]a|warranty|garant)\b/.test(m)) return 'garantia';
    // Preguntar QUÉ ES algo va al glosario, aunque la palabra sea de esta
    // familia: "¿qué es RJ11?" tiene su entrada y quedaba inalcanzable detrás
    // de la charla de Nauta Hogar. Es el mismo fallo que ya se arregló con
    // "¿qué es un inversor?", y vuelve solo en cuanto se añade una intención
    // nueva por palabra clave.
    const _pideDefinicion = /\b(qu[eé] es|qu[eé] son|qu[eé] significa|qu[eé] quiere decir|para qu[eé] sirve|expl[ií]ca(me)?|def[ií]ne(me)?|en qu[eé] consiste)\b/.test(m);
    // Los botones que ofrece la propia respuesta de Nauta Hogar vuelven como
    // texto literal. Sin esto caían en la búsqueda difusa: "📶 Equipos
    // compatibles" contestaba con aceite de motor, y es el clic más probable
    // de toda la conversación porque lo sugiere Max.
    if(/^(📶|📡)?\s*(ver routers|ver repetidores|equipos compatibles|c[oó]mo los conecto)\s*\??$/i.test(mCmd)) return 'nautaHogar';
    // Nauta Hogar / ETECSA va antes que envíos y pago: "¿venden módems para
    // Nauta Hogar?" lleva palabras que se llevaban esas otras intenciones.
    if(!_pideDefinicion && !noVendemosPara(text) && /nauta hogar|nautahogar|adsl|rj11|etecsa|m[oó]dem.de.etecsa|m[oó]dem.router|m[oó]dem.para.nauta|ampliar.se[ñn]al.nauta|mejorar.se[ñn]al.nauta|\bnauta\b/i.test(m)) return 'nautaHogar';
    // Con \b al final, "devolverlo" y "me lo cambian" —como se pregunta de
    // verdad— no casaban y se iban a búsqueda de productos.
    // "cambio" suelto NO: "¿a cómo está el cambio?" es la tasa, y se iba a
    // devoluciones. Aquí solo cuenta cuando habla de cambiar un producto.
    if(/\b(devoluci[oó]n\w*|devolv\w*|devuelv\w*|cambiar|cambian|return|reembols\w*)\b/.test(m)
       || /cambio de producto|cambio del producto|me lo cambian|hacer un cambio/.test(m)
       || /llega (roto|mal|da[ñn]ado|defectuoso)|viene (roto|mal|da[ñn]ado)|sale malo|no sirve al llegar|se rompe/.test(m)) return 'devolucion';
    // "con 200 usd, ¿qué me llevo?" no pregunta la tasa: trae presupuesto y una
    // petición. La palabra "usd" se lo llevaba a la conversión del día.
    // Salvo que hable de apagones: «¿qué me recomiendas para el apagón con
    // $200?» tiene su respuesta propia (los dos caminos, filtrados por el
    // presupuesto) y la recomendación genérica le enseñaba los 3 accesorios
    // más baratos de ENERGIA (un MC4, un protector, un breaker).
    if(detectPresupuesto(text) !== null
       && !/apag/.test(m)
       && /\b(qu[eé] me (llevo|recomiendas|aconsejas|compro|sugieres)|qu[eé] (puedo|podr[ií]a) comprar|alcanza para|me alcanza|qu[eé] me alcanza)\b/.test(m)) return 'recomendacion';
    if(/\b(tasa|d[oó]lar|usd|mn|cup|peso|cambio|conversi[oó]n|cu[aá]nto.*cuesta.*peso)\b/.test(m)
       || /moneda nacional|en pesos\b/.test(m)) return 'tasa';
    // (el bloque de pago de arriba ya se quedó con "aceptan cup", que es otra
    //  pregunta: si aceptan esa moneda, no a cuánto está)
    if(/\b(whatsapp|tel[eé]fono|contacto|n[uú]mero|llamar|les escribo)\b/.test(m)) return 'whatsapp';
    /* "¿Puedo ir a verlo?" caía en "no te entendí", que es la peor respuesta
       posible para alguien que está a un paso de comprar y solo quiere
       comprobar que el equipo existe. */
    if(/\b(d[oó]nde est[aá]n|ubicaci[oó]n|direcci[oó]n|d[oó]nde quedan|local|tienda f[ií]sica|est[aá]n en)\b/.test(m)
       // «tienda» a secas no nombra un producto: «¿dónde está la tienda?» es la ubicación.
       || /\bd[oó]nde\s+(est[aá]|queda|se ubica|se encuentra)\s+(la |su |vuestra )?(tienda|local|negocio)\b/.test(m)
       || /\bd[oó]nde\s+radican\b/.test(m)
       || /\b(ir a ver\w*|pasar (a|por) ver\w*|pasar por (la tienda|all[ií]|el local)|ir (a|hasta) (la tienda|el local)|verlo en persona|ver\w* en persona|presencial\w*|atienden en|visitarlos|visitar la tienda)\b/.test(m)
       || /\b(puedo|podr[ií]a|se puede)\s+(ir|pasar|llegar\w*|acercar\w*)\b/.test(m)
       || /\bme\s+(puedo|podr[ií]a)\s+(acercar|llegar|pasar)\w*\b/.test(m)) return 'ubicacion';
    if(/\b(horarios?|hora.*atienden|qu[eé] hora|abren|abierto|cuando atienden)\b/.test(m)) return 'horario';
    if(/\b(m[aá]s vendido|mas vendido|top ventas|m[aá]s popular|bestseller|lo que m[aá]s sale)\b/.test(m)) return 'masVendidos';
    if(/\b(seguimiento|seguir.*pedido|estado.*pedido|mi pedido|rastrear|d[oó]nde est[aá] mi pedido)\b/.test(m)) return 'seguimiento';

    // SISTEMA COMPLETO: "arma un sistema solar", "kit de seguridad", "internet para la finca"
    if(/\b(arma|armar|quiero armar|necesito armar|kit|sistema completo|sistema solar|sistema de seguridad|sistema de c[aá]maras|sistema de internet|kit de seguridad|todo lo que necesito para|todo para)\b/.test(m)
       || /\b(internet|wifi|se[ñn]al|c[aá]maras?) en toda la casa\b/.test(m)
       || /cubrir toda la (casa|finca|nave)/.test(m)){
      if(/\bseguridad|camaras?|vigilar|casa segura|negocio seguro\b/.test(m)) return 'sistemaSeguridad';
      if(/\bsolar|energia|apag[oó]n|planta|panel\b/.test(m)) return 'sistemaSolar';
      if(/\binternet|wifi|finca|casa de campo|zona rural|sin fibra|señal celular\b/.test(m)) return 'sistemaInternet';
    }

    // AUTONOMÍA: "cuánto dura esta batería con mi nevera"
    /* "¿Cuánto tiempo me dura si pongo un fan y 3 bombillos?" no casaba por
       las dos mitades: ni "cuánto tiempo me dura" —con el "me" en medio— ni
       "fan"/"bombillos" entre los equipos. Se iba a la búsqueda difusa y
       contestaba con un litro de aceite Fanfaro. */
    if(/\b(cu[aá]nto (tiempo )?(me )?(dura|duran|aguanta|aguantan)|cu[aá]ntas horas|autonom[ií]a|duraci[oó]n)\b/.test(m)
       && /\b(bater[ií]a|bater[ií]as|inversor|sistema|nevera|refrigerador|aire|ventilador|fan|bombillo\w*|luces|bomba|tv|televisor|planta)\b/.test(m)) return 'autonomia';
    // APAGONES a secas («¿me recomiendas algo para los apagones?»): no nombra ningún producto, y la
    // búsqueda por texto sacaba la BLUETTI junto a una hamaca (su descripción dice «ideal para los
    // apagones») sin una palabra de recomendación. Se contesta con las dos formas de resolverlo,
    // lo que hay de verdad y UNA pregunta. Si el mensaje ya trae un producto o un tipo (inversor,
    // batería, cargador, nevera…), sigue su camino de siempre.
    if(/\b(apag[oó]n(es)?|se (va|fue|me va|nos va|me fue) la (luz|corriente)|sin (luz|corriente|electricidad)|cuando no hay (luz|corriente))\b/.test(m)
       && !/\b(inversor|bater[ií]a|panel|planta|generador|estaci[oó]n|power|ups|sistema|kit|arma\w*|cu[aá]nto|dura\w*|precio|cargador|linterna|l[aá]mpara|bombillo|ventilador|nevera|televisor|tv|router|celular|tel[eé]fono|hamaca)\b/.test(m)
       && !detectProductMentions(text).length) return 'apagones';

    // COMPATIBILIDAD: "este router funciona con mi equipo X"
    if(/\b(funciona con|compatible con|sirve para|lo puedo conectar a|lo puedo usar con|trabaja con|soporta)\b/.test(m)
       || /\bme sirve\b|\bsirve\b[^.?]{0,40}\bpara\b|\balcanza para\b|\baguanta\b[^.?]{0,30}\b(nevera|aire|bomba|tv|refrigerador)\b/.test(m)) return 'compatibilidad';

    // DEFINICIÓN: "¿qué es MPPT?", "¿para qué sirve un controlador?".
    // Lo primero que Max anuncia en su saludo es que explica términos técnicos,
    // y NINGUNA forma de preguntarlo llegaba aquí: "qué es un inversor" daba la
    // lista de inversores, "qué es MPPT" una búsqueda vacía y "qué es onda
    // pura" la ficha de un producto. El único camino que funcionaba era
    // "qué router tiene puerto WAN", que no es una definición sino un filtro.
    if(/\b(qu[eé] es|qu[eé] son|qu[eé] significa|qu[eé] quiere decir|para qu[eé] sirve|expl[ií]ca(me)?|def[ií]ne(me)?|en qu[eé] consiste)\b/.test(m)
       && detectTechTerms(text).length > 0) return 'tecnico';

    // "¿cuál es el mejor router?" pide una recomendación, no la definición de
    // lo que es un router — que es lo que contestaba al caer en 'tecnico'.
    /* Y "¿cuál es el router más barato?" es la misma pregunta con otro
       criterio: se iba a 'ofertas' —por la regla de \bbarato\b de más
       abajo, que solo miraba que no hubiera verbo de petición— y contestaba
       con cuatro juegos de llantas rebajadas a alguien que pedía un router.
       R.recomendacion ya ordena por precio y ya afina por subcategoría. */
    const _pideSuperlativo = /\b(m[aá]s|mas) (barat\w*|econom\w*|car\w*|costos\w*)\b/.test(m);
    if(/\b(el|la|los|las) mejor(es)?\b/.test(m) && !/\bvs\b|versus|diferencia/.test(m)){
      const _cats = ['camara','camaras','bateria','baterias','cargador','inversor','inversores','router','routers',
                     'switch','antena','alarma','cerradura','panel','paneles','controlador','controladores'];
      if(_cats.some(c => new RegExp('\\b' + c + '\\b').test(normalize(m)))) return 'recomendacion';
    }
    /* "¿Qué es lo más barato que tienes?" sin decir de qué tipo: los extremos
       del catálogo, que es lo que se preguntó. Cuando SÍ dice el tipo
       ("la cámara más barata") no se toca: el índice de subcategoría ya
       contesta con la lista ordenada por precio, que es mejor respuesta. */
    if(_pideSuperlativo && !_detectarSubcategoria(text) && !_detectarCategoriaPedida(m)) return 'recomendacion';

    // AVERÍA: "mi inversor pita", "el router se cae", "error 04".
    // Va después de compatibilidad para no robarle "¿no funciona con...?",
    // y antes de la pregunta técnica: quien tiene el aparato echando humo no
    // está preguntando qué significa una sigla.
    if(esAveria(text)) return 'diagnostico';

    // PREGUNTA TÉCNICA: "qué router tiene X"
    const patronTecnico = /\b(qué|que|cu[aá]les|cuales|quienes|quien).*(tienen|tiene|con|con puerto|con luz|con wifi|con camara|con bateria|con panel|con sensor).+|(router|c[aá]mara|camaras|bater[ií]a|baterias|inversor|inversores|cerradura|alarma|antena|router|switch|panel).+(con|que tenga|que tengan|con puerto).+/i;
    if(patronTecnico.test(m) && !detectProductMentions(text).some(x => cleanForMatch(text).includes(cleanForMatch(x.nombre)))){
      // «quiero la Cerradura Inteligente Biométrica Con Huella y Teclado» es
      // el nombre entero de un producto en stock: sin esta guarda el patrón
      // («cerradura … con …» + término técnico) lo mandaba al glosario.
      // Lo mismo con el sinónimo entero: «cámara con panel solar» y
      // «cerradura con huella digital» nombran un producto concreto (QW8,
      // la cerradura), no piden la definición de «energía solar»/«biométrico».
      const _qSin = cleanForMatch(text);
      const _nombradoPorSinonimo = PRODUCTOS.some(p => {
        const i = _sinInfo(p, _qSin);
        return i && i.n >= 2 && i.cob >= _SIN_COB;
      });
      const techTerms = detectTechTerms(text);
      if(techTerms.length > 0 && !_nombradoPorSinonimo) return 'tecnico';
    }

    // Recomendación por necesidad o muestra de categoría — TIENE PRIORIDAD sobre ofertas
    // Verbos de petición explícita: necesito, busco, quiero, muéstrame, ver, dame, etc.
    const verbosNecesidad = /\b(necesito|busco|quiero|me urge|tengo.*problema|recomi[eé]ndame|sugi[ée]reme|qu[eé] me recomiendan|qu[eé] me aconsejan|para vigilar|para tener|para cargar|para escuchar|para ver|para jugar|para cocinar|para navegar|para conectar|mu[eé]strame|muestrame|muestra|ver|dame|dame.*productos|ens[eé]ñame|ensename|ver lista|quiero ver|buscar|no s[eé] qu[eé]|no se que|qu[eé] me recomiendas|ayuda)\b/;
    // Detectar si menciona una categoría por nombre
    const mencionaCategoria = /\b(ropa|wifi|energ[ií]a|seguridad|carros|motos|hogar|celulares|audio|juegos|gym|u[ú]tiles|computadora|laptop|gaming)\b/i.test(m);
    // Detectar si menciona presupuesto ("tengo $X", "presupuesto de X")
    const mencionaPresupuesto = detectPresupuesto(text) !== null;

    /* «Algo para el carro», «cosas para la casa»: pide que le recomienden, no
       nombra ningún producto. Sin esto caía en lo primero cuyo nombre llevara
       la palabra («Ventilador Para Carro»). */
    if(!_pideDefinicion && /\b(algo|alguna cosa|cosas|un producto|productos|accesorios?)\s+para\s+(el|la|mi|los|las|tu)?\s*(carro|auto|coche|moto|casa|hogar|celular|tel[eé]fono|cocina|negocio|trabajo|gym|gimnasio)\b/.test(m)) return 'recomendacion';

    // Una palabra que el catálogo reparte en varias subcategorías («aceite»,
    // «anticongelante»): se enseña la familia entera, no la primera ficha.
    // Va antes que DETALLE porque «aceite de motor» casaba con UN aceite de
    // moto agotado y era la respuesta entera.
    if(!_pideDefinicion && _familiaDe(text)) return 'familia';

    /* «Cargador de batería», «cargador para batería de carro»: lo que se busca
       es el TIPO (la palabra de delante) y lo de después es lo que se carga o
       dónde va. Sin esto puntuaba más una batería agotada que nombraba las dos
       palabras, y los cargadores en stock no salían. Solo si el tipo es una
       subcategoría con algo a la venta y lo de detrás no trae cifras ni nombra
       un producto concreto. */
    { const _td = _tipoDeX(text); if(_td) return 'tipoDe'; }

    /* EL TIPO A SECAS («routers», «tienen routers», «router barato»): pide la
       lista de disponibles de ese tipo, no la ficha del primero que puntúe.
       Con WIFI activa, «routers» daba la ficha del Archer C50 AGOTADO (su
       nombre trae «Router») con los disponibles detrás como alternativas. */
    {
      const _subTipo = _detectarSubcategoria(text);
      if(_subTipo){
        const _palSub = new Set(cleanForMatch(_subTipo).split(' '));
        const _toks = cleanForMatch(text).split(' ').filter(w => w && !_RELLENO_TIPO.has(w));
        const _esTipo = w => _palSub.has(w) || _palSub.has(w + 's') || _palSub.has(w + 'es')
          || [..._palSub].some(s => s === w + 's' || s === w + 'es' || w === s.replace(/es$/, '') || w === s.replace(/s$/, ''));
        // Con verbo de necesidad («quiero un router») manda recomendación, como siempre.
        if(_toks.length && !/\b(quiero|necesito|busco|recomiend\w*)\b/.test(cleanForMatch(text))
           && _toks.every(w => _esTipo(w) || /^(barat\w*|econom\w*|disponibles?|hay|tienen|tienes)$/.test(w)))
          return 'busqueda';
      }
    }

    // ─── DETALLE: si el usuario menciona un producto específico por nombre,
    //priorizar DETALLE sobre recomendación (ej: "quiero el router Tenda", "dame el cargador Ntrc")
    const mentionsDetalle = detectProductMentions(text);
    if(mentionsDetalle.length >= 1){
      // Si hay un verbo de petición Y un producto específico detectado, ir a detalle
      if(verbosNecesidad.test(m) || /\b(quiero (el|la|los|las|un|una)|dame (el|la|los|las|un|una)|ver (el|la|los|las|un|una)|deseo (el|la|los|las|un|una)|necesito (el|la|los|las|un|una))\b/.test(m)){
        return 'detalle';
      }
      // Preguntar el precio de un producto concreto es pedir su ficha: ahí
      // está el precio, el stock y el botón de pedir. Devolvía una búsqueda.
      if(/\bcu[aá]nto (vale|cuesta|sale|es|est[aá])\b|\bqu[eé] precio\b|\bprecio de\b/.test(m)) return 'detalle';
    }

    // "muéstrame el catálogo" / "qué productos tienen" es pedir el índice
    // entero, no una recomendación. Va ANTES porque "muéstrame" y "qué...tienen"
    // son verbos de necesidad y se lo llevaban a una lista arbitraria.
    if(/\b(cat[aá]logo|catalogo)\b/.test(m) || /qu[eé] (productos|cosas|art[ií]culos)\s+(tienen|venden|hay)/.test(m)) return 'categorias';

    /* Lo que no se vende se dice ANTES de enseñar la categoría. Este control
       ya existía más abajo, pero cualquier verbo de petición saltaba por
       encima: «¿tienen paneles solares?» contestaba que no, y «quiero un
       panel solar» —la forma normal de pedirlo— devolvía la categoría
       ENERGIA con unos conectores MC4 y un probador de baterías, que es
       justo el cliente yéndose creyendo que sí. noVendemosPara se calla si
       el catálogo tiene con stock algo que encaje, así que esto no puede
       negar nada que de verdad esté. */
    if(noVendemosPara(text)) return 'noVendemos';
    if(verbosNecesidad.test(m) || mencionaPresupuesto || (mencionaCategoria && /\b(mu[eé]strame|muestrame|muestra|ver|dame|buscar|quiero|tienes|hay)\b/i.test(m))) return 'recomendacion';

    // Ofertas (solo si NO hay verbo de necesidad)
    // Con \b al final, "descuentos" y "rebajas" en plural no casaban.
    if(/\b(oferta|ofertas|descuento|rebaja|promoci[oó]n|rebajad)\w*/.test(m)) return 'ofertas';
    // «router barato» pide routers baratos, no las ofertas de toda la tienda.
    if(/\bbarato\b/.test(m) && !verbosNecesidad.test(m) && !_pideSuperlativo
       && !_detectarSubcategoria(text)) return 'ofertas';

    // Stock — pero "¿está agotado el inversor Must?" pregunta por UN producto,
    // no por el inventario entero: la ficha ya dice si queda o no. Contestaba
    // con el conteo global del catálogo, que no responde nada.
    const _esPregStock = /\b(stock|disponible|disponibilidad|agotad\w*|queda[n]?)\b/.test(m);
    if(_esPregStock && detectProductMentions(text).length === 1) return 'detalle';
    /* detectProductMentions pide dos palabras del nombre y hay productos que
       se nombran con una sola («el compresor») o solo por su modelo («el hap
       ac3»): esas preguntas contestaban con el conteo global del catálogo,
       que no responde nada. Si en las 132 fichas hay UNA que puntúe, no hay
       ambigüedad que resolver — no es una elección entre candidatos, es el
       único candidato. */
    if(_esPregStock){
      /* Con findProducts y no con «todo lo que puntúe»: al entrar el hAP ax³
         —cuya ficha habla de la serie hAP— «hay stock del hap ac3» tenía dos
         candidatos y volvía al conteo global. findProducts ya descarta el de
         otro modelo y el que puntúa a menos de un tercio del primero. */
      const _unico = findProducts(text, 2, { includeAgotados: true }).map(p => ({p}));
      /* Y tiene que estar NOMBRADO: que puntúe una sola ficha no basta,
         porque "¿cuántos productos tienen agotados" —que pregunta por el
         inventario entero— rozaba una palabra de la descripción de un
         exhibidor y se quedaba sola. La palabra tiene que salir en el
         NOMBRE, que es lo que significa nombrar un producto. */
      const _nombrado = p => {
        const _nom = cleanForMatch(p.nombre);
        return cleanForMatch(text).split(' ')
          .filter(w => w.length >= 4 || (w.length >= 2 && /[a-z]/.test(w) && /\d/.test(w)))
          .some(w => new RegExp('(^|[^a-z0-9])' + w + '($|[^a-z0-9])').test(_nom));
      };
      if(_unico.length === 1 && _nombrado(_unico[0].p)) return 'detalle';
      /* Dos con el mismo nombre («el compresor»: el de Aire, agotado, y el
         Portátil ST-221, con stock) tampoco son una pregunta por el
         inventario: se contesta el stock de cada uno. Antes, al haber dos,
         salía el conteo global del catálogo. */
      if(_unico.length > 1){
        const _todos = findProducts(text, 4, { includeAgotados: true });
        /* Antes exigía que TODOS los candidatos estuvieran nombrados; si un
           cuarto producto colado por un sinónimo no lo estaba, no entraba a
           stockDe y caía al conteo global. Se contesta el stock de los
           nombrados (los dos DOT-4, los dos compresores). */
        const _nombrados = _todos.filter(_nombrado);
        if(_nombrados.length > 1){ _context.stockDe = _nombrados; return 'stockDe'; }
      }
    }
    // Va ANTES de categorías: "qué hay disponible" contiene "qué hay" y se lo
    // llevaba el índice de categorías, que no dice cuántos quedan.
    // "disponibles" en plural no casaba con \bdisponible\b, y "cuántos
    // productos tienen disponibles" —que pregunta por el inventario— se iba
    // a la búsqueda difusa y contestaba con unos shorts.
    if(/\b(stock|disponibilidad|agotad\w*|existencias?)\b/.test(m)
       || /qu[eé] (hay|tienen|queda[n]?) disponible/.test(m)
       || /cu[aá]nto[s]? (productos|cosas|art[ií]culos|cat[aá]logo)/.test(m)) return 'stock';

    // Categorías
    if(/\b(categor[ií]a|categor[ií]as|secci[oó]n|secciones|qu[eé] tienen|qu[eé] venden|qu[eé] hay|cat[aá]logo)\b/.test(m)) return 'categorias';

    if(/\b(stock|disponible|disponibilidad|tienen.*existencia|hay.*stock|agotado|cu[aá]les hay|que hay disponible|que tienen disponible)\b/.test(m)) return 'stock';
    if(/\b(usado|usados|segunda mano|reacondicionado)\b/.test(m)) return 'usados';

    // Patrones de petición de DETALLE explícito
    const patronDetalle = /\b(h[aá]blame (de|del|de la|de los|de las)|dime (de|del|de la|de los|de las)|inf[oó]rmate (de|del|de la)|inf[oó]rmame (de|del|de la)|informaci[oó]n (de|del|de la)|info (de|del|de la)|ficha (de|del|de la)|ficha t[eé]cnica (de|del|de la)|quiero saber (de|del|de la|sobre)|mu[eé]strame|mu[eé]stra|qu[eé] tal (el|la|los|las)|me dices (del|de la|de los|de las|de)|detalles (de|del|de la|de los|de las)|sobre (el|la|los|las)|cu[eé]ntame (de|del|de la|sobre)|quiero (el|la|los|las|un|una)|dame (el|la|los|las|un|una)|ver (el|la|los|las|un|una)|deseo (el|la|los|las|un|una)|necesito (el|la|los|las|un|una))\b/;
    const pideDetalle = patronDetalle.test(m);
    const mentions = detectProductMentions(text);
    if(pideDetalle && mentions.length === 1) return 'detalle';
    if(pideDetalle){
      const q1 = cleanForMatch(text);
      const arr = PRODUCTOS.map(p => ({p, s: scoreProduct(p, q1)})).sort((a,b)=>b.s-a.s);
      if(arr[0] && arr[0].s >= 25 && (!arr[1] || arr[0].s >= arr[1].s * 1.15)) return 'detalle';
    }
    if(mentions.length === 1) return 'detalle';
    // Si hay múltiples menciones y el usuario pide detalle explícito, ir a detalle
    // (R.detalle listará las opciones y preguntará cuál)
    if(mentions.length >= 2 && pideDetalle) return 'detalle';
    if(mentions.length >= 2) return 'busqueda';

    // Lo que no se vende se dice, en vez de enseñar lo más parecido como si
    // fuera eso. Va después de las definiciones —"¿qué es un panel solar?"
    // sigue siendo una explicación— y antes de la búsqueda difusa.
    if(!_pideDefinicion && noVendemosPara(text)) return 'noVendemos';

    // Va ANTES del scoring difuso: "módem de etecsa" o "señal de nauta" son
    // preguntas muy concretas que la búsqueda por parecido contestaba con
    // cualquier producto que compartiera una palabra.
    if(!_pideDefinicion && /nauta hogar|nautahogar|adsl|rj11|etecsa|m[oó]dem.de.etecsa|m[oó]dem.router|l[ií]nea.telef[oó]nica|m[oó]dem.para.nauta|ampliar.se[ñn]al|mejorar.se[ñn]al|se[ñn]al.de.nauta|router.para.nauta|repetidor.para.nauta|equipo.de.etecsa|instalaci[oó]n.de.nauta/i.test(text)) {
      return 'nautaHogar';
    }

    const q = _expandirConsulta(cleanForMatch(text));
    const scored = PRODUCTOS
      .map(p => ({p, s: scoreProduct(p, q)}))
      .filter(x => x.s > 0 && _matchFuerte(x.p, q))
      .sort((a,b) => b.s - a.s);
    /* Que comparta una palabra suelta con la DESCRIPCIÓN no es relacionado:
       «el wifi está lento» sacaba un timbre y «recargas de nauta» un
       inflador (recargable). Sin ninguna palabra en el nombre, la
       subcategoría o la ficha, no se recomienda nada. */
    if(scored.length === 0){
      // Último recurso: una palabra de cortesía en una frase que no pide nada.
      if(/\b(hola|buenas|saludos|hey|que bol[aá]|asere|compay|dime|buenos d[ií]as|buenas tardes|buenas noches|qu[eé] tal|que tal|buen d[ií]a|buen dia|hola max|holi)\b/i.test(m)) return 'saludo';
      if(/\b(chao|adios|nos vemos|hasta luego|bye|hasta ma[ñn]ana|cu[ií]date)\b/.test(m)) return 'despedida';
      if(/\b(gracias|thx|mil gracias|muchas gracias|te agradezco)\b/.test(m)) return 'gracias';
      return 'fallback';
    }
    const top = scored[0];
    const second = scored[1];
    if(top.s >= 50 && (!second || top.s >= second.s * 1.5)){
      /* Que SOLO case «carro» con «Ventilador Para Carro» no es nombrar ese
         ventilador: es decir para qué lo quiere. «Algo para el carro» daba su
         ficha (agotada) como si fuera lo que pidió. */
      if(_soloPalabraDeUso(q, top.p)) return 'busqueda';
      return 'detalle';
    }
    return 'busqueda';
  }

  // ════════════════════════════════════════════════════════════
  //  GENERADORES DE RESPUESTA
  // ════════════════════════════════════════════════════════════
  const R = {};

  /* El saludo era un mensaje con nueve funciones listadas: había que bajar
     para encontrar qué tocar. Ahora una línea, y debajo cuatro botones
     grandes, la Tarjeta TiendaMax (si la campaña está encendida) y las
     rebajas del día (_pintarBienvenida). Lo de siempre sigue en /ayuda. */
  R.saludo = (text) => {
    /* Al abrir el chat (aún sin mensajes) va la bienvenida de siempre. Un
       «hola» ESCRITO dentro de la conversación ya no repite el panel entero:
       una línea corta, con la hora y su propia variante, y los botones. */
    if(!_context.conversationStep){
      return {
        response: `Hola 👋 Soy <strong>Max</strong>. Dime qué buscas o toca una opción:`,
        bienvenida: true,
        quickReplies: ['💬 WhatsApp','💝 Ver mi lista','📦 Categorías']
      };
    }
    const tipo = _charlaTipo(text) || 'saludo';
    const h = _horaSaludo(text);
    const hl = h.charAt(0).toLowerCase() + h.slice(1);
    const SOLO = [
      `¡${h}! 😊 Aquí estoy. ¿En qué te puedo ayudar hoy?`,
      `¡${h}! ¿Qué se te ofrece? Dime qué buscas o toca una opción.`,
      `¡Epa, ${hl}! 👋 Cuéntame, ¿qué necesitas?`,
      `${h} 🙌 Soy Max, para lo que necesites del catálogo. ¿Por dónde empezamos?`,
    ];
    const COMO = [
      `¡Muy bien, gracias por preguntar! 😊 Soy Max, el asistente de la tienda, y estoy aquí para lo que necesites. ¿En qué te puedo ayudar hoy?`,
      `Todo bien por aquí, gracias 🙌 ¿Y tú? Cuéntame qué andas buscando y lo vemos juntos.`,
      `¡De lo mejor! 😄 Listo para ayudarte. ¿Qué necesitas hoy?`,
      `Aquí, al pie del cañón 💪 ¿En qué te puedo ayudar hoy?`,
    ];
    const i = _variante(tipo === 'saludo' ? 'saludo' : 'como', 4);
    const txt = tipo === 'saludo' ? SOLO[i] : (tipo === 'saludoComo' ? `¡${h}! ` + COMO[i] : COMO[i]);
    return { response: txt, quickReplies: _botonesInicio() };
  };

  /* ── La Tarjeta TiendaMax, explicada ──
     Mismas reglas que cobra el panel (js/tarjeta-cliente.js); un test cruza
     los tramos. Solo con la campaña encendida: anunciar una promoción que
     ya no existe es prometer un descuento que nadie va a dar. */
  const _TARJETA = { TRAMOS: [[45, 1000], [25, 500]], USOS: 3, EXTRA_MAX: 2, DIAS: 90 };
  // Cantidades que YA están en MN (fmtMN convierte desde USD): miles con punto.
  const _mnFijo = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' MN';
  function _campanaTarjeta(){
    try { const c = JSON.parse(localStorage.getItem('tm_tarjeta_campana') || 'null'); return !(c && c.on === false); }
    catch(e){ return true; }
  }
  const _ICO = {
    regalo: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg>',
    tarjeta: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/></svg>',
    etiqueta: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.41l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
    amigos: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    qr: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/></svg>',
    rayo: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
    calc: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8"/><path d="M16 14v4"/><path d="M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M8 18h.01M12 18h.01"/></svg>',
    llave: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    wifi: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.86a10 10 0 0 1 14 0"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/></svg>',
  };
  R.tarjeta = () => {
    if(!_campanaTarjeta()) return {
      response: 'Ahora mismo no tengo una promoción de tarjeta activa. Si ya tienes tu Tarjeta TiendaMax, vale hasta la fecha que dice: dinos tu código al pagar.',
      quickReplies: ['💳 Ver mi tarjeta','💬 WhatsApp']
    };
    const T = _TARJETA.TRAMOS, bajo = T[T.length - 1], alto = T[0];
    const paso = (cls, ico, tit, txt) => `<div class="tmb-paso"><div class="tmb-pi ${cls}">${ico}</div><div><b>${tit}</b><p>${txt}</p></div></div>`;
    const html = `<div class="tmb-regalo-det">`
      + `<div class="tmb-rg-cab"><div class="tmb-rg-ico">${_ICO.regalo}</div><div><b>Tarjeta TiendaMax</b><small>Gratis · sin registrarte · con tu WhatsApp</small></div></div>`
      + paso('n', _ICO.tarjeta, '1. Te llega con tu primera compra en Vedado o al instalar', 'Al recibir tu pedido en Vedado te la mandamos por WhatsApp, con su código (TM + 6 caracteres) y su QR. También nace si instalas TiendaMax y activas las notificaciones.')
      + paso('t', _ICO.etiqueta, `2. Descuento en tus próximas ${_TARJETA.USOS} compras en Vedado`,
          `<span class="tmb-tr"><span>Compra de menos de $${bajo[0]}</span><i>no se usa</i><span>Desde $${bajo[0]}</span><i class="d">−${_mnFijo(bajo[1])}</i><span>Desde $${alto[0]}</span><i class="d">−${_mnFijo(alto[1])}</i></span>`)
      + paso('v', _ICO.amigos, '3. Recomienda y gana más', `Comparte tu enlace. Tu amigo estrena su descuento en su primera compra en Vedado desde $${bajo[0]}, y tú sumas uno más (hasta ${_TARJETA.EXTRA_MAX}).`)
      + paso('s', _ICO.qr, 'Al pagar', `Dinos tu código o enseña el QR. Vale ${_TARJETA.DIAS} días desde que te llega.`)
      + `</div>`;
    return { response: html, quickReplies: ['💳 Ver mi tarjeta','💬 WhatsApp'] };
  };

  R.despedida = () => {
    const V = [
      '¡Chao! 🙌 Vuelve cuando quieras. Si necesitas ayuda con un pedido, el equipo te atiende por WhatsApp de 10:00 am a 6:00 pm.',
      '¡Hasta luego! 👋 Aquí estaré cuando me necesites. Que te vaya muy bien.',
      'Dale, que estés bien 🙌 Cuando quieras ver algo más, me escribes. Y por WhatsApp te atienden de 10:00 am a 6:00 pm.',
      '¡Nos vemos! 😊 Gracias por pasar por TiendaMax.',
    ];
    return { response: V[_variante('despedida', V.length)], quickReplies: ['💬 WhatsApp'] };
  };

  R.gracias = () => {
    const V = [
      '¡De nada! 🙌 Para eso estoy. Si necesitas algo más, aquí sigo. ¿Quieres que te muestre algo más del catálogo?',
      '¡Con gusto! 😊 Cualquier otra cosa que quieras ver, me dices.',
      'Un placer ayudarte 🤝 Si te queda alguna duda o quieres ver algo más, aquí estoy.',
      '¡Para eso estamos! Que te sirva mucho. ¿Te enseño algo más?',
    ];
    return {
      response: V[_variante('gracias', V.length)],
      quickReplies: ['🔥 Rebajas','📦 Categorías','💬 WhatsApp'],
      siDigoSi: () => R.categorias()
    };
  };

  // Un cumplido o una risa: se agradece y se deja la puerta abierta.
  R.cumplido = () => {
    const V = [
      '¡Me alegra! 😊 ¿Algo más en lo que te pueda ayudar?',
      '¡Qué bien! 🙌 Aquí sigo por si quieres ver otra cosa.',
      '😄 ¡Gracias! Si se te ocurre algo más del catálogo, dime.',
      'Perfecto 👍 Cuando quieras seguimos: dime qué necesitas.',
    ];
    return { response: V[_variante('cumplido', V.length)], quickReplies: _botonesInicio() };
  };

  // «No sé qué comprar», «estoy viendo»: sin prisa, y una pregunta fácil.
  R.noSe = () => {
    const V = [
      '¡Tranquilo, sin prisa! 😊 Si me cuentas para qué lo quieres (los apagones, internet, vigilar la casa, el carro…) te digo qué te conviene. O mira por aquí:',
      'Sin problema, mira con calma 👀 Dime qué problema quieres resolver y yo te busco lo que sirve, no una lista interminable.',
      'Normal, a veces no se sabe por dónde empezar 🙂 Cuéntame qué necesitas en casa y te oriento. Aquí abajo van algunas ideas:',
    ];
    return { response: V[_variante('nose', V.length)], quickReplies: _botonesInicio().concat(['💬 WhatsApp']).slice(0, 4) };
  };

  // Una grosería: calma, sin devolverla, y la salida que sirve.
  R.groseria = () => {
    const V = [
      'Entiendo que algo no salió como esperabas, y siento la molestia. 🙏 Quiero ayudarte: dime qué necesitas y lo busco. Si prefieres hablar con una persona, el equipo atiende por WhatsApp de 10:00 am a 6:00 pm.',
      'Perdona si no te estoy siendo útil. Dime con calma qué buscas y lo intento de nuevo; o escríbele al equipo por WhatsApp (de 10:00 am a 6:00 pm), que ellos te resuelven.',
      'Lamento que te hayas molestado. Estoy aquí para ayudarte: cuéntame qué necesitas, o si lo prefieres te paso con una persona por WhatsApp.',
    ];
    return { response: V[_variante('groseria', V.length)], quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Rebajas'] };
  };

  R.subBoton = (text) => {
    const sub = _subDeBoton(text);
    const lista = PRODUCTOS.filter(p => p.subcategoria === sub && p.stock > 0).sort((a,b) => a.precio - b.precio);
    if(!lista.length) return R.fallback(text);
    const ver = lista.length <= 4 ? lista : lista.slice(0, 3), resto = lista.length <= 4 ? [] : lista.slice(3);
    return {
      response: `📂 <strong>${escapeHtml(sub)}</strong> — tengo <em>${lista.length} disponible${lista.length > 1 ? 's' : ''}</em>, de más barato a más caro. Toca cualquiera para ver la ficha completa:`,
      products: ver,
      verMas: resto.length ? { lista: resto } : null,
      quickReplies: (resto.length ? [_VER_MAS] : []).concat(lista.length >= 2 ? ['🆚 Comparar dos de estos'] : [], ['💬 WhatsApp','📦 Otras categorías']).slice(0, 4)
    };
  };

  // «Ver más»: los siguientes de la última lista, de 3 en 3.
  R.verMas = () => {
    const v = _context.verMas;
    if(!v || !v.lista || !v.lista.length){
      return { response: '¿Más de qué? Dime qué buscas (un router, una cámara, algo para los apagones…) y te lo enseño.', quickReplies: _botonesInicio() };
    }
    const ver = v.lista.slice(0, 3), resto = v.lista.slice(3);
    return {
      response: 'Aquí van más opciones:',
      products: ver,
      quickReplies: (resto.length ? [_VER_MAS] : []).concat(['💬 WhatsApp','📦 Categorías']).slice(0, 4),
      verMas: resto.length ? { lista: resto } : null
    };
  };

  /* Pedir y pagar es UNA sola explicación: «¿cómo pago?», «¿cómo hago el
     pedido?» y «¿cómo compro y pago?» preguntan lo mismo con otras palabras.
     Antes la primera solo explicaba los pagos y la segunda solo el pedido. */
  function _pedirYPagar(){
    return {
      response: `🛒 <strong>Así se pide y se paga en TiendaMax</strong>\n\n1️⃣ Elige tu producto en el catálogo (o dime qué buscas y te lo enseño).\n2️⃣ Toca <code>Pedir</code>: se abre WhatsApp con tu pedido ya armado.\n3️⃣ Coordinamos la entrega contigo por WhatsApp.\n4️⃣ <strong>Pagas al recibir</strong>, en efectivo: <strong>USD</strong> o <strong>MN</strong> a la tasa del día. Por ahora no aceptamos Zelle ni transferencias.\n\n<em>Lo revisas y lo pruebas con el mensajero antes de pagar.</em>`,
      quickReplies: ['🔥 Ver ofertas','📦 Categorías','💳 Métodos de pago','🚚 Envíos','💬 WhatsApp'],
      siDigoSi: () => R.categorias()
    };
  }
  R.comprar = () => _pedirYPagar();

  /* Al por mayor depende del producto (ver el trigger en detectIntent): sin
     descuento fijo ni cantidad mínima. El MC4 es el ejemplo que pone el dueño:
     baja de precio a partir de 10 unidades (1–9 $2,00; 10–49 $1,75; 50+ $1,50). */
  R.porMayor = (text) => {
    // «precio mayorista manillas»: si nombra el producto, sus tramos
    // reales, no el ejemplo genérico del MC4.
    const mentions = text ? detectProductMentions(text).filter(p => p.stock > 0) : [];
    let prods = mentions;
    if(!prods.length && text){
      const _gen = new Set(['precio','mayorista','mayor','cantidad','descuento','para','moto','motos']);
      const _toks = cleanForMatch(text).split(' ').filter(w => w.length > 3 && !_gen.has(w))
        .map(w => w.replace(/es$/, '').replace(/s$/, ''));
      prods = PRODUCTOS.filter(p => p.stock > 0 && _toks.some(w =>
        cleanForMatch(p.nombre).split(' ').some(nw => nw === w || nw === w + 's' || nw === w + 'es')));
    }
    const conTramo = prods.filter(p => p._orig && Array.isArray(p._orig.preciosCantidad)
      && p._orig.preciosCantidad.length > 1).sort((a, b) => a.precio - b.precio).slice(0, 4);
    if(conTramo.length){
      let body = `🛒 <strong>Precio por cantidad</strong> de lo que pediste:\n\n`;
      conTramo.forEach(p => {
        body += `• <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong> — ` +
          p._orig.preciosCantidad.map(tr => `desde ${tr.desde} u: ${fmtP(p, Number(tr.precio))}`).join(' · ') +
          ` · <em>${stockText(p)}</em>\n`;
      });
      body += `\nDime cuántos quieres y te doy el total exacto.`;
      return { response: body, products: conTramo, quickReplies: ['💬 WhatsApp','📦 Categorías'] };
    }
    return {
      response: `🛒 Al por mayor depende del producto: algunos tienen precio por cantidad en su ficha — por ejemplo, el conector MC4 baja de precio a partir de 10 unidades. Mira la ficha del producto que te interesa, o dime cuál es y cuántos quieres y te digo si tiene precio por cantidad.`,
      quickReplies: ['📦 Categorías','💬 WhatsApp']
    };
  };

  /* Las zonas de mensajería las pone el dueño en ⚙️ Configuración → 🚚
     Mensajería y llegan en config.json (tmEnviosCfg, en el bundle de la
     tienda). Max contesta con ESAS zonas, su precio y su tiempo: así nunca
     dice una cobertura distinta de la de la ficha. Siempre se paga al recibir. */
  function _enviosCfg(){
    try { if (typeof tmEnviosCfg === 'function') return tmEnviosCfg(); } catch(e) {}
    return { zonas: [{ nombre: 'La Habana', precio: '', tiempo: '' }],
             resto: 'Al resto del país lo coordinamos por WhatsApp (encomienda o transportista).' };
  }
  function _zonaTxt(z){ return '<strong>' + escapeHtml(z.nombre) + '</strong>' + [z.precio, z.tiempo].filter(Boolean).map(v => ' · ' + escapeHtml(v)).join(''); }
  function _zonasLista(c){ return c.zonas.map(z => '• ' + _zonaTxt(z)).join('\n'); }
  function _zonasNombres(c){
    const n = c.zonas.map(z => escapeHtml(z.nombre));
    return n.length === 1 ? n[0] : n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
  }
  // ¿El mensaje nombra una zona con mensajería? Por su nombre, o —si una zona
  // es La Habana— por un municipio de La Habana.
  function _zonaDe(t, c){
    for (const z of c.zonas) {
      const n = cleanForMatch(z.nombre);
      if (n && (t.includes(n) || t.includes(n.replace(/\s+/g, '')))) return z;
    }
    const hab = c.zonas.find(z => /habana/.test(cleanForMatch(z.nombre)));
    if (hab) {
      for (const mun of ENVIOS_HABANA) {
        const mc = cleanForMatch(mun.municipio);
        if (t.includes(mc) || t.includes(mc.replace(/\s+/g, ''))) return Object.assign({}, hab, { municipio: mun.municipio, nota: mun.nota });
      }
    }
    return null;
  }

  R.envios = (text) => {
    const m = text.toLowerCase();
    const t = cleanForMatch(text);
    const c = _enviosCfg();
    const pago = 'Pagas <strong>al recibir el producto</strong>, en USD o en MN.';

    const zona = _zonaDe(t, c);
    if (zona) {
      const donde = zona.municipio ? `${escapeHtml(zona.municipio)} (${escapeHtml(zona.nombre)})` : escapeHtml(zona.nombre);
      return {
        response: `🚚 <strong>Envío a ${donde}</strong>\n\n✅ <strong>Tenemos mensajería ahí</strong>.\n${zona.precio ? `• <em>Precio del envío:</em> ${escapeHtml(zona.precio)}\n` : ''}${zona.tiempo ? `• <em>Tiempo:</em> ${escapeHtml(zona.tiempo)}\n` : ''}${zona.nota ? `• <em>Nota:</em> ${escapeHtml(zona.nota)}\n` : ''}\n⚠️ <em>Escríbenos por WhatsApp para coordinar la dirección exacta y el horario.</em>\n\n${pago}`,
        quickReplies: ['💬 Coordinar por WhatsApp','📦 Ver productos','🚚 Ver otra zona']
      };
    }

    // Una provincia (o «la Habana» a secas) sin mensajería.
    const prov = ENVIOS_VIA_WHATSAPP.find(p => t.includes(cleanForMatch(p.provincia)));
    const esHabana = /\b(habana|havana)\b/.test(m);
    if (prov || esHabana) {
      const nombre = prov ? prov.provincia : 'La Habana';
      return {
        response: `🚚 <strong>Envío a ${escapeHtml(nombre)}</strong>\n\n⚠️ <strong>Ahora mismo nuestra mensajería es solo en ${_zonasNombres(c)}.</strong> A ${escapeHtml(nombre)} no llega directamente.\n\n${escapeHtml(c.resto)}\n\nEscríbenos por WhatsApp y armamos la entrega según tu caso.`,
        quickReplies: ['💬 Coordinar por WhatsApp','📦 Ver productos','🚚 Ver zonas con mensajería']
      };
    }

    /* Preguntó por el TIEMPO: se dice el de cada zona si el dueño lo puso, y
       si no, que se coordina — inventarse un «24-48 h» es prometer algo que el
       cliente viene a cobrar. */
    let body = '';
    if (/\b(cu[aá]nto (tiempo )?(tarda|demora|se demora)|en cu[aá]nto (tiempo|llega)|cu[aá]ndo (me )?(llega|lo tengo|lo recibo)|tiempo de entrega|d[ií]as? (tarda|demora)|se demora|tarda|demora)\b/.test(m)
        && !c.zonas.some(z => z.tiempo)) {
      body += `⏱️ <strong>El tiempo de entrega se coordina por WhatsApp</strong>: depende de tu municipio y del mensajero, así que no te doy un plazo de antemano para no prometerte algo que no se cumpla.\n\n`;
    }
    body += `🚚 <strong>Cobertura de Mensajería TiendaMax</strong>\n\nAhora mismo la mensajería es <strong>solo en ${_zonasNombres(c)}</strong>:\n${_zonasLista(c)}\n\n${pago}\n\n📦 <strong>Resto del país:</strong> ${escapeHtml(c.resto)}\n\nDime tu municipio o provincia y te confirmo.`;
    return {
      response: body,
      quickReplies: ['🚚 Soy de La Habana','🚚 Soy de otra provincia','💬 Coordinar por WhatsApp']
    };
  };

  R.pago = (text) => {
    const m = text.toLowerCase();

    if(/\bcripto|crypto|usdt|btc|bitcoin|ethereum\b/.test(m)){
      return {
        response: `🪙 <strong>Pago en criptomonedas</strong>\n\nActualmente en desarrollo. Próximamente aceptaremos USDT (Tether), BTC (Bitcoin) y ETH (Ethereum).\n\nPara enterarte cuando se active, escríbenos por WhatsApp.`,
        quickReplies: ['💬 WhatsApp','💵 Ver otros métodos','📦 Ver productos']
      };
    }

    /* Política real del dueño: se paga AL RECIBIR, en efectivo, USD o MN. Zelle,
       transferencias, EnZona y Transfermóvil no se aceptan por ahora. Lo que
       no esté declarado aquí no se inventa: se consulta por WhatsApp. */
    const _soloEfectivo = `Pagas <strong>al recibir el producto, en efectivo</strong>: <strong>USD</strong> o <strong>MN</strong> a la tasa del día.`;
    const _otraForma = `Si necesitas otra forma de pago, consúltalo por WhatsApp.`;
    if(/\bzelle|familiares en usa|desde el extranjero|pago desde usa\b/.test(m)){
      return {
        response: `💸 <strong>Zelle: por ahora no lo aceptamos.</strong>\n\n${_soloEfectivo}\n\n${_otraForma}`,
        quickReplies: ['💬 WhatsApp','💵 Ver métodos aceptados','📦 Ver productos']
      };
    }

    if(/\benzona|aisml|transfermovil\b/.test(m)){
      return {
        response: `🚫 <strong>No trabajamos con EnZona ni Transfermóvil.</strong>\n\n${_soloEfectivo}\n\n${_otraForma}`,
        quickReplies: ['💬 WhatsApp','💵 Ver métodos aceptados','📦 Ver productos']
      };
    }

    // «¿Aceptan transferencia?» es una pregunta de sí o no: la respuesta va
    // primero y es no. Banco o no banco, el pago es en efectivo al recibir.
    if(/transferencia|transferir|bancari|\bbpa\b|banmet|bandec|bicsa|\bbanco\b/.test(m)){
      return {
        response: `🏦 <strong>No, por ahora no aceptamos transferencias</strong> (ni bancarias ni de otro tipo).\n\n${_soloEfectivo}\n\n${_otraForma}`,
        quickReplies: ['💬 WhatsApp','💵 Ver métodos aceptados','📦 Ver productos']
      };
    }

    if(/\bmn|peso cubano|pesos? nacionales?\b/.test(m)){
    const _pideTasa = /\btasa\b|a c[oó]mo est[aá]|cu[aá]nto (est[aá]|vale|cuesta)|a cu[aá]nto/.test(m);
       return {
        response: `💵 <strong>Pago en MN (pesos cubanos)</strong>\n\nAceptamos pago en efectivo MN al recibir el producto.\n\nEl precio en MN que ves en el catálogo ya está calculado con la <strong>tasa de cambio del día</strong> (la de elTOQUE más el margen de la tienda${_pideTasa && TASA_MN > 0 ? `: hoy <code>1 USD = ${TASA_MN} MN</code>` : '; escribe «tasa del dólar» y te la detallo'}).\n\nEse es el monto exacto que pagarás contra entrega. No hay que sumar nada más.\n\n<em>El precio que ves es el precio que pagas.</em>`,
        quickReplies: ['💵 Ver otros métodos','💬 WhatsApp','📦 Ver productos']
      };
    }

    // «¿Cómo pago?» a secas pregunta por el proceso entero, no solo por los métodos.
    if(/\bc[oó]mo\b[^.?]{0,25}\b(pago|pagar|paga|compro|comprar|pido|pedir|pedido)\b/.test(m)) return _pedirYPagar();

    // Se arma desde METODOS_PAGO, no a mano: escribir la lista aquí es cómo se
    // llega a que el dato diga una cosa y el mensaje otra.
    const _si = METODOS_PAGO.filter(x => x.disponible);
    const _no = METODOS_PAGO.filter(x => !x.disponible && !/pr[oó]ximamente/i.test(x.nota || ''));
    let body = `💳 <strong>Métodos de pago en TiendaMax</strong>\n\nAceptamos únicamente:\n\n`;
    const _det = x => (typeof x.detalle === 'function' ? x.detalle() : x.detalle);
    _si.forEach(x => { body += `✅ <strong>${x.metodo}</strong>\n   ${_det(x)}\n`; });
    if(_no.length){
      body += `\n🚫 <strong>No aceptamos:</strong>\n`;
      _no.forEach(x => { body += `   • ${x.metodo}\n`; });
    }
    body += `\nSiempre se paga <strong>al recibir</strong>. Si necesitas otra forma de pago, consúltalo por WhatsApp.`;

    return {
      response: body,
      quickReplies: ['💵 Pago en MN','💬 WhatsApp','🚚 Envíos']
    };
  };

  R.garantia = (text) => {
    const mentions = detectProductMentions(text);
    const POLICY = `\n\n<strong>⚠️ Importante:</strong> La garantía <strong>NO es universal</strong>.\n• ✅ Cubre <strong>defectos técnicos o de fábrica</strong> exclusivamente.\n• ❌ No cubre: mal uso, golpes, quemaduras por variaciones de voltaje, instalaciones incorrectas.`;

    // Producto identificado con garantía en su ficha
    if(mentions.length >= 1){
      const conGar = mentions.filter(x => String(x.garantia || '').trim());
      if(conGar.length === 1){
        const p = conGar[0];
        return {
          response: `🛡️ <strong>${escapeHtml(p.nombre)}</strong> tiene <strong>${escapeHtml(String(p.garantia).trim())}</strong>.${POLICY}\n\nSi presenta un defecto de fábrica, escríbenos por WhatsApp dentro de las primeras 24 horas con fotos o video del problema.`,
          products: [p],
          quickReplies: ['💬 Contactar Soporte','📦 Ver más productos']
        };
      }
      if(conGar.length > 1){
        let body = `🛡️ Tengo ${conGar.length} modelos con garantía:${POLICY}\n\n`;
        conGar.slice(0,4).forEach(x => {
          body += `• <strong>${escapeHtml(x.nombre)}</strong> — ${escapeHtml(String(x.garantia).trim())}\n`;
        });
        return { response: body, products: conGar.slice(0,4), quickReplies: ['💬 Contactar Soporte','📦 Ver más productos'] };
      }
      // Mención sin garantía anotada
      const nom = mentions.length === 1 ? escapeHtml(mentions[0].nombre) : 'ese producto';
      return {
        response: `🛡️ La ficha de <strong>${nom}</strong> no declara garantía. La garantía aplica <strong>solo a los productos que la indican</strong> en su ficha, así que no puedo prometerte una que no está escrita.${POLICY}\n\nSi tienes dudas de este producto, escríbenos por WhatsApp.`,
        products: mentions.slice(0,3),
        quickReplies: ['💬 Contactar Soporte','📦 Ver más productos']
      };
    }

    // Sin producto específico → política general
    return {
      response: `🛡️ <strong>Política de Garantía TiendaMax</strong>\n\nLa garantía <strong>NO es universal</strong>. Aplica únicamente a los productos que lo indican específicamente en su ficha técnica.\n\n<strong>Condiciones de cobertura:</strong>\n\n• ✅ Cubre exclusivamente <strong>defectos técnicos o desperfectos de fábrica</strong>.\n• ❌ No cubre daños por <strong>mal uso</strong>.\n• ❌ No cubre <strong>golpes</strong> o daños físicos.\n• ❌ No cubre <strong>quemaduras por variaciones de voltaje</strong> (picos de tensión).\n• ❌ No cubre <strong>instalaciones incorrectas</strong>.\n\nSi tu producto tiene garantía y presenta un defecto técnico, escríbenos por WhatsApp. Te pediremos descripción del problema y, si es posible, foto o video.`,
      quickReplies: ['💬 Contactar Soporte','📦 Ver productos']
    };
  };

  R.devolucion = () => ({
    response: `↩️ <strong>Devoluciones en TiendaMax</strong>\n\nSolo por <strong>desperfecto de fábrica</strong>, y escribiéndonos dentro de las <strong>primeras 24 horas</strong> tras la entrega. En ese caso te entregamos <strong>el mismo producto en buen estado</strong>.\n\nAntes de pagar puedes <strong>revisar y probar</strong> el producto con el mensajero.\n\n<strong>No procede</strong> por:\n• Daños por mal uso, golpes o caídas\n• Quemaduras por variaciones de voltaje\n• Instalación incorrecta\n\nEscríbenos por WhatsApp con fotos o video del problema.`,
    quickReplies: ['💬 Contactar Soporte','🛡️ Política de garantía','📦 Ver productos']
  });

  /* Un reclamo no se contesta con el catálogo: primero se dice a dónde ir y
     después lo que cubre la política, sin prometer más de lo que hay. */
  R.reclamo = () => ({
    response: `😟 Lamento el problema. Para reclamar, escríbenos por WhatsApp (<code>+${WHATSAPP}</code>): <a href="https://wa.me/${WHATSAPP}" target="_blank" rel="noopener">abrir WhatsApp</a>. Cuéntanos qué pasó y manda fotos o video si puedes.\n\n<strong>Lo que cubrimos:</strong> el desperfecto de fábrica, avisándonos dentro de las primeras 24 horas tras la entrega; en ese caso te entregamos el mismo producto en buen estado. Antes de pagar puedes revisar y probar el producto con el mensajero.\n\nNo cubre mal uso, golpes, quemaduras por voltaje ni instalación incorrecta. La garantía aplica solo a los productos que la declaran en su ficha.`,
    quickReplies: ['💬 Abrir WhatsApp','↩️ Política de devolución','🛡️ Política de garantía']
  });

  /* Quien pide una persona no quiere un producto: se le da el camino ya, con
     el horario real, y no se le sigue vendiendo. */
  /* Categoría cerrada/apagada (TARJETAS, ROPA, JUEGOS, PC Y LAPTOPS, WIFI,
     CARROS/LLANTAS): para Max no existe. No se nombra el producto ni el tipo,
     no se dice que no está disponible ni se explica nada: se desvía brevemente
     hacia lo que sí vende la tienda, sacado del catálogo visible (nunca escrito
     a mano, para no desmentirse cuando cambie). */
  function _desvioCerrada(){
    return {
      response: `😕 No manejo eso.\n\n${_loQueSiTengo()}Toca «📦 Categorías» para ver lo que sí tengo, o dime qué necesitas y te lo busco.`,
      quickReplies: ['📦 Categorías','💬 WhatsApp','🔥 Ofertas']
    };
  }

  R.noDisponible = () => _desvioCerrada();

  R.tipoSinStock = () => _desvioCerrada();

  R.tipoDe = (text) => {
    const d = _tipoDeX(text);
    if(!d) return R.fallback ? R.fallback(text) : R.busqueda(text);
    const q = _expandirConsulta(cleanForMatch(d.resto));
    const punt = d.prods.map(p => ({ p, s: scoreProduct(p, q) + 1 })).sort((a, b) => (b.s - a.s) || (a.p.precio - b.p.precio));
    return _enseñarTres(punt, `🔌 Esto es lo que tengo en <strong>${escapeHtml(_tituloSub(d.sub))}</strong>, disponible ahora:`);
  };

  R.humano = () => ({
    response: `👤 Claro, te paso con una persona del equipo. Escríbenos por WhatsApp (<code>+${WHATSAPP}</code>): <a href="https://wa.me/${WHATSAPP}" target="_blank" rel="noopener">abrir WhatsApp</a>.\n\n🕐 Atendemos de <strong>10:00 am a 6:00 pm</strong> (hora de Cuba).`,
    quickReplies: ['💬 Abrir WhatsApp','📦 Categorías','🔥 Ofertas']
  });

  R.wifiLento = () => {
    const ps = PRODUCTOS.filter(p => p.stock > 0 && /^(ROUTERS|REPETIDORES)$/i.test(p.subcategoria || '')).sort((a, b) => a.precio - b.precio).slice(0, 3);
    return {
      response: `📶 Un wifi lento casi siempre tiene arreglo sencillo:\n• Reinicia el router (apágalo un minuto y enciéndelo).\n• Ponlo en el centro de la casa y alto, lejos de paredes gruesas y del microondas.\n• Mira cuántos equipos están conectados a la vez.\n• Si el internet es lento en todos los equipos, el problema puede ser el servicio y no el router.\n\n${ps.length ? 'Si tu router ya no da más, esto es lo que tengo disponible:' : 'Si necesitas cambiar el router o ampliar la señal, escríbenos por WhatsApp y te decimos qué hay.'}`,
      products: ps.length ? ps : undefined,
      quickReplies: ['💬 WhatsApp','📦 Categorías']
    };
  };

  R.fueraDeTema = () => ({
    response: `🙅 Eso no lo manejo: soy el asistente del catálogo de TiendaMax y solo sé de nuestros productos, precios y entregas.\n\nSi buscas algo de la tienda, dime qué necesitas o mira las categorías. Para cualquier otra cosa, escríbenos por WhatsApp.`,
    sinRespuesta: true,
    quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
  });

  R.precioSolo = () => {
    const ps = PRODUCTOS.filter(p => p.stock > 0).sort((a, b) => (b.masVendido === true) - (a.masVendido === true) || a.precio - b.precio).slice(0, 3);
    return {
      response: `💰 ¿El precio de cuál? Dime el nombre del producto (por ejemplo <em>«precio del inflador»</em>) o toca uno de estos:`,
      products: ps,
      quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
    };
  };

  /* Entrada al sistema solar desde cómo habla la gente («tengo 3 bombillos y
     un tv», «no tengo corriente»). No se inventa ninguna autonomía: se piden
     los vatios y las horas, que es lo que falta para calcularla. */
  R.solarEntrada = (text) => {
    const t = cleanForMatch(text);
    const vistos = [];
    [['bombill|foco|luces?|luz', 'bombillos'], ['tv|televisor', 'tv'], ['nevera|refri', 'nevera'], ['ventilador', 'ventilador'],
     ['celular', 'celulares'], ['laptop', 'laptop'], ['router', 'router']].forEach(([re, n]) => { if(new RegExp('\\b(' + re + ')').test(t)) vistos.push(n); });
    const tengo = vistos.length ? `Con ${vistos.join(', ')} ` : '';
    return {
      response: `☀️ Eso se resuelve con un <strong>sistema solar</strong> (panel, batería e inversor). ${tengo ? tengo + 'se' : 'Se'} puede armar, pero antes necesito dos datos para no inventarte nada:\n\n1️⃣ Los <strong>vatios (W)</strong> de cada equipo: vienen en la etiqueta.\n2️⃣ Cuántas <strong>horas</strong> al día lo usas.\n\nCon eso te calculo cuánto aguanta la batería. Si prefieres empezar por algo, te enseño el sistema básico (luz y carga de celular).`,
      quickReplies: ['☀️ Arma un sistema solar','⏱️ Calcular autonomía','💬 WhatsApp'],
      siDigoSi: () => R.sistemaSolar('sistema solar basico')
    };
  };

  // «menú»: lo mismo que ve quien abre el chat, con los cuatro botones.
  R.menu = () => ({
    response: `📋 Esto es lo que puedo hacer. Toca una opción o escríbeme qué buscas:`,
    bienvenida: true,
    quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp','🤖 /ayuda']
  });

  /* Sin tasa cargada esto anunciaba «1 USD = 0 MN», «tasa base 0 MN» y «un
     producto de $100 → pagas 0 MN». Es el mismo cero que fmtMN y METODOS_PAGO
     ya se niegan a imprimir, en la única respuesta que va ENTERA sobre la
     tasa. Y pasa de verdad: la config llega por su cuenta y en Cuba puede no
     llegar. */
  /* «¿Cuánto es en MN el aceite Mannol 5W30?» nombra un producto: se contesta
     con SU precio en las dos monedas, no con la tasa genérica. Y la respuesta
     al cliente ya no desglosa «margen operativo +20 MN»: suena a recargo y
     resta confianza; el precio en MN que ve es el que paga. */
  /* La tasa que ve el cliente es TASA_MN (la del sitio, ya con el margen): se
     da el número final, sin desglose. */
  function _composicionTasa(){
    // Directo el precio final: 1 USD = 955 MN, sin desglosar la base y el margen
    // (el cliente no tiene que sumar nada; el margen ya va dentro).
    return `<code>1 USD = ${TASA_MN} MN</code>`;
  }
  /* «¿Cuánto cuesta el timbre en MN?» pregunta el PRECIO de un tipo de
     producto, no la tasa. Regla estructural: se quita del mensaje lo que habla
     de precio y moneda, y lo que queda tiene que estar entero en el NOMBRE de
     lo que hay a la venta. Uno a tres productos: se dan sus precios; más, no se
     adivina. Si no queda nada que buscar («¿a cuánto está el dólar?») no es
     un producto y se explica la tasa. */
  const _PALABRAS_PRECIO_MONEDA = new Set(['cuanto','cuesta','cuestan','vale','valen','sale','salen','precio','precios','cost','costo','cuesto','como','esta','estan','es','son','en','mn','cup','pesos','peso','cubanos','cubano','moneda','nacional','usd','dolar','dolares','tasa','cambio','hoy','dia','del','de','a','sera','seria','serian','quiero','saber','dime','dame','decir','me','puedes','podrias','favor','porfa','cuanto','ahora','actual','actualmente','cuantos','dos','tres','total']);
  function _productosPorTipoPrecio(text){
    const q = cleanForMatch(text).split(' ').filter(w => w.length > 1 && !_VACIAS.has(w) && !_PALABRAS_PRECIO_MONEDA.has(w));
    if(!q.length) return [];
    const hit = PRODUCTOS.filter(p => p && p.stock > 0 && !_esDigital(p)).filter(p => {
      const n = cleanForMatch(p.nombre);
      return q.every(w => _casaConPlural(n, w));
    });
    return hit.length >= 1 && hit.length <= 3 ? hit : [];
  }
  function _esDigital(p){ return !!(p && p.digital); }
  R.tasa = (text) => {
    let nombrados = [];
    if(TASA_MN > 0 && text){
      nombrados = detectProductMentions(text).slice(0, 3);
      if(!nombrados.length && /\b(cu[aá]nto|precio|vale|cuesta|sale|a c[oó]mo)\b/i.test(text)) nombrados = _productosPorTipoPrecio(text);
    }
    if (nombrados.length) {
      const lineas = nombrados.map(p => _esMN(p)
        ? `• <strong>${escapeHtml(p.nombre)}</strong>: <strong>${fmtP(p)}</strong> (precio fijo en pesos, sin conversión)`
        : `• <strong>${escapeHtml(p.nombre)}</strong>: ${fmtP(p).replace(/\.00$/, '')} USD = <strong>${fmtMN(p.precio)}</strong>`).join('\n');
      return {
        response: `💱 ${lineas}\n\n<em>${_composicionTasa()}. El precio en MN ya lo incluye todo. Pagas al recibirlo, en USD o en MN.</em>`,
        products: nombrados,
        quickReplies: ['💬 WhatsApp','💳 Métodos de pago','📦 Ver productos']
      };
    }
    return R._tasaGeneral();
  };
  R._tasaGeneral = () => (!TASA_MN || TASA_MN <= 0) ? {
    response: `💱 <strong>Tasa de cambio</strong>\n\nAhora mismo no tengo la tasa del día cargada, y prefiero no darte un número inventado. La tasa que aplicamos es la de <strong>elTOQUE</strong> más un margen fijo, y el precio en MN que ves en el catálogo ya la lleva dentro.\n\nEscríbenos por WhatsApp (<code>+${WHATSAPP}</code>) y te decimos la de hoy.`,
    quickReplies: ['💬 WhatsApp','💳 Métodos de pago','📦 Ver productos']
  } : ({
    response: `💱 <strong>Tasa de cambio TiendaMax</strong>\n\n${_composicionTasa()}.\n\nSe actualiza a diario. El precio en MN que ves en el catálogo <strong>ya lo incluye todo</strong>: no hay que sumar nada más.\n\nEjemplo: un producto de <code>$100 USD</code> → pagas <code>${(100*TASA_MN).toLocaleString('es-ES')} MN</code> contra entrega.\n\n<em>El precio que ves es el precio que pagas.</em>`,
    quickReplies: ['💳 Métodos de pago','📦 Ver productos','💬 WhatsApp']
  });

  R.whatsapp = () => ({
    response: `💬 Nuestro WhatsApp es <code>+${WHATSAPP}</code>. Toca cualquier botón <code>Pedir</code> en un producto y se abre WhatsApp con el pedido armado. También puedes escribirnos directo para consultas personalizadas.`,
    quickReplies: ['📦 Ver productos','💬 Abrir WhatsApp']
  });

  /* Quien pregunta por el local casi siempre quiere ir a ver el equipo antes
     de pagar, que es una desconfianza razonable y una venta en juego. Decir
     solo "no tenemos local" cierra la conversación; lo que la sigue es
     mandarlo a escribir, que es donde se resuelve. */
  R.ubicacion = () => ({
    response: `📍 TiendaMax es una tienda <strong>100% online</strong>: no tenemos local abierto al público, así que no hay a dónde ir a verlo.\n\n`
      + `Lo que sí puedes hacer es <strong>escribirnos por WhatsApp</strong> (<code>+${WHATSAPP}</code>): te mandamos fotos o video del equipo, te decimos qué queda y coordinamos la entrega en tu casa. 🚚\n\n`
      + `Si lo que quieres es <strong>recogerlo tú</strong>, sí se puede: hay varios puntos y cuál toca depende del producto, así que pregúntanos por ese en concreto.\n\n`
      + `<em>Y lo pruebas al recibirlo, antes de pagar.</em>`,
    quickReplies: ['💬 Escribir por WhatsApp','📦 Ver productos','🚚 Envíos']
  });

  /* No hay un punto de recogida, hay varios, y el que toca depende del
     producto — lo dijo el dueño. Inventar una dirección aquí sería mandar a
     alguien a cruzar La Habana para nada, así que se dice lo que se sabe (sí
     se puede, y depende) y se manda a preguntar con el producto delante, que
     es la única forma de saberlo. */
  R.recogida = () => ({
    response: `📦 <strong>Sí puedes recogerlo</strong>, pero el punto depende del producto: no tenemos uno solo, son varios.\n\n`
      + `Escríbenos por WhatsApp (<code>+${WHATSAPP}</code>) <strong>diciendo cuál quieres</strong> y te decimos dónde se recoge ese. Si prefieres, también te lo llevamos a tu casa.\n\n`
      + `<em>En los dos casos lo pruebas antes de pagar.</em>`,
    quickReplies: ['💬 Escribir por WhatsApp','🚚 Envío a domicilio','📦 Ver productos']
  });

  R.horario = () => ({
    response: `🕐 Atendemos de <strong>Lunes a Sábado, de 10:00 am a 6:00 pm</strong> (hora de Cuba). Los pedidos online se pueden hacer 24/7, pero las respuestas por WhatsApp son en horario de atención.`,
    quickReplies: ['📦 Ver productos','💬 WhatsApp']
  });

  R.ofertas = () => {
    const ofertas = PRODUCTOS
      .filter(p => p.stock > 0 && p.precioOriginal > 0 && p.precioOriginal > p.precio)
      .sort((a,b) => (b.precioOriginal - b.precio) - (a.precioOriginal - a.precio))
      .slice(0, 4);
    // Se excluyen los que ya salieron arriba: antes un producto con
    // precioOriginal y descuento aparecía dos veces, en el texto y en las
    // tarjetas.
    const yaListados = new Set(ofertas.map(p => p.id));
    const descuento = PRODUCTOS.filter(p => p.stock > 0 && p.descuento > 0 && !yaListados.has(p.id))
      .sort((a,b)=>b.descuento-a.descuento).slice(0,4);
    if(ofertas.length === 0 && descuento.length === 0){
      return {
        response: '🔍 Ahora mismo no hay ofertas activas con precio rebajado <em>disponibles</em>. Pero hay productos con excelente relación calidad-precio en todas las categorías. ¿Qué tipo de producto buscas y te muestro los mejores?',
        quickReplies: ['📦 Categorías','🆚 Comparar dos productos']
      };
    }
    let body = '🔥 <strong>Ofertas y rebajas actuales (solo productos disponibles)</strong>:\n\n';
    if(ofertas.length > 0){
      body += '<em>Con precio anterior marcado:</em>\n';
      ofertas.forEach(p => {
        const off = Math.round((1 - p.precio/p.precioOriginal) * 100);
        body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)} (era ${fmtP(p, p.precioOriginal)}, -${off}%)\n`;
      });
    }
    if(descuento.length > 0){
      body += '\n<em>Con descuento activo:</em>\n';
      descuento.forEach(p => {
        body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)} (-${p.descuento}%)\n`;
      });
    }
    body += '\nToca cualquiera para ver la ficha completa y pedirlo.';
    return {
      response: body,
      products: [...ofertas, ...descuento].slice(0,4),
      quickReplies: ['💬 WhatsApp','📦 Ver categorías']
    };
  };

  // ════════════════════════════════════════════════════════════
  //  UNA CATEGORÍA CONCRETA
  // ════════════════════════════════════════════════════════════
  // Preguntar por una categoría acababa en la búsqueda difusa por texto:
  // "wifi" puntuaba alto en cualquier cámara wifi o timbre wifi, así que
  // pedir WIFI devolvía 1 router y 3 cámaras de seguridad — 4 productos de
  // los 25 que hay. Ahora se filtra por p.categoria y punto.

  // El home rotula WIFI como "REDES"; el cliente puede escribir cualquiera.
  const ALIAS_CAT = {
    'redes':'WIFI', 'red':'WIFI', 'internet':'WIFI', 'wi fi':'WIFI', 'wifi':'WIFI',
    'energia':'ENERGIA', 'solar':'ENERGIA', 'corriente':'ENERGIA',
    'seguridad':'SEGURIDAD', 'vigilancia':'SEGURIDAD',
    'carros':'CARROS', 'carro':'CARROS', 'autos':'CARROS', 'auto':'CARROS',
    'motos':'MOTOS', 'moto':'MOTOS',
    'hogar':'HOGAR', 'casa':'HOGAR',
    'celulares':'CELULARES', 'celular':'CELULARES', 'telefonos':'CELULARES',
    'audio':'AUDIO', 'sonido':'AUDIO', 'musica':'AUDIO',
    'juegos':'JUEGOS', 'gaming':'JUEGOS',
    'ropa':'ROPA', 'utiles':'UTILES', 'herramientas':'UTILES',
    'gym':'GYM', 'gimnasio':'GYM',
    'pc':'PC Y LAPTOPS', 'laptops':'PC Y LAPTOPS', 'computadoras':'PC Y LAPTOPS',
  };

  // Palabras de relleno que rodean al nombre: si al quitarlas solo queda la
  // categoría, el cliente está pidiendo ESA categoría. Con esto "categorías
  // wifi", "wifi" o "muéstrame la sección de audio" entran, pero "necesito
  // una cámara wifi para el patio" NO — ahí quedan palabras sueltas y sigue
  // siendo una búsqueda normal.
  /* «venden», «vendes» y «manejan» faltaban: «¿venden celulares?» no se
     leía como la categoría CELULARES (que existe) y acababa en la búsqueda
     difusa, que contestaba «eso exacto no lo tengo» con una hamaca. */
  const _RELLENO_CAT = /\b(ver|veo|mostrar|muestrame|muestra|ensename|quiero|dame|deseo|necesito|busco|buscar|hay|tienes|tienen|venden|vendes|manejan|manejas|que|todos|todas|todo|toda|los|las|el|la|un|una|de|del|en|por|para|productos|producto|articulos|categoria|categorias|seccion|secciones|catalogo|lista|listado|mas|otros|opciones|disponibles?)\b/g;

  function _detectarCategoriaPedida(text){
    let t = cleanForMatch(text).replace(_RELLENO_CAT, ' ').replace(/\s+/g, ' ').trim();
    if(!t || t.length > 24) return null;
    // Coincidencia exacta con el nombre real de una categoría del catálogo
    for(const c of CATEGORIAS){
      if(cleanForMatch(c.nombre) === t) return c.nombre;
    }
    if(ALIAS_CAT[t]){
      // Solo si esa categoría existe de verdad en el catálogo de ahora
      const real = CATEGORIAS.find(c => c.nombre === ALIAS_CAT[t]);
      if(real) return real.nombre;
    }
    return null;
  }

  // Igual que con las categorías, pero un nivel más fino. La búsqueda difusa
  // puntúa la descripción, así que "una batería para el apagón" devolvía un
  // cargador, una alarma, fundas de auto y una raqueta matamoscas — todos
  // mencionan "batería" en su texto. Si el cliente nombra un TIPO que existe
  // como subcategoría, se filtra por ella y se acabó la adivinanza.
  // Se deriva del catálogo: una subcategoría nueva funciona sin tocar código.
  /* Cómo se dice aquí lo que el catálogo escribe de otra forma. Sin esto,
     "bocina" —la palabra cubana para un bafle— no encontraba la Xiaomi Sound
     que sí está en stock, y "televisores" no encontraba el "Smart TV Milexus".
     Se AÑADEN las palabras del catálogo a la búsqueda en vez de mandar a una
     subcategoría: ACCESORIOS la comparten los repetidores y los espejos de
     carro, así que mandar ahí devolvía retrovisores a quien pedía un
     repetidor. */
  const _COMO_SE_DICE = [
    [/\b(bocina\w*|bafle\w*|altavoz|altavoces|parlante\w*|corneta\w*)\b/, 'sound audio speaker altavoz'],
    /* Sin «smart»: casaba con el principio de «SMARTphone» y «¿venden
       televisores?» enseñaba los dos itel A100C. «tv» basta para el
       «Smart TV Milexus», y por principio de palabra no casa con nada más. */
    [/\b(televisor\w*|tele|pantalla)\b/, 'tv televisor'],
    [/\b(nevera\w*|refrigerador\w*|friyider)\b/, 'nevera refrigerador'],
    [/\b(lavarropa\w*)\b/, 'lavadora'],
    [/\b(abanico\w*)\b/, 'ventilador'],
    [/\b(ruter\w*|rauter\w*|enrutador\w*)\b/, 'router'],
    [/\b(repitidor\w*)\b/, 'repetidor extensor'],
    [/\b(kamara\w*|camra\w*|camara\w*)\b/, 'camara'],
    [/\b(lubricante\w*)\b/, 'aceite'],
    [/\b(inbersor\w*|invasor\w*|inversor\w*)\b/, 'inversor'],
    [/\bdextron\b/, 'dexron'],
    [/\bmanol\b/, 'mannol'],
    /* Piezas de moto (2026-12-21): «cargador motorina» enseñaba el
       limpiador interno de motor (Engine Flush) porque «motorina» no
       casaba con nada y «motor» sí; «retrovisores» no entendía nada. */
    [/\bmotorina\w*\b/, 'moto electrica cargador'],
    [/\b(retrovisor\w*|espejos?\s+(de\s+|para\s+)?moto)\b/, 'espejos aleron'],
    [/\b(pinza|bomba)\s+de\s+freno\b/, 'sistema freno moto'],
    [/\bsoporte\s+(de\s+)?(celular|telefono)\b/, 'portacelular'],
    [/\bmanubrio\w*\b/, 'timon'],
    [/\bpalancas?\s+de\s+freno\b/, 'manillas regulables'],
    [/\bsoldador\s+electrico\b/, 'cautin'],
  ];
  /* Añade a la consulta las palabras que el catálogo sí usa. No quita nada:
     solo da más por dónde encontrar. */
  function _expandirConsulta(q){
    const t = ' ' + q + ' ';
    let extra = '';
    for(const [re, palabras] of _COMO_SE_DICE){
      if(re.test(t)) extra += ' ' + palabras;
    }
    return extra ? (q + extra) : q;
  }
  /* ── FAMILIAS DE PRODUCTO ──────────────────────────────────────────────
     Lo que el cliente pide con una palabra («aceite», «anticongelante») el
     catálogo lo reparte en varias subcategorías de varias categorías: los
     aceites de carro están en CARROS › LUBRICANTES y el de moto en MOTOS ›
     ACEITES Y LUBRICANTES; el anticongelante, en CARROS › REFRIGERANTES y
     ninguna ficha dice «anticongelante» (dice «Antifreeze»). La búsqueda por
     subcategoría solo conocía UNA, y la difusa no ve sinónimos: «aceite
     10w40 para carro» enseñaba un aceite 2T de moto y «anticongelante»
     contestaba «eso exacto no lo tengo» con los tres Antifreeze debajo.
     Si el cliente nombra una marca o un código de producto, no es una
     familia: es ese producto, y sigue su camino. */
  /* Una familia se reconoce por el NOMBRE de la subcategoría, con una expresión y no con una lista
     exacta: el dueño las reorganiza (nov-2026 movió los aceites de CARROS › LUBRICANTES a
     LUBRICANTES › ACEITE DE MOTOR) y con nombres fijos Max pasó a ofrecer el aceite 2T de moto
     para «aceite 10w40 para carro», sin ningún error. Sin tildes ni mayúsculas. */
  const _subNorm = p => String(p && p.subcategoria || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const _enFamilia = (p, f) => f.sub.test(_subNorm(p));
  const _FAMILIAS = [
    { id: 'aceite', icono: '🛢️', titulo: 'Aceites de motor y lubricantes', pide: 'la viscosidad que pide tu motor (10W-40, 5W-30…)',
      re: /\b(aceites?|lubricantes?)\b|\b\d{1,2}w\d{2,3}\b/,
      no: /transmisi|caja|cvt|atf|diferencial|hidraul|freno|\b2t\b|dos tiempos|compresor|comestible|vegetal|oliva|girasol|cocina|masaje|esencial|filtro|\bmotos?\b|motocicleta|scooter/,
      sub: /^(aceites?( (de|para) motor)?|aceites? y lubricantes|lubricantes?)$/ },
    { id: 'aceite-moto', icono: '🏍️', titulo: 'Aceites para moto', pide: '',
      re: /\baceites?\b[^.?]{0,20}\b(motos?|motocicleta|scooter|4t)\b|\b4t\b/,
      no: /^$/,
      sub: /aceites? para motos?/ },
    { id: 'transmision', icono: '⚙️', titulo: 'Aceites de transmisión', pide: '',
      re: /\b(aceites?|lubricantes?)\b[^.?]{0,25}\b(transmisi\w*|caja|cvt|atf|diferencial)\b|\b(transmisi\w*|caja)\b[^.?]{0,25}\b(aceites?|lubricantes?)\b|\b(70|75|80|85)w(80|90|110|140)\b/,
      no: /^$/,
      sub: /transmision|^caja\b/ },
    { id: 'anticongelante', icono: '🧊', titulo: 'Anticongelante / refrigerante', pide: '',
      re: /\b(anticongelantes?|antifreeze|refrigerantes?|coolant)\b/,
      no: /\b(nevera|refrigerador|aire|freezer)\b/,
      sub: /refrigerant|anticongelant|antifreeze/ },
  ];
  const _FAMILIA_GENERICA = new Set(['aceite','aceites','motor','mineral','sintetico','semisintetico','transmision','automatica','manual','litro','litros','garrafa','liquido','frenos','lubricante','lubricantes','antifreeze','anticongelante','refrigerante','coolant','mecanica','caja','carro','carros','moto','motos']);
  function _familiaDe(text){
    const m = cleanForMatch(text);
    const f = _FAMILIAS.slice().sort((a, b) => ((b.id === 'transmision' || b.id === 'aceite-moto') ? 1 : 0) - ((a.id === 'transmision' || a.id === 'aceite-moto') ? 1 : 0))
      .find(x => x.re.test(m) && !x.no.test(m));
    if(!f) return null;
    const palabras = new Set(m.split(' '));
    const prods = PRODUCTOS.filter(p => _enFamilia(p, f));
    if(!prods.length) return null;
    for(const p of prods){
      const toks = cleanForMatch(p.nombre).split(' ');
      // Lo que identifica al producto: una marca o un nombre propio (palabra
      // de 5+ letras que no sea genérica) o un código de 4 cifras.
      if(toks.some(w => (/^[a-z]{5,}$/.test(w) && !_FAMILIA_GENERICA.has(w) && palabras.has(w)) || (/^\d{4}$/.test(w) && palabras.has(w)))) return null;
    }
    return f;
  }
  function _detectarSubcategoria(text){
    const t = ' ' + cleanForMatch(text) + ' ';
    const subs = [...new Set(PRODUCTOS.map(p => p.subcategoria).filter(Boolean))];
    let mejor = null, mejorLen = 0;
    subs.forEach(sub => {
      const base = cleanForMatch(sub);
      const variantes = new Set([base, base.replace(/es$/, ''), base.replace(/s$/, '')]);
      // Primera palabra: "CONTROLADORES SOLARES" → "controlador(es)"
      const prim = base.split(' ')[0];
      if(prim.length >= 5){ variantes.add(prim); variantes.add(prim.replace(/es$/, '')); variantes.add(prim.replace(/s$/, '')); }
      variantes.forEach(v => {
        if(v.length >= 4 && t.indexOf(' ' + v) !== -1 && v.length > mejorLen){ mejor = sub; mejorLen = v.length; }
      });
    });
    return mejor;
  }

  const TM_MAX_TARJETAS_CAT = 8;   // el prototipo enseñaba 4 y sabía a poco

  R.categoria = (text) => {
    const cat = _context.categoriaPedida || _detectarCategoriaPedida(text);
    _context.categoriaPedida = null;
    if(!cat) return R.categorias();
    _context.lastCategory = cat;

    const info = CATEGORIAS.find(c => c.nombre === cat) || {icono:'📦', desc:''};
    const todos = PRODUCTOS.filter(p => p.categoria === cat);
    const disp = todos.filter(p => p.stock > 0).sort((a,b) => a.precio - b.precio);
    const agotados = todos.length - disp.length;

    if(disp.length === 0){
      return {
        response: `${info.icono} <strong>${cat}</strong>\n\nAhora mismo no tengo nada <em>disponible</em> en esta categoría${agotados ? ` (${agotados} agotado${agotados>1?'s':''})` : ''}. Escríbeme por WhatsApp y te aviso en cuanto entre mercancía, o mira otra categoría.`,
        quickReplies: ['💬 WhatsApp','📦 Ver categorías']
      };
    }

    // Agrupar por subcategoría: en WIFI hay routers, switches y accesorios
    // mezclados, y verlos separados orienta mucho más que una lista plana.
    const porSub = {};
    disp.forEach(p => { const s = p.subcategoria || 'OTROS'; (porSub[s] = porSub[s] || []).push(p); });
    const subs = Object.keys(porSub).sort((a,b) => porSub[b].length - porSub[a].length);

    let body = `${info.icono} <strong>${cat}</strong>${info.desc ? ` — ${info.desc}` : ''}\n\n`;
    body += `Tengo <em>${disp.length} producto${disp.length>1?'s':''} disponible${disp.length>1?'s':''}</em>`;
    if(agotados) body += ` (y ${agotados} agotado${agotados>1?'s':''})`;
    body += `, desde ${fmtP(disp[0])} hasta ${fmtP(disp[disp.length-1])}.\n\n`;

    if(subs.length > 1){
      body += `<strong>Por tipo:</strong>\n`;
      subs.forEach(s => { body += `• ${s} — <em>${porSub[s].length}</em>\n`; });
      body += `\n`;
    }

    const listados = disp.slice(0, 10);
    body += `<strong>Disponibles ahora</strong> (de más barato a más caro):\n`;
    listados.forEach((p, i) => {
      body += `<strong>${i+1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`;
    });
    if(disp.length > listados.length){
      body += `\n…y ${disp.length - listados.length} más. Dime qué tipo buscas (${subs.slice(0,2).join(', ')}…) o tu presupuesto y afino.\n`;
    }
    body += `\nToca cualquier tarjeta para ver la ficha completa.`;

    const qrs = [`🛍️ Ver los ${disp.length} en la tienda`];
    if(disp.length >= 2) qrs.push('🆚 Comparar dos de estos');
    subs.slice(0, 2).forEach(s => { if(subs.length > 1) qrs.push('📂 ' + s); });
    qrs.push('📦 Otras categorías');

    return { response: body, products: disp.slice(0, TM_MAX_TARJETAS_CAT), quickReplies: qrs };
  };

  R.categorias = () => {
    const lista = CATEGORIAS.map(c => {
      const disp = PRODUCTOS.filter(p => p.categoria === c.nombre && p.stock > 0).length;
      const total = PRODUCTOS.filter(p => p.categoria === c.nombre).length;
      if(total === 0) return null;
      const dispStr = disp > 0 ? `<em>${disp} disp.</em>` : '<em style="color:#ff8888">agotados</em>';
      return `${c.icono} <strong>${c.nombre}</strong> — ${c.desc} <em>(${dispStr} de ${total})</em>`;
    }).filter(Boolean).join('\n');
    const totalDisp = PRODUCTOS.filter(p=>p.stock>0).length;
    return {
      response: `📦 Tenemos <em>${totalDisp} productos disponibles</em> en <em>${CATEGORIAS.filter(c => PRODUCTOS.some(p=>p.categoria===c.nombre)).length} categorías</em>:\n\n${lista}\n\n¿Cuál te interesa? Pregúntame por una y te muestro lo mejor.`,
      quickReplies: CATEGORIAS.filter(c => PRODUCTOS.some(p=>p.categoria===c.nombre && p.stock>0)).slice(0,5).map(c => c.icono + ' ' + c.nombre)
    };
  };

  R.stock = () => {
    const agotados = PRODUCTOS.filter(p => p.stock === 0);
    const disponibles = PRODUCTOS.filter(p => p.stock > 0);
    let body = `📦 Estado del catálogo:\n• <em>${disponibles.length}</em> productos disponibles\n• <em>${agotados.length}</em> productos agotados\n\n`;
    if(disponibles.length > 0){
      body += 'Algunos disponibles ahora mismo:\n';
      disponibles.slice(0,3).forEach(p => {
        body += `• ${escapeHtml(p.nombre)} — ${fmtP(p)}\n`;
      });
    }
    body += '\nToca "Avisarme cuando vuelva" en cualquier producto agotado y te notificamos.';
    return {
      response: body,
      products: disponibles.slice(0,4),
      quickReplies: ['🔥 Ofertas','📦 Categorías']
    };
  };

  R.usados = () => {
    const usados = PRODUCTOS.filter(p => p.usado && p.stock > 0);
    if(usados.length === 0){
      return {
        response: '♻️ Actualmente no tenemos productos usados <em>disponibles</em>. Todos son nuevos con garantía.',
        quickReplies: ['📦 Ver productos']
      };
    }
    return {
      response: `♻️ Tenemos <em>${usados.length}</em> producto(s) usado(s) en buen estado. Cada uno indica "♻️ Producto usado" en su ficha. Suelen tener precio más bajo. Mira los que hay:`,
      products: usados.slice(0,4),
      quickReplies: ['📦 Ver todos']
    };
  };

  R.masVendidos = () => {
    const top = PRODUCTOS.filter(p => p.masVendido && p.stock > 0).slice(0,4);
    if(top.length === 0){
      return {
        response: '🏆 No tengo un ranking de "más vendidos" activo ahora mismo, pero te puedo recomendar lo más popular según lo que la gente busca. ¿Qué necesitas?',
        quickReplies: ['📦 Categorías','🔥 Ofertas']
      };
    }
    return {
      response: `🏆 <strong>Lo más vendido ahora mismo</strong> en TiendaMax (solo disponibles):\n\nToca cualquiera para ver ficha completa y pedirlo.`,
      products: top,
      quickReplies: ['💬 WhatsApp','🔥 Ver ofertas']
    };
  };

  R.seguimiento = () => ({
    response: `📦 Puedes seguir tu pedido en tiempo real desde el link que te enviamos por WhatsApp al confirmar la venta. También lo encuentras en <code>Mis Pedidos → Seguir pedido</code>. Si no recibiste el link, escríbenos por WhatsApp con tu número de pedido.`,
    quickReplies: ['💬 WhatsApp']
  });

  // ════════════════════════════════════════════════════════════
  //  DIAGNÓSTICO DE AVERÍAS
  // ════════════════════════════════════════════════════════════
  // Para qué: casi toda "garantía" de un inversor o un router es en realidad
  // un equipo sano mal usado — la nevera que arranca pidiendo el triple, el
  // ONT que hay que reiniciar antes que el router, la batería descargada por
  // debajo del corte. Cada una de esas que se resuelve por chat es una
  // devolución que no se paga.
  //
  // REGLA DURA: aquí NO se inventan códigos. Lo de abajo son patrones de
  // síntoma ciertos para toda la familia de aparatos (un inversor que pita
  // con la luz de fallo está en sobrecarga, sea de la marca que sea). Los
  // códigos concretos — "Error 04", "F05" — dependen del fabricante y del
  // modelo, viven en codigos-error.json y salen de copiar los manuales. Si el
  // código no está ahí, Max lo dice en vez de suponerlo: un diagnóstico
  // eléctrico inventado no es una respuesta imperfecta, es una avería nueva.
  //
  // Y nunca se manda abrir un aparato: además del riesgo, abrirlo anula la
  // garantía que este diagnóstico existe para proteger.
  const DIAGNOSTICO = [
    // ── Inversores ──────────────────────────────────────────
    {
      familia: 'INVERSORES', urgente: true,
      titulo: 'Sobrecarga o cortocircuito en la salida',
      // Ojo: aquí NO va /error/. Casaba con cualquier "da error 04" y hacía
      // que Max encabezara la respuesta con "Sobrecarga" — presentando una
      // suposición como si fuera lo que significa ese código.
      sintomas: [/pit(a|ando|ido)|beep|suena|chilla|alarma/, /luz roja|roja.*(fija|encendida)|sobrecarga|fault/],
      significa: 'El inversor se está protegiendo: lo que tienes conectado pide más de lo que puede dar, o hay un corto en la salida.',
      pasos: [
        'Desconecta <strong>todo</strong> lo que tenga enchufado antes de nada.',
        'Suma los W de los equipos: si pasan de lo que aguanta el inversor, esa es la causa.',
        'Si hay una bomba de agua o un motor, comprueba que no esté trabado — trabado consume muchísimo más.',
        'No lo reinicies con la carga puesta: vuelve a protegerse y no habrás averiguado nada.'
      ]
    },
    {
      familia: 'INVERSORES', urgente: false,
      titulo: 'Se apaga justo cuando arranca la nevera o la bomba',
      sintomas: [/se apaga|se corta|se reinicia|corta.*(cuando|al)/, /nevera|refrigerador|bomba|motor|compresor|aire/],
      significa: 'No está roto. Los motores arrancan pidiendo 3 o 4 veces su consumo normal durante un segundo, y ese pico es el que no aguanta.',
      pasos: [
        'Mira la potencia de <em>pico</em> del inversor, no la continua: para una nevera de 150W hacen falta unos 1000W continuos.',
        'Conecta el motor solo, sin nada más, y prueba: si así arranca, era la suma.',
        'Si el inversor es de onda modificada, un motor puede no arrancar nunca aunque sobre potencia.'
      ]
    },
    {
      familia: 'INVERSORES', urgente: false,
      titulo: 'Avisa de batería baja',
      sintomas: [/pit(a|ando|ido)|alarma|beep/, /bater[ií]a|voltaje|bajo|descargad/],
      significa: 'La batería bajó del voltaje mínimo y el inversor corta para no dañarla. Es la protección haciendo su trabajo.',
      pasos: [
        'Carga la batería antes de volver a usarla; dejarla descargada días le quita vida.',
        'Si se descarga mucho antes que antes, la batería está gastada, no el inversor.',
        'Con batería de plomo-ácido no bajes del 50 %: descargarla a fondo la arruina en pocos ciclos.'
      ]
    },
    {
      familia: 'INVERSORES', urgente: false,
      titulo: 'Se calienta y se apaga al rato',
      sintomas: [/calienta|caliente|temperatura|quema|hirviendo/, /apaga|corta|para/],
      significa: 'Protección por temperatura. Suele ser ventilación, no avería.',
      pasos: [
        'Déjalo destapado y con aire por los lados; dentro de un mueble cerrado se ahoga.',
        'Trabajar al máximo de su potencia todo el día lo calienta aunque esté sano: deja margen.',
        'Comprueba que el ventilador gire y que las rejillas no estén tapadas de polvo.'
      ]
    },
    {
      familia: 'INVERSORES', urgente: false,
      titulo: 'No enciende nada',
      sintomas: [/no enciende|no prende|no da se[ñn]ales|muerto|no hace nada/],
      significa: 'Casi siempre es la alimentación de continua, no el inversor.',
      pasos: [
        'Revisa los bornes de la batería: flojos o sulfatados no dejan pasar corriente.',
        'Casi todos llevan un fusible en la entrada de continua — es lo primero que se va.',
        'Comprueba la polaridad. Invertida, muchos no encienden (y algunos se dañan).'
      ]
    },
    {
      familia: 'INVERSORES', urgente: false,
      titulo: 'Zumbido en los equipos conectados',
      sintomas: [/zumb|ruido|vibra|suena raro|interferencia/],
      significa: 'Si el inversor es de onda modificada, no es un fallo: los transformadores y motores zumban con esa onda.',
      pasos: [
        'Para nevera, bomba, audio o equipos médicos hace falta <strong>onda pura</strong>.',
        'Con onda modificada, ese zumbido acorta la vida de los motores.'
      ]
    },
    // ── Controladores solares ───────────────────────────────
    {
      familia: 'CONTROLADORES SOLARES', urgente: false,
      titulo: 'No carga aunque hay sol',
      sintomas: [/no carga|no est[aá] cargando|no sube|no entra corriente|no llega/],
      significa: 'Suele ser el orden de conexión o el voltaje del panel, no el controlador.',
      pasos: [
        'Orden correcto: <strong>primero la batería</strong>, después el panel, y la carga al final. Al revés, muchos controladores ni arrancan.',
        'El panel tiene que dar más voltaje que la batería para poder cargarla.',
        'Si el controlador ve voltaje del panel pero no carga, puede ser que la batería ya esté llena.',
        'Revisa que el tipo de batería configurado sea el tuyo: con litio puesto como plomo (o al revés) carga mal.'
      ]
    },
    // ── Routers y antenas ───────────────────────────────────
    {
      familia: 'ROUTERS', urgente: false,
      titulo: 'Conecta al wifi pero no hay internet',
      sintomas: [/sin internet|no hay internet|no navega|conecta pero|sin conexi[oó]n|no carga.*p[aá]gina/],
      significa: 'El wifi del router funciona; lo que falla es lo que viene de fuera.',
      pasos: [
        'Reinicia <strong>primero</strong> el equipo de la fibra (ONT) y espera a que estabilice; después el router.',
        'Mira la luz de WAN o internet del router: apagada o roja = no le llega señal.',
        'Si cambiaste de router, hay que volver a poner el usuario y la clave de PPPoE.',
        'Prueba con un cable directo al ONT: si así navega, el problema está entre ONT y router.'
      ]
    },
    {
      familia: 'ROUTERS', urgente: false,
      titulo: 'Se cae la conexión cada cierto tiempo',
      sintomas: [/se cae|se corta|se desconecta|intermitente|a cada rato|se reinicia solo/],
      significa: 'Cortes periódicos casi nunca son del wifi: son alimentación o calor.',
      pasos: [
        'Toca el router: si quema, ponlo donde le dé aire y levántalo de la superficie.',
        'Prueba otra fuente de corriente — las fuentes gastadas dan cortes que parecen fallo de señal.',
        'Si tienes apagones o bajones, un inversor o UPS pequeño lo estabiliza.'
      ]
    },
    {
      familia: 'ROUTERS', urgente: false,
      titulo: 'La antena de exterior no enciende (PoE)',
      sintomas: [/no enciende|no prende|sin luz|no da se[ñn]ales/, /antena|cpe|nanostation|exterior|poe/],
      significa: 'La alimentación de estas antenas va por el propio cable de red, y el inyector tiene dos bocas que no son iguales.',
      pasos: [
        'El cable que va a la antena entra en la boca <strong>PoE</strong> del inyector; la otra (LAN) va al router.',
        'Cambiadas de sitio, la antena no recibe corriente — y es el fallo más común.',
        'Pasados unos 50 m, un cable malo ya no lleva bien la alimentación: usa cable de cobre de verdad, no de aluminio.'
      ]
    },
    // ── Cámaras ─────────────────────────────────────────────
    {
      familia: 'CÁMARAS', urgente: false,
      titulo: 'No conecta al wifi',
      sintomas: [/no conecta|no se conecta|no encuentra|no aparece|no enlaza|no vincula/],
      significa: 'La mayoría de estas cámaras solo hablan wifi de 2.4 GHz.',
      pasos: [
        'Conecta el móvil a la red de <strong>2.4 GHz</strong> mientras la configuras, no a la de 5 GHz.',
        'Si el router junta las dos bandas en un mismo nombre, sepáralas un momento para emparejarla.',
        'La clave del wifi con símbolos raros da problemas en algunos modelos.'
      ]
    },
    {
      familia: 'CÁMARAS', urgente: false,
      titulo: 'De noche se ve todo blanco o velado',
      sintomas: [/blanco|velad|reflejo|borros|no se ve.*noche|noche.*no se ve/],
      significa: 'El infrarrojo está rebotando en algo cercano, casi siempre un cristal o una pared.',
      pasos: [
        'Si está detrás de un cristal, el reflejo es suyo: sácala fuera o apaga el infrarrojo.',
        'Sepárala de paredes, techos y telarañas — cualquier cosa a un palmo devuelve toda la luz.'
      ]
    },
    // ── Baterías ────────────────────────────────────────────
    {
      familia: 'BATERÍAS', urgente: true,
      titulo: 'Hinchada, caliente o con olor',
      // El pretérito no lleva la d: "se hinchó", "se infló", "se abombó". Es la
      // única entrada de SEGURIDAD de la tabla y la que peor se puede fallar.
      sintomas: [/hinchad|hinch[oó]|hincha|inflad|infl[oó]|abombad|abomb[oó]|huele|oli[oó]|olor|derrame|fuga|muy caliente|humo/],
      significa: 'Deja de usarla ahora mismo. Una batería hinchada o que huele es un riesgo real, no una avería que se repara.',
      pasos: [
        '<strong>No la cargues más</strong> y desconéctala.',
        'Sácala a un sitio ventilado, lejos de cosas que ardan, y no la pinches ni la abras.',
        'Escríbenos por WhatsApp: eso sí entra en garantía si es reciente.'
      ]
    },
    {
      familia: 'BATERÍAS', urgente: false,
      titulo: 'Dura mucho menos que antes',
      sintomas: [/dura menos|dura poco|se descarga r[aá]pido|no aguanta|baja r[aá]pido/],
      significa: 'Capacidad perdida. En plomo-ácido suele venir de haberla descargado a fondo varias veces.',
      pasos: [
        'Mídele el voltaje en reposo, una hora después de dejar de cargar y sin nada conectado.',
        'Si con el inversor puesto el voltaje se desploma, ya no da su capacidad.',
        'De plomo-ácido, no bajar del 50 %; de LiFePO4 puedes usar mucho más sin castigarla.'
      ]
    }
  ];

  // Palabras que delatan de qué aparato habla el cliente cuando no nombra un
  // producto del catálogo ("mi inversor está pitando").
  // En dos niveles: primero el nombre del aparato, y solo si no aparece
  // ninguno, las palabras de conexión. Si no, "la cámara no conecta al wifi"
  // se clasificaba como router — por el "wifi" — y perdía el diagnóstico de
  // cámara, que es el que servía.
  const _FAMILIA_PALABRAS = {
    'INVERSORES': /\binversor|inversores|planta el[eé]ctrica\b/,
    'CONTROLADORES SOLARES': /\bcontrolador|mppt|pwm|regulador\b/,
    'BATERÍAS': /\bbater[ií]a|bateria|acumulador\b/,
    'CÁMARAS': /\bc[aá]mara|camara|c[aá]maras|videovigilancia|dvr\b/,
    'ROUTERS': /\brouter|antena|cpe|nanostation|repetidor|access point\b/,
    // Los paneles no se venden aquí, pero el que tiene uno que no genera
    // viene a preguntar igual, y la familia es lo que deja que el triaje
    // arranque en vez de contestar con el panel decorativo de hojas.
    'PANELES SOLARES': /\bpanel(es)? solar|placa solar|fotovoltaic/
  };
  const _FAMILIA_VAGA = { 'ROUTERS': /\bwifi|wi-fi|internet|se[ñn]al|red\b/ };

  // Señales de que esto es una avería y no una consulta de compra. Van en dos
  // niveles a propósito: "pita" o "echa humo" no aparecen nunca en una
  // pregunta de compra, pero "no funciona" sí ("¿no funciona con mi nevera?"),
  // así que las flojas solo cuentan si además se sabe de qué aparato habla.
  // OJO con el \b final: lo llevaban y por eso "hinchada" no casaba con la raíz
  // "hinchad" ni "parpadea" con "parpade" — cinco de siete raíces no servían y
  // el diagnóstico entero quedaba inalcanzable con las frases más naturales.
  // Las raíces van con \w* y solo llevan \b las palabras completas.
  /* "mi batería se hinchó" no casaba con hinchad\w* — el pretérito no lleva
     la d. Y esa es la avería de SEGURIDAD del módulo: quien la escribe así
     recibía un catálogo de baterías en vez de "deja de cargarla ahora mismo".
     Igual con "calienta mucho" (sin el "se") y "no coge carga". */
  /* «inflad\w*» leía «inflado» (la batería hinchada, la avería de seguridad del
     módulo) y se llevaba «Inflador Digital con Batería Recargable»: el cliente
     preguntaba el precio y recibía «vamos a ver qué le pasa». La excepción es
     solo para inflador/infladores; «inflada» y «se infló» siguen siendo avería. */
  const _AVERIA_FUERTE = /\b(pit[ao]\w*|pitido|beep\b|parpade\w*|titil\w*|luz roja|se calienta|calienta\w*|calentando|hinchad\w*|hinch[oó]\b|hincha\b|inflad(?!or(?:es)?\b)\w*|infl[oó]\b|abombad\w*|abomb[oó]\b|huele\b|oli[oó]\b|humo\b|zumb\w*|aver[ií]\w*|no da corriente|dura menos|no coge carga|no agarra carga)/i;
  /* El «me» en medio es como se escribe aquí, y partía estas en dos: «se me
     apaga el inversor solo» no casaba con «se apaga» y acababa en el índice
     de INVERSORES —una lista para comprar, a quien ya tiene uno y se le
     apaga—. Y «no genera» faltaba entero: «el panel no genera nada» devolvía
     el Panel Decorativo de Hojas Artificiales. */
  const _AVERIA_DEBIL = /\b(no (me |le )?(enciende|prende|carga|coge carga|agarra carga|funciona|conecta)|se (me )?apaga|se (me )?corta|se (me )?reinicia|se (me )?desconecta|se (me )?cae|no (me )?(genera|produce)|sin internet|no hay internet|sin se[ñn]al|sin conexi[oó]n|no navega|fall[ao]\w*|se ve blanco|no da (internet|se[ñn]al|corriente|imagen|video)|no graba|no transmite|no muestra|no llega (internet|se[ñn]al)|no agarra se[ñn]al)/i;

  /** ¿Está describiendo una avería? */
  function esAveria(text){
    if(_AVERIA_FUERTE.test(text)) return true;
    if(detectarCodigo(text)) return true;
    return _AVERIA_DEBIL.test(text) && !!_familiaDelTexto(text);
  }

  function _familiaDelTexto(text){
    // Un producto del catálogo mencionado manda sobre las palabras sueltas.
    const mencion = detectProductMentions(text)[0];
    if(mencion && mencion.subcategoria) return String(mencion.subcategoria).toUpperCase();
    const m = text.toLowerCase();
    for(const fam in _FAMILIA_PALABRAS){
      if(_FAMILIA_PALABRAS[fam].test(m)) return fam;
    }
    for(const fam in _FAMILIA_VAGA){
      if(_FAMILIA_VAGA[fam].test(m)) return fam;
    }
    return null;
  }

  /** Entradas que encajan con lo que describe el cliente, mejor primero. */
  function diagnosticar(text, familia){
    const m = text.toLowerCase();
    const fam = familia || _familiaDelTexto(text);
    const puntuadas = [];
    for(const d of DIAGNOSTICO){
      if(fam && d.familia !== fam) continue;
      let n = 0;
      d.sintomas.forEach(rx => { if(rx.test(m)) n++; });
      if(n === 0) continue;
      // Casar TODOS los grupos de síntomas pesa más que casar uno: distingue
      // "se apaga con la nevera" de un "se apaga" genérico.
      if(n === d.sintomas.length) n += 2;
      if(!fam) n -= 1;   // sin saber el aparato, menos confianza
      puntuadas.push({ d: d, n: n });
    }
    puntuadas.sort((a, b) => b.n - a.n);
    return puntuadas.map(x => x.d);
  }

  // ── Códigos concretos de cada marca ─────────────────────────
  // No van en este archivo a propósito: se copian de los manuales y cambian
  // con cada modelo. Se bajan solo cuando alguien pregunta por una avería.
  let _CODIGOS = null, _codigosPedidos = false;

  function _cargarCodigos(){
    if(_codigosPedidos) return;
    _codigosPedidos = true;
    // Relativa, igual que productos.json y resenas-cache.json: el chat solo
    // se carga desde index.html, en la raíz. Con SITE_URL + '/…' el guard de
    // test_llamadas_vs_reglas la confunde con una llamada a la RTDB.
    fetch('codigos-error.json', { cache: 'force-cache' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { _CODIGOS = (j && j.marcas) || {}; })
      .catch(() => { _CODIGOS = {}; });
  }

  /** "error 04", "F05", "código E3" → el código tal cual lo escribió. */
  /* Roscas de bombilla: «E27» es el casquillo de la «Lámpara Ventilador de
     Techo … E27 (40W)», no el error E27 de un inversor. Con la regla suelta
     [EFP]+cifras, preguntar el precio de esa lámpara abría el guion de avería. */
  const _ROSCAS = /^E(12|14|26|27|40)$/i;
  function detectarCodigo(text){
    const m = text.match(/\b(?:error|err|c[oó]digo|code|falla|fallo)\s*[:#-]?\s*([a-z]?\s?\d{1,3}[a-z]?)\b/i);
    if(m) return m[1].replace(/\s+/g, '').toUpperCase();
    const suelto = text.match(/\b([EFP]\s?-?\s?\d{1,3})\b/i);
    if(!suelto) return null;
    const cod = suelto[1].replace(/\s+/g, '').replace('-', '').toUpperCase();
    if(_ROSCAS.test(cod)) return null;
    // Sin la palabra «error»/«código» delante, un código suelto solo vale si
    // no se está nombrando un producto del catálogo: «lámpara … E27» y
    // «cable P15» no son averías.
    if(detectProductMentions(text).length) return null;
    return cod;
  }

  function buscarCodigo(codigo, familia, texto){
    if(!codigo || !_CODIGOS) return null;
    // El cliente escribe "error 4" y el manual lo imprime "04". Se prueban las
    // dos formas: si no, tener el código en la tabla no serviría de nada.
    const formas = [codigo];
    if(/^\d{1,2}$/.test(codigo)) formas.push(codigo.padStart(2, '0'), String(Number(codigo)));
    // La marca la tiene que haber dicho el cliente. Sin esto se recorría la
    // tabla entera y "mi inversor da error 04" se contestaba con el manual de
    // Powmr a alguien que quizá tiene un Must — que es exactamente lo que este
    // módulo promete no hacer, dicho encima con el nombre de otra marca.
    const _t = normalize(String(texto || ''));
    for(const marca in _CODIGOS){
      if(_t.indexOf(normalize(marca)) === -1) continue;
      const tabla = _CODIGOS[marca] || {};
      for(const forma of formas){
        const entrada = tabla[forma];
        if(entrada && (!familia || !entrada.familia || entrada.familia === familia)){
          return Object.assign({ marca: marca, codigo: forma }, entrada);
        }
      }
    }
    return null;
  }

  R.diagnostico = (text) => {
    _cargarCodigos();
    const familia = _familiaDelTexto(text);
    const codigo = detectarCodigo(text);
    const hallazgos = diagnosticar(text, familia);

    // Un código concreto que sí tenemos en el manual manda sobre el síntoma.
    const delManual = buscarCodigo(codigo, familia, text);
    if(delManual){
      let body = `⚠️ <strong>Código ${escapeHtml(delManual.codigo)}</strong> · ${escapeHtml(delManual.marca)}\n\n`;
      body += `${escapeHtml(delManual.significa || '')}\n\n`;
      (delManual.pasos || []).forEach((p, i) => { body += `${i + 1}. ${p}\n`; });
      body += `\n¿Se resolvió? Si no, escríbeme y lo vemos.`;
      return { response: body, quickReplies: ['💬 WhatsApp', '📦 Ver productos'] };
    }

    if(!hallazgos.length){
      // Aquí es donde se decide no inventar. Un significado sacado de otra
      // marca puede costarle el equipo al cliente.
      let body = `🔧 <strong>Vamos a ver qué le pasa</strong>\n\n`;
      const _marcaDicha = codigo && _CODIGOS
        ? Object.keys(_CODIGOS).find(mk => normalize(text).indexOf(normalize(mk)) !== -1)
        : null;
      if(codigo && _marcaDicha){
        // Sí tenemos el manual de esa marca; lo que falta es ese código.
        body += `Veo el código <code>${escapeHtml(codigo)}</code>. Tengo el manual de <strong>${escapeHtml(_marcaDicha)}</strong>, pero ese código no está en él y no me lo voy a inventar. Dime el <strong>modelo exacto</strong> y qué hace el equipo, y lo vemos.\n\n`;
      } else if(codigo && _CODIGOS){
        body += `Veo el código <code>${escapeHtml(codigo)}</code>, pero no tengo el manual de esa marca, y los códigos no significan lo mismo en dos fabricantes distintos. Prefiero no adivinarlo: en eléctrica una suposición puede costarte el equipo. Dime <strong>marca y modelo</strong> y te lo confirmo.\n\n`;
      } else if(codigo){
        // La tabla todavía se está bajando. Decir "no tengo el manual" aquí
        // sería mentir por una carrera de carga, no por falta del dato.
        body += `Veo el código <code>${escapeHtml(codigo)}</code>. Dime <strong>marca y modelo</strong> del equipo y te lo confirmo — el mismo número significa cosas distintas en cada fabricante y no quiero adivinarlo.\n\n`;
      }
      body += `Cuéntame estas tres cosas y te digo qué es:\n`;
      body += `• Qué aparato es (inversor, controlador, router, cámara, batería)\n`;
      body += `• Qué hace exactamente: ¿pita?, ¿parpadea alguna luz?, ¿se apaga solo?\n`;
      body += `• Qué tenías conectado cuando pasó\n\n`;
      body += `Por ejemplo: <em>"mi inversor pita y tiene la luz roja encendida"</em>.\n\n`;
      body += `Si prefieres, mándame marca y modelo por WhatsApp con una foto de la pantalla y lo miro yo.`;
      return { response: body, quickReplies: ['💬 WhatsApp', '📦 Ver productos'] };
    }

    const d = hallazgos[0];
    let body = '';

    // Si preguntó por un código que no tenemos, eso va PRIMERO. Encabezar con
    // el síntoma más probable presentaría una deducción como si fuera la
    // lectura de su código, que es justo lo que este módulo no debe hacer.
    if(codigo){
      body += `🔍 <strong>El código ${escapeHtml(codigo)} no lo tengo</strong>\n\n`;
      body += `Ese número significa cosas distintas en cada fabricante y no tengo el manual de tu modelo. No te lo traduzco a ciegas: en eléctrica, el significado de otra marca puede costarte el equipo.\n\n`;
      body += `Ahora bien, por lo que me cuentas lo más probable es <em>${escapeHtml(d.titulo.toLowerCase())}</em> — deducido de los síntomas, no leído de tu código:\n\n`;
    } else {
      body += (d.urgente ? '🚨' : '🔧') + ` <strong>${escapeHtml(d.titulo)}</strong>\n\n`;
    }

    body += `${d.significa}\n\n`;
    body += `<strong>Qué hacer:</strong>\n`;
    d.pasos.forEach((p, i) => { body += `${i + 1}. ${p}\n`; });

    if(hallazgos[1]){
      body += `\nSi no era eso, lo siguiente más probable es <em>${escapeHtml(hallazgos[1].titulo.toLowerCase())}</em>.`;
    }
    if(codigo){
      body += `\n\nMándame marca y modelo exactos y te confirmo qué es el ${escapeHtml(codigo)} de verdad.`;
    }
    body += `\n\n⚠️ <em>No abras el aparato</em>: además del riesgo, abrirlo anula la garantía. Si con esto sigue igual, escríbeme y lo vemos.`;

    return {
      response: body,
      products: familia
        ? PRODUCTOS.filter(p => (p.subcategoria || '').toUpperCase() === familia && p.stock > 0).slice(0, 2)
        : [],
      quickReplies: ['💬 WhatsApp', '🔧 Sigue igual', '📦 Ver productos']
    };
  };

  // ════════════════════════════════════════════════════════════
  //  ARMADO DE SISTEMAS (estructura) + COTIZACIÓN IMPRIMIBLE
  // ════════════════════════════════════════════════════════════
  // Los tres armadores (solar, seguridad, internet) recorrían el catálogo con
  // el mismo bucle copiado tres veces, y sólo conservaban una lista plana de
  // productos: el rol que cumplía cada uno ("Batería", "Inversor") se perdía
  // al pintar el texto. La cotización necesita justo ese dato, así que el
  // recorrido se hace una sola vez aquí y devuelve la estructura.
  function _armarSistema(sis){
    const grupos = (sis.componentes || []).map(comp => {
      const prods = PRODUCTOS.filter(p =>
        _enSubcat(p, comp.subcat) && p.stock > 0 &&
        // Una batería de carro es de ARRANQUE (corriente alta unos segundos)
        // y se muere en semanas descargándose a diario con un panel; y una
        // estación de energía no es «una batería», es el sistema entero.
        // Ninguna de las dos cabe en el hueco «Batería» de un sistema solar.
        !(comp.subcat === 'BATERÍAS' && (_esBateriaArranque(p) || _estacionDatos(p)))
      ).slice(0, 2);
      // "Agotado" y "no lo vendemos" no son lo mismo, y decir lo primero
      // cuando pasa lo segundo promete que vuelve algo que nunca estuvo:
      // de PANELES SOLARES no hay ni uno en el catálogo, ni agotado.
      const enCatalogo = PRODUCTOS.some(p => _enSubcat(p, comp.subcat));
      return {
        rol: comp.rol,
        subcat: comp.subcat,
        enCatalogo: enCatalogo,
        // min:0 marca los componentes que el propio catálogo describe como
        // "(opcional)". No entran en el total: cotizar como obligatorio algo
        // que el cliente puede no llevar infla el precio y quema la confianza.
        cantidad: Math.max(1, comp.min || 0),
        opcional: (comp.min || 0) === 0,
        prods: prods
      };
    });
    return { nombre: sis.nombre, presupuesto: sis.presupuesto, grupos: grupos };
  }

  /* ── Estaciones de energía todo en uno (BLUETTI, EcoFlow…) ──
     Traen dentro batería, inversor y controlador solar. Sumarles otra
     batería y otro controlador —lo que Max hacía, porque el AC180 está en
     la subcategoría BATERÍAS— es una propuesta que cualquier instalador
     tacha. Se reconocen por sus DATOS (capacidad en Wh y salida AC en W en
     la ficha), no por la marca: así una nueva entra sola. */
  function _esBateriaArranque(p){
    return /automotriz|arranque|\bcarro\b|\bauto\b|\bmoto\b/i.test(p && p.nombre || '');
  }
  function _num(t){ return parseFloat(String(t).replace(/\./g, '').replace(',', '.')); }
  function _estacionDatos(p){
    // La ficha viaja en el producto original (_orig): la copia normalizada no la lleva.
    const ficha = p && (Array.isArray(p.ficha) ? p.ficha : (p._orig && Array.isArray(p._orig.ficha) ? p._orig.ficha : null));
    if(!ficha) return null;
    const val = re => { const f = ficha.find(x => x && re.test(String(x.k || ''))); return f ? String(f.v || '') : ''; };
    const capT = val(/capacidad/i), salT = val(/potencia de salida|salida ac/i);
    const mWh = capT.match(/(\d[\d.,]*)\s*wh\b/i), mW = salT.match(/(\d[\d.,]*)\s*w\b/i);
    if(!mWh || !mW) return null;
    const wh = _num(mWh[1]), w = _num(mW[1]);
    if(!(wh > 0) || !(w > 0)) return null;
    const entT = val(/entrada|carga/i);
    const mSol = entT.match(/solar[^)]*?(\d[\d.,]*)\s*w\b/i);
    const mRango = entT.match(/(\d+)\s*v\s*[-–]\s*(\d+)\s*v/i);
    return { wh: wh, w: w, solarW: mSol ? _num(mSol[1]) : 0, rango: mRango ? mRango[1] + '–' + mRango[2] + ' V' : '' };
  }
  /** La estación en stock que da al menos `minW`, la más barata. */
  function _estacionSolar(minW){
    return PRODUCTOS.filter(p => p.stock > 0)
      .map(p => ({ p: p, d: _estacionDatos(p) }))
      .filter(x => x.d && x.d.w >= (minW || 0))
      .sort((a, b) => (a.p.precio || 0) - (b.p.precio || 0))[0] || null;
  }
  function _miles(n){ return Math.round(n).toLocaleString('es-ES').replace(/,/g, '.'); }

  /** Sistema solar con una estación: ella hace de batería + inversor +
   *  controlador; lo único que falta son los paneles. Lo que no hay se dice. */
  function _solarConEstacion(sis, est, text){
    const d = est.d, p = est.p;
    const todosPaneles = PRODUCTOS.filter(x => _esPanelSolar(x) && x.stock > 0);
    // Un panel que da más vatios que la entrada solar de la estación no se
    // conecta a ella: se dice, no se recomienda.
    const demasiado = x => d.solarW && _panelW(x) > d.solarW;
    const paneles = todosPaneles.filter(x => !demasiado(x)).slice(0, 2);
    const panelesGrandes = todosPaneles.filter(demasiado);
    const panelesEnCatalogo = PRODUCTOS.some(x => _esPanelSolar(x));
    const rolPaneles = 'Paneles solares' + (d.solarW ? ` (hasta ${_miles(d.solarW)} W en total${d.rango ? ', entrada ' + d.rango : ''})` : '');
    const armado = {
      nombre: sis.nombre, presupuesto: null,
      grupos: [
        { rol: 'Estación de energía (batería + inversor + controlador)', subcat: 'ESTACION', enCatalogo: true, cantidad: 1, opcional: false, prods: [p] },
        { rol: rolPaneles, subcat: 'PANELES SOLARES', enCatalogo: panelesEnCatalogo, cantidad: 1, opcional: false, prods: paneles },
      ]
    };
    let body = `☀️ <strong>${sis.nombre}</strong>\n\n`;
    body += `El <strong>${escapeHtml(p.nombre)}</strong> lo resuelve en un solo equipo: guarda <strong>${_miles(d.wh)} Wh</strong> y da <strong>${_miles(d.w)} W</strong>`
      + (d.solarW ? `, y trae el controlador solar dentro (hasta ${_miles(d.solarW)} W de paneles)` : '')
      + `. <strong>No necesitas batería, inversor ni controlador aparte.</strong>\n\n`;
    body += `📋 <strong>Tu sistema:</strong>\n\n`;
    body += `<strong>Estación de energía:</strong>\n• ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n\n`;
    if(paneles.length){
      body += `<strong>${rolPaneles}:</strong>\n`;
      paneles.forEach(x => { body += `• ${escapeHtml(x.nombre)} — ${fmtP(x)} · <em>${stockText(x)}</em>\n`; });
      body += '\n';
    } else {
      if(panelesGrandes.length){
        const g = panelesGrandes[0];
        body += `<strong>${rolPaneles}:</strong> tengo el <strong>${escapeHtml(g.nombre)}</strong> (${_panelW(g)} W), pero da más de lo que admite la entrada solar de esta estación (${_miles(d.solarW)} W): <strong>no lo conectes a ella</strong>. Mientras, la estación se carga en la corriente.\n\n`;
      } else {
        body += `<strong>${rolPaneles}:</strong> <em style="color:#ff8888">${panelesEnCatalogo ? 'Agotados ahora mismo' : 'No los tengo ahora'}</em>. Mientras, la estación se carga en la corriente; con paneles, también con el sol.\n\n`;
      }
    }
    // La autonomía no se inventa: depende de lo que el cliente conecte.
    body += /\b(refri|refrigerador|nevera|frio)\b/i.test(text || '')
      ? `⏱️ ¿Cuántos <strong>watts</strong> dice la etiqueta de tu refri? Con eso te digo cuántas horas te dura (${_miles(d.wh)} Wh de batería).`
      : `⏱️ Dime qué vas a conectar y cuántos <strong>watts</strong> gasta cada cosa, y te digo cuántas horas te dura (${_miles(d.wh)} Wh de batería).`;
    const notas = `La estación incluye batería (${_miles(d.wh)} Wh), inversor (${_miles(d.w)} W) y controlador solar${d.solarW ? ' (hasta ' + _miles(d.solarW) + ' W de paneles' + (d.rango ? ', ' + d.rango : '') + ')' : ''}: no hace falta batería, inversor ni controlador aparte.`;
    _ULTIMO_SISTEMA = { armado: armado, notas: notas };
    return {
      response: body,
      products: [p].concat(paneles).slice(0, 4),
      quickReplies: ['📄 Descargar cotización', '⏱️ Calcular autonomía', '💬 WhatsApp']
    };
  }

  /** El texto de componentes, idéntico al que pintaban los tres armadores. */
  function _sistemaCuerpo(armado, mostrarAgotados){
    let body = '';
    for(const g of armado.grupos){
      if(g.prods.length > 0){
        body += `<strong>${g.rol}:</strong>\n`;
        g.prods.forEach(p => {
          body += `• ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`;
        });
        body += '\n';
      } else if(mostrarAgotados){
        body += g.enCatalogo
          ? `<strong>${g.rol}:</strong> <em style="color:#ff8888">Agotado ahora mismo</em>. Avísame por WhatsApp cuando vuelve.\n\n`
          : `<strong>${g.rol}:</strong> <em style="color:#ffb347">No lo vendemos</em>. Esta pieza la pones tú o la buscamos aparte — el resto del sistema sí te lo armo.\n\n`;
      }
    }
    return body;
  }

  function _sistemaProductos(armado){
    const out = [];
    armado.grupos.forEach(g => out.push(...g.prods));
    return out;
  }

  /** Capacidad real de una batería, o null si el producto no la declara.
   *  A diferencia de R.autonomia — que asume 100Ah × 12V para poder dar
   *  igualmente una respuesta aproximada en el chat — aquí NO se inventa
   *  nada: la cotización es un papel que el cliente le enseña a un
   *  instalador, y un número supuesto ahí no se lee como estimación, se lee
   *  como dato. Sólo cuenta "Ah" escrito con esas letras: el "(75A)" del
   *  nombre de una batería de auto puede ser corriente de arranque, no
   *  capacidad, y confundirlos exagera la autonomía casi un tercio. */
  function _capacidadBateria(p){
    if(!p) return null;
    const _ficha = (p._orig && Array.isArray(p._orig.ficha)) ? p._orig.ficha : [];
    const _txtWh = [p.nombre || ''].concat(p.specs || [])
      .concat(_ficha.map(x => (x && x.k) + ' ' + (x && x.v))).join(' ');
    const _mWh = _txtWh.match(/(\d[\d.,]*)\s*wh\b/i);
    if(_mWh){
      const wh = _num(_mWh[1]);
      if(wh > 0) return { ah: null, v: null, wh: Math.round(wh) };
    }
    const texto = [p.nombre || ''].concat(p.specs || []).join(' ');
    const mAh = texto.match(/(\d+(?:[.,]\d+)?)\s*ah\b/i);
    const mV  = texto.match(/(\d+(?:[.,]\d+)?)\s*v\b/i);
    if(!mAh || !mV) return null;
    const ah = parseFloat(mAh[1].replace(',', '.'));
    const v  = parseFloat(mV[1].replace(',', '.'));
    if(!(ah > 0) || !(v > 0)) return null;
    return { ah: ah, v: v, wh: Math.round(ah * v) };
  }

  // Consumos de referencia para justificar la autonomía en el papel. Son los
  // mismos que usa el cálculo del chat, para que no digan cosas distintas.
  const _ESCENARIOS = [
    { nombre: 'Nevera', w: 150 },
    { nombre: 'TV + 3 bombillas LED', w: 110 },
    { nombre: 'Ventilador + 2 bombillas LED', w: 70 }
  ];

  function _fechaLarga(d){
    const meses = ['enero','febrero','marzo','abril','mayo','junio','julio',
                   'agosto','septiembre','octubre','noviembre','diciembre'];
    return d.getDate() + ' de ' + meses[d.getMonth()] + ' de ' + d.getFullYear();
  }

  function _folio(d){
    const dosCifras = n => String(n).padStart(2, '0');
    return 'TM-' + d.getFullYear() + dosCifras(d.getMonth() + 1) + dosCifras(d.getDate()) +
           '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function _horasTexto(h){
    if(!(h > 0)) return '—';
    return h < 1 ? Math.round(h * 60) + ' min' : (h.toFixed(1).replace('.', ',') + ' h');
  }

  /** Documento HTML completo y autónomo de la propuesta técnica.
   *  Sin <script>, sin fuentes externas y sin imágenes remotas: se imprime
   *  desde el navegador tal cual, también sin conexión. */
  function cotizacionHTML(armado, notas){
    const hoy = new Date();
    const esc = escapeHtml;
    let total = 0;
    let hayFaltantes = false;

    const filas = armado.grupos.map(g => {
      const p = g.prods[0];
      if(!p){
        if(!g.opcional) hayFaltantes = true;
        // Un componente que no vendemos no es un componente agotado: en una
        // propuesta por escrito, "sin existencia" se lee como "ya vuelve".
        const motivo = (g.enCatalogo === false)
          ? 'No forma parte de nuestro catálogo — lo aporta el cliente o se busca aparte'
          : 'Sin existencia en este momento — a confirmar por WhatsApp';
        return `<tr class="sin-stock">
          <td>${esc(g.rol)}</td>
          <td colspan="4">${motivo}</td>
        </tr>`;
      }
      const subtotal = (Number(p.precio) || 0) * g.cantidad;
      if(!g.opcional) total += subtotal;
      const alt = g.prods[1]
        ? `<div class="alt">Alternativa: ${esc(g.prods[1].nombre)} — ${fmtP(g.prods[1])}</div>`
        : '';
      const faltaStock = p.stock < g.cantidad
        ? `<div class="aviso">Quedan ${p.stock} en existencia de ${g.cantidad === 1 ? 'la unidad necesaria' : 'las ' + g.cantidad + ' necesarias'}</div>`
        : '';
      return `<tr${g.opcional ? ' class="opcional"' : ''}>
        <td>${esc(g.rol)}${g.opcional ? '<span class="tag">opcional</span>' : ''}</td>
        <td><a href="${esc(productUrl(p))}">${esc(p.nombre)}</a>${alt}${faltaStock}</td>
        <td class="num">${g.cantidad}</td>
        <td class="num">${fmtP(p)}</td>
        <td class="num">${g.opcional ? '—' : fmtUSD(subtotal)}</td>
      </tr>`;
    }).join('\n');

    // Autonomía: sólo si alguna batería del sistema declara su capacidad.
    let bloqueAutonomia = '';
    const grupoBat = armado.grupos.find(g => g.subcat === 'BATERÍAS' && g.prods.length);
    if(grupoBat){
      const bat = grupoBat.prods[0];
      const cap = _capacidadBateria(bat);
      if(cap){
        const whBanco = cap.wh * grupoBat.cantidad;
        // Se descuenta la profundidad de descarga y el rendimiento del
        // inversor. Dar los Wh brutos como si fueran aprovechables es el
        // error clásico de estas hojas y deja al cliente a mitad de noche.
        const util = Math.round(whBanco * 0.8 * 0.85);
        const filasAut = _ESCENARIOS.map(e =>
          `<tr><td>${esc(e.nombre)}</td><td class="num">${e.w} W</td>` +
          `<td class="num">${_horasTexto(util / e.w)}</td></tr>`
        ).join('\n');
        bloqueAutonomia = `
        <section class="bloque">
          <h2>Cálculo de autonomía</h2>
          <p class="formula">
            ${esc(bat.nombre)} · ${cap.ah} Ah × ${cap.v} V = <strong>${cap.wh.toLocaleString('es-ES')} Wh</strong>
            ${grupoBat.cantidad > 1 ? ` × ${grupoBat.cantidad} unidades = <strong>${whBanco.toLocaleString('es-ES')} Wh</strong>` : ''}
          </p>
          <p class="nota">
            De esa capacidad no se aprovecha todo: se calcula sobre el
            <strong>80&nbsp;%</strong> de descarga útil (descargar por debajo acorta
            mucho la vida de la batería) y un <strong>85&nbsp;%</strong> de rendimiento
            del inversor. Energía real disponible: <strong>${util.toLocaleString('es-ES')} Wh</strong>.
          </p>
          <table class="tabla">
            <thead><tr><th>Equipo conectado</th><th class="num">Consumo</th><th class="num">Autonomía</th></tr></thead>
            <tbody>${filasAut}</tbody>
          </table>
          <p class="nota">
            Las neveras y los aires acondicionados arrancan pidiendo 3–4 veces su
            consumo normal. El inversor debe aguantar ese pico, no sólo el consumo
            continuo, o se apagará cada vez que el compresor arranque.
          </p>
        </section>`;
      } else {
        bloqueAutonomia = `
        <section class="bloque">
          <h2>Cálculo de autonomía</h2>
          <p class="nota">
            La batería seleccionada (${esc(bat.nombre)}) no declara su capacidad en
            amperios-hora, así que <strong>no se calcula la autonomía aquí</strong>:
            estimarla sin ese dato daría un número que parece medido y no lo está.
            Escríbenos por WhatsApp con el modelo exacto y te lo calculamos.
          </p>
        </section>`;
      }
    }

    const totalMN = fmtMN(total);
    const notasHTML = (notas && String(notas).trim())
      ? `<section class="bloque"><h2>Notas técnicas</h2><p>${esc(notas)}</p></section>`
      : '';

    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Propuesta técnica — ${esc(armado.nombre)} — TiendaMax</title>
<style>
  :root{ --coral:#FF6A1F; --tinta:#1a1512; --suave:#6b625c; --linea:#e2ddd8; }
  *{ box-sizing:border-box; }
  body{
    margin:0; padding:32px 24px 64px;
    font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    color:var(--tinta); background:#fff;
    max-width:820px; margin-inline:auto;
  }
  h1{ font-size:25px; line-height:1.2; margin:0 0 4px; text-wrap:balance; }
  h2{ font-size:16px; margin:0 0 10px; letter-spacing:.02em; text-transform:uppercase; color:var(--coral); }
  a{ color:inherit; }
  .cab{ display:flex; justify-content:space-between; align-items:flex-start; gap:24px;
        border-bottom:3px solid var(--coral); padding-bottom:14px; margin-bottom:22px; }
  .marca{ font-size:22px; font-weight:800; letter-spacing:-.02em; }
  .marca span{ color:var(--coral); }
  .marca small{ display:block; font-size:11px; font-weight:600; letter-spacing:.14em;
                text-transform:uppercase; color:var(--suave); margin-top:3px; }
  .folio{ text-align:right; font-size:12px; color:var(--suave); white-space:nowrap; }
  .folio b{ display:block; font-size:13px; color:var(--tinta); letter-spacing:.04em; }
  .presu{ color:var(--suave); margin:0 0 24px; }
  .bloque{ margin:0 0 26px; break-inside:avoid; }
  .tabla{ width:100%; border-collapse:collapse; font-size:14px; }
  .tabla th{ text-align:left; font-size:11px; letter-spacing:.08em; text-transform:uppercase;
             color:var(--suave); border-bottom:1px solid var(--linea); padding:0 8px 7px; }
  /* Sin esto los encabezados quedan a la izquierda sobre columnas de cifras
     alineadas a la derecha: .tabla th gana por especificidad a .num. */
  .tabla th.num{ text-align:right; }
  .bloque .nota + .tabla{ margin-top:16px; }
  .tabla td{ border-bottom:1px solid var(--linea); padding:9px 8px; vertical-align:top; }
  .tabla td:first-child{ font-weight:600; width:26%; }
  .num{ text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .alt, .aviso{ font-size:12px; color:var(--suave); margin-top:3px; }
  .aviso{ color:#b4540f; }
  .sin-stock td{ color:var(--suave); font-style:italic; }
  .opcional td:first-child{ font-weight:500; }
  .tag{ display:inline-block; margin-left:6px; padding:1px 6px; border-radius:99px;
        background:#f1ece7; color:var(--suave); font-size:10px; font-weight:700;
        letter-spacing:.06em; text-transform:uppercase; font-style:normal; }
  .total{ display:flex; justify-content:flex-end; gap:18px; align-items:baseline;
          margin-top:14px; padding-top:12px; border-top:2px solid var(--tinta); }
  .total .cifra{ font-size:23px; font-weight:800; font-variant-numeric:tabular-nums; }
  .total .mn{ font-size:13px; color:var(--suave); }
  .formula{ font-size:16px; margin:0 0 8px; }
  .nota{ font-size:13px; color:var(--suave); margin:8px 0 0; }
  .pie{ margin-top:34px; padding-top:14px; border-top:1px solid var(--linea);
        font-size:12px; color:var(--suave); }
  .pie b{ color:var(--tinta); }
  /* Abajo y no arriba: en la esquina superior tapaba el folio y la fecha. */
  .tm-print{ position:fixed; bottom:16px; right:16px; padding:11px 18px; border:0;
             border-radius:99px; background:var(--coral); color:#fff; font:inherit;
             font-weight:700; font-size:14px; cursor:pointer;
             box-shadow:0 4px 14px rgba(0,0,0,.18); }
  @media print{
    body{ padding:0; max-width:none; font-size:12pt; }
    .tm-print{ display:none; }
    a{ text-decoration:none; }
    .bloque, tr{ break-inside:avoid; }
  }
  @page{ margin:16mm; }
</style>
</head>
<body>
<button class="tm-print" onclick="window.print()">Imprimir o guardar en PDF</button>

<header class="cab">
  <div class="marca">Tienda<span>Max</span><small>Propuesta técnica</small></div>
  <div class="folio"><b>${esc(_folio(hoy))}</b>${esc(_fechaLarga(hoy))}</div>
</header>

<h1>${esc(armado.nombre)}</h1>
${armado.presupuesto ? `<p class="presu">Rango de presupuesto de referencia: <strong>${esc(armado.presupuesto)}</strong></p>` : ''}

<section class="bloque">
  <h2>Componentes</h2>
  <table class="tabla">
    <thead><tr>
      <th>Función en el sistema</th><th>Producto</th>
      <th class="num">Cant.</th><th class="num">Precio</th><th class="num">Subtotal</th>
    </tr></thead>
    <tbody>${filas}</tbody>
  </table>
  <div class="total">
    <span>Total de lo disponible hoy</span>
    <span class="cifra">${fmtUSD(total)}</span>
    ${totalMN ? `<span class="mn">≈ ${esc(totalMN)}</span>` : ''}
  </div>
  <p class="nota">
    El total suma sólo los componentes obligatorios que están en existencia hoy.
    Los marcados como opcionales y los que aparecen sin existencia
    ${hayFaltantes ? '— que sí hacen falta para que el sistema funcione — ' : ''}
    quedan fuera de esa cifra.
  </p>
</section>

${bloqueAutonomia}
${notasHTML}

<footer class="pie">
  <p><b>Pedidos y consultas:</b> WhatsApp +${esc(WHATSAPP)} · ${esc(SITE_URL)}</p>
  <p>
    Precios en USD, ${esc(_fechaLarga(hoy))}. Sujetos a cambio y a existencia en el
    momento del pedido. Esta propuesta es orientativa: la instalación eléctrica
    debe revisarla un técnico calificado.
  </p>
</footer>
</body>
</html>`;
  }

  /** Abre la propuesta en una pestaña nueva, lista para imprimir o guardar
   *  en PDF con el propio navegador. Nada de librerías de PDF: en 3G cubano
   *  bajar medio mega para maquetar una hoja no se justifica, y el diálogo
   *  del sistema ya ofrece "Guardar como PDF" en Android y en iPhone. */
  function abrirCotizacion(){
    if(!_ULTIMO_SISTEMA){
      addMessageTyped(`Primero arma un sistema y te preparo la propuesta. Prueba con <em>"arma un sistema solar básico"</em>.`, 'bot');
      renderQuickReplies(['☀️ Armar sistema solar','🔒 Kit de seguridad','💬 WhatsApp']);
      return;
    }
    const html = cotizacionHTML(_ULTIMO_SISTEMA.armado, _ULTIMO_SISTEMA.notas);
    let win = null;
    try { win = window.open('', '_blank'); } catch(e){}
    if(win && win.document){
      win.document.open();
      win.document.write(html);
      win.document.close();
      addMessageTyped(`📄 Te abrí la <strong>propuesta técnica</strong> en otra pestaña. Ahí tienes el botón para <em>imprimirla o guardarla en PDF</em> y enviarla por correo.`, 'bot');
    } else {
      // Bloqueador de ventanas emergentes: en vez de perder el documento, se
      // ofrece como descarga directa, que no lo bloquea nadie.
      try {
        const url = URL.createObjectURL(new Blob([html], {type:'text/html'}));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'propuesta-tiendamax.html';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        addMessageTyped(`📄 Tu navegador bloqueó la pestaña nueva, así que te <strong>descargué la propuesta</strong>. Ábrela y usa el botón de imprimir para guardarla en PDF.`, 'bot');
      } catch(e){
        addMessageTyped(`No pude abrir la propuesta desde aquí. Escríbeme por WhatsApp y te la mando yo mismo.`, 'bot');
      }
    }
    renderQuickReplies(['💬 WhatsApp','🆚 Comparar inversores','📦 Ver más productos']);
  }

  // Lo último que armó el cliente, para que el botón de cotizar sepa de qué
  // sistema hablar sin tener que volver a interpretar la frase original.
  let _ULTIMO_SISTEMA = null;

  // ════════════════════════════════════════════════════════════
  //  SISTEMA SOLAR COMPLETO
  // ════════════════════════════════════════════════════════════
  R.apagones = () => {
    const en = PRODUCTOS.filter(p => p.stock > 0 && p.categoria === 'ENERGIA');
    const porPrecio = (a, b) => (a.precio || 0) - (b.precio || 0);
    const estacion = en.filter(p => _estacionDatos(p)).sort(porPrecio)[0];
    const bateria = en.filter(p => !_estacionDatos(p) && !_esBateriaArranque(p) && /bater/i.test(p.subcategoria || '')).sort(porPrecio)[0];
    const panel = en.filter(p => _esPanelSolar(p)).sort(porPrecio)[0];
    const todos = [estacion, bateria, panel].filter(Boolean);
    // Presupuesto del cliente («para el apagón con $200»): antes se ofrecía
    // el BLUETTI de $620. Solo se muestra lo que cabe en lo que dijo.
    const pres = _context.presupuesto || null;
    const prods = pres ? todos.filter(p => (p.precio || 0) <= pres) : todos;
    if(!prods.length){
      if(todos.length && pres){
        const barato = todos.slice().sort(porPrecio)[0];
        return { response: `🔌 Para los apagones lo que sirve es una estación de energía, o batería con inversor. Con tu presupuesto de $${pres} no alcanza para lo que tengo ahora: lo más barato es ${escapeHtml(String(barato.nombre).split('|')[0].trim())} — ${fmtP(barato)}. Si puedes estirarte un poco, escríbenos por WhatsApp y te armamos algo.`,
                 quickReplies: ['💬 WhatsApp','📦 Categorías'] };
      }
      return { response: `🔌 Para los apagones lo que sirve es una estación de energía, o batería con inversor. Ahora mismo no tengo ninguno disponible: escríbenos por WhatsApp y te avisamos en cuanto entre.`,
               quickReplies: ['💬 WhatsApp','📦 Categorías'] };
    }
    let body = `🔌 <strong>Para los apagones hay dos caminos:</strong>\n\n`;
    body += `• <strong>Una estación de energía portátil:</strong> batería e inversor en un solo equipo, lo enchufas y ya.\n`;
    body += `• <strong>Armar un sistema:</strong> batería + inversor, y un panel solar si quieres recargar con el sol.\n\n`;
    body += pres ? `Con tu presupuesto de $${pres}, esto es lo que cabe:\n\n` : `Esto es lo que tengo disponible ahora:\n\n`;
    prods.forEach((p, i) => { body += `<strong>${i+1}.</strong> ${escapeHtml(String(p.nombre).split('|')[0].trim())} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`; });
    if(pres && todos.length > prods.length){
      const fuera = todos.filter(p => (p.precio || 0) > pres);
      body += `\nSe pasan de tu presupuesto: ${fuera.map(p => `${escapeHtml(String(p.nombre).split('|')[0].trim())} (${fmtP(p)})`).join(', ')}.`;
    }
    body += `\n¿Qué quieres mantener encendido: <strong>solo luces y el celular</strong>, o <strong>también nevera y ventilador</strong>? Con eso te armo lo que te conviene.`;
    return { response: body, products: prods, quickReplies: ['💡 Sistema solar básico','🧊 Sistema solar mediano','💬 WhatsApp'] };
  };

  R.sistemaSolar = (text) => {
    const m = text.toLowerCase();
    let tamano = 'solar mediano';
    if(/\bb[aá]sico|peque[ñn]o|barato|luz|carga.*celular|solo.*celular\b/.test(m)) tamano = 'solar basico';
    else if(/\bcompleto|grande|casa completa|aire acondicionado|todo|potente\b/.test(m)) tamano = 'solar completo';

    const sis = SISTEMAS[tamano];
    // Básico y mediano caben en una estación todo en uno si hay alguna en
    // stock (mediano pide 1000 W para la nevera). La casa completa no.
    if(tamano !== 'solar completo'){
      const est = _estacionSolar(tamano === 'solar mediano' ? 1000 : 0);
      if(est) return _solarConEstacion(sis, est, text);
    }
    const armado = _armarSistema(sis);
    armado.presupuesto = null;   // el rango fijo era inventado; manda el total real
    let body = `☀️ <strong>${sis.nombre}</strong>\n`;
    if(tamano === 'solar completo' && !/aire|split|casa completa/.test(m))
      body += `Ojo: «completo» depende de lo que quieras encender; no te asumo un aire acondicionado sin que me lo digas. Dime tus equipos y watts y te lo armo a tu medida.\n`;
    body += _lineaTotalSistema(armado);
    body += `📋 <strong>Componentes necesarios:</strong>\n\n`;
    body += _sistemaCuerpo(armado, true);
    { const gInv = armado.grupos.find(g => g.subcat === 'INVERSORES');
      const inv = gInv && gInv.prods[0];
      if(inv && /onda pura/.test(gInv.rol) && _ondaDe(inv) === 'modificada')
        body += `⚠️ <strong>Ojo:</strong> el inversor disponible que te enseño es de <strong>onda modificada</strong> y este sistema pide onda pura: no cumple ese rol tal cual, confírmalo por WhatsApp antes de comprarlo para una nevera.\n\n`;
      if(inv && tamano === 'solar completo' && _voltajeBanco(inv) && _voltajeBanco(inv) < 48)
        body += `⚠️ <strong>Ojo:</strong> ese inversor es de banco ${_voltajeBanco(inv)}V y el banco de este sistema es de 48V: no casan entre sí.\n\n`; }
    body += `🔌 <strong>Compatibilidad:</strong> el panel tiene que casar en voltaje con el controlador, y el inversor con el voltaje de tu banco (12V, 24V o 48V) y con onda pura si va una nevera. La instalación confírmala por WhatsApp: aquí no te la prometo sin saber tu caso.\n\n`;

    let tip;
    if(tamano === 'solar basico'){
      tip = `Para luz y carga de celular, una batería de plomo-ácido de 50Ah basta. Si quieres conectar nevera después, ve por LiFePO4 directamente.`;
    } else if(tamano === 'solar mediano'){
      // Antes decía "6-8 horas". Salían de dividir 1200Wh entre 150W sin
      // descontar nada, y la cotización — que sí descuenta descarga útil y
      // rendimiento del inversor — daba 5,8 h en el mismo documento. Se
      // corrige aquí para que el chat y el papel no se contradigan.
      tip = `Con 100Ah a 12V tienes 1200Wh en el papel, pero descontando la descarga útil de la batería y las pérdidas del inversor cuentas con unas 5-6 horas de nevera (~150W). Inversor onda pura obligatorio para nevera.`;
    } else {
      tip = `Para casa completa necesitas inversor híbrido (carga batería con panel Y con red eléctrica). Sistema 48V es más eficiente que 12V a esta escala.`;
    }
    body += `💡 <strong>Tip de experto:</strong> ` + tip;
    // Ofrecer comparar inversores con todos agotados lleva a una tabla vacía.
    const hayInversores = PRODUCTOS.some(p => (p.subcategoria || '').toUpperCase() === 'INVERSORES' && p.stock > 0);
    body += hayInversores
      ? `\n\n¿Quieres que te arme la <em>comparativa</em> de los inversores disponibles, o prefieres que te calcule la <em>autonomía</em> exacta con tus equipos?`
      : `\n\n¿Te calculo la <em>autonomía</em> con tus equipos?`;

    _ULTIMO_SISTEMA = { armado: armado, notas: tip };

    return {
      response: body,
      products: _sistemaProductos(armado).slice(0,4),
      quickReplies: ['📄 Descargar cotización'].concat(hayInversores ? ['🆚 Comparar inversores'] : [], ['⏱️ Calcular autonomía','💬 WhatsApp']),
      // Un "sí" a una pregunta de dos no elige: Max toma la primera, la
      // comparativa, y lo dice — con la otra opción a un toque.
      siDigoSi: hayInversores ? () => _verSubcat('INVERSORES', '⚡ Va, estos son los <strong>inversores</strong> que tengo (si lo que querías era el cálculo de autonomía, pídemelo y te lo hago):', 'inversores') : () => R.autonomia('autonomia')
    };
  };

  R.sistemaSeguridad = (text) => {
    const m = text.toLowerCase();
    const sis = SISTEMAS['seguridad casa'];
    const armado = _armarSistema(sis);
    armado.presupuesto = null;
    let body = `🔒 <strong>${sis.nombre}</strong>\n`;
    body += _lineaTotalSistema(armado);
    body += `📋 <strong>Componentes recomendados</strong>:\n\n`;
    body += _sistemaCuerpo(armado, false);

    let tip;
    if(/exterior|patio|afuera|calle/.test(m)){
      tip = `Para exterior necesitas cámara con clasificación IP66 (resistente al agua) y visión nocturna. Las cámaras tipo bala son ideales para exteriores.`;
    } else if(/negocio|tienda|comercio|local/.test(m)){
      tip = `Para negocio te conviene un kit con DVR + 4-8 cámaras. Grabación 24/7 sin depender de wifi. Más caro pero más serio.`;
    } else {
      tip = `Para casa basta con 2-3 cámaras wifi (algunas con rosca E27 que instalas en segundos) + la app del celular. Si quieres sumar cerradura biométrica, mejor.`;
    }
    body += `💡 <strong>Tip de experto:</strong> ` + tip;
    body += `\n\n¿Quieres que te <em>compare las cámaras</em> disponibles, o prefieres ver <em>opciones por presupuesto</em>?`;

    _ULTIMO_SISTEMA = { armado: armado, notas: tip };

    return {
      response: body,
      products: _sistemaProductos(armado).slice(0,4),
      quickReplies: ['📄 Descargar cotización','🆚 Comparar cámaras','💬 WhatsApp','⏱️ Ver alternativas'],
      siDigoSi: () => _verSubcat('CÁMARAS', '📹 Va, estas son las <strong>cámaras</strong> que tengo (si preferías filtrarlas por precio, dime tu presupuesto):', 'cámaras')
    };
  };

  R.sistemaInternet = (text) => {
    const m = text.toLowerCase();
    const esFinca = /\bfinca|casa de campo|zona rural|campo|monte|lejos\b/.test(m);
    const sis = esFinca ? SISTEMAS['internet finca'] : SISTEMAS['internet casa'];
    const armado = _armarSistema(sis);
    armado.presupuesto = null;
    let body = `📶 <strong>${sis.nombre}</strong>\n`;
    body += _lineaTotalSistema(armado);
    body += `📋 <strong>Componentes recomendados</strong>:\n\n`;
    body += _sistemaCuerpo(armado, false);

    let tip;
    if(esFinca){
      tip = `Para finca sin fibra, un router 4G LTE con SIM de ETECSA es la solución. Velocidad depende de la señal celular en tu zona. La antena CPE exterior mejora mucho la recepción si la señal es débil.`;
    } else {
      tip = `Para casa con fibra ETECSA, necesitas router con puerto WAN Gigabit para aprovechar la velocidad. Wi-Fi 6 si tienes 10+ dispositivos, Wi-Fi 5 (AC1200) basta para menos.`;
    }
    body += `💡 <strong>Tip de experto:</strong> ` + tip;
    body += `\n\n¿Quieres que te <em>compare los routers</em>, o prefieres ver <em>qué router tiene puerto WAN</em>?`;

    _ULTIMO_SISTEMA = { armado: armado, notas: tip };

    return {
      response: body,
      products: _sistemaProductos(armado).slice(0,4),
      quickReplies: ['📄 Descargar cotización','🆚 Comparar routers','📖 Qué router tiene puerto WAN','💬 WhatsApp'],
      siDigoSi: () => _verSubcat('ROUTERS', '📶 Va, estos son los <strong>routers</strong> que tengo (si querías saber cuáles traen puerto WAN, pregúntamelo y te lo digo):', 'routers')
    };
  };

  // ════════════════════════════════════════════════════════════
  //  AUTONOMÍA DE BATERÍA
  // ════════════════════════════════════════════════════════════
  R.autonomia = (text) => {
    const m = text.toLowerCase();
    // Detectar equipos mencionados (nevera, aire, ventilador, TV, etc.)
    const equiposConsumo = {
      'nevera': 150, 'refrigerador': 150,
      'aire acondicionado': 1000, 'aire': 1000, 'split': 1000,
      'ventilador': 50, 'abanico': 50,
      'tv': 80, 'televisor': 80, 'television': 80,
      'bombilla': 10, 'foco': 10, 'lampara': 10, 'luz': 10,
      'celular': 10, 'telefono': 10, 'movil': 10,
      'laptop': 60, 'computadora': 150, 'pc': 150,
      'microondas': 800, 'olla arrocera': 400, 'plancha': 1000,
      'lavadora': 500, 'bombas de agua': 300, 'bomba': 300,
    };
    let equiposDetectados = [];
    for(const [nombre, w] of Object.entries(equiposConsumo)){
      const nombreClean = cleanForMatch(nombre);
      if(cleanForMatch(text).includes(nombreClean)){
        equiposDetectados.push({nombre, w});
      }
    }
    /* «100Ah con 500W»: el cliente ya dio la carga. Manda la suya y no una
       tabla de consumos típicos. */
    const _mW = text.match(/(\d+(?:[.,]\d+)?)\s*(?:w|watts?|vatios?)\b/i);
    const _wExpl = _mW ? parseFloat(_mW[1].replace(',', '.')) : 0;
    if(_wExpl > 0) equiposDetectados = [{ nombre: 'Carga que indicas', w: _wExpl, explicito: true }];
    // Si no detecta equipos, sugerir escenarios
    if(equiposDetectados.length === 0){
      return {
        response: `⏱️ <strong>Cálculo de autonomía de batería</strong>\n\nDime qué equipos vas a conectar y te calculo cuántas horas duran con cada batería. Por ejemplo:\n• <em>"cuánto dura una batería de 100Ah con mi nevera"</em>\n• <em>"cuánto aguanta una batería de 12V con TV y 3 bombillas"</em>\n\nConsumo típico (W):\n• <code>Bombilla LED: 10W</code>\n• <code>Celular (cargando): 10W</code>\n• <code>Ventilador: 50W</code>\n• <code>TV LED: 80W</code>\n• <code>Nevera: 150W (con picos de 600W al arrancar)</code>\n• <code>Aire acondicionado: 1000W</code>\n\nFórmula: <code>Horas = (Ah × V × 0,8) ÷ W</code> (el 0,8 descuenta pérdidas)`,
        quickReplies: ['⏱️ Nevera con batería 100Ah','⏱️ TV + 3 bombillas','📦 Ver baterías']
      };
    }
    // Buscar batería mencionada
    let bat = detectProductMentions(text).find(p => (p.subcategoria||'').toUpperCase() === 'BATERÍAS');
    if(!bat){
      const toks = cleanForMatch(text).split(' ').filter(w => w.length >= 4 && !_VACIAS.has(w));
      bat = PRODUCTOS.filter(p => p.stock > 0 && (p.subcategoria||'').toUpperCase() === 'BATERÍAS')
        .find(p => toks.some(w => _casaPalabra(cleanForMatch(p.nombre), w)
          && PRODUCTOS.filter(x => _casaPalabra(cleanForMatch(x.nombre), w)).length <= 2)) || null;
    }
    /* De dónde sale la capacidad, en este orden:
       1. Los Ah/V que escribe el cliente — si los dice, mandan.
       2. Los que declara el producto, leídos con _capacidadBateria(), que es
          la versión honesta y devuelve null si no están.
       3. Ninguno: se usa la batería típica y se dice que es típica.
       Lo que ya no puede pasar: estampar "100Ah × 12V" DEBAJO del nombre
       propio de un producto que no lo declara. El Bluetti AC 180P es de
       1.440Wh y salía como 1.200Wh; con la Lubrim (75A) salía "100Ah" en la
       misma línea que su nombre. Un número supuesto pegado a un nombre real
       no se lee como estimación, se lee como ficha. */
    const _delTexto = (() => {
      const mAh = text.match(/(\d+(?:[.,]\d+)?)\s*a\s?h\b/i);
      const mV  = text.match(/(\d+(?:[.,]\d+)?)\s*v(?:olt)?\b/i);
      if(!mAh) return null;
      const ah = parseFloat(mAh[1].replace(',', '.'));
      const v  = mV ? parseFloat(mV[1].replace(',', '.')) : 12;
      return (ah > 0 && v > 0) ? { ah, v, wh: Math.round(ah * v) } : null;
    })();
    const _delProducto = bat ? _capacidadBateria(bat) : null;
    const cap = _delTexto || _delProducto;
    let capWh = cap ? cap.wh : 1200;
    let batInfo = '';
    if(cap && bat && !_delTexto){
      batInfo = cap.ah
        ? `<strong>${escapeHtml(bat.nombre)}</strong> (${cap.ah}Ah × ${cap.v}V = ${capWh.toLocaleString()}Wh)\n\n`
        : `<strong>${escapeHtml(bat.nombre)}</strong> (${capWh.toLocaleString()}Wh según su ficha)\n\n`;
    } else if(cap && _delTexto){
      batInfo = `<strong>Batería de ${cap.ah}Ah a ${cap.v}V</strong> (= ${capWh.toLocaleString()}Wh)${bat ? `, como me dices` : ''}\n\n`;
    } else if(bat){
      // Producto nombrado que NO declara su capacidad: se dice, y la cuenta
      // se hace con la batería típica dejando claro que no es la suya.
      batInfo = `De <strong>${escapeHtml(bat.nombre)}</strong> no tengo los Ah y el voltaje anotados en la ficha, así que no puedo calcularte SU autonomía exacta.\n\nTe hago la cuenta con una <strong>batería típica de 100Ah a 12V</strong> (1.200Wh) para que te hagas una idea:\n\n`;
    } else {
      batInfo = `<strong>Batería típica de 100Ah a 12V</strong> (= 1.200Wh)\n\n`;
    }
    const totalW = equiposDetectados.reduce((s, e) => s + e.w, 0);
    const _util = 0.8;   // descarga útil + pérdidas del inversor, siempre
    const horas = capWh * _util / totalW;
    const horasStr = horas < 1 ? `${Math.round(horas*60)} minutos` : `${horas.toFixed(1)} horas`;
    let body = `⏱️ <strong>Cálculo de autonomía</strong>\n\n`;
    body += batInfo;
    body += `<strong>Equipos detectados:</strong>\n`;
    equiposDetectados.forEach(e => {
      body += `• ${escapeHtml(e.nombre)}: ~${e.w}W\n`;
    });
    body += `\n<strong>Consumo total:</strong> ${totalW}W\n`;
    body += `<strong>Autonomía estimada:</strong> <em style="color:#2ECC71;font-weight:700">${horasStr}</em>\n`;
    body += `<em>Estimado con pérdidas: ${capWh.toLocaleString()}Wh × 0,8 ÷ ${totalW}W. El 0,8 descuenta la descarga útil de la batería y las pérdidas del inversor; el resultado real varía con el estado de la batería y con cuánto arranca el compresor.</em>\n`;
    body += `\n`;
    body += `⚠️ <em>Ojo:</em> Las neveras y aires tienen pico de arranque (3-4x su consumo). El inversor debe soportar ese pico. Para nevera necesitas inversor onda pura de mínimo 1000W continuo (2000W pico).\n`;
    body += _avisoNevera(text, PRODUCTOS.filter(p => p.stock > 0 && _esInversor(p))) + `\n\n`;
    if(bat){
      body += `¿Quieres ver <em>inversores compatibles</em> o que te <em>compare baterías</em>?`;
    } else {
      body += `¿Quieres ver <em>baterías disponibles</em> con esa capacidad?`;
    }
    return {
      response: body,
      products: bat ? [bat] : PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'BATERÍAS' && p.stock > 0 && !_esBateriaArranque(p))
        .sort((a, b) => a.precio - b.precio).slice(0,4),
      quickReplies: bat ? ['🆚 Comparar baterías','📦 Ver inversores','💬 WhatsApp'] : ['🆚 Comparar baterías','📦 Ver inversores']
    };
  };

  // ════════════════════════════════════════════════════════════
  //  COMPATIBILIDAD
  // ════════════════════════════════════════════════════════════
  R.compatibilidad = (text) => {
    const m = text.toLowerCase();
    const mentions = detectProductMentions(text);
    const techTerms = detectTechTerms(text);

    let body = `🔌 <strong>Compatibilidad de equipos</strong>\n\n`;

    // Caso 1: router + fibra ETECSA
    if(/\brouter\b/.test(m) && /\bfibra|gpon|etecs|internet\b/.test(m)){
      const routers = PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'ROUTERS' && p.stock > 0).slice(0,4);
      body += `Para conectar un router a la fibra de ETECSA necesitas:\n• Puerto <strong>WAN</strong> en el router (todos los routers domésticos lo tienen)\n• Idealmente <strong>Gigabit</strong> (1000 Mbps) para aprovechar la velocidad de fibra\n• El cable RJ45 va de la ONT (caja de ETECSA) al puerto WAN del router\n\nRouters compatibles con fibra ETECSA:\n`;
      routers.forEach(p => {
        const hasGig = (p.specs||[]).some(s => /gigabit/i.test(s));
        body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)} ${hasGig ? '✅ Gigabit' : '⚠️ Fast Ethernet'}\n`;
      });
      return {
        response: body,
        products: routers,
        quickReplies: ['🆚 Comparar estos routers','📖 Qué es WAN','💬 WhatsApp']
      };
    }

    // Caso 2: inversor + nevera/aire (con tabla de potencia detallada)
    if(/\binversor\b/.test(m) && /\bnevera|aire|electrodom|lavadora|microondas|plancha|olla|ventilador|bombilla|tv|computadora|celular\b/.test(m)){
      // Detectar equipos mencionados
      const equiposDetectados = [];
      for(const [nombre, info] of Object.entries(CONSUMO_EQUIPOS)){
        const nombreClean = cleanForMatch(nombre);
        if(cleanForMatch(text).includes(nombreClean)){
          equiposDetectados.push({nombre, ...info});
        }
      }
      const totalW = equiposDetectados.reduce((s, e) => s + e.w, 0);
      const picoMax = Math.max(...equiposDetectados.map(e => e.pico), 0);
      const invs = PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'INVERSORES' && p.stock > 0).slice(0,4);

      let body = `🔌 <strong>Compatibilidad inversor ↔ electrodomésticos</strong>\n\n`;

      if(equiposDetectados.length > 0){
        body += `<strong>Equipos que mencionas:</strong>\n`;
        equiposDetectados.forEach(e => {
          body += `• <strong>${escapeHtml(e.nombre)}</strong>: ${e.w}W consumo${e.pico > e.w ? ` (pico ${e.pico}W al arrancar)` : ''}\n`;
        });
        body += `\n<strong>Consumo total simultáneo:</strong> ${totalW}W\n`;
        body += `<strong>Pico máximo (al arrancar el más grande):</strong> ${picoMax}W\n\n`;

        // Buscar inversor que aguante el pico
        const inversoresQueSirven = invs.filter(p => {
          // Extraer potencia del nombre/specs
          const txt = ((p.nombre||'') + ' ' + (p.specs||[]).join(' ')).toLowerCase();
          const wMatch = txt.match(/(\d{3,5})\s*[kw]/);
          const w = wMatch ? parseInt(wMatch[1]) * (txt.includes('kw') ? 1000 : 1) : 0;
          return w >= picoMax;
        });

        const _motor = /nevera|refrigerador|aire|lavadora|bomba|congelador/.test(m);
        const _pura = inversoresQueSirven.filter(p => _ondaDe(p) === 'pura');
        const _modif = inversoresQueSirven.filter(p => _ondaDe(p) !== 'pura');
        body += `<strong>Inversores disponibles que soportan tu carga${_motor ? ' con onda pura' : ''}:</strong>\n`;
        if((_motor ? _pura : inversoresQueSirven).length > 0){
          (_motor ? _pura : inversoresQueSirven).forEach(p => {
            body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)}\n`;
          });
        } else if(_motor && _modif.length) {
          body += `⚠️ Ninguno de onda pura disponible hoy. El que hay aguanta la potencia, pero es de <strong>onda modificada</strong> y para un motor no es la recomendada:\n`;
          _modif.forEach(p => { body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)} · ⚠️ onda modificada${_voltajeBanco(p) >= 24 ? ' · banco ' + _voltajeBanco(p) + 'V' : ''}\n`; });
        } else {
          body += `⚠️ Ninguno de los inversores disponibles aguanta el pico de ${picoMax}W. Coordinemos por WhatsApp para conseguirte uno más potente.\n`;
        }

        body += `\n💡 <strong>Tip de experto:</strong> El inversor siempre debe soportar el <em>pico de arranque</em> (no solo el consumo continuo). Las neveras y aires triplican su consumo por 1-2 segundos al arrancar. Si tu inversor no aguanta el pico, se apaga o se quema.`;
        body += _avisoNevera(text, invs);
      } else {
        // Mostrar tabla completa de potencias
        body += `Aquí tienes la <strong>tabla de potencias por inversor</strong>:\n\n`;
        INVERSOR_POTENCIA.forEach(inv => {
          body += `<strong>🔋 ${inv.potencia_w}W (${inv.kva})</strong>\n`;
          body += `   ✅ Soporta: ${inv.soporta.join(', ')}\n`;
          body += `   ❌ No aguanta: ${inv.no_soporta.join(', ')}\n`;
          body += `   🎯 Ideal para: ${inv.recomendado_para}\n\n`;
        });
        body += `Dime qué equipos quieres conectar y te calculo qué inversor necesitas exactamente.`;
      }

      return {
        response: body,
        products: invs,
        quickReplies: ['⏱️ Calcular autonomía','🆚 Comparar inversores','💬 WhatsApp']
      };
    }

    // Caso 3: cámara + wifi
    if(/\bc[aá]mara\b/.test(m) && /\bwifi|internet|red\b/.test(m)){
      body += `Las cámaras wifi necesitan:\n• Red wifi 2.4 GHz (la mayoría no soporta 5 GHz)\n• Cobertura wifi decente donde vas a poner la cámara\n• App del fabricante (V380 Pro, Tuya, etc.)\n• Corriente 24/7 (algunas con batería, otras con cable)\n\nTip: si la cámara queda lejos del router, mejor usa un repetidor wifi o una cámara con antena direccional.`;
      const cams = PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'CÁMARAS' && p.stock > 0).slice(0,4);
      return {
        response: body,
        products: cams,
        quickReplies: ['🆚 Comparar cámaras','📦 Ver repetidores','💬 WhatsApp']
      };
    }

    // Caso genérico
    if(mentions.length > 0){
      const p = mentions[0];
      body += `Sobre <strong>${escapeHtml(p.nombre)}</strong>:\n\nPara decirte si es compatible necesito más info. ¿Con qué equipo lo quieres conectar? ¿Cuál es tu setup actual?`;
      return {
        response: body,
        quickReplies: ['💬 WhatsApp','📦 Ver productos']
      };
    }

    body += `Dime qué equipos quieres conectar y te digo si son compatibles. Por ejemplo:\n• <em>"este router funciona con la fibra de ETECSA"</em>\n• <em>"este inversor sirve para mi nevera"</em>\n• <em>"esta cámara funciona con mi wifi"</em>`;
    return {
      response: body,
      quickReplies: ['📦 Ver productos','💬 WhatsApp']
    };
  };

  // ════════════════════════════════════════════════════════════
  //  COMPARACIÓN TECNOLÓGICA (no de productos)
  // ════════════════════════════════════════════════════════════
  R.comparacionTecnologica = (text) => {
    const techKeys = detectTechTerms(text);
    if(techKeys.length < 2) return R.fallback(text);
    const t1 = techKeys[0];
    const t2 = techKeys[1];
    const k1 = KNOWLEDGE[t1];
    const k2 = KNOWLEDGE[t2];
    if(!k1 || !k2) return R.fallback(text);

    let body = `🆚 <strong>${k1.term} vs ${k2.term}</strong>\n\n`;
    body += `<strong>${k1.term}:</strong>\n${k1.what}\n<em>¿Para qué?</em> ${k1.why}\n\n`;
    body += `<strong>${k2.term}:</strong>\n${k2.what}\n<em>¿Para qué?</em> ${k2.why}\n\n`;

    // Veredicto contextual
    let verdict = '';
    if(t1 === 'wifi 6' && t2 === 'wifi 5'){
      verdict = `🥇 <strong>Wi-Fi 6 es superior</strong> si tienes muchos dispositivos o planeas mantener el router 5+ años. <strong>Wi-Fi 5 basta</strong> si tienes pocos dispositivos y quieres ahorrar.`;
    } else if(t1 === 'ondas pura' && t2 === 'onda modificada'){
      verdict = `🥇 <strong>Onda pura siempre</strong> para nevera, aire, TV LED, equipo médico. <strong>Onda modificada</strong> solo para ventilador, bombilla, cargador de celular.`;
    } else if(t1 === 'mppt' && t2 === 'pwm'){
      verdict = `🥇 <strong>MPPT es mejor</strong> si tu panel es > 100W (aprovechas 20-30% más energía). <strong>PWM basta</strong> para sistemas pequeños y baratos.`;
    } else if(t1 === 'lifepo4' && (t2 === 'plomo acido' || t2 === 'litio')){
      verdict = `🥇 <strong>LiFePO4 es lo mejor</strong> si tienes presupuesto: 6000 ciclos vs 500 de plomo-ácido. <strong>Plomo-ácido</strong> es más barata al inicio pero se daña con descarga profunda.`;
    } else if((t1 === 'gigabit' && t2 === 'fast ethernet') || (t2 === 'gigabit' && t1 === 'fast ethernet')){
      verdict = `🥇 <strong>Gigabit (1000 Mbps)</strong> si tienes fibra o copias archivos entre equipos. <strong>Fast Ethernet (100 Mbps)</strong> basta para internet de menos de 100 Mbps.`;
    } else {
      verdict = `La elección depende de tu caso de uso. ¿Me cuentas qué necesitas y te recomiendo?`;
    }
    body += `<strong>Mi veredicto:</strong> ${verdict}`;

    // Productos relacionados con cada tecnología
    const prodsT1 = findProductsByTechSpec([t1], 2);
    const prodsT2 = findProductsByTechSpec([t2], 2);
    const products = [...prodsT1, ...prodsT2].slice(0, 4);

    if(products.length > 0){
      body += `\n\n📦 Productos relacionados disponibles:`;
    }

    return {
      response: body,
      products: products,
      quickReplies: ['🆚 Comparar dos productos','📦 Ver categorías','💬 WhatsApp']
    };
  };

  // ════════════════════════════════════════════════════════════
  //  DETALLE DE PRODUCTO (con accesorios sugeridos)
  // ════════════════════════════════════════════════════════════
  R.detalle = (text) => {
    const m = text.toLowerCase();
    // PRIMERO: detectar si el usuario pide un tipo de producto genérico
    // ("panel solar", "inversor", "batería", etc.) sin nombre específico.
    // En ese caso, mostrar lista de productos del tipo + accesorios sugeridos.
    // Esto evita que findProduct('panel solar') devuelva una cámara con "solar" en specs.
    let subcatDetectada = null;
    if(/panel solar|placa solar/.test(m)) subcatDetectada = 'PANELES SOLARES';
    else if(/inversor/.test(m) && !/inversor.*(de|con|para)/.test(m)) subcatDetectada = 'INVERSORES';
    else if(/\bbater[ií]a\b/.test(m) && !/bater[ií]a.*(de|con|para)/.test(m)) subcatDetectada = 'BATERÍAS';
    else if(/controlador/.test(m)) subcatDetectada = 'CONTROLADORES SOLARES';
    else if(/cargador/.test(m)) subcatDetectada = 'CARGADORES';
    else if(/\bc[aá]mara|camaras|cameras\b/.test(m) && !/c[aá]mara.*(de|con|para|web)/.test(m)) subcatDetectada = 'CÁMARAS';
    else if(/alarma/.test(m)) subcatDetectada = 'ALARMAS';
    else if(/cerradura/.test(m)) subcatDetectada = 'CERRADURAS';
    else if(/router/.test(m)) subcatDetectada = 'ROUTERS';
    else if(/switch/.test(m)) subcatDetectada = 'SWITCHES';

    const esGenerico = /háblame|dime|inf[oó]rmame|quiero saber|mu[eé]strame|detalles?|sobre|cu[eé]ntame/.test(m);
    // IMPORTANTE: si hay un producto específico mencionado por nombre, NO tratar como genérico
    const mentionsEspecificas = detectProductMentions(text);
    if(subcatDetectada && esGenerico && mentionsEspecificas.length === 0){
      const disp = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase() === subcatDetectada && x.stock > 0);
      const dispMostrar = disp.slice(0, 4);
      const agotados = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase() === subcatDetectada && x.stock === 0);
      if(disp.length > 0 || agotados.length > 0){
        const accesorios = ACCESORIOS_AUTOMATICOS[subcatDetectada];
        let body = `📦 <strong>${subcatDetectada}</strong> — Tenemos <em>${disp.length} disponible(s)</em>${agotados.length > 0 ? ` y ${agotados.length} agotado(s)` : ''}:\n\n`;
        if(dispMostrar.length > 0){
          dispMostrar.forEach((prod, i) => {
            body += `<strong>${i+1}.</strong> ${escapeHtml(prod.nombre)} — ${fmtP(prod)} · <em>${stockText(prod)}</em>\n`;
          });
        }
        if(accesorios){
          body += `\n🔧 <strong>Para armar completo necesitas también:</strong>\n`;
          accesorios.forEach(a => {
            if(a.subcat){
              const dispAcc = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase() === a.subcat && x.stock > 0).slice(0,1);
              if(dispAcc.length > 0){
                body += `• <strong>${a.que}</strong> (${a.por}) — desde ${fmtP(dispAcc[0])}\n`;
              } else {
                body += `• <strong>${a.que}</strong> (${a.por}) — <em>agotado</em>\n`;
              }
            } else {
              body += `• <strong>${a.que}</strong> (${a.por})\n`;
            }
          });
        }
        body += `\n¿Quieres que te muestre la ficha completa de alguno, o que te arme un sistema?`;
        return {
          response: body,
          products: disp,
          quickReplies: ['🆚 Comparar dos de estos','☀️ Armar sistema','💬 WhatsApp']
        };
      }
      // Si es PANELES SOLARES pero no hay disponibles (no vendemos paneles todavía)
      if(subcatDetectada === 'PANELES SOLARES'){
        const relacionados = PRODUCTOS.filter(x => x.categoria === 'ENERGIA' && x.stock > 0).slice(0,4);
        let body = `☀️ <strong>Paneles solares</strong>\n\nEn este momento no tenemos paneles solares en catálogo. Pero para armar un sistema solar te puedo ofrecer los demás componentes disponibles:\n\n`;
        relacionados.forEach((p,i) => {
          body += `<strong>${i+1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`;
        });
        body += `\n💡 <em>Tip:</em> Para un sistema solar necesitas panel (externo) + controlador MPPT + batería + inversor. Si tienes un panel de otro lado, te armo el resto del sistema.\n\n¿Quieres que te <em>arme un sistema completo</em> con lo disponible, o te <em>explico cómo funciona cada componente</em>?`;
        return {
          response: body,
          products: relacionados,
          quickReplies: ['☀️ Armar sistema solar','📖 Qué es MPPT','💬 WhatsApp']
        };
      }
    }

    // Si no es genérico, buscar producto específico
    const mentions = detectProductMentions(text);
    let p = null;
    if(mentions.length === 1){
      p = mentions[0];
    } else if(mentions.length >= 2){
      // Si hay múltiples menciones (ej: "háblame del router Tenda" → varios modelos Tenda),
      // listarlos y preguntar cuál quiere ver
      const _baseTitulo = x => {
        const titulo = String(x.nombre || '').split(' | ')[0];
        return {
          base: cleanForMatch(titulo.replace(/\s*\([^)]*\)/g, ' ')),
          variante: /\([^)]*\)/.test(titulo)
        };
      };
      const _titulos = mentions.map(_baseTitulo);
      const _mismoTituloConVariantes = _titulos.every(x => x.variante)
        && _titulos.every(x => x.base === _titulos[0].base);
      let disponibles = mentions.filter(x => x.stock > 0);
      { const _f = _filtrarApellido(text, disponibles);
        if(_f.aps.length && disponibles.length && !_f.lista.length)
          return _sinApellido(text, _f.aps, disponibles, null);
        if(_f.aps.length) disponibles = _f.lista; }
      // Si el título base es idéntico y lo que distingue a los productos está
      // entre paréntesis (memoria, color, etc.), no se elige por el cliente:
      // también se enseña la variante agotada con su stock explícito.
      const lista = _mismoTituloConVariantes ? mentions : (disponibles.length > 0 ? disponibles : mentions);
      // Uno solo con stock entre los que casan: es ese, no «1 producto que coinciden».
      if(disponibles.length === 1 && !_mismoTituloConVariantes) return buildDetalle(disponibles[0], text);
      // Ninguno con stock: decirlo claro. «Encontré 6 productos que coinciden» con seis «Agotado» debajo
      // parece una oferta y no lo es; lo útil es el aviso de cuando lleguen.
      if(disponibles.length === 0){
        const ag = mentions.slice(0, 3);
        let b0 = `😕 Ahora mismo no tengo ninguno de esos disponible. Estos son los que están agotados:\n\n`;
        ag.forEach((prod, i) => { b0 += `<strong>${i+1}.</strong> ${escapeHtml(prod.nombre)} — ${fmtP(prod)}\n`; });
        b0 += `\nToca el que te interese y pulsa <strong>🔔 Avísame</strong> para que te escribamos en cuanto llegue, o escríbenos por WhatsApp.`;
        return { response: b0, products: ag, quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Ofertas'] };
      }
      // El contador iba sobre `mentions` pero la lista pintada es `lista`
      // (solo los disponibles): decía "3 productos" y enseñaba 2.
      const muestra = lista.slice(0,3);
      let body = `📦 Encontré <em>${lista.length} producto${lista.length>1?'s':''}</em> que coinciden. Dime cuál te interesa:\n\n`;
      muestra.forEach((prod, i) => {
        body += `<strong>${i+1}.</strong> ${escapeHtml(prod.nombre)} — ${fmtP(prod)} · <em>${stockText(prod)}</em>\n`;
      });
      if(lista.length > muestra.length) body += `\n<em>…y ${lista.length - muestra.length} más: toca «Ver más» o afina el nombre.</em>\n`;
      body += `\nToca cualquiera para ver la ficha completa, o dime el nombre específico.`;
      return {
        response: body,
        products: muestra,
        verMas: lista.length > muestra.length ? { lista: lista.slice(muestra.length, muestra.length + 12) } : null,
        // Con el prefijo "Ver ficha" el chip cae en el caso que abre la ficha;
        // sin él acababa en una búsqueda difusa por texto.
        quickReplies: (lista.length > muestra.length ? [_VER_MAS] : []).concat(muestra.slice(0,3).map(x => '📦 Ver ficha ' + (x.nombre.length > 28 ? x.nombre.slice(0,28) + '…' : x.nombre)))
      };
    }
    if(!p){
      p = findProduct(text, {includeAgotados:true});
      if(!p) return R.fallback(text);
    }
    return _detalleOLista(p, text);
  };

  /* Tarjeta regalo o recarga (categoría TARJETAS, ver tm-digital.src.js):
     se cobra en USDT o USD, nunca en MN, se paga antes y tiene importes. La
     ficha normal diría «≈ X MN» y «N en stock», que aquí son falsos. */
  // ¿El mensaje nombra la marca de algún producto digital del catálogo?
  function _nombraDigital(m){
    return PRODUCTOS.some(p => {
      const o = p._orig;
      if(!o || !o.digital) return false;
      const marca = normalize(String((o.arte && o.arte.marca) || p.nombre)).trim();
      return marca && new RegExp('\\b' + marca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(m);
    });
  }

  function buildDetalleDigital(p){
    const o = p._orig;
    const imps = (o.importes || []).filter(x => x && x.on !== false);
    let body = `📦 <strong>${escapeHtml(p.nombre)}</strong>\n\n💰 <strong>Importes:</strong>\n`;
    imps.forEach(x => {
      const v = o.unidad ? Number(x.v).toLocaleString('es-ES') + ' ' + o.unidad : '$' + x.v;
      body += `• ${escapeHtml(v)} — <strong>${x.usdt} USDT</strong> (≈ $${x.usd} USD)\n`;
    });
    body += `\n💵 Se paga antes, en USDT (red BEP20) o en USD, y te mandamos el código por WhatsApp en 5–30 min.\n`;
    if(o.unidad) body += `🎮 Va directo a tu cuenta con tu ID de jugador.\n`;
    else if(String(o.region || '') === 'EE. UU.') body += `⚠️ Solo funciona en cuentas de EE. UU.\n`;
    body += `\nToca la tarjeta para elegir el importe y pedirla.`;
    return { response: _sinTituloRepetido(body), products: [p], productosPrimero: true, quickReplies: ['💬 WhatsApp','📦 Categorías'] };
  }

  /* Lo que preguntaron de UN producto, contestado con su ficha.
     «¿Cuántos puertos tiene el Archer C50 y de qué velocidad?» devolvía la
     ficha resumida (tres «specs») sin los puertos, que sí están en la tabla
     completa del producto (`ficha`: «Puertos LAN/WAN — 1× WAN (10/100 Mbps) +
     4× LAN»). Y en una revisión anterior llegó a decir que eran Gigabit: peor
     que no contestar. Aquí solo se repite lo que la ficha dice, línea por
     línea, y «¿es Gigabit?» se contesta únicamente si la ficha lo permite.
     Una pregunta de precio o stock no trae palabras de ficha y no añade nada. */
  const _SIN_DATO = new Set(['cuanto','cuantos','cuanta','cuantas','cual','cuales','como','que','quien','donde','cuando',
    'tiene','tienen','tengo','tienes','trae','viene','vienen','hay','esta','estan','son','sera','seria','pero','para','con',
    'sin','por','del','una','unos','unas','este','esta','esto','ese','esa','eso','cuesta','precio','vale','stock',
    'disponible','disponibles','quiero','necesito','dime','dame','saber','sobre','informacion','info','detalles','detalle',
    'producto','equipo','modelo','marca','favor','porfa','hola','gracias','tambien','ademas','mas','muy','algo','todo']);
  function _datosPreguntados(p, consulta){
    const f = p && p._orig && p._orig.ficha;
    if(!Array.isArray(f) || !f.length || !consulta) return '';
    const nombre = new Set(cleanForMatch(p.nombre).split(' '));
    const q = cleanForMatch(consulta).split(' ')
      .filter(w => w.length >= 4 && !_SIN_DATO.has(w) && !nombre.has(w));
    if(!q.length) return '';
    const fila = x => {
      const k = String(x.k || '').trim(), v = String(x.v || '').trim(), n = String(x.nota || '').trim();
      return `• <strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}${n && n !== v ? ` <em>(${escapeHtml(n)})</em>` : ''}`;
    };
    const filas = f.filter(x => x && x.k && x.v && q.some(w => _casaConPlural(cleanForMatch(x.k), w)));
    let extra = '';
    // «Gigabit»: la ficha de puertos lo dice o dice 10/100; si no dice nada, no se afirma nada.
    if(q.some(w => /^(gigabit|giga|1000|gbe)$/.test(w))){
      const pu = f.find(x => x && /puert|ethernet|\blan\b|\bwan\b/i.test(String(x.k || '')));
      if(pu){
        const t = (String(pu.v || '') + ' ' + String(pu.nota || ''));
        if(/gigabit|1000\s?mbps|10\/100\/1000/i.test(t)) extra = '✅ <strong>Sí, tiene puertos Gigabit.</strong>';
        else if(/10\/100/i.test(t)) extra = '❌ <strong>No son Gigabit:</strong> sus puertos son <strong>10/100 Mbps</strong> (Fast Ethernet).';
        if(extra && !filas.includes(pu)) filas.unshift(pu);
      }
    }
    if(!filas.length && !extra) return '';
    return `🎯 <strong>Lo que preguntas:</strong>\n` + (extra ? extra + '\n' : '') + filas.map(fila).join('\n') + '\n\n';
  }

  /* Con la tarjeta grande encima (foto, nombre, precio, stock), el título del
     texto repetía el nombre: se quita solo esa primera línea. */
  function _sinTituloRepetido(b){
    return String(b).replace(/^📦 <strong>[^\n]*<\/strong>\n\n/, '');
  }

  function buildDetalle(p, originalQuery){
    if(p && p._orig && p._orig.digital && Array.isArray(p._orig.importes)) return buildDetalleDigital(p);
    _context.lastProduct = p;
    const agotado = p.stock === 0;
    const enOferta = p.precioOriginal > 0 && p.precioOriginal > p.precio;
    const usado = p.usado;
    let body = `📦 <strong>${escapeHtml(p.nombre)}</strong>\n\n`;
    // Agotado, lo primero: antes salía al final, detrás de la ficha y del
    // glosario, y quien lo pedía leía todo para enterarse de que no hay.
    if(agotado) body += `⚠️ <strong>Agotado ahora mismo.</strong> Toca «Avísame» y te escribimos en cuanto entre.\n\n`;
    body += _datosPreguntados(p, originalQuery);
    body += `💰 <strong>Precio:</strong> ${fmtP(p)}${_esMN(p) ? '' : ' USD · <em>' + fmtMN(p.precio) + '</em>'}\n`;
    if(enOferta){
      const off = Math.round((1 - p.precio/p.precioOriginal)*100);
      body += `🔥 <em>Oferta:</em> antes ${fmtP(p, p.precioOriginal)} (-${off}%)\n`;
    }
    body += `📂 <strong>Categoría:</strong> ${catIcon(p.categoria)} ${p.categoria}` + (p.subcategoria ? ` › ${p.subcategoria}` : '') + '\n';
    body += `📦 <strong>Stock:</strong> ${stockText(p)}\n`;
    if(usado) body += `♻️ <em>Producto usado en buen estado</em>\n`;
    if(p.garantia) body += `🛡️ <strong>Garantía:</strong> ${escapeHtml(p.garantia)}\n`;
    if(p.devolucion) body += `↩️ Acepta devolución\n`;
    if(p.specs && p.specs.length > 0){
      body += `\n📋 <strong>Ficha técnica:</strong>\n`;
      p.specs.forEach(s => { body += `• ${escapeHtml(s)}\n`; });
    }
    if(p.descripcion){
      const descCorta = p.descripcion.length > 400 ? p.descripcion.slice(0,400) + '…' : p.descripcion;
      body += `\n📝 ${escapeHtml(descCorta)}\n`;
    }

    // Detectar términos técnicos en specs del producto y explicarlos
    const techEnSpecs = detectTechTerms((p.specs||[]).join(' '));
    if(techEnSpecs.length > 0){
      // Plegado: es ayuda para quien la quiera, no algo que leer antes de
      // saber si hay o cuánto cuesta.
      body += `\n<details class="tmb-glos"><summary>📖 ¿Qué significan estos términos?</summary>`;
      techEnSpecs.slice(0,2).forEach(k => {
        const info = KNOWLEDGE[k];
        if(info){
          body += `• <strong>${info.term}:</strong> ${info.what.slice(0,120)}${info.what.length > 120 ? '…' : ''}\n`;
        }
      });
      body += `</details>`;
    }

    // Sugerir accesorios automáticamente
    const subcat = (p.subcategoria||'').toUpperCase();
    const accesorios = ACCESORIOS_AUTOMATICOS[subcat];
    if(accesorios && !agotado){
      body += `\n🔧 <strong>Para armar completo necesitas también:</strong>\n`;
      accesorios.forEach(a => {
        if(a.subcat){
          const dispAcc = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase() === a.subcat && x.stock > 0).slice(0,1);
          if(dispAcc.length > 0){
            body += `• <strong>${a.que}</strong> (${a.por}) — desde ${fmtP(dispAcc[0])}\n`;
          } else {
            body += `• <strong>${a.que}</strong> (${a.por}) — <em>agotado</em>\n`;
          }
        } else {
          body += `• <strong>${a.que}</strong> (${a.por})\n`;
        }
      });
    }

    body += _avisoNevera(originalQuery || '', [p]);
    if(agotado){
      // Las opiniones también van aquí: hoy los tres productos reseñados
      // están agotados, y esa prueba social es justo lo que convence de
      // esperar a que vuelva en vez de irse.
      body += bloqueResenas(p);
      // Las tarjetas son SOLO las alternativas disponibles. Antes la del
      // agotado iba primera y se leía como una alternativa más (Yan,
      // 2026-12-18: al TV agotado le salían él mismo y un calentador).
      // Sin alternativa parecida no se rellena con otra cosa: se dice y
      // se ofrece avísame/WhatsApp, con su tarjeta agotada como única.
      const alt = findAlternativas(p, 3);
      body += alt.length
        ? `\nMientras, del mismo tipo sí tengo disponible:`
        : `\nNo tengo otro parecido disponible ahora mismo. Toca «Avísame cuando llegue» y te escribimos en cuanto entre, o pregúntanos por WhatsApp.`;
      return {
        response: body,
        products: alt.length ? alt : [p],
        // El foco sigue siendo el agotado (para «Avísame» y el hilo),
        // aunque las tarjetas enseñadas sean las alternativas.
        foco: p,
        quickReplies: alt.length > 0 ? ['🔔 Avísame cuando llegue','🆚 Comparar dos de estos','💬 WhatsApp'] : ['🔔 Avísame cuando llegue','❤️ Añadir a deseos','💬 WhatsApp']
      };
    }

    body += bloqueResenas(p);
    body += `\n¿Quieres que <em>te lo compare con otro similar</em>, te calcule la <em>autonomía</em>, o veas <em>alternativas</em>?`;
    const qrs = ['🛒 Pedir por WhatsApp','🛍️ Añadir al carrito','👁️ Ver en la tienda','🆚 Comparar con otro','📦 Ver alternativas',
                 (isInWishlist(p.id) ? '💔 Quitar de deseos' : '❤️ Añadir a deseos')];
    if(subcat === 'BATERÍAS') qrs.splice(1, 0, '⏱️ Calcular autonomía');
    if(subcat === 'INVERSORES') qrs.splice(1, 0, '⏱️ Autonomía con nevera');
    return {
      response: _sinTituloRepetido(body),
      products: [p],
      productosPrimero: true,
      quickReplies: qrs,
      // De las tres cosas que ofrece la frase, la única que siempre se puede
      // dar sin pedir nada más es ver alternativas: comparar necesita un
      // segundo producto y la autonomía, los equipos del cliente.
      siDigoSi: () => {
        const alt = findAlternativas(p, 3);
        if(!alt.length){
          return {
            response: `No tengo otro <strong>${escapeHtml(p.subcategoria || p.categoria)}</strong> disponible para ponerle al lado. Si quieres te lo comparo con algo de otra gama, o dime qué equipos vas a conectar y te calculo la autonomía.`,
            quickReplies: ['📦 Categorías','💬 WhatsApp']
          };
        }
        return {
          response: `Te enseño <strong>alternativas parecidas</strong> a ${escapeHtml(p.nombre)}. Si lo que querías era compararlo con uno en concreto, dime cuál; y si era la autonomía, dime qué le vas a conectar.`,
          products: alt,
          quickReplies: ['🆚 Comparar dos de estos','💬 WhatsApp']
        };
      }
    };
  }

  /* Alternativas a un producto agotado.
   *
   * La subcategoría sola no alcanza: WIFI › ACCESORIOS mete en la misma bolsa
   * los repetidores ($25-30) y el patch cord ($0.42), y como el cable era lo
   * único con stock, a quien preguntaba por un repetidor se le ofrecía un
   * cable de red como sustituto.
   *
   * Pasa la que esté en una banda de precio razonable O la que sea la misma
   * clase de cosa. Ninguna de las dos sola sirve: solo por precio se caía un
   * inversor de $180 como alternativa a uno de $900, que sí lo es; y solo por
   * nombre entraba un Smart TV Milexus como alternativa a una Batidora
   * Milexus, porque comparten la marca. De ahí que la clase se mire por el
   * primer sustantivo del nombre —de qué cosa se trata— y no por cualquier
   * palabra en común.
   *
   * Cuando no queda ninguna, el que llama ya sabe qué hacer: ofrece avisar
   * cuando entre, que es más honesto que enseñar cualquier cosa. */
  const _ALT_FACTOR = 4;
  const _ALT_STOP = new Set(['para','con','sin','este','esta','desde','hasta','tipo',
    'marca','nuevo','nueva','pack','unidad','modelo','color','negro','blanco',
    'original','calidad','juego','par','kit','smart','electrico','electrica',
    'digital','inteligente','portatil','solar','automatico','automatica',
    'recargable','inalambrico','inalambrica','multifuncional','sintetico',
    'sintetica','mineral','semisintetico','vertical','horizontal',
    // Marcas: compartir marca no es ser la misma cosa (TV Milexus ≠
    // batidora Milexus; gamuza Mannol ≠ limpiador Mannol).
    'mannol','fanfaro','milexus','optimus','royal','dimasoil','veslee',
    'powmr','must','tataliken','archer','tenda','mikrotik','ubiquiti',
    'dahua','zosi','bien','lvyuan','vevor','corebox','ntrc','sct','germany',
    'xiaomi','anker','nubwo','luckycare','hearthy','dorado','bielmeier',
    'yeswelder','gcl','lubrim','poeruni','tomzn','teddyele','geya','shenao',
    'yoazaki','gianso','itel','gamesir','wavlink','asus','kuwfi','hecloud']);
  function _altCabeza(nombre){
    const limpio = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .toLowerCase().replace(/[^a-z0-9 ]+/g,' ');
    for(const w of limpio.split(/\s+/)){
      if(w.length < 4 || _ALT_STOP.has(w)) continue;
      return w.endsWith('s') ? w.slice(0,-1) : w;   // cámara / cámaras
    }
    return '';
  }
  /* La banda wifi en la que trabaja un equipo, si lo dice: {'5'}, {'2.4'},
     las dos, o ninguna si no consta. Un enlace necesita la MISMA banda en
     las dos puntas: a quien pide la NanoStation M5 (agotada) se le ofrecía
     la Loco M2 al lado, que no enlaza con la M5 que ya tiene del otro lado. */
  function _bandas(x){
    const nom = cleanForMatch(x.nombre);
    const txt = nom + ' ' + cleanForMatch((x.specs || []).join(' ') + ' ' + (x.descripcion || ''));
    const b = new Set();
    if(/\b(m|lite|sa|lhg ?)5\b|\b5 ?a[cx]\b/.test(nom) || /\b5(\.8)? ?ghz\b/.test(txt)) b.add('5');
    if(/\b(m|lite)2\b/.test(nom) || /\b2[. ]4 ?ghz\b/.test(txt)) b.add('2.4');
    if(/\b(dual|doble) ?band/.test(txt)) { b.add('5'); b.add('2.4'); }
    return b;
  }
  /* Tipo real de la cosa, leído del nombre. La subcategoría sola mete en
     la misma bolsa cosas que no se sustituyen: ELECTRODOMÉSTICOS trae el
     TV y el calentador, BATERÍAS la estación BLUETTI y la batería de
     carro, CONTROLADORES el MPPT y la transferencia. Sin tipo conocido
     manda la subcategoría solo si es homogénea (ROUTERS, CÁMARAS…); en
     las mezcladas (ACCESORIOS, MANTENIMIENTO, ELECTRODOMÉSTICOS…) hace
     falta además la misma cabeza: la misma cosa, no solo parecido precio. */
  const _ALT_TIPOS = [
    ['tv', /\b(smart ?tv|televisor|tv)\b/],
    ['lampara-ventilador', /lampara.*ventilador|ventilador.*bombillo/],
    ['calentador', /\bcalentador\b/], ['ventilador', /\bventilador\b/],
    ['batidora', /\bbatidora\b/], ['lavadora', /\blavadora\b/],
    ['split', /\bsplit\b/], ['nevera', /\b(nevera|refrigerador)\b/],
    ['exhibidor', /\bexhibidor\b/], ['lampara', /\blampara\b/],
    ['bascula', /\bbascula\b/], ['toldo', /\btoldo\b/],
    ['raqueta', /\braqueta\b/], ['linterna', /\blinterna\b/],
    ['panel-decorativo', /panel decorativo/],
    ['panel-solar', /panel solar/], ['base-panel', /base para panel/],
    ['generador', /\b(generador|bluetti|estacion de energia)\b/],
    ['transferencia', /transferencia/],
    ['controlador', /\b(controlador|mppt|pwm)\b/],
    ['protector', /\bprotector\b/], ['disyuntor', /\b(disyuntor|breaker)\b/],
    ['conector', /\b(conector|conectores|mc4)\b/],
    ['probador', /\bprobador\b/], ['cargador', /\bcargador/],
    ['inversor', /\binversor\b/], ['bateria', /\bbateria\b/],
    ['timbre', /\btimbre\b/], ['cerradura', /\bcerradura\b/],
    ['camara-kit', /\b(kit|sistema)\b.*camara|zosi/],
    ['camara', /\bcamara/], ['repetidor', /\brepetidor\b/],
    ['switch', /\bswitch\b/], ['adaptador-poe', /adaptador poe/],
    ['cable-red', /cable de red|patch cord/],
    ['espejo', /\bespejo/], ['posapie', /posapie|estribera/],
    ['extensor-amortiguador', /extensor.*amortiguador/],
    ['manilla', /\bmanilla/], ['luces-moto', /luces led/],
    ['moto', /moto electrica/], ['smartphone', /\b(smartphone|celular)\b/],
    ['portacelular', /portacelular/], ['funda-asiento', /funda/],
    ['camara-reversa', /camara de reversa/], ['inflador', /\binflador\b/],
    ['compresor', /\bcompresor\b/], ['llanta', /\bllanta/],
    ['aceite-moto-2t', /\b2t\b/], ['aceite-moto-4t', /\b4t\b/],
    ['filtro-combustible', /filtro de combustible|filtro.*diesel/],
    ['filtro-aceite', /filtro de aceite|filtro.*cartucho/],
    ['limpiador-inyectores', /limpiador de inyectores|injector cleaner|diesel jet/],
    ['limpiador-motor', /engine flush|limpiador interno de motor/],
    ['limpiador-cadenas', /limpiador de cadenas|chain cleaner/],
    ['limpiador-tapiceria', /tapiceria|textile foam/],
    ['limpiador-neumaticos', /limpiador de neumaticos|tire cleaner/],
    ['sellador', /\bsellador\b|oil leak/], ['aditivo', /\baditivo\b|octane/],
    ['aflojatodo', /aflojatodo|rust dissolver/], ['gamuza', /\bgamuza\b|chamois/],
    ['pastillas-freno', /pastillas de freno|brake pads/],
    ['desodorizante', /desodorizante|air-con fresh/],
    ['creatina', /\bcreatina\b/], ['proteina', /\bproteina\b|whey/],
    ['tienda-campana', /tienda de campana/], ['gorro', /\bgorro\b|capucha/],
    ['binocular', /\bbinocular/], ['soldadora', /soldad/],
    ['hamaca', /\bhamaca\b/], ['pistola-masaje', /\bpistola\b|fascia/],
    ['audifonos', /\baudifono/], ['bocina', /soundcore|sound outdoor|\bbocina\b/],
    ['short', /\bshort\b/], ['downy', /\bdowny\b/],
  ];
  function _altTipo(x){
    const nom = cleanForMatch(x.nombre);
    for(const [tipo, re] of _ALT_TIPOS) if(re.test(nom)) return tipo;
    return '';
  }
  const _ALT_SUBCAT_HOMOGENEA = new Set(['ROUTERS','REPETIDORES','ANTENAS Y CPE',
    'SWITCHES','CÁMARAS','CERRADURAS','ALARMAS','INVERSORES','BATERÍAS',
    'CONTROLADORES SOLARES','CARGADORES','ACEITE DE MOTOR',
    'ACEITE DE TRANSMISIÓN','ACEITE PARA MOTOS','FILTROS','GRASAS',
    'LÍQUIDO DE FRENOS','REFRIGERANTES','LLANTAS','MANDOS','ILUMINACIÓN']);
  /* Voltaje del nombre: un cargador 48V no sustituye uno 72V ni un
     inversor 12V a uno 24V. Si los dos lo dicen y no comparten ninguno,
     no es alternativa; si uno no lo dice, no se inventa el choque. */
  function _voltajes(x){
    const v = new Set();
    for(const m of cleanForMatch(x.nombre).matchAll(/(\d+(?:\.\d+)?)\s?v\b/g)) v.add(m[1]);
    return v;
  }
  function _esAlternativa(p, x){
    const tp = _altTipo(p), tx = _altTipo(x);
    if(tp && tx) return tp === tx;
    if(_ALT_SUBCAT_HOMOGENEA.has((p.subcategoria || '').toUpperCase())) return true;
    const cabeza = _altCabeza(p.nombre);
    return !!cabeza && cabeza === _altCabeza(x.nombre);
  }
  function findAlternativas(p, n=3){
    const base = Number(p.precio) || 0;
    const cabeza = _altCabeza(p.nombre);
    const bandasP = _bandas(p);
    const volP = _voltajes(p);
    return PRODUCTOS
      .filter(x => x.categoria === p.categoria && (x.subcategoria||'') === (p.subcategoria||'') && x.id !== p.id && x.stock > 0)
      .filter(x => _esAlternativa(p, x))
      .filter(x => { if(!volP.size) return true;
        const vx = _voltajes(x); return !vx.size || [...vx].some(v => volP.has(v)); })
      .filter(x => { if(!bandasP.size) return true;
        const bx = _bandas(x); return !bx.size || [...bx].some(v => bandasP.has(v)); })
      .filter(x => {
        const q = Number(x.precio) || 0;
        // Sin precio en alguno de los dos no hay banda que valga: manda la
        // subcategoría, como antes.
        if(!base || !q) return true;
        if(q <= base * _ALT_FACTOR && q >= base / _ALT_FACTOR) return true;
        return !!cabeza && cabeza === _altCabeza(x.nombre);
      })
      .sort((a,b) => Math.abs(a.precio - p.precio) - Math.abs(b.precio - p.precio))
      .slice(0, n);
  }

  // ════════════════════════════════════════════════════════════
  //  COMPARACIÓN DE PRODUCTOS (estricta por subcategoría)
  // ════════════════════════════════════════════════════════════
  R.comparacion = (text) => {
    let mentions = detectProductMentions(text);
    // Split por: vs, versus, contra, mejor que, "o", "con", "y" (cuando hay "compara" en el texto)
    const isCompareQuery = /compara|comparar/i.test(text);
    const splitPattern = isCompareQuery
      ? /\s+(?:vs|versus|contra|mejor que)\s+|\s+o\s+(?:el|la|los|las)?\s+|\s+con\s+(?:el|la|los|las)?\s+|\s+y\s+(?:el|la|los|las)?\s+/i
      : /\s+(?:vs|versus|contra|mejor que)\s+|\s+o\s+(?:el|la|los|las)?\s+/i;
    const parts = text.split(splitPattern).filter(s => s.trim().length > 2);
    if(mentions.length < 2 && parts.length >= 2){
      const ps = parts.map(part => findProduct(part, {includeAgotados:true})).filter(Boolean);
      if(ps.length >= 2) mentions = ps.slice(0,2);
    }
    if(mentions.length < 2){
      if(mentions.length === 1){
        // Buscar alternativas de la misma subcategoría para sugerir comparación
        const subcat = mentions[0].subcategoria;
        if(subcat){
          const sim = findAlternativas(mentions[0], 3);
          if(sim.length >= 1){
            // Ya sabemos el primero: solo falta que toque el segundo.
            return { elegirRival: mentions[0] };
          }
        }
      }
      // Si el texto ya apunta a un tipo concreto ("compara los routers"), se
      // ofrecen esos para elegir. Escribir los nombres completos a mano era
      // pedirle demasiado al cliente.
      const subPedida = _detectarSubcategoria(text);
      const catPedida = _detectarCategoriaPedida(text);
      let candidatos = [];
      if(subPedida) candidatos = PRODUCTOS.filter(p => p.subcategoria === subPedida && p.stock > 0);
      else if(catPedida) candidatos = PRODUCTOS.filter(p => p.categoria === catPedida && p.stock > 0);
      if(candidatos.length >= 2){
        return { elegirComparar: candidatos.sort((a,b) => a.precio - b.precio),
                 tituloComparar: 'Esto es lo que tengo en ' + String(subPedida || catPedida) };
      }
      return {
        response: `🆚 Con gusto. <strong>Solo comparo productos del mismo tipo</strong> (router con router, batería con batería), que es cuando la comparativa sirve de algo.\n\nDime de qué tipo quieres y te enseño los que hay para que <em>elijas cuáles</em>:`,
        quickReplies: ['🆚 Comparar routers','🆚 Comparar baterías','🆚 Comparar cámaras','🆚 Comparar inversores','📦 Ver categorías']
      };
    }

    // Respetar el ORDEN EN QUE EL CLIENTE LOS NOMBRÓ. detectProductMentions
    // devuelve por puntuación, así que "compara A vs B" podía pintar B en la
    // primera columna y A en la segunda: uno pide una cosa y ve otra.
    let p1 = mentions[0];
    let p2 = mentions[1];
    (function(){
      const t = cleanForMatch(text);
      const pos = pr => {
        const n = cleanForMatch(pr.nombre);
        let i = t.indexOf(n);
        if(i !== -1) return i;
        // El nombre completo puede no estar literal: se usa su palabra más
        // distintiva (la más larga) como ancla.
        const w = n.split(' ').filter(x => x.length > 3).sort((a,b) => b.length - a.length)[0];
        return w ? t.indexOf(w) : -1;
      };
      const i1 = pos(p1), i2 = pos(p2);
      if(i1 !== -1 && i2 !== -1 && i2 < i1){ const tmp = p1; p1 = p2; p2 = tmp; }
    })();

    // Verificación estricta: deben ser del mismo tipo
    const coherencia = sonComparables(p1, p2);
    if(!coherencia.ok){
      let body = `🤔 <strong>Espera, esos dos no son del mismo tipo.</strong>\n\n`;
      if(coherencia.reason === 'subcategoria_diferente'){
        body += `<strong>${escapeHtml(p1.nombre)}</strong> es <em>${p1.subcategoria}</em> y <strong>${escapeHtml(p2.nombre)}</strong> es <em>${p2.subcategoria}</em> (ambos en ${p1.categoria}, pero cosas diferentes). Es como comparar un cargador con una batería: cada uno hace algo distinto.\n\n`;
      } else {
        body += `<strong>${escapeHtml(p1.nombre)}</strong> es <em>${p1.categoria}</em> y <strong>${escapeHtml(p2.nombre)}</strong> es <em>${p2.categoria}</em>. Es como comparar un televisor con una bicicleta: cada uno tiene su uso.\n\n`;
      }
      body += `Solo comparo <strong>productos del mismo tipo</strong> para que la comparativa te sea útil. Mejor dime: ¿cuál de los dos necesitas? Te muestro alternativas <em>del mismo tipo</em>:\n\n`;

      const sub1 = (p1.subcategoria||'').toUpperCase();
      const sub2 = (p2.subcategoria||'').toUpperCase();
      const alt1 = findAlternativas(p1, 2);
      const alt2 = findAlternativas(p2, 2);

      if(alt1.length > 0){
        body += `<strong>Si te interesa ${sub1}:</strong>\n`;
        alt1.forEach(p => { body += `• ${escapeHtml(p.nombre)} — ${fmtP(p)}\n`; });
      }
      if(alt2.length > 0){
        body += `\n<strong>Si te interesa ${sub2}:</strong>\n`;
        alt2.forEach(p => { body += `• ${escapeHtml(p.nombre)} — ${fmtP(p)}\n`; });
      }
      body += `\n¿Cuál de los dos tipos te sirve? Te armo la comparativa con dos del mismo tipo.`;
      return {
        response: body,
        products: [...alt1, ...alt2].slice(0,4),
        quickReplies: [
          ...(alt1.length > 0 ? ['🆚 Comparar 2 ' + sub1.toLowerCase()] : []),
          ...(alt2.length > 0 ? ['🆚 Comparar 2 ' + sub2.toLowerCase()] : []),
          '💬 WhatsApp'
        ]
      };
    }

    return buildComparacion(p1, p2);
  };

  /* ── Características REALES, no "Spec 1 vs Spec 1" ──
     La tabla comparaba specs[0] contra specs[0] por POSICIÓN. Como cada
     ficha lista lo suyo en el orden que le dio la gana, se acababan
     enfrentando cosas que no tienen nada que ver: "Libre (Multibanda)"
     contra "WiFi de Largo Alcance" bajo el rótulo "Spec 2", como si fueran
     la misma característica medida en dos productos.

     Ahora se extraen atributos con significado (potencia en W, capacidad en
     Ah, estándar Wi-Fi, resolución, tipo de onda, MPPT vs PWM, química de
     la batería…) del nombre + las specs + la descripción, y se emparejan
     por atributo. Solo se compara lo que ambos declaran; lo que solo tiene
     uno se muestra igual, pero sin fingir que el otro "pierde".

     Los patrones se validaron contra el catálogo real antes de entrar. */
  const COMP_ATRIBUTOS = [
    { id:'wifi_std', label:'Wi-Fi',
      re:/\bwi-?fi\s*(\d)\b|\b802\.11\s*(ax|ac|n)\b|\b(ax|ac)\s*\d{3,4}\b/i,
      val:m=>{ const g=(m[1]||m[2]||m[3]||'').toLowerCase();
        if(g==='6'||g==='ax') return {n:6, t:'Wi-Fi 6 (ax)'};
        if(g==='5'||g==='ac') return {n:5, t:'Wi-Fi 5 (ac)'};
        if(g==='4'||g==='n')  return {n:4, t:'Wi-Fi 4 (n)'};
        return null; }, mas:true },
    { id:'wifi_vel', label:'Velocidad Wi-Fi', re:/\b(?:ac|ax)\s*(\d{3,4})\b/i,
      val:m=>({n:+m[1], t:m[1]+' Mbps'}), mas:true },
    { id:'potencia', label:'Potencia', re:/(\d+(?:[.,]\d+)?)\s*(k)?\s*w(?:atts?|\b)/i,
      val:m=>{ const n=parseFloat(m[1].replace(',','.'))*(m[2]?1000:1);
        return n>0 && n<=100000 ? {n, t: n>=1000 ? (n/1000).toString().replace(/\.0$/,'')+' kW' : n+' W'} : null; }, mas:true },
    { id:'capacidad', label:'Capacidad', re:/(\d+(?:[.,]\d+)?)\s*a\s*h\b/i,
      val:m=>({n:parseFloat(m[1].replace(',','.')), t:m[1]+' Ah'}), mas:true },
    { id:'mah', label:'Batería', re:/(\d{3,6})\s*m\s*ah\b/i, val:m=>({n:+m[1], t:(+m[1]).toLocaleString('es-ES')+' mAh'}), mas:true },
    { id:'voltaje', label:'Voltaje', re:/(\d+(?:[.,]\d+)?)\s*v(?:olt|\b)/i,
      val:m=>{ const n=parseFloat(m[1].replace(',','.')); return n>0&&n<=1000?{n, t:m[1]+'V'}:null; }, mas:null },
    { id:'amperaje', label:'Amperaje', re:/(\d+(?:[.,]\d+)?)\s*a(?:mp|mperes?|\b)(?!h)/i,
      val:m=>{ const n=parseFloat(m[1].replace(',','.')); return n>0&&n<=500?{n, t:m[1]+'A'}:null; }, mas:true },
    { id:'resolucion', label:'Resolución', re:/\b(4k|2k|1440p|1080p|720p|ultra\s*hd|full\s*hd)\b/i,
      val:m=>{ const s=m[1].toLowerCase().replace(/\s+/g,' ');
        const tab={'4k':2160,'ultra hd':2160,'2k':1440,'1440p':1440,'1080p':1080,'full hd':1080,'720p':720};
        return {n:tab[s]||0, t:m[1].toUpperCase()}; }, mas:true },
    { id:'megapixel', label:'Megapíxeles', re:/(\d+(?:[.,]\d+)?)\s*mp\b/i,
      val:m=>({n:parseFloat(m[1].replace(',','.')), t:m[1]+' MP'}), mas:true },
    { id:'puertos', label:'Puertos', re:/\b(gigabit|10\/100\/1000|fast\s*ethernet|10\/100)\b/i,
      val:m=>{ const g=/gigabit|1000/i.test(m[1]); return {n:g?1000:100, t:g?'Gigabit (1000 Mbps)':'Fast Ethernet (100 Mbps)'}; }, mas:true },
    { id:'bandas', label:'Bandas', re:/\b(doble\s*banda|dual\s*band|tri\s*banda|2\.4\s*ghz|5\s*ghz)\b/i,
      val:m=>{ const s=m[1].toLowerCase(); if(/tri/.test(s)) return {n:3,t:'Triple banda'};
        if(/doble|dual/.test(s)) return {n:2,t:'Doble banda (2.4 + 5 GHz)'};
        return /5/.test(s)?{n:2,t:'5 GHz'}:{n:1,t:'2.4 GHz'}; }, mas:true },
    { id:'onda', label:'Tipo de onda', re:/\b(onda[s]?\s*pura|senoidal\s*pura|pure\s*sine|onda\s*modificada|onda\s*cuadrada)\b/i,
      val:m=>/pura|pure|senoidal/i.test(m[1])?{n:2,t:'Onda pura (senoidal)'}:{n:1,t:'Onda modificada'}, mas:true },
    { id:'controlador', label:'Controlador', re:/\b(mppt|pwm)\b/i,
      val:m=>/mppt/i.test(m[1])?{n:2,t:'MPPT (más eficiente)'}:{n:1,t:'PWM'}, mas:true },
    { id:'quimica', label:'Química', re:/\b(lifepo4|litio\s*hierro|li-?ion|litio|plomo[\s-]*[aá]cido|agm|gel)\b/i,
      val:m=>{ const s=m[1].toLowerCase();
        if(/lifepo4|hierro/.test(s)) return {n:3,t:'LiFePO4 (más vida útil)'};
        if(/litio|ion/.test(s)) return {n:2,t:'Litio'};
        return {n:1,t:'Plomo-ácido'}; }, mas:true },
    { id:'nocturna', label:'Visión nocturna', re:/\b(visi[oó]n\s*nocturna|infrarroj|night\s*vision)\b/i,
      val:()=>({n:1,t:'Sí'}), mas:true },
    { id:'almacen', label:'Almacenamiento', re:/(\d+)\s*(gb|tb)\b/i,
      val:m=>({n:+m[1]*(/tb/i.test(m[2])?1024:1), t:m[1]+m[2].toUpperCase()}), mas:true },
    { id:'movil', label:'Red móvil', re:/\b(5g|4g\s*lte|4g|lte|3g)\b/i,
      val:m=>{ const s=m[1].toLowerCase(); return {n:/5g/.test(s)?5:/4g|lte/.test(s)?4:3, t:m[1].toUpperCase()}; }, mas:true },
    { id:'antenas', label:'Antenas', re:/(\d+)\s*antenas?\b/i, val:m=>({n:+m[1], t:m[1]+' antenas'}), mas:true },
    { id:'mimo', label:'MU-MIMO', re:/\b(mu-?\s?mimo)\b/i, val:()=>({n:1,t:'Sí'}), mas:true },
    { id:'poe', label:'PoE', re:/\b(poe|power\s*over\s*ethernet)\b/i, val:()=>({n:1,t:'Sí'}), mas:true },
    { id:'pantalla', label:'Pantalla', re:/\b(pantalla\s*lcd|lcd|display)\b/i, val:()=>({n:1,t:'Sí'}), mas:true },
    { id:'alcance', label:'Alcance', re:/(\d+)\s*(?:m|metros)\s*(?:de\s*)?(?:alcance|cobertura|distancia)/i,
      val:m=>({n:+m[1], t:m[1]+' m'}), mas:true },
  ];

  function extraerAtributos(p){
    const texto = [p.nombre, (p.specs||[]).join(' · '), p.descripcion||''].join(' · ');
    const out = {};
    COMP_ATRIBUTOS.forEach(a=>{
      const m = texto.match(a.re);
      if(!m) return;
      const v = a.val(m);
      if(v) out[a.id] = { ...v, label:a.label, mas:a.mas };
    });
    return out;
  }

  function buildComparacion(p1, p2){
    const rows = [];
    rows.push({label:'Producto', v1:p1.nombre, v2:p2.nombre, img1:p1.imagen, img2:p2.imagen, isHeader:true});

    // ─── FILA 1: Precio ───
    const precioGanador = p1.precio < p2.precio ? 1 : (p2.precio < p1.precio ? 2 : 0);
    const _mixto = _esMN(p1) !== _esMN(p2);
    rows.push({label:(_esMN(p1) && _esMN(p2)) ? 'Precio MN' : 'Precio USD', v1:fmtP(p1), v2:fmtP(p2), v1MN:fmtMNde(p1), v2MN:fmtMNde(p2), winner:_mixto ? 0 : precioGanador, lowerBetter:true});

    // ─── FILA 2: Diferencia de precio ───
    const diff = Math.abs(p1.precio - p2.precio);
    const diffPct = Math.round((diff / Math.max(p1.precio, p2.precio)) * 100);
    if(diff > 0 && !_mixto){   // USD contra MN no se resta: son monedas distintas
      rows.push({
        label:'Diferencia',
        v1: p1.precio < p2.precio ? `${diffPct}% más barato` : `${diffPct}% más caro`,
        v2: p2.precio < p1.precio ? `${diffPct}% más barato` : `${diffPct}% más caro`,
        winner: p1.precio < p2.precio ? 1 : 2,
        lowerBetter:true
      });
    }

    // ─── FILA 3: Oferta ───
    const enOferta1 = p1.precioOriginal > 0 && p1.precioOriginal > p1.precio;
    const enOferta2 = p2.precioOriginal > 0 && p2.precioOriginal > p2.precio;
    if(enOferta1 || enOferta2){
      const off1 = enOferta1 ? Math.round((1 - p1.precio/p1.precioOriginal)*100) : 0;
      const off2 = enOferta2 ? Math.round((1 - p2.precio/p2.precioOriginal)*100) : 0;
      rows.push({
        label:'Oferta',
        v1: enOferta1 ? `-${off1}% (era ${fmtP(p1, p1.precioOriginal)})` : 'Sin oferta',
        v2: enOferta2 ? `-${off2}% (era ${fmtP(p2, p2.precioOriginal)})` : 'Sin oferta',
        winner: off1 > off2 ? 1 : (off2 > off1 ? 2 : 0)
      });
    }

    // ─── FILA 4: Stock ───
    rows.push({
      label:'Disponibilidad',
      v1: p1.stock===0 ? '❌ Agotado' : (p1.stock<=3 ? `⚠️ Solo ${p1.stock} u` : `✅ ${p1.stock} u`),
      v2: p2.stock===0 ? '❌ Agotado' : (p2.stock<=3 ? `⚠️ Solo ${p2.stock} u` : `✅ ${p2.stock} u`),
      winner: p1.stock>0 && p2.stock===0 ? 1 : (p2.stock>0 && p1.stock===0 ? 2 : (p1.stock>p2.stock?1:(p2.stock>p1.stock?2:0)))
    });

    // ─── FILA 5: Categoría ───
    rows.push({label:'Categoría', v1: (catIcon(p1.categoria)+' '+p1.categoria), v2:(catIcon(p2.categoria)+' '+p2.categoria)});

    // ─── FILA 6: Tipo ───
    if(p1.subcategoria || p2.subcategoria) rows.push({label:'Tipo', v1:p1.subcategoria||'—', v2:p2.subcategoria||'—'});

    // ─── FILA 7: características emparejadas por significado ───
    const a1 = extraerAtributos(p1), a2 = extraerAtributos(p2);
    const claves = COMP_ATRIBUTOS.map(a => a.id).filter(id => a1[id] || a2[id]);
    claves.forEach(id => {
      const x = a1[id], y = a2[id];
      const etiqueta = (x || y).label;
      let ganador;
      if(x && y && x.mas === true && x.n !== y.n) ganador = x.n > y.n ? 1 : 2;
      else if(x && !y) ganador = 1;          // solo uno lo declara
      else if(y && !x) ganador = 2;
      else ganador = 0;
      rows.push({ label: etiqueta, v1: x ? x.t : '—', v2: y ? y.t : '—', winner: ganador });
    });

    // Lo que no encajó en ningún atributo se enseña tal cual, en su propia
    // fila para cada producto: es información útil, pero enfrentarla entre
    // sí sería inventar una comparación que no existe.
    const sueltas = p => (p.specs||[]).filter(sp => !COMP_ATRIBUTOS.some(a => a.re.test(String(sp))));
    const s1s = sueltas(p1), s2s = sueltas(p2);
    if(s1s.length || s2s.length){
      rows.push({ label:'Otras', v1: s1s.join(' · ') || '—', v2: s2s.join(' · ') || '—', winner: 0 });
    }

    // ─── FILA 8: Garantía ───
    if(p1.garantia || p2.garantia){
      rows.push({label:'Garantía', v1:p1.garantia||'Estándar', v2:p2.garantia||'Estándar'});
    }

    // ─── FILA 9: Condición ───
    if(p1.usado || p2.usado){
      rows.push({
        label:'Condición',
        v1: p1.usado ? '♻️ Usado' : '✨ Nuevo',
        v2: p2.usado ? '♻️ Usado' : '✨ Nuevo',
        winner: p1.usado && !p2.usado ? 2 : (p2.usado && !p1.usado ? 1 : 0)
      });
    }

    // Antes había aquí una fila "Relación specs/$" que dividía el NÚMERO de
    // viñetas de la ficha entre el precio y coronaba un ganador. Contar
    // cuántas frases escribió el admin no mide nada del producto: tres
    // viñetas escuetas ganaban a dos detalladas. Se quita.
    // Para comparar de verdad se usan las características extraídas arriba.
    // ─── VEREDICTO INTELIGENTE ───
    let verdict = '';
    const mismoTipo = p1.subcategoria === p2.subcategoria;
    const nombreCorto1 = p1.nombre.length > 35 ? p1.nombre.slice(0,35)+'…' : p1.nombre;
    const nombreCorto2 = p2.nombre.length > 35 ? p2.nombre.slice(0,35)+'…' : p2.nombre;

    // Caso 1: alguno agotado
    if(p1.stock === 0 && p2.stock > 0){
      verdict = `🥇 <strong>${escapeHtml(p2.nombre)}</strong> gana por disponibilidad: el otro está agotado. Si te interesa el agotado, te puedo avisar cuando vuelva o mostrarte alternativas.`;
    } else if(p2.stock === 0 && p1.stock > 0){
      verdict = `🥇 <strong>${escapeHtml(p1.nombre)}</strong> gana por disponibilidad: el otro está agotado. Si te interesa el agotado, te puedo avisar cuando vuelva o mostrarte alternativas.`;
    } else if(p1.stock === 0 && p2.stock === 0){
      verdict = `⚠️ Ambos están agotados ahora mismo. Pídeme alternativas similares que sí tenga disponibles.`;
    } else {
      // Ambos disponibles → análisis profundo
      // Puntos fuertes de cada uno
      const puntos1 = [];
      const puntos2 = [];
      // Precio
      if(_mixto){
        // una en USD y otra en MN no se restan: sin punto de precio
      } else if(p1.precio < p2.precio){
        puntos1.push(`más accesible por ${fmtP(p1, diff)} (${diffPct}% menos)`);
      } else if(p2.precio < p1.precio){
        puntos2.push(`más accesible por ${fmtP(p1, diff)} (${diffPct}% menos)`);
      }
      // Características medibles en las que uno gana al otro (potencia,
      // capacidad, resolución…), no cuántas viñetas tiene la ficha.
      const gana1 = [], gana2 = [];
      COMP_ATRIBUTOS.forEach(a => {
        const x = a1[a.id], y = a2[a.id];
        if(x && y && a.mas === true && x.n !== y.n){ (x.n > y.n ? gana1 : gana2).push(a.label.toLowerCase() + ' (' + (x.n > y.n ? x.t : y.t) + ')'); }
      });
      if(gana1.length) puntos1.push('mejor en ' + gana1.slice(0,3).join(', '));
      if(gana2.length) puntos2.push('mejor en ' + gana2.slice(0,3).join(', '));
      // Oferta
      if(enOferta1 && (!enOferta2 || (enOferta2 && (p1.precioOriginal - p1.precio) > (p2.precioOriginal - p2.precio)))){
        const off1 = Math.round((1 - p1.precio/p1.precioOriginal)*100);
        puntos1.push(`en oferta (${off1}% de descuento)`);
      }
      if(enOferta2 && (!enOferta1 || (enOferta1 && (p2.precioOriginal - p2.precio) > (p1.precioOriginal - p1.precio)))){
        const off2 = Math.round((1 - p2.precio/p2.precioOriginal)*100);
        puntos2.push(`en oferta (${off2}% de descuento)`);
      }
      // Stock
      if(p1.stock > p2.stock && p2.stock <= 3){
        puntos1.push(`más stock disponible (${p1.stock} vs ${p2.stock})`);
      } else if(p2.stock > p1.stock && p1.stock <= 3){
        puntos2.push(`más stock disponible (${p2.stock} vs ${p1.stock})`);
      }
      // Condición
      if(!p1.usado && p2.usado){
        puntos1.push(`nuevo (el otro es usado)`);
      } else if(!p2.usado && p1.usado){
        puntos2.push(`nuevo (el otro es usado)`);
      }
      // Garantía
      if(p1.garantia && !p2.garantia){
        puntos1.push(`garantía específica (${escapeHtml(p1.garantia)})`);
      } else if(p2.garantia && !p1.garantia){
        puntos2.push(`garantía específica (${escapeHtml(p2.garantia)})`);
      }

      // Construir veredicto
      let partes = [];
      if(puntos1.length > 0){
        partes.push(`🟢 <strong>${escapeHtml(nombreCorto1)}</strong>: ${puntos1.join(', ')}`);
      }
      if(puntos2.length > 0){
        partes.push(`🟢 <strong>${escapeHtml(nombreCorto2)}</strong>: ${puntos2.join(', ')}`);
      }

      if(partes.length === 0){
        verdict = `🤝 <strong>Están parejos</strong> en specs, precio y disponibilidad. La decisión es por marca o preferencia personal.`;
      } else {
        verdict = `<strong>Análisis lado a lado:</strong>\n${partes.join('\n')}\n\n`;
        // Recomendación final según perfiles
        let recomendaciones = [];
        if(p1.precio < p2.precio){
          recomendaciones.push(`Si tu prioridad es <strong>ahorrar</strong>: ${escapeHtml(nombreCorto1)}`);
        } else if(p2.precio < p1.precio){
          recomendaciones.push(`Si tu prioridad es <strong>ahorrar</strong>: ${escapeHtml(nombreCorto2)}`);
        }
        if(gana1.length > gana2.length){
          recomendaciones.push(`Si tu prioridad son las <strong>prestaciones</strong>: ${escapeHtml(nombreCorto1)}`);
        } else if(gana2.length > gana1.length){
          recomendaciones.push(`Si tu prioridad son las <strong>prestaciones</strong>: ${escapeHtml(nombreCorto2)}`);
        }
        if(recomendaciones.length > 0){
          verdict += `🎯 <strong>Mi recomendación:</strong>\n${recomendaciones.join('\n')}\n\n`;
        }
        verdict += `¿Para qué lo necesitas? Con tu caso de uso te digo cuál encaja mejor.`;
      }
    }

    return {
      response: `🆚 <strong>Comparación detallada</strong> entre dos ${p1.subcategoria || p1.categoria} (${mismoTipo ? 'mismo tipo ✅' : 'categorías relacionadas'}):\n\nAquí tienes la ficha completa lado a lado, con análisis de puntos fuertes y recomendación al final 👇`,
      compare: {p1, p2, rows, verdict},
      quickReplies: ['📦 Ver ficha ' + (p1.nombre.length>20?p1.nombre.slice(0,20)+'…':p1.nombre), '📦 Ver ficha ' + (p2.nombre.length>20?p2.nombre.slice(0,20)+'…':p2.nombre), '💬 WhatsApp']
    };
  }

  // ════════════════════════════════════════════════════════════
  //  RESPUESTA TÉCNICA — "qué router tiene puerto WAN"
  // ════════════════════════════════════════════════════════════
  R.tecnico = (text) => {
    const techKeys = detectTechTerms(text);
    if(techKeys.length === 0) return R.fallback(text);

    let catFiltro = null;
    let subcatFiltro = null;
    const m = text.toLowerCase();
    if(/\brouter|switch|antena|repetidor|cpe\b/.test(m)){ catFiltro = 'WIFI'; if(/\brouter\b/.test(m)) subcatFiltro = 'ROUTERS'; else if(/\bswitch\b/.test(m)) subcatFiltro = 'SWITCHES'; else if(/\bantena|cpe\b/.test(m)) subcatFiltro = 'ROUTERS'; }
    else if(/\binversor\b/.test(m)){ catFiltro = 'ENERGIA'; subcatFiltro = 'INVERSORES'; }
    else if(/\bbater[ií]a|baterias\b/.test(m)){ catFiltro = 'ENERGIA'; subcatFiltro = 'BATERÍAS'; }
    else if(/\bpanel solar|placa solar\b/.test(m)){ catFiltro = 'ENERGIA'; subcatFiltro = 'PANELES SOLARES'; }
    else if(/\bcontrolador solar|controlador de carga\b/.test(m)){ catFiltro = 'ENERGIA'; subcatFiltro = 'CONTROLADORES SOLARES'; }
    else if(/\bcargador\b/.test(m)){ catFiltro = 'ENERGIA'; subcatFiltro = 'CARGADORES'; }
    else if(/\bc[aá]mara|camaras\b/.test(m)){ catFiltro = 'SEGURIDAD'; subcatFiltro = 'CÁMARAS'; }
    else if(/\balarma\b/.test(m)){ catFiltro = 'SEGURIDAD'; subcatFiltro = 'ALARMAS'; }
    else if(/\bcerradura\b/.test(m)){ catFiltro = 'SEGURIDAD'; subcatFiltro = 'CERRADURAS'; }
    else if(/\bcarro|auto|veh[ií]culo\b/.test(m)) catFiltro = 'CARROS';
    else if(/\bmoto\b/.test(m)) catFiltro = 'MOTOS';
    else if(/\bcelular|tel[ée]fono|m[oó]vil\b/.test(m)) catFiltro = 'CELULARES';

    let products = findProductsByTechSpec(techKeys, 12);
    if(subcatFiltro){
      const subFiltered = products.filter(p => (p.subcategoria||'').toUpperCase() === subcatFiltro);
      if(subFiltered.length > 0) products = subFiltered;
      else if(catFiltro) products = products.filter(p => p.categoria === catFiltro);
    } else if(catFiltro){
      products = products.filter(p => p.categoria === catFiltro);
    }
    // Filtrar por presupuesto si hay
    if(_context.presupuesto){
      products = products.filter(p => p.precio <= _context.presupuesto);
    }
    products = products.slice(0, 4);

    if(products.length === 0){
      const explicas = techKeys.map(k => buildTechExplanation(k)).filter(Boolean);
      // Quien pregunta "¿qué es onda pura?" quiere la explicación, no un aviso
      // de inventario. Empezar por "no encontré productos" contestaba a otra
      // pregunta antes que a la suya.
      const esDefinicion = /\b(qu[eé] es|qu[eé] son|qu[eé] significa|qu[eé] quiere decir|para qu[eé] sirve|expl[ií]ca(me)?|def[ií]ne(me)?|en qu[eé] consiste)\b/.test(String(text || '').toLowerCase());
      /* «Quiero la Cerradura Inteligente Biométrica…» no pregunta por la
         biometría: nombra un producto, y si está agotado es SU ficha la que
         toca, no «no tengo nada con esa característica» más un glosario. */
      if(!esDefinicion){
        const _qn = _expandirConsulta(cleanForMatch(text));
        const nombrado = findProducts(text, 3, {includeAgotados:true})
          .find(p => !(p.stock > 0) && _matchFuerte(p, _qn));
        if(nombrado) return buildDetalle(nombrado, text);
      }
      const sinStock = `🔍 Ahora mismo no tengo productos disponibles con esa característica${_context.presupuesto ? ` y presupuesto de $${_context.presupuesto}` : ''}.`;
      let body = esDefinicion
        ? (explicas.join('\n\n') + (explicas.length ? '\n\n' : '') + sinStock)
        : (sinStock + (explicas.length ? '\n\n' + explicas.join('\n\n') : ''));
      body += `\n\n¿Quieres ver todos los productos de alguna categoría? Toca una opción:`;
      return {
        response: body,
        quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
      };
    }

    let body = '';
    const explicas = techKeys.map(k => buildTechExplanation(k)).filter(Boolean);
    if(explicas.length > 0){
      body += explicas.join('\n\n') + '\n\n';
    }

    body += `🎯 <strong>Productos disponibles que cumplen</strong>${catFiltro ? ` en ${catIcon(catFiltro)} ${catFiltro}${subcatFiltro ? ' / ' + subcatFiltro : ''}` : ''}${_context.presupuesto ? ` (hasta ${fmtUSD(_context.presupuesto)})` : ''}:\n\n`;
    products.forEach((p, i) => {
      const matchingSpecs = (p.specs||[]).filter(s => {
        const sClean = cleanForMatch(s);
        return techKeys.some(k => {
          const kSyns = Object.entries(KNOWLEDGE_SYNONYMS).filter(([_,v])=>v===k).map(([kk])=>cleanForMatch(kk));
          kSyns.push(cleanForMatch(k));
          return kSyns.some(syn => _matchTermino(sClean, syn));
        });
      });
      body += `<strong>${i+1}.</strong> <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)}\n`;
      if(matchingSpecs.length > 0){
        body += `   ✅ ${matchingSpecs.slice(0,2).map(s => escapeHtml(s)).join(' · ')}\n`;
      }
      body += `   📦 ${stockText(p)} | ${catIcon(p.categoria)} ${p.categoria}\n`;
    });
    body += `\nToca cualquier tarjeta para ver la ficha completa. ¿Quieres que <em>compare dos de estos</em>?`;

    return {
      response: body,
      products: products,
      quickReplies: products.length >= 2 ? ['🆚 Comparar dos de estos','💬 WhatsApp'] : ['💬 WhatsApp','📦 Ver categorías'],
      // "Sí" a "¿comparo dos de estos?" abre el selector de comparación con
      // los que se acaban de enseñar, que es lo que se acaba de ofrecer.
      siDigoSi: () => products.length >= 2
        ? { response: '🆚 Va. <strong>Toca el primero</strong> que quieras comparar:',
            elegirComparar: products, tituloComparar: 'De los que te acabo de mostrar' }
        : { response: 'Para comparar necesito al menos dos del mismo tipo, y aquí solo tengo uno. Dime otro producto y te los pongo lado a lado.',
            quickReplies: ['📦 Categorías','💬 WhatsApp'] }
    };
  };

  function buildTechExplanation(key){
    const info = KNOWLEDGE[key];
    if(!info) return '';
    return `📖 <strong>${info.term}</strong>\n${info.what}\n<em>¿Para qué sirve?</em> ${info.why}\n<em>¿Cómo se usa?</em> ${info.how}`;
  }

  // ════════════════════════════════════════════════════════════
  //  RECOMENDACIÓN (con presupuesto)
  // ════════════════════════════════════════════════════════════
  R.recomendacion = (text) => {
    const t = normalize(text);
    /* Pedir "lo más caro" y recibir los cuatro más baratos es contestar lo
       contrario. El orden por defecto sigue siendo de menor a mayor. */
    const _caro = /\b(m[aá]s|mas) (car\w*|costos\w*)\b/.test(t);
    const _barato = /\b(m[aá]s|mas) (barat\w*|econom\w*)\b/.test(t);
    let categoria = null;
    if(/(vigilar|vigilancia|c[aá]mara.*seguridad|casa.*segura|negocio.*segur|robo|ladrones|intrusos|proteger.*casa|cuidar.*casa|esp[ií]a)/.test(t)) categoria = 'SEGURIDAD';
    // El TIPO de producto manda sobre la tecnología que lo acompaña: "cámara
    // wifi" es una cámara, no un router. Antes /wifi/ se evaluaba antes que
    // /cámara/ y "necesito una cámara wifi para el patio" devolvía switches.
    else if(/(c[aá]mara|camaras|cameras|alarma|cerradura|timbre)/.test(t)) categoria = 'SEGURIDAD';
    else if(/(bater[ií]a|inversor|controlador|panel solar|cargador)/.test(t)) categoria = 'ENERGIA';
    else if(/(internet|wifi|se[ñn]al.*wifi|red wifi|conect.*internet|navegar|ver.*netflix|streaming|descargar)/.test(t)) categoria = 'WIFI';
    else if(/(apag[oó]n|luz.*casa|sin luz|sin corriente|cargar.*celular.*apag[oó]n|energ[ií]a.*casa|respaldo|planta el[eé]ctrica)/.test(t)) categoria = 'ENERGIA';
    else if(/(cocinar|comida|nevera|lavadora|olla|arroz|plancha|licuadora|electrodom|tostadora|microondas)/.test(t)) categoria = 'HOGAR';
    else if(/(escuchar m[uú]sica|m[uú]sica|fiesta|sonido|altavoz|parlante|bocina|aud[ií]fono|auricular)/.test(t)) categoria = 'AUDIO';
    else if(/(jugar|gaming|videojuego|consola|play|nintendo|xbox|gamer|controles?)/.test(t)) categoria = 'JUEGOS';
    else if(/(wifi|router|antena|repetidor|cpe|switch)/.test(t)) categoria = 'WIFI';
    else if(/(energ[ií]a|bater[ií]a|solar|inversor|panel|carga|planta|controlador)/.test(t)) categoria = 'ENERGIA';
    else if(/(c[aá]mara|camaras|cameras|seguridad|alarma|cerradura)/.test(t)) categoria = 'SEGURIDAD';
    else if(/(carro|auto|coche|veh[ií]culo|autom[oó]vil|accesorio.*auto)/.test(t)) categoria = 'CARROS';
    else if(/(moto[s]?|motocicleta|scooter)/.test(t)) categoria = 'MOTOS';
    else if(/(casa|hogar)/.test(t)) categoria = 'HOGAR';
    else if(/(celular|tel[ée]fono|m[oó]vil|smartphone|androide|iphone)/.test(t)) categoria = 'CELULARES';
    else if(/(computadora|laptop|pc|notebook|netbook|tablet)/.test(t)) categoria = 'PC Y LAPTOPS';
    else if(/(gym|gimnasio|pesas|fitness|ejercicio|m[uú]sculo)/.test(t)) categoria = 'GYM';
    else if(/(herramienta|tornillo|taladro|martillo|u[ú]tiles|trabajo)/.test(t)) categoria = 'UTILES';
    else if(/\b(ropa|shorts?|pantal[oó]n|camisa|blusa|vestido|chaqueta|abrigo|lencer[ií]a|traje de ba[ñn]o|underwear)\b/.test(t)) categoria = 'ROPA';

    /* La palabra «gaming» daba la categoría JUEGOS, y JUEGOS (como PC Y
       LAPTOPS y TARJETAS) está apagada en el panel: no tiene productos en la
       tienda. «En este momento la categoría JUEGOS está agotada» es falso —no
       está agotada, no se vende— y de paso mandaba a «ver otras categorías». Si
       la categoría no tiene ninguno visible, no existe para el cliente. */
    if(categoria && !PRODUCTOS.some(p => p.categoria === categoria)) categoria = null;
    if(categoria){
      const dispCount = PRODUCTOS.filter(p => p.categoria === categoria && p.stock > 0).length;
      if(dispCount === 0){
        return {
          response: `📦 En este momento la categoría <strong>${catIcon(categoria)} ${categoria}</strong> está <em style="color:#ff8888">agotada</em>. Tenemos productos disponibles en otras categorías. ¿Quieres verlas?`,
          quickReplies: ['📦 Categorías disponibles','💬 WhatsApp']
        };
      }
    }

    if(!categoria){
      // Si hay presupuesto pero no categoría, buscar con el presupuesto
      if(_context.presupuesto){
        const prods = PRODUCTOS.filter(p => p.stock > 0 && p.precio <= _context.presupuesto)
          .sort((a,b) => b.precio - a.precio).slice(0,3);
        if(prods.length > 0){
          const _vm = PRODUCTOS.filter(p => p.stock > 0 && p.precio <= _context.presupuesto)
            .sort((a,b) => b.precio - a.precio).slice(3);
          return {
            response: `💰 Con tu presupuesto de <strong>${fmtUSD(_context.presupuesto)}</strong> tienes estas opciones disponibles (las más caras primero, que dan más valor):\n\nDime qué tipo de producto te interesa para afinar la recomendación.`,
            products: prods.slice(0, 3),
            verMas: _vm.length ? { lista: _vm.slice(0, 12) } : null,
            quickReplies: (_vm.length ? [_VER_MAS] : []).concat(['📦 Categorías','🆚 Comparar dos de estos','💬 WhatsApp']).slice(0, 4)
          };
        }
      }
      /* Superlativo sin decir de qué: los extremos del catálogo, que es lo
         que se preguntó. */
      if(_caro || _barato){
        const _todos = PRODUCTOS.filter(p => p.stock > 0)
          .sort((a,b) => _caro ? b.precio - a.precio : a.precio - b.precio).slice(0,4);
        if(_todos.length) return {
          response: `💰 Lo <strong>${_caro ? 'más caro' : 'más barato'}</strong> que tengo disponible ahora mismo:\n\nSi me dices de qué tipo lo buscas (router, cámara, inversor…) te lo afino.`,
          products: _todos,
          quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
        };
      }
      const _pun = _buscarPuntuados(text.replace(/^(necesito|busco|quiero|recomi[ée]ndame|sugi[ée]reme|para)/g,' ').trim());
      if(_pun.length > 0){
        const d = _respuestaGenerica(_pun,
          `🎯 Según lo que me dices, esto es lo que mejor encaja del catálogo (disponible ahora). Mira cuál te sirve:`,
          '🎯 Para recomendarte bien necesito afinar un poco. ',
          ['🆚 Comparar dos de estos','💬 WhatsApp']);
        return d;
      }
      // Palabras de categoría sin nada más concreto: se pregunta por tipos.
      { const _cs = _categoriaPorSinonimo(text);
        const _pc = _cs && _preguntaPorCategoria(_cs, text, '🎯 Para eso tengo varias cosas distintas. ');
        if(_pc) return _pc; }
      /* Lo que pidió existe pero hoy está agotado: decirlo (y ofrecer el aviso)
         es la respuesta; volver a preguntarle «¿para qué lo necesitas?» a quien
         ya dijo que quiere un router lo manda a la puerta. */
      const _agot = findProducts(text.replace(/^(necesito|busco|quiero|recomi[ée]ndame|sugi[ée]reme|para)/g,' ').trim(), 3, {includeAgotados:true});
      /* Solo vale lo que comparte una palabra con lo pedido EN EL NOMBRE: «router
         para ver netflix» casaba con un Smart TV por la palabra netflix. */
      const _pal = cleanForMatch(text).split(' ').filter(w => w.length >= 4 && !/^(quiero|necesito|busco|para|tienen|tiene|comprar|algo|unos|unas|como|este|esta)$/.test(w));
      const _agotRel = _agot.filter(p => _pal.some(w => cleanForMatch(p.nombre).split(' ').includes(w) || cleanForMatch(p.nombre).includes(w)));
      if(_agotRel.length > 0 && _agotRel.every(p => !(p.stock > 0))){
        return {
          response: `📦 Eso lo manejo, pero hoy está <strong>agotado</strong>: ${_agotRel.map(p => '<strong>' + String(p.nombre).split('|')[0].trim() + '</strong>').join(', ')}. Toca «Avísame» y te escribimos en cuanto entre, o consúltanos por WhatsApp por alternativas:`,
          products: _agotRel,
          quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Ofertas']
        };
      }
      return {
        response: `🎯 Cuéntame un poco más: ¿para qué lo necesitas? Por ejemplo:\n• <em>"para tener internet en una finca sin fibra"</em>\n• <em>"para vigilar mi casa de noche"</em>\n• <em>"para cargar mi celular cuando hay apagón"</em>\n\nCon eso te recomiendo el producto justo.`,
        quickReplies: ['📦 Ver categorías','🔥 Ofertas']
      };
    }

    let prods = PRODUCTOS
      .filter(p => p.categoria === categoria && p.stock > 0);
    // Si dijo el tipo exacto ("qué cámara me recomiendas"), no se le enseña la
    // categoría entera: pedía una cámara y le salían la cerradura y el timbre,
    // que también son SEGURIDAD. R.busqueda ya afinaba así; aquí no.
    const _subPedida = _detectarSubcategoria(text);
    const _porSub = _subPedida ? prods.filter(p => p.subcategoria === _subPedida) : [];
    if(_porSub.length) prods = _porSub;
    if(_context.presupuesto){
      const _dentro = prods.filter(p => p.precio <= _context.presupuesto);
      // Si nada del tipo pedido entra en el presupuesto se dice, no se rellena
      // con otra cosa: "tengo $30, ¿qué inversor me recomiendas?" devolvía un
      // probador de baterías, que era lo único de ENERGIA bajo ese precio.
      if(!_dentro.length && _porSub.length){
        const _barato = _porSub.slice().sort((a,b) => a.precio - b.precio)[0];
        return {
          response: `📂 No tengo nada en <strong>${escapeHtml(String(_subPedida))}</strong> por debajo de ${fmtUSD(_context.presupuesto)}. Lo más barato que tengo disponible es de <strong>${fmtP(_barato)}</strong>.\n\nSi quieres te lo enseño igual, o dime otro presupuesto y busco de nuevo.`,
          products: _porSub.slice().sort((a,b) => a.precio - b.precio).slice(0, 3),
          quickReplies: ['📦 Otras categorías','🔥 Ofertas','💬 WhatsApp']
        };
      }
      prods = _dentro;
    }
    { const _f = _filtrarApellido(text, prods);
      if(_f.aps.length && prods.length && !_f.lista.length)
        return _sinApellido(text, _f.aps, prods, _subPedida || null);
      if(_f.aps.length) prods = _f.lista; }
    prods = prods.sort((a,b) => _caro ? b.precio - a.precio : a.precio - b.precio);
    if(!prods.length){
      return {
        response: `📂 No tengo nada disponible en <strong>${catIcon(categoria)} ${categoria}</strong> por debajo de ${fmtUSD(_context.presupuesto)}. Dime otro presupuesto y te busco de nuevo, o mira las ofertas.`,
        quickReplies: ['🔥 Ofertas','📦 Otras categorías','💬 WhatsApp']
      };
    }

    const cat = CATEGORIAS.find(c => c.nombre === categoria);
    /* Dijo qué necesita pero no el tipo de producto, ni presupuesto: en vez de
       soltar los cuatro más baratos de la categoría, se pregunta por los
       tipos que hay de verdad. */
  // El tipo que pidió existe pero está agotado: se dice, no se pregunta por
  // otros tipos (la pregunta por categoría no puede ofrecerlo: filtra stock>0).
  if(_subPedida && !PRODUCTOS.some(p => p.subcategoria === _subPedida && p.stock > 0)){
    return R.busqueda(text);
  }
    if(!_porSub.length && !_context.presupuesto && !_caro && !_barato){
      const _pq = _preguntaPorCategoria(categoria, text,
        `🎯 Para eso lo tuyo es <strong>${cat.icono} ${categoria}</strong>, pero hay de varios tipos. `);
      if(_pq) return _pq;
    }
    let body = `🎯 Para lo que me pides, la categoría ideal es <strong>${cat.icono} ${categoria}</strong> (${cat.desc}).\n\n`;
    if(_context.presupuesto){
      body += `💰 Filtrando por tu presupuesto de <strong>${fmtUSD(_context.presupuesto)}</strong>:\n\n`;
    }
    const _tope = _porSub.length ? 4 : 3;      // una respuesta genérica no pasa de 3
    const _n = Math.min(_tope, prods.length);
    body += `Te muestro <em>${_n}</em> ${_n === 1 ? 'opción disponible' : 'opciones disponibles'}, ordenada${_n === 1 ? '' : 's'} por precio (de ${_caro ? 'mayor a menor' : 'menor a mayor'}). ¿Cuál te llama la atención?\n\n`;
    body += `<strong>Tip:</strong> Si quieres, me dices <em>"compara el A vs el B"</em> y te armo la tabla lado a lado.`;
    body += _avisoNevera(text, prods);
    const _resto = prods.slice(_tope);
    return {
      response: body,
      products: prods.slice(0, _tope),
      verMas: (!_porSub.length && _resto.length) ? { lista: _resto.slice(0, 12) } : null,
      quickReplies: ((!_porSub.length && _resto.length) ? [_VER_MAS] : []).concat(['🆚 Comparar dos de estos','💬 WhatsApp','📦 Otras categorías']).slice(0, 4)
    };
  };

  R.busqueda = (text) => {
    // Si nombra un tipo que existe en el catálogo, eso manda sobre la
    // puntuación difusa por descripción.
    const sub = _detectarSubcategoria(text);
    if(sub){
      const _todos = PRODUCTOS.filter(p => p.subcategoria === sub && p.stock > 0)
                              .sort((a,b) => a.precio - b.precio);
      let lista = _todos;
      if(_context.presupuesto) lista = lista.filter(p => p.precio <= _context.presupuesto);
      // Si el presupuesto deja el tipo pedido sin nada, se dice — no se cae a
      // la búsqueda difusa, que contestaba "qué inversor me recomiendas" con
      // una raqueta matamoscas porque era lo único bajo ese precio.
      /* El tipo existe pero no queda ninguno. Antes se caía a la búsqueda
         difusa: «tienen cámaras», con las 8 cámaras agotadas, contestaba con
         la ficha de un timbre porque su nombre dice «con cámara», y
         «routers» contestaba que un MikroTik concreto estaba agotado, como
         si se hubiera preguntado por ese. Se dice lo que pasa con el tipo,
         y si algo disponible lo nombra de verdad, se enseña como lo que es. */
      if(!_todos.length){
        const n = PRODUCTOS.filter(p => p.subcategoria === sub).length;
        const _qs = _expandirConsulta(cleanForMatch(text));
        // Un «relacionado» tiene que compartir una PALABRA, no solo una cifra:
        // «inversor de 3000w» ofrecía la moto eléctrica de 3000W ($1700) por
        // el «3000w» y nada más.
        const _qsPalabras = _qs.split(' ').filter(w => !/\d/.test(w)).join(' ');
        const otros = findProducts(text, 3).filter(p => p.subcategoria !== sub && _matchFuerte(p, _qsPalabras));
        let body = `📂 <strong>${escapeHtml(sub)}</strong>: ahora mismo ${n > 1 ? `los ${n} modelos están` : 'está'} <em style="color:#ff8888">agotado${n > 1 ? 's' : ''}</em>.\n\nEscríbeme por WhatsApp y te aviso en cuanto entren.`;
        if(otros.length){
          // Cada uno con su categoría: «cámaras» sin más mezclaba la de
          // reversa de un carro con las de seguridad y parecía lo mismo.
          body += `\n\nOjo, lo que sí tengo disponible con esa palabra <strong>no es lo mismo</strong>:\n`
            + otros.map(p => `• ${escapeHtml(p.nombre)} — <em>${escapeHtml(p.categoria)}${p.subcategoria ? ' › ' + escapeHtml(p.subcategoria) : ''}</em>`).join('\n');
          if(/c[aá]mara/i.test(sub) && otros.some(p => /reversa|carro/i.test(p.nombre + ' ' + p.categoria)))
            body += `\n\nLas de <strong>seguridad</strong> (para casa o negocio) están agotadas; la de <strong>reversa</strong> es para carro. ¿Cuál buscabas?`;
        }
        return {
          response: body,
          products: otros,
          quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Ofertas']
        };
      }
      if(!lista.length && _todos.length){
        return {
          response: `📂 No tengo nada en <strong>${escapeHtml(sub)}</strong> por debajo de ${fmtUSD(_context.presupuesto)}. Lo más barato que tengo disponible es de <strong>${fmtP(_todos[0])}</strong>.\n\nSi quieres te lo enseño igual, o dime otro presupuesto y busco de nuevo.`,
          products: _todos.slice(0, 3),
          quickReplies: ['📦 Otras categorías','🔥 Ofertas','💬 WhatsApp']
        };
      }
      if(lista.length){
        /* Con apellido («router wifi 7», «router gigabit») manda lo que casa
           con el apellido, no el precio: el BE230, único WiFi 7, salía
           ÚLTIMO detrás de tres routers que no lo son. Sin apellido, precio. */
        const _palSub = new Set(cleanForMatch(sub).split(' '));
        const _extra = cleanForMatch(text).split(' ')
          .filter(w => w && !_palSub.has(w) && !_RELLENO_TIPO.has(w)
                    && !/^(barat\w*|econom\w*|disponibles?|precio|cuesta|cuanto|vale)$/.test(w));
        const _conApellido = _extra.length > 0;
        let _notaApellido = '';
        if(_conApellido){
          const _qSub = _expandirConsulta(cleanForMatch(text));
          lista = lista.slice().sort((a, b) =>
            (scoreProduct(b, _qSub) - scoreProduct(a, _qSub)) || (a.precio - b.precio));
          const _f = _filtrarApellido(text, lista);
          if(_f.aps.length && !_f.lista.length) return _sinApellido(text, _f.aps, lista, sub);
          if(_f.aps.length){ lista = _f.lista; _notaApellido = _f.nota; }
        }
        let body = `📂 <strong>${escapeHtml(sub)}</strong> — tengo <em>${lista.length} disponible${lista.length>1?'s':''}</em>`;
        if(_context.presupuesto) body += ` dentro de tu presupuesto de ${fmtUSD(_context.presupuesto)}`;
        body += _conApellido ? `, primero el que mejor casa con lo que pediste:\n\n`
                             : `, de más barato a más caro:\n\n`;
        lista.slice(0, 10).forEach((p, i) => {
          body += `<strong>${i+1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`;
        });
        if(String(sub).toUpperCase() === 'ALARMAS' && !lista.some(p => /\balarma\b/.test(cleanForMatch(p.nombre))))
          body += `\n⚠️ Ojo: alarma como tal (sirena con sensores) no tengo; esto es lo que hay en esa sección, marcado como lo que es.\n`;
        body += _notaApellido;
        body += `\nToca cualquiera para ver la ficha completa.`;
        body += _avisoNevera(text, lista);
        return {
          response: body,
          products: lista.slice(0, TM_MAX_TARJETAS_CAT),
          quickReplies: lista.length >= 2
            ? ['🆚 Comparar dos de estos','📦 Otras categorías','💬 WhatsApp']
            : ['📦 Otras categorías','💬 WhatsApp']
        };
      }
    }
    const mentions = detectProductMentions(text);
    if(mentions.length === 1){
      return _detalleOLista(mentions[0], text);
    }
    if(mentions.length >= 2){
      let disponibles = mentions.filter(m => m.stock > 0);
      { const _f = _filtrarApellido(text, disponibles);
        if(_f.aps.length && disponibles.length && !_f.lista.length)
          return _sinApellido(text, _f.aps, disponibles, null);
        if(_f.aps.length) disponibles = _f.lista; }
      const lista = disponibles.length > 0 ? disponibles : mentions;
      // Uno solo con stock entre los que nombró: es ese, no «varios».
      if(disponibles.length === 1 && lista.length === 1 && mentions.length > 1) return buildDetalle(disponibles[0], text);
      return {
        response: `🔍 Encontré varios productos relacionados. ${disponibles.length > 0 ? `<em>Solo te muestro los disponibles</em>` : `<em style="color:#ff8888">Ojo: algunos están agotados</em>`}. Toca cualquiera para ver la ficha, o dime <em>"compara el A vs el B"</em>.`,
        products: lista.slice(0,3),
        verMas: lista.length > 3 ? { lista: lista.slice(3, 15) } : null,
        quickReplies: (lista.length > 3 ? [_VER_MAS] : []).concat(['🆚 Comparar dos de estos','💬 WhatsApp']).slice(0, 4)
      };
    }
    const _punt = _buscarPuntuados(text, {presupuesto: _context.presupuesto});
    const prods = _punt.slice(0, 4).map(x => x.p);
    if(prods.length === 0){
      const agotados = findProducts(text, 2, {includeAgotados:true});
      // "Ese producto lo tenemos" solo si de verdad casa con lo que pidieron
      // por nombre, subcategoría o ficha. Con la coincidencia difusa bastaba
      // que compartieran una palabra suelta: "tienen bocina JBL" —marca que
      // no existe en el catálogo— contestaba "ese producto lo tenemos pero
      // está agotado", y el vendedor quedaba desmentido por WhatsApp.
      const _qa = _expandirConsulta(cleanForMatch(text));
      const agotadoReal = agotados.find(p => _matchFuerte(p, _qa) && !_soloPalabraDeUso(_qa, p));
      if(agotadoReal) return _detalleOLista(agotadoReal, text);
      return R.fallback(text);
    }
    // Nada disponible casa por nombre, subcategoría o ficha: «lo más
    // parecido» sería enseñar lo que solo comparte una palabra de la
    // descripción. Se dice que no, con salida.
    if(!prods.some(p => _matchFuerte(p, _expandirConsulta(cleanForMatch(text))))){
      const _ag = findProducts(text, 3, {includeAgotados:true}).find(p => _matchFuerte(p, _expandirConsulta(cleanForMatch(text))) && !_soloPalabraDeUso(_expandirConsulta(cleanForMatch(text)), p));
      if(_ag) return _detalleOLista(_ag, text);
      return R.fallback(text);
    }
    // Si NINGUNO casa por nombre, subcategoría o ficha, esto no es "lo que
    // buscabas": es lo más parecido que hay. Decirlo de otra forma es lo que
    // hacía que "¿tienen paneles solares?" —que no vendemos— pareciera un sí.
    // Expandida, igual que la que se usó para buscar: si no, encuentra el
    // Smart TV con "televisores" y luego dice "eso exacto no lo tengo".
    const _q = _expandirConsulta(cleanForMatch(text));
    const _fuerte = prods.some(p => _matchFuerte(p, _q));
    /* Nada disponible casa de verdad, pero un agotado sí: preguntaron por
       ESE. «¿Tienen compresor?» con el compresor a 0 enseñaba un Changan
       CS75 como «lo más parecido», solo porque había algo con stock que
       puntuaba algo. */
    if(!_fuerte){
      const agotadoReal = findProducts(text, 3, {includeAgotados:true})
        .find(p => !(p.stock > 0) && _matchFuerte(p, _q) && !_soloPalabraDeUso(_q, p));
      if(agotadoReal) return _detalleOLista(agotadoReal, text);
    }
    /* Uno solo, y casa por nombre: eso es una ficha, no una lista de uno.
       «¿Tienes el hap ac3?» devolvía «esto es lo que tengo relacionado con
       tu búsqueda» con una sola tarjeta debajo — el mismo encabezado que
       cuando hay cuatro. La regla ya existía arriba para las menciones; en
       el camino difuso faltaba. Se exige el match fuerte a propósito: con un
       parecido flojo, «eso exacto no lo tengo, lo más cercano es esto» es la
       respuesta honesta y no debe convertirse en una ficha segura. */
    if(prods.length === 1 && _fuerte) return buildDetalle(prods[0], text);
    const _tope = _context.presupuesto ? ` (hasta ${fmtUSD(_context.presupuesto)})` : '';
    /* Duda entre tipos distintos → una pregunta con botones; si no, como mucho
       3 y «Ver más»: antes soltaba hasta 4 «relacionados» sin preguntar. */
    return _respuestaGenerica(_punt,
      _fuerte
        ? `🔍 Esto es lo que tengo <em>disponible</em> relacionado con tu búsqueda${_tope}. Toca cualquiera para ver la ficha completa:`
        : `🤔 <strong>Eso exacto no lo tengo</strong>${_tope}. Lo más parecido que manejo es esto — míralo por si te sirve, y si no, escríbeme por WhatsApp y te digo si puedo conseguirlo:`,
      _fuerte ? '🔍 Tengo varias cosas con esa palabra. ' : '🤔 Eso exacto no lo tengo, pero hay cosas cercanas. ',
      _fuerte ? ['🆚 Comparar dos de estos','💬 WhatsApp','📦 Categorías'] : ['💬 WhatsApp','📦 Categorías','🔥 Ofertas']);
  };

  R.familia = (text) => {
    const f = _familiaDe(text) || _FAMILIAS[0];
    const m = cleanForMatch(text);
    const visc = (m.match(/\b\d{1,2}w\d{2,3}\b/) || [])[0] || '';
    const pideMoto = /\b(motos?|motocicleta|scooter)\b/.test(m);
    const pool = PRODUCTOS.filter(p => _enFamilia(p, f));
    // Lo de carro primero salvo que hablen de moto: «aceite de motor» es el
    // motor del carro para quien no dice más, y un aceite de moto agotado no
    // puede ser lo primero que ve.
    const orden = (a, b) => (pideMoto ? (b.categoria === 'MOTOS') - (a.categoria === 'MOTOS')
                                      : (a.categoria === 'MOTOS') - (b.categoria === 'MOTOS')) || a.precio - b.precio;
    let disp = pool.filter(p => p.stock > 0).sort(orden);
    if(f.id === 'aceite-moto' && /\b2t\b/.test(m)) disp = disp.filter(p => /\b2t\b/.test(cleanForMatch(p.nombre)));
    if(f.id === 'aceite-moto' && /\b4t\b/.test(m)) disp = disp.filter(p => /\b4t\b/.test(cleanForMatch(p.nombre)));
    const _marcaPedida = m.replace(/\bmanol\b/g, 'mannol').split(' ')
      .filter(w => w.length >= 4 && !_FAMILIA_GENERICA.has(w) && !/^\d/.test(w));
    const _porMarca = l => l.slice().sort((a, b) =>
      (_marcaPedida.some(w => _casaPalabra(cleanForMatch(b.nombre), w)) ? 1 : 0)
      - (_marcaPedida.some(w => _casaPalabra(cleanForMatch(a.nombre), w)) ? 1 : 0)
      || orden(a, b));
    const tieneVisc = p => cleanForMatch(p.nombre).split(' ').includes(visc);
    const lineas = l => l.map((p, i) => `<strong>${i+1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>`).join('\n');
    const botones = l => l.length >= 2 ? ['🆚 Comparar dos de estos','💬 WhatsApp','📦 Categorías'] : ['💬 WhatsApp','📦 Categorías'];
    if(!disp.length){
      return { response: `${f.icono} <strong>${f.titulo}</strong>: ahora mismo no tengo ninguno disponible. Escríbeme por WhatsApp y te aviso en cuanto entren.`,
               quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Ofertas'] };
    }
    if(visc){
      const justo = _porMarca(disp.filter(tieneVisc));
      const label = visc.toUpperCase().replace(/^(\d+W)(\d+)$/, '$1-$2');
      if(justo.length){
        return { response: `${f.icono} <strong>Aceite ${label}</strong> — tengo <em>${justo.length} disponible${justo.length>1?'s':''}</em>:\n\n${lineas(justo)}\n\nToca cualquiera para ver la ficha completa.`,
                 products: justo.slice(0, TM_MAX_TARJETAS_CAT), quickReplies: botones(justo) };
      }
      const agot = pool.find(p => !(p.stock > 0) && tieneVisc(p));
      const otros = disp.slice(0, 4);
      return { response: `${f.icono} <strong>${label}</strong> ahora mismo no lo tengo${agot ? ` (el ${escapeHtml(agot.nombre)} está agotado)` : ''}. Esto es lo que sí tengo disponible en aceites:\n\n${lineas(otros)}\n\nSi tu motor pide justo ${label}, escríbeme por WhatsApp y te aviso cuando entre.`,
               products: otros, quickReplies: ['💬 WhatsApp','📦 Categorías','🔥 Ofertas'] };
    }
    const lista = _porMarca(disp).slice(0, 6);
    let body = `${f.icono} <strong>${f.titulo}</strong> — tengo <em>${disp.length} disponible${disp.length>1?'s':''}</em>:\n\n${lineas(lista)}\n\n`;
    if(f.id === 'aceite-moto' && !/\b(2t|4t)\b/.test(m)
       && disp.some(p => /\b2t\b/.test(cleanForMatch(p.nombre)))
       && disp.some(p => /\b4t\b/.test(cleanForMatch(p.nombre)))){
      body += `🏍️ <strong>¿Tu moto es 2T o 4T?</strong> No son intercambiables: el 2T se mezcla con la gasolina y el 4T va en el cárter. Dime cuál es la tuya y te dejo solo ese.`;
      return { response: body, products: lista,
               quickReplies: ['🏍️ Aceite para moto 2T', '🏍️ Aceite para moto 4T', '💬 WhatsApp'] };
    }
    body += f.pide ? `Dime ${f.pide} y te enseño solo ese.` : `Toca cualquiera para ver la ficha completa.`;
    return { response: body, products: lista, quickReplies: botones(lista) };
  };

  /* ── NAUTA HOGAR / ETECSA ──────────────────────────────────────────────
     Aquí Nauta Hogar es *el* internet de casa, y la pregunta que llega es
     siempre la misma: "¿venden módems para Nauta Hogar?". La respuesta honesta
     es que no —los da ETECSA— pero sí hay con qué mejorar la señal, así que
     decirlo y ofrecer lo que sí hay vale más que una búsqueda vacía. */
  R.noVendemos = (text) => {
    // noVendemosPara y no un find suelto: si el catálogo tiene con stock lo
    // que el patrón describe, esto no debe contestar (ver la función). Solo
    // llega aquí cuando detectIntent ya lo dio por bueno, pero un botón o una
    // llamada directa pueden entrar por la puerta de al lado.
    const hit = noVendemosPara(text) || NO_VENDEMOS[0];
    /* Línea marcada `apagado`: el producto existe pero su categoría está
       cerrada (TARJETAS, PC Y LAPTOPS…). Para Max no existe: ni se nombra,
       ni se dice que no está disponible. Se desvía como en noDisponible. */
    if(hit.apagado) return _desvioCerrada();
    // La nota es la frase entera: componerla con el nombre delante daba
    // "Laptops no los manejo. No manejo laptops." y fallaba el género.
    let body = `🙅 <strong>${hit.nota}</strong>`;
    if(hit.ofrecer) body += `\n\n✅ ${hit.ofrecer}`;
    body += `\n\nSi lo necesitas igual, escríbeme por WhatsApp y te digo si puedo conseguírtelo.`;
    const out = { response: body, quickReplies: hit.botones };
    if(hit.mostrar){
      const ps = PRODUCTOS.filter(p => p.stock > 0 && hit.mostrar.test(p.nombre)).slice(0, 3);
      if(ps.length) out.products = ps;
    }
    return out;
  };

  R.nautaHogar = (text) => {
    const m = text.toLowerCase();
    // Por NOMBRE, no por subcategoría: los repetidores del catálogo están en
    // ACCESORIOS, así que filtrar por subcategoría "REPETIDOR" no encontraba
    // ninguno y el botón "Ver Repetidores" no llevaba a nada.
    // Para MEJORAR Nauta Hogar hace falta un router con Wi-Fi y puerto WAN.
    // Quedan fuera dos familias que sí están en ROUTERS y aquí no sirven:
    //  · los 4G/LTE con ranura SIM — son para donde NO llega Nauta, no se
    //    cuelgan del equipo de ETECSA;
    //  · el Mikrotik hEX, que su propia ficha llama "router cableado" y no
    //    tiene Wi-Fi: ofrecerlo bajo un texto que promete "red Wi-Fi más
    //    rápida" es una devolución asegurada.
    const _routers = () => PRODUCTOS.filter(p => {
      if(Number(p.stock) <= 0) return false;
      const nom = p.nombre || '';
      if(!(/ROUTERS?/i.test(p.subcategoria || '') || /\brouter\b/i.test(nom))) return false;
      if(/repetidor|extensor/i.test(nom)) return false;
      const ficha = (nom + ' ' + (p.specs || []).join(' ') + ' ' + (p.descripcion || '')).toLowerCase();
      if(/\b4g\b|\blte\b|ranura (para )?sim|tarjeta sim/.test(ficha)) return false;
      if(/cableado|sin wi-?fi/.test(ficha)) return false;
      return true;
    });
    const _repetidores = () => PRODUCTOS.filter(p => Number(p.stock) > 0 &&
        /repetidor|extensor|amplificador/i.test((p.nombre || '') + ' ' + (p.subcategoria || '')));
    // fmtP(r): dentro del cerebro el precio ya viene normalizado a
    // `precio` (ver _sincronizar); `precioActual` solo existe en el JSON crudo
    // y aquí saldría $0.00 en cada línea.
    const _lista = (arr) => arr.map(r =>
        `• <strong>${escapeHtml(r.nombre)}</strong> — ${fmtP(r)}\n`).join('');
    const _COMO = `\n\n<strong>¿Cómo se conecta?</strong>\n1. Toma un cable de red (RJ45)\n2. Un extremo a un puerto <strong>LAN</strong> del módem-router de ETECSA\n3. El otro al puerto <strong>WAN</strong> de tu router nuevo\n4. Configura el router nuevo (nombre de red y contraseña)`;

    // Enseñar los routers es la salida de varias ramas y también lo que
    // significa decir "sí" a media docena de preguntas de aquí. Una sola
    // función para que todas digan lo mismo y ninguna se quede a medias.
    const _verRouters = (intro) => {
      const rs = _routers().slice(0, 4);
      if(!rs.length){
        return {
          response: '📶 Ahora mismo no tengo <strong>routers Wi-Fi</strong> disponibles. Entran cada poco: escríbeme por WhatsApp y te aviso en cuanto lleguen.',
          quickReplies: ['📡 Ver Repetidores','💬 WhatsApp']
        };
      }
      return {
        response: `${intro}\n\n${_lista(rs)}${_COMO}\n\nToca cualquiera para ver su ficha completa.`,
        products: rs,
        quickReplies: ['📡 Ver Repetidores','💬 WhatsApp']
      };
    };

    // \b tras la raíz: "repetidor\b" NO casa con "repetidores", que es como
    // se pregunta la mitad de las veces. Mismo fallo que tuvieron las averías.
    if(/\b(repetidor\w*|repitidor\w*|extensor\w*|amplificador\w*|amplificar)\b/i.test(m)){
      const rep = _repetidores().slice(0, 4);
      if(rep.length){
        return {
          response: `📡 <strong>Repetidores para amplificar la señal de Nauta Hogar</strong>\n\nSe enchufan a mitad de camino entre el equipo de ETECSA y la zona donde no llega la señal — sin cables:\n\n${_lista(rep)}\n¿Quieres detalles de alguno?`,
          products: rep, quickReplies: ['📶 Ver Routers','💬 WhatsApp'],
          // "Sí" aquí es "dame la ficha", y el más barato es por dónde empieza
          // casi todo el mundo. Se dice cuál se eligió, no se da por supuesto.
          siDigoSi: () => {
            const b = rep.slice().sort((a, c) => a.precio - c.precio)[0];
            const d = buildDetalle(b);
            d.response = `Te doy la ficha del más barato, <strong>${escapeHtml(b.nombre)}</strong>. Si querías otro, dime su nombre.\n\n` + d.response;
            return d;
          }
        };
      }
      // Decirlo, en vez de caer al texto general como si no se hubiera
      // preguntado por repetidores.
      return {
        response: `📡 Ahora mismo <strong>no tengo repetidores disponibles</strong>. Vuelven a entrar cada poco — escríbeme por WhatsApp y te aviso.\n\nMientras tanto, un router conectado al equipo de ETECSA también mejora bastante la cobertura. ¿Te los enseño?`,
        quickReplies: ['📶 Ver Routers','💬 WhatsApp'],
        siDigoSi: () => _verRouters('📶 Estos son los <strong>routers</strong> que tengo:')
      };
    }

    // "módem router adsl" contiene "router" y se colaba en esta rama, que
    // enseña equipos SIN decir antes que los módems ADSL no se venden — justo
    // lo que esta función existe para no dejar de decir.
    const _pideModem = /m[oó]dem|modem|rj11|adsl/i.test(m);
    if(!_pideModem && /\b(router|routers|enrutar)\b/i.test(m)){
      const routers = _routers().slice(0, 4);
      if(routers.length){
        return {
          response: `📶 <strong>Routers para ampliar tu Nauta Hogar</strong>\n\nSe conectan por cable a los puertos LAN del módem-router de ETECSA y crean una red Wi-Fi más rápida y con mejor alcance:\n\n${_lista(routers)}${_COMO}\n\n¿Quieres detalles de alguno?`,
          products: routers, quickReplies: ['📡 Ver Repetidores','💬 WhatsApp'],
          siDigoSi: () => {
            const b = routers.slice().sort((a, c) => a.precio - c.precio)[0];
            const d = buildDetalle(b);
            d.response = `Te doy la ficha del más barato, <strong>${escapeHtml(b.nombre)}</strong>. Si querías otro, dime su nombre.\n\n` + d.response;
            return d;
          }
        };
      }
    }

    if(/compatible|sirve para nauta|funciona con nauta|puedo usar con/i.test(m)){
      return {
        response: `📶 <strong>Equipos compatibles con Nauta Hogar</strong>\n\nETECSA da el servicio con un módem-router ADSL con puerto RJ11 (el de la línea telefónica), tipo TP-Link TD-W8901N.\n\n⚠️ <em>Esos equipos no los vendemos: los provee ETECSA.</em>\n\n✅ <strong>Lo que sí tengo, y sirve para mejorar tu red:</strong>\n• <strong>Routers</strong> → se conectan a los puertos LAN del equipo de ETECSA\n• <strong>Repetidores Wi-Fi</strong> → amplifican la señal, sin cables`,
        quickReplies: ['📶 Ver Routers','📡 Ver Repetidores','💬 WhatsApp']
      };
    }

    return {
      response: `📶 <strong>Nauta Hogar y equipos ADSL</strong>\n\nNauta Hogar funciona con un <strong>módem-router ADSL</strong> con puerto RJ11 (entrada telefónica), como el TP-Link TD-W8901N que entrega ETECSA.\n\n⚠️ <strong>Esos no los vendemos</strong> — ETECSA los provee directamente. Prefiero decírtelo antes de que pierdas el viaje.\n\n✅ <strong>Lo que sí tengo para mejorar tu señal:</strong>\n• <strong>Routers Wi-Fi</strong>: por cable al equipo de ETECSA, para una red más rápida y con más alcance.\n• <strong>Repetidores Wi-Fi</strong>: llevan la señal a los cuartos donde el equipo de ETECSA no llega.${_COMO}\n\n¿Te enseño los routers o los repetidores?`,
      quickReplies: ['📶 Ver Routers','📡 Ver Repetidores','📶 Equipos compatibles','💬 WhatsApp'],
      // "Sí" a una pregunta de dos no elige ninguna, así que Max enseña los
      // routers —que es lo que sirve en casi todos los casos— y lo dice, con
      // los repetidores a un toque. Callarse y pedir que repita la pregunta
      // es lo que hacía antes, y ahí se acababa la conversación.
      siDigoSi: () => _verRouters('Va, te enseño los <strong>routers</strong> (si lo que querías eran los repetidores, tócalo aquí abajo):')
    };
  };

  // `sinRespuesta` marca la respuesta, no el mensaje: es lo que hace que la
  // pregunta llegue al panel como "Max no supo contestar". Antes R.fallback
  // registraba la pregunta él mismo y el manejador del chat la registraba otra
  // vez con la intención de detectIntent — dos PATCH por mensaje: el contador
  // subía de dos en dos y el segundo pisaba 'desconocido' con 'fallback', así
  // que el apartado "🤷 Max no supo contestar" no podía tener nunca nada
  // dentro. Además, marcarlo aquí acierta también cuando otro manejador se
  // rinde por dentro (`return R.fallback(text)`), que antes quedaba anotado
  // como si hubiera contestado bien.
  /* Lo que hay a la venta, sacado del catálogo y no escrito a mano. La
     lista fija decía «wifi y redes» también el día que WIFI estaba apagada
     y entera agotada: «¿tienen routers?» → «eso no lo manejo… lo que sí
     tengo es wifi y redes», que se desmiente en la misma frase. */
  const _CAT_ETIQUETA = {
    'WIFI':'wifi y redes', 'ENERGIA':'energía y solar', 'CARROS':'carros', 'UTILES':'herramientas y útiles',
    'SEGURIDAD':'seguridad', 'HOGAR':'hogar', 'MOTOS':'motos', 'CELULARES':'celulares', 'AUDIO':'audio',
    'JUEGOS':'juegos', 'ROPA':'ropa', 'PC Y LAPTOPS':'PC y laptops', 'GYM':'gimnasio',
  };
  function _loQueSiTengo(){
    /* Categorías cerradas en categorias.json → apagadas: para Max no existen,
       ni siquiera en esta lista. En producción no llegan aquí porque la tienda
       ya filtra `productos` en memoria; la exclusión es para el catálogo
       entero (tests, primera visita), donde las TARJETAS sí tienen stock. */
    const _CERRADAS = new Set(['TARJETAS','ROPA','JUEGOS','PC Y LAPTOPS']);
    const cats = [...new Set(PRODUCTOS.filter(p => p.stock > 0 && p.categoria && !_CERRADAS.has(String(p.categoria).toUpperCase())).map(p => p.categoria))]
      .map(c => _CAT_ETIQUETA[String(c).toUpperCase()] || String(c).toLowerCase());
    if(!cats.length) return '';
    const txt = cats.length > 1 ? cats.slice(0, -1).join(', ') + ' y ' + cats[cats.length - 1] : cats[0];
    return `Lo que sí tengo ahora es <em>${escapeHtml(txt)}</em>.\n\n`;
  }

  R.fallback = (text) => {
    const _qf = _expandirConsulta(cleanForMatch(text));
    // sin ninguna palabra en nombre/subcategoría/ficha no es «relacionado»
    const _puntuados = _buscarPuntuados(text).filter(x => _matchFuerte(x.p, _qf));
    if(_puntuados.length > 0){
      /* Max duda: no suelta lo que vende. Si lo candidatos son de tipos
         distintos pregunta cuál; si no, enseña como mucho 3 y deja «Ver más». */
      const d = _respuestaGenerica(_puntuados,
        `🤔 No estoy seguro de qué necesitas exactamente, pero por lo que escribes puede que te interese esto (disponible ahora). Si no es lo que buscas, dime para qué lo necesitas, tu presupuesto o la marca que prefieres.`,
        '🤔 Quiero acertar y no llenarte de cosas que no son. ',
        ['📦 Categorías','💬 WhatsApp']);
      d.sinRespuesta = true;
      return d;
    }
    // Solo habló en palabras de categoría («apagón», «corriente»): se
    // pregunta por los tipos de esa categoría en vez de decir «no entendí».
    { const _cs = _categoriaPorSinonimo(text);
      const _pc = _cs && _preguntaPorCategoria(_cs, text, '🤔 Para eso tengo varias cosas distintas. ');
      if(_pc) return _pc; }
    /* "¿Venden celulares?", "¿tienen comida?", "¿venden medicamentos?"
       caían aquí y recibían "no entendí tu pregunta", que suena a bot roto
       cuando la pregunta se entendió perfectamente: la respuesta es que no.
       No hace falta una lista de lo que no se vende —llegar hasta aquí ya
       significa que ninguna de las 132 fichas puntúa—, y esa es justo la
       comprobación que mantiene honesta a NO_VENDEMOS. */
    if(/\b(vende[ns]?|venden|tiene[ns]?|tienen|hay|manejan|maneja|trabajan con|consiguen|consigues|te queda[n]?)\b/.test(normalize(text))){
      return {
        response: `🙅 <strong>Eso no lo manejo ahora mismo</strong> — no está en el catálogo y prefiero decírtelo claro antes que enseñarte otra cosa parecida.\n\n${_loQueSiTengo()}Si lo necesitas igual, escríbeme por WhatsApp y te digo si puedo conseguírtelo.`,
        sinRespuesta: true,
        quickReplies: ['📦 Categorías','💬 WhatsApp','🔥 Ofertas']
      };
    }
    return {
      response: `🤔 No te entendí del todo. Cuéntame qué necesitas con tus palabras, o toca una opción:`,
      sinRespuesta: true,
      quickReplies: _botonesInicio().slice(0, 3).concat(['💬 Hablar con un humano'])
    };
  };

  // ════════════════════════════════════════════════════════════
  //  RESPUESTAS DEL HILO (ver _hiloDe)
  // ════════════════════════════════════════════════════════════
  R.hiloPrecio = (text) => {
    const { uno, lista } = _hiloFoco();
    if(uno){
      let body = `💰 <strong>${escapeHtml(uno.nombre)}</strong> cuesta <strong>${_precioLinea(uno)}</strong>\n`;
      if(uno.precioOriginal > 0 && uno.precioOriginal > uno.precio){
        body += `🔥 <em>En oferta:</em> antes ${fmtP(uno, uno.precioOriginal)} (-${Math.round((1 - uno.precio/uno.precioOriginal)*100)}%)\n`;
      }
      body += `📦 ${uno.stock > 0 ? (uno.stock <= 3 ? `Quedan <strong>solo ${uno.stock}</strong>` : `<strong>${uno.stock}</strong> disponibles`) : '<em>Agotado ahora mismo</em>'}\n`;
      body += `\nPagas contra entrega, cuando lo tienes en la mano.`;
      return { response: body, products: [uno], quickReplies: ['🛒 Pedir por WhatsApp','🆚 Comparar con otro','💬 WhatsApp'] };
    }
    if(lista.length > 1){
      const orden = lista.slice().sort((a,b) => a.precio - b.precio);
      let body = '💰 Los precios de lo que te enseñé, de menor a mayor:\n\n';
      orden.forEach(p => {
        body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${_precioLinea(p)}${p.stock === 0 ? ' · <em>agotado</em>' : ''}\n`;
      });
      body += '\nDime cuál te interesa y te doy la ficha completa.';
      return { response: body, products: orden.slice(0,4), quickReplies: ['🆚 Comparar dos de estos','💬 WhatsApp'] };
    }
    return R.fallback(text);
  };

  R.hiloCual = (text) => {
    const { uno, lista } = _hiloFoco();
    const disp = lista.filter(p => p.stock > 0);
    const pool = disp.length ? disp : lista;
    if(pool.length < 2){
      const p = pool[0] || uno;
      if(!p) return R.fallback(text);
      return buildDetalle(p);
    }
    const orden = pool.slice().sort((a,b) => a.precio - b.precio);
    const barato = orden[0], caro = orden[orden.length - 1];
    // Nada de coronar un ganador a ojo: lo único que sé de verdad sin que me
    // digan el uso es cuál cuesta menos y cuál cuesta más. El veredicto sale
    // de la comparación lado a lado, que sí mira ficha contra ficha.
    let body = '🤔 Para decirte cuál con fundamento necesito saber una cosa, pero te adelanto lo que sí puedo afirmar:\n\n';
    body += `💵 <strong>El más barato:</strong> ${escapeHtml(barato.nombre)} — ${fmtP(barato)}\n`;
    body += `💎 <strong>El más caro:</strong> ${escapeHtml(caro.nombre)} — ${fmtP(caro)}\n`;
    const pocos = pool.filter(p => p.stock > 0 && p.stock <= 3);
    if(pocos.length) body += `⏳ <em>Quedan pocos de:</em> ${pocos.map(p => escapeHtml(p.nombre)).join(', ')}\n`;
    if(disp.length < lista.length) body += `⚠️ Dejé fuera ${lista.length - disp.length} que está(n) agotado(s).\n`;
    body += '\n<strong>¿Para qué lo vas a usar y cuánto quieres gastar?</strong> Con eso te digo cuál, no el que más caro sea.\n\n';
    body += 'O dime los dos que dudas ("compara el A vs el B") y te los pongo lado a lado con veredicto.';
    return { response: body, products: orden.slice(0,4), quickReplies: ['🆚 Comparar dos de estos','💬 WhatsApp'] };
  };

  /* «¿Está agotado el compresor?» cuando hay más de uno que se llama así:
     el stock de cada uno, con su tarjeta, y que el cliente diga cuál. */
  R.stockDe = (text) => {
    const lista = _context.stockDe || [];
    _context.stockDe = null;
    if(!lista.length) return R.stock();
    const disp = lista.filter(p => p.stock > 0);
    let body = `📦 Tengo <strong>${lista.length}</strong> con ese nombre` +
      (disp.length ? (disp.length === lista.length ? ', y los dos están disponibles' : `, y ${disp.length === 1 ? 'uno está disponible' : `${disp.length} están disponibles`}`) : ', pero ahora mismo están agotados') + ':\n\n';
    if(lista.length > 2 && disp.length === lista.length) body = body.replace('los dos', 'todos');
    lista.forEach(p => {
      body += `• ${escapeHtml(p.nombre)} — ${p.stock > 0 ? `<strong>${p.stock}</strong> en stock · ${fmtP(p)}` : '<em>agotado</em>'}\n`;
    });
    body += disp.length ? '\nDime cuál quieres y te armo el pedido por WhatsApp.'
                        : '\nToca «Avisarme cuando vuelva» en la ficha y te escribo en cuanto entre.';
    return { response: body, products: lista.slice(0, 4), quickReplies: ['💬 WhatsApp'] };
  };

  R.hiloStock = (text) => {
    const { uno, lista } = _hiloFoco();
    if(uno){
      if(uno.stock > 0){
        const cuantos = uno.stock <= 3
          ? `quedan <strong>solo ${uno.stock}</strong>, se está acabando`
          : `hay <strong>${uno.stock}</strong> en stock`;
        return {
          response: `✅ Sí, <strong>${escapeHtml(uno.nombre)}</strong> está disponible: ${cuantos}.\n\nPrecio ${_precioLinea(uno)}. Pagas cuando lo recibes.`,
          products: [uno],
          quickReplies: ['🛒 Pedir por WhatsApp','💬 WhatsApp']
        };
      }
      const alt = findAlternativas(uno, 3);
      return {
        response: `❌ <strong>${escapeHtml(uno.nombre)}</strong> está <em>agotado</em> ahora mismo.` +
          (alt.length ? ' Esto sí lo tengo y es del mismo tipo:' : ' No tengo otro parecido disponible: toca «Avísame cuando llegue» y te escribimos en cuanto entre, o pregúntanos por WhatsApp.'),
        products: alt,
        foco: uno,
        quickReplies: alt.length ? ['🔔 Avísame cuando llegue','🆚 Comparar dos de estos','💬 WhatsApp'] : ['🔔 Avísame cuando llegue','💬 WhatsApp']
      };
    }
    if(lista.length > 1){
      const disp = lista.filter(p => p.stock > 0);
      let body = `📦 De los que te enseñé, ${disp.length === lista.length ? 'están <strong>todos</strong> disponibles' : `hay <strong>${disp.length}</strong> de ${lista.length} disponibles`}:\n\n`;
      lista.forEach(p => {
        body += `• ${escapeHtml(p.nombre)} — ${p.stock > 0 ? `<strong>${p.stock}</strong> en stock` : '<em>agotado</em>'}\n`;
      });
      body += '\nDime cuál quieres y te armo el pedido por WhatsApp.';
      return { response: body, products: disp.slice(0,4), quickReplies: ['💬 WhatsApp'] };
    }
    return R.stock();
  };

  R.hiloDetalle = (text) => {
    const { uno, lista } = _hiloFoco();
    if(uno) return buildDetalle(uno);
    if(lista.length > 1){
      let body = '📋 Te enseñé varios, dime de cuál quieres la ficha:\n\n';
      lista.forEach(p => { body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${_precioLinea(p)}\n`; });
      body += '\nEscribe su nombre (o parte) y te doy specs, garantía y disponibilidad.';
      return { response: body, products: lista.slice(0,4), quickReplies: ['🆚 Comparar dos de estos','💬 WhatsApp'] };
    }
    return R.fallback(text);
  };

  R.hiloComprar = (text) => {
    const { uno, lista } = _hiloFoco();
    if(uno){
      if(uno.stock === 0){
        const alt = findAlternativas(uno, 3);
        return {
          response: `😕 <strong>${escapeHtml(uno.nombre)}</strong> está agotado, no te lo puedo vender ahora mismo.` +
            (alt.length ? ' Del mismo tipo sí tengo esto:' : ' No tengo otro parecido disponible: toca «Avísame cuando llegue» y te escribimos en cuanto entre, o pregúntanos por WhatsApp.'),
          products: alt,
          foco: uno,
          quickReplies: alt.length ? ['🔔 Avísame cuando llegue','💬 WhatsApp'] : ['🔔 Avísame cuando llegue','💬 WhatsApp']
        };
      }
      return {
        response: `🛒 ¡Perfecto! <strong>${escapeHtml(uno.nombre)}</strong> — ${_precioLinea(uno)}\n\n` +
          `Toca <strong>Pedir</strong> aquí abajo y se abre WhatsApp con el pedido ya escrito. Coordinas la entrega y <strong>pagas cuando lo recibes</strong>: en efectivo, USD o MN a la tasa del día.`,
        products: [uno],
        quickReplies: ['🛒 Pedir por WhatsApp','🛍️ Añadir al carrito','🚚 Envíos']
      };
    }
    if(lista.length > 1){
      let body = '🛒 ¿Cuál de estos? Dime el nombre y te armo el pedido:\n\n';
      lista.forEach(p => { body += `• <strong>${escapeHtml(p.nombre)}</strong> — ${_precioLinea(p)}${p.stock === 0 ? ' · <em>agotado</em>' : ''}\n`; });
      return { response: body, products: lista.filter(p => p.stock > 0).slice(0,4), quickReplies: ['💬 WhatsApp'] };
    }
    return R.comprar();
  };

  /* ── Correcciones 2026-12-18: respuestas de seguimiento ── */
  R.tarjetaAyuda = (text) => {
    const t = cleanForMatch(text);
    const ver = ['💳 Ver mi tarjeta', '💬 WhatsApp'];
    if(/\b(caduca|vence|vencimiento)\b/.test(t)) return {
      response: `💳 Tu <strong>Tarjeta TiendaMax</strong> vale <strong>${_TARJETA.DIAS} días</strong> desde que te llega, y el descuento se usa en tus próximas ${_TARJETA.USOS} compras en Vedado (desde $${_TARJETA.TRAMOS[_TARJETA.TRAMOS.length-1][0]}). La fecha exacta sale en tu tarjeta: toca «Ver mi tarjeta» y mírala ahí.`,
      quickReplies: ver };
    if(/\b(cuanto cuesta|es gratis|cuesta algo)\b/.test(t)) return {
      response: `💳 La <strong>Tarjeta TiendaMax es gratis</strong>: no se compra ni hay que registrarse. Te llega por WhatsApp con tu primera compra en Vedado (o al instalar TiendaMax y activar las notificaciones), con su código y su QR.`,
      quickReplies: ver };
    if(/\b(como la uso|como se usa|activarla|como la activo|saldo|descuento disponible|cuanto descuento tengo)\b/.test(t)) return {
      response: `💳 Al pagar en <strong>Vedado</strong> dinos tu código (TM + 6 caracteres) o enseña el QR y se descuenta solo: ${_mnFijo(_TARJETA.TRAMOS[_TARJETA.TRAMOS.length-1][1])} en compras desde $${_TARJETA.TRAMOS[_TARJETA.TRAMOS.length-1][0]} y ${_mnFijo(_TARJETA.TRAMOS[0][1])} desde $${_TARJETA.TRAMOS[0][0]}, en tus próximas ${_TARJETA.USOS} compras. No es saldo para gastar en otra cosa: es descuento al pagar. Tu código y cuánto te queda salen en «Ver mi tarjeta».`,
      quickReplies: ver };
    // No llegó / no se la dieron / la perdió: pasos reales, sin inventar
    // un reenvío automático que Max no puede hacer.
    return {
      response: `💳 Si compraste en <strong>Vedado</strong> y no te llegó la tarjeta, revisa primero el WhatsApp con el que hiciste el pedido: llega ahí, con su código (TM + 6 caracteres) y su QR. Ojo: solo nace con compras en Vedado (o al instalar TiendaMax y activar las notificaciones); una compra de otro almacén no la crea.\n\nSi no está, escríbenos por WhatsApp con el número del pedido y la fecha y te la reenviamos o te decimos qué pasó. Yo desde aquí no puedo ver tu tarjeta ni reenviarla, y prefiero decírtelo claro.`,
      quickReplies: ver };
  };

  R.conversion = (text) => {
    const t = cleanForMatch(text).replace(/\./g, '');
    if(!(TASA_MN > 0)) return R._tasaGeneral();
    const mMN = t.match(/\b(\d+(?:,\d+)?)\s*(mn|pesos|cup)\b[^.?]{0,25}\b(dolares|usd)\b/);
    if(mMN){
      const mn = parseFloat(mMN[1].replace(',', '.'));
      return { response: `💱 <strong>${_mnTxt(mn)}</strong> a la tasa de hoy (${_composicionTasa()}) son <strong>$${(mn / TASA_MN).toFixed(2)} USD</strong>.\n\n<em>En la tienda pagas al recibir, en USD o en MN; el precio en MN del catálogo ya lleva la tasa dentro.</em>`,
               quickReplies: ['💳 Métodos de pago', '📦 Ver productos', '💬 WhatsApp'] };
    }
    const mUSD = t.match(/\b(\d+(?:,\d+)?)\s*(dolares|usd)\b/) || t.match(/\$\s*(\d+(?:,\d+)?)\b/);
    if(mUSD){
      const usd = parseFloat(mUSD[1].replace(',', '.'));
      return { response: `💱 <strong>$${usd.toFixed(2)} USD</strong> a la tasa de hoy (${_composicionTasa()}) son <strong>${fmtMN(usd)}</strong>.\n\n<em>En la tienda pagas al recibir, en USD o en MN; el precio en MN del catálogo ya lleva la tasa dentro.</em>`,
               quickReplies: ['💳 Métodos de pago', '📦 Ver productos', '💬 WhatsApp'] };
    }
    return R._tasaGeneral();
  };

  R.hiloMN = (text) => {
    const { uno, lista } = _hiloFoco();
    const prods = uno ? [uno] : lista;
    if(!prods.length) return R.tasa(text);
    if(!(TASA_MN > 0)) return R._tasaGeneral();
    let body = prods.length === 1
      ? `💱 <strong>${escapeHtml(prods[0].nombre)}</strong> en MN es <strong>${_esMN(prods[0]) ? fmtP(prods[0]) + ' (precio fijo en pesos)' : fmtMN(prods[0].precio)}</strong> (${fmtP(prods[0])} a ${_composicionTasa()}).`
      : `💱 Lo que te enseñé, en MN (a ${_composicionTasa()}):\n\n` + prods.map(p =>
          `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)} = <strong>${_esMN(p) ? fmtP(p) : fmtMN(p.precio)}</strong>${p.stock === 0 ? ' · <em>agotado</em>' : ''}`).join('\n');
    body += `\n\nPagas al recibir, en USD o en MN.`;
    return { response: body, products: prods.slice(0, 4), quickReplies: ['🛒 Pedir por WhatsApp', '💬 WhatsApp'] };
  };

  R.hiloTotal = (text) => {
    const { uno, lista } = _hiloFoco();
    const prods = (uno ? [uno] : lista).filter(p => p.stock > 0);
    const n = _context.cantidadPedida || 0;
    if(!prods.length) return R.fallback(text);
    if(n >= 2) return R.cantidad(text, n, prods);
    let body = `🧮 ¿De cuántas unidades? Dime la cantidad (por ejemplo «quiero 5») y te doy el total exacto con el stock que queda. Mientras, el precio por unidad de lo que te enseñé:\n\n`;
    body += prods.slice(0, 4).map(p => `• <strong>${escapeHtml(p.nombre)}</strong> — ${_precioLinea(p)} · <em>${stockText(p)}</em>`).join('\n');
    return { response: body, products: prods.slice(0, 4), quickReplies: ['💬 WhatsApp'] };
  };

  /* «¿Cuál para una nevera?» con un inversor delante: se contesta sobre
     eso, con la advertencia de banco y onda. Sin hilo, se aclara. */
  R.hiloUso = (text) => {
    const { uno, lista } = _hiloFoco();
    const prods = (uno ? [uno] : lista).filter(Boolean);
    let energia = prods.filter(p => _esInversor(p) || _esEstacion(p)
      || /bater/i.test(p.subcategoria || ''));
    // «Este inversor sirve para mi nevera» sin hilo: habla del inversor
    // disponible, no de comprar una nevera.
    if(!energia.length && /\b(inversor|estacion|bateria)\b/.test(cleanForMatch(text)))
      energia = PRODUCTOS.filter(p => p.stock > 0 && _esInversor(p));
    if(!energia.length){
      return { response: `🧊 Para no contestarte otra cosa: ¿buscas <strong>una nevera</strong>, o algo para <strong>mantener tu nevera encendida en el apagón</strong> (inversor, batería o estación)?\n\nSi es para el apagón, dime también si ya tienes batería y de cuántos voltios es tu banco (12V o 24V): de eso depende el inversor que te sirve.`,
               quickReplies: ['⚡ Ver inversores', '📦 Categorías', '💬 WhatsApp'] };
    }
    const disp = energia.filter(p => p.stock > 0);
    const estPura = PRODUCTOS.filter(x => x.stock > 0 && _esEstacion(x) && _ondaDe(x) === 'pura')
      .sort((a, b) => a.precio - b.precio)[0];
    let body = `🧊 Para una nevera lo que manda es la <strong>onda pura</strong> y aguantar el pico de arranque del compresor (3-4 veces su consumo por un segundo).\n\n`;
    if(disp.length){
      body += `De lo que te enseñé:\n\n`;
      disp.forEach(p => {
        const onda = _ondaDe(p), v = _voltajeBanco(p);
        body += `• <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong> — ${fmtP(p)}`
          + (onda ? ` · onda ${onda}` : '') + (v ? ` · banco ${v}V` : '')
          + (onda === 'modificada' ? ` · ⚠️ no es la recomendada para nevera` : '')
          + (v >= 24 ? ` · ⚠️ pide banco de ${v}V` : '') + `\n`;
      });
    } else {
      body += `Lo que te enseñé está agotado ahora mismo.\n`;
    }
    const aviso = _avisoNevera(text, disp);
    if(aviso) body += aviso;
    else if(estPura && !disp.includes(estPura))
      body += `\n\n✅ La vía segura que sí tengo hoy es una <strong>estación de onda pura</strong>: <strong>${escapeHtml(String(estPura.nombre).split('|')[0].trim())}</strong> — ${fmtP(estPura)}.`;
    body += `\n\n¿Ya tienes batería? Dime de cuántos voltios es tu banco (12V o 24V) y los watts de la etiqueta de tu nevera, y te digo exacto qué te sirve y cuántas horas te dura.`;
    const mostrar = disp.slice();
    if(estPura && !mostrar.includes(estPura)) mostrar.push(estPura);
    return { response: body, products: mostrar.slice(0, 4),
             quickReplies: ['⏱️ Calcular autonomía', '💬 WhatsApp'] };
  };

  /* Cantidad: total exacto, stock que alcanza o no, y descuento solo
     si está publicado (preciosCantidad). Nada de inventar un % . */
  R.cantidad = (text, nForzado, prodsForzados) => {
    const n = nForzado || _cantidadPedida(text) || _context.cantidadPedida || 0;
    if(n >= 2) _context.cantidadPedida = n;
    let prods = prodsForzados || null;
    if(!prods){
      const mentions = detectProductMentions(text).filter(p => p.stock > 0);
      if(mentions.length) prods = mentions;
    }
    if(!prods || !prods.length){
      // «quiero 5 espigas» / «cuánto salen 10 manillas»: una sola palabra
      // distintiva no basta para detectProductMentions (pide 2), y Max
      // enseñaba MC4 y paneles. Se busca por esa palabra en el nombre,
      // con el apellido (voltaje/color) filtrando como siempre.
      const _gen = new Set(['quiero','necesito','cuanto','salen','cuestan','descuento','cantidad','precio','mayorista','unidades','comprar','compro','llevo','para','moto','motos','motorina']);
      const _toks = cleanForMatch(text).split(' ').filter(w => w.length > 3 && !_gen.has(w) && !/^\d+$/.test(w))
        .map(w => w.replace(/es$/, '').replace(/s$/, ''));
      if(_toks.length){
        const _cand = PRODUCTOS.filter(p => p.stock > 0 && _toks.some(w =>
          cleanForMatch(p.nombre).split(' ').some(nw => nw === w || nw === w + 's' || nw === w + 'es')));
        if(_cand.length){
          const f = _filtrarApellido(text, _cand);
          prods = (f.aps.length && f.lista.length) ? f.lista : _cand;
          prods = prods.slice().sort((a, b) => a.precio - b.precio);
        }
      }
    }
    if(!prods || !prods.length){
      const sub = _detectarSubcategoria(text);
      if(sub) prods = PRODUCTOS.filter(p => p.subcategoria === sub && p.stock > 0)
        .sort((a, b) => a.precio - b.precio);
      if(prods && prods.length){
        const f = _filtrarApellido(text, prods);
        if(f.aps.length && !f.lista.length) return _sinApellido(text, f.aps, prods, sub);
        prods = f.lista;
      }
    }
    if(!prods || !prods.length){
      const { uno, lista } = _hiloFoco();
      prods = (uno ? [uno] : lista).filter(p => p.stock > 0);
    }
    if(prods.length && n < 2){
      const conTramo = prods.filter(p => p._orig && Array.isArray(p._orig.preciosCantidad)
        && p._orig.preciosCantidad.length > 1).slice(0, 4);
      if(conTramo.length){
        let body = `🧮 <strong>Precio por cantidad</strong> de lo que pediste:\n\n`;
        conTramo.forEach(p => {
          body += `• <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong> — ` +
            p._orig.preciosCantidad.map(tr => `desde ${tr.desde} u: ${fmtP(p, Number(tr.precio))}`).join(' · ') +
            ` · <em>${stockText(p)}</em>\n`;
        });
        body += `\nDime cuántos quieres y te doy el total exacto.`;
        return { response: body, products: conTramo, quickReplies: ['💬 WhatsApp','📦 Categorías'] };
      }
    }
    if(!prods.length || n < 2){
      const conTramo = PRODUCTOS.filter(p => p.stock > 0 && p._orig
        && Array.isArray(p._orig.preciosCantidad) && p._orig.preciosCantidad.length > 1)
        .slice(0, 4);
      let body = `🧮 El descuento por cantidad <strong>depende del producto</strong>: no hay un porcentaje fijo para toda la tienda, y no te voy a inventar uno.\n\n`;
      if(conTramo.length){
        body += `Los que sí tienen precio por cantidad publicado hoy:\n\n`;
        conTramo.forEach(p => {
          body += `• <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong> — ` +
            p._orig.preciosCantidad.map(tr => `desde ${tr.desde} u: ${fmtP(p, Number(tr.precio))}`).join(' · ') + `\n`;
        });
        body += `\n`;
      }
      body += `Dime <strong>qué producto y cuántos</strong> quieres (por ejemplo «quiero 5 routers») y te doy el total exacto, si el stock alcanza y si ese tiene precio por cantidad.`;
      return { response: body, products: conTramo, quickReplies: ['📦 Categorías', '💬 WhatsApp'] };
    }
    const ver = prods.slice(0, 4);
    let body = `🧮 Para <strong>${n} unidades</strong>, con los precios de hoy:\n\n`;
    ver.forEach(p => {
      body += `• <strong>${escapeHtml(String(p.nombre).split('|')[0].trim())}</strong>: ${_totalTxt(p, n)}`;
      if(p.stock < n) body += `\n  ⚠️ <strong>Ojo:</strong> solo quedan <strong>${p.stock}</strong>, no alcanza para ${n} ahora mismo.`;
      else body += ` · <em>${stockText(p)}</em>`;
      body += `\n`;
    });
    const sinTramo = ver.filter(p => !_precioPorCantidad(p, n).tramo
      || _precioPorCantidad(p, n).unitario === Number(p.precio));
    if(sinTramo.length)
      body += `\n<em>Sin descuento por cantidad publicado para ${sinTramo.length === ver.length ? 'estos' : 'algunos de estos'}: el total va a precio normal. Si llevas muchos, consúltalo por WhatsApp y te confirman si se puede mejorar; yo no te prometo un descuento que no está publicado.</em>`;
    body += `\n\nPagas al recibir, en USD o en MN.`;
    return { response: body + _avisoNevera(text, ver), products: ver,
             quickReplies: ['🛒 Pedir por WhatsApp', '💬 WhatsApp'] };
  };

  R.noHayGomas = () => {
    const limpia = PRODUCTOS.filter(p => p.stock > 0 && /limpiador de neumaticos|tire cleaner/i.test(cleanForMatch(p.nombre)));
    let body = `🛞 <strong>Gomas (neumáticos) no vendo</strong>, ni de moto ni de carro: prefiero decírtelo claro antes que enseñarte otra cosa como si fuera eso.`;
    if(limpia.length) body += `\n\nLo que sí tengo es para cuidarlas: <strong>${escapeHtml(String(limpia[0].nombre).split('|')[0].trim())}</strong> — ${fmtP(limpia[0])}. Y aceites y piezas de moto sí manejo.`;
    body += `\n\nSi la necesitas igual, escríbeme por WhatsApp y te digo si puedo conseguírtela.`;
    return { response: body, products: limpia.slice(0, 2), quickReplies: ['🛵 MOTOS', '💬 WhatsApp'] };
  };

  R.noHayVentilador = () => {
    const disp = PRODUCTOS.filter(p => p.stock > 0 && /ventilador/.test(cleanForMatch(p.nombre)))
      .sort((a, b) => a.precio - b.precio).slice(0, 3);
    let body = `🌀 <strong>Ventilador recargable (de batería) no tengo ahora mismo.</strong> Los que hay son de corriente (AC), te los enseño marcados como lo que son, no como recargables:\n\n`;
    disp.forEach((p, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em> · ⚠️ de corriente, no recargable\n`; });
    body += `\nPara el apagón, un ventilador de corriente se puede alimentar con una estación de energía; si quieres te enseño las que hay. O escríbeme por WhatsApp y te aviso si entra uno recargable.`;
    return { response: body, products: disp, quickReplies: ['⚡ Ver inversores', '💬 WhatsApp'] };
  };

  R.noHayBateriaMoto = (text) => {
    const mv = cleanForMatch(text).match(/\b(48|60|72)\s*v\b/);
    let carg = PRODUCTOS.filter(p => p.stock > 0 && String(p.subcategoria || '').toUpperCase() === 'CARGADORES'
      && /\b(48|72)\s*v\b/.test(cleanForMatch(p.nombre)));
    if(mv) carg = carg.filter(p => _cumpleApellido(p, { tipo: 'voltaje', valor: parseInt(mv[1], 10) }));
    carg = carg.sort((a, b) => a.precio - b.precio).slice(0, 3);
    let body = `🔋 <strong>Batería suelta de moto eléctrica no vendo.</strong> La moto completa sí la manejo y trae su batería integrada, pero no es una batería suelta y no te la enseño como si lo fuera.`;
    if(carg.length){
      body += `\n\nLo que sí tengo para tu moto son los <strong>cargadores</strong> (ojo: cargan la batería, no la sustituyen):\n\n`;
      carg.forEach((p, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`; });
      body += `\nDime de cuántos voltios es tu batería (48V, 60V, 72V…) y te digo cuál cargador es el tuyo; con otro voltaje no sirve.`;
    }
    body += `\n\nSi necesitas la batería sí o sí, escríbeme por WhatsApp y te digo si puedo conseguírtela.`;
    return { response: body, products: carg, quickReplies: ['💬 WhatsApp', '📦 Categorías'] };
  };

  R.alarmaHonesta = () => {
    const cerca = PRODUCTOS.filter(p => p.stock > 0
      && (/timbre/.test(cleanForMatch(p.nombre)) || String(p.subcategoria || '').toUpperCase() === 'CÁMARAS'
          || String(p.subcategoria || '').toUpperCase() === 'CERRADURAS'))
      .sort((a, b) => a.precio - b.precio).slice(0, 4);
    let body = `🚨 <strong>Alarma como tal (sirena con sensores) no tengo ahora mismo.</strong> No te enseño un timbre como si fuera una alarma.\n\nLo más cercano que sí hay para vigilar la casa:\n\n`;
    cerca.forEach((p, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>${/timbre/.test(cleanForMatch(p.nombre)) ? ' · <em>es un timbre con cámara, no una alarma</em>' : ''}\n`; });
    body += `\nSi necesitas la alarma sí o sí, escríbeme por WhatsApp y te digo si puedo conseguírtela.`;
    return { response: body, products: cerca, quickReplies: ['🔒 Ver cámaras', '💬 WhatsApp'] };
  };

  R.paneles = () => {
    const paneles = PRODUCTOS.filter(p => p.stock > 0 && _esPanelSolar(p)).sort((a, b) => a.precio - b.precio);
    const base = PRODUCTOS.filter(p => p.stock > 0 && /base para panel/.test(cleanForMatch(p.nombre)));
    let body = `☀️ <strong>Paneles solares</strong> — tengo <em>${paneles.length} disponible${paneles.length === 1 ? '' : 's'}</em>:\n\n`;
    paneles.forEach((p, i) => { body += `<strong>${i + 1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)} · <em>${stockText(p)}</em>\n`; });
    if(base.length) body += `\nAparte, como accesorio (no es un panel): <strong>${escapeHtml(base[0].nombre)}</strong> — ${fmtP(base[0])}.\n`;
    body += `\nOjo: el panel solo no da corriente en el apagón; hace falta controlador, batería e inversor (o una estación). Dime qué quieres mantener encendido y te armo el sistema sin venderte piezas que no casan.`;
    return { response: body, products: paneles.concat(base).slice(0, 4),
             quickReplies: ['☀️ Sistema solar', '💬 WhatsApp'] };
  };

  // ════════════════════════════════════════════════════════════
  //  LISTA DE DESEOS (favoritos persistente)
  // ════════════════════════════════════════════════════════════
  // El carrito es el de la tienda, así que aquí solo se lee y se resume: si
  // el cliente lo vacía desde el icono del header, el bot lo ve al instante.
  R.carrito = (text) => {
    const m = text.toLowerCase();
    const c = resumenCarrito();

    if(/vaciar|limpiar|borrar/i.test(m)){
      return {
        response: `Para vaciarlo, ábrelo con el icono 🛒 de arriba y quita lo que no quieras — así no te borro nada por error.`,
        quickReplies: ['🧾 Ver mi carrito','📦 Ver más productos']
      };
    }

    if(!c){
      return {
        response: `🛒 Tu carrito está vacío ahora mismo.\n\nDime qué necesitas y te lo voy armando: puedes añadir productos desde aquí mismo y luego pedirlos todos juntos en un solo mensaje de WhatsApp.`,
        quickReplies: ['📦 Ver categorías','🔥 Lo más vendido','💰 Ofertas']
      };
    }

    if(/pedir|comprar|cerrar|finalizar|encargar/i.test(m)){
      if(typeof comprarCarrito === 'function'){
        setTimeout(() => { try { comprarCarrito(); } catch(e){} }, 300);
        return {
          response: `💳 Te abro WhatsApp con los <strong>${c.unidades}</strong> artículos del carrito (<strong>${fmtUSD(c.total)}</strong>). El mensaje ya va escrito, solo dale enviar.`,
          quickReplies: ['📦 Ver categorías']
        };
      }
    }

    let body = `🛒 <strong>Esto llevas en el carrito</strong>\n`;
    c.items.forEach(i => {
      const cant = Number(i.cantidad) || 1;
      const sub = (Number(i.precio) || 0) * cant;
      body += `• ${cant}× ${escapeHtml(i.nombre || 'Producto')} — ${fmtUSD(sub)}\n`;
    });
    body += `\n<strong>Total: ${fmtUSD(c.total)}</strong> (${c.unidades} artículo${c.unidades>1?'s':''})`;
    body += `\n<em>El envío se coordina aparte según tu zona.</em>`;
    body += `\n\n¿Lo pido ya por WhatsApp o sigues mirando?`;
    return {
      response: body,
      quickReplies: ['💳 Pedir todo el carrito','📦 Ver categorías','🚚 Ver envíos']
    };
  };

  R.wishlist = (text) => {
    const m = text.toLowerCase();
    // Vaciar lista
    if(/vaciar|limpiar|borrar|elimina todo/i.test(m)){
      const list = getWishlist();
      if(list.length === 0){
        return { response: '💝 Tu lista de deseos ya está vacía.', quickReplies: ['📦 Ver productos'] };
      }
      saveWishlist([]);
      return {
        response: `🗑️ He vaciado tu lista de deseos. Tenía <em>${list.length} producto${list.length>1?'s':''}</em>. Si quieres recuperar alguno, búscalo de nuevo y añádelo.`,
        quickReplies: ['📦 Ver productos','🔥 Ofertas']
      };
    }
    // Quitar producto específico
    if(/quita|sacar|elimina|borra/i.test(m)){
      const mentions = detectProductMentions(text);
      if(mentions.length >= 1){
        const p = mentions[0];
        if(isInWishlist(p.id)){
          removeFromWishlist(p.id);
          return {
            response: `❌ He quitado <strong>${escapeHtml(p.nombre)}</strong> de tu lista de deseos.`,
            quickReplies: ['💝 Ver mi lista','📦 Ver productos']
          };
        } else {
          return {
            response: `Ese producto no está en tu lista de deseos. ¿Quieres ver tu lista actual?`,
            quickReplies: ['💝 Ver mi lista','📦 Ver productos']
          };
        }
      }
    }
    // Añadir producto
    if(/añade|agrega|guarda|añadir|agregar|guardar/i.test(m)){
      const mentions = detectProductMentions(text);
      if(mentions.length >= 1){
        const p = mentions[0].stock > 0 ? mentions[0] : mentions[0];
        if(addToWishlist(p)){
          return {
            response: `❤️ ¡Listo! Añadí <strong>${escapeHtml(p.nombre)}</strong> a tu lista de deseos.\n\nAhora puedes seguir mirando productos y añadir más. Cuando quieras ver tu lista completa, escribe <em>"ver mi lista"</em> o <code>/deseos</code>.`,
            quickReplies: ['💝 Ver mi lista','📦 Ver más productos','💬 WhatsApp']
          };
        } else {
          return {
            response: `Ese producto ya está en tu lista de deseos. ¿Quieres ver tu lista?`,
            quickReplies: ['💝 Ver mi lista','📦 Ver productos']
          };
        }
      }
      return {
        response: `💝 Dime qué producto quieres añadir. Por ejemplo:\n• <em>"añade el router Tenda a mi lista"</em>\n• <em>"quiero guardar este inversor"</em>`,
        quickReplies: ['📦 Ver productos','💝 Ver mi lista']
      };
    }
    // Pedir todo por WhatsApp
    if(/pedir todo|pedir toda|comprar todo/i.test(m)){
      const list = getWishlist();
      if(list.length === 0){
        return { response: '💝 Tu lista de deseos está vacía. Añade productos primero.', quickReplies: ['📦 Ver productos'] };
      }
      const total = list.filter(p => !_esMN(p)).reduce((s, p) => s + p.precio, 0);
      const totalMNfijo = list.filter(_esMN).reduce((s, p) => s + p.precio, 0);
      const _totTxt = fmtUSD(total) + (fmtMN(total) ? ` (${fmtMN(total)})` : '') + (totalMNfijo ? ` + ${_mnTxt(totalMNfijo)}` : '');
      let msg = '¡Hola TiendaMax! Quiero pedir los siguientes productos de mi lista de deseos:\n\n';
      list.forEach((p, i) => {
        msg += `${i+1}. ${p.nombre} — ${fmtP(p)}\n`;
      });
      msg += `\nTotal estimado: ${_totTxt}`;
      const url = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg)}`;
      let body = `💬 ¡Listo! Tu lista de <em>${list.length} producto${list.length>1?'s':''}</em> está armada para enviar por WhatsApp:\n\n`;
      body += `💰 <strong>Total:</strong> ${_totTxt}\n\n`;
      body += `Toca aquí para abrir WhatsApp con el pedido completo:\n${url}`;
      return { response: body, quickReplies: ['💝 Ver mi lista','💬 Abrir WhatsApp'] };
    }
    // Default: mostrar lista
    return buildWishlistResponse();
  };

  // ════════════════════════════════════════════════════════════
  //  AYUDA — menú de comandos
  // ════════════════════════════════════════════════════════════
  R.ayuda = (text) => /\/(ayuda|help|comandos)/i.test(String(text || '')) ? R.comandos() : R.quePuedo();
  // «Qué puedes hacer», «ayuda», «en qué me ayudas»: en persona, sin lista de comandos.
  R.quePuedo = () => ({
    response: `Soy <strong>Max</strong>, el asistente de TiendaMax 🤖 Te puedo ayudar a:\n\n• buscar un producto y decirte precio y si hay\n• comparar dos y decirte cuál te conviene\n• armar un sistema solar o de seguridad\n• calcular cuánto te dura una batería\n• orientarte si un equipo falla\n• explicarte términos técnicos\n\nY si prefieres una persona, el equipo atiende por WhatsApp de 10:00 am a 6:00 pm. ¿Por dónde empezamos?`,
    quickReplies: _botonesInicio().slice(0, 3).concat(['🤖 /ayuda'])
  });
  R.comandos = () => ({
    response: `🤖 <strong>Comandos de Max Bot</strong>\n\nPuedes escribir directamente o usar estos comandos:\n\n<em>Comandos con /:</em>\n• <code>/deseos</code> — ver tu lista de deseos\n• <code>/ofertas</code> — ver productos en oferta\n• <code>/categorias</code> — ver categorías del catálogo\n• <code>/envios</code> — cobertura de mensajería\n• <code>/pago</code> — métodos de pago\n• <code>/tasa</code> — tasa del día (USD → MN)\n• <code>/whatsapp</code> — contacto directo\n• <code>/limpiar</code> — reiniciar conversación\n\n<em>Frases útiles:</em>\n• <em>"compara el router A vs el router B"</em>\n• <em>"qué cámara tiene visión nocturna"</em>\n• <em>"arma un sistema solar básico"</em>\n• <em>"cuánto dura una batería con mi nevera"</em>\n• <em>"mi inversor pita y tiene la luz roja"</em>\n• <em>"tengo $100, ¿qué cámara me recomiendas?"</em>\n• <em>"añade el router Tenda a mi lista"</em>\n• <em>"háblame del inversor solar"</em>\n• <em>"este inversor sirve para mi nevera"</em>\n• <em>"¿venden módems para Nauta Hogar?"</em>\n\n¿Qué necesitas hacer?`,
    quickReplies: ['💝 Ver mi lista','🔥 Ofertas','📦 Categorías','💬 WhatsApp']
  });

  // Un "sí"/"ok"/"dale" suelto no dice qué quiere el cliente. Se contesta
  // corto y se le dan rutas, en vez de devolverle productos que no pidió.
  /* "Sí" a secas.
     Max preguntaba "¿te enseño los routers o los repetidores?", el cliente
     contestaba "Si" y le salía el menú de ayuda: la conversación se moría de
     golpe justo cuando el cliente ya había dicho que sí. Ahora cada respuesta
     que termina ofreciendo algo deja dicho en `siDigoSi` qué significa ese
     "sí", y aquí se ejecuta.

     Ojo: detectIntent manda "no" a esta misma intención. Sin separarlos, un
     "no" haría exactamente lo que el cliente acaba de rechazar. */
  const _ES_NO = /^(no|nop|nel|nah|negativo|ahora no|todavia no|mejor no|no gracias|asi esta bien)\b/;

  /* Enseñar lo disponible de una subcategoría. Es lo que significa "sí" en
     varias preguntas del bot ("¿te comparo las cámaras?", "¿los inversores?").
     Si no queda ninguno se dice, en vez de contestar con una lista vacía que
     parece un error del chat. */
  function _verSubcat(subcat, intro, comoSeLlaman){
    const ps = PRODUCTOS
      .filter(p => (p.subcategoria || '').toUpperCase() === subcat && p.stock > 0)
      .sort((a, b) => a.precio - b.precio).slice(0, 4);
    if(!ps.length){
      return {
        response: `Ahora mismo no tengo <strong>${comoSeLlaman}</strong> disponibles. Entran cada poco — escríbeme por WhatsApp y te aviso en cuanto lleguen.`,
        quickReplies: ['📦 Categorías','💬 WhatsApp']
      };
    }
    const extra = ps.length > 1
      ? '\n\nToca cualquiera para su ficha, o dime "compara el A vs el B" y te los pongo lado a lado.'
      : '\n\nToca la tarjeta para ver su ficha completa.';
    return {
      response: intro + '\n\n' + ps.map(p => `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)}`).join('\n') + extra,
      products: ps,
      quickReplies: ps.length > 1 ? ['🆚 Comparar dos de estos','💬 WhatsApp'] : ['💬 WhatsApp']
    };
  }

  R.confirmacion = (text) => {
    const t = cleanForMatch(text);
    const p = _context.pendiente;
    if(p && _ES_NO.test(t)){
      return {
        response: '👌 Va, sin problema. Dime tú entonces qué buscas y voy directo a eso — o mira las categorías y las ofertas aquí abajo.',
        quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
      };
    }
    if(p) return p.fn();
    if(_ES_NO.test(t)){
      return {
        response: '👌 Entendido. Cuando quieras algo, aquí sigo.',
        quickReplies: ['📦 Categorías','🔥 Ofertas','💬 WhatsApp']
      };
    }
    // Red de seguridad: no toda respuesta que acaba en pregunta declara un
    // `siDigoSi` — "¿cuál te llama la atención?" no es un sí/no. Pero si Max
    // acaba de enseñar varios productos, contestar con el menú de ayuda es
    // tirar la conversación; lo que toca es preguntar cuál de esos.
    const { uno, lista } = _hiloFoco();
    if(uno) return buildDetalle(uno);
    if(lista.length > 1){
      return {
        response: '👍 Dime cuál de estos y te doy la ficha completa:\n\n' +
          lista.map(p => `• <strong>${escapeHtml(p.nombre)}</strong> — ${fmtP(p)}`).join('\n') +
          '\n\nO si buscabas otra cosa, pídemela y te la busco.',
        products: lista.slice(0, 4),
        quickReplies: ['🆚 Comparar dos de estos','📦 Categorías','💬 WhatsApp']
      };
    }
    const V = [
      `👍 Dime qué necesitas y te ayudo: puedo buscarte un producto, comparar dos, explicarte un término técnico o armarte un sistema completo.\n\nSi prefieres verlo todo, escribe <code>/ayuda</code>.`,
      `Perfecto 🙌 ¿Qué estás buscando? Dime para qué lo quieres y te digo qué te sirve.`,
      `Vale 👍 Cuando quieras, cuéntame qué necesitas.`,
    ];
    return {
      response: V[_variante('confirma', V.length)],
      quickReplies: ['📦 Categorías','🔥 Ofertas','🤖 /ayuda','💬 WhatsApp']
    };
  };

  R.quienEres = () => {
    const V = [
      `🤖 Soy <strong>Max</strong>, el asistente de TiendaMax. No soy una persona: soy un programa que corre aquí mismo, en tu navegador, con el catálogo de la tienda delante.\n\nPor eso te puedo decir precios, disponibilidad y fichas al momento. Y si prefieres hablar con alguien de verdad, el equipo te atiende por WhatsApp de 10:00 am a 6:00 pm.\n\n¿Qué estás buscando?`,
      `Me llamo <strong>Max</strong> 😊 Soy un asistente virtual y no soy una persona, pero conozco el catálogo de arriba abajo: precios, stock, fichas y cómo se arma un sistema solar. Si quieres una persona, te paso por WhatsApp (10:00 am a 6:00 pm). ¿En qué te ayudo?`,
      `Soy <strong>Max</strong>, un robot amable de TiendaMax (no soy una persona) 🤖 Te ayudo a encontrar lo que necesitas y a decidir. Para cosas de pedidos con una persona, está el WhatsApp de 10:00 am a 6:00 pm. ¿Qué necesitas hoy?`,
    ];
    return { response: V[_variante('quien', V.length)], quickReplies: _botonesInicio().slice(0, 3).concat(['💬 WhatsApp']) };
  };

  R.resetCmd = () => {
    resetChat();
    return { response: '', quickReplies: [] };
  };

  // ════════════════════════════════════════════════════════════
  //  RESPONDER
  // ════════════════════════════════════════════════════════════
  /* ── DOS PREGUNTAS EN UN MENSAJE ──────────────────────────────────────
     «¿Tienes el hap ac3 y cuánto cuesta con garantía?» devolvía la política
     de garantía entera y ni mencionaba el router. «¿Precio del archer a6 y
     hacen envío a Holguín?», solo el envío. Media respuesta a quien preguntó
     dos cosas es media venta, y encima parece que Max no leyó el mensaje.

     La intención PRINCIPAL se sigue decidiendo sobre el mensaje ENTERO y sin
     tocar nada: los trozos solo sirven para ver si además hay otra pregunta.
     Esa es la propiedad que hace barato esto — un corte malo no puede
     estropear la respuesta de siempre, como mucho deja de añadir la segunda.

     Se contestan en el orden en que se preguntaron, no por importancia:
     quien escribe «¿tiene garantía y cuánto tarda?» espera leer primero lo
     de la garantía. Y se usan las respuestas tal cual, sin versiones cortas
     escritas aparte: un resumen propio se queda desfasado el día que cambie
     la política y nadie se entera. */
  const _INTENT_PEGABLE = [
    // lo que se compra
    'detalle','busqueda','familia','recomendacion','categoria','categorias','stock',
    'ofertas','masVendidos','usados','noVendemos',
    // las condiciones
    'envios','pago','porMayor','garantia','devolucion','tasa','horario','recogida',
    'ubicacion','whatsapp','nautaHogar','tecnico'];
  const _MULTI_CORTE = /\s+y\s+|\s*[,;]\s+|\s+adem[aá]s\s+|\s+tambi[eé]n\s+/i;
  const _MULTI_MAX = 2;          // 3 respuestas en total: más es un muro en el móvil
  const _MULTI_SEP = '\n\n──────────\n\n';

  /* Los trozos del mensaje con la intención de cada uno, en orden. */
  function _trozosConIntencion(text){
    if(!_MULTI_CORTE.test(text)) return [];
    /* Cuatro nombres del catálogo llevan el conector dentro («Cargador y
       Mantenedor de Baterías», «Protector de Voltaje y Sobrecorriente»,
       «Huella y Teclado», «Cámara HD y WiFi») y cortar por ahí los parte en
       dos. Si el mensaje trae uno entero, no se corta y se contesta como
       siempre. Quién lleva conector lo dice el catálogo, que el dueño edita
       cada semana, y no una lista escrita aquí que envejecería sola. */
    if(detectProductMentions(text).some(p => _MULTI_CORTE.test(' ' + cleanForMatch(p.nombre) + ' ')))
      return [];
    /* detectIntent escribe en _context (presupuesto, categoría pedida). Sobre
       un trozo suelto eso es basura que se quedaría puesta para el mensaje
       siguiente, así que se guarda y se repone. */
    const _s = { p:_context.presupuesto, pt:_context.presupuestoTurno,
                 ps:_context.presupuestoSub, cp:_context.categoriaPedida };
    const out = [];
    try {
      for(const trozo of String(text).split(_MULTI_CORTE)){
        const t = trozo.trim();
        if(t.split(/\s+/).filter(Boolean).length < 2) continue;
        let i;
        try { i = detectIntent(t); } catch(e){ continue; }
        out.push({ intent:i, trozo:t });
      }
    } finally {
      _context.presupuesto = _s.p; _context.presupuestoTurno = _s.pt;
      _context.presupuestoSub = _s.ps; _context.categoriaPedida = _s.cp;
    }
    return out;
  }

  /* ¿Se le puede pegar texto detrás? Una tabla comparativa o un selector los
     pinta la pantalla con su propio widget y no hay dónde meterlo. */
  function _esTextoPegable(d){
    return !!(d && d.response && !d.compare && !d.elegirRival && !d.elegirComparar && !d.aclaracion);
  }

  function _componer(partes){
    const prods = [], botones = [], vistos = new Set(), vistosB = new Set();
    for(const d of partes){
      for(const p of (d.products || [])) if(p && !vistos.has(p.id)){ vistos.add(p.id); prods.push(p); }
      for(const b of (d.quickReplies || [])) if(!vistosB.has(b)){ vistosB.add(b); botones.push(b); }
    }
    // Se conserva el resto del payload de la PRIMERA (siDigoSi, banderas…).
    const out = Object.assign({}, partes[0], {
      response: partes.map(d => d.response).filter(Boolean).join(_MULTI_SEP),
      quickReplies: botones.slice(0, 4)
    });
    if(prods.length) out.products = prods.slice(0, 4); else delete out.products;
    return out;
  }

  /* La respuesta completa: la principal más las otras preguntas del mensaje,
     todas en el orden en que se escribieron. */
  function _responderTodo(text, intent, data){
    if(!_esTextoPegable(data)) return data;
    /* «Sistema solar para el refri y 2 ventiladores»: lo que va detrás del
       «y» es la carga del sistema, no otra pregunta. Contestarlo aparte
       pegaba la ficha de una lámpara-ventilador debajo del sistema, como si
       Max la recomendara para él. */
    if(/^(sistema|solarEntrada|subBoton|verMas|tarjetaAyuda|conversion|hiloMN|hiloTotal|hiloUso|cantidad|noHay|alarmaHonesta|paneles)/.test(intent)) return data;
    const trozos = _trozosConIntencion(text);
    // El hueco de la principal: el trozo que pidió lo mismo que ella.
    const iPrincipal = trozos.findIndex(t => t.intent === intent);
    const piezas = [];
    const yaHay = new Set([intent]);
    trozos.forEach((t, i) => {
      if(i === iPrincipal){ piezas.push({ i, data }); return; }
      if(yaHay.has(t.intent) || !_INTENT_PEGABLE.includes(t.intent)) return;
      /* «¿Cuántos puertos tiene el Archer C50 y de qué velocidad?»: la segunda
         mitad no pregunta otra cosa, sigue preguntando por el mismo producto,
         y su respuesta ya va en «Lo que preguntas» de la ficha. Contestarla
         como búsqueda aparte pegaba una moto, una lámpara y una soldadora
         porque una de sus descripciones dice «velocidad». */
      if(intent === 'detalle' && _context.lastProduct && _datosPreguntados(_context.lastProduct, t.trozo)) return;
      /* «¿Cuánto cuesta X y hay en stock?»: la segunda mitad pregunta por X, no
         por el inventario. Pegarle el recuento del catálogo («45 disponibles,
         112 agotados») debajo de «no lo tengo» o de una ficha confunde: parece
         que contesta que sí hay. El stock de X ya va en su respuesta. */
      if((intent === 'detalle' || intent === 'noVendemos') && t.intent === 'stock') return;
      const d2 = (R[t.intent] || R.fallback)(t.trozo) || {};
      if(!_esTextoPegable(d2)) return;
      /* «¿Cómo se paga y cómo se hace un pedido?»: los dos trozos resuelven
         a la misma explicación (_pedirYPagar: R.pago y R.comprar la
         comparten). Pegarla dos veces con un separador no contesta nada
         nuevo. Si el texto ya está en otra pieza, no se repite. */
      if(data.response === d2.response || piezas.some(q => q.data.response === d2.response)) return;
    /* Pieza de detalle de un producto que el trozo no nombra (regla de
       nombrado de la PR #256: una frase de 2+ palabras que casa entera y
       está EN EL NOMBRE cuenta como nombrarlo; p. ej. «cuánto sale el
       metro» → el kit Zosi por «20 metros» en sus specs): es ruido del
       fuzzy, no otra pregunta. Se descarta. La prueba vieja pedía además
       que TODAS las palabras del trozo estuvieran en el arranque del
       nombre («cuesta» no está en «tp link archer a6») y se comía la
       segunda pregunta de las dobles del Archer A6. */
    if(t.intent === 'detalle' && d2.products && d2.products.length
      && !detectProductMentions(t.trozo).some(x => String(x.id) === String(d2.products[0].id)
           || (d2.foco && String(x.id) === String(d2.foco.id)))) return;
      yaHay.add(t.intent);
      piezas.push({ i, data: d2 });
    });
    if(iPrincipal === -1) piezas.unshift({ i: -1, data });
    if(piezas.length < 2) return data;
    piezas.sort((a, b) => a.i - b.i);
    return _componer(piezas.slice(0, _MULTI_MAX + 1).map(p => p.data));
  }

  /* ── Lo que el dueño le enseña desde el panel (🤖 Max → «Enseñar») ──
     max-aprendido.json: { ensenado: { "nano loco": {id, ts} | {borrado, ts} } }.
     Si el mensaje contiene una frase enseñada (palabras enteras, sin tildes),
     se cambia por el nombre del producto y Max sigue su camino de siempre:
     «cuánto cuesta el nano loco» pasa a preguntar por la NanoStation M5 Loco.
     Max no aprende solo; aprende esto, que alguien decidió. */
  let _ENSENADO = [];
  function _ponerEnsenado(datos){
    const e = (datos && datos.ensenado) || {};
    _ENSENADO = Object.keys(e).map(f => ({ f: cleanForMatch(f), id: e[f] && e[f].id, borrado: e[f] && e[f].borrado }))
      .filter(x => x.f && x.id != null && !x.borrado)
      .sort((a, b) => b.f.length - a.f.length);      // la frase más larga gana
  }
  function _cargarEnsenado(){
    try {
       _ensenadoTs = Date.now();
      fetch('/max-aprendido.json', { cache: 'no-cache' })
        .then(r => r.ok ? r.json() : null).then(d => { if(d) _ponerEnsenado(d); }).catch(() => {});
    } catch(e){}
  }
  _cargarEnsenado();
  function _aplicarEnsenado(text){
  if(!_ENSENADO.length) return text;
    const t = ' ' + cleanForMatch(text) + ' ';
    for(const x of _ENSENADO){
      if(t.indexOf(' ' + x.f + ' ') === -1) continue;
      const p = PRODUCTOS.find(q => String(q.id) === String(x.id));
      if(!p) continue;                                   // borrado del catálogo: no se aplica
      return t.replace(' ' + x.f + ' ', ' ' + p.nombre + ' ').trim();
    }
    return text;
  }

  function responder(text){
    // El catálogo llega asincrónico y el admin puede cambiar precios o la
    // tasa mientras el chat está abierto: se releen en cada mensaje.
    _sincronizar();
    if(!_ENSENADO.length || Date.now() - _ensenadoTs > 5 * 60000) _cargarEnsenado();
     if(Date.now() - _sinonimosTs > 5 * 60000) _cargarSinonimos();
     text = _aplicarEnsenado(text);
    // «aire acondicionado» es el Split del catálogo (y no el compresor de
    // AIRE), salvo que hable de la batería que lo alimenta.
    if(/aire acondicionado|minisplit|climatizador/i.test(text) && !/dura|aguanta|autonom|bater|consum|inversor|planta|solar|apag/i.test(text)){
      text = text.replace(/aire acondicionado|minisplit|climatizador/ig, 'split');
    }
    if(PRODUCTOS.length === 0){
      return {
        response: '⏳ Todavía estoy cargando el catálogo. Dame un segundo y vuelve a preguntarme, o escríbenos directo por WhatsApp y te atendemos al momento.',
        quickReplies: ['💬 WhatsApp']
      };
    }
    const intent = detectIntent(text);
    _context.lastIntent = intent;
    _context.conversationStep++;
    const handler = R[intent] || R.fallback;
    // El manejador todavía ve en _context.pendiente lo que Max ofreció el
    // turno anterior — es justo lo que R.confirmacion necesita para saber a
    // qué dijo "sí" el cliente.
    const data = _responderTodo(text, intent, handler(text) || {});
    // «Hola, ¿tienen routers?»: gana la consulta, con un saludo corto delante.
    { const _pre = _saludoPrefijo(text, intent);
      if(_pre && data.response) data.response = _pre + data.response; }
    // «Ver más»: la lista que quedó por enseñar (solo la de la última respuesta).
    _context.verMas = data.verMas || null;
    // Y aquí se renueva con lo que Max acaba de ofrecer. Si no ofreció nada se
    // borra, a propósito: un "sí" cuatro turnos más tarde no puede disparar
    // una oferta que ya nadie recuerda haber recibido.
    _context.pendiente = (typeof data.siDigoSi === 'function')
        ? { fn: data.siDigoSi, turno: _context.conversationStep }
        : null;
    // La memoria de "lo que acabo de enseñar" vivía solo en addProducts(), que
    // es capa DOM. El hilo la necesita aquí: si no, cualquier respuesta que no
    // pase por el pintado (o cualquier prueba fuera del navegador) se queda sin
    // contexto y "¿cuánto cuesta?" vuelve a caer en "no te entendí".
    if(Array.isArray(data.products) && data.products.length){
      _lastProductsShown = data.products;
      if(data.products.length === 1) _context.lastProduct = data.products[0];
    }
    // Ficha agotada con alternativas: el hilo y «Avísame» son del agotado,
    // no de la única alternativa que se enseñó.
    if(data.foco) _context.lastProduct = data.foco;
    return data;
  }

  // ════════════════════════════════════════════════════════════
  //  UI — Referencias DOM (igual que v2)
  // ════════════════════════════════════════════════════════════
  const bubble = $('#tmBotBubble');
  const welcome = $('#tmBotWelcome');
  const panel = $('#tmBotPanel');
  const bodyEl = $('#tmBotBody');
  const inputEl = $('#tmBotInput');
  const sendBtn = $('#tmBotSend');
  const closeBtn = $('#tmBotClose');
  const resetBtn = $('#tmBotReset');
  const quickRepliesEl = $('#tmBotQuickReplies');
  const welcomeClose = $('.tm-bot-welcome-close');
  const suggestionsEl = $('#tmBotSuggestions');
  const capGrid = $('#tmCapGrid');

  // Baja del todo ahora, en el siguiente frame y otra vez cuando
  // termine de cargar cada imagen recién insertada (las tarjetas de
  // producto crecen después de pintarse y dejaban la respuesta a medias).
  let _scrollTimer = null;
  /* Ficha de un producto: el chat se queda con la FOTO arriba de lo que se ve
     (y los datos debajo, para bajar a leerlos), en vez de saltar al final del
     texto largo y esconder la foto que va primero. Se suelta con el siguiente
     mensaje del cliente. */
  let _ancla = null;
  function _scrollAlFondo(){
    if(!bodyEl) return;
    const bajar = () => {
      if(_ancla && _ancla.isConnected){
        bodyEl.scrollTop += _ancla.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top - 8;
      } else {
        bodyEl.scrollTop = bodyEl['scrollHeight'];
      }
    };
    bajar();
    requestAnimationFrame(bajar);
    clearTimeout(_scrollTimer);
    _scrollTimer = setTimeout(bajar, 300);
    bodyEl.querySelectorAll('img:not([data-scrolled])').forEach(img => {
      img.setAttribute('data-scrolled', '1');
      if(!img.complete) img.addEventListener('load', bajar, { once: true });
    });
  }

  function nowTime(){ const d=new Date(); return d.getHours().toString().padStart(2,'0')+':'+d.getMinutes().toString().padStart(2,'0'); }

  function addDateSep(){
    const el = document.createElement('div');
    el.className = 'tm-bot-date-sep';
    el.textContent = 'Hoy · ' + new Date().toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long'});
    bodyEl.appendChild(el);
  }

  // Convierte URLs sueltas en enlaces. Solo http/https, y solo sobre el
  // HTML que arma el bot: el texto del usuario ya viene escapado.
  function linkificar(html){
    return String(html).replace(/(^|[\s(])(https?:\/\/[^\s<>"']+)/g, (m, pre, url) =>
      pre + '<a href="' + url + '" target="_blank" rel="noopener noreferrer" class="tm-bot-link">' + url + '</a>');
  }

  function addMessage(html, who){
    const msg = document.createElement('div');
    msg.className = 'tm-bot-msg ' + who;
    msg.innerHTML = (who === 'bot' ? linkificar(html) : html) + `<span class="meta">${nowTime()}</span>`;
    bodyEl.appendChild(msg);
    _scrollAlFondo();
    _messages.push({html, who});
    return msg;
  }

  function addTyping(){
    const t = document.createElement('div');
    t.className = 'tm-bot-msg bot tm-bot-typing-wrap';
    t.innerHTML = '<div class="tm-bot-typing"><span></span><span></span><span></span></div>';
    t.id = 'tmBotTyping';
    bodyEl.appendChild(t);
    _scrollAlFondo();
  }
  function removeTyping(){
    const t = $('#tmBotTyping');
    if(t) t.remove();
  }

  function addMessageTyped(html, who='bot'){
    const msg = document.createElement('div');
    msg.className = 'tm-bot-msg ' + who;
    msg.innerHTML = (who === 'bot' ? linkificar(html) : html) + `<span class="meta">${nowTime()}</span>`;
    bodyEl.appendChild(msg);
    _scrollAlFondo();
    _messages.push({html, who});
  }

  /* ── Elegir QUÉ comparar, en vez de decidirlo por el cliente ──
     Antes, cualquier atajo de comparación ("comparar dos de estos",
     "comparar routers"…) agarraba los dos PRIMEROS de la lista y armaba la
     tabla. Si querías comparar el tercero con el quinto, no había forma de
     pedirlo. Ahora se muestran las opciones y se eligen una a una. */
  let _compSel = { p1: null, lista: [] };

  function _tarjetaElegible(p, etiqueta, onClick){
    const item = document.createElement('div');
    item.className = 'tm-bot-product';
    const imgInfo = imageUrl(p);
    const imgSrc = imgInfo ? imgInfo.primary : PLACEHOLDER_IMG;
    item.innerHTML =
      '<img class="tm-bot-product-img" src="' + escapeAttr(imgSrc) + '" alt="" loading="lazy" ' +
        'onerror="this.src=\'' + PLACEHOLDER_IMG + '\';this.onerror=null;">' +
      '<div class="tm-bot-product-info">' +
        '<div class="tm-bot-product-name">' + escapeHtml(p.nombre) + '</div>' +
        '<div class="tm-bot-product-price">' + fmtP(p) + (_esMN(p) ? '' : ' USD') + '</div>' +
        '<div class="tm-bot-product-stock">' + escapeHtml(String(p.subcategoria || p.categoria || '')) + ' · ' + (p.stock > 0 ? p.stock + ' en stock' : 'agotado') + '</div>' +
      '</div>' +
      '<div class="tm-bot-product-go">' + etiqueta + '</div>';
    item.onclick = onClick;
    return item;
  }

  function _pintarElegibles(lista, etiqueta, onPick){
    const wrap = document.createElement('div');
    wrap.className = 'tm-bot-products';
    lista.forEach(p => wrap.appendChild(_tarjetaElegible(p, etiqueta, () => onPick(p))));
    bodyEl.appendChild(wrap);
    _scrollAlFondo();
  }

  // Paso 1: elegir el primero
  function pedirElegirPrimero(lista, titulo){
    lista = (lista || []).filter(Boolean);
    if(lista.length < 2){
      addMessageTyped('Para comparar necesito al menos dos productos del mismo tipo disponibles. Dime qué categoría te interesa y te enseño lo que hay.', 'bot');
      renderQuickReplies(['📦 Ver categorías','💬 WhatsApp']);
      return;
    }
    _compSel = { p1: null, lista: lista };
    addMessageTyped('🆚 ' + (titulo || 'Vamos a comparar') + '.\n\n<strong>Toca el PRIMERO</strong> que quieras comparar:', 'bot');
    _pintarElegibles(lista.slice(0, 8), '1️⃣', p => elegirPrimero(p));
    renderQuickReplies(['📦 Ver categorías','💬 WhatsApp']);
  }

  // Paso 2: elegir el segundo, solo entre los comparables de verdad
  function elegirPrimero(p){
    _compSel.p1 = p;
    _context.lastProduct = p;
    // Solo del mismo tipo: comparar una batería con un router no dice nada
    let rivales = _compSel.lista.filter(x => String(x.id) !== String(p.id) && sonComparables(p, x).ok);
    if(!rivales.length){
      rivales = PRODUCTOS.filter(x => String(x.id) !== String(p.id) && x.stock > 0 && sonComparables(p, x).ok);
    }
    if(!rivales.length){
      addMessageTyped('No tengo otro <strong>' + escapeHtml(p.subcategoria || p.categoria) + '</strong> disponible para comparar con <strong>' + escapeHtml(p.nombre) + '</strong>. Te muestro su ficha completa:', 'bot');
      const d = buildDetalle(p);
      _mostrarRespuestaProductos(d);
      if(d.quickReplies) renderQuickReplies(d.quickReplies);
      return;
    }
    addMessageTyped('Elegiste <strong>' + escapeHtml(p.nombre) + '</strong>.\n\n<strong>Ahora toca el SEGUNDO</strong> (solo te muestro los del mismo tipo, que son los que tiene sentido comparar):', 'bot');
    _pintarElegibles(rivales.slice(0, 8), '2️⃣', p2 => {
      const r = buildComparacion(p, p2);
      if(r.response) addMessageTyped(r.response, 'bot');
      if(r.compare) addCompareTable(r.compare);
      if(r.quickReplies) renderQuickReplies(r.quickReplies);
      _compSel = { p1: null, lista: [] };
    });
    renderQuickReplies(['🔄 Elegir otro primero','📦 Ver categorías']);
  }


  /* ══════════════════════════════════════════════════════════
     PRUEBA SOCIAL, LEADS Y CARRITO
     ══════════════════════════════════════════════════════════
     Tres cosas que el sitio ya tenía y el chat no usaba:
     · resenas-cache.json — opiniones reales de clientes. Enseñar que otro
       ya lo compró y quedó contento vende más que cualquier adjetivo.
     · el nodo /interesados de Firebase — el admin ya lo lee y lo muestra
       como "N interesados sin atender". Cada cliente que pide algo por el
       chat es un lead; antes se perdía.
     · el carrito real de la tienda — el chat solo sabía pedir de UNO en
       uno, así que el cliente que quería tres cosas tenía que escribir
       tres veces por WhatsApp. */

  let _resenas = null;   // {productoId: [{autor, texto, estrellas, fecha}]}

  function _cargarResenas(){
    if (_resenas !== null) return Promise.resolve(_resenas);
    _resenas = {};
    return fetch('resenas-cache.json', { cache: 'force-cache' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j && j.por_producto) _resenas = j.por_producto; return _resenas; })
      .catch(() => _resenas);
  }

  function resenasDe(id){
    const arr = _resenas && _resenas[String(id)];
    return Array.isArray(arr) ? arr : [];
  }

  function _estrellas(n){
    n = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  // Bloque de opiniones para la ficha. Devuelve '' si no hay ninguna: mejor
  // no decir nada que enseñar un "0 reseñas" que resta confianza.
  function bloqueResenas(p){
    const rs = resenasDe(p.id);
    if(!rs.length) return '';
    const media = rs.reduce((a,r) => a + (Number(r.estrellas)||0), 0) / rs.length;
    let t = `\n💬 <strong>Lo que dicen quienes lo compraron</strong> (${rs.length} opinión${rs.length>1?'es':''}, ${media.toFixed(1)} ${_estrellas(media)})\n`;
    rs.slice(0,2).forEach(r => {
      const txt = String(r.texto||'').trim();
      t += `• <em>${escapeHtml(r.autor||'Cliente')}</em> ${_estrellas(r.estrellas)}: "${escapeHtml(txt.length>140 ? txt.slice(0,140)+'…' : txt)}"\n`;
    });
    return t;
  }

  // Lead al admin. La regla de Firebase exige ts dentro de ±5 min, así que
  // se manda el reloj del cliente tal cual y se deja fallar en silencio si
  // va desfasado: no vale la pena romperle el chat por esto.
  function registrarInteres(p, origen){
    try {
      if (typeof tmRegistrarInteresWhatsApp === 'function'){ tmRegistrarInteresWhatsApp(p.id, origen || 'bot'); return; }
      const base = (typeof _fbRtdbUrl === 'function') ? _fbRtdbUrl() : null;
      if (!base) return;
      const ts = Date.now();
      fetch(base + '/interesados/' + p.id + '/' + ts + '.json', {
        method: 'PUT', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ts, producto: String(p.nombre).slice(0,200), productoId: String(p.id), origen: origen || 'bot' })
      }).catch(() => {});
    } catch(e){}
  }

  // ── Carrito: se usa el DE LA TIENDA, no uno propio ──
  // Si el bot llevara su propia lista, el cliente añadiría tres cosas por el
  // chat y el icono del carrito seguiría en cero.
  function carritoDelSitio(){
    try { if (typeof carrito !== 'undefined' && Array.isArray(carrito)) return carrito; } catch(e){}
    return null;
  }
  function resumenCarrito(){
    const c = carritoDelSitio();
    if(!c || !c.length) return null;
    const total = c.reduce((s,i) => s + (Number(i.precio)||0) * (Number(i.cantidad)||1), 0);
    const unidades = c.reduce((s,i) => s + (Number(i.cantidad)||1), 0);
    return { items: c, total, unidades };
  }

  /* La bienvenida: cuatro botones grandes, la Tarjeta (si hay campaña) y las
     rebajas del día. Cada botón manda una pregunta de verdad, la misma que
     escribiría el cliente: no hay un segundo camino que pueda contestar
     distinto. */
  const _ACCIONES = [
    { cls: 'n', ico: 'rayo',  tit: 'Armar un sistema',   sub: 'Solar para los apagones', msg: 'arma un sistema solar para los apagones' },
    { cls: 't', ico: 'calc',  tit: 'Calcular autonomía', sub: '¿Cuánto me dura la batería?', msg: 'cuánto me dura una batería' },
    { cls: 'v', ico: 'llave', tit: 'Mi equipo falla',    sub: '«El inversor pita»', msg: 'mi equipo tiene una avería' },
    { cls: 's', ico: 'wifi',  tit: 'Nauta Hogar',        sub: 'Módems y antenas ETECSA', msg: 'nauta hogar' },
  ];
  function _pintarBienvenida(){
    try {
      const box = document.createElement('div');
      box.className = 'tmb-bienv';
      let h = '<div class="tmb-grid">' + _ACCIONES.map((a, i) =>
        `<button type="button" class="tmb-int" data-acc="${i}"><span class="tmb-ico ${a.cls}">${_ICO[a.ico]}</span><b>${a.tit}</b><small>${a.sub}</small></button>`).join('') + '</div>';
      if(_campanaTarjeta()){
        const alto = _TARJETA.TRAMOS[0];
        h += `<button type="button" class="tmb-regalo" data-regalo="1"><span class="tmb-rg-ico">${_ICO.regalo}</span><span class="tmb-rg-txt"><b>Tarjeta TiendaMax</b><small>Hasta ${_mnFijo(alto[1])} menos en tus próximas compras</small></span><span class="tmb-rg-ver">Ver ›</span></button>`;
      }
      const reb = PRODUCTOS.filter(p => p.stock > 0 && p.precioOriginal > p.precio).slice(0, 3);
      if(reb.length){
        h += '<div class="tmb-tit">🔥 Rebajas de hoy</div><div class="tmb-reb">' + reb.map((p, i) => {
          const img = imageUrl(p), pct = Math.round((1 - p.precio / p.precioOriginal) * 100);
          return `<button type="button" class="tmb-mini" data-reb="${i}"><img src="${escapeAttr(img ? img.primary : PLACEHOLDER_IMG)}" alt="" loading="lazy"><span class="nm">${escapeHtml(p.nombre)}</span><span class="pr">${fmtP(p)} <i>−${pct}%</i></span>${_insignia(p)}</button>`;
        }).join('') + '</div>';
      }
      box.innerHTML = h;
      box.addEventListener('click', ev => {
        const b = ev.target.closest('button'); if(!b) return;
        if(b.dataset.acc != null) sendMessage(_ACCIONES[+b.dataset.acc].msg);
        else if(b.dataset.regalo) sendMessage('cómo funciona la tarjeta tiendamax');
        else if(b.dataset.reb != null){ const p = reb[+b.dataset.reb]; if(p){ const r = buildDetalle(p); _mostrarRespuestaProductos(r); if(r.quickReplies) renderQuickReplies(r.quickReplies); } }
      });
      bodyEl.appendChild(box);
      _scrollAlFondo();
    } catch(e){}
  }
  /* El estado del stock, con el mismo color en todas partes: verde
     disponible, ámbar quedan 5 o menos, rojo agotado. */
  function _insignia(p){
    const n = Number(p.stock) || 0;
    if(n <= 0) return '<span class="tmb-st ag">● Agotado</span>';
    if(n <= 5) return `<span class="tmb-st am">● Quedan ${n}</span>`;
    return `<span class="tmb-st ok">● ${n} disponibles</span>`;
  }

  /* Enseña lo que devolvió un detalle: si trae `productosPrimero`, la tarjeta
     con la foto va ANTES del texto; si no, como siempre (texto y luego tarjetas). */
  function _mostrarRespuestaProductos(r){
    const primero = !!(r.productosPrimero && r.products && r.products.length);
    if(primero) addProducts(r.products, { grande: true });
    if(r.response) addMessageTyped(r.response, 'bot');
    if(r.products && !primero) addProducts(r.products);
  }

  function addProducts(products, opts){
    if(!products || products.length === 0) return;
    const grande = !!(opts && opts.grande) && products.length === 1;
    const wrap = document.createElement('div');
    wrap.className = 'tm-bot-products';
    if(grande) _ancla = wrap;
    products.forEach(p => {
      const item = document.createElement('div');
      item.className = 'tm-bot-product' + (grande ? ' grande' : '');
      const agotado = p.stock === 0;
      // Imagen con fallback multinivel: original → thumbs/ → placeholder
      const imgInfo = imageUrl(p);
      const imgSrc = imgInfo ? imgInfo.primary : PLACEHOLDER_IMG;
      item.innerHTML = `
        <img class="tm-bot-product-img" src="${escapeAttr(imgSrc)}" alt="" loading="lazy" onerror="if(this.src!=='${escapeAttr(imgInfo?imgInfo.thumb:PLACEHOLDER_IMG)}'){this.src='${escapeAttr(imgInfo?imgInfo.thumb:PLACEHOLDER_IMG)}';}else{this.src='${PLACEHOLDER_IMG}';this.onerror=null;}">
        <div class="tm-bot-product-info">
          <div class="tm-bot-product-name">${escapeHtml(p.nombre)}</div>
          <div class="tm-bot-product-price">${fmtP(p)}${_esMN(p) ? '' : ' USD <span class="mn">· ' + fmtMN(p.precio) + '</span>'}</div>
          ${_insignia(p)}
        </div>
        <div class="tm-bot-product-go">›</div>
      `;
      item.onclick = () => {
        // La tarjeta grande ya ES la ficha: tocarla abre la de la tienda.
        if(grande){ abrirFichaEnTienda(p.id); return; }
        // Si el producto es de ROPA o LLANTAS, mostrar selector de talla/medida primero
        const subcatUpper = (p.subcategoria||'').toUpperCase();
        const catUpper = (p.categoria||'').toUpperCase();
        if(catUpper === 'ROPA' || subcatUpper === 'ROPA' || subcatUpper === 'HOMBRE' || subcatUpper === 'LENCERÍA' || subcatUpper === 'LENCERIA'){
          showSizeSelector(p, 'ropa');
          return;
        }
        if(subcatUpper === 'LLANTAS' || /llanta|neum[aá]tico|goma/i.test(p.nombre)){
          showSizeSelector(p, 'llanta');
          return;
        }
        const r = buildDetalle(p);
        _mostrarRespuestaProductos(r);
        if(r.quickReplies) renderQuickReplies(r.quickReplies);
      };
      wrap.appendChild(item);
    });
    bodyEl.appendChild(wrap);
    _scrollAlFondo();
    _lastProductsShown = products;
  }

  // Selector de talla/medida antes de armar pedido de WhatsApp
  function showSizeSelector(p, tipo){
    const subcatUpper = (p.subcategoria||'').toUpperCase();
    let opciones = [];
    let titulo = '';
    if(tipo === 'ropa'){
      titulo = '👕 Selecciona tu talla';
      opciones = ['XS','S','M','L','XL','XXL','3XL'];
    } else if(tipo === 'llanta'){
      titulo = '🛞 Selecciona la medida';
      // Medidas de llantas más comunes en Cuba
      opciones = ['175/70 R13','175/70 R14','185/65 R14','185/65 R15','195/65 R15','205/55 R16','215/60 R16','155/80 R13','165/70 R13','175/65 R14'];
    }
    let body = `${titulo} para <strong>${escapeHtml(p.nombre)}</strong>:\n\nSelecciona una opción y te armo el enlace de WhatsApp con tu pedido ya listo:`;

    addMessageTyped(body, 'bot');
    // Renderizar tarjetas con las opciones de talla
    const wrap = document.createElement('div');
    wrap.className = 'tm-bot-products';
    opciones.forEach(opcion => {
      const item = document.createElement('div');
      item.className = 'tm-bot-product';
      item.innerHTML = `
        <div class="tm-bot-product-info" style="margin-left:8px">
          <div class="tm-bot-product-name">${escapeHtml(opcion)}</div>
          <div class="tm-bot-product-stock">Tocar para pedir →</div>
        </div>
        <div class="tm-bot-product-go">›</div>
      `;
      item.onclick = () => {
        const url = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent('¡Hola TiendaMax! Quiero pedir: ' + p.nombre + ' — Talla/medida: ' + opcion + ' — Precio: ' + fmtP(p) + (fmtMNde(p) ? ' (' + fmtMNde(p) + ')' : ''))}`;
        let msg = `✅ ¡Listo! Tu pedido con talla <strong>${escapeHtml(opcion)}</strong>:\n\n`;
        msg += `📦 <strong>${escapeHtml(p.nombre)}</strong>\n`;
        msg += `📏 Talla/medida: <strong>${escapeHtml(opcion)}</strong>\n`;
        msg += `💰 Precio: ${fmtP(p)}${fmtMNde(p) ? ' (' + fmtMNde(p) + ')' : ''}\n\n`;
        msg += `Toca aquí para abrir WhatsApp con tu pedido ya armado:\n${url}`;
        addMessageTyped(msg, 'bot');
        renderQuickReplies(['💬 Abrir WhatsApp','📦 Ver más productos']);
      };
      wrap.appendChild(item);
    });
    bodyEl.appendChild(wrap);
    _scrollAlFondo();
  }

  function addCompareTable(cmp){
    const wrap = document.createElement('div');
    wrap.className = 'tm-bot-compare';
    const imgInfo1 = imageUrl(cmp.p1);
    const imgInfo2 = imageUrl(cmp.p2);
    const imgSrc1 = imgInfo1 ? imgInfo1.primary : PLACEHOLDER_IMG_SM;
    const imgThumb1 = imgInfo1 ? imgInfo1.thumb : PLACEHOLDER_IMG_SM;
    const imgSrc2 = imgInfo2 ? imgInfo2.primary : PLACEHOLDER_IMG_SM;
    const imgThumb2 = imgInfo2 ? imgInfo2.thumb : PLACEHOLDER_IMG_SM;
    let html = `<div class="tm-bot-compare-head"><span class="ic">🆚</span> Comparativa lado a lado</div>`;
    html += `<div class="tm-bot-compare-grid">`;
    html += `<div class="ch">Producto</div>`;
    html += `<div class="ch ch-img"><img src="${escapeAttr(imgSrc1)}" alt="" loading="lazy" onerror="if(this.src!=='${escapeAttr(imgThumb1)}'){this.src='${escapeAttr(imgThumb1)}';}else{this.src='${PLACEHOLDER_IMG_SM}';this.onerror=null;}"><div class="nm">${escapeHtml(cmp.p1.nombre.length>28?cmp.p1.nombre.slice(0,28)+'…':cmp.p1.nombre)}</div></div>`;
    html += `<div class="ch ch-img"><img src="${escapeAttr(imgSrc2)}" alt="" loading="lazy" onerror="if(this.src!=='${escapeAttr(imgThumb2)}'){this.src='${escapeAttr(imgThumb2)}';}else{this.src='${PLACEHOLDER_IMG_SM}';this.onerror=null;}"><div class="nm">${escapeHtml(cmp.p2.nombre.length>28?cmp.p2.nombre.slice(0,28)+'…':cmp.p2.nombre)}</div></div>`;
    cmp.rows.slice(1).forEach(row => {
      html += `<div class="row-label">${escapeHtml(row.label)}</div>`;
      const c1 = row.winner === 1 ? 'win' : (row.winner === 2 ? 'lose' : (row.winner === 0 ? 'neutral' : 'v'));
      const c2 = row.winner === 2 ? 'win' : (row.winner === 1 ? 'lose' : (row.winner === 0 ? 'neutral' : 'v'));
      let v1 = escapeHtml(String(row.v1));
      let v2 = escapeHtml(String(row.v2));
      if(row.v1MN) v1 += ` <span style="color:var(--muted);font-size:10px">(${escapeHtml(row.v1MN)})</span>`;
      if(row.v2MN) v2 += ` <span style="color:var(--muted);font-size:10px">(${escapeHtml(row.v2MN)})</span>`;
      html += `<div class="v ${c1}">${v1}</div>`;
      html += `<div class="v ${c2}">${v2}</div>`;
    });
    html += `</div>`;
    html += `<div class="tm-bot-compare-verdict">${cmp.verdict}</div>`;
    wrap.innerHTML = html;
    bodyEl.appendChild(wrap);
    _scrollAlFondo();
    _lastCompare = [cmp.p1, cmp.p2];
  }

  function renderQuickReplies(replies){
    quickRepliesEl.innerHTML = '';
    if(!replies || replies.length === 0) return;
    replies.forEach(r => {
      const btn = document.createElement('button');
      btn.className = 'tm-bot-quickreply';
      if(/whatsapp/i.test(r)) btn.classList.add('wa');
      if(/comparar|compar/i.test(r.toLowerCase())) btn.classList.add('compare');
      btn.textContent = r;
      btn.onclick = () => handleQuickReply(r);
      quickRepliesEl.appendChild(btn);
    });
  }

  function handleQuickReply(reply){
    const r = reply.toLowerCase();
    // Va la primera: el documento se arma con lo que ya está en memoria, sin
    // volver a preguntarle nada al cliente.
    if(/cotizaci[oó]n|propuesta t[eé]cnica/.test(r)){ abrirCotizacion(); return; }
    if(/sigue igual/.test(r)){
      addMessageTyped(`Entonces hay que verlo con el modelo delante. Mándame por WhatsApp:\n\n• <strong>Marca y modelo</strong> exactos (están en la pegatina de atrás)\n• Una <strong>foto de la pantalla o de las luces</strong> como están ahora\n• Qué tenías conectado cuando empezó\n\nCon eso lo miro yo. No abras el aparato mientras tanto: abrirlo anula la garantía.`, 'bot');
      renderQuickReplies(['💬 WhatsApp']);
      return;
    }
    // Estas tres van primero a propósito: /whatsapp/ de más abajo las
    // capturaría y abriría un chat vacío en vez de hacer lo que dicen.
    if(/pedir por whatsapp/.test(r)){
      const p = _context.lastProduct;
      if(p){ pedirProductoPorWhatsApp(p); return; }
    }
    if(/ver en la tienda/.test(r)){
      const p = _context.lastProduct;
      if(p){ abrirFichaEnTienda(p.id); return; }
    }
    // Carrito de la tienda (el mismo del icono del header, no uno del bot).
    if(/a[ñn]adir al carrito|agregar al carrito/.test(r)){
      const p = _context.lastProduct;
      if(p){
        if(agregarAlCarritoTienda(p.id)){
          const c = resumenCarrito();
          let t = `🛍️ Añadí <strong>${escapeHtml(p.nombre)}</strong> al carrito.`;
          if(c) t += ` Ya llevas <strong>${c.unidades}</strong> artículo${c.unidades>1?'s':''} por <strong>${fmtUSD(c.total)}</strong>.`;
          t += `\nPuedes seguir mirando y pedirlo todo junto de una vez.`;
          addMessageTyped(t, 'bot');
          renderQuickReplies(['🧾 Ver mi carrito','💳 Pedir todo el carrito','📦 Ver más productos']);
        } else {
          addMessageTyped(`No pude añadirlo desde aquí. Ábrelo en la tienda y usa el botón de carrito.`, 'bot');
          renderQuickReplies(['👁️ Ver en la tienda','🛒 Pedir por WhatsApp']);
        }
        return;
      }
      addMessageTyped(`Primero enséñame cuál. Escribe algo como <em>"háblame del router Tenda"</em> y te doy el botón para añadirlo.`, 'bot');
      renderQuickReplies(['📦 Ver productos']);
      return;
    }
    if(/ver mi carrito|qu[eé] llevo en el carrito/.test(r)){ sendMessage('qué llevo en el carrito'); return; }
    if(/pedir todo el carrito|comprar el carrito/.test(r)){
      const c = resumenCarrito();
      if(!c){
        addMessageTyped(`Tu carrito está vacío. Dime qué buscas y te lo voy armando.`, 'bot');
        renderQuickReplies(['📦 Ver categorías','🔥 Lo más vendido']);
        return;
      }
      if(typeof comprarCarrito === 'function'){
        addMessageTyped(`💳 Te abro WhatsApp con los <strong>${c.unidades}</strong> artículos del carrito (${fmtUSD(c.total)}). Solo tienes que darle enviar.`, 'bot');
        try { comprarCarrito(); } catch(e){}
      } else {
        pedirProductoPorWhatsApp(c.items[0]);
      }
      return;
    }
    if(/quitar de deseos/.test(r)){
      const p = _context.lastProduct;
      if(p){
        removeFromWishlist(p.id);
        addMessageTyped(`💔 Quité <strong>${escapeHtml(p.nombre)}</strong> de tu lista. También desapareció del ❤️ del catálogo.`, 'bot');
        renderQuickReplies(['💝 Ver mi lista','📦 Ver más productos']);
        return;
      }
    }
    if(/whatsapp/i.test(r)){ window.open('https://wa.me/' + WHATSAPP, '_blank', 'noopener,noreferrer'); return; }
    if(/ver mi tarjeta/i.test(r)){ window.open('/t', '_blank', 'noopener'); return; }
    // «Avísame cuando llegue»: el mismo aviso de reposición que la ficha de
    // la tienda (suscribirAvisoStock, en el bundle); sin él, por WhatsApp.
    if(/av[ií]same cuando llegue/i.test(r)){
      const p = _context.lastProduct;
      if(p && typeof suscribirAvisoStock === 'function'){ try { suscribirAvisoStock(p.id, p.nombre); } catch(e){} return; }
      window.open('https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent('Hola, avísenme cuando entre ' + (p ? p.nombre : 'el producto')), '_blank', 'noopener,noreferrer');
      return;
    }
    // Lista de deseos
    if(/añadir a deseos|añade a deseos|agregar a deseos/i.test(r)){
      if(_context.lastProduct){
        if(addToWishlist(_context.lastProduct)){
          addMessageTyped(`❤️ ¡Listo! Añadí <strong>${escapeHtml(_context.lastProduct.nombre)}</strong> a tu lista de deseos. Es la misma lista del ❤️ del catálogo, así que también lo verás ahí.`, 'bot');
          renderQuickReplies(['💝 Ver mi lista','📦 Ver más productos','💬 WhatsApp']);
        } else {
          addMessageTyped(`Ese producto ya está en tu lista de deseos.`, 'bot');
          renderQuickReplies(['💝 Ver mi lista','📦 Ver productos']);
        }
      } else {
        addMessageTyped(`Primero muéstrame un producto. Escribe algo como <em>"háblame del router Tenda AC1200"</em> y luego podrás añadirlo.`, 'bot');
        renderQuickReplies(['📦 Ver productos','💝 Ver mi lista']);
      }
      return;
    }
    if(/ver mi lista|mi lista de deseos|ver lista|mis favoritos/i.test(r)){
      sendMessage('ver mi lista de deseos');
      return;
    }
    if(/vaciar lista|vaciar deseos|limpiar lista/i.test(r)){
      sendMessage('vaciar mi lista de deseos');
      return;
    }
    if(/pedir todo/i.test(r)){
      sendMessage('pedir todo de mi lista por WhatsApp');
      return;
    }
    if(/ver cobertura|ver zonas con cobertura/i.test(r)){
      sendMessage('cobertura de envíos');
      return;
    }
    // Reset conversación
    if(/reiniciar conversaci[oó]n|reiniciar chat|empezar de nuevo/i.test(r)){
      resetChat();
      return;
    }
    // Envíos
    if(/env[ií]o a la habana|envio a la habana/i.test(r)){
      sendMessage('envío a La Habana');
      return;
    }
    if(/env[ií]o a mi provincia|envio a mi provincia/i.test(r)){
      sendMessage('cuánto cuesta el envío a provincias');
      return;
    }
    if(/ver otra zona|ver provincias/i.test(r)){
      sendMessage('cuánto cuesta el envío a provincias');
      return;
    }
    // Pagos
    if(/pago en mn|pago mn/i.test(r)){ sendMessage('pago en MN'); return; }
    if(/pago con zelle|pago zelle/i.test(r)){ sendMessage('pago con Zelle'); return; }
    if(/pago por transferencia|transferencia bancaria/i.test(r)){ sendMessage('pago por transferencia bancaria'); return; }
    if(/enzona/i.test(r)){ sendMessage('pago por EnZona'); return; }
    if(/ver otros m[eé]todos|ver otros metodos/i.test(r)){ sendMessage('métodos de pago'); return; }
    // Comparar por tipo: en vez de agarrar los dos primeros, se muestran los
    // disponibles de ese tipo para que el cliente elija cuáles quiere.
    const _tipoComp = [
      [/comparar.*router|compara.*router/, 'ROUTERS', 'routers'],
      [/comparar.*bater|compara.*bater/,   'BATERÍAS', 'baterías'],
      [/comparar.*c[aá]mara|compara.*c[aá]mara/, 'CÁMARAS', 'cámaras'],
      [/comparar.*inversor|compara.*inversor/,   'INVERSORES', 'inversores'],
    ].find(t => t[0].test(r));
    if(_tipoComp){
      const lista = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase() === _tipoComp[1] && x.stock > 0)
                             .sort((a,b) => a.precio - b.precio);
      pedirElegirPrimero(lista, 'Esto es lo que tengo en ' + _tipoComp[1]);
      return;
    }
    if(/comparar dos de (wif|energi|seguridad|carros|motos|hogar|celulares|audio|juegos|ropa|pc|gym|utiles|router|bater|c[aá]mara|inversor|cargador|cerradura|alarma|antena|switch|panel|controlador)/.test(r)){
      const catMatch = r.match(/comparar dos de (\w+)/);
      if(catMatch){
        const key = catMatch[1].toUpperCase();
        let lista = PRODUCTOS.filter(x => (x.subcategoria||'').toUpperCase().startsWith(key) && x.stock > 0);
        if(lista.length < 2) lista = PRODUCTOS.filter(x => (x.categoria||'').toUpperCase().startsWith(key) && x.stock > 0);
        if(lista.length >= 2){
          pedirElegirPrimero(lista.sort((a,b) => a.precio - b.precio), 'Elige cuáles quieres comparar');
          return;
        }
      }
      sendMessage('quiero comparar dos productos');
      return;
    }
    if(/comparar dos de estos/.test(r)){
      // Antes comparaba el 1º con el 2º de lo que hubiera en pantalla. Si
      // querías el tercero contra el quinto, no había manera de pedirlo.
      pedirElegirPrimero(_lastProductsShown, 'De los que te acabo de mostrar');
      return;
    }
    if(/elegir otro primero/.test(r)){
      pedirElegirPrimero(_compSel.lista.length ? _compSel.lista : _lastProductsShown, 'Empezamos de nuevo');
      return;
    }
    // "Comparar con otro" desde la ficha de un producto concreto
    if(/comparar con otro/.test(r)){
      const base = _context.lastProduct;
      if(base){
        const rivales = PRODUCTOS.filter(x => String(x.id) !== String(base.id) && x.stock > 0 && sonComparables(base, x).ok);
        if(rivales.length){
          _compSel = { p1: base, lista: rivales };
          addMessageTyped('Comparando <strong>' + escapeHtml(base.nombre) + '</strong>.\n\n<strong>Toca con cuál</strong> quieres compararlo:', 'bot');
          _pintarElegibles(rivales.sort((a,b) => a.precio - b.precio).slice(0, 8), '2️⃣', p2 => {
            const r2 = buildComparacion(base, p2);
            if(r2.response) addMessageTyped(r2.response, 'bot');
            if(r2.compare) addCompareTable(r2.compare);
            if(r2.quickReplies) renderQuickReplies(r2.quickReplies);
          });
          renderQuickReplies(['📦 Ver categorías','💬 WhatsApp']);
          return;
        }
      }
    }
    if(/comparar dos/.test(r)){ sendMessage('quiero comparar dos productos'); return; }
    if(/arma.*sistema solar|sistema solar/.test(r)){ sendMessage('arma un sistema solar básico'); return; }
    if(/kit.*seguridad/.test(r)){ sendMessage('arma un kit de seguridad para casa'); return; }
    if(/mi equipo falla/.test(r)){ sendMessage('mi equipo tiene una avería'); return; }
    if(/calcular autonom/.test(r)){ sendMessage('cuánto dura una batería de 100Ah con mi nevera'); return; }
    if(/autonom.*nevera/.test(r)){ sendMessage('cuánto dura una batería de 100Ah con mi nevera'); return; }
    if(/ver ficha/.test(r)){
      const name = reply.replace(/^📦\s*Ver ficha\s*/i,'').replace(/…$/,'').trim();
      const p = findProduct(name, {includeAgotados:true})
             || _lastCompare.find(x => x.nombre.startsWith(name))
             || _lastProductsShown.find(x => x.nombre.startsWith(name));
      if(p){
        const r2 = buildDetalle(p);
        _mostrarRespuestaProductos(r2);
        if(r2.quickReplies) renderQuickReplies(r2.quickReplies);
        return;
      }
    }
    if(/alternativas/.test(r)){
      const base = _context.lastProduct || _lastProductsShown[0];
      if(base){
        const alt = findAlternativas(base, 4);
        if(alt.length){
          addMessageTyped(`📦 Alternativas disponibles del mismo tipo que <strong>${escapeHtml(base.nombre)}</strong>:`, 'bot');
          addProducts(alt);
          renderQuickReplies(['🆚 Comparar dos de estos','💬 WhatsApp']);
        } else {
          addMessageTyped(`No tengo otro parecido a <strong>${escapeHtml(base.nombre)}</strong> disponible ahora mismo. Pregúntanos por WhatsApp y te decimos si entra pronto.`, 'bot');
          renderQuickReplies(['💬 WhatsApp']);
        }
      }
      return;
    }
    if(/otras categor/.test(r)){ sendMessage('qué categorías tienen'); return; }
    if(/productos con stock/.test(r)){
      const disp = PRODUCTOS.filter(p => p.stock > 0).slice(0,4);
      addMessageTyped(`📦 Productos con stock ahora mismo:`, 'bot');
      addProducts(disp);
      return;
    }
    // "🛍️ Ver los 12 en la tienda" → abrir la vista real del catálogo
    if(/ver los \d+ en la tienda/.test(r)){
      const cat = _context.lastCategory;
      if(cat && typeof mostrarVistaCategoria === 'function'){
        try { mostrarVistaCategoria(cat); closePanel(); return; } catch(e){}
      }
    }
    // Chips de subcategoría ("📂 ROUTERS") dentro de la categoría actual
    if(/^📂/.test(reply)){
      const sub = reply.replace(/^📂\s*/, '').trim();
      const cat = _context.lastCategory;
      const lista = PRODUCTOS.filter(p => p.stock > 0 &&
        (p.subcategoria || 'OTROS').toUpperCase() === sub.toUpperCase() &&
        (!cat || p.categoria === cat)).sort((a,b) => a.precio - b.precio);
      if(lista.length){
        addMessageTyped(`📂 <strong>${escapeHtml(sub)}</strong> — <em>${lista.length} disponible${lista.length>1?'s':''}</em>, de más barato a más caro:`, 'bot');
        addProducts(lista.slice(0, TM_MAX_TARJETAS_CAT));
        renderQuickReplies(lista.length >= 2 ? ['🆚 Comparar dos de estos','📦 Otras categorías','💬 WhatsApp'] : ['📦 Otras categorías','💬 WhatsApp']);
        return;
      }
    }
    // Chip de categoría del menú ("📶 WIFI"): antes no coincidía con ningún
    // caso —no contiene "categor"— y caía en el sendMessage del final, que
    // acababa en búsqueda difusa por texto.
    {
      const cat = _detectarCategoriaPedida(reply);
      if(cat){ sendMessage(reply); return; }
    }
    if(/categor/i.test(r) || /ver productos/.test(r)){ sendMessage('qué categorías tienen'); return; }
    if(/ofertas?/.test(r)){ sendMessage('qué ofertas tienen'); return; }
    if(/c[oó]mo comprar/.test(r)){ sendMessage('cómo comprar'); return; }
    if(/env[ií]o/.test(r)){ sendMessage('hacen envíos?'); return; }
    if(/qué.*puerto wan/.test(r)){ sendMessage('qué router tiene puerto wan'); return; }
    if(/ver inversores/.test(r)){
      const invs = PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'INVERSORES' && p.stock > 0).slice(0,4);
      addMessageTyped(`📦 Inversores disponibles:`, 'bot');
      addProducts(invs);
      return;
    }
    if(/ver bater/.test(r)){
      const bats = PRODUCTOS.filter(p => (p.subcategoria||'').toUpperCase() === 'BATERÍAS' && p.stock > 0).slice(0,4);
      addMessageTyped(`📦 Baterías disponibles:`, 'bot');
      addProducts(bats);
      return;
    }
    if(/ver repetidores/.test(r)){
      const reps = PRODUCTOS.filter(p => /repetidor|extensor/i.test(p.nombre) && p.stock > 0).slice(0,4);
      addMessageTyped(`📦 Repetidores wifi disponibles:`, 'bot');
      addProducts(reps);
      return;
    }
    sendMessage(reply);
  }

  // En el teléfono enfocar la barra saca el teclado y tapa medio chat: solo
  // se enfoca sola en un PC, o tras enviar lo que el cliente escribió.
  function _tactil(){ try { return matchMedia('(hover: none), (pointer: coarse)').matches; } catch(e){ return false; } }
  async function sendMessage(text){
    const _escrito = !!text && text === inputEl.value;
    text = (text||'').trim();
    if(!text || _sending) return;
    _sending = true;
    _ancla = null;                       // el cliente sigue la conversación: abajo otra vez
    inputEl.value = '';
    hideSuggestions();
    sendBtn.disabled = true;
    addMessage(escapeHtml(text), 'user');
    saveHistory(); // guardar tras mensaje del usuario
    addTyping();
    const delay = 350 + Math.random() * 500 + Math.min(text.length * 8, 600);
    // Mientras «escribe», se confirma que el catálogo sigue siendo el de ahora
    // (si pasaron más de ~90 s desde la última vez): lo agotado, lo nuevo, un
    // precio, una categoría apagada. Con tope de 2,5 s: sin red, contesta con
    // lo que tiene.
    await Promise.all([
      new Promise(r => setTimeout(r, delay)),
      _ponerAlDia(2500)
    ]);
    removeTyping();
    try {
      let data = responder(text);
      // Max no supo: se le pregunta a la IA qué quiso decir (solo interpreta, ver _preguntarIA).
      if(data.sinRespuesta && _iaUrl()){
        addTyping();
        const _mejor = await _mejorarConIA(text, data).catch(() => null);
        removeTyping();
        if(_mejor) data = Object.assign(_mejor, { viaIA: true });
      }
      // Fire-and-forget: si Firebase no está configurado o el PATCH falla, el
      // chat sigue igual. responder() acaba de dejar la intención en _context.
      // Este es el ÚNICO sitio que registra la pregunta: una por mensaje.
      _registrarPreguntaFAQ(text, data.sinRespuesta ? 'desconocido' : _context.lastIntent, data.response);
      // Ficha de UN producto: primero la foto con el nombre y el precio, y debajo
      // los datos. Verlo antes de leerlo es lo que hace falta para decidir.
      const _primero = !!(data.productosPrimero && data.products && data.products.length &&
                          !data.compare && !data.elegirComparar && !data.elegirRival);
      if(_primero) addProducts(data.products, { grande: true });
      if(data.response) addMessageTyped(data.response, 'bot');
      // Señales del flujo de comparación: en vez de un texto, se pintan las
      // opciones para que el cliente elija tocando cuál va contra cuál.
      if(data.elegirComparar){ pedirElegirPrimero(data.elegirComparar, data.tituloComparar); saveHistory(); return; }
      if(data.elegirRival){ elegirPrimero(data.elegirRival); saveHistory(); return; }
      if(data.bienvenida) _pintarBienvenida();
      if(data.compare) addCompareTable(data.compare);
      else if(data.products && !_primero) addProducts(data.products);
      _pedirOpinion(text, data);
      renderQuickReplies(data.quickReplies || defaultQuickReplies());
      saveHistory(); // guardar tras respuesta del bot
    } catch(e){
      addMessageTyped('😅 Tuve un problemita técnico procesando eso. ¿Puedes reformular? También puedes escribirnos por WhatsApp.', 'bot');
      renderQuickReplies(['💬 WhatsApp','📦 Categorías']);
      saveHistory();
    } finally {
      _sending = false;
      sendBtn.disabled = false;
      if(!_tactil() || _escrito) inputEl.focus();
    }
  }

  /* ── «¿Te sirvió?» ──────────────────────────────────────────────────────
     Un toque debajo de cada respuesta que contesta algo (no en saludos ni
     en «no te entendí», que ya se apunta solo como 'desconocido'). Solo la
     ÚLTIMA respuesta lo lleva: una fila por mensaje llena el chat. El voto va
     a /agente/opiniones/<clave>/<id> —la misma clave que la pregunta en
     /agente/faq— con {v: 1|-1, m: motivo, ts}; nada del cliente. El panel
     (🤖 Max) los junta para saber qué enseñarle o corregir. */
  const _SIN_OPINION = /^(saludo|despedida|gracias|confirmacion|negacion|ayuda|comando|resetCmd|quienEres|whatsapp|carrito|wishlist|fallback|humano|menu|reclamo|cumplido|noSe|groseria|verMas|subBoton)$/;
  const _MOTIVOS_NO = ['No era lo que buscaba', 'Información incorrecta', 'No entendió mi pregunta', 'Prefiero una persona'];
  function _votar(clave, v, m){
    try {
      const base = (typeof _fbRtdbUrl === 'function') ? _fbRtdbUrl() : null;
      if(!base || !clave) return;
      const cuerpo = { v: v, ts: { '.sv': 'timestamp' } };
      if(m) cuerpo.m = String(m).slice(0, 40);
      fetch(base + '/agente/opiniones/' + encodeURIComponent(clave) + '.json', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo)
      }).catch(() => {});
    } catch(e){}
  }
  function _pedirOpinion(text, data){
    try {
      document.querySelectorAll('.tm-bot-opina').forEach(e => e.remove());
      const clave = _claveFAQ(text);
      if(!clave || data.sinRespuesta || _SIN_OPINION.test(String(_context.lastIntent || ''))) return;
      const row = document.createElement('div');
      row.className = 'tm-bot-opina';
      row.innerHTML = '<span>¿Te sirvió?</span>'
        + '<button type="button" data-v="1" aria-label="Sí me sirvió">👍 Sí</button>'
        + '<button type="button" data-v="-1" aria-label="No me sirvió">👎 No</button>';
      row.addEventListener('click', function(ev){
        const b = ev.target.closest('button'); if(!b) return;
        if(b.dataset.v === '1'){
          _votar(clave, 1);
          row.innerHTML = '<span>¡Gracias! 🙌</span>';
          return;
        }
        if(b.dataset.v === '-1'){
          row.innerHTML = '<span>Gracias por decírmelo. ¿Qué falló?</span><div class="tm-bot-opina-mot">'
            + _MOTIVOS_NO.map(mo => '<button type="button" data-m="' + escapeAttr(mo) + '">' + escapeHtml(mo) + '</button>').join('') + '</div>';
          return;
        }
        if(b.dataset.m){
          const mo = b.dataset.m;
          _votar(clave, -1, mo);
          row.innerHTML = '<span>Anotado ✅ Se lo paso a la tienda para mejorar.</span>';
          if(/persona/i.test(mo)) window.open('https://wa.me/' + WHATSAPP, '_blank', 'noopener,noreferrer');
        }
      });
      bodyEl.appendChild(row);
      _scrollAlFondo();
    } catch(e){}
  }

  function defaultQuickReplies(){
    return ['🔥 Ofertas','📦 Categorías','🆚 Comparar dos productos','💬 WhatsApp'];
  }

  let _activeSuggestionIdx = -1;
  let _currentSuggestions = [];

  function showSuggestions(query){
    if(!query || query.length < 2){ hideSuggestions(); return; }
    const prods = findProducts(query, 5);
    if(prods.length === 0){
      const actions = [
        {ic:'🆚', name:'Comparar dos productos', meta:'Ej: router Kuwfi vs Tenda', action:'comparar dos productos'},
        {ic:'☀️', name:'Armar sistema solar', meta:'Kit completo con todos los componentes', action:'arma un sistema solar básico'},
        {ic:'🔒', name:'Kit de seguridad', meta:'Para casa o negocio', action:'arma un kit de seguridad para casa'},
        {ic:'⏱️', name:'Calcular autonomía', meta:'¿Cuánto dura una batería?', action:'cuánto dura una batería de 100Ah con mi nevera'},
        {ic:'📖', name:'¿Qué significa un término?', meta:'WAN, MPPT, LiFePO4, PoE...', action:'qué es el puerto wan'},
      ];
      _currentSuggestions = actions;
      renderSuggestions(actions.map(a => ({...a, isAction:true})));
      return;
    }
    _currentSuggestions = prods.map(p => ({
      id: p.id, img: p.imagen, name: p.nombre, meta: `${fmtP(p)} · ${p.categoria}` + (p.stock===0?' · AGOTADO':''), isProduct:true, p
    }));
    renderSuggestions(_currentSuggestions);
  }

  function renderSuggestions(items){
    if(items.length === 0){ hideSuggestions(); return; }
    suggestionsEl.innerHTML = '';
    items.forEach((it, idx) => {
      const div = document.createElement('div');
      div.className = 'tm-bot-suggestion';
      div.dataset.idx = idx;
      if(it.img){
        div.innerHTML = `<div class="ic"><img src="${escapeAttr(it.img)}" alt="" onerror="this.parentNode.classList.add('placeholder');this.parentNode.textContent='📦';"></div><div class="tm-bot-suggestion-info"><div class="tm-bot-suggestion-name">${escapeHtml(it.name)}</div><div class="tm-bot-suggestion-meta">${escapeHtml(it.meta)}</div></div><div class="tm-bot-suggestion-action">Ver ficha</div>`;
      } else {
        div.innerHTML = `<div class="ic placeholder">${it.ic||'🔍'}</div><div class="tm-bot-suggestion-info"><div class="tm-bot-suggestion-name">${escapeHtml(it.name)}</div><div class="tm-bot-suggestion-meta">${escapeHtml(it.meta||'')}</div></div><div class="tm-bot-suggestion-action">Ir</div>`;
      }
      div.onclick = () => {
        if(it.isProduct){
          hideSuggestions();
          inputEl.value = '';
          const r = buildDetalle(it.p);
          addMessage(escapeHtml('Háblame de: ' + it.p.nombre), 'user');
          addTyping();
          setTimeout(() => {
            removeTyping();
            _mostrarRespuestaProductos(r);
            if(r.quickReplies) renderQuickReplies(r.quickReplies);
          }, 500);
        } else if(it.isAction){
          hideSuggestions();
          inputEl.value = '';
          sendMessage(it.action);
        }
      };
      suggestionsEl.appendChild(div);
    });
    suggestionsEl.classList.add('show');
    _activeSuggestionIdx = -1;
  }

  function hideSuggestions(){
    suggestionsEl.classList.remove('show');
    suggestionsEl.innerHTML = '';
    _activeSuggestionIdx = -1;
    _currentSuggestions = [];
  }

  function moveSuggestion(delta){
    if(_currentSuggestions.length === 0) return;
    _activeSuggestionIdx = (_activeSuggestionIdx + delta + _currentSuggestions.length) % _currentSuggestions.length;
    $$('.tm-bot-suggestion', suggestionsEl).forEach((el, i) => {
      el.classList.toggle('active', i === _activeSuggestionIdx);
    });
  }

  // ════════════════════════════════════════════════════════════
  //  PERSISTENCIA EN localStorage (recuerda chat entre recargas)
  // ════════════════════════════════════════════════════════════
  const STORAGE_KEY = 'tm_bot_history_v1';
  const CONTEXT_KEY = 'tm_bot_context_v1';
  const MAX_STORED = 30; // máximo mensajes a persistir

  // ─── LISTA DE DESEOS (favoritos) ───
  // La lista del bot ES la lista del ❤️ de la tienda (wishlist_v1). Antes
  // eran dos listas distintas: el cliente añadía algo desde el chat y el
  // corazón del header seguía en cero, sin explicación posible.
  function getWishlist(){
    const ids = _favIds();
    return ids.map(id => {
      const p = PRODUCTOS.find(x => String(x.id) === String(id));
      return p ? {id: p.id, nombre: p.nombre, precio: p.precio, moneda: p.moneda, imagen: p.imagen, categoria: p.categoria} : null;
    }).filter(Boolean);
  }
  function saveWishlist(list){
    _guardarFavIds((list || []).map(x => String(x.id)));
  }
  function addToWishlist(p){
    const ids = _favIds();
    if(ids.indexOf(String(p.id)) !== -1) return false;
    ids.push(String(p.id));
    _guardarFavIds(ids);
    return true;
  }
  function removeFromWishlist(id){
    _guardarFavIds(_favIds().filter(x => x !== String(id)));
  }
  function isInWishlist(id){
    return _favIds().indexOf(String(id)) !== -1;
  }

  // ─── Ver lista de deseos formateada ───
  function buildWishlistResponse(){
    const list = getWishlist();
    if(list.length === 0){
      return {
        response: `💝 <strong>Tu lista de deseos está vacía</strong>\n\nPara añadir productos, mirá la ficha de cualquier producto y verás un botón <em>❤️ Añadir a deseos</em>. También puedes escribir:\n• <em>"añade el router Tenda a mi lista"</em>\n• <em>"quiero guardar este producto"</em>\n\nLa lista se guarda en tu navegador y queda disponible aunque cierres la página.`,
        quickReplies: ['📦 Ver productos','🔥 Ofertas','💬 WhatsApp']
      };
    }
    const total = list.filter(p => !_esMN(p)).reduce((s, p) => s + p.precio, 0);
    const totalMNfijo = list.filter(_esMN).reduce((s, p) => s + p.precio, 0);
    let body = `💝 <strong>Tu lista de deseos</strong> (${list.length} producto${list.length>1?'s':''}):\n\n`;
    list.forEach((p, i) => {
      body += `<strong>${i+1}.</strong> ${escapeHtml(p.nombre)} — ${fmtP(p)}\n`;
    });
    body += `\n💰 <strong>Total estimado:</strong> ${total > 0 || !totalMNfijo ? fmtUSD(total) + (fmtMN(total) ? ' · <em>' + fmtMN(total) + '</em>' : '') : ''}${totalMNfijo ? (total > 0 ? ' + ' : '') + _mnTxt(totalMNfijo) : ''}\n\n`;
    body += `Para pedir todos, escríbenos por WhatsApp con la lista. Para quitar uno, dime "quita de deseos [nombre]".`;
    return {
      response: body,
      products: list.map(p => PRODUCTOS.find(x => x.id === p.id)).filter(Boolean).slice(0,4),
      quickReplies: ['💬 Pedir todo por WhatsApp','📦 Ver productos','🗑️ Vaciar lista']
    };
  }

  function saveHistory(){
    try {
      const toSave = _messages.slice(-MAX_STORED).map(m => ({
        html: m.html,
        who: m.who,
        ts: Date.now()
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
      localStorage.setItem(CONTEXT_KEY, JSON.stringify(_context));
    } catch(e){ /* localStorage puede no estar disponible */ }
  }
  function loadHistory(){
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if(!raw) return null;
      const msgs = JSON.parse(raw);
      if(!Array.isArray(msgs) || msgs.length === 0) return null;
      // Restaurar contexto
      const ctxRaw = localStorage.getItem(CONTEXT_KEY);
      if(ctxRaw){
        try { _context = JSON.parse(ctxRaw); } catch(e) {}
      }
      return msgs;
    } catch(e){ return null; }
  }
  function clearHistory(){
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(CONTEXT_KEY);
    } catch(e){}
  }

  function openPanel(){
    _ponerAlDia(2500);   // al abrir: que lo primero que se vea sea lo de hoy
    panel.classList.add('open');
    _panelOpen = true;
    bubble.classList.remove('has-new');
    const badge = bubble.querySelector('.tm-bot-badge');
    if(badge) badge.remove();
    welcome.classList.remove('visible');
    if(!_tactil()) setTimeout(() => inputEl.focus(), 300);
    if(_messages.length === 0){
      // Intentar cargar historial previo de localStorage
      const prev = loadHistory();
      if(prev && prev.length > 0){
        addDateSep();
        // Avisar al usuario que se restauró la conversación
        const restMsg = document.createElement('div');
        restMsg.className = 'tm-bot-date-sep';
        restMsg.style.color = 'var(--coral-2)';
        restMsg.textContent = '↩️ Conversación anterior restaurada';
        bodyEl.appendChild(restMsg);
        prev.forEach(m => {
          const msg = document.createElement('div');
          msg.className = 'tm-bot-msg ' + m.who;
          msg.innerHTML = m.who === 'bot' ? linkificar(m.html) : m.html;
          bodyEl.appendChild(msg);
          _messages.push({html: m.html, who: m.who});
        });
        _scrollAlFondo();
        addMessageTyped(`¡Hola de nuevo! 👋 Recuperé tu conversación anterior. ¿Continuamos o prefieres <em>reiniciar</em>?`, 'bot');
        renderQuickReplies(['🔄 Reiniciar conversación','📦 Categorías','💬 WhatsApp']);
      } else {
        addDateSep();
        const saludo = R.saludo('hola');
        addMessageTyped(saludo.response, 'bot');
        _pintarBienvenida();
        renderQuickReplies(saludo.quickReplies);
      }
    }
  }
  function closePanel(){
    panel.classList.remove('open');
    _panelOpen = false;
    hideSuggestions();
  }

  function resetChat(){
    bodyEl.innerHTML = '';
    _messages = [];
    _lastProductsShown = [];
    _lastCompare = [];
    _context = { lastProduct: null, lastIntent: null, lastCategory: null, presupuesto: null, conversationStep: 0 };
    clearHistory();
    addDateSep();
    const saludo = R.saludo('hola');
    addMessageTyped(saludo.response, 'bot');
    _pintarBienvenida();
    renderQuickReplies(saludo.quickReplies);
  }

  // ════════════════════════════════════════════════════════════
  //  Capacidades — ampliadas v3
  // ════════════════════════════════════════════════════════════
  const CAPACIDADES = [
    {ic:'🆚', title:'Comparar (solo del mismo tipo)', desc:'Compara cargador con cargador, router con router, batería con batería. Rechaza mezclas sin sentido.', try:'compara el router Kuwfi 4G vs el Tenda AC1200'},
    {ic:'💝', title:'Lista de deseos (favoritos)', desc:'Guarda productos para después. Total acumulado y pedido completo por WhatsApp.', try:'ver mi lista de deseos'},
    {ic:'📖', title:'Preguntas técnicas explicadas', desc:'Pregunta "qué router tiene puerto WAN" y te lo explico + te muestro los que cumplen.', try:'qué router tiene puerto wan'},
    {ic:'☀️', title:'Armar sistema solar completo', desc:'Kit con panel + controlador + batería + inversor. Elige tamaño: básico, mediano o completo.', try:'arma un sistema solar básico para apagones'},
    {ic:'🔒', title:'Kit de seguridad para casa', desc:'Cámaras + cerradura + alarma según tu caso (casa, negocio, exterior).', try:'arma un kit de seguridad para casa'},
    {ic:'⏱️', title:'Calcular autonomía de batería', desc:'Dime qué equipos conectas y te calculo cuántas horas duran con cada batería.', try:'cuánto dura una batería de 100Ah con mi nevera'},
    {ic:'🔌', title:'Compatibilidad inversor ↔ electrodomésticos', desc:'Dime qué equipos conectarás y te digo qué inversor los aguanta, considerando picos de arranque.', try:'este inversor sirve para mi nevera y mi tv'},
    {ic:'🔧', title:'Diagnóstico de averías', desc:'Dime qué hace el aparato — pita, parpadea, se apaga — y te digo qué significa y qué hacer antes de moverlo.', try:'mi inversor pita y tiene la luz roja encendida'},
    {ic:'📄', title:'Propuesta técnica en PDF', desc:'Del sistema que te arme, un documento con componentes, precios y autonomía, listo para imprimir o mandar por correo.', try:'arma un sistema solar mediano'},
    {ic:'💰', title:'Filtrar por presupuesto', desc:'Dime "tengo $100" y te muestro solo opciones dentro de tu presupuesto.', try:'tengo $100, ¿qué cámara me recomiendas?'},
    {ic:'🚚', title:'Envíos: mensajería en La Habana', desc:'Pagas al recibir. Resto del país: coordinar por WhatsApp.', try:'hacen envíos a santiago de cuba'},
    {ic:'💵', title:'Métodos de pago detallados', desc:'Cómo se paga: efectivo USD o MN al recibir. Qué no se acepta: Zelle, EnZona, transferencias.', try:'métodos de pago'},
    {ic:'👕', title:'Selector de talla/medida', desc:'Para ropa y llantas, te pregunta la talla exacta antes de armar el pedido de WhatsApp.', try:'muéstrame ropa disponible'},
    {ic:'📋', title:'Ficha de cualquier producto', desc:'Con ficha técnica, garantía, descripción y accesorios sugeridos automáticamente.', try:'háblame del inversor solar de 3.6kW'},
    {ic:'🎯', title:'Recomendar por necesidad', desc:'Dime para qué lo necesitas y te recomiendo el producto justo (solo disponibles).', try:'necesito algo para vigilar mi casa de noche'},
    {ic:'🔥', title:'Ver ofertas', desc:'Productos con descuento activo y stock, ordenados por ahorro.', try:'qué ofertas tienen'},
    {ic:'💱', title:'Tasa del día (con margen)', desc:'1 USD = 695 MN (675 base + 20 margen). Conversión clara al instante.', try:'cuál es la tasa de hoy?'},
    {ic:'🤖', title:'Comandos rápidos', desc:'Escribe /ayuda para ver todos los comandos: /deseos, /ofertas, /envios, /pago, /tasa, /limpiar.', try:'/ayuda'},
    {ic:'💬', title:'Contactar humanos', desc:'Cuando necesites atención personal, te paso al WhatsApp de la tienda.', try:'dame el whatsapp'},
  ];

  function renderCapacidades(){
    if(!capGrid) return;
    capGrid.innerHTML = '';
    CAPACIDADES.forEach(c => {
      const card = document.createElement('div');
      card.className = 'tm-cap-card';
      card.innerHTML = `
        <div class="ic">${c.ic}</div>
        <h3>${escapeHtml(c.title)}</h3>
        <p>${escapeHtml(c.desc)}</p>
        <span class="try">Probar →</span>
      `;
      card.onclick = () => {
        if(!_panelOpen) openPanel();
        setTimeout(() => sendMessage(c.try), 250);
      };
      capGrid.appendChild(card);
    });
  }

  // ════════════════════════════════════════════════════════════
  //  Eventos
  // ════════════════════════════════════════════════════════════
  bubble.onclick = () => { _panelOpen ? closePanel() : openPanel(); };
  closeBtn.onclick = closePanel;
  resetBtn.onclick = resetChat;
  if(welcomeClose) welcomeClose.onclick = (e) => { e.stopPropagation(); welcome.classList.remove('visible'); };
  sendBtn.onclick = () => sendMessage(inputEl.value);
  inputEl.addEventListener('input', (e) => { showSuggestions(e.target.value); });
  inputEl.addEventListener('keydown', (e) => {
    if(_currentSuggestions.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')){
      e.preventDefault();
      moveSuggestion(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if(_currentSuggestions.length > 0 && e.key === 'Enter' && _activeSuggestionIdx >= 0){
      e.preventDefault();
      $$('.tm-bot-suggestion', suggestionsEl)[_activeSuggestionIdx]?.click();
      return;
    }
    if(e.key === 'Escape'){ hideSuggestions(); return; }
    if(e.key === 'Enter' && !e.shiftKey){
      e.preventDefault();
      sendMessage(inputEl.value);
    }
  });
  document.addEventListener('click', (e) => { if(!panel.contains(e.target)) hideSuggestions(); });
  document.addEventListener('keydown', (e) => { if(e.key === 'Escape' && _panelOpen){ closePanel(); } });

  // El cartel de bienvenida lo dispara js/tm-bot.js: existe desde que
  // carga la página, mucho antes de que este cerebro se descargue.
  renderCapacidades();

  // ── Pedido por WhatsApp con el producto ya escrito ──
  function pedirProductoPorWhatsApp(p){
    const mn = fmtMNde(p);
    const msg = `¡Hola TiendaMax! Quiero pedir: ${p.nombre} — ${fmtP(p)}${_esMN(p) ? '' : ' USD'}${mn ? ' (' + mn + ')' : ''}`;
    window.open('https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
    if(typeof tmTrackWhatsApp === 'function'){ try { tmTrackWhatsApp(p.id); } catch(e){} }
    // Queda como lead en el admin ("N interesados sin atender"), igual que
    // si hubiera pulsado Pedir en el catálogo.
    registrarInteres(p, 'bot');
  }

  _sincronizar();
  _cargarDescripciones();
  _cargarResenas();

  window._tmBot = {
    open: openPanel, close: closePanel, reset: resetChat, send: sendMessage,
    listo: true,
    sincronizar: _sincronizar,
    pedirProductoPorWhatsApp,
    abrirFichaEnTienda,
    agregarAlCarritoTienda,
    get productos(){ return PRODUCTOS; },
    findProducts: (q, n, opts) => findProducts(q, n||4, opts||{}),
    findProduct: (q, opts) => findProduct(q, opts||{}),
    responder,
    buildComparacion,
    buildDetalle,
    detectTechTerms,
    detectProductMentions,
    detectIntent,
    detectPresupuesto,
    findProductsByTechSpec,
    sonComparables,
    calcularAutonomia: R.autonomia,
    armarSistemaSolar: R.sistemaSolar,
    armarSistemaSeguridad: R.sistemaSeguridad,
    armarSistemaInternet: R.sistemaInternet,
    armarSistema: _armarSistema,
    claveFAQ: _claveFAQ,
    TARJETA: _TARJETA,
    ponerEnsenado: _ponerEnsenado,
    ponerSinonimos: _ponerSinonimos,
    // Enganche para la IA (hoy null, sin conectar a nada): ver _preguntarIA.
    preguntarIA: _preguntarIA,
    capacidadBateria: _capacidadBateria,
    diagnosticar: R.diagnostico,
    esAveria,
    detectarCodigo,
    familiaDelTexto: _familiaDelTexto,
    // Familias (aceite, transmisión, anticongelante) sin ningún producto en el catálogo: señal de que
    // el dueño renombró una subcategoría y la expresión de arriba ya no la ve (lo comprueba un test).
    familiasSinProductos: () => _FAMILIAS.filter(f => !PRODUCTOS.some(p => _enFamilia(p, f))).map(f => f.id),
    DIAGNOSTICO,
    cotizacionHTML,
    abrirCotizacion,
    get ultimoSistema(){ return _ULTIMO_SISTEMA; },
    comparacionTecnologica: R.comparacionTecnologica,
    KNOWLEDGE,
    // Se expone para que el test pueda cruzar el dato con lo que sale en la
    // respuesta: escribir la lista de métodos a mano en el texto es cómo se
    // llega a que el bot ofrezca un pago que ya no se acepta.
    METODOS_PAGO,
    // Para que el test pueda cruzar la lista con el catálogo real: una línea
    // de más aquí le dice que no a un cliente por algo que sí tienes.
    NO_VENDEMOS,
    SISTEMAS,
    ACCESORIOS_AUTOMATICOS,
    context: _context,
    get tasa(){ return {base: TASA_BASE_MN, margen: MARGEN_MN, total: TASA_MN}; },
  };

  // La tabla de códigos se pedía dentro de R.diagnostico, así que la PRIMERA
  // avería siempre llegaba antes que el fetch y Max contestaba "no tengo el
  // manual de esa marca" de un código que sí estaba en la tabla. Se pide aquí,
  // al cargar el cerebro (que ya es a demanda, al abrir el chat), para que
  // esté lista mucho antes de que nadie escriba un error.
  _cargarCodigos();

  // Handshake: js/tm-bot.js espera esta señal para soltar el "cargando…"
  // y mostrar el saludo. Se avisa al final, con todo ya definido.
  window._tmBotCerebroListo = true;
  if(typeof window._tmBotAlCargarCerebro === 'function'){
    try { window._tmBotAlCargarCerebro(); } catch(e){}
  }

})();
