"""Validación de rmf/<anio>/<carpeta>/ (una regla por archivo). Devuelve (errores, avisos)."""
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

from . import rmf, rmf_modificacion, store, versiones
from .ids import nombre_archivo

REQ = ["ley", "nombre_ley", "vigencia_anio", "publicacion_dof", "fuente_url", "fecha_descarga", "regla", "titulo",
       "ubicacion", "estatus", "pagina_pdf", "sha256_fuente", "fundamento", "referencias_leyes", "referencias_reglas"]
RE_NOMBRE = re.compile(r"^regla-(\d{1,2}(?:\.\d{1,3}){1,4})\.md$")


def _clave(rid):
    return tuple(int(x) for x in rid.split("."))


def _carpetas(raiz):
    base = Path(raiz) / "rmf"
    if not base.is_dir():
        return []
    return sorted(m.parent for m in base.glob("*/*/_meta.json"))


def _contar_en_pdf(pdf, primera):
    """Cuenta reglas con una ruta DISTINTA a la del extractor: texto plano (pdftotext -layout), sin tipografía,
    número de regla al margen izquierdo con texto a continuación, a partir del Título 1.
    Acepta hasta 7 niveles (el extractor, 5): si el PDF trae un nivel que el extractor no conoce, el conteo difiere."""
    txt = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, text=True, check=True).stdout.splitlines()
    ini = next(i for i, l in enumerate(txt) if re.match(r"^\s*T[ií]tulo 1\.\s+Disposiciones generales\s*$", l))
    pat = re.compile(r"^\s{0,4}(\d{1,2}(?:\.\d{1,3}){1,6})\.\s{2,}\S")
    return len({m.group(1) for l in txt[ini:] if (m := pat.match(l))})


REQ_MOD = {
    "regla", "modifica", "resolucion", "numero", "publicacion_dof", "cambio",
    "alcance", "pagina_pdf", "fuente_url", "sha256_fuente",
}
META_MOD = {
    "sigla", "modifica", "numero", "nombre_oficial", "publicacion_dof",
    "fuente_url", "sha256_pdf", "otros_cambios", *rmf_modificacion.CAMPOS_REGLAS.values(),
}


