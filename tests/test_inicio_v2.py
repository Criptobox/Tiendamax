"""La capa visual v2 del panel: que se cargue, y que no se rompa sin avisar.

El rediseño de Inicio (`css/admin-panel-v2.css`) es una hoja APARTE de
`bundle.css`. Esa decisión tiene dos formas de fallar en silencio, y las dos
acaban en el mismo sitio: el dueño abre el panel y ve el diseño de antes.

  1. La hoja deja de estar enlazada en admin.html —o se enlaza ANTES del
     <style> de dentro— y entonces los estilos nuevos pierden la cascada en
     vez de perderse del todo. Se ve «casi»: unas tarjetas sí y otras no.
  2. El marcado cambia (o vuelve el anterior en un merge) y los ids que pinta
     `renderInicio()` desaparecen. Nada lanza: los `$('#hi-gan-usd')` quedan en
     null, la tarjeta grande se queda en «$0» y el panel miente con toda
     tranquilidad.

También se comprueba que cada tarjeta de Inicio lleve a una pantalla que
existe: `go('clientes')` con `#view-clientes` borrado no falla — no hace nada.
"""
import hashlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADMIN = ROOT / "admin.html"
HOJA = ROOT / "css" / "admin-panel-v2.css"

# Todo lo que renderInicio() escribe por id. Si alguna de estas líneas se cae,
# el bloque se queda vacío o en cero y el panel sigue funcionando como si tal.
IDS_DE_INICIO = [
    # Bienvenida
    "inicio-bienvenida", "inicio-fecha",
    # La tarjeta del mes
    "inicio-hero", "hi-mes-l", "hi-mes-chip", "hi-gan-usd", "hi-gan-mn",
    "hi-dif-usd", "hi-dif-mn", "hi-vendido", "hi-total",
    "hi-porcobrar-fila", "hi-porcobrar",
    # Bloques que pinta el JS
    "inicio-accesos", "inicio-kpis", "inicio-agenda", "inicio-graf",
    "inicio-top", "inicio-actividad",
]


class HojaEnlazadaTest(unittest.TestCase):
    def setUp(self):
        self.html = ADMIN.read_text(encoding="utf-8")

    def test_la_hoja_existe(self):
        self.assertTrue(HOJA.exists(), "falta css/admin-panel-v2.css")

    def test_admin_la_enlaza(self):
        self.assertRegex(
            self.html,
            r'<link[^>]+href="css/admin-panel-v2\.css\?v=[0-9a-f]{8}"',
            "admin.html no enlaza css/admin-panel-v2.css: el rediseño de Inicio "
            "no llega a ninguna parte (y no se nota, porque el panel se pinta "
            "igual con los estilos de antes).",
        )

    def test_gana_la_cascada(self):
        """La hoja va la ÚLTIMA del <head>, después de los <style> de dentro.

        No es manía de orden: los estilos base del panel viven en bloques
        <style> dentro de admin.html, y una hoja enlazada antes de ellos pierde
        en igualdad de especificidad. Los `!important` de misión especial
        taparían solo una parte, y quedaría un rediseño a medias.
        """
        head = self.html.split("</head>", 1)[0]
        enlace = head.find("css/admin-panel-v2.css")
        self.assertGreater(enlace, 0, "el enlace no está en el <head>")
        ultimo_style = head.rfind("</style>")
        self.assertGreater(
            enlace, ultimo_style,
            "la hoja v2 se enlaza antes del último <style> del <head>: pierde "
            "la cascada y el rediseño sale a medias.",
        )

    def test_version_al_dia(self):
        """`?v=` tiene que ser el hash de la hoja (bump_versions.py)."""
        m = re.search(r'css/admin-panel-v2\.css\?v=([0-9a-f]{8})', self.html)
        self.assertIsNotNone(m, "el enlace no lleva ?v=<hash>")
        real = hashlib.sha256(HOJA.read_bytes()).hexdigest()[:8]
        self.assertEqual(
            m.group(1), real,
            "el ?v= de la hoja no es su hash: los teléfonos que ya abrieron el "
            "panel seguirán viendo el CSS viejo. Corre scripts/bump_versions.py.",
        )

    def test_la_hoja_no_va_en_el_bundle(self):
        """Va en APARTE, no en ORDEN: es CSS que la tienda no usa."""
        import sys
        sys.path.insert(0, str(ROOT / "scripts"))
        import build_css  # noqa: E402

        self.assertIn("admin-panel-v2.css", getattr(build_css, "APARTE", []),
                      "admin-panel-v2.css tiene que estar en APARTE de build_css.py "
                      "— en ORDEN se empaquetaría en bundle.css y cada visita a "
                      "la tienda lo descargaría sin usarlo.")
        self.assertNotIn("admin-panel-v2.css", build_css.ORDEN)


