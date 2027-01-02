---
title: The device model
applies-to:
  - packages/types/src/device/**
  - packages/types/src/device-extension/**
  - packages/types/src/composition/**
  - packages/types/src/capabilities/group-status.cap.ts
  - packages/types/src/capabilities/motion.cap.ts
  - packages/system/src/builtins/composer/composition-runtime.ts
  - packages/system/src/builtins/composer/composed-device.ts
  - packages/system/src/builtins/composer/graft-host.ts
  - packages/system/src/builtins/composer/composer.addon.ts
  - packages/system/src/builtins/composer/composer.ts
  - packages/system/src/builtins/core-blocks/composition-api.ts
  - packages/system/src/builtins/core-blocks/rename-composition-block.ts
  - packages/system/src/builtins/device-manager/device-meta-actions.ts
  - packages/system/src/builtins/core-blocks/composition-sources.ts
  - packages/addon-admin-ui/src/components/device/customize/customize-registry.ts
  - packages/addon-admin-ui/src/components/device/customize/customize-spec.ts
  - packages/types/src/composition/legacy-customize-kind.ts
  - packages/types/src/stale-stamp.ts
  - packages/system/src/builtins/shared/serialise-per-key.ts
covers:
  - packages/addon-provider-*/**
  - packages/system/src/builtins/device-manager/removal-cleanup.ts
  - packages/system/src/builtins/personal-devices/**
last-verified: 2026-11-26
---

# The device model

A device is an instance of a `BaseDevice` subclass, created by a provider addon.
It registers its own device-scoped capabilities and owns its configuration and its
cached state.

Key files: `packages/types/src/device/base-device.ts`,
`device-config.ts`, `device-runtime-state.ts`, `runtime-state-helpers.ts`.

`linked-device-resolve.ts` sits beside them and is a different concern: the
PURE rules for which devices a camera's linked set resolves to — same-location
membership, and a container standing in for its primary child. It lives in
`@dominevo/types` rather than in the device-manager builtin because two
writers need the same answer (the hub's boot backfill and the admin UI's
per-room rebuild), and a second copy would be a second definition of what a
room contains.

## Three kinds of per-device state, and which to use

| | Where | For |
| --- | --- | --- |
| **Config** | `this.config` (`DeviceConfig`) | operator intent — credentials, name, options |
| **Runtime state** | `this.runtimeState` slices | cached, observable device state |
| **Nothing** | — | anything derivable on demand |

`DeviceConfig.setAll(partial)` **already merges**. Never write
`setAll({ ...manualSnapshot, ...patch })` — pass the patch alone. For a typed
snapshot read `this.config.values`.

## Runtime state is the per-device cache

A capability declaring `runtimeState: SomeSchema` gets a kernel-managed slice:
validated, persisted across restarts, observable. Providers **must not** keep
parallel `private cachedX` fields — read and write through
`this.runtimeState.{getCapState, setCapState, patchCapState}`.

The slice must include `lastFetchedAt: z.number()`. Convention:
`runtimeState = StatusSchema.extend({ lastFetchedAt: z.number() })`.

**A numeric reading is stored in the base unit of its quantity (D944 §4).**
The quantity and an optional display precision live on the declaration
(`.meta({ quantity, precision })`), not as `unit` / `precision` siblings on
the slice. A polymorphic reading (`numeric-sensor`, a numeric `control`)
stores the quantity once on `SourceInfo`. Providers convert on ingest; an
unknown unit is logged with `tags: { deviceId }` and published as null.
Display unit (°F, imperial) is a read-time preference and defaults to metric.
It is the signed-in user's account preference `admin.units` (temperature scale,
and metric or imperial for everything else), edited on My access → Preferences
and published by `UnitPreferencesFromServer`; a surface passes
`useUnitPreferences()` to `resolveSensorDisplay`. Stored numbers never change.
The control panel and an automation threshold show that display unit and
commit the base: the operator's number is converted once, on the write.
`formatReading` / `resolveSensorDisplay` are the only place a label is chosen.
Every device-native number declares a quantity, or `none` when it is
dimensionless. A second reading (Ecowitt battery voltage) is its own field
(`battery.voltage`), not a companion sensor.
**A weather station has no child of its own hardware.** Every reading of the
station is a nullable field of `weather-station` (null = not reported, never 0),
and the `battery` of the hardware that gives its outdoor temperature is a cap of
the station itself. Other hardware (a lightning detector, a black globe) stays a
device with its own battery, even when the station also shows its reading. An
older child is removed only once the station's slice carries its reading.
**A field is named after its QUANTITY, never its unit (D957):** `power`, not
`watts`; `level`, not `percentage`. `scripts/check-device-field-quantity-names.ts`
refuses a unit name or suffix on a device-scoped status or history field.

**One exception: a camera's `motion` slice (D696).** No camera provider writes
it, not even a boot seed. The orchestrator is its only writer, with the
EFFECTIVE motion (the camera's own motion combined with its attached sensors),
on the hub. So a camera provider's local `this.runtimeState` holds no `motion`
slice, and its `motion.isDetected` answers from the hub through
`readHubMotionDetected` (`packages/types/src/device/hub-motion-read.ts`). An
unreadable hub, or a slice nobody has published yet, makes the call fail: it
never answers `false`. A SENSOR device (HA binary sensor, Homematic, Matter,
Alexa import) still writes its own `motion` slice.

A device provider SAYS that it writes no camera's `motion` slice:
`deviceProvider.getStatus` answers `motionSliceWriter: 'orchestrator'`, set by
`BaseDeviceProvider.getStatus` (`packages/types/src/device/base-device-provider.ts`).
Every provider bundles that class (self-contained build), so only a provider
built from D696-amended code says it; absent means an older provider that may
still write. The orchestrator's per-camera provider gate reads it for the four
providers that wrote the slice before D696 (D696, "The provider gate").

## The provider trampoline

When a capability declares `runtimeState`, the provider is a thin trampoline over
it — not a set of methods that hit the device on every call:

```ts
import { createRuntimeStateBridge } from '@dominevo/types'

private registerMyCap(): void {
  const refreshFromCamera = async (): Promise<void> => {
    // single-flight round-trip; then
    // runtimeState.setCapState(CAP_NAME, { ...status, lastFetchedAt: Date.now() })
  }

  const bridge = createRuntimeStateBridge({
    runtimeState: this.runtimeState,
    cap: myCapability,
    ownDeviceId: this.id,
    refresh: refreshFromCamera,
    staleMs: 10_000,
    empty: (): MyStatus => ({ /* cold-start defaults */ }),
  })

  const provider: InferNativeProvider<typeof myCapability> = {
    getStatus: bridge.getStatus,
    getSettings: async ({ deviceId }) => {
      if (deviceId !== this.id) return null
      await bridge.ensureFresh()
      return this.runtimeState.getCapState<MyRuntimeState>(CAP_NAME)?.settings ?? null
    },
    setEnabled: async ({ enabled }) => {
      await this.client.setX(enabled)
      await refreshFromCamera()
    },
  }
  this.ctx.registerNativeCap(myCapability, provider)
}
```

Do **not**: keep cache fields on the device class; persist cold-start fallbacks
into the config blob; implement `getStatus` as a fresh fetch every call.

## DeviceProxy

`createDeviceProxy(api, binding, opts?)` returns a typed facade. The second
argument is the `DeviceBinding`, not a bare id: the proxy injects `binding.deviceId`
— and the pinned `nodeId` where the cap takes one — into every call, so it works
identically for a cluster-global, hub-resident or forked provider. The facade
itself is generated (`packages/types/src/generated/device-proxy.ts`) — regenerate
after touching a capability.

## Reading state from the client side

`SliceHandle.value` is **undefined on cold start** for a lazily-fetched tRPC
source. It is populated by `refresh()` or `subscribe()`.

There are three sources behind the same handle shape
(`packages/types/src/device/device-state-handle.ts`):

- `createLazyTrpcSource` is the default for **browser / SDK** clients
  (`refresh()` round-trips through `deviceState.getCapSlice`, subscribe via
  `live.onEvent`).
- `createEventBusSliceSource` is what a **forked addon child** must use
  (`ctx.eventBus.subscribe({ category: 'device.state-changed' })`). That
  subscribe is what fills `RegisterMessage.eventPatterns`. `live.onEvent` is
  a hub-main tRPC subscription and never declares UDS interest, so a zone
  edit sat invisible to analytics for 30 s (device 102, 2026-07-16) until the
  reconcile timer ran. See [D232](../decisions/adr-0232-a-forked-deviceproxy-listens-on-the-event-bus.md).
- `createMirrorSource` — passed in by a `SystemManager` via `opts.stateSource`
  so every proxy shares one map — is push-only and its `refresh()` is a
  **no-op**. A cold read there is answered by the warm-boot snapshot and the
  `device.state-changed` push loop, not by awaiting a refresh.

This is worth stating loudly because it produced a bug that survived its own test
suite: a battery-camera sleep gate read `handle.value` without awaiting
`handle.refresh()`, so the gate never fired in production — while the test fake
pre-seeded `value`, keeping the suite green. When a gate depends on remote state,
the test must not supply that state for free.

## A command is held until the device confirms it ([D1061](../decisions/adr-1061-a-commanded-value-is-held-by-the-hub-until-the-device-confirms-it.md))

A device command moves the slice at once, on every client, without any client
guessing. Each command the hub sees (the D1022 seams: its tRPC mount, the UDS
parent for a forked addon, an in-process `ctx.api`) arms a hold in
`DeviceStateMirror` (`device-manager/command-holds.ts`, wired by
`command-holds-wiring.ts`): the cap vocabulary's effects for the method,
`commandEffects(cap, method, args, current)`, are laid over the slice the
device reported. A `sideEffects` entry with a `when` condition adds a field
only on the state it names (a purifier speed set in Auto also holds
`preset: ''`).

Each held field remembers what the device reported before the command. A new
reading of the field equal to that value (or to a value a replaced command
held) is stale: the hold stays. A reading equal to the held value, a number
within the step of the arg it came from (`CommandEffect.tolerance`), confirms
it: the hold ends. Any other reading (`locking`, `jammed`, `arming`) is the
device's own answer: the hold ends at once and the reading shows, logged at
debug with reason `device-answered`. A held field also ends when the call is
refused (rolled back at once), after 30 s with the device still stale
(reverted, a `warn` with `tags: { deviceId }`), or when a newer command names
the same field. A `negate` side effect (`switch.toggle`) holds the opposite of
what the person saw. Holds live in memory only.

Two views of one slice:

| Reader | View | How |
| --- | --- | --- |
| UI, viewer, voice, exporters | effective (held) | the default slice, `DeviceStateChanged.slice` |
| History, automations, conditions, any decision | confirmed (the device's) | `DeviceStateChanged.confirmed` when present (`parseConfirmedStateChanged`), `getCapSlice({ confirmed: true })`, `getAllSnapshots({ confirmed: true })` |

`confirmed` rides the event only while a hold changes the slice; a reader that
needs the device's word takes it when present and the slice otherwise.

A provider overrides a method where it registers the cap:
`ctx.registerNativeCap(cap, provider, { commands: { setState: { hold: 'never' } } })`,
or `{ holdMs, effects, extraEffects }` (`holdMs` at most 120 s). A forked
child's overrides travel on its cap descriptors to
`kernel/command-hold-overrides.ts`; a broker-mode agent's do not yet.

A control in the UI renders the served slice and runs its command through
`useDeviceCommand` (ui-library), which only reports a refusal;
`scripts/check-no-ui-optimism.ts` refuses a client-side patch.

## The core decides when a device is re-read ([D1062](../decisions/adr-1062-the-core-decides-when-a-device-is-re-read-the-provider-only-how.md))

A provider moved to the core state refresh owns no timer. It registers
`device-state-refresh` (`refresh(deviceIds, reason)`, `resubscribe()`) on each
device it reads. It declares its policy with the registration
(`registerNativeCap(cap, provider, { stateRefresh })`, carried to the hub like
the D1061 hold options):

| Field | Meaning |
| --- | --- |
| `integrationId` | The instance the device belongs to; one schedule group per (addon, instance). |
| `minIntervalMs` | The fastest cadence the provider allows (at least 1 s). |
| `intervalMs` | The integration's own setting. It can only SLOW the cadence (`effectiveRefreshIntervalMs`). |
| `batch` | The group has ONE schedule: one due time, one `refresh` with every device per interval. Command and burst reads stay per device and never move it; a device registered later joins the next tick. |
| `push` | `none` (polled), `partial`, or `full` (never scheduled). |
| `heartbeatMs` | Push silence after which the core reads, resubscribes and reads again. |
| `connectionEpoch` | Bumped on a reconnect; a new value means every device of the group is read. |

The hub's device-manager runs `StateRefreshScheduler`
(`builtins/device-manager/state-refresh-scheduler.ts`):

- **Cadence.** The effective interval applies, with no idle back-off.
- **Command.** The D1022 seams await the command follow-up (`kernel/command-follow-up.ts`)
  after the provider's call settles. A polled device is read before the
  command returns, then again at about 3 s and 10 s, then every 10 s with a
  last read 2 s before the hold expires (`commandBurstOffsets`: it covers the
  hold's own limit, 30 s by default, up to 120 s), for as long as a D1061 hold
  on it is unconfirmed. A push device waits 2.5 s for its confirming report and is read
  once if none came.
- **Never overlapping.** Reads of one device are serialized: each starts after
  the previous one on that device ended. A tick whose last read still runs is
  skipped (debug line, `tags: { deviceId }`). A command waits for the read in
  flight at most 5 s (`COMMAND_WAIT_BOUND_MS`), then reads its own device
  (debug line).
- **Failure.** A failed read is a warn line per device and never fails the command.

VeSync is the first adopter. `scripts/check-no-provider-poll-loops.ts` keeps a
timer out of every provider on its `MIGRATED` list. Not covered yet: providers
hosted on an agent, and D847's battery window, which is a policy of the same
kind and was not migrated.

## A slice whose authority is elsewhere must be hydrated at boot

Some slices are not written by the device at all: an addon owns the durable
truth and MIRRORS it into the slice. `zones` and `zone-rules` work that way —
the catalogue lives in the orchestrator's per-device settings store.

For those, writing the slice only on mutation is a bug, not an optimisation. A
device whose runtime-state row was never written then has no slice at all, and
`refresh()` faithfully returns `null` forever, because the only thing that would
ever write it is an operator action that is not coming. The push channel does
not save you: `device.state-changed` is telemetry and never re-sends what it
never sent ([D8](../decisions/adr-0008.md)).

So the owner reconciles its mirror off the READ path and sweeps the fleet once at
boot (`zones-provider.ts` / `zone-rules-provider.ts` /
`zone-mirror-hydration.ts`), under the usual rule that a read which FAILED writes
nothing ([D49](../decisions/adr-0049.md)). Cost of missing it: camera 102's drawn
zone was invisible to occupancy, to both runner-side zone gates and to the admin
Zones tab, while `zones.listZones` returned it the whole time.

That boot sweep lands BEFORE most providers have reloaded their devices, and
the runtime-state row is written WHOLE. So the hub never writes a device's row
until it has READ it in this process: the row writer reads it before its first
write and fills memory's gaps from it (memory wins per cap), and writes nothing
while it cannot read it. The slice itself is applied and emitted at once — a
loaded claims index that clears a device vouches for its claims, which is all
the live path needs, and nothing about its row. Cost of trusting it: the sweep's one-slice write
replaced the whole row, and 15 cameras lost every restored cap nobody re-wrote
soon after boot, at 65 of 82 restarts
([D677](../decisions/adr-0677-the-runtime-state-row-writer-never-writes-a-row-this-process-has-not-read.md)).

The same holds for what a device is BUILT from: a `loadMeta` or `loadConfig`
that failed refuses the build instead of answering the placeholder (type
Generic, name = stableId) or `{}`, because `register` would persist that guess
over the stored type and name. A refused device is retried (bounded, D347) and
is not built until a read answers; while it is not, a device list still shows
it with its stored type and name
([D1232](../decisions/adr-1232-a-device-is-built-from-a-metadata-and-config-read-that-answered-and-a-reload-reads-before-it-tears-down.md)).

## A battery device has THREE states, and only passive evidence may say which

`online` is a boolean and a battery camera does not fit in it. Camera 106 sat at
`online: true` for 30 hours unreachable, because `online` is written once at
probe and nothing passive ever demotes it — while a camera that is merely asleep
must not be painted as broken at all ([D62](../decisions/adr-0062.md)).

The obvious fix is the one thing forbidden: a reachability poll would answer the
question, and on a UDP battery camera **the login IS the wake**, so the poll that
proves the camera is alive is the poll that flattens it
([D173](../decisions/adr-0173-a-battery-camera-is-woken-by-demand-only-and-asleep-is-not-gone.md)).

So the slice records the CONTACT and a pure function reads it:

- `BatteryStatus.lastContactAt` — the last time the device proved reachability
  WITHOUT us reaching for it: an inbound firmware push, an observed wake, a
  round-trip somebody else's demand already paid for. Never written by a poll
  issued to answer this question. Writers quantise it (5 min in the Reolink
  provider) so a value meaning "recently" cannot cost a commit per round-trip.
- `deriveBatteryPresence` (`packages/types/src/device/battery-presence.ts`) is
  THE derivation of `awake` / `sleeping` / `unreachable`. Every surface calls it
  — the snapshot courtesy frame, the stream error, the badge — so they cannot
  disagree about what a camera is doing. Storing the verdict instead would
  create a second authority that goes stale the moment nobody rewrites it.

The failure direction is toward `sleeping`. A device that has reported no
contact at all — freshly adopted, slice lost — answers `sleeping`, never
`unreachable`: "we know nothing" must not become a fault badge. `unreachable` is
a fault and is meant to be believed.

## A camera whose stream is BUILT on demand: the lazy source, and the materialize round-trip

Some cameras have no stream to dial until something is done to them: a
battery camera that sleeps, a robot whose camera streams through a cloud relay
that carries video only between `open()` and `close()`. The broker already has
the shape for them (Reolink Baichuan native streams; the Dreame robot camera,
[D370](../decisions/adr-0370.md)), and every piece of it is load-bearing —
this is the procedure, and after it the list of ways it was got wrong.

1. **The device is a battery camera to the broker.** `DeviceFeature.BatteryOperated`
   in `features` (prebuffer off, the viewer's play disc IS the wake), and the
   `battery` cap registered on the device: `sleeping` = "the session is
   closed", `lastContactAt` refreshed on every sign of life (the broker refuses
   to wake a camera silent for hours — `deriveBatteryPresence`), and
   `wakeUp` = open the session inside the caller's bound, single
   in-flight (a second play joins, it does not cold-start the camera twice). The join is bounded: a run that has not settled after one minute is given up (logged once with its elapsed time), the next dial starts a fresh run, and the abandoned one can no longer publish — a camera on a dropped wifi link must not stay dark behind one hung handshake.
2. **The stream is ALWAYS listed.** `stream-catalog.getCatalog` returns the
   stream in both states, as `pull-rfc4571`: while CLOSED the url is the
   broker's sentinel `lazy:rfc4571:<camStreamId>` and `metadata.sdp` a
   codec-only SDP (no `sprop-parameter-sets`); while OPEN the real
   `tcp://<host>:<port>` and the SDP built from the first keyframe. The
   sentinel is what keeps the stream on the device page and definable for the
   broker without dialling anything.
