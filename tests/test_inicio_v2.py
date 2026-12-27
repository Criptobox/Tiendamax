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

    def test_todos_los_botones_llevan_a_un_apartado_real(self):
        """Cada go('x') y cada pestaña data-view apunta a un #view-x que existe.

        Un destino que no existe no falla: simplemente no hace nada al tocarlo
        — el mismo silencio que el de la hoja sin enlazar. «herramientas» es
        la única excepción: ensureTab() la crea al arrancar.
        """
        codigo = re.sub(r"/\*.*?\*/", "", self.html, flags=re.S)
        codigo = "\n".join(re.sub(r"//.*$", "", l) for l in codigo.splitlines())
        destinos = (set(re.findall(r"go\('([\w-]+)'\)", codigo))
                    | set(re.findall(r'data-view="([\w-]+)"', codigo)))
        vistas = set(re.findall(r'id="view-([\w-]+)"', self.html))
        faltan = sorted(destinos - vistas - {"herramientas"})
        self.assertEqual(faltan, [], f"botones que no llevan a ningún apartado: {faltan}")

    def test_la_tarjeta_del_mes_sigue_hablando_de_la_ganancia(self):
        """Quien usa el panel es el gestor: lo grande es SU comisión.

        El valor del inventario ya estuvo ahí una vez y no es dinero suyo.
        """
        hero = self.vista.split('id="inicio-hero"', 1)[-1].split('<!-- 4 ·', 1)[0]
        self.assertIn("Mi ganancia · USD", hero)
        self.assertIn("Mi ganancia · MN", hero)
        self.assertNotIn("inventario", hero.lower())

    def test_sin_tarjeta_de_bienvenida(self):
        """El dueño la quitó (27/12): Inicio abre directo en Accesos rápidos.

        Y renderInicio() ya no escribe la fecha en ningún sitio: si quedara
        el `$('#inicio-fecha').textContent`, sería un TypeError en cada
        apertura porque el elemento ya no existe.
        """
        self.assertNotIn('hx-hola', self.vista)
        self.assertNotIn('id="inicio-bienvenida"', self.vista)
        self.assertNotIn('id="inicio-fecha"', self.vista)
        m = re.search(r"<!-- 1 · Accesos rápidos -->", self.vista)
        self.assertIsNotNone(m, "Inicio ya no abre en Accesos rápidos")
        self.assertNotIn('class="ph"', self.vista[:m.start()])
        self.assertNotIn("inicio-fecha", self.html)


