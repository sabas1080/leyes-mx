"""Pruebas del resolutivo de las modificaciones de la RMF 2026 publicadas en el DOF."""
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from leyes_mx import pipeline  # noqa: E402
from leyes_mx.rmf_modificacion import construir_modificacion, parsear_primero  # noqa: E402

# Extractos de los PDF oficiales registrados en fuentes.json (pdftotext -layout).
TEXTO_1 = """PRIMERO. Se reforma el Glosario, fracción II, numeral 58, así como las reglas 2.1.6., primer párrafo;
2.4.1., tercer párrafo, fracción I, inciso a); 2.7.1.48., primer párrafo; 2.7.3.1., tercer párrafo; 2.7.3.2., tercer
párrafo; 2.7.3.3., tercer párrafo; 2.7.3.4., tercer párrafo; 2.7.3.5., cuarto párrafo; 2.7.3.7., sexto párrafo;
2.7.3.8., tercer párrafo; 2.7.3.9., tercer párrafo; 2.7.4.1., sexto párrafo; 2.7.5.8.; 2.10.10., segundo párrafo;
2.11.3., primer párrafo, fracción II, segundo párrafo, y segundo y tercer párrafos de la regla; 2.14.3., segundo
párrafo; 2.14.9., fracciones III y IV, segundo párrafo; 2.14.11., primer párrafo; 3.15.14.; 3.16.11.; 5.2.7., primer
párrafo; 5.2.8., segundo párrafo; 5.2.48., primer párrafo; 9.4.6., fracciones I, primer párrafo y II; 10.16., primer
párrafo, fracción VI; 11.7.1., apartado A, fracciones II, primer párrafo y III, inciso g), numeral 3; 11.9.13., primer
párrafo; 12.1.2.; 12.1.9.; 12.1.11.; se adicionan las reglas 3.5.23.; 9.1.23.; 9.1.24.; 11.7.3.; así como el
Capítulo 11.18. que comprende las reglas 11.18.1. a 11.18.3. y se deroga la regla 2.12.4. de la Resolución
Miscelánea Fiscal para 2026, para quedar de la siguiente manera:"""

TEXTO_2 = """PRIMERO. Se reforma la regla 9.4.4., segundo párrafo y se adicionan las reglas 9.4.4., tercer y cuarto
párrafos, pasando los actuales a ser quinto y sexto, respectivamente; y 11.7.3., fracciones XIV a la XXVI de la
Resolución Miscelánea Fiscal para 2026, para quedar de la siguiente manera:"""

TEXTO_3 = """ÚNICO.      Se da a conocer la Primera Modificación al Anexo 7 de la RMF para 2026."""

TEXTO_4 = """PRIMERO. Se reforma el Glosario, Título 11, Capítulo 11.4. y las reglas 2.1.6., primer párrafo, fracción II;
2.2.5., primer párrafo; 2.5.20.; 2.8.1.6., primer párrafo, fracciones I y II, inciso e); 2.14.5., fracción IV; 2.14.11.,
primer párrafo; 5.2.23., primer párrafo, fracción XII, y segundo párrafo; 8.5.; 8.6.; 8.7.; así como el Capítulo
11.4. que comprende las reglas 11.4.1. a 11.4.10.; y se adicionan las reglas 2.1.52.; 2.2.5., segundo párrafo,
pasando los actuales segundo y tercero a ser tercero y cuarto, respectivamente; 2.5.25.; 2.7.1.49.; 2.7.1.50.;
2.7.1.51.; 3.10.1.26.; 5.2.23., primer párrafo, fracciones XIV y XV; 11.7.3., fracciones XXVII, XXVIII, XXIX y
XXX y se deroga la regla 2.7.1.27. de la Resolución Miscelánea Fiscal para 2026, para quedar de la siguiente
manera:"""


