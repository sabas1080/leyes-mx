"""Extrae los criterios originales de los Anexos 3 y 7 publicados en el DOF."""
import json
import re
import subprocess
from difflib import SequenceMatcher
from pathlib import Path
from textwrap import dedent

from . import pipeline, store

CLAVE = r"[0-9]+(?:/[A-Z][A-Z0-9]*)+/(?:PI|NV|N)"
ENTRADA = re.compile(rf"^\s*({CLAVE})\s+(.+)")
GRUPO = re.compile(r"^\s*[IVXL]+\.\s+(Criterios? de(?:l| la| los) .+)$")
VIGENTES = re.compile(r"A\.\s+Vigentes:?")
DEROGADOS = re.compile(r"B\.\s+(?:Criterios normativos )?Derogados[.:]?", re.I)
ORIGEN = re.compile(r"\s*Origen\s{2,}Primer antecedente\s*")
FECHA = r"(?:Lunes|Martes|Miércoles|Jueves|Viernes|Sábado|Domingo) \d{1,2} de (\w+) de \d{4}"
CABECERA = re.compile(rf"(?:{FECHA}\s+DIARIO OFICIAL|DIARIO OFICIAL\s+{FECHA})")
MESES = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split()
SECCIONES = {"vigente": Path("."), "derogado": Path("derogados")}
CAMPOS = ("clave", "titulo", "anexo", "grupo", "estatus", "publicacion_dof", "pagina_pdf",
          "fuente_url", "sha256_fuente")


def leer_lineas(pdf, publicacion_dof):
    texto = subprocess.check_output(["pdftotext", "-layout", "-enc", "UTF-8", str(pdf), "-"], encoding="utf-8")
    anio, mes, dia = map(int, publicacion_dof.split("-"))
    fecha = f"{dia} de {MESES[mes - 1]} de {anio}"
    cabecera_inicial = False
    for pagina, contenido in enumerate(texto.split("\f"), 1):
        if not contenido.strip():
            continue
        for linea in contenido.splitlines():
            limpia = linea.strip()
            if CABECERA.fullmatch(limpia):
                cabecera_inicial |= pagina == 1
                if fecha not in limpia:
                    raise ValueError(f"Fecha del DOF inesperada en la página {pagina}: {limpia}")
                continue
            yield pagina, linea.rstrip()
    if not cabecera_inicial:
        raise ValueError(f"No se encontró el encabezado del DOF en la primera página de {pdf}")


def _segmentar(lineas):
    """Indexa encabezados y conserva el resto de las líneas con su espaciado."""
    entradas = {}
    estatus = None
    grupo = None
    actual = None
    for pagina, linea in lineas:
        limpia = linea.strip()
        if VIGENTES.fullmatch(limpia) or DEROGADOS.fullmatch(limpia):
            estatus = "vigente" if VIGENTES.fullmatch(limpia) else "derogado"
            grupo = actual = None
        elif limpia == "Atentamente.":
            break
        elif coincidencia := GRUPO.fullmatch(linea):
            grupo = coincidencia[1]
            actual = None
        elif coincidencia := ENTRADA.match(linea):
            clave, titulo = coincidencia.groups()
            id_seccion = estatus, clave
            if not estatus or not grupo:
                raise ValueError(f"Criterio {clave} sin sección o grupo en la página {pagina}")
            if id_seccion in entradas:
                raise ValueError(f"Criterio {clave} repetido en la sección {estatus} (página {pagina})")
            actual = {"pagina_pdf": pagina, "grupo": grupo, "lineas": [titulo]}
            entradas[id_seccion] = actual
        elif actual is not None:
            actual["lineas"].append(linea)
    return entradas


