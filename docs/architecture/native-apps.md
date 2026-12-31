---
title: Native apps in the viewer shell
covers:
  - packages/types/src/capabilities/app-source.cap.ts
  - packages/types/src/capabilities/apps.cap.ts
  - packages/types/src/app-builds/app-builds.ts
  - packages/types/src/app-builds/app-build-signing.ts
  - packages/types/src/app-builds/app-build-signature-state.ts
  - packages/types/src/app-builds/app-key-handover.ts
  - packages/types/src/app-builds/app-build-verifier-node.ts
  - packages/types/src/app-builds/app-author-key.ts
  - packages/system/src/builtins/apps-aggregator/author-key-memory.ts
  - app-tracks.json
  - scripts/app-tracks.ts
  - scripts/lib/app-tracks.ts
  - scripts/lib/app-track-packages.ts
  - scripts/lib/app-tracks-history.ts
  - scripts/lib/npm-package.ts
  - scripts/check-app-tracks.ts
  - packages/develop/src/rn-plugin/**
  - packages/develop/templates/rn-plugin-react-shim.js
  - packages/viewer-kit/index.d.ts
  - packages/addon-net-tools/src/app-source.ts
  - packages/addon-core-apps/src/**
  - packages/addon-net-tools/src/rn-app/**
  - server/backend/src/api/static/addon-asset-response.ts
  - server/backend/src/api/static/addon-asset-route.ts
  - server/backend/src/api/static/asset-digests.ts
  - packages/system/src/builtins/apps-aggregator/app-asset-stamper.ts
  - scripts/check-viewer-kit-parity.ts
last-verified: 2026-12-28
---

# Native apps in the viewer shell

An addon can ship a React Native app that the viewer runs inside its shell, next to the
camera views. The app is not part of the viewer's binary: the addon declares it, the hub
serves a JavaScript bundle, and the viewer downloads it, checks it, evaluates it and mounts
it. This page is the whole mechanism, the modules a bundle may `require`, and how to author
and test one. The shell rules the app's screens follow are in
[the shell app standard](../design/2026-12-06-shell-app-standard.md) (D1136); why the shell
owns the drawer and an app is a capability entry is D1096. The viewer's own contract page is
`viewer/docs/plugin-host-api.md` (the viewer is a submodule).

The developer-facing procedure (choosing page vs native vs both, scaffold, host API, testing) is the public skill
`packages/develop/skills/dominevo-app.md` (`dominevo develop skill dominevo-app`); scaffold with
`dominevo develop scaffold addon <name> --kind native-app` (or `--kind app-page --native`).

A runnable minimal example lives in the public examples repository:
`packages/example-native-app` of `dominevo/addon-examples`. The real apps to read are <!-- drift-ok: lives in the examples repository -->
`packages/addon-net-tools/src/rn-app` (sections, tables, forms, hub reads) and
`packages/addon-post-analysis/src/rn-app`.

## The pieces

| Piece | Where | Owns |
| --- | --- | --- |
| `app-source` capability | `packages/types/src/capabilities/app-source.cap.ts` | the declaration: id, label, icon, `entry`, reach, role, required feature |
| `apps` capability (hub) | `packages/types/src/capabilities/apps.cap.ts` | aggregates every provider's apps, filtered by the caller's role and features; stamps `addonId` and the digests of the files the entry names (`assets`, D1297) |
| The bundle | the addon's `dist/rn-app/index.{native,web}.js` | the app: one CommonJS function body that sets `exports.default` and `exports.hostApi` |
| `/api/addon-assets/<addonId>/<path>` | `server/backend/src/api/static/addon-asset-route.ts`, policy in `server/backend/src/api/static/addon-asset-response.ts` | serves a file under the addon's asset root (an installed addon: only `assets/`, `dist/rn-app/` and its manifest `icon`, never `package.json` or server code; a builtin: `assets/<addonId>/` of the closure, D1203); refuses paths that leave it, traversal and symlink escape |
| The viewer's plugin host | `viewer/src/plugins/` | download, cache, host API check, evaluation, mount |
| `@dominevo/viewer-kit` | host module, types in `packages/viewer-kit` | everything an app draws or asks of the hub |
| `dominevo-develop build-rn-plugin` | `packages/develop/src/rn-plugin` | turns the app's TSX into the two bundles |

## From declaration to a mounted app

```mermaid
sequenceDiagram
  autonumber
  participant A as Addon (hub process)
  participant H as Hub (apps cap, asset route)
  participant V as Viewer shell
  participant C as Device cache
  participant P as Plugin bundle

  Note over A: build time: dominevo-develop writes dist/rn-app/index.native.js + index.web.js
  A->>H: registerProvider(app-source) with listApps()
  Note over A: version = package version + hash of both bundles (null = bundles not built: no app)
  V->>H: apps.listApps (caller's session)
  H->>A: app-source.listApps (every provider)
  A-->>H: [{ id, label, icon, entry: { kind: 'rn-plugin', native, web, hostApi, version } }]
  H-->>V: apps the caller's role and features may open
  V->>V: entry.hostApi > HOST_API ? show "update the app", stop
  V->>C: is a copy of the app held?
  alt held and it evaluates
    C-->>V: the copy, opened at once
    Note over V,C: a phone fetches a newer build beside it, for the next start
  else nothing held, or no held copy works
    V->>H: GET the asset (bearer token on native)
    H-->>V: the .js file
    V->>C: store it under its build
  end
  V->>P: new Function('require','module','exports', source)(hostRequire, module, exports)
  P-->>V: module.exports = { default: Root, hostApi }
  V->>V: hostApi in the file > HOST_API ? host-mismatch
  V->>P: mount Root inside NavigationIndependentTree with { appId, initialPath }
  P->>H: reads and writes through the kit (useCapQuery, useCapMutation, useCapClient, useHubUrl + useAuthHeaders)
```

What each step guarantees:

- **Declaration.** `app-source.listApps` is called on the addon each time the shell lists apps, so
  an addon whose bundles are not built simply returns `[]` (net-tools does this with `readAppEntry`,
  the example with its own `readPluginVersion`). `entry.native` and `entry.web` are asset paths relative to the addon's
  package root, and the hub serves them at `/api/addon-assets/<addonId>/<path>`. The package
  must ship `dist/` (the `files` of `package.json`), because `dominevo deploy` ships what is built.
- **A build is known by its bytes.** Where the hub gives a digest (below), that is the build, and `version`
  is only what a person reads. On a hub that gives none the build is `version`, so a rebuild under an unchanged
  package version must still change it; the examples hash both bundles into it. On a phone the copies
  belong to `<hubId>|<addonId>|app:<appId>`, in a browser to `<hubId>|<addonId>|<asset>`.
- **A phone opens the copy it holds, first.** See [What a phone keeps](#what-a-phone-keeps) for updates and failures.
- **What was downloaded is confirmed.** A file has one address whatever its build, so before a background download is
  stored its digest is compared, or the hub is asked again when it gives none. On native the request carries the session as
  a bearer token; on web the browser's own credentials apply.
- **Evaluation is `new Function`.** The bundle is plain source with no top-level `import`; every
  host module is `require('<id>')`, answered by the host's registry (below). The one dynamic
  evaluation in the viewer is this one: a plugin runs with the app's full privileges, and the
  gate is the installation: only an addon the hub's administrator installed can ship one.
- **The root is mounted standalone.** It sits inside the host's `NavigationIndependentTree`, with the
  shell strip above it. The strip already spends the top safe-area inset, so the app sees an inset of
  zero there and must not pad the top again. The bottom is the host's too, since host API 8: `AppSections`
  runs the app body to the window edge and floats its bar over it, so a page scrolls UNDER the bar. A
  kit `DataList` and the Settings page pad themselves; a screen scroller is the kit's `KitScreenScroll`
  (host API 13: it adds the inset to its own bottom padding, and an app that uses it declares `hostApi: 13`);
  a `FlatList` / `SectionList` pads with `kitScrollBottomPadding(base, useKitBottomInset())`. A raw
  `ScrollView` or an unpadded list in an rn-app fails `scripts/check-rn-app-scroll-inset.ts`; a horizontal
  strip or a sheet body carries `// scroll-inset-ok: <reason>`. The bar is absent while a
  pushed screen hides it, and the inset is then 0.

### The digest of what the hub serves

`apps.listApps` carries, next to each `rn-plugin` app, `assets`: for every file the entry names, its
`{ sha256, bytes }` (the files of `beta` included), keyed by the path exactly as the entry spells it (D1297). The hub reads the file
its asset route would serve and never takes the value from the addon, so the digest stays true after
a package is deployed by hand over the same version. A missing key means the hub could not read that
file, or not within a second; the hub logs `app asset has no digest` with the addon, the path and the
reason, once per change. The rest of the list is not affected. An app that names no hub file, or whose
entry is malformed (logged as `app entry is malformed`), has no `assets`, and neither has any app on a hub
older than this.

`GET /api/addon-assets/<addonId>/<path>?sha256=<64 lowercase hex>` asks for exactly those bytes:

| Answer | When | Cache |
| --- | --- | --- |
| 200 and the file | the bytes sent have that digest | `public, max-age=31536000, immutable` |
| 409 `{ error, reason: "sha256-mismatch" }` | the file is another build: list the apps again | `no-store` |
| 400 `{ error, reason: "invalid-sha256" }` | the parameter is malformed or repeated | `no-store` |

The digest is of the file, not of the gzip or brotli body it may travel in. A path the route does not
serve answers 403 or 404 as without the parameter. Without the parameter nothing changed, and a hub
that does not know it ignores it, so a client hashes what it received in any case.
The viewer identifies a build by `assets`; a file with no digest in a list that has them is never taken for an update.

### What a phone keeps

`viewer/src/plugins/held-builds.ts` and `viewer/src/plugins/app-build-updater.ts` (planning#909). A browser follows the stable build
and has none of this.

- **One copy per run.** The copy opened first stays until the app is closed. A newer build is downloaded in the
  background, one app at a time, and opens at the next start; the activity monitor shows it and offers the restart.
- **At most three copies**: the last one that stayed up, the one that runs, the next one.
- **A copy that fails steps aside.** One that does not evaluate is deleted. One that crashes before it ever stayed up is
  marked failed, and another held copy opens. One that takes the whole app down is noticed at the next start
  by a marker written before it was opened: the first time another copy opens for that run, the second it is marked failed for a while.
- **A failed download waits** longer after each try, up to six hours, whatever brings the app to the foreground.
- **A build this app cannot run is not downloaded**: a higher `hostApi`, or `nativeModules` the installed app lacks. The copy held stays.
- **Beta** follows the shell's "Beta updates" switch. Both tracks of an app are one family, so equal bytes are one copy.
  With the switch off, a beta copy opens only when there is no other. When the build of the followed track does not work here, the
  other one is kept up to date meanwhile.

### Where a person was

An app that keeps its page in its own state (the open rule, the room) names it with the kit's `useKitPlace` (host API 35,
planning#1685), and the shell brings it back at the next opening, also after a restart. An app with a
`NavigationContainer` needs nothing: the shell remembers its screens. A link wins over both, and a place that takes the app
down is forgotten. A choice that must survive a link, such as which controller, belongs in
`useKitStorage`. The rules are in `viewer/docs/plugin-host-api.md`.

### Optional fields of an entry: `beta`, `nativeModules`, `signature`

The four fields `native`, `web`, `hostApi` and `version` are the stable build. An `rn-plugin` entry may
also carry:

| Field | Shape | Meaning |
| --- | --- | --- |
| `nativeModules` | non-empty strings | the native modules the bundle asks its host for |
| `signature` | `{ keyId, value }` | who built it, over the package name, addonId, appId, version, hostApi and the sha256 of both files |
| `publicKey` | base64 of 32 bytes | the key of an author outside this project; a build signed with a key of this project names none |
| `handovers` | `{ from, publicKey, signature }[]` | every change of that author's key, oldest first |
| `beta` | the same fields as a stable build | a second build of the same app, with a signature of its own |

- `beta` is omitted when its bytes equal the stable ones. "Beta on" means: use `beta` if present, else
  the stable build.
- `version` is a label. The identity of a build is the sha256 in `assets`.
- An unreadable `beta` file is a missing key in `assets` and changes nothing for the stable build.
- They are fields of `rn-plugin` and not a new entry `kind`, because a viewer drops an entry whose kind
  it does not know.

- `nativeModules` names every host module the bundle requires to start. One it only loads with
  `import()` is left out, because the app has an answer for a host without it.
- **An app may have only a beta:** `{ kind: 'rn-plugin', beta }`, with none of the stable fields. It is
  listed and gets its digests like any other. A viewer that knows no `beta` drops that one app from its
  list and keeps the others. Where another addon declares the same app id with an entry everybody can
  open, that one is listed.

The hub passes these fields through as the addon wrote them, and a client checks their shape itself.
The signing fields are optional and belong to a build: they are written into its `build.json`, and
from there they reach the entry.

#### The text a signature is over

`appBuildSigningText(...)` (`@dominevo/types` and `@dominevo/types/client`) builds it:
eight lines joined with a line feed, none after the last. What is signed is their UTF-8 bytes.

```
dominevo-app-build/2
<packageName>
<addonId>
<appId>
<version>
<hostApi, decimal>
<sha256 of the native bundle, 64 lowercase hex digits>
<sha256 of the web bundle, 64 lowercase hex digits>
```

The function never throws. It answers one of three things:

| `status` | When |
| --- | --- |
| `ok`, with `text` | every field is there and well formed |
| `refused`, with `field` and `reason` | an empty `packageName`, `addonId`, `appId` or `version`, or one with a control character, a line break (U+2028 and U+2029 included) or half a surrogate pair; a name, an id, a version or a digest that is not a string; a `hostApi` that is not a positive integer; a digest that is not 64 lowercase hex digits |
| `unknown`, with `missing` | a digest is `null` or absent: not known yet, which says nothing against the build |

- `packageName` is the npm name of the package that carries the build, as `apps.listApps` stamps it on the
  app. With it in the text, a build signed for one package says nothing under another.
- `addonId` is the id in the addon's manifest, as the hub stamps it on the app (`core-apps`).
- Nothing is trimmed, lowercased or normalised: a field is signed as it is written. A refusal wins over a missing digest.
- `nativeModules` is not in the text. A changed list can make a phone skip a build it could run, or try one it cannot
  start; it never changes the code that runs, which the two digests fix.
- The track is not in the text, so a promotion, which moves the same bytes, keeps the signature.
- `signature.value` is the base64 of the 64 bytes of an Ed25519 signature. `signature.keyId` is the name of a key
  of this project, or, for any other author, the fingerprint of the author's key.
- A key's fingerprint is the sha256 of its 32 bytes in lowercase hex. A screen shows the first 16 digits in
  groups of four (`shownKeyFingerprint`).

#### Whose key, and what a signature says

A package of this project is signed with a key of this project; a shell holds those keys and the list of
those package names itself. Any other package is signed with its author's own key, and a shell holds the
signature against the key the hub accepted for that package: `author` of the app in `apps.listApps`,
`{ acceptedKey, fingerprint, pendingFingerprint? }`. An author's signature says that an update comes from
whoever made the version first installed. It does not say that the app is safe.

`appBuildSignatureState(...)` gives the state of one build. It reports the state and decides nothing else.

| State | When |
| --- | --- |
| `signed-ours` | a package of this project, good under a key of this project |
| `signed-dev` | a package of this project, good under a development key, which only a beta shell hands in |
| `signed-author` | good under the key the hub accepted for the author |
| `unsigned` | no signature |
| `bad-signature` | a signature that is good for nothing here: it does not verify, names a key nobody holds, or is over values no signature can speak for |
| `key-changed` | signed with a key the hub saw and nobody accepted yet (`pendingFingerprint`) |
| `unknown` | a digest is missing, or no accepted key of the author is known (`no-accepted-key`): ask again |

The state comes with a `reason`, one word per branch, for the log line. The function takes its Ed25519
and sha256 from the caller (`AppBuildVerifier`), so a phone and Node run the same decision;
`nodeAppBuildVerifier` (`@dominevo/types/node`) is the one on Node.

#### Changing an author's key

The key that leaves signs a handover to the key that takes over. `appKeyHandoverText(...)` builds its
text, four lines joined the same way:

```
dominevo-app-key/1
<packageName>
<fingerprint of the key that leaves>
<the new public key, base64 of 32 bytes>
```

A package lists its handovers oldest first, at most 16.

#### The key the hub remembers for an author (D1343)

The hub keeps one accepted key per package (`author-key-memory.ts`, in the store of the
`apps-aggregator` builtin) and gives it with the app as `author`.

- A key enters the memory only from a build whose signature verifies under it
  (`decideAppAuthorKey`): a manifest that only names a key proves nothing.
- The first proven key seen for a package is remembered (`first-install`).
- A different proven key is remembered when an unbroken walk of the package's handovers leads to it
  from the accepted key (`handover`, `walkAppKeyHandovers`). Otherwise it waits: the accepted key stays,
  and the app carries `pendingFingerprint` while an installed build is signed with the waiting key.
- The builds of a package are judged together, the ones a caller does not see included
  (`package-author-keys.ts`). A handover carried by a beta moves the key only when no other listed build
  is signed with the accepted one; one carried by a stable build only when no other stable build is.
- One key waits per package: stable builds first, then by addon, app and version.
- An administrator accepts the waiting key by its fingerprint (`apps.acceptAuthorKey`), or makes the hub
  forget a package's key (`apps.forgetAuthorKey`); `apps.listAuthorKeys` shows what is remembered and
  what waits. Removing a package forgets nothing.
- Every one of these steps is an audit row of the source `apps-aggregator`.
- A memory or an audit that cannot be read is not an empty one: no app carries an `author`, each says
  `authorUnavailable`, nothing is written, and no key is taken as a first install.
- The memory reports. No build is kept from running by it.

`@dominevo/types/app-build-signing-vectors.json` holds the cases both sides test against: signed texts
and handover texts with their bytes, fingerprints, and the state of a build per case. It holds no key
and no signature: each side tests signatures with keys made inside its own test run.

An addon does not write these fields by hand. `readAppEntry(packageDir, 'dist/rn-app', hostApi)` of
`@dominevo/types/node` reads the builds in the package and returns the entry, or `null` when there is
none; every app of this repository uses it. `check-viewer-kit-parity` compares the fields of a build
with the ones the viewer reads.

### Stable and beta builds: how each is published

A published package carries both builds of an app, and `app-tracks.json` at the root of the repository
says which is which (D1304):

| In the package | Holds |
| --- | --- |
| `<app dir>/index.{native,web}.js`, `build.json` | the stable build; absent for an app never promoted |
| `<app dir>/beta/…` | the beta; absent while it is the same build as the stable one |

`build.json` holds `hostApi`, `nativeModules` and, in a published package, the `version` the build keeps
for life. A build in `app-tracks.json` is named by the npm version that first carried it, its directory
there and the digests of both bundles; the file holds no bytes. An app that is not in the file has one
build, the one just made, and so does any package built and deployed by hand.

| Step | Command | What changes |
| --- | --- | --- |
| Start tracking an app | `npm run app-tracks -- track <appId> <packages/addon-…> <dist/rn-app[/<app>]>`, once a version with a `build.json` is on npm; `--beta-only` for an app nobody has yet | the build on npm becomes its stable one; commit `app-tracks.json` |
| Release a beta | the ordinary Publish Packages run | after the build, `app-tracks assemble` moves each tracked app just built to `beta/` and puts its stable build back, fetched from npm by version and checked by digest. Same bytes, same name: only an app that really changed gets a new beta. The run commits the file |
| Promote | the Promote App run, with the app id (`app-tracks promote`) | the package is taken from npm as it is. The stable build of that app, the package version and the changelog change, nothing else, and nothing is built: unreleased work on main stays unreleased. The run publishes it and commits the file and the changelog |
| Go back to an earlier stable build | the Promote App run, with the app id and the build version in `restore` (`app-tracks restore`) | the same way: only the stable build of that app changes. Whoever takes betas keeps the newer build |

A promotion does not commit the package version: the next publish sees npm ahead and continues from
there, and work not published yet stays selected. If the publish worked and the commit did not, run the
promotion again: it finds itself on npm and only writes the file and the changelog. Until then `assemble`
refuses to publish that addon, because the stable build on npm is not the one the file names. Publish and
Promote runs share one queue, in order; none cancels another.

`restore` takes a build that `app-tracks.json` named stable at some commit, by its `version`; a wrong
version is answered with the list. An older front end meets the hub half of today, so check that the
methods it calls still exist.

`npm run app-tracks -- status` lists both builds of every tracked app. `scripts/check-app-tracks.ts`
refuses a commit that changes the file in any other way, and compares an app somebody adds with the
package on npm. It also runs in Publish Packages, before `assemble`, over every commit since the last
publish. A wrong commit is repaired by one that gives the app back what it had.

### The refusal paths

Every way this can go wrong is a value, never a throw; the shell turns each into a screen with
Retry and a way back to the Viewer, and files the app as "failed" so "Open at launch: last used"
does not reopen it.

| Status | Cause | What the person sees | Where to look |
| --- | --- | --- | --- |
| `host-mismatch` | the entry's `hostApi`, or the one the bundle exports, is above the viewer's `HOST_API` | "update the app" screen, before any download when the entry says it | viewer log `plugin`: `<id> did not load` with `status: host-mismatch` |
| `network` | the download failed or answered a non-2xx (hub offline, no such asset, 404 for a bundle that was never built) | "could not open", Retry | the asset URL on the hub; the viewer logs `<id> did not load` with `status: network` and the error, `HTTP <status>` for a non-2xx answer (no body is logged) |
| `eval-error` | the source threw while evaluating, did not export an object, did not declare a numeric `hostApi`, or has no default component | "could not open", Retry | log line `downloaded bundle did not evaluate` with `error`, `bytes` and the first 80 characters (an HTML page here means the URL did not serve the bundle) |
| a missing module | the bundle `require`s an id outside the registry: `module <id> is not provided by this app (host API <n>)`, `<n>` being the viewer's own `HOST_API` | the same `eval-error` screen (the require runs during evaluation) | the `error` field above names the id |
| a lazy module missing from the binary | the bundle `require`s one of the five lazy modules (the table under "The host `require`") and this build of the app lacks the native code: `module <id> is not available in this build of the app (host API <n>)` | the same screen, for this app only; every other plugin keeps working | the viewer logs `host module <id> could not be loaded` with the native error on every `require` of it (only a successful load is cached) |
| a render crash | the root, or a screen below it, throws while rendering | the same screen, from the shell's error boundary; the app is filed as failed | log `<appId> crashed while rendering` |
| a stale copy | the held source no longer evaluates (a host that dropped a module) | invisible: the copy is dropped, and another one held or a fresh download opens | log `a copy on the phone no longer evaluates; trying another` (in a browser `cached bundle no longer evaluates; fetching it again`) |
| no address yet | the viewer has no hub address or hub id | "could not open", Retry | connection state |

A bundle that evaluates on a binary is not proof it evaluates on every binary: the five lazy
modules are native code that older binaries may lack. Read "Lazy modules" below before requiring one.

## The host `require`

```mermaid
flowchart LR
  subgraph Bundle["Plugin bundle (new Function body)"]
    R["require('id')"]
  end
  subgraph Host["Viewer: host-registry.ts + host-modules.ts"]
    direction TB
    E["eager modules (a plain object)"]
    L["lazy modules (a loader per id): async-storage, expo-screen-orientation, react-native-volume-manager, react-native-webview, dominevo-media-device"]
    X["any other id"]
  end
  R --> E
  R --> L
  R --> X
  E --> M1["react, react-native, react-native-video*, expo-image, safe-area-context, expo-linear-gradient, react-native-svg, @tanstack/react-query, @react-navigation/native*, @react-navigation/native-stack, @dominevo/viewer-kit"]
  L -->|"first require, once"| N["require() of the native package"]
  N -->|"throws"| F["'not available in this build', onLoadError logs the cause"]
  N -->|"loads"| OK["module object, cached"]
  X --> NP["'not provided by this app (host API n)'"]
  M1 -. "* wrapped by the host: MarkingVideo, RememberingNavigationContainer" .- E
```

`createHostRequire(modules, lazy, onLoadError)` in `viewer/src/plugins/host-registry.ts` is the
whole mechanism. An id in `modules` is returned as is. An id in `lazy` is loaded on its first
`require` and cached; if loading throws, the cause is logged and the bundle gets the
"not available in this build" error. Any other id is refused by name and API. `host-modules.ts` is
the only file that names the real packages, and every package in it is already in the app: a plugin
adds no native code, it can only use what the binary has.

The build knows the same list as `RN_PLUGIN_HOST_MODULES` (`packages/develop/src/rn-plugin/build.ts`)
and leaves exactly those ids, and any subpath of them, as `require` calls. Everything else the app
imports is bundled into it, so a pure-JS dependency (zustand, a date library) costs bundle size,
not a host API.

## Native modules a plugin may use

The ids and the host API each arrived at (the Since column). Most API steps add kit exports and no id.

| Module id | What it is for | Loaded | Since | If the binary lacks it |
| --- | --- | --- | --- | --- |
| `react` | components, hooks, `createElement`; the build injects a `React` binding, so a file with JSX and no import still works | eager | 1 | n/a: always present |
| `react-native` | `View`, `Text`, `ScrollView`, `FlatList`, `Pressable`, `StyleSheet`, `Platform`, `RefreshControl`, ... On web the host maps it to react-native-web | eager | 1 | n/a |
| `react-native-video` | playing a stream or a clip; the host wraps `Video` so a screen that mounts one is marked non-restorable (returning to the app never restarts playback) | eager | 1 | n/a |
| `expo-image` | images with caching and a placeholder; pass `useAuthHeaders` output as `source.headers` for hub media | eager | 1 | n/a |
| `react-native-safe-area-context` | insets for a screen that draws edge to edge (the shell already removes the top one) | eager | 1 | n/a |
| `expo-linear-gradient` | gradients for overlays and scrims | eager | 1 | n/a |
| `react-native-svg` | drawing a line, an arc or a curve of one's own. By name and from the root: `import { Svg, Path }`; a subpath is refused by the host. A bundle that imports it declares `hostApi: 37` | eager | 37 | n/a: part of every binary; a viewer below 37 refuses it by name |
| `@tanstack/react-query` | the app's own query client, shared with the kit's `useCapQuery`; use it for `useQueries` and cache control | eager | 1 | n/a |
| `@react-navigation/native` | `NavigationContainer` (the host's remembers where the person was), `useNavigation`, `useRoute`, `useFocusEffect` | eager | 1 | n/a |
| `@react-navigation/native-stack` | the app's own stack for pushed screens, inside its independent tree | eager | 1 | n/a |
| `@dominevo/viewer-kit` | the viewer's own components and hooks; the only way to reach the hub (see below) | eager | 1 | n/a |
| `@react-native-async-storage/async-storage` | small key-value storage kept on the device: a toggle, a last-used tab, a draft. Prefix keys with the app id: the store is shared | lazy | 2 | `require` throws "not available in this build": the app fails to open on that binary, or handle it with a guarded dynamic `import()` |
| `expo-screen-orientation` | locking or unlocking orientation for a player (`kitOrientation` in the kit is the guarded version: prefer it) | lazy | 2 | the same; the kit's guarded wrapper is a no-op instead |
| `react-native-volume-manager` | reading and setting the system volume for a player. On web the host provides a no-op stub with the same API | lazy | 2 | the same on native; never on web |
| `dominevo-media-device` | the screen brightness (`getBrightness`, `setBrightness`, `restoreBrightness`) and `addOutputListener` for headphones or a speaker appearing or disappearing. Native only: never require it on web, and only through `import()`, so an app without it still opens and the feature is absent (the media player) | lazy | none declared: a newer binary | the `import()` rejects: the feature is not offered |
| `react-native-webview` | a page inside an app. It has no web build: on the web an app renders DOM instead | lazy | 5 | the same; on the web it always throws |

Not provided, so never `require`d: `expo-router` (an app navigates with its own native-stack),
`expo-camera`, `expo-file-system`, `expo-haptics` (use the kit's `haptics`), any module that needs native code the binary was not built with. A feature that needs one is a
viewer release first, then a new host API or a new id, then the plugin.

### Lazy modules

A lazy module is native code that a given binary may lack, so it is `require`d on first use and
its absence fails only the app that asked, never the others. Two ways to depend on one:

- **Top-level `import`** (what the example does with async-storage): the app needs it, so a binary
  without it cannot open the app and says so. The right choice when the feature is essential.
- **A dynamic `import()` at the point of use**: the build turns it into
  `Promise.resolve().then(() => require(id))` (the phone's JavaScript engine cannot parse `import()`
  inside a function body), so the failure is a rejected promise the app can catch and degrade from.
  The right choice for an optional feature (orientation on a player).

**A default import of a host module can become the whole module.** `import X from '<id>'` and
`(await import('<id>')).default` compile to `__toESM(require('<id>')).default`. esbuild takes the module's
own default only when the module says `__esModule` and the importing package is not `"type": "module"`;
in a `"type": "module"` package it follows Node and hands over the whole module, so `X.getItem` is
undefined on the phone while every spec over the source, with its stand-in modules, stays green. The specs
that show it run the built bundle: `plugin-bundle-host-modules.spec.ts` of the media app evaluates both
bundles as the viewer does and waits for the storage to be read and written.

Web is a first-class target: `index.web.js` is the same source, and the web viewer provides every
id but `react-native-webview` (the volume manager as a stub), with `react-native` mapped to react-native-web.

## What the kit gives an app

`@dominevo/viewer-kit` is one host module. Its types are published as the package of the same
name (`packages/viewer-kit/index.d.ts`, types only); `scripts/check-viewer-kit-parity.ts` fails
when that file and the viewer's `src/plugins/viewer-kit.ts` list different names or `HOST_API`
numbers. Exports, grouped:

| Group | Exports |
| --- | --- |
| Hub reads and writes | `useCapQuery(cap, method, input?, opts?)`, `useCapMutation(cap, method)`, `useCapClient()` (imperative `query` / `mutate`, for fan-out) |
| Hub addresses and media | `useHubUrl()`, `useAuthHeaders()`, `useKitMediaOrigin()`; an addon's own data-plane route is `useHubUrl()('/addon/<id>/<prefix>/<path>')` with `useAuthHeaders()` |
| Identity and language | `useKitIsAdmin()`, `useKitLanguage()`, `useT()` (the viewer's catalog first, your fallback text second) |
| Theme | `useKitTheme()`: `colors`, `spacing`, `radius`, `typography`; no hex values in an app |
| App structure (API 4, 26, 32) | `AppSections` (1 to 6 sections, `KIT_MAX_APP_SECTIONS`; 1 to 5 on a host before API 32, 1 to 4 before 26; the bar has a Settings entry while it has room: with two to five sections, two to four before 32), `useAppSectionsHidden`, `useAppSectionsSettingsAction` (Settings as a toolbar action, where the bar has no room for it), `useAppSectionsSettingsPlacement` (API 32: `entry`, `action` or `none`) |
| Bottom bar inset (API 8, 13) | `useKitBottomInset()` (points the floating bar covers; 0 without a bar), `kitScrollBottomPadding(base, inset)` for a list; `KitScreenScroll` (API 13), a ScrollView that adds the inset itself |
| Toolbar and shell bar | `ScreenToolbar`, `useKitShellHeader` (deprecated), `useKitShellImmersive`, `useKitShellTopInset`, `useHostBack`, `useNonRestorableRoute` |
| Lists and tables | `DataList`, `DataListRow` (API 4: columns, groups, row controls, menus), `EmptyState`, `SkeletonBox`, `MenuRow` |
| Forms and sheets | `Section`, `ToggleRow`, `SelectRow`, `SheetModal`, `SheetHeader`, `PickerSheet`, `GlassSurface`, `SettingsSchemaForm` (an addon's settings drawn from the hub's schema, admin only) |
| Dialogs and feedback | `useConfirm`, `useNotice`, `haptics`, `Icon`, `logger` |
| Devices | `DeviceControls`, `DeviceEvents` |
| Platform | `kitOrientation` (guarded lock/unlock) |
| Assistant (API 27) | `useKitAi()`: availability, consent, `generate`, `structured`, `stream`, `translate`, `chat`; an app reads where the text goes (`reach`), never an engine. Every requirement is `not-supported` while the viewer does not offer its Assistant page |
| Desktop keys (API 28) | `useKitKeepKeys(keys, active)`, `KIT_KEEPABLE_KEYS`: keeps Ctrl plus a letter from the desktop window's menu while the surface has the keyboard |
| Notification rules of the apps (API 29; what the hub knows of their destinations, API 30) | `AppRulesPage`, `RuleForm`, `useAppRules`, `useRuleTargetsText`, `changeOutcome`; `absent` (a hub without app rules) is not an empty list, and `useAppRules` with scope `'all'` behind a `RuleForm` needs `ownerUserId` |
| Showing a file (API 31) | `KitPdfView`; `LogView` with `mode: 'plain'`, its lines built by `plainLogLines`, `appendLogText`, `prependLogText`; `shareTemporary` / `canShare` of `useKitShareMedia` (a share that leaves no copy); `imageCache`, `fitStage`, `zoomImage` of `MediaViewer`, `maxBarActions` of `ScreenToolbar`, `onSubmit` of `SearchField`. An older host ignores the props, so an app that must leave no copy of an image on the device checks `KitPdfView` or `plainLogLines` before it relies on `imageCache` |
| Controls an app draws itself (API 37) | `useKitValueDrag(options)`: a value dragged on a box of the app, sideways or upright, in a page that scrolls; `ClimateDial`, the round control of the device page, with plain props; `Sparkline` with `fill`; `useKitTheme().radius.tile` and `.sky`. `KitScreenScroll` stands still while a control is dragged |

An app guards an export that arrived after its declared `hostApi` with
`typeof kit.X === 'function'`; one that declares `hostApi: 4` may use everything above except what is marked with a later API (`useKitBottomInset` is 8: on a host 7 it is `undefined`, and the app then adds no spacer because that host still pads the body itself).

Net tools keeps `hostApi: 5` and picks its multi-host shell at runtime: `supportsMultiHost(kit)`
(`packages/addon-net-tools/src/rn-app/net-gate.ts`) feature-detects the host API 9 pieces
(`useKitStorage`, `SegmentedTabs`, `useKitKeepFrame`, `KIT_WIDE_BREAKPOINT`), and a viewer without
them gets the single-host page unchanged.

### How an app talks to the hub

```mermaid
flowchart TB
  subgraph Phone["Viewer"]
    App["Plugin screens"] --> Kit["@dominevo/viewer-kit"]
    Kit --> RQ["viewer's react-query client + hub session"]
    Kit --> I18N["useKitLanguage: the viewer's language"]
    Kit --> Theme["useKitTheme: tokens"]
    App --> Own["the app's own catalog (en, it, ...)"]
  end
  RQ -->|"cap call: capability + method + input (tRPC)"| Hub["Hub"]
  App -->|"useHubUrl + useAuthHeaders + fetch"| DP["Addon data-plane route /addon/id/prefix/..."]
  Hub --> Cap["the addon's capability provider"]
  DP --> Addon["the addon's ctx.dataPlane.serve handler"]
```

Two ways, both through the kit and both under the person's own session:

- **A capability method** — `useCapQuery('<cap>', '<method>', input)`. `data` is `null` when the hub has no such
  cap or method (a hub older than the app), a failed call is the query's error. Write the app's own
  type for the answer and **parse it**: the kit carries `TOutput`, it does not check it. A malformed
  answer must read as an error, never as an empty list.
- **A data-plane route** the addon serves (`ctx.dataPlane.serve({ prefix, access: 'authenticated' })`):
  `fetch(useHubUrl()('/addon/<id>/<prefix>/<path>'), { headers: useAuthHeaders()(url) })`. This is
  the way for bytes and for an HTTP shape that is not a capability. Never put base64 bytes on a
  capability method (D613).

Strings: the app ships its own catalog with the bundle and picks it from `useKitLanguage().resolved`;
`useT()` is for keys the viewer's catalog already has. The app label the shell shows is a different
catalog: the addon's `i18n/<lang>.json`, referenced by `label.key` in `app-source` (`<addonId>:<key>`).

The declaration carries the English text in `label.fallback`. `apps.listApps` answers it in the
caller's language, for the app, its sections and its groups, from the catalogs the hub has loaded:
the shape stays `{ key, fallback }`, and a text the language does not have stays English. A text
with a placeholder is not used, a phrase carries no value for it. An answer is in the language of
its own request: another language needs a new request. The language the app asks for
(`x-dominevo-lang`, or `lang` at the handshake of a socket) goes before the one of the profile here,
because the names are drawn inside the app; one the hub does not have falls back to the profile.

Navigation: sections are `AppSections`; a pushed screen (a detail, an editor) is either component
state or the app's own `@react-navigation/native-stack`. A pushed screen calls
`useAppSectionsHidden(true)` and answers the shell's Back with `useHostBack` (handlers run most recent
first: return `true` when the app went back by itself, `false` to leave the app). `initialPath` is
the sub-path of a deep link (`/media/series/12` opens the Media app with `/series/12`); an app
without deep links ignores it.

## The build

```mermaid
flowchart LR
  S["src/rn-app/index.tsx (TSX, any local imports, pure-JS deps)"] --> ES["esbuild: bundle, cjs, es2020, classic JSX (React.createElement), import() lowered"]
  ES --> EXT["host ids and their subpaths left as require()"]
  ES --> SH["React binding injected from templates/rn-plugin-react-shim.js"]
  EXT --> B["babel block-scoping: let/const to var with per-iteration closures"]
  SH --> B
  B --> O1["dist/rn-app/index.native.js"]
  B --> O2["dist/rn-app/index.web.js (same bytes)"]
  O1 --> V["version = package version + sha256 of both"]
  O2 --> V
  V --> D["app-source entry.version, the viewer's cache key"]
```

`dominevo-develop build-rn-plugin <entry> <outDir>` is the one implementation. It ships in the
published `@dominevo/develop` (the `dominevo-develop` bin; `dominevo develop build-rn-plugin` is
the same call), and the server's own addons call it through `scripts/build-rn-plugin.ts`, which only
runs that source. There is no second copy. Why each step exists:

- **cjs, no top-level import**: the viewer evaluates a function body.
- **Classic JSX plus an injected `React`**: the host registers `react`, not `react/jsx-runtime`.
  An addon's own `tsconfig` may say `react-jsx` for its typecheck; the build overrides it.
- **`import()` lowered, `process.env.NODE_ENV` inlined**: the phone's engine cannot parse
  `import()` in this position, and a browser has no `process`.
- **`let` and `const` lowered to `var`**: the phone's engine compiles the bundle at run time without
  block scoping, which made esbuild's re-export getters all read the last key. A spec keeps
  this honest on both builds.
- **Two files, one source**: native and web differ only by the host's `react-native` mapping.
- **`--zod-english-only` when a plugin asks for it**: every language of zod comes with `z`, about
  280 KB. With the flag only English is bundled, and `z.locales.<other>` finds nothing. The
  dashboards app of the admin UI passes it.
- **`build.json` beside them**: the host modules the bundle needs, and `hostApi` when the entry module
  writes it as a plain number.
- **A dependency is taken by its `module` export**: a package that ships a per-file build beside
  its single-file one is bundled file by file, so an app that imports two functions of
  `@dominevo/types` does not carry the whole of it. A value import that reaches a module with a
  heavy dependency of its own (a schema library, the capability catalogue) still brings that in:
  keep such an import out of an app's bundle.

## Host API versioning

- `HOST_API` (`viewer/src/plugins/host-registry.ts`) is the contract this viewer implements (the current number is `HOST_API` in `packages/viewer-kit/index.d.ts`).
  A bundle declares the number it was built for, in the entry (`entry.hostApi`, checked before any
  download) and in the bundle (`exports.hostApi`, checked after evaluation). Above the viewer's:
  `host-mismatch`.
- Versions are additive: a viewer at N loads bundles declaring 1 to N. A change that is not
  backwards compatible raises `HOST_API`; an addition that an old bundle does not need does not.
- **Declare the lowest number that contains what you use.** The admin surfaces (`StatusPill`,
  `StatTile`, `KeyValueCard`, `SegmentedTabs`, `LogView`, `JobProgress`, `SecretField`, `FormSheet`)
  need 5; a fifth section in `AppSections` needs 26 and a sixth 32 (an app that also runs on an older host hands over
  at most `KIT_MAX_APP_SECTIONS ?? 4`); `AppSections`, the toolbar's two-action
  rule and the new `DataList` props need 4; `ScreenToolbar` needs 3; the lazy modules async-storage, `expo-screen-orientation` and
  `react-native-volume-manager` (`react-native-webview` needs 5, `dominevo-media-device` declares none), `DataList`,
  `DeviceControls`, `SettingsSchemaForm` and `useKitIsAdmin` need 2. A bundle that declares higher
  than it needs locks out viewers it would have worked on.
- A new kit export or module id lands in four places that must agree: the viewer's
  `viewer-kit.ts` / `host-modules.ts`, its `docs/plugin-host-api.md`, `packages/viewer-kit/index.d.ts` <!-- drift-ok: viewer submodule -->
  (and a new version of that package), and `RN_PLUGIN_HOST_MODULES` for an id. The parity guard checks
  the names and the number.
- The viewer ships through the stores and OTA, the addon through `dominevo deploy`: they move
  independently, which is why the number exists. An older viewer shows the "update the app" screen
  for an app it cannot run, and every other app keeps working.

## Authoring checklist

1. The addon provides the `app-source` capability (manifest `capabilities: [{ "name": "app-source" }]`)
   and `listApps()` returns the declaration, or `[]` while the bundles are not built.
2. `entry` is `{ kind: 'rn-plugin', native, web, hostApi, version }`; `native` and `web` are
   package-relative paths under `dist/`; `version` changes on every rebuild.
3. `src/rn-app/index.tsx` exports `hostApi` and a default root component taking `{ appId, initialPath }`.
4. The app imports only host ids, relative files and pure-JS dependencies; `react-native` and the
   viewer-kit types come from an ambient declaration (`packages/addon-net-tools/src/rn-app/host-modules-ambient.ts`
   is the full one, the example has the small one).
5. At most six sections (five on a host before API 32, four before 26); when they fill the bar, Settings is
   the toolbar action of `useAppSectionsSettingsAction`; every section has an icon and starts with `ScreenToolbar`;
   lists are `DataList` / `DataListRow`; a pushed screen hides the selector and answers Back.
6. Colours, spacing and text sizes come from `useKitTheme()`; no hex, no fixed palette.
7. A hub read that failed is an error state with Retry; not-yet-known is a skeleton; empty is an
   `EmptyState`. A read never turns "the hub did not answer" into "nothing there".
8. Text goes through the app's catalog with English and at least Italian; the manifest's name and
   the app label are in `i18n/<lang>.json`.
9. Anything stored on the device is keyed with the app id.
10. `package.json` `files` includes `dist`; the build script runs the bundle build after the server
    build.

## Core apps (`@dominevo/addon-core-apps`)

Calendar and Intercom are core apps, shipped by ONE addon of their own (D1215): the addon holds the
bundles and the `app-source` declarations, while the capabilities, data and permissions stay in the
builtins that own them (`calendars`, `personal-devices`). App ids, order, required feature, link
targets and icons are those of the builtin `native` declarations.

- **Two bundles in one addon.** Each app builds to `dist/rn-app/<appId>/index.{native,web}.js`
  (`src/apps/<appId>/index.tsx`, one `build-rn-plugin` run each). The hub serves any file under
  `dist/rn-app/`; the entry's `native` / `web` paths name the app's own directory, so the viewer's
  cache key (hub, addon id, asset) differs per app, and each app's `version` hashes only its own
  bundle. There is no one-bundle-per-addon limit on the server.
- **Switched on by one flag.** An app is declared only when `ready: true` in `src/core-apps.ts`
  (and its bundle is built); an app whose screens do not exist yet stays `ready: false` and lists
  nothing. Calendar and Intercom are ready: their screens live in `src/apps/<appId>/` (entry
  `index.tsx`, keeping `export const hostApi` equal to the app's `hostApi` in `core-apps.ts`, which a
  spec checks).
  Flip `ready` only AFTER the viewer release that supports that `hostApi` is out: the list keeps
  one entry per app id, so a viewer that cannot run the bundle no longer gets the builtin screen.
- **Calendar's stack and preferences.** The bundle carries its own navigation stack (month and
  calendars), reads and writes through `useCapQuery` / `useCapMutation` on `calendars-read` /
  `calendars-edit`, gates on `useKitFeature('calendars.view')`, and keeps view, month mode, hidden
  calendars and colour choices in `useKitHubStorage('calendar')` under `prefs`. The sheet hand-over
  (close, wait the dismissal out, present) is in `use-sheet-requests.ts`: two native modals at once
  leave an invisible one swallowing touches on iOS.
- **Calendar's Notifications pages** (`NotificationsScreen.tsx`, `NotifyCalendarScreen.tsx`,
  `calendar-notify-context.tsx`, `calendar-notify-model.ts`, `calendar-notify-hub.ts`). Each person's own
  settings are the calendars' `reminders` rule, read once per app through `app-rules` (`list` for the rule,
  `listSources` for the devices that may be chosen) and shared by the two pages, the entry row above
  the calendars and the event form. Only what the hub confirmed is drawn, held in one place that reads
  and changes both write. A change is a function of the newest answer, run when its turn in the queue
  comes, so two quick taps on one calendar never undo each other; a failed change says so and the hub
  is read again before the next one goes. Opening either page reads the hub again behind the values
  shown. A change is saved on the revision it was built on; when somebody saved in between, it is made
  again on the newer rule. The page reads each chosen device in the rule's `knownTargets`
  ([addon-rules.md](addon-rules.md), "At the door"), which every saved change answers again: one that is switched off is
  marked "Notifications switched off", one that is gone is shown as unavailable and kept until the person removes it,
  and a device an administrator gave has its name although the person is not offered it. In the picker a device not
  chosen yet is marked by `enabled` of its option. An empty choice reads "None chosen" and nobody is told. While
  reminders are on and none is chosen, or every chosen device is known to be switched off or gone, a warning above
  the settings says that no reminder is sent; it opens the picker when there is something to pick or remove. Without
  `knownTargets` nothing is known about any chosen device: no warning, and the row and a device without a name say that
  it cannot be checked right now. A chosen device that is missing from `targetOptions` is not called gone for that: the
  options may be incomplete. None chosen still warns, also with `targetOptions: null`.
  A calendar followed for the first time takes the
  `suggestedReminders` of the rule kind's defaults (the app holds no default), a calendar switched off keeps its list, and an
  answer that has not come is a placeholder, never "off". A hub that refuses the read as an
  unknown procedure (`NOT_FOUND`, `calendar-hub-errors.ts`) has no such feature and draws no entry row;
  any other failure is said, with Retry. The event form sends an event's own `reminders` / `allDayReminder` only when they changed
  (`toUpdateDraft`), and `null` gives the event back to each person's own reminder.
- **Calendar changes the calendar of an event from the edit form** (D1228, `use-calendar-move.ts`,
  `calendar-move-model.ts`). The Change row shows only when the session holds `calendars.edit`, the
  event's calendar lists `delete` and a destination exists; a repeating event is offered only calendars
  of its own account (`instanceId`), moves alone (`scope: 'series'`, no field changes: the form says so
  and disables Save) and one occurrence never moves by itself. A move cannot give up the event's own
  reminders either (its draft takes no `null`), so that pair is refused the same way before a call. The hub's `would-lose` is asked once per
  new loss and resent with everything accepted so far; an unknown loss is asked with a generic phrase,
  never accepted silently. Each question and resend first checks the form it began from is still open.
  A typed `outcomeUnknown`, or a call that failed with no typed answer (the host puts a plain `Error` on
  it, nothing tells a refusal from a lost answer), is never retried: the events are read again, the form
  closes so a second Save cannot copy the event again, and a notice says to check both calendars.
- **Calendar shows the weather** (planning#1660, `weather-context.tsx`, `use-weather-forecast.ts`,
  `weather-model.ts`, `weather-look.ts`; the hub side is [Weather forecast](weather-forecast.md)). It is offered when
  the session holds `weather.view` AND `weather-forecast.listPlaces` answers; otherwise there is no Weather section, no
  icon and no other call, and an older hub looks the same as a person without the permission. A `listPlaces` that fails
  for another reason (a timeout) is neither answer: nothing new is offered or remembered, who had the section keeps it,
  and it is asked again when the person opens another section or the connection comes back, never in a loop. The months
  and the Agenda read the home once per view (`from` / `to`, `hours: 0`), beside the calendar's own reads and never before
  them; a day the answer does not hold draws nothing. The hours of a day are asked when its sheet opens. An open screen
  asks again (the calendar every 30 minutes, the Weather page every 10), only while it is the page in view; the hub
  answers from its cache. An answer nobody could renew grows old on the phone (`answerAt`): its age is the hub's `ageMs`
  plus the time since it was received, so a wrong clock does not matter, and passed hours, days and rain leave it. The
  calendar says the age of an old forecast at the end of its credit line, the Weather page also says why. The place chosen on
  the Weather page is kept per hub and person (`useKitStorage('calendar')`, key `weather`), with whether the section was
  there, so the bar opens with it. Weather is the last section: a viewer whose bar takes four
  (`KIT_MAX_APP_SECTIONS` absent) leaves it out on a phone, which is why `hostApi` stays 25. Condition, icon and tone
  come from one table; a condition a newer hub adds is drawn as unknown. The home's position is not edited here: an
  administrator is sent to the site location in the hub's settings.
- **Intercom draws a state, not an engine.** The bundle is one screen over `useKitWalkie` (host API
  24): rows, support, registration and the talk phase come from the host, and `press(key)` /
  `release()` are the whole hold-to-talk. The push-kit module, the microphone permission and the audio
  claim never leave the viewer. It declares no `requiresFeature` (the walkie methods are `baseline`);
  hiding the entry on a device without the module is the viewer's rule (`filterAppsByDevice`, by the
  app id for a bundle). The bundle still draws the "not available here" state, for a device that
  opens it anyway.
- **Installed everywhere.** A runtime dependency of `@dominevo/server` plus `protected: true`: a
  fresh hub and an existing hub that applied the new closure both install it at the next boot.
- **One entry per app id.** While the builtin `native` declaration and this addon's `rn-plugin` one
  both exist, `aggregateApps` lists the `rn-plugin` one (then the lower addon id), whatever the load
  order.

## How to test

- **The bundle against a fake host (no viewer needed).** Build into a temp directory with
  `buildRnPlugin`, wrap the bundle in a CommonJS factory file and load it (no dynamic eval in the
  repo, `check-no-dynamic-eval`), hand the factory a `require` that provides only the ids in `RN_PLUGIN_HOST_MODULES` and throws the viewer's
  error for anything else, and assert: the ids it asked for, `typeof exports.default === 'function'`,
  `exports.hostApi <= HOST_API`. A render of the root against a fake React and a fake kit shows the
  sections and settings it passes to `AppSections`. The example does exactly this
  (`src/__tests__/bundle.spec.ts`), and a test that withholds a lazy module shows the failure
  message a binary without it produces.
- **Pure parts.** Keep parsing, models and catalogs free of host imports so a spec imports them under
  node; the example splits `preferences-model.ts` from the hook for this.
- **In the viewer.** `dominevo deploy` the addon to a dev hub, open the app in the viewer on web
  and on a phone; a log search for `plugin` on the viewer shows which refusal path fired.
- **Both languages and both themes**, on a phone width and a wide one: `AppSections` is a bottom bar
  under 720 px and a side list from it.
- In this repo: `npm run test:related -- packages/develop/src/rn-plugin` for the build, the addon's own
  specs for the app, and `npx tsx scripts/check-viewer-kit-parity.ts` after a kit change.

## A live picture without WebRTC

A native surface that cannot run WebRTC reads a camera through the gated `live` plane of the
stream-broker (session, then a latest-frame long-poll). See `docs/architecture/data-planes.md`
("A gated live picture for a watch") for the wire and `D1188` for why every live-media plane runs
the WebRTC check per request.
