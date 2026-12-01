---
id: D1112
title: A cap's vocabulary keeps English on the cap; other languages are catalog data under generated keys
status: accepted
date: 2026-11-30
supersedes:
amends: D1050
applies-to:
  - packages/types/src/capabilities/capability-definition.ts
  - packages/types/src/device/cap-vocabulary/**
  - scripts/generate-cap-vocabulary.ts
  - scripts/lib/cap-vocabulary-check.ts
---

## Context

D1050 moved every cap's operator wording onto the cap and wrote it bilingually
in place, `t(en, it)`, so that neither language could be forgotten in a diff.
That holds for two languages and fails for a third: 1,095 phrases across 223
capability files would each gain an argument, a wording fix in any language
would be a framework release, and a translator would have to edit TypeScript.
D1111 makes a language a data change; the vocabulary was the largest body of
text that could not follow.

Keeping `t(en, it)` and adding further languages in a catalog was considered
and refused: Italian would then live in a different place from every other
translation, with two guards for one property.

## Decision

A capability declares its vocabulary where D1050 put it, in English only. The
generator gives every phrase a key from its path under the cap; an array element
is named by its identity (the first of `id`, `key`, `field`, `value`, `category`),
never by its position, and a duplicate or an unnamed element holding text is
refused. It writes the English into the `caps` namespace
catalog. Every other language, Italian included, is a JSON file of that
namespace. The generated map carries the key beside the English text, so a
consumer that has no catalog still shows a sentence.

A translation records the hash of the English text it was written against.
When the English on the cap changes, the translation is stale and the guard
says so. No reader serves it: the hub registry and the Node loader, and the
browser loader of the admin UI, all filter through `freshTranslations`, so a
stale or unsourced translation reads as the phrase's English.

What D1050 decided about where a method's actions, an event's trigger and the
cap's `vocabulary` block are declared, and that the map is generated, still
holds.

## Consequences

- A phrase's key changes when the thing it describes is renamed or moved. The
  generator must carry a rename forward, or the translation is lost and the
  phrase falls back to English.
- Italian is no longer visible in a cap's diff. The parity guard is the only
  thing that keeps it complete, so it has to be strict for Italian.
- The migration was one mechanical pass over the cap files plus the generator.
  The Italian was moved by a tool, never retyped, and it was proven before the
  tool was removed: 1277 leaves and 986 distinct Italian texts before and after,
  no key, English or Italian text changed, and the rendered text identical in
  1956 resolver combinations. The other bilingual dictionaries (state words,
  device nouns, event kinds, the remote palette, the hero texts) moved the same
  way, and both bilingual-pair baselines are empty.

## Enforcement

`scripts/check-catalogs.ts` holds `caps` and `vocab` (owner `packages/types`) at
key, placeholder and source-hash parity, strict for Italian: a missing, stale or
orphan translation is refused. The registry also drops a stale entry at load.
`scripts/check-no-inline-l10n.ts` and `scripts/check-locale-registry.ts` run with
empty baselines, so a `t(en, it)` or `heroText(en, it)` call, an `{ en, it }`
literal or an `(en, it)` signature anywhere in product source is refused. The
locale-registry guard also refuses a value table `{ en: …, it: … }`, whatever its
values are; the only files allowed to spell one are listed, with their reason, in
`WIRE_SHAPE_FILES` (the `nameI18n` wire and the tools that read the English and
Italian catalog files), plus two bundles recorded there as known debt.
`scripts/check-cap-vocabulary.ts` checks that every phrase has a key and English
text, and the placeholders against the English.
