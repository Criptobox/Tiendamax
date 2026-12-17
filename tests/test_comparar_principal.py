"""La comparación con la tienda principal (scripts/comparar_principal.py).

Los productos de TiendaMax son de otra tienda. Esta comparación es la única
forma de enterarse de que la principal subió un precio, repuso algo o sacó un
producto nuevo — y por eso mismo sus fallos son todos del tipo caro: nada da
error, la pantalla se pinta perfecta, y lo que sale mal es el catálogo real.

Lo que se protege aquí:

  · **La moneda de la comisión.** Es lo más importante de todo el fichero.
    1500 MN y $1,80 son casi el mismo dinero (1500 ÷ 687 ≈ $2,18). Comparados
    como números sueltos dan 7 diferencias enormes donde solo hay 1, y cada
    una lleva un botón que cambia una comisión que estaba bien. Ya pasó una
    vez leyendo la comisión de la Linterna como $1500 en vez de 1500 MN.
  · **Que `gestores` y `vales` no salgan del fichero de la principal.** Su
    data.json trae las claves de los 50 gestores y el nombre, teléfono, carné
    y dirección de los clientes de 427 vales. Nada de eso tiene por qué
    acabar en este repositorio, que es público.
  · **Que la primera corrida no avise de 108 «reposiciones».** Un producto
    que aparece por primera vez con stock no es una reposición.
  · **Que un fallo de red no borre el catálogo.** Un fichero vacío deja la
    pantalla diciendo «no te falta nada», que es exactamente lo contrario de
    la verdad y no se distingue de estar al día.
"""

import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

RAIZ = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "comparar_principal", RAIZ / "scripts" / "comparar_principal.py")
cp = importlib.util.module_from_spec(_spec)
sys.modules["comparar_principal"] = cp
_spec.loader.exec_module(cp)


class ComisionTest(unittest.TestCase):
    """La moneda decide si dos comisiones se pueden comparar siquiera."""

    def test_lee_la_moneda_del_texto(self):
        self.assertEqual(("USD", 10.0), self._vm({"comision": "$10 USD"}))
        self.assertEqual(("MN", 1500.0), self._vm({"comision": "1500 MN"}))

    def test_el_campo_manda_sobre_un_texto_sin_moneda(self):
        c = cp.comision_de({"comision": "1500", "comisionMoneda": "MN"})
        self.assertEqual(("MN", 1500.0, True), (c["moneda"], c["valor"], c["fiable"]))

    def test_sin_moneda_por_ningun_lado_se_deduce_por_tamaño(self):
        # Los dos catálogos separan sin ambigüedad: en USD nadie pasa de 35,
        # en MN nadie baja de 1000. 14 productos propios no declaran moneda.
        self.assertEqual("USD", cp.comision_de({"comision": 10})["moneda"])
        self.assertEqual("MN", cp.comision_de({"comision": 1500})["moneda"])

    def test_si_las_dos_fuentes_se_contradicen_NO_es_fiable(self):
        # Caso real: 3 productos con "$3 USD" y comisionMoneda "MN".
        c = cp.comision_de({"comision": "$3 USD", "comisionMoneda": "MN"})
        self.assertFalse(c["fiable"], "una comisión con dos monedas distintas no se puede comparar")
        self.assertIn("MN", c["porque"])

    def test_una_comision_imposible_NO_es_fiable(self):
        # Caso real: "$1000 USD" sobre un producto de $20.
        c = cp.comision_de({"comision": "$1000 USD", "comisionMoneda": "USD",
                            "precioActual": 20})
        self.assertFalse(c["fiable"])

    def test_una_comision_mayor_que_el_precio_NO_es_fiable(self):
        c = cp.comision_de({"comision": "$40 USD", "comisionMoneda": "USD",
                            "precioActual": 30})
        self.assertFalse(c["fiable"], "nadie paga de comisión más de lo que cobra")

    def test_una_comision_normal_si_es_fiable(self):
        for crudo, moneda, precio in (("$10 USD", "USD", 80), ("1500 MN", "MN", 25),
                                      ("$5 USD", "USD", 30)):
            c = cp.comision_de({"comision": crudo, "comisionMoneda": moneda,
                                "precioActual": precio})
            self.assertTrue(c["fiable"], f"{crudo} sobre ${precio} debería ser fiable")

    def test_sin_comision_no_inventa_una(self):
        c = cp.comision_de({"comision": ""})
        self.assertIsNone(c["valor"])
        self.assertTrue(c["fiable"], "no tener comisión no es un dato dudoso")

    def _vm(self, p):
        c = cp.comision_de(p)
        return (c["moneda"], c["valor"])


