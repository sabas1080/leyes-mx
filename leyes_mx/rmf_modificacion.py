"""Lee los cambios a la RMF que enuncia el resolutivo PRIMERO."""
import json
import re
from pathlib import Path

from . import rmf

RESOLUTIVO = re.compile(r"^\s*(PRIMERO|ÚNICO)\.\s*", re.MULTILINE)
ACCION = re.compile(r"\b(?:y\s+)?se (reforman?|adicionan?|derogan?)\s+", re.IGNORECASE)
TIPOS = {"reforma": "reforma", "adiciona": "adicion", "deroga": "derogacion"}
REGLA = r"\d{1,2}(?:\.\d{1,3}){1,4}"
NUMERO = re.compile(rf"^({REGLA})\.(?!\d)\s*,?\s*")
LISTA = re.compile(rf"\b(?:la|las) reglas?\s+(?={REGLA}\.)", re.IGNORECASE)
RANGO = re.compile(rf"^({REGLA})\. a ({REGLA})\.$")
CIERRE = re.compile(
    r"(?:\s+de la Resolución Miscelánea Fiscal para \d{4},)?"
    r"\s*(?:para quedar de la siguiente manera:|$)",
    re.IGNORECASE,
)


def parsear_primero(texto: str) -> dict:
    """Devuelve las reglas por tipo de cambio y los demás cambios en otros."""
    cambios = {tipo: [] for tipo in (*TIPOS.values(), "otros")}
    resolutivo = RESOLUTIVO.search(texto)
    if resolutivo is None:
        return cambios

    cuerpo = " ".join(texto[resolutivo.end():].split())
    if resolutivo.group(1) == "ÚNICO":
        primera_oracion = re.split(r"(?<=\.)\s+", cuerpo, maxsplit=1)[0]
        if primera_oracion:
            cambios["otros"].append(primera_oracion)
        return cambios

    cuerpo = cuerpo[:CIERRE.search(cuerpo).start()]
    bloques = ACCION.split(cuerpo)
    for verbo, bloque in zip(bloques[1::2], bloques[2::2]):
        tipo = TIPOS[verbo.lower().removesuffix("n")]
        for tramo in bloque.split(";"):
            tramo = re.sub(r"^(?:y|así como)\s+", "", tramo.strip())
            encabezado = LISTA.search(tramo)
            if encabezado:
                otro = tramo[:encabezado.start()].strip()
                otro = re.sub(r"(?:,?\s+así como|\s+y|\s+que comprende)$", "", otro)
                if otro:
                    cambios["otros"].append(otro)
                tramo = tramo[encabezado.end():]

            if rango := RANGO.fullmatch(tramo):
                inicio, fin = rango.groups()
                cambios[tipo].append((f"{inicio}-{fin}", "rango"))
            elif numero := NUMERO.match(tramo):
                cambios[tipo].append((numero.group(1), tramo[numero.end():]))
            elif tramo:
                cambios["otros"].append(tramo)

    return cambios


CAMPOS_REGLAS = {
    "reforma": "reglas_reformadas",
    "adicion": "reglas_adicionadas",
    "derogacion": "reglas_derogadas",
}
SIGUIENTE = re.compile(r"^(?:SEGUNDO\.|Transitorios?$)")
OMISION = re.compile(r"^[.…\s]+$")
CABECERA_DOF = re.compile(
    r"^.+ \d{1,2} de \w+ de \d{4} DIARIO OFICIAL(?: \(Edición \w+\))$"
)


def _leer_lineas(pdf):
    lineas = []
    for linea in rmf.leer_lineas(pdf):
        if CABECERA_DOF.fullmatch(linea["texto"]):
            continue
        fragmentos = []
        for actual in linea["chunks"]:
            if fragmentos:
                anterior = fragmentos[-1]
                borde = anterior["left"] + anterior["w"]
                if (actual["left"] - borde <= 1 and anterior["t"][-1].isalnum()
                        and actual["t"][0].isalnum()):
                    anterior["t"] += actual["t"]
                    anterior["w"] = actual["left"] + actual["w"] - anterior["left"]
                    continue
            fragmentos.append(actual)
        linea["chunks"] = fragmentos
        linea["texto"] = rmf.limpiar(" ".join(c["t"] for c in fragmentos))
        lineas.append(linea)
    return lineas


