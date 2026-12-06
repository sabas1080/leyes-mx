# Fork de leyes-mx

## Para qué existe

Electronic Cats consulta la ley desde este fork. Cada Release trae los datos y
el paquete `.tgz`, así que el código y los datos quedan fijados en una versión.

## Cómo se instala

Copia la liga del archivo `.tgz` de un Release que incluya este instalador. Sustituye `<tag>` y `<versión>` por los valores de ese Release. Abre una vez OpenCode, Grok y Antigravity para que exista el directorio de configuración de cada cliente, o selecciónalo explícitamente con `--cliente`.

```bash
TGZ='https://github.com/sabas1080/leyes-mx/releases/download/<tag>/leyes-mx-<versión>.tgz'
npx -y "$TGZ" instalar --cliente todos \
  --manifest https://github.com/sabas1080/leyes-mx/releases/latest/download/manifest.json \
  --paquete "$TGZ"
```

Revisa el resultado de cada cliente. Si el instalador indica que conservó una entrada manual llamada `leyes-mx`, respáldala y retírala desde ese cliente antes de repetir la instalación. Reinicia los clientes abiertos para que carguen la configuración nueva.

El manifest y el paquete quedan guardados en `~/.leyes-mx/config.json`. Con la misma liga del paquete, ejecuta `npx -y "$TGZ" actualizar` para descargar los datos nuevos y `npx -y "$TGZ" estado` para comprobar el manifest efectivo. Si tienes asignada la variable `LEYES_MX_MANIFEST`, su valor tiene prioridad sobre el guardado.

Para usar Antigravity sin interfaz, agrega `mcp(leyes-mx/*)` a `permissions.allow` en `antigravity-cli/settings.json`. Si usas Agydra, replica la configuración con `agydra share-config`.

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
