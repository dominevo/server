---
id: D1148
title: A node path in a settings form is one field type, browsed through a source the host provides
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/types/src/interfaces/config-ui.ts
  - packages/ui-library/src/headless/path-browser-model.ts
  - packages/ui-library/src/composites/path-browser-view.tsx
  - packages/ui-library/src/composites/config-node-path-field.tsx
  - packages/ui-library/src/contexts/node-path-source.tsx
  - packages/addon-admin-ui/src/components/storage/node-path-source.ts
  - packages/addon-media-library/src/settings.ts
---

## Context

A folder on a node was entered three ways: a free `text` field, a `textarea`
holding one path per line, and the storage form's own `PathBrowser`, which lived
in admin-ui and could not be reached from a schema. The media library asked the
operator to type five folder paths by hand; a typo scanned nothing and said
nothing. Every addon wanting a folder picker would have copied the storage
widget.

## Decision

A folder (or a list of folders) on a node is the `node-path` field type in
`ConfigUISchema`. It names the node (`hub`, a fixed node id, or another field's
value), whether it is a single path or a `list`, and how a list is stored:
`listStorage: 'lines'` keeps the legacy newline-joined string, `'array'` stores a
string array. The control is `ConfigNodePathFieldControl` in the ui-library; the
browsing view is `PathBrowserView`, driven by a `PathSource`
(`roots`, `browse`, optional `createDir`). The host supplies the source through
`NodePathSourceProvider`; admin-ui provides one backed by the filesystem browse
capability, for administrators only. With no source the field degrades to plain
text entry (a textarea for a list), keeping the stored text byte for byte. The
field edits the form draft only; Save and Discard own the write.

## Consequences

- An addon declares a folder setting by type, not by hand-built UI, and the
  stored shape of an existing setting does not change (the Zod schema stays).
- `list` and `listStorage` are the field's names because `multiple` and
  `storage` already belong to `ConfigFieldBase` (the array widget and the
  keychain flag).
- The storage form's `PathBrowser` is deleted; it renders `PathBrowserView`
  with the same source, so its roots-at-`/`, allowed-root fallback and
  no-commit-on-open behaviour are one code path.
- A non-admin session sees the text fallback, never a browse call.

## Rejected alternatives

- Reuse `multiple` / `storage` on the new field: they collide with
  `ConfigFieldBase` and would turn a folder list into the array widget.
- A custom field renderer registered by the host: the schema would not say what
  the field is, and a page loaded through module federation would not see it.
- Keep the view in admin-ui: an addon page (a federated remote) can only import
  the ui-library.

## Enforcement

`packages/types/src/__tests__/config-ui-node-path.spec.ts`,
`packages/ui-library/src/composites/__tests__/config-form-node-path.test.tsx`
(a draw or open never calls `onChange`; a path with a space survives the lines
codec), `packages/addon-media-library/src/__tests__/settings-node-path.spec.ts`
(stored values resolve to the same sources), and the save-discard guard.
