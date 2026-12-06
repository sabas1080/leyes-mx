# Criterios del SAT de la RMF 2026

El Anexo 3 reúne criterios sobre prácticas fiscales indebidas y el Anexo 7 reúne criterios normativos fiscales. La base guarda cada criterio por publicación, con la fecha y la fuente. Los criterios expresan la interpretación del SAT.

## Consulta

En el MCP usa `obtener_criterio({ clave: "59/ISR/IVA/N", anio: 2026 })`. La clave admite minúsculas y espacios alrededor de las barras. Si omites el año, se usa el más reciente con criterios en la base. La búsqueda por palabras muestra los resultados en **Criterios del SAT** cuando se consulta sin filtro de ley.

```sh
npx leyes-mx criterio 2/ISR/N
npx leyes-mx criterio ' 59 / isr / iva / n ' --anio 2026
npx leyes-mx criterio 7/CFF/N --derogado
npx leyes-mx criterio 43/ISR/PI --json
npx leyes-mx buscar "plataformas digitales"
```

La respuesta conserva el texto de origen y muestra el texto publicado en cada modificación por fecha. Por ejemplo, `60/ISR/N` tiene su origen en la primera modificación del Anexo 7, mientras que `43/ISR/PI` tiene texto en el Anexo 3 original y en su primera modificación. Cita el año de la RMF, el número de anexo, la clave y la fecha del DOF que publicó el pasaje.

El SAT reutilizó claves como `7/CFF/N`. La consulta predeterminada devuelve el criterio de la sección vigente e indica el título del homónimo derogado. Para leer ese homónimo pide `derogado: true` en el MCP o `--derogado` en la CLI. Si la clave sólo figura entre los derogados, la consulta predeterminada también lo indica y devuelve su texto.

## Publicaciones incluidas

| Publicación | Fecha del DOF |
|---|---|
| Anexo 3 original | 2026-01-09 |
| Primera modificación al Anexo 3 | 2026-07-17 |
| Anexo 7 original | 2026-01-09 |
| Primera modificación al Anexo 7 | 2026-10-02 |
| Segunda modificación al Anexo 7 | 2026-11-06 |

La lista `criterios` de [fuentes.json](../fuentes.json) enlaza cada PDF oficial. Los archivos están en `rmf/2026/anexo-3*/` y `rmf/2026/anexo-7*/`. Cada ficha registra la página del PDF y su huella SHA-256. Los criterios vigentes se guardan en `criterios/` y los derogados en `criterios/derogados/`.

Para regenerar los datos y cotejar las claves del Contenido contra el cuerpo de los PDF por sección, ejecuta lo siguiente.

```sh
python3 scripts/extraer_criterios.py A7 A3 A7M1 A7M2 A3M1 --anio 2026
python3 -I tests/test_criterios.py
python3 scripts/validar.py
```
