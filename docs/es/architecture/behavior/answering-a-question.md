---
title: Responder a una pregunta
description: Cómo Sharedgraph 1.x une las llamadas de un grafo con las que están escritas en la copia de trabajo, y qué hace con las que no puede situar.
---

Un grafo es de un commit, y la pregunta es sobre los ficheros de ahora. Además, a un
motor se le escapan algunas llamadas. Por eso una respuesta tiene dos fuentes.

![Las aristas del grafo dan resultados salvo en los ficheros cambiados; las llamadas del texto se asignan, quedan sin resolver o se dejan fuera](../../../_assets/diagrams/answer-join.svg)

[Abrir el código PlantUML](../../../_assets/diagrams/sources/answer-join.puml)

<a id="the-two-sources"></a>
## Las dos fuentes

| Fuente | Da | No da |
| --- | --- | --- |
| Grafo | Las llamadas que el motor encontró en ese commit | Llamadas de los ficheros que cambiaron desde entonces |
| Texto de la copia de trabajo | Las llamadas que hay escritas ahora, sin comentarios ni cadenas | Un destino seguro cuando varias definiciones comparten el nombre |

`--json` dice de qué fuente es cada resultado. Una llamada que está en las dos se lista
una vez.

<a id="giving-a-call-its-definition"></a>
## Dar a una llamada su definición

Una llamada encontrada en el texto es solo un nombre. Lo que hay delante de él y las
importaciones de su fichero deciden la definición:

- el tipo que se construye, en una construcción;
- el tipo de la función que la contiene, en una llamada sobre sí misma o sobre su padre;
- el tipo declarado de una variable, cuando se puede leer;
- el fichero que nombra una importación, también con otro nombre;
- la única definición con ese nombre, cuando solo hay una y el nombre no es muy común.

Una llamada sobre algo de un paquete importado se deja fuera. Una llamada que encaja con
varias definiciones va a la lista `unresolved`, con su fichero y su línea, para que
quien lee pueda mirar.

<a id="bounds"></a>
## Límites de una respuesta

Una respuesta profunda sigue seis pasos, e `impact` cinco salvo que `--depth` diga otra
cosa. Cada lista tiene 30 entradas salvo que `--limit` diga otra cosa. Una respuesta
recortada dice cuántas entradas quedaron fuera. Una búsqueda que tarda más de ocho
segundos se detiene, y dice que no está completa.

<a id="text-of-someone-else"></a>
## Texto de otras personas

Los nombres y las rutas vienen de un proyecto o de un almacén. Se quitan los caracteres
de control y los invisibles, y un nombre de fichero que podría pasar por salida se pone
entre comillas. En JSON, los caracteres que mueven u ocultan texto se escriben como
escapes.

<a id="evidence"></a>
## Evidencia

- [`src/query/calls.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/calls.ts),
  [`src/query/search.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/search.ts),
  [`src/query/assign.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/assign.ts),
  [`src/query/foreign.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/foreign.ts),
  [`src/query/print.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/print.ts)
- [`calls.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/query/calls.test.ts):
  "callers joins the graph with the text and leaves out comments, strings and tests"
- [`calls.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/query/calls.test.ts):
  "calls of one name with several definitions are assigned by import and by file"
- [`calls.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/query/calls.test.ts):
  "calls through a renamed import are found in every language"
- [`calls.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/query/calls.test.ts):
  "a very common name gives a bounded answer with a count of what was left out"
- [`content.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/content.test.ts):
  "a file name that could pass for output is quoted"
- [`hardening.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/hardening.test.ts):
  "text of another graph cannot pass for the answer"