class VistaPreviaEstaticaTest(unittest.TestCase):
    """La vista que el dueño abre desde GitHub, sin cuenta ni servidor.

    El 27/12 enseñó dos fallos que aquí se cierran:

    1. Los iconos `.tit-ico` salían GIGANTES: la maqueta copió la hoja v2 pero
       no la regla base que les da tamaño (vive en el <style> de admin.html),
       así que el SVG ocupaba su tamaño por defecto. La hoja v2 ahora trae el
       tamaño ella misma —no depende de que otra hoja se acuerde— y la maqueta
       también.
    2. Ningún botón hacía nada: la maqueta no traía ni una línea de JS. El
       dueño tocaba accesos y tarjetas y «no dejaba hacer nada». Cada botón
       lleva ahora un destino (`data-go`) o una acción (`data-act`), y hay
       un menú «Todo el panel» para navegar como en el panel de verdad.

    Y autocontenida: sin <link> a css/fonts.css, porque si el archivo se
    descarga solo y se abre en el teléfono, ese enlace se rompe y la vista
    sale con otra tipografía sin avisar.
    """

    PREVIA = ROOT / "preview-panel-estatico.html"

    def setUp(self):
        self.prev = self.PREVIA.read_text(encoding="utf-8")
        self.hoja = HOJA.read_text(encoding="utf-8")

    def test_los_iconos_de_titulo_tienen_tamano_en_la_hoja_v2(self):
        self.assertRegex(
            self.hoja,
            r"#view-inicio \.tit-ico\s*\{\s*width:\s*18px",
            "la hoja v2 no fija el tamaño de .tit-ico: si la regla base de "
            "admin.html se pierde o no se copia, los iconos salen gigantes.",
        )
        self.assertRegex(self.prev, r"\.tit-ico\{width:18px")

    def test_tarjetas_de_a_dos_como_en_la_foto(self):
        """En la foto del dueño las tarjetas de dato van de 2 en 2; a 6 en
        fila el texto se truncaba con «…» ($86.7 + $1,...)."""
        self.assertIn("grid-template-columns: repeat(2, minmax(0, 1fr))", self.hoja)
        self.assertNotIn("text-overflow: ellipsis; white-space: nowrap;\n}\n#view-inicio .kpi .sub {",
                         self.hoja)

    def test_la_previa_navega(self):
        """La navegación va por anclas (:target), no solo por JS.

        El 27/12 el dueño tocó los botones donde se abre la previa y no
        funcionó ninguno: si el visor no corre el script, un botón con
        onclick no hace nada. Un <a href="#view-vale"> funciona igual,
        porque lo muestra el CSS. El JS queda solo para lo que es estado
        (la agenda), nunca para llegar a una pantalla.
        """
        self.assertGreaterEqual(self.prev.count('href="#view-'), 12,
                                "la previa perdió enlaces a pantallas: botones muertos otra vez")
        self.assertIn(":target", self.prev)
        self.assertIn('id="view-vale"', self.prev)
        self.assertIn('id="menu-todo"', self.prev)
        for pieza in ('id="tb-menu"', 'id="btn-ver-todo"'):
            self.assertIn(pieza, self.prev, f"la previa perdió {pieza}")

    def test_el_boton_vale_abre_el_diseno_del_vale(self):
        """«Vale» tiene que enseñar el vale que ve el cliente, no una lista."""
        self.assertIn('href="#view-vale"', self.prev)
        vale = self.prev.split('id="view-vale"', 1)[-1].split('id="view-vender"', 1)[0]
        for pieza in ("TM-KMYF6Z", "TOTAL A PAGAR", "Pagar al recoger",
                      "$18 USD", "17.820 MN", "$9 c/u",
                      "Tasa del vale: 1 USD = 990 MN", "RECOGER EN", "VEDADO",
                      "Calle 21 / 14 y 16", "CONDICIONES DE PAGO",
                      "10 AM a 3 PM", "+53 5432 0170",
                      "Lo revisas antes de pagar"):
            self.assertIn(pieza, vale, f"al vale de la previa le falta: {pieza}")

    def test_todos_los_apartados_reales_estan_en_la_previa(self):
        """Conectar los botones a sus apartados: cada vista real del panel
        (salvo «soon», el cajón de «próximamente») tiene su vista en la previa,
        con cabecera .ph2 —icono en caja, titulo y acciones que enlazan—."""
        reales = ["agregar", "almacen", "analytics", "categorias", "clientes",
                  "combos", "comparar", "config", "inicio", "max", "productos",
                  "publicar", "qr", "radar", "reservas", "tarjetas", "ventas"]
        for v in reales:
            self.assertIn(f'id="view-{v}"', self.prev, f"la previa no tiene el apartado {v}")
        self.assertGreaterEqual(self.prev.count('class="ph2"'), 19,
                                "algún apartado perdió su cabecera .ph2")

    def test_los_bloques_de_abajo_no_se_truncan(self):
        """«Estación de…» era el nombre cortado: ahora envuelve en dos renglones
        (.hx-top-*) y la comisión de Actividad va en pastilla (.hx-act-*)."""
        admin = ADMIN.read_text(encoding="utf-8")
        for pieza in ('class="hx-top-fila"', 'class="hx-act-fila"', 'class="graf-tag'):
            self.assertIn(pieza, admin)
            self.assertIn(pieza, self.prev)
        self.assertIn("Estación de carga portátil BLUETTI AC180", self.prev)
        self.assertEqual(self.prev.count('class="hx-act-fila"'), 3)

    def test_la_v3_pule_productos_y_ventas(self):
        """La v3 es un archivo NUEVO a proposito: si el dueno dice «sigue todo
        igual», casi siempre es la cache del enlace anterior. Ruta nueva,
        version visible en el aviso, y dentro: Productos con tarjetas y
        Ventas con resumen, filtros e historial."""
        v3 = ROOT / "preview-panel-v3.html"
        self.assertTrue(v3.exists(), "falta preview-panel-v3.html")
        prev = v3.read_text(encoding="utf-8")
        self.assertIn("Vista previa v3", prev)
        self.assertGreaterEqual(prev.count('class="pv-prod"'), 4)
        self.assertIn("Estación de carga portátil BLUETTI AC180", prev)
        self.assertIn("Agotado", prev)
        ventas = prev.split('id="view-ventas"', 1)[-1].split('id="view-clientes"', 1)[0]
        for pieza in ("TU GANANCIA", "POR COBRAR AL DUEÑO", "Ver vale", "Pagada", "Por cobrar"):
            self.assertIn(pieza, ventas, f"a Ventas (v3) le falta: {pieza}")
        # Y la hoja v2 pule las tarjetas reales de ambos apartados.
        hoja = HOJA.read_text(encoding="utf-8")
        self.assertIn("#view-productos .pcard", hoja)
        self.assertIn("#view-ventas .vh-item", hoja)

    def test_la_v4_trae_todos_los_apartados_del_original(self):
        """La v4 replica el menu «Todo el panel» del original (grupos Dia a
        dia / Catalogo / Clientes y pedidos / Mercado / Ajustes / Mas) y trae
        las vistas que faltaban: Herramientas (ensureTab la crea en el panel
        real) y Sin datos todavia (view-soon). Cada apartado real tiene su
        vista para poder ir redisennandolo."""
        v4 = ROOT / "preview-panel-v4.html"
        self.assertTrue(v4.exists(), "falta preview-panel-v4.html")
        prev = v4.read_text(encoding="utf-8")
        self.assertIn("Vista previa v4", prev)
        reales = ["agregar", "almacen", "analytics", "categorias", "clientes",
                  "combos", "comparar", "config", "herramientas", "inicio",
                  "max", "productos", "publicar", "qr", "radar", "reservas",
                  "soon", "tarjetas", "ventas"]
        for v in reales:
            self.assertIn(f'id="view-{v}"', prev, f"a la v4 le falta el apartado {v}")
        for grupo in ("Día a día", "Catálogo", "Clientes y pedidos", "Mercado", "Ajustes", "Más"):
            self.assertIn(grupo, prev, f"al menu de la v4 le falta el grupo {grupo}")
        self.assertGreaterEqual(prev.count('class="mnu-t2"'), 22)
        self.assertIn("Importar / Exportar CSV", prev)
        self.assertIn("sin inventar nada", prev)

    def test_la_v5_es_el_redisenio_completo_desde_el_original(self):
        """La v5 rediseña TODOS los apartados del admin original (el adjunto
        del dueño: mismas 18 vistas + herramientas) con sus campos y botones
        reales, y ya no inventa secciones: ni Vender ni Avisos como vistas
        propias — en el original Vender es el formulario de Ventas y los
        avisos viven en Clientes. El menu replica GRUPOS tal cual (19)."""
        v5 = ROOT / "preview-panel-v5.html"
        self.assertTrue(v5.exists(), "falta preview-panel-v5.html")
        prev = v5.read_text(encoding="utf-8")
        self.assertIn("Vista previa v5", prev)
        self.assertNotIn('id="view-vender"', prev)
        self.assertNotIn('id="view-avisos"', prev)
        self.assertNotIn('href="#view-vender"', prev)
        self.assertNotIn('href="#view-avisos"', prev)
        reales = ["agregar", "almacen", "analytics", "categorias", "clientes",
                  "combos", "comparar", "config", "herramientas", "inicio",
                  "max", "productos", "publicar", "qr", "radar", "reservas",
                  "soon", "tarjetas", "vale", "ventas"]
        for v in reales:
            self.assertIn(f'id="view-{v}"', prev, f"a la v5 le falta el apartado {v}")
        self.assertEqual(prev.count('class="mnu-t2"'), 19,
                         "el menu de la v5 debe ser el GRUPOS del original (19)")
        # Campos/botones fieles al original, uno por apartado
        for txt in ("Plan de hoy", "Por contactar hoy", "Fuentes",
                    "Encender y ordenar", "Se guarda: 24 horas",
                    "Oferta del día", "Toda la tienda", "si les sirvió",
                    "Guardar y buscar precios", "Tasa MN (base elTOQUE)",
                    "Guardar y publicar producto", "Comparar con la principal",
                    "Importar / Exportar CSV", "sin inventar nada",
                    "Registrar venta", "Utilidades"):
            self.assertIn(txt, prev, f"falta en la v5: {txt}")

    def test_la_v6_pule_publicar_y_agregar_y_arregla_la_bulkbar(self):
        """Pulido uno por uno (orden del menu): Publicar por dentro con el
        plan de hoy por canal, Se ven y nadie los pide, Fuentes, grupos de
        Facebook, compartir por producto, asistente 3 redes, plantillas,
        historial (21 dias) y banners. Agregar con foto/IA, vista del
        cliente, precio/stock, comision y tramos. La barra de seleccion
        masiva va en Productos, no en Publicar (error de la v5)."""
        v6 = ROOT / "preview-panel-v6.html"
        self.assertTrue(v6.exists(), "falta preview-panel-v6.html")
        prev = v6.read_text(encoding="utf-8")
        self.assertIn("Vista previa v6", prev)
        ini_p = prev.index('id="view-publicar"')
        ini_prod = prev.index('id="view-productos"')
        seg_pub = prev[ini_p:ini_prod]
        seg_prod = prev[ini_prod:prev.index('id="view-ventas"')]
        self.assertNotIn("0 seleccionados", seg_pub, "la bulkbar no va en Publicar")
        self.assertIn("0 seleccionados", seg_prod, "la bulkbar va en Productos")
        for txt in ("Hoy toca publicar", "Falta en Facebook y Revolico",
                    "No está en ningún canal", "Se ven y nadie los pide",
                    "Qué canal te trae ventas", "Mis grupos de Facebook",
                    "Compartir por producto", "Publicar en 3 redes",
                    "Tú pegas", "Plantillas de texto",
                    "Llevan 21 días o más sin publicar",
                    "Banners de la portada", "Oferta del día",
                    "Así lo va a ver el cliente", "Precios por cantidad",
                    "Sugerir con IA", "Analizar foto y completar",
                    "Guardar y publicar producto", "Suelta la foto aquí"):
            self.assertIn(txt, prev, f"falta en la v6: {txt}")
        self.assertGreaterEqual(prev.count('class="pub-card"'), 5)
        self.assertGreaterEqual(prev.count("pub-chan "), 10)

    def test_la_previa_no_trae_bienvenida(self):
        self.assertNotIn("hx-hola", self.prev)
        self.assertNotIn("inicio-bienvenida", self.prev)

    def test_la_previa_es_un_solo_archivo(self):
        self.assertNotIn('<link rel="stylesheet" href="css/', self.prev,
                         "la vista previa depende de otro archivo: al bajarla sola se rompe")
        self.assertIn("<script>", self.prev)


if __name__ == "__main__":
    unittest.main()
