/* Max con los productos nuevos de 2026-12-16 y WIFI reactivada.
 *
 * Los 12 nuevos (MPPT PowMr 100/80, M60 ULTRA, Tataliken 4000W, cámara QW8,
 * cerradura de huella, Archer C54/AX1450/BE230, Wavlink AC1200, MikroTik
 * SXTsq 5 Lite, repetidor RE705X) tienen que encontrarse por nombre corto,
 * marca, modelo y errores típicos («microtik», «wablink»), sin confundir
 * hermanos y sin que el glosario robe lo que nombra un producto. Y el tipo a
 * secas («routers») lista los disponibles, no la ficha de un agotado.
 * Si el catálogo ya no trae estos productos, se salta.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const CODIGO = readFileSync(process.env.TM_CEREBRO || join(RAIZ, 'js/src/tm-bot-cerebro.src.js'), 'utf8');
const PRODS = JSON.parse(readFileSync(join(RAIZ, 'productos.json'), 'utf8'));
const buscar = re => PRODS.find(p => re.test(p.nombre || ''));
if (!buscar(/Archer BE230/i) || !buscar(/MikroTik SXTsq 5 Lite/i) || !buscar(/Wavlink AC1200/i)
    || !buscar(/Cámara Solar QW8/i) || !existsSync(join(RAIZ, 'max-sinonimos.json'))) {
    console.log('el catálogo ya no trae los productos nuevos de referencia — se salta');
    process.exit(0);
}
const SINON = JSON.parse(readFileSync(join(RAIZ, 'max-sinonimos.json'), 'utf8'));
const noop = () => {};
const el = () => ({ style:{}, classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
    appendChild:noop, remove:noop, addEventListener:noop, setAttribute:noop, getAttribute:()=>null,
    insertAdjacentHTML:noop, focus:noop, scrollIntoView:noop, dataset:{}, children:[],
    innerHTML:'', textContent:'', getBoundingClientRect:()=>({top:0,left:0,width:0,height:0}),
    querySelector:()=>el(), querySelectorAll:()=>[] });
const fallos = [];
const ok = (c, m) => { if (!c) fallos.push(m); };
function nuevoBot() {
    class FakeDate extends Date { getHours() { return 10; } }
    const win = { location:{origin:'https://tiendamax.org'}, addEventListener:noop, setTimeout, clearTimeout,
                  open:()=>null, matchMedia:()=>({matches:false,addEventListener:noop}) };
    const sb = { window:win, location:win.location,
        document:{createElement:el,querySelector:()=>el(),querySelectorAll:()=>[],addEventListener:noop,body:el(),head:el()},
        localStorage:{getItem:()=>null,setItem:noop,removeItem:noop}, navigator:{userAgent:'node'},
        productos:PRODS, console:{log:noop,warn:noop,error:noop}, setTimeout, clearTimeout,
        requestAnimationFrame:noop, Date:FakeDate, fetch:()=>Promise.reject(new Error('sin red')) };
    sb.globalThis = sb; vm.createContext(sb); vm.runInContext(CODIGO, sb);
    const B = sb.window._tmBot; B.sincronizar(); B.ponerSinonimos(SINON); return B;
}
const limpio = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const una = q => { const B = nuevoBot(); const r = B.responder(q);
    return { texto: limpio(r.response), nombres: (r.products || []).map(p => p.nombre),
             intent: B.context.lastIntent }; };
const primero = (q, re) => { const a = una(q);
    ok(a.nombres.length && re.test(a.nombres[0]), `«${q}» da primero ${re}: ${a.nombres.join(' | ')} → ${a.texto.slice(0, 90)}`); };

// Nombre corto, marca, modelo y errores típicos
primero('microtik', /MikroTik SXTsq 5 Lite/);
primero('tienes mikrotik', /MikroTik SXTsq 5 Lite/);
primero('sxt', /MikroTik SXTsq 5 Lite/);
primero('wablink', /Wavlink AC1200/);
primero('cuanto cuesta el wavlink', /Wavlink AC1200/);
primero('be230', /Archer BE230/);
primero('archer be', /Archer BE230/);
{ const c54 = buscar(/Archer C54/), a = una('archer c54');
  if(c54 && c54.stock > 0){
    ok(/Archer C54/.test(a.nombres[0] || ''), `«archer c54» da el producto disponible primero: ${a.nombres.join(' | ')}`);
  } else if(c54){
    ok(/Archer C54/.test(a.texto) && /agotado/i.test(a.texto)
       && !a.nombres.includes(c54.nombre)
       && a.nombres.every(nombre => PRODS.some(p => p.nombre === nombre && p.stock > 0)),
       `«archer c54» agotado se informa y las tarjetas son alternativas disponibles: ${a.nombres.join(' | ')}`);
  } }
primero('archer ax1450', /Archer AX1450/);
primero('re705x', /RE705X/);
primero('repetidor wifi', /RE705X/);
primero('mppt 100a', /MPPT 100A POWMR/);
primero('regulador powmr 80', /MPPT 80A POWMR/);
primero('m60 ultra', /M60 ULTRA/);
primero('camara solar', /Cámara Solar QW8/);
primero('cerradura de huella', /Cerradura Inteligente/);

// Hermanos: el pedido primero, nunca el hermano como si fuera él
// C50 y A6 están agotados: desde 2026-12-18 su ficha va en el texto y las
// tarjetas son solo alternativas disponibles del mismo tipo; el agotado ya
// no va como tarjeta (antes «da primero» era su tarjeta agotada).
{ const a = una('precio del archer c50');
  ok(/Archer C50/.test(a.texto) && /agotado/i.test(a.texto) && !a.nombres.some(n => /Archer C50/.test(n)),
     `«precio del archer c50» ficha agotada en texto, tarjetas alternativas: ${a.nombres.join(' | ')}`); }
{ const a = una('archer a6 cuanto cuesta');
  ok(/Archer A6/.test(a.texto) && /agotado/i.test(a.texto) && !a.nombres.some(n => /Archer A6/.test(n)),
     `«archer a6 cuanto cuesta» ficha agotada en texto, tarjetas alternativas: ${a.nombres.join(' | ')}`); }

// El glosario no roba lo que nombra un producto; la definición sí explica
{
    const a = una('camara con panel solar');
    ok(a.intent !== 'tecnico' && /QW8/.test(a.nombres[0] || ''), `«camara con panel solar» da la QW8, no el glosario: ${a.intent} ${a.nombres}`);
    const b = una('cerradura con huella digital');
    ok(b.intent !== 'tecnico' && /Cerradura/.test(b.nombres[0] || ''), `«cerradura con huella digital» da la cerradura: ${b.intent} ${b.nombres}`);
    const c = una('que es una camara con panel solar');
    ok(c.intent === 'tecnico', `«que es una camara con panel solar» sí es definición: ${c.intent}`);
}

// El tipo a secas lista disponibles; con apellido manda el apellido
{
    const a = una('routers');
    ok(a.nombres.length >= 3 && !/C50/.test(a.nombres[0]), `«routers» lista disponibles, no el C50 agotado: ${a.nombres.join(' | ')}`);
    const b = una('router wifi 7');
    ok(/BE230/.test(b.nombres[0] || ''), `«router wifi 7» da primero el BE230: ${b.nombres.join(' | ')}`);
    const c = una('router barato');
    ok(c.intent !== 'ofertas' && c.nombres.length && /C54|Wavlink/.test(c.nombres[0]),
       `«router barato» da routers baratos, no ofertas generales: ${c.intent} ${c.nombres.join(' | ')}`);
    const d = una('que tienes de wifi');
    ok(d.nombres.length >= 3, `«que tienes de wifi» lista la categoría activa: ${d.nombres.join(' | ')}`);
}

// Preguntas dobles con producto nuevo: contesta las dos
for (const [q, re] of [['cuanto cuesta el be230 y hacen envio', /BE230/],
                       ['tienes el mikrotik y cuanto cuesta con garantia', /SXTsq/],
                       ['camara qw8 precio y como pago', /QW8/]]) {
    const a = una(q);
    ok(re.test(a.nombres[0] || '') && a.texto.length > 60, `«${q}» contesta producto + segunda pregunta: ${a.nombres} → ${a.texto.slice(0, 110)}`);
}

if (fallos.length) { console.error(`❌ ${fallos.length} comprobación(es) fallida(s):\n - ` + fallos.join('\n - ')); process.exit(1); }
console.log('✅ Max conoce los productos nuevos y la WIFI reactivada.');
