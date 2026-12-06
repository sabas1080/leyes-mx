"""Revisión de la Cámara contra capas sintéticas sin acceso a la red."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import revisar_reformas as revision  # noqa: E402


class TestRevisarReformas(unittest.TestCase):
    def setUp(self):
        contextos = ExitStack()
        self.addCleanup(contextos.close)
        self.raiz = Path(contextos.enter_context(tempfile.TemporaryDirectory()))
        config = {
            "anio_vigencia_actual": 2026,
            "leyes": [
                {"sigla": "LISR", "url": "https://example.test/LISR.pdf"},
                {"sigla": "CFF", "url": "https://example.test/CFF.pdf"},
                {"sigla": "LIF", "anual": True, "url": "https://example.test/LIF_2026.pdf",
                 "por_anio": {"2027": {"url": "https://example.test/LIF_2027.pdf"}}},
            ],
        }
        (self.raiz / "fuentes.json").write_text(json.dumps(config), encoding="utf-8")
        contextos.enter_context(patch.object(revision, "RAIZ", self.raiz))
        contextos.enter_context(patch.object(revision.pipeline, "RAIZ", self.raiz))
        contextos.enter_context(patch.object(revision.extraer, "pdf_a_texto", side_effect=lambda p: p.read_text(encoding="utf-8")))

    def capa(self, sigla, anio, ultima, **meta):
        carpeta = self.raiz / "leyes" / str(anio) / sigla
        carpeta.mkdir(parents=True, exist_ok=True)
        datos = {"ultima_reforma_dof": ultima, "sha256_pdf": "sha-guardado", **meta}
        (carpeta / "_meta.json").write_text(json.dumps(datos), encoding="utf-8")

    def pdf_local(self, sigla, anio, fecha):
        pdf = self.raiz / "fuentes" / str(anio) / f"{sigla}.pdf"
        pdf.parent.mkdir(parents=True, exist_ok=True)
        pdf.write_text(f"Última Reforma DOF {fecha}\n", encoding="utf-8")

    def correr(self, *opciones):
        salida = io.StringIO()
        with patch.object(sys, "argv", ["revisar_reformas.py", "--dry-run", "--json", *opciones]), redirect_stdout(salida):
            codigo = revision.main()
        informe = json.loads(salida.getvalue())
        self.assertEqual(informe["errores"], [])
        return codigo, {fila["sigla"]: fila for fila in informe["informe"]}

    def test_lisr_usa_fecha_dof_de_la_capa_mas_reciente_por_vigencia(self):
        self.capa("LISR", 2026, "2024-04-01")
        self.capa("LISR", 2027, "2024-04-01", vigente_desde="2027-01-01", hereda_de=2026,
                  fuente={"fecha_dof": "2026-11-13"})
        self.capa("LISR", 2028, "2026-10-30", vigente_desde="2026-12-01")
        self.pdf_local("LISR", 2027, "13-11-2026")

        with patch.object(revision.pipeline, "descargar") as descargar:
            codigo, filas = self.correr("--offline", "--solo", "LISR")
        descargar.assert_not_called()
        self.assertEqual(codigo, 0)
        self.assertEqual(filas["LISR"]["estado"], "sin_cambios")
        self.assertEqual(filas["LISR"]["fecha_nueva"], "2026-11-13")
        self.assertTrue(filas["LISR"]["sha_cambio"])

    def test_ley_sin_capas_reporta_una_fecha_nueva(self):
        self.capa("CFF", 2026, "2025-11-07")
        self.pdf_local("CFF", 2026, "30-11-2026")

        codigo, filas = self.correr("--offline", "--solo", "CFF")
        self.assertEqual(codigo, 1)
        self.assertEqual(filas["CFF"]["estado"], "reforma_nueva")
        self.assertEqual(filas["CFF"]["fecha_guardada"], "2025-11-07")
        self.assertEqual(filas["CFF"]["fecha_nueva"], "2026-11-30")

    def test_lif_usa_la_capa_y_la_url_del_ejercicio(self):
        self.capa("LIF", 2026, "2025-11-07")
        self.capa("LIF", 2027, "2026-11-13", vigente_desde="2027-01-01")

        for anio, fecha, opciones in [(2026, "07-11-2025", []), (2027, "13-11-2026", ["--anio", "2027"])]:
            with self.subTest(anio=anio):
                def descargar(_url, pdf):
                    pdf.write_text(f"Última Reforma DOF {fecha}\n", encoding="utf-8")

                with patch.object(revision.pipeline, "descargar", side_effect=descargar) as descarga:
                    codigo, filas = self.correr("--solo", "LIF", *opciones)
                self.assertEqual(descarga.call_args.args[0], f"https://example.test/LIF_{anio}.pdf")
                self.assertEqual(codigo, 0)
                self.assertEqual(filas["LIF"]["estado"], "sin_cambios")
                self.assertEqual(filas["LIF"]["fecha_guardada"], filas["LIF"]["fecha_nueva"])


if __name__ == "__main__":
    unittest.main()
