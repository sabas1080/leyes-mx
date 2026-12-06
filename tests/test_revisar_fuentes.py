import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "scripts"))
import revisar_dof
import revisar_sat


class TestDof(unittest.TestCase):
    def test_fixture_filtra_ediciones_dependencias_y_titulos(self):
        datos = json.loads((RAIZ / "tests/fixtures/sidof-13-11-2026.json").read_text())
        nombres = revisar_dof.patrones(revisar_dof.pipeline.cargar_config())
        encontrados = revisar_dof.extraer(datos, nombres)
        self.assertEqual([n["codNota"] for n in encontrados], [5803757, 5803758])
        self.assertTrue(encontrados[0]["url"].endswith("codigo=5803757&fecha=13/11/2026"))
        self.assertIn("Ley de Ingresos de la Federación", encontrados[0]["coincide_con"])


class TestSat(unittest.TestCase):
    def test_fixture_incluye_pdf_ignora_anticipadas_y_detecta_nuevas(self):
        html = (RAIZ / "tests/fixtures/minisitio-rmf2026.html").read_text()
        base = "https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/"
        actual = revisar_sat.extraer(html, base)
        self.assertEqual(len(actual), 5)
        self.assertFalse(any("anticipada" in x["url"].lower() for x in actual))
        anterior = actual[:-1]
        guardado, nuevas, desaparecidas = revisar_sat.revisar(html, anterior, base)
        self.assertEqual(guardado, actual)
        self.assertEqual(nuevas, [actual[-1]])
        self.assertEqual(desaparecidas, [])

    def test_lista_versionada_y_actualizar_desde_html_local(self):
        html = (RAIZ / "tests/fixtures/minisitio-rmf2026.html").read_text()
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "_minisitio.json"
            anterior = revisar_sat.extraer(html)[:-1]
            ruta.write_text(json.dumps(anterior))
            self.assertEqual(len(revisar_sat.leer_lista(ruta)), 4)


if __name__ == "__main__":
    unittest.main()
