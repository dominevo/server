# @dominevo/mcp-develop

> **The standalone server is retired.** The tools ship inside the CLI:
> `npm i -g dominevo`, then
> `claude mcp add dominevo -- dominevo mcp --toolsets develop`.
> This package stays as the library behind that toolset
> (`registerDevelopTools`); it no longer has a binary.

Tool registrations for Dominevo plugin authors; they wrap `@dominevo/develop`.

## Workspace tools

Operate on the local Dominevo workspace only (no hub): `list_addons`,
`get_addon`, `list_capabilities`, `get_capability`, `who_provides`,
`list_examples`, `find_example`, `validate_addon`, `scaffold_addon`,
`scaffold_cap_stub`, `extend_addon`, `list_skills`, `get_skill`.

`addon_gate` runs the repo gate on an addon in its own repository (`root`), and
with `hub` also reads that hub's server version through the saved login session
(read-only on both).

## Analysis tools (read-only, hub)

Both answer with a structured result and a `report` field: issue-ready markdown (problem, timeline, findings, verdict, what could not be determined) with chronological server log excerpts (timestamp, node, addon, device tag), capped per event. They report facts and never propose a change. They use the hub's public API only, through the `dominevo login` session; the log and notification-rule reads need an admin login, and when one is refused the report says "not available from the hub API" with the reason instead of leaving the section empty.

| Tool | What it answers |
| --- | --- |
| `track_funnel` | For one camera (id or name) over 1-7 days, or around a local time / notification id: which motion and detection events became tracks and which did not, per-class counts, the recorded birth-decision suppression reasons, gate pass rates, media completeness, and a drill-down of one event. Hub methods: `deviceManager.search`, `pipelineAnalytics.{getEventDensity,getMotionEvents,getObjectEvents,listBirthDecisions,listRecentTracks,listTrackMedia}`, `pipelineOrchestrator.getCameraStatus`, the two `getDeviceSettingsContribution`, `notificationRules.{getHistory,getRule}`, `logs.{sources,query}`. |
| `occupancy_audit` | Why did a zone's occupancy flip, and was it real? Per flip in the window: the time, the notifications it fired (from the outbox record ids; an edge no rule listens to is read from the 5-minute series and marked bucket-accurate), the parked-object registry events (promotion, retirement cause, absent reads, strike age), the tracks overlapping the zone, and a verdict (`occlusion`, `registry-churn`, `short-track`, `registry-promotion`, `likely-real`, `undetermined`) with its evidence and what was missing. Hub methods: `zones.listZones`, `zoneAnalytics.getCurrentSnapshot`, `notificationRules.{getHistory,listRules}`, `pipelineAnalytics.{readLongTermSeries,listTracks}`, `logs.{sources,query}`. What the API does not expose is listed in the result under `notAvailable`. |

## Track review tools

Find tracks whose class is wrong and curate them into the re-training set. The
procedure, the signals and the verdict vocabulary are in the `track-review`
skill (`get_skill track-review`).

| Tool | Hub access | What it does |
| --- | --- | --- |
| `track_review_triage` | read | Rank recent video tracks by how likely the class is wrong; returns suspects with features, `cameraName` and `inTraining` (suspects already in the retrain corpus are skipped, counted in `skippedInTraining`, unless `excludeInTraining: false`) and a random control sample of non-suspects. `few-observations` is not evaluated here (slim rows carry no positions); `signalsNotEvaluated` says so. Walks the hub one camera at a time (1000 rows/page), bounded at 20000 tracks or 60 s; a partial read is announced in the first text block and in `fetched.truncatedBy`. |
| `track_review_frame` | read | The best clean frame of one track as an image (size-bounded) plus its features and trajectory envelope. Prefers a whole-scene frame; on a thumbnail-crop fallback the envelope is withheld (`imageSpace: crop`) with a warning, since its full-frame coordinates do not map onto the crop. |
| `track_review_plan` | none | Turn verdicts into the exact write plan, keeping each verdict's `note` and an optional `collectionName`. Local, writes nothing. |
| `track_review_apply` | **write** | Execute a plan: flag tracks for training, copy a frame, save corrected annotations, mark complete, add to a named collection. Refuses without `confirm: true` and a collection name (the `collectionName` argument, else `plan.collectionName`); idempotent; never replaces existing annotations unless `overwrite: true`; returns a per-track log and the corpus KPI before and after. A box copied from the pipeline is saved as the pipeline's (`source: 'pipeline'`, with its model, score and an `origin` snapshot), and the save names the frame revision it read so a frame changed elsewhere is refused. |
| `track_review_backfill_origin` | **write** (dry-run by default) | For annotations saved before origins existed, reconstruct each row's origin by EXACT rectangle match against the pipeline box the hub re-derives for its frame. Name a collection or `frameIds`. Returns per frame the rows that would get an origin, the rows that stay unmatched (approximate) and those that already have one; writes (`backfillRetrainOrigins`, origin column only) only with `confirm: true`, and never overwrites an existing origin. |

Hub methods used (`pipelineAnalytics.*` unless noted): `deviceManager.listAll`,
`listRecentTracks`, `getTrack`, `listTrackMedia`, `getTrackMedia`,
`getRetrainCorpusKpi`, `listRetrainCollections`, `listRetrainFrames`,
`listRetrainAnnotations`; writes: `setTrackFlags`, `selectRetrainFrames`,
`saveRetrainAnnotations`, `backfillRetrainOrigins`, `setRetrainFrameComplete`,
`createRetrainCollection`, `addRetrainFramesToCollection`; also reads
`listRetrainCorpusPage` (the backfill walks a collection with it).

### Configuration

Run `dominevo login <host>` once (admin account for the write tools): the tools use that saved session, address and TLS pin included. The variables below are optional overrides and win over the session.

| Variable | Meaning |
| --- | --- |
| `DOMINEVO_HUB_URL` | Hub address, e.g. `https://hub.local:4443`. |
| `DOMINEVO_HUB_CA_FILE` | PEM of the hub's CA / pinned certificate for a self-signed hub. |

The credential is the `dominevo login` session, and only that: no token variable is read (see the `hub-access` skill). TLS verification is never disabled. `track_review_apply` and `track_review_backfill_origin` (with `confirm`) need an admin login; a non-admin credential is refused up front, before any hub call. Tokens never appear in output.


<!-- readme:generated:start (derived from the manifest; edit outside this block) -->

Package `@dominevo/mcp-develop` on npm.

## Requirements

- Node.js >=24.

See [CHANGELOG.md](./CHANGELOG.md) for what changed in each version.

<!-- readme:generated:end -->