class PrecioTest(unittest.TestCase):
    """El precio se lee como lo lee la propia página de la principal.

    Guarda el precio DOS veces —`precio`, un texto («$115», «280 cup»), y
    `precioActual`, un número— y en 12 de sus 108 productos no coinciden. Su
    catálogo pinta `precio` (buildCatalogHTML, en su app.js), así que ese es
    el que ve cualquiera que abra la página. Leyendo el número, la pantalla
    decía que un cargador VEVOR costaba $145 mientras la página de la
    principal, abierta al lado, decía $125.
    """

    def test_manda_el_texto_que_pinta_su_pagina(self):
        p = cp.precio_de({"precio": "$115", "precioActual": 130})
        self.assertEqual(115.0, p["valor"])
        self.assertEqual(130.0, p["otro"], "el número que discrepa se conserva para poder enseñarlo")

    def test_sin_texto_se_usa_el_numero(self):
        self.assertEqual(80.0, cp.precio_de({"precioActual": 80})["valor"])

    def test_cuando_coinciden_no_hay_nada_que_avisar(self):
        self.assertIsNone(cp.precio_de({"precio": "$80 USD", "precioActual": 80})["otro"])

    def test_280_cup_no_son_280_dolares(self):
        # Caso real: «Cable de red categoría 6». Salía en la pantalla como
        # $280 —encabezando la lista de lo que falta por subir— cuando son
        # unos 4 dólares. Es el error de la Linterna, en el precio.
        p = cp.precio_de({"precio": "280 cup", "precioActual": 280})
        self.assertEqual("MN", p["moneda"])
        self.assertIsNone(p["otro"], "en monedas distintas, el otro número no es comparable")

    def test_lo_normal_es_USD(self):
        self.assertEqual("USD", cp.precio_de({"precio": "$45", "precioActual": 45})["moneda"])


