#!/usr/bin/env python3
"""Genera tratados/ a partir de las notas de promulgación del DOF."""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from leyes_mx import tratados  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sin-descargar", action="store_true", help="usa las notas en fuentes/tratados/")
    args = parser.parse_args()
    configuracion = json.loads((RAIZ / "fuentes.json").read_text(encoding="utf-8"))
    tratados.generar(RAIZ, configuracion["tratados"], date.today().isoformat(),
                     descargar=not args.sin_descargar)


if __name__ == "__main__":
    main()
