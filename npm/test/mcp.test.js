import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { BIN, REPO, pythonJson } from "./ayuda.js";

let c;
const txt = (r) => r.content.map((x) => x.text).join("\n");

function conectar(datos, cliente) {
  const t = new StdioClientTransport({ command: process.execPath, args: [BIN, "servir"], env: { ...process.env, LEYES_MX_DATOS: datos }, stderr: "ignore" });
  return cliente.connect(t);
}

test.before(async () => {
  c = new Client({ name: "prueba", version: "0" });
  await conectar(REPO, c);
});
test.after(async () => { await c.close(); });

test("initialize y tools/list", async () => {
  const info = c.getServerVersion();
  assert.equal(info.name, "leyes-mx");
  assert.match(c.getInstructions(), /no verificado/);
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["buscar", "estado_reforma", "listar_leyes", "obtener_articulo", "obtener_criterio", "obtener_regla", "obtener_subsidio_empleo", "obtener_tarifa", "obtener_tesis", "obtener_transitorios", "obtener_tratado", "temas"]);
  for (const t of tools) assert.equal(t.annotations.readOnlyHint, true);
});

test("las instrucciones y descripciones guían al modelo con términos de contador: cuándo consultar, reformular, artículo completo, cita, tarifas, proyectos y permiso para internet", async () => {
  const i = c.getInstructions();
  for (const re of [/antes de responder cualquier consulta fiscal o laboral de México/, /ISR, IVA, deducciones, retenciones, CFDI, aguinaldo/, /qué dice el artículo/, /fundamento legal/, /palabras de la ley/,
    /obtener_articulo/, /fracción/, /vigencia/, /última reforma/, /obtener_tarifa/, /NO es ley vigente/, /no verificado/, /PREGUNTA al usuario si desea que lo busques en internet/, /sin su permiso/, /fuentes oficiales \(DOF, SAT, Cámara de Diputados\)/]) assert.match(i, re);
  const { tools } = await c.listTools();
  const d = Object.fromEntries(tools.map((t) => [t.name, t.description]));
  assert.match(d.buscar, /ISR, IVA, deducciones/);
  assert.match(d.buscar, /ANTES de responder cualquier consulta fiscal o laboral de México/);
  assert.match(d.buscar, /NO cites a partir de ellos/);
  assert.match(d.buscar, /pregunta al usuario si desea buscar en internet/);
  assert.match(d.obtener_articulo, /qué dice el artículo 28 de la LISR/);
  assert.match(d.obtener_articulo, /fuente para CITAR/);
  assert.match(d.obtener_tarifa, /SIEMPRE/);
  assert.match(d.obtener_tarifa, /tarifa mensual de retención de sueldos/);
  assert.match(d.obtener_subsidio_empleo, /SIEMPRE/);
  assert.ok(!/[\u2014\u00ab\u00bb]/.test(i + Object.values(d).join("")));
});

test("lo que no está en la base: el RESULTADO de cada herramienta manda preguntar al usuario antes de buscar en internet", async () => {
  const pregunta = /No encontré .* en la base local de leyes-mx\. .*Pregunta al usuario si desea que lo busques en internet; no busques sin su permiso\. .*fuentes oficiales \(DOF, SAT, Cámara de Diputados\).*no proviene de la base verificada/s;
  const llamadas = [
    ["obtener_articulo", { ley: "LISR", articulo: "9999" }],
    ["obtener_articulo", { ley: "LISH", articulo: "1" }],
    ["buscar", { consulta: "zzzqqqxxx wwwvvvyyy" }],
    ["obtener_tarifa", { tarifa: "Z-9" }],
    ["obtener_subsidio_empleo", { documento: "no-existe" }],
    ["obtener_transitorios", { ley: "XXX" }],
  ];
  for (const [name, args] of llamadas) {
    const t = txt(await c.callTool({ name, arguments: args }));
    assert.match(t, /^NO VERIFICADO/, name);
    assert.match(t, pregunta, name);
  }
});

test("obtener_articulo: cita, variantes y advertencia de la LFT", async () => {
  const r = await c.callTool({ name: "obtener_articulo", arguments: { ley: "lisr", articulo: "113 e" } });
  const t = txt(r);
  assert.match(t, /Cita: LISR art\. 113-E, vigencia 2026, última reforma DOF 2024-04-01/);
  assert.match(t, /Estatus: vigente/);
  const l = txt(await c.callTool({ name: "obtener_articulo", arguments: { ley: "LFT", articulo: "59" } }));
  assert.match(l, /ADVERTENCIA: Reforma de jornada laboral/);
});