3. **The broker's first dial asks you to build it.** A dial of the sentinel
   emits `stream-broker.onRequestStreamSourceRefresh` (flat 1 s polls for
   20 s, then backoff). The device subscribes and, closed, OPENS the session;
   open, re-publishes what stands. Opening = start the vendor stream, wait for
   the first keyframe, put a `Rfc4571Muxer` (nodelink) on a TCP server bound to
   `0.0.0.0`, then `streamBroker.publishCameraStream` with the real url and
   SDP. Advertise a host another node can reach (the hub's `cluster` address
   from `local-network`, `pickHubHostname`), never bare loopback while one is
   known: the ingest owner can be a different node from the provider.
4. **The provider owns the session, and the consumer leaving closes it.** The
   TCP server knows when the broker's reader detaches (a short grace, 4 s,
   absorbs reconnects); that closes the session. A duration cap backs it up.
   On close, `publishCameraStream` the SENTINEL back; retract only when the
   device is removed.

5. **If the device knows when it wants to be recorded, it says so as a LEVEL.**
   Register `recording-signal` and write `active: true` while the device is
   in function (the robot: `cleaning`/`returning`), `false` otherwise — only
   on a change, never per push. The camera's recording mode
   `on-device-decision` (`RecordingConfig.deviceDecision`, D380 — a MODE, not a
   band: there is no hour to program)
   then holds the source open for the whole job and the attach wakes the
   camera through step 1 like any consumer; the recorder leaving is what
   closes the session. A duration cap the provider keeps for viewers must not
   cut that recording — re-arm it while the level is up, under an absolute
   bound ([D371](../decisions/adr-0371-a-device-signal-is-a-level-the-recorder-holds-and-a-publisher-names-the-slot-its-stream-is.md)).
6. **A single stream says which slot it IS.** The broker ranks one stream to
   `mid`, which no storage class owns and scrub never reads. A 720p relay is
   the camera's `low`: put `profileHint: 'low'` on the descriptor and the
   automatic ranking honours it before the pixel heuristic (same record).

What went wrong, each once, on 2026-09-06 — the reasons the steps are what they are:

- An EMPTY catalog while closed: the stream vanished from the device page,
  nothing dialled, nothing woke.
- A real `tcp://` url left registered after the session closed: the next play
  dialled it, the reader connected to nothing, the WebRTC session answered
  "answered but NO source media reached the session" — and never woke the
  camera, because a registered broker is one the play dials, not one it wakes.
- The relay's own url in the catalog: a cloud relay is often RTMP only in name
  (Aliyun LinkVisual: private handshake byte, 60 KB chunks, pipelined
  connect/play) and a standard client is closed right after `play`. The vendor
  library speaks it; the broker must not have to.
- Polling the broker's client list to decide idleness: the detection pipeline
  is a consumer too and would hold a cloud relay open on a battery for as long
  as the stream existed. The socket you own tells you when the viewer is gone.
- A re-publish (the sentinel going back) can itself trigger one dial and one
  wake when a consumer is still attached to the assignment; it settles on its
  own. Expect one extra open in the log, not a loop.
- A materialize that never lands, retried on the 30 s backoff for as long as a
  consumer held the stream: a dead battery camera was logged in to ~60 times an
  hour for days (device 640). A battery camera that does not come up within the
  materialize deadline, or after four watchdog kills with no video, is GIVEN UP
  once (one line under the device tag); only three edges dial it again — the
  camera observed awake, a NEW live consumer attaching (not a sentry session,
  not churn that adds none), a re-publish of a real non-sentinel source,
  never a timer. The sentry pump feeds a picture and never dials
  ([D1073](../decisions/adr-1073-a-battery-camera-that-does-not-answer-is-given-up-on-once-and-only-an-edge-dials-it-again.md)).
  The hourly refresh stamps a window whose only failure is a stale snapshot.

## A per-device binding question reads ONE device, and rides an event mirror

`deviceManager.getAllBindings` is a fleet call, and on a real deployment it is
not cheap: 524 devices measured ~900 ms, ~370 KB and ~500 log lines **per
call**. It has exactly one honest caller shape — a one-time warm seed. Anything
periodic must not be built on it.

Until 2026-08-30 it was far worse than "not cheap", and for a reason no payload
number showed. The per-device resolver read the persisted wrapper-activation
blob ITSELF, and on hub-main `ctx.settings.readAddonStore` is
`createDoorSettingsView` — an RPC to the isolated `sqlite-settings` child. So
the sweep cost one settings-door round trip **per device**: 1 020 of them on a
1 019-device hub, measured at ~2.9 s each while a storage drain was running.
`SystemMirror.init` gives it 15 s; it did not answer in 240 s, and the admin UI
would not boot. The blob is a single fleet-wide record of ~775 bytes keyed by
deviceId — the same bytes for every device in the sweep — so it is now read
once per pass and handed down (`BindingsPass` in `device-bindings-store.ts`),
together with the ledger's emptiness count. `getBindings`,
`getBindingsBatch` and `getAllBindings` each cost exactly **two** store reads,
issued in parallel, whatever the fleet size.

The generalisable part: a fleet call's cost is its ROUND TRIPS, not its bytes.
`getBindingsBatch` measured 5.78 s for one id and 17.16 s for eight — a slope
of 1.63 s per additional device — on a call whose payload is 4.5 KB a row. A
per-device `await` on a store is the shape to look for; the payload is a
distraction.

The pattern that replaces a sweep is a mirror refreshed off
`EventCategory.DeviceBindingsChanged`, seeded once and thereafter re-reading
**the one device the event names** with `getBindings(deviceId)`
([D12](../decisions/adr-0012.md)). `DetectionCoverageCache`
(`packages/addon-post-analysis/src/pipeline-analytics/runtime/detection-coverage-cache.ts`)
is the worked example: it answers "does this camera carry a *wrapped*
`detection-pipeline` binding" for the notification centre's device directory,
which used to re-derive that from a fleet-wide `getAllBindings` on every 30 s
rule-reload tick. `SystemMirror.refreshBinding`
(`packages/types/src/device/system-mirror.ts`) was converted the same way, and
its remaining `getAllBindings` call is the warm boot.

The persisted side of that blob has a matching rule on the WRITE. It is ONE
record for the whole fleet, so a writer that means to touch camera 101 rewrites
every camera's row — and `setWrapperActive`, `removeDevice`'s purge,
`addLocation`, `removeLocation`, `setRoleDisplayDefaults` and the `nextDeviceId`
bump all read-modify-write the same `addon-settings` key range. Each holds
`withAddonStoreWriteLock` for the whole read-compute-write; readers take
nothing. Unordered, two toggles on DIFFERENT cameras lost each other, and what
went missing was the `{ wrapperAddonId: null }` marker — so the camera came back
ON ([D309](../decisions/adr-0309-a-fleet-wide-record-is-read-modify-written-under-one-lock-or-two-cameras-lose-each-other.md)).

Two properties are not optional, and both are [D49](../decisions/adr-0049.md):

- **Unknown never excludes.** A cold or failed seed answers `undefined` for
  every id, and the consumer must treat that as "no opinion" — the alarm's
  coverage check excludes a camera only on an explicit `false`.
- **The destructive direction needs a second read.** A `true → false` flip is
  the one that takes work away, so it lands only when a second `getBindings`
  agrees; a read that throws keeps the previous value. One bad `getBindings`
  looks exactly like an unbind.

## A device's stored features: added on presence, removed on a retraction ([D1238](../decisions/adr-1238-a-stored-device-feature-is-added-on-presence-and-removed-only-on-a-retraction.md))

The `derived` features on a device row (PTZ, audio, reboot ...) follow its
bindings, through `FeatureDeriver`. A feature the bindings imply is stored at
once. A stored one they do not imply is removed only on one of these grounds:

- **a provider retraction confirmed by a second look.** A provider that stops
  serving a cap makes a candidate that records the connection it spoke on. A
  bindings read started at least 30 s later (`RETRACTION_CONFIRM_AFTER_MS`)
  confirms it only if the read answered without the cap and the provider is
  still on that same connection. A connection that closed or was replaced
  ends its candidates, so a provider that stops, restarts or crashes removes
  nothing. A cap served again ends its candidate at once, so the wait counts
  from the last withdrawal. A failed read decides nothing and the candidate waits for the next
  look. For a provider in a hub child runner the candidate comes from its
  register frame (`kernel.onChildNativeCapsChanged`, which names the frame's
  connection; `kernel.childConnectionOf` answers the live one); for one in the
  hub's own process, from its `native-unregistered` event;
- **the operator's switch-off of a wrapper cap that has no native.** The
  persisted `null` says "no wrapper", not "function off", so it counts only
  when the device's owner is connected and lists the device without the cap on
  that connection (`ownerCapListing`, over `kernel.childDeviceCaps`). Known when
  the operator switches off: removed at once. Learned later (the provider was
  away, the hub restarted): a candidate, with the same second look. A `null` on
  a cap that is not a wrapper (`doorbell`) is ignored;
- **a companion's removal**: a wrapper cap that binds through a companion
  (`timed-run` through `switch`) goes when the companion is gone by one of the
  two grounds above;
- **a bound provider that lacks the feature's methods.**

A cap that is only not bound removes nothing. The deriver logs
`stored feature kept` once per device and cap, and
`provider retraction confirmed by a second look` when it removes.

