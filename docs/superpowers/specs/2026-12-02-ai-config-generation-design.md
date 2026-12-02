# AI-assisted configuration generation (BYS + Rules) — design

Board: dominevo/planning#375 (BYS generation), #747 (one AI entry point).
Operator decisions 2026-12-02: hub-side AI actions; staged slot-filling for small
models; a root floating button that never covers the page, clear and dismissible;
the result opens in the existing editor, never saved by the AI.

## Intent

An operator describes what they want in Italian or English ("turn on the porch
light when the gate opens after sunset", "notify me when a person is in the
garden at night") and gets a valid draft of the entity, opened in the editor
that already saves that kind. It must work on very small local models (1–4B),
so reliability comes from the pipeline, not from the model.

Non-goals: autonomous saving; free-form code/expression generation (the long
tail stays in the editor); a chat assistant.

## What exists

- `llm` cap (addon-ai): single-turn `generate` with `jsonSchema` (real
  `response_format: json_schema`), `reasoningEffort`, `temperature`, per-consumer
  default profiles.
- `packages/types/src/automation/draft/` (#375 phase 1, pure, no caller):
  vocabulary slice (EN+IT), prompt + few-shots, enum-constrained JSON schema,
  `validateDraft` (Zod + kind validator + site checks), repair prompt.
- Save paths: `coreBlocks.create` (automation code via
  `generateAutomationBlock`), `actions.create`, `schedulers.create`,
  `coreBlocks.createComposition`, `notificationRules.createRule`;
  dry-runs `validateComposition`, `schedulers.preview`, `testRule`.
- No NC-rule draft core; no hub-side vocabulary endpoint.

## Approaches considered

1. **Single call + repair** (the existing draft core as is): one enum-constrained
   schema for the whole entity. Small models fail on the nested `when` tree.
2. **Staged slot-filling** — chosen. Several short calls, each choosing from an
   enumerated list the code built; the code assembles the entity.
3. Staged with single-call fallback: more code for little gain on small models.

Where it runs: **hub, as registered AI actions** — chosen over client-side,
so admin-ui, viewer and MCP share one implementation.

## Design

### AI actions registry (cap `ai-actions`, collection)

Each owner declares its actions; the hub aggregates them.

- `listActions()` → descriptors: `id`, `name`, `description` (EN+IT keys),
  `appliesTo` (route/area hints, so a page can rank its own first), `requires`
  (`{ llm: 'text' | 'vision' }`), `inputKind` (`description` for now),
  `output` (`{ entityKind, editorRoute }`).
- `runAction({ actionId, input: { description, context? }, profileId? })` →
  `{ draft, valid, issues[], steps[] }` — `steps` is the trace of each stage
  (choice offered, model answer, accepted/repaired) for the UI and the eval.
- Availability: an action is listed as `available | unavailable(reason) |
  unknown` from the llm profiles (D315: an unanswered query is unknown, never
  absent).
- Providers: the addon that owns each entity kind registers its actions
  (automations/actions/schedulers/helpers: the core-blocks owner; NC rules:
  the notification-center owner). No new addon.

### Staged pipeline (pure, in `@dominevo/types`)

A generic stage runner taking an injected `generate(prompt, jsonSchema)`:

1. **Intent**: pick `entityKind` (if the action allows several) and the trigger
   family from an enum.
2. **Grounding**: deterministic shortlist from the vocabulary slice (EN+IT
   name/room/type match, ≤ 20 ids); the model picks ids from that enum only.
3. **Slots**: per kind, fields restricted to the picked devices' caps
   (`fieldPath`, `actionId`, comparator, value, time window), each an enum or a
   bounded scalar.
4. **Assembly** in code, then `validateDraft` (the real Zod schemas + site
   checks). On failure, repair **only the failing stage**, at most 2 rounds.

Every call: `reasoningEffort: 'off'`, temperature ≤ 0.2, small `maxTokens`,
consumers `bys-draft` and `rule-draft` (own default profile).

NC rules get the same set: slice over detection classes, zones, system-event
kinds and targets; slim schemas derived from `NcRuleInputSchema`; validation
with the real schema, then `testRule` as an optional dry-run shown to the user.

### Eval

`scripts/eval/ai-draft/`: a fixed set (≥ 15 per kind, IT and EN) of description
→ expected entity on a fixture site. Metrics: valid first try, valid after
repair, semantically equal (normalised compare). Runs against any hub llm
profile, so small local models are compared with a larger one.

### Entry points

- **Admin UI**: a root floating button, placed so it never covers page content
  or save bars, dismissible (hidden until re-enabled from the Ctrl+K entry
  "AI tools"). Opens a panel: available actions (current page's first),
  description field, run with the stage trace, draft summary, **Open in editor**
  (the editor opens prefilled, unsaved).
- **Viewer Rules page** (operator 2026-12-02): a sparkle button next to `+` in the Rules tab header opens a sheet — description field, stage trace, "Open in editor" (rule editor prefilled, unsaved).
- **MCP**: the same `listActions` / `runAction` as tools.

## Phases

1. Hub: `ai-actions` cap, staged runner, automation + NC-rule actions, eval set.
2. Admin UI: root button + panel + editor prefill.
3. Viewer Rules entry (co-designed) + MCP tools.
4. Remaining kinds: action, scheduler, helper (composition).

## Left to the builder

Exact descriptor field names, the shortlist scoring, how the editor receives a
prefilled draft (route state vs a draft id), the eval fixture site.
