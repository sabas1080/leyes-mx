"""Extracción de convenios fiscales y protocolos publicados en el DOF."""
import re
from html.parser import HTMLParser


class _Nota(HTMLParser):
    bloques = {"p", "br", "td", "tr", "div", "center", "h1", "h2"}

    def __init__(self):
        super().__init__()
        self.profundidad = 0
        self.omitir = False
        self.texto = []
        self.parrafos = []

    def separar(self):
        texto = " ".join("".join(self.texto).split())
        if texto:
            self.parrafos.append(texto)
        self.texto.clear()

    def handle_starttag(self, tag, attrs):
        if not self.profundidad:
            if dict(attrs).get("id") == "DivDetalleNota":
                self.profundidad = 1
            return
        if tag in {"title", "style"}:
            self.omitir = True
        if tag == "div":
            self.profundidad += 1
        if tag in self.bloques:
            self.separar()

    def handle_endtag(self, tag):
        if tag in {"title", "style"}:
            self.omitir = False
        if self.profundidad and tag in self.bloques:
            self.separar()
            if tag == "div":
                self.profundidad -= 1

    def handle_data(self, data):
        if self.profundidad and not self.omitir:
            self.texto.append(data)


def parrafos_dof(html):
    nota = _Nota()
    nota.feed(html)
    nota.close()
    return nota.parrafos


_ARTICULO = re.compile(r"Art[íi]culo (\d+(?:-[A-Z])?)(?:\s+(.*))?", re.I)
_ROMANO = re.compile(r"Art[íi]culo ([IVX]+)", re.I)
_ROMS = ("I", "II", "III", "IV", "V", "VI", "VII")


def _cierre(parrafos, inicio):
    return next(i for i in range(inicio, len(parrafos))
                if parrafos[i].casefold().startswith("en fe de lo cual"))


def _articulos(parrafos, esperados, patron):
    marcas = [(i, m) for i, texto in enumerate(parrafos)
              if (m := patron.fullmatch(texto))]
    encontrados = [m[1].upper() for _, m in marcas]
    if encontrados != esperados:
        raise ValueError(f"artículos esperados {esperados}; encontrados {encontrados}")
    for (inicio, marca), fin in zip(marcas, [i for i, _ in marcas[1:]] + [len(parrafos)]):
        cuerpo = parrafos[inicio + 1:fin]
        titulo = marca[2] if patron is _ARTICULO else parrafos[inicio]
        if patron is _ARTICULO and not titulo and cuerpo:
            titulo, *cuerpo = cuerpo
        if not cuerpo:
            raise ValueError(f"artículo vacío: {marca[1]}")
        yield marca[1].upper(), titulo, cuerpo


def _ids_convenio(cfg):
    ids = [str(n) for n in range(1, cfg["ultimo_articulo"] + 1)]
    for extra in cfg.get("articulos_intercalados", []):
        ids.insert(ids.index(extra.split("-")[0]) + 1, extra)
    return ids


def _nombre_articulo(articulo):
    numero, separador, sufijo = articulo.partition("-")
    return f"art-{numero.zfill(2) if numero.isdigit() else numero}{separador}{sufijo}.md"


def extraer(html, cfg, documento):
    """Devuelve los archivos de una nota con su texto y metadatos de artículo."""
    parrafos = parrafos_dof(html)
    inicio_decreto = next(i for i, t in enumerate(parrafos) if t.upper().startswith("DECRETO "))
    fin_decreto = next(i for i, t in enumerate(parrafos)
                       if t.casefold().startswith("la presente es copia fiel"))
    fin_nota = next(i for i, t in enumerate(parrafos)
                   if t.casefold().startswith("en el documento que usted"))
    if fin_nota > fin_decreto + 2:
        fin_nota = fin_decreto + 2  # certificación y firma, antes de encabezados de página
    archivos = {}
    carpeta = documento["documento"]
    if carpeta == "convenio":
        inicio = next(i for i, t in enumerate(parrafos) if _ARTICULO.fullmatch(t))
        cierre = _cierre(parrafos, inicio)
        for art, titulo, cuerpo in _articulos(parrafos[inicio:cierre], _ids_convenio(cfg), _ARTICULO):
            archivos[f"convenio/{_nombre_articulo(art)}"] = (carpeta, art, titulo, cuerpo, [])
        protocolo = parrafos.index("PROTOCOLO", cierre)
        fin_protocolo = _cierre(parrafos, protocolo)
        nombre_protocolo = documento["protocolo_integrante"]
        archivos[f"{nombre_protocolo}/protocolo.md"] = (
            nombre_protocolo, None, parrafos[protocolo], parrafos[protocolo + 1:fin_protocolo], [])
        decreto = parrafos[inicio_decreto:inicio] + parrafos[cierre:protocolo] + parrafos[fin_protocolo:fin_nota]
        ruta_decreto = "decreto.md"
    else:
        inicio = next(i for i, t in enumerate(parrafos) if _ROMANO.fullmatch(t))
        cierre = _cierre(parrafos, inicio)
        esperados = list(_ROMS[:documento["ultimo_articulo"]])
        for art, titulo, cuerpo in _articulos(parrafos[inicio:cierre], esperados, _ROMANO):
            afectados = documento["modificaciones"].get(art, [])
            archivos[f"{carpeta}/{_nombre_articulo(art)}"] = (carpeta, art, titulo, cuerpo, afectados)
        decreto = parrafos[inicio_decreto:inicio] + parrafos[cierre:fin_nota]
        ruta_decreto = f"{carpeta}/decreto.md"
    archivos[ruta_decreto] = (carpeta, None, decreto[0], decreto[1:], [])
    return archivos


