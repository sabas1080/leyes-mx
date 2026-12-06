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
