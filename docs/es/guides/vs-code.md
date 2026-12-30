---
title: Visual Studio Code
description: Mira en Visual Studio Code quién llama a una función y a qué afecta un cambio, con el grafo de tu repositorio.
---

La extensión [`sharedgraph-vscode`](https://github.com/hector-ae21/sharedgraph-vscode) muestra quién
llama a una función y a qué afecta un cambio sin salir del editor. Ejecuta el comando
`sharedgraph` de tu equipo. Un **grafo** es un mapa de quién llama a quién en tu repositorio: el
comando lo crea una vez y la extensión lo lee. Esta página corresponde a la versión 1.2.0 de la
extensión.

![Clic derecho sobre una función, elegir Sharedgraph: Quién llama a esta función y abrir un resultado](../../_assets/screenshots/vs-code-who-calls.gif)

<a id="what-you-need"></a>
## Qué necesitas

| Qué | Para qué | Cómo comprobarlo |
| --- | --- | --- |
| VS Code 1.105 o posterior | Ejecuta la extensión | `code --version` |
| El comando `sharedgraph`, 1.0.0 o posterior | Responde a todas las preguntas | `sharedgraph --version` |
| Git 2.38 o posterior | El comando lee con él tu proyecto | `git --version` |
| Node.js 24 o posterior, solo si instalas con npm | Ejecuta el paquete de npm. Las [otras formas de instalarlo](../getting-started/installation.md) traen el suyo | `node --version` |
| Un repositorio Git con un commit y un remoto `origin` | Sharedgraph identifica el proyecto por ese remoto | `git remote get-url origin` |
| Un grafo de ese repositorio | Es a lo que se pregunta | `sharedgraph status` |
| El motor graphify 0.9.134 o una versión 0.9 posterior, **solo para construir** | Crea el grafo a partir del código | `graphify --version` |

Leer un grafo que comparte tu equipo de trabajo no necesita motor: solo acceso de Git al almacén,
el repositorio que guarda los grafos.

<a id="install-it"></a>
## Instálala

Desde el
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=hector-ae21.sharedgraph-vscode):
busca `Sharedgraph` en la vista de extensiones, o ejecuta este comando:

```console
code --install-extension hector-ae21.sharedgraph-vscode
```

