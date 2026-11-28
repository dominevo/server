# AGENTS.md — backend

Package-level instructions for any coding agent. The repository-wide rules
are in the root `AGENTS.md`; `CLAUDE.md` beside this file is a one-line
`@AGENTS.md` import for Claude Code. Edit only this file.

## Skills for this package

<!-- dominevo-skills-pointer:begin — written by `npx tsx scripts/skills/gen-skill-pointers.ts`; edit the generator, not this block -->
Follow the skill; do not reconstruct the procedure (any agent can open the file):

- A new or changed `*.cap.ts`; picking a provider → `dominevo-capability` (`.claude/skills/dominevo-capability/SKILL.md`)
- A change to `server/backend`, `system`, `types` or `sdk`: test, build, ship → `dominevo-server-change` (`.claude/skills/dominevo-server-change/SKILL.md`)
- A password / token / key, or a credential for a child process → `dominevo-secrets` (`.claude/skills/dominevo-secrets/SKILL.md`)
- Something is wrong on a running node: logs, API, where work ran → `dominevo-diagnose` (`.claude/skills/dominevo-diagnose/SKILL.md`)
<!-- dominevo-skills-pointer:end -->
