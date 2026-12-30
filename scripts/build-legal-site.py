#!/usr/bin/env python3
"""Genera el sitio legal que se publica en GitHub Pages a partir de los markdown del repositorio.

Una sola fuente de verdad: el texto vive en docs/legal/ y esta herramienta lo convierte. Asi no
hay dos copias que se desincronicen, que es como un aviso legal acaba diciendo algo que ya no es
cierto.

    python3 scripts/build-legal-site.py            # escribe en site/
    python3 scripts/build-legal-site.py --check    # falla si lo escrito no coincide con lo generado

Solo se publica lo que esta en PAGINAS. El resto de docs/ es documentacion interna y no debe salir
nunca a internet.
"""

from __future__ import annotations

import argparse
import io
import pathlib
import sys

import markdown

RAIZ = pathlib.Path(__file__).resolve().parent.parent

# Lista explicita, no un glob: publicar docs/ entero expondria los runbooks y la consulta legal.
PAGINAS = [
    {
        "origen": "docs/legal/aviso-piloto.md",
        "destino": "site/legal/index.html",
        "titulo": "Aviso del ensayo cerrado de Ayni",
        "descripcion": "Condiciones y tratamiento de datos del ensayo cerrado de la aplicacion Ayni.",
    },
]

PLANTILLA = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{titulo}</title>
<meta name="description" content="{descripcion}">
<meta name="robots" content="noindex">
<style>
  :root {{ color-scheme: light dark; }}
  body {{
    margin: 0 auto; padding: 2rem 1.25rem 4rem; max-width: 42rem;
    font: 1rem/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #1c1c1e; background: #fff;
  }}
  @media (prefers-color-scheme: dark) {{
    body {{ color: #e8e8ea; background: #141416; }}
    blockquote {{ background: #1f1f23 !important; }}
    th {{ background: #1f1f23 !important; }}
    td, th {{ border-color: #35353a !important; }}
    hr {{ border-color: #35353a !important; }}
  }}
  h1 {{ font-size: 1.75rem; line-height: 1.25; margin: 0 0 1.5rem; }}
  h2 {{ font-size: 1.3rem; margin: 2.5rem 0 .75rem; padding-top: .5rem; }}
  h3 {{ font-size: 1.05rem; margin: 1.75rem 0 .5rem; }}
  blockquote {{
    margin: 1.5rem 0; padding: 1rem 1.25rem; background: #f4f4f6;
    border-left: 4px solid #8a8a8f; border-radius: 4px;
  }}
  blockquote p {{ margin: 0; }}
  table {{ border-collapse: collapse; width: 100%; margin: 1.25rem 0; font-size: .95rem; }}
  td, th {{ border: 1px solid #d8d8dc; padding: .5rem .65rem; text-align: left; vertical-align: top; }}
  th {{ background: #f4f4f6; }}
  hr {{ border: 0; border-top: 1px solid #d8d8dc; margin: 2.5rem 0; }}
  :target {{ scroll-margin-top: 1rem; }}
  footer {{ margin-top: 3rem; font-size: .85rem; color: #6c6c70; }}
</style>
</head>
<body>
{cuerpo}
</body>
</html>
"""


def render(pagina: dict) -> str:
    origen = RAIZ / pagina["origen"]
    texto = io.open(origen, encoding="utf-8").read()
    cuerpo = markdown.markdown(texto, extensions=["tables", "attr_list", "sane_lists"])
    return PLANTILLA.format(
        titulo=pagina["titulo"],
        descripcion=pagina["descripcion"],
        cuerpo=cuerpo,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="no escribe; falla si hay diferencias")
    args = parser.parse_args()

    desfasadas = []
    for pagina in PAGINAS:
        destino = RAIZ / pagina["destino"]
        nuevo = render(pagina)
        if args.check:
            actual = io.open(destino, encoding="utf-8").read() if destino.exists() else ""
            if actual != nuevo:
                desfasadas.append(pagina["destino"])
            continue
        destino.parent.mkdir(parents=True, exist_ok=True)
        io.open(destino, "w", encoding="utf-8", newline="\n").write(nuevo)
        print(f"escrito {pagina['destino']} desde {pagina['origen']}")

    if desfasadas:
        print("desfasadas, hay que regenerar: " + ", ".join(desfasadas), file=sys.stderr)
        return 1
    if args.check:
        print("el sitio coincide con los markdown")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
