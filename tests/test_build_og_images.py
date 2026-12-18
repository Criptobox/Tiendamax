"""
Tests para scripts/build_og_images.py — las tarjetas Open Graph de 1200x630.

Lo que de verdad se está protegiendo aquí es que las medidas DECLARADAS en las
etiquetas og:image:width/height coincidan con el fichero real. Cuando no
coinciden, WhatsApp y Telegram maquetan la vista previa con lo declarado y la
imagen sale recortada o con franjas — que es como estaba antes: 118 productos
anunciando 1200x630 con fotos de 480x480.

Corre sin red: dibuja sobre ficheros temporales, nunca sobre og/ real.
"""
import hashlib
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

try:
    from PIL import Image
    import build_og_images as og
except ImportError as e:  # pragma: no cover
    Image = None
    _err = e


@unittest.skipIf(Image is None, "Pillow no está instalado en este entorno")
class DibujoTest(unittest.TestCase):
    def _producto(self, **extra):
        base = {
            "id": "123", "nombre": "Producto de prueba", "categoria": "WIFI",
            "precioActual": 80, "precioOriginal": 0, "stock": 5,
        }
        base.update(extra)
        return base

    def test_la_tarjeta_mide_exactamente_lo_que_declaran_las_etiquetas(self):
        im = og.dibujar_tarjeta(self._producto(), None)
        self.assertEqual((1200, 630), im.size)

    def test_dibuja_sin_foto(self):
        # Un producto puede no tener foto o tenerla rota; la tarjeta debe salir
        # igual, no reventar la build de todas las demás.
        im = og.dibujar_tarjeta(self._producto(imagen=None), None)
        self.assertEqual((1200, 630), im.size)

    def test_dibuja_con_descuento_y_sin_el(self):
        for orig in (0, 120):
            with self.subTest(precioOriginal=orig):
                im = og.dibujar_tarjeta(self._producto(precioOriginal=orig), None)
                self.assertEqual((1200, 630), im.size)

    def test_dibuja_agotado(self):
        im = og.dibujar_tarjeta(self._producto(stock=0), None)
        self.assertEqual((1200, 630), im.size)

    def test_nombre_larguisimo_no_desborda(self):
        im = og.dibujar_tarjeta(self._producto(nombre="Palabra " * 60), None)
        self.assertEqual((1200, 630), im.size)

    def test_precio_no_numerico_no_revienta(self):
        im = og.dibujar_tarjeta(self._producto(precioActual="", precioOriginal=None), None)
        self.assertEqual((1200, 630), im.size)