class NoSeLlevaNadaDeLosClientesTest(unittest.TestCase):
    """De data.json solo salen productos, categorías y — de `vales` — cuánto
    hay comprometido por producto, como un entero suelto. Nada de nombre,
    teléfono, carné, dirección ni ids de vale sale nunca."""

    PAYLOAD = {
        "productos": [{"id": 1, "nombre": "Router", "precioActual": 50, "stock": 2,
                       "catId": 10, "comision": "$5 USD", "comisionMoneda": "USD"}],
        "categorias": [{"id": 10, "name": "Wifi"}],
        "gestores": [{"id": 7, "name": "Alguien", "password": "loquesea"}],
        # Vale con reserva activa (pending + reservado) que se come las 2
        # unidades del Router — y con los cinco campos de un cliente real,
        # para probar que ninguno sobrevive al `stock` que se escribe.
        "vales": [{"id": 999, "valeNum": "A-42", "status": "pending", "reservado": True,
                   "cliente": "Una persona", "telefono": "5350000000",
                   "carnet": "00000000000", "direccion": "Una calle",
                   "valeProductos": [{"id": 1, "qty": 2, "name": "Router de alguien"}]}],
    }

    def _descargar(self):
        crudo = json.dumps(self.PAYLOAD).encode()

        class Resp:
            def read(self_inner):
                return crudo
            def __enter__(self_inner):
                return self_inner
            def __exit__(self_inner, *a):
                return False

        with mock.patch.object(cp.urllib.request, "urlopen", return_value=Resp()):
            return cp.descargar("https://ejemplo.invalid/data.json")

    def test_solo_devuelve_productos(self):
        filas = self._descargar()
        self.assertEqual(1, len(filas))
        texto = json.dumps(filas, ensure_ascii=False)
        for prohibido in ("password", "carnet", "direccion", "telefono",
                          "loquesea", "Una persona", "5350000000",
                          "999", "A-42", "Router de alguien"):
            self.assertNotIn(prohibido, texto,
                             f"'{prohibido}' viene de gestores/vales y no puede salir de descargar()")

    def test_lo_reservado_en_vales_se_resta_del_stock(self):
        # El almacén dice 2, pero un vale pendiente ya se comprometió las 2:
        # disponible de verdad es 0, no 2. Sin esto, "La principal repuso"
        # ofrecía subir stock que ya tenía dueño.
        fila = self._descargar()[0]
        self.assertEqual(0, fila["stock"],
                         "un vale con reserva activa debe restarse del stock físico")

    def test_traduce_el_catId_a_nombre_de_categoria(self):
        # Sin esto la categoría llega vacía en los 108 productos y el botón
        # "Rellenar" deja el formulario sin un campo que es obligatorio.
        self.assertEqual("Wifi", self._descargar()[0]["categoria"])

    def test_el_script_no_nombra_gestores_para_nada(self):
        fuente = (RAIZ / "scripts" / "comparar_principal.py").read_text(encoding="utf-8")
        codigo = "\n".join(l for l in fuente.splitlines()
                           if not l.lstrip().startswith("#"))
        # Se mira el código, no los comentarios: la explicación de por qué no
        # se toca tiene que poder escribirse.
        cuerpo = codigo.split('"""', 2)[-1]
        for clave in ('"gestores"', "'gestores'"):
            self.assertNotIn(clave, cuerpo,
                             f"el script no debe leer {clave} de data.json")

    def test_solo_una_funcion_lee_la_clave_vales(self):
        """`vales` sí se lee (para saber cuánto está comprometido), pero solo
        `_reservado_por_producto` puede indexar esa clave — así, aunque
        alguien añada código nuevo en otra función, no puede acceder a los
        vales por accidente sin que este test se dé cuenta."""
        import ast
        fuente = (RAIZ / "scripts" / "comparar_principal.py").read_text(encoding="utf-8")
        arbol = ast.parse(fuente)
        padres = {}
        for nodo in ast.walk(arbol):
            for hijo in ast.iter_child_nodes(nodo):
                padres[hijo] = nodo

        def funcion_de(nodo):
            while nodo in padres:
                nodo = padres[nodo]
                if isinstance(nodo, ast.FunctionDef):
                    return nodo.name
            return None

        permitidas = {"_reservado_por_producto"}
        usos = []
        for nodo in ast.walk(arbol):
            es_clave_vales = isinstance(nodo, ast.Constant) and nodo.value == "vales"
            if not es_clave_vales:
                continue
            padre = padres.get(nodo)
            es_indexado = (
                (isinstance(padre, ast.Subscript))
                or (isinstance(padre, ast.Call) and isinstance(padre.func, ast.Attribute)
                    and padre.func.attr == "get" and padre.args and padre.args[0] is nodo)
            )
            if es_indexado:
                usos.append(funcion_de(nodo))
        self.assertTrue(usos, "se esperaba al menos un acceso a data['vales']/.get('vales')")
        for f in usos:
            self.assertIn(f, permitidas,
                f"solo _reservado_por_producto debería leer la clave 'vales', también la lee {f}")