test("artículo que no existe: lo dice y no inventa", async () => {
  const r = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LISR", articulo: "9999" } });
  assert.match(txt(r), /NO VERIFICADO/);
  assert.equal(r.structuredContent.encontrado, false);
  const r2 = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LISH", articulo: "1" } });
  assert.match(txt(r2), /NO VERIFICADO[\s\S]*no existe en la base/);
  const r3 = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LISR", articulo: "xyz" } });
  assert.equal(r3.isError, true);
});

test("artículo derogado", async () => {
  const { Almacen } = await import("../src/almacen.js");
  const a = new Almacen(REPO);
  const der = [...a.recorrer()].find((x) => x.fm.estatus === "derogado" && x.fm.ley === "LISR");
  assert.ok(der);
  const r = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LISR", articulo: der.fm.articulo } });
  assert.match(txt(r), /Estatus: derogado/);
  assert.match(txt(r), /derogado; no aplica/);
});

test("LFT 513 enorme: paginado, sin truncar en silencio", async () => {
  const p1 = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LFT", articulo: "513" } });
  const t1 = txt(p1);
  assert.match(t1, /TEXTO EXTENSO/);
  const total = p1.structuredContent.paginas;
  assert.ok(total > 1);
  assert.ok(t1.length < 46000);
  const { Almacen } = await import("../src/almacen.js");
  const esperado = new Almacen(REPO).obtenerArticulo("LFT", "513").texto;
  for (let p = 1; p <= total; p++) {
    const r = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LFT", articulo: "513", pagina: p } });
    assert.ok(!r.isError);
    assert.ok(txt(r).length < 46000);
  }
  assert.ok(esperado.length > 300000, "el 513 debe ser enorme");
  const fuera = await c.callTool({ name: "obtener_articulo", arguments: { ley: "LFT", articulo: "513", pagina: total + 1 } });
  assert.equal(fuera.isError, true);
});

test("las páginas de un texto extenso reconstruyen el texto completo", async () => {
  const { paginar } = await import("../src/respuestas.js");
  const { Almacen } = await import("../src/almacen.js");
  const esperado = new Almacen(REPO).obtenerArticulo("LFT", "513").texto;
  assert.equal(paginar(esperado).join("\n\n"), esperado);
});

test("buscar: vigente por defecto, proyectos solo si se piden y marcados", async (t) => {
  const datos = mkdtempSync(join(tmpdir(), "leyes-mx-proyectos-"));
  const cliente = new Client({ name: "prueba-proyectos", version: "0" });
  t.after(async () => {
    try {
      await cliente.close();
    } finally {
      rmSync(datos, { recursive: true, force: true });
    }
  });
  pythonJson(`
import json, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(join(REPO, "tests"))})
from arbol_capas import arbol_base, escribir_articulo
raiz = Path(json.load(sys.stdin))
arbol_base(raiz)
escribir_articulo(raiz / "proyectos" / "2027" / "XLEY", "XLEY", 2027, "99",
                  "Ejemplo sintético sobre el régimen general.", estatus="proyecto")
print("{}")
`, datos);
  await conectar(datos, cliente);

  const buscar = (opciones) => cliente.callTool({
    name: "buscar", arguments: { consulta: "régimen general", ley: "XLEY", ...opciones },
  });
  const r = await buscar();
  assert.match(txt(r), /solo ley vigente/);
  const articulos = (respuesta) => respuesta.structuredContent.resultados.map(({ articulo, estatus }) => [articulo, estatus]).sort();
  assert.deepEqual(articulos(r), [["1", "vigente"]]);
  assert.deepEqual(articulos(await buscar({ incluir_proyectos: false })), [["1", "vigente"]]);
  const p = await buscar({ incluir_proyectos: true });
  assert.deepEqual(articulos(p), [["1", "vigente"], ["99", "proyecto"]]);
  assert.match(txt(p), /XLEY art\. 99 [^\n]*\[PROYECTO, NO ES LEY VIGENTE\]/);
});

