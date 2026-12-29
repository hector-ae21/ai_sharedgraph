---
title: Vista de despliegue
description: Dónde se ejecuta Sharedgraph 1.x, qué necesita cada lugar y cómo llega al almacén.
---

![Un equipo obtiene Sharedgraph de npm, de una release de GitHub o de un registro de imágenes, y el runner de la tarea programada, de npm; los dos llegan al almacén del servidor Git](../../../_assets/diagrams/deployment-view.svg)

[Abrir el código PlantUML](../../../_assets/diagrams/sources/deployment-view.puml)

<a id="places"></a>
## Lugares

| Lugar | Necesita | Llega al almacén con |
| --- | --- | --- |
| Equipo que pregunta | Git, y Node.js para el paquete de npm; o Docker, para la imagen | El inicio de sesión de Git del usuario, por SSH o HTTPS |
| Equipo que construye | Lo mismo, y un [motor](../../guides/choose-an-engine.md) | Lo mismo |
| Runner de la tarea programada | Una imagen de Linux con Git; la tarea instala el resto | Un token, por HTTPS |
| Servidor Git | GitHub, GitLab, Gitea u otro servidor al que Git pueda hacer push | No se aplica |

OpenSSH solo hace falta donde se firman grafos o se comprueban firmas. Las versiones
están en [compatibilidad](../../reference/compatibility.md#supported-versions).

<a id="ways-to-run-it"></a>
## Formas de ejecutarlo

| Forma | Trae Node.js | Construye grafos |
| --- | --- | --- |
| Paquete de npm | No | Sí, con un motor |
| Ejecutable, también con Homebrew, Scoop y PyPI | Sí | Sí, con un motor |
| Imagen de contenedor | Sí, y Git | No |

<a id="systems"></a>
## Sistemas

Las pruebas se ejecutan en Linux, Windows y macOS. `codebase-memory-mcp` solo se ha
probado en Linux x86_64.

<a id="permissions"></a>
## Permisos

| Quién | En el almacén | En los proyectos |
| --- | --- | --- |
| Quien pregunta | Lectura | Un clon |
| Quien publica | Escritura | Un clon |
| Tarea programada | Escritura | Lectura |

Sharedgraph no tiene cuentas propias. Una persona ve un grafo cuando el servidor Git le
deja leer el almacén. Un almacén muestra nombres de ficheros y funciones a todos los que
pueden leerlo, también cuando no pueden leer el proyecto. Consulta
[LIM-05](../verification/risks-and-limits.md#limits).