class SinValesSeAvisaTest(unittest.TestCase):
    """La principal dejó de publicar `vales` y la resta de lo reservado se
    quedó en 0 en silencio: el stock volvió a ser el del almacén. Ahora se
    sabe, se marca en el fichero y se avisa una vez, no cada 20 minutos."""

    def _descargar(self, payload):
        crudo = json.dumps(payload).encode()

        class Resp:
            def read(self_inner):
                return crudo
            def __enter__(self_inner):
                return self_inner
            def __exit__(self_inner, *a):
                return False

        info = {}
        with mock.patch.object(cp.urllib.request, "urlopen", return_value=Resp()):
            filas = cp.descargar("https://ejemplo.invalid/data.json", info=info)
        return filas, info

    def test_con_vales_hay_reservas(self):
        _, info = self._descargar(NoSeLlevaNadaDeLosClientesTest.PAYLOAD)
        self.assertIs(True, info["reservas"])

    def test_sin_vales_no_se_sabe_lo_reservado(self):
        payload = {k: v for k, v in NoSeLlevaNadaDeLosClientesTest.PAYLOAD.items() if k != "vales"}
        filas, info = self._descargar(payload)
        self.assertIs(False, info["reservas"])
        self.assertEqual(2, filas[0]["stock"], "sin vales, el stock es el del almacén")

    def test_la_marca_sola_tambien_se_escribe(self):
        # Mismos productos, pero ahora sin reservas: si escribir() solo
        # mirara la lista, la marca no llegaría nunca al panel.
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "x.json"
            base = {"actualizado": "a", "total": 1, "productos": [{"id": "1"}]}
            self.assertTrue(cp.escribir(ruta, base, "productos"))
            self.assertFalse(cp.escribir(ruta, {**base, "actualizado": "b"}, "productos"),
                             "que el reloj avance no es un cambio")
            self.assertTrue(cp.escribir(ruta, {**base, "reservasDesconocidas": True}, "productos"))
            self.assertTrue(cp.reservas_desconocidas_antes(ruta))

    def test_el_aviso_va_solo_al_cambiar_de_estado(self):
        payload = {k: v for k, v in NoSeLlevaNadaDeLosClientesTest.PAYLOAD.items() if k != "vales"}
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            aviso = tmp / "aviso.txt"
            parches = [mock.patch.object(cp, "SALIDA", tmp / "cat.json"),
                       mock.patch.object(cp, "FICHAS", tmp / "fichas.json"),
                       mock.patch.object(cp, "MIOS", tmp / "no-existe.json"),
                       mock.patch.object(cp, "avisar", return_value=False),
                       mock.patch.dict(cp.os.environ, {"AVISO_TELEGRAM": str(aviso)})]
            for p in parches:
                p.start()
            try:
                def correr():
                    filas, info = self._descargar(payload)
                    with mock.patch.object(cp, "descargar",
                                           side_effect=lambda **kw: (kw["info"].update(info), filas)[1]):
                        cp.main()
                    return aviso.read_text(encoding="utf-8")
                self.assertIn("dejó de publicar sus vales", correr())
                self.assertNotIn("vales", correr(), "la segunda vez ya está dicho")
                payload = NoSeLlevaNadaDeLosClientesTest.PAYLOAD
                self.assertIn("vuelve a publicar sus vales", correr())
            finally:
                for p in parches:
                    p.stop()


