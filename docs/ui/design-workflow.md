---
title: Design workflow (Figma, tokens, snapshots)
last-verified: 2026-12-29
covers:
  - scripts/ui/lib/figma-tokens.ts
  - scripts/ui/gen-figma-tokens.ts
  - scripts/ui/shots-issue.ts
  - scripts/ui/lib/shots-issue.ts
  - scripts/design/**
  - scripts/check-design-catalogue.ts
  - tools/figma-plugin/**
  - docs/design/figma-tokens.json
---

# Design workflow

A UI change is planned in Figma, and each plan lives as an issue in
`dominevo/design`, on the design board (project 2). The server repo supplies three tools:
a token export, a Figma plugin that imports it, and a command that puts
design snapshots on the issue. Nothing here assumes one person's machine:
every path and file is set per user (next section).

**`dominevo/design` is read from outside**, by people who see none of our other
private repositories. Nothing about security, homes, people or addresses goes
there, and no picture of a real hub: the pictures are of made-up data. The
`dominevo-designer` skill has the whole rule.

## First-time setup on your machine

```bash
npm run design:setup     # asks; every prompt also has a flag
npm run design:doctor    # re-checks, writes nothing
```

`design:setup` writes `~/.dominevo/design.json` (outside the repo, never
committed, paths and URLs only):

| Key | Flag | Meaning |
| --- | --- | --- |
| `designDir` | `--design-dir` | your clone of `dominevo/design` |
| `figmaFileUrl` | `--figma-file` | the team library file |
| `defaultViewports` | `--viewport` (repeat) | `WxH`, default `1440x900` and `390x844` |

Every design command takes the same flags and they win over the file; with
neither, the command stops and names `npm run design:setup`. No credential is
ever stored. Setup and doctor only CHECK each one and print the command to run
when it is missing:

| Credential | How you get it | Check |
| --- | --- | --- |
| GitHub | your own `gh auth login`, with access to `dominevo/design` | `gh auth status`, `gh repo view` |
| Design clone | `git clone https://github.com/dominevo/design.git <dir>` | the directory is a git clone |
| Figma | the Figma MCP's own sign-in inside your Claude Code (below) | `claude mcp list` shows a Figma server |

## Board stages and what goes up

| Stage | What goes on the issue |
| --- | --- |
| Analysis | baseline snapshots of the screens as they are: `--label baseline` |
| Proposal | Figma frame links and exported PNGs of the proposal |
| Awaiting operator | nothing new; the operator reads the Proposal |
| Approved | the frames the build follows are marked approved in Figma, and the drawing is filed in the design catalogue |
| In build | the implementer reads the approved frames through the Figma MCP |
| Shipped | final snapshots of the built screens: `--label final`; the drawing leaves the catalogue, the entry of what was built takes its place |

## The design catalogue

One static site with every widget Dominevo draws, on every system (dashboard,
iPhone, Watch, Android, expanded notification), with its variants, in dark and
light. The code draws every picture with invented data, so the catalogue shows
what the app does today; what is approved and not built yet stands beside it,
labelled, with its issue and date.

```bash
npm run design:catalogue -- --out <dir>              # draws everything, then writes the site
npm run design:catalogue -- --out <dir> --native <dir> --dashboard <dir>   # reuses pictures
npm run design:catalogue -- --update-manifest        # after a change to the dashboard widgets
npx tsx scripts/check-design-catalogue.ts [--native <dir>]
```

| Flag | Default |
| --- | --- |
| `--viewer <dir>` | `viewer/`: its render tests (`WidgetRenderTests`, on a Mac) draw the native pictures |
| `--native <dir>` | none: pictures those tests already wrote |
| `--dashboard <dir>` | none: dashboard pictures of an earlier run |
| `--approved <dir>` | `design/` of `designDir` |

The site and its pictures are generated output and are never committed. A run that
lacks a picture still writes the site, says so in its place and on the terminal, and
fails: do not publish that one. The command publishes nothing.

What a change needs, in the same commit:

| Change | Where |
| --- | --- |
| A dashboard widget, style or size | `--update-manifest`; then its name in `dashboard-names.ts` and its sample in `dashboard-samples.ts` |
| A limit case of one (no value, offline) | `LIMIT_CASES` in `dashboard-names.ts`, and its sample |
| A native widget, style, size or state | a render test in the viewer, and its entry in `native-phone.ts`, `native-watch.ts` or `native-notification.ts` |

All of them are in `scripts/design/catalogue/`. `check-design-catalogue` names
every dashboard variant the manifest lacks and every one the code no longer has;
the native ones it can only compare with the pictures of a run.

**An approved drawing** is filed in the design clone, `design/<issue>/approved/`:
its PNGs, at two pixels for one, and a JSON beside them.

```json
{
  "system": "dashboard",
  "widget": "Battery",
  "name": "Ring, 2 × 2",
  "approved": "2026-12-28",
  "pictures": [
    { "look": "dark", "file": "ring-dark.png" },
    { "look": "light", "file": "ring-light.png" }
  ],
  "note": "Optional: one line on what is not in the picture.",
  "becomes": "dashboard_battery_ring_2x2"
}
```

`system` is `dashboard`, `iphone`, `watch`, `android` or `notification`; `widget`
is the name the catalogue uses, or a new one; `look` is `dark`, `light` or `any`.
`becomes` is optional: the id of the entry it will be, and once the code has that
entry the command refuses the drawing until it is removed. Whoever builds a drawing
removes it in the same piece of work.

## Snapshots on an issue

```bash
npm run ui:shots:issue -- <issue> --label baseline --route "/system/access?tab=access" --fixtures access
npm run ui:shots:issue -- <issue> --label final --route "/system/access?tab=access" --fixtures access
```

It runs `ui:shots` (desktop 1440x900 and phone 390x844, dark and light, unless
your `defaultViewports` or `--viewport` say otherwise), writes the PNGs to
`<designDir>/design/<issue>/<label>/` and prints a Markdown comment that
embeds the images by blob URL, desktop and phone side by side per theme.
Everything beyond writing those files is opt-in:

| Flag | Effect |
| --- | --- |
| (none) | files written, the git commands that would commit them printed |
| `--commit` | `git add` and `git commit` in the design clone, message referencing `#<issue>` |
| `--push` | pushes the design clone; implies `--commit` |
| `--comment` | posts the body with `gh issue comment` (push first, or the image links do not resolve yet) |
| `--replace` | wipes the label directory first |
| `--live`, `--hub <url>` | refused: a real hub shows a real home (`ui:shots --hub` keeps its pictures on your machine) |
| `--design-dir <dir>` | override the config (use a temp dir to try it) |

A label directory that holds files this tool did not produce (anything that is
not a `<route>--<viewport>-<theme>.png`) is refused unless `--replace` is
passed. If `--push` fails, the local commit is kept and the command prints the
retry line, `git -C <designDir> push`.

## Tokens: `figma-tokens.json`

`npm run ui:tokens:figma` writes `docs/design/figma-tokens.json`, W3C Design
Tokens (`$value`, `$type`), derived from the code, never hand-copied:

- `web`: every colour, radius, type-size, spacing, font and shadow token of
  `packages/ui-library/src/tailwind/dominevo-theme.css`, under the CSS name
  (`web.color.primary` is `bg-primary`).
- `mobile`: the viewer's `viewer/src/theme/tokens.ts` (colours, `RADIUS`,
  `SPACING`, `CONTROL`, `ICON`, `TYPOGRAPHY`), under the viewer key.
- `shared`: aliases where the web to viewer map says two tokens are one thing
  (`dominevo-ui` skill, section 4), each pointing at the web token and naming
  its viewer twin in `$extensions.twin`.

Each token carries `$extensions.mode.dark` and `.light`; `$value` is dark.
The generator reads the viewer at the commit this repo pins (the `viewer`
gitlink: HEAD, or the index in the pre-commit hook), with
`git show <sha>:src/theme/tokens.ts` in the submodule or the main checkout's
`viewer/`, never from a working tree, so CI, a worktree and a designer's
machine produce the same file. When that commit is not available locally it
keeps the committed `mobile` section as is and says so. A viewer that was read
but parses to zero tokens in any group, or to fewer than the committed section
has, fails loudly naming the group and the file; it never writes a smaller
`mobile`. It is regenerated by the pre-commit hook
when the theme is staged and refused stale by `npm run docs:check`.

## Importing into Figma

Either path works on the same file.

- **Plugin (Variables, text styles, effect styles).** `npm run figma-plugin:build`
  bundles `tools/figma-plugin/` (the JSON is compiled in). In Figma desktop:
  Plugins, Development, Import plugin from manifest, pick
  `tools/figma-plugin/manifest.json`, run it. It creates one Variables
  collection per library (`web`, `mobile`, `shared`) with `dark` and `light`
  modes, `web/text/*` and `mobile/text/*` text styles, and `*/shadow/*` effect
  styles. It matches by name, so re-running after a token change updates in
  place and never duplicates. The font is Inter.
- **Tokens Studio.** Load `docs/design/figma-tokens.json` as a token set;
  the aliases resolve across the three top-level sets.

## Component reference

Two galleries draw the library's components as frames, so Figma can capture
them. Both mark each frame with the same attribute, and one selector reads
either of them.

### Web gallery (admin-ui)

- Route `/system/design-gallery`, admins only.
- Switches in the query string: `?theme=page|light|dark` and
  `?width=desktop|tablet|phone`. The width switch only caps the frame. For a
  true phone layout, use the real viewport or `ui:shots`.
- Each variant frame carries `data-figma-name="Component / Axis=value, …"`,
  which is also its visible label. Each component block is a frame named by
  the component alone. The Tokens block holds colour, radius, spacing and type.
- Coverage: the gallery reads `docs/reference/ui-components.json`. Components
  not yet drawn are listed in
  `packages/addon-admin-ui/src/pages/system/design-gallery/gallery-pending.json`,
  a baseline that must only shrink. Menus and popovers show only their trigger.

### Viewer gallery (Expo)

- On the hub at `/viewer/dominevo/design-gallery`, admins only, with no
  navigation entry.
- Locally, run `npx expo start --web` in the viewer and open `/dev/gallery`.
  Or make a static build: `EXPO_PUBLIC_DESIGN_GALLERY=1 npx expo export --platform web`.
- Frames carry the same `data-figma-name`: variants as
  `Component / Variant=…, State=…`, plus component frames and the Tokens frame.
- testIDs use the dash form, for example `gallery-button-variant-primary-state-disabled`.
- `?open=<block id>` opens a sheet on load.

### Shared: one selector, Figma names

- One selector, `[data-figma-name]`, covers both galleries. The part of the
  name before ` / ` is the Figma component set, and each `Axis=value` pair is
  a variant property.
- Capture into Figma uses the Figma MCP at `https://mcp.figma.com/mcp`. Each
  user signs into it locally (see the next section).

## Agents read approved frames through the Figma MCP

This is an operator setup step, done once per person inside their own Claude
Code; the repo configures nothing and holds no Figma credential:

```bash
claude mcp add --transport http figma https://mcp.figma.com/mcp
# then in Claude Code: /mcp, and sign in to Figma
```

`npm run design:doctor` reports whether a Figma server is listed. Agents then
read the approved frame URLs from the issue through that server.
