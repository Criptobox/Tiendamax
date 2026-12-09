"""
Ubicación del almacén: el link se guarda aunque se pegue el texto
completo que comparte Maps.me, y el panel ya no miente al guardar.

El caso que lo destapó: Yan pegó en Ubicación el bloque entero de
Maps.me (título, "Abrir en MAPS.ME:" y el link) y el panel guardó ""
en Firebase diciendo "✏️ Almacén actualizado". Dos errores a la vez:

1. `almUbicacionSegura()` exigía que TODO el campo empezara por
   https://, así que el bloque se tiraba a la basura. Ahora extrae la
   primera URL del texto (o le pone https:// si viene sin esquema).
2. `almRenombrar()` decía "actualizado" siempre, aunque fallaran los
   PUT a Firebase. Ahora el "actualizado" solo sale si TODOS los campos
   se guardaron, y si alguno falla el aviso dice QUÉ campo falló.
   Además, texto sin link o link de 500+ caracteres no se guarda en
   silencio: avisa y deja el modal abierto.

La extracción se comprueba con node en tests/ubicacion_check.mjs
(contra la función real de admin.html); aquí se comprueba el cableado.
"""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADMIN = ROOT / "admin.html"


class AlmacenUbicacionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = ADMIN.read_text(encoding="utf-8")

    def test_la_extraccion_pasa_los_casos_reales(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node no está disponible en este entorno")
        r = subprocess.run(
            [node, str(ROOT / "tests" / "ubicacion_check.mjs")],
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_editar_no_guarda_texto_sin_link_ni_link_largo(self):
        """El modal queda abierto y avisa, en vez de guardar "" por encima
        del link que había."""
        self.assertIn("No encontré un link en la ubicación que pegaste", self.src)
        self.assertIn("ubicacion.length>=500", self.src)
        self.assertIn("El link de ubicación es muy largo", self.src)

    def test_agregar_tampoco_guarda_texto_sin_link(self):
        agregar = self.src.split("function almAgregar()")[1].split("function _almPayload")[0]
        self.assertIn("No encontré un link en la ubicación que pegaste", agregar)
        self.assertIn("ubicacion.length>=500", agregar)

    def test_actualizado_solo_si_todo_se_guardo_y_el_fallo_nombra_el_campo(self):
        """El "✏️ Almacén actualizado" ya no es incondicional: solo sale
        en la rama de éxito, y el fallo lista los campos por su nombre."""
        self.assertIn("No se guardó en Firebase: ", self.src)
        self.assertIn("else showToast('✏️ Almacén actualizado')", self.src)
        self.assertNotIn(
            "⚠️ Algún campo no se guardó en Firebase", self.src,
            "el aviso genérico que no decía qué campo falló sigue ahí",
        )

    def test_la_carga_sigue_pasando_la_ubicacion_por_la_extraccion(self):
        """cargarAlmacenes aplica almUbicacionSegura al leer de Firebase:
        un link guardado pasa igual y un bloque guardado se arregla al leer."""
        self.assertIn(
            "ALMACENES[k]=Object.assign({},v,{ubicacion:almUbicacionSegura(v.ubicacion)})",
            self.src,
        )


if __name__ == "__main__":
    unittest.main()
