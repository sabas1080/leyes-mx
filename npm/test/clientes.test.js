import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { correr } from "./ayuda.js";

const leer = (ruta) => fs.readFileSync(ruta, "utf8");
const leerJson = (ruta) => JSON.parse(leer(ruta));

function leerToml(ruta) {
  const r = spawnSync("python3", ["-I", "-c",
    "import json, sys, tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))"],
  { input: leer(ruta), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("los clientes nuevos se registran, se diagnostican y se quitan sin afectar otras entradas", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "leyes-mx-clientes-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const rutas = {
    opencode: path.join(home, ".config", "opencode", "opencode.json"),
    grok: path.join(home, ".grok", "config.toml"),
    antigravity: path.join(home, ".gemini", "config", "mcp_config.json"),
  };
  const instrucciones = {
    opencode: path.join(home, ".config", "opencode", "AGENTS.md"),
    grok: path.join(home, ".grok", "AGENTS.md"),
    antigravity: path.join(home, ".gemini", "AGENTS.md"),
  };
  const perfil = path.join(home, ".local", "share", "agydra", "profiles", "ejemplo", "data", "config", "mcp_config.json");
  const permisos = path.join(home, ".gemini", "antigravity-cli", "settings.json");
  const externo = { command: "node", args: ["otro.js"] };
  const originales = {
    opencode: JSON.stringify({ mcp: { timeout: { startup: 2500 }, servers: { otro: { type: "local", command: ["node", "otro.js"] } } }, theme: "system" }),
    grok: 'prompt = """primera\n\n\nsegunda"""\n[mcp_servers.otro]\ncommand = "node"\nargs = ["otro.js"]\n',
    antigravity: JSON.stringify({ mcpServers: { otro: externo }, opcion: true }),
  };
  for (const [cliente, ruta] of Object.entries(rutas)) {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, originales[cliente]);
    fs.writeFileSync(instrucciones[cliente], "# Mis instrucciones\n");
  }
  for (const ruta of [perfil, permisos]) {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, "{}\n");
  }
  const manifest = path.join(home, "manifest.json");
  fs.writeFileSync(manifest, JSON.stringify({ version: "2026.11.02", tarball: { sha256: "prueba", nombre: "datos.tar.gz" } }));
  const env = {
    HOME: home, USERPROFILE: home, APPDATA: path.join(home, "appdata"),
    CLAUDE_CONFIG_DIR: path.join(home, "claude"), CODEX_HOME: path.join(home, "codex"),
    LEYES_MX_HOME: path.join(home, "datos"), LEYES_MX_MANIFEST: manifest, LEYES_MX_DATOS: "",
  };
  const run = (...args) => {
    const r = correr(args, env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  const paquete = "https://example.test/leyes-mx-0.5.0.tgz";
  const args = ["-y", paquete, "servir"];
  const entorno = { LEYES_MX_MANIFEST: manifest };
  const instalar = ["instalar", "--sin-binario", "--sin-datos", "--sin-skill", "--paquete", paquete];
  assert.match(run(...instalar, "--cliente", "todos"), /agydra share-config/);
  const opencode = JSON.parse(originales.opencode);
  opencode.mcp.servers["leyes-mx"] = { type: "local", command: ["npx", ...args], environment: entorno };
  assert.deepEqual(leerJson(rutas.opencode), opencode);
  assert.deepEqual(leerToml(rutas.grok), {
    prompt: "primera\n\n\nsegunda",
    mcp_servers: { otro: externo, "leyes-mx": { command: "npx", args, enabled: true, env: entorno } },
  });
  assert.deepEqual(leerJson(rutas.antigravity), {
    mcpServers: { otro: externo, "leyes-mx": { command: "npx", args, env: entorno } }, opcion: true,
  });
  const estado = run("estado");
  for (const [cliente, ruta] of Object.entries(rutas)) {
    const copia = () => fs.readdirSync(path.dirname(ruta)).filter((f) => f.startsWith(path.basename(ruta) + ".bak-leyes-mx-"));
    const [respaldo] = copia();
    assert.equal(leer(path.join(path.dirname(ruta), respaldo)), originales[cliente]);
    assert.ok(estado.includes(`${cliente}: registrado en ${ruta}`), estado);
    const instalado = leer(ruta);
    assert.match(run(...instalar, "--cliente", cliente, "--instrucciones", "--si"), new RegExp(`${cliente}: sin cambios`));
    assert.match(leer(instrucciones[cliente]), /<!-- leyes-mx:inicio -->/);
    assert.equal(leer(ruta), instalado);
    assert.deepEqual(copia(), [respaldo]);

    assert.match(run("desinstalar", "--cliente", cliente), new RegExp(`${cliente}: quitado`));
    assert.equal(leer(instrucciones[cliente]), "# Mis instrucciones\n");
    assert.equal(copia().length, 2);
    assert.ok(copia().some((f) => leer(path.join(path.dirname(ruta), f)) === instalado));
  }
  for (const cliente of ["opencode", "antigravity"]) assert.deepEqual(leerJson(rutas[cliente]), JSON.parse(originales[cliente]));
  assert.deepEqual(leerToml(rutas.grok), { prompt: "primera\n\n\nsegunda", mcp_servers: { otro: externo } });
  assert.equal(leer(perfil), "{}\n");
  assert.equal(leer(permisos), "{}\n");
  const sinRegistrar = run("estado");
  for (const cliente of Object.keys(rutas)) assert.ok(sinRegistrar.includes(`${cliente}: detectado pero sin registrar`));

  fs.appendFileSync(rutas.grok, "\n[mcp_servers . 'leyes-mx']\ncommand = 'otro'\n");
  const manual = leer(rutas.grok);
  assert.match(run(...instalar, "--cliente", "grok"), /grok: omitido/);
  assert.match(run("desinstalar", "--cliente", "grok"), /grok: omitido/);
  assert.equal(leer(rutas.grok), manual);
});