class MarcadoDeInicioTest(unittest.TestCase):
    def setUp(self):
        self.html = ADMIN.read_text(encoding="utf-8")
        self.vista = self.html.split('id="view-inicio"', 1)[-1].split('<!-- PRODUCTOS', 1)[0]

    def test_los_ids_de_inicio_siguen_en_el_marcado(self):
        faltan = [i for i in IDS_DE_INICIO if f'id="{i}"' not in self.vista]
        self.assertEqual(
            faltan, [],
            f"renderInicio() escribe en ids que ya no existen: {faltan} — el "
            f"bloque se queda vacío o en cero y nada lanza error.",
        )

    def test_las_tarjetas_llevan_a_pantallas_que_existen(self):
        """La flecha de cada tarjeta es una promesa: `go(x)` con `#view-x`.

        Los destinos viven en una constante (IR) y no sueltos por el arreglo de
        las tarjetas justo para poder comprobarlos aquí: `go('cliente')` con
        una letra de menos no falla, no hace nada.
        """
        m = re.search(r"const IR\s*=\s*\{([^}]*)\}", self.html, re.S)
        self.assertIsNotNone(m, "no encuentro la constante IR de los destinos de Inicio")
        destinos = set(re.findall(r":\s*'([a-z-]+)'", m.group(1)))
        self.assertTrue(destinos, "las tarjetas de Inicio perdieron su destino")
        for d in destinos:
            self.assertIn(f'id="view-{d}"', self.html,
                          f"la tarjeta de Inicio manda a «{d}» y #view-{d} no existe: "
                          f"tocarla no hace nada, y eso no se ve en ninguna consola.")

    def test_las_tarjetas_se_pueden_tocar(self):
        """Icono, flecha y destino: una tarjeta sin los tres es un dato mudo."""
        bloque = self.html.split("$('#inicio-kpis')", 1)[-1][:1200]
        for pieza in ('class="kpi-ico"', 'class="kpi-flecha"', "role=\"button\"",
                      "onclick=\"go('${ir}')\""):
            self.assertIn(pieza, bloque,
                          f"las tarjetas de Inicio perdieron {pieza}")

    def test_la_tarjeta_del_mes_sigue_hablando_de_la_ganancia(self):
        """Quien usa el panel es el gestor: lo grande es SU comisión.

        El valor del inventario ya estuvo ahí una vez y no es dinero suyo.
        """
        hero = self.vista.split('id="inicio-hero"', 1)[-1].split('<!-- 4 ·', 1)[0]
        self.assertIn("Mi ganancia · USD", hero)
        self.assertIn("Mi ganancia · MN", hero)
        self.assertNotIn("inventario", hero.lower())

    def test_la_bienvenida_no_es_una_cabecera_mas(self):
        """La pantalla se abre con la fecha y el saludo, no con «🏠 Inicio»."""
        self.assertIn('class="hx-hola"', self.vista)
        self.assertNotIn('class="ph"', self.vista.split('id="inicio-bienvenida"', 1)[0])


if __name__ == "__main__":
    unittest.main()
