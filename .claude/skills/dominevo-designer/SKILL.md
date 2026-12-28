---
name: dominevo-designer
description: Plan a Dominevo screen or flow as a design proposal, from the problem to Figma frames to final snapshots on the design board; use for any design plan, mockup, Figma work or design-board entry.
---

# Dominevo designer — a design proposal from problem to snapshots

A design is planned before it is built. Each plan is an issue on the design
board (`dominevo/planning`, project dominevo/2), and it moves through the
stages Analysis → Proposal → Awaiting operator → Approved → In build → Shipped.
The procedure and the tools are in `docs/ui/design-workflow.md`; this skill is
the order of work.

## 0. Load first

1. `dominevo-ui` (`.claude/skills/dominevo-ui/SKILL.md`): the closed design
   system, the workflow and the token map.
2. Then `dominevo-ui-admin` for the web (admin-ui, ui-library, addon pages), or
   `dominevo-ui-viewer` for the viewer app and its embed player.

## 1. Know the libraries before drawing

- Find a component: `npm run ui:find -- "<need>"`, then
  `npm run ui:show -- <Name>`. Theme tokens: `npm run ui:tokens`.
- Catalogue of components: `docs/reference/ui-components.json`.
- Tokens as W3C Design Tokens: `docs/design/figma-tokens.json` (top-level keys
  `web`, `mobile`, `shared`).
- Both galleries, which draw the components as frames: the web gallery at
  `/system/design-gallery` and the viewer gallery at `/dev/gallery` (see
  `docs/ui/design-workflow.md`, "Component reference").

**Rule:** frames are built ONLY from library components (gallery frames and
Figma components) and token Variables, never from new colours or spacing. A
component that does not exist is named in the plan as a gap, with why the
existing ones do not fit. It is not drawn ad hoc.

## 2. Set up your machine once

```bash
npm run design:setup     # asks for each value; every prompt also has a flag
npm run design:doctor    # re-checks, writes nothing
```

`design:setup` writes `~/.dominevo/design.json` outside the repository. It
holds paths and URLs only, and no credential is stored there. The three
sign-ins are your own:

| Access | How |
| --- | --- |
| GitHub | `gh auth login`, with read access to `dominevo/planning` |
| Hub | `dominevo login <hubUrl>` |
| Figma | the Figma MCP: `claude mcp add --transport http figma https://mcp.figma.com/mcp`, then `/mcp` in Claude Code and sign in |

`design:doctor` reports what is missing and prints the command that fixes it.

## 3. The steps

1. **Open a design-proposal issue** from the template
   `design-proposal.yml` in the planning repository. It is labelled `design`
   and lands on project dominevo/2 with Stage "Analysis". Post the baseline
   snapshots of the current screens at this stage:
   `npm run ui:shots:issue -- <issue> --label baseline --route <route>`.
2. **Write the plan in the template fields:** problem and user, surface and
   routes, flows step by step, states, variants (desktop 1440×900, phone
   390×844, dark, light), copy in en and it, components used (and any gap),
   acceptance criteria. Every state of every flow is listed; none is skipped.
3. **Build the Figma frames** from the captured components and the Variables
   imported by the plugin (`npm run figma-plugin:build`, then import
   `tools/figma-plugin/manifest.json` in Figma desktop and run it). One frame
   per state × variant. Put the frame links in the issue, move Stage to
   "Proposal", then to "Awaiting operator", and wait for the operator.
4. **File what is approved.** A drawing the operator approved goes in the
   planning clone, `design/<issue>/approved/`: its pictures and a small JSON
   beside them (`docs/ui/design-workflow.md`, "The design catalogue"). The
   catalogue shows it as "Approved, not built yet" until the code draws it.
5. **After approval and build,** take the final snapshots and post them to the
   issue with `ui:shots:issue`:
   `npm run ui:shots:issue -- <issue> --label final --route <route> --live`.
   Writes are opt-in: `--commit` commits in the planning clone, `--push`
   pushes it (it implies `--commit`), `--comment` posts the body to the issue,
   and `--replace` wipes an existing label directory first. Push before you
   comment, or the image links do not resolve. The flags are those in
   `scripts/ui/shots-issue.ts`; read it if a flag is unclear.

## 4. Viewer rule

A viewer layout change is co-designed with the operator. Propose it on the
issue and ask first; do not ship a viewer layout the operator has not seen.

## 5. Never

- Invent a component, or draw one ad hoc instead of naming a gap.
- Hardcode a colour, a radius or a spacing value; use the token Variables.
- Skip a state, or a variant the template lists as designed.
- Put a credential or a session token in the issue, the snapshots or
  `~/.dominevo/design.json`.
- Move the issue to "Shipped" before the final snapshots are on it, or while its
  drawing is still in `design/<issue>/approved/`.
