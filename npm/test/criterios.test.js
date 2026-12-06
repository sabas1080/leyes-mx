import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Almacen } from "../src/almacen.js";
import { crearServidor } from "../src/servidor.js";
import { REPO } from "./ayuda.js";

function arbol(t) {
  const raiz = mkdtempSync(join(tmpdir(), "leyes-mx-criterios-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  function anexo(carpeta, meta, entradas) {
    const dir = join(raiz, "rmf", "2026", carpeta);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "_meta.json"), JSON.stringify({ anexo: 7, ...meta }));
    for (const [clave, titulo, texto, campos = {}] of entradas) {
      const fm = { clave, titulo, anexo: 7, grupo: "Criterios de prueba", estatus: "vigente",
        publicacion_dof: meta.publicacion_dof, fuente_url: "https://example.com/anexo.pdf", ...campos };
      const destino = join(dir, "criterios", fm.estatus === "derogado" ? "derogados" : "");
      mkdirSync(destino, { recursive: true });
      const encabezado = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
      writeFileSync(join(destino, `criterio-${clave.replaceAll("/", "-")}.md`), `---\n${encabezado}\n---\n\n${texto}\n`);
    }
  }
  anexo("anexo-7", { sigla: "A7", tipo: "anexo", publicacion_dof: "2026-01-09" }, [
    ["59/ISR/IVA/N", "Plataformas", "Texto original sintético."],
    ["7/CFF/N", "Brújula vigente", "Ejemplo vigente."],
    ["7/CFF/N", "Brújula histórica", "Ejemplo histórico.", { estatus: "derogado" }],
    ["1/LIF/N", "Astrolabio histórico", "Ejemplo previo.", { estatus: "derogado" }],
    ["3/ISR/N", "Ejemplo posteriormente derogado", "Publicación original."],
  ]);
  anexo("z-temprana", { sigla: "A7M1", tipo: "modificacion", modifica: "A7", numero: 1, publicacion_dof: "2026-10-02" }, [
    ["59/ISR/IVA/N", "Plataformas", "Primera reforma sintética.", { cambio: "reforma" }],
    ["60/ISR/N", "Firmamento agregado", "Adición sintética.", { cambio: "adicion" }],
  ]);
  anexo("a-tardia", { sigla: "A7M2", tipo: "modificacion", modifica: "A7", numero: 2, publicacion_dof: "2026-11-06" }, [
    ["59/ISR/IVA/N", "Plataformas", "Segunda reforma sintética. …", { cambio: "reforma" }],
    ["3/ISR/N", "Ejemplo posteriormente derogado", "Publicación de la derogación.", { cambio: "derogacion", estatus: "derogado" }],
  ]);
  return new Almacen(raiz);
}

async function cliente(t, almacen) {
  const servidor = crearServidor(almacen);
  const c = new Client({ name: "pruebas", version: "1.0.0" });
  const [local, remoto] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await c.close(); await servidor.close(); });
  await servidor.connect(remoto);
  await c.connect(local);
  return (name, args) => c.callTool({ name, arguments: args });
}

test("normaliza espacios, minúsculas, sufijos y claves compuestas", (t) => {
  const a = arbol(t);
  assert.equal(a.normalizarClave(" 59 / isr / iva / n "), "59/ISR/IVA/N");
  assert.equal(a.normalizarClave(" 4/isr/PI "), "4/ISR/PI");
  assert.equal(a.normalizarClave("1/ligie/nv"), "1/LIGIE/NV");
  assert.equal(a.normalizarClave("59/ISR/IVA"), null);
  assert.equal(a.obtenerCriterio("59/isr/iva/n", { anio: 2027 }), null);
  assert.equal(a.obtenerCriterio("59/isr/iva/n", { derogado: true }), null);
});

test("una adición existe aunque no figure en el anexo original", (t) => {
  const f = arbol(t).obtenerCriterio("60/isr/n");
  assert.equal(f.origen, "adicionado por la 1a modificación al Anexo 7");
  assert.equal(f.estatus_vigente, "vigente");
  assert.equal(f.texto, "Adición sintética.");
  assert.equal(f.modificaciones[0].cambio, "adicion");
});

