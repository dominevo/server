---
id: D1132
title: A feature is declared next to the methods it covers, and each method names one feature
status: accepted
date: 2026-12-04
supersedes:
applies-to:
  - packages/types/src/auth/features.ts
  - packages/types/src/auth/user-access.ts
  - packages/types/src/capabilities/capability-definition.ts
  - packages/system/src/auth/effective-features.ts
  - packages/system/src/auth/scope-access.ts
  - packages/system/src/builtins/local-auth/feature-policy.ts
  - packages/system/src/migrations/hub/2026-12-05-feature-grants.ts
  - scripts/check-method-roles.ts
  - scripts/generate-method-access-map.ts
---

## Context

D1130 made the smallest grant a whole addon: one `app` item gave a person every user function of
that addon. That is too coarse. An operator who wants a viewer to assign faces but not to retrain
the model cannot say so, and D921's five fine viewer features could not be kept either, because a
feature was a second vocabulary beside the addon that owns the function. Adding one meant a
catalog entry, a label per method and a guard mapping, in a list that lived apart from the methods
it covered, so a new addon's feature needed an edit in a list that the addon did not own.

The operator asked for any function to sit behind a permission, as finely as an addon chooses,
with a default per role and an admin who can grant or revoke explicitly (planning#857, planning#921).

## Decision

**A feature is declared in the `*.cap.ts` that owns the methods it covers**, in the cap's
`features:` list (`{ id, app, label, description, defaultRoles }`), and a cap method names it with
`role: { feature: '<id>' }`, on the method or as the cap's default `role`. Codegen collects every
declaration into `FEATURE_CATALOG`; the cap, not a UI file, is the one place that says what a
feature covers. A feature id is declared once, cluster-wide.

**Every app has a root permission `app:<appId>`**, derived from the app id. A feature of an app is
effective only while its app root is. The app root's default comes from the addon's existing
`app-source` declaration; there is no second field for it.

**Two fixed roles hold a feature by default**: `admin` (every catalog id, nothing revocable) and
`viewer` (every non-admin person). `defaultRoles` on a declaration says which holds it when no
override does.

**The effective set is resolved in one pure function** (`resolveEffectiveFeatures`), with the
precedence user override, then role override, then the feature's `defaultRoles`, then the app-root
gate. An unknown feature id in an override is kept and does nothing.

**Overrides are two layers**: a role override changes a feature's default for every viewer (hub
settings, `setRoleOverrides`); a user override grants or revokes one feature for one person (an
item of that person's grants row).

**The methods keep the fixed labels** `public`, `baseline`, `device` and `admin`. Every other
non-admin method must name a feature. A `device`-scoped feature method is still checked against the
person's device grants: the feature gates the method, the device grant gates the device.

**`device.remote` is the first default-on feature of the device**, held by admin and viewer and
revocable per user; `remote.getConfig` and `remote.setConfig` stay admin, and the device-scoped
`remote.getLayout` gives the viewer the button layout (D1201: `mediaPlayerCommands.describe` gives the
roles that resolve, in place of the removed `remote.listCommands`).

**Migration**: `hub/2026-12-05-feature-grants` rewrites the D1130 `app` items once. The
`pipeline-analytics` grant becomes the four analytics features; `media-library` becomes
`media.library` plus the `app:media` root; any other addon's grant is dropped and named in the
migration note with its owner id.

## Alternatives rejected

- **Keep the addon as the smallest grant (D1130).** Too coarse; it cannot separate faces from
  retraining in the same addon.
- **One catalog file that lists each feature and the methods it covers.** Two places say which
  methods a feature covers, and a new addon's feature needs an edit outside its own package.
  Rejected: the declaration sits next to the methods, and the catalog is generated from it.
- **A permission screen that is edited when an addon adds a feature.** The admin screen renders the
  generated catalog and gains a feature with no UI change.
- **Hiding a button as the only protection.** The hub enforces every feature on every call; the
  viewer and the admin UI only hide.
- **Custom roles now.** Deferred. A later custom role is a named bundle of user overrides, which
  this model already expresses.
- **Feature items for device access.** Rejected: device and all-devices grants stay per user (D1130).
- **A second field for an app root's default.** Rejected: `app-source` stays the one declaration.

## Consequences

- A new addon adds its features by declaring them in its `*.cap.ts` and naming them on its methods.
  Nothing else is edited, and the admin Permissions tree shows them after codegen.
- A method that is not `public`, `admin`, `device` or `baseline` must name a feature. A method with
  none is a refusal in the guard, not a silent admin-only method.
- The viewer gates per feature id from `auth.me`; the UI never decides what is protected.
- A feature id that changes meaning is a new id. The stored overrides name ids, so an old id left
  in an override is inert, never reassigned.
- Codegen must run after a `*.cap.ts` change (`npm run codegen`), or the catalog and the method
  table drift from the declarations.

## Enforcement

- `scripts/check-method-roles.ts` refuses a method label outside `public | admin | device | baseline
  | feature`, a `feature` role whose id no cap declares, and a non-admin method with no feature.
- `scripts/generate-method-access-map.ts` writes `METHOD_ACCESS_MAP` and `FEATURE_CATALOG`; the
  generated files carry a DO-NOT-EDIT banner and `docs:check` fails on drift.
- The resolver and the migration have specs in `packages/types/src/auth/__tests__/features.spec.ts`
  and `packages/system/src/migrations/hub/__tests__/`.
