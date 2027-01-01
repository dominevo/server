---
id: D1350
title: An addon declares the settings its app draws; a person's own values are a fourth scope, stored with the users and written only by the hub
status: accepted
date: 2027-01-01
supersedes:
amends: D894, D986
applies-to:
  - packages/types/src/addon/scoped-settings.ts
  - packages/types/src/addon/person-settings.ts
  - packages/types/src/capabilities/addon-settings.cap.ts
  - packages/types/src/schemas/user-preferences.ts
  - packages/system/src/builtins/local-auth/user-preferences-store.ts
  - server/backend/src/core/addon/app-settings.ts
  - server/backend/src/api/core/preferences.router.ts
  - scripts/check-scoped-settings-declared.ts
---

## Context

An addon that ships an app (`app-source`) needs a settings page inside that app, and two kinds of
value end up on it: the home's (one value for everybody, an administrator's to change) and each
person's own (how they like playback, say). The home values already have a home: the scoped
settings of D986, declared by a capability and stored in the addon's rows. A person's own values
had none that fits. The account preferences of D894 are private to a person, removed with the
person and synced to every device of theirs, but they are an opaque record no schema describes: no
defaults, no validation, and the addon that owns the setting cannot say what it is. An addon table
keyed by a user id has a schema, and nothing else: no removal with the person, no conflict
detection, no sync, and one more copy of the user list to keep true (D224).

Alternatives considered: a new per-addon store for people's values (a second owner of rows keyed
by a user id; D986 point 2 already says a value keyed by another entity's id lives in the store
that owns that id); letting the app write its namespace through `preferences.put` (no schema ever
sees the value, so a field that disappears or an option that is renamed leaves stored values
nobody can interpret); letting the addon read and write the people's rows itself (an addon then
holds every person's choices, and an administrator who controls the addon reads them).

## Decision

1. **A fourth scope, `person`.** A capability declares the shape and the defaults with
   `personSettingsSchema(cap)`, next to the three home scopes. The addon holds no value of it:
   its own store is neither read nor written for the scope, and the home value methods
   (`getScopedSettings`, `updateScopedSettings`, `readScopedValues`) refuse `person` by name.
2. **The values live with the users.** One row per person and addon in the `user-preferences`
   kind, namespace `addon.<addonId>`, holding only what the person chose. The namespace family is
   reserved: the hub writes it after checking every key and value against the addon's schema
   (type, bounds, options), `preferences.put` and `preferences.delete` refuse it, and it does not
   count against the namespace limit. `preferences.get` and `changedSince` serve it to its owner
   like any row, so a second device learns of a save from the poll it already makes. The row goes
   with the person (`wipeUser`, the boot orphan sweep) and is in the settings backup with the rest
   of the kind. An addon that is uninstalled leaves the rows.
3. **The person is the caller.** `addonSettings.getAppSettings` and `updatePersonSettings` take no
   user id: the hub states the caller from the session. A credential that is not a person who
   signed in (a share link, a token, a device credential) has no settings of its own. No method
   serves one person's values to another, an administrator included; an administrator sees that
   the schema exists, in `listScopedSettings`.
4. **A section says which app draws it.** `ConfigSection.app` names an app the SAME addon
   declares. `getAppSettings(appId)` asks only the addons that declare the app and returns the
   sections that name it: the caller's person parts, and the cluster parts for an administrator
   only. A section without `app` is drawn in the admin only. Node and fleet-default sections are
   never in an app.
5. **A session reads a home scope as an administrator.** `getScopedSettings`,
   `readScopedValues`, `listScopedSettings` and `listSettingsIndex` are `admin`. An addon reading
   through `ctx.api` holds no session and is not concerned.
6. **Defaults, reset, conflict.** An absent key reads as the schema default. A reset removes the
   key; a value equal to the default stays a choice. A save that sends the revision it was based
   on answers `conflict`, with the form as the hub holds it, when another device saved first. The
   row is kept when it becomes empty, so its revision never starts again under a device that
   still holds an older one. A stored key the schema no longer declares, or a value its field no
   longer accepts, reads as the default and goes with the next save.

## Consequences

- One row holds every person capability of an addon, so the keys of an addon's person schemas are
  disjoint from each other and from its home scopes, and the revision is the row's: a save of one
  capability makes a concurrent save of another answer `conflict`.
- A person schema holds plain values: no `password` field, and only the field types the hub can
  check (`PERSON_FIELD_TYPES`).
- There is no home default for a person's field: the schema default is the only one.
- An addon cannot read a person's value. An addon that must act on one needs an addon-only read
  that refuses every session and every addon but the owner; it does not exist yet.
- The settings search of the admin does not index person schemas: nothing in the admin draws them.
- A hub that does not know `getAppSettings` answers it as any unknown path (`NOT_FOUND`), so an
  app shipped ahead of the hub shows its settings as unavailable until the hub is updated.

## Enforcement

- `scripts/check-scoped-settings-declared.ts`: a person key that another scope of the addon
  declares, a `password` field in a person schema, a section `app` that is not an app of the same
  package.
- `scripts/__tests__/check-scoped-settings-declared.spec.ts` lists every section of the
  repository that an app draws: a new one is a reviewed line.
- `server/backend/src/__tests__/cap-routers/app-settings.router.spec.ts`, on the real verifier,
  the live cap router, real addons and the real store: isolation between people and from an
  administrator, the refused credentials, the administrators-only home parts and home reads, the
  refused keys and values, conflict, reset.
- `packages/system/src/builtins/local-auth/__tests__/user-preferences-addon-family.spec.ts` and
  `server/backend/src/api/core/__tests__/preferences-router.spec.ts`: the reserved family.
- `scripts/method-tier-baseline.json` pins the `admin` tier of the four home reads.
