/* Ubicación del almacén: el link se guarda aunque se pegue el texto
 * completo que comparte Maps.me.
 *
 * El caso que lo destapó: Yan pegó en el campo Ubicación del almacén
 * PIEZAS DE MOTO el bloque entero de Maps.me (título, "Abrir en MAPS.ME:"
 * y el link al final) y el panel guardó "" en Firebase diciendo
 * "Almacén actualizado". `almUbicacionSegura()` exigía que TODO el campo
 * empezara por https://, así que el bloque entero se tiraba a la basura.
 * Lo mismo le pasó al VEDADO con su propio link.
 *
 * La función ahora extrae la primera URL https:// del texto pegado, y si
 * viene sin esquema (maps.me/..., www.google.com/maps/...) le pone
 * https:// delante. Sin link, sigue devolviendo ''.
 *
 * Corre sin red, contra admin.html. Extrae la función tal cual está
 * escrita en el panel, así que si alguien la vuelve a romper, esto cae.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(RAIZ, 'admin.html'), 'utf8');

const ini = html.indexOf('function almUbicacionSegura(u)');
if (ini === -1) { console.error('no se encontró almUbicacionSegura en admin.html'); process.exit(1); }
let i = html.indexOf('{', ini);
let nivel = 0;
let fin = -1;
for (; i < html.length; i++) {
  if (html[i] === '{') nivel++;
  else if (html[i] === '}') { nivel--; if (nivel === 0) { fin = i + 1; break; } }
}
if (fin === -1) { console.error('no se pudo cerrar almUbicacionSegura'); process.exit(1); }
const fn = new Function(html.slice(ini, fin) + '; return almUbicacionSegura;')();

const fallos = [];
const igual = (obtenido, esperado, nombre) => {
  if (obtenido !== esperado) fallos.push(nombre + ': esperado ' + JSON.stringify(esperado) + ', obtenido ' + JSON.stringify(obtenido));
};

// 1. Bloque completo de Maps.me, almacén PIEZAS DE MOTO (caso real de Yan).
igual(fn('📍 "Edificio"\nLa Habana, Cuba\nAbrir en MAPS.ME:\nhttps://maps.me/link/ge0/0mBG2hlrTG/Edificio'),
  'https://maps.me/link/ge0/0mBG2hlrTG/Edificio', 'bloque Maps.me de moto');
// 2. Bloque completo de Maps.me, almacén VEDADO (caso real de Yan).
igual(fn('📍 Mis lugares •\nLa Habana, Cuba\nAbrir en MAPS.ME:\nhttps://maps.me/link/ge0/0mBG8NS2UN'),
  'https://maps.me/link/ge0/0mBG8NS2UN', 'bloque Maps.me de Vedado');
// 3. Solo la URL, como antes.
igual(fn('https://maps.me/link/ge0/0mBG2hlrTG/Edificio'),
  'https://maps.me/link/ge0/0mBG2hlrTG/Edificio', 'URL sola');
// 4. Texto sin link: no hay nada que guardar.
igual(fn('Calle 21 / 14 y 16'), '', 'texto sin link');
igual(fn(''), '', 'vacío');
igual(fn('   '), '', 'solo espacios');
igual(fn(null), '', 'null');
igual(fn(undefined), '', 'undefined');
// 5. Sin esquema: se le pone https:// delante.
igual(fn('maps.me/link/ge0/0mBG2hlrTG/Edificio'),
  'https://maps.me/link/ge0/0mBG2hlrTG/Edificio', 'sin esquema maps.me');
igual(fn('www.google.com/maps/place/Edificio/@23.1,-82.4,17z'),
  'https://www.google.com/maps/place/Edificio/@23.1,-82.4,17z', 'sin esquema google');
// 6. http:// se normaliza a https:// (la regla de Firebase exige https://).
igual(fn('http://maps.me/link/ge0/0mBG8NS2UN'),
  'https://maps.me/link/ge0/0mBG8NS2UN', 'http se normaliza');
// 7. URL con punto final de frase: no se guarda el punto.
igual(fn('Mira la ubicación: https://maps.me/link/ge0/0mBG8NS2UN.'),
  'https://maps.me/link/ge0/0mBG8NS2UN', 'punto final');
// 8. Bloque de Google Maps con link corto.
igual(fn('Edificio\nLa Habana, Cuba\nhttps://maps.app.goo.gl/AbC123xYz'),
  'https://maps.app.goo.gl/AbC123xYz', 'bloque Google Maps');
// 9. Link largo: la extracción lo devuelve entero; el límite de 500 lo
// comprueba el que guarda (almAgregar/almRenombrar), no esta función.
const largo = 'https://maps.google.com/maps/place/' + 'x'.repeat(600);
if (fn(largo).length < 500) fallos.push('link largo: la extracción lo recortó');

if (fallos.length) { for (const f of fallos) console.error('FALLO: ' + f); process.exit(1); }
console.log('ubicacion_check: OK (' + 13 + ' casos)');
