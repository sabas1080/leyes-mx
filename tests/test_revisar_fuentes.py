import io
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
    def test_aviso_sat_y_condicion_del_flujo(self):
        flujo = (RAIZ / ".github/workflows/actualizar.yml").read_text()
        self.assertIn("scripts/revisar_sat.py --issue-md > issue-sat.md", flujo)
        self.assertIn("if: steps.sat.outputs.rc == '1' && steps.opciones.outputs.dry == 'false'", flujo)
        fixture = RAIZ / "tests/fixtures/minisitio-rmf2026.html"
        actual = revisar_sat.extraer(fixture.read_text(), anio=2026)
        vieja = {"texto": "Anterior", "url": "https://example.org/anterior.pdf"}
        alta = f"## Ligas nuevas\n\n- {actual[-1]['texto']}: {actual[-1]['url']}"
        baja = "## Ligas que ya no aparecen\n\n- Anterior: https://example.org/anterior.pdf"
        for anterior, esperado in (
            (actual[:-1], alta),
            (actual + [vieja], baja),
            (actual[:-1] + [vieja], alta + "\n\n" + baja),
            (actual, ""),
        ):
            with self.subTest(aviso=esperado), patch.object(revisar_sat, "leer_lista", return_value=anterior), \
                    patch("sys.stdout", new_callable=io.StringIO) as salida:
                rc = revisar_sat.main(["--anio", "2026", "--html-local", str(fixture), "--issue-md"])
                self.assertEqual(rc, 1 if esperado else 0)
                self.assertEqual(salida.getvalue().strip(), esperado)

    def test_fixture_incluye_pdf_ignora_anticipadas_y_detecta_nuevas(self):
        html = (RAIZ / "tests/fixtures/minisitio-rmf2026.html").read_text()
        base = "https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/"
        actual = revisar_sat.extraer(html, base, 2026)
        self.assertEqual(len(actual), 5)
        self.assertFalse(any("anticipada" in x["url"].lower() for x in actual))
        anterior = actual[:-1]
        guardado, nuevas, desaparecidas = revisar_sat.revisar(html, anterior, base, 2026)
        self.assertEqual(guardado, actual)
        self.assertEqual(nuevas, [actual[-1]])
        self.assertEqual(desaparecidas, [])

    def test_ligas_rgce_rfa_y_anticipadas_no_son_nuevas(self):
        html = """<a href="documentos2026/rgce/anexos/nuevo.pdf">Anexo RGCE</a>
<a href="documentos2026/rfa/rfa/nuevo.pdf">RFA</a>
<a href="documentos2026/rmf/anticipadas/nuevo.pdf">RMF versión anticipada</a>"""
        base = "https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/"
        anterior = revisar_sat.extraer((RAIZ / "tests/fixtures/minisitio-rmf2026.html").read_text(), base, 2026)
        _, nuevas, _ = revisar_sat.revisar(html, anterior, base, 2026)
        self.assertEqual(nuevas, [])

    def test_lista_versionada_y_actualizar_desde_html_local(self):
        html = (RAIZ / "tests/fixtures/minisitio-rmf2026.html").read_text()
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "_minisitio.json"
            anterior = revisar_sat.extraer(html, anio=2026)[:-1]
            ruta.write_text(json.dumps(anterior))
            self.assertEqual(len(revisar_sat.leer_lista(ruta)), 4)


if __name__ == "__main__":
    unittest.main()
