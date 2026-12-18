/* Max dice el almacén de cada producto (Yan 2026-12-18) y el envío
 * se coordina por WhatsApp, sin precio inventado. */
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
ok(/Vedado/.test(vedado), 'BLUETTI dice Vedado: ' + vedado.slice(0, 200));
const moto = una('precio del juego de manillas hidráulicas de freno y embrague azul');
ok(/Piezas de Moto/.test(moto), 'Manillas dice Piezas de Moto: ' + moto.slice(0, 200));
const sin = una('cuánto cuesta el timbre inteligente');
ok(!/🏬/.test(sin), 'sin almacén asignado no inventa: ' + sin.slice(0, 200));
const envio = una('cuánto cuesta el envío a Playa');
ok(/WhatsApp/.test(envio), 'envío manda a WhatsApp: ' + envio.slice(0, 200));
const envio2 = una('hacen mensajería');
ok(/WhatsApp/.test(envio2), 'mensajería manda a WhatsApp: ' + envio2.slice(0, 200));
if (fallos.length) { console.error(fallos.join('\n')); process.exit(1); }
console.log('max_almacen OK');
