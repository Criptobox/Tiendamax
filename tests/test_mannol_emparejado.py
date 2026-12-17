"""Emparejador Mannol de Comparar (2026-12-17).

tests/mannol_emparejado_check.mjs prueba cmpEmparejarMannol de
admin.html con los pares reales del Vedado: «1 Litro» contra «1L»,
DIMASOL contra DIMASOIL, G13 contra AG13 (y no contra AG13+), filtros
SCT sin marca Mannol y volumen solo en specs. Y los que no deben
casar: otra presentación, otra marca sin código, ATF-A contra ATF III.
"""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "tests" / "mannol_emparejado_check.mjs"


class MannolEmparejadoTest(unittest.TestCase):
    def test_pares_reales_del_vedado(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node no está disponible en este entorno")
        r = subprocess.run([node, str(CHECK)], cwd=str(ROOT), capture_output=True,
                           text=True, timeout=180)
        self.assertEqual(r.returncode, 0, "\n" + (r.stderr or r.stdout).strip())


if __name__ == "__main__":
    unittest.main()
