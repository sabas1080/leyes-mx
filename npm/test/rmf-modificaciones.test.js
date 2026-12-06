import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Almacen, parseFrontMatter } from "../src/almacen.js";
import { IndiceReglas, buscarTodo } from "../src/indice.js";
import { lineasReglas, respuestaRegla } from "../src/respuestas.js";
import { REPO } from "./ayuda.js";

function arbol(t, conModificaciones = true) {
  const raiz = mkdtempSync(join(tmpdir(), "leyes-mx-rmf-mod-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  function resolucion(carpeta, meta, reglas) {
    const dir = join(raiz, "rmf", "2026", carpeta);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "_meta.json"), JSON.stringify(meta));
    for (const [regla, campos, texto] of reglas) {
      const destino = join(dir, "reglas");
      mkdirSync(destino, { recursive: true });
      const fm = { regla, ...campos };
      const encabezado = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
      writeFileSync(join(destino, `regla-${regla}.md`), `---\n${encabezado}\n---\n\n${texto}\n`);
    }
  }
  resolucion("rmf", { sigla: "RMF", nombre_oficial: "RMF sintética" }, [
    ["1.1", { titulo: "Regla primera", estatus: "vigente" }, "# Regla 1.1. Regla primera\n\nTexto original."],
    ["1.2", { titulo: "Regla segunda", estatus: "vigente" }, "Texto de la segunda regla."],
  ]);
  if (conModificaciones) {
    const temprano = { tipo: "modificacion", modifica: "RMF", numero: 1, sigla: "1RM", publicacion_dof: "2026-07-09" };
    const tardio = { tipo: "modificacion", modifica: "RMF", numero: 4, sigla: "4RM", publicacion_dof: "2026-10-30" };
    resolucion("z-temprana", temprano, [
      ["1.1", { cambio: "reforma", alcance: "primer párrafo" }, "Fragmento tramontana."],
    ]);
    resolucion("a-tardia", tardio, [
      ["1.1", { cambio: "reforma", alcance: "primer párrafo, fracción II" }, "Otro fragmento. …"],
      ["1.2", { cambio: "derogacion", alcance: "" }, "Se deroga."],
      ["1.3", { cambio: "adicion", alcance: "", titulo: "Regla nueva" }, "Texto de la regla firmamento."],
      ["1.4", { cambio: "adicion", alcance: "segundo párrafo" }, "Adición parcial sintética."],
    ]);
    resolucion("3rm", { tipo: "modificacion", modifica: "RMF", numero: 3, sigla: "3RM", publicacion_dof: "2026-10-02",
      otros_cambios: ["Se da a conocer la Primera Modificación al Anexo 7 de la RMF para 2026."],
    }, []);
  }
  return new Almacen(raiz);
}

test("regla reformada por dos RM: original y ambas en orden de publicación", (t) => {
  const a = arbol(t);
  const f = a.obtenerRegla("regla 1.1.");
  assert.equal(f.texto, "Texto original.");
  assert.equal(f.origen, "RMF");
  assert.equal(f.estatus_vigente, "vigente");
  assert.deepEqual(f.modificaciones.map((m) => m.resolucion), ["1a RM", "4a RM"]);
  assert.deepEqual(a.modificacionesDe("1.1", { anio: 2026, sigla: "rmf" }), f.modificaciones);
  assert.deepEqual(f.modificaciones[0], {
    resolucion: "1a RM", numero: 1, publicacion_dof: "2026-07-09", cambio: "reforma",
    alcance: "primer párrafo", titulo: null, texto: "Fragmento tramontana.", ruta: "rmf/2026/z-temprana/reglas/regla-1.1.md",
  });
  assert.equal(a.resoluciones(2026).find((r) => r.sigla === "3RM")?.meta.numero, 3);
});

