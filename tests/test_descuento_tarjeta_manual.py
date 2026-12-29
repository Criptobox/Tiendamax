# Regresión: el descuento de tarjeta (p. ej. 1000 MN) nunca se aplica solo;
# solo si Yan/el gestor lo marca manualmente (botón en vale y en venta).
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


class DescuentoTarjetaManualTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vale = (ROOT / "vale.html").read_text(encoding="utf-8")
        cls.tarjeta = (ROOT / "js" / "tarjeta-cliente.js").read_text(encoding="utf-8")

    def test_vale_no_autoaplica(self):
        self.assertNotIn("_descAuto", self.vale)
        self.assertIn("let _descManual=false", self.vale)
        self.assertIn("_valeDescTarjetaToggle()", self.vale)
        self.assertIn("Aplicar descuento de tarjeta", self.vale)
        # El tramo solo se escribe en #vDescuento tras el marcado manual.
        self.assertIn("if(_descManual){", self.vale)

    def test_venta_escanear_no_aplica(self):
        self.assertNotIn("aplicar = descuentoDe(CARRITO) > 0", self.tarjeta)
        self.assertNotIn("aplicar = cfg().on", self.tarjeta)
        # tmTarjetaVenta solo devuelve descuento con marcado manual de esa tarjeta.
        self.assertIn("aplicarPara !== VENTA_TJ", self.tarjeta)


if __name__ == "__main__":
    unittest.main()
