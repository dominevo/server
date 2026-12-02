---
id: D1122
title: Trickplay tiles are pre-rendered only for immutable library files, and camera footage keeps no server-built scrub packs
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/interfaces/addon-data-plane.ts
  - packages/types/src/ffmpeg/invocation.ts
---

## Context

The scrub bar of a film needs thumbnails under 150 ms. Building them at request time
is too slow. The server-built scrub packs were removed for camera footage (D31, D41,
see `adr-0031.md` and `adr-0041.md`), because recorded footage is still being written
and a pre-built pack goes stale or wrong as the file grows. That rule is correct for
camera footage. It does not describe a library file, which never changes after it is
written.

## Decision

A library file gets pre-rendered trickplay tiles: one 320 px tile sheet every 10 s,
with a WebVTT thumbnail index. They are generated once per file, keyed by path, size
and mtime, and served by the `trick` data plane of the library addon. Generation runs
as a low-priority job in the transcode addon, with hardware decode, on first play or
in a nightly pass, and each item's generation is logged with its tag. Camera footage
stays out of this path. Its scrub keeps the rule set by D31 and D41.

## Consequences

- Tiles cost scratch disk per library file. The cache disk is sized for them.
- If a file changes (size or mtime), its tiles are invalid and are regenerated, never served.
- The rule is not a reversal of D31 or D41. It applies only to immutable VOD.

## Enforcement

Review only. The key (path, size, mtime) is part of the data model, so a stale tile
cannot be served silently, but nothing checks that the rule stays off camera footage.
