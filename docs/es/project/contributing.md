---
title: Contribuir
description: Dónde informar de problemas y proponer cambios en Sharedgraph y su documentación.
---

| Qué | Dónde |
| --- | --- |
| La herramienta y el plugin | [hector-ae21/ai_sharedgraph](https://github.com/hector-ae21/ai_sharedgraph) |
| Esta documentación | [`docs/`](https://github.com/hector-ae21/ai_sharedgraph/tree/HEAD/docs) del mismo repositorio, en inglés y en español |
| Una vulnerabilidad | [Informe privado](https://github.com/hector-ae21/ai_sharedgraph/security/advisories/new) |

Los cambios parten de la rama `v1.x`. La herramienta tiene licencia Apache-2.0 y
esta documentación comparte la licencia del repositorio.

<a id="add-an-engine"></a>
## Añadir un motor

Un motor es un programa que convierte una carpeta de fuentes en un grafo. Sharedgraph lee el grafo junto
con el texto del checkout, así que un adaptador solo tiene que ejecutar el programa y escribir su salida
en el [formato del grafo](../reference/graph-format.md#graphjson). El informe (`reportFile`, Markdown) es
opcional.

`Engine` en [`src/types/engine.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/types/engine.ts):

| Miembro | Qué hace |
| --- | --- |
| `id` | El nombre que se usa en las claves `engine` y `engines`. Letras minúsculas, cifras y `-` |
| `detect()` | El comando y su versión, o `null` si no está instalado |
| `supported(version)` | Si el adaptador admite esa versión. Acepta solo lo que hayas probado |
| `build(request)` | Construye desde `source` en `output` y devuelve el fichero del grafo y sus recuentos |

`build` tiene que:

- dejar `source` como está y escribir solo en `output` o en la carpeta de Sharedgraph;
- arrancar el programa con `run` de `src/core/exec.ts`, con una lista de argumentos y un tiempo máximo;
- omitir lo que coincida con los patrones `exclude`, con la sintaxis de `.gitignore`;
- rechazar con `model.denied` una política de modelo que no pueda usar, nombrando la política;
- informar con `engine.missing`, `engine.unsupported` y `engine.failed`. `prepareBuild` y
  `engineFailed` en `src/engines/common.ts` hacen la parte común;
- dar el mismo grafo para las mismas fuentes. Ordénalo si el programa no lo hace.

<a id="the-contract-suite"></a>
### El conjunto de pruebas del contrato

[`test/engines/contract.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/contract.ts) construye el proyecto de
[`test/engines/fixture.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/fixture.ts) y comprueba la detección, las versiones, los
modelos rechazados, los fallos y los tiempos máximos, que no se escriba nada en el proyecto ni en las
fuentes, que la salida se pueda publicar y las respuestas de las consultas. Añade tu adaptador a
[`test/engines/contract.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/contract.test.ts), condicionado a una variable que
indique el programa:

```bash
npm run test:unit
SHAREDGRAPH_TEST_GRAPHIFY=/path/to/graphify npm run test:unit
SHAREDGRAPH_TEST_CODEBASE_MEMORY=/path/to/codebase-memory-mcp npm run test:unit
```

[`test/engines/fake.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/fake.ts) es el adaptador más corto que las supera, y se ejecuta
en cualquier sitio.

<a id="register-it"></a>
### Registrarlo

Añade el motor a `ENGINES` en [`src/engines/index.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/engines/index.ts) con su función `create` y
su `EngineJob`: las líneas que instalan una versión fijada en la tarea programada de `init --ci`. Verifica
con su suma de comprobación lo que descarguen. Después documenta el motor en el
[README](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/README.md#engines).
