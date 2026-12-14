import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Almacen } from "../src/almacen.js";
import { crearServidor } from "../src/servidor.js";

test("lee sólo la tesis ficticia configurada y distingue carpeta y registro ausentes", async (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "leyes-mx-tesis-"));
  const variables = ["HOME", "LEYES_MX_HOME", "LEYES_MX_DATOS", "LEYES_MX_PRIVADO"];
  const anterior = Object.fromEntries(variables.map((clave) => [clave, process.env[clave]]));
  t.after(() => {
    for (const [clave, valor] of Object.entries(anterior)) {
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    rmSync(raiz, { recursive: true, force: true });
  });

  process.env.HOME = raiz;
  process.env.LEYES_MX_HOME = join(raiz, "config");
  delete process.env.LEYES_MX_DATOS;
  delete process.env.LEYES_MX_PRIVADO;
  const servidor = crearServidor();
  const cliente = new Client({ name: "prueba-tesis", version: "0" });
  const [local, remoto] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await cliente.close(); await servidor.close(); });
  await servidor.connect(remoto);
  await cliente.connect(local);
  const llamar = (registro) => cliente.callTool({ name: "obtener_tesis", arguments: { registro } });

  const registro = "0000000";
  const sinCarpeta = await llamar(registro);
  assert.equal(sinCarpeta.content[0].text, "No hay tesis curadas en esta máquina.");
  assert.equal(sinCarpeta.structuredContent.estado, "sin_carpeta");

  const privada = join(raiz, "privada");
  mkdirSync(join(privada, "tesis"), { recursive: true });
  mkdirSync(process.env.LEYES_MX_HOME);
  writeFileSync(join(process.env.LEYES_MX_HOME, "config.json"), JSON.stringify({ privado: privada }));
  const sinFicha = await llamar(registro);
  assert.equal(sinFicha.structuredContent.estado, "no_encontrado");
  assert.match(sinFicha.content[0].text, /NO VERIFICADO/);

  writeFileSync(join(privada, "tesis", `${registro}.md`), `---
registro_digital: "${registro}"
rubro: "TESIS DE PRUEBA"
epoca: "Época ficticia"
organo: "Órgano ficticio"
tipo: "aislada"
fecha_consulta: "2026-12-14"
verificada_por: "Persona ficticia"
---

Texto ficticio para probar la lectura.
`);
  const r = await llamar(registro);
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.encontrado, true);
  assert.equal(r.structuredContent.registro_digital, registro);
  assert.equal(r.structuredContent.cuerpo, "Texto ficticio para probar la lectura.");
  assert.equal(r.structuredContent.texto, r.content[0].text);
  assert.match(r.content[0].text, /^TESIS DE PRUEBA/);
  assert.match(r.content[0].text, /Época: Época ficticia\nÓrgano: Órgano ficticio\nTipo: aislada/);
  assert.match(r.content[0].text, /Tesis capturada por Persona ficticia el 2026-12-14; verifica en el Semanario Judicial\.$/);
  assert.ok(!JSON.stringify(r).includes(privada));

  const a = new Almacen(raiz);
  assert.equal(a.obtenerTesis("../0000000").estado, "no_encontrado");
  process.env.LEYES_MX_PRIVADO = join(raiz, "ausente");
  assert.equal((await llamar(registro)).structuredContent.estado, "sin_carpeta");
  process.env.LEYES_MX_PRIVADO = privada;
  rmSync(join(process.env.LEYES_MX_HOME, "config.json"));
  assert.equal(a.obtenerTesis(registro).rubro, "TESIS DE PRUEBA");
});
