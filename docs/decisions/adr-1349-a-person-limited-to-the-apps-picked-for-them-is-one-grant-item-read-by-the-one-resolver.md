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
  item reaches no device. Baseline methods are outside this item: it neither adds nor removes one.
- The addon whose planes ask the Media right ships with the server closure.
- A person who holds the item keeps it through a save: `setUserAccess` refuses an access that leaves it out unless
  the input carries `limitRemoved`, and the admin role model sends that only when the operator picks Administrator.
- A stored grants row with an item the reader cannot read gives the person nothing until their access is saved
  again, and a write that does not replace the access leaves the stored row as it is. The retired `app` item, which
  only ever granted, is the one kind that is dropped alone.

## Enforcement

`packages/types/src/auth/__tests__/features.spec.ts` (the resolver), the person matrix in
`server/backend/src/api/trpc/__tests__/person-grants.spec.ts` (the hub refuses, with the feature named), and
`packages/addon-admin-ui/src/components/users/__tests__/user-role-model.spec.ts` (a Save keeps the item),
`packages/system/src/auth/__tests__/user-limit-kept.spec.ts` (a save without the item is refused) and
`packages/system/src/auth/__tests__/user-stale-grants.spec.ts` (an unreadable item).