@unittest.skipIf(Image is None, "Pillow no está instalado en este entorno")
class FotoRedondeadaTest(unittest.TestCase):
    """La foto va sola con las esquinas redondeadas. Cuando iba dentro de un
    panel se veía como un cuadrado de bordes vivos metido en otro rectángulo
    redondeado: dos marcos para una sola imagen."""

    def _foto(self, tmp, tam, color=(255, 0, 0), modo="RGB"):
        f = Path(tmp) / "f.png"
        Image.new(modo, tam, color if modo == "RGB" else color + (255,)).save(f)
        return f

    def test_las_esquinas_quedan_transparentes(self):
        with tempfile.TemporaryDirectory() as tmp:
            im = og._foto_redondeada(self._foto(tmp, (400, 400)), 462)
        self.assertEqual("RGBA", im.mode)
        self.assertEqual(0, im.getpixel((0, 0))[3], "la esquina superior izquierda no está recortada")
        self.assertEqual(0, im.getpixel((im.width - 1, im.height - 1))[3], "la esquina inferior derecha no está recortada")
        self.assertEqual(255, im.getpixel((im.width // 2, im.height // 2))[3], "el centro debería ser opaco")

    def test_no_deforma_la_foto(self):
        # Recortar o estirar el producto en la vista previa es peor que dejar
        # aire alrededor.
        with tempfile.TemporaryDirectory() as tmp:
            im = og._foto_redondeada(self._foto(tmp, (480, 246)), 462)
        self.assertAlmostEqual(480 / 246, im.width / im.height, places=1)

    def test_cabe_en_el_hueco_reservado(self):
        for tam in ((480, 480), (480, 246), (399, 600), (1200, 800)):
            with self.subTest(tam=tam), tempfile.TemporaryDirectory() as tmp:
                im = og._foto_redondeada(self._foto(tmp, tam), 462)
                self.assertLessEqual(im.width, 462)
                self.assertLessEqual(im.height, 462)

    def test_respeta_la_transparencia_previa(self):
        # Una foto sin fondo no debe recuperar el rectángulo al redondearla.
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "t.png"
            base = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
            base.paste(Image.new("RGBA", (100, 100), (255, 0, 0, 255)), (150, 150))
            base.save(f)
            im = og._foto_redondeada(f, 462)
        self.assertEqual(0, im.getpixel((im.width // 2, 8))[3],
                         "el borde transparente de la foto se volvió opaco")

    def test_fichero_ilegible_no_revienta(self):
        with tempfile.TemporaryDirectory() as tmp:
            malo = Path(tmp) / "roto.webp"
            malo.write_bytes(b"esto no es una imagen")
            self.assertIsNone(og._foto_redondeada(malo, 462))


@unittest.skipIf(Image is None, "Pillow no está instalado en este entorno")
class LimpiarNombreTest(unittest.TestCase):
    def test_quita_emoji(self):
        # Ninguna fuente del runner tiene emoji: quedarían como cuadraditos.
        self.assertEqual("Router Wi-fi AC1200", og.limpiar_nombre("🛜 Router Wi-fi AC1200"))
        self.assertEqual("Batería LiFePO4", og.limpiar_nombre("⚡ Batería LiFePO4 🔋"))

    def test_conserva_los_acentos(self):
        self.assertEqual("Batería 100Ah", og.limpiar_nombre("Batería 100Ah"))

    def test_colapsa_espacios(self):
        self.assertEqual("a b", og.limpiar_nombre("  a   b  "))


@unittest.skipIf(Image is None, "Pillow no está instalado en este entorno")
class HuellaTest(unittest.TestCase):
    def test_misma_entrada_misma_huella(self):
        p = {"id": "1", "nombre": "X", "precioActual": 10}
        self.assertEqual(og.huella(p, None), og.huella(dict(p), None))

    def test_cambiar_el_precio_cambia_la_huella(self):
        # Si no, subir un precio dejaría la tarjeta vieja publicada.
        a = og.huella({"id": "1", "nombre": "X", "precioActual": 10}, None)
        b = og.huella({"id": "1", "nombre": "X", "precioActual": 11}, None)
        self.assertNotEqual(a, b)

    def test_cambiar_el_stock_cambia_la_huella(self):
        a = og.huella({"id": "1", "nombre": "X", "stock": 0}, None)
        b = og.huella({"id": "1", "nombre": "X", "stock": 3}, None)
        self.assertNotEqual(a, b)

    def test_cambiar_la_foto_cambia_la_huella(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "a.webp"
            Image.new("RGB", (10, 10), (0, 0, 0)).save(f)
            a = og.huella({"id": "1"}, f)
            Image.new("RGB", (10, 10), (255, 0, 0)).save(f)
            b = og.huella({"id": "1"}, f)
        self.assertNotEqual(a, b, "la tarjeta no se rehace al cambiar la foto")


class EstadoDelRepoTest(unittest.TestCase):
    """Estas no necesitan Pillow: solo leen lo que hay publicado."""

    def test_cada_pagina_de_producto_declara_medidas_reales(self):
        malas = []
        for pagina in (ROOT / "p").glob("producto-*.html"):
            html = pagina.read_text(encoding="utf-8", errors="ignore")
            m = re.search(r'property="og:image" content="([^"]+)"', html)
            if not m:
                continue
            url = m.group(1)
            anchura = re.search(r'property="og:image:width" content="(\d+)"', html)
            altura = re.search(r'property="og:image:height" content="(\d+)"', html)
            if not (anchura and altura):
                continue
            decl = (int(anchura.group(1)), int(altura.group(1)))
            # Solo se puede comprobar lo que vive en el repo. La URL lleva un
            # ?v=<huella> de cache-busting (ver regenerate_artifacts.py) que
            # no es parte de la ruta del fichero.
            rel = url.replace("https://tiendamax.org/", "").split("?", 1)[0]
            fichero = ROOT / rel
            if not fichero.exists():
                continue
            if Image is None:
                self.skipTest("Pillow no está instalado en este entorno")
            with Image.open(fichero) as im:
                real = im.size
            if real != decl:
                malas.append(f"{pagina.name}: declara {decl} pero {rel} es {real}")
        self.assertEqual(
            [], malas[:10],
            "hay páginas declarando un tamaño de og:image que no es el real "
            "(WhatsApp/Telegram maquetan con lo declarado y la imagen sale mal)",
        )

    def test_hay_una_tarjeta_por_producto_activo(self):
        d = json.loads((ROOT / "productos.json").read_text(encoding="utf-8"))
        productos = d if isinstance(d, list) else (d.get("productos") or [])
        faltan = [str(p["id"]) for p in productos
                  if p.get("id") and not (ROOT / "og" / f"producto-{p['id']}.jpg").exists()]
        self.assertEqual([], faltan[:10],
                         "faltan tarjetas OG; ejecuta python3 scripts/build_og_images.py")


@unittest.skipIf(Image is None, "Pillow no está instalado en este entorno")
class VarianteATest(unittest.TestCase):
    """Variante A aprobada por Yan (2026-12-18): foto enorme + precio grande,
    sin nombre ni categoría — Facebook pone el nombre al lado de la
    miniatura y a 180 px el texto dentro de la tarjeta no se leía."""

    def _producto(self, **extra):
        base = {"id": "123", "nombre": "Producto de prueba", "categoria": "WIFI",
                "precioActual": 80, "precioOriginal": 0, "stock": 5}
        base.update(extra)
        return base

    def test_sin_nombre_ni_categoria_en_la_tarjeta(self):
        a = og.dibujar_tarjeta(self._producto(), None)
        b = og.dibujar_tarjeta(
            self._producto(nombre="Otro nombre larguísimo distinto",
                           categoria="LUBRICANTES"), None)
        self.assertEqual(list(a.getdata()), list(b.getdata()),
                         "la tarjeta cambió al cambiar nombre/categoría: "
                         "la variante A no los pinta")

    def test_la_foto_manda_en_el_cuadrado_seguro(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "f.png"
            Image.new("RGB", (700, 700), (255, 0, 0)).save(f)
            im = og.dibujar_tarjeta(self._producto(), f)
        cuadrado = im.crop((285, 0, 915, 630))
        rojos = sum(1 for px in cuadrado.getdata() if px[0] > 200 and px[1] < 80)
        # Foto de 472x472 en un cuadrado de 630x630: más de la mitad.
        self.assertGreater(rojos, 630 * 630 // 2)

    def test_precio_grande_en_la_parte_baja_del_cuadrado(self):
        im = og.dibujar_tarjeta(self._producto(precioActual=15), None)
        banda = im.crop((285, 492, 915, 630))
        coral = sum(1 for px in banda.getdata()
                    if px[0] > 200 and 60 < px[1] < 160 and px[2] < 90)
        self.assertGreater(coral, 3000, "el precio no se ve grande abajo")

    def test_margenes_blancos_de_la_foto_se_recortan(self):
        # Foto con mucho aire blanco: sin recortarlo el producto saldría
        # pequeño otra vez, que es justo lo que la variante A arregla.
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "f.png"
            base = Image.new("RGB", (700, 700), (255, 255, 255))
            base.paste(Image.new("RGB", (200, 200), (255, 0, 0)), (250, 250))
            base.save(f)
            im = og._foto_redondeada(f, 472)
        self.assertGreater(im.width, 400)
        self.assertGreater(im.height, 400)


class OgUrlVersionadaTest(unittest.TestCase):
    """Facebook cachea por og:url: sin versionarla, la tarjeta nueva no sale
    (2026-12-18, ni compartiendo con ?v=2)."""

    def test_og_url_lleva_la_huella_y_el_canonical_queda_limpio(self):
        import regenerate_artifacts as ra
        url = "https://tiendamax.org/p/mannol-ag13-plus-4014-5l"
        self.assertEqual(url + "?v=b0d0f30d",
                         ra.og_url_versionada(url, "b0d0f30dba676659"))
        self.assertEqual(url, ra.og_url_versionada(url, None))
        for plantilla in (ra.PAGE_TEMPLATE, ra.REDIRECCION_TEMPLATE):
            self.assertIn('<meta property="og:url" content="{og_url}">', plantilla)
        self.assertIn('<link rel="canonical" href="{page_url}">', ra.PAGE_TEMPLATE)

    def test_og_image_principal_versionada_con_el_hash_del_fichero(self):
        huella = hashlib.sha256((ROOT / "og-image.jpg").read_bytes()).hexdigest()[:8]
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        for prop in ('property="og:image"', 'property="og:image:secure_url"',
                     'name="twitter:image"'):
            self.assertIn(f'{prop} content="https://tiendamax.org/og-image.jpg?v={huella}"',
                          html, f"{prop} sin versión o con hash viejo")


if __name__ == "__main__":
    unittest.main()