def _separar_titulo(entrada, titulo_indice, clave):
    lineas = entrada["lineas"]
    # El Contenido fija la extensión del título. El cuerpo conserva su versión,
    # incluso cuando el PDF cambia una palabra o un punto entre ambas secciones.
    longitud = len(titulo_indice.split())
    palabras = []
    for i, linea in enumerate(lineas, 1):
        palabras.extend(linea.split())
        if len(palabras) >= longitud:
            titulo = " ".join(palabras)
            if len(palabras) == longitud and SequenceMatcher(None, titulo_indice, titulo).ratio() >= 0.97:
                return titulo, lineas[i:]
            break
    raise ValueError(f"{clave}, página {entrada['pagina_pdf']}: no se pudo delimitar el título del cuerpo")


def nombre_archivo(clave):
    return f"criterio-{clave.replace('/', '-')}.md"


def _texto_criterio(lineas):
    # Conserva las columnas de las tablas y la sangría relativa de las listas.
    for i, linea in enumerate(lineas):
        if ORIGEN.fullmatch(linea):
            cuerpo = dedent("\n".join(lineas[:i])).strip("\n")
            origen = dedent("\n".join(lineas[i:])).strip("\n")
            return f"{cuerpo}\n\n## Origen\n\n```text\n{origen}\n```\n"
    return dedent("\n".join(lineas)).strip("\n") + "\n"


def construir_anexo(pdf, anio, cfg, destino_raiz=None, escribir=True):
    lineas = list(leer_lineas(pdf, cfg["publicacion_dof"]))
    contenido = [i for i, (_, linea) in enumerate(lineas) if linea.strip() == "Contenido"]
    comienzos = [i for i, (_, linea) in enumerate(lineas) if VIGENTES.fullmatch(linea.strip())]
    if len(contenido) != 1 or len(comienzos) != 2 or not contenido[0] < comienzos[0]:
        raise ValueError(f"{cfg['sigla']}: no se distinguen las secciones Contenido y cuerpo")
    corte = comienzos[1]
    indice = _segmentar(lineas[contenido[0] + 1:corte])
    cuerpo = _segmentar(lineas[corte:])
    resumen = {
        "criterios": len(cuerpo),
        "vigentes": sum(estatus == "vigente" for estatus, _ in cuerpo),
        "derogados": sum(estatus == "derogado" for estatus, _ in cuerpo),
        "faltan_en_cuerpo": sorted(f"{estatus}: {clave}" for estatus, clave in indice.keys() - cuerpo.keys()),
        "sobran_en_cuerpo": sorted(f"{estatus}: {clave}" for estatus, clave in cuerpo.keys() - indice.keys()),
    }
    if resumen["faltan_en_cuerpo"] or resumen["sobran_en_cuerpo"]:
        return resumen

    sha = pipeline.sha256_archivo(pdf)
    base = Path(destino_raiz or pipeline.RAIZ) / "rmf" / str(anio) / cfg["carpeta"]
    archivos = {}
    enlaces = [f"# {cfg['nombre']}", "", f"DOF {cfg['publicacion_dof']}", ""]
    for estatus, directorio in SECCIONES.items():
        enlaces.extend([f"## {'Vigentes' if estatus == 'vigente' else 'Derogados'}", ""])
        for id_seccion, entrada in cuerpo.items():
            estado, clave = id_seccion
            if estado != estatus:
                continue
            titulo_indice = " ".join(" ".join(indice[id_seccion]["lineas"]).split())
            titulo, lineas_texto = _separar_titulo(entrada, titulo_indice, clave)
            fm = {
                "clave": clave, "titulo": titulo, "anexo": cfg["anexo"], "grupo": entrada["grupo"],
                "estatus": estatus, "publicacion_dof": cfg["publicacion_dof"], "pagina_pdf": entrada["pagina_pdf"],
                "fuente_url": cfg["url"], "sha256_fuente": sha,
            }
            ruta = Path("criterios") / directorio / nombre_archivo(clave)
            archivos[ruta] = pipeline.front_matter(fm) + "\n" + _texto_criterio(lineas_texto)
            enlaces.append(f"- [{clave}]({ruta.as_posix()}) {titulo}")
        enlaces.append("")
    if escribir:
        meta = {**cfg, "anio": anio, "fuente_url": cfg["url"], "sha256_fuente": sha, **resumen}
        archivos[Path("_meta.json")] = json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
        archivos[Path("_indice.md")] = "\n".join(enlaces)
        for ruta, texto in archivos.items():
            destino = base / ruta
            destino.parent.mkdir(parents=True, exist_ok=True)
            destino.write_text(texto, encoding="utf-8")
    return resumen