Limits: a provider on an agent never makes a candidate (the hub cannot name an
agent runner's connection), so nothing it retracts removes a feature. A
switch-off removes nothing either on a device hosted by an agent or owned by
the composer: the hub cannot tell that no native is on its way. A block deleted
across a composer restart keeps the feature it gave. A cap
that disappears across a provider restart keeps its feature, and so does a
wrapper whose addon was uninstalled or whose device type stopped admitting it.
A builtin in the hub's own process has one fixed identity: a cap it does not
register again within the wait is removed until it does. The node registry
carries no native cap of a hub child, and must not while its readers match on
cap name and node only (`native-caps-routing-pin.spec.ts`).

## Extensions: what a device is extended with by OTHER devices

A camera's linked devices are "this device, extended by those devices", and
they used to live in a hand-written settings section (beside a second one for
the virtual doorbell's trigger devices, retired with it in slice 6, D671).
[D648](../decisions/adr-0648-a-device-extension-is-a-slot-declared-by-the-cap-that-owns-the-function-and-served-over-its-existing-store.md)
puts them in one place without adding a store, and
[D655](../decisions/adr-0655-the-old-linked-devices-and-doorbell-sections-are-retired-the-extensions-slots-are-the-only-editor.md)
retired the two sections: the Extensions widget is the only editor.

- **A slot is declared by the cap that owns the function** — `extensionSlots` in
  its `*.cap.ts` (`linked-devices` in `device-manager.cap.ts`, today the only
  slot). `npm run codegen` folds them into
  `packages/types/src/generated/extension-slots.ts`: the id enum, the table, the
  value union keyed on `slot`, and the host device types.
- **`device-extension` is the contract** — a device-scoped collection (the
  `videoclips` shape, D554). Its providers are the slot owners; a camera's owners
  are its bindings. `listSlots` fans out and an owner that throws is an
  `unreachable` row, never an absence. `listCandidates` / `setSlot` route by the
  `slotRef` prefix (`<source>:<slotId>`).
- **The slot is editable from the other side, with no second store.** A device
  a camera can link (any source but a container, read off the slot descriptor's
  `sourceCaps` and `hostDeviceTypes`) shows the same Customize table over the
  cameras only. A tick is a read-modify-write of THAT camera's slot through
  `setSlot`, from the slot just read: the camera's other ids and its opt-in are
  carried untouched, and a camera whose read is pending or failed is disabled
  with the reason, never shown unlinked.
- **Each owner serves its slot over the store it already has**, through the
  owner's one write path (`applyLinkedDevicesPatch`).
  Nothing is migrated. The `linked-devices` value also carries the
  tracked-event opt-in (`trackedDeviceIds` over `_linkedDeviceTrackedIds`,
  what `producesTrackedEvents` reads): absent on a write means untouched, a
  present list replaces it, and a NEW opt-in must be a linked device while a
  stored one is always accepted (a read writes back unchanged). The same value carries the notification controls choice (`notificationShownIds` / `notificationHiddenIds` over `_linkedDeviceNotificationShownIds` / `_linkedDeviceNotificationHiddenIds`, surfaced as `LinkedDevice.notificationOverride`) with the same write rules; an id in both lists is refused, and without a choice `isShownInNotification` (camera-controls `quick-control.ts`) decides: a camera's own child switch without an actuator role is off (planning#1282). A thermostat or a water heater is the `climate` / `water-heater` family even when it also carries a `switch` (its power is exposed as one), and is shown by default in both lists that share the stored choice (`followsControlDefault`: camera-controls and the camera's device tiles). A person whose access names only the `switch` cap keeps such an entry. Its state is read from the hub mirror's effective slice (`device-state.getCapSlice`), never from the provider's own status: `lastActiveMode` exists only in the mirror, and it is the slice the tile is built from. Its entry carries the tile's own `thermal`, built by the tile's function (`deviceTileThermal`), absent while the device is offline and never part of the list `version`. Its control is `climate.off` / `waterHeater.off` ("Turn off", only when the device lists an off mode) and `climate.mode` / `waterHeater.mode` ("Turn on (<mode>)", the label naming the mode that will start), where the hub supplies the mode the power button on the device's own page starts (`climateOnModeOf` / `waterHeaterOnModeOf`): the recorded `lastActiveMode` while the device still lists it, else that button's fixed order, so a tap under a notification does what the button the person already presses does. The derived power switch (`power-switch.ts`) differs on purpose: it restores the recorded mode or refuses `no-last-mode`, because a bare on/off switch driven by an automation must not guess a mode. Both directions are resolved again against the state read at run time: an unreadable state, a missing off mode, or a device with no running mode to start is refused `unavailable` and the provider is not called, and a run never carries a mode the phone chose. An EMPTY `availableModes` is not known yet and constrains nothing (planning#1524). `camera-controls.list` with `includeHidden: true` also returns the hidden linked devices and actions, each with `notification: { shown, byDefault }`; `run` still refuses a hidden target `not-linked`. A linked ACTION is hidden through `ActionLinks.notificationHiddenActionIds` (set by `actions.setLinks` with the same contract as `trackedDeviceIds`: absent leaves it, a list replaces it, an id outside that write's `actionIds` is refused); `actions.listForCamera` is not filtered by it. The row's
  `impliedSources` are what the owner links by structure — tree children, a
  picked container's child, never the container (D356) — so the card offers
  the old section's toggles. A save of the old section's keys from a stale
  page is refused by name, never dropped. The Locations page's room rebuild
  writes the list through the same slot.
- **The section is a widget**, `host/extensions-panel` in ui-library, declared by
  the cap's `deviceConfig` (D14). It stores nothing, and after a save it
  re-reads its own `listSlots` — no other surface shows these stores. Neither
  `device-manager` nor `doorbell` declares `exposesDeviceSettings` any more.

Adding a kind: a descriptor (named export, value schema named export) in the
owning `*.cap.ts`, one `defineExtensionSlotProvider('<id>', …)` in the owning
addon whose manifest declares `device-extension`, and `npm run codegen`.
`scripts/check-extension-slots.ts` refuses a slot with no owner or two, and a
contract method shaped like a store.

Every slot is an `association`. D648 reserved a `graft` shape — a whole
capability gained by the host from other devices — with a `projects` cap and an
`enabled` switch; none was ever implemented, and it was retired (D663, amends
D648): a host that gains a capability from other devices is a composition or a
customization (below), not a slot.

## Customize kinds: one typed registry, a stored discriminant, a stamp on every write ([D1098](../decisions/adr-1098-every-customize-kind-is-one-typed-spec-seen-from-both-sides.md))

Every kind on a device's Customize tab is one entry in `CUSTOMIZE_REGISTRY`
(`packages/addon-admin-ui/src/components/device/customize/customize-registry.ts`),
listed by `CUSTOMIZE_KINDS`. A kind not yet built into the registry is declared
as a `gap{piece,phase}` rather than left out, so a missing kind is visible in
the code and in the tests.

Links of kind `power-source`, `lock-door-sensor` and `follow-switch` carry a
stored `customizeKind` discriminant. The readers (`powerSourceLinkOfComposition`,
`lockDoorLinkOfComposition`, `isRunningOptOut`) accept only that shape. Rows
written before the discriminant were converted once by a core-blocks migration that has since
been removed (planning#916); a fresh install writes the discriminant from the start.
`legacyCustomizeKindsOf` logs a warning for any old shape still found, so a
missed row is reported rather than read as "no link".

Writes carry the stamp they read:

- `ActionsStore.setLinks` requires `expectedUpdatedAt`;
- `applyLinkedDevicesPatch` takes `_linkedDevicesUpdatedAt`;
- core-blocks update, delete and setEnabled take an optional
  `expectedUpdatedAt`; a write without one is logged as unchecked.

A stale stamp is refused with `StaleStampError` (`packages/types/src/stale-stamp.ts`).
Its message starts with `[stale-stamp]`, which survives the flattening of a cap
error to its text. Each read, check and write runs as one step per record under
`KeyedSerialiser` (`packages/system/src/builtins/shared/serialise-per-key.ts`),
so two writes to one record cannot interleave.

## A remote: commands that outrank the native cap, at dispatch (D964)

A media-player device can carry a `remote` Customize extension (`config`
cardinality, per-device settings store) that links a layout template (the generic
`template` collection, kind `remote`); with none linked, `remote.getLayout` derives a
default layout from the roles that resolve. What a role DOES is the `media-player-commands`
cap (store key `media-commands`, D1201): the operator's role to Actions-step overrides,
custom buttons, sources and the power style. ONE resolver (`resolveMediaRole`) answers
override, else native key, else the player's own method, else absent, for `media-player.sendKey`,
`remote.sendCommand`, the media-command redirect and `turnOn`/`turnOff`; `describe` reports
the outcome per role. An IR binding is `ir-transmitter.send` on a
transmitter device (a default one is stored, a binding may name another). Precedence is NOT a UI rule: core-blocks installs a device-call redirect
in the capability registry (`setDeviceCallRedirect`), so every registry
resolution (and the three by-name transport entries: local child registry,
parent unowned call, Moleculer `callCapabilityOnNode`) hands a covered
`media-player` command to `remote.sendMediaCommand` first. `not-routed` (role
unbound) falls through to the native cap; a failing binding fails the call.
`getStatus` is answered from the remote's assumed state only when no native
provider exists. `scripts/check-claimed-get-status.ts` fails an entry that skips
the hook. Repeat counts are per call, never stored. See D964.

### IR transmitters: native codes and learning

`ir-transmitter.getInfo` reports `learn` (the device can capture a code) and
`formats` (native code formats it replays verbatim; today `tuya`). A source
payload may be `{ kind: 'native', format, code }`: `remote-service` reads the
target's `getInfo.formats` once per send and sends the native code unchanged
when the format is listed, otherwise decodes it to timings (`toTimings`, through
`IR_NATIVE_CODECS`). `send` takes exactly one of `timings` or `native`.
`ir-transmitter.learn` waits for the next code the device captures (default 20 s,
max 60 s) and returns `{ native, timings, carrierHz }`; the typed errors are
`ir-transmitter.learn-unsupported`, `learn-timeout` and `learn-undecodable`. The
remote source dialog shows a Learn button only when the chosen transmitter
reports `learn`, and stores the result as `native` when present, else `raw`.

The MQTT provider (`addon-provider-mqtt-ha`) turns a Zigbee2MQTT zosung blaster
into an `ir-transmitter` through the profile table `mqtt-ha-ir-profiles.ts`,
matched on the discovery `origin` plus the entity object ids (`ir_code_to_send`,
`learned_ir_code`, and a learn entity), never on manufacturer or model. Learning
is a select `learn_ir_code` (the press publishes `ON`) or, on a newer bridge, a
button `switch_learn_ir_code` (the press publishes that button's `payload_press`,
or `payload_on` when discovery omitted `payload_press`). The HA `infrared`
entities a newer bridge also announces are ignored. Learn resolves on the next
`learned_ir_code` message, ignoring any value held before. The ESPHome provider reports
`learn: false` and refuses `learn`.

**Sources are declared, never inferred** (planning#460). A remote offers a
source only when the operator declared it in the command map's `sources`; a custom button
is a button and nothing else, and a remote with no sources has no source list.
A source is a name and a `kind` (`channel`, `app` or `input`); a media player's
sources are ONE set and the kind is metadata only. How a source is reached stays
private to the provider: a `binding` (the same cap action a base key carries) or,
for a `channel`, a `number` typed through the digit roles. A binding wins when both
exist. The name and the number resolve to the same source (`resolveRemoteSource`);
a number no `channel` source declares is refused `undeclared-channel`, and numbers
are unique. A source runs under a per-device lock (no other press interleaves);
typed digits are `stepDelayMs` apart (default 500, 100-3000). Refusals are typed:
`unknown-source`, `unbound-step`, `undeclared-channel`, `action-failed`; a failed
digit stops the run and names itself. A stored source of an older shape (`digits`,
`sequence`, `ir`) fails the schema, is left out and named in `refusedSources`; the
other sources and the role overrides still load. The source last sent is ASSUMED
(`assumedFields` gains `source`), forgotten on a power off, when the plug reads off
and on a channel source. The slice carries `sources` (name, kind) and nothing of how
a source is reached, so an exporter splits by kind: Alexa offers `InputController`
for `input` sources whose names Amazon fixes (the rest are logged once per device),
`LaunchTarget` for `app` sources and `ChannelController/ChangeChannel` for `channel`
ones. HomeKit publishes every source as an input typed by its kind (TUNER, APPLICATION,
HDMI). Google does not export a media player. `MediaPlayerSelectSource` is a feature
only with at least one declared source. A remote's layout holds no physical link
(no transmitter, no code, no device action): those live in the command map.

The `remote` template's layout is a button grid plus optional **groups** (a
titled panel, a section divider, a D-pad ring, a rocker, a keypad) that move as
one thing. Buttons carry an optional `shape` and `tone`; groups a `frame` — all
closed vocabularies the UI draws (D973). The editor's "Add component" palette
is the `remote-layout-components` collection cap: core-blocks provides the
built-in `core:*` entries, an addon adds `<addonId>:<name>` as pure data, and
the reader dedupes by id with built-ins first. `insertComponent` / `moveGroup`
/ `removeGroup` / `ungroup` (`@dominevo/types`) are the one set of edits.

### Media-player keys and the HomeKit Television (D1198)

`media-player.sendKey` takes a key that is a remote role from `REMOTE_KNOWN_ROLES`
(the colour roles included, and `custom:<key>`). There is no second key list. It
answers `sent` or `refused` with `unsupported-key` or `action-failed`, and an
expected refusal is a value, never a throw. `media-player.listKeys` answers the
keys the device accepts now: the bound remote roles, the driver's native keys
and the player's own keys. The player's own keys are `play`, `pause` and
`play_pause` always; `stop`, `next`, `previous`, `volume`, `channel` and `mute`
only when the matching `DeviceFeature` is set. `DeviceFeature.MediaPlayerKeys`
gates the pair. The core-blocks `media-keys-redirect` routes `sendKey` in this
order: a bound remote key, then a native key, then the player's own method. A key
that none of these covers is refused and logged with the `deviceId`.

`addon-export-hap` exports every media player, Sonos included, as a HomeKit
Television (category `TELEVISION`, never bridged, UUID seeded from
`dominevo:television:<id>`). The exporter talks only to the `mediaPlayer`
capability. A remote key goes to `sendKey`; a key the device does not accept shows
as an error in the Home app and is logged. Power (Active) is writable only while
the power state is a reading, that is, `MediaPlayerPower` is not in
`assumedFields`; otherwise it is read-only. The power button is not the power
state. Speaker and volume selector appear only when the player offers volume step
or mute. Inputs come from `sources`, one per source, typed by its kind; their
identifiers are stable and never reused; names and visibility set in the Home app
persist in `ExportDeviceSettings.television`; inputs that appear later are added
in place. The scope is generic media players, not IR devices specifically, and the
Home Assistant native keys are out of scope.

### Automation templates: the same store, kind `automation` (#527)

The `template` collection also holds automation templates. The payload
(`packages/types/src/template/automation-template.ts`) is an automation body
plus typed **inputs** (device, event, action, number, duration, text, select,
boolean, and a repeatable group) and **bindings**, the JSON paths in the body
each input is written to. Creating an automation from a template asks only for
the inputs; the expansion is one pure function, used by the editor and the hub.

- **An instance is an ordinary automation.** Its recipe literal carries
  `template: { templateId, values, codeHash }`; there is no second list of
  instances. Deleting a template an automation is made from is refused
  (`in-use`, the automations named).
- **Saving a template re-expands every instance** in the core-block store
  (`automation-template-instances.ts`). An instance whose values no longer fit
  keeps its last good body and is flagged (`template.problems`), never dropped.
  A block whose code no longer matches `codeHash` was edited by hand: only its
  literal is rewritten, to flag it `edited-by-hand`, and its code is kept.
- **Built-in templates are code** (`builtin-automation-templates.ts`, ids
  `builtin:*`), listed beside the operator's and read-only. Their instances are
  re-expanded once per start; one whose code comes out the same is not saved.
- **Convert to a free automation** drops the link; the body stays.
- **A group row may hold groups, one level deep.** A `rows` binding inside a
  `rows` binding writes the nested rows into the item its parent row made, at
  a path relative to that item; `row-ids` writes the ids of a nested group's
  rows there (a branch that lists the trigger leaves of its row), and a
  top-level `rows` binding with `nested` writes one item per nested row of
  every row. Ids are `<group>-<i>` and `<group>-<i>-<nested>-<j>`; a problem is
  addressed `buttons.0.commands.1.targets`. The form draws a row as a card and
  a nested group as one-line entries (`TemplateInputsForm.tsx`). The former
  "Buttons → devices" template is retired: a press that switches a device is a
  linked trigger, shown and edited on the Customize tab of both its ends:
  "Triggered by" on the commanded device, "Controls" on the one that fires it
  ([D1086](../decisions/adr-1086-an-operator-linked-trigger-is-an-automation-template-instance-on-the-target.md),
  [D1251](../decisions/adr-1251-a-linked-trigger-is-edited-from-both-ends-by-one-hook-and-one-side-writes-it.md)).
- **A "Turn on" may turn off again when an area of the picture is empty**
  (`onFor.whenAreaEmpty`, `automation/area-presence.ts`): the camera's own count
  per area is read while the hold runs, unknown is not empty, and three bounds
  end it anyway
  ([D1312](../decisions/adr-1312-off-when-the-area-is-empty-is-read-from-the-zone-count-and-never-waits-for-ever.md)).
- **A "Turn on" may turn off again when the source that started it ends**
  (`onFor.whenSourceEnds`, `automation/source-ends.ts`): when every trigger is
  a value that becomes true or false (motion, a door, presence, a switch), the
  time starts when the reading is back at rest, not at the event. It is the
  area wait with another reading: the source's own field is read at the start,
  after a restart, at each of its reports and every five seconds; offline or
  unreadable is unknown, not at rest, and the same bounds end it anyway
  ([D1353](../decisions/adr-1353-off-when-the-source-ends-is-read-from-the-source-and-never-waits-for-ever.md)).
- **A linked trigger that swings is paused by the engine** (`run/link-brake.ts`):
  two devices that follow each other can chase each other when one answers late,
  so a link from a commandable state that starts more than 6 times in 30 s sends
  nothing for 60 s, then follows its origin once (an action with no known
  result, such as a toggle, only pauses; the pause survives a stop)
  ([D1314](../decisions/adr-1314-a-link-that-swings-is-paused-by-the-engine.md)).

## Composed devices: a device built from other devices' fields

[D659](../decisions/adr-0659-a-composed-device-is-a-composition-block-run-by-the-shared-composer-and-every-field-owns-its-availability.md).
A composition is a core block (`source.kind === 'composition'`) that declares a
NEW device and gives every state field of each of its caps one source: `from`
(copy a field of another device) or `expression` (the salvaged engine, plus
`within` / `any` / `all` / `latest`, and `number(x)` — a finite number or a
numeric string as a number, anything else `null`, the bridge from a
string-valued source such as an HA sensor with a unit and no `device_class`). The contract, the evaluator and the
validator live in `packages/types/src/composition/`; the runtime is the
`composer` builtin (`packages/system/src/builtins/composer/`), one isolated
runner (a group of one) for every declarative composition. Existing devices are customized under
[D663](../decisions/adr-0663-a-customization-owns-single-fields-by-a-claim-at-the-hub-write-chokepoint-and-removing-it-restores-the-native-slice.md).

- **Sources are `{ addonId, stableId }`**, never numeric ids (`stableId` is
  unique only per addon); the tracker resolves them and follows
  re-registration under a new id.
- **A composed cap is a native provider on the composed device**; a cap with
  methods serves each one by a `forward` command (below, D967); `getStatus` is
  the kernel default over the runtime slice,
  so a composed device is read like any other: `getBindings` lists it,
  `getProviderForDevice` resolves it, the status aggregate shows it. Writes are
  a seed, then merges.
- **Every field owns its availability.** Source offline, a failed or empty
  re-read, a deactivated sole wrapper → stale, last value kept. A cap the
  provider unregistered, or not bound on a device whose row exists →
  unavailable (never a stale number) but NOT fatal: a provider restart looks
  exactly like that, and the source's `native-registered` re-reads it. Only a
  source device GONE (two index reads agreed) is fatal: `null` where the schema
  allows it, else the device goes offline; the block goes `failed` naming the
  source, and stays so until the operator edits or restarts it.
- **Boot order of one apply.** Blocks on existing devices come up before the
  composer declares its own rows, which it does at most four at a time. A block
  that waits for its target is planned again while that declaration is pending:
  on the target's `device.bindings-changed`, and, while the target has no
  resolved id, on a bounded re-check. A live block that is built again logs
  `composition rebuilt` with the reason. The new runtime takes the old one's
  last level, count and stamp for the edge and counter fields whose reads and
  expression did not change (`composer/field-inheritance.ts`): a press still on
  at its first pass rings once, a restored stamp never does, and a source that
  was down is only a baseline (D716). One that went on and off between the stop
  and that first pass is lost. Nothing is taken over when the block writes
  somewhere else: another target, or a composed device rebuilt for a shape
  change. What the old runtime wrote wins over a seed read while it still ran.
- **No polling, no timers waiting for a source.** Sources are read once to
  hydrate; events do the rest, and the reconcile for a dropped event is the
  source's own (re)registration. A time window arms one deadline, and every
  evaluation is stored so a moved deadline reaches it. The tracker's copy of a
  source value is derivation input only, served to nobody (D224).
- **The operator's rename of a composed device is the name.** `setName` writes
  that name onto the composition block as well, and stamps `userNamed`. The
  composer's own copy of the block name does not stamp the flag. After a
  restart, a block that still carries the old name does not overwrite a row
  stamped `userNamed`; the block is brought into line instead.
- **A composed device is never deleted by a read that failed** (D49): nothing is
  declared or withdrawn while the `core_blocks` store has not loaded, a
  withdrawal needs two agreeing applies (the gate is seeded from persisted
  rows), and a row that fails to parse or whose plan no longer resolves (a
  release renamed a cap) is held by a capless placeholder, `failed`.
- **Saves are validated** (`coreBlocks.validateComposition`, the same verdict
  `createComposition` / `updateComposition` reach): capability fit, kinds,
  nullability, sources, cycles — refused by name. Reads answer `not-loaded`
  before the store loads (D315); writes are serialized and an update carries
  `expectedUpdatedAt`. Media passthrough and code fields (slice 4) are in the
  wire shape and refused by name today.
- **A built device's methods are forwards (D967).** A cap with methods on a
  `target.kind: 'new'` device needs a `forward` command for every method: it
  calls one mutation of one source device's cap, through the actuator
  dispatch path (`ForwardCommands`). Without `args` the input passes through
  minus `deviceId`; with `args` the template is the whole input and
  `{ $input: 'field' }` reads the caller's input. A consumable item's `reset`
  forward makes it `resettable`. The source is resolved on every command; a
  gone, unknown or failing source fails the call with a reason naming it, logged
  with `tags: { deviceId }`. Forwards on an existing target, `code` commands
  and `passthrough` stay reserved.
- **An EXISTING device can be the target (slice 2, D663, D944).** Nothing is
  declared. A feature ADDS a capability the device lacks and the composer
  CLAIMS those fields on the hub under the block id (`deviceState.claimFields`).
  A stored feature that would replace a capability the device already serves
  is refused (`native-capability-replace`), logged with `tags: { deviceId }`
  and the block id. A built device (`target.kind: 'new'`) is unchanged. A claim
  is handed back only when
  two applies agree (seeded from the claims index; a failed release is retried
  on every apply until it lands). The target's own REPLACED or uncomposed
  fields are read in the NATIVE view, so "invert state" never reads its own
  output; a read of the composition's OWN output (a cap it ADDS, or a field of
  its composed device) is answered by the composer runtime's record, never
  through the hub — through the hub it waited on the claim it creates, and
  camera 101's doorbell went unserved for 12 h (D670 amendment); whether a
  `device.state-changed` of such a cap is the native follows the claim the hub
  actually holds, not the plan. A field is handed back to the provider only
  when its source's unavailability is CONFIRMED (the row gone, or an
  unregistration a bindings re-read agrees with) and the block then reports
  `degraded`; a failed, first or empty read holds the field on its last value,
  its claim kept, and the block reports `starting` naming it (D49). The target
  row gone fails the block by name.
- **How a claim is served (D663).** The row keeps the native slice and, beside
  it, `$owned: { owner, mode, fields, values }`; the hub mirror keeps the
  native write as a shadow and serves the MERGED slice to every event and read,
  so no consumer changes and a release restores the native exactly. The
  claimed field set is explicit; a claimed field with no value yet is `held`,
  never native. The claims index is a listing projection written before the
  row (and after it on a release); a loaded index is authoritative, a
  malformed one is `not-loaded`. The native shadow is owner-only:
  `device.native-shadow-changed` reaches the composer alone, and
  `getNativeCapSlice` is admin-only. `getStatus` of a claimed cap is the merged
  slice for every caller that reaches the hub — the D13 resolver wraps the
  provider in a `Proxy`, and every transport entry that resolves by name asks
  `answerClaimedGetStatus` first; an agent-resident consumer of an
  agent-resident device does not reach the hub and sees the native. A device
  under customization cannot be migrated.
- **A replaced field whose source is confirmed unavailable is handed back**:
  the native value shows, the block is `degraded` naming source and field, and
  the field is re-claimed when the source returns (one authority at a time,
  D393). An ADDED field has no native to hand back to: it says `null` /
  `'unknown'`, or — for an OPTIONAL field such as `power-meter.power` — leaves
  the key out (never a stale value, never 0). One composition per existing device, by block id; its name
  (`customize:<addonId>/<stableId>`) is derived by the server and never shown.
- **An added cap is GRAFTED** onto the foreign device as a method-serving
  native (`DeviceContext.unregisterNativeCap` takes it back). A native always
  wins: a native that appears replaces the graft and the composer never
  re-grafts; a refused graft is named in the block verdict. **Rolling back
  below D663 needs every customization released first** — an older hub stops
  merging and native values reappear.
- **A composition may derive capability events from state (D670).** The
  capability declares the event and its numeric advancing state field;
  composition planning maps supported names explicitly to event categories.
  A native capability is not replaced (D944), so its provider remains the event
  authority. The runtime seeds the existing target before ownership side
  effects, evaluates stateful calls with per-field transactional memory, then
  advances the event high-water, emits to the event bus and writes the owned
  field in that order. A failed write cannot re-emit an already advanced event.
- Stateful expression calls use structural AST paths (`root/left`,
  `root/arg:0`, etc.), never source offsets or traversal counters. `rose`
  shares the sensor catalogue's rising-edge and first-sighting freshness rule;
  rises across one output field share a 2-second default debounce. `count`
  seeds from the target's effective value without counting the seed and only
  increments on a strict finite advance. If an accumulator source is
  unavailable after a value exists, its last value remains stale.
- **Disabled features remain stored but inert.** They are structurally
  validated, but excluded from source resolution, dependency/cycle graph,
  field/event planning, declarations, grafts, claims, writes and emits. An
  all-disabled composition can be running without a runtime.
- **A camera is a doorbell natively or by customization (D671).** The doorbell
  cap has no wrapper and no extension slot any more: a camera without a native
  doorbell gets one from a composed `doorbell` feature in its customization
  (the generic pulse card, `compilePulseOverride`, sources by stable
  `{ addonId, stableId }` refs). The `virtual-doorbell` addon and the
  one-shot migration that moved its numeric sources into such features were
  removed in slice 6. Releasing that removal requires the passive preflight —
  no `doorbell` binding naming `virtual-doorbell` — recorded in D671 as the
  operator's gate; it was NOT run when the code was removed. A stored
  activation that still names a retired wrapper is ignored (the cap resolves
  to its native) and WARNed once per (device, cap) with the call that clears it
  (`stale-wrapper-activations.ts`).
- **Rolling back below D659 erases compositions**: an older build strips
  `source` and rewrites the row. Export them first.

### A consumable derived from the device's own cap: a fountain's water

A consumable that is the SAME fact as a cap field is never bound a second time.
A pet fountain reports its tank on `pet-fountain` (`waterLevel` %, `waterVolume`,
`empty`); the `water` item of its `consumables` slice (kind `supply`, form
`tank`, not resettable) is derived from those fields by `petFountainWaterItem`
(`packages/types/src/capabilities/pet-fountain.cap.ts`): `level` is `waterLevel`,
and only a fountain that reports no level takes its verdict from `empty`. An
unreadable level is `null`, never 0 (D393). The pet feeder does the same for
its tank (`petkit-feeder-consumables.ts`).

For a composed fountain the derivation is in one place, `ComposedDevice`
(`writeSlice`): every `consumables` write of the composition gets the `water`
item appended to the composition's own items (a composition that names its own
`water` item keeps it), and every `pet-fountain` write re-publishes the
consumables. The device serves the `consumables` cap even when the composition
has no maintenance entity, so a fountain built from three entities still has its
tank in the device card's consumables list. Nothing is bound for it, and the operator picks
no entity for it. The drink counters (`lastDrink`, `todayDrink`, ...) and
`resetDailyConsumption` left the cap; core-blocks migration seq 3 drops them
from stored blocks.

