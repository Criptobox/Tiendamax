/* Inicio: mensual (ventas + comisión) y por cobrar por almacén Vedado/Piezas.
   Piezas = almacén esMoto; sin almacén = Vedado. Venta mixta se reparte por línea
   y Vedado + Piezas debe coincidir con ventaTotales()/gananciasDe().
   Uso: node tests/inicio_almacen_check.mjs */
import { chromium } from 'playwright';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 900 } });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.route('**/*', r => { const u = r.request().url();
  if (u.startsWith('file://')) return r.continue();
  if (/firebase|googleapis|gstatic/.test(u)) return r.abort(); return r.continue(); });
const hoy = new Date(); const f = hoy.toISOString().slice(0, 10);
const ventas = [
  { id: 'v1', fecha: f, cliente: 'Mixta', total: 40, productos: [
    { producto: 'Aceite Vedado', cantidad: 2, precio: 10, comision: 2, comisionMoneda: 'USD', moneda: 'USD' },
    { producto: 'Pieza Moto', cantidad: 1, precio: 20, comision: 3, comisionMoneda: 'USD', moneda: 'USD' } ] },
  { id: 'v2', fecha: f, cliente: 'Sin almacén', total: 500, descTarjetaMN: 10, productos: [
    { producto: 'Suelto', cantidad: 1, precio: 500, comision: 100, comisionMoneda: 'MN', moneda: 'MN' } ] } ];
await p.addInitScript(v => { localStorage.setItem('tm_ventas', JSON.stringify(v)); localStorage.setItem('tm_comis_cobradas', '[]'); }, ventas);
await p.goto('file://' + join(root, 'admin.html'));
await p.waitForTimeout(1500);
const r = await p.evaluate(vs => {
  ALMACENES = { alm_vedado: { nombre: 'Vedado' }, alm_piezas: { nombre: 'Piezas', esMoto: true } }; // forma real: objeto por id, no arreglo
  PRODUCTOS.length = 0;
  PRODUCTOS.push(
    { id: 'p1', nombre: 'Aceite Vedado', almacenId: 'alm_vedado', comision: 2 },
    { id: 'p2', nombre: 'Pieza Moto', almacenId: 'alm_piezas', comision: 3 },
    { id: 'p3', nombre: 'Suelto', comision: 100 });
  const a = resumenPorAlmacen(vs);
  const g = gananciasDe(vs);
  const t = vs.reduce((s, v) => { const x = ventaTotales(v); s.usd += x.usd; s.mn += x.mn; return s; }, { usd: 0, mn: 0 });
  renderInicio();
  return { a, g, t,
    vedado: document.querySelector('#hi-vedado')?.textContent || '',
    piezas: document.querySelector('#hi-piezas')?.textContent || '' };
}, ventas);
console.log('resumen:', JSON.stringify(r));
const eq = (x, y, m) => { if (Math.abs(x - y) > 0.001) throw new Error(m + ': ' + x + ' != ' + y); };
eq(r.a.vedado.usd, 20, 'Vedado ventas USD'); eq(r.a.piezas.usd, 20, 'Piezas ventas USD');
eq(r.a.vedado.mn, 500, 'Vedado ventas MN'); eq(r.a.vedado.ventas, 2, 'Vedado nº ventas');
eq(r.a.piezas.ventas, 1, 'Piezas nº ventas');
eq(r.a.vedado.comisionUsd, 4, 'Vedado comisión USD'); eq(r.a.piezas.comisionUsd, 3, 'Piezas comisión USD');
eq(r.a.vedado.comisionMn, 90, 'Vedado comisión MN con descTarjetaMN');
eq(r.a.vedado.usd + r.a.piezas.usd, r.t.usd, 'suma ventas USD');
eq(r.a.vedado.comisionUsd + r.a.piezas.comisionUsd, r.g.usd, 'suma comisión USD');
eq(r.a.vedado.comisionMn + r.a.piezas.comisionMn, r.g.mn, 'suma comisión MN');
if (!/por cobrar/.test(r.vedado) || !/por cobrar/.test(r.piezas)) throw new Error('Inicio no pinta Vedado/Piezas: ' + r.vedado + ' | ' + r.piezas);
if (errs.length) throw new Error('errores JS: ' + errs.join(' | '));
console.log('OK inicio por almacén Vedado/Piezas');
await b.close();
