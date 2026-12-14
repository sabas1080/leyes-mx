#!/usr/bin/env python3
"""Compara los PDF listados en el minisitio del SAT con la última lista guardada."""
import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from leyes_mx import pipeline  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
BASE = "https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/"
URL = BASE + "normatividad_rmf_rgce{anio}.html"


class Enlaces(HTMLParser):
    def __init__(self):
        super().__init__()
        self.enlaces = []
        self.actual = None

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.actual = [dict(attrs).get("href", ""), []]

    def handle_data(self, data):
        if self.actual is not None:
            self.actual[1].append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self.actual is not None:
            self.enlaces.append((self.actual[0], " ".join(" ".join(self.actual[1]).split())))
            self.actual = None


def enlace_rmf(url, texto, anio):
    ruta = url.casefold().split("?", 1)[0].split("#", 1)[0]
    return f"/documentos{anio}/rmf/" in ruta and "anticipada" not in url.casefold() and "anticipada" not in texto.casefold()


def extraer(html, base=BASE, anio=None):
    parser = Enlaces()
    parser.feed(html)
    items = {}
    for href, texto in parser.enlaces:
        if not href or not re.search(r"\.pdf(?:$|[?#])", href, re.I):
            continue
        url = urljoin(base, href)
        if not enlace_rmf(url, texto, anio or r"\d+"):
            continue
        items[url] = {"url": url, "texto": texto}
    return [items[url] for url in sorted(items, key=str.casefold)]


def leer_lista(ruta):
    if not ruta.exists():
        return []
    datos = json.loads(ruta.read_text(encoding="utf-8"))
    if not isinstance(datos, list) or any(not isinstance(x, dict) or not {"url", "texto"} <= x.keys() for x in datos):
        raise ValueError(f"{ruta} debe contener una lista de objetos url/texto")
    return datos


def revisar(html, anterior, base=BASE, anio=None):
    actual = extraer(html, base, anio)
    antes = {x["url"]: x for x in anterior}
    ahora = {x["url"]: x for x in actual}
    nuevas = [ahora[u] for u in sorted(ahora.keys() - antes.keys(), key=str.casefold)]
    desaparecidas = [antes[u] for u in sorted(antes.keys() - ahora.keys(), key=str.casefold)]
    return actual, nuevas, desaparecidas


def cuerpo_issue(nuevas, desaparecidas):
    secciones = []
    for titulo, ligas in (("Ligas nuevas", nuevas), ("Ligas que ya no aparecen", desaparecidas)):
        if ligas:
            lista = "\n".join(f"- {liga['texto']}: {liga['url']}" for liga in ligas)
            secciones.append(f"## {titulo}\n\n{lista}")
    return "\n\n".join(secciones)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--anio", type=int)
    formato = parser.add_mutually_exclusive_group()
    formato.add_argument("--json", action="store_true")
    formato.add_argument("--issue-md", action="store_true", help="Imprime el aviso en Markdown")
    parser.add_argument("--actualizar", action="store_true")
    parser.add_argument("--html-local", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    cfg = pipeline.cargar_config()
    anio = args.anio or cfg["anio_vigencia_actual"]
    ruta = RAIZ / "rmf" / str(anio) / "_minisitio.json"
    try:
        if args.html_local:
            html = Path(args.html_local).read_text(encoding="utf-8")
        else:
            req = urllib.request.Request(URL.format(anio=anio), headers={"User-Agent": pipeline.UA})
            with urllib.request.urlopen(req, timeout=60) as respuesta:
                html = respuesta.read().decode("utf-8", errors="replace")
        anterior = leer_lista(ruta)
        actual, nuevas, desaparecidas = revisar(html, anterior, anio=anio)
    except (OSError, ValueError, urllib.error.URLError) as exc:
        print(f"Error al revisar minisitio del SAT: {exc}", file=sys.stderr)
        return 2
    if args.actualizar:
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_text(json.dumps(actual, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    resultado = {"anio": anio, "url": URL.format(anio=anio), "nuevas": nuevas, "desaparecidas": desaparecidas,
                 "total": len(actual), "actualizado": bool(args.actualizar)}
    if args.issue_md:
        print(cuerpo_issue(nuevas, desaparecidas))
    elif args.json:
        print(json.dumps(resultado, ensure_ascii=False, indent=2))
    else:
        if nuevas:
            print("Nuevas ligas:")
            for x in nuevas:
                print(f"- {x['texto']}: {x['url']}")
        if desaparecidas:
            print("Ligas desaparecidas:")
            for x in desaparecidas:
                print(f"- {x['texto']}: {x['url']}")
        if not nuevas and not desaparecidas:
            print(f"Sin cambios: {len(actual)} PDF listados para {anio}.")
        if args.actualizar:
            print(f"Lista guardada en {ruta}.")
    return 1 if nuevas or desaparecidas else 0


if __name__ == "__main__":
    sys.exit(main())
