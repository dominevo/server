---
id: D1318
title: Admin UI v2 is a document of its own beside v1, built on the free HeroUI only, and not published before its pilot is accepted
status: accepted
date: 2026-12-29
applies-to:
  - packages/addon-admin-ui/src/index.css
  - packages/ui-library/src/tailwind/dominevo-theme.css
---

## Context

Admin UI v2 is drawn from zero on a component library of others, HeroUI v3, while
v1 stays in use for as long as v2 lacks something v1 has (planning#1719). Two
things about that library decide how the two can live together.

- It names its Tailwind tokens as v1 does (`--color-background`, `--color-border`,
  `--color-success`), with other meanings and values, and it adds global class
  names such as `.button`. In one stylesheet the last one loaded repaints the
  other: adding v2 as a source of v1's stylesheet, or loading it as a remote page
  of v1, changes pages nobody touched.
- It has a free part under the Apache 2.0 licence, and paid components under
  another. This repository is public, so the paid ones cannot be in it.

There is a third question, when others get v2. A package on npm is a promise to
whoever installs it: a changelog, versions, and names that stay. The first pages
are a trial, and may be thrown away.

## Decision

1. **v2 is a separate document.** It is a single-page app with its own entry, its
   own stylesheet and its own address. It is never an `@source` of
   `packages/addon-admin-ui/src/index.css`, never a Module Federation remote of
   v1, and v1's library is not loaded into it. Where v2 has no page yet it shows
   v1's in a frame, through the chromeless route `/app/<pageId>`.
2. **Only the free HeroUI v3 packages are used.** What the free set lacks, an
   application frame for one, is built here from its primitives. The paid
   components are not used, copied or drawn after.
3. **The two v2 packages, `@dominevo/design-system` (the library) and
   `@dominevo/addon-admin-next` (the app), are not published until the pilot is
   accepted.**
   The pilot is the frame, Home and Devices. "Not published" is all that it means:
   their code is public in this repository from its first commit, and until then
   they have `"private": true` in `package.json`, are not on npm and are installed
   on no hub but a development one, by hand.

## Consequences

- v1 looks the same whatever v2 does: that follows from the build, not from care.
  v1's users download nothing of v2.
- There are two libraries for a long time. A change to v1 can add something v2
  lacks, which is what the design inventory is for (`docs/ui/design-inventory.md`).
- Moving between v1 and v2 is a page load. State passes through the address or the
  hub, never through memory.
- An addon page stays a page of v1, seen in a frame. How an addon page is built for
  v2 is a contract with addon authors and needs its own record.
- The names hold no version, so nothing is renamed on the day v1 retires.
- While they are not published, the packages need no changelog line. On the day
  they are, everything asked of a published package is asked of them.

Rejected: one document with v2's tokens renamed (the library reads its own names,
so every update would have to be patched); v2 inside `@dominevo/ui-library` behind
a switch (every addon page would carry both looks); publishing from the start with
a preview tag (people would build on names and parts that the pilot may drop).

## Enforcement

Review only, today: the packages do not exist yet. They come with the check of
which HeroUI packages may be imported. `private` in `package.json` already keeps a
package out of the publish run.
