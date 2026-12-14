# Tesis curadas en una carpeta privada

`obtener_tesis` consulta por registro digital los archivos Markdown que prepares en tu equipo. Configura la carpeta privada mediante `LEYES_MX_PRIVADO` o con la clave `privado` del archivo `config.json` de leyes-mx. En Linux y macOS el archivo está en `~/.leyes-mx/config.json`, salvo que se haya configurado `LEYES_MX_HOME`. La variable `LEYES_MX_PRIVADO` tiene prioridad sobre el archivo de configuración.

Guarda cada ficha en `<carpeta-privada>/tesis/<registro-digital>.md`. Mantén las fichas fuera del repositorio y del paquete público de datos.

## Plantilla

Los valores siguientes son marcadores para sustituir al capturar una ficha.

```markdown
---
registro_digital: "<registro digital>"
rubro: "<rubro oficial>"
epoca: "<época>"
organo: "<órgano emisor>"
tipo: "<jurisprudencia o aislada>"
fecha_consulta: "<AAAA-MM-DD>"
verificada_por: "<persona que verificó la ficha>"
---

<texto oficial de la tesis>
```

## Captura y consulta

1. Localiza el registro digital en el Semanario Judicial de la Federación.
2. Comprueba que el registro, el rubro, la época, el órgano y el tipo correspondan a la misma ficha.
3. Copia el texto oficial y anota la fecha de consulta y quién verificó la ficha. Guarda el archivo con el registro digital como nombre, incluidos sus ceros iniciales.
4. En el MCP, llama a `obtener_tesis` con `registro` como cadena. Antes de citar, comprueba la ficha en el Semanario Judicial.

Cuando falta la carpeta `tesis/`, la herramienta responde «No hay tesis curadas en esta máquina». Si la carpeta existe y falta el archivo, informa que el registro no se encontró en la base local.