def validar(raiz, anio=None):
    cfg = pipeline.cargar_config(Path(raiz) / "fuentes.json")
    anio = anio or cfg["anio_vigencia_actual"]
    errores = []
    for anexo in cfg.get("criterios", []):
        if anexo["tipo"] != "anexo":
            continue
        base = Path(raiz) / "rmf" / str(anio) / anexo["carpeta"]
        if anio != cfg["anio_vigencia_actual"] and not base.exists():
            continue
        try:
            meta = json.loads((base / "_meta.json").read_text(encoding="utf-8"))
            if not isinstance(meta, dict):
                raise ValueError("se esperaba un objeto")
        except (OSError, ValueError) as exc:
            errores.append(f"{anexo['sigla']}: _meta.json inválido o ausente ({exc})")
            continue
        for campo in ("tipo", "anexo", "publicacion_dof"):
            if meta.get(campo) != anexo[campo]:
                errores.append(f"{anexo['sigla']}: {campo} incorrecto en _meta.json")
        sha = meta.get("sha256_fuente")
        if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
            errores.append(f"{anexo['sigla']}: sha256_fuente inválido en _meta.json")

        conteos = dict.fromkeys(SECCIONES, 0)
        vistas = set()
        ubicaciones = {directorio: estatus for estatus, directorio in SECCIONES.items()}
        for ruta in sorted((base / "criterios").rglob("*.md")):
            relativa = ruta.relative_to(base / "criterios")
            estatus = ubicaciones.get(relativa.parent)
            if estatus is None:
                errores.append(f"{anexo['sigla']}/{relativa}: ubicación inesperada")
                continue
            conteos[estatus] += 1
            fm, texto = store.parse_front_matter(ruta.read_text(encoding="utf-8"))
            etiqueta = f"{anexo['sigla']}/{relativa}"
            faltantes = [campo for campo in CAMPOS if not fm.get(campo)]
            if faltantes:
                errores.append(f"{etiqueta}: faltan campos {', '.join(faltantes)}")
            clave = fm.get("clave")
            sufijos = {"N"} if anexo["anexo"] == 7 else {"PI", "NV"}
            if not isinstance(clave, str) or not re.fullmatch(CLAVE, clave) or clave.rsplit("/", 1)[1] not in sufijos:
                errores.append(f"{etiqueta}: clave inválida")
            else:
                if ruta.name != nombre_archivo(clave):
                    errores.append(f"{etiqueta}: nombre de archivo distinto de la clave")
                if (estatus, clave) in vistas:
                    errores.append(f"{etiqueta}: clave repetida en la sección {estatus}")
                vistas.add((estatus, clave))
            esperados = {
                "anexo": anexo["anexo"], "estatus": estatus, "publicacion_dof": anexo["publicacion_dof"],
                "fuente_url": anexo["url"], "sha256_fuente": sha,
            }
            for campo, valor in esperados.items():
                if fm.get(campo) != valor:
                    errores.append(f"{etiqueta}: {campo} incorrecto")
            pagina = fm.get("pagina_pdf")
            if type(pagina) is not int or pagina < 1:
                errores.append(f"{etiqueta}: pagina_pdf inválida")
            if not texto.strip():
                errores.append(f"{etiqueta}: texto vacío")
        esperados = {"criterios": sum(conteos.values()), "vigentes": conteos["vigente"],
                     "derogados": conteos["derogado"]}
        for campo, valor in esperados.items():
            if meta.get(campo) != valor or valor == 0:
                errores.append(f"{anexo['sigla']}: conteo {campo} incorrecto ({valor} archivos)")
    return errores
