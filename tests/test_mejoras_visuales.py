"""Tanda visual 2026-12-18 (capturas de Yan): ruido y aire.

Comprueba las piezas que se pueden romper en silencio: nombre corto de
tarjeta que conserva modelo/contenido, tramo bajo el precio (no insignia
sobre la foto), almacén en la ficha, barra de stock solo si quedan pocas,
ficha sin datos repetidos, nieve suave tras el contenido y temporada que
se apaga tras Navidad.
"""
import json
import re
import subprocess
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]


def leer(ruta):
    return (RAIZ / ruta).read_text(encoding="utf-8")


class NombreCortoTest(unittest.TestCase):
    def test_nombres_que_deciden(self):
        src = leer("js/src/tm-product.src.js")
        fn = src[src.index("function _tmTruncar2Lineas"):src.index("// ===== COMPRESIÓN")]
        casos = {
            "Mannol Antifreeze AG13+ (- 40 °c) Advanced 4014. 5L":
                "Mannol Antifreeze AG13+ 4014 5L",
            "Mannol Antifreeze AG13 (- 40 °c) Hightec 4013. 5L":
                "Mannol Antifreeze AG13 4013 5L",
            "Panel Solar Fotovoltaico GCL Solar GCL-NT12/66GD-620W":
                "Panel Solar GCL 620W",
            "Cargador y Mantenedor de Baterías VEVOR 35A":
                "Cargador y Mantenedor de Baterías VEVOR 35A",
        }
        js = "global.window={innerWidth:390};\n" + fn + "\n" + "\n".join(
            f"console.log(_tmTruncar2Lineas({json.dumps(n)}));" for n in casos)
        salida = subprocess.run(["node", "-e", js], capture_output=True,
                                text=True, timeout=60)
        self.assertEqual(salida.returncode, 0, salida.stderr)
        self.assertEqual(salida.stdout.strip().split("\n"), list(casos.values()))


class TarjetaTest(unittest.TestCase):
    def test_tramo_bajo_el_precio_no_sobre_la_foto(self):
        for ruta in ("js/src/tm-ui.src.js", "js/src/tm-product.src.js"):
            src = leer(ruta)
            self.assertIn("pv2-tramo", src, ruta)
            self.assertNotIn("Desde $' + _minTramoCard", src, ruta)

    def test_precios_alineados_con_o_sin_tachado_ni_desde(self):
        # Yan en la previa: el tachado bajaba el precio principal y la
        # fila quedaba dispareja. Tachado y tramo reservan su alto siempre.
        for ruta in ("js/src/tm-ui.src.js", "js/src/tm-product.src.js"):
            src = leer(ruta)
            self.assertIn("pv2-tramo-ghost", src, ruta)
            self.assertIn("pv2-oldrow-ghost", src, ruta)
        css = leer("css/mejoras-visuales.css")
        for regla in (".pv2-oldrow", ".pv2-tramo-ghost", "min-height: 15px",
                      "height: 16px"):
            self.assertIn(regla, css)

    def test_chip_categoria_fuera_en_su_categoria_y_destacados(self):
        css = leer("css/mejoras-visuales.css")
        self.assertIn("#vistaCategoria .pv2-cat", css)
        self.assertIn("#mas-vendidos .pv2-cat", css)


class FichaTest(unittest.TestCase):
    def test_almacen_y_barra_solo_si_quedan_pocas(self):
        src = leer("js/src/tm-product.src.js")
        self.assertIn("tm-almacen", src)
        self.assertIn("Piezas de Moto", src)
        self.assertIn("tm-stock-oculta", src)
        self.assertIn("_stockN <= 5", src)

    def test_ficha_sin_repetir_specs(self):
        src = leer("js/src/tm-product.src.js")
        self.assertIn("_fichaSinRepetir", src)
        self.assertIn("_carsSinRepetir", src)


class PortadaTest(unittest.TestCase):
    def test_tasa_rotulada_y_buscador_real(self):
        self.assertIn("1 USD =", leer("index.html"))
        self.assertIn("'MN ' + tasa", leer("js/src/tm-patches.src.js"))
        toast = leer("js/src/tm-toast.src.js")
        self.assertNotIn("Tecnología premium", toast)
        self.assertIn("Aceite 10W40, panel, router", toast)

    def test_css_en_la_cascada(self):
        self.assertIn("mejoras-visuales.css", leer("scripts/build_css.py"))
        self.assertIn("pv2-tramo", leer("css/bundle.css"))


class NieveTest(unittest.TestCase):
    def test_nieve_tras_el_contenido_y_suave(self):
        css = leer("css/tema-estacional.css")
        self.assertNotIn("z-index: 1000", css)
        self.assertIn("body > main", css)
        self.assertIn("opacity: .26", css)

    def test_temporada_se_apaga_tras_navidad(self):
        for ruta in ("index.html", "admin.html"):
            self.assertIn("m === 12 && x <= 26", leer(ruta), ruta)


if __name__ == "__main__":
    unittest.main()


class CorreccionesYanTest(unittest.TestCase):
    """2026-12-19: Yan vio la rama en su teléfono y empeoraba."""

    def test_cabecera_sin_etiquetas_que_se_salen(self):
        # Botones cuadrados fijos de 40px: «Favoritos» no cabe.
        self.assertNotIn("tm-hlabel", leer("index.html"))
        self.assertIn(".tm-hlabel { display: none", leer("css/mejoras-visuales.css"))

    def test_nieve_de_tarjeta_blanca_no_roja(self):
        # Gorra al 50% sobre la tarjeta roja de oferta se veía roja.
        css = leer("css/tema-estacional.css")
        self.assertNotIn("opacity: .5 !important", css)
        self.assertIn("opacity: 1 !important", css)

    def test_modal_pedir_pegado_y_foto_entera(self):
        css = leer("css/mejoras-visuales.css")
        # El padding en el scroller despegaba la barra sticky (cinta en
        # medio) y encogía la foto; la reserva va en .detail-body.
        self.assertIn(".detail-modal-content { padding-bottom: 0", css)
        self.assertIn(".detail-body { padding-bottom: calc(112px", css)
        self.assertIn(".detail-sticky-cta {\n    position: sticky", css)
        self.assertIn("bottom: 0 !important", css)
        self.assertIn(".detail-img-frame {\n    flex: none", css)
        self.assertIn("object-fit: contain !important", css)
