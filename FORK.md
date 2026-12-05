# Fork de leyes-mx

## Para qué existe

Electronic Cats consulta la ley desde este fork. Cada Release trae los datos y
el paquete `.tgz`, así que el código y los datos quedan fijados en una versión.

## Cómo se instala

Se completa con el primer Release.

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
