---
title: Registro de cambios
description: Cambios de cada versión de Sharedgraph, de la 0.1.0 a la 1.3.1.
---

<a id="131"></a>
## 1.3.1 - 2026-12-29

<a id="added-131"></a>
### Añadido

- Sharedgraph se puede instalar con [Chocolatey](https://community.chocolatey.org/packages/sharedgraph).

<a id="changed-131"></a>
### Cambiado

- La documentación se ha trasladado a <https://docs.harrechea.dev/sharedgraph/>, en inglés y en español. Los enlaces del
  paquete apuntan allí.

<a id="130"></a>
## 1.3.0 - 2026-12-29

<a id="added-130"></a>
### Añadido

- Un [ejecutable único](../getting-started/installation.md) para Linux, macOS y Windows, en x64 y
  arm64, adjunto a cada release de GitHub. No necesita Node.js.
- Una imagen de contenedor, `ghcr.io/hector-ae21/sharedgraph` y `hectorarrechea/sharedgraph` en
  Docker Hub, para consultar grafos y ofrecerlos por MCP.
- El servidor MCP figura en el registro MCP como
  [`io.github.hector-ae21/sharedgraph`](../reference/mcp-tools.md#mcp-registry).

<a id="changed-130"></a>
### Cambiado

- `directory/sharedgraph` solo contiene las consultas: publicar y comprobar un almacén quedan para
  la edición completa.

<a id="fixed-130"></a>
### Corregido

- Un lector que cierra antes la tubería, como hace `head`, ya no termina el comando con una traza
  de `EPIPE`.

<a id="120"></a>
## 1.2.0 - 2026-12-29

<a id="changed-120"></a>
### Cambiado

- Una rama sin nada que analizar, salvo la listada, ya no hace fallar a `sync`. Tiene el estado
  [`empty`](../guides/protected-branches.md#branches-with-nothing-to-analyze), también en
  `--json`, y se quita el grafo que tuviera de un commit anterior.

<a id="110"></a>
## 1.1.0 - 2026-12-29

Un almacén puede guardar todos los grafos en una rama, y un grafo de cada rama protegida de un
proyecto. Los almacenes creados con versiones anteriores siguen funcionando hasta que los
[pases](../guides/move-to-one-branch.md).

La 1.0.x no puede usar un almacén con `layout: folders`: lo rechaza con `config.invalid`,
`sharedgraph.yml: unknown key "layout"`.

<a id="added-110"></a>
### Añadido

- `layout: folders`: todos los grafos en la rama `graphs`, una carpeta por proyecto y rama.
- `migrate`, que pasa un almacén sin construir ni firmar de nuevo.
- `branches` y `maxBranches`: un [grafo de cada rama protegida](../guides/protected-branches.md),
  o de las ramas que se indiquen por nombre o patrón.
- `add --branches`, `sync --keep-removed`, `pull --branch` y `remove --branch`. Las respuestas
  `--json` nombran la rama, y `sync` tiene los estados `removed` y `removable`.
- Las consultas usan el grafo de la rama actual, o el de la publicada más cercana, y dicen cuál.
- `directory/sharedgraph`: el plugin solo con la skill, sin el hook de sesión, para directorios de
  plugins que no aceptan hooks.

<a id="changed-110"></a>
### Cambiado

- `init` crea los almacenes nuevos con `layout: folders` y `branches: protected`. Su README lista
  los proyectos y enlaza sus carpetas, sin commits ni recuentos.
- `sync` escribe el README de un almacén una vez por ejecución.

<a id="fixed-110"></a>
### Corregido

- Un push que un servidor rechaza con "unable to migrate objects to permanent storage" se intenta
  de nuevo.

<a id="101"></a>
## 1.0.1 - 2026-12-28

<a id="fixed-101"></a>
### Corregido

- `signing.key` en `config.yml` admite una ruta que empiece por `~/`, como
  `SHAREDGRAPH_SIGNING_KEY`.

<a id="100"></a>
## 1.0.0 - 2026-12-28

La primera versión estable. Los almacenes, grafos, ficheros de configuración, instalaciones en
agentes y tareas programadas de todas las versiones anteriores siguen funcionando.
[Actualizar desde 0.x](../guides/update-from-0x.md) dice qué puede que tengas que hacer.

<a id="added-100"></a>
### Añadido

- [Compatibilidad](../reference/compatibility.md): qué conserva una versión 1.x, cómo evolucionan
  los formatos y qué versiones de Node.js, Git y los motores se admiten.

<a id="changed-100"></a>
### Cambiado

- Hace falta Git 2.38 o posterior. Las versiones anteriores no tienen `safe.bareRepository`, con
  el que Sharedgraph rechaza un repositorio bare que encuentra dentro de una carpeta. `doctor`
  avisa cuando Git es anterior, y los comandos que lo necesitan fallan con la versión encontrada.
- Con `--json`, un fallo se escribe también en la salida estándar como `{ "error": { code,
  message, hint } }`. La salida de error y los códigos de salida son como antes; un script que
  tomaba una salida vacía por un fallo debe leer el código de salida.
- Las respuestas `--json` nombran un proyecto con la clave `project`: en `add`, `remove` y
  `publish` era `name`, y en `site`, `projects[].name`.
- `site --json` da `projects[].engine` como `{ id, version }` en lugar de una cadena.
- `setup --json` y `uninstall --json` dan a Claude Code el id `claude` en lugar de
  `claude-code`.
- `sync` recibe el almacén con `--store`, como `site`. La URL como argumento se sigue aceptando;
  dos valores distintos son un error de uso.
- La opción de `sync` que elige proyectos es `--project`, como en `site`. `--only` se sigue
  aceptando.
- `sync` y `site` responden a un proyecto que el almacén no lista con `project.unknown` y código
  1, en lugar de `usage.invalid` y 2.
- `pull --dry-run` falla como `pull`: con `graph.missing` y código 3 sin almacén o sin grafo
  publicado, y ya no rechaza un proyecto que el almacén no lista cuando hay un grafo con su
  nombre.
- El paquete solo exporta lo que lee y escribe un almacén: `parseStoreConfig`,
  `formatStoreConfig`, `parseRemote`, `SharedgraphError`, `MODEL_POLICIES`, `DEFAULT_EXCLUDE` y
  los tipos que usan y los de `meta.json` y los grafos.

<a id="security-100"></a>
### Seguridad

- Leer un proyecto se queda en tu equipo: no descarga nada, no ejecuta ningún hook ni programa del
  repositorio y no reescribe su índice, tampoco en clones parciales.
- `build` en un clon parcial al que faltan ficheros del commit falla y dice cómo traerlos.
- Con `require`, una copia cuya firma no se verificó al descargarla, o cuyo firmante ya no es de
  confianza, no se usa hasta que se descarga de nuevo.
- La firma de un grafo se comprueba antes de expandirlo.
- Se rechaza un grafo con muchos más valores de los que explica su tamaño, rutas de origen muy
  largas o un anidamiento muy profundo.
- Se rechaza un almacén con más de 2000 ramas de grafo, o que envíe más de lo que pueden contener
  sus ramas.
- Las consultas sobre grafos con jerarquías de tipos enredadas terminan dentro de su tiempo
  máximo.
- El texto de los grafos se entrecomilla y se acota cuando podría leerse como una respuesta, y se
  eliminan los caracteres invisibles.
- La clave de firma es una ruta absoluta, o empieza por `~/`, y su valor nunca se imprime.
- Los motores no reciben los tokens ni la clave de firma de una tarea programada, y las tareas que
  escribe `init --ci` los borran del entorno una vez usados.
- `verify --all` informa de todos los grafos cuando uno es hostil.
- La carpeta de Sharedgraph sigue siendo privada cuando el motor o el plugin de Claude Code han
  escrito en ella.
- En Windows, el servidor MCP no abre carpetas de red salvo que se haya arrancado en una.
- Una actualización en segundo plano que muere cuenta como fallida.

<a id="fixed-100"></a>
### Corregido

- Un patrón `exclude` que empieza por `-` llega a graphify como patrón, no como opción.
- Una construcción ya no deja que graphify actualice la skill que instaló para los agentes.

<a id="070"></a>
## 0.7.0 - 2026-12-28

Los almacenes y grafos de versiones anteriores siguen siendo válidos.

<a id="added-070"></a>
### Añadido

- `site`, que escribe una página web estática de un almacén: sus proyectos y grupos y, para cada
  grafo, un resumen, un buscador y los vecinos de cada símbolo. La página se abre desde el disco o
  desde cualquier servidor web, no carga nada de otros servidores y no contiene código fuente.

<a id="060"></a>
## 0.6.0 - 2026-12-28

Los almacenes y grafos anteriores siguen siendo válidos, y las versiones anteriores pueden leer y
consultar los grafos del motor nuevo. No pueden construir ni sincronizar un proyecto cuyo
`engine` sea `codebase-memory-mcp`. Ejecuta `init --ci` de nuevo cuando un almacén empiece a
usarlo.

<a id="added-060"></a>
### Añadido

- El motor `codebase-memory-mcp` 0.13.0, que se elige con `engine` en `sharedgraph.yml`. No usa
  ningún modelo ni escribe informe.
- Una batería de contrato que pasan todos los motores, y una guía para añadir uno.

<a id="changed-060"></a>
### Cambiado

- `doctor` comprueba el motor del proyecto actual, no siempre graphify.
- `init --ci` escribe una tarea que instala los motores que nombra el almacén.

<a id="050"></a>
## 0.5.0 - 2026-12-28

Un almacén con `groups` necesita Sharedgraph 0.5.0 en todos los equipos que lo lean. Ejecuta
`init --ci` de nuevo para actualizar una tarea programada. Las versiones anteriores también
rechazan un `config.yml` con `stats`.

<a id="added-050"></a>
### Añadido

- Grupos de proyectos en `sharedgraph.yml`, con `group list`, `group add` y `group remove`.
- `impact`, que muestra a quién afecta cambiar una función o un tipo: llamadas por distancia,
  tests aparte y, con `--group`, lo que dicen los grafos de los demás proyectos. También como
  herramienta MCP.
- `stats`, contadores locales de las preguntas hechas y los grafos usados. `stats: false` en
  `config.yml` los desactiva.
- `packages` en `meta.json`, los nombres de paquete que declara un proyecto. Ejecuta
  `sync --full` para añadirlo a grafos publicados antes.

<a id="changed-050"></a>
### Cambiado

- Los comandos que editan `sharedgraph.yml` conservan sus comentarios y el orden de sus claves.
- `remove` saca además el proyecto de sus grupos y elimina un grupo que quede vacío.

<a id="040"></a>
## 0.4.0 - 2026-12-28

`setup` instala ahora en todos los agentes admitidos que encuentra, no solo en Claude Code. Usa
`--agent` para elegir.

<a id="added-040"></a>
### Añadido

- `mcp`, un servidor MCP de solo lectura con las herramientas `callers`, `calls`, `path` y
  `status`.
- `setup --agent claude|codex|cursor|gemini|copilot`. Para Codex, Cursor, Gemini CLI y GitHub
  Copilot CLI añade el servidor MCP a la configuración del usuario, conserva el resto del fichero
  y una copia, y `uninstall` retira lo añadido.

<a id="changed-040"></a>
### Cambiado

- `setup` y `uninstall` informan de un agente que falla, siguen con los demás y terminan con 1.

<a id="030"></a>
## 0.3.0 - 2026-12-28

Un almacén que use `signatures`, `allow`, grafos firmados o los modelos `local` y `claude`
necesita Sharedgraph 0.3.0 en todos los equipos que lo lean. Ejecuta `init --ci` de nuevo para
actualizar una tarea programada.

<a id="added-030"></a>
### Añadido

- `verify`, que comprueba el formato, las sumas, los recuentos, la firma y los secretos de los
  grafos publicados.
- Un escaneo de secretos antes de `publish` y `sync`, con `allow` en `sharedgraph.yml` para las
  falsas alarmas.
- Firmas de grafos con claves SSH, y detección de grafos copiados a otro proyecto o repuestos.
- Las políticas de modelo `local` y `claude`.

<a id="changed-030"></a>
### Cambiado

- `build` y `sync` listan los ficheros que puede recibir un modelo externo.
- La tarea programada firma los grafos cuando se le da una clave.

<a id="security-030"></a>
### Seguridad

- La carpeta de Sharedgraph se hace privada de su usuario, también en Windows.

<a id="020"></a>
## 0.2.0 - 2026-12-28

<a id="added-020"></a>
### Añadido

- `sync`, que publica el grafo de cada proyecto listado cuya rama se ha movido, o de todos con
  `--full`.
- `remove`, que saca un proyecto de su almacén y borra su grafo.
- `init --ci github|gitlab|gitea`, que escribe en el almacén una tarea programada de `sync`.
- `--within <folder>` en `callers`, `calls` y `path`.

<a id="changed-020"></a>
### Cambiado

- La actualización en segundo plano espera una hora tras un fallo o un grafo que falta, y después
  un día.

<a id="fixed-020"></a>
### Corregido

- Los nombres de fichero escritos como nombres largos de GNU ya no se cortan a 100 caracteres.
- Ya no se sobrescribe una configuración de almacén que no se había leído antes.
- Un grafo construido en este equipo ya no se vuelve a descargar cuando el publicado es el mismo.
- Una nota dañada de una construcción medida ya no detiene `measure`.
- `status` informa de un `config.yml` dañado como un almacén que no puede leer, en lugar de fallar.

<a id="010"></a>
## 0.1.0 - 2026-12-27

La primera versión.

- Almacenes, `init` y `add`; `build`, `publish` y `pull` con el motor graphify.
- `callers`, `calls` y `path`, que unen el grafo con una búsqueda de texto en el proyecto.
- `status`, `doctor`, `setup`, `uninstall` y `measure`.
- `-C <folder>` en todos los comandos, y `pull --under <folder>`.
- Un plugin de Claude Code con un hook de inicio de sesión y una skill.
- JSON Schemas de `sharedgraph.yml` y `meta.json`.
- Los proyectos y almacenes se tratan como no fiables.