test("regla adicionada completa: existe bajo la RMF y el origen indica la RM", (t) => {
  const a = arbol(t);
  const f = a.obtenerRegla("1.3");
  assert.equal(f.ley, "RMF");
  assert.equal(f.origen, "adicionada por la 4a RM");
  assert.equal(f.estatus_vigente, "vigente");
  assert.equal(f.texto, "Texto de la regla firmamento.");
  assert.equal(f.modificaciones[0].cambio, "adicion");
  assert.equal(a.obtenerRegla("1.4"), null);
});

test("regla derogada: mantiene la ficha original y devuelve el estado y la fecha de derogación", (t) => {
  const f = arbol(t).obtenerRegla("1.2");
  assert.equal(f.estatus, "vigente");
  assert.equal(f.estatus_vigente, "derogada");
  assert.equal(f.derogada_desde, "2026-10-30");
  assert.equal(f.texto, "Texto de la segunda regla.");
});

test("buscar excluye fragmentos e incluye la regla adicionada con su marca", (t) => {
  const a = arbol(t);
  const indice = new IndiceReglas(a);
  const buscar = (q) => buscarTodo(a, { reglas: () => indice }, q, { ley: "RMF", anio: 2026 }).reglas;
  assert.deepEqual(buscar("tramontana"), []);
  assert.deepEqual(buscar("firmamento").map((r) => [r.ley, r.regla, r.adicionada_por]), [["RMF", "1.3", "4a RM"]]);
  assert.equal(indice.docs.length, 3);
});

test("sin RM cargadas, la ficha tiene la forma anterior", (t) => {
  const a = arbol(t, false);
  assert.deepEqual(a.obtenerRegla("1.1"), {
    ley: "RMF", nombre_ley: "RMF sintética", regla: "1.1", titulo: "Regla primera",
    ubicacion: null, anio_vigencia: 2026, publicacion_dof: null, estatus: "vigente",
    fundamento: "", referencias_leyes: {}, referencias_reglas: [], pagina_pdf: null,
    fuente_url: null, fecha_descarga: null, modificaciones_aplicadas: [],
    texto: "Texto original.", ruta: "rmf/2026/rmf/reglas/regla-1.1.md",
  });
  assert.deepEqual(a.modificacionesDe("1.1"), []);
});

test("la respuesta presenta el original y los fragmentos fechados en orden", (t) => {
  const a = arbol(t);
  const respuesta = respuestaRegla(a.obtenerRegla("1.1"), 1, a.avisoRmf(2026)).texto;
  assert.ok(respuesta.includes("MODIFICADA por la 4a RM (DOF 2026-10-30): reforma — primer párrafo, fracción II"));
  assert.ok(respuesta.includes("## Texto publicado en la 4a RM (DOF 2026-10-30)\n\nOtro fragmento. …"));
  assert.ok(respuesta.includes('Las resoluciones de modificación sólo publican lo que cambia ("…" = sin cambio). Este texto no está consolidado: lee el original y cada modificación en orden.'));
  assert.ok(respuesta.indexOf("Texto original.") < respuesta.indexOf("Fragmento tramontana."));
  assert.ok(respuesta.indexOf("Fragmento tramontana.") < respuesta.indexOf("Otro fragmento. …"));
});

test("la respuesta de una regla derogada empieza con la resolución y la fecha", (t) => {
  const a = arbol(t);
  const respuesta = respuestaRegla(a.obtenerRegla("1.2"), 1, a.avisoRmf(2026)).texto;
  assert.match(respuesta.split("\n")[0], /DEROGADA por la 4a RM \(DOF 2026-10-30\)/);
  assert.ok(respuesta.includes("Texto de la segunda regla."));
  assert.ok(respuesta.includes("Se deroga."));
});

