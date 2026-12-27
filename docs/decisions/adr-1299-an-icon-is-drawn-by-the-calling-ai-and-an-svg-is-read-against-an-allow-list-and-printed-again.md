---
id: D1299
title: An icon is drawn by the calling AI, and an SVG is read against an allow-list and printed again
status: accepted
date: 2026-12-27
supersedes:
covers:
  - packages/develop/src/icons/**
applies-to:
  - packages/develop/src/icons/**
  - packages/mcp-develop/src/icons.ts
  - packages/cli/src/commands/develop-icons.ts
---

## Context

Every app icon was drawn by hand, each file with its own copy of the gradient,
the ring and the light/dark style. An addon author outside the repository had
neither the pieces nor a way to see a new icon beside the existing ones, so a new
app shipped with a plain glyph. The developer MCP is public and runs on the
author's machine; the SVG it receives comes from a model or from a download, and
ends up in an addon that a hub serves.

Alternatives considered:

- **An image provider behind the tool.** It needs a key and an account, returns
  pixels, and does not keep a family. The client calling the MCP is already an AI
  that writes SVG.
- **Cleaning an unsafe SVG.** A cleaner has to know every way markup can act, and
  a difference between its parser and the browser's is a hole.
- **A renderer as a regular dependency.** `sharp` with its native library unpacks to about 18 MB
  per platform. A WebAssembly renderer is 2.5 MB with no native part, but is a new
  dependency of the workspace for one developer tool.

## Decision

The calling AI draws; the tools supply the rules, the pieces, the check and the
sheet. An SVG is parsed by a small strict reader that accepts only listed
elements, attributes and values, within bounds on size, count and depth, and
refuses everything else by name. Only what was parsed is ever drawn or written:
the tools print the tree again and never pass on the bytes they were given.

The renderer is `sharp` as an OPTIONAL peer of `@dominevo/develop`. It is already
in the lockfile, and a normal install of the `dominevo` CLI has it through
`@dominevo/server`. Without it `preview_icons` answers `not-available`, says how to
add it for the way the tool is running (npx, a global install, a project, a
checkout), and still writes a self-contained HTML sheet.

The family's look is for Dominevo's own apps. An addon of an outside brand uses
`look: brand`: the safety rules hold, the family's rules do not.

## Consequences

- A valid SVG that uses something unlisted (`<title>`, a mask, a `style=`
  attribute, an XML prolog) is refused and has to be simplified by its author.
- The installed file is not byte-identical to the one handed in.
- The family rules follow the icons that exist: three have no ring, so a missing
  ring is a warning. A change of the family is a change of `kit.ts` and `check.ts`.
- `packages/develop/icons/` holds copies of the app icons; they are copied again
  when an app icon changes.

## Enforcement

`packages/develop/src/icons/__tests__/`: `parse.spec.ts` (every refusal and
bound), `install.spec.ts` (paths, symbolic links, no silent replacement),
`icon-family.spec.ts` (every existing icon passes the rules).

`scripts/check-family-icon-copies.ts` keeps the shipped copies equal to the apps'
own files. It is in `scripts/ci/run-barrel-guards.sh`, which the `guards` job of
`ci.yml`, `verify:stage` and `verify:push` call: a spec would not do, because an app
icon does not make `develop` an affected project. The viewer pin workflow pushes to
main without these guards, so a Cameras icon that changes with a pin is caught at
the next ship, not at the pin.