A stored consumables list the Customize card cannot re-read (an item that
assigns two fields, an expression, a `reset` forward) shows the badge `Custom`,
not `Unreadable`: it works, the card just cannot edit it
(`projectKeyedArrayAssignment`).

### Power and energy belong to the electrical device (D951)

[D951](../decisions/adr-0951-power-and-energy-are-a-feature-of-the-electrical-device-not-a-sensor-beside-it.md).
`power-meter` is declared on sensors AND on the loads that draw metered power
(switch, light, fan, climate, water heater, media player, appliances, vacuum,
...). The Home Assistant import folds a plug's power / energy / voltage /
current sensors into its first control (`meterEntities`), keeping the sensor
children as Diagnostic (`foldedInto`). Customize offers "Power and energy": a
scalar target per reading, sharing one stored feature (`scalar-merge.ts`). Every
Customize source selector suggests the host's container siblings that fit
(`siblingSuggestions`), with no extension named.

### A lock reports an open door (D984)

[D984](../decisions/adr-0984-a-cap-may-declare-a-native-field-overridable-by-a-named-customize-extension.md).
A cap lists `customize.overridable: [{ path, by }]` to let one Customize target
REPLACE a native field; nothing else may. `lock-control` lists `state` for the
`door-contact` target: while the linked contact reads open, the lock's real
reported state is `door-open` (a native `jammed` wins), written through the
composer's claim and merged at the hub. `lock()` is refused at dispatch while the
door is open (the D963 redirect, composed with the media-player one in
core-blocks); `unlock()` never is.

What the lock itself reports stays readable: `overridable` names it (`nativeAs: 'boltState'`) and the
hub's merge serves it beside the replaced `state` while a contact is linked
([D1308](../decisions/adr-1308-a-replaced-native-value-is-served-beside-it-and-a-lock-has-two-readers.md)).
A reader that asks about the bolt uses `lockBoltWordOf` (`@dominevo/types`), never `state`. A lock that
can tell a bolt that did not go home from one that was withdrawn says so in `notFullyLocked`.

### A whole capability, linked as one (D1076)

A cap may declare `customize.links` (`CustomizeCapLink`): `{ id, sourceCap, mode, slot?, map?, apply: 'add' }`. The operator links a device once; the customization stores ONE `capLink` feature (`cap`, `linkId`, `source`), never a field per value.

- `project` (same cap, e.g. a dryer's `power-meter` from a plug's): `planComposition` expands the feature into the identity field claims of the cap (every top-level state field, `lastFetchedAt` as a clock) or the declared `map`, and the usual claim path serves the host's own slice.
- `reference` (a slot of another cap, e.g. `energy-system.heatPump` from `heat-pump-status`): no claim, no copy. A consumer asks `core-blocks.getCapLinks({ deviceId })` (non-admin) and reads the linked device's own cap; the answer is `not-loaded` until the store has been read.

The planner refuses by name: `link-undeclared`, `link-source-cap-missing`, `link-native` (a project link on a cap the host serves itself, D944) and `link-overlaps-fields`. `core-blocks.migrateCapLinks({ dryRun })` turns old per-field identity links into one `capLink` only when the claims stay identical, and reports what it left alone (a partial set, a source clock, an expression, an overlapping feature) with the reason.

### A fan's oscillation axes and preset, linked by hand (D1034)

[D1034](../decisions/adr-1034-a-fan-oscillation-axis-is-part-of-fan-control-linked-by-hand-and-judged-by-its-live-kind.md).
`fan-control` carries `oscillationAxes.{horizontal,vertical}` (`oscillating`,
`angle`, `sweepFrom`, `sweepTo`, plus the `min`/`max`/`step` limits) and
`setOscillationAxis`. A fan whose integration exposes each axis as a separate
switch or control gets them through `replace` targets the operator links in
Customize (section "Oscillation axes"); nothing is inferred from entity names.
The angle link also reads the control's own range for the limits; `preset` links
to a select's `value`. A `control.value` source is a union of scalars, judged by
the kind it reports now (`source-kind-mismatch` at save, `null` at read).
`setOscillationAxis` and `setPreset` on a linked fan are forwarded to the link
(`fan-link-forward.ts`, the D963 redirect): range and options are checked first
(`out-of-range`), a mixed linked/unlinked call is refused (`axis-not-linked`).
A fan preset is a desired fan-control state applied through these same methods,
reporting each field `applied`, `failed`, `refused` or `not-run`.

### A device's own on/off is its `switch` (power hint)

A cap that turns its device on and off declares how in its `*.cap.ts`, as a
`power` hint: a boolean field and its setter (humidifier, pet fountain), a state
field read through `offValues` with `turnOn` / `turnOff` (media player), or a
mode field whose `off` value is off and whose last non-off mode is restored
(climate-control, water-heater). The owner addon calls
`registerPowerSwitch(this, cap, provider)` after registering `cap`; the device
then carries a `switch` whose `on` is read from the owner's slice (`null` when
unknown) and whose `setState` routes to the hinted method. A mode device with no
known last mode refuses `no-last-mode`. The `switch` slice is a projection the
helper alone writes. The dishwasher has no hint, `fan-control` has no on/off
member. Guard: `scripts/check-power-hint.ts`
([D1042](../decisions/adr-1042-switch-is-the-one-on-off-control-built-from-the-cap-s-power-hint.md)).

### A device powered by a smart switch (`power-source`)

A device that hangs (a gateway, a camera) can name the smart switch that powers
it. The link is a Customize `add` target of the `power-source` cap: the stored
`power-source.switchOn` field reads the switch's `on`, and `offSeconds`
(integer 3-120, default 10, clamped when read) sits beside it.
`powerSourceLinkOfComposition` reads both from the STORED composition, never a
second copy (D676). The `core-blocks` builtin serves `powerOn`, `powerOff`,
`forceRestart` and `getStatus` as system methods taking a `deviceId`. A restart
is switch off, wait `offSeconds`, switch on, on an injected scheduler cancelled
on stop. Every refusal is a typed result (`switch-offline`, `switch-unknown`,
`restart-in-progress`, ...), logged with the device tag and the switch id.
The supply plug is never one of the device's own actuators: a link whose switch
is the device itself, or a source of the device's own `switch` feature (a
composed heater's plug, a switch-group member), is refused at save time
(`power-source-is-actuator`, `powerSourceActuatorConflicts`), and a link stored
before that check is refused on every action (`switch-is-actuator`).
It is manual by default, and separate from the native `reboot` cap, which it
never replaces or wraps. One exception
([D997](../decisions/adr-0997-a-device-provider-may-restart-its-own-device-through-power-source-as-bounded-self-recovery.md)):
a device's OWN provider may call `forceRestart` for its own device as a bounded
self-recovery. The Velux provider does, for a KLF-200 that stayed unreachable
for 10 minutes: only when `getStatus` says `linked`, one attempt per 30 minutes
(persisted across a respawn, a refusal counts), never with a live session; it
then waits for the boot and reconnects.

### Helpers: a group is a template, not an expression

[D944](../decisions/adr-0944-customize-attaches-a-fixed-set-of-extensions-and-everything-else-is-a-built-device.md).
A helper is an ordinary built device (`target.kind: 'new'`). The editor stores
a `composition.helper` spec — template id, reducer, members as
`{ addonId, stableId }` plus the field they read — and `compileHelper` projects
that onto features the composer already runs. Reading the block back returns
the spec, so the editor does not reopen it as an expression. A composition
with no `helper` is a free expression: device 4603's room average is that, and
`avg` / `any` still include a stale value.

Phase 1a is group templates, one per base reading (temperature, humidity,
pressure, illuminance, power, energy, battery, numeric) and one per binary
reading (motion, contact, leak, smoke, occupancy, binary), plus one appliance
template. That template is not a group reducer: one power reading (W) becomes
a washer, dryer or dishwasher whose running state is power at or above a
threshold, with a stop dwell long enough to ride over a wash pause. A numeric group
reduces by mean, median, min, max or sum. A binary group reduces by any or
all. Members are one device type (`Sensor`) and one catalog field. Occupancy
reads `motion.detected` or `binary.on`; a presence zone is not a boolean and
is not a member.

