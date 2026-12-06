#!/usr/bin/env python3
"""Descarga cuando falta el PDF y extrae los criterios oficiales configurados."""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from leyes_mx import criterios, pipeline  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("siglas", nargs="*", type=str.upper)
    ap.add_argument("--anio", type=int)
    ap.add_argument("--sin-descargar", action="store_true")
    args = ap.parse_args()
    cfg = pipeline.cargar_config()
    anio = args.anio or cfg["anio_vigencia_actual"]
    entradas = {entrada["sigla"]: entrada for entrada in cfg["criterios"]}
    for sigla in args.siglas or entradas:
        if sigla not in entradas:
            ap.error(f"criterios sin configurar: {sigla}")
    for sigla in args.siglas or entradas:
        entrada = entradas[sigla]
        pdf = pipeline.RAIZ / "fuentes" / str(anio) / entrada["archivo"]
        if not pdf.is_file() and not args.sin_descargar:
            pipeline.descargar(entrada["url"], pdf)
        construir = (criterios.construir_modificacion_anexo if entrada["tipo"] == "modificacion"
                     else criterios.construir_anexo)
        resultado = construir(pdf, anio, entrada)
        print(f"{sigla}: {resultado}")
        if resultado["faltan_en_cuerpo"] or resultado["sobran_en_cuerpo"]:
            sys.exit(f"{sigla}: el Contenido y el cuerpo no coinciden")


if __name__ == "__main__":
    main()
