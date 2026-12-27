# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-27

### Added

- Stores: a Git repository that lists projects in `sharedgraph.yml` and keeps one graph for
  each, created with `init` and filled with `add`.
- `build`, `publish` and `pull`, with the graphify engine. A graph can be queried as soon as it
  is built.
- `callers`, `calls` and `path`, which join the graph with a text search of the project.
- `status`, `doctor`, `setup`, `uninstall` and `measure`.
- `-C <folder>` for every command, and `pull --under <folder>` for all the projects below a
  folder.
- A Claude Code plugin with a session start hook and a skill.
- JSON Schemas for `sharedgraph.yml` and `meta.json`.
- Projects and stores are treated as untrusted: their content runs no program and cannot pass
  for output of the tool.