class ReservadoPorValesTest(unittest.TestCase):
    """_reservado_por_producto y normalizar(): la misma cuenta que hace la
    propia app de la principal (_valeReservaActiva/_valeDescontoStock en su
    app.js), replicada aquí para que "disponible" signifique lo mismo en las
    dos tiendas."""

    def test_vale_pendiente_y_marcado_reserva(self):
        datos = {"vales": [{"status": "pending", "reservado": True,
                             "valeProductos": [{"id": 5, "qty": 3}]}]}
        self.assertEqual({"5": 3}, cp._reservado_por_producto(datos))

    def test_vale_pendiente_sin_marcar_no_reserva(self):
        # A diferencia de 'assigned', un 'pending' necesita reservado=True:
        # todavía nadie prometió esa mercancía en concreto.
        datos = {"vales": [{"status": "pending", "reservado": False,
                             "valeProductos": [{"id": 5, "qty": 3}]}]}
        self.assertEqual({}, cp._reservado_por_producto(datos))

    def test_vale_asignado_reserva_aunque_nadie_marco_la_casilla(self):
        # v104 de la principal: el vale salió con el mensajero, la mercancía
        # ya no está en el almacén aunque el stock no se haya descontado.
        datos = {"vales": [{"status": "assigned", "reservado": False,
                             "valeProductos": [{"id": 5, "qty": 1}]}]}
        self.assertEqual({"5": 1}, cp._reservado_por_producto(datos))

    def test_vale_confirmado_no_reserva(self):
        # Confirmado ya descontó el almacén de verdad: `stock` ya lo refleja,
        # así que contarlo aquí también sería restarlo dos veces.
        datos = {"vales": [{"status": "confirmed", "reservado": True,
                             "valeProductos": [{"id": 5, "qty": 4}]}]}
        self.assertEqual({}, cp._reservado_por_producto(datos))

    def test_vale_confirmado_y_unido_a_otro_no_reserva(self):
        # unidoA hace que _vale_descuenta_stock dé False (un vale unido nunca
        # descuenta), pero eso solo importa para el primer camino de
        # _vale_reserva_activa (el de 'assigned'); con status='confirmed' el
        # vale sigue sin contar, como cualquier confirmado.
        datos = {"vales": [{"status": "confirmed", "unidoA": 1, "reservado": True,
                             "valeProductos": [{"id": 5, "qty": 1}]}]}
        self.assertEqual({}, cp._reservado_por_producto(datos))

    def test_vale_asignado_y_unido_a_otro_reserva_igual(self):
        # Fiel a _valeReservaActiva tal cual: el camino de 'assigned' no mira
        # unidoA, así que un vale unido que sigue "de camino" también aparta
        # su mercancía — igual que en la app de la principal.
        datos = {"vales": [{"status": "assigned", "unidoA": 1,
                             "valeProductos": [{"id": 5, "qty": 1}]}]}
        self.assertEqual({"5": 1}, cp._reservado_por_producto(datos))

    def test_suma_varios_vales_del_mismo_producto(self):
        datos = {"vales": [
            {"status": "pending", "reservado": True, "valeProductos": [{"id": 5, "qty": 2}]},
            {"status": "assigned", "reservado": False, "valeProductos": [{"id": 5, "qty": 1}]},
        ]}
        self.assertEqual({"5": 3}, cp._reservado_por_producto(datos))

    def test_reservado_manual_del_producto_tambien_se_resta(self):
        # `reserved` es el número suelto que el admin de la principal aparta
        # a mano (🔐), sin vale detrás. Sin datos de nadie: se lee igual que
        # el stock o el precio.
        fila = cp.normalizar({"id": 1, "nombre": "X", "stock": 10, "reserved": 4}, {}, reservado=0)
        self.assertEqual(6, fila["stock"])

    def test_manual_y_por_vales_se_suman(self):
        fila = cp.normalizar({"id": 1, "nombre": "X", "stock": 10, "reserved": 4}, {}, reservado=3)
        self.assertEqual(3, fila["stock"])

    def test_disponible_nunca_baja_de_cero(self):
        fila = cp.normalizar({"id": 1, "nombre": "X", "stock": 2, "reserved": 5}, {}, reservado=10)
        self.assertEqual(0, fila["stock"])


