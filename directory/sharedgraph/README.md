# Sharedgraph

A skill that lets your coding agent query the shared code graph of your project: who calls a
function, what it calls, how one function reaches another and who a change affects.

It needs the `sharedgraph` command on your computer. See
[Installation](https://docs.harrechea.dev/sharedgraph/getting-started/installation/)
and the [documentation](https://docs.harrechea.dev/sharedgraph/).

The skill only runs queries. They read a graph kept in a Git repository of yours, with the Git
access you already have, and keep a copy of it under your home folder. They send no code
anywhere and change nothing in your project. The plugin has no hooks, servers or scripts, and it
does not install anything.
