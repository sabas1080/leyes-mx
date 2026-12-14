import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Almacen } from "../src/almacen.js";
import { crearServidor } from "../src/servidor.js";
import { REPO, correr } from "./ayuda.js";

function arbolSintetico(t) {
  const raiz = mkdtempSync(join(tmpdir(), "leyes-mx-tratados-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const base = join(raiz, "tratados", "eua");
  const documentos = [
    { documento: "convenio", publicacion_dof: "1994-02-03" },
    { documento: "protocolo-2002", publicacion_dof: "2003-07-22", modificaciones: { I: ["1"] } },
    { documento: "protocolo-1994", publicacion_dof: "1996-01-25", modificaciones: { II: ["1"] } },
  ];
  for (const [i, fuente] of documentos.entries()) {
    const articulo = ["1", "I", "II"][i];
    const archivo = articulo === "1" ? "art-01.md" : `art-${articulo}.md`;
    const ruta = join(base, fuente.documento, archivo);
    const campos = { ...fuente, articulo, titulo: "Ejemplo", fuente_url: "https://example.com/dof" };
    const encabezado = Object.entries(campos).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
    mkdirSync(dirname(ruta), { recursive: true });
    writeFileSync(ruta, `---\n${encabezado}\n---\n\nTexto sintético ${articulo}.\n`);
  }
  writeFileSync(join(base, "_meta.json"), JSON.stringify({
    nombre_oficial: "Convenio de prueba", documentos, revisado_el: "2004-01-01",
  }));
  return new Almacen(raiz);
}

test("alias, selección de protocolo, modificaciones cronológicas y aviso de revisión", (t) => {
  const a = arbolSintetico(t);
  for (const pais of ["eua", "UsA", " Estados UNIDOS "]) {
    const f = a.obtenerTratado(pais, 1);
    assert.equal(f.pais, "eua");
    assert.equal(f.texto, "Texto sintético 1.");
    assert.deepEqual(f.modificaciones.map((m) => m.publicacion_dof), ["1996-01-25", "2003-07-22"]);
    assert.match(f.aviso_revision, /más de 12 meses/);
  }
  assert.equal(a.obtenerTratado("eua", "ii", { documento: "protocolo-1994" }).texto, "Texto sintético II.");
  assert.equal(a.obtenerTratado("eua", "../1"), null);
  assert.equal(a.obtenerTratado("eua", 1, { documento: "../convenio" }), null);
  assert.equal(a.obtenerTratado("china", 1), null);
});

test("MCP devuelve cita, protocolos, nota de revisión y aviso", async (t) => {
  const servidor = crearServidor(arbolSintetico(t));
  const cliente = new Client({ name: "prueba-tratados", version: "0" });
  const [local, remoto] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await cliente.close(); await servidor.close(); });
  await servidor.connect(remoto);
  await cliente.connect(local);
  const r = await cliente.callTool({ name: "obtener_tratado", arguments: { pais: "USA", articulo: 1 } });
  assert.equal(r.structuredContent.encontrado, true);
  const texto = r.content[0].text;
  assert.equal(r.structuredContent.texto, texto);
  assert.match(texto, /^Convenio México–EE\. UU\. para evitar la doble imposición, art\. 1 \(DOF 03-02-1994\)/);
  assert.match(texto, /Protocolo de 1994, art\. II \(DOF 25-01-1996\)/);
  assert.match(texto, /Protocolo de 2002, art\. I \(DOF 22-07-2003\)/);
  assert.match(texto, /Verifica en el DOF; el texto se revisó el 2004-01-01\./);
  assert.match(texto, /AVISO: la revisión tiene más de 12 meses/);
});

test("datos reales de Estados Unidos y China a través del almacén y la CLI", () => {
  const a = new Almacen(REPO);
  assert.match(a.obtenerTratado("Estados Unidos", "01").texto, /El presente Convenio se aplica/);
  const dividendos = a.obtenerTratado("eua", 10);
  assert.match(dividendos.titulo, /dividendos/i);
  assert.equal(dividendos.modificaciones[0].articulo, "II");
  assert.equal(a.obtenerTratado("eua", "11a").articulo, "11-A");
  assert.match(a.obtenerTratado("china", 1).texto, /El presente Acuerdo se aplica/);
  assert.match(a.obtenerTratado("china", "protocolo", { documento: "protocolo-2005" }).texto, /al momento/i);

  const env = { LEYES_MX_DATOS: REPO };
  const texto = correr(["tratado", "Estados", "Unidos", "10"], env);
  assert.equal(texto.status, 0, texto.stderr);
  assert.match(texto.stdout, /Protocolo de 2002, art\. II \(DOF 22-07-2003\)/);
  const json = correr(["tratado", "China", "1", "--json"], env);
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).nota_dof, 4913266);
});

test("buscar en MCP distingue el convenio modificado y sus protocolos", async (t) => {
  const servidor = crearServidor(arbolSintetico(t));
  const cliente = new Client({ name: "buscar-tratados", version: "0" });
  const [local, remoto] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await cliente.close(); await servidor.close(); });
  await servidor.connect(remoto);
  await cliente.connect(local);
  const r = await cliente.callTool({ name: "buscar", arguments: { consulta: "sintético", ley: "TrAtAdO" } });
  assert.match(r.content[0].text, /obtener_tratado/);
  const { resultados, reglas, criterios, tratados } = r.structuredContent;
  assert.deepEqual([resultados, reglas, criterios], [[], [], []]);
  assert.equal(tratados.length, 3);
  assert.equal(tratados.find((f) => f.documento === "convenio").modificado_por_protocolo, true);
  assert.ok(tratados.some((f) => f.documento === "protocolo-2002" && f.articulo === "I"));
});

test("buscar en la CLI incluye dividendos del convenio con EUA y respeta el filtro", () => {
  const consulta = ["buscar", "dividendos establecimiento permanente"];
  const env = { LEYES_MX_DATOS: REPO };
  const r = correr(consulta, env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Tratados fiscales[\s\S]*México–Estados Unidos .*art\. 10 .*DIVIDENDOS .*modificado por protocolo/);
  const solo = JSON.parse(correr([...consulta, "--ley", "TRATADOS", "--json"], env).stdout);
  assert.ok(solo.length > 0 && solo.length <= 5);
  assert.ok(solo.every((f) => f.tratado && f.fragmento && !f.ruta.endsWith("decreto.md")));
  const leyes = JSON.parse(correr([...consulta, "--ley", "LISR", "--json"], env).stdout);
  assert.ok(leyes.length && leyes.every((f) => f.ley === "LISR"));
});
