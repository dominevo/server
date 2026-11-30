---
id: D1110
title: One locale registry, one catalog per package, the hub serves bundles; a language is data
status: accepted
date: 2026-11-30
supersedes:
amends: D863
applies-to:
  - packages/types/src/i18n/locales.ts
  - scripts/check-locale-registry.ts
  - scripts/i18n/lib/**
  - scripts/i18n/baselines/**
---

## Context

The two clients are translated behind strict guards, and D863 decided how the
hub translates what it composes. What grew around that was nine mechanisms side
by side. The census of 2026-11-29 found the set of languages declared 34 times
(`'en' | 'it'`, `['en', 'it']`, `z.enum(['en', 'it'])`, `{ en; it }` shapes in
the types package, the admin UI, the notification centre, the viewer and three
guard scripts), three placeholder dialects, addon packages carrying two or
three unrelated catalogs, and a namespace rule stated two ways (D863 says "the
package's short name", the registry's header says "its addon id"; a third-party
`@acme/dominevo-foo` got a namespace by accident). A third language was a
34-file change plus a framework release, and a list that was missed kept
answering in two languages with no error. The parity spec D863 names as its
enforcement lives in `scripts/i18n/__tests__/`, a directory the script test lane
does not collect, so nothing ran it on a push.

Four shapes were considered and refused as the general answer:

- **Everything on the client** (each client ships every catalog, the hub serves
  keys). The viewer ships on its own release chain and cannot hold a
  third-party addon's catalog; a key missing on the client is a blank.
- **Everything on the hub** (clients hold no catalog). The viewer must render
  before and without a hub; a hub older than the app has no text for a new
  screen; first paint waits for the network.
- **Build-time compilation** (messages extracted, per-locale bundles, keys
  erased). Addons install from npm at runtime, so their catalogs are unknown
  when the framework is built, and a language could not be added without
  rebuilding the admin. Kept as an optimisation inside a client.
- **One central catalog repository** owning every string. An addon's text would
  version apart from its code and third parties could not ship. Kept in one
  narrow form: language packs hold translations only, never the English source.

## Decision

Translation is a hybrid, and each surface binds its text at one stated moment.

- **One locale registry.** `packages/types/src/i18n/locales.ts` is the only
  place the languages are listed (`SUPPORTED_LOCALES`, `LocaleSchema`,
  `Locale`, `DEFAULT_LOCALE`, display name and direction). Every other
  declaration is an import. A locale is *shipped* when it is in the registry
  and *installed* when a language pack provides it; the hub validates against
  the union of the two at runtime.
- **One catalog per package**, beside the code that owns the text:
  `i18n/<lang>.json` at the package root, flat `key -> text`, listed in the
  package's `files`. An addon's schema texts, errors, runtime strings,
  manifest texts and page texts all live in that one catalog. Clients keep
  their own chrome catalogs and bind them at build time.
- **A namespace is declared, not inferred.** The manifest may set
  `dominevo.i18n.namespace`; the default for a first-party package is the name
  without `@dominevo/` and `addon-`, for a third-party package
  `<scope>.<name>`. The registry refuses a second package claiming a namespace
  that is held. `server`, `caps`, `vocab`, `ui`, `notifications` and `viewer`
  are reserved.
- **Hub dialect.** `{name}` placeholders; a value is a string or a plural map
  (`{ "one": …, "other": … }`) selected with `Intl.PluralRules`. Numbers, dates
  and units are formatted by the caller and passed as parameters. Full ICU
  message syntax is not adopted.
- **Fallback** is requested language, then its base language, then the English
  text beside the key. Never one translation standing in for another.
- **The hub serves bundles** through a read-only `translations` capability
  (locales, a namespace bundle with its content hash, coverage), provided by
  the owner of the catalog registry. Addon pages load their texts through it
  with the bundled English as the floor.
- **A language is data.** A language pack is an npm package that declares
  `dominevo.languagePack: { locale, covers }` and ships JSON only. It is loaded
  below a package's own file for the same language, and no code in it runs.
  Community translations are contributed to one public repository of JSON and
  published as packs; coverage is reported on a generated page, not edited in
  the admin UI.
- What D863 decided still holds: the hub translates what the hub composes, and
  the English text always travels beside the key.

Logs, metric names, event categories, wire words, the CLI, code comments,
commit messages and the documentation stay English. Desktop dialogs are
translated from the operating system's locale.

## Consequences

- A text that is not in a catalog cannot be translated by a pack: the inline
  `{ en, it }` dictionaries and the remaining schema, manifest and error
  literals have to move, package by package. Each of those debts is pinned in
  `scripts/i18n/baselines/` and may only shrink.
- Shared namespaces (`server`, `caps`, `vocab`, `ui`) are public API: a key is
  added, never repurposed; removal goes through an alias for one minor version
  and a changelog line.
- Version skew is safe both ways: an old addon on a new hub shows the English
  beside the key, a new addon on an old hub has its `*Key` ignored.
- Italian stays first-party and is guarded at full parity. A community locale
  is guarded for validity (placeholders, plural categories), not completeness.
- An addon whose catalog changed must be redeployed for the hub to serve it.

## Enforcement

`scripts/check-locale-registry.ts` refuses a language set spelled outside the
registry; the remaining `{ en; it }` shapes are pinned per file and the pin
only shrinks. It runs in the Checks workflow and before a commit that names a
language code. The catalog rules (parity, references, namespaces, `files`) and
the debts named above get their own guards under `scripts/`, each with a
baseline in `scripts/i18n/baselines/`. The capability, the pack loader and the
namespace declaration are not built yet: until they are, those parts of this
record are enforced by nothing.
