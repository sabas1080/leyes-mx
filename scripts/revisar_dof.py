#!/usr/bin/env python3
"""Busca publicaciones relacionadas con las leyes vigiladas en las ediciones del DOF."""
import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from leyes_mx import pipeline  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
SIDOF = "https://sidof.segob.gob.mx/dof/sidof/notas/{fecha}"
EDICIONES = ("NotasMatutinas", "NotasVespertinas", "NotasExtraordinarias")


def patrones(cfg):
    nombres = [ley["nombre"] for ley in cfg["leyes"]]
    nombres += ["Resolución Miscelánea Fiscal", "Anexo de la Resolución Miscelánea Fiscal",
                "Ley de Ingresos de la Federación"]
    unicos = {}
    for nombre in nombres:
        limpio = re.sub(r"\s+", " ", nombre).strip()
        unicos.setdefault(limpio.casefold(), limpio)
    return list(unicos.values())


def dependencia_valida(nota):
    texto = " ".join((nota.get("nombreCodOrgaUno", ""), nota.get("codOrgaDos", ""))).upper()
    return "PRESIDENCIA DE LA REPUBLICA" in texto or "SECRETARIA DE HACIENDA" in texto


def coincidencias(titulo, nombres):
    plegado = titulo.casefold()
    return [nombre for nombre in nombres if nombre.casefold() in plegado]


def extraer(datos, nombres):
    res = {}
    for edicion in EDICIONES:
        for nota in datos.get(edicion, []):
            if not dependencia_valida(nota):
                continue
            titulo = re.sub(r"\s+", " ", nota.get("titulo", "")).strip()
            matchea = coincidencias(titulo, nombres)
            if not matchea:
                continue
            codigo = str(nota.get("codNota", ""))
            fecha = nota.get("fecha", "")
            fecha_url = datetime.strptime(fecha, "%d-%m-%Y").strftime("%d/%m/%Y")
            res[codigo] = {"codNota": nota["codNota"], "fecha": fecha, "titulo": nota["titulo"],
                           "url": f"https://dof.gob.mx/nota_detalle.php?codigo={codigo}&fecha={fecha_url}",
                           "coincide_con": matchea}
    return sorted(res.values(), key=lambda x: int(x["codNota"]))


def descargar(fecha):
    req = urllib.request.Request(SIDOF.format(fecha=fecha), headers={"User-Agent": pipeline.UA})
    with urllib.request.urlopen(req, timeout=60) as respuesta:
        return json.load(respuesta)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fecha", required=True, help="fecha en formato DD-MM-AAAA")
    parser.add_argument("--desde", type=int, default=1, help="número de días hacia atrás, incluido el inicial")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    try:
        fecha = datetime.strptime(args.fecha, "%d-%m-%Y").date()
        if args.desde < 1:
            raise ValueError("--desde debe ser mayor que cero")
        nombres = patrones(pipeline.cargar_config())
        notas = {}
        for delta in range(args.desde):
            dia = (fecha - timedelta(days=delta)).strftime("%d-%m-%Y")
            notas.update((str(n["codNota"]), n) for n in extraer(descargar(dia), nombres))
    except (ValueError, OSError, urllib.error.URLError, json.JSONDecodeError) as exc:
        print(f"Error al revisar SIDOF: {exc}", file=sys.stderr)
        return 2
    salida = sorted(notas.values(), key=lambda x: (datetime.strptime(x["fecha"], "%d-%m-%Y"), int(x["codNota"])))
    if args.json:
        print(json.dumps(salida, ensure_ascii=False, indent=2))
    else:
        for nota in salida:
            print(f"{nota['codNota']} {nota['fecha']} {nota['titulo']}\n  {nota['url']}\n  Coincide con: {', '.join(nota['coincide_con'])}")
        if not salida:
            print("Sin coincidencias.")
    return 1 if salida else 0


if __name__ == "__main__":
    sys.exit(main())