class ResolutivosRMF(unittest.TestCase):
    def setUp(self):
        self.cuarta = parsear_primero(TEXTO_4)

    def test_4a_reformas(self):
        self.assertIn(("2.1.6", "primer párrafo, fracción II"), self.cuarta["reforma"])
        self.assertIn(("2.5.20", ""), self.cuarta["reforma"])

    def test_4a_adicion_parcial_vs_nueva(self):
        self.assertIn(("2.1.52", ""), self.cuarta["adicion"])
        self.assertIn(
            ("2.2.5", "segundo párrafo, pasando los actuales segundo y tercero a ser tercero y cuarto, respectivamente"),
            self.cuarta["adicion"],
        )

    def test_4a_derogacion(self):
        self.assertEqual(self.cuarta["derogacion"], [("2.7.1.27", "")])

    def test_4a_rango(self):
        self.assertIn(("11.4.1-11.4.10", "rango"), self.cuarta["reforma"])

    def test_4a_otros(self):
        self.assertTrue(any("Glosario" in cambio for cambio in self.cuarta["otros"]))

    def comprobar_reglas(self, texto):
        cambios = parsear_primero(texto)
        reglas = cambios["reforma"] + cambios["adicion"] + cambios["derogacion"]
        self.assertTrue(reglas)
        for regla, alcance in reglas:
            if alcance == "rango":
                self.assertRegex(regla, r"^\d{1,2}(\.\d{1,3}){1,4}-\d{1,2}(\.\d{1,3}){1,4}$")
            else:
                self.assertRegex(regla, r"^\d{1,2}(\.\d{1,3}){1,4}$")
        return cambios

    def test_1a_no_vacio(self):
        cambios = self.comprobar_reglas(TEXTO_1)
        self.assertIn(("11.18.1-11.18.3", "rango"), cambios["adicion"])
        self.assertEqual(cambios["derogacion"], [("2.12.4", "")])

    def test_2a_no_vacio(self):
        cambios = self.comprobar_reglas(TEXTO_2)
        self.assertEqual(cambios["reforma"], [("9.4.4", "segundo párrafo")])
        self.assertIn(("11.7.3", "fracciones XIV a la XXVI"), cambios["adicion"])

    def test_3a_unico_sin_reglas(self):
        cambios = parsear_primero(TEXTO_3)
        for accion in ("reforma", "adicion", "derogacion"):
            self.assertEqual(cambios[accion], [])
        self.assertTrue(any("Anexo 7" in cambio for cambio in cambios["otros"]))
        self.assertEqual(cambios["otros"], [TEXTO_3.split(maxsplit=1)[1]])


class FragmentosRMF(unittest.TestCase):
    @unittest.skipUnless((RAIZ / "fuentes/2026/4aRM.pdf").is_file(), "PDF de la cuarta RM no disponible")
    def test_cruce_4a(self):
        cfg = next(f for f in pipeline.cargar_config()["rmf"] if f["sigla"] == "4RM")
        pdf = RAIZ / "fuentes/2026" / cfg["archivo"]
        with tempfile.TemporaryDirectory() as destino:
            resultado = construir_modificacion(pdf, 2026, cfg, destino_raiz=destino)
            self.assertEqual(resultado["faltan_en_cuerpo"], [])
            self.assertEqual(resultado["sobran_en_cuerpo"], [])
            regla = Path(destino) / "2026/4rm/reglas/regla-2.1.6.md"
            contenido = regla.read_text(encoding="utf-8")
            self.assertIn("2 y 3 de abril, así como el 2 de noviembre de 2026", contenido)
            self.assertIn("\n…\n", contenido)
            self.assertIn("\nI. ...\n", contenido)
            capitulo = regla.parent / "regla-11.4.1.md"
            self.assertNotIn("Capítulo 11.4.", capitulo.read_text(encoding="utf-8"))

    @unittest.skipUnless((RAIZ / "fuentes/2026/2aRM.pdf").is_file(), "PDF de la segunda RM no disponible")
    def test_cabecera_y_palabra_partida(self):
        cfg = next(f for f in pipeline.cargar_config()["rmf"] if f["sigla"] == "2RM")
        pdf = RAIZ / "fuentes/2026" / cfg["archivo"]
        with tempfile.TemporaryDirectory() as destino:
            construir_modificacion(pdf, 2026, cfg, destino_raiz=destino)
            regla = Path(destino) / "2026/2rm/reglas/regla-11.7.3.md"
            contenido = regla.read_text(encoding="utf-8")
            self.assertNotIn("DIARIO OFICIAL", contenido)
            self.assertIn("modificado mediante Acuerdo", contenido)


if __name__ == "__main__":
    unittest.main()