test("el criterio vigente y su homónimo derogado se consultan por separado", async (t) => {
  const a = arbol(t);
  const llamar = await cliente(t, a);
  assert.equal(a.obtenerCriterio("7/cff/n").titulo, "Brújula vigente");
  assert.deepEqual(a.obtenerCriterio("7/cff/n").homonimo_derogado, { titulo: "Brújula histórica" });
  assert.equal(a.obtenerCriterio("7/cff/n", { derogado: true }).titulo, "Brújula histórica");
  assert.equal(a.obtenerCriterio("1/lif/n").estatus_vigente, "derogado");
  const vigente = await llamar("obtener_criterio", { clave: "7/cff/n" });
  assert.match(vigente.content[0].text, /También existe un criterio DEROGADO con la clave 7\/CFF\/N: "Brújula histórica"\. Pídelo con derogado: true\./);
  const derogado = await llamar("obtener_criterio", { clave: "7/cff/n", derogado: true });
  assert.match(derogado.content[0].text, /^DEROGADO/);
  assert.match(derogado.content[0].text, /Ejemplo histórico/);
  const posterior = a.obtenerCriterio("3/isr/n");
  assert.equal(posterior.estatus_vigente, "derogado");
  assert.equal(posterior.texto, "Publicación original.");
  assert.equal(posterior.modificaciones[0].cambio, "derogacion");
});

