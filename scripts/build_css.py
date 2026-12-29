#!/usr/bin/env python3
"""
TiendaMax — build_css.py
Une los CSS fuente en uno solo (css/bundle.css) en el ORDEN del <head>.
El orden importa: define la cascada. NO edites bundle.css a mano —
edita los archivos fuente de abajo y deja que la GitHub Action lo regenere
y lo minifique (con csso).
"""
import os
import re
from datetime import datetime

CSS_DIR = os.path.join(os.path.dirname(__file__), "..", "css")
SW_PATH = os.path.join(os.path.dirname(__file__), "..", "sw.js")

# Orden EXACTO en que se cargaban en el <head>. No cambiar sin querer.
ORDEN = [
    "styles.css",
    "animations.css",
    "design-scales.css",   # escalas de tipografía/espaciado/sombras/movimiento — solo tokens, temprano en la cascada
    "styles.banner.fix.css",
    "nuevo-diseno.css",    # diseño principal v2 — antes de fixes para que puedan sobreescribirlo
    "styles.fixes.css",
    "premium-theme.css",   # tema oscuro — va casi al final
    "light-mode.css",      # overrides modo claro — DESPUÉS del premium
    "tienda-plus.css",
    "hero-efectos.css",
    "rediseno-cards.css",  # tarjetas póster + cantidad en modal — al final para ganar la cascada
    "modal-v4.css",        # rediseño premium v4 del modal de detalle
    "oficial-plus.css",    # rediseño "Oficial Plus" (header/hero/categorías/beneficios/pasos/reseñas/CTA/footer)
    "ficha-producto.css",  # bloques ampliados del modal (ficha/características/ideal/incluye) — clases tmf-*, no pisa nada
    "oferta-banner.css",   # tarjeta del banner de oferta del inicio — clases propias, no pisa nada
    "portada.css",         # orden y tamaño de los bloques del inicio — acotado a #vistaInicio
    "escala-tipografica.css",  # los tamaños de letra, en una capa @layer (gana a los !important sueltos)
    "digital.css",         # tarjetas regalo/recargas: precio en USDT y su ficha — clases tm-dig-*, no pisa nada
    "barra-inferior.css",  # barra inferior del móvil (Inicio/Categorías/Carrito/Más) — clases tm-barra*, solo ≤768px
    "botones-unificados.css",  # forma de TODOS los botones (token único) — va el último a propósito
]

# Hojas que NO van en bundle.css: se sirven aparte. tema-estacional.css (Navidad /
# Halloween, 59 KB minificado = 9 KB comprimido) cuelga entero de html[data-tema],
# así que fuera de temporada no hace nada y sería peso muerto en cada visita. El
# <head> de index.html la añade DESPUÉS del bundle solo cuando hay tema (tmTemaCSS),
# sin tocar el orden de la cascada. admin-theme.css también se carga por separado
# desde admin.html: sus reglas son solo para el panel, no para la tienda pública.
APARTE = [
    "tema-estacional.css",
    "admin-theme.css",
]

