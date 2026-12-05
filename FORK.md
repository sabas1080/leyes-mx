# Fork de leyes-mx

## Para qué existe

Electronic Cats consulta la ley desde este fork. Cada Release trae los datos y
el paquete `.tgz`, así que el código y los datos quedan fijados en una versión.

## Cómo se instala

Usa el paquete del primer Release y el manifest de datos del fork.

```bash
export URL=https://github.com/sabas1080/leyes-mx/releases/download/datos-2026.12.05/leyes-mx-0.5.0.tgz
export MAN=https://github.com/sabas1080/leyes-mx/releases/latest/download/manifest.json
LEYES_MX_MANIFEST="$MAN" npx -y "$URL" actualizar
npx -y "$URL" estado
```

Comprueba primero si ya existe un servidor llamado `leyes-mx` en tu cliente.
Si la entrada existe, revísala antes de registrar el servidor del fork.
Ejecuta el comando que corresponda a tu cliente.

```bash
claude mcp add --env LEYES_MX_MANIFEST="$MAN" --transport stdio --scope user leyes-mx -- npx -y "$URL" servir
codex mcp add leyes-mx --env LEYES_MX_MANIFEST="$MAN" -- npx -y "$URL" servir
grok mcp add --scope user -e LEYES_MX_MANIFEST="$MAN" leyes-mx -- npx -y "$URL" servir
```

En Codex, agrega `startup_timeout_sec = 60` a la tabla
`[mcp_servers.leyes-mx]` de `~/.codex/config.toml`.

En OpenCode y Antigravity, agrega la entrada `leyes-mx` al JSON existente y
conserva las demás claves. En Agydra, aplica la entrada de Antigravity al
archivo `mcp_config.json` de cada perfil.

| Cliente | Clave | Configuración |
|---|---|---|
| OpenCode | `mcp.servers.leyes-mx` | `type: local`, `command: ["npx", "-y", URL, "servir"]`, `environment: {"LEYES_MX_MANIFEST": MAN}` |
| Antigravity | `mcpServers.leyes-mx` | `command: "npx"`, `args: ["-y", URL, "servir"]`, `env: {"LEYES_MX_MANIFEST": MAN}` |

En el JSON, usa los valores completos de `URL` y `MAN` que aparecen arriba.
El tag y la URL del paquete cambian con cada Release que modifica `npm/`.
La fase 3 automatizará la actualización de esa referencia.

## Divergencias con el original

| Archivo | Qué cambia | PR al original | Estado |
|---|---|---|---|
| `.github/workflows/publicar-datos.yml` | adjunta el paquete `.tgz` y `paquete-arbol.txt`; publica también si sólo cambia `npm/` | no (es propio del fork) | activo |

Si un PR al original se rechaza o pasan dos semanas sin respuesta, el cambio
se queda en el fork y se anota aquí.

## Cómo se sincroniza con el original

```bash
git fetch upstream && git merge upstream/main
python3 scripts/validar.py
```

Este repositorio es público. Las tesis, las preguntas de prueba y los análisis
se guardan fuera del fork.