class AgotarMiosTest(unittest.TestCase):
    """agotar_mios: lo que la principal ya no puede servir se agota en mi web
    sin esperar al panel. Caso real: la principal tenía sus 4 «Nanostation
    m5» reservadas y mi «NanoStation M5 Internacional» seguía a la venta con 7."""

    def test_enlazado_a_mano_y_sin_disponible_se_agota(self):
        pri = [{"id": "p1", "nombre": "Nanostation m5", "stock": 0}]
        mios = [{"id": 9, "nombre": "NanoStation M5 Internacional", "stock": 7}]
        fuera = cp.agotar_mios(pri, mios, {"p1": "9"})
        self.assertEqual([9], [p["id"] for p in fuera])

    def test_si_la_principal_tiene_no_se_toca(self):
        pri = [{"id": "p1", "nombre": "X", "stock": 3}]
        mios = [{"id": 9, "nombre": "Mío", "stock": 7}]
        self.assertEqual([], cp.agotar_mios(pri, mios, {"p1": "9"}))

    def test_ya_agotado_no_se_vuelve_a_tocar(self):
        pri = [{"id": "p1", "nombre": "X", "stock": 0}]
        mios = [{"id": 9, "nombre": "Mío", "stock": 0}]
        self.assertEqual([], cp.agotar_mios(pri, mios, {"p1": "9"}))

    def test_si_una_de_sus_dos_parejas_tiene_no_se_agota(self):
        # La principal repite productos («Sistema de Alarma» dos veces): si
        # una de las dos filas tiene, el mío se puede vender.
        pri = [{"id": "a", "nombre": "Alarma", "stock": 0},
               {"id": "b", "nombre": "ALARMA", "stock": 2}]
        mios = [{"id": 9, "nombre": "KIT alarma", "stock": 3}]
        self.assertEqual([], cp.agotar_mios(pri, mios, {"a": "9", "b": "9"}))

    def test_por_mismo_id_y_por_nombre_identico(self):
        pri = [{"id": "5", "nombre": "Router", "stock": 0},
               {"id": "p7", "nombre": "Switch de 5 Puertos", "stock": 0}]
        mios = [{"id": 5, "nombre": "Otro nombre", "stock": 2},
                {"id": 70, "nombre": "🌐 Switch de 5 puertos", "stock": 4}]
        self.assertEqual({5, 70}, {p["id"] for p in cp.agotar_mios(pri, mios, {})})

    def test_un_nombre_parecido_no_es_el_mismo_producto(self):
        # m2 no es m5: sin enlace ni nombre idéntico, no se toca.
        pri = [{"id": "p1", "nombre": "Nanostation m2", "stock": 0}]
        mios = [{"id": 9, "nombre": "Nanostation m5", "stock": 7}]
        self.assertEqual([], cp.agotar_mios(pri, mios, {}))

    def test_las_lapidas_no_enlazan(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "m.json"
            f.write_text(json.dumps({"marcas": {
                "p1": {"ts": 1, "mio": "9"},
                "p2": {"ts": 2, "borrado": True, "mio": "8"},
                "p3": {"ts": 3, "oculto": True}}}), encoding="utf-8")
            self.assertEqual({"p1": "9"}, cp.leer_enlaces(f))


class ReposicionesTest(unittest.TestCase):
    def test_un_producto_nuevo_no_es_una_reposicion(self):
        # Si lo fuera, la primera corrida avisaría de 108 reposiciones y el
        # aviso quedaría desacreditado desde el primer día.
        ahora = [{"id": "1", "nombre": "Nuevo", "stock": 5}]
        self.assertEqual([], cp.reposiciones({}, ahora))

    def test_de_cero_a_con_stock_si_lo_es(self):
        antes = {"1": {"id": "1", "nombre": "X", "stock": 0}}
        ahora = [{"id": "1", "nombre": "X", "stock": 3}]
        self.assertEqual(["1"], [f["id"] for f in cp.reposiciones(antes, ahora)])

    def test_seguir_con_stock_no_es_una_reposicion(self):
        antes = {"1": {"id": "1", "stock": 3}}
        self.assertEqual([], cp.reposiciones(antes, [{"id": "1", "nombre": "X", "stock": 5}]))

    def test_agotarse_tampoco(self):
        antes = {"1": {"id": "1", "stock": 4}}
        self.assertEqual([], cp.reposiciones(antes, [{"id": "1", "nombre": "X", "stock": 0}]))


class SoloAvisaDeLoQueNoTengoTest(unittest.TestCase):
    """Que la principal reponga algo que yo ya vendo no es noticia."""

    VUELTOS = [{"id": "1", "nombre": "Router"}, {"id": "2", "nombre": "Batería"},
               {"id": "3", "nombre": "Cámara"}]

    def test_filtra_los_que_ya_tengo_con_stock(self):
        mio = [{"id": 1, "nombre": "Router", "stock": 7},
               {"id": 2, "nombre": "Batería", "stock": 0}]
        fuera = cp.mios_agotados(mio, self.VUELTOS)
        self.assertEqual(["2", "3"], sorted(f["id"] for f in fuera),
                         "solo interesan los que tengo agotados o no tengo")

    def test_empareja_por_nombre_cuando_el_id_no_coincide(self):
        # Un producto subido a mano coge un id nuevo; sin esto saldría como si
        # faltara y como si hiciera falta reponerlo.
        mio = [{"id": 999, "nombre": "  RÓUTER  ", "stock": 4}]
        fuera = cp.mios_agotados(mio, [{"id": "1", "nombre": "Router"}])
        self.assertEqual([], fuera, "el nombre normalizado debería haberlo emparejado")


class PartirElFicheroTest(unittest.TestCase):
    """Las descripciones van aparte porque el móvil está en Cuba."""

    PRODUCTOS = [
        {"id": "1", "nombre": "Tengo este", "descripcion": "x" * 900, "stock": 1},
        {"id": "2", "nombre": "Me falta este", "descripcion": "y" * 900, "stock": 1},
    ]

    def test_el_catalogo_ligero_no_lleva_descripciones(self):
        ligero, _ = cp.partir(self.PRODUCTOS, [{"id": "1", "nombre": "Tengo este"}])
        self.assertTrue(all("descripcion" not in p for p in ligero))
        self.assertEqual(2, len(ligero), "el catálogo ligero los lleva todos")

    def test_las_fichas_solo_de_los_que_me_faltan(self):
        _, fichas = cp.partir(self.PRODUCTOS, [{"id": "1", "nombre": "Tengo este"}])
        self.assertEqual(["2"], list(fichas),
                         "la descripción de un producto que ya tengo no la usa nadie")


class NoBorrarLoQueYaHayTest(unittest.TestCase):
    """Que la principal esté caída no puede dejar la pantalla en blanco."""

    def test_si_falla_la_descarga_el_fichero_se_queda_como_estaba(self):
        salida = RAIZ / "principal-catalogo.json"
        antes = salida.read_bytes() if salida.exists() else None
        with mock.patch.object(cp, "descargar", side_effect=OSError("sin red")):
            self.assertEqual(0, cp.main(), "un fallo de red no debe tumbar el cron")
        despues = salida.read_bytes() if salida.exists() else None
        self.assertEqual(antes, despues)

    def test_un_catalogo_vacio_tampoco_lo_pisa(self):
        salida = RAIZ / "principal-catalogo.json"
        antes = salida.read_bytes() if salida.exists() else None
        with mock.patch.object(cp, "descargar", return_value=[]):
            self.assertEqual(0, cp.main())
        despues = salida.read_bytes() if salida.exists() else None
        self.assertEqual(antes, despues,
                         "0 productos es un fallo de la principal, no un catálogo vacío")


class LaPantallaEnNavegadorTest(unittest.TestCase):
    """tests/comparar_check.mjs.

    El script solo baja el catálogo; quién sale en cada lista, con qué botón y
    con qué número lo decide el navegador cruzándolo con PRODUCTOS. La regla
    de la moneda vive ahí, y leyendo admin.html no se distingue de estar rota.
    """

    def test_la_pantalla_se_comporta(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node no está disponible en este entorno")
        r = subprocess.run([node, str(RAIZ / "tests" / "comparar_check.mjs")],
                           cwd=str(RAIZ), capture_output=True, text=True, timeout=300)
        self.assertEqual(0, r.returncode, "\n" + (r.stderr or r.stdout).strip())


class ElFicheroPublicadoTest(unittest.TestCase):
    """El catálogo que hay en el repo ahora mismo."""

    @classmethod
    def setUpClass(cls):
        p = RAIZ / "principal-catalogo.json"
        if not p.exists():
            raise unittest.SkipTest("todavía no se ha generado principal-catalogo.json")
        cls.datos = json.loads(p.read_text(encoding="utf-8"))

    def test_no_contiene_nada_de_los_clientes_de_la_principal(self):
        texto = json.dumps(self.datos, ensure_ascii=False).lower()
        for prohibido in ("carnet", "password", "direccion", "gestorid", "valenum"):
            self.assertNotIn(prohibido, texto)

    def test_cada_comision_declara_su_moneda(self):
        for p in self.datos["productos"]:
            if p.get("comision") is not None:
                self.assertIn(p.get("comisionMoneda"), ("USD", "MN"),
                              f"{p['nombre']}: una comisión sin moneda no se puede comparar")

    def test_cada_precio_declara_su_moneda(self):
        for p in self.datos["productos"]:
            self.assertIn(p.get("precioMoneda"), ("USD", "MN"),
                          f"{p['nombre']}: un precio sin moneda se lee como dólares")

    def test_los_precios_son_los_que_ensena_su_pagina(self):
        # Comprobación contra el catálogo real: el cargador VEVOR que motivó
        # todo esto. Si vuelve a salir a $145, se está leyendo precioActual.
        v = [p for p in self.datos["productos"] if "VEVOR" in p["nombre"] and "35A" in p["nombre"]]
        if not v:
            self.skipTest("ese producto ya no está en la principal")
        # Su página enseña hoy $115 (precio) y el import viejo trae $145
        # (precioActual). No se fija el $115: el precio puede cambiar; lo
        # que no puede volver es leer el número viejo del import.
        self.assertNotEqual(145.0, v[0]["precio"],
                            "se está leyendo precioActual, el número viejo del import")
        if v[0].get("precioOtro") is not None:
            self.assertEqual(145.0, v[0]["precioOtro"])

    def test_pesa_poco_porque_lo_abre_un_movil_en_cuba(self):
        kb = (RAIZ / "principal-catalogo.json").stat().st_size / 1024
        self.assertLess(kb, 60, f"el catálogo ligero pesa {kb:.0f} KB; "
                                "las descripciones van en principal-fichas.json")


class LaPrincipalCongeladaTest(unittest.TestCase):
    """data.json de la principal es un fichero que ELLA publica a mano: su web vende desde otra base.

    El 27-nov-2026 llevaba el sello del 6-nov. El script corría cada 20 min, decía «sin cambios» y
    el panel enseñaba como de hoy «repuso 4», precios «cambiados» y «disponibles» de hacía tres
    semanas: ningún error, todo se pintaba bien, y el gestor tomaba decisiones con datos viejos."""

    AHORA = 1795800000.0       # 27-nov-2026

    def test_sin_sello_no_se_acusa_a_nadie(self):
        self.assertFalse(cp.origen_viejo("", self.AHORA))
        self.assertFalse(cp.origen_viejo("no es una fecha", self.AHORA))

    def test_un_sello_reciente_no_es_viejo(self):
        reciente = datetime.fromtimestamp(self.AHORA - 5 * 3600, timezone.utc).isoformat().replace("+00:00", "Z")
        self.assertFalse(cp.origen_viejo(reciente, self.AHORA))

    def test_el_sello_de_hace_tres_semanas_es_viejo(self):
        self.assertTrue(cp.origen_viejo("2026-11-06T18:56:24.720Z", self.AHORA))
        self.assertAlmostEqual(cp.horas_desde("2026-11-06T18:56:24.720Z", self.AHORA) / 24, 20.3, delta=1)

    def test_el_umbral_es_de_36_horas(self):
        justo = datetime.fromtimestamp(self.AHORA - 35 * 3600, timezone.utc).isoformat()
        pasado = datetime.fromtimestamp(self.AHORA - 37 * 3600, timezone.utc).isoformat()
        self.assertFalse(cp.origen_viejo(justo, self.AHORA))
        self.assertTrue(cp.origen_viejo(pasado, self.AHORA))

    def test_la_principal_congelada_no_agota_nada_ni_avisa(self):
        """Si el sello es viejo, `agotar_mios` y el aviso de reposiciones no se ejecutan."""
        fuente = (RAIZ / "scripts" / "comparar_principal.py").read_text(encoding="utf-8")
        self.assertRegex(fuente, r"if isinstance\(catalogo_mio, list\) and catalogo_mio and not viejo:\s+fuera = agotar_mios\(")
        self.assertIn("if relevantes and not viejo:", fuente)

    def test_el_fichero_guarda_cuando_publico_ella(self):
        fuente = (RAIZ / "scripts" / "comparar_principal.py").read_text(encoding="utf-8")
        self.assertIn('info["origenTs"]', fuente)
        self.assertIn('"origenActualizado": origen_ts', fuente)


if __name__ == "__main__":
    unittest.main()
