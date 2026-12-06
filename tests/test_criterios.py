"""Cotejo de criterios contra los anexos originales publicados en el DOF."""
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from leyes_mx import criterios, pipeline, store  # noqa: E402


class AnexosOriginales(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.raiz = Path(tmp.name)
        cls.resumenes = {}

    def extraer(self, sigla):
        if sigla not in self.resumenes:
            cfg = next(c for c in pipeline.cargar_config()["criterios"] if c["sigla"] == sigla)
            pdf = RAIZ / "fuentes" / "2026" / cfg["archivo"]
            if not pdf.is_file():
                self.skipTest(f"Falta {cfg['archivo']}")
            self.resumenes[sigla] = criterios.construir_anexo(pdf, 2026, cfg, self.raiz)
        return self.resumenes[sigla], self.raiz / "rmf" / "2026" / f"anexo-{sigla[1:]}" / "criterios"

    def comprobar_cruce(self, sigla):
        resumen, carpeta = self.extraer(sigla)
        self.assertEqual(resumen["faltan_en_cuerpo"], [])
        self.assertEqual(resumen["sobran_en_cuerpo"], [])
        self.assertGreater(resumen["vigentes"], 0)
        self.assertGreater(resumen["derogados"], 0)
        self.assertEqual(resumen["criterios"], len(list(carpeta.rglob("criterio-*.md"))))

    def test_a7_cruce(self):
        self.comprobar_cruce("A7")

    def test_a7_1cff(self):
        _, carpeta = self.extraer("A7")
        fm, _ = store.parse_front_matter((carpeta / "criterio-1-CFF-N.md").read_text(encoding="utf-8"))
        self.assertTrue(fm["titulo"].startswith("Crédito fiscal. Es firme cuando han transcurrido"))
        self.assertEqual(fm["estatus"], "vigente")

    def test_a7_7cff_derogado(self):
        _, carpeta = self.extraer("A7")
        for ruta, estatus, titulo in (
            (carpeta, "vigente", "Aplicación de las cantidades pagadas en devoluciones"),
            (carpeta / "derogados", "derogado", "Actualización de contribuciones, aprovechamientos"),
        ):
            with self.subTest(estatus=estatus):
                fm, _ = store.parse_front_matter((ruta / "criterio-7-CFF-N.md").read_text(encoding="utf-8"))
                self.assertEqual(fm["clave"], "7/CFF/N")
                self.assertEqual(fm["estatus"], estatus)
                self.assertTrue(fm["titulo"].startswith(titulo))

    def test_a7_compuesta(self):
        _, carpeta = self.extraer("A7")
        fm, _ = store.parse_front_matter((carpeta / "criterio-59-ISR-IVA-N.md").read_text(encoding="utf-8"))
        self.assertEqual(fm["clave"], "59/ISR/IVA/N")

    def test_a7_sin_encabezado(self):
        _, carpeta = self.extraer("A7")
        for ruta in carpeta.rglob("criterio-*.md"):
            self.assertNotIn("DIARIO OFICIAL", ruta.read_text(encoding="utf-8"), ruta.name)
        _, texto = store.parse_front_matter(
            (carpeta / "derogados" / "criterio-7-CFF-N.md").read_text(encoding="utf-8")
        )
        self.assertIn("mes más antiguo como parámetro", texto)
        self.assertIn("En este contexto, cuando de conformidad", texto)
        self.assertIn("## Origen", texto)

    def test_a3_cruce(self):
        self.comprobar_cruce("A3")

    def test_a3_sufijos(self):
        _, carpeta = self.extraer("A3")
        claves = (
            store.parse_front_matter(ruta.read_text(encoding="utf-8"))[0]["clave"]
            for ruta in carpeta.rglob("criterio-*.md")
        )
        sufijos = {clave.rsplit("/", 1)[1] for clave in claves}
        print(f"Anexo 3, sufijos: {', '.join(sorted(sufijos))}")
        self.assertTrue(sufijos)
        self.assertLessEqual(sufijos, {"PI", "NV"})


if __name__ == "__main__":
    unittest.main()
