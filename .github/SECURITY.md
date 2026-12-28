# Security Policy

## Supported versions

The latest `1.x` version gets fixes, from the branch `v1.x`. A security fix is always a patch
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
- Reading a project uses no network and runs no program its repository configures.
- The content of a project is sent to a model only when its `model` setting allows it. The
  default, `none`, keeps the analysis on your computer.
- There is no telemetry.
- Credentials in a remote URL are never saved or printed.
- A graph that holds a private key or a token of a known format is not published, and no message
  holds the value of a secret.
- Under the signature policy `require`, no published graph is used without a signature of a key
  that the user trusts, verified when the graph was fetched.
- A graph fetched from a store cannot write outside its own folder, and its text cannot change
  what the terminal shows.

Malicious content in a store is in scope: a graph or a store file that runs a program, writes
outside its folder, exhausts the computer or passes text of its own for output of Sharedgraph is
a vulnerability. So is a project folder that makes Sharedgraph run a program of its own.

Vulnerabilities in Git and in the engine that builds the graphs are out of scope, as is deciding
who can write to your store.

## Known limits of scheduled jobs

The engines and the installers are not given the tokens or the signing key of a job. A process of
the same user can still read the environment of the job's shell or the key file; only separate
build and publish jobs would prevent that. graphify is pinned to a version, but its dependencies
are not locked by hash.