test("buscar encuentra reglas de la RMF: el caso reportado (DIOT y RESICO) con las consultas que hizo el asistente", async () => {
  for (const consulta of ["cual es la regla que releva a las personas fisicas y morales RESICO de presentar las Diot", "RESICO relevados de presentar DIOT información de operaciones con terceros", "DIOT"]) {
    const r = await c.callTool({ name: "buscar", arguments: { consulta } });
    assert.ok(r.structuredContent.reglas.slice(0, 3).some((x) => x.regla === "3.13.17"), consulta);
    assert.match(txt(r), /RMF regla 3\.13\.17/);
    assert.match(txt(r), /Resoluciones de modificación cargadas: .*4a RM \(DOF 2026-10-30\)/);
  }
  const rmf = await c.callTool({ name: "buscar", arguments: { consulta: "DIOT", ley: "rmf", limite: 8 } });
  assert.deepEqual(rmf.structuredContent.resultados, []);
  assert.equal(rmf.structuredContent.reglas.length, 8);
  const liva = await c.callTool({ name: "buscar", arguments: { consulta: "DIOT", ley: "LIVA" } });
  assert.deepEqual(liva.structuredContent.reglas, []);
  assert.ok(liva.structuredContent.resultados.some((x) => x.articulo === "32"));
});

test("temas: una pregunta más larga que el nombre llega al tema, y RESICO muestra la 3.13.17 sin subir el límite", async () => {
  const d = await c.callTool({ name: "temas", arguments: { tema: "DIOT" } });
  assert.equal(d.structuredContent.tema, "diot");
  const largo = await c.callTool({ name: "temas", arguments: { tema: "DIOT declaración informativa de operaciones con terceros" } });
  assert.match(txt(largo), /diot/);
  assert.doesNotMatch(txt(largo), /NO VERIFICADO/);
  const r = await c.callTool({ name: "temas", arguments: { tema: "resico" } });
  assert.ok(r.structuredContent.documentos.some((x) => x.id === "3.13.17"));
});

test("buscar con glosario: declara qué se agregó; glosario=false busca solo con las palabras dadas", async () => {
  const q = "fundamento para no deducir actualizaciones";
  const con = await c.callTool({ name: "buscar", arguments: { consulta: q, limite: 10 } });
  assert.match(txt(con), /Se amplió la consulta con: accesorios; recargos/);
  assert.match(txt(con), /\[glosario\]/);
  assert.deepEqual(con.structuredContent.ampliacion.entradas.map((e) => e.id).sort(), ["actualizacion", "gastos-no-deducibles"]);
  const top = con.structuredContent.resultados.slice(0, 3).map((r) => `${r.ley} ${r.articulo}`);
  assert.ok(top.includes("LISR 28"), top.join(", "));
  const sin = await c.callTool({ name: "buscar", arguments: { consulta: q, glosario: false } });
  assert.doesNotMatch(txt(sin), /Se amplió/);
  assert.equal(sin.structuredContent.ampliacion, null);
});

test("listar_leyes, estado_reforma y obtener_transitorios", async () => {
  const l = txt(await c.callTool({ name: "listar_leyes", arguments: {} }));
  for (const s of ["LISR", "LIVA", "CFF", "LFT", "LSS", "LFDC", "LCF", "LOPDC", "LIEPS", "LIF", "LINFONAVIT", "LSAR", "RLISR", "RLIVA", "RCFF", "RACERF", "RIPAED", "RLSAR"]) assert.match(l, new RegExp(s));
  const e = txt(await c.callTool({ name: "estado_reforma", arguments: {} }));
  assert.match(e, /es_ley_vigente: false/);
  assert.match(e, /NO es ley vigente/);
  const t = await c.callTool({ name: "obtener_transitorios", arguments: { ley: "LFT" } });
  assert.match(txt(t), /Transitorios de Ley Federal del Trabajo/);
  assert.match(txt(t), /ADVERTENCIA|TRANSITORIOS/);
  const n = txt(await c.callTool({ name: "obtener_transitorios", arguments: { ley: "XXX" } }));
  assert.match(n, /NO VERIFICADO/);
});

test("LISR 78-E sólo se obtiene como ley a partir de 2027", async () => {
  const obtener = (anio) => c.callTool({ name: "obtener_articulo", arguments: { ley: "LISR", articulo: "78-E", anio } });
  assert.match(txt(await obtener(2026)), /NO VERIFICADO/);
  const r = await obtener(2027);
  assert.equal(r.structuredContent.encontrado, true);
  assert.equal(r.structuredContent.anio_vigencia, 2027);
  assert.equal(r.structuredContent.estatus, "vigente");
});

