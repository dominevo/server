# AGENTS.md — addon-core-apps

Package-level instructions for any coding agent. The repository-wide rules
are in the root `AGENTS.md`; `CLAUDE.md` beside this file is a one-line
`@AGENTS.md` import for Claude Code. Edit only this file.

## What this addon is

The bundles and `app-source` declarations of the core native apps (Calendar,
Intercom), and nothing else. Capabilities, data and permissions stay in the
builtins that own them (`calendars`, `personal-devices`). It is installed by
default and protected: a hub cannot be left without it.

An app is switched on in `src/core-apps.ts` (`ready: true`) once its screens
exist in `src/apps/<app>/index.tsx`; until then it is not declared, so the
viewer lists nothing. Calendar and Intercom are ready. The app specs run
against stand-ins for the host modules (`src/apps/<app>/__tests__/host-stubs`);
Intercom draws only the state of the host's `useKitWalkie`: the engine, the
permissions and the audio claim stay in the viewer. See `docs/architecture/native-apps.md`, "Core apps".

<!-- dominevo-skills-pointer:begin — written by `npx tsx scripts/skills/gen-skill-pointers.ts`; edit the generator, not this block -->
Follow the skill; do not reconstruct the procedure (any agent can open the file):

- A new or changed addon or manifest entry; `dominevo deploy` → `dominevo-addon` (`.claude/skills/dominevo-addon/SKILL.md`)
<!-- dominevo-skills-pointer:end -->