The projection is a field source `kind: 'aggregate'`, not `avg(...)`. Offline,
stale and unknown members are excluded and counted. They are never read as 0
or false (D393). The counts are the `group-status` capability (`included`,
`excluded`, `total`), session durability, no history — the series a later
statistic reads is the output cap's own history block. The output stays in the
members' base unit. A save that finds two quantities on one group is refused
`mixed-quantity`. Nobody reporting writes `null` on a nullable reading, omits
an optional one (`power-meter.power`, `energy` — the slice is replaced so
the previous number does not linger), or takes a non-nullable boolean device
offline rather than publishing false. A member that is gone fails the field.

`motion.isDetected` on a composed group reads `detected` from the slice and
throws when that field is unknown. The common source selector (#236) is asked
through `sourcePickForTemplate`: one device type, the catalog fields, up to
64 members. A switch or light group uses the same template: the operator
picks `at-least-one` or `all`, and a command is sent to every member that
binds that capability, including one that is offline. One member's failure
is recorded on `group-commands` and does not cancel the others. A light
exposes brightness and colour only while every member binds them; colour
modes are the features they all share. The live set follows membership and
`device.bindings-changed`.

Fan, cover, valve, lock, media player and climate groups use the same
fan-out with one method table per type (`actuator-methods.ts`). A row is shared
only when every member binds its cap and advertises the device feature it
needs, so a cover offers tilt only if every cover has it, and a call for a
method outside the shared set is refused by name without reaching a member.
A fan reports `switch.on`. The other five report `group-active.active`: their
own state is an enum, so the aggregate source carries `activeWhen` (a cover or
valve is active while `open`, `opening` or `stopped`, a lock only when
`locked`, a player while `playing` or `buffering`, a climate device unless
`off`). A state outside the list is inactive; a read that is not a state is
left out. **Unlocking a lock group is refused unless the call says
`confirm: true`** (`lock-control.unlock`, honoured by a group only), nothing is
sent or recorded without it, and the device page asks first. Locking needs no
confirmation. The per-member outcome of every fan-out is on `group-commands`.

### A crop camera: a derived camera showing one section of its source ([D1067](../decisions/adr-1067-a-crop-is-a-derived-camera-a-one-cell-composition-never-a-stream-of-its-source.md))

A crop is a helper kind, `crop`, a sibling of `grid`. Its spec
(`CropHelperSpec` in `packages/types/src/composition/helpers/spec.ts`) names one
source, a normalized rectangle on that source, a ratio preset (16:9 by default,
4:3, 1:1 or Free) and the profiles it publishes. The crop is a new device with
its own profiles. It is never a stream published on the source camera, so the
source's own profiles are not changed.

The camera-grid engine serves a crop and a grid through the same provider. A crop
compiles to a one-cell layout whose cell covers the whole canvas and whose source
rectangle is the crop. Its profiles, sizing, no-upscale rule and detection mapping
are the grid's. Detections of the source are mapped onto the crop, and a box
outside the crop is not drawn. Output is always re-encoded. `saveGridLayout`
refuses a crop, because a crop's rectangle is edited through its own block.

The word is CROP throughout; "zoom" is not used.

### Running from the device's own switch

A composed device of a type that offers "running", with an actuator switch (its own
`switch`) and no supply relation (`power-source.switchOn`), is running while that switch
is on. The default is computed at plan time and never stored; an authored running rule
wins, and the Customize running row has a "Follow the device's switch" toggle (OFF stores
a disabled, empty `running-state` feature as the opt-out). A supply switch is never a
running source: an appliance on a plug keeps its power while idle. The quick-run length of
a timed-run device is per device (`timed-run` status `quickRun`, edited through the derived
form), bounded by the type's maximum. See D1020.

"Turn on" with "Turn off after a time" is `timedRun.turnOnFor` for every runner (links,
automations, actions, schedules): the deadline is a stored row, it replaces one already pending,
and a device known to be on with none pending was turned on by a person and is left alone; one
whose state cannot be read is turned on, with its off. A hold until an area is empty, or until
the source that started it ends (D1353), takes a pending deadline over (`timedRun.releaseOff`). See
[D1315](../decisions/adr-1315-a-timed-turn-on-is-one-action-its-deadline-is-stored-and-it-never-turns-off-what-a-person-turned-on.md).

A timed run (the Run button) is offered on EVERY device that has a `switch` (D1097): the
`timed-run` wrapper declares `bindsWhenDeviceHas: ['switch']` and pet fountains by type, and
`getBindings` derives it per call, so a device that gains its switch after boot gets it with
no restart. Limits come only from `switchRunLimitOf(type, role)`; over the maximum is refused.

### Math (D944)

Five templates build a number or a yes/no from readings. A **threshold** turns
a reading into `binary.on` through the `schmitt` expression builtin: on at or
above the high edge, off at or below the low one, the last answer in between,
optional delays before each change, seeded from the restored output so a
restart does not flip it. A new threshold is off until it crosses the high
edge. A **sum** is the group reducer, so an unreporting input is left out and
counted, never read as 0. A **difference** is `a - b` and a **ratio** is
`a / b`, unknown when the divisor is 0 or unknown. All three need one
quantity: mixed quantities are refused at save naming both, and the result is
a `numeric-sensor` carrying that quantity (a ratio is dimensionless). An
**expression** is the expression engine over named inputs, validated at save;
unlike a group it keeps using an input's last value when that input goes
offline, and the template says so. A **derivative** is the rate of change of a
historised reading over a rolling window, per second, minute or hour, computed
from history like a statistic: the slope is taken between the first and last
measured sample, so a hole in the window neither counts as zero nor stretches
the elapsed time, and a window longer than the retention is refused. Its unit
is the source unit per time; the device carries no quantity of its own.

### Statistics and an integral (D944)

A statistic reads one historised numeric field and publishes min, max, a
time-weighted mean, the sum of a counter's deltas, the sample count, or the
change, over a rolling window or a calendar period in the hub's timezone. An
integral accumulates a gauge — watts become kWh, any other gauge becomes a
meter in base-unit seconds — and resets daily, weekly, monthly, or never.
Both are computed from device history and its rollups, never from an
in-memory buffer, and the same query after a restart publishes the same
number. A window longer than the reading's retention is refused at save. A
gap is not filled with zero: the statistic writes null, and the integral
holds its last total and counts the gap on `group-status.excluded`. The
source has to declare history; the selector says so when it does not.

The quantity of a statistic comes from the source field, and from the source
device only when the field leaves it open. The min, max or mean of a
temperature is a `temperature-sensor`, of a humidity a `humidity-sensor`; any
other quantity, a count and a change are a `numeric-sensor`. A helper saved as
a number before that is rewritten in place after start, keeping device, name
and room, unless something refers to its device: a reference cannot be moved to
another field, so that helper keeps its number and the log names the holders.
The series recorded under `numeric-sensor.value` stays in history under the
same device; the new readings start their own.

An edit of a saved helper keeps the reading it publishes: the editor writes a
number for a helper that holds a number. A save that would change it (the
capability, a field or the role), from any client and for any helper kind, is
refused while something else refers to the device, or while that cannot be
checked, and the refusal names the holders. With nothing referring to it, the
helper changes, and the device takes the new role on the next apply, also
after a restart.

## Personal devices reported by the app

The viewer app registers the phone or tablet it runs on as a device of type `DeviceType.PersonalDevice`. The provider is the addon `provider-personal-devices`: it runs on the hub, is forked, and is not grouped with other addons. The app reaches it only through the singleton capability `personal-device-app` on the hub. Every method runs with the caller's own session; no secret and no token is carried. The methods are `register`, `listMine`, `adopt`, `report` and `unregister`.

**Registration.** The key is (installation id, registrant user). `register` is idempotent for that key. Another user signing in on the same installation gets a new device. Right after the create, the provider sets the owner with `deviceManager.setOwner`. From then on, visibility follows the owner, admin and sharing rules of the device manager.

**Two records of one phone ([D1217](../decisions/adr-1217-two-records-of-one-phone-become-one-on-the-next-registration.md)).** When `register` finds several owned, same-kind, non-watch records for one (user, installation), it keeps one (the one last reported from, then the lowest id; with no record ever reported nothing is merged) and folds the others into it: the push registration moves first, then every reference through `deviceManager.repointDeviceReferences` (notifier groups, notification rules, timelapse and summary rules, the alarm announce list, mutes, walkie do-not-disturb, doorbell call entries, paired watches, and every automation or Action notify step that names the phone), a second dry run must find nothing left, and only then the duplicate is removed through the normal path. A refusal, an owner that did not answer or an interruption changes nothing more and is logged with the reason; the next registration completes it. The registration never fails because of a merge.

**Reports.** `report` is accepted only from the owner, on the installation that matches the device. An administrator is refused as well. Reports for one device are serialised and spaced at least 10 s apart; a dropped report is logged. A report carries `locations`, the fixes taken since the last report (1..500, oldest first; the last is the current position), so a phone that was offline delivers its whole trail in one call ([D1194](../decisions/adr-1194-a-location-report-is-a-batch-and-the-history-records-each-fix-at-its-own-time.md)). An array out of ascending `fixAt` order is sorted by the hub (stable, one debug line), never refused. Each fix is judged alone: older than the stored one, or more than 5 min ahead of the hub clock, is ignored, and ONE warning per report gives the counts. The trail goes to `device-history.recordCapSamples` first, each fix at its own `fixAt`; then the `location` state moves once, to the newest fix. A history that cannot take the trail NOW (starting, not answering, newest stored point unreadable) leaves the live position where it was and the report answers `accepted: false, reason: 'trail-not-recorded'` (battery, network and readings are still applied): the phone keeps the fixes and sends them again. That lasts three minutes at most, also when no other report comes: the device keeps the newest refused batch, offers it to the history once more at the bound and then moves the live position; if the history still refuses, those points are lost and one warning tagged with the device says so. The next failure starts a new count. A trail the history will never take (recording off for the device, fixes older than the stored ones) is accepted, or the phone would resend it for days.

**Background position.** A report may carry `positionAccess { background, permission: 'always' | 'when-in-use' | 'denied' | 'not-determined', precise? }`: whether the phone may report its position while the app is closed. The hub keeps the last answer (`null` = the phone never said, shown as "not known yet", never as "off"), logs one info line when it changes, and shows it read-only on the phone's page in the admin UI.

A watch is a personal device of kind `watch`, paired through one of the owner's phones with a one-shot grant ([D1190](../decisions/adr-1190-a-watch-is-paired-by-a-one-shot-grant-and-holds-its-own-credential.md)). A signed-in session calls `createWatchPairing` (grant `dwp_...`, five minutes, three live per user); the watch redeems it on the public route `POST /addon/provider-personal-devices/watch/pair` and receives its own device token. Every refusal is `401 {reason:'invalid'}`; an internal failure after a valid grant is `500 {reason:'failed'}`; a body Fastify cannot parse answers 400 or 415 before the handler. It refreshes it on `watch/credential` and reports battery and app state on `watch/report`, both served on device-extension planes. Removing the watch revokes the token; removing the phone only cancels the pending grants.

A report writes the device capabilities `location`, `battery` and `network-link` (type and SSID). The `network-link` device types include `personal-device`. Optional readings become accessory children on the first report that carries them: app state (enum sensor), steps and free storage (numeric sensors), pressure (pressure sensor) and ambient light (ambient-light sensor).

**An owner-less device after a crash.** If the process dies between the create and `setOwner`, the device is left without an owner. The provider removes such a row only when two reads 30 s apart both see the row present with no owner. A single read is not enough, and a missing row is treated as unknown and is never removed.

**Who lists a device.** `listMine` and `register` match the registrant user, not the current owner. After an administrator reassigns a device, the new owner can still `report` and `unregister` it, but the device does not appear in that user's `listMine`. This is a known edge of the current design. When the new owner's app registers, it gets a NEW record; the reassigned one stays theirs beside it.

**Who reads where a device was.** The owner and administrators: the stays (`listStays`, `getMovement`) and the `location` and `presence` history share one rule, `mayReadPositions`. Somebody the device is shared with sees where it is, and neither its stays nor its history. One way remains: the presence rows of a phone linked to a camera, below.

**After a change of owner ([D1250](../decisions/adr-1250-a-closed-stay-is-saved-with-its-address-and-recomputed-from-the-last-one.md)).** The new owner does not read where the former one was. The past (`location` and `presence` history, stays) is cut at `ownerSince` for everyone but an administrator, by the date of the nearest ancestor when the ownership is a parent's. The live state is emptied: the phone clears its own `location` and the Wi-Fi name in `network-link` when the fix (or its receipt by the hub, for a phone clock that runs ahead) is older than `ownerSince` (on the change, at activation, when the hub is reachable again, every hour), a late fix from before the change never moves it, and the places engine then writes presence `unknown` and drops the membership row. The live state is emptied AFTER the change, not with it: the new owner can read the old place for normally one event round trip, and for up to an hour when the event is lost (up to one more hour for `presence` when the `location` change is lost too), or longer while the hub or the provider is not running. The history has only the phone's own `fixAt`: with a phone clock ahead (at most 5 min, more is refused) the points of the last minutes before the change stay readable. An owner change made before this version, and a move under another parent, have no date and cut nothing.

**Presence flips after a change of owner, a known limit.** An administrator can always change the owner of a phone; nothing refuses it. The old position is emptied, so `presence` goes to `unknown`, and at the next report it goes back to what it was, although nobody moved. It happens wherever the phone is: at a place it reads Home, `unknown`, Home; away from every place it reads `not_home`, `unknown`, `not_home`. Nothing marks these changes, so an automation, a notification rule, or a rule in an external system that receives the state can take them for real ones: "becomes Home" (open the door, disarm) and "becomes `not_home`" (lock up, arm the alarm) can both fire at the second step, and "is not at Home" is already true at the first. It happens once per change of owner. There is no moment that avoids it: a person who wants no surprise disables the automations and rules that use the presence of this phone BEFORE the change, and enables them again only after its presence has left `unknown`, which takes one report of the phone, not just the change itself. The new owner's app registers its own device in any case.

**A phone linked to a camera.** With tracked events on, each presence change of the phone is also a sensor row of the camera. `pipelineAnalytics.getSensorEvents` leaves out the presence rows from before `ownerSince` for everyone but an administrator, like the history. The timeline marker of the same change stays readable to whoever may see the camera: it holds the name of the device, the time and a picture of that camera, never the place. Notifications already delivered stay with the person who received them.

**Unregister.** `unregister` is allowed to the owner or an administrator. It removes the device through `deviceManager`, so the tombstone and the device-removal hook described in [Deleting a device](#deleting-a-device-who-cleans-what-d864) apply. The provider's removal hook has one named no-op step, reserved for a future deregistration in the notification service.

## Deleting a device: who cleans what (D864)

Every delete (`remove`, the child cascade, `removeByIntegration`, a provider's
`remove`) converges on `deviceManager.removeDevice`. It deletes the row (identity,
name, location assignment), then runs one INDEPENDENT step per store it owns —
`keychain-secrets` (every owner's `device/<id>` values), `device-config`,
`runtime-state` (mirror first, then the slice), `field-claims`, `bindings` — via
`removal-cleanup.ts`. A step that throws does not skip the others and does not fail
the removal (the row is gone, so the operator could not retry it); it is logged once
and retried on a bounded schedule (30 s, 2 min, 10 min, then an error line). The
summary is one info line per device, `tags: { deviceId }`, with counts per store.
There is no boot-time sweep.

Per-device **settings** of every addon (`addon-device-settings`, written through
`ctx.settings.*DeviceStore`, the same rows in every process, D870) are cleared by the
`addon-device-settings` step in one statement (D865): no addon needs a settings handler.
Per-camera state is a key of the camera's settings (the broker's `probeSnapshots`,
`brokerProfile`, `rtspTokens`; the notification mute `notificationMuted`), so it goes with
them; the stream-broker and pipeline-analytics (notification centre rows) also implement
`device-removal-hook` for what is not a key. Per-device **data** that is not
settings (footage, events and their media, analytics rows, history) is removed by the
`device-removal-hook` capability, which device-manager calls on every provider after a
delete, with the same bounded retry. Both rest on a **tombstone** device-manager writes
for every delete (`device-manager:tombstones`: id, `deletedAt`, `providerAddonId`;
90 days; first removal step). An implementer that was down catches up from
`deviceManager.listDeletedSince({ sinceMs })` at hub link and every 6 h — from
tombstones only, never from a device being absent from a list. A device that is
unregistered, offline or whose provider is restarting is NOT deleted and gets neither
a tombstone nor a hook call. Training and retrain datasets are kept.

Data of devices deleted before tombstones is cleaned by an admin action, System ->
Data -> Deleted devices (`deviceManager.cleanupDeletedDevicesData`): a dry run with
counts per store, then an explicit confirm; the absence check needs two answered reads
of the device ledger and does nothing when one fails.

The rest of what other addons keep (stream-broker slot maps, snapshot cache,
notification rules, composer links, exporters) is still cleaned by that addon off
`DeviceUnregistered`, with its own reconcile as the backstop. The full per-store table
is in
[D864](../decisions/adr-0864-deleting-a-device-cleans-its-data-at-delete-time-store-by-store-and-the-keychain-is-purged-by-device-scope.md);
the split between settings and data is
[D865](../decisions/adr-0865-a-deleted-device-is-a-recorded-fact-settings-are-cleared-centrally-and-device-data-is-removed-by-a-hook-driven-by-tombstones.md).

## A bridge box is a Gateway (D976)

`DeviceType.Gateway` is the physical box that bridges a radio or serial protocol to the LAN (the Velux KLF-200, the Rademacher HomePilot, the Homematic CCU3).
It is not `Hub` (what one account exposes) and not `Container` (the functions of one piece of equipment), and its
products are not its children: they are siblings of the same integration. A Gateway has no capability of its own;
it offers `reboot`, `update` and `device-admin-link` when the box supports them, and nothing else. The Velux
addon is the reference: one integration (`account`, `instanceMode: multiple`) discovers one Gateway, a window
Container (cover plus rain sensor) per window with a rain sensor, and plain Covers.

The gateways today, and what each offers because its library really supports it: Velux (`reboot`, `update`,
`device-admin-link`); Rademacher HomePilot (`device-admin-link` only, the hub API reports an available update but
cannot start one or restart the box); Homematic CCU (`device-admin-link` only, the library has no CCU restart and
its firmware call updates a radio device by address, never the box). All three are integrations with a connection
test and a LAN scan that pre-fills the form; the old standalone path is removed, with no migration.

The cloud-account integrations offer a Gateway the same way and register no action, because the account API has none to give: Bosch SHC and Bosch HomeCom (`gateway:0`, always the first pick). HomeCom's circuits, hot water and heat pump stay siblings.

## Every device has an integration, decided first (D1256)

`adoptDevice` and `createDevice` ask `DeviceOwners`
(`packages/system/src/builtins/device-manager/device-owner.ts`) for the integration BEFORE they call the provider,
pass it down and write it. A refusal leaves nothing behind. A caller normally names no integration: it reads the
one used in the answer (`integration: { id, name, created }`) and shows a refusal's text as it comes.
`previewDeviceOwner` gives the decision without its effect; `moveToIntegration` (administrators) changes it later.

| The addon | Where the device goes |
| --- | --- |
| Reached one by one (`integration-shape.ts`: brings devices, `canTest` false, scans the network or is `single`) | its default integration, created and named after the addon when there is none |
| Needs an address or an account first | the integration the caller works in, else the lowest-numbered enabled one, else a refusal that says what to create |
| Has not read yet what its integration is (`kindUnread`) | a refusal, try again in a moment; never that integration |
| Composer, a core block | the integration of `core-blocks` |
| No device kind in `describe()` (personal devices) | none |

A child always has its parent's integration: registering it corrects its row. A failed add removes only a device
it made itself; when another add of the addon overlapped, the device stays and an error names it. Only `DeviceOwners` writes the column: never patch it on the row.

### Devices without one: the report and the repair (D1259)

`deviceManager.ownershipReport` lists each top-level device without a valid integration (`unowned`, `gone`, or
`foreign`: of another addon), with what the repair would do (`assign`, `create`, or `none` and the reason). It writes
nothing. Addons that declare no integration are in `byDeclaration`, not in the issues.

`OwnershipRepair` (`packages/system/src/builtins/device-manager/ownership-repair.ts`) acts on the same survey, and only
where the device can belong to one integration. A device whose integration is gone is repaired only when the addon
reaches its devices one by one; where an integration can be a connection it stays (`connection-gone`). The first pass on a hub only reports; it repairs by itself from
`repairsFrom` (a day later), on the next boot, addon start, integration change or device registered without an
integration. `repairOwnership` (administrators) repairs at once. What is left raises one alert per addon; the
administrator settles it with `moveToIntegration`.

The delete of an integration claims with `unownedOnly`: never a device that names another integration.
`removeByIntegration` answers `{ removed, failed }`. An integration with a device in `failed` is not deleted.

### What discovery offers, and what it refuses ([D1268](../decisions/adr-1268-a-found-device-is-offered-and-refused-by-one-rule.md))

`DiscoveryOffers` (`packages/system/src/builtins/device-manager/discovery-offers.ts`) judges every found device: for
the proposal list, for the tab of an integration (`listDiscoveryProposals({ integrationId })`), for a scan and at the
door that adds it (`adoptDevice`). Each answer carries `target` (where it would go, the owner rule asked without
effect) and `addedAs`.

| The found device | List and tab | Adding it |
| --- | --- | --- |
| is already a device of the same addon, in any integration | hidden; a scan keeps it, marked | the provider's own answer |
| is a device of ANOTHER addon | shown as added, with its name and integration | refused |
| is being added by ANOTHER addon now | shown | waits for that add, then refused or added |
| names no integration, and its addon has several | in the tab of every one that is on; the global list sends it to the default one | goes to the tab it is added from |
| goes to an integration that is off | shown, with the reason | refused, also through the adoption methods |
| was dismissed | hidden, also from a scan; `{ dismissed: true }` lists it, `restoreDiscoveryProposal` brings it back | allowed |
| names an integration that is gone | hidden | refused |
| comes from an addon that names the integration only inside `prefilledConfig` | left out of a scan, with a warning; one already stored is read with that name | refused, update the addon |

A provider that knows the integration (it found the device THROUGH a connection) sends the typed `integrationId`.
"Another addon has it" is the identity index's answer (D1059, `same-device.ts`): two strong identifiers in common, or
the MAC and the address, and no second device that fits. So a provider sends `identifiers` when discovery already
holds them; it makes no extra call for them. A provider that stores a device under another id than it finds it by sends
`onboardedDeviceId`, or its find counts as a second device. A read that fails hides nothing and refuses nothing.

| `identifiers` during discovery | Providers |
| --- | --- |
| MAC and address | Gree, ESPHome (when the board announces its MAC) |
| address; MAC when the WS-Discovery answer carries it; serial when a scan with credentials read it | Hikvision, Amcrest (ONVIF: no serial) |
| MAC and serial, as the source system lists them | Home Assistant |
| what the renderer describes | DLNA |
| none at hand | Reolink, Chromecast, and the gateways that are set up as an integration |

## A machine an integration talks to is a Host (D1064)

A Gateway exists only when necessary: a bridge box (D976). An account-only integration whose account has no machine to stand for (VeSync) creates none: its connection state is the integration's status.
A machine the integration itself talks to is a Host — one `DeviceType.Workload` device, role `host` — and carries what a Gateway used to:
its workload data, its admin link, its identifiers and, when it can restart, `workload.restart`. Unraid adopts one Host per server (WebGUI link,
identifiers, CPU, temperature and the array capacity as its disk; no restart). A UPS the server reports is NOT a part of the Host: each is its own `DeviceType.Sensor` device, role `ups` (a sibling of the Host), serving `battery` and `power-meter` (absent, never 0, when the API reports no power) with status, runtime, health, load, the voltages and the nominal power as numeric / enum accessory children. UniFi adopts each console as a Host whose `workload.restart`
calls `restartDevice`; switches and APs stay as they were. Their LAN scans propose the machine as a `Workload` candidate marked
`setupIntegration`. A Gateway row an older version persisted is retired on restore through the kernel's device removal (tombstone, D865).

## A hub is its own integration instance (D985)

A provider's physical hub (an NVR, a console, a gateway whose channels are the products) is a standalone
integration instance named after the hub, not a `Hub` device with children. The provider's default integration
finds hubs through the LAN engine (D977) and offers each as a `setupIntegration` candidate; picking one creates
a new integration whose connection is prefilled, and whose own discovery is scoped to that hub
(`device-adoption`, `integrationId`). `integrationInstances.createInstance` stores the candidate's `stableId` as the typed
`originStableId`, and `discoverProviders` hides every candidate that already is an integration's origin, once,
for all providers. `instanceMode: unique` is refused by the backend (typed `CONFLICT`), not only by the picker.
Velux keeps its Gateway (D976) and ESPHome keeps one integration with a board list (D978). A provider moves over
with a boot migration that turns each Hub device into an integration and re-stamps its children.

## A vehicle ([D1079](../decisions/adr-1079-a-vehicle-is-one-device-with-its-lock-and-its-climate-as-accessory-children.md))

A connected car is one `Vehicle` device. It carries `vehicle` (odometer, range, doors, windows, trunk, hood, tyre warnings, the 12 V battery, read-only), `location` ([D1080](../decisions/adr-1080-coordinates-are-the-location-cap-and-presence-stays-the-zone-verdict.md), the raw GPS fix, any device type may carry it) and `consumables` (a service due by distance, [D1081](../decisions/adr-1081-a-consumables-remaining-life-may-be-a-distance.md)). Its lock and its cabin climate are `Lock` and `Climate` accessory children, told apart by the roles `lock-vehicle` and `climate-vehicle`; the vehicle stands for itself in a container (`self`). Every reading is `null` when the car does not report it. `vehicle.requestRefresh` wakes the car, is admin-only and answers a typed refusal when the maker's quota says no; the scheduled re-read stays the core's. The device card and the first provider are not built yet.

## Which child a container stands for

A Container is shown by one of its children: its icon, its online state, the hero on its page, and the device a room suggests for a camera (D749). One function decides which, `resolveContainerPrimaryChild` in `packages/types/src/device/container-primary-child.ts`; the admin UI, the device rows, the device-name formatter, the room suggestions and the linked-device resolver all call it (the tiles, the room suggestions and the formatter through `resolveStandInChild`, below), and the viewer keeps a copy of the formatter. Its `preference` argument is required (`undefined` when the container declared none), so the compiler finds a caller that forgets it; each caller passes `primaryChildPreferenceOf(container)`. The order is fixed:

1. **The operator's pick** (`primaryChildEntityId`), when that child still exists.
2. **What the container declared** (`primaryChildPreference`): child keys, most preferred first, matched as `${stableId}-${key}` like `childLayout`. The first one that exists wins, so a piece whose children are all Sensors of one type still gets the right one (the Enpal System prefers PV, then the battery, then the house meter). A provider stamps it at adoption through `InitialDeviceMeta`; the device-manager stores it (`setPrimaryChildPreference`). A restore passes no initial meta, so a provider whose containers predate the declaration re-stamps it when the device activates, only when the row has none (the Enpal piece does, `enpal-preference-backfill.ts`); the operator's pick is a separate column it never writes.
3. **The type rule** (`CONTAINER_PRIMARY_CHILD_RULES`): a container type that IS its function, a heat pump, stands for itself (`self`).
4. **The heuristic**: a child with a role, then the namesake child, then the type priority shared with Home Assistant (`scripts/check-container-priority-in-sync.ts`).

Never pick by the order a provider's response listed the children in: that order is not part of any contract, and a firmware update reorders it.

### Only a Container is shown by a child (planning#1524)

That function answers WHICH child. Whether a device is shown by a child at all is a second question, and one function answers it too: `resolveStandInChild` in `packages/types/src/device/device-grouping.ts`. Only a structural Container (`isStructuralContainerType`) stands in with a child. Every other type is itself, even when its row still carries a `primaryChildPreference` or an operator pick from the time it was a Container: a thermostat, a plug or a shutter that folded (D1204) keeps firmware and diagnostic children, and a tile that answered one of those showed an `update` card in place of the thermostat. The device tiles (`deviceTiles.getTiles`, its denied check and `getTileChoice`), the room's suggestion for a camera (`device-select-filter.ts`) and the device-name formatter (`parentAsksWhichChild`) all apply it. A child of a non-Container parent still counts toward its parent's area and its `childIds`. A pick or a preference left on such a device is not read; the tiles provider says so once per device per process, at debug, with `tags: { deviceId }` (`primary-child choice ignored`, from `standInSourcesIgnored`), never once per read.

### A person's own tile choice (planning#1543)

The operator's choice of value and controls is stored on the device (D1223). A person's own choice is kept by the app and sent with the read (D1242): `choices` on `deviceTiles.getTiles` and `getDeviceDesigns`, `choice` on `getDetail`, `run` and `runControl`. It wins over every stored choice field by field, and a key that is no longer a candidate falls back to the stored one, then to the automatic pick (`mergeOwnTileChoice` in `packages/types/src/device/tile/tile-choice.ts`). An entry names the id that was asked for, also when a child stands in for it; one for a device not asked for or not visible is ignored. `getOwnTileChoiceOptions` lists the candidates to anyone who may view the device, with the stored choice and the automatic pick beside them. A choice never opens a control: the provider also judges the tile without it.

### The sections, their sources and the rooms of folded children (planning#1547)

`deviceTiles.listSections` answers two optional fields beside `locations`. `sources` groups every visible device, containers and folded children included, under the addon that owns it, by the display name in its manifest; it is absent, never empty, when the names cannot be read, and a device whose addon has no name is in no source. `childLocations` lists only the folded children, each under its OWN area, with the area ids of `locations`; a child without an area is in none. An empty `childLocations` means none, an absent one means an older hub.

## What the hero model states for a device page (planning#1422)

`buildHeroModel` (`packages/types/src/device/hero/`) is the one place that says what a device offers and what is wrong with it. Every surface draws its answer; none works it out again.

**Commands follow the state and the provider.** `hero-contributions-devices.ts` lists what a robot offers in each state:

| | Vacuum | Mower |
| --- | --- | --- |
| Cleaning / mowing | Pause, Stop, Return to base | Pause, Return to base |
| Paused | Resume, Stop, Return to base | Resume, Return to base |
| Returning | Pause, Stop | (the capability has no such state) |
| Error | Start, Return to base | Start, Return to base |

The mower capability has no `stop` method, so no Stop is offered. A command also has to be in the binding's `implementedMethods` (`getBindings`, carried by `HeroModelInput.implementedMethods`): one the provider does not implement is left out, the suction picker included. A binding without `implementedMethods` did not say, and keeps every command.

**What is wrong is stated, and what is not known is absent.** `hero-contributions-health.ts` writes two optional fields on the model:

- `faults`: the faults the `error` capability reports, the principal first, each with `code`, `label` (from the provider's catalog entry when it names one, else its English), `severity` and, on the principal alone, `since`. `[]` means the device answered that it has none. Absent means nobody knows: no `error` capability, or not read yet (`active: null`).
- `offlineSince`: the last `online` transition in `device-status`, only while the model's `state` is `offline`. It is absent when the slice is a placeholder (`unknown`), still says online, or holds no real moment.

Both times are epoch milliseconds. A client that finds no time says "offline" or names the fault and stops there.

**A movement that needs a confirmation says so.** Open, Close and the position and tilt sliders of a garage, a gate and a door (`cover-garage`, `cover-gate`, `cover-door`) carry `confirm: 'press'`; Stop never does. An action always has the field (`null` = no question); a slider has it only when it asks. `resolveControlCall` returns the same word with the call. The hub states the question and does not refuse a call made without it: the surface asks. A tile, its row and a widget keep their own words (`garage-open`, `garage-close`), which cover the same three covers (`TILE_GUARDED_COVER_ROLES`, the one list): installed apps know only those two.

## The temperature on a tile (planning#1524)

A thermostat and a water heater lead with the temperature the device MEASURED: `tile.value` is the current temperature with its unit (`20.9 °C`), and `null` when the device does not report one. It is never the target and never `0` for a missing reading. Both numbers also travel apart from any sentence, on the hero model and on the tile, as `thermal`:

```json
{ "current": 20.9, "target": 19, "targetRange": null, "unit": "°C" }
```

On the tile, `current`, `target` and both ends of `targetRange` are numbers IN `unit`: a renderer writes them with it and never converts. `unit` is always `°C` today, because the hub holds Celsius; `thermalOf` in `project-device-tile.ts` is the one place that names the unit, and a display unit would convert the numbers there, together with it (the hero model's `thermal` has no `unit`: it is always Celsius). Each number is `null` when the hub does not know it. `target` and `targetRange` (`{ low, high }`) are mutually exclusive, and the mode decides (`climateTargets` in `hero/climate-view.ts`): the range counts only in a range mode (`heat_cool`) that reports both ends, and `target` is then `null`; in every other mode `targetRange` is `null`, even when the provider still holds the last band. The sentence of the `climate` fact reads the same pair. Which device carries the field is decided by its kind, not by a binding (`leadsWithOwnTemperature` in `tile/level-spec.ts`): absent on a device that is neither a thermostat nor a water heater, even one that binds `climate-control` (a heat pump, a vehicle), and while the device is offline or unanswered. A device that is off keeps the target the hub still knows. Because the headline already reads the measured temperature, the detail card's `climate` fact is restated as the goal alone (`19°`, `19–24.5°`) and dropped when there is none, so no surface reads the same number twice. A heat pump, a vehicle and a humidifier lead with their state by their level spec and carry no `thermal`, on the tile and on the hero model alike.

The setpoint stepper (`secondary.setpoint`) needs a writable range: a provider whose `climate-control` slice publishes no `minTemp` / `maxTemp` gets no stepper, and the target is then readable only from `thermal.target`.

## Asking whether a device is a container

Four questions used to share one comparison (`type === DeviceType.Container`), and some sites also counted the types that declare a primary child. Each question has a function in `packages/types/src/device/device-grouping.ts`; a site asks the one it means:

- `isGroupingDevice(meta)`: a Container or a type in `CONTAINER_PRIMARY_CHILD_RULES` (heat pump, vehicle, personal device). It groups children and asks which one it stands for.
- `isStructuralContainer(meta)` / `isStructuralContainerType(type)`: exactly `DeviceType.Container`. The location cascade, the container's own card, its children's "part of" label.
- `isPickable(meta)`: an operator can pick it as a target. A structural container is never a pick, whatever capabilities it carries: its children are picked in its place (D356). The type decides it, not `hasFunctionCap`, because every device carries capabilities outside `DIAGNOSTIC_CAPS` (`device-status`, `feature-probe`, `device-ops`) and the flag reads `true` for a container too. Any other device is judged by the hub's `DeviceInfo.hasFunctionCap`, computed by `device-manager` from the device's NATIVE caps (`nativeCapNamesOf`: local registry, push-fed worker caps, cluster handshake; the same feeds `getBindings` folds). A device whose only caps are diagnostic (battery, network-link, resync, device-admin-link, live-view-link: `DIAGNOSTIC_CAPS`) reads `false` and is not a pick. `undefined` means no native cap has registered yet: unknown, not absent (D315), and the device stays pickable. The linked-devices write refuses a `false` only for a probed device: a worker still registering may have registered part of its caps. A link stored to a container before this rule is kept in the list, resolves to the container's primary child (`expandContainer`), and the editor shows it as unavailable with the reason.
- `hasOwnStateType(type)`: it has state worth recording and transitions to register (history, `device-transitions`). A Container is a place.

`scripts/check-no-raw-container-type.ts` refuses a new raw comparison outside `packages/types/src/device/` and the providers, which create containers. The viewer keeps its own copies until it adopts these.

## How a device is named

A device has one stored name. What a screen paints is a different string, from one function (`formatDeviceName` in `@dominevo/ui-library`, mirrored in the viewer at `viewer/src/data/device-name.ts`).

A child under a container is named from its role or type, in the active locale's short form (Motion / Movimento, Battery / Batteria, Camera / Telecamera). A stored name that is only that stock word is replaced by the short noun. A name the operator wrote (`display.label`, or a remainder that is not a stock word) is kept. The compact form is the container's name alone when this child is the container's only meaningful child, or when the child's own name is the container's name. Otherwise it is `container · noun`. The full form is `container · noun` unless the noun is the container's name. Nested, under the parent row, is the noun alone. A room is appended only by the `with-location` form, and only when that room is not already one of the segments.

Diagnostic children (battery, temperature, humidity, illuminance, signal, last-seen, a plain number or enum, an update) do not count as the container's meaningful child. Parent names come from one slim device list shared by the page, never a query per row. Until that list has answered, the stored name is shown. Search still matches the stored name.

## A device's identity: declared identifiers, not metadata ([D1059](../decisions/adr-1059-a-device-identity-is-declared-by-its-provider-not-written-into-metadata.md))

`metadata` is free-form display text anyone with `setMetadata` may overwrite. A device's identity — MACs, `<manufacturer>:<serial>`, `<vendor>:<id>`, a machine UUID, a hostname, an IP — is the separate typed field `identifiers` on the device row. Only the provider that owns the device writes it: `this.declareIdentifiers({ mac, serial: { manufacturer, serial }, vendorUid, host })` from a `BaseDevice`, or `declareDeviceIdentifiers(...)` from a populator. Values are normalised by `normaliseIdentifiers` (a malformed or placeholder value is refused and logged with the device tag); each entry records `origin` (`read` | `derived`) and `readAt`; how much a key proves is `identifierStrength(key)`, never stored. Providers DUPLICATE these values from the `metadata` keys they already write (which stay, for display); nothing moved out of `metadata`. A declaration is merged kind by kind (`mergeIdentifiers`): a kind it carries replaces the stored one, a kind it lacks is removed, and a kind listed in `unread` (the read FAILED — e.g. a camera's network probe threw) keeps its stored value. An empty declaration is not sent. An unchanged value keeps its first `readAt`, so re-declaring on every connect writes and emits nothing. The operator sees them in Device Info → Hardware, read-only. `scripts/check-device-identifiers-declared.ts` fails a provider that writes a MAC / serial / uid into metadata without declaring it.

## Identity links ([D1063](../decisions/adr-1063-two-devices-are-linked-only-on-identifiers-their-providers-declared.md))

Two devices of different integrations are linked only on identifiers their providers DECLARED — never on a guess (D356), and never by hand. Besides its own identity, a device may declare what is ATTACHED to it with `this.declareAttachedIdentifiers(...)` (`deviceManager.setAttachedIdentifiers`, its own `attachedIdentifiers` column, the same merge and `unread` rules). A UniFi PoE port declares its last wired client's MAC and IP this way; those never count as the port's own identity.

The identity index in `device-manager` pairs rows into candidates of two kinds:

| Kind | Evidence | Sides |
| --- | --- | --- |
| `same-device` | the two devices' own identifiers match | either order |
| `poe-power` | a port's attached identifiers match another device's own | `a` = the port (role `poe-port`), `b` = the powered device |

A strong match is `auto`. A single weak key, a port that reaches two devices or a device reached by two ports is only a `proposal`. `IdentityLinkReconciler` keeps one `identity-links` record per pair — `proposed`, `linked` or `dismissed`, with origin `auto` or `operator` — on every identity change, coalesced, with no timer:

- An `auto` candidate links and emits `identity-link.created`.
- A proposal waits for Confirm or Dismiss on the device's Hardware tab. A dismissed pair is never proposed again, and Unlink dismisses.
- An `auto` link whose evidence is gone is lost (`identity-link.lost`). An operator-confirmed link is kept, flagged `evidenceGone` (the Hardware tab shows "No longer matched"), and stops acting until the operator unlinks it or the same evidence returns: it contributes nothing and `power-source` refuses through it.
- A port whose client left declares the last MAC `unread`; it is stored as retained (`attachedRetained`). When another port FRESHLY reads that MAC, the retained side's pair is dropped and the fresh side links — a camera moved from port 7 to port 9 follows to port 9. Two fresh reads of one MAC stay a proposal.
- Deleting either device deletes the link (the `identity-links` removal step) and emits `lost` with reason `device-removed`.

`listIdentityLinks` answers `not-loaded` until the store is read.

A `linked` link contributes the Customize features its kind declares (`IDENTITY_LINK_KINDS[kind].contributions`). For `poe-power` that is `power-source` on the powered device, sourced from the port's `switch.on`. The camera's restart then power-cycles the port, the same as a hand-made link (§ "A device powered by a smart switch").

`core-blocks`' `LinkContributionReconciler` writes the feature through the ordinary composition API, stamped `contributedBy: { linkId }`. It is skipped when:

- the device serves the cap natively;
- the operator already set that target;
- another link already stamped it.

Its `enabled` toggle is the operator's and survives every pass. When the link goes, only stamped features are taken back. Customize says "Added by a device link" on such a row.

In Customize, the off-switch for a stamped feature is `enabled: false` only: the row shows an Active toggle and no delete. A composition write that drops a stamped feature, or a block delete that would, is refused with the problem code `link-contribution-removed` ("switch it off instead; unlink the device to take it away"). An operator edit of a stamped feature's target drops the stamp — the feature is the operator's from then on.

A pass runs on an identity-link change, when the reconciler is armed, and after any other writer's create or update through the composition API — no timer. A stale `expectedUpdatedAt` re-reads and retries, three attempts per host, then a warn tagged `deviceId`. Because `identity-link.*` events may be dropped, `power-source` also checks the link when it acts: a feature stamped by a link that is not `linked`, is flagged `evidenceGone`, or names another port, is refused as `link-lost` (and a pass of that host is requested); a links read that fails or is `not-loaded` is refused as `link-unknown`.

## Folding a container into its primary child ([D1204](../decisions/adr-1204-a-container-folds-only-on-its-provider-declaration-and-its-references-are-re-pointed-before-the-child-is-removed.md))

A container with one meaningful child (a lock whose only useful endpoint is the lock) can collapse into a single device of the child's type. The provider declares it, the kernel never infers it: `BaseDevice.getContainerFold()` returns `{ type, primaryChildKey }`, re-sent on every `registerDevice` and stored in `DeviceMeta.fold`. Device-manager applies a declaration by itself (`createFoldAutopilot`, `container-fold.ts`); there is no cap method and no operator step.

A pass runs when a parent or its child registers (and when a child is linked to its parent) and once at boot over every parent with a declaration; there is no timer. A pass runs the same dry run the apply always did and applies only when it is clean. Every step is re-runnable after a crash:

1. Re-point the child's references to the parent (`repointDeviceReferences`). Every addon in `REPOINT_REQUIRED` that is INSTALLED (the addon roster, not the capability list) must be listed AND answer `ok`; an installed owner that has not registered its `device-removal-hook` yet refuses as `owner-not-ready:<addonId>`, and its readiness event (`system.ready-state` for `device-removal-hook`) re-judges the parents that waited for it. No reference may be `cannot-repoint`, and a `settingsLost` entry of `unknown:` (the settings store could not be listed) refuses as `settings-unknown`. Otherwise nothing is applied: one warn tagged with the parent's `deviceId` names each blocker and the reason, and the same set of blockers is not logged again (a changed set is). To unblock a `cannot-repoint` reference the operator fixes or removes the named reference (for example the hand-edited automation); editing it does not trigger a pass, so the fold is re-judged by the next register of the node or of its child, or by the next hub boot. The applied line (`container fold applied`) names `settingsLost` and `externalIdentityChange`.
2. Under the meta write lock, stamp `fold.appliedAt` and add the child's key to the durable `foldedChildKeys`.
**What the re-point reaches in core-blocks (planning#1464).** Linked triggers, compositions and internal actions, and also the schedulers and the recipe automations. They share ONE walker of device references (`mapDeviceIds` in `@dominevo/types`): a scheduler's step targets at any depth, its `activeWhen` and point conditions; a recipe's triggers, conditions and steps; an instance of a template through its input kinds (`mapTemplateValueDevices`), re-expanded. A scheduler is written through its store (the save refuses a scheduler naming ANY missing device, which must not block an unrelated re-point), then the engine reloads. A hand-edited recipe is told by a stored fingerprint, not by comparing with today's generator: a recipe block carries `generatedHash` (the fingerprint of its code when the generator wrote it, stamped on every save and backfilled at boot when the code equals today's generation), so a record written by an older generator is still re-pointed while one whose code changed afterwards is not; a template instance keeps its own stamp. A template that cannot be read (gone) or a template store that is not ready never reads as "does not name the device": the fold answers `cannot-repoint` (or fails and is retried), the deletion throws while the store is not ready and reports a gone template in the log. Hand-written code answers `unclear` by default. It answers `no` only when the id does not occur outside comments (as a number literal, including `7.0`, `0x7`, `7n`; as a string or template chunk that is just the id; inside `${ }`; a longer number such as 17, 7.5 or 410 for 41 is not an occurrence), or occurs only as the value of a duration or level key from a short list (`delay`, `ms`, `seconds`, `level`, `brightness` …) or as the argument of the generator's `sleep`. It answers `names` at the certain positions (a `deviceId:` / `ids:` key, the device argument of `readCapSlice`, `readField`, `.call` and `lockPrincipalPasses`, a comparison with a `deviceId`). Every other occurrence, a comparison with a reading, arithmetic, a constant, an alias or a string, is `unclear` and the fold refuses with the line; a threshold that equals the id costs a refusal the operator can read. An id built at run time (`3 + 4`, read from a map) cannot be found at all. A regenerable automation is judged from its recipe, never by this reader, so a generated threshold equal to the id does not block a fold (specced), and a spec runs the REAL generator over every `when` leaf kind that takes a device. An instance whose template is gone is judged first by what it holds: its values name the device (refused) or they do not (it does not block other folds). A fold refused because an owner answered `failed` (`owner-failed`) is judged again when a removal-hook owner reports ready, when the parent registers again, and in the boot pass; there is no timer. A hand-edited recipe or hand-written code naming the device answers `cannot-repoint`, so the fold refuses. DELETING a device uses the same walker: it leaves step targets (a step with no device goes; a schedule with no step left is KEPT and switched off, logged with the device tag); a trigger or condition that names it is kept and reported as missing; a recipe whose only action would be lost, a template instance and a hand-edited block are kept and reported. A save that names a deleted device is refused as "device N no longer exists" (`VocabActionError` carries `deviceId`, `stepIndex`), and an unknown existence read is never "missing".
3. Remove the child through the normal removal path (tombstone, removal hooks). The re-point comes first because the hooks delete automations and exports.
4. Reload the parent through its provider. A provider that does not change type yet stays `reload-pending`; a register reloads an applied parent at most once per process, the boot pass once more.

A node declared foldable at its very FIRST register has no child and nothing that refers to one: the register itself stamps `appliedAt` and the key, before the provider spawns the child, so the child is never built, and the pass reloads the parent so it builds the declared type. An applied fold is frozen: a later register never re-runs it.

The provider reads `foldApplied()` and builds the parent as the declared type with the child's caps. The spawn path drops any child spec whose key is in `foldedChildKeys` (a debug line: a container that still declares its folded child says so on every probe), so a folded child is not respawned by a provider restart; a failed read of the keys spawns nothing that round. A folded parent passes its room to its descendants (`passesRoomToChildren`): a structural container or a parent with folded keys, never merely "has children", so a camera stays out.

**Providers that fold.** The Matter broker folds a single-lock node (D1204 P1); the Homematic provider folds a device with exactly one actuator into a cover, switch, light, climate or lock (P2). The Dreo provider folds a fan into its fan child, and the Velux provider folds a window with a rain sensor into its cover (the rain sensor stays its child); both decide it from what the row persists (the model, the product kind), never from a cloud or gateway answer, and rebuild the folded row through a fold-aware class: Dreo names its container by the stable-id shape and a folded one by its fan type, so it needs no meta read; Velux (whose container and plain cover share one id shape) reads `meta.fold`, and refuses to build a cover row while its meta did not load (a placeholder meta would build a plain cover over a folded window) so the restore retries instead of guessing. The other Dreo families (purifier, heater, humidifier) stay containers. Neither provider keeps per-device settings of its own, so neither registers a `device-removal-hook`. Homematic lists one form per persisted actuator (`getContainerForms`), so a device with two relays stays a container by its own rule and can be made either relay by the operator. It persists the actuator facts on the container (`config.actuators`) because the child is gone after the fold (a second, separate read must confirm them before the fold is declared), and restores a folded row by the shape of its stable id (`deviceClassForRow`), since the row carries the actuator's type.

ESPHome lists one form per control of a board (`config.controls`, [package notes](../addons/addon-provider-esphome.md#the-form-of-a-board)). The rule both share is `packages/types/src/device/container-controls.ts`: one form per control, and a lone control is taken by itself unless its provider says no (`foldsByItself`). A provider made of controls uses it rather than writing another; it brings only what a control is, when two records of one are the same, and its name. ESPHome leaves a board alone when it is more than its one control (`otherMainParts` in `esphome-board-controls.ts`), when it is called after a way in, and until its parts were read by the rule of this version (`partsRule`).

**The form of a device ([D1216](../decisions/adr-1216-the-operator-picks-the-form-a-device-takes-the-core-keeps-the-pick-and-a-register-never-changes-it.md), planning#1459).** A provider may LIST the forms a container can take (`BaseDevice.getContainerForms()`: `{ key, type, label }`, the key an accessory `childKey`); its own rule (`getContainerFold`) is the AUTOMATIC form. The list travels with every register as `forms` and is stored in the core-owned column `formOptions`; the operator's pick is `formChoice`, also core-owned, so no register changes either. The proxy sends the provider's rule as `fold` next to `forms` and never reads the pick; the core resolves the fold from its own `formChoice` under the device lock at the register (`resolveDeclaredFold`, `foldForChoice`): none = the provider's rule, `container` = no fold, a key = that form's fold, an unlisted key = no fold and one warn tagged with the `deviceId`; a declaration the pick overrides is dropped and logged. The apply re-checks the stored fold against the pick before it re-points and at the stamp, and drops one that disagrees. `deviceManager.getDeviceForms` / `setDeviceForm` (answered to a device through `resync.getForms` / `setForm`, `resyncThroughAdoption`) list and change it: `dryRun` judges with the fold dry run and changes nothing; an apply reads, checks and stores the pick and the declaration in one lock section, runs the same pass as the automatic fold, and, if it did not apply, puts back what it replaced only while the row still holds its own write, returning the refusals. The apply records on the fold record what it re-pointed (`fold.repointed`), which is what the way back reads (below). A provider that lists no forms but declares a fold has that one form (`formsOfDeclaredFold`). At adoption, `perCandidate[id].form` is checked against the candidate's `forms` before anything is adopted (an unknown key, or any key for a candidate with no forms, is refused by name), and the provider passes it to `allocateDeviceId({ formChoice })` so the row carries it at its first register.

**What a fold carries, and what it loses.** The device takes the role its child has at the moment of the change, none included; the role it had itself is kept on the fold record (`ownRole`) and comes back with the container, so a role never outlives the form it belonged to. The child's name and room are not taken over, but the record keeps them and `DeviceInfo.absorbed` serves them: the check that keeps the assistant from proposing a way in (`isWayIn`) reads them beside the device's own, so a relay called "Gate" is still left to a person on a board called something else. A page and a tile ask by the ROLE of a cover, not by a name. A device folded before the record kept the names has none. References move through `device-removal-hook`. What no owner can move is named in the preview as `lost` (`container-fold-lost.ts`): the dashboards and the access of people that name the child, its tags, its name in templates, how its values are shown. An owner that did not answer is in `unread`, never counted as nothing.

A re-point is judged with the shape the device takes, in the dry run and in the write (`PostFoldTarget` in `core-blocks/composition-api.ts`): the type of the form, and the capabilities of the child beside its own, wherever a composition names it: as the device it customises, as a source, as a member of a group. The write comes before the device changes. When an owner refuses it, a form somebody picked is given back: what had moved returns to the child. A fold that is declared (by the provider, or as the next form of a folded device) stays half done and is tried again by itself, at the distances of `BACK_RETRY_DELAYS_MS` and when an owner becomes ready.

**Back to a container, and from one form to another ([D1327](../decisions/adr-1327-a-folded-device-goes-back-by-creating-its-child-again-and-returning-only-the-recorded-references.md)).** `setDeviceForm` on a folded device goes back first and then, for another form, folds: one operation, one preview. The dry run answers `back` (the child it creates, what `moves`, what `stays` and why, what is `lost`, which exports get a new identity), `report` (the next fold) and a `stamp` that names all of it; an apply that folds or goes back needs that stamp (without one it is refused) and refuses with `state-changed` when anything differs. A change of a folded device is judged once more when it is alone on the device; a plain fold compares the stamp only when it is asked. The parent keeps its id, its name and room, and the history recorded while it was folded; the child is created again by its provider with a NEW id and the provider's name, and gets back the per-device settings the integration keeps on the parent, with the values they have now. ALL of them go, not only the ones the fold took (`only.settingsOf`): a setting made while the device was relay A was made for relay A, the container reads none of them, and left behind it would apply to relay B.

The next form is judged as the device will be after the way back: the fold's dry run sends `targetWithout`, the references that leave the parent first, and an owner whose answer depends on what the target already has (`core-blocks`, the Matter and Homematic settings) judges without them (`leavesTarget`). Each entry of `stays` says what it may do once the device is something else: `risk` is `may-stop` (it names a device that no longer has the capability) or `other-control` (it acts on the form picked next). `cause` says why it does not move, when there is a reason to give. An export that the outside still recognises answers `keepsIdentity` (ONVIF keeps port, MAC and UUID) and is not in `externalIdentityChange`.

The stamp travels through `resyncThroughAdoption`, which is compiled into each addon: the current copy always sends it, `null` when it has none, so an apply where it is ABSENT comes from an older addon and the refusal (`confirm-lost`) says to update that addon. `scripts/check-resync-bundlers.ts` names the addons that bundle the helper.

What goes back is what the fold recorded and nothing else: the re-point carries `only` (`repoint-selection.ts`), an owner that honours it answers `selected: true`, and one that does not is never asked to write. A reference the parent also held (`merged`, `shared`) stays, and so does everything named on the parent since; a fold from before the record has nothing to give back and the preview says so (`recorded: false`).

`formChange` on the device row is the journal. `commitBack` writes it in the same row write that removes the fold and the key, so from there the operation always ends: a register of the parent or the child, a ready owner, or the boot pass advances it (`driveBack` in `container-unfold.ts`), and every step is re-runnable. While it stands, `getDeviceForms` answers `changeable: false`, and a register in the old form is stored as a container. A child the provider does not create again leaves it `pending`. A reference its owner refuses, or an owner that does not answer, is tried again at spaced times for about a day (`BACK_RETRY_DELAYS_MS`): `tries` and `retryAt` are on the row, only a try that was due counts, so neither a burst of registers nor a restart uses them up, and an owner that becomes ready brings the next one forward. What the confirmed preview already said would stay, and what an uninstalled addon held, holds nothing up. The exception is a setting of the integration: the next fold is refused (`settings-held`) while one made for another form is on the device, also after the tries are spent, because it would apply to the new control. Removing that setting from the device frees it, also when its child is gone; a register does not ask again, an owner that becomes ready, a boot or a pick does. `getDeviceForms().reasons` says what a change under way waits for.

The hub never answers a sentence here. `refusals`, `reasons`, `waiting` and the `cause` of what stays are a `code` with what it is about (`owner` an addon id, `part` a name, `thing` a reference), and the page has the sentence for each code in its own catalog (`device.forms.reason.*`, en and it), with the addon by its display name. `detail` holds the words of an addon as they came, shown after the sentence. A new code goes in `DEVICE_FORM_REASON_CODES` or `DEVICE_FORM_CAUSE_CODES` (`packages/types/src/device/device-forms.ts`) and in both catalogs. A reason stored by another version of the hub that this one cannot read is `noted-before`: the record it is in is never dropped for it.

What stays in the end is kept in the row's `formLeft`, by child key, and shown as `getDeviceForms().left` with its reason. A reference whose child is gone stays listed with that reason. Picking the form in force again tries to give it back; folding that child again puts it back into the fold's record. Picking the container while a fold is half done gives back what it had moved before the answer is `applied`, or answers `pending` with what is missing.

On the device page this is the Form card in Customize (`packages/addon-admin-ui/src/components/device/forms/DeviceFormCard.tsx`), for administrators and only where `getDeviceForms` answers forms. A pick always opens the dry run first, and the confirm sends its stamp; a `state-changed` refusal that carries a plan becomes a new preview that says so. The buttons that ask for the form in force again (give back what is left, stay with it) run the dry run too, and apply with its stamp only when it converts nothing (`back` and `report` both `null`); otherwise the preview opens. The card is closed while a change is under way or the page has other unsaved edits, and reads the forms again every 10 seconds while something waits. An addon in `unread`, or one whose `read` is not `ok` in the fold's report, is named as not checked.

A fold journals the same way before it re-points: a run killed between the re-point and the stamp keeps the record of what it had moved, and a fold that is withdrawn, or fails, gives back what it had moved to the child it kept, at the same spaced tries (`formChange.undo`), while the device stays changeable and `getDeviceForms().waiting` says what is waited for; what is still refused then goes to `formLeft`.

An owner that cannot say what names the device refuses the change only when a reference that matters cannot be ruled out: it is one of `REPOINT_REQUIRED`, the fold moved something of its, or the fold has no full record. Any other is listed in `back.unread`, and its error is in the log.

## Matter and the device mesh: adding and removing nodes

Matter lives in `packages/addon-matter-broker`; the Zigbee mesh in `packages/addon-provider-zigbee-z2m`.

**Matter**

- Adding a node is ONE flow: code, then real steps (discovering, pase, attestation, network, case, interview, adopting, done), then automatic adoption after the interview. There is no commissioned-but-unadopted state, and a manual adopt is refused. Progress is the broker's `getState('commission')`, polled by `MatterPairingPanel`.
- Commissioning uses `autoSubscribe:false` and waits for the priming read. Before that, adoption could take an empty snapshot (`accessories=0`).
- matter.js creates a ClientNode at commissionable discovery, before PASE, and culls it only after a 15-minute TTL. A peer without `state.commissioning.peerAddress` is NOT a node. Count only peers that have it.
- A withdrawal is a real decommission. When the device cannot be reached, the broker reports `fabricLeftOnDevice:true`, because the device keeps its fabric slot.
- A device holds at most 5 fabrics. A full table fails commissioning with `fabric-full`. Each ecosystem takes one (Apple Home, Apple Keychain, Aqara, Home Assistant 0x134B, ours 0xFFF1 "matter.js").
- Removing a node needs the device reachable; the page's remove action returns `Operation aborted` otherwise.
- The controller starts once per boot.
- Presence boots as unknown (`null`), never as offline.
- The boot sweep adopts interviewed, unadopted nodes and withdraws only on `unsupported-device`.
- A Thread device that answers ping6 but ignores every Sigma1 (no Sigma2, no Busy) has a wedged Matter stack, not a radio or route fault. Diagnose it with debug logs: `nodes.setProcessLogLevel` on `hub/matter-broker` set to debug. Those lines reach only the RAM ring `logs.query`; look for `SC/Sigma1 retrans#`. Restore info afterwards.

**Device mesh and Zigbee2MQTT**

- `MeshNode.online` is `boolean | null`. `null` means unknown, never offline.
- Node diagnostics (`meshNodeDiagnostics`, by `nodeKey`) answer for non-adopted nodes from the Z2M MQTT state already held.
- No Zigbee traffic is sent except by an explicit scan.
- Device pictures are fetched once, from the zigbee2mqtt.io devices path only (no redirects, PNG, at most 512 KiB, at most 400 files, 3 concurrent, 10-minute retry). They are cached in `<dataDir>/device-images` and served at `/addon/provider-zigbee-z2m/z2m-images/<key>.png` (authenticated).
- Links between nodes come only from a Scan (networkmap) and are held in memory.

## A multi-lens camera ([D1176](../decisions/adr-1176-a-multi-lens-camera-is-a-container-with-one-camera-per-lens.md))

A Reolink camera whose library analysis reports two or more lenses (a TrackMix type) is a
Container with one Camera child per lens, `<id>-wide` and `<id>-tele`, named
`<container> · Wide` and `<container> · Tele`. A one-channel dual-lens camera (a Duo) is a plain
camera. The wide lens owns the session, motion and AI events, accessories, intercom and
presets; the tele lens borrows the session and owns zoom and pan/tilt. Behind a hub both lenses
share the hub channel and differ by stream variant. Stream ids carry a `tele-` segment for the
tele lens only.

## Reading further

- Aggregation is binding-driven: [D12](../decisions/adr-0012.md)
- One resolver, never branch on `kind`: [D13](../decisions/adr-0013.md)
- Device-config UI is derived: [D14](../decisions/adr-0014.md)

## Device templates in action args ([D1025](../decisions/adr-1025-a-device-template-is-resolved-at-run-time-by-the-one-hub-renderer-for-the-caller-scope.md))

A string in an action step's `args` (an action, a scheduler point, a generated
automation block) may carry a device template (D1021). The ONE place
args are resolved, `resolveStepArgsWithTemplates` (`packages/types/src/automation/step-runner.ts`),
sends such strings to `device-manager.renderDeviceTemplates` before variables are
substituted; the trace of the step lists every value that printed `—` with its
reason (`templates`). A refused render fails the step as `[reason]` and nothing
is dispatched. A non-admin `actions.run` naming a device it cannot see is refused
with `template-scope`.

## A conditional action step ([D1026](../decisions/adr-1026-an-action-step-may-carry-one-if-and-one-else-read-on-the-condition-mirror.md))

A `wait` or `cap` step may carry `if` (the same `when` tree an automation uses) and
`else` (steps without an `if`, one level). `runSteps` reads the guard when the step
is reached on a mirror filled for exactly its leaves: true runs the step, false runs
the else, unknown (a state that cannot be read, or a caller not allowed to see the
device) runs neither and the trace says why (`condition`, `conditionReason`,
outcome `skipped`). Each consumer passes `evaluateCondition` (`step-condition-door.ts`
for actions and the scheduler; the generated block reads through its own
mirror). The editor is the "Only if…" toggle of the shared action list
(`StepGuard.tsx`).

## An Action holds the steps an automation's Then holds

An Action's own step list takes every Then step (`command`, `action`, `notify`,
`probe`, `http-request`, `wait`, `wait-until`, `set`, `stop`, `choose`,
`parallel`, `repeat`) and nothing else: `code` is refused (`CODE_NOT_IN_ACTION`,
an Action is data the runner interprets, there is nothing to compile it into) and
so is a `triggered-by` condition (`TRIGGERED_BY_NEEDS_AUTOMATION`, an Action has no
firing automation). `ActionStepSchema` and `ACTION_STEP_KINDS` are the one
definition; the admin editors offer exactly that list (`step-kinds-parity.spec.ts`).
The `else` list of a guarded step stays command and wait; scheduler points and
notification-rule action lists keep the narrow shape (`NarrowActionStep`).

The Action runner (`buildActionSteps`, `packages/types/src/automation/action-steps.ts`)
and the code generated for an automation call the same pure bodies
(`step-bodies.ts`) for notify, probe, http-request, set, wait-until, action and the
repeat loop, so a step cannot behave differently in the two places; the command
step, `stop` and the guard / choose / parallel structure are still written twice.
An Action that runs an Action is cut at both ends: `findActionCycle` refuses the
save that closes a cycle, and a run carries a visited set and a depth bound of
`ACTION_CALL_DEPTH_MAX` (8) and fails rather than recurses (`action-graph.ts`).

## Template variables of a caller, and the clock ([D1029](../decisions/adr-1029-the-osd-text-is-a-device-template-the-clock-and-the-last-recognition-are-template-variables.md))

Two names are not devices and are never bound to one.

- `now` is the hub clock in the server timezone. Print it through the `time`
  filter (`{{ now | time('HH:mm') }}`, Unicode tokens `yyyy MM dd HH mm ss`); a
  bare `{{ now }}` prints ISO. `checkDeviceTemplates` reports `readsClock` so a
  caller that renders on its own schedule knows to re-render on the minute.
- `camera` is a **reserved alias** for the device the caller renders FOR. The
  caller passes `thisDevice: { deviceId, values? }` to `renderDeviceTemplates` /
  `checkDeviceTemplates`; `camera.<field>` then reads that device exactly as
  `<alias>.<field>` would, and `camera.<name>` also reads the caller's own `values`
  (the OSD manager passes `lastPerson`, `lastPlate`). A text written with `camera`
  therefore means "this camera" and survives a copy to another camera. Without
  `thisDevice` the name `camera` is unknown. A device whose own alias is `camera`
  is shadowed when a caller passes `thisDevice`, and aliases may not be set to `camera`.
- The check result lists `reads` (alias to device id), which is how a caller learns
  which devices a text depends on.

The filters, the `range` global and the names `now`, `camera`, `lastPerson` and
`lastPlate` are one catalogue
(`packages/types/src/device-template-catalogue.ts`). The grammar's allow-list
and argument limits are derived from it, and the public function table is
generated from the same list.

Operators can read the full template syntax at
https://dominevo.app/docs/day-to-day/device-templates.