test("obtener_tarifa: la mensual 2026 sale del Anexo 8 con las cifras del PDF", async () => {
  const r = await c.callTool({ name: "obtener_tarifa", arguments: { tarifa: "B-V" } });
  const t = txt(r);
  assert.match(t, /Anexo 8 de la RMF 2026, apartado B\.V \| vigencia 2026 \| publicado en el DOF 2025-12-28/);
  assert.match(t, /\| 0\.01 \| 844\.59 \| 0\.00 \| 1\.92 \|/);
  assert.match(t, /\| 844\.60 \| 7,168\.51 \| 16\.22 \| 6\.40 \|/);
  assert.match(t, /\| 425,642\.00 \| En adelante \| 133,488\.54 \| 35\.00 \|/);
  const anual = txt(await c.callTool({ name: "obtener_tarifa", arguments: { tarifa: "c.ii" } }));
  assert.match(anual, /\| 10,135\.12 \| 86,022\.11 \| 194\.59 \| 6\.40 \|/);
});

test("obtener_tarifa: lista, apartado ambiguo y tarifa inexistente", async () => {
  const lista = await c.callTool({ name: "obtener_tarifa", arguments: {} });
  assert.equal(lista.structuredContent.tarifas.length, 31);
  const amb = await c.callTool({ name: "obtener_tarifa", arguments: { tarifa: "B-VI" } });
  assert.match(txt(amb), /varias tarifas; usa el id exacto/);
  const no = await c.callTool({ name: "obtener_tarifa", arguments: { tarifa: "Z-9" } });
  assert.match(txt(no), /NO VERIFICADO/);
  assert.equal(no.structuredContent.encontrado, false);
});

test("obtener_subsidio_empleo: parámetros 2026 del decreto, UMA del INEGI y el cálculo derivado marcado como tal", async () => {
  const r = await c.callTool({ name: "obtener_subsidio_empleo", arguments: {} });
  const t = txt(r);
  assert.equal(r.structuredContent.encontrado, true);
  assert.deepEqual(r.structuredContent.parametros, { limite_ingresos_mensuales: "11492.66", porcentaje_uma_febrero_a_diciembre: "15.02", porcentaje_uma_enero: "15.59", divisor_periodos_menores_a_un_mes: "30.4", vigencia_desde: "2026-01-01" });
  assert.match(t, /Tope de ingresos mensuales: \$11,492\.66/);
  assert.match(t, /valor mensual de la UMA x 15\.02%\. En enero de 2026, x 15\.59%/);
  assert.match(t, /UMA 2026: diario \$117\.31, mensual \$3,566\.22, anual \$42,794\.64; vigente desde 2026-02-01/);
  assert.match(t, /UMA 2025: diario \$113\.14, mensual \$3,439\.46/);
  assert.match(t, /NO es texto del DOF/);
  assert.match(t, /NO VERIFICADO: Modificaciones al decreto publicadas después del 31-12-2025/);
});