def _metadatos(cfg, nota, archivo, huella):
    documento, articulo, titulo, _, afectados = archivo
    campos = {
        "tratado": cfg["nombre_oficial"],
        "pais": cfg["pais"],
        "documento": documento,
        "articulo": articulo,
        "titulo": titulo,
        "publicacion_dof": nota["publicacion_dof"],
        "nota_dof": nota["nota_dof"],
        "fuente_url": nota["fuente_url"],
        "sha256_fuente": huella,
    }
    if afectados:
        campos["modifica_articulos"] = afectados
    return campos


def generar(raiz, configuracion, revisado_el, descargar=False):
    from .pipeline import descargar_texto, front_matter, sha256_archivo
    import json

    salida = {}
    for cfg in configuracion:
        base = raiz / "tratados" / cfg["pais"]
        documentos = []
        for nota in cfg["documentos"]:
            html = raiz / "fuentes" / "tratados" / f'{nota["nota_dof"]}.html'
            if descargar:
                descargar_texto(nota["fuente_url"], html)
            huella = sha256_archivo(html)
            documentos.append({**nota, "sha256_fuente": huella})
            for ruta, archivo in extraer(html.read_text(encoding="utf-8"), cfg, nota).items():
                campos = _metadatos(cfg, nota, archivo, huella)
                cuerpo = "\n\n".join(archivo[3])
                salida[base / ruta] = front_matter(campos) + "\n" + cuerpo + "\n"
        meta = {k: v for k, v in cfg.items() if k != "documentos"}
        meta.update(documentos=documentos, revisado_el=revisado_el)
        salida[base / "_meta.json"] = json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
    for ruta, texto in salida.items():
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_text(texto, encoding="utf-8")


def _inventario(cfg, nota):
    carpeta = nota["documento"]
    if carpeta == "convenio":
        protocolo = nota["protocolo_integrante"]
        return {
            **{f"convenio/{_nombre_articulo(art)}": ("convenio", art)
               for art in _ids_convenio(cfg)},
            "decreto.md": ("convenio", None),
            f"{protocolo}/protocolo.md": (protocolo, None),
        }
    return {
        **{f"{carpeta}/{_nombre_articulo(art)}": (carpeta, art)
           for art in _ROMS[:nota["ultimo_articulo"]]},
        f"{carpeta}/decreto.md": (carpeta, None),
    }


def validar(raiz, configuracion):
    import json
    from datetime import date

    from .store import parse_front_matter

    errores = []
    for cfg in configuracion:
        base = raiz / "tratados" / cfg["pais"]
        try:
            meta = json.loads((base / "_meta.json").read_text(encoding="utf-8"))
            date.fromisoformat(meta["revisado_el"])
            notas = meta["documentos"]
            if len(notas) != len(cfg["documentos"]) or any(
                meta[k] != v for k, v in cfg.items() if k != "documentos"
            ):
                raise ValueError("metadatos distintos de fuentes.json")
            inventario = set()
            for prevista, nota in zip(cfg["documentos"], notas):
                huella = nota["sha256_fuente"]
                if not re.fullmatch(r"[0-9a-f]{64}", huella) or any(
                    nota[k] != v for k, v in prevista.items()
                ):
                    raise ValueError(f"metadatos inválidos de la nota {prevista['nota_dof']}")
                for ruta, (documento, art) in _inventario(cfg, nota).items():
                    inventario.add(ruta)
                    try:
                        campos, cuerpo = parse_front_matter((base / ruta).read_text(encoding="utf-8"))
                        titulo = campos.get("titulo")
                        afectados = nota.get("modificaciones", {}).get(art, [])
                        esperados = _metadatos(cfg, nota, (documento, art, titulo, [], afectados), huella)
                        if campos != esperados or not titulo or not cuerpo.strip():
                            raise ValueError("metadatos inválidos o cuerpo vacío")
                    except (OSError, ValueError) as exc:
                        errores.append(f"{cfg['pais']}/{ruta}: {exc}")
            sobrantes = {p.relative_to(base).as_posix() for p in base.rglob("*.md")} - inventario
            errores.extend(f"{cfg['pais']}/{ruta}: archivo no declarado" for ruta in sorted(sobrantes))
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
            errores.append(f"{cfg['pais']}/_meta.json: {exc}")
    return errores
