# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2026-12-28

### Added

- `sync`, which publishes the graph of every listed project whose branch moved, or of every one
  with `--full`.
- `remove`, which takes a project off its store and deletes its graph.
- `init --ci github|gitlab|gitea`, which writes a scheduled `sync` job in the store.
- `--within <folder>` for `callers`, `calls` and `path`.

### Changed

- The background refresh waits an hour after a failure or a missing graph, and then a day.

### Fixed

- File names written as GNU long names are no longer cut at 100 characters.
- A store configuration that was not read first is no longer written over.
- A graph built on this computer is no longer fetched again when the published one is the same.
- A damaged note of a measured build no longer stops `measure`.
- `status` reports a damaged `config.yml` as a store it cannot read instead of failing.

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