def _validar_modificacion(d, meta, usar_pdf, originales, adicionadas, errores, avisos):
    etiqueta = f"{d.parent.name}/{d.name}"
    inicio_errores = len(errores)
    if falta := META_MOD - meta.keys():
        errores.append(f"{etiqueta}: _meta.json sin {sorted(falta)}")
        return
    for nombre in ("resolutivo.md", "transitorios.md"):
        ruta = d / nombre
        if not ruta.is_file() or not ruta.read_text(encoding="utf-8").strip():
            errores.append(f"{etiqueta}: falta texto en {nombre}")
    if len(errores) != inicio_errores:
        return

    archivos = {}
    for p in sorted((d / "reglas").glob("regla-*.md")):
        m = RE_NOMBRE.fullmatch(p.name)
        if not m:
            errores.append(f"{etiqueta}: nombre de archivo inválido {p.name}")
            continue
        archivos[m.group(1)] = p

    resolutivo = (d / "resolutivo.md").read_text(encoding="utf-8")
    cambios = rmf_modificacion.parsear_primero(resolutivo)
    declaradas = rmf_modificacion.expandir_cambios(cambios, archivos)
    for tipo, campo in rmf_modificacion.CAMPOS_REGLAS.items():
        esperadas = sorted(declaradas[tipo], key=_clave)
        if meta[campo] != esperadas:
            errores.append(f"{etiqueta}: {campo} no coincide con el resolutivo")
    if meta["otros_cambios"] != cambios["otros"]:
        errores.append(f"{etiqueta}: otros_cambios no coincide con el resolutivo")
    ids = set().union(*declaradas.values())
    if ids != archivos.keys():
        errores.append(f"{etiqueta}: faltan {sorted(ids - archivos.keys())}, sobran {sorted(archivos.keys() - ids)}")

    disponibles = originales | adicionadas
    nuevas = set()
    for rid in sorted(archivos.keys() & ids, key=_clave):
        p = archivos[rid]
        ref = f"{etiqueta}/{p.name}"
        fm, cuerpo = store.parse_front_matter(p.read_text(encoding="utf-8"))
        if falta := REQ_MOD - fm.keys():
            errores.append(f"{ref}: front matter sin {sorted(falta)}")
            continue
        tipos = [tipo for tipo in declaradas if rid in declaradas[tipo]]
        alcances = [a for tipo in tipos for a in declaradas[tipo][rid] if a]
        esperados = {
            "regla": rid, "cambio": tipos[0], "alcance": "; ".join(alcances),
            "resolucion": f"{meta['numero']}a RM", "sha256_fuente": meta["sha256_pdf"],
            **{campo: meta[campo] for campo in ("modifica", "numero", "publicacion_dof", "fuente_url")},
        }
        for campo, valor in esperados.items():
            if fm[campo] != valor:
                errores.append(f"{ref}: {campo} debe ser {valor!r}")
        if type(fm["pagina_pdf"]) is not int or fm["pagina_pdf"] < 1:
            errores.append(f"{ref}: pagina_pdf inválida")
        if not cuerpo.split("\n## Fundamento", 1)[0].strip():
            errores.append(f"{ref}: fragmento vacío")
        if tipos[0] == "adicion" and not alcances:
            if rid in disponibles:
                errores.append(f"{ref}: la regla adicionada completa ya existe")
            nuevas.add(rid)
        elif rid not in disponibles:
            errores.append(f"{ref}: la regla no existe en la RMF base ni en una adición anterior")

    if usar_pdf:
        archivo = meta.get("archivo", f"{meta['numero']}aRM.pdf")
        pdf = d.parents[2] / "fuentes" / d.parent.name / archivo
        if not pdf.is_file():
            avisos.append(f"{etiqueta}: sin PDF local para el cruce (fuentes/ está ignorado por git)")
        elif rmf.sha256(pdf) != meta["sha256_pdf"]:
            errores.append(f"{etiqueta}: el PDF local no coincide con el sha256 de _meta.json")
        else:
            cfg = {"archivo": archivo}
            cruce = rmf_modificacion.construir_modificacion(pdf, d.parent.name, cfg, escribir=False)
            faltan, sobran = cruce["faltan_en_cuerpo"], cruce["sobran_en_cuerpo"]
            if faltan or sobran or cruce["reglas"] != len(archivos):
                errores.append(f"{etiqueta}: cruce con PDF: faltan {faltan}, sobran {sobran}, "
                               f"{cruce['reglas']} fragmentos vs {len(archivos)} archivos")
            else:
                avisos.append(f"{etiqueta}: cruce con PDF: {len(archivos)} fragmentos (OK)")
    if len(errores) == inicio_errores:
        adicionadas.update(nuevas)


