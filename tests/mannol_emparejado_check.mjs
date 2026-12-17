/* Emparejador Mannol de 🔀 Comparar (cmpEmparejarMannol en admin.html).
 *
 * Yan, 2026-12-17: «hay muchos que ya tengo pero no detecta ninguno».
 * De 47 productos del Vedado solo casaban 12: la tienda escribe
 * «1 Litro» y Mannol «1L», la marca viene mal escrita («DIMASOL»),
 * el refrigerante es G13 allí y AG13 aquí, los filtros SCT no llevan
 * «Mannol» en mi nombre y el volumen a veces solo está en las specs.
 *
 * Se extraen las funciones de admin.html tal cual y se prueban con los
 * pares reales de ese día, incluidos los que NO deben casar: otra
 * presentación, otra viscosidad, G13 contra G13+, y la misma
 * viscosidad en otra marca sin código de modelo.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(RAIZ, 'admin.html'), 'utf8');
const ini = html.indexOf('const CMP_MANNOL_SINONIMOS');
const fin = html.indexOf('function cmpMannolHTML(){');
if (ini < 0 || fin < 0) { console.error('no se encontró el emparejador Mannol'); process.exit(1); }
const cmpEmparejarMannol = eval(html.slice(ini, fin) + ';cmpEmparejarMannol');

const fallos = [];
let n = 0;
const ok = (cond, msg) => { n++; if (!cond) fallos.push(msg); };
const casa = (mannol, mios, esperado) => {
  const m = cmpEmparejarMannol({ nombre: mannol }, mios);
  ok(m && m.nombre === esperado,
     `«${mannol}» debería casar con «${esperado}» y casó con ${m ? '«' + m.nombre + '»' : 'nada'}`);
};
const noCasa = (mannol, mios) => {
  const m = cmpEmparejarMannol({ nombre: mannol }, mios);
  ok(!m, `«${mannol}» no debería casar y casó con «${m && m.nombre}»`);
};

/* Pares reales 2026-12-17 (captura de Yan + catálogo en vivo). */
const MIOS = [
  { nombre: 'Aceite Mineral para Transmisión DIMASOIL Digear 80W-90 (1 Litro)' },
  { nombre: 'Aceite Mineral para Transmisión DIMASOIL Digear 80W-90 (5 Litros)' },
  { nombre: 'Aceite de Motor Fanfaro GSX 50 20W-50',
    specs: ['💧 Contenido Neto: 5 L (Garrafa)'] },
  { nombre: 'Aceite Semisintético para Moto 4T Fanfaro S-4T+ 6208 SAE 20W-50 (1 Litro)' },
  { nombre: 'Aceite Mineral para Transmisión Fanfaro MAX 5 8703 SAE 80W-90 (1 Litro)' },
  { nombre: 'Aceite de Transmisión Fanfaro MAX 5 80W-90 (4 L)' },
  { nombre: 'Aceite Sintético para Transmisión Automática Fanfaro CVT 8601 (1 Litro)' },
  { nombre: 'Mannol ts - 4 SHPD 15W - 40 7104. 5L' },
  { nombre: 'Mannol 5W30 5L LONGLIFE' },
  { nombre: 'Mannol Energy 7511 5W-30' },
  { nombre: 'Mannol Antifreeze AG11 (- 40 °c) Longterm 4011. 5L' },
  { nombre: 'Mannol Antifreeze AG13 (- 40 °c) Hightec 4013. 5L' },
  { nombre: 'Mannol Antifreeze AG13+ (- 40 °c) Advanced 4014. 5L' },
  { nombre: 'Aditivo Multifuncional para Gasolina Mannol Octane Plus 9954(450 ML)' },
  { nombre: 'Filtro de Aceite Tipo Cartucho / Elemento SCT Germany SH4035P' },
  { nombre: 'Filtro de Aceite Automotriz SCT Germany SM142' },
  { nombre: 'Filtro de Combustible / Diésel SCT Germany ST307' },
  { nombre: 'Líquido de Frenos Sintético Mannol Brake Fluid DOT-4 3002 1L' },
  { nombre: 'Fluido ATF Fanfaro ATF III 8603 (4 L)' },
];

casa('DIMASOL 80W-90 1L', MIOS, MIOS[0].nombre);   // marca mal escrita + Litro
casa('DIMASOL 80W-90 5L', MIOS, MIOS[1].nombre);   // presentación manda
casa('FANFARO 20W-50 5L', MIOS, MIOS[2].nombre);   // volumen solo en specs
casa('FANFARO 80W-90 1L', MIOS, MIOS[4].nombre);
casa('FANFARO 80W-90 4L', MIOS, MIOS[5].nombre);
casa('FANFARO CVT 1L', MIOS, MIOS[6].nombre);
casa('MANNOL 5w30 LF 5L', MIOS, MIOS[8].nombre);   // LF = LongLife
casa('MANNOL G11 5L', MIOS, MIOS[10].nombre);      // G11 = AG11
casa('MANNOL G13 5L', MIOS, MIOS[11].nombre);      // G13 no es G13+
casa('MANNOL G13+ 5L', MIOS, MIOS[12].nombre);
casa('MANNOL OCTANAJE PLUS 450ml', MIOS, MIOS[13].nombre);
casa('MANNOL SH4035P', MIOS, MIOS[14].nombre);     // marca perdonada con código
casa('MANNOL SM142', MIOS, MIOS[15].nombre);
casa('MANNOL ST307', MIOS, MIOS[16].nombre);

/* Los que de verdad no están en la web: no inventar pareja. */
noCasa('FANFARO 15W-40 5L', MIOS);   // el TS-4 es Mannol, otra marca
noCasa('MANNOL ATF-A 4L', MIOS);     // el ATF III Fanfaro es otro producto
noCasa('MANNOL DEXRON VI 1L', MIOS);
noCasa('MANNOL BREAK PADS', MIOS);   // Brake Fluid no son pastillas
noCasa('DIMASOL 80W-90 4L', MIOS);   // presentación que no existe
noCasa('MANNOL G12 5L', MIOS);

if (fallos.length) {
  console.error(`❌ ${fallos.length} comprobación(es) fallida(s):`);
  fallos.forEach(f => console.error(' • ' + f));
  process.exit(1);
}
console.log(`✅ emparejador Mannol: ${n} comprobaciones`);
