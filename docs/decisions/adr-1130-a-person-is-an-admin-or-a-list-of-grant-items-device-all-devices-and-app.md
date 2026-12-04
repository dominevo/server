---
id: D1130
title: A person is an admin or a list of grant items — device, all-devices and app
status: accepted
date: 2026-12-04
supersedes: D921
applies-to:
  - packages/types/src/auth/user-access.ts
  - packages/types/src/schemas/device-selector.ts
  - packages/system/src/auth/scope-access.ts
  - packages/system/src/auth/authorize.ts
  - packages/system/src/migrations/hub/2026-12-04-person-access-grants.ts
  - server/backend/src/api/trpc/principal-visibility.ts
  - scripts/check-method-roles.ts
---

## Context

D921 gave a person one viewer row: devices `allow` minus `block`, plus a catalog of named
features. Two things stopped it from holding:
- a feature was a second vocabulary beside the addon that owns the function. Adding one meant a
  catalog entry, a label per method and a guard mapping, and the catalog could not say "everything
  the media library offers a person" without listing it;
- a blacklist over a whitelist is not what an operator means by "this person sees these cameras".
  A device added later was admitted to anyone with `allow: '*'` and a block list, silently.

The operator decided (planning#857): a person has a list of grant items, and the old rows are
converted once at boot, with no compatibility reader afterwards.

## Decision

**A person is `{ kind: 'admin' }` or `{ kind: 'grants', items }`**, stored as ONE scope row
`{ type: 'grants', items }` (an admin has none). A set holding it is decided by it alone. Items:
- `device`: the device, all its functions and its children (the ancestor walk; unknown parentage
  fails closed);
- `all-devices`: every device, including one added later;
- `app` (`addonId`): every user function of that addon: its cap methods labelled `app`, its
  `authenticated` user routes, its `protected` custom actions and its addon page. Never the
  addon's admin settings.

**A method has one of five labels**, resolved by `resolveMethodRole` and written by codegen to
`METHOD_ACCESS_MAP[path]`: `public`, `admin`, `device` (a read or actuation of one device),
`baseline` (a system method every person's app needs) and `app` (names the owning addon, which must
resolve to an installed addon). A protected method of a system cap is `admin` until someone labels
it `baseline` or `app`.

**Tokens and account links keep their capability rows**, cut to the subject's live grant on every
use (D895); a grants row is compared whole.

**The migration is one-shot** (`hub/2026-12-04-person-access-grants`): `allow '*'` with nothing
blocked becomes `all-devices`; the model has no deny, so a block is itemised: every root (or
listed device) whose subtree holds no blocked device, and for one that does, its clean child
subtrees instead (never a node that would cover a blocked child). The result is a fixed snapshot
(a later device is not covered) and the note names each device that lost direct coverage. A block or
list with an unreadable or empty device mirror FAILS the migration (retried next boot). Minted-token
rows (`credential-tokens`, `oauth-sessions`) holding a viewer row are converted the same way; a JWT
claim cannot be, so it is dropped with a warn naming the subject. Each
feature becomes the `app` item of its owning addon (faces, plates, retrain, scenes ->
`pipeline-analytics`; media -> `media-library`); an admin keeps `isAdmin` and loses every row; a
non-admin with no viewer row gets an empty list. The ledger note names every user before and after.

## Consequences

- The four analytics features collapse into one app item: a person who had only `scenes` now also
  reaches faces, plates and training data. Granting finer needs method labels per app, later.
- A device added after the migration reaches only users holding `all-devices`; "everything but X"
  is a snapshot of the fleet at migration time.
- A token minted with a viewer row before this change no longer parses as a grant and is refused
  until reissued.
- The admin-ui Users modal is minimally adapted (device mode all/only plus app checkboxes); the
  redesign is separate work.

## Enforcement

`scripts/check-method-roles.ts` (every method labelled, every `app` role resolves to an addon),
`check-method-tiers`, `person-grants.spec.ts` (the matrix), and
`person-access-migration.spec.ts` (each mapping branch, idempotency, a marker field survives).
