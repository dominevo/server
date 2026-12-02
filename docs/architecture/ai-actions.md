---
title: AI actions — describe it, get a draft
last-verified: 2026-12-02
applies-to:
  - packages/types/src/capabilities/ai-actions.cap.ts
  - packages/types/src/automation/draft/staged/stage-runner.ts
  - packages/types/src/automation/draft/staged/ai-actions-provider.ts
  - packages/types/src/automation/draft/staged/ai-actions-wiring.ts
covers:
  - packages/types/src/automation/draft/staged/automation-stages.ts
  - packages/types/src/automation/draft/staged/nc-rule-stages.ts
  - packages/types/src/automation/draft/staged/ai-availability.ts
  - packages/types/src/automation/draft/staged/draft-site-reader.ts
  - packages/system/src/builtins/core-blocks/ai-actions-wiring.ts
  - packages/addon-post-analysis/src/pipeline-analytics/boot/ai-actions-wiring.ts
  - scripts/eval/ai-draft/lib.mts
---

# AI actions

The operator describes what they want in a sentence ("tell me on my phone when a
person is in the garden at night"); the hub answers with a DRAFT of the entity.
Nothing is saved: the draft opens in the editor that already saves that kind, and
the operator reviews and saves it there (planning#375 automations, planning#747
notification rules).

## The capability

`ai-actions` is a collection cap. `listActions` fans out across every provider and
returns one descriptor per action (id, owning `addonId`, what it applies to, which
LLM it needs, the entity it drafts, the editor route, and `availability`).
`runAction` takes the owner's `addonId` (required), the `actionId`, the description
and an optional LLM `profileId`; the collection router sends it to THAT provider and
strips `addonId` before the provider is called.

| Action | Consumer tag | Served by |
| --- | --- | --- |
| `automation.draft` | `bys-draft` | the `core-blocks` builtin |
| `notification-rule.draft` | `rule-draft` | `pipeline-analytics` (addon-post-analysis), hub only |

A new action goes to the addon that already owns that kind, never to a new addon.

## Availability

Derived from the LLM profiles, which are instances of the `ai` provider. An
unanswered profile read is `unknown`, never `unavailable` (D315): the UI must not
claim "no model configured" because a read failed. `unavailable` carries a reason
(`no-llm-profile`, `no-usable-profile`, `no-vision-profile`). `runAction` refuses an
`unavailable` action and tries an `unknown` one.

## The staged pipeline

A small model cannot write a whole entity in one shot, so the code asks short,
enum-constrained questions and assembles the entity itself
(`runStagedDraft`, `stage-runner.ts`):

1. Shortlist. The devices the description is about, at most 20, the same list
   every time for the same site and text (a rule about cameras always sees every
   camera).
2. Stages. Intent, devices, then the kind's slots (trigger, condition, actions for
   an automation; delivery, devices, subjects, targets, schedule for a rule). Each
   stage offers an enum restricted to what the earlier stages picked, so the model
   can only choose real ids and caps.
3. Assembly, in code, into the kind's real input.
4. Validation with the same `validateDraft` / rule schema the editor uses.
5. Repair of only the stage an issue is blamed on, at most 2 rounds.

Every call uses `reasoningEffort: 'off'`, temperature 0.1 and a small `maxTokens`.
The result is the draft (or `null`), its issues and a per-stage trace. A reply with
no text is its own failure, named in the trace (`the model returned an empty reply`,
with `(cut off at the token limit)` when the backend says so), apart from a JSON or
schema failure.

## Wiring

The logic is pure and lives in `@dominevo/types` with injected ports, because
addons never import each other. An owner addon calls `lazyAiActionsWiring({ api,
logger })`, which reads `ctx.api` on every call: before the API is up a port fails
with a readable reason and the listing says `unknown`. The model call is
`llm.generate`, a collection cap, so it carries the `addonId` of the provider that
owns the profiles (`ai`); without it the hub answers "provider not available".

## The benchmark

`scripts/eval/ai-draft/` runs both kinds over a fixture site: 16 Italian and
English descriptions each, scored by valid first try, valid after repair, and
semantically equal to the expected entity, plus the count of empty replies. It
calls a model only through a stored hub LLM profile, so point it at a development
hub, never the live one:

```bash
npx tsx scripts/eval/ai-draft/run.mts --profile <profileId> [--server <host>] [--llm-addon ai]
```

The spec (`scripts/__tests__/ai-draft-eval.spec.ts`) drives the same code with a
scripted model and needs no hub.
