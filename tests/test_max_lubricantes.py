"""Max con los productos nuevos de 2026-12-16 y WIFI reactivada.

tests/max_lubricantes_check.mjs audita con el catálogo y los sinónimos
reales: nombre corto, marca, modelo, errores típicos, hermanos, glosario
que no roba, tipo a secas y preguntas dobles.
"""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "tests" / "max_lubricantes_check.mjs"


class MaxLubricantesTest(unittest.TestCase):
    def test_lubricantes_nuevos(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node no está disponible en este entorno")
        r = subprocess.run([node, str(CHECK)], cwd=str(ROOT), capture_output=True,
                           text=True, timeout=180)
        self.assertEqual(r.returncode, 0, "\n" + (r.stderr or r.stdout).strip())


if __name__ == "__main__":
    unittest.main()
