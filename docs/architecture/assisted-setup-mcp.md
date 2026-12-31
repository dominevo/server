---
title: Assisted setup and troubleshooting with the public MCP (user guide)
last-verified: 2026-12-29
applies-to:
  - packages/cli/src/mcp/setup-register.ts
  - packages/cli/src/mcp/debug-report.ts
  - packages/cli/src/mcp/report-issue.ts
  - packages/cli/src/mcp/report-scrub.ts
  - packages/cli/src/mcp/report-environment.ts
  - packages/cli/src/mcp/report-recipes.ts
  - packages/cli/src/mcp/api-tools.ts
  - packages/cli/src/mcp/catalog-tools.ts
  - server/backend/src/api/core/mcp-tools.router.ts
covers:
  - packages/cli/src/mcp/setup-*.ts
  - packages/cli/src/mcp/get-started-prompt.ts
  - packages/cli/src/onboarding/**
  - packages/cli/src/host-check/**
  - packages/cli/src/commands/host-check.ts
  - packages/cli/src/mcp/debug-*.ts
  - packages/cli/src/mcp/client-logs.ts
  - packages/cli/src/mcp/configure-node-detection.ts
  - packages/cli/src/mcp/node-detection-plan.ts
  - packages/cli/src/mcp/configure-camera-functions.ts
  - packages/cli/src/mcp/camera-function-authorities.ts
  - packages/cli/src/mcp/report-*.ts
  - packages/cli/src/api-catalogue/**
  - packages/develop/src/mcp/api-catalogue.ts
  - packages/develop/src/mcp/api-call-gate.ts
  - packages/develop/src/mcp/mutation-gate.ts
  - packages/develop/src/mcp/api-call-policy.ts
  - packages/develop/src/mcp/secret-heuristics.ts
---

# Assisted setup and troubleshooting with the public MCP

A user guide for the tools of `dominevo mcp` (D974) that help an assistant set a
hub up, find out why something misbehaves, and report it. The operator-language
version is on the public docs site ("Assisted setup and troubleshooting with the
MCP"). Toolsets: `setup` needs no login, `ops` reads a hub, `configure` and
`support` write or draft, and every write is two steps (D836).

## How a write works

Every tool that changes something, or files something, is called twice. The first
call carries no `confirm_token` and changes nothing: it returns the diff (or the
whole draft) and a one-shot token bound to the exact arguments. The second call,
with the SAME arguments and the token, acts. A different argument, an expired
token (5 minutes) or a reused token is refused and a fresh first call is needed.
The server must run with `--allow-mutations`. A credential that is not admin-scoped
is refused before any read or write.

A token also belongs to who previewed: the hub address and the user name of the saved
login (`confirmationCaller`). A call from another login or to another hub is refused. This
holds for every two-step tool that works on a hub, the hub's own catalog tools and
`report_issue` included. The support drafts also work without a session: a draft previewed
with none is confirmed only with none.

A tool can state the state its preview rests on (`DryRunOutcome.basis`): then the state is
read again at the confirmation, and a difference is refused with what it looks like now,
instead of applying a change nobody previewed. `execute` compares the read it writes from
in the same way (`ConfirmedPreview.requireUnchanged`), so a change that lands between the
first check and the write is refused too. Only `configure_node_detection` and
`configure_camera_functions` state one.

A read that failed is `null` (or `lines: null`) with its reason in `unavailable`,
never `0` or an empty list (D393).

## Hub tools come from the hub's catalog (D1206)

The tools that read or change a hub are not written into the CLI. A hub method
that is a tool declares `mcp: { tool, effect, toolset }` beside itself in its
`*.cap.ts`; the hub serves them from `mcp.listTools`, filtered to what the
signed-in caller may use, and the CLI lists them at start and calls the backing
method generically (a write is still two steps). `hub_tools` shows what was
loaded. A write tool's first call also reads the thing it would change (`current`),
and is refused if that is not there. Against a hub that does not serve the catalog
(or refuses this login, or cannot be reached) the CLI starts with only its local
tools and prints one line saying which and why; update the hub or sign in again.

A tool that also declares `data` is of the light set: a read with a plain name,
at most three flat arguments and a short answer (`home_devices`, `home_active`,
`home_batteries`, `home_events`, `home_weather`, `home_calendar`, `home_energy`).
MCP clients see them among the `ops` tools; the Chat app offers the same ones to
the model a person talks to (`docs/architecture/ai-for-people.md`).
The light tools with the effect `propose` (`home_switch`, `home_cover`,
`home_temperature`, `home_run`) are for that app alone and are not in `mcp.listTools`:
they answer a card a person has to confirm there (D1294). A read whose answer is a
card of that app declares `appOnly: true` and is left out of the list as well
(`home_camera`).

## The tools

### Getting started (`setup`, no login)

| Tool | What it does | Ask the assistant |
| --- | --- | --- |
| `setup_about` | CLI and server versions, supported hosts | "Which Dominevo version is current?" |
| `setup_host_check` | Inspects the machine the MCP runs on (same report as `dominevo host-check`): GPUs by vendor (NVIDIA through the `nvidia` / `nvidia-legacy` images), NPU, Coral, container or LXC; the image tag and the device flags for docker run, Compose, Unraid and a Proxmox LXC. Read-only, nothing sent | "Which devices should I pass to Dominevo on this machine?" |
| `setup_install_guide` | Interview, then the official template for docker-compose / docker / unraid / proxmox-lxc / macos-desktop | "Help me install Dominevo on Unraid." |
| `setup_discover_hubs` | Hubs on the local network | "Is there a Dominevo hub here?" |
| `setup_connect` | Does the hub answer, is its CA pinned, is there a session | "Connect to my hub." |
| `setup_add_node` | Guide to add an agent; the operator types the six pairing digits on both screens, the tool never confirms one | "Add my Mac mini as a node." |
| `setup_login`, `setup_login_wait` | Sign in by browser approval, no password | "Log me in." |
| `setup_feasibility` | Before any install: the host-check facts plus a PROVISIONAL sizing for a camera count, from the sizing constants of the docs. Says hub-only, hub plus agents, or not a hub; invents no figure for hardware nobody measured, and offers the hardware-report link there | "Can this machine run 8 cameras?" |
| `setup_core_addons` | The core addon groups of the docs, each configured / installed / missing / failed / suggested / not-needed / unknown, with the exact next action. TURN and the tunnel are judged without reading a credential | "Which addons do I still need?" |
| `setup_wizard` | START HERE. The steps of the get-started page, in its order, each done / missing / suggested / not-needed / unknown, and the next step with its actions (the tool to call, or the manual instruction when no tool is served). Works with no hub: the next step is then feasibility or install. Shows the measured capacity verdict once the node benchmark ran | "What is left to set up?" |

### The API fallback (`ops`, a hub login)

When no curated tool does the job, the assistant has the same freedom the developer
session has, through the generated API catalogue (every hub method with tier, kind,
description and input schema): `api_search` (free text), `api_describe` (one method),
`capability_describe` (what a capability exposes and who provides it on THIS hub),
then `api_call`. A query runs at once at the logged-in user's tier; a mutation is
two-step like every other write (preview of the method and the input, then the token).
`api_call` refuses a path that is not in the catalogue, a subscription, an input
carrying a credential (a secret-looking KEY at any depth — password, pass, pin, otp,
auth, jwt, cert, key, session, ssh, a bare `code` on an auth-like method — or a secret
looking VALUE: `scheme://user:pass@`, a JWT, `Bearer …`; the catalogue has no per-field
secret marker for cap inputs, so this is a deliberately wide heuristic), and a method
that mints or reveals credentials. Query results are redacted by the same keys and
values. A query runs unconfirmed only when the live catalogue AND the snapshot shipped
in the CLI both say `query`; any disagreement is a refusal.

Every catalogue MUTATION is classified in `packages/develop/src/mcp/api-call-policy.ts`,
a reviewed source file (the live catalogue is a remote document and can never make a
method callable). The classes:

- `callable`: a small set of reversible configuration (notification rule toggles,
  snoozes and mutes, automation enable/disable, tags, places, device aliases, UI layout
  state), runs through the confirm token. The preview shows the WHOLE input the token
  binds; an input too long to show whole is refused.
- `curated:<tool>`: a public tool already owns it; the refusal names it. The methods behind
  `configure_node_detection` and `configure_camera_functions` are here too: the generic call
  is refused as operator-only, because it writes with no preview of the consequence.
- `operator-only`: the admin UI or CLI.
- `blocked`: never, whatever the token: physical actuation, credentials and accounts,
  remote code, certificates and the mesh, storage and footage, software lifecycle.

A mutation in none of them is refused (default deny), and the guard
`check-api-catalogue-classified` fails the day a new one lands unclassified, when a
`callable` or `curated` entry names a path the catalogue no longer has (a rename would
otherwise quietly turn a tool off), and when a `callable` entry sits in a blocked router.

**Silencers and scope-shifters stay callable, with a preview that says what they do.** A
mute, a snooze, a disabled rule or automation, do-not-disturb, a device's tags or
location, a rule's tags, a tag rename and the home place look harmless as `method +
input` but change what the household hears or which rules apply. Their dry run carries an
`effect` sentence computed from the input AND the state read from the hub: "camera
<name> will send NO notifications until unmuted", "ALL notifications snoozed until
<time>" (plus "for EVERYONE" when global), "rule <name> stops firing", "automation <name>
stops running", "do-not-disturb ON: no notifications", "camera <name> loses tag X; rules
that select on X: <names>", "home location changes to <lat,lon> (was ...)". When the
current state cannot be read the sentence says so ("its current state could not be
read: ..."); it never degrades to "will call X". Notification rules have no tag selector
field, so "rules that select on X" is a mention match over each rule's definition. The
sentence describes the state AS OF THE PREVIEW; it is recomputed at execution. Both are
written to the local audit sink (`effect shown: ...` at the dry run, `effect now: ...` at
the execute, with a `DIFFERS from the preview` note when the two differ), so the audit
records what the operator saw. A location or tag given by id is stated by id when its name
is not resolved; an input the reader does not understand is stated as unknown, never left
without a sentence (a spec lists every silencer path and each input variant). Hiding an
accessory's child device has its own line. There is deliberately NO hub-visible trace of a
change made through an MCP client: the local MCP audit is the trace. The alarm
(`configure_alarm_set`, arm and disarm) is a curated tool and is unchanged. Errors and the audit line are redacted by the same value patterns as the
input scan, because a hub error can echo what was sent.

The catalogue comes from `scripts/gen-api-reference.ts`. The CLI bundles a snapshot
with input schemas (`packages/cli/src/api-catalogue/`, no output schemas, for size) and
prefers the full one served by the docs site for the hub's own server version
(`https://dominevo.app/api-catalogue/v1/<version>.json`, `latest.json` when the version
is unknown). `--full-out <file>` on the generator writes that full document. The guard
`check-api-catalogue-descriptions` pins the methods that still have no description.

### Where the steps come from

The steps, their actions in both renderings, the core addon groups and the
sizing constants are NOT in the CLI: they are frontmatter of the public
get-started pages, published as `/onboarding/v1/manifest.json` (D1077). The MCP
reads that document live (3 s timeout, cached an hour) and falls back to the
snapshot bundled in the package (`packages/cli/src/onboarding/manifest.snapshot.json`,
refreshed with `npm run onboarding:sync`); the higher `revision` wins and the
answer says which one it used. `dominevo mcp --no-docs-fetch` never leaves the
machine for it. What stays code is how a step is judged
(`packages/cli/src/onboarding/evaluators.ts`): a step the docs added after this
CLI was built is `unknown` with "update the CLI", never guessed.

The server also sends `instructions` and a `get-started` prompt that both say
one thing: call `setup_wizard` first, and again after each step.

### Devices, exporters, rooms and camera links (`configure`, after your yes)

An assistant may add devices, create an exporter, place devices and link devices to a
camera. Each write is two steps: the tool shows what it would do in plain words, and only
after you said yes is it confirmed.

| Read | Write | What it does and refuses |
| --- | --- | --- |
| `configure_list_adoption_candidates` | `configure_refresh_adoption_candidates`, `configure_adopt_devices` | Adopts the devices you picked by id, at most 20 per call, never "all". An id the integration does not offer refuses the call; one already adopted is skipped and reported. A candidate list that cannot be read is an error, never an empty list, and a list longer than one read says it was cut instead of claiming an id is not offered. The refresh REFUSES while auto-adopt is on for that integration (the admin UI's refresh would adopt every new device with no preview): read the list instead, or turn auto-adopt off in the admin UI. |
| `configure_list_exporters` | `configure_create_exporter` | Creates an instance of a device exporter (Alexa, Google, ONVIF, HomeKit). It refuses a value for a password or token field and a form that REQUIRES one: the credential and the account linking stay with you, in the admin UI. A field counts as a secret only by its field type in the addon's form (a password field, or one marked secret), never by its name. If the exporter was created but could not be switched on, the error names its id and says it exists, so a retry does not create a second one. |
| `configure_list_areas` | `configure_place_device`, `configure_place_area` | Places a device in a zone or room by name, or moves a room under a zone. An unknown name is refused with the closest existing names; making an area needs an explicit create input shown in the preview. Moving a device moves its child devices too, and the preview says how many. If the area was created and the placement then failed, the error says the area exists and the device is not placed. |
| `configure_get_camera_links` | `configure_link_devices` | Links or unlinks devices on ONE camera by id (at most 20 each way). Only what you named is linked: a container is refused and its linkable children are listed, and a shared location links nothing. Unlinking turns off the device's tracked events, as the camera page does; a show/hide-in-notification choice stays stored (the camera page leaves it too) and the preview says so. If someone else edited the camera's links while the change was applied, nothing is written and you are asked to preview again. |

Not offered to an assistant: removing devices, releasing an adoption, deleting an
instance, deleting an area, unlinking an account. Each write is a narrow method on its
capability, and the hub enforces that method's rules (what it accepts, what it refuses), so a client cannot widen the tool. The wait for your yes is not enforced there: the confirmation token lives in the MCP process (`packages/develop/src/mcp/mutation-gate.ts`), so it holds for a client that goes through that process.

### Switching detection and camera functions (`configure`, administrators only)

Both tools read when they get only the id, and write in two steps. Their token is bound to
the state they previewed.

| Tool | Input | What it does and refuses |
| --- | --- | --- |
| `configure_node_detection` | `nodeId`, `devices` (device key to on/off), `detect` (the detection role), `allowNoDetection` | Switches inference devices of a node on or off, and its detection role. The preview shows the state before and after and names the cameras that lose detection or move. `setAgentInferenceDevices` replaces the whole map, so the stored map is read again and only the asked keys change: models, weights and limits stay. It refuses to leave the cluster with no detecting device unless `allowNoDetection` is true. When a device or the role goes off the other nodes are read, and one counts as detecting only if the hub's verdict says so: not if it did not answer, and not for a device that is off, even when the same call switches it on. The node being changed is taken as possibly detecting while its role is on and it has a device switched on (usable, reported or not) or an available CPU to fall back on. A change of the detection role, of a device, or of the cameras that would leave the node asks for a new preview. A write that got no answer is reported as not confirmed, with what was not attempted. |
| `configure_camera_functions` | `deviceId`, `functions` (function id to on/off) | Switches the functions of a camera (the camera itself, detection, privacy mask, audio, audio analysis, event saving, recording, notifications). Each write goes to the authority the function names (D62); the tool stores nothing. The preview says in words what stops, recording first of all. A function the camera does not have, or whose state could not be read, refuses the whole call with the reason. A preview that takes the privacy mask off starts with what becomes visible and recorded, and recording switched on for a camera that is off promises nothing until the camera is on. The recording schedule is part of the previewed state. A write that got no answer is reported as not confirmed, and the functions not attempted are listed. |

A present state that cannot be read is said, and nothing is applied: it is never taken as
"none" or "off". If a change of several writes stops half way, the answer names what was
already applied.

### Reading and applying a setup area (`ops` reads, `configure` applies)

| Read | Apply | What it covers |
| --- | --- | --- |
| `setup_locations` | `configure_setup_locations`, `configure_setup_location_create` | Storage locations by class, mode, occupancy, drain. Refuses a change that leaves a class with no writer. The create refuses an undeclared type, a second location of a single-location type and a root equal to or nested in another root of that type on that node, then probes the path before creating. |
| `setup_recording` | `configure_setup_recording` | Per-camera recording config, derived mode and retention, a proposal for cameras that record nothing. |
| `setup_streams` | `configure_setup_streams` | Native and derived streams, high/low slots, live fps / bitrate / IDR. A slot change restarts that camera's detection. |
| `setup_benchmark` | `support_benchmark_run` | Benchmark status, accelerators, devices without a measured latency. The run loads the node. |
| `setup_pipeline` | `configure_setup_pipeline` | Detection placements and the auto-tune plan; the apply is refused when the plan changed (`planHash`). |

Examples: "Check where my recordings go and propose a layout", "Why does camera 12
record nothing?", "Put the main stream on the high slot of camera 12". The
assistant reads first, shows the proposal, and only applies after you said yes.

Capabilities used: `storage.listLocations`, `listLocationDeclarations`,
`listDrainProgress`, and `integrationInstances.updateInstance` for the state of a location; `recordingArchive.getDeviceConfig` /
`setDeviceConfig`; `pipelineOrchestrator.getCameraStatuses`;
`streamBroker.listAllCameraStreams`, `listAllProfileSlots`, `getBrokerStats`,
`assignProfile`, `unassignProfile`; `pipelineOrchestrator.getNodeBenchmarkStatus`,
`listNodeBenchmarkResults`, `getNodeInferenceDevices`, `getPipelineAssignments`,
`planAutoTune`, `applyAutoTune`; `platformProbe.getHardware`; `deviceManager.listAll`.
No capability lists the disks of a node that no location points at, so a location
proposal only works from volumes locations already sit on, and says so.

### Finding out what is wrong

`debug_report({ deviceId?, issue?: 'stream'|'detections'|'ui'|'media', since? })` is one
read-only bundle: server and addon versions on every node; for a camera its streams
(slots and derived streams with fps / bitrate / IDR / subscribers), the churn in the
window found in logs tagged with the `deviceId` (profile-slot changes, detection
restarts, derived-feeder respawns, per derived stream), recent tracks with media
presence per kind and the thumbnail URL the viewer requests, and the viewer's own
lines. A missing thumbnail or keyFrame is flagged only for a closed track. Ask:
"Camera 12 stutters in the live view, what do you see?"

`migrations_status()` reads the boot-time migration ledger (`migrations.listLedger`,
`listPending`) and the addon roster: counts per owner (applied / failed / blocked /
held / pending), the error text of every failed migration, what each failed one
blocks (the transitive `dependsOn` chain), and the runners parked `refused` with
"no addon of this runner could start" (`addons.list` `process.state`, D877). Applied
rows are counted, not listed; a read that failed is `null`, never "none". Hub
runners only.

`media_storage_check({ cameraOffset?, cameras?, tracksPerCamera? })` answers "empty
thumbnails": every `eventMedia` / `galleryMedia` location, and any other location a
media row names, with its mode (D385), masked roots, volume readability and bytes
held (D388), and the stored media rows and bytes that name it
(`pipelineAnalytics.getMediaLocationCensus`: one aggregate per location, plus one
covering-index scan, O(rows), for the total; D447). The tool asks the census for
EVERY location id the hub lists, in chunks of 50. Findings: rows on a location that
no longer exists (judged only when every location was asked; a chunk that failed or
more locations than one report asks about make it `location-gone-unknown`, never a
problem), rows on a disabled, draining or read-only location, and legacy rows no
location can claim. A bounded sample of recent tracks per camera (12 cameras a
page, 6 tracks each, `nextCameraOffset` to continue) shows whose thumbnail /
keyFrame resolve in the media index. Roots and the migration error / refused-runner
text are masked in the tool itself (`path-mask.ts`: first and last path segment,
UNC host, URL and `user:pw@host` gone), not only by `report_issue`. Both tools are
in the `report_issue` recipes below.

`client_logs({ since?, deviceId?, scope?, level?, user?, platform?, appVersion?, sessionId?, limit? })`
reads the viewer app's own log by tag; see "The viewer app's own log" in
[logging.md](logging.md). Ask: "What did the phone app log when I opened the
playback of camera 12?"

### Reporting it: `report_issue`

`report_issue({ kind, title, description, deviceId?, since? })` drafts a GitHub
issue for `dominevo/server` and files it only after you read the whole text.

`kind` is one of `streams`, `media-thumbnails`, `ui`, `notifications`,
`remote-access`, `pipeline-detection`, `recording-storage`, `integration`, `other`.
It picks the logs (`report-recipes.ts`, data a spec asserts):

| kind | Logs read |
| --- | --- |
| `streams` | `debug_report` stream state, stream-broker warnings (this device), viewer `live` scope |
| `media-thumbnails` | viewer `events:media` scope, pipeline-analytics warnings (this device), `debug_report` issue `media` (track media only), `media_storage_check`, `migrations_status` |
| `ui` | viewer warnings, admin-ui and local-auth warnings, device view |
| `notifications` | notifiers and smtp warnings, the `matched NO rule` lines |
| `remote-access` | tunnel, cloudflare/static TURN, tailscale, remote-access orchestrator, webrtc warnings; viewer `live` |
| `pipeline-detection` | `debug_report` detections, orchestrator / detection-pipeline / runner warnings |
| `recording-storage` | recorder, storage orchestrator, filesystem and remote-storage warnings, `media_storage_check`, `migrations_status` |
| `integration` | HomeKit, Alexa, Google, Matter, Home Assistant warnings, `migrations_status` |
| `other` | hub errors, viewer errors, `migrations_status`, `media_storage_check` |

An addon identical on several nodes is one table row listing them. Each section holds at most 20 lines of 240 characters, repeats folded with a count.

**The review flow.**

1. First call: nothing is filed. The answer is the FULL markdown (title, what
   happens, environment, logs), the redaction counts ("redacted: 12 IPs, 3 tokens
   …") and a `confirm_token` bound to the arguments AND to the sha256 of that exact
   text. The tool description tells the assistant to show the markdown to you in
   full and wait for an explicit yes.
2. You edit: the assistant calls again with the new title or description. That is a
   new draft and a new token; a token never files text it was not issued for, and
   the execute step files the text the dry run showed, not a rebuild.
3. Second call with the token: runs YOUR `gh issue create -R dominevo/server
   --title … --body-file <0600 temp file>` (the file is removed afterwards). It
   never uses a token of ours. Without `gh` or a sign-in, or when `gh` fails, the
   answer is a prefilled `https://github.com/dominevo/server/issues/new?title=…&body=…`
   link, cut at a line boundary to 6,500 characters with a note; nothing is filed.

**What is sent.** The Environment is built only from an allow list
(`report-environment.ts`), never by dumping configuration: a position label per
node (`node#1`, never its id or name), whether it is the hub, platform and arch, the
server version, the node count; for a fixed list of critical addons (Cloudflare
tunnel, TURN, Tailscale, remote-access orchestrator, notifiers, HomeKit / Alexa /
Google / Matter / Home Assistant, recorder and storage, pipeline and orchestrator,
stream broker, webrtc) the installed version and a state (`installed` <
`configured` < `enabled` < `running`, plus the runner's own word); the viewer app
version when a viewer line carried it; a device as `device#<id>` and its type word.
`configured` is only "this addon holds a saved value": the values are dropped in
the read. A version or word that does not match a strict shape is shown as `unknown`.

**What is not sent.** Every string, including the logs, passes the scrubber
(`report-scrub.ts`), which counts what it removes: bearer / JWT / `csa_` / API-key
shapes, `secret://` markers, `password` / `token` / `key` / `user` values (query
and JSON), URLs (only the path shape stays, ids become `:id`), RTSP credentials,
emails, MACs, every IPv4 and IPv6, hostnames, `/Users/<x>` and `/home/<x>`, and
every device, camera and node name known to the hub (replaced with `device#<id>`
or `node#<n>`). The counts are part of the draft. Nothing is posted anywhere else:
no comment, no second issue.

Specs: `report-scrub.spec.ts` (every shape, counts), `report-issue.spec.ts`
(allow-listed environment, per-kind recipe, gate, `gh` fake, link fallback).
