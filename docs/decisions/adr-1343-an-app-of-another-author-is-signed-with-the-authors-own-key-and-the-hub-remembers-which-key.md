---
id: D1343
title: An app of another author is signed with the author's own key, and the hub remembers which key
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/types/src/app-builds/app-build-signing.ts
  - packages/types/src/app-builds/app-build-signature-state.ts
  - packages/types/src/app-builds/app-key-handover.ts
  - packages/types/src/app-builds/app-author-key.ts
  - packages/system/src/builtins/apps-aggregator/author-key-memory.ts
  - packages/system/src/builtins/apps-aggregator/package-author-keys.ts
---

## Context

A shell runs app bundles a hub serves. Every app is to be signed, the ones of
other authors included. A signature has to say which package it is for, and a
signature of another author has to be checkable with a key that is not compiled
into the shell.

Alternatives that were looked at and not taken:

- **One key of this project signs every app.** An author outside the project
  would need this project to sign each release, or would hold a key that speaks
  for every package.
- **The phone remembers an author's key itself.** Each phone would decide on its
  own at its own first sight, a new phone would trust whatever is installed that
  day, and an administrator could not see or settle a changed key in one place.
- **The hub accepts whatever key the installed package names.** A package that
  only names a key proves nothing, and a replaced package would bring its own key
  with it.
- **Two signed formats side by side.** Two texts for one build are two things to
  verify and one more way to be wrong.

## Decision

The signed text is format 2 and names the package (`appBuildSigningText`); it is
the only format. A package of this project is signed with a key of this
project, which a shell holds itself together with the list of those package
names. Any other package is signed with its author's own Ed25519 key, and the
hub remembers one accepted key per package. A key enters that memory only from a
build whose signature verifies under it: the first one seen for the package, or
one reached from the accepted key by an unbroken walk of signed handovers (at
most 16). The builds of a package are judged together: a handover carried by a
beta build moves the accepted key only when no other listed build is signed with
it, and one carried by a stable build only when no other stable build is. Any
other proven key waits, one per package (stable builds first, then a fixed
order), and only an administrator accepts it, by its fingerprint. Removing a
package forgets nothing; only an administrator makes the hub forget a key. Each of these steps is an audit row. The hub gives the
accepted key with the app (`author` in `apps.listApps`), and the state of a
build is one shared decision (`appBuildSignatureState`).

The hub reports the state of each build.

## Consequences

- An author's signature says that an update comes from whoever made the version
  the accepted key on that hub. It does not say that the app is safe. For these
  packages the accepted key is the one the hub gives: the hub is what is trusted.
- A name on a shell's own list is never held against a key the hub gives.
- The hub never holds a private key.
- A memory or an audit that cannot be read is not an empty one: no app carries an
  `author`, each says `authorUnavailable`, and nothing is written.
- With no accepted key known, a signed build of another author reads `unknown`.
- An author who loses a key without a handover needs an administrator on every
  hub that has the package.
- The vector file holds texts, fingerprints and states, and no key and no
  signature: each side tests signatures with keys made inside its own test run.

## Enforcement

`app-build-signing.spec.ts` (the shared vectors, and real signatures with keys
of the run), `app-author-key.spec.ts` (the handover walk and the decision) and
`author-key-memory.spec.ts` (what enters the memory, what waits, a failed read,
a failed write). Who may accept or forget a key: `auth: 'admin'` on
`acceptAuthorKey` and `forgetAuthorKey` in `apps.cap.ts`, and the provider's own
check of the caller in `apps-aggregator.addon.ts`.