def _segmentar(lineas):
    """Separa el resolutivo, el bloque citado de PRIMERO y los resolutivos finales."""
    inicio = next(i for i, linea in enumerate(lineas) if RESOLUTIVO.match(linea["texto"]))
    final = next(i for i in range(inicio + 1, len(lineas)) if SIGUIENTE.match(lineas[i]["texto"]))
    if lineas[inicio]["texto"].startswith("ÚNICO."):
        return lineas[inicio:final], [], lineas[final:]

    bloque = next(i for i in range(inicio + 1, final) if lineas[i]["texto"].startswith("“"))
    cita = lineas[bloque:final]
    if not cita[-1]["texto"].endswith("”"):
        raise ValueError("el bloque citado de PRIMERO no tiene comillas de cierre")
    # Las comillas exteriores delimitan todo el bloque, no un título o fundamento.
    cita[0]["chunks"][0]["t"] = cita[0]["chunks"][0]["t"].lstrip().removeprefix("“")
    cita[0]["texto"] = cita[0]["texto"].removeprefix("“")
    if cita[-1]["texto"] == "”":
        cita.pop()
    else:
        ultimo = cita[-1]
        ultimo["texto"] = ultimo["texto"].removesuffix("”").rstrip()
        ultimo["chunks"][-1]["t"] = ultimo["chunks"][-1]["t"].rstrip().removesuffix("”")
        if not ultimo["chunks"][-1]["t"].strip():
            ultimo["chunks"].pop()
    return lineas[inicio:bloque], cita, lineas[final:]


def _es_linea_titulo(linea):
    primero = linea["chunks"][0]
    return (
        primero["left"] > rmf.MAX_LEFT_REGLA
        and rmf.empieza_negrita(linea)
        and not OMISION.fullmatch(linea["texto"])
        and not rmf.RE_ETIQUETA.fullmatch(primero["t"].strip())
    )


def _cola(cita, desde, hasta):
    """Separa el fundamento de la regla anterior, encabezados y el título siguiente."""
    titulo = hasta
    if hasta < len(cita):
        while titulo > desde and _es_linea_titulo(cita[titulo - 1]):
            titulo -= 1
    encabezado = titulo
    for i in range(encabezado, hasta):
        if rmf.RE_ENC.match(cita[i]["texto"]):
            titulo = i + 1
            while titulo < hasta:
                anterior, actual = cita[titulo - 1:titulo + 1]
                if actual["p"] != anterior["p"] or actual["top"] - anterior["top"] >= rmf.GAP_TITULO:
                    break
                titulo += 1

    fundamento = encabezado
    while fundamento > desde and rmf.con_cursiva(cita[fundamento - 1]):
        fundamento -= 1
    return fundamento, cita[fundamento:encabezado], cita[encabezado:titulo], cita[titulo:hasta]


def _fragmentos(cita):
    inicios = [(i, rid) for i, linea in enumerate(cita) if (rid := rmf.id_regla(linea))]
    if not inicios:
        return {}, [cita] if cita else []
    cortes = [i for i, _ in inicios] + [len(cita)]
    colas = [_cola(cita, 0, cortes[0])]
    colas.extend(_cola(cita, a + 1, b) for a, b in zip(cortes, cortes[1:]))
    otros = [cita[:colas[0][0]]]
    reglas = {}
    for n, (i, rid) in enumerate(inicios):
        _, _, encabezado, titulo = colas[n]
        fin, fundamento, _, _ = colas[n + 1]
        if encabezado:
            otros.append(encabezado)
        if rid in reglas:
            raise ValueError(f"fragmento repetido para la regla {rid}")
        reglas[rid] = {
            "titulo": " ".join(l["texto"] for l in titulo),
            "pagina_pdf": cita[i]["p"],
            "cuerpo": rmf.formatear(cita[i:fin], primera_sin_id=True),
            "fundamento": " ".join(l["texto"] for l in fundamento),
        }
    return reglas, otros


