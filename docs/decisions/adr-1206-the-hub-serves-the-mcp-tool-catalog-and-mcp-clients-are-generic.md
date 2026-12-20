---
id: D1206
title: The hub serves the MCP tool catalog, and MCP clients are generic
status: accepted
date: 2026-12-20
supersedes:
applies-to:
  - packages/types/src/capabilities/capability-definition.ts
  - packages/types/src/schemas/api-catalog.ts
  - server/backend/src/api/core/mcp-tools.router.ts
  - packages/develop/src/mcp/catalog.ts
  - packages/cli/src/mcp/catalog-tools.ts
  - scripts/check-mcp-hub-tools-from-catalog.ts
---

## Context

Every MCP tool that reads or changes a hub was written by hand in each client
(the public CLI, the developer MCP, a private ops MCP): its own name, input
schema and output formatting, over a hub method that already existed. A new hub
method needed a second and third edit in clients that live in other packages and
repositories, and the copies drifted (a tool kept an input the method had
dropped). The hub already knows every method's input schema and who may call it
(the `apiCatalog` router), but that router is admin-only and does not say which
methods are meant as tools.

## Decision

A cap method that is a tool declares `mcp: { tool, effect, toolset }` beside the
method in its `*.cap.ts` (behavioural metadata lives only in the cap, D4).
Codegen writes `METHOD_MCP_TOOLS`. The hub serves `mcp.listTools` (a core router,
not a new addon or cap): the tools the CALLER may use, filtered by the same
`callableBy` gate that guards the method itself, each with its JSON input schema.
A client lists tools from the catalog, calls the backing method and formats the
result generically; a write goes through the one dry run plus one-shot
`confirm_token` of the generic dispatcher (D836). A tool that is local to the
client's machine stays hand-written, and says so.

Two optional fields keep behaviour a hand-written tool used to carry, generic and
server-side. `mcp.preview: { method }` names a QUERY of the same cap: a write
tool's dry run calls it with the same input and shows the answer (`current`) beside
the input; a throw or a `null` answer (the device is not there) refuses the dry run,
so no token is minted. `mcp.omit: [field]` names input fields the tool does not
expose: the catalog's schema drops them and the client refuses a call that carries
one (the rename omits `stampUserNamed`, the system's own block-name write). Input
validation stays on the method (`setName.name` is trimmed and non-empty), so every
caller gets it. A "same name, nothing to do" refusal is dropped: it does not fall
out of a generic preview, and the old from-to line is replaced by `current`.

There is no compatibility path: against a hub that serves no catalog the public
CLI offers only its local tools and states why in one line. The reason is distinct
per cause: `no-catalog` (404), `unauthorized` (401/403: sign in again),
`unreachable` (network or 5xx), `no-session`.

## Consequences

A hub-backed tool is one `mcp:` line next to its method; a client needs no
release to gain it. A tool's output is the method's output: a tool that computes
(joins several methods, scans media) first needs a server-side method that does
the computing. The generic dry run shows the method and input, not a bespoke
from/to preview.

## Enforcement

`scripts/check-mcp-hub-tools-from-catalog.ts` refuses a hand-written client tool
whose name is a catalog tool. `generate-method-mcp-tools` refuses a duplicate
name, a non snake_case name, an effect that disagrees with the procedure kind, a
secret-bearing method (the predicate the client also applies), a `preview` that is
not a query of the same cap, and an `omit` naming no input field. The api_call
policy still names the tools that own a method (`CURATED_OWNERS`); deriving it from
`mcp:` is a later phase.
`mcp-tools-router.spec.ts` pins the per-caller filter.
