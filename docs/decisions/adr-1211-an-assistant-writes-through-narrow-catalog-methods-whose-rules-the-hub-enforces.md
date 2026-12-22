---
id: D1211
title: An assistant writes through narrow catalog methods whose rules the hub enforces
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/types/src/capabilities/device-manager.cap.ts
  - packages/types/src/capabilities/integrations.cap.ts
  - packages/system/src/builtins/device-manager/adoption-picked.ts
  - packages/system/src/builtins/device-manager/area-placement.ts
  - packages/system/src/builtins/device-manager/device-linked-picks.ts
  - server/backend/src/core/addon/export-instances.ts
  - packages/develop/src/mcp/api-call-policy.ts
---

## Context

An operator asked an assistant to export devices and found it could neither adopt a
device, create an exporter, place a device in a room nor link a device to a camera. The
tool catalog (D1206) lets a cap method be a tool, but the generic writes behind those jobs
were unsafe to expose as they are: `adoptionAdopt` takes an unbounded array,
`integrationInstances.createInstance` takes free `values` (a password included),
`updateArea` and `setDeviceArea` take raw ids, and the camera's linked devices had no write
method at all (the camera page writes through an extension slot). The first attempt to hide
fields with the tool's `omit` does nothing for security: `omit` is enforced by the client
only.

## Decision

An assistant's write is a NEW narrow method on the capability that owns the thing, declared
as a catalog tool with a preview method. The method's own rules are enforced on the hub (the confirmation is not: its token lives in the MCP process, `mutation-gate.ts`):

- adoption by explicit ids only, at most 20 per call, unknown ids refuse, adopted ids are
  reported; a failed candidate read is an error; a cut candidate list is named as cut; the
  assistant's refresh (`adoptionRefreshCandidates`) refuses while auto-adopt is armed, because
  the admin UI's refresh (`adoptionRefresh`, no tool) would adopt with no preview;
- an exporter is created only for an export integration, and a value for a secret field, or
  a form that requires one, is refused with a pointer to the admin UI (a secret is recognised
  only by the form's field type, never by a name);
- a device or room is placed by name over the current area model (a zone is a root area, a
  room a child), an unknown name is refused with the closest names, creating needs an
  explicit input; the legacy room, site-zone and location writes carry no tool;
- camera links add or remove explicit ids through the same gate the camera page uses
  (D356: a container is refused and its children listed, nothing is linked by location).

Every write tool's description says to show the preview and wait for the user's yes. The
generic methods stay without a tool, and `api_call` names the right tool when it refuses
them. Removing devices, releasing adoptions, deleting instances or areas and unlinking
accounts are not offered.

## Consequences

A new assistant ability is a new narrow method plus a preview, never an `omit` on a wide
one. The narrow method delegates to the existing store or path, so there is no second copy
of the data. A tool that is not a good fit for the model (a bulk "adopt everything") is not
offered even though the generic method exists.

## Enforcement

Specs disarm each gate (secret refusal, required-secret refusal, export-only filter, unknown
ids, id cap, explicit create, container refusal). `mcp-write-tools-describe-the-wait.spec.ts`
fails a write tool whose description lacks the wait sentence; `check-mcp-hub-tools-from-catalog`
keeps clients generic; `api-call-gate.spec.ts` keeps the generic writes refused.
