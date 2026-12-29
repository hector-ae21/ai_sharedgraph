---
title: El escaneo de secretos
description: Qué busca Sharedgraph 1.x antes de que un grafo salga del equipo, y qué se puede permitir y qué no.
---

Un grafo no tiene código fuente, pero tiene nombres, y un motor puede poner en él texto
de un fichero. El escaneo lee el paquete justo antes de firmarlo y publicarlo.

![Las claves y los tokens conocidos siempre detienen la publicación; los demás hallazgos tienen una huella y pasan si el almacén la permite](../../../_assets/diagrams/secret-scan.svg)

[Abrir el código PlantUML](../../../_assets/diagrams/sources/secret-scan.puml)

<a id="two-kinds-of-findings"></a>
## Dos clases de hallazgos

| Hallazgo | Se puede permitir | Por qué |
| --- | --- | --- |
| Una clave privada, o un token con una forma conocida | No | Su forma basta para saber qué es |
| Un JSON web token, una contraseña en una URL, o un valor aleatorio con un nombre como `password` | Sí, por su huella | Puede ser un ejemplo, o un nombre que solo lo parece |

No son hallazgos los marcadores de posición, el código ni los valores cortos. La guía de
[secretos](../../guides/secrets.md) dice qué hacer con cada uno.

<a id="the-fingerprint"></a>
## La huella

Es un resumen criptográfico del proyecto, el fichero, la clase, el nombre y el texto que
rodea al valor, con el valor tapado. Así se puede publicar en `sharedgraph.yml` sin
ayudar a nadie a adivinar el secreto.

Nombra un lugar. Un valor nuevo en el mismo lugar sigue permitido.

<a id="where-it-runs"></a>
## Dónde se ejecuta

| Comando | Escaneo |
| --- | --- |
| `publish`, también con `--dry-run` y con `--force` | Se detiene ante un hallazgo |
| `sync` | El proyecto falla, y los demás siguen |
| `verify` | Lista los hallazgos de un grafo publicado |
| `pull` | No escanea |

Un mensaje nombra el fichero y la clase. Nunca contiene el valor.

<a id="evidence"></a>
## Evidencia

- [`src/security/secrets.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/security/secrets.ts),
  [`src/sync/publish.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/publish.ts)
- [`secrets.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/secrets.test.ts):
  "known keys and tokens are found by kind and cannot be allowed"
- [`secrets.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/secrets.test.ts):
  "names, placeholders and code are not taken for secrets"
- [`secrets.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/secrets.test.ts):
  "a fingerprint holds nothing of the value and names the place"
- [`secrets.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/secrets.test.ts):
  "a graph with a secret is not published until the place is allowed"
- [`content.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/content.test.ts):
  "hostile text is scanned in linear time"