test("obtener_subsidio_empleo: texto del decreto de 2025 y el consolidado, íntegros", async () => {
  const d = txt(await c.callTool({ name: "obtener_subsidio_empleo", arguments: { documento: "modificacion-2025-12-31" } }));
  assert.match(d, /=== DECRETO por el que se modifica el diverso que otorga el subsidio para el empleo/i);
  assert.match(d, /no excedan de \$11,492\.66 \(once mil cuatrocientos noventa y dos pesos 66\/100 M\.N\.\)/);
  assert.match(d, /para calcular el Subsidio para el Empleo correspondiente al mes de enero de 2026, el valor mensual de la Unidad de Medida y Actualización se deberá multiplicar por 15\.59%, en sustitución del porcentaje de 15\.02%/);
  const v = txt(await c.callTool({ name: "obtener_subsidio_empleo", arguments: { documento: "vigente-2026" } }));
  assert.match(v, /no es una publicación oficial/);
  assert.match(v, /Artículo Segundo \(decreto del 01-05-2024; párrafos 1, 3, 4 y 5 según el decreto del 31-12-2025/);
  assert.ok(!/11\.82%|13\.8%/.test(v.split("## Artículos Tercero")[0].split("## Artículo Segundo")[1]));
  const no = await c.callTool({ name: "obtener_subsidio_empleo", arguments: { documento: "../../LISR" } });
  assert.equal(no.structuredContent.encontrado, false);
});

test("los artículos 96 y 152 de la LISR remiten al Anexo 8", async () => {
  for (const art of ["96", "152"]) {
    const t = txt(await c.callTool({ name: "obtener_articulo", arguments: { ley: "LISR", articulo: art } }));
    assert.match(t, /Anexo 8 de la RMF 2026/);
  }
});

test("obtener_regla: texto, fundamento, remisiones y resoluciones cargadas", async () => {
  const r = await c.callTool({ name: "obtener_regla", arguments: { regla: "2.7.1.1" } });
  const t = txt(r);
  assert.match(t, /regla 2\.7\.1\.1/);
  assert.match(t, /Almacenamiento de CFDI/);
  assert.match(t, /Fundamento \(tal como lo imprime la RMF\): CFF 28, 30/);
  assert.match(t, /Resoluciones de modificación cargadas/);
  for (const [numero, fecha] of [[1, "2026-07-09"], [2, "2026-10-01"], [3, "2026-10-02"], [4, "2026-10-30"]]) {
    assert.ok(t.includes(`${numero}a RM (DOF ${fecha})`));
  }
  assert.ok(t.includes("3a RM (DOF 2026-10-02) — solo Anexo 7"));
  assert.equal(r.structuredContent.encontrado, true);
  assert.deepEqual(r.structuredContent.referencias_leyes, { CFF: ["28", "30"] });
  assert.match(r.structuredContent.texto, /Para los efectos de los artículos 28/); // el texto viaja también en structuredContent (Claude Desktop lee solo eso)
  // también con la forma "regla 2.7.1.1." y con cinco niveles
  assert.equal((await c.callTool({ name: "obtener_regla", arguments: { regla: "regla 2.7.1.1." } })).structuredContent.regla, "2.7.1.1");
  assert.equal((await c.callTool({ name: "obtener_regla", arguments: { regla: "2.7.7.1.1" } })).structuredContent.encontrado, true);
});

test("obtener_regla: inexistente = no verificado; mal formada = error", async () => {
  const n = await c.callTool({ name: "obtener_regla", arguments: { regla: "99.9.9" } });
  assert.match(txt(n), /NO VERIFICADO/);
  assert.equal(n.structuredContent.encontrado, false);
  const e = await c.callTool({ name: "obtener_regla", arguments: { regla: "xyz" } });
  assert.equal(e.isError, true);
});

test("temas: lista, tema por id o nombre, filtro por ley y mínimo, y el que no existe", async () => {
  const l = await c.callTool({ name: "temas", arguments: {} });
  assert.match(txt(l), /hidrocarburos \| Hidrocarburos y combustibles/);
  assert.ok(l.structuredContent.temas.length >= 50);
  const h = await c.callTool({ name: "temas", arguments: { tema: "hidrocarburos", limite: 5 } });
  assert.match(txt(h), /Tema: Hidrocarburos y combustibles/);
  assert.equal(h.structuredContent.documentos.length, 5);
  assert.ok(h.structuredContent.total > 50);
  assert.match(txt(h), /RMF regla 2\.6\./);
  // por nombre, sin acentos, y acotado a una ley
  const s = await c.callTool({ name: "temas", arguments: { tema: "Subcontratacion", ley: "LFT" } });
  assert.equal(s.structuredContent.tema, "subcontratacion");
  assert.ok(s.structuredContent.documentos.every((x) => x.ley === "LFT"));
  // el puntaje mínimo deja solo lo más central
  const m = await c.callTool({ name: "temas", arguments: { tema: "cfdi", minimo: 20, limite: 100 } });
  assert.ok(m.structuredContent.documentos.every((x) => x.puntaje >= 20));
  const x = await c.callTool({ name: "temas", arguments: { tema: "zzz inexistente" } });
  assert.match(txt(x), /NO VERIFICADO/);
});

test("obtener_regla y temas llevan el texto completo en structuredContent.texto, igual que en content", async () => {
  for (const [name, args] of [["obtener_regla", { regla: "2.7.1.1" }], ["temas", { tema: "ptu" }], ["temas", {}]]) {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(r.structuredContent.texto, r.content[0].text);
    assert.ok(r.structuredContent.texto.length > 100);
  }
});
