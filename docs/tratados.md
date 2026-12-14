# Convenios fiscales con Estados Unidos y China

La consulta devuelve el artículo y, cuando corresponde, el texto de los protocolos que lo modifican en orden de publicación. Cada fragmento incluye su fecha y enlace al DOF. Revisa la publicación correspondiente al pasaje que vas a citar y las reglas de entrada en vigor y de efectos del protocolo. La respuesta muestra la fecha de revisión de la base y avisa cuando han pasado más de 365 días.

## Búsqueda por tema

`buscar` muestra hasta cinco coincidencias de convenios y protocolos en una lista propia (`structuredContent.tratados` en MCP). Para consultar solo esa lista usa `ley="TRATADOS"` o `ley="tratado"`. Se aceptan mayúsculas y minúsculas. Los tratados se consultan por documento, sin filtrar por año de vigencia.

```sh
npx leyes-mx buscar "dividendos establecimiento permanente" --ley TRATADOS
```

Cada resultado identifica el país, el documento, el artículo y la fecha del DOF. En el convenio, `modificado_por_protocolo` indica si hay cambios registrados. Nunca cites el fragmento. Lee el texto completo y sus modificaciones con `obtener_tratado` antes de citar.

## Consulta

En el MCP usa `obtener_tratado` con `pais` y `articulo`. Los alias de país son `eua`, `Estados Unidos`, `usa` y `china`. Para leer un protocolo directamente, usa `documento: "protocolo-AAAA"` con el año de firma. Pasa el artículo romano para un protocolo modificatorio o `articulo: "protocolo"` para un protocolo integrante.

```sh
npx leyes-mx tratado eua 10
npx leyes-mx tratado china 1 --json
npx leyes-mx tratado eua II --documento protocolo-2002
npx leyes-mx tratado china protocolo --documento protocolo-2005
```

## Fuentes

- Convenio México–Estados Unidos y su protocolo integrante, DOF del 03-02-1994. [Nota 4666376](https://dof.gob.mx/nota_detalle.php?codigo=4666376&fecha=03/02/1994)
- Protocolo adicional México–Estados Unidos firmado en 1994, DOF del 25-01-1996. [Nota 4867439](https://dof.gob.mx/nota_detalle.php?codigo=4867439&fecha=25/01/1996)
- Segundo protocolo adicional México–Estados Unidos firmado en 2002, DOF del 22-07-2003. [Nota 693084](https://dof.gob.mx/nota_detalle.php?codigo=693084&fecha=22/07/2003)
- Acuerdo México–China y su protocolo integrante, DOF del 28-02-2006. [Nota 4913266](https://dof.gob.mx/nota_detalle.php?codigo=4913266&fecha=28/02/2006)

Los archivos de `tratados/` se generan con `python3 scripts/extraer_tratados.py` a partir del HTML oficial y se distribuyen en el paquete de datos.