def minificar_css(css: str) -> str:
    """Minificador CSS conservador sin dependencias externas.
    Preserva cadenas entre comillas, url(...) (incl. data:image/svg+xml),
    espacios dentro de calc()/min()/max()/clamp() y el valor vacío en --vars."""
    out = []
    i = 0
    n = len(css)
    in_str = None
    in_url = False
    paren_depth = 0
    calc_depths = []
    while i < n:
        c = css[i]
        if in_str:
            out.append(c)
            if c == "\\" and i + 1 < n:
                i += 1
                out.append(css[i])
            elif c == in_str:
                in_str = None
            i += 1
            continue
        if in_url:
            out.append(c)
            if c == "\\" and i + 1 < n:
                i += 1
                out.append(css[i])
            elif c in ("'", '"'):
                in_str = c
            elif c == ")":
                in_url = False
            i += 1
            continue
        if c == "/" and i + 1 < n and css[i + 1] == "*":
            fin = css.find("*/", i + 2)
            i = n if fin == -1 else fin + 2
            continue
        if c in ("'", '"'):
            in_str = c
            out.append(c)
            i += 1
            continue
        if c == "(" :
            tail = "".join(out[-6:]).lower()
            if tail.endswith("url"):
                in_url = True
                out.append(c)
                i += 1
                continue
            paren_depth += 1
            if tail.endswith("calc") or tail.endswith("min") or tail.endswith("max") or tail.endswith("clamp"):
                calc_depths.append(paren_depth)
            out.append(c)
            i += 1
            continue
        if c == ")":
            if calc_depths and calc_depths[-1] == paren_depth:
                calc_depths.pop()
            if paren_depth > 0:
                paren_depth -= 1
            out.append(c)
            i += 1
            continue
        if c.isspace():
            while i < n and css[i].isspace():
                i += 1
            if not out or i >= n:
                continue
            prev = out[-1]
            nxt = css[i]
            if calc_depths and (prev in "+-" or nxt in "+-"):
                out.append(" ")
            elif prev in "{};,>~" or nxt in "{};,>~)":
                continue
            elif prev == ":" and nxt in ("(", "#", "'", '"') and paren_depth == 0:
                # Preserva espacio en selectores no-propiedad no aplica aquí; seguro quitar
                continue
            elif prev == ":" and not calc_depths:
                continue
            else:
                out.append(" ")
            continue
        if c == "}" and out and out[-1] == ";":
            out.pop()
        out.append(c)
        i += 1
    res = "".join(out).strip()
    if res.count("{") != res.count("}"):
        # Si algo anómalo ocurriera, devolver el original sin romper el bundle
        return css
    return res


def main():
    partes = []
    for nombre in ORDEN:
        ruta = os.path.join(CSS_DIR, nombre)
        if not os.path.exists(ruta):
            print(f"⚠️  No existe {nombre}, lo salto.")
            continue
        with open(ruta, encoding="utf-8") as f:
            css = f.read()
        partes.append(f"\n/* ===== {nombre} ===== */\n")
        partes.append(css)
        if not css.endswith("\n"):
            partes.append("\n")
    crudo = "".join(partes)
    minificado = minificar_css(crudo)
    header = "/* TiendaMax bundle.css — generado por scripts/build_css.py. NO editar a mano. */\n"
    bundle = header + minificado + "\n"
    salida = os.path.join(CSS_DIR, "bundle.css")
    with open(salida, "w", encoding="utf-8") as f:
        f.write(bundle)
    orig_kb = round(len(crudo.encode()) / 1024)
    min_kb = round(len(bundle.encode()) / 1024)
    ahorro = round((1 - len(bundle.encode()) / max(1, len(crudo.encode()))) * 100)
    print(f"✅ bundle.css generado: {min_kb} KB (antes {orig_kb} KB, -{ahorro}%)")

def bump_sw_cache():
    """Auto-bump the Service Worker CACHE_NAME with a timestamp."""
    if not os.path.exists(SW_PATH):
        print("⚠️  sw.js no encontrado, no se bumpea el cache.")
        return
    with open(SW_PATH, encoding="utf-8") as f:
        sw = f.read()
    m = re.search(r"const CACHE_NAME = 'tiendamax-([^']+)';", sw)
    if not m:
        print("⚠️  No se encontró CACHE_NAME en sw.js, no se bumpea.")
        return
    timestamp = datetime.now().strftime("%Y%m%d%H%M")
    new_cache_name = f"tiendamax-{timestamp}"
    if m.group(1) == timestamp:
        print(f"ℹ️  SW cache ya actualizado: {new_cache_name}")
        return
    new_text = sw[:m.start()] + f"const CACHE_NAME = '{new_cache_name}';" + sw[m.end():]
    with open(SW_PATH, "w", encoding="utf-8") as f:
        f.write(new_text)
    print(f"✅ SW cache bumped to {new_cache_name}")


if __name__ == "__main__":
    main()
    bump_sw_cache()
