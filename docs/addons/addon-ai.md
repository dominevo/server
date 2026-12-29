---
title: addon-ai — package notes
covers:
  - packages/addon-ai/**
---

# addon-ai — package notes

Moved verbatim from `packages/addon-ai/AGENTS.md` on 2026-10-09 so that root +
package `AGENTS.md` stay inside the 32 KiB Codex reads. That file keeps
the intro and the skill pointers and links here; edit the notes HERE.

## The hub/agent split decides what exists

Every node running this addon registers `ai-engine-runtime`. **Only the hub** also
registers `llm` — profiles, adapters, api keys and usage need outbound internet
and a settings store — and `ai-engines`, which manages the engines of every node. Anything you add that reads `assembly.llmProvider` or
`assembly.store` must therefore handle `undefined` and say so, not throw: on an
agent those are legitimately absent, and a stack trace there reads as a bug.

## The test chat is a DATA-PLANE STREAM, not a cap method and not a custom action

`POST /addon/ai/test-chat` — the addon binds a `127.0.0.1` listener via
`ctx.dataPlane.serve`, the hub authenticates and reverse-proxies. NDJSON, one
event per line. The admin page has no test chat since it tests a model by ability
(`llm.runAbilityTest`); the route stays and nothing of the page calls it.

**Do not move it back onto a unary RPC.** It shipped as an `addons.custom`
action first and the operator's very first real use failed with
`UDS request timed out after 60000ms`. That is structural, not a tuning miss:
`LocalChildRegistry.callAddonOnChild` passes NO options, so an addon-level call
takes `DEFAULT_UDS_REQUEST_TIMEOUT_MS` (60 s) and — unlike the cap plane, which
has `capRequestOpts` — there is no per-call override on that path. A cold LM
Studio loading qwen3-vl into GPU goes past 60 s routinely, and the vision turn
is the slower one, so the interesting case was the one that always failed.

Consequences to keep in mind:

- **Compression is the classic way to break this.** The hub's
  `/addon/:addonId/*` route is `{ compress: false }` and a data-plane hit is
  `reply.hijack()`ed and piped raw, so nothing compresses it today — but the
  handler still sends `content-encoding: identity`, `x-no-compression` and
  `cache-control: no-transform`, and calls `res.flushHeaders()`. A buffered
  stream is invisible until someone waits two minutes for a first token that was
  already sitting in a Brotli window. This repo has paid for it twice.
- **The three timeouts are three sentences.** connect (10 s, "the endpoint did
  not accept the connection"), first token (120 s default, configurable, "a cold
  load can take minutes"), idle between tokens (60 s, "the answer stopped
  mid-stream"). The bound SWITCHES at the first token, because a first token is
  proof the model finished loading. One shared number cannot say which fault
  happened, and each has a different remedy.
- **Abort goes all the way down.** Browser aborts its `fetch` → the hub's
  `clientRes` closes → `proxyToUpstream` destroys the upstream → the handler's
  `res` emits `close` → the provider fetch is aborted. Never leave a generation
  running for a client that left; it keeps a GPU warm for nobody.
- **The request schema is `.strict()`, deliberately.** A request that named the
  attachment field `imageRef` against a schema calling it `attachment` was
  accepted, the key was STRIPPED, and a vision question came back answered
  text-only at `inputTokens: 10` — no error, no log, indistinguishable from a
  model that looked and saw nothing. An unknown key is now a 400 naming it.
- **Only the chat-completions wire streams here** (`openai-compatible`,
  `openai`). Anthropic/Google/managed-local return `unsupported` and fall back
  to one unary call, with `meta.streamed: false` said out loud rather than
  faked.
- **The streamed path writes its own usage row**, because it never passes
  through `llmProvider.generate`. Exactly one row per run, ok or not.
- **The run itself is shared.** `src/stream/model-stream.ts` holds the dial, the
  bounds, the switch at the first token and the stop; the test chat and the
  people's chat below both call it and only word its ends. It gives the provider
  a signal of its own and aborts it on EVERY return, so a stalled stream is told
  to stop and not only given up on.
- **A provider that fails half way ends in `failed`, never in `end`.** The client
  library closes the stream the same silent way in both cases; `resumeFrom`
  believes an end only when no failure was reported.

## A default that does not work is said, once

A default (`llm-defaults`) names a profile by id and outlives it. `default-watch.ts` is the ONE
place that decides whether a default answers:

- `llm.getDefaults` carries `problem` on a default that answers nobody: `missing`, `not-served` (its
  provider is gone or was never named), `disabled`, `no-model`, `no-vision` (the vision default
  only). No `problem` means it answers. The AI page draws it with what stops working.
- `llm.setDefault` refuses such a profile. `null` always clears.
- Deleting a profile, switching it off or saving it logs the defaults it broke, by name; the page
  names them in the row and in the delete confirmation. Deleting a provider in use stays refused.
- The first caller answered `no-profile` because of a broken default raises ONE alert
  (`ai-default-broken:<selector>`). "Told" is a marker row in `llm-meta`, so a restart does not
  repeat it. The marker goes, and the alert closes, when the default works again or is cleared; a
  new break then raises one more. A caller for whom nothing was ever chosen raises none.
- Until the registry answered, every switch reads as off. That is neither a break nor a repair, and
  neither is a read that fails (D49).
- When the registry has answered at a boot, the defaults are looked at once more, so a default that
  was repaired while the addon was down has its alert closed without anybody asking a model.

**Why a profile can have no provider.** Before planning#880 a profile row carried its own
connection. The one-shot migration that moved it to a provider record existed for about a day and a
half (planning#916 removed it), so a hub that skipped those versions, or whose keychain refused the
key then, keeps a row that names no provider. Nothing writes one today. `relinkOrphans` links it at
start only when nothing is guessed: exactly one saved provider has the same kind and the same
settings, and neither side holds a secret. Otherwise it says why in the log, and choosing a provider
in the profile's editor repairs it.

## Rules for anything that consumes media here

- **An image reference is resolved SERVER-SIDE, always.** A caller names a
  `deviceId` or a `trackId`; bytes never enter through tRPC. The admin already
  paid for the other design once (`useDeviceSnapshotImage`).
- **Ask the cheap question first (D54).** Resolve and validate the profile —
  including its `pictures` ability — *before* reading any media. Dialling a camera to
  produce a frame a text-only profile will refuse is pure waste, and on a battery
  camera it is worse than waste.
- **`snapshot.getSnapshot` is called WITHOUT `force`.** `force` is contractually
  an operator signal that walks past the wrapper's battery-camera sleep gate.
  Nothing in this addon is that signal; a stale-but-honest frame plus an honest
  age is the right answer.
- **A branch that drops work logs it**, and a line about a device carries
  `tags: { deviceId }` — always that key, always the numeric id.
- **A requested picture that cannot be resolved ENDS the run.** Never degrade to
  a text-only answer: a vision model replies to a missing image with confident
  prose, and nothing downstream can tell that from a real answer.
- **Sanity-check the bill.** A turn carrying an image that the provider prices
  under `TEST_CHAT_MIN_VISION_INPUT_TOKENS` almost certainly did not deliver it
  — warn. Only when the provider actually reported a count: a streamed
  completion without `stream_options.include_usage` reports none, and 0 means
  unknown, not ten.

## Kinds, providerConfig and the model list — [D893](../../docs/decisions/adr-0893-an-llm-profile-kind-is-an-open-id-its-provider-declares-and-a-profile-is-common-fields-plus-providerconfig.md)

- The kinds this addon serves are DATA in `src/kinds/descriptors.ts`; what each
  keeps in `providerConfig` and the save-time validator are
  `src/kinds/provider-config.ts`. Read the two together: a field in one and not
  the other is invisible or unsaveable. The admin editor has no kind branch.
- **A profile is an `integration-instances` record** (`src/instances.ts`, kind =
  the profile kind, `functionCap: 'llm'`): the cap carries NO profile CRUD or
  test method any more (`llm` keeps `getDefaults`, `setDefault` and `listModels`;
  the engines are `ai-engines`). The admin page is `ai-models/ModelsSection.tsx`, over the same
  `useInstancesData('llm')` as every instances table;
  a kind names the parts a form cannot draw as `widgets` (`ai/managed-model`,
  `ai/apple-node`, drawn by `AiProfileLead` from the generic id), and a managed
  kind's model reference is the flat form key `modelRef`. Readers of the profile
  list (the defaults card, usage, the summary rule picker, the
  post-analysis `listLlmProfileFacts`) go through `useInstancesOfCap('llm')` or
  `integrationInstances.listInstances`. The writes and the probe stay in
  `ProfileOps` (`provider.ts`), whose only caller is that provider.
- HTTP kinds read their endpoint through `httpConnectionOf(profile)`
  (`src/kinds/http-connection.ts`), never off the bag. `managed-local` keeps a
  whole `ManagedRuntimeConfig` (`managedRuntimeOf`); `apple-foundation` a
  `nodeId` (`appleNodeIdOf`).
- The value of every extra header is a secret of the provider's row (`header-secrets.ts`, D1235): the
  row keeps the names, a header without a `value` in memory is one the keychain did not serve, and
  `extraHeadersOf` throws on it rather than send the request without it. Reads carry the redaction
  marker; on save an untouched value is kept, a header left out of the list is removed with its
  secret, and a renamed one needs its value typed again. `sealPlainHeaders` moves older plain values
  at start; a move that was refused (a locked keychain) is tried again by the next provider read or
  save. The consent fingerprint (D1233) is computed from the resolved values; while one cannot be
  read, `aiAssist.getPolicy` answers `blockedBy: 'secret-unavailable'` and a run fails.
- The one secret field of a kind lives in the row's `apiKey` keychain slot,
  moved in and out by `profile-store.ts`. Flat pre-D893 rows are rewritten at
  boot by `migrateLegacyRows` (keychain untouched) and read correctly before.
- `llm.listModels` per wire is `src/client/list-models.ts`: Gemini's key goes
  in `x-goog-api-key`, never `?key=`; every message is scrubbed of the key. A
  vendor's refusal carries the vendor's own reason (`list-models-http.ts`): a
  bare "HTTP 400" left an Anthropic failure undiagnosable.
- A listed model carries its own features, so the editor never falls back to
  the kind's defaults when the endpoint said more. Anthropic
  (`anthropic-models.ts`): `vision` ← `capabilities.image_input`,
  `contextLength` ← `max_input_tokens`; `tools` and `streaming` are not in the
  capability tree and default to `true` (every Messages-API model has both); a
  `null` tree claims nothing. Local OpenAI-compatible servers
  (`local-model-features.ts`): llama.cpp's `meta.n_ctx_train`; Ollama's
  `/api/show` `capabilities` (`vision`, `tools`) and `*.context_length`, probed
  only when `/api/tags` answers, best-effort, never failing the list.
  Response shapes are pinned as fixtures in `src/__tests__/fixtures/list-models/`.

## Engines and models of the house (`ai-engines`) — [D1319](../../docs/decisions/adr-1319-the-engines-of-the-house-have-a-capability-of-their-own-and-a-model-is-fetched-when-a-profile-needs-it.md)

`llm` asks a model; `ai-engines` (hub, administrators) manages the engines; each node's
`ai-engine-runtime` does the work. A method of `ai-engines` that touches a node names it
`targetNodeId`: a field called `nodeId` is a route pin and never reaches the provider.

- **Catalogue.** `src/runtime/llm-model-catalog.ts` holds the built-in models as builds with
  pinned files. `src/engines/node-catalog.ts` applies it to the facts of one node
  (`src/runtime/node-facts.ts`) and marks the recommended model of each ability.
- **A projector is kept under the name of its weights.** Projectors are often published under one
  name (`mmproj-F16.gguf`), so both a built-in model and a stored custom reference get
  `<weights>-mmproj-F16.gguf` on disk, whatever name the reference stored. The weights keep the
  last part of their address: two custom models whose weights are published under the same file
  name still share one file.
- **A file of an earlier version is taken over, not fetched again**
  (`src/runtime/model-adoption.ts`): a projector under its former name is renamed when its size
  and sha256 are the pinned ones. A projector two models of one repository shared ends up as one
  file with two names. An unpinned one cannot be recognised and is fetched.
- **Fit** (`src/runtime/build-fit.ts`) is one rule, read by the hub for the catalogue and by
  the node before a download. An unknown never refuses, and only what is missing is judged: a model
  that is on the node, or running, always fits. No build has a measured `minRamBytes` today: files
  larger than the memory available now are refused, nothing else is, on memory. What the running
  engine holds (`src/runtime/engine-memory.ts`) counts as available, because it is stopped first.
- **The disk keeps a margin.** A download leaves 5 GiB or 5 % of the volume free, whichever is more
  (`MIN_FREE_DISK_BYTES`, `MIN_FREE_DISK_SHARE`). It is judged before the download, again with the
  size the server announces, and while the file is written.
- **An engine is a row** of `src/runtime/ensure-engine-binary.ts`: a version and, per platform
  and accelerator, a release file with its sha256. An engine already on the PATH wins.

**Download.** `src/runtime/model-preparations.ts` on the node owns every rule, and
`src/engines/model-preparer.ts` on the hub only decides who may start one:

| What happens | Download |
| --- | --- |
| A profile that runs at home is created, changed or enabled | starts at once, in the background |
| A model is used and is missing | starts; the use is answered `preparing` at once |
| The same after a file that was not the pinned one | none, also after a restart: only a save or an install tries again |
| The same after any other failure | waits 1 minute, doubling to 1 hour, then starts at the next use |
| An administrator installs a model | starts, or joins the one running, and waits for the outcome |
| The hub starts | nothing is fetched: engines start only where the model is already there, and on a node that did not answer when it registers its `ai-engine-runtime` |

- One download per model on a node, one model at a time. A file is `<name>.part` until its sha256
  matches, so a restart leaves no half file taken for a good one: the state is then `failed`,
  reason `interrupted`, and the next use starts over. What was left is removed before the room is
  judged.
- Removing a model ends its preparation at once, also while it waits for its turn or for the engine.
- A model without a pinned digest (one an administrator named by hand) is checked only for having
  arrived whole.
- Each node downloads its own engine and models, so it needs internet access. The hub never sends
  them: when the node cannot reach the address, the preparation is `failed`, reason `engine` when
  the engine was not there yet, else `network` or `http`, and waits as in the table.
  `model-distributor` is for detection models only.
- A model file can also be put in the models folder of the node (`<dataDir>/models`) by hand. A
  built-in model is `ready` when its files are there under their names and at their pinned size;
  their sha256 is not checked. Any other `.gguf` in the folder can be chosen as a file of the node
  and is used as it is. The engine is still needed: `llama-server` on the PATH, or the download.
- A node of a version without `ai-engine-runtime` is `needs-update` in the catalogue, `needsUpdate`
  in the list of nodes and `node-outdated` as the reason of a preparation, never just unreachable.
- `deleteModel` on a model that enabled profiles use answers `in-use` with their names and removes
  nothing; `confirm: true` removes it.
- `llm.generate` answers `ok: false`, `code: 'preparing'`, with `preparation.progress`. In
  `ai-assist` it is `unavailable`, reason `model-preparing`. A model that does not fit, or whose
  last download failed, is an `unavailable` that carries the reason in `preparation`.

## Choosing a local model

No code catalogue lists the models of an external LM Studio: a profile of kind
`openai-compatible` names a model id and a `baseUrl`, nothing more, so the
choice below is operator guidance, not a preset. (The managed catalogue in
`src/runtime/llm-model-catalog.ts` is only for models the runtime downloads
itself, each with a pinned URL and sha256.)

| | `qwen3-vl-4b` | `thinkingmachines/inkling-2-mini` |
| --- | --- | --- |
| RAM | ~3 GB | ~18 GB (26.4B, GGUF Q4_K_M, vision through the mmproj; ~17 GB RSS) |
| Speed | fast; fits the 8 s confirm budget | ~29 tok/s on a 32 GB Mac mini; ~15 s for one event summary (TTFT 1.5 s) |
| Vision | yes | yes |
| Reasoning | no | yes: ~345 of 402 output tokens in the measured run were thinking |
| Quality | good for yes/no and one-line answers | better on scene and package questions, summaries |

- **Latency-bound paths** (NC confirm gate, timeout 1-20 s, default 8 s; package
  confirm): `qwen3-vl-4b`. A reasoning model that thinks for 10-15 s times the
  gate out and the rule falls back to its `onUnavailable` choice.
- **Quality paths** (event and window summaries, package and scene questions,
  retrain annotation proposals): `inkling-2-mini`, with a generous `maxTokens`
  on the profile (4096 is the floor we use; the thinking is paid out of it, a
  small cap returns an empty or truncated answer) and a `timeoutMs` above 60 s.
  `reasoningEffort` on the profile lowers the thinking cost when needed.
- **RAM rule:** one at a time on a 32 GB machine (1.1 GB free with inkling
  loaded alone, 2026-11-24). A profile whose model is not loaded fails every
  call (`no-profile` / connection errors), so switching the loaded model means
  switching the default selectors too.
- Profile id convention for the Mac mini: `mac-lmstudio-<model>`
  (`mac-lmstudio-inkling2mini`).

## People (`ai-assist`) — [D1233](../../docs/decisions/adr-1233-a-person-asks-the-hubs-model-through-ai-assist-one-chosen-profile-a-stated-reach-and-no-text-kept.md)

The hub half also provides `ai-assist`, the surface an app a person runs uses
(`src/assist/`). It is a second door onto the same engine, not a caller of
`llm.generate`: `buildLlmProvider` hands back a `people` port that runs ONE
named profile once, with no redirect followed, no default chain, no guardrail fallback and
no retry, under a request id the hub mints.

- `assist-policy` is one config row: the ordered lists of Automatic, what each model may do in the
  home, what was allowed online, the bounds. Absent means the defaults, and the default lists no model.
- A row of before abilities (one profile, one online switch, `supportsVision` on the profile) is
  migrated by `abilities/migrate.ts`, the only place that reads the old fields
  (`old-policy-fields.spec.ts`).
- `assist-choices` is one row per person: the models they chose. One that is
  not offered now stays their choice and is marked (`notAvailable`); the hub substitutes nothing.
- `personal-ai-accounts` is one row per person and service, with the key in the keychain
  (`src/own/`, [D1320](../../docs/decisions/adr-1320-a-person-links-an-ai-account-of-their-own-and-only-their-conversations-use-it.md)).
  A call on one goes through `own-calls.ts`, asked with its person, and through no other path;
  `own-accounts-switch` is the administrator's switch, absent means allowed.
- `provider-accounts.ts` holds what is true of a provider and its key: the mark and the quota
  (`quota/`, free of any model type). Every call goes through `accounts.metered(client)`, so a new
  path to a model uses the assembly's client, never one of its own.
- Who may be asked, in which order, what a yes covers and what a quota does:
  `docs/architecture/ai-for-people.md`.
- A run writes one usage row with consumer `ai-assist` plus the person, the app
  id the app claimed and the verb. No text.
- `reach.ts` places every catalog type; adding a type without placing it fails
  `assist-reach.spec.ts`.
- Nothing on this path may log or store a prompt, an instruction, an answer or a
  vendor message. `assist-no-text.spec.ts` is the check; extend it when you add a
  way for a run to end.

- `POST /addon/ai/chat` (`src/assist/chat-*.ts`) is the conversation: the same
  runner and gates, streamed. `src/__tests__/fixtures/ai-chat-wire.json` holds
  one recorded run of every line and every refusal, written by the real route in
  `chat-fixture.spec.ts`. `chat-app-contract.spec.ts` holds the Chat app against the
  same route. A change to the fixture is a change of the contract: regenerate it with `-u` only when that is what you mean.
- The functions of a conversation ([D1290](../../docs/decisions/adr-1290-a-models-functions-are-light-mcp-reads-run-by-the-hub-as-the-person.md)):
  `chat-loop.ts` runs the turns, `home-functions.ts` one call and its bounds, `home-consents.ts` the yes for a model
  online, `home-free-answers.ts` which earlier answers hold nothing of the home, `chat-looks.ts` what the app shows. The addon holds no list of functions: it asks the hub which ones this
  person has. `client/llm-client.ts` is the only file that knows how a service words a call.

The gates, the reach rules, the bounds and the chat's wire are in
`docs/architecture/ai-for-people.md`.

## The Chat app (`src/rn-app`)

The Chat of the viewer, where one writes, adds photos and reads text: a React Native plugin (`docs/architecture/native-apps.md`) this addon builds into
`dist/rn-app/` and declares through `app-source`, on the hub only.

- **Declared by one flag.** `CHAT_APP_READY` in `src/app-source.ts` is `true`; set to `false`, `listApps` answers
  nothing. It needs a viewer that lets an app use the assistant: where `ASSISTANT_PAGE_LISTED` is off
  (`src/screens/settings/settings-pages.ts` there) the shell has no engine at all, neither the phone's nor the hub's,
  and every person reads "No assistant can answer here".
- **Limits.** `chat-limit.ts` tells the limit of a minute from the one of the day by how long it lasts, because the
  viewer does not hand on the hub's `limit`. The day starts again at midnight UTC, shown in the person's own time.
  Whether a limit has passed is judged by the wait alone, never by that midnight: the clock of a phone may be wrong.
- **The conversation goes through the shell's assistant** (`useKitAi`). Who answers, consent, limits and the choice
  of engine are the shell's; the app draws what the kit answers. It has no store, file or log.
- **What it asks the hub itself.** In `use-home-reader.ts`: `ai-assist.getChatLooks`, what was looked at in
  the home for an answer, `getHomeConsent`, whether the person's yes stands for one destination (`getAvailability` says
  which there are), `answerHomeConsent`, that yes for the online destinations shown, a no, or taking the yes back,
  `getChoices` and `setChoice`, who usually answers this person, and `home-change.answer`, the yes or no to one card. In
  `use-home-switches.ts`: the state of the switches it draws, and `switch.setState` for a tap on one. In
  `use-camera-pictures.ts`: `snapshot.getSnapshotLinks`, the signed link to the picture of one camera.
  `__tests__/privacy.spec.ts` fails on any other call, and on a store, a file or a log.
- **The model is apart from the screens.** `chat-model.ts` is a pure reducer (one run at a time, every event carries
  its run's id, a late one changes nothing); `chat-session.ts` joins it to the assistant and keeps its state outside
  React, so a second tap on Send finds the first one's run already there. The screens only draw. A redo that ends
  without a word puts the answer it was to replace back, and says why above the field.
- **An answer is a list of parts** (`AnswerPart`), so that something other than words can stand in one later. There is
  one kind today, `markup`: the Markdown the model wrote, which is also what is copied and sent back with the next
  message.
- **What was looked at in the home** ([D1290](../../docs/decisions/adr-1290-a-models-functions-are-light-mcp-reads-run-by-the-hub-as-the-person.md)):
  - **Read beside the answer.** Before a question goes to a service online, `chat-session.ts` asks once: that tells the
    hub this app can ask for the yes. It asks again while the hub's model writes, and once more after it. A run that
    began before this one (`ageMs`) has the same words and is not shown. A hub that says nothing changes nothing.
  - **Drawn from the hub's figures**, never from the model's words: `home-looks.ts` reads the answer field by field,
    `home-words.ts` says it in the person's language, `HomeResults.tsx` draws the four kinds of result (devices,
    values, table, pictures). A kind of a newer hub becomes "update the app". A name of the home is escaped before it enters a
    table, so it is never read as a link. What the hub could not read stands under the result, with the reason, also
    when there is nothing else to draw.
  - **A proposed change** ([D1294](../../docs/decisions/adr-1294-an-assistant-proposes-a-change-and-the-persons-answer-to-the-card-makes-it.md)) is a
    card under a finished answer (`ChangeCard.tsx`), made of the hub's data. Where it stands is in the conversation's
    state by its token (`CardState`). "Done" is said only after the hub said it. When a yes was not heard the card says
    that it may have been done and asks again: the hub answers a used token with how it ended.
  - **The pictures of the cameras** (`CameraPictures.tsx`) stand above the words. The answer names the cameras only; the
    app asks the hub for each link as the person, accepts nothing but a path of that hub, and holds it in memory while
    the chat is open. No link is asked for a second time by itself: a picture that failed offers "Load again".
  - **The switches of the devices card** act at once. Their state is read again every 10 seconds, in one call for the
    whole conversation, only while there is a switch in it.
  - **The question about the home.** The kit has no word for it and answers `error`; the app then asks the hub why, asks
    the person, tells the hub, and sends the same message again, once. An answer given after Stop sends nothing.
  - **The yes is seen and taken back in the app's settings** (`HomeYesRow.tsx`, `use-yes-sheet.tsx`): to whom the data
    may be sent, what is sent, how long the yes holds, "Stop sending". A hub that does not answer is said as that, never
    as "no yes was given". An answer written without a part of the home says so above who wrote it (`homeLeftOut`).
- **Photos** go through the kit (`useKitImages`), looked for by its name (`photo-kit.ts`): a viewer without it shows no
  button. The shell shrinks each photo and takes its place and other details out before the app has it; the app holds
  ids, never bytes.
  - `photo-desk.ts` says how long one lives: it is kept once the chat that names it is saved, and removed with that chat,
    when taken back, or when the app is left without sending. One that is gone stays in its place with the words for it,
    and is not sent again, because the hub refuses a run that names it.
    One the phone could not keep is logged (only how many) and its message says so: it is still drawn
    and sent until the viewer is started again, which deletes it. One that cannot be read when it is to be sent is named by its place.
  - `photo-eye.ts` names who looks at them when the model of the chat cannot, and the list of who answers says it on
    each such model; with nobody to look, `chat-pick.ts` makes them unavailable. The yes for a service online is the
    shell's own sheet. Four photos at most in one conversation, the hub's own limit: `AddSheet.tsx` says when it is
    reached.
- **Markdown is read and drawn by the app itself** (`markup/`), with no dependency and nothing of the kit above its
  `hostApi`. `blocks.ts`, `inline.ts`, `href.ts` and `table.ts` are pure; the `.tsx` files only draw. The instructions of
  the chat (`chat-instructions.ts`) allow Markdown and forbid HTML and pictures, but nothing relies on the model obeying.
  - **Only the last block can change while an answer grows.** A line that may still become something else (`#`, a fence,
    the names of a table) is held back until it is decided. The finished blocks are therefore not drawn again, and the
    growing one at most ten times a second (`use-paced.ts`). `blocks.spec.ts` checks it on every prefix of an answer; a
    new construct must keep it true, and must read a text in a time that grows with its length alone ("soon done").
  - **Nothing in an answer is loaded or opened by itself.** HTML stays the text it is, except `<br>`; a picture and a
    formula stay as written. Only `http`, `https` and `mailto` addresses on the short list of `href.ts` become links, the
    others stay as written; a tap shows the host and the whole address before anything opens. `privacy.spec.ts` fails when a source names something that loads
    or draws an address.
  - **A table** is a grid when each column has room, else it scrolls sideways and opens on the whole screen
    (`TablePage.tsx`), where it can be searched and copied as tab-separated text. The app has one toolbar at a time: the
    opened table puts its own in place of the chat's. What is open belongs to one chat (`use-answer-pages.tsx`).
  - **A screen reader goes from block to block**: a heading is a heading, a row is read as "column: value", and each
    block has the actions of the answer.
- **Leaving ends it.** The app does not use `useKitKeepFrame`: closing it unmounts the screen, which stops the run and
  forgets the conversation. So does signing out or another person, also in a frame that stays mounted
  (`use-person-gone.ts`). The limit: the kit names no person, so the app watches the kit's per-person store, which is
  also another one while the hub's saved address is replaced. That is rare, and the chat of the same person is then
  forgotten too.
- **A long chat.** Finished exchanges are memoised: typing and a growing answer draw only what changes, so the actions
  given to them must not change (`use-stable.ts`). The last 40 are drawn, the earlier ones behind "Show earlier
  messages". Opening them keeps the message being read where it is. A phone does it
  itself (`maintainVisibleContentPosition`, after the layout: Android would run a `scrollTo` of ours before it), so the
  messages must stay direct children of the scroller and the button the first one. On the web `use-follow.ts` moves the
  view, unless the browser already kept the place. What is sent is bounded by the kit, which leaves out the oldest messages and says how many.
- **Who answers.** While an answer is written the line names the engine of that run; a choice changed meanwhile is for
  the next message. Try again looks again at who can answer, and says why above the field when nobody can.
  - **A chat keeps who it was given.** `chat-pick.ts` holds the pick: Automatic, or a model by the id the kit and the hub
    share, never made or read here. The line above the chat opens the list for that chat (`use-pick-sheet.tsx`); the
    settings (`UsualRow.tsx`) say who answers the new ones, which the hub keeps. The first question fixes the pick of a
    chat, and it is kept with the chat and its `conversation`. A model that is gone stays the pick, and nobody answers in
    its place. While the hub has not said who usually answers, no model of the hub is asked. The hub does not keep "this
    device" as the usual one: it can be picked for one chat only.
  - **On a viewer older than host API 36** (`chatChoices` is missing) there is no list: no pick and no conversation is
    passed, and the line opens the assistant's settings on a phone.
- **`hostApi` 29 is the lowest that fits**: every kit export the app uses is there, and `chat` of `useKitAi` is missing
  at 28. Using a newer export raises the number here, in `CHAT_HOST_API` and in the text of `kit-parts.ts`.
- **The specs steer a fake assistant** (`__tests__/host-stubs/fake-engine.ts`); the pictures of the app use the same one.
  `plugin-bundle.spec.ts` builds the bundles and runs them as the viewer does, on a host with only what the app may use.

## Testing

`runTestChatStream` takes every seam as an injected dep (`TestChatStreamDeps`),
so the whole decision tree — including all three timeouts, under fake timers —
is testable without a hub, a camera or a model. The chunk-boundary tests in
`chat-completions-stream.spec.ts` are not ceremony: a parser that assumes one
frame per read works perfectly on localhost and corrupts the first answer that
crosses a slow link. Use
`createTestLogger()` from `src/__tests__/support/logger.ts` when the assertion is
about a log line — the no-op `makeTestLogger()` cannot prove a drop was reported.

## Apple Foundation Models (`apple-foundation`) — [D639](../../docs/decisions/adr-0639-apple-foundation-models-runs-as-a-supervised-child-behind-llm-runtime.md)

A prebuilt Swift helper, `native/afm/dominevo-afm`, run by THIS node's
`ai-engine-runtime` as a supervised child on darwin only (`src/runtime/apple/`).
Line-delimited JSON over stdio; the Swift source and `afm-protocol.ts` are one
contract and change together.

- **The binary is committed and shipped (`files`).** A Mac node may have only
  the Command Line Tools with an older SDK, so it never compiles. Rebuild with
  `npm run build:native` on a Mac with SDK 26+. `dominevo-afm.source-sha256`
  and `dominevo-afm.binary-sha256` stamp the source and the binary it produced;
  `afm-binary.spec.ts` fails when either moved, and checks the PACKED tarball
  carries the binary at 0755.
- **The child's stdin has an error listener, always.** EPIPE into a dead helper
  is otherwise an uncaughtException that exits the whole `ml` runner. A probe
  timeout or 3 generation timeouts in a row kill the helper (it is wedged), and
  that kill counts against the crash bound.
- **Availability is a mirrored slice with four states** — a read never waits
  on a probe, a probe that did not answer is `unknown` (never unavailable), and
  only static facts (not darwin, Darwin < 25) gate a generation. The helper
  checks Apple's own availability on every call.
- **Only a GENERATION reply proves the helper alive** for the wedge count; a
  cancel ack or probe reply comes from its reader thread even while every
  generation is stuck.
- **Cancel is streamed.** `respond(to:)` ignores cancellation until the answer
  is complete (16 s measured); the helper streams and checks per snapshot.
- **A guardrail refusal is `refusalSource: 'guardrail'`**, logged on the node
  and on the hub. The hub falls back to the caller's next profile ONLY when the
  caller named none — an explicit `profileId` (and the instance Test) gets the
  refusal, never a silent re-send to a cloud default. Apple refuses
  surveillance-framed prompts in 0.1 s; describe events, not cameras.
- **Text only.** Images are refused (`unavailable`) until a helper built with a
  macOS 27 SDK reports `imageInput: true`; the `pictures` ability is what
  the node last reported — never taken from the form. Intel Macs are
  `unsupported-platform`.
- **The hub never awaits a node's Apple state on a dispatch or read path.**
  `AppleNodeMirror` (`src/apple-node-mirror.ts`) is read synchronously and
  refreshes itself in the background; it asks only nodes the capability
  REGISTRY lists, each under a 5 s deadline (the registry read itself under
  3 s; a failed or empty-entry read changes nothing and backs off a period). A
  node is offline only after TWO answered reads without it — one absence is a
  runner re-registering, re-checked within seconds. The first version awaited a live
  nodePin inside every vision call: with the Mac offline that is a 30 s
  discovery wait on every notification gate, cloud profiles included.
- **A cancel can arrive before the call registered** (it was still in its
  budget check); the hub keeps a short tombstone, as the node does. Identity/biometric
  consumers are refused before dispatch (Apple acceptable use).