Los editores que usan Open VSX la encuentran en
[open-vsx.org](https://open-vsx.org/extension/hector-ae21/sharedgraph-vscode).

También puedes descargar el fichero `.vsix` de las
[releases de la extensión](https://github.com/hector-ae21/sharedgraph-vscode/releases). Después
ejecuta `Extensions: Install from VSIX...` en la paleta de comandos, o este comando con el nombre
del fichero que hayas descargado:

```console
code --install-extension sharedgraph-vscode-1.2.0.vsix
```

<a id="start-in-five-steps"></a>
## Empieza en cinco pasos

Ejecuta **Sharedgraph: Primeros pasos** desde la paleta de comandos para seguir estos pasos dentro
de VS Code. Las vistas de la extensión también dicen qué falta y ofrecen el botón para resolverlo.
Un botón que necesita un terminal escribe en él el comando y no lo ejecuta: tú pulsas Intro.

![La página de primeros pasos y el botón para construir el grafo, que escribe sharedgraph build en un terminal](../../_assets/screenshots/vs-code-get-started.gif)

1. **Instala la extensión.** Busca `Sharedgraph` en la vista de extensiones, o ejecuta:

    ```console
    code --install-extension hector-ae21.sharedgraph-vscode
    ```

    Aparecen la página de primeros pasos y un elemento `Sharedgraph` en la barra de estado.

2. **Instala el comando.**

    ```console
    npm install --global sharedgraph
    sharedgraph --version
    ```

    La segunda línea muestra la versión. Si VS Code estaba abierto, reinícialo para que vea el
    nuevo `PATH`.

3. **Abre tu repositorio** en VS Code, o una carpeta que contenga varios y después un fichero
   del que quieras consultar. Necesita al menos un commit y un remoto `origin`.

4. **Consigue su grafo.** Si tu equipo de trabajo ya comparte uno:

    ```console
    sharedgraph pull
    ```

    Verás `Fetched the graph of <commit>`. Para construirlo en tu equipo, instala el motor una
    vez, con `uv` o con `pipx`, y construye:

    ```console
    uv tool install graphifyy==0.9.134
    pipx install graphifyy==0.9.134
    sharedgraph build
    ```

    Ejecuta solo una de las dos primeras líneas. Verás
    `Built the graph of <commit>: 15 nodes, 33 edges` con las cifras de tu proyecto. Es normal un
    aviso de que no se ha encontrado un almacén si tu equipo de trabajo no tiene ninguno. La barra
    de estado dice entonces `Sharedgraph: al día`; si no, ejecuta
    **Sharedgraph: Actualizar el estado del grafo**.

5. **Pregunta.** Pon el cursor en el nombre de una función, haz clic derecho y elige
    **Sharedgraph: Quién llama a esta función**. La vista **Sharedgraph** del panel muestra quién
    la llama y al seleccionar un resultado se abre su línea.

<a id="what-each-command-does"></a>
## Qué hace cada comando

Todos los comandos empiezan por `Sharedgraph:`, en el menú contextual del editor y en la paleta de
comandos.

<a id="who-calls-this-function"></a>
### ¿Quién llama a esta función?

**Sharedgraph: Quién llama a esta función** muestra los lugares que la llaman, como en la primera
imagen.

<a id="what-does-it-call"></a>
### ¿A qué llama?

**Sharedgraph: A qué llama esta función** muestra las funciones a las que llama, en la misma vista.

<a id="what-could-i-break-by-changing-it"></a>
### ¿Qué puedo romper si la cambio?

**Sharedgraph: A qué afecta un cambio aquí** muestra quién la llama, por distancia, con los de los
tests marcados.

![Quién llama a una función a cualquier distancia, terminando en el de un test](../../_assets/screenshots/vs-code-impact.gif)

Las tres listas se agrupan por fichero. Al seleccionar un resultado se abren su fichero y su línea.
Cuando varias definiciones comparten el nombre, eliges una.

<a id="how-did-we-get-here"></a>
### ¿Cómo se llega hasta aquí?

**Sharedgraph: Mostrar la cadena de llamadas** rellena la vista
**Sharedgraph: Cadena de llamadas** del explorador. Expande una función para pedir el paso
siguiente, alterna entre quién la llama y a qué llama con el botón de la vista y selecciona una
línea para abrir su fichero. Una función que ya aparece más arriba en la misma cadena se marca como
ciclo y no se expande.

![La vista de la cadena de llamadas desplegada paso a paso desde una función hasta el inicio del programa](../../_assets/screenshots/vs-code-call-chain.gif)

<a id="what-surrounds-this-function"></a>
### ¿Qué rodea a esta función?

**Sharedgraph: Dibujar quién la llama y a qué llama**, también en el menú contextual de la vista de
la cadena de llamadas, lo dibuja hasta dos llamadas en cada sentido. Una columna tiene como máximo
doce funciones y el paso siguiente se pide como máximo para ocho de ellas; el texto sobre el dibujo
dice qué quedó fuera.

![Un dibujo de quién llama y a qué se llama, y un clic en una función que abre su definición](../../_assets/screenshots/vs-code-graph.gif)

<a id="how-does-one-function-reach-another"></a>
### ¿Cómo llega una función a otra?

**Sharedgraph: Buscar el camino entre dos funciones** pide dos funciones, escritas como `nombre`,
`Clase.nombre` o `nombre@fichero`, y dibuja el camino más corto de la primera a la segunda.

![El camino de main a otra función a través de otras tres](../../_assets/screenshots/vs-code-path.gif)

En los dos dibujos, al seleccionar una función, con el ratón o con Tab e Intro, se abre su
definición. Las mismas funciones aparecen como texto debajo del dibujo. La página usa los colores
de tu tema y no carga nada.

<a id="is-the-graph-current"></a>
### ¿Está el grafo al día?

Lo dice la barra de estado. **Sharedgraph: Mostrar el estado del grafo**, o un clic en el elemento,
muestra el detalle y los botones que correspondan. **Sharedgraph: Actualizar el estado del grafo**
vuelve a leerlo. Cuando el repositorio no es la propia carpeta abierta, el elemento termina con su
nombre, como `Sharedgraph: al día (octoform)`.

<a id="how-to-read-the-results"></a>
## Cómo leer los resultados

- **Tests.** Una llamada desde un test se marca como `prueba` en
  **A qué afecta un cambio aquí**. Las otras listas dejan fuera los tests, como el comando.
- **Llamadas sin asignar.** Una llamada que el comando no puede asignar a una sola definición
  aparece como `llamada sin resolver a <nombre>`, o se cuenta en una nota en la cadena y en los
  dibujos. Nunca se sigue. Búscala en los ficheros.
- **Por detrás.** Un grafo describe un commit. El mensaje sobre una lista dice cuántos commits ha
  avanzado `HEAD` desde él. Las funciones escritas después no están.
- **No está en el grafo.** El nombre puede ser posterior al grafo; búscalo en los ficheros.

<a id="keep-the-graph-up-to-date"></a>
## Mantén el grafo al día

Tras nuevos commits, ejecuta `sharedgraph pull` para descargar un grafo publicado más reciente, o
`sharedgraph build` para construirlo. Para compartir el que construyes, ejecuta
`sharedgraph publish`, o deja que lo haga una tarea programada: consulta
[Mantén los grafos al día](keep-graphs-up-to-date.md).

La barra de estado vuelve a leer el estado cuando cambian la rama o el commit de `HEAD` (mediante
la extensión Git integrada), cuando pasas a un fichero de otro repositorio,
cuando termina un comando en un terminal que abrió la extensión y cuando lo pides. Mientras falta
algo, también lo lee al volver a la ventana. No se consulta periódicamente. Cuando el grafo está
por detrás de `HEAD`, un aviso lo dice una vez por cada commit.

<a id="caller-counts"></a>
## Número de llamadas

Con `sharedgraph.codeLens` activado, encima de cada función aparece cuántas funciones la llaman.
Las llamadas desde tests no se cuentan, como en **Quién llama a esta función**.

- No hay número cuando podría ser de otra definición: coinciden varias definiciones, alguna
  llamada con ese nombre no se pudo asignar, la respuesta es parcial o la definición no está en el
  grafo. La línea dice entonces **Quién llama**.
- Solo se pregunta por las líneas a la vista, de dos en dos, y las respuestas se conservan hasta
  que cambia el commit, el grafo o un fichero guardado.
- Cada número es una consulta a `sharedgraph`, que la cuenta en `sharedgraph stats`. En una
  medición, una consulta tardó alrededor de medio segundo en un grafo de 2.300 nodos y un segundo
  en uno de 15.000. Por eso el ajuste está desactivado por defecto.

<a id="settings"></a>
## Ajustes

| Ajuste | Por defecto | Significado |
| --- | --- | --- |
| `sharedgraph.path` | vacío | Ruta absoluta del comando. Vacío lo busca en `PATH`. Un espacio de trabajo no puede fijarlo |
| `sharedgraph.deep` | `false` | Sigue las llamadas más allá de un paso en Quién llama a esta función y A qué llama esta función |
| `sharedgraph.codeLens` | `false` | Muestra encima de cada función cuántas funciones la llaman |
| `sharedgraph.notifyBehind` | `true` | Avisa una vez por cada commit de `HEAD` de que el grafo está por detrás |

<a id="if-something-does-not-work"></a>
## Si algo no funciona

| Qué ves | Solución |
| --- | --- |
| `Sharedgraph: configurar`, o que no se ha encontrado el comando | Instala el comando (paso 2) y reinicia VS Code, o fija `sharedgraph.path` |
| `Sharedgraph: configurar` con el comando instalado | Abre un fichero del repositorio que quieras consultar. Necesita un commit y un remoto `origin` |
| `Sharedgraph: comando antiguo` | Ejecuta `npm install --global sharedgraph`, o actualízalo como lo instalaste |
| `Sharedgraph: sin grafo` | `sharedgraph pull`, o `sharedgraph build` |
| `sharedgraph build` dice que no encuentra el motor | Instala graphify (paso 4), o fija `engines.graphify` en [`config.yml`](../reference/configuration.md#config-yml) |
| `Sharedgraph: 3 commits por detrás` | Descarga o construye de nuevo |
| `Sharedgraph: error` | Haz clic en el elemento para leer el motivo. `sharedgraph doctor` comprueba toda la instalación |
| Sin resultados, o un nombre que no está en el grafo | Mira el estado del grafo. La función puede ser posterior al grafo, o sus llamadas estar sin asignar |
| No hay ninguna entrada de Sharedgraph en el menú contextual | Aparece en ficheros del disco. La extensión está desactivada en espacios de trabajo no confiables y virtuales. En una ventana remota, instálala en el lado remoto |

<a id="limits"></a>
## Límites

- Las respuestas son las del comando: una llamada que no puede asignar a una sola definición no se
  sigue en la cadena de llamadas, el grafo ni el camino, y solo se cuenta.
- Una lista muestra como máximo 200 resultados y dice cuántos quedaron fuera.
- El número de llamadas se muestra para las funciones y métodos que indica el soporte del lenguaje
  del editor, hasta 200 por fichero. Los constructores no tienen.
- Una función escrita como función flecha o como expresión de función asignada a una variable no
  tiene número de llamadas en TypeScript. Usa **Quién llama a esta función** o **Mostrar la cadena
  de llamadas** sobre su nombre.
- Los resultados solo abren ficheros dentro de las carpetas del espacio de trabajo.
- Se consulta el repositorio Git que contiene el fichero activo, buscado hasta la carpeta del
  espacio de trabajo. Sin fichero activo, el último. Los terminales se abren en él.
- La extensión está desactivada en espacios de trabajo no confiables y virtuales.

<a id="languages"></a>
## Idiomas

La extensión está en inglés y en español. Los mensajes que escribe el propio comando `sharedgraph`
se muestran tal como el comando los escribe.

<a id="privacy"></a>
## Privacidad

La extensión no tiene telemetría y no envía nada por la red por sí misma. Por sí misma ejecuta el
comando local `sharedgraph` solo con comandos de solo lectura (`--version`, `status`, `callers`,
`calls`, `impact` y `path`). Ese comando puede contactar con el almacén Git de tu proyecto para
leer o descargar un grafo, igual que cuando lo ejecutas en una terminal, y lleva en tu equipo la
cuenta de las consultas. Los botones que instalan, descargan o construyen abren un terminal con el
comando escrito, y la extensión nunca lo ejecuta. Lo único que guarda la extensión son los últimos
commits de los que te ha avisado que el grafo iba por detrás.
