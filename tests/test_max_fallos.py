"""Max: fallos de conversación del análisis 2026-12-18.

tests/max_fallos_check.mjs audita con el catálogo y los sinónimos
reales: seguimiento, agotado primero, inversor para nevera,
contaminación por apellido, cantidad con total y genéricos.
"""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "tests" / "max_fallos_check.mjs"


class MaxFallosTest(unittest.TestCase):
    def test_fallos_conversacion(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node no está disponible en este entorno")
        r = subprocess.run([node, str(CHECK)], cwd=str(ROOT), capture_output=True,
                           text=True, timeout=180)
        self.assertEqual(r.returncode, 0, "\n" + (r.stderr or r.stdout).strip())


if __name__ == "__main__":
    unittest.main()
