---
id: D1349
title: A person limited to the apps picked for them is one grant item, read by the one resolver
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/types/src/auth/features.ts
  - packages/types/src/auth/user-access.ts
---

## Context

What a person holds is resolved per feature: their own override, then the viewer role's override, then the feature's
`defaultRoles` (D1130, D1132). That suits a grown-up: an app installed later is theirs without anybody editing them. It
does not suit an account that must reach a fixed set of apps, a child's for example: each other app has to be revoked
by hand, and the next app installed is on for them until somebody notices.

Two other shapes were considered. A second role beside `viewer`, with its own override table, gives every such person
the same set and needs a second policy to store, migrate and show. A stored "profile" that is expanded into revokes
when it is saved is correct only on the day it is saved: the catalog it was expanded against is not the one of next
month.

## Decision

The limit is one more grant item on the person, `{ kind: 'only-granted-features' }`, and `resolveEffectiveFeatures` is
the only code that reads it. With it, a catalog entry is held only when the person's own items grant it by name: the
role override and `defaultRoles` are not consulted. The root gate is unchanged, so a function is held only with its
app. Devices are not touched by the item: they follow the `device` and `all-devices` items as before.

## Consequences

- A person without the item resolves exactly as before; an administrator has no items and cannot carry it.
- Nothing is expanded at save time, so an app or a function that joins the catalog later is off for the person until
  it is granted.
- The item travels in the grants row, so every reader of a person's access gets it with the items it already reads: a
  session, a token minted by the person, an addon asking whether somebody may still use its app.
- Methods labelled `baseline`, `device` and `public` are not features and stay as they are: a person with no device
  item reaches no device, and the baseline is what every signed-in person needs to use the shell at all.
- An addon bundles the resolver it was built with. One built before this item reads such a person by the old rule
  until it is deployed again, so the addon whose planes judge the Media right is deployed with the server closure.
- A writer that rebuilds a person's items must keep the ones it does not edit; the admin role model does.

## Enforcement

`packages/types/src/auth/__tests__/features.spec.ts` (the resolver), the person matrix in
`server/backend/src/api/trpc/__tests__/person-grants.spec.ts` (the hub refuses, with the feature named), and
`packages/addon-admin-ui/src/components/users/__tests__/user-role-model.spec.ts` (a Save keeps the item).
