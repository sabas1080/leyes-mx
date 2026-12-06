"""Extrae los criterios de los Anexos 3 y 7 y sus modificaciones publicadas en el DOF."""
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
EDICION = r"\(Edición (?:Matutina|Vespertina|Extraordinaria)\)"
CABECERA = re.compile(rf"(?:{EDICION}\s+)?(?:{FECHA}\s+DIARIO OFICIAL|DIARIO OFICIAL\s+{FECHA})(?:\s+{EDICION})?")
OMISION = re.compile(rf"(?:(?:[A-Z]\.|[IVXL]+\.(?:\s+a\s+[IVXL]+\.)?|{CLAVE}(?:\s+a)?)\s+)?(?:…|\.{{3}})")
CLAVE_SOLA = re.compile(CLAVE)
CAMBIOS = ("adicion", "reforma", "derogacion")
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


def _segmentar(lineas, omisiones=None):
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
        elif omisiones is not None and (
            CLAVE_SOLA.fullmatch(limpia) or (
                OMISION.fullmatch(limpia)
                and (limpia not in {"…", "..."} or actual is None or len(linea) - len(linea.lstrip()) <= actual["columna"])
            )
        ):
            omisiones.append(linea)
            actual = None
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
            actual = {"pagina_pdf": pagina, "grupo": grupo, "lineas": [titulo], "columna": coincidencia.start(1)}
            entradas[id_seccion] = actual
        elif actual is not None:
            actual["lineas"].append(linea)
    return entradas


def _titulo_en_lineas(lineas):
    texto = "\n".join(lineas)
    return " ".join(re.sub(r"(?<=\w)-\n\s*(?=\w)", "-", texto).split())


def _separar_titulo(entrada, titulo_indice, clave):
    lineas = entrada["lineas"]
    # El Contenido fija la extensión del título. El cuerpo conserva su versión,
    # incluso cuando el PDF cambia una palabra o un punto entre ambas secciones.
    longitud = len(titulo_indice.split())
    for i in range(1, len(lineas) + 1):
        titulo = _titulo_en_lineas(lineas[:i])
        cantidad = len(titulo.split())
        if cantidad >= longitud and SequenceMatcher(None, titulo_indice, titulo).ratio() >= 0.97:
            if cantidad == longitud and not lineas[i - 1].rstrip().endswith("-"):
                return titulo, lineas[i:]
        if cantidad > longitud:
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
    return _construir(pdf, anio, cfg, destino_raiz, escribir)


def _leer_criterios(base):
    fichas = {}
    carpeta = base / "criterios"
    for estatus, directorio in SECCIONES.items():
        for ruta in (carpeta / directorio).glob("criterio-*.md"):
            fm, texto = store.parse_front_matter(ruta.read_text(encoding="utf-8"))
            if isinstance(fm.get("clave"), str):
                fichas[estatus, fm["clave"]] = fm.get("titulo", ""), texto
    return fichas


def construir_modificacion_anexo(pdf, anio, cfg, destino_raiz=None, escribir=True):
    fuentes = pipeline.cargar_config()["criterios"]
    original = next(fuente for fuente in fuentes if fuente["sigla"] == cfg["modifica"])
    base = Path(destino_raiz or pipeline.RAIZ) / "rmf" / str(anio) / original["carpeta"]
    if not (base / "_meta.json").is_file():
        raise ValueError(f"{cfg['sigla']}: falta extraer el anexo original {cfg['modifica']}")
    return _construir(pdf, anio, cfg, destino_raiz, escribir, _leer_criterios(base))


def _cambio(previos, estatus, clave, titulo, texto):
    vigente = previos.get(("vigente", clave))
    derogado = previos.get(("derogado", clave))
    if estatus == "derogado" and vigente:
        return "derogacion"
    previo = derogado if estatus == "derogado" else vigente or derogado
    if previo is None:
        return "adicion"
    if (titulo, texto.split()) != (previo[0], previo[1].split()):
        return "reforma"
    raise ValueError(f"{clave}: se volvió a publicar sin cambios")


