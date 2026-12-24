/* Inicio, para un GESTOR — admin.html
 *
 * Quien usa este panel no es el dueño de los productos: cobra una comisión por
 * lo que vende. De ahí las tres cosas que se comprueban aquí, todas invisibles
 * si se rompen:
 *
 *  · La tarjeta grande enseña SU ganancia, no el valor del inventario. Ese
 *    número es de otro y no depende de él.
 *  · USD y MN nunca comparten cifra. Sumarlos da un número que no existe —la
 *    tasa cambia cada semana— y ya pasó una vez en la lista de comisiones,
 *    donde 300 MN se leían como $300.
 *  · Los bloques sin datos se pliegan a una línea. El gráfico de 7 días salía
 *    plano en cero casi siempre y se comía 160 px para no decir nada.
 *
 * Se corre solo (`node tests/inicio_check.mjs`) y desde unittest
 * (tests/test_agenda_inicio.py). Sale con código 1 si algo falla.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, normalize } from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const requerir = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = requerir('/opt/node22/lib/node_modules/playwright/index.js')); }
catch (e) { try { ({ chromium } = requerir('playwright')); }
catch (e2) { console.log('playwright no disponible — se salta'); process.exit(0); } }

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css',
               '.json':'application/json', '.webp':'image/webp', '.png':'image/png', '.ico':'image/x-icon' };
const servidor = createServer(async (q, r) => {
    const ruta = normalize(join(RAIZ, decodeURIComponent(q.url.split('?')[0])));
    try { const b = await readFile(ruta); r.writeHead(200, {'Content-Type': MIME[extname(ruta)] || 'application/octet-stream'}); r.end(b); }
    catch (e) { r.writeHead(404); r.end(); }
}).listen(0);
const PUERTO = servidor.address().port;

const fallos = [];
const ok = (cond, msg) => { if (!cond) fallos.push(msg); };

// Ventas de muestra: dos monedas, dos meses. Con comisión por línea y por
// cantidad, que es como las guarda el panel de verdad.
const VENTAS = (() => {
    const hoy = new Date(), a = hoy.getFullYear(), m = hoy.getMonth();
    const t = (mes, dia) => new Date(a, mes, dia, 12).getTime();
    return [
        { id:t(m,1),   total:320, productos:[{producto:'⚡ Inversor de Corriente Onda Senoidal Pura UNIZUKI 3000W con Cargador', cantidad:1, precio:320, comision:38, comisionMoneda:'USD'}] },
        { id:t(m,2),   total:0, totalMN:9000, productos:[{producto:'Bombillo', cantidad:6, precio:1500, moneda:'MN', comision:300, comisionMoneda:'MN'}] },
        { id:t(m-1,5), total:180, productos:[{producto:'Router', cantidad:1, precio:180, comision:22, comisionMoneda:'USD'}] },
    ];
})();

const navegador = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const ctx = await navegador.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
for (const h of ['googleapis.com','gstatic.com','firebaseio.com','google-analytics.com','raw.githubusercontent.com','tiendamax.org'])
    await ctx.route(u => u.hostname.includes(h), r => r.abort());
await ctx.addInitScript(v => localStorage.setItem('registroVentas', JSON.stringify(v)), VENTAS);
const pagina = await ctx.newPage();
const erroresJs = [];
pagina.on('pageerror', e => erroresJs.push(String(e).slice(0, 180)));
await pagina.goto(`http://localhost:${PUERTO}/admin.html`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await pagina.waitForTimeout(3000);
await pagina.evaluate(() => {
    document.getElementById('adminPanel')?.classList.remove('hidden');
    document.querySelectorAll('#loginModal,.tm2-login').forEach(e => e.style.display = 'none');
    if (typeof go === 'function') go('inicio');
});
await pagina.waitForTimeout(1500);

const v = await pagina.evaluate(() => ({
    usd: document.getElementById('hi-gan-usd')?.textContent || '',
    mn:  document.getElementById('hi-gan-mn')?.textContent || '',
    total: document.getElementById('hi-total')?.textContent || '',
    difUsd: document.getElementById('hi-dif-usd')?.textContent || '',
    etiqueta: document.getElementById('inicio-hero')?.innerText || '',
    kpis: [...document.querySelectorAll('#inicio-kpis .kpi .lbl')].map(x => x.textContent),
    graficos: document.querySelectorAll('#inicio-graf .bar-chart').length,
    grafTxt: document.getElementById('inicio-graf')?.innerText || '',
    masDeja: document.getElementById('inicio-top')?.innerText || '',
}));

// 1) La tarjeta grande es la ganancia del gestor, no el inventario.
ok(/ganancia/i.test(v.etiqueta),
   `la tarjeta grande dejó de hablar de la ganancia: ${JSON.stringify(v.etiqueta.slice(0,90))}`);
ok(!/inventario/i.test(v.etiqueta),
   'la tarjeta grande volvió al valor del inventario, que no es dinero del gestor.');

// 2) Lo GRANDE es el mes, no el acumulado: el total no se mueve con lo que
//    hagas hoy. Del mes hay 38 USD y 1800 MN; el acumulado (60 USD) va al pie.
ok(v.usd.includes('38') && !/MN/.test(v.usd),
   `la cifra grande en USD no es la del mes o se le coló MN: ${JSON.stringify(v.usd)}`);
ok(v.mn.includes('1,800') && /MN/.test(v.mn),
   `la ganancia en MN no cuadra o no dice de qué moneda es: ${JSON.stringify(v.mn)}`);
ok(v.total.includes('60') && v.total.includes('1,800'),
   `el acumulado del pie no cuadra: ${JSON.stringify(v.total)}`);

// 3) La comparación con el mes pasado va por moneda y en su propia moneda:
//    22 USD el mes pasado contra 38 este = +16. Un porcentaje mezclado
//    escondería el caso real de subir en dólares y bajar en pesos.
ok(/↗/.test(v.difUsd) && v.difUsd.includes('16'),
   `la diferencia con el mes pasado no cuadra: ${JSON.stringify(v.difUsd)}`);
ok(!/MN/.test(v.difUsd),
   `la diferencia en USD se escribió con pesos: ${JSON.stringify(v.difUsd)}`);

// 4) Nada de stock como alerta: reponer no depende del gestor.
const stockEnKpis = v.kpis.filter(l => /agotad|stock bajo/i.test(l));
ok(stockEnKpis.length === 0,
   `volvió una tarjeta de almacén a Inicio: ${JSON.stringify(stockEnKpis)}`);

// 5) El gráfico separa las monedas en dos, cada una con su escala.
ok(v.graficos === 2, `deberían ser dos gráficos (USD y MN) y hay ${v.graficos}`);
ok(/EN USD/.test(v.grafTxt) && /EN MN/.test(v.grafTxt),
   'los gráficos no dicen de qué moneda es cada uno.');

// 6) Y "lo que más te deja" es comisión, no unidades vendidas.
ok(/\$/.test(v.masDeja), `"lo que más te deja" no enseña dinero: ${JSON.stringify(v.masDeja.slice(0,80))}`);

// 7) El anillo dice la misma proporción que los números de su tarjeta. Un
//    anillo al 55% junto a "73 de 132" está bien; si alguien cambia uno y no
//    el otro, el dibujo miente y nada falla. (La circunferencia de r=16 es
//    100.5: el stroke-dasharray sale de ahí y los dos van juntos.)
const anillo = await pagina.evaluate(() => {
    const t = [...document.querySelectorAll('#inicio-kpis .kpi')].find(k => /a la venta/i.test(k.textContent));
    if(!t) return null;
    const svg = t.querySelector('svg.art');
    return { rotulo: t.querySelector('.val')?.textContent, sub: t.querySelector('.sub')?.textContent,
             texto: svg?.querySelector('text')?.textContent,
             dash: svg?.querySelectorAll('circle')[1]?.getAttribute('stroke-dasharray') };
});
ok(anillo && anillo.texto, 'la tarjeta "A la venta" perdió su anillo.');
if (anillo && anillo.texto) {
    const con = Number(String(anillo.rotulo).replace(/\D/g,''));
    const total = Number((String(anillo.sub).match(/(\d+)/)||[])[1]);
    const esperado = Math.round(con/total*100);
    ok(String(anillo.texto) === esperado+'%',
       `el anillo dice ${anillo.texto} pero la tarjeta dice ${con} de ${total} (${esperado}%).`);
    const arco = parseFloat(String(anillo.dash).split(' ')[0]);
    ok(Math.abs(arco - esperado/100*100.5) < 0.6,
       `el arco dibujado (${arco}) no corresponde al ${anillo.texto} que escribe dentro.`);
}

// 8) Un nombre largo se RECORTA; no estira la fila más que la pantalla.
//    `1fr` en grid significa minmax(AUTO,1fr) y el mínimo "auto" es el ancho
//    del contenido: con nowrap dentro, la columna crecía hasta 383 px en un
//    teléfono de 360 y el text-overflow no llegaba a activarse nunca, porque
//    no había nada que recortar. Se ve como filas que se salen de la tarjeta.
const anchos = await pagina.evaluate(() => {
    const pantalla = document.documentElement.clientWidth;
    const medir = sel => [...document.querySelectorAll(sel)].map(e => Math.round(e.getBoundingClientRect().width));
    return { pantalla,
             nombres: medir('#inicio-top b'),
             filas: medir('#inicio-top > div, #inicio-actividad > div'),
             scroll: document.documentElement.scrollWidth };
});
const anchas = anchos.nombres.concat(anchos.filas).filter(w => w > anchos.pantalla);
ok(anchas.length === 0,
   `hay filas más anchas que la pantalla (${anchos.pantalla}px): ${JSON.stringify(anchas)} — la columna se estira en vez de recortar el nombre.`);
ok(anchos.scroll <= anchos.pantalla + 1,
   `la página se desplaza en horizontal (${anchos.scroll} > ${anchos.pantalla}).`);

// 9) Sin ninguna comisión, el bloque del gráfico se pliega a una línea en vez
//    de dejar 160 px de barras en cero.
//    Se comprueba como pasa de verdad —una pestaña sin ninguna venta— y no
//    llamando a la función por dentro: lo que importa es lo que ve quien abre
//    el panel recién instalado.
const ctxVacio = await navegador.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
for (const h of ['googleapis.com','gstatic.com','firebaseio.com','google-analytics.com','raw.githubusercontent.com','tiendamax.org'])
    await ctxVacio.route(u => u.hostname.includes(h), r => r.abort());
await ctxVacio.addInitScript(() => localStorage.setItem('registroVentas', '[]'));
const pv = await ctxVacio.newPage();
await pv.goto(`http://localhost:${PUERTO}/admin.html`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await pv.waitForTimeout(3000);
await pv.evaluate(() => {
    document.getElementById('adminPanel')?.classList.remove('hidden');
    document.querySelectorAll('#loginModal,.tm2-login').forEach(e => e.style.display = 'none');
    if (typeof go === 'function') go('inicio');
});
await pv.waitForTimeout(1200);
const vacio = await pv.evaluate(() => {
    const box = document.getElementById('inicio-graf');
    return { barras: box.querySelectorAll('.bar-chart').length, txt: box.innerText,
             masDeja: document.getElementById('inicio-top')?.innerText || '',
             alto: Math.round(box.getBoundingClientRect().height) };
});
ok(vacio.barras === 0,
   'sin comisiones el gráfico sigue dibujando barras en cero — el hueco que se venía a quitar.');
ok(/sin comisiones/i.test(vacio.txt),
   `plegado sin decir por qué: ${JSON.stringify(vacio.txt)}`);
ok(vacio.alto < 90,
   `el bloque plegado sigue ocupando ${vacio.alto} px; la idea era una línea.`);
ok(vacio.masDeja.length < 140 && !/^\s*$/.test(vacio.masDeja),
   `"lo que más te deja" vacío debería ser una frase corta, no un bloque: ${JSON.stringify(vacio.masDeja)}`);

// 10) El inicio móvil cambia periodo y moneda con los datos cargados; los
// paneles usan las vistas reales y la tasa del panel, sin cifras de muestra.
const v31 = await pagina.evaluate(() => {
    const click = s => document.querySelector(s)?.click();
    const antes = document.querySelectorAll('[data-inicio-periodo],[data-inicio-moneda],#inicio-tab-ventas,#inicio-tab-top,#inicio-tab-grafica,.inicio-v31-bottom button').length;
    window.inicioPeriodo('today');
    const hoy = document.getElementById('hi-mes-l').textContent;
    window.inicioMoneda('MN');
    const mn = document.getElementById('inicio-v31-summary').innerText;
    window.inicioPeriodo('month');
    const tasa = typeof getTasaMN==='function' ? Number(getTasaMN())||0 : 0;
    window.inicioMoneda('MN');
    const ventaMN = document.querySelector('#inicio-v31-summary>div:first-child b')?.textContent || '';
    const ventaMNValor = Number(ventaMN.replace(/[^\d.-]/g,''));
    window.inicioPanelTab('top');
    const top = document.getElementById('inicio-v31-panel').innerText;
    window.inicioPeriodo('month');
    window.inicioMoneda('USD');
    window.inicioPanelTab('grafica');
    const barras = document.querySelectorAll('#inicio-v31-panel .bar').length;
    const addOpener = document.querySelector('.inicio-v31-icon[aria-label="Agregar"]');
    addOpener.focus();
    addOpener.click();
    const agregar = {
        visible: !document.getElementById('inicio-v31-sheet-backdrop').hidden,
        acciones: [...document.querySelectorAll('#inicio-v31-sheet-body button')].map(b => b.textContent),
        focoDialogo: document.activeElement.classList.contains('inicio-v31-sheet')
    };
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    agregar.escapeCierra = document.getElementById('inicio-v31-sheet-backdrop').hidden;
    agregar.focoRegresa = document.activeElement===addOpener;
    window.inicioSheetCerrar();
    window.inicioBuscadorAbrir();
    const q = document.getElementById('inicio-v31-search');
    if(q){ q.value='Router'; q.dispatchEvent(new Event('input',{bubbles:true})); }
    const resultados = [...document.querySelectorAll('#inicio-v31-search-results button')];
    resultados.at(-1)?.click();
    const detalle = {
        titulo: document.getElementById('inicio-v31-sheet-title').textContent,
        total: !!document.querySelector('#inicio-v31-sheet-body .inicio-v31-detail-summary'),
        botones: [...document.querySelectorAll('#inicio-v31-sheet-body .inicio-v31-sheet-actions button')].map(b=>b.textContent)
    };
    window.inicioPrivacidad();
    const privado = document.querySelector('#inicio-v31-sheet-body .priv-money')?.getAttribute('aria-hidden');
    window.inicioSheetCerrar();
    window.inicioPrivacidad();
    window.tmCopilotoTareas = () => [
        {id:'a',title:'Tarea A',detail:'A',icon:'1',action:'Abrir',tab:'inicio'},
        {id:'b',title:'Tarea B',detail:'B',icon:'2',action:'Abrir',tab:'inicio'},
        {id:'c',title:'Tarea C',detail:'C',icon:'3',action:'Abrir',tab:'inicio'}
    ];
    window.tmCopilotoListo = () => true;
    window.tmInicioAgenda();
    const agenda = document.querySelector('#inicio-agenda .agenda-list');
    const swipe = agenda ? agenda.scrollWidth > agenda.clientWidth : false;
    click('#inicio-tab-ventas');
    return {antes,hoy,mn,tasa,ventaMNValor,top,barras,agregar,detalle,privado,swipe};
});
ok(v31.antes >= 10, 'faltan controles de periodo, moneda, tabs o navegación móvil.');
ok(/hoy/i.test(v31.hoy), `el selector Hoy no actualiza el periodo del hero: ${JSON.stringify(v31.hoy)}`);
ok(/MN/.test(v31.mn), `la alternancia MN no presenta importes etiquetados: ${JSON.stringify(v31.mn)}`);
const ventaMNEsperada = Math.round(9000 + 320 * v31.tasa);
ok(Math.abs(v31.ventaMNValor - ventaMNEsperada) <= 1,
   `el total equivalente en MN no usa la tasa cargada (${v31.tasa}): ${v31.ventaMNValor} ≠ ${ventaMNEsperada}`);
ok(/Inversor/i.test(v31.top), `la pestaña Top no usa productos vendidos reales: ${JSON.stringify(v31.top)}`);
ok(v31.barras === 6, `la gráfica mensual no pinta los seis meses disponibles: ${v31.barras}`);
ok(v31.agregar.visible && v31.agregar.acciones.some(x=>/Nuevo producto/.test(x)) &&
   v31.agregar.acciones.some(x=>/Registrar venta/.test(x)) && v31.agregar.focoDialogo &&
   v31.agregar.escapeCierra && v31.agregar.focoRegresa,
   `la hoja Agregar no ofrece acciones reales: ${JSON.stringify(v31.agregar)}`);
ok(/Detalle de venta/.test(v31.detalle.titulo) && v31.detalle.total &&
   v31.detalle.botones.some(x=>/Editar venta/.test(x)) && v31.detalle.botones.some(x=>/Anular venta/.test(x)),
   `la hoja de venta no reutiliza sus acciones existentes: ${JSON.stringify(v31.detalle)}`);
ok(v31.privado === 'true', 'ocultar montos no aplica a los detalles de venta del sheet.');
ok(v31.swipe, 'las tareas de Hoy no se pueden desplazar en horizontal en móvil.');

ok(erroresJs.length === 0, 'errores de JS en Inicio: ' + erroresJs.join(' | '));

await navegador.close();
servidor.close();

if (fallos.length) {
    console.error('❌ ' + fallos.length + ' fallo(s) en Inicio:\n' + fallos.map(f => '  · ' + f).join('\n'));
    process.exit(1);
}
console.log('✅ Inicio (gestor): ganancia en la tarjeta grande, USD y MN sin mezclar, sin bloques vacíos.');
