# Dominevo developer skill pack

Portable markdown procedures for humans and AI agents authoring Dominevo
addons. Same checklist as the server-repo Claude/Cursor skills, sanitized for
third-party use (no private hostnames, no hub-specific ops).

| Skill | File | Job |
| --- | --- | --- |
| `dominevo-addon` | [dominevo-addon.md](./dominevo-addon.md) | New or extended addon |
| `dominevo-app` | [dominevo-app.md](./dominevo-app.md) | An app in the shell: web page, native app, or both |
| `dominevo-icon` | [dominevo-icon.md](./dominevo-icon.md) | An app or addon icon: draw, check, preview, install |
| `dominevo-capability` | [dominevo-capability.md](./dominevo-capability.md) | New or changed `*.cap.ts` |
| `dominevo-secrets` | [dominevo-secrets.md](./dominevo-secrets.md) | Password / token / key fields |
| `hub-access` | [hub-access.md](./hub-access.md) | Reach a hub: `dominevo login`, the one credential |
| `dominevo-docs` | [dominevo-docs.md](./dominevo-docs.md) | Generated vs prose docs |
| `architecture` | [architecture.md](./architecture.md) | Plugin-author architecture pointers |
| `track-review` | [track-review.md](./track-review.md) | Find wrong-class tracks, curate the re-training set (`track_review_*` MCP tools) |

These files are the canonical public text. In the server repository the
matching `.claude/skills/<id>/SKILL.md` is an overlay that points here and keeps
only repository rules (`scripts/check-skill-pack-sync.ts` enforces it, D837).
The ids match the server repository's `.claude/skills/<id>/` skills (renamed
on 2026-10-09); the old ids `add-addon`, `add-capability` and `sync-docs` still
resolve as aliases.

## How to use

### CLI

```bash
# From a dominevo-server checkout:
dominevo develop skills
dominevo develop skill dominevo-addon

# Scaffold / validate with the same tooling agents should call:
dominevo develop scaffold addon my-feature --kind provider
dominevo develop find-example notifier
dominevo develop validate my-feature
dominevo develop preview-icons idea-1.svg idea-2.svg
```

### MCP

```bash
claude mcp add dominevo -- npx -y dominevo mcp --toolsets develop
# or, from a checkout: node packages/cli/dist/cli.js mcp --toolsets develop
```

Tools wrap the same `@dominevo/develop` operations (`list_addons`,
`scaffold_addon`, `validate_addon`, `find_example`, `get_skill`, `icon_kit`, …). The
`track_review_*` tools additionally talk to a hub — see the `track-review` skill
for the environment variables and the confirm-before-write rule.

### Agents

Point the agent at this directory (or load individual `.md` files) at session
start. Prefer CLI/MCP tools over improvising wiring.

Published with `@dominevo/develop` (`skills/` in the package `files` list).
Public docs: [Develop → MCP and skills](https://docs.dominevo.com/docs/develop/mcp-and-skills).
