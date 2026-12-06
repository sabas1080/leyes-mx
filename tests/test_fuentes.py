"""Selección de los datos de la fuente por año."""
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from leyes_mx import pipeline  # noqa: E402


class TestFuentes(unittest.TestCase):
    def test_por_anio_manda(self):
        ley = {
            "url": "A",
            "nombre": "Ley de 2026",
            "anual": True,
            "por_anio": {"2027": {"url": "B", "nombre": "Ley de 2027"}},
        }
        self.assertEqual(
            pipeline.ley_del_anio(ley, 2027),
            {**ley, "url": "B", "nombre": "Ley de 2027"},
        )
        self.assertEqual(pipeline.ley_del_anio(ley, 2026), ley)

    def test_sin_por_anio(self):
        ley = {"url": "A", "nombre": "Ley"}
        self.assertEqual(pipeline.ley_del_anio(ley, 2027), ley)

    def test_lif_real(self):
        lif = pipeline.config_ley("LIF")
        lif_2027 = pipeline.ley_del_anio(lif, 2027)
        self.assertTrue(lif_2027["url"].endswith("/LIF_2027.pdf"))
        self.assertTrue(lif_2027["nombre"].endswith("de 2027"))
        self.assertTrue(lif["url"].endswith("/LIF_2026.pdf"))
        self.assertTrue(lif["nombre"].endswith("de 2026"))


if __name__ == "__main__":
    unittest.main()
