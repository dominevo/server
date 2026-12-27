---
name: dominevo-icon
description: Design an icon for a Dominevo app or addon — you draw the SVG, the tools give the rules and pieces (`icon_kit`), check it (`check_icon`), show it next to the existing app icons (`preview_icons`) and put it in the addon (`install_icon`). Covers the look of the app icon family, light and dark, reading at 40 px, and when an addon of an outside brand keeps its own mark. Use for "make an icon", "my app has a plain glyph", "an icon like the other apps", "change the icon of my addon".
---

# App and addon icons (repository overlay)

The canonical PUBLIC text of this skill is `packages/develop/skills/dominevo-icon.md` (shipped with `@dominevo/develop`; `dominevo develop skill dominevo-icon`). **Read it first** — it holds the procedure, the family's rules and the done-gate, and this file does not repeat it. Below is only what is true of THIS repository. `scripts/check-skill-pack-sync.ts` keeps the two from drifting.

## Repo notes

- The pieces, palette and rules live in `packages/develop/src/icons/kit.ts` and nowhere else. Existing icon files keep their own copy; do not rewrite them for that.
- `packages/develop/icons/` holds copies of the app icons for authors without a checkout. When you change or add an app icon, copy the file there and, for a new one, add it to `FAMILY_ICONS` (`packages/develop/src/icons/family.ts`) and to `SOURCES` in `scripts/check-family-icon-copies.ts`, the guard that compares the bytes.
- A system builtin serves assets only from `packages/system/assets/<addonId>/` (D1203): pass `asset: assets/<addonId>/app-icon.svg`.
- The Cameras icon is built with the viewer; change it there.
- `npx tsx scripts/check-addon-icons-shipped.ts` checks that a declared addon icon exists and ships.
