#!/usr/bin/env python3
"""
TiendaMax — genera los catálogos públicos a partir de productos.json.

El admin sigue usando productos.json completo. El cliente, no:

  · productos-lite.json — lo que descarga la home al abrir. Solo los campos
    que pintan tarjetas, buscador, filtros, «Avísame» y Max en su primera
    respuesta. Antes era «todo menos descripcion» (477 KB el 2026-12-12):
    viajaban caracteristicas/ficha/idealPara/incluye/seo* de los 200
    productos para que el modal de UN producto los enseñara.
  · detalle/<slug>.json — la ficha completa de UN producto (~2,6 KB de
    media). El modal la pide al abrirse, en vez de bajar productos.json
    entero (665 KB) para enseñar una descripción.
  · max-detalle.json — {id: {descripcion, ficha}} solo de productos
    visibles. Max lo baja al abrir el chat, en vez de productos.json.

Se quedan en el lite, a propósito:
  · specs — el buscador y Max buscan por ahí; sin specs, «mppt» o
    «nanostation» dejan de encontrar lo que el nombre ya no dice.
  · imagenes — la galería del modal y la cola de fotos por borrar del
    panel (fotosColaProcesar lee el lite para saber qué fotos siguen
    publicadas; sin imagenes creería que ninguna se usa y las borraría).
  · los 200 productos, también agotados y de categorías apagadas: el
    lite se guarda en el mismo localStorage que usa el panel, y recortar
    productos dejaría al panel sin verlos. Los agotados visibles además
    sostienen «Avísame» y el orden de búsqueda (lo nombrado agotado va
    antes que lo parecido con stock).
  · buscar — marca/modelo/tipo sacados de la ficha, en una frase corta:
    la marca («Ubiquiti», «Zosi») vive en la ficha, no en el nombre, y el
    buscador tiene que seguir encontrándola sin bajar la ficha entera.

Se ejecuta en CI (regenerate-artifacts.yml) cada vez que cambia
productos.json, para que nada quede desfasado del full.
"""
import json, os, re, sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "productos.json")
OUT = os.path.join(BASE, "productos-lite.json")
DETALLE_DIR = os.path.join(BASE, "detalle")
MAX_OUT = os.path.join(BASE, "max-detalle.json")

# Campos que viajan en el lite. Lista blanca, no negra: un campo nuevo de
# detalle que añada el panel mañana no vuelve a inflar la home en silencio;
# si la tienda lo necesita al abrir, se añade aquí a conciencia.
CAMPOS_LITE = (
    "id", "nombre", "precioActual", "precioOriginal", "descuento",
    "imagen", "imagenes", "categoria", "subcategoria", "stock",
    "masVendido", "usado", "slug", "moneda", "unidad", "preciosCantidad",
    "fechaAgregado", "comision", "comisionMoneda", "comisionPct",
    "almacenId", "garantia", "devolucion", "digital", "region",
    "importes", "arte", "rev", "specs", "recomendados",
)

# Filas de la ficha cuyo valor el cliente escribe en el buscador.
_FILAS_BUSCAR = {"marca", "modelo", "modelo / referencia",
                 "tipo de producto", "categoría", "categoria"}


def _buscar(p):
    vals = []
    for f in p.get("ficha") or []:
        if isinstance(f, dict) and str(f.get("k", "")).strip().lower() in _FILAS_BUSCAR:
            v = str(f.get("v", "")).strip()
            if v:
                vals.append(v)
    return " ".join(vals)


def _slug_seguro(p):
    slug = str(p.get("slug") or "").strip()
    if re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        return slug
    return f"producto-{p.get('id')}"


def main():
    if not os.path.exists(SRC):
        print(f"ERROR: {SRC} no existe", file=sys.stderr)
        sys.exit(1)
    with open(SRC, encoding="utf-8") as f:
        full = json.load(f)
    if not isinstance(full, list):
        full = full.get("productos", [])

    # ── productos-lite.json ──────────────────────────────────────────
    lite = []
    for p in full:
        q = {k: p[k] for k in CAMPOS_LITE if k in p}
        b = _buscar(p)
        if b:
            q["buscar"] = b
        lite.append(q)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(lite, f, ensure_ascii=False, separators=(",", ":"))

    # ── detalle/<slug>.json (uno por producto, ficha completa) ──────
    os.makedirs(DETALLE_DIR, exist_ok=True)
    vigentes = set()
    for p in full:
        nombre = _slug_seguro(p) + ".json"
        vigentes.add(nombre)
        with open(os.path.join(DETALLE_DIR, nombre), "w", encoding="utf-8") as f:
            json.dump(p, f, ensure_ascii=False, separators=(",", ":"))
    # Los de productos borrados o renombrados no se quedan publicados.
    for nombre in os.listdir(DETALLE_DIR):
        if nombre.endswith(".json") and nombre not in vigentes:
            os.unlink(os.path.join(DETALLE_DIR, nombre))

    # ── max-detalle.json (solo visibles: lo apagado no existe para Max)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    try:
        from categorias_apagadas import leer as _leer_apagadas
        apagadas = _leer_apagadas(os.path.join(BASE, "categorias.json"))
        visibles = apagadas.visibles(full)
    except Exception:
        visibles = full
    max_detalle = {
        str(p["id"]): {"descripcion": p.get("descripcion", ""),
                       "ficha": p.get("ficha", [])}
        for p in visibles if p.get("id") is not None
    }
    with open(MAX_OUT, "w", encoding="utf-8") as f:
        json.dump(max_detalle, f, ensure_ascii=False, separators=(",", ":"))

    src_size = os.path.getsize(SRC)
    out_size = os.path.getsize(OUT)
    ratio = (out_size / src_size) * 100 if src_size else 0
    print(f"productos-lite.json: {src_size}B -> {out_size}B ({ratio:.0f}%) - {len(lite)} productos")
    print(f"detalle/: {len(vigentes)} fichas · max-detalle.json: "
          f"{os.path.getsize(MAX_OUT)}B, {len(max_detalle)} visibles")


if __name__ == "__main__":
    main()