def _construir(pdf, anio, cfg, destino_raiz, escribir, previos=None):
    modificacion = previos is not None
    lineas = list(leer_lineas(pdf, cfg["publicacion_dof"]))
    contenido = [i for i, (_, linea) in enumerate(lineas) if linea.strip() == "Contenido"]
    comienzos = [i for i, (_, linea) in enumerate(lineas) if VIGENTES.fullmatch(linea.strip())]
    if len(contenido) != 1 or len(comienzos) != 2 or not contenido[0] < comienzos[0]:
        raise ValueError(f"{cfg['sigla']}: no se distinguen las secciones Contenido y cuerpo")
    corte = comienzos[1]
    lineas_indice = lineas[contenido[0] + 1:corte]
    indice = _segmentar(lineas_indice, [] if modificacion else None)
    omisiones = [] if modificacion else None
    cuerpo = _segmentar(lineas[corte:], omisiones)
    resumen = {
        "criterios": len(cuerpo),
        "vigentes": sum(estatus == "vigente" for estatus, _ in cuerpo),
        "derogados": sum(estatus == "derogado" for estatus, _ in cuerpo),
        "faltan_en_cuerpo": sorted(f"{estatus}: {clave}" for estatus, clave in indice.keys() - cuerpo.keys()),
        "sobran_en_cuerpo": sorted(f"{estatus}: {clave}" for estatus, clave in cuerpo.keys() - indice.keys()),
    }
    if resumen["faltan_en_cuerpo"] or resumen["sobran_en_cuerpo"]:
        return resumen

    if modificacion:
        resumen.update({cambio: [] for cambio in CAMBIOS})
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
            titulo_indice = _titulo_en_lineas(indice[id_seccion]["lineas"])
            titulo, lineas_texto = _separar_titulo(entrada, titulo_indice, clave)
            fm = {
                "clave": clave, "titulo": titulo, "anexo": cfg["anexo"], "grupo": entrada["grupo"],
                "estatus": estatus, "publicacion_dof": cfg["publicacion_dof"], "pagina_pdf": entrada["pagina_pdf"],
                "fuente_url": cfg["url"], "sha256_fuente": sha,
            }
            ruta = Path("criterios") / directorio / nombre_archivo(clave)
            texto = _texto_criterio(lineas_texto)
            if modificacion:
                cambio = _cambio(previos, estatus, clave, titulo, texto)
                resumen[cambio].append(clave)
                fm.update(modifica=cfg["modifica"], numero=cfg["numero"], resolucion=_resolucion(cfg), cambio=cambio)
            archivos[ruta] = pipeline.front_matter(fm) + "\n" + texto
            enlaces.append(f"- [{clave}]({ruta.as_posix()}) {titulo}")
        enlaces.append("")
    if modificacion:
        enlaces.extend(["## Contenido publicado", "", "```text",
                        "\n".join(linea for _, linea in lineas_indice).strip("\n"), "```", ""])
        if omisiones:
            enlaces.extend(["## Omisiones señaladas en el cuerpo", "", "```text", "\n".join(omisiones), "```", ""])
    if escribir:
        meta = {**cfg, "anio": anio, "fuente_url": cfg["url"], "sha256_fuente": sha, **resumen}
        archivos[Path("_meta.json")] = json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
        archivos[Path("_indice.md")] = "\n".join(enlaces)
        for ruta, texto in archivos.items():
            destino = base / ruta
            destino.parent.mkdir(parents=True, exist_ok=True)
            destino.write_text(texto, encoding="utf-8")
    return resumen


def _resolucion(cfg):
    return f"{cfg['numero']}a modificación al Anexo {cfg['anexo']}"


def validar(raiz, anio=None):
    cfg = pipeline.cargar_config(Path(raiz) / "fuentes.json")
    anio = anio or cfg["anio_vigencia_actual"]
    errores = []
    fichas = {}
    historiales = {}
    fuentes = sorted(cfg.get("criterios", []), key=lambda fuente: fuente["publicacion_dof"])
    for anexo in fuentes:
        modificacion = anexo["tipo"] == "modificacion"
        original = fichas.get(anexo.get("modifica"), {})
        historial = historiales.get(anexo.get("modifica"), {})
        actuales = {}
        cambios = {cambio: [] for cambio in CAMBIOS}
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
        campos_meta = ("tipo", "anexo", "publicacion_dof")
        if modificacion:
            campos_meta += ("modifica", "numero")
        for campo in campos_meta:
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
            if not isinstance(clave, str):
                continue
            actuales[estatus, clave] = fm.get("titulo", ""), texto
            if modificacion:
                _validar_cambio(anexo, fm, texto, estatus, original, historial, cambios, etiqueta, errores)
        esperados = {"criterios": sum(conteos.values()), "vigentes": conteos["vigente"],
                     "derogados": conteos["derogado"]}
        for campo, valor in esperados.items():
            if meta.get(campo) != valor or (valor == 0 and (not modificacion or campo == "criterios")):
                errores.append(f"{anexo['sigla']}: conteo {campo} incorrecto ({valor} archivos)")
        if modificacion:
            for cambio, claves in cambios.items():
                declaradas = meta.get(cambio)
                if not isinstance(declaradas, list) or not all(isinstance(clave, str) for clave in declaradas) or sorted(declaradas) != sorted(claves):
                    errores.append(f"{anexo['sigla']}: lista de {cambio} incorrecta en _meta.json")
            historial.update(actuales)
        else:
            fichas[anexo["sigla"]] = actuales
            historiales[anexo["sigla"]] = actuales.copy()
    return errores


def _validar_cambio(cfg, fm, texto, estatus, original, historial, cambios, etiqueta, errores):
    clave = fm["clave"]
    cambio = fm.get("cambio")
    for campo, valor in (("modifica", cfg["modifica"]), ("numero", cfg["numero"]), ("resolucion", _resolucion(cfg))):
        if fm.get(campo) != valor:
            errores.append(f"{etiqueta}: {campo} incorrecto")
    if cambio not in CAMBIOS:
        errores.append(f"{etiqueta}: cambio inválido")
        return

    cambios[cambio].append(clave)
    existia_original = any((estado, clave) in original for estado in SECCIONES)
    existia_antes = any((estado, clave) in historial for estado in SECCIONES)
    if cambio == "adicion":
        if existia_original or existia_antes:
            errores.append(f"{etiqueta}: la adición ya existía")
    elif not existia_antes:
        errores.append(f"{etiqueta}: la {cambio} no refiere a un criterio anterior")
    else:
        anterior = original if existia_original else historial
        try:
            esperado = _cambio(anterior, estatus, clave, fm.get("titulo"), texto)
        except ValueError as exc:
            errores.append(f"{etiqueta}: {exc}")
        else:
            if esperado != cambio:
                errores.append(f"{etiqueta}: cambio incorrecto ({cambio}; esperado {esperado})")
