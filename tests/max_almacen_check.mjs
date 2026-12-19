/* Yan 2026-12-19: la tienda NO dice dónde está cada producto; eso se
 * coordina con el cliente por WhatsApp, como el envío. */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const CODIGO = readFileSync(process.env.TM_CEREBRO || join(RAIZ, 'js/src/tm-bot-cerebro.src.js'), 'utf8');
const PRODS = JSON.parse(readFileSync(join(RAIZ, 'productos.json'), 'utf8'));
const SINON = existsSync(join(RAIZ, 'max-sinonimos.json'))
  ? JSON.parse(readFileSync(join(RAIZ, 'max-sinonimos.json'), 'utf8')) : {};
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
  const B = sb.window._tmBot; B.sincronizar(); if (B.ponerSinonimos) B.ponerSinonimos(SINON); return B;
}
const limpio = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const una = q => { const r = nuevoBot().responder(q); return limpio(r.response); };

const vedado = una('cuánto cuesta el BLUETTI AC180');
ok(!/🏬|Vedado|Piezas de Moto/.test(vedado), 'BLUETTI no dice almacén: ' + vedado.slice(0, 200));
const moto = una('precio del juego de manillas hidráulicas de freno y embrague azul');
ok(!/🏬|Vedado|Piezas de Moto/.test(moto), 'Manillas no dice almacén: ' + moto.slice(0, 200));
const sin = una('cuánto cuesta el timbre inteligente');
ok(!/🏬/.test(sin), 'timbre no dice almacén: ' + sin.slice(0, 200));
const recogida = una('puedo pasar a recogerlo');
ok(/WhatsApp/.test(recogida) && !/Vedado|Piezas de Moto|🏬/.test(recogida),
   'recogida se coordina por WhatsApp sin nombrar almacén: ' + recogida.slice(0, 200));
const envio = una('cuánto cuesta el envío a Playa');
ok(/WhatsApp/.test(envio), 'envío manda a WhatsApp: ' + envio.slice(0, 200));
const envio2 = una('hacen mensajería');
ok(/WhatsApp/.test(envio2), 'mensajería manda a WhatsApp: ' + envio2.slice(0, 200));
/* Ninguno disponible del mismo tipo: ofrece «Avísame» y NO pega la tarjeta
 * ajena (2026-12-18: al TV agotado le salía un
 * calentador como alternativa; el agotado ya no va como tarjeta). */
{ const r = nuevoBot().responder('cuánto cuesta el Smart TV Milexus 43');
  const t = limpio(r.response), nombres = (r.products || []).map(x => x.nombre);
  ok(/agotado/i.test(t) && /Avísame/i.test(t + ' ' + (r.quickReplies || []).join(' ')),
     'TV agotado sin parecido ofrece aviso: ' + t.slice(0, 200));
  ok(!nombres.some(n => /Calentador/i.test(n)) && nombres.length <= 1,
     'ninguna tarjeta ajena; como mucho la suya para el Avísame: ' + nombres.join(' | ')); }
if (fallos.length) { console.error(fallos.join('\n')); process.exit(1); }
console.log('max_almacen OK');
