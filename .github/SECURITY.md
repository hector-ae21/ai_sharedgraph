# Security Policy

## Supported versions

The latest `0.x` version gets fixes, from the branch `v0.x`. A security fix is always a patch
version. Each living major version has its own `vMAJOR.x` branch, and a missing branch means
that the major is no longer supported.

## Reporting a vulnerability

**Do not open a public issue for a security vulnerability.**

Use GitHub's private vulnerability reporting: open the **Security** tab of this repository and
select **Report a vulnerability**. Only the maintainer can see it.

Give the version of Sharedgraph, your operating system, the steps to reproduce it and the
impact you expect. This is a one-person project, so please allow reasonable time for a fix
before you publish it.

## What counts

These are the promises that matter most. A way to break one is a vulnerability:

- Nothing is written inside a project: no files, hooks or Git configuration.
- The content of a project is sent to a model only when its `model` setting allows it. The
  default, `none`, keeps the analysis on your computer.
- There is no telemetry.
- Credentials in a remote URL are never saved or printed.
- A graph fetched from a store cannot write outside its own folder, and its text cannot change
  what the terminal shows.

Git, the engine that builds the graphs, and who can write to your store are out of scope.
