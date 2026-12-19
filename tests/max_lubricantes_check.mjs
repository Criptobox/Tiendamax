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
if (!buscar(/Dexron VI 8207/i) || !buscar(/Optimus 80W-90/i) || !buscar(/Archer AX1450/i)
    || !existsSync(join(RAIZ, 'max-sinonimos.json'))) {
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
             stocks: (r.products || []).map(p => p.stock),
             quick: (r.quickReplies || []).join(' '), intent: B.context.lastIntent }; };
const primero = (q, re) => { const a = una(q);
    ok(a.nombres.length && re.test(a.nombres[0]), `«${q}» da primero ${re}: ${a.nombres.join(' | ')} → ${a.texto.slice(0, 90)}`); };


// Códigos de los 20 lubricantes nuevos
primero('8207', /Dexron VI 8207/);
primero('9957', /Injector Cleaner 9957/);
primero('9423', /Oil Leak-Stop 9423/);
primero('8029', /LC2 Ester 8029/);
primero('8028', /8028 EP2/);
primero('pastillas de freno', /Brake Pads/);
primero('limpia inyectores', /Injector Cleaner 9957/);
primero('tapa fugas', /Oil Leak-Stop 9423/);
primero('fanfaro 15w40', /Fanfaro 15W-40/);
primero('optimus 80w90', /Optimus 80W-90/);
primero('royal 10w40', /ROYAL Super 10W-40/);
primero('tmp 20w50', /TMP 20W-50/);
primero('dexron vi', /Dexron VI 8207/);
// Errores típicos
primero('dextron vi', /Dexron VI 8207/);
{ const a = una('manol'); ok(/Mannol|Aceite de motor/.test(a.texto), '«manol» entiende Mannol: ' + a.texto.slice(0,90)); }
// Viscosidad de transmisión a secas: lista los 80W-90, no dice que no hay
{ const a = una('80w90'); ok(a.nombres.length && /80W-90/.test(a.nombres[0]) && !/no lo tengo/.test(a.texto),
    '«80w90» lista transmisión: ' + a.nombres.join(' | ') + ' → ' + a.texto.slice(0,90)); }
{ const a = una('aceite 80w90'); ok(a.nombres.length && /80W-90/.test(a.nombres[0]),
    '«aceite 80w90» lista transmisión: ' + a.nombres.join(' | ')); }
// Genéricos: disponibles primero, sin agotados encabezando
for (const q of ['aceite','lubricante','que aceites tienes']) {
  const a = una(q); const p0 = PRODS.find(p => p.nombre === a.nombres[0]);
  ok(p0 && p0.stock > 0, `«${q}» encabeza con disponible: ${a.nombres.join(' | ')}`);
}
// Precios en vivo citados en la ficha
for (const [q, precio] of [['ax1450','$90'],['wavlink','$80'],['8028','$8']]) {
  const a = una(q); ok(a.texto.includes(precio), `«${q}» cita ${precio}: ${a.texto.slice(0,120)}`);
}
// Agotado (Motor Force, stock 0 hoy): ficha agotada en el texto y tarjetas
// solo de alternativas disponibles del mismo tipo (2026-12-18: el agotado ya
// no va como tarjeta de alternativa). Hoy no hay otro limpiador interno
// disponible: lo dice, ofrece «Avísame» y la única tarjeta es la suya.
{ const mf = buscar(/Motor Force/); if (mf && mf.stock === 0) {
  const a = una('engine flush');
  ok(/Motor Force/.test(a.texto) && /agotado/i.test(a.texto),
    '«engine flush» da su ficha agotada en el texto: ' + a.texto.slice(0, 140));
  const soloSuya = a.nombres.length === 1 && /Motor Force/.test(a.nombres[0]);
  ok(soloSuya
       ? /No tengo otro parecido disponible/.test(a.texto) && /Avísame/.test(a.texto + ' ' + a.quick)
       : a.nombres.length > 0 && a.stocks.every(x => x > 0)
         && !a.nombres.some(n => /Motor Force/.test(n))
         && a.nombres.every(n => /Flush|Limpiador Interno/i.test(n)),
    '«engine flush» tarjetas solo alternativas disponibles del mismo tipo, o solo la suya con aviso: '
      + a.nombres.join(' | ')); } }

primero('aceite para moto 20w50', /ROYAL Super 20W-50/);
primero('limpiador de gomas', /Tire Cleaner 9673/);
{ const a = una('aceite de moto'); ok(a.nombres.some(n => /ROYAL Super/.test(n)) && !a.nombres.some(n => /Optimus/.test(n)),
    '«aceite de moto» solo moto: ' + a.nombres.join(' | ')); }
{ const a = una('aceite 4t'); ok(a.nombres.some(n => /ROYAL Super/.test(n)),
    '«aceite 4t» incluye ROYAL 4T: ' + a.nombres.join(' | ')); }

if (fallos.length) { console.error('FALLOS:\n- ' + fallos.join('\n- ')); process.exit(1); }
console.log('max lubricantes 2026-12-18: ok');
