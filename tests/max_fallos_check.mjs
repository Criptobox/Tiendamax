/* Max: fallos de conversación del análisis 2026-12-18.
 *
 * Seguimiento («cuál para una nevera», «cuánto en MN», tarjeta que no
 * llegó, conversión USD→MN), agotado primero habiendo stock, inversor
 * 24V/onda modificada para nevera con advertencia, contaminación por
 * apellido (72V, WiFi 7, ventilador recargable, batería de moto,
 * alarma), cantidad con total/descuento/stock y genéricos seguros.
 * Si el catálogo ya no trae los productos de referencia, se salta;
 * cada bloque además mira el stock de hoy antes de exigir.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const CODIGO = readFileSync(process.env.TM_CEREBRO || join(RAIZ, 'js/src/tm-bot-cerebro.src.js'), 'utf8');
const PRODS = JSON.parse(readFileSync(join(RAIZ, 'productos.json'), 'utf8'));
const buscar = re => PRODS.find(p => re.test(p.nombre || ''));
if (!buscar(/Tataliken 4000W/) || !buscar(/Archer BE230/) || !buscar(/BLUETTI AC180/)
    || !existsSync(join(RAIZ, 'max-sinonimos.json'))) {
    console.log('el catálogo ya no trae los productos de referencia — se salta');
    process.exit(0);
}
const SINON = JSON.parse(readFileSync(join(RAIZ, 'max-sinonimos.json'), 'utf8'));
const noop = () => {};
const el = () => ({ style:{}, classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
    appendChild:noop, remove:noop, addEventListener:noop, setAttribute:noop, getAttribute:()=>null,
    insertAdjacentHTML:noop, focus:noop, scrollIntoView:noop, dataset:{}, children:[],
    innerHTML:'', textContent:'', getBoundingClientRect:()=>({top:0,left:0,width:0,height:0}),
    querySelector:()=>el(), querySelectorAll:()=>[] });
function nuevoBot() {
    class FakeDate extends Date { getHours() { return 10; } }
    const win = { location:{origin:'https://tiendamax.org'}, addEventListener:noop, setTimeout, clearTimeout,
                  open:()=>null, matchMedia:()=>({matches:false,addEventListener:noop}) };
    const store = { tasaMN:'970', margenMN:'0' };
    const sb = { window:win, location:win.location,
        document:{createElement:el,querySelector:()=>el(),querySelectorAll:()=>[],addEventListener:noop,body:el(),head:el()},
        localStorage:{getItem:k=>store[k]??null,setItem:noop,removeItem:noop}, navigator:{userAgent:'node'},
        productos:PRODS, console:{log:noop,warn:noop,error:noop}, setTimeout, clearTimeout,
        requestAnimationFrame:noop, Date:FakeDate, fetch:()=>Promise.reject(new Error('sin red')) };
    sb.globalThis = sb; vm.createContext(sb); vm.runInContext(CODIGO, sb);
    const B = sb.window._tmBot; B.sincronizar(); B.ponerSinonimos(SINON); return B;
}
const limpio = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const fallos = [];
const ok = (c, m) => { if (!c) fallos.push(m); };
// Conversación entera en un bot nuevo; devuelve la última respuesta.
const conv = qs => { const B = nuevoBot(); let r = null;
    for (const q of qs) r = B.responder(q);
    return { texto: limpio(r.response), nombres: (r.products || []).map(p => p.nombre),
             stocks: (r.products || []).map(p => p.stock), intent: B.context.lastIntent }; };
const una = q => conv([q]);

// ── Seguimiento ──────────────────────────────────────────────────────
{ const a = conv(['inversor', 'cuál para una nevera']);
  ok(!/Nevera Horizontal/.test(a.nombres.join(' ')), '«cuál para una nevera» no vende la nevera: ' + a.nombres.join(' | '));
  ok(/banco de 24V/.test(a.texto) && /onda modificada/.test(a.texto),
     '«cuál para una nevera» advierte banco 24V y onda: ' + a.texto.slice(0, 160)); }
{ const a = una('cuál para una nevera');
  ok(!a.nombres.some(n => /Nevera Horizontal/.test(n)) && /apagón/.test(a.texto),
     '«cuál para una nevera» sin hilo aclara, no vende la agotada: ' + a.texto.slice(0, 120)); }
{ const a = conv(['BLUETTI AC180', 'cuánto en MN']);
  ok(/BLUETTI/.test(a.texto) && /548\.050 MN/.test(a.texto),
     '«cuánto en MN» usa el producto anterior: ' + a.texto.slice(0, 120)); }
{ const a = conv(['routers', 'y en MN']);
  ok(a.nombres.length >= 3 && /MN/.test(a.texto) && !/Ejemplo/.test(a.texto),
     '«y en MN» da los precios de la lista, no el ejemplo de la tasa: ' + a.texto.slice(0, 120)); }
{ const a = una('cuánto es 100 dólares en MN');
  ok(/97\.000 MN/.test(a.texto) && !a.nombres.length,
     '«100 dólares en MN» convierte, no busca 100A: ' + a.texto.slice(0, 120)); }
{ const a = una('compré ayer y no me llegó la tarjeta');
  ok(/Tarjeta|tarjeta/.test(a.texto) && /Vedado/.test(a.texto) && !/Compresor/.test(a.texto + a.nombres.join(' ')),
     '«no me llegó la tarjeta» no da un compresor: ' + a.texto.slice(0, 140)); }
{ const a = una('cuando caduca la tarjeta');
  ok(/90 días/.test(a.texto), '«cuando caduca la tarjeta» dice 90 días: ' + a.texto.slice(0, 100)); }

// ── Agotado primero habiendo stock ───────────────────────────────────
for (const q of ['batería para apagón', 'cámara de seguridad', 'router gigabit']) {
  const a = una(q);
  ok(a.nombres.length && a.stocks[0] > 0, `«${q}» encabeza con disponible: ` + a.nombres.join(' | '));
}
{ const a = una('router gigabit');
  ok(!a.nombres.some(n => /C54|Wavlink/.test(n)), '«router gigabit» solo gigabit: ' + a.nombres.join(' | ')); }
{ const a = una('inversor onda pura');
  const inv = buscar(/Tataliken 3500W/);
  if (inv && inv.stock === 0)
    ok(/no tengo ninguno disponible/.test(a.texto) && /no es onda pura/.test(a.texto),
       '«inversor onda pura» dice que no hay y marca el modificado: ' + a.texto.slice(0, 160)); }
// Nombrado por modelo agotado: su ficha se lee, pero las tarjetas son
// solo las alternativas disponibles (el agotado no es una alternativa).
{ const hap = buscar(/hAP ac3/); if (hap && hap.stock === 0) {
  const a = una('hap ac3');
  ok(/hAP ac3/.test(a.texto) && a.nombres.length && a.stocks.every(x => x > 0)
     && !a.nombres.some(n => /hAP ac3/.test(n)),
     '«hap ac3» agotado: alternativas disponibles, él no: ' + a.nombres.join(' | ')); } }

// ── Alternativas del mismo tipo real (bug TV→calentador, 2026-12-18) ──
// ELECTRODOMÉSTICOS mezcla TV, batidora, nevera y calentador: compartir
// subcategoría y banda de precio no los hace sustitutos.
for (const [q, re] of [['smart tv milexus 43', /Smart TV Milexus/],
                       ['batidora milexus', /Batidora Milexus/],
                       ['nevera milexus', /Nevera Horizontal/],
                       ['lavadora milexus', /Lavadora Milexus/]]) {
  const p = buscar(re);
  if (p && p.stock === 0) {
    const a = una(q);
    ok(!a.nombres.some(n => /Calentador|Ventilador/.test(n)),
       `«${q}» sin calentador/ventilador de relleno: ` + a.nombres.join(' | '));
    ok(a.stocks.every(x => x > 0) || (a.nombres.length === 1 && re.test(a.nombres[0])),
       `«${q}» tarjetas disponibles o solo la suya: ` + a.nombres.join(' | '));
    if (a.nombres.length === 1)
      ok(/No tengo otro parecido disponible/.test(a.texto),
         `«${q}» dice que no hay parecido: ` + a.texto.slice(-160));
  }
}
// Con alternativa de verdad: disponibles, del mismo tipo, sin el agotado.
{ const p = buscar(/BLUETTI AC 180P/); if (p && p.stock === 0) {
  const a = una('bluetti ac 180p');
  ok(a.nombres.length && a.stocks.every(x => x > 0)
     && a.nombres.every(n => /BLUETTI|Generador/.test(n)),
     'BLUETTI agotada → generador disponible, no batería de carro: ' + a.nombres.join(' | ')); } }
// Almacén (#316, ya en main) sigue vivo tras juntar este paquete.
{ const p = buscar(/BLUETTI AC180/);
  if (p && p.stock > 0 && p.almacenId) {
    const a = una('bluetti ac180');
    ok(/Vedado|Piezas de Moto/.test(a.texto),
       'la ficha sigue diciendo el almacén: ' + a.texto.slice(0, 160)); } }

// ── Inversor para nevera: advertencia siempre ────────────────────────
for (const q of ['quiero un inversor para nevera', 'inversor para nevera', 'este inversor sirve para mi nevera']) {
  const a = una(q);
  ok(/banco de 24V/.test(a.texto) && /onda modificada/.test(a.texto),
     `«${q}» advierte banco+onda: ` + a.texto.slice(0, 160));
}
{ const a = una('sistema solar completo');
  ok(!/1500-3000|aire acondicionado incluido/.test(a.texto) && /Desde \$|Sin total cerrado/.test(a.texto),
     '«sistema solar completo» sin rango inventado ni aire asumido: ' + a.texto.slice(0, 180)); }
{ const a = una('cuánto dura la BLUETTI con una nevera');
  ok(/1152|1\.152|1,152/.test(a.texto) && /0,8/.test(a.texto) && !/8\.0 horas/.test(a.texto),
     'autonomía BLUETTI con sus Wh y pérdidas: ' + a.texto.slice(0, 180)); }

// ── Contaminación ────────────────────────────────────────────────────
{ const a = una('cargador 72V');
  ok(a.nombres.length && a.nombres.every(n => /72V/.test(n)),
     '«cargador 72V» solo 72V: ' + a.nombres.join(' | ')); }
{ const a = una('router wifi 7');
  ok(a.nombres.length === 1 && /BE230/.test(a.nombres[0]),
     '«router wifi 7» solo el WiFi 7: ' + a.nombres.join(' | ')); }
{ const a = una('ventilador recargable');
  ok(/no tengo/.test(a.texto) && /no recargable/.test(a.texto),
     '«ventilador recargable» dice que no hay y marca los AC: ' + a.texto.slice(0, 140)); }
{ const a = una('batería de moto eléctrica');
  ok(/no vendo/.test(a.texto) && !a.nombres.some(n => /YOAZAKI/.test(n)),
     '«batería de moto eléctrica» no vende la moto: ' + a.nombres.join(' | ')); }
{ const a = una('alarma');
  ok(a.nombres.some(n=>/Alarma/.test(n)),'«alarma» ofrece alarma moto: '+a.texto.slice(0,140)); }
// «disco» tiene dos formas en moto: candado para disco y freno de disco.
// Las dos tienen que salir, no solo una.
{ const a = una('disco');
  ok(a.nombres.some(n=>/Candado para Disco/.test(n)) && a.nombres.some(n=>/Freno.*disco/i.test(n)),
     '«disco» ofrece candado y freno: ' + a.nombres.join(' | ')); }
{ const a = una('gomas de moto');
  ok(/no vendo/.test(a.texto), '«gomas de moto» dice que no hay: ' + a.texto.slice(0, 100)); }

// ── Cantidad: total, descuento, stock ────────────────────────────────
{ const a = una('quiero 5 routers en total');
  ok(/5 ×/.test(a.texto) && a.nombres.length,
     '«quiero 5 routers en total» calcula el importe por modelo: ' + a.texto.slice(0, 200));
  // En este catálogo los tres routers disponibles tienen 5 o más unidades;
  // solo corresponde avisar de falta si el stock del modelo queda por debajo.
  const falta = a.stocks.some(stock => stock < 5);
  ok(falta ? /no alcanza para 5/.test(a.texto)
           : a.stocks.every(stock => stock >= 5) && /en stock/.test(a.texto)
             && !/no alcanza para 5/.test(a.texto),
     '«quiero 5 routers en total» refleja el stock real: ' + a.texto.slice(0, 200)); }
{ const a = una('si compro 10, ¿descuento?');
  ok(/depende del producto/.test(a.texto) && !/Ofertas y rebajas/.test(a.texto),
     '«si compro 10, ¿descuento?» no lista ofertas: ' + a.texto.slice(0, 140)); }
{ const mc4 = buscar(/MC4/); if (mc4 && mc4.stock >= 10) {
  const a = una('quiero 10 conectores MC4');
  ok(/1\.75|1,75/.test(a.texto) && /17\.50|17,50/.test(a.texto),
     '«10 MC4» usa el precio por cantidad publicado: ' + a.texto.slice(0, 160)); } }
{ const a = conv(['quiero 5 routers', 'cuánto sería en total']);
  ok(/5 ×/.test(a.texto), '«cuánto sería en total» recuerda la cantidad: ' + a.texto.slice(0, 140)); }

// ── Genéricos seguros ────────────────────────────────────────────────
{ const a = una('qué tienes');
  ok(a.intent === 'categorias' && /disponibles/.test(a.texto),
     '«qué tienes» da el índice: ' + a.texto.slice(0, 100)); }
{ const a = una('asere tienes paneles');
  ok(/Panel Solar/.test(a.nombres[0] || ''), '«asere tienes paneles» da el panel primero: ' + a.nombres.join(' | ')); }
{ const a = una('aceite de moto');
  ok(/2T o 4T/.test(a.texto), '«aceite de moto» pregunta 2T/4T: ' + a.texto.slice(0, 160)); }
{ const a = una('manol 10w40');
  ok(/Mannol/.test(a.nombres[0] || ''), '«manol 10w40» Mannol primero: ' + a.nombres.join(' | ')); }

// ── Moto y cargadores nuevos (2026-12-21) ────────────────────────────
// Sinónimos: cómo llama la gente a las piezas nuevas.
{ const a = una('cargador motorina');
  ok(a.nombres.some(n => /Cargador/.test(n)) && !a.nombres.some(n => /Engine Flush/.test(n)),
     '«cargador motorina» da cargadores, no limpiador: ' + a.nombres.join(' | ')); }
{ const a = una('retrovisores');
  ok(a.nombres.some(n => /Espejos Alerón/.test(n)),
     '«retrovisores» da espejos alerón: ' + a.nombres.join(' | ')); }
{ const a = una('soporte celular moto');
  ok(a.nombres.some(n => /Portacelular/.test(n)),
     '«soporte celular moto» da portacelular: ' + a.nombres.join(' | ')); }
{ const a = una('pinza de freno delantero');
  ok(a.nombres.some(n => /Freno Delantero/.test(n)),
     '«pinza de freno delantero» da el freno: ' + a.nombres.join(' | ')); }
{ const a = una('manubrio robotico');
  ok(a.nombres.some(n => /Timón Robótico/.test(n)),
     '«manubrio robotico» da timón: ' + a.nombres.join(' | ')); }
// Precio por cantidad con el producto nombrado en una palabra.
{ const esp = buscar(/Espiga de Timón/); if (esp && esp.stock >= 5) {
  const a = una('quiero 5 espigas');
  ok(/Espiga/.test(a.texto) && /5 ×/.test(a.texto) && /200/.test(a.texto),
     '«quiero 5 espigas» total con tramo: ' + a.texto.slice(0, 200)); } }
{ const a = una('cuanto salen 10 manillas');
  ok(/Manillas Regulables/.test(a.texto) && /10 ×/.test(a.texto),
     '«10 manillas» total roboticas: ' + a.texto.slice(0, 200)); }
{ const a = una('10 cargadores 72v 3a');
  ok(/72V 3A/.test(a.texto) && /300/.test(a.texto),
     '«10 cargadores 72v 3a» total 300: ' + a.texto.slice(0, 200)); }
{ const a = una('descuento por cantidad timon');
  ok(/Timón Robótico/.test(a.texto) && /desde 10 u/.test(a.texto),
     '«descuento por cantidad timon» tramos del timón: ' + a.texto.slice(0, 200)); }
{ const a = una('precio mayorista manillas');
  ok(/Manillas Regulables/.test(a.texto) && /desde 10 u/.test(a.texto),
     '«precio mayorista manillas» tramos reales: ' + a.texto.slice(0, 200)); }
// Alternativas del mismo tipo.
{ const a = una('alternativas espejos');
  ok(a.nombres.length >= 2 && a.nombres.every(n => /Espejos/.test(n)),
     '«alternativas espejos» solo espejos: ' + a.nombres.join(' | ')); }


if (fallos.length) { console.error('FALLOS:\n- ' + fallos.join('\n- ')); process.exit(1); }
console.log('max fallos 2026-12-18: ok');
