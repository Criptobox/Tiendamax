#!/usr/bin/env python3
"""Trae el catálogo Mannol disponible en el almacén Vedado para 🔀 Comparar.

Segunda fuente de la pantalla «Comparar con la principal»: además de
AXONTECH, el gestor quiere ver lo que hay en el Vedado según la app Mannol
(mannollubricantes21-lang.github.io/Mannol), solo lo que tiene existencia.

Los datos viven en Supabase. La url y la anon key son públicas (van en el
frontend de la app, js/supabase-config.js de su repo) y se leen de ahí en
cada corrida, para no copiarlas aquí y que queden viejas si rotan.

REGLA DURA: de Mannol solo sale precio de venta y stock. La tabla products
trae también cost_price y comisiones; este script ni siquiera los pide en
el select, para que no puedan acabar en mannol-catalogo.json, que es
público.

Si Mannol falla (red, Supabase caído, config cambiada) se sale con 0 sin
tocar el fichero anterior: la comparación con AXONTECH no puede caerse
porque falle la segunda fuente.
"""
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

CONFIG_URL = ("https://raw.githubusercontent.com/"
              "mannollubricantes21-lang/Mannol/main/js/supabase-config.js")
ORIGEN_WEB = "https://mannollubricantes21-lang.github.io/Mannol/"
SALIDA = Path(__file__).resolve().parent.parent / "mannol-catalogo.json"
UA = {"User-Agent": "tiendamax-comparador"}


def bajar(url, headers=None, timeout=45):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def config_supabase():
    texto = bajar(CONFIG_URL)
    url = re.search(r'url:\s*"([^"]+)"', texto)
    key = re.search(r'anon\w*:\s*"([^"]+)"', texto)
    if not url or not key:
        raise ValueError("supabase-config.js ya no trae url/anon key")
    return url.group(1).rstrip("/"), key.group(1)


def tabla(base, key, nombre, select):
    cab = {"apikey": key, "Authorization": f"Bearer {key}"}
    datos = json.loads(bajar(
        f"{base}/rest/v1/{nombre}?select={select}&limit=1000", cab))
    if not isinstance(datos, list):
        raise ValueError(f"{nombre} no devolvió una lista")
    return datos


def catalogo():
    base, key = config_supabase()
    # Sin cost_price ni comisiones en el select: lo que no se pide no se
    # puede publicar por descuido.
    productos = tabla(base, key, "products",
                      "id,name,brand,sale_price,active,category_name,"
                      "description,image_url,thumb_url")
    stock = tabla(base, key, "stock", "product_id,quantity,local_price")
    existencias = {}
    for s in stock:
        # Un solo almacén (Vedado); si algún día hay más, se suma lo que
        # haya: la pantalla dice «disponible en el Vedado» porque hoy el
        # único warehouse_id es ese.
        pid = str(s.get("product_id"))
        prev = existencias.get(pid, {"quantity": 0, "local_price": None})
        prev["quantity"] += s.get("quantity") or 0
        if s.get("local_price") is not None:
            prev["local_price"] = s["local_price"]
        existencias[pid] = prev

    salida = []
    for p in productos:
        if not p.get("active"):
            continue
        ex = existencias.get(str(p.get("id"))) or {}
        cantidad = ex.get("quantity") or 0
        if cantidad <= 0:
            continue  # solo disponibles en el Vedado
        precio = ex.get("local_price")
        if precio is None:
            precio = p.get("sale_price")
        marca = (p.get("brand") or "").strip()
        nombre = (p.get("name") or "").strip()
        # La marca delante: en Mannol el nombre es corto («20w50 5L») y sin
        # marca no se reconoce ni se empareja con el catálogo propio.
        completo = f"{marca} {nombre}".strip()
        if marca and nombre.lower().startswith(marca.lower()):
            completo = nombre
        salida.append({
            # Prefijo: los ids de Mannol no pueden chocar con los de
            # AXONTECH en las marcas manuales de Comparar.
            "id": f"mannol:{p.get('id')}",
            "nombre": completo,
            "precio": precio,
            "precioMoneda": "USD",
            "stock": cantidad,
            "categoria": p.get("category_name") or "",
            "foto": p.get("thumb_url") or p.get("image_url") or "",
            "descripcion": p.get("description") or "",
        })
    salida.sort(key=lambda x: x["nombre"].lower())
    return salida


def main():
    try:
        productos = catalogo()
    except Exception as e:  # noqa: BLE001 - fallar suave es el diseño
        print(f"⚠️ No se pudo leer Mannol: {e}", file=sys.stderr)
        return 0
    if not productos:
        print("⚠️ Mannol devolvió 0 disponibles; no se toca el fichero.",
              file=sys.stderr)
        return 0

    nuevo = {
        "actualizado": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "origen": ORIGEN_WEB,
        "total": len(productos),
        "productos": productos,
    }
    # Solo se escribe si cambió el catálogo: `actualizado` cambia siempre
    # y el cron corre cada 20 min; sin esto, 50 commits al día para nada.
    try:
        antes = json.loads(SALIDA.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        antes = None
    if antes and antes.get("productos") == productos:
        print(f"Mannol sin cambios ({len(productos)} disponibles en Vedado).")
        return 0
    SALIDA.write_text(json.dumps(nuevo, ensure_ascii=False, indent=1) + "\n",
                      encoding="utf-8")
    print(f"🛢️ Mannol: {len(productos)} productos disponibles en el Vedado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
