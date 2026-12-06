"""Lee los cambios a la RMF que enuncia el resolutivo PRIMERO."""
import re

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