def expandir_cambios(cambios, ids):
    """Resuelve los rangos contra identificadores del mismo capítulo en el cuerpo."""
    expandidos = {}
    for tipo in CAMPOS_REGLAS:
        alcances = {}
        for rid, alcance in cambios[tipo]:
            if alcance == "rango":
                inicio, fin = map(rmf.clave_regla, rid.split("-"))
                for regla in sorted(ids, key=rmf.clave_regla):
                    clave = rmf.clave_regla(regla)
                    if clave[:-1] == inicio[:-1] and inicio <= clave <= fin:
                        alcances.setdefault(regla, []).append("")
            else:
                alcances.setdefault(rid, []).append(alcance)
        expandidos[tipo] = alcances
    return expandidos


def construir_modificacion(pdf, anio, cfg, destino_raiz=None, escribir=True):
    """Extrae la RM y sólo escribe sus archivos si cuadra el cruce con PRIMERO."""
    resolutivo, cita, transitorios = _segmentar(_leer_lineas(pdf))
    cambios = parsear_primero("\n".join(l["texto"] for l in resolutivo))
    reglas, otros = _fragmentos(cita)
    por_tipo = expandir_cambios(cambios, reglas)
    declaradas = set().union(*por_tipo.values())
    sha = rmf.sha256(pdf)
    resumen = {
        "reglas": len(reglas),
        "sha256": sha,
        "faltan_en_cuerpo": sorted(declaradas - reglas.keys(), key=rmf.clave_regla),
        "sobran_en_cuerpo": sorted(reglas.keys() - declaradas, key=rmf.clave_regla),
    }
    if not escribir or resumen["faltan_en_cuerpo"] or resumen["sobran_en_cuerpo"]:
        return resumen

    comunes = {
        "modifica": cfg["modifica"],
        "numero": cfg["numero"],
        "publicacion_dof": cfg["publicacion_dof"],
        "fuente_url": cfg["url"],
    }
    meta = {
        "sigla": cfg["sigla"],
        "tipo": cfg["tipo"],
        "nombre_oficial": cfg["nombre"],
        **comunes,
        "archivo": cfg["archivo"],
        "sha256_pdf": sha,
        **{campo: sorted(por_tipo[tipo], key=rmf.clave_regla) for tipo, campo in CAMPOS_REGLAS.items()},
        "otros_cambios": cambios["otros"],
    }
    destino = Path(destino_raiz or rmf.RAIZ / "rmf") / str(anio) / cfg["carpeta"]
    destino.mkdir(parents=True, exist_ok=True)
    carpeta_reglas = destino / "reglas"
    if reglas:
        carpeta_reglas.mkdir(exist_ok=True)
    nombres = set()
    for rid, regla in reglas.items():
        tipos = [tipo for tipo in por_tipo if rid in por_tipo[tipo]]
        alcances = [a for tipo in tipos for a in por_tipo[tipo][rid] if a]
        fm = {
            "regla": rid,
            **comunes,
            "resolucion": f"{cfg['numero']}a RM",
            "cambio": tipos[0],
            "alcance": "; ".join(alcances),
            "pagina_pdf": regla["pagina_pdf"],
            "sha256_fuente": sha,
        }
        if regla["titulo"]:
            fm["titulo"] = regla["titulo"]
        texto = rmf.front_matter(fm) + f"\n{regla['cuerpo']}\n"
        if regla["fundamento"]:
            texto += f"\n## Fundamento\n\n{regla['fundamento']}\n"
        nombre = rmf.nombre_archivo_regla(rid)
        (carpeta_reglas / nombre).write_text(texto, encoding="utf-8")
        nombres.add(nombre)
    for archivo in carpeta_reglas.glob("regla-*.md"):
        if archivo.name not in nombres:
            archivo.unlink()
    if carpeta_reglas.is_dir() and not any(carpeta_reglas.iterdir()):
        carpeta_reglas.rmdir()
    texto_resolutivo = "\n\n".join(rmf.formatear(bloque) for bloque in [resolutivo, *otros] if bloque)
    (destino / "resolutivo.md").write_text(texto_resolutivo + "\n", encoding="utf-8")
    (destino / "transitorios.md").write_text(rmf.formatear(transitorios) + "\n", encoding="utf-8")
    (destino / "_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return resumen
