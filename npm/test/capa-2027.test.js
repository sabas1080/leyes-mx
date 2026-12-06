import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "./ayuda.js";

const datos = mkdtempSync(join(tmpdir(), "leyes-mx-capa-2027-"));
process.env.LEYES_MX_HOME = datos;
after(() => rmSync(datos, { recursive: true, force: true }));

const { Almacen } = await import("../src/almacen.js");
const { Indice } = await import("../src/indice.js");
const alm = new Almacen(REPO);

test("LISR 28 fr. XXXII: 30 % en 2026", () => {
  const articulo = alm.obtenerArticulo("LISR", "28", { anio: 2026 });
  assert.match(articulo.texto.replace(/\s+/g, " "), /utilidad fiscal ajustada por el 30%/);
});

test("LISR 28 fr. XXXII: 20 % en 2027", () => {
  const articulo = alm.obtenerArticulo("LISR", "28", { anio: 2027 });
  assert.ok(articulo);
  const texto = articulo.texto.replace(/\s+/g, " ");
  assert.match(texto, /utilidad fiscal ajustada por el 20%/);
  assert.doesNotMatch(texto, /utilidad fiscal ajustada por el 30%/);
});

test("LISR 78-F sólo en 2027", () => {
  assert.equal(alm.obtenerArticulo("LISR", "78-F", { anio: 2026 }), null);
  assert.ok(alm.obtenerArticulo("LISR", "78-F", { anio: 2027 }));
});

test("en diciembre de 2026 la consulta sin año sigue en 2026", () => {
  assert.equal(alm.anioPorDefecto("LISR", new Date("2026-12-05T12:00:00")), 2026);
  assert.equal(alm.anioPorDefecto("LISR", new Date("2027-01-02T12:00:00")), 2027);
});

test("LIF 2027 es otra ley", () => {
  assert.equal(alm.obtenerArticulo("LIF", "1", { anio: 2026 }).anio_vigencia, 2026);
  const articulo = alm.obtenerArticulo("LIF", "1", { anio: 2027 });
  assert.ok(articulo);
  assert.equal(articulo.anio_vigencia, 2027);
  assert.match(articulo.texto, /2027/);
});

test("LIF 2027 art. 25: advierte la fr. XIX desde el 1-jul", () => {
  const articulo = alm.obtenerArticulo("LIF", "25", { anio: 2027 });
  assert.ok(articulo);
  assert.ok(articulo.advertencias.some((aviso) => aviso.includes("XIX") && aviso.includes("2027-07-01")));
});

test("la búsqueda de 2026 conserva el ranking al incorporar 2027", () => {
  const base = new Almacen(REPO);
  base.anios = () => [2026];
  const opciones = { anio: 2026, glosario: alm.glosario(), limite: 10 };
  const consulta = "descuento credito infonavit";
  const indice = new Indice(alm);
  assert.deepEqual(indice.buscar(consulta, opciones), new Indice(base).buscar(consulta, opciones));

  const resultados = (anio) => indice.buscar("78-F", { ley: "LISR", anio, limite: 50 });
  assert.ok(resultados(2027).some((x) => x.articulo === "78-F"));
  assert.ok(resultados(2026).every((x) => x.anio_vigencia === 2026 && x.articulo !== "78-F"));
});

test("temas sin año usa el índice de la vigencia por defecto", (t) => {
  t.mock.method(alm, "anioPorDefecto", () => 2026);
  const info = alm.temas();
  assert.equal(info.anio, 2026);
  assert.deepEqual(info, alm.temas(2026));
  const resico = alm.documentosDeTema("resico", { anio: 2026 });
  assert.ok(resico.lista.some((x) => x.id === "3.13.17"));
});
