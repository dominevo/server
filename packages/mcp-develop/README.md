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

## Icon tools

Local files only, no hub and no image provider: the calling AI draws the SVG. The
procedure is in the `dominevo-icon` skill (`get_skill dominevo-icon`).

| Tool | Writes | What it does |
| --- | --- | --- |
| `icon_kit` | nothing | Rules, palette, reusable pieces, a skeleton, and the existing app icons as examples |
| `check_icon` | nothing | Content allow-list, bounds, contrast, line width, and the family rules (`look: brand` leaves those out) |
| `preview_icons` | a temporary directory | The proposals next to the existing icons, light and dark, 112 and 40 px; returned as an image |
| `install_icon` | **the addon directory you name** | Saves the icon under `assets/` and points the app or the manifest entry at it, or says which line to write (`connected: false`); never replaces one without `overwrite: true` |

The image needs `sharp`, an optional peer of `@dominevo/develop`. Without it
`preview_icons` still writes an HTML sheet and says how to add it. Installing
`sharp` in your own project does not help: it must be where the server runs from.

| The server runs from | Add the renderer with |
| --- | --- |
| `npx` | a second `-p`: `claude mcp add dominevo -- npx -y -p dominevo -p sharp@^0.35.2 dominevo mcp --toolsets develop` |
| a global CLI | `npm install -g sharp@^0.35.2`, with the same `--prefix` as the CLI |
| a checkout of the server | `npm install` in the checkout |

## Analysis tools

`track_funnel`, `occupancy_audit` and `track_review_triage` are not registered here: the hub serves them from its tool catalog (`mcp.listTools`, `pipelineAnalytics.getTrackFunnel` / `getOccupancyAudit` / `getTrackReviewTriage`), so every MCP client gets one answer.

## Track review tools

Find tracks whose class is wrong and curate them into the re-training set. The
procedure, the signals and the verdict vocabulary are in the `track-review`
skill (`get_skill track-review`).

| Tool | Hub access | What it does |
| --- | --- | --- |
| `track_review_frame` | read | The best clean frame of one track as an image (size-bounded) plus its features and trajectory envelope. Prefers a whole-scene frame; on a thumbnail-crop fallback the envelope is withheld (`imageSpace: crop`) with a warning, since its full-frame coordinates do not map onto the crop. |
| `track_review_plan` | none | Turn verdicts into the exact write plan, keeping each verdict's `note` and an optional `collectionName`. Local, writes nothing. |
| `track_review_apply` | **write** | Execute a plan: flag tracks for training, copy a frame, save corrected annotations, mark complete, add to a named collection. Refuses without `confirm: true` and a collection name (the `collectionName` argument, else `plan.collectionName`); idempotent; never replaces existing annotations unless `overwrite: true`; returns a per-track log and the corpus KPI before and after. A box copied from the pipeline is saved as the pipeline's (`source: 'pipeline'`, with its model, score and an `origin` snapshot), and the save names the frame revision it read so a frame changed elsewhere is refused. |
| `track_review_backfill_origin` | **write** (dry-run by default) | For annotations saved before origins existed, reconstruct each row's origin by EXACT rectangle match against the pipeline box the hub re-derives for its frame. Name a collection or `frameIds`. Returns per frame the rows that would get an origin, the rows that stay unmatched (approximate) and those that already have one; writes (`backfillRetrainOrigins`, origin column only) only with `confirm: true`, and never overwrites an existing origin. |

Hub methods used (`pipelineAnalytics.*` unless noted): `getTrack`, `listTrackMedia`, `getTrackMedia`,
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
