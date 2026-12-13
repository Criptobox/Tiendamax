"""
El catálogo que descarga la home: ligero, pero sin perder lo que la tienda
y el panel necesitan.

productos-lite.json era «todo menos descripcion» (477 KB el 2026-12-12):
viajaban caracteristicas/ficha/idealPara/incluye/seo* de los 200 productos
para que el modal de UN producto los enseñara, y al abrir ese modal se
bajaba además productos.json entero (665 KB) solo por la descripción.

Ahora el lite es una lista blanca de campos de tarjeta/buscador, el detalle
va en detalle/<slug>.json (uno por producto, bajo demanda) y Max baja
max-detalle.json al abrir el chat. Este test fija el contrato:

  · el lite trae TODOS los productos (también agotados y apagados: se
    guarda en el mismo localStorage que usa el panel, y recortar productos
    dejaría al panel sin verlos; los agotados visibles sostienen «Avísame»)
  · el lite NO trae campos de detalle
  · el lite SÍ trae specs e imagenes (buscador/Max y galería/cola de fotos)
  · cada producto tiene su detalle/<slug>.json con la ficha completa
  · max-detalle.json solo trae visibles, con descripcion y ficha
"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]

DETALLE = {"descripcion", "ficha", "caracteristicas", "idealPara",
           "incluye", "seoTitle", "seoDescription", "slugsAnteriores"}


class ProductosLiteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Los artefactos se generan aquí, en un temporal, con el generador
        # de la rama: en una PR que cambia el generador, los commiteados
        # todavía son los del generador anterior (se regeneran al fusionar)
        # y el contrato que importa es el de lo que el generador produce.
        cls.full = json.loads((RAIZ / "productos.json").read_text(encoding="utf-8"))
        cls.tmp = Path(tempfile.mkdtemp(prefix="lite-test-"))
        (cls.tmp / "scripts").mkdir()
        shutil.copy(RAIZ / "scripts" / "build-productos-lite.py",
                    cls.tmp / "scripts" / "build-productos-lite.py")
        # El generador importa categorias_apagadas desde scripts/ para
        # dejar lo apagado fuera de max-detalle.json; sin copiarlo caería
        # en su respaldo (todos los productos) y el test no probaría nada.
        modulo = RAIZ / "scripts" / "categorias_apagadas.py"
        if modulo.exists():
            shutil.copy(modulo, cls.tmp / "scripts" / "categorias_apagadas.py")
        shutil.copy(RAIZ / "productos.json", cls.tmp / "productos.json")
        shutil.copy(RAIZ / "categorias.json", cls.tmp / "categorias.json")
        subprocess.run([sys.executable,
                        str(cls.tmp / "scripts" / "build-productos-lite.py")],
                       check=True, capture_output=True, text=True)
        cls.lite = json.loads((cls.tmp / "productos-lite.json").read_text(encoding="utf-8"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_el_lite_trae_todos_los_productos(self):
        self.assertEqual([p["id"] for p in self.lite],
                         [p["id"] for p in self.full])

    def test_el_lite_no_trae_detalle(self):
        con = [(p["id"], sorted(DETALLE & set(p))) for p in self.lite
               if DETALLE & set(p)]
        self.assertEqual(con, [], f"el lite volvió a traer detalle: {con[:3]}")

    def test_el_lite_conserva_specs_e_imagenes(self):
        # Sin specs el buscador pierde «mppt»/«nanostation»; sin imagenes,
        # la cola de fotos del panel creería que ninguna foto se usa.
        for campo in ("specs", "imagenes"):
            en_full = {p["id"] for p in self.full if p.get(campo)}
            en_lite = {p["id"] for p in self.lite if p.get(campo)}
            self.assertEqual(en_lite, en_full, f"el lite perdió {campo}")

    def test_cada_producto_tiene_su_detalle(self):
        for p in self.full:
            ruta = self.tmp / "detalle" / f"{p.get('slug')}.json"
            self.assertTrue(ruta.exists(), f"falta {ruta}")
            d = json.loads(ruta.read_text(encoding="utf-8"))
            self.assertEqual(str(d["id"]), str(p["id"]))
            self.assertEqual(d.get("descripcion"), p.get("descripcion"))

    def test_max_detalle_solo_visibles(self):
        maxd = json.loads((self.tmp / "max-detalle.json").read_text(encoding="utf-8"))
        self.assertTrue(maxd, "max-detalle.json vacío")
        for pid, d in maxd.items():
            self.assertIn("descripcion", d)
            self.assertIn("ficha", d)
        # Ningún producto de categoría apagada: Max no debe ofrecerlo.
        cats = json.loads((RAIZ / "categorias.json").read_text(encoding="utf-8"))
        apagadas = {k for k, v in (cats.get("apagadas", {})
                                   .get("categorias", {})).items()
                    if isinstance(v, dict) and v.get("off") is True}
        por_id = {str(p["id"]): p for p in self.full}
        filtrados = [pid for pid in maxd
                     if por_id.get(pid, {}).get("categoria") in apagadas]
        self.assertEqual(filtrados, [])


if __name__ == "__main__":
    unittest.main()
