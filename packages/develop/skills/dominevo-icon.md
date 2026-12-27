---
name: dominevo-icon
description: Design an icon for a Dominevo app or addon — you draw the SVG, the tools give the rules and pieces (`icon_kit`), check it (`check_icon`), show it next to the existing app icons (`preview_icons`) and put it in the addon (`install_icon`). Covers the look of the app icon family, light and dark, reading at 40 px, and when an addon of an outside brand keeps its own mark. Use for "make an icon", "my app has a plain glyph", "an icon like the other apps", "change the icon of my addon".
---

# An icon for an app or an addon

You draw the SVG yourself. The tools hold the rules, the shared pieces and the
checks; no image provider and no key is involved. The person chooses: never
install an icon they have not seen on a sheet.

## 1. Which look

| The icon is for | Look | Rules |
| --- | --- | --- |
| A Dominevo app in the shell, or an addon of ours with an app | `family` (default) | everything below |
| An addon for an outside brand (a camera maker, a cloud service) | `brand` | the brand's own mark and colours, never redrawn in the family; safety, contrast and line width are still checked |

A brand's mark belongs to the brand: take it from its own press material, under
its terms, and do not combine it with the orange body or the ring.

## 2. The procedure

1. **Ask what the app is about**, in one sentence, and what people do in it. The
   object to draw comes from the answer.
2. **Read the kit**: `icon_kit`. Look at one or two existing icons
   (`examples: ["media", "admin"]`).
3. **Draw three different ideas**, not one idea three times. Put each body into
   the `skeleton` where `{{BODY}}` is, and set the label to the app's name in English.
4. **Check** each one with `check_icon` until there are no errors, and read the
   warnings: each names something you decide.
5. **Show them** with `preview_icons`, all three on one sheet. Look at the sheet
   yourself first (section 4). Then let the person choose.
6. **Refine** the chosen one, and preview it again.
7. **Install**: `install_icon` with `dryRun: true`, then for real.

From a terminal, the same four:

```bash
dominevo develop icon-kit media admin
dominevo develop check-icon idea-1.svg
dominevo develop preview-icons idea-1.svg idea-2.svg idea-3.svg --out ./icon-ideas
dominevo develop install-icon idea-2.svg --addon ./addon-my-app --target app --dry-run
```

## 3. The family

What the existing icons share, and what they do not:

- **Frame**: 64 x 64. Nothing touches the edge.
- **Body**: one object, filled with the orange gradient. When it is several parts
  (the tiles of Dashboards), they share ONE gradient across all of them:
  `icon_kit` with `severalParts: true`, not a gradient that restarts in every part.
  A part that is only a line (a stem, a handle) needs it too: with the fitted
  gradient a straight line is not drawn at all.
- **Ring**: a tilted stone ring crosses the lower third of the body. Draw it in
  this order: `ringBack`, the body, `ringFront`, `ringDot`. The front half is what
  makes the ring go around. Move it with `ring.cy` so it does not cross the detail
  that explains the icon.
- **Exceptions that exist**: Chat, Calendar and Intercom have no ring, because the
  body alone already reads as the thing. Notifications has a badge where the
  dot would be, Net tools has two square nodes. `check_icon` therefore warns
  about a missing ring and does not refuse it. A new icon takes the ring unless
  there is such a reason.
- **Details**: light (`paper`), two or three at most, plus the soft `highlight`
  near the top left of the body.
- **Dark theme**: stone parts carry the class `o` (stroke) or `of` (fill), and the
  style block lightens them. An icon with no stone needs no style block.
- **Ink** is for a hole in the body and the outline of the dot. Alone it is lost
  on a dark background.

## 4. Look at the sheet

The checks do not see whether an icon is good. On the sheet, ask:

- At 40 px, would someone who has never seen it say what it is?
- Does it sit with its neighbours: same weight, same size, same ring height?
- Is it different enough from every one of them?
- Does any part vanish on the light or on the dark half?
- Does the ring cut through the detail that carries the meaning?

`faint-on-light` / `faint-on-dark` means too little of the drawing is left at
40 px: make the body larger, or give it more filled area.

**The PNG needs `sharp`**, an optional dependency. When `renderer.status` is
`not-available`, the HTML sheet (`htmlFile`) holds the same drawing: open it in a
browser. `renderer.install` says how to add it, and it depends on how the tool runs:
`npx` needs a second package (`npx -y -p dominevo -p sharp@^0.35.2 dominevo …`), a
global CLI needs `sharp` installed globally too, a checkout needs `npm install`.
Installing `sharp` in the addon's own folder changes nothing.

## 5. What an SVG may contain

Any SVG given to the tools is treated as untrusted. Shapes, groups, gradients and
clip paths are allowed, with plain values. Refused, never cleaned up: scripts and
event handlers, links and outside references, pictures, text and `<title>` (use
`aria-label`), masks, `style=` attributes, comments, XML prolog, doctype and
entities. At most 16 KB, 200 elements, 8 levels. The installed file is printed
again from what was read, so its spacing can differ from yours.

## 6. Install

| `target` | Writes | And sets |
| --- | --- | --- |
| `app` | `assets/app-icon.svg` | `icon: { kind: 'image', asset }` in the one app declaration under `src/`, when that icon is a plain literal |
| `addon` | `assets/icon.svg` | `icon` of the entry in `dominevo.addons[]` (`addonId` when there are several) |

**Read `connected` in the answer.** `false` means the file was saved but the app does
not use it yet: no declaration was found, or several, or an icon that is computed.
The first of `nextSteps` is the line to write; write it yourself.

Both add `assets` to the package's `files` when it is missing: npm would leave the
icon out otherwise. An existing icon, file or setting, stays unless `overwrite` is
given; ask the person first. Nothing is written outside the addon's directory, and
a symbolic link on the way is refused. If a write fails, what was already written is
put back.

Then build and deploy the addon (`dominevo-addon`) and look at the icon in the app
list, light and dark.

## Done-gate

```
ICON DONE — <app or addon>, look <family | brand>
ideas:      <the three ideas; the one the person chose>
check:      <check_icon: 0 errors; each warning and why it stays>
sheet:      <path; what you saw at 40 px, light and dark>
installed:  <files written; connected: true, or the line you wrote by hand>
seen:       <the app list in both themes | not deployed>
```