test("MCP entrega el original y las reformas completas en orden del DOF", async (t) => {
  const llamar = await cliente(t, arbol(t));
  const r = await llamar("obtener_criterio", { clave: " 59 / isr / iva / n " });
  const texto = r.content[0].text;
  assert.deepEqual(r.structuredContent.modificaciones.map((m) => m.publicacion_dof), ["2026-10-02", "2026-11-06"]);
  assert.equal(r.structuredContent.texto, texto);
  assert.match(texto, /RMF 2026, Anexo 7, criterio 59\/ISR\/IVA\/N \(DOF 2026-01-09\)/);
  assert.match(texto, /MODIFICADO por la 2a modificación al Anexo 7 \(DOF 2026-11-06\): reforma/);
  assert.match(texto, /## Texto del Anexo[\s\S]*Texto original sintético\.[\s\S]*## Texto publicado en la 1a modificación[\s\S]*Primera reforma sintética\.[\s\S]*Segunda reforma sintética\. …/);
  assert.match(texto, /Los criterios son la interpretación del SAT; no son ley ni jurisprudencia\./);
});

test("buscar lista criterios aparte y obtener_regla no los devuelve", async (t) => {
  const llamar = await cliente(t, arbol(t));
  const r = await llamar("buscar", { consulta: "firmamento", anio: 2026 });
  assert.deepEqual(r.structuredContent.reglas, []);
  assert.deepEqual(r.structuredContent.criterios.map((f) => f.clave), ["60/ISR/N"]);
  assert.match(r.content[0].text, /Criterios del SAT[\s\S]*\[adicionado: 1a modificación al Anexo 7\]/);
  const derogado = await llamar("buscar", { consulta: "astrolabio" });
  assert.match(derogado.content[0].text, /\[derogado\]/);
  const filtrado = await llamar("buscar", { consulta: "firmamento", ley: "RMF" });
  assert.deepEqual(filtrado.structuredContent.criterios, []);
  const homonimos = await llamar("buscar", { consulta: "7/cff/n" });
  assert.deepEqual(homonimos.structuredContent.criterios.map((f) => f.estatus), ["vigente", "derogado"]);
  const reforma = await llamar("buscar", { consulta: "Segunda reforma sintética" });
  assert.ok(reforma.structuredContent.criterios.some((f) => f.clave === "59/ISR/IVA/N"));
  const regla = await llamar("obtener_regla", { regla: "60/ISR/N" });
  assert.equal(regla.isError, true);
});

function criterioReal(nombre, carpetas, comprobar) {
  const faltante = carpetas.find((carpeta) => !existsSync(join(REPO, "rmf", "2026", carpeta, "_meta.json")));
  test(`Datos reales: ${nombre}`, { skip: faltante ? `Faltan los datos de ${faltante}` : false }, async (t) => {
    const llamar = await cliente(t, new Almacen(REPO));
    await comprobar(async (clave, opciones = {}) => {
      const r = await llamar("obtener_criterio", { clave, anio: 2026, ...opciones });
      assert.equal(r.structuredContent?.encontrado, true, r.content[0].text);
      assert.equal(r.structuredContent.texto, r.content[0].text);
      return r.structuredContent;
    });
  });
}

criterioReal("2/ISR/N devuelve el original con su cita", ["anexo-7"], async (obtener) => {
  const f = await obtener("2/ISR/N");
  assert.equal(f.clave, "2/ISR/N");
  assert.equal(f.estatus_vigente, "vigente");
  assert.equal(f.origen, "Anexo 7");
  assert.match(f.titulo, /^Beneficios de los tratados para evitar la doble tributación/);
  assert.match(f.texto, /RMF 2026, Anexo 7, criterio 2\/ISR\/N \(DOF 2026-01-09\)/);
  assert.match(f.texto, /## Texto del Anexo/);
});

criterioReal("60/ISR/N se adicionó en la primera modificación", ["anexo-7", "anexo-7-m1"], async (obtener) => {
  const f = await obtener("60/ISR/N");
  assert.equal(f.clave, "60/ISR/N");
  assert.equal(f.origen, "adicionado por la 1a modificación al Anexo 7");
  assert.equal(f.publicacion_dof, "2026-10-02");
  assert.deepEqual(f.modificaciones.map(({ cambio, numero, publicacion_dof }) => [cambio, numero, publicacion_dof]), [
    ["adicion", 1, "2026-10-02"],
  ]);
  assert.match(f.texto, /## Texto publicado en la 1a modificación al Anexo 7/);
});

criterioReal("43/ISR/PI incluye el original y la reforma", ["anexo-3", "anexo-3-m1"], async (obtener) => {
  const f = await obtener("43/ISR/PI");
  assert.equal(f.clave, "43/ISR/PI");
  assert.equal(f.origen, "Anexo 3");
  assert.equal(f.publicacion_dof, "2026-01-09");
  assert.deepEqual(f.modificaciones.map(({ cambio, numero, publicacion_dof }) => [cambio, numero, publicacion_dof]), [
    ["reforma", 1, "2026-07-17"],
  ]);
  const [, original, reforma] = f.texto.split(/## Texto (?:del Anexo|publicado en la 1a modificación al Anexo 3)/);
  assert.match(original, /El artículo 1o\., fracción I/);
  assert.match(reforma, /NOM-035-STPS-2018/);
});

criterioReal("7/CFF/N permite seleccionar el homónimo derogado", ["anexo-7"], async (obtener) => {
  const vigente = await obtener("7/CFF/N");
  assert.equal(vigente.estatus_vigente, "vigente");
  assert.match(vigente.titulo, /^Aplicación de las cantidades pagadas en devoluciones/);
  const derogado = await obtener("7/CFF/N", { derogado: true });
  assert.equal(derogado.estatus_vigente, "derogado");
  assert.match(derogado.titulo, /^Actualización de contribuciones, aprovechamientos y compensación de saldos a favor/);
  assert.deepEqual(vigente.homonimo_derogado, { titulo: derogado.titulo });
  assert.match(derogado.texto, /^DEROGADO /);
});

criterioReal("1/LIF/N sólo existe en derogados", ["anexo-7"], async (obtener) => {
  const f = await obtener("1/LIF/N");
  assert.equal(f.estatus_vigente, "derogado");
  assert.equal(f.homonimo_derogado, undefined);
  assert.match(f.titulo, /^Créditos fiscales previamente cubiertos e impugnados/);
  assert.match(f.texto, /^DEROGADO /);
});

criterioReal("59/isr/iva/n normaliza una clave compuesta y conserva la reforma", ["anexo-7", "anexo-7-m2"], async (obtener) => {
  const f = await obtener("59/isr/iva/n");
  assert.equal(f.clave, "59/ISR/IVA/N");
  assert.equal(f.anexo, 7);
  assert.deepEqual(f.modificaciones.map(({ cambio, numero, publicacion_dof }) => [cambio, numero, publicacion_dof]), [
    ["reforma", 2, "2026-11-06"],
  ]);
});