def validar(raiz, usar_pdf=False):
    raiz = Path(raiz)
    errores, avisos = [], []
    carpetas = [(d, json.loads((d / "_meta.json").read_text(encoding="utf-8"))) for d in _carpetas(raiz)]
    originales, adicionadas = defaultdict(set), defaultdict(set)
    modificaciones = []
    for d, meta in carpetas:
        etiqueta = f"{d.parent.name}/{d.name}"
        if meta.get("anexo") in (3, 7):
            continue  # Los criterios y sus modificaciones se validan en criterios.validar.
        if meta.get("tipo") == "modificacion":
            modificaciones.append((d, meta))
            continue
        if not (d / "reglas").is_dir():
            continue
        archivos = sorted((d / "reglas").glob("regla-*.md"))
        ids = []
        for p in archivos:
            m = RE_NOMBRE.match(p.name)
            if not m:
                errores.append(f"{etiqueta}: nombre de archivo inválido {p.name}")
                continue
            rid = m.group(1)
            ids.append(rid)
            fm, cuerpo = store.parse_front_matter(p.read_text(encoding="utf-8"))
            falta = [k for k in REQ if k not in fm]
            if falta:
                errores.append(f"{etiqueta}/{p.name}: front matter sin {falta}")
                continue
            if fm["regla"] != rid:
                errores.append(f"{etiqueta}/{p.name}: regla={fm['regla']!r} no coincide con el nombre")
            if not fm["titulo"].strip():
                errores.append(f"{etiqueta}/{p.name}: sin título")
            if fm["sha256_fuente"] != meta["sha256_pdf"]:
                errores.append(f"{etiqueta}/{p.name}: sha256_fuente distinto al de _meta.json")
            if fm["estatus"] not in ("vigente", "derogado"):
                errores.append(f"{etiqueta}/{p.name}: estatus {fm['estatus']!r} no permitido")
            texto = re.sub(r"^# Regla[^\n]*\n", "", cuerpo.split("\n## Fundamento", 1)[0]).strip()
            if len(texto) < 20:
                errores.append(f"{etiqueta}/{p.name}: texto vacío o demasiado corto")
            # el fundamento citado debe existir en la base (solo para las leyes que ya están en ella)
            for sigla, arts in fm["referencias_leyes"].items():
                vley = versiones.vista(raiz, sigla, fm["vigencia_anio"])
                if vley is None:
                    continue
                for a in arts:
                    try:
                        if vley.archivo(nombre_archivo(a)) is None:
                            avisos.append(f"{etiqueta}/{p.name}: cita {sigla} {a}, que no existe en la base")
                    except Exception:
                        avisos.append(f"{etiqueta}/{p.name}: cita {sigla} {a}, con identificador no interpretable")
        originales[d.parent.name, meta["sigla"]].update(ids)
        # conteo y secuencia
        if len(ids) != meta["reglas_extraidas"]:
            errores.append(f"{etiqueta}: {len(ids)} archivos vs {meta['reglas_extraidas']} en _meta.json")
        if len(set(ids)) != len(ids):
            errores.append(f"{etiqueta}: reglas repetidas")
        grupos = defaultdict(list)
        for rid in ids:
            p = rid.split(".")
            grupos[".".join(p[:-1])].append(int(p[-1]))
        for g, v in grupos.items():
            hueco = sorted(set(range(1, max(v) + 1)) - set(v))
            if hueco:
                errores.append(f"{etiqueta}: faltan reglas {[g + '.' + str(h) for h in hueco[:6]]}")
        for nombre in ("glosario.md", "preambulo.md", "transitorios.md", "_indice.md"):
            if not (d / nombre).exists():
                errores.append(f"{etiqueta}: falta {nombre}")
        avisos.append(f"{etiqueta}: {len(ids)} reglas, de la {meta['primera_regla']} a la {meta['ultima_regla']}")
        if usar_pdf:
            pdf = raiz / "fuentes" / str(d.parent.name) / meta.get("archivo", "RMF.pdf")
            if pdf.exists():
                if rmf.sha256(pdf) != meta["sha256_pdf"]:
                    avisos.append(f"{etiqueta}: el PDF local no coincide con el sha256 de _meta.json; se omite el cruce")
                else:
                    n = _contar_en_pdf(pdf, meta["primera_regla"])
                    if n != len(ids):
                        errores.append(f"{etiqueta}: cruce con pdftotext -layout: {n} reglas vs {len(ids)} archivos")
                    else:
                        avisos.append(f"{etiqueta}: cruce con pdftotext -layout: {n} reglas = {len(ids)} archivos (OK)")
            else:
                avisos.append(f"{etiqueta}: sin PDF local para el cruce (fuentes/ está ignorado por git)")
    for d, meta in sorted(modificaciones, key=lambda par: (
        par[0].parent.name, par[1].get("publicacion_dof", ""), par[1].get("numero", 0)
    )):
        clave = d.parent.name, meta.get("modifica")
        _validar_modificacion(d, meta, usar_pdf, originales[clave], adicionadas[clave], errores, avisos)
    return errores, avisos