test("buscar muestra las etiquetas de modificación, derogación y adición", (t) => {
  const a = arbol(t);
  const indice = new IndiceReglas(a);
  const reglas = buscarTodo(a, { reglas: () => indice }, "regla", { ley: "RMF" }).reglas;
  const lineas = lineasReglas(reglas, a.avisoRmf(2026));
  assert.match(lineas.find((l) => l.includes("RMF regla 1.1")), /\[modificada: 4a RM\]/);
  assert.match(lineas.find((l) => l.includes("RMF regla 1.2")), /\[derogada\]/);
  assert.match(lineas.find((l) => l.includes("RMF regla 1.3")), /\[adicionada: 4a RM\]/);
});

test("el aviso informa qué RM están cargadas e identifica la del Anexo 7", (t) => {
  const a = arbol(t);
  const aviso = a.avisoRmf(2026);
  assert.ok(aviso.includes("1a RM (DOF 2026-07-09)"));
  assert.ok(aviso.includes("3a RM (DOF 2026-10-02) — solo Anexo 7"));
  assert.ok(aviso.includes("4a RM (DOF 2026-10-30)"));
  assert.match(arbol(t, false).avisoRmf(2026), /Esta base no tiene resoluciones de modificación cargadas/);
});

const cuartaDisponible = existsSync(join(REPO, "rmf", "2026", "4rm"));
const datosReales = { skip: cuartaDisponible ? false : "El corpus local no trae la cuarta RM" };
const almacenReal = new Almacen(REPO);

test("RMF real 2.1.6: original intacto y reforma fechada de la cuarta RM", datosReales, () => {
  const ficha = almacenReal.obtenerRegla("2.1.6", { anio: 2026 });
  const archivo = join(REPO, "rmf", "2026", "rmf", "reglas", "regla-2.1.6.md");
  const [, cuerpo] = parseFrontMatter(readFileSync(archivo, "utf8"));
  const original = cuerpo.trim().split("\n## Fundamento", 1)[0].replace(/^# Regla[^\n]*\n/, "").trim();
  assert.equal(ficha.texto, original);

  const cuarta = ficha.modificaciones.find((m) => m.numero === 4);
  assert.equal(cuarta?.publicacion_dof, "2026-10-30");
  assert.equal(cuarta.cambio, "reforma");
  assert.equal(cuarta.alcance, "primer párrafo, fracción II");
  const cambio = "2 y 3 de abril, así como el 2 de noviembre de 2026";
  assert.ok(cuarta.texto.includes(cambio));

  const respuesta = respuestaRegla(ficha, 1, almacenReal.avisoRmf(2026)).texto;
  assert.ok(respuesta.includes(`## Texto original\n\n${original}`));
  assert.ok(respuesta.includes("MODIFICADA por la 4a RM (DOF 2026-10-30): reforma — primer párrafo, fracción II"));
  assert.ok(respuesta.includes(`## Texto publicado en la 4a RM (DOF 2026-10-30)\n\n${cuarta.texto}`));
});

test("RMF real 2.1.52: la cuarta RM incorpora la regla completa", datosReales, () => {
  assert.ok(!existsSync(join(REPO, "rmf", "2026", "rmf", "reglas", "regla-2.1.52.md")));
  const ficha = almacenReal.obtenerRegla("2.1.52", { anio: 2026 });
  assert.equal(ficha?.origen, "adicionada por la 4a RM");
  assert.equal(ficha.modificaciones[0].cambio, "adicion");
  assert.equal(ficha.modificaciones[0].alcance, "");
  assert.equal(ficha.texto, ficha.modificaciones[0].texto);
});

test("RMF real 2.7.1.27: la cuarta RM deroga la regla", datosReales, () => {
  const ficha = almacenReal.obtenerRegla("2.7.1.27", { anio: 2026 });
  assert.equal(ficha?.estatus_vigente, "derogada");
  assert.equal(ficha.derogada_desde, "2026-10-30");
  assert.match(respuestaRegla(ficha, 1, almacenReal.avisoRmf(2026)).texto, /^DEROGADA por la 4a RM \(DOF 2026-10-30\)/);
});
