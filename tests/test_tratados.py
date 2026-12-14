"""Pruebas de los convenios fiscales extraídos del DOF."""
import json
import re
import shutil
import tarfile
import tempfile
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from leyes_mx import tratados
from leyes_mx.store import parse_front_matter
from scripts import empaquetar_datos


class TratadosTest(unittest.TestCase):
    def test_articulo_uno_eua(self):
        html = (RAIZ / "tests/fixtures/tratado-eua.html").read_text(encoding="utf-8")
        parrafos = tratados.parrafos_dof(html)
        self.assertEqual(parrafos[:2], ["ARTICULO 1", "AMBITO GENERAL"])
        inicio = "El presente Convenio se aplica a las personas residentes"
        self.assertTrue(re.sub(r"^1\. ", "", parrafos[2]).startswith(inicio))
        ruta = RAIZ / "tratados/eua/convenio/art-01.md"
        _, cuerpo = parse_front_matter(ruta.read_text(encoding="utf-8"))
        self.assertTrue(re.sub(r"^1\. ", "", cuerpo.strip()).startswith(inicio))

    def test_articulo_uno_china(self):
        html = (RAIZ / "tests/fixtures/tratado-china.html").read_text(encoding="utf-8")
        parrafos = tratados.parrafos_dof(html)
        self.assertEqual(parrafos[0], "Artículo 1 AMBITO SUBJETIVO")
        _, cuerpo = parse_front_matter(
            (RAIZ / "tratados/china/convenio/art-01.md").read_text(encoding="utf-8")
        )
        self.assertEqual(cuerpo.strip(), parrafos[1])

    def test_inventario_y_secuencia(self):
        cfg = json.loads((RAIZ / "fuentes.json").read_text(encoding="utf-8"))
        self.assertEqual(tratados.validar(RAIZ, cfg["tratados"]), [])
        for pais, ultimo, intercalados in (("eua", 30, {"11-A"}), ("china", 29, set())):
            rutas = (RAIZ / "tratados" / pais / "convenio").glob("art-*.md")
            ids = set()
            for ruta in rutas:
                campos, cuerpo = parse_front_matter(ruta.read_text(encoding="utf-8"))
                self.assertTrue(cuerpo.strip(), ruta)
                ids.add(campos["articulo"])
            self.assertEqual(ids, {str(n) for n in range(1, ultimo + 1)} | intercalados)

    def test_modificaciones_fechadas(self):
        carpeta = RAIZ / "tratados/eua"
        for ruta, fecha, afectados in (
            ("protocolo-1994/art-I.md", "1996-01-25", ["27"]),
            ("protocolo-2002/art-II.md", "2003-07-22", ["10"]),
            ("protocolo-2002/art-III.md", "2003-07-22", ["11-A"]),
        ):
            campos, _ = parse_front_matter((carpeta / ruta).read_text(encoding="utf-8"))
            self.assertEqual(campos["publicacion_dof"], fecha)
            self.assertEqual(campos["modifica_articulos"], afectados)


    def test_paquete_con_tratados(self):
        origen = RAIZ / "tratados"
        with tempfile.TemporaryDirectory() as temporal:
            raiz = Path(temporal) / "datos"
            salida = Path(temporal) / "paquete"
            shutil.copytree(origen, raiz / "tratados")
            empaquetar_datos.construir(raiz, salida, "2026.12.14", "2026-12-14")
            with tarfile.open(salida / empaquetar_datos.NOMBRE_TARBALL) as tar:
                integridad = json.load(tar.extractfile("INTEGRIDAD.json"))["archivos"]
                esperados = {p.relative_to(RAIZ).as_posix(): p for p in origen.rglob("*") if p.is_file()}
                self.assertEqual(set(integridad), set(esperados))
                for nombre, ruta in esperados.items():
                    datos = ruta.read_bytes()
                    self.assertEqual(tar.extractfile(nombre).read(), datos)
                    self.assertEqual(integridad[nombre], empaquetar_datos.sha256_bytes(datos))


if __name__ == "__main__":
    unittest.main()
